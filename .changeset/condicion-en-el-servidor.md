---
"@eia/application": patch
"@eia/field": patch
---

El servidor aplica la condición que el dispositivo aplicó, y un teléfono distingue de quién es
el trabajo que guarda.

`questionsFor` reconstruía las definiciones de preguntas a mano y dejaba fuera `appliesWhen`,
`constraints`, `catalog` y `countsAsEvaluation`, de modo que el servidor ejecutaba
`reviewSubmission` —la misma función que la ficha y el navegador— sobre una definición sin la
condición. Una pregunta condicional seguía siendo obligatoria, y una ficha que el dispositivo daba
por completa se rechazaba con `these required questions have no answer`, nombrando la pregunta que
el producto acababa de declarar no aplicable. El técnico no podía resolverlo desde el teléfono.

Y una sesión nueva en un teléfono que ya guarda trabajo descargado de otro técnico ya no abre ese
trabajo: la aplicación compara el propietario local con quien inicia sesión y ofrece el traspaso.
