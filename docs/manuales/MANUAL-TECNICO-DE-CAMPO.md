# EIA Field — manual del técnico de campo

> **Versión del manual**: 14 de diciembre de 2026
> **Aplicación probada**: EIA Field Pruebas 1.1.0 · código 17 · paquete `ec.eiastudio.field`
> **Entorno**: STAGING · Entorno de pruebas
> **Probado en**: Android 17, emulador `EIA_Aislado`, 14 dic 2026
>
> Los nombres de los botones de este manual son los que aparecen en esa versión. Si tu teléfono
> muestra otros, avisa antes de salir: estás con otra versión.

---

## Antes de salir — con señal, y sin prisa

Esto se hace **una vez al día, antes de irte**, y en un sitio con señal. Lo que no descargues aquí
no lo vas a tener allá.

1. **Abre EIA Field.** Arriba dice el entorno: `STAGING · Entorno de pruebas` o el de producción.
   Si dice otra cosa de la que te indicaron, para y pregunta.
2. **Entra con tu correo institucional y tu contraseña.** Sólo hace falta una vez: después el
   teléfono te recuerda.
3. Toca **Actualizar trabajo asignado**.
4. Si tienes trabajo en más de una vía, aparece **Elegir vía**. Toca la que te toca hoy y luego
   **Trabajar en esta vía**.
5. Mira la pantalla **Mi trabajo**. Debe decir **Con conexión** y listar tus predios. En cada
   predio verás algo como **○ 3 disponibles** y, debajo, sus fichas numeradas.
6. Entra en **Ajustes** y comprueba dos líneas:
   - **Pendientes de sincronizar: 0**
   - **Trabajo descargado: …· vigente** — esa fecha es **hasta cuándo** puedes trabajar sin señal.
     Si queda menos de un día, la aplicación te avisa: vuelve a conectarte antes de salir.

> **Si no descargas el trabajo, no hay trabajo.** El teléfono no adivina los predios.

---

## Durante el día — sin señal

Todo esto funciona con el teléfono en modo avión, sin datos y sin wifi. Está probado así.

### Abrir la aplicación sin señal

Ábrela normal. Arriba dirá **Sin conexión** en vez de **Con conexión**, y tu trabajo estará ahí.
**No te va a pedir la contraseña otra vez**, ni aunque cierres la aplicación o apagues y enciendas
el teléfono.

Si alguna vez te pide entrar estando sin señal, **no escribas la contraseña a ciegas**: anótalo y
avisa. Eso sería un defecto, no algo normal.

### Levantar una ficha de un predio

1. En **Mi trabajo**, toca el predio.
2. Toca **Ocultar fichas / Ver fichas** para desplegar las tres fichas del predio.
3. En la ficha que toque, toca **▶ Iniciar**.
4. Lee la cabecera: el título de la ficha tal como lo entregó la consultoría, su versión y cuántas
   preguntas tiene.
5. Toca **Iniciar visita**. La primera vez el teléfono te pedirá permiso de ubicación: elige
   **Mientras se usa la aplicación**. Si no hay GPS no pasa nada — se registra que no lo hubo, y
   nunca se inventa una posición.
6. Responde. Avanzas con **Apartado siguiente** y vuelves con **Apartado anterior**.
7. **Guardar borrador** cada tanto. Sale _Borrador guardado en el dispositivo._
8. Cuando la ficha esté completa, **Enviar en el dispositivo**. Eso la cierra aquí; se manda cuando
   haya señal.

> Una ficha enviada **no se edita**. Si después aparece un error, la coordinación pide una
> revisita: te llegará como trabajo nuevo, con el motivo escrito y **sin** las respuestas de antes.

### Fotografías

- Se toman **con la cámara de la aplicación**, no desde la galería.
- Se guardan en el teléfono al tomarlas y se envían cuando hay señal.
- **El archivo local no se borra hasta que el servidor confirma esa fotografía.** Si te quedas sin
  señal tres días, las fotos siguen ahí.
- Tipos: **Predio**, **Afectación**, **Acceso**. No hay un tipo para documentos ni para firmas, y
  es a propósito: **no fotografíes cédulas, firmas ni documentos de identidad.**

### Una casa que no está en la cartografía

Pasa, y tiene solución. **No inventes un número de predio.**

1. En la ficha o en **Mi trabajo**, toca **Ubicar predio**.
2. Declara un **predio temporal**: queda con un folio propio (algo como `TMP-…`) y lo que sepas del
   sitio.
3. Levanta la entrevista contra ese folio.

Cartografía decide después a qué predio corresponde, y **cuando lo decida tus entrevistas pasan
solas a ese predio**. Tú no tienes que volver a ubicarlas.

### Una entrevista antes de que exista el predio

1. En **Mi trabajo**, baja hasta **ENCUESTAS SUELTAS**.
2. Toca **Nueva encuesta sin predio**.
3. Elige una de las tres fichas publicadas.
4. Escribe lo que sepas en **LUGAR DE REFERENCIA**, **COMUNIDAD CONVOCADA**, **VÍA QUE ALGUIEN
   INDICÓ** y **OBSERVACIONES**. Todo es opcional.
5. Toca **Abrir la entrevista**.

Queda con un folio propio (algo como `E-HHCFEKQB`) y la marca **Sin predio asignado todavía**.
Escribir el nombre de una vía ahí **no crea la vía**: es una anotación para quien la vincule luego.

---

## Al recuperar señal

1. Toca **Sincronizar ahora**. El número entre paréntesis es lo que falta por mandar.
2. Espera a que el contador baje. Si algo falla, la pantalla lo dice en palabras; **nada se
   pierde**.
3. Abre el **Centro de sincronización** para ver las dos cuentas:
   - lo que **este teléfono** todavía tiene sin cerrar — en cola, en borrador o esperando a una
     persona;
   - lo que el **servidor** confirmó haber recibido.

   Son dos cuentas distintas y no se mezclan. Un **borrador** cuenta como «sin cerrar» aunque el
   servidor ya lo tenga: está guardado, pero todavía no lo has enviado.

> **Si en el servidor se borra algo, tu teléfono no se borra solo.** Lo que capturaste sigue aquí.

### Cerrar sesión

**No cierres sesión con trabajo pendiente.** La aplicación te lo impide y te dice cuántos elementos
faltan: al cerrar sesión se borra lo guardado en el teléfono. Sincroniza primero.

---

## Hoja de salida y regreso

Recórtala o fotografíala.

**Antes de salir (con señal)**

- [ ] Entorno correcto en la pantalla de entrada
- [ ] **Actualizar trabajo asignado** hecho
- [ ] Vía correcta elegida
- [ ] Predios del día visibles en **Mi trabajo**
- [ ] Ajustes: **Pendientes de sincronizar: 0**
- [ ] Ajustes: **Trabajo descargado … vigente** con más de un día por delante
- [ ] Batería y cargador

**Al regresar (con señal)**

- [ ] **Sincronizar ahora** hasta que el contador llegue a 0
- [ ] Centro de sincronización sin órdenes pendientes
- [ ] Fotografías enviadas (si queda alguna, **no borres nada**: avisa)
- [ ] Borradores sin enviar: decidir si se envían hoy
- [ ] Predios temporales y encuestas sueltas levantadas: avisar a coordinación

---

## Qué hacer si…

| Pasa esto                                       | Haz esto                                                      |
| ----------------------------------------------- | ------------------------------------------------------------- |
| La aplicación pide contraseña estando sin señal | No la escribas. Anota la hora y avisa.                        |
| Dice que el trabajo descargado venció           | Conéctate y toca **Actualizar trabajo asignado**.             |
| Una ficha dice _requiere revisión_              | Tus respuestas están ahí. Avisa a coordinación; no la borres. |
| No sincroniza y da un error                     | Léelo: lo que dice es lo que pasa. Nada se pierde esperando.  |
| Se te acabó la batería a media ficha            | El borrador se guarda en el teléfono. Al encender sigue ahí.  |
