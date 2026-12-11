# ADR-043 — A cartographic delivery arrives in stages, and the axis is one of them

- Status: Accepted
- Date: 11 December 2026
- Related: ADR-003 (core + profile extension), ADR-005 (provenance facets), ADR-013 (Drizzle +
  reviewed SQL), ADR-016 (route access policy), ADR-017 (`analysis_srid` per dataset version),
  ADR-025 / ADR-029 (a stored value is never rendered; a label for it is), ADR-030
  (`PROJECT_DATA_MANAGER` prepares a project), `docs/GIS_IMPORT_CONTRACT.md`,
  `docs/ESPECIFICACION_ENTREGA_CARTOGRAFIA.md`.
- Amends `docs/GIS_IMPORT_CONTRACT.md` (§2 the unit of import, and a new §8 on preview
  validation). Adds no capability and no permission. Migration **0068**.

## Context

The corridor intake use-case existed and worked, and it could only be fed one way: an **axis and
its parcel polygons in the same call**. The cartographer who will actually deliver the next eight
studies does not work that way, and said so — the axis is surveyed, checked and handed over first,
and the parcel polygons follow days or weeks later, once the frontage has been walked.

So the product could not accept the first half of a delivery at all. A cartographer with a finished
axis had nothing to do with it but wait, and the GIS surface said *este proyecto aún no tiene
geometría* either way, which was false the moment the axis existed.

### Why the two were coupled, and why the coupling is not a bug

This is the part worth stating precisely, because the honest fix is not to loosen it.

`app.parcel.side` is `NOT NULL` and `chainage_m` is derived; both are computed **against the
axis** — which side of the road the parcel is on, and how far along it. There is no `unknown` in
the `side` enum and there should not be: a parcel whose side is unknown is a parcel nobody has
located, and a product that stores `unknown` there will sooner or later print it in a table of
affected properties as though it were a finding.

That is *why* the axis goes first. The coupling is real; what was missing was the **stage**, which
is a different thing from the dependency.

Three candidate shapes were considered.

1. **Write the parcels with a placeholder side** — rejected. It invents a fact (`left`) or a value
   that does not exist (`unknown`), and the chainage would be either null in a `NOT NULL` world or
   a number measured against nothing.
2. **Write the parcels with no geometry and derive later** — rejected. The parcel codes are in the
   *polygon* file; in an axis-only delivery there is nothing to enumerate. Creating parcel rows for
   codes nobody has delivered would be inventing the parcels themselves.
3. **The axis-only stage writes no parcel at all** — adopted. It is the only one of the three that
   says, by the shape of the data, exactly what is true: there is a corridor and there are no
   parcels yet.

## Decision

### 1. A stage is a property of a delivery, and the version is still the delivery

No new table. A `SpatialDatasetVersion` **is** a delivery already — it carries the source label,
the SHA-256, the reception date, the SRIDs and its provenance record — so the stage and the
condition are three columns on it (migration 0068):

| Column | Meaning |
|---|---|
| `intake_stage` | `AXIS_ONLY` · `PARCELS_INCORPORATION` · `AXIS_AND_PARCELS` |
| `delivery_condition` | `PRELIMINARY_DRAFT` · `FINAL` — the deliverer's own statement about what this is |
| `measured_against_version_id` | for a parcels version: the **axis version** its sides and chainages were derived against |

All three are nullable, and that is deliberate rather than lazy: a `DEFAULT` would have re-labelled
every version the demonstration seeder has already written as though it had declared a stage it
never declared. An older version says *nothing* about its stage, which is the truth about it.

`measured_against_version_id` is a **composite self-FK** on `(tenant_id, measured_against_version_id)`,
so the link cannot cross a tenant and the axis a delivery was measured against cannot be deleted
while the delivery still points at it. An abscissa whose reference has vanished is a number nobody
can explain.

### 2. The axis-only stage writes no parcel, and the derivation happens when the polygons arrive

`AXIS_ONLY` writes one `spatial_dataset_version` of kind `alignment`, one `app.alignment` row, its
provenance, and activates it. Zero `app.parcel`, zero `app.parcel_geometry`, zero sides, zero
chainages. The read model reports `PARCELS_PENDING` and the surface says *predios pendientes de
carga*.

`PARCELS_INCORPORATION` **names** the axis version it is measured against — by its version label,
in the delivery descriptor — and the side and chainage derivation runs then, against that axis and
not against "whatever happens to be active". Resolving it to the active version implicitly would
mean a second axis delivery silently changed what an existing abscissa meant.

An incorporation is refused when the named axis is absent, is not of kind `alignment`, is **not
active**, or carries no geometry. Measuring new parcels against a superseded axis while the project
draws a different one is a mismatch the product should not resolve on its own.

### 3. The protection against substitution is unchanged

`IDENTITY_CONFIRMATION_REQUIRED` exists because parcel codes are a *correspondence*, and a second
package that reuses them may be describing different ground. The operator's
`identityConfirmedForNewPackage` flag is deliberately **not sufficient**, and that stands.

Staging changes exactly one thing about it: the axis version an incorporation **explicitly names**
is no longer treated as "another package", because naming it is the point of the stage. Everything
else is as it was — a second *polygon* package handed to a destination that already holds one is
still refused with the flag set, and a whole second package against a project that already holds
one is still refused. Both are asserted.

### 4. Three coordinate systems, kept apart, and nothing is reprojected

This is the decision most likely to be undone by someone meaning well, so it is written out.

| Role | Where it lives | What it does |
|---|---|---|
| The CRS the **source** declares | `source_srid` | **Provenance only.** Nothing transforms by it |
| The CRS of the **figures actually received** | fixed: EPSG:4326, longitude first | What the geometry is read as |
| The **projected analysis** CRS | `analysis_srid` | Where metres are measured (length, side, chainage) |

The temptation is to read `source_srid` and reproject. It must not happen: the established
convention — visible in the existing contract test, which declares `sourceSrid: 32717` while
supplying degrees — is that a delivery arrives **already normalised to 4326** and `source_srid`
records what it came from. Transforming by it would turn correct degrees into nonsense metres on
every delivery that follows the convention, and the corruption would be silent because the result
is still a valid number.

If UTM input is ever accepted, it must arrive under a **separate, unambiguous declaration** of what
the figures in the file are — never inferred from `source_srid` — with a test proving both paths
produce the same geometry. No CRS is ever guessed.

### 5. Preview validation, before anything exists to check it against

`packages/domain/src/gis/delivery-preview.ts` is pure and checks what can be checked without a
database:

- **The figures are degrees.** A longitude outside ±180 or a latitude outside ±90 is a file in
  metres, and it is named as such with the offending features listed. The message says to convert
  the file before delivering it and that *nothing here reprojects it* — so the refusal cannot be
  read as a request for the feature §4 refuses.
- **The extent is plausible.** Over five degrees across is a merged national layer or a stray
  vertex at the origin; a zero-span extent is a degenerate delivery.
- **The location is where the declared analysis CRS applies.** The UTM band is derived
  arithmetically from the EPSG code (with a tolerance, because projects legitimately sit slightly
  over a zone edge). An analysis code whose area of use cannot be derived — EPSG:3857, say — makes
  the location **unverifiable**, which is reported as a *fact* and never as a problem. There is no
  CRS registry and no guess.

And three things about the axis, measured at **plan** time, before any parcel exists:

- **Continuity.** `ST_LineMerge` over the delivered axis: more than one piece means the route does
  not connect. This used to be discovered inside the per-parcel loop of the write — which an
  axis-only delivery never reaches, so an axis in pieces would have been activated and only failed
  weeks later when the polygons arrived.
- **Direction and the origin of the chainage.** The plan reports which end the product will call
  `0+000`, with its coordinates and the grid bearing. A delivery may *declare* that origin, and a
  declaration nearer the other end refuses the delivery: the axis was drawn backwards, and every
  abscissa in the study would have counted from the wrong end.
- The length, the vertex count and the number of pieces, so a cartographer can recognise their own
  file before it becomes abscissas.

The alignment is measured **only once the figures are known to be degrees**: `ST_Transform` of a
UTM easting read as a longitude is not a wrong answer, it is a PROJ error, and the refusal should
come from the range check with its explanation rather than from inside the database.

### 6. `problems: []` does not mean a map was imported

The plan answers five separate questions and the surface and the tests report them separately:
`problems` (what is wrong with the file), `refusal` (a condition that stops it whatever the file
says), `applicable` (whether it can be executed at all), then what **execution** wrote, and then
what **activation** did. A clean plan is not an import, an applicable plan is not an import, and a
successful apply with `noop: true` wrote nothing. One green tick standing for all five is how a
product comes to report a delivery it never stored.

### 7. The surface, and who may import

`/t/:tenant/p/:project/gis/intake` — *Carga de cartografía* — behind the one route policy
(ADR-016): `gis.parcels` effective or 404, then `gis.maps` + `gis.parcels` + `parcels.read` in the
read model. It shows the stage, the axis with the end that will be `0+000`, and the full delivery
history, in which **nothing is deleted**: a superseded version is still listed and still readable.

**`geometry.import` is held by `PROJECT_DATA_MANAGER` and `GIS_SPECIALIST`.** A `COORDINATOR` holds
`parcels.write` and **not** `geometry.import`, so they read this page and the form is not rendered
for them — and both server actions call the use-case, which checks the capability and the
permission again, because hiding a form is not authorization. A `FIELD_TECHNICIAN` does not reach
the route at all.

The browser sends the delivery in the action's payload, which is bounded: a file over 900 kB is
refused *here*, naming the operator script, rather than failing inside a framework body limit
(TD-152).

## Consequences

- A cartographer can hand over the axis the day it is finished, and the map shows a corridor rather
  than claiming the project has no geometry.
- An axis in pieces, a file in metres, a layer covering a country and an axis drawn backwards are
  all refused **before** anything is written, with the offending features named.
- A parcel's abscissa is explainable: the row says which axis version it was measured against, and
  that version cannot be deleted while it says so.
- `FINAL` and `PRELIMINARY_DRAFT` are now queryable and renderable, so a report drawn from a draft
  delivery can say so. Nothing yet *does* say so (TD-153).
- The note contract is `corridor-intake@3`. Notes written at `@2` are still **read**, as stage
  `AXIS_AND_PARCELS`, so an existing project's genuine repeat delivery is still a no-op rather than
  an `IMPORT_CONTENT_MISMATCH`.
- A delivery whose axis and polygons do arrive together is unaffected: `AXIS_AND_PARCELS` is the
  default stage and the existing contract test passes unchanged, except for one line that had to
  stop manufacturing a corrupt state the new foreign key makes unrepresentable.

### Tenancy and security

No new table, so no new RLS policy and no registry entry — the three columns sit on
`app.spatial_dataset_version`, which has `FORCE ROW LEVEL SECURITY`, its tenant and project
columns and its composite FK to `app.project` already. The new self-FK is composite on
`(tenant_id, …)`, so the link cannot cross a tenant.

No new capability, no new permission, no change to any role. The two new entry points — one route
and two server actions — are listed in the slice report with their checks. The operator script's
three refusals (an `APP_ENV` of `production`, a database whose name mismatches `expectedDatabase`
or matches `/prod/i`, and a runtime role with `rolbypassrls`) are untouched.

All test cartography is synthetic: a three-vertex line and four small squares, with coordinates
invented in the zone the real delivery declares. No client cartography is in the repository, in CI
or in a commit.
