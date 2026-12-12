# ADR-047 — Un predio puede dejar de ser de alguien, mientras nadie haya estado allí

- **Estado**: Proposed
- **Fecha**: 12 de diciembre de 2026
- **Contexto de entrega**: Producción V1, salida de brigada del 14–15 de diciembre de 2026
- **Amplía**: ADR-046 (una sola superficie para asignar), ADR-044 (un predio se asigna una vez, a
  una sola persona, con todas sus fichas)
- **Relacionados**: ADR-038 (una corrección es una respuesta nueva), ADR-028 (EIA Field: un
  conflicto nunca borra trabajo local), ADR-013 (SQL revisado para índices y políticas)
- **Cierra**: TD-169

## El problema que lo motiva

El producto ofrecía dos actos sobre un predio asignado: *Asignar las encuestas* y *Cambiar de
responsable*. Con los dos se puede corregir **a quién** le toca. Con ninguno se puede corregir
**que le toque a alguien**.

Apareció al retirar un escenario de verificación. Se habían asignado tres predios para demostrar
que asignar funcionaba, y demostrar lo contrario no era posible desde el producto: el tablero
seguía contándolos como tomados y los únicos remedios disponibles eran una sentencia en la base de
datos o dejarlo mal.

No es cuestión de orden. Entregar un proyecto preparado a la persona que va a hacer la primera
asignación exige que los predios estén libres, y «libre» no era un estado al que el producto
pudiera volver.

El disparador de retirada de TD-169 ya decía qué decisión faltaba: *sólo mientras no exista ninguna
visita ni ficha en el predio, auditado, y refutado por el caso contrario*. Este ADR la toma.

## La decisión

**Liberar un predio es cancelar en un solo acto todas sus fichas vivas, y sólo mientras nadie haya
levantado nada.**

1. **El acto es del predio, no de la ficha.** `releaseParcelResponsible` no recibe técnico alguno
   —no hay nada que elegir— y actúa sobre las asignaciones ordinarias vivas del predio en una sola
   sentencia, por la misma razón que la reasignación: el disparador de la migración 0068 se evalúa
   al final de cada sentencia, y una pasada fila a fila atraviesa estados en los que el predio está
   parcialmente tomado.

2. **Todo o nada.** Cada fila se comprueba antes de escribir cualquiera, así que un predio cuya
   segunda ficha lleva una respuesta se informa como «ya tiene trabajo levantado» en lugar de
   quedarse con una ficha libre y dos tomadas.

3. **Se rechaza lo levantado, y se nombra la revisita.** Visita, ficha o fotografía bastan para
   rechazar. La ruta de una respuesta equivocada es una revisita (ADR-038), que es una asignación
   nueva, y nunca la desaparición silenciosa de la que sostiene las respuestas.

4. **Es un predicado propio, no una bandera.** `assertAssignmentReleasable` rechaza hoy los mismos
   hechos que `assertAssignmentReassignable` y **por razones distintas**: mover una ficha con
   respuesta atribuiría el trabajo de una persona a otra; liberarla dejaría esa respuesta colgada de
   una asignación que nadie tiene. Quien lee el rechazo tiene derecho a la razón que le aplica.

5. **Las filas se conservan canceladas, no se borran.** Lo que se planificó, y que se retiró, es
   historia del predio. `field.assignment.released` es su propio verbo en la auditoría —no un
   «reasignado a nadie»— porque quien pregunte «¿a quién se mandó aquí?» merece respuestas
   distintas en los dos casos. La línea lleva identificadores y una cuenta: ni código de predio, ni
   nombre de técnico, ni la nota.

6. **El permiso es el que asigna.** `field.assignments.manage`. Un técnico no puede liberar su
   propio predio: decidir que un predio no se levanta es una decisión de coordinación.

7. **En el teléfono es un conflicto ya conocido.** `CANCELLED` es uno de los conflictos que EIA
   Field entiende (ADR-028): la fila queda *requiere revisión* y **se conserva toda respuesta ya
   capturada**. Por eso mismo una ficha con captura se rechaza aquí en lugar de liberarse y
   reconciliarse después: la vía del conflicto existe para preservar trabajo, no para hacer
   soportable perderlo.

## Lo que esto obligó a corregir

La migración 0051 reescribió la restricción única como índice parcial y su propio comentario llamó
a la regla «one **live** ORDINARY assignment per parcel per campaign». El predicado que escribió
excluía las revisitas de corrección y nada más, de modo que una fila `CANCELLED` seguía ocupando el
par. Mientras la única forma de cancelar una fuese una sentencia en la base de datos, nada podía
notarlo.

Este acto lo nota. Cancelar las fichas dejaba el predio disponible en el tablero y la primera
reasignación fallaba con `unique_violation`, porque el par estaba tomado por una fila que nadie
tiene. **Disponible en el modelo de lectura y rechazado al escribir es el peor de los dos errores
posibles**, porque lo descubre quien actúa.

La migración 0070 extiende el predicado a la regla que el comentario ya enunciaba, y que el
disparador de 0068 siempre aplicó: `AND status <> 'CANCELLED'`. Nada cambia para una asignación
viva —un predio sigue sin poder llevar dos en una campaña—, y eso se prueba con un control negativo
contra la base de datos, por debajo de los casos de uso, porque esa es la capa que la migración
cambió.

## Consecuencias

- La tarjeta del predio gana un control, *Dejar sin responsable*, que **pregunta antes**: es el
  único de la tarjeta que quita trabajo a alguien, y un clic equivocado en un tablero de 170 filas
  es barato de dar.
- El mensaje de resultado tiene su propio hueco en la superficie. «Se devolvieron 3 fichas» y
  «queda a cargo de X» son frases distintas y mostrar una donde ocurrió la otra tergiversaría lo
  que el operador acaba de hacer.
- `field.assignment.released` entra en el vocabulario de auditoría. El catálogo de capacidades no
  cambia: esto es `field.surveys`.
- Un predio liberado puede asignarse desde cero, que es el punto de todo esto, y así se prueba.
- **Lo que no se construye**: liberar una ficha sola —un predio es el trabajo de una persona en
  todas sus fichas (ADR-044)— y liberar un predio con capturas, que seguiría siendo la vía de la
  revisita.

## Dos correcciones al propio registro de esta decisión (12 dic 2026)

### 1 · El retroceso de la migración 0070 no es recrear el índice

La descripción de la PR que trajo esta decisión decía: *«Retroceso: recrear el índice con el
predicado anterior. Eso volvería a bloquear la reasignación de un predio liberado»*. Describe el
efecto y se equivoca en el mecanismo, y la diferencia importa para quien tenga que ejecutarlo.

En cuanto un predio ha sido liberado y reasignado existen en `app.field_assignment` una fila
`CANCELLED` y una fila viva **con el mismo** `(tenant_id, campaign_id, parcel_id)`. El predicado
anterior no excluía las canceladas, así que `CREATE UNIQUE INDEX` con ese predicado **falla**:
`could not create unique index … Key … is duplicated`. No hay un estado al que volver sin decidir
antes qué hacer con esas filas, y las únicas opciones son borrar historia o dejar el índice como
está.

Dicho con precisión: **la migración 0070 no tiene retroceso mientras exista un predio liberado y
reasignado**, y así está probado: `parcel-work.integration.test.ts` libera, reasigna e intenta crear
el índice con el predicado anterior, que la base rechaza. Lo que sí tiene es una propiedad más útil: no cambia nada sobre una asignación viva —
un predio sigue sin poder llevar dos en una campaña— así que no hay nada de lo que haya que
retroceder.

### 2 · Liberar y capturar eran dos actos sobre las mismas filas (ADR-049 cierra la carrera)

`releaseParcelResponsible` comprueba que ninguna ficha del predio lleve visita, respuesta ni
fotografía, y después cancela todas las vivas, todo bajo `lockProjectForOperationChange`. Iniciar
una visita era el acto que vuelve verdadera la primera de esas condiciones y **no tomaba ese
candado**.

Con READ COMMITTED, una captura que empezaba mientras el `CANCELLED` del coordinador seguía sin
confirmar leía la asignación *como estaba antes* —`PENDING`—, escribía la visita contra ella y
después esperaba el `commit` ajeno para pasarla a `IN_PROGRESS`: una ficha cancelada volvía a la
vida llevando una visita que la liberación acababa de certificar que no existía.

`startVisit` toma ahora el mismo candado **antes** de leer. Alcanza para los tres tipos de
evidencia y no sólo para las visitas, porque un borrador, una respuesta enviada y una fotografía
exigen todos una visita que esa función creó. Los comandos del teléfono llegan de uno en uno
(`processWorkSyncCommands`), así que lo que se serializa es una transacción corta por captura.

Probado en `packages/application/test/parcel-work.integration.test.ts` con la intercalación
escrita a mano —una transacción que toma el candado, cancela y **se queda abierta**— en lugar de
con una carrera al azar: sin el candado, el caso falla; con él, la captura pierde y se le dice que
la asignación no está.
