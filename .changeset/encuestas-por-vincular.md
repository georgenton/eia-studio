---
"@eia/web": patch
"@eia/application": patch
"@eia/domain": patch
"@eia/i18n": patch
---

Una entrevista levantada sin predio tiene a dónde ir.

*Trabajo de campo › Encuestas por vincular* es el buzón de las capturas sueltas de un proyecto:
folio, ficha, quién la levantó, cuándo, el lugar y la comunidad tal como se anotaron en campo,
cuántas respuestas tiene y a dónde quedó vinculada. Las que todavía no tienen destino van primero,
porque son las que piden una decisión. Abrir una muestra el contexto, las respuestas y el historial
completo de vínculos, incluidos los que fueron sustituidos, con quién los registró, cuándo y por
qué.

El flujo para darle destino es *elegir vía → elegir predio o comunidad → revisar → confirmar*, y las
tres reglas que lo gobiernan:

- **El GPS sugiere, nunca decide.** La lista ofrece las vías de la cartografía del proyecto y la que
  el técnico escribió a mano, y los predios del proyecto; el caso de uso **no recibe ninguna
  coordenada** y la entrada es `.strict()`, de modo que una coordenada se rechaza en lugar de
  ignorarse. El lugar de una asamblea no es el lugar de un predio.
- **Vincular no es entregar.** Ningún vínculo abre una visita, cierra una asignación ni cambia una
  respuesta, y ninguna frase de la pantalla dice que alguien visitó algo.
- **Una entrevista comunitaria vinculada sólo a su comunidad y a la vía está terminada.** Es un
  destino completo y la pantalla lo dice así, no como una tarea pendiente ni como un error.

Una decisión equivocada se corrige con otra que la **sustituye**: la primera conserva su autor, su
fecha y sus palabras, y sólo una queda vigente. Dos coordinaciones decidiendo a la vez obtienen un
aviso con nombre —*ya existe un destino principal*— en lugar de dos destinos simultáneos. Registrar
un destino requiere `field.corrections.request`; leer el buzón, `field.responses.read`, así que un
técnico no ve el buzón del proyecto ni siquiera para la entrevista que levantó él.

Las **fotografías de la entrevista** se leen en el detalle y se cuentan en el buzón (migración
0066): cuelgan del folio, no de una visita —el CHECK `field_media_single_anchor` admite el par
visita-asignación o el folio, nunca los dos— así que una de ellas no es, y no puede presentarse
como, evidencia de que alguien fue a un predio. La lista devuelve descripciones y no enlaces, y
dice *si* hay posición en lugar de la posición. El recuento sólo se imprime cuando hay alguna: un
cero junto a cada línea se leería como *el técnico no tomó ninguna*.

Abrir una fotografía sigue siendo una navegación (ADR-034) y sigue siendo **un solo** controlador,
que sube de `/parcels/:parcelCode/media/:mediaId` a `/t/:tenant/p/:project/media/:mediaId?from=…`.
El código de predio nunca resolvía nada —era la página desde la que se leía— y una entrevista sin
predio no tiene ninguno, de modo que la alternativa era un marcador de posición en la URL o un
segundo controlador con la misma autorización en dos sitios. `issueFieldMediaDownload` no cambia:
`field.surveys`, la fila leída bajo el RLS de quien pregunta, la emisión auditada y los cinco
minutos de firma.
