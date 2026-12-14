-- Ubicar una entrevista no es leer lo que contestó un hogar (ADR-052 §4).
--
-- `field_loose_capture_select` admitía *la fila es mía, o tengo `field.responses.read`*, porque
-- cuando se escribió (0066) quien abría el buzón de encuestas sueltas también leía sus respuestas.
-- La coordinación de campo y cartografía rompe ese supuesto: decide **dónde** pertenece una
-- entrevista y no debe leer **qué** se contestó en ella.
--
-- Sin este cambio el fallo no sería una negativa sino un cero: la política ocultaría cada folio y
-- el buzón se vería vacío para alguien que sí debe resolverlo — exactamente la lectura falsa y
-- verosímil que SECURITY.md §10b y la TD-045 describen.
--
-- Lo que se ensancha es el **folio y su destino**, y nada más:
--
--   · `app.field_loose_capture`      — que la entrevista existe, su folio, su comunidad, su ficha;
--   · `app.survey_instance`          — sólo las filas cuyo `loose_capture_id` no es nulo, y sólo su
--                                      estado; una ficha asignada a un predio no entra por aquí;
--   · `app.field_media`              — sólo las fotografías colgadas de un folio suelto.
--
-- Lo que **no** se ensancha es `app.survey_answer`. Esa tabla sigue exigiendo
-- `app.can_read_field_responses()`, así que la restricción no vive en el modelo de lectura sino en
-- la fila: aunque una consulta pidiera las respuestas, la base no las devolvería. El recuento de
-- respuestas tampoco se finge: la capa de aplicación lo entrega como *no incluido* cuando quien
-- pregunta no tiene el permiso, en vez de mostrar el cero que la política produciría.
--
-- El indicador es transaccional y lo escribe `withFieldContext` desde el permiso ya resuelto, con
-- la misma forma que `app.field_responses_access` (SECURITY.md §5): ausente niega.
CREATE FUNCTION app.can_review_loose_links() RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, app, pg_temp
AS $$
  SELECT coalesce(current_setting('app.loose_link_access', true), 'off') = 'on';
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app.can_review_loose_links() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.can_review_loose_links() TO eia_app;
--> statement-breakpoint

ALTER POLICY field_loose_capture_select ON app.field_loose_capture
  USING (tenant_id = app.current_tenant_id()
         AND project_id = app.current_project_id()
         AND app.has_project_access(tenant_id, project_id)
         AND (captured_by_user_id = app.current_user_id()
              OR app.can_read_field_responses()
              OR app.can_review_loose_links()));
--> statement-breakpoint

-- Sólo la ficha de una entrevista suelta. `loose_capture_id IS NOT NULL` es la condición completa:
-- una ficha de un predio asignado no se vuelve legible por coordinar vinculaciones.
ALTER POLICY survey_instance_select ON app.survey_instance
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND (respondent_user_id = app.current_user_id()
              OR app.can_read_field_responses()
              OR (loose_capture_id IS NOT NULL AND app.can_review_loose_links())));
--> statement-breakpoint

-- `app.survey_answer` heredaba su condición de la política de `survey_instance`: su EXISTS no
-- preguntaba de quién es la ficha, porque la política de la ficha ya lo preguntaba. Ensanchar la
-- de arriba habría abierto las respuestas por la puerta de atrás — y así ocurrió: la prueba de
-- integración leyó **8 respuestas** bajo este rol antes de esta corrección. La condición se escribe
-- ahora dentro del EXISTS, idéntica a la que la ficha aplicaba hasta 0077, de modo que la tabla de
-- respuestas deja de depender de lo que otra política admita.
ALTER POLICY survey_answer_select ON app.survey_answer
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND EXISTS (SELECT 1 FROM app.survey_instance i
                      WHERE i.tenant_id = app.survey_answer.tenant_id
                        AND i.id = app.survey_answer.instance_id
                        AND (i.respondent_user_id = app.current_user_id()
                             OR app.can_read_field_responses())));
--> statement-breakpoint

ALTER POLICY survey_answer_write ON app.survey_answer
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND EXISTS (SELECT 1 FROM app.survey_instance i
                      WHERE i.tenant_id = app.survey_answer.tenant_id
                        AND i.id = app.survey_answer.instance_id
                        AND (i.respondent_user_id = app.current_user_id()
                             OR app.can_read_field_responses())))
  WITH CHECK (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND EXISTS (SELECT 1 FROM app.survey_instance i
                      WHERE i.tenant_id = app.survey_answer.tenant_id
                        AND i.id = app.survey_answer.instance_id
                        AND (i.respondent_user_id = app.current_user_id()
                             OR app.can_read_field_responses())));
--> statement-breakpoint

-- Y sólo las fotografías de un folio suelto, por la misma razón: una fotografía de una visita a un
-- predio es evidencia de esa visita y no entra en esta decisión.
ALTER POLICY field_media_select ON app.field_media
  USING (tenant_id = app.current_tenant_id()
         AND (app.current_project_id() IS NULL OR project_id = app.current_project_id())
         AND app.has_project_access(tenant_id, project_id)
         AND (captured_by_user_id = app.current_user_id()
              OR app.can_read_field_responses()
              OR (loose_capture_id IS NOT NULL AND app.can_review_loose_links())));
