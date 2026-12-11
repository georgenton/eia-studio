import { randomUUID } from "node:crypto";

import { appSchema, fieldSchema } from "@eia/db";
import { PermissionDenied, type SessionUser } from "@eia/domain";
import {
  FIELD_PACK_SCHEMA_VERSION,
  FIELD_SYNC_PROTOCOL_VERSION,
  type SyncCommand,
} from "@eia/field-sync-contract";
import {
  createAssignment,
  createCampaign,
  createParcelWithGeometry,
  createProjectMembership,
  createProvenanceRecord,
  createPublishedSurvey,
  createSpatialDatasetVersion,
  createTenantMembership,
  createUser,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  setTenantCapability,
  type SeededQuestionnaire,
  type TwoTenantWorld,
} from "@eia/testing";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildFieldPack,
  buildRequestContext,
  processSyncCommands,
  pullFieldChanges,
  submitSurveyInstance,
} from "../src/index";

/**
 * EIA Field's server half, against a real database.
 *
 * Everything here exists to check one sentence: **the same command, sent any number of times,
 * produces one result and one set of rows.** A phone in a valley retries; a technician taps twice;
 * an application is killed between a request and its answer. None of those may become two visits,
 * two responses or two sets of answers in a study.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;
let technician: { id: string; email: string; membershipId: string };
let otherTechnician: { id: string; email: string; membershipId: string };
let survey: SeededQuestionnaire;
let campaignId: string;
let assignmentId: string;
let otherAssignmentId: string;
let prov: string;
let datasetVersionId: string;

const CAPABILITIES = ["core.projects", "gis.maps", "gis.parcels", "field.surveys"] as const;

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

let sequence = 0;
function command(
  type: SyncCommand["type"],
  payload: Record<string, unknown>,
  over: { commandId?: string; deviceRevision?: number } = {},
): SyncCommand {
  sequence += 1;
  return {
    commandId: over.commandId ?? randomUUID(),
    protocolVersion: FIELD_SYNC_PROTOCOL_VERSION,
    deviceRevision: over.deviceRevision ?? sequence,
    occurredAt: new Date().toISOString(),
    appVersion: "0.1.0",
    packSchemaVersion: FIELD_PACK_SCHEMA_VERSION,
    type,
    payload,
  } as SyncCommand;
}

const COMPLETE_ANSWERS = {
  has_concern: { kind: "boolean" as const, value: true },
};

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  for (const key of CAPABILITIES) {
    await setTenantCapability(db.migrator, {
      tenantId: w.tenantA.id,
      key,
      entitled: true,
      enabled: true,
    });
  }

  const make = async (label: string) => {
    const user = await createUser(db.migrator, label);
    const tenantMembership = await createTenantMembership(db.migrator, {
      tenantId: w.tenantA.id,
      userId: user.id,
      role: "MEMBER",
    });
    const membership = await createProjectMembership(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      tenantMembershipId: tenantMembership.id,
      role: "FIELD_TECHNICIAN",
    });
    return { ...user, membershipId: membership.id };
  };
  technician = await make("field-tech-a");
  otherTechnician = await make("field-tech-b");

  prov = (
    await createProvenanceRecord(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      regime: "DEMO_SIMULATION",
    })
  ).id;

  survey = await createPublishedSurvey(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov,
    translations: {
      locale: "en",
      questions: {
        tenure_category: { prompt: "Relationship to the parcel?" },
        has_concern: { prompt: "Do you have any concern?" },
      },
      options: { owner_occupier: "Owner-occupier" },
    },
  });

  const dataset = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov,
  });
  datasetVersionId = dataset.id;
  const parcelA = await createParcelWithGeometry(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    datasetVersionId: dataset.id,
    provenanceId: prov,
    parcelCode: "001",
  });
  const parcelB = await createParcelWithGeometry(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    datasetVersionId: dataset.id,
    provenanceId: prov,
    parcelCode: "002",
  });

  const campaign = await createCampaign(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov,
    surveyVersionId: survey.versionId,
    // The channel that declares offline support; this whole suite is about that claim.
    captureChannel: "EIA_FIELD_MOBILE",
  });
  campaignId = campaign.id;

  assignmentId = (
    await createAssignment(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      campaignId,
      parcelId: parcelA.parcelId,
      assigneeMembershipId: technician.membershipId,
      assigneeUserId: technician.id,
    })
  ).id;
  otherAssignmentId = (
    await createAssignment(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      campaignId,
      parcelId: parcelB.parcelId,
      assigneeMembershipId: otherTechnician.membershipId,
      assigneeUserId: otherTechnician.id,
    })
  ).id;
});

afterAll(() => db.close());

async function countVisits(): Promise<number> {
  const rows = await db.migrator.execute(
    sql`select count(*)::int as n from app.field_visit where assignment_id = ${assignmentId}`,
  );
  return (rows.rows[0] as { n: number }).n;
}

async function countInstances(): Promise<number> {
  const rows = await db.migrator.execute(
    sql`select count(*)::int as n from app.survey_instance where assignment_id = ${assignmentId}`,
  );
  return (rows.rows[0] as { n: number }).n;
}

async function countInstancesFor(assignment: string): Promise<number> {
  const rows = await db.migrator.execute(
    sql`select count(*)::int as n from app.survey_instance where assignment_id = ${assignment}::uuid`,
  );
  return (rows.rows[0] as { n: number }).n;
}

async function countAnswers(): Promise<number> {
  const rows = await db.migrator.execute(sql`
    select count(*)::int as n from app.survey_answer a
      join app.survey_instance si on si.id = a.instance_id
     where si.assignment_id = ${assignmentId}
  `);
  return (rows.rows[0] as { n: number }).n;
}

describe("the Field Pack a technician downloads", () => {
  it("carries their own assignments and nobody else's", async () => {
    const ctx = await contextFor(technician);
    const response = await buildFieldPack(db.runtime, ctx, {
      sessionExpiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      technician: { email: technician.email, name: null },
    });
    expect(response.kind).toBe("pack");
    if (response.kind !== "pack") return;

    expect(response.pack.assignments.map((a) => a.id)).toEqual([assignmentId]);
    expect(response.pack.assignments.map((a) => a.id)).not.toContain(otherAssignmentId);
    expect(response.pack.technician.userId).toBe(technician.id);
    expect(response.pack.campaign.surveyVersion.status).toBe("PUBLISHED");
  });

  it("carries the questionnaire and the parcel context, and no owner or geometry", async () => {
    const ctx = await contextFor(technician);
    const response = await buildFieldPack(db.runtime, ctx, {
      sessionExpiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      technician: { email: technician.email, name: null },
    });
    if (response.kind !== "pack") throw new Error("expected a pack");

    expect(response.pack.campaign.surveyVersion.questions.length).toBeGreaterThan(0);
    const parcel = response.pack.assignments[0]!.parcel;
    expect(Object.keys(parcel).sort()).toEqual([
      "chainageLabel",
      "parcelCode",
      "parcelId",
      "sectorLabel",
      "side",
    ]);
    // No geometry anywhere: a technician is told which parcel to visit, not its shape.
    const serialised = JSON.stringify(response.pack).toLowerCase();
    for (const forbidden of ["geometry", "coordinates", "latitude", "longitude"]) {
      expect(serialised, forbidden).not.toContain(forbidden);
    }
    // And nothing about a person. Asserted over the parcel context rather than over the whole
    // document, because the questionnaire's own option codes legitimately include words like
    // `owner_occupier` — an answer a household gives, not an owner's identity.
    expect(JSON.stringify(parcel).toLowerCase()).not.toMatch(/owner|propietario|name|nombre/);
  });

  it("carries both languages of the one questionnaire", async () => {
    const ctx = await contextFor(technician);
    const response = await buildFieldPack(db.runtime, ctx, {
      sessionExpiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      technician: { email: technician.email, name: null },
    });
    if (response.kind !== "pack") throw new Error("expected a pack");

    const questions = response.pack.campaign.surveyVersion.questions;
    const tenure = questions.find((q) => q.code === "tenure_category");
    expect(tenure?.prompt).toBe("¿Relación con el predio?");
    expect(tenure?.translations.en?.prompt).toBe("Relationship to the parcel?");
    expect(tenure?.translations.en?.options.owner_occupier).toBe("Owner-occupier");

    // The codes are the same in both languages, because they are what an answer points at. A pack
    // that shipped an English question under an English code would produce answers no Spanish
    // reader of the study could join back to anything.
    expect(questions.map((q) => q.code)).toEqual([
      "tenure_category",
      "has_concern",
      "services_present",
    ]);

    // A question nobody translated keeps its Spanish wording rather than disappearing from the
    // English questionnaire: a missing translation is a gap in the wording, never a gap in the form.
    const services = questions.find((q) => q.code === "services_present");
    expect(services?.translations.en).toBeUndefined();
    expect(services?.prompt).toBe("¿Qué servicios hay en el sector?");
  });

  it("stamps a window that cannot outlive the session behind it", async () => {
    const ctx = await contextFor(technician);
    const sessionExpiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const response = await buildFieldPack(db.runtime, ctx, {
      sessionExpiresAt,
      technician: { email: technician.email, name: null },
    });
    if (response.kind !== "pack") throw new Error("expected a pack");
    expect(new Date(response.pack.validity.expiresAt).getTime()).toBe(sessionExpiresAt.getTime());
  });
});

describe("the same command, sent twice", () => {
  it("starts one visit, whatever the device does", async () => {
    const ctx = await contextFor(technician);
    const start = command("visit.start", {
      assignmentId,
      location: null,
      locationOutcome: "denied",
    });

    const first = await processSyncCommands(db.runtime, ctx, [start]);
    expect(first.results[0]!.outcome).toBe("applied");
    const visitId = first.results[0]!.visitId;
    expect(visitId).toBeTruthy();

    const second = await processSyncCommands(db.runtime, ctx, [start]);
    expect(second.results[0]!.outcome).toBe("duplicate");
    // The replayed answer is the stored one, so the device learns the same visit id.
    expect(second.results[0]!.visitId).toBe(visitId);
    expect(await countVisits()).toBe(1);
  });

  it("creates one response and one set of answers", async () => {
    const ctx = await contextFor(technician);
    const submit = command("survey.submit", {
      assignmentId,
      visitId: null,
      surveyVersionId: survey.versionId,
      answers: COMPLETE_ANSWERS,
    });

    const first = await processSyncCommands(db.runtime, ctx, [submit]);
    expect(first.results[0]!.outcome).toBe("applied");
    expect(first.results[0]!.instanceStatus).toBe("SUBMITTED");
    const answersAfterFirst = await countAnswers();

    const again = await processSyncCommands(db.runtime, ctx, [submit]);
    expect(again.results[0]!.outcome).toBe("duplicate");
    expect(again.results[0]!.instanceId).toBe(first.results[0]!.instanceId);

    expect(await countInstances()).toBe(1);
    expect(await countAnswers()).toBe(answersAfterFirst);
  });

  it("a whole batch replayed changes nothing at all", async () => {
    const ctx = await contextFor(technician);
    const before = {
      visits: await countVisits(),
      instances: await countInstances(),
      answers: await countAnswers(),
    };
    const batch = [
      command("visit.start", { assignmentId, location: null, locationOutcome: "denied" }),
      command("survey.submit", {
        assignmentId,
        visitId: null,
        surveyVersionId: survey.versionId,
        answers: COMPLETE_ANSWERS,
      }),
    ];
    await processSyncCommands(db.runtime, ctx, batch);
    await processSyncCommands(db.runtime, ctx, batch);
    await processSyncCommands(db.runtime, ctx, batch);

    expect(await countVisits()).toBe(before.visits);
    expect(await countInstances()).toBe(before.instances);
    expect(await countAnswers()).toBe(before.answers);
  });
});

describe("ordering and obsolete intents", () => {
  it("a draft arriving behind its own submit is superseded, not an error for ever", async () => {
    const ctx = await contextFor(technician);
    // The response for this assignment is already SUBMITTED by the tests above.
    const late = command("survey.upsert_draft", {
      assignmentId,
      visitId: null,
      surveyVersionId: survey.versionId,
      answers: { has_concern: { kind: "boolean", value: false } },
    });
    const result = await processSyncCommands(db.runtime, ctx, [late]);
    expect(result.results[0]!.outcome).toBe("superseded");

    // And the submitted answers were not overwritten.
    const rows = await db.migrator.execute(sql`
      select a.boolean_value from app.survey_answer a
        join app.survey_instance si on si.id = a.instance_id
        join app.survey_question q on q.id = a.question_id
       where si.assignment_id = ${assignmentId} and q.code = 'has_concern'
    `);
    expect((rows.rows[0] as { boolean_value: boolean }).boolean_value).toBe(true);
  });

  it("an older revision arriving after a newer one is refused rather than applied backwards", async () => {
    // A second assignment, so this starts from a clean draft state.
    const ctx = await contextFor(otherTechnician);
    const newer = command(
      "survey.upsert_draft",
      {
        assignmentId: otherAssignmentId,
        visitId: null,
        surveyVersionId: survey.versionId,
        answers: { has_concern: { kind: "boolean", value: true } },
      },
      { deviceRevision: 5 },
    );
    const older = command(
      "survey.upsert_draft",
      {
        assignmentId: otherAssignmentId,
        visitId: null,
        surveyVersionId: survey.versionId,
        answers: { has_concern: { kind: "boolean", value: false } },
      },
      { deviceRevision: 2 },
    );

    expect((await processSyncCommands(db.runtime, ctx, [newer])).results[0]!.outcome).toBe(
      "applied",
    );
    expect((await processSyncCommands(db.runtime, ctx, [older])).results[0]!.outcome).toBe(
      "superseded",
    );

    const rows = await db.migrator.execute(sql`
      select a.boolean_value from app.survey_answer a
        join app.survey_instance si on si.id = a.instance_id
        join app.survey_question q on q.id = a.question_id
       where si.assignment_id = ${otherAssignmentId} and q.code = 'has_concern'
    `);
    expect((rows.rows[0] as { boolean_value: boolean }).boolean_value).toBe(true);
  });
});

describe("conflicts preserve the technician's work", () => {
  it("another technician's assignment is refused, and does not confirm it exists", async () => {
    const ctx = await contextFor(technician);
    const stolen = command("survey.upsert_draft", {
      assignmentId: otherAssignmentId,
      visitId: null,
      surveyVersionId: survey.versionId,
      answers: COMPLETE_ANSWERS,
    });
    const result = await processSyncCommands(db.runtime, ctx, [stolen]);
    expect(result.results[0]!.outcome).toBe("conflict");
    expect(result.results[0]!.conflictReason).toBe("assignment_reassigned");
    expect(result.results[0]!.message).toContain("conservó");
  });

  it("a questionnaire that moved on the server is a conflict, never a reinterpretation", async () => {
    const ctx = await contextFor(technician);
    const stale = command("survey.upsert_draft", {
      assignmentId,
      visitId: null,
      surveyVersionId: randomUUID(),
      answers: COMPLETE_ANSWERS,
    });
    const result = await processSyncCommands(db.runtime, ctx, [stale]);
    expect(result.results[0]!.outcome).toBe("conflict");
    expect(result.results[0]!.conflictReason).toBe("survey_version_changed");
  });

  /**
   * A retry replays the answer. The *same* answer.
   *
   * This used to expect `duplicate` on the second attempt, and that was the bug rather than the
   * contract. `duplicate` is a success word: the device's `SETTLED` list is
   * `applied | duplicate | superseded`, so a settled `media.declare` runs `acknowledgeMedia` and
   * the next sweep deletes the photograph's local file. A refusal whose response was lost came
   * back as a confirmation, and the only copy of a photograph the server had never stored was
   * thrown away by the device that held it.
   *
   * So `duplicate` is now reserved for what it means: the work *was* done, do not do it twice.
   */
  it("a conflict replayed is still a conflict, not a duplicate", async () => {
    const ctx = await contextFor(technician);
    const stolen = command("visit.start", {
      assignmentId: otherAssignmentId,
      location: null,
      locationOutcome: "denied",
    });
    const first = await processSyncCommands(db.runtime, ctx, [stolen]);
    const second = await processSyncCommands(db.runtime, ctx, [stolen]);
    expect(first.results[0]!.outcome).toBe("conflict");
    expect(second.results[0]!.outcome).toBe("conflict");
    expect(second.results[0]!.conflictReason).toBe(first.results[0]!.conflictReason);
    expect(second.results[0]!.message).toBe(first.results[0]!.message);
  });

  /**
   * The other direction, which must keep working: an acceptance whose response was lost.
   *
   * The device never heard "applied", retries with the same `commandId`, and must be told the work
   * is already done — once, without a second row.
   */
  it("an acceptance replayed is a duplicate, and writes nothing twice", async () => {
    const ctx = await contextFor(technician);
    const start = command("visit.start", {
      assignmentId,
      location: null,
      locationOutcome: "denied",
    });
    const first = await processSyncCommands(db.runtime, ctx, [start]);
    expect(first.results[0]!.outcome).toBe("applied");

    const second = await processSyncCommands(db.runtime, ctx, [start]);
    expect(second.results[0]!.outcome).toBe("duplicate");
    expect(second.results[0]!.visitId).toBe(first.results[0]!.visitId);

    const visits = await db.migrator.execute(
      sql`select count(*)::int as n from app.field_visit where assignment_id = ${assignmentId}`,
    );
    expect((visits.rows[0] as unknown as { n: number }).n).toBe(1);
  });
});

describe("a pull tells a technician what moved", () => {
  it("names the assignments that are no longer theirs without deleting anything", async () => {
    const ctx = await contextFor(technician);
    const response = await pullFieldChanges(db.runtime, ctx, {
      knownAssignmentIds: [assignmentId, otherAssignmentId],
      sessionExpiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
    });
    expect(response).not.toBeNull();
    expect(response!.assignments.map((a) => a.id)).toEqual([assignmentId]);
    // The one the device holds but the server no longer sends: the device marks it, never deletes.
    expect(response!.revokedAssignmentIds).toEqual([otherAssignmentId]);
    expect(response!.surveyVersionId).toBe(survey.versionId);
  });

  it("renews the offline window on the session's own terms", async () => {
    const ctx = await contextFor(technician);
    const sessionExpiresAt = new Date(Date.now() + 3 * 60 * 60 * 1000);
    const response = await pullFieldChanges(db.runtime, ctx, {
      knownAssignmentIds: [],
      sessionExpiresAt,
    });
    expect(new Date(response!.validity.expiresAt).getTime()).toBe(sessionExpiresAt.getTime());
  });
});

describe("isolation", () => {
  it("a technician of another tenant cannot even build a context for this project", async () => {
    const outsider = await createUser(db.migrator, "field-outsider");
    const tenantMembership = await createTenantMembership(db.migrator, {
      tenantId: w.tenantB.id,
      userId: outsider.id,
      role: "MEMBER",
    });
    await createProjectMembership(db.migrator, {
      tenantId: w.tenantB.id,
      projectId: w.projectZ.id,
      tenantMembershipId: tenantMembership.id,
      role: "FIELD_TECHNICIAN",
    });
    const refused = await (async () => {
      try {
        await contextFor(outsider);
        return null;
      } catch (error) {
        return error;
      }
    })();
    expect(refused).toBeInstanceOf(PermissionDenied);
  });

  it("receipts are the caller's own, and cannot be read across a technician", async () => {
    const ctx = await contextFor(otherTechnician);
    const visible = await db.runtime.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${w.tenantA.id}, true)`);
      await tx.execute(sql`select set_config('app.project_id', ${w.projectX.id}, true)`);
      await tx.execute(sql`select set_config('app.user_id', ${ctx.userId}, true)`);
      const rows = await tx
        .select({ id: fieldSchema.fieldSyncReceipt.id })
        .from(fieldSchema.fieldSyncReceipt)
        .where(
          and(
            eq(fieldSchema.fieldSyncReceipt.tenantId, w.tenantA.id),
            eq(fieldSchema.fieldSyncReceipt.userId, technician.id),
          ),
        );
      return rows.length;
    });
    expect(visible).toBe(0);
  });

  it("a receipt cannot be rewritten to change what a retry will be told", async () => {
    const rows = await db.migrator.execute(sql`select id from app.field_sync_receipt limit 1`);
    const id = (rows.rows[0] as { id: string }).id;
    const refused = await (async () => {
      try {
        await db.migrator.execute(
          sql`update app.field_sync_receipt set outcome = 'applied' where id = ${id}`,
        );
        return null;
      } catch (error) {
        return error;
      }
    })();
    const cause = (refused as { cause?: { message?: string } } | null)?.cause;
    expect(`${String(refused)} ${cause?.message ?? ""}`).toMatch(/field_sync_receipt_immutable/);
  });
});

describe("what a technician may not do", () => {
  it("cannot read the project's other work: the pack is the whole of their view", async () => {
    const ctx = await contextFor(technician);
    expect(ctx.permissions.has("field.responses.read")).toBe(false);
    expect(ctx.permissions.has("field.read")).toBe(false);
    expect(ctx.permissions.has("social.read")).toBe(false);
    expect(ctx.permissions.has("quality.read")).toBe(false);
    expect(ctx.permissions.has("portal.preview")).toBe(false);
  });

  it("the provenance of everything captured says what it is", async () => {
    const rows = await db.migrator.execute(sql`
      select distinct p.regime
        from app.survey_instance si
        join app.provenance_record p on p.id = si.provenance_id
       where si.assignment_id = ${assignmentId}
    `);
    expect(rows.rows.map((row) => (row as { regime: string }).regime)).toEqual(["DEMO_SIMULATION"]);
  });
});

void appSchema;

/**
 * Two devices, one assignment, and the question the server could not previously answer: is this a
 * retry, or a different interview?
 *
 * An independent review found that `submitSurveyInstance` returned `alreadySubmitted` as soon as
 * it saw a SUBMITTED instance, **before looking at the answers that had just arrived**. The sync
 * layer turned that into `applied` + `SUBMITTED`, so the second technician's capture was dropped
 * and their phone said it had been delivered. Reproduced here end to end against PostgreSQL,
 * through the real command channel.
 */
describe("a second device submitting the same assignment", () => {
  /*
   * Its own questionnaire and campaign, so the shared fixture — which several suites assert the
   * exact question list of, correctly, because a published version is frozen — is untouched.
   */
  let priceVersionId: string;
  let priceCampaignId: string;
  let serial = 1;

  const price = (value: number) => ({
    tenure_category: { kind: "option" as const, optionCode: "owner_occupier" },
    has_concern: { kind: "boolean" as const, value: true },
    price_per_m2: { kind: "number" as const, value },
  });

  beforeAll(async () => {
    const priced = await createPublishedSurvey(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      versionLabel: "precio-v1",
      numericCode: "price_per_m2",
    });
    priceVersionId = priced.versionId;
    priceCampaignId = (
      await createCampaign(db.migrator, {
        tenantId: w.tenantA.id,
        projectId: w.projectX.id,
        provenanceId: prov,
        surveyVersionId: priced.versionId,
        status: "ACTIVE",
      })
    ).id;
  });

  async function freshAssignment(): Promise<string> {
    const parcel = await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      datasetVersionId,
      provenanceId: prov,
      parcelCode: `9${String(serial++).padStart(2, "0")}`,
    });
    const created = await createAssignment(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      campaignId: priceCampaignId,
      parcelId: parcel.parcelId,
      assigneeMembershipId: technician.membershipId,
      assigneeUserId: technician.id,
    });
    return created.id;
  }

  async function storedPrice(instanceId: string): Promise<number | null> {
    const rows = await db.migrator.execute(sql`
      select a.number_value
        from app.survey_answer a
        join app.survey_question q on q.tenant_id = a.tenant_id and q.id = a.question_id
       where a.instance_id = ${instanceId} and q.code = 'price_per_m2'
    `);
    const first = rows.rows[0] as { number_value: string | null } | undefined;
    return first?.number_value == null ? null : Number(first.number_value);
  }

  const submit = (assignment: string, answers: Record<string, unknown>, over = {}) =>
    command(
      "survey.submit",
      { assignmentId: assignment, visitId: null, surveyVersionId: priceVersionId, answers },
      over,
    );

  it("the mandatory scenario: 100 stored, 250 arriving from the second phone", async () => {
    const ctx = await contextFor(technician);
    const assignment = await freshAssignment();

    // Phone A, offline, captures 100 and reaches signal first.
    const a = await processSyncCommands(db.runtime, ctx, [submit(assignment, price(100))]);
    expect(a.results[0]!.outcome).toBe("applied");
    expect(a.results[0]!.instanceStatus).toBe("SUBMITTED");
    const instanceId = a.results[0]!.instanceId!;
    expect(await storedPrice(instanceId)).toBe(100);

    // Phone B, same technician, same assignment, a different interview, its own commandId.
    const b = await processSyncCommands(db.runtime, ctx, [submit(assignment, price(250))]);

    // Before the fix this was `applied` + `SUBMITTED`, and 250 vanished without a trace.
    expect(b.results[0]!.outcome).toBe("conflict");
    expect(b.results[0]!.conflictReason).toBe("submitted_server_side");
    expect(b.results[0]!.message).toMatch(/otro dispositivo/i);

    // The first interview is untouched, and the second was written nowhere.
    expect(await storedPrice(instanceId)).toBe(100);
  });

  it("a genuine retry — same command, same answers — is still answered as already done", async () => {
    const ctx = await contextFor(technician);
    const assignment = await freshAssignment();
    const once = submit(assignment, price(100));
    await processSyncCommands(db.runtime, ctx, [once]);
    const again = await processSyncCommands(db.runtime, ctx, [once]);
    expect(again.results[0]!.outcome).toBe("duplicate");
  });

  it("a new commandId with equivalent answers is a retry, not a conflict", async () => {
    // What a reinstall produces: the work is unchanged but the command id is new, so the receipt
    // cannot answer it. Content is what decides — including the order the keys arrive in.
    const ctx = await contextFor(technician);
    const assignment = await freshAssignment();
    await processSyncCommands(db.runtime, ctx, [submit(assignment, price(100))]);
    const other = await processSyncCommands(db.runtime, ctx, [
      submit(assignment, {
        price_per_m2: { kind: "number" as const, value: 100.0 },
        has_concern: { kind: "boolean" as const, value: true },
        tenure_category: { kind: "option" as const, optionCode: "owner_occupier" },
      }),
    ]);
    expect(other.results[0]!.outcome).toBe("applied");
    expect(other.results[0]!.instanceStatus).toBe("SUBMITTED");
  });

  it("a higher device revision does not entitle a phone to overwrite a filed interview", async () => {
    const ctx = await contextFor(technician);
    const assignment = await freshAssignment();
    await processSyncCommands(db.runtime, ctx, [
      submit(assignment, price(100), { deviceRevision: 1 }),
    ]);
    const later = await processSyncCommands(db.runtime, ctx, [
      submit(assignment, price(250), { deviceRevision: 9 }),
    ]);
    expect(later.results[0]!.outcome).toBe("conflict");
    expect(later.results[0]!.conflictReason).toBe("submitted_server_side");
  });

  it("an answer dropped on the second device is a different interview, not a retry", async () => {
    // Absence is content: a phone that lost the optional answer is not sending the same thing.
    const ctx = await contextFor(technician);
    const assignment = await freshAssignment();
    await processSyncCommands(db.runtime, ctx, [submit(assignment, price(100))]);
    const partial = await processSyncCommands(db.runtime, ctx, [
      submit(assignment, {
        tenure_category: { kind: "option" as const, optionCode: "owner_occupier" },
        has_concern: { kind: "boolean" as const, value: true },
      }),
    ]);
    expect(partial.results[0]!.outcome).toBe("conflict");
  });
});

describe("a capture says where it came from", () => {
  /*
   * A provenance record whose method reads "Captura web de EIA Studio" for work a technician did
   * on a phone, in a valley, with no signal, is simply false — and provenance is the one place in
   * this product where a convenient wording is the whole defect. The regime was always derived
   * from the campaign and was never wrong; the words beside it were written for the only channel
   * that existed when they were written, and said "web" for every capture ever since.
   *
   * Each case takes its **own** assignment. Sharing the suite's one would have these tests pass
   * or fail according to what ran before them, which is how a regression test stops being one.
   */
  let serial = 0;
  let liveSurvey: SeededQuestionnaire | null = null;
  async function ownAssignment(options: { live?: boolean } = {}): Promise<string> {
    const parcel = await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      datasetVersionId,
      provenanceId: prov,
      parcelCode: `8${String(serial++).padStart(2, "0")}`,
    });
    /*
     * A campaign whose provenance is `LIVE_OPERATIONAL`, so the "is this a simulation?" branch is
     * actually taken. The rest of this suite runs on a demonstration campaign, and a test that
     * only ever sees the demo branch could not fail if a live capture were called synthetic —
     * which is the whole thing being guarded here.
     */
    let campaign = campaignId;
    if (options.live === true) {
      const liveProv = await createProvenanceRecord(db.migrator, {
        tenantId: w.tenantA.id,
        projectId: w.projectX.id,
        regime: "LIVE_OPERATIONAL",
      });
      /*
       * Its own questionnaire, because a project may hold only one ACTIVE campaign per
       * instrument (migration 0065) — the same rule that refuses a second live campaign in
       * the product, and one a test has no business working around.
       */
      liveSurvey = await createPublishedSurvey(db.migrator, {
        tenantId: w.tenantA.id,
        projectId: w.projectX.id,
        provenanceId: prov,
        versionLabel: `real-${serial}`,
      });
      campaign = (
        await createCampaign(db.migrator, {
          tenantId: w.tenantA.id,
          projectId: w.projectX.id,
          provenanceId: liveProv.id,
          surveyVersionId: liveSurvey.versionId,
          status: "ACTIVE",
          captureChannel: "EIA_FIELD_MOBILE",
          name: `Campaña real ${serial}`,
        })
      ).id;
    }
    const created = await createAssignment(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      campaignId: campaign,
      parcelId: parcel.parcelId,
      assigneeMembershipId: technician.membershipId,
      assigneeUserId: technician.id,
    });
    return created.id;
  }

  it("records a phone capture as the phone, never as the browser", async () => {
    const ctx = await contextFor(technician);
    const own = await ownAssignment();
    const start = await processSyncCommands(db.runtime, ctx, [
      command("visit.start", { assignmentId: own, location: null, locationOutcome: "denied" }),
    ]);
    expect(start.results[0]!.outcome).toBe("applied");

    const rows = await db.migrator.execute(sql`
      select pr.method, pr.note
      from app.field_visit v
      join app.provenance_record pr on pr.tenant_id = v.tenant_id and pr.id = v.provenance_id
      where v.tenant_id = ${w.tenantA.id} and v.id = ${start.results[0]!.visitId}
    `);
    const visit = rows.rows[0] as unknown as { method: string; note: string };

    expect(visit.method).toContain("EIA Field");
    expect(visit.method).not.toContain("web");
    expect(visit.method).not.toContain("navegador");
    expect(visit.note).toContain("el dispositivo");
    expect(visit.note).not.toContain("navegador");
  });

  it("does not call a live capture a simulation", async () => {
    const ctx = await contextFor(technician);
    const own = await ownAssignment({ live: true });
    await processSyncCommands(db.runtime, ctx, [
      command("visit.start", { assignmentId: own, location: null, locationOutcome: "denied" }),
    ]);
    const sent = await processSyncCommands(db.runtime, ctx, [
      command("survey.upsert_draft", {
        assignmentId: own,
        visitId: null,
        surveyVersionId: liveSurvey!.versionId,
        answers: COMPLETE_ANSWERS,
      }),
    ]);
    expect(sent.results[0]!.outcome).toBe("applied");

    const rows = await db.migrator.execute(sql`
      select pr.method, pr.note, pr.regime
      from app.survey_instance i
      join app.provenance_record pr on pr.tenant_id = i.tenant_id and pr.id = i.provenance_id
      where i.tenant_id = ${w.tenantA.id} and i.id = ${sent.results[0]!.instanceId}
    `);
    const instance = rows.rows[0] as unknown as {
      method: string;
      note: string;
      regime: string;
    };

    expect(instance.method).toContain("EIA Field");
    expect(instance.method).not.toContain("canal web");
    /*
     * This fixture's campaign is not a demonstration, so neither the regime nor the words beside
     * it may say it is. A note claiming synthetic data over a real household's answers is the
     * failure invariant 4 exists to prevent, pointing the other way.
     */
    expect(instance.regime).not.toBe("DEMO_SIMULATION");
    expect(instance.note).not.toContain("sintéticos");
    expect(instance.note).not.toContain("demostración");
  });
});

/*
 * The case the audit asked about last: the response was already filed **from the browser**, and
 * the phone — which was offline and knew nothing about it — files the same assignment later.
 *
 * Both halves matter. The same answers are a legitimate retry across two channels and must settle
 * quietly; different answers are two different interviews about one household, and the one already
 * recorded is the one that stands. Neither is decided by the phone's clock, by its local revision
 * number or by the wording of a message: `sameAnswerContent` compares the answers themselves.
 */
describe("a response filed from the browser, then from a phone", () => {
  async function freshAssignment(): Promise<string> {
    const parcel = await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      datasetVersionId,
      provenanceId: prov,
      parcelCode: `WEB-${randomUUID().slice(0, 8)}`,
    });
    const created = await createAssignment(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      campaignId,
      parcelId: parcel.parcelId,
      assigneeMembershipId: technician.membershipId,
      assigneeUserId: technician.id,
    });
    return created.id;
  }

  it("settles a phone that sends the same answers the browser already filed", async () => {
    const ctx = await contextFor(technician);
    const assignment = await freshAssignment();

    const web = await submitSurveyInstance(
      db.runtime,
      ctx,
      { assignmentId: assignment, visitId: null, answers: COMPLETE_ANSWERS },
      "NATIVE_WEB",
    );
    expect(web.status).toBe("SUBMITTED");

    const phone = await processSyncCommands(db.runtime, ctx, [
      command("survey.submit", {
        assignmentId: assignment,
        visitId: null,
        surveyVersionId: survey.versionId,
        answers: COMPLETE_ANSWERS,
      }),
    ]);

    expect(phone.results[0]!.outcome).not.toBe("conflict");
    expect(phone.results[0]!.instanceId).toBe(web.instanceId);
    expect(await countInstancesFor(assignment)).toBe(1);
  });

  it("refuses to overwrite it when the phone's answers differ, and keeps the first", async () => {
    const ctx = await contextFor(technician);
    const assignment = await freshAssignment();

    const web = await submitSurveyInstance(
      db.runtime,
      ctx,
      {
        assignmentId: assignment,
        visitId: null,
        answers: { has_concern: { kind: "boolean" as const, value: true } },
      },
      "NATIVE_WEB",
    );

    const phone = await processSyncCommands(db.runtime, ctx, [
      command("survey.submit", {
        assignmentId: assignment,
        visitId: null,
        surveyVersionId: survey.versionId,
        answers: { has_concern: { kind: "boolean" as const, value: false } },
      }),
    ]);

    expect(phone.results[0]!.outcome).toBe("conflict");
    expect(phone.results[0]!.conflictReason).toBe("submitted_server_side");

    // The interview that was already recorded is untouched, and there is still only one.
    expect(await countInstancesFor(assignment)).toBe(1);
    const stored = await db.migrator.execute(sql`
      select sa.boolean_value
        from app.survey_answer sa
       where sa.instance_id = ${web.instanceId}::uuid
    `);
    expect(stored.rows.map((r) => (r as { boolean_value: boolean }).boolean_value)).toEqual([true]);
  });
});
