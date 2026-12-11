---
"@eia/domain": minor
"@eia/application": minor
"@eia/db": minor
"@eia/i18n": minor
"@eia/web": minor
---

La cartografía entra en etapas: el eje primero, los predios después.

El cartógrafo entrega el eje vial cuando está levantado y los polígonos de los predios semanas más
tarde. El producto sólo aceptaba las dos capas en la misma llamada, así que con el eje terminado no
había nada que hacer con él y el mapa seguía diciendo *este proyecto aún no tiene geometría*, que
era falso.

Una entrega declara ahora su **etapa** — sólo el eje, incorporación de predios, o ambas — y su
**condición**, borrador preliminar o definitiva. La etapa del eje **no escribe ningún predio**:
`side` es `NOT NULL` y se deriva contra el eje, no existe un *desconocido* honesto, y los códigos de
predio están en el archivo de polígonos, así que no hay nada que enumerar. El proyecto queda en
*predios pendientes de carga* y no se inventa ningún rectángulo, centroide, posición ni abscisa.

La incorporación **nombra** la versión del eje contra la que se mide, y el vínculo queda almacenado:
una abscisa siempre puede decir contra qué se midió, y esa versión no se puede borrar mientras lo
diga. La protección contra sustituir un paquete por otro no se toca.

Antes de escribir nada se comprueban las cifras (que estén en grados, con una extensión plausible y
dentro de la zona del sistema de análisis declarado), la continuidad del eje y el extremo que será
`0+000`. **Nada se reproyecta por `source_srid`** y ningún sistema de coordenadas se adivina.

`Carga de cartografía`, bajo `geometry.import` — Gestor de información y Cartografía; un Coordinador
tiene `parcels.write` y no este permiso.
