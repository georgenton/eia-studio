import { describe, expect, it } from "vitest";

import { answerContentIdentity, sameAnswerContent, type AnswerInput } from "../src/field/answers";

/**
 * Telling a retry apart from a different interview.
 *
 * The server used to answer "already submitted" to any submission landing on a submitted
 * instance, without looking at what had arrived — so a second device's capture was discarded and
 * its screen said *enviada*. The distinction now rests on content, and content is the only thing
 * that can carry it: a phone's clock can be wrong, its revision counter is per-device, and a
 * reinstall mints new command ids for work that has not changed.
 */
const map = (o: Record<string, AnswerInput>) => new Map(Object.entries(o));

describe("the content identity of a set of answers", () => {
  it("two phones sending different prices are not the same interview", () => {
    expect(
      sameAnswerContent(
        map({ p: { kind: "number", value: 100 } }),
        map({ p: { kind: "number", value: 250 } }),
      ),
    ).toBe(false);
  });

  it("the same quantity spelled differently is the same interview", () => {
    // A numeric column hands back "100.00"; a phone sends 100. One price, one identity.
    expect(
      sameAnswerContent(
        map({ p: { kind: "number", value: 100 } }),
        map({ p: { kind: "number", value: 100.0 } }),
      ),
    ).toBe(true);
    expect(
      sameAnswerContent(
        map({ p: { kind: "number", value: 100 } }),
        map({ p: { kind: "number", value: 1e2 } }),
      ),
    ).toBe(true);
  });

  it("the order answers arrive in says nothing about what they say", () => {
    const a = map({ b: { kind: "boolean", value: true }, a: { kind: "text", value: "x" } });
    const b = map({ a: { kind: "text", value: "x" }, b: { kind: "boolean", value: true } });
    expect(sameAnswerContent(a, b)).toBe(true);
  });

  it("the order of a multiple selection says nothing either", () => {
    const a = map({ s: { kind: "options", optionCodes: ["water", "power"] } });
    const b = map({ s: { kind: "options", optionCodes: ["power", "water"] } });
    expect(sameAnswerContent(a, b)).toBe(true);
  });

  it("a different selection is a different interview", () => {
    const a = map({ s: { kind: "options", optionCodes: ["water", "power"] } });
    const b = map({ s: { kind: "options", optionCodes: ["water"] } });
    expect(sameAnswerContent(a, b)).toBe(false);
  });

  it("what is never stored is never compared", () => {
    // `writeAnswers` drops blanks, empty text and empty option lists. If the identity counted
    // them, a phone that sent an explicit blank would look like a different interview from one
    // that sent nothing — and the server stored neither.
    const full = map({ a: { kind: "text", value: "x" } });
    const noisy = map({
      a: { kind: "text", value: "x" },
      b: { kind: "blank" },
      c: { kind: "text", value: "   " },
      d: { kind: "options", optionCodes: [] },
    });
    expect(sameAnswerContent(full, noisy)).toBe(true);
  });

  it("an answer that went missing on the second device is a difference", () => {
    // Absence is content. A phone that lost an answer is not sending the same thing.
    const both = map({ a: { kind: "text", value: "x" }, b: { kind: "boolean", value: true } });
    const one = map({ a: { kind: "text", value: "x" } });
    expect(sameAnswerContent(both, one)).toBe(false);
  });

  it("surrounding whitespace in free text is not a different answer", () => {
    expect(
      sameAnswerContent(
        map({ t: { kind: "text", value: " hola " } }),
        map({ t: { kind: "text", value: "hola" } }),
      ),
    ).toBe(true);
  });

  it("a value cannot impersonate another question's value", () => {
    // The identity carries the question code and the kind, so "n:1" under `a` can never read as
    // the same line as something under `b`, and a text "1" is not the number 1.
    expect(answerContentIdentity(map({ a: { kind: "number", value: 1 } }))).not.toBe(
      answerContentIdentity(map({ a: { kind: "text", value: "1" } })),
    );
  });

  it("an empty set is stable and equals another empty set", () => {
    expect(answerContentIdentity(map({}))).toBe("");
    expect(sameAnswerContent(map({}), map({ x: { kind: "blank" } }))).toBe(true);
  });
});
