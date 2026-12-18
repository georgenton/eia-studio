import { appSchema, type Database, type DbTx } from "@eia/db";
import {
  deriveOfflineWindow,
  formatChainage,
  QuestionRulesUpdateRequired,
  requireCapability,
  requirePermission,
  PairRulesUpdateRequired,
  requiresPairRules,
  requiresQuestionRules,
  type AssignmentStatus,
  type InstanceStatus,
  type ParcelSide,
  type RequestContext,
} from "@eia/domain";
import {
  FIELD_PACK_SCHEMA_VERSION,
  FIELD_SYNC_PROTOCOL_VERSION,
  fieldPackSchema,
  type FieldPack,
  type FieldPackResponse,
  type PackAssignment,
  type PackSurveyWork,
} from "@eia/field-sync-contract";
import { and, eq, sql } from "drizzle-orm";

import { withFieldContext } from "./context";
import { loadSurveyQuestions } from "./read-models";
import { UNDECLARED_DELIVERY_ORDINAL } from "./instrument-order";

/**
 * Everything one technician needs to work with no network, and nothing else.
 *
 * ## What "and nothing else" means here
 *
 * The temptation with an offline client is to ship it the project, because then every future
 * screen already has its data. That is how a phone in a truck ends up holding a consultancy's
 * whole social study. This builder reads **the caller's own assignments in the current campaign**,
 * the published questionnaire those assignments name, and the parcel context needed to find a
 * parcel — a code, a chainage, a side. It never reads another technician's work, another
 * project's anything, a response, a coding, a finding, a document or a geometry.
 *
 * ## Why it goes through the ordinary doors
 *
 * `requireCapability`, `requirePermission` and `withFieldContext` — the same three the web app's
 * own screens use. The row-level policies then apply `field.assignments.read_own` on top, so a
 * technician's pack is bounded by the database as well as by this query. Nothing here opens a
 * privileged connection or sets a context the caller did not earn.
 */
export interface FieldPackOptions {
  /** The authenticated session's expiry. The offline window can never outlive it. */
  readonly sessionExpiresAt: Date;
  /**
   * Who the session says is asking. Taken from the identity layer by the caller rather than from
   * `RequestContext`, which carries a user *id* and deliberately no profile.
   */
  readonly technician: { readonly email: string; readonly name: string | null };
  readonly now?: Date;
  /**
   * What this client says it understands (ADR-042).
   *
   * Absent means an application built before the controls existed. Its pack schema is `.strict()`,
   * so a key it has never heard of is a refusal rather than a field it ignores — and a refusal
   * here is a technician who cannot download work at all. It therefore receives exactly the pack
   * it parsed yesterday, and a client that asks receives the controls as well.
   */
  readonly supports?:
    | {
        readonly controls?: boolean | undefined;
        readonly questionRules?: boolean | undefined;
        readonly pairRules?: boolean | undefined;
      }
    | undefined;
}

export async function buildFieldPack(
  db: Database,
  ctx: RequestContext,
  options: FieldPackOptions,
): Promise<FieldPackResponse> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.read_own");
  requirePermission(ctx, "field.capture");
  if (ctx.projectId === null) throw new Error("buildFieldPack requires a project context");
  const now = options.now ?? new Date();

  const { project, earliestActivated, activeCampaigns } = await buildSurveyWorks(db, ctx, options);
  if (activeCampaigns === 0) {
    return {
      kind: "no_work",
      reason: "no_active_campaign",
      message:
        "Este proyecto no tiene una campaña en campo ahora mismo. Cuando la coordinación " +
        "active una, tu trabajo aparecerá aquí.",
    };
  }
  /*
   * v3 carries **one** instrument, and it is the earliest activated — see `readActiveSurveyWorks`
   * for why: an installed APK must keep reading the sheet it already read, so it is deliberately
   * not the first of the delivery, whatever order migration 0071 gave the list.
   */
  const first = earliestActivated;
  if (first === null) {
    return {
      kind: "no_work",
      reason: "no_assignments",
      message:
        "No tienes predios asignados en la campaña actual. Habla con la coordinación del " +
        "proyecto si crees que debería haberlos.",
    };
  }

  const window = deriveOfflineWindow({ now, sessionExpiresAt: options.sessionExpiresAt });

  const pack: FieldPack = {
    schemaVersion: FIELD_PACK_SCHEMA_VERSION,
    protocolVersion: FIELD_SYNC_PROTOCOL_VERSION,
    technician: {
      userId: ctx.userId,
      email: options.technician.email,
      name: options.technician.name,
    },
    project,
    campaign: first.campaign,
    assignments: [...first.assignments],
    validity: {
      issuedAt: window.issuedAt.toISOString(),
      expiresAt: window.expiresAt.toISOString(),
      basis: window.basis,
    },
    cursor: encodeCursor(now),
  };

  // Parsed on the way out, not only on the way in: a pack that does not satisfy its own contract
  // is a bug we would otherwise discover on a phone in a valley.
  return { kind: "pack", pack: fieldPackSchema.parse(pack) };
}

/**
 * Every current instrument of this project, for this technician, in one transaction.
 *
 * Shared by the v3 pack — which can carry one — and the v4 pack, which carries them all. One
 * reader, so "what is a technician working on?" has a single answer whatever asks it.
 */
export async function buildSurveyWorks(
  db: Database,
  ctx: RequestContext,
  options: FieldPackOptions,
): Promise<{
  readonly project: FieldPack["project"];
  readonly works: ReadonlyArray<PackSurveyWork>;
  readonly earliestActivated: PackSurveyWork | null;
  readonly activeCampaigns: number;
}> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.read_own");
  requirePermission(ctx, "field.capture");
  if (ctx.projectId === null) throw new Error("buildSurveyWorks requires a project context");
  const projectId = ctx.projectId;
  return withFieldContext(db, ctx, async (tx) => {
    const project = await readProject(tx, ctx, projectId);
    const { works, earliestActivated, activeCampaigns } = await readActiveSurveyWorks(
      tx,
      ctx,
      projectId,
      options,
    );
    return { project, works, earliestActivated, activeCampaigns };
  });
}

/**
 * One `PackSurveyWork` per active campaign in which this technician has work.
 *
 * ## Why this is a list
 *
 * Visión Ambiental's study uses three delivered sheets — afectaciones, precio comercial, servicios
 * ecosistémicos — and one parcel can need two of them on the same morning. Until migration 0065 a
 * project could run only one ACTIVE campaign, so two of the three published questionnaires were
 * unreachable from a phone (TD-143). The rule now holds per questionnaire, and this is the read
 * side of that: every current instrument, each with its own assignments.
 *
 * ## Two orders, and the difference is about installed APKs
 *
 * The **list** comes back in the delivery's order (`survey_template.delivery_ordinal`, migration
 * 0071): the sequence the sheets are printed and filled in, which is what a device that holds
 * several of them should show. Before 0071 the only order available was activation, and three
 * campaigns activated in one act share an `activated_at` to the microsecond — so the real
 * tiebreak was the campaign's UUID.
 *
 * `earliestActivated` is what a client that can hold **one** instrument gets, and it stays the
 * earliest activated, ascending. An APK built before this change reads one `surveyWork` and must
 * keep reading the same one: moving it onto a different sheet from a server deploy would find a
 * technician mid-parcel with a different form in their hand. New instruments simply do not reach
 * an old device until it is updated.
 *
 * A campaign in which the caller has **no** assignments is left out rather than sent empty: there
 * is nothing to do in it, and an instrument on a phone with no parcel behind it is an invitation
 * to start a capture nobody asked for.
 */
export async function readActiveSurveyWorks(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  options: Pick<FieldPackOptions, "supports">,
): Promise<{
  /** Every instrument this technician has work in, **in the delivery's order** (migration 0071). */
  readonly works: ReadonlyArray<PackSurveyWork>;
  /** The one a single-instrument client gets, which stays the earliest activated. */
  readonly earliestActivated: PackSurveyWork | null;
  /** How many campaigns are running, whoever they are assigned to: `no_work` needs the reason. */
  readonly activeCampaigns: number;
}> {
  const campaignRows = await tx.execute(sql`
    select c.id, c.name, c.status, c.capture_channel, c.offline_mode_at_activation,
           v.id as version_id, v.version_label, v.status as version_status,
           t.name as template_name, t.delivery_ordinal
      from app.survey_campaign c
      join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
      join app.survey_template t on t.tenant_id = v.tenant_id and t.id = v.template_id
     where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId} and c.status = 'ACTIVE'
     order by c.activated_at asc nulls last, c.id asc
  `);
  const campaigns = (campaignRows.rows ?? []) as unknown as ReadonlyArray<{
    id: string;
    name: string;
    status: "ACTIVE";
    capture_channel: string;
    offline_mode_at_activation: "disabled" | "optional" | "required" | null;
    version_id: string;
    version_label: string;
    version_status: string;
    template_name: string;
    delivery_ordinal: number | null;
  }>;

  /* Built in activation order, then handed back in delivery order — see the two fields below. */
  const built: Array<{ work: PackSurveyWork; ordinal: number; activation: number }> = [];
  for (const [activation, campaign] of campaigns.entries()) {
    if (campaign.version_status !== "PUBLISHED") {
      // Not reachable through the product — activation refuses it — but a pack built against a
      // draft questionnaire would collect answers to questions that can still change.
      throw new Error("active campaign names a questionnaire that is not published");
    }
    const assignments = await readAssignmentsForPull(
      tx,
      ctx,
      projectId,
      campaign.id,
      campaign.version_id,
    );
    if (assignments.length === 0) continue;
    const questions = await loadSurveyQuestions(tx, ctx, campaign.version_id);
    const work: PackSurveyWork = {
      campaign: {
        id: campaign.id,
        name: campaign.name,
        status: campaign.status,
        captureChannel: campaign.capture_channel,
        // What the project required when the campaign was activated, recorded then and
        // never re-derived: a policy change afterwards does not rewrite what was in force.
        offlineMode: campaign.offline_mode_at_activation ?? "disabled",
        surveyVersion: {
          id: campaign.version_id,
          versionLabel: campaign.version_label,
          templateName: campaign.template_name,
          status: "PUBLISHED",
          questions: packQuestions(
            questions,
            options.supports?.controls === true,
            options.supports?.questionRules === true,
            options.supports?.pairRules === true,
          ),
        },
      },
      assignments: [...assignments],
    };
    built.push({
      work,
      ordinal: campaign.delivery_ordinal ?? UNDECLARED_DELIVERY_ORDINAL,
      activation,
    });
  }

  /*
   * Two orders, because two questions.
   *
   * `works` is the **delivery** order: a device that can hold several instruments shows the sheets
   * in the sequence they are filled in, and migration 0071 is where that sequence is stored. Until
   * it existed the only order available was activation, and three campaigns activated in one act
   * share an `activated_at` to the microsecond — so the tiebreak was the campaign's UUID, which is
   * to say no order at all.
   *
   * `earliestActivated` is the one a client that can hold **one** instrument gets, and it is
   * deliberately *not* the first of the delivery. An APK already in a technician's hand is reading
   * a particular sheet; changing which one it receives, from a server deploy, would silently move
   * somebody's work mid-campaign. A one-instrument client keeps what it had.
   */
  const works = [...built]
    .sort((a, b) => a.ordinal - b.ordinal || a.activation - b.activation)
    .map((entry) => entry.work);
  const earliestActivated = [...built].sort((a, b) => a.activation - b.activation)[0]?.work ?? null;
  return { works, earliestActivated, activeCampaigns: campaigns.length };
}

/**
 * A questionnaire's questions in the pack's shape — **one** implementation.
 *
 * Extracted when a loose capture needed the same definition without a campaign behind it
 * (migration 0066). Copying it would have been a second mapping of the same fact, and this file
 * already says what that costs: the copy that drifts is found on a phone in a valley.
 */
export function packQuestions(
  questions: Awaited<ReturnType<typeof loadSurveyQuestions>>,
  wantsControls: boolean,
  wantsQuestionRules = false,
  wantsPairRules = false,
) {
  // Never send a weaker definition just to make an old strict parser accept it. The failed
  // download leaves the existing pack and its drafts intact; sync of old versions is unchanged.
  if ((!wantsControls || !wantsQuestionRules) && questions.some(requiresQuestionRules)) {
    throw new QuestionRulesUpdateRequired();
  }
  // Lo mismo para el par, y por separado: entender una regla no es entender la otra.
  if ((!wantsControls || !wantsPairRules) && questions.some(requiresPairRules)) {
    throw new PairRulesUpdateRequired();
  }
  return questions.map((question) => ({
    code: question.code,
    ordinal: question.ordinal,
    type: question.type,
    prompt: question.prompt,
    helpText: question.helpText,
    required: question.required,
    sensitivity: question.sensitivity,
    section: question.section,
    options: question.options.map((option) => ({
      code: option.code,
      label: option.label,
      ordinal: option.ordinal,
    })),
    translations: Object.fromEntries(
      Object.entries(question.translations).map(([locale, translated]) => [
        locale,
        {
          prompt: translated.prompt,
          helpText: translated.helpText,
          section: translated.section,
          options: question.optionTranslations[locale] ?? {},
        },
      ]),
    ),
    /*
     * What the sheet asks for beyond the type, to a client that said it can read it.
     *
     * Spread rather than set to `null`, because `null` is itself a key an older schema has
     * never seen: the object a pre-ADR-042 device receives must have no such property at
     * all. `usesTerritory` reads `catalog` back off these questions to decide whether the
     * territorial catalogue travels, so omitting them here would also silently leave a
     * cascade with nothing to cascade over — which is exactly the bug this spread fixes.
     */
    ...(wantsControls
      ? {
          constraints: compatibleConstraints(
            question.constraints,
            wantsQuestionRules,
            wantsPairRules,
          ),
          appliesWhen: compatibleApplicability(question.appliesWhen, wantsQuestionRules),
          catalog: question.catalog,
          countsAsEvaluation: question.countsAsEvaluation,
        }
      : {}),
  }));
}

function compatibleConstraints(
  value: Awaited<ReturnType<typeof loadSurveyQuestions>>[number]["constraints"],
  wantsQuestionRules: boolean,
  wantsPairRules: boolean,
) {
  if (value === null) return value;
  if (wantsQuestionRules && wantsPairRules) return value;
  const legacy = { ...value };
  if (!wantsQuestionRules) delete legacy.exclusiveOptionCodes;
  /*
   * Deleted rather than set to null: `null` is itself a key an older strict schema has never seen,
   * so the property must be absent from the object a pre-pair build receives. The question reaching
   * here never declares a pair — `packQuestions` refused above if one did — so nothing is lost.
   */
  if (!wantsPairRules) delete legacy.pairedWithQuestionCode;
  return legacy;
}

function compatibleApplicability(
  value: Awaited<ReturnType<typeof loadSurveyQuestions>>[number]["appliesWhen"],
  wantsQuestionRules: boolean,
) {
  if (value === null || wantsQuestionRules) return value;
  const legacy = { ...value };
  delete legacy.disableWhenNotApplicable;
  return legacy;
}

async function readProject(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
): Promise<FieldPack["project"]> {
  const rows = await tx
    .select({
      projectSlug: appSchema.project.slug,
      projectName: appSchema.project.name,
      locality: appSchema.project.locationLabel,
      tenantSlug: appSchema.tenant.slug,
      tenantName: appSchema.tenant.name,
    })
    .from(appSchema.project)
    .innerJoin(appSchema.tenant, eq(appSchema.tenant.id, appSchema.project.tenantId))
    .where(and(eq(appSchema.project.tenantId, ctx.tenantId), eq(appSchema.project.id, projectId)));
  const row = rows[0];
  if (!row) throw new Error("project not visible in context");
  return {
    tenantId: ctx.tenantId,
    tenantSlug: row.tenantSlug,
    tenantName: row.tenantName,
    projectId,
    projectSlug: row.projectSlug,
    projectName: row.projectName,
    locality: row.locality,
  };
}

/**
 * The caller's own assignments, and the server state each one is already in.
 *
 * `openVisitId` and `instanceId` matter more than they look: a technician who reinstalls the app,
 * or who syncs from a second device, must not start a second visit or a second response for work
 * the server already holds. Handing the device the ids it would otherwise invent is what makes the
 * first sync after a reinstall a no-op rather than a duplicate.
 */
export async function readAssignmentsForPull(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  campaignId: string,
  versionId: string,
): Promise<ReadonlyArray<PackAssignment>> {
  const rows = await tx.execute(sql`
    select fa.id,
           fa.status,
           p.id as parcel_id,
           p.parcel_code,
           p.sector_label,
           p.chainage_m,
           p.side,
           open_visit.id as open_visit_id,
           si.id as instance_id,
           si.status as instance_status,
           fa.corrects_assignment_id,
           corr.reason as correction_reason,
           corr.requested_at as correction_requested_at,
           extract(epoch from greatest(
             fa.assigned_at,
             coalesce(fa.completed_at, fa.assigned_at),
             coalesce(fa.cancelled_at, fa.assigned_at),
             coalesce(si.started_at, fa.assigned_at),
             coalesce(si.submitted_at, fa.assigned_at),
             coalesce(open_visit.started_at, fa.assigned_at)
           ))::bigint as revision
      from app.field_assignment fa
      join app.parcel p on p.tenant_id = fa.tenant_id and p.id = fa.parcel_id
      left join lateral (
        select fv.id, fv.started_at
          from app.field_visit fv
         where fv.tenant_id = fa.tenant_id and fv.assignment_id = fa.id
           and fv.status = 'IN_PROGRESS'
         order by fv.started_at desc
         limit 1
      ) open_visit on true
      /*
       * Why the technician is being sent back (ADR-038) — the reason and nothing else. The
       * previous household's answers stay on the server: a device that would otherwise never hold
       * them does not start holding them because a figure was wrong (SECURITY.md §10e).
       */
      left join app.survey_correction corr
        on corr.tenant_id = fa.tenant_id and corr.correction_assignment_id = fa.id
      left join app.survey_instance si
        on si.tenant_id = fa.tenant_id and si.assignment_id = fa.id
       and si.survey_version_id = ${versionId}
     where fa.tenant_id = ${ctx.tenantId}
       and fa.project_id = ${projectId}
       and fa.campaign_id = ${campaignId}
       and fa.assignee_user_id = ${ctx.userId}
       and fa.status <> 'CANCELLED'
     order by p.chainage_m nulls last, p.parcel_code
  `);

  return (
    rows.rows as unknown as ReadonlyArray<{
      id: string;
      status: AssignmentStatus;
      parcel_id: string;
      parcel_code: string;
      sector_label: string | null;
      chainage_m: string | null;
      side: ParcelSide;
      open_visit_id: string | null;
      instance_id: string | null;
      instance_status: InstanceStatus | null;
      corrects_assignment_id: string | null;
      correction_reason: string | null;
      correction_requested_at: Date | null;
      revision: string | number;
    }>
  ).map((row) => ({
    id: row.id,
    status: row.status,
    parcel: {
      parcelId: row.parcel_id,
      parcelCode: row.parcel_code,
      sectorLabel: row.sector_label,
      chainageLabel: row.chainage_m === null ? null : formatChainage(Number(row.chainage_m)),
      side: row.side,
    },
    correction:
      row.corrects_assignment_id === null
        ? null
        : {
            correctsAssignmentId: row.corrects_assignment_id,
            reason: row.correction_reason ?? "",
            requestedAt: new Date(row.correction_requested_at ?? Date.now()).toISOString(),
          },
    openVisitId: row.open_visit_id,
    instanceId: row.instance_id,
    instanceStatus: row.instance_status,
    revision: Number(row.revision),
  }));
}

/**
 * The pull cursor: the instant the server answered, in seconds.
 *
 * ## Why a pull returns the whole assignment set rather than a diff
 *
 * The obvious design is an incremental change feed. It is the wrong one here, and the reason is
 * the size of the thing being synchronised: a pull is scoped to **one technician's assignments in
 * one campaign** — twelve in this pilot, a few dozen at worst — not to a project. A diff over a
 * set that small buys nothing and introduces the one failure an offline client cannot recover
 * from, a change that fell between two cursors and is never seen again. The field tables also
 * carry no `updated_at`, so a timestamp diff would have to be derived from workflow timestamps and
 * would silently miss a reassignment, which is precisely the change that matters most.
 *
 * So the pull answers with the current set and the ids that are no longer the caller's, which is
 * self-correcting by construction. The cursor stays in the protocol — opaque, and recording when
 * the device last heard from the server — so that a future incremental pull can change what it
 * encodes without a protocol version bump, and so the device can show *última sincronización*.
 */
export function encodeCursor(at: Date): string {
  return `t${Math.floor(at.getTime() / 1000)}`;
}

export function decodeCursor(cursor: string | null): Date | null {
  if (!cursor) return null;
  const match = /^t(\d{1,12})$/.exec(cursor);
  if (!match) return null;
  return new Date(Number(match[1]) * 1000);
}
