import { deriveFolio, isFolio } from "@eia/domain/mobile";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { detectImageFormat } from "../src/core/image-format";
import { LOOSE_CATALOGUES, type LooseCopy } from "../src/core/loose-copy";
import { looseSurveyFor, looseWorkOf } from "../src/core/loose-work";
import { packLooseWorkSchema } from "@eia/field-sync-contract";
import {
  looseDraftCommand,
  looseMediaDeclareCommand,
  looseOpenCommand,
  looseSubmitCommand,
} from "../src/core/loose-commands";
import {
  insertLooseCapture,
  insertLooseMedia,
  listLooseCaptures,
  looseDraftNeedsQueueing,
  looseScopesAwaitingSync,
  markLooseDraftQueued,
  readLooseAnswers,
  saveLooseAnswer,
  summariseLoosePending,
} from "../src/db/loose-repo";
import {
  enqueue,
  markSurveyDraftQueued,
  readAnswerEntries,
  saveAnswer,
  surveyDraftNeedsQueueing,
} from "../src/db/repo";
import { summarisePendingWork } from "../src/db/repo-v4";
import {
  asFreshHandle,
  openTestDatabase,
  openTestDatabaseAtVersion,
  upgrade,
  type LocalTestDatabase,
} from "./support/local-db";

/**
 * An interview captured before the predio it belongs to exists, on a phone with no signal.
 *
 * The scenario these assertions serve is the owner's own: a clean install, no invitation, no
 * campaign, no parcel and no geometry; two interviews of the same sheet at one assembly, marked
 * A and B, two photographs on A only, both saved incomplete, the application closed and reopened.
 * What has to be true afterwards is that the device found **two** of them, told apart, with the
 * photographs where they were taken and nothing invented.
 */

const TENANT = "demo-consultancy";
const PROJECT = "road-a";
const TECHNICIAN = "11111111-1111-7111-8111-111111111111";
const SURVEY = "22222222-2222-7222-8222-222222222222";
const A = "33333333-3333-7333-8333-333333333333";
const B = "44444444-4444-7444-8444-444444444444";

async function open(
  database: LocalTestDatabase,
  id: string,
  placeReference: string,
): Promise<void> {
  await insertLooseCapture(database.db, {
    id,
    folio: deriveFolio(id),
    tenantSlug: TENANT,
    projectSlug: PROJECT,
    technicianUserId: TECHNICIAN,
    surveyVersionId: SURVEY,
    instrumentName: "Ficha socioeconómica",
    declaredRegime: "DEMO_SIMULATION",
    context: { placeReference },
  });
}

/** An assignment and its sheet, so the ordinary path can be compared with the loose one. */
function seedAssignmentSurvey(database: LocalTestDatabase): void {
  database.raw.exec(
    `insert into local_assignment
       (id, parcel_code, sector_label, chainage_label, side, server_status, open_visit_id,
        instance_id, instance_status, revision, revoked_at, conflict_reason, updated_at)
     values ('a1', 'P-001', null, null, null, 'PENDING', null, null, null, 1, null, null,
             '2026-12-01T00:00:00.000Z')`,
  );
  database.raw.exec(
    `insert into local_survey
       (id, assignment_id, visit_id, server_id, survey_version_id, state, device_revision,
        conflict_reason, submitted_locally_at, synced_at, updated_at)
     values ('s1', 'a1', null, null, '${SURVEY}', 'DRAFT', 0, null, null, null,
             '2026-12-01T00:00:00.000Z')`,
  );
}

describe("the folio", () => {
  it("is derived on the device, needs no network, and reads back as a folio", () => {
    const folio = deriveFolio(A);
    expect(isFolio(folio)).toBe(true);
    expect(folio).toBe(deriveFolio(A));
  });

  it("tells two interviews of the same sheet apart", () => {
    // The owner's A and B. Two interviews at one assembly, against one questionnaire, with
    // whatever the technician wrote about the place — and they are two things, always.
    expect(deriveFolio(A)).not.toBe(deriveFolio(B));
  });

  it("carries no person and no identifier of one", () => {
    // Crockford base-32 of the identifier's low bits, and nothing else: the title a technician
    // reads can never become somebody's name.
    expect(deriveFolio(A)).toMatch(/^E-[0-9A-HJKMNP-TV-Z]+$/);
  });
});

describe("two interviews of the same sheet", () => {
  let database: LocalTestDatabase;
  beforeEach(() => {
    database = openTestDatabase();
  });
  afterEach(() => database.close());

  it("are two rows, found separately after the application is restarted", async () => {
    await open(database, A, "Casa junto a la escuela");
    await open(database, B, "Casa junto a la escuela");

    // A fresh adapter over the same file: nothing of the previous process survives except what
    // SQLite persisted, which is what closing and reopening the application means here.
    const reopened = asFreshHandle(database.raw);
    const rows = await listLooseCaptures(reopened);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.folio)).size).toBe(2);
  });

  it("are never merged by a coincidence of the words the technician wrote", async () => {
    // Two households at one assembly write the same place name. Deduplicating on it — or on a
    // GPS coincidence — would throw an interview away, which is the one thing that must not
    // happen to work nobody can recapture.
    await open(database, A, "Mismo texto");
    await open(database, B, "Mismo texto");
    const rows = await listLooseCaptures(database.db);
    expect(rows.map((row) => row.id).sort()).toEqual([A, B].sort());
  });

  it("holds the photographs on the interview they were taken for, and not on the other", async () => {
    await open(database, A, "A");
    await open(database, B, "B");
    for (const localId of [
      "55555555-5555-7555-8555-555555555555",
      "66666666-6666-7666-8666-666666666666",
    ]) {
      await insertLooseMedia(database.db, {
        localId,
        captureId: A,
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
          outcome: "not_attempted",
          locatedAt: null,
        },
      });
    }
    const rows = await listLooseCaptures(asFreshHandle(database.raw));
    expect(rows.find((row) => row.id === A)?.photographs).toBe(2);
    expect(rows.find((row) => row.id === B)?.photographs).toBe(0);
  });

  it("is pushable with no work pack at all, because it carries its own scope", async () => {
    // The clean-install case. Every other local entity reads its tenant and project from
    // `work_pack`; a loose capture records them on its own row, which is what lets the no-pack
    // synchronisation path have a request to make.
    await open(database, A, "A");
    const scopes = await looseScopesAwaitingSync(database.db);
    expect(scopes).toEqual([
      { tenantSlug: TENANT, projectSlug: PROJECT, technicianUserId: TECHNICIAN },
    ]);
  });
});

describe("what the technician typed", () => {
  let database: LocalTestDatabase;
  beforeEach(() => {
    database = openTestDatabase();
  });
  afterEach(() => database.close());

  /*
   * ## The audited defect, reproduced as a round trip
   *
   * `screens/survey.tsx` kept the typed text in React state and `saveAnswer` persisted the
   * *interpreted* answer, so reopening a sheet read back the reading and not the writing:
   * `"1,23.5"` and `"-"` came back **blank**, and `"15,"` came back `"15"`. The first two take
   * away the correction the person was about to make; the third silently changes what they wrote.
   *
   * Through a **fresh handle**, because "on reopen" is the whole claim.
   */
  const AWKWARD = ["1,23.5", "-", "15,", "", "  ", "-0,", "1.234,56"];

  it("survives save and reopen exactly, for a loose interview", async () => {
    await open(database, A, "A");
    for (const [index, text] of AWKWARD.entries()) {
      await saveLooseAnswer(database.db, A, `Q${index}`, { kind: "blank" }, text);
    }
    const restored = await readLooseAnswers(asFreshHandle(database.raw), A);
    for (const [index, text] of AWKWARD.entries()) {
      expect(restored.editTexts[`Q${index}`]).toBe(text);
    }
  });

  it("survives save and reopen exactly, for an ordinary assignment's sheet", async () => {
    seedAssignmentSurvey(database);
    for (const [index, text] of AWKWARD.entries()) {
      await saveAnswer(database.db, "s1", `Q${index}`, { kind: "blank" }, text);
    }
    const restored = await readAnswerEntries(asFreshHandle(database.raw), "s1");
    for (const [index, text] of AWKWARD.entries()) {
      expect(restored.editTexts[`Q${index}`]).toBe(text);
    }
  });

  it("is absent, rather than empty, when the control produced the answer itself", async () => {
    // A switch, an option, a date from a calendar: there are no characters to keep, and storing
    // `""` would make the screen show an empty text field where it should show the control's own
    // value.
    await open(database, A, "A");
    await saveLooseAnswer(database.db, A, "Q", { kind: "boolean", value: true }, null);
    const restored = await readLooseAnswers(asFreshHandle(database.raw), A);
    expect(restored.editTexts.Q).toBeUndefined();
    expect(restored.answers.Q).toEqual({ kind: "boolean", value: true });
  });

  it("is overwritten when the question is corrected, never appended to", async () => {
    await open(database, A, "A");
    await saveLooseAnswer(database.db, A, "Q", { kind: "blank" }, "15,");
    await saveLooseAnswer(database.db, A, "Q", { kind: "number", value: 15.5 }, "15,5");
    const restored = await readLooseAnswers(asFreshHandle(database.raw), A);
    expect(restored.editTexts.Q).toBe("15,5");
    expect(restored.answers.Q).toEqual({ kind: "number", value: 15.5 });
  });
});

describe("pressing Guardar borrador twice", () => {
  let database: LocalTestDatabase;
  beforeEach(() => {
    database = openTestDatabase();
  });
  afterEach(() => database.close());

  /*
   * The defect: `saveDraft` enqueued a command on every press, with no guard — the opposite of
   * what `core/media.ts` does for a photograph. Four presses produced four identical deliveries,
   * and a pending count that went **up** when somebody was being careful.
   */
  it("delivers nothing the second time, when nothing was edited", async () => {
    await open(database, A, "A");
    await saveLooseAnswer(database.db, A, "Q", { kind: "number", value: 1 }, "1");

    expect(await looseDraftNeedsQueueing(database.db, A)).toBe(true);
    await enqueue(database.db, {
      command: { commandId: "c1", type: "loose.upsert_draft" },
      entityKind: "loose",
      entityLocalId: A,
    });
    await markLooseDraftQueued(database.db, A);

    expect(await looseDraftNeedsQueueing(database.db, A)).toBe(false);
  });

  it("delivers again as soon as one answer changes", async () => {
    // Either condition alone is not enough: a stale draft waiting in the queue carries the older
    // answers, and its `commandId` must not be reused for newer ones.
    await open(database, A, "A");
    await enqueue(database.db, {
      command: { commandId: "c1", type: "loose.upsert_draft" },
      entityKind: "loose",
      entityLocalId: A,
    });
    await markLooseDraftQueued(database.db, A);
    // One keystroke, which may well land in the same millisecond as the press before it — the
    // case a timestamp comparison got wrong, and the reason the watermark is a counter.
    await saveLooseAnswer(database.db, A, "Q", { kind: "number", value: 2 }, "2");
    expect(await looseDraftNeedsQueueing(database.db, A)).toBe(true);
  });

  it("applies the same rule to an ordinary assignment's sheet", async () => {
    seedAssignmentSurvey(database);
    expect(await surveyDraftNeedsQueueing(database.db, "s1")).toBe(true);
    await enqueue(database.db, {
      command: { commandId: "c2", type: "survey.upsert_draft" },
      entityKind: "survey",
      entityLocalId: "s1",
    });
    await markSurveyDraftQueued(database.db, "s1");
    expect(await surveyDraftNeedsQueueing(database.db, "s1")).toBe(false);

    await saveAnswer(database.db, "s1", "Q", { kind: "blank" }, "-");
    expect(await surveyDraftNeedsQueueing(database.db, "s1")).toBe(true);
  });
});

describe("what the device says it is holding", () => {
  let database: LocalTestDatabase;
  beforeEach(() => {
    database = openTestDatabase();
  });
  afterEach(() => database.close());

  it("counts a loose interview and its photographs into the existing kinds", async () => {
    // Not two new kinds: `unsyncedSurveys` already means *captured here and not on the server*
    // and a loose interview is one. A technician reading «1 ficha sin enviar · 1 encuesta suelta
    // sin enviar» would be reading one fact twice.
    await open(database, A, "A");
    await insertLooseMedia(database.db, {
      localId: "77777777-7777-7777-8777-777777777777",
      captureId: A,
      fileUri: "file:///loose-media/x.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 10,
      sha256: "b".repeat(64),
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
    // `drafts` es un subconjunto de `unsent`, no un sumando: la entrevista está escrita a medias,
    // así que es a la vez trabajo que el teléfono tiene y trabajo que ninguna conexión salda
    // (TD-187).
    expect(await summariseLoosePending(database.db)).toEqual({ unsent: 1, drafts: 1, media: 1 });
    const summary = await summarisePendingWork(database.db);
    expect(summary.unsyncedSurveys).toBe(1);
    expect(summary.pendingMedia).toBe(1);
  });
});

describe("migration 11", () => {
  it("keeps a device's drafts, outbox and photographs through the upgrade", async () => {
    // A technician in the field when the application updates. Losing an assignment never
    // authorizes deleting unconfirmed work, and neither does changing the schema.
    const database = openTestDatabaseAtVersion(10);
    try {
      seedAssignmentSurvey(database);
      database.raw.exec(
        `insert into local_answer (survey_id, question_code, answer_json, updated_at)
         values ('s1', 'Q', '{"kind":"blank"}', '2026-12-01T00:00:00.000Z')`,
      );

      upgrade(database, 10);

      const after = asFreshHandle(database.raw);
      const restored = await readAnswerEntries(after, "s1");
      expect(restored.answers.Q).toEqual({ kind: "blank" });
      // The new column exists and is null on a row written before it did — which the queue guard
      // reads as "send", the safe direction.
      expect(restored.editTexts.Q).toBeUndefined();
      expect(await surveyDraftNeedsQueueing(after, "s1")).toBe(true);
      // And the loose tables are there, empty.
      expect(await listLooseCaptures(after)).toEqual([]);
    } finally {
      database.close();
    }
  });
});

describe("the pack's loose section", () => {
  /*
   * Built through **the contract's own schema**, not a hand-written object.
   *
   * A test that asserted against a shape I had typed out myself would keep passing while the
   * server moved — which is exactly how a device ends up unable to read a pack that is correct.
   * `packLooseWorkSchema.parse` fails here if the section's shape changes, which is the point.
   */
  const section = packLooseWorkSchema.parse({
    surveys: [
      {
        instrumentName: "Ficha socioeconómica",
        surveyVersion: {
          id: SURVEY,
          versionLabel: "v2",
          templateName: "Ficha socioeconómica por predio",
          status: "PUBLISHED",
          questions: [
            {
              code: "Q1",
              ordinal: 0,
              type: "INTEGER",
              prompt: "¿Cuántas personas habitan la vivienda?",
              helpText: null,
              required: true,
              sensitivity: "ORDINARY",
              section: "Vivienda",
              options: [],
              translations: {
                en: {
                  prompt: "How many people live in the dwelling?",
                  helpText: null,
                  section: "Dwelling",
                  options: {},
                },
              },
            },
          ],
        },
      },
    ],
  });

  it("is tolerated being absent, because a server that predates it sends nothing", () => {
    // `nullish` in `workPackSchema`, and sent only to a client that declared
    // `supports.looseCapture`. Absent means **do not offer to open an interview** — never offer
    // to open one against nothing.
    expect(looseWorkOf(null)).toBeNull();
    expect(looseWorkOf({ looseWork: null } as never)).toBeNull();
    expect(looseWorkOf({} as never)).toBeNull();
  });

  it("is read into what the screens need when it is there", () => {
    const work = looseWorkOf({ looseWork: section } as never);
    expect(work?.surveys).toHaveLength(1);
    expect(work?.surveys[0]).toMatchObject({
      surveyVersionId: SURVEY,
      instrumentName: "Ficha socioeconómica",
      versionLabel: "v2",
    });
    expect(work?.surveys[0]?.questions).toHaveLength(1);
  });

  it("answers null for a questionnaire this device does not hold", () => {
    // A recoverable state with an action — synchronise — and deliberately **not** "open the first
    // sheet instead", which is the defect `packForAssignment` was corrected for: it would record
    // answers against a form nobody asked.
    expect(looseSurveyFor({ looseWork: section } as never, A)).toBeNull();
    expect(looseSurveyFor({ looseWork: section } as never, SURVEY)?.versionLabel).toBe("v2");
  });
});

describe("a photograph's format", () => {
  it("is read from the file's own first bytes", () => {
    expect(detectImageFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toEqual({
      mimeType: "image/jpeg",
      extension: ".jpg",
    });
    expect(
      detectImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toEqual({ mimeType: "image/png", extension: ".png" });
  });

  it("is refused rather than relabelled when it is something else", () => {
    /*
     * The defect: `asset.mimeType === "image/png" ? "image/png" : "image/jpeg"` declared JPEG for
     * anything that was not PNG, and the same collapse chose the extension. A HEIC from an iPhone
     * was uploaded, stored and declared as a JPEG; the server verifies the first bytes, so the
     * upload was refused and the technician read that the provider rejected a photograph they
     * watched themselves take.
     */
    const heic = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    expect(detectImageFormat(heic)).toBeNull();
    expect(detectImageFormat(webp)).toBeNull();
    expect(detectImageFormat(new Uint8Array())).toBeNull();
    // A truncated PNG signature is not a PNG. Eight bytes, all of them.
    expect(detectImageFormat(new Uint8Array([0x89, 0x50, 0x4e]))).toBeNull();
  });
});

describe("the words on screen", () => {
  it("are complete in both languages", () => {
    // ADR-029's substance, asserted rather than hoped for: a key present in one catalogue and
    // missing from the other is how a screen ends up printing its own key at a technician.
    const es = Object.keys(LOOSE_CATALOGUES["es-EC"]).sort();
    const en = Object.keys(LOOSE_CATALOGUES.en).sort();
    expect(en).toEqual(es);
    for (const catalogue of Object.values(LOOSE_CATALOGUES)) {
      for (const [key, value] of Object.entries(catalogue as unknown as LooseCopy)) {
        expect(value, key).not.toBe("");
      }
    }
  });

  it("never renders a stored value", () => {
    // Invariant 13 and ADR-025: a label for the state, never the state. No SCREAMING_SNAKE_CASE
    // and no enum reaches a screen through this catalogue.
    for (const catalogue of Object.values(LOOSE_CATALOGUES)) {
      for (const [key, value] of Object.entries(catalogue as unknown as LooseCopy)) {
        expect(value, key).not.toMatch(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/);
        expect(value, key).not.toContain("DEMO_SIMULATION");
      }
    }
  });
});

describe("losing an assignment never authorizes deleting unconfirmed work", () => {
  let database: LocalTestDatabase;
  beforeEach(() => {
    database = openTestDatabase();
  });
  afterEach(() => database.close());

  it("keeps a loose interview through a pack refresh that drops every assignment", async () => {
    await open(database, A, "A");
    seedAssignmentSurvey(database);

    // What `applyAssignments` does to work the server no longer lists, and what
    // `replaceActiveProject` does when the technician changes road: the parcel rows go.
    database.raw.exec("delete from local_assignment");
    database.raw.exec("delete from field_pack");
    database.raw.exec("delete from work_pack");

    // The interview is still there, with its folio and its state, because nothing in those
    // statements can reach it — which is why it is a table of its own rather than a nullable
    // column on `local_assignment`.
    const rows = await listLooseCaptures(asFreshHandle(database.raw));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.folio).toBe(deriveFolio(A));
    expect(rows[0]?.tenantSlug).toBe(TENANT);
  });

  it("is not reachable from the queries written for a predio's photographs", async () => {
    // `assignmentsHoldingMedia` and `listMediaForAssignment` read `local_media`; a loose
    // photograph is in `local_loose_media`. Asserted rather than intended.
    await open(database, A, "A");
    await insertLooseMedia(database.db, {
      localId: "88888888-8888-7888-8888-888888888888",
      captureId: A,
      fileUri: "file:///loose-media/y.jpg",
      mimeType: "image/png",
      sizeBytes: 12,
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
    const inParcelTable = database.raw.prepare("select count(*) as n from local_media").get() as {
      n: number;
    };
    expect(inParcelTable.n).toBe(0);
  });
});

describe("declaring a photograph of a folio", () => {
  const ctx = {
    appVersion: "0.0.0-test",
    deviceRevision: 0,
    occurredAt: new Date("2026-12-11T15:00:00.000Z"),
    newId: () => "dddddddd-dddd-7ddd-8ddd-dddddddddddd",
  };
  const STORED = "eeeeeeee-eeee-7eee-8eee-eeeeeeeeeeee";
  const LOCAL = "ffffffff-ffff-7fff-8fff-ffffffffffff";

  const declaration = () =>
    looseMediaDeclareCommand(ctx, {
      captureId: A,
      localId: LOCAL,
      storedObjectId: STORED,
      kind: "other",
      capturedAt: "2026-12-11T15:00:00.000Z",
      note: null,
      location: {
        latitude: -3.6,
        longitude: -78.76,
        accuracyM: 12,
        capturedAt: "2026-12-11T15:00:04.000Z",
      },
      locationOutcome: "captured",
      locationMocked: true,
      locationSource: "coarse",
    });

  it("names the identifier the store gave it, not a hash of the bytes", () => {
    /*
     * The bytes have already been through intent → PUT → finalize, which verified the format and
     * the size and computed the hash, and finalize handed back this id. Matching by hash within a
     * project and namespace would be a second, weaker way of identifying a row that already has an
     * identifier — and two photographs of identical bytes would be ambiguous under it.
     */
    const payload = declaration().payload as Record<string, unknown>;
    expect(payload.storedObjectId).toBe(STORED);
    expect(payload).not.toHaveProperty("sha256");
    expect(payload).not.toHaveProperty("byteSize");
    expect(payload).not.toHaveProperty("mimeType");
  });

  it("carries the platform's own account of the position, mocked included", () => {
    // Every position an emulator reports is mocked. That is a fact for the study to record, not a
    // conclusion of ours and not something to hide — and `null` would mean the platform said
    // nothing, which is not the same as "real".
    const payload = declaration().payload as Record<string, unknown>;
    expect(payload.locationMocked).toBe(true);
    expect(payload.locationSource).toBe("coarse");
    expect(payload.locationOutcome).toBe("captured");
    // The fix's own moment, inside the location, distinct from when the shutter fired.
    expect(payload.location).toMatchObject({ capturedAt: "2026-12-11T15:00:04.000Z" });
    expect(payload.capturedAt).toBe("2026-12-11T15:00:00.000Z");
  });

  it("is refused by the contract's own schema when it names nothing", () => {
    // The declaration is parsed on the device against the same object the route parses, so a
    // payload this client could not legitimately have formed is a bug found here rather than a 400
    // after a four-hour drive.
    expect(() =>
      looseMediaDeclareCommand(ctx, {
        captureId: A,
        localId: LOCAL,
        storedObjectId: "not-a-uuid",
        kind: "other",
        capturedAt: "2026-12-11T15:00:00.000Z",
        note: null,
        location: null,
        locationOutcome: "not_attempted",
        locationMocked: null,
        locationSource: null,
      }),
    ).toThrow();
  });

  it("never promotes unreadable text to a final answer", () => {
    // `editTexts` travels on a draft — the server stores it per question, so the backup is whole —
    // and never on a submit. A figure nobody can read is not a statement.
    const draft = looseDraftCommand(ctx, {
      captureId: A,
      answers: { Q1: { kind: "blank" } },
      context: { placeReference: "A" },
      editTexts: { Q1: "1,23.5" },
    });
    const submit = looseSubmitCommand(ctx, {
      captureId: A,
      answers: { Q1: { kind: "number", value: 4 } },
      context: { placeReference: "A" },
    });
    expect((draft.payload as Record<string, unknown>).editTexts).toEqual({ Q1: "1,23.5" });
    expect(submit.payload).not.toHaveProperty("editTexts");
  });

  it("declares the one regime the server accepts, and declares it explicitly", () => {
    const open = looseOpenCommand(ctx, {
      captureId: A,
      surveyVersionId: SURVEY,
      context: { placeReference: "A" },
    });
    expect((open.payload as Record<string, unknown>).declaredRegime).toBe("DEMO_SIMULATION");
  });
});
