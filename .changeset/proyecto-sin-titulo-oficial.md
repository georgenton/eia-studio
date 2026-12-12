---
"@eia/web": patch
---

El guion autorizado que da de alta un proyecto deja de exigir datos que el producto no exige.

`provision:pilot` crea el proyecto con `createProject` y rellena su identidad con
`updateProjectIntake` — las dos funciones que llaman *Nuevo proyecto* y *Preparar proyecto*. Ambas
aceptan desde siempre un proyecto cuyo **título oficial** y cuya **ubicación** todavía no se han
declarado, porque *Preparar proyecto* existe precisamente para que los rellene quien los sepa. El
manifiesto los exigía igualmente, de modo que un proyecto que sí se puede crear en la pantalla no
se podía crear por la vía autorizada, y las dos salidas eran esperar o **inventar un título** para
un documento que leerá un cliente.

La lista de personas puede quedar vacía por la misma razón: la titularidad de la organización ya
alcanza todos sus proyectos, y un ADMIN tiene `project.members.manage` para componer el equipo
desde el producto. Decidir aquí quién coordina sería una decisión que este guion no toma.

El esquema pasa a su propio módulo para poder comprobarlo sin ejecutar el provisionador, que carga
`.env`, abre un pool y rechaza producción al importarse.

Sin migración. Sin cambios de permisos, capacidades ni entradas al servidor.
