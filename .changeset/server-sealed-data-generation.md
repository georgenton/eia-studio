---
"@eia/domain": patch
"@eia/application": patch
"@eia/field-sync-contract": patch
"@eia/db": patch
"@eia/i18n": patch
"@eia/field": patch
"@eia/web": patch
---

El servidor sella de qué base son las filas de un proyecto, y un lote rancio se rechaza antes de escribir

`app.project.data_generation` (migración 0076) es un testigo opaco que sólo se compara por igualdad.
Viaja en el nivel superior del paquete y sólo a un cliente que lo pide, y el empuje lo lleva: un lote
acuñado contra una base re-creada se responde entero con `stale_data_generation` sin escribir nada, y
el teléfono lo aparta sin borrarlo. La ausencia del testigo se lee como «este aparato no puede
saberlo», nunca como «la base coincide», así que una compilación ya instalada sigue entregando.
Rotarlo bajo un proyecto que sobrevive exige `project.configure` y se audita con el motivo y nunca
con el valor. Cierra TD-166.
