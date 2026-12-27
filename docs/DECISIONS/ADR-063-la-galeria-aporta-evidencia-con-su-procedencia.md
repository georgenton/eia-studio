# ADR-063 · La galería aporta evidencia con su procedencia

- **Estado:** Propuesta; implementación preparada en rama para la petición autorizada
- **Fecha:** 26 de diciembre de 2026
- **Enmienda a:** ADR-060, decisión 2 y límite de la puerta de galería; ADR-032 §2
- **Autorización:** petición expresa del responsable del proyecto en esta sesión para elegir una
  fotografía del teléfono como evidencia del predio en la aplicación de San Pablo

## Decisión

La pantalla del **predio asignado** ofrece cámara y galería para sus fotografías de predio,
afectación y acceso.
Se reutilizan las clases, el almacenamiento privado, la cola y los permisos de visita existentes.
Elegir una imagen no inicia una visita ni cambia la asignación.

1. El selector de galería sólo permite imágenes. Se conservan los bytes elegidos y se acepta JPEG
   o PNG por su contenido; no se convierte un archivo ni se acepta PDF por esta entrada.
2. La procedencia se guarda explícitamente como `gallery`. La cámara guarda `camera`. El visor y
   la descarga conservan la distinción que ya estableció ADR-060.
3. Elegir una imagen no consulta el GPS ni le atribuye la ubicación actual del teléfono. La
   evidencia queda sin posición. Adjuntar hoy una fotografía anterior no acredita una toma ni una
   visita realizada hoy; no se infieren esas afirmaciones del momento de incorporación.
4. La copia privada se guarda antes de depender de la conexión. Cancelar el selector o negar el
   permiso no altera respuestas ni adjuntos ya guardados. La confirmación del servidor sigue
   decidiendo cuándo se puede retirar la copia local.
5. El selector de documentos y el PDF siguen siendo exclusivos del croquis. Las entrevistas
   sueltas mantienen la cámara: su almacenamiento necesita conservar la procedencia antes de
   ampliar esa superficie. Este cambio no crea otra clase de adjunto ni una nueva capacidad.

## Alcance y comprobación

La nueva puerta está sólo en `screens/assignment.tsx`; la otra sigue en
`components/sketch-attachment.tsx`. `bundle-safety.test.ts` comprueba ambas y mantiene el selector
de documentos limitado al croquis. Las pruebas de selección deben cubrir cancelación, rechazo de
PDF, conservación de bytes, fuente `gallery` y ausencia de consulta de ubicación.

El código es compartido por las variantes de la aplicación. Una APK ya distribuida no gana este
botón por desplegar la web: requiere un binario nuevo, con código de versión nuevo y certificado
compatible con la instalación que actualiza. Esta decisión no declara instalada ni probada esa
APK; la aceptación debe hacerse sobre el archivo publicado.
