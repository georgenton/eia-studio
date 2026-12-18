import type { AnswerView, SurveyQuestionView } from "@eia/application";
import {
  buildTerritoryIndex,
  isApplicable,
  reviewSubmission,
  type AnswerInput,
  type AnswerIssue,
  type ReviewableQuestion,
  type TerritoryCatalogue,
  type TerritoryIndex,
} from "@eia/domain";
import type { Translator } from "@eia/i18n";

/**
 * What the capture form holds while somebody is typing, and how that becomes an answer.
 *
 * ## Why a raw string lives beside the answer
 *
 * A technician who types `2,5` into a question that asks for a whole number has written something
 * meaningful: they meant two and a half, and the form has to tell them the sheet wants a whole
 * number **without taking their keystrokes away**. The old form did the opposite — an unparseable
 * number became `undefined` and the field blanked, so the correction a person was invited to make
 * had nothing left to correct.
 *
 * So the state is two maps. `answers` is what would be stored; `raw` is what was typed where the
 * two differ. A question with a raw value that does not parse has no answer and an issue, and the
 * input keeps showing the text.
 *
 * ## Why the review is the domain's
 *
 * `reviewSubmission` is the same function the phone runs and the server runs
 * (`packages/domain/src/field/review.ts`). This module adapts shapes and resolves message keys; it
 * decides nothing about whether an answer is acceptable, because a second opinion on that is a
 * second product.
 */

export type AnswerState = Record<string, AnswerView>;
export type RawState = Record<string, string>;

/** The view the read model gives, as the shape the domain reviews. */
export function toReviewable(question: SurveyQuestionView): ReviewableQuestion {
  return {
    code: question.code,
    ordinal: question.ordinal,
    type: question.type,
    prompt: question.prompt,
    helpText: question.helpText,
    required: question.required,
    sensitivity: question.sensitivity,
    section: question.section,
    constraints: question.constraints,
    appliesWhen: question.appliesWhen,
    catalog: question.catalog,
    countsAsEvaluation: question.countsAsEvaluation,
    options: question.options.map((option) => ({
      code: option.code,
      label: option.label,
      ordinal: option.ordinal,
    })),
  };
}

export function toAnswerMap(answers: AnswerState): ReadonlyMap<string, AnswerInput> {
  return new Map(Object.entries(answers) as ReadonlyArray<[string, AnswerInput]>);
}

/* ---------------------------------------------------------------------------------------------
 * numbers
 * ------------------------------------------------------------------------------------------ */

export interface ParsedNumber {
  readonly kind: "number" | "blank" | "unparseable";
  readonly value?: number;
}

/**
 * Read a number the way somebody writes one, and refuse the ones that cannot be read.
 *
 * `2,5` and `2.5` are the same quantity: whichever separator appears alone is the decimal one,
 * which is what a Spanish keyboard and an English one each produce for the same two and a half.
 *
 * When both appear, the **last** one is the decimal separator and the other must be grouping in
 * threes: `1.234,5` and `1,234.5` are both one thousand two hundred and thirty-four and a half.
 * A string whose grouping is not in threes — `1,23.5`, `12.34,5` — is refused rather than
 * straightened out, because a surveyed area that silently means a thousand times more than the
 * technician wrote is an error nobody downstream can catch.
 */
export function parseNumber(raw: string): ParsedNumber {
  const text = raw.trim();
  if (text === "") return { kind: "blank" };
  if (!/^[-+]?[\d.,]+$/.test(text)) return { kind: "unparseable" };

  const commas = (text.match(/,/g) ?? []).length;
  const dots = (text.match(/\./g) ?? []).length;
  let normalised = text;

  if (commas > 0 && dots > 0) {
    // Whichever appears last is the decimal separator; the other must be grouping, and grouping
    // only makes sense in threes. Anything else is ambiguous and refused.
    const lastComma = text.lastIndexOf(",");
    const lastDot = text.lastIndexOf(".");
    const decimal = lastComma > lastDot ? "," : ".";
    const grouping = decimal === "," ? "." : ",";
    const parts = text.split(decimal);
    if (parts.length !== 2) return { kind: "unparseable" };
    const whole = parts[0] ?? "";
    if (!new RegExp(`^[-+]?\\d{1,3}(\\${grouping}\\d{3})+$`).test(whole)) {
      return { kind: "unparseable" };
    }
    normalised = `${whole.split(grouping).join("")}.${parts[1] ?? ""}`;
  } else if (commas > 1 || dots > 1) {
    // Only grouping can repeat, and a number written as grouping alone has no decimals.
    const separator = commas > 1 ? "," : ".";
    if (!new RegExp(`^[-+]?\\d{1,3}(\\${separator}\\d{3})+$`).test(text)) {
      return { kind: "unparseable" };
    }
    normalised = text.split(separator).join("");
  } else {
    normalised = text.replace(",", ".");
  }

  const value = Number(normalised);
  if (!Number.isFinite(value)) return { kind: "unparseable" };
  return { kind: "number", value };
}

/** How a stored number is shown back, with the decimal comma this locale writes. */
export function formatNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 6, useGrouping: false }).format(
    value,
  );
}

/* ---------------------------------------------------------------------------------------------
 * issues
 * ------------------------------------------------------------------------------------------ */

export interface ResolvedIssue extends Omit<AnswerIssue, "code"> {
  /**
   * The rule that objected, or `server_refusal` when the objection came back from a save instead
   * of from this form's own review (matrix defect D16). The distinction matters for nothing but
   * honesty: the sentence shown is the one whoever objected wrote.
   */
  readonly code: AnswerIssue["code"] | "server_refusal";
  /** The question's own words, so the list reads as the sheet does. */
  readonly prompt: string;
  readonly section: string | null;
  readonly message: string;
}

/**
 * Every problem this questionnaire has, in the words of the reader's language.
 *
 * `raw` entries that do not parse are issues this form knows about and the domain cannot: the
 * domain is given answers, and an unparseable keystroke never became one.
 */
export function resolveIssues(
  questions: ReadonlyArray<SurveyQuestionView>,
  answers: AnswerState,
  raw: RawState,
  t: Translator,
  options: {
    readonly territory?: TerritoryIndex | null;
    readonly requireComplete?: boolean;
    /**
     * The project's civil date, sent down by the page. Omitted, the domain falls back to UTC's,
     * which is what made the review on screen disagree with the server for the last five hours of
     * every field day (matrix defect D1).
     */
    readonly today?: string;
  } = {},
): ReadonlyArray<ResolvedIssue> {
  const reviewable = questions.map(toReviewable);
  const byCode = new Map(questions.map((question) => [question.code, question]));
  const issues = [
    ...reviewSubmission(reviewable, toAnswerMap(answers), {
      territory: options.territory?.lookup ?? null,
      requireComplete: options.requireComplete ?? true,
      ...(options.today === undefined ? {} : { today: options.today }),
    }),
  ];

  for (const [code, text] of Object.entries(raw)) {
    const question = byCode.get(code);
    if (question === undefined) continue;
    if (question.type !== "INTEGER" && question.type !== "DECIMAL") continue;
    const parsed = parseNumber(text);
    if (parsed.kind === "unparseable") {
      issues.unshift({ questionCode: code, code: "expected_number" });
    }
  }

  const seen = new Set<string>();
  const resolved: ResolvedIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.questionCode}:${issue.code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const question = byCode.get(issue.questionCode);
    resolved.push({
      ...issue,
      prompt: question?.prompt ?? issue.questionCode,
      section: question?.section ?? null,
      message: messageFor(issue, byCode, t),
    });
  }
  return resolved;
}

function messageFor(
  issue: AnswerIssue,
  byCode: ReadonlyMap<string, SurveyQuestionView>,
  t: Translator,
): string {
  const params: Record<string, string> = {};
  for (const [name, value] of Object.entries(issue.params ?? {})) {
    /*
     * An issue names another question by code — the catalogue's parent, a pair's other half — and
     * the reader is owed its words. ADR-025: a stored value is never rendered; a label for it is.
     */
    params[name] =
      name === "parent" || name === "partner"
        ? (byCode.get(String(value))?.prompt ?? String(value))
        : String(value);
  }
  return t(`field.issue.${issue.code}` as Parameters<Translator>[0], params);
}

/* ---------------------------------------------------------------------------------------------
 * sections
 * ------------------------------------------------------------------------------------------ */

export interface FormSection {
  readonly key: string;
  readonly title: string | null;
  readonly questions: ReadonlyArray<SurveyQuestionView>;
}

/**
 * The sheet's own apartados, in the order it prints them.
 *
 * A run of questions under one heading, exactly as `sectionsOf` groups an authored definition —
 * a heading is presentation and nothing about an answer depends on it (ADR-037). Questions before
 * the first heading keep their place with no title rather than being moved under one.
 */
export function sectionsOf(
  questions: ReadonlyArray<SurveyQuestionView>,
): ReadonlyArray<FormSection> {
  const ordered = [...questions].sort((a, b) => a.ordinal - b.ordinal);
  const sections: Array<{ key: string; title: string | null; questions: SurveyQuestionView[] }> =
    [];
  for (const question of ordered) {
    const last = sections[sections.length - 1];
    if (last !== undefined && last.title === question.section) {
      last.questions.push(question);
      continue;
    }
    sections.push({
      key: `s${sections.length}`,
      title: question.section,
      questions: [question],
    });
  }
  return sections;
}

export interface SectionStatus {
  readonly answered: number;
  readonly total: number;
  readonly issues: number;
}

export function sectionStatus(
  section: FormSection,
  answers: AnswerState,
  issues: ReadonlyArray<ResolvedIssue>,
  questions: ReadonlyArray<SurveyQuestionView>,
): SectionStatus {
  const codes = new Set(section.questions.map((question) => question.code));
  const reviewable = questions.map(toReviewable);
  const answerMap = toAnswerMap(answers);
  const applicable = section.questions.filter((question) => {
    const definition = reviewable.find((entry) => entry.code === question.code);
    return definition === undefined || isApplicable(definition, answerMap);
  });
  const answered = applicable.filter((question) => hasAnswer(answers[question.code])).length;
  return {
    answered,
    total: applicable.length,
    issues: issues.filter((issue) => codes.has(issue.questionCode)).length,
  };
}

export function hasAnswer(answer: AnswerView | undefined): boolean {
  if (answer === undefined) return false;
  if (answer.kind === "text") return answer.value.trim().length !== 0;
  if (answer.kind === "options") return answer.optionCodes.length !== 0;
  return true;
}

/* ---------------------------------------------------------------------------------------------
 * territory
 * ------------------------------------------------------------------------------------------ */

export function territoryIndexOf(catalogue: TerritoryCatalogue | null): TerritoryIndex | null {
  return catalogue === null ? null : buildTerritoryIndex(catalogue);
}
