---
"@eia/field": patch
---

Las fichas que quedaron marcadas como enviadas sin estarlo se recuperan al actualizar

Antes de la versión local 9, un borrador que el servidor aceptaba llevaba la ficha a `SYNCED` —un
estado terminal—, de modo que el `survey.submit` rechazado después no podía moverla. Esos teléfonos
muestran *sincronizada* sobre respuestas que el servidor nunca guardó, y actualizar la aplicación no
deshace por sí solo lo que escribió el código anterior.

La migración local 10 corrige exactamente las filas que se contradicen: una ficha marcada como
entregada cuyo propio envío está en la bandeja de salida como `FAILED` o `CONFLICT`. Un envío que
falló no pudo entregar nada. Una ficha realmente entregada no tiene envío fallido y no se toca; las
respuestas no se leen ni se reescriben; el recibo rechazado y el error que devolvió el servidor se
conservan tal cual. La ficha vuelve a ser editable, cuenta como pendiente y lleva una frase que
explica qué pasó.

El Centro de sincronización muestra ahora la frase que escribió el servidor en lugar de la etiqueta
genérica, cuando existe.
