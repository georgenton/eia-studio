# ADR-060 · El croquis no es una fotografía de la visita

- **Estado:** Aceptada
- **Fecha:** 17 de diciembre de 2026
- **Enmienda a:** ADR-032 (*una fotografía es evidencia de una visita*), §2 y §3
- **Contexto de producto:** Producción V1 · frente B de la orden del 17 de diciembre de 2026, §4

## Contexto

La ficha de áreas afectadas gana un apartado, *3.4 CROQUIS DEL PREDIO – ÁREA DE TERRENO Y
CONSTRUCCIÓN AFECTADOS*, y la coordinación pidió que en la web y en el teléfono se pueda
**tomar una fotografía, elegir una imagen del teléfono o adjuntar un PDF**.

Las dos últimas chocan con una decisión escrita. ADR-032 §2 dice *«la cámara, nunca la
fototeca»*, y `app.config.ts` lo impone con `photosPermission: false`, de modo que el permiso de
lectura de la galería ni siquiera entra en el manifiesto de Android. La razón que dio aquel ADR
sigue en pie y conviene repetirla: **un selector sobre toda la galería es un selector sobre todo lo
demás que hay en el teléfono de una persona**, y el producto no tiene nada que hacer ahí.

Pero el croquis no es lo mismo que las otras cuatro cosas que se fotografían. El predio, la
afectación y el acceso se ven estando allí; el croquis **ya existe** en muchos predios, dibujado por
un topógrafo, firmado, escaneado, y lo que hay que adjuntar es ese plano. Obligar a fotografiar un
plano con la cámara del teléfono produce una fotografía torcida de un papel que ya estaba en PDF.

## Decisión

**La fototeca se abre para el croquis, y el producto registra cuál de las tres puertas se usó.**

1. `photosPermission` deja de ser `false` y pasa a llevar una frase que dice para qué se pide. El
   micrófono sigue en `false` y no hay ninguna razón prevista para moverlo.
2. **Las cuatro clases de fotografía de ADR-032 no cambian.** `parcel`, `affectation`, `access` y
   `other` se siguen tomando con `launchCameraAsync`, y en el teléfono no hay otra ruta hacia ellas.
   `sketch` es la quinta clase y la única que ofrece las tres puertas.
3. `field_media.source` guarda `camera`, `gallery` o `file`, y **se enseña**: el visor y las
   descargas del frente A dicen *Cámara*, *Galería* o *Archivo* en una columna propia.
4. **Sólo `camera` puede llevar posición.** Una imagen elegida y un PDF no se hicieron en el predio
   en ese momento, y darles la ubicación del teléfono al adjuntarlos sería fabricar la prueba de una
   visita que esos bytes no presencian. El teléfono **ni siquiera pregunta** dónde está cuando la
   fuente no es la cámara, y el servidor lo vuelve a imponer con el CHECK
   `field_media_only_camera_is_located` (migración 0086).

## Por qué esto no es volver atrás

ADR-032 decidió dos cosas que se suelen confundir: *qué se recoge* y *por dónde entra*. La primera
no se toca. No hay clase `document` y no hay clase `signature`: fotografiar una cédula o una hoja
firmada sigue siendo recoger dato personal identificado que la puerta de cumplimiento de
SECURITY.md §10a no ha autorizado, y el croquis es un plano de un terreno, no de una persona.

Lo que cambia es la segunda, y sólo para la clase que lo necesita. El riesgo que ADR-032 nombró —
*«un selector sobre toda la galería es un selector sobre todo lo demás»* — no desaparece porque se
enmiende un ADR; lo que lo acota es que hay **un solo sitio en la aplicación que abre la galería**,
que lo que entra por ahí queda marcado como `gallery` para siempre, y que esa marca se lee en
pantalla. Un técnico que adjunte por equivocación una fotografía personal no la convierte en prueba
de una visita: aparece como *Galería*, sin ubicación, y quien revise la ficha lo ve.

## Consecuencias

- Android pide el permiso de fototeca en las tres variantes. Quien lo niegue conserva la cámara y el
  PDF, y el cuestionario **no se pierde**: negar un permiso es una frase, no una pantalla vacía.
- `apps/field/test/build-target.test.ts` deja de afirmar `photosPermission === false` y pasa a
  afirmar que lleva una frase y que el micrófono sigue negado. La prueba que se conserva es la que
  importa: el micrófono.
- El formato lo deciden los **bytes** (`%PDF-`, la firma de JPEG, la de PNG) y no la extensión ni lo
  que declare el selector. Un HEIC de la galería se rechaza con una frase antes de subirse.
- Nada del croquis llega automáticamente al portal del cliente, a un proveedor de modelos, al corpus
  documental ni a un mapa público. Las cuatro barreras de ADR-032 §3 valen igual para la quinta
  clase, porque son consultas sin sitio donde poner una fotografía, no reglas que haya que recordar.

## Alternativas

**Sólo cámara, como estaba.** Cumple ADR-032 al pie de la letra y produce fotografías torcidas de
planos que ya estaban en PDF. El croquis entregado sería peor que el croquis existente.

**Un selector de documentos para todo, sin galería.** `expo-document-picker` también lista imágenes
en Android, así que habría una puerta a la galería *sin* el permiso que la nombra y sin la marca que
la distingue — el mismo acceso, peor contado. Se prefirió la puerta explícita.

**Una clase `document` para el croquis.** Es la que ADR-032 decidió no tener, y tenerla «sólo para
planos» la abre para cédulas al día siguiente. `sketch` nombra lo que es.
