import { randomUUID } from "node:crypto";

import { personalCaptureAuthorizationSchema as tables, type Database, type DbTx } from "@eia/db";
import {
  InvalidInput,
  NotFound,
  parsePersonalCaptureAuthorization,
  PERSONAL_CAPTURE_AUTHORIZED_REGIMES,
  readPersonalCaptureAuthorization,
  requireCapability,
  requirePermission,
  type PersonalCaptureAuthorization,
  type RequestContext,
} from "@eia/domain";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { recordAudit } from "../audit/record";
import { withFieldContext } from "./context";

/**
 * Recording, withdrawing and reading the decision that this study may collect identifiable
 * personal data (ADR-057, migration 0084).
 *
 * The product **records**; it does not decide. Nothing here checks whether a review happened,
 * whether it was competent or whether its scope is lawful, and there is no approval workflow,
 * because a row that looked like a legal conclusion is the artefact §10a exists to prevent. The
 * claim this code supports is *somebody with `security.manage` entered a reference, and this is
 * the reference they gave*.
 *
 * Three functions, and the third is the one the rest of the product calls: the two gates in
 * `@eia/domain` take an authorization and answer with it. They are refusals that **consult** —
 * they never ask the database themselves, and the absence of a row is the ordinary state.
 */

function requireProject(ctx: RequestContext): string {
  if (!ctx.projectId) throw new InvalidInput("this action needs a project context");
  return ctx.projectId;
}

export const recordPersonalCaptureAuthorizationInputSchema = z
  .object({
    /** The reference of the decision taken outside this product. Never validated for shape. */
    reference: z.string().trim().min(12).max(300),
    regimes: z.array(z.enum(PERSONAL_CAPTURE_AUTHORIZED_REGIMES)).min(1),
    /** Absent means *until it is withdrawn*, and withdrawal is the revocation row. */
    expiresAt: z.coerce.date().nullable().default(null),
  })
  .strict();

export const revokePersonalCaptureAuthorizationInputSchema = z
  .object({
    authorizationId: z.string().uuid(),
    reason: z.string().trim().min(12).max(300),
  })
  .strict();

export interface PersonalCaptureAuthorizationRow {
  readonly id: string;
  readonly reference: string;
  readonly regimes: readonly string[];
  readonly recordedAt: Date;
  readonly recordedByUserId: string;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
  readonly revocationReason: string | null;
}

/**
 * Enter the reference of a decision that real capture is authorized in this project.
 *
 * `security.manage` rather than anything project-scoped: a coordinator cannot authorize their own
 * project to start interviewing households (TENANCY.md §3.9). The row-level policy says the same
 * thing underneath, so a use-case written without this check would still be refused.
 */
export async function recordPersonalCaptureAuthorization(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
  now: Date = new Date(),
): Promise<PersonalCaptureAuthorizationRow> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "security.manage");
  const projectId = requireProject(ctx);
  const parsed = recordPersonalCaptureAuthorizationInputSchema.safeParse(raw);
  if (!parsed.success) throw new InvalidInput("check the authorization's fields");
  const input = parsed.data;
  if (input.expiresAt !== null && input.expiresAt <= now) {
    throw new InvalidInput("that authorization would already have run out when it was recorded");
  }

  return withFieldContext(db, ctx, async (tx) => {
    const id = randomUUID();
    await tx.insert(tables.personalCaptureAuthorization).values({
      id,
      tenantId: ctx.tenantId,
      projectId,
      reference: input.reference,
      regimes: [...input.regimes],
      expiresAt: input.expiresAt,
      recordedByUserId: ctx.userId,
      recordedAt: now,
    });

    /*
     * The reference itself is in the audit entry on purpose. It is not a personal datum and not a
     * secret: it is the one string that lets somebody later ask *which decision was this*, and an
     * audit line that recorded only "an authorization was created" would not answer that.
     */
    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.personal_capture.authorization_recorded",
        objectKind: "personal_capture_authorization",
        objectId: id,
        details: { reference: input.reference, regimes: input.regimes.join(" ") },
      },
    );

    const row = await readOne(tx, ctx.tenantId, projectId, id);
    if (row === null) throw new NotFound("the authorization was not written");
    return row;
  });
}

/** Withdraw one, with a reason, without erasing what it authorized while it stood. */
export async function revokePersonalCaptureAuthorization(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
  now: Date = new Date(),
): Promise<PersonalCaptureAuthorizationRow> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "security.manage");
  const projectId = requireProject(ctx);
  const parsed = revokePersonalCaptureAuthorizationInputSchema.safeParse(raw);
  if (!parsed.success) throw new InvalidInput("check the withdrawal's fields");
  const input = parsed.data;

  return withFieldContext(db, ctx, async (tx) => {
    const existing = await readOne(tx, ctx.tenantId, projectId, input.authorizationId);
    if (existing === null) throw new NotFound("no such authorization in this project");
    if (existing.revokedAt !== null) {
      throw new InvalidInput("that authorization was already withdrawn");
    }

    await tx.insert(tables.personalCaptureAuthorizationRevocation).values({
      id: randomUUID(),
      tenantId: ctx.tenantId,
      projectId,
      authorizationId: input.authorizationId,
      reason: input.reason,
      revokedByUserId: ctx.userId,
      revokedAt: now,
    });

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.personal_capture.authorization_revoked",
        objectKind: "personal_capture_authorization",
        objectId: input.authorizationId,
        details: { reference: existing.reference },
      },
    );

    const row = await readOne(tx, ctx.tenantId, projectId, input.authorizationId);
    if (row === null) throw new NotFound("the withdrawal was not written");
    return row;
  });
}

/**
 * What the gates consult: the authorization in force for this project, or `null`.
 *
 * Run **inside** the caller's transaction, so the answer is the one in force at the instant the
 * capture is being written rather than one read a moment earlier. Revoked rows and rows past their
 * expiry are excluded here; `authorizesPersonalCapture` checks the expiry again, which is
 * deliberate — a reader that trusted the query alone would stop refusing if this clause were ever
 * edited, and the domain's test is the one that proves the refusal.
 *
 * Most recent first, and exactly one is returned: a project that recorded a second authorization
 * is governed by the second, and the first stays readable as history.
 */
export async function readEffectivePersonalCaptureAuthorization(
  tx: DbTx,
  tenantId: string,
  projectId: string,
  now: Date = new Date(),
): Promise<PersonalCaptureAuthorization | null> {
  const rows = await tx
    .select({
      reference: tables.personalCaptureAuthorization.reference,
      regimes: tables.personalCaptureAuthorization.regimes,
      recordedByUserId: tables.personalCaptureAuthorization.recordedByUserId,
      recordedAt: tables.personalCaptureAuthorization.recordedAt,
      expiresAt: tables.personalCaptureAuthorization.expiresAt,
      revokedAt: tables.personalCaptureAuthorizationRevocation.revokedAt,
    })
    .from(tables.personalCaptureAuthorization)
    .leftJoin(
      tables.personalCaptureAuthorizationRevocation,
      and(
        eq(
          tables.personalCaptureAuthorizationRevocation.tenantId,
          tables.personalCaptureAuthorization.tenantId,
        ),
        eq(
          tables.personalCaptureAuthorizationRevocation.authorizationId,
          tables.personalCaptureAuthorization.id,
        ),
      ),
    )
    .where(
      and(
        eq(tables.personalCaptureAuthorization.tenantId, tenantId),
        eq(tables.personalCaptureAuthorization.projectId, projectId),
        isNull(tables.personalCaptureAuthorizationRevocation.revokedAt),
        sql`(${tables.personalCaptureAuthorization.expiresAt} is null
             or ${tables.personalCaptureAuthorization.expiresAt} > ${now})`,
      ),
    )
    .orderBy(desc(tables.personalCaptureAuthorization.recordedAt))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  /*
   * Through the domain's own reader rather than cast: a row written by an older, wider version of
   * this schema — or one whose CHECK was dropped — falls back to **no authorization** rather than
   * to whatever shape happened to be in the column.
   */
  return readPersonalCaptureAuthorization({
    reference: row.reference,
    regimes: row.regimes,
    recordedByUserId: row.recordedByUserId,
    recordedAt: row.recordedAt.toISOString(),
    expiresAt: row.expiresAt === null ? null : row.expiresAt.toISOString(),
  });
}

/** The project's authorizations, in force and withdrawn, for the surface that shows them. */
export async function listPersonalCaptureAuthorizations(
  db: Database,
  ctx: RequestContext,
): Promise<readonly PersonalCaptureAuthorizationRow[]> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.read");
  const projectId = requireProject(ctx);
  return withFieldContext(db, ctx, (tx) => readAll(tx, ctx.tenantId, projectId));
}

async function readAll(
  tx: DbTx,
  tenantId: string,
  projectId: string,
): Promise<readonly PersonalCaptureAuthorizationRow[]> {
  const rows = await tx
    .select({
      id: tables.personalCaptureAuthorization.id,
      reference: tables.personalCaptureAuthorization.reference,
      regimes: tables.personalCaptureAuthorization.regimes,
      recordedAt: tables.personalCaptureAuthorization.recordedAt,
      recordedByUserId: tables.personalCaptureAuthorization.recordedByUserId,
      expiresAt: tables.personalCaptureAuthorization.expiresAt,
      revokedAt: tables.personalCaptureAuthorizationRevocation.revokedAt,
      revocationReason: tables.personalCaptureAuthorizationRevocation.reason,
    })
    .from(tables.personalCaptureAuthorization)
    .leftJoin(
      tables.personalCaptureAuthorizationRevocation,
      and(
        eq(
          tables.personalCaptureAuthorizationRevocation.tenantId,
          tables.personalCaptureAuthorization.tenantId,
        ),
        eq(
          tables.personalCaptureAuthorizationRevocation.authorizationId,
          tables.personalCaptureAuthorization.id,
        ),
      ),
    )
    .where(
      and(
        eq(tables.personalCaptureAuthorization.tenantId, tenantId),
        eq(tables.personalCaptureAuthorization.projectId, projectId),
      ),
    )
    .orderBy(desc(tables.personalCaptureAuthorization.recordedAt));
  return rows.map((r) => ({ ...r, regimes: [...r.regimes] }));
}

async function readOne(
  tx: DbTx,
  tenantId: string,
  projectId: string,
  id: string,
): Promise<PersonalCaptureAuthorizationRow | null> {
  const all = await readAll(tx, tenantId, projectId);
  return all.find((row) => row.id === id) ?? null;
}

/** Re-exported so a caller does not have to import the domain to hand one to a gate. */
export { parsePersonalCaptureAuthorization };
