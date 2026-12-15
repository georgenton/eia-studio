import { describe, expect, it } from "vitest";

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
/*
 * The two blocks that used to follow — *a failed attempt closes what it opened* and *concurrent
 * opens* — exercised **local copies** of `attemptOpen` and of the shared-open memoisation, written
 * inside this file. They described the intended shape and could not fail if the shipped functions
 * stopped having it, which is the one thing a regression test is for.
 *
 * They are replaced by `storage-open-lifecycle.test.ts`, which runs `openLocalDatabase` and
 * `discardLocalDatabase` themselves with only the native boundary replaced — and which, with the
 * productive fix reverted, fails.
 */
