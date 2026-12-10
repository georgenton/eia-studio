---
"@eia/application": patch
---

El servidor comprueba lo que es responsabilidad del servidor: la jerarquía territorial y «al menos
un hallazgo».

`assertSubmissionComplete` se invocaba sin catálogo, de modo que toda la familia de reglas
`catalog_*` —código inexistente, padre ausente, padre incompatible— no se ejecutaba: una ficha que
nombraba un cantón de otra provincia se aceptaba y se guardaba. Ahora el envío se comprueba contra
la edición del catálogo que este despliegue publica, la misma que viaja en el Field Pack.

Y la fecha de «no admite fechas futuras» es la del calendario del proyecto (UTC-5) y no la del
servidor: entre las 19:00 y la medianoche en Ecuador, el «hoy» del servidor ya era mañana.
