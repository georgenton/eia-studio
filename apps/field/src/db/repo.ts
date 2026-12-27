import type {
  CommandResult,
  FieldPack,
  LocalSurveyState,
  SyncCommand,
  WireAnswer,
} from "@eia/field-sync-contract";
import { MEDIA_LOCATION_WAIT_LIMIT_MS } from "@eia/domain/mobile";
import type * as SQLite from "expo-sqlite";

import { enCola } from "./write-queue";

import { stateForOutcome } from "../core/survey-state";
import { currentScopeToken } from "./work-scope-repo";

/**
 * Every read and write the application makes against the local journal.
 *
 * Plain SQL against `expo-sqlite`, deliberately: there is no ORM here and no repository
 * abstraction over one. The schema is eleven small tables that only this file touches, and a
 * second query builder in the bundle would be more code than the queries.
 */
export interface LocalAssignmentRow {
  readonly id: string;
  /**
   * The predio this assignment is for, by the server's own identifier (local migration 12).
   *
   * The one thing *Mi trabajo* may group by. `parcelCode` is unique **per project** and is a
   * business identifier people retype; a sector label is prose; a position in a list is not an
   * identity. Grouping by any of them merges two predios the day two of them are called *021*,
   * and a merged card is a technician filling one predio's sheet believing it is another's.
   *
   * `null` only on a row written before the device learned to store it. Such a row keeps every
   * draft, answer, command and photograph, stands as a card of its own, and says so
   * (`core/parcel-cards.ts`); one refresh with signal fills it.
   */
  readonly parcelId: string | null;
  readonly parcelCode: string;
  readonly sectorLabel: string | null;
  readonly chainageLabel: string | null;
  readonly side: string | null;
  readonly serverStatus: string;
  readonly openVisitId: string | null;
  readonly instanceId: string | null;
  readonly instanceStatus: string | null;
  readonly revokedAt: string | null;
  readonly conflictReason: string | null;
  /**
   * The owner this project's cartography names for the parcel code (ADR-062, ADR-064).
   *
   * `null` means the server did not send one — an older build's pack, or a server that predates
   * the field. `{ value: null }` means the delivered file names nobody for this parcel, which the
   * screen says in those words. The two are not the same sentence and are not stored as one.
   */
  readonly ownerReference: {
    readonly value: string | null;
    readonly sourceLabel: string | null;
    readonly suggestsQuestionCodes: ReadonlyArray<string>;
  } | null;
  /** Set when this assignment is a correction revisit (ADR-038). Never a previous answer. */
  readonly correctsAssignmentId: string | null;
  readonly correctionReason: string | null;
  readonly correctionRequestedAt: string | null;
  /**
   * Which sheet this assignment is for (migración 0065), and the version of it.
   *
   * Null only on a row written before the device learned the difference; the screens then fall
   * back to the pack's single campaign, which is what such a row belongs to.
   */
  readonly campaignId: string | null;
  readonly surveyVersionId: string | null;
  readonly instrumentName: string | null;
  /**
   * Where in the delivery this sheet comes, as the **server** sent it (local migration 13).
   *
   * Null on a row written before the device learned to store it, and on one the caller named no
   * instrument for. The card sorts by it and puts a row that has none last, because a position
   * nobody sent is not a position zero.
   */
  readonly instrumentPosition: number | null;
  /**
   * What the server actually said about this sheet, in its own words.
   *
   * `conflictReason` is a closed vocabulary with a translated label for each member; a refusal
   * is free Spanish text the server wrote for this case — *ya fue enviada desde otro
   * dispositivo*, *el técnico ya no tiene esta asignación*. A technician reading *no se pudo
   * enviar* learns nothing and has nothing to do about it.
   */
  readonly lastMessage: string | null;
  /** Local survey state, joined; `NOT_STARTED` when no local survey row exists yet. */
  readonly surveyState: LocalSurveyState;
  readonly localSurveyId: string | null;
  readonly localVisitId: string | null;
}

const nowIso = () => new Date().toISOString();

/**
 * Replace the pack, keeping every local row the technician has touched.
 *
 * This is the function that has to be careful. A pack refresh must update *server* facts — which
 * assignments are mine, what their status is, which ids the server holds — and must never remove a
 * local draft, a queued command or a submitted-on-device survey. So assignments are upserted, and
 * an assignment the server no longer sends is **marked revoked**, never deleted (Phase 14).
 */
export async function saveFieldPack(db: SQLite.SQLiteDatabase, pack: FieldPack): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `insert into field_pack (id, tenant_slug, project_slug, project_name, locality, campaign_id,
         campaign_name, survey_version_id, survey_version_label, technician_user_id,
         technician_email, issued_at, expires_at, validity_basis, cursor, payload)
       values (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       on conflict(id) do update set
         tenant_slug = excluded.tenant_slug, project_slug = excluded.project_slug,
         project_name = excluded.project_name, locality = excluded.locality,
         campaign_id = excluded.campaign_id, campaign_name = excluded.campaign_name,
         survey_version_id = excluded.survey_version_id,
         survey_version_label = excluded.survey_version_label,
         technician_user_id = excluded.technician_user_id,
         technician_email = excluded.technician_email, issued_at = excluded.issued_at,
         expires_at = excluded.expires_at, validity_basis = excluded.validity_basis,
         cursor = excluded.cursor, payload = excluded.payload`,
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

    const version = pack.campaign.surveyVersion;
    for (const question of version.questions) {
      await db.runAsync(
        `insert into local_question
           (survey_version_id, code, ordinal, type, prompt, help_text, required, sensitivity)
         values (?, ?, ?, ?, ?, ?, ?, ?)
         on conflict(survey_version_id, code) do update set
           ordinal = excluded.ordinal, type = excluded.type, prompt = excluded.prompt,
           help_text = excluded.help_text, required = excluded.required,
           sensitivity = excluded.sensitivity`,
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
          `insert into local_option (survey_version_id, question_code, code, label, ordinal)
           values (?, ?, ?, ?, ?)
           on conflict(survey_version_id, question_code, code) do update set
             label = excluded.label, ordinal = excluded.ordinal`,
          version.id,
          question.code,
          option.code,
          option.label,
          option.ordinal,
        );
      }
    }

    await applyAssignments(db, pack.assignments, []);
  });
}

/**
 * Upsert the server's view of the caller's assignments, and revoke the ones it no longer sends.
 *
 * Shared by the pack download and by a pull, because they answer the same question.
 */
export async function applyAssignments(
  db: SQLite.SQLiteDatabase,
  assignments: FieldPack["assignments"],
  revokedIds: ReadonlyArray<string>,
  /**
   * Which sheet these assignments are for (migración 0065).
   *
   * A pack can carry three instruments, and an assignment that does not name its own would be
   * filled in against whichever questionnaire the screens happened to read — answers stored
   * against a form nobody asked. Optional because the v3 pull has one campaign and the row already
   * names it; passing it again from there would change nothing.
   */
  instrument?: {
    readonly campaignId: string;
    readonly surveyVersionId: string;
    readonly instrumentName: string;
    /**
     * Which of the delivery's sheets this is, counted from the order the pack arrived in
     * (local migration 13). Optional: a caller that does not know it leaves the row's own value
     * alone rather than overwriting a known position with a guess.
     */
    readonly position?: number | null;
  } | null,
): Promise<void> {
  for (const assignment of assignments) {
    /*
     * The fallback to the stored pack is for **insert only**, and the update branch takes the
     * caller's raw values rather than `excluded`.
     *
     * That distinction is the whole defect. `excluded` holds what the VALUES clause produced,
     * and VALUES has already substituted `field_pack` row 1 for an unnamed instrument — so
     * `coalesce(excluded.campaign_id, …)` could never see "the caller said nothing", and a
     * second write with no instrument overwrote a correct campaign B with campaign A. The row
     * then survived a close and a reopen, and a technician opened the wrong sheet.
     *
     * Reading the raw parameter again gives the update branch the one fact it needs: *did the
     * caller name an instrument?* No means keep what the row already has. The pack fallback
     * stays last, so a row carrying nothing — a device upgraded from the single-campaign
     * protocol — still ends up with something rather than a null nobody can open.
     */
    await db.runAsync(
      `insert into local_assignment
         (id, parcel_id, parcel_code, sector_label, chainage_label, side, server_status,
          open_visit_id, instance_id, instance_status, revision, revoked_at, conflict_reason,
          updated_at, corrects_assignment_id, correction_reason, correction_requested_at,
          campaign_id, survey_version_id, instrument_name, instrument_position)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, null, null, ?, ?, ?, ?,
               coalesce(?, (select campaign_id from field_pack where id = 1)),
               coalesce(?, (select survey_version_id from field_pack where id = 1)),
               ?, ?)
       on conflict(id) do update set
         -- coalesce(excluded, local) and not excluded alone: a predio's identifier is stable for
         -- the life of the row, so a payload carrying none -- an older server, or a caller this
         -- file has not met yet -- leaves the one the device already knows rather than blanking it
         -- and sending the card back to "sin identificador".
         parcel_id = coalesce(excluded.parcel_id, local_assignment.parcel_id),
         campaign_id = coalesce(?, local_assignment.campaign_id, excluded.campaign_id),
         survey_version_id =
           coalesce(?, local_assignment.survey_version_id, excluded.survey_version_id),
         instrument_name =
           coalesce(?, local_assignment.instrument_name, excluded.instrument_name),
         instrument_position =
           coalesce(?, local_assignment.instrument_position, excluded.instrument_position),
         parcel_code = excluded.parcel_code, sector_label = excluded.sector_label,
         chainage_label = excluded.chainage_label, side = excluded.side,
         server_status = excluded.server_status, open_visit_id = excluded.open_visit_id,
         instance_id = excluded.instance_id, instance_status = excluded.instance_status,
         revision = excluded.revision, revoked_at = null, updated_at = excluded.updated_at,
         corrects_assignment_id = excluded.corrects_assignment_id,
         correction_reason = excluded.correction_reason,
         correction_requested_at = excluded.correction_requested_at`,
      assignment.id,
      // The server has always sent it (`packParcelContextSchema.parcelId`); until migration 12
      // the device dropped it on the floor here.
      assignment.parcel.parcelId ?? null,
      assignment.parcel.parcelCode,
      assignment.parcel.sectorLabel,
      assignment.parcel.chainageLabel,
      assignment.parcel.side,
      assignment.status,
      assignment.openVisitId,
      assignment.instanceId,
      assignment.instanceStatus,
      assignment.revision,
      nowIso(),
      assignment.correction?.correctsAssignmentId ?? null,
      assignment.correction?.reason ?? null,
      assignment.correction?.requestedAt ?? null,
      instrument?.campaignId ?? null,
      instrument?.surveyVersionId ?? null,
      instrument?.instrumentName ?? null,
      instrument?.position ?? null,
      // Again, for the update branch — deliberately the **raw** values, not the ones the insert
      // branch already defaulted. See the comment above the statement.
      instrument?.campaignId ?? null,
      instrument?.surveyVersionId ?? null,
      instrument?.instrumentName ?? null,
      instrument?.position ?? null,
    );
    /*
     * El propietario que nombra la cartografía, en una sentencia aparte y no en el upsert.
     *
     * Aparte por dos razones. La lista posicional de arriba ya repite cuatro parámetros para su
     * rama de actualización, y añadir tres más multiplicaría la única clase de error que esa
     * sentencia no puede permitirse. Y porque la regla es condicional y se lee mejor escrita: **si
     * el paquete no trae la referencia, no se toca lo que el aparato ya sabe**. Un servidor que
     * todavía no la emite, o un cliente que no la pidió, no debe borrar la grafía que el técnico
     * ya tenía delante; la cartografía no ha cambiado porque la respuesta llegase más corta.
     *
     * Y cuando sí la trae, se escribe entera, incluido un valor nulo: eso es *el archivo no nombra
     * a nadie para este predio*, que es un dato y no un hueco.
     */
    const owner = assignment.parcel.ownerReference;
    if (owner !== undefined) {
      await db.runAsync(
        `update local_assignment
            set owner_reference_known = 1, owner_reference_value = ?,
                owner_reference_source = ?, owner_reference_questions = ?
          where id = ?`,
        owner.value,
        owner.sourceLabel,
        JSON.stringify(owner.suggestsQuestionCodes),
        assignment.id,
      );
    }
  }
  for (const id of revokedIds) {
    // Marked, never deleted: if there is local work under it the technician still needs to see it.
    await db.runAsync(
      `update local_assignment
          set revoked_at = ?, conflict_reason = coalesce(conflict_reason, 'assignment_reassigned'),
              updated_at = ?
        where id = ?`,
      nowIso(),
      nowIso(),
      id,
    );
  }
}

function parseQuestionCodes(raw: string | null): ReadonlyArray<string> {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

export async function listAssignments(
  db: SQLite.SQLiteDatabase,
): Promise<ReadonlyArray<LocalAssignmentRow>> {
  const rows = await db.getAllAsync<{
    id: string;
    parcel_id: string | null;
    parcel_code: string;
    sector_label: string | null;
    chainage_label: string | null;
    side: string | null;
    server_status: string;
    open_visit_id: string | null;
    instance_id: string | null;
    instance_status: string | null;
    revoked_at: string | null;
    conflict_reason: string | null;
    corrects_assignment_id: string | null;
    correction_reason: string | null;
    correction_requested_at: string | null;
    survey_state: string | null;
    survey_id: string | null;
    visit_id: string | null;
    campaign_id: string | null;
    survey_version_id: string | null;
    instrument_name: string | null;
    instrument_position: number | null;
    last_message: string | null;
    owner_reference_known: number;
    owner_reference_value: string | null;
    owner_reference_source: string | null;
    owner_reference_questions: string | null;
  }>(
    `select a.id, a.parcel_id, a.parcel_code, a.sector_label, a.chainage_label, a.side,
            a.server_status,
            a.open_visit_id, a.instance_id, a.instance_status, a.revoked_at, a.conflict_reason,
            a.corrects_assignment_id, a.correction_reason, a.correction_requested_at,
            a.campaign_id, a.survey_version_id, a.instrument_name, a.instrument_position,
            a.owner_reference_known, a.owner_reference_value, a.owner_reference_source,
            a.owner_reference_questions,
            s.state as survey_state, s.id as survey_id, s.last_message, v.id as visit_id
       from local_assignment a
       left join local_survey s on s.assignment_id = a.id
       left join local_visit v on v.assignment_id = a.id and v.status = 'IN_PROGRESS'
      order by a.chainage_label nulls last, a.parcel_code`,
  );
  return rows.map((row) => ({
    id: row.id,
    parcelId: row.parcel_id,
    parcelCode: row.parcel_code,
    sectorLabel: row.sector_label,
    chainageLabel: row.chainage_label,
    side: row.side,
    serverStatus: row.server_status,
    openVisitId: row.open_visit_id,
    instanceId: row.instance_id,
    instanceStatus: row.instance_status,
    revokedAt: row.revoked_at,
    conflictReason: row.conflict_reason,
    lastMessage: row.last_message,
    /*
     * `known === 0` es «el servidor no la mandó» y da `null`; `known === 1` da el objeto aunque el
     * valor sea nulo, porque eso es «el archivo no nombra a nadie». La lista de códigos se parsea
     * con cuidado: un JSON ilegible en una base que vive en un teléfono no debe tirar la pantalla
     * entera, y ofrecer la referencia en ninguna pregunta es el lado seguro.
     */
    ownerReference:
      row.owner_reference_known === 1
        ? {
            value: row.owner_reference_value,
            sourceLabel: row.owner_reference_source,
            suggestsQuestionCodes: parseQuestionCodes(row.owner_reference_questions),
          }
        : null,
    correctsAssignmentId: row.corrects_assignment_id,
    correctionReason: row.correction_reason,
    correctionRequestedAt: row.correction_requested_at,
    surveyState: (row.survey_state ?? "NOT_STARTED") as LocalSurveyState,
    localSurveyId: row.survey_id,
    localVisitId: row.visit_id,
    campaignId: row.campaign_id,
    surveyVersionId: row.survey_version_id,
    instrumentName: row.instrument_name,
    instrumentPosition: row.instrument_position,
  }));
}

export async function readPack(db: SQLite.SQLiteDatabase): Promise<FieldPack | null> {
  const row = await db.getFirstAsync<{ payload: string }>(
    "select payload from field_pack where id = 1",
  );
  if (!row) return null;
  return JSON.parse(row.payload) as FieldPack;
}

/* ------------------------------------------------------------------ device preferences */

/**
 * `mobile_meta` is a two-column key/value table, and it holds the handful of things that are true
 * of the *installation* rather than of the work: the local schema version, and the language the
 * technician reads. Neither is project data, and neither needs a network to change.
 */
export async function readMeta(db: SQLite.SQLiteDatabase, key: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>(
    "select value from mobile_meta where key = ?",
    key,
  );
  return row?.value ?? null;
}

export async function writeMeta(
  db: SQLite.SQLiteDatabase,
  key: string,
  value: string,
): Promise<void> {
  await db.runAsync(
    "insert into mobile_meta (key, value) values (?, ?) " +
      "on conflict(key) do update set value = excluded.value",
    key,
    value,
  );
}

/* ------------------------------------------------------------------ visits and surveys */

/**
 * Settle a visit's position **once**, after the platform has answered.
 *
 * `where location_outcome = 'pending'` is the whole guarantee, and it is the same shape as
 * `attachMediaLocation`: a late answer, a second attempt, or the repair pass cannot overwrite a
 * position that has already been recorded — including one already sent to the server. A row that
 * has settled is a fact about a moment that has passed.
 *
 * Nothing stands in for a position that was not obtained. The outcome says `denied` or
 * `unavailable` and the three coordinate columns stay null (ADR-032).
 */
export async function settleVisitLocation(
  db: SQLite.SQLiteDatabase,
  visitId: string,
  where: {
    readonly outcome: "captured" | "denied" | "unavailable" | "not_attempted";
    readonly latitude: number | null;
    readonly longitude: number | null;
    readonly accuracyM: number | null;
    readonly locatedAt: string | null;
    readonly mocked: boolean | null;
  },
): Promise<void> {
  await db.runAsync(
    `update local_visit
        set latitude = ?, longitude = ?, accuracy_m = ?, location_captured_at = ?,
            location_mocked = ?, location_outcome = ?
      where id = ? and location_outcome = 'pending'`,
    where.latitude,
    where.longitude,
    where.accuracyM,
    where.locatedAt,
    // The platform's own flag, never a conclusion of ours: an emulator reports every position as
    // mocked, and a simulated point presented as a measurement is what this column prevents.
    where.mocked === null ? null : where.mocked ? 1 : 0,
    where.outcome,
    visitId,
  );
}

/**
 * Visits the server has **not** been told about, with whatever is known about their position.
 *
 * A visit is written before the platform is asked where the device is, so an application killed
 * during that wait — or during Android's own permission dialog, which is unbounded — can leave a
 * row with no `visit.start` in the outbox. Those answers would then be captured against a visit
 * the server has never issued, and the submit would be refused with no explanation a technician
 * could act on.
 *
 * Any outbox row for the visit counts, whatever its status: a `FAILED` command is a command the
 * server has heard about and will hear about again, and queueing a second one would be a second
 * `commandId` for one intent.
 */
export async function visitsWithoutStartCommand(db: SQLite.SQLiteDatabase): Promise<
  ReadonlyArray<{
    readonly id: string;
    readonly assignmentId: string;
    readonly locationOutcome: string;
  }>
> {
  const rows = await db.getAllAsync<{
    id: string;
    assignment_id: string;
    location_outcome: string;
  }>(
    `select v.id, v.assignment_id, v.location_outcome
       from local_visit v
      where v.server_id is null
        and not exists (
          select 1 from sync_outbox o
           where o.entity_kind = 'visit' and o.entity_local_id = v.id
        )
      order by v.started_at`,
  );
  return rows.map((row) => ({
    id: row.id,
    assignmentId: row.assignment_id,
    locationOutcome: row.location_outcome,
  }));
}

export async function insertVisit(
  db: SQLite.SQLiteDatabase,
  input: {
    id: string;
    assignmentId: string;
    latitude: number | null;
    longitude: number | null;
    accuracyM: number | null;
    locationCapturedAt: string | null;
    /**
     * `pending` while the platform is still being asked — a **local** state that never reaches
     * the wire (`core/visit-location.ts`). Writing the row first is what lets a technician open
     * the ficha without waiting for a satellite.
     */
    locationOutcome: string;
    locationMocked?: boolean | null;
  },
): Promise<void> {
  await db.runAsync(
    `insert into local_visit
       (id, assignment_id, server_id, status, started_at, latitude, longitude, accuracy_m,
        location_captured_at, location_mocked, location_outcome)
     values (?, ?, null, 'IN_PROGRESS', ?, ?, ?, ?, ?, ?, ?)`,
    input.id,
    input.assignmentId,
    nowIso(),
    input.latitude,
    input.longitude,
    input.accuracyM,
    input.locationCapturedAt,
    input.locationMocked === null || input.locationMocked === undefined
      ? null
      : input.locationMocked
        ? 1
        : 0,
    input.locationOutcome,
  );
}

export async function upsertSurvey(
  db: SQLite.SQLiteDatabase,
  input: {
    id: string;
    assignmentId: string;
    visitId: string | null;
    surveyVersionId: string;
    state: LocalSurveyState;
  },
): Promise<void> {
  await db.runAsync(
    `insert into local_survey
       (id, assignment_id, visit_id, server_id, survey_version_id, state, device_revision,
        updated_at)
     values (?, ?, ?, null, ?, ?, 0, ?)
     on conflict(id) do update set
       visit_id = excluded.visit_id, state = excluded.state, updated_at = excluded.updated_at`,
    input.id,
    input.assignmentId,
    input.visitId,
    input.surveyVersionId,
    input.state,
    nowIso(),
  );
}

/**
 * Write one answer, **and the characters the technician typed for it**.
 *
 * ## The audited defect
 *
 * `editText` did not exist. `screens/survey.tsx` kept what was typed in React state and this
 * function persisted the *interpreted* answer, so a reopen read back the reading and not the
 * writing: `"1,23.5"` and `"-"` — neither of which `parseWrittenNumber` can read — came back
 * **blank**, and `"15,"` came back `"15"`. The first two lose the correction the person was about
 * to make; the third quietly changes what they wrote into something else.
 *
 * `null` when the control produced the answer directly — a switch, an option, a calendar — and a
 * string when a person typed it. Stored even when the text cannot be read as a number, because
 * that is the case it exists for, and an incomplete draft is never refused over it.
 */
export async function saveAnswer(
  db: SQLite.SQLiteDatabase,
  surveyId: string,
  questionCode: string,
  answer: WireAnswer,
  editText: string | null = null,
): Promise<void> {
  await enCola(`survey:${surveyId}`, () =>
    escribirRespuesta(db, surveyId, questionCode, answer, editText),
  );
}

async function escribirRespuesta(
  db: SQLite.SQLiteDatabase,
  surveyId: string,
  questionCode: string,
  answer: WireAnswer,
  editText: string | null,
): Promise<void> {
  await db.runAsync(
    `insert into local_answer (survey_id, question_code, answer_json, edit_text, updated_at)
     values (?, ?, ?, ?, ?)
     on conflict(survey_id, question_code) do update set
       answer_json = excluded.answer_json, edit_text = excluded.edit_text,
       updated_at = excluded.updated_at`,
    surveyId,
    questionCode,
    JSON.stringify(answer),
    editText,
    nowIso(),
  );
  // The counter the draft guard reads. One extra UPDATE on a primary key per keystroke, in
  // exchange for a question about change that a clock cannot answer wrongly.
  await db.runAsync(
    "update local_survey set edit_seq = edit_seq + 1, updated_at = ? where id = ?",
    nowIso(),
    surveyId,
  );
}

export async function readAnswers(
  db: SQLite.SQLiteDatabase,
  surveyId: string,
): Promise<Record<string, WireAnswer>> {
  return (await readAnswerEntries(db, surveyId)).answers;
}

export interface StoredAnswers {
  readonly answers: Record<string, WireAnswer>;
  /** Restored **exactly**, trailing separator and lone minus sign included. */
  readonly editTexts: Record<string, string>;
}

/**
 * The answers and what was typed for them, which is what a reopen has to restore.
 *
 * A second reader rather than a changed `readAnswers`, so every existing caller keeps the shape it
 * was written against and only the screen that needs the characters asks for them.
 */
export async function readAnswerEntries(
  db: SQLite.SQLiteDatabase,
  surveyId: string,
): Promise<StoredAnswers> {
  const rows = await db.getAllAsync<{
    question_code: string;
    answer_json: string;
    edit_text: string | null;
  }>(
    "select question_code, answer_json, edit_text from local_answer where survey_id = ?",
    surveyId,
  );
  const answers: Record<string, WireAnswer> = {};
  const editTexts: Record<string, string> = {};
  for (const row of rows) {
    answers[row.question_code] = JSON.parse(row.answer_json) as WireAnswer;
    if (row.edit_text !== null) editTexts[row.question_code] = row.edit_text;
  }
  return { answers, editTexts };
}

/**
 * Is there anything for *Guardar borrador* to deliver for this survey?
 *
 * The same rule, and the same recorded defect, as `looseDraftNeedsQueueing` in `loose-repo.ts`:
 * `saveDraft` enqueued a command on every press with no guard, so pressing it four times produced
 * four identical deliveries — and a count that goes up when somebody is being careful. A press
 * delivers unless a draft is already waiting **and** nothing has been edited since it was queued.
 */
export async function surveyDraftNeedsQueueing(
  db: SQLite.SQLiteDatabase,
  surveyId: string,
): Promise<boolean> {
  const waiting = await db.getFirstAsync<{ n: number }>(
    `select count(*) as n from sync_outbox
      where state = 'PENDING' and entity_kind = 'survey' and entity_local_id = ?
        and command_type = 'survey.upsert_draft'`,
    surveyId,
  );
  if ((waiting?.n ?? 0) === 0) return true;

  const row = await db.getFirstAsync<{ edit_seq: number; draft_queued_seq: number }>(
    "select edit_seq, draft_queued_seq from local_survey where id = ?",
    surveyId,
  );
  // Strictly greater means an answer was written after the draft was queued — exactly, with no
  // clock. A row the query could not find is sent, which is the safe direction.
  return row === null ? true : row.edit_seq > row.draft_queued_seq;
}

export async function markSurveyDraftQueued(
  db: SQLite.SQLiteDatabase,
  surveyId: string,
): Promise<void> {
  await db.runAsync(
    "update local_survey set draft_queued_seq = edit_seq, updated_at = ? where id = ?",
    nowIso(),
    surveyId,
  );
}

export async function setSurveyState(
  db: SQLite.SQLiteDatabase,
  surveyId: string,
  state: LocalSurveyState,
  extra: { conflictReason?: string | null; syncedAt?: string | null } = {},
): Promise<void> {
  await db.runAsync(
    `update local_survey
        set state = ?,
            conflict_reason = coalesce(?, conflict_reason),
            synced_at = coalesce(?, synced_at),
            updated_at = ?
      where id = ?`,
    state,
    extra.conflictReason ?? null,
    extra.syncedAt ?? null,
    nowIso(),
    surveyId,
  );
}

export async function bumpDeviceRevision(
  db: SQLite.SQLiteDatabase,
  surveyId: string,
): Promise<number> {
  await db.runAsync(
    "update local_survey set device_revision = device_revision + 1, updated_at = ? where id = ?",
    nowIso(),
    surveyId,
  );
  const row = await db.getFirstAsync<{ device_revision: number }>(
    "select device_revision from local_survey where id = ?",
    surveyId,
  );
  return row?.device_revision ?? 0;
}

/* ------------------------------------------------------------------ the outbox */

export interface OutboxRow {
  readonly seq: number;
  readonly commandId: string;
  readonly commandType: string;
  readonly entityKind: string;
  readonly entityLocalId: string;
  readonly command: SyncCommand;
  readonly attempts: number;
  readonly state: string;
  readonly lastError: string | null;
  /** The base this command was minted against. Null on a row queued before migration 13. */
  readonly scopeToken: string | null;
}

/**
 * One more `entityKind`, and no second queue.
 *
 * A delivery command shares the outbox with visits, surveys and photographs because it shares
 * everything that matters about them: it is minted once, retried by the same rules, settled by
 * the same answers, and must not overtake anything. A parallel queue would be a second set of
 * those rules to keep in step.
 *
 * `command` is typed loosely here because v4's delivery command is not a member of v3's
 * `.strict()` union — deliberately, so an older device cannot misparse it. Both are validated
 * at the wire by their own schema.
 */
export async function enqueue(
  db: SQLite.SQLiteDatabase,
  input: {
    command: SyncCommand | { commandId: string; type: string };
    /**
     * `loose` and `loose-media` are two more members, and no second queue.
     *
     * A loose capture's commands share the outbox for the reason a delivery does: minted once,
     * retried by the same rules, settled by the same answers, and they must not overtake anything.
     * The kinds are **separate** from `survey` and `media` because the settlement path is
     * different — `applyResult` writes visit and instance ids onto rows a loose capture does not
     * have — and because `assignmentsHoldingMedia` must not see a loose photograph.
     */
    entityKind:
      | "visit"
      | "survey"
      | "media"
      | "delivery"
      | "loose"
      | "loose-media"
      /*
       * A placeholder the cartography does not have, and the placement of an interview on one
       * (local migration 14). Two more members, and still no second queue: minted once, retried by
       * the same rules, settled by the same answers, and they must not overtake anything.
       *
       * `temporary` is separate from `loose` because the settlement is different — a declaration
       * is about a placeholder and `settleLooseCommand` writes to a capture — and separate from
       * `survey` because none of the parcel statements may ever reach these rows.
       */
      | "temporary"
      | "temporary-link";
    entityLocalId: string;
  },
): Promise<void> {
  /*
   * The command carries the **base** it was minted against (local migration 13).
   *
   * Stamped at the moment of intent and never recomputed, exactly as `commandId` is: the question
   * this column answers is *which server's rows did the person mean?*, and a value refreshed at
   * send time would answer *which server are we talking to now?* — which is the question that
   * replays a dead queue against a re-created database.
   */
  await db.runAsync(
    `insert into sync_outbox
       (command_id, command_type, entity_kind, entity_local_id, command_json, created_at,
        scope_token)
     values (?, ?, ?, ?, ?, ?, ?)`,
    input.command.commandId,
    input.command.type,
    input.entityKind,
    input.entityLocalId,
    JSON.stringify(input.command),
    nowIso(),
    await currentScopeToken(db),
  );
}

/**
 * Pending commands, oldest first. Order is the protocol: a submit must not overtake its visit.
 *
 * **`PENDING` only.** `FAILED` was in this list, which quietly contradicted the policy file's own
 * first paragraph — *"an outbox that retries everything forever is not resilient, it is stuck"* —
 * because `FAILED` is set exactly once: when the **server rejected the command**. A rejection
 * re-sent every sync is a queue that never empties and a count that never reaches zero.
 *
 * Nothing legitimate is lost by excluding it. A command that never reached the server goes
 * through `recordAttempt`, which puts it back to `PENDING`; only a decision the server actually
 * made lands in `FAILED`, and a decision does not change by being asked again. The row stays, so
 * the sync centre can show it and a person can look.
 */
export async function pendingCommands(
  db: SQLite.SQLiteDatabase,
  limit: number,
): Promise<ReadonlyArray<OutboxRow>> {
  const rows = await db.getAllAsync<{
    seq: number;
    command_id: string;
    command_type: string;
    entity_kind: string;
    entity_local_id: string;
    command_json: string;
    attempts: number;
    state: string;
    last_error: string | null;
    scope_token: string | null;
  }>(
    `select seq, command_id, command_type, entity_kind, entity_local_id, command_json, attempts,
            state, last_error, scope_token
       from sync_outbox
      where state = 'PENDING'
      order by seq
      limit ?`,
    limit,
  );
  return rows.map((row) => ({
    seq: row.seq,
    commandId: row.command_id,
    commandType: row.command_type,
    entityKind: row.entity_kind,
    entityLocalId: row.entity_local_id,
    command: JSON.parse(row.command_json) as SyncCommand,
    attempts: row.attempts,
    state: row.state,
    lastError: row.last_error,
    scopeToken: row.scope_token,
  }));
}

export async function countPending(db: SQLite.SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(
    "select count(*) as n from sync_outbox where state = 'PENDING'",
  );
  return row?.n ?? 0;
}

export async function settleCommand(
  db: SQLite.SQLiteDatabase,
  seq: number,
  state: "DONE" | "FAILED" | "CONFLICT",
  error: string | null,
): Promise<void> {
  if (state === "DONE") {
    await db.runAsync("delete from sync_outbox where seq = ?", seq);
    return;
  }
  await db.runAsync(
    "update sync_outbox set state = ?, last_error = ?, attempts = attempts + 1 where seq = ?",
    state,
    error,
    seq,
  );
}

export async function recordAttempt(
  db: SQLite.SQLiteDatabase,
  seq: number,
  error: string,
): Promise<void> {
  await db.runAsync(
    "update sync_outbox set attempts = attempts + 1, last_error = ?, state = 'PENDING' where seq = ?",
    error,
    seq,
  );
}

/**
 * Store the server ids a command came back with, so later commands can name them.
 *
 * This is what makes a second sync a no-op: once the device knows the server's visit and instance
 * ids, it stops proposing new ones, and the server recognises everything it is sent.
 */
export async function applyResult(
  db: SQLite.SQLiteDatabase,
  row: OutboxRow,
  result: CommandResult,
): Promise<void> {
  if (result.visitId) {
    await db.runAsync(
      "update local_visit set server_id = ? where id = ? or server_id = ?",
      result.visitId,
      row.entityKind === "visit" ? row.entityLocalId : "",
      result.visitId,
    );
    await db.runAsync(
      "update local_assignment set open_visit_id = ? where id = (select assignment_id from local_visit where id = ?)",
      result.visitId,
      row.entityKind === "visit" ? row.entityLocalId : "",
    );
    /*
     * Photographs taken before the visit was acknowledged have been waiting with no server visit
     * to belong to (ADR-032). This is the moment they can be declared, so the id reaches them in
     * the same transaction that reaches the assignment.
     */
    await db.runAsync(
      `update local_media set visit_server_id = ?
        where visit_server_id is null
          and assignment_local_id = (select assignment_id from local_visit where id = ?)`,
      result.visitId,
      row.entityKind === "visit" ? row.entityLocalId : "",
    );
  }
  if (row.entityKind === "survey") {
    const current = await db.getFirstAsync<{ state: string }>(
      "select state from local_survey where id = ?",
      row.entityLocalId,
    );
    if (current) {
      const next = stateForOutcome(current.state as LocalSurveyState, {
        commandType: row.commandType,
        outcome: result.outcome,
        instanceStatus: result.instanceStatus,
      });
      await db.runAsync(
        `update local_survey
            set server_id = coalesce(?, server_id),
                state = ?,
                conflict_reason = coalesce(?, conflict_reason),
                last_message = coalesce(?, last_message),
                synced_at = case when ? = 'SYNCED' then ? else synced_at end,
                updated_at = ?
          where id = ?`,
        result.instanceId,
        next,
        result.conflictReason,
        result.message,
        next,
        nowIso(),
        nowIso(),
        row.entityLocalId,
      );
    }
  }
}

export async function setCursor(db: SQLite.SQLiteDatabase, cursor: string): Promise<void> {
  await db.runAsync(
    `insert into sync_cursor (id, cursor, last_sync_at) values (1, ?, ?)
     on conflict(id) do update set cursor = excluded.cursor, last_sync_at = excluded.last_sync_at`,
    cursor,
    nowIso(),
  );
}

export async function readCursor(
  db: SQLite.SQLiteDatabase,
): Promise<{ cursor: string; lastSyncAt: string } | null> {
  const row = await db.getFirstAsync<{ cursor: string; last_sync_at: string }>(
    "select cursor, last_sync_at from sync_cursor where id = 1",
  );
  return row ? { cursor: row.cursor, lastSyncAt: row.last_sync_at } : null;
}

export async function recordSyncError(
  db: SQLite.SQLiteDatabase,
  scope: string,
  detail: string,
): Promise<void> {
  // Bounded text, never a payload: a sync error must not become a second copy of an answer.
  await db.runAsync(
    "insert into sync_error (at, scope, detail) values (?, ?, ?)",
    nowIso(),
    scope,
    detail.slice(0, 400),
  );
}

/* ---------------------------------------------------------------------------------------------
 * Field media (ADR-032)
 * ------------------------------------------------------------------------------------------ */

interface MediaRow {
  local_id: string;
  assignment_local_id: string;
  visit_server_id: string | null;
  file_uri: string;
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
  location_session: string | null;
  located_at: string | null;
  location_mocked: number | null;
  location_source: string | null;
  state: string;
  stored_object_id: string | null;
  server_media_id: string | null;
  attempts: number;
  last_error: string | null;
  /* El croquis (migración local 16). Null en toda fila escrita antes de ella. */
  survey_instance_id: string | null;
  section: string | null;
  source: string | null;
}

/**
 * Record a photograph the moment it is taken.
 *
 * The row is written **before** anything is attempted, with the file already copied into the
 * application's own directory. That order is the guarantee: a battery that dies between the
 * shutter and the network leaves a row and a file, which the next launch picks up.
 */
export async function insertLocalMedia(
  db: SQLite.SQLiteDatabase,
  input: {
    localId: string;
    assignmentLocalId: string;
    visitServerId: string | null;
    fileUri: string;
    mimeType: string;
    sizeBytes: number;
    kind: string;
    note: string | null;
    /**
     * The digest of the bytes on disk, from the same single read as the size and the format
     * (`core/captured-image.ts`). Recorded since local migration 12 so an acknowledgement can be
     * checked against the file it claims to be about (`core/media-ack.ts`); `null` only for a
     * caller that genuinely has not read the bytes, which this application does not do.
     */
    sha256: string | null;
    /**
     * `pending` when the caller is about to ask the platform where the device is, so the row can
     * be written first; `not_attempted` when it will not ask at all.
     */
    locationOutcome: "pending" | "not_attempted";
    /**
     * Which run of the application is waiting for the position (migration 6).
     *
     * Required for `pending` and meaningless otherwise: it is what tells a synchronisation that
     * somebody is still waiting, so it does not settle the row out from under a live request.
     */
    locationSession: string | null;
    /**
     * El croquis: qué ficha contesta, qué apartado la pide y de dónde salió el archivo
     * (migración local 16).
     *
     * `surveyInstanceId` es el identificador del **servidor** y puede faltar: un borrador que no
     * se ha sincronizado todavía no tiene instancia, así que la fila espera — contada, no callada.
     */
    surveyInstanceId?: string | null;
    section?: string | null;
    source?: string | null;
  },
): Promise<void> {
  await db.runAsync(
    `insert into local_media
       (local_id, assignment_local_id, visit_server_id, file_uri, mime_type, size_bytes, sha256,
        kind, note, captured_at, location_outcome, location_session, state,
        survey_instance_id, section, source)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_UPLOAD', ?, ?, ?)`,
    input.localId,
    input.assignmentLocalId,
    input.visitServerId,
    input.fileUri,
    input.mimeType,
    input.sizeBytes,
    input.sha256,
    input.kind,
    input.note,
    nowIso(),
    input.locationOutcome,
    input.locationOutcome === "pending" ? input.locationSession : null,
    input.surveyInstanceId ?? null,
    input.section ?? null,
    input.source ?? null,
  );
}

/**
 * Write where the photograph was taken, once the platform has answered.
 *
 * Separate from the insert because the file is persisted first: a location request can hang, and
 * a photograph that exists only in the camera's cache while we wait for a satellite is a
 * photograph one task-kill away from being lost (`screens/assignment.tsx`).
 *
 * It only ever moves a row **out of** `pending`, and never overwrites a settled outcome: a late
 * answer to a request we already gave up on is not evidence of where the technician was when the
 * shutter fired.
 */
export async function attachMediaLocation(
  db: SQLite.SQLiteDatabase,
  localId: string,
  result: {
    outcome: "captured" | "denied" | "unavailable" | "timed_out";
    latitude: number | null;
    longitude: number | null;
    accuracyM: number | null;
    locatedAt: string | null;
    mocked: boolean | null;
    source: string | null;
  },
): Promise<void> {
  await db.runAsync(
    `update local_media
        set latitude = ?, longitude = ?, accuracy_m = ?, location_outcome = ?,
            located_at = ?, location_mocked = ?, location_source = ?,
            location_session = null
      where local_id = ? and location_outcome = 'pending'`,
    result.latitude,
    result.longitude,
    result.accuracyM,
    result.outcome,
    result.locatedAt,
    result.mocked === null ? null : result.mocked ? 1 : 0,
    result.source,
    localId,
  );
}

/**
 * Settle every photograph whose position **nobody is waiting for any more**.
 *
 * The qualifier is the whole function. An earlier version settled every `pending` row, on the
 * reasoning that only a dead process leaves one — and a live request is `pending` too, for as long
 * as the platform takes to answer. A synchronisation that ran in that window flipped the row to
 * `unavailable`, and the fix that arrived a second later updated nothing, because
 * `attachMediaLocation` only moves a row that is still `pending`. The photograph survived; its
 * location was thrown away.
 *
 * So a row is settled only when it carries **another** run's session, or none at all — a row
 * written before migration 6, by a device that has restarted since. A row this process stamped is
 * left alone: its own bounded request will settle it within seconds, whatever the outcome.
 *
 * Returns how many it settled.
 */
export async function settleAbandonedMediaLocations(
  db: SQLite.SQLiteDatabase,
  currentSession: string,
  now: Date = new Date(),
): Promise<number> {
  /*
   * Two ways a wait is over, and the second one was missing.
   *
   * **Another run of the application** was waiting and is gone: its request died with it.
   *
   * **This run** has been waiting longer than any bounded request can take. The capture's own
   * request is twelve seconds plus the permission dialog, so a row still `pending` two minutes
   * later is one whose settlement never ran — a platform call that threw outside the bounded
   * block, or an application killed between the shutter and the answer and relaunched into the
   * same process id space. Without this clause such a row was skipped by **every** synchronisation
   * for the lifetime of the process, because the sweep deliberately spares the run still waiting.
   *
   * Both write `unavailable`, which is what happened: no position was obtained. Neither invents
   * one, and neither touches the photograph.
   */
  const deadline = new Date(now.getTime() - MEDIA_LOCATION_WAIT_LIMIT_MS).toISOString();
  const predicate = `location_outcome = 'pending'
        and (location_session is null or location_session <> ? or captured_at <= ?)`;
  /*
   * Counted before the update rather than read from the driver's row count: the database handle
   * this application is written against types `runAsync` as returning nothing, and a number the
   * synchronisation reports to a technician should not depend on which driver is underneath.
   */
  const waiting = await db.getAllAsync<{ local_id: string }>(
    `select local_id from local_media where ${predicate}`,
    currentSession,
    deadline,
  );
  if (waiting.length === 0) return 0;
  await db.runAsync(
    `update local_media set location_outcome = 'unavailable', location_session = null
      where ${predicate}`,
    currentSession,
    deadline,
  );
  return waiting.length;
}

export interface LocalMediaRecord {
  readonly localId: string;
  readonly assignmentId: string;
  readonly visitId: string | null;
  readonly fileUri: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  /** The digest of the bytes, recorded at capture since local migration 12. */
  readonly sha256: string | null;
  readonly kind: string;
  readonly note: string | null;
  readonly capturedAt: string;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly accuracyM: number | null;
  /** `pending` only between the shutter and the platform's answer; never a delivered state. */
  readonly locationOutcome:
    "pending" | "captured" | "denied" | "unavailable" | "timed_out" | "not_attempted";
  /** When the *position* was obtained. `capturedAt` stays the shutter. */
  readonly locatedAt: string | null;
  /** What the platform reported, not what we concluded. Null when it reported nothing. */
  readonly locationMocked: boolean | null;
  readonly locationSource: string | null;
  /**
   * El croquis del apartado 3.4: qué ficha contesta, qué apartado la pide, de dónde salió.
   *
   * `null` cuando el adjunto no es un croquis, y también en cualquier fila capturada antes de la
   * migración local 16 — que es lo mismo que el servidor lee como *esto no es un croquis*.
   */
  readonly surveyInstanceId: string | null;
  readonly section: string | null;
  readonly source: string | null;
  readonly state: "PENDING_UPLOAD" | "UPLOADING" | "UPLOADED" | "FAILED";
  readonly storedObjectId: string | null;
  readonly serverMediaId: string | null;
  readonly attempts: number;
  readonly lastError: string | null;
}

function toMediaRecord(row: MediaRow): LocalMediaRecord {
  return {
    localId: row.local_id,
    assignmentId: row.assignment_local_id,
    visitId: row.visit_server_id,
    fileUri: row.file_uri,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256 ?? null,
    kind: row.kind,
    note: row.note,
    capturedAt: row.captured_at,
    latitude: row.latitude,
    longitude: row.longitude,
    accuracyM: row.accuracy_m,
    locationOutcome: (row.location_outcome ??
      "not_attempted") as LocalMediaRecord["locationOutcome"],
    locatedAt: row.located_at ?? null,
    locationMocked:
      row.location_mocked === null || row.location_mocked === undefined
        ? null
        : row.location_mocked === 1,
    locationSource: row.location_source ?? null,
    surveyInstanceId: row.survey_instance_id ?? null,
    section: row.section ?? null,
    source: row.source ?? null,
    state: row.state as LocalMediaRecord["state"],
    storedObjectId: row.stored_object_id,
    serverMediaId: row.server_media_id,
    attempts: row.attempts,
    lastError: row.last_error,
  };
}

export async function listMediaForAssignment(
  db: SQLite.SQLiteDatabase,
  assignmentId: string,
): Promise<ReadonlyArray<LocalMediaRecord>> {
  const rows = await db.getAllAsync<MediaRow>(
    `select * from local_media where assignment_local_id = ? order by captured_at`,
    assignmentId,
  );
  return rows.map(toMediaRecord);
}

/** Everything the sweep and the uploader work through: oldest first, acknowledged ones included. */
export async function listAllMedia(
  db: SQLite.SQLiteDatabase,
): Promise<ReadonlyArray<LocalMediaRecord>> {
  const rows = await db.getAllAsync<MediaRow>(`select * from local_media order by captured_at`);
  return rows.map(toMediaRecord);
}

export async function countPendingMedia(db: SQLite.SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(
    `select count(*) as n from local_media where server_media_id is null`,
  );
  return row?.n ?? 0;
}

/**
 * Is a command for this entity already waiting in the queue?
 *
 * `uploadPendingMedia` forms a declaration for every photograph the server has not acknowledged,
 * on every synchronisation. A photograph whose declaration is still `PENDING` therefore gained a
 * second, a third and a fourth identical order — which is what produced *"4 elementos sin
 * sincronizar"* on the emulator for one photograph on 19 November 2026.
 *
 * Nothing was corrupted by it: `localId` is unique, so the extra orders come back
 * `already_declared` and settle. But a count a technician reads must mean something, and a queue
 * that grows by one per press is not a queue.
 *
 * `FAILED` deliberately does **not** count here. That is how predio 102 recovers: the refusal is
 * not retried automatically, and a fresh order formed after the server was corrected is a new
 * attempt rather than a replay of a decision.
 */
export async function pendingCommandExists(
  db: SQLite.SQLiteDatabase,
  entityKind: string,
  entityLocalId: string,
): Promise<boolean> {
  const row = await db.getFirstAsync<{ n: number }>(
    `select count(*) as n from sync_outbox
      where state = 'PENDING' and entity_kind = ? and entity_local_id = ?`,
    entityKind,
    entityLocalId,
  );
  return (row?.n ?? 0) > 0;
}

/**
 * Which assignments this device still holds a photograph of that the server has not acknowledged.
 *
 * The question `withholdClosuresForUndeliveredMedia` asks before a push: a visit must not be
 * closed while its own evidence is still on the phone (`core/outbox-policy.ts`). `server_media_id`
 * is the only column that answers it, because it is written by the acknowledgement and by nothing
 * else — not by the PUT, not by the finalize.
 */
export async function assignmentsHoldingMedia(
  db: SQLite.SQLiteDatabase,
): Promise<ReadonlySet<string>> {
  const rows = await db.getAllAsync<{ assignment_local_id: string }>(
    `select distinct assignment_local_id from local_media where server_media_id is null`,
  );
  return new Set(rows.map((row) => row.assignment_local_id));
}

/**
 * A photograph was delivered; the orders that failed to deliver *it* are no longer pending work.
 *
 * ## Why a `FAILED` row cannot simply be left alone
 *
 * `FAILED` means the server rejected the command, so it is excluded from `pendingCommands` and
 * never retried — correctly. But `summarisePendingWork` counts it, which means the sign-out guard
 * and the project switch keep blocking on a photograph that has since arrived. Predio 102's
 * refusal would have blocked that device for ever, with nothing a technician could do about it.
 *
 * ## What this does and does not do
 *
 * It marks **only** the failed orders for the same photograph — same `entity_kind`, same
 * `entity_local_id` — and only once a later order for that photograph settled. The row stays,
 * with the server's own rejection text still in `last_error`, and the state records that
 * something else resolved it. Every other failed order keeps blocking, which is the point: a
 * queue that stopped counting failures would stop protecting the work that really is undelivered.
 */
export async function supersedeResolvedCommands(
  db: SQLite.SQLiteDatabase,
  input: { entityKind: string; entityLocalId: string; byCommandId: string },
): Promise<number> {
  // Counted before the update rather than read from a driver-specific `changes`, so the number is
  // the same against `expo-sqlite` on the handset and `node:sqlite` in the test harness.
  const rows = await db.getAllAsync<{ command_id: string }>(
    `select command_id from sync_outbox
      where state = 'FAILED' and entity_kind = ? and entity_local_id = ? and command_id <> ?`,
    input.entityKind,
    input.entityLocalId,
    input.byCommandId,
  );
  for (const row of rows) {
    await db.runAsync(
      `update sync_outbox
          set state = 'SUPERSEDED',
              last_error = coalesce(last_error, '') || ' · resuelto por ' || ?
        where command_id = ?`,
      input.byCommandId,
      row.command_id,
    );
  }
  return rows.length;
}

/**
 * The visit id a photograph belongs to, once `visit.start` has been acknowledged.
 *
 * Photographs taken before the acknowledgement wait with `visit_server_id` null; this is what
 * releases them, and it is called from the same place that patches queued commands with the id.
 */
export async function attachVisitToMedia(
  db: SQLite.SQLiteDatabase,
  assignmentId: string,
  visitServerId: string,
): Promise<void> {
  await db.runAsync(
    `update local_media set visit_server_id = ?
      where assignment_local_id = ? and visit_server_id is null`,
    visitServerId,
    assignmentId,
  );
}

export async function setMediaState(
  db: SQLite.SQLiteDatabase,
  localId: string,
  patch: {
    state?: LocalMediaRecord["state"];
    storedObjectId?: string | null;
    serverMediaId?: string | null;
    lastError?: string | null;
    bumpAttempt?: boolean;
  },
): Promise<void> {
  await db.runAsync(
    `update local_media set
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
 * Record a **verified** acknowledgement of a photograph (local migration 12).
 *
 * Separate from `setMediaState` on purpose: that function patches whatever it is handed, and this
 * is the one write that makes a file deletable. The value stored is the **stored object's**
 * server-minted id — the identifier of the bytes the provider verified at finalize, which the
 * declaration named — and never the device's `localId`, which is the conflation `core/media-ack.ts`
 * exists to prevent. `ack_command_id` says which receipt did it, so afterwards the row can answer
 * *why was this file released?* rather than leaving somebody to guess.
 */
export async function acknowledgeLocalMedia(
  db: SQLite.SQLiteDatabase,
  localId: string,
  ack: { readonly objectId: string; readonly commandId: string },
): Promise<void> {
  await db.runAsync(
    `update local_media
        set state = 'UPLOADED', server_media_id = ?, ack_object_id = ?, ack_command_id = ?,
            ack_at = ?, last_error = null
      where local_id = ?`,
    ack.objectId,
    ack.objectId,
    ack.commandId,
    nowIso(),
    localId,
  );
}

/**
 * Forget a photograph whose file the sweep has already removed.
 *
 * Called only after the file is gone and only for a row `mayDeleteLocalFile` released, so the row
 * and the file disappear together rather than leaving one pointing at nothing.
 */
export async function forgetLocalMedia(db: SQLite.SQLiteDatabase, localId: string): Promise<void> {
  await db.runAsync(`delete from local_media where local_id = ?`, localId);
}

/* ---------------------------------------------------------------------------------------------
 * The offline map (local migration 7)
 * ------------------------------------------------------------------------------------------ */

export interface StoredMapPack {
  readonly tenantSlug: string;
  readonly projectSlug: string;
  readonly schemaVersion: number;
  /** The payload exactly as it was validated on the way in. */
  readonly payload: string;
  readonly fetchedAt: string;
}

/**
 * Keep one project's cartography, replacing whatever was there.
 *
 * Replace rather than merge: a map is a snapshot of what the server held at a moment, and half of
 * one download beside half of another would be a drawing of a corridor that never existed. The
 * payload is validated against the contract *before* this is called, so what reaches the table is
 * known to be well formed — a row this build cannot read is a row from a future build, and the
 * reader says so instead of guessing.
 */
export async function saveMapPack(
  db: SQLite.SQLiteDatabase,
  input: {
    tenantSlug: string;
    projectSlug: string;
    schemaVersion: number;
    payload: string;
  },
): Promise<void> {
  await db.runAsync(
    `insert into local_map (project_slug, tenant_slug, schema_version, payload, fetched_at)
     values (?, ?, ?, ?, ?)
     on conflict(project_slug) do update set
       tenant_slug = excluded.tenant_slug,
       schema_version = excluded.schema_version,
       payload = excluded.payload,
       fetched_at = excluded.fetched_at`,
    input.projectSlug,
    input.tenantSlug,
    input.schemaVersion,
    input.payload,
    nowIso(),
  );
}

/** The cartography this device holds for a project, or null when it has never downloaded one. */
export async function readMapPack(
  db: SQLite.SQLiteDatabase,
  projectSlug: string,
): Promise<StoredMapPack | null> {
  const rows = await db.getAllAsync<{
    project_slug: string;
    tenant_slug: string;
    schema_version: number;
    payload: string;
    fetched_at: string;
  }>(`select * from local_map where project_slug = ? limit 1`, projectSlug);
  const row = rows[0];
  if (row === undefined) return null;
  return {
    tenantSlug: row.tenant_slug,
    projectSlug: row.project_slug,
    schemaVersion: row.schema_version,
    payload: row.payload,
    fetchedAt: row.fetched_at,
  };
}
