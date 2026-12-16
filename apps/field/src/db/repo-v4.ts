import type {
  LocalDeliveryState,
  LooseDeclaredRegime,
  PackCaptureRegime,
  PackInvitation,
  WorkPack,
} from "@eia/field-sync-contract";
import type * as SQLite from "expo-sqlite";

import {
  deliveryStateAfter,
  mayDeleteEvidenceFile,
  RETRYABLE_EVIDENCE_STATES,
  stateAfterEvidenceFailure,
  type EvidenceFailureKind,
} from "../core/delivery";
import {
  type fieldPackFromWorkPack,
  fieldPacksFromWorkPack,
  workPackFromFieldPack,
  type WorkPackOrigin,
} from "../core/pack-upgrade";
import type { PendingWorkSummary } from "../core/project-switch";
import { scopeOfPack, type ScopeVerdict } from "../core/work-scope";
import { summariseLoosePending } from "./loose-repo";
import { applyAssignments, readPack } from "./repo";
import { reconcileWorkScope } from "./work-scope-repo";

/**
 * The v4 half of the capture journal: the active project, its invitations, and what a technician
 * reported at each gate.
 *
 * It is a second file rather than more of `repo.ts` for the reason the protocol is a second
 * module: the v3 half must keep working unchanged while this is added, and a reader asking
 * "what did v4 bring?" should be able to see it in one place.
 *
 * Everything here follows the same two rules the original journal was built on. It holds **one
 * technician's current work and nothing else** — no other technician's invitation, no respondent,
 * no answer. And **local ids and server ids are different columns**: an attempt has a `local_id`
 * from the moment the technician saves it, offline, and gains a `server_attempt_id` when the
 * command is acknowledged.
 */

const nowIso = () => new Date().toISOString();

/* ---------------------------------------------------------------------------------------------
 * the active project
 * ------------------------------------------------------------------------------------------ */

/**
 * Store the active project, its invitations **and its surveys** — all of it, or none of it.
 *
 * ## Why one transaction
 *
 * It used to be two: the v4 rows, commit, then the survey snapshot. A crash or an error between
 * them left a device holding a **new** `work_pack` and new invitations beside an **old**
 * `field_pack`, assignments and questionnaire — a project describing one road and a campaign
 * describing another, with nothing on screen saying so. `replaceActiveProject` had already
 * solved exactly this shape for the project switch; the ordinary writer now carries the same
 * guarantee, through the same helper rather than a second implementation of it.
 *
 * ## What the survey half is written by
 *
 * `writeSurveySnapshot`, which is the row-level form of what `saveFieldPack` does, because
 * `saveFieldPack` opens a transaction of its own and must not be called inside one. The columns
 * are the same columns; `local-journal.test.ts` reads them back through the v3 repository the
 * questionnaire screens use, so the two agreeing is asserted rather than assumed.
 *
 * With **no** survey work the `field_pack` row goes and the assignments are revoked rather than
 * deleted — a technician may hold a draft against one — so a campaign that closed cannot be left
 * standing as the current road's work.
 */
export async function saveWorkPack(
  db: SQLite.SQLiteDatabase,
  pack: WorkPack,
  origin: WorkPackOrigin = "download",
): Promise<ScopeVerdict> {
  let verdict: ScopeVerdict = "same";
  await db.withTransactionAsync(async () => {
    verdict = await writeWorkPackSnapshot(db, pack, origin);
  });
  return verdict;
}

/**
 * Every row of one pack, written **inside the caller's transaction**.
 *
 * It opens none of its own, which is what lets both `saveWorkPack` and `replaceActiveProject`
 * use it and get all-or-nothing from one place. A second copy of these writes is the thing this
 * function exists to prevent: the copy that drifted would be the one losing a questionnaire.
 */
async function writeWorkPackSnapshot(
  db: SQLite.SQLiteDatabase,
  pack: WorkPack,
  origin: WorkPackOrigin,
): Promise<ScopeVerdict> {
  /*
   * **Which base is this?** — asked before a single row of the new pack is written, and inside
   * this transaction, so «set aside the undelivered work, refuse the old queue, adopt the new
   * scope, write the pack» is one commit.
   *
   * The identifiers are the server's: the tenant's, the project's and the technician's user id.
   * Not the email and not the slug, which is what the device scoped itself by until now — and
   * after an environment's operational data is zeroed and re-created, the email, the slug and the
   * parcel codes all come back identical over different rows (`core/work-scope.ts`).
   */
  const verdict = await reconcileWorkScope(
    db,
    /*
     * And **which generation of that project's rows** — the one fact the identifiers cannot carry
     * (TD-166). The server stamps it per project and this build asks for it (`sync/api.ts`); a
     * server that does not send it leaves `null`, which `compareWorkScope` reads as *unknown* and
     * never as *the same*, so nothing here concludes a base matches because nobody said.
     */
    scopeOfPack(pack, pack.dataGeneration ?? null),
  );
  await insertWorkPackRow(db, pack, origin);
  await rememberCaptureRegime(
    db,
    pack.project.tenantSlug,
    pack.project.projectSlug,
    pack.captureRegime ?? null,
  );

  /*
   * A downloaded pack is the **full current set** of this project's work, so a full refresh has
   * to say the same thing a pull says: here is everything that is still yours, and by omission,
   * here is what is not.
   *
   * It did not. `applyInvitations(incoming, [])` and a plain insert of the assignments meant a
   * task reassigned or cancelled between two downloads stayed on screen and stayed capturable
   * until some later sync happened to pull it away. The fix is not a third reconciliation
   * algorithm: it is computing *absent = local − incoming* and handing it to the revocation half
   * the two existing appliers already have.
   *
   * Revoked, never deleted — a technician may be holding a draft, a photograph or an unsent
   * delivery against the row, and those are the one thing this application does not throw away.
   */
  const invitations = pack.socializationWork.invitations;
  await applyInvitations(
    db,
    invitations,
    await absentLiveIds(
      db,
      "local_invitation",
      invitations.map((invitation) => invitation.invitationId),
    ),
  );

  /*
   * **Every** instrument, not the first (migración 0065). Each projection is applied with its own
   * campaign and version stamped onto its assignments, because a row that did not name its sheet
   * would be opened against whichever questionnaire the screens happened to read.
   *
   * Revocation is computed over the union and applied once, after all of them: computing it per
   * projection would make each instrument revoke the others' assignments in turn.
   */
  const projections = fieldPacksFromWorkPack(pack);
  const assignments = projections.flatMap((projection) => projection.assignments);
  /*
   * `entries()` rather than a plain loop, because the **index is the datum** (local migration 13).
   * The order of `surveyWorks` is the order the server emits the project's instruments in, and the
   * card sorts a predio's sheets by it; sorting by the sheet's *name* instead put *ANÁLISIS DE
   * PRECIO COMERCIAL* before *FICHA DE LEVANTAMIENTO*, which is the delivery's second form offered
   * first. The protocol carries no explicit position yet, so this preserves the one it does carry
   * rather than re-deciding the order on the phone (CLAUDE.md rule 3).
   */
  for (const [position, projection] of projections.entries()) {
    await applyAssignments(db, projection.assignments, [], {
      campaignId: projection.campaign.id,
      surveyVersionId: projection.campaign.surveyVersion.id,
      instrumentName: projection.campaign.surveyVersion.templateName,
      position,
    });
  }
  await applyAssignments(
    db,
    [],
    await absentLiveIds(
      db,
      "local_assignment",
      assignments.map((assignment) => assignment.id),
    ),
  );

  /*
   * The campaigns and their questionnaires are replaced wholesale rather than reconciled: a
   * definition that is no longer this project's must not survive as rows nobody reads. With no
   * survey work there is no `field_pack` at all, which is how a closed campaign stops looking like
   * today's.
   *
   * `field_pack` holds **one** row and keeps holding one — the first instrument — because the sync
   * engine reads the cursor and the validity from it. The questions and options of *every*
   * instrument are written, keyed by their version, which is what the screens resolve against.
   */
  await db.runAsync("delete from field_pack");
  const first = projections[0];
  if (first !== undefined) await writeFieldPackRow(db, first);
  for (const projection of projections) {
    await writeSurveyQuestions(db, projection.campaign.surveyVersion);
  }
  return verdict;
}

/**
 * The live local rows a pack no longer mentions.
 *
 * "Live" because an already-revoked row stays revoked and needs no second announcement; and the
 * table name is a literal from this file rather than anything a caller composed, because it is
 * interpolated into the statement.
 */
async function absentLiveIds(
  db: SQLite.SQLiteDatabase,
  table: "local_invitation" | "local_assignment",
  incoming: ReadonlyArray<string>,
): Promise<ReadonlyArray<string>> {
  const rows =
    incoming.length === 0
      ? await db.getAllAsync<{ id: string }>(`select id from ${table} where revoked_at is null`)
      : await db.getAllAsync<{ id: string }>(
          `select id from ${table}
            where revoked_at is null and id not in (${incoming.map(() => "?").join(", ")})`,
          ...incoming,
        );
  return rows.map((row) => row.id);
}

/** The `work_pack` upsert, on its own, so a caller inside a transaction can use it too. */
async function insertWorkPackRow(
  db: SQLite.SQLiteDatabase,
  pack: WorkPack,
  origin: WorkPackOrigin,
): Promise<void> {
  {
    await db.runAsync(
      `insert into work_pack (id, tenant_slug, project_slug, project_name, locality,
         technician_user_id, technician_email, campaign_id, survey_version_id,
         issued_at, expires_at, validity_basis, cursor, origin, payload)
       values (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       on conflict(id) do update set
         tenant_slug = excluded.tenant_slug, project_slug = excluded.project_slug,
         project_name = excluded.project_name, locality = excluded.locality,
         technician_user_id = excluded.technician_user_id,
         technician_email = excluded.technician_email,
         campaign_id = excluded.campaign_id, survey_version_id = excluded.survey_version_id,
         issued_at = excluded.issued_at, expires_at = excluded.expires_at,
         validity_basis = excluded.validity_basis, cursor = excluded.cursor,
         origin = excluded.origin, payload = excluded.payload`,
      pack.project.tenantSlug,
      pack.project.projectSlug,
      pack.project.projectName,
      pack.project.locality,
      pack.technician.userId,
      pack.technician.email,
      pack.surveyWork?.campaign.id ?? null,
      pack.surveyWork?.campaign.surveyVersion.id ?? null,
      pack.validity.issuedAt,
      pack.validity.expiresAt,
      pack.validity.basis,
      pack.cursor,
      origin,
      JSON.stringify(pack),
    );
  }
}

/**
 * The campaign and its questionnaire, written row by row **inside the caller's transaction**.
 *
 * `saveFieldPack` does the same thing and opens its own transaction, which is right everywhere
 * except here: the atomic writers must not commit halfway. The statements are the same ones; a
 * test asserts the two agree by reading back through the v3 repository the survey screens use.
 *
 * Assignments are **not** written here. They go through `applyAssignments`, which upserts — a
 * plain insert made a second full refresh of the same project fail on the primary key, and
 * reconciling them is its job anyway.
 */
async function writeFieldPackRow(
  db: SQLite.SQLiteDatabase,
  pack: NonNullable<ReturnType<typeof fieldPackFromWorkPack>>,
): Promise<void> {
  await db.runAsync(
    `insert into field_pack (id, tenant_slug, project_slug, project_name, locality, campaign_id,
       campaign_name, survey_version_id, survey_version_label, technician_user_id,
       technician_email, issued_at, expires_at, validity_basis, cursor, payload)
     values (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    pack.project.tenantSlug,
    pack.project.projectSlug,
    pack.project.projectName,
    pack.project.locality,
    pack.campaign.id,
    pack.campaign.name,
    pack.campaign.surveyVersion.id,
    pack.campaign.surveyVersion.versionLabel,
    pack.technician.userId,
    pack.technician.email,
    pack.validity.issuedAt,
    pack.validity.expiresAt,
    pack.validity.basis,
    pack.cursor,
    JSON.stringify(pack),
  );
}

/** One questionnaire's questions and options, keyed by its version. */
async function writeSurveyQuestions(
  db: SQLite.SQLiteDatabase,
  version: NonNullable<ReturnType<typeof fieldPackFromWorkPack>>["campaign"]["surveyVersion"],
): Promise<void> {
  for (const question of version.questions) {
    await db.runAsync(
      `insert or replace into local_question
         (survey_version_id, code, ordinal, type, prompt, help_text, required, sensitivity)
       values (?, ?, ?, ?, ?, ?, ?, ?)`,
      version.id,
      question.code,
      question.ordinal,
      question.type,
      question.prompt,
      question.helpText,
      question.required ? 1 : 0,
      question.sensitivity,
    );
    for (const option of question.options) {
      await db.runAsync(
        `insert or replace into local_option
           (survey_version_id, question_code, code, label, ordinal)
         values (?, ?, ?, ?, ?)`,
        version.id,
        question.code,
        option.code,
        option.label,
        option.ordinal,
      );
    }
  }
}

/**
 * What this project's captures are, as the server last told this phone (TD-189).
 *
 * `null` from the server means *this server did not say* — an environment that predates the field,
 * or a build that did not ask — and the row is left exactly as it was rather than overwritten with
 * a guess: a phone that has been told, and then talks to an older server, must not quietly forget.
 */
export async function rememberCaptureRegime(
  db: SQLite.SQLiteDatabase,
  tenantSlug: string,
  projectSlug: string,
  regime: PackCaptureRegime | null,
): Promise<void> {
  if (regime === null) return;
  await db.runAsync(
    `insert into local_capture_regime (tenant_slug, project_slug, required, valid_until, told_at)
     values (?, ?, ?, ?, ?)
     on conflict (tenant_slug, project_slug) do update set
       required = excluded.required,
       valid_until = excluded.valid_until,
       told_at = excluded.told_at`,
    tenantSlug,
    projectSlug,
    regime.required,
    regime.validUntil,
    new Date().toISOString(),
  );
}

/**
 * The regime a capture in this project must declare, and **`DEMO_SIMULATION` when nobody said**.
 *
 * Absence is the simulation rather than the operational regime, and that direction is the whole
 * point: a phone that has not been told must keep doing what it did yesterday. Declaring a real
 * interview on the strength of a missing row is the one mistake this product may not make
 * (ADR-005, invariant 4).
 */
export async function readCaptureRegime(
  db: SQLite.SQLiteDatabase,
  tenantSlug: string,
  projectSlug: string,
): Promise<{ readonly required: LooseDeclaredRegime; readonly validUntil: string | null }> {
  const row = await db.getFirstAsync<{ required: string; valid_until: string | null }>(
    "select required, valid_until from local_capture_regime where tenant_slug = ? and project_slug = ?",
    tenantSlug,
    projectSlug,
  );
  return row?.required === "LIVE_OPERATIONAL"
    ? { required: "LIVE_OPERATIONAL", validUntil: row.valid_until }
    : { required: "DEMO_SIMULATION", validUntil: row?.valid_until ?? null };
}

export async function readWorkPack(db: SQLite.SQLiteDatabase): Promise<WorkPack | null> {
  const row = await db.getFirstAsync<{ payload: string }>(
    "select payload from work_pack where id = 1",
  );
  if (!row) return null;
  return JSON.parse(row.payload) as WorkPack;
}

/**
 * The active project, converting a v3 pack if that is all this device has.
 *
 * Called on open. A handset that was in the field when the application was updated holds a v3
 * `field_pack` and no `work_pack`; converting it means the technician keeps working with what
 * they have instead of being told to find a signal (`pack-upgrade.ts`). The conversion is
 * written back and marked, so the next download replaces it with a real one.
 */
export async function ensureWorkPack(db: SQLite.SQLiteDatabase): Promise<WorkPack | null> {
  const existing = await readWorkPack(db);
  if (existing) return existing;
  const legacy = await readPack(db);
  if (!legacy) return null;
  const converted = workPackFromFieldPack(legacy);
  await saveWorkPack(db, converted, "converted");
  return converted;
}

export async function readWorkPackOrigin(
  db: SQLite.SQLiteDatabase,
): Promise<WorkPackOrigin | null> {
  const row = await db.getFirstAsync<{ origin: string }>(
    "select origin from work_pack where id = 1",
  );
  return (row?.origin as WorkPackOrigin | undefined) ?? null;
}

/* ---------------------------------------------------------------------------------------------
 * invitations
 * ------------------------------------------------------------------------------------------ */

/**
 * The server's view of this technician's invitations, and the ones it no longer sends.
 *
 * Revoked rather than deleted, exactly as `applyAssignments` does: a technician may have saved a
 * delivery against an invitation that has since changed hands, and the row has to stay so the
 * screen can say *requires review* beside their photograph.
 */
export async function applyInvitations(
  db: SQLite.SQLiteDatabase,
  invitations: ReadonlyArray<PackInvitation>,
  revokedIds: ReadonlyArray<string>,
): Promise<void> {
  for (const invitation of invitations) {
    await db.runAsync(
      `insert into local_invitation (id, revision, server_status, parcel_id, parcel_code,
         sector_label, chainage_label, recipient_label, event_id, event_title, starts_at,
         timezone, location_label, purpose, revoked_at, conflict_reason, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, null, null, ?)
       on conflict(id) do update set
         revision = excluded.revision, server_status = excluded.server_status,
         parcel_code = excluded.parcel_code, sector_label = excluded.sector_label,
         chainage_label = excluded.chainage_label, recipient_label = excluded.recipient_label,
         event_title = excluded.event_title, starts_at = excluded.starts_at,
         timezone = excluded.timezone, location_label = excluded.location_label,
         purpose = excluded.purpose,
         /* A row that comes back is ours again; the revocation is lifted rather than left. */
         revoked_at = null,
         updated_at = excluded.updated_at`,
      invitation.invitationId,
      invitation.revision,
      invitation.status,
      invitation.parcelId,
      invitation.parcelCode,
      invitation.sectorLabel,
      invitation.chainageLabel,
      invitation.recipientLabel,
      invitation.eventId,
      invitation.eventTitle,
      invitation.startsAt,
      invitation.timezone,
      invitation.locationLabel,
      invitation.purpose,
      nowIso(),
    );
  }
  for (const id of revokedIds) {
    await db.runAsync(
      `update local_invitation set revoked_at = ?, updated_at = ? where id = ? and revoked_at is null`,
      nowIso(),
      nowIso(),
      id,
    );
  }
}

export interface LocalInvitationRow {
  readonly id: string;
  readonly revision: number;
  readonly serverStatus: string;
  readonly parcelCode: string;
  readonly sectorLabel: string | null;
  readonly chainageLabel: string | null;
  readonly recipientLabel: string | null;
  readonly eventTitle: string;
  readonly startsAt: string;
  readonly timezone: string;
  readonly locationLabel: string;
  readonly purpose: string | null;
  readonly revoked: boolean;
  /** The local attempt, when this device has one. */
  readonly attemptState: LocalDeliveryState | null;
  readonly attemptOutcome: string | null;
}

export async function listInvitations(
  db: SQLite.SQLiteDatabase,
): Promise<ReadonlyArray<LocalInvitationRow>> {
  const rows = await db.getAllAsync<{
    id: string;
    revision: number;
    server_status: string;
    parcel_code: string;
    sector_label: string | null;
    chainage_label: string | null;
    recipient_label: string | null;
    event_title: string;
    starts_at: string;
    timezone: string;
    location_label: string;
    purpose: string | null;
    revoked_at: string | null;
    attempt_state: string | null;
    attempt_outcome: string | null;
  }>(
    `select i.*, a.state as attempt_state, a.outcome as attempt_outcome
       from local_invitation i
       left join local_delivery_attempt a
         on a.invitation_id = i.id
        and a.local_id = (select local_id from local_delivery_attempt
                           where invitation_id = i.id order by occurred_at desc limit 1)
      order by i.starts_at, i.parcel_code`,
  );
  return rows.map((row) => ({
    id: row.id,
    revision: row.revision,
    serverStatus: row.server_status,
    parcelCode: row.parcel_code,
    sectorLabel: row.sector_label,
    chainageLabel: row.chainage_label,
    recipientLabel: row.recipient_label,
    eventTitle: row.event_title,
    startsAt: row.starts_at,
    timezone: row.timezone,
    locationLabel: row.location_label,
    purpose: row.purpose,
    revoked: row.revoked_at !== null,
    attemptState: (row.attempt_state as LocalDeliveryState | null) ?? null,
    attemptOutcome: row.attempt_outcome,
  }));
}

export async function readInvitation(
  db: SQLite.SQLiteDatabase,
  id: string,
): Promise<LocalInvitationRow | null> {
  const all = await listInvitations(db);
  return all.find((row) => row.id === id) ?? null;
}

/* ---------------------------------------------------------------------------------------------
 * delivery attempts
 * ------------------------------------------------------------------------------------------ */

export interface SaveDeliveryInput {
  readonly localId: string;
  readonly invitationId: string;
  readonly invitationRevision: number;
  readonly outcome: "DELIVERED" | "ABSENT" | "REFUSED" | "OTHER";
  readonly occurredAt: string;
  readonly note: string | null;
  readonly location: { latitude: number; longitude: number; accuracyM: number | null } | null;
  readonly evidence: { fileUri: string; mimeType: string; sizeBytes: number } | null;
  readonly state: LocalDeliveryState;
}

/**
 * Save what happened at a gate.
 *
 * Written before anything is sent and before the photograph is uploaded, because the technician
 * is standing in a road and the next thing that happens may be the application being killed by
 * the operating system. `local_id` is the caller's — minted once, at the moment of saving — and
 * `insert or ignore` makes saving twice one row.
 */
export async function saveDeliveryAttempt(
  db: SQLite.SQLiteDatabase,
  input: SaveDeliveryInput,
): Promise<void> {
  await db.runAsync(
    `insert or ignore into local_delivery_attempt
       (local_id, invitation_id, invitation_revision, outcome, occurred_at, note,
        latitude, longitude, accuracy_m, evidence_file_uri, evidence_mime_type,
        evidence_size_bytes, state, updated_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.localId,
    input.invitationId,
    input.invitationRevision,
    input.outcome,
    input.occurredAt,
    input.note,
    input.location?.latitude ?? null,
    input.location?.longitude ?? null,
    input.location?.accuracyM ?? null,
    input.evidence?.fileUri ?? null,
    input.evidence?.mimeType ?? null,
    input.evidence?.sizeBytes ?? null,
    input.state,
    nowIso(),
  );
}

export interface LocalDeliveryRow {
  readonly localId: string;
  readonly invitationId: string;
  readonly invitationRevision: number;
  readonly outcome: "DELIVERED" | "ABSENT" | "REFUSED" | "OTHER";
  readonly occurredAt: string;
  readonly note: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly accuracyM: number | null;
  readonly evidenceFileUri: string | null;
  readonly evidenceMimeType: string | null;
  readonly evidenceSizeBytes: number | null;
  readonly evidenceStoredObjectId: string | null;
  readonly state: LocalDeliveryState;
  readonly commandId: string | null;
  readonly serverAttemptId: string | null;
  readonly conflictReason: string | null;
  readonly attempts: number;
  readonly lastError: string | null;
}

function toDelivery(row: Record<string, unknown>): LocalDeliveryRow {
  return {
    localId: row.local_id as string,
    invitationId: row.invitation_id as string,
    invitationRevision: row.invitation_revision as number,
    outcome: row.outcome as LocalDeliveryRow["outcome"],
    occurredAt: row.occurred_at as string,
    note: (row.note as string | null) ?? null,
    latitude: (row.latitude as number | null) ?? null,
    longitude: (row.longitude as number | null) ?? null,
    accuracyM: (row.accuracy_m as number | null) ?? null,
    evidenceFileUri: (row.evidence_file_uri as string | null) ?? null,
    evidenceMimeType: (row.evidence_mime_type as string | null) ?? null,
    evidenceSizeBytes: (row.evidence_size_bytes as number | null) ?? null,
    evidenceStoredObjectId: (row.evidence_stored_object_id as string | null) ?? null,
    state: row.state as LocalDeliveryState,
    commandId: (row.command_id as string | null) ?? null,
    serverAttemptId: (row.server_attempt_id as string | null) ?? null,
    conflictReason: (row.conflict_reason as string | null) ?? null,
    attempts: (row.attempts as number | null) ?? 0,
    lastError: (row.last_error as string | null) ?? null,
  };
}

export async function listDeliveryAttempts(
  db: SQLite.SQLiteDatabase,
  invitationId?: string,
): Promise<ReadonlyArray<LocalDeliveryRow>> {
  const rows = invitationId
    ? await db.getAllAsync<Record<string, unknown>>(
        "select * from local_delivery_attempt where invitation_id = ? order by occurred_at",
        invitationId,
      )
    : await db.getAllAsync<Record<string, unknown>>(
        "select * from local_delivery_attempt order by occurred_at",
      );
  return rows.map(toDelivery);
}

/**
 * Attempts whose photograph has not reached the provider yet **and which the device may try
 * again by itself**.
 *
 * The state list is `RETRYABLE_EVIDENCE_STATES`, not a literal, so the selector and the failure
 * handler cannot disagree — which is exactly what went wrong: a transport failure wrote
 * `SYNC_ERROR` and this query only looked at `EVIDENCE_PENDING`, so one network cut parked a
 * photograph until somebody noticed.
 */
export async function deliveriesAwaitingEvidence(
  db: SQLite.SQLiteDatabase,
): Promise<ReadonlyArray<LocalDeliveryRow>> {
  const placeholders = RETRYABLE_EVIDENCE_STATES.map(() => "?").join(", ");
  const rows = await db.getAllAsync<Record<string, unknown>>(
    `select * from local_delivery_attempt
      where state in (${placeholders}) and evidence_file_uri is not null
        and evidence_stored_object_id is null
      order by occurred_at`,
    ...RETRYABLE_EVIDENCE_STATES,
  );
  return rows.map(toDelivery);
}

/** Attempts that have everything they need and have not been queued yet. */
/**
 * Attempts that have everything they need and are **not yet on the queue**.
 *
 * "Not yet on the queue" is asked of `sync_outbox`, not of `command_id`. The two can disagree:
 * an application killed between writing the id and inserting the row left an attempt whose
 * `command_id` was set and whose command did not exist — and a selector that asked only
 * `command_id is null` skipped it for ever, so the technician's delivery was stuck with no way
 * out through the product. A row in that state is returned here and **repaired** with its own
 * id (`queueDeliveryCommand`), never with a new one.
 */
export async function deliveriesReadyToQueue(
  db: SQLite.SQLiteDatabase,
): Promise<ReadonlyArray<LocalDeliveryRow>> {
  const rows = await db.getAllAsync<Record<string, unknown>>(
    `select a.* from local_delivery_attempt a
      where a.state = 'READY_TO_SYNC'
        and (a.command_id is null
             or not exists (select 1 from sync_outbox o where o.command_id = a.command_id))
      order by a.occurred_at`,
  );
  return rows.map(toDelivery);
}

export type QueueDeliveryOutcome = "queued" | "repaired" | "already_queued" | "not_ready";

/**
 * Put one delivery on the outbox — the id and the command **in one transaction**.
 *
 * ## Why this is a repository operation rather than two calls
 *
 * It used to be `setDeliveryCommandId(...)` then `enqueue(...)`, with a window between them. An
 * application killed in that window — which is an ordinary thing for a phone in a truck — left
 * `command_id` set and no command, and `deliveriesReadyToQueue` would not look at it again. The
 * delivery and its photograph were stuck, with nothing in the product to unstick them.
 *
 * Both writes now happen inside one `withTransactionAsync`, so there is no window at all; and
 * because a database may already be in the broken state from an earlier run, the function
 * **repairs** it rather than only preventing it. The repair reuses the stored `commandId`,
 * because regenerating one would be a second command for one intent — exactly what the
 * zero-duplicate invariant forbids.
 *
 * `sync_outbox.command_id` is UNIQUE and stays the last barrier: even if two callers raced here,
 * the second insert fails and its transaction rolls back.
 *
 * The command is built by the caller **from the id this function decides**, so a repair carries
 * the original id into the payload rather than a fresh one.
 */
export async function queueDeliveryCommand(
  db: SQLite.SQLiteDatabase,
  input: {
    readonly localId: string;
    readonly newId: () => string;
    readonly buildCommand: (commandId: string) => { commandId: string; type: string };
  },
): Promise<QueueDeliveryOutcome> {
  let outcome: QueueDeliveryOutcome = "not_ready";
  await db.withTransactionAsync(async () => {
    // Re-read inside the transaction: what the caller listed a moment ago may have settled.
    const attempt = await db.getFirstAsync<{ state: string; command_id: string | null }>(
      "select state, command_id from local_delivery_attempt where local_id = ?",
      input.localId,
    );
    if (!attempt || attempt.state !== "READY_TO_SYNC") {
      outcome = "not_ready";
      return;
    }

    if (attempt.command_id !== null) {
      const queued = await db.getFirstAsync<{ command_id: string }>(
        "select command_id from sync_outbox where command_id = ?",
        attempt.command_id,
      );
      if (queued) {
        // Both halves already exist. Idempotent: a second pass writes nothing.
        outcome = "already_queued";
        return;
      }
      // The broken state. Repaired with **the same id**, never a new one.
      await insertOutboxRow(db, input.buildCommand(attempt.command_id), input.localId);
      outcome = "repaired";
      return;
    }

    const commandId = input.newId();
    await db.runAsync(
      "update local_delivery_attempt set command_id = ?, updated_at = ? where local_id = ?",
      commandId,
      nowIso(),
      input.localId,
    );
    await insertOutboxRow(db, input.buildCommand(commandId), input.localId);
    outcome = "queued";
  });
  return outcome;
}

/**
 * The outbox insert, written here rather than through `enqueue`, because `enqueue` is called
 * outside transactions everywhere else and this one must be inside the caller's.
 *
 * The columns and their meaning are `repo.ts`'s; a delivery is an ordinary member of the queue.
 */
async function insertOutboxRow(
  db: SQLite.SQLiteDatabase,
  command: { commandId: string; type: string },
  localId: string,
): Promise<void> {
  await db.runAsync(
    `insert into sync_outbox
       (command_id, command_type, entity_kind, entity_local_id, command_json, created_at)
     values (?, ?, 'delivery', ?, ?, ?)`,
    command.commandId,
    command.type,
    localId,
    JSON.stringify(command),
    nowIso(),
  );
}

export async function attachEvidenceObject(
  db: SQLite.SQLiteDatabase,
  localId: string,
  storedObjectId: string,
): Promise<void> {
  await db.runAsync(
    `update local_delivery_attempt
        set evidence_stored_object_id = ?, state = 'READY_TO_SYNC', last_error = null,
            updated_at = ?
      where local_id = ?`,
    storedObjectId,
    nowIso(),
    localId,
  );
}

export async function recordEvidenceFailure(
  db: SQLite.SQLiteDatabase,
  localId: string,
  input: { message: string; kind: EvidenceFailureKind },
): Promise<void> {
  await db.runAsync(
    `update local_delivery_attempt
        set attempts = attempts + 1, last_error = ?, state = ?, updated_at = ?
      where local_id = ?`,
    input.message.slice(0, 300),
    stateAfterEvidenceFailure(input.kind),
    nowIso(),
    localId,
  );
}

/**
 * Settle an attempt from the server's answer.
 *
 * The state comes from `deliveryStateAfter`, which is where the rule lives: an acknowledgement
 * settles it, and every refusal becomes `REQUIRES_REVIEW` with the row and its photograph
 * intact. Nothing in this function deletes anything.
 */
export async function settleDelivery(
  db: SQLite.SQLiteDatabase,
  localId: string,
  result: {
    outcome: "applied" | "duplicate" | "superseded" | "conflict" | "rejected";
    attemptId: string | null;
    conflictReason: string | null;
    message: string | null;
  },
): Promise<void> {
  await db.runAsync(
    `update local_delivery_attempt
        set state = ?, server_attempt_id = coalesce(?, server_attempt_id),
            conflict_reason = ?, last_error = ?, updated_at = ?
      where local_id = ?`,
    deliveryStateAfter(result.outcome),
    result.attemptId,
    result.conflictReason,
    result.message === null ? null : result.message.slice(0, 300),
    nowIso(),
    localId,
  );
}

/**
 * Forget the local photograph of an attempt the server has acknowledged.
 *
 * The caller deletes the file; this clears the row's pointer. `mayDeleteEvidenceFile` is the
 * predicate, and it is consulted here as well as by the caller so that a future caller cannot
 * skip it.
 */
export async function releaseEvidenceFile(
  db: SQLite.SQLiteDatabase,
  attempt: LocalDeliveryRow,
): Promise<boolean> {
  if (!mayDeleteEvidenceFile(attempt)) return false;
  await db.runAsync(
    "update local_delivery_attempt set evidence_file_uri = null, updated_at = ? where local_id = ?",
    nowIso(),
    attempt.localId,
  );
  return true;
}

/* ---------------------------------------------------------------------------------------------
 * what this device is still holding
 * ------------------------------------------------------------------------------------------ */

/**
 * Everything unsynced, counted by kind.
 *
 * It is what `decideProjectSwitch` reads, and it is deliberately a count per kind rather than a
 * boolean: a technician told "you have unsynced work" and nothing else has to go looking.
 */
export async function summarisePendingWork(db: SQLite.SQLiteDatabase): Promise<PendingWorkSummary> {
  const one = async (sql: string): Promise<number> => {
    const row = await db.getFirstAsync<{ n: number }>(sql);
    return row?.n ?? 0;
  };
  /*
   * Loose work is counted into the **existing** kinds, and that is a decision rather than a
   * shortcut (`db/loose-repo.ts`, `summariseLoosePending`).
   *
   * `unsyncedSurveys` already means *surveys captured locally and not yet on the server* and a
   * loose capture is one; `pendingMedia` already means *photographs whose file has not been
   * released* and a loose photograph is one. Two new kinds would need two new labels, and a
   * technician reading *1 ficha sin enviar · 1 encuesta suelta sin enviar* reads one fact twice.
   *
   * The consequence is the one that matters: the chip, the badge, Ajustes, the sign-out refusal
   * and the project-switch block all count loose work without learning a new word — while
   * `retryableNow` still counts only `outboxPending + pendingMedia + pendingEvidence`, so a loose
   * draft nobody submitted is held and shown and never starts a request.
   */
  const loose = await summariseLoosePending(db);
  return {
    outboxPending: await one("select count(*) as n from sync_outbox where state = 'PENDING'"),
    /*
     * `REFUSED_SCOPE` counts here, with the failures, and the reason is the sign-out guard.
     *
     * A command refused because its base is gone is not retryable — `pendingCommands` will never
     * send it again — but it *is* work this phone is still holding, and the order this device
     * operates under is explicit that an application with pending work is not uninstalled.
     * `outboxFailed` already means «the outbox gave up on it; it needs a person, not a retry»,
     * which is exactly what this is, so the guard and the chip keep counting it without anybody
     * having to learn a new word.
     */
    outboxFailed: await one(
      "select count(*) as n from sync_outbox where state in ('FAILED', 'REFUSED_SCOPE')",
    ),
    unsyncedSurveys:
      (await one(
        "select count(*) as n from local_survey where state not in ('SYNCED', 'NOT_STARTED')",
      )) + loose.unsent,
    /*
     * Of those, the ones that are **not** waiting for a connection (TD-187).
     *
     * `unsyncedSurveys` stays exactly what it was — everything this device still holds — because
     * the sign-out refusal, the project-switch block, the chip and the badge all ask *is this
     * phone holding work?* and a draft is work. What was wrong was the **sentence**: the
     * synchronisation centre read *«4 por sincronizar · 4 ficha(s) sin enviar»* beside *«Órdenes
     * pendientes: nada pendiente»*, both true, and named as a delivery debt what was a half-typed
     * form. A technician reading that waits for a connection that will change nothing.
     *
     * So the breakdown is a second field rather than a different total: *por completar* is a
     * subset of *lo que el teléfono tiene*, and no guard changes its mind.
     */
    draftSurveys:
      (await one("select count(*) as n from local_survey where state = 'DRAFT'")) + loose.drafts,
    pendingMedia:
      (await one("select count(*) as n from local_media where state <> 'UPLOADED'")) + loose.media,
    unsettledDeliveries: await one(
      "select count(*) as n from local_delivery_attempt where state <> 'SYNCED'",
    ),
    pendingEvidence: await one(
      `select count(*) as n from local_delivery_attempt
        where evidence_file_uri is not null and server_attempt_id is null`,
    ),
  };
}

/**
 * Replace the active project, after a new pack has been downloaded **and parsed**.
 *
 * The order is `project-switch.ts`'s and the transaction is what makes it atomic: a device that
 * loses power here comes back holding one project, not half of two. The previous project's
 * snapshots go because they are the server's and can be downloaded again; `mobile_meta` stays
 * because it is the device's own.
 */
export async function replaceActiveProject(
  db: SQLite.SQLiteDatabase,
  pack: WorkPack,
): Promise<void> {
  /*
   * **One transaction.** The previous version cleared the snapshots, committed, and *then*
   * wrote the new pack — so a failure in between left a phone with neither project: the old one
   * deleted and the new one absent. A technician in a valley would have had nothing at all.
   *
   * Everything now happens inside `withTransactionAsync`, and the writes are the row-level ones
   * rather than `saveWorkPack`, which opens its own. A failure anywhere rolls the whole thing
   * back and the previous project is still there, complete and readable.
   *
   * What is **not** deleted: `mobile_meta`, the outbox, captured surveys, media and delivery
   * attempts. The guard has already proved none of them is pending; deleting them here as well
   * would mean this function, rather than the guard, deciding that somebody's work was safe.
   *
   * And **not** the loose tables, which is why they are tables of their own (migración 0066). An
   * interview that has no predio belongs to no assignment and nothing handed it out, so there is
   * nothing about changing road that could revoke one — it carries its own tenant and project and
   * stays deliverable. There is deliberately no `delete from local_loose_capture` to forget.
   */
  await db.withTransactionAsync(async () => {
    await db.runAsync("delete from local_invitation");
    await db.runAsync("delete from local_delivery_attempt");
    await db.runAsync("delete from local_assignment");
    await db.runAsync("delete from field_pack");
    await db.runAsync("delete from work_pack");
    // The same writer the ordinary save uses, inside this transaction: one implementation of
    // "what a pack's rows are", so the switch and the save cannot disagree about it.
    await writeWorkPackSnapshot(db, pack, "download");
  });
}
