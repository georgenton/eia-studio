/**
 * The local database, which is a **capture journal**, not a copy of PostgreSQL.
 *
 * Two rules shaped every table here.
 *
 * **It holds one technician's current work and nothing else.** No project, no other technician, no
 * respondents, no findings, no geometry. A phone is lost, stolen and resold; the blast radius of
 * that event is exactly what this schema chooses to hold.
 *
 * **Server ids and local ids are different columns.** A row has a local `id` from the moment the
 * technician creates it, offline, with no server in sight; it gains a `server_id` when a command
 * is acknowledged. Collapsing the two would mean either inventing server ids on the device or
 * having nothing to key local rows by until the network returns — the first is how a client gets
 * to choose primary keys, the second is how a restart loses a draft.
 */
export interface LocalMigration {
  readonly version: number;
  readonly name: string;
  readonly statements: ReadonlyArray<string>;
}

export const LOCAL_MIGRATIONS: ReadonlyArray<LocalMigration> = [
  {
    version: 1,
    name: "field_capture_journal",
    statements: [
      `create table if not exists mobile_meta (
         key text primary key,
         value text not null
       )`,
      /* The downloaded pack: one row, replaced wholesale. A pack is a snapshot, not a mutation. */
      `create table if not exists field_pack (
         id integer primary key check (id = 1),
         tenant_slug text not null,
         project_slug text not null,
         project_name text not null,
         locality text,
         campaign_id text not null,
         campaign_name text not null,
         survey_version_id text not null,
         survey_version_label text not null,
         technician_user_id text not null,
         technician_email text not null,
         issued_at text not null,
         expires_at text not null,
         validity_basis text not null,
         cursor text not null,
         payload text not null
       )`,
      `create table if not exists local_assignment (
         id text primary key,
         parcel_code text not null,
         sector_label text,
         chainage_label text,
         side text,
         server_status text not null,
         open_visit_id text,
         instance_id text,
         instance_status text,
         revision integer not null,
         /* Set when the server says this assignment is no longer ours. Never deletes local work. */
         revoked_at text,
         conflict_reason text,
         updated_at text not null
       )`,
      `create table if not exists local_question (
         survey_version_id text not null,
         code text not null,
         ordinal integer not null,
         type text not null,
         prompt text not null,
         help_text text,
         required integer not null,
         sensitivity text not null,
         primary key (survey_version_id, code)
       )`,
      `create table if not exists local_option (
         survey_version_id text not null,
         question_code text not null,
         code text not null,
         label text not null,
         ordinal integer not null,
         primary key (survey_version_id, question_code, code)
       )`,
      `create table if not exists local_visit (
         id text primary key,
         assignment_id text not null references local_assignment(id) on delete cascade,
         server_id text,
         status text not null,
         started_at text not null,
         completed_at text,
         latitude real,
         longitude real,
         accuracy_m real,
         location_captured_at text,
         location_outcome text not null
       )`,
      `create table if not exists local_survey (
         id text primary key,
         assignment_id text not null references local_assignment(id) on delete cascade,
         visit_id text references local_visit(id),
         server_id text,
         survey_version_id text not null,
         state text not null,
         device_revision integer not null default 0,
         conflict_reason text,
         submitted_locally_at text,
         synced_at text,
         updated_at text not null
       )`,
      `create table if not exists local_answer (
         survey_id text not null references local_survey(id) on delete cascade,
         question_code text not null,
         /* The wire answer, verbatim. One column, because the domain owns its shape. */
         answer_json text not null,
         updated_at text not null,
         primary key (survey_id, question_code)
       )`,
      /*
       * The outbox. `command_json` is the exact envelope that will be sent, `command_id` inside it
       * generated once and never regenerated — the zero-duplicate invariant rests on that.
       */
      `create table if not exists sync_outbox (
         seq integer primary key autoincrement,
         command_id text not null unique,
         command_type text not null,
         entity_kind text not null,
         entity_local_id text not null,
         command_json text not null,
         created_at text not null,
         attempts integer not null default 0,
         next_attempt_at text,
         last_error text,
         state text not null default 'PENDING'
       )`,
      `create index if not exists sync_outbox_state_idx on sync_outbox (state, seq)`,
      `create table if not exists sync_error (
         id integer primary key autoincrement,
         at text not null,
         scope text not null,
         detail text not null
       )`,
      `create table if not exists sync_cursor (
         id integer primary key check (id = 1),
         cursor text not null,
         last_sync_at text not null
       )`,
    ],
  },
  {
    /*
     * Field media (ADR-032), added as migration 2 rather than by editing migration 1: a device
     * already in the field has run 1, and forward-only is the same rule the server's migrations
     * follow. A handset that has been in a valley for a week upgrades by running this and nothing
     * else.
     */
    version: 2,
    name: "field_media",
    statements: [
      /*
       * A photograph, and the file it is. `file_uri` points at the application's own documents
       * directory — not the camera roll, which the operating system and the technician both manage
       * and which a backup would copy off the device.
       *
       * `local_id` is minted at the shutter and is what the server keys on, so a retry after a
       * reinstalled outbox is still one photograph. `server_media_id` is what releases the file:
       * until it is set, `mayDeleteLocalFile` refuses, and the sweep never touches the row.
       */
      `create table if not exists local_media (
         local_id text primary key,
         assignment_local_id text not null,
         visit_server_id text,
         file_uri text not null,
         mime_type text not null,
         size_bytes integer not null,
         kind text not null,
         note text,
         captured_at text not null,
         latitude real,
         longitude real,
         accuracy_m real,
         state text not null default 'PENDING_UPLOAD',
         stored_object_id text,
         server_media_id text,
         attempts integer not null default 0,
         last_error text
       )`,
      `create index if not exists local_media_assignment_idx
         on local_media (assignment_local_id, captured_at)`,
      `create index if not exists local_media_pending_idx on local_media (state, captured_at)`,
    ],
  },
  {
    version: 3,
    name: "correction_revisits",
    statements: [
      /*
       * Why this assignment exists, when it exists to correct another (ADR-038).
       *
       * Three columns and no answers: a technician needs to know they are re-asking rather than
       * meeting a second household, and the reason a coordinator wrote. The previous response
       * stays on the server — a device that would otherwise never hold another visit's answers
       * does not start holding them because a figure was wrong.
       */
      `alter table local_assignment add column corrects_assignment_id text`,
      `alter table local_assignment add column correction_reason text`,
      `alter table local_assignment add column correction_requested_at text`,
    ],
  },
  {
    /*
     * Protocol v4: a technician's work is surveys **and** invitations (ADR-041).
     *
     * Migration 4, not an edit of 1, and this is the migration where that rule earns its keep: a
     * handset in the field is holding a v3 `field_pack` row, drafts, an outbox and photographs,
     * and an application update must not cost any of it. Nothing here drops a table, rewrites a
     * row or clears the outbox. `field_pack` keeps its contents and keeps working for the survey
     * half; `work_pack` is the v4 snapshot beside it.
     *
     * **The v3 pack is converted, not discarded.** `work_pack` is written from `field_pack` on
     * first open after the upgrade (see `repo.ts`), so a device that cannot reach a network still
     * knows which project it is in and can still run its surveys. A pack that cannot be converted
     * is left alone until the device downloads a v4 one — never deleted for tidiness.
     */
    version: 4,
    name: "socialization_work",
    statements: [
      /*
       * The active project. **One row**, like `field_pack`, because this version holds one
       * project offline at a time: a second downloaded pack is a second set of answers to "which
       * study am I in?", and the honest way to change project is online, with nothing pending.
       */
      `create table if not exists work_pack (
         id integer primary key check (id = 1),
         tenant_slug text not null,
         project_slug text not null,
         project_name text not null,
         locality text,
         technician_user_id text not null,
         technician_email text not null,
         /* Null when the project has no active campaign. That is a shape, not a failure. */
         campaign_id text,
         survey_version_id text,
         issued_at text not null,
         expires_at text not null,
         validity_basis text not null,
         cursor text not null,
         /* How this row came to exist: a v4 download, or a conversion of a v3 pack. */
         origin text not null default 'download',
         payload text not null
       )`,
      /*
       * One invitation. `revision` is what the device read and what it sends back with a
       * delivery; `revoked_at` is set when the server says it is no longer ours, and — like
       * `local_assignment` — it never deletes local work.
       */
      `create table if not exists local_invitation (
         id text primary key,
         revision integer not null,
         server_status text not null,
         parcel_id text not null,
         parcel_code text not null,
         sector_label text,
         chainage_label text,
         recipient_label text,
         event_id text not null,
         event_title text not null,
         starts_at text not null,
         timezone text not null,
         location_label text not null,
         purpose text,
         revoked_at text,
         conflict_reason text,
         updated_at text not null
       )`,
      `create index if not exists local_invitation_event_idx
         on local_invitation (event_id, parcel_code)`,
      /*
       * What a technician reported at a gate. `local_id` is minted when they save and never
       * regenerated, which is what makes a retry one attempt. `invitation_revision` is captured
       * at the same moment, so a reassignment that happens afterwards is a conflict rather than
       * a silent re-attribution.
       *
       * `state` is the device's own vocabulary (`LOCAL_DELIVERY_STATES`), and `REQUIRES_REVIEW`
       * is the one that matters: a refused attempt is **kept**, with its photograph.
       */
      `create table if not exists local_delivery_attempt (
         local_id text primary key,
         invitation_id text not null,
         invitation_revision integer not null,
         outcome text not null,
         occurred_at text not null,
         note text,
         latitude real,
         longitude real,
         accuracy_m real,
         /* The photograph, in the app's own documents directory. Released only on ACK. */
         evidence_file_uri text,
         evidence_mime_type text,
         evidence_size_bytes integer,
         evidence_stored_object_id text,
         state text not null default 'SAVED',
         command_id text,
         server_attempt_id text,
         conflict_reason text,
         attempts integer not null default 0,
         last_error text,
         updated_at text not null
       )`,
      `create index if not exists local_delivery_invitation_idx
         on local_delivery_attempt (invitation_id, occurred_at)`,
      `create index if not exists local_delivery_state_idx
         on local_delivery_attempt (state, occurred_at)`,
    ],
  },
  {
    version: 5,
    name: "photograph_location_metadata",
    statements: [
      /*
       * What is known about *where* a photograph was taken, kept apart from the photograph.
       *
       * Until now a row carried `latitude`, `longitude` and `accuracy_m`, and nothing else — so a
       * photograph with no coordinates was indistinguishable from one whose location had not been
       * asked for, had been refused, or had timed out. Those are four different facts about a
       * study's evidence and a reviewer is entitled to tell them apart.
       *
       * - `location_outcome` is the state machine, and `PENDING` exists because the file is now
       *   persisted *before* the location is sought (the opposite order lost photographs when the
       *   request hung). A row that is still `PENDING` when a synchronisation starts is resolved
       *   to `unavailable`: the device can no longer know where it was.
       * - `located_at` is when the *position* was obtained, which is not when the shutter fired.
       *   `captured_at` keeps meaning the shutter.
       * - `location_mocked` is what the platform reported, not what we concluded. Android marks a
       *   position produced by a mock provider, and an emulator's position is always one. A
       *   simulated point presented as a measurement is the worst thing this column could allow.
       * - `location_source` records which provider answered, where the platform says.
       *
       * No default coordinates, ever: a missing position stays null. There is no centre of the
       * parcel and no last known point standing in for one.
       */
      `alter table local_media add column location_outcome text not null default 'not_attempted'`,
      `alter table local_media add column located_at text`,
      `alter table local_media add column location_mocked integer`,
      `alter table local_media add column location_source text`,
      /*
       * Rows written before this migration did record coordinates when they had them, so their
       * outcome is knowable from the data itself and is backfilled rather than guessed.
       */
      `update local_media set location_outcome = 'captured' where latitude is not null`,
    ],
  },
  {
    version: 6,
    name: "photograph_location_session",
    statements: [
      /*
       * Which run of the application is waiting for this photograph's position.
       *
       * Migration 5 left a race that cost exactly the thing it was added to record. A capture
       * writes its row `pending` and asks the platform for a position; a synchronisation — manual
       * or automatic — settled **every** `pending` row to `unavailable` before reading the list,
       * on the reasoning that only a dead process leaves one. It does not: a live request is
       * `pending` too, for up to twelve seconds. `attachMediaLocation` then updated zero rows,
       * because it only moves a row that is still `pending`, and a perfectly good fix was
       * discarded. The photograph survived; its location did not.
       *
       * So a pending row now names the process that is waiting for it. Settling touches only rows
       * stamped by some *other* run — which is precisely "nobody is waiting for this any more" —
       * and a synchronisation at any moment cannot take a position out from under a capture.
       *
       * Null means a row written before this migration: unowned, and therefore settleable, which
       * is the correct reading for a device that has restarted since.
       */
      `alter table local_media add column location_session text`,
    ],
  },
  {
    version: 7,
    name: "offline_map",
    statements: [
      /*
       * The cartography of one project, as downloaded, so the parcel can be found without signal.
       *
       * One row per project and the payload kept whole. The alternative — unpacking the axis, the
       * posts and the parcels into three tables — buys nothing a phone needs and costs a schema
       * that has to move every time the server's does; the payload is validated against
       * `fieldMapResponseSchema` on the way in, so what is stored is known to be well formed.
       *
       * `fetched_at` is shown on screen. A map is exactly as old as its download, and a technician
       * deciding whether to trust an outline needs that number more than they need a newer one.
       * `schema_version` is what makes an older payload recognisable after an upgrade: a row this
       * build cannot read is replaced on the next download rather than parsed hopefully.
       *
       * Nothing here is private to a household: the payload is the technician's own assignments,
       * the axis and the posts. The database is the same SQLCipher file as everything else.
       */
      `create table if not exists local_map (
         project_slug text primary key,
         tenant_slug text not null,
         schema_version integer not null,
         payload text not null,
         fetched_at text not null
       )`,
    ],
  },
  {
    /*
     * Which sheet an assignment is for (migración 0065).
     *
     * A project can now run one campaign per delivered instrument, so a technician can hold
     * afectaciones and precio comercial for the same parcel on the same morning. Until this
     * migration an assignment row named neither: the screens read the questionnaire from
     * `field_pack`, of which there is one, so a second instrument would have been filled in with
     * the first one's questions. That is the worst available failure — answers stored against a
     * questionnaire nobody asked.
     *
     * Nullable, and backfilled from the single campaign the device already holds, because that is
     * what those rows **are**: every assignment on a device that has not synced since the upgrade
     * belongs to the one campaign its pack carried.
     */
    version: 8,
    name: "assignment_instrument",
    statements: [
      `alter table local_assignment add column campaign_id text`,
      `alter table local_assignment add column survey_version_id text`,
      `alter table local_assignment add column instrument_name text`,
      `update local_assignment
          set campaign_id = (select campaign_id from field_pack where id = 1),
              survey_version_id = (select survey_version_id from field_pack where id = 1)
        where campaign_id is null
          and exists (select 1 from field_pack where id = 1)`,
      `create index if not exists local_assignment_campaign_idx
         on local_assignment (campaign_id)`,
    ],
  },
  {
    /**
     * Why a rejection needs a column of its own.
     *
     * A survey whose submission the server refused goes to `SYNC_ERROR`, and until now the only
     * thing the device kept about it was `conflict_reason`, which is a closed enumeration of the
     * five conflicts the protocol names. A rejection is not one of those: it carries free Spanish
     * text the server wrote for the technician, and with nowhere to put it the screen could say
     * only *no se pudo enviar*. Somebody standing in a parcel with no signal deserves the sentence
     * the server actually sent.
     */
    version: 9,
    name: "survey_last_message",
    statements: [`alter table local_survey add column last_message text`],
  },
  {
    /*
     * The repair for phones that were already told a lie.
     *
     * Before version 9 a draft the server accepted drove the survey to `SYNCED` — a terminal
     * state — so the `survey.submit` that was *rejected* afterwards could not move it. Those
     * handsets are sitting on a sheet that says *sincronizada* over answers the server never
     * stored, and updating the application does not by itself undo what the old code wrote.
     *
     * The contradiction is exact and local: a survey marked delivered while its own submission
     * is sitting in the outbox FAILED or CONFLICT. A submission that failed cannot have
     * delivered anything, so the row is wrong and can be said to be wrong without asking the
     * server. That precision is the whole point — **only** these rows move:
     *
     *   - a survey genuinely delivered has no failed submit and is not touched, which is why
     *     this is not `update local_survey set state = …` over everything marked SYNCED;
     *   - the answers are not read, rewritten or cleared. `SYNC_ERROR` keeps them, keeps the
     *     sheet editable and counts it as pending again, which is what a technician needs;
     *   - the outbox row stays exactly as it is. The rejected receipt and the server's words are
     *     the evidence of what happened and are not this migration's to tidy away;
     *   - `last_message` is filled only where it is empty, so a reason the server gave survives.
     *
     * The next synchronisation settles it properly: the submission is sent again, and if the
     * server refuses it again the technician is told why, on the sheet, with the answers intact.
     */
    version: 10,
    name: "repair_surveys_marked_delivered_by_an_accepted_draft",
    statements: [
      `update local_survey
          set state = 'SYNC_ERROR',
              synced_at = null,
              last_message = coalesce(
                last_message,
                'Esta ficha figuraba como enviada, pero el servidor no llegó a aceptarla. ' ||
                'Tus respuestas están intactas: revísalas y vuelve a enviarla.'
              )
        where state = 'SYNCED'
          and exists (
            select 1 from sync_outbox o
             where o.entity_kind = 'survey'
               and o.entity_local_id = local_survey.id
               and o.command_type = 'survey.submit'
               and o.state in ('FAILED', 'CONFLICT')
          )`,
    ],
  },
  {
    /*
     * An interview that exists before its destination does (migración 0066, ADR del acopio
     * escalonado).
     *
     * ## Why these are new tables and not columns on the old ones
     *
     * A loose capture has no assignment, no campaign, no visit and no parcel — that absence is the
     * whole entity. Hanging it off `local_assignment` would mean either a placeholder row for a
     * parcel that does not exist, or a nullable foreign key that every query in `repo.ts` would
     * have to remember to exclude. The second is the dangerous one: `assignmentsHoldingMedia`,
     * `listMediaForAssignment` and `applyAssignments` are all written for work the server handed
     * out, and a loose capture arriving in any of them is a photograph attached to the wrong visit
     * or a day's work revoked because a pack stopped mentioning something it never mentioned.
     *
     * So: separate tables, and the parcel queries **cannot** see a loose capture because there is
     * nothing in them to see it with. That is ADR-032's own form of this argument, applied again.
     *
     * ## What survives, and what the device must remember by itself
     *
     * `tenant_slug`, `project_slug` and `technician_user_id` are stored on the capture. Every other
     * local entity reads its scope from `work_pack`, which is one row that a project switch
     * replaces and a fresh installation does not have — and a loose capture must still be
     * synchronisable in both cases, because it belongs to no assignment and nothing may delete it.
     * Keeping the scope on the row is what lets `synchronise` push it with no pack at all.
     *
     * ## `edit_text`, on both kinds of answer
     *
     * What the technician actually typed, kept verbatim beside the interpreted answer. Until now
     * `screens/survey.tsx` held it in React state only and `saveAnswer` persisted the *reading*, so
     * `"1,23.5"` and `"-"` came back blank on reopen and `"15,"` came back `"15"` — the correction
     * the person was about to make had nothing left to correct. It is stored, restored exactly, and
     * **never** sent as a final answer: `loose.submit` carries no edit texts, and the ordinary
     * submit is refused until the text reads as a number.
     *
     * `draft_queued_at` is the other half of a defect: pressing *Guardar borrador* enqueued another
     * command every time, with no `pendingCommandExists` guard (contrast `core/media.ts`). A press
     * with nothing edited since the last queued draft now produces no delivery, and this column is
     * what "since" is measured against.
     */
    version: 11,
    name: "loose_capture",
    statements: [
      `create table if not exists local_loose_capture (
         /* The identifier, minted once by the device at the moment of intent, never regenerated. */
         id text primary key,
         /* Derived from that identifier by deriveFolio, stored so a list reads it without a cpu. */
         folio text not null,
         tenant_slug text not null,
         project_slug text not null,
         technician_user_id text not null,
         survey_version_id text not null,
         instrument_name text not null,
         /* Declared, never inferred: there is no campaign to read a regime from (ADR del acopio). */
         declared_regime text not null,
         /* The closed context vocabulary. No name, no document, no telephone, no household point. */
         place_reference text,
         community_label text,
         suggested_road_label text,
         occurred_on text,
         notes text,
         state text not null default 'DRAFT',
         device_revision integer not null default 0,
         /* Set when loose.open has been queued, so opening is announced exactly once. */
         opened_command_id text,
         server_id text,
         conflict_reason text,
         last_message text,
         /* Bumped by every answer written. See the two counters below the loose tables. */
         edit_seq integer not null default 0,
         /* What edit_seq was when a draft was last put on the queue. -1 means never. */
         draft_queued_seq integer not null default -1,
         submitted_locally_at text,
         synced_at text,
         created_at text not null,
         updated_at text not null
       )`,
      `create index if not exists local_loose_capture_state_idx
         on local_loose_capture (state, created_at)`,
      `create table if not exists local_loose_answer (
         capture_id text not null references local_loose_capture(id) on delete cascade,
         question_code text not null,
         answer_json text not null,
         /* What was typed, verbatim. Null when the control produced the answer directly. */
         edit_text text,
         updated_at text not null,
         primary key (capture_id, question_code)
       )`,
      /*
       * A photograph of an interview, attached to the folio and to nothing else.
       *
       * `file_uri` goes null only when the **server acknowledges the row** — never when the PUT
       * returns 200 — which is `mayDeleteLocalFile`'s rule and the reason `server_media_id` is a
       * column of its own rather than something inferred from `state`.
       */
      `create table if not exists local_loose_media (
         local_id text primary key,
         capture_id text not null references local_loose_capture(id) on delete cascade,
         file_uri text,
         mime_type text not null,
         size_bytes integer not null,
         /* Of the bytes on disk, computed on the device: what loose.media.declare names. */
         sha256 text,
         kind text not null,
         note text,
         captured_at text not null,
         latitude real,
         longitude real,
         accuracy_m real,
         location_outcome text not null default 'not_attempted',
         located_at text,
         /*
          * What the platform said about the fix, carried to the server as the protocol's own
          * provenance fields. Every position an emulator reports is mocked; that is a fact to
          * record rather than a conclusion of ours, and null means the platform said nothing —
          * which is not the same as "real".
          */
         location_mocked integer,
         location_source text,
         state text not null default 'PENDING_UPLOAD',
         stored_object_id text,
         server_media_id text,
         attempts integer not null default 0,
         last_error text
       )`,
      `create index if not exists local_loose_media_capture_idx
         on local_loose_media (capture_id, captured_at)`,
      /* The raw edit text for an ordinary assignment's answers, and the draft-queue watermark. */
      `alter table local_answer add column edit_text text`,
      /*
       * Two counters rather than two timestamps, and the reason is a clock.
       *
       * "Has anything been edited since the last queued draft?" was first written as a comparison
       * of `updated_at` against the moment the draft was queued, and autosave plus a quick press
       * of *Guardar* happen inside one millisecond — so a real edit compared equal and the
       * delivery was skipped. A missed edit is the one outcome this application may not produce.
       *
       * `edit_seq` is bumped by every answer written; `draft_queued_seq` records what it was when
       * a draft was put on the queue. Strictly greater means something changed, exactly, with no
       * clock and no resolution to be wrong about.
       */
      `alter table local_survey add column edit_seq integer not null default 0`,
      `alter table local_survey add column draft_queued_seq integer not null default -1`,
    ],
  },
  {
    /*
     * Which **predio** an assignment is for, by the identifier the server already sends.
     *
     * ## The defect this closes
     *
     * `packAssignmentSchema.parcel` has carried `parcelId` since protocol v3, and
     * `packages/application/src/field/field-pack.ts` fills it from `p.id`. The device threw it
     * away: `applyAssignments` wrote `parcel_code`, `sector_label`, `chainage_label` and `side`
     * and nothing else, so `local_assignment` held no stable reference to the thing a technician
     * actually stands in front of. *Mi trabajo* then grouped by the **sheet** — one row per
     * assignment under a heading per instrument — and three sheets for one predio read as three
     * unrelated lines saying *021*.
     *
     * Grouping by anything the device did have would have been worse than not grouping. A
     * `parcel_code` is unique **per project** by design (`docs/ARCHITECTURE.md` §5) and is a
     * business identifier people retype; a label is prose; a list position is not an identity at
     * all. Any of the three merges two predios the day two of them are called *021*, and merging
     * two predios means a technician filling one sheet believing it belongs to the other.
     *
     * ## Nullable, and deliberately not backfilled
     *
     * There is nothing to backfill **from**. A handset that has not synchronised since the upgrade
     * holds rows written by a build that never stored the id, and the id is not derivable from the
     * code, the sector or the abscissa — it is a uuid the server minted. Inventing one, or keying
     * the group off the code "just for those rows", is exactly the merge the paragraph above
     * refuses.
     *
     * So such a row keeps **everything** — its drafts, its answers, its outbox commands, its
     * photographs — appears as a card of its own, and says on screen that this device cannot yet
     * tell which predio it belongs to, with the one action that fixes it: *Actualizar trabajo*.
     * One refresh with signal fills `parcel_id` for every row the server still assigns, because
     * `applyAssignments` upserts by assignment id and never deletes.
     */
    version: 12,
    name: "assignment_parcel_identity",
    statements: [
      `alter table local_assignment add column parcel_id text`,
      `create index if not exists local_assignment_parcel_idx on local_assignment (parcel_id)`,
      /*
       * The digest of the bytes a parcel photograph uploaded, beside the format and the size.
       *
       * `local_loose_media` has had one since migration 11; `local_media` did not, and that
       * asymmetry is what made the acknowledgement rule unenforceable on the parcel side: a
       * release has to be able to say *the object the server acknowledged is the object whose
       * bytes this file is*, and with no digest recorded there was nothing to compare
       * (`core/media-ack.ts`). Null on a row written before this migration — unknown, which is
       * not the same as mismatched, and the other four checks still apply to it.
       */
      `alter table local_media add column sha256 text`,
      /*
       * What a photograph's acknowledgement actually was, on both tables.
       *
       * `server_media_id` was being written with the **local id** on both paths — the audited
       * defect: two different identifiers in one column, so "the server said yes" and "the device
       * minted an id" became indistinguishable, and a bare `superseded` released the only copy of
       * a photograph. These three say which receipt released a file and which stored object it
       * named, so the question is answerable from the row afterwards rather than from a guess.
       */
      `alter table local_media add column ack_command_id text`,
      `alter table local_media add column ack_object_id text`,
      `alter table local_media add column ack_at text`,
      /*
       * Whether the visit's position was reported by a **mock provider**, beside the position.
       *
       * `local_media` has had this since migration 5 and `local_loose_media` since 11; the visit
       * did not, and it is the row that says where the technician was when the ficha was opened.
       * Android marks a position from a mock provider, which is every position an emulator
       * reports, and a simulated point presented as a measurement is the thing this metadata
       * exists to prevent (ADR-032). It is read from the platform and never inferred.
       *
       * It stays local: `wireLocationSchema` has no such field, and adding one would be a parse
       * error on every installed build.
       */
      `alter table local_visit add column location_mocked integer`,
      `alter table local_loose_media add column ack_command_id text`,
      `alter table local_loose_media add column ack_object_id text`,
      `alter table local_loose_media add column ack_at text`,
    ],
  },
  {
    /*
     * **Where in the delivery this sheet comes** — the position the server sent it in.
     *
     * ## Why the order cannot be decided on the phone
     *
     * *Mi trabajo* sorted a predio's sheets **alphabetically by name**, on the stated grounds that
     * the product declares no order for its instruments and a stable order beats an arbitrary one.
     * With the delivered titles that order is wrong in a way a technician notices: *ANÁLISIS DE
     * PRECIO COMERCIAL DE PREDIOS AFECTADOS* sorts before *FICHA DE LEVANTAMIENTO DE INFORMACIÓN
     * PARA ÁREAS AFECTADAS*, so the second form of the delivery is offered first and the first is
     * offered second.
     *
     * The order is a property of the **project's instruments**, not of their spelling, and a list
     * of this road's three template keys inside `apps/field` is precisely what CLAUDE.md rule 3
     * forbids. So the device stores the position the pack arrived in and sorts by it: the server
     * already emits every instrument in one deterministic order (`surveyWorks`), and preserving
     * that order is neither a guess nor a hardcoded list.
     *
     * ## Nullable, and not backfilled
     *
     * There is nothing to backfill from: a row written before this migration arrived with no
     * position, and the pack it came from is not re-read to invent one. Such a row sorts **after**
     * the ones that have a position, by name, exactly as it did yesterday; one refresh with signal
     * fills it, because `applyAssignments` upserts by assignment id and never deletes.
     *
     * It is deliberately *not* read from a field on the wire, because the protocol has none yet:
     * an explicit `position` per instrument is what this product should be sent, and until it is,
     * arrival order is the honest interim rather than a reinvention of the order on the device.
     */
    version: 13,
    name: "assignment_instrument_position_and_work_scope",
    statements: [
      `alter table local_assignment add column instrument_position integer`,
      /*
       * **Which base this phone's rows belong to**, by identifiers that cannot be reused.
       *
       * ## The event this exists for
       *
       * An environment's operational data is about to be zeroed, and afterwards the **same**
       * account, the **same** project slug and the **same** parcel code will exist again over
       * different rows. Everything the device scoped itself by until now is in that list:
       * `work_pack` and `field_pack` store `tenant_slug`, `project_slug` and
       * `technician_email`, and not one uuid. A phone coming back after the zeroing would
       * recognise the project as its own and replay a queue naming assignments that no longer
       * exist — and, worse, a photograph or a draft could be read as belonging to «predio 1»
       * when the predio with code 1 is a different row.
       *
       * So the scope is the identifiers the server mints: the tenant's, the project's and the
       * technician's user id — all three already in the pack (`packProjectSchema`,
       * `workPackSchema.technician`) and all three thrown away by the device until now.
       *
       * ## `generation`, and why it is nullable
       *
       * A zeroing that **re-creates** the project gives it a new `project_id`, and this table
       * sees it. A zeroing that keeps the project row and empties only its operational tables
       * does not, and no identifier the pack carries today would reveal it. The honest device
       * answer is a column the server fills with its own generation of the project's operational
       * data; until the protocol carries one it is null, which is *unknown* and never *the same*.
       * What is needed from the server is written down in the report and in
       * `core/work-scope.ts`.
       */
      `create table if not exists local_work_scope (
         id integer primary key check (id = 1),
         tenant_id text not null,
         project_id text not null,
         technician_user_id text not null,
         /* The server's own generation of this project's operational data, when it sends one. */
         generation text,
         adopted_at text not null
       )`,
      /*
       * The scope a queued command was minted under.
       *
       * Null on a row queued before this migration, which is adopted by the scope in force when
       * the device next learns one — the only honest reading, because such a row was queued
       * against whatever base the phone was pointed at then, and that is the base it is still
       * pointed at until a pack says otherwise.
       */
      `alter table sync_outbox add column scope_token text`,
      /*
       * Undelivered work set aside **before** any historical cache is cleared.
       *
       * It is a private copy on the device and nothing reads it over the network: there is no
       * command that sends it, no endpoint that takes it, and nothing in the sync engine that
       * looks at this table. Its purpose is that a technician whose phone met a new base can
       * still read what they captured — the answers, the folios, the photographs' own paths —
       * rather than being told their day is gone.
       *
       * `detail` is the row's own content as JSON. It holds answers, which are a household's
       * words, so it stays in the encrypted local database and is never logged, never attached
       * to a command and never shown outside the device (SECURITY.md §10e).
       */
      `create table if not exists local_quarantined_work (
         id text primary key,
         scope_token text not null,
         kind text not null,
         /* What a person recognises it by: a parcel code, a folio, a sheet's name. Never a name. */
         reference text,
         detail text not null,
         set_aside_at text not null
       )`,
      `create index if not exists local_quarantined_work_scope_idx
         on local_quarantined_work (scope_token)`,
    ],
  },
  {
    /*
     * **A parcel the delivered cartography does not have**, declared from the roadside (ADR-051).
     *
     * ## Why it is a local table and not a reading of the pack
     *
     * The placeholder is *declared on the device*, with no connectivity, and it has to be readable
     * — folio, place, state — before any server has seen it. A row that existed only in the outbox
     * would be a command nobody can look at: the technician who wrote `TMP-7K4M` on a paper sheet
     * has to be able to find it again on the card, hours before there is signal.
     *
     * ## What it does not hold
     *
     * No `parcel_code` and no column that could become one. No polygon. No name, no identity
     * document, no telephone and no household point: the same closed vocabulary as a loose capture
     * (`place_reference`, `community_label`, `suggested_road_label`, `neighbour_reference`), plus a
     * free note bounded to 500 characters on the wire. The position is the technician's own, kept
     * beside its outcome and its mocked flag, and it suggests where this is — it never decides it.
     *
     * ## The state here is the *device's*, not Cartography's
     *
     * `PENDING_PUSH` → `DECLARED` is what this phone knows: whether the server has answered. What
     * Cartography later decides is derived on the server from append-only decisions and is not
     * mirrored here, because a phone that has been offline for a day would otherwise show a
     * decision that was reversed. A device says what it declared; the workspace says what was
     * decided.
     */
    version: 14,
    name: "temporary_parcels_on_the_device",
    statements: [
      `create table if not exists local_temporary_parcel (
         /* Minted once by this device at the moment of intent, never regenerated. */
         id text primary key,
         /* Derived from that identifier by deriveTemporaryFolio: the same folio the server holds. */
         folio text not null,
         tenant_slug text not null,
         project_slug text not null,
         technician_user_id text not null,
         declared_regime text not null,
         /* The closed context vocabulary. Nothing here can name a person. */
         place_reference text,
         community_label text,
         suggested_road_label text,
         neighbour_reference text,
         declared_on text not null,
         notes text,
         latitude real,
         longitude real,
         accuracy_m real,
         location_outcome text not null default 'not_attempted',
         location_mocked integer,
         state text not null default 'PENDING_PUSH',
         declared_command_id text,
         last_message text,
         synced_at text,
         created_at text not null
       )`,
      `create index if not exists local_temporary_parcel_scope_idx
         on local_temporary_parcel (tenant_slug, project_slug, technician_user_id)`,
      /*
       * Where a loose interview was said to belong, as **this device** said it.
       *
       * One row per placement the phone made, so the card can say *pendiente de envío* against the
       * destination the technician chose rather than against nothing. `server_link_id` arrives in
       * the command's result and is what a later withdrawal names; until it does, the placement is
       * ours and unacknowledged, and the card says exactly that.
       *
       * `withdrawn_at` rather than a delete: the order of events — attach, notice, detach — is the
       * record on the server, and a device that erased its own half would disagree with it.
       */
      `create table if not exists local_loose_link (
         id text primary key,
         capture_id text not null,
         link_kind text not null,
         temporary_parcel_id text,
         parcel_id text,
         road_label text,
         reason text not null,
         state text not null default 'PENDING_PUSH',
         command_id text,
         server_link_id text,
         last_message text,
         withdrawn_at text,
         created_at text not null
       )`,
      `create index if not exists local_loose_link_capture_idx
         on local_loose_link (capture_id, created_at)`,
    ],
  },
  {
    /*
     * **What this project's captures are**, as the server last told this phone (TD-189).
     *
     * ## Why its own table and not a column on `field_pack`
     *
     * Two reasons, and the second is the one that matters. `field_pack.payload` holds the download
     * verbatim and the regime does arrive in it, but the answer is refreshed on *Sincronizar
     * ahora* too, which never rewrites that payload. And `field_pack` is **deleted** when a
     * project has no campaign — which is exactly the project where a loose interview is the only
     * capture there is, and exactly the capture this answer governs. A regime living there would
     * vanish precisely where it is needed.
     *
     * Keyed by tenant and project because a technician works in more than one, and the answer is
     * a property of a study rather than of a phone.
     *
     * ## Why absence means the simulation
     *
     * A device that upgrades holds no row here, and a server that predates the field sends no
     * answer. Reading absence as `DEMO_SIMULATION` keeps such a phone doing exactly what it did
     * yesterday; reading it the other way would have a phone declare real interviews on the
     * strength of a missing row.
     *
     * ## What it is not
     *
     * Not permission. The server re-reads the authorization inside the transaction that writes the
     * capture and refuses a declaration that disagrees with it, so an authorization that lapsed
     * while this phone was in a valley produces a refusal and kept local work, never a silent
     * recategorisation (ADR-057 §5).
     */
    version: 15,
    name: "capture_regime_from_the_pack",
    statements: [
      `create table if not exists local_capture_regime (
         tenant_slug text not null,
         project_slug text not null,
         /* DEMO_SIMULATION or LIVE_OPERATIONAL. The wire's vocabulary, stored verbatim. */
         required text not null,
         /* When the authorization behind it lapses, so the phone can warn before it is refused. */
         valid_until text,
         /* When this phone was last told. Shown as «según la última sincronización». */
         told_at text not null,
         primary key (tenant_slug, project_slug)
       )`,
    ],
  },
  {
    version: 16,
    name: "sketch_attachment",
    statements: [
      /*
       * El croquis del apartado 3.4: un adjunto de la ficha, no una fotografía de la visita.
       *
       * `survey_instance_id` es el identificador **del servidor**, y por eso puede faltar: un
       * borrador que todavía no se ha sincronizado no tiene instancia. La fila espera, igual que
       * una fotografía espera a que empiece la visita, y el motivo se cuenta en vez de callarse.
       *
       * `source` distingue *fotografía tomada* de *imagen elegida* y de *archivo adjuntado*. Sólo
       * la primera puede llevar posición — lo impone la base del servidor, y aquí se respeta
       * guardando `not_attempted` para las otras dos en lugar de preguntar dónde está el teléfono.
       */
      `alter table local_media add column survey_instance_id text`,
      `alter table local_media add column section text`,
      `alter table local_media add column source text`,
    ],
  },
  {
    version: 17,
    name: "owner_reference_beside_the_parcel",
    /*
     * El propietario que nombra la cartografía, junto al predio asignado (ADR-062, ADR-064).
     *
     * **Tres columnas y no una**, porque hay dos ausencias distintas que no pueden confundirse en
     * la pantalla. `owner_reference_known` dice si el servidor mandó la referencia: vale 0 en un
     * paquete que se bajó de un servidor que todavía no la emitía, o de un predio que la
     * cartografía no nombra. `owner_reference_value` es la grafía entregada, y es nula cuando el
     * archivo no dice nada de ese predio. Una sola columna nula haría que *no la pedimos*, *no la
     * mandó* y *no hay propietario* se leyeran igual, y la última es un dato mientras las otras
     * dos son un hueco.
     *
     * `owner_reference_source` viaja con el valor para que la pantalla no pueda describirlo como
     * algo distinto de lo que es: el identificador de otro, no una conclusión del estudio.
     */
    statements: [
      `alter table local_assignment add column owner_reference_known integer not null default 0`,
      `alter table local_assignment add column owner_reference_value text`,
      `alter table local_assignment add column owner_reference_source text`,
      /*
       * Los códigos de pregunta a los que esta referencia puede ofrecerse, tal como los resolvió el
       * servidor contra la definición publicada. JSON y no columnas: es una lista corta cuya
       * longitud depende del cuestionario, y el teléfono no debe deducirla de un enunciado.
       */
      `alter table local_assignment add column owner_reference_questions text`,
    ],
  },
];

export const LOCAL_SCHEMA_VERSION = LOCAL_MIGRATIONS[LOCAL_MIGRATIONS.length - 1]!.version;

/** Statements to run, given the version already on the device. Forward-only, like the server's. */
export function pendingMigrations(currentVersion: number): ReadonlyArray<LocalMigration> {
  return LOCAL_MIGRATIONS.filter((migration) => migration.version > currentVersion);
}
