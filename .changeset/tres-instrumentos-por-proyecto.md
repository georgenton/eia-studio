---
"@eia/application": minor
"@eia/domain": minor
"@eia/field-sync-contract": minor
"@eia/i18n": minor
"@eia/db": minor
"@eia/web": minor
"@eia/field": minor
---

Una campaña vigente por instrumento, en lugar de una por proyecto

El estudio usa tres fichas entregadas y un proyecto podía activar una, así que dos cuestionarios
publicados no llegaban a ningún teléfono. La regla se estrecha: una campaña ACTIVE por cuestionario
y proyecto, sostenida por un disparador (migración 0065), por el dominio y por el cerrojo que la
aplicación ya tomaba.

El Field Pack lleva `surveyWorks` y el pull `surveyChangesList`, ambos sólo para quien declara
`supports.multiInstrument`; los campos en singular siguen llevando **la primera** ficha por fecha de
activación, de modo que un APK instalado conserva la que ya tenía. La revocación se calcula sobre la
unión de las campañas vigentes. El teléfono guarda la ficha de cada asignación (migración local 8) y
agrupa *Mi trabajo* por ficha; el tablero de asignaciones tiene selector de instrumento y el Centro
de control dibuja un avance por instrumento, nunca uno sumado.
