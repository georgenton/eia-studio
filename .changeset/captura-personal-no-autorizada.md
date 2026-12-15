---
"@eia/domain": minor
"@eia/application": minor
---

Una campaña cuyo cuestionario lleva preguntas marcadas como personales sólo se activa en régimen
`DEMO_SIMULATION`, en los dos caminos que llevan a ACTIVE. Hasta ahora nada en el código lo impedía
y el régimen por defecto de una campaña nueva es `LIVE_OPERATIONAL` (ADR-055, TD-137).
