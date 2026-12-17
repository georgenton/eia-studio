import { loadFieldOverview, loadMyWork, loadWorkspaceHeader } from "@eia/application";
import { can, readFieldOfflineMode } from "@eia/domain";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { FieldOverviewSurface } from "@/components/field/field-overview";
import fieldWork from "@/components/field/field-work.module.css";
import { MyWork } from "@/components/field/my-work";
import { ProvenancePanel } from "@/components/provenance-panel";
import { projectBreadcrumb, projectLabel, WorkspaceShell } from "@/components/workspace-shell";
import { getSessionUser } from "@/lib/context";
import { getDb } from "@/lib/db";
import { surfaceLabel } from "@/lib/labels";
import { getI18n } from "@/lib/locale";
import { projectPath } from "@/lib/navigation";
import { getProjectConfiguration } from "@/lib/queries";
import { accessForDomainError, resolveSurfaceAccess } from "@/lib/surface-access";
import { PermissionDeniedState } from "@/lib/system-state";

export const dynamic = "force-dynamic";

/**
 * FieldFlow. One route, two surfaces, chosen by what the caller may actually do rather than by a
 * role name: a caller with `field.read` gets the campaign overview, a technician with only
 * `field.assignments.read_own` gets their own work. The permission decides, so a future role with
 * the same grants gets the right screen without this file changing.
 */
export default async function FieldPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string; project: string }>;
  searchParams: Promise<{ prov?: string }>;
}) {
  const { tenant, project } = await params;
  const { prov } = await searchParams;
  const access = await resolveSurfaceAccess(tenant, project, "field");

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
      surfaceLabel(t, "field"),
    ),
    drawer: prov ? (
      <ProvenancePanel closeHref={basePath} ctx={ctx} provenanceId={prov} />
    ) : undefined,
  };

  const seesOverview = can(ctx, "field.read");
  const seesOwnWork = can(ctx, "field.assignments.read_own");

  if (!seesOverview && !seesOwnWork) {
    return (
      <WorkspaceShell {...shell}>
        <PermissionDeniedState
          role={ctx.projectRole ?? ctx.tenantRole}
          restrictedData="field.read"
          backHref={`/t/${tenant}`}
        />
      </WorkspaceShell>
    );
  }

  // Data first, JSX after: constructing elements inside a try/catch does not catch their render
  // errors anyway, and separating the two makes the failure path explicit.
  let overview: Awaited<ReturnType<typeof loadFieldOverview>> | null = null;
  let assignments: Awaited<ReturnType<typeof loadMyWork>> | null = null;
  let offlineMode = readFieldOfflineMode(null);
  let denial: { role: string | null; restrictedData: string } | null = null;

  try {
    if (seesOverview) {
      overview = await loadFieldOverview(getDb(), ctx);
      offlineMode = readFieldOfflineMode(await getProjectConfiguration(ctx));
    } else {
      assignments = await loadMyWork(getDb(), ctx);
    }
  } catch (error) {
    const outcome = accessForDomainError(error);
    if (outcome?.kind === "not-found") notFound();
    if (outcome?.kind === "denied") {
      denial = { role: outcome.role, restrictedData: outcome.restrictedData };
    } else {
      throw error;
    }
  }

  return (
    <WorkspaceShell {...shell}>
      {denial ? (
        <PermissionDeniedState
          role={denial.role}
          restrictedData={denial.restrictedData}
          backHref={`/t/${tenant}`}
        />
      ) : overview ? (
        <>
          {/*
           * Two desk surfaces that belong to this one, offered by permission rather than by role.
           * Socializations is listed even when the campaign is closed, because convening the
           * corridor is work that outlives the survey (ADR-041).
           */}
          <nav className={fieldWork.subSurfaces} data-testid="field-sub-surfaces">
            {/*
             * *Mi trabajo*, for somebody who holds both keys. The inbox below is the project's
             * campaigns; this is the caller's own parcels, and until ADR-053 nobody could hold
             * `field.read` and `field.assignments.read_own` at once, so the second view had no
             * way to be reached from here. A coordinator does not hold `read_own` and sees no
             * link; a technician holds only `read_own` and already lands on that view at
             * `/field`, so the link is for exactly the person who needs it.
             */}
            {can(ctx, "field.assignments.read_own") ? (
              <Link href={`${basePath}/my-work`}>{t("field.myWorkTitle")}</Link>
            ) : null}
            {can(ctx, "field.assignments.manage") ? (
              <Link href={`${basePath}/assignments`}>{t("field.assignments.title")}</Link>
            ) : null}
            {can(ctx, "field.socializations.manage") ? (
              <Link href={`${basePath}/socializations`}>{t("field.socializations.title")}</Link>
            ) : null}
            {/*
             * Lo que el servidor ha recibido: abrir una encuesta, leer sus preguntas y sus
             * respuestas, y bajarlas (ADR-059). Se ofrece a quien puede leer una respuesta
             * individual, que es de quien es la pantalla; **descargar** es la llave aparte
             * `field.responses.export`, y la propia pantalla dice cuándo falta.
             */}
            {can(ctx, "field.responses.read") ? (
              <Link href={`${basePath}/responses`}>{t("field.responses.title")}</Link>
            ) : null}
            {/*
              The interviews captured before their destination existed (migración 0066). Offered to
              whoever may read an individual response, because that is who the inbox is for; what
              they may *do* there is a separate grant and the detail says so.
             */}
            {can(ctx, "field.responses.read") ? (
              <Link href={`${basePath}/loose-captures`}>{t("field.looseCaptures.title")}</Link>
            ) : null}
            {/*
             * Who, exceptionally, may capture. Behind the coordinator's campaign key, because
             * authorizing a person for an operation is a decision about that operation's terms —
             * and because no role gained a permission to make this page reachable.
             */}
            {can(ctx, "field.campaigns.manage") ? (
              <Link href={`${basePath}/capture-authorizations`}>
                {t("field.captureAuthorization.title")}
              </Link>
            ) : null}
          </nav>
          <FieldOverviewSurface
            basePath={basePath}
            /* Ending an operation is `field.campaigns.manage`, the key the use-case requires. */
            closable={
              can(ctx, "field.campaigns.manage") ? { tenant: ctx.tenantSlug, project } : null
            }
            i18n={i18n}
            offlineMode={offlineMode}
            overview={overview}
          />
        </>
      ) : (
        <MyWork
          assignments={assignments ?? []}
          assignmentPath={(assignmentId) => `${basePath}/assignments/${assignmentId}`}
          i18n={i18n}
        />
      )}
    </WorkspaceShell>
  );
}
