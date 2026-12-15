CREATE SCHEMA "pii";
--> statement-breakpoint
CREATE TABLE "pii"."survey_answer_value" (
	"answer_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"instance_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"text_value" text,
	"number_value" numeric(18, 6),
	"boolean_value" boolean,
	"date_value" date,
	"option_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "survey_answer_value_tenant_id_answer_id_key" UNIQUE("tenant_id","answer_id")
);
--> statement-breakpoint
ALTER TABLE "pii"."survey_answer_value" ADD CONSTRAINT "survey_answer_value_answer_fk" FOREIGN KEY ("tenant_id","answer_id") REFERENCES "app"."survey_answer"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pii"."survey_answer_value" ADD CONSTRAINT "survey_answer_value_instance_fk" FOREIGN KEY ("tenant_id","instance_id") REFERENCES "app"."survey_instance"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pii"."survey_answer_value" ADD CONSTRAINT "survey_answer_value_question_fk" FOREIGN KEY ("tenant_id","question_id") REFERENCES "app"."survey_question"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pii"."survey_answer_value" ADD CONSTRAINT "survey_answer_value_option_fk" FOREIGN KEY ("tenant_id","option_id") REFERENCES "app"."survey_option"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pii"."survey_answer_value" ADD CONSTRAINT "survey_answer_value_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "app"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- TD-137 · A personal answer has somewhere to go (ADR-056)
--
-- The three official sheets ask for a name, a C. I. or RUC, a telephone number and a home
-- address. The importer marks those questions PERSONAL and, until this migration, the product
-- wrote their answers into `app.survey_answer` like any other: the mark was a label and not a
-- destination. SECURITY.md §10 says they live in `pii`; that was written and not implemented, and
-- ADR-055 could only refuse to activate an identifiable campaign while the destination was
-- missing.
--
-- The shape is a **split**, not a move. `app.survey_answer` keeps the row — same id, same
-- question, same instance — with every value column NULL, enforced below by a trigger rather than
-- by convention; the value is the row in `pii.survey_answer_value`. That is what lets *this
-- household answered question 7* stay an ordinary countable fact while *what they answered* needs
-- `pii.read`. Moving the row whole would make a personal question indistinguishable from an
-- unanswered one for everybody without that permission — a false figure rather than a withheld
-- one, which is the failure TD-045 already describes for field counts.
------------------------------------------------------------------------------------------------

-- 1 · The schema is reachable by the runtime role and by nobody else.
--
-- No `ALTER DEFAULT PRIVILEGES IN SCHEMA pii`: this is the one schema where a future table must
-- not arrive pre-granted. Migration 0002 set defaults for `app` and `auth`, which is why
-- SECURITY.md §10d notes that a narrower GRANT beside them changes nothing and only an explicit
-- REVOKE does. Here there is nothing to revoke, because nothing is granted by default.
GRANT USAGE ON SCHEMA pii TO eia_app;
--> statement-breakpoint

-- No UPDATE. A captured value is never edited (invariant 9); a draft save replaces the whole
-- answer set by deleting and re-inserting, which is what the write path already does.
GRANT SELECT, INSERT, DELETE ON pii.survey_answer_value TO eia_app;
--> statement-breakpoint

-- `eia_portal` and `eia_readonly` are given nothing, now or by default. A client publication is
-- composed from a closed vocabulary that has nowhere to put a respondent (ADR-027), and an
-- analytics role reading household identities is the thing this schema exists to prevent.
REVOKE ALL ON SCHEMA pii FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON pii.survey_answer_value FROM PUBLIC;
--> statement-breakpoint

-- 2 · Does this request hold the permission to read personal values?
--
-- Read from a transaction-local setting the application sets alongside the tenant, the project and
-- `app.field_responses_access`, for the reason migration 0014 gives: it keeps the policy a boolean
-- comparison instead of a membership subquery evaluated inside a policy on the membership tables.
-- The application sets it only after `requirePermission(ctx, "pii.read")` has passed, and every
-- policy below *also* requires tenant, project and project access to match.
CREATE FUNCTION app.can_read_personal_answers() RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, app, pg_temp
AS $$
  SELECT coalesce(current_setting('app.pii_access', true), 'off') = 'on';
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app.can_read_personal_answers() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.can_read_personal_answers() TO eia_app;
--> statement-breakpoint
ALTER FUNCTION app.can_read_personal_answers() OWNER TO eia_policy;
--> statement-breakpoint

-- 3 · Row level security
--
-- Two conditions beyond tenant, project and project access:
--
--   * the instance must be visible, which under `survey_instance`'s own policy already means
--     *mine, or I hold `field.responses.read`*;
--   * and then **either** the instance is the caller's own capture **or** they hold `pii.read`.
--
-- The technician who conducted the interview typed these values and must read back their own
-- draft to continue it; everybody else needs the permission. A coordinator who may read what a
-- household answered still may not read *who* they are without `pii.read`, which is the whole
-- distinction §10b draws between the workflow and the household.
ALTER TABLE pii.survey_answer_value ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pii.survey_answer_value FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY survey_answer_value_select ON pii.survey_answer_value FOR SELECT TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND EXISTS (SELECT 1 FROM app.survey_instance i
                      WHERE i.tenant_id = pii.survey_answer_value.tenant_id
                        AND i.id = pii.survey_answer_value.instance_id
                        AND (i.respondent_user_id = app.current_user_id()
                             OR app.can_read_personal_answers())));
--> statement-breakpoint
CREATE POLICY survey_answer_value_write ON pii.survey_answer_value FOR ALL TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND EXISTS (SELECT 1 FROM app.survey_instance i
                      WHERE i.tenant_id = pii.survey_answer_value.tenant_id
                        AND i.id = pii.survey_answer_value.instance_id
                        AND (i.respondent_user_id = app.current_user_id()
                             OR app.can_read_personal_answers())))
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND EXISTS (SELECT 1 FROM app.survey_instance i
                      WHERE i.tenant_id = pii.survey_answer_value.tenant_id
                        AND i.id = pii.survey_answer_value.instance_id
                        AND (i.respondent_user_id = app.current_user_id()
                             OR app.can_read_personal_answers())));
--> statement-breakpoint

-- The policy reads `app.survey_instance`, so it needs to be able to.
GRANT SELECT ON app.survey_instance TO eia_policy;
--> statement-breakpoint

-- 4 · Whatever is already in the general table moves, before anything can add more
--
-- In every environment this repository controls the count is zero: no identifiable campaign was
-- ever activated, because ADR-055 refused it. The statement is here because *zero today* is not
-- the same as *there is no path*, and a migration that silently assumed an empty table would leave
-- any row it did find sitting in the general table after the trigger below started pretending
-- there could not be one.
INSERT INTO pii.survey_answer_value
  (answer_id, tenant_id, project_id, instance_id, question_id,
   text_value, number_value, boolean_value, date_value, option_id)
SELECT a.id, a.tenant_id, a.project_id, a.instance_id, a.question_id,
       a.text_value, a.number_value, a.boolean_value, a.date_value, a.option_id
  FROM app.survey_answer a
  JOIN app.survey_question q ON q.tenant_id = a.tenant_id AND q.id = a.question_id
 WHERE q.sensitivity <> 'NON_PERSONAL'
   AND (a.text_value IS NOT NULL OR a.number_value IS NOT NULL OR a.boolean_value IS NOT NULL
        OR a.date_value IS NOT NULL OR a.option_id IS NOT NULL);
--> statement-breakpoint

-- And the general table keeps the shell: the answer still exists, its value no longer lives here.
UPDATE app.survey_answer a
   SET text_value = NULL, number_value = NULL, boolean_value = NULL,
       date_value = NULL, option_id = NULL
  FROM app.survey_question q
 WHERE q.tenant_id = a.tenant_id AND q.id = a.question_id
   AND q.sensitivity <> 'NON_PERSONAL'
   AND (a.text_value IS NOT NULL OR a.number_value IS NOT NULL OR a.boolean_value IS NOT NULL
        OR a.date_value IS NOT NULL OR a.option_id IS NOT NULL);
--> statement-breakpoint

-- 5 · The general table cannot hold a personal value again
--
-- The routing lives in the write path, in one function, which is the right place for it. This
-- trigger is the reason the routing cannot be forgotten: a new caller, a repair script, a seeder
-- or a future bulk import that writes a personal value into `app.survey_answer` is refused by the
-- database rather than discovered by whoever reads a dump.
--
-- It refuses; it does not move the value quietly. A trigger that rerouted on the caller's behalf
-- would make the general table look correct while hiding that something is writing to the wrong
-- place, and the next person to add a write path would never learn.
CREATE FUNCTION app.assert_personal_answer_value_is_elsewhere() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, app, pg_temp
AS $$
DECLARE
  sensitivity app.survey_question_sensitivity;
BEGIN
  IF NEW.text_value IS NULL AND NEW.number_value IS NULL AND NEW.boolean_value IS NULL
     AND NEW.date_value IS NULL AND NEW.option_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT q.sensitivity INTO sensitivity
    FROM app.survey_question q
   WHERE q.tenant_id = NEW.tenant_id AND q.id = NEW.question_id;

  IF sensitivity IS NOT NULL AND sensitivity <> 'NON_PERSONAL' THEN
    RAISE EXCEPTION
      'answer % is to a % question: its value belongs in pii.survey_answer_value, not app.survey_answer',
      NEW.id, sensitivity
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER survey_answer_personal_value_elsewhere
  BEFORE INSERT OR UPDATE ON app.survey_answer
  FOR EACH ROW EXECUTE FUNCTION app.assert_personal_answer_value_is_elsewhere();
--> statement-breakpoint

COMMENT ON FUNCTION app.assert_personal_answer_value_is_elsewhere() IS
  'TD-137 / ADR-056: app.survey_answer keeps the shell of an answer to a personal question and '
  'never its value. The value lives in pii.survey_answer_value, behind app.pii_access.';
--> statement-breakpoint

-- 6 · A chosen option on a personal question has no destination, and says so
--
-- `app.survey_answer_option` holds the ids a MULTI_CHOICE answer selected. No personal question of
-- that kind exists: all 13 in the three official sheets are SHORT_TEXT, and the authoring surface
-- cannot create one today. Rather than build a second protected table for something that does not
-- exist — and that nobody could therefore test against a real sheet — the database refuses the
-- row and names the gap.
--
-- Refusing is the honest outcome: capture of such a question would fail loudly at the moment it
-- was attempted, instead of writing the selections of a personal question into the general table
-- while the single-value path looked protected.
CREATE FUNCTION app.assert_no_personal_option_answer() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, app, pg_temp
AS $$
DECLARE
  sensitivity app.survey_question_sensitivity;
BEGIN
  SELECT q.sensitivity INTO sensitivity
    FROM app.survey_answer a
    JOIN app.survey_question q ON q.tenant_id = a.tenant_id AND q.id = a.question_id
   WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.answer_id;

  IF sensitivity IS NOT NULL AND sensitivity <> 'NON_PERSONAL' THEN
    RAISE EXCEPTION
      'a % multiple-choice question has no protected destination for its selections (TD-137)',
      sensitivity
      USING ERRCODE = 'feature_not_supported';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER survey_answer_option_no_personal
  BEFORE INSERT OR UPDATE ON app.survey_answer_option
  FOR EACH ROW EXECUTE FUNCTION app.assert_no_personal_option_answer();
