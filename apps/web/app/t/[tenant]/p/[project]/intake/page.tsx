import {
  listPersonalCaptureAuthorizations,
  loadProjectIntake,
  loadSurveyAuthoring,
  loadWorkspaceHeader,
  type PersonalCaptureAuthorizationRow,
  type SurveyAuthoringView,
} from "@eia/application";
import { authorizesPersonalCapture, can } from "@eia/domain";
import { notFound, redirect } from "next/navigation";

import { ProjectIntake } from "@/components/intake/project-intake";
import { isIntakeStage } from "@/components/intake/stages";
import { projectBreadcrumb, projectLabel, WorkspaceShell } from "@/components/workspace-shell";
import { getSessionUser } from "@/lib/context";
import { getDb } from "@/lib/db";
import { storageReadiness } from "@/lib/storage";
import { surfaceLabel } from "@/lib/labels";
import { getI18n } from "@/lib/locale";
import { projectPath } from "@/lib/navigation";
import { accessForDomainError, resolveSurfaceAccess } from "@/lib/surface-access";
import { PermissionDeniedState } from "@/lib/system-state";

export const dynamic = "force-dynamic";

/**
 * *Preparar proyecto* (ADR-030).
 *
 * `core.projects` gates the route — preparing a project is not a module a tenant buys, it is the
 * project — and `project.intake.read` gates the content. A technician has the capability and not
 * the permission, and gets the denial state rather than a 404, because the surface exists for this
 * project and the answer is about *them* (ADR-016).
 */
export default async function ProjectIntakePage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string; project: string }>;
  searchParams: Promise<{ stage?: string; version?: string }>;
}) {
  const { tenant, project } = await params;
  const { stage: rawStage, version: rawVersion } = await searchParams;
  const access = await resolveSurfaceAccess(tenant, project, "intake");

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
  const basePath = projectPath(ctx.tenantSlug, project, "intake");

  const shell = {
    ctx,
    tenantSettings,
    projects: header.projects,
    currentSurface: "intake" as const,
    userName: sessionUser?.name ?? sessionUser?.email ?? t("shell.user"),
    userEmail: sessionUser?.email ?? null,
    breadcrumb: projectBreadcrumb(
      ctx,
      header.tenantName,
      projectLabel(header.projects, project),
      surfaceLabel(t, "intake"),
    ),
  };

  if (!can(ctx, "project.intake.read")) {
    return (
      <WorkspaceShell {...shell}>
        <div style={{ padding: "8px 0" }}>
          <PermissionDeniedState
            role={ctx.projectRole ?? ctx.tenantRole}
            restrictedData={t("intake.title")}
            backHref={projectPath(ctx.tenantSlug, project, "")}
          />
        </div>
      </WorkspaceShell>
    );
  }

  let view;
  try {
    view = await loadProjectIntake(getDb(), ctx, storageReadiness());
  } catch (error) {
    const outcome = accessForDomainError(error);
    if (outcome?.kind === "not-found") notFound();
    if (outcome?.kind === "denied") {
      return (
        <WorkspaceShell {...shell}>
          <PermissionDeniedState
            role={outcome.role}
            restrictedData={outcome.restrictedData}
            backHref={projectPath(ctx.tenantSlug, project, "")}
          />
        </WorkspaceShell>
      );
    }
    throw error;
  }

  /*
   * The questionnaires stage reads its own model (ADR-037), and only when it is the stage being
   * looked at: authoring is the largest read on this page and the other seven stages have no use
   * for it. A caller who may not read it gets `null` and the stage falls back to the summary it
   * has always shown, rather than a denial for a page they are otherwise entitled to.
   */
  let authoring: SurveyAuthoringView | null = null;
  const stage = isIntakeStage(rawStage) ? rawStage : "project";
  if (stage === "surveys") {
    try {
      authoring = await loadSurveyAuthoring(getDb(), ctx, rawVersion ?? null);
    } catch (error) {
      // `accessForDomainError` answers `null` for anything that is not an access outcome, and an
      // unexpected error must still reach the error boundary rather than becoming a quiet fallback.
      if (accessForDomainError(error) === null) throw error;
    }
  }

  /*
   * The capture authorization, read the same way and for the same reason (ADR-057, TD-190): only
   * on the stage that shows it, and a caller who may not read it falls back to `null` rather than
   * losing a page they are entitled to. Reading the list is `field.read`; **writing** one is
   * `security.manage`, which is why the two are resolved separately — a coordinator sees which
   * authorization governs their project and cannot enter or withdraw one.
   */
  let captureAuthorizations: readonly PersonalCaptureAuthorizationRow[] | null = null;
  /*
   * Which one is in force is decided **here**, with the server's clock and the domain's own
   * predicate — the same `authorizesPersonalCapture` the four capture gates call. Deriving it in
   * the browser would let a device with a wrong clock show an authorization the server refuses, or
   * hide one it accepts, and the screen that tells somebody they may interview a household is the
   * last place that disagreement belongs.
   */
  let captureInForceId: string | null = null;
  if (stage === "activation") {
    try {
      captureAuthorizations = await listPersonalCaptureAuthorizations(getDb(), ctx);
      const now = new Date();
      captureInForceId =
        captureAuthorizations.find(
          (row) =>
            row.revokedAt === null &&
            authorizesPersonalCapture(
              {
                reference: row.reference,
                regimes: [...row.regimes] as "LIVE_OPERATIONAL"[],
                recordedByUserId: row.recordedByUserId,
                recordedAt: row.recordedAt.toISOString(),
                expiresAt: row.expiresAt === null ? null : row.expiresAt.toISOString(),
              },
              "LIVE_OPERATIONAL",
              now,
            ),
        )?.id ?? null;
    } catch (error) {
      if (accessForDomainError(error) === null) throw error;
    }
  }

  return (
    <WorkspaceShell {...shell}>
      <ProjectIntake
        authoring={authoring}
        captureAuthorizations={captureAuthorizations}
        captureInForceId={captureInForceId}
        canAuthorizeCapture={ctx.permissions.has("security.manage")}
        basePath={basePath}
        project={project}
        stage={stage}
        tenant={ctx.tenantSlug}
        view={view}
      />
    </WorkspaceShell>
  );
}
