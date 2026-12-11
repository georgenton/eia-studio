import type { CommandOutcome, LocalSurveyState } from "@eia/field-sync-contract";
import { LOCAL_SURVEY_STATES } from "@eia/field-sync-contract";
import { describe, expect, it } from "vitest";

import {
  canApply,
  InvalidSurveyTransition,
  isLocallyEditable,
  isPendingSync,
  nextSurveyState,
  stateForOutcome,
} from "../src/core/survey-state";

describe("the local survey state machine", () => {
  it("a survey sent on the device is not a survey the server has", () => {
    const sent = nextSurveyState("DRAFT", { kind: "submitted_locally" });
    expect(sent).toBe("READY_TO_SYNC");
    expect(isPendingSync(sent)).toBe(true);
    expect(nextSurveyState(sent, { kind: "sync_acknowledged" })).toBe("SYNCED");
  });

  it("refuses to edit a survey the technician already sent", () => {
    expect(isLocallyEditable("READY_TO_SYNC")).toBe(false);
    expect(isLocallyEditable("SYNCING")).toBe(false);
    expect(isLocallyEditable("SYNCED")).toBe(false);
    expect(() => nextSurveyState("READY_TO_SYNC", { kind: "edited" })).toThrow(
      InvalidSurveyTransition,
    );
  });

  it("lets a technician fix a survey the server refused", () => {
    // A rejected command is the one case where reopening is right: the work never landed.
    expect(isLocallyEditable("SYNC_ERROR")).toBe(true);
    expect(nextSurveyState("SYNC_ERROR", { kind: "edited" })).toBe("DRAFT");
  });

  it("never leaves a conflicted survey", () => {
    for (const state of LOCAL_SURVEY_STATES) {
      if (state === "CONFLICT") {
        expect(canApply(state, "edited")).toBe(false);
        expect(canApply(state, "sync_started")).toBe(false);
      }
    }
  });

  it("only a state that was actually sent can become SYNCED", () => {
    expect(nextSurveyState("READY_TO_SYNC", { kind: "sync_acknowledged" })).toBe("SYNCED");
    expect(nextSurveyState("SYNCING", { kind: "sync_acknowledged" })).toBe("SYNCED");
    expect(() => nextSurveyState("DRAFT", { kind: "sync_acknowledged" })).toThrow();
  });
});

describe("what each server outcome does to a local survey", () => {
  const cases: ReadonlyArray<
    [CommandOutcome, "IN_PROGRESS" | "SUBMITTED" | null, LocalSurveyState]
  > = [
    ["applied", "SUBMITTED", "SYNCED"],
    ["duplicate", "SUBMITTED", "SYNCED"],
    // The server made no statement and our intent was obsolete. Owed work, not delivered work.
    ["superseded", null, "SYNC_ERROR"],
    ["conflict", null, "CONFLICT"],
    ["rejected", null, "SYNC_ERROR"],
  ];

  for (const [outcome, status, expected] of cases) {
    it(`a submit that comes back ${outcome} → ${expected}`, () => {
      expect(
        stateForOutcome("READY_TO_SYNC", {
          commandType: "survey.submit",
          outcome,
          instanceStatus: status,
        }),
      ).toBe(expected);
    });
  }

  it("does not move a survey that is already settled", () => {
    const ack = {
      commandType: "survey.submit",
      outcome: "applied",
      instanceStatus: "SUBMITTED",
    } as const;
    expect(stateForOutcome("SYNCED", ack)).toBe("SYNCED");
    expect(stateForOutcome("CONFLICT", ack)).toBe("CONFLICT");
  });
});

/*
 * The defect an independent review reproduced against SQLite with these very functions, and the
 * reason this file now describes a command rather than an outcome.
 */
describe("a draft the server accepted does not mean the survey was delivered", () => {
  const draftApplied = {
    commandType: "survey.upsert_draft",
    outcome: "applied",
    instanceStatus: "IN_PROGRESS",
  } as const;
  const submitRejected = {
    commandType: "survey.submit",
    outcome: "rejected",
    instanceStatus: null,
  } as const;

  it("the exact sequence that showed a rejected survey as sent", () => {
    // A survey the technician has sent, waiting in the outbox with two commands behind it.
    let state: LocalSurveyState = "READY_TO_SYNC";

    // The draft (an older revision) is acknowledged first. It carries the server's ids, and that
    // is all it carries: the server says the instance is still IN_PROGRESS.
    state = stateForOutcome(state, draftApplied);
    expect(state).toBe("READY_TO_SYNC");
    expect(isPendingSync(state)).toBe(true);

    // Then the submission itself is refused. Before the fix the survey was already SYNCED, which
    // is terminal, so this did nothing and the technician was shown a delivered survey.
    state = stateForOutcome(state, submitRejected);
    expect(state).toBe("SYNC_ERROR");
    expect(isPendingSync(state)).toBe(true);
    expect(isLocallyEditable(state)).toBe(true);
  });

  it("a draft never settles a survey, whatever the server did with it", () => {
    for (const outcome of ["applied", "duplicate", "superseded"] as const) {
      expect(
        stateForOutcome("READY_TO_SYNC", {
          commandType: "survey.upsert_draft",
          outcome,
          instanceStatus: "IN_PROGRESS",
        }),
      ).toBe("READY_TO_SYNC");
    }
  });

  it("a draft whose reply says the instance is submitted is unambiguous reconciliation", () => {
    // The submit was accepted on an earlier sync and this is the replay behind it. The server's
    // statement is what counts, not which command we happened to be holding.
    expect(
      stateForOutcome("READY_TO_SYNC", {
        commandType: "survey.upsert_draft",
        outcome: "duplicate",
        instanceStatus: "SUBMITTED",
      }),
    ).toBe("SYNCED");
  });

  it("a submit whose reply says the instance is still in progress is not delivered", () => {
    expect(
      stateForOutcome("READY_TO_SYNC", {
        commandType: "survey.submit",
        outcome: "applied",
        instanceStatus: "IN_PROGRESS",
      }),
    ).toBe("READY_TO_SYNC");
  });

  it("a rejection a second time keeps the survey correctable rather than settling it", () => {
    const afterFirst = stateForOutcome("READY_TO_SYNC", submitRejected);
    expect(stateForOutcome(afterFirst, submitRejected)).toBe("SYNC_ERROR");
    // And a valid submission afterwards does settle it, which is the recovery path.
    expect(
      stateForOutcome(afterFirst, {
        commandType: "survey.submit",
        outcome: "applied",
        instanceStatus: "SUBMITTED",
      }),
    ).toBe("SYNCED");
  });
});
