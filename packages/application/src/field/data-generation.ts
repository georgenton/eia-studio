import { appSchema, type Database, type DbTx } from "@eia/db";
import { DomainError, pushRefusalFor, requirePermission, type RequestContext } from "@eia/domain";
import { and, eq, sql } from "drizzle-orm";

import { recordAudit } from "../audit/record";
import { withFieldContext } from "./context";

/**
 * Reading and rotating the token that says **which base** a project's operational rows are
 * (migración 0076, TD-166).
 *
 * One module, because the two things that use it are far apart — the pack a phone downloads and the
 * batch it pushes — and a second reader of the same column is how the two would come to disagree.
 */

/** The project's current generation, read under the caller's own context. */
export async function readProjectDataGeneration(
  db: Database,
  ctx: RequestContext,
): Promise<string> {
  if (ctx.projectId === null) throw new Error("readProjectDataGeneration requires a project");
  const projectId = ctx.projectId;
  return withFieldContext(db, ctx, async (tx) => readGenerationWithin(tx, ctx, projectId));
}

/** The same read inside a transaction somebody else opened, so a refusal costs no second one. */
export async function readGenerationWithin(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
): Promise<string> {
  const rows = await tx
    .select({ dataGeneration: appSchema.project.dataGeneration })
    .from(appSchema.project)
    .where(and(eq(appSchema.project.tenantId, ctx.tenantId), eq(appSchema.project.id, projectId)));
  const row = rows[0];
  if (!row) throw new Error("project not visible in context");
  return row.dataGeneration;
}

/**
 * Declare that this project's operational rows are **a different generation** from now on.
 *
 * Called by nobody automatically, and that is the design. A project that is *re-created* gets a new
 * token for free, because the column's default mints one per row; a base that is **restored or
 * re-imported** under a project row that survived is a deliberate act by a person, and only that
 * person knows they did it. Inferring it — from a row count that fell, from an identifier that
 * disappeared — would confuse *the base was replaced* with *my parcel was taken away*, which already
 * has its own behaviour (revoke, never delete).
 *
 * What it does to a phone: at its next contact the device sees a generation it has not seen, sets
 * its undelivered queue aside as `REFUSED_SCOPE` — **kept, never deleted** — and says so on the
 * synchronisation screen. A disconnected device learns nothing until then, which is the same
 * limitation ADR-028 records about a revoked account: recorded, not mitigated.
 */
export async function rotateProjectDataGeneration(
  db: Database,
  ctx: RequestContext,
  input: { readonly reason: string },
): Promise<{ readonly dataGeneration: string }> {
  if (ctx.projectId === null) throw new Error("rotateProjectDataGeneration requires a project");
  const projectId = ctx.projectId;
  // The write side of the capability resolver: saying a project's data is new is configuring it.
  requirePermission(ctx, "project.configure");
  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx
      .update(appSchema.project)
      .set({ dataGeneration: sql`gen_random_uuid()` })
      .where(and(eq(appSchema.project.tenantId, ctx.tenantId), eq(appSchema.project.id, projectId)))
      .returning({ dataGeneration: appSchema.project.dataGeneration });
    const row = rows[0];
    if (!row) throw new Error("project not visible in context");
    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.data_generation.rotated",
        objectKind: "project",
        objectId: projectId,
        /*
         * The reason, and **not** the token. An audit line carrying the value would hand a reader of
         * the log the one thing a device uses to decide whether its queue belongs to this base.
         */
        details: { reason: input.reason.slice(0, 500) },
      },
    );
    return { dataGeneration: row.dataGeneration };
  });
}

/**
 * **A device may not be given somewhere to put a file until it can say which base it means.**
 *
 * The bytes of a photograph never travel on the command channel (ADR-032): the device asks for an
 * upload intent, PUTs straight to the provider, finalizes, and only then sends the command that
 * declares what the photograph is of. Refusing only the command therefore refuses it *after* the
 * file is already in the bucket — and a stored object nothing points at is exactly the orphan this
 * product has had to clean up once before.
 *
 * So the same two refusals apply one step earlier, before a URL is signed. The device keeps the
 * photograph either way; what changes is that an out-of-date application leaves nothing behind in
 * storage while it waits to be replaced.
 *
 * The declaration stays **optional on the wire** so an old build's request still parses and still
 * gets a reason it can show, rather than a validation error it cannot.
 */
export async function assertFieldUploadGeneration(
  db: Database,
  ctx: RequestContext,
  declared: string | undefined | null,
): Promise<void> {
  const current = await readProjectDataGeneration(db, ctx);
  const refusal = pushRefusalFor(declared, current);
  /*
   * The refusal word is the `message`, because the device matches on it exactly as it matches
   * on the push response's: one closed vocabulary, read the same way on both channels.
   */
  if (refusal !== null) throw new DomainError("INVALID_INPUT", refusal);
}
