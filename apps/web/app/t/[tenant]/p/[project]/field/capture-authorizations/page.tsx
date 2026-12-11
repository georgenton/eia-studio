import {
  listCaptureAuthorizationOptions,
  listCaptureAuthorizations,
  loadWorkspaceHeader,
} from "@eia/application";
import { can } from "@eia/domain";
import { notFound, redirect } from "next/navigation";

import { CaptureAuthorizationSurface } from "@/components/field/capture-authorization-surface";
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
 * *Autorización de captura propia* — a sub-route of Trabajo de campo (ADR-043).
 *
 * A sub-route rather than a rail item: it is the same operation and the same people the field
 * surfaces already show, looked at from the question *who, exceptionally, may capture?* A rail
 * entry would imply a module, and this is one coordinator decision about one person.
 *
 * `field.campaigns.manage` guards it — the coordinator's key, the one that already means *this
 * operation happens and these are its terms*. Nothing was added to any role to open this page.
 */
export default async function CaptureAuthorizationsPage({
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
  const { t } = await getI18n();
  const sessionUser = await getSessionUser();
  const header = await loadWorkspaceHeader(getDb(), ctx);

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
      `${surfaceLabel(t, "field")} · ${t("field.captureAuthorization.title")}`,
      projectPath(ctx.tenantSlug, project, "field"),
    ),
  };

  if (!can(ctx, "field.campaigns.manage")) {
    return (
      <WorkspaceShell {...shell}>
        <div style={{ padding: "8px 0" }}>
          <PermissionDeniedState
            backHref={projectPath(ctx.tenantSlug, project, "field")}
            restrictedData={t("field.captureAuthorization.title")}
            role={ctx.projectRole ?? ctx.tenantRole}
          />
        </div>
      </WorkspaceShell>
    );
  }

  const [options, authorizations] = await Promise.all([
    listCaptureAuthorizationOptions(getDb(), ctx),
    listCaptureAuthorizations(getDb(), ctx),
  ]);

  return (
    <WorkspaceShell {...shell}>
      <CaptureAuthorizationSurface
        authorizations={authorizations}
        options={options}
        project={project}
        tenant={tenant}
      />
    </WorkspaceShell>
  );
}
