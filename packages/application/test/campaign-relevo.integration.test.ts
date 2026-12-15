import {
  CAPABILITY_KEYS,
  PROJECT_ROLE_PERMISSIONS,
  type CapabilitySet,
  type ProjectRole,
  type RequestContext,
} from "@eia/domain";
import { errorText, getTestDatabase, resetDatabase, seedTwoTenantWorld } from "@eia/testing";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

import {
  createSurveyDraft,
  createSurveyTemplate,
  publishSurveyVersion,
  saveSurveyDefinition,
} from "../src/field/authoring";
import { supersedeOtherCampaigns } from "../src/field/campaign-canonicalization";
import { createSurveyCampaign, listPublishableSurveyVersions } from "../src/field/create-campaign";
import { assignParcelToTechnician, loadParcelWorkBoard } from "../src/field/parcel-work";
import {
  activateCampaign,
  closeCampaign,
  saveSurveyDraft,
  startVisit,
  submitSurveyInstance,
} from "../src/field/use-cases";
import { buildWorkPack } from "../src/field/work-v4";

/**
 * **Adopting a corrected questionnaire without destroying the operation that ran.**
 *
 * A project publishes v2 of a sheet after technicians have already been out with v1. The relevo
 * the product has to support is: prepare a campaign on v2 while v1 is still in the field, close v1,
 * activate its successor, and hand the parcels over — possibly to different people.
 *
 * Three things refused that journey, and every one of them is asserted here:
 *
 * 1. The opener offered no v2 at all, because one field answered both *this version has a campaign*
 *    and *this sheet is in the field*.
 * 2. The one-responsible rule (migration 0068) counted a **closed** campaign's assignment, so a
 *    parcel could only ever go back to whoever held it under v1.
 * 3. `loadParcelWorkBoard` matched a ficha to any live assignment of its template, so after the
 *    relevo a card showed the new version's label above the old version's assignment — and offered
 *    no *Asignar*, which meant the successor could never gather the assignment it needs to be
 *    activated.
 *
 * Everything here is synthetic: parcels with codes, a one-question form about a fence, invented
 * identities, and `DEMO_SIMULATION` throughout.
 */
const db = getTestDatabase();
let w: Awaited<ReturnType<typeof seedTwoTenantWorld>>;

function ctxFor(role: ProjectRole, userId?: string): RequestContext {
  return {
    requestId: randomUUID(),
    userId: userId ?? w.ownerA.id,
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
    capabilities: Object.fromEntries(
      CAPABILITY_KEYS.map((k: string) => [k, true]),
    ) as CapabilitySet,
    locale: "es-EC",
    fieldResponsesAccess: PROJECT_ROLE_PERMISSIONS[role].has("field.responses.read"),
  } as RequestContext;
}

const coordinator = () => ctxFor("COORDINATOR");

const definition = (prompt: string) => ({
  questions: [
    {
      code: "fence_present",
      ordinal: 0,
      type: "BOOLEAN" as const,
      prompt,
      helpText: null,
      required: false,
      sensitivity: "NON_PERSONAL" as const,
      section: null,
      options: [],
      translations: {},
    },
  ],
});

async function publishedSheet(key: string): Promise<{ templateId: string; versionId: string }> {
  const ctx = coordinator();
  const created = await createSurveyTemplate(db.runtime, ctx, {
    key,
    name: `Ficha ${key}`,
    description: null,
  });
  await saveSurveyDefinition(db.runtime, ctx, {
    versionId: created.versionId,
    definition: definition("¿El predio tiene cerramiento?"),
  });
  await publishSurveyVersion(db.runtime, ctx, { versionId: created.versionId });
  return { templateId: created.templateId, versionId: created.versionId };
}

/** The corrected version: a second published version of a template that already has one. */
async function correctedVersion(templateId: string): Promise<string> {
  const ctx = coordinator();
  const draft = await createSurveyDraft(db.runtime, ctx, { templateId, copyFromVersionId: null });
  await saveSurveyDefinition(db.runtime, ctx, {
    versionId: draft.versionId,
    definition: definition("¿El predio tiene cerramiento perimetral?"),
  });
  await publishSurveyVersion(db.runtime, ctx, { versionId: draft.versionId });
  return draft.versionId;
}

const PARCEL_PROVENANCE = "22222222-2222-4222-8222-222222222222";
let parcelSeq = 0;

async function synthParcel(): Promise<string> {
  await db.migrator.execute(sql`
    insert into app.provenance_record (id, tenant_id, project_id, regime, origin, transformations,
      granularity, title, note, validation_state)
    values (${PARCEL_PROVENANCE}, ${w.tenantA.id}, ${w.projectX.id},
      'DEMO_SIMULATION','SYSTEM_GENERATED', ARRAY['ORIGINAL']::app.provenance_transformation[],
      'INDIVIDUAL','predios sintéticos','sin datos de personas','PENDING')
    on conflict do nothing`);
  const id = randomUUID();
  await db.migrator.execute(sql`
    insert into app.parcel (id, tenant_id, project_id, parcel_code, side, status, chainage_m,
                            chainage_method, provenance_id)
    values (${id}, ${w.tenantA.id}, ${w.projectX.id}, ${`P-${++parcelSeq}`}, 'right', 'estimated',
            ${100 * parcelSeq}, 'declared', ${PARCEL_PROVENANCE})`);
  return id;
}

let techSeq = 0;

async function technician(): Promise<{ membershipId: string; userId: string }> {
  const userId = randomUUID();
  const tenantMembershipId = randomUUID();
  const membershipId = randomUUID();
  techSeq += 1;
  await db.migrator.execute(sql`
    insert into app."user" (id, email, name)
    values (${userId}, ${`tecnico-${userId.slice(0, 8)}@example.invalid`},
            ${`Técnico sintético ${techSeq}`})`);
  await db.migrator.execute(sql`
    insert into app.tenant_membership (id, tenant_id, user_id, role, status)
    values (${tenantMembershipId}, ${w.tenantA.id}, ${userId}, 'MEMBER', 'active')`);
  await db.migrator.execute(sql`
    insert into app.project_membership (id, tenant_id, project_id, tenant_membership_id, role, status)
    values (${membershipId}, ${w.tenantA.id}, ${w.projectX.id}, ${tenantMembershipId},
            'FIELD_TECHNICIAN', 'active')`);
  return { membershipId, userId };
}

async function count(table: string, where = sql`true`): Promise<number> {
  const rows = await db.migrator.execute<{ n: number }>(
    sql`select count(*)::int as n from ${sql.raw(table)} where ${where}`,
  );
  return rows.rows[0]?.n ?? 0;
}

beforeEach(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  parcelSeq = 0;
  techSeq = 0;
});

describe("preparing the corrected version while the previous one is in the field", () => {
  it("offers v2 and says what opening it will do", async () => {
    const sheet = await publishedSheet("afectaciones");
    const parcel = await synthParcel();
    const first = await technician();
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: first.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    const v1Campaign = await db.migrator.execute<{ id: string }>(
      sql`select id from app.survey_campaign where tenant_id = ${w.tenantA.id}`,
    );
    const v1CampaignId = v1Campaign.rows[0]!.id;
    await activateCampaign(db.runtime, coordinator(), v1CampaignId);

    const v2 = await correctedVersion(sheet.templateId);
    const versions = await listPublishableSurveyVersions(db.runtime, coordinator());

    const corrected = versions.find((v) => v.id === v2);
    expect(corrected).toBeDefined();
    // Nobody has opened a campaign on v2, so it is offerable…
    expect(corrected!.ownCampaignName).toBeNull();
    // …and its sheet is in the field, which is the sentence the surface shows.
    expect(corrected!.templateCampaignName).not.toBeNull();

    // v1 itself is not offerable: its operation already exists.
    const previous = versions.find((v) => v.id === sheet.versionId);
    expect(previous!.ownCampaignName).not.toBeNull();
  });

  it("opens a draft beside the live campaign without touching it", async () => {
    const sheet = await publishedSheet("afectaciones");
    const parcel = await synthParcel();
    const first = await technician();
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: first.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    const rows = await db.migrator.execute<{ id: string }>(
      sql`select id from app.survey_campaign where tenant_id = ${w.tenantA.id}`,
    );
    await activateCampaign(db.runtime, coordinator(), rows.rows[0]!.id);

    const v2 = await correctedVersion(sheet.templateId);
    const draft = await createSurveyCampaign(db.runtime, coordinator(), {
      name: "Afectaciones — versión corregida",
      surveyVersionId: v2,
      captureChannel: "EIA_FIELD_MOBILE",
      startsOn: null,
      targetOn: null,
    });

    expect(draft.status).toBe("DRAFT");
    // The operation that is running is untouched: still ACTIVE, still on v1.
    const live = await db.migrator.execute<{ id: string; status: string; version: string }>(sql`
      select c.id, c.status::text as status, v.version_label as version
        from app.survey_campaign c
        join app.survey_version v on v.id = c.survey_version_id
       where c.tenant_id = ${w.tenantA.id} and c.status = 'ACTIVE'`);
    expect(live.rows).toHaveLength(1);
    expect(live.rows[0]!.version).toBe("v1");
  });
});

describe("the relevo itself", () => {
  it("hands the parcel to a different technician once the previous campaign is closed", async () => {
    const sheet = await publishedSheet("afectaciones");
    const parcel = await synthParcel();
    const before = await technician();
    const after = await technician();

    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: before.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    const v1 = await db.migrator.execute<{ id: string }>(
      sql`select id from app.survey_campaign where tenant_id = ${w.tenantA.id}`,
    );
    const v1CampaignId = v1.rows[0]!.id;
    await activateCampaign(db.runtime, coordinator(), v1CampaignId);

    // Work actually happened under v1: a visit, so there is something to preserve.
    await startVisit(
      db.runtime,
      ctxFor("FIELD_TECHNICIAN", before.userId),
      {
        assignmentId: (
          await db.migrator.execute<{ id: string }>(
            sql`select id from app.field_assignment where tenant_id = ${w.tenantA.id}`,
          )
        ).rows[0]!.id,
        location: null,
        locationOutcome: "not_attempted" as const,
      },
      "EIA_FIELD_MOBILE",
    );
    const visitsBefore = await count("app.field_visit");
    expect(visitsBefore).toBe(1);

    // Prepare the successor, then end the operation that ran.
    const v2 = await correctedVersion(sheet.templateId);
    const successor = await createSurveyCampaign(db.runtime, coordinator(), {
      name: "Afectaciones — versión corregida",
      surveyVersionId: v2,
      captureChannel: "EIA_FIELD_MOBILE",
      startsOn: null,
      targetOn: null,
    });
    await closeCampaign(db.runtime, coordinator(), v1CampaignId);

    // **The assertion this whole change exists for.** Before migration 0082 this was refused as a
    // `unique_violation` naming a contradiction that had ended when the campaign closed.
    const handover = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: after.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    expect(handover.kind).toBe("assigned");

    await activateCampaign(db.runtime, coordinator(), successor.campaignId);

    // History is intact: the previous assignment, its visit and its campaign are all still there.
    expect(await count("app.field_visit")).toBe(1);
    expect(
      await count("app.field_assignment", sql`campaign_id = ${v1CampaignId}::uuid`),
    ).toBeGreaterThan(0);
    expect(
      await count(
        "app.survey_campaign",
        sql`id = ${v1CampaignId}::uuid and status = 'CLOSED' and closed_at is not null`,
      ),
    ).toBe(1);
  });

  it("shows the successor's own assignment on the board, not the previous version's", async () => {
    const sheet = await publishedSheet("afectaciones");
    const parcel = await synthParcel();
    const before = await technician();
    const after = await technician();

    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: before.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    const v1CampaignId = (
      await db.migrator.execute<{ id: string }>(
        sql`select id from app.survey_campaign where tenant_id = ${w.tenantA.id}`,
      )
    ).rows[0]!.id;
    await activateCampaign(db.runtime, coordinator(), v1CampaignId);

    const v2 = await correctedVersion(sheet.templateId);
    const successor = await createSurveyCampaign(db.runtime, coordinator(), {
      name: "Afectaciones — versión corregida",
      surveyVersionId: v2,
      captureChannel: "EIA_FIELD_MOBILE",
      startsOn: null,
      targetOn: null,
    });
    await closeCampaign(db.runtime, coordinator(), v1CampaignId);

    // Nobody has assigned the successor yet. The board must say so rather than show the previous
    // operation's assignment under the new version's label.
    const pending = await loadParcelWorkBoard(db.runtime, coordinator());
    const card = pending.cards.find((p) => p.parcelId === parcel);
    const ficha = card!.fichas.find((f) => f.templateId === sheet.templateId);
    expect(ficha!.surveyVersionLabel).toBe("v2");
    expect(ficha!.campaignId).toBe(successor.campaignId);
    expect(ficha!.assignmentId).toBeNull();

    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: after.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    await activateCampaign(db.runtime, coordinator(), successor.campaignId);

    const board = await loadParcelWorkBoard(db.runtime, coordinator());
    const now = board.cards
      .find((p) => p.parcelId === parcel)!
      .fichas.find((f) => f.templateId === sheet.templateId)!;
    expect(now.campaignId).toBe(successor.campaignId);
    expect(now.assignmentId).not.toBeNull();
    // And it is the successor's assignment, not the closed campaign's.
    const belongs = await count(
      "app.field_assignment",
      sql`id = ${now.assignmentId}::uuid and campaign_id = ${successor.campaignId}::uuid`,
    );
    expect(belongs).toBe(1);
  });

  it("gives the phone the corrected version", async () => {
    const sheet = await publishedSheet("afectaciones");
    const parcel = await synthParcel();
    const before = await technician();
    const after = await technician();

    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: before.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    const v1CampaignId = (
      await db.migrator.execute<{ id: string }>(
        sql`select id from app.survey_campaign where tenant_id = ${w.tenantA.id}`,
      )
    ).rows[0]!.id;
    await activateCampaign(db.runtime, coordinator(), v1CampaignId);

    const v2 = await correctedVersion(sheet.templateId);
    const successor = await createSurveyCampaign(db.runtime, coordinator(), {
      name: "Afectaciones — versión corregida",
      surveyVersionId: v2,
      captureChannel: "EIA_FIELD_MOBILE",
      startsOn: null,
      targetOn: null,
    });
    await closeCampaign(db.runtime, coordinator(), v1CampaignId);
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: after.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    await activateCampaign(db.runtime, coordinator(), successor.campaignId);

    const response = await buildWorkPack(db.runtime, ctxFor("FIELD_TECHNICIAN", after.userId), {
      sessionExpiresAt: new Date(Date.now() + 24 * 3600 * 1000),
      technician: { email: "tecnico@example.invalid", name: null },
      supports: { multiInstrument: true },
    });
    expect(response.kind).toBe("pack");
    if (response.kind !== "pack") return;
    const works = response.pack.surveyWorks ?? [];
    expect(works).toHaveLength(1);
    expect(works[0]!.campaign.surveyVersion.id).toBe(v2);
    // The corrected wording is what the device will show.
    expect(JSON.stringify(works[0]!)).toContain("cerramiento perimetral");
  });
});

describe("superseding is about one instrument", () => {
  it("leaves the other sheets' campaigns running", async () => {
    const a = await publishedSheet("afectaciones");
    await publishedSheet("precio_comercial");
    await publishedSheet("servicios_ecosistemicos");
    const parcel = await synthParcel();
    const tech = await technician();
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    const campaigns = await db.migrator.execute<{ id: string; template_id: string }>(sql`
      select c.id, v.template_id
        from app.survey_campaign c
        join app.survey_version v on v.id = c.survey_version_id
       where c.tenant_id = ${w.tenantA.id}`);
    expect(campaigns.rows).toHaveLength(3);
    for (const row of campaigns.rows) await activateCampaign(db.runtime, coordinator(), row.id);

    const mine = campaigns.rows.find((r) => r.template_id === a.templateId)!;
    const v2 = await correctedVersion(a.templateId);
    const successor = await createSurveyCampaign(db.runtime, coordinator(), {
      name: "Afectaciones — versión corregida",
      surveyVersionId: v2,
      captureChannel: "EIA_FIELD_MOBILE",
      startsOn: null,
      targetOn: null,
    });

    const result = await db.runtime.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${w.tenantA.id}, true)`);
      await tx.execute(sql`select set_config('app.project_id', ${w.projectX.id}, true)`);
      await tx.execute(sql`select set_config('app.user_id', ${w.ownerA.id}, true)`);
      await tx.execute(sql`select set_config('app.surface', 'internal', true)`);
      return supersedeOtherCampaigns(tx, {
        tenantId: w.tenantA.id,
        projectId: w.projectX.id,
        currentCampaignId: successor.campaignId,
        supersededName: "Afectaciones — operación anterior",
        closedAt: new Date(),
      });
    });

    // Exactly one campaign closed: the one on the same sheet.
    expect(result.closed.map((c) => c.id)).toEqual([mine.id]);
    const stillActive = await count("app.survey_campaign", sql`status = 'ACTIVE'`);
    expect(stillActive).toBe(2);
  });
});

describe("the three sheets of the corrected operation", () => {
  it("sends one and leaves the other two pending, and a sheet already answered keeps its version", async () => {
    const a = await publishedSheet("afectaciones");
    await publishedSheet("precio_comercial");
    await publishedSheet("servicios_ecosistemicos");
    const parcel = await synthParcel();
    const tech = await technician();

    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    const campaigns = await db.migrator.execute<{ id: string; template_id: string }>(sql`
      select c.id, v.template_id
        from app.survey_campaign c
        join app.survey_version v on v.id = c.survey_version_id
       where c.tenant_id = ${w.tenantA.id}`);
    for (const row of campaigns.rows) await activateCampaign(db.runtime, coordinator(), row.id);

    /* One sheet is answered and sent under v1, so there is a response the relevo must not touch. */
    const mine = campaigns.rows.find((r) => r.template_id === a.templateId)!;
    const assignment = (
      await db.migrator.execute<{ id: string }>(
        sql`select id from app.field_assignment
             where tenant_id = ${w.tenantA.id} and campaign_id = ${mine.id}`,
      )
    ).rows[0]!.id;
    const tctx = ctxFor("FIELD_TECHNICIAN", tech.userId);
    const visit = await startVisit(
      db.runtime,
      tctx,
      { assignmentId: assignment, location: null, locationOutcome: "not_attempted" },
      "EIA_FIELD_MOBILE",
    );
    const draft = await saveSurveyDraft(
      db.runtime,
      tctx,
      {
        assignmentId: assignment,
        visitId: visit.visitId,
        answers: { fence_present: { kind: "boolean" as const, value: true } },
      },
      "EIA_FIELD_MOBILE",
    );
    await submitSurveyInstance(
      db.runtime,
      tctx,
      {
        assignmentId: assignment,
        visitId: visit.visitId,
        answers: { fence_present: { kind: "boolean" as const, value: true } },
      },
      "EIA_FIELD_MOBILE",
    );

    /* Three sheets on the card, and exactly one of them sent. */
    const board = await loadParcelWorkBoard(db.runtime, coordinator());
    const card = board.cards.find((p) => p.parcelId === parcel)!;
    expect(card.fichas).toHaveLength(3);
    expect(card.fichas.filter((f) => f.state === "SUBMITTED")).toHaveLength(1);
    expect(card.fichas.filter((f) => f.state !== "SUBMITTED")).toHaveLength(2);

    /* Now the relevo of that one sheet. The response keeps the version it was asked with. */
    const v2 = await correctedVersion(a.templateId);
    const successor = await createSurveyCampaign(db.runtime, coordinator(), {
      name: "Afectaciones — versión corregida",
      surveyVersionId: v2,
      captureChannel: "EIA_FIELD_MOBILE",
      startsOn: null,
      targetOn: null,
    });
    await closeCampaign(db.runtime, coordinator(), mine.id);
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    await activateCampaign(db.runtime, coordinator(), successor.campaignId);

    const kept = await count(
      "app.survey_instance",
      sql`id = ${draft.instanceId}::uuid and survey_version_id = ${a.versionId}::uuid
          and status = 'SUBMITTED'`,
    );
    expect(kept).toBe(1);
    expect(errorText(new Error("ok"))).toBeTypeOf("string");
  });
});
