import { randomUUID } from "node:crypto";

import { fieldSchema, type Database, type DbTx } from "@eia/db";
import {
  assertLooseLinkAllowed,
  assertLooseLinkWithdrawalAllowed,
  can,
  looseCaptureLinkRequestSchema,
  mayReceiveLooseCapture,
  NotFound,
  PayloadRejected,
  PermissionDenied,
  readLinkState,
  readTemporaryParcelState,
  requireCapability,
  requirePermission,
  type FieldMediaKind,
  type InstanceStatus,
  type LooseCaptureLinkKind,
  type LooseCaptureLinkState,
  type LooseLinkRefusal,
  type LooseLinkWithdrawalRefusal,
  type RequestContext,
  type TemporaryParcelDecision,
} from "@eia/domain";
import { sql } from "drizzle-orm";
import { z } from "zod";

import { recordAudit } from "../audit/record";
import { readsAllFieldResponses, withFieldContext } from "./context";
import { lockProjectForOperationChange } from "./project-operation-lock";
import { loadInstanceAnswers, loadSurveyQuestions, type AnswerView } from "./read-models";

/**
 * The inbox of interviews waiting for a destination, and the act of giving them one.
 *
 * ## Four statements this module is built around
 *
 * **Unlinked is a queue, not an error.** An interview captured at an assembly before the
 * cartography arrived is waiting for somebody to say where it belongs; the list is ordered so those
 * come first because that is the only reason it exists. A capture nobody has placed is not
 * incomplete work by a technician.
 *
 * **A community interview linked only to its road and its community is finished.** `LINKED_TO_ROAD`
 * is a resting state as legitimate as `LINKED_TO_PARCEL`: the ecosystem-services sheet asks about a
 * *community*, so insisting on a parcel would be insisting on a precision the datum does not have.
 * Nothing here reports it as pending, overdue or in error.
 *
 * **GPS may suggest; it never decides.** There is no coordinate in any input of this module and no
 * distance in any query. The destinations offered are the project's own roads and parcels, read in
 * full and ordered by chainage, and a person chooses one and writes why. The location of an assembly
 * is not the location of a parcel, and a ranked-by-proximity list is a decision wearing a
 * suggestion's clothes.
 *
 * **Linking is not delivering and never evidences a visit.** A link writes one row in
 * `field_loose_capture_link` and touches nothing else: not the response, not its status, not a
 * visit — a loose response cannot name one at all (`survey_instance_loose_has_no_visit`), and not a
 * parcel's field progress.
 *
 * ## The permission, and why it is not a new one
 *
 * `field.corrections.request` (COORDINATOR, SOCIAL_SPECIALIST). Deciding where somebody else's
 * submitted interview belongs is the same kind of act as asking for their response to be captured
 * again: a coordination decision *about* a response that is already final, taken by the two roles
 * that read an individual response and are therefore the people who notice it needs placing
 * (TENANCY.md §3.1, §3.7). It is deliberately not `field.capture` — a technician who could place
 * their own interview after the fact would be settling the territorial meaning of their own work,
 * which is the asymmetry ADR-038 exists to keep. The row-level policy is wider on purpose (it
 * admits the author proposing on their own capture); this layer is the narrower of the two, and the
 * narrower one is what runs.
 *
 * Reading the inbox is `field.responses.read`, because a loose capture is a *community's* answers
 * and sits behind the same door as any response (SECURITY.md §10b).
 */

/* ---------------------------------------------------------------------------------------------
 * reading
 * ------------------------------------------------------------------------------------------ */

/** Shape check only; whether the row exists, and whose it is, stays the database's answer. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface LooseCaptureSummary {
  readonly captureId: string;
  readonly folio: string;
  /** The delivered sheet and the version it was answered against. Never a draft (ADR-006). */
  readonly instrumentName: string;
  readonly versionLabel: string;
  readonly capturedByUserId: string;
  readonly capturedByName: string | null;
  /** The day the interview happened, as the technician wrote it; not the day it synced. */
  readonly occurredOn: string | null;
  readonly createdAt: string;
  readonly placeReference: string | null;
  readonly communityLabel: string | null;
  readonly suggestedRoadLabel: string | null;
  /** Null while no answer has been written at all: the interview was opened and nothing saved. */
  readonly responseStatus: InstanceStatus | null;
  /**
   * How many answers the interview holds — or `null` when the caller may place a capture and may
   * not read one (ADR-052 §4).
   *
   * `null` is *not included in your role*, and the surface says so in words. A zero would be the
   * other outcome of the same query and would read as *this interview is empty*, which is the
   * plausible, entirely false tabulation SECURITY.md §10b is about.
   */
  readonly answerCount: number | null;
  /**
   * How many photographs hang from this folio (migración 0066).
   *
   * A count of *photographs of an interview*, never of a visit: `field_media`'s single-anchor CHECK
   * admits the visit-and-assignment pair or the folio, so a row counted here cannot be evidence
   * that anybody went to a parcel, and nothing on the surface says it is.
   */
  readonly photoCount: number;
  readonly linkState: LooseCaptureLinkState;
  /** What the live primary link names, in the words that were recorded. */
  readonly destination: LooseLinkDestinationView | null;
  readonly provenanceId: string;
}

export interface LooseLinkDestinationView {
  readonly kind: LooseCaptureLinkKind;
  /** A parcel's code, or the road label somebody recorded. A stored value is never rendered. */
  readonly label: string;
  readonly parcelId: string | null;
}

/**
 * Every loose capture of the project, the unplaced ones first.
 *
 * The ordering is the surface's whole argument: `UNLINKED` before `LINKED_TO_ROAD` before
 * `LINKED_TO_PARCEL`, and oldest first inside each group, so the interview that has been waiting
 * longest for a map is the first line a coordinator reads.
 *
 * The state is derived in the domain (`readLinkState`) from the links this query returns, rather
 * than computed in SQL, so the inbox and the detail cannot disagree about what a capture's state is.
 */
export async function listLooseCaptures(
  db: Database,
  ctx: RequestContext,
): Promise<ReadonlyArray<LooseCaptureSummary>> {
  requireCapability(ctx, "field.surveys");
  // Re-checked here and not only in the surface: a read model is an entry point (CLAUDE.md §6).
  assertMayReadLooseInbox(ctx);
  const projectId = requireProject(ctx);

  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute<RawCaptureRow>(sql`
      select c.id,
             c.folio,
             c.place_reference,
             c.community_label,
             c.suggested_road_label,
             c.occurred_on,
             c.created_at,
             c.captured_by_user_id,
             c.provenance_id,
             u.name as captured_by_name,
             st.name as instrument_name,
             v.version_label,
             i.status::text as response_status,
             coalesce(
               (select count(*)::int from app.survey_answer a
                 where a.tenant_id = i.tenant_id and a.instance_id = i.id),
               0
             ) as answer_count,
             (select count(*)::int from app.field_media m
               where m.tenant_id = c.tenant_id and m.project_id = c.project_id
                 and m.loose_capture_id = c.id) as photo_count
        from app.field_loose_capture c
        join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
        join app.survey_template st on st.tenant_id = v.tenant_id and st.id = v.template_id
        left join app."user" u on u.id = c.captured_by_user_id
        left join app.survey_instance i
          on i.tenant_id = c.tenant_id and i.loose_capture_id = c.id
       where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId}
       order by c.created_at
    `);
    if (rows.rows.length === 0) return [];

    const links = await readLinks(tx, ctx, projectId, null);
    const readsAnswers = readsAllFieldResponses(ctx);
    const summaries = rows.rows.map((row) => toSummary(row, links.get(row.id) ?? [], readsAnswers));

    /*
     * Unplaced first, because that is the only reason the screen exists. A capture placed on a
     * temporary parcel sits between a road label and a parcel: somebody said which piece of land it
     * is, and what is still pending is the cartography rather than the technician's work.
     */
    const rank: Record<LooseCaptureLinkState, number> = {
      UNLINKED: 0,
      LINKED_TO_ROAD: 1,
      LINKED_TO_TEMPORARY_PARCEL: 2,
      LINKED_TO_PARCEL: 3,
    };
    return [...summaries].sort(
      (a, b) => rank[a.linkState] - rank[b.linkState] || a.createdAt.localeCompare(b.createdAt),
    );
  });
}

export interface LooseLinkEntry {
  readonly linkId: string;
  readonly kind: LooseCaptureLinkKind;
  readonly label: string;
  readonly parcelId: string | null;
  readonly isPrimary: boolean;
  readonly reason: string;
  readonly linkedAt: string;
  readonly linkedByName: string | null;
  /** The link this one corrected, if it corrected one. */
  readonly supersedesLinkId: string | null;
  /** The link that later corrected this one. Both rows stay; neither is rewritten. */
  readonly supersededByLinkId: string | null;
  /** True for the one link the study currently means, when there is one. */
  readonly live: boolean;
}

export interface LooseCaptureDetail {
  readonly capture: LooseCaptureSummary;
  readonly notes: string | null;
  /** The questionnaire's wording, in order, so an answer is read beside its question. */
  readonly questions: ReadonlyArray<Awaited<ReturnType<typeof loadSurveyQuestions>>[number]>;
  /** Answers keyed by question code; empty while the interview is an untouched draft. */
  readonly answers: Readonly<Record<string, AnswerView>>;
  /**
   * True when `answers` is empty because this role does not read them, rather than because nothing
   * has been answered (ADR-052 §4). The surface says which; the two look identical otherwise.
   */
  readonly answersWithheld: boolean;
  /** Every link ever recorded, newest last, superseded ones included with actor and reason. */
  readonly links: ReadonlyArray<LooseLinkEntry>;
  /** The photographs of the interview, oldest first. Descriptions; the link is minted per file. */
  readonly media: ReadonlyArray<LooseCaptureMedia>;
}

/**
 * One photograph of an interview (ADR-032, migración 0066).
 *
 * Deliberately **not** `VisitMedia`: that type carries a `visitId`, and a loose capture has no
 * visit — the database's single-anchor CHECK says so. A shape with a visit field would be a place
 * for somebody to put one.
 */
export interface LooseCaptureMedia {
  readonly mediaId: string;
  readonly kind: FieldMediaKind;
  /** The device's clock at the shutter, which is a different fact from when the row was written. */
  readonly capturedAt: string;
  readonly note: string | null;
  /** Whether a position was recorded, never the position itself. */
  readonly hasLocation: boolean;
  readonly sizeBytes: number;
  readonly mimeType: string;
}

/**
 * One capture: its context as captured, its answers, and the whole history of its destinations.
 *
 * A capture the caller cannot see is `NotFound` and not a denial, for the reason ADR-016 gives: a
 * distinguishable error would confirm the row exists, which is what somebody editing identifiers
 * wants to learn. The same answer covers a capture of another project or another organisation,
 * because the query filters on the verified context and the row policies deny it again.
 *
 * The photographs are **descriptions, not links**, exactly as `loadParcelMedia` returns them: a
 * signed URL is a bearer credential for five minutes, so it is minted one at a time by the download
 * route after the row has been read under this caller's own context. A list of forty signed URLs
 * would be forty grants issued because somebody opened a tab.
 *
 * Whether a photograph carries a position, never the position. It is a technician's own location at
 * an assembly, and a coordinate on a list is a coordinate in a screenshot.
 */
export async function loadLooseCaptureDetail(
  db: Database,
  ctx: RequestContext,
  captureId: string,
): Promise<LooseCaptureDetail> {
  requireCapability(ctx, "field.surveys");
  assertMayReadLooseInbox(ctx);
  const projectId = requireProject(ctx);
  if (!UUID_SHAPE.test(captureId)) throw new NotFound("loose capture");

  return withFieldContext(db, ctx, async (tx) => {
    const rows = await tx.execute<RawCaptureRow & { notes: string | null; version_id: string }>(sql`
      select c.id,
             c.folio,
             c.place_reference,
             c.community_label,
             c.suggested_road_label,
             c.occurred_on,
             c.created_at,
             c.captured_by_user_id,
             c.provenance_id,
             c.notes,
             u.name as captured_by_name,
             st.name as instrument_name,
             v.id as version_id,
             v.version_label,
             i.id as instance_id,
             i.status::text as response_status,
             coalesce(
               (select count(*)::int from app.survey_answer a
                 where a.tenant_id = i.tenant_id and a.instance_id = i.id),
               0
             ) as answer_count,
             (select count(*)::int from app.field_media m
               where m.tenant_id = c.tenant_id and m.project_id = c.project_id
                 and m.loose_capture_id = c.id) as photo_count
        from app.field_loose_capture c
        join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
        join app.survey_template st on st.tenant_id = v.tenant_id and st.id = v.template_id
        left join app."user" u on u.id = c.captured_by_user_id
        left join app.survey_instance i
          on i.tenant_id = c.tenant_id and i.loose_capture_id = c.id
       where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId} and c.id = ${captureId}
       limit 1
    `);
    const row = rows.rows[0];
    if (!row) throw new NotFound("loose capture");

    const links = (await readLinks(tx, ctx, projectId, captureId)).get(captureId) ?? [];
    const media = await tx.execute<RawLooseMediaRow>(sql`
      select m.id, m.kind::text as kind, m.captured_at, m.note,
             m.location is not null as has_location,
             o.size_bytes, o.mime_type
        from app.field_media m
        join app.stored_object o on o.tenant_id = m.tenant_id and o.id = m.stored_object_id
       where m.tenant_id = ${ctx.tenantId} and m.project_id = ${projectId}
         and m.loose_capture_id = ${captureId}
       order by m.captured_at
    `);
    const questions = await loadSurveyQuestions(tx, ctx, row.version_id);
    const instanceId = (row as { instance_id?: string | null }).instance_id ?? null;
    /*
     * The answers are read only for a caller who may read answers.
     *
     * Not a filter over a result: the query is not issued at all, and `app.survey_answer`'s policy
     * would refuse it anyway (migración 0078 deliberately left that table alone). What the surface
     * gets is an empty record *and* `answersWithheld`, so it can say which of the two it is —
     * an interview nobody has answered yet, or an interview this role does not read.
     */
    const readsAnswers = readsAllFieldResponses(ctx);
    const answers =
      readsAnswers && instanceId ? await loadInstanceAnswers(tx, ctx, instanceId) : {};

    return {
      capture: toSummary(row, links, readsAnswers),
      notes: row.notes,
      questions,
      answers,
      answersWithheld: !readsAnswers,
      links,
      media: media.rows.map(toLooseMedia),
    };
  });
}

export interface LooseLinkChoices {
  /**
   * The roads of the project, as the cartography names them, plus the label the technician wrote
   * down when it is not one of them — marked as what it is, because writing a road's name does not
   * make a road exist.
   */
  readonly roads: ReadonlyArray<{ readonly label: string; readonly fromCartography: boolean }>;
  readonly parcels: ReadonlyArray<{
    readonly parcelId: string;
    readonly parcelCode: string;
    readonly sectorLabel: string | null;
    readonly chainageM: number | null;
  }>;
}

/**
 * What a person may choose between, for the *elegir vía → elegir predio o comunidad* flow.
 *
 * Every road and every parcel of the project, ordered by chainage. No proximity, no ranking and no
 * coordinate: the suggestion a map could make is a suggestion about where a technician *stood*, and
 * an assembly is not held inside the parcel it discusses.
 *
 * Behind the same two grants as the placement itself rather than `parcels.read`, because the list
 * exists to serve the one decision this module makes and nothing else reads it — and because a
 * technician who may place their own interview has to be able to see what they are choosing
 * between. What it returns is project reference data: road labels and parcel codes, no answer, no
 * respondent and no coordinate.
 */
export async function listLooseLinkChoices(
  db: Database,
  ctx: RequestContext,
  captureId: string,
): Promise<LooseLinkChoices> {
  requireCapability(ctx, "field.surveys");
  assertMayPlaceSomeCapture(ctx);
  const projectId = requireProject(ctx);
  if (!UUID_SHAPE.test(captureId)) throw new NotFound("loose capture");

  return withFieldContext(db, ctx, async (tx) => {
    const capture = await tx.execute<{ suggested_road_label: string | null }>(sql`
      select c.suggested_road_label from app.field_loose_capture c
       where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId} and c.id = ${captureId}
       limit 1
    `);
    if (!capture.rows[0]) throw new NotFound("loose capture");

    const roads = await tx.execute<{ label: string }>(sql`
      select distinct a.label from app.alignment a
       where a.tenant_id = ${ctx.tenantId} and a.project_id = ${projectId}
       order by a.label
    `);
    const parcels = await tx.execute<{
      id: string;
      parcel_code: string;
      sector_label: string | null;
      chainage_m: string | null;
    }>(sql`
      select p.id, p.parcel_code, p.sector_label, p.chainage_m
        from app.parcel p
       where p.tenant_id = ${ctx.tenantId} and p.project_id = ${projectId}
       order by p.chainage_m nulls last, p.parcel_code
    `);

    const fromCartography = roads.rows.map((road) => ({
      label: road.label,
      fromCartography: true,
    }));
    const suggested = capture.rows[0].suggested_road_label;
    const offered =
      suggested !== null && !fromCartography.some((road) => road.label === suggested)
        ? [...fromCartography, { label: suggested, fromCartography: false }]
        : fromCartography;

    return {
      roads: offered,
      parcels: parcels.rows.map((parcel) => ({
        parcelId: parcel.id,
        parcelCode: parcel.parcel_code,
        sectorLabel: parcel.sector_label,
        chainageM: parcel.chainage_m === null ? null : Number(parcel.chainage_m),
      })),
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * linking
 * ------------------------------------------------------------------------------------------ */

/**
 * Which interview, and one destination for it.
 *
 * The destination is the domain's own schema, nested rather than spread: its two members are
 * `.strict()`, and an unknown key is how a coordinate would arrive here — which is the one thing
 * this input must never accept (`assertLooseLinkAllowed` takes none either).
 */
export const linkLooseCaptureInputSchema = z
  .object({
    captureId: z.string().uuid(),
    link: looseCaptureLinkRequestSchema,
  })
  .strict();
export type LinkLooseCaptureInput = z.infer<typeof linkLooseCaptureInputSchema>;

/**
 * Why a destination was not recorded. `another_primary_link_exists` is this layer's addition to the
 * domain's four: it is the partial unique index of migration 0066 reported as an outcome rather
 * than raised as a driver error, because two coordinations linking at once is a thing that happens
 * and *a visible conflict* is what the index was put there to produce.
 */
export type LooseLinkRefusalCode = LooseLinkRefusal | "another_primary_link_exists";

export type LooseLinkOutcome =
  | {
      readonly ok: true;
      readonly linkId: string;
      readonly linkState: LooseCaptureLinkState;
      readonly supersededLinkId: string | null;
    }
  | { readonly ok: false; readonly refusal: LooseLinkRefusalCode };

/**
 * Record where a submitted interview belongs.
 *
 * One row, append-only, with a mandatory reason. Correcting a wrong destination is another row that
 * names the one it supersedes — the first keeps its author, its date and its reason, because who
 * decided what, and why, is part of the datum (migration 0066).
 *
 * A refusal is an **outcome**, not a thrown message: the five codes carry no copy and the surface
 * gives each one words in the reader's language (ADR-029). What *is* thrown is authorization and
 * non-existence — a capture the caller may not see is `NotFound`, and the capability and permission
 * are checked before a single row is read.
 */
export async function linkLooseCapture(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
): Promise<LooseLinkOutcome> {
  requireCapability(ctx, "field.surveys");
  assertMayPlaceSomeCapture(ctx);
  const projectId = requireProject(ctx);

  const parsed = linkLooseCaptureInputSchema.safeParse(raw);
  // Field paths, not the library's English prose: see PayloadRejected.
  if (!parsed.success) {
    throw new PayloadRejected(parsed.error.issues.map((issue) => issue.path.join(".")));
  }
  const { captureId, link } = parsed.data;

  return withFieldContext(db, ctx, async (tx) => {
    /*
     * Two coordinations deciding at once is the case this is here for.
     *
     * Every check below is read-then-write — is this capture already placed? is the link being
     * corrected still the current one? — and under READ COMMITTED two transactions can both read
     * a world neither has written to yet. The partial unique index catches the first of those
     * (two primary links that supersede nothing) and deliberately not the second: two corrections
     * of the same link are two rows no constraint forbids, and the result would be two live
     * destinations with nothing on screen saying so.
     *
     * So the decision is serialised on the row every per-project decision already shares, with the
     * helper the campaign use-cases use. The second transaction waits, then reads what the first
     * committed, and refuses **visibly**.
     */
    await lockProjectForOperationChange(tx, ctx.tenantId, projectId);

    const captureRows = await tx.execute<{
      id: string;
      folio: string;
      captured_by_user_id: string;
      response_status: string | null;
    }>(sql`
      select c.id, c.folio, c.captured_by_user_id, i.status::text as response_status
        from app.field_loose_capture c
        left join app.survey_instance i
          on i.tenant_id = c.tenant_id and i.loose_capture_id = c.id
       where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId}
         and c.id = ${captureId}
       limit 1
    `);
    const capture = captureRows.rows[0];
    if (!capture) throw new NotFound("loose capture");

    /*
     * The parcel is read under the caller's own context, so a parcel of another organisation is
     * simply absent — the composite foreign key could not reach it either. A parcel of another
     * *project* of this organisation is visible to nobody here (the query filters on the verified
     * project), and the domain refuses it by name as well, which is the check that survives a
     * future read model written without the predicate.
     */
    let parcel: { readonly projectId: string } | undefined;
    if (link.linkKind === "PARCEL") {
      const parcelRows = await tx.execute<{ project_id: string }>(sql`
        select p.project_id from app.parcel p
         where p.tenant_id = ${ctx.tenantId} and p.id = ${link.parcelId}
         limit 1
      `);
      const found = parcelRows.rows[0];
      if (!found) return { ok: false as const, refusal: "parcel_of_another_project" as const };
      parcel = { projectId: found.project_id };
    }

    /*
     * The placeholder, read the same way the parcel above is: under the caller's own context, so
     * another organisation's is simply absent, and with its **state** rather than only its
     * existence — a folio Cartography has already settled is not a destination (ADR-051 §5).
     *
     * The state is derived from the decision rows, never stored, which is why this reads them in
     * order instead of a column.
     */
    let temporaryParcel: { readonly projectId: string; readonly open: boolean } | undefined;
    if (link.linkKind === "TEMPORARY_PARCEL") {
      const rows = await tx.execute<{ project_id: string; decision: string | null }>(sql`
        select t.project_id, d.decision::text as decision
          from app.field_temporary_parcel t
          left join app.field_temporary_parcel_decision d
            on d.tenant_id = t.tenant_id and d.temporary_parcel_id = t.id
         where t.tenant_id = ${ctx.tenantId} and t.id = ${link.temporaryParcelId}
         order by d.decided_at
      `);
      const first = rows.rows[0];
      if (!first) return { ok: false as const, refusal: "parcel_of_another_project" as const };
      const decisions = rows.rows
        .filter((row) => row.decision !== null)
        .map((row) => ({ decision: row.decision as TemporaryParcelDecision }));
      temporaryParcel = {
        projectId: first.project_id,
        open: mayReceiveLooseCapture(readTemporaryParcelState(decisions)),
      };
    }

    let supersedes: { readonly exists: boolean; readonly alreadySuperseded: boolean } | undefined;
    if (link.supersedesLinkId) {
      const previous = await tx.execute<{ id: string; superseded: boolean }>(sql`
        select l.id,
               exists (select 1 from app.field_loose_capture_link s
                        where s.tenant_id = l.tenant_id and s.supersedes_link_id = l.id) as superseded
          from app.field_loose_capture_link l
         where l.tenant_id = ${ctx.tenantId} and l.project_id = ${projectId}
           and l.loose_capture_id = ${captureId} and l.id = ${link.supersedesLinkId}
         limit 1
      `);
      const row = previous.rows[0];
      supersedes = { exists: Boolean(row), alreadySuperseded: row?.superseded ?? false };
    }

    const allowed = assertLooseLinkAllowed({
      capture: { capturedByUserId: capture.captured_by_user_id },
      actor: { userId: ctx.userId, mayDecideForOthers: can(ctx, "field.corrections.request") },
      captureProjectId: projectId,
      // Spread rather than passed as `undefined`: the domain's input declares both as optional
      // properties, and an explicit `undefined` is a different thing from an absent one.
      ...(parcel ? { parcel } : {}),
      ...(temporaryParcel ? { temporaryParcel } : {}),
      ...(supersedes ? { supersedes } : {}),
    });
    if (!allowed.ok) return { ok: false as const, refusal: allowed.refusal };

    /*
     * Somebody already decided, and this caller is not saying they are correcting that decision.
     * Read rather than caught: a refusal that arrives as an answer leaves the transaction intact,
     * and the index below stays as the backstop rather than as the mechanism.
     *
     * **Unless the earlier decision was withdrawn.** Migration 0066's partial unique index is on
     * `is_primary AND supersedes_link_id IS NULL`, so the first placement occupies that slot for
     * ever and every later one has to hang off the chain. After a withdrawal the folio has *no*
     * destination, so placing one again is a fresh decision and not a correction of anything —
     * there is nothing for a person to name, and asking them to name a row they cannot see would
     * be asking them to do the table's bookkeeping. The server chains it onto the withdrawal.
     */
    let supersedesForWrite: string | null = link.supersedesLinkId ?? null;
    if (link.isPrimary && !supersedesForWrite) {
      const standing = await tx.execute<{ id: string }>(sql`
        select l.id from app.field_loose_capture_link l
         where l.tenant_id = ${ctx.tenantId} and l.project_id = ${projectId}
           and l.loose_capture_id = ${captureId}
           and l.is_primary and l.supersedes_link_id is null
         limit 1
      `);
      if (standing.rows[0]) {
        /*
         * A withdrawal is the one row that is **not** primary and **does** supersede something; an
         * additional reference is not primary and supersedes nothing. So an unsuperseded
         * withdrawal is the head of the chain, and its presence is what tells these two apart:
         * the destination was undone, rather than being held by somebody else right now.
         */
        const withdrawal = await tx.execute<{ id: string }>(sql`
          select l.id from app.field_loose_capture_link l
           where l.tenant_id = ${ctx.tenantId} and l.project_id = ${projectId}
             and l.loose_capture_id = ${captureId}
             and not l.is_primary and l.supersedes_link_id is not null
             and not exists (select 1 from app.field_loose_capture_link s
                              where s.tenant_id = l.tenant_id and s.supersedes_link_id = l.id)
           limit 1
        `);
        const head = withdrawal.rows[0];
        if (!head) {
          return { ok: false as const, refusal: "another_primary_link_exists" as const };
        }
        supersedesForWrite = head.id;
      }
    }
    // And the live link may be a *correction* of that first one, which the index does not cover.
    if (link.isPrimary && link.supersedesLinkId) {
      const live = await tx.execute<{ id: string }>(sql`
        select l.id from app.field_loose_capture_link l
         where l.tenant_id = ${ctx.tenantId} and l.project_id = ${projectId}
           and l.loose_capture_id = ${captureId} and l.is_primary
           and not exists (select 1 from app.field_loose_capture_link s
                            where s.tenant_id = l.tenant_id and s.supersedes_link_id = l.id)
         limit 1
      `);
      const current = live.rows[0];
      if (current && current.id !== link.supersedesLinkId) {
        return { ok: false as const, refusal: "another_primary_link_exists" as const };
      }
    }

    const linkId = randomUUID();
    try {
      // A savepoint, so a unique violation refuses this one statement instead of poisoning the
      // transaction the refusal is reported from.
      await tx.transaction(async (sp) => {
        await sp.insert(fieldSchema.fieldLooseCaptureLink).values({
          id: linkId,
          tenantId: ctx.tenantId,
          projectId,
          looseCaptureId: captureId,
          linkKind: link.linkKind,
          parcelId: link.linkKind === "PARCEL" ? link.parcelId : null,
          roadLabel: link.linkKind === "ROAD" ? link.roadLabel : null,
          // Without this a `TEMPORARY_PARCEL` link reached the database with a null placeholder
          // and the kind CHECK of migration 0073 refused it as a constraint error rather than as
          // a refusal anybody could read. The domain accepted the destination; nothing wrote it.
          temporaryParcelId: link.linkKind === "TEMPORARY_PARCEL" ? link.temporaryParcelId : null,
          isPrimary: link.isPrimary,
          supersedesLinkId: supersedesForWrite,
          linkedByUserId: ctx.userId,
          reason: link.reason,
        });
      });
    } catch (error) {
      if (isOnePrimaryConflict(error)) {
        return { ok: false as const, refusal: "another_primary_link_exists" as const };
      }
      throw error;
    }

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.loose_capture.linked",
        objectKind: "field_loose_capture_link",
        objectId: linkId,
        /*
         * The folio, the kind and whether it corrected an earlier decision. Never the reason — it
         * can quote what somebody said at the assembly — never the place, never the community, and
         * never the road label, which is free text a person typed.
         */
        details: {
          folio: capture.folio,
          captureId,
          linkKind: link.linkKind,
          isPrimary: link.isPrimary,
          corrects: supersedesForWrite,
        },
      },
    );

    const links = (await readLinks(tx, ctx, projectId, captureId)).get(captureId) ?? [];
    return {
      ok: true as const,
      linkId,
      linkState: stateOf(links),
      supersededLinkId: supersedesForWrite,
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * Withdrawing a placement
 * ------------------------------------------------------------------------------------------ */

export const withdrawLooseCaptureLinkInputSchema = z
  .object({
    captureId: z.string().uuid(),
    /** Which placement is being withdrawn. Named, so two coordinations cannot withdraw blind. */
    linkId: z.string().uuid(),
    /** Why. Four characters by database CHECK, for the reason the link's own reason exists. */
    reason: z.string().trim().min(4).max(500),
  })
  .strict();
export type WithdrawLooseCaptureLinkInput = z.infer<typeof withdrawLooseCaptureLinkInputSchema>;

export type LooseLinkWithdrawalCode = LooseLinkWithdrawalRefusal | "not_the_live_link";

export type LooseLinkWithdrawalOutcome =
  | {
      readonly ok: true;
      readonly withdrawalLinkId: string;
      readonly withdrawnLinkId: string;
      readonly linkState: LooseCaptureLinkState;
    }
  | { readonly ok: false; readonly refusal: LooseLinkWithdrawalCode };

/**
 * Undo a placement without erasing that it happened.
 *
 * A folio attached to the wrong destination in the middle of an assembly has to be detachable, and
 * the sequence — attached, noticed, detached — **is** the record. So this writes another row that
 * supersedes the live link and is deliberately **not primary**: the previous row stops being live,
 * no destination replaces it, and the capture reads `UNLINKED` again with both reasons and both
 * authors intact. Nothing is updated and nothing is deleted, which the table enforces by grant and
 * by trigger either way.
 *
 * The withdrawal repeats the destination it withdraws — the same kind, the same parcel or the same
 * road label — because the kind CHECK requires it and because a row that said nothing about what
 * it undid would be unreadable in the history.
 */
export async function withdrawLooseCaptureLink(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
): Promise<LooseLinkWithdrawalOutcome> {
  requireCapability(ctx, "field.surveys");
  assertMayPlaceSomeCapture(ctx);
  const projectId = requireProject(ctx);

  const parsed = withdrawLooseCaptureLinkInputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new PayloadRejected(parsed.error.issues.map((issue) => issue.path.join(".")));
  }
  const { captureId, linkId, reason } = parsed.data;

  return withFieldContext(db, ctx, async (tx) => {
    // The same serialisation the placement takes, and for the same reason: withdraw-then-place from
    // two screens must not end with two live destinations and nothing on screen saying so.
    await lockProjectForOperationChange(tx, ctx.tenantId, projectId);

    const captureRows = await tx.execute<{
      id: string;
      folio: string;
      captured_by_user_id: string;
    }>(sql`
      select c.id, c.folio, c.captured_by_user_id
        from app.field_loose_capture c
       where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId}
         and c.id = ${captureId}
       limit 1
    `);
    const capture = captureRows.rows[0];
    if (!capture) throw new NotFound("loose capture");

    const liveRows = await tx.execute<{
      id: string;
      link_kind: LooseCaptureLinkKind;
      parcel_id: string | null;
      road_label: string | null;
    }>(sql`
      select l.id, l.link_kind, l.parcel_id, l.road_label
        from app.field_loose_capture_link l
       where l.tenant_id = ${ctx.tenantId} and l.project_id = ${projectId}
         and l.loose_capture_id = ${captureId} and l.is_primary
         and not exists (select 1 from app.field_loose_capture_link s
                          where s.tenant_id = l.tenant_id and s.supersedes_link_id = l.id)
       limit 1
    `);
    const live = liveRows.rows[0];

    const allowed = assertLooseLinkWithdrawalAllowed({
      capture: { capturedByUserId: capture.captured_by_user_id },
      actor: { userId: ctx.userId, mayDecideForOthers: can(ctx, "field.corrections.request") },
      liveLink: { exists: Boolean(live) },
    });
    if (!allowed.ok) return { ok: false as const, refusal: allowed.refusal };
    // Narrowing for the compiler; `allowed.ok` already means there is one.
    if (!live) return { ok: false as const, refusal: "no_live_link_to_withdraw" as const };

    /*
     * Withdrawing a placement that is no longer the live one is refused by name rather than
     * applied to whatever is live now. Somebody read a screen that has since changed, and doing it
     * anyway would undo a decision they never saw.
     */
    if (live.id !== linkId) {
      return { ok: false as const, refusal: "not_the_live_link" as const };
    }

    const withdrawalId = randomUUID();
    await tx.insert(fieldSchema.fieldLooseCaptureLink).values({
      id: withdrawalId,
      tenantId: ctx.tenantId,
      projectId,
      looseCaptureId: captureId,
      linkKind: live.link_kind,
      parcelId: live.parcel_id,
      roadLabel: live.road_label,
      isPrimary: false,
      supersedesLinkId: live.id,
      linkedByUserId: ctx.userId,
      reason,
    });

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.loose_capture.link_withdrawn",
        objectKind: "field_loose_capture_link",
        objectId: withdrawalId,
        // The folio, the kind and which decision was undone. Never the reason, never the place,
        // never the community and never the road label (the placement's audit says why).
        details: {
          folio: capture.folio,
          captureId,
          linkKind: live.link_kind,
          withdrew: live.id,
        },
      },
    );

    const links = (await readLinks(tx, ctx, projectId, captureId)).get(captureId) ?? [];
    return {
      ok: true as const,
      withdrawalLinkId: withdrawalId,
      withdrawnLinkId: live.id,
      linkState: stateOf(links),
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * internals
 * ------------------------------------------------------------------------------------------ */

/**
 * Two grants open this door, and the domain decides which rows each one reaches.
 *
 * `field.corrections.request` is coordination: deciding about other people's field work, which is
 * what that key already means (ADR-038). `field.capture` is a technician placing **their own**
 * interview — the thing they are the only person able to know at an assembly — and the ownership
 * half of that is `mayPlaceCapture` in the domain, re-checked against the row rather than inferred
 * from the grant here.
 *
 * A caller with neither is denied before a row is read. The message names the coordination grant
 * because a reader without either is, in practice, somebody whose role does no field work at all.
 */
/**
 * Reading the **queue** — which interviews are waiting for a destination, and what each one is.
 *
 * Two keys, and deliberately not three (ADR-052 §4). `field.responses.read` admits it because a
 * loose capture is a community's answers and that is the door those go behind.
 * `field.corrections.request` admits it because it is the key the placement itself takes: a person
 * who may decide where an interview belongs has to be able to see that it exists, and what they
 * get is the folio and its destination — `app.survey_answer` is untouched by migración 0078, so
 * the answers are refused by the database and not by this line.
 *
 * `field.capture` is **not** here, although it admits the placement. A technician places their own
 * interview from the device, which reaches this module through the sync handler and not through
 * the inbox; letting the key in would have turned "my own capture" into "the project's queue, as
 * far as the row policies allow", which is a different statement about a different screen.
 */
function assertMayReadLooseInbox(ctx: RequestContext): void {
  if (can(ctx, "field.responses.read")) return;
  requirePermission(ctx, "field.corrections.request");
}

function assertMayPlaceSomeCapture(ctx: RequestContext): void {
  if (can(ctx, "field.corrections.request") || can(ctx, "field.capture")) return;
  throw new PermissionDenied({
    role: ctx.projectRole ?? ctx.tenantRole,
    restrictedData: "field.corrections.request",
  });
}

/**
 * A type alias rather than an interface, on purpose: only an alias of an object literal gets the
 * implicit index signature the driver's row type requires.
 */
type RawCaptureRow = {
  id: string;
  folio: string;
  place_reference: string | null;
  community_label: string | null;
  suggested_road_label: string | null;
  occurred_on: string | null;
  created_at: Date | string;
  captured_by_user_id: string;
  captured_by_name: string | null;
  provenance_id: string;
  instrument_name: string;
  version_label: string;
  response_status: string | null;
  answer_count: number;
  photo_count: number;
};

type RawLooseMediaRow = {
  id: string;
  kind: FieldMediaKind;
  captured_at: Date | string;
  note: string | null;
  has_location: boolean;
  /** `bigint` over the wire, so the driver hands it back as a string. */
  size_bytes: number | string;
  mime_type: string;
};

function toLooseMedia(row: RawLooseMediaRow): LooseCaptureMedia {
  return {
    mediaId: row.id,
    kind: row.kind,
    capturedAt: asIso(row.captured_at),
    note: row.note,
    hasLocation: row.has_location,
    sizeBytes: Number(row.size_bytes),
    mimeType: row.mime_type,
  };
}

/**
 * The links of one capture, or of every capture of the project, in one query.
 *
 * Which link is **live** is not `is_primary`. The partial unique index admits one primary row that
 * supersedes nothing, and a correction is a primary row that supersedes the previous one — so a
 * capture corrected twice has three primary rows and exactly one of them is current: the one
 * nothing supersedes. Reading `is_primary` alone would show a corrected destination as still
 * standing, beside the correction.
 */
/**
 * What a placement is called on screen, by kind.
 *
 * Three kinds, three sources, and no fall-through: a kind whose own column is null prints nothing
 * rather than borrowing another kind's column, because a destination drawn from the wrong column
 * is a destination somebody will act on.
 */
function labelOf(row: {
  readonly link_kind: LooseCaptureLinkKind;
  readonly parcel_code: string | null;
  readonly road_label: string | null;
  readonly temporary_folio: string | null;
}): string {
  if (row.link_kind === "PARCEL") return row.parcel_code ?? "";
  if (row.link_kind === "TEMPORARY_PARCEL") return row.temporary_folio ?? "";
  return row.road_label ?? "";
}

async function readLinks(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  captureId: string | null,
): Promise<Map<string, LooseLinkEntry[]>> {
  const rows = await tx.execute<{
    id: string;
    loose_capture_id: string;
    link_kind: LooseCaptureLinkKind;
    parcel_id: string | null;
    parcel_code: string | null;
    road_label: string | null;
    temporary_folio: string | null;
    is_primary: boolean;
    reason: string;
    linked_at: Date | string;
    linked_by_name: string | null;
    supersedes_link_id: string | null;
    superseded_by_link_id: string | null;
  }>(sql`
    select l.id,
           l.loose_capture_id,
           l.link_kind,
           l.parcel_id,
           p.parcel_code,
           l.road_label,
           tp.folio as temporary_folio,
           l.is_primary,
           l.reason,
           l.linked_at,
           u.name as linked_by_name,
           l.supersedes_link_id,
           (select s.id from app.field_loose_capture_link s
             where s.tenant_id = l.tenant_id and s.supersedes_link_id = l.id
             limit 1) as superseded_by_link_id
      from app.field_loose_capture_link l
      left join app.parcel p on p.tenant_id = l.tenant_id and p.id = l.parcel_id
      left join app.field_temporary_parcel tp
        on tp.tenant_id = l.tenant_id and tp.id = l.temporary_parcel_id
      left join app."user" u on u.id = l.linked_by_user_id
     where l.tenant_id = ${ctx.tenantId} and l.project_id = ${projectId}
       ${captureId === null ? sql`` : sql`and l.loose_capture_id = ${captureId}`}
     order by l.linked_at, l.id
  `);

  const byCapture = new Map<string, LooseLinkEntry[]>();
  for (const row of rows.rows) {
    const entry: LooseLinkEntry = {
      linkId: row.id,
      kind: row.link_kind,
      /*
       * A parcel is named by its code — an identifier a reader uses, never its uuid. A road is
       * named by the words that were recorded for it. And a placeholder is named by its folio:
       * until this join existed the third kind fell through to `road_label`, which a
       * `TEMPORARY_PARCEL` link never carries, so the destination of a placed interview was drawn
       * as an empty string. The screen showed a placement with nowhere in it.
       */
      label: labelOf(row),
      parcelId: row.parcel_id,
      isPrimary: row.is_primary,
      reason: row.reason,
      linkedAt: asIso(row.linked_at),
      linkedByName: row.linked_by_name,
      supersedesLinkId: row.supersedes_link_id,
      supersededByLinkId: row.superseded_by_link_id,
      live: row.is_primary && row.superseded_by_link_id === null,
    };
    const list = byCapture.get(row.loose_capture_id);
    if (list) list.push(entry);
    else byCapture.set(row.loose_capture_id, [entry]);
  }
  return byCapture;
}

/** The domain's reading, over the live links only. */
function stateOf(links: ReadonlyArray<LooseLinkEntry>): LooseCaptureLinkState {
  return readLinkState(
    links.filter((link) => link.live).map((link) => ({ linkKind: link.kind, isPrimary: true })),
  );
}

function toSummary(
  row: RawCaptureRow,
  links: ReadonlyArray<LooseLinkEntry>,
  readsAnswers: boolean,
): LooseCaptureSummary {
  const live = links.find((link) => link.live) ?? null;
  return {
    captureId: row.id,
    folio: row.folio,
    instrumentName: row.instrument_name,
    versionLabel: row.version_label,
    capturedByUserId: row.captured_by_user_id,
    capturedByName: row.captured_by_name,
    occurredOn: row.occurred_on,
    createdAt: asIso(row.created_at),
    placeReference: row.place_reference,
    communityLabel: row.community_label,
    suggestedRoadLabel: row.suggested_road_label,
    responseStatus: (row.response_status as InstanceStatus | null) ?? null,
    // Not the query's zero. `app.survey_answer` stays behind `field.responses.read` (migración
    // 0078), so for a caller without it the count the database can produce is 0 — and 0 means
    // *empty interview*, which is false. `null` means *not included in your role*.
    answerCount: readsAnswers ? Number(row.answer_count ?? 0) : null,
    photoCount: Number(row.photo_count ?? 0),
    linkState: stateOf(links),
    destination: live ? { kind: live.kind, label: live.label, parcelId: live.parcelId } : null,
    provenanceId: row.provenance_id,
  };
}

function asIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * A unique violation on the one-live-primary index, told apart from every other write failure.
 *
 * Matched on the index name rather than on the message, and only on the index name: any other
 * unique violation is a bug and is rethrown rather than reported to a person as a conflict they
 * could resolve.
 */
function isOnePrimaryConflict(error: unknown): boolean {
  const candidate = error as { code?: string; constraint?: string; cause?: unknown } | null;
  if (!candidate) return false;
  if (candidate.code === "23505" && candidate.constraint === ONE_PRIMARY_INDEX) return true;
  const cause = candidate.cause as { code?: string; constraint?: string } | undefined;
  return cause?.code === "23505" && cause.constraint === ONE_PRIMARY_INDEX;
}

const ONE_PRIMARY_INDEX = "field_loose_capture_one_primary_idx";

function requireProject(ctx: RequestContext): string {
  if (ctx.projectId === null) throw new NotFound("this action needs a project context");
  return ctx.projectId;
}

/* ---------------------------------------------------------------------------------------------
 * A settled placeholder carries its interviews to the parcel
 * ------------------------------------------------------------------------------------------ */

export interface TemporaryParcelRelinkResult {
  /** How many interviews moved from the placeholder to the parcel. */
  readonly relinked: number;
  /** Their captures, so the caller can say which, and a test can assert on them. */
  readonly captureIds: ReadonlyArray<string>;
}

/**
 * Move every interview placed on a placeholder to the parcel Cartography said it is.
 *
 * ## Why this exists
 *
 * Until now `decideTemporaryParcel` wrote a decision and stopped. The folio was settled, the
 * screen said *corresponde al predio 118*, and the three interviews stayed pointing at a
 * placeholder — so the parcel's own page showed nothing, and the only way to finish the journey
 * was to place each capture again by hand, inventing a reason for a decision somebody had already
 * taken and recorded. The December order names the gap: *entrega un recorrido claro que termine
 * con las tres encuestas vinculadas al predio definitivo.*
 *
 * ## What it does and does not do
 *
 * It writes a **new primary link** per interview, superseding the placeholder link. Nothing is
 * rewritten: the previous row keeps its author, its date and its reason, and the lineage says
 * which decision replaced it — the same shape a correction already had (ADR-051 §5).
 *
 * It does **not** touch the interview. No `survey_instance` row changes status, no visit is
 * created, no assignment appears and no parcel's coverage moves: a loose capture linked to a
 * parcel is still a loose capture, and a link is a statement about where it belongs rather than a
 * record that somebody was sent there. A test asserts each of those absences, because the
 * tempting version of this function is the one that "completes" the parcel.
 *
 * It is called **inside the decision's transaction**, so a decision that is recorded and
 * interviews that moved are one fact or neither.
 */
export async function relinkCapturesOfSettledTemporaryParcel(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  input: {
    readonly temporaryParcelId: string;
    readonly parcelId: string;
    /** The decision's own justification. The full text stays on the decision row. */
    readonly justification: string;
  },
): Promise<TemporaryParcelRelinkResult> {
  const live = await tx.execute<{ link_id: string; capture_id: string }>(sql`
    select l.id as link_id, l.loose_capture_id as capture_id
      from app.field_loose_capture_link l
     where l.tenant_id = ${ctx.tenantId} and l.project_id = ${projectId}
       and l.temporary_parcel_id = ${input.temporaryParcelId}
       and l.link_kind = 'TEMPORARY_PARCEL'
       and l.is_primary
       and not exists (select 1 from app.field_loose_capture_link s
                        where s.tenant_id = l.tenant_id and s.supersedes_link_id = l.id)
     order by l.linked_at, l.id
  `);
  if (live.rows.length === 0) return { relinked: 0, captureIds: [] };

  /*
   * The reason recorded on the link is the reason the decision gave, because it is a reason about
   * exactly this. A link's reason is bounded at 500 characters and a justification at 1000, so a
   * long one is cut here and marked as cut — the whole text is on the decision row, under the same
   * RLS, and inventing a shorter sentence would put words in the decider's mouth.
   */
  const reason =
    input.justification.length > 500
      ? `${input.justification.slice(0, 497)}…`
      : input.justification;

  const captureIds: string[] = [];
  for (const row of live.rows) {
    await tx.insert(fieldSchema.fieldLooseCaptureLink).values({
      id: randomUUID(),
      tenantId: ctx.tenantId,
      projectId,
      looseCaptureId: row.capture_id,
      linkKind: "PARCEL",
      parcelId: input.parcelId,
      roadLabel: null,
      temporaryParcelId: null,
      isPrimary: true,
      supersedesLinkId: row.link_id,
      linkedByUserId: ctx.userId,
      reason,
    });
    captureIds.push(row.capture_id);
  }

  return { relinked: captureIds.length, captureIds };
}
