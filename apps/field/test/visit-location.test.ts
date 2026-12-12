import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fieldToday } from "../src/core/field-day";
import {
  needsVisitStartRepair,
  repairVisitOutcome,
  settledVisitOutcome,
  wireLocationFor,
} from "../src/core/visit-location";
import type { PhotographLocation } from "../src/core/photograph-location";
import { insertVisit, settleVisitLocation, visitsWithoutStartCommand } from "../src/db/repo";
import { openTestDatabase, type LocalTestDatabase } from "./support/local-db";

/**
 * **The visit is saved before the position is waited for**, and what the position turns out to be
 * is still recorded exactly.
 *
 * `startVisit` used to await the platform first. That read is bounded at twelve seconds and begins
 * with Android's own permission dialog, which is not bounded at all, so a technician standing in
 * front of the parcel pressed *Iniciar visita* and watched a screen do nothing — and an
 * application killed during the wait produced no visit and no draft at all.
 */

const absent = {
  latitude: null,
  longitude: null,
  accuracyM: null,
  locatedAt: null,
  mocked: null,
  source: null,
} as const;

describe("what the platform answered", () => {
  it("permission denied: recorded as denied, with no coordinate", () => {
    const where: PhotographLocation = { outcome: "denied", ...absent };
    expect(settledVisitOutcome(where)).toBe("denied");
    // No `0,0`, no parcel centroid, no last known fix.
    expect(wireLocationFor(where)).toBeNull();
  });

  it("no position available: recorded as unavailable", () => {
    expect(settledVisitOutcome({ outcome: "unavailable", ...absent })).toBe("unavailable");
    expect(wireLocationFor({ outcome: "unavailable", ...absent })).toBeNull();
  });

  it("a wait that ran out is unavailable, because the wire has no fifth word for it", () => {
    // `timed_out` is this application's own distinction; `visitStartPayload.locationOutcome` has
    // four values, and adding one would be a parse error on every installed build.
    expect(settledVisitOutcome({ outcome: "timed_out", ...absent })).toBe("unavailable");
  });

  it("signal recovered: the fix, with the platform's own timestamp", () => {
    const where: PhotographLocation = {
      outcome: "captured",
      latitude: -3.6,
      longitude: -78.76,
      accuracyM: 12,
      locatedAt: "2026-12-11T14:00:00.000Z",
      mocked: false,
      source: null,
    };
    expect(settledVisitOutcome(where)).toBe("captured");
    expect(wireLocationFor(where)).toEqual({
      latitude: -3.6,
      longitude: -78.76,
      accuracyM: 12,
      // The moment the **fix** was obtained, not the moment the row was written.
      capturedAt: "2026-12-11T14:00:00.000Z",
    });
  });

  it("a half-answer is no answer: a coordinate is sent only when all three parts are real", () => {
    expect(
      wireLocationFor({
        outcome: "captured",
        latitude: -3.6,
        longitude: null,
        accuracyM: 12,
        locatedAt: "2026-12-11T14:00:00.000Z",
        mocked: false,
        source: null,
      }),
    ).toBeNull();
  });
});

describe("the visit row", () => {
  let database: LocalTestDatabase;
  const ASSIGNMENT = randomUUID();

  beforeEach(async () => {
    database = openTestDatabase();
    await database.db.runAsync(
      `insert into local_assignment
         (id, parcel_code, sector_label, chainage_label, side, server_status, revision, updated_at)
       values (?, '021', null, null, null, 'PENDING', 1, '2026-12-11T00:00:00.000Z')`,
      ASSIGNMENT,
    );
  });

  afterEach(() => database.close());

  const stored = (id: string) =>
    database.db.getFirstAsync<{
      latitude: number | null;
      longitude: number | null;
      location_outcome: string;
      location_mocked: number | null;
    }>(
      "select latitude, longitude, location_outcome, location_mocked from local_visit where id = ?",
      id,
    );

  it("exists before the platform is asked, and says so", async () => {
    const id = randomUUID();
    await insertVisit(database.db, {
      id,
      assignmentId: ASSIGNMENT,
      latitude: null,
      longitude: null,
      accuracyM: null,
      locationCapturedAt: null,
      locationMocked: null,
      locationOutcome: "pending",
    });
    const row = await stored(id);
    // A local state, never on the wire: the command is formed only once this has settled.
    expect(row?.location_outcome).toBe("pending");
    expect(row?.latitude).toBeNull();
  });

  it("settles once, and a late answer cannot overwrite it", async () => {
    const id = randomUUID();
    await insertVisit(database.db, {
      id,
      assignmentId: ASSIGNMENT,
      latitude: null,
      longitude: null,
      accuracyM: null,
      locationCapturedAt: null,
      locationMocked: null,
      locationOutcome: "pending",
    });
    await settleVisitLocation(database.db, id, {
      outcome: "captured",
      latitude: -3.6,
      longitude: -78.76,
      accuracyM: 12,
      locatedAt: "2026-12-11T14:00:00.000Z",
      mocked: false,
    });
    await settleVisitLocation(database.db, id, {
      outcome: "denied",
      latitude: null,
      longitude: null,
      accuracyM: null,
      locatedAt: null,
      mocked: null,
    });
    const row = await stored(id);
    expect(row?.location_outcome).toBe("captured");
    expect(row?.latitude).toBe(-3.6);
  });

  it("keeps a simulated position distinguishable from a measured one", async () => {
    const id = randomUUID();
    await insertVisit(database.db, {
      id,
      assignmentId: ASSIGNMENT,
      latitude: null,
      longitude: null,
      accuracyM: null,
      locationCapturedAt: null,
      locationMocked: null,
      locationOutcome: "pending",
    });
    await settleVisitLocation(database.db, id, {
      outcome: "captured",
      latitude: 0.1,
      longitude: 0.2,
      accuracyM: 5,
      locatedAt: "2026-12-11T14:00:00.000Z",
      // What an emulator reports for every position it gives.
      mocked: true,
    });
    expect((await stored(id))?.location_mocked).toBe(1);
  });
});

describe("a visit the server was never told about", () => {
  let database: LocalTestDatabase;
  const ASSIGNMENT = randomUUID();

  beforeEach(async () => {
    database = openTestDatabase();
    await database.db.runAsync(
      `insert into local_assignment
         (id, parcel_code, sector_label, chainage_label, side, server_status, revision, updated_at)
       values (?, '021', null, null, null, 'PENDING', 1, '2026-12-11T00:00:00.000Z')`,
      ASSIGNMENT,
    );
  });

  afterEach(() => database.close());

  const strand = async () => {
    const id = randomUUID();
    await insertVisit(database.db, {
      id,
      assignmentId: ASSIGNMENT,
      latitude: null,
      longitude: null,
      accuracyM: null,
      locationCapturedAt: null,
      locationMocked: null,
      locationOutcome: "pending",
    });
    return id;
  };

  it("is found, so the next synchronisation can queue it", async () => {
    const id = await strand();
    const stranded = await visitsWithoutStartCommand(database.db);
    expect(stranded.map((visit) => visit.id)).toEqual([id]);
    expect(needsVisitStartRepair({ locationOutcome: "pending", hasStartCommand: false })).toBe(
      true,
    );
    // Settled as *no position was obtained*, which is true. Never as captured.
    expect(repairVisitOutcome()).toBe("unavailable");
  });

  it("is left alone once any command exists for it, even a failed one", async () => {
    const id = await strand();
    await database.db.runAsync(
      `insert into sync_outbox
         (command_id, entity_kind, entity_local_id, command_type, command_json, state, attempts,
          created_at)
       values (?, 'visit', ?, 'visit.start', '{}', 'FAILED', 3, '2026-12-11T00:00:00.000Z')`,
      randomUUID(),
      id,
    );
    // One intent, one `commandId`. A second would be a second visit.
    expect(await visitsWithoutStartCommand(database.db)).toHaveLength(0);
  });

  it("is left alone once the server has acknowledged it", async () => {
    const id = await strand();
    await database.db.runAsync("update local_visit set server_id = ? where id = ?", "srv", id);
    expect(await visitsWithoutStartCommand(database.db)).toHaveLength(0);
  });
});

describe("the day a field date means", () => {
  it("is the day in Ecuador, not the day in UTC", () => {
    // 20:30 on the 11th in Ecuador is already the 12th in UTC. Every «today» in the application
    // used to be the second one, so an evening assembly was recorded as the next day and a
    // question bounded by `maxDateIsToday` offered a day that had not happened.
    expect(fieldToday(new Date("2026-12-12T01:30:00.000Z"))).toBe("2026-12-11");
    expect(fieldToday(new Date("2026-12-11T12:00:00.000Z"))).toBe("2026-12-11");
    // And the other edge: just after midnight local is still the same local day.
    expect(fieldToday(new Date("2026-12-11T05:30:00.000Z"))).toBe("2026-12-11");
    expect(fieldToday(new Date("2026-12-11T04:30:00.000Z"))).toBe("2026-12-10");
  });
});
