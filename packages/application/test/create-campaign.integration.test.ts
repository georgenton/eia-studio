import {
  CAPABILITY_KEYS,
  PROJECT_ROLE_PERMISSIONS,
  type CapabilitySet,
  type ProjectRole,
  type RequestContext,
} from "@eia/domain";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import {
  asContext,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  type TwoTenantWorld,
} from "@eia/testing";

import { assignParcel } from "../src/field/assignments";
import { assignParcelToTechnician } from "../src/field/parcel-work";
import {
  createSurveyDraft,
  createSurveyTemplate,
  publishSurveyVersion,
  saveSurveyDefinition,
} from "../src/field/authoring";
import { createSurveyCampaign, listPublishableSurveyVersions } from "../src/field/create-campaign";
import { buildFieldPack } from "../src/field/field-pack";
import { loadAssignmentDetail } from "../src/field/read-models";
import {
  activateCampaign,
  closeCampaign,
  saveSurveyDraft,
  startVisit,
  submitSurveyInstance,
} from "../src/field/use-cases";
import { buildWorkPack, pullWorkChanges } from "../src/field/work-v4";

/**
 * The step that was missing: a project with parcels and a published questionnaire could not open
 * the operation that field work belongs to, so nothing ever reached a technician's phone.
 *
 * Everything here is synthetic and non-personal: two square parcels, a three-question form about
 * a fence and a gate, and three invented identities.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;

function ctxFor(
  role: ProjectRole,
  project: { id: string; slug: string },
  tenant: { id: string; slug: string },
  userId?: string,
): RequestContext {
  return {
    requestId: randomUUID(),
    userId: userId ?? w.ownerA.id,
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    tenantMembershipId: w.ownerA.membershipId,
    tenantRole: "OWNER",
    projectId: project.id,
    projectSlug: project.slug,
    projectMembershipId: randomUUID(),
    projectRole: role,
    implicitOwnerProjectAccess: false,
    permissions: PROJECT_ROLE_PERMISSIONS[role],
    capabilities: Object.fromEntries(
      CAPABILITY_KEYS.map((k: string) => [k, true]),
    ) as CapabilitySet,
    locale: "es-EC",
    fieldResponsesAccess: true,
  } as RequestContext;
}

const coordinator = () => ctxFor("COORDINATOR", w.projectX, w.tenantA);

/** A questionnaire about a boundary, not about a household. */
const DEFINITION = {
  questions: [
    {
      code: "fence_present",
      ordinal: 0,
      type: "BOOLEAN" as const,
      prompt: "¿El predio tiene cerramiento?",
      helpText: null,
      required: true,
      sensitivity: "NON_PERSONAL" as const,
      section: null,
      options: [],
      translations: {},
    },
    {
      code: "gate_count",
      ordinal: 1,
      type: "INTEGER" as const,
      prompt: "¿Cuántos accesos tiene?",
      helpText: null,
      required: false,
      sensitivity: "NON_PERSONAL" as const,
      section: null,
      options: [],
      translations: {},
    },
    {
      code: "fence_material",
      ordinal: 2,
      type: "SINGLE_CHOICE" as const,
      prompt: "Material del cerramiento",
      helpText: null,
      required: false,
      sensitivity: "NON_PERSONAL" as const,
      section: null,
      options: [
        { code: "alambre", ordinal: 0, label: "Alambre", translations: {} },
        { code: "muro", ordinal: 1, label: "Muro", translations: {} },
      ],
      translations: {},
    },
  ],
};

/** Template → draft → definition → published version, through the real use-cases. */
async function publishedVersion(key: string): Promise<string> {
  const ctx = coordinator();
  const created = await createSurveyTemplate(db.runtime, ctx, {
    key,
    name: `Ficha ${key}`,
    description: null,
  });
  await saveSurveyDefinition(db.runtime, ctx, {
    versionId: created.versionId,
    definition: DEFINITION,
  });
  await publishSurveyVersion(db.runtime, ctx, { versionId: created.versionId });
  return created.versionId;
}

/**
 * A second published version **of a template that already exists**, found by its key.
 *
 * `publishedVersion` mints a new template every time, which after migration 0065 is a different
 * instrument and therefore a campaign that may run beside the first. To exercise the rule we need
 * two versions of one sheet, which is also the real case: a questionnaire is corrected by
 * publishing the next version (ADR-037), and the campaign asking the old one is still in the field.
 */
async function secondVersionOf(key: string): Promise<string> {
  const ctx = coordinator();
  const rows = await asContext(
    db.runtime,
    ctx,
    async (tx) =>
      (
        await tx.execute<{ id: string }>(
          sql`select id from app.survey_template
               where tenant_id = ${ctx.tenantId} and project_id = ${ctx.projectId}
                 and key = ${key} limit 1`,
        )
      ).rows,
  );
  const templateId = rows[0]?.id;
  if (templateId === undefined) throw new Error(`no template ${key}`);
  const created = await createSurveyDraft(db.runtime, ctx, { templateId, copyFromVersionId: null });
  await saveSurveyDefinition(db.runtime, ctx, {
    versionId: created.versionId,
    definition: DEFINITION,
  });
  await publishSurveyVersion(db.runtime, ctx, { versionId: created.versionId });
  return created.versionId;
}

async function draftVersion(key: string): Promise<string> {
  const ctx = coordinator();
  const created = await createSurveyTemplate(db.runtime, ctx, {
    key,
    name: `Ficha ${key}`,
    description: null,
  });
  return created.versionId;
}

let parcelSeq = 0;

/** Synthetic parcels, written with the project's own provenance. Codes never repeat in a test. */
async function synthParcels(count: number): Promise<string[]> {
  const ids: string[] = [];
  await db.migrator.execute(sql`
    insert into app.provenance_record (id, tenant_id, project_id, regime, origin, transformations,
      granularity, title, note, validation_state)
    values ('11111111-1111-4111-8111-111111111111', ${w.tenantA.id}, ${w.projectX.id},
      'LIVE_OPERATIONAL','IMPORTED_DATASET', ARRAY['ORIGINAL']::app.provenance_transformation[],
      'INDIVIDUAL','predios sintéticos','sin datos de personas','PENDING')
    on conflict do nothing`);
  for (let i = 0; i < count; i++) {
    const id = randomUUID();
    await db.migrator.execute(sql`
      insert into app.parcel (id, tenant_id, project_id, parcel_code, side, status, provenance_id)
      values (${id}, ${w.tenantA.id}, ${w.projectX.id}, ${`P-${++parcelSeq}`}, 'right', 'estimated',
              '11111111-1111-4111-8111-111111111111')`);
    ids.push(id);
  }
  return ids;
}

/** A technician with a real project membership, so `assignParcel` has somebody to assign to. */
async function technicianMembership(): Promise<{ membershipId: string; userId: string }> {
  const userId = randomUUID();
  const tenantMembershipId = randomUUID();
  const membershipId = randomUUID();
  // Three statements, three calls: a parameterised multi-statement string is not something
  // PostgreSQL will prepare.
  await db.migrator.execute(sql`
    insert into app."user" (id, email, name)
    values (${userId}, ${`tecnico-${userId.slice(0, 8)}@example.invalid`}, 'Técnico sintético')`);
  await db.migrator.execute(sql`
    insert into app.tenant_membership (id, tenant_id, user_id, role, status)
    values (${tenantMembershipId}, ${w.tenantA.id}, ${userId}, 'MEMBER', 'active')`);
  await db.migrator.execute(sql`
    insert into app.project_membership (id, tenant_id, project_id, tenant_membership_id, role, status)
    values (${membershipId}, ${w.tenantA.id}, ${w.projectX.id}, ${tenantMembershipId},
            'FIELD_TECHNICIAN', 'active')`);
  return { membershipId, userId };
}

/*
 * A full reset between tests, not a targeted delete. A published `SurveyVersion` is frozen by
 * trigger — questions and options refuse INSERT, UPDATE *and* DELETE (ADR-037) — so a cleanup
 * that tried to tidy them was asking the product to break its own invariant. `truncate` is the
 * migrator's tool and goes under the trigger; the test harness should not need an exception.
 */
beforeEach(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  parcelSeq = 0;
});

describe("B · a draft campaign is opened against a published questionnaire", () => {
  it("records the version, the channel, who opened it and DRAFT", async () => {
    const versionId = await publishedVersion("ficha_b");
    const ctx = coordinator();
    const campaign = await createSurveyCampaign(db.runtime, ctx, {
      name: "Levantamiento sintético",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    expect(campaign.status).toBe("DRAFT");
    expect(campaign.surveyVersionId).toBe(versionId);
    expect(campaign.reused).toBe(false);

    const row = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (
          await tx.execute<{
            name: string;
            status: string;
            capture_channel: string;
            created_by: string;
            offline_mode_at_activation: string | null;
            provenance_id: string;
          }>(sql`select name, status, capture_channel, created_by, offline_mode_at_activation,
                      provenance_id from app.survey_campaign`)
        ).rows[0],
    );
    expect(row?.name).toBe("Levantamiento sintético");
    expect(row?.status).toBe("DRAFT");
    expect(row?.capture_channel).toBe("EIA_FIELD_MOBILE");
    expect(row?.created_by).toBe(ctx.userId);
    // The offline policy binds at activation, not here.
    expect(row?.offline_mode_at_activation).toBeNull();

    const prov = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (
          await tx.execute<{ regime: string; origin: string }>(
            sql`select regime, origin from app.provenance_record where id = ${row?.provenance_id}`,
          )
        ).rows[0],
    );
    // A real operation, never a demonstration.
    expect(prov?.regime).toBe("LIVE_OPERATIONAL");

    const audit = await db.migrator.execute<{ action: string; details: unknown }>(
      sql`select action, details from audit.log where action = 'field.campaign.created'`,
    );
    expect(audit.rows).toHaveLength(1);
    expect(JSON.stringify(audit.rows[0]?.details)).not.toContain("P-1");
  });

  it("K · a repeated submit returns the same draft rather than a second one", async () => {
    const versionId = await publishedVersion("ficha_k");
    const ctx = coordinator();
    const input = {
      name: "Doble clic",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE" as const,
    };
    const first = await createSurveyCampaign(db.runtime, ctx, input);
    const second = await createSurveyCampaign(db.runtime, ctx, input);
    expect(second.reused).toBe(true);
    expect(second.campaignId).toBe(first.campaignId);
    const n = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.survey_campaign`))
          .rows[0]?.n,
    );
    expect(n).toBe(1);
  });
});

describe("C · a campaign may only be opened against a questionnaire that was published here", () => {
  it("refuses a draft version", async () => {
    const versionId = await draftVersion("ficha_c1");
    await expect(
      createSurveyCampaign(db.runtime, coordinator(), {
        name: "Sobre un borrador",
        surveyVersionId: versionId,
        captureChannel: "EIA_FIELD_MOBILE",
      }),
    ).rejects.toThrow(/published/);
  });

  it("refuses a retired version", async () => {
    const versionId = await publishedVersion("ficha_c2");
    await db.migrator.execute(
      sql`update app.survey_version set status = 'RETIRED' where id = ${versionId}`,
    );
    await expect(
      createSurveyCampaign(db.runtime, coordinator(), {
        name: "Sobre una retirada",
        surveyVersionId: versionId,
        captureChannel: "EIA_FIELD_MOBILE",
      }),
    ).rejects.toThrow(/published/);
  });

  it("refuses a version of another project, and of another tenant", async () => {
    const versionId = await publishedVersion("ficha_c3");
    for (const other of [
      ctxFor("COORDINATOR", w.projectY, w.tenantA),
      ctxFor("COORDINATOR", w.projectZ, w.tenantB),
    ]) {
      await expect(
        createSurveyCampaign(db.runtime, other, {
          name: "Versión ajena",
          surveyVersionId: versionId,
          captureChannel: "EIA_FIELD_MOBILE",
        }),
      ).rejects.toThrow();
    }
  });
});

describe("D · opening a campaign is a coordinator's act", () => {
  for (const role of ["FIELD_TECHNICIAN", "GIS_SPECIALIST", "VIEWER"] as const) {
    it(`refuses ${role}`, async () => {
      const versionId = await publishedVersion(`ficha_d_${role.toLowerCase()}`);
      await expect(
        createSurveyCampaign(db.runtime, ctxFor(role, w.projectX, w.tenantA), {
          name: "Sin permiso",
          surveyVersionId: versionId,
          captureChannel: "EIA_FIELD_MOBILE",
        }),
      ).rejects.toThrow();
    });
  }
});

describe("E–G · draft → assignments → active", () => {
  it("E · a campaign with no assignments cannot be activated", async () => {
    const versionId = await publishedVersion("ficha_e");
    const ctx = coordinator();
    const c = await createSurveyCampaign(db.runtime, ctx, {
      name: "Sin asignaciones",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    await expect(activateCampaign(db.runtime, ctx, c.campaignId)).rejects.toThrow();
  });

  it("F–G · two parcels assigned by hand, then activated", async () => {
    const versionId = await publishedVersion("ficha_g");
    const ctx = coordinator();
    const parcels = await synthParcels(4);
    const tech = await technicianMembership();
    const c = await createSurveyCampaign(db.runtime, ctx, {
      name: "Campaña sintética",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    for (const parcelId of parcels.slice(0, 2)) {
      await assignParcel(db.runtime, ctx, {
        campaignId: c.campaignId,
        parcelId,
        assigneeMembershipId: tech.membershipId,
        note: null,
      });
    }
    const activated = await activateCampaign(db.runtime, ctx, c.campaignId);
    expect(activated.status).toBe("ACTIVE");
    expect(activated.assignmentCount).toBe(2);
    expect(activated.offlineMode).toBeDefined();

    // The other two parcels were not assigned by anybody, and nothing assigned them.
    const assignments = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.field_assignment`))
          .rows[0]?.n,
    );
    expect(assignments).toBe(2);

    const audit = await db.migrator.execute<{ action: string }>(
      sql`select action from audit.log where action = 'field.campaign.activated'`,
    );
    expect(audit.rows).toHaveLength(1);
  });
});

describe("H–I · the Field Pack a technician downloads", () => {
  it("carries this campaign, this version and exactly their assignments", async () => {
    const versionId = await publishedVersion("ficha_h");
    const ctx = coordinator();
    const parcels = await synthParcels(4);
    const tech = await technicianMembership();
    const c = await createSurveyCampaign(db.runtime, ctx, {
      name: "Campaña H",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    for (const parcelId of parcels.slice(0, 2)) {
      await assignParcel(db.runtime, ctx, {
        campaignId: c.campaignId,
        parcelId,
        assigneeMembershipId: tech.membershipId,
        note: null,
      });
    }
    await activateCampaign(db.runtime, ctx, c.campaignId);

    const techCtx = ctxFor("FIELD_TECHNICIAN", w.projectX, w.tenantA, tech.userId);
    const options = {
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
      technician: { email: "tecnico@example.invalid", name: "Técnico sintético" },
    };
    const pack = await buildFieldPack(db.runtime, techCtx, options);
    const json = JSON.stringify(pack);
    expect(json).toContain("Campaña H");
    expect(json).toContain("P-1");
    expect(json).toContain("P-2");
    // Not the parcels nobody assigned, and nothing of the other tenant.
    expect(json).not.toContain("P-3");
    expect(json).not.toContain(w.tenantB.slug);

    // I · downloading again creates no assignment.
    const before = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.field_assignment`))
          .rows[0]?.n,
    );
    await buildFieldPack(db.runtime, techCtx, options);
    const after = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.field_assignment`))
          .rows[0]?.n,
    );
    expect(after).toBe(before);
    expect(after).toBe(2);
  });
});

describe("J–K · one current operation, and a closed one stays closed", () => {
  /**
   * **One** predio and **one** technician across the sheets of a test, rather than one each.
   *
   * A campaign cannot be activated with no assignment, so these cases need one; and since ADR-046
   * the narrow `assignParcel` refuses an assignment that would leave a predio holding one of the
   * project's several sheets. Reusing the same predio and the same person is therefore not a
   * convenience here — it is the shape the product produces: *un predio, una persona, todas sus
   * fichas*, which `assignParcel` is allowed to complete one sheet at a time.
   */
  let sharedParcelId: string | null = null;
  let sharedTech: { membershipId: string; userId: string } | null = null;

  // The outer `beforeEach` truncates, so the ids from the previous case name nothing.
  beforeEach(() => {
    sharedParcelId = null;
    sharedTech = null;
  });

  async function sharedWorkTarget(): Promise<{ parcelId: string; membershipId: string }> {
    if (sharedParcelId === null) {
      const [created] = await synthParcels(1);
      sharedParcelId = created ?? null;
      if (sharedParcelId === null) throw new Error("no parcel was created");
    }
    if (sharedTech === null) sharedTech = await technicianMembership();
    return { parcelId: sharedParcelId, membershipId: sharedTech.membershipId };
  }

  async function activeCampaign(key: string, name: string): Promise<string> {
    const ctx = coordinator();
    const versionId = await publishedVersion(key);
    const target = await sharedWorkTarget();
    const c = await createSurveyCampaign(db.runtime, ctx, {
      name,
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    await assignParcel(db.runtime, ctx, {
      campaignId: c.campaignId,
      parcelId: target.parcelId,
      assigneeMembershipId: target.membershipId,
      note: null,
    });
    await activateCampaign(db.runtime, ctx, c.campaignId);
    return c.campaignId;
  }

  /**
   * The scope of the rule changed with migration 0065: one current campaign per **sheet**.
   *
   * So the second campaign here is a second *version of the same template*, which is what the rule
   * is actually about — two campaigns asking one questionnaire. A different sheet running beside it
   * is the next test, and is the point of the change.
   */
  it("J · a second activation of the same sheet is refused and the first keeps running", async () => {
    const ctx = coordinator();
    const firstId = await activeCampaign("ficha_j1", "Primera");
    const versionId = await secondVersionOf("ficha_j1");
    const [parcelId] = await synthParcels(1);
    const tech = await technicianMembership();
    const second = await createSurveyCampaign(db.runtime, ctx, {
      name: "Segunda",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    await assignParcel(db.runtime, ctx, {
      campaignId: second.campaignId,
      parcelId: parcelId!,
      assigneeMembershipId: tech.membershipId,
      note: null,
    });
    await expect(activateCampaign(db.runtime, ctx, second.campaignId)).rejects.toThrow(
      /already has an active campaign for the same questionnaire/,
    );

    // The first is untouched: not closed, not renamed.
    const rows = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (
          await tx.execute<{ id: string; status: string; name: string }>(
            sql`select id, status, name from app.survey_campaign order by name`,
          )
        ).rows,
    );
    expect(rows.find((r) => r.id === firstId)?.status).toBe("ACTIVE");
    expect(rows.find((r) => r.id === firstId)?.name).toBe("Primera");
    expect(rows.find((r) => r.id === second.campaignId)?.status).toBe("DRAFT");
  });

  /**
   * The change this wave exists for: three delivered sheets, three campaigns, side by side.
   *
   * Visión Ambiental's study uses afectaciones, precio comercial and servicios ecosistémicos. Until
   * migration 0065 the project could activate one of them, so the other two were published
   * questionnaires nobody could reach from a phone.
   */
  it("J2 · a different sheet runs beside the first, and both stay active", async () => {
    const ctx = coordinator();
    const firstId = await activeCampaign("ficha_j2a", "Afectaciones");
    const secondId = await activeCampaign("ficha_j2b", "Precio comercial");
    const thirdId = await activeCampaign("ficha_j2c", "Servicios ecosistémicos");

    const rows = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (
          await tx.execute<{ id: string; status: string }>(
            sql`select id, status from app.survey_campaign where status = 'ACTIVE'`,
          )
        ).rows,
    );
    expect(rows.map((row) => row.id).sort()).toEqual([firstId, secondId, thirdId].sort());
  });

  it("K · a closed campaign takes no new assignment and does not reopen", async () => {
    const ctx = coordinator();
    const id = await activeCampaign("ficha_k2", "Cerrada");
    await closeCampaign(db.runtime, ctx, id);
    const [extra] = await synthParcels(1);
    const tech = await technicianMembership();
    await expect(
      assignParcel(db.runtime, ctx, {
        campaignId: id,
        parcelId: extra!,
        assigneeMembershipId: tech.membershipId,
        note: null,
      }),
    ).rejects.toThrow();
    await expect(activateCampaign(db.runtime, ctx, id)).rejects.toThrow();
  });
});

describe("M · opening a campaign touches nothing else", () => {
  it("writes no metric, affectation, document or extra questionnaire", async () => {
    const versionId = await publishedVersion("ficha_m");
    await createSurveyCampaign(db.runtime, coordinator(), {
      name: "Sólo la campaña",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    const ctx = coordinator();
    for (const table of ["app.affectation", "app.source_document", "app.influence_area"]) {
      const n = await asContext(
        db.runtime,
        ctx,
        async (tx) =>
          (await tx.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.raw(table)}`))
            .rows[0]?.n,
      );
      expect(n).toBe(0);
    }
    const versions = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.survey_version`))
          .rows[0]?.n,
    );
    expect(versions).toBe(1);
  });

  it("lists only this project's published versions", async () => {
    await publishedVersion("ficha_pub");
    await draftVersion("ficha_draft");
    const list = await listPublishableSurveyVersions(db.runtime, coordinator());
    expect(list).toHaveLength(1);
    expect(list[0]?.templateName).toBe("Ficha ficha_pub");
  });

  /*
   * The surface that opens a campaign has to know which sheets it may still offer, because since
   * migration 0065 the database refuses a second current campaign on a sheet that already has one.
   * A list that offered it anyway would be teaching somebody to distrust the screen.
   */
  it("says which sheet already has a current campaign, and names it", async () => {
    const ctx = coordinator();
    const takenVersion = await publishedVersion("ficha_taken");
    const [parcelId] = await synthParcels(1);
    const tech = await technicianMembership();
    const opened = await createSurveyCampaign(db.runtime, ctx, {
      name: "Afectaciones en campo",
      surveyVersionId: takenVersion,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    await assignParcel(db.runtime, ctx, {
      campaignId: opened.campaignId,
      parcelId: parcelId!,
      assigneeMembershipId: tech.membershipId,
      note: null,
    });
    await activateCampaign(db.runtime, ctx, opened.campaignId);
    await publishedVersion("ficha_free");

    const list = await listPublishableSurveyVersions(db.runtime, coordinator());
    const taken = list.find((row) => row.templateName === "Ficha ficha_taken");
    const free = list.find((row) => row.templateName === "Ficha ficha_free");

    expect(taken?.currentCampaignName).toBe("Afectaciones en campo");
    expect(free?.currentCampaignName).toBeNull();
  });
});

/**
 * Two people clicking at the same time, from two connections.
 *
 * The sequential cases pass without any of this: a second request that arrives after the first
 * has committed sees what it wrote. These are the ones where both requests read the world before
 * either writes to it, and a `SELECT ... FOR UPDATE` over *no rows* locks nothing at all.
 */
describe("concurrency", () => {
  async function draftWithAssignment(name: string, versionId: string): Promise<string> {
    const ctx = coordinator();
    const [parcelId] = await synthParcels(1);
    const tech = await technicianMembership();
    const c = await createSurveyCampaign(db.runtime, ctx, {
      name,
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    await assignParcel(db.runtime, ctx, {
      campaignId: c.campaignId,
      parcelId: parcelId!,
      assigneeMembershipId: tech.membershipId,
      note: null,
    });
    return c.campaignId;
  }

  /*
   * Both drafts are versions of the **same** sheet, because that is what the rule is about since
   * migration 0065. Two drafts of two different sheets would both activate — correctly — and the
   * race would never be exercised.
   */
  it("two activations of one sheet in parallel leave exactly one campaign ACTIVE", async () => {
    const ctx = coordinator();
    const first = await draftWithAssignment("Paralela A", await publishedVersion("ficha_cc1"));
    const second = await draftWithAssignment("Paralela B", await secondVersionOf("ficha_cc1"));

    const outcomes = await Promise.allSettled([
      activateCampaign(db.runtime, ctx, first),
      activateCampaign(db.runtime, ctx, second),
    ]);
    const fulfilled = outcomes.filter((o) => o.status === "fulfilled").length;

    const rows = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (
          await tx.execute<{ id: string; status: string; name: string }>(
            sql`select id, status, name from app.survey_campaign order by name`,
          )
        ).rows,
    );
    const active = rows.filter((r) => r.status === "ACTIVE");
    const drafts = rows.filter((r) => r.status === "DRAFT");

    expect(active).toHaveLength(1);
    expect(drafts).toHaveLength(1);
    expect(fulfilled).toBe(1);
    // The one that lost keeps everything it had; nothing was closed or renamed.
    expect(drafts[0]?.name).toMatch(/Paralela [AB]/);
  });

  it("two identical creations in parallel leave exactly one draft", async () => {
    const ctx = coordinator();
    const versionId = await publishedVersion("ficha_cc3");
    const input = {
      name: "Creada dos veces a la vez",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE" as const,
    };

    const outcomes = await Promise.allSettled([
      createSurveyCampaign(db.runtime, ctx, input),
      createSurveyCampaign(db.runtime, ctx, input),
    ]);
    const ids = outcomes
      .filter(
        (o): o is PromiseFulfilledResult<Awaited<ReturnType<typeof createSurveyCampaign>>> =>
          o.status === "fulfilled",
      )
      .map((o) => o.value.campaignId);

    const campaigns = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.survey_campaign`))
          .rows[0]?.n,
    );
    expect(campaigns).toBe(1);
    // Whatever each caller was told, they were told about the same campaign.
    expect(new Set(ids).size).toBe(1);

    const audits = await db.migrator.execute<{ n: number }>(
      sql`select count(*)::int as n from audit.log where action = 'field.campaign.created'`,
    );
    expect((audits.rows[0] as { n: number }).n).toBe(1);
    const provenance = await db.migrator.execute<{ n: number }>(
      sql`select count(*)::int as n from app.provenance_record
           where title = 'Campaña de campo abierta en el producto'`,
    );
    expect((provenance.rows[0] as { n: number }).n).toBe(1);
  });
});

describe("the dates are part of what was asked for", () => {
  it("refuses a same-named draft whose planned dates differ, rather than reusing the old ones", async () => {
    const ctx = coordinator();
    const versionId = await publishedVersion("ficha_dates");
    const base = {
      name: "Con fechas",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE" as const,
    };
    const first = await createSurveyCampaign(db.runtime, ctx, {
      ...base,
      startsOn: "2026-11-02",
      targetOn: "2026-11-12",
    });
    expect(first.reused).toBe(false);

    await expect(
      createSurveyCampaign(db.runtime, ctx, { ...base, startsOn: "2027-01-05", targetOn: null }),
    ).rejects.toThrow(/2026-11-02/);

    // Still one campaign, and its dates are the ones that were actually asked for.
    const rows = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (
          await tx.execute<{ n: number; starts_on: string | null }>(
            sql`select count(*)::int as n, min(starts_on::text) as starts_on from app.survey_campaign`,
          )
        ).rows[0],
    );
    expect(rows?.n).toBe(1);
    expect(rows?.starts_on).toBe("2026-11-02");
  });

  it("the same dates are still the same request", async () => {
    const ctx = coordinator();
    const versionId = await publishedVersion("ficha_dates_same");
    const same = {
      name: "Fechas iguales",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE" as const,
      startsOn: "2026-11-02",
      targetOn: "2026-11-12",
    };
    const a = await createSurveyCampaign(db.runtime, ctx, same);
    const b = await createSurveyCampaign(db.runtime, ctx, same);
    expect(b.reused).toBe(true);
    expect(b.campaignId).toBe(a.campaignId);
  });
});

/**
 * Three sheets in the field, and the device that has to tell them apart (migración 0065).
 *
 * This is the end-to-end claim of the change: a technician assigned work in two instruments
 * downloads **both**, each with its own questionnaire and its own parcels, and a pull tells them
 * nothing has been taken away.
 */
describe("a technician with work in two sheets", () => {
  /**
   * One predio, both sheets, one act — which is now the only way a project with more than one
   * sheet hands work over (ADR-046).
   *
   * This helper used to open a campaign per sheet and call `assignParcel` once in each, giving
   * each sheet a **different** parcel. That shape is what the rule added here refuses: a predio
   * carrying one of the two sheets the project asks is partially assigned, and nothing on any
   * screen said which was missing. The property this describe block is about — the pack carries
   * both sheets, each with its own questionnaire, and a pull revokes neither — is unchanged, and
   * is now asserted over the shape the product actually produces.
   */
  async function bothSheetsOnOneParcel(
    keys: readonly [string, string],
    membershipId: string,
  ): Promise<{ campaignIds: string[]; parcelId: string }> {
    const ctx = coordinator();
    for (const key of keys) await publishedVersion(key);
    const [parcelId] = await synthParcels(1);
    const outcome = await assignParcelToTechnician(db.runtime, ctx, {
      parcelIds: [parcelId!],
      assigneeMembershipId: membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION",
    });
    if (outcome.kind !== "assigned") throw new Error(`expected assigned, got ${outcome.kind}`);
    return { campaignIds: [...outcome.activatedCampaignIds], parcelId: parcelId! };
  }

  it("downloads both, keeps each parcel under its own sheet, and revokes neither", async () => {
    const tech = await technicianMembership();
    const techCtx = ctxFor("FIELD_TECHNICIAN", w.projectX, w.tenantA, tech.userId);
    const { campaignIds, parcelId } = await bothSheetsOnOneParcel(
      ["ficha_dos_a", "ficha_dos_b"],
      tech.membershipId,
    );

    const response = await buildWorkPack(db.runtime, techCtx, {
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
      technician: { email: "tecnico@example.invalid", name: "Técnico" },
      supports: { controls: true, multiInstrument: true },
    });
    if (response.kind !== "pack") throw new Error(`expected a pack, got ${response.kind}`);
    const works = response.pack.surveyWorks ?? [];
    expect(works).toHaveLength(2);
    expect([...works].map((work) => work.campaign.id).sort()).toEqual([...campaignIds].sort());
    // Each sheet carries its own assignment of the predio, so an answer can never land on the
    // wrong questionnaire — and the predio is the same one, because it is one piece of work.
    for (const work of works) {
      expect(work.assignments.map((a) => a.parcel.parcelId)).toEqual([parcelId]);
    }
    /*
     * And the singular field an installed APK reads is the list's **first** element, not the
     * newest sheet: `field-pack.ts` orders by `activated_at asc, id asc`, and the two campaigns
     * this act opened were activated in one transaction, so the order is decided and stable
     * rather than «whichever was written last».
     */
    expect(response.pack.surveyWork?.campaign.id).toBe(works[0]?.campaign.id);

    // A pull, holding every assignment the pack gave: nothing has been taken away. Computing
    // revocation per campaign would have each instrument revoke the other's work.
    const known = works.flatMap((work) => work.assignments.map((a) => a.id));
    expect(known).toHaveLength(2);
    const pulled = await pullWorkChanges(
      db.runtime,
      techCtx,
      { knownAssignmentIds: known, knownInvitationIds: [] },
      {
        sessionExpiresAt: new Date(Date.now() + 86_400_000),
        technician: { email: "tecnico@example.invalid", name: "Técnico" },
        supports: { controls: true, multiInstrument: true },
      },
    );
    expect(pulled.revokedAssignmentIds).toEqual([]);
    expect(pulled.surveyChangesList?.length).toBe(2);
  });

  it("and a client that cannot read a list is given one sheet and told of no revocations", async () => {
    const tech = await technicianMembership();
    const techCtx = ctxFor("FIELD_TECHNICIAN", w.projectX, w.tenantA, tech.userId);
    const { campaignIds } = await bothSheetsOnOneParcel(
      ["ficha_viejo_a", "ficha_viejo_b"],
      tech.membershipId,
    );

    // An APK built before this change: no `supports`, so no new key may appear in its pack.
    const response = await buildWorkPack(db.runtime, techCtx, {
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
      technician: { email: "tecnico@example.invalid", name: "Técnico" },
    });
    if (response.kind !== "pack") throw new Error(`expected a pack, got ${response.kind}`);
    expect(response.pack.surveyWorks).toBeUndefined();
    expect(campaignIds).toContain(response.pack.surveyWork?.campaign.id);

    // And it is the same sheet tomorrow: the requirement is stability, not a particular sheet.
    const again = await buildWorkPack(db.runtime, techCtx, {
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
      technician: { email: "tecnico@example.invalid", name: "Técnico" },
    });
    if (again.kind !== "pack") throw new Error(`expected a pack, got ${again.kind}`);
    expect(again.pack.surveyWork?.campaign.id).toBe(response.pack.surveyWork?.campaign.id);

    /*
     * The device holds only the first sheet's assignment, and the pull must not claim the second
     * sheet's parcel was revoked — it never had it — nor revoke what it does hold.
     */
    const held = response.pack.surveyWork?.assignments.map((a) => a.id) ?? [];
    const pulled = await pullWorkChanges(
      db.runtime,
      techCtx,
      { knownAssignmentIds: held, knownInvitationIds: [] },
      {
        sessionExpiresAt: new Date(Date.now() + 86_400_000),
        technician: { email: "tecnico@example.invalid", name: "Técnico" },
      },
    );
    expect(pulled.revokedAssignmentIds).toEqual([]);
    expect(pulled.surveyChangesList).toBeUndefined();
    expect(pulled.surveyChanges?.campaignStatus).toBe("ACTIVE");
  });
});

/**
 * The draft defects of the 174-question matrix, against the database rather than against a mock.
 *
 * Both are about the same promise the sheet makes on screen — *what you typed is kept* — and both
 * were false in different ways: one number the question could not read discarded the whole save
 * (D3), and the characters themselves were never stored at all (D2).
 */
describe("a draft keeps what was typed, including what could not be read", () => {
  async function openAssignment(): Promise<{
    ctx: RequestContext;
    techCtx: RequestContext;
    assignmentId: string;
    visitId: string | null;
  }> {
    const versionId = await publishedVersion(`ficha_borrador_${randomUUID().slice(0, 8)}`);
    const ctx = coordinator();
    const [parcelId] = await synthParcels(1);
    const tech = await technicianMembership();
    const c = await createSurveyCampaign(db.runtime, ctx, {
      name: "Campaña de borradores",
      surveyVersionId: versionId,
      captureChannel: "NATIVE_WEB",
    });
    const assigned = await assignParcel(db.runtime, ctx, {
      campaignId: c.campaignId,
      parcelId: parcelId!,
      assigneeMembershipId: tech.membershipId,
      note: null,
    });
    await activateCampaign(db.runtime, ctx, c.campaignId);
    const techCtx = ctxFor("FIELD_TECHNICIAN", w.projectX, w.tenantA, tech.userId);
    const visit = await startVisit(
      db.runtime,
      techCtx,
      { assignmentId: assigned.assignmentId, location: null, locationOutcome: "not_attempted" },
      "NATIVE_WEB",
    );
    return { ctx, techCtx, assignmentId: assigned.assignmentId, visitId: visit.visitId };
  }

  it("D3 · one answer the question cannot read does not discard the rest of the save", async () => {
    const { techCtx, assignmentId, visitId } = await openAssignment();

    const saved = await saveSurveyDraft(
      db.runtime,
      techCtx,
      {
        assignmentId,
        visitId,
        answers: {
          fence_present: { kind: "boolean" as const, value: true },
          // A whole-number question handed two and a half: refused, named, and not fatal.
          gate_count: { kind: "number" as const, value: 2.5 },
        },
      },
      "NATIVE_WEB",
    );

    expect(saved.rejectedQuestionCodes).toEqual(["gate_count"]);

    const detail = await loadAssignmentDetail(db.runtime, techCtx, assignmentId);
    expect(detail.answers["fence_present"]).toEqual({ kind: "boolean", value: true });
    expect(detail.answers["gate_count"]).toBeUndefined();
  });

  it("D2 · the characters themselves survive the save, and are not an answer", async () => {
    const { techCtx, assignmentId, visitId } = await openAssignment();

    await saveSurveyDraft(
      db.runtime,
      techCtx,
      {
        assignmentId,
        visitId,
        answers: { fence_present: { kind: "boolean" as const, value: false } },
        editTexts: { gate_count: "1,23.5" },
      },
      "NATIVE_WEB",
    );

    const detail = await loadAssignmentDetail(db.runtime, techCtx, assignmentId);
    expect(detail.editTexts).toEqual({ gate_count: "1,23.5" });
    // Kept, and still not an answer: the question is unanswered and the figure is nobody's.
    expect(detail.answers["gate_count"]).toBeUndefined();

    // A second save sends the state of the form it is looking at: a deleted value stays deleted.
    await saveSurveyDraft(
      db.runtime,
      techCtx,
      {
        assignmentId,
        visitId,
        answers: { fence_present: { kind: "boolean" as const, value: false } },
        editTexts: {},
      },
      "NATIVE_WEB",
    );
    expect((await loadAssignmentDetail(db.runtime, techCtx, assignmentId)).editTexts).toEqual({});
  });

  it("D2 · a submitted response has no draft text left", async () => {
    const { techCtx, assignmentId, visitId } = await openAssignment();

    await saveSurveyDraft(
      db.runtime,
      techCtx,
      {
        assignmentId,
        visitId,
        answers: { fence_present: { kind: "boolean" as const, value: true } },
        editTexts: { gate_count: "15," },
      },
      "NATIVE_WEB",
    );
    await submitSurveyInstance(
      db.runtime,
      techCtx,
      {
        assignmentId,
        visitId,
        answers: { fence_present: { kind: "boolean" as const, value: true } },
      },
      "NATIVE_WEB",
    );

    const detail = await loadAssignmentDetail(db.runtime, techCtx, assignmentId);
    expect(detail.assignment.instanceStatus).toBe("SUBMITTED");
    expect(detail.editTexts).toEqual({});
  });
});

/* -------------------------------------------------------------------------------------------
 * TD-137 · una campaña identificable no se activa
 * ---------------------------------------------------------------------------------------- */

describe("TD-137 · preguntas personales fuera de la simulación", () => {
  /**
   * Una versión publicada cuya primera pregunta pide un nombre, por el camino real.
   *
   * La definición lleva `sensitivity` por pregunta y el importador oficial marca así las ocho de la
   * ficha de levantamiento. No se puede marcar después: una versión publicada está congelada por
   * disparador, que es precisamente la garantía de ADR-006.
   */
  async function publishedVersionWithPersonalQuestion(key: string): Promise<string> {
    const ctx = coordinator();
    const created = await createSurveyTemplate(db.runtime, ctx, {
      key,
      name: `Ficha ${key}`,
      description: null,
    });
    await saveSurveyDefinition(db.runtime, ctx, {
      versionId: created.versionId,
      definition: {
        ...DEFINITION,
        questions: [
          {
            code: "respondent_name",
            ordinal: 0,
            type: "SHORT_TEXT" as const,
            prompt: "Nombre del informante",
            helpText: null,
            required: true,
            sensitivity: "PERSONAL" as const,
            section: null,
            options: [],
            translations: {},
          },
          ...DEFINITION.questions.map((q) => ({ ...q, ordinal: q.ordinal + 1 })),
        ],
      },
    });
    await publishSurveyVersion(db.runtime, ctx, { versionId: created.versionId });
    return created.versionId;
  }

  /** El régimen vive en el registro de origen de la campaña; aquí se fija para la prueba. */
  async function setCampaignRegime(campaignId: string, regime: string): Promise<void> {
    await db.migrator.execute(sql`
      update app.provenance_record set regime = ${regime}::app.provenance_regime
       where id = (select provenance_id from app.survey_campaign where id = ${campaignId})
    `);
  }

  async function campaignStatus(campaignId: string): Promise<string> {
    const rows = await db.migrator.execute<{ status: string }>(
      sql`select status::text as status from app.survey_campaign where id = ${campaignId}`,
    );
    return rows.rows[0]?.status ?? "";
  }

  it("se niega, nombra la deuda y deja la campaña en borrador", async () => {
    const versionId = await publishedVersionWithPersonalQuestion("ficha_personal");
    const ctx = coordinator();
    const parcels = await synthParcels(1);
    const tech = await technicianMembership();
    const c = await createSurveyCampaign(db.runtime, ctx, {
      name: "Campaña con datos personales",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    await assignParcel(db.runtime, ctx, {
      campaignId: c.campaignId,
      parcelId: parcels[0] as string,
      assigneeMembershipId: tech.membershipId,
      note: null,
    });
    await setCampaignRegime(c.campaignId, "LIVE_OPERATIONAL");

    await expect(activateCampaign(db.runtime, ctx, c.campaignId)).rejects.toThrow(
      /personal_capture_not_authorized/,
    );
    // La negativa no es cosmética: la campaña sigue sin activarse.
    expect(await campaignStatus(c.campaignId)).toBe("DRAFT");

    // Y la misma campaña, declarada simulación, sí se activa: la puerta es del dato, no del papel.
    await setCampaignRegime(c.campaignId, "DEMO_SIMULATION");
    const activated = await activateCampaign(db.runtime, ctx, c.campaignId);
    expect(activated.status).toBe("ACTIVE");
  });

  it("un cuestionario sin preguntas personales se activa en régimen operativo", async () => {
    const versionId = await publishedVersion("ficha_sin_personales");
    const ctx = coordinator();
    const parcels = await synthParcels(1);
    const tech = await technicianMembership();
    const c = await createSurveyCampaign(db.runtime, ctx, {
      name: "Campaña sin datos personales",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    await assignParcel(db.runtime, ctx, {
      campaignId: c.campaignId,
      parcelId: parcels[0] as string,
      assigneeMembershipId: tech.membershipId,
      note: null,
    });
    await setCampaignRegime(c.campaignId, "LIVE_OPERATIONAL");
    const activated = await activateCampaign(db.runtime, ctx, c.campaignId);
    expect(activated.status).toBe("ACTIVE");
  });
});
