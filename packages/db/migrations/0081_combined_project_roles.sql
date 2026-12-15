-- 0081 · tres personas tienen más de un oficio (ADR-053)
--
-- La lista de personal de la consultora pide tres combinaciones que el catálogo no sabía nombrar:
-- Gestión de información + Coordinación + Cartografía, Coordinación + Ambiental + Revisión, y
-- Especialista social + Técnico de campo. Una `project_membership` guarda **un** rol, así que
-- hasta ahora la única salida habría sido duplicar membresías contra su restricción de unicidad o
-- ampliar un rol existente para todo el producto.
--
-- Se siguen 0036 y 0077: tres valores nuevos en un enum, y nada más. Los *permisos* de cada uno
-- son la **unión** de roles que ya existen, calculada en `@eia/domain`, no una lista nueva que
-- alguien tenga que mantener de acuerdo con las otras.
--
-- Ninguna política de estos esquemas se ramifica por rol de proyecto (sólo
-- `app.tenant_membership.role = 'OWNER'`, migración 0002): quién ve una fila sigue siendo
-- `has_project_access` y las banderas de permiso que la capa de aplicación fija desde el conjunto
-- ya resuelto, así que un rol nuevo no cambia ningún predicado.
--
-- Aditiva y hacia delante: `ADD VALUE` añade, no cambia filas y no quita nada. Una base que no la
-- haya ejecutado simplemente tiene tres nombres menos que una membresía podría llevar.
--
-- Tenancy-impact: ninguna. Schema-impact: tres valores en app.project_role; sin políticas nuevas.
ALTER TYPE "app"."project_role" ADD VALUE 'COORDINATOR_GIS' AFTER 'VIEWER';
--> statement-breakpoint
ALTER TYPE "app"."project_role" ADD VALUE 'COORDINATOR_REVIEWER' AFTER 'COORDINATOR_GIS';
--> statement-breakpoint
ALTER TYPE "app"."project_role" ADD VALUE 'SOCIAL_FIELD_SPECIALIST' AFTER 'COORDINATOR_REVIEWER';
