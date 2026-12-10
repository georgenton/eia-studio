import {
  assertSubmissionComplete,
  reviewSubmission,
  validateAnswer,
  type AnswerIssue,
  type ReviewableQuestion,
  type SurveyQuestionDefinition,
  type TerritoryIndex,
} from "@eia/domain/mobile";
import type { PackQuestion, WireAnswer } from "@eia/field-sync-contract";
import type { Translator } from "@eia/i18n";
import type { AnswerInput, QuestionType, QuestionSensitivity } from "@eia/domain/mobile";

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

export interface FieldIssue {
  readonly questionCode: string;
  readonly message: string;
}

/** Per-question validation, for showing an error beside the field as it is typed. */
export function validateField(question: PackQuestion, answer: WireAnswer): FieldIssue | null {
  try {
    validateAnswer(toQuestionDefinition(question), toAnswerInput(answer));
    return null;
  } catch (error) {
    return { questionCode: question.code, message: messageOf(error) };
  }
}

/**
 * The gate in front of *Enviar en el dispositivo*.
 *
 * It runs the domain's `assertSubmissionComplete`, which is the same check the server runs on
 * arrival — required questions present, types right, choices drawn from the version's own options.
 * A survey that passes here is one the server will accept, which is what lets the device call it
 * submitted while still in a valley.
 */
export function validateSubmission(
  questions: ReadonlyArray<PackQuestion>,
  answers: Readonly<Record<string, WireAnswer>>,
): ReadonlyArray<FieldIssue> {
  const issues: FieldIssue[] = [];
  const definitions = questions.map(toQuestionDefinition);
  const map = new Map<string, AnswerInput>();
  for (const [code, answer] of Object.entries(answers)) map.set(code, toAnswerInput(answer));

  for (const definition of definitions) {
    const answer = map.get(definition.code);
    if (!answer) continue;
    try {
      validateAnswer(definition, answer);
    } catch (error) {
      issues.push({ questionCode: definition.code, message: messageOf(error) });
    }
  }
  if (issues.length > 0) return issues;

  try {
    assertSubmissionComplete(definitions, map);
  } catch (error) {
    issues.push({ questionCode: "*", message: messageOf(error) });
  }
  return issues;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Respuesta no válida.";
}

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
  issues.push(...reviewSubmission(reviewable, map, { territory: territory?.lookup ?? null }));

  const seen = new Set<string>();
  const out: ReviewedIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.questionCode}:${issue.code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const params: Record<string, string> = {};
    for (const [name, value] of Object.entries(issue.params ?? {})) {
      params[name] =
        name === "parent" ? (byCode.get(String(value))?.prompt ?? String(value)) : String(value);
    }
    out.push({
      ...issue,
      prompt: byCode.get(issue.questionCode)?.prompt ?? issue.questionCode,
      message: t(`field.issue.${issue.code}` as Parameters<Translator>[0], params),
    });
  }
  return out;
}
