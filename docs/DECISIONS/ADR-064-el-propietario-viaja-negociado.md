# ADR-064 — El propietario de la cartografía viaja al teléfono, negociado

- **Estado:** Aceptada
- **Fecha:** 26 de diciembre de 2026
- **Enmienda a:** ADR-062 (el propietario de la cartografía es una referencia), y al comentario de
  `packParcelContextSchema` que decía *«No owner … The absence is structural, not a filter»*
- **Relacionadas:** ADR-028 (el teléfono no acuña permisos), ADR-041 y ADR-042 (lo que el cliente
  declara entender), migración 0089 (la política estrecha), SECURITY.md §10b y §10e

## Contexto

ADR-062 importó, por predio, el nombre que la cartografía entregada escribe contra cada código, y lo
dejó donde se podía proteger: `pii.parcel_owner_reference`, con una política de tres ramas —quien ya
lee datos personales del proyecto, quien reparte, y el técnico **sólo** en los predios que tiene
asignados—. Esa tercera rama se escribió en diciembre y hasta ahora no tenía lector: 122 filas
cargadas y vinculadas, y ninguna pantalla que las mostrara.

Tener la fila no cumple el requisito. Quien tiene que comprobar el nombre es quien llama a la
puerta, y lo hace sin señal.

## Decisión

El propietario viaja en el Paquete de Campo y en el *pull*, **negociado**, y se muestra en el
tablero de coordinación y en el predio asignado del teléfono.

### 1 · Negociado, no versionado

Los objetos del paquete son `.strict()`: una clave que un binario instalado no conoce no es un campo
que ignore, es un rechazo —y un rechazo aquí es un técnico que no puede descargar trabajo. Subir
`FIELD_SYNC_PROTOCOL_VERSION` habría contado esa misma historia como *«su aplicación es más antigua
que este servidor»*, que es honesto pero deja sin propietario a la APK 1, ya distribuida.

Se usa el mecanismo que ADR-041 ya construyó para esto: `supports.ownerReference`. Un cliente que lo
declara recibe el campo; uno que no, recibe **exactamente** el objeto que lleva parseando desde
ayer, y el servidor ni siquiera lee las filas. La versión del protocolo no se mueve.

### 2 · Dos ausencias que no son la misma

La clave ausente y la clave con valor nulo significan cosas distintas, y el producto no las
colapsa en ningún punto del camino:

| Dónde | «No se mandó» | «La cartografía no nombra a nadie» |
|---|---|---|
| Contrato | la clave no está (`.optional()`) | `{ value: null }` |
| Base local | `owner_reference_known = 0` | `known = 1`, `value` nulo |
| Tablero web | la celda no aparece | *Cartografía sin propietario* |
| Teléfono | no se dibuja el bloque | *Sin dato en la cartografía* |

Un solo nulo haría que *no lo pedimos*, *no vino* y *no hay propietario* se leyeran igual. Los dos
primeros son un hueco; el tercero es un dato de la entrega, y es justamente el que hay que reportar.

### 3 · Ofrecido a la pregunta, nunca puesto en ella

Dos de los tres cuestionarios preguntan quién es el propietario: `a_owner_names` en la ficha de
áreas afectadas y `s_owner_name` en la socioeconómica. A esas dos —**identificadas por código**, no
por lo que diga el enunciado— se ofrece el valor con un botón.

El código y no el enunciado, porque el enunciado cambia y el código viene de la importación oficial;
y porque buscar «propietario» en el texto habría ofrecido un nombre a *¿el propietario reside en el
predio?*, que es una pregunta de sí o no donde un nombre simplemente está mal. Cuáles de esos
códigos existen de verdad lo resuelve el servidor contra la definición publicada, así que un
cuestionario sin campo de propietario no gana uno.

Se ofrece **sólo mientras la casilla está vacía**. Rellenar encima de lo que el técnico ya escribió
sería sobrescribir una respuesta, y eso no lo hace este producto (invariante 9). Pulsar el botón es
el acto del técnico en la puerta: desde ahí la respuesta es suya y se corrige como cualquier otra.
La referencia original no se toca: sigue siendo una cita de la entrega, con su procedencia.

### 4 · Lo que esto **no** hace

- **No convierte al propietario en informante.** No crea entrevista, ni visita, ni respuesta, ni
  marca el predio como contestado. Es un dato en la pantalla hasta que alguien lo confirma.
- **No amplía ningún permiso.** No se otorga `pii.read` a nadie. Quien ve la referencia la ve por
  las tres ramas que 0089 ya escribió, y el técnico sólo en los predios con asignación activa.
- **No inventa nombres.** Los 30 predios que la entrega no nombra siguen sin nombrar, y se dicen
  con esas palabras.
- **No cambia el destino de la respuesta.** `a_owner_names` y `s_owner_name` son `PERSONAL`, y su
  valor va donde ADR-056 dice que va.

## Consecuencias

El servidor debe desplegarse **antes** que el cliente que lo necesita, que es el orden natural aquí:
un cliente que declara la bandera contra un servidor que no la conoce recibe su `supports` rechazado
por `.strict()`. El binario que la trae es el código 2 de San Pablo.

La referencia llega con el paquete y con el *pull*, de modo que un predio reasignado después de la
primera descarga también la trae. La base local sube a la versión 17: cuatro columnas, todas
aditivas, ninguna destructiva.

Queda fuera, y se dice: las entrevistas sueltas y los predios provisionales no reciben la
referencia, porque no tienen predio asignado al que atarla mientras no se vinculan.
