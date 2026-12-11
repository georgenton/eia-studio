import type { CommandResult } from "@eia/field-sync-contract";
import { describe, expect, it } from "vitest";

import {
  backoffFor,
  dispositionFor,
  dispositionForTransportFailure,
  RETRY_BACKOFF_MS,
} from "../src/core/outbox-policy";

const base: Omit<CommandResult, "outcome"> = {
  commandId: "00000000-0000-4000-8000-000000000001",
  visitId: null,
  instanceId: null,
  instanceStatus: null,
  assignmentStatus: null,
  conflictReason: null,
  message: null,
};

describe("what the queue does with each answer", () => {
  it("removes a command the server settled, however it settled it", () => {
    for (const outcome of ["applied", "duplicate", "superseded"] as const) {
      expect(dispositionFor({ ...base, outcome }).kind, outcome).toBe("done");
    }
  });

  it("stops retrying a conflict and keeps the local work", () => {
    const disposition = dispositionFor({
      ...base,
      outcome: "conflict",
      conflictReason: "assignment_reassigned",
      message: "Tu trabajo local se conservó.",
    });
    expect(disposition.kind).toBe("conflict");
    if (disposition.kind === "conflict") {
      expect(disposition.reason).toBe("assignment_reassigned");
      expect(disposition.message).toContain("conservó");
    }
  });

  it("stops retrying something the server refused", () => {
    // The failure this prevents: one impossible command at the head of the queue blocking every
    // command behind it, for ever, while the technician watches a count that never reaches zero.
    expect(dispositionFor({ ...base, outcome: "rejected" }).kind).toBe("failed");
  });

  it("retries a command that never reached the server", () => {
    // The aeroplane-mode case, and the one where re-sending is not merely harmless but required:
    // the device cannot know what the server did, and the `commandId` is what makes asking again
    // free.
    const disposition = dispositionForTransportFailure({
      kind: "no_response",
      detail: "network request failed",
    });
    expect(disposition.kind).toBe("retry");
  });

  /*
   * ## The four causes, told apart
   *
   * Until this existed every outcome was a retry, so a 401 — a session expired or revoked — was
   * handled as a lost signal: the commands stayed PENDING, the automatic trigger fired again the
   * moment anything changed, and the device retried a request that could never succeed for as long
   * as the technician held it. Nothing was lost and nothing arrived.
   *
   * They are four because they ask four different things of the person holding the phone.
   */
  it("pauses rather than retrying when the device's standing is withdrawn", () => {
    for (const status of [401, 403]) {
      const disposition = dispositionForTransportFailure({
        kind: "status",
        status,
        detail: "unauthorized",
      });
      expect(disposition.kind).toBe("paused");
      if (disposition.kind === "paused") expect(disposition.reason).toBe("reauthenticate");
    }
  });

  it("pauses on an upload authorization that no longer exists", () => {
    const disposition = dispositionForTransportFailure({
      kind: "status",
      status: 410,
      detail: "gone",
    });
    expect(disposition.kind).toBe("paused");
    if (disposition.kind === "paused") expect(disposition.reason).toBe("upload_link_expired");
  });

  it("retries a temporary service failure, because a 5xx is not a decision", () => {
    for (const status of [408, 429, 500, 503]) {
      expect(
        dispositionForTransportFailure({ kind: "status", status, detail: "unwell" }).kind,
      ).toBe("retry");
    }
  });

  it("stops automatically on a status that means the command itself is wrong", () => {
    // A 400 or a 413 is the command being wrong rather than the connection, so it is not retried
    // and not paused: a person is told. This is why the rule is not simply "retry unless 401".
    expect(
      dispositionForTransportFailure({ kind: "status", status: 400, detail: "bad" }).kind,
    ).toBe("failed");
  });
});

describe("backoff", () => {
  it("starts immediately and levels off rather than growing without bound", () => {
    expect(backoffFor(0)).toBe(0);
    expect(backoffFor(1)).toBeGreaterThan(0);
    expect(backoffFor(99)).toBe(RETRY_BACKOFF_MS[RETRY_BACKOFF_MS.length - 1]);
    for (let i = 1; i < RETRY_BACKOFF_MS.length; i += 1) {
      expect(backoffFor(i)).toBeGreaterThan(backoffFor(i - 1));
    }
  });
});
