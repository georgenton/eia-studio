import { describe, expect, it } from "vitest";

import {
  CAPTURE_PROJECT_ROLES,
  PERMISSIONS_HELD_BY_NO_ROLE,
  PROJECT_ROLE_PERMISSIONS,
  PROJECT_ROLES,
  projectRolesWithPermission,
  type ProjectPermission,
  type ProjectRole,
} from "../src/index";

/**
 * The three combined profiles (ADR-053).
 *
 * Three people on this programme hold more than one job and a `project_membership` stores one
 * role. Each combination is the **union** of roles that already exist, so the assertions here are
 * about two things a reviewer should be able to check without reading the implementation: that a
 * combination contains every part it names, and that it contains nothing else.
 */
const COMBINATIONS: ReadonlyArray<{
  readonly combined: ProjectRole;
  readonly parts: readonly ProjectRole[];
}> = [
  { combined: "COORDINATOR_GIS", parts: ["COORDINATOR", "PROJECT_DATA_MANAGER", "GIS_SPECIALIST"] },
  {
    combined: "COORDINATOR_REVIEWER",
    parts: ["COORDINATOR", "ENVIRONMENTAL_SPECIALIST", "REVIEWER"],
  },
  { combined: "SOCIAL_FIELD_SPECIALIST", parts: ["SOCIAL_SPECIALIST", "FIELD_TECHNICIAN"] },
];

describe("combined project roles", () => {
  it.each(COMBINATIONS)("$combined is in the catalogue exactly once", ({ combined }) => {
    expect(PROJECT_ROLES.filter((value) => value === combined)).toHaveLength(1);
  });

  it.each(COMBINATIONS)("$combined holds every key of every part", ({ combined, parts }) => {
    const held = PROJECT_ROLE_PERMISSIONS[combined];
    for (const part of parts) {
      for (const key of PROJECT_ROLE_PERMISSIONS[part]) {
        expect(held.has(key), `${combined} must hold ${key} because ${part} does`).toBe(true);
      }
    }
  });

  /**
   * The other half, and the one that matters: a union adds nothing of its own. Without this a
   * combination would be a place to quietly grant a key no part of it holds.
   */
  it.each(COMBINATIONS)("$combined holds nothing its parts do not", ({ combined, parts }) => {
    const union = new Set<ProjectPermission>(
      parts.flatMap((part) => [...PROJECT_ROLE_PERMISSIONS[part]]),
    );
    for (const key of PROJECT_ROLE_PERMISSIONS[combined]) {
      expect(union.has(key), `${combined} holds ${key}, which no part of it holds`).toBe(true);
    }
  });

  /** The one key that is never a role's, however the roles are combined (ADR-043). */
  it("no combination grants an authorization that belongs to a person", () => {
    for (const { combined } of COMBINATIONS) {
      for (const key of PERMISSIONS_HELD_BY_NO_ROLE) {
        expect(PROJECT_ROLE_PERMISSIONS[combined].has(key)).toBe(false);
      }
    }
  });

  /**
   * What the three were added for, stated as the three gaps.
   *
   * Each line is a key the combination needs and the single role it was given instead could not
   * provide — the reason a reduced profile was the wrong answer rather than a smaller one.
   */
  it("closes the three gaps the staff list names", () => {
    // Cartography: a coordinator cannot import geometry (ADR-052 refused to widen the role).
    expect(PROJECT_ROLE_PERMISSIONS.COORDINATOR.has("geometry.import")).toBe(false);
    expect(PROJECT_ROLE_PERMISSIONS.COORDINATOR_GIS.has("geometry.import")).toBe(true);

    // Review: coordinating is not reviewing (TENANCY.md §3.3).
    for (const key of ["quality.review", "reports.review", "social.coding.review"] as const) {
      expect(PROJECT_ROLE_PERMISSIONS.COORDINATOR.has(key)).toBe(false);
      expect(PROJECT_ROLE_PERMISSIONS.COORDINATOR_REVIEWER.has(key)).toBe(true);
    }

    // Field: a social specialist cannot capture.
    for (const key of ["field.capture", "field.assignments.read_own", "media.upload"] as const) {
      expect(PROJECT_ROLE_PERMISSIONS.SOCIAL_SPECIALIST.has(key)).toBe(false);
      expect(PROJECT_ROLE_PERMISSIONS.SOCIAL_FIELD_SPECIALIST.has(key)).toBe(true);
    }
    // …and keeps the social half, which is the half a role swap would have lost.
    for (const key of ["social.write", "social.coding.review", "field.responses.read"] as const) {
      expect(PROJECT_ROLE_PERMISSIONS.SOCIAL_FIELD_SPECIALIST.has(key)).toBe(true);
    }
  });

  /**
   * The eligibility list five SQL predicates now use. It must be derived, because the failure it
   * replaces was a literal that stopped meaning what it said.
   */
  describe("CAPTURE_PROJECT_ROLES", () => {
    it("is exactly the roles that hold field.capture", () => {
      expect([...CAPTURE_PROJECT_ROLES].sort()).toEqual(
        [...projectRolesWithPermission("field.capture")].sort(),
      );
      expect([...CAPTURE_PROJECT_ROLES].sort()).toEqual(
        ["FIELD_TECHNICIAN", "SOCIAL_FIELD_SPECIALIST"].sort(),
      );
    });

    it("admits no role that cannot capture", () => {
      for (const role of CAPTURE_PROJECT_ROLES) {
        expect(PROJECT_ROLE_PERMISSIONS[role].has("field.capture")).toBe(true);
      }
      for (const role of PROJECT_ROLES) {
        if (PROJECT_ROLE_PERMISSIONS[role].has("field.capture")) {
          expect(CAPTURE_PROJECT_ROLES).toContain(role);
        }
      }
    });
  });
});
