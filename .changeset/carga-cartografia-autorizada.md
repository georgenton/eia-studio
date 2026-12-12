---
"@eia/domain": minor
"@eia/application": minor
"@eia/db": minor
"@eia/i18n": minor
"@eia/web": minor
---

La cartografía autorizada entra por el producto: el eje primero, los predios después.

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

**Dos predios que reclaman el mismo terreno se informan, no se reparan.** Un paquete real trae
superposiciones: en el primero, seis pares entre 1,91 m² y 122,85 m², y 53 más por debajo de
0,006 m². El plan y *Carga de cartografía* nombran los pares por encima de 0,05 m² con su
superficie, cuentan los de debajo con el umbral a la vista, y la respuesta se recalcula de los
polígonos almacenados cada vez que se lee el mapa. No se recorta, no se ajusta, no se decide cuál
de los dos tiene razón y no se descarta ningún predio: una superposición **no impide la
importación**, porque rechazar el paquete dejaría el estudio sin cartografía ninguna. Dos predios
que *comparten* una linde son colindantes y no aparecen.

**La pantalla dice que la abscisa es calculada.** Mientras nadie confirme un origen oficial de
abscisado, `0+000` es el primer vértice de la línea entregada, y `2+840` se lee igual venga de una
estación levantada en campo o de un vértice.

**La ruta del producto funciona en producción; la herramienta de consola sigue negándose.** Las tres
negativas del importador de operador —`APP_ENV` de producción, una base cuyo nombre no es el que
declara el descriptor o que contiene *prod*, y un rol de ejecución que puede saltarse la seguridad
por filas— quedan intactas. *Carga de cartografía* no comprueba el ambiente en ninguna parte: lo que
decide es `gis.parcels`, `geometry.import`, la pertenencia derivada de la URL y la seguridad por
filas debajo, que responden *quién* y *qué*. Poner ahí una comprobación de ambiente dejaría la
consola como única forma de cargar la cartografía de ocho estudios, que es justamente lo que esas
negativas evitan.
