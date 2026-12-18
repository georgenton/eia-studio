---
"@eia/domain": minor
"@eia/application": minor
"@eia/db": minor
"@eia/i18n": minor
"@eia/web": minor
---

La ficha de áreas afectadas en su tercera edición, y el croquis como adjunto de la ficha.

El instrumento se llama **FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS**: el documento
entregado sigue imprimiendo *«/ ADQUISICIÓN DE TIERRAS»* y lo seguirá diciendo, pero el producto no
lo repite. TIPO DE AFECTACIÓN gana **Ninguna** como tercera opción explícita, que no se marca por
defecto y no vacía ningún otro campo. Se retiran los seis campos de **V5 y V6** del área afectada —
`a_vertex_5_label/_y/_x` y `a_vertex_6_label/_y/_x` — y V1 a V4 se conservan: la ficha pasa de 79 a
**73** preguntas, y las tres del operativo de 264 a **258**. Nada de esto edita una versión publicada:
se aplica en la siguiente, por la ruta de autoría, y las respuestas ya entregadas conservan el
cuestionario que se les preguntó.

El croquis del apartado 3.4 es un adjunto de la ficha y no una fotografía de la visita (migración
0086): nombra la instancia, su versión y la sección, y dice de dónde salió — `camera`, `gallery` o
`file`. Sólo una captura de cámara puede llevar posición, impuesto por la base y no por el cliente,
porque una imagen elegida de la galería no es prueba de haber estado en el predio. Se admite PDF
además de JPEG y PNG, porque el croquis que ya existe en muchos predios es el plano de un topógrafo.
El visor y las descargas muestran el apartado y el origen de cada adjunto.
