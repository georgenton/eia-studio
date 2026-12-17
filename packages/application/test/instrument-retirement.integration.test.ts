import {
  CAPABILITY_KEYS,
  InstrumentRetirementRefused,
  PROJECT_ROLE_PERMISSIONS,
  type CapabilitySet,
  type ProjectRole,
  type RequestContext,
} from "@eia/domain";
import { getTestDatabase, resetDatabase, seedTwoTenantWorld } from "@eia/testing";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

import {
  createSurveyDraft,
  createSurveyTemplate,
  loadSurveyAuthoring,
  publishSurveyVersion,
  saveSurveyDefinition,
} from "../src/field/authoring";
import { createSurveyCampaign, listPublishableSurveyVersions } from "../src/field/create-campaign";
import { assignParcelToTechnician, loadParcelWorkBoard } from "../src/field/parcel-work";
import { loadQuestionnaireExport } from "../src/field/questionnaire-export";
import { restoreInstrument, retireInstrument } from "../src/field/retire-instrument";
import { activateCampaign, createLooseCapture } from "../src/field/use-cases";
import { buildWorkPack } from "../src/field/work-v4";
import { loadProjectIntake } from "../src/projects/intake";

/**
 * **Taking a delivered instrument out of the operation.**
 *
 * Visión Ambiental delivered four sheets and then said the operation uses three. The audit of
 * 17 December 2026 found that the only lever available — closing the campaign — took the fourth
 * out of some routes and left it in others, so this file asserts the whole recorrido rather than
 * the one surface that was looked at first:
 *
 *  1. *Preparar proyecto* still lists it, marked, because that is where somebody learns a
 *     delivered sheet is no longer asked.
 *  2. Assigning a parcel creates a ficha per operational instrument and **does not reopen** the
 *     retired one's campaign.
 *  3. The campaign opener stops offering **every** published version of it, not just the last.
 *  4. The Field Pack's loose-survey selector stops carrying it.
 *  5. A direct request that tries to open a loose capture against it is refused.
 *  6. The questionnaire export of the current operation stops carrying it.
 *  7. Retiring it does not block the joint assignment for want of a published version.
 *  8. Restoring puts it back on offer and reopens no campaign.
 *
 * Everything is synthetic: parcels with codes, one-question forms about a fence, invented
 * identities, `DEMO_SIMULATION` throughout.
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

async function secondVersion(templateId: string): Promise<string> {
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

function technicianCtx(userId: string): RequestContext {
  return ctxFor("FIELD_TECHNICIAN", userId);
}

/** The world every test starts from: three sheets kept, one retired, one parcel assigned. */
async function threeAndOne() {
  const kept = [
    await publishedSheet("areas_afectadas"),
    await publishedSheet("socioeconomica"),
    await publishedSheet("servicios_ecosistemicos"),
  ];
  const dropped = await publishedSheet("precio_comercial");
  return { kept, dropped };
}

beforeEach(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  parcelSeq = 0;
  techSeq = 0;
});

describe("retiring an instrument from the operation", () => {
  it("closes the campaigns it still had open, and says which", async () => {
    const { dropped } = await threeAndOne();
    const parcel = await synthParcel();
    const tech = await technician();
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    const campaigns = await db.migrator.execute<{ id: string }>(sql`
      select c.id from app.survey_campaign c
        join app.survey_version v on v.id = c.survey_version_id
       where c.tenant_id = ${w.tenantA.id} and v.template_id = ${dropped.templateId}`);
    await activateCampaign(db.runtime, coordinator(), campaigns.rows[0]!.id);

    const retirement = await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "La consultoría confirmó que el operativo usa tres fichas.",
    });

    expect(retirement.closedCampaigns).toHaveLength(1);
    const open = await db.migrator.execute<{ n: number }>(sql`
      select count(*)::int as n from app.survey_campaign c
        join app.survey_version v on v.id = c.survey_version_id
       where c.tenant_id = ${w.tenantA.id} and v.template_id = ${dropped.templateId}
         and c.status <> 'CLOSED'`);
    expect(open.rows[0]!.n).toBe(0);
  });

  it("refuses a reason that is not one, and refuses retiring twice", async () => {
    const { dropped } = await threeAndOne();
    await expect(
      retireInstrument(db.runtime, coordinator(), { templateId: dropped.templateId, reason: "ok" }),
    ).rejects.toBeInstanceOf(InstrumentRetirementRefused);

    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "Queda fuera del operativo por decisión de la consultoría.",
    });
    await expect(
      retireInstrument(db.runtime, coordinator(), {
        templateId: dropped.templateId,
        reason: "Queda fuera del operativo por decisión de la consultoría.",
      }),
    ).rejects.toBeInstanceOf(InstrumentRetirementRefused);
  });

  it("is not something a Gestor de información may decide", async () => {
    const { dropped } = await threeAndOne();
    await expect(
      retireInstrument(db.runtime, ctxFor("PROJECT_DATA_MANAGER"), {
        templateId: dropped.templateId,
        reason: "Queda fuera del operativo por decisión de la consultoría.",
      }),
    ).rejects.toThrow();
  });
});

describe("the eight routes a retired instrument must disappear from", () => {
  it("assigns exactly the operational instruments, and never reopens the retired campaign", async () => {
    const { dropped } = await threeAndOne();
    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "El operativo definitivo usa tres fichas.",
    });

    const parcel = await synthParcel();
    const tech = await technician();
    const granted = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });

    // Three fichas, and the retired one is not among them: the whole point of §2 of the order.
    expect(granted.kind).toBe("assigned");
    if (granted.kind !== "assigned") throw new Error("unreachable");
    expect(granted.accesses).toHaveLength(3);
    expect(granted.accesses.map((g) => g.templateKey).sort()).toEqual([
      "areas_afectadas",
      "servicios_ecosistemicos",
      "socioeconomica",
    ]);

    const reopened = await db.migrator.execute<{ n: number }>(sql`
      select count(*)::int as n from app.survey_campaign c
        join app.survey_version v on v.id = c.survey_version_id
       where c.tenant_id = ${w.tenantA.id} and v.template_id = ${dropped.templateId}`);
    expect(reopened.rows[0]!.n).toBe(0);

    // And the board the coordinator reads offers three plans, not four.
    const board = await loadParcelWorkBoard(db.runtime, coordinator());
    expect(board.instruments).toHaveLength(3);
  });

  it("stops offering every published version of it to the campaign opener, not just the last", async () => {
    const { dropped } = await threeAndOne();
    const v2 = await secondVersion(dropped.templateId);

    const before = await listPublishableSurveyVersions(db.runtime, coordinator());
    expect(before.map((v) => v.id)).toContain(v2);
    expect(before.map((v) => v.id)).toContain(dropped.versionId);

    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "El operativo definitivo usa tres fichas.",
    });

    const after = await listPublishableSurveyVersions(db.runtime, coordinator());
    expect(after.map((v) => v.id)).not.toContain(v2);
    expect(after.map((v) => v.id)).not.toContain(dropped.versionId);
    // The three that stay are still offerable: retiring one does not disarm the project.
    expect(after).toHaveLength(3);
  });

  it("stops carrying it in the Field Pack's loose-survey selector", async () => {
    const { dropped } = await threeAndOne();
    const parcel = await synthParcel();
    const tech = await technician();
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "El operativo definitivo usa tres fichas.",
    });

    const pack = await buildWorkPack(db.runtime, technicianCtx(tech.userId), {
      technician: { email: "tecnico@example.invalid", name: "Técnico sintético" },
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
      supports: { looseCapture: true, questionRules: true },
    });
    if (pack.kind === "no_work") throw new Error("the technician has work");
    const loose = pack.pack.looseWork?.surveys ?? [];
    expect(loose.map((s) => s.instrumentName)).not.toContain("Ficha precio_comercial");
    expect(loose).toHaveLength(3);
  });

  /*
   * Found on a real phone on 17 December 2026: *Ficha de levantamiento… · v1* sat directly above
   * *· v2* in the loose selector, because every published version was offered. Correcting a
   * questionnaire leaves its predecessor published for ever (ADR-006), so that list grows by one
   * every time anybody fixes a typo, and a technician choosing between two labels that do not say
   * which is in force is choosing a denominator by guess.
   */
  it("offers one version of each instrument, the current one, and not its predecessors", async () => {
    const { kept, dropped } = await threeAndOne();
    const nuevaDeAreas = await secondVersion(kept[0]!.templateId);
    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "El operativo definitivo usa tres fichas.",
    });
    const parcel = await synthParcel();
    const tech = await technician();
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });

    const pack = await buildWorkPack(db.runtime, technicianCtx(tech.userId), {
      technician: { email: "tecnico@example.invalid", name: "Técnico sintético" },
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
      supports: { looseCapture: true, questionRules: true },
    });
    if (pack.kind === "no_work") throw new Error("the technician has work");
    const loose = pack.pack.looseWork?.surveys ?? [];

    /* Four published versions across four instruments, one of them retired: three offered. */
    expect(loose).toHaveLength(3);
    const areas = loose.filter((s) => s.instrumentName === "Ficha areas_afectadas");
    expect(areas).toHaveLength(1);
    expect(areas[0]!.surveyVersion.id).toBe(nuevaDeAreas);
    expect(areas[0]!.surveyVersion.versionLabel).toBe("v2");
  });

  it("refuses a direct request that tries to open a loose capture against it", async () => {
    const { dropped } = await threeAndOne();
    const tech = await technician();
    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "El operativo definitivo usa tres fichas.",
    });

    // A phone holding yesterday's pack still has the version id. «It is not on the menu» is not
    // a control, so the server says no — and says *why*. The version it names is published, so
    // answering "a loose capture answers a published questionnaire" would send the reader looking
    // for a publication problem that does not exist.
    await expect(
      createLooseCapture(db.runtime, technicianCtx(tech.userId), {
        captureId: randomUUID(),
        surveyVersionId: dropped.versionId,
        declaredRegime: "DEMO_SIMULATION" as const,
        context: {},
      }),
    ).rejects.toThrow(/retired from the operation/);
  });

  it("stops carrying it in the questionnaire export of the current operation", async () => {
    const { dropped } = await threeAndOne();
    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "El operativo definitivo usa tres fichas.",
    });
    const exported = await loadQuestionnaireExport(db.runtime, coordinator());
    expect(exported.questionnaires.map((q) => q.templateKey)).not.toContain("precio_comercial");
    expect(exported.questionnaires).toHaveLength(3);
  });

  it("still lists it in Preparar proyecto, marked, because that is where it is readable", async () => {
    const { dropped } = await threeAndOne();
    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "El operativo definitivo usa tres fichas.",
    });
    const intake = await loadProjectIntake(db.runtime, coordinator());
    const row = intake.surveys.find((s) => s.templateName === "Ficha precio_comercial");
    expect(row).toBeDefined();
    expect(row!.retired).toBe(true);
    expect(intake.surveys.filter((s) => !s.retired)).toHaveLength(3);
  });

  /*
   * The authoring table of *Preparar proyecto · Formularios* is a different read model from the
   * readiness report above, and on 17 December 2026 it was the one route that still showed the
   * retired instrument as an ordinary published questionnaire, offering to copy it into a new
   * draft. Listed and marked is the requirement; unmarked is a defect.
   */
  it("marks it in the authoring table too, which is a different read model", async () => {
    const { dropped } = await threeAndOne();
    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "El operativo definitivo usa tres fichas.",
    });
    const view = await loadSurveyAuthoring(db.runtime, coordinator());
    const row = view.templates.find((template) => template.id === dropped.templateId);
    expect(row).toBeDefined();
    expect(row!.retiredAt).toBeInstanceOf(Date);
    expect(view.templates.filter((template) => template.retiredAt === null)).toHaveLength(3);
  });

  it("refuses a new draft of it, because hiding the button is not the control", async () => {
    const { dropped } = await threeAndOne();
    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "El operativo definitivo usa tres fichas.",
    });
    await expect(
      createSurveyDraft(db.runtime, coordinator(), {
        templateId: dropped.templateId,
        copyFromVersionId: dropped.versionId,
      }),
    ).rejects.toThrow(/retired from the operation/);
  });

  it("refuses to write or publish a draft it already had", async () => {
    const { dropped } = await threeAndOne();
    const draft = await createSurveyDraft(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      copyFromVersionId: dropped.versionId,
    });
    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "El operativo definitivo usa tres fichas.",
    });
    await expect(
      publishSurveyVersion(db.runtime, coordinator(), { versionId: draft.versionId }),
    ).rejects.toThrow(/retired from the operation/);
  });
});

describe("putting it back", () => {
  it("offers it again and reopens no campaign", async () => {
    const { dropped } = await threeAndOne();
    const parcel = await synthParcel();
    const tech = await technician();
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "El operativo definitivo usa tres fichas.",
    });
    await restoreInstrument(db.runtime, coordinator(), { templateId: dropped.templateId });

    const after = await listPublishableSurveyVersions(db.runtime, coordinator());
    expect(after.map((v) => v.id)).toContain(dropped.versionId);

    const open = await db.migrator.execute<{ n: number }>(sql`
      select count(*)::int as n from app.survey_campaign c
        join app.survey_version v on v.id = c.survey_version_id
       where c.tenant_id = ${w.tenantA.id} and v.template_id = ${dropped.templateId}
         and c.status <> 'CLOSED'`);
    expect(open.rows[0]!.n).toBe(0);
  });

  it("refuses to restore something that was never retired", async () => {
    const { dropped } = await threeAndOne();
    await expect(
      restoreInstrument(db.runtime, coordinator(), { templateId: dropped.templateId }),
    ).rejects.toBeInstanceOf(InstrumentRetirementRefused);
  });
});

describe("the database holds the invariant on its own", () => {
  it("refuses a campaign opened on a retired instrument even by a direct insert", async () => {
    const { dropped } = await threeAndOne();
    await retireInstrument(db.runtime, coordinator(), {
      templateId: dropped.templateId,
      reason: "El operativo definitivo usa tres fichas.",
    });
    await expect(
      createSurveyCampaign(db.runtime, coordinator(), {
        name: "Campaña que no debería existir",
        surveyVersionId: dropped.versionId,
        captureChannel: "EIA_FIELD_MOBILE" as const,
        startsOn: null,
        targetOn: null,
      }),
    ).rejects.toThrow();
  });

  it("refuses a retirement that would leave a campaign open", async () => {
    const { dropped } = await threeAndOne();
    const parcel = await synthParcel();
    const tech = await technician();
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcel],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    // The trigger, reached directly: the use-case closes them first, so this is the only way to
    // observe that the invariant does not depend on the use-case remembering.
    await expect(
      db.migrator.execute(sql`
        update app.survey_template
           set retired_at = now(), retired_by_user_id = ${w.ownerA.id},
               retired_reason = 'una retirada que dejaría campaña abierta'
         where tenant_id = ${w.tenantA.id} and id = ${dropped.templateId}`),
    ).rejects.toThrow();
  });
});
