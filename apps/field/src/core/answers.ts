import {
  reviewSubmission,
  type AnswerIssue,
  type ReviewableQuestion,
  type SurveyQuestionDefinition,
  type TerritoryIndex,
} from "@eia/domain/mobile";
import type { PackQuestion, WireAnswer } from "@eia/field-sync-contract";
import { formatDecimal, type Locale, type Translator } from "@eia/i18n";
import type { AnswerInput, QuestionType, QuestionSensitivity } from "@eia/domain/mobile";

import { fieldToday } from "./field-day";

/**
 * The device validates with the **server's own rules**, not with a second copy of them.
 *
 * `@eia/domain` is pure — zod and nothing else — so the functions that decide whether an answer
 * fits its question and whether a submission is complete run unchanged inside the React Native
 * bundle. That matters more offline than anywhere else: a technician four hours from a signal must
 * find out that a required question is empty *now*, and the answer they get must be the same
 * answer the server would give, or the survey bounces back after the drive home.
 */
export function toQuestionDefinition(question: PackQuestion): SurveyQuestionDefinition {
  return {
    code: question.code,
    ordinal: question.ordinal,
    type: question.type as QuestionType,
    prompt: question.prompt,
    helpText: question.helpText,
    required: question.required,
    sensitivity: question.sensitivity as QuestionSensitivity,
    options: question.options.map((option) => ({
      code: option.code,
      label: option.label,
      ordinal: option.ordinal,
    })),
  };
}

/**
 * The wire shape **is** the domain's input shape.
 *
 * This function is therefore the identity, and it stays as a named function rather than being
 * inlined because it is the single place the equivalence is asserted: if the two unions ever
 * diverge, this stops compiling here rather than failing on a phone.
 */
export function toAnswerInput(answer: WireAnswer): AnswerInput {
  return answer;
}

/*
 * ## What used to be here, and why it is gone
 *
 * `validateField`, `validateSubmission` and their `FieldIssue` shape: per-question validation and
 * a «gate in front of *Enviar*» that **nothing called** (matrix defect D14). The comment above
 * `validateSubmission` described it as the check that lets the device call a sheet submitted while
 * still in a valley, and a reader auditing this product would have believed it: the real gate is
 * `reviewAnswers` below, which the screen runs, plus `assertSubmissionComplete` where the
 * submission is actually formed.
 *
 * Dead code that documents a control nobody runs is worse than no code: it is an assurance with
 * nothing behind it. The rules themselves are the domain's and unchanged.
 */

/* ---------------------------------------------------------------------------------------------
 * the list a technician can work through
 * ------------------------------------------------------------------------------------------ */

/** The view the pack gives, as the shape the domain reviews (ADR-042). */
export function toReviewableQuestion(question: PackQuestion): ReviewableQuestion {
  return {
    ...toQuestionDefinition(question),
    section: question.section,
    constraints: question.constraints ?? null,
    appliesWhen: question.appliesWhen ?? null,
    catalog: question.catalog ?? null,
    countsAsEvaluation: question.countsAsEvaluation ?? false,
  };
}

export interface ReviewedIssue extends AnswerIssue {
  readonly prompt: string;
  readonly message: string;
}

/**
 * Everything this questionnaire still needs, in the technician's language.
 *
 * The rules are the domain's — the same function the browser and the server run — and the only
 * thing added here is what this screen knows and the domain cannot: a number the person typed that
 * cannot be read as one never became an answer, so the review would not have seen it.
 */
export function reviewAnswers(
  questions: ReadonlyArray<PackQuestion>,
  answers: Readonly<Record<string, WireAnswer>>,
  raw: Readonly<Record<string, string>>,
  t: Translator,
  territory: TerritoryIndex | null,
  /**
   * The reader's locale, for the **numbers inside** the messages (matrix defect D15).
   *
   * *«Como máximo 1234.5»* in an es-EC interface is the wrong number written the wrong way: the
   * product writes `1.234,5` everywhere else, and a bound printed with a point reads to a
   * technician as a different figure. Optional so the existing callers compile, and `es-EC` when
   * absent because that is the product's default locale.
   */
  locale: Locale = "es-EC",
): ReadonlyArray<ReviewedIssue> {
  const reviewable = questions.map(toReviewableQuestion);
  const byCode = new Map(questions.map((question) => [question.code, question]));
  const map = new Map<string, AnswerInput>();
  for (const [code, answer] of Object.entries(answers)) map.set(code, toAnswerInput(answer));

  const issues: AnswerIssue[] = [];
  for (const [code, text] of Object.entries(raw)) {
    const question = byCode.get(code);
    if (!question) continue;
    if (question.type !== "INTEGER" && question.type !== "DECIMAL") continue;
    if (text.trim() !== "" && map.get(code)?.kind !== "number") {
      issues.push({ questionCode: code, code: "expected_number" });
    }
  }
  /*
   * `today` is the **device's** civil date and not UTC's. Ecuador is UTC−5, so for the last five
   * hours of every field day `new Date().toISOString()` already reads tomorrow: the phone accepted
   * a visit dated tomorrow, said the sheet was complete, and the server refused it on arrival
   * (matrix defect D1). `fieldToday()` is the day **in the field**, which `DateField` was already
   * bounding by: the review and the control now answer the same question the same way.
   */
  issues.push(
    ...reviewSubmission(reviewable, map, {
      territory: territory?.lookup ?? null,
      today: fieldToday(),
    }),
  );

  const seen = new Set<string>();
  const out: ReviewedIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.questionCode}:${issue.code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const params: Record<string, string> = {};
    for (const [name, value] of Object.entries(issue.params ?? {})) {
      params[name] =
        /* `partner` beside `parent`: both name another question, and both are read as its words. */
        name === "parent" || name === "partner"
          ? (byCode.get(String(value))?.prompt ?? String(value))
          : typeof value === "number"
            ? // A figure inside a sentence is written the way this locale writes figures (D15).
              formatDecimal(locale, value, Number.isInteger(value) ? 0 : 2)
            : String(value);
    }
    out.push({
      ...issue,
      prompt: byCode.get(issue.questionCode)?.prompt ?? issue.questionCode,
      message: t(`field.issue.${issue.code}` as Parameters<Translator>[0], params),
    });
  }
  return out;
}
