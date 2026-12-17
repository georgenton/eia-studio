------------------------------------------------------------------------------------------------
-- 0085 · an instrument can be taken out of the operation without being taken out of the record
--
-- Visión Ambiental delivered four sheets and then said the operation uses three of them. The sheet
-- left out — the commercial-value one — is not a mistake and not a draft: it was printed, it was
-- delivered, and in this study it had already been captured. It has submitted responses, a
-- published version that may not be edited (ADR-037) and a place in the correction lineage.
--
-- Until now the only lever was closing its campaign, and the audit of 17 December 2026 showed that
-- closing a campaign does **not** take an instrument out of the operation:
--
--   * `readLooseSurveys` offered every PUBLISHED version of the project, campaign or no campaign,
--     so a technician could still start a loose interview against it from the phone;
--   * `readInstruments` considered every template of the project, so assigning the next parcel
--     would open the closed campaign again — and merely reordering the instruments changed nothing
--     but the order.
--
-- So the missing thing was a *state of the instrument*, and that is what this adds. Three columns
-- on `survey_template`, written together or not at all, saying who took it out of the operation,
-- when, and why in their own words.
--
-- ## What it is not
--
-- Not a delete, not an archive table, not a new entity. A retired instrument keeps its template,
-- every version, every question, every answer, every assignment and every finding; the Quality
-- Gate, the report snapshot and the correction lineage read it exactly as before. What changes is
-- one thing: **no new work may be created against it.**
--
-- Not a column on the version, either. A version is immutable and a questionnaire is retired as a
-- questionnaire: retiring v2 and leaving v1 offered would be the same defect the audit found, one
-- version lower.
--
-- Not a hardcoded list of keys. The product does not know which sheets a consultancy delivered
-- (CLAUDE.md rule 3); somebody with `field.instruments.publish` decides, and the row records it.
------------------------------------------------------------------------------------------------
ALTER TABLE "app"."survey_template" ADD COLUMN "retired_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."survey_template" ADD COLUMN "retired_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."survey_template" ADD COLUMN "retired_reason" text;--> statement-breakpoint

ALTER TABLE "app"."survey_template" ADD CONSTRAINT "survey_template_retired_by_fk"
  FOREIGN KEY ("retired_by_user_id") REFERENCES "app"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 1 · the three columns are one fact
--
-- A `retired_at` with nobody attached to it is a questionnaire that stopped being asked and nobody
-- said so; a reason of «ok» is the same thing with more characters. The minimum length is the one
-- `specialist_review` already uses for the same reason (ADR-020).
------------------------------------------------------------------------------------------------
ALTER TABLE "app"."survey_template" ADD CONSTRAINT "survey_template_retirement_is_whole" CHECK (
  num_nonnulls("retired_at", "retired_by_user_id", "retired_reason") IN (0, 3)
);--> statement-breakpoint
ALTER TABLE "app"."survey_template" ADD CONSTRAINT "survey_template_retirement_has_a_reason" CHECK (
  "retired_reason" IS NULL OR length(btrim("retired_reason")) >= 12
);--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 2 · a retired instrument cannot have a campaign open on it
--
-- This is the condition the whole mechanism rests on, and it is in the database rather than only
-- in the use-case because *Mi trabajo*, the Field Pack and the device's own list all answer
-- «what may I capture?» from the campaign. If an open campaign could outlive the retirement, each
-- of those three would still offer the sheet and each would have to be patched separately — which
-- is exactly the shape of the defect being repaired.
--
-- The trigger fires on the campaign, not on the template, because that is where the new fact
-- arrives: opening a campaign, or activating one, against a questionnaire nobody asks any more.
-- A CLOSED campaign is always allowed through: closing is how a retirement is carried out.
------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.survey_campaign_refuses_retired_instrument()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, app, pg_temp
AS $$
DECLARE
  retired timestamptz;
BEGIN
  IF NEW.status = 'CLOSED' THEN
    RETURN NEW;
  END IF;

  SELECT t.retired_at INTO retired
    FROM app.survey_version v
    JOIN app.survey_template t ON t.tenant_id = v.tenant_id AND t.id = v.template_id
   WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.survey_version_id;

  IF retired IS NOT NULL THEN
    RAISE EXCEPTION
      'survey_campaign: the instrument of version % was retired from the operation at %',
      NEW.survey_version_id, retired
      USING ERRCODE = 'raise_exception';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER survey_campaign_refuses_retired_instrument
  BEFORE INSERT OR UPDATE ON "app"."survey_campaign"
  FOR EACH ROW EXECUTE FUNCTION app.survey_campaign_refuses_retired_instrument();--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 3 · and the mirror: retiring an instrument that still has one open
--
-- The use-case closes the campaigns in the same transaction, so this never fires in ordinary use.
-- It exists because the invariant the readers depend on is «a retired instrument has no open
-- campaign», and an invariant enforced in only one direction is enforced by whoever remembers it.
------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.survey_template_retires_with_no_open_campaign()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, app, pg_temp
AS $$
DECLARE
  open_name text;
BEGIN
  IF NEW.retired_at IS NULL OR OLD.retired_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT c.name INTO open_name
    FROM app.survey_campaign c
    JOIN app.survey_version v ON v.tenant_id = c.tenant_id AND v.id = c.survey_version_id
   WHERE c.tenant_id = NEW.tenant_id AND v.template_id = NEW.id AND c.status <> 'CLOSED'
   LIMIT 1;

  IF open_name IS NOT NULL THEN
    RAISE EXCEPTION
      'survey_template: cannot retire an instrument while campaign % is still open', open_name
      USING ERRCODE = 'raise_exception';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER survey_template_retires_with_no_open_campaign
  BEFORE UPDATE ON "app"."survey_template"
  FOR EACH ROW EXECUTE FUNCTION app.survey_template_retires_with_no_open_campaign();--> statement-breakpoint

CREATE INDEX "survey_template_operational_idx"
  ON "app"."survey_template" USING btree ("tenant_id","project_id")
  WHERE "retired_at" IS NULL;
