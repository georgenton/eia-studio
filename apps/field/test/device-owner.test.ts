import { describe, expect, it } from "vitest";

import { decideDeviceOwner } from "../src/core/device-owner";
import { EMPTY_PENDING } from "../src/core/project-switch";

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
