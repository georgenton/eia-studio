import { randomUUID } from "node:crypto";

import { appSchema, fieldSchema, type DbTx, type Database } from "@eia/db";
import {
  assertAssignmentReassignable,
  assertAssignmentReleasable,
  assertCampaignActivatable,
  assertPersonalCaptureAllowed,
  can,
  CAPTURE_REGIMES,
  InvalidInput,
  NotFound,
  readFieldOfflineMode,
  requireCapability,
  requirePermission,
  resolveCaptureRegime,
  resolveFichaState,
  resolveInstrument,
  resolveParcelHold,
  type CaptureChannel,
  type CaptureRegime,
  type FichaState,
  type FieldOfflineMode,
  type InstrumentBlocked,
  type InstrumentPlan,
  type ParcelHold,
  type RequestContext,
  type SurveyVersionStatus,
} from "@eia/domain";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { recordAudit } from "../audit/record";
import { withFieldContext } from "./context";
import { ownerReferenceValue } from "./field-pack";
import { readEffectivePersonalCaptureAuthorization } from "./personal-capture-authorization";
import { captureRoleList } from "./capture-roles";
import { lockProjectForOperationChange } from "./project-operation-lock";
import { instrumentDeliveryOrder, operationalInstrument } from "./instrument-order";

/**
 * «Abro el predio 1, lo asigno una vez a una sola persona, y esa persona encuentra el predio 1 con
 * sus tres encuestas.»
 *
 * One operation for what the product used to make three. `assignParcel` (see `assignments.ts`) is
 * still the narrow act it always was — one parcel into one campaign — and it stays, because
 * correcting one sheet's assignment without touching the other two is a real thing to want. This
 * file adds the act people actually perform.
 *
 * ## The four decisions this file is
 *
 * **One transaction, or none of it.** Three assignments are one decision, so a failure on the
 * third leaves zero rather than two. Everything below happens inside one `withFieldContext`
 * transaction, after `lockProjectForOperationChange`, so two coordinators pressing at once
 * serialise and the second reads what the first committed instead of racing it.
 *
 * **The version is named, never guessed.** `resolveInstrument` in `@eia/domain` takes the version
 * from the campaign that is already the sheet's operation, or from the sheet's single published
 * version when there is exactly one; two published versions and no campaign is a refusal, because
 * «the latest» is an ordering and an ordering is not a decision (ADR-037).
 *
 * **Nothing is overwritten.** A parcel already somebody else's, or carrying a visit, a draft, a
 * submitted response or a photograph, comes back as an outcome the surface renders as a decision.
 * Not an exception, because both answers belong to a person; not a silent reassignment, because
 * that would attribute one technician's work to another.
 *
 * **Assigning creates nothing else.** No survey instance, no visit, no media container, no answer.
 * A ficha that is available and not started is not a synchronisation debt, and three empty
 * interviews per parcel would be 510 rows asserting that work began which did not.
 */

/* ---------------------------------------------------------------------------------------------
 * What the operator sees before deciding
 * ------------------------------------------------------------------------------------------ */

/** A parcel as the «Asignar técnico» panel shows it: where it is, and whose it is. */
export interface ParcelAssignmentCandidate {
  readonly parcelId: string;
  readonly parcelCode: string;
  readonly sectorLabel: string | null;
  /** Metres along the corridor, as text so the surface formats an abscissa (`2+840`). */
  readonly chainageM: string | null;
  readonly side: string;
  /** The current responsible person, if the parcel already has one. */
  readonly currentAssigneeName: string | null;
  readonly currentAssigneeMembershipId: string | null;
  /** True once a visit, a response or a photograph exists against the parcel. */
  readonly workStarted: boolean;
  /** The parcel's own extent, so the panel can show it on the map. Null without geometry. */
  readonly bounds: readonly [number, number, number, number] | null;
  readonly geometry: unknown | null;
  /**
   * The owner this project's cartography names for the code (ADR-062, ADR-064).
   *
   * Two absences again, and they are different: `null` is *the caller may not read it*, which is
   * what the row-level policy of migration 0089 returns for somebody without
   * `field.assignments.manage`; `{ value: null }` is *the delivered file names nobody*. A single
   * null would make "not for you" and "nobody" the same cell on a coordinator's board.
   */
  readonly ownerReference: {
    readonly value: string | null;
    readonly sourceLabel: string;
  } | null;
}

export interface ParcelAssignmentPlan {
  /** The road the parcels front onto, when the project has an alignment. */
  readonly alignmentLabel: string | null;
  readonly parcels: ReadonlyArray<ParcelAssignmentCandidate>;
  /** The sheets that will become available, each with the exact version it will name. */
  readonly instruments: ReadonlyArray<InstrumentPlan>;
  /** The sheets that cannot be handed out, each with the reason and nothing written. */
  readonly blocked: ReadonlyArray<InstrumentBlocked>;
  /** True when activating the plan's draft campaigns is this caller's to do. */
  readonly callerMayActivate: boolean;
  /**
   * The regime this project's existing campaigns already carry, or null when they say nothing.
   *
   * Null means either no campaign exists or the project's campaigns disagree, and in both cases a
   * campaign this operation has to open needs somebody to declare what it is (ADR-046).
   */
  readonly projectRegime: CaptureRegime | null;
  /** True when pressing would open a campaign and nothing in the project says what regime it is. */
  readonly regimeDeclarationRequired: boolean;
}

/**
 * Everything the panel needs, before anything is written.
 *
 * Read with `field.assignments.manage` rather than `field.read`: it names who currently holds each
 * parcel, which is the question only somebody deciding assignments has business asking.
 */
export async function loadParcelAssignmentPlan(
  db: Database,
  ctx: RequestContext,
  parcelIds: ReadonlyArray<string>,
): Promise<ParcelAssignmentPlan> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = requireProject(ctx);
  const ids = parcelIdsSchema.parse(parcelIds);
  const mayOpenCampaign = can(ctx, "field.campaigns.manage");

  return withFieldContext(db, ctx, async (tx) => {
    const instruments = await readInstruments(tx, ctx.tenantId, projectId, mayOpenCampaign);
    const parcels = await readCandidates(tx, ctx.tenantId, projectId, ids);
    const regimes = await readCampaignRegimes(tx, ctx.tenantId, projectId);
    const alignment = await tx.execute<{ label: string }>(sql`
      select a.label
        from app.alignment a
        join app.spatial_dataset_version v
          on v.tenant_id = a.tenant_id and v.id = a.dataset_version_id and v.is_active
       where a.tenant_id = ${ctx.tenantId} and a.project_id = ${projectId}
       limit 1
    `);

    const settled = resolveCaptureRegime({ declared: null, projectRegimes: [...regimes.values()] });
    const wouldOpen = instruments.plans.some((plan) => plan.campaignId === null);

    return {
      alignmentLabel: alignment.rows[0]?.label ?? null,
      parcels,
      instruments: instruments.plans,
      blocked: instruments.blocked,
      callerMayActivate: mayOpenCampaign,
      projectRegime: settled.kind === "regime" ? settled.regime : null,
      regimeDeclarationRequired: wouldOpen && settled.kind !== "regime",
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * The operation
 * ------------------------------------------------------------------------------------------ */

/**
 * 400 is above the pilot corridor's 170 and far below anything that would make one transaction a
 * problem. A bound exists because an unbounded list is an unbounded transaction.
 */
const parcelIdsSchema = z.array(z.uuid()).min(1).max(400);

export const assignParcelToTechnicianInputSchema = z
  .object({
    parcelIds: parcelIdsSchema,
    /** A membership of this project. Never a user id: `assignments.ts` says why at length. */
    assigneeMembershipId: z.uuid(),
    note: z.string().max(300).nullable().default(null),
    /**
     * What the campaigns this operation may have to open **are** — a rehearsal or a real
     * operation (ADR-046).
     *
     * Optional, and consulted only when a campaign has to be opened and the project's existing
     * campaigns do not already say. There is no default in either direction: see
     * `resolveCaptureRegime`.
     */
    declaredRegime: z.enum(CAPTURE_REGIMES).nullable().default(null),
    /**
     * Whether this operation should also **activate** the draft campaigns it hands work out of.
     *
     * Default `true`, which is what every existing caller does and what a coordinator handing out
     * work in an operation already running wants. Set `false` to prepare the board and leave
     * activating as a separate, verifiable step.
     *
     * It exists because activation happens **in this transaction**. A coordinator holding
     * `field.campaigns.manage` who presses while activation is refused — a questionnaire with
     * personal questions and no capture authorization on record (ADR-055, ADR-057) — loses the
     * whole hand-out, assignments included, while a `FIELD_GIS_COORDINATOR` doing exactly the same
     * thing keeps it, because not holding the permission is the only way to not try. Two people
     * with legitimate roles got different outcomes from one action, and the difference was a
     * permission neither of them was exercising on purpose.
     *
     * The answer is to make it a decision rather than a side effect of who pressed. Nothing is
     * weakened: activation still checks everything it checked, and a caller without
     * `field.campaigns.manage` still cannot activate by passing `true`.
     */
    activateNow: z.boolean().default(true),
  })
  .strict();
export type AssignParcelToTechnicianInput = z.input<typeof assignParcelToTechnicianInputSchema>;

/** One sheet of one parcel, after the write. */
export interface GrantedAccess {
  readonly parcelId: string;
  readonly parcelCode: string;
  readonly templateKey: string;
  readonly templateName: string;
  readonly surveyVersionId: string;
  readonly surveyVersionLabel: string;
  readonly campaignId: string;
  readonly assignmentId: string;
  /** True when the assignment already existed and was left exactly as it was. */
  readonly reused: boolean;
}

export type AssignParcelToTechnicianOutcome =
  | {
      readonly kind: "assigned";
      readonly assigneeMembershipId: string;
      readonly assigneeName: string | null;
      readonly instruments: ReadonlyArray<InstrumentPlan>;
      readonly accesses: ReadonlyArray<GrantedAccess>;
      readonly created: number;
      readonly reused: number;
      /** Campaigns opened by this operation because the sheet had none. */
      readonly openedCampaignIds: ReadonlyArray<string>;
      /** Campaigns this operation activated, all of them in the same commit or none. */
      readonly activatedCampaignIds: ReadonlyArray<string>;
      /**
       * Campaigns still `DRAFT` afterwards — because this caller does not hold
       * `field.campaigns.manage`, or because they asked for the board to be prepared without
       * activating (`activateNow: false`).
       *
       * Said out loud either way: until somebody activates them no phone downloads anything, and
       * silence there would look like a product that lost the work.
       */
      readonly awaitingActivationCampaignIds: ReadonlyArray<string>;
    }
  /** A sheet of the project cannot be handed out. Nothing was written. */
  | { readonly kind: "instruments-not-ready"; readonly blocked: ReadonlyArray<InstrumentBlocked> }
  /** The project has no questionnaire at all. Nothing was written. */
  | { readonly kind: "no-instruments" }
  /**
   * A campaign would have to be opened and nothing says what it is. Nothing was written.
   *
   * `projectRegime` is non-null only in the `disagrees` case: the caller declared one thing and
   * this project's campaigns already say another, which is a sentence rather than a silent
   * override.
   */
  | {
      readonly kind: "regime-not-declared";
      readonly declared: CaptureRegime | null;
      readonly projectRegime: CaptureRegime | null;
      readonly sheets: ReadonlyArray<string>;
    }
  /** One or more parcels are somebody's already, or carry work. Nothing was written. */
  | { readonly kind: "parcels-held"; readonly held: ReadonlyArray<ParcelHoldWithCode> };

export interface ParcelHoldWithCode extends ParcelHold {
  readonly parcelCode: string;
}

/**
 * Assign parcels to one technician, for every sheet the project asks.
 *
 * Returns an outcome rather than throwing for the three refusals a person can act on; throws for
 * the ones they cannot (no permission, a parcel of another project, an unknown membership).
 */
export async function assignParcelToTechnician(
  db: Database,
  ctx: RequestContext,
  raw: AssignParcelToTechnicianInput,
): Promise<AssignParcelToTechnicianOutcome> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = requireProject(ctx);
  const input = assignParcelToTechnicianInputSchema.parse(raw);
  /*
   * Opening a campaign and activating one are `field.campaigns.manage`, which a SOCIAL_SPECIALIST
   * does not hold (TENANCY.md §3.1). It is read as a fact about the caller rather than required,
   * so a specialist can still assign the sheets whose campaigns a coordinator already opened —
   * and is told, in the outcome, what is left for the coordinator to do.
   */
  const mayManageCampaigns = can(ctx, "field.campaigns.manage");
  // Activating is the caller's permission **and** the caller's choice. Either one says no.
  const activating = mayManageCampaigns && input.activateNow;
  const parcelIds = [...new Set(input.parcelIds)];

  return withFieldContext(db, ctx, async (tx) => {
    // Before anything is read. Two coordinators pressing at once would otherwise both see no
    // campaign for a sheet and both open one, and neither index nor trigger refuses two DRAFTs.
    await lockProjectForOperationChange(tx, ctx.tenantId, projectId);

    const assignee = await readTechnician(tx, ctx.tenantId, projectId, input.assigneeMembershipId);
    const candidates = await readCandidates(tx, ctx.tenantId, projectId, parcelIds);
    if (candidates.length !== parcelIds.length) throw new NotFound("parcel");
    const codeOf = new Map(candidates.map((p) => [p.parcelId, p.parcelCode]));

    const instruments = await readInstruments(tx, ctx.tenantId, projectId, mayManageCampaigns);
    if (instruments.plans.length === 0 && instruments.blocked.length === 0) {
      return { kind: "no-instruments" as const };
    }
    /*
     * One blocked sheet refuses the whole operation, and names it. The alternative — assign the
     * two that are ready — produces a parcel a technician opens expecting three fichas and finds
     * two, with nothing on any screen saying which is missing or why.
     */
    if (instruments.blocked.length > 0) {
      return { kind: "instruments-not-ready" as const, blocked: instruments.blocked };
    }

    /* ---- is every parcel free to hand over? ------------------------------------------------ */

    const live = await readLiveAssignments(tx, ctx.tenantId, projectId, parcelIds);
    const held: ParcelHoldWithCode[] = [];
    for (const parcelId of parcelIds) {
      const hold = resolveParcelHold(
        { parcelId, liveAssignments: live.get(parcelId) ?? [] },
        assignee.membershipId,
      );
      if (hold !== null) held.push({ ...hold, parcelCode: codeOf.get(parcelId) ?? "" });
    }
    if (held.length > 0) return { kind: "parcels-held" as const, held };

    /* ---- the sheets that still need a campaign ---------------------------------------------- */

    /*
     * What a campaign opened here **is**, read before anything is written.
     *
     * `regimes` is the project's own declaration: the regime each of its campaigns carries. A
     * campaign this operation opens takes the caller's declaration, or the one the project's
     * campaigns already agree on, and otherwise nothing is written at all — never a hardcoded
     * `LIVE_OPERATIONAL`, which is what turned the first click on a rehearsal base into live
     * operational rows, and never «no rows yet, therefore a rehearsal» (ADR-046).
     */
    const regimes = await readCampaignRegimes(tx, ctx.tenantId, projectId);
    const toOpen = instruments.plans.filter((plan) => plan.campaignId === null);
    const resolution = resolveCaptureRegime({
      declared: input.declaredRegime,
      projectRegimes: [...regimes.values()],
    });
    /*
     * Two refusals, and the second one matters even when no campaign has to be opened: a caller
     * who declared *this is the real survey* while the campaigns the work would go into are
     * declared a rehearsal has been told something false, and assigning anyway would silently
     * override their statement rather than answer it.
     */
    const undeclared = toOpen.length > 0 && resolution.kind === "undeclared";
    if (undeclared || resolution.kind === "disagrees") {
      return {
        kind: "regime-not-declared" as const,
        declared: input.declaredRegime,
        projectRegime: resolution.kind === "disagrees" ? resolution.projectRegime : null,
        sheets: toOpen.map((plan) => plan.templateName),
      };
    }
    const openingRegime: CaptureRegime | null =
      resolution.kind === "regime" ? resolution.regime : null;

    const openedCampaignIds: string[] = [];
    const plans: InstrumentPlan[] = [];
    for (const plan of instruments.plans) {
      if (plan.campaignId !== null) {
        plans.push(plan);
        continue;
      }
      if (openingRegime === null) throw new Error("a campaign to open with no resolved regime");
      const opened = await openDraftCampaign(tx, ctx, projectId, plan, openingRegime);
      regimes.set(opened.campaignId, openingRegime);
      openedCampaignIds.push(opened.campaignId);
      plans.push({
        ...plan,
        campaignId: opened.campaignId,
        campaignName: opened.name,
        campaignStatus: "DRAFT",
      });
    }

    /* ---- the assignments ------------------------------------------------------------------- */

    const accesses: GrantedAccess[] = [];
    let created = 0;
    let reused = 0;

    for (const parcelId of parcelIds) {
      const alreadyHere = new Map(
        (live.get(parcelId) ?? []).map((a) => [a.campaignId, a.assignmentId]),
      );
      for (const plan of plans) {
        const campaignId = plan.campaignId;
        if (campaignId === null) throw new Error("instrument plan without a campaign");
        const existing = alreadyHere.get(campaignId);
        if (existing !== undefined) {
          // The same person, the same parcel, the same sheet: a second click, not a second
          // operation. Nothing is touched — in particular not a row whose work has begun.
          reused += 1;
          accesses.push(access(parcelId, codeOf, plan, campaignId, existing, true));
          continue;
        }
        /*
         * **Its own campaign's** regime, not the project's. The previous version asked one
         * question of the whole project — «does any campaign of this project carry
         * DEMO_SIMULATION?» — and stamped the answer on every assignment, so an assignment of a
         * live campaign could be written `DEMO_SIMULATION` because a different, simulated
         * campaign existed beside it. A regime is a statement about *this* work.
         */
        const campaignRegime = regimes.get(campaignId);
        if (campaignRegime === undefined) {
          // A campaign of this project with no readable provenance regime. Refusing is the only
          // honest answer: writing a guess here is exactly the defect being closed.
          throw new InvalidInput(
            "this campaign has no declared regime, so the work assigned to it cannot be labelled",
          );
        }
        const assignmentId = await insertAssignment(tx, ctx, {
          projectId,
          campaignId,
          parcelId,
          assignee,
          note: input.note,
          regime: campaignRegime,
        });
        created += 1;
        accesses.push(access(parcelId, codeOf, plan, campaignId, assignmentId, false));
      }
    }

    /* ---- activation, all of it or none of it ------------------------------------------------ */

    const activatedCampaignIds: string[] = [];
    const awaitingActivationCampaignIds: string[] = [];
    for (const plan of plans) {
      const campaignId = plan.campaignId;
      if (campaignId === null || plan.campaignStatus === "ACTIVE") continue;
      if (!activating) {
        awaitingActivationCampaignIds.push(campaignId);
        continue;
      }
      await activateHere(tx, ctx, projectId, campaignId);
      activatedCampaignIds.push(campaignId);
    }

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.parcel.work_assigned",
        objectKind: "project_membership",
        objectId: assignee.membershipId,
        // Counts and identifiers. Never the note, which is free text about a household, and
        // never a parcel owner's name — the product does not hold one on an assignment anyway.
        details: {
          parcels: parcelIds.length,
          instruments: plans.length,
          created,
          reused,
          openedCampaigns: openedCampaignIds.length,
          activatedCampaigns: activatedCampaignIds.length,
          // Zero activations has two causes and the trail should not make them look the same.
          activationRequested: input.activateNow,
          awaitingActivation: awaitingActivationCampaignIds.length,
        },
      },
    );

    return {
      kind: "assigned" as const,
      assigneeMembershipId: assignee.membershipId,
      assigneeName: assignee.name,
      instruments: plans,
      accesses,
      created,
      reused,
      openedCampaignIds,
      activatedCampaignIds,
      awaitingActivationCampaignIds,
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * helpers
 * ------------------------------------------------------------------------------------------ */

/**
 * A validated list of identifiers, as parameters rather than as text in the statement.
 *
 * Every element has already passed `z.uuid()`, so interpolating them would be safe today — and
 * would be the shape of the next query where that is not true. Parameters cost nothing here.
 */
function uuidList(ids: ReadonlyArray<string>): SQL {
  return sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
}

function requireProject(ctx: RequestContext): string {
  if (ctx.projectId === null) throw new InvalidInput("this action needs a project in context");
  return ctx.projectId;
}

function access(
  parcelId: string,
  codeOf: ReadonlyMap<string, string>,
  plan: InstrumentPlan,
  campaignId: string,
  assignmentId: string,
  reused: boolean,
): GrantedAccess {
  return {
    parcelId,
    parcelCode: codeOf.get(parcelId) ?? "",
    templateKey: plan.templateKey,
    templateName: plan.templateName,
    surveyVersionId: plan.surveyVersionId,
    surveyVersionLabel: plan.surveyVersionLabel,
    campaignId,
    assignmentId,
    reused,
  };
}

/**
 * The sheets of this project, each resolved to a plan or to a blocker.
 *
 * The expected set is the project's own `survey_template` rows, because that *is* the project's
 * statement of which sheets it asks — three for the pilot corridor, whatever another study
 * delivers for that one. Nothing here names a questionnaire, a key or a question count: a list of
 * «the official three» in reusable code would be this corridor hardcoded into the product.
 */
async function readInstruments(
  tx: DbTx,
  tenantId: string,
  projectId: string,
  callerMayOpenCampaign: boolean,
): Promise<{ plans: InstrumentPlan[]; blocked: InstrumentBlocked[] }> {
  const templates = await tx.execute<{ id: string; key: string; name: string }>(sql`
    select t.id, t.key, t.name
      from app.survey_template t
     where t.tenant_id = ${tenantId} and t.project_id = ${projectId}
       and ${operationalInstrument("t")}
     order by ${instrumentDeliveryOrder("t")}
  `);
  if ((templates.rows ?? []).length === 0) return { plans: [], blocked: [] };

  const versions = await tx.execute<{
    template_id: string;
    id: string;
    version_label: string;
  }>(sql`
    select template_id, id, version_label
      from app.survey_version
     where tenant_id = ${tenantId} and project_id = ${projectId} and status = 'PUBLISHED'
  `);

  const campaigns = await tx.execute<{
    template_id: string;
    campaign_id: string;
    campaign_name: string;
    status: "DRAFT" | "ACTIVE";
    survey_version_id: string;
    survey_version_label: string;
    survey_version_status: SurveyVersionStatus;
  }>(sql`
    select v.template_id          as template_id,
           c.id                   as campaign_id,
           c.name                 as campaign_name,
           c.status::text         as status,
           c.survey_version_id    as survey_version_id,
           v.version_label        as survey_version_label,
           v.status::text         as survey_version_status
      from app.survey_campaign c
      join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
     where c.tenant_id = ${tenantId} and c.project_id = ${projectId}
       and c.status in ('DRAFT', 'ACTIVE')
  `);

  const plans: InstrumentPlan[] = [];
  const blocked: InstrumentBlocked[] = [];
  for (const template of templates.rows ?? []) {
    const resolution = resolveInstrument({
      templateId: template.id,
      templateKey: template.key,
      templateName: template.name,
      publishedVersions: (versions.rows ?? [])
        .filter((v) => v.template_id === template.id)
        .map((v) => ({ id: v.id, label: v.version_label })),
      openCampaigns: (campaigns.rows ?? [])
        .filter((c) => c.template_id === template.id)
        .map((c) => ({
          campaignId: c.campaign_id,
          campaignName: c.campaign_name,
          status: c.status,
          surveyVersionId: c.survey_version_id,
          surveyVersionLabel: c.survey_version_label,
          surveyVersionStatus: c.survey_version_status,
        })),
      callerMayOpenCampaign,
    });
    if (resolution.kind === "plan") plans.push(resolution.plan);
    else blocked.push(resolution.blocked);
  }
  return { plans, blocked };
}

/** The parcels named, with where they are and whose they currently are. */
async function readCandidates(
  tx: DbTx,
  tenantId: string,
  projectId: string,
  parcelIds: ReadonlyArray<string>,
): Promise<ParcelAssignmentCandidate[]> {
  const rows = await tx.execute<{
    parcel_id: string;
    parcel_code: string;
    sector_label: string | null;
    chainage_m: string | null;
    side: string;
    assignee_membership_id: string | null;
    assignee_name: string | null;
    work_started: boolean;
    geojson: string | null;
    west: number | null;
    south: number | null;
    east: number | null;
    north: number | null;
    owner_value: string | null;
    owner_source: string | null;
  }>(sql`
    with live as (
      select fa.parcel_id,
             fa.assignee_membership_id,
             coalesce(u.name, u.email) as assignee_name,
             (exists (select 1 from app.field_visit fv
                       where fv.tenant_id = fa.tenant_id and fv.assignment_id = fa.id)
              or exists (select 1 from app.survey_instance si
                          where si.tenant_id = fa.tenant_id and si.assignment_id = fa.id)) as work_started
        from app.field_assignment fa
        left join app.project_membership pm
          on pm.tenant_id = fa.tenant_id and pm.id = fa.assignee_membership_id
        left join app.tenant_membership tm
          on tm.tenant_id = pm.tenant_id and tm.id = pm.tenant_membership_id
        left join app."user" u on u.id = tm.user_id
       where fa.tenant_id = ${tenantId} and fa.project_id = ${projectId}
         and fa.corrects_assignment_id is null and fa.status <> 'CANCELLED'
    )
    select p.id                               as parcel_id,
           p.parcel_code                      as parcel_code,
           p.sector_label                     as sector_label,
           p.chainage_m::text                 as chainage_m,
           p.side::text                       as side,
           (select l.assignee_membership_id from live l
             where l.parcel_id = p.id order by l.work_started desc limit 1)
                                              as assignee_membership_id,
           (select l.assignee_name from live l
             where l.parcel_id = p.id order by l.work_started desc limit 1)
                                              as assignee_name,
           coalesce((select bool_or(l.work_started) from live l where l.parcel_id = p.id), false)
                                              as work_started,
           ST_AsGeoJSON(g.geom, 6)            as geojson,
           ST_XMin(ST_Envelope(g.geom))       as west,
           ST_YMin(ST_Envelope(g.geom))       as south,
           ST_XMax(ST_Envelope(g.geom))       as east,
           ST_YMax(ST_Envelope(g.geom))       as north,
           /*
            * El propietario que nombra la cartografía. Es un LEFT JOIN y la política decide: un
            * rol sin field.assignments.manage no recibe la fila y la celda queda vacía, en vez
            * de que la pantalla la recorte después (ADR-062).
            */
           o.raw_value                        as owner_value,
           o.source_label                     as owner_source
      from app.parcel p
      left join app.parcel_geometry g
        on g.tenant_id = p.tenant_id and g.parcel_id = p.id and g.is_active
      left join pii.parcel_owner_reference o
        on o.tenant_id = p.tenant_id and o.project_id = p.project_id
       and o.parcel_id = p.id and o.is_current
     where p.tenant_id = ${tenantId} and p.project_id = ${projectId}
       and p.id in (${uuidList(parcelIds)})
     order by p.chainage_m nulls last, p.parcel_code
  `);

  return (rows.rows ?? []).map((row) => ({
    parcelId: row.parcel_id,
    parcelCode: row.parcel_code,
    sectorLabel: row.sector_label,
    chainageM: row.chainage_m,
    side: row.side,
    currentAssigneeName: row.assignee_name,
    currentAssigneeMembershipId: row.assignee_membership_id,
    workStarted: row.work_started === true,
    bounds:
      row.west !== null && row.south !== null && row.east !== null && row.north !== null
        ? ([row.west, row.south, row.east, row.north] as const)
        : null,
    geometry: row.geojson === null ? null : JSON.parse(row.geojson),
    /*
     * `source_label` es NOT NULL en la tabla, así que su ausencia sólo puede significar que no
     * vino fila: ni el predio la tiene, ni el que lee puede verla. El valor sí puede ser nulo, y
     * eso es el dato — el archivo no nombra a nadie.
     */
    ownerReference:
      row.owner_source === null
        ? null
        : { value: ownerReferenceValue(row.owner_value), sourceLabel: row.owner_source },
  }));
}

/** Every live ordinary assignment of the named parcels, whatever campaign it is in. */
async function readLiveAssignments(
  tx: DbTx,
  tenantId: string,
  projectId: string,
  parcelIds: ReadonlyArray<string>,
): Promise<
  Map<
    string,
    Array<{
      campaignId: string;
      assignmentId: string;
      assigneeMembershipId: string;
      assigneeName: string | null;
      workStarted: boolean;
    }>
  >
> {
  const rows = await tx.execute<{
    parcel_id: string;
    campaign_id: string;
    assignment_id: string;
    assignee_membership_id: string;
    assignee_name: string | null;
    work_started: boolean;
  }>(sql`
    select fa.parcel_id                as parcel_id,
           fa.campaign_id              as campaign_id,
           fa.id                       as assignment_id,
           fa.assignee_membership_id   as assignee_membership_id,
           coalesce(u.name, u.email)   as assignee_name,
           (exists (select 1 from app.field_visit fv
                     where fv.tenant_id = fa.tenant_id and fv.assignment_id = fa.id)
            or exists (select 1 from app.survey_instance si
                        where si.tenant_id = fa.tenant_id and si.assignment_id = fa.id)
            or exists (select 1 from app.field_media fm
                        join app.field_visit fv2
                          on fv2.tenant_id = fm.tenant_id and fv2.id = fm.visit_id
                       where fm.tenant_id = fa.tenant_id and fv2.assignment_id = fa.id))
                                       as work_started
      from app.field_assignment fa
      join app.survey_campaign c on c.tenant_id = fa.tenant_id and c.id = fa.campaign_id
      left join app.project_membership pm
        on pm.tenant_id = fa.tenant_id and pm.id = fa.assignee_membership_id
      left join app.tenant_membership tm
        on tm.tenant_id = pm.tenant_id and tm.id = pm.tenant_membership_id
      left join app."user" u on u.id = tm.user_id
     where fa.tenant_id = ${tenantId} and fa.project_id = ${projectId}
       and fa.corrects_assignment_id is null and fa.status <> 'CANCELLED'
       and c.status <> 'CLOSED'
       and fa.parcel_id in (${uuidList(parcelIds)})
  `);

  const out = new Map<
    string,
    Array<{
      campaignId: string;
      assignmentId: string;
      assigneeMembershipId: string;
      assigneeName: string | null;
      workStarted: boolean;
    }>
  >();
  for (const row of rows.rows ?? []) {
    const list = out.get(row.parcel_id) ?? [];
    list.push({
      campaignId: row.campaign_id,
      assignmentId: row.assignment_id,
      assigneeMembershipId: row.assignee_membership_id,
      assigneeName: row.assignee_name,
      workStarted: row.work_started === true,
    });
    out.set(row.parcel_id, list);
  }
  return out;
}

/**
 * A membership id becomes a person, here and nowhere else.
 *
 * The role is part of the query, so a membership of this project that is not a technician's is
 * simply not found — the same answer a membership of another project gets, which is what stops
 * the form being used to enumerate the team.
 */
async function readTechnician(
  tx: DbTx,
  tenantId: string,
  projectId: string,
  membershipId: string,
): Promise<{ membershipId: string; userId: string; name: string | null }> {
  const rows = await tx.execute<{ id: string; user_id: string; name: string | null }>(sql`
    select pm.id, tm.user_id, coalesce(u.name, u.email) as name
      from app.project_membership pm
      join app.tenant_membership tm
        on tm.tenant_id = pm.tenant_id and tm.id = pm.tenant_membership_id
      join app."user" u on u.id = tm.user_id
     where pm.tenant_id = ${tenantId} and pm.project_id = ${projectId}
       and pm.id = ${membershipId} and pm.status = 'active'
       and pm.role::text in (${captureRoleList})
     limit 1
  `);
  const row = rows.rows[0];
  if (!row) throw new NotFound("field technician membership");
  return { membershipId: row.id, userId: row.user_id, name: row.name };
}

/**
 * What each campaign of this project **is**, keyed by campaign id.
 *
 * One query, every campaign — including closed ones, because a closed campaign is still this
 * project's own statement about what its field work was, and it is what makes «this project runs a
 * rehearsal» readable on a project whose first campaign has ended.
 *
 * This replaces a function that asked the project one boolean question — *does any campaign carry
 * `DEMO_SIMULATION`?* — and stamped the answer on every assignment it wrote. That mixed
 * provenances: a parcel's assignment in a live campaign could be labelled a simulation because a
 * simulated campaign existed somewhere else in the project, and the other way round the moment the
 * question was asked of a plan whose campaigns had not been opened yet. A regime is a statement
 * about one piece of work, so it is read per campaign and used per campaign (ADR-005, ADR-046).
 */
async function readCampaignRegimes(
  tx: DbTx,
  tenantId: string,
  projectId: string,
): Promise<Map<string, CaptureRegime>> {
  const rows = await tx.execute<{ campaign_id: string; regime: string }>(sql`
    select c.id as campaign_id, pr.regime::text as regime
      from app.survey_campaign c
      join app.provenance_record pr on pr.tenant_id = c.tenant_id and pr.id = c.provenance_id
     where c.tenant_id = ${tenantId} and c.project_id = ${projectId}
  `);
  const out = new Map<string, CaptureRegime>();
  for (const row of rows.rows ?? []) {
    // `HISTORICAL_OBSERVED` is not a regime a campaign can be run under, so a row carrying one is
    // left out rather than coerced: an unreadable regime must not become a readable guess.
    if (row.regime === "DEMO_SIMULATION" || row.regime === "LIVE_OPERATIONAL") {
      out.set(row.campaign_id, row.regime);
    }
  }
  return out;
}

async function insertAssignment(
  tx: DbTx,
  ctx: RequestContext,
  args: {
    projectId: string;
    campaignId: string;
    parcelId: string;
    assignee: { membershipId: string; userId: string };
    note: string | null;
    regime: CaptureRegime;
  },
): Promise<string> {
  const provenanceId = randomUUID();
  await tx.insert(appSchema.provenanceRecord).values({
    id: provenanceId,
    tenantId: ctx.tenantId,
    projectId: args.projectId,
    regime: args.regime,
    origin: "FIELD_CAPTURE",
    transformations: ["ORIGINAL"],
    granularity: "INDIVIDUAL",
    title: "Asignación de levantamiento",
    note: "Predio asignado a una persona del equipo de campo desde el escritorio.",
    method:
      "Asignación decidida por una persona autorizada, una vez para todas las fichas del " +
      "proyecto; no hay reparto automático ni optimización de rutas.",
    capturedAt: new Date(),
    validationState: "PENDING",
  });

  const assignmentId = randomUUID();
  await tx.insert(fieldSchema.fieldAssignment).values({
    id: assignmentId,
    tenantId: ctx.tenantId,
    projectId: args.projectId,
    campaignId: args.campaignId,
    parcelId: args.parcelId,
    assigneeMembershipId: args.assignee.membershipId,
    assigneeUserId: args.assignee.userId,
    status: "PENDING",
    note: args.note,
    provenanceId,
  });
  return assignmentId;
}

/**
 * Open the campaign a sheet is missing, so that a project with nothing can be started in one act.
 *
 * `EIA_FIELD_MOBILE`, deliberately: this operation exists to put work on a phone, and a channel
 * with no offline support cannot be activated at all under a project whose policy requires
 * offline capture (ADR-018). A campaign opened explicitly in *Trabajo de campo* still chooses its
 * own channel; this is the default for the one nobody chose.
 *
 * The **regime is a parameter**, because it is a statement about what this operation is and this
 * function is in no position to make it. It used to be the literal `LIVE_OPERATIONAL`, which is
 * how the first assignment on an empty rehearsal base produced live operational rows that every
 * visit, response and photograph then inherited (ADR-046).
 */
async function openDraftCampaign(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  plan: InstrumentPlan,
  regime: CaptureRegime,
): Promise<{ campaignId: string; name: string }> {
  const provenanceId = randomUUID();
  await tx.insert(appSchema.provenanceRecord).values({
    id: provenanceId,
    tenantId: ctx.tenantId,
    projectId,
    regime,
    origin: "SYSTEM_GENERATED",
    transformations: ["ORIGINAL"],
    granularity: "AGGREGATE",
    title: "Campaña de campo abierta al asignar un predio",
    note: "La campaña como operación. No contiene respuestas ni datos de ningún predio.",
    method:
      "Apertura de la campaña al asignar el primer predio de esta ficha, en la misma decisión.",
    capturedAt: new Date(),
    validationState: "NOT_REQUIRED",
  });

  const campaignId = randomUUID();
  const name = plan.templateName.slice(0, 120);
  await tx.insert(fieldSchema.surveyCampaign).values({
    id: campaignId,
    tenantId: ctx.tenantId,
    projectId,
    name,
    surveyVersionId: plan.surveyVersionId,
    status: "DRAFT",
    captureChannel: "EIA_FIELD_MOBILE",
    offlineModeAtActivation: null,
    startsOn: null,
    targetOn: null,
    createdBy: ctx.userId,
    provenanceId,
  });

  await recordAudit(
    tx,
    { tenantId: ctx.tenantId, projectId },
    { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
    {
      action: "field.campaign.created",
      objectKind: "survey_campaign",
      objectId: campaignId,
      // The regime is part of the record: *what was opened* includes whether it is a rehearsal.
      details: {
        captureChannel: "EIA_FIELD_MOBILE",
        surveyVersionLabel: plan.surveyVersionLabel,
        regime,
      },
    },
  );
  return { campaignId, name };
}

/**
 * Activate a campaign inside the transaction that has just given it its first assignment.
 *
 * ## What `NO_ASSIGNMENTS` was protecting, and how it still does
 *
 * `assertCampaignActivatable` refuses a campaign with no assignment, because activating one is the
 * moment technicians' phones start downloading it and a campaign nobody has been asked to work on
 * is an operation that announces itself and then does nothing. On a project with no campaign at
 * all that rule met `assignParcel`'s need for a campaign and the pair deadlocked: no campaign, so
 * no assignment; no assignment, so no campaign.
 *
 * The deadlock was never in the rule — it was in the *granularity*. Opening, assigning and
 * activating were three transactions, so «at least one assignment» could only ever mean «at least
 * one assignment committed by an earlier transaction». Here they are one transaction, and the
 * count is read after the assignment is inserted: the rule is checked against exactly what will
 * exist at commit. It still refuses a campaign with nobody assigned — there is no placeholder
 * assignment, no bypass flag and no relaxed count — and `activateCampaign` is untouched for every
 * other path.
 *
 * The rule is the domain's; only the query is repeated. Calling `activateCampaign` would open a
 * second transaction, which is the one thing this operation cannot afford: three campaigns
 * activating in three commits is precisely how a technician comes to see one ficha, then two.
 */
async function activateHere(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  campaignId: string,
): Promise<void> {
  const rows = await tx.execute<{
    status: "DRAFT" | "ACTIVE" | "CLOSED";
    capture_channel: CaptureChannel;
    version_status: SurveyVersionStatus;
    template_id: string;
    assignment_count: number;
    offline_mode: string | null;
    regime: string;
    personal_question_count: number;
  }>(sql`
    select c.status::text          as status,
           c.capture_channel::text as capture_channel,
           v.status::text          as version_status,
           v.template_id           as template_id,
           (select count(*)::int from app.field_assignment fa
             where fa.tenant_id = c.tenant_id and fa.campaign_id = c.id
               and fa.status <> 'CANCELLED') as assignment_count,
           (select cfg.value from app.project_configuration cfg
             where cfg.tenant_id = c.tenant_id and cfg.project_id = c.project_id
               and cfg.key = 'field.surveys.offline_mode') as offline_mode,
           pr.regime::text         as regime,
           (select count(*)::int from app.survey_question q
             where q.tenant_id = c.tenant_id and q.version_id = c.survey_version_id
               and q.sensitivity <> 'NON_PERSONAL') as personal_question_count
      from app.survey_campaign c
      join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
      join app.provenance_record pr on pr.tenant_id = c.tenant_id and pr.id = c.provenance_id
     where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId} and c.id = ${campaignId}
     limit 1
  `);
  const row = rows.rows[0];
  if (!row) throw new NotFound("survey campaign");

  /*
   * La misma puerta que `activateCampaign`, y está repetida aquí por la misma razón por la que lo
   * está la regla de la campaña única: esta operación no puede abrir una segunda transacción. Lo
   * que no puede pasar es que exista un camino a ACTIVE que no pase por ella — una guarda con una
   * puerta trasera no es una guarda, y ésta es la de TD-137.
   */
  assertPersonalCaptureAllowed({
    regime: row.regime,
    personalQuestionCount: row.personal_question_count,
    // Leída en esta misma transacción (ADR-057, migración 0084), igual que en `activateCampaign`.
    authorization: await readEffectivePersonalCaptureAuthorization(tx, ctx.tenantId, projectId),
  });

  // One ACTIVE campaign per sheet (migración 0065). The trigger says it again at commit; this
  // read turns the violation into a sentence naming the campaign that holds the slot.
  const others = await tx.execute<{ name: string }>(sql`
    select c.name
      from app.survey_campaign c
      join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
     where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId}
       and c.status = 'ACTIVE' and c.id <> ${campaignId} and v.template_id = ${row.template_id}
     limit 1
  `);

  const offlineMode: FieldOfflineMode = readFieldOfflineMode(row.offline_mode);
  assertCampaignActivatable({
    status: row.status,
    surveyVersionStatus: row.version_status,
    assignmentCount: row.assignment_count,
    captureChannel: row.capture_channel,
    offlineMode,
    otherActiveForSameInstrument: others.rows[0]?.name ?? null,
  });

  await tx.execute(sql`
    update app.survey_campaign
       set status = 'ACTIVE', activated_at = now(), offline_mode_at_activation = ${offlineMode}
     where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and id = ${campaignId}
  `);

  await recordAudit(
    tx,
    { tenantId: ctx.tenantId, projectId },
    { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
    {
      action: "field.campaign.activated",
      objectKind: "survey_campaign",
      objectId: campaignId,
      details: {
        captureChannel: row.capture_channel,
        offlineMode,
        assignmentCount: row.assignment_count,
      },
    },
  );
}

/* ---------------------------------------------------------------------------------------------
 * The board, read parcel first
 * ------------------------------------------------------------------------------------------ */

/** One sheet of one parcel on the board, with its own state and its own action. */
export interface ParcelWorkFicha {
  readonly templateId: string;
  readonly templateKey: string;
  readonly templateName: string;
  readonly surveyVersionLabel: string | null;
  readonly campaignId: string | null;
  readonly assignmentId: string | null;
  readonly state: FichaState;
  readonly assigneeName: string | null;
  /** True once work exists against it: the assignment stops being movable (ADR-038). */
  readonly workStarted: boolean;
}

/** One card. Keyed by `parcelId`, which is the only stable identity a parcel has. */
export interface ParcelWorkCard {
  readonly parcelId: string;
  readonly parcelCode: string;
  readonly sectorLabel: string | null;
  readonly chainageM: string | null;
  readonly side: string;
  readonly status: string;
  /** The responsible person for the whole parcel, which is one person by constraint (0068). */
  readonly assigneeName: string | null;
  readonly assigneeMembershipId: string | null;
  /**
   * The owner this project's cartography names (ADR-062, ADR-064).
   *
   * `null` is *not readable by this caller*; `{ value: null }` is *the file names nobody*. The two
   * are different sentences on a coordinator's board and are not stored as one.
   */
  readonly ownerReference: {
    readonly value: string | null;
    readonly sourceLabel: string;
  } | null;
  readonly fichas: ReadonlyArray<ParcelWorkFicha>;
}

export interface ParcelWorkBoard {
  readonly alignmentLabel: string | null;
  readonly instruments: ReadonlyArray<InstrumentPlan>;
  readonly blocked: ReadonlyArray<InstrumentBlocked>;
  readonly cards: ReadonlyArray<ParcelWorkCard>;
  /** What this project's campaigns already say they are, or null when they say nothing. */
  readonly projectRegime: CaptureRegime | null;
  /** True when assigning would open a campaign and nobody has said what it is (ADR-046). */
  readonly regimeDeclarationRequired: boolean;
}

/**
 * Every parcel of the project, each with every sheet the project asks.
 *
 * Parcel first, and keyed by `parcelId`. The board this replaces was one row per parcel **per
 * campaign**, which made «predio 1» three unrelated rows on three pages; grouping instead by a
 * label, a bare number or a position would reintroduce the same ambiguity one layer up, because
 * two deliveries can legitimately print the same number and a code is text somebody typed.
 *
 * A parcel with no code is not drawn as *Predio 0*. `parcel_code` is `NOT NULL`, so the case does
 * not arise from the database — and if it ever did, a zero standing in for a missing datum is a
 * figure a reader would act on.
 */
export async function loadParcelWorkBoard(
  db: Database,
  ctx: RequestContext,
): Promise<ParcelWorkBoard> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = requireProject(ctx);
  const mayOpenCampaign = can(ctx, "field.campaigns.manage");

  return withFieldContext(db, ctx, async (tx) => {
    const instruments = await readInstruments(tx, ctx.tenantId, projectId, mayOpenCampaign);
    const alignment = await tx.execute<{ label: string }>(sql`
      select a.label
        from app.alignment a
        join app.spatial_dataset_version v
          on v.tenant_id = a.tenant_id and v.id = a.dataset_version_id and v.is_active
       where a.tenant_id = ${ctx.tenantId} and a.project_id = ${projectId}
       limit 1
    `);

    const parcels = await tx.execute<{
      parcel_id: string;
      parcel_code: string;
      sector_label: string | null;
      chainage_m: string | null;
      side: string;
      status: string;
      owner_value: string | null;
      owner_source: string | null;
    }>(sql`
      select p.id as parcel_id, p.parcel_code, p.sector_label, p.chainage_m::text as chainage_m,
             p.side::text as side, p.status::text as status,
             -- El propietario que nombra la cartografía. LEFT JOIN y la política decide quién lo
             -- recibe: un rol sin el permiso de reparto no obtiene fila y la celda queda vacía,
             -- en vez de que la pantalla la recorte después (ADR-062, migración 0089).
             o.raw_value as owner_value, o.source_label as owner_source
        from app.parcel p
        left join pii.parcel_owner_reference o
          on o.tenant_id = p.tenant_id and o.project_id = p.project_id
         and o.parcel_id = p.id and o.is_current
       where p.tenant_id = ${ctx.tenantId} and p.project_id = ${projectId}
       order by p.chainage_m nulls last, p.parcel_code
    `);

    /*
     * Every live ordinary assignment of the project, with the state of its response and whether
     * a correction has been asked for. One statement rather than one per card: 170 parcels × 3
     * sheets is 510 reads otherwise, and a board is a page.
     */
    const rows = await tx.execute<{
      parcel_id: string;
      campaign_id: string;
      template_id: string;
      assignment_id: string;
      assignee_name: string | null;
      assignee_membership_id: string;
      instance_status: "IN_PROGRESS" | "SUBMITTED" | null;
      correction_requested: boolean;
      work_started: boolean;
    }>(sql`
      select fa.parcel_id                as parcel_id,
             fa.campaign_id              as campaign_id,
             v.template_id               as template_id,
             fa.id                       as assignment_id,
             coalesce(u.name, u.email)   as assignee_name,
             fa.assignee_membership_id   as assignee_membership_id,
             (select si.status::text from app.survey_instance si
               where si.tenant_id = fa.tenant_id and si.assignment_id = fa.id
               order by (si.status = 'SUBMITTED') desc limit 1) as instance_status,
             exists (select 1
                       from app.survey_correction sc
                       join app.survey_instance si2
                         on si2.tenant_id = sc.tenant_id and si2.id = sc.original_instance_id
                      where sc.tenant_id = fa.tenant_id and sc.state = 'REQUESTED'
                        and si2.assignment_id = fa.id)          as correction_requested,
             (exists (select 1 from app.field_visit fv
                       where fv.tenant_id = fa.tenant_id and fv.assignment_id = fa.id)
              or exists (select 1 from app.survey_instance si3
                          where si3.tenant_id = fa.tenant_id and si3.assignment_id = fa.id))
                                         as work_started
        from app.field_assignment fa
        join app.survey_campaign c on c.tenant_id = fa.tenant_id and c.id = fa.campaign_id
        join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
        left join app.project_membership pm
          on pm.tenant_id = fa.tenant_id and pm.id = fa.assignee_membership_id
        left join app.tenant_membership tm
          on tm.tenant_id = pm.tenant_id and tm.id = pm.tenant_membership_id
        left join app."user" u on u.id = tm.user_id
       where fa.tenant_id = ${ctx.tenantId} and fa.project_id = ${projectId}
         and fa.corrects_assignment_id is null and fa.status <> 'CANCELLED'
         and c.status <> 'CLOSED'
    `);

    const byParcel = new Map<string, typeof rows.rows>();
    for (const row of rows.rows ?? []) {
      const list = byParcel.get(row.parcel_id) ?? [];
      list.push(row);
      byParcel.set(row.parcel_id, list);
    }

    const cards: ParcelWorkCard[] = (parcels.rows ?? []).map((parcel) => {
      const live = byParcel.get(parcel.parcel_id) ?? [];
      const responsible = live[0] ?? null;
      const fichas: ParcelWorkFicha[] = instruments.plans.map((plan) => {
        /*
         * **The ficha's own campaign, not any assignment of its template.**
         *
         * `plan` is the operation this sheet is in *now* — after a relevo, the campaign on the
         * corrected version. Matching by `template_id` found the previous campaign's assignment
         * too, so a card showed the new version's label above the old version's assignment and
         * the old version's progress: *v2 · asignada a Fulano · en progreso*, when the v2
         * operation had no assignment at all and what was in progress was a v1 sheet.
         *
         * The consequence was worse than a wrong label. A sheet the board believed assigned
         * offered no *Asignar*, so the successor campaign could never gather the assignment it
         * needs to be activated, and the relevo could not be completed from the surface meant to
         * complete it.
         *
         * A closed campaign's assignment is not in `live` any more, and the match is now by
         * campaign, so a sheet whose successor nobody has assigned reads as unassigned — which is
         * what it is. The previous operation stays queryable as history (ADR-026).
         */
        const row = live.find((r) => r.campaign_id === plan.campaignId) ?? null;
        return {
          templateId: plan.templateId,
          templateKey: plan.templateKey,
          templateName: plan.templateName,
          surveyVersionLabel: plan.surveyVersionLabel,
          campaignId: plan.campaignId,
          assignmentId: row?.assignment_id ?? null,
          state: resolveFichaState({
            hasAssignment: row !== null,
            instanceStatus: row?.instance_status ?? null,
            correctionRequested: row?.correction_requested === true,
          }),
          assigneeName: row?.assignee_name ?? null,
          workStarted: row?.work_started === true,
        };
      });
      return {
        parcelId: parcel.parcel_id,
        parcelCode: parcel.parcel_code,
        sectorLabel: parcel.sector_label,
        chainageM: parcel.chainage_m,
        side: parcel.side,
        status: parcel.status,
        assigneeName: responsible?.assignee_name ?? null,
        assigneeMembershipId: responsible?.assignee_membership_id ?? null,
        ownerReference:
          parcel.owner_source === null
            ? null
            : { value: ownerReferenceValue(parcel.owner_value), sourceLabel: parcel.owner_source },
        fichas,
      };
    });

    const settled = resolveCaptureRegime({
      declared: null,
      projectRegimes: [...(await readCampaignRegimes(tx, ctx.tenantId, projectId)).values()],
    });

    return {
      alignmentLabel: alignment.rows[0]?.label ?? null,
      instruments: instruments.plans,
      blocked: instruments.blocked,
      cards,
      projectRegime: settled.kind === "regime" ? settled.regime : null,
      regimeDeclarationRequired:
        instruments.plans.some((plan) => plan.campaignId === null) && settled.kind !== "regime",
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * Changing who a parcel belongs to — all of its sheets, or none
 * ------------------------------------------------------------------------------------------ */

export const reassignParcelResponsibleInputSchema = z
  .object({
    parcelId: z.uuid(),
    /** A membership of this project. Never a user id, for the reason `assignments.ts` gives. */
    assigneeMembershipId: z.uuid(),
  })
  .strict();
export type ReassignParcelResponsibleInput = z.input<typeof reassignParcelResponsibleInputSchema>;

export type ReassignParcelResponsibleOutcome =
  | {
      readonly kind: "moved";
      readonly parcelCode: string;
      readonly assigneeName: string | null;
      readonly previousAssigneeName: string | null;
      /** How many live sheets changed hands. Zero is impossible: see `nothing-assigned`. */
      readonly moved: number;
    }
  /** The parcel is already this person's. Nothing was written. */
  | {
      readonly kind: "unchanged";
      readonly parcelCode: string;
      readonly assigneeName: string | null;
    }
  /** Nothing is assigned here, so there is nothing to move. Assign the parcel instead. */
  | { readonly kind: "nothing-assigned"; readonly parcelCode: string }
  /** A sheet already carries a visit, a response or a photograph. Nothing was written. */
  | {
      readonly kind: "work-captured";
      readonly parcelCode: string;
      readonly assigneeName: string | null;
    };

/**
 * *Cambiar de responsable*: every live sheet of one parcel, to one person, in one transaction.
 *
 * ## The hole this closes (TD-157)
 *
 * Migration 0068 refuses a commit in which two live ordinary assignments of one parcel name two
 * different people. The only act the product offered was `reassignAssignment`, which moves **one**
 * assignment, so a coordinator correcting who goes to a parcel with three sheets got a
 * `unique_violation` from a trigger — unless they remembered to repeat the act three times, and
 * nothing told them to. The rule was right and the act was missing.
 *
 * ## Why it is a separate use-case and not a flag on the other one
 *
 * Because it is a different decision with a different unit. `assignParcelToTechnician` hands a
 * parcel **nobody holds** to somebody; this moves one that **somebody holds**. Collapsing them
 * would make a mis-click capable of taking a parcel off a technician silently, which is precisely
 * what `resolveParcelHold` refuses to do.
 *
 * ## What it refuses
 *
 * Everything `assertAssignmentReassignable` refuses, per row, before anything is written: a sheet
 * with a visit, a response or a photograph does not move, because moving it would attribute one
 * person's work to another (invariant 9). The route for a response that is wrong is a revisit
 * (ADR-038). A correction revisit is not touched at all — it is excluded from the set, as it is
 * from the trigger, because who performs a correction is part of what was requested.
 *
 * It creates nothing, cancels nothing and deletes nothing; it changes the person named on rows
 * that have no work against them.
 */
export async function reassignParcelResponsible(
  db: Database,
  ctx: RequestContext,
  raw: ReassignParcelResponsibleInput,
): Promise<ReassignParcelResponsibleOutcome> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = requireProject(ctx);
  const input = reassignParcelResponsibleInputSchema.parse(raw);

  return withFieldContext(db, ctx, async (tx) => {
    // Before anything is read: two coordinators moving the same parcel at once would otherwise
    // both read the old holder and write two different people onto its sheets.
    await lockProjectForOperationChange(tx, ctx.tenantId, projectId);

    const [parcel] = await readCandidates(tx, ctx.tenantId, projectId, [input.parcelId]);
    if (!parcel) throw new NotFound("parcel");
    const assignee = await readTechnician(tx, ctx.tenantId, projectId, input.assigneeMembershipId);

    const rows = await tx.execute<{
      id: string;
      status: "PENDING" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
      assignee_membership_id: string;
      assignee_name: string | null;
      has_visit: boolean;
      has_instance: boolean;
      has_media: boolean;
    }>(sql`
      select fa.id,
             fa.status::text            as status,
             fa.assignee_membership_id  as assignee_membership_id,
             coalesce(u.name, u.email)  as assignee_name,
             exists (select 1 from app.field_visit v
                      where v.tenant_id = fa.tenant_id and v.assignment_id = fa.id) as has_visit,
             exists (select 1 from app.survey_instance si
                      where si.tenant_id = fa.tenant_id and si.assignment_id = fa.id)
                                        as has_instance,
             exists (select 1 from app.field_media m
                       join app.field_visit v2
                         on v2.tenant_id = m.tenant_id and v2.id = m.visit_id
                      where m.tenant_id = fa.tenant_id and v2.assignment_id = fa.id)
                                        as has_media
        from app.field_assignment fa
        left join app.project_membership pm
          on pm.tenant_id = fa.tenant_id and pm.id = fa.assignee_membership_id
        left join app.tenant_membership tm
          on tm.tenant_id = pm.tenant_id and tm.id = pm.tenant_membership_id
        left join app."user" u on u.id = tm.user_id
       where fa.tenant_id = ${ctx.tenantId} and fa.project_id = ${projectId}
         and fa.parcel_id = ${input.parcelId}
         and fa.corrects_assignment_id is null and fa.status <> 'CANCELLED'
    `);
    const live = rows.rows ?? [];
    if (live.length === 0) {
      return { kind: "nothing-assigned" as const, parcelCode: parcel.parcelCode };
    }

    const previousName = live[0]?.assignee_name ?? null;
    if (live.every((row) => row.assignee_membership_id === assignee.membershipId)) {
      return {
        kind: "unchanged" as const,
        parcelCode: parcel.parcelCode,
        assigneeName: assignee.name,
      };
    }

    /*
     * Every row is checked before any row is written, so a parcel whose second sheet cannot move
     * does not end up half moved — the same «all of it or none» this file applies to assigning.
     */
    for (const row of live) {
      try {
        assertAssignmentReassignable({
          status: row.status,
          hasVisit: row.has_visit === true,
          hasInstance: row.has_instance === true,
          hasMedia: row.has_media === true,
          isCorrection: false,
        });
      } catch {
        return {
          kind: "work-captured" as const,
          parcelCode: parcel.parcelCode,
          assigneeName: previousName,
        };
      }
    }

    /*
     * **One statement**, not one per sheet.
     *
     * Migration 0068's trigger is `DEFERRABLE INITIALLY IMMEDIATE`, so it runs at the end of each
     * statement: moving sheet 1 to the new person while sheets 2 and 3 still name the old one is a
     * state in which the parcel has two responsible people, and a row-at-a-time loop was refused
     * by the very rule this act exists to satisfy. Updated together, the statement ends with one
     * person named on all three. (`SET CONSTRAINTS … DEFERRED` would also work and would be a
     * weaker check for the rest of the transaction, so it is not used.)
     */
    const toMove = live.filter((row) => row.assignee_membership_id !== assignee.membershipId);
    await tx.execute(sql`
      update app.field_assignment
         set assignee_membership_id = ${assignee.membershipId},
             assignee_user_id = ${assignee.userId}
       where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
         and id in (${uuidList(toMove.map((row) => row.id))})
    `);

    let moved = 0;
    for (const row of toMove) {
      moved += 1;
      await recordAudit(
        tx,
        { tenantId: ctx.tenantId, projectId },
        { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
        {
          // The existing action, one row per assignment moved: a reassignment is what happened,
          // and inventing a second verb for the same event would split the history of a parcel.
          action: "field.assignment.reassigned",
          objectKind: "field_assignment",
          objectId: row.id,
          details: {
            parcelId: input.parcelId,
            fromMembershipId: row.assignee_membership_id,
            toMembershipId: assignee.membershipId,
          },
        },
      );
    }

    return {
      kind: "moved" as const,
      parcelCode: parcel.parcelCode,
      assigneeName: assignee.name,
      previousAssigneeName: previousName,
      moved,
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * Giving a parcel back to the pool — all of its sheets, or none
 * ------------------------------------------------------------------------------------------ */

export const releaseParcelResponsibleInputSchema = z.object({ parcelId: z.uuid() }).strict();
export type ReleaseParcelResponsibleInput = z.input<typeof releaseParcelResponsibleInputSchema>;

export type ReleaseParcelResponsibleOutcome =
  | {
      readonly kind: "released";
      readonly parcelCode: string;
      readonly previousAssigneeName: string | null;
      /** How many live sheets went back to the pool. Zero is impossible: see `nothing-assigned`. */
      readonly released: number;
    }
  /** Nothing is assigned here, so there is nothing to give back. */
  | { readonly kind: "nothing-assigned"; readonly parcelCode: string }
  /** A sheet already carries a visit, a response or a photograph. Nothing was written. */
  | {
      readonly kind: "work-captured";
      readonly parcelCode: string;
      readonly assigneeName: string | null;
    };

/**
 * *Dejar el predio sin responsable*: every live sheet of one parcel stops being anybody's.
 *
 * ## The hole this closes (TD-169)
 *
 * The parcel card offered *Asignar las encuestas* and *Cambiar de responsable* and nothing else, so
 * a coordinator who assigned the wrong parcel could correct **who** goes there and never undo
 * **that it goes to anybody**. The board kept counting the parcel as taken, and the only remedies
 * on offer were a database statement and leaving it wrong. It showed up the moment the rehearsal
 * had to be withdrawn: three parcels had been assigned to prove assigning worked, and proving the
 * opposite was impossible from the product.
 *
 * It matters beyond tidiness. Handing a prepared project to the person who is to make the first
 * assignment themselves requires the parcels to be free, and «free» was not a state the product
 * could return to.
 *
 * ## Why a separate use-case
 *
 * Same reason `reassignParcelResponsible` is separate from `assignParcelToTechnician`: a different
 * decision with a different unit. This one names no technician at all — there is nothing to choose
 * — and a surface that asked *to whom?* in order to release would be asking the wrong question.
 *
 * ## What it refuses
 *
 * Everything `assertAssignmentReleasable` refuses, **per row and before anything is written**, so a
 * parcel whose second sheet cannot be released is not left half released. A correction revisit is
 * excluded from the set entirely, exactly as reassignment excludes it: it is withdrawn by
 * cancelling its request (ADR-038).
 *
 * ## What it does to a technician's device
 *
 * `CANCELLED` is a conflict the field application already understands (ADR-028): the row is marked
 * *requiere revisión* and **every answer already captured is kept**. That is also why a sheet with
 * a capture is refused here rather than released and reconciled later — the conflict path exists to
 * preserve work, not to make losing it survivable.
 */
export async function releaseParcelResponsible(
  db: Database,
  ctx: RequestContext,
  raw: ReleaseParcelResponsibleInput,
): Promise<ReleaseParcelResponsibleOutcome> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = requireProject(ctx);
  const input = releaseParcelResponsibleInputSchema.parse(raw);

  return withFieldContext(db, ctx, async (tx) => {
    // The same lock reassignment takes: two coordinators acting on one parcel at once would
    // otherwise both read it as held and disagree about what happened to it.
    await lockProjectForOperationChange(tx, ctx.tenantId, projectId);

    const [parcel] = await readCandidates(tx, ctx.tenantId, projectId, [input.parcelId]);
    if (!parcel) throw new NotFound("parcel");

    const rows = await tx.execute<{
      id: string;
      status: "PENDING" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
      assignee_membership_id: string;
      assignee_name: string | null;
      has_visit: boolean;
      has_instance: boolean;
      has_media: boolean;
    }>(sql`
      select fa.id,
             fa.status::text            as status,
             fa.assignee_membership_id  as assignee_membership_id,
             coalesce(u.name, u.email)  as assignee_name,
             exists (select 1 from app.field_visit v
                      where v.tenant_id = fa.tenant_id and v.assignment_id = fa.id) as has_visit,
             exists (select 1 from app.survey_instance si
                      where si.tenant_id = fa.tenant_id and si.assignment_id = fa.id)
                                        as has_instance,
             exists (select 1 from app.field_media m
                       join app.field_visit v2
                         on v2.tenant_id = m.tenant_id and v2.id = m.visit_id
                      where m.tenant_id = fa.tenant_id and v2.assignment_id = fa.id)
                                        as has_media
        from app.field_assignment fa
        left join app.project_membership pm
          on pm.tenant_id = fa.tenant_id and pm.id = fa.assignee_membership_id
        left join app.tenant_membership tm
          on tm.tenant_id = pm.tenant_id and tm.id = pm.tenant_membership_id
        left join app."user" u on u.id = tm.user_id
       where fa.tenant_id = ${ctx.tenantId} and fa.project_id = ${projectId}
         and fa.parcel_id = ${input.parcelId}
         and fa.corrects_assignment_id is null and fa.status <> 'CANCELLED'
    `);
    const live = rows.rows ?? [];
    if (live.length === 0) {
      return { kind: "nothing-assigned" as const, parcelCode: parcel.parcelCode };
    }

    const previousName = live[0]?.assignee_name ?? null;

    /*
     * Every row is checked before any row is written, so a parcel whose second sheet carries a
     * response is reported as captured rather than left with one sheet free and two taken — the
     * «all of it or none» the rest of this file applies to assigning and to moving.
     */
    for (const row of live) {
      try {
        assertAssignmentReleasable({
          status: row.status,
          hasVisit: row.has_visit === true,
          hasInstance: row.has_instance === true,
          hasMedia: row.has_media === true,
          isCorrection: false,
        });
      } catch {
        return {
          kind: "work-captured" as const,
          parcelCode: parcel.parcelCode,
          assigneeName: previousName,
        };
      }
    }

    /*
     * One statement, for the reason reassignment gives: migration 0068's trigger runs at the end of
     * each statement, and a row-at-a-time loop walks through states in which the parcel is
     * partially held. Cancelling them together ends the statement with the parcel held by nobody.
     */
    await tx.execute(sql`
      update app.field_assignment
         set status = 'CANCELLED'
       where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
         and id in (${uuidList(live.map((row) => row.id))})
    `);

    let released = 0;
    for (const row of live) {
      released += 1;
      await recordAudit(
        tx,
        { tenantId: ctx.tenantId, projectId },
        { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
        {
          action: "field.assignment.released",
          objectKind: "field_assignment",
          objectId: row.id,
          details: { parcelId: input.parcelId, fromMembershipId: row.assignee_membership_id },
        },
      );
    }

    return {
      kind: "released" as const,
      parcelCode: parcel.parcelCode,
      previousAssigneeName: previousName,
      released,
    };
  });
}
