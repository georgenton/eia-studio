import { describe, expect, it, vi } from "vitest";

import {
  isNotEncrypted,
  mayRetryByHand,
  NOT_ENCRYPTED_ERROR_NAME,
  planStorageOpenRetry,
  STORAGE_OPEN_ATTEMPTS,
} from "../src/core/storage-open";

/**
 * Reopening the local storage after a failed attempt (ADR-054).
 *
 * The failure this is about: on 15 December 2026 a force-stop followed by an immediate relaunch,
 * with three items pending, left the application on *No se pudo abrir el almacenamiento local*
 * with no way forward except the one the text itself suggested — reinstall. Reinstalling deletes
 * the encrypted database, the drafts, the photographs and the queue.
 *
 * These assertions are about the decision, which is the part that can be checked without a
 * handset: a transient failure is retried, an unencrypted database never is, and the two produce
 * different screens. What the emulator still has to show is the recovery itself.
 */
function notEncrypted(): Error {
  const error = new Error("the local database opened without encryption");
  error.name = NOT_ENCRYPTED_ERROR_NAME;
  return error;
}

/** What a half-torn-down native connector actually throws. */
const TRANSIENT = new Error("Call to function 'NativeDatabase.execAsync' has been rejected");

describe("planning the next attempt", () => {
  it("retries a transient failure, with a growing and bounded wait", () => {
    const delays: number[] = [];
    for (let attempt = 1; attempt < STORAGE_OPEN_ATTEMPTS; attempt += 1) {
      const plan = planStorageOpenRetry(TRANSIENT, attempt);
      expect(plan.kind).toBe("retry");
      if (plan.kind !== "retry") return;
      expect(plan.nextAttempt).toBe(attempt + 1);
      delays.push(plan.delayMs);
    }
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    expect(delays.at(-1)).toBeLessThanOrEqual(2_000);
    // The whole automatic wait is short enough that a technician does not think it has hung.
    expect(delays.reduce((a, b) => a + b, 0)).toBeLessThan(3_000);
  });

  it("stops after the last attempt, and lets the person try by hand", () => {
    const plan = planStorageOpenRetry(TRANSIENT, STORAGE_OPEN_ATTEMPTS);
    expect(plan).toEqual({ kind: "stop", reason: "attempts-exhausted" });
    if (plan.kind !== "stop") return;
    expect(mayRetryByHand(plan.reason)).toBe(true);
  });

  /**
   * The one failure that is not transient, and the guarantee that must not move: a build that
   * cannot encrypt is refused, and retrying it would be insisting on storing answers in the
   * clear (SECURITY.md §10e).
   */
  it("never retries a database that opened unencrypted, on the first attempt or any other", () => {
    for (const attempt of [1, 2, STORAGE_OPEN_ATTEMPTS]) {
      const plan = planStorageOpenRetry(notEncrypted(), attempt);
      expect(plan).toEqual({ kind: "stop", reason: "not-encrypted" });
    }
    expect(mayRetryByHand("not-encrypted")).toBe(false);
    expect(isNotEncrypted(notEncrypted())).toBe(true);
    expect(isNotEncrypted(TRANSIENT)).toBe(false);
  });
});

/**
 * The defect underneath the screen.
 *
 * `openDatabaseAsync` hands back a native connector **before** anyone knows whether the key
 * works, whether the file is encrypted and whether the migrations run. When one of those threw,
 * the connector stayed open with nobody holding a reference to it — and the next open of the
 * same name met a half-built one. This is that path, with the real call order and a fake that
 * records whether the handle was closed.
 */
describe("a failed attempt closes what it opened", () => {
  interface FakeHandle {
    closed: number;
    execAsync: (sql: string) => Promise<void>;
    closeAsync: () => Promise<void>;
  }

  function handle(failOn: string): FakeHandle {
    const h: FakeHandle = {
      closed: 0,
      async execAsync(sql: string) {
        if (sql.includes(failOn)) throw TRANSIENT;
      },
      async closeAsync() {
        h.closed += 1;
      },
    };
    return h;
  }

  /** The shape of `attemptOpen`, with the three steps that can throw after the handle exists. */
  async function attemptOpen(h: FakeHandle): Promise<FakeHandle> {
    try {
      await h.execAsync("pragma key = \"x'00'\"");
      await h.execAsync("pragma journal_mode = WAL; pragma foreign_keys = ON;");
      return h;
    } catch (error: unknown) {
      try {
        await h.closeAsync();
      } catch {
        /* the open already failed */
      }
      throw error;
    }
  }

  it("closes the connector when the key statement fails", async () => {
    const h = handle("pragma key");
    await expect(attemptOpen(h)).rejects.toThrow(/NativeDatabase/);
    expect(h.closed).toBe(1);
  });

  it("closes the connector when a later statement fails", async () => {
    const h = handle("journal_mode");
    await expect(attemptOpen(h)).rejects.toThrow(/NativeDatabase/);
    expect(h.closed).toBe(1);
  });

  it("leaves it open when the attempt succeeds", async () => {
    const h = handle("never");
    await expect(attemptOpen(h)).resolves.toBe(h);
    expect(h.closed).toBe(0);
  });
});

/**
 * Two opens at once are one open and one orphaned connector.
 *
 * A React effect that remounts — strict mode in development, a fast remount in production —
 * can call this twice before the first settles. Both would open the same file and one of the two
 * handles would be lost, which is the other half of the same failure.
 */
describe("concurrent opens", () => {
  function serialised<T>(work: () => Promise<T>): () => Promise<T> {
    let inFlight: Promise<T> | null = null;
    return () => {
      inFlight ??= work().finally(() => {
        inFlight = null;
      });
      return inFlight;
    };
  }

  it("two callers share one attempt", async () => {
    const work = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return "handle";
    });
    const open = serialised(work);
    const [a, b] = await Promise.all([open(), open()]);
    expect(work).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
  });

  it("a later retry starts a fresh attempt rather than replaying the failure", async () => {
    let calls = 0;
    const open = serialised(async () => {
      calls += 1;
      if (calls === 1) throw TRANSIENT;
      return "handle";
    });
    await expect(open()).rejects.toThrow(/NativeDatabase/);
    await expect(open()).resolves.toBe("handle");
    expect(calls).toBe(2);
  });
});
