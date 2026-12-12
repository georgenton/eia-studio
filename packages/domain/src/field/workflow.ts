import { z } from "zod";

import { InvalidInput } from "../core/errors";
import { assertCaptureChannelSatisfiesOfflineMode, type CaptureChannel } from "./capture-channel";
import { type FieldOfflineMode } from "./offline-mode";
import { type SurveyVersionStatus } from "./survey";

/**
 * The operational lifecycle of field work: campaign → assignment → visit → response.
 *
 * Four small state machines rather than one workflow engine. Each vocabulary is the smallest that
 * matches something the product actually does, and every transition rule here is also a database
 * constraint — these functions exist so a user gets a sentence, not so the rule lives only here.
 */

/* ---------------------------------------------------------------------------------------------
 * Campaign
 * ------------------------------------------------------------------------------------------ */

/**
 * A `SurveyCampaign` is the operational container that connects a project, a published survey
 * version, a set of assignments and their progress. It is what a coordinator opens and closes; it
 * is not a scheduler, and it holds no routing or optimisation of any kind.
 */
export const CAMPAIGN_STATUSES = ["DRAFT", "ACTIVE", "CLOSED"] as const;
export const campaignStatusSchema = z.enum(CAMPAIGN_STATUSES);
export type CampaignStatus = z.infer<typeof campaignStatusSchema>;

/* Words: `vocabulary.campaignStatus.*` in `@eia/i18n`. */

/**
 * Why a campaign cannot be activated, as a code a surface can translate.
 *
 * The message below is developer-facing — it reaches logs and tests. A reader gets a sentence
 * from the message catalogue, chosen by this code: ADR-025's rule is that a stored or thrown
 * value is never rendered, only a label for it. Before this code existed the English message
 * was shown verbatim on a Spanish screen.
 */
export type CampaignNotActivatableReason =
  "CLOSED" | "SURVEY_VERSION_NOT_PUBLISHED" | "NO_ASSIGNMENTS" | "ANOTHER_ACTIVE_FOR_INSTRUMENT";

export class CampaignNotActivatable extends InvalidInput {
  readonly reasonCode: CampaignNotActivatableReason;

  constructor(reasonCode: CampaignNotActivatableReason, reason: string) {
    super(`this campaign cannot be activated: ${reason}`);
    this.name = "CampaignNotActivatable";
    this.reasonCode = reasonCode;
  }
}

/**
 * Everything that must hold before technicians can be sent out.
 *
 * The offline check is the one that closes D-020: a project whose policy requires offline capture
 * cannot activate a campaign on a channel that has no offline support, and the native web channel
 * has none. It fails here, at activation, rather than in a valley with no signal.
 */
export function assertCampaignActivatable(input: {
  readonly status: CampaignStatus;
  readonly surveyVersionStatus: SurveyVersionStatus;
  readonly assignmentCount: number;
  readonly captureChannel: CaptureChannel;
  readonly offlineMode: FieldOfflineMode;
  /**
   * The name of another campaign already running **the same questionnaire** in this project.
   *
   * One current operation per *instrument*, not per project (ADR-026 as amended, 10 dic 2026).
   * Two campaigns over the same sheet would give a technician's phone two answers to «what am I
   * working on» and the analytics two denominators for the same corridor; three different sheets
   * do neither, and a study that uses three of them must be able to run all three.
   *
   * Resolved by the caller, which holds the project, and checked again by the database trigger
   * `app.survey_campaign_one_active_per_instrument`.
   */
  readonly otherActiveForSameInstrument?: string | null | undefined;
}): void {
  if (input.status === "CLOSED") {
    throw new CampaignNotActivatable("CLOSED", "it is closed; a closed campaign is not reopened");
  }
  if (input.surveyVersionStatus !== "PUBLISHED") {
    throw new CampaignNotActivatable(
      "SURVEY_VERSION_NOT_PUBLISHED",
      `its survey version is ${input.surveyVersionStatus}; answers may only be captured against a ` +
        "published version, because a draft can still change under them",
    );
  }
  const clash = input.otherActiveForSameInstrument ?? null;
  if (clash !== null) {
    throw new CampaignNotActivatable(
      "ANOTHER_ACTIVE_FOR_INSTRUMENT",
      `this project already has an active campaign for the same questionnaire («${clash}»); ` +
        "close it before activating another, so the operation that ran keeps its own record",
    );
  }
  if (input.assignmentCount < 1) {
    throw new CampaignNotActivatable(
      "NO_ASSIGNMENTS",
      "it has no assignments, so nobody has been asked to do anything",
    );
  }
  // Throws OfflineCaptureUnsupported, which is the specific, actionable error.
  assertCaptureChannelSatisfiesOfflineMode(input.captureChannel, input.offlineMode);
}

export class CampaignNotClosable extends InvalidInput {
  constructor(reason: string) {
    super(`this campaign cannot be closed: ${reason}`);
    this.name = "CampaignNotClosable";
  }
}

/**
 * Closing is how a campaign stops being the current operation without losing what it did.
 *
 * It is the transition that makes the alternative unnecessary. When the parcels a campaign should
 * cover change after technicians have already been out, the honest move is to close what happened
 * and open what is now intended — never to rewrite yesterday's operation so today's plan matches
 * it (ADR-026). So closing deletes nothing, cancels nothing and touches no response: a closed
 * campaign keeps every assignment, visit and submitted answer it ever had.
 *
 * Only two states are refusable. A campaign that is already closed is a no-op the caller should
 * know about rather than repeat, and a `DRAFT` has nothing to close — it was never in the field,
 * so what it needs is to be activated or left alone.
 */
export function assertCampaignClosable(input: { readonly status: CampaignStatus }): void {
  if (input.status === "CLOSED") {
    throw new CampaignNotClosable("it is already closed");
  }
  if (input.status === "DRAFT") {
    throw new CampaignNotClosable(
      "it was never activated; a draft has no field work to close, and closing one would record " +
        "an operation that did not happen",
    );
  }
}

/* ---------------------------------------------------------------------------------------------
 * Assignment
 * ------------------------------------------------------------------------------------------ */

/**
 * A `FieldAssignment` is one technician being asked to survey one parcel for one campaign.
 *
 * It targets a **Parcel** directly. There is no polymorphic target table: this product surveys
 * parcels today, and a future project that surveys something else will add that target when it
 * exists, rather than paying for a join and a discriminator now to support a shape nobody has
 * described.
 *
 * The parcel is referenced by UUID. `parcel_code` stays the visible business identifier, and no
 * assignment is ever addressed by an owner's name.
 */
export const ASSIGNMENT_STATUSES = ["PENDING", "IN_PROGRESS", "COMPLETED", "CANCELLED"] as const;
export const assignmentStatusSchema = z.enum(ASSIGNMENT_STATUSES);
export type AssignmentStatus = z.infer<typeof assignmentStatusSchema>;

/**
 * The glyph beside a status, which is the same mark in every language and is what keeps the state
 * legible without colour. The words are `vocabulary.assignmentStatus.*`.
 */
export const ASSIGNMENT_STATUS_PRESENTATION: Readonly<Record<AssignmentStatus, { glyph: string }>> =
  {
    PENDING: { glyph: "○" },
    IN_PROGRESS: { glyph: "◐" },
    COMPLETED: { glyph: "✓" },
    CANCELLED: { glyph: "—" },
  };

const ASSIGNMENT_TRANSITIONS: Readonly<Record<AssignmentStatus, ReadonlyArray<AssignmentStatus>>> =
  {
    PENDING: ["IN_PROGRESS", "CANCELLED"],
    IN_PROGRESS: ["COMPLETED", "CANCELLED"],
    COMPLETED: [],
    CANCELLED: [],
  };

export class InvalidAssignmentTransition extends InvalidInput {
  constructor(from: AssignmentStatus, to: AssignmentStatus) {
    super(`an assignment cannot move from ${from} to ${to}`);
    this.name = "InvalidAssignmentTransition";
  }
}

export function canTransitionAssignment(from: AssignmentStatus, to: AssignmentStatus): boolean {
  return ASSIGNMENT_TRANSITIONS[from].includes(to);
}

export function assertAssignmentTransition(from: AssignmentStatus, to: AssignmentStatus): void {
  if (!canTransitionAssignment(from, to)) throw new InvalidAssignmentTransition(from, to);
}

export class AssignmentNotReassignable extends InvalidInput {
  constructor(reason: string) {
    super(`this assignment cannot be moved to another technician: ${reason}`);
    this.name = "AssignmentNotReassignable";
  }
}

/**
 * Who is sent to a parcel may change — until somebody has been.
 *
 * Reassigning is a **planning** act, and it stops being one the moment work exists: a visit, a
 * response, or a photograph is a statement one person made about one parcel at one time, and
 * moving the assignment underneath it would attribute their work to somebody who never went
 * there. The record would still hold who captured it, but every surface that reads an
 * assignment's assignee — the field inbox, a technician's own list, the progress counts — would
 * answer with the wrong person.
 *
 * Work already captured has a route, and this is not it: a response that is wrong is corrected
 * by a **revisit** (ADR-038), which is a new assignment with its own technician and an explicit
 * relation to what it replaces. So the refusal here is not a dead end; it names the door.
 *
 * A correction assignment is refused for a narrower reason: it exists to be captured by whoever
 * the correction named, and silently handing it to somebody else would make the lineage say
 * something nobody decided. Cancel it and request another.
 */
export function assertAssignmentReassignable(facts: {
  readonly status: AssignmentStatus;
  readonly hasVisit: boolean;
  readonly hasInstance: boolean;
  readonly hasMedia: boolean;
  readonly isCorrection: boolean;
}): void {
  if (facts.status === "CANCELLED") {
    throw new AssignmentNotReassignable("it is cancelled; assign the parcel again instead");
  }
  if (facts.status === "COMPLETED") {
    throw new AssignmentNotReassignable(
      "it is completed; a response that needs changing is corrected by a revisit, which is a " +
        "new assignment with its own technician",
    );
  }
  if (facts.isCorrection) {
    throw new AssignmentNotReassignable(
      "it is a correction revisit, and who performs a correction is part of what was requested; " +
        "cancel the request and make another",
    );
  }
  if (facts.hasVisit || facts.hasInstance || facts.hasMedia) {
    throw new AssignmentNotReassignable(
      "work has already been captured against it, and moving it would attribute that work to " +
        "somebody who did not do it",
    );
  }
}

export class AssignmentNotReleasable extends InvalidInput {
  constructor(reason: string) {
    super(`this assignment cannot be released: ${reason}`);
    this.name = "AssignmentNotReleasable";
  }
}

/**
 * A parcel handed to the wrong person can be moved; a parcel handed out **by mistake** has had
 * nowhere to go back to (TD-169).
 *
 * `assertAssignmentReassignable` answers *may this change hands?* and the product has offered only
 * that. The missing question is *may this stop being anybody's?* — which an operator needs after a
 * rehearsal, after assigning the wrong parcel, and before handing a project over to somebody who is
 * to make the first assignment themselves.
 *
 * ## It is a separate predicate, not a flag
 *
 * The refusals coincide today and the **reasons do not**, so collapsing them would make one of the
 * two explanations wrong wherever they diverge. Moving a sheet with a response would attribute one
 * person's work to another; releasing it would leave that response attached to an assignment nobody
 * holds. The first is about attribution, the second about orphaning, and a reader of the refusal is
 * entitled to the one that applies.
 *
 * ## What it refuses, and why each one
 *
 * - **A visit, a response or a photograph.** Field work exists against this row. Releasing is a
 *   planning act and this has stopped being planning (invariant 9). The route for a response that
 *   is wrong is a revisit (ADR-038), which is a new assignment — never the quiet disappearance of
 *   the one that holds the answers.
 * - **`COMPLETED`.** The same, at the level of the whole sheet.
 * - **`CANCELLED`.** It is already nobody's. Saying so is more useful than reporting success for an
 *   act that wrote nothing.
 * - **A correction revisit.** Who performs a correction is part of what was requested, so it is
 *   withdrawn by cancelling the request (ADR-038) and not by releasing the assignment underneath
 *   it, which would leave the request pointing at nothing.
 *
 * What it deliberately does **not** refuse is a `PENDING` or `IN_PROGRESS` row with no capture
 * against it. `IN_PROGRESS` without a visit means the device has acknowledged the work and nobody
 * has knocked on a door yet; keeping that hostage was the rehearsal's actual failure.
 */
export function assertAssignmentReleasable(facts: {
  readonly status: AssignmentStatus;
  readonly hasVisit: boolean;
  readonly hasInstance: boolean;
  readonly hasMedia: boolean;
  readonly isCorrection: boolean;
}): void {
  if (facts.status === "CANCELLED") {
    throw new AssignmentNotReleasable("it is already cancelled, so the parcel is nobody's");
  }
  if (facts.status === "COMPLETED") {
    throw new AssignmentNotReleasable(
      "it is completed; a response that needs changing is corrected by a revisit, which is a " +
        "new assignment, and releasing this one would leave that response with no holder",
    );
  }
  if (facts.isCorrection) {
    throw new AssignmentNotReleasable(
      "it is a correction revisit, and who performs a correction is part of what was requested; " +
        "cancel the request instead, which withdraws the revisit with it",
    );
  }
  if (facts.hasVisit || facts.hasInstance || facts.hasMedia) {
    throw new AssignmentNotReleasable(
      "work has already been captured against it, and releasing it would leave that work " +
        "attached to an assignment nobody holds",
    );
  }
}

/* ---------------------------------------------------------------------------------------------
 * Visit
 * ------------------------------------------------------------------------------------------ */

export const VISIT_STATUSES = ["IN_PROGRESS", "COMPLETED"] as const;
export const visitStatusSchema = z.enum(VISIT_STATUSES);
export type VisitStatus = z.infer<typeof visitStatusSchema>;

/* Words: `vocabulary.visitStatus.*` in `@eia/i18n`. */

/**
 * Geolocation captured by the browser, when the technician allows it.
 *
 * Two timestamps, on purpose. A visit's `started_at` and `completed_at` are **server** time,
 * because they are the workflow's record of when work happened and a device clock is not
 * authoritative. The location's own `capturedAt` is the browser's, because it describes when that
 * reading was taken — a different fact, which may legitimately differ from either.
 *
 * Coordinates are validated rather than trusted: a client can send anything.
 */
export const visitLocationSchema = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    /** Metres, as the Geolocation API reports it. Zero or negative would be meaningless. */
    accuracyM: z.number().positive().max(100_000).nullable(),
    capturedAt: z.date(),
  })
  .strict();
export type VisitLocation = z.infer<typeof visitLocationSchema>;

/** Why a visit has no location. Recorded truthfully; never fabricated. */
export const LOCATION_OUTCOMES = ["captured", "denied", "unavailable", "not_attempted"] as const;
export const locationOutcomeSchema = z.enum(LOCATION_OUTCOMES);
export type LocationOutcome = z.infer<typeof locationOutcomeSchema>;

/* Words: `vocabulary.locationOutcome.*` in `@eia/i18n`. */

/* ---------------------------------------------------------------------------------------------
 * Survey instance
 * ------------------------------------------------------------------------------------------ */

/**
 * One response: a technician's answers to one survey version for one assignment.
 *
 * `IN_PROGRESS` is a draft the technician owns and may keep editing. `SUBMITTED` is final for
 * them: after it, the technician cannot silently change an answer, because a corrected answer that
 * looks like the original is the one thing a study cannot recover from.
 *
 * Correction is deliberately **not** implemented here. When it arrives it will be a reviewed
 * workflow that records who changed what and why — not a row edit, and not a status this slice
 * quietly leaves open.
 */
export const INSTANCE_STATUSES = ["IN_PROGRESS", "SUBMITTED"] as const;
export const instanceStatusSchema = z.enum(INSTANCE_STATUSES);
export type InstanceStatus = z.infer<typeof instanceStatusSchema>;

/* Words: `vocabulary.instanceStatus.*` in `@eia/i18n`. */

export class InstanceAlreadySubmitted extends InvalidInput {
  constructor(readonly instanceId: string) {
    super(
      "this survey has already been submitted; a submitted response is not edited in place, so " +
        "that a correction can never be mistaken for the original answer",
    );
    this.name = "InstanceAlreadySubmitted";
  }
}

/**
 * A different interview arrived for a response somebody has already filed.
 *
 * Distinct from `InstanceAlreadySubmitted`, which answers *you cannot edit this*. This one answers
 * *somebody else already answered this, and what you are sending disagrees with it* — two devices
 * holding the same assignment, both capturing offline, both syncing. It is not the second
 * technician's mistake and their work is not discarded: the device keeps the capture, marks it for
 * review, and a coordinator decides, because correcting a filed response is a correction
 * assignment (ADR-038) rather than whichever phone found signal last.
 */
export class SurveyAlreadySubmittedElsewhere extends InvalidInput {
  constructor(readonly instanceId: string) {
    super(
      "this response was already submitted with different answers, so this capture has not been " +
        "stored; the answers already accepted are never overwritten and this one is kept on the " +
        "device for a coordinator to review",
    );
    this.name = "SurveyAlreadySubmittedElsewhere";
  }
}

/** Guard for every mutation a technician can attempt on a response. */
export function assertInstanceEditable(status: InstanceStatus, instanceId: string): void {
  if (status === "SUBMITTED") throw new InstanceAlreadySubmitted(instanceId);
}

/* ---------------------------------------------------------------------------------------------
 * Progress
 * ------------------------------------------------------------------------------------------ */

export interface CampaignProgress {
  readonly total: number;
  readonly pending: number;
  readonly inProgress: number;
  readonly completed: number;
  readonly cancelled: number;
  /** Completed ÷ (total − cancelled), 0–1. Null when nothing is assignable. */
  readonly completionRatio: number | null;
}

/**
 * Progress is counted, not stored. A denormalised counter is a second truth that drifts the first
 * time a row is updated outside the one use-case that maintains it.
 */
export function campaignProgress(
  counts: Readonly<Record<AssignmentStatus, number>>,
): CampaignProgress {
  const total = ASSIGNMENT_STATUSES.reduce((sum, status) => sum + counts[status], 0);
  const assignable = total - counts.CANCELLED;
  return {
    total,
    pending: counts.PENDING,
    inProgress: counts.IN_PROGRESS,
    completed: counts.COMPLETED,
    cancelled: counts.CANCELLED,
    completionRatio: assignable > 0 ? counts.COMPLETED / assignable : null,
  };
}
