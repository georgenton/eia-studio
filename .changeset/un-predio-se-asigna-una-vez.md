---
"@eia/domain": minor
"@eia/application": minor
"@eia/i18n": minor
"@eia/db": minor
"@eia/web": minor
---

Un predio se asigna una vez, a una sola persona, con todas sus fichas.

La unidad de asignación era *un predio en una campaña*, y un proyecto corre una campaña por ficha
entregada (migración 0065), así que enviar a alguien al predio 1 eran tres actos en tres tableros.
`assignParcelToTechnician` es uno: una transacción que resuelve las fichas del proyecto, comprueba
que el predio no sea ya de otra persona, escribe una asignación por ficha, abre la campaña que
falte y la activa. O todo, o nada — si falla la tercera, no quedan dos creadas.

La versión de cada ficha se **nombra**, nunca se adivina: la que la campaña vigente ya nombra, o la
única publicada cuando hay una sola. Dos publicadas y ninguna campaña es una negativa que dice
cuál ficha y por qué, y detiene toda la operación en vez de repartir dos de tres.

Nada se sobreescribe. Un predio que ya es de otra persona, o que tiene visita, borrador, respuesta
o fotografía, vuelve como una decisión que alguien toma, no como una reasignación silenciosa. Un
segundo clic no produce un segundo juego de filas. **Un responsable por predio** lo exige ahora la
base de datos (migración 0069, *constraint trigger*), porque «todas las asignaciones vivas de un
predio nombran a la misma persona» es una restricción entre filas que ningún índice único expresa.

Asignar no crea entrevistas: 170 predios son 510 accesos y cero `survey_instance`, cero visitas y
cero fotografías. Una ficha disponible y sin empezar no es una deuda de sincronización.

El tablero se lee predio primero — una tarjeta por `parcelId`, con la vía, el código, el
responsable, la abscisa cuando existe y un enlace al mapa; al abrirla, sus fichas con glifo y
palabra. *Asignar técnico* es la misma acción desde la ficha del predio y desde Trabajo de campo, y
antes del botón dice en palabras qué va a pasar: «Predio 1 · Se habilitarán 3 encuestas para la
persona seleccionada».

Ningún rol se amplía, y nada aquí llama a un modelo. ADR-043.
