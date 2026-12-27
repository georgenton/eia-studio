# ADR-062 — El propietario de la cartografía es una referencia, no un informante

- **Estado:** Propuesta
- **Fecha:** 26 de diciembre de 2026
- **Decide:** cómo entra en el producto el nombre que la entrega cartográfica adscribe a cada
  predio, quién puede leerlo y qué no se le permite llegar a ser
- **Enmienda:** nada. Añade una tabla al esquema `pii` y un campo negociado al paquete móvil
- **Relacionado:** ADR-031 (una clave no lleva nombre), ADR-041 (`supports`), ADR-045 (la entrega
  llega por etapas), ADR-056 (la respuesta personal tiene destino propio), SECURITY.md §10, §10b

## El problema

La entrega de la vía *Y de San Pablo – Los Naranjos – 25 de Julio* trae 122 polígonos y, en el
campo `propietari` de cada fila, el nombre de una persona: 92 útiles, 29 vacíos y uno que dice
literalmente `SIN DATO`. Hay 60 nombres distintos para esos 92 predios, así que un nombre se
repite y emparejar por nombre sería ambiguo; el DOCX que los acompaña son 60 entradas sin ningún
código, de modo que corrobora el conjunto y no aporta ninguna correspondencia.

El importador cartográfico no guarda ese campo y `app.parcel` no tiene dónde ponerlo. El resultado
es que importar los polígonos no precarga nada: ni coordinación ve a quién corresponde un predio
antes de repartirlo, ni el técnico llega sabiendo con quién va a hablar.

Las tres salidas fáciles son las tres equivocadas:

- **escribirlo en un campo de texto del predio** — sector, nota, un identificador de negocio —
  pone un dato personal en una tabla que se lee sin `pii.read` y que viaja a mapas y recuentos;
- **crear una encuesta para alojarlo** fabrica una entrevista que nadie hizo;
- **dárselo a toda la brigada** reparte el padrón entero de la vía a cada teléfono.

## La decisión

**Una referencia de propietario es una afirmación de la cartografía sobre un predio, guardada
aparte, atribuida a su fuente, y entregada sólo a quien tiene que repartir o ya tiene ese predio
asignado.**

Cinco consecuencias, y cada una es una restricción:

### 1. Vive en `pii`, no en `app`

`pii.parcel_owner_reference`. Es el nombre de una persona identificable, y SECURITY.md §10 ya dice
dónde van esos. `app.parcel` no gana ninguna columna, así que ninguna consulta escrita para el
mapa, el tablero o un recuento puede devolverlo por accidente.

### 2. Se identifica por fuente y código, no por predio

La clave es *(organización, proyecto, **fuente**, código)* con el código **como texto**: `001` es
`001` y nunca `1`. Se adelanta antes de que exista el predio —la cartografía está bloqueada por el
eje y la referencia no— y por eso `parcel_id` es nulo al principio.

Dos estados, distinguibles por ese nulo:

| | `parcel_id` | significa |
|---|---|---|
| **importada sin vincular** | `null` | la entrega dice esto; todavía no hay predio |
| **vinculada** | el predio | se resolvió organización + proyecto + código contra el predio real |

La vinculación posterior es idempotente por esa terna. **Una correspondencia ambigua se informa y
no se vincula**: dos referencias vigentes para un mismo código, o un código que no existe en la
cartografía importada, son hallazgos que se reportan, no filas que se eligen en silencio.

### 3. La fuente es parte del dato, y la identidad de una entrega no es su nombre

Cada fila guarda el archivo del que salió, su huella y la fecha, y un `provenance_id` como todo lo
demás. Una segunda entrega del mismo proyecto **no pisa** la primera: entra como otra fuente, y
cuál está vigente lo dice una marca explícita, nunca el orden de inserción. Dos fuentes que se
contradicen sobre un código es un hallazgo.

Lo que una revisión encontró, y que merece decirse aparte: *(fuente, código)* **no acredita que una
entrega sea la misma entrega**. Un archivo corregido conservando el nombre choca contra las mismas
filas, y un `ON CONFLICT DO NOTHING` lo contaría como «sin cambios» aunque el propietario fuera
otro. Así que la carga contrasta **huella, fecha y valor literal** contra lo guardado:

- idéntico en las tres cosas → **reintento inocuo**, no escribe nada;
- cualquier diferencia → **divergencia explícita**, y la entrega **entera** se detiene antes de
  escribir una sola fila. Escribir las nuevas e informar de las divergentes dejaría la fuente con
  parte de un archivo y parte de otro, que es precisamente la mezcla silenciosa que esto impide.
  Quien corrigió la entrega tiene que decir bajo qué identidad entra.

`SIN DATO` **no es una persona**: se conserva como lo que la entrega dijo, y cuenta entre los 30
por confirmar, no entre los 92.

### 4. Quién la lee: el que reparte y el que ya tiene el predio

Ésta es la parte que obligó a escribir un ADR en vez de una migración.

Irene coordina el reparto y **no tiene `pii.read`** — ni debe tenerlo: ese permiso abre lo que una
familia respondió (ADR-056), que es otra cosa. Y concedérselo global para que vea un nombre de
catastro sería abrir todo lo demás.

Así que la política de lectura admite **dos puertas, ninguna global**:

- `app.pii_access` — quien ya podía leer datos personales del proyecto;
- `app.owner_reference_access`, puesta por la capa de aplicación desde **`field.assignments.manage`**,
  que es exactamente *«esta persona decide qué predio va a quién»*.

Y una tercera, más estrecha, para el técnico: **sólo las filas de los predios que tiene asignados**,
por un `EXISTS` sobre `app.field_assignment` con su propia membresía. Antes de tener asignaciones no
recibe ninguna. Esto es control de base y de servidor, no un filtro de pantalla.

### 5. Es una referencia por confirmar, y lo dice en la pantalla

Se muestra siempre como **«Propietario según cartografía — pendiente de confirmar»**. Nunca como
*propietario*, nunca como *informante* y nunca como una respuesta.

Si el cuestionario tiene una pregunta que corresponde al propietario, el producto puede **sugerir**
el valor y el técnico lo acepta o no. No rellena informante, ni consentimiento, ni otra respuesta, y
**no sobrescribe una respuesta existente** — la inmutabilidad de la respuesta (regla 9) no se toca.

### 6. Lo que la entrega dijo se defiende en dos capas

`GRANT UPDATE` se concede **columna por columna** —`is_current`, `parcel_id`, `linked_at`— y un
disparador comprueba las demás escritas **en negativo**: todo menos esas tres. Dos capas para lo
mismo, a propósito, y la razón es un defecto real: la primera versión tenía el `GRANT` sobre la
tabla entera y un disparador que enumeraba columnas en positivo, y así olvidaba `id` y `created_at`
— una fila cuyo identificador o fecha se puede mover es una cita que cambia de autor o de fecha.
Escrita en negativo, una columna añadida en el futuro queda protegida por omisión.

No hay `DELETE`. Retirar una referencia es `is_current = false` con un motivo legible, y la fila se
queda.

### 7. El predio vinculado es del mismo proyecto, por clave foránea

La clave lleva **organización, proyecto y predio**. Con `(tenant_id, parcel_id)` una referencia del
proyecto A podía apuntar a un predio del proyecto B de la misma organización sin infringir nada: el
caso de uso filtraba por proyecto, pero la base no lo garantizaba, y lo que el producto promete no
puede descansar en que ninguna ruta se equivoque nunca. Para que esa clave exista, `app.parcel` gana
`UNIQUE (tenant_id, project_id, id)`.

El `CHECK` que queda comprueba lo otro, y ahora su nombre lo dice: `parcel_id` y `linked_at` son
nulos a la vez o no lo es ninguno.

### 8. Quién lo hizo y bajo qué entrega queda registrado

`gis.owner_reference.imported`, `.linked` y `.withdrawn`, en la transacción del caso de uso. La fila
lleva la fuente —etiqueta, huella y fecha— y recuentos, porque *bajo qué entrega decimos esto* es lo
que hay que poder responder después. **Nunca un nombre**: es un dato personal que vive en `pii`
precisamente para no leerse sin permiso, y copiarlo al registro lo pondría donde `audit.read` basta
para verlo. Una prueba lo afirma buscando cada nombre de la entrega sintética en `details`.

## Compatibilidad

El paquete móvil es `.strict()`: un campo inesperado rompe una APK anterior. La referencia viaja
sólo a clientes que declaren `ownerReference` en `supports` (ADR-041). **La APK 31 sigue
descargando y sincronizando exactamente igual**, y eso se prueba, no se supone.

## Lo que esta decisión no hace

No crea predios, ni lados, ni abscisas, ni visitas, ni encuestas. No sustituye al eje: sin él no hay
predio al que vincular. No afirma titularidad: la entrega dice un nombre y el campo lo confirma.
