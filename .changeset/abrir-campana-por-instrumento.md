---
"@eia/application": minor
"@eia/web": minor
"@eia/i18n": minor
---

*Asignación de predios* ofrece abrir campaña para las fichas que no tienen una vigente, y nombra
las que sí. Hasta ahora el control aparecía sólo cuando el proyecto no tenía ninguna campaña, de
modo que con la de afectaciones en campo no había forma, dentro del producto, de abrir la de precio
comercial. `listPublishableSurveyVersions` devuelve además `currentCampaignName`, porque desde la
migración 0065 es justo eso lo que decide si puede abrirse otra.

La pregunta que este producto añade a la ficha comercial (`c_crops_apply`) pasa al apartado
*CULTIVOS (SI APLICA)*, que es donde se lee: bajo el apartado padre volvía a abrir el apartado 5 ya
cerrado y el cuestionario se rechazaba, porque un apartado agrupa preguntas contiguas.
