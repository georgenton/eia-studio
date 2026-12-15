---
"@eia/application": minor
"@eia/web": minor
"@eia/db": minor
"@eia/i18n": patch
---

Adoptar un cuestionario corregido sin destruir la operación que ya corrió

Un proyecto publica la v2 de una ficha después de que los técnicos ya salieron con la v1. El relevo
—preparar la campaña sobre la v2, cerrar la v1, activar la sucesora y repartir los predios— estaba
impedido en tres sitios distintos, y ninguno de los tres se veía hasta intentarlo:

- **La interfaz no ofrecía la v2.** Un solo campo respondía dos preguntas distintas: *esta versión ya
  tiene campaña* y *esta ficha está en campo*. Al filtrar por la segunda, toda versión de una ficha en
  campo quedaba fuera, incluida la corregida que alguien acababa de publicar.
- **Un responsable histórico bloqueaba el nuevo operativo.** La regla «un predio, una persona»
  (migración 0068) comparaba asignaciones de campañas **cerradas**, así que el predio sólo podía
  volver a quien lo tuvo bajo la v1; dárselo a otro técnico se rechazaba como `unique_violation`.
- **El tablero mezclaba las dos operaciones.** Una ficha se emparejaba con cualquier asignación viva
  de su plantilla, así que tras el relevo la tarjeta mostraba la etiqueta de la versión nueva sobre
  la asignación de la vieja — y, al creerla asignada, no ofrecía *Asignar*, con lo que la campaña
  sucesora nunca reunía la asignación que necesita para activarse.

Además: *Cerrar esta campaña* existe ahora en la superficie que muestra la campaña, con sus
consecuencias dichas antes de confirmar; y `supersedeOtherCampaigns` queda acotado a las campañas de
**su propia ficha**, porque con tres instrumentos cerraba las otras dos.

Nada de historia se toca: ninguna asignación se cancela, mueve o borra, y una ficha ya respondida
conserva para siempre la versión con la que se preguntó.
