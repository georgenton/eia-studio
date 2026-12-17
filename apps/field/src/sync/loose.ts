import { mayDeleteLocalFile } from "@eia/domain/mobile";
import { randomUUID } from "expo-crypto";
import type * as SQLite from "expo-sqlite";

import { looseMediaDeclareCommand } from "../core/loose-commands";
import { DEFAULT_LOCALE } from "@eia/i18n";
import { regimeRefusalCopy } from "../core/loose-copy";
import {
  acknowledgeLooseMedia,
  listLooseMedia,
  listLooseMediaForScope,
  releaseLooseMediaFile,
  setLooseMediaState,
  setLooseState,
} from "../db/loose-repo";
import { enqueue, pendingCommandExists, recordSyncError } from "../db/repo";
import { readWorkScope } from "../db/work-scope-repo";
import { finalizeMediaUpload, putFileToProvider, requestMediaIntent } from "./api";

/**
 * The device's half of a photograph attached to a folio rather than to a parcel.
 *
 * ## The same four steps, and the same order, as ADR-032
 *
 * 1. the file is in this application's own directory and the row is written, offline, first;
 * 2. the bytes go to the provider — intent, PUT, finalize — and **every failure keeps the file**;
 * 3. `loose.media.declare` goes through the ordinary outbox, so it inherits the ordering, the
 *    backoff and the receipt replay the other commands have, rather than getting its own loop;
 * 4. the file is released **only** when the server acknowledges the row.
 *
 * Step 4 is the one worth restating, because it is the one that is easy to get wrong and
 * expensive to get wrong: the PUT returning 200 means the bytes reached a bucket, not that the
 * study holds a record of them. `mayDeleteLocalFile` is the predicate — the domain's, shared with
 * the parcel path — and it asks for `serverMediaId`, which only an acknowledgement writes.
 *
 * ## Why this is a second module rather than more of `sync/media.ts`
 *
 * Because `uploadPendingMedia` walks `local_media` and declares against a **visit**, and a loose
 * photograph has no visit to belong to and must never acquire one. Sharing the function would mean
 * a nullable visit threaded through `mediaHoldReason`, `assignmentsHoldingMedia` and the
 * visit-closing hold — three places that would then each have to remember a case that does not
 * apply. Two tables, two walks, and no query that can confuse them.
 */

export interface LooseMediaOutcome {
  readonly uploaded: number;
  readonly queued: number;
  /** Photographs the server has not acknowledged, however far along they are. */
  readonly pendingAfter: number;
  readonly error: string | null;
}

/**
 * Advance every loose photograph that can move, then declare it.
 *
 * Runs before the outbox is drained, like its parcel counterpart, so a declaration formed here
 * goes out in the same window of signal rather than waiting for the next one.
 *
 * A photograph with no digest is skipped rather than declared: `sha256` is how the server matches
 * this declaration to the object it verified at finalize (ADR-031), and a declaration without one
 * is a statement about a file nobody can find. That can only happen to a row written before the
 * bytes were read, which this application does not do — it is asserted here anyway, because the
 * alternative failure is silent.
 */
export async function uploadPendingLooseMedia(
  db: SQLite.SQLiteDatabase,
  scope: { tenantSlug: string; projectSlug: string },
  appVersion: string,
): Promise<LooseMediaOutcome> {
  /*
   * **This scope's** photographs, and not every photograph on the device.
   *
   * The audited defect: this function took a scope and then walked `local_loose_media` whole, so a
   * phone holding interviews from two projects asked for an upload authorization in the caller's
   * project for a photograph belonging to the other one. A key is minted per tenant and project
   * (ADR-031 §7a), so the server refuses it — rightly — and the technician reads that a
   * photograph they watched themselves take was rejected. The other scope's rows are not skipped:
   * they are advanced by that scope's own pass (`sync/engine.ts`).
   */
  /* La base que este dispositivo conoce (TD-166), declarada antes de que viajen los bytes. */
  const baseHeld = (await readWorkScope(db))?.generation ?? null;
  const rows = await listLooseMediaForScope(db, scope);
  let uploaded = 0;
  let queued = 0;
  let error: string | null = null;

  for (const row of rows) {
    if (row.serverMediaId !== null) continue;
    if (row.fileUri === null) {
      // No file and no acknowledgement: there is nothing this run can do and nothing it should
      // invent. Recorded so the sync centre can show it rather than it being a silent gap.
      await recordSyncError(db, "loose-media", `fotografía ${row.localId} sin archivo local`);
      continue;
    }
    let storedObjectId = row.storedObjectId;
    if (storedObjectId === null) {
      try {
        /*
         * A **fresh** intent every attempt, never a stored one.
         *
         * `core/media-upload.ts` records why for the parcel path and it holds here: reusing an
         * authorization whose PUT may have half-succeeded is how a photograph is lost, and the
         * cost of asking again is one request.
         */
        const intent = await requestMediaIntent({
          ...scope,
          dataGeneration: baseHeld,
          // The server chooses the key and the namespace; the client never proposes one
          // (ADR-031 §7a). `filename` carries no person: the local id and the honest extension.
          filename: `${row.localId}${row.mimeType === "image/png" ? ".png" : ".jpg"}`,
          mimeType: row.mimeType,
          sizeBytes: row.sizeBytes,
        });
        await putFileToProvider({
          url: intent.url,
          headers: intent.headers,
          fileUri: row.fileUri,
        });
        const finalized = await finalizeMediaUpload({
          ...scope,
          intentId: intent.intentId,
          objectKey: intent.objectKey,
        });
        storedObjectId = finalized.storedObjectId;
        uploaded += 1;
        await setLooseMediaState(db, row.localId, {
          state: "UPLOADING",
          storedObjectId,
          lastError: null,
        });
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : "error desconocido";
        await setLooseMediaState(db, row.localId, {
          state: "PENDING_UPLOAD",
          lastError: detail,
          bumpAttempt: true,
        });
        error = detail;
        /*
         * Keep going. One bad file must not block every photograph behind it — the mistake
         * `sync/media.ts` corrected on the parcel side, for the same reason: a `break` here turns
         * one unuploadable photograph into a folio that can never be delivered.
         */
        continue;
      }
    }

    /*
     * One order per photograph in the queue at a time, which is the guard `saveDraft` was missing
     * and this loop has always needed: it runs on every synchronisation, so a declaration still
     * waiting would gain an identical twin each time.
     */
    if (await pendingCommandExists(db, "loose-media", row.localId)) continue;

    /*
     * The photograph is named by the **identifier the store gave it**, never by a hash.
     *
     * By this point the bytes have been through intent → PUT → finalize, which is what verified
     * the format and the size and computed the SHA-256 server-side, and finalize handed back the
     * stored object's id. Matching by hash within a project and namespace would be a second,
     * weaker way of identifying a row that already has an identifier, and two photographs of
     * identical bytes would be ambiguous under it.
     *
     * A row with no `storedObjectId` is therefore skipped rather than declared: it means the
     * upload has not completed, and a declaration naming nothing is a statement about a file
     * nobody can find.
     */
    if (storedObjectId === null) continue;

    const command = looseMediaDeclareCommand(
      { appVersion, deviceRevision: 0, occurredAt: new Date(row.capturedAt), newId: randomUUID },
      {
        captureId: row.captureId,
        localId: row.localId,
        storedObjectId,
        kind: row.kind,
        capturedAt: row.capturedAt,
        note: row.note,
        location:
          row.latitude === null || row.longitude === null
            ? null
            : {
                latitude: row.latitude,
                longitude: row.longitude,
                accuracyM: row.accuracyM,
                // When the **position** was obtained, which is not when the shutter fired. The
                // parcel path learned that distinction the hard way; it is not relearned here.
                capturedAt: row.locatedAt ?? row.capturedAt,
              },
        locationOutcome: row.locationOutcome,
        // What the **platform** said, never a conclusion of ours. Every position an emulator
        // reports is mocked, and that is a fact the study should carry rather than one we hide.
        locationMocked: row.locationMocked,
        locationSource: row.locationSource,
      },
    );
    await enqueue(db, { command, entityKind: "loose-media", entityLocalId: row.localId });
    queued += 1;
  }

  // Counted over this scope, like everything else this pass did: a number that mixed two
  // projects' debts would be reported against whichever one happened to be synchronising.
  const pending = (await listLooseMediaForScope(db, scope)).filter(
    (row) => row.serverMediaId === null,
  ).length;
  return { uploaded, queued, pendingAfter: pending, error };
}

/**
 * Remove local files the server has acknowledged, and nothing else.
 *
 * The one irreversible thing this feature does. It asks the domain's predicate rather than its own
 * — the same `mayDeleteLocalFile` the parcel sweep asks — and it clears the row's pointer only
 * after the file is gone, so there is never a row pointing at nothing.
 */
export async function sweepUploadedLooseMedia(db: SQLite.SQLiteDatabase): Promise<number> {
  const rows = await listLooseMedia(db);
  const releasable = rows.filter(
    (row) =>
      row.fileUri !== null &&
      mayDeleteLocalFile({ state: row.state, serverMediaId: row.serverMediaId }),
  );
  if (releasable.length === 0) return 0;

  const FileSystem = await import("expo-file-system/legacy");
  let removed = 0;
  for (const row of releasable) {
    try {
      await FileSystem.deleteAsync(row.fileUri!, { idempotent: true });
      await releaseLooseMediaFile(db, row.localId);
      removed += 1;
    } catch {
      // A file the platform would not delete stays, with its row. Retried next sweep; never
      // forgotten while it is still on disk.
    }
  }
  return removed;
}

/**
 * What one settled loose command means for the row behind it.
 *
 * A loose capture settles through **this** and not `applyResult`, which writes visit and instance
 * ids onto survey rows a loose capture does not have. The outcome vocabulary is the protocol's
 * five, unchanged, and `superseded` means the same thing it means everywhere else: the intent is
 * obsolete, the work is accounted for, **stop retrying**.
 *
 * `loose.open` and `loose.upsert_draft` settle nothing about delivery: a draft the server accepted
 * is a draft, not a submission. That is the distinction `stateForOutcome` was corrected for, and
 * reading an accepted draft as a delivered capture here would reproduce the worst defect this
 * application has had — a technician shown *sincronizada* over answers the server never stored.
 */
export async function settleLooseCommand(
  db: SQLite.SQLiteDatabase,
  input: {
    readonly commandType: string;
    readonly captureId: string;
    readonly outcome: "applied" | "duplicate" | "superseded" | "conflict" | "rejected";
    readonly conflictReason: string | null;
    readonly message: string | null;
  },
): Promise<void> {
  /*
   * The regime refusals are reworded before they are stored (TD-189).
   *
   * Every other refusal is kept in the server's own words, which is deliberate: a message nobody
   * translated is at least the truth. These two are translated because they are the only refusals
   * whose remedy is *update the application* or *ask coordination* — neither of which a technician
   * could infer from `declared_regime_disagrees_with_project`.
   */
  const readable = regimeRefusalCopy(DEFAULT_LOCALE, input.message) ?? input.message;
  const message = readable === null ? null : readable.slice(0, 300);
  /*
   * A placement settles **the placement**, never the interview.
   *
   * `temporary.link` is a statement about where a folio belongs; the answers it was attached to are
   * unaffected by the server accepting or refusing it. Marking the capture `SYNC_ERROR` because a
   * destination was refused would tell a technician their interview failed to arrive — a different
   * and much worse sentence than *the placement was refused*, and the one the screens read to
   * decide whether the work is owed. The placement's own answer is settled by `settleLooseLink`.
   */
  if (input.commandType === "temporary.link") return;
  if (input.outcome === "conflict") {
    // Kept, every answer and every photograph, and marked for a person. Nothing here deletes.
    await setLooseState(db, input.captureId, "CONFLICT", {
      conflictReason: input.conflictReason,
      lastMessage: message,
    });
    return;
  }
  if (input.outcome === "rejected") {
    await setLooseState(db, input.captureId, "SYNC_ERROR", { lastMessage: message });
    return;
  }
  if (input.commandType !== "loose.submit") return;
  if (input.outcome === "superseded") {
    // Our intent was obsolete and the server made no statement about what it holds. Owed work,
    // still editable, visible — not delivered work inferred from an older revision's receipt.
    await setLooseState(db, input.captureId, "SYNC_ERROR", { lastMessage: message });
    return;
  }
  await setLooseState(db, input.captureId, "SYNCED", {
    syncedAt: new Date().toISOString(),
    lastMessage: message,
  });
}

/** The acknowledgement path, re-exported so the engine has one import for the loose half. */
export { acknowledgeLooseMedia };
