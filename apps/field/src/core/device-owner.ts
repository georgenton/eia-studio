import { countPendingWork, hasPendingWork, type PendingWorkSummary } from "./project-switch";

/**
 * Whose work this phone is holding, and what to do when somebody else signs in on it.
 *
 * ## The hole this closes
 *
 * Observed on 10 December 2026, on the emulator, against staging: a handset held a technician's
 * downloaded work and an unsent draft; their session expired; a **different** technician signed
 * in on the same device and was shown the first one's assignments, their parcels and their draft,
 * with *Continuar ficha* offered on it. Nothing crossed a tenant boundary and the server would
 * have refused the commands — a capture is executed as the signed-in user and the row-level
 * policies of SECURITY §10b admit only that caller's own rows — but the **reading** had already
 * happened on the screen, and the screen is the product.
 *
 * `SECURITY.md` §10e says the local dataset is *one technician's current assignments, the
 * published questionnaire, and their own captures*. A database that outlives the person it was
 * downloaded for is not that. Sign-out already deletes it; what was missing is that nothing
 * **enforced** signing out, and a phone passed between two people at a roadside is not a
 * hypothetical.
 *
 * ## Why it blocks rather than wipes
 *
 * The device cannot tell the difference between "the previous technician finished" and "the
 * previous technician is holding a day of work". So it asks the same question sign-out asks, of
 * the same summary (`decideSignOut`), and gives the same answer:
 *
 *   - nothing unsent → the local database belongs to nobody now, and the new technician may clear
 *     it and start their own. Destroying a pack that is only a copy of what the server already
 *     holds costs nothing;
 *   - something unsent → **refused**, and named. The way out is that the first technician signs in
 *     and syncs. Wiping here would be this product deleting somebody's field work to spare
 *     somebody else a trip back into signal, which is not a trade it makes on their behalf.
 *
 * A device that holds no pack at all is `same`: there is nobody to displace.
 */
export type DeviceOwnerDecision =
  | { readonly kind: "same" }
  | { readonly kind: "clearable" }
  | {
      readonly kind: "blocked";
      /** Everything the previous technician has not sent — what a wipe would destroy. */
      readonly total: number;
    };

export function decideDeviceOwner(input: {
  /** The signed-in technician, from the session. `null` while it is still resolving. */
  readonly sessionUserId: string | null;
  /** Whose work the local database holds, from the pack the server wrote. `null` if none. */
  readonly localUserId: string | null;
  readonly pending: PendingWorkSummary;
}): DeviceOwnerDecision {
  const { sessionUserId, localUserId, pending } = input;
  if (sessionUserId === null || localUserId === null) return { kind: "same" };
  if (sessionUserId === localUserId) return { kind: "same" };
  if (!hasPendingWork(pending)) return { kind: "clearable" };
  return { kind: "blocked", total: countPendingWork(pending) };
}

/**
 * The session's technician, when the client has resolved one.
 *
 * Here rather than in `App.tsx` because the screen is no longer the only reader: the store asks
 * it too, to tell the synchronisation engine whose work it is allowed to move. Two parsings of
 * one session is two chances to disagree about who is signed in.
 */
export function sessionUserId(session: unknown): string | null {
  if (typeof session !== "object" || session === null) return null;
  const user = (session as { user?: unknown }).user;
  if (typeof user !== "object" || user === null) return null;
  const id = (user as { id?: unknown }).id;
  return typeof id === "string" && id !== "" ? id : null;
}

/* ---------------------------------------------------------------------------------------------
 * Erasing, decided again at the moment it happens
 * ------------------------------------------------------------------------------------------ */

export type ClearDeviceOutcome =
  /** Nothing was pending; the local database was deleted. */
  | { readonly kind: "cleared" }
  /** Work appeared between the screen rendering and the tap. Nothing was deleted. */
  | { readonly kind: "refused"; readonly total: number };

/**
 * Clear the device for a new technician — **after asking the database again**.
 *
 * `decideDeviceOwner` answers the question when the screen is built. This answers it when the
 * finger lands, which is later, and in between a photograph finishing its copy out of the camera
 * cache or a command failing its retry can write pending work into the very database about to be
 * deleted. A review on 11 December 2026 observed that the screen wiped on the strength of the
 * summary it had been handed and never looked again.
 *
 * The re-read is not a formality: when it finds anything, **nothing is deleted**. Both effects go
 * through the caller's functions so this stays a decision rather than a database call, and so a
 * test can assert the thing that matters — that `wipe` is never reached on a refusal.
 */
export async function clearDeviceForNewTechnician(deps: {
  readonly readPending: () => Promise<PendingWorkSummary>;
  readonly wipe: () => Promise<void>;
}): Promise<ClearDeviceOutcome> {
  const pending = await deps.readPending();
  if (hasPendingWork(pending)) return { kind: "refused", total: countPendingWork(pending) };
  await deps.wipe();
  return { kind: "cleared" };
}
