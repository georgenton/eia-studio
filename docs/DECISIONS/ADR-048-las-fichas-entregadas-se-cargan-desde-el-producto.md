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
   instrumento se rechaza y hay que pedir explícitamente la versión siguiente. Las respuestas ya
   dadas conservan el cuestionario que se les preguntó (ADR-006). Desde la revisión de abajo, la
   previsualización ofrece **una sola acción** y la aprobación la nombra: ya no hay dos botones en
   pantalla de los que sólo uno corresponde a lo que se revisó.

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

## Revisión del 12 de diciembre de 2026 — cuatro correcciones antes de integrar

Una auditoría de la rama encontró cuatro defectos en el camino de escritura. Los cuatro tenían la
misma forma: el producto hacía lo correcto cuando el proyecto de destino estaba vacío, y algo
distinto de lo prometido cuando ya tenía trabajo dentro. Se corrigen en esta misma rama, con las
pruebas que fallaban antes.

### 1 · Un borrador abierto no es del importador

La carga reutilizaba un borrador abierto como su propia versión de trabajo: le reemplazaba las
preguntas y lo publicaba. Lo que estuviera escrito en él se convertía en la entrega, bajo la
procedencia y la autoría de ese borrador, y sin rastro de que algo se hubiera desplazado. Con
`newVersion=false` bastaba con que el borrador existiera para saltarse el rechazo del punto 7.

Ahora un borrador que esta corrida no abrió **bloquea ese instrumento**
(`outcome: "blocked_by_draft"`), con cualquier acción: la previsualización no ofrece nada y pide
resolverlo y volver a previsualizar. Resolverlo es una decisión de quien lo abrió, no del
importador, y el contenido, la autoría y la procedencia se conservan intactos.

### 2 · Cero escrituras de todo el lote ante un conflicto no autorizado

Con una v1 distinta de *Precio comercial*, la corrida publicaba *Afectaciones* y *Servicios* y
omitía *Precio*. El proyecto quedaba con dos cuestionarios nuevos y uno anterior — un estado peor
que el de partida y más difícil de notar — y el selector no lo decía.

Ahora cualquier conflicto no autorizado rechaza **la corrida completa antes de escribir nada**. Una
ficha ya publicada idéntica sigue siendo un no-op y no es un conflicto.

Y el selector dejó de contar versiones sin leerlas: **coteja el contenido** de cada versión
publicada de las tres contra la entrega, y dice `content_differs` cuando no coincide y
`content_unchecked` cuando esta corrida no leyó ese instrumento. Los hallazgos pasaron de frases en
inglés a códigos que el catálogo traduce (ADR-025), porque quien los lee es un consultor y la
pantalla es española.

### 3 · El lote es una transacción

`createSurveyTemplate`, `saveSurveyDefinition` y `publishSurveyVersion` abrían cada uno su propia
transacción, de modo que tres fichas eran hasta nueve confirmaciones. Un fallo en la segunda dejaba
la primera publicada y la segunda como borrador huérfano.

Cada caso de uso de `authoring.ts` existe ahora dos veces: `xInTx(tx, …)` hace el trabajo dentro de
una transacción ajena y `x(db, …)` abre una y lo llama. Los permisos, la validación y la fila de
auditoría viven en la mitad `InTx`, así que un llamador que aporta la transacción no gana ningún
permiso ni se salta ningún registro. La escritura de las tres fichas es **una transacción o
ninguna**.

### 4 · La aprobación nombra la operación, no sólo la entrega

La huella aprobaba las definiciones y nada más. La descripción de una definición cita los **doce
primeros** caracteres del SHA-256 de su hoja, así que sustituir los otros cincuenta y dos dejaba la
huella igual; cambiar de proyecto también, porque la huella nunca había hablado de uno.

Hay ahora dos huellas, y son distintas porque responden preguntas distintas:

| | Qué nombra | Para qué sirve |
|---|---|---|
| `runFingerprint` | las tres definiciones que construye el archivo | la huella histórica de definición; es la misma en cualquier proyecto |
| `approval.fingerprint` | el tenant, el proyecto, los documentos y su orden, **la acción**, la especificación entregada, el archivo y el SHA-256 **completo** de cada hoja, y el estado del proyecto leído | aprobar *esta* operación |

`applyOfficialSurveyImport` toma `lockProjectForOperationChange` y **vuelve a resolver el plan
dentro del candado**, recalculando allí la huella de aprobación. Dos operadores que publiquen a la
vez no pueden leer los dos «aquí no hay nada publicado» y escribir los dos: el segundo espera, ve lo
que confirmó el primero, su aprobación ya no describe el proyecto y se rechaza sin escribir nada.
Reintentar después de una previsualización nueva es seguro.

### Lo que se probó, y con qué

`packages/application/test/official-survey-import.integration.test.ts` ejerce los cuatro casos
contra PostgreSQL real, cada escenario en su propio proyecto. Quince de sus dieciséis pruebas fallan
contra la revisión auditada.

La entrega que usa es **sintética y lo dice**
(`test/fixtures/synthetic-official-delivery.ts`): la especificación de las tres fichas entregadas no
se versiona nunca (`docs/SURVEY_AUTHORING.md` §11), así que el camino positivo se prueba con tres
hojas inventadas aquí, construidas a los tamaños declarados — 79, 38 y 57 preguntas, 5/8/5
obligatorias y 8/4/1 personales — porque el planificador rechaza una definición que no coincida con
la tabla declarada. Prueba el mecanismo; no prueba nada sobre el contenido de las fichas entregadas,
que se lee en un entorno aislado.
