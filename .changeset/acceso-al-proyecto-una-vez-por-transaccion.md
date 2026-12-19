---
"@eia/db": minor
---

El acceso al proyecto se resuelve una vez por transacción y no una vez por fila (ADR-061).

Toda política de tabla con proyecto lleva `app.has_project_access(tenant_id, project_id)` con las
columnas de la fila, así que la comprobación de membresía se ejecutaba una vez por cada fila de cada
tabla: 607 µs por llamada en el servidor, de modo que contar 2 276 respuestas tardaba 1 571 ms frente
a 1,2 ms sin RLS, y una campaña terminada habría pasado siempre del `statement_timeout` de 20 s.

La comprobación auténtica no cambia: se traslada intacta a `app.resolve_project_access` —misma
lectura de membresía, mismo `SECURITY DEFINER`, mismo `search_path` fijado, mismo dueño— y anota su
respuesta en un ajuste local de la transacción, con la clave del inquilino y el proyecto que acaba
de comprobar. `app.has_project_access` pasa a ser la envoltura que la lee. Ninguna política cambia.
