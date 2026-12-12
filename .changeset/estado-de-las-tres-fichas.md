---
"@eia/field": patch
---

Una ficha que el servidor ya tiene no se ofrece como *Sin iniciar*, y la tarjeta de predio dice
cuántas de las tres están enviadas.

**Lo que leía mal.** La tarjeta y la pantalla de asignación preguntaban una sola cosa —«¿tiene este
teléfono un borrador?»— y la ausencia de una fila local no es prueba de que nadie haya capturado
nada. En una instalación limpia, con el servidor sosteniendo la asignación como `COMPLETED` y su
respuesta como `SUBMITTED`, el predio aparecía *Sin iniciar* y ofrecía *Iniciar visita* y las tres
cámaras sobre una entrevista terminada. Ahora se lee también lo que el servidor afirma: la ficha
entregada se muestra enviada, no se ofrece captura nueva —y tampoco se descarga ni se muestra lo que
se respondió, que es permiso aparte—, y una ficha empezada en otro dispositivo pide una persona en
lugar de invitar a capturarla otra vez. Un borrador local frente a una respuesta ya enviada conserva
las dos: no se sobrescribe ninguna.

**Lo que decía mal.** El resumen de un predio era una sola palabra, la del estado más urgente, así
que con una ficha ya sincronizada seguía diciendo *Sin iniciar*. Ninguna palabra es verdadera de tres
fichas: la tarjeta ahora lee *1 enviada · 2 disponibles*, y una ficha opcional que nadie empezó sigue
sin contar como deuda de sincronización.

**El orden.** Las tres fichas se ofrecían alfabéticamente, lo que pone la segunda de la entrega
primero. El teléfono conserva el orden en que el servidor las envió (TD-165); la tarjeta muestra una
etiqueta corta para elegir y la ficha abierta muestra el título oficial completo, sin abreviarlo.

**Y la base de datos a la que pertenece lo que el teléfono tiene.** Cuando los datos operativos de un
entorno se vacían, el mismo correo, el mismo *slug* y el mismo código de predio vuelven a existir
sobre filas distintas. El ámbito local pasa a ser los identificadores que acuña el servidor: una orden
en cola contra otra base se marca *rechazada*, no se reenvía y no se borra; lo que no se había
entregado se aparta primero en el propio teléfono, donde se puede leer; una fotografía o un borrador
no se re-atribuyen a otro predio porque coincida el código; y el Centro de sincronización distingue
con esas palabras *lo que este teléfono todavía tiene* de *lo que el servidor confirmó* — vaciar el
servidor no vacía un móvil desconectado, y nada en la aplicación lo insinúa (TD-166).

Migración local 13, aditiva: ninguna sentencia borra ni modifica una fila.
