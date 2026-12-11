---
"@eia/domain": minor
"@eia/application": minor
"@eia/db": minor
"@eia/i18n": minor
"@eia/web": minor
---

Una autorización es una fila sobre una persona y un operativo (ADR-043).

Coordinación puede autorizar a una persona concreta —un *Gestor de información*, por ejemplo— a
levantar fichas en un operativo determinado, durante un plazo, con las fichas nombradas una por
una. Tres tablas en `app` (migración 0067), todas de sólo inserción por `REVOKE UPDATE, DELETE` **y**
disparador: el permiso se concede en una fila, se retira en otra, y ninguna reescribe la anterior.

El *operativo* tiene dos clases, y exactamente una por fila. La primera es la campaña, el concepto
que el producto ya llama así en pantalla. La segunda no tiene fila que señalar: desde la migración
0066 una respuesta puede colgar de una captura suelta —una entrevista de asamblea levantada antes de
que llegue la cartografía, sin campaña, sin predio, sin geometría y sin asignación—, así que para
ésa el operativo es una **jornada que coordinación nombra en palabras**. Una etiqueta y no una
referencia, por la misma razón que 0066 no inventa un predio: crear una campaña para sostener el
puntero mostraría un operativo que nadie abrió.

Lo que impide un permiso permanente no es el puntero, es la ventana: `valid_until` no admite nulo y
ninguna autorización queda abierta.

Una asamblea sigue sin ser un operativo: seguir encargado de una convocatoria no tiene nada que ver
con poder levantar una ficha ni con ser candidato para las asignaciones prediales ordinarias.

**No cambia los permisos de ningún rol.** `field.capture.authorized` es una clave que **ningún rol
tiene**: llega al contexto sólo cuando hay una fila viva que nombra a la persona, el operativo y la
versión del cuestionario, y una prueba recorre todos los roles y falla si alguno la recoge. Alcanza
dos cosas y nada más: la captura de las asignaciones propias y la fotografía de la visita propia en
el espacio `field-media`. No da acceso a las respuestas ni a las fotografías de otras personas.

El ayudante `app.has_capture_authorization(p_tenant, p_project, p_campaign, p_survey_version)` es el
contrato que las políticas consultan: cuatro identificadores, un booleano, ningún contenido.
`p_campaign` admite nulo y el nulo **no es un comodín**: significa *el operativo que no tiene
campaña* y sólo responde por una jornada. Una revocación surte efecto en el momento en que la fila
existe, incluso para una transacción de captura que ya estaba abierta.

El camino de captura **todavía no la consulta**: esta entrega registra la decisión y permite
comprobarla, y no amplía lo que nadie puede hacer hoy (TD-152).
