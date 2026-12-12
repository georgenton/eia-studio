/**
 * Two delivered parcels claiming the same ground, and what this product is allowed to do about it.
 *
 * ## It reports, it does not repair
 *
 * A real delivery overlaps. The Bramadora package of December 2026 carried 170 polygons and 59
 * intersecting pairs: six of them between 1,9 m² and 123 m², and the remaining 53 each under
 * 0,006 m². Nothing here clips, snaps, buffers, simplifies or takes the difference, and nothing
 * infers that two overlapping polygons are "really" one parcel. A boundary this product moved
 * silently is a boundary nobody surveyed, and a cartographer asked to review one would be reviewing
 * our arithmetic rather than their own survey.
 *
 * So the overlap is a **finding addressed to a person**: these two parcels disagree about this much
 * ground, go and look. It does not block the import — refusing the package would leave the study
 * with no cartography at all over 123 m² of a 170-parcel corridor — and it does not become a
 * quality finding either, because `quality_finding` names a deterministic rule in the Quality Gate's
 * own catalogue and this is a property of one delivered layer (ADR-020, ADR-035 §1).
 *
 * ## Why a threshold, and why both sides of it are reported
 *
 * Two parcels that share a boundary are *adjacent*, not overlapping: a shared edge intersects in a
 * line, whose area is zero. What produces a tiny positive area is the same edge digitised twice —
 * each run of the pen landing on coordinates that round differently at the seventh decimal — and
 * tens of those in one package say nothing except that a human drew it. A hundred square metres
 * says something else entirely.
 *
 * The threshold separates those two statements. It does **not** hide the first: the count below it
 * is reported with the threshold that produced it, so a reader can see that 53 pairs were measured
 * and judged to be digitising noise rather than silently dropped. Raising or lowering it changes
 * which pairs are named, never whether they were counted.
 */

/**
 * Above this many square metres, an intersection is a disagreement about where a boundary runs;
 * below it, it is one boundary drawn twice.
 *
 * 0,05 m² is five hundred square centimetres. A shared frontage digitised twice at the precision
 * GeoJSON is normally delivered in produces slivers an order of magnitude smaller than this, and
 * no surveyed disagreement is anywhere near this small. It is deliberately a constant and not a
 * project configuration: a tenant able to raise it to 200 m² could make a real overlap disappear
 * from the screen, which is the one outcome this module exists to prevent.
 */
export const BOUNDARY_OVERLAP_REVIEW_THRESHOLD_M2 = 0.05;

/** One measured intersection between two delivered polygons, in the analysis CRS. */
export interface BoundaryOverlapPair {
  /** The two parcels' delivered codes — provisional references, never a person or an owner. */
  readonly a: string;
  readonly b: string;
  readonly areaM2: number;
}

export interface BoundaryOverlapReview {
  /** How many intersecting pairs were measured at all, on both sides of the threshold. */
  readonly pairsMeasured: number;
  /**
   * The pairs a cartographer is asked to look at, largest first. Named, with their areas, so the
   * review has somewhere to start.
   */
  readonly pendingReview: readonly BoundaryOverlapPair[];
  /** Pairs below the threshold: counted and not named. One boundary drawn twice. */
  readonly withinDigitisingTolerance: number;
  readonly thresholdM2: typeof BOUNDARY_OVERLAP_REVIEW_THRESHOLD_M2;
  /** The parcel codes appearing in at least one pair pending review, sorted. */
  readonly codesPendingReview: readonly string[];
  /** The largest single disagreement, or null when there is none. */
  readonly largestAreaM2: number | null;
}

/**
 * Sort the measured intersections into *a person must look at this* and *somebody drew a line
 * twice*, and say how many of each there were.
 *
 * Pure arithmetic over areas somebody else measured: it opens no transaction, reads no row and
 * reaches no conclusion about which of the two parcels is right. Which one is right is not a
 * question geometry can answer.
 */
export function reviewBoundaryOverlaps(
  pairs: readonly BoundaryOverlapPair[],
): BoundaryOverlapReview {
  const pending = pairs
    .filter((p) => p.areaM2 > BOUNDARY_OVERLAP_REVIEW_THRESHOLD_M2)
    .slice()
    .sort((x, y) => y.areaM2 - x.areaM2 || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  const codes = new Set<string>();
  for (const pair of pending) {
    codes.add(pair.a);
    codes.add(pair.b);
  }
  return {
    pairsMeasured: pairs.length,
    pendingReview: pending,
    withinDigitisingTolerance: pairs.length - pending.length,
    thresholdM2: BOUNDARY_OVERLAP_REVIEW_THRESHOLD_M2,
    codesPendingReview: [...codes].sort((a, b) => a.localeCompare(b)),
    largestAreaM2: pending[0]?.areaM2 ?? null,
  };
}

/**
 * Whether a parcel should be used for a definitive assignment yet.
 *
 * *Discouraged*, not forbidden. A parcel whose boundary is under review can be visited, surveyed
 * and photographed — the household is there and the work is real — and the field team is told that
 * the polygon they see may move. Blocking the assignment would stop the survey over a review
 * nobody has scheduled; saying nothing would let a definitive affectation rest on a boundary two
 * drawings disagree about.
 */
export function parcelAwaitsBoundaryReview(
  review: BoundaryOverlapReview,
  parcelCode: string,
): boolean {
  return review.codesPendingReview.includes(parcelCode);
}
