import type { PhotographLocation } from "./photograph-location";

/**
 * Opening a ficha does not wait for a satellite — and what the position turns out to be is still
 * recorded exactly.
 *
 * ## Why the order changed
 *
 * `startVisit` used to `await readPhotographLocation()` **before** writing anything. That read is
 * bounded at twelve seconds and begins with Android's own permission dialog, which is not bounded
 * at all, so a technician standing in front of the parcel pressed *Iniciar visita* and watched a
 * screen do nothing — and if the application was killed during the wait, or the dialog was left
 * open, there was no visit and no draft: the press had produced nothing.
 *
 * The visit is the cheapest row in the application and the least dependent on a satellite. So it
 * is written first, with the position **pending**, the sheet opens immediately, and the platform
 * is asked afterwards. Three things then have to stay true, and they are the content of this file:
 *
 * 1. a position that arrives is recorded as measured, with its own timestamp;
 * 2. a position that does not arrive is recorded as `denied` or `unavailable` — never as `0,0`,
 *    never as the parcel's centroid, never as a last known fix (ADR-032);
 * 3. a **simulated** position stays distinguishable from a measured one, by the platform's own
 *    `mocked` flag and never by inference.
 *
 * And one more, which is why `repairVisitOutcome` exists: a visit may be left `pending` for ever
 * if the application dies while the dialog is open. A visit with no `visit.start` in the outbox is
 * work the server will never hear about, so the next synchronisation settles it as *unavailable*
 * and queues the command. The answer to *where was the technician?* is then «no se obtuvo
 * posición», which is true, rather than a visit that silently never existed.
 */

/** The four outcomes the wire admits. `visitStartPayload.locationOutcome`, unchanged. */
export type WireLocationOutcome = "captured" | "denied" | "unavailable" | "not_attempted";

/**
 * What the device records locally while it is still asking.
 *
 * `pending` is a **local** state and is deliberately not on the wire: the protocol's four outcomes
 * are facts about a finished attempt, and a fifth would have to be understood by a server that has
 * no reason to care that a phone is still waiting. Every row leaves this state before a command
 * is formed.
 */
export type LocalVisitLocationOutcome = WireLocationOutcome | "pending";

/**
 * The wire outcome for a settled attempt.
 *
 * `timed_out` is this application's own distinction and becomes `unavailable`, which is what that
 * value has always meant: the position was not obtained. The finer reason is kept where the schema
 * can carry it — on the photograph — rather than being faked into a visit.
 */
export function settledVisitOutcome(where: PhotographLocation): WireLocationOutcome {
  return where.outcome === "timed_out" ? "unavailable" : where.outcome;
}

/** The wire location, or null. A coordinate is sent only when all three parts of it are real. */
export function wireLocationFor(where: PhotographLocation): {
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracyM: number | null;
  readonly capturedAt: string;
} | null {
  if (where.latitude === null || where.longitude === null || where.locatedAt === null) return null;
  return {
    latitude: where.latitude,
    longitude: where.longitude,
    accuracyM: where.accuracyM,
    // `capturedAt` means the moment the **fix** was obtained, from the platform's own timestamp.
    capturedAt: where.locatedAt,
  };
}

/**
 * What a visit still sitting at `pending` should be settled as.
 *
 * `unavailable`, every time, and the point is that it is not `captured`: nobody knows where the
 * device was, and the only honest record of an attempt that never finished is that no position was
 * obtained.
 */
export function repairVisitOutcome(): WireLocationOutcome {
  return "unavailable";
}

/**
 * Does this visit need the repair?
 *
 * Two separate reasons, and either is enough: the position never settled, or the server was never
 * told the visit exists. A visit with a position and no command is the dangerous one — a day of
 * answers against a visit the server has never issued.
 */
export function needsVisitStartRepair(visit: {
  readonly locationOutcome: string;
  readonly hasStartCommand: boolean;
}): boolean {
  return !visit.hasStartCommand || visit.locationOutcome === "pending";
}
