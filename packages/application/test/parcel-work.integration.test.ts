import {
  CAPABILITY_KEYS,
  PROJECT_ROLE_PERMISSIONS,
  type CapabilitySet,
  type ProjectRole,
  type RequestContext,
} from "@eia/domain";
import {
  asContext,
  errorText,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
} from "@eia/testing";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

import {
  createSurveyDraft,
  createSurveyTemplate,
  publishSurveyVersion,
  saveSurveyDefinition,
  type SaveSurveyDefinitionInput,
} from "../src/field/authoring";
import { assignParcel, reassignAssignment } from "../src/field/assignments";
import {
  assignParcelToTechnician,
  loadParcelAssignmentPlan,
  loadParcelWorkBoard,
  reassignParcelResponsible,
  releaseParcelResponsible,
} from "../src/field/parcel-work";
import { withFieldContext } from "../src/field/context";
import {
  activateCampaign,
  saveSurveyDraft,
  startVisit,
  submitSurveyInstance,
} from "../src/field/use-cases";
import { buildWorkPack } from "../src/field/work-v4";

/**
 * «La medida de éxito es que yo abra el predio 1, lo asigne una vez a una sola persona y esa
 * persona encuentre una tarjeta Predio 1 con las tres encuestas.»
 *
 * Everything here is synthetic and holds no personal data: square-less parcels with codes, a
 * three-question form about a fence, and invented identities.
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

/**
 * What a phone asks for. `multiInstrument` is what makes `surveyWorks` present at all: an older
 * build reads `surveyWork`, the first instrument only (migración 0065).
 */
const PACK_OPTIONS = {
  sessionExpiresAt: new Date(Date.now() + 24 * 3600 * 1000),
  technician: { email: "tecnico@example.invalid", name: null },
  supports: { multiInstrument: true },
};

/** The parcels a technician's pack actually offers, sheet by sheet. */
async function packedParcels(userId: string): Promise<{ works: number; parcelIds: string[] }> {
  const response = await buildWorkPack(
    db.runtime,
    ctxFor("FIELD_TECHNICIAN", userId),
    PACK_OPTIONS,
  );
  if (response.kind !== "pack") throw new Error(`expected a pack, got ${response.kind}`);
  const works = response.pack.surveyWorks ?? [];
  return {
    works: works.length,
    parcelIds: works.flatMap((work) => work.assignments.map((a) => a.parcel.parcelId)),
  };
}

/** A questionnaire about a boundary, not about a household. */
const DEFINITION = {
  questions: [
    {
      code: "fence_present",
      ordinal: 0,
      type: "BOOLEAN" as const,
      prompt: "¿El predio tiene cerramiento?",
      helpText: null,
      required: false,
      sensitivity: "NON_PERSONAL" as const,
      section: null,
      options: [],
      translations: {},
    },
  ],
};

/**
 * Lo mismo, con una pregunta **personal**: la condición que cierra la puerta de captura.
 *
 * Sin ella, una prueba sobre la activación se cumple sola — un cuestionario cuyas preguntas son
 * todas `NON_PERSONAL` se activa bajo cualquier régimen (ADR-055), de modo que «se activó» no
 * diría nada sobre la guarda.
 */
const PERSONAL_DEFINITION = {
  questions: [
    {
      code: "respondent_name",
      ordinal: 0,
      type: "SHORT_TEXT" as const,
      prompt: "Nombre del informante",
      helpText: null,
      required: false,
      sensitivity: "PERSONAL" as const,
      section: null,
      options: [],
      translations: {},
    },
  ],
};

/** Template → draft → definition → published version, through the real use-cases. */
async function publishedSheet(
  key: string,
  definition: SaveSurveyDefinitionInput["definition"] = DEFINITION,
): Promise<{ templateId: string; versionId: string }> {
  const ctx = coordinator();
  const created = await createSurveyTemplate(db.runtime, ctx, {
    key,
    name: `Ficha ${key}`,
    description: null,
  });
  await saveSurveyDefinition(db.runtime, ctx, {
    versionId: created.versionId,
    definition,
  });
  await publishSurveyVersion(db.runtime, ctx, { versionId: created.versionId });
  return { templateId: created.templateId, versionId: created.versionId };
}

/** A sheet the project asks and nobody has published: the case that must name itself. */
async function draftOnlySheet(key: string): Promise<void> {
  const ctx = coordinator();
  await createSurveyTemplate(db.runtime, ctx, { key, name: `Ficha ${key}`, description: null });
}

/** The three sheets the pilot corridor delivers. Keys are the project's, never the product's. */
async function threeSheets(): Promise<void> {
  await publishedSheet("afectaciones");
  await publishedSheet("precio_comercial");
  await publishedSheet("servicios_ecosistemicos");
}

const PARCEL_PROVENANCE = "11111111-1111-4111-8111-111111111111";
let parcelSeq = 0;

async function synthParcels(count: number): Promise<string[]> {
  await db.migrator.execute(sql`
    insert into app.provenance_record (id, tenant_id, project_id, regime, origin, transformations,
      granularity, title, note, validation_state)
    values (${PARCEL_PROVENANCE}, ${w.tenantA.id}, ${w.projectX.id},
      'LIVE_OPERATIONAL','IMPORTED_DATASET', ARRAY['ORIGINAL']::app.provenance_transformation[],
      'INDIVIDUAL','predios sintéticos','sin datos de personas','PENDING')
    on conflict do nothing`);
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = randomUUID();
    await db.migrator.execute(sql`
      insert into app.parcel (id, tenant_id, project_id, parcel_code, side, status, chainage_m,
                              chainage_method, provenance_id)
      values (${id}, ${w.tenantA.id}, ${w.projectX.id}, ${`P-${++parcelSeq}`}, 'right', 'estimated',
              ${100 * parcelSeq}, 'declared', ${PARCEL_PROVENANCE})`);
    ids.push(id);
  }
  return ids;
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

describe("one parcel, one person, three sheets", () => {
  it("assigns a parcel once and produces exactly three assignments, one per sheet", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();

    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });

    expect(outcome.kind).toBe("assigned");
    if (outcome.kind !== "assigned") return;
    expect(outcome.created).toBe(3);
    expect(outcome.reused).toBe(0);
    expect(outcome.accesses).toHaveLength(3);
    // One per family, and each naming the published version by id — never a draft, never two.
    expect(new Set(outcome.accesses.map((a) => a.templateKey)).size).toBe(3);
    expect(new Set(outcome.accesses.map((a) => a.campaignId)).size).toBe(3);
    for (const access of outcome.accesses) {
      expect(access.surveyVersionId).toMatch(/^[0-9a-f-]{36}$/);
    }

    const published = await db.migrator.execute<{ n: number }>(sql`
      select count(*)::int as n
        from app.field_assignment fa
        join app.survey_campaign c on c.tenant_id = fa.tenant_id and c.id = fa.campaign_id
        join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
       where fa.tenant_id = ${w.tenantA.id} and v.status = 'PUBLISHED'`);
    expect(published.rows[0]?.n).toBe(3);

    // Assigning creates nothing else. A ficha nobody has opened is not an interview.
    expect(await count("app.survey_instance")).toBe(0);
    expect(await count("app.field_visit")).toBe(0);
    expect(await count("app.field_media")).toBe(0);
  });

  it("starts a project that has no campaign at all, and the phone sees three sheets", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();
    expect(await count("app.survey_campaign")).toBe(0);

    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    expect(outcome.kind).toBe("assigned");
    if (outcome.kind !== "assigned") return;

    /*
     * The deadlock: no campaign, so no assignment; and `assertCampaignActivatable` refuses a
     * campaign with no assignment, so no campaign. One transaction dissolves it without a
     * placeholder — the count is read after the assignment is written.
     */
    expect(outcome.openedCampaignIds).toHaveLength(3);
    expect(outcome.activatedCampaignIds).toHaveLength(3);
    expect(outcome.awaitingActivationCampaignIds).toHaveLength(0);
    expect(await count("app.survey_campaign", sql`status = 'ACTIVE'`)).toBe(3);

    // What the device pulls. Three sheets at once, never one then two.
    const packed = await packedParcels(tech.userId);
    expect(packed.works).toBe(3);
    expect(packed.parcelIds).toHaveLength(3);
    expect(new Set(packed.parcelIds)).toEqual(new Set([parcelId]));
  });

  it("keeps each technician to their own work, and creates no interviews", async () => {
    await threeSheets();
    const parcels = await synthParcels(3);
    const a = await technician();
    const b = await technician();

    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcels[0]!, parcels[1]!],
      assigneeMembershipId: a.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    const second = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcels[2]!],
      assigneeMembershipId: b.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    expect(second.kind).toBe("assigned");

    const seenBy = async (userId: string): Promise<number> =>
      asContext(db.runtime, ctxFor("FIELD_TECHNICIAN", userId), async (tx) => {
        const rows = await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from app.field_assignment`,
        );
        return rows.rows[0]?.n ?? 0;
      });
    // Two cards, six accesses — and B's three are invisible to A, by row-level security.
    expect(await seenBy(a.userId)).toBe(6);
    expect(await seenBy(b.userId)).toBe(3);

    const aPacked = await packedParcels(a.userId);
    expect(new Set(aPacked.parcelIds)).toEqual(new Set([parcels[0], parcels[1]]));

    expect(await count("app.survey_instance")).toBe(0);
    expect(await count("app.field_visit")).toBe(0);
    expect(await count("app.field_media")).toBe(0);
  });

  it("leaves zero assignments when the third write fails", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();

    /*
     * The failure is injected in the database rather than through a seam in the use-case: a test
     * hook on the write path would be production code that exists only to be broken. The third
     * assignment is whichever one is inserted third; refusing *any* third insert of this
     * transaction is exactly the condition under test.
     */
    await db.migrator.execute(sql`
      create or replace function app.test_fail_third_assignment() returns trigger
      language plpgsql as $$
      declare n int;
      begin
        select count(*) into n from app.field_assignment where tenant_id = NEW.tenant_id;
        if n >= 2 then
          raise exception 'synthetic failure on the third assignment';
        end if;
        return NEW;
      end $$`);
    await db.migrator.execute(sql`
      create trigger test_fail_third_assignment before insert on app.field_assignment
      for each row execute function app.test_fail_third_assignment()`);

    try {
      await expect(
        assignParcelToTechnician(db.runtime, coordinator(), {
          parcelIds: [parcelId!],
          assigneeMembershipId: tech.membershipId,
          note: null,
          declaredRegime: "DEMO_SIMULATION" as const,
        }),
      ).rejects.toThrow();
      // Not two. One transaction, so the campaigns it opened are gone as well.
      expect(await count("app.field_assignment")).toBe(0);
      expect(await count("app.survey_campaign")).toBe(0);
    } finally {
      await db.migrator.execute(
        sql`drop trigger test_fail_third_assignment on app.field_assignment`,
      );
      await db.migrator.execute(sql`drop function app.test_fail_third_assignment()`);
    }
  });

  it("answers a double submission with one set, not two", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();
    const input = {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    };

    const first = await assignParcelToTechnician(db.runtime, coordinator(), input);
    const second = await assignParcelToTechnician(db.runtime, coordinator(), input);
    expect(first.kind).toBe("assigned");
    expect(second.kind).toBe("assigned");
    if (second.kind !== "assigned") return;
    expect(second.created).toBe(0);
    expect(second.reused).toBe(3);
    expect(await count("app.field_assignment")).toBe(3);

    // And two coordinators pressing at the same moment: the project lock serialises them.
    const [x, y] = await Promise.all([
      assignParcelToTechnician(db.runtime, coordinator(), input),
      assignParcelToTechnician(db.runtime, coordinator(), input),
    ]);
    expect(x.kind).toBe("assigned");
    expect(y.kind).toBe("assigned");
    expect(await count("app.field_assignment")).toBe(3);
    expect(await count("app.survey_campaign")).toBe(3);
  });

  it("refuses a parcel that is somebody else's, rather than reassigning it", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    const a = await technician();
    const b = await technician();

    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: a.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: b.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });

    expect(outcome.kind).toBe("parcels-held");
    if (outcome.kind !== "parcels-held") return;
    expect(outcome.held).toHaveLength(1);
    expect(outcome.held[0]?.reason).toBe("OTHER_RESPONSIBLE");
    expect(outcome.held[0]?.parcelCode).toBe("P-1");
    expect(outcome.held[0]?.assigneeName).toBe("Técnico sintético 1");

    // Nothing moved: A still holds all three, and no fourth row was written.
    const mine = await db.migrator.execute<{ n: number }>(sql`
      select count(*)::int as n from app.field_assignment
       where tenant_id = ${w.tenantA.id} and assignee_membership_id = ${a.membershipId}`);
    expect(mine.rows[0]?.n).toBe(3);
    expect(await count("app.field_assignment")).toBe(3);
  });

  it("refuses a parcel that already carries captured work", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    const a = await technician();
    const b = await technician();

    const first = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: a.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    expect(first.kind).toBe("assigned");
    if (first.kind !== "assigned") return;

    // A visit against one of the three: work exists, so the parcel stops being movable.
    await db.migrator.execute(sql`
      insert into app.provenance_record (id, tenant_id, project_id, regime, origin, transformations,
        granularity, title, note, validation_state)
      values ('22222222-2222-4222-8222-222222222222', ${w.tenantA.id}, ${w.projectX.id},
        'LIVE_OPERATIONAL','FIELD_CAPTURE', ARRAY['ORIGINAL']::app.provenance_transformation[],
        'INDIVIDUAL','visita sintética','sin datos de personas','PENDING')`);
    await db.migrator.execute(sql`
      insert into app.field_visit (id, tenant_id, project_id, assignment_id, technician_user_id,
                                   status, provenance_id)
      values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id},
              ${first.accesses[0]!.assignmentId}, ${a.userId}, 'IN_PROGRESS',
              '22222222-2222-4222-8222-222222222222')`);

    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: b.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    expect(outcome.kind).toBe("parcels-held");
    if (outcome.kind !== "parcels-held") return;
    expect(outcome.held[0]?.reason).toBe("WORK_CAPTURED");
    expect(await count("app.field_assignment")).toBe(3);
  });

  it("names the sheet that has no published version, and writes nothing", async () => {
    await publishedSheet("afectaciones");
    await publishedSheet("precio_comercial");
    await draftOnlySheet("servicios_ecosistemicos");
    const [parcelId] = await synthParcels(1);
    const tech = await technician();

    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });

    expect(outcome.kind).toBe("instruments-not-ready");
    if (outcome.kind !== "instruments-not-ready") return;
    expect(outcome.blocked).toHaveLength(1);
    expect(outcome.blocked[0]?.templateKey).toBe("servicios_ecosistemicos");
    expect(outcome.blocked[0]?.reason).toBe("NO_PUBLISHED_VERSION");
    // Not «two of the three»: nothing at all, because a partial hand-out is unreadable.
    expect(await count("app.field_assignment")).toBe(0);
    expect(await count("app.survey_campaign")).toBe(0);
  });

  it("names the sheet whose published version is ambiguous, and writes nothing", async () => {
    await threeSheets();
    // A corrected questionnaire is the next version (ADR-037); both stay published.
    const ctx = coordinator();
    const rows = await asContext(
      db.runtime,
      ctx,
      async (tx) =>
        (
          await tx.execute<{ id: string }>(
            sql`select id from app.survey_template
               where tenant_id = ${ctx.tenantId} and key = 'afectaciones' limit 1`,
          )
        ).rows,
    );
    const next = await createSurveyDraft(db.runtime, ctx, {
      templateId: rows[0]!.id,
      copyFromVersionId: null,
    });
    await saveSurveyDefinition(db.runtime, ctx, {
      versionId: next.versionId,
      definition: DEFINITION,
    });
    await publishSurveyVersion(db.runtime, ctx, { versionId: next.versionId });

    const [parcelId] = await synthParcels(1);
    const tech = await technician();
    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });

    expect(outcome.kind).toBe("instruments-not-ready");
    if (outcome.kind !== "instruments-not-ready") return;
    expect(outcome.blocked[0]?.templateKey).toBe("afectaciones");
    expect(outcome.blocked[0]?.reason).toBe("AMBIGUOUS_PUBLISHED_VERSION");
    expect(await count("app.field_assignment")).toBe(0);
  });

  it("assigns a corridor of 170 parcels: 170 parcels, 510 accesses, zero interviews", async () => {
    await threeSheets();
    const parcels = await synthParcels(170);
    const tech = await technician();

    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: parcels,
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });

    expect(outcome.kind).toBe("assigned");
    if (outcome.kind !== "assigned") return;
    expect(outcome.created).toBe(510);
    expect(new Set(outcome.accesses.map((a) => a.parcelId)).size).toBe(170);
    expect(outcome.accesses).toHaveLength(510);
    expect(await count("app.field_assignment")).toBe(510);
    // 510 accesses, and not one empty interview, visit or photograph.
    expect(await count("app.survey_instance")).toBe(0);
    expect(await count("app.field_visit")).toBe(0);
    expect(await count("app.field_media")).toBe(0);
  }, 120_000);
});

describe("the board reads parcel first", () => {
  it("gives one card per parcel id, with every sheet and its own state", async () => {
    await threeSheets();
    const parcels = await synthParcels(2);
    const tech = await technician();
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcels[0]!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });

    const board = await loadParcelWorkBoard(db.runtime, coordinator());
    expect(board.cards).toHaveLength(2);
    expect(board.cards.map((c) => c.parcelId)).toEqual(parcels);
    expect(board.instruments).toHaveLength(3);
    for (const card of board.cards) {
      expect(card.fichas).toHaveLength(3);
      // Never a stand-in: the code is the project's own, and there is no «Predio 0».
      expect(card.parcelCode).toMatch(/^P-\d+$/);
    }
    const assigned = board.cards[0]!;
    expect(assigned.assigneeName).toBe("Técnico sintético 1");
    // Available and not started is NOT_STARTED — an available ficha is not a sync debt.
    expect(new Set(assigned.fichas.map((f) => f.state))).toEqual(new Set(["NOT_STARTED"]));
    const untouched = board.cards[1]!;
    expect(untouched.assigneeName).toBeNull();
    expect(new Set(untouched.fichas.map((f) => f.state))).toEqual(new Set(["UNASSIGNED"]));
  });

  it("tells the panel what will be enabled, before anything is written", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    await technician();

    const plan = await loadParcelAssignmentPlan(db.runtime, coordinator(), [parcelId!]);
    expect(plan.parcels).toHaveLength(1);
    expect(plan.parcels[0]?.currentAssigneeName).toBeNull();
    expect(plan.instruments).toHaveLength(3);
    expect(plan.blocked).toHaveLength(0);
    expect(plan.callerMayActivate).toBe(true);
    expect(await count("app.field_assignment")).toBe(0);
  });
});

describe("one responsible person per parcel, in the database", () => {
  it("refuses a second responsible for the same parcel, whatever the sheet", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    const a = await technician();
    const b = await technician();
    const assigned = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: a.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    expect(assigned.kind).toBe("assigned");
    if (assigned.kind !== "assigned") return;

    /*
     * Straight at the table, with the migrator role, so the refusal is the trigger's and not the
     * use-case's. A unique index cannot say this: the parcel legitimately carries three rows.
     */
    let refusal: unknown = null;
    try {
      await db.migrator.execute(sql`
        update app.field_assignment
           set assignee_membership_id = ${b.membershipId}, assignee_user_id = ${b.userId}
         where tenant_id = ${w.tenantA.id} and id = ${assigned.accesses[0]!.assignmentId}`);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).not.toBeNull();
    // The PostgreSQL message is the `cause`; Drizzle's own wrapper only repeats the statement.
    expect(errorText(refusal)).toMatch(/field_assignment_two_responsibles/);
  });
});

/* ---------------------------------------------------------------------------------------------
 * What the first click on an empty base creates
 * ------------------------------------------------------------------------------------------ */

/** The regime of every provenance record one table points at, as stored. */
async function regimesOf(table: string): Promise<string[]> {
  const rows = await db.migrator.execute<{ regime: string }>(sql`
    select distinct pr.regime::text as regime
      from ${sql.raw(table)} x
      join app.provenance_record pr on pr.tenant_id = x.tenant_id and pr.id = x.provenance_id
     where x.tenant_id = ${w.tenantA.id}`);
  return (rows.rows ?? []).map((row) => row.regime).sort();
}

describe("what this operation is, declared rather than guessed", () => {
  it("writes nothing at all when a campaign must be opened and nobody has said what it is", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();

    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: null,
    });

    expect(outcome.kind).toBe("regime-not-declared");
    if (outcome.kind !== "regime-not-declared") return;
    // It names the sheets whose campaigns it would have had to open.
    expect(outcome.sheets).toHaveLength(3);
    expect(outcome.projectRegime).toBeNull();
    // The old behaviour wrote three `LIVE_OPERATIONAL` campaigns here.
    expect(await count("app.survey_campaign")).toBe(0);
    expect(await count("app.field_assignment")).toBe(0);
    // And no campaign provenance was minted either: the refusal is before the first write.
    expect(await regimesOf("app.survey_campaign")).toEqual([]);
  });

  it("keeps a declared rehearsal coherent through campaign, assignment, visit and response", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();

    const assigned = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION",
    });
    expect(assigned.kind).toBe("assigned");
    if (assigned.kind !== "assigned") return;

    expect(await regimesOf("app.survey_campaign")).toEqual(["DEMO_SIMULATION"]);
    expect(await regimesOf("app.field_assignment")).toEqual(["DEMO_SIMULATION"]);

    /*
     * And the rest of the chain, through the use-cases a phone calls. Each reads the regime from
     * the campaign rather than from a parameter, so a demo campaign is what makes a visit, a
     * response and a photograph demo — and `assertAiProcessingAllowed` is the thing that reads
     * this at the far end (SECURITY.md §10c). The photograph needs real object storage and is
     * asserted in `field-media.integration.test.ts`.
     */
    const techCtx = ctxFor("FIELD_TECHNICIAN", tech.userId);
    const first = assigned.accesses[0]!;
    const visit = await startVisit(
      db.runtime,
      techCtx,
      { assignmentId: first.assignmentId, location: null, locationOutcome: "not_attempted" },
      "EIA_FIELD_MOBILE",
    );
    const draft = await saveSurveyDraft(
      db.runtime,
      techCtx,
      {
        assignmentId: first.assignmentId,
        visitId: visit.visitId,
        answers: { fence_present: { kind: "boolean" as const, value: true } },
      },
      "EIA_FIELD_MOBILE",
    );
    expect(draft.instanceId).not.toBe("");

    expect(await regimesOf("app.field_visit")).toEqual(["DEMO_SIMULATION"]);
    expect(await regimesOf("app.survey_instance")).toEqual(["DEMO_SIMULATION"]);
  });

  it("reads the declaration this project's campaigns already carry, and never mixes two", async () => {
    await threeSheets();
    const parcels = await synthParcels(2);
    const a = await technician();
    const b = await technician();

    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcels[0]!],
      assigneeMembershipId: a.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION",
    });
    // The second parcel declares nothing, and the project's own campaigns answer for it.
    const second = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcels[1]!],
      assigneeMembershipId: b.membershipId,
      note: null,
      declaredRegime: null,
    });
    expect(second.kind).toBe("assigned");

    expect(await regimesOf("app.survey_campaign")).toEqual(["DEMO_SIMULATION"]);
    expect(await regimesOf("app.field_assignment")).toEqual(["DEMO_SIMULATION"]);
  });

  it("refuses a declaration that contradicts the project rather than overriding it", async () => {
    await threeSheets();
    const parcels = await synthParcels(2);
    const a = await technician();

    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcels[0]!],
      assigneeMembershipId: a.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION",
    });
    const before = await count("app.field_assignment");

    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcels[1]!],
      assigneeMembershipId: a.membershipId,
      note: null,
      declaredRegime: "LIVE_OPERATIONAL",
    });
    expect(outcome.kind).toBe("regime-not-declared");
    if (outcome.kind !== "regime-not-declared") return;
    expect(outcome.projectRegime).toBe("DEMO_SIMULATION");
    expect(await count("app.field_assignment")).toBe(before);
  });

  it("says on the plan whether anybody still has to decide", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();

    const before = await loadParcelAssignmentPlan(db.runtime, coordinator(), [parcelId!]);
    expect(before.regimeDeclarationRequired).toBe(true);
    expect(before.projectRegime).toBeNull();

    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION",
    });

    const after = await loadParcelAssignmentPlan(db.runtime, coordinator(), [parcelId!]);
    // Every sheet has a campaign now, so there is nothing left to open and nothing to ask.
    expect(after.regimeDeclarationRequired).toBe(false);
    expect(after.projectRegime).toBe("DEMO_SIMULATION");
  });

  it("does not reclassify what already exists when the next campaign is a different regime", async () => {
    await publishedSheet("afectaciones");
    const parcels = await synthParcels(2);
    const a = await technician();

    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcels[0]!],
      assigneeMembershipId: a.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION",
    });
    const demoRows = await count(
      "app.field_assignment fa join app.provenance_record pr on pr.tenant_id = fa.tenant_id and pr.id = fa.provenance_id",
      sql`pr.regime = 'DEMO_SIMULATION'`,
    );
    expect(demoRows).toBe(1);

    // A refused second declaration leaves the first alone: nothing is rewritten, ever (rule 7).
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcels[1]!],
      assigneeMembershipId: a.membershipId,
      note: null,
      declaredRegime: "LIVE_OPERATIONAL",
    });
    expect(await regimesOf("app.field_assignment")).toEqual(["DEMO_SIMULATION"]);
  });
});

/* ---------------------------------------------------------------------------------------------
 * Changing who a parcel belongs to (TD-157)
 * ------------------------------------------------------------------------------------------ */

async function assignedParcel(): Promise<{
  parcelId: string;
  a: { membershipId: string; userId: string };
  b: { membershipId: string; userId: string };
  assignmentIds: string[];
}> {
  await threeSheets();
  const [parcelId] = await synthParcels(1);
  const a = await technician();
  const b = await technician();
  const assigned = await assignParcelToTechnician(db.runtime, coordinator(), {
    parcelIds: [parcelId!],
    assigneeMembershipId: a.membershipId,
    note: null,
    declaredRegime: "DEMO_SIMULATION",
  });
  if (assigned.kind !== "assigned") throw new Error(`expected assigned, got ${assigned.kind}`);
  return {
    parcelId: parcelId!,
    a,
    b,
    assignmentIds: assigned.accesses.map((access) => access.assignmentId),
  };
}

describe("a parcel changes hands as a parcel", () => {
  it("moves every live sheet in one act", async () => {
    const { parcelId, a, b } = await assignedParcel();

    const outcome = await reassignParcelResponsible(db.runtime, coordinator(), {
      parcelId,
      assigneeMembershipId: b.membershipId,
    });
    expect(outcome.kind).toBe("moved");
    if (outcome.kind !== "moved") return;
    expect(outcome.moved).toBe(3);

    // One person responsible, and the same three rows: nothing was created or cancelled.
    expect(await count("app.field_assignment")).toBe(3);
    expect(
      await count("app.field_assignment", sql`assignee_membership_id = ${b.membershipId}`),
    ).toBe(3);
    const pack = await packedParcels(b.userId);
    expect(pack.works).toBe(3);
    expect(pack.parcelIds).toEqual([parcelId, parcelId, parcelId]);
    /*
     * And it is off the previous technician's phone, which is the other half of «one person, one
     * predio»: their pack is `no_work` rather than a pack with an empty list.
     */
    const former = await buildWorkPack(
      db.runtime,
      ctxFor("FIELD_TECHNICIAN", a.userId),
      PACK_OPTIONS,
    );
    expect(former.kind).toBe("no_work");
  });

  it("refuses to move a parcel where work has been captured, and names the revisit instead", async () => {
    const { parcelId, a, b, assignmentIds } = await assignedParcel();
    const techCtx = ctxFor("FIELD_TECHNICIAN", a.userId);
    await startVisit(
      db.runtime,
      techCtx,
      { assignmentId: assignmentIds[0]!, location: null, locationOutcome: "not_attempted" },
      "EIA_FIELD_MOBILE",
    );

    const outcome = await reassignParcelResponsible(db.runtime, coordinator(), {
      parcelId,
      assigneeMembershipId: b.membershipId,
    });
    expect(outcome.kind).toBe("work-captured");
    // Not one sheet moved: all of it or none, so a parcel is never half somebody else's.
    expect(
      await count("app.field_assignment", sql`assignee_membership_id = ${a.membershipId}`),
    ).toBe(3);
  });

  it("answers rather than writing when the parcel is already this person's", async () => {
    const { parcelId, a } = await assignedParcel();
    const outcome = await reassignParcelResponsible(db.runtime, coordinator(), {
      parcelId,
      assigneeMembershipId: a.membershipId,
    });
    expect(outcome.kind).toBe("unchanged");
  });

  it("says there is nothing to move rather than inventing an assignment", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();
    const outcome = await reassignParcelResponsible(db.runtime, coordinator(), {
      parcelId: parcelId!,
      assigneeMembershipId: tech.membershipId,
    });
    expect(outcome.kind).toBe("nothing-assigned");
    expect(await count("app.field_assignment")).toBe(0);
  });

  it("serialises two coordinators moving the same parcel at the same moment", async () => {
    const { parcelId, b } = await assignedParcel();
    const c = await technician();

    const [x, y] = await Promise.all([
      reassignParcelResponsible(db.runtime, coordinator(), {
        parcelId,
        assigneeMembershipId: b.membershipId,
      }),
      reassignParcelResponsible(db.runtime, coordinator(), {
        parcelId,
        assigneeMembershipId: c.membershipId,
      }),
    ]);

    // Whoever won, the parcel has **one** responsible person across its three sheets, which is
    // the rule migration 0068 enforces at commit.
    expect([x.kind, y.kind].filter((kind) => kind === "moved").length).toBeGreaterThan(0);
    const holders = await db.migrator.execute<{ n: number }>(sql`
      select count(distinct assignee_membership_id)::int as n
        from app.field_assignment
       where tenant_id = ${w.tenantA.id} and parcel_id = ${parcelId}
         and corrects_assignment_id is null and status <> 'CANCELLED'`);
    expect(holders.rows[0]?.n).toBe(1);
    expect(await count("app.field_assignment")).toBe(3);
  });

  it("is the same permission that assigns, and a technician holds neither", async () => {
    const { parcelId, b } = await assignedParcel();
    const refusal = await reassignParcelResponsible(db.runtime, ctxFor("FIELD_TECHNICIAN"), {
      parcelId,
      assigneeMembershipId: b.membershipId,
    }).catch((error: unknown) => error);
    expect(errorText(refusal)).toMatch(/field\.assignments\.manage|permission/i);
  });
});

/* ---------------------------------------------------------------------------------------------
 * A parcel goes back to the pool (TD-169)
 * ------------------------------------------------------------------------------------------ */

describe("a parcel can be given back to the available ones", () => {
  it("releases every live sheet in one act and leaves the parcel assignable again", async () => {
    const { parcelId, a } = await assignedParcel();

    const outcome = await releaseParcelResponsible(db.runtime, coordinator(), { parcelId });
    expect(outcome.kind).toBe("released");
    if (outcome.kind !== "released") return;
    expect(outcome.released).toBe(3);

    /*
     * The rows are kept and cancelled, not deleted: what was planned, and that it was withdrawn,
     * is part of a parcel's history.
     */
    expect(await count("app.field_assignment")).toBe(3);
    expect(await count("app.field_assignment", sql`status = 'CANCELLED'`)).toBe(3);
    expect(await count("app.field_assignment", sql`status <> 'CANCELLED'`)).toBe(0);

    // The board counts it as nobody's, which is the claim the owner's delivery is measured on.
    const board = await loadParcelWorkBoard(db.runtime, coordinator());
    const card = board.cards.find((c) => c.parcelId === parcelId);
    expect(card?.assigneeMembershipId).toBeNull();

    // And it is off the technician's phone.
    const pack = await buildWorkPack(
      db.runtime,
      ctxFor("FIELD_TECHNICIAN", a.userId),
      PACK_OPTIONS,
    );
    expect(pack.kind).toBe("no_work");
  });

  it("can be assigned again from scratch afterwards, which is the point of it", async () => {
    const { parcelId, b } = await assignedParcel();
    await releaseParcelResponsible(db.runtime, coordinator(), { parcelId });

    const again = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId],
      assigneeMembershipId: b.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION",
    });
    expect(again.kind).toBe("assigned");
    if (again.kind !== "assigned") return;
    expect(again.accesses).toHaveLength(3);
    expect(
      await count(
        "app.field_assignment",
        sql`assignee_membership_id = ${b.membershipId} and status <> 'CANCELLED'`,
      ),
    ).toBe(3);
  });

  it("refuses a parcel where work has been captured, and names the revisit instead", async () => {
    const { parcelId, a, assignmentIds } = await assignedParcel();
    await startVisit(
      db.runtime,
      ctxFor("FIELD_TECHNICIAN", a.userId),
      { assignmentId: assignmentIds[0]!, location: null, locationOutcome: "not_attempted" },
      "EIA_FIELD_MOBILE",
    );

    const outcome = await releaseParcelResponsible(db.runtime, coordinator(), { parcelId });
    expect(outcome.kind).toBe("work-captured");
    // Not one sheet released: all of it or none, so a visit never loses the row that holds it.
    expect(
      await count(
        "app.field_assignment",
        sql`assignee_membership_id = ${a.membershipId} and status <> 'CANCELLED'`,
      ),
    ).toBe(3);
  });

  /**
   * And migration 0070 has no «recreate the old index» rollback, which its PR described as one.
   *
   * Once a parcel has been released and assigned again there is a `CANCELLED` row and a live row
   * **with the same** `(tenant_id, campaign_id, parcel_id)`. The predicate before 0070 excluded
   * only correction revisits, so creating that index now fails outright rather than returning the
   * schema to an earlier state: there is nothing to go back to without first deciding what to do
   * with the cancelled rows, and the options are to delete history or to leave the index as it is.
   */
  it("cannot be undone by recreating the index migration 0070 replaced", async () => {
    const { parcelId, b } = await assignedParcel();
    await releaseParcelResponsible(db.runtime, coordinator(), { parcelId });
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId],
      assigneeMembershipId: b.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION",
    });

    await expect(
      db.migrator.execute(sql`
        create unique index field_assignment_campaign_parcel_key_pre_0070
          on app.field_assignment (tenant_id, campaign_id, parcel_id)
          where corrects_assignment_id is null
      `),
      /* The driver wraps it; what it refused is the DDL above. */
    ).rejects.toThrow(/Failed query/);
  });

  it("says there is nothing to give back rather than reporting a success", async () => {
    await threeSheets();
    const [parcelId] = await synthParcels(1);
    const outcome = await releaseParcelResponsible(db.runtime, coordinator(), {
      parcelId: parcelId!,
    });
    expect(outcome.kind).toBe("nothing-assigned");
    expect(await count("app.field_assignment")).toBe(0);
  });

  it("is the permission that assigns, and a technician cannot free their own parcel", async () => {
    const { parcelId, a } = await assignedParcel();
    const refusal = await releaseParcelResponsible(
      db.runtime,
      ctxFor("FIELD_TECHNICIAN", a.userId),
      { parcelId },
    ).catch((error: unknown) => error);
    expect(errorText(refusal)).toMatch(/field\.assignments\.manage|permission/i);
    expect(await count("app.field_assignment", sql`status <> 'CANCELLED'`)).toBe(3);
  });

  /*
   * The negative control for migration 0070. It widened a unique index's predicate, so the thing
   * to prove is not only that releasing works but that the rule the index exists for still holds:
   * a parcel cannot carry **two live** ordinary assignments in one campaign. Asserted at the
   * database, past the use-cases, because that is the layer the migration changed.
   */
  it("still refuses two live assignments of one parcel in one campaign", async () => {
    const { parcelId } = await assignedParcel();
    const row = await db.migrator.execute<{ id: string; campaign_id: string }>(sql`
      select id, campaign_id from app.field_assignment
       where tenant_id = ${w.tenantA.id} and parcel_id = ${parcelId}
         and corrects_assignment_id is null and status <> 'CANCELLED' limit 1`);
    const live = row.rows[0]!;

    /*
     * The duplicate is a **copy of the live row** with a new id, rather than a hand-written insert:
     * the table's NOT NULL columns would otherwise decide the outcome before the index was reached
     * — which is exactly what the first attempt at this test proved (23502, not 23505).
     */
    const duplicate = await db.migrator
      .execute(
        sql`
        insert into app.field_assignment
        select (f).* from (
          select jsonb_populate_record(
                   null::app.field_assignment,
                   to_jsonb(fa) || jsonb_build_object('id', gen_random_uuid())
                 ) as f
            from app.field_assignment fa
           where fa.tenant_id = ${w.tenantA.id} and fa.id = ${live.id}
        ) s`,
      )
      .catch((error: unknown) => error);
    const pg = duplicate as { cause?: { code?: string; constraint?: string } };
    expect(pg.cause?.code).toBe("23505");
    expect(pg.cause?.constraint).toBe("field_assignment_campaign_parcel_key");

    // And once the parcel is released, the same copy is allowed: that is the whole change.
    await releaseParcelResponsible(db.runtime, coordinator(), { parcelId });
    await db.migrator.execute(sql`
      insert into app.field_assignment
      select (f).* from (
        select jsonb_populate_record(
                 null::app.field_assignment,
                 to_jsonb(fa) || jsonb_build_object('id', gen_random_uuid(), 'status', 'PENDING')
               ) as f
          from app.field_assignment fa
         where fa.tenant_id = ${w.tenantA.id} and fa.id = ${live.id}
      ) s`);
    expect(
      await count(
        "app.field_assignment",
        sql`parcel_id = ${parcelId} and campaign_id = ${live.campaign_id} and status <> 'CANCELLED'`,
      ),
    ).toBe(1);
  });

  it("writes one audit line per sheet, with no parcel code and no technician's name", async () => {
    const { parcelId } = await assignedParcel();
    await releaseParcelResponsible(db.runtime, coordinator(), { parcelId });

    const lines = await db.migrator.execute<{ n: number; detail: string }>(sql`
      select count(*)::int as n, min(details::text) as detail
        from audit.log
       where tenant_id = ${w.tenantA.id} and action = 'field.assignment.released'`);
    expect(lines.rows[0]?.n).toBe(3);
    const detail = lines.rows[0]?.detail ?? "";
    expect(detail).toContain(parcelId);
    expect(detail).not.toMatch(/P-\d+/);
    expect(detail).not.toContain("Técnico sintético");
  });
});

/* ---------------------------------------------------------------------------------------------
 * The narrow per-campaign acts, which are still reachable and now refuse
 * ------------------------------------------------------------------------------------------ */

describe("the narrow per-campaign acts cannot leave a parcel half assigned", () => {
  it("refuses one sheet of an unheld parcel on a project that asks three", async () => {
    const { parcelId } = await assignedParcel();
    // A second parcel, nobody's, and the campaigns already exist from the first assignment.
    const [other] = await synthParcels(1);
    const tech = await technician();
    const campaign = await db.migrator.execute<{ id: string }>(sql`
      select id from app.survey_campaign
       where tenant_id = ${w.tenantA.id} and project_id = ${w.projectX.id} limit 1`);

    const refusal = await assignParcel(db.runtime, coordinator(), {
      campaignId: campaign.rows[0]!.id,
      parcelId: other!,
      assigneeMembershipId: tech.membershipId,
      note: null,
    }).catch((error: unknown) => error);
    expect(errorText(refusal)).toMatch(/partially assigned/);
    expect(await count("app.field_assignment", sql`parcel_id = ${other!}`)).toBe(0);
    // And the parcel that *is* assigned is untouched.
    expect(await count("app.field_assignment", sql`parcel_id = ${parcelId}`)).toBe(3);
  });

  it("refuses moving one sheet of a parcel that has three, and names the parcel-wide act", async () => {
    const { b, assignmentIds } = await assignedParcel();
    const refusal = await reassignAssignment(db.runtime, coordinator(), {
      assignmentId: assignmentIds[0]!,
      assigneeMembershipId: b.membershipId,
    }).catch((error: unknown) => error);
    expect(errorText(refusal)).toMatch(/responsible person/);
    // Before this refusal existed, the same call reached migration 0068's trigger and came back
    // as a `unique_violation` — a database error where a sentence belonged (TD-157).
    expect(errorText(refusal)).not.toMatch(/field_assignment_two_responsibles/);
  });

  it("still moves a parcel whose project asks a single sheet", async () => {
    await publishedSheet("afectaciones");
    const [parcelId] = await synthParcels(1);
    const a = await technician();
    const b = await technician();
    const assigned = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: a.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION",
    });
    if (assigned.kind !== "assigned") throw new Error(assigned.kind);

    await reassignAssignment(db.runtime, coordinator(), {
      assignmentId: assigned.accesses[0]!.assignmentId,
      assigneeMembershipId: b.membershipId,
    });
    expect(
      await count("app.field_assignment", sql`assignee_membership_id = ${b.membershipId}`),
    ).toBe(1);
  });
});

/* ---------------------------------------------------------------------------------------------
 * The release and the visit, at the same time
 * ------------------------------------------------------------------------------------------ */

/**
 * Freeing a parcel and starting a visit on it are two acts about the same rows, and until
 * `startVisit` took the project lock they overlapped.
 *
 * The choreography below is the overlap itself rather than a guess at it. A transaction holds the
 * project lock, cancels the sheet and **stays open**; the technician's capture then runs with the
 * coordinator's work uncommitted. Under READ COMMITTED that capture used to read the assignment
 * *as it was before* the cancellation — `PENDING` — write a visit against it, and then wait on the
 * row lock to set `IN_PROGRESS`, so a cancelled sheet came back to life carrying a visit that the
 * release had just certified did not exist.
 *
 * Both orderings are asserted, because serializing only helps if it helps in both.
 */
describe("a release and a capture reaching the same parcel at once", () => {
  /** The coordinator's half: lock, cancel, and hold the transaction open until released. */
  function cancellingTransactionHolding(assignmentId: string): {
    readonly updated: Promise<void>;
    readonly commit: () => void;
    readonly done: Promise<void>;
  } {
    let announceUpdated = (): void => {};
    let commit = (): void => {};
    const updated = new Promise<void>((resolve) => {
      announceUpdated = resolve;
    });
    const held = new Promise<void>((resolve) => {
      commit = resolve;
    });
    const done = db.migrator.transaction(async (tx) => {
      await tx.execute(sql`select id from app.project where id = ${w.projectX.id} for update`);
      await tx.execute(sql`
        update app.field_assignment set status = 'CANCELLED'
         where tenant_id = ${w.tenantA.id} and id = ${assignmentId}
      `);
      announceUpdated();
      await held;
    });
    return { updated, commit, done };
  }

  it("never leaves a cancelled sheet carrying a visit", async () => {
    const { a, assignmentIds } = await assignedParcel();
    const assignmentId = assignmentIds[0]!;
    const cancelling = cancellingTransactionHolding(assignmentId);
    await cancelling.updated;

    const capture = startVisit(
      db.runtime,
      ctxFor("FIELD_TECHNICIAN", a.userId),
      { assignmentId, location: null, locationOutcome: "not_attempted" },
      "EIA_FIELD_MOBILE",
    ).then(
      (visit) => ({ ok: visit }) as const,
      (error: unknown) => ({ err: error }) as const,
    );

    /* Long enough for the capture to reach whatever it blocks on, with the cancel uncommitted. */
    await new Promise((resolve) => setTimeout(resolve, 400));
    cancelling.commit();
    await cancelling.done;
    const result = await capture;

    // The capture loses, and it loses by being told the assignment is not there (ADR-016's rule:
    // a row that is not the caller's to see is absent, never refused).
    expect("err" in result).toBe(true);
    if (!("err" in result)) return;
    expect(errorText(result.err)).toMatch(/field assignment|not found/i);

    // The cancellation stands, and no visit was written against the sheet it cancelled.
    expect(
      await count("app.field_assignment", sql`id = ${assignmentId} and status = 'CANCELLED'`),
    ).toBe(1);
    expect(await count("app.field_visit", sql`assignment_id = ${assignmentId}`)).toBe(0);
  });

  it("and a release that arrives second is told the work is already captured", async () => {
    const { parcelId, a, assignmentIds } = await assignedParcel();
    await startVisit(
      db.runtime,
      ctxFor("FIELD_TECHNICIAN", a.userId),
      { assignmentId: assignmentIds[0]!, location: null, locationOutcome: "not_attempted" },
      "EIA_FIELD_MOBILE",
    );

    const outcome = await releaseParcelResponsible(db.runtime, coordinator(), { parcelId });
    expect(outcome.kind).toBe("work-captured");
    // All of it or none: the two untouched sheets stay with their technician.
    expect(
      await count(
        "app.field_assignment",
        sql`assignee_membership_id = ${a.membershipId} and status <> 'CANCELLED'`,
      ),
    ).toBe(3);
  });

  it("does not interleave: a capture waits even on a sheet the coordinator did not name", async () => {
    const { a, assignmentIds } = await assignedParcel();
    /* A different sheet of the same parcel, so what blocks is the project and not the row. */
    const cancelling = cancellingTransactionHolding(assignmentIds[1]!);
    await cancelling.updated;

    let settled = false;
    const capture = startVisit(
      db.runtime,
      ctxFor("FIELD_TECHNICIAN", a.userId),
      { assignmentId: assignmentIds[0]!, location: null, locationOutcome: "not_attempted" },
      "EIA_FIELD_MOBILE",
    ).then(
      (visit) => {
        settled = true;
        return visit;
      },
      (error: unknown) => {
        settled = true;
        throw error;
      },
    );

    await new Promise((resolve) => setTimeout(resolve, 400));
    /*
     * Still waiting, which is the property this test is for: the two acts do not interleave even
     * when they name **different** sheets of the parcel.
     *
     * It is not a negative control for the project lock — removing the lock leaves this test
     * passing, because migration 0068's one-responsible-per-parcel trigger already makes the
     * `PENDING → IN_PROGRESS` update wait on the coordinator's uncommitted row. What the lock
     * changes is the *previous* test: the read happens on the right side of the wait.
     */
    expect(settled).toBe(false);

    cancelling.commit();
    await cancelling.done;
    const visit = await capture;
    /* And once the coordinator is done, the capture goes through on the sheet nobody cancelled. */
    expect(visit.status).toBe("IN_PROGRESS");
    expect(await count("app.field_visit", sql`assignment_id = ${assignmentIds[0]!}`)).toBe(1);
  });
});

/**
 * Repartir trabajo no es leer lo que un hogar contestó (migración 0079).
 *
 * `field_assignment` resolvía «¿puedo ver o escribir una fila que no es mía?» con
 * `field.responses.read`. Mientras los únicos que repartían eran COORDINATOR y SOCIAL_SPECIALIST
 * —que sostienen esa llave— las dos preguntas daban la misma respuesta.
 *
 * `FIELD_GIS_COORDINATOR` las separa: reparte el trabajo y no lee respuestas individuales. Antes de
 * la migración, asignar terminaba en `new row violates row-level security policy` y el tablero
 * mostraba *Sin responsable asignado* en predios que sí tenían responsable.
 */
describe("the role that hands out work, and does not read answers", () => {
  const cartography = () => ctxFor("FIELD_GIS_COORDINATOR");

  /**
   * Las campañas ya abiertas, que es como llega un proyecto preparado.
   *
   * Abrir y activar una campaña es `field.campaigns.manage`, que este rol deliberadamente no
   * sostiene: reparte el trabajo de campañas que ya existen (ADR-053). Un primer reparto hecho por
   * la coordinación las deja activas, igual que en un proyecto en marcha.
   */
  async function campaignsOpened(): Promise<void> {
    await threeSheets();
    const [warmUp] = await synthParcels(1);
    const tech = await technician();
    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [warmUp!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    if (outcome.kind !== "assigned") throw new Error(`warm-up: ${outcome.kind}`);
  }

  it("holds the key to hand out work and not the key to read a response", () => {
    const keys = PROJECT_ROLE_PERMISSIONS.FIELD_GIS_COORDINATOR;
    expect(keys.has("field.assignments.manage")).toBe(true);
    expect(keys.has("field.responses.read")).toBe(false);
    expect(keys.has("pii.read")).toBe(false);
  });

  it("assigns a parcel and produces its three sheets", async () => {
    await campaignsOpened();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();

    const outcome = await assignParcelToTechnician(db.runtime, cartography(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });

    expect(outcome.kind).toBe("assigned");
    expect(await count("app.field_assignment", sql`parcel_id = ${parcelId}`)).toBe(3);
  });

  it("reads back who is responsible, instead of being shown nobody", async () => {
    await campaignsOpened();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();
    await assignParcelToTechnician(db.runtime, cartography(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });

    /*
     * The board's own question. Under the previous policy this returned zero rows for this role —
     * not a denial, a *plausible and false* «Sin responsable asignado», the shape of TD-045.
     */
    const visible = await withFieldContext(
      db.runtime,
      cartography(),
      async (tx) =>
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from app.field_assignment where parcel_id = ${parcelId}`,
          )
        ).rows[0]!.n,
    );
    expect(visible).toBe(3);
  });

  it("still cannot read a single answer, a response or a visit", async () => {
    /* A real capture, through the use-cases a phone calls. */
    await campaignsOpened();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();
    const assigned = await assignParcelToTechnician(db.runtime, cartography(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    if (assigned.kind !== "assigned") throw new Error(`expected assigned, got ${assigned.kind}`);
    const techCtx = ctxFor("FIELD_TECHNICIAN", tech.userId);
    const first = assigned.accesses[0]!;
    const visit = await startVisit(
      db.runtime,
      techCtx,
      { assignmentId: first.assignmentId, location: null, locationOutcome: "not_attempted" },
      "EIA_FIELD_MOBILE",
    );
    await saveSurveyDraft(
      db.runtime,
      techCtx,
      {
        assignmentId: first.assignmentId,
        visitId: visit.visitId,
        answers: { fence_present: { kind: "boolean" as const, value: true } },
      },
      "EIA_FIELD_MOBILE",
    );

    const seen = await withFieldContext(db.runtime, cartography(), async (tx) => ({
      answers: (
        await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.survey_answer`)
      ).rows[0]!.n,
      instances: (
        await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.survey_instance`)
      ).rows[0]!.n,
      visits: (await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.field_visit`))
        .rows[0]!.n,
    }));

    /* The one row it may see is the assignment. What was answered is still closed. */
    expect(seen.answers).toBe(0);
    expect(seen.instances).toBe(0);
    expect(seen.visits).toBe(0);
    /* And the data really is there, read by somebody who holds the key. */
    const byCoordinator = await withFieldContext(
      db.runtime,
      coordinator(),
      async (tx) =>
        (await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.survey_answer`))
          .rows[0]!.n,
    );
    expect(byCoordinator).toBeGreaterThan(0);
  });

  /*
   * Terminar una ficha no termina el predio.
   *
   * Las tres fichas de un predio se reparten juntas y se levantan por separado: un técnico puede
   * cerrar la de levantamiento en una visita y volver otro día por las otras dos. Lo que esto fija
   * es que enviar una **no toca** a sus hermanas — ni su estado, ni su visita, ni sus respuestas —
   * y que el predio sigue teniendo trabajo pendiente mientras quede alguna.
   */
  it("submits one of three and leaves the other two exactly as they were", async () => {
    await campaignsOpened();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();
    const assigned = await assignParcelToTechnician(db.runtime, cartography(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    if (assigned.kind !== "assigned") throw new Error(`expected assigned, got ${assigned.kind}`);
    expect(assigned.accesses).toHaveLength(3);

    const techCtx = ctxFor("FIELD_TECHNICIAN", tech.userId);
    const [primera, ...restantes] = assigned.accesses;
    const visit = await startVisit(
      db.runtime,
      techCtx,
      { assignmentId: primera!.assignmentId, location: null, locationOutcome: "not_attempted" },
      "EIA_FIELD_MOBILE",
    );
    const enviada = await submitSurveyInstance(
      db.runtime,
      techCtx,
      {
        assignmentId: primera!.assignmentId,
        visitId: visit.visitId,
        answers: { fence_present: { kind: "boolean" as const, value: true } },
      },
      "EIA_FIELD_MOBILE",
    );
    expect(enviada.status).toBe("SUBMITTED");

    const estado = await withFieldContext(db.runtime, coordinator(), async (tx) => ({
      /* Una sola respuesta existe en todo el predio: la que se envió. */
      instancias: (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from app.survey_instance i
                join app.field_assignment a on a.id = i.assignment_id
               where a.parcel_id = ${parcelId}`,
        )
      ).rows[0]!.n,
      /* Y una sola visita: abrir una ficha no abre las demás. */
      visitas: (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from app.field_visit v
                join app.field_assignment a on a.id = v.assignment_id
               where a.parcel_id = ${parcelId}`,
        )
      ).rows[0]!.n,
      /* Las otras dos asignaciones siguen pendientes, con su propia campaña. */
      pendientes: (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from app.field_assignment
               where parcel_id = ${parcelId} and status = 'PENDING'`,
        )
      ).rows[0]!.n,
    }));

    expect(estado.instancias).toBe(1);
    expect(estado.visitas).toBe(1);
    expect(estado.pendientes).toBe(restantes.length);

    /*
     * Y el teléfono sigue viendo el predio con sus tres fichas: una enviada y las otras dos sin
     * empezar. Que la enviada siga en el paquete es deliberado — el teléfono tiene que poder
     * decir «ésta ya está» (#120) — y lo que importa es que ninguna de las otras dos se arrastró
     * a ese estado.
     */
    const pack = await buildWorkPack(db.runtime, techCtx, PACK_OPTIONS);
    if (pack.kind !== "pack") throw new Error(`expected a pack, got ${pack.kind}`);
    const fichas = (pack.pack.surveyWorks ?? []).flatMap((w) =>
      w.assignments.filter((a) => a.parcel.parcelId === parcelId),
    );
    expect(fichas).toHaveLength(3);
    expect(fichas.filter((a) => a.instanceStatus === "SUBMITTED")).toHaveLength(1);
    expect(fichas.filter((a) => a.instanceStatus === null && a.openVisitId === null)).toHaveLength(
      restantes.length,
    );
  });
});

/* -------------------------------------------------------------------------------------------
 * TD-137 · el reparto de predios no es una puerta trasera
 * ---------------------------------------------------------------------------------------- */

describe("TD-137 · una ficha identificable tampoco se activa repartiendo un predio", () => {
  /** La misma ficha, con una primera pregunta que pide un nombre. */
  async function personalSheet(key: string): Promise<void> {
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
  }

  it("se niega en régimen operativo y no deja campaña, asignación ni acceso", async () => {
    await personalSheet("afectaciones");
    const [parcelId] = await synthParcels(1);
    const tech = await technician();

    await expect(
      assignParcelToTechnician(db.runtime, coordinator(), {
        parcelIds: [parcelId!],
        assigneeMembershipId: tech.membershipId,
        note: null,
        declaredRegime: "LIVE_OPERATIONAL" as const,
      }),
    ).rejects.toThrow(/personal_capture_not_authorized/);

    // La transacción es una sola: si la activación se niega, no queda nada a medias.
    expect(await count("app.survey_campaign")).toBe(0);
    expect(await count("app.field_assignment")).toBe(0);
    expect(await count("app.survey_instance")).toBe(0);
  });

  it("la misma ficha, declarada simulación, sí reparte el predio", async () => {
    await personalSheet("afectaciones");
    const [parcelId] = await synthParcels(1);
    const tech = await technician();

    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "DEMO_SIMULATION" as const,
    });
    expect(outcome.kind).toBe("assigned");
  });
});

/**
 * Repartir no es abrir el operativo, y quién pulsa no debería decidirlo.
 *
 * La activación ocurre **dentro de la misma transacción** que el reparto. Un coordinador con
 * `field.campaigns.manage` que reparte mientras la activación está cerrada —un cuestionario con
 * preguntas personales y ninguna autorización de captura registrada (ADR-055, ADR-057)— perdía
 * todo el reparto, asignaciones incluidas; un `FIELD_GIS_COORDINATOR` haciendo exactamente lo
 * mismo lo conservaba, porque no tener el permiso era la única manera de no intentarlo.
 *
 * Dos personas con papeles legítimos obtenían resultados distintos de una misma acción, y la
 * diferencia era un permiso que ninguna de las dos estaba ejerciendo a propósito. `activateNow` lo
 * convierte en una decisión. No afloja nada: la activación sigue comprobando lo que comprobaba, y
 * quien no tiene el permiso sigue sin poder activar aunque pase `true`.
 */
describe("preparar el reparto sin activar", () => {
  const personalSheet = async () => {
    await publishedSheet("ficha_con_persona", PERSONAL_DEFINITION);
  };

  it("un coordinador que activa pierde el reparto entero cuando la activacion esta cerrada", async () => {
    await personalSheet();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();

    await expect(
      assignParcelToTechnician(db.runtime, coordinator(), {
        parcelIds: [parcelId!],
        assigneeMembershipId: tech.membershipId,
        note: null,
        declaredRegime: "LIVE_OPERATIONAL" as const,
        activateNow: true,
      }),
    ).rejects.toThrow();

    // Y nada queda escrito: ésta es la pérdida que motivó la opción, demostrada y no supuesta.
    expect(await count("app.field_assignment")).toBe(0);
    expect(await count("app.survey_campaign")).toBe(0);
  });

  it("el mismo coordinador, pidiendo no activar, deja el reparto guardado en DRAFT", async () => {
    await personalSheet();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();

    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "LIVE_OPERATIONAL" as const,
      activateNow: false,
    });

    expect(outcome.kind).toBe("assigned");
    if (outcome.kind !== "assigned") return;
    expect(outcome.created).toBe(1);
    expect(outcome.activatedCampaignIds).toEqual([]);
    // El sistema lo dice en vez de callarlo: hasta que alguien active, ningún teléfono descarga.
    expect(outcome.awaitingActivationCampaignIds).toHaveLength(1);
    expect(await count("app.field_assignment")).toBe(1);
    expect(await count("app.survey_campaign", sql`status = 'DRAFT'`)).toBe(1);
    expect(await count("app.survey_campaign", sql`status = 'ACTIVE'`)).toBe(0);
  });

  it("activar sigue siendo un paso aparte y comprueba lo mismo", async () => {
    await personalSheet();
    const [parcelId] = await synthParcels(1);
    const tech = await technician();
    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "LIVE_OPERATIONAL" as const,
      activateNow: false,
    });
    if (outcome.kind !== "assigned") throw new Error("se esperaba un reparto");
    const campaignId = outcome.awaitingActivationCampaignIds[0]!;

    // Con asignaciones ya repartidas, la negativa que queda es la de captura personal — no
    // `NO_ASSIGNMENTS`. Es decir: la guarda no se sorteó repartiendo primero.
    await expect(activateCampaign(db.runtime, coordinator(), campaignId)).rejects.toThrow(
      /personal/i,
    );
    expect(await count("app.survey_campaign", sql`status = 'ACTIVE'`)).toBe(0);
    // Y el reparto sigue ahí: una activación negada no se lleva por delante lo ya repartido.
    expect(await count("app.field_assignment")).toBe(1);
  });

  it("pedir activar no activa a quien no tiene el permiso", async () => {
    /*
     * Un `FIELD_GIS_COORDINATOR` reparte y no abre ni activa operativos (ADR-052), así que la
     * campaña la abre antes el coordinador —sin activarla— y él reparte dentro de ella.
     * `activateNow: true` es una petición, nunca un permiso.
     */
    await personalSheet();
    const [first, second] = await synthParcels(2);
    const techA = await technician();
    const techB = await technician();
    await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [first!],
      assigneeMembershipId: techA.membershipId,
      note: null,
      declaredRegime: "LIVE_OPERATIONAL" as const,
      activateNow: false,
    });

    const outcome = await assignParcelToTechnician(db.runtime, ctxFor("FIELD_GIS_COORDINATOR"), {
      parcelIds: [second!],
      assigneeMembershipId: techB.membershipId,
      note: null,
      declaredRegime: "LIVE_OPERATIONAL" as const,
      activateNow: true,
    });

    expect(outcome.kind).toBe("assigned");
    if (outcome.kind !== "assigned") return;
    expect(outcome.activatedCampaignIds).toEqual([]);
    expect(outcome.awaitingActivationCampaignIds).toHaveLength(1);
    expect(await count("app.survey_campaign", sql`status = 'ACTIVE'`)).toBe(0);
  });

  it("sin preguntas personales, activar al repartir sigue funcionando igual que antes", async () => {
    await publishedSheet("ficha_corriente");
    const [parcelId] = await synthParcels(1);
    const tech = await technician();

    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: tech.membershipId,
      note: null,
      declaredRegime: "LIVE_OPERATIONAL" as const,
    });

    expect(outcome.kind).toBe("assigned");
    if (outcome.kind !== "assigned") return;
    // `activateNow` no se pasa: el valor por omisión es `true`, así que nada existente cambia.
    expect(outcome.activatedCampaignIds).toHaveLength(1);
    expect(outcome.awaitingActivationCampaignIds).toEqual([]);
  });
});
