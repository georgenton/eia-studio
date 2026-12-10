# El catálogo territorial del Ecuador

> Artefacto: `packages/contracts/src/territory/ec-dpa.generated.json`, escrito **solamente** por
> `tooling/scripts/build-territory-catalogue.mjs`. Reglas de lectura:
> `packages/domain/src/field/territory.ts`. Decisión: ADR-042 §5.

## 1. Qué es y de dónde viene

| | |
|---|---|
| Publicador | CONALI · Consejo Nacional de Límites Internos |
| Conjunto | *Organización Territorial del Estado* |
| Portal | `https://www.datosabiertos.gob.ec/dataset/organizacion-territorial-del-estado` |
| Recurso leído | `circunscripciones-ecuador-conali.xlsx` |
| SHA-256 del archivo leído | `4be891339beb3cc0c0727420485016cd4d1b93369a4ce9c305534404c7bed836` |
| Descargado | 9 dic 2026 |
| Edición que declara el portal | 2026 (actualizada el 13 feb 2026) |

Las cuatro últimas filas viven **dentro** del propio JSON (`source`), no en este documento: a la
pregunta *¿qué edición es ésta?* responde el artefacto, no una entrada de bitácora que alguien tiene
que creer. La auditoría del 9 de diciembre descargó este mismo recurso y obtuvo esta misma huella,
así que no hay dos ediciones que conciliar: hay una, contada de dos maneras.

## 2. Cuántas filas tiene, y de qué están hechas

Un total esconde su composición. *1 049 parroquias* es verdad y no dice nada:

| Nivel | Total | Desglose |
|---|---|---|
| Provincias | **25** | 24 provincias + 1 `ZONA EN ESTUDIO` (código `90`, «JUVAL (CAÑAR-CHIMBORAZO)») |
| Cantones | **223** | 222 cantones + 1 `ZONA EN ESTUDIO` (código `9006`) |
| Parroquias | **1 049** | 825 `PARROQUIA RURAL` + 222 `CABECERA CANTONAL` + 2 `ZONA EN ESTUDIO` |

El desglose está en `breakdown` del artefacto, lo imprime el script al generarlo y lo fija una
prueba (`packages/contracts/test/territory.test.ts`) con igualdad exacta — no con «al menos» —
porque un cambio en cualquiera de los tres es un cambio de edición que alguien debe leer antes de
que llegue al teléfono de un técnico.

Este producto informó primero los tres totales sin su desglose. Era exacto y era opaco, y es la
razón de que el tipo territorial viaje ahora hasta la pantalla.

## 3. El tipo territorial de cada fila

La hoja `PARROQUIAL` publica una columna `TXT` con tres valores: `CABECERA CANTONAL`,
`PARROQUIA RURAL`, `ZONA EN ESTUDIO`. Las hojas `PROVINCIAL` y `CANTONAL` **no publican ninguna**:
llevan código y nombre y nada más. Para esos dos niveles el tipo se **deriva del nombre publicado**
—una fila llamada `ZONA EN ESTUDIO: …` es un área cuyos límites se están decidiendo— y el script
dice que lo deriva. Derivado y registrado como derivado, no afirmado.

En pantalla, el tipo se muestra junto al nombre cuando añade algo: *YANTZAZA · Cabecera cantonal* y
*CHICAÑA · Parroquia rural* son el mismo nivel de la misma cascada y no son el mismo tipo de lugar,
y quien después lee una ficha llena no tiene otra forma de saberlo. No se muestra cuando no añade
nada: nadie necesita *AZUAY · Provincia*, y una zona en estudio ya lo dice en su propio nombre.

Las **zonas en estudio** son filas reales del Estado y son seleccionables. Son cuatro en total: una
provincia, un cantón y dos parroquias, de las cuales una (`140190`, «SINAÍ-CUCHAENTZA») está bajo un
cantón ordinario, MORONA.

## 4. Lo que este catálogo **no** tiene: las parroquias urbanas

En el esquema de codificación del Estado, dentro de cada cantón las parroquias urbanas se numeran
`01…49` y la **cabecera cantonal** recibe el `50`; las rurales van del `51` en adelante.

Esta edición **no contiene ningún código por debajo de 50**. Es decir: las parroquias urbanas están
ausentes por construcción, y el área urbana de cada cantón está representada por su única fila de
cabecera cantonal. CUENCA tiene quince parroquias urbanas y **una** fila aquí.

Consecuencias, dichas sin rodeos:

- Una **cabecera cantonal no es la parroquia urbana** de una dirección. No se presenta como tal en
  ninguna pantalla y el script falla si apareciera un código bajo 50 sin que alguien relea esta
  sección.
- Para un predio dentro del casco urbano de un cantón, la cascada nombra la cabecera cantonal, que
  es exactamente como el propio Estado lo registra a este nivel.
- Las tres fichas oficiales piden `PARROQUIA` sin distinguir urbana de rural, y el corredor del
  proyecto (Yantzaza – Los Hachos) es rural y periurbano, así que el alcance alcanza.
- **Si Visión Ambiental necesitara el nivel urbano desagregado**, la fuente compatible es el
  *Clasificador Geográfico Estadístico* del INEC, que sí codifica `01…49`. Incorporarla es un
  trabajo aparte: otra descarga, otra huella, otra reconciliación de códigos. Queda identificado
  como pendiente y no resuelto por equivalencia automática, que es lo único que no se debe hacer.

## 5. Códigos, nombres y respuestas

- Una respuesta guarda el **código** (`19`, `1906`, `190650`); la pantalla muestra el nombre que
  publica el Estado. `"01"` no es `1`: el cero inicial es parte del código, todos los códigos son
  cadenas y nunca se hace aritmética con uno.
- Los nombres son **citas**: mayúsculas, acentos y grafías tal como el Estado las publica. No se
  normalizan, no se capitalizan y no se traducen (ADR-025, ADR-029).
- La búsqueda sí se pliega: `canar` encuentra CAÑAR y `BOLIVAR` encuentra BOLÍVAR, porque quien
  teclea con una mano libre y guantes no alcanza la ñ. Se pliega la comparación, no el dato.
- Cada nivel se estrecha por el anterior. Cambiar la provincia **no reescribe** el cantón: el
  técnico lo eligió y sólo él puede volver a elegirlo. El resumen nombra el cantón y, si la
  parroquia queda colgando de él, también la parroquia — en una sola pasada.

## 6. Dónde vive cada copia

| Quién | Dónde lo lee | Cuándo |
|---|---|---|
| El navegador | `@eia/contracts` → `EC_TERRITORY`, en el servidor, pasado a la página | en cada carga |
| El teléfono | dentro del Field Pack (`catalogues.territory`), y sólo si alguna pregunta de la campaña usa el catálogo | al descargar trabajo |
| El servidor | el mismo `EC_TERRITORY`, al validar un envío | en cada envío |

Una sola regla (`reviewSubmission`), tres almacenamientos. El teléfono recuenta el desglose a partir
de las filas que recibió en vez de creer un total que no puede comprobar.

## 7. Sector y comunidad

No son niveles de este catálogo y no lo serán por inercia.

- **SECTOR** (fichas de afectaciones y de precio comercial) sigue siendo texto: no existe una lista
  verificable de sectores del proyecto.
- **Comunidad** (ficha de servicios ecosistémicos) sigue siendo texto y es la **unidad de trabajo**
  de esa ficha. Se valida como texto —se exige, se limita su longitud, y un espacio en blanco no
  cuenta como respuesta— y queda abierto si alguna vez se entrega una lista cerrada.

Si Visión Ambiental entrega una de esas listas, la fuente se documenta aquí antes de incorporarla,
igual que esta.
