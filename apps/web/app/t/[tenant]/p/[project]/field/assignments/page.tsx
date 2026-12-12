import {
  listEligibleTechnicians,
  listPublishableSurveyVersions,
  loadCurrentAssignmentBoard,
  loadParcelWorkBoard,
  loadWorkspaceHeader,
} from "@eia/application";
import { can } from "@eia/domain";
import { notFound, redirect } from "next/navigation";

import { CampaignOpener } from "@/components/field/campaign-opener";
import { ParcelWorkBoardSurface } from "@/components/field/parcel-work-board";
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
 * *Asignación de predios* — the surface `field.assignments.manage` was written for.
 *
 * A sub-route of Trabajo de campo rather than a product of its own: it is the same campaign, the
 * same parcels and the same people the field inbox already shows, looked at from the question
 * *who is going?*
 */
export default async function AssignmentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string; project: string }>;
  /** `?campaign=` names which instrument is being assigned (migration 0065). */
  searchParams: Promise<{ campaign?: string }>;
}) {
  const { tenant, project } = await params;
  const { campaign: requestedCampaign } = await searchParams;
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
      `${surfaceLabel(t, "field")} · ${t("field.assignments.title")}`,
      projectPath(ctx.tenantSlug, project, "field"),
    ),
  };

  if (!can(ctx, "field.assignments.manage")) {
    return (
      <WorkspaceShell {...shell}>
        <div style={{ padding: "8px 0" }}>
          <PermissionDeniedState
            backHref={projectPath(ctx.tenantSlug, project, "field")}
            restrictedData={t("field.assignments.title")}
            role={ctx.projectRole ?? ctx.tenantRole}
          />
        </div>
      </WorkspaceShell>
    );
  }

  /*
   * **One board.** `parcelWork` is one card per predio with every sheet the project asks
   * underneath it, assigned in one act, and the per-campaign board that used to sit below it is
   * gone (ADR-046).
   *
   * Two boards offering the same decision in two units was not a convenience: a coordinator who
   * assigned from the lower one handed over *one* sheet of three and nothing on the page said so,
   * and if they then changed one row's technician migration 0068 refused the commit as a
   * `unique_violation`. Moving a predio to somebody else — the legitimate want the per-campaign
   * board was kept for — is now *Cambiar de responsable* on the card, which moves every live
   * sheet in one transaction.
   *
   * `loadCurrentAssignmentBoard` is still read, for the campaign the *Abrir campaña* control
   * needs and for the count of what is already assigned in it.
   */
  const parcelWork = await loadParcelWorkBoard(getDb(), ctx);
  const board = await loadCurrentAssignmentBoard(getDb(), ctx, requestedCampaign ?? null);
  const crew = await listEligibleTechnicians(getDb(), ctx, board?.campaignId ?? null);

  /*
   * No campaign was the dead end this surface used to reach: an empty state, and nothing on any
   * screen that could open one. A project with cartography and a published questionnaire now has
   * the one control it was missing — and, when its sheets each have exactly one published version,
   * the combined assignment opens and activates them itself (ADR-044).
   */
  if (board === null) {
    const versions = await listPublishableSurveyVersions(getDb(), ctx);
    return (
      <WorkspaceShell {...shell}>
        <ParcelWorkBoardSurface
          board={parcelWork}
          project={project}
          technicians={crew}
          tenant={tenant}
        />
        <CampaignOpener draft={null} project={project} tenant={tenant} versions={versions} />
      </WorkspaceShell>
    );
  }

  const assigned = board.rows.filter((row) => row.assigneeMembershipId !== null).length;
  const versions = await listPublishableSurveyVersions(getDb(), ctx);

  return (
    <WorkspaceShell {...shell}>
      {/* A draft shows what it still needs; an active campaign shows none of this. */}
      {board.campaignStatus === "DRAFT" && (
        <CampaignOpener
          draft={{ id: board.campaignId, name: board.campaignName, assignments: assigned }}
          project={project}
          tenant={tenant}
          versions={[]}
        />
      )}
      <ParcelWorkBoardSurface
        board={parcelWork}
        project={project}
        technicians={crew}
        tenant={tenant}
      />
      {/*
        The other sheets. A project may now run one campaign per instrument (migración 0065), and
        until this was here the control to open the second one appeared only while the project had
        none at all: with the afectaciones campaign in the field there was no way, in the product,
        to open precio comercial. It offers the sheets with no current campaign and names the ones
        that have one.
       */}
      {board.campaignStatus !== "DRAFT" && (
        <CampaignOpener draft={null} project={project} tenant={tenant} versions={versions} />
      )}
    </WorkspaceShell>
  );
}
