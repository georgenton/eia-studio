import { deriveFolio } from "@eia/domain/mobile";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  insertLooseCapture,
  insertLooseMedia,
  readLooseCapture,
  readStandingOfCapture,
  setLooseState,
} from "../src/db/loose-repo";
import { recordLooseLinkLocally } from "../src/db/temporary-repo";
import { openTestDatabase, type LocalTestDatabase } from "./support/local-db";

/**
 * Three questions, three answers, read from this device's own rows.
 *
 * `readLooseCaptureStanding` was written with the placement work and **nothing rendered it**: the
 * screen showed one state chip and a hardcoded *«Sin predio asignado todavía»*, so the three facts
 * a technician actually asks about were answered by one word that knew only whether they had
 * pressed a button. These assertions are over the reader that feeds the card, because the facts it
 * must not invent are facts about rows — `server_id`, the live placement, the unacknowledged
 * photographs — and not about React state.
 */
const TENANT = "vision-ambiental";
const PROJECT = "bramadora-la-alegria";
const TECHNICIAN = "11111111-1111-4111-8111-111111111111";
const SURVEY = "22222222-2222-4222-8222-222222222222";
const CAPTURE = "33333333-3333-4333-8333-333333333333";
const PARCEL = "44444444-4444-4444-8444-444444444444";

let database: LocalTestDatabase;

beforeEach(async () => {
  database = await openTestDatabase();
  await insertLooseCapture(database.db, {
    id: CAPTURE,
    folio: deriveFolio(CAPTURE),
    tenantSlug: TENANT,
    projectSlug: PROJECT,
    technicianUserId: TECHNICIAN,
    surveyVersionId: SURVEY,
    instrumentName: "Ficha socioeconómica",
    declaredRegime: "DEMO_SIMULATION",
    context: { placeReference: "Casa comunal" },
  });
});

afterEach(async () => {
  await database.close();
});

const standing = async () => {
  const capture = await readLooseCapture(database.db, CAPTURE);
  if (capture === null) throw new Error("la ficha debería existir");
  return readStandingOfCapture(database.db, capture);
};

describe("where one loose capture stands", () => {
  it("starts as an unfinished interview, on the phone, with nowhere to belong", async () => {
    const now = await standing();
    expect(now.interview).toBe("DRAFT");
    expect(now.sync).toBe("HELD_ON_DEVICE");
    expect(now.territorial).toBe("UNLINKED");
    expect(now.photosPending).toBe(0);
    expect(now.headline).toBe("HELD_ON_DEVICE");
  });

  it("does not call a submitted interview backed up until the server says so", async () => {
    // The technician finished and the phone has no signal. This is the claim that costs a day of
    // field work when it turns out to be false.
    await setLooseState(database.db, CAPTURE, "READY_TO_SYNC", {
      submittedLocallyAt: new Date().toISOString(),
    });

    const pressed = await standing();
    expect(pressed.interview).toBe("SUBMITTED");
    expect(pressed.sync).toBe("HELD_ON_DEVICE");
    expect(pressed.headline).toBe("HELD_ON_DEVICE");

    // `synced_at` moves on an *attempt*, so it must not be what decides this.
    await setLooseState(database.db, CAPTURE, "READY_TO_SYNC", {
      syncedAt: new Date().toISOString(),
    });
    expect((await standing()).sync).toBe("HELD_ON_DEVICE");

    // Only the server's own identifier does.
    await setLooseState(database.db, CAPTURE, "SYNCED", {
      serverId: "55555555-5555-4555-8555-555555555555",
    });
    const acknowledged = await standing();
    expect(acknowledged.sync).toBe("BACKED_UP");
    expect(acknowledged.headline).toBe("SUBMITTED");
  });

  it("reads a draft the server has but nobody has placed as awaiting cartography", async () => {
    // A draft that was pushed and acknowledged: the interview is not finished, the answers so far
    // are on the server, and nobody has said where it belongs. The state stays editable, because
    // the technician has not finished asking.
    await setLooseState(database.db, CAPTURE, "DRAFT", {
      serverId: "55555555-5555-4555-8555-555555555555",
    });
    const now = await standing();
    // Not an error and not a failure to sync: what is missing is a decision somebody else takes.
    expect(now.interview).toBe("DRAFT");
    expect(now.sync).toBe("BACKED_UP");
    expect(now.headline).toBe("AWAITING_CARTOGRAPHY");
  });

  it("reads the placement this device made, before the server has answered about it", async () => {
    await recordLooseLinkLocally(database.db, {
      id: "66666666-6666-4666-8666-666666666666",
      captureId: CAPTURE,
      temporaryParcelId: PARCEL,
      reason: "La vivienda está sobre el eje y no figura en la cartografía entregada",
      commandId: "77777777-7777-4777-8777-777777777777",
    });

    const now = await standing();
    // A placement is a territorial fact and says nothing about synchronisation: the capture is
    // still only on the phone.
    expect(now.territorial).toBe("LINKED_TO_TEMPORARY_PARCEL");
    expect(now.sync).toBe("HELD_ON_DEVICE");
    expect(now.headline).toBe("HELD_ON_DEVICE");
  });

  it("counts the photographs the server has not acknowledged, and only those", async () => {
    for (const localId of [
      "88888888-8888-4888-8888-888888888881",
      "88888888-8888-4888-8888-888888888882",
    ]) {
      await insertLooseMedia(database.db, {
        localId,
        captureId: CAPTURE,
        fileUri: `file:///loose-media/${localId}.jpg`,
        mimeType: "image/jpeg",
        sizeBytes: 2048,
        sha256: "a".repeat(64),
        kind: "other",
        note: null,
        location: {
          latitude: null,
          longitude: null,
          accuracyM: null,
          outcome: "unavailable",
          locatedAt: null,
        },
      });
    }
    expect((await standing()).photosPending).toBe(2);

    // The acknowledgement path itself — the stored object, the digest, the holder, which outcomes
    // count — is `media-hold.test.ts`; what is asserted here is the **counter**, so the row is put
    // in the state that path leaves it in.
    await database.db.runAsync(
      "update local_loose_media set state = 'UPLOADED', server_media_id = ? where local_id = ?",
      "99999999-9999-4999-8999-999999999991",
      "88888888-8888-4888-8888-888888888881",
    );

    // One acknowledged, one still held. A capture whose answers arrived and whose photograph did
    // not is not backed up in the sense a technician means when they ask whether they can go home.
    expect((await standing()).photosPending).toBe(1);
  });
});
