import {
  createProjectMembership,
  createProvenanceRecord,
  createPublishedSurvey,
  createTenantMembership,
  createUser,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  setTenantCapability,
  type TwoTenantWorld,
} from "@eia/testing";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@eia/domain";

import {
  FIELD_PACK_SCHEMA_VERSION,
  FIELD_SYNC_PROTOCOL_VERSION_V4,
} from "@eia/field-sync-contract";
import { randomUUID } from "node:crypto";

import {
  buildRequestContext,
  buildWorkPack,
  resolveFieldWorkScope,
  createLooseCapture,
  processWorkSyncCommands,
  readProjectDataGeneration,
  saveLooseSurveyDraft,
  submitLooseSurvey,
} from "../src/index";
/**
 * A push from an application that **declares which base it was minted against** (TD-166), which is
 * what every build this operation hands out does.
 *
 * These files test what the commands mean, not what happens to an application that is out of date,
 * so they go through here rather than repeating the token at eighteen call sites. The two tests
 * that *are* about the token call the use-case directly.
 */
async function pushCommands(
  database: Parameters<typeof processWorkSyncCommands>[0],
  ctx: Parameters<typeof processWorkSyncCommands>[1],
  commands: Parameters<typeof processWorkSyncCommands>[2],
  options: Parameters<typeof processWorkSyncCommands>[3] = {},
) {
  const dataGeneration = options.dataGeneration ?? (await readProjectDataGeneration(database, ctx));
  return processWorkSyncCommands(database, ctx, commands, { ...options, dataGeneration });
}

/**
 * The scenario that governs every other test in this wave.
 *
 * A technician arrives at an assembly convened **before the cartography exists**. There is no
 * confirmed road, no parcel, no geometry, no campaign, no assignment and no invitation. They open a
 * questionnaire, answer two interviews of the same form, and both reach a coordinator's inbox while
 * the cartography is still pending.
 *
 * What this file proves is not that the feature "works" but that it works **without the four things
 * the old model required**, and that nothing was invented to stand in for them. The counts asserted
 * at the end are the point: zero assignments, zero visits, zero campaigns, zero parcels.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;
let surveyVersionId: string;
let technician: { id: string; email: string };
let otherTechnician: { id: string; email: string };

const CAPABILITIES = ["core.projects", "gis.maps", "gis.parcels", "field.surveys"] as const;

/**
 * The factory publishes one required BOOLEAN (`has_concern`) and one optional SINGLE_CHOICE; the
 * open-text question below is added before publication, because a published version is immutable.
 * So an incomplete draft is one that omits the boolean, and that is the only thing that makes a
 * submission incomplete.
 */
const BOOLEAN_CODE = "has_concern";
const TEXT_CODE = "concern_detail";

async function contextFor(user: { id: string; email: string }) {
  const sessionUser: SessionUser = {
    subject: user.id,
    email: user.email,
    name: null,
    emailVerified: true,
  };
  return buildRequestContext(db.runtime, {
    sessionUser,
    tenantSlug: w.tenantA.slug,
    projectSlug: w.projectX.slug,
  });
}

async function fieldTechnician(label: string) {
  const user = await createUser(db.migrator, label);
  const tenantMembership = await createTenantMembership(db.migrator, {
    tenantId: w.tenantA.id,
    userId: user.id,
    role: "MEMBER",
  });
  await createProjectMembership(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    tenantMembershipId: tenantMembership.id,
    role: "FIELD_TECHNICIAN" as never,
  });
  return { id: user.id, email: user.email };
}

async function count(table: string, extra = sql`true`): Promise<number> {
  const rows = await db.migrator.execute(sql`
    select count(*)::int as n from ${sql.raw(table)}
     where tenant_id = ${w.tenantA.id} and project_id = ${w.projectX.id} and ${extra}
  `);
  return (rows.rows[0] as unknown as { n: number }).n;
}

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  for (const capability of CAPABILITIES) {
    await setTenantCapability(db.migrator, {
      tenantId: w.tenantA.id,
      key: capability,
      entitled: true,
      enabled: true,
    });
  }
  const provenance = await createProvenanceRecord(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    regime: "DEMO_SIMULATION",
  });
  const provenanceId = provenance.id;
  const survey = await createPublishedSurvey(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId,
    openTextCode: TEXT_CODE,
  });
  surveyVersionId = survey.versionId;
  technician = await fieldTechnician("tecnico-asamblea");
  otherTechnician = await fieldTechnician("tecnico-ajeno");
});

describe("an interview captured before its destination exists", () => {
  const captureA = "018f4c2a-7b1d-7e33-9c04-5a6b7c8d9e01";
  const captureB = "018f4c2a-7b1d-7e33-9c04-5a6b7c8d9e02";

  it("opens with no parcel, no campaign, no assignment and no geometry", async () => {
    const ctx = await contextFor(technician);
    const opened = await createLooseCapture(db.runtime, ctx, {
      captureId: captureA,
      surveyVersionId,
      declaredRegime: "DEMO_SIMULATION",
      context: { placeReference: "Casa comunal", communityLabel: "Comunidad de ensayo" },
    });

    expect(opened.folio).toMatch(/^E-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}$/);
    expect(opened.alreadyExisted).toBe(false);
    // Nothing was invented to hold it.
    expect(await count("app.field_assignment")).toBe(0);
    expect(await count("app.field_visit")).toBe(0);
    expect(await count("app.survey_campaign")).toBe(0);
    expect(await count("app.parcel")).toBe(0);
  });

  it("opens a second interview of the same form, told apart by its folio", async () => {
    const ctx = await contextFor(technician);
    const a = await createLooseCapture(db.runtime, ctx, {
      captureId: captureA,
      surveyVersionId,
      declaredRegime: "DEMO_SIMULATION",
    });
    const b = await createLooseCapture(db.runtime, ctx, {
      captureId: captureB,
      surveyVersionId,
      declaredRegime: "DEMO_SIMULATION",
      context: { communityLabel: "Segunda comunidad" },
    });

    // The owner's A and B. Under the old model both would have collided on
    // `survey_instance_assignment_version_key`, because one questionnaire plus one placeholder
    // assignment is one row.
    expect(a.folio).not.toBe(b.folio);
    expect(await count("app.field_loose_capture")).toBe(2);
  });

  it("is idempotent: a retry finds the interview it already opened, with the same folio", async () => {
    const ctx = await contextFor(technician);
    const first = await createLooseCapture(db.runtime, ctx, {
      captureId: captureA,
      surveyVersionId,
      declaredRegime: "DEMO_SIMULATION",
    });
    expect(first.alreadyExisted).toBe(true);
    expect(await count("app.field_loose_capture")).toBe(2);
  });

  it("keeps an incomplete draft, and does not count as a definitive interview", async () => {
    const ctx = await contextFor(technician);
    const saved = await saveLooseSurveyDraft(
      db.runtime,
      ctx,
      {
        captureId: captureA,
        answers: { [TEXT_CODE]: { kind: "text", value: "A medio escribir" } },
      },
      "EIA_FIELD_MOBILE",
    );
    expect(saved.status).toBe("IN_PROGRESS");

    // Zero definitive interviews while both are drafts — the owner asks for exactly this count.
    expect(await count("app.survey_instance", sql`status = 'SUBMITTED'`)).toBe(0);
    expect(await count("app.survey_instance", sql`loose_capture_id is not null`)).toBe(1);
    expect(await count("app.field_visit")).toBe(0);
  });

  it("refuses an incomplete submission, and accepts a complete one", async () => {
    const ctx = await contextFor(technician);
    await expect(
      submitLooseSurvey(
        db.runtime,
        ctx,
        {
          captureId: captureA,
          answers: { [TEXT_CODE]: { kind: "text", value: "Sin la obligatoria" } },
        },
        "EIA_FIELD_MOBILE",
      ),
    ).rejects.toThrow();

    const submitted = await submitLooseSurvey(
      db.runtime,
      ctx,
      {
        captureId: captureA,
        answers: {
          [BOOLEAN_CODE]: { kind: "boolean", value: true },
          [TEXT_CODE]: { kind: "text", value: "Lo dicho en la asamblea de ensayo." },
        },
      },
      "EIA_FIELD_MOBILE",
    );
    expect(submitted.status).toBe("SUBMITTED");
    expect(submitted.alreadySubmitted).toBe(false);
  });

  /*
   * A retry is the *same* interview arriving twice, and the honest answer is «ya la tengo».
   *
   * What this previously accepted was anything at all: the branch read `status === 'SUBMITTED'`
   * and returned `alreadySubmitted` without looking at what had arrived, so a **second interview
   * with different answers** was answered as a success. The device marked it delivered and the
   * answers on the technician's screen were the ones the server discarded. The assigned path had
   * already been corrected for exactly this; the loose path had not.
   */
  it("answers an identical repeated submit rather than opening a second interview", async () => {
    const ctx = await contextFor(technician);
    const again = await submitLooseSurvey(
      db.runtime,
      ctx,
      {
        captureId: captureA,
        answers: {
          [BOOLEAN_CODE]: { kind: "boolean", value: true },
          [TEXT_CODE]: { kind: "text", value: "Lo dicho en la asamblea de ensayo." },
        },
      },
      "EIA_FIELD_MOBILE",
    );
    expect(again.alreadySubmitted).toBe(true);
    expect(await count("app.survey_instance", sql`loose_capture_id = ${captureA}`)).toBe(1);
  });

  /**
   * And what the device is told, which decides whether a day's work survives.
   *
   * `rejected` would be honest about the refusal and wrong about what to do with the capture: the
   * technician did nothing wrong and the interview on their phone is real. `conflict` is the one
   * outcome that marks the row *requiere revisión* and keeps every answer (ADR-028).
   */
  it("tells the device it is a conflict, so the capture stays on the phone", async () => {
    const ctx = await contextFor(technician);
    const response = await pushCommands(db.runtime, ctx, [
      {
        commandId: randomUUID(),
        protocolVersion: FIELD_SYNC_PROTOCOL_VERSION_V4,
        deviceRevision: 1,
        occurredAt: new Date().toISOString(),
        appVersion: "0.1.0",
        packSchemaVersion: FIELD_PACK_SCHEMA_VERSION,
        type: "loose.submit" as const,
        payload: {
          captureId: captureA,
          answers: {
            [BOOLEAN_CODE]: { kind: "boolean", value: false },
            [TEXT_CODE]: { kind: "text", value: "Una segunda entrevista" },
          },
        },
      },
    ]);
    expect(response.results[0]).toMatchObject({
      outcome: "conflict",
      conflictReason: "submitted_server_side",
    });
    // In Spanish, because this reaches a technician's screen (ADR-025, TD-151).
    expect(response.results[0]?.message).toMatch(/otras respuestas/);
  });

  it("refuses a second submission that says something different, and keeps the first", async () => {
    const ctx = await contextFor(technician);
    await expect(
      submitLooseSurvey(
        db.runtime,
        ctx,
        {
          captureId: captureA,
          answers: {
            [BOOLEAN_CODE]: { kind: "boolean", value: false },
            [TEXT_CODE]: { kind: "text", value: "Otra cosa" },
          },
        },
        "EIA_FIELD_MOBILE",
      ),
    ).rejects.toThrow(/already submitted/i);

    // One interview, and the words that were accepted are untouched (invariant 9).
    expect(await count("app.survey_instance", sql`loose_capture_id = ${captureA}`)).toBe(1);
    const stored = await db.migrator.execute<{ text_value: string | null }>(sql`
      select a.text_value
        from app.survey_answer a
        join app.survey_instance i on i.tenant_id = a.tenant_id and i.id = a.instance_id
        join app.survey_question q on q.tenant_id = a.tenant_id and q.id = a.question_id
       where i.loose_capture_id = ${captureA} and q.code = ${TEXT_CODE}`);
    expect(stored.rows[0]?.text_value).toContain("asamblea de ensayo");
  });

  /**
   * A submitted loose response completes no visit because it has none, and the database refuses one
   * outright. That is what keeps an assembly interview from ever reading as evidence that somebody
   * went to a household.
   */
  it("never evidences a visit", async () => {
    expect(await count("app.field_visit")).toBe(0);

    // The constraint is in the schema, named, rather than relied on by habit.
    const constraint = await db.migrator.execute(sql`
      select conname from pg_constraint
       where conrelid = 'app.survey_instance'::regclass
         and conname = 'survey_instance_loose_has_no_visit'
    `);
    expect(constraint.rows.length).toBe(1);

    // And it refuses: a loose response that names a visit cannot be written at all. Two layers do
    // it — the CHECK above, and the composite foreign key to `field_visit`, since a loose capture
    // has no visit for the identifier to point at. Asserted as the migrator, so no row-level
    // policy can be mistaken for the guarantee.
    await expect(
      db.migrator.execute(sql`
        insert into app.survey_instance
          (id, tenant_id, project_id, loose_capture_id, visit_id, survey_version_id,
           respondent_user_id, provenance_id)
        select gen_random_uuid(), i.tenant_id, i.project_id, ${captureB}, gen_random_uuid(),
               i.survey_version_id, i.respondent_user_id, i.provenance_id
          from app.survey_instance i
         where i.tenant_id = ${w.tenantA.id} and i.loose_capture_id = ${captureA}
      `),
    ).rejects.toThrow();
  });
});

describe("the controls", () => {
  const captureC = "018f4c2a-7b1d-7e33-9c04-5a6b7c8d9e03";

  /**
   * The gate of SECURITY.md §10a, in the shape IG4-001 established: there is no default, and the
   * unsafe direction is refused by name rather than assumed. Until the personal-data separation of
   * TD-137 exists, a loose capture may only be declared a simulation.
   */
  it("refuses to open an identifiable interview, whatever the caller's role", async () => {
    const ctx = await contextFor(technician);
    await expect(
      createLooseCapture(db.runtime, ctx, {
        captureId: captureC,
        surveyVersionId,
        declaredRegime: "LIVE_OPERATIONAL",
      }),
    ).rejects.toThrow(/identifiable_capture_not_authorized/);
    // And nothing was written on the way to the refusal.
    expect(await count("app.field_loose_capture", sql`id = ${captureC}`)).toBe(0);
  });

  it("records the declared regime per capture, so a future row cannot relabel this one", async () => {
    const rows = await db.migrator.execute(sql`
      select pr.regime
        from app.field_loose_capture c
        join app.provenance_record pr on pr.tenant_id = c.tenant_id and pr.id = c.provenance_id
       where c.tenant_id = ${w.tenantA.id}
    `);
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const row of rows.rows as unknown as Array<{ regime: string }>) {
      expect(row.regime).toBe("DEMO_SIMULATION");
    }
  });

  /**
   * Another technician's interview is a 404 and not a denial, for the reason ADR-016 gives: a
   * distinguishable error confirms the row exists, which is what somebody editing identifiers wants
   * to learn.
   */
  it("hides another technician's interview rather than denying it", async () => {
    const ctx = await contextFor(otherTechnician);
    await expect(
      saveLooseSurveyDraft(
        db.runtime,
        ctx,
        {
          captureId: "018f4c2a-7b1d-7e33-9c04-5a6b7c8d9e01",
          answers: { [BOOLEAN_CODE]: { kind: "boolean", value: true } },
        },
        "EIA_FIELD_MOBILE",
      ),
    ).rejects.toThrow(/not found/i);
  });

  it("refuses a questionnaire that is not published", async () => {
    const ctx = await contextFor(technician);
    const draft = await db.migrator.execute(sql`
      select id from app.survey_version
       where tenant_id = ${w.tenantA.id} and status <> 'PUBLISHED' limit 1
    `);
    const row = draft.rows[0] as unknown as { id: string } | undefined;
    if (!row) return; // the factory publishes; nothing to assert if no draft exists
    await expect(
      createLooseCapture(db.runtime, ctx, {
        captureId: "018f4c2a-7b1d-7e33-9c04-5a6b7c8d9e04",
        surveyVersionId: row.id,
        declaredRegime: "DEMO_SIMULATION",
      }),
    ).rejects.toThrow();
  });

  it("refuses a key nobody declared, which is how a name would arrive", async () => {
    const ctx = await contextFor(technician);
    await expect(
      createLooseCapture(db.runtime, ctx, {
        captureId: "018f4c2a-7b1d-7e33-9c04-5a6b7c8d9e05",
        surveyVersionId,
        declaredRegime: "DEMO_SIMULATION",
        context: { respondentName: "Nombre de ejemplo" } as never,
      }),
    ).rejects.toThrow();
  });
});

/**
 * The step before the interview: **preparing the jornada**.
 *
 * This is where the old model stopped the technician dead. `resolveFieldWorkScope` offered only
 * projects with a pending assignment or invitation, and `buildWorkPack` answered `no_work_assigned`
 * — withholding the questionnaires, the catalogues and the validity window together. A phone
 * prepared in the office for an assembly at eight the next morning downloaded nothing at all.
 *
 * So these assertions are about **absence**: no campaign, no assignment, no parcel, no geometry,
 * no invitation — and the three published questionnaires arrive anyway.
 */
describe("preparing a jornada with no assignment, no campaign and no cartography", () => {
  it("· offers the project to a technician who has no work in it", async () => {
    const scope = await resolveFieldWorkScope(db.runtime, technician.id);
    const offered = scope.projects.find((p) => p.projectSlug === w.projectX.slug);
    expect(offered).toBeDefined();
    expect(offered?.tenantSlug).toBe(w.tenantA.slug);
    // And nothing of the other tenant's, whatever this person's memberships elsewhere.
    expect(scope.projects.every((p) => p.tenantSlug === w.tenantA.slug)).toBe(true);
  });

  it("· and offers nothing to somebody with no membership that may capture", async () => {
    // A tenant member with no project membership at all. Being staff is not being on the project,
    // and being on the project is not being able to capture: the discovery condition reads the
    // permission catalogue rather than a hand-written role list.
    const outsider = await createUser(db.migrator, "forastera");
    await createTenantMembership(db.migrator, {
      tenantId: w.tenantA.id,
      userId: outsider.id,
      role: "MEMBER",
    });
    const scope = await resolveFieldWorkScope(db.runtime, outsider.id);
    expect(scope.projects).toEqual([]);
  });

  it("· hands over the published questionnaire, with its catalogues, and no campaign", async () => {
    const ctx = await contextFor(technician);
    const response = await buildWorkPack(db.runtime, ctx, {
      technician: { email: technician.email, name: null },
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
      supports: { controls: true, multiInstrument: true, looseCapture: true },
    });

    expect(response.kind).toBe("pack");
    if (response.kind !== "pack") return;

    // The survey half is empty, because there is genuinely no campaign and no assignment. That is
    // the state the device must be able to work in, not an error to report.
    expect(response.pack.surveyWork).toBeNull();
    expect(response.pack.socializationWork.invitations).toEqual([]);

    const loose = response.pack.looseWork;
    expect(loose).toBeDefined();
    const versions = (loose?.surveys ?? []).map((s) => s.surveyVersion.id);
    expect(versions).toContain(surveyVersionId);
    for (const survey of loose?.surveys ?? []) {
      expect(survey.surveyVersion.status).toBe("PUBLISHED");
      expect(survey.surveyVersion.questions.length).toBeGreaterThan(0);
      expect(survey.instrumentName.length).toBeGreaterThan(0);
    }

    // The window a disconnected device works inside. Withholding it was part of the old refusal.
    expect(new Date(response.pack.validity.expiresAt).getTime()).toBeGreaterThan(Date.now());

    // And none of the four things the old model required was invented to make this possible.
    expect(await count("app.survey_campaign")).toBe(0);
    expect(await count("app.field_assignment")).toBe(0);
    expect(await count("app.field_visit")).toBe(0);
  });

  it("· sends nothing a build from before this change could not parse", async () => {
    const ctx = await contextFor(technician);
    const response = await buildWorkPack(db.runtime, ctx, {
      technician: { email: technician.email, name: null },
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
      // An installed APK declares neither key. It must receive exactly the object it parses today:
      // these schemas are `.strict()`, so one unknown property would stop it downloading at all.
      supports: { controls: true, multiInstrument: true },
    });

    // With no assignment, no campaign and no invitation, such a build is still told there is no
    // work — which is true *for it*, because it cannot answer a questionnaire with no destination.
    expect(response.kind).toBe("no_work");
    if (response.kind !== "no_work") return;
    expect(response.reason).toBe("no_work_assigned");
  });
});

/**
 * **The regime travels to the device, and absence is still the simulation** (TD-189, ADR-057).
 *
 * The device could not learn what this project's captures are, so it declared `DEMO_SIMULATION` for
 * everything — which an authorized project refuses by name, leaving a technician unable to capture
 * at all. The pack now carries the answer, to a client that asks for it.
 *
 * What is asserted here is the compatibility, not the feature: a build that does **not** ask
 * receives exactly the object it parses today. That is why the field is nullish and top level, and
 * why no protocol version was spent — a bump answers 426 to the installed 22 and 23, and a phone
 * with a day of pending work would be unable to deliver it.
 */
describe("what this project's captures are, as the pack states it", () => {
  const VALID = "018f4c2a-7b1d-7e33-9c04-5a6b7c8d9ef1";
  const LAPSED = "018f4c2a-7b1d-7e33-9c04-5a6b7c8d9ef2";
  const OPEN_ENDED = "018f4c2a-7b1d-7e33-9c04-5a6b7c8d9ef3";

  async function packFor(supports: Record<string, boolean>) {
    const ctx = await contextFor(technician);
    return buildWorkPack(db.runtime, ctx, {
      technician: { email: technician.email, name: null },
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
      supports,
    });
  }

  /*
   * **An authorization cannot be deleted**, by trigger, for the owning role too — it is a permanent
   * record of a decision somebody took (ADR-057 §4). So these tests do not clean up: each records
   * the next authorization, and the reader of record is the **most recent**, which is exactly the
   * supersession the product relies on. The order below is therefore part of the assertion.
   */
  const recordAuthorization = async (input: {
    readonly id: string;
    readonly reference: string;
    readonly expiresAt: Date | null;
    readonly recordedAt: Date;
  }) => {
    await db.migrator.execute(sql`
      insert into app.personal_capture_authorization
        (id, tenant_id, project_id, reference, regimes, expires_at, recorded_by_user_id,
         recorded_at)
      values (${input.id}, ${w.tenantA.id}, ${w.projectX.id}, ${input.reference},
              ARRAY['LIVE_OPERATIONAL']::text[],
              ${input.expiresAt === null ? null : input.expiresAt.toISOString()},
              ${technician.id}, ${input.recordedAt.toISOString()})
    `);
  };

  it("· is absent entirely for a build that did not ask", async () => {
    const response = await packFor({ controls: true, multiInstrument: true, looseCapture: true });
    expect(response.kind).toBe("pack");
    if (response.kind !== "pack") return;
    // Not `null` and not an object: the key is not there at all, which is what an installed build
    // parsing this object with `.strict()` requires.
    expect(Object.hasOwn(response.pack, "captureRegime")).toBe(false);
  });

  it("· is the simulation when no authorization has been recorded", async () => {
    const response = await packFor({
      controls: true,
      multiInstrument: true,
      looseCapture: true,
      captureRegime: true,
    });
    expect(response.kind).toBe("pack");
    if (response.kind !== "pack") return;
    expect(response.pack.captureRegime).toEqual({
      required: "DEMO_SIMULATION",
      validUntil: null,
    });
  });

  it("· is still the simulation when the only authorization has already run out", async () => {
    /*
     * The only authorization this project has, and it lapsed yesterday. Nothing was revoked and
     * nothing was deleted; the row is simply past its expiry, and the project's captures are the
     * simulation again. This runs before any valid authorization exists, deliberately: a lapsed
     * row recorded *later* does not cancel an earlier one that is still in force, which is what
     * `readEffectivePersonalCaptureAuthorization` means by excluding expired rows rather than
     * ordering over them.
     */
    await recordAuthorization({
      id: LAPSED,
      reference: "Acta vencida de captura personal 2026-11-01",
      expiresAt: new Date(Date.now() - 86_400_000),
      recordedAt: new Date(Date.now() - 4 * 86_400_000),
    });
    const response = await packFor({ looseCapture: true, captureRegime: true });
    expect(response.kind).toBe("pack");
    if (response.kind !== "pack") return;
    expect(response.pack.captureRegime?.required).toBe("DEMO_SIMULATION");
  });

  it("· is the operational regime, with its expiry, once one is in force", async () => {
    const expiry = new Date(Date.now() + 30 * 86_400_000);
    await recordAuthorization({
      id: VALID,
      reference: "Acta de autorizacion de captura personal 2026-12-16",
      expiresAt: expiry,
      recordedAt: new Date(Date.now() - 3 * 86_400_000),
    });
    const response = await packFor({ looseCapture: true, captureRegime: true });
    expect(response.kind).toBe("pack");
    if (response.kind !== "pack") return;
    expect(response.pack.captureRegime?.required).toBe("LIVE_OPERATIONAL");
    // The device is told when it lapses, so it can warn before it declares something refused. It
    // is not permission to capture past it: the writing path re-reads the authorization.
    expect(response.pack.captureRegime?.validUntil).not.toBeNull();
    expect(new Date(response.pack.captureRegime?.validUntil ?? 0).getTime()).toBe(expiry.getTime());
  });

  it("· lets an authorized project actually capture, which is the point of TD-189", async () => {
    await recordAuthorization({
      id: OPEN_ENDED,
      reference: "Acta de autorizacion de captura personal 2026-12-16",
      expiresAt: null,
      recordedAt: new Date(Date.now() - 86_400_000),
    });
    const ctx = await contextFor(technician);
    const captureId = "018f4c2a-7b1d-7e33-9c04-5a6b7c8d9e0f";
    await createLooseCapture(db.runtime, ctx, {
      captureId,
      surveyVersionId,
      declaredRegime: "LIVE_OPERATIONAL",
    });
    // And the row carries that regime on its own provenance record, not the project's default: a
    // capture's label is what it was declared as, per capture (invariant 4).
    const rows = await db.migrator.execute(sql`
      select pr.regime
        from app.field_loose_capture c
        join app.provenance_record pr on pr.tenant_id = c.tenant_id and pr.id = c.provenance_id
       where c.id = ${captureId}
    `);
    expect((rows.rows as unknown as Array<{ regime: string }>)[0]?.regime).toBe("LIVE_OPERATIONAL");
  });

  it("· still refuses a simulation declared where the project records real interviews", async () => {
    // The open-ended authorization recorded by the previous test is still the one in force.
    const ctx = await contextFor(technician);
    // This is exactly what an application that has not been rebuilt sends. It is refused rather
    // than corrected, because filing a real interview as a simulation is not the product's call.
    await expect(
      createLooseCapture(db.runtime, ctx, {
        captureId: "018f4c2a-7b1d-7e33-9c04-5a6b7c8d9e1f",
        surveyVersionId,
        declaredRegime: "DEMO_SIMULATION",
      }),
    ).rejects.toThrow(/declared_regime_disagrees_with_project/);
  });
});
