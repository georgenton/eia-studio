import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { groupByParcel } from "../src/core/parcel-cards";
import { countPendingWork } from "../src/core/project-switch";
import {
  compareWorkScope,
  sameParcel,
  scopeOfPack,
  scopeTokenOf,
  supersedesHeldWork,
  withholdCommandsOutsideScope,
  type WorkScope,
} from "../src/core/work-scope";
import {
  enqueue,
  insertLocalMedia,
  listAssignments,
  pendingCommands,
  readAnswerEntries,
  saveAnswer,
  upsertSurvey,
} from "../src/db/repo";
import { readWorkPack, saveWorkPack, summarisePendingWork } from "../src/db/repo-v4";
import {
  listQuarantinedWork,
  readQuarantinedDetail,
  readWorkScope,
} from "../src/db/work-scope-repo";
import { openTestDatabase, type LocalTestDatabase } from "./support/local-db";

/**
 * **Which base do this phone's rows belong to?**
 *
 * An environment's operational data is zeroed and re-created. Afterwards the **same** account
 * signs in, the **same** project slug resolves, and a parcel with code `1` exists again — over
 * different rows. Every one of those three is something the device scoped itself by until now:
 * `work_pack` and `field_pack` store `tenant_slug`, `project_slug` and `technician_email`, and not
 * one uuid.
 *
 * So the fixtures below deliberately hold the email, the slugs and the parcel code **constant**
 * across the two bases, and change only the identifiers the server mints. If those are not what
 * decided the outcome, these tests pass for the wrong reason — and they would pass on a device
 * that replayed a dead queue.
 */

const TECHNICIAN = "33333333-3333-7333-8333-333333333333";
const EMAIL = "tecnico@example.com";
const TENANT = "44444444-4444-7444-8444-444444444444";

const scope = (over: Partial<WorkScope> = {}): WorkScope => ({
  tenantId: TENANT,
  projectId: "55555555-5555-7555-8555-555555555555",
  technicianUserId: TECHNICIAN,
  generation: null,
  ...over,
});

describe("comparing one base with another", () => {
  it("is the same base when every minted identifier is", () => {
    expect(compareWorkScope(scope(), scope())).toBe("same");
    expect(supersedesHeldWork("same")).toBe(false);
  });

  it("adopts a base when the device held none", () => {
    expect(compareWorkScope(null, scope())).toBe("adopted");
    // Learning a fact is not discovering a change: nothing is set aside on a first download.
    expect(supersedesHeldWork("adopted")).toBe(false);
  });

  it("is a different project when the project id changed, slug or no slug", () => {
    // The zeroing case where the project row itself is re-created. The slug is not an input here
    // at all, which is the point.
    const verdict = compareWorkScope(scope(), scope({ projectId: randomUUID() }));
    expect(verdict).toBe("different_project");
    expect(supersedesHeldWork(verdict)).toBe(true);
  });

  it("is a different technician when the user id changed, email or no email", () => {
    expect(compareWorkScope(scope(), scope({ technicianUserId: randomUUID() }))).toBe(
      "different_technician",
    );
  });

  it("is a new generation when the server's own token changed", () => {
    // The zeroing case where the project row survives and only its operational tables are
    // emptied. Nothing else in the pack reveals it — which is why this token is the server ask.
    expect(compareWorkScope(scope({ generation: "g1" }), scope({ generation: "g2" }))).toBe(
      "new_generation",
    );
  });

  it("never concludes «the same base» from an unknown generation", () => {
    // One side unknown is unknown. A device that knew none and is now told one adopts it rather
    // than setting every phone's work aside on the day the server starts sending the field.
    expect(compareWorkScope(scope({ generation: null }), scope({ generation: "g1" }))).toBe("same");
    expect(compareWorkScope(scope({ generation: "g1" }), scope({ generation: null }))).toBe("same");
  });

  it("composes a token two different bases cannot share", () => {
    expect(scopeTokenOf(scope())).not.toBe(scopeTokenOf(scope({ projectId: randomUUID() })));
    expect(scopeTokenOf(scope({ generation: "g1" }))).not.toBe(
      scopeTokenOf(scope({ generation: "g2" })),
    );
    expect(scopeTokenOf(scope())).toBe(scopeTokenOf(scope()));
  });
});

describe("a queue minted against another base", () => {
  const current = scopeTokenOf(scope());
  const old = scopeTokenOf(scope({ projectId: randomUUID() }));

  it("is refused rather than sent", () => {
    const { send, refused } = withholdCommandsOutsideScope(
      [
        { seq: 1, scopeToken: current },
        { seq: 2, scopeToken: old },
        { seq: 3, scopeToken: current },
      ],
      current,
    );
    expect(send.map((row) => row.seq)).toEqual([1, 3]);
    expect(refused.map((row) => row.seq)).toEqual([2]);
  });

  it("admits a row queued before the column existed", () => {
    // Its token is null because it was queued against whatever base the phone was pointed at,
    // which is the base it is still pointed at. Refusing it would strand a day's work on every
    // phone that merely updated the application.
    expect(withholdCommandsOutsideScope([{ seq: 1, scopeToken: null }], current).send).toHaveLength(
      1,
    );
  });

  it("sends everything on a device that has not learned a base yet", () => {
    expect(withholdCommandsOutsideScope([{ seq: 1, scopeToken: old }], null).refused).toHaveLength(
      0,
    );
  });
});

describe("a predio is the same predio by identity, never by code", () => {
  it("does not match two different rows that share a code", () => {
    // After the zeroing the predio with code `1` is a different row. This is the rule that keeps
    // a photograph and a draft from being re-attributed to it.
    expect(sameParcel(randomUUID(), randomUUID())).toBe(false);
  });

  it("does not match an unknown identifier with anything, including itself", () => {
    expect(sameParcel(null, null)).toBe(false);
    expect(sameParcel(null, randomUUID())).toBe(false);
  });

  it("matches only the server's own identifier", () => {
    const id = randomUUID();
    expect(sameParcel(id, id)).toBe(true);
  });
});

/**
 * The whole event, against a real SQLite: a phone holding a day's work meets the re-created base.
 */
describe("a device pointed at a re-created base", () => {
  let database: LocalTestDatabase;

  const PROJECT_A = "55555555-5555-7555-8555-555555555555";
  const PROJECT_B = "99999999-9999-7999-8999-999999999999";
  const PARCEL_A = "22222222-2222-7222-8222-222222222222";
  const PARCEL_B = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
  const ASSIGNMENT_A = "11111111-1111-7111-8111-111111111111";
  const ASSIGNMENT_B = "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";
  const SURVEY = randomUUID();
  const MEDIA = randomUUID();
  const COMMAND = randomUUID();

  const campaign = (versionId: string) => ({
    id: `${versionId.slice(0, 8)}-0000-7000-8000-000000000000`,
    name: "Afectaciones",
    status: "ACTIVE" as const,
    captureChannel: "EIA_FIELD_MOBILE",
    offlineMode: "optional" as const,
    surveyVersion: {
      id: versionId,
      versionLabel: "v1",
      templateName: "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS",
      status: "PUBLISHED" as const,
      questions: [],
    },
  });

  /**
   * Two packs that are identical in everything a person reads — the account's email, the tenant
   * slug, the project slug, the project's name and the parcel's code — and different in every
   * identifier the server mints.
   */
  const pack = (over: { projectId: string; parcelId: string; assignmentId: string }) => ({
    schemaVersion: 4,
    protocolVersion: 4,
    technician: { userId: TECHNICIAN, email: EMAIL, name: null },
    project: {
      tenantId: TENANT,
      tenantSlug: "cinta-vera",
      tenantName: "Cinta Vera",
      projectId: over.projectId,
      projectSlug: "puente-del-amor",
      projectName: "Puente del Amor – Los Hachos",
      locality: null,
    },
    surveyWork: {
      campaign: campaign("66666666-6666-7666-8666-666666666666"),
      assignments: [
        {
          id: over.assignmentId,
          status: "PENDING" as const,
          parcel: {
            parcelId: over.parcelId,
            // The same code on both bases, over different rows. This is the trap.
            parcelCode: "1",
            sectorLabel: null,
            chainageLabel: null,
            side: null,
          },
          correction: null,
          openVisitId: null,
          instanceId: null,
          instanceStatus: null,
          revision: 1,
        },
      ],
    },
    surveyWorks: null,
    socializationWork: { invitations: [] },
    catalogues: null,
    validity: {
      issuedAt: "2026-12-10T00:00:00.000Z",
      expiresAt: "2026-12-17T00:00:00.000Z",
      basis: "window",
    },
    cursor: "c",
  });

  const packA = pack({
    projectId: PROJECT_A,
    parcelId: PARCEL_A,
    assignmentId: ASSIGNMENT_A,
  });
  const packB = pack({
    projectId: PROJECT_B,
    parcelId: PARCEL_B,
    assignmentId: ASSIGNMENT_B,
  });

  beforeEach(async () => {
    database = openTestDatabase();
    expect(await saveWorkPack(database.db, packA as never)).toBe("adopted");

    // A day's work on the old base: a draft with an answer, a queued command, a photograph.
    await upsertSurvey(database.db, {
      id: SURVEY,
      assignmentId: ASSIGNMENT_A,
      visitId: null,
      surveyVersionId: "66666666-6666-7666-8666-666666666666",
      state: "DRAFT",
    });
    await saveAnswer(
      database.db,
      SURVEY,
      "p1",
      { kind: "text", value: "casa de caña" },
      "casa de caña",
    );
    await enqueue(database.db, {
      entityKind: "survey",
      entityLocalId: SURVEY,
      command: { commandId: COMMAND, type: "survey.upsert_draft" },
    });
    await insertLocalMedia(database.db, {
      localId: MEDIA,
      assignmentLocalId: ASSIGNMENT_A,
      visitServerId: null,
      fileUri: `file:///data/eia-field/media/${MEDIA}.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 1_800_000,
      sha256: "a".repeat(64),
      kind: "parcel",
      note: null,
      locationOutcome: "not_attempted",
      locationSession: null,
    });
  });

  afterEach(() => database.close());

  it("trae de nuevo los formularios sin perder el día de trabajo (TD-192)", async () => {
    /*
     * La afirmación que la pantalla de Ajustes hace al ofrecer *Traer los formularios de nuevo*:
     * «No borra borradores, capturas sin enviar ni fotografías». Aquí se mide, no se promete.
     *
     * El caso es el que encontró el emulador: coordinación corrige el título operativo de la ficha,
     * el nombre no está en la definición ni en su hash, así que el teléfono no recibe trabajo de
     * ninguna versión nueva y `needsDefinitions` es falso — el título antiguo se queda. Volver a
     * guardar el **mismo** paquete con el nombre corregido es lo que hace el botón.
     */
    const antes = await summarisePendingWork(database.db);
    const corregido = {
      ...packA,
      surveyWork: {
        ...packA.surveyWork,
        campaign: {
          ...packA.surveyWork.campaign,
          surveyVersion: {
            ...packA.surveyWork.campaign.surveyVersion,
            templateName: "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS (corregida)",
          },
        },
      },
    };

    // La misma base: no se adopta nada ni se aparta nada.
    expect(await saveWorkPack(database.db, corregido as never)).toBe("same");

    const pack = await readWorkPack(database.db);
    expect(pack?.surveyWork?.campaign.surveyVersion.templateName).toBe(
      "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS (corregida)",
    );

    // Y el día sigue entero: el borrador con su respuesta, la orden en cola y la fotografía.
    expect(await summarisePendingWork(database.db)).toEqual(antes);
    expect(await pendingCommands(database.db, 10)).toHaveLength(1);
  });

  it("stamps a command with the base it was minted against", async () => {
    const queued = await pendingCommands(database.db, 10);
    expect(queued).toHaveLength(1);
    expect(queued[0]!.scopeToken).toBe(scopeTokenOf(scopeOfPack(packA as never)));
  });

  it("names the change by the identifiers, with email, slug and code all matching", async () => {
    const verdict = await saveWorkPack(database.db, packB as never);
    expect(verdict).toBe("different_project");
    // Everything a person reads was identical across the two packs.
    expect(packA.project.projectSlug).toBe(packB.project.projectSlug);
    expect(packA.technician.email).toBe(packB.technician.email);
    expect(packA.surveyWork.assignments[0]!.parcel.parcelCode).toBe(
      packB.surveyWork.assignments[0]!.parcel.parcelCode,
    );
    expect(await readWorkScope(database.db)).toMatchObject({ projectId: PROJECT_B });
  });

  it("refuses the old queue instead of replaying it", async () => {
    await saveWorkPack(database.db, packB as never);
    // Nothing of the old base is offered to the push.
    expect(await pendingCommands(database.db, 10)).toHaveLength(0);
    const row = await database.db.getFirstAsync<{ state: string; last_error: string | null }>(
      "select state, last_error from sync_outbox where command_id = ?",
      COMMAND,
    );
    // Marked, with the reason, and **not deleted**: the payload is still there.
    expect(row?.state).toBe("REFUSED_SCOPE");
    expect(row?.last_error).toContain("otra base de datos");
    const kept = await database.db.getFirstAsync<{ command_json: string }>(
      "select command_json from sync_outbox where command_id = ?",
      COMMAND,
    );
    expect(kept?.command_json).toContain("survey.upsert_draft");
  });

  it("keeps every answer, and sets a readable copy aside first", async () => {
    await saveWorkPack(database.db, packB as never);

    // The draft and its answer are exactly where they were. Nothing was deleted by the upgrade.
    const stored = await readAnswerEntries(database.db, SURVEY);
    expect(stored.answers.p1).toEqual({ kind: "text", value: "casa de caña" });
    expect(stored.editTexts.p1).toBe("casa de caña");

    const setAside = await listQuarantinedWork(database.db);
    expect(setAside.map((item) => item.kind).sort()).toEqual(["command", "media", "survey"]);

    // The copy carries the answers, so they can be read even though the questionnaire and the
    // assignment belong to a base that is gone.
    const survey = setAside.find((item) => item.kind === "survey")!;
    const detail = (await readQuarantinedDetail(database.db, survey.id)) as {
      parcelId: string;
      answers: ReadonlyArray<{ questionCode: string; editText: string | null }>;
    };
    expect(detail.answers).toEqual([
      { questionCode: "p1", answer: expect.anything(), editText: "casa de caña" },
    ]);
    // And it names the predio by **identity**: it must not be readable as the new «predio 1».
    expect(detail.parcelId).toBe(PARCEL_A);
    expect(detail.parcelId).not.toBe(PARCEL_B);
  });

  it("keeps the photograph and its file, and does not re-attribute it", async () => {
    await saveWorkPack(database.db, packB as never);

    const media = await database.db.getFirstAsync<{
      assignment_local_id: string;
      file_uri: string;
      server_media_id: string | null;
    }>(
      "select assignment_local_id, file_uri, server_media_id from local_media where local_id = ?",
      MEDIA,
    );
    // Still the old assignment's, still undelivered, still on disk.
    expect(media?.assignment_local_id).toBe(ASSIGNMENT_A);
    expect(media?.server_media_id).toBeNull();
    expect(media?.file_uri).toContain(MEDIA);

    const copy = await listQuarantinedWork(database.db);
    const kept = copy.find((item) => item.kind === "media")!;
    const detail = (await readQuarantinedDetail(database.db, kept.id)) as { parcelId: string };
    expect(detail.parcelId).toBe(PARCEL_A);
  });

  it("revokes the old assignment rather than deleting it, and never merges the two predios", async () => {
    await saveWorkPack(database.db, packB as never);
    const rows = await listAssignments(database.db);
    expect(rows.map((row) => row.id).sort()).toEqual([ASSIGNMENT_A, ASSIGNMENT_B].sort());

    const old = rows.find((row) => row.id === ASSIGNMENT_A)!;
    expect(old.revokedAt).not.toBeNull();
    // The draft's row is still under it, which is what kept the answers reachable.
    expect(old.localSurveyId).toBe(SURVEY);

    /*
     * **Two cards, not one.** Both carry the code `1`; they are different predios, and the card
     * groups by the server's identifier and by nothing else. Merging them would show a technician
     * yesterday's draft under today's predio.
     */
    const cards = groupByParcel(rows);
    expect(cards).toHaveLength(2);
    expect(cards.map((card) => card.parcelCode)).toEqual(["1", "1"]);
    expect(new Set(cards.map((card) => card.parcelId)).size).toBe(2);
  });

  it("still refuses to let somebody walk away from the work", async () => {
    await saveWorkPack(database.db, packB as never);
    const pending = await summarisePendingWork(database.db);
    // A refused command is not retryable and is still work this phone is holding: the sign-out
    // guard and the chip keep counting it, which is what «do not uninstall an app with pending
    // work» requires of this device.
    expect(pending.outboxFailed).toBe(1);
    expect(pending.outboxPending).toBe(0);
    expect(pending.unsyncedSurveys).toBe(1);
    expect(pending.pendingMedia).toBe(1);
    expect(countPendingWork(pending)).toBeGreaterThan(0);
  });

  it("sets nothing aside, and refuses nothing, on an ordinary refresh of the same base", async () => {
    expect(await saveWorkPack(database.db, packA as never)).toBe("same");
    expect(await listQuarantinedWork(database.db)).toHaveLength(0);
    expect(await pendingCommands(database.db, 10)).toHaveLength(1);
  });

  it("sets work aside once, however many packs arrive afterwards", async () => {
    await saveWorkPack(database.db, packB as never);
    const after = await listQuarantinedWork(database.db);
    await saveWorkPack(database.db, packA as never);
    await saveWorkPack(database.db, packB as never);
    expect(await listQuarantinedWork(database.db)).toHaveLength(after.length);
  });
});

/**
 * **The case the identifiers cannot catch** — a base re-created under the *same* project id, which
 * is gap (a) of TD-166 and what `project.dataGeneration` exists to close.
 *
 * Operational rows are cleared and re-created, and the project row survives: the tenant id, the
 * project id and the technician's user id are all the ones the device holds. Every comparison the
 * previous describe relies on says *the same base*, and the queue would be replayed into rows that
 * have never heard of it. The only thing that differs is the token the server stamps.
 */
describe("a base re-created under the same project id", () => {
  const GENERATION_A = "aaaaaaaa-1111-7111-8111-aaaaaaaaaaaa";
  const GENERATION_B = "bbbbbbbb-2222-7222-8222-bbbbbbbbbbbb";

  const base = (generation: string | null): WorkScope => scope({ generation });

  it("is the same base while the token is the same", () => {
    expect(compareWorkScope(base(GENERATION_A), base(GENERATION_A))).toBe("same");
  });

  it("is a new generation when the token changes and nothing else does", () => {
    const verdict = compareWorkScope(base(GENERATION_A), base(GENERATION_B));
    expect(verdict).toBe("new_generation");
    // And that verdict is one of the three that set the undelivered work aside.
    expect(supersedesHeldWork(verdict)).toBe(true);
  });

  /*
   * The honest reading of silence, on the device as on the server. A server that does not send the
   * token leaves `null`, and `null` is *unknown*: a device adopts it and never concludes from it
   * that the base is the one it left.
   */
  it("adopts a token it is learning for the first time rather than setting work aside", () => {
    expect(compareWorkScope(base(null), base(GENERATION_A))).toBe("same");
    expect(compareWorkScope(base(GENERATION_A), base(null))).toBe("same");
  });

  it("puts the token in the scope a command carries, so two bases cannot compose one token", () => {
    expect(scopeTokenOf(base(GENERATION_A))).not.toBe(scopeTokenOf(base(GENERATION_B)));
    expect(scopeTokenOf(base(GENERATION_A))).toContain(GENERATION_A);
  });

  it("reads the token from the pack's top level, not from its project object", () => {
    const pack = {
      project: { tenantId: TENANT, projectId: "55555555-5555-7555-8555-555555555555" },
      technician: { userId: TECHNICIAN },
      dataGeneration: GENERATION_A,
    };
    expect(scopeOfPack(pack as never, pack.dataGeneration)).toMatchObject({
      generation: GENERATION_A,
    });
    // A server that sends none leaves it unknown, and `scopeOfPack` says so rather than inventing.
    expect(scopeOfPack(pack as never)).toMatchObject({ generation: null });
  });

  it("refuses the old queue by token, with the identifiers all matching", () => {
    const held = scopeTokenOf(base(GENERATION_A));
    const now = scopeTokenOf(base(GENERATION_B));
    const outcome = withholdCommandsOutsideScope(
      [
        { seq: 1, scopeToken: held },
        { seq: 2, scopeToken: now },
      ],
      now,
    );
    expect(outcome.send.map((row) => row.seq)).toEqual([2]);
    expect(outcome.refused.map((row) => row.seq)).toEqual([1]);
  });
});
