---
"@eia/field": patch
---

La recuperación del almacenamiento se prueba contra las funciones que se compilan

Las cinco pruebas de `storage-open.test.ts` que cubrían «un intento fallido cierra lo que abrió» y
«dos aperturas a la vez» ejercitaban **copias locales** de `attemptOpen` y de la memorización,
escritas dentro del propio fichero. Describían la forma pretendida y no podían fallar si las
funciones que se compilan dejaban de tenerla.

Al escribir pruebas que sí ejecutan `openLocalDatabase` aparecieron dos agujeros, los dos en el
reparto del conector y no en la apertura:

- **Un efecto cancelado cerraba un conector que el efecto vigente necesitaba.** Dos efectos que
  esperan la misma apertura reciben el mismo conector, así que un remontaje rápido hacía que el
  efecto saliente cerrase el que el vigente acababa de guardar.
- **Un fallo posterior a la apertura abría un segundo conector sobre el mismo fichero** con el
  primero vivo y sin dueño — el estado que termina en «No se pudo abrir el almacenamiento local».

El conector resuelto se guarda ahora en `db/open.ts`, tirarlo es `discardLocalDatabase()` —un acto
con nombre, que el proveedor ejecuta antes de reintentar— y una cancelación no cierra nada. Ningún
camino borra el fichero, la clave, los borradores, las fotografías o la cola, y una base que se abre
sin cifrar sigue siendo una negativa.

Pruebas: código 21 (la 20 ya se repartió). Producción: código 8, que estaba reservado y nunca se
compiló.
