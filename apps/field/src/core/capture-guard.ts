import type { LocalAssignmentRow } from "../db/repo";

import { remoteCaptureOf } from "./parcel-cards";

/**
 * Whether this device may begin a **new** capture against an assignment.
 *
 * ## The defect this exists to close
 *
 * On a clean installation — or on any device that never captured the sheet — `listAssignments`
 * resolves the local survey state to `NOT_STARTED`, because there is no `local_survey` row. The
 * assignment screen read exactly that one fact (`hasLocalWork = localSurveyId !== null`) and
 * offered *Iniciar visita* and the three camera buttons. So a response already submitted from the
 * web could be captured again from a phone: a second visit, a second response, and a photograph
 * declared against a visit the server would refuse. An independent audit reproduced it.
 *
 * The server has always sent what it holds, and says why in its own words: *«a technician who
 * reinstalls the app, or who syncs from a second device, must not start a second visit or a second
 * response for work the server already holds»* (`packages/application/src/field/field-pack.ts`).
 * This is the device honouring that.
 *
 * ## What is refused, and what is deliberately not
 *
 * A **correction revisit** needs no exception, which is the part worth stating. ADR-038's
 * correction is its own assignment with its own response, so the pack carries it with no instance
 * of its own and the ordinary rule below admits it. The exception that is *not* written here is
 * the dangerous one: «allow it anyway when `correctsAssignmentId` is set» would also admit a
 * revisit that has already been captured, which is the same second response under a friendlier
 * name.
 *
 * Nothing here deletes, hides or overwrites anything. A refusal is a button that is not offered
 * and a sentence saying why; every draft, answer, command and photograph the device holds stays
 * exactly where it is.
 */
export const CAPTURE_REFUSALS = ["revoked", "already_submitted", "captured_elsewhere"] as const;
export type CaptureRefusal = (typeof CAPTURE_REFUSALS)[number];

export type CaptureDecision =
  | { readonly kind: "allowed" }
  /** The device already holds the capture; the screen offers *Continuar*, not *Iniciar*. */
  | { readonly kind: "under_way" }
  | { readonly kind: "refused"; readonly reason: CaptureRefusal };

/** The facts this decision rests on. A subset, so a test states them without a whole row. */
export type CaptureFacts = Pick<
  LocalAssignmentRow,
  "serverStatus" | "instanceId" | "instanceStatus" | "revokedAt" | "localSurveyId"
>;

export function mayStartCapture(row: CaptureFacts): CaptureDecision {
  // The server took the work away. What was captured against it stays on the phone and a person
  // settles it; nothing new is begun under a withdrawn assignment (ADR-028).
  if (row.revokedAt !== null) return { kind: "refused", reason: "revoked" };
  // This device's own capture. Not a refusal and not a new start: the screen continues it.
  if (row.localSurveyId !== null) return { kind: "under_way" };
  const remote = remoteCaptureOf(row);
  if (remote === "SUBMITTED_ELSEWHERE") return { kind: "refused", reason: "already_submitted" };
  if (remote === "DRAFT_ELSEWHERE") return { kind: "refused", reason: "captured_elsewhere" };
  return { kind: "allowed" };
}

/**
 * Whether a photograph may be taken as evidence of a **new** visit here.
 *
 * The same answer, and deliberately the same function: a photograph is evidence of a visit
 * (ADR-032), so «may I photograph this?» and «may I visit this?» are one question. A device that
 * refused the visit and allowed the camera would accumulate photographs with no visit to belong
 * to — `mediaHoldReason` already calls that `awaiting_visit`, and the server would refuse the
 * declaration of every one of them.
 *
 * `under_way` allows it: the visit exists on this device, which is exactly when a photograph has
 * something to be evidence of.
 */
export function mayPhotograph(row: CaptureFacts): CaptureDecision {
  const decision = mayStartCapture(row);
  return decision.kind === "refused" ? decision : { kind: "allowed" };
}

/** The sentence key for a refusal, so no screen prints the enum (ADR-025, invariant 13). */
export const CAPTURE_REFUSAL_COPY: Readonly<
  Record<CaptureRefusal, "captureRevoked" | "captureAlreadySubmitted" | "captureElsewhere">
> = {
  revoked: "captureRevoked",
  already_submitted: "captureAlreadySubmitted",
  captured_elsewhere: "captureElsewhere",
};
