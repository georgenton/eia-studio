# Writing a questionnaire

> How a `SurveyTemplate`, a `SurveyVersion` and its questions come into existence inside the
> product. Related: ADR-037 (the decision), ADR-006 (a published version is immutable), ADR-029
> (one bilingual definition), ADR-030 (*Preparar proyecto*), `docs/PROJECT_INTAKE.md`,
> `docs/OFFLINE_SYNC_PROTOCOL.md`, `docs/TENANCY.md` §3.1.

## 0. Where it is

*Preparar proyecto* → stage 5, **Formularios**
(`/t/:tenant/p/:project/intake?stage=surveys`).

Until Go-Live Wave A a `SurveyVersion` could be created by exactly one thing — the demonstration
seeder — so every questionnaire was a developer task. It is now written here, by the people
preparing the project.

## 1. The model, which did not change

```
SurveyTemplate  (the questionnaire as a concept: "Ficha socioeconómica")
  └── SurveyVersion   DRAFT → PUBLISHED → RETIRED   (the definition answers point at)
        └── SurveyQuestion   code · ordinal · type · prompt · help · required · sensitivity · section
              └── SurveyOption   code · label · ordinal
        └── SurveyQuestionTranslation / SurveyOptionTranslation   (the other language)
```

An answer references a **version**, never a template. That is why the rest of this document is
mostly about when a version may and may not change.

## 2. The lifecycle

| State | What may happen |
|---|---|
| `DRAFT` | rewritten freely, as often as the author likes; deleted |
| `PUBLISHED` | nothing. Not a prompt, not an option's label, not a translation, not a heading |
| `RETIRED` | nothing, and it is never reopened |

Enforced by database triggers (migration 0014 for the version, 0035 for the translations), not by
the use-cases alone: an application rule that lives only in a use-case is one repository call away
from being bypassed.

**Editing a published questionnaire is not offered at any level of the stack.** The way to change
one is *Nueva versión a partir de v1*: the definition is copied into a new `DRAFT`, which becomes
`v2` when it is published. The answers already given keep pointing at `v1`, and `v1` keeps its
words.

Only **one draft per questionnaire** is open at a time, so *what is being written* has one answer.

## 3. Who may do what

| Act | Permission | Roles |
|---|---|---|
| Read the questionnaires and a definition | `project.intake.read` | COORDINATOR, PROJECT_DATA_MANAGER, REVIEWER, VIEWER |
| Write a draft: questions, order, options, the second language | `field.instruments.author` | COORDINATOR, **PROJECT_DATA_MANAGER** |
| Publish it | `field.instruments.publish` | COORDINATOR |

A *Gestor de información* writes the instrument, because that is preparation — a project with no
questionnaire cannot be operated at all — and does not publish it, because deciding that households
will be asked something is a statement the firm makes. Nothing else about the role moved: no
`field.responses.read`, no `pii.read`, no `social.coding.review`, no `quality.review`, no
`portal.publish`.

A `FIELD_TECHNICIAN` holds neither key. They read the questionnaire they must fill in, which is
ordinary project data (SECURITY.md §10b), and write none of it.

## 4. What can be written

The eight question types the product already asks, answers offline, synchronises and counts:

`SHORT_TEXT` · `LONG_TEXT` · `INTEGER` · `DECIMAL` · `BOOLEAN` · `SINGLE_CHOICE` ·
`MULTI_CHOICE` · `DATE`

plus, per question: a **code** (lower snake_case, stable, what an answer points at), a position, a
prompt, optional help text, `required`, a **sensitivity** classification, and a **section**.

Per option of a choice question: a code, a label, a position.

### What cannot, and why

| Not built | Why |
|---|---|
| Conditional logic / skip rules | The domain has never had any. A semantics invented here would be fixed in a device's offline renderer, in a tabulation denominator and in an archive before a real form had asked for it |
| Expressions and calculated questions | A language, which four independent renderers would have to agree about exactly |
| Matrices and repeating groups | Answer identity stops being *one code per answer*, and everything downstream that counts changes with it |
| New question types | Each one is a control on the phone, a validation, a storage column and a tabulation rule |
| Per-question validation rules | The existing constraints (`required`, the type, the option set) are what the field slice validates; a rule language is the same problem as an expression language |

This is a **bounded authoring surface, not a survey designer**, and the boundary is the decision
rather than a stage of one.

## 5. Sections are headings

A `section` is a nullable label on a question, with its own wording in each language. It groups
questions on screen so a long form reads as a form.

It is **not** an entity: no id, no order of its own, no rules, and nothing about an answer depends
on it. Moving a question between headings changes no code, no option, no denominator and not even
the version's `definition_hash` — a unit test asserts that last one, because it is the claim that
would be easiest to quietly break.

One rule: **a heading may not be interrupted.** *Vivienda · Servicios · Vivienda* is a form whose
grouping says one thing and whose order says another. Refused while it is still a draft.

The grouping itself is computed from the questions — `sectionsOf` in `@eia/domain` for the preview,
`localizedSections` in `apps/field` for the phone — rather than stored as a structure, so a heading
can never disagree with the questions it claims to hold.

## 6. Two languages, one definition

`survey_question.prompt` and `survey_option.label` hold the canonical `es-EC` wording. Every other
language is a translation row keyed by question or option id (ADR-029). There is one set of codes,
one `definition_hash`, one denominator and one response.

**A second language is complete or it is absent.** A version carrying any English at all must carry
all of it — every prompt, every heading, every option label — and publication refuses otherwise. A
technician who switched the phone to English and met a Spanish prompt halfway down would be
answering a questionnaire nobody wrote, and the tabulation would count it beside the others as
though they had been asked the same thing.

Checked at **publication**, not at save: a form being written is incomplete, and refusing to store
it until it is finished would mean the author keeps the work in a browser tab.

## 7. What publication does

1. `assertAuthoredVersionPublishable` — the same `assertSurveyVersionPublishable` the field slice
   has always used, plus the locale coverage of §6. Run **before** the status moves, because after
   it the definition cannot be corrected.
2. `definition_hash` is computed and stored (FNV-1a over a canonical rendering — a *detector* of
   drift, not identity; the version's UUID is identity).
3. `published_at` and `published_by_user_id` are written, and both join the columns the version may
   no longer change.
4. `field.survey.published` is audited, with the version label, the question count, the hash and
   the languages — and not one word of the questionnaire's text.

## 8. What reaches the phone

The Field Pack (`docs/OFFLINE_SYNC_PROTOCOL.md`) carries the published version: every question, its
code, its type, its options' codes, its section, and every language — so a technician can switch
with no network.

`FIELD_SYNC_PROTOCOL_VERSION` is **2** as of ADR-037. `packQuestionSchema` is `.strict()`, so
adding `section` to it breaks an older device's parse; the version literal turns that into *your
application is older than this server* rather than a validation error deep inside a questionnaire.
Devices must be rebuilt.

## 9. The contract test

`packages/application/test/survey-authoring.integration.test.ts` is the proof, and it seeds no
questionnaire:

```
author (data manager) → publish (coordinator) → Field Pack → the device's own render
  → an answer captured offline → sync (twice: the second is a duplicate) → deterministic tabulation
```

with one set of codes in both languages throughout. A proof that used the seeder would be proving
the thing this wave replaced.

`e2e/survey-authoring.spec.ts` does the browser half, on a project it creates itself, with no
fixture and no SQL.

## 10. What this does not do

- It does not correct a **submitted response**. That is a different problem with a different shape.
- It does not import a questionnaire from ODK, Kobo or a spreadsheet
  (`docs/FIELD_CAPTURE_ADAPTER_CONTRACT.md`).
- It does not decide that a question may lawfully be asked. `sensitivity` is a classification the
  author records; it authorizes nothing, and marking a question `SENSITIVE` asserts nothing about
  whether collecting it is lawful (SECURITY.md §10a).

## 11. A printed sheet, loaded by an operator (27 November 2026)

A consultancy does not type its own form into a screen question by question when it already has the
sheet its technicians have been filling in on paper for a year. `pnpm survey:import-official` reads a
**specification of a delivered sheet** — the printed labels, their order, the alternatives the paper
prints, and the notes about what the paper leaves undefined — and turns it into a `SurveyVersion`.

It writes nothing of its own. `plan` builds the definition, prints it with the counts, the sections,
the graphic areas it left out and a fingerprint; `apply` writes it only with that fingerprint, and
only through `createSurveyTemplate`, `saveSurveyDefinition` and `publishSurveyVersion` — the three
use-cases a coordinator's browser calls, under that coordinator's own `RequestContext`, with
`field.instruments.author` and `field.instruments.publish` resolved as usual. A phone cannot write a
row a browser could not, and neither can this.

**Idempotent by comparison, not by a stored hash.** A second `apply` reads the published definition
back and compares it question by question — code, type, prompt, help text, required, sensitivity,
section, options — and answers *already published as v1*. A definition that differs is refused rather
than published as a quiet second version: a correction is the next version, and asking for one is
explicit (`--new-version`).

**What it refuses to do** is the part worth keeping. It does not invent a unit the sheet does not
print, a cardinality it does not declare, a UTM zone it does not name, a currency or a calculation —
each of those is an error that stops the import, not a default. It does not load the completed
example's handwritten answers as initial values. It does not make a field required because that would
be tidier: the sheets mark none, so empty, zero, "NO" and unanswered stay four different things. It
does not represent a drawing area or a signature area as a question — those are photographed evidence
of a visit (ADR-032), and a typed name is not a signature. And it truncates nothing: a composed
heading or help text over the engine's limit fails the import instead of being cut.

Where the sheet contradicts itself, the contradiction is shown rather than resolved. The tenure
question prints *"select one option"* above rows that each carry SI and NO; the imported question is a
single selection whose help text says exactly that, in the specification's own words.

The specification file is the consultancy's delivery and is **not** committed: the sheets it
describes are completed and signed.

### 11.1 Las tres, en una sola corrida (11 de diciembre de 2026)

Una consultora entrega **tres** formularios para una vía, y lo que el proyecto necesita no es «las
tres se escribieron» sino «las tres son lo que hay»: una campaña se asigna eligiendo un
cuestionario de una lista, y una versión de capacitación o un borrador olvidado en esa lista es un
formulario equivocado que un técnico puede elegir.

`--document all` recorre los tres **en el orden de la entrega**, que no es alfabético:

| # | Documento | Plantilla | Preguntas |
|---|---|---|---|
| 1 | `affected_areas_land_acquisition` | `levantamiento_areas_afectadas` | 79 |
| 2 | `commercial_value_affected_parcels` | `precio_comercial_predios` | 38 |
| 3 | `ecosystem_services` | `servicios_ecosistemicos` | 57 |

Una corrida se aprueba con **una** huella sobre las tres, no con tres banderas: quien tuviera que
pegar tres podría pegar dos y una vieja, y el comando no tendría forma de notarlo. Al terminar
—también tras un `plan`— vuelve a leer el selector del proyecto y nombra todo lo que hay en él que
no sea una de las tres: otra plantilla, una segunda versión publicada, un borrador abierto.
`apply` falla si esa lista no está vacía.

**Las cuentas no son las de la hoja, y la diferencia es el punto.** La especificación declara 79,
37 y 55 campos escalares impresos; el motor llega a 79, 38 y 57. La hoja de precio comercial
imprime la condición *CULTIVOS (SI APLICA)* y no imprime la pregunta que la decide, así que el
producto añade una (`c_crops_apply`, +1); la de servicios ecosistémicos imprime un solo espacio
*«Provincia – Cantón – Parroquia»*, que se convierte en los tres selectores dependientes del
catálogo del Estado (−1 + 3). La ficha de afectaciones no se adapta en nada.

**Y no se adaptan dos veces.** Cada adaptación está indexada por el identificador de un campo
**impreso**, y la construcción *falla* cuando ese campo no está en lugar de saltarse la adaptación.
Una definición ya adaptada no imprime `eco_location` ni `c_crop_type`, así que devolvérsela al
importador se rechaza en vez de volver a adaptarse: 38 no puede llegar a 39.

**Lo que cada instrumento debe dar está declarado.** `OFFICIAL_SURVEYS`, en
`packages/application/scripts/official-survey-definition.ts`, escribe las tres cifras junto con los
mínimos operativos y las preguntas personales de cada ficha, y el comando **se niega a importar**
una definición que no coincida —en `plan` también, y antes de escribir nada. Es la única cosa que se
interpone entre un cambio del motor y una cuenta que se mueve sin que nadie lo compare, porque la
especificación no está en el repositorio y ninguna prueba puede abrirla.
`packages/application/test/official-survey-import.test.ts` fija la tabla y demuestra la aritmética
sobre una hoja que se inventa a sí misma.

**La procedencia dice de dónde salió.** Un cuestionario escrito en *Preparar proyecto* es
`SYSTEM_GENERATED`; uno transcrito de un ejemplar entregado es `IMPORTED_DOCUMENT`, y su método
nombra el archivo y su sha256. Los dos son `LIVE_OPERATIONAL` —un instrumento es un documento de
trabajo vivo de la firma, llegara como llegara—; una **respuesta** de ensayo lleva su propio régimen
en su propia ficha de procedencia. Llamar «escrito aquí» a una transcripción sería el único trabajo
del cajón de procedencia hecho mal.

## 12. Lo que una pregunta pide, además de su tipo (9 de diciembre de 2026)

ADR-042 añade tres declaraciones opcionales a una pregunta, y la razón de cada una está en una
ficha oficial que un técnico no pudo enviar:

| Declaración | Qué resuelve | Ejemplo |
|---|---|---|
| `constraints` | límites, longitud, **unidad impresa** y el formato de una cadena | una cédula es `identifier`: dígitos con sus ceros iniciales, nunca un número |
| `appliesWhen` | la única condición que las hojas imprimen | «2.2 … (SOLO SI TIENE ESCRITURAS)» |
| `catalog` | la lista oficial de la que se toma la respuesta | provincia → cantón → parroquia, del catálogo del Estado |

Y una función, `reviewSubmission`, que devuelve **todos** los problemas de una ficha —no el primero—
con su pregunta y un código que el catálogo de mensajes convierte en una frase. Es la misma que
ejecutan el navegador, el teléfono y el servidor: `assertSubmissionComplete` se la pregunta a ella.

**Lo que esto no hace.** No hace obligatoria ninguna pregunta: las hojas entregadas no marcan
ninguna, así que el producto tampoco. No oculta una pregunta que deja de aplicar —la atenúa,
explica por qué y conserva lo escrito—. No inventa un límite: el *overlay* que traduce cada hoja
(`packages/application/scripts/official-survey-controls.ts`) obliga a declarar el fundamento de
cada control, y un fundamento `pending` no impone nada: existe para que la decisión que falta se
pueda listar en vez de colarse como regla.

**Publicar una versión con controles comprueba más cosas.** Una condición debe nombrar una pregunta
y unas opciones que existan en esa misma versión; no puede haber ciclos; un nivel de catálogo debe
colgar de otro que la hoja pregunte antes. Lo que una fila sola no puede saber se comprueba donde
se ve la definición entera, que es la publicación.

## 13. El mínimo operativo propuesto (10 de diciembre de 2026, corregido el 11)

Las tres fichas entregadas no marcan ningún campo como obligatorio. Eso es un hecho de la fuente y
se conserva. Lo que sigue son **reglas de operación** aplicadas mediante una versión publicada de
cada instrumento y declaradas en `packages/application/scripts/official-survey-controls.ts`.

**De quién son.** Una versión anterior de esta sección —y del propio *overlay*— las atribuía a una
instrucción de Visión Ambiental del 18 de septiembre de 2026. Esa atribución no tiene respaldo
documental: el repositorio no guarda tal instrucción y la fecha es la de la ola de preparación para
el go-live, no la de una decisión de la consultora. Son **decisiones operativas del equipo de
desarrollo para la prueba en staging de diciembre de 2026**, propuestas leyendo las fichas
entregadas, y están pendientes de confirmación por la consultora (TD-144). `OPERATIONAL_RULE_ORIGIN`
lo dice con esas palabras y un test lo comprueba: escribir el nombre de otro en una regla que no
tomó es la misma falla que escribir una obligación en una hoja que no la declara.

### 13.1 Qué queda obligatorio, por instrumento

| Instrumento | Obligatorio para enviar | Por qué |
|---|---|---|
| Afectaciones (`levantamiento_areas_afectadas`) | `a_date`, `a_parcel_parcel_number`, `a_parcel_province`, `a_parcel_canton`, `a_parcel_parish`, y **al menos una** respuesta del conjunto de evaluación | fecha + identificación del predio + ubicación válida; y algo observado |
| Precio comercial (`precio_comercial_predios`) | `c_date`, `c_parcel_parcel_number`, `c_parcel_province`, `c_parcel_canton`, `c_parcel_parish`, `c_price_per_m2`, `c_value_source`, y `c_value_source_other` **cuando** se marque «Otro» | el precio y su fuente son el propósito de la ficha |
| Servicios ecosistémicos (`servicios_ecosistemicos`) | `eco_date`, `eco_community`, `eco_location_province`, `eco_location_canton`, `eco_location_parish`, y **al menos una** respuesta del conjunto de evaluación | la comunidad es la unidad de trabajo de esta ficha |

Proyecto, instrumento, versión, responsable y unidad de trabajo **no** se piden: el producto los
conoce por la asignación contra la que se abre la captura, y pedirle a un técnico que reteclee lo
que el servidor ya tiene es como la ficha de noviembre acabó con «asdasd» escrito a mano.

### 13.2 Qué cuenta como «respuesta propia de la evaluación»

Declarado por apartado, en la numeración de la propia hoja, y expandido a identificadores por el
importador —que falla si un patrón no coincide con nada, así que un campo renombrado no puede vaciar
el conjunto en silencio.

- **Afectaciones**: 2.1 tenencia · 2.2 registral · 2.3 actividad económica · 2.5 linderos y
  coordenadas · 3 tipo de afectación · 4 afectaciones del terreno.
  Fuera a propósito: la cabecera, 1.1 y 1.2 (quién es el propietario y el entrevistado), 2.- (dónde
  está el predio: identificación, y ya obligatoria), 5 comentarios y 6 firmas. Un comentario libre
  no es un hallazgo sobre el predio.
- **Servicios ecosistémicos**: A provisión · B regulación · C culturales · D percepción. Fuera: la
  identificación y las firmas.
- **Precio comercial**: ningún conjunto, deliberadamente. Su evaluación *es* el precio y su fuente,
  y ambos ya son obligatorios.

Un «NO» cuenta. Un cero verdadero cuenta. Una pregunta que no aplica no cuenta ni como respuesta ni
como falta.

### 13.3 Lo que esto no dice

No dice que un levantamiento esté completo, ni aprobado, ni conforme. Dice que una captura tiene lo
mínimo para ser enviada y revisada. **El criterio de negocio para considerar aprobado o completo un
levantamiento no está escrito**, y no lo escribe este producto: lo fija Visión Ambiental y, cuando lo
fije, se registrará aquí.

Los campos personales, las firmas y las autorizaciones siguen su propio tratamiento: la ficha no
recoge firmas (son evidencia gráfica, no respuestas — §11), y los campos personales conservan su
`sensitivity`. Nada de esto es obligatorio y nada de esto cambió. Un técnico puede dejar información
pendiente y guardar el borrador: la revisión del borrador informa sólo de lo que está mal con lo
escrito, nunca de lo que falta.

## 14. La entrega se carga desde el producto (12 de diciembre de 2026)

§11 describe el comando de operador que lee la especificación de las fichas entregadas. Ese comando
**rechaza producción**, lo que dejaba un proyecto de producción a un paso de ser operable: con
cartografía cargada desde el producto (ADR-045) y sin cuestionario publicado, no hay campaña
asignable.

*Preparar proyecto › Formularios* carga ahora esa entrega (**ADR-048**). La decisión vive una sola
vez, en `packages/application/src/field/official-survey-import.ts`, y la llaman tanto la pantalla
como el comando: el comando pasó de 546 a 368 líneas, y lo borrado era la misma decisión escrita dos
veces.

| Paso | Qué hace | Permiso |
|---|---|---|
| *Previsualizar* | `planOfficialSurveyImport`: dice, por instrumento, qué ocurriría, y devuelve **una sola acción ofrecida** con la aprobación que la ata. No escribe nada | `field.instruments.author` |
| *Publicar las fichas* | `applyOfficialSurveyImport` con la aprobación de esa acción | además `field.instruments.publish` |
| *Publicar como versión siguiente* | la **misma** llamada: es la acción que la previsualización ofreció cuando algún instrumento ya tiene una publicada **distinta** | además `field.instruments.publish` |

La pantalla nunca muestra los dos botones a la vez. Cuál se ofrece lo decide el servidor a partir
de lo que leyó, y la huella de aprobación nombra esa acción: una corrida que la previsualización
describió como corrección no se puede enviar como publicación ordinaria. Cuando no se puede escribir
—hay un borrador abierto en medio, o no hay nada que escribir— no se ofrece ninguna.

Seis cosas que la pantalla hace y conviene no perder de vista:

- **El archivo no se guarda.** Llega como texto, se interpreta, se usa y se descarta. La
  especificación es un archivo del cliente y no se versiona (§11).
- **Se lee el selector después**, y se nombra cualquier cosa que una campaña pudiera elegir mal: una
  ficha que no es de las tres, una de las tres que falta, dos versiones publicadas, un borrador
  abierto, y —desde la revisión de §14.2— una versión publicada **cuyas preguntas no son las de la
  entrega**, o un instrumento cuyo contenido esta corrida no cotejó.
- **Un conflicto no autorizado rechaza la corrida completa** antes de escribir nada: nunca dos
  fichas nuevas y una anterior.
- **Un borrador abierto que esta carga no escribió bloquea ese instrumento.** No se reutiliza, no se
  reemplaza y no se publica.
- **La discrepancia con la tabla declarada se rechaza en el planificador**, no en el comando, así
  que la pantalla no puede escribir en silencio un cuestionario que el comando habría rechazado.
- **Las preguntas con datos personales** siguen sujetas a los controles pendientes antes de recoger
  información identificable de población real (SECURITY.md §10a, TD-137); la pantalla lo dice y no
  lo decide.

### 14.1 El defecto que esto descubrió

La comparación «¿es ésta la ficha que ya está publicada aquí?» era campo por campo y **no podía
responder que sí** para una pregunta con cualquier control: la base devuelve `constraints` con todas
sus claves ausentes rellenadas con `null`, y el constructor produce sólo las que fijó. Releer la
misma entrega informaba *necesita versión nueva* en los tres instrumentos, y lo único que separaba a
un operador de una segunda versión publicada de cada ficha era el rechazo que pide `newVersion`.
«Una reimportación idéntica no duplica nada» era cierto sólo porque rechazaba todo.

Ahora se interpretan los dos lados con el mismo esquema que aplica la base y se comparan como JSON
canónico. Comprobado contra staging, donde las tres estaban ya publicadas desde esta misma
especificación: `needs_new_version` antes, `already_published as v1` después.

### 14.2 La revisión del 12 de diciembre, y las dos huellas

Una auditoría de la rama encontró cuatro defectos, todos con la misma forma: el camino hacía lo
correcto contra un proyecto vacío y otra cosa contra uno que ya tenía trabajo dentro. ADR-048 los
describe uno a uno; lo que hay que recordar al leer la pantalla es que **hay dos huellas**.

| | Qué nombra |
|---|---|
| *Huella de la entrega* (`runFingerprint`) | las tres definiciones que construye el archivo. Es la misma en cualquier proyecto |
| *Huella de la aprobación* (`approval.fingerprint`) | el tenant, el proyecto, los documentos y su orden, la acción, la especificación entregada, el archivo y el SHA-256 **completo** de cada hoja, y el estado del proyecto que se leyó |

La segunda es la que `apply` exige, y la vuelve a derivar **dentro de su propia transacción**,
después de tomar el candado del proyecto. Cambiar el proyecto, la acción, el último carácter del
`source_sha256` o lo que ya hay publicado invalida una aprobación; antes, ninguna de esas cuatro
cosas la movía.

La escritura de las tres fichas es además **una transacción o ninguna**: cada caso de uso de
`authoring.ts` existe ahora como `xInTx(tx, …)` —el trabajo dentro de una transacción ajena, con sus
permisos, su validación y su fila de auditoría— y `x(db, …)`, que abre una y lo llama.

## 15. Aclaraciones de captura y descarga para revisión

La revisión del 14 de diciembre de 2026 incorpora las cuatro aclaraciones de Alexis en una
**nueva definición**: cuatro preguntas de uso con selección única, los lados ABS I/ABS F de
Afectaciones y Precio comercial, el detalle de cambios deshabilitado al responder No y la
alternativa exclusiva Ninguna en impactos. Son diez campos; el total sigue siendo 79/38/57.

El importador usa la tabla `CONFIRMED_FIELD_CLARIFICATIONS`. Para una versión ya publicada,
**Nueva versión → Ajustes de captura → Aplicar ajustes a este borrador → Guardar → Publicar**
usa la misma tabla a través de `planOfficialSurveyClarifications`. La previsualización es pura;
guardar y publicar conservan las guardas existentes. Un campo ausente, duplicado, incompatible
o traducido sin revisar rechaza toda la propuesta. Publicar queda deshabilitado mientras haya
ediciones locales sin guardar.

Las respuestas, los borradores de campo y las campañas anteriores conservan su versión.
Publicar otra ficha no sustituye la versión fijada a una campaña; hay que configurar el trabajo
nuevo por el flujo existente. No se borra el texto de ¿Cuáles? al responder No: queda visible e
inactivo, no se exige ni cuenta como respuesta aplicable, y puede recuperarse al volver a Sí.

**Descargar preguntas en Excel** está en Preparar proyecto → Formularios. El endpoint autenticado
`GET /t/[tenant]/p/[project]/intake/surveys.xlsx` exige `field.surveys` y `project.intake.read`.
Genera un índice y una hoja por versión publicada, con preguntas, opciones, condiciones,
validaciones y una columna vacía de observaciones. Incluye las campañas que usan cada versión,
sin elegir una versión de forma implícita. No lee ni exporta respuestas de entrevistas.

El archivo es una ayuda para revisión; editarlo no altera la aplicación. La descarga es privada,
sin caché; las celdas son texto y no ejecutan expresiones que comiencen con signos de fórmula.
El rol de coordinación de campo y cartografía puede descargarlo sin recibir permisos para
leer respuestas ni publicar fichas. Véase `REVISION-ALEXIS-2026-12-14.md` para la entrega y sus
pasos de publicación.

## 16. La cuarta ficha, y el conjunto definitivo (17 de diciembre de 2026)

Visión Ambiental aclaró que el operativo de Bramadora – La Alegría se levanta con **tres**
instrumentos, y que el tercero no era el que estaba cargado: donde el proyecto tenía *Análisis de
precio comercial de predios afectados* debía ir una **encuesta socioeconómica** de siete páginas
que nunca se había digitalizado.

### 16.1 El conjunto, en el orden de la entrega

| # | Documento | Plantilla | Preguntas | Mínimo | Personales |
|---|---|---|---|---|---|
| 1 | `affected_areas_land_acquisition` | `levantamiento_areas_afectadas` | 79 | 5 | 8 |
| 2 | `socioeconomic_household_survey` | `encuesta_socioeconomica` | **128** | **2** | **40** |
| 3 | `ecosystem_services` | `servicios_ecosistemicos` | 57 | 5 | 1 |
| 4 | `commercial_value_affected_parcels` | `precio_comercial_predios` | 38 | 8 | 4 |

`OFFICIAL_SURVEYS` sigue teniendo **cuatro** entradas y no tres, y eso es deliberado: precio
comercial se capturó, sus respuestas existen y su versión publicada no se edita (ADR-037). Lo que
lo retira del operativo no es borrarlo de una tabla —que dejaría sin leer lo ya capturado— sino
**cerrar su campaña** y moverlo al último lugar de la entrega, que es lo que decide qué ofrece el
creador de campañas. Su historial queda íntegro y legible.

Las **128** preguntas son las 128 casillas escalares impresas. La hoja no se adapta en nada: no hay
pregunta añadida ni espacio dividido, así que no hay nada en ella que pueda adaptarse dos veces.
Las tres zonas gráficas —una fotografía del frente y dos firmas— se cuentan aparte, como en las
demás fichas.

El **mínimo operativo es dos**: la fecha y el cantón. Todo lo demás en esas siete páginas es lo que
dijo un hogar, y un cuestionario que se niega a enviarse hasta que alguien haya contestado por él
es un cuestionario que invita a inventar la respuesta. Lo que sí exige el envío es *algo observado*:
45 patrones de `EVALUATION_QUESTIONS` cubren de la sección 2 a la 15, y la identificación, el perfil
demográfico y las firmas quedan fuera a propósito.

### 16.2 Las 40 preguntas personales, y por qué no bastaba el criterio anterior

El constructor clasificaba como personal cuatro categorías: nombre, identificador, teléfono y
dirección. Esta hoja pregunta por **salud, discapacidad, desnutrición, gestación, etnia, religión,
idioma originario, condición de refugiado y opinión política**, y con el criterio anterior cada una
habría quedado `NON_PERSONAL` —es decir, su valor se habría guardado en `app.survey_answer` junto al
resto, fuera del esquema `pii`.

`SENSITIVITY_OF_PERSONAL_DATA` sustituye ese conjunto por un mapa explícito de categoría a
sensibilidad, y `sensitivityOf` **lanza** ante una categoría que nadie declaró, en vez de devolver
`NON_PERSONAL` por omisión. Una categoría nueva en una entrega futura detiene la importación y pide
una decisión; no se cuela como dato no personal.

Las 40 se reparten en 11 `PERSONAL` (nombres, cédula, teléfono, coordenadas, ingresos del hogar y
tercera edad) y 29 `SENSITIVE`. Ninguna es de opción múltiple, y eso importa: una respuesta personal
de opción múltiple no tiene destino protegido (TD-137), de modo que el caso que el producto rechaza
no aparece en esta ficha.

Comprobado en staging con datos ficticios: de 52 respuestas de una ficha enviada, **las 29
personales guardan su valor en `pii.survey_answer_value` y dejan `app.survey_answer` con todas sus
columnas de valor en nulo**, conservando ahí sólo la constancia de que la pregunta fue respondida.
Lo mismo por el camino del teléfono: una encuesta suelta capturada sin conexión y sincronizada
después deja el nombre y la cédula del informante en `pii` y nada en `app`.

### 16.3 Lo que esta hoja no cierra, y lo dice

Cuatro preguntas quedan con base `pending` y su razón escrita en la propia pregunta:

- **Parroquia y barrio** quedan como texto. La hoja imprime *Barrio*, luego *Parroquia*, luego
  *Cantón* —la parroquia **antes** que el cantón, y ninguna provincia—, y el catálogo oficial lee
  una parroquia bajo su cantón. Cerrarla exigiría invertir el orden impreso de un instrumento
  ajeno, que no es una decisión de este producto. El cantón sí es catálogo: la lista nacional, sin
  padre.
- **Coordenadas** quedan en un solo campo de texto, porque la hoja imprime un solo espacio para el
  par y no dice en qué sistema.
- **Dimensión del predio** queda sin unidad declarada, hasta que Visión Ambiental diga si son
  metros cuadrados o hectáreas. Ponerla sería inventarla.

Y dos cosas de la hoja se conservan tal como se imprimieron, por ser hallazgos y no defectos: seis
gastos que se ordenan *«del 1 al 5»*, y una casilla de género que dice *(M – F - Otro)*.

### 16.4 El tope de preguntas por versión

`MAX_QUESTIONS_PER_VERSION` pasa de **120 a 200**. 120 era un número redondo, no una restricción del
motor ni del contrato de sincronización; la hoja entregada pregunta 128, y recortarla o partirla en
dos cuestionarios —con dos denominadores y dos respuestas por hogar— no es una decisión que le
corresponda tomar a este producto.

## 17. Retirar un instrumento del operativo (17 de diciembre de 2026)

La entrega de Visión Ambiental trae cuatro fichas; el operativo usa tres. Esta sección dice qué
significa eso en el producto, y la decisión completa está en
`docs/DECISIONS/ADR-058-un-instrumento-se-retira-del-operativo.md`.

### 17.1 Qué cambia y qué no

Un instrumento **retirado** conserva todo: su plantilla, todas sus versiones, sus preguntas, sus
traducciones, sus respuestas, sus asignaciones, sus visitas, su linaje de correcciones, los
hallazgos del control de consistencia que lo mencionan y lo que citen los informes ya generados.
Cambia una sola cosa: **no se crea trabajo nuevo contra él**.

| Ruta | Antes de retirar | Después |
|---|---|---|
| Preparar proyecto › Formularios | aparece | **aparece, marcada «Retirada del operativo»** |
| Asignar un predio | genera su ficha | no la genera; las demás sí |
| Abrir campaña | ofrece sus versiones publicadas | no ofrece ninguna de ellas |
| Mi trabajo (web) | lista sus asignaciones vigentes | su campaña está cerrada, así que no hay vigentes |
| Paquete del teléfono | la trae | no la trae |
| Encuestas sueltas (web y Android) | la ofrece | no la ofrece |
| Petición directa al servidor | abre la captura | la rechaza |
| Excel de preguntas del operativo | la incluye | no la incluye |

### 17.2 Cómo se hace

En *Trabajo de campo*, sobre la campaña vigente del instrumento: **Retirar del operativo**. Pide una
razón de al menos 12 caracteres, que queda en el registro de auditoría, y cierra en el mismo acto
las campañas que el instrumento tuviera abiertas. Lo decide quien tiene
`field.instruments.publish` — un `COORDINATOR`; un *Gestor de información* no.

Las asignaciones pendientes de las campañas cerradas quedan **retiradas** del trabajo de cada
teléfono, con el comportamiento que ADR-028 ya define: lo capturado en el dispositivo se conserva y
se marca, nunca se borra ni se anuncia como enviado.

*Volver a ofrecerla* existe y no reabre ninguna campaña: el instrumento vuelve a estar disponible y
su campaña la abre otra vez el flujo ordinario.

### 17.3 Qué no es

No es un borrado, ni un archivo aparte, ni un estado por versión —un cuestionario se retira como
cuestionario, y retirar la v2 dejando ofrecida la v1 sería el mismo defecto una versión más abajo—,
ni una lista de claves del piloto dentro del motor. El producto no sabe qué fichas entregó una
consultoría (regla 3 de CLAUDE.md): alguien lo decide y la fila lo registra.

## 17. La tercera edición de áreas afectadas (17 de diciembre de 2026)

La coordinación pidió tres cosas sobre la ficha de áreas afectadas, y las tres cambian la
**definición**, así que son una versión nueva y no una corrección de la publicada (ADR-037, ADR-006).

### 17.1 Qué cambia

| Cambio | Qué se hizo |
|---|---|
| El título | `FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS`, sin *«/ ADQUISICIÓN DE TIERRAS»*. El documento entregado lo sigue imprimiendo —no se altera lo entregado— y el producto deja de repetirlo |
| TIPO DE AFECTACIÓN | Tres opciones, selección única: *1. TOTAL*, *2 PARCIAL* y **Ninguna**. Observaciones se conserva |
| V5 y V6 | Se retiran las seis preguntas de las filas 5 y 6 del ÁREA AFECTADA — `a_vertex_5_label`, `a_vertex_5_y`, `a_vertex_5_x`, `a_vertex_6_label`, `a_vertex_6_y`, `a_vertex_6_x`. V1 a V4 y las demás secciones de coordenadas se conservan, y la geometría cartográfica no se toca |
| 3.4 CROQUIS | Un apartado nuevo después de `3.3 ACTIVIDAD ECONÓMICA DEL PREDIO`. No es una pregunta: es un adjunto (ADR-060) |

**Ninguna es una respuesta, no un campo sin llenar.** No se marca por defecto y no borra nada: un
predio que resulta no estar afectado se declara, y la ayuda de la pregunta lo dice con esas
palabras. Precio comercial no vuelve al operativo; sigue en el cuarto lugar de la entrega con su
campaña cerrada (§16.1).

### 17.2 Las cuentas, calculadas y no arrastradas

La ficha pasa de **79 a 73** preguntas, y el conjunto operativo de **264 a 258**:

| # | Plantilla | Antes | Ahora |
|---|---|---|---|
| 1 | `levantamiento_areas_afectadas` | 79 | **73** |
| 2 | `encuesta_socioeconomica` | 128 | 128 |
| 3 | `servicios_ecosistemicos` | 57 | 57 |
| | **Operativo** | **264** | **258** |

**El croquis no suma una pregunta.** Es un adjunto de la instancia, como las dos firmas y la
fotografía del frente, que ya se contaban aparte en las tres fichas. Un apartado que no contiene
ninguna casilla escalar no cambia el denominador de nada, y contarlo como pregunta haría que
«258 de 259» significara «falta el croquis» en una ficha donde el croquis no es obligatorio.

Quien busque 73 en `tres-plantillas.json` no lo encontrará: la especificación declara 79 porque es
lo que imprime la hoja. La retirada la hace el producto, en `planFieldRetirement`, que **comprueba
el enunciado de las seis antes de tocar nada** y se niega entera si alguno no coincide. Media
retirada deja un apartado con una coordenada de tres y nadie sabría si falta por error o por
decisión.

### 17.3 Cómo se publica

*Preparar proyecto → Formularios → Nueva versión → **Tercera edición: retirar V5 y V6** → Aplicar →
Guardar → Publicar*, con `field.instruments.author` para escribir y `field.instruments.publish` para
decidir que se pregunta. El bloque está separado del de *Ajustes de captura* a propósito: aquél
**añade** y éste **quita**, que es la operación que hay que mirar dos veces.

El nombre del instrumento lo pone al día `renameSurveyTemplateInTx`, que el importe llama **antes**
de la rama *ya publicada*: una ficha cuya definición no cambió también tiene que dejar de repetir el
título viejo. Renombrar no toca ninguna versión: el nombre no está en la definición, ni en su hash,
ni en el paquete de campo, igual que `delivery_ordinal` no lo está (ADR-049).

Las respuestas ya entregadas conservan su versión y sus preguntas. Una campaña en marcha sigue
fijada a la versión con que se activó; ofrecer la nueva es configurar el trabajo por el flujo
existente.

## 18. Renombrar es una acción aprobada, y el título vive en dos sitios

La tercera edición destapó dos cosas que el importe oficial no sabía hacer.

**El título operativo vive en dos sitios.** La plantilla (`survey_template.name`) y el nombre de la
campaña que la reparte (`survey_campaign.name`). La web lee el segundo en cuatro pantallas — el
Centro de control, *Trabajo de campo*, la cabecera del formulario y el tablero de asignaciones — así
que renombrar sólo la plantilla dejaba el título retirado a la vista en todas ellas, diciendo de la
misma ficha dos cosas distintas según dónde se mirara. `renameOpenCampaignsOfTemplateInTx` pone al
día las campañas **sin cerrar** de esa plantilla, y nada más: no toca `survey_version_id`, ni el
estado, ni una asignación, ni una respuesta. Una campaña cerrada es historia y conserva el nombre
con el que cerró. **Adoptar una versión corregida es otra cosa** — una campaña nueva y un relevo
(`supersedeOtherCampaigns`) — y es una decisión de coordinación, no un renombrado.

**Renombrar es una acción que se aprueba.** Cuando la entrega ya está publicada e idéntica, el plan
contestaba `approval: null` — nada que hacer — y el título retirado se quedaba donde estaba. Ahora
el plan ofrece `rename_instruments`: escribe algo, luego se previsualiza y se aprueba por huella
como cualquier otra acción, y no publica ninguna versión. El nombre no está en la definición ni en
su hash, igual que `delivery_ordinal` no lo está (ADR-049), así que puede ponerse al día sobre una
versión ya congelada sin tocar una sola respuesta.

Dos correcciones más, de la propia herramienta:

- **`--new-version` se leía con el analizador de banderas con valor**, que devuelve *el argumento
  siguiente*. Escrita al final de la línea devolvía `undefined`, y el importe se negaba con *«ya hay
  una versión publicada que difiere, y una corrección es la versión siguiente»*: un mensaje correcto
  sobre un estado que la propia línea de órdenes había inventado.
- **La comprobación del selector fallaba sobre toda su lista.** En una ejecución de un solo
  documento eso incluye *no comprobé las otras dos* y *falta una cuarta*, hechos sobre instrumentos
  que la ejecución no leyó; y en una corrección incluye *dos versiones publicadas* y *la anterior
  difiere*, que es lo que significa publicar la siguiente. `blockingSelectorFindings` separa lo que
  bloquea de lo que se informa. Nada se relaja sobre el documento que sí se leyó.

El importe oficial **no corre contra producción** — se niega por `APP_ENV`, dos veces — así que en
producción la tercera edición se publica por *Preparar proyecto → Formularios*.

