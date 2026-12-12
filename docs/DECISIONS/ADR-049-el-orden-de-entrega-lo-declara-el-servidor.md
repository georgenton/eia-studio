# ADR-049 — El orden de las fichas lo declara el servidor, y una copia instalada no se mueve

- **Estado**: Proposed
- **Fecha**: 12 de diciembre de 2026
- **Contexto de entrega**: Producción V1, salida de brigada del 14–15 de diciembre de 2026
- **Amplía**: ADR-048 (las fichas entregadas se cargan desde el producto), ADR-046 (una sola
  superficie: un predio es una tarjeta y sus fichas van dentro)
- **Relacionados**: ADR-037 (un formulario se escribe dentro del producto), ADR-028 (EIA Field: un
  APK instalado analiza el paquete con `.strict()`), ADR-042 (lo que un cliente declara entender),
  ADR-013 (SQL revisado para índices)
- **Cierra**: TD-165

## El problema que lo motiva

El estudio se entrega como una **secuencia** de fichas: levantamiento de afectaciones, precio
comercial, servicios ecosistémicos. El técnico llena la primera, luego la segunda, luego la
tercera, y la coordinación lee la campaña en ese mismo orden.

Nada en el producto guardaba esa secuencia, así que cada superficie se inventó una:

- la **web** ordenaba por el nombre del instrumento, y alfabéticamente la segunda ficha va
  primera: *Análisis de precio comercial…* antes de *Ficha de levantamiento…*;
- el **servidor** emitía las campañas con `order by c.activated_at, c.id`, y tres campañas
  activadas en un mismo acto comparten el `activated_at` al microsegundo — el desempate real era
  el **UUID** de la campaña, es decir, ningún orden: distinto en cada proyecto y sin relación con
  la entrega;
- el **teléfono** conservaba el orden recibido (TD-165), que era honesto y por eso heredaba el
  desempate por UUID;
- y **dentro de la tarjeta de un predio** no había orden en absoluto: *Mi trabajo* ordena por
  estado, abscisa y código de predio, y tres fichas del mismo predio empatan en las tres.

Dos clientes daban dos respuestas y ninguna era la de la entrega.

## La decisión

**El orden de entrega es un número en el instrumento, lo declara quien cargó la entrega, y el
producto sólo ordena por él.**

1. `app.survey_template.delivery_ordinal smallint` (migración 0071), con un `CHECK` de positividad
   y un índice único parcial `(tenant_id, project_id, delivery_ordinal)`: dos instrumentos del
   mismo proyecto no pueden reclamar el mismo lugar.
2. **No es una lista de nombres.** Un producto que sepa cuáles son las tres fichas de una
   consultora es un producto con un cliente dentro (CLAUDE.md regla 3). La importación oficial
   escribe el número desde el lugar del documento en la especificación entregada
   (`deliveryOrdinalOf`, ADR-048), y lo toma de `OFFICIAL_SURVEYS` y **no** del subconjunto que una
   corrida haya elegido: `--document precio` sigue siendo la **segunda** ficha.
3. **Ausente no es «primero».** `NULL` ordena al final (`coalesce(…, 32767)`), de modo que un
   instrumento escrito pregunta por pregunta en el editor (ADR-037) aparece **después** de las
   entregadas, y ningún proyecto anterior a 0071 cambia el orden que ya mostraba. El desempate
   sigue siendo el nombre y, al final, la clave.
4. **Un solo fragmento ordena en todas partes**: `instrumentDeliveryOrder(alias)`
   (`packages/application/src/field/instrument-order.ts`), aplicado en *Formularios*, en el pliego
   de un predio, en la creación de campañas, en *Preparar proyecto*, en *Mi trabajo* —donde es el
   desempate que faltaba— y en el Field Pack.
5. **Dos órdenes, y la diferencia es por los APK instalados.** La **lista** (`surveyWorks`) viaja en
   orden de entrega. La **ficha única** que recibe un cliente que sólo sabe sostener una
   (`surveyWork`, y el paquete v3 completo) sigue siendo **la primera activada**, no la primera de
   la entrega: mover un aparato ya instalado a otra ficha desde un despliegue del servidor dejaría
   a alguien a mitad de un predio con otro formulario en la mano. Un aparato nuevo ve la entrega;
   uno antiguo ve lo que ya veía.

## Lo que no se hizo

- **No se cambió el protocolo.** `packSurveyWorkSchema` no lleva un campo `position`: el arreglo ya
  viaja ordenado y el teléfono ya guarda el índice de llegada en `local_assignment.instrument_position`
  (TD-165). Subir `FIELD_SYNC_PROTOCOL_VERSION` por un orden habría invalidado los paquetes
  anteriores sin ganar nada que el arreglo no diga. Lo que queda implícito es que el orden del
  arreglo **es** el contrato; está escrito en `buildSurveyWorks` y probado de los dos lados.
- **No se nombran las plantillas en `apps/field`.** El teléfono ordena por el número que recibió, y
  sigue sin saber qué fichas son.
- **No se reordenó lo ya capturado.** `delivery_ordinal` decide cómo se ofrece el trabajo, no qué se
  respondió: ninguna respuesta, ningún denominador y ninguna huella de definición cambia.

## Consecuencias

- El proyecto cargado con la importación oficial ofrece *Afectaciones · Precio comercial ·
  Servicios ecosistémicos*, en la web y en el teléfono, y dentro de la tarjeta de cada predio.
- Un proyecto que nunca declaró posiciones conserva exactamente el orden alfabético que mostraba.
- Un cuarto instrumento añadido a mano aparece al final, por nombre, hasta que alguien le declare un
  lugar; hoy sólo la importación oficial lo hace.
- Un APK instalado antes de este cambio sigue recibiendo la ficha que recibía ayer.

## Cómo se comprobó

- `packages/application/test/instrument-delivery-order.integration.test.ts` monta las tres fichas
  con la segunda **activada primero**, para que los dos órdenes discrepen —una prueba en la que
  coincidieran pasaría con el defecto puesto—: el paquete multi-instrumento devuelve la entrega, el
  de un solo instrumento devuelve *Precio comercial*, y un instrumento sin posición queda al final.
  Con el orden anterior restaurado, dos de los tres casos fallan.
- `packages/application/test/official-survey-import.integration.test.ts` §8: la importación escribe
  1 · 2 · 3, *Formularios* las ofrece en ese orden, una plantilla sin posición queda detrás y el
  índice único rechaza dos instrumentos en el mismo lugar.

## Revisión del 12 de diciembre de 2026: la tarjeta de la web y los proyectos ya cargados

Dos cosas que esta decisión dejó a medias y que se cierran en la misma rama, antes de integrarla.

### 1 · Dentro de la tarjeta, la web volvía a ordenar por nombre

`groupMyWorkByParcel` ordenaba las fichas de un predio alfabéticamente, de modo que la consulta
—que ya ordenaba por `delivery_ordinal`— quedaba deshecha en memoria. Con los títulos entregados el
alfabeto **coincide** con la entrega, que es la peor forma de estar bien: deja de coincidir el día
que llega un cuarto instrumento o que se corrige un título, y el teléfono seguiría ordenando por la
posición recibida mientras la web ordena por la inicial.

`MyWorkSheetFacts` lleva ahora `deliveryOrdinal`, el comparador es *posición → nombre → id de
asignación*, y una ficha sin posición va **última** y nunca en el lugar cero. Es el mismo
comparador que `apps/field/src/core/parcel-cards.ts`, escrito por separado a propósito: las dos
implementaciones siguen siendo dos, y la regla de orden es una.

### 2 · Un proyecto cargado antes de esta decisión no tenía ninguna posición

La columna llegó anulable, así que todo proyecto cargado por la versión anterior del importador
tiene las tres fichas publicadas y ninguna posición — y una ficha sin posición va al final, es
decir: las tres al final, en orden alfabético. Reimportar la misma entrega no lo arreglaba, porque
una entrega idéntica no escribe nada y no ofrece ninguna acción.

La importación oficial ofrece ahora una **tercera acción**, `complete_order` (*Declarar el orden de
entrega*), y sólo cuando no hay nada más que hacer: la entrega ya está aquí, idéntica, y a uno o
más de sus instrumentos les falta el lugar. Es una acción aparte y no una reparación silenciosa
dentro de una importación aprobada para otra cosa — se previsualiza, dice a qué instrumentos
afecta, y la aprobación la cubre porque la posición actual de cada instrumento entra en la huella.

`completeDeliveryOrdinalInTx` es lo que escribe, y es deliberadamente estrecha:

- **No crea versión y no toca ninguna respuesta.** La posición queda fuera del hash de definición
  (§ anterior de este ADR), así que completarla no mueve ninguna versión publicada, ningún
  denominador y ninguna ficha entregada.
- **No mueve una posición ya declarada.** `delivery_ordinal is null` está en el predicado: una
  segunda pasada no cambia nada e informa `already_declared`. Eso es lo que hace que una
  reimportación idéntica sea idéntica.
- **No le quita el lugar a otro instrumento.** Un `not exists` comprueba que nadie más del proyecto
  tenga esa posición, de modo que el índice único no llega a rechazar la fila y tumbar la
  transacción: queda como desenlace informado. Que dos instrumentos digan ser el primero es un
  hallazgo para quien los cargó, no una decisión de este código.

### Cómo se comprobó

- `packages/domain/test/field-parcel-work.test.ts`: las tres en el orden de la entrega y no en el
  del alfabeto —con los títulos entregados, donde el alfabeto pone la segunda primera—, la ficha
  sin posición al final, y el orden total con dos fichas del mismo instrumento.
- `packages/application/test/official-survey-import.integration.test.ts` §9, sobre un proyecto al
  que se le quitan las posiciones para que sea el que cargó la versión anterior: la previsualización
  ofrece `complete_order` y ninguna publicación ordinaria; aplicar declara 1 · 2 · 3 y el selector
  queda **byte a byte igual**; una segunda pasada no ofrece nada y una aplicación sin aprobación se
  rechaza; y con un cuestionario del equipo sentado en la posición 1, la posición de *Afectaciones*
  queda sin declarar y la corrida no falla.
