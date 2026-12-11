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
} from "../src/field/authoring";
import {
  assignParcelToTechnician,
  loadParcelAssignmentPlan,
  loadParcelWorkBoard,
} from "../src/field/parcel-work";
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

/** Template → draft → definition → published version, through the real use-cases. */
async function publishedSheet(key: string): Promise<{ templateId: string; versionId: string }> {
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
    });
    const second = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcels[2]!],
      assigneeMembershipId: b.membershipId,
      note: null,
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
    });
    const outcome = await assignParcelToTechnician(db.runtime, coordinator(), {
      parcelIds: [parcelId!],
      assigneeMembershipId: b.membershipId,
      note: null,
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
