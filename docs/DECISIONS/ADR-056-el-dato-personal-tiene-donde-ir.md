# ADR-056 — El valor de una respuesta personal tiene dónde ir, y no es la tabla general

- **Estado:** Propuesta
- **Fecha:** 15 de diciembre de 2026
- **Contexto que la obliga:** go-live de los ocho proyectos viales; TD-137; `docs/SECURITY.md` §10
- **Implementa:** la decisión que ADR-055 sólo podía custodiar desde fuera.

## Contexto

`docs/SECURITY.md` §10 dice, desde la fase de arquitectura, que las respuestas a preguntas marcadas
como personales viven en el esquema `pii` y **nunca** en `app.answer`. Las tres fichas oficiales de
Visión Ambiental piden nombre, C. I. o RUC, teléfono y dirección domiciliaria —trece preguntas
marcadas `PERSONAL` entre las tres—, y el producto las escribía en `app.survey_answer` como
cualquier otra respuesta. **La marca era una etiqueta y no un destino**, que es TD-137 entera.

ADR-055 cerró la puerta por la que se entraba: una campaña sobre un cuestionario con preguntas
personales no se activa fuera de `DEMO_SIMULATION`. Es una negativa honesta y no es el destino. Esta
decisión construye el destino.

## Decisión

**Una respuesta a una pregunta personal se parte en dos. El cascarón queda en `app`; el valor vive
en `pii.survey_answer_value`, detrás de `app.pii_access`.**

La fila de `app.survey_answer` conserva el id, la pregunta y la ficha, con **todas** sus columnas de
valor en NULL; el valor es una fila de la tabla protegida, con la misma clave.

### Por qué partir y no mover

Porque *«este hogar contestó la pregunta 7»* y *«esto es lo que contestó»* son dos hechos con dos
lectores distintos. Mover la fila entera haría que, para cualquiera sin `pii.read`, una pregunta
personal fuese **indistinguible de una pregunta sin contestar**: un contador diría 11 donde hay 12,
un denominador cambiaría según quién mira, y el tablero mostraría una ficha incompleta que está
completa. Eso es una cifra *falsa*, no una cifra *reservada* — exactamente el fallo que TD-045
describe para los recuentos de campo y que la migración 0059 tuvo que arreglar.

Partida, la cuenta la da el cascarón y el valor lo da el permiso.

### Por qué un esquema y no una columna

Porque contra un esquema se puede escribir un `GRANT`, y contra una columna sólo una convención. Lo
que se busca es un límite que vean el operador, el volcado, la copia de seguridad, el soporte y un
futuro rol de analítica: `pii` es un sitio donde negar. `app.survey_answer.text_value_personal`
habría sido una costumbre.

Y **no hay `ALTER DEFAULT PRIVILEGES IN SCHEMA pii`**. La migración 0002 los puso para `app` y
`auth`, que es por lo que `SECURITY.md` §10d anota que un `GRANT` más estrecho al lado no cambia
nada y sólo un `REVOKE` explícito lo hace. Aquí no hay nada que revocar, porque una tabla nueva en
este esquema no llega con permisos: cada una los recibirá a mano, mirándola.

### Quién lee el valor

La política pide dos cosas más allá de inquilino, proyecto y acceso al proyecto:

1. **que la ficha sea visible**, que bajo la política de `app.survey_instance` ya significa *mía, o
   leo las respuestas de este proyecto* (SECURITY.md §10b);
2. y después, **o que la captura sea del propio técnico, o `pii.read`**.

El técnico que hizo la entrevista relee su propio borrador con nombre y teléfono, porque los
escribió él y no puede continuar una ficha a ciegas. Un `REVIEWER` lee lo que contestó el hogar y
**no quién es**: tiene `field.responses.read` y no tiene `pii.read`, y hasta hoy esa distinción no
tenía dónde vivir porque el nombre estaba al lado de todas las demás respuestas.

La autorización en la lectura **es el `left join`**. `loadInstanceAnswers` une las dos tablas y
coalesce las columnas; cuando quien pregunta no puede leer el valor, la unión no encuentra fila y la
respuesta sencillamente no está en el mapa. Nada se filtra en TypeScript y nada se borra después: un
modelo de lectura que olvidó comprobar un permiso no es un modelo de lectura que enseñó un nombre.

### Que la tabla general no vuelva a contenerlo

El ruteo está en el camino de escritura, en una función, que es su sitio. El disparador
`survey_answer_personal_value_elsewhere` es la razón de que no se pueda olvidar: un llamador nuevo,
un script de reparación, un sembrador o una carga masiva futura que escriba un valor personal en
`app.survey_answer` es rechazado por la base de datos, y no descubierto por quien lea un volcado.

**Niega; no mueve el valor por su cuenta.** Un disparador que ruteara en nombre de quien llama haría
que la tabla general pareciera correcta mientras esconde que algo escribe donde no debe, y el
siguiente que añadiera un camino de escritura no se enteraría nunca.

### Una pregunta personal de opción múltiple se niega

`app.survey_answer_option` guarda lo que eligió una respuesta `MULTI_CHOICE` y **no tiene
contraparte protegida**. No existe ninguna pregunta personal de ese tipo —las trece de las fichas
oficiales son texto corto— y construir una segunda tabla protegida para algo que nadie podría probar
contra una ficha real sería inventar un destino en lugar de darlo. Así que se niega, en el dominio y
otra vez en la base, y la negativa nombra el hueco. Capturar una pregunta así falla en el momento en
que se intenta, en vez de escribir las selecciones de una pregunta personal en la tabla general
mientras el camino de valor único parece protegido.

### Lo que la partición arregla sin tocarlo

**Una respuesta personal no llega a un modelo.** La cola de codificación lee
`app.survey_answer.text_value` para texto corto y largo, y una respuesta personal no tiene ninguno:
un nombre, una cédula y un teléfono quedan fuera de la cola **por construcción**, y lo que está
fuera de la cola no se clasifica ni sale hacia un proveedor (SECURITY.md §10c). No es una regla que
haya que recordar; es una consecuencia de dónde está el dato, y una prueba la afirma.

**El informe no tabula una pregunta personal.** Una distribución de nombres o de cédulas no es un
hallazgo que publique un capítulo social, y además contar `app.survey_answer` daría *contestadas:
12, opciones: ninguna* — una cifra equivocada en vez de una reservada. La consulta del snapshot
acota a `sensitivity = 'NON_PERSONAL'` y dice por qué.

## Lo que esta decisión NO hace

- **No abre las entrevistas identificables.** ADR-055 sigue en pie y su negativa sigue siendo la
  misma: el destino es condición **necesaria y no suficiente**. Lo que falta es la revisión de
  privacidad, legal y de encargados de `SECURITY.md` §10a, que es una decisión de personas. El
  mensaje de la puerta ya no dice «no hay destino»; dice qué falta de verdad.
- **No distingue en pantalla «reservado» de «sin contestar».** El cascarón existe, así que el dato
  para distinguirlos está; la superficie todavía no lo usa, y una respuesta personal que un revisor
  no puede leer se le presenta como ausente. Es menos malo que lo contrario —no inventa un valor— y
  es deuda, no diseño (TD-183).
- **No toca las encuestas sueltas ni los predios temporales.** Su dominio y su contrato v4 siguen
  admitiendo sólo `DEMO_SIMULATION`, que es otra mitad de TD-137 y otra decisión.
- **No borra ni reclasifica nada.** La migración mueve lo que encuentre —cero filas en todos los
  entornos que este repositorio controla, porque ADR-055 impidió que existieran— y deja el cascarón.
  Ninguna pregunta personal se reclasifica como general para franquear nada.
- **No firma ninguna aceptación.** `PRODUCTION_PRIVACY_CHECKLIST.md` recibe el estado real de esta
  pieza y sus respuestas legales siguen siendo **OWNER / LEGAL REVIEW REQUIRED**.

## Consecuencias

- Migración **0083**: esquema `pii`, tabla `pii.survey_answer_value` con FORCE RLS, dos políticas,
  `app.can_read_personal_answers()`, dos disparadores y el traslado de lo que hubiera.
- `app.pii_access` pasa a ser una variable de transacción real, puesta desde `pii.read` en
  `withFieldContext`, en la forma de las cinco que ya había.
- El catálogo de capacidades no cambia. Ningún permiso nuevo: `pii.read` existía y ahora abre algo.
- El esquema `vec` sigue sin crearse (ADR-021) y `eia_portal` sigue sin recibir nada (ADR-027).
