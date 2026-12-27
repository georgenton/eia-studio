import { randomUUID } from "node:crypto";

import { fieldSchema, type Database, type DbTx } from "@eia/db";
import {
  deriveOfflineWindow,
  DomainError,
  FieldMediaDeclaredWithOtherBytes,
  invitationStatusAfter,
  pushRefusalFor,
  NotFound,
  PermissionDenied,
  SurveyAlreadySubmittedElsewhere,
  requireCapability,
  requirePermission,
  type RequestContext,
} from "@eia/domain";
import {
  commandResultSchema,
  FIELD_SYNC_PROTOCOL_VERSION,
  FIELD_SYNC_PROTOCOL_VERSION_V4,
  looseCaptureCommandSchema,
  socializationDeliveryCommandSchema,
  syncCommandSchema,
  type CommandResult,
  type ConflictReason,
  type LooseCaptureCommand,
  type SocializationDeliveryCommand,
  type SyncCommand,
  type SyncPullResponse,
  type SyncPushResponse,
  v4CommandResultSchema,
  type V4CommandResult,
  type V4SyncPushResponse,
  type PullSurveyChanges,
} from "@eia/field-sync-contract";
import { and, desc, eq, sql } from "drizzle-orm";

import { withFieldContext } from "./context";
import { readProjectDataGeneration } from "./data-generation";
import { linkLooseCapture, withdrawLooseCaptureLink } from "./loose-capture-links";
import { declareLooseMedia } from "./media";
import { createLooseCapture, saveLooseSurveyDraft, submitLooseSurvey } from "./use-cases";
import { declareFieldMedia } from "./media";
import { recordDeliveryAttempt } from "./socializations";
import { declareTemporaryParcel } from "./temporary-parcels";
import { encodeCursor, readAssignmentsForPull, readOwnerReferenceOffer } from "./field-pack";
import { completeVisit, saveSurveyDraft, startVisit, submitSurveyInstance } from "./use-cases";

/**
 * Executing what a device captured offline.
 *
 * ## The one invariant
 *
 * **The same command, sent any number of times, produces one result and one set of rows.** It is
 * the property the whole mobile channel is judged on, and it is built from three things that have
 * to hold together:
 *
 * 1. the device names each intent once — `commandId`, generated when the technician acts;
 * 2. the use-cases underneath are the web app's own, and were already idempotent *by intent* — an
 *    open visit is returned rather than started twice, exactly one response exists per assignment
 *    and version by unique constraint, and a submitted response comes back as a result rather than
 *    as an error;
 * 3. `app.field_sync_receipt` remembers what each command id produced, so a retry replays an
 *    answer instead of re-deciding it.
 *
 * ## The receipt is written after the work, deliberately
 *
 * A use-case opens its own transaction — that is how every caller in this product reaches the
 * database — so the receipt cannot share it without rewriting four use-cases to take a handle.
 * That is a worse trade than it looks, because the failure the shared transaction would prevent is
 * already harmless: a crash between the work and its receipt leaves work applied and unrecorded,
 * the device retries, and the idempotent use-case returns *the same* visit or response. No
 * duplicate is possible; the cost is one wasted round trip in a rare case.
 *
 * The reverse order would not be harmless, so it is not used: a receipt written first could
 * acknowledge work that never happened.
 *
 * ## Why each command is its own transaction
 *
 * A batch of fifteen commands where the ninth conflicts must not discard the eight that worked:
 * the technician would sync again and again and lose the same eight every time. So the batch is a
 * transport convenience and the transaction boundary is one command — which is also what lets the
 * response tell the device, command by command, what it may stop retrying.
 */
export interface ProcessSyncOptions {
  readonly now?: Date;
}

export interface ProcessV4SyncOptions extends ProcessSyncOptions {
  /**
   * The base this batch was minted against, as the device declared it (TD-166).
   *
   * Absent means *this build cannot tell*, never *the base matches*: an application already in
   * somebody's pocket sends nothing, and refusing it would stop a day's work from arriving over a
   * field the device has no way to fill in.
   */
  readonly dataGeneration?: string | undefined;
}

export async function processSyncCommands(
  db: Database,
  ctx: RequestContext,
  commands: ReadonlyArray<SyncCommand>,
  options: ProcessSyncOptions = {},
): Promise<SyncPushResponse> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.capture");
  if (ctx.projectId === null) throw new Error("processSyncCommands requires a project context");
  const now = options.now ?? new Date();

  const results: CommandResult[] = [];
  for (const command of commands) {
    results.push(await processOne(db, ctx, command));
  }
  return {
    protocolVersion: FIELD_SYNC_PROTOCOL_VERSION,
    results,
    cursor: encodeCursor(now),
  };
}

const EMPTY: Omit<CommandResult, "commandId" | "outcome"> = {
  visitId: null,
  instanceId: null,
  instanceStatus: null,
  assignmentStatus: null,
  conflictReason: null,
  message: null,
};

function conflict(commandId: string, reason: ConflictReason, message: string): CommandResult {
  return { ...EMPTY, commandId, outcome: "conflict", conflictReason: reason, message };
}

function rejected(commandId: string, message: string): CommandResult {
  return { ...EMPTY, commandId, outcome: "rejected", message };
}

function superseded(commandId: string, message: string): CommandResult {
  return { ...EMPTY, commandId, outcome: "superseded", message };
}

/**
 * Replay a remembered answer.
 *
 * `duplicate` is a *success* word: the client's `SETTLED` list is `applied | duplicate |
 * superseded`, so a settled `media.declare` runs `acknowledgeMedia` and the next sweep deletes the
 * photograph's local file. Relabelling every remembered answer `duplicate` therefore turned a
 * refusal whose response was lost into a confirmation, and the device threw away the only copy of
 * a photograph the server had never stored.
 *
 * So only an `applied` becomes `duplicate` — that is the case the word is for, and the one the
 * device must not perform twice. Everything else is replayed exactly as it was decided: a
 * rejection stays a rejection on the fifth attempt as on the first.
 */
function replayOf(receipt: CommandResult): CommandResult {
  return receipt.outcome === "applied" ? { ...receipt, outcome: "duplicate" as const } : receipt;
}

async function processOne(
  db: Database,
  ctx: RequestContext,
  command: SyncCommand,
): Promise<CommandResult> {
  const projectId = ctx.projectId!;
  try {
    const replay = await withFieldContext(db, ctx, (tx) =>
      findReceipt(tx, ctx, projectId, command.commandId),
    );
    if (replay) {
      // The device did not hear us the first time. Say the same thing again — the *same* thing,
      // which for a refusal means the refusal (see `replayOf`).
      return replayOf(replay);
    }

    const guard =
      command.type === "survey.upsert_draft" || command.type === "survey.submit"
        ? await withFieldContext(db, ctx, (tx) => guardSurveyCommand(tx, ctx, projectId, command))
        : null;

    const decided = guard ?? (await execute(db, ctx, command));
    await recordReceipt(db, ctx, projectId, command, decided);
    return decided;
  } catch (error) {
    // A refusal the domain expressed is an answer, not a crash: the device must be told to stop
    // retrying rather than left queueing something that can never succeed.
    const answer = answerForError(command, error);
    if (!answer) throw error;
    await recordReceipt(db, ctx, projectId, command, answer).catch(() => undefined);
    return answer;
  }
}

function answerForError(command: SyncCommand, error: unknown): CommandResult | null {
  if (error instanceof NotFound) {
    return conflict(
      command.commandId,
      "assignment_reassigned",
      "Esta asignación ya no está disponible para ti. Tu trabajo local se conservó.",
    );
  }
  if (error instanceof PermissionDenied) {
    return conflict(
      command.commandId,
      "campaign_closed",
      "La campaña ya no admite capturas. Tu trabajo local se conservó.",
    );
  }
  /*
   * Two devices, one assignment, different answers. This is a conflict and not a rejection: the
   * command was well formed and the technician did nothing wrong, somebody simply filed this
   * interview first. `conflict` is also the only outcome that leaves the capture on the device
   * instead of settling it, which is the point — the work has to survive for a coordinator to
   * look at. It must be tested **before** the general `DomainError` branch, which it extends.
   */
  if (error instanceof SurveyAlreadySubmittedElsewhere) {
    return conflict(
      command.commandId,
      "submitted_server_side",
      "Esta ficha ya fue enviada con otras respuestas desde otro dispositivo. " +
        "Tu captura se conservó en el teléfono para que coordinación la revise.",
    );
  }
  /*
   * The same photograph, declared again with different bytes. A conflict rather than a rejection,
   * and above all not a success: `conflict` is the only outcome that leaves the file on the device
   * rather than settling the command, and settling it is what releases the photograph's only copy
   * (ADR-032, `mayDeleteLocalFile`).
   *
   * The reason travels as `submitted_server_side`, which is the vocabulary's word for *the server
   * already holds something else for this, filed elsewhere*. It is the nearest true member of a
   * closed enum that installed builds parse with `.strict()`; a sixth member would fail to parse
   * on every phone in the field. The sentence the technician reads is this message, and it names
   * the photograph. Recorded in `docs/TECH_DEBT.md` with TD-159, which is the entry about the
   * receipt not naming the photograph.
   */
  if (error instanceof FieldMediaDeclaredWithOtherBytes) {
    return conflict(
      command.commandId,
      "submitted_server_side",
      "Esta fotografía ya está registrada con otro archivo. La copia del teléfono se conservó " +
        "para que coordinación la revise.",
    );
  }
  if (error instanceof DomainError) return rejected(command.commandId, error.message);
  return null;
}

/**
 * Run one command through the use-case the browser would have used.
 *
 * Note what this does **not** do: it writes no visit, no response and no answer of its own. A
 * device therefore cannot produce a row the web form could not have produced, and a rule added to
 * the domain tomorrow applies to the mobile channel without anybody remembering to copy it here.
 */
async function execute(
  db: Database,
  ctx: RequestContext,
  command: SyncCommand,
): Promise<CommandResult> {
  switch (command.type) {
    case "visit.start": {
      const result = await startVisit(
        db,
        ctx,
        {
          assignmentId: command.payload.assignmentId,
          location: command.payload.location
            ? {
                latitude: command.payload.location.latitude,
                longitude: command.payload.location.longitude,
                accuracyM: command.payload.location.accuracyM,
                capturedAt: new Date(command.payload.location.capturedAt),
              }
            : null,
          locationOutcome: command.payload.locationOutcome,
        },
        "EIA_FIELD_MOBILE",
      );
      return {
        ...EMPTY,
        commandId: command.commandId,
        outcome: "applied",
        visitId: result.visitId,
      };
    }
    case "survey.upsert_draft": {
      const result = await saveSurveyDraft(
        db,
        ctx,
        {
          assignmentId: command.payload.assignmentId,
          visitId: command.payload.visitId,
          answers: command.payload.answers,
        },
        "EIA_FIELD_MOBILE",
      );
      return {
        ...EMPTY,
        commandId: command.commandId,
        outcome: "applied",
        instanceId: result.instanceId,
        instanceStatus: result.status,
      };
    }
    case "survey.submit": {
      const result = await submitSurveyInstance(
        db,
        ctx,
        {
          assignmentId: command.payload.assignmentId,
          visitId: command.payload.visitId,
          answers: command.payload.answers,
        },
        "EIA_FIELD_MOBILE",
      );
      return {
        ...EMPTY,
        commandId: command.commandId,
        outcome: "applied",
        instanceId: result.instanceId,
        instanceStatus: result.status,
        assignmentStatus: "COMPLETED",
        message: result.alreadySubmitted ? "El servidor ya tenía esta ficha enviada." : null,
      };
    }
    case "media.declare": {
      // The bytes are already stored and already verified (ADR-031); this writes the row that says
      // what they are. `already_declared` is `applied` on the wire, deliberately: from the device's
      // side both answers mean *the server has it, you may delete the local file*, and inventing a
      // sixth outcome for a distinction the device cannot act on would be protocol nobody uses.
      const result = await declareFieldMedia(db, ctx, {
        assignmentId: command.payload.assignmentId,
        visitId: command.payload.visitId,
        localId: command.payload.localId,
        storedObjectId: command.payload.storedObjectId,
        kind: command.payload.kind,
        capturedAt: command.payload.capturedAt,
        note: command.payload.note,
        location: command.payload.location
          ? {
              latitude: command.payload.location.latitude,
              longitude: command.payload.location.longitude,
              accuracyM: command.payload.location.accuracyM,
              // The fix's own moment. `wireLocationSchema` calls it `capturedAt`; on this side of
              // the boundary it is `locatedAt`, because `capturedAt` already means the shutter.
              locatedAt: command.payload.location.capturedAt,
            }
          : null,
        /*
         * What is known about the attempt. Absent from an older build's declaration and therefore
         * absent here: the use-case stores null, and null means unknown rather than "no position".
         */
        ...(command.payload.locationOutcome === undefined
          ? {}
          : { locationOutcome: command.payload.locationOutcome }),
        ...(command.payload.locationMocked === undefined
          ? {}
          : { locationMocked: command.payload.locationMocked }),
        ...(command.payload.locationSource === undefined
          ? {}
          : { locationSource: command.payload.locationSource }),
        /*
         * El croquis, cuando lo es. Una construcción antigua no manda ninguno de los tres y el
         * caso de uso guarda null; una que los manda queda sujeta a la misma guarda que el
         * navegador — la ficha tiene que ser de esta visita, y la versión la deduce el servidor
         * de la instancia y nunca del teléfono.
         */
        ...(command.payload.surveyInstanceId === undefined
          ? {}
          : { surveyInstanceId: command.payload.surveyInstanceId }),
        ...(command.payload.section === undefined ? {} : { section: command.payload.section }),
        ...(command.payload.source === undefined ? {} : { source: command.payload.source }),
      });
      return {
        ...EMPTY,
        commandId: command.commandId,
        outcome: "applied",
        visitId: result.visitId,
      };
    }
    case "visit.finish": {
      const result = await completeVisit(db, ctx, command.payload.visitId);
      return {
        ...EMPTY,
        commandId: command.commandId,
        outcome: "applied",
        visitId: result.visitId,
      };
    }
  }
}

/**
 * The three conflicts a survey command can meet, checked before anything is written.
 *
 * **The questionnaire moved.** The device answers the version it downloaded; if the campaign now
 * names a different one, those answers are answers to different questions. The server refuses
 * rather than reinterpreting them, and the device keeps the draft for a person to look at.
 *
 * **The response is already submitted, and this is a draft.** Terminal, and *superseded* rather
 * than *conflict*: the work is accounted for, there is nothing for anybody to review, and the
 * queue must stop.
 *
 * **A stale revision.** A draft whose `deviceRevision` is not newer than the last one applied for
 * this entity arrived out of order behind a fresher one. Applying it would write older answers
 * over newer ones — the silent data loss that "last write wins" produces on a bad connection.
 */
async function guardSurveyCommand(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  command: Extract<SyncCommand, { type: "survey.upsert_draft" | "survey.submit" }>,
): Promise<CommandResult | null> {
  const rows = await tx.execute(sql`
    select c.survey_version_id, c.status as campaign_status, fa.status as assignment_status,
           si.status as instance_status
      from app.field_assignment fa
      join app.survey_campaign c on c.tenant_id = fa.tenant_id and c.id = fa.campaign_id
      left join app.survey_instance si
        on si.tenant_id = fa.tenant_id and si.assignment_id = fa.id
       and si.survey_version_id = c.survey_version_id
     where fa.tenant_id = ${ctx.tenantId} and fa.project_id = ${projectId}
       and fa.id = ${command.payload.assignmentId}
       and fa.assignee_user_id = ${ctx.userId}
     limit 1
  `);
  const row = rows.rows[0] as
    | {
        survey_version_id: string;
        campaign_status: string;
        assignment_status: string;
        instance_status: string | null;
      }
    | undefined;
  if (!row) {
    return conflict(
      command.commandId,
      "assignment_reassigned",
      "Esta asignación ya no es tuya. Tu trabajo local se conservó para revisión.",
    );
  }
  if (row.assignment_status === "CANCELLED") {
    return conflict(
      command.commandId,
      "assignment_cancelled",
      "La asignación fue cancelada. Tu trabajo local se conservó para revisión.",
    );
  }
  if (row.campaign_status !== "ACTIVE") {
    return conflict(
      command.commandId,
      "campaign_closed",
      "La campaña fue cerrada. Tu trabajo local se conservó para revisión.",
    );
  }
  if (row.survey_version_id !== command.payload.surveyVersionId) {
    return conflict(
      command.commandId,
      "survey_version_changed",
      "El cuestionario cambió en el servidor después de tu descarga. Tus respuestas se " +
        "conservaron sin reinterpretarlas.",
    );
  }
  if (command.type === "survey.upsert_draft" && row.instance_status === "SUBMITTED") {
    return superseded(
      command.commandId,
      "La ficha ya estaba enviada; este borrador quedó sin efecto.",
    );
  }

  const lastRevision = await lastAppliedRevision(
    tx,
    ctx,
    projectId,
    command.payload.assignmentId,
    command.type,
  );
  if (lastRevision !== null && command.deviceRevision <= lastRevision) {
    return superseded(
      command.commandId,
      "Llegó una versión más reciente de esta ficha antes que esta.",
    );
  }
  return null;
}

async function lastAppliedRevision(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  entityId: string,
  commandType: SyncCommand["type"],
): Promise<number | null> {
  const rows = await tx
    .select({ deviceRevision: fieldSchema.fieldSyncReceipt.deviceRevision })
    .from(fieldSchema.fieldSyncReceipt)
    .where(
      and(
        eq(fieldSchema.fieldSyncReceipt.tenantId, ctx.tenantId),
        eq(fieldSchema.fieldSyncReceipt.projectId, projectId),
        eq(fieldSchema.fieldSyncReceipt.userId, ctx.userId),
        eq(fieldSchema.fieldSyncReceipt.entityId, entityId),
        eq(fieldSchema.fieldSyncReceipt.commandType, commandType),
        eq(fieldSchema.fieldSyncReceipt.outcome, "applied"),
      ),
    )
    .orderBy(desc(fieldSchema.fieldSyncReceipt.deviceRevision))
    .limit(1);
  return rows[0]?.deviceRevision ?? null;
}

async function findReceipt(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  commandId: string,
): Promise<CommandResult | null> {
  const rows = await tx
    .select({ result: fieldSchema.fieldSyncReceipt.result })
    .from(fieldSchema.fieldSyncReceipt)
    .where(
      and(
        eq(fieldSchema.fieldSyncReceipt.tenantId, ctx.tenantId),
        eq(fieldSchema.fieldSyncReceipt.projectId, projectId),
        eq(fieldSchema.fieldSyncReceipt.commandId, commandId),
      ),
    )
    .limit(1);
  const stored = rows[0]?.result;
  if (!stored) return null;
  return commandResultSchema.parse(stored);
}

/**
 * Record what this command produced.
 *
 * `onConflictDoNothing` on the unique `(tenant, project, command_id)` key, because two retries can
 * legitimately be in flight at once: the loser of that race must not fail the command it just
 * completed successfully. The stored answer is the winner's, and both devices see the same one.
 */
async function recordReceipt(
  db: Database,
  ctx: RequestContext,
  projectId: string,
  command: SyncCommand,
  result: CommandResult,
): Promise<void> {
  await withFieldContext(db, ctx, async (tx) => {
    await tx
      .insert(fieldSchema.fieldSyncReceipt)
      .values({
        id: randomUUID(),
        tenantId: ctx.tenantId,
        projectId,
        // From the session, never from the payload: a device cannot say whose work this is.
        userId: ctx.userId,
        commandId: command.commandId,
        commandType: command.type,
        outcome: result.outcome,
        entityKind: entityKindFor(command.type),
        entityId: command.payload.assignmentId,
        deviceRevision: command.deviceRevision,
        result,
      })
      .onConflictDoNothing();
  });
}

/**
 * Which local thing a command was about, so a stale revision can be recognised against the right
 * one. A photograph is neither a visit nor a survey: two photographs of one visit are two
 * independent intents, and ordering them against each other would be meaningless.
 */
function entityKindFor(type: SyncCommand["type"]): string {
  if (type === "media.declare") return "media";
  return type.startsWith("visit.") ? "visit" : "survey";
}

/* ---------------------------------------------------------------------------------------------
 * Pull
 * ------------------------------------------------------------------------------------------ */

/**
 * What changed for this technician.
 *
 * Returns the **current** set of their assignments plus the ids that are no longer theirs, rather
 * than a diff — see `field-pack.ts` for why a set this small is answered completely instead of
 * incrementally. The device reconciles: it upserts what it is given and marks anything revoked,
 * and it never deletes local work over it.
 */
export async function pullFieldChanges(
  db: Database,
  ctx: RequestContext,
  input: {
    readonly knownAssignmentIds: ReadonlyArray<string>;
    /** The session behind this pull; the renewed offline window can never outlive it. */
    readonly sessionExpiresAt: Date;
  },
  options: ProcessSyncOptions = {},
): Promise<SyncPullResponse | null> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.read_own");
  if (ctx.projectId === null) throw new Error("pullFieldChanges requires a project context");
  const projectId = ctx.projectId;
  const now = options.now ?? new Date();

  return withFieldContext(db, ctx, async (tx) => {
    const changes = await readSurveyChanges(tx, ctx, projectId);
    const first = changes[0];
    if (first === undefined) return null;

    /*
     * Revocation is computed over **every** current instrument, not over the one this response
     * carries. A project running three campaigns would otherwise answer a device holding all
     * three with "the other two are no longer yours", and the device would mark a day of real
     * work *requiere revisión* — over a figure that was never about it (migration 0065).
     */
    const currentIds = new Set(changes.flatMap((c) => c.assignments.map((a) => a.id)));
    const revoked = input.knownAssignmentIds.filter((id) => !currentIds.has(id));

    return {
      protocolVersion: FIELD_SYNC_PROTOCOL_VERSION,
      campaignStatus: first.campaignStatus,
      surveyVersionId: first.surveyVersionId,
      assignments: [...first.assignments],
      revokedAssignmentIds: revoked,
      // A successful pull is server contact, so it renews the offline window on the same terms
      // the pack was issued under — which is why syncing is what a technician does before driving
      // out, and why the app says so when the window is close.
      validity: (() => {
        const window = deriveOfflineWindow({ now, sessionExpiresAt: input.sessionExpiresAt });
        return {
          issuedAt: window.issuedAt.toISOString(),
          expiresAt: window.expiresAt.toISOString(),
          basis: window.basis,
        };
      })(),
      cursor: encodeCursor(now),
    };
  });
}

/**
 * What this technician's work looks like right now, one entry per current instrument.
 *
 * Ordered **earliest activated first**, like the pack, so an installed APK that reads one entry
 * keeps reading the sheet it already read (`readActiveSurveyWorks` says why at length).
 */
async function readSurveyChanges(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  /* Absent on the v3 path, which no build declares anything to. */
  supports: { readonly ownerReference?: boolean | undefined } = {},
): Promise<ReadonlyArray<PullSurveyChanges>> {
  const campaignRows = await tx.execute(sql`
    select c.id, c.status, c.survey_version_id
      from app.survey_campaign c
     where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId} and c.status = 'ACTIVE'
     order by c.activated_at asc nulls last, c.id asc
  `);
  const campaigns = (campaignRows.rows ?? []) as unknown as ReadonlyArray<{
    id: string;
    status: "ACTIVE";
    survey_version_id: string;
  }>;
  const ownerOffer = await readOwnerReferenceOffer(
    tx,
    ctx,
    projectId,
    campaigns.map((campaign) => campaign.survey_version_id),
    supports.ownerReference === true,
  );
  const changes: PullSurveyChanges[] = [];
  for (const campaign of campaigns) {
    const assignments = await readAssignmentsForPull(
      tx,
      ctx,
      projectId,
      campaign.id,
      campaign.survey_version_id,
      ownerOffer,
    );
    changes.push({
      campaignStatus: campaign.status,
      surveyVersionId: campaign.survey_version_id,
      assignments: [...assignments],
    });
  }
  return changes;
}

/**
 * The v4 pull's survey half: **every** current instrument, and what is no longer this
 * technician's across all of them.
 *
 * Separate from `pullFieldChanges` rather than widening it, because v3's response can carry one
 * campaign and must keep carrying exactly that — its schema is `.strict()` on the device.
 */
export async function pullWorkSurveyChanges(
  db: Database,
  ctx: RequestContext,
  input: { readonly knownAssignmentIds: ReadonlyArray<string> },
  /**
   * What the client declared (ADR-041, ADR-064).
   *
   * Carried into the pull and not only into the pack, because a parcel reassigned after the first
   * download arrives **here**: a reference that appeared only in a fresh pack would leave the
   * technician looking at a new parcel with no owner and no way to tell whether it has none.
   */
  supports: { readonly ownerReference?: boolean | undefined } = {},
): Promise<{
  readonly changes: ReadonlyArray<PullSurveyChanges>;
  readonly revokedAssignmentIds: ReadonlyArray<string>;
}> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.assignments.read_own");
  if (ctx.projectId === null) throw new Error("pullWorkSurveyChanges requires a project context");
  const projectId = ctx.projectId;
  return withFieldContext(db, ctx, async (tx) => {
    const changes = await readSurveyChanges(tx, ctx, projectId, supports);
    const currentIds = new Set(changes.flatMap((c) => c.assignments.map((a) => a.id)));
    return {
      changes,
      revokedAssignmentIds: input.knownAssignmentIds.filter((id) => !currentIds.has(id)),
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * Protocol v4 — the same engine, one more command (ADR-041)
 * ------------------------------------------------------------------------------------------ */

/**
 * v4's push, built on v3's rather than beside it.
 *
 * The five inherited commands are **the same commands**: a device speaking v4 that starts a
 * visit means exactly what a v3 device means. So their envelope's `protocolVersion` is rewritten
 * to 3 and they go through `processOne` — the receipt table, the guards, the idempotent
 * use-cases, all of it. A second sync engine is the thing this block was told not to build, and
 * the reason is plain: two engines would eventually disagree about what a retry means.
 *
 * `socialization.delivery.record` is new, so it has its own path — and it still writes a receipt
 * through the same helper, because the zero-duplicate invariant is a property of the channel and
 * not of one command.
 */
export async function processWorkSyncCommands(
  db: Database,
  ctx: RequestContext,
  commands: ReadonlyArray<unknown>,
  options: ProcessV4SyncOptions = {},
): Promise<V4SyncPushResponse> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.capture");
  if (ctx.projectId === null) throw new Error("processWorkSyncCommands requires a project");
  const now = options.now ?? new Date();

  /*
   * **A queue that cannot say which base it belongs to is refused before anything is written**
   * (TD-166).
   *
   * Checked here, once, ahead of the loop, because the property that matters is *nothing was
   * written*: a batch refused halfway would leave a visit started in a base the rest of the day's
   * work does not belong to, which is worse than either outcome on its own.
   *
   * Two reasons, both closed words: an old base named, or **no token at all** — a build from before
   * the token existed, whose local database is the one a reset emptied on the server and not on the
   * phone. `pushRefusalFor` decides which; neither is a sentence and neither is improvised here.
   *
   * Every command is answered `rejected` with that reason, which is the shape the five outcomes
   * already have — the device then sets the batch aside as `REFUSED_SCOPE`, **keeps every answer
   * and every photograph**, and says so on the synchronisation screen. Nothing here deletes
   * anything, and nothing here tells a phone to.
   *
   * It is the **push** that carries the token rather than only the pull, because a device sends
   * before it fetches: without this a phone that had not yet heard of the new base would deliver
   * into it and learn afterwards.
   */
  const currentGeneration = await readProjectDataGeneration(db, ctx);
  const refusal = pushRefusalFor(options.dataGeneration, currentGeneration);
  if (refusal !== null) {
    return {
      protocolVersion: FIELD_SYNC_PROTOCOL_VERSION_V4,
      results: commands.map((raw) => ({
        ...EMPTY_V4,
        commandId: commandIdOf(raw),
        outcome: "rejected" as const,
        message: refusal,
      })),
      cursor: encodeCursor(now),
    };
  }

  const results: V4CommandResult[] = [];
  for (const raw of commands) {
    results.push(await processOneV4(db, ctx, raw));
  }
  return {
    protocolVersion: FIELD_SYNC_PROTOCOL_VERSION_V4,
    results,
    cursor: encodeCursor(now),
  };
}

const EMPTY_V4: Omit<V4CommandResult, "commandId" | "outcome"> = {
  visitId: null,
  instanceId: null,
  instanceStatus: null,
  assignmentStatus: null,
  attemptId: null,
  invitationStatus: null,
  conflictReason: null,
  message: null,
};

/** A v3 result is a v4 result with two more nulls. Widened here rather than cast. */
function widen(result: CommandResult): V4CommandResult {
  return { ...EMPTY_V4, ...result };
}

/**
 * The identifier a device put on an intent, read out of a command nobody has validated yet.
 *
 * Needed by the refusal above, which answers a whole batch without parsing any of it: a device
 * settles its outbox by `commandId`, so a refusal that invented one would leave the row retrying
 * for ever against a base that has already said no. A command with no readable id gets a fresh one,
 * which is the same thing the unrecognised-shape branch below does and for the same reason.
 */
function commandIdOf(raw: unknown): string {
  return typeof (raw as { commandId?: unknown })?.commandId === "string"
    ? (raw as { commandId: string }).commandId
    : randomUUID();
}

async function processOneV4(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
): Promise<V4CommandResult> {
  const delivery = socializationDeliveryCommandSchema.safeParse(raw);
  if (delivery.success) return processDelivery(db, ctx, delivery.data);

  const loose = looseCaptureCommandSchema.safeParse(raw);
  if (loose.success) return processLoose(db, ctx, loose.data);

  /*
   * Anything else must be one of v3's five, sent with a v4 envelope. The version is rewritten —
   * not ignored — so v3's own `.strict()` union does the validating, and a command that is
   * neither shape is rejected by it rather than by a hand-written check here.
   */
  const asV3 = {
    ...(raw as Record<string, unknown>),
    protocolVersion: FIELD_SYNC_PROTOCOL_VERSION,
  };
  const parsed = syncCommandSchema.safeParse(asV3);
  if (!parsed.success) {
    const commandId =
      typeof (raw as { commandId?: unknown })?.commandId === "string"
        ? (raw as { commandId: string }).commandId
        : randomUUID();
    return {
      ...EMPTY_V4,
      commandId,
      outcome: "rejected",
      message: "este comando no tiene una forma que el servidor reconozca",
    };
  }
  return widen(await processOne(db, ctx, parsed.data));
}

/**
 * Record a delivery the device captured, possibly hours ago and possibly offline.
 *
 * The receipt is checked first, for the reason the whole channel exists: a retry must replay an
 * answer, not re-decide it. Then `recordDeliveryAttempt` applies the rules — the invitation is
 * still this caller's, its revision is the one the device read, the event is not cancelled, and
 * a `DELIVERED` carries a photograph — and answers `conflict` rather than throwing when the
 * world moved. The device keeps its attempt and its photograph either way.
 */
async function processDelivery(
  db: Database,
  ctx: RequestContext,
  command: SocializationDeliveryCommand,
): Promise<V4CommandResult> {
  const projectId = ctx.projectId!;
  const replay = await withFieldContext(db, ctx, (tx) =>
    findV4Receipt(tx, ctx, projectId, command.commandId),
  );
  // Same rule as `processOne`: only an `applied` is a duplicate. A delivery attempt the server
  // refused must stay refused on the retry, or the handset discards the invitation's photograph.
  if (replay) {
    return replay.outcome === "applied" ? { ...replay, outcome: "duplicate" as const } : replay;
  }

  let decided: V4CommandResult;
  try {
    const result = await recordDeliveryAttempt(db, ctx, {
      invitationId: command.payload.invitationId,
      invitationRevision: command.payload.invitationRevision,
      localAttemptId: command.payload.localAttemptId,
      outcome: command.payload.outcome,
      occurredAt: new Date(command.occurredAt),
      note: command.payload.note,
      location:
        command.payload.location === null
          ? null
          : {
              latitude: command.payload.location.latitude,
              longitude: command.payload.location.longitude,
              accuracyM: command.payload.location.accuracyM,
            },
      evidenceStoredObjectId: command.payload.storedObjectId,
    });

    decided =
      result.kind === "conflict"
        ? {
            ...EMPTY_V4,
            commandId: command.commandId,
            outcome: "conflict",
            conflictReason: result.reason,
            message: result.message,
          }
        : {
            ...EMPTY_V4,
            commandId: command.commandId,
            outcome: result.duplicate ? "duplicate" : "applied",
            attemptId: result.attemptId,
            invitationStatus: invitationStatusAfter(command.payload.outcome),
          };
  } catch (error) {
    // A refusal the domain expressed is an answer. The device must stop retrying something that
    // can never succeed — a `DELIVERED` with no photograph will not acquire one by waiting.
    if (error instanceof DomainError || error instanceof NotFound) {
      decided = {
        ...EMPTY_V4,
        commandId: command.commandId,
        outcome: error instanceof PermissionDenied ? "rejected" : "rejected",
        message: error.message.slice(0, 400),
      };
    } else {
      throw error;
    }
  }

  await recordDeliveryReceipt(db, ctx, projectId, command, decided);
  return decided;
}

/**
 * A v4 receipt, read with v4's schema.
 *
 * `findReceipt` parses with v3's `commandResultSchema`, which is `.strict()` and therefore
 * refuses the two fields a delivery result carries. That is the schema doing its job: a v3
 * device must never be handed a result it cannot parse. The v4 path reads its own.
 */
async function findV4Receipt(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  commandId: string,
): Promise<V4CommandResult | null> {
  const rows = await tx
    .select({ result: fieldSchema.fieldSyncReceipt.result })
    .from(fieldSchema.fieldSyncReceipt)
    .where(
      and(
        eq(fieldSchema.fieldSyncReceipt.tenantId, ctx.tenantId),
        eq(fieldSchema.fieldSyncReceipt.projectId, projectId),
        eq(fieldSchema.fieldSyncReceipt.commandId, commandId),
      ),
    )
    .limit(1);
  const stored = rows[0]?.result;
  if (!stored) return null;
  return v4CommandResultSchema.parse(stored);
}

/** The same receipt row every other command writes, with the invitation as its entity. */
async function recordDeliveryReceipt(
  db: Database,
  ctx: RequestContext,
  projectId: string,
  command: SocializationDeliveryCommand,
  result: V4CommandResult,
): Promise<void> {
  await withFieldContext(db, ctx, async (tx) => {
    await tx
      .insert(fieldSchema.fieldSyncReceipt)
      .values({
        id: randomUUID(),
        tenantId: ctx.tenantId,
        projectId,
        userId: ctx.userId,
        commandId: command.commandId,
        commandType: "socialization.delivery.record",
        outcome: result.outcome,
        entityKind: "socialization_invitation",
        entityId: command.payload.invitationId,
        deviceRevision: command.deviceRevision,
        result,
      })
      .onConflictDoNothing();
  });
}

/* ---------------------------------------------------------------------------------------------
 * An interview that has no destination yet (migration 0066)
 * ------------------------------------------------------------------------------------------ */

/**
 * The four loose commands, through the same use-cases the web form calls.
 *
 * The receipt is read first, for the reason the whole channel exists: **a retry replays an answer,
 * it does not re-decide it.** That matters more here than anywhere else, because the device is
 * sending work that has no assignment to reconcile against — if a retry created a second interview
 * the technician would have no way to tell which of two identical folios is the real one, and
 * nothing in the study could afterwards say which answers were asked once.
 *
 * `captureId` is the entity, minted once on the device and never regenerated, so a receipt names
 * the folio rather than an assignment.
 */
async function processLoose(
  db: Database,
  ctx: RequestContext,
  command: LooseCaptureCommand,
): Promise<V4CommandResult> {
  if (ctx.projectId === null) throw new Error("processLoose requires a project");
  const projectId = ctx.projectId;

  const replayed = await withFieldContext(db, ctx, (tx) =>
    findV4Receipt(tx, ctx, projectId, command.commandId),
  );
  if (replayed !== null) return replayed;

  let result: V4CommandResult;
  try {
    result = await applyLoose(db, ctx, command);
  } catch (error) {
    /*
     * A refusal is an answer, not a transport failure. The device must stop retrying a command the
     * server will never accept — an unpublished questionnaire, a regime that is not authorised, a
     * capture belonging to somebody else — and keep the technician's answers and photographs
     * either way. A **previous rejection never becomes a success**: the receipt below records it.
     *
     * Two refusals are a **conflict** rather than a rejection, and the difference is what the
     * device does next: a conflict marks the row *requiere revisión* and keeps it for a person,
     * which is the right answer when the technician did nothing wrong and the server simply holds
     * something else — a folio somebody filed with different answers, or a photograph already
     * registered against different bytes. Neither is an acknowledgement, so neither releases a
     * local file.
     */
    const held = looseConflictMessage(error);
    result =
      held !== null
        ? {
            ...EMPTY_V4,
            commandId: command.commandId,
            outcome: "conflict",
            conflictReason: "submitted_server_side",
            message: held,
          }
        : {
            ...EMPTY_V4,
            commandId: command.commandId,
            outcome: "rejected",
            message: refusalMessage(error),
          };
  }

  await recordLooseReceipt(db, ctx, projectId, command, result);
  return result;
}

/** The switch itself, so a refusal is caught in one place and `result` is never half-assigned. */
async function applyLoose(
  db: Database,
  ctx: RequestContext,
  command: LooseCaptureCommand,
): Promise<V4CommandResult> {
  {
    switch (command.type) {
      case "loose.open": {
        const capture = await createLooseCapture(db, ctx, {
          captureId: command.payload.captureId,
          surveyVersionId: command.payload.surveyVersionId,
          declaredRegime: command.payload.declaredRegime,
          context: command.payload.context,
        });
        return {
          ...EMPTY_V4,
          commandId: command.commandId,
          outcome: "applied",
          message: capture.folio,
        };
      }
      case "loose.upsert_draft": {
        const saved = await saveLooseSurveyDraft(
          db,
          ctx,
          {
            captureId: command.payload.captureId,
            answers: command.payload.answers,
            editTexts: command.payload.editTexts,
            context: command.payload.context,
          },
          "EIA_FIELD_MOBILE",
        );
        return {
          ...EMPTY_V4,
          commandId: command.commandId,
          outcome: "applied",
          instanceId: saved.instanceId,
          instanceStatus: saved.status,
        };
      }
      case "loose.submit": {
        const submitted = await submitLooseSurvey(
          db,
          ctx,
          {
            captureId: command.payload.captureId,
            answers: command.payload.answers,
            editTexts: command.payload.editTexts,
            context: command.payload.context,
          },
          "EIA_FIELD_MOBILE",
        );
        return {
          ...EMPTY_V4,
          commandId: command.commandId,
          outcome: "applied",
          instanceId: submitted.instanceId,
          instanceStatus: submitted.status,
        };
      }
      /*
       * The technician places their own interview. The use-case decides whether they may — their
       * own capture, or coordination — and the row-level policies decide whether they can even see
       * it; this layer only translates one command into one call.
       *
       * `isPrimary: true` because a technician saying where their interview belongs is stating the
       * destination, not adding a reference. The link identifier goes back in `message` so the
       * device can withdraw the placement it made.
       */
      case "loose.link": {
        const placed = await linkLooseCapture(db, ctx, {
          captureId: command.payload.captureId,
          link:
            command.payload.linkKind === "PARCEL"
              ? {
                  linkKind: "PARCEL" as const,
                  parcelId: command.payload.parcelId ?? "",
                  isPrimary: true,
                  reason: command.payload.reason,
                }
              : {
                  linkKind: "ROAD" as const,
                  roadLabel: command.payload.roadLabel ?? "",
                  isPrimary: true,
                  reason: command.payload.reason,
                },
        });
        return placed.ok
          ? {
              ...EMPTY_V4,
              commandId: command.commandId,
              outcome: "applied",
              message: placed.linkId,
            }
          : {
              ...EMPTY_V4,
              commandId: command.commandId,
              outcome: "rejected",
              message: placed.refusal,
            };
      }
      /*
       * The interview belongs to a placeholder the technician declared (ADR-051).
       *
       * One call, the same use-case the browser uses, and the same refusals: whose capture it is,
       * whether the placeholder is of this project, and whether Cartography has already settled
       * it. `isPrimary: true` because this is the destination, not a reference beside one.
       */
      case "temporary.link": {
        const placed = await linkLooseCapture(db, ctx, {
          captureId: command.payload.captureId,
          link: {
            linkKind: "TEMPORARY_PARCEL" as const,
            temporaryParcelId: command.payload.temporaryParcelId,
            isPrimary: true,
            reason: command.payload.reason,
          },
        });
        return placed.ok
          ? {
              ...EMPTY_V4,
              commandId: command.commandId,
              outcome: "applied",
              message: placed.linkId,
            }
          : {
              ...EMPTY_V4,
              commandId: command.commandId,
              outcome: "rejected",
              message: placed.refusal,
            };
      }
      case "loose.link.withdraw": {
        const withdrawn = await withdrawLooseCaptureLink(db, ctx, {
          captureId: command.payload.captureId,
          linkId: command.payload.linkId,
          reason: command.payload.reason,
        });
        return withdrawn.ok
          ? {
              ...EMPTY_V4,
              commandId: command.commandId,
              outcome: "applied",
              message: withdrawn.withdrawalLinkId,
            }
          : {
              ...EMPTY_V4,
              commandId: command.commandId,
              outcome: "rejected",
              message: withdrawn.refusal,
            };
      }
      case "temporary.declare": {
        /*
         * A parcel the cartography does not have, declared from the roadside (ADR-051).
         *
         * The folio comes back in `message` because it is what the technician reads on the card
         * and says out loud, and because the device derived the same one locally: matching them is
         * how a phone confirms the server wrote the placeholder it declared, not another.
         */
        const declared = await declareTemporaryParcel(db, ctx, {
          temporaryParcelId: command.payload.temporaryParcelId,
          declaredRegime: command.payload.declaredRegime,
          context: command.payload.context,
          ...(command.payload.declaredOn === undefined
            ? {}
            : { declaredOn: command.payload.declaredOn }),
          ...(command.payload.notes === undefined ? {} : { notes: command.payload.notes }),
          location: command.payload.location ?? null,
          locationOutcome: command.payload.locationOutcome,
        });
        return {
          ...EMPTY_V4,
          commandId: command.commandId,
          outcome: declared.alreadyExisted ? "duplicate" : "applied",
          message: declared.folio,
        };
      }
      case "loose.media.declare": {
        const declared = await declareLooseMedia(db, ctx, {
          captureId: command.payload.captureId,
          localId: command.payload.localId,
          storedObjectId: command.payload.storedObjectId,
          capturedAt: command.payload.capturedAt,
          kind: command.payload.kind,
          note: command.payload.note ?? null,
          location: command.payload.location ?? null,
          /*
           * El origen sí; el apartado no. Una captura suelta todavía no tiene ficha, y un croquis
           * nombra la ficha que contesta: el apartado se adjunta cuando la captura se ubica y la
           * instancia existe. Mandarlo antes lo rechaza la base, no este archivo.
           */
          ...(command.payload.source === undefined ? {} : { source: command.payload.source }),
        });
        return {
          ...EMPTY_V4,
          commandId: command.commandId,
          outcome: declared.alreadyDeclared ? "duplicate" : "applied",
          message: declared.mediaId,
        };
      }
    }
  }
}

/**
 * The two refusals a technician reads as «coordinación lo revisa», in their own language.
 *
 * Spanish here rather than the domain error's message, which is developer-facing English and
 * would be rendered verbatim on the phone (ADR-025, TD-151). `null` means this is not one of the
 * two, and the caller answers `rejected`.
 */
function looseConflictMessage(error: unknown): string | null {
  if (error instanceof SurveyAlreadySubmittedElsewhere) {
    return (
      "Esta encuesta ya fue enviada con otras respuestas. Tu captura se conservó en el teléfono " +
      "para que coordinación la revise."
    );
  }
  if (error instanceof FieldMediaDeclaredWithOtherBytes) {
    return (
      "Esta fotografía ya está registrada con otro archivo. La copia del teléfono se conservó " +
      "para que coordinación la revise."
    );
  }
  return null;
}

/** Bounded operational text. Never a stack trace, never an answer, never a person's words. */
function refusalMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message.slice(0, 400);
  return "el servidor no aceptó este comando";
}

/** The same receipt row every other command writes, with the folio as its entity. */
async function recordLooseReceipt(
  db: Database,
  ctx: RequestContext,
  projectId: string,
  command: LooseCaptureCommand,
  result: V4CommandResult,
): Promise<void> {
  await withFieldContext(db, ctx, async (tx) => {
    await tx
      .insert(fieldSchema.fieldSyncReceipt)
      .values({
        id: randomUUID(),
        tenantId: ctx.tenantId,
        projectId,
        userId: ctx.userId,
        commandId: command.commandId,
        commandType: command.type,
        outcome: result.outcome,
        /*
         * What the command was about. A placeholder is not a capture, and a receipt read later to
         * answer *what did this device do?* must not say it was.
         */
        ...(command.type === "temporary.declare"
          ? {
              entityKind: "field_temporary_parcel" as const,
              entityId: command.payload.temporaryParcelId,
            }
          : {
              entityKind: "field_loose_capture" as const,
              entityId: command.payload.captureId,
            }),
        deviceRevision: command.deviceRevision,
        result,
      })
      .onConflictDoNothing();
  });
}
