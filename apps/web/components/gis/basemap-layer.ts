import type { BasemapCatalogue, BasemapMode, BasemapTileSource } from "@eia/domain";
import { basemapSourceFor, basemapTileUrl, tileForLonLat } from "@eia/domain";
import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * Attaching and detaching the reference background, without ever touching the project's layers.
 *
 * One raster source and one raster layer, inserted **below** everything the study delivered. The
 * whole point of the shape is that the background is removable: changing it, losing it or never
 * having it are the same operation on one layer, and none of them can disturb the evidence above.
 *
 * Deliberately not `map.setStyle()`. Swapping the style tears down every source and layer, so the
 * project's geometry would be rebuilt on each change and the surface would show nothing while the
 * new style loaded — turning a cosmetic preference into a moment where the study disappears.
 */
export const BASEMAP_SOURCE_ID = "reference-basemap";
export const BASEMAP_LAYER_ID = "reference-basemap-tiles";

/**
 * The project layer the background must stay underneath — asked of the style, not listed here.
 *
 * This **was** a hand-written list of layer ids, and the list was wrong. It held the Explorer's
 * layers and none of the parcel sheet's: `neighbours-fill`, `neighbours-line`, `parcel-fill`,
 * `parcel-halo`, `parcel-line` were all absent. So on a parcel's own map the search found
 * `alignment-halo` when the project had an alignment — inserting the raster *above* the neighbours
 * and the parcel — and found **nothing at all** when it did not, which makes `addLayer` append:
 * the provider's imagery on top of the polygon the whole screen exists to show.
 *
 * Adding the five missing ids would have fixed today and broken again at the next layer somebody
 * adds, silently and in the one direction that matters. So the question is asked of the map
 * instead: every one of these maps builds its style as a `background` layer followed by the
 * project's layers in z-order, and the raster is inserted before the first of them. "The first
 * layer that is neither the neutral ground nor the background itself" is therefore exactly the
 * lowest project layer, on all three surfaces, and stays correct without being maintained.
 *
 * The resulting order is the one the surfaces promise: neutral ground, provider imagery, areas of
 * influence, parcels and neighbours, alignment, the selected parcel's halo and limits, and the
 * informative layers above everything.
 */
const NOT_PROJECT_LAYERS = new Set(["background", BASEMAP_LAYER_ID]);

function firstProjectLayer(map: MapLibreMap): string | undefined {
  const layers = map.getStyle?.()?.layers ?? [];
  return layers.find((layer) => !NOT_PROJECT_LAYERS.has(layer.id))?.id;
}

/**
 * Tie one map instance to one background selection, and untie it cleanly.
 *
 * Two defects live here, and both are about *identity*: which map, and which request.
 *
 * **Which map.** The background used to be applied through a ref that the map-building effect
 * nulled in its own cleanup. Narrowing that effect's dependencies — the right fix for the
 * flicker — meant a rebuilt map (a new `view`, a different parcel) came up with the ref empty and
 * **no background at all**: the style loaded, the `load` handler called nothing, and the reader
 * got the neutral ground with no way to ask again except to change the selection by hand.
 * Binding is now an effect that depends on the map's own identity, so a new instance gets a new
 * binding.
 *
 * **Which request.** `apply` probes the provider over the network and returns an abort function.
 * Both callers threw that function away, so a slow answer arrived after the reader had moved on
 * and overwrote what they had chosen: ask for *Mapa*, switch to *Satélite* while it is in flight,
 * and the late *Mapa* reply would paint streets under a selector that said satellite. The same
 * race could bring a background back after *Sin fondo*, or take a working one away when the
 * abandoned request turned out to be a 403. Returning the abort function from the binding means
 * the last selection always wins, because every earlier one is cancelled.
 *
 * `built` exists because MapLibre's `load` fires once and never again: a map that has already
 * loaded must be applied to now, and one that has not must wait. One path either way — never
 * both, which would attach the background twice on first paint.
 */
export function bindBasemap(
  map: MapLibreMap,
  node: HTMLElement,
  built: boolean,
  apply: (map: MapLibreMap, node: HTMLElement) => () => void,
): () => void {
  let cancel: (() => void) | undefined;
  const start = (): void => {
    cancel = apply(map, node);
  };

  if (built) start();
  else map.once("load", start);

  return () => {
    map.off("load", start);
    cancel?.();
  };
}

export function detachBasemap(map: MapLibreMap): void {
  if (map.getLayer(BASEMAP_LAYER_ID)) map.removeLayer(BASEMAP_LAYER_ID);
  if (map.getSource(BASEMAP_SOURCE_ID)) map.removeSource(BASEMAP_SOURCE_ID);
}

/**
 * Draw this background under the project, replacing whatever was there.
 *
 * Returns the source it attached, or `null` for "no background" — which is a legitimate outcome
 * and not a failure: the neutral ground painted by the style's `background` layer is then what a
 * reader sees, exactly as before any of this existed.
 */
export function attachBasemap(
  map: MapLibreMap,
  catalogue: BasemapCatalogue,
  mode: BasemapMode,
): BasemapTileSource | null {
  const source = basemapSourceFor(catalogue, mode);
  if (!source) {
    detachBasemap(map);
    return null;
  }

  /*
   * Already showing exactly this? Then do nothing at all.
   *
   * The dependency fix in `parcel-map.tsx` is what stopped this function being called on every
   * render; this is the second line, and it is the one that makes a repeat call *harmless* rather
   * than merely rare. Removing a raster layer and adding it back is a visible flash of the neutral
   * ground even when the tiles are warm in the browser's cache, so "attach the background that is
   * already attached" must not be a redraw — it must be nothing.
   *
   * Compared by the tile template, which is what actually determines the picture: the mode alone
   * would not notice a provider or key change, and MapLibre keeps no record of why a source was
   * added.
   */
  const existing = map.getSource(BASEMAP_SOURCE_ID);
  if (map.getLayer(BASEMAP_LAYER_ID) && existing) {
    const attached = (existing as { tiles?: ReadonlyArray<string> }).tiles ?? [];
    const same =
      attached.length === source.tiles.length &&
      attached.every((url, index) => url === source.tiles[index]);
    if (same) return source;
  }

  detachBasemap(map);

  map.addSource(BASEMAP_SOURCE_ID, {
    type: "raster",
    tiles: [...source.tiles],
    tileSize: source.tileSize,
    maxzoom: source.maxZoom,
  });
  map.addLayer(
    {
      id: BASEMAP_LAYER_ID,
      type: "raster",
      source: BASEMAP_SOURCE_ID,
      // Imagery is busy; a fraction of the neutral ground showing through takes the edge off it
      // without washing out the ground a reader is trying to see.
      paint: { "raster-opacity": mode === "satellite" ? 0.92 : 1 },
    },
    firstProjectLayer(map),
  );
  return source;
}

/**
 * Ask the provider for one tile, and believe the answer.
 *
 * MapLibre does **not** report a raster tile that answers 404, 403 or nothing at all: the tile is
 * simply never painted, and the map goes on looking like a map that happens to be empty. A reader
 * would be left to work out for themselves whether the background is missing or the ground is
 * genuinely featureless — so availability is asked directly, with one request for a tile covering
 * the project.
 *
 * A single tile, at a zoom every world provider serves. It is the same request the map would make
 * anyway, so a working provider pays nothing for it; a broken one is found in one round trip
 * instead of never.
 *
 * Any outcome that is not a plain success — a 4xx, a 5xx, a CORS refusal, a network failure, an
 * abort — is "no background". Failing towards the neutral ground is always safe: the study's own
 * layers are already drawn and are not involved.
 */
export async function probeBasemap(
  map: MapLibreMap,
  catalogue: BasemapCatalogue,
  mode: BasemapMode,
  signal?: AbortSignal,
): Promise<boolean> {
  const source = basemapSourceFor(catalogue, mode);
  if (!source) return false;
  const centre = map.getCenter();
  const url = basemapTileUrl(source, tileForLonLat(centre.lng, centre.lat, PROBE_ZOOM));
  if (!url) return false;
  try {
    const response = await fetch(url, signal ? { signal } : {});
    return response.ok;
  } catch {
    return false;
  }
}

/** Low enough that every world-wide provider has it, high enough to be a real tile. */
const PROBE_ZOOM = 10;
