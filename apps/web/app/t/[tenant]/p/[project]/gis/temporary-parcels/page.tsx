import {
  listTemporaryParcelChoices,
  listTemporaryParcels,
  loadWorkspaceHeader,
} from "@eia/application";
import { can } from "@eia/domain";
import { notFound, redirect } from "next/navigation";

import { TemporaryParcelsSurface } from "@/components/gis/temporary-parcels";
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
 * *Predios temporales por revisar* — a sub-surface of Cartografía y predios (migración 0073).
 *
 * It lives here rather than under Trabajo de campo because the question it asks is cartographic:
 * *is this a parcel we have, one we are missing, or neither?* The route policy is `gis.parcels`,
 * through the one place that decides it (ADR-016).
 *
 * Reading the queue is `field.temporary_parcels.review` — its own permission, verified here, in
 * the use-case, and once more by the row-level policy. It is deliberately **not**
 * `field.responses.read`: a cartographer settles where a parcel is without reading what a household
 * answered, and nothing on this page is an answer, a photograph or a person.
 */
export default async function TemporaryParcelsPage({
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
  const gisPath = projectPath(ctx.tenantSlug, project, "gis");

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
      `${surfaceLabel(t, "gis")} · ${t("field.temporaryParcels.title")}`,
      gisPath,
    ),
  };

  if (!can(ctx, "field.temporary_parcels.review")) {
    return (
      <WorkspaceShell {...shell}>
        <div style={{ padding: "8px 0" }}>
          <PermissionDeniedState
            backHref={gisPath}
            restrictedData={t("field.temporaryParcels.title")}
            role={ctx.projectRole ?? ctx.tenantRole}
          />
        </div>
      </WorkspaceShell>
    );
  }

  let temporaryParcels;
  let parcels;
  try {
    temporaryParcels = await listTemporaryParcels(getDb(), ctx);
    // The choices for a *matches an existing parcel* decision. Read here rather than inside the
    // queue so the page makes one decision about what the reviewer may name.
    parcels = await listTemporaryParcelChoices(getDb(), ctx);
  } catch (error) {
    const outcome = accessForDomainError(error);
    if (outcome?.kind === "not-found") notFound();
    if (outcome?.kind === "denied") {
      return (
        <WorkspaceShell {...shell}>
          <div style={{ padding: "8px 0" }}>
            <PermissionDeniedState
              backHref={gisPath}
              restrictedData={outcome.restrictedData}
              role={outcome.role}
            />
          </div>
        </WorkspaceShell>
      );
    }
    throw error;
  }

  return (
    <WorkspaceShell {...shell}>
      <TemporaryParcelsSurface
        parcels={parcels}
        project={project}
        temporaryParcels={temporaryParcels}
        tenant={ctx.tenantSlug}
      />
    </WorkspaceShell>
  );
}
