---
"@eia/db": minor
"@eia/application": minor
"@eia/domain": minor
---

El valor de una respuesta a una pregunta personal ya no vive en la tabla general

`SECURITY.md` §10 decía, desde la fase de arquitectura, que las respuestas a preguntas marcadas como
personales viven en el esquema `pii` y nunca en `app.answer`. Las tres fichas oficiales piden
nombre, C. I. o RUC, teléfono y dirección domiciliaria —trece preguntas entre las tres— y el
producto las escribía en `app.survey_answer` como cualquier otra: la marca era una etiqueta y no un
destino (TD-137).

Ahora una respuesta personal se **parte**. `app.survey_answer` conserva el cascarón —mismo id, misma
pregunta, misma ficha, todas las columnas de valor en NULL— y el valor es una fila de
`pii.survey_answer_value`, detrás de `app.pii_access`. Partir y no mover es lo que mantiene *«este
hogar contestó la pregunta 7»* como un hecho que se cuenta, mientras *qué contestó* exige `pii.read`.

Un `REVIEWER` lee lo que contestó el hogar y no quién es; el técnico que hizo la entrevista relee su
propio borrador. Una pregunta personal de opción múltiple se niega, porque no tiene destino
protegido y ninguno se inventa. Una respuesta personal queda fuera de la cola de codificación por
construcción, así que no puede llegar a un modelo, y el informe no la tabula.

**No habilita entrevistas identificables.** ADR-055 sigue negando la activación: el destino es
condición necesaria y no suficiente, y lo que falta es la revisión de `SECURITY.md` §10a.

Migración 0083. Sin capacidades ni permisos nuevos.
