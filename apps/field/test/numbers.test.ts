import { describe, expect, it } from "vitest";

import { parseWrittenNumber } from "../src/core/numbers";

/**
 * The separator rules, written down because they are the kind of thing two clients drift on.
 *
 * `apps/web` holds the same table in `survey-answer-state.ts`; these cases are the contract both
 * implementations are read against, and a divergence shows up as a technician whose area means a
 * thousand times what they wrote.
 */
describe("a number as somebody writes it", () => {
  const cases: ReadonlyArray<[string, number | "blank" | "unparseable"]> = [
    ["", "blank"],
    ["   ", "blank"],
    ["0", 0],
    ["2,5", 2.5],
    ["2.5", 2.5],
    ["-3,25", -3.25],
    // One separator alone is the decimal one, whichever it is.
    ["1,234", 1.234],
    ["1.234", 1.234],
    // Both: the last is the decimal, the other must group in threes.
    ["1.234,5", 1234.5],
    ["1,234.5", 1234.5],
    ["1.234.567,89", 1234567.89],
    // Grouping that is not in threes is not straightened out.
    ["1,23.5", "unparseable"],
    ["12.34,5", "unparseable"],
    ["1.2.3", "unparseable"],
    ["dos", "unparseable"],
    ["2,5 m²", "unparseable"],
  ];

  for (const [written, expected] of cases) {
    it(`reads ${JSON.stringify(written)} as ${String(expected)}`, () => {
      const parsed = parseWrittenNumber(written);
      if (expected === "blank" || expected === "unparseable") {
        expect(parsed.kind).toBe(expected);
      } else {
        expect(parsed).toEqual({ kind: "number", value: expected });
      }
    });
  }
});
