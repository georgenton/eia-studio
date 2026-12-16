import { randomUUID } from "node:crypto";

import { appSchema, fieldSchema, type Database, type DbTx } from "@eia/db";
import {
  assertLooseCaptureRegimeAllowed,
  DeclaredRegimeDisagreesWithProject,
  requiredCaptureRegime,
  assertTemporaryParcelDecisionAllowed,
  deriveTemporaryFolio,
  NotFound,
  PayloadRejected,
  readTemporaryParcelState,
  requireCapability,
  requirePermission,
  temporaryParcelContextSchema,
  type LooseCaptureRegime,
  type RequestContext,
  type TemporaryParcelDecision,
  type TemporaryParcelDecisionRefusal,
  type TemporaryParcelState,
} from "@eia/domain";
import { sql } from "drizzle-orm";
import { z } from "zod";

import { recordAudit } from "../audit/record";
import { withFieldContext } from "./context";
import { readEffectivePersonalCaptureAuthorization } from "./personal-capture-authorization";
import { relinkCapturesOfSettledTemporaryParcel } from "./loose-capture-links";
import { lockProjectForOperationChange } from "./project-operation-lock";

/**
 * The queue of parcels the cartography does not have, and what Cartography decides about each.
 *
 * ## Three statements this module is built around
 *
 * **A placeholder is not a parcel, and nothing here makes it one.** There is no parcel code, no
 * geometry beyond the technician's own position, and no decision that writes into `app.parcel`.
 * `AWAITS_NEW_CARTOGRAPHY` means *this has to arrive in the next delivery* — a delivery with a
 * fingerprint, an actor and a staged import (ADR-045) — and not *create parcel 171 now*.
 *
 * **Declaring is capture; deciding is cartography.** A technician declares one from the roadside,
 * in their own name, because they are the only person who was there. Settling what it is requires
 * `field.temporary_parcels.review`, held by a GIS specialist and a coordinator, and the row-level
 * policy of migration 0073 demands the same thing again underneath. A technician cannot settle
 * their own placeholder: that would be deciding that a household's parcel exists because they said
 * so.
 *
 * **The queue carries no answers.** What the read models below return is a folio, what somebody
 * wrote about where they were, the position if there is one, and counts. No answer, no photograph,
 * no respondent, nobody's identity — which is a property of these queries rather than a promise
 * made about them.
 */

/* ---------------------------------------------------------------------------------------------
 * declaring
 * ------------------------------------------------------------------------------------------ */

export const declareTemporaryParcelInputSchema = z
  .object({
    /** Minted once on the device at the moment of intent; the folio derives from it. */
    temporaryParcelId: z.string().uuid(),
    declaredRegime: z.enum(["DEMO_SIMULATION", "LIVE_OPERATIONAL"]),
    context: temporaryParcelContextSchema.default({}),
    declaredOn: z.iso.date().optional(),
    notes: z.string().trim().min(1).max(500).optional(),
    /**
     * Where the technician stood. Optional, and a *suggestion* — never what decides the placement.
     *
     * The same vocabulary `field_visit` uses, including why there is no point when there is none,
     * because "the browser refused" and "there was no signal" are different facts and neither is
     * a coordinate.
     */
    location: z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        accuracyM: z.number().min(0).max(100000).optional(),
        capturedAt: z.iso.datetime().optional(),
      })
      .strict()
      .nullable()
      .default(null),
    locationOutcome: z
      .enum(["not_attempted", "captured", "denied", "unavailable"])
      .default("not_attempted"),
  })
  .strict();
export type DeclareTemporaryParcelInput = z.infer<typeof declareTemporaryParcelInputSchema>;

export interface TemporaryParcelResult {
  readonly temporaryParcelId: string;
  readonly folio: string;
  readonly alreadyExisted: boolean;
}

/**
 * Declare a parcel the cartography does not have.
 *
 * Idempotent by the identifier the device minted, like every other command a phone sends: a retry
 * finds the placeholder it already declared, with the same folio, rather than declaring a second
 * one for the same house.
 */
export async function declareTemporaryParcel(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
): Promise<TemporaryParcelResult> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.capture");
  const projectId = requireProject(ctx);

  const parsed = declareTemporaryParcelInputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new PayloadRejected(parsed.error.issues.map((issue) => issue.path.join(".")));
  }
  const input = parsed.data;

  const folio = deriveTemporaryFolio(input.temporaryParcelId);

  return withFieldContext(db, ctx, async (tx) => {
    /*
     * The same gate a loose capture passes, in the domain, before a row of the declaration is
     * written — with whatever authorization this project recorded (ADR-057, migración 0084), read
     * inside this transaction so a withdrawal between the read and the write lets nothing through.
     */
    const authorization = await readEffectivePersonalCaptureAuthorization(
      tx,
      ctx.tenantId,
      projectId,
    );
    assertLooseCaptureRegimeAllowed(input.declaredRegime as LooseCaptureRegime, authorization);
    // Y el espejo, por la misma razón que en `createLooseCapture` (ADR-057 §5).
    const required = requiredCaptureRegime(authorization, new Date());
    if (input.declaredRegime !== required) {
      throw new DeclaredRegimeDisagreesWithProject(input.declaredRegime, required);
    }

    const existing = await tx.execute<{ id: string; folio: string }>(sql`
      select id, folio from app.field_temporary_parcel
       where tenant_id = ${ctx.tenantId} and id = ${input.temporaryParcelId}
       limit 1
    `);
    const already = existing.rows[0];
    if (already) {
      return {
        temporaryParcelId: already.id,
        folio: already.folio,
        alreadyExisted: true,
      };
    }

    const provenanceId = randomUUID();
    await tx.insert(appSchema.provenanceRecord).values({
      id: provenanceId,
      tenantId: ctx.tenantId,
      projectId,
      regime: input.declaredRegime === "DEMO_SIMULATION" ? "DEMO_SIMULATION" : "LIVE_OPERATIONAL",
      origin: "FIELD_CAPTURE",
      transformations: ["ORIGINAL"],
      granularity: "INDIVIDUAL",
      title: `Predio temporal ${folio}`,
      note:
        "Declarado en campo porque la cartografía entregada no contiene este predio. No es un " +
        "predio del estudio: no tiene código catastral, no tiene geometría y no cuenta para la " +
        "cobertura. Qué es lo resuelve Cartografía en una decisión aparte.",
      method:
        "Declaración directa en EIA Field por quien estuvo en el sitio. El punto, cuando lo hay, " +
        "es la posición del técnico y no la del domicilio.",
      capturedAt: new Date(),
      validationState: "PENDING",
    });

    await tx.insert(fieldSchema.fieldTemporaryParcel).values({
      id: input.temporaryParcelId,
      tenantId: ctx.tenantId,
      projectId,
      folio,
      declaredByUserId: ctx.userId,
      placeReference: input.context.placeReference ?? null,
      communityLabel: input.context.communityLabel ?? null,
      suggestedRoadLabel: input.context.suggestedRoadLabel ?? null,
      neighbourReference: input.context.neighbourReference ?? null,
      declaredOn: input.declaredOn ?? null,
      notes: input.notes ?? null,
      location: input.location
        ? `SRID=4326;POINT(${input.location.longitude} ${input.location.latitude})`
        : null,
      locationAccuracyM:
        input.location?.accuracyM === undefined ? null : input.location.accuracyM.toFixed(1),
      locationCapturedAt: input.location?.capturedAt ? new Date(input.location.capturedAt) : null,
      locationOutcome: input.locationOutcome,
      provenanceId,
    });

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.temporary_parcel.declared",
        objectKind: "field_temporary_parcel",
        objectId: input.temporaryParcelId,
        // The folio and whether a position arrived. Never the place, the community, the neighbour
        // reference, the note or the coordinate: those are what somebody wrote about a house.
        details: { folio, hasLocation: input.location !== null },
      },
    );

    return { temporaryParcelId: input.temporaryParcelId, folio, alreadyExisted: false };
  });
}

/* ---------------------------------------------------------------------------------------------
 * the queue
 * ------------------------------------------------------------------------------------------ */

export interface TemporaryParcelSummary {
  readonly temporaryParcelId: string;
  readonly folio: string;
  readonly declaredByUserId: string;
  readonly declaredByName: string | null;
  readonly declaredOn: string | null;
  readonly createdAt: string;
  readonly placeReference: string | null;
  readonly communityLabel: string | null;
  readonly suggestedRoadLabel: string | null;
  readonly neighbourReference: string | null;
  readonly notes: string | null;
  /** Longitude/latitude when the technician's device had a fix, and null when it did not. */
  readonly location: { readonly longitude: number; readonly latitude: number } | null;
  readonly locationAccuracyM: number | null;
  readonly locationOutcome: string;
  readonly state: TemporaryParcelState;
  /** The decision history, oldest first. A change of mind is a newer row, never an edit. */
  readonly decisions: ReadonlyArray<TemporaryParcelDecisionView>;
  /** How many loose interviews name this placeholder. A count, never the interviews. */
  readonly looseCaptureCount: number;
  readonly provenanceId: string;
}

export interface TemporaryParcelDecisionView {
  readonly decisionId: string;
  readonly decision: TemporaryParcelDecision;
  readonly parcelId: string | null;
  readonly parcelCode: string | null;
  readonly justification: string;
  readonly decidedByUserId: string;
  readonly decidedByName: string | null;
  readonly decidedAt: string;
}

/**
 * The inbox: *Predios temporales por revisar*, and the ones already settled beside them.
 *
 * Ordered with the unsettled first, because that is the only reason the screen exists. A settled
 * placeholder is not removed from the list: the decision and its reason are what somebody later
 * needs in order to understand why a folio points where it points.
 *
 * Behind `field.temporary_parcels.review`. A technician reading *their own* placeholders is a
 * different read model (`listOwnTemporaryParcels`), because *how many of the project's parcels are
 * missing from the cartography* is a coordination question and answering it from one technician's
 * rows would answer it partially and misleadingly — the same reasoning as the loose-capture inbox.
 */
export async function listTemporaryParcels(
  db: Database,
  ctx: RequestContext,
): Promise<ReadonlyArray<TemporaryParcelSummary>> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.temporary_parcels.review");
  const projectId = requireProject(ctx);
  return withFieldContext(db, ctx, (tx) => readQueue(tx, ctx, projectId, null));
}

/** The technician's own placeholders, so they can associate an interview with one. */
export async function listOwnTemporaryParcels(
  db: Database,
  ctx: RequestContext,
): Promise<ReadonlyArray<TemporaryParcelSummary>> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.capture");
  const projectId = requireProject(ctx);
  return withFieldContext(db, ctx, (tx) => readQueue(tx, ctx, projectId, ctx.userId));
}

/**
 * The parcels a reviewer may name when settling a placeholder as a match.
 *
 * Its own read model rather than the loose-link one, which is behind a different permission: the
 * cartographer settling this queue holds `field.temporary_parcels.review` and may hold nothing
 * about responses at all. A project whose cartography has not arrived returns an empty list, and
 * the surface says so rather than offering an invented code.
 */
export async function listTemporaryParcelChoices(
  db: Database,
  ctx: RequestContext,
): Promise<ReadonlyArray<{ readonly parcelId: string; readonly parcelCode: string }>> {
  requireCapability(ctx, "gis.parcels");
  requirePermission(ctx, "field.temporary_parcels.review");
  const projectId = requireProject(ctx);
  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute<{ id: string; parcel_code: string }>(sql`
      select p.id, p.parcel_code from app.parcel p
       where p.tenant_id = ${ctx.tenantId} and p.project_id = ${projectId}
       order by p.chainage_m nulls last, p.parcel_code
    `);
    return rows.rows.map((row) => ({ parcelId: row.id, parcelCode: row.parcel_code }));
  });
}

/* ---------------------------------------------------------------------------------------------
 * deciding
 * ------------------------------------------------------------------------------------------ */

export const decideTemporaryParcelInputSchema = z
  .object({
    temporaryParcelId: z.string().uuid(),
    decision: z.enum(["MATCHES_EXISTING_PARCEL", "AWAITS_NEW_CARTOGRAPHY", "DISMISSED"]),
    /** Only a match may name one. The domain refuses the other combinations by name. */
    parcelId: z.string().uuid().nullable().default(null),
    justification: z.string().trim().min(12).max(1000),
  })
  .strict();
export type DecideTemporaryParcelInput = z.infer<typeof decideTemporaryParcelInputSchema>;

export type TemporaryParcelDecisionOutcome =
  | {
      readonly ok: true;
      readonly decisionId: string;
      readonly state: TemporaryParcelState;
      /**
       * How many interviews moved from the placeholder to the parcel in the same transaction.
       * Zero for every decision that names no parcel, and for a match whose folio carried none.
       */
      readonly relinkedCaptures: number;
    }
  | { readonly ok: false; readonly refusal: TemporaryParcelDecisionRefusal };

/**
 * Settle what a placeholder is.
 *
 * Append-only, with a mandatory justification, because this row is the recorded reason somebody
 * said a household's parcel does or does not exist in the study. Deciding again is another row and
 * the state follows the newest one; nothing is rewritten, by grant and by trigger.
 *
 * **No parcel is created here, by any decision.** `AWAITS_NEW_CARTOGRAPHY` records that one has to
 * arrive in the next delivery, and that delivery is a staged import with a fingerprint and an actor
 * (ADR-045). A parcel minted from this table would have no geometry, no chainage, no area and no
 * source, in the one table whose rows are supposed to come from a delivered dataset.
 */
export async function decideTemporaryParcel(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
): Promise<TemporaryParcelDecisionOutcome> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.temporary_parcels.review");
  const projectId = requireProject(ctx);

  const parsed = decideTemporaryParcelInputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new PayloadRejected(parsed.error.issues.map((issue) => issue.path.join(".")));
  }
  const input = parsed.data;

  return withFieldContext(db, ctx, async (tx) => {
    // Two cartographers settling the same folio at once would otherwise write two newest rows and
    // leave the derived state depending on which clock won.
    await lockProjectForOperationChange(tx, ctx.tenantId, projectId);

    const placeholder = await tx.execute<{ id: string; folio: string }>(sql`
      select id, folio from app.field_temporary_parcel
       where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
         and id = ${input.temporaryParcelId}
       limit 1
    `);
    const row = placeholder.rows[0];
    if (!row) throw new NotFound("temporary parcel");

    let parcel: { projectId: string } | undefined;
    if (input.parcelId !== null) {
      const found = await tx.execute<{ project_id: string }>(sql`
        select project_id from app.parcel
         where tenant_id = ${ctx.tenantId} and id = ${input.parcelId}
         limit 1
      `);
      // A parcel this caller cannot see is indistinguishable from one that does not exist, and the
      // domain's refusal says the same for both (ADR-016).
      parcel = found.rows[0] ? { projectId: found.rows[0].project_id } : { projectId: "" };
    }

    const allowed = assertTemporaryParcelDecisionAllowed({
      decision: input.decision,
      decisionProjectId: projectId,
      justification: input.justification,
      ...(parcel ? { parcel } : {}),
    });
    if (!allowed.ok) return { ok: false as const, refusal: allowed.refusal };

    const decisionId = randomUUID();
    await tx.insert(fieldSchema.fieldTemporaryParcelDecision).values({
      id: decisionId,
      tenantId: ctx.tenantId,
      projectId,
      temporaryParcelId: input.temporaryParcelId,
      decision: input.decision,
      parcelId: input.parcelId,
      justification: input.justification,
      decidedByUserId: ctx.userId,
    });

    /*
     * **A decision that names a parcel carries the folio's interviews to it**, here and not in a
     * second action somebody has to remember. Writing the decision and leaving three interviews
     * pointing at a placeholder is what this use-case did until 14 December 2026: the folio read
     * *corresponde al predio 118* and the predio's own page showed nothing.
     *
     * Append-only, like everything else in this path: each placeholder link is superseded rather
     * than rewritten, and nothing about the interviews themselves changes.
     */
    const relinked =
      input.decision === "MATCHES_EXISTING_PARCEL" && input.parcelId !== null
        ? await relinkCapturesOfSettledTemporaryParcel(tx, ctx, projectId, {
            temporaryParcelId: input.temporaryParcelId,
            parcelId: input.parcelId,
            justification: input.justification,
          })
        : { relinked: 0, captureIds: [] as ReadonlyArray<string> };

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.temporary_parcel.decided",
        objectKind: "field_temporary_parcel_decision",
        objectId: decisionId,
        /*
         * The December order asks for the actor, the date, the reason and the identifiers — and
         * explicitly *without answers, sensitive free text or attachments*. The actor and the date
         * are the row's own columns; the identifiers are the folio and the parcel; and **the
         * reason recorded here is which decision was taken**, not the justification's prose, which
         * can quote what somebody said at an assembly and is already stored under RLS.
         */
        details: {
          folio: row.folio,
          temporaryParcelId: input.temporaryParcelId,
          decision: input.decision,
          parcelId: input.parcelId,
          /* How many interviews the decision carried with it. A count, never a folio of theirs. */
          relinkedCaptures: relinked.relinked,
        },
      },
    );

    const decisions = await readDecisions(tx, ctx, projectId, input.temporaryParcelId);
    return {
      ok: true as const,
      decisionId,
      state: readTemporaryParcelState(decisions),
      relinkedCaptures: relinked.relinked,
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * internals
 * ------------------------------------------------------------------------------------------ */

function requireProject(ctx: RequestContext): string {
  if (ctx.projectId === null) throw new Error("temporary parcels require a project context");
  return ctx.projectId;
}

async function readDecisions(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  temporaryParcelId: string,
): Promise<ReadonlyArray<TemporaryParcelDecisionView>> {
  const rows = await tx.execute<{
    id: string;
    decision: TemporaryParcelDecision;
    parcel_id: string | null;
    parcel_code: string | null;
    justification: string;
    decided_by_user_id: string;
    decided_by_name: string | null;
    decided_at: Date;
  }>(sql`
    select d.id, d.decision::text as decision, d.parcel_id, p.parcel_code,
           d.justification, d.decided_by_user_id, u.name as decided_by_name, d.decided_at
      from app.field_temporary_parcel_decision d
      left join app.parcel p on p.tenant_id = d.tenant_id and p.id = d.parcel_id
      left join app.user u on u.id = d.decided_by_user_id
     where d.tenant_id = ${ctx.tenantId} and d.project_id = ${projectId}
       and d.temporary_parcel_id = ${temporaryParcelId}
     order by d.decided_at, d.id
  `);
  return rows.rows.map((row) => ({
    decisionId: row.id,
    decision: row.decision,
    parcelId: row.parcel_id,
    parcelCode: row.parcel_code,
    justification: row.justification,
    decidedByUserId: row.decided_by_user_id,
    decidedByName: row.decided_by_name,
    decidedAt: new Date(row.decided_at).toISOString(),
  }));
}

async function readQueue(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  onlyUserId: string | null,
): Promise<ReadonlyArray<TemporaryParcelSummary>> {
  const rows = await tx.execute<{
    id: string;
    folio: string;
    declared_by_user_id: string;
    declared_by_name: string | null;
    declared_on: string | null;
    created_at: Date;
    place_reference: string | null;
    community_label: string | null;
    suggested_road_label: string | null;
    neighbour_reference: string | null;
    notes: string | null;
    longitude: number | null;
    latitude: number | null;
    location_accuracy_m: string | null;
    location_outcome: string;
    loose_capture_count: number;
    provenance_id: string;
  }>(sql`
    select t.id, t.folio, t.declared_by_user_id, u.name as declared_by_name,
           t.declared_on, t.created_at,
           t.place_reference, t.community_label, t.suggested_road_label, t.neighbour_reference,
           t.notes,
           case when t.location is null then null else st_x(t.location) end as longitude,
           case when t.location is null then null else st_y(t.location) end as latitude,
           t.location_accuracy_m, t.location_outcome::text as location_outcome,
           (select count(*) from app.field_loose_capture_link l
             where l.tenant_id = t.tenant_id
               and l.temporary_parcel_id = t.id
               and l.is_primary
               and not exists (select 1 from app.field_loose_capture_link s
                                where s.tenant_id = l.tenant_id and s.supersedes_link_id = l.id)
           )::int as loose_capture_count,
           t.provenance_id
      from app.field_temporary_parcel t
      left join app.user u on u.id = t.declared_by_user_id
     where t.tenant_id = ${ctx.tenantId} and t.project_id = ${projectId}
       and (${onlyUserId}::uuid is null or t.declared_by_user_id = ${onlyUserId}::uuid)
     order by t.created_at desc
  `);

  const summaries: TemporaryParcelSummary[] = [];
  for (const row of rows.rows) {
    const decisions = await readDecisions(tx, ctx, projectId, row.id);
    summaries.push({
      temporaryParcelId: row.id,
      folio: row.folio,
      declaredByUserId: row.declared_by_user_id,
      declaredByName: row.declared_by_name,
      declaredOn: row.declared_on,
      createdAt: new Date(row.created_at).toISOString(),
      placeReference: row.place_reference,
      communityLabel: row.community_label,
      suggestedRoadLabel: row.suggested_road_label,
      neighbourReference: row.neighbour_reference,
      notes: row.notes,
      location:
        row.longitude === null || row.latitude === null
          ? null
          : { longitude: Number(row.longitude), latitude: Number(row.latitude) },
      locationAccuracyM: row.location_accuracy_m === null ? null : Number(row.location_accuracy_m),
      locationOutcome: row.location_outcome,
      state: readTemporaryParcelState(decisions),
      decisions,
      looseCaptureCount: row.loose_capture_count,
      provenanceId: row.provenance_id,
    });
  }

  // Unsettled first: that is the only reason the screen exists. Within each group, newest first.
  const pendingFirst = (summary: TemporaryParcelSummary) =>
    summary.state === "PENDING_CARTOGRAPHY" ? 0 : 1;
  return [...summaries].sort((a, b) => pendingFirst(a) - pendingFirst(b));
}
