import { type Database, type DbTx } from "@eia/db";
import {
  campaignProgress,
  can,
  NotFound,
  requireCapability,
  requirePermission,
  type AssignmentStatus,
  type CampaignProgress,
  type CampaignStatus,
  type CaptureChannel,
  type FieldOfflineMode,
  type InstanceStatus,
  type LocationOutcome,
  type ProvenanceFacets,
  type QuestionSensitivity,
  type QuestionType,
  type RequestContext,
  type SurveyVersionStatus,
  type VisitStatus,
  type QuestionApplicability,
  type QuestionCatalog,
  type QuestionConstraints,
} from "@eia/domain";
import { sql } from "drizzle-orm";

import { facetsOf, loadProvenanceRecords } from "../projects/provenance";
import { readsAllFieldResponses, withFieldContext } from "./context";
import { instrumentDeliveryOrder } from "./instrument-order";

/** Shape check only; whether the row exists, and whose it is, stays the database's answer. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * FieldFlow read models.
 *
 * Two rules run through all of them.
 *
 * **Scope comes from the verified context.** Every query filters on `ctx.tenantId` and
 * `ctx.projectId`, and the RLS policies deny the row a second time — including the technician
 * ownership rule, which is why these all go through `withFieldContext`.
 *
 * **A technician's view is not a filtered coordinator's view.** `loadMyWork` and
 * `loadFieldOverview` are different functions rather than one function with a flag, because the
 * two answer different questions and the wrong default on a shared flag is a privacy incident.
 */

export interface FieldCampaignSummary {
  readonly id: string;
  readonly name: string;
  readonly status: CampaignStatus;
  readonly captureChannel: CaptureChannel;
  readonly offlineModeAtActivation: FieldOfflineMode | null;
  readonly surveyVersionId: string;
  readonly surveyVersionLabel: string;
  readonly surveyVersionStatus: SurveyVersionStatus;
  readonly surveyTemplateId: string;
  readonly surveyTemplateName: string;
  /**
   * The instrument has been taken out of the operation (migration 0085).
   *
   * Carried on the campaign because the page that shows the campaigns is where the decision is
   * taken and where it has to be visible: a closed campaign whose instrument is retired reads
   * differently from one that simply ended.
   */
  readonly surveyTemplateRetired: boolean;
  readonly startsOn: string | null;
  readonly targetOn: string | null;
  readonly progress: CampaignProgress;
  readonly submittedCount: number;
  /**
   * Correction revisits asked for and not yet captured (ADR-038).
   *
   * Kept out of `progress`, which is about the parcels the campaign set out to survey: a correction
   * is a second capture of a parcel already counted, so counting it there would move a percentage
   * for a reason nobody reading it could see.
   */
  readonly openCorrections: number;
  readonly provenanceId: string;
  readonly provenance: ProvenanceFacets;
  /**
   * Whether this campaign belongs to the operation rather than to its history.
   *
   * ADR-026, as amended by migration 0065 and corrected on 26 December 2026. A project accumulates
   * campaigns and they are all worth keeping, but only some of them are what "pendientes" means
   * today: one per instrument, so a study using three delivered sheets has three of them.
   *
   * **What this is not is "the newest one".** Until this correction, a project with no ACTIVE
   * campaign marked only `campaigns[0]`, and the other drafts fell to `false` — which the surface
   * reads as *history*, and labels with the copy for a closed operation. A study being prepared
   * with its three questionnaires in draft was therefore shown as one operation and *two previous
   * operations*, neither of which had ever run. Saying a campaign that nobody has started is over
   * is worse than saying nothing: it is an invitation to go looking for interviews that do not
   * exist.
   *
   * A campaign is history when it is `CLOSED`, and never because something else is newer.
   */
  readonly isCurrent: boolean;
  /**
   * Another open campaign of this project uses the same questionnaire.
   *
   * Migration 0065 refuses two **ACTIVE** campaigns for one instrument; two drafts are legal, and
   * then "which campaign is the socioeconomic sheet?" has more than one answer. Picking the newer
   * one silently would be the same mistake as above in a quieter place, so the ambiguity is a
   * field the surface can show.
   */
  readonly sharesInstrumentWithOpenCampaign: boolean;
}

export interface TechnicianWorkload {
  readonly userId: string;
  readonly displayName: string;
  readonly pending: number;
  readonly inProgress: number;
  readonly completed: number;
}

export interface FieldOverview {
  readonly campaigns: ReadonlyArray<FieldCampaignSummary>;
  readonly workload: ReadonlyArray<TechnicianWorkload>;
}

/**
 * What a coordinator or social specialist sees: the campaigns, their progress and who is carrying
 * the work. Counts only — no individual response is read here, so a role with `field.read` and no
 * `field.responses.read` still gets a useful picture without seeing anyone's answers.
 *
 * That sentence was a promise this function did not keep until migration 0059. The counts were
 * aggregates over `app.field_assignment` and `app.survey_instance`, whose policies admit a row
 * only when it is the caller's own *or* they hold `field.responses.read`; a *Gestor de
 * información*, who holds `field.read` and not that, saw **0 asignadas · 0 pendientes · 0
 * enviadas** for a campaign a coordinator saw as 13 and 8. A plausible, entirely false
 * tabulation — the failure TD-045 names, arriving through a different door.
 *
 * The counts now come from `app.field_campaign_counts` and `app.field_technician_workload`, which
 * return integers and identifiers and have nowhere to put an answer. Reading one household's
 * ficha is unchanged and still needs `field.responses.read`.
 */
export async function loadFieldOverview(db: Database, ctx: RequestContext): Promise<FieldOverview> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.read");
  if (ctx.projectId === null) throw new Error("loadFieldOverview requires a project context");
  const projectId = ctx.projectId;

  return withFieldContext(db, ctx, async (tx) => {
    const campaignRows = await tx.execute(sql`
      select c.id,
             c.name,
             c.status,
             c.capture_channel,
             c.offline_mode_at_activation,
             c.starts_on,
             c.target_on,
             c.provenance_id,
             v.id as version_id,
             v.version_label,
             st.id as template_id,
             (st.retired_at is not null) as template_retired,
             st.name as template_name,
             v.status as version_status,
             coalesce(a.pending, 0)::int as pending,
             coalesce(a.in_progress, 0)::int as in_progress,
             coalesce(a.completed, 0)::int as completed,
             coalesce(a.cancelled, 0)::int as cancelled,
             coalesce(a.submitted, 0)::int as submitted,
             coalesce(a.corrections_open, 0)::int as corrections_open
      from app.survey_campaign c
      join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
      join app.survey_template st on st.tenant_id = v.tenant_id and st.id = v.template_id
      /*
       * The four states, the corrections and the submitted responses all come from one privileged
       * counter (migration 0059) rather than from aggregates this caller may not see rows for. It
       * keeps the rules the lateral joins used to express: a **correction assignment is not a
       * parcel** (ADR-038), and one effective response per household whatever its lineage.
       */
      left join app.field_campaign_counts(${ctx.tenantId}::uuid, ${projectId}::uuid) a
        on a.campaign_id = c.id
      where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId}
      order by c.created_at desc
    `);

    const rows = campaignRows.rows as unknown as ReadonlyArray<{
      id: string;
      name: string;
      status: CampaignStatus;
      capture_channel: CaptureChannel;
      offline_mode_at_activation: FieldOfflineMode | null;
      starts_on: string | null;
      target_on: string | null;
      provenance_id: string;
      version_id: string;
      version_label: string;
      version_status: SurveyVersionStatus;
      template_id: string;
      template_retired: boolean;
      template_name: string;
      pending: number;
      in_progress: number;
      completed: number;
      cancelled: number;
      submitted: number;
      corrections_open: number;
    }>;

    const provenance = await loadProvenanceRecords(
      tx,
      ctx,
      rows.map((row) => row.provenance_id),
    );

    const campaigns: Array<
      Omit<FieldCampaignSummary, "isCurrent" | "sharesInstrumentWithOpenCampaign">
    > = rows.map((row) => {
      const record = provenance.get(row.provenance_id);
      if (!record) throw new Error("provenance record missing for a survey campaign");
      return {
        id: row.id,
        name: row.name,
        status: row.status,
        captureChannel: row.capture_channel,
        offlineModeAtActivation: row.offline_mode_at_activation,
        surveyVersionId: row.version_id,
        surveyVersionLabel: row.version_label,
        surveyVersionStatus: row.version_status,
        surveyTemplateId: row.template_id,
        surveyTemplateName: row.template_name,
        surveyTemplateRetired: row.template_retired === true,
        startsOn: row.starts_on,
        targetOn: row.target_on,
        progress: campaignProgress({
          PENDING: row.pending,
          IN_PROGRESS: row.in_progress,
          COMPLETED: row.completed,
          CANCELLED: row.cancelled,
        }),
        submittedCount: row.submitted,
        openCorrections: row.corrections_open,
        provenanceId: row.provenance_id,
        provenance: facetsOf(record),
      };
    });

    /*
     * Workload is a count per technician, not a list of their responses. A coordinator needs to
     * know who is carrying what; that does not require reading anybody's answers — and since
     * migration 0059 it no longer requires permission to read the assignment rows either.
     *
     * The **name** is joined here, under ordinary RLS, rather than returned by the counter: whose
     * name a reader may see stays a question `app."user"`'s own policy answers. A row whose user
     * is not visible keeps its counts and loses its label, which is the safe direction.
     */
    const workloadRows = await tx.execute(sql`
      select w.assignee_user_id as user_id,
             coalesce(u.name, u.email, '') as display_name,
             w.pending,
             w.in_progress,
             w.completed
      from app.field_technician_workload(${ctx.tenantId}::uuid, ${projectId}::uuid) w
      left join app."user" u on u.id = w.assignee_user_id
      order by 2
    `);

    // Mapped explicitly rather than cast: the query returns snake_case and the read model is
    // camelCase, so a blind `as` produced a table of blank names and NaN counts.
    const workload: TechnicianWorkload[] = (
      workloadRows.rows as unknown as ReadonlyArray<{
        user_id: string;
        display_name: string;
        pending: number;
        in_progress: number;
        completed: number;
      }>
    ).map((row) => ({
      userId: row.user_id,
      displayName: row.display_name,
      pending: row.pending,
      inProgress: row.in_progress,
      completed: row.completed,
    }));

    /*
     * The operation first, then its history — and history is `CLOSED`, nothing else.
     *
     * **Every** ACTIVE campaign is current, not one of them: a project runs one per instrument
     * (migration 0065), so a study using three delivered sheets has three. And every DRAFT belongs
     * to the operation too — it is being prepared, not finished. The previous rule fell back to
     * `campaigns[0]` when nothing was active, which made a project with three draft questionnaires
     * read as one operation plus *two previous operations* that had never run.
     *
     * Order is ACTIVE, then DRAFT, then CLOSED: what is running, what is being prepared, what is
     * over.
     */
    const rank = (status: string): number => (status === "ACTIVE" ? 0 : status === "DRAFT" ? 1 : 2);

    // Two open campaigns of one questionnaire is legal while both are drafts, and then "which
    // campaign is this sheet?" has two answers. The read model says so rather than choosing.
    const openPerTemplate = new Map<string, number>();
    for (const campaign of campaigns) {
      if (campaign.status === "CLOSED") continue;
      openPerTemplate.set(
        campaign.surveyTemplateId,
        (openPerTemplate.get(campaign.surveyTemplateId) ?? 0) + 1,
      );
    }

    const ordered = campaigns
      .map((campaign) => ({
        ...campaign,
        isCurrent: campaign.status !== "CLOSED",
        sharesInstrumentWithOpenCampaign:
          campaign.status !== "CLOSED" && (openPerTemplate.get(campaign.surveyTemplateId) ?? 0) > 1,
      }))
      .sort((a, b) => rank(a.status) - rank(b.status));

    return { campaigns: ordered, workload };
  });
}

export interface MyAssignment {
  readonly id: string;
  readonly status: AssignmentStatus;
  readonly campaignId: string;
  readonly campaignName: string;
  readonly parcelId: string;
  readonly parcelCode: string;
  readonly sectorLabel: string | null;
  readonly chainageM: number | null;
  readonly note: string | null;
  readonly surveyVersionId: string;
  readonly surveyVersionLabel: string;
  /** The questionnaire by the name the sheet carries, so a technician knows which they are in. */
  readonly surveyTemplateName: string;
  /**
   * Where the instrument comes in the delivery that declared it, or null when nobody declared one
   * (ADR-049). The card orders its sheets by this and never by the title.
   */
  readonly surveyTemplateDeliveryOrdinal: number | null;
  readonly openVisitId: string | null;
  readonly visitStatus: VisitStatus | null;
  readonly instanceId: string | null;
  readonly instanceStatus: InstanceStatus | null;
  /**
   * The assignment this one exists to correct, and the reason somebody gave (ADR-038).
   *
   * The reason and nothing else: a technician sent back to a parcel needs to know they are
   * re-asking rather than meeting a second household, and the previous response stays where
   * reading it is a permission they do not hold.
   */
  readonly correctsAssignmentId: string | null;
  readonly correctionReason: string | null;
}

/**
 * The technician's own list. Scoped in the query *and* by RLS: a technician without
 * `field.responses.read` cannot see another technician's row even if this filter were removed.
 */
export async function loadMyWork(
  db: Database,
  ctx: RequestContext,
): Promise<ReadonlyArray<MyAssignment>> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.read_own");
  if (ctx.projectId === null) throw new Error("loadMyWork requires a project context");
  const projectId = ctx.projectId;

  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute(sql`
      select fa.id,
             fa.status,
             fa.note,
             fa.corrects_assignment_id,
             corr.reason as correction_reason,
             c.id as campaign_id,
             c.name as campaign_name,
             p.id as parcel_id,
             p.parcel_code,
             p.sector_label,
             p.chainage_m,
             v.id as version_id,
             v.version_label,
             st.name as template_name,
             st.delivery_ordinal as template_delivery_ordinal,
             open_visit.id as open_visit_id,
             open_visit.status as visit_status,
             si.id as instance_id,
             si.status as instance_status
      from app.field_assignment fa
      join app.survey_campaign c on c.tenant_id = fa.tenant_id and c.id = fa.campaign_id
      join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
      join app.survey_template st on st.tenant_id = v.tenant_id and st.id = v.template_id
      join app.parcel p on p.tenant_id = fa.tenant_id and p.id = fa.parcel_id
      left join lateral (
        select fv.id, fv.status
        from app.field_visit fv
        where fv.tenant_id = fa.tenant_id and fv.assignment_id = fa.id
        order by fv.started_at desc
        limit 1
      ) open_visit on true
      left join app.survey_correction corr
        on corr.tenant_id = fa.tenant_id and corr.correction_assignment_id = fa.id
      left join app.survey_instance si
        on si.tenant_id = fa.tenant_id and si.assignment_id = fa.id
       and si.survey_version_id = v.id
      where fa.tenant_id = ${ctx.tenantId}
        and fa.project_id = ${projectId}
        and fa.assignee_user_id = ${ctx.userId}
        and c.status = 'ACTIVE'
        and fa.status <> 'CANCELLED'
      order by case fa.status when 'IN_PROGRESS' then 0 when 'PENDING' then 1 else 2 end,
               p.chainage_m nulls last, p.parcel_code,
               ${instrumentDeliveryOrder("st")}
    `);

    return (
      rows.rows as unknown as ReadonlyArray<{
        id: string;
        status: AssignmentStatus;
        note: string | null;
        corrects_assignment_id: string | null;
        correction_reason: string | null;
        campaign_id: string;
        campaign_name: string;
        parcel_id: string;
        parcel_code: string;
        sector_label: string | null;
        chainage_m: string | null;
        version_id: string;
        version_label: string;
        template_name: string;
        template_delivery_ordinal: number | string | null;
        open_visit_id: string | null;
        visit_status: VisitStatus | null;
        instance_id: string | null;
        instance_status: InstanceStatus | null;
      }>
    ).map((row) => ({
      id: row.id,
      status: row.status,
      campaignId: row.campaign_id,
      campaignName: row.campaign_name,
      parcelId: row.parcel_id,
      parcelCode: row.parcel_code,
      sectorLabel: row.sector_label,
      chainageM: row.chainage_m === null ? null : Number(row.chainage_m),
      note: row.note,
      surveyVersionId: row.version_id,
      surveyVersionLabel: row.version_label,
      surveyTemplateName: row.template_name,
      /* `smallint` arrives as a number from this driver and as text from some others. */
      surveyTemplateDeliveryOrdinal:
        row.template_delivery_ordinal === null ? null : Number(row.template_delivery_ordinal),
      openVisitId: row.open_visit_id,
      visitStatus: row.visit_status,
      instanceId: row.instance_id,
      instanceStatus: row.instance_status,
      correctsAssignmentId: row.corrects_assignment_id,
      correctionReason: row.correction_reason,
    }));
  });
}

export interface SurveyQuestionView {
  readonly id: string;
  readonly code: string;
  readonly ordinal: number;
  readonly type: QuestionType;
  readonly prompt: string;
  readonly helpText: string | null;
  readonly required: boolean;
  readonly sensitivity: QuestionSensitivity;
  /** The heading this question is read under, or null. Presentation only (ADR-037). */
  readonly section: string | null;
  /**
   * What the delivered sheet asks for beyond the type (ADR-042): bounds, a printed unit, the
   * format a string carries, the one condition the sheets print, and the official catalogue an
   * answer is drawn from. Null throughout for a version published before any of it existed.
   */
  readonly constraints: QuestionConstraints | null;
  readonly appliesWhen: QuestionApplicability | null;
  /** One of the sheet's own findings, rather than its header or identification (migración 0064). */
  readonly countsAsEvaluation: boolean;
  readonly catalog: QuestionCatalog | null;
  readonly options: ReadonlyArray<{ id: string; code: string; label: string; ordinal: number }>;
  /**
   * Other languages this version was published in, keyed by locale (ADR-029).
   *
   * Empty for a version published before the product became bilingual, which is how nothing had to
   * be migrated: `prompt` above is always the canonical `es-EC` wording.
   */
  readonly translations: Readonly<
    Record<string, { prompt: string; helpText: string | null; section: string | null }>
  >;
  /** Option labels per locale, keyed by **option code** — never by label, and never by id. */
  readonly optionTranslations: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export interface AssignmentDetail {
  readonly assignment: MyAssignment;
  readonly questions: ReadonlyArray<SurveyQuestionView>;
  /** Existing draft answers, keyed by question code. Empty until the technician saves. */
  readonly answers: Readonly<Record<string, AnswerView>>;
  /**
   * What the technician literally typed, keyed by question code, while this is a draft.
   *
   * Only text that could **not** be read as the question asks ever reaches here — `"1,23.5"`,
   * `"-"`, `"15,"` — and it is never an answer: the question stays unanswered and the characters
   * stay on the screen so somebody can fix them rather than retype them (matrix defect D2).
   */
  readonly editTexts: Readonly<Record<string, string>>;
  readonly visit: {
    readonly id: string;
    readonly status: VisitStatus;
    readonly startedAt: Date;
    readonly completedAt: Date | null;
    readonly locationOutcome: LocationOutcome;
    readonly latitude: number | null;
    readonly longitude: number | null;
    readonly accuracyM: number | null;
  } | null;
  /**
   * Los croquis ya adjuntados a esta ficha, para que el formulario enseñe lo que hay antes de
   * ofrecer adjuntar otro (migración 0086).
   *
   * Sólo los de tipo `sketch`: las fotografías de la visita pertenecen a la visita y se ven en su
   * propia pantalla. Aquí van las del apartado que las pide, con el apartado dentro, porque un
   * croquis sin su sección es un archivo colgado de una ficha.
   */
  readonly sketches: ReadonlyArray<AssignmentSketch>;
}

export interface AssignmentSketch {
  readonly id: string;
  readonly section: string;
  /** `camera`, `gallery` o `file`. Lo que el lector necesita para no confundir una foto con un plano. */
  readonly source: string | null;
  readonly originalFilename: string | null;
  readonly mimeType: string | null;
  readonly sizeBytes: number | null;
  readonly capturedAt: Date;
}

export type AnswerView =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "boolean"; readonly value: boolean }
  | { readonly kind: "date"; readonly value: string }
  | { readonly kind: "option"; readonly optionCode: string }
  | { readonly kind: "options"; readonly optionCodes: ReadonlyArray<string> }
  /*
   * La pregunta se contestó y quien lee no puede ver el valor (TD-183, ADR-056).
   *
   * No es un valor y no es una ausencia: es la tercera cosa, y hasta ahora la pantalla sólo tenía
   * dos. El cascarón de la respuesta vive en `app.survey_answer` y es visible para quien tiene
   * acceso al proyecto; el valor vive en `pii.survey_answer_value` y lo guarda su propia política.
   * Cuando el `left join` no encuentra nada, lo que el producto sabe es *hay respuesta, no la
   * puedes leer* — y decir «sin contestar» sería afirmar algo falso sobre el trabajo de un técnico.
   *
   * Nada se amplía para conseguirlo: el valor sigue siendo ilegible, la política no cambia y esto
   * no es un filtro en TypeScript. Es nombrar lo que la consulta ya devolvía.
   */
  | { readonly kind: "reserved" };

/**
 * One assignment with the questionnaire it must be answered against and whatever draft exists.
 *
 * The questions come from the campaign's **published** version, resolved through the assignment,
 * so a client cannot name a version of its own. `NotFound` — not a denial — is what a caller gets
 * for an assignment that is not theirs, because a distinguishable denial would confirm it exists.
 */
export async function loadAssignmentDetail(
  db: Database,
  ctx: RequestContext,
  assignmentId: string,
): Promise<AssignmentDetail> {
  requireCapability(ctx, "field.surveys");
  if (!readsAllFieldResponses(ctx)) {
    requirePermission(ctx, "field.assignments.read_own");
  }
  if (ctx.projectId === null) throw new Error("loadAssignmentDetail requires a project context");
  const projectId = ctx.projectId;

  // An id from a URL is a claim about a UUID, not a UUID. Comparing a malformed one in SQL raises
  // a driver error and the route answers 500 — which both leaks that the input was *shaped*
  // differently from a real id, and turns a typo into an incident. It is simply not found.
  if (!UUID_SHAPE.test(assignmentId)) throw new NotFound("field assignment");

  return withFieldContext(db, ctx, async (tx) => {
    const assignmentRows = await tx.execute(sql`
      select fa.id,
             fa.status,
             fa.note,
             fa.corrects_assignment_id,
             corr.reason as correction_reason,
             c.id as campaign_id,
             c.name as campaign_name,
             p.id as parcel_id,
             p.parcel_code,
             p.sector_label,
             p.chainage_m,
             v.id as version_id,
             v.version_label,
             st.name as template_name,
             st.delivery_ordinal as template_delivery_ordinal,
             fv.id as open_visit_id,
             fv.status as visit_status,
             fv.started_at,
             fv.completed_at,
             fv.location_outcome,
             ST_Y(fv.location) as latitude,
             ST_X(fv.location) as longitude,
             fv.location_accuracy_m,
             si.id as instance_id,
             si.status as instance_status,
             si.draft_edit_texts
      from app.field_assignment fa
      join app.survey_campaign c on c.tenant_id = fa.tenant_id and c.id = fa.campaign_id
      join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
      join app.survey_template st on st.tenant_id = v.tenant_id and st.id = v.template_id
      join app.parcel p on p.tenant_id = fa.tenant_id and p.id = fa.parcel_id
      left join lateral (
        select fv2.* from app.field_visit fv2
        where fv2.tenant_id = fa.tenant_id and fv2.assignment_id = fa.id
        order by fv2.started_at desc limit 1
      ) fv on true
      left join app.survey_correction corr
        on corr.tenant_id = fa.tenant_id and corr.correction_assignment_id = fa.id
      left join app.survey_instance si
        on si.tenant_id = fa.tenant_id and si.assignment_id = fa.id and si.survey_version_id = v.id
      where fa.tenant_id = ${ctx.tenantId}
        and fa.project_id = ${projectId}
        and fa.id = ${assignmentId}
      limit 1
    `);
    const row = assignmentRows.rows[0] as unknown as
      | {
          id: string;
          status: AssignmentStatus;
          note: string | null;
          corrects_assignment_id: string | null;
          correction_reason: string | null;
          campaign_id: string;
          campaign_name: string;
          parcel_id: string;
          parcel_code: string;
          sector_label: string | null;
          chainage_m: string | null;
          version_id: string;
          version_label: string;
          template_name: string;
          template_delivery_ordinal: number | string | null;
          open_visit_id: string | null;
          visit_status: VisitStatus | null;
          started_at: string | Date | null;
          completed_at: string | Date | null;
          location_outcome: LocationOutcome | null;
          latitude: number | null;
          longitude: number | null;
          location_accuracy_m: string | null;
          instance_id: string | null;
          instance_status: InstanceStatus | null;
          draft_edit_texts: Record<string, string> | null;
        }
      | undefined;
    if (!row) throw new NotFound("field assignment");

    const questions = await loadSurveyQuestions(tx, ctx, row.version_id);
    const answers = row.instance_id
      ? await loadInstanceAnswers(tx, ctx, row.instance_id)
      : ({} as Record<string, AnswerView>);
    const sketches = row.instance_id ? await loadSketches(tx, ctx, row.instance_id) : [];

    return {
      assignment: {
        id: row.id,
        status: row.status,
        campaignId: row.campaign_id,
        campaignName: row.campaign_name,
        parcelId: row.parcel_id,
        parcelCode: row.parcel_code,
        sectorLabel: row.sector_label,
        chainageM: row.chainage_m === null ? null : Number(row.chainage_m),
        note: row.note,
        surveyVersionId: row.version_id,
        surveyVersionLabel: row.version_label,
        surveyTemplateName: row.template_name,
        surveyTemplateDeliveryOrdinal:
          row.template_delivery_ordinal === null ? null : Number(row.template_delivery_ordinal),
        openVisitId: row.open_visit_id,
        visitStatus: row.visit_status,
        instanceId: row.instance_id,
        instanceStatus: row.instance_status,
        correctsAssignmentId: row.corrects_assignment_id,
        correctionReason: row.correction_reason,
      },
      questions,
      answers,
      editTexts: row.draft_edit_texts ?? {},
      sketches,
      visit:
        row.open_visit_id && row.visit_status && row.started_at
          ? {
              id: row.open_visit_id,
              status: row.visit_status,
              startedAt: new Date(row.started_at),
              completedAt: row.completed_at === null ? null : new Date(row.completed_at),
              locationOutcome: row.location_outcome ?? "not_attempted",
              latitude: row.latitude,
              longitude: row.longitude,
              accuracyM: row.location_accuracy_m === null ? null : Number(row.location_accuracy_m),
            }
          : null,
    };
  });
}

/**
 * Los croquis de una ficha, bajo la política de fila de `field_media`.
 *
 * No lleva `join` a la visita ni a la captura suelta: el croquis nombra la **instancia**, y por eso
 * el vínculo sobrevive a una suelta que pasa a predio temporal y luego a definitivo — lo que cambia
 * en ese recorrido es el destino de la captura, no la ficha que se llenó.
 */
async function loadSketches(
  tx: DbTx,
  ctx: RequestContext,
  instanceId: string,
): Promise<ReadonlyArray<AssignmentSketch>> {
  const rows = (
    await tx.execute(sql`
      select fm.id, fm.section, fm.source, fm.captured_at,
             so.original_filename, so.mime_type, so.size_bytes
        from app.field_media fm
        left join app.stored_object so on so.tenant_id = fm.tenant_id and so.id = fm.stored_object_id
       where fm.tenant_id = ${ctx.tenantId} and fm.survey_instance_id = ${instanceId}
         and fm.kind = 'sketch'
       order by fm.captured_at
    `)
  ).rows as unknown as Array<{
    id: string;
    section: string | null;
    source: string | null;
    captured_at: string;
    original_filename: string | null;
    mime_type: string | null;
    size_bytes: string | number | null;
  }>;
  return rows.map((row) => ({
    id: row.id,
    section: row.section ?? "",
    source: row.source,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
    capturedAt: new Date(row.captured_at),
  }));
}

/** The questionnaire definition of one version, in deterministic order. */
export async function loadSurveyQuestions(
  tx: DbTx,
  ctx: RequestContext,
  versionId: string,
): Promise<ReadonlyArray<SurveyQuestionView>> {
  /*
   * The questionnaire, plus whatever languages it was published in (ADR-029).
   *
   * `q.prompt` is the canonical `es-EC` wording and `translations` is everything else, keyed by
   * locale. A version published before the product became bilingual simply has an empty object,
   * and every caller behaves exactly as it did — which is why no data had to be migrated.
   */
  const rows = await tx.execute(sql`
    select q.id, q.code, q.ordinal, q.type, q.prompt, q.help_text, q.required, q.sensitivity,
           q.section, q.constraints, q.applies_when, q.catalog, q.counts_as_evaluation,
           coalesce(
             json_agg(distinct
               jsonb_build_object('id', o.id, 'code', o.code, 'label', o.label, 'ordinal', o.ordinal)
             ) filter (where o.id is not null),
             '[]'
           ) as options,
           coalesce(
             (select jsonb_object_agg(qt.locale,
                       jsonb_build_object('prompt', qt.prompt, 'helpText', qt.help_text,
                                         'section', qt.section))
                from app.survey_question_translation qt
               where qt.tenant_id = q.tenant_id and qt.question_id = q.id),
             '{}'::jsonb
           ) as translations,
           coalesce(
             (select jsonb_object_agg(x.locale, x.labels)
                from (
                  select ot.locale, jsonb_object_agg(o2.code, ot.label) as labels
                    from app.survey_option_translation ot
                    join app.survey_option o2
                      on o2.tenant_id = ot.tenant_id and o2.id = ot.option_id
                   where ot.tenant_id = q.tenant_id and o2.question_id = q.id
                   group by ot.locale
                ) x),
             '{}'::jsonb
           ) as option_translations
    from app.survey_question q
    left join app.survey_option o on o.tenant_id = q.tenant_id and o.question_id = q.id
    where q.tenant_id = ${ctx.tenantId} and q.version_id = ${versionId}
    group by q.id, q.tenant_id, q.code, q.ordinal, q.type, q.prompt, q.help_text, q.required,
             q.sensitivity, q.section, q.constraints, q.applies_when, q.catalog,
             q.counts_as_evaluation
    order by q.ordinal
  `);
  return (
    rows.rows as unknown as ReadonlyArray<{
      id: string;
      code: string;
      ordinal: number;
      type: QuestionType;
      prompt: string;
      help_text: string | null;
      required: boolean;
      sensitivity: QuestionSensitivity;
      section: string | null;
      constraints: QuestionConstraints | null;
      applies_when: QuestionApplicability | null;
      counts_as_evaluation: boolean;
      catalog: QuestionCatalog | null;
      options: ReadonlyArray<{ id: string; code: string; label: string; ordinal: number }>;
      translations: Record<
        string,
        { prompt: string; helpText: string | null; section: string | null }
      >;
      option_translations: Record<string, Record<string, string>>;
    }>
  ).map((row) => ({
    id: row.id,
    code: row.code,
    ordinal: row.ordinal,
    type: row.type,
    prompt: row.prompt,
    helpText: row.help_text,
    required: row.required,
    sensitivity: row.sensitivity,
    section: row.section,
    constraints: row.constraints ?? null,
    appliesWhen: row.applies_when ?? null,
    countsAsEvaluation: row.counts_as_evaluation === true,
    catalog: row.catalog ?? null,
    options: [...row.options].sort((a, b) => a.ordinal - b.ordinal),
    translations: row.translations,
    optionTranslations: row.option_translations,
  }));
}

/**
 * Exported because `submitSurveyInstance` needs it to tell a retry from a different capture: the
 * stored answers have to be read back in the same shape the device sent, so the two can be
 * compared by content (`answerContentIdentity`).
 */
export async function loadInstanceAnswers(
  tx: DbTx,
  ctx: RequestContext,
  instanceId: string,
  options: {
    /**
     * No leer el valor personal, ni siquiera cuando la política lo permitiría (ADR-059 §3).
     *
     * Existe para la exportación de quien tiene `pii.read` y **no** `pii.export`. La alternativa
     * —leerlo y tacharlo después— deja el valor en memoria y a un `JSON.stringify` de distancia de
     * una traza, un registro o una respuesta HTTP. Al quitar el `left join`, el cascarón de la
     * respuesta personal queda con todas sus columnas en NULL y la rama de abajo lo nombra
     * `reserved`, que es exactamente lo que hay que decir: hay respuesta y aquí no se lee.
     */
    readonly withholdPersonalValues?: boolean;
  } = {},
): Promise<Record<string, AnswerView>> {
  /*
   * The value of an answer to a personal question is **not in `app.survey_answer`** (TD-137,
   * ADR-056): that row keeps the shell — the id, the question, the instance — with every value
   * column NULL, and the value itself is a row in `pii.survey_answer_value`.
   *
   * So the two are coalesced here, and the `left join` is the authorization. It is a plain join on
   * a table under row level security: when the caller may read personal values — their own
   * capture, or `pii.read` — the row is there and the value resolves; when they may not, the join
   * finds nothing and the answer is simply absent from the map. Nothing is filtered in TypeScript,
   * nothing is blanked after the fact, and a read model that forgot to check a permission is not a
   * read model that leaked a name.
   *
   * `coalesce` rather than a branch on `sensitivity`, because the trigger guarantees at most one of
   * the two is ever non-NULL for a given column: a personal answer has no value in `app`, and a
   * non-personal one has no row in `pii`.
   */
  const rows = await tx.execute(sql`
    select q.code,
           q.type,
           q.sensitivity,
           coalesce(a.text_value, p.text_value) as text_value,
           coalesce(a.number_value, p.number_value) as number_value,
           coalesce(a.boolean_value, p.boolean_value) as boolean_value,
           coalesce(a.date_value, p.date_value) as date_value,
           coalesce(o.code, po.code) as option_code,
           coalesce(
             json_agg(mo.code order by mo.ordinal) filter (where mo.code is not null), '[]'
           ) as option_codes
    from app.survey_answer a
    join app.survey_question q on q.tenant_id = a.tenant_id and q.id = a.question_id
    ${
      options.withholdPersonalValues
        ? sql`left join (select null::uuid as tenant_id, null::uuid as answer_id,
                                null::text as text_value, null::numeric as number_value,
                                null::boolean as boolean_value, null::date as date_value,
                                null::uuid as option_id) p
                on p.tenant_id = a.tenant_id and p.answer_id = a.id`
        : sql`left join pii.survey_answer_value p on p.tenant_id = a.tenant_id and p.answer_id = a.id`
    }
    left join app.survey_option o on o.tenant_id = a.tenant_id and o.id = a.option_id
    left join app.survey_option po on po.tenant_id = a.tenant_id and po.id = p.option_id
    left join app.survey_answer_option sao
      on sao.tenant_id = a.tenant_id and sao.answer_id = a.id
    left join app.survey_option mo on mo.tenant_id = a.tenant_id and mo.id = sao.option_id
    where a.tenant_id = ${ctx.tenantId} and a.instance_id = ${instanceId}
    group by q.code, q.type, q.sensitivity, coalesce(a.text_value, p.text_value),
             coalesce(a.number_value, p.number_value),
             coalesce(a.boolean_value, p.boolean_value),
             coalesce(a.date_value, p.date_value), coalesce(o.code, po.code)
  `);

  const answers: Record<string, AnswerView> = {};
  for (const raw of rows.rows as unknown as ReadonlyArray<{
    code: string;
    type: QuestionType;
    sensitivity: string;
    text_value: string | null;
    number_value: string | null;
    boolean_value: boolean | null;
    date_value: string | null;
    option_code: string | null;
    option_codes: ReadonlyArray<string>;
  }>) {
    /*
     * La fila existe y el valor no se resolvió. Para una pregunta personal eso significa que el
     * `left join` sobre `pii.survey_answer_value` no encontró nada — es decir, que quien lee no
     * puede ver el valor — y no que nadie contestara: el cascarón sólo se escribe cuando hay
     * respuesta (ADR-056). Para una pregunta no personal la única causa es una respuesta en blanco,
     * y ésa sigue ausente del mapa como siempre.
     *
     * `MULTI_CHOICE` queda fuera a propósito: una pregunta personal de opción múltiple no tiene
     * destino y la base la rechaza en el momento de capturarla (`PersonalAnswerHasNoDestination`),
     * así que una lista vacía aquí es una lista vacía y no un valor reservado.
     */
    if (raw.sensitivity !== "NON_PERSONAL" && raw.type !== "MULTI_CHOICE") {
      const sinValor =
        raw.text_value === null &&
        raw.number_value === null &&
        raw.boolean_value === null &&
        raw.date_value === null &&
        raw.option_code === null;
      if (sinValor) {
        answers[raw.code] = { kind: "reserved" };
        continue;
      }
    }
    switch (raw.type) {
      case "SHORT_TEXT":
      case "LONG_TEXT":
        if (raw.text_value !== null) answers[raw.code] = { kind: "text", value: raw.text_value };
        break;
      case "INTEGER":
      case "DECIMAL":
        if (raw.number_value !== null) {
          answers[raw.code] = { kind: "number", value: Number(raw.number_value) };
        }
        break;
      case "BOOLEAN":
        if (raw.boolean_value !== null) {
          answers[raw.code] = { kind: "boolean", value: raw.boolean_value };
        }
        break;
      case "DATE":
        if (raw.date_value !== null) answers[raw.code] = { kind: "date", value: raw.date_value };
        break;
      case "SINGLE_CHOICE":
        if (raw.option_code !== null) {
          answers[raw.code] = { kind: "option", optionCode: raw.option_code };
        }
        break;
      case "MULTI_CHOICE":
        answers[raw.code] = { kind: "options", optionCodes: raw.option_codes };
        break;
    }
  }
  return answers;
}

/**
 * Las respuestas comparables, y la negativa a comparar lo que no se puede leer.
 *
 * `sameAnswerContent` decide si un reenvío es un reintento o una entrevista distinta. Un valor
 * `reserved` (TD-183) no es ni una cosa ni la otra: es *hay respuesta y no la puedo leer*, y
 * afirmar sobre ella que coincide o que difiere sería inventarse la comparación.
 *
 * Así que esta función devuelve `null` en cuanto encuentra uno, y quien la llama refusa — la misma
 * dirección que el resto de esta ruta toma cuando no puede verificar: se niega, se nombra el motivo
 * y el aparato **conserva su captura**. Nunca se da por bueno un reintento que no se ha podido
 * comprobar, porque eso respondería *sí, ya la tengo* sobre respuestas que el servidor descartó.
 *
 * En la práctica no ocurre: quien envía es quien capturó, y sus propios valores personales sí los
 * lee. Está escrito igualmente, porque la alternativa es que lo correcto dependa de que esa
 * coincidencia siga siendo cierta.
 */
export function comparableAnswers(
  stored: Record<string, AnswerView>,
): ReadonlyMap<string, Exclude<AnswerView, { kind: "reserved" }>> | null {
  const comparable = new Map<string, Exclude<AnswerView, { kind: "reserved" }>>();
  for (const [code, answer] of Object.entries(stored)) {
    if (answer.kind === "reserved") return null;
    comparable.set(code, answer);
  }
  return comparable;
}

export interface ParcelVisitEntry {
  readonly visitId: string;
  readonly technicianLabel: string;
  readonly status: VisitStatus;
  readonly startedAt: Date;
  readonly completedAt: Date | null;
  readonly locationOutcome: LocationOutcome;
  readonly campaignName: string;
  readonly surveyVersionLabel: string;
  /** The questionnaire by the name the sheet carries, so a technician knows which they are in. */
  readonly surveyTemplateName: string;
  readonly instanceStatus: InstanceStatus | null;
  /**
   * La ficha recibida, para abrirla desde el propio predio (ADR-059 §8).
   *
   * `null` cuando la visita existe y todavía no hay captura: entonces no hay nada que leer y la
   * pantalla no ofrece un enlace que terminaría en 404.
   */
  readonly instanceId: string | null;
  readonly provenanceId: string;
  readonly provenance: ProvenanceFacets;
}

/**
 * The Parcel Workspace's Visits tab.
 *
 * It reports **that** a visit happened and whether a response was submitted — never an answer. A
 * caller without `field.responses.read` sees only their own visits, because the RLS policy says
 * so; the tab is honest either way rather than pretending the parcel has no history.
 */
export async function loadParcelVisits(
  db: Database,
  ctx: RequestContext,
  parcelId: string,
): Promise<ReadonlyArray<ParcelVisitEntry>> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "parcels.read");
  if (ctx.projectId === null) throw new Error("loadParcelVisits requires a project context");
  const projectId = ctx.projectId;

  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute(sql`
      select fv.id as visit_id,
             coalesce(u.name, u.email) as technician_label,
             fv.status,
             fv.started_at,
             fv.completed_at,
             fv.location_outcome,
             fv.provenance_id,
             c.name as campaign_name,
             v.version_label,
             si.status as instance_status
      from app.field_visit fv
      join app.field_assignment fa on fa.tenant_id = fv.tenant_id and fa.id = fv.assignment_id
      join app.survey_campaign c on c.tenant_id = fa.tenant_id and c.id = fa.campaign_id
      join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
      join app.survey_template st on st.tenant_id = v.tenant_id and st.id = v.template_id
      join app."user" u on u.id = fv.technician_user_id
      left join app.survey_instance si
        on si.tenant_id = fv.tenant_id and si.assignment_id = fa.id
      where fv.tenant_id = ${ctx.tenantId}
        and fv.project_id = ${projectId}
        and fa.parcel_id = ${parcelId}
      order by fv.started_at desc
    `);

    const raw = rows.rows as unknown as ReadonlyArray<{
      visit_id: string;
      technician_label: string;
      status: VisitStatus;
      started_at: string | Date;
      completed_at: string | Date | null;
      location_outcome: LocationOutcome;
      provenance_id: string;
      campaign_name: string;
      version_label: string;
      template_name: string;
      instance_status: InstanceStatus | null;
      instance_id: string | null;
    }>;

    const provenance = await loadProvenanceRecords(
      tx,
      ctx,
      raw.map((row) => row.provenance_id),
    );

    return raw.map((row) => {
      const record = provenance.get(row.provenance_id);
      if (!record) throw new Error("provenance record missing for a field visit");
      return {
        visitId: row.visit_id,
        technicianLabel: row.technician_label,
        status: row.status,
        // Coerced rather than cast: a raw `execute` hands timestamps back as the driver sees fit,
        // and a string that a type says is a Date fails only when something calls a Date method.
        startedAt: new Date(row.started_at),
        completedAt: row.completed_at === null ? null : new Date(row.completed_at),
        locationOutcome: row.location_outcome,
        campaignName: row.campaign_name,
        surveyVersionLabel: row.version_label,
        surveyTemplateName: row.template_name,
        instanceStatus: row.instance_status,
        instanceId: row.instance_id ?? null,
        provenanceId: row.provenance_id,
        provenance: facetsOf(record),
      };
    });
  });
}

/**
 * Which campaign *is* the current operation (ADR-026).
 *
 * One definition, consulted by the Command Center's field panel, by Social Intelligence and by the
 * report snapshot, because those three showing three different universes is exactly the failure
 * this exists to prevent. A project accumulates campaigns: an operation that ran and closed is
 * history and stays queryable, but it is not what "pendientes" or a denominator means today.
 *
 * The rule, in order: the **active** campaign; the most recently activated one if somehow there
 * are several; otherwise the most recently created, so a project whose only campaign is a draft
 * still has something to show. Returns `null` for a project with no campaign at all.
 *
 * `surveyVersionId` narrows it to the campaigns that ran on one questionnaire version, which is
 * what a *tabulation* needs: two campaigns on two different versions are already two universes,
 * distinguished by the version (TD-039). The drift this rule exists for is two campaigns on the
 * **same** version, where nothing else would tell them apart.
 */
export interface CurrentCampaign {
  readonly id: string;
  readonly name: string;
  readonly status: CampaignStatus;
}

export async function resolveCurrentCampaign(
  tx: DbTx,
  scope: {
    readonly tenantId: string;
    readonly projectId: string;
    readonly surveyVersionId?: string;
  },
): Promise<CurrentCampaign | null> {
  const rows = await tx.execute(sql`
    select id, name, status
      from app.survey_campaign
     where tenant_id = ${scope.tenantId} and project_id = ${scope.projectId}
       ${scope.surveyVersionId ? sql`and survey_version_id = ${scope.surveyVersionId}` : sql``}
     order by (status = 'ACTIVE') desc, activated_at desc nulls last, created_at desc
     limit 1
  `);
  const row = rows.rows[0] as unknown as
    { id: string; name: string; status: CampaignStatus } | undefined;
  return row ? { id: row.id, name: row.name, status: row.status } : null;
}

export interface FieldProgressSummary {
  readonly campaignId: string;
  readonly campaignName: string;
  /** Which sheet this figure counts. Two instruments are two denominators, never one. */
  readonly instrumentName: string;
  readonly status: CampaignStatus;
  readonly progress: CampaignProgress;
  readonly submittedCount: number;
  readonly provenanceId: string;
  readonly provenance: ProvenanceFacets;
}

/**
 * The Command Center's field panel: counted from the campaign's own assignments, not from a
 * fixture. It is a *separate* observation from the study's historical survey aggregate, and it
 * carries its own provenance so the two can never read as one number.
 */
export async function loadFieldProgress(
  db: Database,
  ctx: RequestContext,
): Promise<FieldProgressSummary | null> {
  const all = await loadFieldProgressByInstrument(db, ctx);
  return all[0] ?? null;
}

/**
 * One progress figure per current instrument, never one summed across them.
 *
 * A project running three delivered sheets has three denominators — the parcels each sheet was
 * handed out for — and adding them would produce a percentage of nothing. The Command Center
 * therefore shows a block per instrument, each counted from its own campaign's assignments.
 */
export async function loadFieldProgressByInstrument(
  db: Database,
  ctx: RequestContext,
): Promise<ReadonlyArray<FieldProgressSummary>> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.read");
  if (ctx.projectId === null) throw new Error("loadFieldProgress requires a project context");

  const overview = await loadFieldOverview(db, ctx);
  /*
   * Progress is about work being done, so this asks for `ACTIVE` and not for `isCurrent`.
   *
   * Since `isCurrent` stopped meaning "the newest when none is active", it also admits drafts —
   * correctly, for a surface that lists the operation. A draft has no assignments, so including it
   * here would add a 0 % bar for a campaign nobody has started, in a figure other projects read as
   * how the field work is going.
   */
  const current = overview.campaigns.filter((campaign) => campaign.status === "ACTIVE");
  return current.map((campaign) => ({
    campaignId: campaign.id,
    campaignName: campaign.name,
    instrumentName: campaign.surveyTemplateName,
    status: campaign.status,
    progress: campaign.progress,
    submittedCount: campaign.submittedCount,
    provenanceId: campaign.provenanceId,
    provenance: campaign.provenance,
  }));
}

/**
 * Where the field work stands, parcel by parcel, for the map to colour by.
 *
 * ## Two states, never merged
 *
 * A parcel has a **cartographic** state — is the geometry trusted — and an **operational** one —
 * has anybody been there. They are different facts about the same object, and the Parcel Explorer
 * draws them as two colourings with two legends rather than one palette that means both. This is
 * the second.
 *
 * ## Why it may be unavailable, and why that is not zero
 *
 * The counts come from `app.field_parcel_progress`, which refuses a caller without `field.read`
 * (migration 0062). That refusal must reach the surface **as a refusal**: a `GIS_SPECIALIST`
 * shown a corridor of grey parcels labelled *sin asignar* would be reading a false map, and
 * nobody doubts a colour. So this returns a state rather than throwing — the rest of the page is
 * cartography the caller is perfectly entitled to — and the surface offers the colouring with the
 * reason it cannot be used.
 *
 * `unavailable` is the honest word for both reasons it can happen: the permission is missing, or
 * the project has no campaign at all. The surface distinguishes them; this does not pretend the
 * second is an error.
 */
export interface ParcelFieldProgress {
  readonly assigned: number;
  readonly submitted: number;
  readonly correctionsOpen: number;
}

export type ParcelFieldProgressView =
  | { readonly available: true; readonly byParcelId: ReadonlyMap<string, ParcelFieldProgress> }
  | { readonly available: false; readonly reason: "permission" | "no_project" };

export async function loadParcelFieldProgress(
  db: Database,
  ctx: RequestContext,
): Promise<ParcelFieldProgressView> {
  if (ctx.projectId === null) return { available: false, reason: "no_project" };
  /*
   * Asked before the query rather than after the refusal: the function raises
   * `insufficient_privilege`, and letting that abort the transaction to learn something the
   * resolved context already knows would make an ordinary, expected outcome look like a fault.
   */
  if (!can(ctx, "field.read")) return { available: false, reason: "permission" };
  const projectId = ctx.projectId;

  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute(sql`
      select parcel_id, assigned, submitted, corrections_open
        from app.field_parcel_progress(${ctx.tenantId}::uuid, ${projectId}::uuid)
    `);
    const byParcelId = new Map<string, ParcelFieldProgress>();
    for (const row of rows.rows as unknown as ReadonlyArray<{
      parcel_id: string;
      assigned: number;
      submitted: number;
      corrections_open: number;
    }>) {
      byParcelId.set(row.parcel_id, {
        assigned: Number(row.assigned),
        submitted: Number(row.submitted),
        correctionsOpen: Number(row.corrections_open),
      });
    }
    return { available: true, byParcelId };
  });
}
