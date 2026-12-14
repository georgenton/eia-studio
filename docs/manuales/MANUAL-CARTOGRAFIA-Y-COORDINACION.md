# EIA Studio — manual de cartografía y coordinación de campo

> **Versión del manual**: 14 de diciembre de 2026
> **Probado contra**: staging (`eia-staging.syntavera.dev`), navegador de escritorio
> **Rol**: _Coordinación de campo y cartografía_ (`FIELD_GIS_COORDINATOR`)
>
> Los nombres de los botones son los de esa versión. Si la pantalla dice otra cosa, avisa antes de
> usarla con datos reales.

---

## Qué puede y qué no puede este rol

| Puede                                      | No puede                          |
| ------------------------------------------ | --------------------------------- |
| Cargar y corregir la cartografía entregada | Leer las respuestas de un hogar   |
| Repartir predios y cambiar de responsable  | Ver datos personales              |
| Resolver predios temporales                | Publicar al portal del cliente    |
| Vincular encuestas sueltas a su destino    | Decidir hallazgos de consistencia |
| Pedir que una ficha se vuelva a levantar   | Cambiar módulos del proyecto      |

Esa lista no es una descripción: es exactamente lo que el servidor permite. Si intentas algo que
no está aquí, la pantalla dice en palabras qué permiso falta y quién lo tiene.

**Lo que no se ve, y es a propósito.** En _Encuestas por vincular_ leerás **Respuestas: no
incluidas en tu rol**. No es un error ni un cero: la base de datos no te las entrega. Ubicar una
entrevista no exige leerla.

---

## 1. Entrar y elegir el proyecto

1. Abre `https://eia-staging.syntavera.dev` (o la dirección de producción que te den).
2. Entra con tu correo institucional.
3. En **Portafolio**, abre el proyecto.
4. La barra izquierda tiene, en el orden en que se trabaja: **Centro de control · Cartografía y
   predios · Trabajo de campo · Análisis social · Control de consistencia · Documentos · Plan de
   Manejo · Informes**.

---

## 2. Cargar la cartografía entregada

La cartografía entra **por etapas** y nada se sobrescribe sin que lo veas antes.

1. **Cartografía y predios**.
2. Elige el archivo de la entrega (GeoJSON).
3. Lee la **vista previa antes de aplicar**. Clasifica cada predio en:
   - **se mantiene** — igual que en la entrega anterior;
   - **cambió la geometría** — el mismo predio, otro polígono;
   - **cambió el código** — el mismo terreno con otro número;
   - **nuevo** — no estaba antes;
   - **ambiguo** — el producto **no decide**: lo señala para que lo mires.
4. Si algo sale ambiguo, resuélvelo tú. **Ni el parecido geométrico ni la igualdad de códigos
   deciden por sí solos** a qué predio corresponde cada cosa.
5. Aplica. La carga es **atómica**: entra entera o no entra.
6. Repetir la misma entrega **no duplica nada**.

**Archivos grandes.** Si la pantalla dice que el archivo es demasiado grande, se carga con la
herramienta del operador. Avisa; no trocees el archivo por tu cuenta.

**El trabajo ya hecho se conserva.** Volver a cargar la cartografía no borra asignaciones, ni
visitas, ni fotografías, ni borradores.

---

## 3. Repartir el trabajo del día

Se reparte **por predio**, no por ficha: una persona se lleva el predio con sus tres fichas.

1. **Trabajo de campo** → **Predios y fichas**.
2. Busca el predio (por código, sector o abscisa).
3. **Asignar técnico** → **Elegir técnico** → revisa **Fichas que se habilitarán** →
   **Asignar las encuestas**.
4. La confirmación dice cuántos predios y cuántas encuestas quedaron habilitados y para quién.

**Si el predio ya tiene responsable**, la pantalla lo dice y **no cambia nada**: cambiar de
responsable es una decisión aparte.

- **Cambiar de responsable** — mueve el predio completo a otra persona.
- **Dejar sin responsable** — lo devuelve a la bolsa común.

**Un predio con trabajo ya capturado no se reasigna en silencio**: la pantalla explica por qué se
niega. Eso es correcto — mover un predio con respuestas dentro dejaría trabajo huérfano.

---

## 4. Predios temporales: la casa que no está en el plano

Cuando un técnico encuentra una casa que la cartografía no tiene, declara un **predio temporal**
con un folio propio. **Eso no crea un predio** y no cambia el total de predios oficiales.

1. **Trabajo de campo** → **Predios temporales por revisar**.
2. Abre el folio. Verás lo que el técnico anotó: **Lugar referido**, **Comunidad**, **Vía anotada
   en campo**, **Referencia de vecindad**, **Nota de campo**, **Posición del técnico** (o _Sin
   posición registrada_) y **Encuestas asociadas**.
3. **Resolver este predio temporal**:
   - **Corresponde a un predio existente** → elige el predio en **Predio al que corresponde**;
   - **Llegará en la próxima cartografía**;
   - **No procede**.
4. Escribe **Por qué** (mínimo 12 caracteres). Queda en el historial con tu nombre, para siempre.
5. **Registrar decisión**.

**Lo que pasa al resolverlo con un predio:** las entrevistas que colgaban del folio **quedan
vinculadas a ese predio en el mismo momento**, y la pantalla te dice cuántas. No hay que volver a
ubicarlas una por una.

Cambiar de opinión es **otra decisión**, no una corrección de la anterior: las dos quedan.

---

## 5. Encuestas levantadas sin predio

1. **Trabajo de campo** → **Encuestas por vincular**.
2. Las no vinculadas salen primero. De cada una verás **Folio**, **Ficha**, **Levantada por**,
   **Día de la entrevista**, **Lugar referido**, **Comunidad convocada** y **Vía anotada en campo**.
3. **Abrir** → elige el destino: una **vía**, un **predio** o un **predio temporal**.
4. Escribe la razón. Queda con tu nombre.

**Deshacer este destino** escribe una fila nueva; la anterior conserva su autor, su fecha y su
razón. Nada se reescribe nunca.

Vincular **no** entrega la entrevista, **no** crea una visita y **no** cuenta como un domicilio
visitado. Dice dónde pertenece, nada más.

---

## 6. Pedir que una ficha se vuelva a levantar

Una ficha enviada **no se edita**. Si está mal:

1. Abre la ficha desde **Trabajo de campo**.
2. Pide la corrección con el motivo.
3. Al técnico le llega una **revisita** con el motivo y **sin** las respuestas anteriores.

El historial guarda las dos capturas; los conteos del estudio cuentan una sola.

---

## 7. Qué mirar antes de que salga la brigada

- [ ] Cartografía de la etapa correcta cargada y sin ambigüedades pendientes
- [ ] Cada técnico con sus predios asignados
- [ ] Ningún predio del día **Sin responsable asignado**
- [ ] Predios temporales de ayer resueltos
- [ ] Encuestas sueltas de ayer vinculadas
- [ ] Cada técnico ha hecho **Actualizar trabajo asignado** con señal

---

## Si algo se niega

La pantalla dice **qué** permiso falta y **quién** lo tiene. Un ejemplo real: si tu rol no pudiera
cargar cartografía, el texto nombra «geometry.import» y dice quién sí lo tiene. No es un fallo:
es el producto diciendo dónde está el límite.
