---
"@eia/domain": patch
"@eia/application": patch
"@eia/i18n": patch
"@eia/web": patch
---

Cuando un formulario rechaza lo enviado, la pantalla lo dice en el idioma de la pantalla. Los
límites convertían las quejas del validador de esquemas —escritas en inglés— en el mensaje del
error, y las acciones web lo devolvían tal cual: al dejar vacía *Procedencia* en Documentos, la
respuesta era «Too small: expected string to have >=3 characters». Ahora el error lleva los
nombres de los campos y nada más, y la superficie decide qué se lee. Se mueven al catálogo cuatro
textos que estaban escritos a mano en el código, dos de ellos copia literal de una clave que ya
existía.
