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
 * ## Silence is not agreement
 *
 * A build already in somebody's pocket sends no token at all, so the push schema makes it optional
 * and this function reads absence as **unknown**. Refusing a batch because a device could not say
 * would stop every installed application from delivering a day's work; concluding the base matches
 * because it said nothing would be answering the question with an assumption. Unknown is neither,
 * and it is the honest reading of silence.
 */

/** Why a batch was refused before anything was written. A closed vocabulary, never a sentence. */
export const PUSH_REFUSALS = ["stale_data_generation"] as const;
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
