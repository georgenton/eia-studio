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
  createSurveyTemplate,
  publishSurveyVersion,
  saveSurveyDefinition,
} from "../src/field/authoring";
import { withFieldContext } from "../src/field/context";
import { assignParcelToTechnician } from "../src/field/parcel-work";
import { loadInstanceAnswers } from "../src/field/read-models";
import {
  activateCampaign,
  saveSurveyDraft,
  startVisit,
  submitSurveyInstance,
} from "../src/field/use-cases";

/**
 * **Where an answer to a personal question actually goes** (TD-137, ADR-056).
 *
 * The three official sheets ask for a name, a C. I. or RUC, a telephone number and a home address;
 * the importer marks those questions `PERSONAL`. Until this change the product wrote them into
 * `app.survey_answer` like any other answer: `SECURITY.md` §10 said they live in `pii` and that was
 * written and not implemented, so **the mark was a label and not a destination.**
 *
 * The data here is deliberately *identifiable in shape*: a made-up person with a made-up name, a
 * made-up identity number and a made-up telephone, so that "the value is not in the general table"
 * is a sentence about a value somebody could recognise rather than about a `true`.
 *
 * Nothing in this file is a real person. The names, the numbers and the project are invented, the
 * regime is `DEMO_SIMULATION`, and the database is an ephemeral container.
 */
const db = getTestDatabase();
let w: Awaited<ReturnType<typeof seedTwoTenantWorld>>;

const NAME = "Rosa Elena Apellido Inventado";
const ID_NUMBER = "0000000000";
const PHONE = "0900000000";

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

/** A sheet shaped like the official ones: one ordinary question and three personal ones. */
const definition = {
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
    {
      code: "interviewee_name",
      ordinal: 1,
      type: "SHORT_TEXT" as const,
      prompt: "Nombre del entrevistado",
      helpText: null,
      required: false,
      sensitivity: "PERSONAL" as const,
      section: null,
      options: [],
      translations: {},
    },
    {
      code: "interviewee_id",
      ordinal: 2,
      type: "SHORT_TEXT" as const,
      prompt: "C. I. / RUC",
      helpText: null,
      required: false,
      sensitivity: "PERSONAL" as const,
      section: null,
      options: [],
      translations: {},
    },
    {
      code: "interviewee_phone",
      ordinal: 3,
      type: "SHORT_TEXT" as const,
      prompt: "Teléfono",
      helpText: null,
      required: false,
      sensitivity: "SENSITIVE" as const,
      section: null,
      options: [],
      translations: {},
    },
  ],
};

const ANSWERS = {
  fence_present: { kind: "boolean" as const, value: true },
  interviewee_name: { kind: "text" as const, value: NAME },
  interviewee_id: { kind: "text" as const, value: ID_NUMBER },
  interviewee_phone: { kind: "text" as const, value: PHONE },
};

const PARCEL_PROVENANCE = "33333333-3333-4333-8333-333333333333";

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
    values (${id}, ${w.tenantA.id}, ${w.projectX.id}, 'P-0001', 'right', 'estimated', 100,
            'declared', ${PARCEL_PROVENANCE})`);
  return id;
}

async function technician(): Promise<{ membershipId: string; userId: string }> {
  const userId = randomUUID();
  const tenantMembershipId = randomUUID();
  const membershipId = randomUUID();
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

interface Captured {
  readonly assignmentId: string;
  readonly visitId: string;
  readonly instanceId: string;
  readonly tech: { membershipId: string; userId: string };
}

/** Publish the sheet, assign a parcel, activate, and capture one draft with the personal data. */
async function capture(): Promise<Captured> {
  const created = await createSurveyTemplate(db.runtime, coordinator(), {
    key: "ficha_personal",
    name: "Ficha con datos del entrevistado",
    description: null,
  });
  await saveSurveyDefinition(db.runtime, coordinator(), {
    versionId: created.versionId,
    definition,
  });
  await publishSurveyVersion(db.runtime, coordinator(), { versionId: created.versionId });

  const parcel = await synthParcel();
  const tech = await technician();
  await assignParcelToTechnician(db.runtime, coordinator(), {
    parcelIds: [parcel],
    assigneeMembershipId: tech.membershipId,
    note: null,
    declaredRegime: "DEMO_SIMULATION" as const,
  });
  const campaign = await db.migrator.execute<{ id: string }>(
    sql`select id from app.survey_campaign where tenant_id = ${w.tenantA.id}`,
  );
  await activateCampaign(db.runtime, coordinator(), campaign.rows[0]!.id);

  const assignmentId = (
    await db.migrator.execute<{ id: string }>(
      sql`select id from app.field_assignment where tenant_id = ${w.tenantA.id}`,
    )
  ).rows[0]!.id;
  const tctx = ctxFor("FIELD_TECHNICIAN", tech.userId);
  const visit = await startVisit(
    db.runtime,
    tctx,
    { assignmentId, location: null, locationOutcome: "not_attempted" },
    "EIA_FIELD_MOBILE",
  );
  const draft = await saveSurveyDraft(
    db.runtime,
    tctx,
    { assignmentId, visitId: visit.visitId, answers: ANSWERS },
    "EIA_FIELD_MOBILE",
  );
  return { assignmentId, visitId: visit.visitId, instanceId: draft.instanceId, tech };
}

/** Every value column of the general table, for one instance, as the migrator sees it. */
async function generalTable(instanceId: string): Promise<
  ReadonlyArray<{
    code: string;
    text_value: string | null;
    number_value: string | null;
    boolean_value: boolean | null;
    date_value: string | null;
    option_id: string | null;
  }>
> {
  const rows = await db.migrator.execute(sql`
    select q.code, a.text_value, a.number_value, a.boolean_value, a.date_value, a.option_id
      from app.survey_answer a
      join app.survey_question q on q.tenant_id = a.tenant_id and q.id = a.question_id
     where a.instance_id = ${instanceId}
     order by q.ordinal`);
  return rows.rows as never;
}

beforeEach(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
});

describe("the general table keeps the shell and never the value", () => {
  it("holds no name, no identity number and no telephone", async () => {
    const { instanceId } = await capture();
    const rows = await generalTable(instanceId);

    // Four answers: the ordinary one and the three personal ones. The row exists for all of them,
    // which is what keeps "this household answered question 2" countable.
    expect(rows).toHaveLength(4);

    const personal = rows.filter((r) => r.code !== "fence_present");
    expect(personal).toHaveLength(3);
    for (const row of personal) {
      expect(row.text_value).toBeNull();
      expect(row.number_value).toBeNull();
      expect(row.boolean_value).toBeNull();
      expect(row.date_value).toBeNull();
      expect(row.option_id).toBeNull();
    }

    // And the ordinary answer is exactly where it always was.
    expect(rows.find((r) => r.code === "fence_present")!.boolean_value).toBe(true);
  });

  it("holds the values in pii.survey_answer_value instead", async () => {
    const { instanceId } = await capture();
    const rows = await db.migrator.execute<{ code: string; text_value: string }>(sql`
      select q.code, p.text_value
        from pii.survey_answer_value p
        join app.survey_question q on q.tenant_id = p.tenant_id and q.id = p.question_id
       where p.instance_id = ${instanceId}
       order by q.ordinal`);
    expect(rows.rows.map((r) => [r.code, r.text_value])).toEqual([
      ["interviewee_name", NAME],
      ["interviewee_id", ID_NUMBER],
      ["interviewee_phone", PHONE],
    ]);
  });

  it("puts nothing of the ordinary answer in the protected table", async () => {
    const { instanceId } = await capture();
    const rows = await db.migrator.execute<{ n: number }>(sql`
      select count(*)::int as n
        from pii.survey_answer_value p
        join app.survey_question q on q.tenant_id = p.tenant_id and q.id = p.question_id
       where p.instance_id = ${instanceId} and q.code = 'fence_present'`);
    expect(rows.rows[0]!.n).toBe(0);
  });
});

describe("the database refuses the other arrangement", () => {
  it("refuses a personal value written into the general table", async () => {
    const { instanceId } = await capture();
    const question = (
      await db.migrator.execute<{ id: string }>(
        sql`select id from app.survey_question where code = 'interviewee_name'`,
      )
    ).rows[0]!.id;

    // The shell row is deleted first, so what the next statement meets is the trigger and not the
    // one-answer-per-question index.
    await db.migrator.execute(
      sql`delete from app.survey_answer where instance_id = ${instanceId} and question_id = ${question}`,
    );

    // Written as the migrator, which carries BYPASSRLS: the refusal is the trigger and not a policy.
    const failed = await db.migrator
      .execute(
        sql`insert into app.survey_answer (id, tenant_id, project_id, instance_id, question_id, text_value)
            values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${instanceId}, ${question},
                    ${"Otro Nombre Inventado"})`,
      )
      .then(() => null)
      .catch((error: unknown) => errorText(error));
    expect(failed).toMatch(/belongs in pii\.survey_answer_value/);
  });

  it("refuses an update that puts a personal value back into the general table", async () => {
    const { instanceId } = await capture();
    const failed = await db.migrator
      .execute(
        sql`update app.survey_answer a
               set text_value = ${NAME}
              from app.survey_question q
             where q.tenant_id = a.tenant_id and q.id = a.question_id
               and a.instance_id = ${instanceId} and q.code = 'interviewee_name'`,
      )
      .then(() => null)
      .catch((error: unknown) => errorText(error));
    expect(failed).toMatch(/belongs in pii\.survey_answer_value/);
  });

  it("still allows an ordinary answer to be written there", async () => {
    const { instanceId } = await capture();
    const question = (
      await db.migrator.execute<{ id: string }>(
        sql`select id from app.survey_question where code = 'fence_present'`,
      )
    ).rows[0]!.id;
    await db.migrator.execute(
      sql`delete from app.survey_answer where instance_id = ${instanceId} and question_id = ${question}`,
    );
    await expect(
      db.migrator.execute(sql`
        insert into app.survey_answer (id, tenant_id, project_id, instance_id, question_id, boolean_value)
        values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${instanceId}, ${question}, false)`),
    ).resolves.toBeDefined();
  });
});

describe("who may read the value", () => {
  it("the technician who typed it reads back their own draft", async () => {
    const { instanceId, tech } = await capture();
    const tctx = ctxFor("FIELD_TECHNICIAN", tech.userId);
    const answers = await withFieldContext(db.runtime, tctx, (tx) =>
      loadInstanceAnswers(tx, tctx, instanceId),
    );
    expect(answers["interviewee_name"]).toEqual({ kind: "text", value: NAME });
    expect(answers["interviewee_phone"]).toEqual({ kind: "text", value: PHONE });
  });

  it("a coordinator, who holds pii.read, reads it", async () => {
    const { instanceId } = await capture();
    const ctx = coordinator();
    const answers = await withFieldContext(db.runtime, ctx, (tx) =>
      loadInstanceAnswers(tx, ctx, instanceId),
    );
    expect(answers["interviewee_name"]).toEqual({ kind: "text", value: NAME });
  });

  /**
   * The distinction the split exists for.
   *
   * A REVIEWER holds `field.responses.read` and **not** `pii.read`: they read what a household
   * answered and not who the household is. Before ADR-056 that distinction had nowhere to live,
   * because the name sat in `app.survey_answer` beside every other answer.
   */
  it("a reviewer reads the answers and not the person", async () => {
    const { instanceId } = await capture();
    const ctx = ctxFor("REVIEWER");
    expect(PROJECT_ROLE_PERMISSIONS["REVIEWER"].has("field.responses.read")).toBe(true);
    expect(PROJECT_ROLE_PERMISSIONS["REVIEWER"].has("pii.read")).toBe(false);

    const answers = await withFieldContext(db.runtime, ctx, (tx) =>
      loadInstanceAnswers(tx, ctx, instanceId),
    );
    // The ordinary answer is there…
    expect(answers["fence_present"]).toEqual({ kind: "boolean", value: true });
    /*
     * …and the three personal ones are **reserved**, not absent (TD-183, resuelta el 15 dic 2026).
     *
     * Hasta ese día esta aserción era `toBeUndefined()`, y era la que describía el defecto: el
     * cascarón de la respuesta vive en `app.survey_answer` y el valor en `pii.survey_answer_value`,
     * así que cuando el `left join` no encuentra nada lo que se sabe es *hay respuesta y no la
     * puedes leer*. Devolver nada hacía que la ficha se leyera como si al hogar no le hubieran
     * preguntado el nombre, que es la tabulación plausible y enteramente falsa de SECURITY.md §10b.
     *
     * El aislamiento no cambió: el valor sigue siendo ilegible, la política es la misma y esto no
     * es un filtro en TypeScript. Lo único que cambió es que la ausencia tiene nombre.
     */
    expect(answers["interviewee_name"]).toEqual({ kind: "reserved" });
    expect(answers["interviewee_id"]).toEqual({ kind: "reserved" });
    expect(answers["interviewee_phone"]).toEqual({ kind: "reserved" });
    // Y lo que importa de verdad: ningún valor viajó con la marca.
    expect(JSON.stringify(answers)).not.toMatch(/Rosa|0801|09\d{8}/);
  });

  it("a GIS specialist, who reads no response at all, gets nothing", async () => {
    const { instanceId } = await capture();
    const ctx = ctxFor("GIS_SPECIALIST");
    const answers = await withFieldContext(db.runtime, ctx, (tx) =>
      loadInstanceAnswers(tx, ctx, instanceId),
    );
    expect(Object.keys(answers)).toHaveLength(0);
  });

  it("another technician on the same project reads neither the answers nor the person", async () => {
    const { instanceId } = await capture();
    const other = await technician();
    const ctx = ctxFor("FIELD_TECHNICIAN", other.userId);
    const answers = await withFieldContext(db.runtime, ctx, (tx) =>
      loadInstanceAnswers(tx, ctx, instanceId),
    );
    expect(Object.keys(answers)).toHaveLength(0);
  });
});

describe("isolation between organisations and projects", () => {
  it("a tenant B owner holding pii.read sees no row of tenant A", async () => {
    const { instanceId } = await capture();
    const rows = await db.runtime.transaction(async (tx) => {
      await tx.execute(sql`
        select set_config('app.user_id', ${w.ownerB.id}, true),
               set_config('app.tenant_id', ${w.tenantB.id}, true),
               set_config('app.project_id', ${w.projectY.id}, true),
               set_config('app.surface', 'internal', true),
               set_config('app.field_responses_access', 'on', true),
               set_config('app.pii_access', 'on', true)`);
      return tx.execute<{ n: number }>(
        sql`select count(*)::int as n from pii.survey_answer_value where instance_id = ${instanceId}`,
      );
    });
    expect(rows.rows[0]!.n).toBe(0);
  });

  it("a caller with no tenant at all sees no row", async () => {
    const { instanceId } = await capture();
    const rows = await db.runtime.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.pii_access', 'on', true)`);
      return tx.execute<{ n: number }>(
        sql`select count(*)::int as n from pii.survey_answer_value where instance_id = ${instanceId}`,
      );
    });
    expect(rows.rows[0]!.n).toBe(0);
  });

  it("the runtime role cannot update a stored value", async () => {
    const { instanceId } = await capture();
    const failed = await db.runtime
      .transaction(async (tx) => {
        await tx.execute(sql`
          select set_config('app.user_id', ${w.ownerA.id}, true),
                 set_config('app.tenant_id', ${w.tenantA.id}, true),
                 set_config('app.project_id', ${w.projectX.id}, true),
                 set_config('app.field_responses_access', 'on', true),
                 set_config('app.pii_access', 'on', true)`);
        await tx.execute(
          sql`update pii.survey_answer_value set text_value = 'editado'
               where instance_id = ${instanceId}`,
        );
        return null;
      })
      .catch((error: unknown) => errorText(error));
    expect(failed).toMatch(/permission denied/i);
  });
});

describe("the lifecycle of a captured value", () => {
  it("a second draft save replaces it and leaves no stale copy", async () => {
    const { assignmentId, visitId, instanceId, tech } = await capture();
    const tctx = ctxFor("FIELD_TECHNICIAN", tech.userId);
    await saveSurveyDraft(
      db.runtime,
      tctx,
      {
        assignmentId,
        visitId,
        answers: { ...ANSWERS, interviewee_name: { kind: "text" as const, value: "Nombre Dos" } },
      },
      "EIA_FIELD_MOBILE",
    );
    const rows = await db.migrator.execute<{ text_value: string }>(sql`
      select p.text_value
        from pii.survey_answer_value p
        join app.survey_question q on q.tenant_id = p.tenant_id and q.id = p.question_id
       where p.instance_id = ${instanceId} and q.code = 'interviewee_name'`);
    expect(rows.rows.map((r) => r.text_value)).toEqual(["Nombre Dos"]);
  });

  it("submitting keeps the value in the protected table and the shell in the general one", async () => {
    const { assignmentId, visitId, instanceId, tech } = await capture();
    const tctx = ctxFor("FIELD_TECHNICIAN", tech.userId);
    await submitSurveyInstance(
      db.runtime,
      tctx,
      { assignmentId, visitId, answers: ANSWERS },
      "EIA_FIELD_MOBILE",
    );
    const general = await generalTable(instanceId);
    for (const row of general.filter((r) => r.code !== "fence_present")) {
      expect(row.text_value).toBeNull();
    }
    const protectedRows = await db.migrator.execute<{ n: number }>(
      sql`select count(*)::int as n from pii.survey_answer_value where instance_id = ${instanceId}`,
    );
    expect(protectedRows.rows[0]!.n).toBe(3);
    const status = await db.migrator.execute<{ status: string }>(
      sql`select status::text as status from app.survey_instance where id = ${instanceId}`,
    );
    expect(status.rows[0]!.status).toBe("SUBMITTED");
  });

  it("deleting the shell takes the value with it, leaving no unreachable row", async () => {
    const { instanceId } = await capture();
    await db.migrator.execute(sql`delete from app.survey_answer where instance_id = ${instanceId}`);
    const rows = await db.migrator.execute<{ n: number }>(
      sql`select count(*)::int as n from pii.survey_answer_value where instance_id = ${instanceId}`,
    );
    expect(rows.rows[0]!.n).toBe(0);
  });
});

describe("a personal answer never reaches a model", () => {
  /**
   * Not a rule that has to be remembered: the coding queue reads `app.survey_answer.text_value` for
   * short and long text, and a personal answer has none. A name, an identity number and a
   * telephone are therefore outside the queue by construction, and nothing that is outside the
   * queue can be classified or sent to a provider (SECURITY.md §10c).
   */
  it("is absent from the text the coding queue reads", async () => {
    const { assignmentId, visitId, instanceId, tech } = await capture();
    const tctx = ctxFor("FIELD_TECHNICIAN", tech.userId);
    await submitSurveyInstance(
      db.runtime,
      tctx,
      { assignmentId, visitId, answers: ANSWERS },
      "EIA_FIELD_MOBILE",
    );
    const rows = await db.migrator.execute<{ code: string }>(sql`
      select q.code
        from app.survey_answer a
        join app.survey_question q on q.tenant_id = a.tenant_id and q.id = a.question_id
       where a.instance_id = ${instanceId}
         and q.type in ('SHORT_TEXT', 'LONG_TEXT')
         and a.text_value is not null and length(btrim(a.text_value)) > 0`);
    expect(rows.rows).toHaveLength(0);
  });
});
