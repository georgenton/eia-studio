# ADR-059 — Una encuesta recibida se abre, se lee y se descarga, y eso son dos llaves

- **Estado:** Propuesta
- **Fecha:** 17 de diciembre de 2026
- **Contexto que la obliga:** cierre de producción de los ocho proyectos viales; orden consolidada
  del 17 de diciembre de 2026 §§8–9; `docs/SECURITY.md` §10b; ADR-038; ADR-056
- **Amplía:** el alcance de `docs/TENANCY.md` §3.1 con una llave más, y no toca ninguna existente.

## Contexto

El producto sabía recibir una entrevista y no sabía enseñarla. Coordinación veía cifras —cuántas
asignadas, cuántas enviadas, el avance de la campaña— y no tenía ninguna pantalla desde la que
**abrir una encuesta y leer sus preguntas y sus respuestas**. Lo más cercano era la ficha de una
asignación, que existe para capturar y que ofrece *Iniciar visita* y *Guardar*: abrirla para revisar
es abrir un formulario de escritura sobre el trabajo de otra persona.

Y no sabía entregarla. El único Excel del producto era el de **preguntas** —la definición publicada,
sin una sola respuesta dentro— detrás de `project.intake.read`. Un equipo que necesita contrastar
lo recibido con el papel, o pasárselo a quien redacta el capítulo, no tenía más salida que una
consulta SQL fuera de RLS, que es exactamente la salida que este producto existe para no necesitar.

## Decisión

**Hay una pantalla de lectura sobre lo que el servidor ha recibido, y una descarga de lo mismo.
Leerlo y sacarlo del producto son permisos distintos.**

### 1 · Un modelo de lectura, no dos

`loadSurveyResponses`, `loadSurveyResponseDetail` y `buildResponsesExport` comparten
`readableAnswer`: una etiqueta de opción, un «No» y una cifra se resuelven **una vez** y se leen
igual en la pantalla y en el archivo. El formateo de una cifra también viaja desde fuera, de modo
que `1,5` en pantalla es `1,5` en el Excel; dos lecturas del mismo dato obligarían a quien las
compare a decidir cuál es la buena.

Todo se lee contra **la versión con la que se contestó**, nunca contra el cuestionario vigente. Una
versión posterior puede haber quitado una pregunta, y reinterpretar una entrevista antigua con el
formulario nuevo sería contar algo que nadie preguntó (ADR-006).

### 2 · Tres estados, porque hay tres cosas

| Estado | Qué afirma |
|---|---|
| **Respondida** | hay valor, y se escribe: un cero es un cero, un «No» es un «No», una opción *Ninguna* es la que alguien eligió |
| **Sin responder** | nadie contestó |
| **Respondida · dato reservado** | hay respuesta y quien lee no puede verla (ADR-056) |

Ninguno de los tres es una celda vacía. Decir «sin responder» de una respuesta reservada afirmaría
algo falso sobre el trabajo de un técnico; dejarla en blanco lo parecería igual. Las preguntas que
nadie contestó **también** aparecen, con su estado, porque una ficha con 10 de 79 respuestas es una
ficha incompleta y no una ficha de 10 preguntas.

### 3 · Leer no es exportar

`field.responses.export` es una llave nueva, y es nueva por una razón concreta: un visor deja el
dato donde estaba, bajo la sesión de quien lo lee y con su rastro; una exportación lo copia a un
archivo que después viaja por correo, donde ya no hay RLS, ni auditoría, ni caducidad.

- **No** se reutiliza `project.intake.read`, que protege el Excel de preguntas —un documento sin una
  sola respuesta dentro.
- **No** se deduce de `pii.read`. El valor personal exige además `pii.export`, y quien no lo tenga
  recibe en esa celda *Respondida · dato reservado*. No se lee y luego se tacha: sencillamente no se
  pide, porque un valor que no está en memoria no se escapa por un camino que nadie revisó.

  Dónde se cumple eso, para que sea comprobable y no una intención: `loadInstanceAnswers` recibe
  `withholdPersonalValues` y, cuando es cierto, **sustituye el `left join` a
  `pii.survey_answer_value` por una fila de nulos**. La primera versión de este trabajo leía con el
  contexto original y enmascaraba después, de modo que la garantía valía para quien no tuviera
  `pii.read` y no para quien lo tuviera sin `pii.export`; una revisión independiente lo señaló y la
  exclusión pasó a la lectura. Dos pruebas de integración lo sostienen desde los dos lados: la del
  revisor comprueba que el número de teléfono sintético y la observación de salud **no aparecen en
  el objeto serializado**, y la de coordinación comprueba que sí aparecen enteros, con su cero a la
  izquierda.

| Rol | Abre | Descarga | Valores personales en el archivo |
|---|---|---|---|
| `COORDINATOR` (y `COORDINATOR_GIS`, `COORDINATOR_REVIEWER`) | sí | sí | sí |
| `SOCIAL_SPECIALIST` (y `SOCIAL_FIELD_SPECIALIST`) | sí | sí | sí |
| `REVIEWER` | sí | sí | **no** — comprueba completitud, y para eso no necesita el nombre |
| `FIELD_GIS_COORDINATOR` | no | no | — |
| `GIS_SPECIALIST`, `PROJECT_DATA_MANAGER`, `FIELD_TECHNICIAN`, `VIEWER` | no | no | — |

`FIELD_GIS_COORDINATOR` y `COORDINATOR_GIS` no son el mismo rol y aquí no reciben lo mismo: el
primero coordina territorio y nunca tuvo `field.responses.read`; el segundo es la unión que incluye
coordinación de proyecto. Un rol sin la llave de descarga **no ve el botón**, en lugar de ver uno
que falla.

### 4 · El rastro se escribe donde el contexto ya está puesto

`field.responses.exported` registra quién, cuándo, de qué proyecto, con qué formato, cuántas
encuestas y cuántas filas de respuesta, y el filtro **descrito** —no sus valores, porque un filtro
por predio o por folio nombra un sitio y a veces a una familia. Nunca una respuesta.

Se escribe **dentro de la misma transacción con contexto** que leyó las respuestas, y no en la ruta
HTTP. No es una preferencia de capas: `audit.log` tiene su política de fila como cualquier otra
tabla, y una transacción abierta sin `app.tenant_id` la incumple —fue el primer fallo real de esta
implementación, un 500 con el archivo ya generado. Escribirlo donde el contexto está puesto es lo
que hace que la descarga **no pueda** entregarse sin dejar constancia.

### 5 · El archivo es un archivo

`.xlsx` de verdad: tres hojas —*Encuestas*, *Respuestas*, *Adjuntos*—, empaquetadas con el mismo
`fflate` que ya usaba el Excel de preguntas, cuyo empaquetador se extrajo a `xlsx-package.ts` en vez
de copiarse. Toda celda es `inlineStr`, lo que conserva el cero inicial de una cédula o un teléfono
**sin** recurrir a `="00123"` —una fórmula conservaría el aspecto y destruiría el dato— y hace que
un texto que empiece por `=`, `+`, `-` o `@` sea texto y no algo que la hoja ejecute al abrirla.

El CSV es UTF-8 **con BOM**, que es lo que hace que Excel en Windows lea las tildes sin que nadie
toque el fichero; las comillas, los saltos de línea y los puntos y comas viajan entrecomillados, y
un valor con pinta de fórmula se emite con una comilla simple delante, que la hoja interpreta como
«esto es texto» sin alterar el dato.

La descarga del conjunto trae **todas** las encuestas que cumple el filtro, no las filas visibles:
el filtro viaja en la URL y la ruta lo vuelve a interpretar con la misma función que la pantalla.

## Consecuencias

- Coordinación y revisión pueden, por fin, contrastar lo recibido sin salir del producto.
- Hay una llave más en el catálogo de permisos, y ninguna existente cambió de significado.
- `COORDINATOR` gana `pii.export`, que antes sólo tenía `SOCIAL_SPECIALIST`. Es una ampliación real
  y está aquí escrita: un reparto de predios que no puede exportar el nombre del entrevistado
  entrega un archivo con huecos que parecen pérdida.
- La pantalla **no edita**. No ofrece *Guardar*, *Enviar* ni *Iniciar visita*, no monta ningún
  formulario y no autoguarda al abrir; corregir lo levantado sigue siendo una revisita (ADR-038).
- Un adjunto se enumera por nombre, formato, tamaño y estado, con una **ruta del producto** y no una
  URL firmada: una firma caduca, y un enlace muerto dentro de un archivo que alguien guardó parece
  una pérdida de evidencia.

## Lo que esta decisión no hace

- **No** es un módulo de analítica. Es una tabla, un detalle de lectura y dos descargas.
- **No** publica nada al portal del cliente ni a ningún modelo. Las respuestas no salen de aquí
  hacia ningún tercero.
- **No** toca `FIELD_SYNC_PROTOCOL_VERSION`: el teléfono no cambia.
