# ADR-055 — Una campaña identificable no se activa mientras la respuesta no tenga dónde ir

- **Estado:** Propuesta
- **Fecha:** 15 de diciembre de 2026
- **Contexto que la obliga:** go-live de los ocho proyectos viales; TD-137; `docs/SECURITY.md` §10
  y §10a
- **Enmienda a:** nada. Implementa una decisión que ya estaba escrita y no estaba puesta.

## Contexto

`docs/SECURITY.md` §10 dice, desde la fase de arquitectura, que las respuestas a preguntas marcadas
como personales viven en el esquema `pii` y **nunca** en `app.answer`. Eso está escrito y no
implementado: el importador oficial marca `sensitivity = PERSONAL` en ocho preguntas de la ficha de
levantamiento, cuatro de la de precio comercial y una de servicios ecosistémicos, y el producto las
escribe en `app.survey_answer` como cualquier otra. La marca es una etiqueta, no un destino, y eso
es TD-137.

Lo que no estaba escrito en ninguna parte es que **nada impedía empezar**. El régimen de una campaña
nueva se resuelve del proyecto y, cuando el proyecto no tiene uno asentado,
`createSurveyCampaign` escribe `LIVE_OPERATIONAL`. Con eso, un coordinador podía activar hoy una
campaña sobre la ficha oficial y mandar cinco teléfonos a recoger nombres, cédulas, teléfonos y
direcciones domiciliarias de hogares reales. Nada habría fallado. Nada habría avisado. La única
protección era que nadie lo había hecho todavía.

El estado de hoy en pruebas —tres campañas activas, las tres `DEMO_SIMULATION`— es correcto por
costumbre, no por construcción.

## Decisión

**Una campaña cuyo cuestionario lleva al menos una pregunta `PERSONAL` o `SENSITIVE` sólo se activa
si su régimen es `DEMO_SIMULATION`.**

`assertPersonalCaptureAllowed` vive en `@eia/domain` y recibe dos datos: el régimen de la campaña y
cuántas preguntas de su versión no son `NON_PERSONAL`. Lanza `PersonalCaptureNotAuthorized`, y el
motivo nombra el recuento, el régimen, §10 y TD-137, para que quien lo lea sepa que no es un fallo
sino una puerta.

Cuatro propiedades, y cada una es una decisión:

1. **Es del dato, no del papel.** Igual que `assertAiProcessingAllowed` (ADR-019 §10c), la pregunta
   no es «¿puede esta persona actuar?» sino «¿tiene este dato dónde ir?». Un coordinador con todos
   los permisos no puede; un propietario tampoco.
2. **Es una negativa, no un filtro.** No se activa la campaña capturando sólo las preguntas no
   personales: a una ficha oficial a la que le faltan el nombre y la cédula no es la ficha de la
   consultora, y entregar media ficha creyendo que está completa es peor que no empezar. Es la
   misma forma que ADR-035 le da a la puerta de privacidad del corpus: refuses, never filters.
3. **Está en los dos caminos.** Hay dos sitios que escriben `status = 'ACTIVE'`: `activateCampaign`
   y `activateHere`, el que reparte un predio y abre sus tres campañas en una sola transacción
   (ADR-044). La comprobación está en ambos, porque una guarda con una puerta trasera no es una
   guarda. Las dos pruebas de integración lo comprueban por separado, y la del reparto comprueba
   además que no queda ni campaña, ni asignación, ni acceso: la transacción es una.
4. **Un cuestionario sin preguntas personales se activa en cualquier régimen.** Ésta es la puerta de
   los datos de un hogar, no una traba a la operación. Un proyecto que sólo levante geometría y
   afectaciones no se entera de que existe.

## Lo que esta decisión **no** es

- **No cierra TD-137.** El destino sigue sin existir. Esto impide empezar; no habilita nada.
- **No etiqueta datos reales como simulación para dejar pasar el recorrido.** Eso sería lo contrario
  de la decisión: la etiqueta `DEMO_SIMULATION` significa que los datos son sintéticos, y usarla
  sobre hogares reales convertiría la guarda en una mentira con forma de cumplimiento.
- **No es la revisión de cumplimiento.** §10a sigue cerrada y la decide el propietario, no el código.
  Lo que el código hace ahora es no contradecirla.
- **No toca las campañas ya activas.** Una campaña activa sigue activa; la comprobación es de la
  activación. Las tres de pruebas son `DEMO_SIMULATION` y habrían pasado igual.

## Consecuencias

- Antes de la primera entrevista identificable hacen falta dos cosas, en este orden: el esquema
  `pii` con su destino y sus políticas, y la revisión de §10a. Hasta entonces el producto dice que
  no, en una oficina, con una frase, en vez de decirlo tarde.
- Un proyecto nuevo que importe las tres fichas oficiales y quiera operar de verdad chocará con
  esto al activar. Es el resultado buscado: el choque ocurre antes de repartir trabajo, no después
  de recogerlo.
- `PersonalCaptureNotAuthorized` es `InvalidInput`, así que la superficie la muestra con su mensaje
  y no como un error interno.

## Alternativas descartadas

- **Dejarlo como estaba y confiar en la documentación.** Es lo que había. La documentación decía que
  las respuestas personales viven en `pii`; el producto las escribía en `app`. Una garantía que sólo
  existe en un documento no es una garantía.
- **Permitirlo con una confirmación del coordinador.** Un booleano que alguien marca no construye el
  destino. Sería la «pequeña excepción para la demostración» que §10a existe para evitar.
- **Guardar las respuestas personales redactadas.** Una ficha oficial sin el nombre del informante no
  cumple su propósito, y redactar en la captura es decidir en el teléfono algo que se decide en el
  esquema.
- **Bloquear la publicación de la versión en vez de la activación.** La versión es el formulario y
  publicarla no recoge nada de nadie; además las tres oficiales ya están publicadas en pruebas. La
  activación es el momento en que el trabajo de campo empieza, y es donde la puerta pertenece.
