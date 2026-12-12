-- The order of a project's instruments is the server's, and it is explicit.
--
-- ---------------------------------------------------------------------------------------------
-- The defect
--
-- Every surface that lists a project's questionnaires ordered them by `survey_template.name`, and
-- the device kept the order the Field Pack arrived in — which was that same alphabetical order.
-- For the delivery this product was built around, alphabetical is *Levantamiento de áreas
-- afectadas*, *Precio comercial*, *Servicios ecosistémicos* by key and *Precio* before
-- *Levantamiento* by name, so the web and the phone disagreed about which sheet comes first and
-- neither matched the order the sheets are printed and filled in.
--
-- Inside one parcel's card it was worse than alphabetical: *Mi trabajo* orders assignments by
-- status, chainage and parcel code, and three sheets of one parcel tie on all three. The order was
-- whatever the plan returned.
--
-- The fix is not a list of names in the product's code — a product that knows which three sheets a
-- consultancy delivered is a product with one client in it (CLAUDE.md rule 3). It is a number the
-- *delivery* declares and the server stores.
--
-- `delivery_ordinal` is NULL for every template that exists today, and NULL sorts last behind the
-- old alphabetical order, so nothing a project already shows changes until something declares a
-- position. The official import declares one, from the document's place in the delivered
-- specification (ADR-048).
--
-- The unique index is the half that matters: two instruments of one project cannot both be «the
-- second one», so an order that is explicit is also an order that cannot be ambiguous.
-- ---------------------------------------------------------------------------------------------
ALTER TABLE app.survey_template
  ADD COLUMN delivery_ordinal smallint;
--> statement-breakpoint

ALTER TABLE app.survey_template
  ADD CONSTRAINT survey_template_delivery_ordinal_positive
  CHECK (delivery_ordinal IS NULL OR delivery_ordinal > 0);
--> statement-breakpoint

CREATE UNIQUE INDEX survey_template_delivery_ordinal_key
  ON app.survey_template (tenant_id, project_id, delivery_ordinal)
  WHERE delivery_ordinal IS NOT NULL;
--> statement-breakpoint

COMMENT ON COLUMN app.survey_template.delivery_ordinal IS
  'The instrument''s place in the delivery that declared it, 1-based. NULL means nothing has '
  'declared one and the instrument sorts after those that have, by name. Never derived from a '
  'name, a key or an id.';
