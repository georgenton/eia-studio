import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  declaredRegimeOf,
  looseOpenCommand,
  LOOSE_DECLARED_REGIME,
  temporaryDeclareCommand,
} from "../src/core/loose-commands";
import { regimeRefusalCopy } from "../src/core/loose-copy";
import { readCaptureRegime, rememberCaptureRegime } from "../src/db/repo-v4";
import { openTestDatabase, openTestDatabaseAtVersion, upgrade } from "./support/local-db";
import type { LocalTestDatabase } from "./support/local-db";

/**
 * **What this project's captures are, and how a phone comes to know it** (TD-189, ADR-057).
 *
 * The device declared `DEMO_SIMULATION` for every loose capture and every temporary parcel, because
 * that was the only value the server would accept. Migration 0084 made the answer a property of the
 * project; the pack now carries it; and the question this file settles is whether the phone can be
 * wrong about it in the dangerous direction.
 *
 * What is asserted:
 *
 * - **absence is the simulation**, in every path: no row, an older server, a build that did not
 *   ask, a project nobody authorized. Declaring a real interview because nobody said otherwise is
 *   the one mistake invariant 4 exists to prevent;
 * - a `null` answer from the server **does not erase** what a phone was already told, so talking to
 *   an older environment is not a way of forgetting;
 * - **a device that upgrades keeps its work** and arrives at the simulation, not at the other
 *   value, because the row does not exist yet;
 * - the two refusals a technician can actually receive are **reworded**, and every other refusal
 *   keeps the server's own words rather than being flattened into a guess.
 */

const TENANT = "vision-ambiental";
const PROJECT = "bramadora-la-alegria";
const OTHER = "otro-proyecto";

let local: LocalTestDatabase;

beforeEach(() => {
  local = openTestDatabase();
});
afterEach(() => {
  local.close();
});

const ctx = {
  appVersion: "0.0.0-test",
  deviceRevision: 0,
  occurredAt: new Date("2026-12-16T15:00:00.000Z"),
  newId: () => "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa",
};

describe("what a capture declares when nobody has said", () => {
  it("is the simulation, and the constant still says so", () => {
    expect(LOOSE_DECLARED_REGIME).toBe("DEMO_SIMULATION");
    expect(declaredRegimeOf(ctx)).toBe("DEMO_SIMULATION");
  });

  it("is the simulation for a project this phone has never been told about", async () => {
    const regime = await readCaptureRegime(local.db, TENANT, PROJECT);
    expect(regime).toEqual({ required: "DEMO_SIMULATION", validUntil: null });
  });

  it("is the simulation when the server sent no answer at all", async () => {
    await rememberCaptureRegime(local.db, TENANT, PROJECT, null);
    expect((await readCaptureRegime(local.db, TENANT, PROJECT)).required).toBe("DEMO_SIMULATION");
  });

  it("is whatever an unreadable value is not", async () => {
    // A row written by something else, or a value a later version introduced. Anything that is not
    // the operational regime by name reads as the simulation; there is no third outcome.
    local.raw.exec(
      `insert into local_capture_regime (tenant_slug, project_slug, required, valid_until, told_at)
       values ('${TENANT}', '${PROJECT}', 'SOMETHING_ELSE', null, '2026-12-16T00:00:00.000Z')`,
    );
    expect((await readCaptureRegime(local.db, TENANT, PROJECT)).required).toBe("DEMO_SIMULATION");
  });
});

describe("what a capture declares when the server has said", () => {
  it("is the project's answer, and the commands carry it", async () => {
    await rememberCaptureRegime(local.db, TENANT, PROJECT, {
      required: "LIVE_OPERATIONAL",
      validUntil: "2027-06-30T23:59:59.000Z",
    });
    const stored = await readCaptureRegime(local.db, TENANT, PROJECT);
    expect(stored).toEqual({
      required: "LIVE_OPERATIONAL",
      validUntil: "2027-06-30T23:59:59.000Z",
    });

    const open = looseOpenCommand(
      { ...ctx, captureRegime: stored.required },
      {
        captureId: "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb",
        surveyVersionId: "cccccccc-cccc-7ccc-8ccc-cccccccccccc",
        context: {},
      },
    );
    expect((open.payload as Record<string, unknown>).declaredRegime).toBe("LIVE_OPERATIONAL");

    const declare = temporaryDeclareCommand(
      { ...ctx, captureRegime: stored.required },
      {
        temporaryParcelId: "dddddddd-dddd-7ddd-8ddd-dddddddddddd",
        context: { placeReference: "junto al puente" },
        declaredOn: "2026-12-16",
        notes: null,
        location: null,
        locationOutcome: "not_attempted",
      },
    );
    expect((declare.payload as Record<string, unknown>).declaredRegime).toBe("LIVE_OPERATIONAL");
  });

  it("is one project's answer and not another's", async () => {
    await rememberCaptureRegime(local.db, TENANT, PROJECT, {
      required: "LIVE_OPERATIONAL",
      validUntil: null,
    });
    expect((await readCaptureRegime(local.db, TENANT, OTHER)).required).toBe("DEMO_SIMULATION");
  });

  it("is not forgotten because a later server said nothing", async () => {
    await rememberCaptureRegime(local.db, TENANT, PROJECT, {
      required: "LIVE_OPERATIONAL",
      validUntil: null,
    });
    // An older environment, or a build that stopped asking. Leaving the row alone is the point: a
    // phone that has been told must not quietly revert to declaring a simulation.
    await rememberCaptureRegime(local.db, TENANT, PROJECT, null);
    expect((await readCaptureRegime(local.db, TENANT, PROJECT)).required).toBe("LIVE_OPERATIONAL");
  });

  it("is replaced, not accumulated, when the answer changes", async () => {
    await rememberCaptureRegime(local.db, TENANT, PROJECT, {
      required: "LIVE_OPERATIONAL",
      validUntil: "2027-01-31T23:59:59.000Z",
    });
    await rememberCaptureRegime(local.db, TENANT, PROJECT, {
      required: "DEMO_SIMULATION",
      validUntil: null,
    });
    const rows = local.raw
      .prepare("select required from local_capture_regime where project_slug = ?")
      .all(PROJECT);
    expect(rows).toHaveLength(1);
    expect((await readCaptureRegime(local.db, TENANT, PROJECT)).required).toBe("DEMO_SIMULATION");
  });
});

describe("a device that updates", () => {
  it("keeps its work and arrives at the simulation", async () => {
    const older = openTestDatabaseAtVersion(14);
    try {
      older.raw.exec(
        `insert into sync_outbox (command_id, command_type, entity_kind, entity_local_id,
           command_json, created_at)
         values ('cmd-1', 'loose.open', 'loose', 'cap-1', '{}', '2026-12-15T10:00:00.000Z')`,
      );
      upgrade(older, 14);
      const pending = older.raw.prepare("select count(*) as n from sync_outbox").get() as {
        n: number;
      };
      expect(pending.n).toBe(1);
      expect((await readCaptureRegime(older.db, TENANT, PROJECT)).required).toBe("DEMO_SIMULATION");
    } finally {
      older.close();
    }
  });
});

describe("the sentence a technician reads when the regime was the reason", () => {
  const disagrees =
    "declared_regime_disagrees_with_project: this capture declares DEMO_SIMULATION and this " +
    "project's captures are LIVE_OPERATIONAL.";
  const notAuthorized =
    "identifiable_capture_not_authorized: a loose capture may only be declared DEMO_SIMULATION";

  it("says the work is kept, and what to do, in both languages", () => {
    for (const locale of ["es-EC", "en"] as const) {
      const needsApp = regimeRefusalCopy(locale, disagrees);
      const notHere = regimeRefusalCopy(locale, notAuthorized);
      expect(needsApp).not.toBeNull();
      expect(notHere).not.toBeNull();
      for (const sentence of [needsApp, notHere]) {
        // No code, no enum, no English leaking into Spanish copy (ADR-025, invariant 13).
        expect(sentence).not.toMatch(/[A-Z]{3,}_[A-Z]{3,}/);
      }
    }
    expect(regimeRefusalCopy("es-EC", disagrees)).toMatch(/no se perdió/);
    expect(regimeRefusalCopy("es-EC", notAuthorized)).toMatch(/no se perdió/);
    expect(regimeRefusalCopy("en", disagrees)).toMatch(/not lost/);
  });

  it("tells the two refusals apart", () => {
    expect(regimeRefusalCopy("es-EC", disagrees)).toMatch(/Actualiza la aplicación/);
    expect(regimeRefusalCopy("es-EC", notAuthorized)).toMatch(/autorización vigente/);
    expect(regimeRefusalCopy("es-EC", disagrees)).not.toBe(
      regimeRefusalCopy("es-EC", notAuthorized),
    );
  });

  it("leaves every other refusal in the server's own words", () => {
    expect(regimeRefusalCopy("es-EC", null)).toBeNull();
    expect(regimeRefusalCopy("es-EC", "assignment_not_yours")).toBeNull();
    expect(regimeRefusalCopy("es-EC", "survey_version_superseded")).toBeNull();
  });
});
