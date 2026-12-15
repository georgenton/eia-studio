---
"@eia/web": patch
---

Quien reúne análisis social y trabajo de campo vuelve a tener entrada a sus propios predios

`/field` elegía su vista con un `if`: con `field.read` el resumen de campañas, y sólo sin ese permiso
se caía a *Mi trabajo*. Era exacto mientras ningún rol tuviera los dos. `SOCIAL_FIELD_SPECIALIST` los
tiene, así que a esa persona se le entregaba el resumen del coordinador y no le quedaba ninguna forma
de abrir los predios que sí son suyos.

Ahora hay una subruta *Mi trabajo* junto a *Asignación de predios*, ofrecida exactamente a quien tiene
`field.assignments.read_own`. `/field` no cambia: un técnico sigue aterrizando en su propio trabajo sin
un clic de más, y un coordinador —que no tiene ese permiso— no ve el enlace.
