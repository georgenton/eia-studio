import { loadSurveyResponseDetail, loadWorkspaceHeader } from "@eia/application";
import { can } from "@eia/domain";
import { notFound, redirect } from "next/navigation";

import { ResponseDetailSurface } from "@/components/field/response-detail";
import { projectBreadcrumb, projectLabel, WorkspaceShell } from "@/components/workspace-shell";
import { getSessionUser } from "@/lib/context";
import { getDb } from "@/lib/db";
import { surfaceLabel } from "@/lib/labels";
import { getI18n } from "@/lib/locale";
import { projectPath } from "@/lib/navigation";
import { accessForDomainError, resolveSurfaceAccess } from "@/lib/surface-access";
import { PermissionDeniedState } from "@/lib/system-state";

export const dynamic = "force-dynamic";

/** One interview, read against the version it was answered with. Nothing here writes (ADR-059). */
export default async function ResponseDetailPage({
  params,
}: {
  params: Promise<{ tenant: string; project: string; instanceId: string }>;
}) {
  const { tenant, project, instanceId } = await params;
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
  const fieldPath = projectPath(ctx.tenantSlug, project, "field");
  const listPath = `${fieldPath}/responses`;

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
      `${surfaceLabel(t, "field")} · ${t("field.responses.title")}`,
      listPath,
    ),
  };

  if (!can(ctx, "field.responses.read")) {
    return (
      <WorkspaceShell {...shell}>
        <div style={{ padding: "8px 0" }}>
          <PermissionDeniedState
            backHref={fieldPath}
            restrictedData={t("field.responses.title")}
            role={ctx.projectRole ?? ctx.tenantRole}
          />
        </div>
      </WorkspaceShell>
    );
  }

  let detail;
  try {
    // El mismo formateo que el resto del producto: coma decimal en es-EC. El modelo de lectura
    // no decide cómo se lee una cifra, y por eso recibe la función en lugar de elegirla.
    detail = await loadSurveyResponseDetail(getDb(), ctx, instanceId, (value) =>
      /* Sin redondear: lo que se lee en la ficha es lo que se capturó, no un indicador. */
      i18n.fmt.exact(value),
    );
  } catch (error) {
    const outcome = accessForDomainError(error);
    if (outcome?.kind === "not-found") notFound();
    if (outcome?.kind === "denied") {
      return (
        <WorkspaceShell {...shell}>
          <div style={{ padding: "8px 0" }}>
            <PermissionDeniedState
              backHref={listPath}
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
      <ResponseDetailSurface
        backHref={listPath}
        basePath={`${listPath}/${instanceId}`}
        workspacePath={`/t/${tenant}/p/${project}`}
        canExport={can(ctx, "field.responses.export")}
        detail={detail}
        i18n={i18n}
      />
    </WorkspaceShell>
  );
}
