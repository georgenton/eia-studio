import { withDbContext, type Database, type DbTx } from "@eia/db";
import {
  can,
  deriveLayerLegend,
  geometryBounds,
  requireCapability,
  requirePermission,
  reviewBoundaryOverlaps,
  type BoundaryOverlapPair,
  type BoundaryOverlapReview,
  type CorridorIntakeStage,
  type GeoBounds,
  type LayerProvenanceLegend,
  type ProvenanceFacets,
  type RequestContext,
  type SpatialDatasetKind,
  type SpatialDeliveryCondition,
} from "@eia/domain";
import { sql } from "drizzle-orm";

import { facetsOf, loadProvenanceRecords } from "../projects/provenance";

/**
 * Where a project's cartography has got to (ADR-045).
 *
 * The one question the map, the field inbox and the staged intake surface all ask: *is there a
 * corridor, and are the polygons here yet?* It is a read over `spatial_dataset_version`, because
 * the version **is** the delivery — there is no second table recording the same event, and
 * therefore nothing that can disagree with it.
 *
 * `PARCELS_PENDING` is the state that did not exist before. A project with an active axis and no
 * parcels used to render *this project has no geometry yet*, which was false: it had a corridor,
 * drawn and activated, and the field team could already work from it. Saying *predios pendientes de
 * carga* instead is the difference between «nothing arrived» and «half of it did, and we know which
 * half».
 *
 * Nothing here invents a parcel. No rectangle, no centroid, no position and no chainage stands in
 * for the polygons that have not arrived: the count is zero because the rows are absent, and the
 * state says why.
 */
export const CORRIDOR_STAGE_STATES = [
  "NO_CARTOGRAPHY",
  "PARCELS_PENDING",
  "AXIS_AND_PARCELS",
] as const;
export type CorridorStageState = (typeof CORRIDOR_STAGE_STATES)[number];

export interface CorridorDeliveryVersion {
  readonly versionId: string;
  readonly versionLabel: string;
  readonly datasetKind: SpatialDatasetKind;
  readonly isActive: boolean;
  readonly featureCount: number;
  /** Null for a version no staged intake wrote — the generator's, or an older import's. */
  readonly intakeStage: CorridorIntakeStage | null;
  readonly deliveryCondition: SpatialDeliveryCondition | null;
  /** The axis this delivery's side and chainage were derived against, by label. */
  readonly measuredAgainstVersionLabel: string | null;
  readonly sourceSrid: number;
  readonly analysisSrid: number;
  readonly producedAt: string;
  readonly provenanceId: string;
  readonly legend: LayerProvenanceLegend;
  readonly provenance: ProvenanceFacets;
}

export interface ActiveAlignmentView {
  readonly label: string;
  readonly lengthM: number;
  readonly provenanceId: string;
  /** Canonical EPSG:4326 GeoJSON, as every geometry this product hands a browser. */
  readonly geometry: unknown;
  readonly bounds: GeoBounds | null;
  readonly version: CorridorDeliveryVersion;
}

export interface CorridorStageView {
  readonly state: CorridorStageState;
  readonly activeAlignment: ActiveAlignmentView | null;
  readonly activeParcels: CorridorDeliveryVersion | null;
  readonly parcelsWithActiveGeometry: number;
  /**
   * Every delivery this project has ever taken, newest first. Nothing is deleted when a version is
   * superseded, so the one before the current one is still here and still readable.
   */
  readonly history: readonly CorridorDeliveryVersion[];
  /**
   * Which of the parcels now on the map claim the same ground.
   *
   * Recomputed from the geometry actually stored, every time, rather than stored as a flag when the
   * package was imported. A stored flag can outlive the boundary it described: a replacement
   * delivery that resolves an overlap would leave the parcel marked, and one that introduces an
   * overlap would leave it clean. This answer cannot disagree with the polygons, because it *is*
   * the polygons.
   *
   * Null when no parcels version is active — absent, never an empty review that would read as
   * *nothing overlaps*.
   */
  readonly boundaryReview: BoundaryOverlapReview | null;
  /**
   * Whether this caller may import. Presentation only: the use-case checks `geometry.import`
   * again, and a COORDINATOR — who holds `parcels.write` and not `geometry.import` — is refused
   * there whatever a hidden button would have implied.
   */
  readonly canImport: boolean;
}

/**
 * The same question as the plan's, asked of what is on the map instead of what is in a file.
 *
 * It reads the **active** geometry of one project, under RLS, and transforms into that version's
 * own `analysis_srid` because an area is metres (ADR-017). Nothing is repaired and nothing is
 * stored: the pairs are measured and handed to the same domain classifier the plan uses, so the
 * threshold that decides *review* from *one edge drawn twice* exists in one place.
 */
async function measureStoredOverlaps(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
  analysisSrid: number,
): Promise<BoundaryOverlapPair[]> {
  const rows = await tx.execute<{ a: string; b: string; area_m2: string }>(sql`
    with p as (
      select pc.parcel_code as code, g.id as gid,
             ST_Transform(g.geom, ${analysisSrid}::integer) as geom
        from app.parcel_geometry g
        join app.parcel pc on pc.tenant_id = g.tenant_id and pc.id = g.parcel_id
       where g.tenant_id = ${ctx.tenantId} and g.project_id = ${projectId} and g.is_active
    )
    select a.code as a, b.code as b,
           round(ST_Area(ST_Intersection(a.geom, b.geom))::numeric, 4)::text as area_m2
      from p a join p b on a.gid < b.gid
     where a.geom && b.geom
       and ST_Area(ST_Intersection(a.geom, b.geom)) > 0`);
  const list = rows.rows ?? (rows as unknown as Array<{ a: string; b: string; area_m2: string }>);
  return list.map((r) => ({ a: r.a, b: r.b, areaM2: Number(r.area_m2) }));
}

type VersionRow = {
  id: string;
  version_label: string;
  kind: SpatialDatasetKind;
  is_active: boolean;
  feature_count: number;
  intake_stage: CorridorIntakeStage | null;
  delivery_condition: SpatialDeliveryCondition | null;
  measured_against_label: string | null;
  source_srid: number;
  analysis_srid: number;
  produced_at: Date | string;
  provenance_id: string;
};

async function loadVersions(
  tx: DbTx,
  ctx: RequestContext,
  projectId: string,
): Promise<CorridorDeliveryVersion[]> {
  const rows = await tx.execute<VersionRow>(sql`
    select v.id, v.version_label, d.kind, v.is_active, v.feature_count,
           v.intake_stage::text as intake_stage,
           v.delivery_condition::text as delivery_condition,
           m.version_label as measured_against_label,
           v.source_srid, v.analysis_srid, v.produced_at, v.provenance_id
      from app.spatial_dataset_version v
      join app.spatial_dataset d on d.tenant_id = v.tenant_id and d.id = v.dataset_id
      left join app.spatial_dataset_version m
        on m.tenant_id = v.tenant_id and m.id = v.measured_against_version_id
     where v.tenant_id = ${ctx.tenantId} and v.project_id = ${projectId}
       and d.kind in ('alignment', 'parcels')
     order by v.produced_at desc, v.version_label`);
  const list = rows.rows ?? (rows as unknown as VersionRow[]);
  const provenance = await loadProvenanceRecords(
    tx,
    ctx,
    list.map((r) => r.provenance_id),
  );
  return list.map((row) => {
    const record = provenance.get(row.provenance_id);
    if (!record) throw new Error("provenance record missing for a spatial dataset version");
    const facets = facetsOf(record);
    return {
      versionId: row.id,
      versionLabel: row.version_label,
      datasetKind: row.kind,
      isActive: row.is_active,
      featureCount: row.feature_count,
      intakeStage: row.intake_stage,
      deliveryCondition: row.delivery_condition,
      measuredAgainstVersionLabel: row.measured_against_label,
      sourceSrid: row.source_srid,
      analysisSrid: row.analysis_srid,
      producedAt: new Date(row.produced_at).toISOString(),
      provenanceId: row.provenance_id,
      legend: deriveLayerLegend(row.kind, facets, row.delivery_condition),
      provenance: facets,
    };
  });
}

export async function loadCorridorStage(
  db: Database,
  ctx: RequestContext,
): Promise<CorridorStageView> {
  requireCapability(ctx, "gis.maps");
  requireCapability(ctx, "gis.parcels");
  requirePermission(ctx, "parcels.read");
  if (ctx.projectId === null) throw new Error("loadCorridorStage requires a project context");
  const projectId = ctx.projectId;

  return withDbContext(db, ctx, async (tx) => {
    const history = await loadVersions(tx, ctx, projectId);
    const activeAlignmentVersion =
      history.find((v) => v.datasetKind === "alignment" && v.isActive) ?? null;
    const activeParcels = history.find((v) => v.datasetKind === "parcels" && v.isActive) ?? null;

    let activeAlignment: ActiveAlignmentView | null = null;
    if (activeAlignmentVersion !== null) {
      const rows = await tx.execute<{
        label: string;
        length_m: string;
        provenance_id: string;
        geojson: string | null;
      }>(sql`
        select a.label, a.length_m, a.provenance_id, ST_AsGeoJSON(a.geom, 6) as geojson
          from app.alignment a
         where a.tenant_id = ${ctx.tenantId} and a.project_id = ${projectId}
           and a.dataset_version_id = ${activeAlignmentVersion.versionId}
         limit 1`);
      const row = (rows.rows ??
        (rows as unknown as Array<{
          label: string;
          length_m: string;
          provenance_id: string;
          geojson: string | null;
        }>))[0];
      if (row !== undefined) {
        const geometry: unknown = row.geojson === null ? null : JSON.parse(row.geojson);
        activeAlignment = {
          label: row.label,
          lengthM: Number(row.length_m),
          provenanceId: row.provenance_id,
          geometry,
          bounds: geometryBounds(geometry),
          version: activeAlignmentVersion,
        };
      }
    }

    /*
     * Parcels that actually have a boundary on the active version. Not `count(parcel)`: a parcel
     * row can exist with its geometry superseded, and counting those would say the polygons are
     * here when the map would draw nothing.
     */
    const counted = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n
        from app.parcel_geometry g
       where g.tenant_id = ${ctx.tenantId} and g.project_id = ${projectId} and g.is_active`);
    const parcelsWithActiveGeometry =
      (counted.rows ?? (counted as unknown as { n: number }[]))[0]?.n ?? 0;

    const state: CorridorStageState =
      activeAlignment === null
        ? "NO_CARTOGRAPHY"
        : parcelsWithActiveGeometry === 0
          ? "PARCELS_PENDING"
          : "AXIS_AND_PARCELS";

    const boundaryReview =
      activeParcels === null
        ? null
        : reviewBoundaryOverlaps(
            await measureStoredOverlaps(tx, ctx, projectId, activeParcels.analysisSrid),
          );

    return {
      state,
      activeAlignment,
      activeParcels,
      parcelsWithActiveGeometry,
      boundaryReview,
      history,
      canImport: can(ctx, "geometry.import"),
    };
  });
}
