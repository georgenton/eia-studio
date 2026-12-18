import { z } from "zod";

import { InvalidInput } from "../core/errors";
import {
  isChoiceQuestion,
  questionTypeSchema,
  surveyOptionCodeSchema,
  surveyQuestionCodeSchema,
  type SurveyQuestionDefinition,
} from "./survey";
import type { AnswerInput } from "./answers";

/**
 * What is wrong with a half-filled questionnaire, said once for all three clients.
 *
 * ## Why this exists beside `assertSubmissionComplete`
 *
 * That function answers *may this be stored?* with an exception, which is the right shape for a
 * server boundary and the wrong shape for a person: it stops at the first problem, it names a
 * question by code, and its message is English prose a technician never asked for. The field test
 * of 27 November showed what that costs — a sheet filled from end to end stayed in the device
 * because nothing on screen said which answer the form objected to.
 *
 * So this module answers a different question: *what would the technician have to fix, and where
 * is each one?* It returns **every** issue, each one naming the question it belongs to and a code
 * the message catalogue turns into a sentence in the reader's language (ADR-029: the domain keeps
 * the rule, the catalogue keeps the words). The server keeps throwing; the clients list.
 *
 * The two never disagree, because `reviewSubmission` is what `assertSubmissionComplete` now asks
 * (`answers.ts`), rather than a second implementation of the same rules — the mistake TD-045's
 * sibling made with counts.
 *
 * ## What a rule may rest on
 *
 * Only what the delivered sheet says, or what somebody with authority over the project wrote down
 * afterwards. A maximum nobody printed, a format nobody required and a range nobody stated are not
 * validation: they are invention that rejects a technician's correct answer. Every constraint here
 * therefore arrives from the question's own definition, and a question with no constraints is
 * checked for its type and nothing more.
 */

/* ---------------------------------------------------------------------------------------------
 * what a question may declare beyond its type
 * ------------------------------------------------------------------------------------------ */

/**
 * The shape of an answer the sheet asks for in words, where a type alone cannot carry it.
 *
 * `identifier` is the one that matters most: a cédula, a RUC, a telephone and a cadastral key are
 * **strings of digits**, not numbers. `01023123123` is not 1 023 123 123, and the leading zero is
 * the part a household's record is found by. The sheets say so themselves — *«Conservar como
 * texto, no como número; no perder ceros iniciales»* — and this is where that instruction stops
 * being a note a reader may ignore.
 */
export const ANSWER_FORMATS = ["plain", "identifier", "phone", "chainage"] as const;
export const answerFormatSchema = z.enum(ANSWER_FORMATS);
export type AnswerFormat = z.infer<typeof answerFormatSchema>;

export const questionConstraintsSchema = z
  .object({
    /** Inclusive, for INTEGER and DECIMAL. Absent means the sheet stated none. */
    minNumber: z.number().finite().nullable().default(null),
    maxNumber: z.number().finite().nullable().default(null),
    /** For the two text types; the engine's own ceiling still applies underneath. */
    maxLength: z.number().int().min(1).max(4000).nullable().default(null),
    /** For DATE, as `YYYY-MM-DD`. A birth date and a planned activity are not the same question. */
    minDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .default(null),
    maxDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .default(null),
    /** `today` as a bound, resolved by the caller's clock rather than frozen into the version. */
    maxDateIsToday: z.boolean().default(false),
    format: answerFormatSchema.default("plain"),
    /** The unit the sheet prints beside the blank, shown with the control. Never invented. */
    unit: z.string().trim().min(1).max(20).nullable().default(null),
    /** These alternatives may be chosen alone, never alongside another alternative. */
    exclusiveOptionCodes: z.array(surveyOptionCodeSchema).max(30).optional(),
    /**
     * The other half of a pair that is answered together or not at all.
     *
     * The sheet prints *Coordenadas* as one blank; the operative asks for X and Y. Either both are
     * blank — the question is optional and a technician who did not take a reading says so by
     * leaving it — or both carry a number. **One alone is the dangerous state**: a northing with no
     * easting is not a partial location, it is a number nobody can place, and a reader three months
     * later cannot tell whether the other half was never taken or was lost.
     *
     * Deliberately not an expression language (ADR-037). It is one named relation, declared on both
     * halves, read by the one validator the browser, the phone and the server already share — so no
     * renderer has to agree about anything new, and the layout can pair the two controls from the
     * same declaration rather than from a list of codes somebody has to keep in step.
     *
     * It never makes an answer *required*: a blank pair stays legal. It only refuses half of one.
     */
    pairedWithQuestionCode: surveyQuestionCodeSchema.nullish(),
  })
  .strict();
export type QuestionConstraints = z.infer<typeof questionConstraintsSchema>;

export const DEFAULT_CONSTRAINTS: QuestionConstraints = {
  minNumber: null,
  maxNumber: null,
  maxLength: null,
  minDate: null,
  maxDate: null,
  maxDateIsToday: false,
  format: "plain",
  unit: null,
  /*
   * `pairedWithQuestionCode` is deliberately absent rather than null.
   *
   * Absent is what a question with no pair carries, and it is what must travel to a build that has
   * never heard of pairs — `null` is itself a key an installed strict parser rejects. Putting it
   * here would also add the key to every clarified question through the spread in
   * `official-survey-clarifications`, which would make a definition differ from itself.
   */
};

/**
 * *«2.2 INFORMACIÓN REGISTRAL DE LA PROPIEDAD (SOLO SI TIENE ESCRITURAS)»*, as a rule.
 *
 * One shape only, and deliberately the smallest one that carries the two conditions the delivered
 * sheets actually print: **this question applies when that question holds one of these options**.
 * No expressions, no arithmetic, no conjunctions — each of those is a language that four
 * independent renderers would have to agree about exactly (ADR-037), and the sheets ask for none
 * of them.
 *
 * A question that does not apply is **not hidden and not cleared**. It is not required, its answer
 * is kept, and the screen says why it is dimmed. Hiding it would make a technician's own words
 * vanish when they corrected a tick; clearing it would do so irreversibly.
 */
export const questionApplicabilitySchema = z
  .object({
    whenQuestionCode: surveyQuestionCodeSchema,
    anyOfOptionCodes: z.array(surveyOptionCodeSchema).min(1).max(30),
    /** Keep an existing answer visible, but stop editing it while its condition is false. */
    disableWhenNotApplicable: z.boolean().optional(),
  })
  .strict();
export type QuestionApplicability = z.infer<typeof questionApplicabilitySchema>;

/** The closed lists an answer may be drawn from instead of being typed. */
export const CATALOG_KINDS = ["country", "ec_province", "ec_canton", "ec_parish"] as const;
export const catalogKindSchema = z.enum(CATALOG_KINDS);
export type CatalogKind = z.infer<typeof catalogKindSchema>;

/**
 * A question whose answer is a code from an official catalogue, under another question's answer.
 *
 * The answer stored is the **code** — two digits for a province, four for a canton, six for a
 * parish — and never the label: a name is spelled more than one way and is renamed by decree, and
 * a leading zero in a DPA code is part of it. The label is what the screen shows, resolved from the
 * catalogue edition the answer names.
 */
export const questionCatalogSchema = z
  .object({
    kind: catalogKindSchema,
    /** The question whose answer narrows this one. Absent for `country` and for a top level. */
    parentQuestionCode: surveyQuestionCodeSchema.nullable().default(null),
  })
  .strict();
export type QuestionCatalog = z.infer<typeof questionCatalogSchema>;

/**
 * A question as the three clients need to render and check it.
 *
 * Everything added here is optional, so a version published before any of it existed reviews
 * exactly as it did: no constraints, no condition, no catalogue — its type and its required flag.
 */
export interface ReviewableQuestion extends SurveyQuestionDefinition {
  readonly section?: string | null | undefined;
  readonly constraints?: QuestionConstraints | null | undefined;
  readonly appliesWhen?: QuestionApplicability | null | undefined;
  readonly catalog?: QuestionCatalog | null | undefined;
  /**
   * This question is one of the sheet's own findings, rather than its header or its identification.
   *
   * A sheet whose only answers are the date, the parcel number and the three territorial levels is
   * a sheet nobody filled: every one of those is either copied from the assignment the product
   * already holds or written before the gate is opened. So a submission must carry **at least one**
   * answer to a question marked here — a *NO* and a true zero both count, because both are things
   * somebody looked at and recorded (migración 0064).
   *
   * Which questions those are is declared per instrument, by field identifier, in
   * `official-survey-controls.ts`; the flag travels with the definition so the phone, the browser
   * and the server reach the same verdict.
   */
  readonly countsAsEvaluation?: boolean | null | undefined;
}

/* ---------------------------------------------------------------------------------------------
 * issues
 * ------------------------------------------------------------------------------------------ */

/**
 * Why an answer cannot be submitted, as a code rather than a sentence.
 *
 * The catalogue holds the words (`survey.issue.*` in both languages); a client that cannot resolve
 * one still has the code and the question, which is more than the field test had.
 */
export const ANSWER_ISSUE_CODES = [
  "required",
  "required_blank",
  "required_choice",
  "expected_text",
  "expected_number",
  "expected_integer",
  "expected_date",
  "expected_option",
  "unknown_option",
  "duplicate_option",
  "too_long",
  "below_min",
  "above_max",
  "before_min_date",
  "after_max_date",
  "future_date",
  "identifier_not_digits",
  "phone_not_digits",
  "chainage_not_abscissa",
  "catalog_unknown_code",
  "catalog_parent_missing",
  "catalog_parent_mismatch",
  "unknown_question",
  "evaluation_answer_missing",
  "exclusive_option",
  "pair_incomplete",
] as const;
export const answerIssueCodeSchema = z.enum(ANSWER_ISSUE_CODES);
export type AnswerIssueCode = z.infer<typeof answerIssueCodeSchema>;

export interface AnswerIssue {
  readonly questionCode: string;
  readonly code: AnswerIssueCode;
  /** Values the message needs, already formatted as text by the caller's locale when shown. */
  readonly params?: Readonly<Record<string, string | number>>;
}

/**
 * The catalogue, as the reviewer needs it: does this code exist, and under which parent?
 *
 * An interface rather than data, because `@eia/domain` depends on zod alone (ADR-015) and because
 * the phone, the browser and the server each hold the edition in a different place — a packed
 * JSON, a route payload and a table. The rule is one; the storage is three.
 */
export interface TerritoryLookup {
  /** The parent code of this entry, `null` for a top level, `undefined` when it does not exist. */
  parentOf(kind: CatalogKind, code: string): string | null | undefined;
}

/* ---------------------------------------------------------------------------------------------
 * the review
 * ------------------------------------------------------------------------------------------ */

function isBlankAnswer(input: AnswerInput | undefined): boolean {
  if (input === undefined) return true;
  if (input.kind === "blank") return true;
  if (input.kind === "text") return input.value.trim().length === 0;
  if (input.kind === "options") return input.optionCodes.length === 0;
  return false;
}

/** The answer a condition reads, as an option code, or null when it is not an option answer. */
function chosenOptionCodes(input: AnswerInput | undefined): ReadonlyArray<string> {
  if (input === undefined) return [];
  if (input.kind === "option") return [input.optionCode];
  if (input.kind === "options") return input.optionCodes;
  return [];
}

/**
 * Does this question apply, given what is answered right now?
 *
 * A condition whose controlling question is itself unanswered leaves this question **applicable**.
 * The alternative — treating silence as "does not apply" — would quietly excuse a required answer
 * because an earlier one was forgotten, which is the failure this whole module exists to prevent.
 */
export function isApplicable(
  question: ReviewableQuestion,
  answers: ReadonlyMap<string, AnswerInput>,
): boolean {
  const condition = question.appliesWhen ?? null;
  if (condition === null) return true;
  const controlling = answers.get(condition.whenQuestionCode);
  if (isBlankAnswer(controlling)) {
    /*
     * The controlling question has not been answered, so nobody knows yet whether this one
     * applies. Which way that falls depends on which contract the definition declares.
     *
     * The original contract — no `disableWhenNotApplicable` — answers *applicable*, and keeps
     * doing so: every questionnaire published before this rule existed relies on it, and a
     * condition that merely hides a follow-up should not make the follow-up unanswerable while
     * its controller is still blank.
     *
     * A definition that declares the lock is saying something stronger: *this field is enabled
     * only when that option is chosen*. A blank controller has not chosen it. Answering
     * *applicable* there would leave a field the form itself greys out blocking submission, and
     * the reader would be sent to a question they are not supposed to fill in. Found in
     * acceptance, where the socioeconómica refused to be submitted over an *Otras (especifique)*
     * that nobody had made applicable (18 Dec 2026).
     */
    return condition.disableWhenNotApplicable !== true;
  }
  const chosen = chosenOptionCodes(controlling);
  return chosen.some((code) => condition.anyOfOptionCodes.includes(code));
}

/** New definitions can lock an inactive field without changing older questionnaires. */
export function isInactiveQuestionLocked(
  question: Pick<ReviewableQuestion, "appliesWhen">,
  applicable: boolean,
): boolean {
  return !applicable && question.appliesWhen?.disableWhenNotApplicable === true;
}

/** A device must understand an enforced rule before it downloads a new definition using it. */
export function requiresQuestionRules(
  question: Pick<ReviewableQuestion, "constraints" | "appliesWhen">,
): boolean {
  return (
    (question.constraints?.exclusiveOptionCodes?.length ?? 0) > 0 ||
    question.appliesWhen?.disableWhenNotApplicable === true
  );
}

/**
 * Does this question declare a pair, and therefore need a build that knows what a pair is?
 *
 * Separate from `requiresQuestionRules` on purpose. That flag means *exclusive choices and locked
 * inactive questions*; this one means *two questions answered together*. A build that understands
 * the first does not thereby understand the second, and conflating them would send a pair to codes
 * 29 and 17 — which declare `questionRules` — and have them reject the pack with nothing on screen
 * saying why.
 */
export function requiresPairRules(question: Pick<ReviewableQuestion, "constraints">): boolean {
  const partner = question.constraints?.pairedWithQuestionCode;
  return partner !== null && partner !== undefined && partner !== "";
}

export class PairRulesUpdateRequired extends InvalidInput {
  constructor() {
    super("field_application_update_required: paired questions are not supported by this client");
    this.name = "PairRulesUpdateRequired";
  }
}

export class QuestionRulesUpdateRequired extends InvalidInput {
  constructor() {
    super("field_application_update_required: question rules are not supported by this client");
    this.name = "QuestionRulesUpdateRequired";
  }
}

/** The same choice gesture on the browser and phone, including exclusive alternatives. */
export function toggleMultiChoiceOption(
  selected: ReadonlyArray<string>,
  optionCode: string,
  exclusiveOptionCodes: ReadonlyArray<string> = [],
): string[] {
  if (selected.includes(optionCode)) return selected.filter((code) => code !== optionCode);
  if (exclusiveOptionCodes.includes(optionCode)) return [optionCode];
  return [...selected.filter((code) => !exclusiveOptionCodes.includes(code)), optionCode];
}

/**
 * Is this a day that exists?
 *
 * `new Date("2026-02-31")` does not fail: it rolls over to 3 March, so a technician who typed a
 * day that is not in the month would have had a different day stored and never been told. The
 * round-trip through the parts is what catches it.
 */
export function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const DIGITS = /^[0-9]+$/;
const PHONE_SHAPE = /^[0-9()+\-\s]+$/;

/**
 * An abscissa, as this country's road surveying writes one: `2+840`, `0+000`, `12+345,50`.
 *
 * `format: "chainage"` was a declared format **nobody applied** (matrix defect D7): two questions
 * of the affectation sheet carried it, with the delivered instruction *«conservar la notación de
 * abscisa y no convertirla a un número desnudo»* printed beside them, and any text at all was
 * accepted — including the bare `2840` the instruction exists to prevent.
 *
 * Deliberately permissive about everything that is not the notation itself: spaces around the `+`,
 * one to three kilometre digits, and an optional decimal written with either separator. What it
 * refuses is a number with no `+` in it, which is the mistake the sheet warns about.
 */
const CHAINAGE_SHAPE = /^\d{1,3}\s*\+\s*\d{3}([.,]\d+)?$/;

/**
 * How long a text answer may be when its question declares no limit of its own.
 *
 * Exported because the **controls** must carry the same number: a form whose textarea accepts five
 * thousand characters and whose review refuses four thousand teaches a technician to write a
 * paragraph twice (matrix defect D16). One declaration, three readers — the review here, the web
 * textarea, the phone's input.
 */
export const DEFAULT_MAX_LENGTH = { SHORT_TEXT: 300, LONG_TEXT: 4000 } as const;

function reviewText(
  question: ReviewableQuestion,
  value: string,
  constraints: QuestionConstraints,
  issues: AnswerIssue[],
): void {
  const trimmed = value.trim();
  const ceiling =
    constraints.maxLength ??
    (question.type === "SHORT_TEXT" ? DEFAULT_MAX_LENGTH.SHORT_TEXT : DEFAULT_MAX_LENGTH.LONG_TEXT);
  if (value.length > ceiling) {
    issues.push({
      questionCode: question.code,
      code: "too_long",
      params: { max: ceiling, length: value.length },
    });
  }
  if (constraints.format === "identifier" && !DIGITS.test(trimmed)) {
    issues.push({ questionCode: question.code, code: "identifier_not_digits" });
  }
  if (constraints.format === "phone" && !PHONE_SHAPE.test(trimmed)) {
    issues.push({ questionCode: question.code, code: "phone_not_digits" });
  }
  if (constraints.format === "chainage" && !CHAINAGE_SHAPE.test(trimmed)) {
    issues.push({ questionCode: question.code, code: "chainage_not_abscissa" });
  }
}

function reviewNumber(
  question: ReviewableQuestion,
  value: number,
  constraints: QuestionConstraints,
  issues: AnswerIssue[],
): void {
  if (question.type === "INTEGER" && !Number.isInteger(value)) {
    issues.push({ questionCode: question.code, code: "expected_integer", params: { value } });
    return;
  }
  if (constraints.minNumber !== null && value < constraints.minNumber) {
    issues.push({
      questionCode: question.code,
      code: "below_min",
      params: { min: constraints.minNumber },
    });
  }
  if (constraints.maxNumber !== null && value > constraints.maxNumber) {
    issues.push({
      questionCode: question.code,
      code: "above_max",
      params: { max: constraints.maxNumber },
    });
  }
}

function reviewDate(
  question: ReviewableQuestion,
  value: string,
  constraints: QuestionConstraints,
  today: string,
  issues: AnswerIssue[],
): void {
  if (!isRealDate(value)) {
    issues.push({ questionCode: question.code, code: "expected_date", params: { value } });
    return;
  }
  if (constraints.minDate !== null && value < constraints.minDate) {
    issues.push({
      questionCode: question.code,
      code: "before_min_date",
      params: { min: constraints.minDate },
    });
  }
  if (constraints.maxDate !== null && value > constraints.maxDate) {
    issues.push({
      questionCode: question.code,
      code: "after_max_date",
      params: { max: constraints.maxDate },
    });
  }
  if (constraints.maxDateIsToday && value > today) {
    issues.push({ questionCode: question.code, code: "future_date", params: { today } });
  }
}

function reviewCatalog(
  question: ReviewableQuestion,
  code: string,
  catalog: QuestionCatalog,
  answers: ReadonlyMap<string, AnswerInput>,
  lookup: TerritoryLookup | null,
  issues: AnswerIssue[],
): void {
  if (lookup === null) return;
  const parent = lookup.parentOf(catalog.kind, code);
  if (parent === undefined) {
    issues.push({ questionCode: question.code, code: "catalog_unknown_code", params: { code } });
    return;
  }
  if (catalog.parentQuestionCode === null) return;

  const parentAnswer = answers.get(catalog.parentQuestionCode);
  const parentCode =
    parentAnswer !== undefined && parentAnswer.kind === "text" ? parentAnswer.value.trim() : "";
  if (parentCode === "") {
    issues.push({
      questionCode: question.code,
      code: "catalog_parent_missing",
      params: { parent: catalog.parentQuestionCode },
    });
    return;
  }
  if (parent !== parentCode) {
    issues.push({
      questionCode: question.code,
      code: "catalog_parent_mismatch",
      params: { parent: catalog.parentQuestionCode },
    });
  }
}

export interface ReviewOptions {
  /** Today, as `YYYY-MM-DD` in the project's own calendar; only `maxDateIsToday` uses it. */
  readonly today?: string;
  readonly territory?: TerritoryLookup | null;
  /**
   * Draft review: skip the required check and report only what is actually wrong with what is
   * written. A technician halfway through a visit is the ordinary case (ADR-038's sibling rule).
   */
  readonly requireComplete?: boolean;
}

/**
 * Everything a technician would have to fix before this questionnaire can be submitted.
 *
 * Ordered by the questions' own order, so the list on screen reads in the order of the sheet and
 * the first entry is the first thing they will meet scrolling down.
 */
export function reviewSubmission(
  questions: ReadonlyArray<ReviewableQuestion>,
  answers: ReadonlyMap<string, AnswerInput>,
  options: ReviewOptions = {},
): ReadonlyArray<AnswerIssue> {
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  const territory = options.territory ?? null;
  const requireComplete = options.requireComplete ?? true;
  const issues: AnswerIssue[] = [];
  const byCode = new Map(questions.map((question) => [question.code, question]));

  for (const code of answers.keys()) {
    if (!byCode.has(code)) {
      issues.push({ questionCode: code, code: "unknown_question" });
    }
  }

  /*
   * At least one of the sheet's own findings, when the definition declares which those are.
   *
   * Anchored on the first such question in printed order, so the summary's entry leads somewhere a
   * technician can act: the top of the first section that evaluates anything. Only **applicable**
   * questions are counted — a conditional block that does not apply cannot discharge the rule, and
   * cannot be blamed for it either.
   */
  if (requireComplete) {
    const evaluative = [...questions]
      .sort((a, b) => a.ordinal - b.ordinal)
      .filter(
        (question) => question.countsAsEvaluation === true && isApplicable(question, answers),
      );
    if (
      evaluative.length > 0 &&
      evaluative.every((question) => isBlankAnswer(answers.get(question.code)))
    ) {
      const first = evaluative[0];
      if (first !== undefined) {
        issues.push({
          questionCode: first.code,
          code: "evaluation_answer_missing",
          params: { count: evaluative.length },
        });
      }
    }
  }

  for (const question of [...questions].sort((a, b) => a.ordinal - b.ordinal)) {
    const input = answers.get(question.code);
    const constraints = question.constraints ?? DEFAULT_CONSTRAINTS;
    const applicable = isApplicable(question, answers);

    if (isBlankAnswer(input)) {
      if (requireComplete && question.required && applicable) {
        issues.push({
          questionCode: question.code,
          code: isChoiceQuestion(question.type)
            ? "required_choice"
            : input !== undefined && input.kind === "text"
              ? "required_blank"
              : "required",
        });
      }
      /*
       * Half a pair, which is a different fault from a missing answer.
       *
       * This fires on the blank half and names it, because that is the field somebody has to go and
       * fill. It is checked only when the question applies and only on submission: a draft may sit
       * with one coordinate typed and the other pending, which is exactly how a technician works.
       */
      if (requireComplete && applicable) {
        const partner = constraints.pairedWithQuestionCode;
        if (partner !== null && partner !== undefined && !isBlankAnswer(answers.get(partner))) {
          issues.push({
            questionCode: question.code,
            code: "pair_incomplete",
            params: { partner },
          });
        }
      }
      continue;
    }
    // Narrow for TypeScript: `isBlankAnswer` already returned for `undefined` and `blank`.
    if (input === undefined || input.kind === "blank") continue;

    /*
     * A question that does not apply is not checked any further (matrix defect D10).
     *
     * Applicability used to exempt an answer from being *required* and from nothing else, so an
     * answer left behind by an earlier choice — the area of a building after *¿hay construcción?*
     * became «no» — went on being measured against a range nobody is asking about. On the phone
     * that was a dead end: the control is disabled precisely because the question does not apply,
     * so the technician was shown a problem they could not reach, on a question the product had
     * just said was irrelevant, and the sheet would not go.
     *
     * The answer is **not** discarded here. What is stored is a decision for the capture
     * use-cases; this function only says what a reader must still fix.
     */
    if (!applicable) continue;

    switch (question.type) {
      case "SHORT_TEXT":
      case "LONG_TEXT":
        if (input.kind !== "text") {
          issues.push({ questionCode: question.code, code: "expected_text" });
          break;
        }
        reviewText(question, input.value, constraints, issues);
        if (question.catalog) {
          reviewCatalog(question, input.value.trim(), question.catalog, answers, territory, issues);
        }
        break;

      case "INTEGER":
      case "DECIMAL":
        if (input.kind !== "number") {
          issues.push({ questionCode: question.code, code: "expected_number" });
          break;
        }
        reviewNumber(question, input.value, constraints, issues);
        break;

      case "BOOLEAN":
        if (input.kind !== "boolean") {
          issues.push({ questionCode: question.code, code: "expected_option" });
        }
        break;

      case "DATE":
        if (input.kind !== "date") {
          issues.push({ questionCode: question.code, code: "expected_date" });
          break;
        }
        reviewDate(question, input.value, constraints, today, issues);
        break;

      case "SINGLE_CHOICE": {
        if (input.kind !== "option") {
          issues.push({ questionCode: question.code, code: "expected_option" });
          break;
        }
        if (!question.options.some((option) => option.code === input.optionCode)) {
          issues.push({
            questionCode: question.code,
            code: "unknown_option",
            params: { option: input.optionCode },
          });
        }
        break;
      }

      case "MULTI_CHOICE": {
        if (input.kind !== "options") {
          issues.push({ questionCode: question.code, code: "expected_option" });
          break;
        }
        const seen = new Set<string>();
        for (const optionCode of input.optionCodes) {
          if (!question.options.some((option) => option.code === optionCode)) {
            issues.push({
              questionCode: question.code,
              code: "unknown_option",
              params: { option: optionCode },
            });
          }
          if (seen.has(optionCode)) {
            issues.push({
              questionCode: question.code,
              code: "duplicate_option",
              params: { option: optionCode },
            });
          }
          seen.add(optionCode);
        }
        const exclusive = (constraints.exclusiveOptionCodes ?? []).find((code) => seen.has(code));
        if (exclusive !== undefined && seen.size > 1) {
          issues.push({
            questionCode: question.code,
            code: "exclusive_option",
            params: {
              option:
                question.options.find((option) => option.code === exclusive)?.label ?? exclusive,
            },
          });
        }
        break;
      }
    }
  }

  return issues;
}

/**
 * The questions a territorial change left dangling.
 *
 * Changing the province after a canton is chosen does not silently rewrite the canton — the
 * technician chose it and only they can choose again — so the client asks this and says which
 * answers no longer belong under the new parent. E of the verification plan is exactly this.
 */
export function incompatibleTerritorialAnswers(
  questions: ReadonlyArray<ReviewableQuestion>,
  answers: ReadonlyMap<string, AnswerInput>,
  lookup: TerritoryLookup,
): ReadonlyArray<string> {
  /*
   * Walked in printed order, and **transitively**: a parish sitting under a canton that no longer
   * belongs to the chosen province is wrong now, not after the canton is fixed. Reporting only the
   * canton would make the summary lead to one question when two have to be answered again, and the
   * second would appear only after the first was corrected.
   */
  const dangling: string[] = [];
  const broken = new Set<string>();
  for (const question of [...questions].sort((a, b) => a.ordinal - b.ordinal)) {
    const catalog = question.catalog ?? null;
    if (catalog === null || catalog.parentQuestionCode === null) continue;
    const input = answers.get(question.code);
    if (input === undefined || input.kind !== "text" || input.value.trim() === "") continue;
    const parentAnswer = answers.get(catalog.parentQuestionCode);
    const parentCode =
      parentAnswer !== undefined && parentAnswer.kind === "text" ? parentAnswer.value.trim() : "";
    if (parentCode === "") continue;
    if (
      broken.has(catalog.parentQuestionCode) ||
      lookup.parentOf(catalog.kind, input.value.trim()) !== parentCode
    ) {
      dangling.push(question.code);
      broken.add(question.code);
    }
  }
  return dangling;
}

/** Re-exported so a client can round-trip a definition through zod without a second schema. */
export const reviewableQuestionTypeSchema = questionTypeSchema;
