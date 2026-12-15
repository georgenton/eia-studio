# ADR-054 — Un fallo al abrir no borra el día de campo

- **Estado**: Proposed
- **Fecha**: 15 de diciembre de 2026
- **Contexto de entrega**: Producción V1, salida de brigada de Visión Ambiental
- **Relacionados**: ADR-028 (una aplicación de campo sin conexión), SECURITY.md §10e,
  `docs/FIELD_MOBILE_ARCHITECTURE.md`
- **Migraciones**: ninguna

## El problema que lo motiva

El 15 de diciembre de 2026, en el emulador y con tres elementos pendientes de sincronizar, cerrar
la aplicación a la fuerza y volver a abrirla **de inmediato** dejó esta pantalla:

> **No se pudo abrir el almacenamiento local**
> `Call to function 'NativeDatabase.execAsync' has been rejected … NullPointerException`
> EIA Field guarda el trabajo de campo cifrado en el dispositivo. Si no puede cifrarlo, no lo
> guarda: pide una compilación de desarrollo (no Expo Go) o **reinstala la aplicación**.

No se perdió nada: cerrando del todo y volviendo a abrir, los tres elementos seguían ahí. Pero la
pantalla no ofrecía esa salida. Ofrecía la contraria. **Reinstalar borra la base cifrada, la
clave del llavero, los borradores, las fotografías y la cola** — el día de campo entero, para
recuperarse de un fallo que un segundo intento resuelve.

Eso es lo que se corrige, y no es un texto: son dos defectos y un texto.

## Los dos defectos

**Un intento fallido dejaba el conector abierto.** `SQLite.openDatabaseAsync` entrega un conector
nativo **antes** de que se sepa si la clave sirve, si el fichero está cifrado y si las migraciones
corren. Si algo de eso fallaba, la excepción salía de `openLocalDatabase` y el conector se quedaba
abierto sin que nadie tuviera una referencia para cerrarlo. La siguiente apertura del mismo nombre
se encontraba con un conector a medio montar — exactamente el `NullPointerException` de arriba.
Ahora el intento cierra lo que abrió, y el cierre va en su propio `try` para que el error que se
propague siga siendo el primero, el que explica qué pasó.

**No había reintento, ni automático ni a mano.** El efecto que abría la base corría una sola vez
con dependencias vacías; si fallaba, la pantalla era un callejón sin salida. Ahora hay cuatro
intentos con espera creciente y acotada (menos de tres segundos en total), y después un botón
*Reintentar*. Además, dos aperturas simultáneas —un efecto que se remonta, en modo estricto o en
un remontaje rápido— comparten un solo intento, porque abrir dos veces el mismo fichero es una
apertura y un conector huérfano.

## Lo que no cambia

**La negativa a abrir sin cifrado se mantiene, y no se reintenta.** Son dos causas distintas y el
producto deja de confundirlas:

| Causa | Qué hace | Qué dice |
|---|---|---|
| Transitoria | reintenta cuatro veces y ofrece *Reintentar* | «cierra la aplicación del todo —no la desinstales— y vuelve a entrar» |
| `LocalDatabaseNotEncrypted` | **no reintenta**, y no ofrece botón | «esta instalación no sabe cifrar … hace falta la aplicación instalada desde el archivo de instalación» |

Insistir en la segunda sería insistir en guardar respuestas en claro, que es justo lo que
`assertEncrypted` existe para impedir (SECURITY.md §10e). Un botón que repitiera la misma negativa
sería un botón que miente.

**La palabra «reinstala» desaparece de las dos pantallas y de los dos idiomas.** Ninguna salida
que el producto ofrezca ante este error destruye trabajo local.

## Dónde vive la decisión

En `apps/field/src/core/storage-open.ts`, sin `expo-*` y sin React, porque es la parte que se
puede probar sin un teléfono: qué se reintenta, cuántas veces, cuánto se espera y cuándo se le
pasa la decisión a la persona. La apertura está en `db/open.ts` y la espera en `store.tsx`.

## Lo que esto no demuestra

Las pruebas cubren la decisión, el cierre del conector en las tres rutas que pueden fallar después
de abrirlo, y que dos aperturas simultáneas son una. **La recuperación en sí es del emulador**:
cierre forzado y reapertura inmediata en modo avión con trabajo pendiente. Eso se registra como
evidencia de emulador, no de teléfono físico.

Tampoco se afirma que el `NullPointerException` tenga una sola causa nativa. Lo que se afirma es
lo que se puede sostener: había un conector sin cerrar en el camino que lo produjo, ya no lo hay,
y el estado al que llevaba ha dejado de ser un callejón sin salida.
