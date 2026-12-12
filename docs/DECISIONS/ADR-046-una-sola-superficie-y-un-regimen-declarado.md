# ADR-046 — Una sola superficie para asignar, y un régimen declarado antes del primer clic

- **Estado**: Proposed
- **Fecha**: 11 de diciembre de 2026
- **Contexto de entrega**: Producción V1, salida de brigada del 14–15 de diciembre de 2026
- **Enmienda**: ADR-044 (un predio se asigna una vez, a una sola persona, con todas sus fichas) —
  concretamente la consecuencia que decía «el tablero por campaña **se conserva**»
- **Amplía**: ADR-005 (procedencia con cuatro facetas), ADR-032 (una fotografía es evidencia de una
  visita), ADR-038 (una corrección es una respuesta nueva)
- **Relacionados**: ADR-016 (404 en lugar de oráculo), ADR-025 / ADR-029 (un valor almacenado no se
  renderiza; se renderiza su etiqueta), ADR-028 (EIA Field), ADR-031 (una clave no lleva nombre de
  archivo)

## El problema que lo motiva

Una auditoría independiente revisó ADR-044 ya integrada, encontró sus pruebas en verde y después
ejercitó el código. Encontró tres defectos. Ninguno de los tres es una omisión de superficie.

**Primero: seguían existiendo dos superficies de asignación.** La página de *Asignaciones*
renderizaba el tablero predial *y*, debajo, el tablero por campaña, con su propio selector de
técnico y su propio botón. Asignar desde el de abajo entregaba **una** ficha de las tres y nada en
la pantalla lo decía; y si después alguien cambiaba el técnico de una fila, la migración 0068
rechazaba el commit con un `unique_violation` — un error de base de datos donde correspondía una
frase (TD-157). Además *Mi trabajo* en la web seguía agrupando por **instrumento**: un predio con
tres fichas eran tres líneas sueltas, en tres partes de una lista, mientras el teléfono ya
dibujaba una tarjeta por predio. Los dos clientes no coincidían en qué es el trabajo de un día.

**Segundo: el régimen del primer clic.** `openDraftCampaign` escribía `LIVE_OPERATIONAL` sin
preguntar, porque es lo que escribe el abridor explícito de campañas. De modo que la primera
asignación sobre una base de ensayo vacía producía filas **operacionales en vivo**, y cada visita,
cada respuesta y cada fotografía posterior heredaban la etiqueta leyéndola de esa campaña. Y
`projectRegime` hacía una pregunta booleana al proyecto entero — *¿alguna campaña de este proyecto
es `DEMO_SIMULATION`?* — y estampaba la respuesta en **todas** las asignaciones que escribía, de
todas las campañas: procedencias mezcladas en los dos sentidos.

**Tercero: una fotografía confirmada sin contrastar sus bytes.** La deduplicación de
`declareFieldMedia` comparaba `(visita, localId)` y nada más. Un `localId` se acuña en el aparato
al cerrar el obturador y no se regenera, así que una segunda llegada *es* un reintento — salvo
cuando el PUT falló y el aparato volvió a subir, lo que por diseño produce un `stored_object`
nuevo (ADR-031). Ese caso se respondía `already_declared`, que en el cable es `applied`, y
`applied` es lo que libera la única copia de la fotografía en el teléfono. `submitLooseSurvey`
tenía la misma forma: devolvía «ya enviada» sin mirar lo que había llegado, de modo que una
**segunda entrevista con otras respuestas** se contestaba como un éxito.

## La decisión

### 1. Una sola superficie, y la negativa en el caso de uso

El tablero por campaña desaparece: `AssignmentBoardSurface`, `assignParcelAction` y
`reassignAssignmentAction` se eliminan, y *Asignaciones* dibuja únicamente el tablero predial.
*Mi trabajo* en la web pasa a ser **una tarjeta por predio con sus fichas dentro**, agrupada por
`groupMyWorkByParcel` en `@eia/domain` — la misma clase de regla pura que usa el teléfono, y por
el mismo motivo: «enviar la primera ficha no cierra las otras dos» queda afirmado en una prueba en
vez de prometido por dos pantallas.

Quitar una superficie no es autorización (invariante 2), así que los dos actos estrechos siguen
existiendo y **ahora se niegan**:

- `assignParcel` rechaza una asignación que dejaría el predio parcialmente asignado — el predio no
  tiene nada vivo y el proyecto pide más de una ficha — y rechaza nombrar a una segunda persona.
  Sigue permitido lo que de verdad es una ficha de trabajo: un proyecto de una sola ficha, y un
  predio cuyas fichas vivas ya son **de esa misma persona**, que es el caso legítimo de «mover una
  ficha» para el que ADR-044 conservó el acto.
- `reassignAssignment` rechaza mover una ficha de un predio que tiene hermanas, y **nombra** el
  acto que mueve el predio entero.

### 2. *Cambiar de responsable*, el acto que faltaba (cierra TD-157)

`reassignParcelResponsible`: toma el cerrojo del proyecto, lee las asignaciones vivas ordinarias
del predio, aplica `assertAssignmentReassignable` **a todas antes de escribir ninguna**, y las
mueve **en una sola sentencia** — porque el disparador de 0068 es `DEFERRABLE INITIALLY IMMEDIATE`
y un bucle fila a fila pasa por un estado en que el predio tiene dos responsables, rechazado por
la misma regla que el acto existe para satisfacer.

No crea, no cancela y no borra nada. Una ficha con visita, respuesta o fotografía **no se mueve**:
atribuir el trabajo de una persona a otra es lo que prohíbe el invariante 9, y la puerta para una
respuesta equivocada es la revisita (ADR-038). Una revisita de corrección queda fuera del conjunto,
igual que lo está del disparador: quién ejecuta una corrección es parte de lo que se pidió.

### 3. El régimen se declara o no se escribe nada

`resolveCaptureRegime` admite exactamente dos fuentes, y ninguna es la ausencia de filas:

1. la **declaración de quien decide**, en el momento en que se abriría la campaña; o
2. el régimen que las campañas **ya existentes** de ese proyecto llevan, cuando coinciden — que es
   leer una declaración anterior, no inferir una del silencio.

Todo lo demás es `undeclared`, y entonces `assignParcelToTechnician` devuelve
`regime-not-declared` y **no escribe nada**: ni campaña, ni procedencia, ni asignación. No hay
valor por omisión en ninguna de las dos direcciones, por la razón que da IG4-001 sobre el
clasificador: un `LIVE_OPERATIONAL` equivocado convierte un ensayo en hecho histórico, y un
`DEMO_SIMULATION` equivocado esconde respuestas reales de todo control que busque datos personales
en vivo *y* abre la puerta del modelo (SECURITY.md §10c).

Una declaración que **contradice** lo que el proyecto ya dice se rechaza nombrando el régimen del
proyecto, incluso cuando no haya ninguna campaña que abrir: asignar igualmente sería anular en
silencio lo que alguien afirmó.

Cada asignación toma además el régimen de **su propia campaña**, no uno del proyecto, lo que
elimina la mezcla. `createSurveyCampaign` hereda el régimen acordado del proyecto cuando existe y
conserva `LIVE_OPERATIONAL` cuando el proyecto no tiene ninguna campaña — la lectura honesta de
«una consultora abre una operación», y el caso en que el acto combinado pide que alguien declare.

**Nada se reetiqueta.** Las filas existentes conservan el régimen que tienen (regla 7); esto sólo
decide el de las que se escriban a partir de ahora.

### 4. Una confirmación es verificable

`declareFieldMedia` y `declareLooseMedia` contrastan el `stored_object` antes de responder: el
mismo `localId` con un objeto distinto es `FieldMediaDeclaredWithOtherBytes`, y en el cable un
**`conflict`**, que es el único resultado que deja el archivo en el teléfono y lo marca para que
una persona lo mire. Lo ya registrado no se reemplaza nunca.

`submitLooseSurvey` compara el contenido, como ya hacía el camino asignado: idéntico es un
reintento y se contesta «ya la tengo»; distinto es otra entrevista, se rechaza, se nombra y se
conserva en el aparato.

El motivo se transmite como `submitted_server_side`. `conflictReason` es un `z.enum` dentro de un
esquema `.strict()` que las builds instaladas ya parsean, así que un sexto valor sería un error de
parseo en cada teléfono en campo; la frase que lee el técnico viaja en `message`, en castellano.
Queda anotado en TD-159, que es la entrada sobre el recibo que no nombra la fotografía.

## Consecuencias

- Un proyecto con varias fichas sólo puede empezar por el acto combinado. Es intencionado, y
  cambia dos pruebas de integración que construían su escenario con el acto estrecho; ambas
  afirman ahora la misma propiedad sobre la forma que el producto produce de verdad.
- `assignParcelToTechnician` gana una entrada opcional (`declaredRegime`) y un resultado nuevo
  (`regime-not-declared`). La superficie pregunta **una sola vez**, sin preseleccionar.
- Sin migración. El régimen ya se declaraba en la procedencia de la campaña; lo que faltaba era
  leerlo y, cuando no existe, pedirlo.
- Lo que **no** se construyó: un campo de régimen en `app.project`. El producto no tiene hoy un
  lugar donde un proyecto se declare ensayo o estudio real, y añadir una columna que sólo este
  acto escribiera sería un interruptor sin lector (la doctrina del registro de configuración).
  Cuando exista, `resolveCaptureRegime` gana una tercera fuente y nada más.
