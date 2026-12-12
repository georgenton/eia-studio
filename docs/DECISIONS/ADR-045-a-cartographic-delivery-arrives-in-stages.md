# ADR-045 — A cartographic delivery arrives in stages, and what overlaps is reported

- Status: Accepted
- Date: 11 December 2026 (§6 added the same day, with the first real package in hand)
- Related: ADR-003 (core + profile extension), ADR-005 (provenance facets), ADR-013 (Drizzle +
  reviewed SQL), ADR-016 (route access policy), ADR-017 (`analysis_srid` per dataset version),
  ADR-025 / ADR-029 (a stored value is never rendered; a label for it is), ADR-030
  (`PROJECT_DATA_MANAGER` prepares a project), `docs/GIS_IMPORT_CONTRACT.md`,
  `docs/ESPECIFICACION_ENTREGA_CARTOGRAFIA.md`.
- Amends `docs/GIS_IMPORT_CONTRACT.md` (§2 the unit of import, and a new §8 on preview
  validation). Adds no capability and no permission. Migration **0069**.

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

### 6. Two polygons claiming the same ground are reported, never repaired

The first real package — 170 provisional polygons for a road in El Carmen, Manabí — contains 59
intersecting pairs. Six of them are between 1,91 m² and 122,85 m². The other 53 are each under
0,006 m².

Three things this product does **not** do with them, each of which was available and each of which
would have been worse than saying nothing:

- **It does not clip, snap, buffer or take the difference.** A boundary this product moved silently
  is a boundary nobody surveyed, and the cartographer asked to review it afterwards would be
  reviewing our arithmetic rather than their own survey.
- **It does not refuse the package.** Refusing would leave the study with no cartography at all
  over a corridor where 164 of 170 parcels are uncontested. So an overlap is **not** a `problem`:
  `applicable` stays true, the import runs, and the overlap travels with it as a finding addressed
  to a person.
- **It does not infer identity from overlap.** Two polygons covering the same ground are not
  evidence that they are the same parcel, and §3's refusal is unchanged by anything measured here.

The measurement is `ST_Area(ST_Intersection(...))` in the dataset's own `analysis_srid`, because an
area is metres (ADR-017). Two parcels that *share* a boundary intersect in a line, whose area is
zero, so **adjacency never appears** — only ground two polygons both cover.

**One threshold, and both sides of it are reported.** `BOUNDARY_OVERLAP_REVIEW_THRESHOLD_M2` is
0,05 m²: above it, two drawings disagree about where a boundary runs; below it, one boundary was
digitised twice and the two runs of the pen rounded differently at the seventh decimal. The pairs
above are **named**, with their areas, largest first. The pairs below are **counted**, with the
threshold that produced the count, so a reader sees that 53 pairs were measured and judged to be
noise rather than silently dropped. It is a constant and not project configuration: a tenant able
to raise it to 200 m² could make a real overlap disappear from a screen, which is the one outcome
this section exists to prevent.

**The screen discourages, it does not block.** A parcel whose boundary is under review can be
visited, surveyed and photographed — the household is there and the work is real — and the surface
says the polygon may move and that a definitive affectation is best not rested on it yet. Blocking
the assignment would stop a survey over a review nobody has scheduled.

**It is recomputed on read, never stored as a flag.** `loadCorridorStage` measures the overlaps of
the geometry that is active *now*, through the same domain classifier the plan uses. A stored flag
outlives the boundary it described: a replacement delivery that resolved an overlap would leave the
parcel marked, and one that introduced an overlap would leave it clean. This answer cannot disagree
with the polygons, because it is the polygons.

**And it is not a quality finding.** `quality_finding` carries a `requirement_key` naming a
deterministic rule in the Quality Gate's own versioned catalogue (ADR-020); writing one here would
attribute a finding to a rule that never ran, which is exactly the attribution ADR-035 §1 refused
for an AI candidate. This is a property of one delivered layer, reported where that layer is loaded.

### 7. `problems: []` does not mean a map was imported

The plan answers five separate questions and the surface and the tests report them separately:
`problems` (what is wrong with the file), `refusal` (a condition that stops it whatever the file
says), `applicable` (whether it can be executed at all), then what **execution** wrote, and then
what **activation** did. A clean plan is not an import, an applicable plan is not an import, and a
successful apply with `noop: true` wrote nothing. One green tick standing for all five is how a
product comes to report a delivery it never stored.

### 8. The surface, and who may import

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
(TD-160).

### 9. The authorized route runs in production; the operator's script still refuses to

The operator's console importer (`packages/application/scripts/gis-corridor-intake.ts`) refuses
production in three independent ways: an `APP_ENV` of `production`, a database whose name is not
the one the descriptor names or that matches `/prod/i`, and a runtime role with `rolbypassrls`.
Those refusals are right and they stay. It reads a GeoJSON file off somebody's laptop, takes its
destination from a descriptor rather than from a URL a membership was checked against, and is
nobody's audited path; the last rehearsal it guarded reached the owner's own development database.

It would be a mistake to copy them onto the product's path. Eight production studies have
cartography to load, and an environment check on *Carga de cartografía* would leave the console
script — the one we have just said is not for production — as the only way to load it. That is how
a guard turns into the reason somebody works around a guard.

So the authorized route carries **no environment check at all**: not in the page, not in the two
server actions, not in `planCorridorIntake` or `applyCorridorIntake`, and not in the domain. What
stands between a production delivery and the database is `gis.parcels`, `geometry.import`, a
`RequestContext` built from a session and a URL-derived membership, row-level security underneath,
and a plan fingerprint recomputed inside the writing transaction. Those controls answer *who* and
*what*, which is what should decide this. *Which deployment* is not a security property of a
delivery, and treating it as one would have been a guard in the wrong place.

Both halves are asserted together, because each is only safe while the other holds
(`packages/application/test/cartography-intake-authorized.integration.test.ts` §7): the authorized
route previews, applies and reads back on the map with `APP_ENV=production`, a `FIELD_TECHNICIAN` is
still refused there, an identical package still writes nothing the second time — and the console
script, **run as a process rather than read**, exits 1 with *not in production*, while the same
invocation at `staging` gets past that guard and stops on its descriptor.

## Consequences

- A cartographer can hand over the axis the day it is finished, and the map shows a corridor rather
  than claiming the project has no geometry.
- An axis in pieces, a file in metres, a layer covering a country and an axis drawn backwards are
  all refused **before** anything is written, with the offending features named.
- A parcel's abscissa is explainable: the row says which axis version it was measured against, and
  that version cannot be deleted while it says so. The surface also states, wherever there is an
  axis, that **the abscissa is calculated** and whether anybody has confirmed an official origin —
  because `2+840` reads identically whether it came from a surveyed station or from the first
  vertex of a delivered line.
- A delivery's overlapping boundaries are named, with their areas, before it is applied and again
  whenever the map is read. Nothing is clipped and no parcel is dropped (§6). What the review is
  *for* — a workflow, a decision, a resolution — does not exist: it is a sentence addressed to a
  cartographer and that is all it claims to be (TD-162).
- `FINAL` and `PRELIMINARY_DRAFT` are now queryable and renderable, so a report drawn from a draft
  delivery can say so. **The map says so since the revision below**; a report and the client portal
  still do not (TD-161).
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
or matches `/prod/i`, and a runtime role with `rolbypassrls`) are untouched, and the authorized
route deliberately has none of them (§9).

All test cartography is synthetic: a three-vertex line and a handful of small squares, with
coordinates invented in the zone the real delivery declares, and overlaps constructed in this
repository to straddle §6's threshold in the proportions the real package showed. **No client
cartography is in the repository, in CI, in `fixtures/` or in a commit**, and no test reads the
private package.

## Revision · 12 December 2026 · the legend carries the condition

A delivery that calls itself a preliminary draft was captioned, on the map of every parcel, as
**«Catastro oficial · capa catastral oficial importada»**. Seen on staging with the Bramadora – La
Alegría package: 170 polygons imported as `PRELIMINARY_DRAFT`, activated, and labelled with a
registry's authority that nobody had claimed. The delivery panel two clicks away said *entrega
preliminar*; the map is where the polygons are, so the map is the more believed of the two.

`deriveLayerLegend` therefore takes a third argument — the version's `delivery_condition` — and two
legends join the vocabulary of invariant 13:

| legend | es-EC | what it refuses to claim |
|---|---|---|
| `PROVISIONAL_STUDY_PARCELS` | *Predios provisionales del estudio · entrega preliminar · no es catastro oficial* | that a registry issued these boundaries |
| `PROVISIONAL_ALIGNMENT` | *Eje provisional entregado · eje de una entrega preliminar · no es el eje oficial* | that this axis came from the official GIS package |

Three orderings are deliberate, and each is a claim about *who said what*:

1. **A reconstructed axis stays `RECONSTRUCTED_ALIGNMENT`.** *We drew it* is a different statement,
   already honest, and it does not become provisional because the package it travelled in was.
2. **A simulated layer stays `SYNTHETIC_PARCELS`, and a field capture stays `FIELD_CAPTURED`.**
   *Provisional* would read as though somebody had surveyed the ground.
3. **Provisional outranks anonymised.** Both are true of a consultancy's own stripped working
   survey delivered as a draft, and each legend carries one warning; *provisional* carries both —
   preliminary delivery **and** not an official cadastre — so it is the one that loses nothing by
   winning.

A `delivery_condition` of `null` — an older import, or the generator — infers nothing and keeps the
legend it had. No existing row changes meaning, which the unit tests assert directly.

This is the narrow half of TD-161: the map legend is **mandatory on every map, including
thumbnails** (invariant 13), so there was no surface on which to postpone the decision. What a
report or a client publication does with a preliminary delivery is still undecided, and still
TD-161.
