---
"@eia/application": minor
---

Renombrar el instrumento es una acción aprobada, y el título se corrige también en la campaña

El título operativo vive en dos sitios —la plantilla y el nombre de la campaña que la
reparte— y la web lee el segundo en cuatro pantallas. El importe oficial ahora ofrece
`rename_instruments` cuando la entrega ya está publicada e idéntica pero el título no es
el que el producto usa, y pone al día las campañas sin cerrar de esa plantilla. No toca
ninguna versión, ni el estado, ni una asignación, ni una respuesta.

También: `--new-version` se lee por presencia y no por el argumento siguiente, y la
comprobación del selector separa lo que bloquea de lo que sólo se informa.
