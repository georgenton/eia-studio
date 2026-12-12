---
"@eia/web": minor
"@eia/application": minor
"@eia/i18n": minor
---

Las fichas oficiales entregadas se cargan desde *Preparar proyecto › Formularios*: previsualización
sin escribir, una sola acción ofrecida y una aprobación que la ata, y publicación sólo con esa
aprobación y con `field.instruments.publish` (ADR-048).

La aprobación nombra la operación completa —organización, proyecto, documentos y su orden, la
acción, la especificación entregada, el archivo y el SHA-256 completo de cada hoja, y el estado del
proyecto que se leyó— y se vuelve a derivar dentro de la transacción de escritura, después de tomar
el candado del proyecto. La huella de la entrega sigue existiendo aparte, nombrando sólo las
definiciones.

Cualquier conflicto no autorizado rechaza la corrida completa antes de escribir nada; un borrador
abierto que la carga no escribió bloquea ese instrumento en vez de ser reutilizado, reemplazado y
publicado; las tres fichas se escriben en una sola transacción; y el selector coteja el contenido de
lo que ofrece en lugar de contar versiones, con hallazgos traducidos en lugar de frases en inglés.
