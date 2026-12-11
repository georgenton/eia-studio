---
"@eia/web": patch
---

El mapa deja de parpadear.

`useBasemap` devolvía un objeto nuevo en cada render, y el efecto que lo vigila **vuelve a colocar
el fondo**: `attachBasemap` quitaba la capa ráster y su fuente antes de añadirlas otra vez. El mapa
se renderiza cada vez que el puntero pasa por un predio —la etiqueta flotante es estado de React—,
así que el terreno se arrancaba y se reponía varias veces por segundo, con una petición de tesela al
proveedor en cada una.

Tres correcciones: el objeto se memoriza, el efecto depende de `basemapState.apply` y no del objeto
entero ni de `view` —el fondo no tiene nada que ver con qué predios están filtrados—, y volver a
colocar el mismo fondo ya no hace nada en absoluto.
