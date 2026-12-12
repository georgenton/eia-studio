-- A parcel can stop being anybody's (TD-169), and the index that said so did not mean it.
-- Hand-written, because indexes with predicates are reviewed SQL (ADR-013).
--
-- ---------------------------------------------------------------------------------------------
-- 1 · one live ORDINARY assignment per parcel per campaign — now actually "live"
--
-- Migration 0051 restated migration 0012's constraint as a partial index, and its own comment
-- called the rule "one **live** ORDINARY assignment per parcel per campaign". The predicate it
-- wrote excluded correction revisits and nothing else, so a `CANCELLED` row still occupied the
-- pair. While the only way to cancel one was a database statement, nothing could notice.
--
-- `releaseParcelResponsible` is the act that notices. It cancels the live sheets of a parcel so
-- the parcel can be assigned again from scratch, and the board duly counted it as available —
-- after which the first reassignment failed with `unique_violation`, having been told the pair was
-- taken by a row nobody holds. Available in the read model and refused on write is the worst of
-- the two possible wrongs, because it is discovered by whoever acts on it.
--
-- The predicate is therefore extended to the rule the comment already stated, and the one migration
-- 0068's trigger has always applied: `AND fa.status <> 'CANCELLED'` there, `AND status <>
-- 'CANCELLED'` here. Nothing about a live assignment changes — a parcel still cannot carry two of
-- them in one campaign.
--
-- Cancelled rows are kept. What was planned, and that it was withdrawn, is a parcel's history; the
-- index simply stops treating that history as a claim on the future.
-- ---------------------------------------------------------------------------------------------
DROP INDEX IF EXISTS app.field_assignment_campaign_parcel_key;
--> statement-breakpoint

CREATE UNIQUE INDEX field_assignment_campaign_parcel_key
  ON app.field_assignment (tenant_id, campaign_id, parcel_id)
  WHERE corrects_assignment_id IS NULL AND status <> 'CANCELLED';
