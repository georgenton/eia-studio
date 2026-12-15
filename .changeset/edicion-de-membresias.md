---
"@eia/application": minor
"@eia/domain": patch
"@eia/i18n": patch
"@eia/web": minor
---

*Preparar proyecto → Equipo* permite **corregir el papel** de alguien que ya está en el proyecto, no
sólo añadir a quien no estaba. Una persona tiene un papel y el índice único lo garantiza, así que
corregirlo actualiza la fila: mismo permiso que añadir (`project.members.manage`), auditoría con el
papel anterior y el nuevo, y **nadie se cambia a sí mismo** —la misma regla que la autorización de
captura ya aplica—. Cierra también TD-138 con evidencia: tres campañas vigentes a la vez y tres
fichas por predio funcionan hoy, sin protocolo nuevo.
