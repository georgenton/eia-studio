import { deriveFolio } from "@eia/domain/mobile";
import type { WireAnswer } from "@eia/field-sync-contract";
import { randomUUID } from "expo-crypto";
import type * as SQLite from "expo-sqlite";

import { fieldConfig } from "../config";
import {
  bumpLooseRevision,
  insertLooseCapture,
  insertLooseMedia,
  looseDraftNeedsQueueing,
  markLooseDraftQueued,
  markLooseOpened,
  readLooseAnswers,
  readLooseCapture,
  saveLooseAnswer,
  saveLooseContext,
  setLooseState,
} from "../db/loose-repo";
import { enqueue } from "../db/repo";
import {
  looseDraftCommand,
  looseOpenCommand,
  looseSubmitCommand,
  LOOSE_DECLARED_REGIME,
  type LooseContextWire,
} from "./loose-commands";
import { readCapturedImage } from "./captured-image";

/**
 * The four things a technician does to an interview that has no predio, each one durable first.
 *
 * Every function here writes to the encrypted local database **before** anything that can block,
 * which is the order ADR-028 and the November field test settled: a draft that exists only in
 * React state is a draft a telephone call can take away.
 *
 * ## The identifier and the folio
 *
 * One `randomUUID()` at the moment of intent, and never regenerated — the same rule `commandId`
 * follows, and for the same reason: it is what makes opening twice one interview. The folio is
 * **derived** from it by `@eia/domain/mobile`'s `deriveFolio`, so it needs no network, no server
 * round trip and no counter, and two devices that have never met cannot mint the same one.
 *
 * The title a technician reads is the folio and the reference **they** typed. No person's name
 * goes in it: an interview is identified by where it happened, never by who answered.
 */

function commandContext(deviceRevision: number) {
  return {
    appVersion: fieldConfig().appVersion,
    deviceRevision,
    occurredAt: new Date(),
    newId: () => randomUUID(),
  };
}

export interface OpenedLooseCapture {
  readonly captureId: string;
  readonly folio: string;
}

/**
 * Open an interview, offline, and announce it.
 *
 * The `loose.open` command is queued immediately rather than at the first save, so a device that
 * reaches signal halfway through a questionnaire has already told the server the interview exists.
 * `markLooseOpened` records that it was announced, and the row's `opened_command_id` is what stops
 * a second announcement for one interview.
 */
export async function openLooseCapture(
  db: SQLite.SQLiteDatabase,
  input: {
    readonly tenantSlug: string;
    readonly projectSlug: string;
    readonly technicianUserId: string;
    readonly surveyVersionId: string;
    readonly instrumentName: string;
    readonly context: LooseContextWire;
  },
): Promise<OpenedLooseCapture> {
  const captureId = randomUUID();
  const folio = deriveFolio(captureId);
  await insertLooseCapture(db, {
    id: captureId,
    folio,
    tenantSlug: input.tenantSlug,
    projectSlug: input.projectSlug,
    technicianUserId: input.technicianUserId,
    surveyVersionId: input.surveyVersionId,
    instrumentName: input.instrumentName,
    // Declared, not inferred, and one value: the server refuses `LIVE_OPERATIONAL` by name until
    // the personal-data gate opens, so the device never offers the choice (SECURITY.md §10a).
    declaredRegime: LOOSE_DECLARED_REGIME,
    context: input.context,
  });
  const command = looseOpenCommand(commandContext(0), {
    captureId,
    surveyVersionId: input.surveyVersionId,
    context: input.context,
  });
  await enqueue(db, { command, entityKind: "loose", entityLocalId: captureId });
  await markLooseOpened(db, captureId, command.commandId);
  return { captureId, folio };
}

/** One answer, and the characters behind it, written as they are typed. */
export async function saveLooseAnswerNow(
  db: SQLite.SQLiteDatabase,
  captureId: string,
  questionCode: string,
  answer: WireAnswer,
  editText: string | null,
): Promise<void> {
  await saveLooseAnswer(db, captureId, questionCode, answer, editText);
}

/** The context fields, written as they are typed, exactly like an answer. */
export async function saveLooseContextNow(
  db: SQLite.SQLiteDatabase,
  captureId: string,
  context: LooseContextWire,
): Promise<void> {
  await saveLooseContext(db, captureId, context);
}

export type LooseSaveResult =
  | { readonly kind: "queued" }
  /** Everything is already saved and already queued; there is nothing new to deliver. */
  | { readonly kind: "nothing_to_deliver" }
  | { readonly kind: "unavailable" };

/**
 * *Guardar borrador* — and pressing it without editing delivers nothing.
 *
 * The guard is `looseDraftNeedsQueueing`, which records the defect it answers: `saveDraft` had no
 * guard at all, so four presses produced four identical deliveries and a pending count that went
 * **up** when somebody was being careful. Autosave has already written every answer either way;
 * what this decides is whether there is a new delivery to make.
 */
export async function saveLooseDraft(
  db: SQLite.SQLiteDatabase,
  captureId: string,
): Promise<LooseSaveResult> {
  const capture = await readLooseCapture(db, captureId);
  if (capture === null) return { kind: "unavailable" };
  if (!(await looseDraftNeedsQueueing(db, captureId))) return { kind: "nothing_to_deliver" };

  const { answers, editTexts } = await readLooseAnswers(db, captureId);
  const revision = await bumpLooseRevision(db, captureId);
  await setLooseState(db, captureId, "DRAFT");
  await enqueue(db, {
    command: looseDraftCommand(commandContext(revision), {
      captureId,
      answers,
      context: capture.context,
      // Carried on a draft and never on a submit: unfinished work keeps the characters so a reopen
      // shows the person what they were about to correct.
      editTexts,
    }),
    entityKind: "loose",
    entityLocalId: captureId,
  });
  await markLooseDraftQueued(db, captureId);
  return { kind: "queued" };
}

/**
 * Submit on the device. `READY_TO_SYNC` means *sent from here*, never *the server has it*.
 *
 * The caller reviews the answers first and refuses on an unreadable figure, so **invalid text is
 * never sent as a final answer** — it stays in the draft, with its warning, which is what the
 * edit-text column is for.
 */
export async function submitLooseCapture(
  db: SQLite.SQLiteDatabase,
  captureId: string,
): Promise<LooseSaveResult> {
  const capture = await readLooseCapture(db, captureId);
  if (capture === null) return { kind: "unavailable" };
  const { answers } = await readLooseAnswers(db, captureId);
  const revision = await bumpLooseRevision(db, captureId);
  await setLooseState(db, captureId, "READY_TO_SYNC", {
    submittedLocallyAt: new Date().toISOString(),
  });
  await enqueue(db, {
    command: looseSubmitCommand(commandContext(revision), {
      captureId,
      answers,
      context: capture.context,
    }),
    entityKind: "loose",
    entityLocalId: captureId,
  });
  return { kind: "queued" };
}

export type LoosePhotographResult =
  | { readonly kind: "kept"; readonly localId: string }
  /** The file is not a format this product accepts. Refused, and nothing is stored. */
  | { readonly kind: "unsupported" };

/**
 * Keep a photograph of an interview: the bytes first, then the row, then the position.
 *
 * The file is copied into this application's own documents directory because the picker's cache is
 * the operating system's to clear, and a photograph waiting a week for signal would be a row
 * pointing at nothing. The type and the digest come from one read of the bytes
 * (`core/captured-image.ts`), so neither can disagree with the other or with the file.
 *
 * The position is attached by the caller afterwards and its absence is recorded as an outcome —
 * `denied`, `unavailable` — never fabricated and never a household's address.
 */
export async function attachLoosePhotograph(
  db: SQLite.SQLiteDatabase,
  input: {
    readonly captureId: string;
    readonly sourceUri: string;
    readonly kind: "parcel" | "affectation" | "access" | "other";
    readonly note: string | null;
  },
): Promise<LoosePhotographResult> {
  let image: Awaited<ReturnType<typeof readCapturedImage>>;
  try {
    image = await readCapturedImage(input.sourceUri);
  } catch {
    return { kind: "unsupported" };
  }

  const localId = randomUUID();
  const FileSystem = await import("expo-file-system/legacy");
  const directory = `${FileSystem.documentDirectory ?? ""}loose-media/`;
  const info = await FileSystem.getInfoAsync(directory);
  if (!info.exists) await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  const target = `${directory}${localId}${image.extension}`;
  await FileSystem.copyAsync({ from: input.sourceUri, to: target });

  await insertLooseMedia(db, {
    localId,
    captureId: input.captureId,
    fileUri: target,
    mimeType: image.mimeType,
    sizeBytes: image.sizeBytes,
    sha256: image.sha256,
    kind: input.kind,
    note: input.note,
    location: {
      latitude: null,
      longitude: null,
      accuracyM: null,
      outcome: "not_attempted",
      locatedAt: null,
    },
  });
  return { kind: "kept", localId };
}
