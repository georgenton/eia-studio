-- 0067 · a person may capture, for one operation, for a while (ADR-043).
--
-- Hand-written, because every line below is either a grant, a policy, a trigger or a privileged
-- helper, and those are reviewed SQL rather than a schema diff (ADR-013).
--
-- ## The question this answers
--
-- A *Gestor de información* loads a project's cartography and its corpus and reads nobody's
-- answers (ADR-030). Sometimes coordination needs that same person to capture a questionnaire
-- themselves — one operation, a few instruments, a few weeks. The alternatives were both wrong:
-- widening `PROJECT_DATA_MANAGER` would hand every data manager of every project a capture right
-- nobody asked for, and giving the person a second identity would detach the work from who did it.
--
-- So the authorization is a **row about one person and one operation**, and nothing about any role
-- changes.
--
-- ## Three tables, because there are three statements
--
--   `capture_authorization`              — coordination authorized this person, for this operation,
--                                          between these two instants, for this reason.
--   `capture_authorization_instrument`   — and for these questionnaire versions, named one by one.
--   `capture_authorization_revocation`   — and then coordination took it back, on this date, for
--                                          this reason.
--
-- All three are **append-only**: `REVOKE UPDATE, DELETE` *and* a trigger, the shape
-- `specialist_review` uses (migration 0019). The revoke is the load-bearing half: migration 0002
-- set `ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT SELECT, INSERT, UPDATE, DELETE`, so a new
-- table in this schema arrives with full DML and a narrower `GRANT` beside it changes nothing.
--
-- A decision that could be edited afterwards is the failure this is built against: the whole
-- purpose of the row is to say, later, *who allowed this, when, and until when*. A renewal is a
-- second grant; a change of mind is a revocation; neither rewrites the first.
--
-- ## What "operativo" is, and the kind that has no campaign
--
-- The first kind is an existing concept rather than a new column: `survey_campaign`. The product
-- already calls it that on screen (*Operativo actual*, *Operativo anterior*), a campaign is what a
-- parcel capture belongs to, and one project runs several at once — one per instrument (TD-143).
--
-- The second kind has no row to point at. Since migration 0066 a response may be anchored to a
-- `field_loose_capture` instead of an assignment: an interview at an assembly held **before the
-- cartography arrives**, where there is no active campaign, no parcel, no geometry and no
-- assignment. An authorization that required a campaign would be uncallable for precisely the case
-- it was asked for — so the second kind is a **jornada the coordinator names**, in words.
--
-- A label and not a foreign key, deliberately, and for 0066's own reason: a road written by hand
-- does not make a real road appear. Minting a `survey_campaign` row to hold the pointer would be
-- the same mistake as minting a parcel — it would show up in campaign progress, in the active
-- campaign trigger and in tabulation as an operation nobody opened.
--
-- `num_nonnulls(operation_campaign_id, operation_label) = 1`: exactly one, never both, never
-- neither. *An authorization always names an operation* therefore stays true, and now admits the
-- operation that has no campaign.
--
-- **What stops a standing capture right is not the pointer; it is the window.** `valid_until` is
-- NOT NULL, so no authorization is open-ended, and that is the guard — asserted by its own test
-- rather than left to be inferred from a column that turned out to be nullable.
--
-- A **socialization event** is deliberately not an operation here, in either kind. Being charged
-- with an assembly is a different fact, recorded on the invitation, and it neither needs nor
-- implies authorization to capture anybody's questionnaire. A jornada label may well *describe* an
-- assembly; the two remain different rows, and the surface says so in words.
--
-- ## What this migration does not do
--
-- It grants nobody anything, and it changes no existing policy. The helper
-- `app.has_capture_authorization` is published for the policies that will consult it; until a
-- policy or a use-case calls it, an authorization row is a record and not an effect (TD-152).

------------------------------------------------------------------------------------------------
-- 1 · the grant
------------------------------------------------------------------------------------------------
CREATE TABLE app.capture_authorization (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL,
  /*
   * The authorized person, as a **project membership** rather than a user id.
   *
   * The same choice `field_assignment.assignee_membership_id` makes, for the same reason: an
   * authorization to capture in a project cannot outlive the membership that justifies it, so
   * suspending the membership suspends the authorization without a second write. A tenant
   * membership would have been wrong — it says the person works at the firm, not that they work
   * on this study.
   *
   * `subject_user_id` is denormalised beside it so a policy and the helper can compare two
   * columns instead of running a membership subquery inside a policy evaluated on the membership
   * tables. A trigger below keeps the two in step.
   */
  subject_membership_id uuid NOT NULL,
  subject_user_id uuid NOT NULL,
  /*
   * The operation, in exactly one of its two kinds (see the note above).
   *
   * `operation_campaign_id` — a parcel operation: the campaign the capture belongs to.
   * `operation_label`       — a jornada the coordinator names, for a capture that has no campaign
   *                           to belong to (migration 0066's loose capture).
   */
  operation_campaign_id uuid,
  operation_label text,
  valid_from timestamptz NOT NULL,
  /*
   * NOT NULL, and this is the column that prevents a standing capture right. An open-ended
   * authorization is the thing that was refused; the operation pointer narrows *what* may be
   * captured, the window decides *for how long*, and only the second can be left out by accident.
   */
  valid_until timestamptz NOT NULL,
  /** Why coordination authorized it, in their own words. Kept for ever, attributed. */
  reason text NOT NULL,
  granted_by_user_id uuid NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT capture_authorization_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT capture_authorization_project_fk
    FOREIGN KEY (tenant_id, project_id) REFERENCES app.project (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT capture_authorization_subject_fk
    FOREIGN KEY (tenant_id, subject_membership_id)
    REFERENCES app.project_membership (tenant_id, id),
  CONSTRAINT capture_authorization_subject_user_fk
    FOREIGN KEY (subject_user_id) REFERENCES app."user" (id),
  CONSTRAINT capture_authorization_campaign_fk
    FOREIGN KEY (tenant_id, operation_campaign_id)
    REFERENCES app.survey_campaign (tenant_id, id),
  CONSTRAINT capture_authorization_granted_by_fk
    FOREIGN KEY (granted_by_user_id) REFERENCES app."user" (id),
  /* A window with no duration authorizes nothing and would read as a clerical slip. */
  CONSTRAINT capture_authorization_window CHECK (valid_until > valid_from),
  /*
   * Exactly one kind of operation. Never both — that would be two authorizations written as one,
   * and a reader could not say which the person was given. Never neither — that would be the
   * standing right.
   */
  CONSTRAINT capture_authorization_one_operation
    CHECK (num_nonnulls(operation_campaign_id, operation_label) = 1),
  /*
   * And a label somebody can recognise. `''` is not null, so without this the empty string would
   * satisfy the constraint above and the row would name an operation in form only. Bounded, too:
   * this is a jornada's name, not a place to retype the reason.
   */
  CONSTRAINT capture_authorization_operation_label_shape
    CHECK (operation_label IS NULL OR (length(btrim(operation_label)) >= 4
                                       AND length(operation_label) <= 120)),
  /*
   * Twelve characters is not a quality bar; it stops "ok" and "sí" from standing as the recorded
   * reason somebody was authorized to capture a study's data. The same threshold, for the same
   * reason, as `specialist_review_justification_present`.
   */
  CONSTRAINT capture_authorization_reason_present CHECK (length(btrim(reason)) >= 12)
);
--> statement-breakpoint
CREATE INDEX capture_authorization_subject_idx
  ON app.capture_authorization (tenant_id, project_id, subject_user_id, valid_until);
--> statement-breakpoint
CREATE INDEX capture_authorization_operation_idx
  ON app.capture_authorization (tenant_id, project_id, operation_campaign_id, operation_label);
--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 2 · the instruments it covers, named one by one
--
-- An allowlist and never a wildcard. "Every questionnaire of this project" would be a different
-- authorization from the one coordination gave, and a questionnaire published next month would
-- join it silently. Both the template and the version are stored: the version is what an answer
-- points at, and the template is what a person reads the authorization as.
------------------------------------------------------------------------------------------------
CREATE TABLE app.capture_authorization_instrument (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL,
  authorization_id uuid NOT NULL,
  template_id uuid NOT NULL,
  survey_version_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT capture_authorization_instrument_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT capture_authorization_instrument_unique
    UNIQUE (tenant_id, authorization_id, survey_version_id),
  CONSTRAINT capture_authorization_instrument_project_fk
    FOREIGN KEY (tenant_id, project_id) REFERENCES app.project (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT capture_authorization_instrument_authorization_fk
    FOREIGN KEY (tenant_id, authorization_id)
    REFERENCES app.capture_authorization (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT capture_authorization_instrument_template_fk
    FOREIGN KEY (tenant_id, template_id) REFERENCES app.survey_template (tenant_id, id),
  CONSTRAINT capture_authorization_instrument_version_fk
    FOREIGN KEY (tenant_id, survey_version_id) REFERENCES app.survey_version (tenant_id, id)
);
--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 3 · the revocation
--
-- One per authorization, by unique constraint: revoking twice is not a second fact. It takes
-- effect **the moment the row exists** — the helper below asks whether one exists and never
-- compares `revoked_at` to the clock, so a revocation is never scheduled, never retroactive, and
-- never missed by a transaction that happened to start first.
------------------------------------------------------------------------------------------------
CREATE TABLE app.capture_authorization_revocation (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL,
  authorization_id uuid NOT NULL,
  reason text NOT NULL,
  revoked_by_user_id uuid NOT NULL,
  revoked_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT capture_authorization_revocation_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT capture_authorization_revocation_once UNIQUE (tenant_id, authorization_id),
  CONSTRAINT capture_authorization_revocation_project_fk
    FOREIGN KEY (tenant_id, project_id) REFERENCES app.project (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT capture_authorization_revocation_authorization_fk
    FOREIGN KEY (tenant_id, authorization_id)
    REFERENCES app.capture_authorization (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT capture_authorization_revocation_user_fk
    FOREIGN KEY (revoked_by_user_id) REFERENCES app."user" (id),
  CONSTRAINT capture_authorization_revocation_reason_present
    CHECK (length(btrim(reason)) >= 12)
);
--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 4 · grants: insert and select, never update, never delete
------------------------------------------------------------------------------------------------
GRANT SELECT, INSERT ON app.capture_authorization TO eia_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON app.capture_authorization FROM eia_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON app.capture_authorization_instrument TO eia_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON app.capture_authorization_instrument FROM eia_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON app.capture_authorization_revocation TO eia_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON app.capture_authorization_revocation FROM eia_app;
--> statement-breakpoint
-- The privileged policy owner reads these three inside `app.has_capture_authorization`.
GRANT SELECT ON
  app.capture_authorization,
  app.capture_authorization_instrument,
  app.capture_authorization_revocation
TO eia_policy;
--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 5 · row level security
--
-- The predicate is `field_assignment`'s, not `quality_finding`'s, and the difference is the point.
-- An authorization names **one person and their work**, so project access alone is not enough:
-- *this row is mine, or I hold `field.read`* (`app.can_read_field_workflow`, migration 0059). A
-- `FIELD_TECHNICIAN` therefore sees their own authorization and no one else's, exactly as they see
-- their own assignments; a coordinator, a data manager and a GIS specialist see the project's.
--
-- Writing is narrower still. There is no `FOR ALL` policy anywhere here — UPDATE and DELETE have
-- no grant *and* no policy *and* a trigger — and the INSERT branch requires
-- `app.can_read_field_workflow()` *and* that the row is attributed to the caller. A technician
-- cannot author an authorization for themselves, and nobody can author one in somebody else's
-- name. Which **permission** may grant one is decided in the use-case (`field.campaigns.manage`);
-- RLS cannot see a permission, and this is the floor beneath it.
------------------------------------------------------------------------------------------------
ALTER TABLE app.capture_authorization ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.capture_authorization FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY capture_authorization_select ON app.capture_authorization FOR SELECT TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND (subject_user_id = app.current_user_id() OR app.can_read_field_workflow()));
--> statement-breakpoint
CREATE POLICY capture_authorization_insert ON app.capture_authorization FOR INSERT TO eia_app
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND app.can_read_field_workflow()
         AND granted_by_user_id = app.current_user_id());
--> statement-breakpoint

ALTER TABLE app.capture_authorization_instrument ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.capture_authorization_instrument FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The project conjunct is stated here as well as on the parent, rather than delegated: the
-- allowlist is where a widening would hide, and a reader of this file should not have to follow a
-- chain to learn which project it answers for.
CREATE POLICY capture_authorization_instrument_select
  ON app.capture_authorization_instrument FOR SELECT TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND EXISTS (SELECT 1 FROM app.capture_authorization a
                      WHERE a.tenant_id = capture_authorization_instrument.tenant_id
                        AND a.id = capture_authorization_instrument.authorization_id));
--> statement-breakpoint
CREATE POLICY capture_authorization_instrument_insert
  ON app.capture_authorization_instrument FOR INSERT TO eia_app
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND app.can_read_field_workflow()
         AND EXISTS (SELECT 1 FROM app.capture_authorization a
                      WHERE a.tenant_id = capture_authorization_instrument.tenant_id
                        AND a.id = capture_authorization_instrument.authorization_id
                        AND a.project_id = capture_authorization_instrument.project_id));
--> statement-breakpoint

ALTER TABLE app.capture_authorization_revocation ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.capture_authorization_revocation FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY capture_authorization_revocation_select
  ON app.capture_authorization_revocation FOR SELECT TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND EXISTS (SELECT 1 FROM app.capture_authorization a
                      WHERE a.tenant_id = capture_authorization_revocation.tenant_id
                        AND a.id = capture_authorization_revocation.authorization_id));
--> statement-breakpoint
CREATE POLICY capture_authorization_revocation_insert
  ON app.capture_authorization_revocation FOR INSERT TO eia_app
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND app.can_read_field_workflow()
         AND revoked_by_user_id = app.current_user_id()
         AND EXISTS (SELECT 1 FROM app.capture_authorization a
                      WHERE a.tenant_id = capture_authorization_revocation.tenant_id
                        AND a.id = capture_authorization_revocation.authorization_id
                        AND a.project_id = capture_authorization_revocation.project_id));
--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 6 · append-only, by trigger as well as by grant
--
-- `search_path` follows migration 0004's contract: `pg_catalog` first so a shadowed built-in
-- cannot be substituted, no `public`, `pg_temp` last.
------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.capture_authorization_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, app, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'capture_authorization_append_only: an authorization decision is a permanent '
                  'record; grant again, or revoke, instead of changing this one';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER capture_authorization_no_update BEFORE UPDATE ON app.capture_authorization
  FOR EACH ROW EXECUTE FUNCTION app.capture_authorization_append_only();
--> statement-breakpoint
CREATE TRIGGER capture_authorization_no_delete BEFORE DELETE ON app.capture_authorization
  FOR EACH ROW EXECUTE FUNCTION app.capture_authorization_append_only();
--> statement-breakpoint
CREATE TRIGGER capture_authorization_instrument_no_update
  BEFORE UPDATE ON app.capture_authorization_instrument
  FOR EACH ROW EXECUTE FUNCTION app.capture_authorization_append_only();
--> statement-breakpoint
CREATE TRIGGER capture_authorization_instrument_no_delete
  BEFORE DELETE ON app.capture_authorization_instrument
  FOR EACH ROW EXECUTE FUNCTION app.capture_authorization_append_only();
--> statement-breakpoint
CREATE TRIGGER capture_authorization_revocation_no_update
  BEFORE UPDATE ON app.capture_authorization_revocation
  FOR EACH ROW EXECUTE FUNCTION app.capture_authorization_append_only();
--> statement-breakpoint
CREATE TRIGGER capture_authorization_revocation_no_delete
  BEFORE DELETE ON app.capture_authorization_revocation
  FOR EACH ROW EXECUTE FUNCTION app.capture_authorization_append_only();
--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 7 · the denormalised user is the membership's user, and the membership is this project's
--
-- `subject_user_id` exists so policies and the helper can compare two columns. A row where it
-- disagrees with the membership would authorize the wrong person while every FK still held, so
-- the database checks it rather than trusting the layer that wrote it.
--
-- SECURITY DEFINER because `eia_policy` already holds SELECT on the two membership tables and the
-- caller may legitimately not see the row it is about. It returns nothing and takes nothing: it
-- either allows the insert or refuses it.
------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.capture_authorization_subject_consistent() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM app.project_membership pm
      JOIN app.tenant_membership tm
        ON tm.tenant_id = pm.tenant_id AND tm.id = pm.tenant_membership_id
     WHERE pm.tenant_id = NEW.tenant_id
       AND pm.id = NEW.subject_membership_id
       AND pm.project_id = NEW.project_id
       AND tm.user_id = NEW.subject_user_id
  ) THEN
    RAISE EXCEPTION 'capture_authorization_subject: the membership named is not a membership of '
                    'this project held by the person named';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER capture_authorization_subject_consistent
  BEFORE INSERT ON app.capture_authorization
  FOR EACH ROW EXECUTE FUNCTION app.capture_authorization_subject_consistent();
--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 8 · the published helper
--
-- **Signature (a contract other migrations call):**
--
--   app.has_capture_authorization(p_tenant uuid, p_project uuid, p_campaign uuid,
--                                 p_survey_version uuid) RETURNS boolean
--
-- Four identifiers in, one boolean out. It takes **no content** — no text, no payload, no row —
-- and it answers exactly one question: *may the person this transaction is acting as capture this
-- questionnaire version, in this operation, right now?*
--
-- **`p_campaign` is nullable, and NULL is not a wildcard.** A loose capture (migration 0066) has
-- no campaign reachable from it at all, so the caller has nothing to pass; NULL therefore means
-- *the operation with no campaign* and matches **only** an authorization of the jornada kind. A
-- campaign authorization asked with NULL is false, and a jornada authorization asked with a
-- campaign is false. Both are asserted as negative controls: a NULL that quietly matched every
-- campaign would turn one operation's authorization into the standing right this design refuses.
--
-- It reads the acting user from `app.current_user_id()` rather than taking it as a parameter,
-- which is migration 0004's contract for a privileged helper: a caller who could name the user
-- could name somebody else's.
--
-- SECURITY DEFINER and owned by `eia_policy` because it reads `project_membership` and
-- `tenant_membership`, and because a policy on a capture table must be able to consult it without
-- the caller needing to see the authorization row itself.
--
-- Five conditions, and each one is a way this can be false:
--
--   1. the authorization is this tenant's, this project's and this operation's — the campaign
--      named, or the jornada kind when no campaign is named;
--   2. the version is on its allowlist;
--   3. the acting user is its subject;
--   4. now() is inside its window;
--   5. no revocation row exists — immediately, with no clock comparison (see §3);
--
-- and one more that is easy to forget: the project membership that justifies it, and the tenant
-- membership behind that, are **both still active**. A suspended person's authorization stops
-- working without anybody having to revoke it.
------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.has_capture_authorization(
  p_tenant uuid,
  p_project uuid,
  p_campaign uuid,
  p_survey_version uuid
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, app, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM app.capture_authorization ca
      JOIN app.capture_authorization_instrument cai
        ON cai.tenant_id = ca.tenant_id AND cai.authorization_id = ca.id
      JOIN app.project_membership pm
        ON pm.tenant_id = ca.tenant_id AND pm.id = ca.subject_membership_id
      JOIN app.tenant_membership tm
        ON tm.tenant_id = pm.tenant_id AND tm.id = pm.tenant_membership_id
     WHERE ca.tenant_id = p_tenant
       AND ca.project_id = p_project
       /*
        * One operation, in whichever kind the row carries. Written as two explicit branches
        * rather than as `ca.operation_campaign_id IS NOT DISTINCT FROM p_campaign`, which would
        * read the same for the campaign case and then silently admit *any* jornada row — and
        * also any row whose label was null, if the CHECK above were ever relaxed.
        */
       AND (
         (p_campaign IS NOT NULL AND ca.operation_campaign_id = p_campaign)
         OR
         (p_campaign IS NULL AND ca.operation_label IS NOT NULL)
       )
       AND cai.survey_version_id = p_survey_version
       AND ca.subject_user_id = app.current_user_id()
       AND ca.valid_from <= now()
       AND ca.valid_until > now()
       AND pm.project_id = p_project
       AND pm.status = 'active'
       AND tm.status = 'active'
       AND tm.user_id = ca.subject_user_id
       AND NOT EXISTS (
         SELECT 1
           FROM app.capture_authorization_revocation r
          WHERE r.tenant_id = ca.tenant_id
            AND r.authorization_id = ca.id
       )
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.has_capture_authorization(uuid, uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.has_capture_authorization(uuid, uuid, uuid, uuid) TO eia_app;
--> statement-breakpoint

------------------------------------------------------------------------------------------------
-- 9 · the functions belong to the policy owner, like every other one in this schema
------------------------------------------------------------------------------------------------
ALTER FUNCTION app.capture_authorization_append_only() OWNER TO eia_policy;
--> statement-breakpoint
ALTER FUNCTION app.capture_authorization_subject_consistent() OWNER TO eia_policy;
--> statement-breakpoint
ALTER FUNCTION app.has_capture_authorization(uuid, uuid, uuid, uuid) OWNER TO eia_policy;
