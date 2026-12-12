import { describe, expect, it } from "vitest";

import {
  analysisZoneBand,
  checkDeclaredChainageOrigin,
  CORRIDOR_INTAKE_STAGES,
  DELIVERED_FIGURES_SRID,
  inspectDeliveredExtent,
  layersExpectedForStage,
  PLAUSIBLE_EXTENT_DEGREES,
} from "../src/index";

/**
 * The preview validation that was missing (ADR-045 §4): a file whose numbers are in metres must not
 * enter in silence.
 *
 * Everything here is synthetic — invented coordinates in the zone the real delivery declares — and
 * no client cartography is involved.
 */

/** A small square, as a delivered polygon would arrive. */
function square(lon: number, lat: number, size = 0.0005) {
  return {
    type: "Polygon",
    coordinates: [
      [
        [lon, lat],
        [lon + size, lat],
        [lon + size, lat + size],
        [lon, lat + size],
        [lon, lat],
      ],
    ],
  };
}

const UTM_17S = 32_717;

describe("the figures received must be degrees, and nothing reprojects them", () => {
  it("accepts a delivery already normalised to EPSG:4326 in the declared zone", () => {
    const report = inspectDeliveredExtent([square(-79.58, -0.5)], UTM_17S, ["001"]);
    expect(report.problems).toEqual([]);
    expect(report.locationVerifiable).toBe(true);
    expect(report.bounds).not.toBeNull();
    expect(DELIVERED_FIGURES_SRID).toBe(4326);
  });

  /**
   * The case this module exists for. A UTM easting is hundreds of thousands, which is not a
   * longitude — and the importer reads every geometry as `ST_SetSRID(…, 4326)`, so without this
   * check the numbers would have been stored as degrees somewhere off the planet.
   */
  it("refuses figures in metres, and names the feature they came in", () => {
    const metres = {
      type: "Polygon",
      coordinates: [
        [
          [742_300, 9_944_100],
          [742_350, 9_944_100],
          [742_350, 9_944_150],
          [742_300, 9_944_150],
          [742_300, 9_944_100],
        ],
      ],
    };
    const report = inspectDeliveredExtent([metres], UTM_17S, ["002A"]);
    const codes = report.problems.map((p) => p.code);
    expect(codes).toContain("figures_not_in_degrees");
    expect(report.problems.find((p) => p.code === "figures_not_in_degrees")?.subjects).toEqual([
      "002A",
    ]);
  });

  it("says nothing about reprojecting by the source system", () => {
    // The detail text is what an operator reads, and it must not suggest the fix is a transform.
    const report = inspectDeliveredExtent(
      [
        {
          type: "LineString",
          coordinates: [
            [500_000, 9_900_000],
            [500_100, 9_900_100],
          ],
        },
      ],
      UTM_17S,
    );
    const detail = report.problems.find((p) => p.code === "figures_not_in_degrees")?.detail ?? "";
    expect(detail).toMatch(/converted to degrees before it is delivered/);
    expect(detail).toMatch(/nothing here reprojects/);
  });
});

describe("an extent the size of one corridor", () => {
  it("refuses a delivery larger than one road project plausibly covers", () => {
    const wide = {
      type: "LineString",
      coordinates: [
        [-79.6, -0.5],
        [-79.6 + PLAUSIBLE_EXTENT_DEGREES + 1, -0.5],
      ],
    };
    expect(inspectDeliveredExtent([wide], UTM_17S).problems.map((p) => p.code)).toContain(
      "extent_implausible",
    );
  });

  it("refuses a delivery with no extent at all", () => {
    const point = {
      type: "LineString",
      coordinates: [
        [-79.58, -0.5],
        [-79.58, -0.5],
      ],
    };
    expect(inspectDeliveredExtent([point], UTM_17S).problems.map((p) => p.code)).toContain(
      "extent_degenerate",
    );
  });
});

describe("where the declared analysis CRS applies", () => {
  it("derives the band from the code's own construction", () => {
    expect(analysisZoneBand(UTM_17S)).toEqual({
      zone: 17,
      hemisphere: "S",
      lonFrom: -84,
      lonTo: -78,
      latFrom: -80,
      latTo: 0,
    });
  });

  /**
   * Legal degrees, plausible extent, and nowhere near where the delivery says the project is. This
   * is the file in a local grid that the first two checks cannot catch.
   */
  it("refuses figures that are degrees but not in the declared zone", () => {
    const report = inspectDeliveredExtent([square(12.49, 41.9)], UTM_17S);
    expect(report.problems.map((p) => p.code)).toContain("location_outside_analysis_zone");
    expect(
      report.problems.find((p) => p.code === "location_outside_analysis_zone")?.detail,
    ).toMatch(/UTM zone 17S/);
  });

  it("tolerates a project just over a zone edge rather than crying wolf", () => {
    // Zone 17 runs to −78°; a corridor at −77,6° is normal and must not be refused.
    expect(inspectDeliveredExtent([square(-77.6, -3.8)], UTM_17S).problems).toEqual([]);
  });

  /**
   * A code outside the two WGS 84 UTM blocks says nothing about where it applies, so the question
   * is **not asked**. Reporting that honestly is the point: a refusal here would block a perfectly
   * good custom CRS on the strength of its number, which is what `describeEpsg` refuses to do.
   */
  it("reports an unverifiable location instead of inventing a band", () => {
    const report = inspectDeliveredExtent([square(-79.58, -0.5)], 3857);
    expect(report.analysisZone).toBeNull();
    expect(report.locationVerifiable).toBe(false);
    expect(report.problems.map((p) => p.code)).not.toContain("location_outside_analysis_zone");
  });
});

describe("which end of the axis is 0+000", () => {
  const origin = [-79.582, -0.5005] as const;
  const terminus = [-79.574, -0.5005] as const;

  it("agrees when the declaration names the first vertex", () => {
    const check = checkDeclaredChainageOrigin([-79.5821, -0.5005], origin, terminus);
    expect(check.nearerTo).toBe("origin");
    expect(check.problems).toEqual([]);
  });

  it("refuses an axis delivered in the opposite direction to the declaration", () => {
    const check = checkDeclaredChainageOrigin([-79.5739, -0.5005], origin, terminus);
    expect(check.nearerTo).toBe("terminus");
    expect(check.problems.map((p) => p.code)).toEqual(["chainage_origin_mismatch"]);
    expect(check.problems[0]?.detail).toMatch(/opposite direction/);
  });

  it("refuses a declared origin too far from either end to be the same point", () => {
    const check = checkDeclaredChainageOrigin([-79.62, -0.5005], origin, terminus);
    expect(check.nearerTo).toBe("origin");
    expect(check.problems.map((p) => p.code)).toEqual(["chainage_origin_mismatch"]);
  });
});

describe("the stages, and what each one carries", () => {
  it("an axis-only delivery expects no polygons, and an incorporation expects no axis", () => {
    expect(layersExpectedForStage("AXIS_ONLY")).toEqual(["alignment"]);
    expect(layersExpectedForStage("PARCELS_INCORPORATION")).toEqual(["parcels"]);
    expect(layersExpectedForStage("AXIS_AND_PARCELS")).toEqual(["alignment", "parcels"]);
    expect([...CORRIDOR_INTAKE_STAGES]).toHaveLength(3);
  });
});
