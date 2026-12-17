import { randomUUID } from "node:crypto";

import { type SessionUser } from "@eia/domain";
import {
  FIELD_PACK_SCHEMA_VERSION,
  FIELD_PACK_SCHEMA_VERSION_V4,
  FIELD_SYNC_PROTOCOL_VERSION,
  FIELD_SYNC_PROTOCOL_VERSION_V4,
  workPackSchema,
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
  type TwoTenantWorld,
} from "@eia/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildFieldPack,
  buildRequestContext,
  buildWorkPack,
  createMemoryStorage,
  createSocializationEvent,
  createUploadIntent,
  finalizeUpload,
  generateInvitations,
  processWorkSyncCommands,
  pullWorkChanges,
  readProjectDataGeneration,
  rotateProjectDataGeneration,
  reassignInvitation,
  resolveFieldScope,
  resolveFieldWorkScope,
} from "../src/index";
/**
 * A push from an application that **declares which base it was minted against** (TD-166), which is
 * what every build this operation hands out does.
 *
 * The tests about command semantics go through here. The tests about the token itself — further
 * down, under «the generation token» — call the use-case directly, because what they are checking
 * is exactly what this helper fills in.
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
 * Protocol v4, and the v3 it must not break (block 3, §G–§K).
 *
 * The question the whole version exists for is in the first describe: **a project whose survey
 * campaign is closed, with invitations still to deliver, is a project a technician must be able
 * to work in.** v3 cannot express it — its pack requires a campaign — so it answers
 * `no_active_campaign` and the device has nothing to do. Everything else here follows from that.
 */
const db = getTestDatabase();
const storage = createMemoryStorage();
let w: TwoTenantWorld;
/** The published questionnaire of project X, so a test can name the version the cut kept. */
let surveyVersionX: string;

type Person = { id: string; email: string; membershipId: string };
let specialist: Person;
let technician: Person;
let technicianY: Person;
let prov: string;
let provY: string;
const parcelX: Array<{ parcelId: string }> = [];
let parcelY: { parcelId: string };

const CAPABILITIES = ["core.projects", "gis.maps", "gis.parcels", "field.surveys"] as const;
const SCOPE_X = () => ({ tenantSlug: w.tenantA.slug, projectSlug: w.projectX.slug });

async function contextFor(user: { id: string; email: string }, scope = SCOPE_X()) {
  const sessionUser: SessionUser = {
    subject: user.id,
    email: user.email,
    name: null,
    emailVerified: true,
  };
  return buildRequestContext(db.runtime, { sessionUser, ...scope });
}

const PACK_OPTIONS = {
  sessionExpiresAt: new Date(Date.now() + 24 * 3600 * 1000),
  technician: { email: "tecnico@example.invalid", name: null },
};

async function makePerson(label: string, role: string, projectId: string): Promise<Person> {
  const user = await createUser(db.migrator, label);
  const tenantMembership = await createTenantMembership(db.migrator, {
    tenantId: w.tenantA.id,
    userId: user.id,
    role: "MEMBER",
  });
  const membership = await createProjectMembership(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    tenantMembershipId: tenantMembership.id,
    role: role as never,
  });
  return { ...user, membershipId: membership.id };
}

/** A convocation in project X with one invitation for the technician. */
async function inviteInX(parcelIndex: number): Promise<string> {
  const ctx = await contextFor(specialist);
  const { eventId } = await createSocializationEvent(db.runtime, ctx, {
    title: `Convocatoria ${randomUUID().slice(0, 8)}`,
    purpose: null,
    startsAt: new Date("2026-11-12T14:00:00.000Z"),
    timezone: "America/Guayaquil",
    locationLabel: "Casa comunal",
  });
  await generateInvitations(db.runtime, ctx, {
    eventId,
    parcels: [
      {
        parcelId: parcelX[parcelIndex]!.parcelId,
        assigneeMembershipId: technician.membershipId,
        recipientLabel: null,
      },
    ],
  });
  return eventId;
}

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

  specialist = await makePerson("v4-specialist", "SOCIAL_SPECIALIST", w.projectX.id);
  technician = await makePerson("v4-technician", "FIELD_TECHNICIAN", w.projectX.id);
  // The same person, also a technician in project Y: the multi-project case.
  const tenantMembershipY = await db.migrator.execute<{ id: string }>(sql`
    select id from app.tenant_membership
     where tenant_id = ${w.tenantA.id} and user_id = ${technician.id} limit 1
  `);
  const membershipY = await createProjectMembership(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectY.id,
    tenantMembershipId: tenantMembershipY.rows[0]!.id,
    role: "FIELD_TECHNICIAN",
  });
  technicianY = { ...technician, membershipId: membershipY.id };

  prov = (
    await createProvenanceRecord(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      regime: "DEMO_SIMULATION",
    })
  ).id;
  provY = (
    await createProvenanceRecord(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectY.id,
      regime: "DEMO_SIMULATION",
    })
  ).id;

  const survey = await createPublishedSurvey(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov,
    openTextCode: "concern_text",
    numericCode: "household_size",
  });
  surveyVersionX = survey.versionId;
  const dataset = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov,
  });
  for (const code of ["001", "002"]) {
    parcelX.push(
      await createParcelWithGeometry(db.migrator, {
        tenantId: w.tenantA.id,
        projectId: w.projectX.id,
        datasetVersionId: dataset.id,
        provenanceId: prov,
        parcelCode: code,
      }),
    );
  }
  /*
   * Project X gets a campaign and **no assignment for this technician**: that is the shape the
   * whole version is about — a project where a person's only work is invitations.
   */
  await createCampaign(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov,
    surveyVersionId: survey.versionId,
    captureChannel: "EIA_FIELD_MOBILE",
  });

  // Project Y: a survey campaign with the same technician assigned, so the discovery test has
  // two genuinely different projects to find.
  const surveyY = await createPublishedSurvey(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectY.id,
    provenanceId: provY,
    openTextCode: "concern_text",
    numericCode: "household_size",
  });
  const datasetY = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectY.id,
    provenanceId: provY,
  });
  parcelY = await createParcelWithGeometry(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectY.id,
    datasetVersionId: datasetY.id,
    provenanceId: provY,
    parcelCode: "Y01",
  });
  const campaignY = await createCampaign(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectY.id,
    provenanceId: provY,
    surveyVersionId: surveyY.versionId,
    captureChannel: "EIA_FIELD_MOBILE",
  });
  await createAssignment(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectY.id,
    provenanceId: provY,
    campaignId: campaignY.id,
    parcelId: parcelY.parcelId,
    assigneeMembershipId: technicianY.membershipId,
    assigneeUserId: technician.id,
  });
  await setTenantCapability(db.migrator, {
    tenantId: w.tenantA.id,
    key: "field.surveys",
    entitled: true,
    enabled: true,
  });
}, 300_000);

afterAll(() => db.close());

/* =============================================================================================
 * 15 · 16 — the case v3 cannot express
 * ========================================================================================== */

describe("a project with invitations and no campaign", () => {
  let eventId: string;

  beforeAll(async () => {
    // Project X has a campaign in DRAFT (never activated), so there is no survey work at all.
    eventId = await inviteInX(0);
  });

  it("15 · is a project this technician has work in", async () => {
    const scope = await resolveFieldWorkScope(db.runtime, technician.id);
    const x = scope.projects.find((p) => p.projectSlug === w.projectX.slug);
    expect(x).toBeDefined();
    expect(x?.work).toContain("socialization");
    /*
     * It also reports survey work now, and that is a change of fact rather than a weakened
     * assertion. Until migration 0066 "survey work" meant *an assignment against an active
     * campaign*, and this technician has none — hence the original `not.toContain`. A loose
     * interview needs no campaign and no assignment, so in a project with a published
     * questionnaire this person genuinely can answer one, which is precisely the case the
     * assembly-before-the-cartography scenario is about. Asserting the old absence would now be
     * asserting that the device must not be told about work it can actually do.
     */
    expect(x?.work).toContain("survey");
  });

  it("16 · and produces a valid, operable pack with no survey half at all", async () => {
    const ctx = await contextFor(technician);
    const response = await buildWorkPack(db.runtime, ctx, PACK_OPTIONS);
    expect(response.kind).toBe("pack");
    if (response.kind !== "pack") return;

    expect(response.pack.surveyWork).toBeNull();
    expect(response.pack.socializationWork.invitations).toHaveLength(1);
    expect(response.pack.schemaVersion).toBe(FIELD_PACK_SCHEMA_VERSION_V4);
    expect(response.pack.protocolVersion).toBe(FIELD_SYNC_PROTOCOL_VERSION_V4);
    // The pack satisfies its own contract; `buildWorkPack` parses it, and so does this.
    expect(() => workPackSchema.parse(response.pack)).not.toThrow();

    const invitation = response.pack.socializationWork.invitations[0]!;
    expect(invitation.eventId).toBe(eventId);
    expect(invitation.parcelCode).toBe("001");
    expect(invitation.status).toBe("PENDING");
    expect(invitation.revision).toBeGreaterThan(0);
  });

  it("· and v3, asked the same question, has nothing to offer", async () => {
    /*
     * Not a regression: the honest answer for a protocol whose pack is a campaign and its
     * assignments. This technician has no assignment here — only invitations, which v3 has no
     * vocabulary for — so it answers `no_work` and the device shows an empty day. That is the
     * whole reason v4 exists, and it is asserted rather than described.
     */
    const v3 = await buildFieldPack(db.runtime, await contextFor(technician), PACK_OPTIONS);
    expect(v3.kind).toBe("no_work");
    if (v3.kind === "no_work") {
      expect(["no_assignments", "no_active_campaign"]).toContain(v3.reason);
    }
  });

  it("· the pack carries the event's words and no other technician's invitation", async () => {
    // A second invitation, to somebody else, on the other parcel.
    const other = await makePerson("v4-technician-other", "FIELD_TECHNICIAN", w.projectX.id);
    await generateInvitations(db.runtime, await contextFor(specialist), {
      eventId,
      parcels: [
        {
          parcelId: parcelX[1]!.parcelId,
          assigneeMembershipId: other.membershipId,
          recipientLabel: null,
        },
      ],
    });

    const response = await buildWorkPack(db.runtime, await contextFor(technician), PACK_OPTIONS);
    expect(response.kind).toBe("pack");
    if (response.kind !== "pack") return;
    expect(response.pack.socializationWork.invitations).toHaveLength(1);
    expect(response.pack.socializationWork.invitations[0]!.parcelCode).toBe("001");
  });
});

/* =============================================================================================
 * 17 — several projects, and the decision that is not the device's
 * ========================================================================================== */

describe("a technician with work in two roads", () => {
  it("17 · is told about both, rather than being handed a dead end", async () => {
    const scope = await resolveFieldWorkScope(db.runtime, technician.id);
    const slugs = scope.projects.map((p) => p.projectSlug).sort();
    expect(slugs).toEqual([w.projectX.slug, w.projectY.slug].sort());
    expect(scope.protocolVersion).toBe(FIELD_SYNC_PROTOCOL_VERSION_V4);

    // Project Y has an active campaign with an assignment; project X has invitations only.
    const y = scope.projects.find((p) => p.projectSlug === w.projectY.slug);
    expect(y?.work).toEqual(["survey"]);
  });

  it("· while v3's scope still answers its terminal state, unchanged", async () => {
    const v3 = await resolveFieldScope(db.runtime, technician.id);
    // v3 counts projects with *survey* work, which is one here — so it yields a scope rather
    // than the terminal state. The point is that it is untouched and still answers in its own
    // vocabulary; a device speaking v3 sees exactly what it saw before this block.
    expect(["scope", "no_field_project", "multiple_field_projects"]).toContain(v3.kind);
  });

  it("· and somebody with no work anywhere is told nothing about anybody's projects", async () => {
    const idle = await makePerson("v4-idle", "VIEWER", w.projectX.id);
    const scope = await resolveFieldWorkScope(db.runtime, idle.id);
    expect(scope.projects).toEqual([]);
  });
});

/* =============================================================================================
 * 18 — v3 is unchanged
 * ========================================================================================== */

describe("protocol v3", () => {
  it("18 · keeps its version numbers, so a signed build is not silently re-pointed", () => {
    expect(FIELD_SYNC_PROTOCOL_VERSION).toBe(3);
    expect(FIELD_PACK_SCHEMA_VERSION).toBe(1);
    expect(FIELD_SYNC_PROTOCOL_VERSION_V4).toBe(4);
    expect(FIELD_PACK_SCHEMA_VERSION_V4).toBe(2);
  });
});

/* =============================================================================================
 * The delivery command, over the wire
 * ========================================================================================== */

describe("socialization.delivery.record", () => {
  async function evidence(): Promise<string> {
    const ctx = await contextFor(technician);
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, ...new Array<number>(64).fill(0x20)]);
    const intent = await createUploadIntent(db.runtime, ctx, storage, {
      namespace: "socialization-evidence",
      filename: "entrega.jpg",
      mimeType: "image/jpeg",
      sizeBytes: bytes.byteLength,
    });
    storage.put(intent.key, bytes, "image/jpeg");
    const stored = await finalizeUpload(db.runtime, ctx, storage, {
      intentId: intent.intentId,
      objectKey: intent.key,
    });
    return stored.storedObjectId;
  }

  function command(payload: Record<string, unknown>, commandId = randomUUID()) {
    return {
      commandId,
      protocolVersion: FIELD_SYNC_PROTOCOL_VERSION_V4,
      deviceRevision: 1,
      occurredAt: new Date().toISOString(),
      appVersion: "0.2.0",
      packSchemaVersion: FIELD_PACK_SCHEMA_VERSION_V4,
      type: "socialization.delivery.record",
      payload,
    };
  }

  it("records one attempt, and a retry of the same command records none", async () => {
    const ctx = await contextFor(technician);
    const pack = await buildWorkPack(db.runtime, ctx, PACK_OPTIONS);
    if (pack.kind !== "pack") throw new Error("expected a pack");
    const invitation = pack.pack.socializationWork.invitations[0]!;

    const commandId = randomUUID();
    const payload = {
      invitationId: invitation.invitationId,
      invitationRevision: invitation.revision,
      localAttemptId: randomUUID(),
      outcome: "DELIVERED",
      note: null,
      location: null,
      storedObjectId: await evidence(),
    };

    const first = await pushCommands(db.runtime, ctx, [command(payload, commandId)]);
    expect(first.results[0]).toMatchObject({ outcome: "applied", invitationStatus: "DELIVERED" });
    expect(first.protocolVersion).toBe(FIELD_SYNC_PROTOCOL_VERSION_V4);

    const retry = await pushCommands(db.runtime, ctx, [command(payload, commandId)]);
    expect(retry.results[0]?.outcome).toBe("duplicate");

    const rows = await db.migrator.execute<{ n: number }>(sql`
      select count(*)::int as n from app.socialization_delivery_attempt
       where invitation_id = ${invitation.invitationId}
    `);
    expect(Number(rows.rows[0]!.n)).toBe(1);
  });

  it("refuses a DELIVERED with no photograph, and the device is told to stop", async () => {
    const ctx = await contextFor(technician);
    const eventId = await inviteInX(1);
    const pack = await buildWorkPack(db.runtime, ctx, PACK_OPTIONS);
    if (pack.kind !== "pack") throw new Error("expected a pack");
    const invitation = pack.pack.socializationWork.invitations.find((i) => i.eventId === eventId)!;

    const result = await pushCommands(db.runtime, ctx, [
      command({
        invitationId: invitation.invitationId,
        invitationRevision: invitation.revision,
        localAttemptId: randomUUID(),
        outcome: "DELIVERED",
        note: null,
        location: null,
        storedObjectId: null,
      }),
    ]);
    expect(result.results[0]?.outcome).toBe("rejected");
    expect(result.results[0]?.message).toMatch(/fotografía|photograph/);
  });

  it("answers conflict when the invitation changed hands while the device was offline", async () => {
    const ctx = await contextFor(technician);
    const eventId = await inviteInX(1);
    const pack = await buildWorkPack(db.runtime, ctx, PACK_OPTIONS);
    if (pack.kind !== "pack") throw new Error("expected a pack");
    const invitation = pack.pack.socializationWork.invitations.find((i) => i.eventId === eventId)!;

    const other = await makePerson("v4-technician-receiver", "FIELD_TECHNICIAN", w.projectX.id);
    await reassignInvitation(db.runtime, await contextFor(specialist), {
      invitationId: invitation.invitationId,
      assigneeMembershipId: other.membershipId,
    });

    const result = await pushCommands(db.runtime, ctx, [
      command({
        invitationId: invitation.invitationId,
        invitationRevision: invitation.revision,
        localAttemptId: randomUUID(),
        outcome: "DELIVERED",
        note: null,
        location: null,
        storedObjectId: await evidence(),
      }),
    ]);
    expect(result.results[0]).toMatchObject({
      outcome: "conflict",
      conflictReason: "invitation_reassigned",
    });
    // Nothing was written, and nothing was attributed to the new technician.
    const rows = await db.migrator.execute<{ n: number }>(sql`
      select count(*)::int as n from app.socialization_delivery_attempt
       where invitation_id = ${invitation.invitationId}
    `);
    expect(Number(rows.rows[0]!.n)).toBe(0);
  });
});

/* =============================================================================================
 * Pull
 * ========================================================================================== */

/**
 * **Which base is this?** — the token the server stamps, and the batch it refuses (TD-166).
 *
 * Until this existed a phone told one base from another by identifiers, and identifiers survive a
 * reload: after operational rows are cleared and re-created, the same e-mail, the same project slug
 * and the same parcel code come back over different rows, so a queue minted against the old base
 * was replayed into the new one and every comparison said *the same*.
 */
describe("the generation of a project's operational rows", () => {
  function anyCommand(commandId = randomUUID()) {
    return {
      commandId,
      protocolVersion: FIELD_SYNC_PROTOCOL_VERSION_V4,
      deviceRevision: 1,
      occurredAt: new Date().toISOString(),
      appVersion: "0.2.0",
      packSchemaVersion: FIELD_PACK_SCHEMA_VERSION_V4,
      type: "visit.start",
      payload: {
        assignmentId: randomUUID(),
        visitId: randomUUID(),
        startedAt: new Date().toISOString(),
        location: null,
        locationOutcome: "unavailable",
      },
    };
  }

  it("is sent only to a client that says it can read it", async () => {
    const ctx = await contextFor(technician);
    const silent = await buildWorkPack(db.runtime, ctx, PACK_OPTIONS);
    if (silent.kind !== "pack") throw new Error("expected a pack");
    // A build that does not ask gets exactly the object it parsed yesterday: its schemas are
    // `.strict()`, so an unknown key would stop it downloading work at all.
    expect(silent.pack.dataGeneration ?? null).toBeNull();

    const asking = await buildWorkPack(db.runtime, ctx, {
      ...PACK_OPTIONS,
      supports: { dataGeneration: true },
    });
    if (asking.kind !== "pack") throw new Error("expected a pack");
    expect(asking.pack.dataGeneration).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it("is not inside the project object, so an installed build still parses that", async () => {
    const ctx = await contextFor(technician);
    const pack = await buildWorkPack(db.runtime, ctx, {
      ...PACK_OPTIONS,
      supports: { dataGeneration: true },
    });
    if (pack.kind !== "pack") throw new Error("expected a pack");
    expect(Object.keys(pack.pack.project)).not.toContain("dataGeneration");
  });

  it("lets a batch through when the device names this base", async () => {
    const ctx = await contextFor(technician);
    const pack = await buildWorkPack(db.runtime, ctx, {
      ...PACK_OPTIONS,
      supports: { dataGeneration: true },
    });
    if (pack.kind !== "pack") throw new Error("expected a pack");

    const response = await processWorkSyncCommands(db.runtime, ctx, [anyCommand()], {
      dataGeneration: pack.pack.dataGeneration ?? undefined,
    });
    /*
     * The assignment is invented, so the command itself fails — which is the point: it was
     * *processed*. A refused batch carries one of two closed reasons instead.
     */
    expect(response.results[0]!.message).not.toBe("stale_data_generation");
    expect(response.results[0]!.message).not.toBe("data_generation_not_declared");
  });

  /*
   * The case the renewed operation changed. A build from before the token existed declares
   * nothing, and after a base is re-created that is precisely the build whose local database may
   * still hold the work the reset removed — so silence is refused, **by its own reason**, and
   * nothing is written.
   */
  it("refuses the whole batch when the device declares no base at all, and writes nothing", async () => {
    const ctx = await contextFor(technician);
    const before = await db.runtime.execute(sql`select count(*)::int as n from app.field_visit`);
    const response = await processWorkSyncCommands(db.runtime, ctx, [anyCommand(), anyCommand()]);

    expect(response.results).toHaveLength(2);
    for (const result of response.results) {
      expect(result.outcome).toBe("rejected");
      expect(result.message).toBe("data_generation_not_declared");
    }
    const after = await db.runtime.execute(sql`select count(*)::int as n from app.field_visit`);
    expect((after.rows[0] as { n: number }).n).toBe((before.rows[0] as { n: number }).n);
  });

  it("does not report silence as an old base, because they send a technician elsewhere", async () => {
    const ctx = await contextFor(technician);
    const response = await processWorkSyncCommands(db.runtime, ctx, [anyCommand()]);
    expect(response.results[0]!.message).not.toBe("stale_data_generation");
  });

  it("refuses the whole batch when it names another base, and writes nothing", async () => {
    const ctx = await contextFor(technician);
    const before = await db.runtime.execute(sql`select count(*)::int as n from app.field_visit`);
    const response = await processWorkSyncCommands(
      db.runtime,
      ctx,
      [anyCommand(), anyCommand(), anyCommand()],
      { dataGeneration: randomUUID() },
    );

    expect(response.results).toHaveLength(3);
    for (const result of response.results) {
      expect(result.outcome).toBe("rejected");
      expect(result.message).toBe("stale_data_generation");
    }
    // Nothing was written — the refusal happens ahead of the loop, so a batch cannot be half
    // applied into a base the rest of it does not belong to.
    const after = await db.runtime.execute(sql`select count(*)::int as n from app.field_visit`);
    expect((after.rows[0] as { n: number }).n).toBe((before.rows[0] as { n: number }).n);
  });

  /*
   * **A cut that keeps the same three questionnaires**, which is the shape of the renewed
   * operation: the base was re-created, the definitions were loaded again, and a phone comparing
   * `surveyVersionId` sees nothing wrong — `compareWorkScope` would find no unknown version and
   * `needsDefinitions` would be empty. Only the token says the rows underneath are not the same
   * rows.
   *
   * And it has to hold for **everything a rehearsal phone can be holding**, not only a reassigned
   * assignment: a loose interview, its answers, a temporary parcel, the link between them, and a
   * photograph's declaration. The guard sits ahead of the loop and never reads `type`, so this is
   * asserted over one batch of every kind at once rather than inferred from one of them.
   */
  it("refuses every kind of held work, even when the questionnaire did not change", async () => {
    const ctx = await contextFor(technician);
    const surveyVersionId = surveyVersionX;
    const captureId = randomUUID();
    const temporaryParcelId = randomUUID();
    const envelope = () => ({
      commandId: randomUUID(),
      protocolVersion: FIELD_SYNC_PROTOCOL_VERSION_V4,
      deviceRevision: 1,
      occurredAt: new Date().toISOString(),
      appVersion: "0.2.0",
      packSchemaVersion: FIELD_PACK_SCHEMA_VERSION_V4,
    });

    const held = [
      {
        ...envelope(),
        type: "loose.open",
        payload: { captureId, surveyVersionId, declaredRegime: "DEMO_SIMULATION", context: {} },
      },
      {
        ...envelope(),
        type: "loose.upsert_draft",
        payload: { captureId, answers: [], editTexts: [] },
      },
      { ...envelope(), type: "loose.submit", payload: { captureId, answers: [], editTexts: [] } },
      {
        ...envelope(),
        type: "temporary.declare",
        payload: { temporaryParcelId, declaredRegime: "DEMO_SIMULATION", context: {} },
      },
      {
        ...envelope(),
        type: "temporary.link",
        payload: {
          captureId,
          temporaryParcelId,
          reason: "La entrevista pertenece a este marcador",
        },
      },
      {
        ...envelope(),
        type: "loose.media.declare",
        payload: {
          captureId,
          localId: randomUUID(),
          storedObjectId: randomUUID(),
          kind: "parcel",
          capturedAt: new Date().toISOString(),
          note: null,
          location: null,
          locationOutcome: "not_attempted",
        },
      },
    ];

    const counts = async () =>
      (
        await db.migrator.execute(
          sql`select (select count(*) from app.field_loose_capture)::int as capturas,
                     (select count(*) from app.survey_instance)::int as fichas,
                     (select count(*) from app.survey_answer)::int as respuestas,
                     (select count(*) from app.field_temporary_parcel)::int as temporales,
                     (select count(*) from app.field_loose_capture_link)::int as vinculos,
                     (select count(*) from app.field_media)::int as fotografias`,
        )
      ).rows[0] as Record<string, number>;

    const before = await counts();
    // No `dataGeneration`: the build is from before the cut, which is the phone this is about.
    const response = await processWorkSyncCommands(db.runtime, ctx, held as never);

    expect(response.results).toHaveLength(held.length);
    for (const result of response.results) {
      expect(result.outcome).toBe("rejected");
      expect(result.message).toBe("data_generation_not_declared");
    }
    /*
     * The questionnaire the commands name is the one the fixture published and never replaced —
     * the cut kept it. So nothing about a definition explains the refusal.
     */
    const stillPublished = await db.migrator.execute(
      sql`select status from app.survey_version where id = ${surveyVersionId}::uuid`,
    );
    expect((stillPublished.rows[0] as { status: string }).status).toBe("PUBLISHED");
    expect(await counts()).toEqual(before);
  });

  it("answers each command with its own id, so the device can settle its outbox", async () => {
    const ctx = await contextFor(technician);
    const ids = [randomUUID(), randomUUID()];
    const response = await processWorkSyncCommands(
      db.runtime,
      ctx,
      ids.map((id) => anyCommand(id)),
      { dataGeneration: randomUUID() },
    );
    expect(response.results.map((result) => result.commandId).sort()).toEqual([...ids].sort());
  });

  it("changes when a person declares the data is a different generation", async () => {
    /*
     * A **coordinator**, not the specialist: declaring that a project's data is a different
     * generation is configuring the project, and `project.configure` is the write side of the
     * capability resolver (TENANCY.md §3.5). A social specialist does not hold it.
     */
    const coordinator = await makePerson("v4-coordinator-gen", "COORDINATOR", w.projectX.id);
    const ctx = await contextFor(coordinator);
    const first = await readProjectDataGeneration(db.runtime, ctx);
    const rotated = await rotateProjectDataGeneration(db.runtime, ctx, {
      reason: "la base del proyecto se restauró desde una copia del 11 dic 2026",
    });
    expect(rotated.dataGeneration).not.toBe(first);
    expect(await readProjectDataGeneration(db.runtime, ctx)).toBe(rotated.dataGeneration);

    // And the batch a device had already minted against the old base is now refused.
    const technicianCtx = await contextFor(technician);
    const response = await processWorkSyncCommands(db.runtime, technicianCtx, [anyCommand()], {
      dataGeneration: first,
    });
    expect(response.results[0]!.message).toBe("stale_data_generation");
  });

  it("audits the rotation with the reason and never with the token", async () => {
    const coordinator = await makePerson("v4-coordinator-audit", "COORDINATOR", w.projectX.id);
    const ctx = await contextFor(coordinator);
    const rotated = await rotateProjectDataGeneration(db.runtime, ctx, {
      reason: "reimportación de las filas operativas del corredor",
    });
    const rows = await db.migrator.execute(
      sql`select details::text as details from audit.log
          where action = 'field.data_generation.rotated' order by occurred_at desc limit 1`,
    );
    const details = (rows.rows[0] as { details: string }).details;
    expect(details).toContain("reimportación");
    expect(details).not.toContain(rotated.dataGeneration);
  });
});

describe("pull", () => {
  it("names what is no longer this device's, without touching what it captured", async () => {
    const ctx = await contextFor(technician);
    const pack = await buildWorkPack(db.runtime, ctx, PACK_OPTIONS);
    if (pack.kind !== "pack") throw new Error("expected a pack");
    const held = pack.pack.socializationWork.invitations.map((i) => i.invitationId);

    // An id the device holds that the server no longer considers theirs.
    const stale = randomUUID();
    const pulled = await pullWorkChanges(
      db.runtime,
      ctx,
      { knownAssignmentIds: [], knownInvitationIds: [...held, stale] },
      PACK_OPTIONS,
    );
    expect(pulled.revokedInvitationIds).toContain(stale);
    for (const id of held) expect(pulled.revokedInvitationIds).not.toContain(id);
    expect(pulled.protocolVersion).toBe(FIELD_SYNC_PROTOCOL_VERSION_V4);
    /*
     * Project X has an active campaign this technician has no assignments in, so the survey half
     * is present and empty rather than absent — which is the honest distinction: *there is a
     * campaign and none of it is yours* is not *there is no campaign*.
     */
    expect(pulled.surveyChanges?.assignments ?? []).toEqual([]);
  });
});
