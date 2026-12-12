import { describe, expect, it } from "vitest";

import { corridorIntakeInputSchema } from "../src/gis/corridor-intake";

/**
 * A delivery date the database cannot accept is refused by the preview, not by the write.
 *
 * `receivedAt` reaches two inserts as `::timestamptz`. While it was validated as
 * `z.string().min(4).max(40)`, the operator's own spelling of a date — `11 dic 2026`, which is how
 * the delivery itself is dated — passed validation, `plan` answered `applicable: true`, and `apply`
 * then aborted at the first insert with `invalid input syntax for type timestamp with time zone`.
 * Nothing was written, because the whole import is one transaction; but a preview that approves
 * what the write rejects teaches the operator that the preview means nothing.
 *
 * This is the real sequence, observed loading the 170-parcel delivery into a rehearsal database on
 * 11 December 2026, and these are the two cases it turns on.
 */
const BASE = {
  tenantSlug: "a-firm",
  projectSlug: "a-road",
  sourceLabel: "a delivery",
  sourceSha256: "a".repeat(64),
  sourceSrid: 32717,
  analysisSrid: 32717,
  parcelCodeField: "codigo_predio",
  condition: "PRELIMINARY_DRAFT",
  alignmentLabel: "an axis",
  alignment: {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { nombre: "an axis" },
        geometry: {
          type: "LineString",
          coordinates: [
            [-78.9, -3.9],
            [-78.8, -3.8],
          ],
        },
      },
    ],
  },
  parcels: {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { codigo_predio: "1" },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [-78.9, -3.9],
              [-78.89, -3.9],
              [-78.89, -3.89],
              [-78.9, -3.9],
            ],
          ],
        },
      },
    ],
  },
} as const;

const parse = (receivedAt: string) => corridorIntakeInputSchema.safeParse({ ...BASE, receivedAt });

describe("a corridor delivery's receivedAt", () => {
  it("refuses the human-readable date that used to reach the insert", () => {
    const outcome = parse("11 dic 2026");
    expect(outcome.success).toBe(false);
    if (outcome.success) return;
    // The refusal names this field. An assertion on `success` alone would also pass if some
    // other part of the descriptor were invalid, which is how a test stops testing anything.
    expect(new Set(outcome.error.issues.map((i) => i.path.join(".")))).toEqual(
      new Set(["receivedAt"]),
    );
    expect(outcome.error.issues[0]?.message).toContain("ISO-8601");
  });

  it("refuses a locale date, because 11/12/2026 is two different days", () => {
    const outcome = parse("11/12/2026");
    expect(outcome.success).toBe(false);
    if (!outcome.success) {
      expect(new Set(outcome.error.issues.map((i) => i.path.join(".")))).toEqual(
        new Set(["receivedAt"]),
      );
    }
  });

  it("refuses a date that does not exist, which the parser would have slid into March", () => {
    const outcome = parse("2026-02-31");
    expect(outcome.success).toBe(false);
    if (!outcome.success) {
      expect(new Set(outcome.error.issues.map((i) => i.path.join(".")))).toEqual(
        new Set(["receivedAt"]),
      );
    }
  });

  it("accepts an ISO date and an ISO instant", () => {
    expect(parse("2026-12-11").success).toBe(true);
    expect(parse("2026-12-11T00:00:00-05:00").success).toBe(true);
  });
});
