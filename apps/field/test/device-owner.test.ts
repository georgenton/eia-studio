import { describe, expect, it } from "vitest";

import { clearDeviceForNewTechnician, decideDeviceOwner } from "../src/core/device-owner";
import { EMPTY_PENDING, type PendingWorkSummary } from "../src/core/project-switch";

const NOBODY = EMPTY_PENDING;
const A = "01932f4e-0000-7000-8000-00000000000a";
const B = "01932f4e-0000-7000-8000-00000000000b";

describe("decideDeviceOwner", () => {
  it("lets the same technician back in", () => {
    expect(decideDeviceOwner({ sessionUserId: A, localUserId: A, pending: NOBODY })).toEqual({
      kind: "same",
    });
  });

  it("lets the same technician back in while holding unsent work", () => {
    expect(
      decideDeviceOwner({
        sessionUserId: A,
        localUserId: A,
        pending: { ...NOBODY, unsyncedSurveys: 3 },
      }),
    ).toEqual({ kind: "same" });
  });

  it("has nobody to displace on a device that holds no pack", () => {
    expect(decideDeviceOwner({ sessionUserId: A, localUserId: null, pending: NOBODY })).toEqual({
      kind: "same",
    });
  });

  it("says nothing while the session is still resolving", () => {
    expect(decideDeviceOwner({ sessionUserId: null, localUserId: A, pending: NOBODY })).toEqual({
      kind: "same",
    });
  });

  it("lets a second technician clear a device whose work is all delivered", () => {
    expect(decideDeviceOwner({ sessionUserId: B, localUserId: A, pending: NOBODY })).toEqual({
      kind: "clearable",
    });
  });

  it("refuses, and counts, when the previous technician is still holding work", () => {
    expect(
      decideDeviceOwner({
        sessionUserId: B,
        localUserId: A,
        pending: { ...NOBODY, outboxPending: 1, pendingMedia: 2 },
      }),
    ).toEqual({ kind: "blocked", total: 3 });
  });

  it("counts a failed command and an unsent draft as work, not as nothing", () => {
    expect(
      decideDeviceOwner({
        sessionUserId: B,
        localUserId: A,
        pending: { ...NOBODY, outboxFailed: 1, unsyncedSurveys: 1 },
      }),
    ).toEqual({ kind: "blocked", total: 2 });
  });
});

/**
 * Erasing is decided when the finger lands, not when the screen was built.
 *
 * The screen receives a decision taken at render time and used to wipe on the strength of it. In
 * between, a photograph finishing its copy out of the camera cache, or a command failing its last
 * retry, writes pending work into the very database about to be deleted. An independent review
 * observed on 11 December 2026 that nothing looked again.
 *
 * The assertion that matters in each of these is not the returned value — it is that `wipe` was
 * never called. A refusal that still deleted would be worse than no check at all, because the
 * screen would then be reporting a safety it did not provide.
 */
describe("clearing a device re-reads SQLite at the moment of the action", () => {
  const summary = (over: Partial<PendingWorkSummary> = {}) => ({ ...EMPTY_PENDING, ...over });

  it("the screen thought it was clearable; a photograph arrived first; nothing is deleted", async () => {
    let wiped = 0;
    const outcome = await clearDeviceForNewTechnician({
      // What the database says *now* — a photograph that was still copying when the screen rendered.
      readPending: async () => summary({ pendingMedia: 1 }),
      wipe: async () => {
        wiped += 1;
      },
    });
    expect(outcome).toEqual({ kind: "refused", total: 1 });
    expect(wiped).toBe(0);
  });

  it("a sheet captured in the meantime also stops it, and is counted", async () => {
    let wiped = 0;
    const outcome = await clearDeviceForNewTechnician({
      readPending: async () => summary({ unsyncedSurveys: 2, outboxFailed: 1 }),
      wipe: async () => {
        wiped += 1;
      },
    });
    expect(outcome).toEqual({ kind: "refused", total: 3 });
    expect(wiped).toBe(0);
  });

  it("still empty when asked again: the pack is only a copy, so it goes", async () => {
    let wiped = 0;
    const outcome = await clearDeviceForNewTechnician({
      readPending: async () => EMPTY_PENDING,
      wipe: async () => {
        wiped += 1;
      },
    });
    expect(outcome).toEqual({ kind: "cleared" });
    expect(wiped).toBe(1);
  });

  it("reads before it writes, never the other way round", async () => {
    const order: string[] = [];
    await clearDeviceForNewTechnician({
      readPending: async () => {
        order.push("read");
        return EMPTY_PENDING;
      },
      wipe: async () => {
        order.push("wipe");
      },
    });
    expect(order).toEqual(["read", "wipe"]);
  });

  it("two taps at once cannot wipe against a check only the first one passed", async () => {
    /*
     * Each call does its own read, so a second tap that lands after work appeared is refused on
     * its own evidence rather than riding on the first tap's. The screen also holds a ref so the
     * second tap never starts; this asserts the operation is safe even when it does.
     */
    let wiped = 0;
    const answers = [EMPTY_PENDING, summary({ pendingMedia: 1 })];
    const deps = {
      readPending: async () => answers.shift() ?? EMPTY_PENDING,
      wipe: async () => {
        wiped += 1;
      },
    };
    const [first, second] = await Promise.all([
      clearDeviceForNewTechnician(deps),
      clearDeviceForNewTechnician(deps),
    ]);
    expect([first.kind, second.kind].sort()).toEqual(["cleared", "refused"]);
    expect(wiped).toBe(1);
  });

  it("what is refused stays recoverable: the previous technician signs in and is the same owner", async () => {
    // The work is still there, so when A comes back the device is theirs again, pending and all.
    expect(
      decideDeviceOwner({
        sessionUserId: A,
        localUserId: A,
        pending: summary({ pendingMedia: 1, unsyncedSurveys: 1 }),
      }),
    ).toEqual({ kind: "same" });
  });
});
