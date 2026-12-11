import { type CommandOutcome, type LocalSurveyState } from "@eia/field-sync-contract";

/**
 * What a survey is doing on this device, and the one distinction the whole application exists to
 * keep honest: **`READY_TO_SYNC` is not `SYNCED`.**
 *
 * A technician who has pressed *Enviar* has finished their part; the server has not necessarily
 * heard about it, and may not for hours. Blurring those two is how field data quietly disappears —
 * somebody sees "enviada", closes the app, wipes the phone, and nobody knows until the tabulation
 * is short. So the vocabulary keeps them apart, the list screen shows which one a row is in, and
 * only a server acknowledgement moves a survey to `SYNCED`.
 *
 * Every transition is a pure function of the current state and one event, so the rules can be
 * tested on a laptop with no device, no database and no network.
 */
export type SurveyEvent =
  | { readonly kind: "edited" }
  | { readonly kind: "submitted_locally" }
  | { readonly kind: "sync_started" }
  | { readonly kind: "sync_acknowledged" }
  | { readonly kind: "sync_failed" }
  | { readonly kind: "conflict"; readonly reason: string };

const TRANSITIONS: Readonly<Record<LocalSurveyState, ReadonlyArray<SurveyEvent["kind"]>>> = {
  NOT_STARTED: ["edited"],
  DRAFT: ["edited", "submitted_locally", "sync_started", "sync_failed", "conflict"],
  // A locally submitted survey is **not** editable: `edited` is absent on purpose, and
  // `assertLocallyEditable` is what the screens ask before offering a field.
  READY_TO_SYNC: ["sync_started", "sync_acknowledged", "sync_failed", "conflict"],
  SYNCING: ["sync_acknowledged", "sync_failed", "conflict"],
  // Terminal for this wave. A correction is a reviewed workflow the domain does not have yet
  // (TD-060 territory), not a quiet reopen on a phone.
  SYNCED: [],
  SYNC_ERROR: ["sync_started", "sync_acknowledged", "conflict", "edited"],
  CONFLICT: [],
};

export class InvalidSurveyTransition extends Error {
  constructor(
    readonly from: LocalSurveyState,
    readonly event: SurveyEvent["kind"],
  ) {
    super(`a local survey cannot go from ${from} on ${event}`);
    this.name = "InvalidSurveyTransition";
  }
}

export function canApply(from: LocalSurveyState, event: SurveyEvent["kind"]): boolean {
  return TRANSITIONS[from].includes(event);
}

export function nextSurveyState(from: LocalSurveyState, event: SurveyEvent): LocalSurveyState {
  if (!canApply(from, event.kind)) throw new InvalidSurveyTransition(from, event.kind);
  switch (event.kind) {
    case "edited":
      return "DRAFT";
    case "submitted_locally":
      return "READY_TO_SYNC";
    case "sync_started":
      return "SYNCING";
    case "sync_acknowledged":
      // Only an acknowledgement produces SYNCED, and only from a state that was actually sent.
      return from === "SYNCING" || from === "READY_TO_SYNC" || from === "SYNC_ERROR"
        ? "SYNCED"
        : from;
    case "sync_failed":
      return "SYNC_ERROR";
    case "conflict":
      return "CONFLICT";
  }
}

/** Whether a screen may offer a field at all. The answer for a sent survey is no. */
export function isLocallyEditable(state: LocalSurveyState): boolean {
  return state === "NOT_STARTED" || state === "DRAFT" || state === "SYNC_ERROR";
}

/** Whether the outbox still owes the server something for this survey. */
export function isPendingSync(state: LocalSurveyState): boolean {
  return state === "READY_TO_SYNC" || state === "SYNCING" || state === "SYNC_ERROR";
}

/**
 * What the device learned about one command it sent, reduced to the three things that decide a
 * survey's fate: which command it was, what the server did with it, and what the server says the
 * instance **is** now.
 */
export interface SettledCommand {
  /** `survey.upsert_draft` or `survey.submit`. */
  readonly commandType: string;
  readonly outcome: CommandOutcome;
  /** The server's own statement about the instance, when it made one. */
  readonly instanceStatus: "IN_PROGRESS" | "SUBMITTED" | null;
}

const SUBMIT = "survey.submit";

/**
 * Map a settled command onto the local state machine.
 *
 * **A survey is delivered when the server says the instance is submitted, and at no other time.**
 * That sentence is the whole of this function, and it replaces an earlier version that read only
 * the outcome. Reading the outcome alone cost us the worst defect in this application so far: a
 * survey waiting in `READY_TO_SYNC` whose *draft* came back `applied` was acknowledged, went to
 * `SYNCED`, was stamped `synced_at` and stopped being editable — and when the `survey.submit`
 * behind it came back `rejected`, `SYNCED` is terminal, so nothing could move it. The technician
 * was shown a delivered survey the server had never accepted, with no way to correct it and no
 * reason on screen. An independent review reproduced it against SQLite with these functions.
 *
 * The acknowledgement a draft earns is the server's **ids**, which is what `applyResult` stores. It
 * is not an acknowledgement of the submission, because the server has not had the submission yet;
 * `instanceStatus` says `IN_PROGRESS` and means exactly that.
 *
 * `superseded` keeps its purpose — stop retrying what can never succeed — with one distinction.
 * For a draft it settles nothing and changes nothing, which is the ordinary case the protocol
 * describes: a draft that arrived behind its own submit. For a **submit** it means our intent was
 * obsolete and the server made no statement about what it holds, so the survey goes to
 * `SYNC_ERROR`: still owed, still editable, visible to the technician. Treating it as delivered
 * would be inferring a newer revision's delivery from an older revision's receipt.
 */
export function stateForOutcome(from: LocalSurveyState, settled: SettledCommand): LocalSurveyState {
  const acknowledge = (): LocalSurveyState =>
    canApply(from, "sync_acknowledged")
      ? nextSurveyState(from, { kind: "sync_acknowledged" })
      : from;
  const fail = (): LocalSurveyState => (canApply(from, "sync_failed") ? "SYNC_ERROR" : from);

  switch (settled.outcome) {
    case "rejected":
      return fail();
    case "conflict":
      return canApply(from, "conflict") ? "CONFLICT" : from;
    case "applied":
    case "duplicate":
    case "superseded":
      // The server's statement wins over which command we happened to send, in both directions: a
      // draft whose reply says SUBMITTED is unambiguous reconciliation (the submit was accepted
      // earlier and this is a replay), and a submit whose reply says IN_PROGRESS is the server
      // telling us it does not hold the submission, whatever we meant to do.
      if (settled.instanceStatus === "SUBMITTED") return acknowledge();
      if (settled.instanceStatus === "IN_PROGRESS") return from;
      // No statement. A draft settles nothing; an obsolete submit is owed work, not delivered work.
      if (settled.commandType !== SUBMIT) return from;
      return settled.outcome === "superseded" ? fail() : acknowledge();
  }
}
