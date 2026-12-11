import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { groupByParcel } from "../src/core/parcel-cards";
import { applyAssignments, listAssignments } from "../src/db/repo";
import {
  asFreshHandle,
  openTestDatabaseAtVersion,
  upgrade,
  type LocalTestDatabase,
} from "./support/local-db";

/**
 * A handset upgrading from local version 11 keeps **everything**, and gains the predio's identity.
 *
 * Migration 12 adds `local_assignment.parcel_id` and cannot backfill it: the id is a uuid the
 * server minted and is not derivable from the code, the sector or the abscissa. So the property
 * this file holds is the one the update has to satisfy on a phone that is holding a day's work —
 * the drafts, the outbox and the photographs survive, the unidentified rows stand on their own,
 * and one refresh with signal fills the column in.
 */
describe("upgrading a device from local version 11", () => {
  let database: LocalTestDatabase;
  const ASSIGNMENT = randomUUID();
  const SURVEY = randomUUID();
  const MEDIA = randomUUID();
  const CAMPAIGN = randomUUID();
  const VERSION = randomUUID();

  beforeEach(async () => {
    database = openTestDatabaseAtVersion(11);
    await database.db.runAsync(
      `insert into field_pack (id, tenant_slug, project_slug, project_name, locality, campaign_id,
         campaign_name, survey_version_id, survey_version_label, technician_user_id,
         technician_email, issued_at, expires_at, validity_basis, cursor, payload)
       values (1, 't', 'p', 'Proyecto', null, ?, 'Afectaciones', ?, 'v1', ?, 'a@b.c',
               '2026-12-11T00:00:00.000Z', '2026-12-18T00:00:00.000Z', 'session', '0', '{}')`,
      CAMPAIGN,
      VERSION,
      randomUUID(),
    );
    // The row a build that did not know about `parcel_id` wrote.
    await database.db.runAsync(
      `insert into local_assignment
         (id, parcel_code, sector_label, chainage_label, side, server_status, revision, updated_at,
          campaign_id, survey_version_id, instrument_name)
       values (?, '021', 'Bramadora', '2+840', 'left', 'PENDING', 1,
               '2026-12-10T00:00:00.000Z', ?, ?, 'Afectaciones')`,
      ASSIGNMENT,
      CAMPAIGN,
      VERSION,
    );
    await database.db.runAsync(
      `insert into local_survey (id, assignment_id, visit_id, survey_version_id, state, updated_at)
       values (?, ?, null, ?, 'DRAFT', '2026-12-10T00:00:00.000Z')`,
      SURVEY,
      ASSIGNMENT,
      VERSION,
    );
    await database.db.runAsync(
      `insert into local_answer (survey_id, question_code, answer_json, edit_text, updated_at)
       values (?, 'P1', '{"kind":"text","value":"sí"}', null, '2026-12-10T00:00:00.000Z')`,
      SURVEY,
    );
    await database.db.runAsync(
      `insert into sync_outbox
         (command_id, entity_kind, entity_local_id, command_type, command_json, state, attempts,
          created_at)
       values (?, 'survey', ?, 'survey.upsert_draft', '{}', 'PENDING', 0,
               '2026-12-10T00:00:00.000Z')`,
      randomUUID(),
      SURVEY,
    );
    await database.db.runAsync(
      `insert into local_media
         (local_id, assignment_local_id, visit_server_id, file_uri, mime_type, size_bytes, kind,
          note, captured_at, location_outcome, state)
       values (?, ?, null, 'file:///media/a.jpg', 'image/jpeg', 2048, 'parcel', null,
               '2026-12-10T00:00:00.000Z', 'not_attempted', 'PENDING_UPLOAD')`,
      MEDIA,
      ASSIGNMENT,
    );
  });

  afterEach(() => database.close());

  it("keeps the drafts, the outbox and the photographs", async () => {
    upgrade(database, 11);
    const db = asFreshHandle(database.raw);

    const answers = await db.getAllAsync<{ question_code: string }>(
      "select question_code from local_answer where survey_id = ?",
      SURVEY,
    );
    expect(answers.map((a) => a.question_code)).toEqual(["P1"]);
    const outbox = await db.getAllAsync<{ state: string }>(
      "select state from sync_outbox where entity_local_id = ?",
      SURVEY,
    );
    expect(outbox.map((o) => o.state)).toEqual(["PENDING"]);
    const media = await db.getAllAsync<{ file_uri: string; state: string; sha256: string | null }>(
      "select file_uri, state, sha256 from local_media where local_id = ?",
      MEDIA,
    );
    expect(media[0]?.file_uri).toBe("file:///media/a.jpg");
    expect(media[0]?.state).toBe("PENDING_UPLOAD");
    // The new column is null — unknown, which is not the same as mismatched.
    expect(media[0]?.sha256).toBeNull();
  });

  it("shows the predio as unidentified rather than inventing one", async () => {
    upgrade(database, 11);
    const db = asFreshHandle(database.raw);

    const rows = await listAssignments(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.parcelId).toBeNull();
    // Its draft is still there and still owed.
    expect(rows[0]?.surveyState).toBe("DRAFT");

    const cards = groupByParcel(rows);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.parcelId).toBeNull();
    expect(cards[0]?.owed).toBe(1);
  });

  it("fills the identity in on the next refresh, without touching the work", async () => {
    upgrade(database, 11);
    const db = asFreshHandle(database.raw);
    const parcelId = randomUUID();

    await applyAssignments(
      db,
      [
        {
          id: ASSIGNMENT,
          parcel: {
            parcelId,
            parcelCode: "021",
            sectorLabel: "Bramadora",
            chainageLabel: "2+840",
            side: "left",
          },
          status: "PENDING",
          openVisitId: null,
          instanceId: null,
          instanceStatus: null,
          revision: 2,
          correction: null,
        },
      ],
      [],
      { campaignId: CAMPAIGN, surveyVersionId: VERSION, instrumentName: "Afectaciones" },
    );

    const rows = await listAssignments(db);
    expect(rows[0]?.parcelId).toBe(parcelId);
    // The draft, the answer and the outbox row are untouched: an upsert, never a replace.
    expect(rows[0]?.surveyState).toBe("DRAFT");
    expect(rows[0]?.localSurveyId).toBe(SURVEY);
    const answers = await db.getAllAsync<{ question_code: string }>(
      "select question_code from local_answer where survey_id = ?",
      SURVEY,
    );
    expect(answers).toHaveLength(1);
  });

  it("never blanks an identity it already knows", async () => {
    upgrade(database, 11);
    const db = asFreshHandle(database.raw);
    const parcelId = randomUUID();
    const pack = (withId: string | null) => ({
      id: ASSIGNMENT,
      parcel: {
        ...(withId === null ? {} : { parcelId: withId }),
        parcelCode: "021",
        sectorLabel: null,
        chainageLabel: null,
        side: null,
      } as never,
      status: "PENDING" as const,
      openVisitId: null,
      instanceId: null,
      instanceStatus: null,
      revision: 3,
      correction: null,
    });

    await applyAssignments(db, [pack(parcelId)], []);
    // A later payload that carries no id — an older server, or a caller this file has not met —
    // must leave the one the device already knows rather than sending the card back to
    // «sin identificar».
    await applyAssignments(db, [pack(null)], []);
    expect((await listAssignments(db))[0]?.parcelId).toBe(parcelId);
  });
});
