import { describe, expect, it } from "vitest";

import {
  BOUNDARY_OVERLAP_REVIEW_THRESHOLD_M2,
  parcelAwaitsBoundaryReview,
  reviewBoundaryOverlaps,
  type BoundaryOverlapPair,
} from "../src/gis/boundary-overlaps";

/**
 * Sorting measured intersections into *a cartographer must look at this* and *somebody drew one
 * boundary twice*.
 *
 * The figures below are the shape of the December 2026 Bramadora delivery — six pairs between
 * 1,91 m² and 122,85 m², and 53 more each under 0,006 m² — with the 53 represented by three, since
 * what is asserted is the arithmetic and not the count of a private package.
 */
const REAL_SHAPED: readonly BoundaryOverlapPair[] = [
  { a: "94", b: "95", areaM2: 122.85 },
  { a: "29", b: "31", areaM2: 26.67 },
  { a: "87", b: "88", areaM2: 17.31 },
  { a: "129", b: "130", areaM2: 8.04 },
  { a: "118", b: "119", areaM2: 2.41 },
  { a: "113", b: "114", areaM2: 1.91 },
  { a: "40", b: "41", areaM2: 0.0051 },
  { a: "41", b: "42", areaM2: 0.0009 },
  { a: "60", b: "61", areaM2: 0.0002 },
];

describe("a boundary two drawings disagree about", () => {
  it("names the pairs above the threshold, largest first, and counts the rest", () => {
    const review = reviewBoundaryOverlaps(REAL_SHAPED);
    expect(review.pairsMeasured).toBe(9);
    expect(review.pendingReview).toHaveLength(6);
    expect(review.withinDigitisingTolerance).toBe(3);
    expect(review.pendingReview.map((p) => p.areaM2)).toEqual([
      122.85, 26.67, 17.31, 8.04, 2.41, 1.91,
    ]);
    expect(review.largestAreaM2).toBe(122.85);
    expect(review.thresholdM2).toBe(BOUNDARY_OVERLAP_REVIEW_THRESHOLD_M2);
  });

  it("lists the parcels concerned once each, sorted, and says nothing about which is right", () => {
    const review = reviewBoundaryOverlaps(REAL_SHAPED);
    expect(review.codesPendingReview).toEqual([
      "113",
      "114",
      "118",
      "119",
      "129",
      "130",
      "29",
      "31",
      "87",
      "88",
      "94",
      "95",
    ]);
    // There is no "correct" side on the review, because geometry cannot answer that question.
    expect(Object.keys(review.pendingReview[0]!).sort()).toEqual(["a", "areaM2", "b"]);
  });

  it("counts the pairs below the threshold rather than dropping them", () => {
    const slivers = REAL_SHAPED.filter((p) => p.areaM2 < 0.01);
    const review = reviewBoundaryOverlaps(slivers);
    expect(review.pairsMeasured).toBe(3);
    expect(review.pendingReview).toEqual([]);
    expect(review.withinDigitisingTolerance).toBe(3);
    expect(review.largestAreaM2).toBeNull();
    expect(review.codesPendingReview).toEqual([]);
  });

  it("a package with no intersecting pair reviews as empty, not as absent", () => {
    const review = reviewBoundaryOverlaps([]);
    expect(review.pairsMeasured).toBe(0);
    expect(review.pendingReview).toEqual([]);
    expect(review.withinDigitisingTolerance).toBe(0);
  });

  it("the threshold is a boundary, not a range: exactly at it is digitising noise", () => {
    const at = reviewBoundaryOverlaps([
      { a: "1", b: "2", areaM2: BOUNDARY_OVERLAP_REVIEW_THRESHOLD_M2 },
    ]);
    expect(at.pendingReview).toEqual([]);
    const over = reviewBoundaryOverlaps([
      { a: "1", b: "2", areaM2: BOUNDARY_OVERLAP_REVIEW_THRESHOLD_M2 + 0.001 },
    ]);
    expect(over.pendingReview).toHaveLength(1);
  });
});

describe("whether a parcel's boundary is under review", () => {
  it("is true for both sides of a pending pair and false for everything else", () => {
    const review = reviewBoundaryOverlaps(REAL_SHAPED);
    expect(parcelAwaitsBoundaryReview(review, "94")).toBe(true);
    expect(parcelAwaitsBoundaryReview(review, "95")).toBe(true);
    // A sliver pair is not a review: one boundary drawn twice is not a disagreement.
    expect(parcelAwaitsBoundaryReview(review, "40")).toBe(false);
    expect(parcelAwaitsBoundaryReview(review, "1")).toBe(false);
  });
});
