import { z } from "zod";

import { InvalidInput } from "../core/errors";

/**
 * A parcel the cartography does not have yet, named by the technician who found it.
 *
 * ## The problem this exists for
 *
 * A technician arrives at a house on the corridor and the parcel is not in the delivered
 * cartography — an omission, a subdivision, an inheritance split, a delivery that arrived in stages
 * (ADR-045). They cannot invent a cadastral number, they cannot write `0` or `999`, and they cannot
 * wait: the household is in front of them, today.
 *
 * So they declare a **temporary parcel**: a placeholder with a readable folio, whatever they can
 * say about where it is, and nothing else. It is not a parcel. It never becomes one by itself.
 *
 * ## What it is not, by construction
 *
 * - **Not a parcel.** There is no `parcelCode` here and no path that writes one. Ten temporary
 *   parcels leave a project with exactly the official parcels it had; the acceptance test counts
 *   them, because *the number did not change* is the only form of that promise worth having.
 * - **Not a geometry.** No polygon is required and none is invented. A point is *where the
 *   technician stood*, optional, recorded as a suggestion — never a household's address, and never
 *   the thing that decides what this parcel is (ADR-050 §4: GPS suggests, a person decides).
 * - **Not a person.** The same closed vocabulary as a loose capture: a place and a community. No
 *   name, no identity document, no phone number, no household coordinate. A free-text field a name
 *   could be typed into would make this a parallel route around SECURITY.md §10.
 * - **Not a decision.** Whether it corresponds to an existing parcel, or has to arrive in the next
 *   cartographic delivery, or is a duplicate of another folio, is settled by somebody in
 *   Cartography and written as an append-only row. Nothing here resolves it automatically, and
 *   **nothing in this product creates parcel 171**.
 */

/* ------------------------------------------------------------------------------------------------
 * The folio
 * --------------------------------------------------------------------------------------------- */

/** Crockford's base-32, for the reason stated in `loose-capture.ts`: a folio is read out loud. */
const FOLIO_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * Six symbols, from the identifier's low 30 bits.
 *
 * The December order illustrates the shape with four (`TMP-7K4M`), and six is the same shape with
 * the collision taken seriously: a folio is **derived** from an identifier the device minted once
 * and never regenerates (ADR-028), so a collision is not something a technician can resolve in a
 * plaza with no signal. Twenty bits over a couple of hundred placeholders is a one-in-fifty chance
 * of two folios colliding; thirty bits is one in fifty thousand, and the unique index still
 * catches it rather than assuming it away.
 */
const FOLIO_SYMBOLS = 6;

export const TEMPORARY_FOLIO_PREFIX = "TMP-";

/**
 * The readable form of the identifier, derived rather than assigned.
 *
 * Derived for the same reason a loose capture's folio is: a number the server handed out would not
 * exist while the phone is in airplane mode, which is exactly when somebody has to write it on a
 * sheet and read it back to a coordinator. The low bits, not the high ones, because a UUID v7
 * begins with a timestamp and two placeholders declared minutes apart would otherwise differ by one
 * character.
 */
export function deriveTemporaryFolio(temporaryParcelId: string): string {
  const hex = temporaryParcelId.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) {
    throw new InvalidInput("a folio can only be derived from a uuid");
  }
  let value = BigInt(`0x${hex.slice(-8)}`);
  let symbols = "";
  for (let position = 0; position < FOLIO_SYMBOLS; position += 1) {
    symbols = FOLIO_ALPHABET[Number(value & 31n)] + symbols;
    value >>= 5n;
  }
  return `${TEMPORARY_FOLIO_PREFIX}${symbols}`;
}

/**
 * Whether a string is a folio this product derived.
 *
 * Used to tell a placeholder from a parcel, which is the distinction the whole entity rests on. A
 * parcel code in this programme is a number the delivered cartography assigned (`1`…`170`); a folio
 * carries a prefix no parcel code has, so the two can never be read as each other and **a folio is
 * never written into a parcel code**.
 */
export function isTemporaryFolio(candidate: string): boolean {
  const pattern = new RegExp(`^${TEMPORARY_FOLIO_PREFIX}[${FOLIO_ALPHABET}]{${FOLIO_SYMBOLS}}$`);
  return pattern.test(candidate.trim().toUpperCase());
}

/* ------------------------------------------------------------------------------------------------
 * What a placeholder carries
 * --------------------------------------------------------------------------------------------- */

/**
 * The closed vocabulary of what a technician can say about a parcel nobody has mapped.
 *
 * Every field optional, because the point is that they can declare it knowing almost nothing;
 * `.strict()`, because an unknown key is how a householder's name would arrive.
 */
export const temporaryParcelContextSchema = z
  .object({
    /** Where it is, in the technician's own words: "después del puente, mano derecha". */
    placeReference: z.string().trim().min(1).max(200).optional(),
    /** Which community it belongs to. A community, never a person. */
    communityLabel: z.string().trim().min(1).max(200).optional(),
    /** The road somebody believes it fronts. A label, never a reference to a road row. */
    suggestedRoadLabel: z.string().trim().min(1).max(200).optional(),
    /**
     * Which official parcel the technician believes it sits next to, in their own words.
     *
     * Free text and deliberately **not** a parcel identifier: "entre el 118 y el 119" is what a
     * person can honestly say from the roadside, and turning it into a foreign key would turn a
     * guess into a relation Cartography would then have to disprove.
     */
    neighbourReference: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type TemporaryParcelContext = z.infer<typeof temporaryParcelContextSchema>;

/* ------------------------------------------------------------------------------------------------
 * What Cartography may decide, and what the folio then reads as
 * --------------------------------------------------------------------------------------------- */

/**
 * Three decisions, and the two that are **absent** are the design.
 *
 * - `MATCHES_EXISTING_PARCEL` — it is the parcel the cartography already has; the folio points at
 *   it and the work captured against the folio can be read beside that parcel.
 * - `AWAITS_NEW_CARTOGRAPHY` — it is a real parcel this delivery does not contain, so it has to
 *   arrive in the next one (ADR-045). **This creates no parcel.** A parcel invented here would be
 *   a parcel with no geometry, no chainage, no area and no source, in the one table whose rows are
 *   supposed to come from a delivered dataset.
 * - `DISMISSED` — a duplicate of another folio, or a mistake. The placeholder stays, with the
 *   reason it was dismissed.
 *
 * There is no `CREATE_PARCEL` and no `MERGE`, because both would write into the cartography from
 * the field, and the cartography is a delivery with a fingerprint.
 */
export const TEMPORARY_PARCEL_DECISIONS = [
  "MATCHES_EXISTING_PARCEL",
  "AWAITS_NEW_CARTOGRAPHY",
  "DISMISSED",
] as const;
export type TemporaryParcelDecision = (typeof TEMPORARY_PARCEL_DECISIONS)[number];

/** Where a placeholder stands. `PENDING_CARTOGRAPHY` is a queue, not an error. */
export const TEMPORARY_PARCEL_STATES = [
  "PENDING_CARTOGRAPHY",
  "MATCHED",
  "AWAITING_DELIVERY",
  "DISMISSED",
] as const;
export type TemporaryParcelState = (typeof TEMPORARY_PARCEL_STATES)[number];

/**
 * The state is **derived from the last decision**, never stored.
 *
 * Decisions are append-only — a change of mind is a second row, as everywhere else in this product
 * — so a stored state column would be a second answer to a question the rows already answer, and
 * the two would eventually disagree. Reopening a dismissed placeholder is simply a newer row.
 */
export function readTemporaryParcelState(
  decisions: ReadonlyArray<{ readonly decision: TemporaryParcelDecision }>,
): TemporaryParcelState {
  const last = decisions.at(-1);
  if (!last) return "PENDING_CARTOGRAPHY";
  switch (last.decision) {
    case "MATCHES_EXISTING_PARCEL":
      return "MATCHED";
    case "AWAITS_NEW_CARTOGRAPHY":
      return "AWAITING_DELIVERY";
    case "DISMISSED":
      return "DISMISSED";
  }
}

/**
 * Whether a placeholder in this state may still receive an interview.
 *
 * *Awaiting the next delivery* is open: the parcel is not on a map yet and the folio is exactly
 * where an interview captured today belongs. *Matched* and *dismissed* are settled — somebody in
 * Cartography decided over the captures that existed when they decided, and attaching a new one
 * afterwards would silently widen a decision nobody revisited. The honest answer there is to say
 * so and let them place it on the parcel the match named.
 */
export function mayReceiveLooseCapture(state: TemporaryParcelState): boolean {
  return state === "PENDING_CARTOGRAPHY" || state === "AWAITING_DELIVERY";
}

export type TemporaryParcelDecisionRefusal =
  | "parcel_required_for_match"
  | "parcel_not_in_this_project"
  | "parcel_named_without_match"
  | "justification_too_short";

/**
 * What makes a decision recordable.
 *
 * The justification minimum is twelve characters, the same as a specialist review's (ADR-020): this
 * row is the recorded reason somebody said a household's parcel does or does not exist in the
 * study, and «ok» cannot stand as that reason.
 *
 * A match without a parcel, and a parcel without a match, are both refused rather than tidied up:
 * the first would be a decision that says nothing and the second a relation nobody declared.
 */
export function assertTemporaryParcelDecisionAllowed(input: {
  readonly decision: TemporaryParcelDecision;
  readonly parcel?: { readonly projectId: string } | undefined;
  readonly decisionProjectId: string;
  readonly justification: string;
}): { ok: true } | { ok: false; refusal: TemporaryParcelDecisionRefusal } {
  if (input.justification.trim().length < 12) {
    return { ok: false, refusal: "justification_too_short" };
  }
  if (input.decision === "MATCHES_EXISTING_PARCEL") {
    if (!input.parcel) return { ok: false, refusal: "parcel_required_for_match" };
    if (input.parcel.projectId !== input.decisionProjectId) {
      return { ok: false, refusal: "parcel_not_in_this_project" };
    }
    return { ok: true };
  }
  if (input.parcel) return { ok: false, refusal: "parcel_named_without_match" };
  return { ok: true };
}
