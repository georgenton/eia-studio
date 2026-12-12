---
"@eia/web": minor
"@eia/application": minor
"@eia/i18n": minor
---

Las fichas oficiales entregadas se cargan desde *Preparar proyecto › Formularios*: previsualización
sin escribir, una huella que aprueba la corrida completa, y publicación sólo con esa huella y con
`field.instruments.publish`. La comparación con lo ya publicado se hace sobre el mismo esquema que
aplica la base, de modo que releer la misma entrega informa *ya está publicada* en lugar de pedir
una versión nueva (ADR-048).
