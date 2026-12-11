# Qué formato debe tener la cartografía, exactamente

> Para Alexys García, Visión Ambiental · escrito el 11 de diciembre de 2026.
>
> Esto no pide archivos: eso lo pide `docs/CARTOGRAPHY_DELIVERY_REQUEST.md`. Esto dice **con qué
> forma** entran al producto, con los nombres de campo que el importador lee de verdad
> (`packages/application/src/gis/corridor-intake.ts`), no con nombres aproximados.
>
> Los dos ejemplos de `fixtures/examples/cartografia/` **pasaron el importador** el 11 dic 2026:
> `problems: []`, 1 eje leído, 3 predios leídos. Son sintéticos y no son cartografía de nadie.

## 1 · Dos archivos GeoJSON, uno por capa

| | Eje de la vía | Predios |
|---|---|---|
| Envoltorio | `{"type":"FeatureCollection","features":[…]}` | igual |
| Cuántos elementos | **exactamente uno** | uno o más |
| `geometry.type` | `LineString` o `MultiLineString` | `Polygon` o `MultiPolygon` |
| Mínimo | 2 vértices por línea | anillos cerrados, 4 posiciones o más |
| `properties` | opcional | **obligatorio**, y debe llevar el código |

## 2 · La línea que más importa

**Las coordenadas tienen que venir ya en WGS 84, longitud y latitud (EPSG:4326).**

El importador declara el sistema de origen pero **no reproyecta nada**: cada geometría se lee como
`ST_SetSRID(ST_GeomFromGeoJSON(...), 4326)`. Un archivo en UTM 17S se guardaría como si sus metros
fueran grados, y el predio aparecería en el golfo de Guinea sin que nada fallara. El sistema
proyectado (`analysisSrid`, para Ecuador continental **EPSG:32717**) se usa sólo para medir áreas,
longitudes y abscisas.

Si la fuente está en UTM, hay que convertirla **antes** de entregarla. Esto es una limitación del
producto, no una preferencia, y está anotada para corregirse.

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

Es lo que va a pasar y hoy **el producto lo rechaza**. Reproducido el 11 dic 2026 contra base
local: una segunda entrega distinta devuelve `IDENTITY_CONFIRMATION_REQUIRED`, y el indicador de
confirmación del operador se acepta pero **no se lee** — el rechazo es incondicional. Un destino
que tenga una de las dos capas y no la otra devuelve `INCOMPLETE_IMPORT_STATE`.

La razón de fondo no es un descuido: el **lado** del predio y su **abscisa** se calculan contra el
eje, y `app.parcel.side` es `NOT NULL`, así que no existe un valor «desconocido» que guardar. Una
entrega de predios sin eje no tendría de dónde deducirlos.

Mientras eso se implementa, el eje solo **sí** se puede entregar y sirve para ubicar y vincular;
los predios llegan después.

## 7 · Quién puede importar

`geometry.import` lo tienen **Gestor de información** y **Cartógrafo / GIS**. Un **Coordinador no
puede importar cartografía**: tiene `parcels.write` y no `geometry.import`. En el proyecto real eso
son Alexys García (Gestor de información) e Irene Quishpe (Cartografía).
