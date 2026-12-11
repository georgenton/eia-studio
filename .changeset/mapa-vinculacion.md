---
"@eia/web": patch
---

El fondo cartográfico se vincula a una instancia del mapa, y no tapa nunca la geometría del estudio.

Tres defectos encontrados al revisar la corrección del parpadeo:

- **El mapa reconstruido se quedaba sin fondo.** El efecto que construye MapLibre anula el aplicador
  compartido en su propia limpieza, así que una instancia nueva arrancaba sin nada que le pusiera el
  terreno. Latente en el producto tal como está —las entradas de ese efecto llegan del servidor y
  cambian sólo en navegaciones que remontan el componente—, y alcanzable con un `router.refresh()`.
- **Una respuesta tardía cambiaba el mapa.** `apply` devuelve una función de cancelación y las dos
  pantallas la descartaban: pedir *Mapa*, cambiar a *Sin fondo*, y la respuesta abandonada volvía a
  pintar el terreno bajo un selector que decía otra cosa.
- **El ráster podía quedar encima de los predios.** La lista de «capas del proyecto» tenía las del
  explorador y ninguna de la ficha individual, de modo que sin eje vial la imagen del proveedor se
  añadía arriba de todo. Ahora la capa más baja se pregunta al estilo del mapa en lugar de
  mantenerse en una lista.
