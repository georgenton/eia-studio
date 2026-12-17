---
"@eia/application": minor
"@eia/domain": minor
---

La encuesta socioeconómica entregada se carga como instrumento oficial: 128 preguntas en quince
secciones, mínimo operativo de dos (fecha y cantón) y 40 preguntas personales o sensibles.

El constructor de fichas oficiales deja de clasificar por un conjunto de cuatro categorías y pasa a
un mapa explícito de categoría a sensibilidad (`PERSONAL` / `SENSITIVE`), que **falla** ante una
categoría no declarada en vez de tratarla como dato no personal. Salud, discapacidad, etnia,
religión, opinión política, condición migratoria e ingresos del hogar quedan dentro del esquema
`pii` al guardar, sincronizar y consultar.

`MAX_QUESTIONS_PER_VERSION` pasa de 120 a 200, porque la hoja entregada pregunta 128 y partirla no
es una decisión de este producto.
