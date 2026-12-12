# Development wave log

> One append-only entry per merged slice of the sustained MVP development wave authorised on
> 3 September 2026. It records what landed, what it cost, and what is still owed — including the
> things that are blocked on someone other than the code.
>
> Companion documents, not replacements: each slice keeps its own report (`docs/SLICE_N_REPORT.md`),
> its decisions live in ADRs, and its debt lives in `docs/TECH_DEBT.md`. This file is the timeline.

## Standing constraints for the wave

| | |
|---|---|
| Deployments | Preview only. Production has never been deployed; the `production` branch is untouched. |
| Persistent staging | Non-destructive verification only (`pnpm test:staging`). No resets, no truncation, no destructive integration run against it. |
| External AI | `LIVE_AI = BLOCKED_EXTERNAL_CONFIG` — no `AI_GATEWAY_API_KEY` in any environment (TD-049). Deterministic behaviour is built and tested regardless; no fake ever substitutes for a live provider in a persistent environment. |
| Data | Synthetic, PII-free demo data only. The compliance gate of SECURITY.md §10a is unopened. |

## Entries

### Slice 4 — Social Intelligence / human-in-the-loop

| | |
|---|---|
| Branch / PR | `feat/slice-4-social-intelligence` · [#7](https://github.com/georgenton/eia-studio/pull/7) |
| Merge SHA | `7072e88` |
| Migrations | `0016_social_intelligence_tables.sql`, `0017_social_rls_and_invariants.sql` — forward only, already applied to staging before this wave began |
| Tests | unit **215**, integration **243**, Playwright **98**, staging (non-destructive) **57** |
| Staging | healthy; field baseline unchanged; snapshot identical before and after the verification suite |
| External configuration | `LIVE_AI = BLOCKED_EXTERNAL_CONFIG` (TD-049) |

**Scope delivered.** Deterministic closed-question tabulation with denominators declared in words;
a versioned, immutable coding taxonomy; classification runs and AI proposals; specialist review as
the validated result; the Social Intelligence surface. Plus, in this wave:

- **IG4-001 closed.** `SOCIAL_CLASSIFIER` no longer defaults to `fake`. One domain rule
  (`resolveClassifierAvailability`) decides for the web app, the worker and the operator scripts:
  the fake runs only in `local` and `test`, unset means unavailable rather than defaulted, a
  gateway without its credential is `BLOCKED_EXTERNAL_CONFIG`, and an environment name nobody
  anticipated counts as persistent. No run is written when nothing can process it; a worker with no
  usable classifier never constructs its consumer, so it never claims. Deterministic analytics are
  untouched, and no process refuses to boot over it.
- **UX-001 closed.** The topbar identity is a native `<details>` account menu with the signed-in
  address, the active role and `Cerrar sesión`. No role switcher: a role is a server-side
  membership, so changing it means signing in as someone else. Covered by `e2e/session.spec.ts`.
- **Internal manual started** at `docs/manual/`, pages 01–06 and 10 current, 07–09 marked not built.

**Meaningful decisions.** Availability is a *domain* concept rather than an environment-schema
refinement, because a missing credential must be a reported state and not a boot failure — a
staging deployment has to keep serving deterministic analytics. The environment schema was reduced
to shape validation accordingly. Environment classification fails closed: `local` and `test` are
named positively and everything else, including a typo, is persistent.

**Deviations.** None from the approved scope. The report's test totals were corrected before this
entry (Playwright 96 → 98 with the new session spec; unit 201 → 215; integration 240 → 243).

**Debt recorded.** TD-049 (no AI Gateway credential in any environment; owner decision). TD-041,
TD-042, TD-043, TD-044, TD-045, TD-046, TD-047, TD-048 remain open from the slice itself.

### Slice 5 — Quality Gate

| | |
|---|---|
| Branch / PR | `feat/slice-5-quality-gate` · [#9](https://github.com/georgenton/eia-studio/pull/9) |
| Merge SHA | `7a4012a` |
| Migrations | `0018_quality_gate_tables.sql` (5 tables), `0019_quality_rls_and_invariants.sql` (grants, RLS, CHECKs, append-only and two-source triggers) — forward only, additive, no backfill |
| Tests | unit **243**, integration **285**, Playwright **118**, staging (non-destructive) **70** |
| Staging | migrations 18 → 20 applied forward; 8 corpus assertions and 1 provenance record added; **every pre-existing id identical**; field baseline unchanged; verification suite 70 passed |
| External configuration | unchanged — this slice calls no model at all |

**Scope delivered.** Five deterministic rules over the concluded study's corpus; findings with two
sources of equal weight; a reviewer's decision with a mandatory justification, append-only; the
Quality Gate surface and the finding detail; an operator command (`pnpm quality:run`); manual page
07 and the walkthrough's reviewer leg.

**Meaningful decisions.** ADR-020: the rule catalogue is versioned code rather than a
`RequirementVersion` table with a `definition jsonb`, which amends ADR-008 §1. Two rules were
implemented differently from the brief's literal description, both for reasons of truthfulness:
QG-001 compares two documents rather than a document against the synthetic parcel layer, and QG-004
compares two documents rather than a legal conclusion against survey records — the latter would have
required special-category personal data the demo questionnaire is built not to collect.

**A defect found in our own posture.** The append-only grant on `specialist_review` was silently
absent: migration 0002's `ALTER DEFAULT PRIVILEGES` grants full DML on every new `app` table, so a
narrower `GRANT` beside it changes nothing. The isolation test caught it by asserting an error and
getting a successful no-op. Fixed with an explicit `REVOKE`, and staging now asserts the privilege
bits directly.

**Deviations.** Recorded in `docs/SLICE_5_REPORT.md` §9. Nothing outside the approved scope.

**Debt recorded.** TD-050 … TD-054.

### Slice 6 — Document intelligence and the scoped assistant

| | |
|---|---|
| Branch / PR | `feat/slice-6-document-intelligence` · [#10](https://github.com/georgenton/eia-studio/pull/10) |
| Merge SHA | `4daf9eb` |
| Migrations | `0020_document_intelligence_tables.sql` (3 tables, 2 enums, 2 columns on `document_assertion`), `0021_document_rls_and_retrieval.sql` (grants + REVOKE, RLS, immutability triggers, generated `tsvector` + GIN index, replaced CHECK) — forward only, additive |
| Tests | unit **265**, integration **320**, Playwright **130**, staging **81** |
| Staging | migrations 20 → 22 applied forward; 6 documents / 9 passages / 6 provenance records added; every pre-existing id identical; **the four Quality Gate findings and their decisions untouched**; verification suite 81 passed |
| External configuration | unchanged — retrieval needs no credential; the narrative generator reports `NOT_CONFIGURED` and the assistant still answers |

**Scope delivered.** Immutable document versions and deterministic chunking; full-text retrieval
behind a port; an assistant that cites document, version, page and passage; the Documents surface
and a version's passages; the Quality Gate's evidence linked to the passage it was transcribed from;
manual page 08 and the walkthrough's document leg.

**Meaningful decisions.** ADR-021: one retrieval stack, PostgreSQL full-text, with **no pgvector and
no fake embedder** — the only resolution consistent with the brief's three constraints, and the same
principle as IG4-001 applied to a column instead of a table. The assistant separates finding
evidence from writing prose, so the useful half works with no provider at all. The shared
availability rule moved to `domain/ai/` and gained a general form rather than being copied.

**Deviations.** Recorded in `docs/SLICE_6_REPORT.md` §9. One Slice 5 test was updated rather than
loosened: migration 0021 replaces the CHECK it asserted, and it now asserts the successor.

**Debt recorded.** TD-056 … TD-059.


### Slice 7 — Assisted report generation

| | |
|---|---|
| Branch / PR | `feat/slice-7-report-generation` · [#11](https://github.com/georgenton/eia-studio/pull/11) |
| Merge SHA | `b8e9fc0` |
| Migrations | `0022_report_generation_tables.sql` (4 tables, 1 enum), `0023_report_rls_and_immutability.sql` (grants + REVOKE, RLS, immutability triggers, uniqueness) — forward only, additive |
| Tests | unit **283**, integration **350**, Playwright **141**, staging **90** |
| Staging | migrations 22 → 24 applied forward; the baseline diff before and after shows **only the migration count**, no row added, changed or removed; verification suite **90 passed** (+9) and the baseline is byte-identical after it; no chapter exists there — a version is produced through the surface, never seeded |
| External configuration | unchanged — `LIVE_AI = BLOCKED_EXTERNAL_CONFIG` (TD-049); the narrative generator reports `NOT_CONFIGURED` and every version is generated complete without prose |

**Scope delivered.** The social chapter as a versioned artefact: a validated JSON snapshot of five
sections in which every fact carries a typed source; deterministic generation with optional prose;
immutable versions; the Reports surface with a version's detail; a .docx that says BORRADOR on its
face and prints the source under every figure; manual page 09.

**Meaningful decisions.** ADR-022: the snapshot is the deliverable and prose is a rendering of it,
which is what makes a version generated with no provider a *complete* draft rather than a degraded
one. Prose is generated from the snapshot rather than the database, and a paragraph stating a figure
its section did not compute fails the generation instead of being trimmed. The append-only shape now
used for the third time (`human_review`, `specialist_review`, `report_version`) was written with the
REVOKE first, because migration 0002's `ALTER DEFAULT PRIVILEGES` makes a GRANT-only append-only
table silently mutable — the defect Slice 5 found.

**Deviations.** Recorded in `docs/SLICE_7_REPORT.md` §8. Three e2e assertions and one integration
assertion were updated rather than loosened: they asserted that Reports was ANNOUNCED and therefore
404, which Slice 7 makes false, so they now assert the successor facts. The demo seeder's provenance
cleanup gained `report_version`.

**Debt recorded.** TD-060 (no approval workflow), TD-061 (grounding is arithmetic, not semantic),
TD-062 (one chapter shape), TD-063 (the .docx is rendered per download, not stored).

### MVP integration and demo hardening

| | |
|---|---|
| Branch / PR | `feat/mvp-integration-demo-hardening` · [#12](https://github.com/georgenton/eia-studio/pull/12) |
| Merge SHA | `2bc58b5` |
| Migrations | **none** |
| Tests | unit **283**, integration **353** (+3), Playwright **150** (+9), staging **90** |
| Staging | untouched by this branch — no migration, no seed, no write. Re-verified after the merge all the same: **90 passed**, and the baseline captured before and after the run is byte-identical |
| External configuration | unchanged — `LIVE_AI = BLOCKED_EXTERNAL_CONFIG` (TD-049) |

**Scope delivered.** The walkthrough as a test (`e2e/mvp-journey.spec.ts`), which asserts the seams
between surfaces rather than the surfaces themselves; a measured performance baseline
(`docs/PERFORMANCE_BASELINE.md`) with the instrumentation that produced it; one real UX defect
fixed; and the consolidated hand-off (`docs/MVP_REVIEW_HANDOFF.md`) that ends the wave.

**Meaningful decisions.** The performance work **measured and stopped**. It found that every project
page makes 37–95 database round trips, that 17 of them establish who is asking and 12 of those are
transaction framing, and that the functions and the database are on opposite coasts. None of it was
acted on: consolidating the context transactions changes the RLS envelope of the authorization path
(TD-064), and the region question is an owner decision the brief reserves. Fixing the count is worth
more than fixing the distance, and the document says so rather than proposing a migration.

**Deviations.** The Preview could not be measured end to end: its deployment protection answers 302
before a request reaches the application, and signing in needs the owner's credential. The
procedure to turn the projection into a measurement is written down instead of guessed at.

**Debt recorded.** TD-064 (context round trips), TD-065 (Social's 78 queries), TD-066 (no
request-scoped authorization cache), TD-067 (no connection or statement timeout), TD-068 (the
technician e2e specs consume a pending assignment per run).

**Wave closed.** Seven slices merged, Implementation Gates 0–4 and Staging Gate 0.5 closed, no
production deployment, the `production` branch untouched, and the staging database verified
unchanged after every run against it.

## Real data and productization wave (authorised 4 September 2026)

The wave that follows the MVP one. Its governing rule is **realistic experience, honest
provenance**: the project is real — *Actualización de Estudios Socioambientales con lineamientos
BID para el proyecto de asfaltado de la vía Puente del Amor – Los Hachos, cantón Yantzaza,
provincia de Zamora Chinchipe*, PROVIAL 2 EC-L1289 — and reconstructed operational data must never
be silently converted into historical fact.

Standing constraints, where they differ from the wave above:

| | |
|---|---|
| Data | Real **non-sensitive** project data may now enter the repository and staging, sanitised: no names, identity numbers, deeds, phone numbers, photographs of people, or household coordinates. Synthetic operational data keeps its `DEMO_SIMULATION` regime and is never relabelled. |
| The consultancy's delivery | The archive, the geodatabase and the workbook are **never** committed, never uploaded, and never sent to a model or an API. They are read read-only in a workspace outside the repository (`docs/REAL_DATA_INTAKE.md`). |
| Everything else | Unchanged: preview deployments only, non-destructive staging verification, `LIVE_AI = BLOCKED_EXTERNAL_CONFIG`, the compliance gate of SECURITY.md §10a unopened. |

### Wave A — discovery, and the safe data contracts

No branch of its own: it produced the reports in the intake workspace and the summary that was
merged with Wave B (`docs/REAL_DATA_INTAKE.md`). What it established, and what everything after it
rests on: the cartographic package is 23 layers of a real corridor with **18 personal attributes**
on the parcels layer and 19 on the affectations layer, all of which had to be dropped before a
single file entered Git; the PGAS arrived as a **Word document**, not the workbook the brief
expected; and the parcel counts in the delivery disagree with each other (141 in the geodatabase,
148 in one list, 74 in an export) — which is a finding, not a defect to repair.

### Wave B — the study's real cartography

| | |
|---|---|
| Branch / PR | `feat/real-gis-zamora` · [#14](https://github.com/georgenton/eia-studio/pull/14) |
| Merge SHA | `0257779` |
| Migrations | `0024_real_geometry_and_influence_areas.sql`, `0025_influence_area_rls.sql`, `0026_project_official_title.sql` — forward only, additive except two widenings (single-part → multi-part geometry) and one replaced CHECK |
| Tests | unit **286**, integration **364**, Playwright **150** |
| Staging | migrations applied to 0026; the baseline diff before and after the import shows **4 new provenance records and no changed id** |

**Scope delivered.** The real alignment (7 361,3 m measured by PostGIS, against the ~7,4 km the
study publishes), 141 parcels with the codes the field sheet uses, 70 affected areas, four influence
areas, and the chainage table — imported from the consultancy's geodatabase with every personal
attribute removed before the file entered the repository.

**Meaningful decisions.** ADR-023: *the real package decides the shape*. Three contradictions were
resolved in the data's favour rather than the model's — geometry became multi-part because a plot
split by the road is two polygons; chainage became a range because the delivery gives one; and the
influence areas became a layer of their own. Three defects in the delivery were **kept**: `042a`
beside `042A`, the reversed chainage ranges (`080A` runs 2 583 → 2 557), and the affected area whose
parcel code does not exist. The database stores what the source says; saying two sources disagree is
the Quality Gate's job.

**Debt recorded.** TD-069 (the declared area is not stored, so its disagreement with the measured
one cannot be reported), TD-070 (the influence areas are stored but not drawn), TD-071 (the demo
campaign clusters at abscissa 0 now that the chainages are real).

### Wave C — the management plan (PGAS)

| | |
|---|---|
| Branch / PR | `feat/pgas-foundation` · [#15](https://github.com/georgenton/eia-studio/pull/15) |
| Merge SHA | `1665548` |
| Migrations | `0027_pgas_tables.sql` (3 tables), `0028_pgas_rls_and_invariants.sql` (invariants, grants, RLS, the one-active-run index) — forward only, additive |
| Tests | unit **300** (+14), integration **378** (+14), Playwright **155** (+5) |
| Staging | **not applied in this session.** The read-only baseline was captured (27 migrations, 141 parcels, 23 provenance records); applying 0027–0028 and re-seeding was refused by the sandbox, so it is owed. Nothing was written to the persistent environment. |
| External configuration | unchanged — `LIVE_AI = BLOCKED_EXTERNAL_CONFIG` (TD-049); no model is involved in reading a document's tables |

**Scope delivered.** The study's Cap 11 as a model and a surface: three tables, an importer that is
idempotent by the file's SHA-256, and `/t/:tenant/p/:project/pgas` showing nine plans, twenty-two
programme groupings and eighty-six measures in the document's own words. `compliance.pma` becomes
AVAILABLE, giving the pilot profile a twelfth enabled capability, and the rail has no ANNOUNCED
placeholder left. Full model in `docs/PGAS_MODEL.md`.

**Meaningful decisions.** ADR-024: *the PGAS is a document with a shape, not a compliance workflow*.
A programme is a banner row, so it is two columns on the measure rather than a table that would
force the two plans without one to carry a synthetic programme. Nothing in the schema can record
execution — no compliance state, no evidence, no obligation — because the road has not been built,
and an integration test asserts that over `information_schema` so the absence survives a future
migration. Four completeness checks and two inconsistency checks were **drafted as Quality Gate
rules and withdrawn**: a finding compares two sources, *a measure has no indicator* has one side,
and routing typography through the Gate would have produced sixteen findings about spelling beside
four about the study. They live on the surface instead, beside the plan they belong to.

**Deviations.** The demo seeder's provenance cleanup gained `pgas_import_run` — the fourth time that
list has been extended by a slice, and the reason it is written as an explicit enumeration. Three
documentation rows in `docs/FEATURES.md` §2 were corrected while the table was open: `core.documents`,
`quality.rag_assistant` and `reports.social_generator` were still recorded as ANNOUNCED, which
Slices 6 and 7 made false.

**Debt recorded.** TD-072 (the plan's *lugar de aplicación* is not cross-checked against the
cartography — the one genuinely cross-document rule this material supports, deferred because against
the delivered data it would be silent).

### Wave D — the product's language

| | |
|---|---|
| Branch / PR | `feat/spanish-environmental-ux` · [#16](https://github.com/georgenton/eia-studio/pull/16) |
| Merge SHA | `7a51be9` |
| Migrations | **none** |
| Tests | unit **300**, integration **378**, Playwright **167** (+12) |
| Staging | untouched by this branch — no migration, no seed, no write |
| External configuration | unchanged |

**Scope delivered.** Every word on screen is Spanish. The rail (*Centro de control*, *Cartografía y
predios*, *Trabajo de campo*, *Análisis social*, *Control de calidad*, *Documentos*, *Plan de
Manejo*, *Informes*), the provenance drawer (*ORIGEN DEL DATO*, *Validación humana*), the four
SOURCE TYPE badges (*Dato histórico*, *Dato calculado*, *Agregado sin datos personales*,
*Simulación operativa*), the map legend, the demo fixture's own copy, and the panel badge that used
to be a solid **DEMO** stamp. `docs/PRODUCT_LANGUAGE_ES.md` is the vocabulary; `e2e/vocabulary.spec.ts`
is what keeps it.

**Meaningful decisions.** ADR-025 states the rule as a boundary rather than a translation pass — *a
stored value is never rendered; a label for it is* — because the leak was systematic: a component
that renders a domain value directly produces one without anyone deciding to. The four badge
categories and their derivation are untouched, so invariant 13 still holds and only the words
changed. The drawer's eyebrow now explains the datum (*Cifra verificable del expediente, sin datos
identificables*) rather than the mechanism (*ETIQUETA DERIVADA DE LAS FACETAS*), because a reader
opens it to decide whether they may quote a figure. And the **DEMO** stamp was removed *because* of
invariant 4 rather than despite it: a badge on every panel is skimmed, and one that is skimmed has
stopped marking anything.

**Deviations.** This is a deliberate divergence from the approved bundle, whose rail and badges are
English. It changes nothing the bundle governs — composition, hierarchy, treatment, interaction
intent (ARCHITECTURE §11a) — and is recorded as entry 15 of `docs/DESIGN_BUNDLE_KNOWN_ISSUES.md`.
Thirteen e2e assertions were updated to the successor facts rather than loosened. The demo
fixture's `surfaceLabel`s and one activity event were part of the leak and were corrected with the
rest: a fixture writes the words a reviewer reads.

**Debt recorded.** None new. TD-068 (the technician specs consume a pending assignment per run) was
hit twice during this wave and worked around with `pnpm db:reset:local`; it is still owed.

### Wave E — one transaction to know who is asking

| | |
|---|---|
| Branch / PR | `feat/request-context-performance` · [#17](https://github.com/georgenton/eia-studio/pull/17) |
| Merge SHA | `f957e5c` |
| Migrations | **none** |
| Tests | unit **300**, integration **386** (+8), Playwright **167** |
| Staging | untouched by this branch — no migration, no seed, no write |
| Measured | context round trips **17 → 12** on every project route, **14 → 9** on the Portfolio, **13 fewer per page** overall (`docs/PERFORMANCE_BASELINE.md` §10) |

**Scope delivered.** TD-064, closed. `resolveAccessContext` resolves the caller in one transaction:
reconcile the user row, prove the tenant with `app.tenant_id` unset, adopt it, then read the
project, its memberships, the overrides and the tenant's capability rows under it. The settings the
shell needs come back with the context instead of being re-read, and `getSessionUser` no longer
reconciles the user row a second time for a display name.

**Meaningful decisions.** The envelope was preserved rather than approximated: `adoptTenantContext`
exists so the ordering the four transactions expressed structurally is expressed by `SET LOCAL`
inside one, and the eight-test envelope suite was written *before* the merge because a performance
argument is not a licence to weaken the authorization path. One behaviour did change and is
deliberate: a denied resolution now leaves no `app.user` row behind, because the reconciliation
rolls back with everything else — a row for somebody with access to nothing is a row nobody asked
for, and identities are provisioned explicitly (`provision:identity`) rather than by browsing.

**Deviations.** The region measurement (`docs/PERFORMANCE_BASELINE.md` §7) is still owed: the
Preview answers 302 before a request reaches the application and signing in needs the owner's
credential. §8 argued the count should come down before geography is spent on it, and it has.

**Debt recorded.** None new. TD-064 closed; TD-066 narrowed to what remains true.

### Wave F — the workspace as the real project

| | |
|---|---|
| Branch / PR | `feat/zamora-realistic-workspace` · [#18](https://github.com/georgenton/eia-studio/pull/18) · follow-up [#19](https://github.com/georgenton/eia-studio/pull/19) |
| Merge SHA | `ac574d5` · `956406a` |
| Migrations | **none** |
| Tests | unit **300**, integration **386**, Playwright **168** (+1) |
| Staging | migrated to 0028 and re-seeded after the merge: the PGAS chapter is there and `compliance.pma` is entitled. The baseline diff shows **additions only** — 2 migrations, 1 provenance record, and 10 assignments the campaign gained because the earlier twelve were kept rather than moved (see the follow-up below and §20 of the handoff) |

**Scope delivered.** The Command Center names the study as its terms of reference do, with the
programme reference beside it — the project record has carried both since Wave B and nothing showed
them. The demonstration campaign's twelve assignments are spread along the corridor by chainage
instead of clustering in its first few hundred metres (TD-071). `docs/ZAMORA_WORKSPACE.md` says,
surface by surface, which numbers are the study's and which are ours;
`docs/PRODUCT_VALUE_AND_DIRECTION.md` says what the product does for a consultancy today and what it
deliberately does not; `docs/DEMO_ZAMORA.md` §1 is brought back into step with what the workspace
now holds, and the walkthrough gains the management plan and the Spanish rail.

**Meaningful decisions.** The four things the delivery gets wrong are still not repaired, and
`docs/ZAMORA_WORKSPACE.md` gives them a table of their own rather than a footnote: `042a` beside
`042A`, the reversed chainage ranges, the affected area whose parcel does not exist, and the
chapter's spelling. A workspace that quietly fixed its source would stop being able to tell anyone
what the source said. `docs/PRODUCT_VALUE_AND_DIRECTION.md` ends by naming what would make it
dishonest — a roadmap with dates — because the ordering in it is evidence for a decision the owner
makes, not a plan the code has assumed.

**Deviations.** None.

**Debt recorded.** None new. TD-071 closed.

### Closing the wave

| | |
|---|---|
| Handoff | `docs/REAL_DATA_WAVE_HANDOFF.md`, answering the brief's twenty-one questions |
| Merged | PRs [#14](https://github.com/georgenton/eia-studio/pull/14) … [#19](https://github.com/georgenton/eia-studio/pull/19); `main` at `956406a` |
| Tests | unit **300**, integration **386**, Playwright **168**, staging **88 of 90** |
| Staging | migrated to 0028, re-seeded, verified. The two staging failures are one fact: its demo campaign holds 22 assignments where the fixture declares 12, because a re-seed after the target parcels moved added the new ones beside the old. Removing them is a delete against a persistent environment and waits on the owner |
| Not done, deliberately | no production deployment, no real personal data, no Climate Intelligence, no audit/compliance implementation, no region move |

### Staging campaign canonicalization

| | |
|---|---|
| Branch / PR | `fix/staging-campaign-canonicalization` · PR pending |
| Merge SHA | pending |
| Migrations | **none** |
| Tests | unit **300**, integration **398** (+12), Playwright **168**, staging **91** (+1) |
| Staging | one authorized, non-destructive transition: the drifted campaign **closed**, a new canonical campaign seeded. **Zero deletes, zero id replacements, zero submitted-response mutations**; the baseline diff is additions only, and two consecutive verification runs afterwards leave it byte-identical |

**Scope delivered.** The owner's decision, implemented: preserve the operational history and create
a new canonical current campaign, rather than deleting the eight technically-deletable assignments
(which would have left 14/6 — no fixture's baseline either) or adopting 22/6 as the new normal.

**Meaningful decisions.** ADR-026 answers the modelling question underneath the incident: a campaign
is an **operational snapshot**, not a plan, so its target universe is a fact about something that
happened and changed semantics open a new campaign. `assertCampaignClosable` + `closeCampaign` are
the transition the product was missing; the demo fixture identifies its campaign by a declared key
rather than by its Spanish display name; and `resolveCurrentCampaign` is now the single definition
of *now*, consulted by the Command Center's field panel, by every Social Intelligence read model and
by the report snapshot. That last part was the real hazard: Social tabulation grouped by survey
version alone, so two campaigns on one published version would have shared a denominator — two
operations, months apart, presented as one sample.

**Deviations.** The staging fixture contract was **not** relaxed to `>=`. It now asserts the current
operation exactly and asserts of history only that it is closed, dated and intact; the project's
total assignment count is no longer a fixture number. One isolation assertion that hardcoded "one
campaign is visible" now compares permitted and unpermitted callers instead, which is the property
it was actually testing.

**Debt recorded.** TD-073 (nothing in the schema prevents two `ACTIVE` campaigns; the current rule
has a deterministic tie-break rather than a guarantee).

## Consultancy demo readiness wave (authorised 5 September 2026)

Focused product readiness rather than another subsystem: clarity → realism → speed → evidence →
demo flow. Standing constraints unchanged from the wave above.

### Readiness 1 — the workspace as a consulting product

| | |
|---|---|
| Branch / PR | `feat/consultancy-demo-readiness` · [#22](https://github.com/georgenton/eia-studio/pull/22) |
| Merge SHA | `dbf6bcc` |
| Migrations | **none** |
| Tests | unit **307** (+7), integration **398**, Playwright **170** (+2) |

**Scope delivered.** An audit of every surface, read as a consultant rather than as an engineer,
and its consequences: the last internal words off the screens (*tenant*, *Portfolio*, *fixture*, a
permission key, rule keys, role and status enums, a repository path, the classifier's
adapter/prompt/hash table); the rail ordered the way the work happens, with the Quality Gate renamed
*Control de consistencia*; the management plan rendered as a plan, grouped by the document's own
programme banners; the four areas of influence drawn (TD-070); field history behind a disclosure;
and the one cross-document check the plan supports (TD-072).

**Meaningful decisions.** The audit trail the removed identifiers carried was **kept, one click
away** — the model, adapter and prompt version of a run, the taxonomy's fingerprint, a rule's
catalogue key on the finding it produced — because it is evidence, not something a consultant reads
while working. The influence areas are drawn from a **generalised outline computed on read** (890 KB
of stored coordinates → 21 KB drawn) rather than by simplifying what is stored, which is the choice
TD-070 asked for. `rule.pgas_place_vs_influence_area@1` is **silent against the study as delivered**,
which is exactly why the surface lists what was checked whether or not it fired.

**Debt recorded.** None new. TD-070 and TD-072 closed.

### Readiness 2 — round trips and the connection

| | |
|---|---|
| Branch / PR | `perf/connection-and-round-trips` · [#23](https://github.com/georgenton/eia-studio/pull/23) |
| Merge SHA | `ed4affb` |
| Migrations | **none** |
| Tests | unit **307**, integration **398**, Playwright **170** |
| Measured | **four fewer round trips on every project page** (`docs/PERFORMANCE_BASELINE.md` §11) |

**Scope delivered.** `loadWorkspaceHeader`, because every page was loading a whole portfolio —
metrics, attention items, activity feed and their provenance — to draw a breadcrumb and a switcher.
And a connection pool that no longer runs on defaults: keepalive, a bounded lifetime, a shorter idle
timeout, a connect timeout and a statement timeout, chosen from the one observed `ECONNRESET` rather
than from a checklist (§11.1).

**Meaningful decisions.** **No retries.** A retry around a transaction re-runs whatever it contained
and this product's transactions write; the pool already discards an errored client, so making the
failing request fail clearly is the honest fix. Social's 85 round trips were left alone: campaign
scoping (ADR-026) added an `EXISTS` to each of its reads, the correct denominator costs more than
the wrong one, and rewriting those queries must not change a single figure (TD-065).

**Debt recorded.** None new. TD-067 closed; TD-065 amended with what campaign scoping cost.

### Readiness 3 — the demo, and two products deliberately not started

| | |
|---|---|
| Branch / PR | `docs/demo-script-and-product-direction` · PR #24 |
| Merge SHA | `385cf20` |
| Migrations | **none** |

**Scope delivered.** `docs/CONSULTANCY_DEMO_SCRIPT.md` — nine beats, roughly 25 minutes, in Spanish,
with what to say, what to answer, and what not to do. `docs/CLIENT_PORTAL_DECISION.md` — what a
client actually needs, the eight things that must never be exposed, what already exists to feed it,
and the three decisions the owner has to make first. `docs/ENVIRONMENTAL_AUDIT_PRODUCT_DIRECTION.md`
— the chain from a proposed measure to an audit report, and the adoption act that is the seam.

**Meaningful decisions.** Both notes end with *do not start yet*, and say what would have to be true
first: a second project and the compliance review for the portal; a real engagement with obligations
in force for the audit. The demo script's instruction is to **not lead with AI** — it is one step of
nine and the least finished — and never to describe the simulated field operation as though it
happened.

**TD-073 (two ACTIVE campaigns) is deliberately deferred**, per the owner's decision: the current
resolution is deterministic and no business case for simultaneous field operations exists yet.

## Consultancy validation & live-AI readiness wave (authorised 6 September 2026)

Two objectives, kept apart on purpose: make the product **validatable by a consulting firm**, and
make live AI **ready to activate** when the owner authorises it — without activating it. No paid
model call, no production deployment, no persistent staging mutation.

### Validation 1 — the checks that run before somebody is watching

| | |
|---|---|
| Branch / PR | `feat/consultancy-validation-readiness` · PR #25 |
| Merge SHA | `6f3c7ee` |
| Migrations | **none** |
| Tests | unit **307**, integration **398**, Playwright **177** — corrected 18 Sep 2026 from a recorded *705*, which was a slip: CI run 34059256343 on `6f3c7ee` logs `307 passed` for the unit suite and `177 passed` for Playwright |

**Scope delivered.** `pnpm demo:preflight` (seven checks: which database was reached, migrations
against the repository's journal, PostGIS, `eia_app` without `BYPASSRLS`, RLS forced everywhere, the
address, the credential's presence) and `pnpm demo:doctor` (twenty checks over the study's data,
following the demo script's nine beats). `e2e/journey-integrity.spec.ts` — seven tests for what only
fails *between* screens: rail destinations that answer and name themselves, no dead links, every
control with an accessible name, every empty region explaining itself, the field surface opening on
the current operation, the provenance drawer opening and closing, and a way out of the workspace a
reader can find. `docs/CONSULTANCY_DEMO_PREFLIGHT.md` and `docs/CONSULTANCY_FEEDBACK_TEMPLATE.md`.

**Meaningful decisions.** The operator tools are **read-only in every environment**: one that
repairs what it finds is one nobody can trust to report. Two conditions are hard failures rather
than warnings — a dangling `provenance_id`, and fake-classifier rows in a persistent environment —
because both put something *false* on screen rather than nothing. An unconfigured model provider is
a **WARN**: the deterministic product is unaffected, and the honest demonstration of the other half
is the unavailable state. The feedback template is a **document, not a module**: no ticket entity,
no backlog table, no feedback surface in the product; and it keeps *they could not find it* apart
from *they found it and reject it*, because merging the two turns a strategic signal into a copy
edit.

**Fixed in passing.** `SET statement_timeout` was a fire-and-forget query racing the first real
query; it is now the connection's `options` startup parameter. `docs/TECH_DEBT.md` had **two**
TD-073 entries — the PGAS ingestion one is now TD-074, the campaign one keeps the number the log
already references.

### Validation 2 — live AI, ready and not switched on

| | |
|---|---|
| Branch / PR | `feat/live-ai-readiness` · PR #26 |
| Merge SHA | `555a116` |
| Migrations | **none** |

**Scope delivered.** `docs/AI_LIVE_ACTIVATION.md` — the resolution matrix for the three features
that may call a model, what each would actually send, what it would cost, the bounded smoke
procedure, and the rollback. `docs/AI_MODEL_SELECTION.md` — a reading of the **live** Vercel AI
Gateway catalogue taken on 6 September 2026 (373 models; no credential used, no model invoked),
the filters that eliminated 331 of them, and the two chosen with their prices. A cap on how many
answers one run may send, with an explicit `limit` for a deliberate small run. A boundary test over
what each of the three paths puts in an outbound payload.

**Meaningful decisions.** **No paid call was made**, and no provider is configured anywhere. The
run cap **refuses rather than truncates**. The model ids were read from the catalogue rather than
remembered — which is how the document came to record that of OpenAI's language models only the
`gpt-oss` and `codex` families report zero data retention across every route, that Google's Gemini
models report it for *some*, and that `claude-sonnet-5` is now cheaper than the `claude-sonnet-4.5`
the code's own example still names. The `DEMO_SIMULATION` gate is stated for what it is: a rule
about **individual survey answers**, not about aggregates — the report path sends already-computed
figures, some resting on the study's historical numbers, and saying otherwise would be a
comfortable overstatement.

**Debt recorded.** TD-075: the report narrative records its model and prompt version but not its
tokens, and the assistant records nothing because nothing it produces is persisted.
### Validation 3 — the trace, the measurement procedure, and three documents

| | |
|---|---|
| Branch / PR | `feat/second-project-and-trace` · PR pending |
| Merge SHA | pending |
| Migrations | **none** |

**Scope delivered.** A read-only trace of *Análisis social* (`docs/PERFORMANCE_BASELINE.md` §12),
which found a duplicated campaign-scope predicate in four tally queries and removed it. An operator
procedure for measuring the region cost behind deployment protection (§13) — the routes, the two
ways in, the table to fill, how to read `db.ms ÷ db.queries`, and who may conclude what.
`docs/CONSULTANCY_DEMO_BRIEF.md` (one page, non-technical Spanish, six questions).
`docs/THESIS_ALIGNMENT.md` (Conditions B and C preserved; A structurally impossible today).
`docs/SECOND_PROJECT_READINESS.md` (every component classified, and what the next study costs).

**Meaningful decisions.** **TD-065 stays open**: the consolidation that would matter is the
per-question loop, and resolving the current campaign once instead of four times would buy three
round trips of eighty-three at the price of passing a campaign id between read models that each
open their own transaction. Correctness wins over query count. **Only the route that changed is
reported**: two `before` runs of another route disagreed by more than the effect under test, so the
rest of the table was dropped rather than dressed up. And the absolute numbers are **not** §11's —
the local database has been accumulating submitted responses from every e2e run since, which is
itself the measurement rule §13 is written around.

**On the thesis**: `human_review.classification_id` is `NOT NULL`, so a coding cannot exist without
a proposal to attach to. That is why Condition A needs a new row shape and a blind mode, and why
`HumanReview` is not a gold standard — the reviewer decided while looking at the proposal.

**On the second project**: nothing was refactored, because nothing needed it. `zamora`, `yantzaza`,
`provial` and the rest appear nowhere in `packages/domain`, `packages/ui`, `packages/application/src`
or the web app's trees, and the pilot's figures appear there only inside five comments.

## Hotfix — the map that framed nothing (7 September 2026)

| | |
|---|---|
| Branch / PR | `fix/gis-multipolygon-camera` · PR pending |
| Merge SHA | pending |
| Migrations | **none** |
| Data | **none touched** — this was a read model and a camera, not a seed |

**The defect.** *Cartografía y predios* opened on an empty grey square. Nothing was missing: 141
parcels with geometry, the 7 361 m centreline and four areas of influence were all in the payload,
and the table listed every one of them. `loadParcelExplorer` computed the opening extent by walking
coordinates **two levels deep**, which is the shape of a `Polygon`; every parcel of this study is
stored as a `MultiPolygon`, so `Math.min` received a ring, the accumulator became `NaN`, and one
multi-part parcel emptied the extent for all 141. `bounds: null` → `center [0, 0], zoom 1`, about
8 700 km from the project, scale bar reading *3000 km*.

**Why nothing caught it.** Every GIS test was green, and each was right: the table, the shared
selection, the filters, the legends and the provenance drawer all describe the *payload*. None of
them could see where the camera was pointing — a canvas has no state a test can read. The
regression now does: the map publishes its viewport and how many parcel polygons are actually drawn,
and the suite asserts the corridor is inside a frame under a degree wide with geometry in it.

**The fix.** A pure `geometryBounds` / `unionBounds` in `@eia/domain` that recurses to the numbers
instead of indexing to a fixed depth, ignoring anything that is not two finite numbers rather than
propagating it. The identical recursive walk already existed **inline in the map component**,
written there after the same mistake broke selection on the first click — the read model was simply
missed. It is now one function, and the client uses it too.

**Two deliberate exclusions.** The areas of influence are not in the opening extent (the indirect
social one is 22 × 28 km against the corridor's 4 × 6, which would make the road a smudge), and
**no base map was added** — the point of the fix is that the project's own cartography is visible
with no external provider at all.

**«Centrar en proyecto».** A real button outside the `aria-hidden` canvas, which is why it can
exist where MapLibre's own controls cannot (IG2-005): it re-frames the extent, and it is the way
back after scrolling has lost the project.

**`loadParcelWorkspace` was audited and left alone.** Its extent comes from PostGIS —
`ST_XMin(ST_Envelope(geom))` and siblings — which is already the envelope of the whole collection;
verified against the real multi-part parcels, and given the multi-part test it lacked.

## Reference basemap (7 September 2026)

| | |
|---|---|
| Branch / PR | `feat/gis-reference-basemaps` · PR pending |
| Merge SHA | pending |
| Migrations | **none** |
| Provider | **none activated** — no account, no key, no request ever made to a tile provider |

**Scope delivered.** A provider-neutral reference basemap under the study's cartography, in four
modes (*Sin fondo* · *Mapa* · *Satélite* · *Relieve*) with MapTiler as the first provider; a
switcher on the map; per-browser preference; attribution; and `docs/BASEMAP_POLICY.md`.

**The principle the shape enforces.** The basemap is **context**, the study's layers are
**evidence**, and they cannot merge by accident: the background is one raster layer with no
provenance record, no entry in the layer legend, no *Ver origen* and no path into a report snapshot.
An e2e test asserts a configured reference service does not appear among the study's layers.

**Two decisions worth naming.** Raster tiles rather than the provider's vector style, because
`setStyle` tears down every source and layer — the project's geometry would be rebuilt on every
background change and would vanish while the new style loaded. And the **centreline moved above the
parcels**: underneath them it was legible on a pale ground and lost against imagery, and the road
is the subject of the study.

**What the wave found.** MapLibre does **not** report a raster tile that answers 404 — no error
event, no failed state, just a background that never appears — and a permanently failing source
stops the map ever reaching `idle`, which had silently disabled the camera instrumentation added in
the previous change. Availability is therefore *asked*: one tile covering the project is fetched,
and anything but a plain success becomes "no background", with the neutral ground and one quiet
line. The suite covers this against a second server configured with a reference service whose tiles
do not exist — no external request, no credential, nobody billed.

**Not activated.** No account was created and no paid service subscribed. `docs/BASEMAP_POLICY.md`
§7 lists the six steps, of which the first — deciding the account and the plan — is the owner's and
costs money.

## MapTiler activation on staging (7 September 2026)

| | |
|---|---|
| Branch / PR | `feat/maptiler-activation` · PR pending |
| Merge SHA | pending |
| Migrations | **none** |
| Plan | **MapTiler Free** — research, development and consultancy demonstration. No paid tier, no billing details, no charge incurred |
| Environment | Vercel **Preview only**. Production has no environment variables and was not touched |

**What activation found.** Two defects that only a real account could reveal. `satellite-v4` — the
id the provider's documentation gives as its own example — **answers 404 on this account**, so the
satellite background would have degraded silently to the neutral ground; every id is now verified
by requesting a real tile over the corridor. And a background change could be **silently dropped**:
the attach ran only when `map.isStyleLoaded()` happened to be true, and otherwise queued itself on
a `load` event that had already fired and would never fire again.

**What real imagery changed.** One thing, and only after looking: the **selected parcel was
invisible** over satellite — a deep blue outline on a five-hectare polygon vanishes into dark
vegetation, so clicking a table row appeared to do nothing on the map. It gains a white halo over
imagery and none on a pale ground. Everything else was left alone: fills, outlines, influence areas
and legends all read at working scale, which is what the previous wave's values were chosen for.

**The key.** A browser key, restricted at MapTiler to the stable Preview hostname — verified from
here, 403 without that origin and 200 with it. It is in Vercel Preview's environment and nowhere
else: not in code, documentation, screenshots or test output.

**CI is unchanged and still provider-independent.** The live run has its own config and its own
spec, outside every Playwright project, so no test in CI can make a billable request.

## The published client view (7 September 2026)

| | |
|---|---|
| Branch / PR | `feat/client-portal-publication` · PR pending |
| Merge SHA | pending |
| Migrations | `0029_client_portal_publication` (schema `portal`, table `client_publication`) · `0030_client_portal_rls_and_immutability` |
| ADR | **ADR-027** — the client portal is a publication, and its payload is an allowlist (amends ADR-009 §3, §5) |
| Scope | a demonstrable published client view **inside the protected Preview environment**. No external client authentication, no public hostname, no production |

**The shape of the thing.** `CONSULTANCY WORKSPACE → explicit publication → CLIENT VIEW`. The
client's page loads one immutable row and issues no statement against a survey answer, an
assignment, a validated coding, a finding, a document or a parcel — asserted by watching the SQL on
the wire, not by inspection.

**The payload is composed, not filtered.** A `strict()` schema with a closed vocabulary of figure
keys, so there is nowhere to put a respondent, an owner, a parcel code, a technician, a finding, a
model proposal or a confidence score. A second scan catches a forbidden concept smuggled into free
text, which is where a name would actually arrive.

**Two figures are deliberately absent, and the surface says so.** The affected-parcel count, because
the corpus says 70 in one place and 71 in another and that review is open — publishing either would
settle it by accident in the firm's name. And the current field operation, because it is a
`DEMO_SIMULATION` and a client seeing simulated activity as their progress is the worst failure this
product could have. Both are named on the internal surface with the reason.

**What the first Zamora publication says.** 7,4 km · 141 predios frentistas · 119 fichas
socioeconómicas · 185 participantes · 9 planes / 20 programas / 86 medidas, plus the corridor and
the four areas of influence, generalised for drawing. *Seguimiento* and *Entregables* render honest
empty states, because no milestone or deliverable is modelled yet and inventing one for a
demonstration is exactly what a customer would be entitled to rely on.

**The programme count is 20, not 21.** Counted from the imported chapter as distinct banner titles
per plan; the figure in circulation was wrong.

**Preview is preview, and says so.** `Vista previa interna · este enlace aún no está compartido con
el cliente`, in a strip outside the client content — because the *access mode* is provisional and
the study's figures are not, and a banner stamped across real historical data would make it look
like a mock-up.

**A reviewer checks; a coordinator decides.** `portal.preview` is new and sits beside the existing
`portal.publish`. `eia_portal` is still granted nothing: a role with SELECT and no caller is surface
with nobody behind it (TD-005, TD-078).

## EIA Field — offline-first capture (Production V1, Wave 1, 16 September 2026)

| | |
|---|---|
| Branch / PR | `feat/field-mobile-foundation` · **PR #32** |
| Merge SHA | **`2d7f7dd2`** |
| Migrations | `0031_eia_field_capture_channel` (enum value) · `0032_field_sync_receipt` (table) · `0033_field_sync_receipt_rls` (grants, FORCE RLS, write-once) |
| ADR | **ADR-028** — EIA Field is the offline capture channel, and it syncs commands rather than rows |
| Scope | the offline pipeline end to end. No media, no background sync, no native release build, no production |

**The invariant, and how it is built.** *The same command, sent any number of times, produces one
result and one set of rows.* Three things hold it up: the device names each intent once
(`commandId`, generated when the technician acts and never regenerated); the use-cases underneath
were already idempotent *by intent* — an open visit is returned rather than started twice, one
`survey_instance` exists per assignment and version by unique constraint, a submitted response comes
back as a result rather than as an error; and `app.field_sync_receipt` remembers what each command
id produced, so a retry replays an answer instead of re-deciding it.

**The receipt is written after the work, not with it.** A use-case opens its own transaction, and
the crash a shared one would prevent is already harmless because the use-case is idempotent: the
retry returns the same visit or response. The reverse order would acknowledge work that never
happened, so it is never used. Said plainly in the code rather than claimed as atomicity.

**What the audit found before any of it was built.** The brief listed "Media foundations" as
existing; there is no `Media` table, no storage adapter and no credential — only a `StoragePort`
interface and TD-037. Media is therefore out of this wave rather than half in it: a camera button
that stores photographs the product cannot upload is the dishonest half of a feature.

**Two version traps, both caught by tests rather than by luck.** `npm view expo latest` pairs with
React Native **0.87.1**; Expo SDK 57 was built against **0.86.3**, and the mismatch surfaced as
`@expo/metro-config` requiring a file React Native had removed — a stack trace that mentions no
version. `apps/field/test/expo-alignment.test.ts` now pins every dependency against the SDK's own
`bundledNativeModules.json`. And `@better-auth/expo@1.7.5` would have dragged the server to Better
Auth 1.7.5, which drops the `account.issuer` column this schema declares `NOT NULL`; the client is
pinned to **1.7.2** instead, because upgrading the identity system deserves its own pull request.

**pnpm and React Native.** Hierarchical resolution must stay **on** — the opposite of the advice
written for hoisted layouts — because under pnpm a package's dependencies live beside it in
`.pnpm/<pkg>/node_modules`, and Metro otherwise fails on React Native's first `require`. The RN
toolchain is publicly hoisted in a scoped pattern rather than switching the monorepo to
`node-linker=hoisted`, which would lose strict resolution everywhere else.

**The bundle contains no server and no secret**, asserted three ways: an ESLint boundary,
`apps/field/test/bundle-safety.test.ts`, and a purity test that walks `@eia/domain/mobile`'s import
graph — needed because *pure* and *bundle-safe* are different properties and `documents/chunking.ts`
imports `node:crypto`.

**Tests**: unit 358 → **403**, integration 427 → **452**, **Playwright 215**, plus the reproducible
handset procedure in `docs/FIELD_MOBILE_OFFLINE_UAT.md`.

*(The PR number, the merge SHA and the Playwright count were left blank when this entry was written
before the merge, and were never filled in. Recovered 18 Sep 2026 from CI run 35152229858 on
`2d7f7dd2`, which logs `215 passed`.)* Both platform bundles build (`expo export`); native builds need
SDKs this machine does not have, which is recorded rather than glossed.

## Production V1 · Wave 2 · PR 1 — the product is bilingual (16 September 2026)

Spanish and English, from the same catalogue, across the web workspace and EIA Field — and a
questionnaire that is **one version in two languages** rather than two questionnaires (ADR-029,
amending ADR-025).

**The rule was already right; the implementation had one language built in.** ADR-025 said *a
stored value is never rendered; a label for it is*, and implemented it with Spanish constants
beside the values: `PARCEL_STATUS_PRESENTATION.confirmed.label`, `REGIME_LABEL`,
`LAYER_LEGEND_COPY`, `AGREEMENT_SEMANTICS.help`, `DENOMINATOR_COPY`, the six quality rules' titles,
about thirty tables in all. Those label fields are gone from `@eia/domain`. What stayed is what is
not language: the enum, the **glyph** beside a status (the same mark for either reader, and the
accessibility guarantee), `deriveSourceTypeLabel`, `allowsOnlineOnlyChannel`, `lowThreshold`, the
rules themselves. `@eia/ui` now holds no copy and no formatter at all.

**Nothing below a surface decides how something reads.** A surface resolves the locale once and
passes `{ locale, t, fmt }` down; there is no `locale === "en" ? … : …` in any component. `7,4`
against `7.4`, `28 ago 2026` against `28 Aug 2026` — and an **abscissa** stays `2+840` in both,
because it is surveying notation rather than a number.

**One questionnaire.** `survey_question_translation` and `survey_option_translation` are part of the
definition, frozen by the same trigger that freezes the questions (migrations 0034/0035). Answers
still point at codes, so a form filled in English and a tabulation read in Spanish are the same
response, with one definition hash and one denominator. A question nobody translated keeps its
Spanish wording: a missing translation is a gap in the wording, never a gap in the instrument. The
Field Pack carries the translations, so a phone three days offline can still switch language.

**Invariant 11 now holds in English too.** `FORBIDDEN_FINDING_WORDS` gained the equivalents —
*non-compliance*, *violation*, *breach of*, *unlawful*, *the system determines* — and the
catalogue's test asserts every message in both languages against the whole list. So does invariant
10: no message calls a model score an accuracy, and *calibrated probability* may appear only inside
a sentence that denies it. That test caught the approved copy on its first run, which is the right
kind of failure: the denial is the copy, and the check now knows the difference.

**What is deliberately not translated** is project source data — delivered documents, the management
plan in the study's own spellings, a taxonomy's categories, a generated finding's stored text
(TD-086), a report version, and the client publication, which is rendered in the language it was
published in (TD-085). The e2e vocabulary suite encodes the distinction: the English pass forbids
Spanish **interface** copy and deliberately does not forbid Spanish content.

**Tests**: unit 403 → **466** (the catalogue's own suite is 25 of them), integration 452 → **458**.
`e2e/vocabulary.spec.ts` now checks every surface twice. Both mobile bundles still build.

## Production V1 · Wave 2 · PR 2 — preparing a project, without a script (16 September 2026)

Eight studies cannot each be a developer task. *Preparar proyecto* is where an authorised person
fills in what EIA Studio needs to run a project, and where the product says what is still missing
(ADR-030).

**A new project role, because a "permission bundle" would have been a role without a name.**
`PROJECT_DATA_MANAGER` — *Gestor de información* — prepares a project: its identity and settings,
its cartography, its corpus, and the readiness report. What it **does not** hold is the role:
no `field.responses.read`, so a person who loads a project's files never reads what a household
answered; no `pii.read`; no `quality.review` or `social.coding.review`, so they settle nothing; no
`portal.publish`, so they make no statement to the client; no `project.configure`, so they cannot
turn a module on or off. Every absence is asserted by name in a test, so a later convenience cannot
quietly add one.

**Two permissions, and the line between them.** `project.configure` is the write side of the
capability resolver — turning a module off hides routes for everybody on the project. Preparing a
project is filling in what the product needs to run it. `project.intake.read` and
`project.intake.write` are that second act.

**Eight stages and no workflow engine.** No stage table, no transition graph, no stored position.
A wizard remembers where somebody got to, which is a second story about the project and the one
that goes stale; these stages show the project **as it is**, and *Preparación* is the single place
that says what is missing.

**Readiness is a pure function of a snapshot read in one transaction** — no clock, no I/O, so the
same picture gives the same report and a test states a project in ten lines. Seven rules, three
outcomes (`satisfied` / `blocked` / `not_applicable`) and two severities, because a project without
`field.surveys` has no questionnaire to publish and blocking every project for the weeks a GIS
package takes to arrive would teach a reader to ignore the report.

**The D-020 gate is stated twice, on purpose.** `project.offline_channel` *reports* that a project
requiring offline capture has no offline-capable channel, during preparation, before anybody drives
to a valley; `assertCaptureChannelSatisfiesOfflineMode` still *refuses* it at campaign activation.
They share the predicate, so they cannot disagree.

**And what it refuses to say.** Readiness means *EIA Studio can operate this project* — not that
the study is complete, and not that it complies. The copy says so at the top of the stage and again
beside the verdict, because a green tick is exactly the artefact somebody would otherwise quote.

**Not built and not pretended**: questionnaire and template authoring (TD-088), document upload,
and the object-storage readiness rule, which joins the set with the adapter rather than being a
green tick with nothing behind it (TD-089).

**Tests**: unit 466 → **482**, integration 458 → **471**. Migration 0036 adds one enum value.

## Production V1 · Wave 2 · PR 3 — a real file, stored and versioned (17 September 2026)

Every document in this product had been put there by a seeder. Eight studies arrive as folders of
PDFs and DOCX files somebody has to load, so this PR builds the layer underneath that: object
storage behind a port, and an upload path that ends in a `DocumentVersion` (ADR-031).

**A key carries no filename.** `t/{tenantId}/p/{projectId}/{namespace}/{objectId}` — six segments,
four UUIDs, nothing a person typed. A bucket listing is a flat text file that operators, backups,
the provider's console and support tickets all see, and it is the one place RLS does not reach; a
delivered file can be called *Levantamiento predio 41 — Sra. Rosa Chamba.pdf*. The name is kept on
the row, under RLS, and restored on the download link as a `Content-Disposition` name. This
**amends `docs/SECURITY.md` §7 and `docs/ARCHITECTURE.md` §5**, which had said the key ends
`…/{object_id}/{filename}` since Gate 1.

**The client never proposes a key**, because a client that can name one can name another tenant's.
`createUploadIntent` takes a namespace, a filename, a type and a size, and returns a URL.

**An upload is not true because the browser says so.** Finalize asks the provider: is there an
object under the key we issued, of a size within the ceiling the intent signed for, whose first
bytes are the declared format's signature? Then it reads the bytes and computes SHA-256 itself.
`ETag` is recorded as the provider's entity tag and **never** treated as a content hash — for a
multipart upload it is a digest of digests. The renamed `.exe` fails there, in a real browser, in
the e2e suite: everything the upload did succeeded, and no document exists.

**Storage availability is resolved, never defaulted, and never falls back** — the shape of IG4-001.
Unset is *unavailable*; `memory` is refused outside `local` and `test`, because a `DocumentVersion`
whose bytes lived in a process that has since exited is a citation nobody can resolve and looks
exactly like one that can; an unrecognised provider is reported *as itself*, because telling an
operator a variable is unset when it plainly is set sends them to the wrong place. No process
refuses to boot over it: the upload panel says why, and every surface that stores no file is
untouched.

**Uploaded is not processed, and both surfaces say which.** A new version lands `UPLOADED` /
`PENDING_EXTRACTION` with no pages and no chunks. A version shown as an ordinary document with zero
passages would read as *this document contains nothing*, which is a statement about the study rather
than about our pipeline. `REQUIRES_OCR` and `FAILED` are in the enum and are the extraction worker's
to produce — the next PR.

**The same file twice is answered, not duplicated**; a corrected delivery is v2 and v1's object,
hash and row are untouched; a code the project already uses is refused with a sentence that says to
add a version instead, rather than with a constraint violation nobody can act on. Deduplication is
per project and namespace, never across tenants: whether another firm holds the same file is not a
fact this product may reveal.

**The privacy classification defaults to *review required*.** Not to "none known": at upload the
product has read nothing, and a green state nobody checked is the one that would later be quoted.

**Two enums left the domain for the catalogue** (ADR-029's rule, finished for this module):
`DOCUMENT_KIND_LABELS` and `TEXT_SOURCE_LABELS` were Spanish strings in `packages/domain`, so the
English UI showed Spanish document kinds. They are `vocabulary.documentKind.*` and
`vocabulary.textSource.*` now, with the four document enums registered in the catalogue test's
table, so a new value without a word fails a test rather than a screen.

**TD-089 closed as its removal trigger said.** `project.storage` is the eighth readiness rule:
advisory — field capture stores no files, so blocking activation over a facility the work does not
use would be worse than the gap — not applicable when nothing on the project would ever store a
file, and carrying the reason as a code the catalogue has words for rather than the operator-facing
detail, which names environment variables.

**Normal CI needs no cloud bucket.** Integration runs MinIO in a Testcontainer from MinIO's own
registry (`quay.io/minio/minio`, not Docker Hub) with real presigned URLs and real PUTs; e2e runs
the in-memory store in the test server. **There is no bucket in staging or production** and creating
one is an owner action — an account, a subscription, a credential — recorded as TD-090 with the
four-step activation in `docs/OBJECT_STORAGE.md` §7.

**Not built and not pretended**: extraction (next PR), field media rows and the mobile outbox (the
PR after), content scanning (TD-091), and a download button (TD-093).

**Tests**: unit 482 → **511**, integration 471 → **490**, Playwright +5. Migrations 0037 (tables),
0038 (grants, FORCE RLS, the consume-once and immutability triggers), 0039 (document version
columns).

## Production V1 · Wave 2 · PR 4 — a photograph, and the last thing to let go of (17 September 2026)

EIA Field shipped capture without a camera, and the register said why twice: TD-037 since Slice 3,
TD-080 since Wave 1, both resting on *there is no `Media` table, no storage adapter and no bucket,
and a camera button that stores photographs the product cannot upload is worse than no button.*
PR 3 removed two of those three. This closes both entries (ADR-032).

**A photograph is evidence of a visit, not a file with a row attached.** The bytes go through
ADR-031's path — intent, PUT, finalize — which verifies the format, the ceiling and the magic bytes
and computes the hash. `field_media` then says what those bytes *are*: this kind, at this moment,
on this visit. Nothing in the declaration reads an image.

**The local file is the last thing to go, and only the server's acknowledgement releases it.** Not
the PUT returning 200: bytes in a bucket are not a row, and a finalize that never ran leaves an
object nothing points at. One predicate in the domain decides, the device's sweep asks it, and the
unit suite walks the sequence failing at each of its four steps with the same assertion every
time — *the file is still there*.

**Four kinds, and the two that are missing are the design.** `parcel`, `affectation`, `access`,
`other`. No `document` and no `signature`: photographing an identity card, a deed or a signed
attendance sheet is collecting identified personal data the compliance gate has not authorised, and
the honest way not to collect something is to have nowhere to put it. The application asks the
**camera** and never the photo library (`photosPermission: false`) for the same reason.

**The four prohibitions are structural, and each is asserted where it is real.** The client portal's
payload is composed from a closed vocabulary with nowhere to put a file; the classifier's input
holds text and a taxonomy; `uploadDocumentVersion` refuses a `field-media` object and
`declareFieldMedia` refuses a `documents` one — both directions; a map layer is a
`SpatialDatasetVersion` and media is not a layer.

**Row ownership, and one place where it is narrower.** The select policy is `survey_instance`'s —
*mine, or I hold `field.responses.read`*. The **insert** policy has no such escape: holding the
permission to read what a household answered is not the same as being able to file evidence in
somebody else's name.

**A retry cannot duplicate, and the mechanism is not the receipt.** `localId` is minted at the
shutter and never regenerated; `commandId` identifies the *attempt*, `localId` identifies the
*photograph*. Enforced by the use-case and again by a unique index, with a second index on the
stored object closing the other door. A device that lost its outbox but kept its gallery still
cannot produce a second row.

**The finalize route is idempotent; the use-case is not.** Consuming an authorisation twice stays
refused. A phone whose response was lost in a valley cannot tell "already finalized" from "failed",
so the route asks a *different question* about what the first call wrote. Idempotency belongs in the
caller's protocol, not in the rule.

**`media.declare` did not bump the protocol version**, and the reasoning is recorded: a new command
type changes no existing meaning, an old device never sends it, an old server rejects it as an
unknown discriminant. Nothing was added to `commandResultSchema`, which is `.strict()` and *would*
have broken an older device's parse — so `already_declared` reports as `applied`, because from the
device's side both mean *the server has it, you may release the file*.

**Not verified on hardware, and said plainly.** There is still no native build artefact (TD-082), so
the camera path is proved by unit tests over an injected transport, by an integration suite against
real MinIO and PostgreSQL, and by a bundle that exports for Android and iOS — not by a handset.
Recorded as TD-096, with the procedure written in `docs/FIELD_MOBILE_OFFLINE_UAT.md` §7 so the first
person with a phone does not have to invent one.

**Also new**: TD-095 (a retried upload can orphan an object — the trade is deliberate, and the
sweep that would clean it is named), TD-097 (a photograph cannot be removed once declared, in the
shape every other append-only decision here takes).

**Tests**: unit 511 → **535**, integration 490 → **507**, Playwright 240 → **241**. Migrations 0040
(enum, enum value, table) and 0041 (grants, FORCE RLS, the two policies, the write-once trigger).

## Production V1 · Wave 2 · PR 5 — reading the file, and what a citation may claim (17 September 2026)

PR 3 put real files in a bucket and left them unread. This reads them — and the question it forces
is not *how do I get the text out*, which is a library, but **what may a citation claim?** (ADR-033).

**A locator is not always a page.** A PDF has printed pages a reader can turn to. A DOCX does not:
its pagination is computed by whatever renders it — the fonts installed, the paper size, the printer
driver — so two readers of one file disagree about what is on page 7. Numbering chunks 1, 2, 3 and
calling those pages would have been easy and would have produced citations that *look* verifiable.
So a chunk declares its `locator_kind`, `page_from`/`page_to` are nullable, a DOCX chunk carries the
document's own heading trail instead, and a database CHECK refuses a row whose locator disagrees
with itself. That constraint — not a convention — is what stops a future extractor inventing a page.

**A PDF chunk may span pages; a DOCX chunk may not span sections.** A page number is a physical fact
either way, and a chunk crossing a boundary names none. A heading trail is a claim about *what this
passage is part of*, and a passage that began under 6.2 and ran into 7 is part of neither.

**A scanned PDF is `REQUIRES_OCR` and writes no chunk**, so it can never be cited. Two conditions
decide, and the second is the one a naive check gets wrong: enough characters overall, *and* enough
pages carrying any — because a born-digital cover in front of two hundred scanned pages passes a
total-only test on the strength of its title. The state's note carries the numbers rather than a
verdict. **OCR itself is not built** and is not implied by the name: it means a vendor the
compliance gate has not assessed, and a mediocre local OCR would be worse than the honest state
because its output is indistinguishable from real text once it is a chunk (TD-098).

**The queue is the table.** `app.claim_document_extraction`, `FOR UPDATE SKIP LOCKED`, four
identifiers and no content — the shape Slice 4 established. The worker opens an ordinary RLS
transaction as the **uploader**, so it needs no `BYPASSRLS`, and a revoked membership makes the job
fail safely rather than read a file that person may no longer reach. A claim older than fifteen
minutes returns to the queue; an attempt counter bounds a crash loop. **A worker with no usable
storage never claims** — IG4-001's rule, one layer across.

**`UPLOADED` and `QUEUED` are different states, and the difference is observable.** The upload asks
for the read as a separate last step; a version whose enqueue failed sits in `UPLOADED` and a person
can ask again. A `FAILED` or `REQUIRES_OCR` version can be re-queued; a `READY` one cannot, because
its chunks are immutable and a second set would make every citation of the first ambiguous.

**Nothing is executed.** `pdf.js` with `isEvalSupported: false`, no worker, no network fonts. A
DOCX's archive is bounded against every entry's **declared** size as the central directory is
walked — which is where a zip bomb lies — and only two entries are ever decompressed; the macro
project is not one of them. The DOCX is read by hand rather than through a converter because a
converter throws away the heading trail and decides for itself what to expand.

**And what extraction does not do**: it does not repair the document. The delivered study's own
spellings, broken tables and missing sections survive — Wave C's rule for the management plan, for
the same reason.

**TD-094 closes**: a `READY` version's `content_hash` is now the hash of its extracted text and
differs from `file_sha256`, which the integration suite asserts. **TD-056 closes**: a real text
source exists. New: TD-098 (OCR), TD-099 (extraction's memory profile is bounded but unmeasured),
TD-100 (the worker and the web app resolve their own store, so `memory` is two stores).

**Tests**: unit 535 → **551**, integration 507 → **518**. The integration suite builds **real files
byte by byte** — a PDF with a correct cross-reference table, a DOCX with real Word heading styles,
an archive that lies about how much it expands to — because the interesting cases are the ones
nobody has a sample of. Migrations 0042 and 0043.

## Production V1 · Wave 2 — closing note (17 September 2026)

Five PRs, five ADRs, merged in order: #33 bilingual · #34 intake · #35 object storage and document
upload · #36 field media · #37 extraction.

**The brief recommended four PRs; this was five**, and the difference is stated rather than
smoothed over. Its PR 3 bundled storage, field media and document upload/versioning. Field media
needs a `Media` row, a mobile outbox, EXIF handling and a local retention rule — a second coherent
change, not a tail on the first — so it became its own. Nothing was dropped and nothing added.

**What the wave was actually about.** Every one of the five landed on the same question in a
different place: *what may this product claim?*

- A **label** rather than a stored value on screen, in two languages from one catalogue, so an enum
  without a word fails a test instead of a screen (#33).
- A **readiness report** that says *EIA Studio can operate this project* and refuses to be read as
  *the study is complete* or *the study complies* (#34).
- An **upload** that is true because the provider says so, under a key that names nobody, with a
  hash this product computed rather than an `ETag` it relabelled (#35).
- A **photograph** whose local copy is released only when the server acknowledges the row, and
  which has nowhere to go that somebody did not send it (#36).
- A **citation** that names a page when there is one and a heading trail when there is not, and a
  scan that contributes no passage at all (#37).

**Counts across the wave**: unit 403 → **551**, integration 452 → **518**, Playwright **215 → 241** — measured on merged `main` at `a6e7769`, not summed from the entries above. *(The starting Playwright figure was recorded as 235 and is corrected here to 215: CI run 35152229858 on `2d7f7dd2`, the commit this wave started from, logs `215 passed`, and run 35174680696 on `a6e7769` logs `241 passed`. The wave added 26 Playwright tests, not 6.)*
Migrations 0034 … 0043, every one additive and forward-only, no backfill, no destructive change, no
RLS weakened, no `BYPASSRLS` anywhere.

**Closed**: TD-037, TD-056, TD-080, TD-089, TD-094.
**Opened**: TD-085…TD-089 (Wave 2 PR 1–2), TD-090…TD-094 (storage), TD-095…TD-097 (media),
TD-098…TD-100 (extraction). Every one with an owner and a removal trigger.

**What stops here, deliberately**: AI candidate review, vector embeddings, template `.docx`
automation, OCR, and production deployment. `LIVE_AI` is still `BLOCKED_EXTERNAL_CONFIG`; nothing in
this wave calls a model.

**The one thing an owner has to do before any of it is usable in a persistent environment**: create
a bucket. `docs/OBJECT_STORAGE.md` §7 is four steps and five environment variables. Until then the
deployment reports `NOT_CONFIGURED`, says so on screen, and the rest of the product is unaffected.

## Production V1 · Wave 3 — closing note (17 September 2026)

Four PRs, three ADRs, merged in order at `da9ad1f`: **#40** the download and the pipeline test ·
**#41** AI document review · **#42** the template library · **#43** study #2 and readiness.

**What the wave was about.** Wave 2 built the layer a model could read from. Wave 3 let a model
read it — and the whole wave is one question asked four times: *how does a reader tell what this
product calculated from what it was told, and from what a machine suggested?*

- A **download** is a navigation, and a pipeline nobody tests end to end is a pipeline in halves
  (#40). The link contains the object key, because signing a fetch means naming the object — and
  the key is a namespace and four UUIDs, so what it discloses is *that a document exists*.
- An **AI candidate is not a finding** (#41). It carries no `requirement_key`, so it cannot be
  written into `quality_finding` without inventing a rule that never ran. Separate tables, `IA-001`
  rather than `QG-001`, a page of its own, and the words *Candidato generado por IA*.
- A **template prints only what this product is willing to say** (#42). A closed placeholder
  vocabulary rather than object traversal, so what is *absent* from the list — personal data, an
  AI proposal, a storage key — is checkable rather than intended.
- And **study #2 exists because somebody made it in the product** (#43), not because a developer
  ran a script.

**The three refusals this wave added, in one place.** A corpus with one unclassified document is
refused **entirely** and names what blocked it, because reviewing the rest would make "no candidates
in the social chapter" come to mean "the social chapter was never read". A template using a
placeholder nobody declared **cannot be activated**, because a tag that renders blank is how a
deliverable goes out with a hole in it. And a value the project does not have prints *Dato no
disponible*, never `0`, because a corridor nobody has measured is not zero kilometres long.

**Counts on merged `main` at `da9ad1f`**, measured rather than summed: unit 551 → **613**,
integration 518 → **600**, Playwright 241 → **258**, and a staging suite of **99** run against the
real staging database. Migrations 0044 … 0047, every one additive and forward-only, no backfill, no
destructive change, no RLS weakened, no `BYPASSRLS`.

**Staging moved.** Migrations 0034 … 0047 are applied — 34 → 48 — with the before/after baseline
and the exact fourteen-table diff recorded in `STAGING_OPERATIONS.md` §0, and `pnpm test:staging`
passes 99 assertions there. That is blocker 5's database half, closed by doing it rather than by
writing a runbook about it.

**One dependency, audited before it was added**: `easy-template-x@7.2.8` (MIT), because Word splits
a run whenever anything about the text changes and a regex cannot see a placeholder in four pieces.
`docx-templates` was rejected for evaluating JavaScript from the template. The audit found its
pinned `@xmldom/xmldom@0.8.13` carries ten open advisories — including quadratic-time parsing
reachable from an uploaded file — so a workspace override lifts it to `0.8.15`, and `fflate` moved
to `0.8.3` for its `unzipSync` advisory.

**Closed**: TD-093, TD-100, and go-live blocker 5.
**Opened**: TD-101…TD-102 (#40), TD-103…TD-106 (#41), TD-107…TD-110 (#42), TD-111…TD-113 (#43).

**What stops here, deliberately**: OCR, vector embeddings, a chapter rendered through a template, a
correction workflow, a project-members surface, and production deployment. **No live model is
enabled anywhere** — `SOCIAL_CLASSIFIER`, `ASSISTANT_GENERATOR` and `DOCUMENT_REVIEWER` are unset in
every environment this repository controls, including staging.

**What an owner still has to do**, and none of it is engineering: the compliance review, an
object-storage bucket, an Expo/Apple/Google account, and the production hosting decision that
`docs/PRODUCTION_RECOVERY.md` specifies. The physical-handset UAT is **PREPARED and not executed**,
and says so where somebody would look.

---

## Go-Live Wave A — removing the production blockers (17 September 2026)

Authorised from `08a137d`. Not a feature wave: each change closes a named entry of
`docs/PRODUCTION_V1_GO_LIVE.md` §2 or turns a documented intention into something a person can
actually do. **No production deployment, no store submission, no real personal data, no live model.**

### PR A — a questionnaire is written inside the product (ADR-037)

Until this change a `SurveyVersion` could be created by exactly one thing: the demonstration
seeder. Eight studies cannot each be a developer task, and that was go-live blocker 8 (TD-088).

*Preparar proyecto* → *Formularios* is now where a questionnaire comes from. Two permissions rather
than one: `field.instruments.author` writes a `DRAFT` — its questions, their order, their options,
their headings and their second language — and `field.instruments.publish` decides that households
may be asked it. A `PROJECT_DATA_MANAGER` holds the first because writing the instrument *is*
preparation, and not the second, because deciding what a firm asks people is a statement the firm
makes. Nothing else about that role moved, and an integration test asserts each absence by name.

**What was deliberately not built** is the decision rather than a stage of one: no conditional
logic, no expression syntax, no calculated question, no matrix, no repeating group, no new question
type. Each is a *language*, and a language has to be interpreted identically by the web form, the
phone, the tabulator and whatever reads the archive in five years; the moment two disagree, an
answer means two things. The surface writes exactly the questionnaire this product already knows
how to ask, answer offline, synchronise and count.

A **section** is a heading and nothing else — a nullable label on the question, not an entity — and
a unit test asserts that moving a question between headings leaves `surveyVersionHash` unchanged,
because a heading touches nothing an answer means. The one rule it carries is that a heading may
not be interrupted.

**Two additive migrations and no new table.** 0048 adds three columns; 0049 adds two CHECKs and
re-creates the existing immutability function with one more column in its frozen list. The rules
that make any of this safe — a `DRAFT` is free, a `PUBLISHED` version is frozen, a translation is
frozen with the definition it belongs to — were already migrations 0014 and 0035, and this change
is built on them rather than beside them.

`FIELD_SYNC_PROTOCOL_VERSION` moved **1 → 2**, because the Field Pack's question schema is
`.strict()` and a new field breaks an older device's parse. The version literal turns that into
*your application is older than this server* instead of a validation error inside a questionnaire.
No build is in anybody's hands, so the cost is a rebuild.

The proof is `packages/application/test/survey-authoring.integration.test.ts`, and it **seeds no
questionnaire**: author → publish → Field Pack → the device's own render → an answer captured
offline → the same command again → deterministic tabulation, in both languages, with one set of
codes throughout. A proof that used the seeder would be proving the thing this replaced.

**Closed**: TD-088, go-live blocker 8. **Opened**: TD-114 — a *submitted response* still cannot be
corrected, which is a different problem with a different shape and is PR B's.

### PR B — a correction is a new response, and one resolver says which one counts (ADR-038)

Go-live blocker 6, and TD-036, TD-084 and TD-114 with it. A submitted response is still never
edited — the triggers of migration 0014 are untouched and a test re-proves both refusals — and
correcting one now means **capturing a new one**, on a revisit assignment, in the same campaign, on
the same parcel, against the same questionnaire.

**The audit decided the shape before any schema was written.** `survey_instance` is unique on
`(tenant, assignment, version)`, which is what makes a retried offline submit a no-op rather than a
second household; tabulation is scoped by campaign, so a correction outside it would fall out of the
count it exists to fix. A correction is therefore a **new assignment**, which also means the offline
protocol learns nothing: `visit.start` → `survey.upsert_draft` → `survey.submit` → `visit.finish`
work unchanged, and three identical submits still produce one response. The unique constraint that
said *one assignment per parcel per campaign* became a **partial** unique index saying *one ordinary
assignment per parcel per campaign* — the rule it was actually written about.

**The part the gate was about is one view.** `app.effective_survey_instance` follows applied
corrections from each root and returns the last one; social tabulation, the numeric summary,
validated themes, field progress and the report snapshot all join it, and an integration test walks
the application source and **fails if a seventh place invents its own `superseded` predicate**.
`security_invoker = true` is asserted, because a view is exactly the shape in which RLS is
accidentally bypassed. The same rule exists once more in `@eia/domain`, and a test asserts the two
agree on the same chain. Wall-clock time decides nothing.

**Three states, and the two that are absent are the decision.** No `IN_PROGRESS` — the correction's
own assignment already says that — and no `SUBMITTED` beside `APPLIED`, because there is no approval
step and inventing a state for a review nobody performs is the same fiction as a report status
nobody sets. **A requested correction changes no count**, and the screen says so rather than leaving
a coordinator to assume the figure has already gone.

A lineage is a line **by constraint**: two partial unique indexes, three CHECKs, a cycle-walking
trigger and an apply-time check that the correcting response is the one captured on this
correction's own assignment against the original's version. Progress counts parcels rather than
captures, so a correction does not turn 141 into 142; open corrections are a separate figure.

`FIELD_SYNC_PROTOCOL_VERSION` moved **2 → 3**: the pack's assignment gained a `correction` object
carrying the reason and **no previous answer**, so a phone that would otherwise never hold another
visit's responses does not start holding them because a figure was wrong.

**Closed**: TD-036, TD-084, TD-114, go-live blocker 6. **Narrowed**: TD-041 — a coding of a
superseded answer now stops contributing on its own. **Opened**: TD-115 (a correction is never
reassigned), TD-116 (a cancelled correction leaves a cancelled assignment).

**Staging, after both PRs.** Migrations 0048 … 0051 applied with a before/after baseline recorded in
`STAGING_OPERATIONS.md` §0: four new columns, one new table, two new CHECK constraints, and the
first **view** this schema has ever had. The ledger moved 48 → 52, which is every entry in the
journal, and `pnpm test:staging` passes **109** assertions there — ten of them new, including the
one that matters most on a real database rather than a container: `app.effective_survey_instance`
runs as the **caller**, not as its owner.

### Go-Live readiness wave — making a go/no-go decision possible (18 September 2026)

No new product domain. One script, one shell drill, six documents, and a set of facts that were
checked rather than assumed. The wave's question was not *what else can this build?* but *what
stands between here and 15 October, and who owns each piece?*

**What was found by looking, not by inferring.**

- **Object storage still does not exist**, verified three ways: no `STORAGE_*` on the Railway
  worker, none on the Vercel preview project, and `buckets: []` in the Railway staging environment.
- **The Vercel production environment holds zero variables.** Production does not exist, and the
  honest way to say that is to read it.
- **No build machine capability exists**: no Expo session, no EAS project id, no Android SDK, no
  JDK, no full Xcode, no handset. Both routes to an Android build are closed, and the cheaper one to
  open is an Expo account, which is free.
- **The staging MapTiler key is a Free key, and Free permits no commercial use.** A key that works
  is not a key the consultancy may use. *(This entry first said "Free **and Flex** forbid commercial
  use", which was wrong about Flex and is corrected in the CI-hygiene wave below: Flex does permit
  commercial use; Custom is the plan required for **reselling**, and which of the two applies is a
  licensing question rather than an engineering one.)*
- **`survey_instance.respondent_user_id` holds the *technician's* id**, not a respondent's — found
  while writing the privacy checklist and recorded as TD-117 rather than renamed in a readiness
  wave.

**What was executed rather than described.** `pnpm restore:drill` dumps the local database, restores
it into an empty one and verifies it: 52 of 52 migrations, **71 tables all with FORCE RLS**, 142
policies, 57 triggers, `app.effective_survey_instance` back **with `security_invoker=true`**, and 141
parcels and 124 audit rows readable. It **passed**. It proves the procedure and deliberately claims
nothing about a provider's PITR, because no provider has been chosen.

**`pnpm go-live:doctor`** is the second operator script, kept separate from `ops:doctor` because the
two answer different questions: *is this deployment stuck?* fails when a queue is blocked, and
*can we go live?* would otherwise fail on staging for ever because hosting has not been decided. It
prints `VERIFICACIÓN EXTERNA REQUERIDA` for legal approval, the handset UAT and the restore drill,
**with no machine-readable state behind them** — a boolean there would let a green tick stand in for
a review nobody performed.

One lint rule earned its place: the first version counted "road projects" by the pilot's profile key,
and `check-forbidden-strings` refused it (CLAUDE.md rule 3). It now reports **per profile, read from
the rows**, and the programme's target of eight lives in the onboarding sheet where a programme fact
belongs.

**Opened**: TD-117. **Nothing closed** — every gate in this wave ends at an owner action, which is
the finding.

### CI hygiene — one run per commit, and three corrections (18 September 2026)

No product change. A workflow trigger, a comment beside a setting, and three things the record got
wrong.

**Every commit on a branch with an open PR was built twice.** `push: ["**"]` beside `pull_request`
meant the same three jobs ran over the same code under two events. Measured rather than assumed: PR
#48's head `6fbb39b` produced run `35380531656` (push) and run `35380537345` (pull_request), each
running `quality`, `db` and `e2e` to completion — about fifteen minutes of duplicated work per
commit, and two green ticks that proved one thing. The trigger is now `pull_request` plus
`push: [main]`. **No job removed, no coverage changed**, and the concurrency key was left alone
because it was already correct: a pull-request event's ref is `refs/pull/N/merge` and a main push's
is `refs/heads/main`, so a feature branch cannot cancel a main run.

**Playwright stays at one worker**, and the reason is now written beside the setting rather than
assumed. The suite is journeys that write to one database with explicit `dependencies` chains;
raising the worker count trades six minutes of wall clock for races between suites that share rows,
and the failure mode is a build that is red *sometimes*. The precondition for changing it — per-suite
project or database isolation — is recorded in `TESTING_STRATEGY.md` §23.

**Three corrections, each provable from retained CI logs rather than reasoned about:**

| Recorded | Actual | Evidence |
|---|---|---|
| Validation 1 (`6f3c7ee`): unit **705** | **307** | run 34059256343 logs `307 passed` |
| Wave 1 (PR #32): PR *pending*, SHA *pending*, no Playwright count | **#32**, **`2d7f7dd2`**, **215** | run 35152229858 logs `215 passed` |
| Wave 2 closing: Playwright **235** → 241 | **215** → 241 | the two runs above and 35174680696 |

The Wave 2 note claimed the wave added six Playwright tests. It added **twenty-six**. The Wave 1
entry was written before its merge and never backfilled, which is how the baseline went missing in
the first place.

**And a fourth correction, of this programme's own work.** The Go-Live readiness wave wrote that
*"MapTiler's Free and Flex plans forbid commercial use"*. That was overbroad and wrong about Flex:
their published comparison marks commercial use **permitted** on Flex, which covers *"any standard
use case"*. Custom is the only plan that permits **reselling**. So the open question is not whether
this may be used commercially but **whether serving tiles inside a licensed product to a paying
consultancy is a standard use case or reselling** — a licensing question for MapTiler, set out both
ways in `PRODUCTION_INFRASTRUCTURE_DECISION.md` §5a and deliberately not decided there. What remains
certain is narrower and still true: the staging key is a **Free** key, and Free permits no commercial
use.

**TD-118 stays open** and gains the CI evidence that makes contention the more likely explanation —
268/268 twice on a different machine — without being called fixed: a flake absent from two runs is a
flake nobody has explained. Retries stay at 1. What *was* missing is now uploaded: the
`playwright-failure-evidence` artefact carries the traces, screenshots and page snapshots that had to
be reproduced locally last time. **Opened**: TD-119 — a Next production build replaces a server
error's stack with a digest, and mapping one back needs application code written for CI's benefit,
which this wave declined to write.

### Operational Wave B — activation attempted, and what it found (18 September 2026)

An operational wave: try to actually turn things on, and report honestly when they cannot be.
**Nothing was provisioned, nothing paid for, nothing deployed.** One code change, justified below.

**Expo/EAS — blocked on one step, and only one.** Everything else is ready and was verified rather
than assumed: the staging profile already produces an APK (`distribution: "internal"`,
`buildType: "apk"`), the native identifiers are stable, `expo-sqlite` carries
**`useSQLCipher: true`** — without which a native build would ship plain SQLite and the application
would refuse to open its own database — and `eiafield://` is trusted automatically, so
`AUTH_TRUSTED_ORIGINS` being unset on Preview is not a problem. What is missing is a signed-in Expo
account. Confirmed against Expo's current documentation rather than from memory: **a free account is
enough**, and internal distribution needs **no Google Play account**.

**The finding that would have cost a build and an afternoon.** Validating the staging profile before
spending a build: the staging host answers **302 to `vercel.com/sso-api` on every path, including
`/health`**. Staging is behind Vercel deployment protection — *deliberately*, per
`STAGING_OPERATIONS.md` §4 — so **a phone cannot sign in, pull a Field Pack or sync at all**. Two
correct decisions in conflict, not a defect. Vercel's bypass token is refused on our side: it is a
shared secret in a React Native bundle, which ADR-028 forbids and a test enforces. Recorded as
**TD-120** with four options and their costs, rather than resolved by quietly weakening a control.

**Object storage — still absent**, verified a third way: no `STORAGE_*` on the worker, none on the
Vercel project, `buckets: []` on Railway. The activation runbook gained what Wave B showed it was
missing: the variables go on **both** services naming the **same** bucket, staging and production get
**different** buckets and credentials, and a ten-step smoke list to run the moment credentials land.

**Two corrections of this programme's own recent work**, both found by reading code rather than
re-reading prose. The infrastructure decision said the storage credential needs `ListBucket`; the
adapter issues exactly `GetObject`, `PutObject`, `HeadObject` and `DeleteObject` and **never lists**,
so granting it would be over-privilege in the one direction ADR-031 cares most about — a bucket
listing is the place row level security does not reach.

**The code change, and why it is not a manufactured PR.** `pnpm db:probe` is what a candidate
database provider would be judged by, and it predates ADR-038: it never checked whether a
**`security_invoker` view applies the caller's row level security**. Every analytic in the product
now reads `app.effective_survey_instance`, and a provider that ignored the option would return rows
the caller's policies refuse — silently, and in the leaking direction. The probe now checks it **by
behaviour, with a negative control**: an ordinary view over the same table must come back
unfiltered, or the positive result proves nothing. Run against staging: `security_invoker` view **1
row**, ordinary view **2 rows**, every other check passing, and zero `probe_*` objects left behind.

**Nothing else moved.** No managed database was supplied, so the compatibility probe is an owner
action with an exact four-command sequence. No handset and no APK, so the physical UAT stays
**PREPARED**. No Carlos inputs, no privacy sign-off, no MapTiler purchase.

### Operational Wave C — the phone gets a door (19 September 2026)

Wave B found that a technician's phone could not reach staging at all, and stopped rather than
spending a build on a phone that would have failed at sign-in. Wave C resolved it — by checking
what the platform actually offers instead of reasoning from what a platform of that shape usually
offers.

**Two natural assumptions were wrong, and both were load-bearing.** Protection Exceptions are not a
paid feature: Vercel's own plan table reads *Deployment Protection Exceptions — Hobby: Included*,
and this team is Hobby. And "deploy to production, the production URL is exempt" is false twice
over: Standard Protection exempts *custom* domains, Vercel's migration note says the production
**generated** URL becomes restricted, the account owns no domain, and this project's production
branch is `production`, which this programme never touches. Reading the project through the API
settled the rest: **every deployment here is a preview**, and exceptions are documented as
*"designed for Preview Deployment domains"*. The mechanism the situation called for was the one the
platform provides for exactly this, at no cost.

**So the exception is scoped to a hostname that exists for this purpose.** `eia-field-uat.vercel.app`
is bound to branch `main`; the reviewer-facing alias keeps its protection. Better Auth trusts that
**exact origin** and no wildcard — `trusted-origins.ts` already says why: `.vercel.app` "is not a
trust boundary, it is a landlord". `PUBLIC_APP_URL` and `BETTER_AUTH_URL` were deliberately left
unset, because either would move the base URL for every preview to serve one phone.

**Vercel-reachable is not EIA-Studio-public**, and that is a claim with a table behind it rather
than a reassurance. Proven against the production build, unauthenticated: `/health` **200**,
`/sign-in` **200**, `/t/{tenant}` and `/t/{tenant}/p/{project}` and `/portal/…` **307 → /sign-in**,
`POST /api/field/pack` **401 `unauthenticated`**. The exception removes Vercel's outer barrier and
nothing of this product's own. What it *does* do, said plainly rather than glossed: the staging
instance becomes reachable from the internet, and keeping the reviewer alias protected reduces
discovery, not access — both hostnames serve the same deployment and the same database. That is
acceptable because staging holds synthetic, PII-free data, and would not be for a deployment holding
a study's real records. `STAGING_OPERATIONS.md` §4 now says so in those words.

**Two mechanisms were refused and one control was not automated.** The automation bypass token and
shareable links are a long-lived secret the binary would carry, and a React Native bundle is
recoverable by whoever holds the phone (ADR-028, enforced by `bundle-safety.test.ts`). Disabling
protection project-wide would have unprotected every branch, including unreviewed work. And the
exception itself is left to the owner: Vercel guards it with a typed confirmation meant for a
human, and reaching around that through an undocumented endpoint would be defeating a control
rather than using a feature.

**No build was produced**, because nobody is signed in to Expo — the single step Wave B identified,
unchanged and still the owner's. Storage is still absent, verified again by name on both services.
No managed database was supplied. No handset. The physical UAT stays **PREPARED**.

---

## 27 November 2026 — the photograph that said nothing, and the project nobody could open

Two defects found by **running the product rather than reading it**, and both of a kind this
programme keeps meeting: nothing was broken, nothing was lost, every component behaved as designed,
and a person looking at the screen could not tell what was wrong.

### The photograph of predio 100

It had sat on a device across three synchronisations saying *Pendiente de subida* — true, and
useless. The morning's report left it as "an open observation, not a regression, not explained".
It is explained.

The evidence came from both ends before any code moved. **Server**: the assignment list showed no
visit for predio 100, and the parcel's *Fotografías* tab said there were none. **Device**: the file
and the row were there, and the screen offered *Iniciar visita*. So the photograph had been taken
**before the visit was started** — which the application permits on purpose, because a technician
often photographs on arrival — and a photograph with no visit has nothing to be attached to.
`uploadPendingMedia` skipped it, correctly, and **in silence**.

`mediaHoldReason` is now one rule in `@eia/domain/mobile` that the synchronisation reads to decide
and the screen reads to speak, so they cannot disagree. Five reasons, and `awaiting_visit` is the
only one a person must resolve, so it is the only one the chip spells out and the only one that
raises a notice.

Two further silences of the same shape were closed: a wait for a position that nothing would ever
settle used to be skipped for the lifetime of the process, and an open ficha went on saying
*pendiente* about a photograph the server had already acknowledged.

**Verified on the photograph itself**, not on a new one: build 12 installed over 11 on the emulator
that held it, the notice appeared, *Iniciar visita*, synchronise — and Coordination opened it on
predio 100: 303 to a signed URL, `image/jpeg`, 27 229 bytes. The device then said there were no
photographs, which is correct: the local file is released only by the server's acknowledgement.

### The project nobody could open

The new-project rehearsal got two steps. *Nuevo proyecto* created the project, the product
redirected the creator to *Preparar proyecto*, and refused them: *Tu rol Administración no incluye
Preparar proyecto*. Every part of that was working as designed — and together they meant **a
project created in this product could not be staffed in this product**. There is no tenant-settings
route, the intake's team stage read and did not write, and `addProjectMembership` had been written,
permission-checked and tested with **no caller**. The only path left was an operator script that
also rewrites an identity's credential.

`createProject` now writes the creator a `COORDINATOR` membership in the same transaction and
audits it — which widens nothing, because `projects.create` is held only by OWNER and ADMIN, both
of which already hold `project.members.manage`, and TENANCY §6 asks precisely that such access be an
**audited membership change** rather than an implicit one. And the Equipo stage gained one control:
a person, a role, a button. TD-111 closed; TD-136 opened, because taking somebody *off* a project is
a different question with a real decision behind it.

### Three claims of this programme's own, corrected

- **«17 comprobaciones»** on each APK: the command prints `OK · 8 checked`, and the script has not
  changed since it was written. The number was never true.
- The morning's report said a session with project access was the owner's to supply. **The training
  credentials were on this machine all along**, in `~/.config/syntavera/secrets/`. What was missing
  was not an access; it was looking for the file.
- The spending limit on MapTiler Flex **is not an alert**. The provider's guide: the API is
  deactivated until the next billing period; its own announcement: every key is invalidated. It
  protects the invoice and takes the maps down.

### And one failure that was nobody's change

`postgresql-17-pgvector=0.8.6-1.pgdg12+2` left the PGDG index, and every job that builds the
database image stopped — on a branch that had touched neither the image nor the database. That is
exactly the failure the exact pin exists to produce, said in the Dockerfile's own comment before it
happened. The pin moved to `0.8.7-2.pgdg12+1`, deliberately and with a diff.

**No model was called.** `SOCIAL_CLASSIFIER`, `ASSISTANT_GENERATOR` and `DOCUMENT_REVIEWER` remain
unset everywhere. Storage is unchanged. No migration. `FIELD_SYNC_PROTOCOL_VERSION` stays 3.

---

## La prueba en staging del 10 de diciembre de 2026 — lo que encontró

Esta entrega no añadió producto: ejecutó la instrucción de Visión Ambiental (bloques A–G) contra el
servidor desplegado y el APK publicado, y encontró dos cosas que ninguna prueba de la casa había
encontrado.

### El servidor corría la regla correcta sobre una definición recortada

La ficha de precio comercial del Predio 023 se llenó entera, se marcó *Fuente del valor = Avalúo
catastral*, y el producto dijo en pantalla que **«Otro:» no aplica**. El dispositivo la dio por
completa y la envió. El servidor contestó `these required questions have no answer:
c_value_source_other` — rechazó la ficha nombrando la pregunta que acababa de declarar no
aplicable.

No eran dos implementaciones de la regla: hay una, `reviewSubmission`, y el servidor la corre. Lo
que fallaba es lo que le llegaba. `questionsFor` reconstruía cada definición a mano, campo por
campo, y dejaba fuera `appliesWhen`, `constraints`, `catalog` y `countsAsEvaluation`. La condición
estaba guardada correctamente en la base; simplemente no llegaba a la función que la lee. **Una
regla que deja de aplicarse en silencio**, cuyo único síntoma es un rechazo que el técnico no puede
resolver.

Lo que lo hace una lección y no una errata: la arquitectura ya decía lo correcto —una
implementación, tres clientes— y aun así la regla se perdió, porque entre la base y la función
había una copia escrita a mano. La prueba que lo fija reproduce el rechazo exacto y falla sin la
corrección; la segunda comprueba que la condición cumplida sigue exigiendo la respuesta. TD-147.

### Un rechazo causado por nuestro defecto no se cura arreglando el defecto

`field_sync_receipt` repite lo que produjo cada `commandId`, y el `commandId` se acuña una sola
vez. Las dos piezas son correctas por separado: un rechazo verdadero debe ser definitivo, y repetir
la respuesta guardada es lo que impide que un reintento duplique trabajo. Juntas, dejan una ficha
atascada para siempre cuando el rechazo fue culpa nuestra. La salida existe —editar y volver a
enviar acuña una intención nueva— y el producto no la dice en ninguna parte. TD-149.

### Y una que ya se sabía, confirmada en dos aparatos

Un segundo técnico que inicia sesión en un teléfono que ya guarda trabajo descargado de otro ve ese
trabajo: la base local es una por instalación y no por persona. La corrección está escrita y
probada; no está en el APK v13 publicado. La mitigación real es que *Cerrar sesión* ya borra la base
local y su clave. TD-148.

**Ningún modelo participó.** Sin migración. `FIELD_SYNC_PROTOCOL_VERSION` sigue en 3, y el Field
Pack sigue siendo compatible con la instalación de código 12.

## 11 de diciembre de 2026 — la cartografía autorizada entra por el producto

Existe un paquete cartográfico real y provisional de una vía nueva —Bramadora – La Alegría, El
Carmen, Manabí— y había que cargarlo **por el camino autorizado del producto**, no por la consola.
La herramienta del operador rechaza producción a propósito y ese control no se toca; lo que faltaba
era la pantalla.

### Lo que ya existía, medido antes de escribir nada

`packages/application/src/gis/corridor-intake.ts` ya era maduro en `main`: plan y ejecución
separados, la huella del plan recalculada dentro de la transacción que escribe, el no-op demostrado
contra el contenido de la capa y no contra una etiqueta, `IDENTITY_CONFIRMATION_REQUIRED`,
procedencia `LIVE_OPERATIONAL` con validación `PENDING`, y la activación dentro de la misma
transacción. Lo que no existía era la superficie web, la entrega por etapas y la validación de la
vista previa. Una rama anterior de este programa —`feat/cartografia-en-dos-etapas`, sin PR y sin
fusionar— los tenía escritos y en buen estado, así que **se reutilizó** en lugar de reescribirse, y
se corrigió lo que estaba roto en ella: la migración no tenía instantánea de drizzle, de modo que el
trabajo `db` de CI habría fallado; el diario traía un hueco de un número que ya se había tomado; y
los dos números de deuda técnica que creó estaban ocupados por otras ramas.

### `sourceSrid` no es una instrucción para transformar nada

Las cifras del paquete están **ya en grados** y `origen.json` declara `sourceSrid: 32717`. El
importador lee cada geometría como `ST_SetSRID(ST_GeomFromGeoJSON(…), 4326)` y **no reproyecta**:
`sourceSrid` describe el levantamiento original y se guarda como procedencia; `analysisSrid` es el
proyectado con el que se miden longitudes, áreas y abscisas (ADR-017). Reproyectar otra vez según
`sourceSrid` convertiría grados correctos en metros sin sentido, en silencio, porque el resultado
seguiría siendo un número válido. En lugar de adivinar se **comprueba**: que las cifras sean grados,
que la extensión sea la de un corredor y que esté donde se aplica el sistema de análisis declarado.
Un archivo en metros se rechaza por su nombre; no hay camino de entrada en UTM, y una prueba lo
afirma.

### Dos predios que reclaman el mismo terreno

El paquete trae 59 pares que se intersecan: seis entre 1,91 m² y 122,85 m², y 53 por debajo de
0,006 m². No se recorta, no se ajusta, no se descarta ningún predio y no se infiere identidad por
proximidad. Los pares por encima de 0,05 m² se **nombran** con su superficie; los de debajo se
**cuentan** con el umbral a la vista, porque son una linde dibujada dos veces. Una superposición
**no impide la importación**: rechazar el paquete dejaría el estudio sin cartografía ninguna en un
corredor cuyos predios en su mayoría no tienen discusión. Y la respuesta se recalcula de los
polígonos almacenados en cada lectura, nunca se guarda como una marca: una marca sobrevive a la
linde que describía. Cerrar esa revisión dentro del producto no existe, y se dice (TD-162).

### La abscisa es calculada, y la pantalla lo dice

Mientras nadie confirme un origen oficial de abscisado, `0+000` es el primer vértice de la línea
entregada. `2+840` se lee igual venga de una estación levantada en campo o de un vértice, así que la
diferencia se escribe en la pantalla y en la procedencia derivada, siempre que hay un eje.

**Ningún modelo participó.** Migración **0069**, generada por drizzle-kit con una cola escrita a
mano de tres CHECKs; sin tabla nueva, sin política nueva y sin entrada en el registro RLS. Ninguna
capacidad y ningún permiso nuevos: cargar cartografía sigue siendo `geometry.import`, de Gestor de
información y Cartografía. **Nada del paquete real está en el repositorio, en `fixtures/`, en CI ni
en un commit**, y ninguna prueba lo lee: toda la cartografía de prueba se escribe en el propio
archivo de prueba.
