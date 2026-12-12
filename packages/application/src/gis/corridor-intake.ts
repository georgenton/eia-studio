import { createHash, randomUUID } from "node:crypto";

import { gisSchema, withDbContext, type Database, type DbTx } from "@eia/db";
import {
  checkDeclaredChainageOrigin,
  CORRIDOR_INTAKE_STAGES,
  DELIVERED_FIGURES_SRID,
  inspectDeliveredExtent,
  InvalidInput,
  layersExpectedForStage,
  requireCapability,
  requirePermission,
  reviewBoundaryOverlaps,
  SPATIAL_DELIVERY_CONDITIONS,
  type AnalysisZoneBand,
  type BoundaryOverlapPair,
  type BoundaryOverlapReview,
  type CorridorIntakeStage,
  type GeoBounds,
  type RequestContext,
} from "@eia/domain";
import { and, eq, inArray, sql } from "drizzle-orm";

import { activateDatasetVersionInTx, type DatasetActivation } from "./activate-dataset-version";
import { z } from "zod";

/**
 * The first corridor a consultancy loads into a project it owns.
 *
 * This is **not** the demonstration seeder. That script builds a scenario — metrics, a forecast,
 * an activity feed, field configuration, deletions — around one known study, and running it to
 * load a client's cartography would write a demonstration into a real project. What is reused here
 * is the part that is genuinely about geometry: the dataset → version → parcel → geometry shape,
 * `ST_Multi` into canonical 4326, and `activateDatasetVersion`.
 *
 * Affectations, declared chainage and influence areas are **absent, not empty**, so this use-case
 * neither demands them nor writes a zero that would read as "none exist".
 *
 * ## A delivery arrives in stages (ADR-045)
 *
 * The axis comes first and the polygons days later, because that is how a cartographer works. So
 * `stage` says which half is in the package:
 *
 * | stage | carries | writes |
 * |---|---|---|
 * | `AXIS_ONLY` | the axis | the alignment version and its geometry — **no parcel** |
 * | `PARCELS_INCORPORATION` | the polygons | the parcels version, measured against the axis it names |
 * | `AXIS_AND_PARCELS` | both | what this use-case has always written |
 *
 * `AXIS_ONLY` writes no parcel on purpose, and that is the honest answer to why the two were
 * coupled in the first place: a parcel's `side` and `chainage_m` are derived against the axis and
 * `app.parcel.side` is NOT NULL, so there is no "unknown" side to store. A parcels delivery with no
 * axis has nothing to derive from — which is why the axis goes first and not the other way round —
 * and the derivation happens when the polygons arrive, against the version they name.
 *
 * ## What staging did not weaken
 *
 * `IDENTITY_CONFIRMATION_REQUIRED` is a deliberate protection and it is unchanged: a second,
 * different package may not silently update rows the first one named, and the operator's boolean is
 * **not** enough on its own. Incorporating polygons is not substituting a package — it names the
 * axis version it continues, that version must be the active one, and if any *other* parcels
 * version is already in the destination the refusal stands.
 */
export const CORRIDOR_INTAKE_CONTRACT = "corridor-intake@3" as const;
/** The contract that wrote the notes already in a destination. Still read, never written. */
const CORRIDOR_INTAKE_CONTRACT_V2 = "corridor-intake@2" as const;

/**
 * Whether an ISO-8601 date or instant names a moment that exists.
 *
 * `Date.parse` is not the check: given `2026-02-31` V8 falls back to lenient parsing and answers
 * 3 March, so a day that does not exist becomes a different, plausible day. PostgreSQL refuses it
 * outright (`date/time field value out of range`), which is the behaviour this must agree with, so
 * the fields are compared against the calendar instead of handed to the parser.
 */
function isARealInstant(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?/.exec(value);
  if (m === null) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(Date.UTC(year, month - 1, day));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) {
    return false;
  }
  const [hour, minute, second] = [Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)];
  return hour < 24 && minute < 60 && second < 60;
}

/**
 * A source code is the delivery's own, and this product does not yet know whether it survives the
 * next export. It orders and matches *within* one package; it is not a cadastral identifier, and
 * a different package may not silently update rows it named.
 */
export const PROVISIONAL_SOURCE_CODE = "PROVISIONAL_SOURCE_CODE" as const;

export const corridorIntakeInputSchema = z
  .object({
    /** Explicit destination. There is no default, and none of these may name a demo project. */
    tenantSlug: z.string().min(1),
    projectSlug: z.string().min(1),
    /** Identity of what arrived, so a figure on screen traces back to a file. */
    sourceLabel: z.string().min(1).max(200),
    sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
    /**
     * When the delivery arrived, as an ISO-8601 date or instant.
     *
     * It is **not** free text. The two rows written from it — the provenance record and the
     * dataset version — cast it to `timestamptz`, so a human-readable date such as
     * `11 dic 2026` passed the old `z.string().min(4)` and then aborted `apply` at the first
     * insert, after `plan` had already answered `applicable: true`. A preview that approves what
     * the write cannot accept is worse than no preview: refusing here means the operator learns
     * it before touching the destination.
     *
     * ISO rather than a locale format, because `11/12/2026` is two different days depending on
     * who reads it, and a delivery date is evidence.
     */
    receivedAt: z
      .string()
      .regex(
        /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/,
        "receivedAt must be an ISO-8601 date (2026-12-11) or instant (2026-12-11T00:00:00-05:00)",
      )
      .refine(isARealInstant, {
        message: "receivedAt is not a date that exists",
      }),
    /**
     * Three coordinate systems, kept apart (ADR-045 §2).
     *
     * `sourceSrid` declares what the **original survey** was in and is recorded as provenance.
     * Nothing is reprojected by it: the figures inside the GeoJSON must already be
     * EPSG:4326, which is the established convention, and transforming them again by `sourceSrid`
     * would turn degrees into metres in data that follows it. `analysisSrid` is the projected CRS
     * metres are computed in.
     */
    sourceSrid: z.number().int().positive(),
    analysisSrid: z.number().int().positive(),
    /** The attribute this product reads as the parcel code, named rather than guessed. */
    parcelCodeField: z.string().min(1).max(60),
    condition: z.enum(SPATIAL_DELIVERY_CONDITIONS),
    /** Which half of the delivery this package is. Defaults to the undivided contract. */
    stage: z.enum(CORRIDOR_INTAKE_STAGES).default("AXIS_AND_PARCELS"),
    /**
     * Normalised layers already on this machine. No URL is fetched.
     *
     * Optional in the *schema* and required by the **stage**: `superRefine` below rejects a stage
     * whose layer is missing, and `readLayers` rejects a layer the stage does not deliver. An
     * omission is therefore never silent in either direction.
     */
    alignment: z.unknown().optional(),
    parcels: z.unknown().optional(),
    alignmentLabel: z.string().min(1).max(120).optional(),
    /**
     * For `PARCELS_INCORPORATION`: the `version_label` of the axis these polygons are measured
     * against. Named rather than inferred — "whatever is active now" is a different fact from
     * "what this derivation was computed against", and only the second one stays true.
     */
    incorporateIntoAlignmentVersionLabel: z.string().min(1).max(200).optional(),
    /**
     * Optional: where the study measures `0+000` from, as `[lon, lat]`. A line has two ends and no
     * GeoJSON says which is the start, so when the delivery declares it the product checks the
     * declaration against the geometry instead of trusting the vertex order (ADR-045 §4).
     */
    declaredChainageOrigin: z.tuple([z.number().finite(), z.number().finite()]).optional(),
    /**
     * A second, different package against a destination that already holds one is refused unless
     * somebody states that the source codes mean the same parcels. Nothing infers that from
     * overlap, proximity or row order — and the boolean alone does not lift the refusal either.
     */
    identityConfirmedForNewPackage: z.boolean().default(false),
    /**
     * Activation happens **inside the writing transaction** or not at all. Activating afterwards
     * is what let a failure leave a new axis on the map beside the old parcels.
     */
    activate: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, ctx) => {
    const expected = layersExpectedForStage(value.stage);
    if (expected.includes("alignment")) {
      if (value.alignment === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["alignment"],
          message: "this stage delivers an axis",
        });
      }
      if (value.alignmentLabel === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["alignmentLabel"],
          message: "an axis is named on the map, so its label is required",
        });
      }
    }
    if (expected.includes("parcels") && value.parcels === undefined) {
      ctx.addIssue({ code: "custom", path: ["parcels"], message: "this stage delivers polygons" });
    }
    if (
      value.stage === "PARCELS_INCORPORATION" &&
      value.incorporateIntoAlignmentVersionLabel === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["incorporateIntoAlignmentVersionLabel"],
        message:
          "polygons incorporated later must name the axis version their side and chainage are " +
          "derived against",
      });
    }
    if (
      value.stage !== "PARCELS_INCORPORATION" &&
      value.incorporateIntoAlignmentVersionLabel !== undefined
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["incorporateIntoAlignmentVersionLabel"],
        message: "only an incorporation of polygons names an axis version to measure against",
      });
    }
  });

export type CorridorIntakeInput = z.input<typeof corridorIntakeInputSchema>;

const positionSchema = z.tuple([z.number().finite(), z.number().finite()]).rest(z.number());
const ringSchema = z.array(positionSchema).min(4);
const polygonSchema = z.object({
  type: z.literal("Polygon"),
  coordinates: z.array(ringSchema).min(1),
});
const multiPolygonSchema = z.object({
  type: z.literal("MultiPolygon"),
  coordinates: z.array(z.array(ringSchema).min(1)).min(1),
});
const lineSchema = z.object({
  type: z.literal("LineString"),
  coordinates: z.array(positionSchema).min(2),
});
const multiLineSchema = z.object({
  type: z.literal("MultiLineString"),
  coordinates: z.array(z.array(positionSchema).min(2)).min(1),
});

const parcelFeatureSchema = z.object({
  type: z.literal("Feature"),
  properties: z.record(z.string(), z.unknown()),
  geometry: z.union([polygonSchema, multiPolygonSchema]),
});
const alignmentFeatureSchema = z.object({
  type: z.literal("Feature"),
  properties: z.record(z.string(), z.unknown()).optional(),
  geometry: z.union([lineSchema, multiLineSchema]),
});
const collectionSchema = <T extends z.ZodTypeAny>(feature: T) =>
  z.object({ type: z.literal("FeatureCollection"), features: z.array(feature).min(1) });

export interface CorridorIntakeProblem {
  readonly code:
    | "layer_unreadable"
    | "layer_not_expected_for_stage"
    | "parcel_code_missing"
    | "parcel_code_duplicated"
    | "geometry_invalid"
    | "geometry_empty"
    | "multiple_alignments"
    | "incomplete_import_state"
    | "import_content_mismatch"
    | "alignment_stage_missing"
    | "alignment_not_continuous"
    | "alignment_degenerate"
    | "figures_not_in_degrees"
    | "extent_implausible"
    | "extent_degenerate"
    | "location_outside_analysis_zone"
    | "chainage_origin_mismatch";
  readonly detail: string;
  /** Source codes or row positions, never an attribute value of a person. */
  readonly subjects: readonly string[];
}

/**
 * What the delivered figures are, before anything is written. Reported on the plan so a person
 * approves a *location*, not only a feature count (ADR-045 §4).
 */
export interface DeliveryExtentFacts {
  readonly figuresSrid: typeof DELIVERED_FIGURES_SRID;
  readonly bounds: GeoBounds | null;
  readonly positions: number;
  readonly spanLonDegrees: number | null;
  readonly spanLatDegrees: number | null;
  readonly analysisZone: AnalysisZoneBand | null;
  /** False when the analysis code says nothing about where it applies: not asked, not answered. */
  readonly locationVerifiable: boolean;
}

/** What the delivered axis is, measured before any parcel exists. */
export interface AlignmentFacts {
  /** More than one means merging left pieces that do not meet: there is no route to measure. */
  readonly routeParts: number;
  readonly continuous: boolean;
  readonly lengthM: number;
  readonly vertices: number;
  /** The end the product will treat as `0+000`, so a cartographer can recognise it. */
  readonly origin: readonly [number, number] | null;
  readonly terminus: readonly [number, number] | null;
  /** Grid bearing origin → terminus, in the analysis CRS. Reported, never used to reorder. */
  readonly bearingDegrees: number | null;
  /** Null when the delivery declared no origin; otherwise which end the declaration is nearer. */
  readonly declaredOriginNearerTo: "origin" | "terminus" | null;
}

export interface CorridorIntakePlan {
  readonly contract: typeof CORRIDOR_INTAKE_CONTRACT;
  /**
   * What an operator approves, and what APPLY must be handed back **separately**.
   *
   * It covers the destination, the declared source, the **bytes actually read** for each layer,
   * the mapping, both SRIDs, the stage, the condition and the destination's current version state.
   * A GeoJSON edited after the plan was reviewed changes it, and so does a version appearing
   * underneath.
   */
  readonly fingerprint: string;
  readonly stage: CorridorIntakeStage;
  readonly layerSha256: { readonly alignment: string | null; readonly parcels: string | null };
  readonly destinationVersionLabels: readonly string[];
  readonly tenantId: string;
  readonly projectId: string;
  readonly sourceSha256: string;
  readonly sourceSrid: number;
  readonly analysisSrid: number;
  readonly identityBasis: typeof PROVISIONAL_SOURCE_CODE;
  readonly parcelsRead: number;
  readonly alignmentsRead: number;
  readonly parcelsToCreate: number;
  readonly parcelsToMatch: number;
  /** Layers the delivery did not contain. Absent, never zero. */
  readonly layersAbsent: readonly string[];
  /** Which layers this stage expects, so the reader knows what "complete" means here. */
  readonly expectedLayers: ReadonlyArray<"alignment" | "parcels">;
  readonly versionLabels: {
    readonly parcels: string | null;
    readonly alignment: string | null;
  };
  /** The axis an incorporation measures against, resolved from the label it named. */
  readonly measuredAgainstVersionLabel: string | null;
  readonly measuredAgainstVersionId: string | null;
  /** True after an axis-only delivery: the map has a corridor and no polygons yet. */
  readonly parcelsPending: boolean;
  readonly extent: DeliveryExtentFacts;
  readonly alignmentFacts: AlignmentFacts | null;
  /**
   * Delivered polygons claiming the same ground.
   *
   * Reported, never repaired, and deliberately **not** a `problem`: an overlap does not block the
   * import, because refusing the package would leave the study with no cartography at all rather
   * than with cartography two drawings disagree about over part of it (ADR-045 §6).
   *
   * **Null means the question was not asked**, not that nothing overlaps — this stage carries no
   * polygons, the figures are not degrees, or a ring is invalid and GEOS will not intersect it. An
   * empty review and an unasked question are different facts and the surface shows them as such.
   */
  readonly boundaryReview: BoundaryOverlapReview | null;
  /** True only when **every layer this stage expects** is already present and proven. */
  readonly reusesExistingVersions: boolean;
  readonly problems: readonly CorridorIntakeProblem[];
  readonly applicable: boolean;
  readonly refusal: string | null;
}

export interface CorridorIntakeResult {
  readonly plan: CorridorIntakePlan;
  readonly applied: boolean;
  readonly noop: boolean;
  readonly parcelsCreated: number;
  readonly parcelsMatched: number;
  readonly geometriesWritten: number;
  readonly sideDerived: number;
  readonly chainageDerived: number;
  readonly parcelsVersionId: string | null;
  readonly alignmentVersionId: string | null;
  /** Empty unless activation was opted into; produced in the same transaction as the writes. */
  readonly activations: readonly DatasetActivation[];
}

/**
 * A hash of what was actually read, not of what the descriptor claims.
 *
 * `sourceSha256` names the archive and is a declaration: an operator can write it beside a GeoJSON
 * somebody edited afterwards, and the no-op would then hide a different package behind a matching
 * label. So each layer is hashed from its own parsed content, with object keys sorted, so the same
 * data hashes the same way whatever order a tool wrote it in.
 */
function stableHash(value: unknown): string {
  const canonical = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canonical);
    if (v !== null && typeof v === "object") {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .sort()
          .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
      );
    }
    return v;
  };
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}

/**
 * What a stored version can prove about itself.
 *
 * The label is built from `sourceSha256`, which is a hash an operator **declares** for the
 * archive. Nothing in it is evidence about the bytes that were actually imported, so a label
 * match alone once answered "already here" about geometry the import had never seen. This note
 * carries the hash of the layer as read, the declared source it came with, the contract that
 * wrote it, the stage it was delivered in and the feature count, so a repeat can be verified
 * instead of assumed.
 *
 * It lives in `spatial_dataset_version.note`, an existing text column: a table for five fields
 * would be a migration this does not need. It is JSON so it parses unambiguously, and it is
 * versioned by `contract`, so a note this code did not write — or cannot read — denies the no-op
 * rather than being guessed at.
 *
 * `corridor-intake@2` notes are still **read**, because a destination that holds one was imported
 * by this product and a genuine repeat of that package must still be a no-op. They carry no stage,
 * and a package that was written whole was `AXIS_AND_PARCELS`, so that is what they are read as —
 * the one coercion in this file, and it restates a fact rather than inventing one.
 */
const intakeNoteFields = {
  kind: z.enum(["parcels", "alignment"]),
  sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
  layerSha256: z.string().regex(/^[0-9a-f]{64}$/),
  condition: z.enum(SPATIAL_DELIVERY_CONDITIONS),
  featureCount: z.number().int().nonnegative(),
};
const intakeNoteSchemaV3 = z
  .object({
    contract: z.literal(CORRIDOR_INTAKE_CONTRACT),
    stage: z.enum(CORRIDOR_INTAKE_STAGES),
    ...intakeNoteFields,
  })
  .strict();
const intakeNoteSchemaV2 = z
  .object({ contract: z.literal(CORRIDOR_INTAKE_CONTRACT_V2), ...intakeNoteFields })
  .strict()
  .transform((note) => ({ ...note, stage: "AXIS_AND_PARCELS" as CorridorIntakeStage }));

type IntakeNote = z.infer<typeof intakeNoteSchemaV3>;

function readIntakeNote(note: string | null): Omit<IntakeNote, "contract"> | null {
  if (note === null || note === "") return null;
  try {
    const parsed: unknown = JSON.parse(note);
    const v3 = intakeNoteSchemaV3.safeParse(parsed);
    if (v3.success) return v3.data;
    const v2 = intakeNoteSchemaV2.safeParse(parsed);
    return v2.success ? v2.data : null;
  } catch {
    return null;
  }
}

/** A label that *is* the package's identity, so the existing unique index enforces the no-op. */
function versionLabel(kind: "parcels" | "alignment", sha256: string): string {
  return `${kind}_intake_${sha256.slice(0, 12)}`;
}

type ParsedIntake = z.output<typeof corridorIntakeInputSchema>;

type ParcelCollection = z.infer<ReturnType<typeof collectionSchema<typeof parcelFeatureSchema>>>;
type AlignmentCollection = z.infer<
  ReturnType<typeof collectionSchema<typeof alignmentFeatureSchema>>
>;

/**
 * Read the layers this stage expects, and refuse one it does not.
 *
 * A parcels layer handed to an axis-only stage is not harmless: the operator believes the polygons
 * are being imported, and silently ignoring them would be the product deciding which half of
 * somebody's delivery mattered.
 */
function readLayers(input: ParsedIntake): {
  parcels: ParcelCollection | null;
  alignment: AlignmentCollection | null;
  problems: CorridorIntakeProblem[];
} {
  const problems: CorridorIntakeProblem[] = [];
  const expected = layersExpectedForStage(input.stage);
  let parcels: ParcelCollection | null = null;
  let alignment: AlignmentCollection | null = null;

  if (expected.includes("parcels")) {
    const p = collectionSchema(parcelFeatureSchema).safeParse(input.parcels);
    if (p.success) parcels = p.data;
    else {
      problems.push({
        code: "layer_unreadable",
        detail: "parcels layer is not a usable FeatureCollection of polygons",
        subjects: [],
      });
    }
  } else if (input.parcels !== undefined) {
    problems.push({
      code: "layer_not_expected_for_stage",
      detail: `stage ${input.stage} does not import polygons, and this package carries some`,
      subjects: ["parcels"],
    });
  }

  if (expected.includes("alignment")) {
    const a = collectionSchema(alignmentFeatureSchema).safeParse(input.alignment);
    if (a.success) alignment = a.data;
    else {
      problems.push({
        code: "layer_unreadable",
        detail: "alignment layer is not a usable FeatureCollection of lines",
        subjects: [],
      });
    }
  } else if (input.alignment !== undefined) {
    problems.push({
      code: "layer_not_expected_for_stage",
      detail: `stage ${input.stage} does not import an axis, and this package carries one`,
      subjects: ["alignment"],
    });
  }

  return { parcels, alignment, problems };
}

function readCodes(
  features: readonly { properties: Record<string, unknown> }[],
  field: string,
): { codes: string[]; problems: CorridorIntakeProblem[] } {
  const problems: CorridorIntakeProblem[] = [];
  const codes: string[] = [];
  const missing: string[] = [];
  const seen = new Map<string, number>();
  features.forEach((f, i) => {
    const raw = f.properties[field];
    // Kept as text, exactly as delivered: `001` is not `1`.
    const code = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : "";
    if (code === "") {
      missing.push(`row ${i + 1}`);
      codes.push("");
      return;
    }
    seen.set(code, (seen.get(code) ?? 0) + 1);
    codes.push(code);
  });
  if (missing.length > 0) {
    problems.push({
      code: "parcel_code_missing",
      detail: `the ${field} attribute is blank`,
      subjects: missing,
    });
  }
  const dup = [...seen.entries()].filter(([, n]) => n > 1).map(([c]) => c);
  if (dup.length > 0) {
    problems.push({
      code: "parcel_code_duplicated",
      detail: `the ${field} attribute repeats`,
      subjects: dup,
    });
  }
  return { codes, problems };
}

/**
 * Validity is GEOS's answer, asked of the database and never repaired here.
 *
 * `ST_IsValid` runs as a read on a value expression, so this is the same check in PLAN and before
 * any write in APPLY, and PLAN still writes nothing. An invalid ring is reported with its code and
 * blocks that package; `ST_MakeValid`, `buffer(0)`, snapping and simplification are all absent on
 * purpose — a boundary this product quietly moved is a boundary nobody surveyed.
 */
async function checkGeometries(
  tx: DbTx,
  features: readonly { geometry: unknown }[],
  codes: readonly string[],
): Promise<CorridorIntakeProblem[]> {
  const problems: CorridorIntakeProblem[] = [];
  const invalid: string[] = [];
  const empty: string[] = [];
  for (const [i, f] of features.entries()) {
    const rows = await tx.execute<{ valid: boolean; empty: boolean }>(
      sql`select ST_IsValid(g) as valid, ST_IsEmpty(g) as empty
          from (select ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(f.geometry)}), 4326) as g) s`,
    );
    const row = rows.rows?.[0] ?? (rows as unknown as { valid: boolean; empty: boolean }[])[0];
    const subject = codes[i] !== undefined && codes[i] !== "" ? codes[i]! : `row ${i + 1}`;
    if (row?.empty === true) empty.push(subject);
    else if (row?.valid === false) invalid.push(subject);
  }
  if (invalid.length > 0) {
    problems.push({
      code: "geometry_invalid",
      detail: "OGC validity failed; nothing is repaired automatically",
      subjects: invalid,
    });
  }
  if (empty.length > 0) {
    problems.push({ code: "geometry_empty", detail: "geometry is empty", subjects: empty });
  }
  return problems;
}

/**
 * Which delivered polygons claim the same ground, measured in square metres, before anything is
 * written (ADR-045 §6).
 *
 * One statement rather than a loop over pairs: the polygons go in as a single JSON parameter, are
 * read as canonical 4326 and transformed **once** into the analysis CRS, because an area is metres
 * and degrees-squared is not a unit. The pairing is on row position rather than on the delivered
 * code, so a package whose codes repeat — which is a separate problem, already reported — still
 * yields each pair exactly once.
 *
 * `a.geom && b.geom` is the bounding-box filter; `ST_Area(ST_Intersection(...)) > 0` is the answer.
 * Two parcels sharing a boundary intersect in a **line**, whose area is zero, so adjacency does not
 * appear here at all — only ground that two polygons both cover.
 *
 * Nothing is repaired, and this returns no problem: the areas go to `reviewBoundaryOverlaps`, which
 * sorts them into *a cartographer must look* and *one edge drawn twice*, and the import proceeds.
 */
async function measureBoundaryOverlaps(
  tx: DbTx,
  features: readonly { geometry: unknown }[],
  codes: readonly string[],
  analysisSrid: number,
): Promise<BoundaryOverlapPair[]> {
  if (features.length < 2) return [];
  const payload = features.map((f, i) => ({
    idx: i,
    code: codes[i] !== undefined && codes[i] !== "" ? codes[i]! : `row ${i + 1}`,
    geometry: f.geometry,
  }));
  const rows = await tx.execute<{ a: string; b: string; area_m2: string }>(sql`
    with p as (
      select (e->>'idx')::int as idx,
             e->>'code' as code,
             ST_Transform(
               ST_SetSRID(ST_GeomFromGeoJSON((e->'geometry')::text), 4326),
               ${analysisSrid}::integer) as geom
        from jsonb_array_elements(${JSON.stringify(payload)}::jsonb) as e
    )
    select a.code as a, b.code as b,
           round(ST_Area(ST_Intersection(a.geom, b.geom))::numeric, 4)::text as area_m2
      from p a join p b on a.idx < b.idx
     where a.geom && b.geom
       and ST_Area(ST_Intersection(a.geom, b.geom)) > 0`);
  const list = rows.rows ?? (rows as unknown as Array<{ a: string; b: string; area_m2: string }>);
  return list.map((r) => ({ a: r.a, b: r.b, areaM2: Number(r.area_m2) }));
}

/**
 * Measure the delivered axis **before any parcel exists**, so continuity, direction and the origin
 * of the chainage are a reader's decision rather than a surprise half way through an import.
 *
 * The measurement happens in the dataset's own analysis CRS, as every metre in this product does.
 * `ST_LineMerge` over the whole delivery answers the only question that matters structurally: is
 * there one route to measure along? More than one piece and there is no distance *along* anything.
 */
async function measureAlignment(
  tx: DbTx,
  geometry: unknown,
  analysisSrid: number,
): Promise<AlignmentFacts> {
  const rows = await tx.execute<{
    route_type: string;
    parts: number;
    length_m: string;
    vertices: number;
    origin_lon: number | null;
    origin_lat: number | null;
    terminus_lon: number | null;
    terminus_lat: number | null;
    bearing: string | null;
  }>(sql`
    with g as (
      select ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(geometry)}), 4326) as geom
    ),
    r as (
      select ST_LineMerge(ST_Transform(geom, ${analysisSrid}::integer)) as route from g
    ),
    t as (select route, GeometryType(route) as gt from r)
    select gt as route_type,
           coalesce(ST_NumGeometries(route), 1)::int as parts,
           round(ST_Length(route)::numeric, 2)::text as length_m,
           ST_NPoints(route)::int as vertices,
           case when gt = 'LINESTRING'
                then ST_X(ST_Transform(ST_StartPoint(route), 4326)) end as origin_lon,
           case when gt = 'LINESTRING'
                then ST_Y(ST_Transform(ST_StartPoint(route), 4326)) end as origin_lat,
           case when gt = 'LINESTRING'
                then ST_X(ST_Transform(ST_EndPoint(route), 4326)) end as terminus_lon,
           case when gt = 'LINESTRING'
                then ST_Y(ST_Transform(ST_EndPoint(route), 4326)) end as terminus_lat,
           case when gt = 'LINESTRING'
                then round(degrees(ST_Azimuth(ST_StartPoint(route), ST_EndPoint(route)))::numeric, 1)::text
           end as bearing
      from t`);
  const row = (rows.rows ?? (rows as unknown as Array<Record<string, unknown>>))[0] as
    | {
        route_type: string;
        parts: number;
        length_m: string;
        vertices: number;
        origin_lon: number | null;
        origin_lat: number | null;
        terminus_lon: number | null;
        terminus_lat: number | null;
        bearing: string | null;
      }
    | undefined;
  if (row === undefined) {
    return {
      routeParts: 0,
      continuous: false,
      lengthM: 0,
      vertices: 0,
      origin: null,
      terminus: null,
      bearingDegrees: null,
      declaredOriginNearerTo: null,
    };
  }
  const continuous = row.route_type === "LINESTRING";
  return {
    routeParts: row.parts,
    continuous,
    lengthM: Number(row.length_m),
    vertices: row.vertices,
    origin:
      row.origin_lon !== null && row.origin_lat !== null
        ? [Number(row.origin_lon), Number(row.origin_lat)]
        : null,
    terminus:
      row.terminus_lon !== null && row.terminus_lat !== null
        ? [Number(row.terminus_lon), Number(row.terminus_lat)]
        : null,
    bearingDegrees: row.bearing === null ? null : Number(row.bearing),
    declaredOriginNearerTo: null,
  };
}

async function resolveDestination(
  tx: DbTx,
  ctx: RequestContext,
  input: ParsedIntake,
): Promise<{ tenantId: string; projectId: string }> {
  const rows = await tx.execute<{ tenant_id: string; project_id: string }>(
    sql`select t.id as tenant_id, p.id as project_id
          from app.tenant t join app.project p on p.tenant_id = t.id
         where t.slug = ${input.tenantSlug} and p.slug = ${input.projectSlug}`,
  );
  const row = (rows.rows ?? (rows as unknown as { tenant_id: string; project_id: string }[]))[0];
  if (row === undefined)
    throw new Error(
      "corridor intake: the named tenant and project are not reachable in this context",
    );
  // The payload names a destination; the context decides whether it is the caller's.
  if (row.tenant_id !== ctx.tenantId || row.project_id !== ctx.projectId) {
    throw new Error("corridor intake: the named destination is not the active context");
  }
  return { tenantId: row.tenant_id, projectId: row.project_id };
}

type ExistingVersion = {
  version_label: string;
  kind: string;
  note: string | null;
  feature_count: number;
  stored: number;
  id: string;
  is_active: boolean;
};

async function buildPlan(
  tx: DbTx,
  ctx: RequestContext,
  input: ParsedIntake,
): Promise<CorridorIntakePlan> {
  const { tenantId, projectId } = await resolveDestination(tx, ctx, input);
  const expectedLayers = layersExpectedForStage(input.stage);
  const layers = readLayers(input);
  const problems: CorridorIntakeProblem[] = [...layers.problems];
  let codes: string[] = [];
  /**
   * Whether every delivered polygon is one GEOS will operate on.
   *
   * `ST_Intersection` **raises** on a self-intersecting ring rather than returning a figure, so
   * measuring overlaps over an invalid layer would abort the plan with a topology exception from
   * inside the database instead of reporting the invalid ring the plan has already named. An
   * overlap measured against a bow-tie is not a finding about a boundary anyway: it is a finding
   * about the ring, and that one is already on the plan and already blocks the import.
   */
  let parcelGeometryUsable = true;

  if (layers.alignment !== null && layers.alignment.features.length !== 1) {
    // A corridor has one axis. Two lines in the layer may be a split centreline, two alternative
    // designs or a second road entirely, and this product cannot tell which — so it refuses rather
    // than importing the first and discarding the rest without saying so.
    problems.push({
      code: "multiple_alignments",
      detail: `the alignment layer carries ${layers.alignment.features.length} features; exactly one is expected`,
      subjects: layers.alignment.features.map((_, i) => `alignment ${i + 1}`),
    });
  }
  if (layers.parcels !== null) {
    const read = readCodes(layers.parcels.features, input.parcelCodeField);
    codes = read.codes;
    problems.push(...read.problems);
    const geometryProblems = await checkGeometries(tx, layers.parcels.features, codes);
    problems.push(...geometryProblems);
    parcelGeometryUsable = geometryProblems.length === 0;
  }
  if (layers.alignment !== null) {
    problems.push(
      ...(await checkGeometries(
        tx,
        layers.alignment.features,
        layers.alignment.features.map((_, i) => `alignment ${i + 1}`),
      )),
    );
  }

  /*
   * Are these figures degrees, is this the size of one corridor, and is it where the declared
   * analysis CRS applies? Three separate questions over everything delivered, asked before any
   * write and with nothing reprojected (ADR-045 §4).
   */
  const deliveredGeometries: unknown[] = [
    ...(layers.alignment?.features ?? []).map((f) => f.geometry),
    ...(layers.parcels?.features ?? []).map((f) => f.geometry),
  ];
  const deliveredSubjects = [
    ...(layers.alignment?.features ?? []).map((_, i) => `alignment ${i + 1}`),
    ...(layers.parcels?.features ?? []).map((_, i) =>
      codes[i] !== undefined && codes[i] !== "" ? codes[i]! : `row ${i + 1}`,
    ),
  ];
  const extentReport = inspectDeliveredExtent(
    deliveredGeometries,
    input.analysisSrid,
    deliveredSubjects,
  );
  problems.push(...extentReport.problems);

  /*
   * The axis, measured before any parcel exists. This used to happen inside the per-parcel loop in
   * APPLY, so a delivery in pieces that do not meet was discovered after the run had started and
   * only because a parcel needed an abscissa. Continuity is a property of the axis, and an axis-only
   * delivery has no parcel to discover it for.
   */
  let alignmentFacts: AlignmentFacts | null = null;
  /*
   * Only once the figures are known to be degrees. `ST_Transform` of a UTM easting read as a
   * longitude is not a wrong answer, it is a PROJ error — so a delivery in metres is refused by the
   * range check above and never measured, rather than failing with `Invalid coordinate` from
   * somewhere inside the database.
   */
  const figuresAreDegrees = !extentReport.problems.some((p) => p.code === "figures_not_in_degrees");
  if (figuresAreDegrees && layers.alignment !== null && layers.alignment.features.length === 1) {
    const measured = await measureAlignment(
      tx,
      layers.alignment.features[0]!.geometry,
      input.analysisSrid,
    );
    let declaredOriginNearerTo: "origin" | "terminus" | null = null;
    if (!measured.continuous) {
      problems.push({
        code: "alignment_not_continuous",
        detail:
          `merging the delivered parts leaves ${measured.routeParts} pieces, so there is no single ` +
          "continuous route to measure a chainage along. Joining them would turn the gap into " +
          "route length and shift every abscissa after it: deliver a continuous axis, or state " +
          "how the pieces connect",
        subjects: ["alignment 1"],
      });
    } else if (measured.lengthM <= 0) {
      problems.push({
        code: "alignment_degenerate",
        detail: "the delivered axis has no length, so there is nothing to measure along",
        subjects: ["alignment 1"],
      });
    } else if (
      input.declaredChainageOrigin !== undefined &&
      measured.origin !== null &&
      measured.terminus !== null
    ) {
      const check = checkDeclaredChainageOrigin(
        input.declaredChainageOrigin,
        measured.origin,
        measured.terminus,
      );
      declaredOriginNearerTo = check.nearerTo;
      problems.push(...check.problems);
    }
    alignmentFacts = { ...measured, declaredOriginNearerTo };
  }

  /*
   * Which polygons claim the same ground. Only once the figures are known to be degrees, for the
   * same reason the axis is measured only then: `ST_Transform` of a UTM easting read as a longitude
   * is a PROJ error, not a wrong answer.
   *
   * The answer sits on the plan beside the counts, so what an operator approves is *170 polygons,
   * six boundary disagreements, the largest 123 m²* rather than a feature count that says nothing
   * about whether the package is coherent.
   */
  let boundaryReview: BoundaryOverlapReview | null = null;
  if (figuresAreDegrees && parcelGeometryUsable && layers.parcels !== null) {
    const overlaps: BoundaryOverlapPair[] = await measureBoundaryOverlaps(
      tx,
      layers.parcels.features,
      codes,
      input.analysisSrid,
    );
    boundaryReview = reviewBoundaryOverlaps(overlaps);
  }

  const labels = {
    parcels: expectedLayers.includes("parcels")
      ? versionLabel("parcels", input.sourceSha256)
      : null,
    alignment: expectedLayers.includes("alignment")
      ? versionLabel("alignment", input.sourceSha256)
      : null,
  };

  const layerSha256 = {
    alignment: expectedLayers.includes("alignment") ? stableHash(input.alignment) : null,
    parcels: expectedLayers.includes("parcels") ? stableHash(input.parcels) : null,
  };

  /*
   * What the destination already holds, with each version's note and the geometry actually
   * attached to it. The counts come back in the same query because they are the cheap half of
   * rule E: a note claiming 170 features over a version carrying 3 rows is not this package.
   */
  const existing = await tx.execute<ExistingVersion>(
    sql`select v.id, v.version_label, v.is_active, d.kind, v.note, v.feature_count,
               case when d.kind = 'parcels'
                    then (select count(*)::int from app.parcel_geometry g
                           where g.tenant_id = v.tenant_id and g.dataset_version_id = v.id)
                    else (select count(*)::int from app.alignment a
                           where a.tenant_id = v.tenant_id and a.dataset_version_id = v.id)
               end as stored
          from app.spatial_dataset_version v
          join app.spatial_dataset d on d.tenant_id = v.tenant_id and d.id = v.dataset_id
         where v.tenant_id = ${tenantId} and v.project_id = ${projectId}
           and d.kind in ('parcels','alignment')
         order by v.version_label`,
  );
  const existingRows = existing.rows ?? (existing as unknown as ExistingVersion[]);
  const byLabel = new Map(existingRows.map((r) => [r.version_label, r]));
  const parcelsRow = labels.parcels === null ? undefined : byLabel.get(labels.parcels);
  const alignmentRow = labels.alignment === null ? undefined : byLabel.get(labels.alignment);

  /*
   * The axis an incorporation is measured against, resolved from the label the delivery named.
   *
   * Named rather than "the active one": the derivation is recorded on the version and must stay
   * explainable after somebody activates a different axis. It still has to *be* the active one —
   * measuring new polygons against a superseded corridor would put them on a map nobody is reading.
   */
  let measuredAgainst: ExistingVersion | null = null;
  if (input.stage === "PARCELS_INCORPORATION") {
    const named = byLabel.get(input.incorporateIntoAlignmentVersionLabel!);
    if (named === undefined || named.kind !== "alignment") {
      problems.push({
        code: "alignment_stage_missing",
        detail:
          "no axis version with that label is in this project, so there is nothing to derive a " +
          "side and an abscissa against. The axis is delivered and activated first",
        subjects: [input.incorporateIntoAlignmentVersionLabel!],
      });
    } else if (!named.is_active) {
      problems.push({
        code: "alignment_stage_missing",
        detail:
          "that axis version is not the active one. Polygons measured against a superseded " +
          "corridor would carry abscissas nobody can place on the map the project is reading",
        subjects: [named.version_label],
      });
    } else if (named.stored < 1) {
      problems.push({
        code: "alignment_stage_missing",
        detail: "that axis version carries no geometry, so there is no route to measure along",
        subjects: [named.version_label],
      });
    } else {
      measuredAgainst = named;
    }
  }

  const expectedParcels = layers.parcels?.features.length ?? 0;
  const expectedAlignments = layers.alignment?.features.length ?? 0;

  /** Does a stored version demonstrably hold *this* layer? A note it cannot prove says no. */
  const proves = (
    row: ExistingVersion | undefined,
    kind: "parcels" | "alignment",
    expectedHash: string | null,
    expectedFeatures: number,
  ): { ok: boolean; why: string } => {
    if (row === undefined) return { ok: false, why: "absent" };
    const note = readIntakeNote(row.note);
    if (note === null) return { ok: false, why: "its note is missing or cannot be read" };
    if (note.kind !== kind) return { ok: false, why: "its note names another layer" };
    if (note.sourceSha256 !== input.sourceSha256) {
      return { ok: false, why: "it was imported from a different declared source" };
    }
    if (expectedHash === null || note.layerSha256 !== expectedHash) {
      return { ok: false, why: "the layer content differs from what is stored" };
    }
    if (note.condition !== input.condition) {
      return { ok: false, why: "it was imported under a different condition" };
    }
    if (note.stage !== input.stage) {
      return { ok: false, why: "it was imported in a different stage of the delivery" };
    }
    if (note.featureCount !== expectedFeatures || row.feature_count !== expectedFeatures) {
      return { ok: false, why: "the feature count differs" };
    }
    if (row.stored !== expectedFeatures) {
      return { ok: false, why: "the geometry rows attached to it do not match its count" };
    }
    return { ok: true, why: "" };
  };

  const parcelsProven = expectedLayers.includes("parcels")
    ? proves(parcelsRow, "parcels", layerSha256.parcels, expectedParcels)
    : { ok: true, why: "" };
  const alignmentProven = expectedLayers.includes("alignment")
    ? proves(alignmentRow, "alignment", layerSha256.alignment, expectedAlignments)
    : { ok: true, why: "" };

  let refusal: string | null = null;
  const ownLabels = [labels.alignment, labels.parcels].filter((l): l is string => l !== null);
  const presentOwn = ownLabels.filter((l) => byLabel.has(l));
  const allPresent = presentOwn.length === ownLabels.length;
  const somePresent = presentOwn.length > 0;
  const reuses = parcelsProven.ok && alignmentProven.ok && allPresent;

  /*
   * A version that is neither this package's own nor the axis an incorporation continues.
   *
   * This is the input to `IDENTITY_CONFIRMATION_REQUIRED`, and the only thing staging changed about
   * it: the axis a second-stage delivery explicitly names is not "another package". Everything else
   * still is — including any other parcels version, checked separately below, because incorporating
   * polygons where polygons already exist is a *substitution* however it is spelled.
   */
  const continued = measuredAgainst?.version_label ?? null;
  const otherPackage = existingRows.some(
    (r) => !ownLabels.includes(r.version_label) && r.version_label !== continued,
  );
  const otherParcelsPackage = existingRows.some(
    (r) => r.kind === "parcels" && !ownLabels.includes(r.version_label),
  );

  if (somePresent && !allPresent) {
    problems.push({
      code: "incomplete_import_state",
      detail: "this destination holds one half of this package; the import did not finish",
      subjects: presentOwn,
    });
    refusal = "INCOMPLETE_IMPORT_STATE";
  } else if (allPresent && !reuses) {
    /*
     * Every label of this stage is here and at least one cannot prove it holds this content. The
     * declared source hash is unchanged — that is exactly the case a label comparison called a
     * no-op.
     */
    problems.push({
      code: "import_content_mismatch",
      detail:
        "versions with these labels already exist but do not hold this package's content: " +
        [
          parcelsProven.ok ? null : `parcels — ${parcelsProven.why}`,
          alignmentProven.ok ? null : `alignment — ${alignmentProven.why}`,
        ]
          .filter((x): x is string => x !== null)
          .join("; "),
      subjects: ownLabels,
    });
    refusal = "IMPORT_CONTENT_MISMATCH";
  } else if (!reuses && (otherPackage || otherParcelsPackage)) {
    /*
     * A different package against a destination that already holds one. A source code is unique
     * within a delivery and unproven across deliveries, so matching by code could rename somebody
     * else's parcel. The boolean an operator can set is deliberately **not** enough on its own:
     * lifting this needs a reviewed mapping, which V1 does not have, and overlap, proximity and
     * row order are not that mapping.
     */
    refusal = "IDENTITY_CONFIRMATION_REQUIRED";
  }

  const present = codes.filter((c) => c !== "");
  const matched =
    present.length === 0
      ? 0
      : (
          await tx
            .select({ code: gisSchema.parcel.parcelCode })
            .from(gisSchema.parcel)
            .where(
              and(
                eq(gisSchema.parcel.tenantId, tenantId),
                eq(gisSchema.parcel.projectId, projectId),
                inArray(gisSchema.parcel.parcelCode, present),
              ),
            )
        ).length;

  const parcelsRead = layers.parcels?.features.length ?? 0;
  const destinationVersionLabels = existingRows.map((r) => r.version_label);

  const fingerprint = stableHash({
    contract: CORRIDOR_INTAKE_CONTRACT,
    tenantId,
    projectId,
    stage: input.stage,
    sourceLabel: input.sourceLabel,
    receivedAt: input.receivedAt,
    alignmentLabel: input.alignmentLabel ?? null,
    incorporateIntoAlignmentVersionLabel: input.incorporateIntoAlignmentVersionLabel ?? null,
    declaredChainageOrigin: input.declaredChainageOrigin ?? null,
    sourceSha256: input.sourceSha256,
    layerSha256,
    parcelCodeField: input.parcelCodeField,
    sourceSrid: input.sourceSrid,
    analysisSrid: input.analysisSrid,
    condition: input.condition,
    identityBasis: PROVISIONAL_SOURCE_CODE,
    destinationVersionLabels,
    activate: input.activate,
  });

  /*
   * Absent, never zero. An axis-only delivery says so by naming `parcels` among the layers it did
   * not bring, which is what *Predios pendientes de carga* reads from.
   */
  const layersAbsent = [
    ...(expectedLayers.includes("parcels") ? [] : ["parcels"]),
    ...(expectedLayers.includes("alignment") ? [] : ["alignment"]),
    "affectations",
    "chainage",
    "influenceAreas",
  ];

  return {
    contract: CORRIDOR_INTAKE_CONTRACT,
    fingerprint,
    stage: input.stage,
    layerSha256,
    destinationVersionLabels,
    tenantId,
    projectId,
    sourceSha256: input.sourceSha256,
    sourceSrid: input.sourceSrid,
    analysisSrid: input.analysisSrid,
    identityBasis: PROVISIONAL_SOURCE_CODE,
    parcelsRead,
    alignmentsRead: layers.alignment?.features.length ?? 0,
    parcelsToCreate: parcelsRead - matched,
    parcelsToMatch: matched,
    layersAbsent,
    expectedLayers,
    versionLabels: labels,
    measuredAgainstVersionLabel: measuredAgainst?.version_label ?? null,
    measuredAgainstVersionId: measuredAgainst?.id ?? null,
    parcelsPending: input.stage === "AXIS_ONLY",
    extent: {
      figuresSrid: DELIVERED_FIGURES_SRID,
      bounds: extentReport.bounds,
      positions: extentReport.positions,
      spanLonDegrees: extentReport.spanLonDegrees,
      spanLatDegrees: extentReport.spanLatDegrees,
      analysisZone: extentReport.analysisZone,
      locationVerifiable: extentReport.locationVerifiable,
    },
    alignmentFacts,
    boundaryReview,
    reusesExistingVersions: reuses,
    problems,
    applicable: problems.length === 0 && refusal === null,
    refusal,
  };
}

/** PLAN writes nothing. It opens a transaction only so RLS and the same validator apply. */
export async function planCorridorIntake(
  db: Database,
  ctx: RequestContext,
  input: CorridorIntakeInput,
): Promise<CorridorIntakePlan> {
  requireCapability(ctx, "gis.parcels");
  requirePermission(ctx, "geometry.import");
  const parsed = corridorIntakeInputSchema.parse(input);
  return withDbContext(db, ctx, async (tx) => {
    const plan = await buildPlan(tx, ctx, parsed);
    await tx.execute(sql`select 1`);
    return plan;
  });
}

/** Why a run was refused, in the words the plan already used. */
function refusalMessage(plan: CorridorIntakePlan): string {
  const codes = plan.problems.map((p) => p.code).join(", ");
  const details = plan.problems.map((p) => p.detail).join(" · ");
  const head = plan.refusal ?? (codes === "" ? "not applicable" : codes);
  return details === "" ? head : `${head} — ${details}`;
}

/**
 * Writes once, inside one transaction, against a plan somebody else approved.
 *
 * `approvedPlanFingerprint` is handed in **separately** from the input. The earlier version let
 * the caller build its own expectation out of the very descriptor it was applying, which is not
 * an approval but a tautology: it agreed with itself about a GeoJSON nobody had reviewed. Here
 * the plan is recomputed inside the writing transaction, from the files as they are *now*, and a
 * fingerprint that no longer matches is `STALE_OR_UNAPPROVED_PLAN`.
 */
export async function applyCorridorIntake(
  db: Database,
  ctx: RequestContext,
  input: CorridorIntakeInput,
  approvedPlanFingerprint: string,
): Promise<CorridorIntakeResult> {
  requireCapability(ctx, "gis.parcels");
  requirePermission(ctx, "geometry.import");
  const parsed = corridorIntakeInputSchema.parse(input);
  if (approvedPlanFingerprint.length !== 64) {
    throw new Error("corridor intake: apply requires the fingerprint of an approved plan");
  }

  return withDbContext(db, ctx, async (tx) => {
    // Recomputed inside the writing transaction, from the files as they are now — not carried
    // over from the planning one, and not derived from this call's own input.
    const plan = await buildPlan(tx, ctx, parsed);
    if (plan.fingerprint !== approvedPlanFingerprint) {
      throw new Error(
        "corridor intake refused: STALE_OR_UNAPPROVED_PLAN — the layers, the destination or " +
          "the options changed since the plan was approved",
      );
    }
    // Applicability first. A no-op reached before this would have answered "already imported"
    // over an input whose geometry or codes this run had just refused.
    if (!plan.applicable && !plan.reusesExistingVersions) {
      throw new Error(`corridor intake refused: ${refusalMessage(plan)}`);
    }
    if (plan.reusesExistingVersions) {
      return {
        plan,
        applied: false,
        noop: true,
        parcelsCreated: 0,
        parcelsMatched: 0,
        geometriesWritten: 0,
        sideDerived: 0,
        chainageDerived: 0,
        parcelsVersionId: null,
        alignmentVersionId: null,
        activations: [],
      };
    }
    if (!plan.applicable) {
      throw new Error(`corridor intake refused: ${refusalMessage(plan)}`);
    }

    const layers = readLayers(parsed);
    const parcelFeatures = layers.parcels?.features ?? [];
    const alignmentFeature = layers.alignment?.features[0] ?? null;
    const { codes } = readCodes(parcelFeatures, parsed.parcelCodeField);
    const { tenantId, projectId } = plan;

    /*
     * `LIVE_OPERATIONAL`, never `DEMO_SIMULATION`: this is a consultancy's own corridor, and
     * labelling it as a demonstration would be the one mistake invariant 4 exists to prevent.
     * `PENDING` validation, because an import is not a review: nobody has yet said the cartography
     * is right, and the product records rather than decides.
     */
    const provenance = async (
      transformation: "ORIGINAL" | "DERIVED",
      title: string,
      note: string,
    ) => {
      const id = randomUUID();
      await tx.execute(sql`
        insert into app.provenance_record
          (id, tenant_id, project_id, regime, origin, transformations, granularity,
           title, note, source_label, source_version, method, captured_at, validation_state)
        values (${id}, ${tenantId}, ${projectId}, 'LIVE_OPERATIONAL', 'IMPORTED_DATASET',
                ARRAY[${transformation}]::app.provenance_transformation[], 'INDIVIDUAL',
                ${title}, ${note}, ${parsed.sourceLabel},
                ${`sha256:${parsed.sourceSha256.slice(0, 12)}`}, ${note},
                ${parsed.receivedAt}::timestamptz, 'PENDING')`);
      return id;
    };

    const importedNote =
      `imported from ${parsed.sourceLabel}; figures received in EPSG:${DELIVERED_FIGURES_SRID}, ` +
      `source declared EPSG:${parsed.sourceSrid}, measured in EPSG:${parsed.analysisSrid}; ` +
      `${parsed.condition}; stage ${parsed.stage}`;

    const dataset = async (kind: "parcels" | "alignment", label: string) => {
      const found = await tx.execute<{ id: string }>(
        sql`select id from app.spatial_dataset where tenant_id = ${tenantId} and project_id = ${projectId} and kind = ${kind} limit 1`,
      );
      const hit = (found.rows ?? (found as unknown as { id: string }[]))[0];
      if (hit !== undefined) return hit.id;
      const id = randomUUID();
      await tx.execute(sql`
        insert into app.spatial_dataset (id, tenant_id, project_id, kind, label, created_at)
        values (${id}, ${tenantId}, ${projectId}, ${kind}, ${label}, now())`);
      return id;
    };

    const version = async (
      datasetId: string,
      label: string,
      kind: "parcels" | "alignment",
      count: number,
      layerHash: string,
      provenanceId: string,
      measuredAgainstVersionId: string | null,
    ) => {
      const id = randomUUID();
      // The note is what a later run reads to decide whether this package is already here. It
      // carries the hash of the layer actually imported, not the label an operator declared.
      const note: IntakeNote = {
        contract: CORRIDOR_INTAKE_CONTRACT,
        kind,
        stage: parsed.stage,
        sourceSha256: parsed.sourceSha256,
        layerSha256: layerHash,
        condition: parsed.condition,
        featureCount: count,
      };
      // The unique index on (tenant_id, dataset_id, version_label) is what makes a concurrent
      // retry of the same package fail rather than duplicate. A SELECT before INSERT would not.
      await tx.execute(sql`
        insert into app.spatial_dataset_version
          (id, tenant_id, project_id, dataset_id, version_label, origin, source_srid, analysis_srid,
           feature_count, is_active, produced_at, note, intake_stage, delivery_condition,
           measured_against_version_id, provenance_id, created_at)
        values (${id}, ${tenantId}, ${projectId}, ${datasetId}, ${label}, 'imported',
                ${parsed.sourceSrid}, ${parsed.analysisSrid}, ${count}, false,
                ${parsed.receivedAt}::timestamptz, ${JSON.stringify(note)},
                ${parsed.stage}::app.corridor_intake_stage,
                ${parsed.condition}::app.spatial_delivery_condition,
                ${measuredAgainstVersionId}, ${provenanceId}, now())`);
      return id;
    };

    let alignmentVersionId: string | null = null;
    if (alignmentFeature !== null && plan.versionLabels.alignment !== null) {
      const alignProv = await provenance("ORIGINAL", "Eje vial importado", importedNote);
      const alignmentDatasetId = await dataset("alignment", parsed.alignmentLabel!);
      alignmentVersionId = await version(
        alignmentDatasetId,
        plan.versionLabels.alignment,
        "alignment",
        1,
        plan.layerSha256.alignment!,
        alignProv,
        null,
      );
      await tx.execute(sql`
        insert into app.alignment (id, tenant_id, project_id, dataset_version_id, label, geom, length_m, provenance_id, created_at)
        select ${randomUUID()}, ${tenantId}, ${projectId}, ${alignmentVersionId}, ${parsed.alignmentLabel!},
               ST_Multi(g), round(ST_Length(ST_Transform(g, ${parsed.analysisSrid}::integer))::numeric, 2), ${alignProv}, now()
          from (select ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(alignmentFeature.geometry)}), 4326) as g) s`);
    }

    /*
     * Which axis the polygons are measured against.
     *
     * When they arrive with it, that is the version just written. When they arrive days later, it
     * is the version the delivery **named** and the plan verified is the active one. Either way it
     * is recorded on the parcels version, so the derivation stays explainable after a later
     * replacement.
     */
    const measuredAgainstVersionId =
      plan.stage === "PARCELS_INCORPORATION" ? plan.measuredAgainstVersionId : alignmentVersionId;

    let parcelsVersionId: string | null = null;
    let parcelProv: string | null = null;
    let derivedProv: string | null = null;
    if (parcelFeatures.length > 0 && plan.versionLabels.parcels !== null) {
      parcelProv = await provenance("ORIGINAL", "Predios importados", importedNote);
      derivedProv = await provenance(
        "DERIVED",
        "Lateralidad y abscisa derivadas",
        /*
         * The note says the abscissa is **calculated**, and whether anybody confirmed where
         * `0+000` is. A chainage derived from the first vertex of a delivered line is a number
         * measured along geometry, not a station from a surveyed origin, and the difference is
         * invisible once it reads `2+840` on a screen. The two cases are different sentences
         * rather than one hedged one (ADR-045 §4).
         */
        parsed.declaredChainageOrigin === undefined
          ? "side and chainage calculated from the axis version " +
              `${plan.measuredAgainstVersionLabel ?? plan.versionLabels.alignment ?? "—"}; ` +
              "the delivery declares neither, and no official origin of the chainage has been " +
              "confirmed: 0+000 is the first vertex of the delivered line"
          : "side and chainage calculated from the axis version " +
              `${plan.measuredAgainstVersionLabel ?? plan.versionLabels.alignment ?? "—"}; ` +
              "the delivery declares an origin of the chainage and it was checked against the " +
              "first vertex of the delivered line",
      );
      const parcelsDatasetId = await dataset("parcels", "Predios");
      parcelsVersionId = await version(
        parcelsDatasetId,
        plan.versionLabels.parcels,
        "parcels",
        parcelFeatures.length,
        plan.layerSha256.parcels!,
        parcelProv,
        measuredAgainstVersionId,
      );
    }

    let parcelsCreated = 0;
    let parcelsMatched = 0;
    let sideDerived = 0;
    let chainageDerived = 0;

    for (const [i, feature] of parcelFeatures.entries()) {
      const code = codes[i]!;
      const geomJson = JSON.stringify(feature.geometry);
      /*
       * Side and chainage are computed against the axis version named above, and recorded as
       * DERIVED. The delivery declares neither, and `parcel.side` is NOT NULL: `both` means a plot
       * on both sides and `left` would be a coin toss, so neither is used to mean "unknown". That
       * is exactly why an axis-only delivery writes no parcel — there would be nothing honest to
       * put in the column — and why the derivation happens here, when the polygons arrive.
       * The sign of the cross product against the axis direction is deterministic, and
       * `chainage_method = 'centroid_projection'` is the value the product already uses for exactly
       * this — a derived point, never a declared abscissa, which stays null.
       *
       * Measured on the **whole** route, in metres, in one space.
       *
       * What this replaced had three compounding errors: `ST_GeometryN(geom, 1)` — the first part
       * of a `MultiLineString`, so every parcel past a join was projected onto a line that does
       * not reach it; `ST_LineLocatePoint` on geographic geometry, which returns a fraction of the
       * line's length *in degrees*; and that fraction multiplied by the **projected** length of
       * that same first part. On one short, straight, near-equatorial segment the three cancel out
       * to something plausible, which is exactly why it survived (TD-132).
       *
       * Now: one transform into the dataset's own `analysis_srid` up front, `ST_LineMerge` over the
       * whole delivery, and both the fraction and the length taken on that single projected route.
       * The side is computed on the same projected geometry, so the cross product is a sign in
       * metres rather than a sign in mixed units.
       *
       * `route_parts` comes back so the caller can refuse a delivery that cannot be walked: when
       * merging leaves more than one piece there is no single distance *along* anything, and a
       * chainage derived from one of the pieces would be a number with no referent. The plan has
       * already refused that case; this stays as the layer underneath it.
       */
      const derived = await tx.execute<{
        side: string;
        chainage: string;
        route_parts: number;
      }>(sql`
        with a as (
          select ST_LineMerge(ST_Transform(geom, ${parsed.analysisSrid}::integer)) as route
            from app.alignment
           where tenant_id = ${tenantId} and dataset_version_id = ${measuredAgainstVersionId}
           limit 1
        ),
        g as (
          select ST_Transform(
                   ST_Centroid(ST_SetSRID(ST_GeomFromGeoJSON(${geomJson}), 4326)),
                   ${parsed.analysisSrid}::integer) as c
        ),
        f as (
          select a.route, g.c,
                 ST_LineLocatePoint(a.route, g.c) as t,
                 ST_Length(a.route) as len,
                 coalesce(ST_NumGeometries(a.route), 1) as parts
            from a, g
           where GeometryType(a.route) = 'LINESTRING'
        ),
        s as (
          select c, t, len, parts,
                 ST_LineInterpolatePoint(route, greatest(t - 0.0005, 0)) as p0,
                 ST_LineInterpolatePoint(route, least(t + 0.0005, 1)) as p1
            from f
        )
        select case when (ST_X(p1) - ST_X(p0)) * (ST_Y(c) - ST_Y(p0))
                       - (ST_Y(p1) - ST_Y(p0)) * (ST_X(c) - ST_X(p0)) > 0
                    then 'left' else 'right' end as side,
               round((t * len)::numeric, 1)::text as chainage,
               parts::int as route_parts
          from s`);
      const rows = (derived.rows ??
        (derived as unknown as {
          side: string;
          chainage: string;
          route_parts: number;
        }[])) as ReadonlyArray<{ side: string; chainage: string; route_parts: number }>;
      /*
       * No row means `GeometryType(route) <> 'LINESTRING'`: the delivery is in pieces that do not
       * meet. Joining them would turn the gap into route length and shift every abscissa after it,
       * so the import stops and names what arrived rather than writing numbers nobody can place.
       */
      const d = rows[0];
      if (d === undefined) {
        throw new InvalidInput(
          "the alignment these polygons are measured against is not a single continuous route: " +
            "merging the parts leaves more than one, so there is no distance along it to derive " +
            "an abscissa from. Deliver a continuous axis, or state how the pieces connect.",
        );
      }
      sideDerived += 1;
      chainageDerived += 1;

      const found = await tx
        .select({ id: gisSchema.parcel.id })
        .from(gisSchema.parcel)
        .where(
          and(
            eq(gisSchema.parcel.tenantId, tenantId),
            eq(gisSchema.parcel.projectId, projectId),
            eq(gisSchema.parcel.parcelCode, code),
          ),
        )
        .limit(1);
      let parcelId = found[0]?.id;
      if (parcelId === undefined) {
        parcelId = randomUUID();
        await tx.execute(sql`
          insert into app.parcel
            (id, tenant_id, project_id, parcel_code, side, status, chainage_m, chainage_method, provenance_id, created_at)
          values (${parcelId}, ${tenantId}, ${projectId}, ${code}, ${d.side}::app.parcel_side,
                  'estimated', ${d.chainage}, 'centroid_projection', ${derivedProv}, now())`);
        parcelsCreated += 1;
      } else {
        // A matched parcel keeps its UUID, and therefore every visit, response and photograph
        // that already points at it (GIS_IMPORT_CONTRACT §1).
        parcelsMatched += 1;
      }

      await tx.execute(sql`
        insert into app.parcel_geometry
          (id, tenant_id, project_id, parcel_id, dataset_version_id, geom, area_m2, is_active, provenance_id, created_at)
        select ${randomUUID()}, ${tenantId}, ${projectId}, ${parcelId}, ${parcelsVersionId},
               ST_Multi(g), round(ST_Area(ST_Transform(g, ${parsed.analysisSrid}::integer))::numeric, 2), false, ${parcelProv}, now()
          from (select ST_SetSRID(ST_GeomFromGeoJSON(${geomJson}), 4326) as g) s`);
    }

    /*
     * Activation shares this transaction. Done afterwards through the public use-case it opened a
     * transaction of its own per version, so a failure on the second committed the first and left
     * the map showing this package's axis beside the previous package's parcels, with nothing to
     * roll it back. Both, or neither — and in a staged delivery, each stage activates what it
     * actually wrote.
     */
    const activations: DatasetActivation[] = [];
    if (parsed.activate) {
      for (const id of [alignmentVersionId, parcelsVersionId]) {
        if (id !== null) activations.push(await activateDatasetVersionInTx(tx, ctx, id));
      }
    }

    return {
      plan,
      applied: true,
      noop: false,
      parcelsCreated,
      parcelsMatched,
      geometriesWritten: parcelFeatures.length,
      sideDerived,
      chainageDerived,
      parcelsVersionId,
      alignmentVersionId,
      activations,
    };
  });
}
