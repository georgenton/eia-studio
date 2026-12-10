---
"@eia/field-sync-contract": patch
"@eia/application": patch
"@eia/field": patch
"@eia/i18n": patch
---

La actualización ordinaria cubre los tres instrumentos, y una ficha nunca se abre en lugar de otra.

El paquete inicial ya respetaba `supports.multiInstrument` y ponía las tres fichas en el teléfono.
La **descarga de cambios** —la que corre cada vez que el técnico pulsa *Sincronizar*— no tenía ese
campo en su contrato, así que respondía sobre una sola campaña: un teléfono con tres instrumentos
dejaba de enterarse de dos de ellos, las asignaciones nuevas no llegaban, las retiradas no
desaparecían, y la pantalla decía *sincronizado*.

Y `packForAssignment` devolvía **el primer cuestionario** cuando no encontraba el que la asignación
nombra. Ahora devuelve `null` y la pantalla dice qué falta y qué hacer; abrir otra ficha habría
guardado 79 respuestas contra un formulario que nadie pidió.
