---
"@eia/web": patch
---

El enlace de descargas se declara en el compose, no sólo en Coolify (deploy/coolify/compose.yml)

Un registro de almacenamiento en Coolify no monta nada en un servicio basado en compose: el registro
existía, el volumen de Docker existía, los ficheros estaban dentro y `docker inspect` mostraba un
solo montaje, el de la CA. Los APK se servían sólo porque se habían copiado dentro del contenedor en
marcha, que el despliegue siguiente descarta.
