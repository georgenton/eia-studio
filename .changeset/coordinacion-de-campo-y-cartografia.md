---
"eia-studio": minor
---

Un rol de proyecto reúne cartografía y coordinación de campo

`FIELD_GIS_COORDINATOR` — *Coordinación de campo y cartografía* — es el noveno rol de proyecto
(ADR-052). Reúne las dos mitades que una membresía no podía tener a la vez: cargar y corregir la
cartografía, y repartir los predios con sus tres fichas. No recibe `pii.read`, `field.responses.read`,
`field.capture`, `project.configure`, `portal.publish` ni `reports.write`, y ninguna de esas
ausencias es accidental: están afirmadas una por una.

Ubicar una entrevista levantada sin predio deja de exigir permiso para leerla. La migración 0078
ensancha el folio y su destino tras un indicador nuevo y, en el mismo movimiento, **endurece**
`app.survey_answer`: su política heredaba de la ficha la condición de propiedad y ahora la lleva
escrita, de modo que ensanchar una política de arriba ya no puede abrir las respuestas por detrás.
La cuenta de respuestas se muestra como *no incluidas en tu rol* en vez de como un cero.
