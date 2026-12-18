import type * as SQLite from "expo-sqlite";
import { randomUUID } from "expo-crypto";

import { mediaHoldReason } from "@eia/domain/mobile";

import { mediaDeclareCommand } from "../core/commands";
import { decideMediaAck, type MediaAckDecision, type MediaDeclaration } from "../core/media-ack";
import { deletableFiles, uploadOneMedia, type LocalMediaRow } from "../core/media-upload";
import {
  acknowledgeLocalMedia,
  attachVisitToMedia,
  enqueue,
  forgetLocalMedia,
  insertLocalMedia,
  listAllMedia,
  settleAbandonedMediaLocations,
  pendingCommandExists,
  setMediaState,
  type LocalMediaRecord,
} from "../db/repo";
import { fieldConfig } from "../config";
import { readWorkScope } from "../db/work-scope-repo";
import { finalizeMediaUpload, putFileToProvider, requestMediaIntent } from "./api";

/**
 * The device's half of field media (ADR-032): capture it, get it off the phone, then — and only
 * then — let go of it.
 *
 * ## The order, and why it is this order
 *
 * 1. **Copy the file into the application's own directory, then write the row.** Before anything
 *    is attempted. A battery that dies between the shutter and the network leaves a file and a row
 *    the next launch picks up. Copying out of the picker's cache matters because that cache is the
 *    operating system's to clear.
 * 2. **Upload when there is a connection**: intent, PUT, finalize. Every failure keeps the file.
 * 3. **Queue `media.declare`** through the ordinary outbox, so it inherits the ordering, the
 *    backoff and the receipt machinery the other four commands already have.
 * 4. **Sweep** only files whose row the server acknowledged.
 *
 * ## What is not done, deliberately
 *
 * Nothing is re-encoded, resized or stripped. A photograph is evidence, and a device that silently
 * altered it would be producing something the technician did not take. EXIF handling belongs where
 * a file is *exported*, which is a surface this product does not have (SECURITY.md §7).
 */

export interface CaptureInput {
  readonly assignmentId: string;
  readonly visitServerId: string | null;
  /** Where the picker put it. Copied out of that directory before the row is written. */
  readonly sourceUri: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  /**
   * The digest of the bytes, from the same read as the size and the format
   * (`core/captured-image.ts`). Stored on the row since local migration 12, so an
   * acknowledgement can be checked against the file it claims to be about.
   */
  readonly sha256: string;
  readonly kind: "parcel" | "affectation" | "access" | "other" | "sketch";
  readonly note: string | null;
  /**
   * El croquis del apartado 3.4, cuando lo es.
   *
   * Los tres van juntos. Un croquis sin ficha ni apartado es un archivo colgado de una visita, y
   * el servidor lo rechaza con esas palabras (`assertSketchNamesItsSheet`).
   */
  readonly surveyInstanceId?: string | null;
  readonly section?: string | null;
  readonly source?: "camera" | "gallery" | "file";
  /**
   * Whether the caller is going to ask the platform where the device is.
   *
   * The location is **not** an input any more. It arrives afterwards through
   * `attachMediaLocation`, because the file has to be out of the camera's cache before anything
   * that can block is attempted — see the ordering note on `capture` in
   * `screens/assignment.tsx`.
   */
  readonly locationIntent: "will_ask" | "will_not_ask";
}

const MEDIA_DIRECTORY_NAME = "media";

/**
 * This run of the application, for the one question a synchronisation has to be able to answer:
 * *is somebody still waiting for this photograph's position?*
 *
 * Minted once at module load and never regenerated, so every capture in this process shares it and
 * every row left by a previous process is distinguishable from them. A device that is force-stopped
 * mid-request gets a new one on relaunch, which is exactly the signal that the old request is gone.
 *
 * It is not an identifier of anything outside the device and never leaves it.
 */
export const LOCATION_SESSION = randomUUID();

/** Record a photograph. Returns its `localId`, which is what the server will key on for ever. */
export async function captureMedia(
  db: SQLite.SQLiteDatabase,
  input: CaptureInput,
): Promise<string> {
  const localId = randomUUID();
  const fileUri = await keepFile(input.sourceUri, localId, input.mimeType);
  await insertLocalMedia(db, {
    localId,
    assignmentLocalId: input.assignmentId,
    visitServerId: input.visitServerId,
    fileUri,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    sha256: input.sha256,
    kind: input.kind,
    note: input.note,
    locationOutcome: input.locationIntent === "will_ask" ? "pending" : "not_attempted",
    locationSession: LOCATION_SESSION,
    surveyInstanceId: input.surveyInstanceId ?? null,
    section: input.section ?? null,
    source: input.source ?? null,
  });
  return localId;
}

/**
 * Move the file out of whichever cache the picker used, into a directory this application owns.
 *
 * The picker's cache is cleared by the operating system on its own schedule, which for a
 * photograph waiting a week for signal is a deleted file and a row pointing at nothing.
 */
/*
 * `application/pdf` entró el 17 de diciembre de 2026 por el croquis: el que ya existe en muchos
 * predios es el plano que levantó un topógrafo, y pedir que lo fotografíen sería pedir una copia
 * peor de algo que ya está bien. El servidor acepta los tres formatos y ninguno más (ADR-031 §7a).
 */
const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "application/pdf": ".pdf",
};

async function keepFile(sourceUri: string, localId: string, mimeType: string): Promise<string> {
  const FileSystem = await import("expo-file-system/legacy");
  const directory = `${FileSystem.documentDirectory ?? ""}${MEDIA_DIRECTORY_NAME}/`;
  const info = await FileSystem.getInfoAsync(directory);
  if (!info.exists) await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  /*
   * The extension follows the **detected** format, and an unknown type stops here.
   *
   * It used to be `mimeType === "image/png" ? ".png" : ".jpg"`, which named every non-PNG file
   * `.jpg` — the same collapse the caller's declared type suffered. The caller now reads the first
   * bytes (`core/image-format.ts`), so by the time a type reaches this function it is one of two;
   * refusing anything else keeps that true rather than assuming it.
   */
  const extension = EXTENSIONS[mimeType];
  if (extension === undefined) throw new Error("unsupported_image_format");
  const target = `${directory}${localId}${extension}`;
  await FileSystem.copyAsync({ from: sourceUri, to: target });
  return target;
}

export interface MediaSyncOutcome {
  readonly uploaded: number;
  readonly queued: number;
  readonly pendingAfter: number;
  /**
   * Photographs that cannot move until somebody starts the visit they belong to.
   *
   * Counted rather than skipped in silence: this is the state predio 100's photograph sat in for
   * three synchronisations on 26 November 2026 with nothing on any screen saying so
   * (`@eia/domain/mobile`'s `mediaHoldReason`).
   */
  readonly heldForVisit: number;
  readonly error: string | null;
}

/**
 * Advance every photograph that can move, then queue its declaration.
 *
 * Runs **before** the outbox is drained, so a declaration formed here goes out in the same
 * synchronisation rather than waiting for the next one. It stops at the first transport failure:
 * a phone that just lost signal should not spend the technician's battery failing forty times.
 */
export async function uploadPendingMedia(
  db: SQLite.SQLiteDatabase,
  scope: { tenantSlug: string; projectSlug: string },
  appVersion: string,
): Promise<MediaSyncOutcome> {
  /*
   * Settle the photographs **nobody is waiting for any more**, before reading the list.
   *
   * Scoped to other runs of the application. The first version of this settled every `pending`
   * row, which took the position out from under a capture whose request was still in flight: the
   * answer arrived a second later and updated nothing. A photograph still waiting in *this*
   * process is left alone and skipped by the loop below; its own bounded request settles it.
   */
  await settleAbandonedMediaLocations(db, LOCATION_SESSION);

  const rows = await listAllMedia(db);
  let uploaded = 0;
  let queued = 0;
  /* Leída una vez: la base que este dispositivo conoce (TD-166). */
  const baseHeld = (await readWorkScope(db))?.generation ?? null;
  let heldForVisit = 0;
  let error: string | null = null;

  for (const record of rows) {
    /*
     * One rule decides, and the screen reads the same one (ADR-032).
     *
     * `delivered` is nothing to do. `awaiting_location` is a capture happening *right now*,
     * elsewhere in the application, between its insert and its position: delivering it here would
     * declare the photograph without coordinates the device is about to write, and those would
     * then exist only on the phone — the next synchronisation, seconds later, picks it up, and the
     * sweep above has already written off any wait that is not coming back.
     *
     * `awaiting_visit` is the one a person has to resolve, so it is **counted** rather than
     * skipped in silence.
     */
    const reason = mediaHoldReason(record);
    if (reason === "delivered") continue;
    /*
     * The same condition `mediaHoldReason` just used, restated where it **narrows**. The
     * declaration's three optional location fields are typed without `pending` on purpose —
     * absent means unknown and `pending` is not a thing to tell a server — and a compiler cannot
     * see that through a function call. `media-hold.test.ts` asserts the two agree.
     */
    if (record.locationOutcome === "pending") continue;
    if (reason === "awaiting_visit") {
      heldForVisit += 1;
      continue;
    }
    const row = toRow(record);

    const step = await uploadOneMedia(row, {
      requestIntent: (input) =>
        requestMediaIntent({ ...scope, ...input, dataGeneration: baseHeld }),
      putFile: (input) => putFileToProvider(input),
      finalize: (input) => finalizeMediaUpload({ ...scope, ...input }),
    });

    if (step.kind === "hold") continue;
    if (step.kind === "retry") {
      await setMediaState(db, record.localId, {
        state: "PENDING_UPLOAD",
        lastError: step.detail,
        bumpAttempt: true,
      });
      error = step.detail;
      /*
       * **Keep going.** This used to `break`, on the reasoning that one failure is the whole
       * network being gone and the rest would fail the same way. That is true of a lost signal and
       * false of a single bad file — and in the second case the first photograph permanently
       * blocked every one behind it, including the ones that would have uploaded. Since a
       * visit-closing command is now held while *any* photograph of that visit is undelivered
       * (`core/outbox-policy.ts`), one unuploadable file would have held a ficha for ever.
       *
       * The cost is bounded: a device holds a day's photographs, not a backlog, and the sync
       * button is disabled while offline, so the no-signal case is rare rather than routine.
       */
      continue;
    }

    uploaded += 1;
    await setMediaState(db, record.localId, {
      state: "UPLOADING",
      storedObjectId: step.storedObjectId,
      lastError: null,
    });

    /*
     * One order per photograph in the queue at a time. This loop runs on every synchronisation,
     * so a declaration still waiting used to gain an identical twin each time — harmless to the
     * data, because `localId` is unique, and ruinous to a count a technician is asked to trust.
     *
     * A `FAILED` order does not block a new one: that is how a refusal the server has since
     * stopped giving gets a second chance.
     */
    if (await pendingCommandExists(db, "media", record.localId)) continue;

    // Through the ordinary outbox: the declaration inherits the ordering, the backoff and the
    // receipt replay the other commands already have, rather than getting its own retry loop.
    const command = mediaDeclareCommand(
      {
        appVersion,
        deviceRevision: 0,
        occurredAt: new Date(record.capturedAt),
        newId: randomUUID,
      },
      {
        assignmentId: record.assignmentId,
        visitId: record.visitId!,
        localId: record.localId,
        storedObjectId: step.storedObjectId,
        kind: record.kind as CaptureInput["kind"],
        note: record.note,
        /*
         * The provenance of the attempt, straight from the row.
         *
         * `pending` cannot reach here — the loop above skips those rows, and the compiler has
         * narrowed the type accordingly — so there is no case to map. The three travel as
         * **optional** fields, which is why an installed build that predates them keeps working
         * unchanged: a `.strict()` payload refuses unknown fields, not absent ones. They are
         * omitted rather than sent as `undefined` because `exactOptionalPropertyTypes` draws that
         * distinction, and so does the server: absent means unknown.
         */
        locationOutcome: record.locationOutcome,
        ...(record.locationMocked === null ? {} : { locationMocked: record.locationMocked }),
        ...(record.locationSource === null ? {} : { locationSource: record.locationSource }),
        /*
         * El croquis, los tres juntos o ninguno. Una fila escrita por una construcción anterior a
         * la migración local 16 los tiene en `null` y no manda nada, que es exactamente lo que el
         * servidor lee como *esto no es un croquis*.
         */
        ...(record.surveyInstanceId === null ? {} : { surveyInstanceId: record.surveyInstanceId }),
        ...(record.section === null ? {} : { section: record.section }),
        ...(record.source === null
          ? {}
          : { source: record.source as "camera" | "gallery" | "file" }),
        /*
         * `wireLocationSchema.capturedAt` is the moment the **position** was obtained, which is
         * not the moment the shutter fired. It used to be sent as `record.capturedAt` — the
         * photograph's own timestamp — which quietly asserted the fix was simultaneous with the
         * photograph. It is not: the device persists the file first and asks the platform
         * afterwards, so the two are seconds apart by design. `locatedAt` is the measured one.
         */
        location:
          record.latitude === null || record.longitude === null
            ? null
            : {
                latitude: record.latitude,
                longitude: record.longitude,
                accuracyM: record.accuracyM,
                capturedAt: record.locatedAt ?? record.capturedAt,
              },
      },
    );
    await enqueue(db, { command, entityKind: "media", entityLocalId: record.localId });
    queued += 1;
  }

  const pending = (await listAllMedia(db)).filter((row) => row.serverMediaId === null).length;
  return { uploaded, queued, pendingAfter: pending, heldForVisit, error };
}

/**
 * A declaration came back settled — and only then, and only if it matches, is the file releasable.
 *
 * ## What this used to do, and why it was the wrong answer
 *
 * ```ts
 * await setMediaState(db, localId, { state: "UPLOADED", serverMediaId: localId, … });
 * ```
 *
 * It answered *«already done»* **before comparing the object**: nothing about the stored object,
 * the visit or the bytes was looked at, and the value written into `server_media_id` was the
 * device's own `localId`. Since `dispositionFor` settles `superseded` as `done`, a receipt that
 * means *your intent is obsolete* released the only copy of a photograph. The old comment
 * defended it on the grounds that the wire carries no media id — which is true, and is an argument
 * for comparing what **was sent** against what the row holds, not for taking the device's word.
 *
 * The comparison is `core/media-ack.ts`: the object first, then the photograph, the visit, the
 * digest, and only then the outcome. A refusal keeps the file, records the cause on the row, and
 * leaves the photograph counted as undelivered — so the next synchronisation declares it again
 * rather than the device quietly forgetting it.
 */
export async function acknowledgeMedia(
  db: SQLite.SQLiteDatabase,
  declaration: MediaDeclaration,
): Promise<MediaAckDecision> {
  const row = (await listAllMedia(db)).find((item) => item.localId === declaration.localId);
  if (row === undefined) return { kind: "kept", reason: "local_id_mismatch" };

  const decision = decideMediaAck(
    {
      localId: row.localId,
      // The **visit** is the holder on this path. A photograph acknowledged against another
      // visit is not this visit's evidence, however plausible the receipt looks.
      holderId: row.visitId,
      storedObjectId: row.storedObjectId,
      sha256: row.sha256,
    },
    declaration,
    // Not required here: `sha256` arrives with local migration 12, so a photograph taken before
    // the upgrade has none and must still be able to finish (see `MediaAckOptions`).
  );
  if (decision.kind === "kept") {
    await setMediaState(db, row.localId, {
      lastError: `no se liberó el archivo: ${decision.reason}`,
    });
    return decision;
  }
  await acknowledgeLocalMedia(db, row.localId, {
    // The stored object's server-minted id, never the device's local id.
    objectId: decision.objectId,
    commandId: decision.commandId,
  });
  return decision;
}

/** A visit id arrived: photographs taken before it can now be declared. */
export async function attachVisit(
  db: SQLite.SQLiteDatabase,
  assignmentId: string,
  visitServerId: string,
): Promise<void> {
  await attachVisitToMedia(db, assignmentId, visitServerId);
}

/**
 * Remove local files the server has acknowledged.
 *
 * The one irreversible thing this feature does, so it is short, it asks the domain's predicate
 * rather than its own, and it deletes the row only after the file is gone.
 */
export async function sweepUploadedMedia(db: SQLite.SQLiteDatabase): Promise<number> {
  const rows = await listAllMedia(db);
  const releasable = deletableFiles(rows.map(toRow));
  if (releasable.length === 0) return 0;

  const FileSystem = await import("expo-file-system/legacy");
  let removed = 0;
  for (const row of releasable) {
    try {
      await FileSystem.deleteAsync(row.fileUri, { idempotent: true });
      await forgetLocalMedia(db, row.localId);
      removed += 1;
    } catch {
      // A file the platform would not delete stays, with its row. Retried next sweep; never
      // forgotten while it is still on disk.
    }
  }
  return removed;
}

function toRow(record: LocalMediaRecord): LocalMediaRow {
  return {
    localId: record.localId,
    assignmentId: record.assignmentId,
    visitId: record.visitId,
    fileUri: record.fileUri,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    state: record.state,
    storedObjectId: record.storedObjectId,
    serverMediaId: record.serverMediaId,
    attempts: record.attempts,
  };
}

/** The version string the commands carry, read once from the build's own configuration. */
export function appVersion(): string {
  return fieldConfig().appVersion;
}
