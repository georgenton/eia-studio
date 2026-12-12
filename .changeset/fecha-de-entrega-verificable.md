---
"@eia/application": patch
---

La fecha de una entrega cartográfica se comprueba antes de tocar el destino.

`receivedAt` llegaba a dos inserciones como `timestamptz` validado sólo como texto de 4 a 40
caracteres, así que la fecha con la que viene rotulada la propia entrega — `11 dic 2026` — pasaba la
validación, `plan` respondía `applicable: true` y `apply` abortaba en la primera inserción. Nada
quedaba escrito, porque la importación entera es una transacción; pero una previsualización que
aprueba lo que la escritura rechaza enseña al operador que la previsualización no significa nada.

Ahora el esquema exige ISO-8601 — fecha (`2026-12-11`) o instante — y comprueba contra el calendario
en lugar de delegar en el intérprete, porque `Date.parse("2026-02-31")` responde 3 de marzo mientras
PostgreSQL lo rechaza. ISO y no un formato local, porque `11/12/2026` son dos días distintos según
quién lo lea y la fecha de una entrega es evidencia.
