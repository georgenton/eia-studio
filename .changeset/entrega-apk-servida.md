---
"@eia/web": patch
---

La página de entrega de Android sirve el APK desde la propia aplicación, en `/descargas`, en vez
de enlazar artefactos de Expo. Las tarjetas de Pruebas y Producción declaran el código de versión,
el SHA-256 y la fecha del fichero servido; la de Demo no cambia.
