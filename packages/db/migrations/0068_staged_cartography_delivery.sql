-- 0068 · a cartographic delivery arrives in stages, and the version says which stage it is.
--
-- Hand-written: two enumerations, three nullable columns and two CHECKs on an existing table
-- (ADR-013, ADR-043).
--
-- ## Why there is no new table
--
-- The thing that arrives is a **version**. `spatial_dataset_version` already records what came in,
-- from where, in which CRS, how many features and when; a `corridor_delivery` table beside it
-- would be a second row describing the same event, able to disagree with the first. What the
-- version could not say is three things, and all three are properties of that same event:
--
--   * `intake_stage`     — was this the axis on its own, the polygons incorporated later, or both
--                          in one package? Until now *one half present* was indistinguishable from
--                          *a finished first stage*, and the importer refused the second delivery
--                          as an incomplete import.
--   * `delivery_condition` — is this a preliminary draft or the definitive delivery? The importer
--                          has always taken it as input and buried it in a JSON note, so no
--                          surface could show it and no query could find the drafts.
--   * `measured_against_version_id` — which axis the side and the chainage of a parcels delivery
--                          were derived against. When the two arrive together that is implicit;
--                          when the polygons arrive days later it is the link that makes the
--                          derivation explainable, and it must not be inferred from whatever
--                          happens to be active now.
--
-- ## Why all three are nullable
--
-- Rows written before this migration were not staged and declared no condition. A DEFAULT would
-- put a value on them that nobody stated — the demonstration seeder's generated versions would
-- read as *definitive deliveries*, which is exactly the re-labelling invariant 4 forbids. NULL
-- here means *this version was not produced by a staged intake*, which is true.
--
-- ## Tenancy
--
-- No new table, so no new policy, no new composite FK and no RLS registry entry. The three columns
-- sit on a table that already has FORCE ROW LEVEL SECURITY, its tenant and project columns and its
-- `(tenant_id, project_id) → app.project` foreign key. The self-reference below is composite on
-- `(tenant_id, id)`, so a version cannot be measured against another tenant's axis even if
-- application code is wrong.

CREATE TYPE app.spatial_delivery_condition AS ENUM ('PRELIMINARY_DRAFT', 'FINAL');
--> statement-breakpoint
CREATE TYPE app.corridor_intake_stage AS ENUM (
  'AXIS_ONLY',
  'PARCELS_INCORPORATION',
  'AXIS_AND_PARCELS'
);
--> statement-breakpoint

ALTER TABLE app.spatial_dataset_version
  ADD COLUMN intake_stage app.corridor_intake_stage,
  ADD COLUMN delivery_condition app.spatial_delivery_condition,
  ADD COLUMN measured_against_version_id uuid;
--> statement-breakpoint

-- Composite, so the axis a parcels delivery names belongs to the same tenant by constraint.
ALTER TABLE app.spatial_dataset_version
  ADD CONSTRAINT spatial_dataset_version_measured_against_fk
  FOREIGN KEY (tenant_id, measured_against_version_id)
  REFERENCES app.spatial_dataset_version (tenant_id, id);
--> statement-breakpoint

-- A staged delivery always states its condition: *preliminary draft* or *definitive* is shown on
-- every surface that shows the version, and a staged intake with nothing there would show nothing.
ALTER TABLE app.spatial_dataset_version
  ADD CONSTRAINT spatial_dataset_version_stage_declares_condition
  CHECK (intake_stage IS NULL OR delivery_condition IS NOT NULL);
--> statement-breakpoint

-- Only a delivery that carries polygons derives anything from an axis. An axis-only stage has no
-- parcel to measure, which is the whole reason it is allowed to arrive alone.
ALTER TABLE app.spatial_dataset_version
  ADD CONSTRAINT spatial_dataset_version_measured_against_is_parcels
  CHECK (
    measured_against_version_id IS NULL
    OR intake_stage IN ('PARCELS_INCORPORATION', 'AXIS_AND_PARCELS')
  );
--> statement-breakpoint

-- A version never measures itself: that would be a derivation with no referent.
ALTER TABLE app.spatial_dataset_version
  ADD CONSTRAINT spatial_dataset_version_measured_against_not_self
  CHECK (measured_against_version_id IS NULL OR measured_against_version_id <> id);
--> statement-breakpoint

-- *Which stage is this project at?* is asked by the map, by the field inbox and by the staged
-- intake surface itself, always inside one project.
CREATE INDEX spatial_dataset_version_stage_idx
  ON app.spatial_dataset_version (tenant_id, project_id, intake_stage);
