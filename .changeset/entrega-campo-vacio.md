---
"@eia/web": patch
---

Un campo obligatorio en blanco en la carga de cartografía devuelve «Revisa los datos enviados» en
lugar de tumbar la pantalla. El SHA-256 del paquete y la fecha de recepción se calculan fuera del
producto, así que llegar sin uno de los dos es corriente; hasta ahora el formulario entero, con el
archivo ya adjuntado, desaparecía tras un error de servidor.
