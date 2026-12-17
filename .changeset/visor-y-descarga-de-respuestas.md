---
"@eia/domain": minor
"@eia/application": minor
"@eia/i18n": minor
"@eia/web": minor
---

Encuestas y respuestas: abrir una encuesta recibida, leer sus preguntas y respuestas, y descargarlas

Trabajo de campo gana *Encuestas y respuestas*: una lista de lo que el servidor ha recibido —enviadas
y borradores ya sincronizados—, un detalle **de sólo lectura** de cada entrevista contra la versión
de la ficha con la que se contestó, y la descarga en `.xlsx` y CSV, por encuesta y del conjunto que
cumple el filtro.

Una pregunta sin contestar, una respuesta reservada y una respuesta con valor son tres estados
distintos y los tres se escriben: un cero, un «No» y una opción *Ninguna* nunca son una celda vacía.

Permiso nuevo `field.responses.export`, distinto de `field.responses.read`: leer una entrevista en
pantalla y sacar el conjunto a un archivo no son el mismo acto. El valor personal exige además
`pii.export`, que `COORDINATOR` ahora tiene. Cada descarga queda registrada en `audit.log` con el
filtro descrito y las cuentas, sin una sola respuesta dentro.
