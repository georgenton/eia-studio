# ADR-061 · El acceso al proyecto se resuelve una vez por transacción, no una vez por fila

- **Estado:** Aceptada
- **Fecha:** 19 de diciembre de 2026
- **Enmienda a:** ADR-004 (*Row Level Security*), en cuanto a **cómo** se evalúa
  `app.has_project_access`; no en cuanto a **qué** comprueba ni a quién autoriza
- **Contexto de producto:** Producción V1 · el equipo está capturando datos reales en staging
  desde el 18 de diciembre de 2026

## Contexto

El 19 de diciembre, con el equipo levantando información en campo, la coordinación no pudo
seguir asignando predios: la página tardaba y el navegador acababa mostrando *«a server error
occurred»*. No era una caída. El registro de la aplicación tenía **83 cancelaciones en 36 horas**,
todas con el mismo texto —`canceling statement due to statement timeout`— y todas con el mismo
contexto: `SQL function "has_project_access" statement 1`.

Lo que se descartó primero, con medidas y no con conjeturas:

| | Uso | Límite |
|---|---|---|
| Base de datos | 241 MB | 2 GB |
| Web | 174 MB | 1 GB |
| Servidor | 6,1 GB de 11,6 GB | 5,5 GB libres |

Ningún contenedor se reinició ni fue matado por memoria. Las tablas eran **diminutas**:
`field_assignment` 396 filas, `survey_answer` 2 276 filas y 960 kB. Tampoco era volumen.

La medida que señaló la causa, sobre los mismos datos y la misma máquina:

| Consulta | Sin RLS | Con RLS |
|---|---|---|
| El tablero de asignación de predios (387 filas) | 4,5 ms | **447 ms** |
| Contar las 2 276 respuestas | 1,2 ms | **1 571 ms** |
| Leerlas con sus opciones y sus valores personales | — | **2 279 ms** |

Y la medida que la explicó: **2 000 llamadas a `app.has_project_access` costaban 1 213 ms**, es
decir **607 microsegundos cada una**. Toda política de tabla con proyecto lleva la conjunción
`app.has_project_access(tenant_id, project_id)`, con **las columnas de la fila** como argumentos,
de modo que la comprobación de membresía se ejecuta **una vez por cada fila de cada tabla**, y
dentro de cada llamada hay un cambio de papel de `SECURITY DEFINER`, un `search_path` fijado y dos
consultas sobre `project_membership` y `tenant_membership`.

A 0,6 ms por fila, leer una campaña terminada —unas 35 000 respuestas— tardaría **más de veinte
segundos**, que es exactamente el `statement_timeout` que fija `packages/db/src/client.ts`. El
producto no se estaba rompiendo: estaba llegando al tamaño en el que esto se rompe siempre.

## Decisión

La comprobación auténtica **no cambia**. Se traslada intacta a `app.resolve_project_access`: la
misma lectura de membresía, la misma propiedad de inquilino, el mismo `SECURITY DEFINER`, el mismo
`search_path` fijado, el mismo dueño `eia_policy`, el mismo booleano de salida y el mismo
`LANGUAGE sql` sin control de flujo que exige el contrato de clase 1 de IG0-B01.

Lo que cambia es **cuántas veces se pregunta**. `resolve_project_access` anota su respuesta en un
ajuste local de la transacción, con la clave formada por el inquilino y el proyecto que acaba de
comprobar, y `app.has_project_access` pasa a ser una envoltura barata —derechos del invocante— que
lee esa anotación y sólo llama a la función auténtica cuando no la encuentra.

Medido en el propio servidor, sobre 2 000 llamadas:

| | por llamada |
|---|---|
| Hoy | 607 µs |
| Envoltura, con `search_path` fijado | **7,7 µs** |
| Envoltura, sin `search_path` fijado | 0,9 µs |

**Se conserva el `search_path` fijado** que añadió la migración 0004. Cuesta 6,8 µs por llamada y
no se cambia un control por velocidad cuando la diferencia que importa ya está conseguida: de 607 a
7,7 microsegundos son **79 veces menos**, y en una lectura de 35 000 respuestas la parte de acceso
al proyecto baja de unos 21 segundos a un cuarto de segundo.

**Ninguna de las 141 políticas se toca.** Su texto está revisado y sigue diciendo lo mismo.

## Por qué anotarlo en un ajuste de transacción no debilita el modelo de amenaza

1. El ajuste es **local a la transacción**, igual que `app.pii_access` y
   `app.field_responses_access` (SECURITY.md §5.6 y §10b). No sobrevive al `COMMIT`, así que no
   puede viajar entre peticiones ni entre conexiones del pool, que es la propiedad de la que ya
   dependen esos dos (§5.7).
2. Falsificarlo exige **ejecutar SQL arbitrario con el papel de ejecución**. Quien puede hacer eso
   puede igualmente fijar `app.user_id` al de un miembro, y entonces la comprobación auténtica
   responde que sí. El aislamiento entre proyectos nunca defendió de eso, y **IG0-B01 lo dice con
   todas las letras**: RLS y estos auxiliares defienden de fallos de autorización de la aplicación,
   de identificadores falsificados en una petición y del acceso cruzado accidental, no de SQL
   arbitrario sobre una conexión ya comprometida.
3. La anotación la escribe **únicamente** la función auténtica, con la clave del par que acaba de
   comprobar. No hay forma de pedirle que anote un proyecto que no ha mirado, y una negativa se
   anota como negativa —`f`— y no como ausencia.

## Lo que esto sí cambia, y queda dicho

Dentro de **una misma transacción** que modifique la membresía del propio usuario, una lectura
posterior puede leer la respuesta anterior. Conceder y leer deja de ver la fila hasta la
transacción siguiente, que es el lado seguro; revocarse a uno mismo y leer la sigue viendo hasta el
`COMMIT`. Ninguna de las dos ocurre en este producto: quien cambia una membresía es un
administrador, y no la suya.

## Alternativas consideradas y por qué no

- **Izar la llamada fuera del bucle de filas.** Una expresión sin columnas sí se evalúa una sola
  vez cuando está en un `WHERE` —comprobado en el plan: `One-Time Filter`, 447 ms → 9 ms—, pero las
  expresiones de una política llegan al planificador como `securityQuals` y **no se extraen**.
  Comprobado leyendo el plan, no supuesto. Se escribió la migración que reescribía las 141
  políticas y se descartó al medirla.
- **Partir cada política en dos**, una con el proyecto fijado y otra sin él. PostgreSQL une las
  políticas permisivas con `OR`, de modo que la rama sin columnas deja de poder izarse. También
  comprobado en el plan.
- **Subir `COST` a la función** para que el planificador la evalúe más tarde. Probado en el
  servidor: **no mejora** (1 817 ms frente a 1 571 ms), porque la llamada depende de la fila y ha de
  ejecutarse igual.
- **Dejar que la capa de aplicación fije un `app.project_access`** tras resolver la membresía al
  construir el `RequestContext`. Es la forma de `app.pii_access`, pero ahí el ajuste **ensancha
  dentro** de un proyecto ya autorizado, mientras que éste decidiría **entre** proyectos del mismo
  inquilino. Dejar esa decisión fuera de la base de datos es más de lo que hace falta: con esta
  solución la comprobación auténtica sigue ejecutándose, dentro de la base, una vez por transacción.
- **Más memoria o más núcleos.** La memoria sobraba al 83 %. Los núcleos de la base se subieron de
  2 a 4 el mismo día como alivio, y la medida posterior lo confirmó: **la latencia por consulta no
  cambió** (1 850 ms con cuatro núcleos frente a 1 571 ms con dos, con 90 filas más). Ayuda a la
  concurrencia, no a esto.
- **Subir el `statement_timeout` de 20 s.** Cambia el error por media hora de espera.

## Consecuencias

- `packages/db/migrations/0088_project_access_resolved_once.sql`: una función nueva y la
  sustitución de la envoltura. Ninguna política, ninguna tabla, ningún dato.
- `app.has_project_access` deja de ser `SECURITY DEFINER` y pasa a ser la envoltura; en el arnés de
  IG0-B01 su lugar en la lista de predicados privilegiados lo ocupa `resolve_project_access`, y la
  envoltura gana sus propias aserciones: derechos del invocante, `search_path` fijado, sin
  `EXECUTE` para PUBLIC, la clave por par, y que la anotación **no sobrevive a la transacción**.
- Las demás funciones con la misma forma —`is_tenant_member`, `is_tenant_admin`,
  `can_administer_project`— **no se tocan**: aparecen 23 veces en las políticas frente a 200, y
  siempre sobre tablas de inquilino con decenas de filas.
