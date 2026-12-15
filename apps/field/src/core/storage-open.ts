/**
 * ## Reabrir el almacenamiento local cuando el primer intento falla
 *
 * El 15 de diciembre de 2026, al cerrar la aplicación a la fuerza y volver a abrirla de
 * inmediato con trabajo pendiente, la pantalla quedó en *No se pudo abrir el almacenamiento
 * local* y no ofrecía ninguna salida salvo la que el propio texto sugería: reinstalar. Reinstalar
 * borra la base cifrada, los borradores, las fotografías y la cola — es decir, el día de campo.
 *
 * Esto es la decisión, y está aquí —sin `expo-*`, sin React— porque es la parte que se puede
 * probar sin un teléfono. La apertura en sí vive en `db/open.ts` y la espera en `store.tsx`.
 *
 * ## Qué se reintenta y qué no
 *
 * Un fallo al abrir no es un fallo: son dos cosas distintas y conviene no confundirlas.
 *
 * - **Transitorio.** El proceso anterior todavía está soltando el fichero, el sistema aún no ha
 *   cerrado un conector nativo, una apertura se canceló a mitad. Se reintenta.
 * - **Definitivo.** La base se abrió **sin cifrado** (`LocalDatabaseNotEncrypted`). Reintentar eso
 *   es insistir en una compilación que no sabe cifrar, y la negativa es deliberada
 *   (SECURITY.md §10e): la aplicación no guarda respuestas en claro. No se reintenta, y la
 *   pantalla lo dice con otras palabras.
 *
 * Nada de esto baja la garantía de cifrado. Lo único que cambia es qué ocurre cuando el intento
 * falla por un motivo que no es ése.
 */

/** Cuántas veces se intenta en total antes de pedir a la persona que lo intente ella. */
export const STORAGE_OPEN_ATTEMPTS = 4;

/** Espera entre intentos, creciente y acotada. El primer reintento es casi inmediato. */
const STORAGE_OPEN_BACKOFF_MS = [120, 400, 1_200] as const;

export type StorageOpenStopReason = "not-encrypted" | "attempts-exhausted";

export type StorageOpenPlan =
  | { readonly kind: "retry"; readonly nextAttempt: number; readonly delayMs: number }
  | { readonly kind: "stop"; readonly reason: StorageOpenStopReason };

/** El nombre que `db/open.ts` le pone al único error que no se reintenta. */
export const NOT_ENCRYPTED_ERROR_NAME = "LocalDatabaseNotEncrypted";

export function isNotEncrypted(error: unknown): boolean {
  return error instanceof Error && error.name === NOT_ENCRYPTED_ERROR_NAME;
}

/**
 * Qué hacer después de que el intento número `attempt` (1-indexado) haya fallado.
 */
export function planStorageOpenRetry(error: unknown, attempt: number): StorageOpenPlan {
  if (isNotEncrypted(error)) return { kind: "stop", reason: "not-encrypted" };
  if (attempt >= STORAGE_OPEN_ATTEMPTS) return { kind: "stop", reason: "attempts-exhausted" };
  const delayMs = STORAGE_OPEN_BACKOFF_MS[attempt - 1] ?? STORAGE_OPEN_BACKOFF_MS.at(-1) ?? 1_200;
  return { kind: "retry", nextAttempt: attempt + 1, delayMs };
}

/**
 * Si la pantalla de fallo debe ofrecer *Reintentar*.
 *
 * Se ofrece cuando los reintentos automáticos se agotaron —el siguiente intento es una decisión
 * de la persona, y suele funcionar porque el proceso anterior ya terminó de soltar el fichero— y
 * **no** se ofrece cuando la base no sabe cifrarse, porque ahí no hay nada que reintentar.
 */
export function mayRetryByHand(reason: StorageOpenStopReason): boolean {
  return reason === "attempts-exhausted";
}
