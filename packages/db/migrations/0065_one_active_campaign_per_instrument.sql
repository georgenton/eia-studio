-- 0065 · one current operation per **instrument**, instead of one per project.
--
-- Hand-written: this is a rule, not a column (ADR-013).
--
-- ## What changes, and what does not
--
-- ADR-026 said *one ACTIVE campaign per project*, for a reason that still holds: two active
-- campaigns over the same questionnaire would give a technician's phone two answers to «what am I
-- working on» and the analytics two denominators for the same corridor.
--
-- It is the wrong scope. Visión Ambiental's study uses **three** delivered sheets — afectaciones,
-- precio comercial, servicios ecosistémicos — and a project that may run only one campaign can
-- put only one of them on a phone. The three published questionnaires existed and two of them
-- were unreachable, which is not a presentation problem: it is this rule, at the wrong level.
--
-- So the rule becomes *one ACTIVE campaign per questionnaire per project*. The reason survives
-- intact — two campaigns over the same instrument are still refused, and still for the same two
-- reasons — and three instruments can run side by side, each with its own assignments, its own
-- progress and its own denominator.
--
-- ## Why a trigger and not an index
--
-- A partial unique index would need the template id on the campaign row, which the campaign does
-- not carry: it names a `survey_version`, and the version names the template. Denormalising it
-- would create a second place where that fact lives, able to disagree with the first. A trigger
-- reads it through the version, which is the only copy.
--
-- SECURITY INVOKER on purpose. The comparison is inside one `(tenant_id, project_id)`, and the
-- caller is activating a campaign in that very project, so row-level security cannot hide a
-- sibling from them. The application also takes a project-level advisory lock before it checks
-- (`lockProjectForOperationChange`), because two transactions activating two drafts of the same
-- instrument would otherwise each see none; this trigger is the floor under that, for any path
-- that forgets.

CREATE OR REPLACE FUNCTION app.survey_campaign_one_active_per_instrument()
RETURNS trigger
LANGUAGE plpgsql
-- Pinned, pg_catalog first and pg_temp last, like every other function in these schemas: an
-- unqualified name inside a trigger must not be resolvable to something a caller planted on its
-- own search path. `packages/testing/test/rls/security-definer.integration.test.ts` asserts it over
-- every function in `app` and `audit`, which is how this omission was caught.
SET search_path = pg_catalog, app, pg_temp
AS $$
DECLARE
  this_template uuid;
  clash record;
BEGIN
  SELECT v.template_id INTO this_template
    FROM app.survey_version v
   WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.survey_version_id;

  IF this_template IS NULL THEN
    RAISE EXCEPTION 'campaign % names a survey version that does not exist', NEW.id;
  END IF;

  SELECT c.id, c.name INTO clash
    FROM app.survey_campaign c
    JOIN app.survey_version v
      ON v.tenant_id = c.tenant_id AND v.id = c.survey_version_id
   WHERE c.tenant_id = NEW.tenant_id
     AND c.project_id = NEW.project_id
     AND c.id <> NEW.id
     AND c.status = 'ACTIVE'
     AND v.template_id = this_template
   LIMIT 1;

  IF clash.id IS NOT NULL THEN
    RAISE EXCEPTION
      'this project already has an active campaign for the same questionnaire (%)', clash.name
      USING ERRCODE = 'unique_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER survey_campaign_one_active_per_instrument
  BEFORE INSERT OR UPDATE ON app.survey_campaign
  FOR EACH ROW
  WHEN (NEW.status = 'ACTIVE')
  EXECUTE FUNCTION app.survey_campaign_one_active_per_instrument();

COMMENT ON FUNCTION app.survey_campaign_one_active_per_instrument() IS
  'One ACTIVE campaign per questionnaire per project (ADR-026 as amended, 10 dic 2026). '
  'Three delivered sheets run side by side; two campaigns over the same sheet do not.';
