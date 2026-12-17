import { appSchema, fieldSchema, piiSchema, type Database, type DbTx } from "@eia/db";
import {
  answerInputSchema,
  AnswerTypeMismatch,
  assertAssignmentTransition,
  assertCampaignActivatable,
  assertPersonalCaptureAllowed,
  PersonalAnswerHasNoDestination,
  assertCampaignClosable,
  assertInstanceEditable,
  assertLooseCaptureRegimeAllowed,
  DeclaredRegimeDisagreesWithProject,
  requiredCaptureRegime,
  assertSubmissionComplete,
  civilDate,
  deriveFolio,
  looseCaptureContextSchema,
  looseCaptureRegimes,
  mayCaptureLoosely,
  type LooseCaptureContext,
  NotFound,
  PermissionDenied,
  readFieldOfflineMode,
  requireCapability,
  requirePermission,
  validateAnswer,
  visitLocationSchema,
  type AnswerInput,
  type CampaignStatus,
  type CaptureChannel,
  type FieldOfflineMode,
  type InstanceStatus,
  type LocationOutcome,
  type RequestContext,
  type ReviewableQuestion,
  buildTerritoryIndex,
  type SurveyVersionStatus,
  sameAnswerContent,
  SurveyAlreadySubmittedElsewhere,
} from "@eia/domain";
import { EC_TERRITORY } from "@eia/contracts/territory";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { recordAudit } from "../audit/record";
import { applyCorrectionIfAny } from "./corrections";
import { withFieldContext } from "./context";
import { readEffectivePersonalCaptureAuthorization } from "./personal-capture-authorization";
import { lockProjectForOperationChange } from "./project-operation-lock";
import { comparableAnswers, loadInstanceAnswers, loadSurveyQuestions } from "./read-models";

/**
 * FieldFlow mutations.
 *
 * Everything a client sends is a *claim*. The technician id, the project, the assignment's
 * ownership, the survey version and the option codes all arrive from a browser and are all
 * re-resolved here from the verified `RequestContext` and the database. A hidden button is not
 * a security control; neither is a field the form did not render.
 *
 * Three specific protections, because they are the ones that cost real data when missing:
 *
 * - **Assignment ownership is re-checked at mutation time**, not at page load. A technician may
 *   only act on an assignment whose `assignee_user_id` is their own — asserted here and again by
 *   the RLS policy underneath.
 * - **The survey version comes from the campaign**, never from the request. A client cannot answer
 *   v1's questions against v2, or name a draft version.
 * - **Submission is one transaction** and idempotent by a unique key, so a double-tap on a phone
 *   with bad signal produces one response, not two households.
 */

/* ---------------------------------------------------------------------------------------------
 * shared resolution
 * ------------------------------------------------------------------------------------------ */

interface ResolvedAssignment {
  readonly id: string;
  readonly status: "PENDING" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  readonly assigneeUserId: string;
  readonly campaignId: string;
  readonly campaignStatus: CampaignStatus;
  readonly parcelId: string;
  readonly surveyVersionId: string;
  readonly surveyVersionStatus: SurveyVersionStatus;
}

/**
 * Load an assignment the caller is actually entitled to act on.
 *
 * `NotFound` rather than a denial when it is someone else's: a distinguishable error would confirm
 * the assignment exists, which is exactly what a technician probing ids wants to learn.
 */
async function resolveAssignmentForCapture(
  tx: DbTx,
  ctx: RequestContext,
  assignmentId: string,
): Promise<ResolvedAssignment> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assignmentId)) {
    throw new NotFound("field assignment");
  }
  const rows = await tx.execute(sql`
    select fa.id, fa.status, fa.assignee_user_id, fa.parcel_id,
           c.id as campaign_id, c.status as campaign_status,
           v.id as version_id, v.status as version_status
    from app.field_assignment fa
    join app.survey_campaign c on c.tenant_id = fa.tenant_id and c.id = fa.campaign_id
    join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
    where fa.tenant_id = ${ctx.tenantId}
      and fa.project_id = ${ctx.projectId}
      and fa.id = ${assignmentId}
    limit 1
  `);
  const row = rows.rows[0] as unknown as
    | {
        id: string;
        status: ResolvedAssignment["status"];
        assignee_user_id: string;
        parcel_id: string;
        campaign_id: string;
        campaign_status: CampaignStatus;
        version_id: string;
        version_status: SurveyVersionStatus;
      }
    | undefined;
  if (!row) throw new NotFound("field assignment");

  if (row.assignee_user_id !== ctx.userId) {
    // Re-checked here even though RLS already filtered: two layers, one failure still safe.
    throw new NotFound("field assignment");
  }
  if (row.status === "CANCELLED") {
    throw new NotFound("field assignment");
  }

  return {
    id: row.id,
    status: row.status,
    assigneeUserId: row.assignee_user_id,
    campaignId: row.campaign_id,
    campaignStatus: row.campaign_status,
    parcelId: row.parcel_id,
    surveyVersionId: row.version_id,
    surveyVersionStatus: row.version_status,
  };
}

/**
 * Whether a capture reached us from a browser or from a technician's phone.
 *
 * It is a **parameter of the server-side caller**, never a field of the request: a client that
 * could declare its own channel could declare somebody else's, and the whole point of this value
 * is to say truthfully where the capture came from. `sync.ts` passes `EIA_FIELD_MOBILE` because
 * that route exists only for the device; the web server actions pass `NATIVE_WEB`.
 */
const CAPTURE_WORDS: Readonly<
  Record<
    CaptureChannel,
    { readonly source: string; readonly visitMethod: string; readonly instrumentMethod: string }
  >
> = {
  NATIVE_WEB: {
    source: "el navegador",
    visitMethod:
      "Captura web de EIA Studio; ubicación del navegador cuando el técnico la autoriza.",
    instrumentMethod:
      "Capturada en el canal web de EIA Studio contra una versión publicada del cuestionario.",
  },
  EIA_FIELD_MOBILE: {
    source: "el dispositivo",
    visitMethod:
      "Captura en EIA Field para Android; ubicación del dispositivo cuando el técnico la autoriza.",
    instrumentMethod:
      "Capturada en EIA Field para Android contra una versión publicada del cuestionario.",
  },
};

/** Provenance for anything a technician captures through FieldFlow (gate §14). */
async function createFieldProvenance(
  tx: DbTx,
  ctx: RequestContext,
  input: {
    readonly title: string;
    readonly note: string;
    readonly method: string;
    readonly demo: boolean;
  },
): Promise<string> {
  const id = randomUUID();
  await tx.insert(appSchema.provenanceRecord).values({
    id,
    tenantId: ctx.tenantId,
    projectId: ctx.projectId!,
    // The interaction really is a field-capture workflow; the person and the data are synthetic.
    // Both facts are true at once, and the record says both rather than picking the flattering one.
    regime: input.demo ? "DEMO_SIMULATION" : "LIVE_OPERATIONAL",
    origin: "FIELD_CAPTURE",
    transformations: ["ORIGINAL"],
    granularity: "INDIVIDUAL",
    title: input.title,
    note: input.note,
    method: input.method,
    capturedAt: new Date(),
    validationState: "PENDING",
  });
  return id;
}

/** Whether this project's field data is a demonstration, read from the campaign's provenance. */
async function campaignIsDemo(tx: DbTx, ctx: RequestContext, campaignId: string): Promise<boolean> {
  const rows = await tx.execute(sql`
    select pr.regime
    from app.survey_campaign c
    join app.provenance_record pr on pr.tenant_id = c.tenant_id and pr.id = c.provenance_id
    where c.tenant_id = ${ctx.tenantId} and c.id = ${campaignId}
    limit 1
  `);
  const row = rows.rows[0] as unknown as { regime: string } | undefined;
  return row?.regime === "DEMO_SIMULATION";
}

/* ---------------------------------------------------------------------------------------------
 * campaign activation
 * ------------------------------------------------------------------------------------------ */

export interface CampaignActivation {
  readonly campaignId: string;
  readonly status: CampaignStatus;
  readonly captureChannel: CaptureChannel;
  readonly offlineMode: FieldOfflineMode;
  readonly assignmentCount: number;
}

/**
 * Activate a campaign, which is where D-020 becomes visible.
 *
 * A project whose `field.surveys.offline_mode` is `required` cannot activate a campaign on the
 * native web channel, because that channel has no offline support and pretending otherwise costs
 * a technician a day of work in a valley with no signal. The failure is here, in an office, with a
 * sentence naming the channel and the policy.
 */
export async function activateCampaign(
  db: Database,
  ctx: RequestContext,
  campaignId: string,
  /** Injected so a test can place an authorization's expiry on either side of this instant. */
  now: Date = new Date(),
): Promise<CampaignActivation> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.campaigns.manage");
  if (ctx.projectId === null) throw new Error("activateCampaign requires a project context");
  const projectId = ctx.projectId;

  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute(sql`
      select c.id, c.status, c.capture_channel,
             v.status as version_status, v.template_id,
             (select count(*)::int from app.field_assignment fa
               where fa.tenant_id = c.tenant_id and fa.campaign_id = c.id
                 and fa.status <> 'CANCELLED') as assignment_count,
             (select cfg.value from app.project_configuration cfg
               where cfg.tenant_id = c.tenant_id and cfg.project_id = c.project_id
                 and cfg.key = 'field.surveys.offline_mode') as offline_mode,
             pr.regime::text as regime,
             (select count(*)::int from app.survey_question q
               where q.tenant_id = c.tenant_id and q.version_id = c.survey_version_id
                 and q.sensitivity <> 'NON_PERSONAL') as personal_question_count
      from app.survey_campaign c
      join app.provenance_record pr on pr.tenant_id = c.tenant_id and pr.id = c.provenance_id
      join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
      where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId} and c.id = ${campaignId}
      limit 1
    `);
    const row = rows.rows[0] as unknown as
      | {
          id: string;
          status: CampaignStatus;
          capture_channel: CaptureChannel;
          version_status: SurveyVersionStatus;
          template_id: string;
          assignment_count: number;
          offline_mode: string | null;
          regime: string;
          personal_question_count: number;
        }
      | undefined;
    if (!row) throw new NotFound("survey campaign");

    const offlineMode = readFieldOfflineMode(row.offline_mode);

    /*
     * One current operation per **instrument** (ADR-026 as amended, 10 dic 2026). Two ACTIVE
     * campaigns over the same questionnaire would give a technician's phone two answers to "what
     * am I working on", and the analytics two denominators for the same corridor — and three
     * different sheets do neither. The other campaign is **not** closed here: superseding one is a
     * decision somebody makes on purpose, through `supersedeOtherCampaigns`, which records what
     * the closed operation carried. Closing it as a side effect of activating another would end
     * field work nobody said to end.
     */
    let otherActiveForSameInstrument: string | null = null;
    if (row.status !== "ACTIVE") {
      /*
       * The lock comes first. `FOR UPDATE` below locks the campaigns it returns, and the case
       * this guard exists for is the one where it returns none: two transactions activating two
       * different drafts of the same questionnaire would each see zero and each write one.
       */
      await lockProjectForOperationChange(tx, ctx.tenantId, projectId);
      const others = await tx.execute<{ id: string; name: string }>(
        sql`select c.id, c.name
              from app.survey_campaign c
              join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
             where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId}
               and c.status = 'ACTIVE' and c.id <> ${campaignId}
               and v.template_id = ${row.template_id}`,
      );
      otherActiveForSameInstrument = (others.rows ?? [])[0]?.name ?? null;
    }

    /*
     * La puerta de TD-137, y está aquí porque aquí es donde el trabajo de campo empieza.
     *
     * Las tres fichas oficiales piden nombres, C. I./RUC, teléfono y dirección domiciliaria, y el
     * producto escribe esas respuestas en `app.survey_answer` como cualquier otra: la marca
     * `sensitivity` es hoy una etiqueta y no un destino. Mientras no exista ese destino, una
     * campaña identificable no se activa — ni por un coordinador, ni por un propietario.
     *
     * Antes que la otra comprobación a propósito: si una campaña no debe existir, el motivo que
     * se lee no es que le falten asignaciones.
     */
    assertPersonalCaptureAllowed({
      regime: row.regime,
      personalQuestionCount: row.personal_question_count,
      /*
       * Leída dentro de esta transacción, no antes (ADR-057, migración 0084): la respuesta es la
       * que rige en el instante en que la campaña pasa a ACTIVE, y una autorización retirada entre
       * la lectura y la escritura no deja pasar nada.
       */
      authorization: await readEffectivePersonalCaptureAuthorization(
        tx,
        ctx.tenantId,
        projectId,
        now,
      ),
      at: now,
    });

    // Throws CampaignNotActivatable or OfflineCaptureUnsupported, both with a readable message.
    assertCampaignActivatable({
      status: row.status,
      surveyVersionStatus: row.version_status,
      assignmentCount: row.assignment_count,
      captureChannel: row.capture_channel,
      offlineMode,
      otherActiveForSameInstrument,
    });

    await tx
      .update(fieldSchema.surveyCampaign)
      .set({
        status: "ACTIVE",
        activatedAt: new Date(),
        offlineModeAtActivation: offlineMode,
      })
      .where(
        and(
          eq(fieldSchema.surveyCampaign.tenantId, ctx.tenantId),
          eq(fieldSchema.surveyCampaign.id, campaignId),
        ),
      );

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.campaign.activated",
        objectKind: "survey_campaign",
        objectId: campaignId,
        // Counts and policy, never a respondent or an answer.
        details: {
          captureChannel: row.capture_channel,
          offlineMode,
          assignmentCount: row.assignment_count,
        },
      },
    );

    return {
      campaignId,
      status: "ACTIVE" as const,
      captureChannel: row.capture_channel,
      offlineMode,
      assignmentCount: row.assignment_count,
    };
  });
}

export interface CampaignClosure {
  readonly campaignId: string;
  readonly status: CampaignStatus;
  readonly closedAt: Date;
  /** What the campaign carried when it closed — the record of an operation, not a target. */
  readonly assignmentCount: number;
  readonly submittedCount: number;
}

/**
 * Close a campaign: it stops being the current operation and keeps everything it did (ADR-026).
 *
 * Nothing is deleted, nothing is cancelled and no response is touched. The assignments, visits and
 * submitted answers stay exactly as they are, and the counts returned here are a record of what
 * the campaign carried at the moment it closed.
 *
 * This is the transition that makes the tempting alternative unnecessary. When the parcels a
 * campaign should cover change after field work exists, the operation that happened is closed and
 * a new one is opened; the old campaign is never rewritten to match a newer plan.
 */
export async function closeCampaign(
  db: Database,
  ctx: RequestContext,
  campaignId: string,
): Promise<CampaignClosure> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.campaigns.manage");
  if (ctx.projectId === null) throw new Error("closeCampaign requires a project context");
  const projectId = ctx.projectId;

  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute(sql`
      select c.id, c.status,
             (select count(*)::int from app.field_assignment fa
               where fa.tenant_id = c.tenant_id and fa.campaign_id = c.id) as assignment_count,
             (select count(*)::int from app.survey_instance si
                join app.field_assignment fa2
                  on fa2.tenant_id = si.tenant_id and fa2.id = si.assignment_id
               where si.tenant_id = c.tenant_id and fa2.campaign_id = c.id
                 and si.status = 'SUBMITTED') as submitted_count
        from app.survey_campaign c
       where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId} and c.id = ${campaignId}
       limit 1
    `);
    const row = rows.rows[0] as unknown as
      | { id: string; status: CampaignStatus; assignment_count: number; submitted_count: number }
      | undefined;
    if (!row) throw new NotFound("survey campaign");

    assertCampaignClosable({ status: row.status });

    const closedAt = new Date();
    await tx
      .update(fieldSchema.surveyCampaign)
      .set({ status: "CLOSED", closedAt })
      .where(
        and(
          eq(fieldSchema.surveyCampaign.tenantId, ctx.tenantId),
          eq(fieldSchema.surveyCampaign.id, campaignId),
        ),
      );

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.campaign.closed",
        objectKind: "survey_campaign",
        objectId: campaignId,
        // Counts, never a respondent or an answer.
        details: {
          assignmentCount: row.assignment_count,
          submittedCount: row.submitted_count,
        },
      },
    );

    return {
      campaignId,
      status: "CLOSED" as const,
      closedAt,
      assignmentCount: row.assignment_count,
      submittedCount: row.submitted_count,
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * visits
 * ------------------------------------------------------------------------------------------ */

export const startVisitInputSchema = z
  .object({
    assignmentId: z.string().uuid(),
    location: visitLocationSchema.nullable(),
    locationOutcome: z.enum(["captured", "denied", "unavailable", "not_attempted"]),
  })
  .strict();
export type StartVisitInput = z.infer<typeof startVisitInputSchema>;

export interface VisitResult {
  readonly visitId: string;
  readonly assignmentId: string;
  readonly status: "IN_PROGRESS" | "COMPLETED";
  readonly locationOutcome: LocationOutcome;
}

/**
 * Begin a visit, optionally recording where the technician was.
 *
 * Idempotent by intent: an assignment that already has an open visit returns that visit rather
 * than starting a second one, so a double-tap or a back-button does not fragment one field event
 * into two. Coordinates are validated, never trusted — a client can send anything — and a refused
 * or failed location is recorded as *why* rather than as a fabricated point.
 */
export async function startVisit(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
  channel: CaptureChannel,
): Promise<VisitResult> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.capture");
  if (ctx.projectId === null) throw new Error("startVisit requires a project context");
  const projectId = ctx.projectId;
  const input = startVisitInputSchema.parse(raw);

  if (input.location !== null && input.locationOutcome !== "captured") {
    throw new z.ZodError([
      {
        code: "custom",
        path: ["locationOutcome"],
        message: "a location was supplied but the outcome does not say it was captured",
      },
    ]);
  }

  return withFieldContext(db, ctx, async (tx) => {
    /*
     * The lock before the read, and it is the same lock the coordinator's own acts take.
     *
     * *Dejar el predio sin responsable* (ADR-047) checks that no sheet of the parcel carries a
     * visit, a response or a photograph, and then cancels every live sheet. Starting a visit is
     * the act that makes the first of those true, and the two used to overlap: READ COMMITTED
     * showed this transaction the row **as it was before** the coordinator's uncommitted
     * `CANCELLED`, so the assignment read as PENDING, a visit was written against it, and the
     * `PENDING → IN_PROGRESS` update then waited for the coordinator's commit and brought a
     * cancelled assignment back to life — with a visit on it that the release had just certified
     * did not exist.
     *
     * Serializing the two is enough, and it is enough for all three kinds of evidence rather than
     * only for visits: a draft, a submitted response and a photograph all require a visit that
     * this function created, so once this is behind the lock the release's own re-read — which it
     * does after taking the lock — can no longer be overtaken. Commands arrive one at a time
     * (`processWorkSyncCommands`), so what is serialized is one short transaction per capture.
     */
    await lockProjectForOperationChange(tx, ctx.tenantId, projectId);

    /* Read **after** the lock, so a release that was in flight has either finished or not begun. */
    const assignment = await resolveAssignmentForCapture(tx, ctx, input.assignmentId);
    if (assignment.campaignStatus !== "ACTIVE") {
      throw new PermissionDenied({
        role: ctx.projectRole ?? ctx.tenantRole,
        restrictedData: "field.capture",
      });
    }

    const open = await tx.execute(sql`
      select id, status, location_outcome from app.field_visit
      where tenant_id = ${ctx.tenantId} and assignment_id = ${assignment.id}
        and status = 'IN_PROGRESS'
      order by started_at desc limit 1
    `);
    const existing = open.rows[0] as unknown as
      { id: string; status: "IN_PROGRESS"; location_outcome: LocationOutcome } | undefined;
    if (existing) {
      return {
        visitId: existing.id,
        assignmentId: assignment.id,
        status: existing.status,
        locationOutcome: existing.location_outcome,
      };
    }

    const demo = await campaignIsDemo(tx, ctx, assignment.campaignId);
    const words = CAPTURE_WORDS[channel];
    const provenanceId = await createFieldProvenance(tx, ctx, {
      title: "Visita de campo",
      note:
        "Evento de campo registrado por el técnico asignado. La ubicación, cuando existe, es la " +
        `que reportó ${words.source}; nunca se inventa una.`,
      method: words.visitMethod,
      demo,
    });

    const visitId = randomUUID();
    await tx.execute(sql`
      insert into app.field_visit
        (id, tenant_id, project_id, assignment_id, technician_user_id, status, started_at,
         location, location_accuracy_m, location_captured_at, location_outcome, provenance_id)
      values (
        ${visitId}, ${ctx.tenantId}, ${projectId}, ${assignment.id}, ${ctx.userId},
        'IN_PROGRESS', now(),
        ${
          input.location
            ? sql`ST_SetSRID(ST_MakePoint(${input.location.longitude}, ${input.location.latitude}), 4326)`
            : sql`null`
        },
        ${input.location?.accuracyM ?? null},
        ${input.location?.capturedAt ?? null},
        ${input.locationOutcome},
        ${provenanceId}
      )
    `);

    if (assignment.status === "PENDING") {
      assertAssignmentTransition("PENDING", "IN_PROGRESS");
      await tx
        .update(fieldSchema.fieldAssignment)
        .set({ status: "IN_PROGRESS" })
        .where(
          and(
            eq(fieldSchema.fieldAssignment.tenantId, ctx.tenantId),
            eq(fieldSchema.fieldAssignment.id, assignment.id),
          ),
        );
    }

    return {
      visitId,
      assignmentId: assignment.id,
      status: "IN_PROGRESS" as const,
      locationOutcome: input.locationOutcome,
    };
  });
}

/**
 * Close a visit. Completing an already-completed visit returns it unchanged rather than moving the
 * timestamp, so a retried request cannot rewrite when the work happened.
 */
export async function completeVisit(
  db: Database,
  ctx: RequestContext,
  visitId: string,
): Promise<VisitResult> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.capture");
  if (ctx.projectId === null) throw new Error("completeVisit requires a project context");

  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute(sql`
      select fv.id, fv.status, fv.assignment_id, fv.technician_user_id, fv.location_outcome
      from app.field_visit fv
      where fv.tenant_id = ${ctx.tenantId} and fv.project_id = ${ctx.projectId}
        and fv.id = ${visitId}
      limit 1
    `);
    const row = rows.rows[0] as unknown as
      | {
          id: string;
          status: "IN_PROGRESS" | "COMPLETED";
          assignment_id: string;
          technician_user_id: string;
          location_outcome: LocationOutcome;
        }
      | undefined;
    if (!row || row.technician_user_id !== ctx.userId) throw new NotFound("field visit");

    if (row.status === "COMPLETED") {
      return {
        visitId: row.id,
        assignmentId: row.assignment_id,
        status: row.status,
        locationOutcome: row.location_outcome,
      };
    }

    await tx
      .update(fieldSchema.fieldVisit)
      .set({ status: "COMPLETED", completedAt: new Date() })
      .where(
        and(
          eq(fieldSchema.fieldVisit.tenantId, ctx.tenantId),
          eq(fieldSchema.fieldVisit.id, visitId),
        ),
      );

    return {
      visitId: row.id,
      assignmentId: row.assignment_id,
      status: "COMPLETED" as const,
      locationOutcome: row.location_outcome,
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * responses
 * ------------------------------------------------------------------------------------------ */

export const answerMapSchema = z.record(z.string().min(1).max(40), answerInputSchema);

export const saveDraftInputSchema = z
  .object({
    assignmentId: z.string().uuid(),
    visitId: z.string().uuid().nullable(),
    answers: answerMapSchema,
    /**
     * What the technician literally typed, per question (matrix defect D2).
     *
     * The same shape, the same bounds and the same rule as the loose draft's: stored verbatim and
     * **never promoted to an answer**. Optional, because a caller that sends none is saying
     * nothing about the raw text rather than clearing it.
     */
    editTexts: z.record(z.string().min(1).max(60), z.string().max(200)).optional(),
  })
  .strict();
export type SaveDraftInput = z.infer<typeof saveDraftInputSchema>;

export interface InstanceResult {
  readonly instanceId: string;
  readonly assignmentId: string;
  readonly status: InstanceStatus;
  readonly surveyVersionId: string;
  /** True when the call found the work already done rather than doing it. */
  readonly alreadySubmitted: boolean;
  /**
   * Questions whose answer did **not** fit the question and was therefore not stored, on a draft
   * save (matrix defect D3). Empty on a submission, which refuses rather than selects.
   *
   * The caller is expected to say so. A draft that reported success while dropping an answer would
   * be the worst version of this defect: the technician would learn on the next reopen.
   */
  readonly rejectedQuestionCodes?: ReadonlyArray<string>;
}

/**
 * What the server checks a submission against, beyond the definition itself.
 *
 * ## The catalogue
 *
 * A territorial answer is a **code**, and a code is only right in relation to its parent: a
 * four-digit canton belongs to exactly one province, and to no other. Until this existed the server ran
 * `reviewSubmission` with no lookup at all, so the whole `catalog_*` family of rules — unknown
 * code, missing parent, parent mismatch — was skipped, and a sheet naming a canton of another
 * province was accepted and stored. The device checks it; a device is not the authority.
 *
 * The edition is the one this deployment ships (`@eia/contracts/territory`), which is also the one
 * the Field Pack sends, so the phone and the server read the same list.
 *
 * ## Today
 *
 * `maxDateIsToday` needs a day, and the server's day is UTC. Ecuador is UTC-5, so between 19:00
 * and midnight local the server's "today" is already tomorrow, and a visit dated tomorrow would be
 * accepted as though it had happened. The project's own calendar decides, not the host's.
 */
const TERRITORY_INDEX = buildTerritoryIndex(EC_TERRITORY);

/**
 * Minutes to add to UTC to read Ecuador's civil date. The country keeps no daylight saving, so one
 * number holds all year. It lives here, in the layer that knows which country the deployment
 * operates in, and not in `@eia/domain`, which does the arithmetic and knows no country.
 */
export const PROJECT_UTC_OFFSET_MINUTES = -300;

/** Ecuador's civil date: the calendar the sheet is dated on, not the host's. */
export function projectToday(now: Date = new Date()): string {
  return civilDate(now, PROJECT_UTC_OFFSET_MINUTES);
}

function serverReviewOptions(): { today: string; territory: typeof TERRITORY_INDEX.lookup } {
  return { today: projectToday(), territory: TERRITORY_INDEX.lookup };
}

/**
 * The questions of one version, in the shape the checks actually need.
 *
 * Every field a rule reads travels with the definition — the condition, the constraints, the
 * catalogue and whether the question counts as a finding — because the server runs the *same*
 * `reviewSubmission` the phone and the browser run, and a field dropped here is a rule the server
 * silently stops applying. It did: until this function carried `appliesWhen`, a question whose
 * condition was false was still *required* on the server, so a sheet the device had declared
 * complete was refused with `these required questions have no answer`, naming a question the
 * product itself had just said did not apply. The technician could not resolve that from the
 * device, and waiting did not help (observed on staging, 10 December 2026; TD-147).
 */
async function questionsFor(
  tx: DbTx,
  ctx: RequestContext,
  versionId: string,
): Promise<{
  definitions: ReadonlyArray<ReviewableQuestion>;
  optionIdByCode: Map<string, string>;
  questionIdByCode: Map<string, string>;
}> {
  const views = await loadSurveyQuestions(tx, ctx, versionId);
  const optionIdByCode = new Map<string, string>();
  const questionIdByCode = new Map<string, string>();
  const definitions = views.map((view) => {
    questionIdByCode.set(view.code, view.id);
    for (const option of view.options) optionIdByCode.set(`${view.code}:${option.code}`, option.id);
    return {
      code: view.code,
      ordinal: view.ordinal,
      type: view.type,
      prompt: view.prompt,
      helpText: view.helpText,
      required: view.required,
      sensitivity: view.sensitivity,
      section: view.section,
      constraints: view.constraints,
      appliesWhen: view.appliesWhen,
      catalog: view.catalog,
      countsAsEvaluation: view.countsAsEvaluation,
      options: view.options.map((option) => ({
        code: option.code,
        label: option.label,
        ordinal: option.ordinal,
      })),
    } satisfies ReviewableQuestion;
  });
  return { definitions, optionIdByCode, questionIdByCode };
}

/** Replace this instance's answers with what the technician currently has on screen. */
async function writeAnswers(
  tx: DbTx,
  ctx: RequestContext,
  input: {
    instanceId: string;
    answers: ReadonlyMap<string, AnswerInput>;
    definitions: ReadonlyArray<ReviewableQuestion>;
    optionIdByCode: Map<string, string>;
    questionIdByCode: Map<string, string>;
    /**
     * What to do with an answer that does not fit its question.
     *
     * `"throw"` for a submission: a submitted response is a statement, and a statement with a
     * decimal in a whole-number question is not one this product will make.
     *
     * `"collect"` for a draft, and that is matrix defect D3. One unreadable number used to abort
     * the whole save — a technician who typed `1,23.5` in question 40 lost the other thirty-nine
     * answers of that visit and was told, in English, what `INTEGER expects`. A draft is
     * unfinished work by definition; the rest of it is saved, the offending questions come back
     * by code, and the surface says plainly which ones were **not** stored.
     */
    invalid: "throw" | "collect";
  },
): Promise<ReadonlyArray<string>> {
  const byCode = new Map(input.definitions.map((definition) => [definition.code, definition]));
  const rejected: string[] = [];

  // A draft save is the whole form, so the previous set is replaced rather than merged: merging
  // would make a cleared answer indistinguishable from an untouched one.
  await tx.execute(sql`
    delete from app.survey_answer
    where tenant_id = ${ctx.tenantId} and instance_id = ${input.instanceId}
  `);

  for (const [code, answer] of input.answers) {
    const question = byCode.get(code);
    if (!question) continue;
    try {
      validateAnswer(question, answer);
    } catch (error) {
      if (input.invalid === "throw" || !(error instanceof AnswerTypeMismatch)) throw error;
      rejected.push(code);
      continue;
    }
    if (answer.kind === "blank") continue;
    if (answer.kind === "text" && answer.value.trim().length === 0) continue;
    if (answer.kind === "options" && answer.optionCodes.length === 0) continue;

    const questionId = input.questionIdByCode.get(code);
    if (!questionId) continue;
    const answerId = randomUUID();

    /*
     * **Where this value goes is decided by the question, not by the caller** (TD-137, ADR-056).
     *
     * The three official sheets ask for a name, a C. I. or RUC, a telephone number and a home
     * address, and the importer marks those questions `PERSONAL`. Until this routing existed the
     * mark was a label: the product wrote them into `app.survey_answer` like any other answer, and
     * SECURITY.md §10's statement that they live in `pii` was written and not implemented.
     *
     * An answer is **split**. The shell row below keeps the id, the question and the instance with
     * every value column NULL — so *this household answered question 7* stays an ordinary fact a
     * coordinator counts and a denominator rests on — and the value goes to
     * `pii.survey_answer_value`, behind `app.pii_access`. The database refuses the other
     * arrangement by trigger, so this routing cannot be forgotten by a future write path.
     */
    const personal = question.sensitivity !== "NON_PERSONAL";

    /*
     * A personal question with several selections has no protected destination.
     *
     * `app.survey_answer_option` holds what a MULTI_CHOICE answer chose, and there is no `pii`
     * counterpart: no personal question of that kind exists — the thirteen in the official sheets
     * are all short text — and building a second protected table for something nobody could test
     * against a real sheet would be inventing a destination rather than providing one. Refusing is
     * the honest outcome, and the database refuses it too.
     */
    if (personal && answer.kind === "options") {
      throw new PersonalAnswerHasNoDestination(code);
    }

    const stored = {
      textValue: answer.kind === "text" ? answer.value : null,
      numberValue: answer.kind === "number" ? String(answer.value) : null,
      booleanValue: answer.kind === "boolean" ? answer.value : null,
      dateValue: answer.kind === "date" ? answer.value : null,
      optionId:
        answer.kind === "option"
          ? (input.optionIdByCode.get(`${code}:${answer.optionCode}`) ?? null)
          : null,
    };

    await tx.insert(fieldSchema.surveyAnswer).values({
      id: answerId,
      tenantId: ctx.tenantId,
      projectId: ctx.projectId!,
      instanceId: input.instanceId,
      questionId,
      textValue: personal ? null : stored.textValue,
      numberValue: personal ? null : stored.numberValue,
      booleanValue: personal ? null : stored.booleanValue,
      dateValue: personal ? null : stored.dateValue,
      optionId: personal ? null : stored.optionId,
    });

    if (personal) {
      await tx.insert(piiSchema.surveyAnswerPersonalValue).values({
        answerId,
        tenantId: ctx.tenantId,
        projectId: ctx.projectId!,
        instanceId: input.instanceId,
        questionId,
        ...stored,
      });
    }

    if (answer.kind === "options") {
      for (const optionCode of answer.optionCodes) {
        const optionId = input.optionIdByCode.get(`${code}:${optionCode}`);
        if (!optionId) continue;
        await tx.insert(fieldSchema.surveyAnswerOption).values({
          id: randomUUID(),
          tenantId: ctx.tenantId,
          projectId: ctx.projectId!,
          answerId,
          optionId,
        });
      }
    }
  }
  return rejected;
}

/**
 * Save a draft. Required questions are **not** enforced here: a technician saving half a form
 * mid-visit is the normal case, and refusing it would push them to invent values.
 */
export async function saveSurveyDraft(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
  channel: CaptureChannel,
): Promise<InstanceResult> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.capture");
  if (ctx.projectId === null) throw new Error("saveSurveyDraft requires a project context");
  const projectId = ctx.projectId;
  const input = saveDraftInputSchema.parse(raw);

  return withFieldContext(db, ctx, async (tx) => {
    const assignment = await resolveAssignmentForCapture(tx, ctx, input.assignmentId);
    const instance = await ensureInstance(tx, ctx, assignment, input.visitId, projectId, channel);
    assertInstanceEditable(instance.status, instance.id);

    const { definitions, optionIdByCode, questionIdByCode } = await questionsFor(
      tx,
      ctx,
      assignment.surveyVersionId,
    );
    const rejectedAnswers = await writeAnswers(tx, ctx, {
      instanceId: instance.id,
      answers: new Map(Object.entries(input.answers)),
      definitions,
      optionIdByCode,
      questionIdByCode,
      invalid: "collect",
    });
    await saveInstanceEditTexts(tx, ctx, instance.id, input.editTexts);

    return {
      instanceId: instance.id,
      assignmentId: assignment.id,
      status: "IN_PROGRESS" as const,
      surveyVersionId: assignment.surveyVersionId,
      alreadySubmitted: false,
      rejectedQuestionCodes: rejectedAnswers,
    };
  });
}

async function ensureInstance(
  tx: DbTx,
  ctx: RequestContext,
  assignment: ResolvedAssignment,
  visitId: string | null,
  projectId: string,
  channel: CaptureChannel,
): Promise<{ id: string; status: InstanceStatus }> {
  const existing = await tx.execute(sql`
    select id, status from app.survey_instance
    where tenant_id = ${ctx.tenantId}
      and assignment_id = ${assignment.id}
      and survey_version_id = ${assignment.surveyVersionId}
    limit 1
  `);
  const row = existing.rows[0] as unknown as { id: string; status: InstanceStatus } | undefined;
  if (row) return row;

  const demo = await campaignIsDemo(tx, ctx, assignment.campaignId);
  const provenanceId = await createFieldProvenance(tx, ctx, {
    title: "Respuesta de ficha socioeconómica",
    note: demo
      ? "Respuesta individual capturada en el flujo de campo. Los datos son sintéticos de " +
        "demostración; el flujo de captura es real."
      : "Respuesta individual capturada en el flujo de campo.",
    method: CAPTURE_WORDS[channel].instrumentMethod,
    demo,
  });

  const id = randomUUID();
  await tx.insert(fieldSchema.surveyInstance).values({
    id,
    tenantId: ctx.tenantId,
    projectId,
    assignmentId: assignment.id,
    visitId,
    // From the campaign, never from the request: a client cannot choose which questionnaire its
    // answers are interpreted against.
    surveyVersionId: assignment.surveyVersionId,
    respondentUserId: ctx.userId,
    status: "IN_PROGRESS",
    provenanceId,
  });
  return { id, status: "IN_PROGRESS" };
}

export const submitInputSchema = z
  .object({
    assignmentId: z.string().uuid(),
    visitId: z.string().uuid().nullable(),
    answers: answerMapSchema,
  })
  .strict();

/**
 * Submit. One transaction, and idempotent: a response that is already `SUBMITTED` is returned as
 * a result rather than raised as an error, because the caller's intent — "this is submitted" — is
 * already true, and a retried request on a bad connection is the ordinary case.
 *
 * Required questions are enforced here, server-side. Frontend validation is a courtesy.
 */
export async function submitSurveyInstance(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
  channel: CaptureChannel,
): Promise<InstanceResult> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.capture");
  if (ctx.projectId === null) throw new Error("submitSurveyInstance requires a project context");
  const projectId = ctx.projectId;
  const input = submitInputSchema.parse(raw);

  return withFieldContext(db, ctx, async (tx) => {
    const assignment = await resolveAssignmentForCapture(tx, ctx, input.assignmentId);
    const instance = await ensureInstance(tx, ctx, assignment, input.visitId, projectId, channel);

    if (instance.status === "SUBMITTED") {
      /*
       * Already submitted — but *by whom, and saying what?*
       *
       * Returning "already done" here without looking at what arrived was how a second device's
       * interview disappeared. Two phones hold the same assignment, both capture offline, the
       * first syncs and stores a price of 100, the second syncs and sends 250: the instance was
       * already SUBMITTED, so this returned `alreadySubmitted`, the sync layer turned that into
       * `applied` + `SUBMITTED`, and the second technician's screen said *enviada* over answers
       * the server had thrown away. An independent review reproduced exactly that.
       *
       * So the content decides. Identical content is a retry — a phone that never heard the reply
       * to a command it did send — and the honest answer is still *yes, I have it*. Different
       * content is a **different interview**, and this product does not overwrite an accepted
       * answer (invariant 9) nor silently drop one: it refuses, names the reason, and the device
       * keeps its capture for review. Correcting a submitted response is a coordinator's
       * correction assignment (ADR-038), not a second phone winning a race.
       */
      const stored = comparableAnswers(await loadInstanceAnswers(tx, ctx, instance.id));
      const incoming = new Map(Object.entries(input.answers));
      if (stored === null || !sameAnswerContent(stored, incoming)) {
        throw new SurveyAlreadySubmittedElsewhere(instance.id);
      }
      return {
        instanceId: instance.id,
        assignmentId: assignment.id,
        status: instance.status,
        surveyVersionId: assignment.surveyVersionId,
        alreadySubmitted: true,
      };
    }

    const { definitions, optionIdByCode, questionIdByCode } = await questionsFor(
      tx,
      ctx,
      assignment.surveyVersionId,
    );
    const answers = new Map(Object.entries(input.answers));

    // Types, option membership, required-ness, constraints, conditions and the territorial
    // hierarchy — all against the version the campaign names, and the catalogue it ships with.
    assertSubmissionComplete(definitions, answers, serverReviewOptions());

    await writeAnswers(tx, ctx, {
      instanceId: instance.id,
      answers,
      definitions,
      optionIdByCode,
      questionIdByCode,
      invalid: "throw",
    });

    await tx
      .update(fieldSchema.surveyInstance)
      // The draft's raw text goes with the draft: a submitted response has no half-typed number
      // left to preserve, and every answer in it parsed or the submission would have been refused.
      .set({ status: "SUBMITTED", submittedAt: new Date(), draftEditTexts: null })
      .where(
        and(
          eq(fieldSchema.surveyInstance.tenantId, ctx.tenantId),
          eq(fieldSchema.surveyInstance.id, instance.id),
        ),
      );

    if (assignment.status !== "COMPLETED") {
      assertAssignmentTransition(
        assignment.status === "PENDING" ? "PENDING" : "IN_PROGRESS",
        assignment.status === "PENDING" ? "IN_PROGRESS" : "COMPLETED",
      );
      await tx
        .update(fieldSchema.fieldAssignment)
        .set({ status: "COMPLETED", completedAt: new Date() })
        .where(
          and(
            eq(fieldSchema.fieldAssignment.tenantId, ctx.tenantId),
            eq(fieldSchema.fieldAssignment.id, assignment.id),
          ),
        );
    }

    if (input.visitId) {
      await tx.execute(sql`
        update app.field_visit
           set status = 'COMPLETED', completed_at = coalesce(completed_at, now())
         where tenant_id = ${ctx.tenantId} and id = ${input.visitId}
           and technician_user_id = ${ctx.userId} and status = 'IN_PROGRESS'
      `);
    }

    /*
     * If this capture was a correction, it takes effect **now**, in this transaction (ADR-038).
     *
     * Submitting is applying: there is no approval step between the two, and a separate call would
     * open a window in which a response is submitted and not yet effective — which is a window in
     * which two screens disagree about what the study says.
     */
    await applyCorrectionIfAny(tx, ctx, {
      assignmentId: assignment.id,
      instanceId: instance.id,
      projectId,
    });

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.survey.submitted",
        objectKind: "survey_instance",
        objectId: instance.id,
        // Identifiers and counts. Never an answer, and never a respondent's words.
        details: {
          assignmentId: assignment.id,
          surveyVersionId: assignment.surveyVersionId,
          answerCount: answers.size,
        },
      },
    );

    return {
      instanceId: instance.id,
      assignmentId: assignment.id,
      status: "SUBMITTED" as const,
      surveyVersionId: assignment.surveyVersionId,
      alreadySubmitted: false,
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * Capturing before the destination exists (migration 0066)
 * ------------------------------------------------------------------------------------------ */

const createLooseCaptureInputSchema = z
  .object({
    /** Minted on the device at the moment of intent, once, offline. The folio derives from it. */
    captureId: z.string().uuid(),
    surveyVersionId: z.string().uuid(),
    declaredRegime: z.enum(looseCaptureRegimes),
    context: looseCaptureContextSchema.default({}),
  })
  .strict();

export type LooseCaptureResult = {
  readonly captureId: string;
  readonly folio: string;
  readonly surveyVersionId: string;
  readonly alreadyExisted: boolean;
};

/**
 * Open an interview that has no destination yet.
 *
 * Idempotent on `captureId`: a device that retries finds the row it already wrote, with the same
 * folio, rather than opening a second interview. That is the same discipline `commandId` follows,
 * and here it is free — the folio is *derived* from the identifier, so a replay cannot produce a
 * different readable reference for the same capture.
 *
 * Writes **no** assignment, visit, parcel or campaign. There is nowhere in the input for one.
 */
export async function createLooseCapture(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
): Promise<LooseCaptureResult> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.capture");
  if (ctx.projectId === null) throw new Error("createLooseCapture requires a project context");
  const projectId = ctx.projectId;
  const input = createLooseCaptureInputSchema.parse(raw);

  return withFieldContext(db, ctx, async (tx) => {
    /*
     * Refused in the domain, on the path every caller takes, before a single row of the capture is
     * written — and now *with* whatever authorization this project recorded (ADR-057). Inside the
     * transaction rather than before it, so the authorization read is the one in force at the
     * moment the interview is written.
     */
    const authorization = await readEffectivePersonalCaptureAuthorization(
      tx,
      ctx.tenantId,
      projectId,
    );
    assertLooseCaptureRegimeAllowed(input.declaredRegime, authorization);
    /*
     * And the mirror: a device built before the authorization existed declares DEMO_SIMULATION for
     * everything, and accepting that in an authorized project would file a household's answers as a
     * simulation. Refused, not corrected (ADR-057 §5).
     */
    const required = requiredCaptureRegime(authorization, new Date());
    if (input.declaredRegime !== required) {
      throw new DeclaredRegimeDisagreesWithProject(input.declaredRegime, required);
    }

    const existing = await tx.execute(sql`
      select id, folio, survey_version_id
        from app.field_loose_capture
       where tenant_id = ${ctx.tenantId} and id = ${input.captureId}
       limit 1
    `);
    const already = existing.rows[0] as unknown as
      { id: string; folio: string; survey_version_id: string } | undefined;
    if (already) {
      return {
        captureId: already.id,
        folio: already.folio,
        surveyVersionId: already.survey_version_id,
        alreadyExisted: true,
      };
    }

    const version = await tx.execute(sql`
      select v.status, t.retired_at
        from app.survey_version v
        join app.survey_template t on t.tenant_id = v.tenant_id and t.id = v.template_id
       where v.tenant_id = ${ctx.tenantId} and v.id = ${input.surveyVersionId} limit 1
    `);
    const versionRow = version.rows[0] as unknown as
      { status: SurveyVersionStatus; retired_at: Date | string | null } | undefined;
    if (!versionRow) throw new NotFound("survey version");
    /*
     * The server-side refusal migration 0085 exists for: a direct request that tries to open a
     * new capture of a retired instrument. The selectors no longer offer it, but a phone holding
     * a pack from before the retirement still has its version id, and "it is not on the menu any
     * more" is not a control.
     */
    if (
      !mayCaptureLoosely({
        surveyVersion: { status: versionRow.status },
        instrument: {
          retiredAt: versionRow.retired_at === null ? null : new Date(versionRow.retired_at),
        },
      })
    ) {
      /*
       * Two refusals, two reasons, and saying the wrong one is worse than saying nothing. A
       * published version of a retired instrument was answered with *"a loose capture answers a
       * published questionnaire"* — which the caller can see is false, because the version it
       * named **is** published. Somebody reading that looks for a publication problem that does
       * not exist instead of asking coordination why the sheet left the operation.
       */
      throw new PermissionDenied({
        role: ctx.projectRole,
        restrictedData:
          versionRow.retired_at === null
            ? "a loose capture answers a published questionnaire"
            : "this questionnaire was retired from the operation and is no longer captured",
      });
    }

    const folio = deriveFolio(input.captureId);
    const provenanceId = await createFieldProvenance(tx, ctx, {
      title: `Entrevista ${folio}`,
      note:
        "Capturada sin predio, campaña ni asignación: la entrevista ocurrió antes de que existiera " +
        "su destino territorial. El vínculo, si llega, es un registro aparte.",
      method: "Captura directa en EIA Field contra una versión publicada del cuestionario.",
      demo: input.declaredRegime === "DEMO_SIMULATION",
    });

    await tx.insert(fieldSchema.fieldLooseCapture).values({
      id: input.captureId,
      tenantId: ctx.tenantId,
      projectId,
      folio,
      surveyVersionId: input.surveyVersionId,
      capturedByUserId: ctx.userId,
      placeReference: input.context.placeReference ?? null,
      communityLabel: input.context.communityLabel ?? null,
      suggestedRoadLabel: input.context.suggestedRoadLabel ?? null,
      occurredOn: input.context.occurredOn ?? null,
      notes: input.context.notes ?? null,
      provenanceId,
    });

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.loose_capture.opened",
        objectKind: "field_loose_capture",
        objectId: input.captureId,
        // The folio and the questionnaire. Never the place, the community or a note: those are
        // what somebody wrote about where they were, and the row holds them under RLS already.
        details: { folio, surveyVersionId: input.surveyVersionId },
      },
    );

    return {
      captureId: input.captureId,
      folio,
      surveyVersionId: input.surveyVersionId,
      alreadyExisted: false,
    };
  });
}

/** The capture, read for a caller who must be allowed to write to it. */
async function resolveOwnLooseCapture(
  tx: DbTx,
  ctx: RequestContext,
  captureId: string,
): Promise<{ id: string; surveyVersionId: string; folio: string }> {
  const rows = await tx.execute(sql`
    select id, survey_version_id, folio, captured_by_user_id
      from app.field_loose_capture
     where tenant_id = ${ctx.tenantId} and project_id = ${ctx.projectId} and id = ${captureId}
     limit 1
  `);
  const row = rows.rows[0] as unknown as
    | { id: string; survey_version_id: string; folio: string; captured_by_user_id: string }
    | undefined;
  // 404 rather than a denial, for the reason ADR-016 gives: a distinguishable error would confirm
  // the row exists, which is what somebody editing identifiers wants to learn.
  if (!row) throw new NotFound("loose capture");
  if (row.captured_by_user_id !== ctx.userId) throw new NotFound("loose capture");
  return { id: row.id, surveyVersionId: row.survey_version_id, folio: row.folio };
}

/** The response row anchored to a loose capture, created once and found on every retry. */
async function ensureLooseInstance(
  tx: DbTx,
  ctx: RequestContext,
  capture: { id: string; surveyVersionId: string },
  projectId: string,
  channel: CaptureChannel,
): Promise<{ id: string; status: InstanceStatus }> {
  const existing = await tx.execute(sql`
    select id, status from app.survey_instance
     where tenant_id = ${ctx.tenantId} and loose_capture_id = ${capture.id} limit 1
  `);
  const found = existing.rows[0] as unknown as { id: string; status: InstanceStatus } | undefined;
  if (found) return found;

  const provenanceId = await createFieldProvenance(tx, ctx, {
    title: "Respuestas de una entrevista sin predio",
    note: `Respuestas de la entrevista ${capture.id}, capturadas por el canal ${channel}.`,
    method: "Respuestas tipadas contra la versión publicada que la entrevista declara.",
    demo: await looseCaptureIsDemo(tx, ctx, capture.id),
  });
  const id = randomUUID();
  await tx.insert(fieldSchema.surveyInstance).values({
    id,
    tenantId: ctx.tenantId,
    projectId,
    assignmentId: null,
    looseCaptureId: capture.id,
    visitId: null,
    surveyVersionId: capture.surveyVersionId,
    respondentUserId: ctx.userId,
    status: "IN_PROGRESS",
    provenanceId,
  });
  return { id, status: "IN_PROGRESS" };
}

/** The regime of a loose capture, read from its own provenance rather than from a campaign. */
async function looseCaptureIsDemo(
  tx: DbTx,
  ctx: RequestContext,
  captureId: string,
): Promise<boolean> {
  const rows = await tx.execute(sql`
    select pr.regime
      from app.field_loose_capture c
      join app.provenance_record pr on pr.tenant_id = c.tenant_id and pr.id = c.provenance_id
     where c.tenant_id = ${ctx.tenantId} and c.id = ${captureId}
     limit 1
  `);
  const row = rows.rows[0] as unknown as { regime: string } | undefined;
  return row?.regime === "DEMO_SIMULATION";
}

const looseAnswersInputSchema = z
  .object({
    captureId: z.string().uuid(),
    context: looseCaptureContextSchema.optional(),
    answers: z.record(z.string(), answerInputSchema),
    /**
     * What the technician literally typed, per question, while the draft is open.
     *
     * The audited defect: the device kept the raw numeric text only in screen state and persisted
     * the *interpreted* answer, so `"1,23.5"` and `"-"` came back blank on reopen and `"15,"`
     * became `"15"`. Stored verbatim, bounded, and **never promoted to a final answer** — a value
     * that does not parse stays an edit text and the question stays unanswered.
     */
    editTexts: z.record(z.string().min(1).max(60), z.string().max(200)).optional(),
  })
  .strict();

/**
 * Store what the technician typed, verbatim, for an open draft.
 *
 * Whole-value rather than merged per key: the device sends the state of the form it is looking at,
 * and merging would resurrect a value the person deleted.
 */
/**
 * Store what the technician typed, verbatim, for an open response against an assignment.
 *
 * Whole-value rather than merged per key, for the reason `saveLooseEditTexts` gives: the client
 * sends the state of the form it is looking at, and merging would resurrect a value somebody
 * deleted. A submission clears it, because a submitted response has no draft left to keep.
 */
async function saveInstanceEditTexts(
  tx: DbTx,
  ctx: RequestContext,
  instanceId: string,
  editTexts: Record<string, string> | undefined | null,
): Promise<void> {
  if (editTexts === undefined) return;
  const value = editTexts === null ? null : JSON.stringify(editTexts);
  await tx.execute(sql`
    update app.survey_instance
       set draft_edit_texts = ${value}::jsonb
     where tenant_id = ${ctx.tenantId} and id = ${instanceId}
  `);
}

async function saveLooseEditTexts(
  tx: DbTx,
  ctx: RequestContext,
  captureId: string,
  editTexts: Record<string, string> | undefined,
): Promise<void> {
  if (editTexts === undefined) return;
  await tx.execute(sql`
    update app.field_loose_capture
       set draft_edit_texts = ${JSON.stringify(editTexts)}::jsonb
     where tenant_id = ${ctx.tenantId} and id = ${captureId}
  `);
}

/** Correct the field notes of an open draft. Identity and authorship are frozen by trigger. */
async function updateLooseContext(
  tx: DbTx,
  ctx: RequestContext,
  captureId: string,
  context: LooseCaptureContext,
): Promise<void> {
  await tx.execute(sql`
    update app.field_loose_capture
       set place_reference = ${context.placeReference ?? null},
           community_label = ${context.communityLabel ?? null},
           suggested_road_label = ${context.suggestedRoadLabel ?? null},
           occurred_on = ${context.occurredOn ?? null},
           notes = ${context.notes ?? null}
     where tenant_id = ${ctx.tenantId} and id = ${captureId}
  `);
}

/**
 * Save a loose draft. Required questions are not enforced, for the same reason the assigned path
 * gives: a technician saving half a form is the normal case, and refusing it invites invented values.
 */
export async function saveLooseSurveyDraft(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
  channel: CaptureChannel,
): Promise<{
  instanceId: string;
  captureId: string;
  folio: string;
  status: InstanceStatus;
  /** Questions whose answer did not fit and was not stored. See `InstanceResult` (D3). */
  rejectedQuestionCodes: ReadonlyArray<string>;
}> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.capture");
  if (ctx.projectId === null) throw new Error("saveLooseSurveyDraft requires a project context");
  const projectId = ctx.projectId;
  const input = looseAnswersInputSchema.parse(raw);

  return withFieldContext(db, ctx, async (tx) => {
    const capture = await resolveOwnLooseCapture(tx, ctx, input.captureId);
    const instance = await ensureLooseInstance(tx, ctx, capture, projectId, channel);
    assertInstanceEditable(instance.status, instance.id);
    if (input.context) await updateLooseContext(tx, ctx, capture.id, input.context);
    await saveLooseEditTexts(tx, ctx, capture.id, input.editTexts);

    const { definitions, optionIdByCode, questionIdByCode } = await questionsFor(
      tx,
      ctx,
      capture.surveyVersionId,
    );
    const rejectedLooseAnswers = await writeAnswers(tx, ctx, {
      instanceId: instance.id,
      answers: new Map(Object.entries(input.answers)),
      definitions,
      optionIdByCode,
      questionIdByCode,
      invalid: "collect",
    });

    return {
      instanceId: instance.id,
      captureId: capture.id,
      folio: capture.folio,
      status: "IN_PROGRESS" as const,
      rejectedQuestionCodes: rejectedLooseAnswers,
    };
  });
}

/**
 * Submit a loose interview.
 *
 * It completes **no visit and no assignment**, because it has neither: a `CHECK` refuses a loose
 * response that names a visit at all. That is what keeps an assembly interview from ever reading as
 * evidence that somebody went to a house.
 */
export async function submitLooseSurvey(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
  channel: CaptureChannel,
): Promise<{
  instanceId: string;
  captureId: string;
  folio: string;
  status: InstanceStatus;
  alreadySubmitted: boolean;
}> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.capture");
  if (ctx.projectId === null) throw new Error("submitLooseSurvey requires a project context");
  const projectId = ctx.projectId;
  const input = looseAnswersInputSchema.parse(raw);

  return withFieldContext(db, ctx, async (tx) => {
    const capture = await resolveOwnLooseCapture(tx, ctx, input.captureId);
    const instance = await ensureLooseInstance(tx, ctx, capture, projectId, channel);

    if (instance.status === "SUBMITTED") {
      /*
       * Already submitted — but *saying what?*
       *
       * The same defect the assigned path carried and closed: returning «already done» without
       * looking at what arrived turns a second, **different** interview into a confirmation. The
       * sync layer answers `applied` + `SUBMITTED`, the technician's screen reads *enviada*, and
       * the answers the server threw away are the ones on that screen. It is the ordinary shape of
       * two devices holding one folio, or of a re-captured interview sent on a second window of
       * signal.
       *
       * So the content decides. Identical content is a retry of a command whose reply was lost,
       * and *yes, I have it* is the honest answer. Different content is a different interview: it
       * is refused, named, and kept on the device for review, because an accepted answer is never
       * overwritten (invariant 9) and never silently dropped.
       */
      const stored = comparableAnswers(await loadInstanceAnswers(tx, ctx, instance.id));
      if (stored === null || !sameAnswerContent(stored, new Map(Object.entries(input.answers)))) {
        throw new SurveyAlreadySubmittedElsewhere(instance.id);
      }
      return {
        instanceId: instance.id,
        captureId: capture.id,
        folio: capture.folio,
        status: instance.status,
        alreadySubmitted: true,
      };
    }
    if (input.context) await updateLooseContext(tx, ctx, capture.id, input.context);
    await saveLooseEditTexts(tx, ctx, capture.id, input.editTexts);

    const { definitions, optionIdByCode, questionIdByCode } = await questionsFor(
      tx,
      ctx,
      capture.surveyVersionId,
    );
    const answers = new Map(Object.entries(input.answers));
    assertSubmissionComplete(definitions, answers, serverReviewOptions());
    await writeAnswers(tx, ctx, {
      instanceId: instance.id,
      answers,
      definitions,
      optionIdByCode,
      questionIdByCode,
      invalid: "throw",
    });

    await tx
      .update(fieldSchema.surveyInstance)
      // The draft's raw text goes with the draft: a submitted response has no half-typed number
      // left to preserve, and every answer in it parsed or the submission would have been refused.
      .set({ status: "SUBMITTED", submittedAt: new Date(), draftEditTexts: null })
      .where(
        and(
          eq(fieldSchema.surveyInstance.tenantId, ctx.tenantId),
          eq(fieldSchema.surveyInstance.id, instance.id),
        ),
      );

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.loose_capture.submitted",
        objectKind: "field_loose_capture",
        objectId: capture.id,
        details: { folio: capture.folio, answerCount: answers.size },
      },
    );

    return {
      instanceId: instance.id,
      captureId: capture.id,
      folio: capture.folio,
      status: "SUBMITTED" as const,
      alreadySubmitted: false,
    };
  });
}
