import { fieldSchema } from "@eia/db";
import type { SessionUser } from "@eia/domain";
import {
  attempt,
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
import { eq, sql } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { InvalidInput, NotFound, type RequestContext } from "@eia/domain";
import { FIELD_PACK_SCHEMA_VERSION, FIELD_SYNC_PROTOCOL_VERSION } from "@eia/field-sync-contract";

import {
  buildRequestContext,
  createS3Storage,
  createUploadIntent,
  declareFieldMedia,
  finalizeUpload,
  issueFieldMediaDownload,
  loadFieldMediaLocation,
  loadParcelMedia,
  loadVisitMedia,
  resolveFinalizedUpload,
  processSyncCommands,
  readProjectDataGeneration,
  assertFieldUploadGeneration,
  startVisit,
  uploadDocumentVersion,
} from "../src/index";

/**
 * A photograph becomes evidence of a visit (ADR-032), against a real provider and a real database.
 *
 * The properties under test are the ones a bad connection produces, not the happy path:
 *
 * - the **same photograph declared twice** is one row, whichever way the retry arrives;
 * - a **second finalize** of one intent writes nothing, and the route's question still answers;
 * - a photograph **cannot be filed as a document**, and a document cannot be filed as a
 *   photograph — the two directions of ADR-031's namespace rule;
 * - a technician **cannot declare evidence in somebody else's name**, and a coordinator holding
 *   `field.responses.read` can read the project's photographs without being able to file any.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;
let technician: { id: string; email: string };
let otherTechnician: { id: string; email: string };
let coordinator: { id: string; email: string };
let gisSpecialist: { id: string; email: string };
let storage: ReturnType<typeof createS3Storage>;
let assignmentId: string;
let parcelId: string;
let surveyVersionId: string;
/** The fully-offline journey gets its own parcel, assignment and visit, so it collides with
 *  nothing: the other cases in this file share one visit and reopen it between them. */
let offlineParcelId: string;
let offlineAssignmentId: string;
let visitId: string;

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);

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

async function member(label: string, role: string) {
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
    role: role as never,
  });
  return { user, membershipId: membership.id };
}

async function upload(url: string, headers: Record<string, string>, bytes: Uint8Array) {
  const response = await fetch(url, { method: "PUT", headers, body: bytes });
  if (!response.ok) throw new Error(`upload failed: ${response.status}`);
}

/** Everything a device does before it declares: an intent, a PUT, a finalize. */
async function storePhotograph(
  user: { id: string; email: string },
  bytes: Uint8Array = PNG_BYTES,
  namespace: "field-media" | "documents" = "field-media",
) {
  const ctx = await contextFor(user);
  const intent = await createUploadIntent(db.runtime, ctx, storage, {
    namespace,
    filename: namespace === "documents" ? "acta.pdf" : "predio.png",
    mimeType: namespace === "documents" ? "application/pdf" : "image/png",
    sizeBytes: bytes.byteLength,
  });
  await upload(intent.url, intent.headers, bytes);
  const stored = await finalizeUpload(db.runtime, ctx, storage, {
    intentId: intent.intentId,
    objectKey: intent.key,
  });
  return { ctx, intent, stored };
}

/** The parts of a command envelope no test needs to think about. */
function envelope() {
  return {
    commandId: randomUUID(),
    protocolVersion: FIELD_SYNC_PROTOCOL_VERSION,
    deviceRevision: 1,
    occurredAt: new Date().toISOString(),
    appVersion: "0.1.0",
    packSchemaVersion: FIELD_PACK_SCHEMA_VERSION,
  } as const;
}

function declaration(over: Record<string, unknown> = {}) {
  return {
    assignmentId,
    visitId,
    localId: randomUUID(),
    storedObjectId: "",
    kind: "parcel" as const,
    capturedAt: new Date().toISOString(),
    note: "Frente del predio desde la vía",
    /*
     * `locatedAt` is the fix's own moment and is deliberately **not** `capturedAt`: the device
     * persists the photograph at the shutter and asks the platform for a position afterwards, with
     * a bounded wait, so the two instants are seconds apart by design (migration 0060).
     */
    location: {
      latitude: -4.0761,
      longitude: -78.9412,
      accuracyM: 8,
      locatedAt: new Date(Date.now() + 4_000).toISOString(),
    },
    ...over,
  };
}

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  for (const key of [
    "core.projects",
    "core.documents",
    "gis.maps",
    "gis.parcels",
    "field.surveys",
  ] as const) {
    await setTenantCapability(db.migrator, {
      tenantId: w.tenantA.id,
      key,
      entitled: true,
      enabled: true,
    });
  }

  const tech = await member("media-technician", "FIELD_TECHNICIAN");
  technician = tech.user;
  otherTechnician = (await member("media-technician-2", "FIELD_TECHNICIAN")).user;
  coordinator = (await member("media-coordinator", "COORDINATOR")).user;
  gisSpecialist = (await member("media-gis", "GIS_SPECIALIST")).user;

  const provenance = await createProvenanceRecord(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
  });
  const dataset = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: provenance.id,
  });
  const parcel = await createParcelWithGeometry(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    datasetVersionId: dataset.id,
    provenanceId: provenance.id,
  });
  parcelId = parcel.parcelId;
  const survey = await createPublishedSurvey(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: provenance.id,
  });
  surveyVersionId = survey.versionId;
  const campaign = await createCampaign(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: provenance.id,
    surveyVersionId: survey.versionId,
  });
  const assignment = await createAssignment(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: provenance.id,
    campaignId: campaign.id,
    parcelId: parcel.parcelId,
    assigneeMembershipId: tech.membershipId,
    assigneeUserId: technician.id,
  });
  assignmentId = assignment.id;

  const otherParcel = await createParcelWithGeometry(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    datasetVersionId: dataset.id,
    provenanceId: provenance.id,
    parcelCode: "PRED-OFFLINE-001",
  });
  offlineParcelId = otherParcel.parcelId;
  offlineAssignmentId = (
    await createAssignment(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: provenance.id,
      campaignId: campaign.id,
      parcelId: otherParcel.parcelId,
      assigneeMembershipId: tech.membershipId,
      assigneeUserId: technician.id,
    })
  ).id;

  // Through the use-case, not a factory: the visit a photograph attaches to is the one a
  // technician actually starts.
  const visit = await startVisit(
    db.runtime,
    await contextFor(technician),
    { assignmentId, location: null, locationOutcome: "not_attempted" },
    "EIA_FIELD_MOBILE",
  );
  visitId = visit.visitId;

  const config = inject("eiaTestStorage");
  storage = createS3Storage({
    bucket: config.bucket,
    region: config.region,
    endpoint: config.endpoint,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
  });
});
afterAll(() => db.close());

describe("declaring a photograph a device already uploaded", () => {
  it("writes one row, with the technician's own provenance and no invented coordinate", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({ storedObjectId: stored.storedObjectId }),
    );
    expect(result.outcome).toBe("stored");

    const [row] = await db.migrator
      .select()
      .from(fieldSchema.fieldMedia)
      .where(eq(fieldSchema.fieldMedia.id, result.mediaId));
    expect(row?.visitId).toBe(visitId);
    expect(row?.capturedByUserId).toBe(technician.id);
    expect(row?.kind).toBe("parcel");
    expect(row?.storedObjectId).toBe(stored.storedObjectId);
  });

  it("records no location when the device had none, rather than a nearby point", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({ storedObjectId: stored.storedObjectId, location: null }),
    );
    const [row] = await db.migrator
      .select()
      .from(fieldSchema.fieldMedia)
      .where(eq(fieldSchema.fieldMedia.id, result.mediaId));
    expect(row?.location).toBeNull();
    expect(row?.locationAccuracyM).toBeNull();
    // And no moment either: a fix that does not exist was not obtained at any time.
    expect(row?.locatedAt).toBeNull();
  });

  /*
   * The two instants, kept apart (migration 0060).
   *
   * The device has always sent the fix's own moment and this boundary used to drop it, so the
   * server could say *where* a photograph was taken and not *how long after the shutter* that was
   * measured. It matters because the order is now persist-then-locate: the photograph is kept
   * first and the platform is asked afterwards, with a bounded wait, so the gap is the normal case
   * rather than an anomaly.
   */
  it("keeps the moment of the fix apart from the moment of the shutter", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const shutter = new Date("2026-11-26T18:40:00.000Z");
    const fix = new Date("2026-11-26T18:40:07.000Z");
    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({
        storedObjectId: stored.storedObjectId,
        capturedAt: shutter.toISOString(),
        location: {
          latitude: -4.0761,
          longitude: -78.9412,
          accuracyM: 8,
          locatedAt: fix.toISOString(),
        },
      }),
    );

    const [row] = await db.migrator
      .select()
      .from(fieldSchema.fieldMedia)
      .where(eq(fieldSchema.fieldMedia.id, result.mediaId));
    expect(row?.capturedAt?.toISOString()).toBe(shutter.toISOString());
    expect(row?.locatedAt?.toISOString()).toBe(fix.toISOString());
    // Not derived from one another, and not equal.
    expect(row?.locatedAt?.toISOString()).not.toBe(row?.capturedAt?.toISOString());
  });

  /*
   * The guarantee the whole design rests on. A technician's connection returns for four seconds;
   * the declaration is sent, the answer is lost, the device sends it again. One photograph.
   */
  it("the same localId twice is one row, and says so", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const input = declaration({ storedObjectId: stored.storedObjectId });

    const first = await declareFieldMedia(db.runtime, ctx, input);
    const second = await declareFieldMedia(db.runtime, ctx, input);
    expect(first.outcome).toBe("stored");
    expect(second.outcome).toBe("already_declared");
    expect(second.mediaId).toBe(first.mediaId);

    const rows = await db.migrator
      .select({ id: fieldSchema.fieldMedia.id })
      .from(fieldSchema.fieldMedia)
      .where(eq(fieldSchema.fieldMedia.localId, input.localId));
    expect(rows).toHaveLength(1);
  });

  it("a second finalize writes nothing, and the object it produced is still findable", async () => {
    const { ctx, intent, stored } = await storePhotograph(technician);

    // The use-case keeps its property: consuming an authorisation twice is refused.
    const error = await attempt(
      finalizeUpload(db.runtime, ctx, storage, {
        intentId: intent.intentId,
        objectKey: intent.key,
      }),
    );
    expect(error).toMatch(/already finalized/i);

    // The route's idempotency is a *different question*, and it answers.
    const resolved = await resolveFinalizedUpload(db.runtime, ctx, intent.intentId);
    expect(resolved?.storedObjectId).toBe(stored.storedObjectId);
  });

  /*
   * The other half of that guarantee, and the one that was missing.
   *
   * The retry above is the same photograph arriving twice. This is the **same shutter press
   * arriving with different bytes**: the PUT failed or timed out, the device uploaded again — a
   * fresh intent and therefore a fresh `stored_object` by design (ADR-031) — and sent the
   * declaration with the `localId` it has held since the shutter closed.
   *
   * Before this, the lookup compared `(visit, localId)` and nothing else, so the second
   * declaration was answered `already_declared`. On the wire that is `applied`, and `applied` is
   * what releases the only copy of the photograph on the phone.
   */
  it("refuses the same localId carrying a different stored object, and keeps both files", async () => {
    const first = await storePhotograph(technician);
    const second = await storePhotograph(technician);
    const localId = randomUUID();

    const stored = await declareFieldMedia(
      db.runtime,
      first.ctx,
      declaration({ localId, storedObjectId: first.stored.storedObjectId }),
    );
    expect(stored.outcome).toBe("stored");

    const error = await attempt(
      declareFieldMedia(
        db.runtime,
        second.ctx,
        declaration({ localId, storedObjectId: second.stored.storedObjectId }),
      ),
    );
    expect(error).toMatch(/already declared against a different stored file/i);

    // One row, still naming the first file: what was recorded is never replaced.
    const rows = await db.migrator
      .select({
        id: fieldSchema.fieldMedia.id,
        storedObjectId: fieldSchema.fieldMedia.storedObjectId,
      })
      .from(fieldSchema.fieldMedia)
      .where(eq(fieldSchema.fieldMedia.localId, localId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.storedObjectId).toBe(first.stored.storedObjectId);
  });

  /** And on the wire: a conflict, which is the one outcome that leaves the file on the phone. */
  it("answers the sync protocol with a conflict rather than with a success", async () => {
    await db.migrator.execute(sql`
      update app.field_visit set status = 'IN_PROGRESS', completed_at = null where id = ${visitId}
    `);
    const first = await storePhotograph(technician);
    const second = await storePhotograph(technician);
    const localId = randomUUID();
    await declareFieldMedia(
      db.runtime,
      first.ctx,
      declaration({ localId, storedObjectId: first.stored.storedObjectId }),
    );

    const response = await processSyncCommands(db.runtime, await contextFor(technician), [
      {
        ...envelope(),
        type: "media.declare" as const,
        payload: {
          assignmentId,
          visitId,
          localId,
          storedObjectId: second.stored.storedObjectId,
          kind: "parcel" as const,
          capturedAt: new Date().toISOString(),
          note: null,
          location: null,
        },
      },
    ]);

    const result = response.results[0]!;
    expect(result.outcome).toBe("conflict");
    // Never `applied` and never `duplicate`: those are the two the device acknowledges, and an
    // acknowledgement is what deletes the local file (`mayDeleteLocalFile`).
    expect(["applied", "duplicate"]).not.toContain(result.outcome);
  });

  it("refuses a second declaration over the same bytes under a new localId", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({ storedObjectId: stored.storedObjectId }),
    );
    // A different `localId` would slip past the lookup; the unique index on the stored object is
    // the second door, and it is closed.
    const error = await attempt(
      declareFieldMedia(db.runtime, ctx, declaration({ storedObjectId: stored.storedObjectId })),
    );
    expect(error).toMatch(/field_media_object_key|duplicate key/i);
  });
});

/**
 * **An out-of-date application is told so before its photograph travels** (TD-166).
 *
 * The order of ADR-032 is intent → PUT → finalize → declare, so refusing only the declaration
 * refuses it when the file is already in the bucket: a stored object nothing points at, which is
 * the orphan this product has had to clean up once before. The check therefore sits on the
 * authorization, one step ahead of the bytes.
 */
describe("asking where to put a photograph", () => {
  it("is refused when the device declares no base at all, by its own reason", async () => {
    const ctx = await contextFor(technician);
    const error = await attempt(assertFieldUploadGeneration(db.runtime, ctx, undefined));
    expect(error).toMatch(/data_generation_not_declared/);
  });

  it("is refused when the device names a base this project is not", async () => {
    const ctx = await contextFor(technician);
    const error = await attempt(assertFieldUploadGeneration(db.runtime, ctx, randomUUID()));
    expect(error).toMatch(/stale_data_generation/);
  });

  it("proceeds when the device names this base", async () => {
    const ctx = await contextFor(technician);
    const current = await readProjectDataGeneration(db.runtime, ctx);
    const error = await attempt(assertFieldUploadGeneration(db.runtime, ctx, current));
    expect(error).toBeNull();
  });
});

describe("what a declaration is refused for", () => {
  it("a file uploaded as a document, filed as a photograph", async () => {
    // Uploaded by the coordinator, because `documents.write` is theirs and not a technician's —
    // which is itself the namespace rule working one layer up.
    const { stored } = await storePhotograph(coordinator, PDF_BYTES, "documents");
    const error = await attempt(
      declareFieldMedia(
        db.runtime,
        await contextFor(technician),
        declaration({ storedObjectId: stored.storedObjectId }),
      ),
    );
    // The namespace is checked before the uploader, so this is the refusal that fires: what the
    // file *is*, before who put it there.
    expect(error).toMatch(/uploaded as a document/i);
  });

  it("and the other direction: a photograph filed as a document version", async () => {
    const { stored } = await storePhotograph(technician);
    const error = await attempt(
      uploadDocumentVersion(db.runtime, await contextFor(coordinator), {
        documentId: null,
        code: "DOC-MED1",
        title: "Una fotografía de campo",
        kind: "annex",
        storedObjectId: stored.storedObjectId,
        privacyClassification: "REVIEW_REQUIRED",
        sourceDate: null,
        sourceNote: "No debería entrar al expediente",
      }),
    );
    expect(error).toMatch(/uploaded as field media/i);
  });

  it("somebody else's upload, declared in this technician's name", async () => {
    const { stored } = await storePhotograph(otherTechnician);
    const error = await attempt(
      declareFieldMedia(
        db.runtime,
        await contextFor(technician),
        declaration({ storedObjectId: stored.storedObjectId }),
      ),
    );
    expect(error).toMatch(/uploaded by another person/i);
  });

  it("a visit that is not this technician's — and the answer does not confirm it exists", async () => {
    const { stored } = await storePhotograph(otherTechnician);
    const ctx = await contextFor(otherTechnician);
    const error = await attempt(
      declareFieldMedia(db.runtime, ctx, declaration({ storedObjectId: stored.storedObjectId })),
    );
    // 404, not a denial: a distinguishable error would confirm the visit exists (SECURITY.md §10b).
    expect(error).toMatch(/field visit/i);
  });

  it("a caller without media.upload, whatever else they hold", async () => {
    const { stored } = await storePhotograph(technician);
    for (const user of [coordinator, gisSpecialist]) {
      const error = await attempt(
        declareFieldMedia(
          db.runtime,
          await contextFor(user),
          declaration({ storedObjectId: stored.storedObjectId }),
        ),
      );
      expect(error, user.email).toMatch(/permission|denied|media\.upload/i);
    }
  });

  /**
   * The ordinary offline capture, and the reason the rule changed.
   *
   * `media.declare` names a `storedObjectId` only this server issues, so it cannot be formed
   * without signal. A technician working offline queues `survey.submit` first, that completes the
   * visit, and the declaration arrives behind it on the first bar of signal. Refusing it left the
   * bytes in storage belonging to nothing and the device holding the file for ever — reproduced
   * on an Android emulator on 19 November 2026 (predio 102).
   *
   * The admissibility question is answered with **two of this server's own timestamps**: the
   * upload intent was issued before the visit was completed. The device's clock plays no part,
   * which is why these cases never set `capturedAt` to make a point.
   */
  it("a photograph whose bytes this server took before the visit closed", async () => {
    const { ctx, stored } = await storePhotograph(technician);

    // The close happens after the intent was issued — which is the real order, because
    // `uploadPendingMedia` runs before the outbox is drained.
    await db.migrator.execute(sql`
      update app.field_visit set status = 'COMPLETED', completed_at = now() where id = ${visitId}
    `);

    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({ storedObjectId: stored.storedObjectId }),
    );
    expect(result.outcome).toBe("stored");

    const [row] = await db.migrator
      .select()
      .from(fieldSchema.fieldMedia)
      .where(eq(fieldSchema.fieldMedia.id, result.mediaId));
    expect(row?.visitId).toBe(visitId);
  });

  /** What the original rule protected: bytes this server first saw after the work was reported. */
  it("but not one uploaded after the visit closed", async () => {
    await db.migrator.execute(sql`
      update app.field_visit set status = 'COMPLETED', completed_at = now() where id = ${visitId}
    `);
    const { ctx, stored } = await storePhotograph(technician);

    await expect(
      declareFieldMedia(db.runtime, ctx, declaration({ storedObjectId: stored.storedObjectId })),
    ).rejects.toThrow(/not uploaded before it closed/);
  });

  /**
   * The refusal whose answer never arrived.
   *
   * This is the half the sync tests cannot reach: they replay a `visit.start` conflict and a
   * `visit.start` acceptance, which proves the receipt machinery and proves nothing about a
   * **photograph's file**. Here the refused command is a `media.declare`, it is replayed through
   * `processSyncCommands` with the same `commandId`, and the two things that matter are asserted —
   * the answer is still a refusal, and no `field_media` row exists for that photograph.
   *
   * Were the replay to come back `duplicate`, the device's `SETTLED` list would treat it as a
   * success, `acknowledgeMedia` would run and the next sweep would delete the only copy of a
   * photograph this server never stored.
   */
  it("a refused declaration replayed is still refused, and writes no row", async () => {
    await db.migrator.execute(sql`
      update app.field_visit set status = 'COMPLETED', completed_at = now() where id = ${visitId}
    `);
    const { ctx, stored } = await storePhotograph(technician);
    const localId = randomUUID();
    const command = {
      ...envelope(),
      type: "media.declare" as const,
      payload: {
        assignmentId,
        visitId,
        localId,
        storedObjectId: stored.storedObjectId,
        kind: "parcel" as const,
        capturedAt: new Date().toISOString(),
        note: null,
        location: null,
      },
    };

    const first = await processSyncCommands(db.runtime, ctx, [command]);
    expect(first.results[0]!.outcome).toBe("rejected");

    // The device never heard the answer and sends the identical command again.
    const replay = await processSyncCommands(db.runtime, ctx, [command]);
    expect(replay.results[0]!.outcome, "a refusal is not a duplicate").toBe("rejected");
    expect(replay.results[0]!.message).toBe(first.results[0]!.message);

    const rows = await db.migrator
      .select({ id: fieldSchema.fieldMedia.id })
      .from(fieldSchema.fieldMedia)
      .where(eq(fieldSchema.fieldMedia.localId, localId));
    expect(rows, "nothing was stored, so nothing may be acknowledged").toHaveLength(0);
  });

  /**
   * A device whose clock is wrong decides nothing.
   *
   * Both halves use the same bytes, uploaded before the same close; only the hour the phone
   * believes it is changes. Admissibility must not move with it — in either direction.
   */
  it("a phone an hour fast, and a phone an hour slow, are admitted alike", async () => {
    for (const desvio of [-3_600_000, 3_600_000]) {
      await db.migrator.execute(sql`
        update app.field_visit set status = 'IN_PROGRESS', completed_at = null where id = ${visitId}
      `);
      const { ctx, stored } = await storePhotograph(technician);
      await db.migrator.execute(sql`
        update app.field_visit set status = 'COMPLETED', completed_at = now() where id = ${visitId}
      `);

      const result = await declareFieldMedia(
        db.runtime,
        ctx,
        declaration({
          storedObjectId: stored.storedObjectId,
          capturedAt: new Date(Date.now() + desvio).toISOString(),
        }),
      );
      expect(result.outcome, `desvío ${desvio} ms`).toBe("stored");
    }
  });

  /**
   * The whole failure, end to end, without touching a row by hand.
   *
   * This is the sequence a technician actually produces and the one that was broken: the visit is
   * open, the bytes are uploaded, `survey.submit` arrives and **completes the visit**, and the
   * declaration follows it in the same batch. Nothing here edits `field_visit`; the close is the
   * product's own, through `processSyncCommands`.
   */
  it("a ficha submitted offline closes the visit, and the photograph still attaches", async () => {
    await db.migrator.execute(sql`
      update app.field_visit set status = 'IN_PROGRESS', completed_at = null where id = ${visitId}
    `);

    // Signal returns: the device uploads first, exactly as `uploadPendingMedia` does.
    const { ctx, stored } = await storePhotograph(technician);

    // …then the outbox drains, and the submit closes the visit.
    const submitted = await processSyncCommands(db.runtime, ctx, [
      {
        commandId: randomUUID(),
        protocolVersion: FIELD_SYNC_PROTOCOL_VERSION,
        deviceRevision: 1,
        occurredAt: new Date().toISOString(),
        appVersion: "0.1.0",
        packSchemaVersion: FIELD_PACK_SCHEMA_VERSION,
        type: "survey.submit",
        payload: {
          assignmentId,
          visitId,
          surveyVersionId,
          answers: { has_concern: { kind: "boolean" as const, value: true } },
        },
      },
    ]);
    expect(submitted.results[0]!.outcome).toBe("applied");

    const [visita] = await db.migrator
      .select({ status: fieldSchema.fieldVisit.status })
      .from(fieldSchema.fieldVisit)
      .where(eq(fieldSchema.fieldVisit.id, visitId));
    expect(visita?.status, "the submit is what closes the visit").toBe("COMPLETED");

    // …and the declaration, last in the batch, is accepted.
    const declared = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({ storedObjectId: stored.storedObjectId }),
    );
    expect(declared.outcome).toBe("stored");
    expect(declared.visitId).toBe(visitId);
  });

  afterAll(async () => {
    await db.migrator.execute(sql`
      update app.field_visit set status = 'IN_PROGRESS', completed_at = null where id = ${visitId}
    `);
  });

  it("an assignment the visit does not belong to", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const error = await attempt(
      declareFieldMedia(
        db.runtime,
        ctx,
        declaration({ storedObjectId: stored.storedObjectId, assignmentId: randomUUID() }),
      ),
    );
    expect(error).toMatch(/does not belong to the assignment/i);
  });
});

describe("who may see a photograph", () => {
  it("the technician who took it, and a coordinator who may read responses", async () => {
    const forTechnician = await loadVisitMedia(db.runtime, await contextFor(technician), visitId);
    expect(forTechnician.length).toBeGreaterThan(0);

    const forCoordinator = await loadVisitMedia(db.runtime, await contextFor(coordinator), visitId);
    expect(forCoordinator.length).toBe(forTechnician.length);
  });

  /*
   * A picture of a parcel can hold a person, a house number or a number plate. A GIS specialist
   * may know a parcel was visited without seeing what was photographed there — the same line
   * `survey_instance` draws (SECURITY.md §10b), enforced by the row-level policy rather than by a
   * check somebody has to remember.
   */
  it("not a GIS specialist, who holds field.read and not field.responses.read", async () => {
    const rows = await loadVisitMedia(db.runtime, await contextFor(gisSpecialist), visitId);
    expect(rows).toHaveLength(0);
  });

  it("not another technician, even on the same project", async () => {
    const rows = await loadVisitMedia(db.runtime, await contextFor(otherTechnician), visitId);
    expect(rows).toHaveLength(0);
  });

  it("the parcel workspace lists them, with whether there is a point and never the point", async () => {
    const rows = await loadParcelMedia(db.runtime, await contextFor(coordinator), parcelId);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.mimeType).toBe("image/png");
      expect(typeof row.hasLocation).toBe("boolean");
      // A coordinate on a list is a coordinate in a screenshot, and this one is a person's
      // position at a moment.
      expect(JSON.stringify(row)).not.toMatch(/latitude|longitude|-4\.07|-78\.94/);
    }
  });

  it("the parcel workspace refuses a caller without field.responses.read", async () => {
    const error = await attempt(
      loadParcelMedia(db.runtime, await contextFor(gisSpecialist), parcelId),
    );
    expect(error).toMatch(/permission|denied|field\.responses\.read/i);
  });
});

/**
 * Opening one photograph (ADR-034).
 *
 * Until this existed the parcel workspace listed a photograph and offered no way to look at it,
 * under a note saying that downloading one was deliberate and recorded. These cases pin the door:
 * the same one a household's answers go through, and the same 404 for every refusal.
 */
describe("handing somebody a photograph", () => {
  let mediaId: string;

  beforeAll(async () => {
    await db.migrator.execute(sql`
      update app.field_visit set status = 'IN_PROGRESS', completed_at = null where id = ${visitId}
    `);
    const { ctx, stored } = await storePhotograph(technician);
    const declared = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({ storedObjectId: stored.storedObjectId }),
    );
    mediaId = declared.mediaId;
  });

  it("gives a coordinator who may read responses a short-lived link, and audits it", async () => {
    const before = await db.migrator.execute(sql`
      select count(*)::int as n from audit.log where action = 'field.media.download_issued'
    `);
    const link = await issueFieldMediaDownload(
      db.runtime,
      await contextFor(coordinator),
      storage,
      mediaId,
    );
    expect(link.url).toContain("http");
    expect(new Date(link.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(link.sizeBytes).toBeGreaterThan(0);

    const after = await db.migrator.execute(sql`
      select action, object_kind, object_id, details
        from audit.log where action = 'field.media.download_issued'
       order by occurred_at desc limit 1
    `);
    expect((before.rows[0] as unknown as { n: number }).n + 1).toBeGreaterThan(0);
    const row = after.rows[0] as unknown as {
      object_kind: string;
      object_id: string;
      details: Record<string, unknown>;
    };
    expect(row.object_kind).toBe("field_media");
    expect(row.object_id).toBe(mediaId);
    expect(row.details).toMatchObject({ visitId, kind: "parcel" });
    // Never the filename, the key, the link or the note.
    const written = JSON.stringify(row.details);
    expect(written).not.toMatch(/predio\.png|t\/|field-media\/|http/);
  });

  /*
   * What comes back through the link is the photograph that was stored — asserted by digest
   * rather than by a 200. A download path that answers with the wrong object would be invisible
   * on every screen: a coordinator would look at a different parcel's frontage and have no way
   * of telling.
   */
  it("hands back the exact bytes that were stored", async () => {
    const link = await issueFieldMediaDownload(
      db.runtime,
      await contextFor(coordinator),
      storage,
      mediaId,
    );
    const response = await fetch(link.url);
    expect(response.ok).toBe(true);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const digest = createHash("sha256").update(bytes).digest("hex");

    const stored = await db.migrator.execute<{ sha256: string; size_bytes: number }>(sql`
      select so.sha256, so.size_bytes
        from app.field_media m
        join app.stored_object so on so.tenant_id = m.tenant_id and so.id = m.stored_object_id
       where m.id = ${mediaId}`);
    expect(digest).toBe(stored.rows[0]?.sha256);
    expect(bytes.byteLength).toBe(Number(stored.rows[0]?.size_bytes));
    expect(link.sizeBytes).toBe(bytes.byteLength);
  });

  it("gives the technician who took it one too, through the row's own policy", async () => {
    const link = await issueFieldMediaDownload(
      db.runtime,
      await contextFor(technician),
      storage,
      mediaId,
    );
    expect(link.url).toContain("http");
  });

  it("refuses a GIS specialist, who holds field.read and not field.responses.read", async () => {
    // Not-found rather than denied: the row-level policy excluded it, so this use-case never saw
    // it, and a distinguishable answer would confirm the photograph exists (ADR-016).
    const error = await attempt(
      issueFieldMediaDownload(db.runtime, await contextFor(gisSpecialist), storage, mediaId),
    );
    expect(error).toMatch(/not found|field media/i);
  });

  it("answers another technician with not-found rather than with a denial", async () => {
    // The row-level policy excluded it, so the use-case never saw it — and the caller cannot tell
    // "not yours" from "does not exist", which is the point (ADR-016).
    const error = await attempt(
      issueFieldMediaDownload(db.runtime, await contextFor(otherTechnician), storage, mediaId),
    );
    expect(error).toMatch(/not found|field media/i);
  });

  it("answers an id that is not a photograph of this project the same way", async () => {
    const error = await attempt(
      issueFieldMediaDownload(db.runtime, await contextFor(coordinator), storage, randomUUID()),
    );
    expect(error).toMatch(/not found|field media/i);
  });
});

describe("a declaration is written once", () => {
  it("cannot be updated or deleted, by the runtime role or by the owner", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({ storedObjectId: stored.storedObjectId }),
    );

    // The owning role, which the REVOKE does not constrain — the trigger is what refuses it.
    const update = await attempt(
      db.migrator
        .update(fieldSchema.fieldMedia)
        .set({ kind: "other" })
        .where(eq(fieldSchema.fieldMedia.id, result.mediaId)),
    );
    expect(update).toMatch(/written once/i);

    const remove = await attempt(
      db.migrator
        .delete(fieldSchema.fieldMedia)
        .where(eq(fieldSchema.fieldMedia.id, result.mediaId)),
    );
    expect(remove).toMatch(/written once/i);
  });
});

/**
 * The whole parcel captured with no signal at all, delivered in the order the fixed client sends.
 *
 * A technician opens the assignment in a valley: `visit.start` is queued, the ficha is filled and
 * submitted locally, two photographs are taken. Nothing has a server id. Then one bar of signal.
 *
 * The device's passes are what produce this order (`apps/field/src/sync/engine.ts`): the visit is
 * acknowledged first, which is what gives the photographs a visit to belong to; the declarations
 * go next, while the visit is still open; the ficha goes last and closes it. The assertions are
 * the relations a coordinator reads on the web — ficha ↔ visita ↔ predio ↔ fotografías.
 *
 * It has its own parcel and its own assignment, because the cases above share one visit and
 * reopen it between them, and a test that borrowed it would be asserting their photographs.
 */
describe("a parcel captured entirely offline", () => {
  it("arrives whole, and every relation holds", async () => {
    const ctxTech = await contextFor(technician);

    // Pass 1 — the visit. Until this is acknowledged the photographs have nothing to belong to.
    const started = await processSyncCommands(db.runtime, ctxTech, [
      {
        ...envelope(),
        type: "visit.start",
        payload: {
          assignmentId: offlineAssignmentId,
          location: null,
          locationOutcome: "not_attempted",
        },
      },
    ]);
    expect(started.results[0]!.outcome).toBe("applied");
    const visitaId = started.results[0]!.visitId!;

    // Pass 2 — the bytes, then the declarations, while the visit is still open.
    const first = await storePhotograph(technician);
    const second = await storePhotograph(technician);
    const localIds = [randomUUID(), randomUUID()] as const;
    const declared = await processSyncCommands(
      db.runtime,
      ctxTech,
      [0, 1].map((index) => ({
        ...envelope(),
        type: "media.declare" as const,
        payload: {
          assignmentId: offlineAssignmentId,
          visitId: visitaId,
          localId: localIds[index]!,
          storedObjectId: (index === 0 ? first : second).stored.storedObjectId,
          kind: index === 0 ? ("parcel" as const) : ("access" as const),
          capturedAt: new Date().toISOString(),
          note: null,
          location: null,
        },
      })),
    );
    expect(declared.results.map((result) => result.outcome)).toEqual(["applied", "applied"]);

    // Pass 3 — the ficha, which closes the visit.
    const submitted = await processSyncCommands(db.runtime, ctxTech, [
      {
        ...envelope(),
        type: "survey.submit",
        payload: {
          assignmentId: offlineAssignmentId,
          visitId: visitaId,
          surveyVersionId,
          answers: { has_concern: { kind: "boolean" as const, value: true } },
        },
      },
    ]);
    expect(submitted.results[0]!.outcome).toBe("applied");
    const instanceId = submitted.results[0]!.instanceId!;

    // ── the relations a coordinator reads ─────────────────────────────────────────────────────
    const [visita] = await db.migrator
      .select({
        status: fieldSchema.fieldVisit.status,
        assignmentId: fieldSchema.fieldVisit.assignmentId,
      })
      .from(fieldSchema.fieldVisit)
      .where(eq(fieldSchema.fieldVisit.id, visitaId));
    expect(visita?.status).toBe("COMPLETED");
    expect(visita?.assignmentId).toBe(offlineAssignmentId);

    const [instance] = await db.migrator
      .select({
        status: fieldSchema.surveyInstance.status,
        visitId: fieldSchema.surveyInstance.visitId,
      })
      .from(fieldSchema.surveyInstance)
      .where(eq(fieldSchema.surveyInstance.id, instanceId));
    expect(instance?.status).toBe("SUBMITTED");
    expect(instance?.visitId, "the ficha names the visit it was captured in").toBe(visitaId);

    const [asignacion] = await db.migrator
      .select({ parcelId: fieldSchema.fieldAssignment.parcelId })
      .from(fieldSchema.fieldAssignment)
      .where(eq(fieldSchema.fieldAssignment.id, offlineAssignmentId));
    expect(asignacion?.parcelId, "and the assignment names the parcel").toBe(offlineParcelId);

    // Two photographs on that visit, and one row each.
    const fotos = await loadVisitMedia(db.runtime, ctxTech, visitaId);
    expect(fotos).toHaveLength(2);
    expect([...fotos].map((foto) => foto.kind).sort()).toEqual(["access", "parcel"]);

    // What the web surface itself answers, for the coordinator rather than the technician.
    const delPredio = await loadParcelMedia(
      db.runtime,
      await contextFor(coordinator),
      offlineParcelId,
    );
    expect(delPredio).toHaveLength(2);

    /*
     * And the whole thing again, as a device that never heard the answers would send it: the same
     * `commandId`s and the same `localId`s. Nothing may double.
     */
    const again = await processSyncCommands(db.runtime, ctxTech, [
      {
        ...envelope(),
        type: "media.declare",
        payload: {
          assignmentId: offlineAssignmentId,
          visitId: visitaId,
          localId: localIds[0]!,
          storedObjectId: first.stored.storedObjectId,
          kind: "parcel" as const,
          capturedAt: new Date().toISOString(),
          note: null,
          location: null,
        },
      },
    ]);
    expect(again.results[0]!.outcome, "already declared is a success the device can act on").toBe(
      "applied",
    );
    expect(await loadVisitMedia(db.runtime, ctxTech, visitaId)).toHaveLength(2);
  });
});

/**
 * Where a photograph was taken, read one photograph at a time.
 *
 * The list returns `hasLocation` and never the point — *«a coordinate on a list is a coordinate in
 * a screenshot, and this one is a person's position at a moment»* — so the point is a separate,
 * audited read behind the same door that opens the image. These assertions are about that door and
 * about what the answer is careful to keep apart.
 */
describe("reading where a photograph was taken", () => {
  const shutter = new Date("2026-11-26T18:40:00.000Z");
  const fix = new Date("2026-11-26T18:40:07.000Z");

  async function photographWithPoint() {
    const { ctx, stored } = await storePhotograph(technician);
    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({
        storedObjectId: stored.storedObjectId,
        capturedAt: shutter.toISOString(),
        location: {
          latitude: -4.0761,
          longitude: -78.9412,
          accuracyM: 8,
          locatedAt: fix.toISOString(),
        },
      }),
    );
    return result.mediaId;
  }

  /**
   * The whole chain, for the one flag nobody can reconstruct afterwards.
   *
   * An emulator reports **every** position as produced by a mock provider, so a demonstration and
   * a real field day are identical in the coordinates and differ only here. Until migration 0061
   * the device recorded it and the server did not, and the fact died when the local row was
   * acknowledged and swept.
   */
  it("keeps a simulated position marked as simulated, all the way to the read", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({
        storedObjectId: stored.storedObjectId,
        capturedAt: shutter.toISOString(),
        location: {
          latitude: -4.0761,
          longitude: -78.9412,
          accuracyM: 8,
          locatedAt: fix.toISOString(),
        },
        locationOutcome: "captured",
        locationMocked: true,
        locationSource: "fused",
      }),
    );

    const location = await loadFieldMediaLocation(
      db.runtime,
      await contextFor(coordinator),
      result.mediaId,
    );
    expect(location.locationOutcome).toBe("captured");
    expect(location.locationMocked).toBe(true);
    expect(location.locationSource).toBe("fused");
  });

  /** An older build says nothing, and nothing is concluded from its silence. */
  it("records unknown rather than real when the build reported no provenance", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({
        storedObjectId: stored.storedObjectId,
        location: {
          latitude: -4.0761,
          longitude: -78.9412,
          accuracyM: 8,
          locatedAt: fix.toISOString(),
        },
      }),
    );
    const location = await loadFieldMediaLocation(
      db.runtime,
      await contextFor(coordinator),
      result.mediaId,
    );
    // A point arrived, and how it arrived is unknown. Not `captured`, and not `false`.
    expect(location.latitude).toBeCloseTo(-4.0761, 4);
    expect(location.locationOutcome).toBeNull();
    expect(location.locationMocked).toBeNull();
    expect(location.locationSource).toBeNull();
  });

  /** A refusal carries its reason and no coordinate. */
  it("records a refused attempt as refused, with nothing standing in for a point", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({
        storedObjectId: stored.storedObjectId,
        location: null,
        locationOutcome: "denied",
      }),
    );
    const location = await loadFieldMediaLocation(
      db.runtime,
      await contextFor(coordinator),
      result.mediaId,
    );
    expect(location.locationOutcome).toBe("denied");
    expect(location.latitude).toBeNull();
    expect(location.locatedAt).toBeNull();
  });

  it("returns the point, its accuracy and both instants to the technician who took it", async () => {
    const mediaId = await photographWithPoint();
    const location = await loadFieldMediaLocation(
      db.runtime,
      await contextFor(technician),
      mediaId,
    );

    expect(location.latitude).toBeCloseTo(-4.0761, 4);
    expect(location.longitude).toBeCloseTo(-78.9412, 4);
    expect(location.accuracyM).toBeCloseTo(8, 1);
    // The two instants are returned separately so a reader sees the gap instead of assuming none.
    expect(location.capturedAt).toBe(shutter.toISOString());
    expect(location.locatedAt).toBe(fix.toISOString());
  });

  it("returns it to a coordinator, who holds field.responses.read", async () => {
    const mediaId = await photographWithPoint();
    const location = await loadFieldMediaLocation(
      db.runtime,
      await contextFor(coordinator),
      mediaId,
    );
    expect(location.latitude).toBeCloseTo(-4.0761, 4);
  });

  /*
   * The whole point of putting it behind the row-level policy rather than behind a permission
   * check of its own: a GIS specialist may see *that* a parcel was visited and may not see what was
   * photographed there, so they may not see where either. And the refusal is a not-found, because
   * saying "denied" would confirm the row exists (ADR-016).
   */
  it("refuses a reader who cannot open the photograph, as a not-found", async () => {
    const mediaId = await photographWithPoint();
    const error = await attempt(
      loadFieldMediaLocation(db.runtime, await contextFor(gisSpecialist), mediaId),
    );
    expect(error).toMatch(/not.?found|field media/i);
  });

  it("gives the same not-found for a photograph that does not exist", async () => {
    const error = await attempt(
      loadFieldMediaLocation(db.runtime, await contextFor(coordinator), randomUUID()),
    );
    expect(error).toMatch(/not.?found|field media/i);
  });

  /* A photograph the device had no fix for answers with nulls, never with a nearby point. */
  it("answers with nothing at all when the device had no fix", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({ storedObjectId: stored.storedObjectId, location: null }),
    );
    const location = await loadFieldMediaLocation(
      db.runtime,
      await contextFor(technician),
      result.mediaId,
    );
    expect(location.latitude).toBeNull();
    expect(location.longitude).toBeNull();
    expect(location.accuracyM).toBeNull();
    expect(location.locatedAt).toBeNull();
    // And the shutter's own moment is still there: the photograph exists, its position does not.
    expect(location.capturedAt).not.toBeNull();
  });

  it("records the reading in the audit log, without the coordinate", async () => {
    const mediaId = await photographWithPoint();
    await loadFieldMediaLocation(db.runtime, await contextFor(coordinator), mediaId);

    const rows = await db.migrator.execute(sql`
      select action::text as action, details::text as details
        from audit.log
       where object_id = ${mediaId} and action = 'field.media.location_read'
       order by occurred_at desc limit 1
    `);
    const row = rows.rows[0] as unknown as { action: string; details: string } | undefined;
    expect(row?.action).toBe("field.media.location_read");
    // The visit and the kind. Never a coordinate: an audit line is read by more people than the row.
    expect(row?.details).not.toMatch(/-4\.07|-78\.94|latitude|longitude/);
  });
});

/**
 * El croquis del apartado 3.4, que es un adjunto de la ficha y no una fotografía de la visita.
 *
 * Lo que estas pruebas sostienen es la distinción, no el mecanismo de subida: el mecanismo es el
 * mismo de arriba — intención, PUT, finalizar, declarar — y lo que cambia es que un croquis nombra
 * la ficha que contesta, su versión y su apartado, y dice de dónde salió el archivo.
 */
describe("el croquis del predio", () => {
  /** Crea la ficha sin cerrar la visita, que es donde vive un croquis mientras se llena. */
  async function draftInstance(ctx: RequestContext): Promise<string> {
    await db.migrator.execute(sql`
      update app.field_visit set status = 'IN_PROGRESS', completed_at = null where id = ${visitId}
    `);
    /*
     * El resultado del borrador no se afirma a propósito. Un archivo de pruebas que ya envió esta
     * ficha deja la intención **obsoleta**, y `superseded` es justamente lo correcto en ese caso
     * (ADR-028): lo que esta ayuda necesita es la instancia, no que el borrador gane.
     */
    await processSyncCommands(db.runtime, ctx, [
      {
        commandId: randomUUID(),
        protocolVersion: FIELD_SYNC_PROTOCOL_VERSION,
        deviceRevision: 1,
        occurredAt: new Date().toISOString(),
        appVersion: "0.1.0",
        packSchemaVersion: FIELD_PACK_SCHEMA_VERSION,
        type: "survey.upsert_draft",
        payload: {
          assignmentId,
          visitId,
          surveyVersionId,
          answers: { has_concern: { kind: "boolean" as const, value: true } },
        },
      },
    ]);
    const [row] = await db.migrator
      .select({ id: fieldSchema.surveyInstance.id })
      .from(fieldSchema.surveyInstance)
      .where(eq(fieldSchema.surveyInstance.visitId, visitId));
    return row!.id;
  }

  it("nombra la ficha, deduce su versión y guarda el apartado", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const instanceId = await draftInstance(ctx);
    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({
        storedObjectId: stored.storedObjectId,
        kind: "sketch",
        location: null,
        locationOutcome: "not_attempted",
        surveyInstanceId: instanceId,
        section: "3.4 CROQUIS DEL PREDIO – ÁREA DE TERRENO Y CONSTRUCCIÓN AFECTADOS",
        source: "camera",
      }),
    );
    expect(result.outcome).toBe("stored");

    const [row] = await db.migrator
      .select()
      .from(fieldSchema.fieldMedia)
      .where(eq(fieldSchema.fieldMedia.id, result.mediaId));
    expect(row?.kind).toBe("sketch");
    expect(row?.surveyInstanceId).toBe(instanceId);
    // La versión no viaja desde el dispositivo: la deduce la instancia, que es la que sabe contra
    // qué cuestionario se llenó.
    expect(row?.surveyVersionId).toBe(surveyVersionId);
    expect(row?.section).toContain("CROQUIS DEL PREDIO");
    expect(row?.source).toBe("camera");
  });

  /*
   * El comportamiento que esto detecta: sin la restricción, una imagen elegida de la galería
   * llevaría la posición del teléfono en el momento de adjuntarla y se leería después como prueba
   * de haber estado en el predio.
   */
  it("no deja que una imagen de la galería lleve posición", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const instanceId = await draftInstance(ctx);
    await expect(
      declareFieldMedia(
        db.runtime,
        ctx,
        declaration({
          storedObjectId: stored.storedObjectId,
          kind: "sketch",
          surveyInstanceId: instanceId,
          section: "3.4 CROQUIS DEL PREDIO",
          source: "gallery",
        }),
      ),
    ).rejects.toThrow();
  });

  it("acepta una imagen de la galería sin posición", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const instanceId = await draftInstance(ctx);
    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({
        storedObjectId: stored.storedObjectId,
        kind: "sketch",
        location: null,
        locationOutcome: "not_attempted",
        surveyInstanceId: instanceId,
        section: "3.4 CROQUIS DEL PREDIO",
        source: "gallery",
      }),
    );
    const [row] = await db.migrator
      .select()
      .from(fieldSchema.fieldMedia)
      .where(eq(fieldSchema.fieldMedia.id, result.mediaId));
    expect(row?.source).toBe("gallery");
    expect(row?.location).toBeNull();
    expect(row?.locatedAt).toBeNull();
  });

  it("se niega si un croquis no nombra su ficha ni su apartado", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    await expect(
      declareFieldMedia(
        db.runtime,
        ctx,
        declaration({ storedObjectId: stored.storedObjectId, kind: "sketch", location: null }),
      ),
    ).rejects.toThrow(InvalidInput);
  });

  it("se niega si una fotografía de visita pretende nombrar un apartado", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const instanceId = await draftInstance(ctx);
    await expect(
      declareFieldMedia(
        db.runtime,
        ctx,
        declaration({
          storedObjectId: stored.storedObjectId,
          kind: "parcel",
          location: null,
          surveyInstanceId: instanceId,
          section: "3.4 CROQUIS DEL PREDIO",
          source: "camera",
        }),
      ),
    ).rejects.toThrow(InvalidInput);
  });

  /* 404 y no una negativa con nombre: una ficha ajena no se confirma que exista (ADR-016). */
  it("responde 404 a una ficha que no es de esta visita", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    await draftInstance(ctx);
    await expect(
      declareFieldMedia(
        db.runtime,
        ctx,
        declaration({
          storedObjectId: stored.storedObjectId,
          kind: "sketch",
          location: null,
          locationOutcome: "not_attempted",
          surveyInstanceId: randomUUID(),
          section: "3.4 CROQUIS DEL PREDIO",
          source: "camera",
        }),
      ),
    ).rejects.toThrow(NotFound);
  });
});

/**
 * Lo que manda un teléfono: la visita y el apartado, nunca la instancia.
 *
 * El dispositivo no conoce el identificador de la ficha del servidor y no tiene por qué: lo deduce
 * el servidor de la visita, que sí es suya. Esta es la forma en que llega un croquis desde la app
 * de campo, y la que debe seguir funcionando cuando el teléfono no sepa nada nuevo.
 */
describe("el croquis que llega del teléfono", () => {
  it("deduce la ficha de la visita cuando el dispositivo no la nombra", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    await db.migrator.execute(sql`
      update app.field_visit set status = 'IN_PROGRESS', completed_at = null where id = ${visitId}
    `);
    await processSyncCommands(db.runtime, ctx, [
      {
        commandId: randomUUID(),
        protocolVersion: FIELD_SYNC_PROTOCOL_VERSION,
        deviceRevision: 1,
        occurredAt: new Date().toISOString(),
        appVersion: "0.1.0",
        packSchemaVersion: FIELD_PACK_SCHEMA_VERSION,
        type: "survey.upsert_draft",
        payload: {
          assignmentId,
          visitId,
          surveyVersionId,
          answers: { has_concern: { kind: "boolean" as const, value: true } },
        },
      },
    ]);

    const result = await declareFieldMedia(
      db.runtime,
      ctx,
      declaration({
        storedObjectId: stored.storedObjectId,
        kind: "sketch",
        location: null,
        locationOutcome: "not_attempted",
        // Sin `surveyInstanceId`: es lo que manda la app.
        section: "3.4 CROQUIS DEL PREDIO – ÁREA DE TERRENO Y CONSTRUCCIÓN AFECTADOS",
        source: "file",
      }),
    );

    const [row] = await db.migrator
      .select()
      .from(fieldSchema.fieldMedia)
      .where(eq(fieldSchema.fieldMedia.id, result.mediaId));
    expect(row?.surveyInstanceId).not.toBeNull();
    expect(row?.surveyVersionId).toBe(surveyVersionId);
    expect(row?.source).toBe("file");
  });

  /*
   * Un paso, no una pérdida: el técnico guarda el borrador y adjunta entonces.
   *
   * La visita es **nueva** en vez de vaciar la de arriba, y no por comodidad: ni la fotografía ni
   * la respuesta se pueden retirar — `field_media_immutable()` y `assert_answer_editable()`
   * rechazan el DELETE incluso al rol migrador (invariante 9, ADR-032). Lo que hace falta es una
   * visita que todavía no tenga ficha, que es exactamente el estado del técnico que adjunta antes
   * de guardar.
   */
  it("se niega con esas palabras cuando la ficha todavía no existe", async () => {
    const { ctx, stored } = await storePhotograph(technician);
    const [semilla] = (
      await db.migrator.execute(sql`
        select fa.campaign_id, fa.assignee_membership_id, fa.assignee_user_id,
               p.provenance_id, p.side::text as side
          from app.field_assignment fa
          join app.parcel p on p.tenant_id = fa.tenant_id and p.id = fa.parcel_id
         where fa.tenant_id = ${w.tenantA.id} and fa.id = ${assignmentId}
      `)
    ).rows as unknown as Array<Record<string, string>>;
    const otraParcela = randomUUID();
    const otraAsignacion = randomUUID();
    const otraVisita = randomUUID();
    await db.migrator.execute(sql`
      insert into app.parcel (id, tenant_id, project_id, parcel_code, side, provenance_id)
      values (${otraParcela}, ${w.tenantA.id}, ${w.projectX.id}, 'PRED-CROQUIS-1',
              ${semilla!["side"]}::app.parcel_side, ${semilla!["provenance_id"]})
    `);
    await db.migrator.execute(sql`
      insert into app.field_assignment
        (id, tenant_id, project_id, campaign_id, parcel_id, assignee_membership_id,
         assignee_user_id, status, provenance_id)
      values (${otraAsignacion}, ${w.tenantA.id}, ${w.projectX.id}, ${semilla!["campaign_id"]},
              ${otraParcela}, ${semilla!["assignee_membership_id"]},
              ${semilla!["assignee_user_id"]}, 'PENDING', ${semilla!["provenance_id"]})
    `);
    await db.migrator.execute(sql`
      insert into app.field_visit
        (id, tenant_id, project_id, assignment_id, technician_user_id, started_at, status,
         location_outcome, provenance_id)
      values (${otraVisita}, ${w.tenantA.id}, ${w.projectX.id}, ${otraAsignacion},
              ${semilla!["assignee_user_id"]}, now(), 'IN_PROGRESS', 'not_attempted',
              ${semilla!["provenance_id"]})
    `);

    await expect(
      declareFieldMedia(
        db.runtime,
        ctx,
        declaration({
          assignmentId: otraAsignacion,
          visitId: otraVisita,
          storedObjectId: stored.storedObjectId,
          kind: "sketch",
          location: null,
          locationOutcome: "not_attempted",
          section: "3.4 CROQUIS DEL PREDIO",
          source: "camera",
        }),
      ),
    ).rejects.toThrow(/has not been started/u);
  });
});
