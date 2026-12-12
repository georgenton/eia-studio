---
"@eia/web": minor
"@eia/application": minor
"@eia/domain": minor
"@eia/i18n": minor
"@eia/db": minor
---

Un predio asignado puede volver a estar disponible. *Dejar sin responsable* cancela en un solo acto
todas las fichas vivas del predio, que vuelve a contar como disponible y puede asignarse desde cero;
lo ya levantado se rechaza y la respuesta nombra la revisita. Cierra TD-169 (ADR-047).

La migración 0070 corrige el índice único de 0051, cuyo comentario ya decía «one live ORDINARY
assignment» mientras el predicado no excluía las canceladas: sin ella el tablero habría mostrado el
predio libre y la primera reasignación habría fallado.
