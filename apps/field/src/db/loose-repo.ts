import {
  type LooseCaptureStanding,
  readLinkState,
  readLooseCaptureStanding,
} from "@eia/domain/mobile";
import type { WireAnswer } from "@eia/field-sync-contract";
import type * as SQLite from "expo-sqlite";

import { enCola } from "./write-queue";

import type { LooseContextWire } from "../core/loose-commands";
import { decideMediaAck, type MediaAckDecision, type MediaDeclaration } from "../core/media-ack";
import { readLiveLooseLink } from "./temporary-repo";

/**
 * Every read and write for an interview that has no predio (local migration 11).
 *
 * A separate file from `repo.ts` for the reason the tables are separate: the parcel queries are
 * written for work the server handed out, and a loose capture must not be reachable from any of
 * them. `assignmentsHoldingMedia` must never see a loose photograph, `applyAssignments` must never
 * revoke a loose capture, and `listMediaForAssignment` must never return one — and the way that is
 * guaranteed is that there is nothing in those statements to reach these rows with.
 *
 * The two rules the journal was built on hold here too. The identifier is the **device's**, minted
 * once at the moment of intent and never regenerated; `server_id` arrives when a command is
 * acknowledged. And the row holds one technician's own work: a place, a community, a road somebody
 * named, a day and an observation — no respondent, no name, no document, no telephone and no
 * household coordinate.
 */

const nowIso = () => new Date().toISOString();

/** What a loose capture is doing on this device. The same vocabulary a survey uses, and why. */
export const LOOSE_STATES = ["DRAFT", "READY_TO_SYNC", "SYNCED", "SYNC_ERROR", "CONFLICT"] as const;
export type LooseState = (typeof LOOSE_STATES)[number];

/** Whether a screen may offer a field at all. For a capture already submitted, no. */
export function isLooseEditable(state: LooseState): boolean {
  return state === "DRAFT" || state === "SYNC_ERROR";
}

export interface LooseCaptureRow {
  readonly id: string;
  readonly folio: string;
  readonly tenantSlug: string;
  readonly projectSlug: string;
  readonly technicianUserId: string;
  readonly surveyVersionId: string;
  readonly instrumentName: string;
  readonly declaredRegime: string;
  readonly context: LooseContextWire;
  readonly state: LooseState;
  readonly deviceRevision: number;
  readonly openedCommandId: string | null;
  readonly serverId: string | null;
  readonly conflictReason: string | null;
  readonly lastMessage: string | null;
  readonly submittedLocallyAt: string | null;
  readonly syncedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** How many photographs this device holds for the capture, acknowledged or not. */
  readonly photographs: number;
}

interface CaptureSqlRow {
  id: string;
  folio: string;
  tenant_slug: string;
  project_slug: string;
  technician_user_id: string;
  survey_version_id: string;
  instrument_name: string;
  declared_regime: string;
  place_reference: string | null;
  community_label: string | null;
  suggested_road_label: string | null;
  occurred_on: string | null;
  notes: string | null;
  state: string;
  device_revision: number;
  opened_command_id: string | null;
  server_id: string | null;
  conflict_reason: string | null;
  last_message: string | null;
  edit_seq: number;
  draft_queued_seq: number;
  submitted_locally_at: string | null;
  synced_at: string | null;
  created_at: string;
  updated_at: string;
  photographs: number | null;
}

/**
 * The context, read back as the closed object the command carries.
 *
 * Absent rather than empty-string: the schema's fields are `.min(1).optional()`, so a field
 * nobody filled in must not travel as `""` — the server would store a blank where it should
 * store nothing.
 */
function contextOf(row: CaptureSqlRow): LooseContextWire {
  const trimmed = (value: string | null): string | undefined => {
    const text = (value ?? "").trim();
    return text === "" ? undefined : text;
  };
  const place = trimmed(row.place_reference);
  const community = trimmed(row.community_label);
  const road = trimmed(row.suggested_road_label);
  const occurred = trimmed(row.occurred_on);
  const notes = trimmed(row.notes);
  return {
    ...(place === undefined ? {} : { placeReference: place }),
    ...(community === undefined ? {} : { communityLabel: community }),
    ...(road === undefined ? {} : { suggestedRoadLabel: road }),
    ...(occurred === undefined ? {} : { occurredOn: occurred }),
    ...(notes === undefined ? {} : { notes }),
  };
}

function toCapture(row: CaptureSqlRow): LooseCaptureRow {
  return {
    id: row.id,
    folio: row.folio,
    tenantSlug: row.tenant_slug,
    projectSlug: row.project_slug,
    technicianUserId: row.technician_user_id,
    surveyVersionId: row.survey_version_id,
    instrumentName: row.instrument_name,
    declaredRegime: row.declared_regime,
    context: contextOf(row),
    state: row.state as LooseState,
    deviceRevision: row.device_revision,
    openedCommandId: row.opened_command_id,
    serverId: row.server_id,
    conflictReason: row.conflict_reason,
    lastMessage: row.last_message,
    submittedLocallyAt: row.submitted_locally_at,
    syncedAt: row.synced_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    photographs: row.photographs ?? 0,
  };
}

const SELECT_CAPTURE = `select c.*,
         (select count(*) from local_loose_media m where m.capture_id = c.id) as photographs
    from local_loose_capture c`;

/**
 * Open an interview, on a phone with no signal.
 *
 * `insert or ignore`, because the identifier is the caller's and opening twice is one interview —
 * the same discipline `saveDeliveryAttempt` follows. The folio is **derived** by the caller from
 * that identifier and stored, so it cannot drift from the row and exists the moment the row does.
 */
export async function insertLooseCapture(
  db: SQLite.SQLiteDatabase,
  input: {
    readonly id: string;
    readonly folio: string;
    readonly tenantSlug: string;
    readonly projectSlug: string;
    readonly technicianUserId: string;
    readonly surveyVersionId: string;
    readonly instrumentName: string;
    readonly declaredRegime: string;
    readonly context: LooseContextWire;
  },
): Promise<void> {
  await db.runAsync(
    `insert or ignore into local_loose_capture
       (id, folio, tenant_slug, project_slug, technician_user_id, survey_version_id,
        instrument_name, declared_regime, place_reference, community_label, suggested_road_label,
        occurred_on, notes, state, created_at, updated_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?)`,
    input.id,
    input.folio,
    input.tenantSlug,
    input.projectSlug,
    input.technicianUserId,
    input.surveyVersionId,
    input.instrumentName,
    input.declaredRegime,
    input.context.placeReference ?? null,
    input.context.communityLabel ?? null,
    input.context.suggestedRoadLabel ?? null,
    input.context.occurredOn ?? null,
    input.context.notes ?? null,
    nowIso(),
    nowIso(),
  );
}

/**
 * Every loose capture this device holds, newest first.
 *
 * Never deduplicated, by reference text or by anything else. Two interviews of the same form at
 * the same assembly are two interviews: they are told apart by their folio and by what the
 * technician wrote, and a list that merged them by a coincidence of words or of position would be
 * throwing one away.
 */
export async function listLooseCaptures(
  db: SQLite.SQLiteDatabase,
): Promise<ReadonlyArray<LooseCaptureRow>> {
  const rows = await db.getAllAsync<CaptureSqlRow>(`${SELECT_CAPTURE} order by c.created_at desc`);
  return rows.map(toCapture);
}

export async function readLooseCapture(
  db: SQLite.SQLiteDatabase,
  id: string,
): Promise<LooseCaptureRow | null> {
  const row = await db.getFirstAsync<CaptureSqlRow>(`${SELECT_CAPTURE} where c.id = ?`, id);
  return row === null ? null : toCapture(row);
}

/** The context, as the technician edits it. Written per field change, like every answer here. */
export async function saveLooseContext(
  db: SQLite.SQLiteDatabase,
  id: string,
  context: LooseContextWire,
): Promise<void> {
  await db.runAsync(
    `update local_loose_capture
        set place_reference = ?, community_label = ?, suggested_road_label = ?,
            occurred_on = ?, notes = ?, updated_at = ?
      where id = ?`,
    context.placeReference ?? null,
    context.communityLabel ?? null,
    context.suggestedRoadLabel ?? null,
    context.occurredOn ?? null,
    context.notes ?? null,
    nowIso(),
    id,
  );
  // Editing the place reference is editing the interview: the guard must see it.
  await bumpLooseEditSeq(db, id);
}

/* ------------------------------------------------------------------ answers and what was typed */

export interface LooseAnswers {
  readonly answers: Record<string, WireAnswer>;
  /**
   * What was typed, for the questions where the characters and the answer are not the same thing.
   *
   * Restored **exactly**, including a trailing separator and a lone minus sign. The previous
   * behaviour kept this in screen state only, so `"1,23.5"` and `"-"` came back blank on reopen
   * and `"15,"` came back `"15"` — the correction the person was about to make had nothing left
   * to correct, and the second case silently changed what they had written.
   */
  readonly editTexts: Record<string, string>;
}

/**
 * Write one answer, and the characters behind it.
 *
 * `editText` is `null` when the control produced the answer directly — a switch, an option, a
 * date from a calendar — and a string when a person typed it. Stored even when the text does not
 * read as a number: that is the case the column exists for, and an incomplete draft is never
 * refused for it.
 */
export async function saveLooseAnswer(
  db: SQLite.SQLiteDatabase,
  captureId: string,
  questionCode: string,
  answer: WireAnswer,
  editText: string | null,
): Promise<void> {
  // La misma cola que `saveAnswer`, por la misma razón: la última pulsación es la que queda.
  await enCola(`loose:${captureId}`, () =>
    escribirRespuestaSuelta(db, captureId, questionCode, answer, editText),
  );
}

async function escribirRespuestaSuelta(
  db: SQLite.SQLiteDatabase,
  captureId: string,
  questionCode: string,
  answer: WireAnswer,
  editText: string | null,
): Promise<void> {
  await db.runAsync(
    `insert into local_loose_answer (capture_id, question_code, answer_json, edit_text, updated_at)
     values (?, ?, ?, ?, ?)
     on conflict(capture_id, question_code) do update set
       answer_json = excluded.answer_json, edit_text = excluded.edit_text,
       updated_at = excluded.updated_at`,
    captureId,
    questionCode,
    JSON.stringify(answer),
    editText,
    nowIso(),
  );
  await bumpLooseEditSeq(db, captureId);
}

/** The counter the draft guard reads: every answer and every context change bumps it. */
async function bumpLooseEditSeq(db: SQLite.SQLiteDatabase, captureId: string): Promise<void> {
  await db.runAsync(
    "update local_loose_capture set edit_seq = edit_seq + 1, updated_at = ? where id = ?",
    nowIso(),
    captureId,
  );
}

export async function readLooseAnswers(
  db: SQLite.SQLiteDatabase,
  captureId: string,
): Promise<LooseAnswers> {
  const rows = await db.getAllAsync<{
    question_code: string;
    answer_json: string;
    edit_text: string | null;
  }>(
    "select question_code, answer_json, edit_text from local_loose_answer where capture_id = ?",
    captureId,
  );
  const answers: Record<string, WireAnswer> = {};
  const editTexts: Record<string, string> = {};
  for (const row of rows) {
    answers[row.question_code] = JSON.parse(row.answer_json) as WireAnswer;
    if (row.edit_text !== null) editTexts[row.question_code] = row.edit_text;
  }
  return { answers, editTexts };
}

/* ------------------------------------------------------------------ state and the queue guard */

export async function bumpLooseRevision(
  db: SQLite.SQLiteDatabase,
  captureId: string,
): Promise<number> {
  await db.runAsync(
    "update local_loose_capture set device_revision = device_revision + 1, updated_at = ? where id = ?",
    nowIso(),
    captureId,
  );
  const row = await db.getFirstAsync<{ device_revision: number }>(
    "select device_revision from local_loose_capture where id = ?",
    captureId,
  );
  return row?.device_revision ?? 0;
}

export async function setLooseState(
  db: SQLite.SQLiteDatabase,
  captureId: string,
  state: LooseState,
  extra: {
    conflictReason?: string | null;
    lastMessage?: string | null;
    syncedAt?: string | null;
    submittedLocallyAt?: string | null;
    serverId?: string | null;
  } = {},
): Promise<void> {
  await db.runAsync(
    `update local_loose_capture
        set state = ?,
            conflict_reason = coalesce(?, conflict_reason),
            last_message = coalesce(?, last_message),
            synced_at = coalesce(?, synced_at),
            submitted_locally_at = coalesce(?, submitted_locally_at),
            server_id = coalesce(?, server_id),
            updated_at = ?
      where id = ?`,
    state,
    extra.conflictReason ?? null,
    extra.lastMessage ?? null,
    extra.syncedAt ?? null,
    extra.submittedLocallyAt ?? null,
    extra.serverId ?? null,
    nowIso(),
    captureId,
  );
}

/** Remember that opening has been announced, so `loose.open` is queued exactly once. */
export async function markLooseOpened(
  db: SQLite.SQLiteDatabase,
  captureId: string,
  commandId: string,
): Promise<void> {
  await db.runAsync(
    "update local_loose_capture set opened_command_id = ?, updated_at = ? where id = ? and opened_command_id is null",
    commandId,
    nowIso(),
    captureId,
  );
}

export async function markLooseDraftQueued(
  db: SQLite.SQLiteDatabase,
  captureId: string,
): Promise<void> {
  await db.runAsync(
    "update local_loose_capture set draft_queued_seq = edit_seq, updated_at = ? where id = ?",
    nowIso(),
    captureId,
  );
}

/**
 * Is there anything for *Guardar borrador* to deliver?
 *
 * ## The defect this answers
 *
 * `saveDraft` enqueued a command on every press, with no guard at all — the opposite of what
 * `core/media.ts` does for a photograph, which asks `pendingCommandExists` first. Pressing
 * *Guardar* four times produced four identical deliveries of the same answers: harmless to the
 * data, because the server replays a receipt, and ruinous to a count a technician is asked to
 * trust. It is also a count that goes **up** when somebody tries to be careful.
 *
 * ## The rule, and why it is two conditions rather than one
 *
 * A press delivers something unless **both** of these hold: a draft for this capture is already
 * waiting in the queue, *and* nothing has been edited since that draft was queued. Either on its
 * own is not enough — a queue with nothing in it must obviously send, and a queue with a stale
 * draft in it must send again, because the waiting command carries the older answers and its
 * `commandId` must not be reused for newer ones.
 *
 * "Since" is a **counter**, not a clock. It was first written as a timestamp comparison, and
 * autosave plus a quick press of *Guardar* happen inside one millisecond — so a real edit compared
 * equal and the delivery was skipped. A missed edit is the one outcome this application may not
 * produce, so `edit_seq` is bumped by every answer written and by every context change, and
 * `draft_queued_seq` records what it was when a draft was queued.
 *
 * A press with nothing to deliver is told so; it is never silently ignored.
 */
export async function looseDraftNeedsQueueing(
  db: SQLite.SQLiteDatabase,
  captureId: string,
): Promise<boolean> {
  const waiting = await db.getFirstAsync<{ n: number }>(
    `select count(*) as n from sync_outbox
      where state = 'PENDING' and entity_kind = 'loose' and entity_local_id = ?
        and command_type = 'loose.upsert_draft'`,
    captureId,
  );
  if ((waiting?.n ?? 0) === 0) return true;

  const row = await db.getFirstAsync<{ edit_seq: number; draft_queued_seq: number }>(
    "select edit_seq, draft_queued_seq from local_loose_capture where id = ?",
    captureId,
  );
  // A row the query could not find is sent: a redundant delivery costs a receipt replay, a lost
  // edit costs the work, and that is not a symmetric trade.
  return row === null ? true : row.edit_seq > row.draft_queued_seq;
}

/* ------------------------------------------------------------------ photographs of a folio */

export interface LooseMediaRow {
  readonly localId: string;
  readonly captureId: string;
  /** `null` once the server acknowledged the row and the file was released. */
  readonly fileUri: string | null;
  readonly mimeType: string;
  readonly sizeBytes: number;
  /**
   * The digest of the bytes on disk, computed once at capture beside the format and the size.
   *
   * It no longer travels: `loose.media.declare` names the `storedObjectId` that finalize handed
   * back, because the store already verified the format and the size and computed its own hash,
   * and two photographs of identical bytes would be ambiguous under a hash match. This stays as
   * the device's own record of what it uploaded — the one thing that can answer "is the file on
   * the phone the file the study holds?" if that is ever asked.
   */
  readonly sha256: string | null;
  readonly kind: "parcel" | "affectation" | "access" | "other";
  readonly note: string | null;
  readonly capturedAt: string;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly accuracyM: number | null;
  readonly locationOutcome: "captured" | "denied" | "unavailable" | "timed_out" | "not_attempted";
  readonly locatedAt: string | null;
  /** What the **platform** reported. `null` means it said nothing, which is not "real". */
  readonly locationMocked: boolean | null;
  readonly locationSource: string | null;
  readonly state: "PENDING_UPLOAD" | "UPLOADING" | "UPLOADED" | "FAILED";
  readonly storedObjectId: string | null;
  readonly serverMediaId: string | null;
  readonly attempts: number;
  readonly lastError: string | null;
}

interface MediaSqlRow {
  local_id: string;
  capture_id: string;
  file_uri: string | null;
  mime_type: string;
  size_bytes: number;
  sha256: string | null;
  kind: string;
  note: string | null;
  captured_at: string;
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  location_outcome: string;
  located_at: string | null;
  location_mocked: number | null;
  location_source: string | null;
  state: string;
  stored_object_id: string | null;
  server_media_id: string | null;
  attempts: number;
  last_error: string | null;
}

function toLooseMedia(row: MediaSqlRow): LooseMediaRow {
  return {
    localId: row.local_id,
    captureId: row.capture_id,
    fileUri: row.file_uri,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    kind: row.kind as LooseMediaRow["kind"],
    note: row.note,
    capturedAt: row.captured_at,
    latitude: row.latitude,
    longitude: row.longitude,
    accuracyM: row.accuracy_m,
    locationOutcome: row.location_outcome as LooseMediaRow["locationOutcome"],
    locatedAt: row.located_at,
    // SQLite has no boolean: `null` stays `null`, which is the distinction that matters.
    locationMocked: row.location_mocked === null ? null : row.location_mocked === 1,
    locationSource: row.location_source,
    state: row.state as LooseMediaRow["state"],
    storedObjectId: row.stored_object_id,
    serverMediaId: row.server_media_id,
    attempts: row.attempts,
    lastError: row.last_error,
  };
}

/**
 * Record a photograph of an interview, before anything that can block is attempted.
 *
 * The file is already in this application's own directory and the digest is already computed, so
 * a battery that dies here leaves a row and a file the next launch picks up. The digest is stored
 * rather than recomputed at upload time because it is what the declaration names, and reading the
 * bytes twice to say the same thing twice is two chances to disagree.
 */
export async function insertLooseMedia(
  db: SQLite.SQLiteDatabase,
  input: {
    readonly localId: string;
    readonly captureId: string;
    readonly fileUri: string;
    readonly mimeType: string;
    readonly sizeBytes: number;
    readonly sha256: string;
    readonly kind: LooseMediaRow["kind"];
    readonly note: string | null;
    readonly location: {
      readonly latitude: number | null;
      readonly longitude: number | null;
      readonly accuracyM: number | null;
      readonly outcome: LooseMediaRow["locationOutcome"];
      readonly locatedAt: string | null;
    };
  },
): Promise<void> {
  await db.runAsync(
    `insert or ignore into local_loose_media
       (local_id, capture_id, file_uri, mime_type, size_bytes, sha256, kind, note, captured_at,
        latitude, longitude, accuracy_m, location_outcome, located_at, state)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_UPLOAD')`,
    input.localId,
    input.captureId,
    input.fileUri,
    input.mimeType,
    input.sizeBytes,
    input.sha256,
    input.kind,
    input.note,
    nowIso(),
    input.location.latitude,
    input.location.longitude,
    input.location.accuracyM,
    input.location.outcome,
    input.location.locatedAt,
  );
}

/**
 * The photographs of **one scope's** folios, oldest first.
 *
 * The scope is a join through the capture, not a column on the photograph, because the capture is
 * where the tenant and the project are recorded and a photograph belongs to exactly one capture.
 *
 * It exists because `uploadPendingLooseMedia` took a scope and then walked **every** row: a device
 * holding interviews from two projects asked for an upload authorization in whichever project the
 * caller happened to pass, for a photograph belonging to the other. The server would refuse it —
 * the intent is minted per project (ADR-031 §7a) — and the technician would read that a
 * photograph they watched themselves take was rejected.
 */
export async function listLooseMediaForScope(
  db: SQLite.SQLiteDatabase,
  scope: { readonly tenantSlug: string; readonly projectSlug: string },
): Promise<ReadonlyArray<LooseMediaRow>> {
  const rows = await db.getAllAsync<MediaSqlRow>(
    `select m.* from local_loose_media m
       join local_loose_capture c on c.id = m.capture_id
      where c.tenant_slug = ? and c.project_slug = ?
      order by m.captured_at`,
    scope.tenantSlug,
    scope.projectSlug,
  );
  return rows.map(toLooseMedia);
}

/**
 * Which scope every loose entity in the outbox belongs to, by its local id.
 *
 * The outbox is one queue for every kind of command, and its rows carry an `entity_local_id` and
 * nothing about tenancy — correctly, because a visit, a survey and a photograph all read their
 * scope from the pack. A loose capture does not: it carries its own, which is what makes it
 * deliverable with no pack at all. So a push has to be able to ask *which project is this command
 * for?* before sending it, and this answers that for both loose kinds in one query.
 */
export async function looseEntityScopes(
  db: SQLite.SQLiteDatabase,
): Promise<ReadonlyMap<string, { tenantSlug: string; projectSlug: string }>> {
  const rows = await db.getAllAsync<{
    entity_local_id: string;
    tenant_slug: string;
    project_slug: string;
  }>(
    `select c.id as entity_local_id, c.tenant_slug, c.project_slug from local_loose_capture c
      union all
     select m.local_id as entity_local_id, c.tenant_slug, c.project_slug
       from local_loose_media m join local_loose_capture c on c.id = m.capture_id`,
  );
  return new Map(
    rows.map((row) => [
      row.entity_local_id,
      { tenantSlug: row.tenant_slug, projectSlug: row.project_slug },
    ]),
  );
}

export async function listLooseMedia(
  db: SQLite.SQLiteDatabase,
  captureId?: string,
): Promise<ReadonlyArray<LooseMediaRow>> {
  const rows =
    captureId === undefined
      ? await db.getAllAsync<MediaSqlRow>("select * from local_loose_media order by captured_at")
      : await db.getAllAsync<MediaSqlRow>(
          "select * from local_loose_media where capture_id = ? order by captured_at",
          captureId,
        );
  return rows.map(toLooseMedia);
}

export async function setLooseMediaState(
  db: SQLite.SQLiteDatabase,
  localId: string,
  patch: {
    state?: LooseMediaRow["state"];
    storedObjectId?: string | null;
    serverMediaId?: string | null;
    lastError?: string | null;
    bumpAttempt?: boolean;
  },
): Promise<void> {
  await db.runAsync(
    `update local_loose_media set
       state = coalesce(?, state),
       stored_object_id = coalesce(?, stored_object_id),
       server_media_id = coalesce(?, server_media_id),
       last_error = ?,
       attempts = attempts + ?
     where local_id = ?`,
    patch.state ?? null,
    patch.storedObjectId ?? null,
    patch.serverMediaId ?? null,
    patch.lastError ?? null,
    patch.bumpAttempt ? 1 : 0,
    localId,
  );
}

/**
 * A declaration came back settled. **This, and nothing else, may release the file** — and only
 * when the acknowledgement actually matches this row.
 *
 * ## The audited defect
 *
 * This function used to be three lines: `serverMediaId: localId`. `localId` is minted by the
 * **device** at the shutter; `server_media_id` is the column `mayDeleteLocalFile` reads to answer
 * *does the study hold a record of this photograph?*. Writing the first into the second made the
 * answer «yes» whatever the server had said — and because `dispositionFor` settles `superseded`
 * as `done`, a receipt meaning *your intent is obsolete* released the only copy of a photograph.
 *
 * The rule is now `core/media-ack.ts`: the object compared **first**, then the photograph, the
 * folio, the digest and only then the answer. A refusal **keeps the file** and records the cause
 * on the row, so the next run can try again and a person can read why it did not go.
 */
export async function acknowledgeLooseMedia(
  db: SQLite.SQLiteDatabase,
  declaration: MediaDeclaration,
): Promise<MediaAckDecision> {
  const rows = await db.getAllAsync<MediaSqlRow>(
    "select * from local_loose_media where local_id = ? limit 1",
    declaration.localId,
  );
  const row = rows[0];
  if (row === undefined) {
    // No row to acknowledge. Nothing is written and nothing is released: a declaration for a
    // photograph this device does not hold is not evidence about one it does.
    return { kind: "kept", reason: "local_id_mismatch" };
  }
  const decision = decideMediaAck(
    {
      localId: row.local_id,
      holderId: row.capture_id,
      storedObjectId: row.stored_object_id,
      sha256: row.sha256,
    },
    declaration,
    // The loose path always records a digest at capture (`insertLooseMedia`), so a null one here
    // is a row this application did not write — not an older row, as on the parcel side.
    { requireDigest: true },
  );
  if (decision.kind === "kept") {
    await db.runAsync(
      "update local_loose_media set last_error = ? where local_id = ?",
      `no se liberó el archivo: ${decision.reason}`,
      declaration.localId,
    );
    return decision;
  }
  await db.runAsync(
    `update local_loose_media
        set state = 'UPLOADED', server_media_id = ?, ack_object_id = ?, ack_command_id = ?,
            ack_at = ?, last_error = null
      where local_id = ?`,
    // The **stored object's** id, which the server minted for the bytes it verified — never the
    // device's local id. `server_media_id` keeps its column name until the protocol carries a
    // real `field_media.id`; `ack_*` records how this was established.
    decision.objectId,
    decision.objectId,
    decision.commandId,
    nowIso(),
    declaration.localId,
  );
  return decision;
}

/** Forget the pointer to a file the sweep has removed. The row stays; only the path goes. */
export async function releaseLooseMediaFile(
  db: SQLite.SQLiteDatabase,
  localId: string,
): Promise<void> {
  await db.runAsync("update local_loose_media set file_uri = null where local_id = ?", localId);
}

/* ------------------------------------------------------------- where one capture stands, read */

/**
 * The three axes of one capture, read from this device's own rows (ADR-050 §5).
 *
 * `readLooseCaptureStanding` has existed since the placement work and **nothing rendered it**: the
 * screen showed one `state` chip and a hardcoded *«Sin predio asignado»* beside it, which is the
 * collapse the domain comment warns about — one word answering three questions, and the one a
 * technician actually asks (*can I stop worrying about this?*) answered by whether they pressed a
 * button rather than by whether the server has it.
 *
 * Each input is a fact on a row, never a belief:
 *
 *   - `serverAcknowledged`: the capture has a `server_id`, which only `settleLooseCapture` writes
 *     and only from the server's own answer. Not `synced_at`, which an attempt also moves.
 *   - `submitted`: the local state is one the technician finished, not `submitted_locally_at`,
 *     which a draft queued for push also carries.
 *   - `linkState`: the live placement's kind, or `UNLINKED`. A withdrawn placement is not live.
 *   - `photosPending`: photographs whose **row** the server has not acknowledged
 *     (`server_media_id is null`). A released file is not pending; an unreleased one whose row was
 *     acknowledged is the storage half, and it is counted by the outbox rather than here.
 */
export async function readStandingOfCapture(
  db: SQLite.SQLiteDatabase,
  capture: LooseCaptureRow,
): Promise<LooseCaptureStanding> {
  const link = await readLiveLooseLink(db, capture.id);
  const pending = await db.getFirstAsync<{ pending: number }>(
    `select count(*) as pending from local_loose_media
      where capture_id = ? and server_media_id is null`,
    capture.id,
  );
  return readLooseCaptureStanding({
    serverAcknowledged: capture.serverId !== null,
    submitted: !isLooseEditable(capture.state),
    linkState: readLinkState(link === null ? [] : [{ linkKind: link.linkKind, isPrimary: true }]),
    photosPending: pending?.pending ?? 0,
  });
}

/* ------------------------------------------------------------------ what is still being held */

export interface LoosePendingSummary {
  /** Captures the server has not acknowledged. Includes drafts nobody has submitted. */
  readonly unsent: number;
  /**
   * Of those, the ones nobody has finished — and they are not *pending delivery* (TD-187).
   *
   * A draft is waiting for a technician to finish typing it; nothing a synchronisation can do will
   * discharge it. Counting it as *por sincronizar* told somebody their phone owed the server work
   * it did not owe, and the useful answer — *go back and finish it* — was never on the screen.
   */
  readonly drafts: number;
  /** Photographs whose row the server has not acknowledged. */
  readonly media: number;
}

/**
 * What this device is still holding for loose work.
 *
 * Added to the **existing** keys of `PendingWorkSummary` rather than as two new ones, which is
 * not laziness: `unsyncedSurveys` already means *surveys captured locally and not yet on the
 * server* and `pendingMedia` already means *photographs whose local file has not been released*,
 * and a loose capture is exactly the first and its photograph exactly the second. Two new kinds
 * would need two new labels, and a technician reading *1 ficha sin enviar · 1 encuesta suelta sin
 * enviar* is reading one fact twice.
 *
 * The consequence that matters: `countPendingWork` — the chip, the badge, the sign-out refusal and
 * the project-switch block — now counts loose work without any of those four learning a new word,
 * while `retryableNow` keeps counting only `outboxPending + pendingMedia + pendingEvidence`. A
 * loose draft nobody has submitted is therefore **held and shown but never a trigger**, which is
 * what stops the synchronisation loop a draft pending only its linkage would otherwise cause.
 */
export async function summariseLoosePending(
  db: SQLite.SQLiteDatabase,
): Promise<LoosePendingSummary> {
  const one = async (sql: string): Promise<number> => {
    const row = await db.getFirstAsync<{ n: number }>(sql);
    return row?.n ?? 0;
  };
  return {
    unsent: await one("select count(*) as n from local_loose_capture where state <> 'SYNCED'"),
    drafts: await one("select count(*) as n from local_loose_capture where state = 'DRAFT'"),
    media: await one("select count(*) as n from local_loose_media where server_media_id is null"),
  };
}

/**
 * The scopes a push would have to reach to deliver what is pending — read from the **captures**.
 *
 * Every other local entity reads its tenant and project from `work_pack`, and that is why
 * `synchronise` used to return an all-zero outcome the moment there was no pack: with no scope
 * there is no request to make. A loose capture belongs to no assignment and nothing may delete it,
 * so it has to be deliverable on a device whose pack was replaced or never downloaded — and it is,
 * because the scope is on its own row from the moment it exists.
 *
 * Distinct scopes, because a device that switched project may hold captures from both and both
 * are owed.
 */
export async function looseScopesAwaitingSync(
  db: SQLite.SQLiteDatabase,
): Promise<ReadonlyArray<{ tenantSlug: string; projectSlug: string; technicianUserId: string }>> {
  const rows = await db.getAllAsync<{
    tenant_slug: string;
    project_slug: string;
    technician_user_id: string;
  }>(
    `select distinct c.tenant_slug, c.project_slug, c.technician_user_id
       from local_loose_capture c
      where c.state <> 'SYNCED'
         or exists (select 1 from local_loose_media m
                     where m.capture_id = c.id and m.server_media_id is null)
         or exists (select 1 from sync_outbox o
                     where o.entity_kind in ('loose', 'loose-media')
                       and o.state = 'PENDING'
                       and (o.entity_local_id = c.id
                            or o.entity_local_id in
                               (select local_id from local_loose_media where capture_id = c.id)))
      order by c.tenant_slug, c.project_slug`,
  );
  return rows.map((row) => ({
    tenantSlug: row.tenant_slug,
    projectSlug: row.project_slug,
    technicianUserId: row.technician_user_id,
  }));
}

/**
 * Where the photograph was taken, written after the file is already safe.
 *
 * The outcome is always recorded — `captured`, `denied`, `unavailable` — because a refusal and a
 * timeout are facts about the capture, and neither of them is a coordinate. The position is the
 * technician's own at the moment of the photograph, never a household's address (SECURITY.md
 * §10b).
 */
export async function attachLooseMediaLocation(
  db: SQLite.SQLiteDatabase,
  localId: string,
  where: {
    readonly outcome: LooseMediaRow["locationOutcome"];
    readonly latitude: number | null;
    readonly longitude: number | null;
    readonly accuracyM: number | null;
    readonly locatedAt: string | null;
    readonly mocked: boolean | null;
    readonly source: string | null;
  },
): Promise<void> {
  await db.runAsync(
    `update local_loose_media
        set location_outcome = ?, latitude = ?, longitude = ?, accuracy_m = ?, located_at = ?,
            location_mocked = ?, location_source = ?
      where local_id = ?`,
    where.outcome,
    where.latitude,
    where.longitude,
    where.accuracyM,
    // The platform's own timestamp for the fix, not the clock at the moment we wrote the row.
    where.locatedAt,
    where.mocked === null ? null : where.mocked ? 1 : 0,
    where.source,
    localId,
  );
}
