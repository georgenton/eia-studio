---
"@eia/web": minor
"@eia/field": patch
"@eia/application": minor
"@eia/domain": patch
"@eia/db": patch
"@eia/field-sync-contract": patch
"@eia/i18n": patch
---

Permite preparar nuevas versiones de las fichas con las aclaraciones de captura confirmadas
por Alexis: selección única de uso, lado inicial/final, detalle deshabilitado cuando no hay
cambios y alternativa exclusiva «Ninguna». Web y Android comparten la validación; los clientes
anteriores conservan su trabajo y reciben una indicación de actualización antes de descargar
una definición con reglas nuevas.

Añade la descarga de preguntas en Excel desde Preparar proyecto, con una hoja por versión
publicada y sin respuestas de entrevistas. Actualiza los manuales ilustrados con la identidad
de SyntaVera. La publicación de nuevas fichas y su uso en campañas siguen siendo acciones
explícitas; este cambio no modifica respuestas ni versiones publicadas.

Amplía mediante una migración los controles de forma del JSON de preguntas para admitir las
nuevas propiedades opcionales, conservando el rechazo de claves desconocidas y valores inválidos.
