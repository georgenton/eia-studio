---
"@eia/domain": patch
"@eia/application": patch
"@eia/field": patch
---

Una ficha se declara entregada cuando el servidor dice que la instancia está enviada

Dos defectos con la misma consecuencia: el teléfono decía *sincronizada* sobre respuestas que el
servidor no tenía.

El primero, dentro del dispositivo: `stateForOutcome` leía sólo el desenlace del comando, sin saber
de cuál era, así que un borrador aceptado ejecutaba el mismo reconocimiento que un envío y dejaba la
ficha en `SYNCED` —un estado terminal—, donde el `survey.submit` rechazado que llegaba después ya no
podía moverla. Ahora decide la declaración del servidor (`instanceStatus`), y un rechazo conserva
las respuestas, es editable y sigue contando como pendiente. La columna local `last_message`
guarda la frase del servidor para que la pantalla diga por qué.

El segundo, en el servidor: `submitSurveyInstance` contestaba *ya estaba enviada* en cuanto veía una
instancia `SUBMITTED`, **antes de mirar las respuestas que acababan de llegar**. Dos teléfonos con la
misma asignación, uno con 100 y otro con 250, y la captura del segundo desaparecía mientras su
pantalla la daba por entregada. Ahora decide el contenido: idéntico es un reintento legítimo y se
contesta como tal; distinto es otra entrevista y se devuelve un conflicto que conserva la captura en
el teléfono para que coordinación la revise. La primera entrevista aceptada no se sobrescribe nunca.
