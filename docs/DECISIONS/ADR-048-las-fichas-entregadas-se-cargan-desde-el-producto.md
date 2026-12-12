# ADR-048 — Las fichas entregadas se cargan desde el producto, previsualizando antes de publicar

- **Estado**: Proposed
- **Fecha**: 12 de diciembre de 2026
- **Contexto de entrega**: Producción V1, salida de brigada del 14–15 de diciembre de 2026
- **Amplía**: ADR-037 (un cuestionario se escribe dentro del producto, y uno publicado no se edita)
- **Relacionados**: ADR-045 (una entrega cartográfica entra por etapas), ADR-030 (un proyecto se
  prepara, no se guioniza), ADR-006 (las respuestas conservan el cuestionario que se les preguntó)

## El problema que lo motiva

ADR-037 dio al producto una superficie para escribir un cuestionario pregunta por pregunta, que es
la correcta para escribir **uno** y es impracticable para transcribir **tres fichas entregadas de
174 preguntas**. El único camino para esas tres era un comando de operador que **rechaza
producción** por diseño.

El resultado es un proyecto que se puede crear en el producto, al que se le puede cargar la
cartografía desde el producto (ADR-045) y que entonces se detiene: sin cuestionario publicado no hay
campaña asignable, y el paso que falta sólo lo puede dar alguien con acceso a una terminal y a la
base de datos de producción. Eso no es un producto que ocho estudios puedan cargar; es un producto
que un desarrollador siembra.

## Decisiones

1. **Una sola decisión, dos llamadores.** El plan y la escritura viven en
   `packages/application/src/field/official-survey-import.ts`, y tanto la superficie web como el
   comando de operador los llaman. El comando pasó de 546 a 368 líneas: lo que se borró era la
   misma decisión escrita dos veces, que es exactamente la que no puede discrepar entre un ambiente
   y otro.

2. **Previsualizar, aprobar, aplicar.** `planOfficialSurveyImport` no escribe nada y devuelve, por
   instrumento, lo que ocurriría — crear, publicar la siguiente versión, *ya está publicada
   idéntica*, o *hay una publicada distinta* — con **una sola huella sobre la corrida completa**.
   `applyOfficialSurveyImport` exige esa huella: un archivo cambiado entre los dos clics no publica
   nada en lugar de publicar algo que nadie leyó. Una corrida sobre tres instrumentos se aprueba con
   una huella sobre los tres, no con tres casillas.

3. **Dos permisos, no uno.** `field.instruments.author` previsualiza; publicar exige además
   `field.instruments.publish`, comprobado **antes** de escribir el borrador y no sólo dentro de
   `publishSurveyVersion`. Un *Gestor de información* carga la entrega y no decide que se pregunte a
   los hogares, que es la división que ADR-037 ya hizo (TENANCY.md §3.6), alcanzada ahora desde una
   segunda superficie.

4. **El rechazo por discrepancia está en el planificador.** La comprobación contra la tabla
   declarada `OFFICIAL_SURVEYS` — clave, título, número de preguntas, obligatorias, personales —
   estaba en el comando. Si se hubiera quedado allí, la superficie podría haber escrito en silencio
   un cuestionario que el comando habría rechazado. Está donde se hace el plan, así que lo recibe
   todo llamador.

5. **El archivo no se guarda.** Llega como texto, se interpreta, se usa y se descarta: lo que queda
   en el proyecto es el cuestionario. La entrega es un archivo del cliente y no se versiona
   (`docs/SURVEY_AUTHORING.md` §11).

6. **Se lee el selector después.** El requisito no es «se escribieron las tres» sino «las tres son
   lo que hay»: una campaña se asigna eligiendo un cuestionario de una lista, y una versión de
   entrenamiento o un borrador olvidado en esa lista es un formulario equivocado con el que se puede
   enviar a un técnico. La superficie muestra lo que el selector ofrecerá y nombra cualquier cosa
   que una campaña pudiera elegir mal.

7. **Una versión publicada no se edita, aquí tampoco.** Si ya hay una publicada **distinta**, el
   instrumento se rechaza y hay que pedir explícitamente la versión siguiente; el botón para
   hacerlo sólo aparece cuando la corrida lo necesita, para que «versión siguiente» no sea nunca el
   camino ordinario. Las respuestas ya dadas conservan el cuestionario que se les preguntó
   (ADR-006).

## Lo que esto obligó a corregir

La comparación «¿es ésta la ficha que ya está publicada aquí?» era campo por campo, y **no podía
responder que sí** para ninguna pregunta con un control. `saveSurveyDefinition` interpreta la
definición con `authoredDefinitionSchema`, que rellena con `null` las claves ausentes de
`constraints`, `appliesWhen` y `catalog`; así, una pregunta de fecha vuelve de la base como
`{"format":"plain","unit":null,"maxDate":null,…}` mientras el constructor produce
`{"format":"plain"}`. Dos cuestionarios idénticos, dos cadenas distintas.

El efecto era silencioso: releer la misma entrega informaba *necesita versión nueva* en los tres
instrumentos, y lo único que separaba a un operador de una segunda versión publicada de cada ficha
era el rechazo que pide `newVersion` — que alguien reimportando las mismas fichas pasaría con toda
razón. «Una reimportación idéntica no duplica nada» era cierto sólo porque rechazaba **todo**,
incluida una idéntica.

Ahora se interpretan **los dos lados con el mismo esquema que aplica la base** y se comparan como
JSON canónico con las claves ordenadas: el orden de las claves es un hecho sobre cómo se escribió
una definición, nunca sobre lo que pregunta. Un lado que no se puede interpretar compara como
distinto, que es la dirección segura. Medido contra staging, donde las tres ya estaban publicadas
desde esta misma especificación: `needs_new_version` antes, `already_published as v1` después.

## Consecuencias

- *Preparar proyecto › Formularios* carga las fichas entregadas en cualquier ambiente, por la vía
  del producto, con los permisos del producto y auditado por los casos de uso que ya existían.
- El comando de operador sigue existiendo y sigue rechazando producción. Ya no decide nada que la
  superficie no decida igual.
- **Lo que no se construye**: subir la especificación a almacenamiento, guardar un historial de
  cargas, cargar una ficha que no esté en la tabla declarada, y editar la entrega desde la pantalla.
  Las tres fichas son las entregadas; lo que se añada después se escribe pregunta por pregunta en el
  editor de ADR-037.
- **Lo que no cambia**: las preguntas con datos personales siguen sujetas a los controles pendientes
  antes de recoger información identificable de población real (SECURITY.md §10a, TD-137). La
  superficie lo dice en pantalla y no lo decide.
