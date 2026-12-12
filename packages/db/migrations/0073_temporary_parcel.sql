-- Un predio que la cartografía todavía no tiene, declarado por quien lo encontró.
--
-- El técnico llega a una casa del corredor y el predio no está en la cartografía entregada: una
-- omisión, una partición, una herencia, una entrega que llegó por etapas (ADR-045). No puede
-- inventar un número catastral, no puede escribir `0` ni `999`, y no puede esperar, porque el hogar
-- está delante de él hoy. Declara un **predio temporal**: un marcador con folio legible, lo que
-- pueda decir de dónde está, y nada más.
--
-- Lo que **no** es, por construcción:
--
--   * No es un predio. No hay columna de código catastral y no hay camino que escriba uno. Crear
--     diez temporales deja el proyecto con exactamente los predios oficiales que tenía, y la prueba
--     de aceptación los cuenta.
--   * No es una geometría. No se exige polígono y no se inventa ninguno. El punto es *dónde estuvo
--     el técnico*, opcional, con el mismo vocabulario de `field_visit` —incluido por qué no hay
--     punto cuando no lo hay— y jamás la dirección de un hogar. Una sugerencia por GPS no decide
--     nada (ADR-050 §4).
--   * No es una persona. El mismo vocabulario cerrado que una captura suelta: un lugar y una
--     comunidad. Ni nombre, ni cédula, ni teléfono, ni coordenada de un domicilio.
--   * No es una decisión. Si corresponde a un predio que ya existe, si tiene que llegar en la
--     próxima entrega cartográfica, o si es un duplicado, lo resuelve alguien de Cartografía y
--     queda escrito como fila que sólo se agrega. **Nada aquí crea el predio 171.**
--
-- Dos tablas: el marcador, editable por su autor mientras lo levanta; y la decisión, que no se
-- edita nunca. El estado se **deriva** de la última decisión y no se guarda, para que no haya dos
-- respuestas a la misma pregunta.
--
-- ADR-051.
-- ---------------------------------------------------------------------------------------------

CREATE TYPE "app"."temporary_parcel_decision" AS ENUM('MATCHES_EXISTING_PARCEL', 'AWAITS_NEW_CARTOGRAPHY', 'DISMISSED');--> statement-breakpoint

CREATE TABLE "app"."field_temporary_parcel" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"folio" text NOT NULL,
	"declared_by_user_id" uuid NOT NULL,
	"place_reference" text,
	"community_label" text,
	"suggested_road_label" text,
	"neighbour_reference" text,
	"declared_on" date,
	"notes" text,
	"location" geometry(Point, 4326),
	"location_accuracy_m" numeric(10, 1),
	"location_captured_at" timestamp with time zone,
	"location_outcome" "app"."field_location_outcome" DEFAULT 'not_attempted' NOT NULL,
	"provenance_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "field_temporary_parcel_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "field_temporary_parcel_folio_key" UNIQUE("tenant_id","project_id","folio")
);--> statement-breakpoint

CREATE TABLE "app"."field_temporary_parcel_decision" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"temporary_parcel_id" uuid NOT NULL,
	"decision" "app"."temporary_parcel_decision" NOT NULL,
	"parcel_id" uuid,
	"justification" text NOT NULL,
	"decided_by_user_id" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "field_temporary_parcel_decision_tenant_id_id_key" UNIQUE("tenant_id","id")
);--> statement-breakpoint

ALTER TABLE "app"."field_temporary_parcel" ADD CONSTRAINT "field_temporary_parcel_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "app"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_temporary_parcel" ADD CONSTRAINT "field_temporary_parcel_provenance_fk" FOREIGN KEY ("tenant_id","provenance_id") REFERENCES "app"."provenance_record"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_temporary_parcel" ADD CONSTRAINT "field_temporary_parcel_author_fk" FOREIGN KEY ("declared_by_user_id") REFERENCES "app"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_temporary_parcel_decision" ADD CONSTRAINT "field_temporary_parcel_decision_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "app"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_temporary_parcel_decision" ADD CONSTRAINT "field_temporary_parcel_decision_parcel_temp_fk" FOREIGN KEY ("tenant_id","temporary_parcel_id") REFERENCES "app"."field_temporary_parcel"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_temporary_parcel_decision" ADD CONSTRAINT "field_temporary_parcel_decision_parcel_fk" FOREIGN KEY ("tenant_id","parcel_id") REFERENCES "app"."parcel"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_temporary_parcel_decision" ADD CONSTRAINT "field_temporary_parcel_decision_actor_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "app"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- El folio es el folio: un prefijo que ningún código de predio de este programa tiene, de modo que
-- nunca puede leerse uno como el otro. El largo máximo deja sitio a `TMP-` y seis símbolos.
ALTER TABLE "app"."field_temporary_parcel" ADD CONSTRAINT "field_temporary_parcel_folio_shape" CHECK (
  "folio" ~ '^TMP-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{6}$'
);--> statement-breakpoint

-- Una decisión que nombra un predio es la que dice que **es** ese predio; ninguna otra puede
-- nombrarlo. Lo contrario sería una relación que nadie declaró, llegando por la puerta de atrás.
ALTER TABLE "app"."field_temporary_parcel_decision" ADD CONSTRAINT "field_temporary_parcel_decision_parcel_matches" CHECK (
       ("decision" = 'MATCHES_EXISTING_PARCEL' AND "parcel_id" IS NOT NULL)
    OR ("decision" <> 'MATCHES_EXISTING_PARCEL' AND "parcel_id" IS NULL)
);--> statement-breakpoint

-- Doce caracteres, como una revisión de especialista (ADR-020): esta fila es la razón registrada
-- por la que alguien dijo que el predio de un hogar existe o no existe en el estudio.
ALTER TABLE "app"."field_temporary_parcel_decision" ADD CONSTRAINT "field_temporary_parcel_decision_justification_present" CHECK (
  length(btrim("justification")) >= 12
);--> statement-breakpoint

CREATE INDEX "field_temporary_parcel_project_idx" ON "app"."field_temporary_parcel" USING btree ("tenant_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "field_temporary_parcel_decision_parcel_idx" ON "app"."field_temporary_parcel_decision" USING btree ("tenant_id","temporary_parcel_id","decided_at");--> statement-breakpoint

-- El recibo de sincronización distingue qué hizo el dispositivo, así que declarar un marcador tiene
-- su propio literal y no reutiliza el de abrir una entrevista.
ALTER TYPE "app"."field_sync_command_type" ADD VALUE IF NOT EXISTS 'temporary.declare';--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------
-- Asociar una encuesta suelta a un temporal
--
-- El destino de una captura suelta podía ser una vía o un predio (migración 0066). Ahora también
-- un marcador: es exactamente el caso que la orden describe —«Asociar a temporal»— y el que cierra
-- el círculo sin inventar un número, porque el folio dice *este predio, el que encontré*, y qué
-- predio es lo resuelve Cartografía después.
--
-- El CHECK se vuelve a escribir comparando `link_kind::text`. PostgreSQL prohíbe **usar** un valor
-- de enum recién agregado en la misma transacción que lo agrega, y el runner envuelve cada
-- migración en una; comparar el texto no referencia el valor nuevo y hace lo mismo.
-- ---------------------------------------------------------------------------------------------
ALTER TYPE "app"."loose_capture_link_kind" ADD VALUE IF NOT EXISTS 'TEMPORARY_PARCEL';--> statement-breakpoint

ALTER TABLE "app"."field_loose_capture_link" ADD COLUMN "temporary_parcel_id" uuid;--> statement-breakpoint

ALTER TABLE "app"."field_loose_capture_link" ADD CONSTRAINT "field_loose_capture_link_temporary_fk" FOREIGN KEY ("tenant_id","temporary_parcel_id") REFERENCES "app"."field_temporary_parcel"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "app"."field_loose_capture_link" DROP CONSTRAINT "field_loose_capture_link_kind_matches";--> statement-breakpoint
ALTER TABLE "app"."field_loose_capture_link" ADD CONSTRAINT "field_loose_capture_link_kind_matches" CHECK (
       ("link_kind"::text = 'PARCEL'           AND "parcel_id" IS NOT NULL AND "temporary_parcel_id" IS NULL)
    OR ("link_kind"::text = 'ROAD'             AND "parcel_id" IS NULL     AND "temporary_parcel_id" IS NULL)
    OR ("link_kind"::text = 'TEMPORARY_PARCEL' AND "parcel_id" IS NULL     AND "temporary_parcel_id" IS NOT NULL)
);--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------
-- El permiso específico, verificado en el servidor
--
-- La misma forma que `app.can_read_field_responses()` (migración 0014): un ajuste local a la
-- transacción que la aplicación pone **después** de que `requirePermission` pasó, para que la
-- política sea una comparación booleana y no una subconsulta de membresías dentro de una política
-- que ya se evalúa sobre las tablas de membresía. Falsificarlo no compra nada: cada política
-- exige además inquilino, proyecto y acceso al proyecto.
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION app.can_review_temporary_parcels() RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, app, pg_temp
AS $$
  SELECT coalesce(current_setting('app.temporary_parcels_review', true), 'off') = 'on';
$$;--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app.can_review_temporary_parcels() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.can_review_temporary_parcels() TO eia_app;--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------
-- Privilegios, con REVOKE explícito (migración 0002 concede DML completo a toda tabla nueva)
-- ---------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON app.field_temporary_parcel TO eia_app;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON app.field_temporary_parcel FROM eia_app;--> statement-breakpoint
GRANT SELECT, INSERT ON app.field_temporary_parcel_decision TO eia_app;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON app.field_temporary_parcel_decision FROM eia_app;--> statement-breakpoint

ALTER TABLE app.field_temporary_parcel ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE app.field_temporary_parcel FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE app.field_temporary_parcel_decision ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE app.field_temporary_parcel_decision FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Leer: el propio marcador, o cualquiera con el permiso de revisión. Un técnico ve los suyos para
-- poder asociarles una encuesta; Cartografía ve la cola entera para resolverla. Quien no es ni una
-- cosa ni la otra no ve ninguno, y no porque la consulta los filtre.
CREATE POLICY field_temporary_parcel_select ON app.field_temporary_parcel FOR SELECT TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND (declared_by_user_id = app.current_user_id()
              OR app.can_review_temporary_parcels()
              OR app.can_read_field_responses()));--> statement-breakpoint

-- Escribir: sólo en nombre propio. Poder leer la cola no es poder declarar en nombre de un técnico
-- que estuvo en el sitio — la misma asimetría que `field_loose_capture` y `field_media`.
CREATE POLICY field_temporary_parcel_insert ON app.field_temporary_parcel FOR INSERT TO eia_app
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND declared_by_user_id = app.current_user_id());--> statement-breakpoint

-- Corregir lo que se dijo del sitio, mientras se levanta, y sólo el autor. Qué es el marcador lo
-- decide Cartografía en su propia tabla, no editando ésta.
CREATE POLICY field_temporary_parcel_update ON app.field_temporary_parcel FOR UPDATE TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND declared_by_user_id = app.current_user_id())
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND declared_by_user_id = app.current_user_id());--> statement-breakpoint

-- La decisión hereda la visibilidad de su marcador, dicho con un EXISTS para que la política del
-- marcador se aplique de verdad y no por suposición.
CREATE POLICY field_temporary_parcel_decision_select ON app.field_temporary_parcel_decision FOR SELECT TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND EXISTS (SELECT 1 FROM app.field_temporary_parcel t
                      WHERE t.tenant_id = field_temporary_parcel_decision.tenant_id
                        AND t.id = field_temporary_parcel_decision.temporary_parcel_id));--> statement-breakpoint

-- Decidir exige el permiso, y en nombre propio. Un técnico no resuelve su propio marcador: eso
-- sería decidir que el predio de su entrevista existe porque él lo dijo.
CREATE POLICY field_temporary_parcel_decision_insert ON app.field_temporary_parcel_decision FOR INSERT TO eia_app
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND app.can_review_temporary_parcels()
         AND decided_by_user_id = app.current_user_id()
         AND EXISTS (SELECT 1 FROM app.field_temporary_parcel t
                      WHERE t.tenant_id = field_temporary_parcel_decision.tenant_id
                        AND t.id = field_temporary_parcel_decision.temporary_parcel_id));--> statement-breakpoint

-- El REVOKE no alcanza al dueño del esquema; el disparador sí.
CREATE OR REPLACE FUNCTION app.field_temporary_parcel_decision_immutable() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'app.field_temporary_parcel_decision is append-only: decide again, do not rewrite';
END;
$$;--> statement-breakpoint
CREATE TRIGGER field_temporary_parcel_decision_no_update BEFORE UPDATE ON app.field_temporary_parcel_decision
  FOR EACH ROW EXECUTE FUNCTION app.field_temporary_parcel_decision_immutable();--> statement-breakpoint
CREATE TRIGGER field_temporary_parcel_decision_no_delete BEFORE DELETE ON app.field_temporary_parcel_decision
  FOR EACH ROW EXECUTE FUNCTION app.field_temporary_parcel_decision_immutable();--> statement-breakpoint

-- Y en el marcador, la identidad y la autoría no se editan aunque el sitio sí.
CREATE OR REPLACE FUNCTION app.field_temporary_parcel_identity_frozen() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.id <> OLD.id
     OR NEW.tenant_id <> OLD.tenant_id
     OR NEW.project_id <> OLD.project_id
     OR NEW.folio <> OLD.folio
     OR NEW.declared_by_user_id <> OLD.declared_by_user_id
     OR NEW.provenance_id <> OLD.provenance_id THEN
    RAISE EXCEPTION 'app.field_temporary_parcel: identity and authorship are frozen';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER field_temporary_parcel_identity BEFORE UPDATE ON app.field_temporary_parcel
  FOR EACH ROW EXECUTE FUNCTION app.field_temporary_parcel_identity_frozen();
