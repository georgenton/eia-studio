-- `app.parcel` gana la unicidad que una clave foranea con proyecto necesita. Va primero: la FK
-- de mas abajo la referencia, y PostgreSQL la rechaza si todavia no existe.
ALTER TABLE "app"."parcel" ADD CONSTRAINT "parcel_tenant_project_id_key" UNIQUE("tenant_id","project_id","id");
--> statement-breakpoint
CREATE TABLE "pii"."parcel_owner_reference" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"source_label" text NOT NULL,
	"source_sha256" text NOT NULL,
	"source_date" date NOT NULL,
	"parcel_code" text NOT NULL,
	"raw_value" text NOT NULL,
	"owner_reference" text,
	"parcel_id" uuid,
	"linked_at" timestamp with time zone,
	"is_current" boolean DEFAULT true NOT NULL,
	"provenance_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parcel_owner_reference_source_code_key" UNIQUE("tenant_id","project_id","source_label","parcel_code")
);
--> statement-breakpoint
ALTER TABLE "pii"."parcel_owner_reference" ADD CONSTRAINT "parcel_owner_reference_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "app"."project"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pii"."parcel_owner_reference" ADD CONSTRAINT "parcel_owner_reference_parcel_fk" FOREIGN KEY ("tenant_id","project_id","parcel_id") REFERENCES "app"."parcel"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pii"."parcel_owner_reference" ADD CONSTRAINT "parcel_owner_reference_provenance_fk" FOREIGN KEY ("tenant_id","provenance_id") REFERENCES "app"."provenance_record"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "parcel_owner_reference_current_key" ON "pii"."parcel_owner_reference" USING btree ("tenant_id","project_id","parcel_code") WHERE is_current;--> statement-breakpoint
CREATE INDEX "parcel_owner_reference_parcel_idx" ON "pii"."parcel_owner_reference" USING btree ("tenant_id","parcel_id");


------------------------------------------------------------------------------------------------
-- ADR-062 · El propietario de la cartografía es una referencia, no un informante
--
-- La entrega de San Pablo trae, en el campo `propietari` de cada polígono, el nombre de una
-- persona identificable: 92 útiles, 29 vacíos y uno que dice literalmente `SIN DATO`. El importador
-- no lo guardaba y `app.parcel` no tiene dónde ponerlo, así que importar los polígonos no precargaba
-- nada — ni para quien reparte ni para quien va a tocar la puerta.
--
-- Vive en `pii` y no en `app` por la consecuencia práctica: `app.parcel` no gana ninguna columna,
-- de modo que ninguna consulta escrita para el mapa, el tablero o un recuento puede devolverlo por
-- accidente. Esconderlo en `sector`, en una nota o en un identificador de negocio habría sido eso.
------------------------------------------------------------------------------------------------

-- 1 · Concesiones. El esquema `pii` no tiene ALTER DEFAULT PRIVILEGES (migración 0083 §1), así que
-- una tabla nueva llega sin ningún permiso: hay que darlo, y sólo el que hace falta.
--
-- El UPDATE se concede **columna por columna**, no sobre la tabla. Son las tres que pueden cambiar
-- —si la referencia rige, y a qué predio quedó vinculada— y la lista es la misma que el disparador
-- de más abajo defiende. Dos capas para lo mismo, a propósito: el GRANT impide la sentencia, el
-- disparador impide el valor, y una revisión encontró que el disparador olvidaba `id` y
-- `created_at` mientras el GRANT era de tabla entera.
--
-- Sin DELETE: una referencia retirada es `is_current = false`, no una fila que desaparece. Lo que
-- la entrega dijo en su día sigue siendo lo que dijo.
GRANT SELECT, INSERT ON pii.parcel_owner_reference TO eia_app;
--> statement-breakpoint
GRANT UPDATE (is_current, parcel_id, linked_at) ON pii.parcel_owner_reference TO eia_app;
--> statement-breakpoint
REVOKE ALL ON pii.parcel_owner_reference FROM PUBLIC;
--> statement-breakpoint

-- 2 · La puerta que no es `pii.read`
--
-- Quien coordina el reparto **no** tiene `pii.read` — ni debe tenerlo: ese permiso abre lo que una
-- familia respondió (ADR-056), que es otra cosa, y concedérselo para que vea un nombre de catastro
-- abriría todo lo demás.
--
-- Así que la lectura admite una segunda bandera, puesta por la capa de aplicación desde
-- `field.assignments.manage`, que es exactamente *«esta persona decide qué predio va a quién»*. La
-- misma forma que `app.pii_access` y `app.field_responses_access`: una comparación booleana
-- transaccional, no una subconsulta de membresías dentro de una política.
CREATE OR REPLACE FUNCTION app.can_read_owner_reference() RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, app, pg_temp
AS $$ SELECT coalesce(current_setting('app.owner_reference_access', true), 'off') = 'on' $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.can_read_owner_reference() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.can_read_owner_reference() TO eia_app;
--> statement-breakpoint
ALTER FUNCTION app.can_read_owner_reference() OWNER TO eia_policy;
--> statement-breakpoint

-- 3 · Quién lee qué
--
-- Tres ramas, ninguna global:
--
--   * `app.pii_access` — quien ya podía leer datos personales de este proyecto;
--   * `app.can_read_owner_reference()` — quien reparte;
--   * y la estrecha: el técnico, **sólo** en los predios que tiene asignados, por un EXISTS sobre
--     `app.field_assignment` con su propio usuario. Depende de `parcel_id`, que es nulo mientras la
--     cartografía no esté importada: antes de tener asignaciones no recibe ninguna fila, y eso es
--     una propiedad de la política, no un filtro de pantalla.
ALTER TABLE pii.parcel_owner_reference ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pii.parcel_owner_reference FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY parcel_owner_reference_select ON pii.parcel_owner_reference FOR SELECT TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND (app.can_read_personal_answers()
              OR app.can_read_owner_reference()
              OR (parcel_id IS NOT NULL
                  AND EXISTS (SELECT 1 FROM app.field_assignment a
                               WHERE a.tenant_id = pii.parcel_owner_reference.tenant_id
                                 AND a.project_id = pii.parcel_owner_reference.project_id
                                 AND a.parcel_id = pii.parcel_owner_reference.parcel_id
                                 AND a.assignee_user_id = app.current_user_id()
                                 AND a.status IN ('PENDING', 'IN_PROGRESS')))));
--> statement-breakpoint

-- Escribir es cargar la entrega y, después, vincularla. Ninguna de las dos cosas la hace un técnico:
-- se exige la bandera de quien reparte, que es quien también importa la cartografía.
CREATE POLICY parcel_owner_reference_insert ON pii.parcel_owner_reference FOR INSERT TO eia_app
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND app.can_read_owner_reference());
--> statement-breakpoint
CREATE POLICY parcel_owner_reference_update ON pii.parcel_owner_reference FOR UPDATE TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND app.can_read_owner_reference())
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND app.can_read_owner_reference());
--> statement-breakpoint

-- La política lee `app.field_assignment`, así que tiene que poder.
GRANT SELECT ON app.field_assignment TO eia_policy;
--> statement-breakpoint

-- 4 · Lo que la entrega dijo no se reescribe
--
-- `source_label`, `source_sha256`, `source_date`, `parcel_code` y `raw_value` son la cita de un
-- archivo, y `id`, `created_at` y `provenance_id` son de quién y de cuándo es esa cita. Lo único que
-- una carga posterior puede cambiar es si la referencia rige (`is_current`) y a qué predio quedó
-- vinculada (`parcel_id`, `linked_at`). Sin esto, «qué decía la entrega» acabaría siguiendo a lo que
-- después se decidió — y una fila cuyo `id` o `created_at` se pudiera mover es una cita que cambia
-- de autor o de fecha.
--
-- La lista se escribe en negativo —todo menos las tres mutables— para que una columna añadida en el
-- futuro quede protegida por omisión y no desprotegida por olvido, que es justo el defecto que una
-- revisión encontró en la primera versión de este disparador.
CREATE OR REPLACE FUNCTION pii.parcel_owner_reference_is_a_quotation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pii, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.source_label IS DISTINCT FROM OLD.source_label
     OR NEW.source_sha256 IS DISTINCT FROM OLD.source_sha256
     OR NEW.source_date IS DISTINCT FROM OLD.source_date
     OR NEW.parcel_code IS DISTINCT FROM OLD.parcel_code
     OR NEW.raw_value IS DISTINCT FROM OLD.raw_value
     OR NEW.owner_reference IS DISTINCT FROM OLD.owner_reference
     OR NEW.provenance_id IS DISTINCT FROM OLD.provenance_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'parcel_owner_reference: what the delivery said is a quotation; only is_current, parcel_id and linked_at may change';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION pii.parcel_owner_reference_is_a_quotation() OWNER TO eia_policy;
--> statement-breakpoint
CREATE TRIGGER parcel_owner_reference_is_a_quotation
  BEFORE UPDATE ON pii.parcel_owner_reference
  FOR EACH ROW EXECUTE FUNCTION pii.parcel_owner_reference_is_a_quotation();
--> statement-breakpoint

-- 5 · Vinculada y sin vincular son un estado, no dos columnas que pueden discrepar
--
-- El predio del mismo proyecto lo garantiza ahora la clave foránea de arriba, que lleva las tres
-- columnas. Esto es lo otro que el nombre anterior prometía sin cumplir: que `parcel_id` y
-- `linked_at` son nulos a la vez o no lo son ninguno, de modo que no existe una fila vinculada sin
-- fecha ni una fecha de vinculación sin predio.
ALTER TABLE pii.parcel_owner_reference
  ADD CONSTRAINT parcel_owner_reference_link_is_one_state
  CHECK ((parcel_id IS NULL) = (linked_at IS NULL));
