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

### 3. La fuente es parte del dato

Cada fila guarda el archivo del que salió, su huella y la fecha, y un `provenance_id` como todo lo
demás. Una segunda entrega del mismo proyecto **no pisa** la primera: entra como otra fuente, y
cuál está vigente lo dice una marca explícita, nunca el orden de inserción. Dos fuentes que se
contradicen sobre un código es un hallazgo.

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

## Compatibilidad

El paquete móvil es `.strict()`: un campo inesperado rompe una APK anterior. La referencia viaja
sólo a clientes que declaren `ownerReference` en `supports` (ADR-041). **La APK 31 sigue
descargando y sincronizando exactamente igual**, y eso se prueba, no se supone.

## Lo que esta decisión no hace

No crea predios, ni lados, ni abscisas, ni visitas, ni encuestas. No sustituye al eje: sin él no hay
predio al que vincular. No afirma titularidad: la entrega dice un nombre y el campo lo confirma.
