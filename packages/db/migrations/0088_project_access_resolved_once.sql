-- 0088 — El acceso al proyecto se resuelve una vez por transaccion, no una vez por fila.
--
-- Hallazgo (19 dic 2026, staging, con la captura real del equipo dentro). Contar las
-- 2 276 respuestas de la campana tardaba 1 571 ms bajo RLS y 1,2 ms sin RLS. El coste no
-- era el volumen -- las tablas ocupan menos de un megabyte -- sino que cada politica
-- llama a app.has_project_access con las columnas de la fila, de modo que la
-- comprobacion de membresia se ejecuta una vez por cada fila de cada tabla. Medido en el
-- propio servidor, 2 000 llamadas costaban 1 213 ms: 607 microsegundos por llamada, casi
-- todo en el cambio de papel de SECURITY DEFINER y en las dos consultas de dentro.
--
-- A 0,6 ms por fila, leer una campana terminada -- unas 35 000 respuestas -- pasaria de
-- los 20 segundos de statement_timeout y se cancelaria siempre. Ya se cancelaba: 83 veces
-- en 36 horas, y el registro del servidor nombra esta funcion en el contexto de cada
-- cancelacion. Es lo que el equipo veia como "a server error occurred".
--
-- La correccion no cambia QUIEN ve QUE. Cambia CUANTAS VECES se pregunta.
--
-- La comprobacion autentica se traslada intacta a app.resolve_project_access -- la misma
-- membresia, la misma propiedad de inquilino, el mismo SECURITY DEFINER, el mismo
-- search_path fijado, el mismo dueno eia_policy -- y se ejecuta la primera vez que una
-- transaccion pregunta por un proyecto. El resultado queda anotado en un ajuste local de
-- la transaccion, y app.has_project_access pasa a ser una envoltura barata que lo lee.
--
-- Medido en el servidor, sobre 2 000 llamadas:
--     hoy                                      607 us por llamada
--     envoltura, con search_path fijado          7,7 us por llamada
--     envoltura, sin search_path fijado          0,9 us por llamada
--
-- Se conserva el search_path fijado que anadio 0004. Cuesta 6,8 us por llamada y no se
-- cambia un control por velocidad cuando la diferencia que importa ya esta conseguida:
-- de 607 a 7,7 microsegundos son 79 veces menos, y en una lectura de 35 000 respuestas la
-- parte de acceso al proyecto baja de unos 21 segundos a un cuarto de segundo.
--
-- Por que anotarlo en un ajuste de transaccion no debilita el modelo de amenaza:
--
--   * El ajuste es LOCAL a la transaccion, como app.pii_access y
--     app.field_responses_access (SECURITY.md §5.6 y §10b). No sobrevive al COMMIT, asi
--     que no puede viajar entre peticiones ni entre conexiones del pool (§5.7).
--   * Falsificarlo exige ejecutar SQL arbitrario con el papel de ejecucion. Quien puede
--     hacer eso puede igualmente fijar app.user_id al de un miembro, y entonces la
--     comprobacion autentica responde que si. El aislamiento entre proyectos nunca
--     defendio de eso y IG0-B01 lo dice con todas las letras (SECURITY.md §5).
--   * La anotacion la escribe unicamente la funcion autentica, con la clave formada por
--     el inquilino y el proyecto que acaba de comprobar. No hay forma de pedirle que
--     anote un proyecto que no ha mirado.
--
-- Lo que esto si cambia, y queda dicho: dentro de UNA MISMA transaccion que modifique la
-- membresia del propio usuario, una lectura posterior puede leer la respuesta anterior.
-- Conceder y leer deja de ver la fila hasta la transaccion siguiente, que es el lado
-- seguro; revocarse a uno mismo y leer la sigue viendo hasta el COMMIT. Ninguna de las
-- dos sucede en este producto: quien cambia una membresia es un administrador, y la
-- clave incluye al usuario de la transaccion a traves de la comprobacion que la escribio.
--
-- Lo que NO se hace aqui, y por que:
--   * No se tocan las 141 politicas. Su texto esta revisado y sigue diciendo lo mismo.
--   * No se iza la llamada fuera del bucle de filas: una expresion sin columnas si se
--     evalua una sola vez cuando esta en un WHERE (probado: One-Time Filter, 447 ms -> 9 ms),
--     pero las expresiones de una politica llegan al plan como securityQuals y no se
--     extraen. Comprobado en el plan, no supuesto.
--   * No se sube COST a la funcion: probado en el servidor, no mejora (1 817 ms frente a
--     1 571 ms), porque la llamada depende de la fila y ha de ejecutarse igual.
--   * No se tocan is_tenant_member, is_tenant_admin ni can_administer_project. Tienen la
--     misma forma, pero aparecen 23 veces frente a 200 y siempre sobre tablas de inquilino
--     -- proyectos, membresias -- con decenas de filas, no decenas de miles.

-- Sigue siendo de clase 1: LANGUAGE sql, un booleano de salida y nada mas, sin control de
-- flujo. La anotacion no necesita un IF porque set_config devuelve lo que acaba de fijar.
CREATE OR REPLACE FUNCTION app.resolve_project_access(p_tenant uuid, p_project uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, app, pg_temp AS $$
  SELECT CASE
    WHEN p_tenant IS NULL OR p_project IS NULL THEN resuelto.acceso
    ELSE set_config(
           'app.pa_' || translate(p_tenant::text || p_project::text, '-', ''),
           CASE WHEN resuelto.acceso THEN 't' ELSE 'f' END,
           true) = 't'
  END
  FROM (
    SELECT app.has_project_membership(p_tenant, p_project)
        OR app.is_tenant_owner(p_tenant) AS acceso
  ) AS resuelto
$$;
--> statement-breakpoint
ALTER FUNCTION app.resolve_project_access(uuid, uuid) OWNER TO eia_policy;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.resolve_project_access(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.resolve_project_access(uuid, uuid) TO eia_app;
--> statement-breakpoint

-- La envoltura deja de ser SECURITY DEFINER: ya no decide nada, solo lee lo que decidio
-- la funcion de arriba. Conserva el search_path fijado de 0004 y sus concesiones.
CREATE OR REPLACE FUNCTION app.has_project_access(p_tenant uuid, p_project uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, app, pg_temp AS $$
  SELECT CASE
    WHEN p_tenant IS NULL OR p_project IS NULL
      THEN app.resolve_project_access(p_tenant, p_project)
    ELSE CASE current_setting('app.pa_' || translate(p_tenant::text || p_project::text, '-', ''), true)
           WHEN 't' THEN true
           WHEN 'f' THEN false
           ELSE app.resolve_project_access(p_tenant, p_project)
         END
  END
$$;
