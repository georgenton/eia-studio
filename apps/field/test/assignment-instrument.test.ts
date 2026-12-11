import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { applyAssignments } from "../src/db/repo";
import { openTestDatabase, type LocalTestDatabase } from "./support/local-db";

/**
 * An assignment must never open a questionnaire that is not its own.
 *
 * A project can run one campaign per delivered sheet, so a technician holds up to three
 * instruments at once. The device stores the campaign and the survey version on each assignment
 * row — and the writer fills a *missing* one from `field_pack` row 1, which is whichever sheet
 * happened to be downloaded first.
 *
 * That fallback was reachable. The pull wrote every instrument's assignments in one flat call
 * with no instrument named, so an assignment belonging to the second campaign was stored as the
 * first one's and stayed that way across a close and a reopen: *Precio comercial* opened
 * *Afectaciones*. An independent review reproduced it, and these tests hold the floor underneath
 * the fix — the write itself, with real SQLite, rather than the caller that now gets it right.
 */
describe("the instrument an assignment is bound to", () => {
  let database: LocalTestDatabase;

  const CAMPAIGN_A = randomUUID();
  const VERSION_A = randomUUID();
  const CAMPAIGN_B = randomUUID();
  const VERSION_B = randomUUID();

  const assignment = (id: string, parcelCode: string) => ({
    id,
    parcel: {
      parcelId: randomUUID(),
      parcelCode,
      sectorLabel: null,
      chainageLabel: null,
      side: null,
    },
    status: "PENDING" as const,
    openVisitId: null,
    instanceId: null,
    instanceStatus: null,
    revision: 1,
    correction: null,
  });

  async function storedInstrument(id: string) {
    return database.db.getFirstAsync<{
      campaign_id: string | null;
      survey_version_id: string | null;
      instrument_name: string | null;
    }>(
      `select campaign_id, survey_version_id, instrument_name from local_assignment where id = ?`,
      id,
    );
  }

  beforeEach(async () => {
    database = openTestDatabase();
    // The device downloaded Afectaciones first, so row 1 of the pack is campaign A.
    await database.db.runAsync(
      `insert into field_pack (id, tenant_slug, project_slug, project_name, locality, campaign_id,
         campaign_name, survey_version_id, survey_version_label, technician_user_id,
         technician_email, issued_at, expires_at, validity_basis, cursor, payload)
       values (1, 't', 'p', 'Proyecto', null, ?, 'Afectaciones', ?, 'v1', ?, 'a@b.c',
               '2026-12-11T00:00:00.000Z', '2026-12-18T00:00:00.000Z', 'session', '0', '{}')`,
      CAMPAIGN_A,
      VERSION_A,
      randomUUID(),
    );
  });

  afterEach(() => database.close());

  it("an assignment written with its own instrument keeps it", async () => {
    const id = randomUUID();
    await applyAssignments(database.db, [assignment(id, "021")], [], {
      campaignId: CAMPAIGN_B,
      surveyVersionId: VERSION_B,
      instrumentName: "Precio comercial",
    });
    const row = await storedInstrument(id);
    expect(row?.campaign_id).toBe(CAMPAIGN_B);
    expect(row?.survey_version_id).toBe(VERSION_B);
    expect(row?.instrument_name).toBe("Precio comercial");
  });

  it("a second write without an instrument does not overwrite the one it has", async () => {
    // The audited symptom: campaign B's assignment became campaign A's, and survived a reopen.
    const id = randomUUID();
    await applyAssignments(database.db, [assignment(id, "023")], [], {
      campaignId: CAMPAIGN_B,
      surveyVersionId: VERSION_B,
      instrumentName: "Precio comercial",
    });
    await applyAssignments(database.db, [assignment(id, "023")], []);

    const row = await storedInstrument(id);
    expect(row?.campaign_id).toBe(CAMPAIGN_B);
    expect(row?.survey_version_id).toBe(VERSION_B);
    expect(row?.instrument_name).toBe("Precio comercial");
  });

  it("two instruments on one parcel stay apart", async () => {
    // Two different surveys on the same parcel is ordinary work, not an edge case.
    const afectaciones = randomUUID();
    const precio = randomUUID();
    await applyAssignments(database.db, [assignment(afectaciones, "007")], [], {
      campaignId: CAMPAIGN_A,
      surveyVersionId: VERSION_A,
      instrumentName: "Afectaciones",
    });
    await applyAssignments(database.db, [assignment(precio, "007")], [], {
      campaignId: CAMPAIGN_B,
      surveyVersionId: VERSION_B,
      instrumentName: "Precio comercial",
    });

    expect((await storedInstrument(afectaciones))?.survey_version_id).toBe(VERSION_A);
    expect((await storedInstrument(precio))?.survey_version_id).toBe(VERSION_B);
  });

  it("the order the server sends instruments in changes nothing", async () => {
    const first = randomUUID();
    const second = randomUUID();
    // B before A this time — a list zipped by position would swap them.
    await applyAssignments(database.db, [assignment(first, "031")], [], {
      campaignId: CAMPAIGN_B,
      surveyVersionId: VERSION_B,
      instrumentName: "Precio comercial",
    });
    await applyAssignments(database.db, [assignment(second, "032")], [], {
      campaignId: CAMPAIGN_A,
      surveyVersionId: VERSION_A,
      instrumentName: "Afectaciones",
    });
    expect((await storedInstrument(first))?.instrument_name).toBe("Precio comercial");
    expect((await storedInstrument(second))?.instrument_name).toBe("Afectaciones");
  });

  it("an assignment that arrives with no instrument at all still falls back — which is why the caller must never let it", async () => {
    /*
     * Documenting the floor rather than approving of it. The fallback cannot simply be removed:
     * a device upgrading from the single-campaign protocol has rows with no campaign stored, and
     * refusing them would strand that technician's work. So it stays, and the guarantee lives
     * one level up — `reconcileWorks` no longer exposes a flattened assignment list, and the
     * engine writes each instrument's assignments with that instrument, inside one transaction,
     * only after the definitions have been resolved.
     */
    const id = randomUUID();
    await applyAssignments(database.db, [assignment(id, "045")], []);
    const row = await storedInstrument(id);
    expect(row?.campaign_id).toBe(CAMPAIGN_A);
  });

  it("a revoked assignment keeps the instrument it was captured against", async () => {
    const id = randomUUID();
    await applyAssignments(database.db, [assignment(id, "050")], [], {
      campaignId: CAMPAIGN_B,
      surveyVersionId: VERSION_B,
      instrumentName: "Precio comercial",
    });
    await applyAssignments(database.db, [], [id]);
    const row = await database.db.getFirstAsync<{
      survey_version_id: string | null;
      revoked_at: string | null;
    }>(`select survey_version_id, revoked_at from local_assignment where id = ?`, id);
    // Revoked, never deleted: the technician may hold a draft against it.
    expect(row?.revoked_at).not.toBeNull();
    expect(row?.survey_version_id).toBe(VERSION_B);
  });
});
