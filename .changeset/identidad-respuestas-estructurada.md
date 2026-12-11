---
"@eia/domain": patch
---

La identidad de contenido de un conjunto de respuestas se serializa de forma estructurada, para
que ningún separador pueda escribirse dentro de una respuesta. Antes, los pares se unían con
saltos de línea y signos de igual y el texto se incrustaba tal cual, así que una respuesta larga
que contuviera un salto de línea y `código=t:` se serializaba igual que un conjunto distinto de
respuestas a preguntas distintas: las dos se juzgaban la misma entrevista. Un código de opción con
una coma tenía el mismo problema. Qué cuenta como la misma entrevista no cambia.
