import { describe, expect, it } from "vitest";

import { isStaleDataGeneration, PUSH_REFUSALS, pushRefusalFor } from "../src/field/data-generation";

const BASE = "0d2e6a7c-6d4f-4a4a-9f1e-2a1b3c4d5e6f";
const OTHER = "7f5b1a22-9c0e-4b6d-8e3a-1d2c3b4a5f60";

/**
 * The question «does this batch name the base it was sent to?» and the question «may it be
 * written?» are not the same question, and this file keeps them apart.
 */
describe("the token a batch names", () => {
  it("is this base when it is equal", () => {
    expect(isStaleDataGeneration(BASE, BASE)).toBe(false);
  });

  it("is another base when it is not", () => {
    expect(isStaleDataGeneration(OTHER, BASE)).toBe(true);
  });

  /*
   * `isStaleDataGeneration` answers the question it is named for, and silence is not an answer to
   * it. Whether silence may be written is `pushRefusalFor`'s to decide, below.
   */
  it("is unknown when the device said nothing, which is not the same as equal", () => {
    expect(isStaleDataGeneration(undefined, BASE)).toBe(false);
    expect(isStaleDataGeneration(null, BASE)).toBe(false);
  });
});

describe("whether a push may be written at all", () => {
  it("lets through a device that names this base", () => {
    expect(pushRefusalFor(BASE, BASE)).toBeNull();
  });

  it("refuses a device that names another base, by name", () => {
    expect(pushRefusalFor(OTHER, BASE)).toBe("stale_data_generation");
  });

  /*
   * The change the renewed operation required. Every build the operation hands out declares the
   * token, so a device that declares nothing is a build from before the reset — and its local
   * database is the one the reset emptied on the server and not on the phone.
   */
  it("refuses a device that declares no token at all", () => {
    expect(pushRefusalFor(undefined, BASE)).toBe("data_generation_not_declared");
    expect(pushRefusalFor(null, BASE)).toBe("data_generation_not_declared");
  });

  it("reports silence as silence rather than as an old base", () => {
    expect(pushRefusalFor(undefined, BASE)).not.toBe("stale_data_generation");
  });

  /* A closed vocabulary: the device matches on these strings, so they are not free text. */
  it("has exactly two reasons and they are a closed vocabulary", () => {
    expect([...PUSH_REFUSALS]).toEqual(["stale_data_generation", "data_generation_not_declared"]);
  });
});
