import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  insertLooseCapture,
  insertLooseMedia,
  listLooseMedia,
  listLooseMediaForScope,
  looseEntityScopes,
  looseScopesAwaitingSync,
} from "../src/db/loose-repo";
import { enqueue, pendingCommands } from "../src/db/repo";
import { openTestDatabase, type LocalTestDatabase } from "./support/local-db";

/**
 * **Every command and every photograph is separated by holder and by scope.**
 *
 * A technician's phone holds interviews from whichever projects they have worked in — that is the
 * point of an interview that needs no assignment. The synchronisation took `scopes[0]`, so the
 * second project's folios were never attempted at all: not refused, not reported, just silently
 * left behind while the screen said the queue had run. And the push filtered the outbox by
 * **kind** rather than by scope, so one project's commands went to the other project's endpoint,
 * where they can only be rejected.
 *
 * These assertions are over the reads the engine now builds its per-scope passes from.
 */

const TECHNICIAN = randomUUID();
const SURVEY = randomUUID();

describe("a phone holding folios from two projects", () => {
  let database: LocalTestDatabase;
  const A = randomUUID();
  const B = randomUUID();
  const MEDIA_A = randomUUID();
  const MEDIA_B = randomUUID();

  const capture = async (id: string, projectSlug: string) =>
    insertLooseCapture(database.db, {
      id,
      folio: `F-${projectSlug}`,
      tenantSlug: "demo-consultancy",
      projectSlug,
      technicianUserId: TECHNICIAN,
      surveyVersionId: SURVEY,
      instrumentName: "Ficha",
      declaredRegime: "DEMO_SIMULATION",
      context: {},
    });

  const photograph = async (localId: string, captureId: string) =>
    insertLooseMedia(database.db, {
      localId,
      captureId,
      fileUri: `file:///loose/${localId}.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 1024,
      sha256: "c".repeat(64),
      kind: "other",
      note: null,
      location: {
        latitude: null,
        longitude: null,
        accuracyM: null,
        outcome: "not_attempted",
        locatedAt: null,
      },
    });

  beforeEach(async () => {
    database = openTestDatabase();
    await capture(A, "road-a");
    await capture(B, "road-b");
    await photograph(MEDIA_A, A);
    await photograph(MEDIA_B, B);
  });

  afterEach(() => database.close());

  it("reports both scopes as awaiting synchronisation", async () => {
    const scopes = await looseScopesAwaitingSync(database.db);
    expect(scopes.map((scope) => scope.projectSlug).sort()).toEqual(["road-a", "road-b"]);
  });

  it("uploads only the photographs of the scope it was given", async () => {
    // The whole-device read is still there, and still device-wide — the sweep uses it, because
    // deleting a file whose acknowledgement is verified does not depend on a project.
    expect(await listLooseMedia(database.db)).toHaveLength(2);

    const forA = await listLooseMediaForScope(database.db, {
      tenantSlug: "demo-consultancy",
      projectSlug: "road-a",
    });
    expect(forA.map((row) => row.localId)).toEqual([MEDIA_A]);
    const forB = await listLooseMediaForScope(database.db, {
      tenantSlug: "demo-consultancy",
      projectSlug: "road-b",
    });
    expect(forB.map((row) => row.localId)).toEqual([MEDIA_B]);
  });

  it("does not leak a photograph across tenants that share a project slug", async () => {
    const other = randomUUID();
    await insertLooseCapture(database.db, {
      id: other,
      folio: "F-other",
      tenantSlug: "another-firm",
      projectSlug: "road-a",
      technicianUserId: TECHNICIAN,
      surveyVersionId: SURVEY,
      instrumentName: "Ficha",
      declaredRegime: "DEMO_SIMULATION",
      context: {},
    });
    const mine = await listLooseMediaForScope(database.db, {
      tenantSlug: "demo-consultancy",
      projectSlug: "road-a",
    });
    expect(mine.map((row) => row.localId)).toEqual([MEDIA_A]);
    expect(await looseScopesAwaitingSync(database.db)).toHaveLength(3);
  });

  it("says which project every queued loose command belongs to", async () => {
    const scopes = await looseEntityScopes(database.db);
    // A capture and a photograph alike, by their own local id: the outbox row carries neither.
    expect(scopes.get(A)?.projectSlug).toBe("road-a");
    expect(scopes.get(B)?.projectSlug).toBe("road-b");
    expect(scopes.get(MEDIA_A)?.projectSlug).toBe("road-a");
    expect(scopes.get(MEDIA_B)?.projectSlug).toBe("road-b");
    expect(scopes.get(randomUUID())).toBeUndefined();
  });

  it("lets a failure on the first photograph leave the second folio alone", async () => {
    /*
     * The queue is one table for every kind, so the engine's per-scope filter is what keeps one
     * project's failure out of another's request. Here: the two commands exist, and partitioning
     * them by scope gives one each — which is what `pushLooseScope` sends.
     */
    await enqueue(database.db, {
      entityKind: "loose-media",
      entityLocalId: MEDIA_A,
      command: {
        commandId: randomUUID(),
        type: "loose.media.declare",
        appVersion: "test",
        deviceRevision: 0,
        occurredAt: new Date().toISOString(),
        payload: { localId: MEDIA_A, captureId: A, storedObjectId: randomUUID() },
      } as never,
    });
    await enqueue(database.db, {
      entityKind: "loose-media",
      entityLocalId: MEDIA_B,
      command: {
        commandId: randomUUID(),
        type: "loose.media.declare",
        appVersion: "test",
        deviceRevision: 0,
        occurredAt: new Date().toISOString(),
        payload: { localId: MEDIA_B, captureId: B, storedObjectId: randomUUID() },
      } as never,
    });

    const scopes = await looseEntityScopes(database.db);
    const queue = await pendingCommands(database.db, 50);
    const forScope = (projectSlug: string) =>
      queue.filter((row) => scopes.get(row.entityLocalId)?.projectSlug === projectSlug);

    expect(queue).toHaveLength(2);
    expect(forScope("road-a").map((row) => row.entityLocalId)).toEqual([MEDIA_A]);
    expect(forScope("road-b").map((row) => row.entityLocalId)).toEqual([MEDIA_B]);
  });
});
