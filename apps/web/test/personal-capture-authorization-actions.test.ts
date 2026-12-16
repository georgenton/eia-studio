import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * The two actions TD-190 was about, read as source because a server action cannot be invoked from
 * a unit test (the same reason `gis-intake-blank-field.test.ts` gives).
 *
 * What is asserted here is not that they work — the use-cases they call have been covered since
 * ADR-057, and the end-to-end suite drives the screen. It is the three things that would make them
 * quietly wrong, each of which this product has been bitten by before.
 */
const DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "lib");
const MINE = readFileSync(resolve(DIR, "personal-capture-authorization-actions.ts"), "utf8");
const NEIGHBOUR = readFileSync(resolve(DIR, "capture-authorization-actions.ts"), "utf8");

describe("recording the personal capture authorization", () => {
  it("validates with safeParse, so a short reference is an answer and not an HTTP 500", () => {
    expect(MINE.match(/safeParse\(raw\)/g) ?? []).toHaveLength(2);
    expect(MINE).not.toMatch(/\.parse\(raw\)/);
  });

  it("cannot be confused with ADR-043's own-capture authorization next door", () => {
    // Two tables on purpose, so two names that never collide at a call site. The first draft of
    // this file reused the neighbour's names and the typechecker caught it; this keeps it caught.
    for (const name of ["grantCaptureAuthorizationAction", "revokeCaptureAuthorizationAction"]) {
      expect(NEIGHBOUR).toContain(name);
      expect(MINE).not.toContain(name);
    }
    expect(MINE).toContain("recordPersonalCaptureAuthorizationAction");
    expect(MINE).toContain("revokePersonalCaptureAuthorizationAction");
  });

  it("offers no choice of regime, because there is only one and a picker would imply others", () => {
    expect(MINE).toContain('regimes: ["LIVE_OPERATIONAL"]');
    expect(MINE).not.toMatch(/DEMO_SIMULATION|HISTORICAL_OBSERVED/);
  });

  it("decides nothing itself: the permission check belongs to the use-case", () => {
    // A `requirePermission` here would be a second place for the rule to live, and the one that
    // could drift. The action resolves the real session context and calls.
    expect(MINE).not.toMatch(/requirePermission|requireCapability/);
    expect(MINE).toContain("resolveSurfaceAccess");
  });
});
