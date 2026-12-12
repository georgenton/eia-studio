# Defectos de forma y validación de las tres fichas oficiales

> Diciembre de 2026. Acompaña a `docs/SURVEY_AUTHORING.md` y a la matriz privada de 174 preguntas.
> Lo que esta nota recoge es el resultado de leer las 174 preguntas publicadas pregunta por pregunta
> contra el código que las pinta, las revisa y las guarda, en los dos clientes.
>
> **Ninguno de estos cambios altera una pregunta, una opción o un mínimo.** Las versiones publicadas
> son inmutables por disparador (ADR-006) y ninguna se tocó. Lo que cambió es cómo el producto lee
> lo que una persona escribe y qué le dice cuando no lo puede leer.

## 1. La regla

Un defecto de **forma o validación** es aquel en el que el producto y su propia promesa no
coinciden: el control acepta algo que la revisión rechaza, la revisión mide algo que la pantalla no
deja corregir, o lo tecleado desaparece aunque la ficha diga que se conserva. Esos se corrigen.

Un cambio de **significado, opción, regla de negocio o mínimo** no se corrige aquí: se nombra y
espera decisión. Están en §4.

## 2. Corregidos

| # | Lo que ocurría | Qué cambió |
|---|---|---|
| D1 | *Hoy* se calculaba en UTC en los dos clientes y en el día del proyecto en el servidor, así que durante las últimas cinco horas de cada jornada el teléfono aceptaba una fecha que el servidor rechazaba | Una sola función, `civilDate(now, utcOffsetMinutes)`, en el dominio. El servidor la usa con el desfase del proyecto y el teléfono con el suyo; el atributo `max` del navegador recibe ese mismo día |
| D2 | Lo tecleado en un número ilegible vivía sólo en la pantalla: `"1,23.5"`, `"-"` y `"15,"` volvían en blanco o enderezados al reabrir, mientras la hoja promete que se conserva | `app.survey_instance.draft_edit_texts` (migración 0074), gemela de la que la captura suelta ya tenía. Se guarda tal cual, se devuelve en el detalle de la asignación, **nunca** asciende a respuesta, y el envío la borra |
| D3 | Un solo número fuera de tipo tumbaba el borrador entero, con el mensaje en inglés | `writeAnswers` distingue *guardar* de *enviar*: en un borrador recoge los códigos que no pudo leer y guarda el resto; el envío sigue rechazando. El aviso nombra las preguntas y sale del catálogo |
| D4 | Cambiar la provincia dejaba cantón y parroquia incompatibles sin avisar hasta el envío | Los dos clientes consultan `incompatibleTerritorialAnswers` al momento y nombran lo que dejó de corresponder, con la copia que ya existía y no se usaba. No se vacía nada: la eligió una persona (TD-174) |
| D5, D6 | Un grupo de opciones no declaraba agrupación ni llevaba `aria-invalid`, `aria-required` ni la ayuda de su pregunta | Los tres grupos —opción múltiple y los dos de radios— llevan ahora `role`, los tres atributos y `aria-describedby` |
| D7 | `format: "chainage"` era un formato declarado que nadie aplicaba: `2840` pasaba, que es justo lo que la instrucción impresa prohíbe | Una comprobación de notación, permisiva con los espacios y el decimal y estricta con el `+`. **Es una regla nueva: §4** |
| D8 | `phone` recibía teclado numérico puro, contra su propio validador, que admite `+`, paréntesis, guiones y espacios | `inputMode="tel"` en los dos clientes; `identifier` conserva el numérico |
| D9 | En Android la unidad y los mensajes salían en MAYÚSCULAS a 12 pt, con espaciado de titular | Una primitiva `Caption`; `Label` vuelve a ser lo que es, un encabezado de apartado |
| D10 | Una pregunta que dejaba de aplicar se seguía midiendo, y en Android no se podía corregir porque el control estaba inhabilitado | La aplicabilidad exime de toda la validación, no sólo del obligatorio. La respuesta **no** se descarta |
| D11 | Una selección única no se podía desmarcar en Android | Tocar la opción elegida la limpia |
| D12 | El resumen de Android calculaba los problemas de todos los apartados y pintaba sólo el del actual | Un índice de apartados con problemas, cada uno un salto |
| D13 | *Guardar borrador* podía fallar sin decir nada: `void saveDraft()` descartaba el rechazo | Se captura y se dice, con texto operativo acotado |
| D14 | `validateField` y `validateSubmission` no se llamaban desde ningún sitio, y el comentario de la segunda la presentaba como la puerta de envío | Retiradas, con una nota que dice qué había y por qué un control documentado que nadie ejecuta es peor que ninguno |
| D15 | Los números dentro de los mensajes salían con punto decimal en una interfaz es-EC | `reviewAnswers` recibe el idioma y formatea los parámetros numéricos |
| D16 | Un texto largo no llevaba techo en el control mientras la revisión y el servidor sí | `DEFAULT_MAX_LENGTH` en el dominio, leído por la revisión y por los dos controles (TD-175). Y los errores por pregunta que devuelve el servidor **se pintan**: antes sólo se leía la frase general |
| D17 | Tres mensajes en español literal dentro de la acción de servidor, en un producto bilingüe | Al catálogo, como el resto del fichero |
| D18 | Divergencia web / Android en la pregunta que no aplica: el navegador la dejaba escribible y el teléfono la inhabilitaba | Editable en los dos, que es lo que la copia promete y lo único que permite retirar una respuesta que sobró |
| D19 | El salto a una pregunta dependía de un `setTimeout(120)` sin alternativa: si la medida tardaba más, no pasaba nada | Se vuelve a buscar, hasta diez veces cada 60 ms; si nunca aparece, el apartado ya cambió y la pregunta sigue señalada |

## 3. No corregidos, y por qué

| # | Qué es | Por qué no |
|---|---|---|
| D20 | Un interruptor no distingue *sin responder* de *respondido No* | **Latente.** El importador de estas tres hojas no produce ninguna pregunta `BOOLEAN`. Se activará en cuanto alguien publique una desde la autoría, y entonces es un control nuevo, no una corrección |
| D21 | El número de predio de la hoja de precio comercial está escrito de dos maneras en la documentación de entrega | No es un defecto del producto. Cuál de las dos grafías es la del documento entregado lo dice el documento, que no está en este repositorio |
| D22 | La única atribución a Visión Ambiental que queda en el código no tiene respaldo documental visible | Se deja como está y se nombra aquí: retirar la frase sería borrar una decisión que alguien tomó, y reescribirla sería inventar quién la tomó |

## 4. Para tu revisión: lo que cambia una regla

**D7 — la notación de abscisa.** Dos preguntas de la hoja de afectaciones llevan
`format: "chainage"` con la instrucción impresa *«conservar la notación de abscisa y no convertirla
a un número desnudo»*. Hasta ahora ese formato no hacía nada. Ahora la revisión acepta `2+840`,
`0+000`, `12+345`, `2 + 840` y `2+840,50`, y rechaza un número sin `+` —`2840`—, `2+84`, `km 2+840`
y cualquier texto.

Es una **negativa nueva** que un técnico puede encontrar en campo. Si en el terreno se escribe de
otra manera —con *km* delante, con dos dígitos de metros, con la abscisa final en blanco— dímelo y
se ajusta el patrón; está en un solo sitio (`CHAINAGE_SHAPE`, en `packages/domain/src/field/review.ts`).

**Los mínimos 5/8/5 no se tocaron**, ni ninguna opción, ni ningún enunciado, ni la regla de
evaluación. Lo único que cambió en la validación, además de D7, es que una pregunta que **no
aplica** ya no se mide: eso convierte un envío imposible en un envío posible, nunca al revés.
