import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { mayDeleteLocalFile } from "@eia/domain/mobile";

import { declarationOf, decideMediaAck, type MediaDeclaration } from "../src/core/media-ack";
import {
  acknowledgeLooseMedia,
  insertLooseCapture,
  insertLooseMedia,
  listLooseMedia,
} from "../src/db/loose-repo";
import {
  acknowledgeLocalMedia,
  insertLocalMedia,
  listAllMedia,
  setMediaState,
} from "../src/db/repo";
import { openTestDatabase, type LocalTestDatabase } from "./support/local-db";

/**
 * **A photograph's only copy is released by a verified acknowledgement, and by nothing else.**
 *
 * The audited defect was three lines long: both acknowledgement paths wrote
 * `serverMediaId = localId` — the identifier the **device** minted at the shutter — into the
 * column `mayDeleteLocalFile` reads to decide whether the study holds the photograph. So the
 * answer was «yes» whatever the server had said, and since `dispositionFor` settles `superseded`
 * as `done`, a receipt meaning *your intent is obsolete* deleted the file.
 *
 * These tests are the floor under the fix: the object compared first, the holder, the digest, and
 * the outcome last.
 */

const OBJECT = randomUUID();
const LOCAL = randomUUID();
const HOLDER = randomUUID();
const DIGEST = "a".repeat(64);

const row = {
  localId: LOCAL,
  holderId: HOLDER,
  storedObjectId: OBJECT,
  sha256: DIGEST,
};

const declaration = (over: Partial<MediaDeclaration> = {}): MediaDeclaration => ({
  commandId: randomUUID(),
  localId: LOCAL,
  holderId: HOLDER,
  storedObjectId: OBJECT,
  sha256: DIGEST,
  outcome: "applied",
  ...over,
});

describe("what releases a photograph's local file", () => {
  it("an acknowledgement that matches, and the value stored is the server's object", () => {
    const decision = decideMediaAck(row, declaration());
    expect(decision.kind).toBe("acknowledged");
    if (decision.kind !== "acknowledged") return;
    // The **stored object's** id — never `LOCAL`, which is what the defect wrote.
    expect(decision.objectId).toBe(OBJECT);
    expect(decision.objectId).not.toBe(LOCAL);
  });

  it("a duplicate, because that is the server replaying its own receipt", () => {
    expect(decideMediaAck(row, declaration({ outcome: "duplicate" })).kind).toBe("acknowledged");
  });
});

describe("what does not release it", () => {
  it("a bare superseded — the receipt the defect deleted files on", () => {
    const decision = decideMediaAck(row, declaration({ outcome: "superseded" }));
    expect(decision).toEqual({ kind: "kept", reason: "not_acknowledged" });
  });

  it("a conflict or a rejection", () => {
    expect(decideMediaAck(row, declaration({ outcome: "conflict" })).kind).toBe("kept");
    expect(decideMediaAck(row, declaration({ outcome: "rejected" })).kind).toBe("kept");
  });

  it("an upload that has not finalized: there is no object to confirm", () => {
    /*
     * Checked **before** «already done». A row that never reached finalize has nothing the
     * server could be acknowledging, and the old code answered from `serverMediaId` without
     * looking at the object at all.
     */
    expect(decideMediaAck({ ...row, storedObjectId: null }, declaration())).toEqual({
      kind: "kept",
      reason: "object_unknown",
    });
    expect(decideMediaAck(row, declaration({ storedObjectId: null }))).toEqual({
      kind: "kept",
      reason: "object_unknown",
    });
  });

  it("an incompatible retry: the row now points at a different stored object", () => {
    // A second upload after a failed attempt mints a fresh object by design, so a receipt for the
    // first one is a receipt for a file the study no longer points at.
    expect(decideMediaAck(row, declaration({ storedObjectId: randomUUID() }))).toEqual({
      kind: "kept",
      reason: "object_mismatch",
    });
  });

  it("an acknowledgement of another photograph", () => {
    expect(decideMediaAck(row, declaration({ localId: randomUUID() }))).toEqual({
      kind: "kept",
      reason: "local_id_mismatch",
    });
  });

  it("an acknowledgement against another visit or folio", () => {
    expect(decideMediaAck(row, declaration({ holderId: randomUUID() }))).toEqual({
      kind: "kept",
      reason: "holder_mismatch",
    });
    expect(decideMediaAck({ ...row, holderId: null }, declaration())).toEqual({
      kind: "kept",
      reason: "holder_mismatch",
    });
  });

  it("a declaration whose digest is not this file's", () => {
    expect(decideMediaAck(row, declaration({ sha256: "b".repeat(64) }))).toEqual({
      kind: "kept",
      reason: "digest_mismatch",
    });
  });

  it("a loose row with no digest at all, which this application never writes", () => {
    expect(
      decideMediaAck({ ...row, sha256: null }, declaration({ sha256: null }), {
        requireDigest: true,
      }),
    ).toEqual({ kind: "kept", reason: "digest_unknown" });
  });

  it("but an older parcel row with no digest can still finish", () => {
    // `sha256` arrives with local migration 12; a photograph taken before the upgrade has none,
    // and refusing it for ever would hold a file and keep the sign-out guard blocked.
    expect(decideMediaAck({ ...row, sha256: null }, declaration({ sha256: null })).kind).toBe(
      "acknowledged",
    );
  });
});

describe("reading the declaration off the settled command", () => {
  it("takes the holder from the field the command actually carries", () => {
    const visit = declarationOf(
      {
        commandId: "c1",
        type: "media.declare",
        payload: { localId: LOCAL, visitId: HOLDER, storedObjectId: OBJECT },
      },
      "applied",
    );
    expect(visit?.holderId).toBe(HOLDER);
    const folio = declarationOf(
      {
        commandId: "c2",
        type: "loose.media.declare",
        payload: { localId: LOCAL, captureId: HOLDER, storedObjectId: OBJECT },
      },
      "applied",
    );
    expect(folio?.holderId).toBe(HOLDER);
  });

  it("refuses to read a command that is not a declaration", () => {
    expect(declarationOf({ commandId: "c3", type: "survey.submit" }, "applied")).toBeNull();
  });
});

describe("the loose acknowledgement, against a real database", () => {
  let database: LocalTestDatabase;
  const CAPTURE = randomUUID();
  const MEDIA = randomUUID();
  const STORED = randomUUID();

  beforeEach(async () => {
    database = openTestDatabase();
    await insertLooseCapture(database.db, {
      id: CAPTURE,
      folio: "F-0001",
      tenantSlug: "t",
      projectSlug: "p",
      technicianUserId: randomUUID(),
      surveyVersionId: randomUUID(),
      instrumentName: "Ficha",
      declaredRegime: "DEMO_SIMULATION",
      context: {},
    });
    await insertLooseMedia(database.db, {
      localId: MEDIA,
      captureId: CAPTURE,
      fileUri: "file:///loose/a.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 2048,
      sha256: DIGEST,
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
    await database.db.runAsync(
      "update local_loose_media set stored_object_id = ?, state = 'UPLOADING' where local_id = ?",
      STORED,
      MEDIA,
    );
  });

  afterEach(() => database.close());

  it("keeps the file and the cause when the receipt does not match", async () => {
    const decision = await acknowledgeLooseMedia(
      database.db,
      declaration({
        localId: MEDIA,
        holderId: CAPTURE,
        storedObjectId: STORED,
        outcome: "superseded",
      }),
    );
    expect(decision).toEqual({ kind: "kept", reason: "not_acknowledged" });

    const [stored] = await listLooseMedia(database.db, CAPTURE);
    // Nothing was released: the domain's own predicate still says the file must stay.
    expect(stored?.serverMediaId).toBeNull();
    expect(mayDeleteLocalFile({ state: stored!.state, serverMediaId: stored!.serverMediaId })).toBe(
      false,
    );
    // And the reason is on the row rather than nowhere.
    expect(stored?.lastError).toContain("not_acknowledged");
  });

  it("records the object, the command and the moment when it does match", async () => {
    const command = randomUUID();
    const decision = await acknowledgeLooseMedia(
      database.db,
      declaration({
        commandId: command,
        localId: MEDIA,
        holderId: CAPTURE,
        storedObjectId: STORED,
        outcome: "applied",
      }),
    );
    expect(decision.kind).toBe("acknowledged");

    const [stored] = await listLooseMedia(database.db, CAPTURE);
    expect(stored?.serverMediaId).toBe(STORED);
    expect(stored?.serverMediaId).not.toBe(MEDIA);
    expect(stored?.lastError).toBeNull();
    expect(mayDeleteLocalFile({ state: stored!.state, serverMediaId: stored!.serverMediaId })).toBe(
      true,
    );

    const ack = await database.db.getFirstAsync<{
      ack_command_id: string | null;
      ack_object_id: string | null;
      ack_at: string | null;
    }>(
      "select ack_command_id, ack_object_id, ack_at from local_loose_media where local_id = ?",
      MEDIA,
    );
    expect(ack?.ack_command_id).toBe(command);
    expect(ack?.ack_object_id).toBe(STORED);
    expect(ack?.ack_at).not.toBeNull();
  });

  it("writes nothing for a photograph this device does not hold", async () => {
    const decision = await acknowledgeLooseMedia(
      database.db,
      declaration({ localId: randomUUID() }),
    );
    expect(decision).toEqual({ kind: "kept", reason: "local_id_mismatch" });
    const [stored] = await listLooseMedia(database.db, CAPTURE);
    expect(stored?.serverMediaId).toBeNull();
    expect(stored?.lastError).toBeNull();
  });
});

/**
 * **The parcel path, against a real database.**
 *
 * `sync/media.ts`'s `acknowledgeMedia` cannot be imported here — it reaches `expo-crypto`, which
 * does not load outside a device runtime — so what is exercised is everything it composes: the
 * stored row as `listAllMedia` reads it, `decideMediaAck` over it, the write
 * `acknowledgeLocalMedia` performs, and the domain predicate that releases the file. The three
 * steps below are the function's own, in its own order.
 */
describe("the parcel acknowledgement, against a real database", () => {
  let database: LocalTestDatabase;
  const ASSIGNMENT = randomUUID();
  const MEDIA = randomUUID();
  const STORED = randomUUID();

  /** What `acknowledgeMedia` does with a decision, and nothing more. */
  const settle = async (declared: MediaDeclaration) => {
    const stored = (await listAllMedia(database.db)).find((entry) => entry.localId === MEDIA)!;
    const decision = decideMediaAck(
      {
        localId: stored.localId,
        holderId: stored.visitId,
        storedObjectId: stored.storedObjectId,
        sha256: stored.sha256,
      },
      declared,
    );
    if (decision.kind === "acknowledged") {
      await acknowledgeLocalMedia(database.db, MEDIA, {
        objectId: decision.objectId,
        commandId: decision.commandId,
      });
    } else if (decision.kind === "kept") {
      await setMediaState(database.db, MEDIA, { lastError: decision.reason });
    }
    return decision;
  };

  const current = async () => {
    const stored = (await listAllMedia(database.db)).find((entry) => entry.localId === MEDIA)!;
    return {
      ...stored,
      releasable: mayDeleteLocalFile({
        state: stored.state,
        serverMediaId: stored.serverMediaId,
      }),
    };
  };

  beforeEach(async () => {
    database = openTestDatabase();
    await insertLocalMedia(database.db, {
      localId: MEDIA,
      assignmentLocalId: ASSIGNMENT,
      visitServerId: HOLDER,
      fileUri: `file:///data/eia-field/media/${MEDIA}.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 1_800_000,
      sha256: DIGEST,
      kind: "parcel",
      note: null,
      locationOutcome: "not_attempted",
      locationSession: null,
    });
    await database.db.runAsync(
      "update local_media set stored_object_id = ?, state = 'UPLOADING' where local_id = ?",
      STORED,
      MEDIA,
    );
  });

  afterEach(() => database.close());

  it("binds the row to the object the server named, and only then releases the file", async () => {
    const decision = await settle(
      declaration({ localId: MEDIA, holderId: HOLDER, storedObjectId: STORED }),
    );
    expect(decision).toMatchObject({ kind: "acknowledged", objectId: STORED });

    const after = await current();
    // The **server's** object, never the identifier this device minted at the shutter.
    expect(after.serverMediaId).toBe(STORED);
    expect(after.serverMediaId).not.toBe(MEDIA);
    expect(after.releasable).toBe(true);
  });

  it("conflicts and keeps the file when the same photograph names a different object", async () => {
    const decision = await settle(
      declaration({ localId: MEDIA, holderId: HOLDER, storedObjectId: randomUUID() }),
    );
    expect(decision).toEqual({ kind: "kept", reason: "object_mismatch" });

    const after = await current();
    expect(after.serverMediaId).toBeNull();
    expect(after.releasable).toBe(false);
    expect(after.fileUri).toContain(MEDIA);
    expect(after.lastError).toContain("object_mismatch");
  });

  it("does not conclude «done» from the row already being delivered", async () => {
    // First the real acknowledgement, which does release the file.
    await settle(declaration({ localId: MEDIA, holderId: HOLDER, storedObjectId: STORED }));
    expect((await current()).releasable).toBe(true);

    /*
     * Now a second declaration naming a different object. The decision is reached from the object,
     * the holder and the digest — the row's state is not an input to it at all — so a row that is
     * already `UPLOADED` cannot shortcut a mismatching receipt into an acknowledgement.
     */
    const decision = await settle(
      declaration({ localId: MEDIA, holderId: HOLDER, storedObjectId: randomUUID() }),
    );
    expect(decision).toEqual({ kind: "kept", reason: "object_mismatch" });
    // And the binding that was verified is not rewritten by the one that was not.
    expect((await current()).serverMediaId).toBe(STORED);
  });

  it("refuses an acknowledgement addressed to another visit", async () => {
    const decision = await settle(
      declaration({ localId: MEDIA, holderId: randomUUID(), storedObjectId: STORED }),
    );
    expect(decision).toEqual({ kind: "kept", reason: "holder_mismatch" });
    expect((await current()).releasable).toBe(false);
  });
});
