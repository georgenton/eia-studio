import { randomUUID } from "node:crypto";

import { appSchema, fieldSchema, type Database, type DbTx } from "@eia/db";
import {
  assertAssignmentReassignable,
  assertNarrowAssignmentAllowed,
  assertNarrowReassignmentAllowed,
  InvalidInput,
  NotFound,
  requireCapability,
  requirePermission,
  type AssignmentStatus,
  type RequestContext,
} from "@eia/domain";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { recordAudit } from "../audit/record";
import { captureRoleList } from "./capture-roles";
import { withFieldContext } from "./context";

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Deciding who goes where.
 *
 * `field.assignments.manage` has existed since Slice 3 and until now had nothing to grant: a
 * campaign's assignments arrived from a seeder, and the only way a parcel changed hands was a
 * correction revisit. This is the product act the permission was written for.
 *
 * ## What it deliberately does not do
 *
 * No automatic distribution, no round-robin, no routing, no model. Somebody looks at the corridor
 * and decides, one parcel at a time, and the record says who decided. A planner that assigned
 * 141 parcels by itself would be making a judgement about people's days that nobody could later
 * account for — and the first thing it would need is where each technician lives.
 *
 * ## Why the server resolves the person
 *
 * The browser sends a **project membership id**, never a user id, and the server turns it into a
 * user through `app.project_membership` joined to `app.tenant_membership` under the caller's own
 * RLS. A user id from a form body is a value the sender chose; a membership of this project is a
 * fact this project holds.
 */

/* ---------------------------------------------------------------------------------------------
 * Who may be assigned
 * ------------------------------------------------------------------------------------------ */

export interface EligibleTechnician {
  readonly membershipId: string;
  readonly userId: string;
  readonly name: string | null;
  readonly email: string;
  /** Live ordinary assignments in the campaign being looked at, so a chooser sees the load. */
  readonly openAssignments: number;
}

/**
 * The technicians of **this** project, and nobody else.
 *
 * Every role that holds `field.capture` (`captureRoleList`, ADR-053 — not the literal
 * `FIELD_TECHNICIAN`, which stopped meaning *somebody who captures* the moment a combined role
 * held that key) and `status = 'active'`: a suspended membership is not a person who can be
 * sent out, and a technician of another project is not one either. The count beside each name is
 * their live ordinary work in this campaign — information for whoever is choosing, never a rule
 * the product applies by itself.
 */
export async function listEligibleTechnicians(
  db: Database,
  ctx: RequestContext,
  /**
   * The campaign whose load to show beside each name, or `null` when there is none.
   *
   * Nullable because socializations are real work in a project whose survey campaign is closed
   * or was never opened — that case is the whole point of this block — and a chooser must still
   * be able to name the people who will deliver the invitations.
   */
  campaignId: string | null,
): Promise<ReadonlyArray<EligibleTechnician>> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = requireProject(ctx);

  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute<{
      membership_id: string;
      user_id: string;
      name: string | null;
      email: string;
      open_assignments: number;
    }>(sql`
      select pm.id                                   as membership_id,
             tm.user_id                              as user_id,
             u.name                                  as name,
             u.email                                 as email,
             count(fa.id) filter (
               where ${campaignId}::uuid is not null
                 and fa.campaign_id = ${campaignId}::uuid
                 and fa.corrects_assignment_id is null
                 and fa.status in ('PENDING', 'IN_PROGRESS')
             )::int                                  as open_assignments
        from app.project_membership pm
        join app.tenant_membership tm
          on tm.tenant_id = pm.tenant_id and tm.id = pm.tenant_membership_id
        join app."user" u on u.id = tm.user_id
        left join app.field_assignment fa
          on fa.tenant_id = pm.tenant_id and fa.assignee_membership_id = pm.id
       where pm.tenant_id = ${ctx.tenantId}
         and pm.project_id = ${projectId}
         and pm.status = 'active'
         and pm.role::text in (${captureRoleList})
       group by pm.id, tm.user_id, u.name, u.email
       order by u.name nulls last, u.email
    `);
    return rows.rows.map((row) => ({
      membershipId: row.membership_id,
      userId: row.user_id,
      name: row.name,
      email: row.email,
      openAssignments: Number(row.open_assignments),
    }));
  });
}

/* ---------------------------------------------------------------------------------------------
 * What there is to decide
 * ------------------------------------------------------------------------------------------ */

export interface AssignmentBoardRow {
  readonly parcelId: string;
  readonly parcelCode: string;
  readonly sectorLabel: string | null;
  readonly assignmentId: string | null;
  readonly status: AssignmentStatus | null;
  readonly assigneeMembershipId: string | null;
  readonly assigneeName: string | null;
  /** True once a visit, a response or a photograph exists: the assignment stops being movable. */
  readonly workStarted: boolean;
}

export interface AssignmentBoard {
  readonly campaignId: string;
  readonly campaignName: string;
  readonly campaignStatus: string;
  /** Which sheet this campaign asks. A project runs one campaign per instrument (0065). */
  readonly instrumentName: string;
  readonly surveyVersionLabel: string;
  readonly rows: ReadonlyArray<AssignmentBoardRow>;
  /** Every campaign of the project, so the surface can say which instrument is being assigned. */
  readonly choices: ReadonlyArray<CampaignChoice>;
}

/** One instrument a coordinator can switch the board to. */
export interface CampaignChoice {
  readonly campaignId: string;
  readonly campaignName: string;
  readonly campaignStatus: string;
  readonly instrumentName: string;
  readonly assignedCount: number;
}

/**
 * Every parcel of the project beside the ordinary assignment it currently has, if any.
 *
 * Parcels rather than assignments, because the question being answered is *who is going to each
 * parcel* and an unassigned one is the interesting case. Correction revisits are excluded: they
 * are a different act with their own surface (ADR-038), and showing them here would invite
 * somebody to move one.
 */
export async function loadAssignmentBoard(
  db: Database,
  ctx: RequestContext,
  campaignId: string,
): Promise<AssignmentBoard> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = requireProject(ctx);

  return withFieldContext(db, ctx, async (tx) => {
    const campaigns = await tx.execute<{
      id: string;
      name: string;
      status: string;
      instrument_name: string;
      version_label: string;
    }>(sql`
      select c.id, c.name, c.status::text as status,
             t.name as instrument_name, v.version_label
        from app.survey_campaign c
        join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
        join app.survey_template t on t.tenant_id = v.tenant_id and t.id = v.template_id
       where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId} and c.id = ${campaignId}
       limit 1
    `);
    const campaign = campaigns.rows[0];
    if (!campaign) throw new NotFound("survey campaign");
    const choices = await readCampaignChoices(tx, ctx.tenantId, projectId);

    const rows = await tx.execute<{
      parcel_id: string;
      parcel_code: string;
      sector_label: string | null;
      assignment_id: string | null;
      status: AssignmentStatus | null;
      assignee_membership_id: string | null;
      assignee_name: string | null;
      work_started: boolean;
    }>(sql`
      select p.id                      as parcel_id,
             p.parcel_code             as parcel_code,
             p.sector_label            as sector_label,
             fa.id                     as assignment_id,
             fa.status::text           as status,
             fa.assignee_membership_id as assignee_membership_id,
             coalesce(u.name, u.email) as assignee_name,
             coalesce(
               exists (select 1 from app.field_visit v
                        where v.tenant_id = fa.tenant_id and v.assignment_id = fa.id)
               or exists (select 1 from app.survey_instance si
                           where si.tenant_id = fa.tenant_id and si.assignment_id = fa.id),
               false
             )                         as work_started
        from app.parcel p
        left join app.field_assignment fa
          on fa.tenant_id = p.tenant_id
         and fa.parcel_id = p.id
         and fa.campaign_id = ${campaignId}
         and fa.corrects_assignment_id is null
         and fa.status <> 'CANCELLED'
        left join app.project_membership pm
          on pm.tenant_id = fa.tenant_id and pm.id = fa.assignee_membership_id
        left join app.tenant_membership tm
          on tm.tenant_id = pm.tenant_id and tm.id = pm.tenant_membership_id
        left join app."user" u on u.id = tm.user_id
       where p.tenant_id = ${ctx.tenantId} and p.project_id = ${projectId}
       order by p.parcel_code
    `);

    return {
      campaignId: campaign.id,
      campaignName: campaign.name,
      campaignStatus: campaign.status,
      instrumentName: campaign.instrument_name,
      surveyVersionLabel: campaign.version_label,
      choices,
      rows: rows.rows.map((row) => ({
        parcelId: row.parcel_id,
        parcelCode: row.parcel_code,
        sectorLabel: row.sector_label,
        assignmentId: row.assignment_id,
        status: row.status,
        assigneeMembershipId: row.assignee_membership_id,
        assigneeName: row.assignee_name,
        workStarted: row.work_started === true,
      })),
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * Deciding
 * ------------------------------------------------------------------------------------------ */

export const assignParcelInputSchema = z
  .object({
    campaignId: z.uuid(),
    parcelId: z.uuid(),
    /** A membership of this project. Never a user id: see the note at the top of this file. */
    assigneeMembershipId: z.uuid(),
    note: z.string().max(300).nullable().default(null),
  })
  .strict();
export type AssignParcelInput = z.infer<typeof assignParcelInputSchema>;

/**
 * Send somebody to a parcel that nobody is going to, **for one sheet**.
 *
 * Refuses when a live ordinary assignment already exists in this campaign, rather than quietly
 * replacing it — the partial unique index would refuse anyway, and a caller who meant to change
 * who goes has a different verb for it.
 *
 * ## Why it now refuses more than it used to
 *
 * A project runs one campaign per delivered sheet (migration 0065), so this narrow act can leave a
 * parcel **partially assigned**: a technician opens predio 1 and finds one of the sheets the study
 * asks, with nothing on any screen saying which is missing. Since migration 0068 it can also leave
 * the parcel with two responsible people, which the database refuses as a constraint violation
 * rather than as a sentence.
 *
 * `assertNarrowAssignmentAllowed` (pure, `@eia/domain`) therefore refuses exactly those two
 * shapes, and the refusal is **here** rather than on a surface: hiding a board is not
 * authorization (invariant 2, CLAUDE.md rule 6), and this use-case is reachable from a route
 * handler, a job and a test.
 *
 * What stays permitted is the narrow act when it is genuinely one sheet's worth of work: a project
 * that asks a single sheet, and a parcel whose live sheets already name **this same person** —
 * a sheet whose campaign was opened after the parcel was handed over, which is the legitimate
 * «move one sheet» case ADR-044 kept this act for.
 */
export async function assignParcel(
  db: Database,
  ctx: RequestContext,
  raw: AssignParcelInput,
): Promise<{ assignmentId: string }> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = requireProject(ctx);
  const input = assignParcelInputSchema.parse(raw);

  return withFieldContext(db, ctx, async (tx) => {
    const campaign = await readOpenCampaign(tx, ctx, projectId, input.campaignId);
    await assertParcelBelongsHere(tx, ctx, projectId, input.parcelId);
    const assignee = await readTechnician(tx, ctx, projectId, input.assigneeMembershipId);

    const existing = await tx.execute<{ id: string }>(sql`
      select id from app.field_assignment
       where tenant_id = ${ctx.tenantId}
         and campaign_id = ${input.campaignId}
         and parcel_id = ${input.parcelId}
         and corrects_assignment_id is null
         and status <> 'CANCELLED'
       limit 1
    `);
    if (existing.rows[0]) {
      throw new InvalidInput(
        "this parcel already has a live assignment in this campaign; change who it is assigned to " +
          "instead of adding a second",
      );
    }

    assertNarrowAssignmentAllowed({
      sheetCount: await countProjectSheets(tx, ctx, projectId),
      liveAssignments: await readParcelResponsibles(tx, ctx, projectId, input.parcelId),
      assigneeMembershipId: assignee.membershipId,
    });

    const provenanceId = randomUUID();
    await tx.insert(appSchema.provenanceRecord).values({
      id: provenanceId,
      tenantId: ctx.tenantId,
      projectId,
      regime: campaign.regime === "DEMO_SIMULATION" ? "DEMO_SIMULATION" : "LIVE_OPERATIONAL",
      origin: "FIELD_CAPTURE",
      transformations: ["ORIGINAL"],
      granularity: "INDIVIDUAL",
      title: "Asignación de levantamiento",
      note: "Predio asignado a una persona del equipo de campo desde el escritorio.",
      method:
        "Asignación decidida por una persona autorizada; no hay distribución automática ni " +
        "optimización de rutas.",
      capturedAt: new Date(),
      validationState: "PENDING",
    });

    const assignmentId = randomUUID();
    await tx.insert(fieldSchema.fieldAssignment).values({
      id: assignmentId,
      tenantId: ctx.tenantId,
      projectId,
      campaignId: input.campaignId,
      parcelId: input.parcelId,
      assigneeMembershipId: assignee.membershipId,
      assigneeUserId: assignee.userId,
      status: "PENDING",
      note: input.note,
      provenanceId,
    });

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.assignment.created",
        objectKind: "field_assignment",
        objectId: assignmentId,
        // Identifiers. Never the note, which is free text somebody typed about a household.
        details: {
          campaignId: input.campaignId,
          parcelId: input.parcelId,
          assigneeMembershipId: assignee.membershipId,
        },
      },
    );

    return { assignmentId };
  });
}

export const reassignAssignmentInputSchema = z
  .object({ assignmentId: z.uuid(), assigneeMembershipId: z.uuid() })
  .strict();
export type ReassignAssignmentInput = z.infer<typeof reassignAssignmentInputSchema>;

/**
 * Change who is going, before anybody has gone.
 *
 * The row moves rather than being replaced, which keeps the campaign's one-live-assignment rule
 * intact and keeps the parcel's history in one place. What stops this being a way to rewrite
 * yesterday is `assertAssignmentReassignable`: the moment a visit, a response or a photograph
 * exists the answer is no, and the error says which door to use instead.
 */
export async function reassignAssignment(
  db: Database,
  ctx: RequestContext,
  raw: ReassignAssignmentInput,
): Promise<{ assignmentId: string; previousMembershipId: string }> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = requireProject(ctx);
  const input = reassignAssignmentInputSchema.parse(raw);

  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute<{
      id: string;
      status: AssignmentStatus;
      parcel_id: string;
      assignee_membership_id: string;
      corrects_assignment_id: string | null;
      has_visit: boolean;
      has_instance: boolean;
      has_media: boolean;
    }>(sql`
      select fa.id,
             fa.status::text            as status,
             fa.parcel_id               as parcel_id,
             fa.assignee_membership_id  as assignee_membership_id,
             fa.corrects_assignment_id  as corrects_assignment_id,
             exists (select 1 from app.field_visit v
                      where v.tenant_id = fa.tenant_id and v.assignment_id = fa.id)  as has_visit,
             exists (select 1 from app.survey_instance si
                      where si.tenant_id = fa.tenant_id and si.assignment_id = fa.id) as has_instance,
             exists (select 1 from app.field_media m
                       join app.field_visit v2
                         on v2.tenant_id = m.tenant_id and v2.id = m.visit_id
                      where m.tenant_id = fa.tenant_id and v2.assignment_id = fa.id)  as has_media
        from app.field_assignment fa
       where fa.tenant_id = ${ctx.tenantId} and fa.project_id = ${projectId}
         and fa.id = ${input.assignmentId}
       limit 1
    `);
    const current = rows.rows[0];
    if (!current) throw new NotFound("field assignment");

    assertAssignmentReassignable({
      status: current.status,
      hasVisit: current.has_visit === true,
      hasInstance: current.has_instance === true,
      hasMedia: current.has_media === true,
      isCorrection: current.corrects_assignment_id !== null,
    });

    /*
     * One sheet of a parcel that has several cannot move on its own: migration 0068 refuses a
     * commit in which two live ordinary assignments of one parcel name two different people, and
     * until now that arrived as a `unique_violation` from a trigger (TD-157). The refusal names
     * the act that moves the whole parcel; a parcel with a single live sheet still moves here.
     */
    assertNarrowReassignmentAllowed({
      siblingCount: (
        await readParcelResponsibles(tx, ctx, projectId, current.parcel_id, input.assignmentId)
      ).length,
    });

    const assignee = await readTechnician(tx, ctx, projectId, input.assigneeMembershipId);
    if (assignee.membershipId === current.assignee_membership_id) {
      throw new InvalidInput("this assignment already belongs to that technician");
    }

    await tx
      .update(fieldSchema.fieldAssignment)
      .set({ assigneeMembershipId: assignee.membershipId, assigneeUserId: assignee.userId })
      .where(
        and(
          eq(fieldSchema.fieldAssignment.tenantId, ctx.tenantId),
          eq(fieldSchema.fieldAssignment.id, input.assignmentId),
        ),
      );

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.assignment.reassigned",
        objectKind: "field_assignment",
        objectId: input.assignmentId,
        details: {
          fromMembershipId: current.assignee_membership_id,
          toMembershipId: assignee.membershipId,
        },
      },
    );

    return {
      assignmentId: input.assignmentId,
      previousMembershipId: current.assignee_membership_id,
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * helpers
 * ------------------------------------------------------------------------------------------ */

function requireProject(ctx: RequestContext): string {
  if (!ctx.projectId) throw new InvalidInput("this action needs a project in context");
  return ctx.projectId;
}

/** A campaign that can still receive work, and the regime its provenance should carry. */
async function readOpenCampaign(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  campaignId: string,
): Promise<{ regime: string }> {
  const rows = await tx.execute<{ status: string; regime: string }>(sql`
    select c.status::text as status, pr.regime::text as regime
      from app.survey_campaign c
      join app.provenance_record pr on pr.tenant_id = c.tenant_id and pr.id = c.provenance_id
     where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId} and c.id = ${campaignId}
     limit 1
  `);
  const row = rows.rows[0];
  if (!row) throw new NotFound("survey campaign");
  if (row.status === "CLOSED") {
    throw new InvalidInput("this campaign is closed; a closed campaign receives no new work");
  }
  return { regime: row.regime };
}

/**
 * How many sheets this project asks — its own `survey_template` rows.
 *
 * The project's statement of what it levies, exactly as `readInstruments` in `parcel-work.ts`
 * reads it. Nothing here names a questionnaire or a count: «the official three» written into
 * reusable code would be one corridor hardcoded into the product (CLAUDE.md rule 3).
 */
async function countProjectSheets(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
): Promise<number> {
  const rows = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from app.survey_template
     where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
  `);
  return Number(rows.rows[0]?.n ?? 0);
}

/**
 * Who currently holds this parcel, sheet by sheet — live ordinary assignments only.
 *
 * Correction revisits and cancelled rows are excluded, for the reason migration 0068 and the
 * partial unique index of 0051 both give: who performs a correction is part of what was requested
 * (ADR-038), and a cancellation is the record of an assignment that ended.
 */
async function readParcelResponsibles(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  parcelId: string,
  exceptAssignmentId?: string,
): Promise<ReadonlyArray<{ assignmentId: string; assigneeMembershipId: string }>> {
  const rows = await tx.execute<{ id: string; assignee_membership_id: string }>(sql`
    select fa.id, fa.assignee_membership_id
      from app.field_assignment fa
     where fa.tenant_id = ${ctx.tenantId} and fa.project_id = ${projectId}
       and fa.parcel_id = ${parcelId}
       and fa.corrects_assignment_id is null and fa.status <> 'CANCELLED'
       and (${exceptAssignmentId ?? null}::uuid is null or fa.id <> ${exceptAssignmentId ?? null}::uuid)
  `);
  return (rows.rows ?? []).map((row) => ({
    assignmentId: row.id,
    assigneeMembershipId: row.assignee_membership_id,
  }));
}

async function assertParcelBelongsHere(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  parcelId: string,
): Promise<void> {
  const rows = await tx.execute<{ id: string }>(sql`
    select id from app.parcel
     where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and id = ${parcelId}
     limit 1
  `);
  if (!rows.rows[0]) throw new NotFound("parcel");
}

/**
 * A membership id becomes a person, here and nowhere else.
 *
 * The role is checked in the query rather than afterwards, so a membership of this project that
 * is not a technician's is simply not found — the same answer a membership of another project
 * gets, which is what stops the form from being used to enumerate the team.
 */
async function readTechnician(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  membershipId: string,
): Promise<{ membershipId: string; userId: string }> {
  const rows = await tx.execute<{ id: string; user_id: string }>(sql`
    select pm.id, tm.user_id
      from app.project_membership pm
      join app.tenant_membership tm
        on tm.tenant_id = pm.tenant_id and tm.id = pm.tenant_membership_id
     where pm.tenant_id = ${ctx.tenantId} and pm.project_id = ${projectId}
       and pm.id = ${membershipId} and pm.status = 'active'
       and pm.role::text in (${captureRoleList})
     limit 1
  `);
  const row = rows.rows[0];
  if (!row) throw new NotFound("field technician membership");
  return { membershipId: row.id, userId: row.user_id };
}

/**
 * The board for the campaign a coordinator is actually working on.
 *
 * Resolved the same way every other field surface resolves it — the active campaign, else the
 * most recently activated — rather than asking the page to carry an id it has no way to pick.
 * `null` when the project has no campaign at all, which is a legible state and not an error.
 */
export async function loadCurrentAssignmentBoard(
  db: Database,
  ctx: RequestContext,
  /**
   * Which instrument to assign, when the surface has been told.
   *
   * A project runs one campaign per sheet (migration 0065), so «the current campaign» is no longer
   * a single row and a surface that picked one for the coordinator would quietly hide the other
   * two — which is how three published questionnaires came to have one reachable. An id that is
   * not this project's is ignored rather than trusted (`loadAssignmentBoard` would 404 on it, and
   * the honest outcome of a stale link is the default board).
   */
  campaignId?: string | null,
): Promise<AssignmentBoard | null> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = requireProject(ctx);

  const resolved = await withFieldContext(db, ctx, async (tx) => {
    if (campaignId !== null && campaignId !== undefined && UUID_SHAPE.test(campaignId)) {
      const named = await tx.execute<{ id: string }>(sql`
        select id from app.survey_campaign
         where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and id = ${campaignId}
         limit 1
      `);
      const found = named.rows[0]?.id;
      if (found !== undefined) return found;
    }
    const rows = await tx.execute<{ id: string }>(sql`
      select id from app.survey_campaign
       where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
       order by (status = 'ACTIVE') desc, activated_at asc nulls last, created_at desc
       limit 1
    `);
    return rows.rows[0]?.id ?? null;
  });
  if (resolved === null) return null;
  return loadAssignmentBoard(db, ctx, resolved);
}

/**
 * Every campaign of the project, current ones first, each with how much work it already carries.
 *
 * `assignedCount` excludes cancellations and correction revisits for the same reason the board's
 * rows do: it answers *how much of this sheet has been handed out*, and a revisit is a different
 * act with its own surface (ADR-038).
 */
async function readCampaignChoices(
  tx: DbTx,
  tenantId: string,
  projectId: string,
): Promise<ReadonlyArray<CampaignChoice>> {
  const rows = await tx.execute<{
    id: string;
    name: string;
    status: string;
    instrument_name: string;
    assigned: number;
  }>(sql`
    select c.id, c.name, c.status::text as status, t.name as instrument_name,
           (select count(*)::int from app.field_assignment fa
             where fa.tenant_id = c.tenant_id and fa.campaign_id = c.id
               and fa.status <> 'CANCELLED' and fa.corrects_assignment_id is null) as assigned
      from app.survey_campaign c
      join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
      join app.survey_template t on t.tenant_id = v.tenant_id and t.id = v.template_id
     where c.tenant_id = ${tenantId} and c.project_id = ${projectId}
     order by (c.status = 'ACTIVE') desc, c.activated_at asc nulls last, c.created_at desc
  `);
  return rows.rows.map((row) => ({
    campaignId: row.id,
    campaignName: row.name,
    campaignStatus: row.status,
    instrumentName: row.instrument_name,
    assignedCount: row.assigned,
  }));
}
