/**
 * When a photograph's **only copy** may be released, and what has to be true first.
 *
 * ## The defect this exists to make impossible
 *
 * Both acknowledgement paths wrote `server_media_id = localId`:
 *
 * ```ts
 * await setLooseMediaState(db, localId, { state: "UPLOADED", serverMediaId: localId, … });
 * ```
 *
 * That is two different identifiers in one column. `localId` is minted by the **device** at the
 * shutter and exists with no server in sight; `server_media_id` is the column
 * `mayDeleteLocalFile` reads to answer *does the study hold a record of this photograph?* Writing
 * the first into the second makes the answer «yes» unconditionally — the device confirming its own
 * upload — and the sweep then deletes the file.
 *
 * It was reachable, and not only in theory. `dispositionFor` settles `applied`, `duplicate` **and
 * `superseded`** as `done`, and the engine called the acknowledgement for any `done`. A
 * `superseded` receipt means *this intent is obsolete* and says nothing whatsoever about what the
 * server holds; on that answer the device was deleting the photograph.
 *
 * ## What a verifiable acknowledgement is
 *
 * The receipt on the wire carries a `commandId` and an outcome and no media identifier
 * (`v4CommandResultSchema`), so «did the server store *this* photograph?» cannot be read off the
 * receipt alone. It can be answered exactly, though, by asking what the **settled declaration**
 * said and comparing it with the row:
 *
 * 1. **the object, first.** The declaration must name the stored object this row actually
 *    uploaded. Checked before anything else, including before «already done»: a row that has not
 *    reached finalize has nothing to confirm, and a row whose object changed under it — a second
 *    upload after a failed attempt, which mints a **fresh** object by design — is being confirmed
 *    by a receipt for a file the study no longer points at;
 * 2. **the photograph**: the declaration's `localId` is this row's;
 * 3. **the holder**: the visit (parcel path) or the folio (loose path) the declaration named is
 *    this row's. A photograph acknowledged against another visit is not this visit's evidence;
 * 4. **the bytes**: when both the row and the declaration know the digest, they agree. Null on
 *    either side is *unknown*, which is not *mismatched*, and the other checks still apply — a
 *    row written before local migration 12 has no digest and must still be able to finish;
 * 5. **the answer**: `applied` or `duplicate`. Those two, and only those two, mean the server
 *    holds the row. `superseded`, `conflict` and `rejected` do not, and neither does a PUT that
 *    returned 200.
 *
 * Anything else **keeps the photograph and records the cause**. Nothing in this file deletes, and
 * a refusal is never silent: the reason is a closed vocabulary with a sentence for each, because
 * «la fotografía sigue en el teléfono» with no reason is how predio 102's photograph sat through
 * three synchronisations with nothing on screen saying why (ADR-032).
 */

/** Why a file was not released. One of these, never a free sentence. */
export const MEDIA_ACK_REFUSALS = [
  "object_unknown",
  "object_mismatch",
  "local_id_mismatch",
  "holder_mismatch",
  "digest_mismatch",
  "digest_unknown",
  "not_acknowledged",
] as const;
export type MediaAckRefusal = (typeof MEDIA_ACK_REFUSALS)[number];

/** The outcomes the protocol can answer a declaration with. v3 and v4 share them. */
export type DeclarationOutcome = "applied" | "duplicate" | "superseded" | "conflict" | "rejected";

/**
 * Only these two mean *the server holds this row*.
 *
 * `duplicate` is included deliberately and is not a weakening: it is the server replaying its own
 * receipt for the same `commandId`, which is the mechanism that makes a retry one photograph.
 */
const ACKNOWLEDGING: ReadonlyArray<DeclarationOutcome> = ["applied", "duplicate"];

/** What this device knows about the photograph, read from its row. */
export interface MediaAckRow {
  readonly localId: string;
  /** The visit (parcel path) or the capture (loose path). Null when there is none yet. */
  readonly holderId: string | null;
  /** What finalize handed back for the bytes this row uploaded. Null before that happens. */
  readonly storedObjectId: string | null;
  /** The digest the device computed from the bytes on disk, when it has one. */
  readonly sha256: string | null;
}

/** What the settled declaration said — read from the command, not from the receipt. */
export interface MediaDeclaration {
  readonly commandId: string;
  readonly localId: string;
  readonly holderId: string | null;
  readonly storedObjectId: string | null;
  readonly sha256?: string | null;
  readonly outcome: DeclarationOutcome;
}

export type MediaAckDecision =
  | {
      readonly kind: "acknowledged";
      /**
       * What to record as the acknowledgement.
       *
       * The **stored object's** id: an identifier the server minted for the bytes it verified at
       * finalize, and the one the declaration named. Never the device's `localId`, which is what
       * this module exists to stop.
       */
      readonly objectId: string;
      readonly commandId: string;
    }
  | { readonly kind: "kept"; readonly reason: MediaAckRefusal };

export interface MediaAckOptions {
  /**
   * Whether a row with **no** recorded digest may be released.
   *
   * `true` on the loose path, where `insertLooseMedia` computes the digest from the bytes at
   * capture and a null therefore means a row this application did not write. Left `false` on the
   * parcel path, where the column arrives with local migration 12: a photograph taken before the
   * upgrade legitimately has none, and refusing it for ever would hold a file on the phone and
   * keep `pendingMedia` above zero — which blocks the sign-out guard on a photograph that has in
   * fact arrived. Unknown is not mismatched, and the other four checks still apply to it.
   */
  readonly requireDigest?: boolean;
}

/** The whole rule, as a pure function. Order matters: see the note on step 1. */
export function decideMediaAck(
  row: MediaAckRow,
  declaration: MediaDeclaration,
  options: MediaAckOptions = {},
): MediaAckDecision {
  // 1. The object, before anything else.
  if (row.storedObjectId === null || declaration.storedObjectId === null) {
    return { kind: "kept", reason: "object_unknown" };
  }
  if (row.storedObjectId !== declaration.storedObjectId) {
    return { kind: "kept", reason: "object_mismatch" };
  }
  // 2. The photograph.
  if (row.localId !== declaration.localId) {
    return { kind: "kept", reason: "local_id_mismatch" };
  }
  // 3. The visit, or the folio.
  if (row.holderId === null || declaration.holderId === null) {
    return { kind: "kept", reason: "holder_mismatch" };
  }
  if (row.holderId !== declaration.holderId) {
    return { kind: "kept", reason: "holder_mismatch" };
  }
  /*
   * 4. The bytes.
   *
   * The declaration does not carry the digest — `loose.media.declare` deliberately stopped
   * sending it, because the store already verified the format and the size and computed its own
   * SHA-256 from the bytes read back, and `storedObjectId` *is* the identifier of that verified
   * object (ADR-031 §7a). So what is compared here is what the device recorded for the bytes it
   * uploaded against anything the declaration happens to assert, and — on the loose path — that a
   * digest was recorded at all. Unknown is not mismatched.
   */
  const declaredDigest = declaration.sha256 ?? null;
  if (row.sha256 !== null && declaredDigest !== null && row.sha256 !== declaredDigest) {
    return { kind: "kept", reason: "digest_mismatch" };
  }
  if (options.requireDigest === true && row.sha256 === null) {
    return { kind: "kept", reason: "digest_unknown" };
  }
  // 5. And only then, what the server answered.
  if (!ACKNOWLEDGING.includes(declaration.outcome)) {
    return { kind: "kept", reason: "not_acknowledged" };
  }
  return {
    kind: "acknowledged",
    objectId: declaration.storedObjectId,
    commandId: declaration.commandId,
  };
}

/**
 * The declaration a queued `media.declare` or `loose.media.declare` carries.
 *
 * Read from the command's own payload rather than from the row, which is the point: the comparison
 * is between *what was sent* and *what the device holds now*, and those two differing is exactly
 * the incompatible retry that must not release a file.
 */
export function declarationOf(
  command: { readonly commandId: string; readonly type: string; readonly payload?: unknown },
  outcome: DeclarationOutcome,
): MediaDeclaration | null {
  if (command.type !== "media.declare" && command.type !== "loose.media.declare") return null;
  const payload = (command.payload ?? {}) as {
    localId?: unknown;
    visitId?: unknown;
    captureId?: unknown;
    storedObjectId?: unknown;
    sha256?: unknown;
  };
  const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
  return {
    commandId: command.commandId,
    localId: text(payload.localId) ?? "",
    // One field or the other, never both: a parcel photograph names a visit, a loose one a folio.
    holderId: text(payload.visitId) ?? text(payload.captureId),
    storedObjectId: text(payload.storedObjectId),
    sha256: text(payload.sha256),
    outcome,
  };
}

/** The sentence key for a refusal, so the screen never prints the enum (ADR-025). */
export const MEDIA_ACK_REFUSAL_COPY: Readonly<
  Record<
    MediaAckRefusal,
    | "ackObjectUnknown"
    | "ackObjectMismatch"
    | "ackLocalIdMismatch"
    | "ackHolderMismatch"
    | "ackDigestMismatch"
    | "ackNotAcknowledged"
  >
> = {
  object_unknown: "ackObjectUnknown",
  object_mismatch: "ackObjectMismatch",
  local_id_mismatch: "ackLocalIdMismatch",
  holder_mismatch: "ackHolderMismatch",
  digest_mismatch: "ackDigestMismatch",
  digest_unknown: "ackDigestMismatch",
  not_acknowledged: "ackNotAcknowledged",
};
