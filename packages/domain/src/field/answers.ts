import { z } from "zod";

import { InvalidInput } from "../core/errors";
import { isChoiceQuestion, type QuestionType, type SurveyQuestionDefinition } from "./survey";
import { isRealDate, reviewSubmission, type ReviewOptions } from "./review";

/**
 * Typed answers (design v0.2 §05).
 *
 * ## Why not one JSONB blob
 *
 * A blob is quick to write and expensive for ever after. It cannot be constrained, so nothing
 * stops a number arriving where a date belongs; it cannot be indexed usefully, so the Social
 * slice's tabulation becomes a scan with casts; and a choice answer in a blob is a string that
 * nobody guarantees still exists as an option of that version. Every one of those costs is paid by
 * the next slice, which is exactly the slice this foundation exists for.
 *
 * So an answer is a row with **mutually exclusive typed columns**, and a multi-choice answer is
 * rows in a join table pointing at options of the *same* version. The database enforces the
 * exclusivity and the option ownership; this module is the same rule where the user can be told
 * about it.
 */
export const ANSWER_VALUE_COLUMNS = [
  "textValue",
  "numberValue",
  "booleanValue",
  "dateValue",
  "optionId",
] as const;

/** Which column a question type is allowed to fill. `MULTI_CHOICE` fills none: it uses the join. */
export const ANSWER_COLUMN_FOR_TYPE: Readonly<
  Record<QuestionType, (typeof ANSWER_VALUE_COLUMNS)[number] | null>
> = {
  SHORT_TEXT: "textValue",
  LONG_TEXT: "textValue",
  INTEGER: "numberValue",
  DECIMAL: "numberValue",
  BOOLEAN: "booleanValue",
  DATE: "dateValue",
  SINGLE_CHOICE: "optionId",
  MULTI_CHOICE: null,
};

/** What a caller submits for one question, before it becomes a row. */
export type AnswerInput =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "boolean"; readonly value: boolean }
  | { readonly kind: "date"; readonly value: string }
  | { readonly kind: "option"; readonly optionCode: string }
  | { readonly kind: "options"; readonly optionCodes: ReadonlyArray<string> }
  | { readonly kind: "blank" };

export const answerInputSchema: z.ZodType<AnswerInput> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), value: z.string().max(4000) }).strict(),
  z.object({ kind: z.literal("number"), value: z.number().finite() }).strict(),
  z.object({ kind: z.literal("boolean"), value: z.boolean() }).strict(),
  z.object({ kind: z.literal("date"), value: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(),
  z.object({ kind: z.literal("option"), optionCode: z.string().min(1).max(40) }).strict(),
  z
    .object({
      kind: z.literal("options"),
      optionCodes: z.array(z.string().min(1).max(40)).max(50),
    })
    .strict(),
  z.object({ kind: z.literal("blank") }).strict(),
]);

export class AnswerTypeMismatch extends InvalidInput {
  constructor(
    readonly questionCode: string,
    reason: string,
  ) {
    super(`answer to "${questionCode}" is not valid: ${reason}`);
    this.name = "AnswerTypeMismatch";
  }
}

export class RequiredAnswerMissing extends InvalidInput {
  constructor(readonly questionCodes: ReadonlyArray<string>) {
    super(`these required questions have no answer: ${questionCodes.join(", ")}`);
    this.name = "RequiredAnswerMissing";
  }
}

function isBlank(input: AnswerInput): boolean {
  if (input.kind === "blank") return true;
  if (input.kind === "text") return input.value.trim().length === 0;
  if (input.kind === "options") return input.optionCodes.length === 0;
  return false;
}

/**
 * Check one answer against the question that was actually asked.
 *
 * Type, and option membership: a `SINGLE_CHOICE` answer must name an option **of this question of
 * this version**, which is what stops a v2 option code being accepted against a v1 response.
 */
export function validateAnswer(question: SurveyQuestionDefinition, input: AnswerInput): void {
  if (isBlank(input)) return;

  const optionCodes = new Set(question.options.map((option) => option.code));

  switch (question.type) {
    case "SHORT_TEXT":
    case "LONG_TEXT":
      if (input.kind !== "text") {
        throw new AnswerTypeMismatch(question.code, `${question.type} expects text`);
      }
      if (question.type === "SHORT_TEXT" && input.value.length > 300) {
        throw new AnswerTypeMismatch(
          question.code,
          "a short text answer is at most 300 characters",
        );
      }
      return;

    case "INTEGER":
      if (input.kind !== "number") {
        throw new AnswerTypeMismatch(question.code, "INTEGER expects a number");
      }
      if (!Number.isInteger(input.value)) {
        throw new AnswerTypeMismatch(
          question.code,
          `INTEGER expects a whole number, got ${input.value}`,
        );
      }
      return;

    case "DECIMAL":
      if (input.kind !== "number") {
        throw new AnswerTypeMismatch(question.code, "DECIMAL expects a number");
      }
      return;

    case "BOOLEAN":
      if (input.kind !== "boolean") {
        throw new AnswerTypeMismatch(question.code, "BOOLEAN expects true or false");
      }
      return;

    case "DATE": {
      if (input.kind !== "date") {
        throw new AnswerTypeMismatch(question.code, "DATE expects an ISO date, YYYY-MM-DD");
      }
      // The same round-trip the review uses: 31 February parses, and rolls into March.
      if (!isRealDate(input.value)) {
        throw new AnswerTypeMismatch(question.code, `"${input.value}" is not a real date`);
      }
      return;
    }

    case "SINGLE_CHOICE":
      if (input.kind !== "option") {
        throw new AnswerTypeMismatch(question.code, "SINGLE_CHOICE expects exactly one option");
      }
      if (!optionCodes.has(input.optionCode)) {
        throw new AnswerTypeMismatch(
          question.code,
          `"${input.optionCode}" is not an option of this question in this survey version`,
        );
      }
      return;

    case "MULTI_CHOICE": {
      if (input.kind !== "options") {
        throw new AnswerTypeMismatch(question.code, "MULTI_CHOICE expects a list of options");
      }
      const seen = new Set<string>();
      for (const code of input.optionCodes) {
        if (!optionCodes.has(code)) {
          throw new AnswerTypeMismatch(
            question.code,
            `"${code}" is not an option of this question in this survey version`,
          );
        }
        if (seen.has(code)) {
          throw new AnswerTypeMismatch(question.code, `option "${code}" is selected twice`);
        }
        seen.add(code);
      }
      return;
    }
  }
}

/**
 * Validate a whole submission: every answer typed correctly, and every required question answered.
 *
 * Required-ness is checked **on submit**, not while drafting — a technician saving half a form
 * mid-visit is the normal case, and refusing that would push them to invent values. Answers to
 * questions that do not exist in this version are refused rather than dropped, because silently
 * discarding a technician's input is worse than telling them the form has moved on.
 */
export function assertSubmissionComplete(
  questions: ReadonlyArray<SurveyQuestionDefinition>,
  answers: ReadonlyMap<string, AnswerInput>,
  options: ReviewOptions = {},
): void {
  /*
   * One implementation of the rules, two shapes of answer.
   *
   * `reviewSubmission` lists every problem for a person to work through; this function turns that
   * list into the first exception a boundary can refuse with. They cannot drift apart, because
   * there is nothing here to drift: the checks all live there (`review.ts`).
   */
  const issues = reviewSubmission(questions, answers, options);
  if (issues.length === 0) return;

  const unknown = issues.find((issue) => issue.code === "unknown_question");
  if (unknown) {
    throw new AnswerTypeMismatch(
      unknown.questionCode,
      "this question does not exist in this survey version",
    );
  }

  const missing = issues
    .filter(
      (issue) =>
        issue.code === "required" ||
        issue.code === "required_blank" ||
        issue.code === "required_choice",
    )
    .map((issue) => issue.questionCode);

  const other = issues.find(
    (issue) =>
      issue.code !== "required" &&
      issue.code !== "required_blank" &&
      issue.code !== "required_choice",
  );
  if (other) throw new AnswerTypeMismatch(other.questionCode, other.code);

  if (missing.length > 0) throw new RequiredAnswerMissing(missing);
}

/** Which typed column a validated answer belongs in; `null` means the multi-choice join table. */
export function answerColumnFor(question: SurveyQuestionDefinition): string | null {
  return isChoiceQuestion(question.type) && question.type === "MULTI_CHOICE"
    ? null
    : ANSWER_COLUMN_FOR_TYPE[question.type];
}

/* ---------------------------------------------------------------------------------------------
 * Content identity — telling a retry apart from a different capture
 * ------------------------------------------------------------------------------------------ */

/**
 * A stable fingerprint of *what a set of answers says*, independent of how it travelled.
 *
 * It exists because the server could not previously tell two very different things apart. A phone
 * that loses the reply to `survey.submit` sends the same command again, and the right answer is
 * *yes, I already have that, nothing to do*. A **second device** capturing the same assignment
 * sends a different submission for an instance that is already submitted, and the right answer is
 * *no — somebody else already filed this interview, and yours says something else*. Both arrived
 * as "the instance is already SUBMITTED", so both were answered `applied`, and the second device's
 * answers were discarded while its screen said the survey had been delivered. An independent
 * review reproduced it with a price of 100 stored and 250 incoming.
 *
 * The distinction cannot rest on the phone's clock, its local revision number, or the command id:
 * a clock can be wrong, a revision counter is per-device and two devices both start at one, and a
 * reinstall mints new command ids for work that is unchanged. What can be compared is the content.
 *
 * Canonical means: only what would actually be stored (`writeAnswers` drops blanks, empty text and
 * empty option lists, so they are dropped here too), questions in code order, options in code
 * order, text trimmed, and numbers by value rather than by spelling — `100`, `100.0` and `1e2` are
 * the same price, and a column that returns `100.00` must not look like a different capture.
 */
export function canonicalAnswers(
  answers: ReadonlyMap<string, AnswerInput>,
): ReadonlyArray<readonly [string, string]> {
  const canonical: Array<readonly [string, string]> = [];
  for (const [code, answer] of answers) {
    switch (answer.kind) {
      case "blank":
        continue;
      case "text": {
        const value = answer.value.trim();
        if (value.length === 0) continue;
        canonical.push([code, `t:${value}`]);
        break;
      }
      case "number":
        // By value, not by spelling. `Number.prototype.toString` is the shortest round-trip form,
        // so every spelling of one quantity lands on one string.
        canonical.push([code, `n:${answer.value.toString()}`]);
        break;
      case "boolean":
        canonical.push([code, `b:${answer.value ? "1" : "0"}`]);
        break;
      case "date":
        canonical.push([code, `d:${answer.value}`]);
        break;
      case "option":
        canonical.push([code, `o:${answer.optionCode}`]);
        break;
      case "options": {
        if (answer.optionCodes.length === 0) continue;
        const codes = [...answer.optionCodes].sort();
        // JSON rather than a joined string: an option code is free text up to 40 characters, so a
        // code containing the separator would otherwise read as two codes.
        canonical.push([code, `m:${JSON.stringify(codes)}`]);
        break;
      }
    }
  }
  return canonical.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The canonical form as one string, for comparing or hashing.
 *
 * **Structured, not joined.** The first version wrote `code=value` pairs joined by newlines, with
 * the text of an answer embedded raw — so an answer containing a newline and `code=t:` serialized
 * exactly like a different set of answers to different questions, and the two were judged the same
 * interview. An independent review reproduced it on 11 December 2026.
 *
 * A separator that can occur inside the thing it separates is not a separator. `JSON.stringify`
 * escapes the delimiters it uses, so no answer can be spelled to look like the boundary between
 * two of them; it is also deterministic over an array, which is what lets this be compared.
 *
 * Nothing about *what counts as the same interview* changed: the pairs are still sorted by code,
 * text is still trimmed, numbers are still compared by value rather than spelling, a multiple
 * selection is still order-independent, blanks are still dropped, and the type prefixes still keep
 * a number apart from the text of that number.
 *
 * The identity is never persisted and never leaves the process: its one production caller computes
 * both sides from rows and from the arriving command within a single request, so the format is
 * free to change without a migration and without a protocol version.
 */
export function answerContentIdentity(answers: ReadonlyMap<string, AnswerInput>): string {
  return JSON.stringify(canonicalAnswers(answers));
}

/** Whether two answer sets say the same thing. */
export function sameAnswerContent(
  a: ReadonlyMap<string, AnswerInput>,
  b: ReadonlyMap<string, AnswerInput>,
): boolean {
  return answerContentIdentity(a) === answerContentIdentity(b);
}
