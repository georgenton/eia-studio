# Entrega de las correcciones en staging — 10 de diciembre de 2026

> Qué hay en staging y en el APK descargable, qué se comprobó y cómo, y qué queda pendiente.
> Instrucción que la gobierna: la de Visión Ambiental recibida el 9 de diciembre de 2026
> (bloques A–G). **Corrección de atribución:** una versión anterior de este informe y del fichero
> `official-survey-controls.ts` fechaban esa instrucción el 18 de septiembre de 2026. No existe
> respaldo documental de tal fecha —el repositorio no guarda ninguna instrucción de ese día, y el
> 18 de septiembre es la fecha de la ola de preparación para producción, no de una decisión de la
> consultora—. Los campos mínimos son, por tanto, **decisiones operativas del equipo de desarrollo
> para esta prueba en staging, pendientes de confirmación por Visión Ambiental** (TD-144).
>
> No son exigencias de las hojas entregadas: la fuente original sigue describiendo su propia
> obligatoriedad, que es ninguna, y las dos cosas se imprimen en columnas distintas
> (`requiredBySource` frente a `requiredForOperation`).

## 0. El APK código 13 **no se distribuye**

Las comprobaciones de este informe marcadas *Verificado desde el APK publicado* se hicieron sobre
un binario de **código 13**, y ese binario **no está publicado y no debe instalarse**. Una revisión
independiente señaló que esta rama cambiaba `apps/web/public/android.html` para publicar su enlace,
su QR y su huella, y la publicación se ha retirado antes de integrar: la página sigue sirviendo el
**código 12**, el que estaba aprobado.

El motivo es el que este mismo informe ya reconocía en su §9: el 13 **no lleva** la corrección de
TD-148, el aislamiento entre técnicos que comparten un teléfono, y arrastra además dos defectos de
sincronización reproducidos después (TD-149 y la asignación que apunta a otra ficha). Publicar un
binario cuya tarjeta anuncia funciones correctas y cuyo aislamiento no lo es sería repartir el
problema por QR.

El candidato distribuible es el **código 14 o posterior**, y su publicación es un cambio aparte que
sólo se hace cuando ese binario haya pasado las comprobaciones de aislamiento y de recepción. Hasta
entonces, cada afirmación de abajo hay que leerla como *comprobada sobre el 13 en emulador*, no como
*disponible para quien descargue la página*.

## 1. Estados: qué significa cada palabra en este informe

| Palabra | Qué afirma |
|---|---|
| **Implementado** | existe en el código de `main` y sus pruebas pasan |
| **Integrado** | está en `main` por una solicitud de cambios revisada y con CI en verde |
| **Desplegado** | el contenedor que sirve `eia-staging.syntavera.dev` corre esa imagen, por digest |
| **Verificado desde el APK publicado** | se hizo desde un archivo APK firmado y descargado, no desde una compilación local. **Ese archivo es el código 13, que no se distribuye** (§0) |

## 2. Dónde está cada cosa

- Servidor: **https://eia-staging.syntavera.dev**
- Proyecto: *Vía Puente del Amor – Los Hachos* (`vision-ambiental` / `puente-del-amor-los-hachos`)
- Página de descarga del APK: **https://eia-staging.syntavera.dev/android.html** — sirve el
  **código 12**. El 13 no se publica (§0) y el 14 no existe todavía.

## 3. Los campos mínimos para poder enviar una ficha (bloque B)

La hoja entregada no marca **ningún** campo como obligatorio, y el importador lo registra así:
`requiredBySource: 0` en las tres. Lo que exige el producto es una regla de operación declarada
aparte, con su origen escrito en el propio código
(`packages/application/scripts/official-survey-controls.ts`), y viaja con la versión del
cuestionario: es la **v2** de cada instrumento, publicada el 10 de diciembre de 2026. Las
respuestas ya dadas conservan la versión con la que se preguntaron (ADR-006).

Cada lista tiene la misma forma: **fecha + identificación de la unidad de trabajo + ubicación
territorial válida**, y después lo que hace que esa hoja diga algo.

### 3.1 Ficha de levantamiento para áreas afectadas / adquisición de tierras (v2, 79 preguntas)

| Pregunta | Por qué |
|---|---|
| `a_date` — FECHA | una ficha se llena durante la visita; sin fecha no se sabe a qué visita pertenece |
| `a_parcel_parcel_number` — N.º DE PREDIO | es la unidad de trabajo: sin ella la ficha no se puede unir a un predio |
| `a_parcel_province` — PROVINCIA | catálogo del Estado; noviembre llegó con *«asdasd»* en los tres niveles |
| `a_parcel_canton` — CANTÓN | depende de la provincia elegida |
| `a_parcel_parish` — PARROQUIA | depende del cantón elegido |

Además: **al menos una respuesta de la evaluación misma** (57 preguntas marcadas
`countsAsEvaluation`). Todo lo anterior puede rellenarse con lo que la asignación ya le dijo al
técnico; sin esta regla una ficha vacía sería enviable.

### 3.2 Análisis de precio comercial de predios afectados (v2, 38 preguntas)

| Pregunta | Por qué |
|---|---|
| `c_date` — FECHA | igual que arriba |
| `c_parcel_parcel_number` — N.º DE PREDIO | unidad de trabajo |
| `c_parcel_province` · `c_parcel_canton` · `c_parcel_parish` | catálogo del Estado, en cascada |
| `c_price_per_m2` — PRECIO COMERCIAL POR m² | es el propósito entero de la hoja |
| `c_value_source` — FUENTE DEL VALOR | un precio sin fuente no es un avalúo |
| `c_value_source_other` | obligatorio **sólo cuando se elige «Otro»**: la condición y la obligatoriedad viven en el mismo sitio |

Esta hoja no exige respuesta de evaluación: el precio y su fuente ya son la evaluación.

### 3.3 Formulario de identificación y valoración de servicios ecosistémicos (v2, 57 preguntas)

| Pregunta | Por qué |
|---|---|
| `eco_date` — FECHA | igual que arriba |
| `eco_community` — COMUNIDAD | es la unidad de trabajo de esta hoja |
| `eco_location_province` · `eco_location_canton` · `eco_location_parish` | catálogo del Estado, en cascada |

Más **al menos una respuesta de la evaluación** (49 preguntas).

### 3.4 Lo que deliberadamente **no** se exige

`proyecto`, `instrumento`, `versión`, `responsable` y la unidad de trabajo no están en ninguna
lista: el producto conoce las cinco por la asignación contra la que se abre la captura. Pedirle a
un técnico que vuelva a teclear lo que el servidor ya tiene es exactamente cómo la ficha de
noviembre acabó con *«asdasd»* escrito a mano.

## 4. Las condiciones simples (bloque D)

| Condición | Qué controla | Origen |
|---|---|---|
| `a_tenure = propietario_posee_escrituras` | el apartado **2.2 datos registrales** | **impreso**: la hoja ya lo dice |
| `c_crops_apply = si_aplica` | el bloque **CULTIVOS (SI APLICA)** | **operativa**: la hoja imprime la condición y no imprime la pregunta que la decide, así que este producto la añade y lo dice |
| `c_value_source = otro` | el campo *Otro:* junto a las casillas de fuente del valor | **impreso** |

`c_crops_apply` es la **única** pregunta que este producto añade a una hoja entregada. Está
declarada bajo el encabezado *CULTIVOS (SI APLICA)*, que es donde un lector la espera, y nunca se
presenta como una transcripción. Mientras no se responde, el bloque queda **aplicable** y no se
exige nada de él: *pendiente por determinar* y *no aplica* no son la misma cosa.

Una pregunta que no aplica no se pide, no se cuenta y tampoco puede culparse de que falte una
respuesta de evaluación.

## 5. El catálogo territorial (bloque C)

| | |
|---|---|
| Fuente | CONALI · Consejo Nacional de Límites Internos — *Organización Territorial del Estado* |
| Portal | https://www.datosabiertos.gob.ec/dataset/organizacion-territorial-del-estado |
| Edición | 2026 |
| Obtenido | 9 de diciembre de 2026 |
| SHA-256 del libro leído | `4be891339beb3cc0c0727420485016cd4d1b93369a4ce9c305534404c7bed836` |
| Cobertura | **25** provincias · **223** cantones · **1 049** parroquias |

Desglose, tal y como lo publica el Estado y sin reescribirlo:

| Nivel | Clases |
|---|---|
| Provincias | PROVINCIA 24 · **ZONA EN ESTUDIO 1** |
| Cantones | CANTÓN 222 · **ZONA EN ESTUDIO 1** |
| Parroquias | CABECERA CANTONAL 222 · PARROQUIA RURAL 825 · **ZONA EN ESTUDIO 2** |

Las *zonas en estudio* son límites internos no resueltos que el propio catálogo publica. Se
conservan y se muestran con su clase: quitarlas daría una lista más redonda y menos cierta.

Los nombres se muestran como el Estado los escribe, en mayúsculas y con sus tildes, porque **una
respuesta es un código y una etiqueta es una cita**. El proyecto de la prueba cae en
`19 ZAMORA CHINCHIPE › 1905 YANTZAZA`, cuyas parroquias son `190550 YANTZAZA` (cabecera),
`190551 CHICAÑA` y `190553 LOS ENCUENTROS`.

El catálogo viaja en el Field Pack, así que los tres selectores funcionan **sin conexión**
(ADR-042). Si el catálogo no llegó, el control lo dice y conserva lo que el técnico ya había
escrito, en lugar de presentarse vacío.

El resumen de errores conduce a la **parroquia** igual que a los otros dos niveles: los tres son
preguntas obligatorias de pleno derecho y cada entrada del resumen lleva a su pregunta.

## 6. Compatibilidad del Field Pack con los APK ya instalados

`FIELD_SYNC_PROTOCOL_VERSION` sigue siendo **3**, y no hubo que subirlo. Los controles nuevos
—`constraints`, `appliesWhen`, `catalog`, `countsAsEvaluation`— viajan sólo hacia un cliente que
dice entenderlos (`supports.controls` en la petición del paquete) y son opcionales en el esquema.

Esto importa porque el esquema del paquete es `.strict()` en el teléfono: una clave que nunca ha
oído es un rechazo, no un campo que ignora. Un servidor que simplemente empezara a enviarlos
dejaría a todos los equipos instalados sin poder descargar trabajo. Con la negociación, una
aplicación anterior pide lo de siempre y recibe exactamente el paquete que ya sabía leer.

Comprobado en el emulador: la instalación de **código 12**, de 27 nov, sigue abriendo su trabajo
contra el servidor desplegado hoy.

## 7. Las tres campañas, y por qué una de ellas sigue en v1

Desde la migración 0065 hay **una campaña vigente por instrumento** en el mismo proyecto, y el
escritorio alcanza las tres: *Asignación de predios* ofrece abrir campaña para las fichas sin
campaña vigente y nombra la campaña que ocupa el turno en las demás.

| Ficha | Campaña | Versión |
|---|---|---|
| Áreas afectadas / adquisición de tierras | la del ensayo, en curso | **v1** |
| Análisis de precio comercial | abierta para esta entrega | **v2** |
| Servicios ecosistémicos | abierta para esta entrega | **v2** |

Una campaña fija la versión del cuestionario contra la que se responde y **no se puede mover a
otra**: una respuesta conserva para siempre el cuestionario con el que se preguntó (ADR-006). La
campaña de afectaciones lleva 20 asignaciones y capturas en curso del ensayo de noviembre, así que
**se deja como está**, por decisión de Visión Ambiental del 10 de diciembre de 2026.

Consecuencia, dicha sin rodeos: **la ficha que falló en noviembre se sigue pidiendo con la v1**, es
decir sin campos mínimos, sin catálogo territorial y sin las condiciones. La v2 está publicada y
lista; ponerla en campo es cerrar la campaña actual y abrir una sobre la v2 — las respuestas ya
enviadas se conservan, los borradores que haya en los teléfonos quedan marcados *requiere revisión*
con sus respuestas intactas, y las asignaciones pendientes se vuelven a crear. Es una decisión de
operación, y queda abierta.

Las correcciones se demuestran, por tanto, sobre las otras dos fichas, que llevan exactamente los
mismos mecanismos: los tres selectores territoriales en cascada, los campos mínimos y las
condiciones (`c_crops_apply` y *Otro* en precio comercial).

## 8. Lo que falló en la prueba, y qué se hizo con ello (bloque F)

El bloque F pedía reproducir **el envío que se queda trabado** en un registro de ensayo, sobre la
misma versión del instrumento. Se reprodujo, y no era el fallo que se esperaba.

### 8.1 Qué se hizo

En el teléfono (Pixel 8, 1080×2400, sesión de `tecnico.ensayo`), ficha de **precio comercial**
sobre el **Predio 023**, campaña *Ensayo 10 dic 2026 — precio comercial (v2)*, 38 preguntas en 13
apartados:

| Pregunta | Respuesta |
|---|---|
| N° PREDIAL | `190550230001` |
| PROVINCIA / CANTÓN / PARROQUIA | ZAMORA CHINCHIPE › YANTZAZA › YANTZAZA (los tres, en cascada) |
| FECHA | 10 dic 2026 |
| PRECIO POR m² | 12,50 |
| Fuente del valor | **Avalúo catastral** |

Con esa última respuesta el producto dijo en pantalla, correctamente, que **«Otro:» no aplica**, y
dejó de pedirla sin borrar nada. El resumen de envío quedó en cero pendientes y la ficha se envió.

### 8.2 Qué contestó el servidor

```
survey.submit · rejected
these required questions have no answer: c_value_source_other
```

El servidor rechazó la ficha **nombrando la pregunta que el producto acababa de declarar no
aplicable**. En el teléfono el efecto era el de la queja original: la ficha se queda en *sin
enviar*, el Centro de sincronización avisa de «1 orden que el servidor rechazó» y añade —con razón—
que *no se resuelven esperando*. El técnico no tenía nada que corregir, porque desde su lado no
faltaba nada.

El punto exacto donde se detenía: `app.field_sync_receipt`, orden `survey.submit`, resultado
`rejected`, 10/12/2026 17:11:35 UTC.

### 8.3 Por qué

No eran dos implementaciones de la regla. Hay **una**, `reviewSubmission`, y el servidor la corre.
Lo que fallaba es lo que le llegaba: `questionsFor`
(`packages/application/src/field/use-cases.ts`) reconstruía las definiciones de preguntas a mano,
campo por campo, y dejaba fuera `appliesWhen` —y con ella `constraints`, `catalog` y
`countsAsEvaluation`—. La condición estaba bien guardada en la base de datos de staging:

```
c_value_source_other | required: t | applies_when: {"whenQuestionCode":"c_value_source",
                                                    "anyOfOptionCodes":["otro"]}
```

Simplemente no llegaba a la función que la lee. El servidor aplicaba la regla correcta sobre una
definición recortada, y por tanto consideraba obligatoria una pregunta condicional **siempre**.
Dicho de otro modo: una regla que deja de aplicarse en silencio, cuyo único síntoma es un rechazo
que el técnico no puede resolver.

### 8.4 Qué se hizo

Los cuatro campos viajan con la definición. Nada más: ni migración, ni regla nueva, ni cambio de
contrato con el dispositivo. Dos pruebas de integración lo fijan, sobre un cuestionario redactado y
publicado **dentro del producto**:

- *acepta una respuesta cuya pregunta condicional no aplica* — reproduce el rechazo exacto y
  **falla sin la corrección**, con el mismo mensaje que guardó el recibo de staging (comprobado
  revirtiendo el cambio y volviendo a correr la prueba);
- *sigue rechazándola cuando la condición se cumple y la respuesta falta* — la regla no se aflojó.

Queda anotado como **TD-147**, aunque esté corregido, porque la causa sobrevive al arreglo:
cualquier campo que se añada al cuestionario corre el mismo riesgo si no se le hace viajar.

### 8.5 Un segundo hallazgo: el rechazo no se cura solo

Arreglar el servidor no desatasca la ficha que ya se rechazó. `app.field_sync_receipt` guarda lo
que produjo cada `commandId` y lo repite en cada reintento —también un `rejected`—, y el
`commandId` se acuña una sola vez, en el momento de la intención, y no se vuelve a acuñar
(ADR-028). Las dos piezas son correctas por separado: un rechazo verdadero debe ser definitivo, y
repetir la respuesta guardada es justo lo que impide que un reintento duplique trabajo.

Lo que no está resuelto es qué hace el técnico cuando el rechazo fue culpa nuestra. Hoy la salida
existe —editar la ficha y volver a enviarla acuña una intención nueva— y **el producto no la dice
en ninguna parte**: la pantalla sólo avisa de que hay una orden rechazada y que no se resuelve
esperando. Queda anotado como **TD-149**.

### 8.6 Los dos escenarios que pedía el bloque F

| Escenario | Resultado |
|---|---|
| Ficha incompleta | Verificado desde el APK publicado. El resumen dice cuántas faltan y cada entrada lleva a su pregunta, **incluida la parroquia** (capturas `04` y `05`) |
| Ficha válida | El dispositivo la dio por completa y la envió; **el servidor la rechazó por el defecto de 8.2**. Se vuelve a verificar contra el servidor con la corrección desplegada |

## 9. Lo que queda pendiente

| Pendiente | Qué implica | Qué hay que hacer |
|---|---|---|
| **La ficha de afectaciones sigue en v1** | Es la ficha que falló en noviembre, y se sigue pidiendo sin campos mínimos, sin catálogo territorial y sin condiciones. La v2 está publicada y lista. | Decisión de operación de Visión Ambiental: cerrar la campaña actual y abrir una sobre la v2. Las respuestas enviadas se conservan; los borradores de los teléfonos quedan *requiere revisión* con sus respuestas intactas; las asignaciones pendientes se vuelven a crear. |
| **Ninguna pregunta es obligatoria según la hoja entregada** (TD-144) | Los campos mínimos que exige el producto son una regla de operación nuestra, no de la consultora. | Que Visión Ambiental marque la lista propuesta en §3. Entonces: una versión nueva de cada instrumento, y las capturas en curso siguen con la suya (ADR-006). |
| **Un segundo técnico en el mismo teléfono ve el trabajo del primero** (TD-148) | Reproducido en dos emuladores distintos. La base local es una por instalación, no por persona. **La corrección está escrita y probada y no está en el APK v13.** La mitigación real: *Cerrar sesión* ya borra la base local y su clave, así que un teléfono entregado correctamente no arrastra nada. | APK con `versionCode` 14, verificado con dos identidades sobre la misma instalación. |
| **No hay almacenamiento de objetos en staging** | Las fotografías se capturan y se declaran, pero no hay dónde subirlas. | Acción del propietario: crear el bucket y poner las credenciales (TD-090). |
| **La clave de MapTiler de staging es gratuita** | El plan gratuito no permite uso comercial. Sirve para la prueba y no para operar. | Contratar una clave con uso comercial antes de poner proyectos reales. |
| **Ningún modelo está habilitado** | `SOCIAL_CLASSIFIER`, `ASSISTANT_GENERATOR` y `DOCUMENT_REVIEWER` están sin fijar en todos los entornos. | Nada que hacer para esta prueba. Habilitarlos es una decisión que depende de la revisión de privacidad (SECURITY.md §10a). |
| **El contrato del fixture de staging falla en 3 de 109 aserciones** (TD-146) | No es un defecto del producto: la aserción afirma del inquilino entero lo que sólo es cierto de la campaña de demostración, y en staging se practica. | Acotar la aserción por campaña y leer el recuento del propio manifiesto. |

## 10. Cómo repetir esta prueba

1. **No descargue todavía el APK.** La página sirve el código 12, que no lleva las correcciones de
   este informe, y el 13 no se distribuye (§0). Repita por ahora el recorrido **web**; el recorrido
   de teléfono queda a la espera del código 14. Cuando exista, se instalará encima de lo que haya:
   la firma es la misma y Android lo trata como actualización.
2. **Entre** con la cuenta de técnico que le haya dado coordinación. Hace falta señal **una vez**;
   a partir de ahí el trabajo descargado dura hasta que caduque (como mucho siete días).
3. En *Mi trabajo* elija un predio. Si el proyecto tiene varias fichas vigentes, el predio abre la
   que corresponde a su asignación.
4. **Pruebe el envío incompleto**: deje en blanco la fecha o la provincia y pulse enviar. Debe
   aparecer un resumen que diga cuántas faltan y que lleve, tocándolo, a cada pregunta — incluida
   la parroquia.
5. **Complete y envíe**. La ficha pasa a *por sincronizar*; con señal, a *sincronizada*.
6. **En la web**, entre como coordinación en
   `/t/vision-ambiental/p/puente-del-amor-los-hachos/field/assignments`, abra esa asignación y lea
   las mismas respuestas.
7. Para probar sin conexión: ponga el teléfono en modo avión antes del paso 3 y vuelva a activar la
   señal antes del 5.

