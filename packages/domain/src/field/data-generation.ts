/**
 * Which generation of a project's operational rows a device is talking about (TD-166).
 *
 * ## The failure this closes
 *
 * A phone told apart one base from another by the identifiers the server minted: the tenant, the
 * project and the technician. Identifiers survive a reload. After operational rows are cleared and
 * re-created the same e-mail, the same project slug and the same parcel code exist again over
 * different rows, so a queue a device had been holding was replayed into a base that had never
 * heard of it — and `compareWorkScope` said *same*, because every value it compares was the same.
 *
 * The token the server now stamps is the one fact that does not survive a reload.
 *
 * ## What it is, and what it must never become
 *
 * Opaque, and compared **only** for equality. Not a timestamp, not a counter, not a version: a
 * reader cannot tell from two of them which base is newer, and that is deliberate. A value that
 * invited ordering would be read as a version of the study, and a device would start deciding
 * which of two bases is *right* — a decision nothing on a phone is in a position to take.
 *
 * ## Silence was unknown, and is now refused
 *
 * A build from before the token existed sends none at all, so the push schema makes it optional and
 * `isStaleDataGeneration` still reads absence as **unknown**: it answers the question it is named
 * for, and silence is not an answer to it.
 *
 * What changed is the **policy** built on top. While old and new builds were both legitimately in
 * use, refusing a batch because a device could not say would have stopped every installed
 * application from delivering a day's work, so unknown was let through. After a base is re-created
 * for a renewed operation that reasoning inverts: every build the operation hands out declares the
 * token, so a device that declares nothing is a build from **before** the reset, and its local
 * database is exactly the one that may still hold the work the reset removed. Letting it through is
 * no longer the cautious option; it is the one that writes rehearsal work into a real study.
 *
 * So `pushRefusalFor` refuses both — an old base by name, and silence as silence — and the two are
 * different reasons rather than one, because *your application is out of date* and *this queue
 * belongs to a base that is gone* send a technician to different places.
 *
 * Neither refusal deletes anything. Both take the path that was already there: nothing is written,
 * every command is answered `rejected`, and the device sets its undelivered queue aside, keeping
 * every answer and every photograph.
 */

/** Why a batch was refused before anything was written. A closed vocabulary, never a sentence. */
export const PUSH_REFUSALS = ["stale_data_generation", "data_generation_not_declared"] as const;
export type PushRefusal = (typeof PUSH_REFUSALS)[number];

/**
 * Whether a batch names a base this project no longer is.
 *
 * `true` only when the device **said** which base it meant and that base is not this one. An
 * absent declaration is unknown and is let through, for the reason above; an equal one is this
 * base and is let through because it is.
 */
export function isStaleDataGeneration(
  declared: string | undefined | null,
  current: string,
): boolean {
  if (declared === undefined || declared === null) return false;
  return declared !== current;
}

/**
 * The refusal a push earns before any of it is parsed, or `null` when it may proceed.
 *
 * Two refusals, in this order, because the more specific fact is the more useful one to report: a
 * device that said nothing cannot also be said to name an old base.
 *
 * - `data_generation_not_declared` — the device sent no token. It is a build from before the token
 *   existed, so what it holds locally was captured against a base this project no longer is, and
 *   the application has to be replaced before it may write.
 * - `stale_data_generation` — the device named a base, and it is not this one.
 *
 * Equality only. This function never compares two tokens for order, because neither it nor the
 * device is in a position to say which base is newer (see the note above).
 */
export function pushRefusalFor(
  declared: string | undefined | null,
  current: string,
): PushRefusal | null {
  if (declared === undefined || declared === null) return "data_generation_not_declared";
  if (declared !== current) return "stale_data_generation";
  return null;
}
