import {
  loadCorridorStage,
  loadParcelExplorer,
  listTemporaryParcels,
  loadParcelFieldProgress,
  loadWorkspaceHeader,
  type CorridorStageView,
  type ParcelFieldProgressView,
} from "@eia/application";
import { can, type BasemapCatalogue, type RequestContext } from "@eia/domain";
import { notFound, redirect } from "next/navigation";

import { ParcelExplorer } from "@/components/gis/parcel-explorer";
import { ProvenancePanel } from "@/components/provenance-panel";
import { projectBreadcrumb, projectLabel, WorkspaceShell } from "@/components/workspace-shell";
import { getSessionUser } from "@/lib/context";
import { getDb } from "@/lib/db";
import { surfaceLabel } from "@/lib/labels";
import { getI18n, type I18n } from "@/lib/locale";
import type { Translator } from "@eia/i18n";
import { getEnv } from "@/lib/env";
import { projectPath } from "@/lib/navigation";
import { accessForDomainError, resolveSurfaceAccess } from "@/lib/surface-access";
import { PermissionDeniedState } from "@/lib/system-state";

export const dynamic = "force-dynamic";

/**
 * GIS / Parcel Explorer. Access follows the one capability policy (ADR-016): `gis.parcels` must
 * be effective, or the route answers 404 like any URL that means nothing. The read model then
 * re-checks both `gis.maps` and `gis.parcels` plus `parcels.read` before any geometry is read.
 */
export default async function GisPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string; project: string }>;
  searchParams: Promise<{ prov?: string }>;
}) {
  const { tenant, project } = await params;
  const { prov } = await searchParams;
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
  const basePath = projectPath(ctx.tenantSlug, project, "gis");
  const parcelsPath = `/t/${ctx.tenantSlug}/p/${project}/parcels`;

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
      surfaceLabel(t, "gis"),
    ),
  };

  let view;
  try {
    view = await loadParcelExplorer(getDb(), ctx);
  } catch (error) {
    const outcome = accessForDomainError(error);
    if (outcome?.kind === "not-found") notFound();
    if (outcome?.kind === "denied") {
      return (
        <WorkspaceShell {...shell}>
          <PermissionDeniedState
            role={outcome.role}
            restrictedData={outcome.restrictedData}
            backHref={`/t/${tenant}`}
          />
        </WorkspaceShell>
      );
    }
    throw error;
  }

  /*
   * How the field work stands, parcel by parcel, beside the cartography.
   *
   * A separate read model and a separate permission (`field.read`), because colouring a map by
   * field progress is a statement about the campaign rather than about the geometry — and because
   * a caller who may not have it must get a **refusal** on that one colouring rather than a
   * corridor of grey parcels labelled "sin asignar". It never throws: the cartography is still
   * theirs to read.
   */
  const fieldProgress = await loadParcelFieldProgress(getDb(), ctx);

  /*
   * Which stage the cartography is at — read **only** when there is no parcel to draw, because
   * that is the one case where "no geometry" was the wrong thing to say. A project whose axis is
   * loaded and whose polygons have not arrived has a corridor; calling it *sin geometría* told a
   * cartographer their delivery had not landed (ADR-045).
   */
  const corridorStage = view.parcels.length === 0 ? await loadCorridorStage(getDb(), ctx) : null;

  return (
    <WorkspaceShell
      {...shell}
      drawer={
        prov ? <ProvenancePanel closeHref={basePath} ctx={ctx} provenanceId={prov} /> : undefined
      }
    >
      <GisSurface
        basemap={getEnv().basemap}
        basePath={basePath}
        corridorStage={corridorStage}
        fieldProgress={fieldProgress}
        intakePath={`${basePath}/intake`}
        /*
         * *Predios temporales por revisar* — shown only to somebody who may settle them (ADR-051).
         *
         * Hiding it is presentation, not the control: the route re-checks the permission, the
         * use-case checks it again, and the row-level policy a third time. It is shown as a count
         * rather than a standing link because a queue with nothing in it is not work.
         */
        temporaryParcels={await temporaryParcelQueue(ctx, basePath, i18n)}
        parcelsPath={parcelsPath}
        t={t}
        view={view}
      />
    </WorkspaceShell>
  );
}

function GisSurface({
  view,
  basePath,
  parcelsPath,
  intakePath,
  temporaryParcels,
  basemap,
  corridorStage,
  fieldProgress,
  t,
}: {
  view: Awaited<ReturnType<typeof loadParcelExplorer>>;
  basePath: string;
  parcelsPath: string;
  intakePath: string;
  temporaryParcels: { readonly path: string; readonly label: string } | null;
  basemap: BasemapCatalogue;
  corridorStage: CorridorStageView | null;
  fieldProgress: ParcelFieldProgressView;
  t: Translator;
}) {
  /*
   * `no GIS yet` (system state 9) — but which of the two it is. With an active axis and no
   * polygons the honest heading is *predios pendientes de carga*: there is a corridor, and no
   * parcel is invented to fill the map.
   */
  if (view.parcels.length === 0) {
    const pending = corridorStage?.state === "PARCELS_PENDING";
    return (
      <div style={{ padding: "24px 0" }}>
        <h1 style={{ fontFamily: "var(--eia-font-serif)", fontSize: 23, margin: 0 }}>
          {pending ? t("gis.intake.statePending") : t("gis.noGeometryTitle")}
        </h1>
        <p style={{ fontSize: 12.5, color: "var(--eia-text-secondary)", maxWidth: 560 }}>
          {pending ? t("gis.intake.statePendingBody") : t("gis.noGeometryBody")}
        </p>
        <p style={{ fontSize: 12.5 }}>
          <a href={intakePath}>{t("gis.intake.title")}</a>
        </p>
        <TemporaryParcelsLink queue={temporaryParcels} />
      </div>
    );
  }
  return (
    <>
      {/*
       * The way back to *Carga de cartografía* once there are parcels to draw.
       *
       * The link used to exist only in the empty state, which is the one moment an operator does
       * not need it twice: the next delivery — a corrected package, the polygons after the axis —
       * arrives at a project whose map is already populated, and there was nothing on this screen
       * that led there. It is a plain link rather than a button: reading the delivery history needs
       * `parcels.read`, and whether this reader may *import* is decided on that page and again in
       * the use-case.
       */}
      <p style={{ fontSize: 12.5, margin: "0 0 10px" }}>
        <a href={intakePath}>{t("gis.intake.title")}</a>
      </p>
      <TemporaryParcelsLink queue={temporaryParcels} />
      <ParcelExplorer
        basemap={basemap}
        basePath={basePath}
        fieldProgress={fieldProgress}
        parcelsPath={parcelsPath}
        view={view}
      />
    </>
  );
}

/**
 * The way into *Predios temporales por revisar*, when there is something to review (ADR-051).
 *
 * A count rather than a standing link, because a queue with nothing in it is not work and a link
 * that always reads the same teaches a reader to stop seeing it. `null` means this reader does not
 * settle placeholders — the permission was resolved on the server, and hiding the link authorizes
 * nothing either way.
 */
function TemporaryParcelsLink({
  queue,
}: {
  queue: { readonly path: string; readonly label: string } | null;
}) {
  if (queue === null) return null;
  return (
    <p style={{ fontSize: 12.5, margin: "0 0 10px" }}>
      <a href={queue.path}>{queue.label}</a>
    </p>
  );
}

/**
 * How many placeholders are waiting, resolved and **worded** on the server.
 *
 * The figure is formatted here, with the surface's own `fmt`, rather than in the component: no
 * component decides for itself how a number reads (ADR-029). `null` is both *this reader does not
 * settle placeholders* and *there are none waiting*, because the link is drawn in neither case.
 */
async function temporaryParcelQueue(
  ctx: RequestContext,
  basePath: string,
  { t, fmt }: I18n,
): Promise<{ path: string; label: string } | null> {
  if (!can(ctx, "field.temporary_parcels.review")) return null;
  const queue = await listTemporaryParcels(getDb(), ctx);
  const pending = queue.filter((parcel) => parcel.state === "PENDING_CARTOGRAPHY").length;
  if (pending === 0) return null;
  return {
    path: `${basePath}/temporary-parcels`,
    label: `${t("field.temporaryParcels.title")} · ${t("field.temporaryParcels.pendingCount", {
      count: fmt.count(pending),
    })}`,
  };
}
