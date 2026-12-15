import { randomUUID } from "node:crypto";

import { appSchema, captureAuthorizationSchema, fieldSchema, type Database } from "@eia/db";
import {
  assertCaptureAuthorizationGrantable,
  assertCaptureAuthorizationRevocable,
  captureAuthorizationInstrumentSchema,
  captureAuthorizationOperationSchema,
  captureAuthorizationState,
  CAPTURE_AUTHORIZATION_GRANTS,
  CAPTURE_AUTHORIZATION_NAMESPACES,
  decideCaptureAuthorization,
  InvalidInput,
  NotFound,
  requireCapability,
  requirePermission,
  type CaptureAuthorizationDecision,
  type CaptureAuthorizationRecord,
  type CaptureAuthorizationState,
  type RequestContext,
} from "@eia/domain";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { recordAudit } from "../audit/record";
import { withFieldContext } from "./context";
import { captureRoleList } from "./capture-roles";

/**
 * Granting, revoking and reading an own-capture authorization (ADR-043).
 *
 * ## What is here, and what deliberately is not
 *
 * Here: the three acts a coordinator performs — authorize, revoke, read — and
 * `resolveCaptureAuthorization`, which answers *may this person capture this version now?* from
 * the rows and the clock.
 *
 * **Not** here: the capture path itself. Nothing in this file is called by `submitSurveyInstance`,
 * `declareFieldMedia` or the sync routes yet, and that is the owner's instruction rather than an
 * oversight: *«Aplaza el cambio efectivo de permisos de la cuenta real hasta que Jorge confirme el
 * ámbito y la vigencia.»* So an authorization is, today, a **record with a resolver and no
 * effect** — and `resolveCaptureAuthorization` is the dry run that lets the scope and the window
 * be checked against a real row before anything depends on it (TD-152).
 *
 * ## Which permission grants one
 *
 * `field.campaigns.manage`, held by `COORDINATOR` alone. No role's permission set changed to make
 * this work, and none needed to: deciding that an operation happens and who runs it is already
 * that key's meaning. It is deliberately **not** `field.assignments.manage` (which a
 * `SOCIAL_SPECIALIST` also holds): handing somebody a parcel to survey and widening what somebody
 * may do at all are different decisions, and only one of them is coordination's.
 *
 * Reading the project's authorizations is `field.read` — the operational workflow, which is what a
 * list of who may capture is. Reading *one's own* needs nothing beyond project access, because the
 * row-level policy already admits the subject's own row (migration 0067).
 */

function requireProject(ctx: RequestContext): string {
  if (!ctx.projectId) throw new InvalidInput("this action needs a project context");
  return ctx.projectId;
}

export const grantCaptureAuthorizationInputSchema = z
  .object({
    /** The project membership of the person being authorized, not their user id. */
    subjectMembershipId: z.string().uuid(),
    /**
     * The *operativo*, in one of its two kinds (ADR-043 §3): a `survey_campaign` of this project,
     * or a jornada the coordinator names for a capture that has no campaign to belong to.
     */
    operation: captureAuthorizationOperationSchema,
    instruments: z.array(captureAuthorizationInstrumentSchema).min(1).max(20),
    validFrom: z.coerce.date(),
    validUntil: z.coerce.date(),
    reason: z.string().trim().min(12).max(2000),
  })
  .strict();
export type GrantCaptureAuthorizationInput = z.infer<typeof grantCaptureAuthorizationInputSchema>;

export interface GrantedCaptureAuthorization {
  readonly authorizationId: string;
  readonly subjectUserId: string;
  readonly validUntil: Date;
  readonly instrumentCount: number;
}

/**
 * Authorize one person, for one operation, for a while.
 *
 * Everything that can be refused is refused before a row exists, and in this order: the
 * capability, the permission, the shape of the decision (the domain's window and reason rules),
 * then the four facts only the database can confirm — the subject is a member of *this* project,
 * the operation is *this* project's campaign, and every instrument named is a **published**
 * version of this project.
 *
 * Published, not any version: a draft questionnaire is not something a household may be asked
 * (ADR-037), so authorizing somebody to capture one would authorize a capture that cannot
 * legitimately happen.
 */
export async function grantCaptureAuthorization(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
  now: Date = new Date(),
): Promise<GrantedCaptureAuthorization> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.campaigns.manage");
  const projectId = requireProject(ctx);
  const parsed = grantCaptureAuthorizationInputSchema.safeParse(raw);
  if (!parsed.success) throw new InvalidInput("check the authorization's fields");
  const input = parsed.data;

  return withFieldContext(db, ctx, async (tx) => {
    const [membership] = await tx
      .select({
        id: appSchema.projectMembership.id,
        tenantMembershipId: appSchema.projectMembership.tenantMembershipId,
        status: appSchema.projectMembership.status,
      })
      .from(appSchema.projectMembership)
      .where(
        and(
          eq(appSchema.projectMembership.tenantId, ctx.tenantId),
          eq(appSchema.projectMembership.projectId, projectId),
          eq(appSchema.projectMembership.id, input.subjectMembershipId),
        ),
      );
    if (!membership) throw new NotFound("no such member of this project");
    if (membership.status !== "active") {
      throw new InvalidInput("that person's membership of this project is not active");
    }

    const [tenantMembership] = await tx
      .select({ userId: appSchema.tenantMembership.userId })
      .from(appSchema.tenantMembership)
      .where(
        and(
          eq(appSchema.tenantMembership.tenantId, ctx.tenantId),
          eq(appSchema.tenantMembership.id, membership.tenantMembershipId),
        ),
      );
    if (!tenantMembership) throw new NotFound("no such member of this organisation");
    const subjectUserId = tenantMembership.userId;

    // The domain's rules, with the subject now known: the window, the reason, and the one that
    // needs both names — nobody authorizes themselves.
    assertCaptureAuthorizationGrantable({
      now,
      operation: input.operation,
      validFrom: input.validFrom,
      validUntil: input.validUntil,
      instruments: input.instruments,
      reason: input.reason,
      subjectUserId,
      grantedByUserId: ctx.userId,
    });

    /*
     * A campaign operation must exist here and be open. A jornada has nothing to look up — that is
     * what makes it the kind for a capture with no campaign — so the only thing checkable about it
     * is its name, which the domain already checked. Writing a lookup that silently passed for the
     * jornada case would read as a check and be none.
     */
    if (input.operation.kind === "CAMPAIGN") {
      const [campaign] = await tx
        .select({ id: fieldSchema.surveyCampaign.id, status: fieldSchema.surveyCampaign.status })
        .from(fieldSchema.surveyCampaign)
        .where(
          and(
            eq(fieldSchema.surveyCampaign.tenantId, ctx.tenantId),
            eq(fieldSchema.surveyCampaign.projectId, projectId),
            eq(fieldSchema.surveyCampaign.id, input.operation.campaignId),
          ),
        );
      if (!campaign) throw new NotFound("no such operation in this project");
      if (campaign.status === "CLOSED") {
        throw new InvalidInput("that operation is closed; nothing more is captured in it");
      }
    }

    const versionIds = input.instruments.map((i) => i.surveyVersionId);
    const versions = await tx
      .select({
        id: fieldSchema.surveyVersion.id,
        templateId: fieldSchema.surveyVersion.templateId,
        status: fieldSchema.surveyVersion.status,
      })
      .from(fieldSchema.surveyVersion)
      .where(
        and(
          eq(fieldSchema.surveyVersion.tenantId, ctx.tenantId),
          eq(fieldSchema.surveyVersion.projectId, projectId),
          inArray(fieldSchema.surveyVersion.id, versionIds),
        ),
      );
    for (const instrument of input.instruments) {
      const found = versions.find((v) => v.id === instrument.surveyVersionId);
      if (!found) throw new NotFound("no such questionnaire version in this project");
      if (found.status !== "PUBLISHED") {
        throw new InvalidInput(
          "that questionnaire version is not published; a household cannot be asked a draft",
        );
      }
      if (found.templateId !== instrument.templateId) {
        throw new InvalidInput("that version does not belong to the questionnaire named with it");
      }
    }

    const authorizationId = randomUUID();
    await tx.insert(captureAuthorizationSchema.captureAuthorization).values({
      id: authorizationId,
      tenantId: ctx.tenantId,
      projectId,
      subjectMembershipId: input.subjectMembershipId,
      subjectUserId,
      operationCampaignId: input.operation.kind === "CAMPAIGN" ? input.operation.campaignId : null,
      operationLabel: input.operation.kind === "JORNADA" ? input.operation.label : null,
      validFrom: input.validFrom,
      validUntil: input.validUntil,
      reason: input.reason,
      grantedByUserId: ctx.userId,
    });
    await tx.insert(captureAuthorizationSchema.captureAuthorizationInstrument).values(
      input.instruments.map((instrument) => ({
        id: randomUUID(),
        tenantId: ctx.tenantId,
        projectId,
        authorizationId,
        templateId: instrument.templateId,
        surveyVersionId: instrument.surveyVersionId,
      })),
    );

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.capture_authorization.granted",
        objectKind: "capture_authorization",
        objectId: authorizationId,
        // Identifiers, a count and a date. Never the reason — see the vocabulary's note.
        details: {
          subjectMembershipId: input.subjectMembershipId,
          operationKind: input.operation.kind,
          /*
           * The campaign's id when there is one. A jornada's name is the coordinator's own words
           * about a place and a day, so it stays on the row — where it is attributed and under RLS
           * — and does not get a second copy in a log more people read in an export, for the same
           * reason the reason itself does not.
           */
          operationCampaignId:
            input.operation.kind === "CAMPAIGN" ? input.operation.campaignId : null,
          instrumentCount: input.instruments.length,
          validUntil: input.validUntil.toISOString(),
        },
      },
    );

    return {
      authorizationId,
      subjectUserId,
      validUntil: input.validUntil,
      instrumentCount: input.instruments.length,
    };
  });
}

export const revokeCaptureAuthorizationInputSchema = z
  .object({
    authorizationId: z.string().uuid(),
    reason: z.string().trim().min(12).max(2000),
  })
  .strict();

/**
 * Take it back, now.
 *
 * A row, never an UPDATE: the grant keeps its words and the revocation gets its own (migration
 * 0067 refuses the UPDATE by grant *and* by trigger). It is effective the moment the row commits,
 * because `app.has_capture_authorization` asks whether a revocation **exists** and never compares
 * its timestamp to a clock — a revocation that a transaction already in flight could miss would be
 * the one case where this mechanism matters most and worked least.
 */
export async function revokeCaptureAuthorization(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
): Promise<{ readonly authorizationId: string }> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.campaigns.manage");
  const projectId = requireProject(ctx);
  const parsed = revokeCaptureAuthorizationInputSchema.safeParse(raw);
  if (!parsed.success) throw new InvalidInput("check the revocation's fields");
  const input = parsed.data;

  return withFieldContext(db, ctx, async (tx) => {
    const [authorization] = await tx
      .select({ id: captureAuthorizationSchema.captureAuthorization.id })
      .from(captureAuthorizationSchema.captureAuthorization)
      .where(
        and(
          eq(captureAuthorizationSchema.captureAuthorization.tenantId, ctx.tenantId),
          eq(captureAuthorizationSchema.captureAuthorization.projectId, projectId),
          eq(captureAuthorizationSchema.captureAuthorization.id, input.authorizationId),
        ),
      );
    if (!authorization) throw new NotFound("no such authorization in this project");

    const [existing] = await tx
      .select({ id: captureAuthorizationSchema.captureAuthorizationRevocation.id })
      .from(captureAuthorizationSchema.captureAuthorizationRevocation)
      .where(
        and(
          eq(captureAuthorizationSchema.captureAuthorizationRevocation.tenantId, ctx.tenantId),
          eq(
            captureAuthorizationSchema.captureAuthorizationRevocation.authorizationId,
            input.authorizationId,
          ),
        ),
      );
    assertCaptureAuthorizationRevocable({
      alreadyRevoked: existing !== undefined,
      reason: input.reason,
    });

    await tx.insert(captureAuthorizationSchema.captureAuthorizationRevocation).values({
      id: randomUUID(),
      tenantId: ctx.tenantId,
      projectId,
      authorizationId: input.authorizationId,
      reason: input.reason,
      revokedByUserId: ctx.userId,
    });

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.capture_authorization.revoked",
        objectKind: "capture_authorization",
        objectId: input.authorizationId,
      },
    );

    return { authorizationId: input.authorizationId };
  });
}

/** One authorization as the coordinator's list shows it. No reason, and no personal data. */
export interface CaptureAuthorizationListItem {
  readonly id: string;
  readonly subjectUserId: string;
  readonly subjectMembershipId: string;
  /**
   * Which kind of operation, and its name. The kind is carried separately rather than inferred
   * from whether an id is present, because the surface has to *say* which it is: a jornada is not
   * a campaign, and a reader should not have to work that out from a missing field.
   */
  readonly operationKind: "CAMPAIGN" | "JORNADA";
  readonly operationCampaignId: string | null;
  readonly operationName: string;
  readonly validFrom: Date;
  readonly validUntil: Date;
  readonly state: CaptureAuthorizationState;
  readonly instruments: ReadonlyArray<{
    readonly templateId: string;
    readonly templateName: string;
    readonly surveyVersionId: string;
    readonly versionLabel: string;
  }>;
  readonly grantedByUserId: string;
  readonly grantedAt: Date;
  readonly revokedAt: Date | null;
}

/**
 * The project's authorizations, or — for a caller without `field.read` — their own.
 *
 * There is no branch here that decides which: the row-level policy already says *this row is mine,
 * or I hold `field.read`*, and `withFieldContext` carries the permission into the transaction. One
 * query, and the database answers for the scope.
 */
export async function listCaptureAuthorizations(
  db: Database,
  ctx: RequestContext,
  now: Date = new Date(),
): Promise<ReadonlyArray<CaptureAuthorizationListItem>> {
  requireCapability(ctx, "field.surveys");
  const projectId = requireProject(ctx);

  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute<{
      id: string;
      subject_user_id: string;
      subject_membership_id: string;
      operation_campaign_id: string | null;
      operation_name: string;
      valid_from: Date;
      valid_until: Date;
      granted_by_user_id: string;
      granted_at: Date;
      revoked_at: Date | null;
      membership_status: string;
    }>(sql`
      select ca.id,
             ca.subject_user_id,
             ca.subject_membership_id,
             ca.operation_campaign_id,
             -- The campaign's name when there is a campaign, the coordinator's own words when
             -- there is not. One of the two is always present, by CHECK.
             coalesce(sc.name, ca.operation_label) as operation_name,
             ca.valid_from,
             ca.valid_until,
             ca.granted_by_user_id,
             ca.granted_at,
             r.revoked_at,
             pm.status as membership_status
        from app.capture_authorization ca
        -- LEFT, and that is the whole point of this change: an inner join here would have hidden
        -- every jornada authorization from the list that exists to show them.
        left join app.survey_campaign sc
          on sc.tenant_id = ca.tenant_id and sc.id = ca.operation_campaign_id
        join app.project_membership pm
          on pm.tenant_id = ca.tenant_id and pm.id = ca.subject_membership_id
        left join app.capture_authorization_revocation r
          on r.tenant_id = ca.tenant_id and r.authorization_id = ca.id
       where ca.tenant_id = ${ctx.tenantId} and ca.project_id = ${projectId}
       order by ca.granted_at desc
    `);

    const ids = rows.rows.map((row) => row.id);
    const table = captureAuthorizationSchema.captureAuthorizationInstrument;
    const instruments = ids.length
      ? await tx
          .select({
            authorizationId: table.authorizationId,
            templateId: table.templateId,
            templateName: fieldSchema.surveyTemplate.name,
            surveyVersionId: table.surveyVersionId,
            versionLabel: fieldSchema.surveyVersion.versionLabel,
          })
          .from(table)
          .innerJoin(
            fieldSchema.surveyTemplate,
            and(
              eq(fieldSchema.surveyTemplate.tenantId, table.tenantId),
              eq(fieldSchema.surveyTemplate.id, table.templateId),
            ),
          )
          .innerJoin(
            fieldSchema.surveyVersion,
            and(
              eq(fieldSchema.surveyVersion.tenantId, table.tenantId),
              eq(fieldSchema.surveyVersion.id, table.surveyVersionId),
            ),
          )
          .where(and(eq(table.tenantId, ctx.tenantId), inArray(table.authorizationId, ids)))
      : [];

    return rows.rows.map((row) => ({
      id: row.id,
      subjectUserId: row.subject_user_id,
      subjectMembershipId: row.subject_membership_id,
      operationKind:
        row.operation_campaign_id === null ? ("JORNADA" as const) : ("CAMPAIGN" as const),
      operationCampaignId: row.operation_campaign_id,
      operationName: row.operation_name,
      validFrom: new Date(row.valid_from),
      validUntil: new Date(row.valid_until),
      state: captureAuthorizationState(
        {
          validFrom: new Date(row.valid_from),
          validUntil: new Date(row.valid_until),
          revokedAt: row.revoked_at === null ? null : new Date(row.revoked_at),
          subjectMembershipActive: row.membership_status === "active",
        },
        now,
      ),
      instruments: instruments
        .filter((i) => i.authorizationId === row.id)
        .map((i) => ({
          templateId: i.templateId,
          templateName: i.templateName,
          surveyVersionId: i.surveyVersionId,
          versionLabel: i.versionLabel,
        })),
      grantedByUserId: row.granted_by_user_id,
      grantedAt: new Date(row.granted_at),
      revokedAt: row.revoked_at === null ? null : new Date(row.revoked_at),
    }));
  });
}

/**
 * *May this person capture this version in this operation, right now?*
 *
 * The dry run the owner asked for: the full decision, with the named refusal, computed from the
 * rows a real authorization would have — without anything in the capture path depending on it yet.
 *
 * It is also the pair the integration test compares against `app.has_capture_authorization`. The
 * rule exists twice on purpose — once in TypeScript for the surfaces and once in SQL for the
 * policies, because a policy cannot call TypeScript — and a test that asserts the two agree is the
 * only thing that keeps the pair honest.
 */
export async function resolveCaptureAuthorization(
  db: Database,
  ctx: RequestContext,
  query: {
    /** `null` says *this capture has no campaign* — a loose capture (migration 0066). */
    readonly campaignId: string | null;
    readonly surveyVersionId: string;
    readonly userId?: string;
  },
  now: Date = new Date(),
): Promise<CaptureAuthorizationDecision> {
  requireCapability(ctx, "field.surveys");
  const projectId = requireProject(ctx);
  // Asking about somebody else is reading the project's workflow; asking about oneself is not.
  const subjectUserId = query.userId ?? ctx.userId;
  if (subjectUserId !== ctx.userId) requirePermission(ctx, "field.read");

  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute<{
      id: string;
      subject_user_id: string;
      subject_membership_id: string;
      operation_campaign_id: string | null;
      operation_label: string | null;
      valid_from: Date;
      valid_until: Date;
      revoked_at: Date | null;
      membership_status: string;
      tenant_membership_status: string;
      instruments: ReadonlyArray<{ templateId: string; surveyVersionId: string }>;
    }>(sql`
      select ca.id,
             ca.subject_user_id,
             ca.subject_membership_id,
             ca.operation_campaign_id,
             ca.operation_label,
             ca.valid_from,
             ca.valid_until,
             r.revoked_at,
             pm.status as membership_status,
             tm.status as tenant_membership_status,
             coalesce(
               json_agg(
                 json_build_object('templateId', cai.template_id,
                                   'surveyVersionId', cai.survey_version_id)
               ) filter (where cai.id is not null),
               '[]'::json
             ) as instruments
        from app.capture_authorization ca
        join app.project_membership pm
          on pm.tenant_id = ca.tenant_id and pm.id = ca.subject_membership_id
        join app.tenant_membership tm
          on tm.tenant_id = pm.tenant_id and tm.id = pm.tenant_membership_id
        left join app.capture_authorization_revocation r
          on r.tenant_id = ca.tenant_id and r.authorization_id = ca.id
        left join app.capture_authorization_instrument cai
          on cai.tenant_id = ca.tenant_id and cai.authorization_id = ca.id
       where ca.tenant_id = ${ctx.tenantId}
         and ca.project_id = ${projectId}
         and ca.subject_user_id = ${subjectUserId}
       group by ca.id, ca.subject_user_id, ca.subject_membership_id, ca.operation_campaign_id,
                ca.operation_label, ca.valid_from, ca.valid_until, r.revoked_at, pm.status,
                tm.status
    `);

    const records: CaptureAuthorizationRecord[] = rows.rows.map((row) => ({
      id: row.id,
      projectId,
      subjectUserId: row.subject_user_id,
      subjectMembershipId: row.subject_membership_id,
      /*
       * The CHECK guarantees exactly one of the two is present, so this reads the row rather than
       * choosing between them. A row with neither would be a corrupted one, and `?? ""` would
       * quietly turn it into a jornada nobody named; the `??` here is for the type, and the
       * database is what makes it unreachable.
       */
      operation:
        row.operation_campaign_id !== null
          ? { kind: "CAMPAIGN" as const, campaignId: row.operation_campaign_id }
          : { kind: "JORNADA" as const, label: row.operation_label ?? "" },
      validFrom: new Date(row.valid_from),
      validUntil: new Date(row.valid_until),
      instruments: row.instruments ?? [],
      revokedAt: row.revoked_at === null ? null : new Date(row.revoked_at),
      subjectMembershipActive:
        row.membership_status === "active" && row.tenant_membership_status === "active",
    }));

    return decideCaptureAuthorization(records, {
      now,
      userId: subjectUserId,
      projectId,
      campaignId: query.campaignId,
      surveyVersionId: query.surveyVersionId,
    });
  });
}

/**
 * What the database says, through the helper other migrations call.
 *
 * Exposed so a test — and an operator checking a scope before anybody depends on it — can ask the
 * **policy's** question rather than the application's, as the acting caller, with no privileged
 * connection anywhere. The helper reads the user from the transaction, so there is no parameter
 * here to name somebody else with.
 */
export async function hasCaptureAuthorizationInDatabase(
  db: Database,
  ctx: RequestContext,
  query: { readonly campaignId: string | null; readonly surveyVersionId: string },
): Promise<boolean> {
  const projectId = requireProject(ctx);
  return withFieldContext(db, ctx, async (tx) => {
    const result = await tx.execute<{ allowed: boolean }>(sql`
      select app.has_capture_authorization(
               ${ctx.tenantId}::uuid, ${projectId}::uuid,
               ${query.campaignId}::uuid, ${query.surveyVersionId}::uuid) as allowed
    `);
    /*
     * `query.campaignId` may be null, and the helper is not STRICT, so a null reaches it as a
     * value and means *the operation with no campaign*. A STRICT function would have returned
     * null here and `=== true` would have read it as a refusal — the right direction to fail in,
     * but for the wrong reason, so the function is deliberately not STRICT and this says so.
     */
    return result.rows[0]?.allowed === true;
  });
}

/** What the grant form needs to offer: who, which operation, which instruments. */
export interface CaptureAuthorizationOptions {
  readonly members: ReadonlyArray<{
    readonly membershipId: string;
    readonly role: string;
    readonly name: string | null;
    readonly email: string;
  }>;
  readonly operations: ReadonlyArray<{
    readonly campaignId: string;
    readonly campaignName: string;
    readonly status: string;
    readonly surveyVersionId: string;
  }>;
  readonly instruments: ReadonlyArray<{
    readonly templateId: string;
    readonly templateName: string;
    readonly surveyVersionId: string;
    readonly versionLabel: string;
  }>;
}

/**
 * The three lists the grant form offers.
 *
 * `members` excludes every role that already holds `field.capture` (`captureRoleList`,
 * ADR-053) deliberately: those capture by role, so authorizing one would be a row that changes
 * nothing and a screen that implies it did. It also
 * excludes the caller — nobody authorizes themselves (the domain refuses it too, and this keeps
 * the control off the screen rather than only off the write path).
 *
 * `operations` are the project's open campaigns; a closed one captures nothing more.
 */
export async function listCaptureAuthorizationOptions(
  db: Database,
  ctx: RequestContext,
): Promise<CaptureAuthorizationOptions> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.campaigns.manage");
  const projectId = requireProject(ctx);

  return withFieldContext(db, ctx, async (tx) => {
    const members = await tx.execute<{
      membership_id: string;
      role: string;
      name: string | null;
      email: string;
    }>(sql`
      select pm.id as membership_id, pm.role::text as role, u.name, u.email
        from app.project_membership pm
        join app.tenant_membership tm
          on tm.tenant_id = pm.tenant_id and tm.id = pm.tenant_membership_id
        join app."user" u on u.id = tm.user_id
       where pm.tenant_id = ${ctx.tenantId}
         and pm.project_id = ${projectId}
         and pm.status = 'active'
         and tm.status = 'active'
         and pm.role::text not in (${captureRoleList})
         and tm.user_id <> ${ctx.userId}
       order by u.name nulls last, u.email
    `);

    const operations = await tx
      .select({
        campaignId: fieldSchema.surveyCampaign.id,
        campaignName: fieldSchema.surveyCampaign.name,
        status: fieldSchema.surveyCampaign.status,
        surveyVersionId: fieldSchema.surveyCampaign.surveyVersionId,
      })
      .from(fieldSchema.surveyCampaign)
      .where(
        and(
          eq(fieldSchema.surveyCampaign.tenantId, ctx.tenantId),
          eq(fieldSchema.surveyCampaign.projectId, projectId),
          inArray(fieldSchema.surveyCampaign.status, ["DRAFT", "ACTIVE"]),
        ),
      );

    const instruments = await tx
      .select({
        templateId: fieldSchema.surveyVersion.templateId,
        templateName: fieldSchema.surveyTemplate.name,
        surveyVersionId: fieldSchema.surveyVersion.id,
        versionLabel: fieldSchema.surveyVersion.versionLabel,
      })
      .from(fieldSchema.surveyVersion)
      .innerJoin(
        fieldSchema.surveyTemplate,
        and(
          eq(fieldSchema.surveyTemplate.tenantId, fieldSchema.surveyVersion.tenantId),
          eq(fieldSchema.surveyTemplate.id, fieldSchema.surveyVersion.templateId),
        ),
      )
      .where(
        and(
          eq(fieldSchema.surveyVersion.tenantId, ctx.tenantId),
          eq(fieldSchema.surveyVersion.projectId, projectId),
          eq(fieldSchema.surveyVersion.status, "PUBLISHED"),
        ),
      );

    return {
      members: members.rows.map((row) => ({
        membershipId: row.membership_id,
        role: row.role,
        name: row.name,
        email: row.email,
      })),
      operations,
      instruments,
    };
  });
}

/** What an authorization adds, for a surface that has to say so without overstating it. */
export const CAPTURE_AUTHORIZATION_EFFECT = Object.freeze({
  grants: CAPTURE_AUTHORIZATION_GRANTS,
  namespaces: CAPTURE_AUTHORIZATION_NAMESPACES,
});
