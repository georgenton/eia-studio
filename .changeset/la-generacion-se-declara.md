---
"@eia/domain": patch
"@eia/application": patch
"@eia/field-sync-contract": patch
"@eia/field": patch
"@eia/web": patch
---

Una escritura móvil que no dice a qué base pertenece se rechaza, y se rechaza antes de que viajen
los bytes de una fotografía. Dos razones cerradas en vez de una: `data_generation_not_declared`
nombra una aplicación anterior al operativo actual, `stale_data_generation` sigue nombrando una base
que ya no es ésta. Nada se borra en ninguno de los dos casos.
