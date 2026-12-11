import type {
  CommandResult,
  FieldPack,
  SyncCommand,
  V4CommandResult,
} from "@eia/field-sync-contract";
import {
  CONFLICT_REASONS,
  SYNC_PUSH_LIMIT,
  workPackSchema,
  type FieldProjectWithWork,
  type WorkPack,
} from "@eia/field-sync-contract";
import * as Crypto from "expo-crypto";
import type * as SQLite from "expo-sqlite";

import { withResolvedVisitId } from "../core/commands";
import {
  dispositionFor,
  dispositionForTransportFailure,
  withholdClosuresForUndeliveredMedia,
} from "../core/outbox-policy";
import {
  applyResult,
  assignmentsHoldingMedia,
  countPending,
  countPendingMedia,
  pendingCommands,
  recordAttempt,
  recordSyncError,
  saveFieldPack,
  setCursor,
  settleCommand,
  supersedeResolvedCommands,
} from "../db/repo";
import { decideProjectSwitch, type PendingKind } from "../core/project-switch";
import { changedWorks, heldWorks, reconcileWorks } from "../core/work-reconcile";
import {
  ensureWorkPack,
  listInvitations,
  replaceActiveProject,
  saveWorkPack,
  summarisePendingWork,
} from "../db/repo-v4";
import {
  downloadFieldPack,
  downloadWorkPack,
  pullWork,
  pushWorkCommands,
  resolveFieldScope,
  resolveWorkScope,
  ServerError,
  TransportError,
} from "./api";
import {
  queueReadyDeliveries,
  settleDeliveryForCommand,
  sweepAcknowledgedEvidence,
  uploadPendingEvidence,
} from "./deliveries";
import { acknowledgeMedia, appVersion, sweepUploadedMedia, uploadPendingMedia } from "./media";

/**
 * One synchronisation, start to finish.
 *
 * ## Push before pull, always
 *
 * What the technician captured is the thing that only exists on this device; what the server has
 * changed can be fetched again at any time. So the outbox is drained first, and only then does the
 * device ask what moved. Pulling first would also mean reconciling assignments against local work
 * that the server has not yet been told about, which is the situation most likely to look like a
 * conflict when it is simply a queue that has not run.
 *
 * ## Order inside the push
 *
 * Strictly by insertion sequence, and the batch **stops at the first command that does not
 * settle**. A submit that overtook its own `visit.start` would arrive naming a visit the server
 * has never issued; a draft that overtook a newer draft would be written backwards. Sequence is
 * the only ordering guarantee the protocol needs, because one assignment belongs to one
 * technician on one device.
 */
export interface SyncOutcome {
  readonly pushed: number;
  readonly settled: number;
  readonly conflicts: number;
  readonly pendingAfter: number;
  readonly pulled: boolean;
  readonly error: string | null;
  /** Photographs whose bytes reached the provider and were verified in this run (ADR-032). */
  readonly mediaUploaded: number;
  /** Photographs still on the device, acknowledged or not. */
  readonly mediaPending: number;
  /** Delivery photographs whose bytes reached the provider in this run (ADR-041). */
  readonly evidenceUploaded: number;
  /** Delivery commands formed in this run, once their photograph was stored. */
  readonly deliveriesQueued: number;
  /** Local delivery photographs released, which only an acknowledgement permits. */
  readonly evidenceReleased: number;
  /**
   * Visit-closing commands held back because this device still holds a photograph of that visit
   * (`core/outbox-policy.ts`). They keep their place in the queue and go out once it is delivered.
   */
  readonly withheldForMedia: number;
  /**
   * Photographs that cannot be delivered until the visit they belong to is started.
   *
   * A technician may photograph a parcel before starting its visit, and the photograph then has
   * no visit to belong to. It waits with its file — correctly — and until this count existed it
   * waited **without saying so** (ADR-032, `mediaHoldReason`).
   */
  readonly mediaHeldForVisit: number;
}

/**
 * How many times one synchronisation may advance the queue.
 *
 * Three, because three is the length of the longest legitimate chain: a visit acknowledged, then
 * its photograph declared, then the visit closed. A fourth pass would be a queue that is not
 * draining, and looping until it does is how a device spends a technician's battery on a server
 * that keeps saying no.
 */
const SYNC_PASSES = 3;

/** One sentence, in one place, for a ficha deliberately waiting on its own photograph. */
async function noteWithheld(db: SQLite.SQLiteDatabase, count: number): Promise<void> {
  await recordSyncError(db, "media", `${count} orden(es) en espera de la fotografía de su visita`);
}

/**
 * Whose work may this run move?
 *
 * The owner check lived only in `App.tsx`, between the session gate and the screens, and that was
 * one layer short. The automatic synchronisation is an **effect**, and an effect runs before the
 * render decides which screen to show — so a second technician signing in on a colleague's phone,
 * with connectivity returning, started a run that pushed the **first** technician's queued
 * commands under the **second** one's session. The server would have refused them, each one as a
 * row that is not the caller's (SECURITY §10b), and the refusals would have come back and marked
 * a day of somebody's field work failed. Nothing crossed a tenant boundary; the damage would have
 * been to the person whose work it was.
 *
 * So the engine asks too, from the database rather than from a screen's state, and refuses before
 * a single command is read. `null` refuses as well: a session still resolving is not a licence to
 * send somebody's interviews, and the run is retried a second later at no cost.
 */
function ownerRefusal(packOwnerUserId: string, sessionUserId: string | null): string | null {
  if (sessionUserId === null) {
    return "La sesión todavía no está resuelta. No se envió nada; se reintentará enseguida.";
  }
  if (sessionUserId === packOwnerUserId) return null;
  return (
    "Este teléfono guarda el trabajo de otro técnico. No se envió, descargó ni modificó nada: " +
    "debe iniciar sesión quien lo capturó y sincronizar, o cerrar sesión desde su cuenta."
  );
}

export async function synchronise(
  db: SQLite.SQLiteDatabase,
  /**
   * The signed-in technician. Required rather than optional, so that adding a caller is a
   * compile error instead of a silent hole — which is what the optional version would have been.
   */
  sessionUserId: string | null,
): Promise<SyncOutcome> {
  /*
   * The active project is the **v4** one, and `ensureWorkPack` is what makes that true on a
   * handset that was in the field when the application was updated: it converts the v3 pack it
   * is holding rather than asking it to find a signal (`pack-upgrade.ts`).
   */
  const pack = await ensureWorkPack(db);
  if (!pack) {
    return {
      pushed: 0,
      settled: 0,
      conflicts: 0,
      pendingAfter: 0,
      pulled: false,
      error: null,
      mediaUploaded: 0,
      mediaPending: 0,
      evidenceUploaded: 0,
      deliveriesQueued: 0,
      evidenceReleased: 0,
      withheldForMedia: 0,
      mediaHeldForVisit: 0,
    };
  }
  const refusal = ownerRefusal(pack.technician.userId, sessionUserId);
  if (refusal !== null) {
    return {
      pushed: 0,
      settled: 0,
      conflicts: 0,
      // What the device is holding is reported honestly; it is simply not this caller's to move.
      pendingAfter: await countPending(db),
      pulled: false,
      error: refusal,
      mediaUploaded: 0,
      mediaPending: await countPendingMedia(db),
      evidenceUploaded: 0,
      deliveriesQueued: 0,
      evidenceReleased: 0,
      withheldForMedia: 0,
      mediaHeldForVisit: 0,
    };
  }

  const scope = {
    tenantSlug: pack.project.tenantSlug,
    projectSlug: pack.project.projectSlug,
  };

  let pushed = 0;
  let settled = 0;
  let conflicts = 0;
  let error: string | null = null;

  let mediaUploaded = 0;
  let mediaPendingAfter = await countPendingMedia(db);
  let evidenceUploaded = 0;
  let deliveriesQueued = 0;
  let withheldForMedia = 0;
  let mediaHeldForVisit = 0;

  /*
   * ## Why the push is a loop
   *
   * Three things must happen in a fixed order and each one is what makes the next possible:
   * `visit.start` is acknowledged, so a photograph has a visit to belong to and can be declared;
   * the declaration is acknowledged, so the visit may be closed. A technician who captured a whole
   * parcel with no signal at all produces exactly that chain, and a single pass would deliver one
   * link of it per press of *Sincronizar*.
   *
   * So each pass advances the photographs, forms whatever commands that made possible, and pushes
   * what may go. It stops as soon as a pass has nothing to send — which is the common case on the
   * first pass — and is bounded, because a loop that drains a queue is one bug away from a loop
   * that never ends.
   */
  for (let pass = 0; pass < SYNC_PASSES; pass += 1) {
    /*
     * Photographs first, and *then* the outbox — not the other way round.
     *
     * A `media.declare` formed here joins the queue this same pass, so one window of signal moves a
     * photograph all the way rather than half of it. The upload itself never touches the outbox: it
     * is bytes to a provider, and only the declaration is a command.
     */
    const media = await uploadPendingMedia(db, scope, appVersion());
    if (media.error) await recordSyncError(db, "media", media.error);
    mediaUploaded += media.uploaded;
    mediaPendingAfter = media.pendingAfter;
    mediaHeldForVisit = media.heldForVisit;

    /*
     * Then the delivery half, in the same window and in the same order for the same reason: the
     * bytes go to the provider, the id comes back, and only then is a command formed. A delivery
     * whose photograph has not been stored has nothing to name, so it is not queued at all —
     * which is what keeps a `DELIVERED` with no `storedObjectId` from ever reaching the server.
     */
    const evidence = await uploadPendingEvidence(db, scope);
    if (evidence.errors > 0) {
      await recordSyncError(db, "evidence", `${evidence.errors} evidencia(s) sin subir`);
    }
    evidenceUploaded += evidence.uploaded;
    /*
     * The id and the outbox row are written together, inside the repository, in one transaction.
     * They used to be two calls with a window between them, and an application killed in that
     * window left a delivery with an id and no command — stuck, with no way out through the
     * product. `repaired` counts rows found in that state and put right with their own id.
     */
    const deliveries = await queueReadyDeliveries(db, Crypto.randomUUID, appVersion());
    if (deliveries.repaired > 0) {
      await recordSyncError(db, "evidence", `${deliveries.repaired} entrega(s) reencoladas`);
    }
    deliveriesQueued += deliveries.queued;

    /*
     * A visit must not be closed while this device is still holding a photograph of it.
     *
     * This is the ordering that made predio 102's photograph undeliverable on 19 November 2026:
     * the upload failed, the error was recorded, and the drain carried straight on to
     * `survey.submit`, which closed the visit. The next upload authorization was then issued after
     * the close, and the server refused it — rightly, because a finished visit must not grow new
     * evidence.
     *
     * So the closing command is held, by assignment, and nothing else is: the `media.declare` of
     * that very photograph goes out in this same push and is admitted, because the visit is still
     * open. Other parcels are unaffected.
     */
    const everything = await pendingCommands(db, SYNC_PUSH_LIMIT);
    const holding = await assignmentsHoldingMedia(db);
    const { send: queue, withheld } = withholdClosuresForUndeliveredMedia(everything, holding);
    withheldForMedia = withheld.length;
    if (queue.length === 0) break;

    // A command formed before its visit was acknowledged carries `visitId: null`; the server id is
    // known by now, so it is filled in here. The `commandId` is untouched, so patching cannot
    // create a duplicate.
    const resolved = await Promise.all(
      queue.map(async (row) => ({ row, command: await resolveVisit(db, row.command) })),
    );
    try {
      /*
       * The **v4** endpoint, which accepts all six commands: the five inherited ones are
       * rewritten to a v3 envelope server-side and run through v3's own engine, so a survey
       * command means exactly what it meant. `commandId` is never regenerated here — a retry
       * sends the same id and the server replays its own answer.
       */
      const response = await pushWorkCommands({
        ...scope,
        commands: resolved.map((entry) => entry.command),
      });
      pushed += resolved.length;
      const byId = new Map(response.results.map((result) => [result.commandId, result]));
      for (const entry of resolved) {
        const result = byId.get(entry.command.commandId);
        if (!result) continue;

        /*
         * A delivery settles through its own handler and **not** `applyResult`, which writes
         * visit and instance ids onto survey rows a delivery does not have. Both then share the
         * outbox disposition below, because what the queue does with an answer is one rule.
         */
        if (entry.row.entityKind === "delivery") {
          await settleDeliveryForCommand(db, entry.command.commandId, {
            outcome: result.outcome,
            attemptId: result.attemptId ?? null,
            conflictReason: result.conflictReason,
            message: result.message,
          });
        } else {
          await applyResult(db, entry.row, narrowToV3Result(result));
        }

        const disposition = dispositionFor(narrowToV3Result(result));
        if (disposition.kind === "done") {
          await settleCommand(db, entry.row.seq, "DONE", null);
          settled += 1;
          // The only thing that releases a local file. Not the PUT, not the finalize: the server
          // saying the row exists (ADR-032).
          if (entry.row.entityKind === "media") {
            await acknowledgeMedia(db, entry.row.entityLocalId);
            /*
             * An earlier order for this same photograph may be sitting at `FAILED` — predio 102's
             * is. It is not retried, correctly, but `summarisePendingWork` counts it, so the
             * sign-out guard and the project switch would block for ever on a photograph that has
             * since arrived. It is marked resolved, by this command, with the server's own
             * rejection text kept. Nothing else stops counting.
             */
            await supersedeResolvedCommands(db, {
              entityKind: "media",
              entityLocalId: entry.row.entityLocalId,
              byCommandId: entry.command.commandId,
            });
          }
        } else if (disposition.kind === "conflict") {
          await settleCommand(db, entry.row.seq, "CONFLICT", disposition.message);
          await recordSyncError(db, "conflict", disposition.message);
          conflicts += 1;
        } else {
          await settleCommand(db, entry.row.seq, "FAILED", disposition.message);
          await recordSyncError(db, "rejected", disposition.message);
        }
      }
      await setCursor(db, response.cursor);
    } catch (cause) {
      // Transport: the commands stay queued, untouched, and are tried again. Anything the server
      // answered with a status is recorded but also left queued, because a 5xx is not a decision.
      const detail =
        cause instanceof TransportError || cause instanceof ServerError
          ? cause.message
          : "error desconocido";
      const retry = dispositionForTransportFailure(detail);
      error = retry.kind === "retry" ? retry.message : detail;
      // Only what was actually sent. A withheld command was never attempted, and counting an
      // attempt against it would walk it up the backoff for somebody else's failure.
      for (const entry of queue) await recordAttempt(db, entry.seq, detail);
      await recordSyncError(db, "push", detail);
      if (withheldForMedia > 0) await noteWithheld(db, withheldForMedia);
      return {
        pushed: 0,
        settled,
        conflicts,
        pendingAfter: await countPending(db),
        pulled: false,
        error,
        mediaUploaded,
        mediaPending: mediaPendingAfter,
        evidenceUploaded,
        deliveriesQueued,
        evidenceReleased: 0,
        withheldForMedia,
        mediaHeldForVisit,
      };
    }
  }
  if (withheldForMedia > 0) await noteWithheld(db, withheldForMedia);

  let pulled = false;
  try {
    /*
     * Current-set reconciliation, both halves at once: the device says what it holds and the
     * server answers with what is still its own plus what is not. No cursor — v4's pull is not
     * a change feed, and a value the server never reads would be a value a later reader
     * believed in.
     */
    const known = await listInvitations(db);
    /*
     * Every instrument the device holds, not the first.
     *
     * `knownAssignmentIds` is how the device asks *«are these still mine?»*, and the server
     * answers the ones that are not in `revokedAssignmentIds`. Taken from `surveyWork` alone it
     * named a third of a three-sheet project, so assignments of the other two could neither be
     * confirmed nor withdrawn — they simply sat there, stale, with nothing on screen saying so.
     */
    const held = heldWorks(pack);
    const changes = await pullWork({
      ...scope,
      knownAssignmentIds: held.flatMap((work) => work.assignments.map((a) => a.id)),
      knownInvitationIds: known.map((invitation) => invitation.id),
    });

    const changed = changedWorks(changes);
    const reconciled = reconcileWorks(held, changed);

    /*
     * **Definitions before data.** This block used to write the pull's assignments first and
     * fetch the questionnaires afterwards, and the two mistakes compounded.
     *
     * The write was flat — one `applyAssignments` over every instrument's assignments with no
     * instrument named — and the local writer fills an unnamed campaign and version from
     * `field_pack` row 1. So an assignment belonging to the second campaign was stored as the
     * **first** one's, and the row survived a close and a reopen: a technician opened *Precio
     * comercial* and was handed another sheet entirely. An independent review reproduced it.
     *
     * And the fetch that would have made the row correct came after, over the network, so losing
     * signal in between left exactly that state behind — while the run still reported itself
     * synchronised, because `pulled` was set regardless of whether the download had succeeded.
     *
     * Both are gone. The definitions are resolved first; a pull that cannot resolve them changes
     * nothing locally and **fails**, so the screen says so instead of claiming to be up to date.
     * Then one coherent snapshot is written by `saveWorkPack`, which stamps each assignment with
     * its own campaign and version and does it inside a single SQLite transaction. No request is
     * awaited while that transaction is open, and no assignment is ever written without its
     * instrument: a missing definition is a reason to stop, never to substitute the first one.
     */
    if (reconciled.needsDefinitions) {
      const response = await downloadWorkPack(scope);
      if (response.kind !== "pack") {
        throw new Error(
          "La sincronización trajo trabajo de un cuestionario que este teléfono todavía no " +
            "tiene, y no se pudo descargar. No se modificó nada; se reintentará con señal.",
        );
      }
      await saveWorkPack(db, response.pack, "download");
      await setCursor(db, response.pack.cursor);
    } else {
      await saveWorkPack(
        db,
        {
          ...pack,
          surveyWork: reconciled.works[0] ?? null,
          surveyWorks: reconciled.works.length > 0 ? [...reconciled.works] : null,
          socializationWork: changes.socializationWork,
          validity: changes.validity,
          cursor: changes.cursor,
        },
        "download",
      );
      await setCursor(db, changes.cursor);
    }
    pulled = true;
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "error desconocido";
    error = error ?? detail;
    await recordSyncError(db, "pull", detail);
  }

  // Last, and only for files the server acknowledged in this run or an earlier one.
  await sweepUploadedMedia(db);
  const swept = await sweepAcknowledgedEvidence(db);

  return {
    pushed,
    settled,
    conflicts,
    pendingAfter: await countPending(db),
    pulled,
    error,
    mediaUploaded,
    mediaPending: await countPendingMedia(db),
    evidenceUploaded,
    deliveriesQueued,
    evidenceReleased: swept.released,
    withheldForMedia,
    mediaHeldForVisit,
  };
}

/**
 * A v4 result, as the v3 handlers expect to receive it.
 *
 * v4 widened `conflictReason` to a string so a delivery could name its own five reasons. The
 * survey, visit and media handlers were written against v3's closed list and have no branch for
 * anything else, so an unrecognised reason is narrowed to `null` rather than cast through — the
 * outcome, which is what both the disposition and the local state turn on, is unchanged.
 *
 * Nothing is lost: a delivery's reason is stored on its own row by `settleDeliveryForCommand`,
 * and the message a technician reads travels in `message`.
 */
function narrowToV3Result(result: V4CommandResult): CommandResult {
  const known = (CONFLICT_REASONS as ReadonlyArray<string>).includes(result.conflictReason ?? "");
  return {
    commandId: result.commandId,
    outcome: result.outcome,
    visitId: result.visitId,
    instanceId: result.instanceId,
    instanceStatus: result.instanceStatus,
    assignmentStatus: result.assignmentStatus,
    conflictReason: known ? (result.conflictReason as CommandResult["conflictReason"]) : null,
    message: result.message,
  };
}

async function resolveVisit(db: SQLite.SQLiteDatabase, command: SyncCommand): Promise<SyncCommand> {
  if (command.type !== "survey.upsert_draft" && command.type !== "survey.submit") return command;
  if (command.payload.visitId !== null) return command;
  const row = await db.getFirstAsync<{ server_id: string | null }>(
    `select v.server_id from local_visit v where v.assignment_id = ? and v.server_id is not null
      order by v.started_at desc limit 1`,
    command.payload.assignmentId,
  );
  return row?.server_id ? withResolvedVisitId(command, row.server_id) : command;
}

/**
 * What asking for a first pack can end in. Three shapes rather than one with optional fields, so a
 * caller that forgets a case does not compile.
 */
export type AcquireFirstPackResult =
  | { readonly ok: true; readonly pack: FieldPack }
  | { readonly ok: false; readonly reason: "no_field_project" }
  | { readonly ok: false; readonly reason: "multiple_field_projects"; readonly count: number }
  | { readonly ok: false; readonly reason: "error"; readonly message: string };

/**
 * The **first** pack, on a device that holds none.
 *
 * `refreshFieldPack` needs a scope, and every caller derived one from the pack already stored —
 * which a fresh installation does not have. So this asks the server the prior question, then hands
 * the answer to the ordinary download path. Two of the three answers are refusals the technician
 * can act on rather than a silent empty screen.
 *
 * Once a pack exists this is never called again: `acquireFieldPack` is reached only from the
 * `pack === null` branch, and refresh and sync behave exactly as they did.
 */
export async function acquireFirstFieldPack(
  db: SQLite.SQLiteDatabase,
): Promise<AcquireFirstPackResult> {
  let scope: Awaited<ReturnType<typeof resolveFieldScope>>;
  try {
    scope = await resolveFieldScope();
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "error desconocido";
    await recordSyncError(db, "pack", detail);
    return { ok: false, reason: "error", message: detail };
  }

  if (scope.kind === "no_field_project") return { ok: false, reason: "no_field_project" };
  if (scope.kind === "multiple_field_projects") {
    return { ok: false, reason: "multiple_field_projects", count: scope.count };
  }

  const result = await refreshFieldPack(db, {
    tenantSlug: scope.tenantSlug,
    projectSlug: scope.projectSlug,
  });
  return result.ok
    ? { ok: true, pack: result.pack }
    : { ok: false, reason: "error", message: result.message };
}

/**
 * Download the technician's work. Replaces the pack and reconciles assignments; never touches a
 * draft, a queued command or a locally submitted survey.
 */
export async function refreshFieldPack(
  db: SQLite.SQLiteDatabase,
  scope: { tenantSlug: string; projectSlug: string },
): Promise<{ ok: true; pack: FieldPack } | { ok: false; message: string }> {
  try {
    const response = await downloadFieldPack(scope);
    if (response.kind === "no_work") return { ok: false, message: response.message };
    await saveFieldPack(db, response.pack);
    await setCursor(db, response.pack.cursor);
    return { ok: true, pack: response.pack };
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "error desconocido";
    await recordSyncError(db, "pack", detail);
    return { ok: false, message: detail };
  }
}

/* ---------------------------------------------------------------------------------------------
 * Protocol v4: discovering roads, downloading one, and changing between them
 * ------------------------------------------------------------------------------------------ */

/**
 * Every project this technician has work in.
 *
 * Returned as a list even when it has one entry, so the caller decides by the same code path
 * for one and for five. What it must never do is **pick** when there are several: which study
 * somebody's morning belongs to is their decision, and v3's terminal `multiple_field_projects`
 * existed only because the application could not hold the answer.
 */
export async function discoverProjects(
  db: SQLite.SQLiteDatabase,
): Promise<
  | { readonly ok: true; readonly projects: ReadonlyArray<FieldProjectWithWork> }
  | { readonly ok: false; readonly message: string }
> {
  try {
    const scope = await resolveWorkScope();
    return { ok: true, projects: scope.projects };
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "error desconocido";
    await recordSyncError(db, "pack", detail);
    return { ok: false, message: detail };
  }
}

/**
 * Download one project's work and make it the active one.
 *
 * Used for the **first** pack on a fresh installation, where there is nothing to lose. Changing
 * from one project to another goes through `switchProject`, which refuses while anything is
 * unsynced and replaces the old snapshot atomically.
 */
export async function downloadProject(
  db: SQLite.SQLiteDatabase,
  scope: { tenantSlug: string; projectSlug: string },
): Promise<{ ok: true; pack: WorkPack } | { ok: false; message: string }> {
  try {
    const response = await downloadWorkPack(scope);
    if (response.kind === "no_work") return { ok: false, message: response.message };
    await saveWorkPack(db, response.pack, "download");
    await setCursor(db, response.pack.cursor);
    return { ok: true, pack: response.pack };
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "error desconocido";
    await recordSyncError(db, "pack", detail);
    return { ok: false, message: detail };
  }
}

export type SwitchProjectResult =
  | { readonly kind: "switched"; readonly pack: WorkPack }
  | { readonly kind: "blocked"; readonly blocking: ReadonlyArray<PendingKind> }
  | { readonly kind: "offline" }
  | { readonly kind: "failed"; readonly message: string };

/**
 * Change which road this phone is working on.
 *
 * The order is `PROJECT_SWITCH_STEPS` and every step of it matters:
 *
 * 1. **count what is pending** — by kind, so a refusal can say what;
 * 2. **decide**, which refuses while anything is unsynced and distinguishes that from no signal;
 * 3. **download** the new pack;
 * 4. **parse** it in full, before anything local is touched;
 * 5. **one transaction** that removes the old snapshot and writes the new one;
 * 6. commit.
 *
 * A failure at 3 or 4 leaves the device exactly as it was — still holding the project it was
 * working on, still able to work offline. A failure at 5 rolls back. The previous version
 * committed the deletion and *then* wrote the new pack, which left a phone with neither.
 */
export async function switchProject(
  db: SQLite.SQLiteDatabase,
  scope: { tenantSlug: string; projectSlug: string },
  options: { online: boolean },
): Promise<SwitchProjectResult> {
  const pending = await summarisePendingWork(db);
  const decision = decideProjectSwitch({ online: options.online, pending });
  if (decision.kind === "blocked") return { kind: "blocked", blocking: decision.blocking };
  if (decision.kind === "offline") return { kind: "offline" };

  let pack: WorkPack;
  try {
    const response = await downloadWorkPack(scope);
    if (response.kind === "no_work") return { kind: "failed", message: response.message };
    // Parsed in full before a single local row changes. A pack that does not satisfy its own
    // contract must not be the reason a technician loses the one they had.
    pack = workPackSchema.parse(response.pack);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "error desconocido";
    await recordSyncError(db, "pack", detail);
    return { kind: "failed", message: detail };
  }

  try {
    await replaceActiveProject(db, pack);
  } catch (cause) {
    // The transaction rolled back, so the previous project is still there and still readable.
    const detail = cause instanceof Error ? cause.message : "error desconocido";
    await recordSyncError(db, "pack", detail);
    return { kind: "failed", message: detail };
  }
  await setCursor(db, pack.cursor);
  return { kind: "switched", pack };
}
