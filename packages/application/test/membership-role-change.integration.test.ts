import { withDbContext } from "@eia/db";
import { PermissionDenied, type SessionUser } from "@eia/domain";

import {
  createProjectMembership,
  createTenantMembership,
  createUser,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  setTenantCapability,
  type TwoTenantWorld,
} from "@eia/testing";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import {
  addProjectMembership,
  buildRequestContext,
  changeProjectMembershipRole,
  loadProjectIntake,
} from "../src/index";

/**
 * Corregir el papel de alguien que ya está en el proyecto, contra una base real.
 *
 * Hasta ahora no se podía: `addProjectMembership` sólo inserta y el índice único impide una
 * segunda fila para la misma persona —correctamente, porque una persona tiene un papel—, de modo
 * que un papel asignado una vez sólo se cambiaba tocando la fila a mano, sin dejar constancia de
 * quién lo decidió.
 *
 * Lo que se comprueba aquí es lo que una prueba unitaria no puede: que el permiso se aplica sobre
 * el contexto resuelto de verdad, que **nadie se cambia a sí mismo**, que una membresía de otro
 * proyecto no se encuentra desde éste, y que la auditoría guarda el papel anterior y el nuevo.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;
let coordinator: { id: string; email: string };
let specialist: { id: string; email: string };
let specialistMembershipId: string;
let foreignMembershipId: string;

async function contextFor(user: { id: string; email: string }, projectSlug: string) {
  const sessionUser: SessionUser = {
    subject: user.id,
    email: user.email,
    name: null,
    emailVerified: true,
  };
  return buildRequestContext(db.runtime, {
    sessionUser,
    tenantSlug: w.tenantA.slug,
    projectSlug,
  });
}

async function member(label: string, role: string, projectId: string) {
  const user = await createUser(db.migrator, label);
  const tenantMembership = await createTenantMembership(db.migrator, {
    tenantId: w.tenantA.id,
    userId: user.id,
    role: "MEMBER",
  });
  const projectMembership = await createProjectMembership(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    tenantMembershipId: tenantMembership.id,
    role: role as never,
  });
  return { user, membershipId: projectMembership.id, tenantMembershipId: tenantMembership.id };
}

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  for (const key of ["core.projects", "gis.maps", "gis.parcels", "field.surveys"] as const) {
    await setTenantCapability(db.migrator, {
      tenantId: w.tenantA.id,
      key,
      entitled: true,
      enabled: true,
    });
  }
  coordinator = (await member("role-change-coordinator", "COORDINATOR", w.projectX.id)).user;
  const s = await member("role-change-specialist", "SOCIAL_SPECIALIST", w.projectX.id);
  specialist = s.user;
  specialistMembershipId = s.membershipId;
  // Somebody on the tenant's *other* project, to prove the lookup is scoped by the context.
  foreignMembershipId = (await member("role-change-elsewhere", "VIEWER", w.projectY.id))
    .membershipId;
});

describe("changeProjectMembershipRole", () => {
  it("changes a role, and records the previous one in the audit log", async () => {
    const ctx = await contextFor(coordinator, w.projectX.slug);
    const outcome = await changeProjectMembershipRole(db.runtime, ctx, {
      membershipId: specialistMembershipId,
      role: "REVIEWER",
    });
    expect(outcome.previousRole).toBe("SOCIAL_SPECIALIST");

    const view = await loadProjectIntake(db.runtime, ctx);
    const row = view.team.find((m) => m.membershipId === specialistMembershipId);
    expect(row?.role).toBe("REVIEWER");

    const audited = await db.migrator.execute<{
      object_id: string;
      details: { from: string; to: string };
    }>(sql`
      select object_id, details from audit.log
       where action = 'project.membership.role_changed'
       order by occurred_at desc limit 1
    `);
    expect(audited.rows[0]?.object_id).toBe(specialistMembershipId);
    expect(audited.rows[0]?.details).toMatchObject({ from: "SOCIAL_SPECIALIST", to: "REVIEWER" });
  });

  /**
   * The rule the product already applies to capture authorization — nobody authorizes themselves —
   * applied to the papel itself. A coordinator who could grant themselves `REVIEWER` would be able
   * to settle the findings of their own project's review, which is the separation the Control de
   * consistencia exists to hold; the union of coordination and review (ADR-053) makes that door
   * easier to push, not harder.
   */
  it("refuses to change the caller's own role", async () => {
    const ctx = await contextFor(coordinator, w.projectX.slug);
    const view = await loadProjectIntake(db.runtime, ctx);
    const own = view.team.find((m) => m.isSelf);
    expect(own).toBeDefined();
    expect(own?.role).toBe("COORDINATOR");
    await expect(
      changeProjectMembershipRole(db.runtime, ctx, {
        membershipId: own!.membershipId,
        role: "REVIEWER",
      }),
    ).rejects.toBeInstanceOf(PermissionDenied);
  });

  it("does not find a membership of another project of the same tenant", async () => {
    const ctx = await contextFor(coordinator, w.projectX.slug);
    await expect(
      changeProjectMembershipRole(db.runtime, ctx, {
        membershipId: foreignMembershipId,
        role: "COORDINATOR",
      }),
    ).rejects.toThrow(/not found/);
  });

  it("denies a caller who may read the team but not manage it", async () => {
    const ctx = await contextFor(specialist, w.projectX.slug);
    await expect(
      changeProjectMembershipRole(db.runtime, ctx, {
        membershipId: specialistMembershipId,
        role: "VIEWER",
      }),
    ).rejects.toBeInstanceOf(PermissionDenied);
  });

  /** A role the product does not have cannot be written, whatever a client posts. */
  it("refuses a role outside the catalogue", async () => {
    const ctx = await contextFor(coordinator, w.projectX.slug);
    await expect(
      changeProjectMembershipRole(db.runtime, ctx, {
        membershipId: specialistMembershipId,
        role: "SUPER_ADMIN",
      }),
    ).rejects.toThrow(/invalid membership role input/);
  });

  /** Adding is unchanged: the new path does not become a way to insert a duplicate. */
  it("still refuses a second membership for the same person", async () => {
    const ctx = await contextFor(coordinator, w.projectX.slug);
    const view = await loadProjectIntake(db.runtime, ctx);
    const row = view.team.find((m) => m.membershipId === specialistMembershipId);
    expect(row).toBeDefined();
    const tenantMembershipId = await withDbContext(
      db.migrator,
      { userId: coordinator.id, tenantId: w.tenantA.id, projectId: w.projectX.id },
      async (tx) => {
        const r = await tx.execute<{ tenant_membership_id: string }>(sql`
          select tenant_membership_id from app.project_membership
          where id = ${specialistMembershipId}::uuid
        `);
        return r.rows[0]!.tenant_membership_id;
      },
    );
    await expect(
      addProjectMembership(db.runtime, ctx, { tenantMembershipId, role: "VIEWER" }),
    ).rejects.toThrow();
  });
});
