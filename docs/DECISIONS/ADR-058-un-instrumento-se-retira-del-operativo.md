# ADR-058 — Un instrumento se retira del operativo, no del expediente

- Estado: **Aceptada** (17 de diciembre de 2026)
- Fecha: 17 de diciembre de 2026
- Relacionados: ADR-037 (una versión publicada no se edita), ADR-026 (cerrar una campaña conserva
  lo que hizo), ADR-038 (una corrección es una captura nueva), ADR-048 y ADR-049 (el orden de
  entrega es un número declarado), ADR-028 (el teléfono y el paquete de trabajo), `docs/TENANCY.md`
  §3.6, `docs/SURVEY_AUTHORING.md` §17.
- **No** añade ninguna clave al catálogo de capacidades (sigue en 14), **no** añade ningún permiso
  y **no** cambia el conjunto de permisos de ningún rol.
- Lo que entrega: tres columnas en `app.survey_template` (migración 0085), dos disparadores, una
  regla pura, un predicado compartido, dos casos de uso y el recorrido completo de ocho rutas.

## Contexto

Visión Ambiental entregó cuatro fichas y después dijo que el operativo usa tres. La cuarta —
*Análisis de precio comercial de predios afectados* — no es un error ni un borrador: se imprimió, se
entregó, y en este estudio **ya se había capturado**. Tiene respuestas enviadas, una versión
publicada que no se edita (ADR-037) y un lugar en el linaje de correcciones.

La única palanca disponible era cerrar su campaña, y la auditoría del 17 de diciembre de 2026
encontró que cerrar una campaña **no retira un instrumento del operativo**:

- `readLooseSurveys` ofrecía todas las versiones `PUBLISHED` del proyecto, hubiera campaña o no, así
  que un técnico seguía pudiendo abrir una entrevista suelta contra ella desde el teléfono;
- `readInstruments` consideraba todas las plantillas del proyecto, así que asignar el siguiente
  predio **habría vuelto a abrir** la campaña cerrada;
- mover la ficha al cuarto lugar de la entrega cambió el orden y nada más.

Siete rutas distintas respondían por su cuenta a *¿qué instrumentos opera este estudio?*, y nada en
el código decía que debían coincidir. Esa es la forma del defecto: no una consulta mal escrita, sino
una pregunta sin dueño.

## Decisión

Un instrumento tiene un **estado operativo**: está en el operativo o ha sido **retirado** de él.
Retirarlo no borra nada.

```
app.survey_template
  retired_at          timestamptz
  retired_by_user_id  uuid
  retired_reason      text
```

Las tres se escriben juntas o ninguna (`num_nonnulls(...) IN (0, 3)`), y la razón tiene un mínimo de
12 caracteres: el mismo piso que `specialist_review` (ADR-020), por el mismo motivo. Alguien que
abra este estudio dentro de un año encontrará una ficha entregada que se detiene a mitad de campaña,
y la única respuesta honesta a *por qué* es la que escribió quien lo decidió. «ok» no es esa
respuesta.

### Un predicado, no siete condiciones

`operationalInstrument(alias)` vive junto a `instrumentDeliveryOrder` porque las dos responden las
mitades de la misma pregunta: *qué instrumentos opera este estudio, y en qué orden*. Gobierna las
ocho rutas que crean trabajo:

1. Preparar proyecto · Formularios — **lo sigue listando, marcado** (ver abajo).
2. Asignación conjunta desde un predio.
3. Apertura y selección de campañas nuevas, **en todas sus versiones publicadas**, no sólo la última.
4. *Mi trabajo* en web.
5. Paquete de trabajo asignado en Android.
6. Selector de encuestas sueltas, en web y Android.
7. Apertura de capturas nuevas por las rutas del servidor.
8. Excel de preguntas del operativo actual.

Las rutas 4 y 5 no llevan el predicado en su consulta y están cubiertas igual, por una razón que
importa: **un instrumento retirado no puede tener campaña abierta**, y eso lo sostiene la base de
datos con dos disparadores en direcciones opuestas — uno refuta una campaña abierta o activada sobre
un instrumento retirado, el otro refuta una retirada que dejaría una campaña abierta. *Mi trabajo* y
el paquete responden *¿qué puedo capturar?* desde la campaña, así que la invariante los gobierna sin
que ninguno la repita. Añadir el predicado allí además habría hecho **desaparecer en silencio** una
asignación que un técnico ya tiene, en vez de marcarla como retirada: ADR-028 ya resuelve eso mejor
—el dispositivo conserva lo capturado y lo marca—, y perder trabajo de campo para simplificar una
consulta es exactamente el intercambio que este producto no hace.

### Qué se niega, y qué se sigue leyendo

Se niega **crear trabajo nuevo**. Se sigue leyendo todo: versiones, preguntas, traducciones,
respuestas, asignaciones, visitas, correcciones, hallazgos del control de consistencia y lo que
citen los informes ya generados. Un instrumento retirado se lee exactamente igual que antes.

El rechazo del servidor existe aparte de los selectores, y esa es la diferencia entre un menú y un
control: un teléfono que guarda el paquete de ayer todavía tiene el identificador de la versión, y
«ya no está en la lista» no impide nada. `createLooseCapture` lo rechaza leyendo el estado del
instrumento, no el de la versión.

### Por qué en la plantilla y no en la versión

Una versión es inmutable y un cuestionario se retira *como cuestionario*. Retirar la v2 y dejar
ofrecida la v1 sería el mismo defecto que la auditoría encontró, una versión más abajo. La prueba de
integración lo afirma sobre dos versiones publicadas del mismo instrumento.

### Por qué `field.instruments.publish`

Es el permiso que dice *a los hogares se les puede preguntar esto* (ADR-037). Decir que ya no se les
pregunta es la misma decisión. Un `COORDINATOR` lo tiene y un `PROJECT_DATA_MANAGER` no, que es la
división que ADR-030 ya hizo. Deliberadamente **no** es `field.campaigns.manage`: gestionar campañas
es llevar el operativo; esto cambia **en qué consiste** el operativo.

### Por qué se puede deshacer

Retirar la ficha equivocada al final de un día no puede tener como único remedio volver a importar
un cuestionario entregado. Restaurar vuelve a ofrecerla y **no reabre ninguna campaña**: cerrar una
es definitivo, así que el instrumento vuelve disponible y su campaña la abre otra vez el flujo
ordinario, por alguien que quiso hacerlo.

### Por qué *Preparar proyecto* es la excepción

Es la única superficie donde una ficha retirada **debe** seguir apareciendo, marcada *Retirada del
operativo*. En todas las que crean trabajo desaparece; aquí alguien que prepara el proyecto necesita
ver que una ficha entregada ya no se pregunta, porque la alternativa es un cuestionario que se
esfuma del proyecto al que pertenece sin que nada en ninguna pantalla diga qué pasó con él. Es
también desde donde se deshace.

## Consecuencias

- Migración 0085: tres columnas, una FK, dos CHECK, dos funciones, dos disparadores, un índice
  parcial. Sin tabla nueva, sin RLS nueva (las columnas heredan la de `survey_template`), sin
  cambios de rol. `Schema-impact` en el PR.
- Dos acciones nuevas en la web, detrás del permiso que el caso de uso ya exige, en la página que
  muestra el operativo. Dos entradas nuevas en el vocabulario de auditoría:
  `field.instrument.retired` guarda la razón —es sobre el estudio, no sobre una persona— y
  `field.instrument.restored`.
- El catálogo de capacidades sigue teniendo exactamente 14 claves.
- Lo que **no** se construyó: un archivo histórico aparte, un estado por versión, una lista de
  claves del piloto dentro del motor genérico, y un filtro por el texto del título en el navegador.
  Los dos últimos están explícitamente prohibidos por la orden que originó este cambio, y los dos
  primeros habrían sido entidades que el documento entregado no contiene.

## Enmienda · 17 de diciembre de 2026 · la octava ruta

La primera comprobación sobre el servidor desplegado encontró que *Preparar proyecto ·
Formularios* lee **dos** modelos distintos: el informe de preparación (`loadProjectIntake`), que
ya marcaba el retiro, y la tabla de autoría (`loadSurveyAuthoring`), que no. La tabla mostraba el
instrumento retirado como un cuestionario publicado cualquiera y ofrecía *Nueva versión a partir
de v2*.

Listarlo es correcto y deliberado — es la única pantalla donde sus versiones se pueden volver a
leer. Mostrarlo **sin marca** no lo es, y ofrecer copiarlo en un borrador es la primera mitad de
reabrirlo.

- `AuthoringTemplateSummary` lleva `retiredAt`.
- La tabla pone *Retirada del operativo* y no ofrece la versión siguiente.
- `createSurveyDraftInTx` y `loadDraft` lo rechazan en el servidor, porque esconder un control no
  es autorizar: un borrador de un instrumento retirado no existe, y uno que ya existía no se
  escribe ni se publica. Volver al operativo es **restaurar**, que es un acto con su propio
  permiso y su propia entrada de auditoría.

## Enmienda · 17 de diciembre de 2026 · una versión por instrumento en el selector suelto

Comprobando la ruta 6 en un teléfono real — APK *Pruebas*, versionCode 24 — *Ficha de
levantamiento… · v1* aparecía justo encima de *· v2*. El selector ofrecía **todas** las versiones
publicadas de cada instrumento, no la vigente.

Una ficha corregida conserva su predecesora publicada para siempre (ADR-006, ADR-037), de modo que
esa lista crece cada vez que alguien arregla una errata, y ninguna de las dos etiquetas dice cuál
rige. Un técnico que elige entre ellas está eligiendo un denominador a ciegas, y la tabulación
después tiene que vivir con esa elección.

Una entrevista suelta es una captura nueva: no hay historia que respetar, así que la última
versión publicada es la única respuesta honesta. Las anteriores conservan intactas las respuestas
que ya se dieron contra ellas, que es lo que ADR-006 protege y lo que esto no toca.

