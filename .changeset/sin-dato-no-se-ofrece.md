---
"@eia/application": patch
---

Un marcador de la cartografía se lee, pero no se ofrece para rellenar un campo.

La entrega de San Pablo dice `SIN DATO` en un predio. ADR-062 conserva esa palabra porque es la de
la consultoría, y el técnico tiene que poder leerla; lo que no debe poder hacer es pulsar *Usar este
nombre* y escribirla como nombre del informante, que convierte una ausencia declarada en una
respuesta.

Se usa la forma que el contrato ya tenía —`suggestsQuestionCodes` vacío significa *muéstralo como
contexto y no lo ofrezcas en ninguna pregunta*—, así que no cambia ninguna clave, ni la versión del
protocolo, ni lo que un binario instalado sabe parsear: la APK pública recibe la corrección en su
siguiente sincronización.

La comparación es exacta y no por subcadena. La razón es concreta: la entrega real trae un apellido
con las letras `NO ` dentro, y un `contains` suprimía la oferta de un propietario auténtico.
