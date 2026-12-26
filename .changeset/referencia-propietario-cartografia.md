---
"@eia/db": minor
"@eia/domain": minor
"@eia/application": minor
---

El propietario de la cartografía es una referencia, no un informante

La entrega de una vía trae, en el campo `propietari` de cada polígono, el nombre de una persona. El
importador no lo guardaba y `app.parcel` no tenía dónde ponerlo, así que importar los polígonos no
precargaba nada: ni coordinación sabía a quién corresponde un predio antes de repartirlo, ni el
técnico llegaba sabiendo con quién iba a hablar.

`pii.parcel_owner_reference` lo guarda donde corresponde. Vive en `pii` y no en `app`, y la
consecuencia práctica es la razón: `app.parcel` no gana ninguna columna, de modo que ninguna
consulta escrita para el mapa, el tablero o un recuento puede devolverlo por accidente.

Se identifica por *(organización, proyecto, fuente, código)* con el código **como texto** —`001`
es `001` y nunca `1`— y distingue dos estados por un nulo: importada sin predio vinculado, que se
puede adelantar antes del eje, y vinculada al predio real. La vinculación posterior es idempotente
y **una correspondencia ambigua se informa en vez de resolverse**. `SIN DATO` se conserva literal y
no cuenta como persona.

Quien la lee no es quien lee datos personales. La política admite tres ramas y ninguna global:
`pii.read`, la nueva bandera que llega desde `field.assignments.manage` —quien decide qué predio va
a quién tiene que saber a quién corresponde— y la rama estrecha del técnico, que ve **sólo los
predios que tiene asignados**, por un `EXISTS` sobre sus propias asignaciones. Un técnico sin esa
asignación, otro proyecto con el mismo código y otra organización con el mismo código no ven nada,
y cada negativa está afirmada en la prueba.

Lo que la entrega dijo no se reescribe, en dos capas: `GRANT UPDATE` por columna y un disparador
escrito **en negativo** —todo menos `is_current`, `parcel_id` y `linked_at`—, de modo que una columna
añadida mañana queda protegida por omisión. Retirarla es `is_current = false` con un motivo legible,
nunca un borrado. El predio vinculado es del mismo proyecto **por clave foránea** (organización,
proyecto y predio), para lo cual `app.parcel` gana `UNIQUE (tenant_id, project_id, id)`.

La identidad de una entrega no es su nombre: *(fuente, código)* no acredita que sea la misma
entrega, así que la carga contrasta huella, fecha y valor literal. Un reintento idéntico es inocuo;
cualquier diferencia detiene la entrega **entera** antes de escribir una fila, en vez de mezclar dos
archivos bajo una etiqueta.

Importar, vincular y retirar quedan auditados con la fuente y los recuentos, y **nunca con un
nombre**.
