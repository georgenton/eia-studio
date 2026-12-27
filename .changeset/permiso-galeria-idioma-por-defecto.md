---
"@eia/field": patch
---

El permiso de galería que ADR-063 añadió llega también al idioma por defecto de Android, sin el cual
`lintVitalRelease` rechaza el APK de publicación por una clave traducida al inglés que el original no
dice. Una prueba compara ahora las dos listas, en ambas direcciones.
