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
