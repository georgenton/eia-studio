# ADR-042 — Una pregunta dice qué pide: controles, condiciones y catálogos

- **Estado**: Accepted
- **Fecha**: 9 de diciembre de 2026
- **Contexto de entrega**: corrección posterior a la prueba de campo de Visión Ambiental
  (27 de noviembre de 2026)
- **Amplía**: ADR-037 (autoría de cuestionarios), ADR-006 (una versión publicada no se edita)
- **Relacionados**: ADR-029 (el catálogo guarda las palabras), ADR-015 (el dominio es puro)

## El problema que lo motiva

El 27 de noviembre una técnica de Visión Ambiental llenó la ficha oficial de afectaciones de punta
a punta —79 preguntas— y la captura se quedó en el dispositivo. El registro del servidor lo muestra
sin ambigüedad: una instancia `IN_PROGRESS` con las 79 respuestas escritas, ninguna vacía, ninguna
incoherente con su tipo, y ningún `survey.submit` en los recibos de sincronización.

Las causas que la prueba dejó a la vista son todas de la misma familia: **el producto sabía el tipo
de una pregunta y no sabía qué pedía esa pregunta**.

- Sabía que `a_owner_id` era `SHORT_TEXT`; no sabía que es una cédula, cuyos ceros iniciales son
  parte del dato (la propia hoja lo dice: *«Conservar como texto, no como número; no perder ceros
  iniciales»*).
- Sabía que `a_date` era `DATE`; ofrecía una línea donde escribir `AAAA-MM-DD`.
- Sabía que `a_parcel_province` era `SHORT_TEXT`; aceptó *«asdasd»* donde el Estado publica una
  lista cerrada de 24 provincias.
- Sabía que la sección 2.2 existía; no sabía que la hoja la condiciona a *«SOLO SI TIENE
  ESCRITURAS»*.

## La decisión

Una pregunta puede declarar tres cosas más, todas opcionales y todas parte de la definición
congelada de su versión:

| Columna | Qué dice | Ejemplo de la hoja |
|---|---|---|
| `constraints` | límites numéricos, longitud, unidad impresa, y el **formato** de una cadena (`identifier`, `phone`, `chainage`) | «ÁREA TOTAL (m²)», «Conservar como texto» |
| `applies_when` | esta pregunta aplica cuando **otra** tiene una de **estas** opciones | «2.2 … (SOLO SI TIENE ESCRITURAS)» |
| `catalog` | la lista oficial de la que se toma la respuesta, y la pregunta que la acota | PROVINCIA → CANTÓN → PARROQUIA |

Y una función, `reviewSubmission`, devuelve **todos** los problemas de una ficha con su pregunta y
un código que el catálogo de mensajes convierte en una frase. `assertSubmissionComplete` —la puerta
del servidor— pasa a preguntárselo a ella, de modo que la lista que ve el técnico y la regla que
aplica el servidor son una sola implementación.

## Por qué así y no de otra manera

**Una sola forma de condición.** No hay expresiones, ni conjunciones, ni aritmética. ADR-037 dejó
fuera el lenguaje de condiciones precisamente porque cuatro renderizadores independientes tendrían
que estar de acuerdo sobre él, y las hojas entregadas imprimen exactamente una forma: *esta sección
sólo si aquella opción*. Se implementa esa y nada más.

**Una pregunta que no aplica no se oculta ni se borra.** Se atenúa, dice por qué, deja de ser
obligatoria y **conserva lo que ya se escribió**. Ocultarla haría desaparecer de la pantalla lo que
alguien escribió al corregir una marca; borrarla lo haría irreversible.

**La respuesta de un catálogo es el código, no el nombre.** Un nombre se escribe de más de una
manera y se renombra por decreto; `01` no es `1`. El catálogo es el del Estado —CONALI,
*Organización Territorial del Estado*— generado desde su propio libro por
`tooling/scripts/build-territory-catalogue.mjs`, que escribe dentro del artefacto la URL del
recurso, la fecha de descarga y el SHA-256 del archivo leído.

**Nada de esto hace obligatoria ninguna pregunta.** Las tres hojas no marcan ningún campo como
obligatorio, así que el producto no marca ninguno. El conjunto mínimo es una decisión de la
consultora; hasta que se tome, un envío se rechaza sólo por lo que está mal en lo que se escribió.

**Un límite que la hoja no imprime se declara como decisión, no se infiltra como regla.** El
*overlay* (`packages/application/scripts/official-survey-controls.ts`) obliga a que cada control
lleve su fundamento: `printed` cita la hoja, `product` explica el razonamiento, y `pending` no
impone nada y existe para que la matriz pueda listarlo como decisión que falta.

## Compatibilidad

Toda versión publicada antes de hoy tiene las tres columnas en `NULL` y se revisa exactamente como
se revisaba: su tipo y su obligatoriedad. No hay backfill, ninguna respuesta ya dada cambia de
significado, y una versión que necesite las reglas nuevas es una **versión nueva** (ADR-006).

Los teléfonos ya instalados analizan el pack con un esquema `.strict()`: una clave que no conocen
es un rechazo, no un campo que se ignora. Por eso los campos nuevos del pack son opcionales **y**
sólo se envían a un cliente que declara entenderlos (`supports.controls` en la petición del pack).
Un APK anterior pide lo de siempre y recibe lo de siempre.

## Consecuencias

- La definición de una versión es más expresiva, y por tanto hay más que revisar al publicar:
  `assertAuthoredVersionPublishable` comprueba que una condición nombre una pregunta y unas
  opciones que existen, que no haya ciclos, y que un nivel de catálogo cuelgue de otro anterior.
- El Field Pack puede llevar un catálogo de 130 KB. Viaja sólo cuando alguna pregunta de esa
  campaña lo usa, y viaja entero: una dirección, un lugar de nacimiento o una escritura pueden
  nombrar cualquier punto del país, y un técnico sin señal no puede pedir el resto.
- `surveyVersionHash` **no** cambia cuando sólo cambian los controles: describe lo que una
  respuesta significa —código, tipo, obligatoriedad, opciones—, y eso es lo que no se ha tocado.

---

## Enmienda del 10 de diciembre de 2026 — el mínimo operativo y el apartado que la hoja no pregunta

Visión Ambiental fijó las reglas de operación para la prueba en staging (instrucción del 18 de
septiembre de 2026, bloques B, C y D). Tres añadidos, y ninguno cambia la decisión de arriba.

### 1. `counts_as_evaluation` (migración 0064)

El mínimo pedido incluye una regla que **no se puede escribir por pregunta**: *«al menos una
respuesta propia de la evaluación, fuera de la cabecera y de los datos prellenados»*. Toda la
obligatoriedad por campo de estas fichas —fecha, N° predial, provincia, cantón, parroquia— se
satisface con lo que la asignación ya le dijo al técnico, así que una ficha «completa» según cada
regla individual puede no contener nada que nadie haya observado.

La forma necesaria es *al menos una de este conjunto*, y la columna declara el conjunto. Un booleano
en la pregunta y no una lista en la versión: una lista sería un segundo lugar donde viven códigos de
pregunta, capaz de nombrar uno que la versión no contiene y de quedarse viejo cuando una corrección
lo renombre.

La columna decide **cuáles** preguntas se miran, nunca qué cuenta como respuesta a una: un «NO» y un
cero verdadero son respuestas, y una pregunta que no aplica no descarga la regla ni carga con ella.

### 2. Obligatoriedad de la hoja y obligatoriedad de la operación son dos columnas

`required_in_source` es nulo en los 141 campos impresos de las tres fichas, y eso se conserva: la
fuente sigue describiendo su propia obligatoriedad, que es ninguna. Lo que el producto exige se
declara aparte, en `REQUIRED_FOR_OPERATION`, con su origen escrito. La matriz las imprime en
columnas distintas y el informe del importador las cuenta por separado
(`requiredBySource`, `requiredForOperation`).

Un mínimo que hace enviable una ficha tampoco es una definición de levantamiento terminado. Ese
criterio es de la consultoría y no está escrito (`docs/SURVEY_AUTHORING.md` §13).

### 3. Una pregunta que este producto añade, y una que se parte en tres

La hoja comercial imprime *«CULTIVOS (SI APLICA)»* y **no imprime la pregunta que lo decide** — la
propia especificación lo anota. En papel se decide dejando el bloque en blanco; en una pantalla un
bloque en blanco y un bloque que no aplica no son la misma tinta, y la diferencia tiene que ser la
respuesta de alguien y no la suposición del producto. Se añade `c_crops_apply`, marcada
`operational` en la matriz, con dos opciones; **sin responder** el apartado queda *pendiente por
determinar*, que es la regla general de `isApplicable` —un control sin responder deja aplicable lo
que depende de él— y por tanto sus campos siguen disponibles y nada se exige de ellos.

La ficha de servicios ecosistémicos imprime **un** solo espacio titulado *«Provincia – Cantón –
Parroquia»*. Ese espacio se convierte en los tres selectores dependientes del catálogo del Estado, y
cada uno cita el encabezado impreso del que viene, para que la correspondencia esté en la pantalla y
no en una bitácora. Las respuestas ya dadas al campo único **no se migran ni se reinterpretan**:
viven bajo la versión en que se preguntaron, que es inmutable (ADR-006, ADR-037).

### 4. Qué hace una respuesta cuya pregunta deja de aplicar

Se **conserva** y se envía. No se borra, no se oculta y no se exige: la pregunta se muestra atenuada
con la razón por la que no aplica, y lo escrito sigue ahí para que el técnico lo corrija o lo deje.
Borrar una respuesta porque otra cambió sería el producto editando lo que una persona escribió, que
es exactamente lo que el invariante 9 prohíbe.

### 5. El tipo territorial llega hasta la pantalla

El catálogo ya conservaba la columna `TXT`; la pantalla la perdía. Ahora cada entrada lleva su tipo
y su condición de *zona en estudio*, y la cascada se rompe **hacia abajo**: cambiar la provincia
nombra el cantón y, si la parroquia queda colgando de él, también la parroquia, en una sola pasada.
El alcance del catálogo —cabeceras cantonales sí, parroquias urbanas no— está en
`docs/TERRITORY_CATALOGUE.md` §4.

---

## Enmienda del 14 de diciembre de 2026 — aclaraciones de las fichas de campo

**Requisito confirmado por Jorge a partir de las cuatro capturas remitidas por Alexis por
WhatsApp.** La adaptación se aplica a nuevas versiones de los cuestionarios. Las versiones
publicadas, las respuestas existentes y los borradores que las referencian conservan su definición.

- «Uso individual o comunitario» admite una sola opción: Individual o Colectivo.
- Los dos campos de lado distinguen la abscisa inicial (ABS I) y final (ABS F), conservando sus
  dos identidades y sus dos respuestas.
- «¿Cuáles?» se deshabilita al contestar No en la pregunta de cambios ambientales. Si ya tenía
  texto, se conserva visible y vuelve a estar disponible al responder Sí. Su condición determina
  que no se exige ni cuenta como respuesta aplicable mientras sea No. No se borra trabajo del
  técnico por cambiar otra respuesta.
- «Ninguna» es una opción exclusiva en impactos. Positivos y Negativos pueden elegirse juntos.

Dos propiedades opcionales expresan estas reglas sin identificar una ficha dentro de los clientes:
`constraints.exclusiveOptionCodes` y `appliesWhen.disableWhenNotApplicable`. La exclusividad se
comprueba también en el servidor. Las condiciones anteriores mantienen su comportamiento editable
cuando no declaran la propiedad nueva.

Los clientes anuncian `supports.questionRules`. Un cliente anterior sigue recibiendo las versiones
que ya comprende y puede sincronizar sus borradores anteriores. Si intenta descargar una versión
que exige las reglas nuevas, recibe un aviso de actualización mediante HTTP 426; no recibe una
definición debilitada. La descarga fallida conserva el paquete y el trabajo local anteriores.
Se despliega primero el servidor que admite la capacidad y después se distribuye el APK. Las
versiones con reglas nuevas deben probarse con ese APK antes de abrir una campaña de campo.
Las columnas JSON de controles ya existen, pero sus CHECK de 0063 admitían sólo las claves
anteriores. La migración 0080 amplía esas dos formas, conserva las claves conocidas y valida los
tipos de las propiedades nuevas. No reescribe datos publicados. La primera ejecución de CI detectó
el contrato SQL faltante; la prueba de PostgreSQL cubre ahora formas anteriores, nuevas e inválidas.
