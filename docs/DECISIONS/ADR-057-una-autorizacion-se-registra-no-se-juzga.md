# ADR-057 — Una autorización se registra, no se juzga

- Estado: **Aceptada** (15 de diciembre de 2026; la propuesta del mismo día entregó la regla pura, esta revisión construye su destino)
- Fecha: 15 de diciembre de 2026
- Relacionados: ADR-043 (una autorización es una fila sobre una persona y una operación),
  ADR-055 (una campaña identificable no se activa), ADR-056 (el dato personal tiene dónde ir),
  ADR-019 (las reglas calculan, la IA propone, una persona valida), `docs/SECURITY.md` §10a y §10c,
  `docs/PRODUCTION_PRIVACY_CHECKLIST.md`, TD-141, TD-188.
- **No** añade ninguna clave al catálogo de capacidades, **no** cambia el conjunto de permisos de
  ningún rol y **no** construye ningún sistema de firmas.
- Lo que entrega: la regla pura, **la tabla que guarda la fila** (migración 0084), su RLS, su
  revocación, los tres casos de uso y la lectura de la autorización vigente conectada a las cuatro
  puertas. TD-188 queda **cerrada**.
- Lo que deja sin construir, a propósito y registrado: el Paquete de Campo todavía no lleva el
  régimen del proyecto, así que una aplicación construida antes que la autorización no puede
  capturar en un proyecto autorizado (TD-189, §5).

## Contexto

ADR-055 cerró una puerta correcta: una campaña sobre un cuestionario con preguntas personales sólo
se activa como `DEMO_SIMULATION`. ADR-056 construyó el destino del dato
(`pii.survey_answer_value`), que es condición necesaria y no suficiente. La puerta de ADR-055 sigue
cerrada porque la revisión de privacidad, legal y de encargados de SECURITY.md §10a no ha ocurrido.

El problema no es que esté cerrada. Es que **no había forma de abrirla**. `assertPersonalCaptureAllowed`
no consultaba nada: el día que esa revisión diga que sí, el único movimiento posible habría sido
**editar la comprobación fuera del código** mientras una brigada sale a campo — es decir, retirar un
control en el momento de mayor presión y sin dejar rastro de quién lo decidió.

Una puerta sin cerradura no es una puerta: es una pared que alguien va a tirar.

## Decisión

Existe una **autorización registrada**, por proyecto, que nombra los **regímenes** que cubre y su
**vigencia**. `assertPersonalCaptureAllowed` la recibe como entrada. Si la autorización cubre el
régimen de la captura y no ha caducado, permite; **en cualquier otro caso niega exactamente como
antes**, con el mismo error.

### Lo que esta autorización afirma, y lo que no

Afirma: *alguien con un permiso de la organización registró esta referencia*. La referencia apunta a
una decisión tomada **fuera de este sistema** — un acta, una minuta, un anexo contractual.

No afirma, y el producto no puede afirmarlo: que la revisión ocurrió, que fue competente, que su
alcance es lícito, que hay consentimiento, ni que este proyecto cumple. El mensaje de la negativa
está probado contra ese vocabulario: no contiene *cumple*, *conforme*, *approved* ni *complies*.

### Por qué no hay flujo de aprobación

Nadie pulsa *aprobar*. No hay estado pendiente, ni segunda parte, ni firma, ni casilla de
conformidad. Una fila que pareciera una conclusión jurídica es exactamente el artefacto que ADR-019
y §10a existen para impedir: dentro de seis meses alguien la citaría como prueba de que la
consultora estaba autorizada, y lo único que probaría es que alguien escribió en un formulario.

### Por qué una fila y no una clave de configuración

El primer intento de esta propuesta la puso en `project_configuration`, y **ADR-043 ya lo había
descartado** para esta misma clase de valor: *«una clave de configuración que lo decidiera sería un
interruptor de función en el lugar que corresponde a un permiso»*. El razonamiento no se debilita
porque la pregunta sea sobre el dato en vez de sobre la persona: es el mismo error en otra columna.
Además, `project.configure` lo tiene un COORDINATOR **en su propio proyecto**, lo que haría que el
sujeto de la decisión fuese su autor.

### Por qué tampoco `app.capture_authorization`

Esa tabla (ADR-043, migración 0067) responde *¿puede esta persona capturar este cuestionario en esta
operación?* — un sujeto, una operación. Ésta responde *¿puede capturarse dato personal identificado
en este proyecto, en absoluto?*, que no tiene sujeto ni operación. Meterla allí exigiría una fila con
sujeto nulo que significara *cualquiera*, y eso contradice la frase que da nombre a aquel ADR.

### Quién la registra

Un permiso **de organización** (`security.manage`: OWNER y ADMIN), no uno de proyecto. Autorizar la
recogida de cédulas y direcciones domiciliarias de personas reales es una decisión de la firma. Ese
permiso ya existe y no se amplía ningún rol.

### Retirarla

Es una **fila de revocación**, como en ADR-043, no un borrado y no una bandera. Un borrado dejaría el
proyecto en la negativa sin rastro de que alguna vez estuvo autorizado, que es precisamente lo que
una revisión posterior necesita leer.

## Consecuencias

**Lo que queda demostrado hoy**, en `packages/domain/test/personal-capture-authorization.test.ts`
(11 aserciones):

- sin autorización, una campaña identificable sigue negándose;
- con la autorización del régimen, se permite;
- **la negativa sobrevive fuera del alcance**: una autorización de `LIVE_OPERATIONAL` no habilita
  `HISTORICAL_OBSERVED`;
- una autorización caducada no autoriza nada, y en el borde exacto de la caducidad niega;
- `DEMO_SIMULATION` **no puede figurar** en una autorización: una simulación no necesita permiso, y
  listarla haría creer que la autorización es lo que la permite;
- una referencia simbólica (`"ok"`, espacios) se rechaza;
- un campo que nadie declaró se rechaza en vez de ignorarse (`.strict()`);
- un valor guardado que ya no encaja cae en **sin autorización**, no en la última forma válida —
  única configuración de este producto cuyo valor por defecto es la negativa, porque aquí fallar
  cerrado y fallar seguro son la misma dirección.

**Lo que no está construido, y por qué se dice en vez de insinuarse (TD-188):** la tabla, su RLS, su
fila de revocación, el caso de uso que la escribe y el ayudante SQL. Es la misma postura que TD-152
tomó con ADR-043: *«lo que se entrega es el mecanismo y la comprobación … para que un alcance y una
vigencia reales se puedan escribir, leer y confirmar antes de que algo dependa de ellos»*. Mientras
tanto la puerta sigue exactamente donde estaba, y ninguna captura real es posible en ningún entorno.

**Nunca:** convertir una entrevista real en `DEMO_SIMULATION` para que pase. Eso no sortea la puerta,
falsifica la procedencia — invariante 4 — y deja el estudio afirmando que una persona real fue una
simulación.

## 4 · Las dos puertas dicen lo mismo

Hay **dos** sitios donde este producto decide si puede recoger un dato personal, porque hay dos
caminos a una entrevista:

- `assertPersonalCaptureAllowed`, en la activación de una campaña — una ficha con preguntas
  personales no se pone en campo;
- `assertLooseCaptureRegimeAllowed`, en una entrevista suelta — que no pertenece a ninguna campaña y
  por tanto nunca pasó por la primera.

Las dos reciben ahora la **misma** autorización y la interpretan con la misma función. No es una
comodidad: una autorización que abriera una y no la otra haría que el alcance autorizado por la
revisión de §10a dependiera de por dónde entró el técnico, y eso es justamente lo que una
autorización no decide. La revisión autoriza un **alcance**, no un camino de código.

Fuera de lo que la autorización nombra, la negativa es la de antes, palabra por palabra, y hoy —sin
ninguna autorización registrada, porque la tabla no existe— las dos puertas rechazan exactamente lo
que rechazaban ayer. Hay cuatro aserciones sobre la segunda, incluida la de la autorización
caducada.


## 5 · Lo que una captura debe declarar, y por qué el servidor rechaza en vez de corregir

La puerta de §4 rechaza **más de lo autorizado**. Falta el espejo: rechazar **menos**.

El Paquete de Campo no lleva el régimen del proyecto, de modo que una aplicación construida antes de
que existiera esta autorización declara `DEMO_SIMULATION` en cada captura suelta, que es lo único
que su contrato admitía. Aceptar esa declaración en un proyecto autorizado archivaría las respuestas
de un hogar **como simulación** — la única reetiquetación que nadie río abajo podría detectar,
porque una simulación es exactamente a lo que se parece una simulación. Las lecturas, los informes y
el portal la descartarían en silencio, y el trabajo de campo existiría sin existir.

La decisión tiene tres partes:

1. `requiredCaptureRegime(autorización, momento)` dice qué debe declarar una captura de este
   proyecto: `LIVE_OPERATIONAL` si hay una autorización en vigor que lo cubra, `DEMO_SIMULATION` si
   no. Es el espejo exacto de `authorizesPersonalCapture`, y una aserción lo comprueba recorriendo
   los mismos casos por los dos lados.
2. `looseDeclaredRegimeSchema` pasa de `z.literal("DEMO_SIMULATION")` a los dos valores. Ampliar el
   literal es **la mitad** del trabajo; sin la comprobación sería una puerta abierta.
3. El servidor **rechaza** una declaración que no coincide —
   `declared_regime_disagrees_with_project` — en vez de corregirla. Corregirla sería este producto
   decidiendo el régimen de una captura que el aparato declaró de otro modo, y el régimen es
   precisamente lo que la procedencia promete no inventar (invariante 4). Rechazar deja el trabajo
   en el teléfono, intacto, hasta que la aplicación se actualice.

No se sube `FIELD_SYNC_PROTOCOL_VERSION` a 5 en esta revisión, y la razón es concreta: los esquemas
del paquete son `.strict()`, así que un campo nuevo obliga a subir la versión, y una versión nueva
hace que el APK instalado reciba 426 y **deje de sincronizar** — incluido el aparato que hoy
sostiene las pruebas de aceptación. El campo, la subida de protocolo y la lectura en el cliente son
TD-189, y su disparador es el primer proyecto autorizado: hasta que exista uno, no hay ninguna
captura que el rechazo impida.
