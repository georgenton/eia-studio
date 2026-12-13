# ADR-050 — Un borrador se puede ubicar, y ubicar no es entregar

- **Estado**: Proposed
- **Fecha**: 12 de diciembre de 2026
- **Contexto de entrega**: Producción V1, salida de brigada del 14–15 de diciembre de 2026
- **Enmienda**: la regla de la migración 0066 según la cual solo una entrevista **enviada** podía
  recibir un destino
- **Relacionados**: ADR-028 (EIA Field: el dispositivo manda comandos, no filas), ADR-032 (una
  fotografía es evidencia de una visita), ADR-038 (una corrección es una respuesta nueva), ADR-016
  (no enumerar: 404 antes que 403), ADR-025 (un valor almacenado no se muestra; se muestra una
  etiqueta suya)
- **Migración**: `0072_loose_link_sync_commands.sql` (dos literales de enum; ninguna tabla, ninguna
  columna, ninguna política)

## El problema que lo motiva

La captura suelta existe para la entrevista que se levanta **antes** de que exista su destino: una
asamblea, un recorrido, un predio que todavía no está en la cartografía. La migración 0066 la
modeló bien —folio, respuestas, fotografías, destino aparte— y le puso una condición que al
probarla resultó ser un círculo cerrado:

> `assertLooseLinkAllowed` rechazaba con `capture_not_submitted` cualquier captura que no estuviera
> enviada.

Y una ficha de levantamiento **no se puede enviar sin número oficial de predio**, porque esa es una
pregunta obligatoria de la ficha entregada. De modo que:

1. el técnico entrevista a un hogar cuyo predio no está en la cartografía;
2. no puede enviar la ficha, porque falta el número;
3. no puede decir a qué predio pertenece, porque la captura no está enviada;
4. Cartografía nunca se entera de que ese predio existe;
5. el número nunca llega, y alguien tiene que volver a entrevistar al hogar.

El paso 3 es el único artificial de los cinco. El motivo que lo justificaba —«decidir sobre
respuestas que nadie ha terminado de dar sería decidir por el técnico»— confunde dos actos que esta
decisión separa.

## La decisión

### 1. Ubicar no es entregar

Registrar un destino **no** crea una visita, **no** envía respuestas, **no** consume una asignación
y **no** acredita cobertura. Es una afirmación territorial sobre dónde se levantó una entrevista, y
no una afirmación sobre lo que la entrevista dice. Por eso puede hacerse sobre un borrador sin que
nada quede dicho de más: las respuestas siguen siendo un borrador editable por su autor, y el
cálculo de cobertura sigue contando lo que contaba.

La prueba de integración lo asienta: después de ubicar un borrador, el estado de la entrevista
sigue siendo `DRAFT` y `app.field_visit` sigue vacía.

### 2. Lo que se protege es de quién es el trabajo, no si está terminado

`capture_not_submitted` se sustituye por `another_technicians_capture`, y la regla pasa a ser:

> puede ubicar una captura **quien la levantó**, o **quien coordina** (`field.corrections.request`).

Un segundo técnico no decide nada sobre la entrevista de otro —y de hecho ni la ve, porque la
política de fila de 0066 ya dice *es mía o tengo `field.responses.read`*, así que el caso de uso
responde **404** y no discute la existencia del folio (ADR-016). La negativa del dominio queda
detrás como segunda capa, para un modelo de lectura que algún día se escriba sin el predicado.

En la aplicación son **dos permisos en una puerta**: `field.corrections.request` (coordinación,
decidir sobre trabajo ajeno) o `field.capture` (el técnico, sobre el suyo); la mitad de propiedad la
comprueba el dominio contra la fila, no se infiere del permiso. Quien no tiene ninguno de los dos
—un REVIEWER, por ejemplo— es rechazado antes de leer fila alguna. **No se creó ningún permiso
nuevo**: ninguno de los dos actos es un dato que alguien no pudiera ya ver.

### 3. Deshacer un destino es otra fila, no una enmienda

Un folio vinculado a la vía equivocada en mitad de una asamblea tiene que poder desvincularse, y la
secuencia —se vinculó, se notó, se deshizo— **es** el registro. `withdrawLooseCaptureLink` escribe
una fila que sustituye al vínculo vigente y que deliberadamente **no es primaria**: el destino
anterior deja de estar vigente, ninguno lo reemplaza, el folio vuelve a leerse `UNLINKED` y las dos
decisiones conservan su autor y su motivo. No se actualiza ni se borra nada, que es lo que la tabla
garantiza por *grant* y por *trigger* de todos modos.

Deshacer un vínculo que ya no es el vigente se rechaza por su nombre (`not_the_live_link`) en vez de
aplicarse a lo que esté vigente ahora: quien lo pide leyó una pantalla que ya cambió, y hacerlo de
todas formas desharía una decisión que nunca vio.

### 4. Volver a ubicar después de deshacer lo encadena el servidor

El índice único parcial de 0066 es `WHERE is_primary AND supersedes_link_id IS NULL`, así que la
primera ubicación ocupa esa ranura para siempre y toda ubicación posterior cuelga de la cadena.
Después de deshacer, el folio **no tiene destino**, de modo que volver a ubicarlo es una decisión
nueva y no la corrección de nada: no hay nada que una persona pueda nombrar, y pedirle que nombre
una fila que no ve sería pedirle que lleve la contabilidad de la tabla. El servidor encadena la
nueva ubicación sobre la fila de retiro.

Una fila de retiro es la única que **no** es primaria y **sí** sustituye a algo; una referencia
adicional no es primaria y no sustituye a nada. Esa diferencia es la que distingue *el destino se
deshizo* de *otra persona lo tiene ahora mismo*, que sigue respondiendo
`another_primary_link_exists`.

### 5. Tres ejes, y una línea que los resume

`readLooseCaptureStanding` devuelve tres hechos separados —si la entrevista está terminada, si el
servidor la tiene, si alguien sabe a dónde pertenece— más las fotografías pendientes aparte, y
deriva de ellos el rótulo único de la tarjeta: **«Guardado en este teléfono» · «Respaldado en
servidor» · «Pendiente de Cartografía» · «Enviada»**.

Dos reglas son la decisión:

- **«Respaldado en servidor» se afirma solo con confirmación del servidor.** Una captura enviada en
  el dispositivo y todavía sin acuse sigue siendo «Guardado en este teléfono», aunque el técnico ya
  haya tocado *Enviar*. Decir «Enviada» ahí es la afirmación que cuesta un día de trabajo de campo
  cuando resulta falsa. Es la misma distinción que ADR-032 hizo con la fotografía: el archivo local
  se libera con el acuse de la fila, nunca con el 200 del transporte.
- **Las fotografías se cuentan aparte.** Una captura cuyas respuestas llegaron y cuyas tres
  fotografías no, **no** está respaldada en el sentido en que lo pregunta quien está decidiendo si
  ya puede irse a casa.

En la web, donde todo lo que se ve está en el servidor por definición, el rótulo que no puede
conocerse no se finge: la bandeja muestra el eje territorial que ya mostraba y, desde ahora, un chip
que distingue un borrador de una entrevista terminada, porque ubicar borradores los trae a esa cola.
Los cuatro rótulos completos son del teléfono, que es quien sabe lo que todavía tiene encima.

> **Addendum del 12 de diciembre de 2026 (bloque 4D de la orden).** Lo escrito arriba describe la
> decisión; durante la prueba en staging se comprobó que la **tarjeta del teléfono no la aplicaba**:
> mostraba un chip de estado y, al lado, un «Sin predio asignado todavía» escrito a mano, y
> `readLooseCaptureStanding` no se llamaba desde ninguna pantalla. Los tres ejes se leen ahora en
> `readStandingOfCapture` (`apps/field/src/db/loose-repo.ts`) de `server_id`, de la vinculación viva
> y de `server_media_id is null`, y la tarjeta los muestra por separado con las fotografías contadas
> aparte. La cuarta cláusula —*no acredita cobertura*— quedó además comprobada a través de los
> modelos de lectura que llama una pantalla, y no sólo por la forma de la unión en SQL.

### 6. Dos comandos nuevos y ninguna versión de protocolo nueva

`loose.link` y `loose.link.withdraw` se suman a los cuatro de v4 **sin** tocar
`FIELD_SYNC_PROTOCOL_VERSION`, por la regla ya escrita en `COMMAND_TYPES`: un discriminante nuevo no
cambia el significado de ninguno anterior, un dispositivo viejo nunca lo manda, y
`commandResultSchema` no ganó ningún campo —que es lo que sí rompería el `.strict()` de una copia
instalada. El APK 17 distribuido sigue entendiendo todo lo que recibe.

El identificador del vínculo vuelve en `message`, porque lo acuña el servidor y un teléfono no puede
deshacer una ubicación que no sabe nombrar. `isPrimary` no viaja: un técnico que dice dónde
pertenece su entrevista está declarando el destino, no agregando una referencia secundaria.

## Consecuencias

- Un predio ausente de la cartografía llega a Cartografía por la vía del técnico que estuvo ahí, sin
  que nadie reentreviste a un hogar y sin que el producto invente un número de predio.
- La diferencia entre *guardado*, *respaldado*, *pendiente de Cartografía* y *enviada* es legible, y
  la segunda nunca se afirma sin acuse.
- El historial de un folio puede tener más filas que antes —ubicación, retiro, ubicación— y todas
  conservan autor, fecha y motivo. Ninguna se reescribe.
- Queda pendiente la mitad del teléfono: la pantalla de *Asociar a temporal*, las pestañas de *Mi
  trabajo* y los predios temporales (bloque 4A/4C de la orden). Los comandos ya existen, así que ese
  trabajo es de aplicación y no vuelve a tocar el protocolo.
- `app.field_loose_capture_link` no cambió de forma: sigue siendo *append-only* por *grant* y por
  *trigger*, con el mismo índice parcial, la misma política de inserción —que ya admitía al autor— y
  las mismas restricciones de linaje.
