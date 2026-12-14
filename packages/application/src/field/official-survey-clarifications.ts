import type { AuthoredDefinition, AuthoredQuestion } from "@eia/domain";
import { DEFAULT_CONSTRAINTS } from "@eia/domain/mobile";

import {
  CONFIRMED_FIELD_CLARIFICATIONS,
  type ConfirmedFieldClarification,
  type OfficialClarificationKind,
} from "./official-survey-controls";

export type OfficialClarificationFindingReason =
  | "missing_question"
  | "duplicate_question"
  | "unexpected_prompt"
  | "unexpected_type"
  | "unexpected_options"
  | "translated_question"
  | "controlling_question";

export interface OfficialSurveyClarificationPlan {
  readonly status: "ready" | "already_applied" | "refused" | "unsupported_template";
  /** A new definition only when every declared target was recognised without ambiguity. */
  readonly definition: AuthoredDefinition;
  readonly changes: ReadonlyArray<{
    readonly questionCode: string;
    readonly kind: OfficialClarificationKind;
  }>;
  readonly findings: ReadonlyArray<{
    readonly questionCode: string;
    readonly reason: OfficialClarificationFindingReason;
  }>;
}

/**
 * Preview the confirmed December 14 corrections on a copied draft. Pure and safe to run in the
 * authoring client: no database, clock, file, answer or Node dependency. Saving and publishing still
 * go through the existing authoring use-cases and their frozen-version guards.
 *
 * Codes come from the delivered inventory, not from guessing which similar label a user meant.
 * Wording, type and option checks make a reused code fail visibly instead of editing a different
 * question. A refusal returns the original definition, never a partial correction.
 */
export function planOfficialSurveyClarifications(
  templateKey: string,
  definition: AuthoredDefinition,
): OfficialSurveyClarificationPlan {
  const rules = CONFIRMED_FIELD_CLARIFICATIONS[templateKey];
  if (rules === undefined) {
    return { status: "unsupported_template", definition, changes: [], findings: [] };
  }

  const findings: Array<OfficialSurveyClarificationPlan["findings"][number]> = [];
  const changes: Array<OfficialSurveyClarificationPlan["changes"][number]> = [];
  const replacements = new Map<string, AuthoredQuestion>();

  for (const [code, rule] of Object.entries(rules)) {
    const found = definition.questions.filter((question) => question.code === code);
    const question = found[0];
    const refuse = (reason: OfficialClarificationFindingReason): void => {
      findings.push({ questionCode: code, reason });
    };
    if (question === undefined) {
      refuse("missing_question");
      continue;
    }
    if (found.length !== 1) {
      refuse("duplicate_question");
      continue;
    }
    if (!recognisesPrompt(question.prompt, rule)) refuse("unexpected_prompt");
    if (question.type !== rule.expectedType && question.type !== rule.type) {
      refuse("unexpected_type");
    }
    const optionCodes = question.options.map((option) => option.code);
    const expected = rule.expectedOptionCodes;
    const withAddition = [
      ...expected,
      ...(rule.additionalOptions ?? []).map((option) => option.code),
    ];
    if (!sameCodes(optionCodes, expected) && !sameCodes(optionCodes, withAddition)) {
      refuse("unexpected_options");
    }
    for (const addition of rule.additionalOptions ?? []) {
      const existing = question.options.find((option) => option.code === addition.code);
      if (existing !== undefined && existing.label !== addition.label) refuse("unexpected_options");
    }
    // These confirmations are in Spanish. A bilingual edition must have its second wording
    // reviewed rather than silently retaining a translation that contradicts the new prompt.
    if (Object.keys(question.translations).length > 0) refuse("translated_question");
    if (rule.appliesWhen !== undefined) {
      const controlling = definition.questions.filter(
        (candidate) => candidate.code === rule.appliesWhen?.whenQuestionCode,
      );
      if (
        controlling.length !== 1 ||
        controlling[0]?.type !== "SINGLE_CHOICE" ||
        !sameCodes(controlling[0]?.options.map((option) => option.code) ?? [], ["si", "no"])
      ) {
        refuse("controlling_question");
      }
    }

    const next = correctedQuestion(question, rule);
    if (canonicalQuestion(next) !== canonicalQuestion(question)) {
      changes.push({ questionCode: code, kind: rule.kind });
      replacements.set(code, next);
    }
  }

  if (findings.length > 0) return { status: "refused", definition, changes: [], findings };
  if (changes.length === 0)
    return { status: "already_applied", definition, changes: [], findings: [] };
  return {
    status: "ready",
    definition: {
      questions: definition.questions.map(
        (question) => replacements.get(question.code) ?? question,
      ),
    },
    changes,
    findings: [],
  };
}

/**
 * JSONB may return object keys in a different order from the rules above. Key order is not a
 * questionnaire change; comparing insertion-order strings made an already-correct published
 * version offer the same corrections again after being read from PostgreSQL. Canonicalisation
 * is only for comparison: every value and array position is retained, and no input is rewritten.
 */
function canonicalQuestion(question: AuthoredQuestion): string {
  return JSON.stringify(question, (_key, raw: unknown) =>
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? Object.fromEntries(
          Object.entries(raw as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : raw,
  );
}

function recognisesPrompt(prompt: string, rule: ConfirmedFieldClarification): boolean {
  if (prompt === rule.expectedPrompt || prompt === rule.prompt) return true;
  // The four provision rows retain their own printed-row suffix, as the import engine creates it.
  return (
    rule.kind === "single_choice" &&
    /^ · fila [1-4]$/.test(prompt.slice(rule.expectedPrompt.length)) &&
    prompt.startsWith(rule.expectedPrompt)
  );
}

function sameCodes(actual: ReadonlyArray<string>, expected: ReadonlyArray<string>): boolean {
  return (
    actual.length === expected.length &&
    new Set(actual).size === actual.length &&
    expected.every((code) => actual.includes(code))
  );
}

function correctedQuestion(
  question: AuthoredQuestion,
  rule: ConfirmedFieldClarification,
): AuthoredQuestion {
  const options = [...question.options];
  for (const addition of rule.additionalOptions ?? []) {
    if (options.some((option) => option.code === addition.code)) continue;
    const ordinal =
      options.length === 0 ? 0 : Math.max(...options.map((option) => option.ordinal)) + 1;
    options.push({ ...addition, ordinal, translations: {} });
  }
  return {
    ...question,
    type: rule.type ?? question.type,
    prompt: rule.prompt ?? question.prompt,
    helpText: rule.helpText === undefined ? question.helpText : rule.helpText,
    ...(rule.constraints === undefined
      ? {}
      : { constraints: { ...DEFAULT_CONSTRAINTS, ...question.constraints, ...rule.constraints } }),
    ...(rule.appliesWhen === undefined ? {} : { appliesWhen: { ...rule.appliesWhen } }),
    options,
  };
}
