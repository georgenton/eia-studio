import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type LocalSurveyState } from "@eia/field-sync-contract";
import { isLocallyEditable } from "../src/core/survey-state";
import {
  openTestDatabaseAtVersion,
  upgrade,
  asFreshHandle,
  type LocalTestDatabase,
} from "./support/local-db";

/**
 * The phones that were already told a lie, and what updating the application does to them.
 *
 * Before local version 9 a draft the server accepted drove a survey to `SYNCED`, which is
 * terminal, so the `survey.submit` rejected afterwards could not move it. Those handsets show
 * *sincronizada* over answers the server never stored — parcel 023 of the December rehearsal
 * among them — and a new APK does not by itself undo what the old code wrote to their database.
 *
 * Migration 10 is that repair, and these tests are its boundaries: it must move exactly the rows
 * that contradict themselves, and nothing else.
 */
describe("updating a device that was told a survey had been delivered", () => {
  let database: LocalTestDatabase;

  const survey = (id: string, state: string) => {
    // The assignment the sheet belongs to; `local_survey.assignment_id` is a foreign key.
    database.raw
      .prepare(
        `insert into local_assignment
           (id, parcel_code, sector_label, chainage_label, side, server_status, open_visit_id,
            instance_id, instance_status, revision, revoked_at, conflict_reason, updated_at)
         values (?, ?, null, null, null, 'PENDING', null, null, null, 1, null, null, ?)`,
      )
      .run(`assignment-${id}`, id.slice(-3), "2026-12-10T18:00:00.000Z");
    return database.raw
      .prepare(
        `insert into local_survey
           (id, assignment_id, visit_id, server_id, survey_version_id, state, device_revision,
            conflict_reason, submitted_locally_at, synced_at, updated_at)
         values (?, ?, null, null, ?, ?, 1, null, ?, ?, ?)`,
      )
      .run(
        id,
        `assignment-${id}`,
        randomUUID(),
        state,
        "2026-12-10T18:00:00.000Z",
        state === "SYNCED" ? "2026-12-10T18:02:00.000Z" : null,
        "2026-12-10T18:02:00.000Z",
      );
  };

  const outbox = (surveyId: string, type: string, state: string) =>
    database.raw
      .prepare(
        `insert into sync_outbox
           (command_id, command_type, entity_kind, entity_local_id, command_json, created_at,
            attempts, last_error, state)
         values (?, ?, 'survey', ?, '{}', '2026-12-10T18:01:00.000Z', 1, ?, ?)`,
      )
      .run(randomUUID(), type, surveyId, "el servidor rechazó el envío", state);

  const read = (id: string) =>
    database.raw
      .prepare(`select state, synced_at, last_message from local_survey where id = ?`)
      .get(id) as
      { state: string; synced_at: string | null; last_message: string | null } | undefined;

  beforeEach(() => {
    // A handset on the schema the published APK 12 shipped.
    database = openTestDatabaseAtVersion(8);
  });

  afterEach(() => database.close());

  it("parcel 023: marked delivered with its submission refused, and recovered by the update", () => {
    const id = "ficha-023";
    survey(id, "SYNCED");
    outbox(id, "survey.submit", "FAILED");
    // The draft that caused it was accepted and removed from the outbox, as `settleCommand` does.

    upgrade(database, 8);

    const row = read(id)!;
    expect(row.state).toBe("SYNC_ERROR");
    expect(row.synced_at).toBeNull();
    expect(row.last_message).toMatch(/no llegó a aceptarla/i);
    // Recoverable: the technician can open it, check the answers and send it again.
    expect(isLocallyEditable(row.state as LocalSurveyState)).toBe(true);
  });

  it("the answers are untouched — the repair reads none of them", () => {
    const id = "ficha-con-respuestas";
    survey(id, "SYNCED");
    outbox(id, "survey.submit", "FAILED");
    database.raw
      .prepare(
        `insert into local_answer (survey_id, question_code, answer_json, updated_at)
         values (?, 'precio_m2', '{"kind":"number","value":250}', '2026-12-10T18:00:00.000Z')`,
      )
      .run(id);

    upgrade(database, 8);

    const answer = database.raw
      .prepare(`select answer_json from local_answer where survey_id = ?`)
      .get(id) as { answer_json: string };
    expect(answer.answer_json).toContain("250");
  });

  it("a survey that really was delivered is not reopened", () => {
    // No failed submission, so nothing contradicts itself. This is the assertion that keeps the
    // repair from being "set every SYNCED row back to pending", which would send a technician
    // back over work that is already in the study.
    const id = "ficha-entregada";
    survey(id, "SYNCED");

    upgrade(database, 8);

    const row = read(id)!;
    expect(row.state).toBe("SYNCED");
    expect(row.synced_at).not.toBeNull();
    expect(row.last_message).toBeNull();
  });

  it("a failed command that is not a submission does not reopen a delivered survey", () => {
    // A visit that failed to close says nothing about whether the interview was stored.
    const id = "ficha-con-visita-fallida";
    survey(id, "SYNCED");
    outbox(id, "visit.finish", "FAILED");

    upgrade(database, 8);

    expect(read(id)!.state).toBe("SYNCED");
  });

  it("a submission still waiting to be sent is not a contradiction", () => {
    const id = "ficha-en-cola";
    survey(id, "SYNCED");
    outbox(id, "survey.submit", "PENDING");

    upgrade(database, 8);

    expect(read(id)!.state).toBe("SYNCED");
  });

  it("a submission the server answered with a conflict is also recovered", () => {
    const id = "ficha-en-conflicto";
    survey(id, "SYNCED");
    outbox(id, "survey.submit", "CONFLICT");

    upgrade(database, 8);

    expect(read(id)!.state).toBe("SYNC_ERROR");
  });

  it("the rejected receipt and the server's words are kept", () => {
    // They are the evidence of what happened, and this migration is not the place to tidy them.
    const id = "ficha-recibo";
    survey(id, "SYNCED");
    outbox(id, "survey.submit", "FAILED");

    upgrade(database, 8);

    const receipt = database.raw
      .prepare(`select state, last_error, attempts from sync_outbox where entity_local_id = ?`)
      .get(id) as { state: string; last_error: string | null; attempts: number };
    expect(receipt.state).toBe("FAILED");
    expect(receipt.last_error).toBe("el servidor rechazó el envío");
    expect(receipt.attempts).toBe(1);
  });

  it("a survey already in error keeps the reason it already had", () => {
    const id = "ficha-ya-en-error";
    survey(id, "SYNC_ERROR");
    database.raw.prepare(`update local_survey set state = 'SYNC_ERROR' where id = ?`).run(id);
    outbox(id, "survey.submit", "FAILED");

    upgrade(database, 8);
    database.raw.prepare(`select 1`).get();

    expect(read(id)!.state).toBe("SYNC_ERROR");
  });

  it("the repair survives closing and reopening the application", () => {
    const id = "ficha-reabierta";
    survey(id, "SYNCED");
    outbox(id, "survey.submit", "FAILED");

    upgrade(database, 8);
    // A new handle over the same database: nothing carried in memory.
    asFreshHandle(database.raw);

    expect(read(id)!.state).toBe("SYNC_ERROR");
  });
});
