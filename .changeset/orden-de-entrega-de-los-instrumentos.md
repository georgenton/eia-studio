---
"@eia/db": minor
"@eia/application": minor
"@eia/i18n": minor
"@eia/domain": minor
---

El orden de las fichas lo declara el servidor

Un instrumento guarda su lugar en la entrega (`app.survey_template.delivery_ordinal`, migración
0071) y todas las superficies ordenan por él: *Formularios*, el pliego de un predio, la creación de
campañas, *Preparar proyecto*, *Mi trabajo* y el Field Pack. La importación oficial escribe el
número desde el lugar del documento en la especificación entregada, así que un proyecto cargado
desde el producto ofrece *Afectaciones · Precio comercial · Servicios ecosistémicos* en la web y en
el teléfono.

Antes la web ordenaba por nombre —que pone la segunda ficha primera— y el servidor por fecha de
activación, cuyo desempate real era el UUID de la campaña cuando tres se activan en un mismo acto.
Dentro de la tarjeta de un predio no había orden en absoluto.

Un instrumento sin posición declarada queda **después** de los entregados, por nombre, de modo que
ningún proyecto anterior cambia el orden que ya mostraba. Un cliente que sólo sostiene una ficha
—incluido todo APK v3 instalado— sigue recibiendo la primera **activada**, para que un despliegue
del servidor no le cambie el formulario a alguien a mitad de un predio. No hay cambio de protocolo
(ADR-049, cierra TD-165).

Dentro de la tarjeta de un predio la web volvía a ordenar por nombre, deshaciendo en memoria el
orden que ya traía la consulta; ahora ordena por la posición declarada, con el nombre y el id de
asignación como desempates, igual que el teléfono.

Y un proyecto cargado antes de esta decisión no tenía ninguna posición, de modo que sus tres fichas
quedaban al final por nombre y reimportar la misma entrega no lo arreglaba. La carga oficial ofrece
una tercera acción, *Declarar el orden de entrega*, disponible sólo cuando no hay nada que publicar:
declara el lugar que falta, sin crear versión, sin tocar respuestas, sin mover una posición ya
declarada y sin quitarle el lugar a otro instrumento.
