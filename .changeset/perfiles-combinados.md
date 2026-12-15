---
"@eia/domain": minor
"@eia/db": minor
"@eia/application": minor
"@eia/i18n": minor
---

Tres roles de proyecto combinados para las personas que tienen más de un oficio (ADR-053):
*Coordinación de proyecto y cartografía*, *Coordinación y revisión* y *Especialista social y
técnico de campo*. Cada uno es la unión calculada de roles que ya existen, no una lista nueva de
permisos. De paso, los seis predicados SQL que comparaban `pm.role = 'FIELD_TECHNICIAN'`
literalmente pasan a preguntar por `field.capture`, para que un rol combinado que captura aparezca
realmente como destinatario de trabajo.
