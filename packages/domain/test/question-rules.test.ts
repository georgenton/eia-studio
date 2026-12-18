import { describe, expect, it } from "vitest";

import {
  assertAuthoredVersionPublishable,
  assertSubmissionComplete,
  DEFAULT_CONSTRAINTS,
  isApplicable,
  isInactiveQuestionLocked,
  reviewSubmission,
  toggleMultiChoiceOption,
  type AnswerInput,
  type AuthoredQuestion,
  type ReviewableQuestion,
} from "../src/index";

const options = (codes: ReadonlyArray<string>) =>
  codes.map((code, ordinal) => ({ code, label: code, ordinal }));

const question = (overrides: Partial<ReviewableQuestion> = {}): ReviewableQuestion => ({
  code: "choice",
  ordinal: 0,
  type: "MULTI_CHOICE",
  prompt: "Options",
  helpText: null,
  required: false,
  sensitivity: "NON_PERSONAL",
  options: options(["positive", "negative", "none"]),
  constraints: { ...DEFAULT_CONSTRAINTS, exclusiveOptionCodes: ["none"] },
  ...overrides,
});

describe("exclusive alternatives", () => {
  it("keeps ordinary alternatives combinable and toggles them independently", () => {
    expect(toggleMultiChoiceOption(["positive"], "negative", ["none"])).toEqual([
      "positive",
      "negative",
    ]);
    expect(toggleMultiChoiceOption(["positive", "negative"], "positive", ["none"])).toEqual([
      "negative",
    ]);
  });

  it("replaces ordinary choices with the exclusive one and clears it when an ordinary one is chosen", () => {
    expect(toggleMultiChoiceOption(["positive", "negative"], "none", ["none"])).toEqual(["none"]);
    expect(toggleMultiChoiceOption(["none"], "negative", ["none"])).toEqual(["negative"]);
    expect(toggleMultiChoiceOption(["none"], "none", ["none"])).toEqual([]);
  });

  it("refuses a contradictory payload at the server validation boundary", () => {
    const input = new Map<string, AnswerInput>([
      ["choice", { kind: "options", optionCodes: ["positive", "none"] }],
    ]);
    expect(reviewSubmission([question()], input)).toEqual([
      { questionCode: "choice", code: "exclusive_option", params: { option: "none" } },
    ]);
    expect(() => assertSubmissionComplete([question()], input)).toThrow();
  });

  it.each([["positive", "negative"], ["none"]])("accepts %j", (...codes) => {
    const input = new Map<string, AnswerInput>([
      ["choice", { kind: "options", optionCodes: codes }],
    ]);
    expect(reviewSubmission([question()], input)).toEqual([]);
  });

  it("keeps the validation of old questionnaires unchanged", () => {
    const old = question({ constraints: null });
    const input = new Map<string, AnswerInput>([
      ["choice", { kind: "options", optionCodes: ["positive", "none"] }],
    ]);
    expect(reviewSubmission([old], input)).toEqual([]);
  });
});

describe("an explicitly locked question that does not apply", () => {
  const detail = question({
    code: "detail",
    type: "SHORT_TEXT",
    options: [],
    required: true,
    constraints: { ...DEFAULT_CONSTRAINTS, maxLength: 5 },
    appliesWhen: {
      whenQuestionCode: "changed",
      anyOfOptionCodes: ["yes"],
      disableWhenNotApplicable: true,
    },
  });
  const control = question({
    code: "changed",
    type: "SINGLE_CHOICE",
    options: options(["yes", "no"]),
    constraints: null,
  });

  it("locks on No and unlocks on Yes without changing the saved text", () => {
    const answers = new Map<string, AnswerInput>([
      ["changed", { kind: "option", optionCode: "no" }],
      ["detail", { kind: "text", value: "Written earlier" }],
    ]);
    expect(isApplicable(detail, answers)).toBe(false);
    expect(isInactiveQuestionLocked(detail, isApplicable(detail, answers))).toBe(true);
    expect(reviewSubmission([control, detail], answers)).toEqual([]);
    expect(answers.get("detail")).toEqual({ kind: "text", value: "Written earlier" });
    answers.set("changed", { kind: "option", optionCode: "yes" });
    expect(isInactiveQuestionLocked(detail, isApplicable(detail, answers))).toBe(false);
    expect(
      reviewSubmission([control, detail], answers).some((issue) => issue.code === "too_long"),
    ).toBe(true);
    expect(answers.get("detail")).toEqual({ kind: "text", value: "Written earlier" });
  });

  /*
   * The case acceptance found on 18 Dec 2026: nobody had answered the controller at all, and the
   * socioeconómica refused to be submitted over a field the form itself greys out.
   */
  it("does not apply while its controller is blank, and blocks nothing", () => {
    const answers = new Map<string, AnswerInput>();
    expect(isApplicable(detail, answers)).toBe(false);
    expect(isInactiveQuestionLocked(detail, isApplicable(detail, answers))).toBe(true);
    expect(reviewSubmission([control, detail], answers)).toEqual([]);
  });

  it("keeps the older contract applicable while its controller is blank", () => {
    /* No `disableWhenNotApplicable`: every questionnaire published before the lock existed. */
    const antiguo = question({
      code: "detail",
      type: "SHORT_TEXT",
      options: [],
      required: true,
      constraints: null,
      appliesWhen: { whenQuestionCode: "changed", anyOfOptionCodes: ["yes"] },
    });
    const answers = new Map<string, AnswerInput>();
    expect(isApplicable(antiguo, answers)).toBe(true);
    expect(
      reviewSubmission([control, antiguo], answers).some((issue) => issue.code === "required"),
    ).toBe(true);
  });

  it("does not demand an answer while inactive or count retained text as applicable evaluation", () => {
    const answers = new Map<string, AnswerInput>([
      ["changed", { kind: "option", optionCode: "no" }],
    ]);
    expect(reviewSubmission([control, detail], answers)).toEqual([]);
    answers.set("detail", { kind: "text", value: "Written earlier" });
    const other = question({
      code: "other",
      type: "SHORT_TEXT",
      options: [],
      constraints: null,
      countsAsEvaluation: true,
    });
    expect(
      reviewSubmission([control, { ...detail, countsAsEvaluation: true }, other], answers),
    ).toEqual([{ questionCode: "other", code: "evaluation_answer_missing", params: { count: 1 } }]);
  });

  it("preserves the editable behaviour of an older conditional definition", () => {
    const legacy = {
      ...detail,
      appliesWhen: { whenQuestionCode: "changed", anyOfOptionCodes: ["yes"] },
    };
    expect(isInactiveQuestionLocked(legacy, false)).toBe(false);
  });
});

describe("publishing an exclusive-choice rule", () => {
  const authored = (entry: ReviewableQuestion): AuthoredQuestion => ({
    ...entry,
    section: null,
    translations: {},
    options: entry.options.map((option) => ({ ...option, translations: {} })),
  });

  it("refuses a rule naming an option that the questionnaire does not offer", () => {
    expect(() =>
      assertAuthoredVersionPublishable({
        questions: [
          authored(
            question({
              constraints: { ...DEFAULT_CONSTRAINTS, exclusiveOptionCodes: ["absent"] },
            }),
          ),
        ],
      }),
    ).toThrow(/exclusive option/);
  });

  it("refuses a rule on a different question type or with duplicate option codes", () => {
    expect(() =>
      assertAuthoredVersionPublishable({
        questions: [authored(question({ type: "SINGLE_CHOICE" }))],
      }),
    ).toThrow(/not MULTI_CHOICE/);
    expect(() =>
      assertAuthoredVersionPublishable({
        questions: [
          authored(
            question({
              constraints: { ...DEFAULT_CONSTRAINTS, exclusiveOptionCodes: ["none", "none"] },
            }),
          ),
        ],
      }),
    ).toThrow(/repeats an exclusive option/);
  });
});
