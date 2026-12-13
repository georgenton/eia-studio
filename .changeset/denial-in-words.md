---
"@eia/i18n": patch
"@eia/web": patch
---

Una negativa dice en palabras lo que un rol no incluye, en lugar de la clave que comprueba el
dominio: «Tu rol Equipo no incluye **este proyecto**» donde antes decía «no incluye **project**».
Cada permiso del catálogo tiene su frase en los dos idiomas, y una clave sin frase falla la
compilación en vez de llegar a una pantalla.
