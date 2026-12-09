---
"@eia/web": patch
"@eia/field": patch
"@eia/application": patch
"@eia/domain": patch
---

El formulario se lee por apartados, dice qué falta y ofrece el control adecuado.

En la web la ficha deja de ser un bloque: se agrupa por los apartados impresos, con un índice que
dice cuántas respuestas lleva cada uno y cuántas están por revisar. *Enviar* nunca se desactiva;
cuando no puede enviarse abre «Hay N campos por revisar», con una entrada por problema que lleva el
cursor a la pregunta —incluida la que está en otro apartado— y que se vacía sola a medida que se
corrige. La ficha y sus respuestas no se tocan en ningún momento.

En Android: calendario para las fechas, con año elegible de un salto; teclado numérico y, sobre
todo, **lo tecleado se conserva** cuando no puede leerse como número; recorrido por apartados con
su posición; y la misma lista de lo que falta, cada entrada saltando a su pregunta.

Los campos territoriales pasan a ser el catálogo del Estado en cascada: provincia → cantón →
parroquia, con búsqueda que tolera tildes y ñ, el código oficial como respuesta y la jerarquía
comprobada también en el servidor. En el teléfono funcionan sin señal porque el catálogo viaja en
el Field Pack.
