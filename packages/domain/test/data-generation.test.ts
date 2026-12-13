import { describe, expect, it } from "vitest";

import { isStaleDataGeneration, PUSH_REFUSALS } from "../src/field/data-generation";

/**
 * The rule that decides whether a batch belongs to the base it was sent to (TD-166).
 *
 * Three cases, and the one that matters is the third: silence is not agreement.
 */
describe("a batch that names a base", () => {
  const BASE = "0d2e6a7c-6d4f-4a4a-9f1e-2a1b3c4d5e6f";
  const OTHER = "7f5b1a22-9c0e-4b6d-8e3a-1d2c3b4a5f60";

  it("is let through when it names this base", () => {
    expect(isStaleDataGeneration(BASE, BASE)).toBe(false);
  });

  it("is refused when it names another one", () => {
    expect(isStaleDataGeneration(OTHER, BASE)).toBe(true);
  });

  /*
   * The whole reason the field is optional. An application already in somebody's pocket sends
   * nothing; refusing it would stop a day's work from arriving over a field it cannot fill in.
   */
  it("is let through when the device could not say, which is not the same as agreeing", () => {
    expect(isStaleDataGeneration(undefined, BASE)).toBe(false);
    expect(isStaleDataGeneration(null, BASE)).toBe(false);
  });

  /* A closed vocabulary: the device matches on this string, so it is not free text. */
  it("has one reason and it is a closed vocabulary", () => {
    expect([...PUSH_REFUSALS]).toEqual(["stale_data_generation"]);
  });
});
