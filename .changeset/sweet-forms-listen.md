---
"@eia/domain": patch
"@eia/application": patch
"@eia/db": patch
"@eia/i18n": patch
"@eia/web": patch
"@eia/field": patch
---

Defectos de forma y validación de las tres fichas oficiales (D1–D19).

Lo tecleado en un número que la pregunta no puede leer se guarda y vuelve (migración 0074), un solo
número fuera de tipo deja de tumbar el borrador entero, un cambio de provincia avisa al momento,
los grupos de opciones anuncian su estado, un teléfono recibe el teclado que su validador admite,
una pregunta que deja de aplicar ya no se mide, una selección única se puede desmarcar y el resumen
de Android dice en qué otros apartados hay problemas. `format: "chainage"` pasa a comprobar la
notación de abscisa, que es la única regla nueva. Ninguna versión publicada cambió.
