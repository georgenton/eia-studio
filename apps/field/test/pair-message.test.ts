import { DEFAULT_CONSTRAINTS } from "@eia/domain/mobile";
import { createTranslator } from "@eia/i18n";
import type { PackQuestion } from "@eia/field-sync-contract";
import { describe, expect, it } from "vitest";

import { reviewAnswers } from "../src/core/answers";

/**
 * Half a pair, and what the technician is told about it.
 *
 * The rule itself lives in the shared validator and is tested there. What this file protects is
 * the **words**: the issue carries the other half's *code*, and a code on screen is the thing
 * ADR-025 forbids — *a stored value is never rendered; a label for it is*. Found in acceptance on
 * 18 Dec 2026, where the form said «Esta pregunta y "s_coordinates_x" se responden juntas».
 */
const base: Omit<PackQuestion, "code" | "type" | "prompt" | "constraints"> = {
  ordinal: 0,
  helpText: null,
  required: false,
  sensitivity: "PERSONAL",
  section: "1. DATOS DEL INFORMANTE",
  options: [],
  translations: {},
  appliesWhen: null,
};

const x: PackQuestion = {
  ...base,
  code: "s_coordinates_x",
  ordinal: 1,
  type: "DECIMAL",
  prompt: "Coordenada X",
  constraints: { ...DEFAULT_CONSTRAINTS, pairedWithQuestionCode: "s_coordinates_y" },
};

const y: PackQuestion = {
  ...base,
  code: "s_coordinates_y",
  ordinal: 2,
  type: "DECIMAL",
  prompt: "Coordenada Y",
  constraints: { ...DEFAULT_CONSTRAINTS, pairedWithQuestionCode: "s_coordinates_x" },
};

describe("a pair's message names the other question's words", () => {
  const t = createTranslator("es-EC");

  it("names «Coordenada X» and never its code", () => {
    const issues = reviewAnswers(
      [x, y],
      { s_coordinates_x: { kind: "number", value: 758123.45 } },
      {},
      t,
      null,
    );
    const par = issues.filter((issue) => issue.code === "pair_incomplete");
    expect(par).toHaveLength(1);
    expect(par[0]?.questionCode).toBe("s_coordinates_y");
    expect(par[0]?.message).toContain("Coordenada X");
    expect(par[0]?.message).not.toContain("s_coordinates");
  });

  it("says nothing while both halves are blank", () => {
    expect(reviewAnswers([x, y], {}, {}, t, null)).toEqual([]);
  });

  it("says nothing once both are answered", () => {
    const issues = reviewAnswers(
      [x, y],
      {
        s_coordinates_x: { kind: "number", value: 758123.45 },
        s_coordinates_y: { kind: "number", value: -9512345.25 },
      },
      {},
      t,
      null,
    );
    expect(issues).toEqual([]);
  });

  it("treats zero as answered, not as blank", () => {
    const issues = reviewAnswers(
      [x, y],
      {
        s_coordinates_x: { kind: "number", value: 0 },
        s_coordinates_y: { kind: "number", value: 0 },
      },
      {},
      t,
      null,
    );
    expect(issues).toEqual([]);
  });
});
