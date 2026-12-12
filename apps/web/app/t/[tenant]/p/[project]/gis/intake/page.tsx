import { loadCorridorStage, loadWorkspaceHeader } from "@eia/application";
import { notFound, redirect } from "next/navigation";

import { CorridorIntake } from "@/components/gis/corridor-intake";
import { projectBreadcrumb, projectLabel, WorkspaceShell } from "@/components/workspace-shell";
import { getSessionUser } from "@/lib/context";
import { getDb } from "@/lib/db";
import { surfaceLabel } from "@/lib/labels";
import { getI18n } from "@/lib/locale";
import { projectPath } from "@/lib/navigation";
import { accessForDomainError, resolveSurfaceAccess } from "@/lib/surface-access";
import { PermissionDeniedState } from "@/lib/system-state";

export const dynamic = "force-dynamic";

/**
 * *Carga de cartografía* — the staged delivery (ADR-045).
 *
 * Access follows the one capability policy (ADR-016): `gis.parcels` must be effective or the route
 * answers 404, exactly as `/gis` does. The read model then re-checks `gis.maps`, `gis.parcels` and
 * `parcels.read`, so a reader who may see the map sees which stage the project is at.
 *
 * **Importing is a second question.** `geometry.import` is held by `PROJECT_DATA_MANAGER` and
 * `GIS_SPECIALIST`; a `COORDINATOR` holds `parcels.write` and not this, so they read the page and
 * the form is absent — and both server actions refuse them again at the use-case, because hiding a
 * form is not authorization.
 */
export default async function GisIntakePage({
  params,
}: {
  params: Promise<{ tenant: string; project: string }>;
}) {
  const { tenant, project } = await params;
  const access = await resolveSurfaceAccess(tenant, project, "gis");

  if (access.kind === "unauthenticated") redirect("/sign-in");
  if (access.kind === "not-found") notFound();
  if (access.kind === "denied") {
    return (
      <main style={{ padding: "40px 26px" }}>
        <PermissionDeniedState
          role={access.role}
          restrictedData={access.restrictedData}
          backHref={`/t/${tenant}`}
        />
      </main>
    );
  }

  const { ctx, tenantSettings } = access;
  const i18n = await getI18n();
  const { t } = i18n;
  const sessionUser = await getSessionUser();
  const header = await loadWorkspaceHeader(getDb(), ctx);

  const shell = {
    ctx,
    tenantSettings,
    projects: header.projects,
    currentSurface: "gis" as const,
    userName: sessionUser?.name ?? sessionUser?.email ?? t("shell.user"),
    userEmail: sessionUser?.email ?? null,
    breadcrumb: projectBreadcrumb(
      ctx,
      header.tenantName,
      projectLabel(header.projects, project),
      `${surfaceLabel(t, "gis")} · ${t("gis.intake.title")}`,
    ),
  };

  let view;
  try {
    view = await loadCorridorStage(getDb(), ctx);
  } catch (error) {
    const outcome = accessForDomainError(error);
    if (outcome?.kind === "not-found") notFound();
    if (outcome?.kind === "denied") {
      return (
        <WorkspaceShell {...shell}>
          <PermissionDeniedState
            role={outcome.role}
            restrictedData={outcome.restrictedData}
            backHref={projectPath(ctx.tenantSlug, project, "gis")}
          />
        </WorkspaceShell>
      );
    }
    throw error;
  }

  return (
    <WorkspaceShell {...shell}>
      <CorridorIntake project={project} tenant={ctx.tenantSlug} view={view} />
    </WorkspaceShell>
  );
}
