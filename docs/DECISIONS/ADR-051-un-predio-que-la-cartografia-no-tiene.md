# ADR-051 — Un predio que la cartografía no tiene

- **Estado**: Proposed
- **Fecha**: 12 de diciembre de 2026
- **Contexto de entrega**: Producción V1, salida de brigada del 14–15 de diciembre de 2026
- **Relacionados**: ADR-045 (la cartografía entra por etapas), ADR-050 (un borrador se puede
  ubicar, y ubicar no es entregar), ADR-028 (EIA Field: el dispositivo manda comandos, no filas),
  ADR-020 (una decisión de especialista se agrega, no se reescribe), ADR-016 (no enumerar: 404
  antes que 403), ADR-025 (un valor almacenado no se muestra; se muestra una etiqueta suya)
- **Migración**: `0073_temporary_parcel.sql` — dos tablas, un enum de decisión, un tercer tipo de
  vínculo para las encuestas sueltas, un literal de comando de sincronización y una función de
  permiso

## El problema que lo motiva

El técnico llega a una casa del corredor y el predio no está en la cartografía entregada. Pasa por
razones ordinarias: una omisión del levantamiento, una partición entre herederos, una entrega que
llegó por etapas (ADR-045), una casa que se construyó después del vuelo.

Lo que el producto le ofrecía hasta hoy era nada. No podía capturar contra un predio inexistente,
no podía inventar un número catastral, y la encuesta suelta —que sí podía levantar— se quedaba sin
destino posible: su bandeja ofrece una vía o un predio, y aquí no hay ninguno de los dos. En la
práctica el campo resuelve eso escribiendo `999`, `0`, o «el 118 bis» en una libreta, y esa es
exactamente la clase de dato que después nadie puede reconciliar.

La orden del 12 de diciembre lo dice en una línea que es también la prueba de aceptación:

> «Crear diez temporales debe seguir dejando exactamente 170 predios oficiales. Nunca conviertas el
> folio TMP en número catastral.»

## La decisión

Un **predio temporal** es un marcador que declara quien estuvo en el sitio, con un folio legible,
lo que pueda decir del lugar, y nada más. Lo que es —si corresponde a un predio que ya existe, si
debe llegar en la próxima entrega, o si no procede— lo resuelve Cartografía después, y queda
escrito.

La regla que organiza todo lo demás: **declarar es trabajo de campo; decidir es cartografía; y
ninguna de las dos cosas crea un predio.**

## 1. Lo que un temporal no es, por construcción

No es una afirmación del diseño sino una propiedad del esquema, y en cada caso se puede señalar qué
la sostiene.

| No es | Lo que lo impide |
|---|---|
| Un predio | `app.field_temporary_parcel` no tiene columna de código catastral y no hay camino que escriba una fila en `app.parcel`. Ninguna de las tres decisiones crea un predio, y la prueba de integración cuenta los predios del proyecto antes, después de diez declaraciones y después de cada decisión |
| Un número catastral | El folio es `TMP-` y seis símbolos del alfabeto de Crockford, con un CHECK que impone la forma. Ningún código de predio de este programa empieza por `TMP-`, de modo que uno no puede leerse como el otro ni por error de una persona ni por una consulta |
| Una geometría | No se exige polígono. El punto —opcional— es *dónde estaba el técnico*, con el mismo vocabulario que `field_visit` usa para decir por qué no hay punto cuando no lo hay. Jamás la dirección de un hogar |
| Una persona | El contexto es un objeto **cerrado** (`temporaryParcelContextSchema`, `.strict()` también en el cable): lugar, comunidad, vía anotada, referencia de vecindad. No hay dónde poner un nombre, una cédula, un teléfono ni una coordenada de domicilio |
| Una decisión | El estado se **deriva** de la última decisión y no se guarda. Una columna de estado sería una segunda respuesta a la pregunta que estas filas ya responden, y las dos acabarían discrepando |

## 2. El folio se deriva en el teléfono y el servidor escribe el mismo

El identificador se acuña una vez en el dispositivo, en el momento de la intención, y el folio sale
de él (`deriveTemporaryFolio`). Eso tiene una consecuencia práctica: **el folio que el técnico lee
en voz alta en el sitio, sin señal, es el folio que el servidor escribe después**. No hay ida y
vuelta, no hay renumeración, y un reintento produce el mismo folio porque produce el mismo
identificador — `temporary.declare` es idempotente como todos los comandos de ADR-028.

El alfabeto excluye `I`, `L`, `O` y `U`: un folio se dicta por radio y se copia a mano.

## 3. Declarar es en nombre propio; decidir exige un permiso específico

`field.temporary_parcels.review` es una clave nueva, y lo es a propósito. No es `parcels.write`
—que es escribir sobre la cartografía—, no es `geometry.import` —que es cargar una entrega—, y no
es `field.responses.read` —que es leer lo que contestó un hogar. Es: *resolver la cola de predios
que la cartografía no tiene*. La tienen `GIS_SPECIALIST` y `COORDINATOR`.

Se verifica tres veces, y las tres son distintas:

1. en la ruta, que además **no la nombra**: quien no la tiene ve el estado de permiso denegado y no
   una explicación de qué habría que activar (ADR-016);
2. en el caso de uso, `requirePermission`, antes de leer una fila;
3. en la política de filas, a través de `app.can_review_temporary_parcels()`, un ajuste local a la
   transacción que la capa de aplicación pone **después** de que el permiso pasó — la misma forma
   que `app.field_responses_access` (SECURITY.md §5).

La asimetría de la escritura es la de `field_loose_capture` y `field_media`: **poder leer la cola no
es poder declarar**. La política de inserción del marcador exige `declared_by_user_id =
app.current_user_id()`, porque declarar es decir *yo estuve ahí*. Y al revés: un técnico **no
resuelve su propio marcador**, porque eso sería decidir que el predio de su entrevista existe porque
él lo dijo.

## 4. Una sugerencia por GPS no decide nada

La pantalla muestra la posición del técnico como lo que es, con la razón por la que no la hay cuando
no la hay, y **no ordena, no mide y no propone por cercanía**. No hay distancia en ninguna consulta
y no hay dónde poner una coordenada en una decisión: el esquema del comando y el de la acción de
servidor son cerrados, y una prueba lo comprueba mandando una latitud de más.

La razón es la de ADR-050 §4 dicha sobre otro dato: la posición de quien declara no es la del
domicilio, y dos casas del corredor están a treinta metros. Lo decide una persona y escribe por qué.

## 5. Deshacer es otra fila, y la justificación es de doce caracteres

`app.field_temporary_parcel_decision` se agrega y no se reescribe: `REVOKE UPDATE, DELETE` **y**
disparador, porque el REVOKE no alcanza al dueño del esquema. Cambiar de criterio es una decisión
nueva, y la anterior conserva su autor, su fecha y su justificación.

El mínimo de doce caracteres es el de una revisión de especialista (ADR-020) y por el mismo motivo:
esta fila es el motivo registrado por el que el predio de un hogar existe o no existe en el estudio,
y «ok» no es ese motivo.

Un CHECK adicional dice que **solo** la decisión «corresponde a un predio existente» puede nombrar un
predio. Lo contrario abriría una relación que nadie declaró, llegando por la puerta de atrás.

## 5 bis. Una decisión que nombra un predio arrastra las entrevistas (14 de diciembre de 2026)

La versión original de `decideTemporaryParcel` escribía la decisión y paraba. El folio quedaba
resuelto, la pantalla decía *corresponde al predio 118* y las tres entrevistas seguían colgadas del
marcador: el predio no las mostraba, y la única forma de terminar el recorrido era volver a ubicar
cada encuesta a mano, inventando una razón para una decisión que alguien ya había tomado y escrito.

Desde hoy, `MATCHES_EXISTING_PARCEL` con un predio escribe, **en la misma transacción**, un vínculo
primario nuevo por cada entrevista que colgaba del folio, que supersede al anterior. La decisión y
el traslado son un hecho o ninguno.

Tres cosas que no cambian, y una prueba por cada una:

- **Nada se reescribe.** El vínculo del marcador conserva su autor, su fecha y su razón, y el nuevo
  dice a cuál corrigió. Es la misma forma que ya tenía una corrección.
- **La entrevista no se toca.** Ninguna `survey_instance` cambia de estado, no nace una visita, no
  aparece una asignación y ninguna cobertura se mueve. Una encuesta suelta vinculada a un predio
  sigue siendo una encuesta suelta: el vínculo dice dónde pertenece, no que alguien fue enviado.
- **No se crea ningún predio**, que es la regla que organiza todo este ADR.

La razón que se guarda en el vínculo es la justificación de la decisión, porque es una razón sobre
exactamente eso. Si pasa de 500 caracteres se corta y se marca el corte; el texto completo vive en
la fila de la decisión, bajo la misma RLS. Componer una frase más corta habría sido poner palabras
en boca de quien decidió.

La etiqueta del destino temporal se corrigió en el mismo cambio: el tercer tipo de vínculo caía en
`road_label`, que un `TEMPORARY_PARCEL` nunca lleva, así que la pantalla dibujaba una entrevista
ubicada **sin su folio**. Ahora cada tipo se nombra desde su propia columna y ninguno hereda la de
otro.

## 6. `AWAITS_NEW_CARTOGRAPHY` no crea el predio 171

Es la decisión que más va a tentar a quien lea el código después, así que queda escrita aquí: decir
que un predio **debe llegar en la próxima entrega** no lo crea.

La cartografía entra por una entrega —un archivo, su huella SHA-256, su responsable, sus etapas
(ADR-045)—, y un predio acuñado desde esta tabla no tendría geometría, ni abscisa, ni área, ni
origen, en la única tabla del producto cuyas filas provienen de un conjunto de datos entregado. Un
predio así rompería la cobertura, el avance de campo y el informe, y lo haría en silencio.

Por eso no existe una decisión `CREATE_PARCEL`, no existe `MERGE`, y la pantalla lo dice en palabras
debajo de cada formulario: alguien va a esperar razonablemente lo contrario.

## 7. Tres destinos para una encuesta suelta, y por qué el tercero no está pendiente

El vínculo de ADR-050 gana un tercer tipo, `TEMPORARY_PARCEL`, y con él un estado:
`LINKED_TO_TEMPORARY_PARCEL`. El orden de la bandeja lo refleja —sin vincular, vía, temporal,
predio— y la razón no es que un trabajo sea mejor que otro, sino que responden la pregunta
territorial con precisión distinta.

Lo que importa decirlo: **una entrevista ubicada en un temporal no está pendiente**. Alguien dijo
dónde está; lo que está pendiente es la cartografía. Marcarla como incompleta sería pedirle al
técnico una precisión que el dato no tiene y que no depende de él.

## 8. La auditoría dice quién, cuándo, cuál y qué decidió — y nada más

La orden pide «auditoría de actor, fecha, motivo e identificadores previo y nuevo», y añade: «sin
respuestas, texto libre sensible ni adjuntos». Las dos cosas se cumplen a la vez así:

- `field.temporary_parcel.declared` guarda el folio y **si llegó una posición**, no la posición;
- `field.temporary_parcel.decided` guarda el folio, el identificador del marcador, qué decisión se
  tomó y qué predio se nombró.

El **motivo registrado** en la auditoría es *qué se decidió*, no la prosa de la justificación: esa
puede citar lo que dijo un morador en una asamblea, y ya está guardada —bajo RLS— en la fila que es
su sitio. El actor y la fecha son columnas de la propia fila.

## 9. Lo que no se construyó

- **Nada ejecuta una entrega desde aquí.** Resolver un temporal no encola una importación, no
  notifica a nadie y no cambia la etapa del corredor;
- **no hay fusión de temporales.** Dos marcadores que resultan ser la misma casa se resuelven cada
  uno, uno de ellos como `DISMISSED`, con su motivo. Una fusión sería una tercera cosa que borra dos
  declaraciones;
- **no hay propuesta automática por cercanía** (§4), ni siquiera como orden de la lista;
- **no hay vista del cliente.** Un predio que falta en la cartografía es trabajo interno, y el
  portal es una publicación compuesta (ADR-027), no un espejo;
- **no llama a ningún modelo.**

## Consecuencias

- El catálogo de permisos gana una clave; el de capacidades **no** cambia y sigue teniendo catorce.
- `FIELD_SYNC_PROTOCOL_VERSION` **no** cambia: agregar un tipo de comando no lo mueve, porque un
  dispositivo instalado nunca envía un discriminante nuevo y `commandResultSchema` no ganó campos.
- La cola vive en *Cartografía y predios*, no en *Trabajo de campo*, porque la pregunta que hace es
  cartográfica.
- ~~Queda pendiente, y se registra como tal: la asociación «Asociar a temporal» desde el teléfono
  —el tipo de vínculo y el permiso ya existen— y la pantalla propia del técnico para sus
  temporales en EIA Field.~~ **Entregado el 12 dic 2026** (TD-171, `docs/FIELD_TEMPORARY_PARCELS.md`):
  la sección *Predios temporales* de *Mi trabajo*, la pantalla de declaración y «Asociar a temporal»
  sobre un borrador. Con ello se corrigió lo que esta decisión dio por escrito y no lo estaba: un
  vínculo `TEMPORARY_PARCEL` **no se podía escribir**, porque el dominio aceptaba la variante, el
  CHECK de la migración 0073 exigía `temporary_parcel_id` y nada en el trayecto lo ponía. La
  negativa `temporary_parcel_not_open` es nueva: un folio que Cartografía ya resolvió no es destino
  para una entrevista capturada después, porque la decisión se tomó sobre las capturas que existían
  entonces. El octavo comando v4 es `temporary.link` —tipo nuevo, versión sin mover, migración 0075
  para su literal de recibo—.
