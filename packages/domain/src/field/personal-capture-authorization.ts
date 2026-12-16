import { z } from "zod";

/**
 * # The one thing that can open the personal-capture gate
 *
 * `assertPersonalCaptureAllowed` consulted nothing: a questionnaire carrying a personal question
 * could be captured as `DEMO_SIMULATION` and under no other regime, full stop. That was the right
 * default and a dead end — after the privacy, legal and processor review of SECURITY.md §10a says
 * yes, there was no way to say yes *to the product*, and the only remaining move would have been to
 * edit the refusal out of the code on the day a brigade went to the field.
 *
 * So this is the mechanism, and its shape is chosen by what it must **not** become.
 *
 * ## It records; it does not decide
 *
 * Nothing here judges whether a review happened, whether it was competent, or whether its scope is
 * lawful. The value is a **reference to a decision taken outside this system** — a document, a
 * minute, a contract annex — plus who entered it and when. There is no signature, no approval
 * workflow, no state machine and no second party clicking *approve*, because inventing one would
 * produce exactly the artefact ADR-019 and §10a exist to prevent: a database row that looks like a
 * legal conclusion. The product's claim is *somebody recorded that this was authorised, and this is
 * the reference they gave*. It is never *this project complies*.
 *
 * ## The refusal survives outside the scope
 *
 * An authorisation names the regimes it covers. A regime outside the list is refused exactly as
 * before, with the same error, and so is a capture after `expiresAt`. `DEMO_SIMULATION` is
 * deliberately **not** a regime an authorisation may name: a simulation needs no permission, and
 * letting one be listed would let a reader think the authorisation is what permits the demo.
 *
 * And `HISTORICAL_OBSERVED` is not one either. A historical figure is read from a delivered study,
 * not captured from a household; a questionnaire being filled in is happening now.
 *
 * ## Where it is stored, and where it is not
 *
 * **Not** in project configuration. The first attempt at this put it there — per project, on a path
 * that already reads configuration — and **ADR-043 had already ruled that out** for exactly this
 * kind of value: *«a configuration key that decided it would be a feature flag in the place a
 * permission belongs»*. That reasoning does not weaken because the question is about the data
 * rather than about the person; it is the same mistake in a different column.
 *
 * So the destination is a **row**, in the shape ADR-043 chose: scope, validity, and a withdrawal
 * that is another row rather than a deletion. That table is `app.personal_capture_authorization`,
 * built in migration 0084 — append-only by `REVOKE UPDATE, DELETE` *and* trigger, written behind
 * `security.manage` and readable to the project. What is here is the part that is decided without
 * a destination: *given* a recorded authorisation, does it cover this capture — and, far more
 * important, does the refusal still stand outside it. Both are asserted in
 * `packages/domain/test/personal-capture-authorization.test.ts`; the row, its policies and the two
 * application paths in `packages/application/test/personal-capture-authorization.integration.test.ts`.
 *
 * It is **not** `app.capture_authorization` either (ADR-043, migration 0067). That table answers
 * *may this person capture this questionnaire in this operation* — one subject, one operation. This
 * answers *may identified personal data be captured in this project at all*, which has no subject
 * and no operation. Putting it there would mean a row with a null subject meaning *anybody*, which
 * contradicts the sentence that ADR is named after.
 */
export const PERSONAL_CAPTURE_AUTHORIZED_REGIMES = ["LIVE_OPERATIONAL"] as const;

export type PersonalCaptureAuthorizedRegime = (typeof PERSONAL_CAPTURE_AUTHORIZED_REGIMES)[number];

export const personalCaptureAuthorizationSchema = z
  .object({
    /**
     * The reference of the decision taken outside this system. Twelve characters is not a
     * validation of its contents; it is enough that "ok" cannot stand as the reason a firm began
     * collecting identity numbers.
     */
    reference: z.string().trim().min(12).max(300),
    /** Which regimes this authorisation covers. Never `DEMO_SIMULATION`. */
    regimes: z.array(z.enum(PERSONAL_CAPTURE_AUTHORIZED_REGIMES)).min(1),
    /** The application user who entered the reference. Not an approver: a typist with a grant. */
    recordedByUserId: z.string().uuid(),
    recordedAt: z.string().datetime({ offset: true }),
    /** Absent means "until it is withdrawn", and a withdrawal is a revocation row, never a state
     * on this one and never a deletion of it. */
    expiresAt: z.string().datetime({ offset: true }).nullable().default(null),
  })
  .strict();

export type PersonalCaptureAuthorization = z.infer<typeof personalCaptureAuthorizationSchema>;

/**
 * Does a recorded authorisation cover capturing personal answers under this regime, right now?
 *
 * Pure, and deliberately total: `null` is the ordinary state and answers `false` without throwing,
 * because the absence of an authorisation is not an error — it is the product working as designed.
 */
export function authorizesPersonalCapture(
  authorization: PersonalCaptureAuthorization | null,
  regime: string,
  at: Date,
): boolean {
  if (authorization === null) return false;
  if (!(PERSONAL_CAPTURE_AUTHORIZED_REGIMES as readonly string[]).includes(regime)) return false;
  if (!authorization.regimes.includes(regime as PersonalCaptureAuthorizedRegime)) return false;
  if (authorization.expiresAt !== null && new Date(authorization.expiresAt) <= at) return false;
  return true;
}

/**
 * Read whatever the configuration row held.
 *
 * A stored value that no longer parses falls back to **no authorisation**, not to the last shape
 * that happened to validate. Every other configuration reader in this product falls back to its
 * default because a settings row must not take a surface down; here the default *is* the refusal,
 * so failing closed and failing safe are the same direction.
 */
export function readPersonalCaptureAuthorization(
  stored: unknown,
): PersonalCaptureAuthorization | null {
  if (stored === undefined || stored === null) return null;
  const parsed = personalCaptureAuthorizationSchema.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

/** Parse a value on the way *in*. Recording an invalid authorisation is a real error and throws. */
export function parsePersonalCaptureAuthorization(value: unknown): PersonalCaptureAuthorization {
  return personalCaptureAuthorizationSchema.parse(value);
}

/**
 * The regime a capture in this project **must** declare, derived from what is in force.
 *
 * This exists because widening the wire contract opened a second hazard, in the opposite
 * direction from the one the gates close. The gates refuse a `LIVE_OPERATIONAL` capture that
 * nothing authorizes. This answers the mirror question: an application built before the
 * authorization existed declares `DEMO_SIMULATION` for everything, and if a project with real
 * interviews accepted that, a household's answers would enter the study **labelled a simulation**
 * — which is the one conversion ADR-005 and invariant 4 exist to prevent, and the one nobody
 * downstream could detect, because a simulation is exactly what a simulation looks like.
 *
 * So a declaration that disagrees with the project is refused rather than corrected. Correcting it
 * would mean the product deciding what a technician's capture was, which it cannot know.
 */
export function requiredCaptureRegime(
  authorization: PersonalCaptureAuthorization | null,
  at: Date,
): "DEMO_SIMULATION" | "LIVE_OPERATIONAL" {
  return authorizesPersonalCapture(authorization, "LIVE_OPERATIONAL", at)
    ? "LIVE_OPERATIONAL"
    : "DEMO_SIMULATION";
}
