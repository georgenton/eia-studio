import { listLooseCaptures, loadWorkspaceHeader } from "@eia/application";
import { can } from "@eia/domain";
import { notFound, redirect } from "next/navigation";

import { LooseCapturesSurface } from "@/components/field/loose-captures";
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
 * *Encuestas por vincular* — a sub-surface of Trabajo de campo (migración 0066).
 *
 * The route policy is `field.surveys`, through the one place that decides it (ADR-016): a project
 * where field work is not effective answers 404 rather than naming a capability. Reading the inbox
 * then needs `field.responses.read`, because a loose capture is a community's answers and sits
 * behind the same door as any response (SECURITY.md §10b) — and the read model checks it again,
 * so this page is not where that is decided.
 */
export default async function LooseCapturesPage({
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
  const fieldPath = projectPath(ctx.tenantSlug, project, "field");
  const basePath = `${fieldPath}/loose-captures`;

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
      `${surfaceLabel(t, "field")} · ${t("field.looseCaptures.title")}`,
      fieldPath,
    ),
  };

  /*
   * La misma regla que `assertMayReadLooseInbox` (ADR-052 §4), no una más estrecha. Hasta aquí la
   * página exigía `field.responses.read` mientras la capa de aplicación ya admitía
   * `field.corrections.request`, así que el rol que existe precisamente para ubicar estas
   * entrevistas leía «no tienes acceso» en la única pantalla desde la que se ubican. Las respuestas
   * siguen sin venir: las niega la base, no esta línea.
   */
  if (!can(ctx, "field.responses.read") && !can(ctx, "field.corrections.request")) {
    return (
      <WorkspaceShell {...shell}>
        <div style={{ padding: "8px 0" }}>
          <PermissionDeniedState
            backHref={fieldPath}
            restrictedData={t("field.looseCaptures.title")}
            role={ctx.projectRole ?? ctx.tenantRole}
          />
        </div>
      </WorkspaceShell>
    );
  }

  let captures;
  try {
    captures = await listLooseCaptures(getDb(), ctx);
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
      <LooseCapturesSurface basePath={basePath} captures={captures} i18n={i18n} />
    </WorkspaceShell>
  );
}
