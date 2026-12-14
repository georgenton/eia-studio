# ADR-052 — Coordinación de campo y cartografía

- **Estado**: Proposed
- **Fecha**: 14 de diciembre de 2026
- **Contexto de entrega**: Producción V1, revisión con Alexis del 14 de diciembre y salida de
  brigada del 15–16 de diciembre de 2026
- **Relacionados**: ADR-030 (preparar un proyecto no es configurarlo), ADR-037 (escribir la ficha
  no es decidir que se pregunte), ADR-038 (una corrección es una captura nueva), ADR-051 (un predio
  que la cartografía no tiene), ADR-045 (la cartografía entra por etapas), TENANCY.md §2–§3,
  SECURITY.md §10b
- **Migraciones**: `0077_field_gis_coordinator_role.sql` (un valor en el enum) y
  `0078_loose_link_review_access.sql` (un indicador transaccional, tres políticas ensanchadas y
  **una endurecida**)

## El problema que lo motiva

Alexis hace cartografía *y* coordinación de campo. Una membresía de proyecto guarda **un** rol, y
el catálogo no tenía ninguno que reuniera las dos mitades:

| | `geometry.import` | `field.assignments.manage` | `field.temporary_parcels.review` |
|---|---|---|---|
| `GIS_SPECIALIST` | sí | **no** | sí |
| `COORDINATOR` | **no** | sí | sí |
| `PROJECT_DATA_MANAGER` | sí | **no** | no |

Con el catálogo de ayer, Alexis entraba y podía cargar la cartografía o repartir los predios, nunca
las dos cosas, y la salida de brigada necesita las dos el mismo día.

## La decisión

Un rol fijo más: **`FIELD_GIS_COORDINATOR`**, *Coordinación de campo y cartografía*. Once llaves de
proyecto, ninguna de organización.

```
project.intake.read · parcels.read · parcels.write · geometry.import
field.read · field.assignments.manage · field.temporary_parcels.review
field.corrections.request · documents.read · quality.read · provenance.read
```

### Por qué un rol y no una llave más en `COORDINATOR`

Añadir `geometry.import` a `COORDINATOR` era una línea. También habría concedido la escritura que
**reemplaza el territorio de un estudio** a toda coordinación de todo proyecto de todo inquilino,
sin que nadie lo pidiera y sin que nada lo dijera en pantalla. La orden del 14 de diciembre lo
nombra: *«Evita ampliar silenciosamente todos los coordinadores o todos los cartógrafos.»*

Un rol nuevo es aditivo y se concede de una membresía en una: quien no lo tenga sigue exactamente
como estaba. `packages/domain/test/field-gis-coordinator.test.ts` afirma las dos cosas — que el rol
reúne las dos mitades, y que `COORDINATOR` sigue sin `geometry.import` y `GIS_SPECIALIST` sin
`field.assignments.manage` — de modo que tomar la otra salida más adelante sea un cambio visible.

### La forma del rol es lo que le falta

No tiene `pii.read` ni `pii.export`. No tiene `field.responses.read`. No tiene `field.capture`:
coordinar no es capturar. No tiene `field.instruments.publish`, `project.configure`,
`portal.publish`, `reports.write`, `deliverables.approve`, `quality.review` ni ninguna llave
`social.*`. Diecisiete ausencias, afirmadas una por una en una prueba.

## §4 · Ubicar una entrevista no es leerla

Aquí estaba el trabajo de verdad, y no en el rol.

La bandeja de *Encuestas por vincular* exigía `field.responses.read`, y la política de
`app.field_loose_capture` admitía *la fila es mía, o tengo `field.responses.read`*. Las dos
condiciones se escribieron cuando quien abría la bandeja también leía las respuestas. Un rol que
decide **dónde** pertenece una entrevista y no debe leer **qué** se contestó rompe ese supuesto, y
lo rompe de la peor manera posible: sin el cambio de 0078 la bandeja se habría visto **vacía** —
no denegada— para la persona que tiene que resolverla. Es la lectura falsa y verosímil que
SECURITY.md §10b y la TD-045 describen.

Lo que 0078 ensancha es el **folio y su destino**, con un indicador transaccional nuevo
(`app.loose_link_access`, escrito por `withFieldContext` desde `field.corrections.request`, con la
misma forma que `app.field_responses_access`):

- `app.field_loose_capture` — que la entrevista existe, su folio, su comunidad, su ficha;
- `app.survey_instance` — **sólo** las filas cuyo `loose_capture_id` no es nulo, y sólo su estado;
- `app.field_media` — **sólo** las fotografías colgadas de un folio suelto.

Lo que **no** ensancha es `app.survey_answer`.

### La fuga que esto introdujo, y que la prueba encontró

`survey_answer_select` no preguntaba de quién era la ficha: su `EXISTS` sobre `survey_instance`
heredaba esa condición de la política de la ficha. Al ensanchar la de arriba, las respuestas se
abrieron por detrás — y así ocurrió: la prueba de integración leyó **8 respuestas** bajo este rol
antes de la corrección. La condición se escribió entonces **dentro** del `EXISTS`, idéntica a la
que la ficha aplicaba hasta 0077, de modo que la tabla de respuestas deja de depender de lo que
otra política admita. El control negativo es una consulta escrita a mano en la misma transacción:
5 folios visibles, 0 respuestas.

### El cero que no se muestra

Para quien no tiene `field.responses.read`, la cuenta de respuestas que la base puede producir es
0, y 0 se lee como *esta entrevista está vacía*. El modelo de lectura entrega `answerCount: null` y
la pantalla dice *«Respuestas: no incluidas en tu rol»*; el detalle lleva `answersWithheld` y
distingue en palabras las dos ausencias — *nadie la ha contestado todavía* y *tu rol no las lee*.
El cuestionario sí se muestra: una ficha es el formulario, no las respuestas de nadie.

`field.capture` **no** abre la bandeja, aunque sí permita ubicar. El técnico ubica su propia
entrevista desde el teléfono, que entra por el manejador de sincronización y no por esta pantalla.

## Consecuencias

- El catálogo de roles de proyecto pasa de ocho a nueve. Ninguna política de fila se ramifica por
  rol de proyecto, así que el valor nuevo no cambia ningún predicado.
- `app.survey_answer` queda **más** restringida que antes de este cambio, no menos: su condición ya
  no es heredada.
- Queda pendiente, y se declara: este rol no lee el detalle de una respuesta enviada, así que la
  *solicitud de corrección* que sí puede emitir se apoya en lo que vea otra persona. Es
  deliberado — pedir que se vuelva a levantar una ficha no exige leerla — y es una limitación real
  si quien coordina es la única que mira.
