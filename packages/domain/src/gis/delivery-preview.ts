import { coordinatesBounds, collectPositions, type GeoBounds } from "./bounds";
import { describeEpsg } from "./crs";

/**
 * What can be checked about a delivered file **before** anything is written, from the numbers
 * themselves (ADR-043).
 *
 * ## Three coordinate systems, and only one of them is these numbers
 *
 * | Role | Where it lives | What this module does with it |
 * |---|---|---|
 * | the system the **source** declares | `sourceSrid`, recorded as provenance | **nothing** |
 * | the system of the **figures received** | the GeoJSON itself | must be EPSG:4326 — checked here |
 * | the **projected analysis** system | `analysisSrid`, where metres are computed | used to ask *where* |
 *
 * The importer reads every geometry as `ST_SetSRID(ST_GeomFromGeoJSON(…), 4326)` and does **not**
 * reproject. That is the established convention rather than an oversight: `sourceSrid` describes
 * the original survey and the figures arrive already normalised, so transforming again by
 * `sourceSrid` would turn degrees into metres in the data that follows the convention. The real
 * risk is the inverse — a **double** reprojection — so nothing here reprojects either. What was
 * missing, and is here, is the check that the figures are degrees at all.
 *
 * ## Why three checks and not one
 *
 * A file delivered in metres is usually caught by the first check, because UTM eastings are
 * hundreds of thousands. It is not *always*: a local grid, or coordinates offset to a site origin,
 * can produce numbers that are perfectly legal degrees and mean nothing. So the questions are
 * asked separately — *are these degrees at all?*, *is this extent the size of one road corridor?*,
 * *is it where the declared analysis CRS applies?* — and each one can fail on its own.
 *
 * ## It never guesses a CRS
 *
 * There is no inference here and no transform. When the analysis code is not one of the two WGS 84
 * UTM blocks, `describeEpsg` says nothing about where it applies, and this module reports the
 * location as **unverifiable** rather than inventing a band for it. An unverifiable location is a
 * fact on the plan, not a problem: the honest answer is *this product could not check*, and a
 * refusal would block a perfectly good custom CRS over the number alone.
 */

export const DELIVERED_FIGURES_SRID = 4326;

/** Legal degrees, by definition of the CRS the figures must be in. */
const MAX_ABS_LONGITUDE = 180;
const MAX_ABS_LATITUDE = 90;

/**
 * How large one road corridor's delivery may plausibly be, in degrees.
 *
 * Five degrees is roughly 550 km — far longer than the road corridors a study of this kind
 * covers, and the generosity is the point: the purpose is to notice a unit error, a merged
 * national layer or a stray vertex at the origin, not to decide how long a road may be. A project
 * whose corridor genuinely spans that much declares its own extent in its dataset, not here.
 */
export const PLAUSIBLE_EXTENT_DEGREES = 5;

/**
 * How far outside its nominal band a UTM zone is still used in practice. Projects legitimately sit
 * slightly over a zone edge, and refusing those would be a false alarm on correct data.
 */
export const ZONE_TOLERANCE_LON_DEGREES = 1.5;
export const ZONE_TOLERANCE_LAT_DEGREES = 1;

const UTM_ZONE_WIDTH_DEGREES = 6;

export type DeliveryPreviewProblemCode =
  | "figures_not_in_degrees"
  | "extent_implausible"
  | "extent_degenerate"
  | "location_outside_analysis_zone"
  | "chainage_origin_mismatch";

export interface DeliveryPreviewProblem {
  readonly code: DeliveryPreviewProblemCode;
  /** Operational text. Never an attribute value of a person. */
  readonly detail: string;
  /** Codes or row positions the problem is about. */
  readonly subjects: readonly string[];
}

/** Where a UTM code says it applies. Derived from the code's own construction, never looked up. */
export interface AnalysisZoneBand {
  readonly zone: number;
  readonly hemisphere: "N" | "S";
  readonly lonFrom: number;
  readonly lonTo: number;
  readonly latFrom: number;
  readonly latTo: number;
}

export interface DeliveryExtentReport {
  /** `[west, south, east, north]` of everything delivered, or null when nothing framed. */
  readonly bounds: GeoBounds | null;
  readonly positions: number;
  readonly spanLonDegrees: number | null;
  readonly spanLatDegrees: number | null;
  readonly analysisZone: AnalysisZoneBand | null;
  /**
   * False when the analysis code says nothing about where it applies. The location question was
   * then **not asked**, which is different from having been answered.
   */
  readonly locationVerifiable: boolean;
  readonly problems: readonly DeliveryPreviewProblem[];
}

/**
 * The band a WGS 84 UTM code places itself in, by arithmetic on the published rule (`32600 + zone`
 * north, `32700 + zone` south). Any other code answers null.
 */
export function analysisZoneBand(analysisSrid: number): AnalysisZoneBand | null {
  const described = describeEpsg(analysisSrid);
  if (described.utm === null) return null;
  const { zone, hemisphere } = described.utm;
  const lonFrom = -180 + UTM_ZONE_WIDTH_DEGREES * (zone - 1);
  return {
    zone,
    hemisphere,
    lonFrom,
    lonTo: lonFrom + UTM_ZONE_WIDTH_DEGREES,
    // The conventional extents of the UTM grid, which is what the code is claiming about itself.
    latFrom: hemisphere === "S" ? -80 : 0,
    latTo: hemisphere === "S" ? 0 : 84,
  };
}

/**
 * Ask the three questions of every delivered geometry at once.
 *
 * `geometries` are GeoJSON geometry objects as delivered. Nothing is parsed strictly here: a
 * geometry whose shape the importer will refuse for other reasons still contributes whatever
 * positions it holds, because a file in metres must be caught even when it is also malformed.
 */
export function inspectDeliveredExtent(
  geometries: ReadonlyArray<unknown>,
  analysisSrid: number,
  subjects: readonly string[] = [],
): DeliveryExtentReport {
  const problems: DeliveryPreviewProblem[] = [];
  const positions: Array<readonly [number, number]> = [];
  const offending: string[] = [];

  geometries.forEach((geometry, index) => {
    const coordinates =
      geometry !== null && typeof geometry === "object"
        ? (geometry as { coordinates?: unknown }).coordinates
        : undefined;
    const own = collectPositions(coordinates);
    positions.push(...own);
    const outOfRange = own.some(
      ([x, y]) => Math.abs(x) > MAX_ABS_LONGITUDE || Math.abs(y) > MAX_ABS_LATITUDE,
    );
    if (outOfRange) offending.push(subjects[index] ?? `row ${index + 1}`);
  });

  if (offending.length > 0) {
    problems.push({
      code: "figures_not_in_degrees",
      detail:
        `the delivered figures are outside the range of longitude and latitude, so they are not ` +
        `EPSG:${DELIVERED_FIGURES_SRID}. A file in metres is converted to degrees before it is ` +
        `delivered; nothing here reprojects it, because the figures of a correct delivery are ` +
        `already degrees and transforming those again would corrupt them`,
      subjects: offending,
    });
  }

  const bounds = positions.length > 0 ? coordinatesBounds(positions) : null;
  if (bounds === null) {
    return {
      bounds: null,
      positions: 0,
      spanLonDegrees: null,
      spanLatDegrees: null,
      analysisZone: analysisZoneBand(analysisSrid),
      locationVerifiable: analysisZoneBand(analysisSrid) !== null,
      problems,
    };
  }

  const [west, south, east, north] = bounds;
  const spanLon = east - west;
  const spanLat = north - south;

  if (spanLon > PLAUSIBLE_EXTENT_DEGREES || spanLat > PLAUSIBLE_EXTENT_DEGREES) {
    problems.push({
      code: "extent_implausible",
      detail:
        `the delivery spans ${spanLon.toFixed(3)}° of longitude and ${spanLat.toFixed(3)}° of ` +
        `latitude, more than the ${PLAUSIBLE_EXTENT_DEGREES}° one road corridor plausibly covers. ` +
        `A unit error, a national layer delivered whole, or one vertex left at the origin all look ` +
        `like this`,
      subjects: [],
    });
  }
  if (spanLon === 0 && spanLat === 0) {
    problems.push({
      code: "extent_degenerate",
      detail:
        "every delivered position is the same point, so the delivery has no extent at all. There " +
        "is nothing to place on a map and nothing to measure along",
      subjects: [],
    });
  }

  const analysisZone = analysisZoneBand(analysisSrid);
  if (analysisZone !== null) {
    const insideLon =
      east >= analysisZone.lonFrom - ZONE_TOLERANCE_LON_DEGREES &&
      west <= analysisZone.lonTo + ZONE_TOLERANCE_LON_DEGREES;
    const insideLat =
      north >= analysisZone.latFrom - ZONE_TOLERANCE_LAT_DEGREES &&
      south <= analysisZone.latTo + ZONE_TOLERANCE_LAT_DEGREES;
    if (!insideLon || !insideLat) {
      problems.push({
        code: "location_outside_analysis_zone",
        detail:
          `the delivery lies at longitude ${west.toFixed(3)}…${east.toFixed(3)} and latitude ` +
          `${south.toFixed(3)}…${north.toFixed(3)}, outside where EPSG:${analysisSrid} — UTM zone ` +
          `${analysisZone.zone}${analysisZone.hemisphere} — applies. Either the figures are not ` +
          `where the delivery says the project is, or the declared analysis CRS is the wrong zone`,
        subjects: [],
      });
    }
  }

  return {
    bounds,
    positions: positions.length,
    spanLonDegrees: spanLon,
    spanLatDegrees: spanLat,
    analysisZone,
    locationVerifiable: analysisZone !== null,
    problems,
  };
}

/**
 * Which end of the delivered axis is `0+000`, and whether the delivery agrees.
 *
 * ## Why direction cannot be validated, only confirmed
 *
 * A line has two ends and nothing in a GeoJSON says which one the study calls the start. Every
 * abscissa in the product is measured from the first vertex, so if the file arrives drawn the other
 * way round, every chainage is the corridor's length minus the right one — a set of numbers that
 * are individually plausible and collectively wrong. No arithmetic over the coordinates can detect
 * that, because both directions are legal geometry.
 *
 * So the product does two things instead of guessing. It **reports** the end it will treat as the
 * origin, with its coordinates, so a cartographer can recognise it; and when the delivery
 * **declares** the origin, it checks the declaration against the geometry. The decisive comparison
 * needs no tolerance: a declared origin closer to the far end means the axis is drawn backwards.
 */
export const CHAINAGE_ORIGIN_TOLERANCE_DEGREES = 0.01;

export interface ChainageOriginCheck {
  /** Degrees between the declared point and each end. Not metres: nothing is reprojected here. */
  readonly toOriginDegrees: number;
  readonly toTerminusDegrees: number;
  readonly nearerTo: "origin" | "terminus";
  readonly problems: readonly DeliveryPreviewProblem[];
}

function separation(a: readonly [number, number], b: readonly [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function checkDeclaredChainageOrigin(
  declared: readonly [number, number],
  origin: readonly [number, number],
  terminus: readonly [number, number],
): ChainageOriginCheck {
  const toOriginDegrees = separation(declared, origin);
  const toTerminusDegrees = separation(declared, terminus);
  const nearerTo: "origin" | "terminus" =
    toTerminusDegrees < toOriginDegrees ? "terminus" : "origin";
  const problems: DeliveryPreviewProblem[] = [];
  if (nearerTo === "terminus") {
    problems.push({
      code: "chainage_origin_mismatch",
      detail:
        "the declared origin of the chainage is nearer the far end of the delivered axis than its " +
        "first vertex, so the axis is drawn in the opposite direction to the one the delivery " +
        "states. Every abscissa measured from it would run backwards along the corridor",
      subjects: [],
    });
  } else if (toOriginDegrees > CHAINAGE_ORIGIN_TOLERANCE_DEGREES) {
    problems.push({
      code: "chainage_origin_mismatch",
      detail:
        `the declared origin of the chainage is ${toOriginDegrees.toFixed(4)}° from the first ` +
        `vertex of the delivered axis, further than the ${CHAINAGE_ORIGIN_TOLERANCE_DEGREES}° ` +
        `that reads as the same point. The axis may start short of, or past, where the study ` +
        `measures from`,
      subjects: [],
    });
  }
  return { toOriginDegrees, toTerminusDegrees, nearerTo, problems };
}

/**
 * What a delivery says about its own condition, as words a surface renders through
 * `vocabulary.deliveryCondition` (ADR-025: a stored value is never rendered; a label for it is).
 *
 * *Preliminary draft* is not a lesser import — it is imported, activated and measured exactly like
 * a definitive one. It is a statement the delivery made about itself, and the product shows it so
 * nobody quotes a figure from a draft believing it final.
 */
export const SPATIAL_DELIVERY_CONDITIONS = ["PRELIMINARY_DRAFT", "FINAL"] as const;
export type SpatialDeliveryCondition = (typeof SPATIAL_DELIVERY_CONDITIONS)[number];

/**
 * The three stages a corridor delivery can arrive in (ADR-043).
 *
 * `AXIS_ONLY` exists because that is what happens: a cartographer delivers the road axis first and
 * the parcel polygons days later. It writes **no parcel at all** — a parcel's side and chainage are
 * derived against the axis and `app.parcel.side` is NOT NULL, so there is no "unknown" to store and
 * inventing one would be a position nobody surveyed.
 *
 * `PARCELS_INCORPORATION` is the second half: the polygons, measured then, against the axis version
 * the delivery names.
 */
export const CORRIDOR_INTAKE_STAGES = [
  "AXIS_ONLY",
  "PARCELS_INCORPORATION",
  "AXIS_AND_PARCELS",
] as const;
export type CorridorIntakeStage = (typeof CORRIDOR_INTAKE_STAGES)[number];

/** Which layers a stage expects to carry. Anything else in the package is a problem, not a bonus. */
export function layersExpectedForStage(
  stage: CorridorIntakeStage,
): ReadonlyArray<"alignment" | "parcels"> {
  if (stage === "AXIS_ONLY") return ["alignment"];
  if (stage === "PARCELS_INCORPORATION") return ["parcels"];
  return ["alignment", "parcels"];
}
