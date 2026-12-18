---
"@eia/domain": minor
"@eia/application": minor
"@eia/i18n": minor
"@eia/field": minor
"@eia/web": patch
---

El croquis en el teléfono: cámara, galería y PDF, y una sola de las tres lleva posición.

La app de campo adjunta el croquis del apartado 3.4 desde la pantalla de la ficha, donde se lee.
`expo-document-picker` entra para el PDF, porque el croquis que ya existe en muchos predios es el
plano que levantó un topógrafo. El formato lo deciden los **bytes** — `%PDF-`, `FF D8 FF`,
la firma de PNG — y nunca la extensión ni lo que diga el selector: un HEIC de la galería se rechaza
con una frase en vez de subirse como JPEG.

Sólo una fotografía de cámara puede llevar posición. Una imagen elegida y un PDF no se hicieron en
el predio, y darles la ubicación del teléfono en el momento de adjuntarlos sería inventar la prueba
de una visita; el teléfono ni siquiera pregunta dónde está. Lo impone además un CHECK del servidor.

El dispositivo **no** manda el identificador de la ficha: no lo conoce, y no debería. Manda la
visita, que es suya, y el apartado, que está en el cuestionario que tiene delante; el servidor
deduce la instancia de la visita. Si la ficha todavía no existe, se niega con esas palabras en vez
de guardar un croquis suelto.

Migración local 16, que sólo añade: un teléfono que viene de la 15 conserva cada fotografía, cada
borrador y cada orden pendiente.
