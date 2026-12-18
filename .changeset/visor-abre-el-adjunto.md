---
"@eia/application": patch
"@eia/i18n": patch
"@eia/field": patch
"@eia/web": patch
---

Cuatro defectos que sólo se ven abriendo las pantallas.

**El enlace *Abrir* de cada adjunto respondía 404, en todos.** Colgaba de `basePath`, que es la URL
de la encuesta, mientras la ruta privada de medios vive bajo el proyecto. Y el 404 de esa ruta es
indistinguible del que recibe quien no tiene permiso (ADR-016), así que no parecía un error sino una
denegación. Ahora cuelga de la raíz del proyecto y responde 303 a una GET firmada.

**El libro imprimía el valor almacenado**: `parcel`, `affectation`, `sketch`, `gallery`, `file`, en
inglés, en un archivo que recibe una consultoría. La regla de ADR-025 es exactamente ésa — *un valor
almacenado no se presenta; se presenta una etiqueta para él* — y el visor ya la cumplía mientras el
libro no. Una procedencia que nadie registró queda **en blanco**: escribir «cámara» por omisión
afirmaría algo que no consta.

**El mismo croquis se enumeraba dos veces**, con la misma clave de React: la fila llegaba por el
estado local y por la recarga del servidor. Quien revisa la ficha contaba dos planos donde hay uno.

**El encabezado del apartado**, textual y en los dos clientes. El teléfono decía *Croquis del
predio* mientras la web imprime *3.4 CROQUIS DEL PREDIO – ÁREA DE TERRENO Y CONSTRUCCIÓN
AFECTADOS*; un técnico que compara la pantalla con la hoja impresa busca el 3.4.
