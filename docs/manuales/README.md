# Manuales de uso de EIA Studio

Los documentos en Markdown son la fuente de los PDF destinados al equipo de campo.
Las capturas existentes son imágenes reales del entorno de pruebas. No se retocan para
representar una funcionalidad que todavía no se haya probado.

Las **ediciones vigentes** son `MANUAL-TECNICO-DE-CAMPO`, `MANUAL-CARTOGRAFIA-Y-COORDINACION` y
`HOJA-ANTES-Y-DESPUES`. Los `RECORRIDO-*` están fechados y **no se reescriben**: describen el
estado del día que llevan en el nombre. El más reciente, `RECORRIDO-17-DICIEMBRE`, es la evidencia
del cambio a las tres fichas definitivas — un documento de despliegue, no una guía de uso.

## Regenerar los PDF

Con Node.js, Pandoc 3 o posterior y Python con ReportLab instalados, ejecutar desde la raíz del
repositorio:

```sh
node tooling/scripts/render-manuals.mjs
```

El generador usa las fuentes incluidas en `marca/fonts`, genera los documentos en `pdf`
y copia exactamente los mismos archivos a `apps/web/public/manuales`. No requiere acceso a
internet ni credenciales. Usa el Python del runtime de Codex cuando está disponible y `python3`
en los demás entornos. También se puede ejecutar directamente `tooling/scripts/render-manuals.py`.

Después de una edición, revisar las páginas generadas antes de publicar: imágenes legibles,
títulos junto a sus instrucciones, tablas completas, numeración y enlaces. Un cambio en el
Markdown no actualiza por sí solo el PDF publicado.

## Qué actualizar cuando cambie el producto

- Mantener los nombres de botones iguales a los de la aplicación.
- Sustituir una captura sólo por otra captura auténtica del recorrido actualizado.
- Describir qué debe hacer la persona y qué resultado debe ver.
- Comprobar las instrucciones de sincronización con borradores todavía abiertos.
- Evitar cantidades fijas de predios disponibles: cambian con el uso.
- Antes de declarar una edición lista para campo, verificar su publicación en web y Android.

La procedencia del logo, la tipografía y los colores se documenta en `marca/README.md`.

## Revisión de capturas del 14 de diciembre de 2026

La pantalla `capturas/coordinacion/01-iniciar-sesion.jpg` se volvió a capturar en
`https://eia-staging.syntavera.dev/sign-in`: el recorte anterior sólo mostraba la zona decorativa.
Se conserva la captura nueva completa y el PDF encuadra el formulario mediante el atributo
`crop` del Markdown. No se reconstruyeron ni modificaron controles.

La imagen heredada `05-buscar-predio.jpg` no mostraba el buscador ni un resultado filtrado.
El manual ya no la presenta como evidencia de búsqueda; remite al buscador visible en la
captura del paso anterior. Las capturas de Android siguen siendo las del emulador, identificadas
como tales en la guía.

## Revisión del 17 de diciembre de 2026

Las tres fichas definitivas sustituyeron a Precio comercial en el operativo. Lo que cambió aquí:

- `capturas/tecnico/05-mi-trabajo.jpg` se volvió a capturar: la anterior mostraba _Análisis de
  precio comercial_ como una ficha operativa del predio 154, que ya no lo es.
- Se añadieron cinco capturas reales del 17 de diciembre tomadas sobre el entorno desplegado: la
  socioeconómica abierta, su aviso de campos por revisar, el trabajo guardado aparte, el selector
  de encuestas sin predio con las tres fichas y el aviso de una asignación retirada.
- La cifra «APARTADO 1 DE 24» era de la ficha anterior. La socioeconómica tiene 128 preguntas en
  15 capítulos, y el teléfono muestra 30 apartados porque algunos capítulos vienen divididos por
  subtítulos en la hoja entregada.
- Ninguna instrucción pide cerrar sesión, desinstalar ni borrar datos para resolver un problema.
