import { describe, expect, it } from "vitest";

import { PROJECT_ROLE_PERMISSIONS, PROJECT_ROLES, type ProjectPermission } from "../src/index";

/**
 * *Coordinación de campo y cartografía* (ADR-052).
 *
 * The role exists because one person does both halves and a project membership stores one role.
 * This file is the definition of it that a reviewer can read: the eleven keys it holds, the
 * fourteen it must not, and the two statements about the catalogue that make it the *smallest*
 * change rather than a widening of somebody else's role.
 */
describe("FIELD_GIS_COORDINATOR", () => {
  const role = PROJECT_ROLE_PERMISSIONS.FIELD_GIS_COORDINATOR as ReadonlySet<string>;

  it("is in the catalogue exactly once", () => {
    expect(PROJECT_ROLES.filter((value) => value === "FIELD_GIS_COORDINATOR")).toHaveLength(1);
  });

  /** The gap it closes, stated as the gap: neither existing role holds both halves. */
  it("closes a combination no existing role held", () => {
    const gis = PROJECT_ROLE_PERMISSIONS.GIS_SPECIALIST as ReadonlySet<string>;
    const coordinator = PROJECT_ROLE_PERMISSIONS.COORDINATOR as ReadonlySet<string>;
    const manager = PROJECT_ROLE_PERMISSIONS.PROJECT_DATA_MANAGER as ReadonlySet<string>;

    expect(gis.has("geometry.import")).toBe(true);
    expect(gis.has("field.assignments.manage")).toBe(false);
    expect(coordinator.has("field.assignments.manage")).toBe(true);
    expect(coordinator.has("geometry.import")).toBe(false);
    expect(manager.has("geometry.import")).toBe(true);
    expect(manager.has("field.assignments.manage")).toBe(false);

    expect(role.has("geometry.import")).toBe(true);
    expect(role.has("field.assignments.manage")).toBe(true);
  });

  it("holds the eleven keys the two halves need, and no twelfth", () => {
    const expected: readonly ProjectPermission[] = [
      "project.intake.read",
      "parcels.read",
      "parcels.write",
      "geometry.import",
      "field.read",
      "field.assignments.manage",
      "field.temporary_parcels.review",
      "field.corrections.request",
      "documents.read",
      "quality.read",
      "provenance.read",
    ];
    expect([...role].sort()).toEqual([...expected].sort());
  });

  /**
   * The shape of the role is what is absent from it. Each line below is a decision: coordinating
   * where an interview belongs is not reading it, and importing a territory is not administering
   * a project.
   */
  it("reads no household's answers and settles nothing it should not", () => {
    for (const absent of [
      "field.responses.read",
      "pii.read",
      "pii.export",
      "field.capture",
      "field.capture.authorized",
      "field.instruments.publish",
      "field.campaigns.manage",
      "project.configure",
      "project.members.manage",
      "portal.publish",
      "portal.preview",
      "reports.write",
      "deliverables.approve",
      "quality.review",
      "social.read",
      "social.write",
      "social.coding.review",
    ]) {
      expect(role.has(absent), `FIELD_GIS_COORDINATOR must not hold ${absent}`).toBe(false);
    }
  });

  /**
   * The alternative that was refused, asserted so that taking it later is a visible change.
   *
   * Adding `geometry.import` to `COORDINATOR` would have been one line and would have granted a
   * territory-replacing write to every coordinator of every project of every tenant.
   */
  it("did not widen COORDINATOR or GIS_SPECIALIST to get there", () => {
    expect(
      (PROJECT_ROLE_PERMISSIONS.COORDINATOR as ReadonlySet<string>).has("geometry.import"),
    ).toBe(false);
    expect(
      (PROJECT_ROLE_PERMISSIONS.GIS_SPECIALIST as ReadonlySet<string>).has(
        "field.assignments.manage",
      ),
    ).toBe(false);
  });
});
