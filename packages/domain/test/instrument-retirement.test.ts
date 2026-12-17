import { describe, expect, it } from "vitest";

import {
  assertRestorable,
  assertRetirable,
  InstrumentRetirementRefused,
  mayStartNewWork,
  MIN_RETIREMENT_REASON,
} from "../src/field/instrument-retirement";

/**
 * The rule, without a database: a retired instrument starts no new work, and a retirement that
 * does not say why is not a retirement.
 */
describe("whether new work may be started", () => {
  it("allows it while the instrument is part of the operation", () => {
    expect(mayStartNewWork({ retiredAt: null })).toBe(true);
  });

  it("refuses it once it is retired, whatever else is true of it", () => {
    expect(mayStartNewWork({ retiredAt: new Date("2026-12-17T06:00:00Z") })).toBe(false);
  });
});

describe("retiring", () => {
  it("returns the trimmed reason to store", () => {
    expect(
      assertRetirable({ retiredAt: null }, "  El operativo definitivo usa tres fichas.  "),
    ).toBe("El operativo definitivo usa tres fichas.");
  });

  it("refuses a reason that is shorter than the floor once trimmed", () => {
    const short = "a".repeat(MIN_RETIREMENT_REASON - 1);
    try {
      assertRetirable({ retiredAt: null }, `   ${short}   `);
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(InstrumentRetirementRefused);
      expect((error as InstrumentRetirementRefused).refusal).toEqual({
        kind: "reason_too_short",
        given: MIN_RETIREMENT_REASON - 1,
      });
    }
  });

  it("refuses an instrument that is already retired", () => {
    try {
      assertRetirable({ retiredAt: new Date() }, "El operativo definitivo usa tres fichas.");
      throw new Error("expected a refusal");
    } catch (error) {
      expect((error as InstrumentRetirementRefused).refusal.kind).toBe("already_retired");
    }
  });
});

describe("restoring", () => {
  it("accepts a retired instrument", () => {
    expect(() => assertRestorable({ retiredAt: new Date() })).not.toThrow();
  });

  it("refuses one that was never retired", () => {
    try {
      assertRestorable({ retiredAt: null });
      throw new Error("expected a refusal");
    } catch (error) {
      expect((error as InstrumentRetirementRefused).refusal.kind).toBe("not_retired");
    }
  });
});
