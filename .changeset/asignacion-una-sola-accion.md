---
"@eia/web": minor
"@eia/application": minor
"@eia/domain": minor
"@eia/i18n": patch
---

Asignar un predio es una sola acción, en una sola pantalla, y antes del primer clic el producto
pregunta qué es este operativo.

Tres defectos que una auditoría encontró ejercitando el código de #116/#117, no leyéndolo.

**Había dos superficies de asignación.** *Asignaciones* dibujaba el tablero predial y, debajo, el
tablero por campaña. Asignar desde el de abajo entregaba una ficha de las tres sin decirlo, y
cambiar después el técnico de una fila devolvía un `unique_violation` del disparador de la
migración 0068 (TD-157). El tablero por campaña se elimina; en su lugar la tarjeta del predio gana
*Cambiar de responsable*, que mueve **todas** las fichas vivas del predio en una sola sentencia —
un bucle fila a fila pasa por un estado con dos responsables y lo rechaza el propio disparador.
Quitar una superficie no es autorización: los dos actos estrechos siguen existiendo y ahora se
niegan a dejar un predio a medio asignar, nombrando el acto que corresponde. Una revisita de
corrección no se toca (ADR-038). *Mi trabajo* en la web pasa a ser una tarjeta por predio con sus
fichas dentro, la misma forma que dibuja el teléfono, agrupada por una regla pura compartida.

**La primera asignación sobre una base de ensayo escribía filas operacionales en vivo.** La
campaña que el acto abre llevaba `LIVE_OPERATIONAL` sin preguntar, y cada visita, respuesta y
fotografía heredaba la etiqueta leyéndola de ella; además una sola pregunta booleana al proyecto
estampaba un régimen sobre asignaciones de campañas distintas. Ahora el régimen se **declara**: lo
dice quien decide, o lo dicen las campañas que el proyecto ya tiene cuando coinciden, y si no hay
ninguna de las dos cosas no se escribe **nada** — ni campaña, ni procedencia, ni asignación. No
hay valor por omisión en ninguna dirección, y una declaración que contradice al proyecto se
rechaza en vez de anularlo en silencio. Cada asignación toma el régimen de su propia campaña.
Nada existente se reetiqueta.

**Una fotografía se confirmaba sin contrastar sus bytes.** El mismo `localId` con otro objeto
almacenado se contestaba como éxito, y un éxito es lo que libera la única copia que hay en el
teléfono; ahora es un `conflict`, que la conserva y la marca para revisión. Lo mismo en
`submitLooseSurvey`: una segunda entrevista con otras respuestas se rechaza en vez de contestarse
«ya enviada», y se conserva en el aparato.

**Cada ficha nombra su predio.** Agrupar por predio dejó la fila de la ficha diciendo sólo el
instrumento, su estado y *Iniciar*: un enlace que no dice de qué hogar es, en una lista de varias
tarjetas. El código del predio pasa a ser el encabezado de la tarjeta y viaja además dentro de cada
fila, visible para un lector de pantalla y ausente de la maquetación.

Sin migración. La decisión está en `docs/DECISIONS/ADR-046-una-sola-superficie-y-un-regimen-declarado.md`.
