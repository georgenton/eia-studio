import {
  FIELD_PACK_SCHEMA_VERSION_V4,
  FIELD_SYNC_PROTOCOL_VERSION_V4,
  LOCAL_DELIVERY_STATES,
  type FieldPack,
} from "@eia/field-sync-contract";
import { describe, expect, it } from "vitest";

import {
  canSaveDelivery,
  deliveryStateAfter,
  initialDeliveryState,
  isUnsettled,
  mayDeleteEvidenceFile,
  requiresEvidence,
} from "../src/core/delivery";
import {
  fieldPackFromWorkPack,
  fieldPacksFromWorkPack,
  workPackFromFieldPack,
} from "../src/core/pack-upgrade";
import {
  decideProjectSwitch,
  EMPTY_PENDING,
  hasPendingWork,
  PENDING_KINDS,
  PROJECT_SWITCH_STEPS,
} from "../src/core/project-switch";
import { LOCAL_MIGRATIONS, LOCAL_SCHEMA_VERSION, pendingMigrations } from "../src/db/migrations";

/**
 * The device's own rules about a delivery, its photograph, and changing road.
 *
 * These are the parts of the mobile change that can be *decided* without a device, so they are
 * where the reasoning lives: a screen that asks a different question, or a sync engine that
 * releases a file at the wrong moment, fails here rather than on somebody's phone.
 */

describe("saving a delivery on the device", () => {
  it("a delivered invitation needs a photograph, and the other three do not", () => {
    expect(requiresEvidence("DELIVERED")).toBe(true);
    for (const outcome of ["ABSENT", "REFUSED", "OTHER"] as const) {
      expect(requiresEvidence(outcome)).toBe(false);
      expect(
        canSaveDelivery({ outcome, evidenceFileUri: null, evidenceStoredObjectId: null }),
      ).toBe(true);
    }
  });

  it("and the device refuses it before the valley ends, not after", () => {
    // The point of checking here as well as on the server: a technician standing at a gate must
    // be told now, while they can still take the picture.
    expect(
      canSaveDelivery({
        outcome: "DELIVERED",
        evidenceFileUri: null,
        evidenceStoredObjectId: null,
      }),
    ).toBe(false);
    expect(
      canSaveDelivery({
        outcome: "DELIVERED",
        evidenceFileUri: "file:///documents/entrega.jpg",
        evidenceStoredObjectId: null,
      }),
    ).toBe(true);
  });

  it("an attempt with a photograph still to upload is not ready to send", () => {
    expect(
      initialDeliveryState({
        outcome: "DELIVERED",
        evidenceFileUri: "file:///documents/entrega.jpg",
        evidenceStoredObjectId: null,
      }),
    ).toBe("EVIDENCE_PENDING");
    expect(
      initialDeliveryState({
        outcome: "DELIVERED",
        evidenceFileUri: "file:///documents/entrega.jpg",
        evidenceStoredObjectId: "0199f3a2-7c41-7abc-8d0f-aaaaaaaaaaaa",
      }),
    ).toBe("READY_TO_SYNC");
    expect(
      initialDeliveryState({
        outcome: "ABSENT",
        evidenceFileUri: null,
        evidenceStoredObjectId: null,
      }),
    ).toBe("READY_TO_SYNC");
  });
});

describe("what the server's answer does to the row", () => {
  it("only an acknowledgement settles it", () => {
    expect(deliveryStateAfter("applied")).toBe("SYNCED");
    expect(deliveryStateAfter("duplicate")).toBe("SYNCED");
  });

  it("and a refusal keeps the work, in front of a person", () => {
    // The rule the whole file exists for: nothing deletes a technician's capture. A conflict is
    // terminal for the *queue* and not for the *record*.
    for (const outcome of ["conflict", "rejected", "superseded"] as const) {
      expect(deliveryStateAfter(outcome)).toBe("REQUIRES_REVIEW");
      expect(isUnsettled(deliveryStateAfter(outcome))).toBe(true);
    }
  });

  it("every state the contract names is one this device can be in", () => {
    // The vocabulary is shared so the phone's screens and the server's outcomes cannot drift.
    expect([...LOCAL_DELIVERY_STATES]).toContain("REQUIRES_REVIEW");
    expect([...LOCAL_DELIVERY_STATES]).toContain("EVIDENCE_PENDING");
  });
});

describe("deleting the photograph", () => {
  it("needs the command acknowledged, not the upload finished", () => {
    // `EVIDENCE_PENDING` → uploaded → `READY_TO_SYNC` → sent → `SYNCED`. Only the last one
    // releases the file: bytes in a bucket are not the same fact as the row existing.
    expect(mayDeleteEvidenceFile({ state: "READY_TO_SYNC", serverAttemptId: null })).toBe(false);
    expect(mayDeleteEvidenceFile({ state: "SYNCING", serverAttemptId: null })).toBe(false);
    expect(mayDeleteEvidenceFile({ state: "SYNCED", serverAttemptId: null })).toBe(false);
    expect(
      mayDeleteEvidenceFile({ state: "SYNCED", serverAttemptId: "0199f3a2-7c41-7abc-8d0f-b" }),
    ).toBe(true);
  });

  it("and a conflict never releases it", () => {
    expect(mayDeleteEvidenceFile({ state: "REQUIRES_REVIEW", serverAttemptId: null })).toBe(false);
  });
});

describe("changing road", () => {
  it("is allowed only with a signal and nothing pending", () => {
    expect(decideProjectSwitch({ online: true, pending: EMPTY_PENDING })).toEqual({
      kind: "allowed",
    });
    expect(decideProjectSwitch({ online: false, pending: EMPTY_PENDING })).toEqual({
      kind: "offline",
    });
  });

  it("names what is pending, rather than refusing without saying why", () => {
    const decision = decideProjectSwitch({
      online: true,
      pending: { ...EMPTY_PENDING, unsyncedSurveys: 2, pendingEvidence: 1 },
    });
    expect(decision.kind).toBe("blocked");
    if (decision.kind !== "blocked") return;
    expect(decision.blocking).toEqual(["unsyncedSurveys", "pendingEvidence"]);
  });

  it("and every kind of unsynced work blocks it, one at a time", () => {
    for (const kind of PENDING_KINDS) {
      const decision = decideProjectSwitch({
        online: true,
        pending: { ...EMPTY_PENDING, [kind]: 1 },
      });
      expect(decision, kind).toMatchObject({ kind: "blocked", blocking: [kind] });
    }
    expect(hasPendingWork(EMPTY_PENDING)).toBe(false);
  });

  it("reports pending work before a missing signal, because that is the useful instruction", () => {
    const decision = decideProjectSwitch({
      online: false,
      pending: { ...EMPTY_PENDING, outboxPending: 1 },
    });
    expect(decision.kind).toBe("blocked");
  });

  it("downloads and validates the new pack before replacing the old one", () => {
    // The ordering *is* the safety property: a download that fails leaves a device that still
    // knows which road it is on.
    expect([...PROJECT_SWITCH_STEPS]).toEqual([
      "verify-nothing-pending",
      "download-new-pack",
      "validate-new-pack",
      "replace-active-project",
      "clear-previous-project-snapshots",
    ]);
    expect(PROJECT_SWITCH_STEPS.indexOf("validate-new-pack")).toBeLessThan(
      PROJECT_SWITCH_STEPS.indexOf("replace-active-project"),
    );
  });
});

describe("a device that was in the field when the application was updated", () => {
  const v3Pack = {
    schemaVersion: 1,
    protocolVersion: 3,
    technician: {
      userId: "0199f3a2-7c41-7abc-8d0f-000000000001",
      email: "t@x.invalid",
      name: null,
    },
    project: {
      tenantId: "0199f3a2-7c41-7abc-8d0f-000000000002",
      tenantSlug: "t",
      tenantName: "T",
      projectId: "0199f3a2-7c41-7abc-8d0f-000000000003",
      projectSlug: "p",
      projectName: "P",
      locality: null,
    },
    campaign: {
      id: "0199f3a2-7c41-7abc-8d0f-000000000004",
      name: "C",
      status: "ACTIVE",
      captureChannel: "EIA_FIELD_MOBILE",
      offlineMode: "required",
      surveyVersion: {
        id: "0199f3a2-7c41-7abc-8d0f-000000000005",
        versionLabel: "v1",
        templateName: "T",
        status: "PUBLISHED",
        questions: [],
      },
    },
    assignments: [],
    validity: {
      issuedAt: "2026-11-01T00:00:00.000Z",
      expiresAt: "2026-11-08T00:00:00.000Z",
      basis: "sesión",
    },
    cursor: "c",
  } as unknown as FieldPack;

  it("keeps working: the v3 pack becomes a v4 one with no invitations", () => {
    const converted = workPackFromFieldPack(v3Pack);
    expect(converted.schemaVersion).toBe(FIELD_PACK_SCHEMA_VERSION_V4);
    expect(converted.protocolVersion).toBe(FIELD_SYNC_PROTOCOL_VERSION_V4);
    expect(converted.surveyWork?.campaign.id).toBe(v3Pack.campaign.id);
    // None is the truth until this device next reaches a server. Conversion does not invent.
    expect(converted.socializationWork.invitations).toEqual([]);
    // And it does not extend its own offline access.
    expect(converted.validity).toEqual(v3Pack.validity);
  });
});

describe("the local database upgrades forward", () => {
  it("adds migrations 4 to 17, and drops nothing a handset is holding", () => {
    expect(LOCAL_SCHEMA_VERSION).toBe(17);
    const upgrade = pendingMigrations(3);
    expect(upgrade.map((m) => m.version)).toEqual([
      4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17,
    ]);
    const sql = upgrade
      .flatMap((m) => m.statements)
      .join("\n")
      .toLowerCase();
    // A device in the field is holding drafts, an outbox and photographs. Nothing here may
    // remove any of it — the one rule every one of these migrations has to satisfy.
    for (const destructive of ["drop table", "drop column", "delete from", "truncate"]) {
      expect(sql, destructive).not.toContain(destructive);
    }
    expect(sql).toContain("create table if not exists work_pack");
    expect(sql).toContain("create table if not exists local_invitation");
    expect(sql).toContain("create table if not exists local_delivery_attempt");
    // 17 adds the owner the cartography names, beside the parcel — four columns, all additive,
    // and `known` separate from `value` so "we were not sent one" and "the file names nobody"
    // cannot collapse into the same blank on a technician's screen (ADR-064).
    expect(sql).toContain("alter table local_assignment add column owner_reference_known");
    expect(sql).toContain("alter table local_assignment add column owner_reference_value");
    expect(sql).toContain("alter table local_assignment add column owner_reference_questions");
    // 5 adds what is known about a photograph's position, and only adds.
    expect(sql).toContain("alter table local_media add column location_outcome");
    expect(sql).toContain("alter table local_media add column located_at");
    expect(sql).toContain("alter table local_media add column location_mocked");
    // 6 adds which run of the application is waiting for that position.
    expect(sql).toContain("alter table local_media add column location_session");
    /*
     * 16 añade el croquis, y sólo añade. Un teléfono que viene de la 15 tiene fotografías con
     * estas tres columnas en null, que es exactamente lo que el servidor lee como *no es un
     * croquis*: ninguna fila existente cambia de significado al subir.
     */
    expect(sql).toContain("alter table local_media add column survey_instance_id");
    expect(sql).toContain("alter table local_media add column section");
    expect(sql).toContain("alter table local_media add column source");
    // 7 adds the offline map, as a table of its own: nothing existing is touched.
    expect(sql).toContain("create table if not exists local_map");
    // 9 gives a refused submission somewhere to keep the sentence the server wrote.
    expect(sql).toContain("alter table local_survey add column last_message");
    /*
     * 8 adds which sheet an assignment is for (migración 0065), and backfills it from the single
     * campaign the device already holds — an `update ... where campaign_id is null`, which fills
     * blanks and overwrites nothing. The destructive-statement check above covers the rest: this
     * migration deletes no row and drops no column, because a handset upgrading may be holding a
     * draft and a photograph against every one of those assignments.
     */
    expect(sql).toContain("alter table local_assignment add column campaign_id");
    expect(sql).toContain("alter table local_assignment add column survey_version_id");
    expect(sql).toContain("alter table local_assignment add column instrument_name");
    expect(sql).toContain("where campaign_id is null");
    /*
     * 11 adds the interview that has no predio (migración 0066), as three tables of its own.
     *
     * Tables rather than nullable columns on `local_assignment`, so the parcel queries cannot
     * reach a loose capture: `assignmentsHoldingMedia` must not see a loose photograph and
     * `applyAssignments` must not be able to revoke an interview nobody handed out. It also adds
     * what the technician typed, beside the interpreted answer, on **both** kinds of answer.
     */
    expect(sql).toContain("create table if not exists local_loose_capture");
    expect(sql).toContain("create table if not exists local_loose_answer");
    expect(sql).toContain("create table if not exists local_loose_media");
    expect(sql).toContain("alter table local_answer add column edit_text");
    expect(sql).toContain("alter table local_survey add column edit_seq");
    expect(sql).toContain("alter table local_survey add column draft_queued_seq");
    /*
     * 12 adds which **predio** an assignment is for, by the identifier the server has always
     * sent, and the three columns that say how a photograph's acknowledgement was established.
     *
     * Additive, and deliberately **not** backfilled: the id is a uuid the server minted and is
     * not derivable from the code, the sector or the abscissa, so a row written by an earlier
     * build keeps its drafts, its answers, its outbox and its photographs and says on screen
     * that this device cannot yet name its predio. Inventing one, or grouping those rows by
     * their code, would merge two predios the day two of them are called *021*.
     */
    expect(sql).toContain("alter table local_assignment add column parcel_id");
    expect(sql).toContain("alter table local_media add column sha256");
    expect(sql).toContain("alter table local_media add column ack_object_id");
    expect(sql).toContain("alter table local_loose_media add column ack_object_id");
    // No update at all in 12: there is nothing to backfill from.
    expect(
      LOCAL_MIGRATIONS.filter((m) => m.version === 12)
        .flatMap((m) => m.statements)
        .join("\n")
        .toLowerCase(),
    ).not.toContain("update ");
  });

  it("13 adds the delivery's order and the base these rows belong to, and only adds", () => {
    const thirteen = LOCAL_MIGRATIONS.filter((m) => m.version === 13)
      .flatMap((m) => m.statements)
      .join("\n")
      .toLowerCase();

    /*
     * The position the pack arrived in, which is the order the delivery's sheets are offered in.
     * Nullable and not backfilled: there is nothing to backfill from, and a row with no position
     * sorts last by name rather than at zero (`core/parcel-cards.ts`).
     */
    expect(thirteen).toContain("alter table local_assignment add column instrument_position");

    /*
     * And which **base** this phone's rows belong to. An environment's operational data is zeroed
     * and re-created; afterwards the same account, the same project slug and the same parcel code
     * exist again over different rows, and every one of those is something the device used to
     * scope itself by. The scope is the identifiers the server mints, plus its own generation when
     * it sends one (`core/work-scope.ts`).
     */
    expect(thirteen).toContain("create table if not exists local_work_scope");
    expect(thirteen).toContain("alter table sync_outbox add column scope_token");
    // Undelivered work is set aside before any historical cache is cleared, and read only here.
    expect(thirteen).toContain("create table if not exists local_quarantined_work");

    /*
     * **No statement in 13 changes or removes a row.** A technician upgrading may be holding a
     * draft, a photograph and a queue against every assignment on the phone; setting work aside
     * is something the application does, with the work in hand, and never something a schema
     * upgrade does on its way past.
     */
    for (const destructive of ["drop table", "drop column", "delete from", "truncate", "update "]) {
      expect(thirteen, destructive).not.toContain(destructive);
    }
  });

  it("leaves migrations 1 to 12 exactly as the devices in the field ran them", () => {
    // A migration a handset has already applied is history. Editing one would mean two devices
    // claiming the same schema version over different tables.
    const upToTwelve = LOCAL_MIGRATIONS.filter((m) => m.version <= 12);
    expect(upToTwelve.map((m) => m.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(upToTwelve.map((m) => m.statements.length)).toEqual([
      12, 3, 3, 6, 5, 1, 1, 5, 1, 1, 8, 10,
    ]);
  });

  it("and every migration is still forward-only, from 1", () => {
    const versions = LOCAL_MIGRATIONS.map((m) => m.version);
    expect(versions).toEqual([...versions].sort((a, b) => a - b));
    expect(versions[0]).toBe(1);
    expect(new Set(versions).size).toBe(versions.length);
  });
});

/**
 * Three delivered sheets reach the phone, not the first of them (migración 0065).
 *
 * The bug this prevents is the one that cost the November field test: the product had three
 * published questionnaires and the device could only ever see one, so two of them did not exist as
 * far as a technician was concerned.
 */
describe("every instrument a pack carries", () => {
  const base = {
    id: "11111111-1111-7111-8111-111111111111",
    status: "PENDING" as const,
    parcel: {
      parcelId: "22222222-2222-7222-8222-222222222222",
      parcelCode: "P-003",
      sectorLabel: null,
      chainageLabel: null,
      side: null,
    },
    correction: null,
    openVisitId: null,
    instanceId: null,
    instanceStatus: null,
    revision: 1,
  };
  const campaign = (name: string, versionId: string) => ({
    id: `${versionId.slice(0, 8)}-0000-7000-8000-000000000000`,
    name,
    status: "ACTIVE" as const,
    captureChannel: "EIA_FIELD_MOBILE",
    offlineMode: "optional" as const,
    surveyVersion: {
      id: versionId,
      versionLabel: "v1",
      templateName: name,
      status: "PUBLISHED" as const,
      questions: [],
    },
  });

  const workPack = {
    schemaVersion: 4,
    protocolVersion: 4,
    technician: {
      userId: "33333333-3333-7333-8333-333333333333",
      email: "t@example.com",
      name: null,
    },
    project: {
      tenantId: "44444444-4444-7444-8444-444444444444",
      tenantSlug: "t",
      tenantName: "T",
      projectId: "55555555-5555-7555-8555-555555555555",
      projectSlug: "p",
      projectName: "P",
      locality: null,
    },
    surveyWork: {
      campaign: campaign("Afectaciones", "66666666-6666-7666-8666-666666666666"),
      assignments: [base],
    },
    surveyWorks: [
      {
        campaign: campaign("Afectaciones", "66666666-6666-7666-8666-666666666666"),
        assignments: [base],
      },
      {
        campaign: campaign("Precio comercial", "77777777-7777-7777-8777-777777777777"),
        assignments: [{ ...base, id: "88888888-8888-7888-8888-888888888888" }],
      },
    ],
    socializationWork: { invitations: [] },
    catalogues: null,
    validity: {
      issuedAt: "2026-12-10T00:00:00.000Z",
      expiresAt: "2026-12-17T00:00:00.000Z",
      basis: "window",
    },
    cursor: "c",
  } as never;

  it("projects one v3-shaped pack per sheet, sharing the project and the window", () => {
    const packs = fieldPacksFromWorkPack(workPack);
    expect(packs.map((pack) => pack.campaign.surveyVersion.templateName)).toEqual([
      "Afectaciones",
      "Precio comercial",
    ]);
    // Same project, same technician, same offline window: they are one download.
    expect(packs[1]?.project).toEqual(packs[0]?.project);
    expect(packs[1]?.validity).toEqual(packs[0]?.validity);
    // And each carries only its own parcels, so an assignment can never be opened against the
    // wrong questionnaire.
    expect(packs[0]?.assignments.map((a) => a.id)).toEqual([base.id]);
    expect(packs[1]?.assignments.map((a) => a.id)).toEqual([
      "88888888-8888-7888-8888-888888888888",
    ]);
  });

  it("falls back to the single sheet when the server sent no list", () => {
    // An older server, or this application's own conversion of a v3 pack. What the device held
    // yesterday is exactly what it holds now — never nothing.
    const older = { ...(workPack as object), surveyWorks: undefined } as never;
    expect(fieldPacksFromWorkPack(older).map((p) => p.campaign.name)).toEqual(["Afectaciones"]);
    expect(fieldPackFromWorkPack(older)?.campaign.name).toBe("Afectaciones");
  });

  it("is empty when the project has no survey work at all", () => {
    const none = { ...(workPack as object), surveyWork: null, surveyWorks: [] } as never;
    expect(fieldPacksFromWorkPack(none)).toEqual([]);
    expect(fieldPackFromWorkPack(none)).toBeNull();
  });
});
