import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PROJECT_ROLES, PROJECT_ROLE_PERMISSIONS } from "@eia/domain";
import { describe, expect, it } from "vitest";

/**
 * The page may not be stricter than the use-case it calls.
 *
 * `assertMayReadLooseInbox` admits `field.responses.read` **or** `field.corrections.request`
 * (ADR-052 §4). Both loose-capture pages had their own `can(ctx, "field.responses.read")` in front
 * of it, so the role created to place these interviews — *Coordinación de campo y cartografía* —
 * read «no tienes acceso» on the only screen from which they are placed, while the use-case behind
 * it would have answered. A guard in front of a guard is only safe when it is the same guard.
 *
 * This test reads the two pages because that mismatch is invisible to the type system: both sides
 * compile, both are correct on their own, and only a person holding exactly one of the two keys
 * ever finds out.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PAGES = [
  "app/t/[tenant]/p/[project]/field/loose-captures/page.tsx",
  "app/t/[tenant]/p/[project]/field/loose-captures/[captureId]/page.tsx",
] as const;

describe("the loose-capture inbox is gated the way the use-case gates it", () => {
  it.each(PAGES)("%s admits both keys, not only one", (page) => {
    const source = readFileSync(resolve(ROOT, page), "utf8");
    expect(source).toContain('can(ctx, "field.responses.read")');
    expect(source).toContain('can(ctx, "field.corrections.request")');
    // The narrow form that caused the defect: one key alone deciding the whole page.
    expect(source).not.toMatch(/if \(!can\(ctx, "field\.responses\.read"\)\) \{/);
  });

  it("the operational role holds one of the two keys and not the other", () => {
    const keys = PROJECT_ROLE_PERMISSIONS.FIELD_GIS_COORDINATOR;
    expect(keys).toContain("field.corrections.request");
    expect(keys).not.toContain("field.responses.read");
  });

  it("names a role that exists", () => {
    expect([...PROJECT_ROLES]).toContain("FIELD_GIS_COORDINATOR");
  });
});
