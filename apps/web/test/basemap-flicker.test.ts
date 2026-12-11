import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { BasemapCatalogue } from "@eia/domain";
import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it, vi } from "vitest";

import {
  BASEMAP_LAYER_ID,
  BASEMAP_SOURCE_ID,
  attachBasemap,
  bindBasemap,
  detachBasemap,
} from "../components/gis/basemap-layer";

/**
 * The map flickered, then it stopped flickering and quietly lost its background instead.
 *
 * Reported from the field on 10 December 2026: the cartography blinked continuously — while
 * panning, zooming, selecting, and most visibly while simply moving the pointer across the
 * parcels. `useBasemap` returned a fresh object on every render, the effect watching it
 * re-attached the background, and attaching meant *detach then add*. The map re-renders on every
 * pointer move because the hover tooltip is state, so the ground was torn out and put back several
 * times a second, each time with a tile request to the provider.
 *
 * Narrowing that effect's dependencies fixed the flicker and introduced a second defect, found by
 * review on the same day: the map-building effect nulls the shared ref in its own cleanup, so a
 * **rebuilt** map — a new `view`, a different parcel — came up with no background at all and no way
 * for the reader to ask for one except by changing the selection by hand.
 *
 * These tests are about behaviour, deliberately. An earlier version of this file asserted on the
 * *source text* of the two components, which is how it passed while the implementation it pinned
 * was already insufficient: a grep for a dependency array cannot tell you whether a new map
 * instance ends up with a background on it.
 */
function catalogueWith(tiles: ReadonlyArray<string>): BasemapCatalogue {
  const source = { mode: "map", tiles, tileSize: 256, maxZoom: 20, credits: [] } as const;
  return {
    provider: "custom",
    modes: ["none", "map"],
    defaultMode: "map",
    sources: { map: source },
  } as unknown as BasemapCatalogue;
}

const TILES = ["https://tiles.example.invalid/{z}/{x}/{y}.png"];

/**
 * Just enough MapLibre to observe what was done to the style and to the `load` event.
 *
 * `layers` is ordered, because the order *is* the defect in the third group below: a raster
 * inserted in the wrong place is a provider's imagery drawn over the study's own geometry.
 */
function fakeMap(initialLayers: ReadonlyArray<string> = ["background"]) {
  const sources = new Map<string, unknown>();
  const layers: { id: string }[] = initialLayers.map((id) => ({ id }));
  const calls: string[] = [];
  const loadHandlers = new Set<() => void>();

  const map = {
    getStyle: () => ({ layers }),
    getSource: (id: string) => sources.get(id),
    getLayer: (id: string) => layers.find((layer) => layer.id === id),
    addSource: (id: string, spec: unknown) => {
      calls.push(`addSource:${id}`);
      sources.set(id, spec);
    },
    addLayer: (spec: { id: string }, before?: string) => {
      calls.push(`addLayer:${spec.id}${before === undefined ? ":top" : `:before=${before}`}`);
      const at = before === undefined ? layers.length : layers.findIndex((l) => l.id === before);
      layers.splice(at < 0 ? layers.length : at, 0, spec);
    },
    removeSource: (id: string) => {
      calls.push(`removeSource:${id}`);
      sources.delete(id);
    },
    removeLayer: (id: string) => {
      calls.push(`removeLayer:${id}`);
      const at = layers.findIndex((l) => l.id === id);
      if (at >= 0) layers.splice(at, 1);
    },
    once: (event: string, handler: () => void) => {
      if (event === "load") loadHandlers.add(handler);
    },
    off: (event: string, handler: () => void) => {
      if (event === "load") loadHandlers.delete(handler);
    },
  };

  return {
    map: map as unknown as MapLibreMap,
    calls,
    order: () => layers.map((layer) => layer.id),
    /** Fire `load`, as MapLibre does once the style has settled. */
    load: () => {
      for (const handler of [...loadHandlers]) {
        loadHandlers.delete(handler);
        handler();
      }
    },
    loadListeners: () => loadHandlers.size,
  };
}

/** There is no DOM in this suite; the node is only ever passed through to `apply`. */
const NODE = { dataset: {} } as unknown as HTMLElement;

/** An `apply` of the shape `useBasemap` returns: it starts work and hands back a cancel. */
function fakeApply() {
  const cancels: Array<ReturnType<typeof vi.fn>> = [];
  const apply = vi.fn(() => {
    const cancel = vi.fn();
    cancels.push(cancel);
    return cancel;
  });
  return { apply, cancels, cancelled: () => cancels.filter((c) => c.mock.calls.length > 0).length };
}

// ---------------------------------------------------------------- binding a map to a selection

describe("tying one map instance to one background selection", () => {
  it("a selection abandoned before the map loads asks the provider for nothing", () => {
    const { map, loadListeners } = fakeMap();
    const { apply } = fakeApply();
    const unbind = bindBasemap(map, NODE, false, apply);

    unbind();
    expect(apply).not.toHaveBeenCalled();
    // And the listener is gone, so a `load` that arrives later cannot resurrect it.
    expect(loadListeners()).toBe(0);
  });

  it("a request already in flight when the binding ends is cancelled", () => {
    const { map, load } = fakeMap();
    const { apply, cancelled } = fakeApply();
    const unbind = bindBasemap(map, NODE, false, apply);

    load();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(cancelled()).toBe(0);

    unbind();
    /*
     * This is what makes the last selection win. `apply` probes the provider over the network and
     * returns an abort function; both callers used to throw it away, so a slow answer for the
     * background the reader had *left* would arrive and repaint the one they had just chosen.
     */
    expect(cancelled()).toBe(1);
  });

  it("applies at once when the map has already loaded, and waits when it has not", () => {
    const built = fakeMap();
    const { apply: applyA } = fakeApply();
    bindBasemap(built.map, NODE, true, applyA);
    expect(applyA).toHaveBeenCalledTimes(1);
    // `load` fires once and never again: a map that has already loaded must be applied to now.
    expect(built.loadListeners()).toBe(0);

    const fresh = fakeMap();
    const { apply: applyB } = fakeApply();
    bindBasemap(fresh.map, NODE, false, applyB);
    expect(applyB).not.toHaveBeenCalled();
    fresh.load();
    expect(applyB).toHaveBeenCalledTimes(1);
  });

  it("applies exactly once per instance, with no second path on first paint", () => {
    const { map, load } = fakeMap();
    const { apply } = fakeApply();
    bindBasemap(map, NODE, false, apply);
    load();
    load();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  /*
   * The regression that review found, in both the shapes it takes: a new `view` on the Explorer and
   * a different parcel on its own sheet are the same thing underneath — the map-building effect
   * tears the instance down and builds another.
   */
  it("a rebuilt map gets the background, where before it got nothing", () => {
    const node = NODE;
    const { apply } = fakeApply();

    const first = fakeMap();
    const unbindFirst = bindBasemap(first.map, node, false, apply);
    first.load();
    expect(apply).toHaveBeenCalledTimes(1);

    // The view changes: the old instance goes, a new one is built, and the binding runs again.
    unbindFirst();
    const second = fakeMap();
    bindBasemap(second.map, node, false, apply);
    second.load();

    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenLastCalledWith(second.map, node);
  });

  it("a map destroyed while its probe was in flight has that probe cancelled", () => {
    const { map, load } = fakeMap();
    const { apply, cancelled } = fakeApply();
    const unbind = bindBasemap(map, NODE, false, apply);
    load();
    unbind();
    expect(cancelled()).toBe(1);
  });
});

// ------------------------------------------------------------------- attaching, and not re-doing

describe("attaching the background that is already attached", () => {
  const catalogue = catalogueWith(TILES);

  it("touches nothing on a repeat call", () => {
    const { map, calls } = fakeMap();
    expect(attachBasemap(map, catalogue, "map")).not.toBeNull();
    expect(calls).toEqual([`addSource:${BASEMAP_SOURCE_ID}`, `addLayer:${BASEMAP_LAYER_ID}:top`]);

    calls.length = 0;
    for (let i = 0; i < 20; i += 1) attachBasemap(map, catalogue, "map");
    /*
     * Twenty renders, nothing done. Each `removeLayer` here would have been one visible flash of
     * the neutral ground, even with the tiles warm in the browser's cache.
     */
    expect(calls).toEqual([]);
  });

  it("still swaps when the picture would actually change", () => {
    const { map, calls } = fakeMap();
    attachBasemap(map, catalogue, "map");
    calls.length = 0;
    // Same mode, different provider or key: the tile template is what decides the picture, and
    // comparing modes alone would silently keep the old one.
    attachBasemap(map, catalogueWith(["https://other.example.invalid/{z}/{x}/{y}.png"]), "map");
    expect(calls).toEqual([
      `removeLayer:${BASEMAP_LAYER_ID}`,
      `removeSource:${BASEMAP_SOURCE_ID}`,
      `addSource:${BASEMAP_SOURCE_ID}`,
      `addLayer:${BASEMAP_LAYER_ID}:top`,
    ]);
  });

  it("removes the background when there is none to show, and is idempotent about that too", () => {
    const { map, calls } = fakeMap();
    attachBasemap(map, catalogue, "map");
    calls.length = 0;
    expect(attachBasemap(map, catalogue, "none")).toBeNull();
    expect(calls).toEqual([`removeLayer:${BASEMAP_LAYER_ID}`, `removeSource:${BASEMAP_SOURCE_ID}`]);
    calls.length = 0;
    detachBasemap(map);
    expect(calls).toEqual([]);
  });
});

// ------------------------------------------------------------------------ never over the study

/**
 * Where the raster goes, on each surface's real layer list.
 *
 * The lists below are the layer ids each component adds, in the order it adds them — read from
 * `parcel-map.tsx`, `parcel-geometry-map.tsx` and `publication-map.tsx`. The defect was a
 * hand-written list of "project layers" in `basemap-layer.ts` that held the Explorer's and none of
 * the parcel sheet's, so on a parcel's own map the raster was inserted above the neighbours and the
 * parcel — or, with no alignment to anchor on, appended on top of everything.
 */
describe("the provider's imagery never covers the study's geometry", () => {
  const catalogue = catalogueWith(TILES);
  const below = (order: ReadonlyArray<string>, id: string) =>
    order.indexOf(BASEMAP_LAYER_ID) < order.indexOf(id);

  it("the Explorer: under the influence areas and everything above them", () => {
    const { map, order } = fakeMap([
      "background",
      "influence-fill",
      "influence-line",
      "parcels-fill",
      "parcels-line",
      "alignment-halo",
      "alignment-line",
      "parcels-selected-halo",
      "parcels-selected",
    ]);
    attachBasemap(map, catalogue, "map");
    expect(order()[0]).toBe("background");
    expect(order()[1]).toBe(BASEMAP_LAYER_ID);
    for (const id of order().filter((l) => l !== "background" && l !== BASEMAP_LAYER_ID)) {
      expect(below(order(), id)).toBe(true);
    }
  });

  it("the parcel sheet with an alignment: under the neighbours, not between them", () => {
    const { map, order } = fakeMap([
      "background",
      "neighbours-fill",
      "neighbours-line",
      "alignment-halo",
      "alignment-line",
      "parcel-fill",
      "parcel-halo",
      "parcel-line",
    ]);
    attachBasemap(map, catalogue, "map");
    // The old list found `alignment-halo` and put the raster there, over both neighbour layers.
    expect(below(order(), "neighbours-fill")).toBe(true);
    expect(below(order(), "neighbours-line")).toBe(true);
    expect(below(order(), "parcel-fill")).toBe(true);
  });

  it("the parcel sheet with no alignment: the polygon stays visible", () => {
    const { map, calls, order } = fakeMap([
      "background",
      "neighbours-fill",
      "neighbours-line",
      "parcel-fill",
      "parcel-halo",
      "parcel-line",
    ]);
    attachBasemap(map, catalogue, "map");
    /*
     * This is the worst case the old list produced: nothing in it existed, so `addLayer` was
     * called with no anchor and appended the raster on **top** — the provider's imagery over the
     * one polygon the screen exists to show.
     */
    expect(calls).toContain(`addLayer:${BASEMAP_LAYER_ID}:before=neighbours-fill`);
    expect(below(order(), "parcel-fill")).toBe(true);
    expect(below(order(), "parcel-line")).toBe(true);
  });

  it("the portal's publication map", () => {
    const { map, order } = fakeMap([
      "background",
      "influence-fill",
      "influence-line",
      "alignment-halo",
      "alignment-line",
    ]);
    attachBasemap(map, catalogue, "map");
    expect(below(order(), "influence-fill")).toBe(true);
    expect(below(order(), "alignment-line")).toBe(true);
  });

  it("a surface whose layers nobody listed here is still safe", () => {
    // The point of asking the style instead of keeping a list: the next layer somebody adds is
    // above the raster without anyone remembering to say so.
    const { map, order } = fakeMap(["background", "something-nobody-wrote-down-yet"]);
    attachBasemap(map, catalogue, "map");
    expect(below(order(), "something-nobody-wrote-down-yet")).toBe(true);
  });
});

// ------------------------------------------------------- the two effects must share an identity

/**
 * The binding must be keyed on whatever rebuilds the map, and that is a structural claim.
 *
 * It is asserted on the source, which is a weaker instrument than everything above, so it is worth
 * saying exactly why it is here rather than as behaviour.
 *
 * The defect is real and was proved by review: the map-building effect nulls the shared applier in
 * its own cleanup, so if the binding is keyed on less than that effect is, a rebuilt instance comes
 * up with no background. But it is **latent in the shipped product**, which the browser tests
 * established by failing to reproduce it: `view`, `geometry`, `surroundings` and `openingBounds`
 * all arrive from the server, so the only navigations that change them also remount the component
 * and re-run every effect. Opening the provenance drawer was the closest candidate and it does not
 * replace `view` either. The paths that *would* reach it are a `router.refresh()`, a future
 * client-side filter that re-derives the view, or React's double-invoke in development.
 *
 * So there is nothing a browser can be made to do today that fails without the fix, and reproducing
 * it needs a renderer mounting the component and swapping one prop — a dependency this suite does
 * not have and which is not worth adding the day before a demonstration. What *can* be pinned
 * cheaply is the invariant: the binding's dependencies include the map's. A reader who later
 * narrows one effect and not the other is told about it here.
 */
describe("the background binding is keyed on whatever rebuilds the map", () => {
  const read = (file: string) =>
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "..", "components", "gis", file),
      "utf8",
    );

  const depsOf = (source: string, after: string): ReadonlyArray<string> => {
    const from = source.indexOf(after);
    expect(from).toBeGreaterThan(-1);
    const match = /\}, \[([^\]]*)\]\);/.exec(source.slice(from));
    expect(match).not.toBeNull();
    return match![1]!
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name.length > 0);
  };

  it("the Explorer binds on everything the map instance depends on", () => {
    const source = read("parcel-map.tsx");
    const mapDeps = depsOf(source, "const map = new MapLibreMap({");
    const bindDeps = depsOf(source, "return bindBasemap(map, node, mapBuiltRef.current");
    expect(mapDeps).toEqual(["view"]);
    for (const dep of mapDeps) expect(bindDeps).toContain(dep);
  });

  it("the parcel sheet binds on everything its map instance depends on", () => {
    const source = read("parcel-geometry-map.tsx");
    const mapDeps = depsOf(source, "const map = new MapLibreMap({");
    const bindDeps = depsOf(source, "return bindBasemap(map, node, builtRef.current");
    expect(mapDeps).toEqual(["geometry", "surroundings", "openingBounds"]);
    for (const dep of mapDeps) expect(bindDeps).toContain(dep);
  });
});
