---
"@eia/application": minor
"@eia/domain": minor
"@eia/db": minor
"@eia/web": minor
"@eia/i18n": minor
---

Un instrumento entregado puede retirarse del operativo sin salir del expediente (ADR-058).
Conserva versiones, respuestas, asignaciones, correcciones, hallazgos y citas; deja de crear
trabajo nuevo en las ocho rutas que lo creaban — preparar proyecto, asignación conjunta, apertura
de campañas en todas sus versiones publicadas, Mi trabajo, el paquete del teléfono, el selector de
encuestas sueltas en web y Android, las rutas del servidor y el Excel de preguntas. Migración 0085
añade tres columnas a `app.survey_template` y dos disparadores que sostienen la invariante en
ambas direcciones.
