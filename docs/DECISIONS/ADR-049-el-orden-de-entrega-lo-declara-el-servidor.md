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
