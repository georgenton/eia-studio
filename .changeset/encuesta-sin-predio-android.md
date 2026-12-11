---
"@eia/field": minor
---

EIA Field levanta una entrevista que todavía no tiene predio: se abre sin señal, se guarda con su
folio derivado en el propio dispositivo, admite fotografías y se sincroniza aunque el teléfono no
tenga ningún paquete de trabajo descargado.

Migración local 11 (aditiva, sólo hacia adelante): `local_loose_capture`, `local_loose_answer` y
`local_loose_media` como tablas propias — ninguna consulta escrita para un predio puede alcanzarlas
— más lo que el técnico escribió (`edit_text`) junto a la respuesta interpretada, en los dos tipos
de respuesta.

Cuatro defectos corregidos en el camino:

- lo tecleado en una pregunta numérica se guardaba sólo en memoria de pantalla, así que al reabrir
  la ficha `"1,23.5"` y `"-"` volvían **en blanco** y `"15,"` volvía `"15"`;
- *Guardar borrador* encolaba una entrega en cada pulsación, sin guardia, así que cuatro
  pulsaciones producían cuatro entregas idénticas y un contador que **subía** al ser prolijo;
- una fotografía que no era PNG se declaraba JPEG — y el servidor verifica los primeros bytes, así
  que la carga se rechazaba; ahora el formato se lee del archivo o el archivo se rechaza, nunca se
  reetiqueta;
- un 401 se trataba como pérdida de señal y se reintentaba para siempre; ahora se distingue permiso
  retirado, enlace de carga caducado, falta de señal y falla temporal del servicio, y la pausa
  conserva todos los borradores y todas las fotografías.
