import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalTestDatabase } from "./support/local-db";

/**
 * **Rotating the project's data generation while the three questionnaires stay the same.**
 *
 * An independent audit asked for this case and was right to: the pull has two branches, and only
 * one of them downloads a full pack. When a cut re-creates the operational base but publishes the
 * *same* three survey versions, nothing about the definitions changed, so the engine takes the
 * cheap branch — and `workPullResponseSchema` has no field for `dataGeneration` at all. Reading
 * the schema says the device cannot learn the new generation that way. This file makes it a
 * behaviour rather than a reading, and then shows what does recover it.
 *
 * What is being asserted is that the gap **fails safely**: the phone keeps declaring the base it
 * was downloaded under, the server refuses the batch whole (ADR-028, migration of 17 December),
 * nothing local is written or lost, and *Actualizar trabajo asignado* — a button the technician
 * already has — downloads the full pack and adopts the new generation.
 *
 * It is deliberately **not** asserted that a delta should adopt a generation silently. Adopting
 * one would re-attribute captures made under the previous base to the new one, which is the exact
 * outcome the refusal exists to prevent.
 */

const pushWorkCommands = vi.fn();
const downloadWorkPack = vi.fn();
const pullWork = vi.fn();

let minted = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `cccccccc-cccc-7ccc-8ccc-${String(minted++).padStart(12, "0")}`,
  digest: vi.fn(),
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
}));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { version: "0.0.0-test", extra: { apiUrl: "https://example.invalid" } } },
}));
vi.mock("expo-file-system/legacy", () => ({
  documentDirectory: "file:///documents/",
  getInfoAsync: vi.fn(async () => ({ exists: true })),
  makeDirectoryAsync: vi.fn(),
  copyAsync: vi.fn(),
  deleteAsync: vi.fn(),
  uploadAsync: vi.fn(),
}));
vi.mock("../src/sync/api", () => ({
  pushWorkCommands: (...args: unknown[]) => pushWorkCommands(...args),
  downloadWorkPack: (...args: unknown[]) => downloadWorkPack(...args),
  pullWork: (...args: unknown[]) => pullWork(...args),
  discoverProjectsForDevice: vi.fn(),
  requestMediaIntent: vi.fn(),
  finalizeMediaUpload: vi.fn(),
  putFileToProvider: vi.fn(),
  TransportError: class TransportError extends Error {},
  ServerError: class ServerError extends Error {
    constructor(
      public readonly status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));

const { synchronise, downloadProject } = await import("../src/sync/engine");
const { saveWorkPack } = await import("../src/db/repo-v4");
const { enqueue } = await import("../src/db/repo");
const { readWorkScope } = await import("../src/db/work-scope-repo");
const { openTestDatabase } = await import("./support/local-db");

const TECHNICIAN = "33333333-3333-7333-8333-333333333333";
const TENANT = "44444444-4444-7444-8444-444444444444";
const PROJECT = "55555555-5555-7555-8555-555555555555";
const VERSION = "66666666-6666-7666-8666-666666666666";
const ASSIGNMENT = "77777777-7777-7777-8777-777777777777";
const PARCEL = "88888888-8888-7888-8888-888888888888";
const COMMAND = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";

/** The base the phone downloaded its day under, and the one the cut created. */
const GENERATION_ANTES = "99999999-9999-7999-8999-999999999999";
const GENERATION_DESPUES = "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";

const assignment = () => ({
  id: ASSIGNMENT,
  status: "PENDING" as const,
  parcel: {
    parcelId: PARCEL,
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
});

/* The same version id, the same definition hash: the cut published the same questionnaire. */
const pack = (generation: string) =>
  ({
    schemaVersion: 4,
    protocolVersion: 4,
    technician: { userId: TECHNICIAN, email: "tecnico@example.invalid", name: null },
    project: {
      tenantId: TENANT,
      tenantSlug: "vision-ambiental",
      tenantName: "Visión Ambiental",
      projectId: PROJECT,
      projectSlug: "bramadora-la-alegria",
      projectName: "Bramadora – La Alegría",
      locality: null,
    },
    /* Top level, which is where `scopeOfPack` reads it from (`db/repo-v4.ts`). */
    dataGeneration: generation,
    surveyWork: {
      campaign: {
        id: "cccccccc-cccc-7ccc-8ccc-cccccccccccc",
        name: "ENCUESTA SOCIOECONÓMICA",
        offlineMode: "required",
        surveyVersion: {
          id: VERSION,
          versionLabel: "v1",
          templateKey: "encuesta_socioeconomica",
          templateName: "Encuesta socioeconómica",
          definitionHash: "eb5d62cd",
          questions: [],
        },
      },
      assignments: [assignment()],
    },
    surveyWorks: null,
    socializationWork: { invitations: [] },
    catalogues: null,
    validity: {
      issuedAt: "2026-12-17T00:00:00.000Z",
      expiresAt: "2026-12-24T00:00:00.000Z",
      basis: "window",
    },
    cursor: "c",
  }) as never;

describe("a cut that keeps the same three questionnaires", () => {
  let database: LocalTestDatabase;

  beforeEach(async () => {
    vi.clearAllMocks();
    database = openTestDatabase();
    await saveWorkPack(database.db, pack(GENERATION_ANTES), "download");
    await enqueue(database.db, {
      command: { commandId: COMMAND, type: "visit.start" },
      entityKind: "visit",
      entityLocalId: ASSIGNMENT,
    });
  });

  afterEach(() => database.close());

  it("does not learn the new generation from a delta, and keeps declaring the one it holds", async () => {
    pushWorkCommands.mockResolvedValue({
      results: [{ commandId: COMMAND, outcome: "applied", conflictReason: null, message: null }],
      cursor: { lastSyncAt: "2026-12-17T12:00:00.000Z", serverRevision: 2 },
    });
    /*
     * The server has rotated. Its delta answers the same version with the same assignment — and
     * carries no generation, because the schema has no field for one.
     */
    pullWork.mockResolvedValue({
      surveyChanges: null,
      surveyChangesList: [{ surveyVersionId: VERSION, assignments: [assignment()] }],
      revokedAssignmentIds: [],
      socializationWork: { invitations: [] },
      revokedInvitationIds: [],
      captureRegime: null,
      validity: {
        issuedAt: "2026-12-17T00:00:00.000Z",
        expiresAt: "2026-12-24T00:00:00.000Z",
        basis: "window",
      },
      cursor: "c2",
    });

    await synchronise(database.db, TECHNICIAN);

    // No full pack was fetched: the definitions did not change, so the cheap branch ran.
    expect(downloadWorkPack).not.toHaveBeenCalled();
    // And the phone still belongs to the base it was downloaded under.
    expect(await readWorkScope(database.db)).toMatchObject({ generation: GENERATION_ANTES });
    // Which is what it declared on the way out, and what the server refuses after a cut.
    expect(pushWorkCommands.mock.calls[0]?.[0]).toMatchObject({
      dataGeneration: GENERATION_ANTES,
    });
  });

  it("adopts it when the technician presses Actualizar trabajo asignado", async () => {
    downloadWorkPack.mockResolvedValue({ kind: "pack", pack: pack(GENERATION_DESPUES) });

    const result = await downloadProject(database.db, {
      tenantSlug: "vision-ambiental",
      projectSlug: "bramadora-la-alegria",
    });

    expect(result.ok).toBe(true);
    expect(await readWorkScope(database.db)).toMatchObject({ generation: GENERATION_DESPUES });
  });
});
