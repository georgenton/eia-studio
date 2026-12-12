---
"@eia/domain": patch
"@eia/application": patch
"@eia/i18n": patch
---

La leyenda del mapa dice cuándo una entrega cartográfica es preliminar

Una entrega importada como `PRELIMINARY_DRAFT` se rotulaba «Catastro oficial · capa catastral
oficial importada» en la ficha de cada predio, con la autoridad de un registro que nadie había
reclamado. `deriveLayerLegend` recibe ahora la condición de la entrega y devuelve dos leyendas
nuevas: *Predios provisionales del estudio · entrega preliminar · no es catastro oficial* y *Eje
provisional entregado*. Un eje reconstruido, una capa simulada y una geometría levantada en campo
conservan su rótulo, porque dicen quién hizo qué; una entrega `FINAL`, y una que no declaró nada,
se leen exactamente como antes.
