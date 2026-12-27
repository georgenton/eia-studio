import {
  boolean,
  customType,
  foreignKey,
  index,
  integer,
  numeric,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { app, project, provenanceRecord } from "./app";

/**
 * GIS module tables (ADR-003 linear-infrastructure extension, DATA_MODEL.md §3.3).
 *
 * Geometry is stored natively in PostGIS in the **canonical** CRS `EPSG:4326`, which is the one
 * CRS every project can share and the one MapLibre consumes, so reads need no transform. The
 * projected CRS a dataset's metres are computed in is metadata on its version
 * (`analysis_srid`), not a property of the column — a second project in another UTM zone stores
 * geometry in the same tables (ADR-017). Canonical geometry is never JSON: GeoJSON is a
 * presentation format produced at read time.
 *
 * Vocabularies are duplicated from @eia/domain on purpose (db must not depend on domain); a test
 * asserts both lists stay identical.
 */

/**
 * A PostGIS geometry column. Drizzle has no native PostGIS type, and the alternative — storing
 * WKT in `text` — would give up spatial indexes, the SRID constraint and every spatial function.
 * The TypeScript type is `string` because every read goes through `ST_AsGeoJSON` and every write
 * through `ST_GeomFromGeoJSON`; nothing in the application handles raw WKB.
 *
 * Only multi-part types are offered, because real cadastral data is multi-part: 20 of the 141
 * parcels in the delivered package are two polygons and one affectation is eight (ADR-023). A
 * single polygon is a valid multipolygon of one part, so nothing is lost by the wider type and a
 * plot split by the road is no longer unrepresentable.
 */
const geometryColumn = (geometryType: "MultiLineString" | "MultiPolygon", srid: number) =>
  customType<{ data: string; driverData: string }>({
    dataType: () => `geometry(${geometryType},${srid})`,
  });

/**
 * The only SRID that appears in the schema. Everything project-specific about coordinate systems
 * is a column value, never a column type.
 */
const CANONICAL_SRID = 4326;

export const spatialDatasetKind = app.enum("spatial_dataset_kind", [
  "alignment",
  "parcels",
  "affectations",
  "influence_areas",
]);
/**
 * The four influence areas an Ecuadorian environmental study delimits, as the delivered package
 * itself distinguishes them: physical direct and indirect (AID / AII) and social direct and
 * indirect (AISD / AISI).
 */
export const influenceAreaKind = app.enum("influence_area_kind", [
  "direct",
  "indirect",
  "direct_social",
  "indirect_social",
]);
export const spatialDatasetOrigin = app.enum("spatial_dataset_origin", [
  "generated",
  "imported",
  "field_captured",
]);
/**
 * What a cartographic delivery says about itself (ADR-045). Both are **nullable** on the version:
 * a row produced by the generator or by an older import stated neither, and a DEFAULT would put a
 * declaration on it that nobody made.
 */
export const spatialDeliveryCondition = app.enum("spatial_delivery_condition", [
  "PRELIMINARY_DRAFT",
  "FINAL",
]);
/**
 * Which stage of a staged delivery wrote this version. The axis may arrive on its own and be
 * activated; the polygons are incorporated days later and are measured against it.
 */
export const corridorIntakeStage = app.enum("corridor_intake_stage", [
  "AXIS_ONLY",
  "PARCELS_INCORPORATION",
  "AXIS_AND_PARCELS",
]);
export const parcelSide = app.enum("parcel_side", ["left", "right", "both"]);
export const parcelStatus = app.enum("parcel_status", [
  "confirmed",
  "estimated",
  "not_located",
  "excluded",
]);
export const chainageMethod = app.enum("chainage_method", [
  "frontage_midpoint",
  "centroid_projection",
  "access_point",
  "declared",
]);
export const affectationCategory = app.enum("affectation_category", [
  "right_of_way",
  "access",
  "infrastructure",
  "crops",
  "other",
]);

const createdAt = () =>
  timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();

/** A named spatial layer of a project. Geometry lives on its versions, never here. */
export const spatialDataset = app.table(
  "spatial_dataset",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    kind: spatialDatasetKind("kind").notNull(),
    label: text("label").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("spatial_dataset_project_kind_key").on(t.tenantId, t.projectId, t.kind),
    unique("spatial_dataset_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "spatial_dataset_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
  ],
);

/**
 * One version of a dataset. Replacement is the point of this table: an official import becomes a
 * new version, names the version it supersedes, and takes over as active. Nothing is deleted, so
 * a figure produced from the old geometry stays explainable.
 */
export const spatialDatasetVersion = app.table(
  "spatial_dataset_version",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    datasetId: uuid("dataset_id").notNull(),
    versionLabel: text("version_label").notNull(),
    origin: spatialDatasetOrigin("origin").notNull(),
    /**
     * EPSG code the geometry arrived in, before the transform to canonical storage. Preserved so
     * an official import stays explainable after reprojection.
     */
    sourceSrid: integer("source_srid").notNull(),
    /**
     * Projected EPSG code this dataset's lengths and areas are computed in. Per dataset, because
     * the right zone is a property of where the project is, not of the product.
     */
    analysisSrid: integer("analysis_srid").notNull(),
    /** Algorithm identity for generated data; null for an import. */
    generatorVersion: text("generator_version"),
    featureCount: integer("feature_count").notNull(),
    isActive: boolean("is_active").notNull().default(false),
    supersedesVersionId: uuid("supersedes_version_id"),
    producedAt: timestamp("produced_at", { withTimezone: true, mode: "date" }).notNull(),
    note: text("note"),
    /** Which stage of a staged delivery wrote this version; null when it was not staged. */
    intakeStage: corridorIntakeStage("intake_stage"),
    /** *Preliminary draft* or *definitive*, as the delivery declared it. Shown, never inferred. */
    deliveryCondition: spatialDeliveryCondition("delivery_condition"),
    /**
     * The alignment version this delivery's side and chainage were derived against.
     *
     * Only a delivery carrying polygons has one. When the polygons arrive days after the axis this
     * is the link that keeps the derivation explainable: *measured against that axis*, not against
     * whichever one happens to be active when somebody asks.
     */
    measuredAgainstVersionId: uuid("measured_against_version_id"),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("spatial_dataset_version_label_key").on(t.tenantId, t.datasetId, t.versionLabel),
    unique("spatial_dataset_version_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "spatial_dataset_version_dataset_fk",
      columns: [t.tenantId, t.datasetId],
      foreignColumns: [spatialDataset.tenantId, spatialDataset.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "spatial_dataset_version_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "spatial_dataset_version_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    foreignKey({
      name: "spatial_dataset_version_supersedes_fk",
      columns: [t.tenantId, t.supersedesVersionId],
      foreignColumns: [t.tenantId, t.id],
    }),
    foreignKey({
      name: "spatial_dataset_version_measured_against_fk",
      columns: [t.tenantId, t.measuredAgainstVersionId],
      foreignColumns: [t.tenantId, t.id],
    }),
    index("spatial_dataset_version_active_idx").on(t.tenantId, t.datasetId, t.isActive),
    /** *Which stage is this project at?* is asked by the map, the field inbox and the intake. */
    index("spatial_dataset_version_stage_idx").on(t.tenantId, t.projectId, t.intakeStage),
  ],
);

/** The corridor axis. One geometry per dataset version. */
export const alignment = app.table(
  "alignment",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    datasetVersionId: uuid("dataset_version_id").notNull(),
    label: text("label").notNull(),
    geom: geometryColumn("MultiLineString", CANONICAL_SRID)("geom").notNull(),
    lengthM: numeric("length_m", { precision: 12, scale: 2 }).notNull(),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "alignment_version_fk",
      columns: [t.tenantId, t.datasetVersionId],
      foreignColumns: [spatialDatasetVersion.tenantId, spatialDatasetVersion.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "alignment_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "alignment_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    index("alignment_geom_idx").using("gist", t.geom),
  ],
);

/**
 * Parcel identity. `id` is the technical key; `parcel_code` is the business identifier the
 * cartographer and the field sheet use, unique per project. Geometry is deliberately absent:
 * it lives in `parcel_geometry`, versioned, so an official import replaces boundaries without
 * touching identity.
 */
export const parcel = app.table(
  "parcel",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    parcelCode: text("parcel_code").notNull(),
    sectorLabel: text("sector_label"),
    side: parcelSide("side").notNull(),
    status: parcelStatus("status").notNull().default("estimated"),
    /**
     * Reference along the corridor, in metres. Never an identifier.
     *
     * `chainage_m` is the single point the corridor orders parcels by; where the source states a
     * frontage as a range — which is how the delivered package states it — `chainage_start_m` and
     * `chainage_end_m` carry it and `chainage_m` holds the start (ADR-023).
     */
    chainageM: numeric("chainage_m", { precision: 10, scale: 1 }),
    chainageStartM: numeric("chainage_start_m", { precision: 10, scale: 1 }),
    chainageEndM: numeric("chainage_end_m", { precision: 10, scale: 1 }),
    chainageMethod: chainageMethod("chainage_method"),
    frontageM: numeric("frontage_m", { precision: 8, scale: 1 }),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("parcel_project_code_key").on(t.tenantId, t.projectId, t.parcelCode),
    unique("parcel_tenant_id_id_key").on(t.tenantId, t.id),
    /**
     * Lo que una clave foránea necesita para poder llevar también el proyecto.
     *
     * `(tenant_id, id)` deja que una tabla de otro proyecto de la misma organización apunte a este
     * predio sin infringir nada, y una comprobación que sólo mira la organización no es la garantía
     * que el nombre de la restricción promete. La referencia de propietario (ADR-062) la usa para
     * que *la referencia del proyecto A no pueda apuntar a un predio del proyecto B*, en la base y
     * no en el caso de uso.
     */
    unique("parcel_tenant_project_id_key").on(t.tenantId, t.projectId, t.id),
    foreignKey({
      name: "parcel_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "parcel_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    index("parcel_project_chainage_idx").on(t.tenantId, t.projectId, t.chainageM),
  ],
);

/**
 * A parcel's boundary as recorded by one dataset version. Exactly one row per parcel may be
 * active; superseding one is how geometry is replaced without the parcel changing identity.
 */
export const parcelGeometry = app.table(
  "parcel_geometry",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    parcelId: uuid("parcel_id").notNull(),
    datasetVersionId: uuid("dataset_version_id").notNull(),
    geom: geometryColumn("MultiPolygon", CANONICAL_SRID)("geom").notNull(),
    areaM2: numeric("area_m2", { precision: 14, scale: 2 }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    supersededByGeometryId: uuid("superseded_by_geometry_id"),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("parcel_geometry_parcel_version_key").on(t.tenantId, t.parcelId, t.datasetVersionId),
    unique("parcel_geometry_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "parcel_geometry_parcel_fk",
      columns: [t.tenantId, t.parcelId],
      foreignColumns: [parcel.tenantId, parcel.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "parcel_geometry_version_fk",
      columns: [t.tenantId, t.datasetVersionId],
      foreignColumns: [spatialDatasetVersion.tenantId, spatialDatasetVersion.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "parcel_geometry_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "parcel_geometry_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    index("parcel_geometry_geom_idx").using("gist", t.geom),
    index("parcel_geometry_active_idx").on(t.tenantId, t.projectId, t.isActive),
  ],
);

/** What the right of way takes from a parcel. No owner, no valuation, no settlement workflow. */
export const affectation = app.table(
  "affectation",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    parcelId: uuid("parcel_id").notNull(),
    datasetVersionId: uuid("dataset_version_id").notNull(),
    category: affectationCategory("category").notNull(),
    geom: geometryColumn("MultiPolygon", CANONICAL_SRID)("geom").notNull(),
    affectedAreaM2: numeric("affected_area_m2", { precision: 14, scale: 2 }).notNull(),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("affectation_parcel_version_category_key").on(
      t.tenantId,
      t.parcelId,
      t.datasetVersionId,
      t.category,
    ),
    foreignKey({
      name: "affectation_parcel_fk",
      columns: [t.tenantId, t.parcelId],
      foreignColumns: [parcel.tenantId, parcel.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "affectation_version_fk",
      columns: [t.tenantId, t.datasetVersionId],
      foreignColumns: [spatialDatasetVersion.tenantId, spatialDatasetVersion.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "affectation_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "affectation_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    index("affectation_geom_idx").using("gist", t.geom),
  ],
);

/**
 * An area of influence delimited by the study: AID, AII, AISD, AISI (ADR-023).
 *
 * Versioned by `spatial_dataset_version` exactly as parcels are, so a redelimitation is a new
 * version and the map can still explain a figure produced under the old one. Deliberately its own
 * table rather than a parcel with a category: an influence area has no code, no owner and no field
 * sheet — it is a boundary the study drew, and the PGAS's *lugar de aplicación* points at it.
 */
export const influenceArea = app.table(
  "influence_area",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    datasetVersionId: uuid("dataset_version_id").notNull(),
    kind: influenceAreaKind("kind").notNull(),
    label: text("label").notNull(),
    geom: geometryColumn("MultiPolygon", CANONICAL_SRID)("geom").notNull(),
    areaM2: numeric("area_m2", { precision: 16, scale: 2 }).notNull(),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("influence_area_version_kind_key").on(t.tenantId, t.datasetVersionId, t.kind),
    unique("influence_area_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "influence_area_version_fk",
      columns: [t.tenantId, t.datasetVersionId],
      foreignColumns: [spatialDatasetVersion.tenantId, spatialDatasetVersion.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "influence_area_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "influence_area_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    index("influence_area_geom_idx").using("gist", t.geom),
  ],
);

/** Re-exported so migrations and read models can reference the storage CRS in one place. */
export { CANONICAL_SRID };
