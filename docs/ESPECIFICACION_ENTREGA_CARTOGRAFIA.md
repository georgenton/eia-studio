# Qué formato debe tener la cartografía, exactamente

> Para Alexys García, Visión Ambiental · escrito el 11 de diciembre de 2026.
>
> Esto no pide archivos: eso lo pide `docs/CARTOGRAPHY_DELIVERY_REQUEST.md`. Esto dice **con qué
> forma** entran al producto, con los nombres de campo que el importador lee de verdad
> (`packages/application/src/gis/corridor-intake.ts`), no con nombres aproximados.
>
> Los dos ejemplos de `fixtures/examples/cartografia/` pasaron la **planificación** del importador
> el 11 dic 2026 contra PostGIS: `problems: []`, 1 eje leído, 3 predios leídos. Eso dice que el
> formato es correcto y **no** dice que un mapa se haya importado: el plan se detuvo en
> `refusal: IDENTITY_CONFIRMATION_REQUIRED` y `applicable: false`, sin ejecutar, sin activar y sin
> escribir nada. Son sintéticos y no son cartografía de nadie.

## 1 · Dos archivos GeoJSON, uno por capa

| | Eje de la vía | Predios |
|---|---|---|
| Envoltorio | `{"type":"FeatureCollection","features":[…]}` | igual |
| Cuántos elementos | **exactamente uno** | uno o más |
| `geometry.type` | `LineString` o `MultiLineString` | `Polygon` o `MultiPolygon` |
| Mínimo | 2 vértices por línea | anillos cerrados, 4 posiciones o más |
| `properties` | opcional | **obligatorio**, y debe llevar el código |

## 2 · La línea que más importa

**Las cifras del archivo tienen que estar ya en WGS 84: longitud primero, latitud después
(EPSG:4326).**

Y conviene decir por qué con precisión, porque aquí hay tres cosas distintas que el producto
guarda por separado y que no hay que confundir:

| | Qué es | Dónde va |
|---|---|---|
| Sistema de origen | el que declara la fuente original del levantamiento | `sourceSrid`, se registra como procedencia |
| Sistema de las cifras recibidas | el de los números que vienen dentro del GeoJSON | **tiene que ser 4326** |
| Sistema de análisis | el proyectado con el que se mide en metros | `analysisSrid`, para Ecuador continental **EPSG:32717** |

El importador lee cada geometría como `ST_SetSRID(ST_GeomFromGeoJSON(...), 4326)` y **no
reproyecta**. Eso no es un descuido que haya que «arreglar reproyectando»: la convención vigente es
que `sourceSrid` describe la fuente y las cifras llegan ya normalizadas —
`packages/application/test/corridor-intake.integration.test.ts` declara `sourceSrid: 32717` con
coordenadas en grados—, así que transformar de nuevo según `sourceSrid` **dañaría** los datos que ya
siguen esa convención. El riesgo real es el inverso: una doble reproyección.

Si la fuente está en UTM 17S, la conversión a grados se hace **antes** de entregar. Si más adelante
se admite entrada en UTM, será por declaración inequívoca y separada, probando que los dos caminos
dan el mismo resultado. Nunca se adivina el sistema.

Lo que sí falta y voy a añadir: **validación de rango, extensión razonable y ubicación en la vista
previa**, para que un archivo en metros no pueda entrar en silencio.

## 3 · El código del predio

- Va dentro de `properties`, en un atributo cuyo nombre nos dice ella; en los ejemplos es
  `codigo_predio`.
- Se conserva **como texto**: `"001"` y `"1"` son predios distintos. Los ceros iniciales no se
  pierden y los sufijos se admiten: `001`, `002A`, `023-B`.
- Forma admitida: `^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$` — letras, cifras, guion y guion bajo.
- No puede repetirse dentro de la misma entrega, ni venir vacío.
- Es la identidad a la que se vuelve en una revisita, así que debe ser el mismo código en la
  próxima entrega. Un predio reconocido por su código **conserva su ficha, su historia y sus
  fotografías**.

## 4 · Lo que hace falta saber además de los archivos

| Dato | Para qué | Ejemplo |
|---|---|---|
| Etiqueta de la fuente | se guarda y se muestra en pantalla | «Levantamiento topográfico nov 2026» |
| SHA-256 del paquete | hace la importación repetible sin duplicar | 64 caracteres |
| Fecha de recepción | queda como fecha de producción del dato | `2026-12-14` |
| Sistema de origen | se registra | `4326` |
| Sistema de análisis | medir en metros | `32717` |
| Nombre del atributo del código | leer el código | `codigo_predio` |
| Condición | **borrador preliminar** o **definitivo**; se muestra siempre | `PRELIMINARY_DRAFT` |
| Etiqueta del eje | nombre de la capa en el mapa | «Eje actual Puente del Amor» |

## 5 · Formatos que el producto NO lee hoy

Sólo **GeoJSON**, como archivo local. No hay conversor en el producto para shapefile, GeoPackage,
KML/KMZ ni DWG/DXF: convertirlos es un paso manual fuera del producto. Un PDF o un JPG se pueden
consultar como referencia y **no acreditan geometría importable**.

## 6 · Dos entregas: el eje primero y los predios después

Es lo que va a pasar, y hoy el importador exige las dos colecciones juntas. Dos cosas distintas,
que no hay que mezclar:

**`IDENTITY_CONFIRMATION_REQUIRED` es una protección deliberada**, no un defecto. Impide sustituir
un paquete cartográfico por otro distinto sin que nadie lo decida, y el indicador del operador
**no basta** — así lo fija una prueba existente. Esa protección se conserva.

**Lo que falta es la etapa**, y es otra cosa: dar de alta la referencia de la vía o el eje solo,
activarlo, consultarlo en el mapa, y más adelante **incorporar los polígonos a esa misma versión**.
Eso es lo que voy a implementar.

La razón de que hoy estén acopladas no es arbitraria: el **lado** del predio y su **abscisa** se
calculan contra el eje, y `app.parcel.side` es `NOT NULL`, así que no existe un valor
«desconocido» que guardar. Una entrega de predios sin eje no tendría de dónde deducirlos — y por
eso el eje va primero y no al contrario.

Mientras llega eso, el eje solo sirve para ubicar y para vincular una entrevista a la vía.

## 7 · Quién puede importar

`geometry.import` lo tienen **Gestor de información** y **Cartógrafo / GIS**. Un **Coordinador no
puede importar cartografía**: tiene `parcels.write` y no `geometry.import`. En el proyecto real eso
son Alexys García (Gestor de información) e Irene Quishpe (Cartografía).
