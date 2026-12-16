---
"@eia/db": minor
"@eia/domain": minor
"@eia/application": minor
"@eia/field-sync-contract": minor
"@eia/i18n": minor
"@eia/field": patch
---

La autorización de captura personal tiene dónde escribirse, y el teléfono dice por qué una ficha requiere atención

ADR-057 pasa a Aceptada. La migración 0084 crea `app.personal_capture_authorization` y su fila de
revocación: una referencia a la decisión tomada fuera de esta aplicación, los regímenes que cubre y
su vigencia. Se registra con `security.manage` y **se lee sin él**, es de sólo-añadir por grant y
por disparador, y se retira con una fila de revocación con motivo que conserva la referencia. Las
cuatro puertas —activación de campaña, entrevista suelta, entrega de predio y declaración de predio
temporal— la leen dentro de la transacción de quien llama. Ninguna autorización existe en ningún
entorno: las puertas rechazan hoy exactamente lo que rechazaban ayer.

`looseDeclaredRegimeSchema` admite los dos regímenes, y el servidor **rechaza** una declaración que
no coincide con lo autorizado en vez de corregirla, porque corregirla sería inventar el régimen de
una captura (invariante 4). El campo del paquete y el protocolo 5 son TD-189.

En EIA Field, *Requiere atención* era una palabra para cuatro situaciones y la pantalla no ofrecía
ninguna respuesta: ahora cada una tiene su motivo y su frase, en la lista y dentro de la ficha, y la
del caso observado dice expresamente que hay que levantar la ficha de nuevo. El centro de
sincronización distingue *por completar* de *terminada y sin enviar*. *Mi trabajo* ya no confunde
«este teléfono no ha descargado ninguna vía» con «en esta vía no tienes fichas asignadas».
