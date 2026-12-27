import {
  applyCorridorIntake,
  loadCorridorStage,
  planCorridorIntake,
  type CorridorIntakeInput,
} from "../src/index";
import {
  BOUNDARY_OVERLAP_REVIEW_THRESHOLD_M2,
  CAPABILITY_KEYS,
  PROJECT_ROLE_PERMISSIONS,
  type CapabilitySet,
  type ProjectRole,
  type RequestContext,
} from "@eia/domain";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  asContext,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  type TwoTenantWorld,
} from "@eia/testing";
import { refuseDestination } from "../src/gis/destination-guard";

/**
 * Loading a real, provisional cartographic package **through the product's own authorized path**:
 * the axis and the polygons together, in `PRELIMINARY_DRAFT`, by a *Gestor de información*.
 *
 * Everything here is **written out in this file**. The package this was built for is private, is
 * never copied into the repository and is never read by a test: the geometry below is a line and
 * six squares whose coordinates this file invents, in the UTM zone the real delivery declares.
 *
 * Five questions, each asserted separately, because `problems: []` does not demonstrate that a map
 * was imported:
 *
 *   1. a delivery whose figures are degrees and whose `sourceSrid` says UTM keeps its coordinates;
 *   2. the identical package twice writes nothing the second time and changes no identifier;
 *   3. `IDENTITY_CONFIRMATION_REQUIRED` fires on a second package and the operator's flag does not
 *      lift it;
 *   4. overlapping boundaries are named for review and **not one vertex is moved**;
 *   5. a `PROJECT_DATA_MANAGER` may import and a `FIELD_TECHNICIAN` may not.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;

const SHA_FIRST = "1".repeat(64);
const SHA_SECOND = "2".repeat(64);

/** The latitude the squares sit at, so the expected areas below can be reasoned about. */
const LAT = -0.5;
const LON = -79.58;
/** The side of every square, in degrees. 0,0005° is roughly 55 m here. */
const SIDE = 0.0005;
/**
 * Overlaps chosen to straddle the review threshold, in the proportions the real package showed.
 *
 * At this latitude a degree of longitude is about 111,3 km, so `2e-5°` is about 2,2 m and an
 * overlap 2,2 m deep along a 55 m edge is roughly 123 m² — the size of the largest disagreement in
 * the December 2026 delivery. `1e-9°` is about a tenth of a millimetre: one boundary digitised
 * twice, and roughly 0,006 m², which is the size of that delivery's 53 other pairs.
 */
const REVIEWABLE_OVERLAP_DEGREES = 0.00002;
const SLIVER_OVERLAP_DEGREES = 0.000000001;

function contextFor(role: ProjectRole): RequestContext {
  const capabilities = Object.fromEntries(
    CAPABILITY_KEYS.map((k: string) => [k, true]),
  ) as CapabilitySet;
  return {
    requestId: randomUUID(),
    userId: w.ownerA.id,
    tenantId: w.tenantA.id,
    tenantSlug: w.tenantA.slug,
    tenantMembershipId: w.ownerA.membershipId,
    tenantRole: "OWNER",
    projectId: w.projectX.id,
    projectSlug: w.projectX.slug,
    projectMembershipId: randomUUID(),
    projectRole: role,
    implicitOwnerProjectAccess: false,
    permissions: PROJECT_ROLE_PERMISSIONS[role],
    capabilities,
    locale: "es-EC",
  };
}

function square(lon: number, lat: number, size = SIDE) {
  return {
    type: "Polygon" as const,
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

/**
 * Six polygons that reproduce, in miniature, the three relationships the real package contains:
 *
 *   * `1` and `2` are separate, with a gap between them;
 *   * `94` and `95` **overlap by about 123 m²** — a disagreement about where the boundary runs;
 *   * `113` and `114` overlap by a tenth of a millimetre — one boundary drawn twice;
 *   * `95` and `113` **share an edge exactly**, which is adjacency and not an overlap at all.
 *
 * The codes are the delivery's own provisional references, as text, unpadded, exactly as `1`…`170`
 * arrive. Nothing here is a cadastral identifier and nothing is anybody's name.
 */
function parcelsLayer(): unknown {
  const a = LON;
  const b = LON + 0.001;
  const c = LON + 0.002;
  // `95` starts inside `94` by the reviewable overlap.
  const d = c + SIDE - REVIEWABLE_OVERLAP_DEGREES;
  // `113` starts exactly where `95` ends: a shared edge, zero area.
  const e = d + SIDE;
  // `114` starts a tenth of a millimetre inside `113`.
  const f = e + SIDE - SLIVER_OVERLAP_DEGREES;
  return {
    type: "FeatureCollection",
    features: (
      [
        ["1", a],
        ["2", b],
        ["94", c],
        ["95", d],
        ["113", e],
        ["114", f],
      ] as ReadonlyArray<[string, number]>
    ).map(([code, lon], i) => ({
      type: "Feature",
      properties: { codigo_predio: code, source_row: i + 1 },
      geometry: square(lon, LAT),
    })),
  };
}

const axisLayer = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { nombre: "Eje sintético" },
      geometry: {
        type: "LineString" as const,
        coordinates: [
          [-79.582, -0.5005],
          [-79.578, -0.5005],
          [-79.574, -0.5005],
        ],
      },
    },
  ],
};

/**
 * The descriptor an authorized operator submits: both layers in one package, `PRELIMINARY_DRAFT`,
 * and `sourceSrid` declaring UTM 17 S while the figures inside are degrees. That combination is
 * the point of case 1 below and is **not** a mistake in the fixture.
 */
function delivery(overrides: Partial<CorridorIntakeInput> = {}): CorridorIntakeInput {
  return {
    tenantSlug: w.tenantA.slug,
    projectSlug: w.projectX.slug,
    sourceLabel: "paquete-sintetico.rar",
    sourceSha256: SHA_FIRST,
    receivedAt: "2026-12-11T00:00:00Z",
    sourceSrid: 32717,
    analysisSrid: 32717,
    parcelCodeField: "codigo_predio",
    condition: "PRELIMINARY_DRAFT",
    stage: "AXIS_AND_PARCELS",
    alignment: axisLayer,
    parcels: parcelsLayer(),
    alignmentLabel: "Eje de ejemplo",
    identityConfirmedForNewPackage: false,
    activate: true,
    ...overrides,
  };
}

async function approved(ctx: RequestContext, i: CorridorIntakeInput): Promise<string> {
  return (await planCorridorIntake(db.runtime, ctx, i)).fingerprint;
}

async function countIn(ctx: RequestContext, table: string): Promise<number> {
  return asContext(db.runtime, ctx, async (tx) => {
    const r = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.raw(table)}`,
    );
    return (r.rows ?? (r as unknown as { n: number }[]))[0]?.n ?? 0;
  });
}

/** The stored ring of one parcel, as GeoJSON, at full precision. */
async function storedRing(ctx: RequestContext, code: string): Promise<number[][]> {
  return asContext(db.runtime, ctx, async (tx) => {
    const r = await tx.execute<{ g: string }>(sql`
      select ST_AsGeoJSON(g.geom, 15) as g
        from app.parcel_geometry g
        join app.parcel p on p.tenant_id = g.tenant_id and p.id = g.parcel_id
       where g.tenant_id = ${ctx.tenantId} and p.parcel_code = ${code}
       order by g.created_at desc
       limit 1`);
    const row = (r.rows ?? (r as unknown as { g: string }[]))[0];
    const parsed = JSON.parse(row!.g) as { coordinates: number[][][][] };
    // `ST_Multi` wrapped it, so the first polygon's exterior ring.
    return parsed.coordinates[0]![0]!;
  });
}

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
});

beforeEach(async () => {
  await db.migrator.execute(sql`
    delete from app.parcel_geometry;
    delete from app.alignment;
    delete from app.parcel;
    delete from app.spatial_dataset_version;
    delete from app.spatial_dataset;
  `);
});

describe("1 · a delivery already in degrees is not reprojected by what sourceSrid declares", () => {
  it("stores the delivered coordinates unchanged, in 4326, and records UTM as provenance", async () => {
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    const input = delivery();
    const result = await applyCorridorIntake(db.runtime, ctx, input, await approved(ctx, input));
    expect(result.applied).toBe(true);

    /*
     * The decisive assertion of this whole file. `sourceSrid` is 32717 and the figures are degrees;
     * transforming them again by `sourceSrid` would read -79,58 as an easting and put the parcel
     * somewhere off the coast of Africa, or fail inside PROJ. The ring that comes back is the ring
     * that went in.
     */
    const ring = await storedRing(ctx, "1");
    expect(ring[0]![0]).toBeCloseTo(LON, 9);
    expect(ring[0]![1]).toBeCloseTo(LAT, 9);
    expect(ring[2]![0]).toBeCloseTo(LON + SIDE, 9);
    expect(ring[2]![1]).toBeCloseTo(LAT + SIDE, 9);

    const stored = await asContext(db.runtime, ctx, async (tx) => {
      const r = await tx.execute<{
        srid: number;
        source_srid: number;
        analysis_srid: number;
        area_m2: string;
        length_m: string;
      }>(sql`
        select ST_SRID(g.geom) as srid, v.source_srid, v.analysis_srid,
               g.area_m2::text as area_m2,
               (select a.length_m::text from app.alignment a
                 where a.tenant_id = g.tenant_id limit 1) as length_m
          from app.parcel_geometry g
          join app.spatial_dataset_version v
            on v.tenant_id = g.tenant_id and v.id = g.dataset_version_id
         limit 1`);
      return (r.rows ?? (r as unknown as Record<string, never>[]))[0]!;
    });
    // Canonical storage is 4326 (ADR-017); what the source declared is kept beside it, not applied.
    expect(stored.srid).toBe(4326);
    expect(stored.source_srid).toBe(32717);
    expect(stored.analysis_srid).toBe(32717);
    /*
     * And `analysisSrid` *is* used, for metres. A 0,0005° square is about 55 m on a side, so its
     * area is of the order of 3 000 m². Had the area been computed in degrees it would be 2,5e-7,
     * and had the geometry been transformed twice it would be astronomically wrong.
     */
    expect(Number(stored.area_m2)).toBeGreaterThan(2_500);
    expect(Number(stored.area_m2)).toBeLessThan(3_500);
    // The axis spans 0,008° of longitude: about 890 m.
    expect(Number(stored.length_m)).toBeGreaterThan(800);
    expect(Number(stored.length_m)).toBeLessThan(1_000);
  });

  it("refuses figures that are metres rather than transforming them, and writes nothing", async () => {
    /*
     * There is **no UTM input path**, and this is the assertion that says so. A package whose
     * numbers are eastings and northings is refused by name; it is never reprojected on the
     * strength of `sourceSrid`, because a correct delivery's figures are already degrees and
     * transforming those would corrupt them.
     */
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    const metres = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { codigo_predio: "1" },
          geometry: {
            type: "Polygon" as const,
            coordinates: [
              [
                [657_000, 9_944_000],
                [657_050, 9_944_000],
                [657_050, 9_944_050],
                [657_000, 9_944_050],
                [657_000, 9_944_000],
              ],
            ],
          },
        },
      ],
    };
    const plan = await planCorridorIntake(db.runtime, ctx, delivery({ parcels: metres }));
    expect(plan.problems.map((p) => p.code)).toContain("figures_not_in_degrees");
    expect(plan.applicable).toBe(false);
    expect(await countIn(ctx, "app.parcel")).toBe(0);
  });
});

describe("2 · the identical package twice", () => {
  it("writes nothing the second time and changes no identifier", async () => {
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    const input = delivery();

    const first = await planCorridorIntake(db.runtime, ctx, input);
    // Four outcomes, stated separately. None of them is implied by any other.
    expect(first.problems).toEqual([]);
    expect(first.refusal).toBeNull();
    expect(first.applicable).toBe(true);
    expect(first.reusesExistingVersions).toBe(false);
    expect(await countIn(ctx, "app.parcel")).toBe(0);

    const applied = await applyCorridorIntake(db.runtime, ctx, input, first.fingerprint);
    expect(applied.applied).toBe(true);
    expect(applied.noop).toBe(false);
    expect(applied.parcelsCreated).toBe(6);
    expect(applied.activations).toHaveLength(2);

    const before = await asContext(db.runtime, ctx, async (tx) => {
      const r = await tx.execute<{ id: string; code: string }>(
        sql`select id, parcel_code as code from app.parcel order by parcel_code`,
      );
      return r.rows ?? (r as unknown as { id: string; code: string }[]);
    });
    const provenanceBefore = await countIn(ctx, "app.provenance_record");

    const second = await planCorridorIntake(db.runtime, ctx, input);
    // Clean *and* already here: two different facts, and the second is the one that matters.
    expect(second.problems).toEqual([]);
    expect(second.refusal).toBeNull();
    expect(second.applicable).toBe(true);
    expect(second.reusesExistingVersions).toBe(true);

    const repeat = await applyCorridorIntake(db.runtime, ctx, input, second.fingerprint);
    expect(repeat.noop).toBe(true);
    expect(repeat.applied).toBe(false);
    expect(repeat.parcelsCreated).toBe(0);
    expect(repeat.geometriesWritten).toBe(0);
    expect(repeat.activations).toEqual([]);

    const after = await asContext(db.runtime, ctx, async (tx) => {
      const r = await tx.execute<{ id: string; code: string }>(
        sql`select id, parcel_code as code from app.parcel order by parcel_code`,
      );
      return r.rows ?? (r as unknown as { id: string; code: string }[]);
    });
    // The same rows, with the same UUIDs: every visit and photograph pointing at them survives.
    expect(after).toEqual(before);
    expect(await countIn(ctx, "app.parcel_geometry")).toBe(6);
    expect(await countIn(ctx, "app.spatial_dataset_version")).toBe(2);
    expect(await countIn(ctx, "app.provenance_record")).toBe(provenanceBefore);
  });
});

describe("3 · a second, different package", () => {
  it("is refused with IDENTITY_CONFIRMATION_REQUIRED, flag or no flag, and keeps the first", async () => {
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    const input = delivery();
    await applyCorridorIntake(db.runtime, ctx, input, await approved(ctx, input));
    const held = await countIn(ctx, "app.parcel");
    expect(held).toBe(6);

    const other = delivery({
      sourceSha256: SHA_SECOND,
      sourceLabel: "otro-paquete.rar",
      parcels: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { codigo_predio: "1" },
            geometry: square(LON + 0.01, LAT),
          },
        ],
      },
    });

    const plan = await planCorridorIntake(db.runtime, ctx, other);
    expect(plan.refusal).toBe("IDENTITY_CONFIRMATION_REQUIRED");
    expect(plan.applicable).toBe(false);

    await expect(
      applyCorridorIntake(db.runtime, ctx, other, plan.fingerprint),
    ).rejects.toThrowError(/IDENTITY_CONFIRMATION_REQUIRED/);

    // The operator's own boolean is not evidence that two packages mean the same parcels.
    const forced = { ...other, identityConfirmedForNewPackage: true };
    const forcedPlan = await planCorridorIntake(db.runtime, ctx, forced);
    expect(forcedPlan.refusal).toBe("IDENTITY_CONFIRMATION_REQUIRED");
    expect(forcedPlan.applicable).toBe(false);
    await expect(
      applyCorridorIntake(db.runtime, ctx, forced, forcedPlan.fingerprint),
    ).rejects.toThrowError(/IDENTITY_CONFIRMATION_REQUIRED/);

    // Nothing was substituted and nothing was lost.
    expect(await countIn(ctx, "app.parcel")).toBe(held);
    expect(await countIn(ctx, "app.spatial_dataset_version")).toBe(2);
  });
});

describe("4 · overlapping boundaries are named for review and never repaired", () => {
  it("separates a disagreement from one boundary drawn twice, and ignores adjacency", async () => {
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    const plan = await planCorridorIntake(db.runtime, ctx, delivery());
    const review = plan.boundaryReview!;

    // Two intersecting pairs measured: the disagreement and the sliver. The shared edge of `95`
    // and `113` intersects in a line, whose area is zero, so adjacency is absent entirely.
    expect(review.pairsMeasured).toBe(2);
    expect(review.pendingReview).toHaveLength(1);
    expect(review.withinDigitisingTolerance).toBe(1);
    expect(review.thresholdM2).toBe(BOUNDARY_OVERLAP_REVIEW_THRESHOLD_M2);

    const pair = review.pendingReview[0]!;
    expect([pair.a, pair.b].sort()).toEqual(["94", "95"]);
    expect(pair.areaM2).toBeGreaterThan(100);
    expect(pair.areaM2).toBeLessThan(150);
    expect(review.codesPendingReview).toEqual(["94", "95"]);
    expect(review.largestAreaM2).toBe(pair.areaM2);

    // An overlap is a finding addressed to a person, not a refusal: the package still imports.
    expect(plan.problems).toEqual([]);
    expect(plan.refusal).toBeNull();
    expect(plan.applicable).toBe(true);
  });

  it("imports both overlapping parcels with not one vertex moved", async () => {
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    const input = delivery();
    const result = await applyCorridorIntake(db.runtime, ctx, input, await approved(ctx, input));
    expect(result.applied).toBe(true);
    expect(result.parcelsCreated).toBe(6);

    const delivered = (
      parcelsLayer() as { features: Array<{ properties: { codigo_predio: string } }> }
    ).features;
    for (const code of ["94", "95", "113", "114"]) {
      const source = delivered.find((f) => f.properties.codigo_predio === code) as unknown as {
        geometry: { coordinates: number[][][] };
      };
      const expected = source.geometry.coordinates[0]!;
      const stored = await storedRing(ctx, code);
      expect(stored).toHaveLength(expected.length);
      expected.forEach(([lon, lat], i) => {
        // No clip, no snap, no `ST_MakeValid`, no buffer(0): the same numbers, to the nanodegree.
        expect(stored[i]![0]).toBeCloseTo(lon!, 9);
        expect(stored[i]![1]).toBeCloseTo(lat!, 9);
      });
    }

    // And both parcels still exist: an overlap removed neither of them.
    expect(await countIn(ctx, "app.parcel")).toBe(6);
    expect(await countIn(ctx, "app.parcel_geometry")).toBe(6);
  });

  it("asks nothing at all when a ring is invalid, rather than failing inside GEOS", async () => {
    /*
     * `ST_Intersection` raises on a self-intersecting ring instead of returning a figure. Measuring
     * overlaps over an invalid layer would abort the plan with a topology exception from inside the
     * database, replacing the clear report of the invalid ring with a stack trace. So the question
     * is not asked, and `null` says it was not asked — which is not the same as *nothing overlaps*.
     */
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    const bowTie = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { codigo_predio: "1" },
          geometry: {
            type: "Polygon" as const,
            coordinates: [
              [
                [LON, LAT],
                [LON + SIDE, LAT + SIDE],
                [LON, LAT + SIDE],
                [LON + SIDE, LAT],
                [LON, LAT],
              ],
            ],
          },
        },
        { type: "Feature", properties: { codigo_predio: "2" }, geometry: square(LON, LAT) },
      ],
    };
    const plan = await planCorridorIntake(db.runtime, ctx, delivery({ parcels: bowTie }));
    expect(plan.problems.map((p) => p.code)).toContain("geometry_invalid");
    expect(plan.applicable).toBe(false);
    expect(plan.boundaryReview).toBeNull();
    expect(await countIn(ctx, "app.parcel")).toBe(0);
  });

  it("is recomputed from the stored polygons when the map is read later", async () => {
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    const input = delivery();
    await applyCorridorIntake(db.runtime, ctx, input, await approved(ctx, input));

    const view = await loadCorridorStage(db.runtime, ctx);
    expect(view.state).toBe("AXIS_AND_PARCELS");
    expect(view.parcelsWithActiveGeometry).toBe(6);
    const review = view.boundaryReview!;
    // The same answer as the plan's, because it is the same polygons and the same classifier.
    expect(review.codesPendingReview).toEqual(["94", "95"]);
    expect(review.pendingReview).toHaveLength(1);
    expect(review.withinDigitisingTolerance).toBe(1);
    expect(review.pendingReview[0]!.areaM2).toBeGreaterThan(100);
  });
});

describe("5 · who may load a cartographic package", () => {
  it("admits a Gestor de información", async () => {
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    expect(PROJECT_ROLE_PERMISSIONS["PROJECT_DATA_MANAGER"].has("geometry.import")).toBe(true);
    const input = delivery();
    const result = await applyCorridorIntake(db.runtime, ctx, input, await approved(ctx, input));
    expect(result.applied).toBe(true);
  });

  it("refuses a field technician at the plan and at the apply, and writes nothing", async () => {
    const technician = contextFor("FIELD_TECHNICIAN");
    expect(PROJECT_ROLE_PERMISSIONS["FIELD_TECHNICIAN"].has("geometry.import")).toBe(false);
    const input = delivery();

    await expect(planCorridorIntake(db.runtime, technician, input)).rejects.toThrowError();
    // Apply is refused on its own, with a fingerprint an authorized reader produced: the
    // authorization is not a property of having seen a plan.
    const fingerprint = await approved(contextFor("PROJECT_DATA_MANAGER"), input);
    await expect(
      applyCorridorIntake(db.runtime, technician, input, fingerprint),
    ).rejects.toThrowError();
    expect(await countIn(contextFor("PROJECT_DATA_MANAGER"), "app.parcel")).toBe(0);
  });

  it("refuses a coordinator, who may write parcels but may not import geometry", async () => {
    const coordinator = contextFor("COORDINATOR");
    expect(PROJECT_ROLE_PERMISSIONS["COORDINATOR"].has("parcels.write")).toBe(true);
    expect(PROJECT_ROLE_PERMISSIONS["COORDINATOR"].has("geometry.import")).toBe(false);
    await expect(planCorridorIntake(db.runtime, coordinator, delivery())).rejects.toThrowError();
    // They may still read the map, and the screen offers them no importer.
    const view = await loadCorridorStage(db.runtime, coordinator);
    expect(view.canImport).toBe(false);
  });
});

describe("6 · the two example files handed to the consultancy really pass", () => {
  /*
   * `docs/ESPECIFICACION_ENTREGA_CARTOGRAFIA.md` tells a cartographer what shape a delivery must
   * be in and points at two example files. A specification whose own examples do not pass the
   * importer is worse than no specification, and "I ran it once in December" is not a check. So the
   * examples are read from the repository and planned here, in CI, every time.
   *
   * They are synthetic, they are nobody's cartography, and they are the only files in this suite
   * that are read from disk rather than written out.
   */
  const read = (name: string): unknown =>
    JSON.parse(
      readFileSync(
        new URL(`../../../fixtures/examples/cartografia/${name}`, import.meta.url),
        "utf8",
      ),
    );

  it("plan them clean, with no problem and no refusal, and write nothing", async () => {
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    const plan = await planCorridorIntake(
      db.runtime,
      ctx,
      delivery({
        sourceLabel: "ejemplo-para-la-consultora",
        alignment: read("eje-ejemplo.geojson"),
        parcels: read("predios-ejemplo.geojson"),
        alignmentLabel: "Eje de ejemplo",
      }),
    );
    expect(plan.problems).toEqual([]);
    expect(plan.refusal).toBeNull();
    expect(plan.applicable).toBe(true);
    expect(plan.alignmentsRead).toBe(1);
    expect(plan.parcelsRead).toBeGreaterThanOrEqual(3);
    expect(plan.boundaryReview!.pendingReview).toEqual([]);
    expect(plan.extent.locationVerifiable).toBe(true);
    // PLAN wrote nothing: an example that passed is not an example that was imported.
    expect(await countIn(ctx, "app.parcel")).toBe(0);
    expect(await countIn(ctx, "app.spatial_dataset_version")).toBe(0);
  });

  it("import, activate and read back on the map", async () => {
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    const input = delivery({
      sourceLabel: "ejemplo-para-la-consultora",
      alignment: read("eje-ejemplo.geojson"),
      parcels: read("predios-ejemplo.geojson"),
      alignmentLabel: "Eje de ejemplo",
    });
    const result = await applyCorridorIntake(db.runtime, ctx, input, await approved(ctx, input));
    expect(result.applied).toBe(true);
    const view = await loadCorridorStage(db.runtime, ctx);
    expect(view.state).toBe("AXIS_AND_PARCELS");
    expect(view.activeAlignment).not.toBeNull();
    expect(view.parcelsWithActiveGeometry).toBe(result.parcelsCreated);
  });
});

describe("7 · where the delivery may be loaded, and where it may not", () => {
  /*
   * Two statements that look like one and are not.
   *
   * The operator's console importer **refuses production** — explicitly, in three independent ways
   * (`packages/application/scripts/gis-corridor-intake.ts`): `APP_ENV`, the database's own name,
   * and whether the runtime role can bypass row level security. That is the right answer for a
   * command that reads a file off somebody's laptop and is nobody's audited product path.
   *
   * It is the wrong answer for the product. Eight production studies have cartography to load, and
   * a refusal there would mean the only way to load it is the console path we just said is not for
   * production. So the authorized route — *Carga de cartografía*, `geometry.import`, preview then
   * apply — carries **no environment gate at all**, and that is a decision rather than an
   * oversight. What stands between a production delivery and the database is the capability, the
   * permission, row level security and a fingerprint somebody read: controls that say *who* and
   * *what*, which is what should decide this, and not *which deployment*.
   *
   * Both halves are asserted here, because each is only safe while the other holds.
   */
  const PRODUCTION = "production";

  /** Run the body with `APP_ENV` set, and put the environment back whatever happens. */
  async function withAppEnv<T>(value: string, body: () => Promise<T>): Promise<T> {
    const before = process.env["APP_ENV"];
    process.env["APP_ENV"] = value;
    try {
      return await body();
    } finally {
      if (before === undefined) delete process.env["APP_ENV"];
      else process.env["APP_ENV"] = before;
    }
  }

  it("imports through the authorized route with APP_ENV=production, and reads back on the map", async () => {
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    const input = delivery();
    const { plan, result } = await withAppEnv(PRODUCTION, async () => {
      const planned = await planCorridorIntake(db.runtime, ctx, input);
      return {
        plan: planned,
        result: await applyCorridorIntake(db.runtime, ctx, input, planned.fingerprint),
      };
    });

    expect(plan.refusal).toBeNull();
    expect(plan.applicable).toBe(true);
    expect(result.applied).toBe(true);
    expect(result.parcelsCreated).toBeGreaterThan(0);
    // Preview → apply → verify: the third step is the product's own, not a query we wrote here.
    const view = await loadCorridorStage(db.runtime, ctx);
    expect(view.state).toBe("AXIS_AND_PARCELS");
    expect(view.parcelsWithActiveGeometry).toBe(result.parcelsCreated);
  });

  it("still refuses a field technician in production: the environment is not the authorization", async () => {
    const technician = contextFor("FIELD_TECHNICIAN");
    const input = delivery();
    await withAppEnv(PRODUCTION, async () => {
      await expect(planCorridorIntake(db.runtime, technician, input)).rejects.toThrowError();
    });
    expect(await countIn(contextFor("PROJECT_DATA_MANAGER"), "app.parcel")).toBe(0);
  });

  it("writes nothing the second time in production either", async () => {
    const ctx = contextFor("PROJECT_DATA_MANAGER");
    const input = delivery();
    await withAppEnv(PRODUCTION, async () => {
      const first = await applyCorridorIntake(db.runtime, ctx, input, await approved(ctx, input));
      expect(first.applied).toBe(true);
      expect(first.parcelsCreated).toBe(6);

      const again = await applyCorridorIntake(db.runtime, ctx, input, await approved(ctx, input));
      expect(again.applied).toBe(false);
      expect(again.noop).toBe(true);
      expect(again.parcelsCreated).toBe(0);
    });
    // Two versions, because one package delivered an axis and a set of polygons — and still two.
    expect(await countIn(ctx, "app.spatial_dataset_version")).toBe(2);
    expect(await countIn(ctx, "app.parcel")).toBe(6);
    expect(await countIn(ctx, "app.parcel_geometry")).toBe(6);
  });

  /**
   * The console importer, run as a process, with `APP_ENV=production`.
   *
   * Asserted by running the real script rather than by reading it, because a guard that is
   * `process.exit` at module scope cannot be called from a test and a grep over the source would
   * pass over a guard that had been moved below the first database connection.
   *
   * The descriptor path does not exist on purpose: at `staging` the script gets **past** the
   * environment guard and stops on the missing file, which is what makes the production run's
   * different message mean something. Neither run reaches a database.
   */
  function runImporter(appEnv: string): { status: number | null; stderr: string } {
    const bin = new URL("../node_modules/.bin/tsx", import.meta.url);
    const script = new URL("../scripts/gis-corridor-intake.ts", import.meta.url);
    const r = spawnSync(
      fileURLToPath(bin),
      [fileURLToPath(script), "plan", "/nonexistent/descriptor.json"],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        encoding: "utf8",
        env: {
          ...process.env,
          APP_ENV: appEnv,
          DEMO_FIXTURES_ENABLED: "false",
          PUBLIC_APP_URL: "https://example.invalid",
        },
      },
    );
    return { status: r.status, stderr: r.stderr ?? "" };
  }

  it("refuses to run at all when APP_ENV is production", () => {
    const refused = runImporter(PRODUCTION);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("gis:corridor-intake: not in production");
    // It stopped before the descriptor, so it never read a file and never dialled a database.
    expect(refused.stderr).not.toContain("no descriptor at");
  }, 60_000);

  it("gets past that guard anywhere else, which is what makes the refusal above a guard", () => {
    const allowed = runImporter("staging");
    expect(allowed.stderr).toContain("no descriptor at");
    expect(allowed.stderr).not.toContain("not in production");
  }, 60_000);

  it("keeps its other refusals — the database's name, and a role that can bypass RLS", () => {
    /*
     * Esto comprobaba que dos frases siguieran **en el archivo**, porque no podían provocarse sin
     * una base con pinta de producción. Ya no hace falta ese sucedáneo: la decisión es una función
     * pura y el script la llama, así que se ejercita de verdad. Y de paso cubre el defecto que la
     * motivó — el script contrastaba el nombre de la base sólo en la conexión de lectura.
     */
    const buena = {
      db: "eia_studio_staging",
      host: "10.0.1.9",
      port: 5432,
      usr: "eia_app_staging",
      bypass: false,
      cluster: "7691753797021188146",
    };
    const esperado = { database: "eia_studio_staging" };

    expect(refuseDestination(buena, buena, esperado)).toBeNull();
    expect(
      refuseDestination(
        { ...buena, db: "eia_studio_production" },
        { ...buena, db: "eia_studio_production" },
        { database: "eia_studio_production" },
      ),
    ).toContain("looks like production");
    expect(refuseDestination(buena, { ...buena, bypass: true }, esperado)).toContain(
      "can bypass row level security",
    );
    // El hueco real: se comprobaba la base de la que lee y se escribía por la otra.
    expect(refuseDestination(buena, { ...buena, db: "otra_base" }, esperado)).toContain(
      "write connection is on database",
    );

    const source = readFileSync(
      new URL("../scripts/gis-corridor-intake.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain('if (app.APP_ENV === "production")');
    // Y que el script use esa función, no una segunda copia que pueda divergir de ella.
    expect(source).toContain("refuseDestination(read, write,");
  });
});
