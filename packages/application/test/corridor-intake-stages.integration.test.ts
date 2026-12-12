import {
  applyCorridorIntake,
  loadCorridorStage,
  loadParcelExplorer,
  planCorridorIntake,
  type CorridorIntakeInput,
} from "../src/index";
import {
  CAPABILITY_KEYS,
  PROJECT_ROLE_PERMISSIONS,
  type CapabilitySet,
  type ProjectRole,
  type RequestContext,
} from "@eia/domain";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  asContext,
  createAssignment,
  createCampaign,
  createProvenanceRecord,
  createPublishedSurvey,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  type TwoTenantWorld,
} from "@eia/testing";

/**
 * A cartographic delivery that arrives in two parts: the axis first, the polygons days later
 * (ADR-045).
 *
 * Everything here is synthetic — a three-vertex line and four small squares beside it, with
 * coordinates this file invents in the UTM zone the real delivery declares. **No client cartography
 * reaches CI.**
 *
 * Every outcome is asserted **separately**, because `problems: []` does not mean a map was
 * imported: a plan can be clean and still refuse, and it can be applicable and still have written
 * nothing until APPLY runs. So each test states `problems`, `refusal`, `applicable`, what execution
 * returned, what activation returned, and what a later read sees.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;

const SHA_AXIS = "a".repeat(64);
const SHA_PARCELS = "b".repeat(64);
const SHA_OTHER_PARCELS = "c".repeat(64);

function contextFor(
  world: TwoTenantWorld,
  role: ProjectRole,
  project: { id: string; slug: string },
  tenant: { id: string; slug: string },
): RequestContext {
  const capabilities = Object.fromEntries(
    CAPABILITY_KEYS.map((k: string) => [k, true]),
  ) as CapabilitySet;
  return {
    requestId: randomUUID(),
    userId: world.ownerA.id,
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    tenantMembershipId: world.ownerA.membershipId,
    tenantRole: "OWNER",
    projectId: project.id,
    projectSlug: project.slug,
    projectMembershipId: randomUUID(),
    projectRole: role,
    implicitOwnerProjectAccess: false,
    permissions: PROJECT_ROLE_PERMISSIONS[role],
    capabilities,
    locale: "es-EC",
  };
}

function square(lon: number, lat: number, size = 0.0005) {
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

function parcelsLayer(codes: readonly string[]) {
  return {
    type: "FeatureCollection",
    features: codes.map((code, i) => ({
      type: "Feature",
      properties: { codigo_predio: code, source_row: i + 1 },
      geometry: square(-79.58 + i * 0.001, -0.5),
    })),
  };
}

const axisLayer = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: {},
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

/** The first descriptor: the axis, on its own. */
function axisOnly(overrides: Partial<CorridorIntakeInput> = {}): CorridorIntakeInput {
  return {
    tenantSlug: w.tenantA.slug,
    projectSlug: w.projectX.slug,
    sourceLabel: "eje-sintetico.geojson",
    sourceSha256: SHA_AXIS,
    receivedAt: "2026-12-11T00:00:00Z",
    sourceSrid: 32717,
    analysisSrid: 32717,
    parcelCodeField: "codigo_predio",
    condition: "PRELIMINARY_DRAFT",
    stage: "AXIS_ONLY",
    alignment: axisLayer,
    alignmentLabel: "Eje sintético",
    activate: true,
    ...overrides,
  };
}

/** The second descriptor: the polygons, naming the axis version they are measured against. */
function polygonsInto(
  alignmentVersionLabel: string,
  overrides: Partial<CorridorIntakeInput> = {},
): CorridorIntakeInput {
  return {
    tenantSlug: w.tenantA.slug,
    projectSlug: w.projectX.slug,
    sourceLabel: "predios-sinteticos.geojson",
    sourceSha256: SHA_PARCELS,
    receivedAt: "2026-12-18T00:00:00Z",
    sourceSrid: 32717,
    analysisSrid: 32717,
    parcelCodeField: "codigo_predio",
    condition: "PRELIMINARY_DRAFT",
    stage: "PARCELS_INCORPORATION",
    parcels: parcelsLayer(["001", "002", "003", "004"]),
    incorporateIntoAlignmentVersionLabel: alignmentVersionLabel,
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

/** Register and activate the axis, returning the version label the second stage must name. */
async function registerAxis(ctx: RequestContext): Promise<{ label: string; versionId: string }> {
  const input = axisOnly();
  const result = await applyCorridorIntake(db.runtime, ctx, input, await approved(ctx, input));
  return {
    label: result.plan.versionLabels.alignment!,
    versionId: result.alignmentVersionId!,
  };
}

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
});

beforeEach(async () => {
  await db.migrator.execute(sql`
    delete from app.field_assignment;
    delete from app.survey_campaign;
    delete from app.parcel_geometry;
    delete from app.alignment;
    delete from app.parcel;
    delete from app.spatial_dataset_version;
    delete from app.spatial_dataset;
  `);
});

describe("A · the axis alone is registered, activated and read on the map", () => {
  it("writes the corridor and no parcel at all", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);

    // PLAN, reported field by field: a clean plan is not an import.
    const plan = await planCorridorIntake(db.runtime, ctx, axisOnly());
    expect(plan.problems).toEqual([]);
    expect(plan.refusal).toBeNull();
    expect(plan.applicable).toBe(true);
    expect(plan.stage).toBe("AXIS_ONLY");
    expect(plan.expectedLayers).toEqual(["alignment"]);
    expect(plan.alignmentsRead).toBe(1);
    expect(plan.parcelsRead).toBe(0);
    expect(plan.parcelsPending).toBe(true);
    // Absent, never zero.
    expect(plan.layersAbsent).toContain("parcels");
    expect(plan.versionLabels.parcels).toBeNull();
    // Nothing was written by planning.
    expect(await countIn(ctx, "app.spatial_dataset_version")).toBe(0);

    // The axis, measured before any parcel exists.
    expect(plan.alignmentFacts?.continuous).toBe(true);
    expect(plan.alignmentFacts?.routeParts).toBe(1);
    expect(plan.alignmentFacts?.lengthM).toBeGreaterThan(800);
    expect(plan.alignmentFacts?.origin?.[0]).toBeCloseTo(-79.582, 3);
    expect(plan.alignmentFacts?.terminus?.[0]).toBeCloseTo(-79.574, 3);
    expect(plan.extent.figuresSrid).toBe(4326);
    expect(plan.extent.locationVerifiable).toBe(true);

    // EXECUTION, separately.
    const result = await applyCorridorIntake(db.runtime, ctx, axisOnly(), plan.fingerprint);
    expect(result.applied).toBe(true);
    expect(result.noop).toBe(false);
    expect(result.parcelsCreated).toBe(0);
    expect(result.geometriesWritten).toBe(0);
    expect(result.sideDerived).toBe(0);
    expect(result.chainageDerived).toBe(0);
    expect(result.parcelsVersionId).toBeNull();
    expect(result.alignmentVersionId).not.toBeNull();

    // ACTIVATION, separately: one version, because one was written.
    expect(result.activations).toHaveLength(1);
    expect(result.activations[0]?.datasetKind).toBe("alignment");

    /*
     * The reason the two stages were coupled, honoured rather than bypassed: a parcel's side is
     * NOT NULL and is derived against the axis, so an axis-only delivery writes no parcel. No
     * rectangle, no centroid, no position and no chainage stands in for the polygons.
     */
    expect(await countIn(ctx, "app.parcel")).toBe(0);
    expect(await countIn(ctx, "app.parcel_geometry")).toBe(0);
    expect(await countIn(ctx, "app.alignment")).toBe(1);
    expect(await countIn(ctx, "app.spatial_dataset_version")).toBe(1);

    const stored = await asContext(db.runtime, ctx, async (tx) =>
      (
        await tx.execute<{
          intake_stage: string;
          delivery_condition: string;
          is_active: boolean;
          measured_against_version_id: string | null;
        }>(sql`select intake_stage::text as intake_stage,
                      delivery_condition::text as delivery_condition,
                      is_active, measured_against_version_id
                 from app.spatial_dataset_version`)
      ).rows.at(0),
    );
    expect(stored?.intake_stage).toBe("AXIS_ONLY");
    expect(stored?.delivery_condition).toBe("PRELIMINARY_DRAFT");
    expect(stored?.is_active).toBe(true);
    expect(stored?.measured_against_version_id).toBeNull();
  });

  it("reads on the map as a corridor with its polygons pending", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    await registerAxis(ctx);

    const view = await loadCorridorStage(db.runtime, ctx);
    expect(view.state).toBe("PARCELS_PENDING");
    expect(view.activeAlignment?.label).toBe("Eje sintético");
    expect(view.activeAlignment?.geometry).not.toBeNull();
    expect(view.activeAlignment?.bounds?.[0]).toBeCloseTo(-79.582, 3);
    expect(view.activeAlignment?.version.deliveryCondition).toBe("PRELIMINARY_DRAFT");
    expect(view.activeAlignment?.version.intakeStage).toBe("AXIS_ONLY");
    expect(view.activeParcels).toBeNull();
    expect(view.parcelsWithActiveGeometry).toBe(0);
    expect(view.history).toHaveLength(1);
    expect(view.canImport).toBe(true);
  });

  it("refuses polygons handed to the axis-only stage rather than ignoring them", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    const plan = await planCorridorIntake(
      db.runtime,
      ctx,
      axisOnly({ parcels: parcelsLayer(["001"]) }),
    );
    expect(plan.problems.map((p) => p.code)).toContain("layer_not_expected_for_stage");
    expect(plan.applicable).toBe(false);
    expect(await countIn(ctx, "app.spatial_dataset_version")).toBe(0);
  });
});

describe("B · preview validation, before any parcel exists", () => {
  it("refuses an axis whose figures are metres", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    const metres = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString" as const,
            coordinates: [
              [742_300, 9_944_100],
              [743_100, 9_944_200],
            ],
          },
        },
      ],
    };
    const plan = await planCorridorIntake(db.runtime, ctx, axisOnly({ alignment: metres }));
    expect(plan.problems.map((p) => p.code)).toContain("figures_not_in_degrees");
    expect(plan.applicable).toBe(false);
    await expect(
      applyCorridorIntake(db.runtime, ctx, axisOnly({ alignment: metres }), plan.fingerprint),
    ).rejects.toThrow(/figures_not_in_degrees/);
    expect(await countIn(ctx, "app.alignment")).toBe(0);
  });

  it("refuses an axis that is nowhere near where the declared analysis CRS applies", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    const elsewhere = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString" as const,
            coordinates: [
              [12.49, 41.9],
              [12.5, 41.91],
            ],
          },
        },
      ],
    };
    const plan = await planCorridorIntake(db.runtime, ctx, axisOnly({ alignment: elsewhere }));
    expect(plan.problems.map((p) => p.code)).toContain("location_outside_analysis_zone");
    expect(plan.applicable).toBe(false);
  });

  /**
   * Continuity used to be discovered inside the per-parcel loop of APPLY, which an axis-only
   * delivery never reaches. It is a property of the axis, so it is checked where the axis is.
   */
  it("refuses an axis in pieces that do not meet, with no parcel in the delivery at all", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    const withGap = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "MultiLineString" as const,
            coordinates: [
              [
                [-79.582, -0.5005],
                [-79.578, -0.5005],
              ],
              [
                [-79.56, -0.5005],
                [-79.55, -0.5005],
              ],
            ],
          },
        },
      ],
    };
    const plan = await planCorridorIntake(db.runtime, ctx, axisOnly({ alignment: withGap }));
    expect(plan.alignmentFacts?.continuous).toBe(false);
    expect(plan.alignmentFacts?.routeParts).toBe(2);
    expect(plan.problems.map((p) => p.code)).toContain("alignment_not_continuous");
    expect(plan.applicable).toBe(false);
    await expect(
      applyCorridorIntake(db.runtime, ctx, axisOnly({ alignment: withGap }), plan.fingerprint),
    ).rejects.toThrow(/continuous route|pieces|connect/i);
  });

  it("reports the end it will call 0+000 and refuses a declaration naming the other", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    const agreeing = axisOnly({ declaredChainageOrigin: [-79.5821, -0.5005] });
    const agreed = await planCorridorIntake(db.runtime, ctx, agreeing);
    expect(agreed.alignmentFacts?.declaredOriginNearerTo).toBe("origin");
    expect(agreed.problems).toEqual([]);
    expect(agreed.applicable).toBe(true);

    const reversed = axisOnly({ declaredChainageOrigin: [-79.5739, -0.5005] });
    const plan = await planCorridorIntake(db.runtime, ctx, reversed);
    expect(plan.alignmentFacts?.declaredOriginNearerTo).toBe("terminus");
    expect(plan.problems.map((p) => p.code)).toContain("chainage_origin_mismatch");
    expect(plan.applicable).toBe(false);
  });
});

describe("C · the polygons are incorporated into that same delivery", () => {
  it("derives side and chainage then, against the axis version it names", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    const axis = await registerAxis(ctx);

    const input = polygonsInto(axis.label);
    const plan = await planCorridorIntake(db.runtime, ctx, input);
    expect(plan.problems).toEqual([]);
    expect(plan.refusal).toBeNull();
    expect(plan.applicable).toBe(true);
    expect(plan.stage).toBe("PARCELS_INCORPORATION");
    expect(plan.expectedLayers).toEqual(["parcels"]);
    expect(plan.measuredAgainstVersionLabel).toBe(axis.label);
    expect(plan.parcelsRead).toBe(4);
    expect(plan.parcelsToCreate).toBe(4);
    expect(plan.parcelsToMatch).toBe(0);
    expect(plan.parcelsPending).toBe(false);
    expect(plan.versionLabels.alignment).toBeNull();

    const result = await applyCorridorIntake(db.runtime, ctx, input, plan.fingerprint);
    expect(result.applied).toBe(true);
    expect(result.parcelsCreated).toBe(4);
    expect(result.sideDerived).toBe(4);
    expect(result.chainageDerived).toBe(4);
    expect(result.alignmentVersionId).toBeNull();
    expect(result.activations).toHaveLength(1);
    expect(result.activations[0]?.datasetKind).toBe("parcels");

    const parcels = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (
          await tx.execute<{ parcel_code: string; side: string; chainage_m: string | null }>(
            sql`select parcel_code, side, chainage_m from app.parcel order by parcel_code`,
          )
        ).rows,
    );
    expect(parcels.map((p) => p.parcel_code)).toEqual(["001", "002", "003", "004"]);
    for (const p of parcels) {
      expect(["left", "right"]).toContain(p.side);
      expect(Number(p.chainage_m)).toBeGreaterThan(0);
    }

    // The link that keeps the derivation explainable: measured against *that* axis version.
    const measured = await asContext(db.runtime, ctx, async (tx) =>
      (
        await tx.execute<{ measured_against_version_id: string | null }>(
          sql`select measured_against_version_id from app.spatial_dataset_version v
               join app.spatial_dataset d on d.tenant_id = v.tenant_id and d.id = v.dataset_id
              where d.kind = 'parcels'`,
        )
      ).rows.at(0),
    );
    expect(measured?.measured_against_version_id).toBe(axis.versionId);

    // Read on the map: both layers, and the state is no longer "pending".
    const view = await loadCorridorStage(db.runtime, ctx);
    expect(view.state).toBe("AXIS_AND_PARCELS");
    expect(view.parcelsWithActiveGeometry).toBe(4);
    expect(view.activeParcels?.intakeStage).toBe("PARCELS_INCORPORATION");
    expect(view.activeParcels?.measuredAgainstVersionLabel).toBe(axis.label);
    expect(view.history).toHaveLength(2);

    const explorer = await loadParcelExplorer(db.runtime, ctx);
    expect(explorer.parcels).toHaveLength(4);
  });

  /**
   * Incorporating the polygons rewrites nothing about the axis: the stage-one version keeps its
   * id, its geometry and its activation, so the delivery it recorded stays recoverable.
   */
  it("leaves the axis version exactly as stage one wrote it", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    const axis = await registerAxis(ctx);
    const snapshot = async () =>
      asContext(db.runtime, ctx, async (tx) =>
        (
          await tx.execute<{
            id: string;
            is_active: boolean;
            provenance_id: string;
            note: string | null;
            geom: string;
          }>(sql`select v.id, v.is_active, v.provenance_id, v.note, ST_AsText(a.geom) as geom
                   from app.spatial_dataset_version v
                   join app.alignment a
                     on a.tenant_id = v.tenant_id and a.dataset_version_id = v.id
                  where v.id = ${axis.versionId}`)
        ).rows.at(0),
      );
    const before = await snapshot();
    const input = polygonsInto(axis.label);
    await applyCorridorIntake(db.runtime, ctx, input, await approved(ctx, input));
    expect(await snapshot()).toEqual(before);
    expect(before?.is_active).toBe(true);
  });

  /**
   * The link is a constraint, not a convention: the axis a parcels delivery was measured against
   * cannot be removed while the delivery still points at it. Losing it would leave an abscissa
   * nobody can explain — measured against *what*?
   */
  it("will not let the axis version a delivery was measured against be deleted", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    const axis = await registerAxis(ctx);
    const input = polygonsInto(axis.label);
    await applyCorridorIntake(db.runtime, ctx, input, await approved(ctx, input));
    // The driver wraps its message, so the constraint is read off the cause rather than the text.
    const refused = await db.migrator
      .execute(sql`delete from app.spatial_dataset_version where id = ${axis.versionId}`)
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(refused).not.toBeNull();
    const cause = (refused as { cause?: { constraint?: string } }).cause;
    expect(cause?.constraint).toBe("spatial_dataset_version_measured_against_fk");
  });

  it("refuses an incorporation that names no axis version", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    await registerAxis(ctx);
    const { incorporateIntoAlignmentVersionLabel: _omitted, ...rest } = polygonsInto("x");
    await expect(
      planCorridorIntake(db.runtime, ctx, rest as CorridorIntakeInput),
    ).rejects.toThrow();
  });

  it("refuses an incorporation naming an axis this project does not hold", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    await registerAxis(ctx);
    const plan = await planCorridorIntake(
      db.runtime,
      ctx,
      polygonsInto("alignment_intake_deadbeefdead"),
    );
    expect(plan.problems.map((p) => p.code)).toContain("alignment_stage_missing");
    expect(plan.applicable).toBe(false);
    expect(await countIn(ctx, "app.parcel")).toBe(0);
  });

  it("refuses an incorporation measured against an axis that is not the active one", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    const axis = await registerAxis(ctx);
    // As a later replacement would leave it: the version is still here, no longer active.
    await db.migrator.execute(
      sql`update app.spatial_dataset_version set is_active = false where id = ${axis.versionId}`,
    );
    const plan = await planCorridorIntake(db.runtime, ctx, polygonsInto(axis.label));
    expect(plan.problems.map((p) => p.code)).toContain("alignment_stage_missing");
    expect(plan.applicable).toBe(false);
  });
});

describe("D · a repeat, and a substitution", () => {
  /** What the second delivery must not break: a parcel already carrying field work. */
  async function assignFieldWork(ctx: RequestContext, parcelCode: string): Promise<string> {
    const prov = await createProvenanceRecord(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      regime: "LIVE_OPERATIONAL",
    });
    const survey = await createPublishedSurvey(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov.id,
    });
    const campaign = await createCampaign(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov.id,
      surveyVersionId: survey.versionId,
    });
    const parcelId = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (
          await tx.execute<{ id: string }>(
            sql`select id from app.parcel where parcel_code = ${parcelCode}`,
          )
        ).rows.at(0)?.id,
    );
    expect(parcelId).toBeDefined();
    const assignment = await createAssignment(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov.id,
      campaignId: campaign.id,
      parcelId: parcelId!,
      assigneeMembershipId: w.memberAProjectXMembershipId,
      assigneeUserId: w.memberA.id,
    });
    return assignment.id;
  }

  it("an identical re-import of the polygons is a no-op and loses no link", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    const axis = await registerAxis(ctx);
    const input = polygonsInto(axis.label);
    await applyCorridorIntake(db.runtime, ctx, input, await approved(ctx, input));
    const assignmentId = await assignFieldWork(ctx, "002");

    const idsBefore = await asContext(db.runtime, ctx, async (tx) =>
      (
        await tx.execute<{ id: string }>(sql`select id from app.parcel order by parcel_code`)
      ).rows.map((r) => r.id),
    );

    // Re-planning is part of the repeat: the fingerprint covers the destination's version state.
    const replan = await planCorridorIntake(db.runtime, ctx, input);
    expect(replan.problems).toEqual([]);
    expect(replan.refusal).toBeNull();
    expect(replan.reusesExistingVersions).toBe(true);

    const second = await applyCorridorIntake(db.runtime, ctx, input, replan.fingerprint);
    expect(second.applied).toBe(false);
    expect(second.noop).toBe(true);
    expect(second.parcelsCreated).toBe(0);
    expect(second.geometriesWritten).toBe(0);
    expect(second.activations).toEqual([]);

    const idsAfter = await asContext(db.runtime, ctx, async (tx) =>
      (
        await tx.execute<{ id: string }>(sql`select id from app.parcel order by parcel_code`)
      ).rows.map((r) => r.id),
    );
    expect(idsAfter).toEqual(idsBefore);
    expect(await countIn(ctx, "app.spatial_dataset_version")).toBe(2);

    /*
     * The assignment still points at the same parcel: the link is the UUID, and it never moved.
     *
     * Read with the migrator, because a `GIS_SPECIALIST` holds `field.read` and **not**
     * `field.responses.read`, so another technician's assignment is invisible to them by row-level
     * policy (SECURITY.md §10b). That is asserted first: nothing here widened it.
     */
    const asCartographer = await asContext(db.runtime, ctx, async (tx) =>
      (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from app.field_assignment where id = ${assignmentId}`,
        )
      ).rows.at(0),
    );
    expect(asCartographer?.n).toBe(0);

    const link = (
      await db.migrator.execute<{ parcel_code: string }>(
        sql`select p.parcel_code from app.field_assignment fa
              join app.parcel p on p.tenant_id = fa.tenant_id and p.id = fa.parcel_id
             where fa.id = ${assignmentId}`,
      )
    ).rows.at(0);
    expect(link?.parcel_code).toBe("002");
  });

  /**
   * The protection that staging did not weaken. A *second, different* polygon package against a
   * destination that already holds one is a substitution however it is spelled, and the operator's
   * boolean is still not enough on its own.
   */
  it("a different polygon package is refused, with the operator's flag set", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    const axis = await registerAxis(ctx);
    const first = polygonsInto(axis.label);
    await applyCorridorIntake(db.runtime, ctx, first, await approved(ctx, first));

    const substitute = polygonsInto(axis.label, {
      sourceSha256: SHA_OTHER_PARCELS,
      parcels: parcelsLayer(["001", "002", "003", "004", "005"]),
      identityConfirmedForNewPackage: true,
    });
    const plan = await planCorridorIntake(db.runtime, ctx, substitute);
    expect(plan.refusal).toBe("IDENTITY_CONFIRMATION_REQUIRED");
    expect(plan.applicable).toBe(false);
    await expect(
      applyCorridorIntake(db.runtime, ctx, substitute, plan.fingerprint),
    ).rejects.toThrow(/IDENTITY_CONFIRMATION_REQUIRED/);

    // Nothing of the first delivery moved.
    expect(await countIn(ctx, "app.parcel")).toBe(4);
    expect(await countIn(ctx, "app.spatial_dataset_version")).toBe(2);
  });

  it("a whole second package against a project that already holds one is still refused", async () => {
    const ctx = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    const axis = await registerAxis(ctx);
    const plan = await planCorridorIntake(
      db.runtime,
      ctx,
      axisOnly({ sourceSha256: SHA_OTHER_PARCELS, identityConfirmedForNewPackage: true }),
    );
    expect(plan.refusal).toBe("IDENTITY_CONFIRMATION_REQUIRED");
    expect(plan.applicable).toBe(false);
    expect(axis.versionId).not.toBe("");
  });
});

describe("E · who may import", () => {
  /**
   * A COORDINATOR holds `parcels.write` and **not** `geometry.import`. The surface hides the
   * importer from them, which authorizes nothing: the use-case refuses them here.
   */
  it("refuses a coordinator, and admits the data manager and the cartographer", async () => {
    const coordinator = contextFor(w, "COORDINATOR", w.projectX, w.tenantA);
    await expect(planCorridorIntake(db.runtime, coordinator, axisOnly())).rejects.toThrow();

    for (const role of ["PROJECT_DATA_MANAGER", "GIS_SPECIALIST"] as const) {
      const ctx = contextFor(w, role, w.projectX, w.tenantA);
      const plan = await planCorridorIntake(db.runtime, ctx, axisOnly());
      expect(plan.applicable, role).toBe(true);
    }
  });

  it("a coordinator reads the stage but is not offered the importer", async () => {
    const gis = contextFor(w, "GIS_SPECIALIST", w.projectX, w.tenantA);
    await registerAxis(gis);
    const coordinator = contextFor(w, "COORDINATOR", w.projectX, w.tenantA);
    const view = await loadCorridorStage(db.runtime, coordinator);
    expect(view.state).toBe("PARCELS_PENDING");
    expect(view.canImport).toBe(false);
  });
});

describe("F · the three CHECKs migration 0069 writes by hand actually bite", () => {
  /*
   * Drizzle does not express a CHECK, so these three are hand-written SQL in the migration's tail
   * — and a hand-written constraint nothing exercises is a constraint that can quietly stop
   * existing. They are asserted here against the database rather than by reading the file, and
   * with the **migrator** role: a CHECK binds the table's owner, which is exactly what makes it a
   * different kind of control from a grant.
   *
   * Each case is a row the use-cases will not write today. That is the point: the constraint is
   * what keeps it unwritable if a later caller gets it wrong.
   */
  async function dataset(): Promise<string> {
    const id = randomUUID();
    await db.migrator.execute(sql`
      insert into app.spatial_dataset (id, tenant_id, project_id, kind, label)
      values (${id}, ${w.tenantA.id}, ${w.projectX.id}, 'parcels', 'checks')`);
    return id;
  }

  /** A version row with everything the table requires, plus whatever the case under test sets. */
  async function insertVersion(
    datasetId: string,
    extra: {
      id?: string;
      intakeStage?: string | null;
      deliveryCondition?: string | null;
      measuredAgainst?: string | null;
    },
  ): Promise<string> {
    const id = extra.id ?? randomUUID();
    const provenance = await createProvenanceRecord(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
    });
    await db.migrator.execute(sql`
      insert into app.spatial_dataset_version
        (id, tenant_id, project_id, dataset_id, version_label, origin, source_srid, analysis_srid,
         feature_count, is_active, produced_at, intake_stage, delivery_condition,
         measured_against_version_id, provenance_id)
      values (${id}, ${w.tenantA.id}, ${w.projectX.id}, ${datasetId}, ${`v-${id.slice(0, 8)}`},
              'imported', 4326, 32717, 1, false, now(),
              ${extra.intakeStage ?? null}::app.corridor_intake_stage,
              ${extra.deliveryCondition ?? null}::app.spatial_delivery_condition,
              ${extra.measuredAgainst ?? null}, ${provenance.id})`);
    return id;
  }

  /**
   * The name of the constraint a write violated, or null if it succeeded.
   *
   * Drizzle's own `Error.message` is `Failed query: …` and the database's answer is on `cause`, so
   * a regular expression over the message would match nothing and pass for the wrong reason. The
   * `constraint` field is asserted by name, which is the thing under test.
   */
  async function refusedBy(write: Promise<unknown>): Promise<string | null> {
    try {
      await write;
      return null;
    } catch (error) {
      let current: unknown = error;
      for (let depth = 0; current instanceof Error && depth < 5; depth++) {
        const named = (current as { constraint?: unknown }).constraint;
        if (typeof named === "string") return named;
        current = current.cause;
      }
      throw error;
    }
  }

  it("admits the row every column is null on: an unstaged version declares nothing", async () => {
    const d = await dataset();
    await expect(insertVersion(d, {})).resolves.toBeTypeOf("string");
  });

  it("refuses a staged delivery that declares no condition", async () => {
    const d = await dataset();
    expect(await refusedBy(insertVersion(d, { intakeStage: "AXIS_ONLY" }))).toBe(
      "spatial_dataset_version_stage_declares_condition",
    );
    // …and admits the same row once it says which it is.
    await expect(
      insertVersion(d, { intakeStage: "AXIS_ONLY", deliveryCondition: "PRELIMINARY_DRAFT" }),
    ).resolves.toBeTypeOf("string");
  });

  it("refuses an axis-only stage that claims to have been measured against an axis", async () => {
    const d = await dataset();
    const axis = await insertVersion(d, {
      intakeStage: "AXIS_ONLY",
      deliveryCondition: "FINAL",
    });
    expect(
      await refusedBy(
        insertVersion(d, {
          intakeStage: "AXIS_ONLY",
          deliveryCondition: "FINAL",
          measuredAgainst: axis,
        }),
      ),
    ).toBe("spatial_dataset_version_measured_against_is_parcels");
    // A polygons stage may name it, which is the whole reason the column exists.
    await expect(
      insertVersion(d, {
        intakeStage: "PARCELS_INCORPORATION",
        deliveryCondition: "FINAL",
        measuredAgainst: axis,
      }),
    ).resolves.toBeTypeOf("string");
  });

  it("refuses a version that measures itself", async () => {
    const d = await dataset();
    const id = randomUUID();
    expect(
      await refusedBy(
        insertVersion(d, {
          id,
          intakeStage: "PARCELS_INCORPORATION",
          deliveryCondition: "FINAL",
          measuredAgainst: id,
        }),
      ),
    ).toBe("spatial_dataset_version_measured_against_not_self");
  });

  it("refuses an axis belonging to another tenant, by composite foreign key", async () => {
    const mine = await dataset();
    // A version in tenant B, reached by its own id alone — which is what the composite FK on
    // `(tenant_id, id)` refuses to resolve from tenant A's row.
    const theirDataset = randomUUID();
    await db.migrator.execute(sql`
      insert into app.spatial_dataset (id, tenant_id, project_id, kind, label)
      values (${theirDataset}, ${w.tenantB.id}, ${w.projectZ.id}, 'alignment', 'theirs')`);
    const theirProvenance = await createProvenanceRecord(db.migrator, {
      tenantId: w.tenantB.id,
      projectId: w.projectZ.id,
    });
    const theirAxis = randomUUID();
    await db.migrator.execute(sql`
      insert into app.spatial_dataset_version
        (id, tenant_id, project_id, dataset_id, version_label, origin, source_srid, analysis_srid,
         feature_count, is_active, produced_at, intake_stage, delivery_condition, provenance_id)
      values (${theirAxis}, ${w.tenantB.id}, ${w.projectZ.id}, ${theirDataset}, 'theirs',
              'imported', 4326, 32717, 1, false, now(), 'AXIS_ONLY', 'FINAL',
              ${theirProvenance.id})`);

    expect(
      await refusedBy(
        insertVersion(mine, {
          intakeStage: "PARCELS_INCORPORATION",
          deliveryCondition: "FINAL",
          measuredAgainst: theirAxis,
        }),
      ),
    ).toBe("spatial_dataset_version_measured_against_fk");
  });
});
