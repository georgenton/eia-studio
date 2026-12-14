import {
  listLooseLinkChoices,
  loadLooseCaptureDetail,
  loadWorkspaceHeader,
} from "@eia/application";
import { can } from "@eia/domain";
import { notFound, redirect } from "next/navigation";

import { LooseCaptureDetailSurface } from "@/components/field/loose-capture-detail";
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
 * One interview, its answers and every destination ever recorded for it.
 *
 * A capture of another project, of another organisation, or one this caller may not read answers
 * {@link notFound} — the use-case raises `NotFound` and this page does not distinguish the three,
 * because a distinguishable error confirms the row exists (ADR-016).
 *
 * The destination choices are loaded only for a caller who may decide one
 * (`field.corrections.request`); a reviewer reads the interview and is told, in a line, that
 * deciding is the coordination's.
 */
export default async function LooseCaptureDetailPage({
  params,
}: {
  params: Promise<{ tenant: string; project: string; captureId: string }>;
}) {
  const { tenant, project, captureId } = await params;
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
  const listPath = `${fieldPath}/loose-captures`;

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
      listPath,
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

  const canLink = can(ctx, "field.corrections.request");

  let detail;
  let choices;
  try {
    detail = await loadLooseCaptureDetail(getDb(), ctx, captureId);
    choices = canLink ? await listLooseLinkChoices(getDb(), ctx, captureId) : null;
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
      <LooseCaptureDetailSurface
        canLink={canLink}
        choices={choices}
        detail={detail}
        i18n={i18n}
        listPath={listPath}
        project={project}
        tenant={tenant}
      />
    </WorkspaceShell>
  );
}
