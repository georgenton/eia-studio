import { deriveFolio } from "@eia/domain/mobile";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * ## The defect this file exists for
 *
 * `synchronise` began with *if there is no work pack, return*, and the value it returned was an
 * all-zero `SyncOutcome` — including `pendingAfter: 0`. With no pack that was almost true, because
 * every other local entity reads its tenant and project from `work_pack` and there was no request
 * to make. But the zero was reported as a **count**, and the chip that reads it said *Todo
 * sincronizado* on a phone that was holding work.
 *
 * A loose interview makes it plainly false. It belongs to no assignment, nothing may delete it, and
 * it carries its own tenant, project and technician on its own row — so it is deliverable on a
 * device whose pack was replaced by a project switch, and on the clean installation this wave was
 * built for, which has no pack at all. Leaving a day of interviews unsent because the *parcel* half
 * has no pack would be losing work to an unrelated absence.
 *
 * The transport is mocked and the database is real, which is the right way round: what is being
 * asserted is which rows get read, which commands get formed and what the outcome says — not the
 * HTTP client, which has its own seam.
 */

const pushWorkCommands = vi.fn();
const downloadWorkPack = vi.fn();
const pullWork = vi.fn();

/*
 * Three platform modules stubbed, and no more.
 *
 * `expo-crypto`, `expo-constants` and `expo-file-system` reach `react-native`, which ships Flow
 * and cannot be parsed by this runner. They are replaced by the smallest thing that behaves: a
 * uuid generator, the application version, and a file API nothing in this test reaches. Everything
 * the test is actually about — the engine, the queue, the repository, the real SQLite — is the
 * production code.
 */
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

const { synchronise } = await import("../src/sync/engine");
const { insertLooseCapture, readLooseCapture, saveLooseAnswer } =
  await import("../src/db/loose-repo");
const { enqueue, pendingCommands } = await import("../src/db/repo");
const { openTestDatabase } = await import("./support/local-db");
type LocalTestDatabase = Awaited<ReturnType<typeof openTestDatabase>>;

const TENANT = "demo-consultancy";
const PROJECT = "road-a";
const TECHNICIAN = "11111111-1111-7111-8111-111111111111";
const SURVEY = "22222222-2222-7222-8222-222222222222";
const CAPTURE = "33333333-3333-7333-8333-333333333333";

describe("synchronising a device that holds loose work and no pack", () => {
  let database: LocalTestDatabase;

  beforeEach(async () => {
    vi.clearAllMocks();
    database = openTestDatabase();
    await insertLooseCapture(database.db, {
      id: CAPTURE,
      folio: deriveFolio(CAPTURE),
      tenantSlug: TENANT,
      projectSlug: PROJECT,
      technicianUserId: TECHNICIAN,
      surveyVersionId: SURVEY,
      instrumentName: "Ficha socioeconómica",
      declaredRegime: "DEMO_SIMULATION",
      context: { placeReference: "Casa junto a la escuela" },
    });
    await saveLooseAnswer(database.db, CAPTURE, "Q1", { kind: "number", value: 4 }, "4");
    await enqueue(database.db, {
      command: { commandId: "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa", type: "loose.open" },
      entityKind: "loose",
      entityLocalId: CAPTURE,
    });
  });

  afterEach(() => database.close());

  it("pushes the pending loose commands rather than returning that there is nothing to do", async () => {
    pushWorkCommands.mockResolvedValue({
      results: [
        {
          commandId: "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa",
          outcome: "applied",
          conflictReason: null,
          message: null,
        },
      ],
      cursor: { lastSyncAt: "2026-12-11T12:00:00.000Z", serverRevision: 7 },
    });

    const outcome = await synchronise(database.db, TECHNICIAN);

    expect(pushWorkCommands).toHaveBeenCalledTimes(1);
    // The scope came from the capture's own row, because there is no pack to read it from.
    expect(pushWorkCommands.mock.calls[0]?.[0]).toMatchObject({
      tenantSlug: TENANT,
      projectSlug: PROJECT,
    });
    expect(outcome.pushed).toBe(1);
    expect(outcome.settled).toBe(1);
    // And no pull: a pull reconciles assignments and invitations, and this device holds neither.
    expect(pullWork).not.toHaveBeenCalled();
  });

  it("reports what the phone is holding instead of reporting zero", async () => {
    // Nothing is sent — there is no signal in this test, so the push throws — and the count is
    // still the truth. This is the assertion the old early return could not have passed.
    pushWorkCommands.mockRejectedValue(new Error("network request failed"));
    const outcome = await synchronise(database.db, TECHNICIAN);
    expect(outcome.pendingAfter).toBeGreaterThan(0);
    expect(await pendingCommands(database.db, 50)).toHaveLength(1);
  });

  it("keeps the interview when the command could not be delivered", async () => {
    // Losing an assignment never authorizes deleting unconfirmed work, and neither does a failed
    // push. A loose capture belongs to no assignment at all, so there is nothing that could.
    pushWorkCommands.mockRejectedValue(new Error("network request failed"));
    await synchronise(database.db, TECHNICIAN);
    const row = await readLooseCapture(database.db, CAPTURE);
    expect(row?.folio).toBe(deriveFolio(CAPTURE));
    expect(row?.state).toBe("DRAFT");
  });

  it("refuses to push another technician's interviews", async () => {
    // The owner gate, read from the capture's own `technician_user_id` because there is no pack
    // to read it from. A second technician signing in on a colleague's phone sends nothing.
    const outcome = await synchronise(database.db, "99999999-9999-7999-8999-999999999999");
    expect(pushWorkCommands).not.toHaveBeenCalled();
    expect(outcome.error).not.toBeNull();
    // And is told honestly what is being held, rather than that there is nothing.
    expect(outcome.pendingAfter).toBeGreaterThan(0);
  });

  /**
   * **The server says this queue belongs to another base** (TD-166).
   *
   * The refusal arrives inside the ordinary response — every command `rejected` with one closed
   * reason — because nothing was written and the five outcomes already have the shape for it. What
   * this asserts is the part that matters to a technician: the interview is **still here**.
   */
  it("keeps a refused interview and does not retry it for ever", async () => {
    pushWorkCommands.mockResolvedValue({
      results: [
        {
          commandId: "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa",
          outcome: "rejected",
          conflictReason: null,
          message: "stale_data_generation",
          visitId: null,
          instanceId: null,
          instanceStatus: null,
          assignmentStatus: null,
          attemptId: null,
          invitationStatus: null,
        },
      ],
      cursor: "c",
      protocolVersion: 4,
    });

    const outcome = await synchronise(database.db, TECHNICIAN);

    // Nothing was counted as delivered, and the reason is named rather than borrowed.
    expect(outcome.pushed).toBe(0);
    expect(outcome.error).toBe("stale_data_generation");

    // The interview is where it was: not deleted, not marked as sent, not re-attributed.
    const row = await readLooseCapture(database.db, CAPTURE);
    expect(row?.folio).toBe(deriveFolio(CAPTURE));
    expect(row?.state).toBe("DRAFT");

    // And the command is still in the queue rather than settled as a failure of its own: the
    // reconciliation that follows the next pack is what sets it aside, intact.
    expect(await pendingCommands(database.db, 50)).toHaveLength(1);
  });

  /**
   * **The server says this build cannot say which base it means** (TD-166).
   *
   * The second refusal, and it is a different one on purpose: an old base is coordination's to
   * explain, an application from before the current operation is a download. What this asserts is
   * the same part that matters to a technician — the interview is **still here** — plus that the
   * reason reaching the synchronisation screen is the one about the application and not the one
   * about the base.
   */
  it("keeps a refused interview when the application itself is out of date", async () => {
    pushWorkCommands.mockResolvedValue({
      results: [
        {
          commandId: "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa",
          outcome: "rejected",
          conflictReason: null,
          message: "data_generation_not_declared",
          visitId: null,
          instanceId: null,
          instanceStatus: null,
          assignmentStatus: null,
          attemptId: null,
          invitationStatus: null,
        },
      ],
      cursor: "c",
      protocolVersion: 4,
    });

    const outcome = await synchronise(database.db, TECHNICIAN);

    expect(outcome.pushed).toBe(0);
    expect(outcome.error).toBe("data_generation_not_declared");
    expect(outcome.error).not.toBe("stale_data_generation");

    const row = await readLooseCapture(database.db, CAPTURE);
    expect(row?.folio).toBe(deriveFolio(CAPTURE));
    expect(row?.state).toBe("DRAFT");
    expect(await pendingCommands(database.db, 50)).toHaveLength(1);
  });

  it("sends the base it knows, and omits it when it knows none", async () => {
    pushWorkCommands.mockResolvedValue({ results: [], cursor: "c", protocolVersion: 4 });
    await synchronise(database.db, TECHNICIAN);
    const sent = pushWorkCommands.mock.calls[0]?.[0] as { dataGeneration?: string | null };
    /*
     * This device holds loose work and **no pack**, so it has no scope row and no token. `null`
     * rather than a value, and `pushWorkCommands` drops it on the wire: a server reads absence as
     * *this device cannot tell*, never as agreement.
     */
    expect(sent.dataGeneration ?? null).toBeNull();
  });

  it("does not loop over a draft that is only waiting to be linked", async () => {
    // A capture whose commands have all settled has nothing to retry: `retryableNow` counts the
    // outbox, photographs and deliveries, and an unsubmitted draft is in none of them — which is
    // what stops the trigger from firing on its own result for ever.
    const { retryableNow } = await import("../src/core/project-switch");
    const { summarisePendingWork } = await import("../src/db/repo-v4");
    database.raw.exec("update sync_outbox set state = 'DONE'");
    const pendingWork = await summarisePendingWork(database.db);
    expect(retryableNow(pendingWork)).toBe(0);
    // Held and shown, never a trigger.
    expect(pendingWork.unsyncedSurveys).toBe(1);
  });
});
