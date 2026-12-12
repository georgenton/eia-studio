import { describe, expect, it } from "vitest";

import { civilDate } from "../src/field/civil-date";

/**
 * The hours that produced matrix defect D1. Every case is an instant at which UTC and Ecuador's
 * civil calendar disagree, which is the only interval where the old code was wrong — and precisely
 * the end of a field day.
 */
describe("civilDate", () => {
  it("reads the evening of a field day as the day it is, not as tomorrow", () => {
    // 19:30 in Ecuador on 12 December is 00:30 UTC on the 13th.
    expect(civilDate(new Date("2026-12-13T00:30:00.000Z"), -300)).toBe("2026-12-12");
  });

  it("agrees with UTC during the working hours of a field day", () => {
    expect(civilDate(new Date("2026-12-12T14:00:00.000Z"), -300)).toBe("2026-12-12");
  });

  it("turns the page at midnight local and not before", () => {
    expect(civilDate(new Date("2026-12-13T04:59:59.000Z"), -300)).toBe("2026-12-12");
    expect(civilDate(new Date("2026-12-13T05:00:00.000Z"), -300)).toBe("2026-12-13");
  });

  it("is the identity at offset zero, so the arithmetic carries no hidden country", () => {
    expect(civilDate(new Date("2026-12-12T23:59:00.000Z"), 0)).toBe("2026-12-12");
  });

  it("works east of Greenwich as well, which is what makes the offset an argument", () => {
    expect(civilDate(new Date("2026-12-12T23:30:00.000Z"), 330)).toBe("2026-12-13");
  });
});
