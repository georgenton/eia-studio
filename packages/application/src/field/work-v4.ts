import { EC_TERRITORY } from "@eia/contracts/territory";
import { withDbContext, type Database, type DbTx } from "@eia/db";
import {
  deriveOfflineWindow,
  formatChainage,
  PROJECT_ROLE_PERMISSIONS,
  PROJECT_ROLES,
  requireCapability,
  requiredCaptureRegime,
  requirePermission,
  type RequestContext,
} from "@eia/domain";
import {
  FIELD_PACK_SCHEMA_VERSION_V4,
  FIELD_SYNC_PROTOCOL_VERSION_V4,
  workPackSchema,
  workPullResponseSchema,
  type FieldProjectWithWork,
  type FieldWorkScopeResponse,
  type PackInvitation,
  type PackLooseSurvey,
  type PackSurveyWork,
  type WorkPack,
  type WorkPackResponse,
  type WorkPullResponse,
  type PackCaptureRegime,
} from "@eia/field-sync-contract";
import { sql } from "drizzle-orm";

import { listUserTenants } from "../tenancy/request-context";
import { withFieldContext } from "./context";
import { readProjectDataGeneration } from "./data-generation";
import { readEffectivePersonalCaptureAuthorization } from "./personal-capture-authorization";
import { buildSurveyWorks, packQuestions } from "./field-pack";
import { loadSurveyQuestions } from "./read-models";
import { pullWorkSurveyChanges } from "./sync";
import { UNDECLARED_DELIVERY_ORDINAL, operationalInstrument } from "./instrument-order";

/**
 * Protocol v4: a technician's work is surveys **and** invitations, in any number of projects.
 *
 * ## Why this file exists beside the v3 one
 *
 * v3's `/scope`, `/pack`, `/pull` and `/sync` are untouched, because a signed build speaking
 * them must keep working (block 3 §G). Everything here is reached through `/api/field/v4/*` and
 * composes the v3 builders rather than reimplementing them: `buildFieldPack` already knows how
 * to read a campaign, its questionnaire and a technician's assignments, and a second copy of
 * that query is a second place for the pack to go wrong.
 *
 * ## The one thing v3 could not express
 *
 * A project whose survey campaign closed last month, with five invitations still to deliver, is
 * a project a technician must be able to work in. v3's pack requires a campaign, so it answered
 * `no_active_campaign` and the device had nothing to do. Here `surveyWork` is nullable, and the
 * pack is valid with it absent.
 */

/* ---------------------------------------------------------------------------------------------
 * Discovery
 * ------------------------------------------------------------------------------------------ */

/**
 * In which projects does this person have work?
 *
 * Eligibility is **work**, never membership: an own survey assignment that is `PENDING` or
 * `IN_PROGRESS` in an `ACTIVE` campaign, or an own `PENDING` invitation. Somebody added to six
 * projects and given work in one appears in one.
 *
 * The answer is a list even when it has one entry. v3 had to collapse "several" into a terminal
 * state because the application held one pack by database constraint; v4 hands the technician
 * the choice instead, because which study their morning belongs to is theirs to make.
 *
 * No privileged read: `listUserTenants` runs with `app.user_id` set and `app.tenant_id` unset,
 * each tenant is then adopted in turn, and the row-level policies return exactly this person's
 * own rows — the same ordering `resolveFieldScope` uses.
 */
/**
 * The project roles that may capture at all, **derived** from the permission catalogue.
 *
 * Not a list written here. `resolveFieldWorkScope` takes a user and no `RequestContext`, so it
 * cannot ask the resolver whether this person holds `field.capture` on each project it is about to
 * consider — and a hand-written role list in SQL would be a second copy of the catalogue, found
 * wrong on a phone the day somebody edits the first one (CLAUDE.md rule 5). So the catalogue is
 * read here and the answer travels into the query as a parameter.
 */
const ROLES_THAT_MAY_CAPTURE: readonly string[] = PROJECT_ROLES.filter((role) =>
  PROJECT_ROLE_PERMISSIONS[role].has("field.capture"),
);

export async function resolveFieldWorkScope(
  db: Database,
  userId: string,
): Promise<FieldWorkScopeResponse> {
  const tenants = await listUserTenants(db, userId);
  const projects: FieldProjectWithWork[] = [];

  for (const tenant of tenants) {
    const rows = await withDbContext(
      db,
      { userId, tenantId: tenant.id, projectId: null },
      async (tx) => {
        const found = await tx.execute<{
          project_slug: string;
          project_name: string;
          has_survey: boolean;
          has_socialization: boolean;
          has_loose: boolean;
        }>(sql`
          with survey_work as (
            select distinct a.project_id
              from app.field_assignment a
              join app.survey_campaign c
                on c.tenant_id = a.tenant_id and c.id = a.campaign_id
             where a.assignee_user_id = ${userId}
               and a.status in ('PENDING', 'IN_PROGRESS')
               and c.status = 'ACTIVE'
          ),
          socialization_work as (
            select distinct i.project_id
              from app.socialization_invitation i
              join app.socialization_event e
                on e.tenant_id = i.tenant_id and e.id = i.event_id
             where i.assignee_user_id = ${userId}
               and i.status = 'PENDING'
               and e.status in ('DRAFT', 'SCHEDULED')
          ),
          /*
           * A jornada needs no assignment, no invitation and no campaign — that is the whole point
           * of it (ADR-028, migration 0066). The condition is narrower than *being a member*,
           * which was the explicit worry: the roles are those the catalogue says may capture,
           * and the project must actually have a published questionnaire to answer. A specialist
           * added to six projects acquires none of them, because no role of theirs may capture.
           */
          loose_work as (
            select distinct m.project_id
              from app.project_membership m
              join app.tenant_membership tm
                on tm.tenant_id = m.tenant_id and tm.id = m.tenant_membership_id
             where tm.user_id = ${userId}
               and tm.status = 'active'
               and m.status = 'active'
               and m.role::text = any(${sql.raw(`array['${ROLES_THAT_MAY_CAPTURE.join("','")}']`)})
               and exists (
                 select 1
                   from app.survey_version v
                  where v.tenant_id = m.tenant_id
                    and v.project_id = m.project_id
                    and v.status = 'PUBLISHED'
               )
          )
          select p.slug as project_slug,
                 p.name as project_name,
                 (sw.project_id is not null) as has_survey,
                 (zw.project_id is not null) as has_socialization,
                 (lw.project_id is not null) as has_loose
            from app.project p
            left join survey_work sw on sw.project_id = p.id
            left join socialization_work zw on zw.project_id = p.id
            left join loose_work lw on lw.project_id = p.id
           where sw.project_id is not null
              or zw.project_id is not null
              or lw.project_id is not null
           order by p.slug
        `);
        return found.rows;
      },
    );

    for (const row of rows) {
      const work: Array<"survey" | "socialization"> = [];
      if (row.has_survey === true) work.push("survey");
      if (row.has_socialization === true) work.push("socialization");
      /*
       * A project offered *only* because a jornada is possible still has to appear, and `work` is
       * what the device reads to decide there is something to do. It is reported as survey work
       * because that is what a loose interview is — a questionnaire — and inventing a third
       * literal would stop an installed build parsing the scope response at all.
       */
      if (row.has_loose === true && !work.includes("survey")) work.push("survey");
      if (work.length === 0) continue;
      projects.push({
        tenantSlug: tenant.slug,
        projectSlug: row.project_slug,
        projectName: row.project_name,
        work,
      });
    }
  }

  return { protocolVersion: FIELD_SYNC_PROTOCOL_VERSION_V4, projects };
}

/* ---------------------------------------------------------------------------------------------
 * The pack
 * ------------------------------------------------------------------------------------------ */

export interface WorkPackOptions {
  readonly sessionExpiresAt: Date;
  readonly technician: { readonly email: string; readonly name: string | null };
  readonly now?: Date;
  /**
   * What this client says it understands (ADR-042).
   *
   * Absent means an application built before the controls existed, and it receives exactly the
   * pack it parsed yesterday: no question carries `constraints`, `appliesWhen` or `catalog`, and
   * the pack carries no `catalogues`. Its schema is `.strict()`, so anything else would stop it
   * downloading work — which is the opposite of what a correction is for.
   */
  readonly supports?:
    | {
        readonly controls?: boolean | undefined;
        /** Exclusive choices and locked inactive questions (ADR-042). */
        readonly questionRules?: boolean | undefined;
        readonly pairRules?: boolean | undefined;
        /**
         * This client can read `surveyWorks` — every current instrument rather than one.
         *
         * Absent means an application built before migration 0065, which reads `surveyWork` and
         * nothing else. It keeps working, on the instrument it already had.
         */
        readonly multiInstrument?: boolean | undefined;
        /**
         * This client can read `looseWork` — a questionnaire with no assignment behind it.
         *
         * Absent means a build from before migration 0066. It receives no such key, which is the
         * requirement: it parses this object strictly and one unknown key would stop it
         * downloading anything at all.
         */
        readonly looseCapture?: boolean | undefined;
        /**
         * This client can read `dataGeneration` — which base these rows came from (TD-166).
         *
         * Absent means a build that compares identifiers only, and it receives no such key, for
         * the reason every flag here exists: the pack's objects are `.strict()`.
         */
        readonly dataGeneration?: boolean | undefined;
        /**
         * This client can read `captureRegime` — what this project's captures are (TD-189).
         *
         * Absent means a build that declares `DEMO_SIMULATION` for every loose capture and every
         * temporary parcel, because that is all it has ever been able to declare. It receives no
         * such key, and in an authorized project the server refuses its declaration by name rather
         * than filing a household's answers as a simulation (ADR-057 §5).
         */
        readonly captureRegime?: boolean | undefined;
        /** ADR-064: this client can read the owner the cartography names for a parcel. */
        readonly ownerReference?: boolean | undefined;
      }
    | undefined;
}

/**
 * What this project's captures are, as of `now`, read under the caller's own RLS context (TD-189).
 *
 * Neither the pack nor the pull writes anything, so this is a read of the authorization in force
 * at the moment of the download — and the device is told `validUntil` precisely because that
 * answer can lapse while the phone is out of signal. It is not permission to capture past it: the
 * writing path re-reads the authorization inside its own transaction and refuses a declaration
 * that disagrees (ADR-057 §5).
 */
async function readPackedCaptureRegime(
  db: Database,
  ctx: RequestContext,
  projectId: string,
  now: Date,
): Promise<PackCaptureRegime> {
  return withFieldContext(db, ctx, async (tx) => {
    const authorization = await readEffectivePersonalCaptureAuthorization(
      tx,
      ctx.tenantId,
      projectId,
      now,
    );
    return {
      required: requiredCaptureRegime(authorization, now),
      validUntil: authorization?.expiresAt ?? null,
    };
  });
}

export async function buildWorkPack(
  db: Database,
  ctx: RequestContext,
  options: WorkPackOptions,
): Promise<WorkPackResponse> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.read_own");
  requirePermission(ctx, "field.capture");
  if (ctx.projectId === null) throw new Error("buildWorkPack requires a project context");
  const now = options.now ?? new Date();
  /*
   * The survey half comes from v3's own builder, so there is exactly one implementation of "what
   * does a technician need to run a questionnaire offline?". Its `no_work` outcomes are not
   * failures here: they mean *this project has no survey work*, which v4 can represent.
   */
  const {
    project: surveyProject,
    works,
    earliestActivated,
  } = await buildSurveyWorks(db, ctx, options);
  const wantsControls = options.supports?.controls === true;
  const wantsLoose = options.supports?.looseCapture === true;
  /*
   * `surveyWork` is the first instrument and `surveyWorks` is all of them, for the compatibility
   * reason the contract states: an installed APK parses this object strictly, reads the singular
   * field, and must keep reading the same sheet it read yesterday.
   */
  /* One instrument for a client that holds one: still the earliest activated, never the first of
     the delivery — see `buildSurveyWorks`. */
  const surveyWork: PackSurveyWork | null = earliestActivated;
  const surveyWorks = options.supports?.multiInstrument === true ? works : null;

  const invitations = await readInvitations(db, ctx, ctx.projectId);
  const looseSurveys = wantsLoose
    ? await readLooseSurveys(
        db,
        ctx,
        ctx.projectId,
        options.supports?.questionRules === true,
        options.supports?.pairRules === true,
      )
    : [];

  if (surveyWork === null && invitations.length === 0 && looseSurveys.length === 0) {
    return {
      kind: "no_work",
      reason: "no_work_assigned",
      message:
        "No tienes predios asignados ni invitaciones por entregar en este proyecto. Habla con " +
        "la coordinación si crees que deberías tenerlos.",
    };
  }

  const project = surveyProject;
  const window = deriveOfflineWindow({ now, sessionExpiresAt: options.sessionExpiresAt });

  const pack: WorkPack = {
    schemaVersion: FIELD_PACK_SCHEMA_VERSION_V4,
    protocolVersion: FIELD_SYNC_PROTOCOL_VERSION_V4,
    technician: {
      userId: ctx.userId,
      email: options.technician.email,
      name: options.technician.name,
    },
    project,
    surveyWork,
    ...(surveyWorks === null ? {} : { surveyWorks: [...surveyWorks] }),
    socializationWork: { invitations: [...invitations] },
    /*
     * The catalogues a question of this campaign actually draws on, and nothing else. A pack that
     * carried the country's territorial division to a questionnaire with no territorial question
     * would be 130 KB a technician downloads on a mobile connection for no reason.
     */
    catalogues:
      wantsControls &&
      ((surveyWorks ?? (surveyWork === null ? [] : [surveyWork])).some(usesTerritory) ||
        looseSurveys.some((loose) => usesTerritoryQuestions(loose.surveyVersion.questions)))
        ? { territory: packedTerritory() }
        : null,
    ...(wantsLoose ? { looseWork: { surveys: looseSurveys } } : {}),
    /*
     * Which base these rows came from, sent only to a client that can read it (TD-166).
     *
     * It is **not** inside `project`: that object is `.strict()` and an installed build parses it,
     * so a key there would stop that build downloading work at all.
     */
    ...(options.supports?.dataGeneration === true
      ? { dataGeneration: await readProjectDataGeneration(db, ctx) }
      : {}),
    /*
     * What this project's captures are, sent only to a client that can read it (TD-189).
     *
     * Read here rather than computed on the device: the authorization is a row somebody recorded
     * under ADR-057, and a phone that inferred the answer from anything else would be guessing
     * about whether a household's interview is real. `validUntil` lets it warn before it declares
     * something the server will refuse; it is not permission to capture past that moment, because
     * the server re-reads the authorization inside the writing transaction.
     */
    ...(options.supports?.captureRegime === true
      ? { captureRegime: await readPackedCaptureRegime(db, ctx, ctx.projectId, now) }
      : {}),
    validity: {
      issuedAt: window.issuedAt.toISOString(),
      expiresAt: window.expiresAt.toISOString(),
      basis: window.basis,
    },
    cursor: encodeWorkCursor(now),
  };

  // Parsed on the way out, for the reason v3's builder gives: a pack that does not satisfy its
  // own contract is a bug we would otherwise discover on a phone in a valley.
  return { kind: "pack", pack: workPackSchema.parse(pack) };
}

/** Does any question of this campaign draw its answer from the territorial catalogue? */
function usesTerritory(surveyWork: PackSurveyWork): boolean {
  return usesTerritoryQuestions(surveyWork.campaign.surveyVersion.questions);
}

/** Does any of these questions draw its answer from the territorial catalogue? */
function usesTerritoryQuestions(
  questions: ReadonlyArray<{ readonly catalog?: { readonly kind: string } | null | undefined }>,
): boolean {
  return questions.some(
    (question) => (question.catalog ?? null) !== null && question.catalog?.kind !== "country",
  );
}

/**
 * Every published questionnaire of this project, with no campaign and no assignment.
 *
 * This is the query that makes a jornada possible: `readActiveSurveyWorks` sources campaigns and
 * skips any with no assignment for the caller, which is correct for parcel work and is exactly why
 * a technician at an assembly convened before the cartography arrived was told `no_work_assigned`
 * and given nothing — not the definitions, not the catalogues, not even the validity window.
 *
 * `RETIRED` is excluded, `DRAFT` is excluded, and the order is the one a person would expect to
 * see on a phone. Nothing here reads an answer, a respondent or a parcel: a definition is the form,
 * not anybody's responses (SECURITY.md §10b).
 *
 * **One version per instrument**, and that is the current one. A questionnaire corrected once has
 * two published versions for ever (ADR-006, ADR-037), and until 17 December 2026 this selector
 * offered both: on the phone *Ficha de levantamiento… · v1* sat directly above *· v2*, and the
 * technician choosing between them was choosing a denominator. Neither label says which is in
 * force, so the choice was a coin toss that the tabulation then has to live with. A loose
 * interview is a new capture with no history to respect, so the newest published version is the
 * only honest answer; the older ones keep every answer already given against them, which is what
 * ADR-006 protects and what this does not touch.
 */
async function readLooseSurveys(
  db: Database,
  ctx: RequestContext,
  projectId: string,
  wantsQuestionRules: boolean,
  wantsPairRules: boolean,
): Promise<PackLooseSurvey[]> {
  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute(sql`
      with current_version as (
        /* One row per instrument, the one published last. */
        select distinct on (t.id)
               t.id as template_id,
               t.delivery_ordinal,
               t.name as template_name,
               v.id as version_id,
               v.version_label
          from app.survey_version v
          join app.survey_template t on t.tenant_id = v.tenant_id and t.id = v.template_id
         where v.tenant_id = ${ctx.tenantId}
           and v.project_id = ${projectId}
           and v.status = 'PUBLISHED'
           and ${operationalInstrument("t")}
         order by t.id, v.published_at desc nulls last, v.version_label desc
      )
      select version_id, version_label, template_name
        from current_version
       order by coalesce(delivery_ordinal, ${UNDECLARED_DELIVERY_ORDINAL}), template_name,
                version_id asc
       limit 20
    `);
    const versions = (rows.rows ?? []) as unknown as ReadonlyArray<{
      version_id: string;
      version_label: string;
      template_name: string;
    }>;

    const surveys: PackLooseSurvey[] = [];
    for (const version of versions) {
      const questions = await loadSurveyQuestions(tx, ctx, version.version_id);
      surveys.push({
        instrumentName: version.template_name,
        surveyVersion: {
          id: version.version_id,
          versionLabel: version.version_label,
          templateName: version.template_name,
          status: "PUBLISHED",
          questions: packQuestions(questions, true, wantsQuestionRules, wantsPairRules),
        },
      });
    }
    return surveys;
  });
}

/** The shipped edition, in the pack's own shape. */
function packedTerritory() {
  return {
    catalogue: "ec-dpa" as const,
    edition: EC_TERRITORY.edition,
    sourceLabel: `${EC_TERRITORY.source.publisher} · ${EC_TERRITORY.source.dataset}`,
    provinces: EC_TERRITORY.provinces.map((entry) => ({
      code: entry.code,
      name: entry.name,
      kind: entry.kind,
    })),
    cantons: EC_TERRITORY.cantons.map((entry) => ({
      code: entry.code,
      name: entry.name,
      kind: entry.kind,
      province: entry.province,
    })),
    parishes: EC_TERRITORY.parishes.map((entry) => ({
      code: entry.code,
      name: entry.name,
      kind: entry.kind,
      canton: entry.canton,
    })),
  };
}

/* ---------------------------------------------------------------------------------------------
 * Pull
 * ------------------------------------------------------------------------------------------ */

/**
 * Reconcile: the current set of each kind, plus what is no longer this technician's.
 *
 * `revokedInvitationIds` is computed by asking for the invitations that exist for this event
 * set and are **not** the caller's — which, under the row-level policy, is simply "the ones the
 * caller can no longer see". The device removes them from its list and keeps any local work
 * against them, marked for review. Nothing here authorises deleting a capture.
 */
export async function pullWorkChanges(
  db: Database,
  ctx: RequestContext,
  input: {
    readonly knownAssignmentIds: ReadonlyArray<string>;
    readonly knownInvitationIds: ReadonlyArray<string>;
    readonly now?: Date;
  },
  options: WorkPackOptions,
): Promise<WorkPullResponse> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.read_own");
  if (ctx.projectId === null) throw new Error("pullWorkChanges requires a project context");
  const now = input.now ?? new Date();

  /*
   * The survey half, from v3's own puller, which answers `null` when there is no active
   * campaign. In v3 that was the end of the road; here it is simply one of the two shapes a
   * project can have, and the invitations below are the other.
   */
  const { changes, revokedAssignmentIds } = await pullWorkSurveyChanges(
    db,
    ctx,
    { knownAssignmentIds: input.knownAssignmentIds },
    { ownerReference: options.supports?.ownerReference === true },
  );
  const pulled = changes[0] ?? null;

  const invitations = await readInvitations(db, ctx, ctx.projectId);
  const current = new Set(invitations.map((i) => i.invitationId));
  const revokedInvitationIds = input.knownInvitationIds.filter((id) => !current.has(id));

  const window = deriveOfflineWindow({ now, sessionExpiresAt: options.sessionExpiresAt });

  return workPullResponseSchema.parse({
    protocolVersion: FIELD_SYNC_PROTOCOL_VERSION_V4,
    surveyChanges: pulled,
    ...(options.supports?.multiInstrument === true ? { surveyChangesList: [...changes] } : {}),
    // The same answer the pack carries, refreshed on every *Sincronizar ahora* (TD-189).
    ...(options.supports?.captureRegime === true
      ? { captureRegime: await readPackedCaptureRegime(db, ctx, ctx.projectId, now) }
      : {}),
    /*
     * Computed over **every** current instrument, which is why it does not come from `pulled`: a
     * device holding three campaigns' assignments must not be told the two this response does not
     * carry are no longer its own (migration 0065).
     */
    revokedAssignmentIds: [...revokedAssignmentIds],
    socializationWork: { invitations: [...invitations] },
    revokedInvitationIds,
    validity: {
      issuedAt: window.issuedAt.toISOString(),
      expiresAt: window.expiresAt.toISOString(),
      basis: window.basis,
    },
    cursor: encodeWorkCursor(now),
  } satisfies WorkPullResponse);
}

/* ---------------------------------------------------------------------------------------------
 * reading invitations
 * ------------------------------------------------------------------------------------------ */

/**
 * The caller's own open invitations, with the event's words beside each.
 *
 * Bounded by the row-level policy as well as by the predicate: a technician holds neither
 * `field.responses.read` nor another person's rows, so this query cannot return somebody else's
 * invitation even if the `where` were wrong.
 *
 * A `CANCELLED` event's invitations are excluded. The device is told they are gone by their
 * absence here and by `revokedInvitationIds` on the next pull — it keeps any local attempt and
 * marks it for review rather than discarding a technician's walk.
 */
async function readInvitations(
  db: Database,
  ctx: RequestContext,
  projectId: string,
): Promise<ReadonlyArray<PackInvitation>> {
  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute<{
      id: string;
      revision: number;
      status: PackInvitation["status"];
      parcel_id: string;
      parcel_code: string;
      sector_label: string | null;
      chainage_m: string | null;
      recipient_label: string | null;
      event_id: string;
      title: string;
      starts_at: string;
      timezone: string;
      location_label: string;
      purpose: string | null;
    }>(sql`
      select i.id, i.revision, i.status::text as status,
             i.parcel_id, p.parcel_code, p.sector_label,
             p.chainage_m,
             i.recipient_label,
             e.id as event_id, e.title, e.starts_at, e.timezone, e.location_label, e.purpose
        from app.socialization_invitation i
        join app.socialization_event e on e.tenant_id = i.tenant_id and e.id = i.event_id
        join app.parcel p on p.tenant_id = i.tenant_id and p.id = i.parcel_id
       where i.tenant_id = ${ctx.tenantId} and i.project_id = ${projectId}
         and i.assignee_user_id = ${ctx.userId}
         and i.status = 'PENDING'
         and e.status in ('DRAFT', 'SCHEDULED')
       order by e.starts_at, p.parcel_code
    `);

    return rows.rows.map((row) => ({
      invitationId: row.id,
      revision: Number(row.revision),
      status: row.status,
      parcelId: row.parcel_id,
      parcelCode: row.parcel_code,
      sectorLabel: row.sector_label,
      // Formatted here, like v3's parcel context: an abscissa is notation, not a number a
      // phone should decide how to write.
      chainageLabel: row.chainage_m === null ? null : formatChainage(Number(row.chainage_m)),
      recipientLabel: row.recipient_label,
      eventId: row.event_id,
      eventTitle: row.title,
      startsAt: new Date(row.starts_at).toISOString(),
      timezone: row.timezone,
      locationLabel: row.location_label,
      purpose: row.purpose,
    }));
  });
}

/** Opaque to the device, and deliberately the same shape v3's cursor has. */
export function encodeWorkCursor(at: Date): string {
  return `v4:${at.toISOString()}`;
}

export type { DbTx };
