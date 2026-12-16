------------------------------------------------------------------------------------------------
-- 0084 · whether this study may record identifiable personal data at all (ADR-057)
--
-- The two gates in `@eia/domain` — `assertPersonalCaptureAllowed` for a campaign and
-- `assertLooseCaptureRegimeAllowed` for an interview with no parcel — refuse every regime but
-- `DEMO_SIMULATION`, and they have refused unconditionally since they were written, because there
-- was nowhere for an authorization to live. This migration is that place.
--
-- It is NOT migration 0067's `capture_authorization`, and the two are deliberately not one table.
-- That one answers *may this technician capture this instrument today* — operational, handed out
-- by coordination, bounded to a shift. This one answers *has the privacy, legal and processor
-- review of SECURITY.md §10a concluded that real interviews may be recorded in this study* —
-- which is a different decision, taken by different people, with a different lifetime, and
-- recorded against the project rather than against a person. Merging them would mean one row
-- could be read as either, and the product would be unable to say which question it answered.
--
-- What the row holds is a **reference** to a decision taken outside this product, the regimes it
-- covers and when it runs out. The product records; it does not decide, judge or sign.
------------------------------------------------------------------------------------------------
CREATE TABLE "app"."personal_capture_authorization" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"regimes" text[] NOT NULL,
	"expires_at" timestamp with time zone,
	"recorded_by_user_id" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_capture_authorization_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "app"."personal_capture_authorization_revocation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"authorization_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"revoked_by_user_id" uuid NOT NULL,
	"revoked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_capture_authorization_revocation_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "personal_capture_authorization_revocation_once" UNIQUE("tenant_id","authorization_id")
);
--> statement-breakpoint
ALTER TABLE "app"."personal_capture_authorization" ADD CONSTRAINT "personal_capture_authorization_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "app"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."personal_capture_authorization" ADD CONSTRAINT "personal_capture_authorization_recorded_by_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "app"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."personal_capture_authorization_revocation" ADD CONSTRAINT "personal_capture_authorization_revocation_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "app"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."personal_capture_authorization_revocation" ADD CONSTRAINT "personal_capture_authorization_revocation_authorization_fk" FOREIGN KEY ("tenant_id","authorization_id") REFERENCES "app"."personal_capture_authorization"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."personal_capture_authorization_revocation" ADD CONSTRAINT "personal_capture_authorization_revocation_user_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "app"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "personal_capture_authorization_window_idx" ON "app"."personal_capture_authorization" USING btree ("tenant_id","project_id","expires_at");
--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 2 · what the row may say
--
-- The vocabulary is exactly `PERSONAL_CAPTURE_AUTHORIZED_REGIMES` in `@eia/domain`, which holds
-- one value. `DEMO_SIMULATION` is refused because a simulation needs no authorization, and listing
-- it would make the record claim somebody authorized the demonstration data. `HISTORICAL_OBSERVED`
-- is refused for the reason ADR-057 gives: a historical figure is **read** from a delivered study,
-- never captured from a household, so an authorization to capture it would describe an act that
-- does not happen. The CHECK and the domain's enum must stay in step; an integration test asserts
-- that a regime outside the domain's list is refused by the database as well.
------------------------------------------------------------------------------------------------
ALTER TABLE app.personal_capture_authorization
  ADD CONSTRAINT personal_capture_authorization_reference_not_empty
  CHECK (length(btrim(reference)) >= 12);
--> statement-breakpoint
ALTER TABLE app.personal_capture_authorization
  ADD CONSTRAINT personal_capture_authorization_regimes_present
  CHECK (cardinality(regimes) >= 1);  -- not array_length: that is NULL for '{}', and NULL passes a CHECK
--> statement-breakpoint
ALTER TABLE app.personal_capture_authorization
  ADD CONSTRAINT personal_capture_authorization_regimes_known
  CHECK (regimes <@ ARRAY['LIVE_OPERATIONAL']::text[]);
--> statement-breakpoint
ALTER TABLE app.personal_capture_authorization
  ADD CONSTRAINT personal_capture_authorization_window_ordered
  CHECK (expires_at IS NULL OR expires_at > recorded_at);
--> statement-breakpoint
ALTER TABLE app.personal_capture_authorization_revocation
  ADD CONSTRAINT personal_capture_authorization_revocation_reason_not_empty
  CHECK (length(btrim(reason)) >= 12);
--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 3 · who may see it, and who may write it
--
-- **Reading is ordinary project access.** A specialist capturing a real interview must be able to
-- see the reference under which it is open — an authorization nobody on the project can read is
-- an authorization nobody can be held to. It names no person and carries no personal datum.
--
-- **Writing is `security.manage`**, carried in as `app.security_manage` the way every other
-- permission reaches a policy (SECURITY.md §5). It is a tenant permission held by OWNER and ADMIN,
-- and it is reused rather than minted because recording the outcome of a privacy review is exactly
-- the organisation-level act that key already governs. A COORDINATOR cannot authorize their own
-- project to start interviewing households, and that is the point of the split.
------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.can_manage_security() RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, app, pg_temp
AS $$ SELECT coalesce(current_setting('app.security_manage', true), 'off') = 'on' $$;
--> statement-breakpoint

ALTER TABLE app.personal_capture_authorization ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.personal_capture_authorization FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY personal_capture_authorization_select
  ON app.personal_capture_authorization FOR SELECT TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id));
--> statement-breakpoint
CREATE POLICY personal_capture_authorization_insert
  ON app.personal_capture_authorization FOR INSERT TO eia_app
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.can_manage_security()
         AND recorded_by_user_id = app.current_user_id());
--> statement-breakpoint

ALTER TABLE app.personal_capture_authorization_revocation ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.personal_capture_authorization_revocation FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The project conjunct is stated here as well as on the parent rather than delegated: a reader of
-- this file should not have to follow a chain to learn which project a revocation answers for.
CREATE POLICY personal_capture_authorization_revocation_select
  ON app.personal_capture_authorization_revocation FOR SELECT TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id));
--> statement-breakpoint
CREATE POLICY personal_capture_authorization_revocation_insert
  ON app.personal_capture_authorization_revocation FOR INSERT TO eia_app
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.can_manage_security()
         AND revoked_by_user_id = app.current_user_id()
         AND EXISTS (SELECT 1 FROM app.personal_capture_authorization a
                      WHERE a.tenant_id = personal_capture_authorization_revocation.tenant_id
                        AND a.id = personal_capture_authorization_revocation.authorization_id
                        AND a.project_id = personal_capture_authorization_revocation.project_id));
--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 4 · append-only, by grant and by trigger
--
-- Migration 0002's `ALTER DEFAULT PRIVILEGES` grants full DML on every new table in `app`, so the
-- explicit REVOKE below is the load-bearing half; the triggers cover the owning role, which the
-- revoke does not reach.
--
-- An authorization that could be edited would let the study carry a reference nobody decided,
-- attributed to somebody who did not decide it — and would make it impossible to answer what the
-- authorization said on the day an interview was recorded.
------------------------------------------------------------------------------------------------
REVOKE UPDATE, DELETE ON app.personal_capture_authorization FROM eia_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON app.personal_capture_authorization_revocation FROM eia_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.personal_capture_authorization_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, app, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'personal_capture_authorization_append_only: an authorization is a permanent '
                  'record of a decision taken elsewhere; record it again, or revoke it, instead '
                  'of changing this one';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER personal_capture_authorization_no_update
  BEFORE UPDATE ON app.personal_capture_authorization
  FOR EACH ROW EXECUTE FUNCTION app.personal_capture_authorization_append_only();
--> statement-breakpoint
CREATE TRIGGER personal_capture_authorization_no_delete
  BEFORE DELETE ON app.personal_capture_authorization
  FOR EACH ROW EXECUTE FUNCTION app.personal_capture_authorization_append_only();
--> statement-breakpoint
CREATE TRIGGER personal_capture_authorization_revocation_no_update
  BEFORE UPDATE ON app.personal_capture_authorization_revocation
  FOR EACH ROW EXECUTE FUNCTION app.personal_capture_authorization_append_only();
--> statement-breakpoint
CREATE TRIGGER personal_capture_authorization_revocation_no_delete
  BEFORE DELETE ON app.personal_capture_authorization_revocation
  FOR EACH ROW EXECUTE FUNCTION app.personal_capture_authorization_append_only();
