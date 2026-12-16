import { deriveTemporaryFolio } from "@eia/domain/mobile";
import type { TemporaryParcelContextWire } from "@eia/field-sync-contract";
import { randomUUID } from "expo-crypto";
import type * as SQLite from "expo-sqlite";

import { fieldConfig } from "../config";
import type { LooseDeclaredRegime } from "@eia/field-sync-contract";
import { enqueue } from "../db/repo";
import { readCaptureRegime } from "../db/repo-v4";
import {
  declareTemporaryParcelLocally,
  markTemporaryDeclared,
  recordLooseLinkLocally,
} from "../db/temporary-repo";
import { fieldToday } from "./field-day";
import { temporaryDeclareCommand, temporaryLinkCommand } from "./loose-commands";
import type { PhotographLocation } from "./photograph-location";
import { settledVisitOutcome, wireLocationFor } from "./visit-location";

/**
 * Declaring a parcel the delivered cartography does not have, and placing an interview on it.
 *
 * Both write to the encrypted local database **before** anything that can block, which is the order
 * ADR-028 settled: a declaration that exists only in React state is a declaration a telephone call
 * can take away. A technician standing at a gate with no signal must be able to write the folio on
 * a paper sheet and find it again on the card.
 *
 * ## The identifier and the folio
 *
 * One `randomUUID()` at the moment of intent, never regenerated, and the folio **derived** from it
 * by `@eia/domain/mobile` — the same function the server runs. So the folio needs no network, no
 * counter and no round trip, two devices that have never met cannot mint the same one, and a retry
 * carries the folio the technician already read aloud.
 *
 * ## What a folio is not
 *
 * It is not a parcel code and nothing here can turn it into one. `TMP-7K4M` identifies *a thing a
 * technician said exists*; whether it is a parcel, and which one, is Cartography's decision and is
 * taken in the workspace. Declaring ten of these leaves the official parcel count exactly where it
 * was, because nothing in this file writes a parcel.
 */

/**
 * The envelope, and the regime **only where a command declares one**.
 *
 * `temporary.declare` states a capture's regime; `temporary.link` states a placement and carries
 * no such field, so it passes nothing rather than a value the wire would drop silently.
 */
function commandContext(captureRegime?: LooseDeclaredRegime) {
  return {
    appVersion: fieldConfig().appVersion,
    deviceRevision: 0,
    occurredAt: new Date(),
    newId: () => randomUUID(),
    ...(captureRegime === undefined ? {} : { captureRegime }),
  };
}

export interface DeclaredTemporaryParcel {
  readonly temporaryParcelId: string;
  readonly folio: string;
}

/**
 * Declare the placeholder, locally first, then announce it.
 *
 * The position is optional and is read **once**, by the caller, through the same
 * `readPhotographLocation` every other surface uses — a second way of asking is a second set of
 * outcomes to keep honest. `timed_out` becomes `unavailable` on the wire, which is what that value
 * has always meant: no position was obtained.
 */
export async function declareTemporaryParcelOnDevice(
  db: SQLite.SQLiteDatabase,
  input: {
    readonly tenantSlug: string;
    readonly projectSlug: string;
    readonly technicianUserId: string;
    readonly context: TemporaryParcelContextWire;
    readonly notes: string | null;
    readonly where: PhotographLocation | null;
  },
): Promise<DeclaredTemporaryParcel> {
  const temporaryParcelId = randomUUID();
  const folio = deriveTemporaryFolio(temporaryParcelId);
  const regime = (await readCaptureRegime(db, input.tenantSlug, input.projectSlug)).required;
  const wire = input.where === null ? null : wireLocationFor(input.where);
  const outcome = input.where === null ? "not_attempted" : settledVisitOutcome(input.where);
  await declareTemporaryParcelLocally(db, {
    id: temporaryParcelId,
    folio,
    tenantSlug: input.tenantSlug,
    projectSlug: input.projectSlug,
    technicianUserId: input.technicianUserId,
    /*
     * Declared, not inferred, and fixed when the placeholder is declared (TD-189).
     *
     * The project's answer as the server last told this phone; absent, the simulation, which is
     * what this application declared for everything until the pack carried the field. Written to
     * the local row and to the command from one read, so the card and the server agree.
     */
    declaredRegime: regime,
    context: input.context,
    // The device's own day, in the device's own calendar (`core/field-day.ts`): a declaration made
    // on a Tuesday evening in Ecuador was being recorded as a Wednesday, because UTC had turned.
    declaredOn: fieldToday(),
    notes: input.notes,
    latitude: wire?.latitude ?? null,
    longitude: wire?.longitude ?? null,
    accuracyM: wire?.accuracyM ?? null,
    locationOutcome: outcome,
    locationMocked: input.where?.mocked ?? null,
  });
  const command = temporaryDeclareCommand(commandContext(regime), {
    temporaryParcelId,
    context: input.context,
    declaredOn: fieldToday(),
    notes: input.notes,
    location: wire,
    locationOutcome: outcome,
  });
  await enqueue(db, { command, entityKind: "temporary", entityLocalId: temporaryParcelId });
  await markTemporaryDeclared(db, temporaryParcelId, command.commandId);
  return { temporaryParcelId, folio };
}

/**
 * Say that a loose interview belongs to a placeholder.
 *
 * Placing is **not delivering** (ADR-050): this creates no visit, sends no answer, consumes no
 * assignment and evidences no coverage, and it does not change the interview's own state. It is a
 * statement with a reason, which is why the reason is required rather than generated — «pertenece
 * al predio temporal» written by the application would be a sentence nobody said.
 */
export async function linkLooseCaptureToTemporary(
  db: SQLite.SQLiteDatabase,
  input: {
    readonly captureId: string;
    readonly temporaryParcelId: string;
    readonly reason: string;
  },
): Promise<void> {
  const command = temporaryLinkCommand(commandContext(), {
    captureId: input.captureId,
    temporaryParcelId: input.temporaryParcelId,
    reason: input.reason,
  });
  await recordLooseLinkLocally(db, {
    id: randomUUID(),
    captureId: input.captureId,
    temporaryParcelId: input.temporaryParcelId,
    reason: input.reason,
    commandId: command.commandId,
  });
  await enqueue(db, {
    command,
    entityKind: "temporary-link",
    entityLocalId: input.captureId,
  });
}
