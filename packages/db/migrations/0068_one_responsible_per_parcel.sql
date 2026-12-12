-- 0068 · one current responsible person per parcel, whatever sheets the project asks.
--
-- Hand-written: this is a rule, not a column (ADR-013). Generated with `drizzle-kit generate
-- --custom`, so the journal and the snapshot exist and `pnpm --filter @eia/db check` reports no
-- drift; nothing Drizzle can see changes.
--
-- ## What it says
--
-- A project runs one campaign per delivered sheet (migration 0065), so one parcel legitimately
-- carries several live ordinary assignments — three, for the corridor this product was built
-- around. They must all name **the same person**. «Pedro levanta el predio 1» is one decision
-- about one parcel, and a predio whose afectaciones belong to Pedro and whose precio comercial
-- belongs to Ana is not a state anybody decided: it is the shape a surface that assigned one
-- campaign at a time could leave behind, and three people have to meet to untangle it.
--
-- ## Why a trigger, and why deferred
--
-- It is a constraint **across rows**, so no UNIQUE index can express it: uniqueness over
-- (tenant, project, parcel) would forbid the second sheet, and uniqueness over (tenant, project,
-- parcel, assignee) would permit two people provided each appears once. An exclusion constraint
-- cannot say «all equal» either.
--
-- `DEFERRABLE INITIALLY IMMEDIATE`, like every other cross-row check in these schemas
-- (`survey_answer_matches_question`, `affectation_within_parcel`): immediate by default so the
-- failure points at the statement that caused it, deferrable so a caller that must transiently
-- hold two states can say so. `assignParcelToTechnician` writes the three assignments of a parcel
-- one after another in a single transaction, and every one of them names the same person, so it
-- never needs the deferral.
--
-- Correction revisits are **out of scope**, exactly as they are for the partial unique index of
-- migration 0051: who performs a correction is part of what was requested (ADR-038), and it is
-- legitimately somebody other than whoever holds the parcel now. Cancelled assignments are out of
-- scope too — a cancellation is the record of an assignment that ended.
--
-- ## What it does not do
--
-- It does not reassign, it does not cancel and it does not choose. It refuses a commit, with a
-- message naming the parcel; `resolveParcelHold` in `@eia/domain` is what turns the same facts
-- into a decision somebody takes, before any write is attempted.
--
-- SECURITY INVOKER on purpose: the comparison is inside one `(tenant_id, project_id)` and the
-- caller is writing an assignment in that very project, so row-level security cannot hide a
-- sibling assignment of the same parcel from them. `search_path` is pinned with `pg_catalog`
-- first and `pg_temp` last, like every other function in these schemas (asserted by
-- `packages/testing/test/rls/security-definer.integration.test.ts`).

CREATE OR REPLACE FUNCTION app.assert_one_responsible_per_parcel()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, app, pg_temp
AS $$
DECLARE
  other_membership uuid;
BEGIN
  -- Nothing to compare for a correction revisit or a cancelled row: see the note above.
  IF NEW.corrects_assignment_id IS NOT NULL OR NEW.status = 'CANCELLED' THEN
    RETURN NEW;
  END IF;

  SELECT fa.assignee_membership_id INTO other_membership
    FROM app.field_assignment fa
   WHERE fa.tenant_id = NEW.tenant_id
     AND fa.project_id = NEW.project_id
     AND fa.parcel_id = NEW.parcel_id
     AND fa.id <> NEW.id
     AND fa.corrects_assignment_id IS NULL
     AND fa.status <> 'CANCELLED'
     AND fa.assignee_membership_id <> NEW.assignee_membership_id
   LIMIT 1;

  IF other_membership IS NOT NULL THEN
    RAISE EXCEPTION
      'field_assignment_two_responsibles: parcel % already has a different responsible person in '
      'this project; a parcel is one person''s work across every sheet', NEW.parcel_id
      USING ERRCODE = 'unique_violation';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app.assert_one_responsible_per_parcel() FROM PUBLIC;
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER field_assignment_one_responsible_per_parcel
  AFTER INSERT OR UPDATE ON app.field_assignment
  DEFERRABLE INITIALLY IMMEDIATE
  FOR EACH ROW EXECUTE FUNCTION app.assert_one_responsible_per_parcel();
--> statement-breakpoint

COMMENT ON FUNCTION app.assert_one_responsible_per_parcel() IS
  'One current responsible person per parcel, across every sheet the project asks. '
  'Correction revisits and cancelled assignments are excluded (ADR-038, migration 0051).';
