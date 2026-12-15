---
"@eia/field": minor
"@eia/i18n": patch
---

Un fallo al abrir el almacenamiento local deja de ser un callejón sin salida (ADR-054): el
intento cierra el conector que abrió, dos aperturas simultáneas son una, hay cuatro reintentos
con espera acotada y después un botón *Reintentar*. Una base que se abre sin cifrado sigue siendo
una negativa y no se reintenta. La palabra «reinstala» desaparece de las dos pantallas y de los
dos idiomas: ninguna salida que el producto ofrezca ante este error destruye trabajo local.
