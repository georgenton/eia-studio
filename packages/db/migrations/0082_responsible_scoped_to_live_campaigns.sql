-- 0082 · one responsible person per parcel, among the operations that are still running.
--
-- Hand-written: a rule, not a column (ADR-013). Generated with `drizzle-kit generate --custom`, so
-- the journal and the snapshot exist and `pnpm --filter @eia/db check` reports no drift; nothing
-- Drizzle can see changes.
--
-- ## What 0068 said, and what it also said by accident
--
-- «A parcel is one person's work across every sheet.» That is the rule, and it stands.
--
-- Its comparison, though, read every assignment of the parcel whose status is not CANCELLED,
-- whatever the state of the campaign it belongs to. A **closed** campaign's assignment is not
-- somebody's current work: it is the record of an operation that ended. Counting it meant that
-- once a project adopted a corrected questionnaire — close the campaign on v1, activate its
-- successor on v2 — the parcel could only ever be handed to whoever had held it under v1. Giving
-- it to a different technician was refused as `unique_violation`, naming a contradiction that did
-- not exist, and the only ways out were to cancel the historical assignment or to keep the
-- previous version in the field.
--
-- History is not a claim on the future. The comparison is now scoped to campaigns that are not
-- CLOSED: a DRAFT one is the next operation and an ACTIVE one is this one, so two different people
-- across those is still the contradiction 0068 exists to refuse.
--
-- ## What this does not change
--
-- Nothing about history. No assignment is cancelled, moved, renamed or deleted; the previous
-- campaign keeps its assignments, visits, responses, answers and photographs exactly as they are
-- (ADR-026), and `loadParcelWorkBoard` reads the ficha of the campaign the sheet is in now rather
-- than any assignment of the same template.
--
-- Correction revisits and cancelled rows stay out of scope, for the reasons 0068 gives.
--
-- SECURITY INVOKER on purpose, `search_path` pinned, exactly as 0068 — and for the same reason:
-- the comparison is inside one `(tenant_id, project_id)` and the caller is writing an assignment in
-- that very project, so row-level security cannot hide a sibling assignment from them. The join to
-- `app.survey_campaign` is inside the same pair, so it reveals nothing the caller may not read.

CREATE OR REPLACE FUNCTION app.assert_one_responsible_per_parcel()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, app, pg_temp
AS $$
DECLARE
  other_membership uuid;
BEGIN
  -- Nothing to compare for a correction revisit or a cancelled row: see 0068.
  IF NEW.corrects_assignment_id IS NOT NULL OR NEW.status = 'CANCELLED' THEN
    RETURN NEW;
  END IF;

  SELECT fa.assignee_membership_id INTO other_membership
    FROM app.field_assignment fa
    JOIN app.survey_campaign c
      ON c.tenant_id = fa.tenant_id AND c.id = fa.campaign_id
   WHERE fa.tenant_id = NEW.tenant_id
     AND fa.project_id = NEW.project_id
     AND fa.parcel_id = NEW.parcel_id
     AND fa.id <> NEW.id
     AND fa.corrects_assignment_id IS NULL
     AND fa.status <> 'CANCELLED'
     AND c.status <> 'CLOSED'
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

COMMENT ON FUNCTION app.assert_one_responsible_per_parcel() IS
  'One responsible person per parcel across the sheets of the operations that are still running; '
  'an assignment of a CLOSED campaign is history and makes no claim on who the parcel belongs to '
  'next (0068, amended by 0082).';
