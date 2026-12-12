# Official GIS import contract

> **The package arrived on 2 September 2026 and is imported.** This document was written before it
> existed, to say what an importer would need; it is kept, and **amended where the real delivery
> proved it wrong** (ADR-023). What actually happened is in `docs/REAL_DATA_INTAKE.md`. Read with
> `docs/DATA_MODEL.md` §3.3, `docs/PROVENANCE.md` and ADR-005.
>
> Three amendments, all marked below: multi-part geometry is **stored**, not rejected (§2); a
> declared placeholder remap joins the three matching cases (§3); and a delivery may arrive in
> **stages**, the axis before the polygons (§1a, §8, ADR-045).

## 1. What replacement means

An import does **not** rebuild parcels. It creates a new `SpatialDatasetVersion`, writes new
`ParcelGeometry` rows against it, names the version it supersedes, and becomes active. The old
version stays queryable, so a figure produced from it remains explainable.

```
SpatialDataset (kind = 'parcels')
  └── parcels_v1   origin=generated  is_active=false  ← what Slice 2 seeds
  └── parcels_v2   origin=imported   is_active=true   supersedes=parcels_v1
```

Consequences the importer must honour:

- `Parcel.id` is never reissued. A parcel matched by `parcel_code` keeps its UUID, and every
  future visit, instrument, finding and media row that points at it stays valid.
- Exactly one active version per dataset and one active geometry per parcel; both are enforced by
  unique partial indexes, so a half-finished import cannot leave two truths on the map.
- Superseded rows are not deleted.

### 1a. A delivery may arrive in stages (ADR-045)

The unit of import is still a `SpatialDatasetVersion`, and one delivery may now cover **part** of a
package. The axis is surveyed and handed over first; the parcel polygons follow days or weeks
later.

| Stage | What the delivery brings | What it writes |
|---|---|---|
| `AXIS_ONLY` | the alignment alone | one alignment version, its geometry, its provenance, activated. **No parcel at all** |
| `PARCELS_INCORPORATION` | the polygons, naming the axis version they are measured against | one parcels version, its parcels, their geometry, and the side and chainage derived **then** |
| `AXIS_AND_PARCELS` | both at once, as before | both versions |

The axis-only stage writes no parcel because `app.parcel.side` is `NOT NULL` and is derived against
the axis: there is no honest *unknown* to store, and the parcel codes live in the polygon file, so
there is nothing to enumerate either. A project in that state reports **`PARCELS_PENDING`** —
*predios pendientes de carga* — and no rectangle, centroid, position or chainage stands in for the
polygons that have not arrived.

An incorporation **names** its axis version (by version label) rather than resolving to whichever
is active, and the link is stored as `measured_against_version_id` with a composite self-FK: an
abscissa can always say what it was measured against, and that version cannot be deleted while it
does. The named axis must exist, be of kind `alignment`, be **active** and carry geometry;
otherwise the delivery is refused.

`delivery_condition` records the deliverer's own statement — `PRELIMINARY_DRAFT` or `FINAL` — so a
proposal is distinguishable from a confirmed delivery. Both columns are nullable: a version
imported before this existed declares nothing, which is the truth about it.

The protection against substitution is unchanged. A second *polygon* package handed to a
destination that already holds one is still `IDENTITY_CONFIRMATION_REQUIRED`, and the operator's
confirmation flag is still **not sufficient** on its own. The only thing staging changes is that
the axis version an incorporation explicitly names is not "another package".

## 2. What an official package must state

| Field | Why it is required |
|---|---|
| CRS (EPSG code) | our storage CRS is a demo assumption; the import declares the real one and geometry is transformed to the project's configured CRS |
| Geometry type per layer | ~~`Polygon` for parcels and affectations, `LineString` for the alignment; multi-part geometry is rejected rather than silently flattened~~ **Amended (ADR-023):** multi-part geometry is *stored as it arrived*. 20 of the 141 delivered parcels are two polygons and one affectation is eight — a plot split by the road, or with a detached portion. Rejecting them would drop 14 % of a real study's parcels and flattening would lose land a right of way pays for. The columns are `MultiPolygon` and `MultiLineString`; what must never happen silently is discarding parts to fit a narrower type |
| Feature count | reconciled against rows written; a mismatch fails the run |
| Parcel identifier | the business code the package uses, mapped to `parcel_code`; if the package uses cadastral keys of identified persons, they are **not** stored as the code (SECURITY.md §10) |
| Source and date | who produced it and when, recorded on the provenance record |
| Licence or authorisation to use | recorded on the provenance record; the product records, it does not decide |

## 3. Matching rules (to be decided with the first real package)

Three cases, none of which may be resolved silently:

| Case | Proposed handling |
|---|---|
| A code in the package matches an existing parcel | new geometry version, same `Parcel.id` |
| A code exists only in the package | new parcel, `status = estimated`, flagged for review |
| A code exists only in our data | parcel kept, geometry deactivated, `status` unchanged, listed in the run report as unmatched |
| **Amended (ADR-023).** Every code exists only in our data, because ours were placeholders | when the manifest declares `placeholderRemap: "ordinal_along_corridor"`, an unmatched *placeholder* is **renamed** to the incoming code, in order along the corridor, keeping its UUID and everything that points at it. A one-time, declared transition — not a matching rule — and it never reassigns a code the package knows. Without the declaration, an unmatched incoming code creates a parcel, as above |

An import run reports these three counts before anything is activated. Activation is a separate,
audited decision.

## 4. Provenance the import must write

Every imported version gets a provenance record with the four facets (ADR-005):

- **regime** `HISTORICAL_OBSERVED` or `LIVE_OPERATIONAL`, never `DEMO_SIMULATION`;
- **origin** `IMPORTED_DATASET`;
- **transformations** at least `ORIGINAL`, plus `REPROJECTED` when the CRS differs from storage;
- **granularity** `INDIVIDUAL` for parcel features.

The layer legend then derives to `OFFICIAL_CADASTRE` or `OFFICIAL_IMPORTED_ALIGNMENT` on its own.
There is no field to set, and no path by which synthetic data can be re-labelled as official:
`deriveLayerLegend` returns `SYNTHETIC_PARCELS` for any `DEMO_SIMULATION` regime whatever the
origin claims (asserted in `packages/domain/test/gis.test.ts`).

## 5. Validation the import must pass

- `ST_IsValid` and non-empty on every geometry (already a CHECK).
- Geometry inside the project's declared extent; anything outside fails the run rather than
  landing on a map somewhere else in the world.
- Parcel codes matching `PARCEL_CODE_PATTERN` (already a CHECK).
- Areas recomputed by PostGIS in the storage CRS, never taken from the package's own attributes.

## 6. Where this will run

An import is a **job**, not a request (ARCHITECTURE.md §6): `ImportRun` carries
`{ tenantId, projectId, actor, runId }`, the worker builds a `JobContext` with the same RLS
settings, and progress is written to the run row so the surface can show `syncing`. Nothing about
the import happens inside an HTTP request.

## 6a. What is imported, and what is only drawn behind it

Everything this contract governs is **evidence**: it arrives as a `SpatialDatasetVersion`, carries
provenance, is named in the layer legend and may be cited.

A **reference basemap is none of those things** and is not an import. It is third-party tiles drawn
underneath, chosen by a reader, configurable per deployment and absent by default
(`docs/BASEMAP_POLICY.md`). It never becomes a dataset version, never acquires a provenance record,
and is never matched, validated or reconciled against anything here. Nothing on it may be treated
as a source: if satellite imagery appears to contradict a delivered polygon, that is a finding to
put to the consultancy, not a correction to apply.

## 7. Open decisions

- Whether the package is uploaded through the product or staged in object storage first.
- Whether affectations arrive with the package or stay derived from the right-of-way strip.
- Whether unmatched parcels are archived or kept visible with no geometry (`partial GIS`).
- The project's real CRS, which the first package settles.

## 8. Preview validation, and three coordinate systems kept apart (ADR-045)

**Nothing is reprojected by `source_srid`.** Three CRS roles are distinct and must stay so:

| Role | Where | What it does |
|---|---|---|
| the CRS the **source** declares | `source_srid` | provenance only |
| the CRS of the **figures received** | fixed EPSG:4326, longitude first | what the geometry is read as |
| the **projected analysis** CRS | `analysis_srid` (ADR-017) | where metres are measured |

A delivery arrives **already normalised to 4326** (`docs/ESPECIFICACION_ENTREGA_CARTOGRAFIA.md`),
and `source_srid` says what it came from. Transforming by it would turn correct degrees into
nonsense metres, silently, because the result is still a valid number. If UTM input is ever
accepted it must be a separate, unambiguous declaration of what the figures in the file are, with a
test proving both paths agree. **No CRS is ever guessed.**

Checked before anything is written, and reported as the plan's `problems`:

| Check | Refuses |
|---|---|
| the figures are degrees | a longitude outside ±180 or a latitude outside ±90 — a file in metres, with the offending features named |
| the extent is plausible | more than five degrees across (a merged national layer, a stray vertex at the origin), or a zero span |
| the location is where the analysis CRS applies | a corridor nowhere near the declared UTM band, with a tolerance for projects sitting over a zone edge. An analysis code whose area of use cannot be derived makes the location **unverifiable**, which is reported as a fact and never as a problem |
| the axis is one continuous route | `ST_LineMerge` leaving more than one piece. Checked at **plan** time, because an axis-only delivery never reaches the per-parcel loop where this used to be discovered |
| the chainage starts where the delivery says | the plan reports which end will be `0+000`; a declared origin nearer the other end means the axis was drawn backwards, and every abscissa would count from the wrong end |

The alignment is measured only once the figures are known to be degrees: `ST_Transform` of a UTM
easting read as a longitude is a PROJ error, not a wrong answer, and the refusal should come from
the range check that can explain itself.

**`problems: []` does not mean a map was imported.** The plan answers five separate questions —
`problems`, `refusal`, `applicable`, then what execution wrote, then what activation did — and the
surface and the tests report them separately. A clean plan is not an import; an applicable plan is
not an import; an apply with `noop: true` wrote nothing.

### 8a. Who may import

`geometry.import`, held by `PROJECT_DATA_MANAGER` (*Gestor de información*) and `GIS_SPECIALIST`
(*Cartografía*). A `COORDINATOR` holds `parcels.write` and **not** `geometry.import`, so the
*Carga de cartografía* form is not rendered for them and the use-case refuses them anyway — hiding
a form is not authorization.

### 8b. Overlapping boundaries are reported, not repaired (ADR-045 §6)

A real package overlaps. The plan measures every pair of delivered polygons that cover the same
ground, in `analysis_srid` because an area is metres, and classifies them:

| | What happens |
|---|---|
| a shared boundary | **nothing** — adjacency intersects in a line, whose area is zero |
| over `BOUNDARY_OVERLAP_REVIEW_THRESHOLD_M2` (0,05 m²) | the pair is **named**, with its area, largest first |
| under it | the pair is **counted**, with the threshold that produced the count: one boundary digitised twice |

What the import does **not** do: clip, snap, `buffer(0)`, `ST_MakeValid`, take a difference, drop
either parcel, or infer that two overlapping polygons are the same parcel. A boundary this product
moved silently is a boundary nobody surveyed, and §1's identity rule is unchanged by anything
measured here.

An overlap is **not** a `problem`: `applicable` stays true and the package imports, because
refusing it would leave the study with no cartography at all over a corridor whose parcels are
mostly uncontested. The surface says the polygon may move and that a definitive affectation is best
not rested on it yet; the parcel can still be visited, surveyed and photographed.

The review is **recomputed on read**, from the geometry that is active now, never stored as a flag:
a flag outlives the boundary it described. Closing a review inside the product does not exist
(TD-162), and it is not a `quality_finding` — that carries a `requirement_key` naming a rule in the
Quality Gate's own catalogue (ADR-020), and this is a property of one delivered layer.
