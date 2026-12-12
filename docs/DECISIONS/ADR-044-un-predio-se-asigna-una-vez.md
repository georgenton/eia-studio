# ADR-044 — Un predio se asigna una vez, a una sola persona, con todas sus fichas

- **Estado**: Accepted
- **Fecha**: 11 de diciembre de 2026
- **Contexto de entrega**: Producción V1, salida de brigada del 14–15 de diciembre de 2026
- **Amplía**: ADR-026 (una campaña es una instantánea operativa, enmendada el 10 dic 2026 a una
  campaña activa por ficha), ADR-037 (autoría de cuestionarios), ADR-038 (una corrección es una
  respuesta nueva)
- **Relacionados**: ADR-018 (el modo sin conexión es configuración), ADR-025 / ADR-029 (un valor
  almacenado no se renderiza; se renderiza su etiqueta), ADR-028 (EIA Field)

## El problema que lo motiva

La medida de éxito la escribió el dueño del producto así:

> «Que yo abra el predio 1 en la web, lo asigne **una vez** a **una sola persona** y, al actualizar
> Android, esa persona encuentre una tarjeta «Predio 1» con **las tres encuestas**.»

El producto no podía hacerlo, y no por una omisión de superficie. La unidad de asignación era *un
predio en una campaña*. Desde la migración 0065 un proyecto corre **una campaña por ficha
entregada**, y el estudio de Visión Ambiental entrega tres: afectaciones y adquisición de tierras,
análisis de precio comercial, servicios ecosistémicos. Enviar a alguien al predio 1 eran por tanto
tres actos, en tres tableros, con tres selectores de técnico y tres botones — y nada impedía que la
tercera quedara sin hacer, o quedara a nombre de otra persona.

Había además un bloqueo mutuo en el arranque. `assignParcel` exigía una campaña;
`assertCampaignActivatable` exige al menos una asignación. Un proyecto recién creado no tenía
ninguna de las dos: sin campaña no hay asignación, y sin asignación no hay campaña.

## La decisión

**Una operación de servidor, una transacción, un predio, una persona, todas las fichas del
proyecto.**

`assignParcelToTechnician` recibe una lista de predios y **un** técnico, y dentro de una sola
transacción: toma el candado del proyecto, resuelve las fichas, comprueba que ningún predio sea ya
de otra persona, escribe una asignación por ficha y por predio, abre la campaña que falte y la
activa. O todo, o nada: *si falla la tercera, no quedan dos creadas*.

Cinco decisiones concretas, y lo que cada una descarta.

### 1 · La versión se nombra, nunca se adivina

`resolveInstrument` (en `@eia/domain`, puro) toma la versión publicada de **exactamente dos
fuentes**: la campaña que ya es la operación vigente de esa ficha —alguien eligió esa versión al
abrirla, y esa decisión no se vuelve a tomar— o la única versión publicada de la ficha, cuando hay
una sola y por tanto no hay nada que elegir.

Cualquier otra situación es una **negativa con nombre**: `NO_PUBLISHED_VERSION`,
`AMBIGUOUS_PUBLISHED_VERSION`, `NO_CAMPAIGN`, `CAMPAIGN_VERSION_NOT_PUBLISHED`,
`AMBIGUOUS_CAMPAIGN`. En particular **«la más reciente» no se consulta nunca**: una versión
publicada no se retira, una corrección se publica como la siguiente (ADR-037), y un orden no es una
decisión. Adivinar ahí pondría a los hogares a contestar un cuestionario que nadie dijo que se
preguntaría.

Una ficha bloqueada **detiene toda la operación** y la nombra. La alternativa —asignar las dos que
sí están listas— produce un predio que la técnica abre esperando tres fichas y encuentra dos, sin
nada en ninguna pantalla que diga cuál falta ni por qué.

### 2 · El conjunto esperado es el del proyecto, no el del producto

«Las fichas de este proyecto» son sus filas de `survey_template`, porque eso *es* la declaración del
proyecto sobre qué levanta. No hay en código reutilizable ninguna lista de «las tres oficiales»,
ninguna clave (`levantamiento_areas_afectadas`…) y ningún conteo de preguntas (79 / 38 / 57): eso
sería este corredor cableado dentro del producto, que es lo que prohíbe la regla 3 de `CLAUDE.md`.
Un estudio que entregue cuatro hojas lee cuatro.

### 3 · El bloqueo mutuo era de granularidad, no de regla

`NO_ASSIGNMENTS` protege algo real: activar una campaña es el momento en que los teléfonos empiezan
a descargarla, y una campaña que nadie tiene que trabajar es una operación que se anuncia y no hace
nada. Lo que la volvía un bloqueo era que abrir, asignar y activar eran **tres transacciones**, así
que «al menos una asignación» sólo podía significar «al menos una que haya confirmado otra
transacción anterior».

Aquí son una. El conteo se lee **después** de escribir la asignación, contra exactamente lo que va
a existir al confirmar. La regla sigue rechazando una campaña sin nadie asignado: no hay asignación
de relleno, no hay bandera para saltarla y no hay conteo relajado. `activateCampaign` queda intacto
para todos los demás caminos.

Y la activación de las tres campañas ocurre en **una sola confirmación**, que es lo que impide que
la técnica vea una ficha, luego dos.

### 4 · Nada se sobreescribe; se devuelve una decisión

Un predio que ya es de otra persona, o que ya tiene visita, borrador, respuesta enviada o
fotografía, vuelve como **resultado** (`parcels-held`, con `OTHER_RESPONSIBLE` o `WORK_CAPTURED`),
no como excepción y no como reasignación silenciosa. Las dos respuestas legítimas —«déjalo como
está» y «tiene que cambiar de manos»— son de una persona. Mover la asignación debajo de un trabajo
ya capturado lo atribuiría a quien no lo hizo (ADR-038: lo levantado se corrige con una revisita).

Un segundo clic de **la misma** persona sobre **el mismo** predio no es una segunda operación: esas
fichas se informan como `reused` y no se toca ninguna fila.

### 5 · Un responsable por predio, y lo dice la base de datos

Migración **0068**: `app.assert_one_responsible_per_parcel`, *constraint trigger* diferible
`INITIALLY IMMEDIATE` sobre `app.field_assignment`. Dos asignaciones ordinarias vivas del mismo
predio no pueden nombrar a dos personas distintas.

No puede ser un índice único: la unicidad sobre `(tenant, project, parcel)` prohibiría la segunda
ficha, y sobre `(tenant, project, parcel, assignee)` permitiría a dos personas con tal de que cada
una apareciera una vez. «Todos iguales» es una restricción **entre filas**.

Las revisitas de corrección quedan fuera, igual que en el índice parcial de la migración 0051:
quién ejecuta una corrección es parte de lo que se pidió (ADR-038) y legítimamente puede ser otra
persona. Las canceladas también: una cancelación es el registro de una asignación que terminó.

## Lo que la operación no hace

- **No crea entrevistas.** Ninguna `survey_instance`, ninguna `field_visit`, ningún `field_media`,
  ninguna respuesta. 170 predios son 510 accesos y **cero** entrevistas vacías: una ficha
  disponible y sin empezar no es una deuda de sincronización, es trabajo que alguien hará cuando
  llegue.
- **No reparte.** Sin round-robin, sin ruta, sin sugerencia, sin modelo. Alguien mira el corredor y
  decide, y el registro dice quién decidió.
- **No amplía ningún rol.** Asignar sigue siendo `field.assignments.manage` (COORDINATOR,
  SOCIAL_SPECIALIST). Abrir y activar campañas sigue siendo `field.campaigns.manage`, que un
  especialista social **no** tiene: se lee como un hecho sobre quien llama, no se exige, así que un
  especialista asigna sobre las campañas que una coordinadora ya abrió y el resultado le dice,
  con nombre y cuenta, qué queda por activar.
- **No llama a ningún modelo.**

## La superficie

*Asignar técnico*, la misma acción desde *Cartografía y predios* → ficha del predio y desde
*Trabajo de campo*. Muestra la vía, el número del predio, su abscisa cuando la tiene, el sector, el
responsable actual si hay alguno, y las fichas que se habilitarán con su versión. Antes del botón,
una línea en palabras: **«Predio 1 · Se habilitarán 3 encuestas para la persona seleccionada»**, con
el conteo que da el servidor y no una constante.

El tablero se lee **predio primero**: una tarjeta por `parcelId` —nunca por etiqueta, número
desnudo, posición ni código, porque dos entregas pueden imprimir el mismo número y un código es
texto que alguien escribió—, con la vía, el código grande, el responsable, la abscisa cuando
existe y un enlace al mapa. Al abrirla se despliegan sus fichas, cada una con su nombre, su estado y
su propia acción.

Los estados son seis y cada uno lleva **glifo y palabra**, nunca color solo: *Sin asignar · Sin
iniciar · Borrador · Por sincronizar · Enviada · Requiere atención*. **«Por sincronizar» no se
deriva nunca en el escritorio**: es el estado del dispositivo —respuestas capturadas en una quebrada
y todavía en su bandeja— y el servidor, por construcción, no sabe de trabajo que no ha recibido. La
palabra existe en el catálogo para que el teléfono y el escritorio digan lo mismo (ADR-029).

No hay «Predio 0»: un dato ausente se dibuja ausente. Un cero que hace de dato desconocido es una
cifra sobre la que alguien actúa.

El mapa dentro del panel es un **enlace**, no un segundo mapa vivo: el producto ya sitúa un predio
sobre terreno real —fondo, vecinos, tramo de vía— en el Espacio del predio, y una segunda sesión de
MapLibre dentro de un panel sería una segunda implementación de la misma imagen. Abierto desde la
ficha del predio, ese mapa ya está en la pantalla.

## Consecuencias

- ~~El tablero por campaña (`AssignmentBoardSurface`, `assignParcel`, `reassignAssignment`) **se
  conserva**: mover la asignación de una sola ficha sin tocar las otras dos es algo real que querer,
  y es la única superficie que lo ofrece.~~ **Enmendado por ADR-046 (11 dic 2026).** Conservarlo
  dejaba dos superficies ofreciendo la misma decisión en dos unidades: asignar desde la de abajo
  entregaba una ficha de tres sin decirlo, y cambiar el técnico de una fila devolvía el
  `unique_violation` del disparador de §5 (TD-157). El tablero desaparece; el querer legítimo —
  mover el predio a otra persona — es *Cambiar de responsable* en la tarjeta, que mueve todas sus
  fichas vivas en una sola sentencia. `assignParcel` y `reassignAssignment` siguen existiendo y
  **se niegan** a dejar un predio a medio asignar, porque quitar una superficie no es
  autorización.
- Un proyecto cuyas fichas tengan más de una versión publicada necesita que alguien abra la campaña
  nombrando la versión, antes de la asignación combinada. Es una negativa con nombre, no un fallo.
- El disparador 0068 puede rechazar una reasignación por campaña que antes pasaba, si dejaría al
  predio con dos responsables. Es exactamente la regla; `reassignAssignment` sobre un predio con
  tres fichas tendrá que mover las tres, y eso queda anotado en `docs/TECH_DEBT.md`.
  **ADR-046 lo cerró**: ahora `reassignAssignment` nombra el acto que mueve el predio entero en vez
  de llegar al disparador, y ese acto existe.
- `FIELD_SYNC_PROTOCOL_VERSION` **no cambia**: el dispositivo ya lee `surveyWorks` —todas las fichas
  vigentes— desde la migración 0065, y aquí no se añade ni se quita nada del paquete.
