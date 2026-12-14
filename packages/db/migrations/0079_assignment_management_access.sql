-- 0079 · repartir trabajo no es leer lo que un hogar contestó
--
-- `field_assignment` resolvía «¿puede este llamante ver o escribir una fila que no es suya?» con
-- `app.can_read_field_responses()`, es decir con `field.responses.read`. Mientras los únicos que
-- repartían trabajo eran COORDINATOR y SOCIAL_SPECIALIST —que sostienen esa llave— las dos
-- preguntas daban la misma respuesta y nadie tuvo que distinguirlas.
--
-- `FIELD_GIS_COORDINATOR` (migración 0077) las separa. Es el rol que reparte el trabajo de campo y
-- que deliberadamente **no** lee respuestas individuales. Con la política anterior:
--
--   * asignar un técnico terminaba en `new row violates row-level security policy`, y
--   * el tablero mostraba *Sin responsable asignado* en predios que sí tenían responsable,
--     porque la política de SELECT ocultaba esas filas — un recuento plausible y falso, el mismo
--     fallo que TD-045 describe para las cuentas de campo.
--
-- Una asignación no es el dato de nadie: dice qué predio le toca a quién. La llave que
-- corresponde es `field.assignments.manage`, que llega como `app.assignments_manage` —sin el
-- prefijo `field_`, porque una prueba del portal busca nombres de tablas operativas en el SQL
-- que sale por el cable y `app.field_assignments_manage` contenía uno— por el
-- mismo camino que las otras cuatro banderas (SECURITY.md §10b) y que la capa de aplicación fija
-- desde el permiso ya resuelto.
--
-- Lo que **no** cambia: `field_visit`, `survey_instance`, `survey_answer` y `field_media` siguen
-- exactamente igual. Quien reparte trabajo sigue sin poder leer una respuesta, y una prueba lo
-- afirma predicado por predicado.
--
-- Tenancy-impact: ninguna. Los conjuntos de tenant, proyecto y acceso al proyecto son los mismos.
-- Schema-impact: una función nueva y dos políticas redefinidas sobre app.field_assignment.

CREATE FUNCTION app.can_manage_field_assignments() RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, app, pg_temp
AS $$
  SELECT coalesce(current_setting('app.assignments_manage', true), 'off') = 'on';
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app.can_manage_field_assignments() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.can_manage_field_assignments() TO eia_app;
--> statement-breakpoint

DROP POLICY field_assignment_select ON app.field_assignment;
--> statement-breakpoint
CREATE POLICY field_assignment_select ON app.field_assignment FOR SELECT TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND (assignee_user_id = app.current_user_id()
              OR app.can_read_field_responses()
              OR app.can_manage_field_assignments()));
--> statement-breakpoint

DROP POLICY field_assignment_write ON app.field_assignment;
--> statement-breakpoint
CREATE POLICY field_assignment_write ON app.field_assignment FOR ALL TO eia_app
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND (assignee_user_id = app.current_user_id()
              OR app.can_read_field_responses()
              OR app.can_manage_field_assignments()))
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND (assignee_user_id = app.current_user_id()
              OR app.can_read_field_responses()
              OR app.can_manage_field_assignments()));
