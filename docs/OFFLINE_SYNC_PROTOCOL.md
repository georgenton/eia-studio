# The offline sync protocol

> The wire between EIA Field and EIA Studio. Schemas: `packages/field-sync-contract`. Server:
> `packages/application/src/field/{field-pack,sync}.ts` and `apps/web/app/api/field/*`. Decision
> record: **ADR-028**.

## 1. The invariant

> **The same command, sent any number of times, produces one result and one set of rows.**

Everything below is in service of that sentence. A retry is the ordinary case, not the exception:
a technician's connection returns for four seconds in a valley, the request is sent, the answer is
lost, and the device has no way to know which.

## 2. Three calls

| Route | Meaning |
|---|---|
| `POST /api/field/pack` | download my work: project, campaign, published questionnaire, my assignments, a validity window |
| `POST /api/field/sync` | here is what I captured (≤ 50 commands) |
| `POST /api/field/pull` | what changed for me |

Each resolves its caller through `resolveAccessContext` — the same function a workspace page uses.
The body may name a tenant and a project, and those are looked up **inside the caller's
memberships**; it may not name a user, and nothing on the server reads one. A tenant or project the
caller cannot see answers **404**, never 403, so the surface cannot be used to enumerate.

## 3. The Field Pack

Scoped to one technician. It carries the project's identity, the campaign, the **published**
`SurveyVersion` with its questions and options, and the caller's own assignments with the parcel
context needed to find a parcel — a code, a chainage, a side.

It never carries another technician's assignments, a respondent, a response, a coding, a finding, a
document, a geometry or a coordinate. That is asserted by
`packages/application/test/field-sync.integration.test.ts`, structurally (the parcel object has
exactly five keys) rather than by string search.

`openVisitId` and `instanceId` are handed to the device on purpose: a technician who reinstalls the
application, or syncs from a second device, must not start a second visit or a second response for
work the server already holds.

Each question also carries its **section** — the heading it is read under, in every language the
version carries (ADR-037). Presentation only: an answer points at a question code, and no heading
touches a code. The grouping is derived from the questions by the device rather than sent as a
structure, so a heading can never disagree with the questions it claims to hold.

### 3a. Protocol versions 2 and 3

`FIELD_SYNC_PROTOCOL_VERSION` moved from 1 to 2 when `section` was added, and the reason is the rule
§4 relies on: the pack's schemas are `.strict()`, so a **new field** breaks an older device's parse.
That is what distinguishes this from `media.declare`, which was added in Wave 2 without a bump — a
new command *type* changes no existing meaning, and an old device simply never sends it.

The version literal turns the failure into *your application is older than this server*, which is a
sentence somebody can act on, rather than a validation error deep inside a questionnaire.

**Version 3** (ADR-038) is the same rule again: `packAssignmentSchema` gained a `correction` object
— the assignment being corrected, the reason a coordinator wrote, and when it was asked for — so a
technician sent back to a parcel is told it is a **revisit** rather than a second household.

It carries **no previous answer**, deliberately. Knowing which question to re-ask is what the reason
is for, and a device that would otherwise never hold another visit's responses does not start
holding them because a figure was wrong (SECURITY.md §10e).

Devices built against an earlier version must be rebuilt; none is in anybody's hands
(`docs/FIELD_MOBILE_BUILDS.md`). The version is not a formality to be economical with — it is the
one thing standing between an old device and a pack it would misread.

### 3b. A correction needs no new command

A correction assignment **is** an assignment, so the four domain commands are unchanged:
`visit.start` → `survey.upsert_draft` → `survey.submit` → `visit.finish`, with the same
`commandId` idempotency, the same five outcomes and the same conflict handling. A retried submit
produces one correcting response and applies the correction once.

That is the main reason ADR-038 made a correction a new assignment rather than a reopening of the
old one: the offline protocol did not have to learn anything.

## 4. The command envelope

```ts
{
  commandId,          // generated once, at the moment of intent, never regenerated
  protocolVersion,    // refused if the server does not speak it
  deviceRevision,     // orders this device's own edits to one entity
  occurredAt,         // the device's clock — what the device believed, not the workflow's time
  appVersion,
  packSchemaVersion,
  type, payload
}
```

Four types: `visit.start`, `survey.upsert_draft`, `survey.submit`, `visit.finish`. Each is executed
by **the use-case the web form calls**, so a device cannot write a row a browser could not.

`deviceRevision` is a per-entity counter, not a vector clock: one assignment belongs to one
technician on one device, which is what makes a single counter sufficient.

## 5. Five outcomes

| Outcome | Meaning | Device |
|---|---|---|
| `applied` | the server did it now | done |
| `duplicate` | this exact command was already processed; the stored result is replayed | done |
| `superseded` | the intent is obsolete and the work is accounted for | **done** — stop retrying |
| `conflict` | the server will not do it and a person must look | stop; keep the local work |
| `rejected` | malformed or not permitted | stop; surface it |

`superseded` is the one that earns its place. A draft that arrives behind its own submit, or a
revision older than one already applied, can never succeed — and an outbox that retries it for ever
blocks every command behind it while the technician watches a count that never reaches zero.

## 6. Idempotency, concretely

`app.field_sync_receipt (tenant_id, project_id, user_id, command_id, command_type, outcome,
entity_kind, entity_id, device_revision, result, processed_at)`, unique on
`(tenant_id, project_id, command_id)`, FORCE RLS, write-once by grant **and** trigger, and scoped to
`user_id = app.current_user_id()` — a receipt names what one person's device did.

Processing one command:

1. look up the receipt → if present, replay it, relabelled `duplicate`;
2. check the conflicts (§7);
3. run the use-case;
4. record the receipt (`on conflict do nothing`, because two retries can legitimately race);
5. answer.

The receipt is written **after** the work, not in the same transaction, and that is a deliberate
trade: a use-case opens its own transaction, and a crash between the two leaves work applied and
unrecorded — which the retry resolves, because the use-case returns *the same* visit or response.
The reverse order would acknowledge work that never happened, so it is never used.

## 7. Conflicts, and what happens to the technician's work

| Case | Outcome | Local work |
|---|---|---|
| Assignment is no longer the caller's | `conflict: assignment_reassigned` | **kept**, marked *requiere revisión* |
| Assignment cancelled | `conflict: assignment_cancelled` | **kept** |
| Campaign closed | `conflict: campaign_closed` | **kept** |
| Questionnaire changed on the server | `conflict: survey_version_changed` | **kept**, and never reinterpreted |
| Draft arriving after its own submit | `superseded` | settled; the submitted answers stand |
| Older device revision after a newer one | `superseded` | settled; the newer answers stand |

Nothing in this table deletes anything on the device. An assignment the server stops sending is
**marked revoked**, never removed, because there may be a day of work under it.

## 8. Pull

Returns the caller's **current** assignment set plus the ids that are no longer theirs, rather than
a diff. The set is bounded by design — one technician, one campaign, twelve assignments in this
pilot — so a diff would buy nothing and would introduce the one failure an offline client cannot
recover from: a change that fell between two cursors and is never seen again.

The cursor stays in the protocol as an opaque token, so a future incremental pull can change what it
encodes without a version bump, and so the device can show *última sincronización*.

A successful pull renews the offline window on the session's own terms.

## 9. Ordering on the device

The outbox drains strictly in insertion order, and the batch stops at the first command that does
not settle. A submit that overtook its own `visit.start` would arrive naming a visit the server has
never issued; a draft that overtook a newer draft would be written backwards.

A command formed before its visit was acknowledged carries `visitId: null` and is **patched** with
the server's id before it is sent. The `commandId` is untouched by the patch, so patching can never
create a duplicate.

## 10. What the protocol deliberately does not do

- It does not synchronise rows, or anything generic. Four intents, four use-cases.
- It does not replicate a project offline. A technician's device holds a technician's work.
- It does not carry media. There is no media domain yet (TD-037).
- It does not let the device assert identity, a tenant it is not on, or a questionnaire version the
  campaign does not name.

## 11. Varias fichas en el mismo proyecto (10 de diciembre de 2026)

Un proyecto puede tener una campaña vigente **por instrumento** (migración 0065, ADR-026
enmendada). Eso cambia dos mensajes y nada más del protocolo.

### 11.1 El pack lleva una lista

| Campo | Qué lleva | Quién lo recibe |
|---|---|---|
| `surveyWork` | **el primer** instrumento vigente, en el que el técnico tiene trabajo | todo el mundo, como hasta ahora |
| `surveyWorks` | todos los instrumentos vigentes en los que tiene trabajo | sólo quien envía `supports.multiInstrument: true` |

El orden es **por fecha de activación ascendente**. Esa es la decisión que protege a los APK ya
instalados: leen `surveyWork`, y activar una campaña nueva no les cambia la ficha que ya tenían. Con
orden descendente, un técnico a mitad de un predio habría encontrado otro formulario.

Una campaña en la que el técnico **no** tiene asignaciones no viaja. Un instrumento en el teléfono
sin ningún predio detrás es una invitación a empezar una captura que nadie pidió.

### 11.2 El pull revoca sobre la unión

`revokedAssignmentIds` se calcula sobre **todas** las campañas vigentes, no sobre la que la
respuesta lleva. Si no, un proyecto con tres campañas contestaría a un dispositivo que tiene las
tres: *«las otras dos ya no son tuyas»*, y el dispositivo marcaría un día de trabajo real *requiere
revisión* por una cifra que no hablaba de él. `surveyChangesList` acompaña a `surveyChanges` con la
misma regla de compatibilidad que `surveyWorks`.

### 11.3 En el dispositivo

- `local_assignment` guarda `campaign_id`, `survey_version_id` e `instrument_name` (migración local
  8, retrollenada desde la única campaña que el dispositivo ya tenía).
- `local_question` y `local_option` están **ya** indexadas por versión de cuestionario, así que tres
  definiciones conviven sin cambiar su forma.
- `field_pack` sigue siendo una fila —la primera ficha—, porque el motor de sincronización lee de
  ella el cursor y la validez.
- Las pantallas resuelven su cuestionario **desde la asignación** (`packForAssignment`). Una fila
  anterior a la migración 8 no nombra versión y cae en la única campaña a la que pertenece.
- *Mi trabajo* se agrupa por ficha cuando hay más de una, y no dibuja encabezado cuando hay una.

### 11.4 Qué necesita un APK anterior

Sigue funcionando, con su ficha, sus borradores, su bandeja de salida y sus fotografías intactos. Ve
una sola ficha hasta instalar una versión que declare `supports.multiInstrument` — el APK del 10 de
diciembre de 2026 en adelante.

## 12. De qué base es esta cola (12 de diciembre de 2026)

Cierra TD-166. La pregunta que el protocolo no sabía responder es **cuál de dos bases** son las
filas que un teléfono tiene: un aparato distinguía una base de otra por los identificadores que
acuña el servidor —el tenant, el proyecto, el técnico— y esos identificadores **sobreviven a un
vaciado**. Después de borrar y re-crear las filas operativas vuelven a existir el mismo correo, el
mismo *slug* de proyecto y el mismo código de predio sobre filas distintas, así que una cola acuñada
contra la base anterior se reenviaba contra la nueva y todas las comparaciones decían «la misma».

### 12.1 Un testigo opaco, no una versión

`app.project.data_generation` (migración 0076) es un uuid que **sólo se compara por igualdad**. No
es marca de tiempo ni contador: nadie puede deducir de dos valores cuál es más nuevo, y eso es
deliberado. Un valor que invitara a ordenarse se leería como una versión del estudio, y un teléfono
empezaría a decidir cuál de dos bases es «la correcta» —una decisión que nada en un aparato está en
condiciones de tomar—.

El valor por omisión es uno nuevo por fila, así que un proyecto **re-creado** trae otra generación
sin que nadie intervenga. Una base **restaurada o reimportada** bajo una fila de proyecto que
sobrevive no la cambia: eso es un acto de una persona y tiene su propia operación,
`rotateProjectDataGeneration`, que exige `project.configure` y se audita **con el motivo y nunca con
el testigo** —una línea de bitácora que lo llevara entregaría a quien la lea el único valor con el
que un aparato decide si su jornada pertenece a esta base—.

### 12.2 Dónde viaja, y por qué no dentro de `project`

En el **nivel superior** del paquete y `nullish`, y sólo a un cliente que lo pide
(`supports.dataGeneration`). `packProjectSchema` es `.strict()` y una compilación ya instalada lo
analiza, así que una clave dentro de `project` dejaría a ese aparato **sin poder descargar trabajo**
—exactamente lo contrario de lo que una corrección busca—. Es la misma regla que ya siguen
`catalogues`, `surveyWorks` y `looseWork`.

**El orden de despliegue no es opcional.** Las rutas `/pack` y `/pull` analizan `supports` con un
objeto `.strict()`, de modo que un servidor anterior a la clave **rechaza la petición con 400** en
vez de ignorarla. Primero el servidor, después la aplicación. Un entorno está listo cuando su propio
`/api/field/v4/pack` responde 401 y no 400 a un cuerpo que lleve `supports: { dataGeneration: true }`.

Medido, no recordado. El 12 de diciembre de 2026, con staging sirviendo `cd8a749`:

| cuerpo | respuesta |
|---|---|
| `{"tenantSlug":"x","projectSlug":"y"}` | 401 |
| `… ,"supports":{"dataGeneration":true}` | **400** |

Es decir: una aplicación compilada con esta versión **no habría podido descargar trabajo** del
staging de ese día. La regla no es una precaución teórica.

### 12.3 El empuje lo lleva, y por eso la negativa llega a tiempo

`v4SyncPushRequest` lleva `dataGeneration` **opcional**, que es seguro en esa dirección porque el
esquema lo analiza el servidor: una compilación que ya está en el bolsillo de alguien no envía nada y
su petición se sigue entendiendo, lo que le permite recibir **un motivo** en vez de un error de
validación que no sabría leer.

**El silencio ya no pasa.** `isStaleDataGeneration` sigue leyendo la ausencia como *este aparato no
puede saberlo* —responde la pregunta por la que se llama, y el silencio no es una respuesta a esa
pregunta—, pero la **política** que decide si el lote puede escribirse es ahora `pushRefusalFor`, y
refusa las dos cosas:

| lo que el aparato declaró | razón cerrada | qué significa |
|---|---|---|
| nada | `data_generation_not_declared` | la aplicación es anterior al operativo actual, o todavía no ha descargado paquete |
| otra base | `stale_data_generation` | la cola pertenece a una base que ya no es ésta |
| esta base | — | se procesa |

El porqué del cambio (17 dic 2026): mientras convivían legítimamente compilaciones viejas y nuevas,
rechazar por no poder decir habría detenido la jornada de toda aplicación instalada, así que lo
desconocido pasaba. **Después de re-crear la base para un operativo renovado ese razonamiento se
invierte**: toda compilación que el operativo reparte declara el testigo, de modo que un aparato que
no declara nada es una compilación *anterior* al corte — y su base local es exactamente la que el
corte vació en el servidor y no en el teléfono. Dejarla pasar dejó de ser la opción prudente; es la
que escribe trabajo de ensayo dentro de un estudio real.

Son **dos razones y no una** porque mandan a la persona a sitios distintos: *tu aplicación está
anticuada o aún no has descargado tu trabajo* no es *la coordinación re-creó la base*.

Va en el empuje y no sólo en el pull por el orden en que un aparato sincroniza —**envía antes de
traer**—, así que un teléfono que todavía no sabe que la base se re-creó entregaría la jornada y se
enteraría después. Con el testigo aquí, `processWorkSyncCommands` lee la generación vigente **antes
del bucle** y, si no coincide, responde **el lote entero** con `rejected` y la razón cerrada
`stale_data_generation` **sin escribir nada**. Ahí está la propiedad que importa: un lote rechazado a
medias dejaría una visita abierta en una base a la que el resto de la jornada no pertenece.

No hay una sexta salida. La negativa viaja en las cinco que ya existen, con una razón cerrada que el
aparato compara por igualdad.

### 12.3b La autorización de subida va antes que los bytes

Las fotografías no viajan por el canal de órdenes (ADR-032): el aparato pide un intento de subida,
hace el PUT contra el proveedor, finaliza y **sólo entonces** manda la orden que declara de qué es la
fotografía. Rechazar únicamente la orden la rechaza cuando el fichero ya está en el depósito, y un
objeto almacenado al que nada apunta es justamente el huérfano que este producto ya tuvo que limpiar
una vez.

Por eso las dos rutas de intento —`POST /api/field/media/intent` y
`POST /api/field/v4/evidence/intent`— aplican las mismas dos negativas **antes de firmar una URL**
(`assertFieldUploadGeneration`). La declaración es opcional también en esos cuerpos, por la misma
razón que en el empuje. El teléfono conserva la fotografía en los dos casos; lo que cambia es que una
aplicación anticuada no deja nada atrás en el almacenamiento mientras espera a ser sustituida.

### 12.4 Qué le pasa al trabajo

Se **aparta; no se borra y no se reintenta**. Reintentar sería golpear a un servidor que va a seguir
diciendo que no; liquidar cada orden como un fallo propio enterraría el motivo en nueve filas de
vocabulario prestado. El teléfono anota el error de sincronización, deja la cola intacta, y la
reconciliación del siguiente paquete la copia a `local_quarantined_work` —privada, legible, con las
respuestas— donde se queda hasta que una persona la lea.

El centro de sincronización lo dice en una frase, por encima de todas las cuentas, porque es la única
línea de esa pantalla que cambia lo que las cuentas significan: no se envió nada, no se perdió nada,
y esperar no lo arregla.

### 12.5 Qué necesita un APK anterior

Nada, y sigue entregando. No pide el testigo, no lo recibe y no lo envía; el servidor lee su silencio
como desconocimiento y procesa su jornada igual que ayer. Lo que ese aparato no gana es la
protección: su cola se sigue distinguiendo sólo por identificadores, que es el hueco que esta versión
cierra para quien instale la siguiente.

## 13. Reglas de preguntas negociadas por el cliente

`supports.questionRules` declara que la aplicación entiende las alternativas exclusivas
(`constraints.exclusiveOptionCodes`) y los campos condicionales bloqueados
(`appliesWhen.disableWhenNotApplicable`). Ambas propiedades son opcionales; las versiones
anteriores conservan su definición. No cambia la versión del protocolo. Una migración amplía los
CHECK de forma del JSON: la restricción anterior rechazaba las dos propiedades nuevas aunque las
columnas ya existieran. Debe aplicarse antes de publicar las fichas corregidas.

Un paquete que contiene reglas activas exige tanto `controls` como `questionRules`. Si el cliente
no las declara, `/api/field/pack` y `/api/field/v4/pack` responden 426 con una indicación legible
de actualizar. No se elimina una regla para satisfacer un parser estricto antiguo. Las nuevas
propiedades vacías o falsas se omiten para esos parsers. El fallo de descarga conserva el paquete
local y los borradores; el envío de trabajo de versiones anteriores mantiene su contrato.

Primero se despliega el servidor compatible; después se distribuye el APK; por último se publican
las nuevas fichas y se usan en trabajo nuevo. El APK anuncia la propiedad tanto al descargar como
al consultar cambios, y un servidor anterior con `supports` estricto rechazaría la petición.
`pull` devuelve identificadores y estados; las definiciones se negocian en `pack` antes de su
persistencia local. Esta secuencia debe verificarse en staging antes de distribuir en producción.

## 14. El régimen del proyecto viaja en el paquete (16 diciembre 2026, TD-189)

Hasta la 23 el teléfono declaraba `DEMO_SIMULATION` en toda encuesta suelta y todo predio temporal,
porque era el único valor que el servidor aceptaba. ADR-057 convirtió la respuesta en una propiedad
del proyecto —hay una autorización registrada, o no la hay— y el servidor **rechaza** una
declaración que no concuerde en vez de corregirla. Un aparato que no puede enterarse de la
respuesta, por tanto, no puede capturar en un proyecto autorizado.

| Campo | Qué lleva | Quién lo recibe |
|---|---|---|
| `captureRegime.required` | `DEMO_SIMULATION` o `LIVE_OPERATIONAL`, lo que una captura de este proyecto debe declarar | sólo quien envía `supports.captureRegime: true` |
| `captureRegime.validUntil` | cuándo caduca la autorización vigente, o nulo si no caduca | igual |

Va en la **raíz** del paquete y es anulable, que es la regla que `catalogues`, `surveyWorks`,
`looseWork` y `dataGeneration` ya seguían: cada objeto del paquete es `.strict()`, así que una clave
que una compilación instalada no conozca detendría su descarga entera. **No se subió el protocolo a
5**: un 426 habría dejado sin sincronizar a las 22 y 23 repartidas, incluido el aparato que sostiene
las pruebas de aceptación, y romper la entrega de hoy para preparar la captura de mañana es el orden
equivocado.

**La respuesta se refresca también en `pull`.** *Sincronizar ahora* es lo que un técnico pulsa
durante la jornada, y una autorización registrada después de la descarga de la mañana no debía
esperar a la siguiente.

**La ausencia es simulación**, en los cuatro caminos: sin fila local, servidor anterior al campo,
compilación que no pregunta, proyecto sin autorización. Y una respuesta nula **no borra** lo que al
teléfono ya le dijeron: hablar con un entorno más antiguo no es una forma de olvidar.

El régimen queda **fijado al abrir**. `loose.draft` y `loose.submit` no lo llevan, de modo que una
captura abierta como simulación sigue siéndolo aunque la autorización se registre a media tarde —la
procedencia no se reescribe hacia atrás (invariante 4, ADR-005).

`validUntil` sirve para avisar, no para permitir: el servidor relee la autorización **dentro de la
transacción que escribe la captura**, así que una que caducó mientras el teléfono estaba sin señal
produce un rechazo y el trabajo se queda en el aparato, íntegro. Ese rechazo, y el de un proyecto
sin autorización, son los dos únicos que el teléfono reescribe a una frase comprensible; los demás
conservan las palabras del servidor.
