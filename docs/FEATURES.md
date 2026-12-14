# Capabilities, configuration and project profiles

> Related: ADR-002 (capability resolution), ADR-003 (project profiles).
> Aligned with Gate 1 decisions D-014 (boolean capability resolution; navigation presentation is
> separate) and D-020 (no `field.offline_sync` capability; the catalogue stays at 14), and with
> Implementation Gate 0 decision IG0-H02 (project override may be true or false; §3 truth table).

## 1. Capability vs configuration

| | Capability (feature) | Configuration |
|---|---|---|
| Question | Does this functionality exist here? | How does enabled functionality behave? |
| Examples | `social.ai_coding` enabled | `field.surveys.require_gps = true`, `client.portal.show_forecast = false`, `quality.document_gate.minimum_severity = medium`, `social.ai_coding.score_thresholds = {high: 0.75, medium: 0.60}` |
| Where decided | Product availability → tenant entitlement → tenant toggle → project toggle | Tenant defaults → project overrides, validated by a zod schema per capability |
| Protects | navigation, routes, server actions, APIs, jobs, domain object availability | behaviour inside a capability |
| Storage | `tenant_capability_setting`, `project_capability_setting` | `tenant_configuration`, `project_configuration` (typed JSON validated per key) |

Rule: do not turn configuration options into feature flags. A configuration key never hides a
route or a nav item; a capability never carries a numeric parameter.

## 2. Capability catalogue (centralised, as code)

`packages/domain/core/capabilities/catalog.ts` declares every capability once with typed metadata:

| Key | Module | Depends on | Product status (v0.2) | Pilot navigation presentation | Surfaces |
|---|---|---|---|---|---|
| `core.projects` | projects | — | AVAILABLE | ACTIVE | Portfolio, Command Center |
| `core.documents` | documents | `core.projects` | AVAILABLE (Slice 6) | ACTIVE | Documents |
| `gis.maps` | gis | `core.projects` | AVAILABLE | ACTIVE | GIS / Parcel Explorer (map) |
| `gis.parcels` | gis | `gis.maps` | AVAILABLE | ACTIVE | Parcel Explorer table/panel, Parcel Workspace |
| `field.surveys` | field | `gis.parcels` | AVAILABLE (inbox only; FieldFlow mobile later) | ACTIVE | Field Surveys inbox |
| `social.analytics` | social | `field.surveys` | AVAILABLE | ACTIVE | Social Intelligence: closed variables |
| `social.ai_coding` | social | `social.analytics` | AVAILABLE | ACTIVE | Social Intelligence: open answers queue, taxonomy proposals |
| `quality.document_gate` | quality | `core.projects` | AVAILABLE | ACTIVE | Quality Gate |
| `quality.rag_assistant` | quality | `core.documents` | AVAILABLE (Slice 6) | ACTIVE | RAG Assistant (embedded in Documents) **and** *Revisión asistida* (ADR-035) |
| `reports.social_generator` | reports | `social.analytics`, `core.documents` | AVAILABLE (Slice 7) | ACTIVE | Reports |
| `client.portal` | client-portal | `core.projects` | AVAILABLE (ADR-027) | ACTIVE | *Portal del cliente* (prepare, preview, publish, history) and the standalone *Vista del cliente* at `/portal/:tenant/:project` |
| `climate.analytics` | (ext) | `core.projects` | EXTENSION | HIDDEN | none in workspace |
| `compliance.pma` | pgas | `core.documents` | AVAILABLE (ADR-024) | ACTIVE | Plan de Manejo |
| `audit.environmental` | (ext) | `core.projects` | EXTENSION | HIDDEN | none in workspace |

The catalogue is exactly the 14 approved keys. `field.offline_sync` (proposed in the phase
brief) is **not** added, now or later. Gate 1 (D-020) left the question open for the Field slice;
Slice 3 closed it (**ADR-018**): offline capture is the project configuration key
`field.surveys.offline_mode = disabled | optional | required`, under the existing `field.surveys`
capability. A project with offline disabled still has FieldFlow, the same routes and the same
surfaces — only the channel it may capture through differs — which is a configuration question by
the definition in §1.

Each catalogue entry also declares: `label`, `description` (Spanish copy from Tenant Settings),
`enforcementPoints` (route prefixes, action names, job names), `whoCanEnable` (used by the
`feature disabled` state copy: "Un Owner puede activarlo en Tenant Settings › Módulos"), and a
`navigationPresentation` hint used only by the shell.

## 3. Resolution (boolean) and navigation presentation (separate)

Gate 1 D-014: **effective capability is a boolean**, `enabled | disabled`. It is the only value
authorization consults.

```
effective(cap, tenant, project) =
     PRODUCT_AVAILABLE(cap)             // catalogue status = AVAILABLE (a shipped surface or API)
  ∧  TENANT_ALLOWED(cap, tenant)        // plan entitlement ("Incluido") ∧ Tenant Settings toggle
  ∧  PROJECT_EFFECTIVE_ENABLED(cap, project)
  ∧  ∀ d ∈ dependsOn(cap): effective(d)  // dependencies must be effective too

PROJECT_EFFECTIVE_ENABLED(cap, project) =
     project explicit override (true | false)      // Project Settings › Modules & Capabilities
  ?? project profile default (from the profile snapshot)
  ?? enabled
```

A project decides **either way** for a capability the product and tenant allow: it may enable one
its profile disables, and disable one its profile enables. It can never widen beyond the product
and tenant layers, because those are separate conjuncts (Gate 0, IG0-H02). The earlier phrase
"a project override can only restrict" was imprecise; the exact rule is the truth table below.

| PRODUCT_AVAILABLE | TENANT_ALLOWED | profile default | explicit override | effective |
|---|---|---|---|---|
| true | true | true | (none) | **true** |
| true | true | false | (none) | false |
| true | true | false | true | **true** |
| true | true | true | false | false |
| true | false | true | true | false |
| false | true | true | true | false |

Profile defaults are read from the project's profile snapshot (`profile_key`) at resolution time;
they are not materialised as override rows, so the two layers stay distinguishable. A dependency
that resolves to false disables everything downstream regardless of overrides.

Navigation presentation is a **separate, non-authorizing** value computed by the shell from the
catalogue status and the tenant's entitlement/toggle:

| Presentation | Rail | Route | Invocable (URL, API, server action, job, command) | When |
|---|---|---|---|---|
| `ACTIVE` | shown, navigable | active | yes, because `effective = enabled` | effective = enabled |
| `ANNOUNCED` | shown as a non-navigable placeholder ("FASE 3") | none (direct link → **404**, ADR-016) | **no** — `effective = disabled` | product status ANNOUNCED and tenant entitled + enabled |
| `HIDDEN` | not shown | none (direct link → **404**, ADR-016) | no — `effective = disabled` | everything else |

An ANNOUNCED module is **disabled** from the authorization perspective: `requireCapability`
throws `FeatureDisabled` for it exactly as for a HIDDEN one. The presentation value never reaches
`requireCapability`, route guards, handlers, jobs or the command palette's executable actions
(the palette may list an ANNOUNCED destination only as a disabled row, never as a command).

Pilot: every AVAILABLE key above is ACTIVE, including `compliance.pma` since ADR-024 and
`client.portal` since ADR-027; Climate
Analytics and Environmental Audit are navigation HIDDEN (and disabled). No pilot capability is
ANNOUNCED any more — the rail has no placeholder left.

`quality.rag_assistant` is the one key whose **meaning was widened** (ADR-035 §8): it governed
*asking the corpus a question*, and now also governs *having the corpus reviewed by a model*. Both
are AI over this project's documents and both depend on `core.documents`, so a fifteenth key would
have split one question — *may a model read this project's documents?* — across two switches that
can disagree. The catalogue still holds exactly 14 keys.

`compliance.pma` is the one key whose **meaning** was narrowed rather than its status merely
raised (ADR-024 §6). It governs the plan the study *proposes* — its plans, programmes and
measures, and what each one states or leaves blank. Following whether those measures are carried
out is `audit.environmental`, which stays an extension: the two are different products, and §7 of
that ADR says why they must not share a table.

Invariants:

- A project override can **never** enable a capability the product does not ship or the tenant
  has not enabled/is not entitled to. Enforced at write time (`assertProjectOverrideAllowed`)
  **and** at resolution time (the conjunction), so a corrupted or forged row cannot widen access.
  Setting an override to `false` is always allowed.
- Resolution happens once per request (or job) and the boolean result per key is part of the
  `RequestContext` (`CapabilitySet`). UI, routes, actions, handlers and jobs consult the same set.
- "Hiding a sidebar item is not authorization": every server entry point calls
  `requireCapability(ctx, key)` and every job handler calls it with its `JobContext`. A
  `FeatureDisabled` error is mapped to system state 7.
- Disabling a capability does not delete data; it makes the module's objects unavailable to
  navigation and mutation. Re-enabling restores access. Deleting data is a separate, audited
  operation.

```mermaid
flowchart TD
  C[Catalogue status] -->|AVAILABLE| E1{Tenant entitled?}
  C -->|ANNOUNCED / EXTENSION / UNAVAILABLE| D[effective = disabled]
  E1 -->|no| D
  E1 -->|yes| E2{Tenant enabled?}
  E2 -->|no| D
  E2 -->|yes| E3{Project effective?<br/>override ?? profile default ?? enabled}
  E3 -->|no| D
  E3 -->|yes| E4{Dependencies effective?}
  E4 -->|no| D
  E4 -->|yes| EN[effective = enabled]
  D -. shell only .-> P{{Navigation presentation<br/>ANNOUNCED if status ANNOUNCED and tenant entitled+enabled<br/>else HIDDEN}}
  EN -. shell only .-> PA{{Navigation presentation ACTIVE}}
```

## 4. Storage (specification level)

| Table | Columns | Notes |
|---|---|---|
| `plan` / `plan_entitlement` | plan_key, capability_key | product-level entitlement source ("Incluido"/"Extensión") |
| `tenant_capability_setting` | tenant_id, capability_key, enabled, changed_by, changed_at | absence = enabled if entitled (profile defaults apply at project level) |
| `project_capability_setting` | tenant_id, project_id, capability_key, enabled, changed_by, changed_at | one row = an explicit project decision (`true` or `false`); absence = fall through to the profile default, then to enabled |
| `tenant_configuration` | tenant_id, key, value (jsonb), version | validated by the schema registry |
| `project_configuration` | tenant_id, project_id, key, value (jsonb), version | overrides tenant value |

Configuration schema registry (`core/config/registry.ts`) maps each key to a zod schema, a
default, and the capability it belongs to; reading a configuration for a disabled capability is an
error, which prevents dead switches from influencing behaviour.

Initial configuration keys (examples, not exhaustive):

| Key | Type | Default | Used by |
|---|---|---|---|
| `project.crs` | EPSG code | required per project | gis metric computations |
| `project.parcel_code_pattern` | string pattern | `P-{seq:04}` | parcel code generation/validation |
| `project.locale` | locale | `es-EC` | formatting |
| `field.surveys.require_gps` | boolean | true | instrument validation |
| `field.surveys.gps_max_distance_m` | number | 100 | inbox state `GPS ALEJADO` |
| `field.surveys.offline_mode` | enum disabled/optional/required | `disabled` | campaign activation (ADR-018): `required` refuses a capture channel that declares no offline support, and the native web channel declares none |
| `field.campaign.capture_channel` | enum (`NATIVE_WEB`) | `NATIVE_WEB` | recorded per campaign at activation, together with the offline mode then in force |
| `gis.abscissa_tolerance_m` | number | 30 | rule `rule.geo_abscissa_tolerance` (prototype: "Tolerancia configurada: 30 m") |
| `social.ai_coding.score_thresholds` | {high, medium} | {0.75, 0.60} | confidence labels (spec: adjustable per project) |
| `social.ai_coding.batch_size` | number | 100 | batch mode |
| `quality.document_gate.minimum_severity` | enum | low | which findings reach the inbox |
| `quality.document_gate.rule_set` | rule keys + versions | from profile | QualityRun |
| `client.portal.show_forecast` | boolean | **false** (D-019) | portal projection; when true, only explicitly published `ForecastSnapshot`s with provenance, calculation time, assumptions/version and projection wording; never `DEMO_SIMULATION` |
| `client.portal.language` | locale | project locale | portal |
| `forecast.window_days` | number | 5 | operational forecast (invariant 5 fixes 5; configurable window must keep the formula deterministic and stated) |

## 5. Project profiles (templates)

A **ProjectProfile** is a versioned template used at project creation. It is copied into the
project (snapshot semantics), and the project keeps `profile_key` + `profile_version` for
provenance. Editing a profile later never changes existing projects.

```
ProjectProfile {
  key: 'road_eia_social', version: 1, tenant_id: null (system) | tenant (custom copy),
  label, description,
  capabilities: { enabled: [...], disabled: [...] },
  configurationDefaults: { 'field.surveys.require_gps': true, ... },
  territorialModel: { unitKind: 'linear_corridor', extensions: ['linear_reference', 'affectation'] },
  instrumentTemplates: [ { surveyTemplateKey: 'socioeconomic_sheet', version: 2 }, ... ],
  taxonomySeeds: [ { taxonomyKey: 'social_expectations', version: 4 } ],
  qualityRuleSet: [ 'rule.numeric_cross_doc@1', 'rule.territorial_reference@1', ... ],
  milestoneTemplate: [ ... ],
}
```

### 5.1 First profile: `road_eia_social`

| | |
|---|---|
| Enabled | core.projects, core.documents, gis.maps, gis.parcels, field.surveys, social.analytics, social.ai_coding, quality.document_gate, quality.rag_assistant, reports.social_generator, compliance.pma, client.portal |
| Disabled | climate.analytics, audit.environmental |
| Territorial model | linear corridor: `Road` alignment, `ProjectUnit` of kind `road_segment` (tramos with abscissa ranges), `Parcel` with `LinearReference` (abscissa, side) and `Affectation` |
| Instruments | socioeconomic sheet (main), ecosystem services, parcel affectation, attendance register |
| Quality rules | numeric cross-document, territorial reference, temporal plan vs report, legal vs social contrast, media completeness, document completeness, geo abscissa tolerance |

The prototype card describes it as "Corredor vial con predios frentistas, abscisado, ficha
socioeconómica por predio, consulta significativa y generación de capítulo social" and offers
"Duplicar plantilla" to create a second one; duplication = copy + edit of the profile record.

### 5.2 Extension model (pragmatic middle)

The core must not assume every project has a road, parcels with abscissas, or segments. It also
must not become a meta-platform. The recommended shape (ADR-003):

- **Core concepts** every profile has: `Project`, `ProjectUnit` (a named sub-area with optional
  geometry: segment, sector, zone, site), `Parcel` (a territorial unit of analysis with optional
  geometry and a business code), `Visit`, `SurveyInstance`, `Media`, `Document`, `Finding`.
- **Profile families** add typed extension tables, not JSON: `linear_infrastructure` adds
  `alignment`, `linear_reference (parcel_id, abscissa_m, side)`, `affectation`. A future
  `site_facility` family might add `buffer_zone`. Extensions are activated by the profile and
  guarded by capability keys under `gis.*`.
- Minor per-profile attributes may live in a validated `attributes jsonb` on `Parcel` and
  `ProjectUnit`, with the schema declared by the profile.
- UI columns and tabs that belong to an extension (abscissa column, Afectaciones tab) are declared
  by the extension, not hardcoded in the parcel screen.

## 6. Enforcement points checklist

For every capability the catalogue entry lists where it is enforced; CI verifies that each listed
route prefix, action and job has a `requireCapability` call (a static check over the registry).

| Point | Mechanism |
|---|---|
| Navigation | rail/palette generated from `CapabilitySet` (boolean) plus the shell-only presentation hint (ACTIVE/ANNOUNCED/HIDDEN); ANNOUNCED rows are never executable |
| Routes | one policy for every workspace route (ADR-016, `apps/web/lib/surface-access.ts`): effective `false` → **404**; effective `true` and built → render; effective `true` and not built → an inert "module not implemented" state |
| Server actions | `withContext(requireCapability(key))(handler)` wrapper |
| Route handlers / APIs | same wrapper |
| Jobs | `JobContext` + `requireCapability` at handler start; enqueue also checks |
| Domain objects | use-cases of a module refuse to create objects when its capability is not effective |

Questionnaire review reuses `field.surveys`: the XLSX download under the intake surface additionally
requires `project.intake.read`. Draft capture clarifications continue through the existing authoring
and publishing permissions; neither capability nor project-role grants are expanded. The routes,
versioning and client compatibility are described in SURVEY_AUTHORING.md §15 and
OFFLINE_SYNC_PROTOCOL.md §13.
