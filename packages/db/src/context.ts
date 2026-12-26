import { sql } from "drizzle-orm";

import type { Database, DbTx } from "./client";

/**
 * Request-local database context (ADR-004). Every unit of work runs inside a transaction whose
 * first statement sets `app.user_id`, `app.tenant_id`, `app.project_id`, `app.surface` with
 * `set_config(..., true)` — transaction-local, so nothing leaks across pooled connections.
 * Absent values are set to '' which the SQL helpers read as NULL; policies then deny by default.
 */
export interface DbContext {
  readonly userId: string | null;
  readonly tenantId: string | null;
  readonly projectId: string | null;
  /**
   * `public` is the one surface with no identity behind it: a visitor reading a published
   * editorial page (migration 0052). It sets no tenant, no project and no user, and the only
   * policies that admit it are the two SELECT branches on the editorial publication and its
   * assets. Every other table still denies a transaction with no tenant, which is why this is a
   * value here rather than a flag somewhere a caller could reach further with.
   */
  readonly surface?: "internal" | "job" | "public";
  /**
   * Whether this unit of work may see field responses that are not the caller's own.
   *
   * Set from `field.responses.read` by the application layer, never inferred here: `packages/db`
   * has no idea what a permission is, and must not acquire one. Default `false`, so a caller that
   * forgets it sees only its own rows — the safe direction (SECURITY.md §5, same shape as
   * `app.pii_access`).
   */
  readonly fieldResponsesAccess?: boolean;
  /**
   * Whether this unit of work may read the project's **field workflow** — campaigns, assignments
   * and their counts — as opposed to an individual's answers.
   *
   * Set from `field.read` by the application layer, for the same reason and in the same shape as
   * the line above. It exists because project access is not the permission: a `FIELD_TECHNICIAN`
   * is a member of the project and must not obtain its overview, so the privileged counters of
   * migration 0059 ask for this rather than for `has_project_access` alone. Default `false`.
   */
  readonly fieldWorkflowAccess?: boolean;
  /**
   * Whether this unit of work may read and settle the queue of parcels the cartography lacks.
   *
   * Set from `field.temporary_parcels.review` by the application layer, in the same shape and for
   * the same reason as the two above (ADR-051). It is **not** `field.responses.read`: a
   * cartographer settles where a parcel is without reading what a household answered, and a
   * technician sees their own placeholders without seeing the project's queue. Default `false`.
   */
  readonly temporaryParcelsReview?: boolean;
  /**
   * Whether this unit of work may read the **folio and destination** of an interview captured
   * without a parcel, without reading what was answered in it (ADR-052 §4).
   *
   * Set from `field.corrections.request` by the application layer, in the same shape and for the
   * same reason as the three above. It admits exactly three row sets — the loose capture, the
   * `survey_instance` whose `loose_capture_id` is not null, and the `field_media` hanging from a
   * folio — and deliberately not `app.survey_answer`, which stays behind `fieldResponsesAccess`.
   * Default `false`.
   */
  readonly looseLinkAccess?: boolean;
  /**
   * Whether this unit of work may see and write **assignments** that are not its own, without
   * reading what any household answered (migración 0079).
   *
   * Set from `field.assignments.manage`. Until `FIELD_GIS_COORDINATOR` existed, everybody who
   * handed out work also held `field.responses.read`, so one flag answered two questions. It does
   * not any more: repartir trabajo es decir qué predio le toca a quién, y eso no es el dato de
   * nadie. It admits exactly `app.field_assignment`, and deliberately not `field_visit`,
   * `survey_instance`, `survey_answer` or `field_media`. Default `false`.
   */
  readonly assignmentsManage?: boolean;
  /**
   * Whether this unit of work may read the **values** of answers to questions declared personal
   * (TD-137, ADR-056).
   *
   * Set from `pii.read`, in the same shape and for the same reason as the five above: it keeps the
   * policy on `pii.survey_answer_value` a boolean comparison rather than a membership subquery.
   * It admits exactly that table.
   *
   * It is **not** a substitute for `fieldResponsesAccess`. The policy requires both: the instance
   * must be visible — which already means *mine, or I read this project's responses* — and then
   * either it is the caller's own capture or they hold this. Reading what a household answered and
   * reading who they are are two permissions, and this is the second. Default `false`.
   */
  readonly personalAnswersAccess?: boolean;
  /**
   * Whether this unit of work may **record or withdraw** the decision that this study may collect
   * identifiable personal data (ADR-057, migration 0084).
   *
   * Set from `security.manage`, the tenant permission OWNER and ADMIN already hold. It is reused
   * rather than minted because recording the outcome of SECURITY.md §10a's review is exactly the
   * organisation-level act that key governs, and because a COORDINATOR authorizing their own
   * project to start interviewing households is the failure the split exists to prevent.
   *
   * Reading the authorization is **not** behind it: a specialist capturing a real interview must
   * be able to see the reference it is open under. It admits exactly the two tables of 0084.
   * Default `false`.
   */
  readonly securityManage?: boolean;
  /**
   * Si esta unidad de trabajo puede leer la referencia de propietario que trae la cartografía
   * (ADR-062), llega desde `field.assignments.manage` y **no** desde `pii.read`.
   *
   * La separación es el motivo de la bandera. Quien coordina el reparto tiene que saber a quién
   * corresponde un predio antes de asignarlo, y `pii.read` abre lo que una familia respondió
   * (ADR-056), que es otra cosa: concedérselo para esto abriría todo lo demás.
   *
   * No sustituye a `personalAnswersAccess` ni se deja implicar por él en la otra dirección: la
   * política admite cualquiera de las dos, más la rama estrecha del técnico, que no es una bandera
   * sino un EXISTS sobre sus propias asignaciones.
   */
  readonly ownerReferenceAccess?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidOrEmpty(value: string | null, name: string): string {
  if (value === null) return "";
  if (!UUID.test(value)) throw new Error(`db context: ${name} must be a UUID`);
  return value;
}

export async function withDbContext<T>(
  db: Database,
  ctx: DbContext,
  fn: (tx: DbTx) => Promise<T>,
): Promise<T> {
  const userId = uuidOrEmpty(ctx.userId, "userId");
  const tenantId = uuidOrEmpty(ctx.tenantId, "tenantId");
  const projectId = uuidOrEmpty(ctx.projectId, "projectId");
  const surface = ctx.surface ?? "internal";
  const fieldResponses = ctx.fieldResponsesAccess === true ? "on" : "off";
  const fieldWorkflow = ctx.fieldWorkflowAccess === true ? "on" : "off";
  const temporaryParcels = ctx.temporaryParcelsReview === true ? "on" : "off";
  const looseLinks = ctx.looseLinkAccess === true ? "on" : "off";
  const assignments = ctx.assignmentsManage === true ? "on" : "off";
  const personalAnswers = ctx.personalAnswersAccess === true ? "on" : "off";
  const securityManage = ctx.securityManage === true ? "on" : "off";
  const ownerReference = ctx.ownerReferenceAccess === true ? "on" : "off";
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.user_id', ${userId}, true),
                 set_config('app.tenant_id', ${tenantId}, true),
                 set_config('app.project_id', ${projectId}, true),
                 set_config('app.surface', ${surface}, true),
                 set_config('app.field_responses_access', ${fieldResponses}, true),
                 set_config('app.field_read_access', ${fieldWorkflow}, true),
                 set_config('app.temporary_parcels_review', ${temporaryParcels}, true),
                 set_config('app.loose_link_access', ${looseLinks}, true),
                 set_config('app.assignments_manage', ${assignments}, true),
                 set_config('app.pii_access', ${personalAnswers}, true),
                 set_config('app.security_manage', ${securityManage}, true),
                 set_config('app.owner_reference_access', ${ownerReference}, true)`,
    );
    return fn(tx);
  });
}

/**
 * Adopt a tenant on a transaction that started without one.
 *
 * There is exactly one legitimate caller: the authorization path. It must resolve *which* tenant
 * the caller belongs to before it may claim one, so its first statements run with `app.tenant_id`
 * unset and everything after them runs with the tenant it just proved. Splitting those two phases
 * into two transactions costs a `BEGIN`, a `set_config` and a `COMMIT` to express an ordering that
 * `SET LOCAL` already expresses inside one (TD-064).
 *
 * The settings stay transaction-local, so nothing leaks onto the pooled connection, and the
 * envelope of each statement is unchanged: the membership lookup still runs tenant-less, and the
 * project reads still run under the tenant. What disappears is the framing, not a boundary.
 *
 * It only ever *narrows* — a tenant is adopted once, and `app.project_id` is left unset for the
 * project policies to decide. Anything else belongs in its own `withDbContext`.
 */
export async function adoptTenantContext(
  tx: DbTx,
  ctx: { readonly userId: string; readonly tenantId: string },
): Promise<void> {
  const userId = uuidOrEmpty(ctx.userId, "userId");
  const tenantId = uuidOrEmpty(ctx.tenantId, "tenantId");
  await tx.execute(
    sql`select set_config('app.user_id', ${userId}, true),
               set_config('app.tenant_id', ${tenantId}, true)`,
  );
}

/** Explicitly context-less transaction (e.g. identity-provider tables): policies deny app.* rows. */
export async function withoutDbContext<T>(db: Database, fn: (tx: DbTx) => Promise<T>): Promise<T> {
  return withDbContext(db, { userId: null, tenantId: null, projectId: null }, fn);
}
