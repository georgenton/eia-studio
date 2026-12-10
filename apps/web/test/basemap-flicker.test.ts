import type { BasemapCatalogue } from "@eia/domain";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it } from "vitest";

import {
  BASEMAP_LAYER_ID,
  BASEMAP_SOURCE_ID,
  attachBasemap,
  detachBasemap,
} from "../components/gis/basemap-layer";

/**
 * The map flickered, and these are the two reasons it did.
 *
 * Reported from the field on 10 December 2026: the cartography blinked continuously — on the
 * explorer and on a parcel's own sheet, while panning, zooming, selecting, and most visibly while
 * simply moving the pointer across the parcels. The cause was not in MapLibre and not in the
 * provider.
 *
 * 1. `useBasemap` returned a **fresh object on every render**. The effect that watches it attaches
 *    the background, and attaching meant *detach then add*. The map re-renders on every pointer
 *    move over a parcel, because the hover tooltip is React state — so the ground was being
 *    removed and re-added several times a second, each time with a tile request to the provider.
 * 2. That effect also depended on `view`, which has nothing to do with the background, so
 *    filtering or re-framing the parcels re-fetched a provider tile as well.
 *
 * There is no DOM in this suite, so the hook is not rendered here. What is asserted is the shape
 * of both fixes: the layer operation is idempotent, and neither map component depends on the whole
 * state object. The first is behaviour; the second is the primary cause, and a narrow source-level
 * check is the honest way to hold it without adding a renderer to the test setup the day before a
 * demonstration.
 */
function catalogueWith(tiles: ReadonlyArray<string>): BasemapCatalogue {
  const source = { mode: "map", tiles, tileSize: 256, maxZoom: 20, credits: [] } as const;
  return {
    provider: "maptiler",
    modes: ["none", "map"],
    defaultMode: "map",
    sources: { map: source },
  } as unknown as BasemapCatalogue;
}

/** Just enough MapLibre to count what was done to the style. */
function fakeMap() {
  const sources = new Map<string, unknown>();
  const layers = new Map<string, unknown>();
  const calls: string[] = [];
  const map = {
    getSource: (id: string) => sources.get(id),
    getLayer: (id: string) => layers.get(id),
    addSource: (id: string, spec: unknown) => {
      calls.push(`addSource:${id}`);
      sources.set(id, spec);
    },
    addLayer: (spec: { id: string }) => {
      calls.push(`addLayer:${spec.id}`);
      layers.set(spec.id, spec);
    },
    removeSource: (id: string) => {
      calls.push(`removeSource:${id}`);
      sources.delete(id);
    },
    removeLayer: (id: string) => {
      calls.push(`removeLayer:${id}`);
      layers.delete(id);
    },
  };
  return { map: map as unknown as MapLibreMap, calls };
}

describe("attaching the background that is already attached", () => {
  const catalogue = catalogueWith(["https://tiles.example.invalid/{z}/{x}/{y}.png"]);

  it("touches nothing on a repeat call", () => {
    const { map, calls } = fakeMap();
    expect(attachBasemap(map, catalogue, "map")).not.toBeNull();
    expect(calls).toEqual([`addSource:${BASEMAP_SOURCE_ID}`, `addLayer:${BASEMAP_LAYER_ID}`]);

    calls.length = 0;
    for (let i = 0; i < 20; i += 1) attachBasemap(map, catalogue, "map");
    /*
     * Twenty renders, nothing done. Each `removeLayer` here would have been one visible flash of
     * the neutral ground, even with the tiles warm in the cache.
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
      `addLayer:${BASEMAP_LAYER_ID}`,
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

describe("what the map components watch", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "components", "gis");

  for (const file of ["parcel-map.tsx", "parcel-geometry-map.tsx"]) {
    it(`${file} depends on basemapState.apply, never on the whole state`, () => {
      const source = readFileSync(join(dir, file), "utf8");
      expect(source).toContain("[basemapState.apply]");
      /*
       * `[basemapState]` or `[basemapState, view]` is the flicker. `apply` is memoised on
       * `[catalogue, failed, mode]` — the three things that change what the ground should be — so
       * depending on it means attaching when the reader chooses a background and not otherwise.
       */
      expect(source).not.toMatch(/\}, \[basemapState[,\]]/);
    });
  }

  it("useBasemap returns a memoised object", () => {
    const source = readFileSync(join(dir, "basemap-chrome.tsx"), "utf8");
    // A fresh object every render is a fresh dependency for every effect that watches it.
    expect(source).toMatch(/return useMemo\(/);
    expect(source).not.toMatch(/return \{ mode, failed, effectiveMode/);
  });
});
