---
"@eia/application": patch
---

Liberar un predio y empezar una visita ya no se solapan

*Dejar el predio sin responsable* comprueba que ninguna ficha lleve visita, respuesta ni fotografía
y después cancela todas las vivas, bajo el candado del proyecto. Iniciar una visita era el acto que
vuelve verdadera la primera condición y no tomaba ese candado: una captura que empezaba mientras la
cancelación seguía sin confirmar leía la asignación como estaba antes —`PENDING`—, escribía la
visita contra ella y luego la pasaba a `IN_PROGRESS`, de modo que una ficha cancelada volvía a la
vida llevando una visita que la liberación acababa de certificar que no existía.

`startVisit` toma ahora el mismo candado antes de leer. Alcanza para los tres tipos de evidencia:
un borrador, una respuesta enviada y una fotografía exigen todos una visita que esa función creó.
Los comandos del teléfono llegan de uno en uno, así que lo que se serializa es una transacción
corta por captura.

También queda corregida en ADR-047 la descripción del retroceso de la migración 0070: con un predio
ya liberado y reasignado existen una fila cancelada y una viva con la misma clave, así que recrear
el índice anterior **falla** en lugar de volver a un estado anterior.
