import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { workPullRequestSchema } from "@eia/field-sync-contract";
import { describe, expect, it } from "vitest";

/**
 * A capability the device declares must reach the use-case that honours it.
 *
 * This is a source-level guard, and the reason is the shape of the bug it replaces. The pack route
 * forwarded `supports`; the pull route parsed a schema that had no such field and called
 * `pullWorkChanges` without it. Nothing failed. No type complained — the option is optional,
 * because an installed build genuinely sends nothing. The only symptom was that a phone holding
 * three instruments stopped hearing about two of them after its first download, with *sincronizado*
 * on screen.
 *
 * A behavioural test would need the route's whole authentication and database surround, which this
 * package has no harness for; what actually went wrong was one argument not being passed, so that
 * is what is asserted. It is deliberately narrow: it does not describe how the routes work, only
 * that neither of them drops this on the floor.
 */
const ROUTES = ["pack", "pull"] as const;

describe("the mobile routes forward what the client says it can read", () => {
  for (const route of ROUTES) {
    it(`/api/field/v4/${route} passes supports through to the use-case`, () => {
      // Resolved from this file rather than from the working directory: the suite runs from the
      // repository root as well as from the package.
      const appDir = join(dirname(fileURLToPath(import.meta.url)), "..", "app");
      const source = readFileSync(join(appDir, "api", "field", "v4", route, "route.ts"), "utf8");
      expect(source).toContain("supports:");
      expect(source).toMatch(/supports:\s*parsed\.data\.supports/);
    });
  }

  it("the shared pull schema has the field to forward", () => {
    const parsed = workPullRequestSchema.parse({
      tenantSlug: "t",
      projectSlug: "p",
      supports: { multiInstrument: true },
    });
    expect(parsed.supports?.multiInstrument).toBe(true);
  });
});
