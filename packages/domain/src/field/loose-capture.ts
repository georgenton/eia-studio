import { z } from "zod";

import { InvalidInput } from "../core/errors";
import {
  authorizesPersonalCapture,
  type PersonalCaptureAuthorization,
} from "./personal-capture-authorization";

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
 * Three kinds, and the asymmetry is the point.
 *
 * A `PARCEL` link names a parcel of this project. A `ROAD` link names a label, because when only
 * the axis has been imported there is no parcel to name yet and a road the product can point at may
 * not exist either — the cartography arrives in two deliveries (ADR-045).
 *
 * A `TEMPORARY_PARCEL` link names a placeholder a technician declared from the roadside for a
 * parcel the cartography does not contain (ADR-051). It is the destination that says *this parcel,
 * the one I found* without inventing a number: what the placeholder turns out to be is settled by
 * somebody in Cartography, afterwards, in a table of its own.
 */
export const looseCaptureLinkKinds = ["ROAD", "PARCEL", "TEMPORARY_PARCEL"] as const;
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
    z
      .object({
        linkKind: z.literal("TEMPORARY_PARCEL"),
        temporaryParcelId: z.string().uuid(),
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
export const looseCaptureLinkStates = [
  "UNLINKED",
  "LINKED_TO_ROAD",
  "LINKED_TO_PARCEL",
  "LINKED_TO_TEMPORARY_PARCEL",
] as const;
export type LooseCaptureLinkState = (typeof looseCaptureLinkStates)[number];

/**
 * A placeholder outranks a road label, and a parcel outranks both.
 *
 * Not because one is better work than another, but because they answer the territorial question
 * with different precision: a parcel of the delivered cartography settles it, a placeholder names a
 * specific piece of land nobody has mapped, and a road label says which axis it fronts. A capture
 * placed on a placeholder **is not pending**: somebody said where it is, and what is pending is the
 * cartography.
 */
export function readLinkState(
  links: ReadonlyArray<{ linkKind: LooseCaptureLinkKind; isPrimary: boolean }>,
): LooseCaptureLinkState {
  const live = links.filter((link) => link.isPrimary);
  if (live.some((link) => link.linkKind === "PARCEL")) return "LINKED_TO_PARCEL";
  if (live.some((link) => link.linkKind === "TEMPORARY_PARCEL")) {
    return "LINKED_TO_TEMPORARY_PARCEL";
  }
  if (live.some((link) => link.linkKind === "ROAD")) return "LINKED_TO_ROAD";
  return "UNLINKED";
}

/* ------------------------------------------------------------------------------------------------
 * Where a capture stands, on three axes that must not be collapsed into one
 * --------------------------------------------------------------------------------------------- */

/**
 * **Three questions, three answers.** Whether the interview is finished, whether the server has it,
 * and whether anybody knows where it belongs are independent facts, and a single status field would
 * have to answer all three with one word — which is how *«Enviada»* comes to mean "the phone wrote
 * it down".
 *
 * - `interview`: has the technician finished asking? (`DRAFT` | `SUBMITTED`)
 * - `sync`: does the server have it? (`HELD_ON_DEVICE` | `BACKED_UP`)
 * - `territorial`: does anybody know where it belongs? (`readLinkState`)
 *
 * The photographs are counted separately and never folded into any of the three, because a capture
 * whose answers arrived and whose three photographs did not is **not** backed up in the sense a
 * technician means when they ask whether they can go home.
 */
export const looseCaptureSyncStates = ["HELD_ON_DEVICE", "BACKED_UP"] as const;
export type LooseCaptureSyncState = (typeof looseCaptureSyncStates)[number];

export const looseCaptureInterviewStates = ["DRAFT", "SUBMITTED"] as const;
export type LooseCaptureInterviewState = (typeof looseCaptureInterviewStates)[number];

/**
 * The one line a card shows, derived from the three axes and never stored.
 *
 * `AWAITING_CARTOGRAPHY` is the state this whole feature exists for: the interview is safe on the
 * server, nobody has had to retype it, and what is missing is a territorial decision somebody else
 * takes. It is not an error and not a failure to sync.
 */
export const looseCaptureHeadlines = [
  "HELD_ON_DEVICE",
  "BACKED_UP",
  "AWAITING_CARTOGRAPHY",
  "SUBMITTED",
] as const;
export type LooseCaptureHeadline = (typeof looseCaptureHeadlines)[number];

export interface LooseCaptureStanding {
  readonly interview: LooseCaptureInterviewState;
  readonly sync: LooseCaptureSyncState;
  readonly territorial: LooseCaptureLinkState;
  /** Photographs this capture holds that the server has not acknowledged. Never inferred. */
  readonly photosPending: number;
  readonly headline: LooseCaptureHeadline;
}

/**
 * Read all three, and the headline, from facts somebody can point at.
 *
 * `serverAcknowledged` is **the server's own answer about this capture** — a receipt, or the row
 * coming back in a pack — never the device's belief that it sent something and never a transport's
 * 200. ADR-032 made the same distinction for a photograph, and for the same reason: *«Respaldado en
 * servidor»* is the sentence a technician trusts when they decide it is safe to stop worrying, so
 * it is the one sentence this product must never say on a guess.
 */
export function readLooseCaptureStanding(input: {
  readonly serverAcknowledged: boolean;
  readonly submitted: boolean;
  readonly linkState: LooseCaptureLinkState;
  readonly photosPending: number;
}): LooseCaptureStanding {
  const interview: LooseCaptureInterviewState = input.submitted ? "SUBMITTED" : "DRAFT";
  const sync: LooseCaptureSyncState = input.serverAcknowledged ? "BACKED_UP" : "HELD_ON_DEVICE";
  const headline: LooseCaptureHeadline = !input.serverAcknowledged
    ? // Submitted on the device and not yet acknowledged is *still* only on the phone. Saying
      // «Enviada» here is the claim that loses a day of field work when it turns out to be false.
      "HELD_ON_DEVICE"
    : input.submitted
      ? "SUBMITTED"
      : input.linkState === "UNLINKED"
        ? "AWAITING_CARTOGRAPHY"
        : "BACKED_UP";
  return {
    interview,
    sync,
    territorial: input.linkState,
    photosPending: Math.max(0, Math.trunc(input.photosPending)),
    headline,
  };
}

/* ------------------------------------------------------------------------------------------------
 * The rules
 * --------------------------------------------------------------------------------------------- */

export type LooseLinkRefusal =
  | "another_technicians_capture"
  | "parcel_of_another_project"
  | "temporary_parcel_not_open"
  | "superseded_link_not_found"
  | "superseded_link_already_superseded";

/**
 * Whose capture this is, which is the only thing that decides who may place it.
 *
 * ## The refusal this replaces
 *
 * Until now a capture could be placed only once it had been **submitted**, on the reasoning that
 * deciding where an unfinished interview belongs would settle a destination for answers nobody had
 * finished giving. That protected the wrong thing and created a circle nobody could leave:
 *
 * > the technician interviews a household whose parcel is not in the cartography → the sheet cannot
 * > be submitted, because the number it asks for does not exist yet → so it cannot be placed → so
 * > cartography never sees it → so the number never arrives.
 *
 * The premise was also false. **Placing is not delivering** — a link creates no visit, sends no
 * answer, consumes no assignment and evidences no coverage — so a destination recorded while the
 * interview is still open settles nothing about the answers. What a placement must not be is a
 * decision somebody takes about *another person's* unfinished work, and that is what this function
 * guards: it is yours, or you hold the grant that lets you decide about other people's field work.
 *
 * Nothing here lets anybody **edit** somebody else's draft: the answers stay the author's, by the
 * row-level policy on the capture itself (migration 0066) and by the use-cases.
 */
function mayPlaceCapture(input: {
  readonly capture: { readonly capturedByUserId: string };
  readonly actor: { readonly userId: string; readonly mayDecideForOthers: boolean };
}): boolean {
  return input.actor.mayDecideForOthers || input.actor.userId === input.capture.capturedByUserId;
}

export type LooseLinkWithdrawalRefusal = "another_technicians_capture" | "no_live_link_to_withdraw";

/**
 * Whether a placement may be **withdrawn**, leaving the capture where it started: unplaced.
 *
 * A technician who attaches a folio to the wrong destination at an assembly needs to be able to
 * say so, and the order of events — attach, notice, detach — is the record, not an embarrassment to
 * be erased. So a withdrawal is another row that supersedes the live link and is **not itself
 * primary**: the link it corrects stops being live, no new destination takes its place, and the
 * capture reads `UNLINKED` again with both rows, both reasons and both authors intact.
 *
 * It needs no schema change, which is worth stating because it was checked rather than assumed:
 * `field_loose_capture_one_primary_idx` only constrains primary rows that supersede nothing, the
 * kind CHECK is satisfied by repeating the destination being withdrawn, and `live` is already
 * computed as *primary and not superseded*.
 */
export function assertLooseLinkWithdrawalAllowed(input: {
  readonly capture: { readonly capturedByUserId: string };
  readonly actor: { readonly userId: string; readonly mayDecideForOthers: boolean };
  readonly liveLink: { readonly exists: boolean };
}): { readonly ok: true } | { readonly ok: false; readonly refusal: LooseLinkWithdrawalRefusal } {
  if (!mayPlaceCapture(input)) {
    return { ok: false, refusal: "another_technicians_capture" };
  }
  if (!input.liveLink.exists) {
    return { ok: false, refusal: "no_live_link_to_withdraw" };
  }
  return { ok: true };
}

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
  readonly capture: { readonly capturedByUserId: string };
  readonly actor: { readonly userId: string; readonly mayDecideForOthers: boolean };
  readonly parcel?: { readonly projectId: string };
  /**
   * The placeholder this capture would hang from, when the destination is one.
   *
   * `state` is read rather than assumed: a folio Cartography has already settled — matched to a
   * parcel, dismissed as a duplicate — is not a destination a technician may still attach an
   * interview to, because the decision that settled it was taken over a different set of captures.
   * The project check is the same one a parcel gets, and for the same reason.
   */
  readonly temporaryParcel?: { readonly projectId: string; readonly open: boolean };
  readonly captureProjectId: string;
  readonly supersedes?: { readonly exists: boolean; readonly alreadySuperseded: boolean };
}): { readonly ok: true } | { readonly ok: false; readonly refusal: LooseLinkRefusal } {
  if (!mayPlaceCapture(input)) {
    return { ok: false, refusal: "another_technicians_capture" };
  }
  if (input.parcel && input.parcel.projectId !== input.captureProjectId) {
    return { ok: false, refusal: "parcel_of_another_project" };
  }
  if (input.temporaryParcel) {
    if (input.temporaryParcel.projectId !== input.captureProjectId) {
      return { ok: false, refusal: "parcel_of_another_project" };
    }
    if (!input.temporaryParcel.open) {
      return { ok: false, refusal: "temporary_parcel_not_open" };
    }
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
  /*
   * Whether the instrument this version belongs to is still part of the operation (migration
   * 0085). A published version of a retired instrument is a questionnaire this study no longer
   * asks, and a device that was holding an older pack must be refused here rather than trusted to
   * have refreshed: the selector it chose from may be days old.
   */
  readonly instrument?: { readonly retiredAt: Date | null };
}): boolean {
  if (input.surveyVersion.status !== "PUBLISHED") return false;
  return input.instrument === undefined || input.instrument.retiredAt === null;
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
        "unless an authorization recorded under ADR-057 covers this project's regime; none is in " +
        "force (the compliance review of SECURITY.md §10a is what produces one)",
    );
  }
}

/**
 * The mirror refusal: the declaration disagrees with what this project is.
 *
 * A separate class from the one above because the two are opposite mistakes and a reader must be
 * able to tell them apart. That one is *you asked for more than is authorized*; this one is *you
 * asked for less, and filing a real interview as a simulation is not an option this product takes
 * on somebody's behalf* (ADR-005, invariant 4).
 */
export class DeclaredRegimeDisagreesWithProject extends InvalidInput {
  constructor(declared: string, required: string) {
    super(
      `declared_regime_disagrees_with_project: this capture declares ${declared} and this ` +
        `project's captures are ${required}. The declaration is refused rather than corrected, ` +
        "because what a capture was is not something the product may decide. An application that " +
        "has not been rebuilt declares DEMO_SIMULATION for everything and cannot capture here " +
        "(TD-189)",
    );
  }
}

/**
 * La misma cerradura que `assertPersonalCaptureAllowed`, y por la misma razón (ADR-057).
 *
 * Una entrevista suelta y una ficha de campaña preguntan lo mismo —*¿puede este producto recoger
 * esto?*— por dos caminos, así que una autorización que abriera uno y no el otro sería una
 * contradicción: la revisión de §10a autoriza un alcance, no un camino de código. Lo que sigue
 * cerrado es todo lo que esa autorización no nombra, y la negativa es la misma frase.
 *
 * Mientras no haya autorización registrada para el proyecto, esto rechaza exactamente lo que
 * rechazaba antes. La tabla que las guarda es `app.personal_capture_authorization` (migración
 * 0084) y la lee `readEffectivePersonalCaptureAuthorization`; ninguna de las dos decide nada:
 * entregan lo que alguien anotó, y esta función es la que sigue negando fuera de ello.
 */
export function assertLooseCaptureRegimeAllowed(
  declared: LooseCaptureRegime,
  authorization?: PersonalCaptureAuthorization | null,
  at?: Date,
): void {
  if (declared === "DEMO_SIMULATION") return;
  if (authorizesPersonalCapture(authorization ?? null, declared, at ?? new Date())) return;
  throw new IdentifiableCaptureNotAuthorized();
}
