import { z } from "zod";

/**
 * May this person capture this questionnaire version, right now? (ADR-043)
 *
 * Pure. No database, no clock of its own, no permission lookup — the rows and the instant come in,
 * a decision comes out (ADR-015). The same arithmetic runs in `app.has_capture_authorization`
 * (migration 0067); this is the one the application and the surface read, and the integration test
 * asserts the two agree.
 *
 * ## What an authorization is, and what it deliberately is not
 *
 * It is: *coordination allowed this person to capture these instruments, in this operation,
 * between these two instants, and here is the reason*. It is **not** a role, not a second
 * identity, and not a permission anybody holds by virtue of what they are. Nothing about
 * `PROJECT_DATA_MANAGER` — or any other role — changes because one of its holders was authorized
 * once; ADR-030's shape stands.
 *
 * ## Own capture and own evidence, and nothing else
 *
 * `CAPTURE_AUTHORIZATION_GRANTS` is the whole list, and it is an enumeration precisely so that
 * what is absent from it is checkable rather than merely intended. Reading another person's
 * responses (`field.responses.read`), reading another person's photographs, browsing the
 * project's households, publishing evidence to a client, and being a candidate for ordinary
 * parcel assignments are all absent, and a test asserts each absence.
 *
 * The evidence half is narrowed to the **one storage namespace a visit's photograph lives in**.
 * `media.upload` is shared: it gates `field-media` *and* `socialization-evidence` (ADR-041), so
 * granting "the permission" would have widened an authorization to capture a questionnaire into a
 * right to file evidence of a convocation — a different operation, decided by a different person.
 * An authorization therefore names the namespace, not the permission.
 */
export const CAPTURE_AUTHORIZATION_GRANTS = [
  /** Start a visit, save a draft, submit a response — on the caller's own assignments only. */
  "field.capture.own",
  /** Declare a photograph of the caller's own visit, in the `field-media` namespace only. */
  "field.media.own",
] as const;
export type CaptureAuthorizationGrant = (typeof CAPTURE_AUTHORIZATION_GRANTS)[number];

/**
 * The storage namespaces an authorization reaches. One, and the reason is above.
 *
 * Typed as the literal rather than as `StorageNamespace` so that adding a namespace to the
 * product does not silently add it here.
 */
export const CAPTURE_AUTHORIZATION_NAMESPACES = ["field-media"] as const;
export type CaptureAuthorizationNamespace = (typeof CAPTURE_AUTHORIZATION_NAMESPACES)[number];

/** One row of the allowlist: which questionnaire, in which published version. */
export const captureAuthorizationInstrumentSchema = z
  .object({
    templateId: z.string().uuid(),
    surveyVersionId: z.string().uuid(),
  })
  .strict();
export type CaptureAuthorizationInstrumentRef = z.infer<
  typeof captureAuthorizationInstrumentSchema
>;

/**
 * The *operativo* an authorization names, in exactly one of its two kinds.
 *
 * A **campaign** is what a parcel capture belongs to, and it is what the product already calls an
 * operation on screen. A **jornada** is the kind that has no row: since migration 0066 a response
 * may be anchored to a `field_loose_capture` — an interview at an assembly held before the
 * cartography arrives, where there is no active campaign, no parcel, no geometry and no
 * assignment. An authorization that could only name a campaign would be uncallable for exactly
 * the case it was asked for.
 *
 * A label and not an identifier, for migration 0066's own reason: a road written by hand does not
 * make a real road appear, and minting a `survey_campaign` row to hold the pointer would put an
 * operation nobody opened into campaign progress and into tabulation.
 *
 * A discriminated union rather than two optional fields, so *exactly one kind* is unrepresentable
 * otherwise rather than enforced by a check somebody could forget. The database says the same
 * thing in its own vocabulary: `num_nonnulls(operation_campaign_id, operation_label) = 1`.
 *
 * **Neither kind is a socialization event.** Being charged with an assembly is a different fact,
 * recorded on the invitation; a jornada label may well describe one, and they remain different
 * rows.
 */
export type CaptureAuthorizationOperation =
  | { readonly kind: "CAMPAIGN"; readonly campaignId: string }
  | { readonly kind: "JORNADA"; readonly label: string };

export const CAPTURE_AUTHORIZATION_LABEL_MIN_LENGTH = 4;
export const CAPTURE_AUTHORIZATION_LABEL_MAX_LENGTH = 120;

export const captureAuthorizationOperationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("CAMPAIGN"), campaignId: z.string().uuid() }).strict(),
  z
    .object({
      kind: z.literal("JORNADA"),
      label: z
        .string()
        .trim()
        .min(CAPTURE_AUTHORIZATION_LABEL_MIN_LENGTH)
        .max(CAPTURE_AUTHORIZATION_LABEL_MAX_LENGTH),
    })
    .strict(),
]);

/**
 * Does the authorization's operation answer for the capture being attempted?
 *
 * `campaignId === null` is the loose capture: it has no campaign reachable from it, so there is
 * nothing to pass. **It is not a wildcard.** A null matches the jornada kind and only the jornada
 * kind; a campaign authorization asked with null is false, and a jornada authorization asked with
 * a campaign is false. A null that quietly matched every campaign would turn one operation's
 * authorization into the standing right this whole design refuses.
 */
export function captureAuthorizationCoversOperation(
  operation: CaptureAuthorizationOperation,
  campaignId: string | null,
): boolean {
  return campaignId === null
    ? operation.kind === "JORNADA"
    : operation.kind === "CAMPAIGN" && operation.campaignId === campaignId;
}

/**
 * One authorization as the rules see it.
 *
 * `revokedAt` is a *record of when*, never a schedule: any revocation at all settles the question,
 * which is why the rule below never compares it to the clock. A revocation that took effect "from
 * next Tuesday" would be a second grant with a different window, not a revocation.
 */
export interface CaptureAuthorizationRecord {
  readonly id: string;
  readonly projectId: string;
  readonly subjectUserId: string;
  readonly subjectMembershipId: string;
  readonly operation: CaptureAuthorizationOperation;
  readonly validFrom: Date;
  readonly validUntil: Date;
  readonly instruments: ReadonlyArray<CaptureAuthorizationInstrumentRef>;
  readonly revokedAt: Date | null;
  /** Both memberships behind it, as they stand now. A suspended person is not authorized. */
  readonly subjectMembershipActive: boolean;
}

/**
 * What the rule was asked.
 *
 * `campaignId` is the one nullable field, and null is a **statement** rather than an omission: it
 * says *this capture has no campaign* — a loose capture (migration 0066). There is still no "any
 * operation" question, because null matches the jornada kind alone.
 */
export interface CaptureAuthorizationQuery {
  readonly now: Date;
  readonly userId: string;
  readonly projectId: string;
  readonly campaignId: string | null;
  readonly surveyVersionId: string;
}

/**
 * Why an authorization does not apply.
 *
 * Named rather than boolean, because the surface has to tell a coordinator *which* of these it is:
 * "venció el 3 de diciembre" and "la ficha no está en la lista" lead to two different actions, and
 * one of them is not "grant it again".
 */
export const CAPTURE_AUTHORIZATION_REFUSALS = [
  "none_granted",
  "not_this_person",
  "not_this_operation",
  "instrument_not_allowed",
  "not_yet_valid",
  "expired",
  "revoked",
  "membership_inactive",
] as const;
export type CaptureAuthorizationRefusal = (typeof CAPTURE_AUTHORIZATION_REFUSALS)[number];

export type CaptureAuthorizationDecision =
  | {
      readonly authorized: true;
      readonly authorizationId: string;
      readonly validUntil: Date;
      readonly grants: ReadonlyArray<CaptureAuthorizationGrant>;
      readonly namespaces: ReadonlyArray<CaptureAuthorizationNamespace>;
    }
  | { readonly authorized: false; readonly refusal: CaptureAuthorizationRefusal };

/**
 * The order of the checks is the order a reader needs the answer in.
 *
 * Person, then operation, then instrument, then the clock, then revocation, then the membership.
 * A person with an expired authorization for the right operation is told it expired; a person who
 * was never authorized at all is told that, and not that something expired. The refusal reported
 * is the **furthest** any of the caller's rows reached, so one unrelated grant in another operation
 * cannot mask a revocation in this one.
 */
export function decideCaptureAuthorization(
  authorizations: ReadonlyArray<CaptureAuthorizationRecord>,
  query: CaptureAuthorizationQuery,
): CaptureAuthorizationDecision {
  const rank: Readonly<Record<CaptureAuthorizationRefusal, number>> = {
    none_granted: 0,
    not_this_person: 1,
    not_this_operation: 2,
    instrument_not_allowed: 3,
    not_yet_valid: 4,
    expired: 5,
    revoked: 6,
    membership_inactive: 7,
  };
  let furthest: CaptureAuthorizationRefusal = "none_granted";
  const note = (refusal: CaptureAuthorizationRefusal): void => {
    if (rank[refusal] > rank[furthest]) furthest = refusal;
  };

  for (const a of authorizations) {
    if (a.projectId !== query.projectId || a.subjectUserId !== query.userId) {
      note("not_this_person");
      continue;
    }
    if (!captureAuthorizationCoversOperation(a.operation, query.campaignId)) {
      note("not_this_operation");
      continue;
    }
    if (!a.instruments.some((i) => i.surveyVersionId === query.surveyVersionId)) {
      note("instrument_not_allowed");
      continue;
    }
    if (query.now.getTime() < a.validFrom.getTime()) {
      note("not_yet_valid");
      continue;
    }
    if (query.now.getTime() >= a.validUntil.getTime()) {
      note("expired");
      continue;
    }
    if (a.revokedAt !== null) {
      note("revoked");
      continue;
    }
    if (!a.subjectMembershipActive) {
      note("membership_inactive");
      continue;
    }
    return {
      authorized: true,
      authorizationId: a.id,
      validUntil: a.validUntil,
      grants: CAPTURE_AUTHORIZATION_GRANTS,
      namespaces: CAPTURE_AUTHORIZATION_NAMESPACES,
    };
  }

  return { authorized: false, refusal: furthest };
}

/**
 * The state of one authorization on its own, for the coordinator's list.
 *
 * `active` · `scheduled` (its window has not opened) · `expired` · `revoked` · `suspended` (the
 * membership behind it is not active). Five words rather than a boolean, because a coordinator
 * deciding whether to grant again needs to know which of the five it is.
 */
export const CAPTURE_AUTHORIZATION_STATES = [
  "active",
  "scheduled",
  "expired",
  "revoked",
  "suspended",
] as const;
export type CaptureAuthorizationState = (typeof CAPTURE_AUTHORIZATION_STATES)[number];

export function captureAuthorizationState(
  a: Pick<
    CaptureAuthorizationRecord,
    "validFrom" | "validUntil" | "revokedAt" | "subjectMembershipActive"
  >,
  now: Date,
): CaptureAuthorizationState {
  // Revocation first: it is a decision somebody took, and it outranks what the calendar says.
  if (a.revokedAt !== null) return "revoked";
  if (now.getTime() >= a.validUntil.getTime()) return "expired";
  if (now.getTime() < a.validFrom.getTime()) return "scheduled";
  if (!a.subjectMembershipActive) return "suspended";
  return "active";
}

/**
 * How long a window may be.
 *
 * A cap rather than a free field, for the same reason `OFFLINE_WINDOW_CAP_MS` is capped: an
 * authorization is a decision about how long somebody may collect a study's data outside the role
 * they were given, and "until further notice" is what this design exists to refuse. Ninety days
 * is one field season; a longer need is a second grant somebody renews deliberately.
 */
export const CAPTURE_AUTHORIZATION_MAX_WINDOW_DAYS = 90;

/** Short enough that a mistyped window is caught rather than quietly useless. */
export const CAPTURE_AUTHORIZATION_MIN_WINDOW_MINUTES = 15;

export class CaptureAuthorizationRejected extends Error {
  constructor(readonly detail: string) {
    super(`capture authorization rejected: ${detail}`);
    this.name = "CaptureAuthorizationRejected";
  }
}

/**
 * What a grant must say before it may be written.
 *
 * Pure validation of the decision's shape — the window, at least one instrument, a reason
 * somebody can read. Whether the instruments are *this project's published versions*, and whether
 * the subject is a member of it, is checked where those rows are visible: the use-case and, under
 * it, the database (migration 0067's trigger and foreign keys).
 */
export function assertCaptureAuthorizationGrantable(input: {
  readonly now: Date;
  readonly operation: CaptureAuthorizationOperation;
  readonly validFrom: Date;
  readonly validUntil: Date;
  readonly instruments: ReadonlyArray<CaptureAuthorizationInstrumentRef>;
  readonly reason: string;
  readonly subjectUserId: string;
  readonly grantedByUserId: string;
}): void {
  if (input.operation.kind === "JORNADA") {
    const label = input.operation.label.trim();
    // `""` is a label in form only, and the column is nullable now, so the emptiness has to be
    // refused in words rather than by NOT NULL.
    if (label.length < CAPTURE_AUTHORIZATION_LABEL_MIN_LENGTH) {
      throw new CaptureAuthorizationRejected(
        "name the jornada; an operation nobody can recognise is not an operation",
      );
    }
    if (label.length > CAPTURE_AUTHORIZATION_LABEL_MAX_LENGTH) {
      throw new CaptureAuthorizationRejected(
        `the jornada's name is longer than ${CAPTURE_AUTHORIZATION_LABEL_MAX_LENGTH} characters; it is a name, not the reason`,
      );
    }
  }
  if (input.instruments.length === 0) {
    throw new CaptureAuthorizationRejected(
      "name at least one questionnaire version; an authorization with no instrument authorizes nothing",
    );
  }
  const seen = new Set(input.instruments.map((i) => i.surveyVersionId));
  if (seen.size !== input.instruments.length) {
    throw new CaptureAuthorizationRejected("the same questionnaire version is listed twice");
  }
  const durationMs = input.validUntil.getTime() - input.validFrom.getTime();
  if (durationMs < CAPTURE_AUTHORIZATION_MIN_WINDOW_MINUTES * 60 * 1000) {
    throw new CaptureAuthorizationRejected(
      `the window is shorter than ${CAPTURE_AUTHORIZATION_MIN_WINDOW_MINUTES} minutes`,
    );
  }
  if (durationMs > CAPTURE_AUTHORIZATION_MAX_WINDOW_DAYS * 24 * 60 * 60 * 1000) {
    throw new CaptureAuthorizationRejected(
      `the window is longer than ${CAPTURE_AUTHORIZATION_MAX_WINDOW_DAYS} days; grant again instead`,
    );
  }
  if (input.validUntil.getTime() <= input.now.getTime()) {
    throw new CaptureAuthorizationRejected("the window has already closed");
  }
  if (input.reason.trim().length < 12) {
    throw new CaptureAuthorizationRejected(
      "say why, in at least twelve characters; the reason is kept for ever and attributed",
    );
  }
  if (input.subjectUserId === input.grantedByUserId) {
    // Nobody authorizes themselves. The whole point of the row is that coordination decided.
    throw new CaptureAuthorizationRejected("a person cannot authorize their own capture");
  }
}

/** A revocation says who and why; *when* is the moment the row exists. */
export function assertCaptureAuthorizationRevocable(input: {
  readonly alreadyRevoked: boolean;
  readonly reason: string;
}): void {
  if (input.alreadyRevoked) {
    throw new CaptureAuthorizationRejected("this authorization is already revoked");
  }
  if (input.reason.trim().length < 12) {
    throw new CaptureAuthorizationRejected(
      "say why, in at least twelve characters; a revocation is kept for ever and attributed",
    );
  }
}
