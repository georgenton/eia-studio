import { DEFAULT_LOCALE } from "@eia/i18n";

import { regimeRefusalCopy } from "../core/loose-copy";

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

import { visitStartCommand, withResolvedVisitId } from "../core/commands";
import { declarationOf } from "../core/media-ack";
import { withholdCommandsOutsideScope } from "../core/work-scope";
import { currentScopeToken, readWorkScope } from "../db/work-scope-repo";
import { needsVisitStartRepair, repairVisitOutcome } from "../core/visit-location";
import {
  dispositionFor,
  dispositionForTransportFailure,
  SYNC_PAUSE_REASONS,
  withholdClosuresForUndeliveredMedia,
  type PushFailure,
  type SyncPauseReason,
} from "../core/outbox-policy";
import {
  looseEntityScopes,
  looseScopesAwaitingSync,
  summariseLoosePending,
} from "../db/loose-repo";
import {
  applyResult,
  assignmentsHoldingMedia,
  countPending,
  enqueue,
  settleVisitLocation,
  visitsWithoutStartCommand,
  countPendingMedia,
  pendingCommands,
  readMeta,
  recordAttempt,
  recordSyncError,
  saveFieldPack,
  setCursor,
  settleCommand,
  supersedeResolvedCommands,
  writeMeta,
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
import {
  acknowledgeLooseMedia,
  settleLooseCommand,
  sweepUploadedLooseMedia,
  uploadPendingLooseMedia,
} from "./loose";
import { acknowledgeMedia, appVersion, sweepUploadedMedia, uploadPendingMedia } from "./media";
import { settleLooseLink, settleTemporaryParcel } from "../db/temporary-repo";

/** Loose photographs the server has not acknowledged a row for; the honest half of a count. */
async function countPendingLooseMedia(db: SQLite.SQLiteDatabase): Promise<number> {
  return (await summariseLoosePending(db)).media;
}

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
  /** Photographs of loose interviews whose bytes reached the provider in this run. */
  readonly looseMediaUploaded: number;
  /** Photographs of loose interviews the server has not acknowledged a row for. */
  readonly looseMediaPending: number;
  /**
   * Why automatic synchronisation has stopped, when it has.
   *
   * `null` is the ordinary case. A value here means a retry cannot help and a person must act —
   * sign in again, most often — and the screens read it rather than showing a count that will
   * never reach zero (`core/outbox-policy.ts`).
   */
  readonly pausedReason: SyncPauseReason | null;
  /**
   * The server refused this device's queue because it names a base that is gone (TD-166).
   *
   * Reported rather than counted: nothing was pushed and nothing was lost, and the screens say
   * **that** instead of showing a pending figure that this run did nothing about. The queue is set
   * aside by the reconciliation the following pull performs — kept, never deleted.
   */
  readonly staleGeneration: boolean;
}

/** Every field zero and nothing paused: the shape an early return has to produce. */
const NOTHING_HAPPENED = {
  pushed: 0,
  settled: 0,
  conflicts: 0,
  pulled: false,
  error: null,
  // Nothing was attempted, so nothing was refused for naming another base (TD-166).
  staleGeneration: false,
  mediaUploaded: 0,
  evidenceUploaded: 0,
  deliveriesQueued: 0,
  evidenceReleased: 0,
  withheldForMedia: 0,
  mediaHeldForVisit: 0,
  looseMediaUploaded: 0,
  pausedReason: null,
} as const;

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
    /*
     * ## No pack is not "nothing to do"
     *
     * This branch used to return an all-zero `SyncOutcome`: no push, and `pendingAfter: 0`. With
     * no pack that was *almost* true — every other local entity reads its tenant and project from
     * `work_pack`, so there was no request to make — but the zero was reported as a **count**, and
     * the chip that reads it said *Todo sincronizado* on a phone holding work. A count a
     * technician is asked to trust must not be a placeholder for "I could not look".
     *
     * A loose capture makes it plainly false as well. It belongs to no assignment, nothing may
     * delete it, and it carries its own scope on its own row (`looseScopesAwaitingSync`) — so it
     * is deliverable on a device whose pack was replaced by a project switch, or which never
     * downloaded one, and leaving it unsent because *the parcel half* has no pack would be losing
     * a day of interviews to an unrelated absence.
     */
    return synchroniseLooseOnly(db, sessionUserId);
  }
  const refusal = ownerRefusal(pack.technician.userId, sessionUserId);
  if (refusal !== null) {
    return {
      ...NOTHING_HAPPENED,
      // What the device is holding is reported honestly; it is simply not this caller's to move.
      pendingAfter: await countPending(db),
      error: refusal,
      mediaPending: await countPendingMedia(db),
      looseMediaPending: await countPendingLooseMedia(db),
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
  /*
   * Whether the server refused the batch whole because it names a base that is gone (TD-166). It
   * ends the push loop and is **not** a failure of this device's making: the pull that follows
   * learns the new generation and sets the queue aside intact.
   */
  let staleGeneration = false;

  let mediaUploaded = 0;
  let mediaPendingAfter = await countPendingMedia(db);
  let evidenceUploaded = 0;
  let deliveriesQueued = 0;
  let withheldForMedia = 0;
  let mediaHeldForVisit = 0;
  let looseMediaUploaded = 0;
  let looseMediaPendingAfter = await countPendingLooseMedia(db);
  let pausedReason: SyncPauseReason | null = null;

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
    /*
     * A visit whose `visit.start` was never queued.
     *
     * The ficha now opens before the platform has answered where the device is
     * (`core/visit-location.ts`), so there is a window — Android's permission dialog is unbounded
     * — in which the visit and its draft exist and the command does not. An application killed
     * there would leave a day of answers against a visit the server has never issued, and the
     * submit would be refused with nothing a technician could act on.
     *
     * The repair settles the position as **unavailable**, because nobody knows where the device
     * was and `0,0` is not an answer, and queues the command with its own fresh `commandId`. A
     * visit that already has any outbox row — even a failed one — is left alone: that is one
     * intent, and a second id for it would be a second visit.
     */
    const stranded = await visitsWithoutStartCommand(db);
    for (const visit of stranded) {
      if (
        !needsVisitStartRepair({ locationOutcome: visit.locationOutcome, hasStartCommand: false })
      )
        continue;
      const outcome = repairVisitOutcome();
      await settleVisitLocation(db, visit.id, {
        outcome,
        latitude: null,
        longitude: null,
        accuracyM: null,
        locatedAt: null,
        mocked: null,
      });
      await enqueue(db, {
        entityKind: "visit",
        entityLocalId: visit.id,
        command: visitStartCommand(
          {
            appVersion: appVersion(),
            deviceRevision: 0,
            occurredAt: new Date(),
            newId: () => Crypto.randomUUID(),
          },
          { assignmentId: visit.assignmentId, location: null, locationOutcome: outcome },
        ),
      });
    }
    if (stranded.length > 0) {
      await recordSyncError(db, "push", `${stranded.length} visita(s) reencoladas`);
    }

    const deliveries = await queueReadyDeliveries(db, Crypto.randomUUID, appVersion());
    if (deliveries.repaired > 0) {
      await recordSyncError(db, "evidence", `${deliveries.repaired} entrega(s) reencoladas`);
    }
    deliveriesQueued += deliveries.queued;

    /*
     * And the loose half, in the same window and the same order: bytes to the provider, the id
     * back, and only then a command. A folio's photograph has no visit, so nothing about it is
     * held by the visit-closing rule below — the thing it waits for is its own upload.
     */
    const looseMedia = await uploadPendingLooseMedia(db, scope, appVersion());
    if (looseMedia.error) await recordSyncError(db, "loose-media", looseMedia.error);
    looseMediaUploaded += looseMedia.uploaded;
    looseMediaPendingAfter = looseMedia.pendingAfter;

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
    /*
     * A loose command belongs to the project **its capture recorded**, which is not necessarily
     * the pack's. The device holds interviews from whichever projects the technician has worked
     * in, and this request goes to one endpoint, so another project's folio is removed from this
     * push and advanced by its own scope below — not dropped.
     */
    /*
     * **A queue minted against another base is refused, not replayed.**
     *
     * Every command carries the scope it was minted under (local migration 13), and a row whose
     * scope is not the one in force is left where it is: the work stays on the phone, in
     * `local_quarantined_work` as a readable copy, and nothing of it is sent to a database that
     * never had the assignment it names. The email, the project slug and the parcel code matching
     * is exactly the case this refuses — after an environment is zeroed and re-created they all
     * match, over different rows.
     *
     * The residual window is stated rather than hidden: a device that has not yet *learned* of a
     * new base — its first contact after a re-creation the pack's identifiers do not reveal — can
     * still carry one batch before the reconciliation runs. Closing that needs the push to carry
     * the generation and the server to refuse the batch; see `core/work-scope.ts`.
     */
    const scopeToken = await currentScopeToken(db);
    const scoped = withholdCommandsOutsideScope(everything, scopeToken);
    if (scoped.refused.length > 0) {
      await recordSyncError(
        db,
        "push",
        `${scoped.refused.length} orden(es) no se reenvían: pertenecen a otra base del servidor`,
      );
    }
    const looseOwner = await looseEntityScopes(db);
    const mine = scoped.send.filter((row) => {
      if (row.entityKind !== "loose" && row.entityKind !== "loose-media") return true;
      const owner = looseOwner.get(row.entityLocalId);
      return (
        owner !== undefined &&
        owner.tenantSlug === scope.tenantSlug &&
        owner.projectSlug === scope.projectSlug
      );
    });
    const holding = await assignmentsHoldingMedia(db);
    const { send: queue, withheld } = withholdClosuresForUndeliveredMedia(mine, holding);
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
      const held = await readWorkScope(db);
      const response = await pushWorkCommands({
        ...scope,
        commands: resolved.map((entry) => entry.command),
        /*
         * Which base this batch belongs to (TD-166). Omitted while unknown, which a server reads as
         * *this device cannot tell* rather than as agreement.
         */
        dataGeneration: held?.generation ?? null,
      });

      /*
       * **The server says this queue belongs to a base that is gone** — and said so before writing
       * anything (`processWorkSyncCommands`).
       *
       * This closes the residual window this module's own comment above describes: a device whose
       * first contact after a re-creation is a *push* used to deliver a day's work into the new
       * base and learn afterwards. Now the batch is refused at the end that knows.
       *
       * What happens to the work: it is **set aside, not deleted and not retried**. Retrying would
       * loop against a server that will keep saying no; settling each command as a failure would
       * bury the reason in nine rows of borrowed vocabulary. The pull that follows this push
       * carries the new generation, `reconcileWorkScope` sets the queue aside in
       * `local_quarantined_work`, and the technician reads one sentence rather than nine.
       */
      const refusal = wholeBatchRefusalOf(response);
      if (refusal !== null) {
        await recordSyncError(db, "push", REFUSAL_COPY[refusal]);
        staleGeneration = true;
        break;
      }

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
        } else if (entry.row.entityKind === "loose") {
          /*
           * A loose capture settles through its own handler, for the same reason a delivery does:
           * `applyResult` writes visit and instance ids onto survey rows, and a loose capture has
           * neither. Both then share the outbox disposition below, because what the queue does
           * with an answer is one rule.
           */
          await settleLooseCommand(db, {
            commandType: entry.row.commandType,
            captureId: entry.row.entityLocalId,
            outcome: result.outcome,
            conflictReason: result.conflictReason,
            message: result.message,
          });
        } else if (entry.row.entityKind === "temporary") {
          /*
           * A placeholder a technician declared (ADR-051). `duplicate` is the server replaying its
           * own receipt for the same intent, which is the retry working exactly as designed: the
           * placeholder is declared either way, and the folio in `message` is the one it holds.
           */
          await settleTemporaryParcel(db, entry.row.entityLocalId, {
            state:
              result.outcome === "applied" || result.outcome === "duplicate"
                ? "DECLARED"
                : "SYNC_ERROR",
            // A regime refusal is reworded; everything else keeps the server's own words (TD-189).
            message: regimeRefusalCopy(DEFAULT_LOCALE, result.message) ?? result.message,
          });
        } else if (entry.row.entityKind === "temporary-link") {
          await settleLooseLink(db, entry.command.commandId, {
            state:
              result.outcome === "applied" || result.outcome === "duplicate"
                ? "RECORDED"
                : "SYNC_ERROR",
            // The server's link identifier, which is what a withdrawal later names.
            serverLinkId: result.outcome === "applied" ? result.message : null,
            message: result.message,
          });
        } else if (entry.row.entityKind !== "loose-media") {
          await applyResult(db, entry.row, narrowToV3Result(result));
        }

        const disposition = dispositionFor(narrowToV3Result(result));
        if (disposition.kind === "done") {
          await settleCommand(db, entry.row.seq, "DONE", null);
          settled += 1;
          /*
           * The only thing that may release a local file — and only when the acknowledgement
           * **matches this photograph**.
           *
           * `dispositionFor` answers `done` for `applied`, `duplicate` and `superseded`, and the
           * acknowledgement used to be called on all three while writing the device's own
           * `localId` into `server_media_id`. A `superseded` receipt means *this intent is
           * obsolete* and says nothing about what the server holds; on that answer the only copy
           * of a photograph was being deleted.
           *
           * So the comparison is handed what was actually **sent** — the declaration read off
           * `entry.command` — and `core/media-ack.ts` compares the stored object first, then the
           * photograph, the visit or folio, the digest and only then the outcome. A refusal keeps
           * the file, keeps the cause, and leaves the photograph counted as undelivered, so the
           * next pass declares it again.
           */
          if (entry.row.entityKind === "loose-media" || entry.row.entityKind === "media") {
            const declaration = declarationOf(entry.command, result.outcome);
            const decision =
              declaration === null
                ? ({ kind: "kept", reason: "local_id_mismatch" } as const)
                : entry.row.entityKind === "loose-media"
                  ? await acknowledgeLooseMedia(db, declaration)
                  : await acknowledgeMedia(db, declaration);
            if (decision.kind === "kept") {
              // Not silent: «la fotografía sigue en el teléfono» with no reason is how predio
              // 102's sat through three synchronisations with nothing on screen saying why.
              await recordSyncError(
                db,
                "rejected",
                `no se liberó el archivo de la fotografía: ${decision.reason}`,
              );
            } else {
              /*
               * An earlier order for this same photograph may be sitting at `FAILED` — predio
               * 102's is. It is not retried, correctly, but `summarisePendingWork` counts it, so
               * the sign-out guard and the project switch would block for ever on a photograph
               * that has since arrived. It is marked resolved, by this command, with the server's
               * own rejection text kept. Nothing else stops counting — and nothing is superseded
               * on a refusal, because the photograph has **not** arrived.
               */
              await supersedeResolvedCommands(db, {
                entityKind: entry.row.entityKind,
                entityLocalId: entry.row.entityLocalId,
                byCommandId: entry.command.commandId,
              });
            }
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
      /*
       * ## The push did not come back with decisions — but *which* failure was it?
       *
       * Every outcome here used to be a retry, because `dispositionForTransportFailure` returned
       * one unconditionally and this `catch` routes a `TransportError` and a `ServerError` through
       * it alike. So a **401** — an expired or revoked session — was handled as a lost signal: the
       * commands stayed `PENDING`, the automatic trigger fired again the moment anything changed,
       * and the device retried a request that could never succeed for as long as somebody held it.
       *
       * The four causes are now told apart (`core/outbox-policy.ts`) because they ask different
       * things of the technician: sign in again, wait for a fresh upload link, find a signal, or
       * nothing at all. In every one of them the commands **stay queued**, untouched, with their
       * drafts and their photographs — the classification decides whether to keep *trying*, never
       * whether to keep the work.
       */
      const failure = pushFailureOf(cause);
      const detail = failure.detail;
      const disposition = dispositionForTransportFailure(failure);
      error = disposition.message;
      if (disposition.kind === "paused") {
        pausedReason = disposition.reason;
        // Written down, so the automatic trigger stops rather than the technician watching a
        // count that cannot move. A manual press clears it and tries anyway.
        await pauseAutomaticSync(db, disposition.reason);
      }
      // Only what was actually sent. A withheld command was never attempted, and counting an
      // attempt against it would walk it up the backoff for somebody else's failure.
      for (const entry of queue) await recordAttempt(db, entry.seq, detail);
      await recordSyncError(db, "push", detail);
      if (withheldForMedia > 0) await noteWithheld(db, withheldForMedia);
      return {
        ...NOTHING_HAPPENED,
        settled,
        conflicts,
        pendingAfter: await countPending(db),
        error,
        mediaUploaded,
        mediaPending: mediaPendingAfter,
        evidenceUploaded,
        deliveriesQueued,
        withheldForMedia,
        mediaHeldForVisit,
        looseMediaUploaded,
        looseMediaPending: looseMediaPendingAfter,
        pausedReason,
      };
    }
  }
  if (withheldForMedia > 0) await noteWithheld(db, withheldForMedia);

  /*
   * The loose work of **other** projects, now that this pack's queue has run.
   *
   * Without this, a folio captured in another project on the same phone was only deliverable by
   * signing out of this pack — the device would report *Todo sincronizado* while holding it. Each
   * one is its own owner check, its own media pass and its own push, so one scope's failure does
   * not touch another's (`pushLooseScope`).
   */
  for (const other of await looseScopesAwaitingSync(db)) {
    if (other.tenantSlug === scope.tenantSlug && other.projectSlug === scope.projectSlug) continue;
    if (ownerRefusal(other.technicianUserId, sessionUserId) !== null) continue;
    const result = await pushLooseScope(db, other, pausedReason !== null);
    pushed += result.pushed;
    settled += result.settled;
    conflicts += result.conflicts;
    looseMediaUploaded += result.looseMediaUploaded;
    pausedReason ??= result.pausedReason;
    error ??= result.error;
  }
  looseMediaPendingAfter = await countPendingLooseMedia(db);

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
          /*
           * The regime the pull just refreshed, falling back to the one the pack already carried
           * (TD-189). A server that did not answer leaves what this phone was last told, which
           * `rememberCaptureRegime` then declines to overwrite — a device that has been told must
           * not forget because it later spoke to an older server.
           */
          captureRegime: changes.captureRegime ?? pack.captureRegime,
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
  await sweepUploadedLooseMedia(db);
  const swept = await sweepAcknowledgedEvidence(db);

  /*
   * A run that reached the server clears the pause: whatever had stopped the automatic attempts
   * is no longer stopping them. Cleared here rather than at the first successful request because
   * *this* is the point at which the whole exchange is known to have worked.
   */
  if (pausedReason === null) await resumeAutomaticSync(db);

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
    looseMediaUploaded,
    looseMediaPending: await countPendingLooseMedia(db),
    pausedReason,
    staleGeneration,
  };
}

/**
 * What a thrown push actually was, in the two shapes the policy classifies.
 *
 * `ServerError` carries the status, which is the whole point: it is what distinguishes a session
 * that has been withdrawn from a service that is briefly unwell. Anything that is neither a
 * transport nor a server error is treated as no response — the conservative reading, because a
 * device that does not know what happened must keep its work and ask again.
 */
/**
 * Whether a push was refused whole because this device's queue names another base (TD-166).
 *
 * Read from the results rather than from a status code, because the refusal travels inside the
 * ordinary response: every command is answered `rejected` with one closed reason, which is the
 * shape the five outcomes already have and needs no sixth.
 *
 * `every` rather than `some`, deliberately: one rejected command is an ordinary rejection of that
 * command, and reading it as a refused batch would stop a whole sync over a single malformed
 * intent. The reason is read from the first result and then required of all of them, so a mixed
 * response is not a batch refusal either.
 */
function wholeBatchRefusalOf(response: {
  results: ReadonlyArray<{ outcome: string; message: string | null }>;
}): "stale_data_generation" | "data_generation_not_declared" | null {
  if (response.results.length === 0) return null;
  const first = response.results[0]!.message;
  if (first !== "stale_data_generation" && first !== "data_generation_not_declared") return null;
  const whole = response.results.every(
    (result) => result.outcome === "rejected" && result.message === first,
  );
  return whole ? first : null;
}

/**
 * What the technician is told, per refusal.
 *
 * Two sentences rather than one, because they send a person to different places: an old base is
 * coordination's to explain, an application that cannot say which base it means is a download.
 * Neither sentence says anything was lost, because nothing was.
 */
const REFUSAL_COPY = {
  stale_data_generation:
    "el servidor dice que estas órdenes pertenecen a otra base de datos; se apartan sin borrarse",
  data_generation_not_declared:
    "esta versión de la aplicación es anterior al operativo actual y el servidor no acepta lo que envía; nada se borra, instala la versión nueva y vuelve a sincronizar",
} as const;

function pushFailureOf(cause: unknown): PushFailure {
  if (cause instanceof ServerError) {
    return { kind: "status", status: cause.status, detail: cause.message };
  }
  if (cause instanceof TransportError) return { kind: "no_response", detail: cause.message };
  return { kind: "no_response", detail: "error desconocido" };
}

/**
 * Synchronise a device that holds **loose work and no pack**.
 *
 * The scope comes from the captures themselves rather than from `work_pack`, which is what makes
 * this possible at all: a loose interview records the tenant, the project and the technician it was
 * opened under, so it stays deliverable after a project switch replaced the pack and on a device
 * that never downloaded one.
 *
 * There is no pull, and that is correct rather than a shortcut: a pull reconciles assignments and
 * invitations, and this device holds neither. The owner check is the same check — read from the
 * capture's own `technician_user_id` — so a second technician signing in on a colleague's phone
 * still cannot push the first one's interviews.
 */
async function synchroniseLooseOnly(
  db: SQLite.SQLiteDatabase,
  sessionUserId: string | null,
): Promise<SyncOutcome> {
  const scopes = await looseScopesAwaitingSync(db);
  const held = {
    ...NOTHING_HAPPENED,
    // Honest even when nothing can be sent. The zero this replaced is what told a technician
    // *Todo sincronizado* about a phone that was holding a day of interviews.
    pendingAfter: await countPending(db),
    mediaPending: await countPendingMedia(db),
    looseMediaPending: await countPendingLooseMedia(db),
  };
  if (scopes.length === 0) return held;

  /*
   * **Every** scope, each on its own, and the audited defect was that this read `scopes[0]`.
   *
   * A technician's phone holds interviews from whichever projects they have worked in — that is
   * the whole point of an interview that needs no assignment — and `looseScopesAwaitingSync`
   * returns one row per tenant, project and technician precisely because there can be several.
   * Taking the first one meant the second project's interviews were never pushed at all: not
   * refused, not reported, just never attempted, while the screen said the queue had run. Worse,
   * the push below filtered the outbox by **kind** and not by scope, so the other project's
   * commands were sent to the first project's endpoint, where they can only be rejected.
   *
   * So the loop is per scope: its own owner check, its own media pass, its own push, its own
   * failure. A photograph that cannot be uploaded in one project does not stop another folio, and
   * a transport failure in one scope does not abandon the rest — the first one's reason is
   * reported, because one sentence is what the screen has room for, and the others are recorded.
   */
  const outcome = {
    pushed: 0,
    settled: 0,
    conflicts: 0,
    looseMediaUploaded: 0,
    pausedReason: null as SyncPauseReason | null,
    error: null as string | null,
  };

  for (const scope of scopes) {
    const refusal = ownerRefusal(scope.technicianUserId, sessionUserId);
    if (refusal !== null) {
      // Another technician's interviews on this phone. Theirs stay, this one's continue.
      outcome.error ??= refusal;
      continue;
    }
    const result = await pushLooseScope(db, scope, outcome.pausedReason !== null);
    outcome.pushed += result.pushed;
    outcome.settled += result.settled;
    outcome.conflicts += result.conflicts;
    outcome.looseMediaUploaded += result.looseMediaUploaded;
    outcome.pausedReason ??= result.pausedReason;
    outcome.error ??= result.error;
  }

  await sweepUploadedLooseMedia(db);
  if (outcome.pausedReason === null && (outcome.pushed > 0 || outcome.looseMediaUploaded > 0)) {
    await resumeAutomaticSync(db);
  }

  return {
    ...NOTHING_HAPPENED,
    pushed: outcome.pushed,
    settled: outcome.settled,
    conflicts: outcome.conflicts,
    pendingAfter: await countPending(db),
    error: outcome.error,
    mediaPending: await countPendingMedia(db),
    looseMediaUploaded: outcome.looseMediaUploaded,
    looseMediaPending: await countPendingLooseMedia(db),
    pausedReason: outcome.pausedReason,
  };
}

interface LooseScopeOutcome {
  readonly pushed: number;
  readonly settled: number;
  readonly conflicts: number;
  readonly looseMediaUploaded: number;
  readonly pausedReason: SyncPauseReason | null;
  readonly error: string | null;
}

/**
 * One scope's loose work: its photographs, then its commands. Used for every scope, with a pack
 * or without one, so there is a single description of what «synchronise a folio» means.
 *
 * `alreadyPaused` stops a second scope from being attempted after the session was found invalid:
 * a 401 is about the device's credential and not about one project, so retrying it per scope would
 * turn one pause into one failed request per project.
 */
async function pushLooseScope(
  db: SQLite.SQLiteDatabase,
  scope: { readonly tenantSlug: string; readonly projectSlug: string },
  alreadyPaused: boolean,
): Promise<LooseScopeOutcome> {
  const nothing: LooseScopeOutcome = {
    pushed: 0,
    settled: 0,
    conflicts: 0,
    looseMediaUploaded: 0,
    pausedReason: null,
    error: null,
  };
  if (alreadyPaused) return nothing;

  let pushed = 0;
  let settled = 0;
  let conflicts = 0;
  let pausedReason: SyncPauseReason | null = null;
  let error: string | null = null;

  const media = await uploadPendingLooseMedia(db, scope, appVersion());
  if (media.error) await recordSyncError(db, "loose-media", media.error);

  /*
   * This scope's loose commands, by **holder**: the outbox carries one queue for every kind, and
   * a loose command's project is the one its capture recorded. Filtering by kind alone — what
   * this used to do — put one project's commands in another project's request.
   */
  const scopeOf = await looseEntityScopes(db);
  const queue = (await pendingCommands(db, SYNC_PUSH_LIMIT)).filter((row) => {
    if (row.entityKind !== "loose" && row.entityKind !== "loose-media") return false;
    const owner = scopeOf.get(row.entityLocalId);
    return (
      owner !== undefined &&
      owner.tenantSlug === scope.tenantSlug &&
      owner.projectSlug === scope.projectSlug
    );
  });

  if (queue.length > 0) {
    try {
      const held = await readWorkScope(db);
      const response = await pushWorkCommands({
        tenantSlug: scope.tenantSlug,
        projectSlug: scope.projectSlug,
        commands: queue.map((row) => row.command),
        /*
         * The base this device knows, when it knows one (TD-166). A loose interview belongs to no
         * assignment and can outlive the pack, so this is frequently `null` here — and `null` is
         * omitted rather than sent, because a server reads absence as *this device cannot tell*.
         */
        dataGeneration: held?.generation ?? null,
      });

      /*
       * Refused whole: these interviews belong to a base that is gone, or this build cannot say
       * which base it means at all — and either way **nothing was written**.
       *
       * They are not settled as failures and not retried. A loose capture is somebody's day of
       * interviews, it belongs to no assignment, and nothing in this application deletes one — the
       * reconciliation that follows the next pack sets the queue aside in `local_quarantined_work`,
       * where it stays until a person reads it.
       */
      const refusal = wholeBatchRefusalOf(response);
      if (refusal !== null) {
        await recordSyncError(db, "push", REFUSAL_COPY[refusal]);
        return { ...nothing, error: refusal };
      }

      pushed = queue.length;
      const byId = new Map(response.results.map((result) => [result.commandId, result]));
      for (const row of queue) {
        const result = byId.get(row.commandId);
        if (!result) continue;
        if (row.entityKind === "loose") {
          await settleLooseCommand(db, {
            commandType: row.commandType,
            captureId: row.entityLocalId,
            outcome: result.outcome,
            conflictReason: result.conflictReason,
            message: result.message,
          });
        }
        const disposition = dispositionFor(narrowToV3Result(result));
        if (disposition.kind === "done") {
          await settleCommand(db, row.seq, "DONE", null);
          settled += 1;
          if (row.entityKind === "loose-media") {
            // The verified acknowledgement, as in the main path: the object first, and a refusal
            // keeps the photograph (`core/media-ack.ts`).
            const declaration = declarationOf(row.command, result.outcome);
            const decision =
              declaration === null
                ? ({ kind: "kept", reason: "local_id_mismatch" } as const)
                : await acknowledgeLooseMedia(db, declaration);
            if (decision.kind === "kept") {
              await recordSyncError(
                db,
                "rejected",
                `no se liberó el archivo de la fotografía: ${decision.reason}`,
              );
            } else {
              await supersedeResolvedCommands(db, {
                entityKind: "loose-media",
                entityLocalId: row.entityLocalId,
                byCommandId: row.commandId,
              });
            }
          }
        } else if (disposition.kind === "conflict") {
          await settleCommand(db, row.seq, "CONFLICT", disposition.message);
          await recordSyncError(db, "conflict", disposition.message);
          conflicts += 1;
        } else {
          await settleCommand(db, row.seq, "FAILED", disposition.message);
          await recordSyncError(db, "rejected", disposition.message);
        }
      }
      await setCursor(db, response.cursor);
    } catch (cause) {
      const failure = pushFailureOf(cause);
      const disposition = dispositionForTransportFailure(failure);
      error = disposition.message;
      if (disposition.kind === "paused") {
        pausedReason = disposition.reason;
        await pauseAutomaticSync(db, disposition.reason);
      }
      for (const row of queue) await recordAttempt(db, row.seq, failure.detail);
      await recordSyncError(db, "push", failure.detail);
    }
  }

  return {
    pushed,
    settled,
    conflicts,
    looseMediaUploaded: media.uploaded,
    pausedReason,
    error,
  };
}

/* ---------------------------------------------------------------------------------------------
 * Pausing the automatic trigger
 * ------------------------------------------------------------------------------------------ */

const PAUSE_KEY = "sync_paused_reason";

/**
 * Stop the automatic attempts, in the local database rather than in memory.
 *
 * It has to survive a relaunch: a session revoked while the technician was in a valley is still
 * revoked when they reopen the application, and a flag held in React state would restart the loop
 * the moment they did. `mobile_meta` is where the device's own facts live.
 */
async function pauseAutomaticSync(
  db: SQLite.SQLiteDatabase,
  reason: SyncPauseReason,
): Promise<void> {
  await writeMeta(db, PAUSE_KEY, reason);
}

async function resumeAutomaticSync(db: SQLite.SQLiteDatabase): Promise<void> {
  await writeMeta(db, PAUSE_KEY, "");
}

/** Why automatic synchronisation is stopped, or `null` when it is not. */
export async function readSyncPause(db: SQLite.SQLiteDatabase): Promise<SyncPauseReason | null> {
  const stored = await readMeta(db, PAUSE_KEY);
  if (stored === null || stored === "") return null;
  return (SYNC_PAUSE_REASONS as ReadonlyArray<string>).includes(stored)
    ? (stored as SyncPauseReason)
    : null;
}

/**
 * Let the automatic attempts start again, at the technician's say-so.
 *
 * Offered beside the sentence that explains the pause. It clears the flag and nothing else: no
 * draft, no photograph and no queued command is touched, which is the promise the pause makes.
 */
export async function clearSyncPause(db: SQLite.SQLiteDatabase): Promise<void> {
  await resumeAutomaticSync(db);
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
