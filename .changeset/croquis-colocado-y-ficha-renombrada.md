---
"@eia/domain": minor
"@eia/application": minor
"@eia/i18n": minor
"@eia/field": minor
"@eia/web": minor
---

El croquis aparece donde la ficha lo pide, y el instrumento deja de repetir el título viejo.

**La colocación.** El bloque del croquis se mostraba cuando un apartado se llamaba *3.4 CROQUIS…*,
y ningún apartado se llama así: un apartado es un encabezado que viaja en las preguntas (ADR-037),
el croquis no es una pregunta, y un encabezado sin ninguna pregunta debajo no existe en este modelo.
Sostenerlo con una casilla inventada habría cambiado la cuenta a 74. Su posición se **deriva** del
apartado que contiene la pregunta de actividad económica, con el mismo cálculo en la web y en el
teléfono y sin un campo nuevo en el paquete de campo. Se compara por **código** y no por título,
porque un título se traduce: por título el bloque aparecería en español y desaparecería en inglés.

**La fototeca, sólo para el croquis** (ADR-060, que enmienda ADR-032 §2). Las cuatro clases de
fotografía siguen tomándose con la cámara; el croquis es la quinta y la única con tres puertas,
porque ya existe en papel o en PDF en muchos predios. Lo que lo acota no es el ADR sino que haya un
solo sitio en el código que abre la galería, y una prueba falla en cuanto aparezca el segundo.

**El nombre del instrumento.** Un re-importe creaba un borrador y conservaba el nombre con que se
cargó, así que la ficha seguía leyéndose con *«/ ADQUISICIÓN DE TIERRAS»* en cada pantalla por más
veces que se cargara. `renameSurveyTemplateInTx` lo pone al día **antes** de la rama *ya publicada*,
porque una ficha cuya definición no cambió también tiene que dejar de repetirlo. Renombrar no toca
ninguna versión: el nombre no está en la definición, ni en su hash, ni en el paquete de campo.

**Tercera edición en Formularios**: *retirar V5 y V6*, en un bloque aparte del de ajustes de captura,
porque aquél añade y éste quita.
