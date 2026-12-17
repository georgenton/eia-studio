/**
 * Taking an instrument out of a study's operation, without taking it out of the record.
 *
 * ## The question this answers
 *
 * A consultancy delivers a set of sheets and then says the operation uses a subset of them. The
 * sheet left out is not a mistake and not a draft: it was printed, it was delivered, and in this
 * study it had already been captured — submitted responses, a published version that may not be
 * edited (ADR-037), a place in the correction lineage. Deleting it would delete answers somebody
 * gave. Leaving it alone means a technician is still offered it.
 *
 * So the thing that changes is neither the questionnaire nor its answers: it is **what may still
 * be created**. A retired instrument reads exactly as it did — every analytic, every finding,
 * every citation — and nothing new may be started against it.
 *
 * ## Why a reason is mandatory
 *
 * The same argument `specialist_review` makes (ADR-020). Somebody opening this study in a year
 * will find a delivered sheet that stops in the middle of the campaign, and the only honest answer
 * to *why* is the one the person who did it wrote down. «ok» is not that answer, so the minimum
 * length is here and in a database CHECK.
 *
 * ## What this module does not decide
 *
 * Which instruments. The product does not know which sheets a consultancy delivered (CLAUDE.md
 * rule 3) and there is no list of keys anywhere in this file: somebody with
 * `field.instruments.publish` decides, and the row records what they decided.
 */

/** The shortest reason that is a reason. Same floor as a specialist's justification. */
export const MIN_RETIREMENT_REASON = 12;

/** Why a retirement was refused, in the vocabulary a surface renders. */
export type InstrumentRetirementRefusal =
  | { readonly kind: "reason_too_short"; readonly given: number }
  | { readonly kind: "already_retired" }
  | { readonly kind: "not_retired" };

export class InstrumentRetirementRefused extends Error {
  constructor(readonly refusal: InstrumentRetirementRefusal) {
    super(`instrument retirement refused: ${refusal.kind}`);
    this.name = "InstrumentRetirementRefused";
  }
}

/** What a caller is allowed to start against an instrument, given its state. */
export interface InstrumentOperationalState {
  readonly retiredAt: Date | null;
}

/**
 * May new work be created against this instrument?
 *
 * One predicate, used by the campaign opener, the joint assignment from a parcel, the loose-survey
 * selector on both clients, the Field Pack and the server routes that start a capture. The reason
 * it is one function rather than a condition written out in each of them is the defect it repairs:
 * closing a campaign took the instrument out of three of those places and left it in the other
 * four, and nothing in the code said they were meant to agree.
 */
export function mayStartNewWork(instrument: InstrumentOperationalState): boolean {
  return instrument.retiredAt === null;
}

/** Refuse a retirement that is not one. Returns the trimmed reason to store. */
export function assertRetirable(instrument: InstrumentOperationalState, reason: string): string {
  if (instrument.retiredAt !== null) {
    throw new InstrumentRetirementRefused({ kind: "already_retired" });
  }
  const trimmed = reason.trim();
  if (trimmed.length < MIN_RETIREMENT_REASON) {
    throw new InstrumentRetirementRefused({
      kind: "reason_too_short",
      given: trimmed.length,
    });
  }
  return trimmed;
}

/**
 * Refuse a restoration of something that was never retired.
 *
 * Restoring is deliberately possible: a coordinator who retires the wrong sheet at the end of a
 * day would otherwise have no way back that did not involve re-importing a delivered
 * questionnaire. What restoring does **not** do is reopen a campaign — closing one is final
 * (ADR-037's discipline about published things), so the instrument comes back available and its
 * campaign is opened again by the ordinary flow.
 */
export function assertRestorable(instrument: InstrumentOperationalState): void {
  if (instrument.retiredAt === null) {
    throw new InstrumentRetirementRefused({ kind: "not_retired" });
  }
}
