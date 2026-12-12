import type * as SQLite from "expo-sqlite";

import {
  compareWorkScope,
  scopeTokenOf,
  supersedesHeldWork,
  type ScopeVerdict,
  type WorkScope,
} from "../core/work-scope";

/**
 * The device's own answer to *which base do these rows belong to?*, and what it does when the
 * answer changes.
 *
 * ## The order, which is the whole safety property
 *
 * **Preserve, then refuse, then adopt.** Undelivered work is copied into
 * `local_quarantined_work` before anything else happens; the queue of the base that is gone is
 * marked refused; and only then does the device record the new scope. A process that dies between
 * any two of those steps leaves the work either untouched or already set aside — never cleared
 * with nothing kept, which is the one outcome that costs a technician their day.
 *
 * ## What is **not** deleted, by anything here
 *
 * No draft, no answer, no photograph, no delivery attempt and no queued command. A superseded
 * command is marked `REFUSED_SCOPE` and keeps its payload; `summarisePendingWork` counts it with
 * the failures, so the sign-out guard still refuses to let somebody walk away from it. The
 * historical cache — the pack, the questionnaires, which assignments are mine — is replaced by
 * the writer that was already careful about it: an assignment the new pack does not mention is
 * **revoked rather than deleted** (`applyAssignments`), which is what keeps a draft's own row
 * alive under it.
 *
 * ## And nothing here is sent
 *
 * `local_quarantined_work` has no command, no endpoint and no reader in the sync engine. It is a
 * private copy on the device, in the encrypted database, for a technician to read.
 */

const nowIso = () => new Date().toISOString();

export async function readWorkScope(db: SQLite.SQLiteDatabase): Promise<WorkScope | null> {
  const row = await db.getFirstAsync<{
    tenant_id: string;
    project_id: string;
    technician_user_id: string;
    generation: string | null;
  }>(
    "select tenant_id, project_id, technician_user_id, generation from local_work_scope where id = 1",
  );
  if (!row) return null;
  return {
    tenantId: row.tenant_id,
    projectId: row.project_id,
    technicianUserId: row.technician_user_id,
    generation: row.generation,
  };
}

/** The scope in force, as the token a command carries. Null on a device that holds no pack yet. */
export async function currentScopeToken(db: SQLite.SQLiteDatabase): Promise<string | null> {
  const scope = await readWorkScope(db);
  return scope === null ? null : scopeTokenOf(scope);
}

/**
 * Compare the incoming pack's scope with the one held, act on the difference, and adopt it.
 *
 * Runs **inside the caller's transaction** and opens none of its own, so the whole of
 * «set aside, refuse, adopt, write the new pack» is one commit (`writeWorkPackSnapshot`).
 */
export async function reconcileWorkScope(
  db: SQLite.SQLiteDatabase,
  incoming: WorkScope,
): Promise<ScopeVerdict> {
  const held = await readWorkScope(db);
  const verdict = compareWorkScope(held, incoming);
  const token = scopeTokenOf(incoming);

  if (supersedesHeldWork(verdict)) {
    // First. Always first.
    await setAsideUndeliveredWork(db, held === null ? token : scopeTokenOf(held));
    await refuseCommandsOutsideScope(db, token, verdict);
  }

  await db.runAsync(
    `insert into local_work_scope
       (id, tenant_id, project_id, technician_user_id, generation, adopted_at)
     values (1, ?, ?, ?, ?, ?)
     on conflict(id) do update set
       tenant_id = excluded.tenant_id, project_id = excluded.project_id,
       technician_user_id = excluded.technician_user_id, generation = excluded.generation,
       adopted_at = excluded.adopted_at`,
    incoming.tenantId,
    incoming.projectId,
    incoming.technicianUserId,
    incoming.generation,
    nowIso(),
  );
  /*
   * A row queued before local migration 13 carries no token. It was queued against the base this
   * phone was pointed at, which is the base in force — so it is stamped with it rather than
   * refused, because refusing it would strand a day's work on every phone that merely updated the
   * application. In the superseding branch above those rows have already been refused, so there
   * is nothing left here for this to mislabel.
   */
  await db.runAsync("update sync_outbox set scope_token = ? where scope_token is null", token);
  return verdict;
}

/**
 * Copy every undelivered thing into the private recovery store.
 *
 * `insert or ignore` on a deterministic id, so two reconciliations of the same event produce one
 * copy rather than two — and so a second pack arriving before a technician has read the store
 * cannot overwrite what is in it.
 */
export async function setAsideUndeliveredWork(
  db: SQLite.SQLiteDatabase,
  scopeToken: string,
): Promise<number> {
  const at = nowIso();
  let kept = 0;
  const keep = async (
    id: string,
    kind: string,
    reference: string | null,
    detail: unknown,
  ): Promise<void> => {
    await db.runAsync(
      `insert or ignore into local_quarantined_work
         (id, scope_token, kind, reference, detail, set_aside_at)
       values (?, ?, ?, ?, ?, ?)`,
      id,
      scopeToken,
      kind,
      reference,
      JSON.stringify(detail),
      at,
    );
    kept += 1;
  };

  const commands = await db.getAllAsync<{
    command_id: string;
    command_type: string;
    entity_kind: string;
    entity_local_id: string;
    command_json: string;
    state: string;
  }>(
    `select command_id, command_type, entity_kind, entity_local_id, command_json, state
       from sync_outbox where state in ('PENDING', 'FAILED')`,
  );
  for (const command of commands) {
    await keep(`command:${command.command_id}`, "command", command.command_type, {
      entityKind: command.entity_kind,
      entityLocalId: command.entity_local_id,
      state: command.state,
      command: JSON.parse(command.command_json),
    });
  }

  /*
   * A draft, with **the answers and what was typed for them**. The questionnaire's own definition
   * belongs to the base that is gone, so a copy holding only question codes would be unreadable
   * to the person who captured it; the prompts stay in `local_question`, which nothing here
   * deletes, and the reference names the predio and the sheet.
   */
  const surveys = await db.getAllAsync<{
    id: string;
    state: string;
    parcel_code: string | null;
    parcel_id: string | null;
    instrument_name: string | null;
    survey_version_id: string;
  }>(
    `select s.id, s.state, a.parcel_code, a.parcel_id, a.instrument_name, s.survey_version_id
       from local_survey s
       left join local_assignment a on a.id = s.assignment_id
      where s.state not in ('SYNCED', 'NOT_STARTED')`,
  );
  for (const survey of surveys) {
    const answers = await db.getAllAsync<{
      question_code: string;
      answer_json: string;
      edit_text: string | null;
    }>(
      "select question_code, answer_json, edit_text from local_answer where survey_id = ?",
      survey.id,
    );
    await keep(
      `survey:${survey.id}`,
      "survey",
      [survey.parcel_code, survey.instrument_name].filter(Boolean).join(" · ") || null,
      {
        state: survey.state,
        // The predio by **identity**, never by code: after a zeroing the predio with code 1 is a
        // different row, and this copy must not be readable as belonging to it.
        parcelId: survey.parcel_id,
        surveyVersionId: survey.survey_version_id,
        answers: answers.map((answer) => ({
          questionCode: answer.question_code,
          answer: JSON.parse(answer.answer_json),
          editText: answer.edit_text,
        })),
      },
    );
  }

  const media = await db.getAllAsync<{
    local_id: string;
    file_uri: string;
    mime_type: string;
    kind: string;
    captured_at: string;
    parcel_code: string | null;
    parcel_id: string | null;
  }>(
    `select m.local_id, m.file_uri, m.mime_type, m.kind, m.captured_at,
            a.parcel_code, a.parcel_id
       from local_media m
       left join local_assignment a on a.id = m.assignment_local_id
      where m.server_media_id is null`,
  );
  for (const item of media) {
    await keep(`media:${item.local_id}`, "media", item.parcel_code, {
      fileUri: item.file_uri,
      mimeType: item.mime_type,
      mediaKind: item.kind,
      capturedAt: item.captured_at,
      parcelId: item.parcel_id,
    });
  }

  const deliveries = await db.getAllAsync<{
    local_id: string;
    state: string;
    invitation_id: string;
    evidence_file_uri: string | null;
  }>(
    `select local_id, state, invitation_id, evidence_file_uri
       from local_delivery_attempt where state <> 'SYNCED'`,
  );
  for (const attempt of deliveries) {
    await keep(`delivery:${attempt.local_id}`, "delivery", null, {
      state: attempt.state,
      invitationId: attempt.invitation_id,
      evidenceFileUri: attempt.evidence_file_uri,
    });
  }

  return kept;
}

/**
 * Mark the queue of a base that is gone. **Marked, never sent and never deleted.**
 *
 * The reason is stored in the row's own `last_error`, in bounded operational Spanish, so the sync
 * centre can say why a command stopped moving instead of showing a number that never goes down.
 */
export async function refuseCommandsOutsideScope(
  db: SQLite.SQLiteDatabase,
  token: string,
  verdict: ScopeVerdict,
): Promise<number> {
  const rows = await db.getAllAsync<{ seq: number }>(
    `select seq from sync_outbox
      where state in ('PENDING', 'FAILED') and (scope_token is null or scope_token <> ?)`,
    token,
  );
  for (const row of rows) {
    await db.runAsync(
      `update sync_outbox set state = 'REFUSED_SCOPE', last_error = ? where seq = ?`,
      `no se reenvía: la cola pertenece a otra base de datos del servidor (${verdict})`,
      row.seq,
    );
  }
  return rows.length;
}

export interface QuarantinedWorkRow {
  readonly id: string;
  readonly kind: string;
  readonly reference: string | null;
  readonly setAsideAt: string;
}

/** What was set aside, for the screen that tells a technician it is there. Never sent. */
export async function listQuarantinedWork(
  db: SQLite.SQLiteDatabase,
): Promise<ReadonlyArray<QuarantinedWorkRow>> {
  const rows = await db.getAllAsync<{
    id: string;
    kind: string;
    reference: string | null;
    set_aside_at: string;
  }>(
    "select id, kind, reference, set_aside_at from local_quarantined_work order by set_aside_at, id",
  );
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    reference: row.reference,
    setAsideAt: row.set_aside_at,
  }));
}

export async function countQuarantinedWork(db: SQLite.SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(
    "select count(*) as n from local_quarantined_work",
  );
  return row?.n ?? 0;
}

/** The detail of one set-aside item, read on the device only. */
export async function readQuarantinedDetail(
  db: SQLite.SQLiteDatabase,
  id: string,
): Promise<unknown | null> {
  const row = await db.getFirstAsync<{ detail: string }>(
    "select detail from local_quarantined_work where id = ?",
    id,
  );
  return row === null ? null : JSON.parse(row.detail);
}
