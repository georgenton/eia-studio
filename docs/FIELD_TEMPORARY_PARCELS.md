# Un predio que la cartografía no tiene, en el teléfono

> Relacionado: ADR-051 (predios temporales), ADR-050 (colocar una encuesta suelta), ADR-028
> (EIA Field), `docs/OFFLINE_SYNC_PROTOCOL.md`, `docs/FIELD_MOBILE_ARCHITECTURE.md`.
> Cierra TD-171. Migración de servidor **0075**, migración local **14**.

## 1. El círculo que esto rompe

Una brigada llega a una casa que el levantamiento entregado no contiene —una omisión, una
subdivisión, una herencia, una entrega que llegó por etapas—. Antes de esta revisión el recorrido
se detenía ahí:

> la ficha pide un número de predio que no existe → no se puede enviar → al no estar enviada no se
> podía colocar → Cartografía nunca se enteraba del predio → el número nunca llegaba.

ADR-050 rompió la segunda mitad en el servidor: **colocar no es entregar**, así que un borrador
puede tener destino. ADR-051 añadió el marcador y la cola de Cartografía. Lo que faltaba era el
lado del aparato, que es el único que está donde ocurre el problema.

## 2. Lo que el teléfono hace ahora

| Acto | Dónde | Qué escribe |
|---|---|---|
| Declarar un predio temporal | *Mi trabajo* → **Declarar predio temporal** | fila local, folio derivado, `temporary.declare` en la cola |
| Leer sus temporales | *Mi trabajo* → sección **Predios temporales** | nada |
| Asociar una encuesta suelta | ficha suelta → **Asociar a temporal** | fila local de vínculo y `temporary.link` |
| Deshacer una asociación | ya existía: `loose.link.withdraw` nombra un vínculo, no un tipo de destino | fila que supersede |

El folio se **deriva** del identificador que el aparato acuña en el momento de la intención, con la
misma función que corre el servidor (`deriveTemporaryFolio`). Por eso el `TMP-7K4M` que una persona
escribe en una hoja de papel en una plaza sin cobertura es el que el servidor va a sostener: sin
viaje de ida y vuelta, sin contador, sin renumeración, y el mismo folio en un reintento.

## 3. Lo que no hace, a propósito

- **No crea un predio.** Diez temporales declarados dejan exactamente los mismos predios oficiales
  que había; lo comprueba una prueba contra base real, antes y después, y después de cada decisión.
- **No convierte el folio en número catastral.** No hay campo para uno, no hay columna que pueda
  llegar a serlo, y la pantalla lo llama *referencia provisional* en los dos idiomas.
- **No exige un polígono**, ni usa cero, ni 999, ni un código inventado. La posición es la del
  técnico, es opcional, y la pantalla dice que sugiere dónde está él y no dónde está el predio.
- **No decide por GPS.** El vínculo no admite una coordenada: no hay dónde ponerla.
- **No muestra lo que Cartografía decidió.** El estado local es del aparato —*Guardado en este
  teléfono*, *Respaldado en servidor*, *El servidor no lo aceptó*— y la decisión se lee en el
  escritorio. Un teléfono que estuvo un día sin señal mostraría si no una decisión ya revertida.
- **No ofrece el folio de otra persona.** La lista es la de este aparato; decidir sobre la captura
  de otro es `field.temporary_parcels.review`, que vive en el escritorio.

## 4. Lo que una asociación no es

Ni una visita, ni una respuesta enviada, ni una asignación consumida, ni cobertura acreditada. El
estado de la entrevista no cambia cuando el servidor acepta o rechaza la colocación, y eso está
asertado: `settleLooseCommand` devuelve temprano para `temporary.link`, porque marcar la captura
como *error de sincronización* porque un destino fue rechazado le diría a un técnico que su
entrevista no llegó —una frase distinta y mucho peor que *la colocación fue rechazada*—.

## 5. Las dos negativas nuevas

| Código | Cuándo |
|---|---|
| `temporary_parcel_not_open` | el folio ya fue resuelto por Cartografía (emparejado o descartado): la decisión se tomó sobre las capturas que existían entonces, y colgar una nueva la ampliaría sin que nadie la revise |
| `parcel_of_another_project` | el marcador no es de este proyecto —o no existe para quien pregunta—, y la negativa no nombra nada |

Las dos se responden como `rejected` con un mensaje legible y **no escriben fila**.

## 6. Secciones y no pestañas

La orden pedía *pestañas*. *Mi trabajo* no las tiene y no las gana: las tres listas —*Mis predios*,
*Encuestas sueltas*, *Predios temporales*— son encabezados rotulados en un solo desplazamiento, que
es lo que las dos primeras ya eran. En un portón se lee hacia abajo, y un marcador declarado hace
cinco minutos tiene que verse junto a la entrevista que está a punto de colgarse de él; unas
pestañas esconderían dos tercios del trabajo del día detrás de un toque. La divergencia se registra
aquí, que es lo que pide la regla 1 de `CLAUDE.md`.

## 7. Protocolo

`FIELD_SYNC_PROTOCOL_VERSION` sigue en **3** y la v4 sigue en **4**: `temporary.link` es un **tipo**
nuevo, no un campo nuevo en una carga que una compilación instalada ya analiza. Un aparato antiguo
nunca lo envía; un servidor antiguo responde `rejected` por un tipo que no conoce, que es una frase
legible y no un fallo de análisis. Ampliar `loose.link` con un tercer `linkKind` sí habría obligado
a subir la versión, y por eso no se hizo.

## 8. Esquema

- **Servidor, 0075**: un valor más en `app.field_sync_command_type`. Un recibo responde *qué hizo
  este dispositivo*, y «declaró un marcador» y «dijo a qué marcador pertenece la entrevista» son dos
  respuestas distintas. No se puede quitar un valor de un enum de PostgreSQL sin recrear el tipo;
  volver atrás es recrearlo sin él.
- **Teléfono, local 14**: `local_temporary_parcel` y `local_loose_link`. Nada se borra, ninguna
  columna se cae, y la prueba del diario lo comprueba sobre el SQL de todas las migraciones.
