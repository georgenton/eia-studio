---
"@eia/field-sync-contract": minor
"@eia/application": minor
"@eia/field": minor
"@eia/web": patch
---

El teléfono aprende del paquete qué son las capturas de este proyecto (TD-189)

El Paquete de Campo lleva `captureRegime` y el aparato lo declara al abrir una encuesta suelta o al
declarar un predio temporal. Anulable, en la raíz y sólo para quien pide `supports.captureRegime`,
así que las compilaciones instaladas reciben exactamente el objeto que ya leen: no se gastó versión
de protocolo, porque un 426 habría dejado sin sincronizar a un teléfono con trabajo pendiente.

La ausencia sigue siendo simulación —sin fila, servidor anterior, versión que no pregunta, proyecto
sin autorización— y una respuesta nula no borra lo que al teléfono ya le dijeron. La comprobación
del servidor no cambia, y una captura abierta como simulación sigue siéndolo aunque la autorización
llegue después.
