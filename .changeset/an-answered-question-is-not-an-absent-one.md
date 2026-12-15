---
"@eia/application": patch
"@eia/i18n": patch
"@eia/web": patch
"@eia/domain": patch
---

Una respuesta contestada cuyo valor no se puede leer ya no se lee como una pregunta en blanco
(TD-183). El cascarón vive en `app.survey_answer` y el valor en `pii.survey_answer_value`, así que
cuando el `left join` no encuentra nada lo que se sabe es *hay respuesta y no la puedes leer*; la
ficha lo dice. No se amplía ninguna lectura: el valor sigue siendo ilegible y la política no cambia.

Y la puerta que impide capturar datos personales identificados ahora **tiene cerradura**: ADR-057
(Propuesta) decide que una autorización es una fila que se registra y no se juzga, con los regímenes
que cubre y su vigencia, y entrega la regla pura con once aserciones — incluida la que importa, que
la negativa sobrevive fuera del alcance. La tabla no está construida y se dice (TD-188).
