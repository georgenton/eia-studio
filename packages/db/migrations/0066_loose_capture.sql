CREATE TYPE "app"."loose_capture_link_kind" AS ENUM('ROAD', 'PARCEL');--> statement-breakpoint
ALTER TYPE "app"."field_sync_command_type" ADD VALUE 'loose.open';--> statement-breakpoint
ALTER TYPE "app"."field_sync_command_type" ADD VALUE 'loose.upsert_draft';--> statement-breakpoint
ALTER TYPE "app"."field_sync_command_type" ADD VALUE 'loose.submit';--> statement-breakpoint
ALTER TYPE "app"."field_sync_command_type" ADD VALUE 'loose.media.declare';--> statement-breakpoint
CREATE TABLE "app"."field_loose_capture" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"folio" text NOT NULL,
	"survey_version_id" uuid NOT NULL,
	"captured_by_user_id" uuid NOT NULL,
	"place_reference" text,
	"community_label" text,
	"suggested_road_label" text,
	"occurred_on" date,
	"notes" text,
	"provenance_id" uuid NOT NULL,
	"draft_edit_texts" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "field_loose_capture_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "field_loose_capture_folio_key" UNIQUE("tenant_id","project_id","folio")
);
--> statement-breakpoint
CREATE TABLE "app"."field_loose_capture_link" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"loose_capture_id" uuid NOT NULL,
	"link_kind" "app"."loose_capture_link_kind" NOT NULL,
	"parcel_id" uuid,
	"road_label" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"supersedes_link_id" uuid,
	"linked_by_user_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "field_loose_capture_link_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."survey_instance" DROP CONSTRAINT "survey_instance_assignment_version_key";--> statement-breakpoint
ALTER TABLE "app"."field_media" ALTER COLUMN "visit_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."field_media" ALTER COLUMN "assignment_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."survey_instance" ALTER COLUMN "assignment_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."field_media" ADD COLUMN "loose_capture_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."survey_instance" ADD COLUMN "loose_capture_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."field_loose_capture" ADD CONSTRAINT "field_loose_capture_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "app"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_loose_capture" ADD CONSTRAINT "field_loose_capture_version_fk" FOREIGN KEY ("tenant_id","survey_version_id") REFERENCES "app"."survey_version"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_loose_capture" ADD CONSTRAINT "field_loose_capture_provenance_fk" FOREIGN KEY ("tenant_id","provenance_id") REFERENCES "app"."provenance_record"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_loose_capture" ADD CONSTRAINT "field_loose_capture_author_fk" FOREIGN KEY ("captured_by_user_id") REFERENCES "app"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_loose_capture_link" ADD CONSTRAINT "field_loose_capture_link_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "app"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_loose_capture_link" ADD CONSTRAINT "field_loose_capture_link_capture_fk" FOREIGN KEY ("tenant_id","loose_capture_id") REFERENCES "app"."field_loose_capture"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_loose_capture_link" ADD CONSTRAINT "field_loose_capture_link_parcel_fk" FOREIGN KEY ("tenant_id","parcel_id") REFERENCES "app"."parcel"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_loose_capture_link" ADD CONSTRAINT "field_loose_capture_link_actor_fk" FOREIGN KEY ("linked_by_user_id") REFERENCES "app"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "field_loose_capture_author_idx" ON "app"."field_loose_capture" USING btree ("tenant_id","project_id","captured_by_user_id","created_at");--> statement-breakpoint
CREATE INDEX "field_loose_capture_link_capture_idx" ON "app"."field_loose_capture_link" USING btree ("tenant_id","loose_capture_id","linked_at");--> statement-breakpoint
ALTER TABLE "app"."survey_instance" ADD CONSTRAINT "survey_instance_loose_capture_fk" FOREIGN KEY ("tenant_id","loose_capture_id") REFERENCES "app"."field_loose_capture"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

/* ---------------------------------------------------------------------------------------------
 * Lo que Drizzle no sabe expresar, y una pieza que su generación deja caer
 * ------------------------------------------------------------------------------------------ */

-- `survey_instance.assignment_id` deja de ser obligatorio, y con él se cae la unicidad
-- `(assignment_id, survey_version_id)` que impedía dos fichas de un predio contra el mismo
-- cuestionario. La generación la elimina y **no pone nada en su lugar**, así que se restituye aquí
-- como índice parcial: una restricción UNIQUE no admite condición, un índice sí. Sin esto dos
-- capturas del mismo predio y versión volverían a ser posibles, que es lo contrario de lo que
-- este cambio busca.
CREATE UNIQUE INDEX "survey_instance_assignment_version_idx" ON "app"."survey_instance" USING btree ("tenant_id","assignment_id","survey_version_id") WHERE "assignment_id" IS NOT NULL;--> statement-breakpoint

-- Y su equivalente para la captura suelta: una captura, una respuesta. Un reintento encuentra la
-- fila que ya escribió en lugar de abrir una segunda entrevista.
CREATE UNIQUE INDEX "survey_instance_loose_capture_idx" ON "app"."survey_instance" USING btree ("tenant_id","loose_capture_id") WHERE "loose_capture_id" IS NOT NULL;--> statement-breakpoint

-- Exactamente un ancla. Un folio o una asignación, nunca los dos y nunca ninguno.
ALTER TABLE "app"."survey_instance" ADD CONSTRAINT "survey_instance_single_anchor" CHECK (num_nonnulls("assignment_id", "loose_capture_id") = 1);--> statement-breakpoint

-- Una entrevista suelta **jamás acredita una visita**. No es una regla de pantalla: no hay dónde
-- poner la visita, y el CHECK lo dice por si alguien lo intentara con SQL.
ALTER TABLE "app"."survey_instance" ADD CONSTRAINT "survey_instance_loose_has_no_visit" CHECK ("loose_capture_id" IS NULL OR "visit_id" IS NULL);--> statement-breakpoint

ALTER TABLE "app"."field_loose_capture" ADD CONSTRAINT "field_loose_capture_folio_present" CHECK (btrim("folio") <> '' AND length("folio") <= 24);--> statement-breakpoint

-- El vínculo: su clase decide qué columna puede estar llena. PARCEL exige el predio; ROAD exige
-- que no lo haya, porque una entrevista comunitaria vinculada sólo a su vía es un estado final
-- legítimo y no una ficha predial a medio llenar.
ALTER TABLE "app"."field_loose_capture_link" ADD CONSTRAINT "field_loose_capture_link_kind_matches" CHECK (
       ("link_kind" = 'PARCEL' AND "parcel_id" IS NOT NULL)
    OR ("link_kind" = 'ROAD'   AND "parcel_id" IS NULL)
);--> statement-breakpoint
ALTER TABLE "app"."field_loose_capture_link" ADD CONSTRAINT "field_loose_capture_link_reason_present" CHECK (length(btrim("reason")) >= 4);--> statement-breakpoint
ALTER TABLE "app"."field_loose_capture_link" ADD CONSTRAINT "field_loose_capture_link_not_self" CHECK ("supersedes_link_id" IS NULL OR "supersedes_link_id" <> "id");--> statement-breakpoint
ALTER TABLE "app"."field_loose_capture_link" ADD CONSTRAINT "field_loose_capture_link_supersedes_fk" FOREIGN KEY ("tenant_id","supersedes_link_id") REFERENCES "app"."field_loose_capture_link"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- Un destino vigente a la vez. Corregir uno equivocado es una fila nueva que supersede a la
-- anterior, nunca un UPDATE, así que la condición excluye las ya superadas.
CREATE UNIQUE INDEX "field_loose_capture_one_primary_idx" ON "app"."field_loose_capture_link" USING btree ("tenant_id","loose_capture_id") WHERE "is_primary" AND "supersedes_link_id" IS NULL;--> statement-breakpoint

-- La fotografía cuelga del folio (ADR-032). Lo que NO hace falta cambiar, y conviene decirlo
-- porque se comprobó antes de escribir nada: las políticas de `field_media` se apoyan en
-- `captured_by_user_id`, nunca en la asignación ni en la visita, así que el aislamiento ya tolera
-- esta fila sin tocar una política. El `select` admite la propia o cualquiera con permiso de leer
-- respuestas ajenas; el `insert` no tiene esa escape. Ambos siguen valiendo tal cual.
ALTER TABLE "app"."field_media" ADD CONSTRAINT "field_media_single_anchor" CHECK (
       ("visit_id" IS NOT NULL AND "assignment_id" IS NOT NULL AND "loose_capture_id" IS NULL)
    OR ("loose_capture_id" IS NOT NULL AND "visit_id" IS NULL AND "assignment_id" IS NULL)
);--> statement-breakpoint

-- La deduplicación por identificador local es lo que impide que un reintento suba dos veces la
-- misma fotografía. Era un UNIQUE sobre (tenant, visit_id, local_id); con visit_id nulo dejaría
-- de ser único, así que pasa a índice parcial y gana su gemelo para el folio.
ALTER TABLE "app"."field_media" DROP CONSTRAINT IF EXISTS "field_media_local_key";--> statement-breakpoint
CREATE UNIQUE INDEX "field_media_visit_local_idx" ON "app"."field_media" USING btree ("tenant_id","visit_id","local_id") WHERE "visit_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "field_media_loose_local_idx" ON "app"."field_media" USING btree ("tenant_id","loose_capture_id","local_id") WHERE "loose_capture_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "field_media_loose_capture_idx" ON "app"."field_media" USING btree ("tenant_id","loose_capture_id");
--> statement-breakpoint

/* ---------------------------------------------------------------------------------------------
 * Aislamiento
 * ------------------------------------------------------------------------------------------ */

-- Privilegios primero, y con REVOKE explícito: la migración 0002 dejó ALTER DEFAULT PRIVILEGES
-- concediendo SELECT, INSERT, UPDATE, DELETE a toda tabla nueva de `app`, así que un GRANT más
-- estrecho al lado no quita nada. Sólo el REVOKE lo hace.
GRANT SELECT, INSERT, UPDATE ON app.field_loose_capture TO eia_app;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON app.field_loose_capture FROM eia_app;--> statement-breakpoint
GRANT SELECT, INSERT ON app.field_loose_capture_link TO eia_app;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON app.field_loose_capture_link FROM eia_app;--> statement-breakpoint

ALTER TABLE app.field_loose_capture ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE app.field_loose_capture FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE app.field_loose_capture_link ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE app.field_loose_capture_link FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Leer: la propia, o cualquiera si se tiene permiso para leer respuestas ajenas. Es la misma
-- puerta que `survey_instance`, porque una entrevista de asamblea es tan de alguien como una
-- ficha predial.
CREATE POLICY field_loose_capture_select ON app.field_loose_capture FOR SELECT TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND (captured_by_user_id = app.current_user_id() OR app.can_read_field_responses()));--> statement-breakpoint

-- Escribir: sólo en nombre propio, sin la escape de `can_read_field_responses`. Poder leer lo que
-- hicieron otros no es poder declarar en su nombre — es la misma asimetría que field_media.
CREATE POLICY field_loose_capture_insert ON app.field_loose_capture FOR INSERT TO eia_app
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND captured_by_user_id = app.current_user_id());--> statement-breakpoint

CREATE POLICY field_loose_capture_update ON app.field_loose_capture FOR UPDATE TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND captured_by_user_id = app.current_user_id())
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND captured_by_user_id = app.current_user_id());--> statement-breakpoint

-- El vínculo hereda la visibilidad de su captura, dicho con un EXISTS para que la política de la
-- captura se aplique de verdad y no por suposición.
CREATE POLICY field_loose_capture_link_select ON app.field_loose_capture_link FOR SELECT TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND EXISTS (SELECT 1 FROM app.field_loose_capture c
                      WHERE c.tenant_id = field_loose_capture_link.tenant_id
                        AND c.id = field_loose_capture_link.loose_capture_id));--> statement-breakpoint

-- Vincular es un acto de coordinación sobre el trabajo de otra persona, así que aquí la escape SÍ
-- vale: quien puede leer la entrevista puede decidir su destino. El autor puede proponer sobre la
-- suya. Lo que ninguna de las dos cosas hace es cambiar el autor o el lugar original.
CREATE POLICY field_loose_capture_link_insert ON app.field_loose_capture_link FOR INSERT TO eia_app
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND linked_by_user_id = app.current_user_id()
         AND EXISTS (SELECT 1 FROM app.field_loose_capture c
                      WHERE c.tenant_id = field_loose_capture_link.tenant_id
                        AND c.id = field_loose_capture_link.loose_capture_id));--> statement-breakpoint

-- El REVOKE no alcanza al dueño del esquema; el disparador sí.
CREATE OR REPLACE FUNCTION app.field_loose_capture_link_immutable() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'app.field_loose_capture_link is append-only: supersede the link, do not rewrite it';
END;
$$;--> statement-breakpoint
CREATE TRIGGER field_loose_capture_link_no_update BEFORE UPDATE ON app.field_loose_capture_link
  FOR EACH ROW EXECUTE FUNCTION app.field_loose_capture_link_immutable();--> statement-breakpoint
CREATE TRIGGER field_loose_capture_link_no_delete BEFORE DELETE ON app.field_loose_capture_link
  FOR EACH ROW EXECUTE FUNCTION app.field_loose_capture_link_immutable();--> statement-breakpoint

-- Y en la captura, la identidad y la autoría no se editan aunque el borrador sí. Lo que un técnico
-- puede corregir mientras levanta es dónde estaba y a qué comunidad convocó; no de quién es la
-- entrevista, ni qué formulario respondió, ni qué folio leyó en voz alta.
CREATE OR REPLACE FUNCTION app.field_loose_capture_identity_frozen() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.id <> OLD.id
     OR NEW.tenant_id <> OLD.tenant_id
     OR NEW.project_id <> OLD.project_id
     OR NEW.folio <> OLD.folio
     OR NEW.survey_version_id <> OLD.survey_version_id
     OR NEW.captured_by_user_id <> OLD.captured_by_user_id
     OR NEW.provenance_id <> OLD.provenance_id
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'app.field_loose_capture: identity and authorship are frozen; only the field notes may change';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER field_loose_capture_identity_frozen BEFORE UPDATE ON app.field_loose_capture
  FOR EACH ROW EXECUTE FUNCTION app.field_loose_capture_identity_frozen();
