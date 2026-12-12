---
"@eia/domain": patch
"@eia/application": patch
"@eia/field-sync-contract": patch
"@eia/db": patch
"@eia/i18n": patch
"@eia/web": patch
---

Un borrador suelto se puede ubicar, y ubicar no es entregar (ADR-050)

Una entrevista levantada antes de que su predio estuviera en la cartografía no podía recibir un
destino hasta estar enviada, y no podía enviarse sin el número de predio que falta: el número nunca
llegaba y alguien tenía que volver a entrevistar al hogar. Ahora la ubica quien la levantó o quien
coordina, el estado de las respuestas no cambia, y un destino equivocado se deshace con otra fila
que conserva ambas decisiones. Dos comandos de sincronización nuevos (`loose.link`,
`loose.link.withdraw`) sin cambiar la versión del protocolo.
