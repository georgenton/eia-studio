# Qué formato debe tener la cartografía, exactamente

> Para Alexys García, Visión Ambiental · escrito el 11 de diciembre de 2026.
>
> Esto no pide archivos: eso lo pide `docs/CARTOGRAPHY_DELIVERY_REQUEST.md`. Esto dice **con qué
> forma** entran al producto, con los nombres de campo que el importador lee de verdad
> (`packages/application/src/gis/corridor-intake.ts`), no con nombres aproximados.
>
> Los dos ejemplos de `fixtures/examples/cartografia/` pasan el importador, y eso ya no es una
> frase: `packages/application/test/cartography-intake-authorized.integration.test.ts` los lee del
> repositorio y los planifica contra PostGIS en cada ejecución de la batería. El plan sale con
> `problems: []`, `refusal: null`, `applicable: true`, 1 eje y 3 predios leídos, ninguna
> superposición pendiente de revisión y la ubicación comprobada; y una segunda prueba los importa,
> los activa y los vuelve a leer en el mapa. Son sintéticos y no son cartografía de nadie. Una
> especificación cuyos propios ejemplos no pasan es peor que no tener especificación.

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

Y la vista previa ya lo comprueba, en tres preguntas separadas (ADR-045 §5):

| Pregunta | Qué la hace fallar |
|---|---|
| ¿Son grados? | una longitud fuera de ±180 o una latitud fuera de ±90 — un archivo en metros, con los elementos nombrados |
| ¿Es del tamaño de un corredor? | más de 5° de lado: una capa nacional entregada entera, o un vértice olvidado en el origen |
| ¿Está donde se aplica el sistema de análisis? | la franja UTM se deriva del propio código EPSG; un código del que no se puede derivar deja la ubicación **sin comprobar**, y eso se informa como un hecho y no como un reparo |

Un archivo en metros se **rechaza**; nunca se reproyecta por lo que diga `sourceSrid`. Y el eje sólo
se mide cuando ya se sabe que las cifras son grados: transformar un este UTM leído como longitud no
da un resultado equivocado, da un error de PROJ.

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
| Etapa | qué mitad trae el paquete (§6) | `AXIS_AND_PARCELS` |
| Versión del eje | sólo en `PARCELS_INCORPORATION`: contra qué eje se mide | `alignment_intake_3ba567e478ea` |
| Origen del abscisado | opcional, `[lon, lat]`: si se declara, se comprueba (§6c) | `[-79.5814, -0.4747]` |

El **sistema de origen** es el que declara el levantamiento y se registra como procedencia: si el
levantamiento se hizo en UTM 17 S, `sourceSrid` es `32717` **y las cifras del archivo siguen siendo
grados**. No es una instrucción para transformar nada; es lo que había antes de normalizar.

## 5 · Formatos que el producto NO lee hoy

Sólo **GeoJSON**, como archivo local. No hay conversor en el producto para shapefile, GeoPackage,
KML/KMZ ni DWG/DXF: convertirlos es un paso manual fuera del producto. Un PDF o un JPG se pueden
consultar como referencia y **no acreditan geometría importable**.

## 6 · Dos entregas: el eje primero y los predios después

Esto ya está implementado (ADR-045). La entrega declara en qué **etapa** viene:

| `stage` | Qué trae | Qué escribe |
|---|---|---|
| `AXIS_ONLY` | el eje | la versión del eje y su geometría — **ningún predio** |
| `PARCELS_INCORPORATION` | los polígonos | la versión de predios, medida contra la versión del eje que nombra |
| `AXIS_AND_PARCELS` | las dos cosas | lo de siempre, y es la etapa por omisión |

`AXIS_ONLY` no escribe ningún predio a propósito, y ésa es la razón honesta de por qué las dos
capas estuvieron acopladas: el **lado** del predio y su **abscisa** se calculan contra el eje, y
`app.parcel.side` es `NOT NULL`, así que no existe un valor «desconocido» que guardar. Una entrega
de predios sin eje no tendría de dónde deducirlos — y por eso el eje va primero y no al contrario.
La derivación ocurre cuando llegan los polígonos, contra la versión del eje que la entrega nombra,
y queda escrita en la fila, de modo que una abscisa sigue siendo explicable después de un reemplazo.

Una entrega `PARCELS_INCORPORATION` tiene que **nombrar** la versión del eje contra la que se mide,
y esa versión tiene que ser la activa. «La que esté activa ahora» es un hecho distinto de «contra
la que se midió esto», y sólo el segundo sigue siendo verdad más adelante.

**`IDENTITY_CONFIRMATION_REQUIRED` es una protección deliberada**, no un defecto, y no la tocó nada
de lo anterior. Impide sustituir un paquete cartográfico por otro distinto sin que nadie lo decida,
y el indicador del operador **no basta** — así lo fijan dos pruebas. Incorporar polígonos no es
sustituir un paquete; sustituirlo sigue rechazándose.

## 6b · Dos predios que reclaman el mismo terreno

Pasa en una entrega real, y el producto lo **informa** sin repararlo (ADR-045 §6). No recorta, no
ajusta, no aplica `buffer(0)` ni decide cuál de los dos tiene razón: una linde que este producto
moviera en silencio sería una linde que nadie levantó.

- Dos predios que **comparten** una linde son colindantes, no superpuestos: la intersección es una
  línea y su área es cero, así que la colindancia no aparece.
- Por encima de **0,05 m²** el par se **nombra**, con su superficie, de mayor a menor.
- Por debajo se **cuenta**, con el umbral a la vista: es una linde dibujada dos veces, con los dos
  trazos redondeando distinto en el séptimo decimal. Se cuentan y no se listan, pero se cuentan.
- Una superposición **no impide la importación**: rechazar el paquete dejaría el estudio sin
  cartografía ninguna en un corredor donde la mayoría de los predios no tiene discusión.
- Los predios afectados se pueden visitar, encuestar y fotografiar con normalidad. Lo que la
  pantalla dice es que el polígono puede moverse y que conviene no apoyar en ellos una **afectación
  definitiva** hasta que la revisión se cierre.

Lo que **no** existe todavía es cerrar esa revisión dentro del producto: el par se recalcula de los
polígonos almacenados en cada lectura, de modo que desaparece cuando la linde se corrige y no
cuando alguien dice que se corrigió (TD-162). Por eso lo más útil que puede traer la próxima entrega
es una linde corregida, no una nota diciendo que se revisó.

## 6c · La abscisa es calculada

Mientras nadie confirme un origen oficial de abscisado, `0+000` es **el primer vértice de la línea
entregada** y cada abscisa se mide a lo largo de ella. La pantalla lo dice con esas palabras siempre
que hay un eje, porque `2+840` se lee igual venga de una estación levantada en campo o de un
vértice.

Una línea tiene dos extremos y ningún GeoJSON dice cuál es el principio. Así que el producto hace
dos cosas en lugar de adivinar: **informa** del extremo que va a tratar como origen, con sus
coordenadas y el rumbo, para que se pueda reconocer; y si la entrega **declara** el origen, lo
comprueba contra la geometría. Un origen declarado más cerca del otro extremo rechaza la entrega:
el eje viene dibujado al revés y todas las abscisas del estudio contarían desde el extremo
equivocado.

## 7 · Quién puede importar

`geometry.import` lo tienen **Gestor de información** y **Cartógrafo / GIS**. Un **Coordinador no
puede importar cartografía**: tiene `parcels.write` y no `geometry.import`. En el proyecto real eso
son Alexys García (Gestor de información) e Irene Quishpe (Cartografía).

La carga se hace **dentro del producto**, en *Cartografía y predios › Carga de cartografía*
(`/t/:tenant/p/:project/gis/intake`), en dos pasos: **previsualizar**, que no escribe nada y
devuelve el plan — destino, cifras leídas, ubicación, procedencia, huella del paquete y la
activación que se pretende ejecutar —, e **importar lo previsualizado**, que recibe la huella del
plan que alguien leyó. Un archivo editado entre los dos pasos no se importa: la huella se vuelve a
calcular dentro de la transacción que escribe y deja de coincidir.

A quien no tenga `geometry.import` el formulario no se le dibuja, y eso no es el control: las dos
acciones de servidor llaman al mismo caso de uso, que vuelve a comprobar la capacidad y el permiso.

Una entrega grande (más de 900 kB) no cabe en la carga de una acción de servidor y la pantalla lo
dice nombrando la herramienta del operador, que lee el archivo del disco (TD-160). Esa herramienta
**no funciona contra producción** y conserva sus tres negativas: un `APP_ENV` de `production`, una
base de datos cuyo nombre no coincide con el declarado o que parezca producción, y un rol de
ejecución que pueda saltarse RLS.
