---
"@eia/domain": patch
"@eia/application": patch
"@eia/field-sync-contract": patch
"@eia/db": patch
"@eia/i18n": patch
"@eia/field": patch
---

El teléfono declara un predio que la cartografía no tiene y asocia una encuesta suelta a él

EIA Field gana la sección *Predios temporales* en *Mi trabajo*, la pantalla *Declarar predio
temporal* y la acción «Asociar a temporal» sobre un borrador. El folio se deriva en el aparato con
la misma función que corre el servidor, así que el `TMP-…` que se escribe en una hoja sin cobertura
es el que el servidor sostiene.

Octavo comando del protocolo v4, `temporary.link`, sin subir la versión: es un tipo nuevo y no un
campo nuevo en una carga que las compilaciones instaladas ya analizan. Migración de servidor 0075
(un literal más de recibo) y migración local 14 (dos tablas, nada que se borre).

En el camino se cierra el hueco que lo hacía imposible: un vínculo `TEMPORARY_PARCEL` no se podía
escribir en absoluto. Se añade la negativa `temporary_parcel_not_open` para un folio que Cartografía
ya resolvió.
