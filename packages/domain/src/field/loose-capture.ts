import { z } from "zod";

import { InvalidInput } from "../core/errors";

/**
 * An interview captured before its destination exists (migration 0066).
 *
 * ## The invariant, stated before the schema
 *
 * **A survey can be answered without knowing where it belongs, and finding out later changes
 * nothing about the answers.** The capture owns the responses; the territorial references are a
 * separate, append-only list that may be empty at the first keystroke and hold several entries by
 * the end. Linking is not delivering, and a link never evidences that anybody visited a home.
 *
 * ## Why this exists at all
 *
 * Field work in this product was handed out parcel by parcel: a ficha needed an assignment, an
 * assignment needed a parcel and a campaign, and a campaign needed at least one assignment before
 * it could be activated. At an assembly convened before the cartography arrives, none of those four
 * things exists — and the interview happens anyway.
 *
 * The alternative was to invent a placeholder parcel. Besides falsifying the datum, it is
 * *impossible*: the partial unique index on `(tenant, campaign, parcel)` would admit exactly one
 * such capture per campaign, the unique on `(tenant, assignment, version)` would collapse every
 * loose capture of one questionnaire into a single row, and the trigger allowing one ACTIVE
 * campaign per instrument collides with the real campaign for the same form.
 *
 * Closes TD-139: the ecosystem-services form asks about a *community*, not a parcel, so publishing
 * it did not make it capturable.
 *
 * ## What is deliberately not here
 *
 * No respondent, no name, no identity document, no phone number and no household coordinate. A
 * loose capture carries where the technician was and whom they convened — a place and a community —
 * and the four typed fields below are the whole vocabulary. Adding a free-text field that a name
 * could be typed into would make this a parallel route for writing identifiable data outside the
 * protections of SECURITY.md §10, which is the one thing this entity must never become.
 *
 * `suggestedRoadLabel` is what somebody wrote down. Writing a road's name does not make a road
 * exist, and this module never resolves it to one.
 */

/* ------------------------------------------------------------------------------------------------
 * The folio
 * --------------------------------------------------------------------------------------------- */

/**
 * Crockford's base-32 alphabet: no `I`, `L`, `O` or `U`.
 *
 * The first three are excluded because a folio is read out loud across a plaza and `1`/`I`/`l` are
 * one sound; `U` is excluded so the alphabet cannot spell an unfortunate word by accident.
 */
const FOLIO_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Eight symbols from the identifier's 40 random low bits. */
const FOLIO_SYMBOLS = 8;

export const FOLIO_PREFIX = "E-";

/**
 * The folio and the identifier are two things, and the distinction is the design.
 *
 * The **identifier** is a UUID the device mints at the moment of intent, offline, once, and never
 * regenerates — the same discipline `commandId` follows (ADR-028). The **folio** is its readable
 * form, *derived* from those same bytes rather than assigned: a folio the server handed out would
 * not exist while the phone is in airplane mode, which is exactly when somebody has to read it
 * aloud, write it on a sheet, and tell a coordinator which of two interviews they mean.
 *
 * Derivation reads the **low** 40 bits, not the high ones. A UUID v7 begins with a millisecond
 * timestamp, so folios derived from the front would differ by one character between two captures
 * made minutes apart — useless for telling A from B, which is the folio's entire job.
 *
 * Being derived, it is stable under retry and cannot drift from the row. A collision is caught by
 * `field_loose_capture_folio_key` rather than assumed away.
 */
export function deriveFolio(captureId: string): string {
  const hex = captureId.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) {
    throw new InvalidInput("a folio can only be derived from a uuid");
  }

  // The low 40 bits: ten hex digits, which `BigInt` reads exactly. `Number` would not — 2^40 is
  // within its range but the intermediate shifts are not worth reasoning about.
  let value = BigInt(`0x${hex.slice(-10)}`);
  let symbols = "";
  for (let position = 0; position < FOLIO_SYMBOLS; position += 1) {
    symbols = FOLIO_ALPHABET[Number(value & 31n)] + symbols;
    value >>= 5n;
  }
  return `${FOLIO_PREFIX}${symbols}`;
}

/** Whether a string is a folio this product derived, used to tell one from a parcel code. */
export function isFolio(candidate: string): boolean {
  const pattern = new RegExp(`^${FOLIO_PREFIX}[${FOLIO_ALPHABET}]{${FOLIO_SYMBOLS}}$`);
  return pattern.test(candidate.trim().toUpperCase());
}

/* ------------------------------------------------------------------------------------------------
 * What a capture carries
 * --------------------------------------------------------------------------------------------- */

/**
 * The closed vocabulary of a loose capture's context.
 *
 * Every field is optional because the point of the entity is that a technician can start answering
 * before knowing anything, and `.strict()` because an unknown key here is how a respondent's name
 * would arrive.
 */
export const looseCaptureContextSchema = z
  .object({
    /** Where the technician was, in their own words: "casa comunal", "junto al puente". */
    placeReference: z.string().trim().min(1).max(200).optional(),
    /** Whom they convened. A community, never a person. */
    communityLabel: z.string().trim().min(1).max(200).optional(),
    /** The road somebody believes this belongs to. A label, never a reference. */
    suggestedRoadLabel: z.string().trim().min(1).max(200).optional(),
    /** The day the interview happened, which may not be the day it syncs. */
    occurredOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "a date is yyyy-mm-dd")
      .optional(),
    notes: z.string().trim().min(1).max(2000).optional(),
  })
  .strict();

export type LooseCaptureContext = z.infer<typeof looseCaptureContextSchema>;

/* ------------------------------------------------------------------------------------------------
 * Where it turned out to belong
 * --------------------------------------------------------------------------------------------- */

/**
 * Two kinds, and the asymmetry is the point.
 *
 * A `PARCEL` link names a parcel of this project. A `ROAD` link names a label, because when only
 * the axis has been imported there is no parcel to name yet and a road the product can point at may
 * not exist either — the cartography arrives in two deliveries (ADR for staged intake).
 */
export const looseCaptureLinkKinds = ["ROAD", "PARCEL"] as const;
export type LooseCaptureLinkKind = (typeof looseCaptureLinkKinds)[number];

export const looseCaptureLinkRequestSchema = z
  .discriminatedUnion("linkKind", [
    z
      .object({
        linkKind: z.literal("PARCEL"),
        parcelId: z.string().uuid(),
        /** Whether this is the destination the study means, as opposed to one more reference. */
        isPrimary: z.boolean(),
        /**
         * Why. Mandatory, and at least four characters by database CHECK, because a link is a
         * decision somebody took about another person's work and "ok" is not the record of it.
         */
        reason: z.string().trim().min(4).max(500),
        /** The link this one corrects, when it corrects one. */
        supersedesLinkId: z.string().uuid().optional(),
      })
      .strict(),
    z
      .object({
        linkKind: z.literal("ROAD"),
        roadLabel: z.string().trim().min(1).max(200),
        isPrimary: z.boolean(),
        reason: z.string().trim().min(4).max(500),
        supersedesLinkId: z.string().uuid().optional(),
      })
      .strict(),
  ])
  .describe("one destination, proposed or corrected");

export type LooseCaptureLinkRequest = z.infer<typeof looseCaptureLinkRequestSchema>;

/**
 * A reading of where a capture stands, for a surface that has to say it in one line.
 *
 * `UNLINKED` is a legitimate resting state, not an error: an interview nobody has placed yet is
 * waiting for cartography, and the inbox exists to show exactly those.
 *
 * The three are a list rather than a bare union because the inbox surface has to **iterate** them
 * — a filter offers one row per state — and a second hand-written copy of the same three strings
 * is exactly how a surface ends up offering a state the domain no longer has.
 */
export const looseCaptureLinkStates = ["UNLINKED", "LINKED_TO_ROAD", "LINKED_TO_PARCEL"] as const;
export type LooseCaptureLinkState = (typeof looseCaptureLinkStates)[number];

export function readLinkState(
  links: ReadonlyArray<{ linkKind: LooseCaptureLinkKind; isPrimary: boolean }>,
): LooseCaptureLinkState {
  const live = links.filter((link) => link.isPrimary);
  if (live.some((link) => link.linkKind === "PARCEL")) return "LINKED_TO_PARCEL";
  if (live.some((link) => link.linkKind === "ROAD")) return "LINKED_TO_ROAD";
  return "UNLINKED";
}

/* ------------------------------------------------------------------------------------------------
 * The rules
 * --------------------------------------------------------------------------------------------- */

export type LooseLinkRefusal =
  | "capture_not_submitted"
  | "parcel_of_another_project"
  | "superseded_link_not_found"
  | "superseded_link_already_superseded";

/**
 * Whether a destination may be recorded, and the refusal if not.
 *
 * **GPS may suggest a candidate; it never decides one.** This function takes no coordinate, and
 * that is the enforcement: a link is a statement somebody signed with a reason, so there is nowhere
 * in its input for a position to have chosen on their behalf. The location of an assembly is not
 * the location of a parcel.
 *
 * Linking across organisations is prevented structurally rather than here — the composite foreign
 * key `(tenant_id, parcel_id)` cannot reach another tenant's parcel, and the row-level policy
 * cannot see it either. The project check below is the one a wrong identifier inside *this* tenant
 * would otherwise slip past.
 */
export function assertLooseLinkAllowed(input: {
  readonly capture: { readonly submitted: boolean };
  readonly parcel?: { readonly projectId: string };
  readonly captureProjectId: string;
  readonly supersedes?: { readonly exists: boolean; readonly alreadySuperseded: boolean };
}): { readonly ok: true } | { readonly ok: false; readonly refusal: LooseLinkRefusal } {
  // Deciding where an unfinished interview belongs would settle a destination for answers nobody
  // has finished giving. The draft stays the technician's until they submit it.
  if (!input.capture.submitted) {
    return { ok: false, refusal: "capture_not_submitted" };
  }
  if (input.parcel && input.parcel.projectId !== input.captureProjectId) {
    return { ok: false, refusal: "parcel_of_another_project" };
  }
  if (input.supersedes) {
    if (!input.supersedes.exists) {
      return { ok: false, refusal: "superseded_link_not_found" };
    }
    if (input.supersedes.alreadySuperseded) {
      return { ok: false, refusal: "superseded_link_already_superseded" };
    }
  }
  return { ok: true };
}

/**
 * Whether a questionnaire may be answered as a loose capture.
 *
 * Only a published version, for the same reason ADR-006 gives: a draft can still change, and a
 * response resolved against something that later moved is a response to a question nobody asked.
 *
 * What is **not** required: a campaign, an assignment, a parcel, a visit or any geometry. That
 * absence is the feature, and it is asserted rather than described — the input has nowhere to put
 * any of them.
 */
export function mayCaptureLoosely(input: {
  readonly surveyVersion: { readonly status: string };
}): boolean {
  return input.surveyVersion.status === "PUBLISHED";
}

/* ------------------------------------------------------------------------------------------------
 * The regime, which cannot be guessed
 * --------------------------------------------------------------------------------------------- */

/**
 * A loose capture's provenance regime is **declared**, and only one declaration is accepted today.
 *
 * Every other field capture reads its regime from the campaign's provenance record. A loose capture
 * has no campaign — that is the whole point — so there is nothing to read it from, and the two ways
 * of filling the gap are both the invariant-4 failure: labelling a real household interview
 * `DEMO_SIMULATION` hides it from every control that looks for live personal data, and labelling a
 * synthetic one `LIVE_OPERATIONAL` converts a rehearsal into historical fact.
 *
 * So it is declared explicitly, in the shape IG4-001 established for the classifier: **there is no
 * default, and the unsafe direction is refused rather than assumed.** Until the personal-data
 * separation of TD-137 and the review of SECURITY.md §10a are in place, the only accepted
 * declaration is `DEMO_SIMULATION`, and `LIVE_OPERATIONAL` is refused by name — whatever the
 * caller's role, exactly as `assertAiProcessingAllowed` refuses a non-demo answer.
 *
 * When that gate opens, this function changes and **every row already written keeps its honest
 * label**, because the regime was recorded per capture rather than inferred at read time.
 */
export const looseCaptureRegimes = ["DEMO_SIMULATION", "LIVE_OPERATIONAL"] as const;
export type LooseCaptureRegime = (typeof looseCaptureRegimes)[number];

export class IdentifiableCaptureNotAuthorized extends InvalidInput {
  constructor() {
    super(
      "identifiable_capture_not_authorized: a loose capture may only be declared DEMO_SIMULATION " +
        "until the personal-data separation (TD-137) and the compliance review (SECURITY.md §10a) " +
        "are in place",
    );
  }
}

export function assertLooseCaptureRegimeAllowed(declared: LooseCaptureRegime): void {
  if (declared !== "DEMO_SIMULATION") {
    throw new IdentifiableCaptureNotAuthorized();
  }
}
