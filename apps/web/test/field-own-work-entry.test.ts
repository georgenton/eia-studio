import { PROJECT_ROLE_PERMISSIONS } from "@eia/domain";
import { describe, expect, it } from "vitest";

/**
 * *Mi trabajo* has to be reachable by whoever may read their own assignments.
 *
 * `/field` chooses its view with an `if`: `field.read` → the campaign summary, otherwise
 * `field.assignments.read_own` → the caller's own parcels. That was total while no role held
 * both. `SOCIAL_FIELD_SPECIALIST` holds both (ADR-053), so the branch silently dropped the second
 * view, and the sub-route exists to give it back.
 *
 * These assertions are the premise the navigation rests on. If a later change grants
 * `field.assignments.read_own` to a coordinator, or takes it from the combined role, the link's
 * audience changes and that decision should be made deliberately rather than discovered on a
 * screen.
 */
const has = (role: keyof typeof PROJECT_ROLE_PERMISSIONS, key: string) =>
  (PROJECT_ROLE_PERMISSIONS[role] as ReadonlySet<string>).has(key);

describe("who needs an entry to their own work", () => {
  it("the social specialist who also captures holds both keys, so the inbox hides their parcels", () => {
    expect(has("SOCIAL_FIELD_SPECIALIST", "field.read")).toBe(true);
    expect(has("SOCIAL_FIELD_SPECIALIST", "field.assignments.read_own")).toBe(true);
  });

  it("keeps their social side: the entry is an addition, not a swap", () => {
    for (const key of ["social.read", "social.write", "social.coding.review"]) {
      expect(has("SOCIAL_FIELD_SPECIALIST", key)).toBe(true);
    }
  });

  it("a technician holds only the own-work key, so /field still lands on it with no extra click", () => {
    expect(has("FIELD_TECHNICIAN", "field.assignments.read_own")).toBe(true);
    expect(has("FIELD_TECHNICIAN", "field.read")).toBe(false);
  });

  it.each(["COORDINATOR", "COORDINATOR_GIS", "COORDINATOR_REVIEWER"] as const)(
    "%s reads the project's work and not a list of their own, so no link is offered",
    (role) => {
      expect(has(role, "field.read")).toBe(true);
      expect(has(role, "field.assignments.read_own")).toBe(false);
    },
  );
});
