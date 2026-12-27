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
        /** ADR-064: this client can read the owner the cartography names for a parcel. */
        readonly ownerReference?: boolean | undefined;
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

  /*
   * The owner reference, once for the whole pull rather than once per campaign (ADR-064).
   *
   * Three campaigns over the same parcels would otherwise read the same rows three times, and the
   * three answers would have to agree. Read only when the client asked for it: a build that did
   * not is sent no reference, so there is nothing to look up.
   */
  const ownerOffer = await readOwnerReferenceOffer(
    tx,
    ctx,
    projectId,
    campaigns.map((campaign) => campaign.version_id),
    options.supports?.ownerReference === true,
  );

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
      ownerOffer,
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
 * The question codes that *mean* "the owner of this parcel", in this product's own instruments.
 *
 * A declared list and not a search over prompts. `a_owner_names` is the owner block of the areas
 * sheet and `s_owner_name` is *Nombre del dueño del predio* in the socioeconomic one; both came
 * from the official import, so the code is a stable fact about the delivered questionnaire while
 * the wording is not. Matching on a prompt containing "propietario" would have offered the
 * cartography's name for *¿el propietario reside en el predio?* — a different question with a
 * yes/no answer, where a name is simply wrong.
 *
 * The list is intersected with the questions a campaign's published version actually has, so a
 * questionnaire without an owner field is offered nothing rather than gaining one.
 */
export const OWNER_REFERENCE_QUESTION_CODES: readonly string[] = ["a_owner_names", "s_owner_name"];

/**
 * Which of those codes exist in the versions this technician is about to be handed.
 *
 * Read from the definition rather than assumed, because *whether this sheet asks who the owner is*
 * is a property of what was published and not of what this file believes.
 */
async function readOwnerQuestionCodes(
  tx: DbTx,
  ctx: RequestContext,
  versionIds: ReadonlyArray<string>,
): Promise<string[]> {
  if (versionIds.length === 0) return [];
  const rows = await tx.execute(sql`
    select distinct q.code
      from app.survey_question q
     where q.tenant_id = ${ctx.tenantId}
       and q.version_id in ${sql`(${sql.join(
         versionIds.map((id) => sql`${id}`),
         sql`, `,
       )})`}
       and q.code in ${sql`(${sql.join(
         OWNER_REFERENCE_QUESTION_CODES.map((code) => sql`${code}`),
         sql`, `,
       )})`}
  `);
  const found = (Array.isArray(rows) ? rows : rows.rows) as ReadonlyArray<{ code: string }>;
  return found.map((row) => row.code);
}

/**
 * The owner the cartography names, for the parcels this technician is working (ADR-062, ADR-064).
 *
 * Read in the caller's own transaction, so the narrow policy of migration 0089 decides what comes
 * back: a technician sees the rows of the parcels they hold an active assignment for, and nothing
 * else — including nothing at all when the row set is empty, which is a property of the policy and
 * not a filter applied afterwards.
 */
/**
 * Una grafía en blanco **no es un nombre**, y tiene que leerse como la ausencia que es.
 *
 * La entrega de San Pablo trae 122 filas: 92 con nombre, una que dice literalmente `SIN DATO` —la
 * palabra de la consultoría, que ADR-062 conserva— y **29 con la cadena vacía**. Una cadena vacía no
 * es nula, así que el contrato la aceptaba y la pantalla dibujaba un hueco donde debía leerse
 * *Sin dato en la cartografía*. Eso es confundir una ausencia con un valor, que es precisamente lo
 * que las dos ausencias de ADR-064 existen para no hacer.
 *
 * Se recorta y se compara con vacío; `SIN DATO` sigue viajando tal cual, porque es lo que el
 * documento dice y no lo que este producto deduce.
 */
export function ownerReferenceValue(raw: string | null): string | null {
  if (raw === null) return null;
  const limpio = raw.trim();
  return limpio === "" ? null : limpio;
}

/**
 * Whether the delivered spelling is a **name**, and may therefore be offered to fill a field.
 *
 * `SIN DATO` is in the delivery, verbatim, and ADR-062 keeps it there: it is the consultancy's
 * word for *we did not establish this*, and the technician should read it. What they must never be
 * able to do is press *Usar este nombre* and write `SIN DATO` into the respondent's name — that
 * turns a declared absence into an answer, which is the one thing this reference exists not to do.
 *
 * The comparison is **exact**, after trimming, case folding and removing accents. Not a substring
 * search, and the reason is concrete rather than theoretical: the San Pablo delivery contains a
 * real surname with the letters `NO ` inside it, so a `contains` test suppressed a genuine owner's
 * name. A closed list of exact phrases cannot do that, and every entry is something nobody is
 * called.
 *
 * Beyond the list there is no cleverness. A spelling this product does not recognise as a marker is
 * offered, because guessing that somebody's name is really a placeholder is worse than offering a
 * name a technician can decline.
 */
export const OWNER_REFERENCE_MARKERS: ReadonlyArray<string> = [
  "SIN DATO",
  "SIN DATOS",
  "SIN NOMBRE",
  "SIN INFORMACION",
  "SIN IDENTIFICAR",
  "NO IDENTIFICADO",
  "NO REGISTRA",
  "NO APLICA",
  "NINGUNO",
  "S/N",
  "N/D",
  "N/A",
  "-",
  "--",
];

export function ownerReferenceIsNameable(value: string | null): boolean {
  if (value === null) return false;
  const plano = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
  if (plano === "") return false;
  return !OWNER_REFERENCE_MARKERS.includes(plano);
}

async function readOwnerReferences(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
): Promise<Map<string, { value: string | null; sourceLabel: string }>> {
  const rows = await tx.execute(sql`
    select o.parcel_id, o.raw_value, o.source_label
      from pii.parcel_owner_reference o
     where o.tenant_id = ${ctx.tenantId}
       and o.project_id = ${projectId}
       and o.is_current
       and o.parcel_id is not null
  `);
  const found = (Array.isArray(rows) ? rows : rows.rows) as ReadonlyArray<{
    parcel_id: string;
    raw_value: string | null;
    source_label: string;
  }>;
  const byParcel = new Map<string, { value: string | null; sourceLabel: string }>();
  for (const row of found) {
    byParcel.set(row.parcel_id, {
      value: ownerReferenceValue(row.raw_value),
      sourceLabel: row.source_label,
    });
  }
  return byParcel;
}

/**
 * The caller's own assignments, and the server state each one is already in.
 *
 * `openVisitId` and `instanceId` matter more than they look: a technician who reinstalls the app,
 * or who syncs from a second device, must not start a second visit or a second response for work
 * the server already holds. Handing the device the ids it would otherwise invent is what makes the
 * first sync after a reinstall a no-op rather than a duplicate.
 */
/**
 * The one entry point both the pack and the pull use, so they cannot disagree.
 *
 * `wanted === false` returns `undefined`, which leaves the key off the parcel object entirely —
 * the only shape an installed build can parse (ADR-064).
 */
export async function readOwnerReferenceOffer(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  versionIds: ReadonlyArray<string>,
  wanted: boolean,
): Promise<OwnerReferenceOffer | undefined> {
  if (!wanted) return undefined;
  return {
    byParcel: await readOwnerReferences(tx, ctx, projectId),
    questionCodes: await readOwnerQuestionCodes(tx, ctx, versionIds),
  };
}

export interface OwnerReferenceOffer {
  readonly byParcel: ReadonlyMap<
    string,
    { readonly value: string | null; readonly sourceLabel: string }
  >;
  readonly questionCodes: ReadonlyArray<string>;
}

export async function readAssignmentsForPull(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  campaignId: string,
  versionId: string,
  /**
   * Set only for a client that declared `supports.ownerReference` (ADR-064).
   *
   * `undefined` leaves the key **off** the parcel object rather than setting it to a null, because
   * the pack's objects are `.strict()` and a build that never heard of the key would refuse the
   * whole pack — a technician who cannot download work at all.
   */
  owner?: OwnerReferenceOffer,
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
      /*
       * Only when asked for, and only when the policy actually returned a row for this parcel.
       * A parcel the cartography does not name is **absent** here, which the phone shows as
       * *sin dato*; inventing `{ value: null }` for every parcel would make "nobody loaded this"
       * and "the file says nothing" the same sentence.
       */
      ...(owner === undefined
        ? {}
        : (() => {
            const found = owner.byParcel.get(row.parcel_id);
            return found === undefined
              ? {}
              : {
                  ownerReference: {
                    value: found.value,
                    sourceLabel: found.sourceLabel,
                    /*
                     * A marker travels and is shown; it is never offered to fill a field.
                     *
                     * The contract already had the shape for this — an empty list means *show it
                     * as context and offer it nowhere* — so no key, no version and no installed
                     * build changes. The phone's button is gated on this list containing the
                     * question's code, so an empty one removes the button and keeps the reading.
                     */
                    suggestsQuestionCodes: ownerReferenceIsNameable(found.value)
                      ? [...owner.questionCodes]
                      : [],
                  },
                };
          })()),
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
