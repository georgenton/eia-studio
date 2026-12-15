import { loadMyWork, loadWorkspaceHeader } from "@eia/application";
import { can } from "@eia/domain";
import { notFound, redirect } from "next/navigation";

import { MyWork } from "@/components/field/my-work";
import { projectBreadcrumb, projectLabel, WorkspaceShell } from "@/components/workspace-shell";
import { getSessionUser } from "@/lib/context";
import { getDb } from "@/lib/db";
import { surfaceLabel } from "@/lib/labels";
import { getI18n } from "@/lib/locale";
import { projectPath } from "@/lib/navigation";
import { resolveSurfaceAccess } from "@/lib/surface-access";
import { PermissionDeniedState } from "@/lib/system-state";

export const dynamic = "force-dynamic";

/**
 * *Mi trabajo* — the parcels assigned to the person reading, as a sub-route of Trabajo de campo.
 *
 * ## Why this route exists
 *
 * `/field` chooses between two views by permission, and the choice is an `if`: a caller with
 * `field.read` gets the campaign summary, and only a caller *without* it falls through to their
 * own assignments. That was right while the two permissions never met — a technician held
 * `field.assignments.read_own` and nothing else, a coordinator held `field.read` and never
 * captured.
 *
 * `SOCIAL_FIELD_SPECIALIST` holds **both** (ADR-053): one person who codes what the study means
 * *and* walks the corridor. On the web they were handed the coordinator's summary and had no way
 * to reach their own parcels at all — the view existed, their permission was in force, and no
 * route rendered it.
 *
 * So the fix is a route rather than a change to the `if`. Reversing the branch would have taken
 * the summary away from somebody who may read it, and rendering both on one page would have made
 * *Trabajo de campo* mean two things at once. A sub-route beside *Asignación de predios* is the
 * shape this surface already uses, and the link appears for exactly the callers who hold the
 * permission.
 *
 * `/field` is unchanged: a technician with only `field.assignments.read_own` still lands on their
 * own work there, with no extra click.
 */
export default async function MyWorkPage({
  params,
}: {
  params: Promise<{ tenant: string; project: string }>;
}) {
  const { tenant, project } = await params;
  const access = await resolveSurfaceAccess(tenant, project, "field");

  if (access.kind === "unauthenticated") redirect("/sign-in");
  if (access.kind === "not-found") notFound();
  if (access.kind === "denied") {
    return (
      <main style={{ padding: "40px 26px" }}>
        <PermissionDeniedState
          backHref={`/t/${tenant}`}
          restrictedData={access.restrictedData}
          role={access.role}
        />
      </main>
    );
  }

  const { ctx, tenantSettings } = access;
  const i18n = await getI18n();
  const { t } = i18n;
  const sessionUser = await getSessionUser();
  const header = await loadWorkspaceHeader(getDb(), ctx);
  const basePath = projectPath(ctx.tenantSlug, project, "field");

  const shell = {
    ctx,
    tenantSettings,
    projects: header.projects,
    currentSurface: "field" as const,
    userName: sessionUser?.name ?? sessionUser?.email ?? t("shell.user"),
    userEmail: sessionUser?.email ?? null,
    breadcrumb: projectBreadcrumb(
      ctx,
      header.tenantName,
      projectLabel(header.projects, project),
      `${surfaceLabel(t, "field")} · ${t("field.myWorkTitle")}`,
      basePath,
    ),
  };

  /*
   * The same permission the inbox falls through on, checked here on its own. Reading *my*
   * assignments is not reading the project's: `loadMyWork` scopes to the caller's own membership
   * and the row-level policies of SECURITY.md §10b apply underneath either way.
   */
  if (!can(ctx, "field.assignments.read_own")) {
    return (
      <WorkspaceShell {...shell}>
        <div style={{ padding: "8px 0" }}>
          <PermissionDeniedState
            backHref={basePath}
            restrictedData={t("field.myWorkTitle")}
            role={ctx.projectRole ?? ctx.tenantRole}
          />
        </div>
      </WorkspaceShell>
    );
  }

  const assignments = await loadMyWork(getDb(), ctx);

  return (
    <WorkspaceShell {...shell}>
      <MyWork
        assignments={assignments}
        assignmentPath={(assignmentId) => `${basePath}/assignments/${assignmentId}`}
        i18n={i18n}
      />
    </WorkspaceShell>
  );
}
