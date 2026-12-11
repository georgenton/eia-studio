---
"@eia/field": patch
---

Una asignación abre su propio formulario, y un teléfono no mueve el trabajo de otro técnico

**El instrumento.** El pull escribía las asignaciones de los tres cuestionarios en una sola llamada
sin nombrar el instrumento, y el escritor local rellena una campaña ausente con la fila 1 del
paquete: una asignación de la segunda campaña quedaba guardada como la primera, y la fila sobrevivía
a cerrar y reabrir. Además la cláusula `on conflict` leía `excluded`, que ya traía el sustituto, de
modo que una segunda escritura sin instrumento sobrescribía una campaña correcta. Ahora el respaldo
sólo actúa al insertar, la actualización lee el valor que el llamante dio —o conserva el que la fila
ya tenía—, el reconciliador dejó de exponer la lista aplanada que hacía posible el error, y el motor
resuelve las definiciones **antes** de sustituir nada y escribe un snapshot coherente en una sola
transacción. Una sincronización que no consigue descargar las definiciones ya no se declara
completa: falla, sin tocar lo local.

**El aislamiento.** La comprobación de propietario existía sólo en la pantalla, y la sincronización
automática es un efecto que se ejecuta antes de que el render decida qué pantalla mostrar. Un
segundo técnico que iniciaba sesión en el teléfono de un compañero, al volver la señal, lanzaba una
ejecución sobre la cola del primero. Ahora el motor pregunta también, contra la base local y no
contra el estado de una pantalla, y rechaza antes de leer un solo comando. El rechazo conserva el
trabajo: no borra nada y dice quién debe sincronizarlo.
