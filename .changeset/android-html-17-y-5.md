---
"@eia/web": patch
---

La página de descarga anuncia el código **17** en pruebas y el **5** en producción.

Las dos tarjetas reciben su enlace real, su QR regenerado, su tamaño, su fecha y el **SHA-256
calculado sobre el archivo descargado**, no sobre el que anunciaba Expo. La huella del certificado
de firma no cambia en ninguna de las dos, que es precisamente lo que permite instalar encima sin
desinstalar y sin perder la base de datos cifrada.

Los dos códigos QR se **decodificaron desde el archivo publicado** y contienen exactamente la
dirección de su tarjeta; se volvieron a decodificar después de formatear, porque un trazado SVG
reformateado que dejara de decodificar sería un código que nadie comprueba hasta tenerlo delante.

La tarjeta de **demo queda intacta**, verificado comparando el bloque antes y después: publicar una
versión de un ambiente no debe revertir el APK de otro.

Sin migración. Sin cambios de permisos, capacidades ni entradas al servidor.
