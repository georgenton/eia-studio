# Manuales de uso de EIA Studio

Los cuatro documentos en Markdown son la fuente de los PDF destinados al equipo de campo.
Las capturas existentes son imágenes reales del entorno de pruebas. No se retocan para
representar una funcionalidad que todavía no se haya probado.

## Regenerar los PDF

Con Node.js, Pandoc 3 o posterior y Python con ReportLab instalados, ejecutar desde la raíz del
repositorio:

```sh
node tooling/scripts/render-manuals.mjs
```

El generador usa las fuentes incluidas en `marca/fonts`, genera los cuatro documentos en `pdf`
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
