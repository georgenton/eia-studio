import { loadSurveyResponses, loadWorkspaceHeader } from "@eia/application";
import { can } from "@eia/domain";
import { notFound, redirect } from "next/navigation";

import { ResponsesSurface } from "@/components/field/responses";
import { projectBreadcrumb, projectLabel, WorkspaceShell } from "@/components/workspace-shell";
import { getSessionUser } from "@/lib/context";
import { getDb } from "@/lib/db";
import { parseResponseFilters } from "@/lib/field-response-filters";
import { surfaceLabel } from "@/lib/labels";
import { getI18n } from "@/lib/locale";
import { projectPath } from "@/lib/navigation";
import { accessForDomainError, resolveSurfaceAccess } from "@/lib/surface-access";
import { PermissionDeniedState } from "@/lib/system-state";

export const dynamic = "force-dynamic";

/**
 * *Encuestas y respuestas* — a sub-surface of Trabajo de campo (ADR-059).
 *
 * The route policy is `field.surveys`, through the one place that decides it (ADR-016). Reading
 * then needs `field.responses.read`, because this is a household's answers and sits behind the door
 * SECURITY.md §10b describes; the read model checks it again, so this page is not where it is
 * decided. Exporting is the separate `field.responses.export`, and a role without it sees the list
 * and no download button — never a button that fails.
 */
export default async function ResponsesPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string; project: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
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
  const fieldPath = projectPath(ctx.tenantSlug, project, "field");
  const basePath = `${fieldPath}/responses`;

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
      fieldPath,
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

  const parsed = parseResponseFilters(await searchParams);

  let list;
  try {
    list = await loadSurveyResponses(getDb(), ctx, parsed.filters);
  } catch (error) {
    const outcome = accessForDomainError(error);
    if (outcome?.kind === "not-found") notFound();
    if (outcome?.kind === "denied") {
      return (
        <WorkspaceShell {...shell}>
          <div style={{ padding: "8px 0" }}>
            <PermissionDeniedState
              backHref={fieldPath}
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
      <ResponsesSurface
        basePath={basePath}
        canExport={can(ctx, "field.responses.export")}
        filters={parsed.values}
        i18n={i18n}
        list={list}
      />
    </WorkspaceShell>
  );
}
