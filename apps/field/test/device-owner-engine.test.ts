import { describe, expect, it } from "vitest";

import { decideDeviceOwner, sessionUserId } from "../src/core/device-owner";
import { EMPTY_PENDING, type PendingWorkSummary } from "../src/core/project-switch";

const A = "11111111-1111-7111-8111-111111111111";
const B = "22222222-2222-7222-8222-222222222222";

/**
 * Técnico A and Técnico B on one phone — the scenario, as a decision table.
 *
 * The screen-level gate was already here and already tested. What was not is that the
 * synchronisation engine asks the same question, and the difference mattered: the automatic
 * attempt is an effect, and an effect has already run by the time the render decides which
 * screen to show. B signing in while signal returned started a run over **A's** queue.
 *
 * `ownerRefusal` is not exported — it is three lines inside `synchronise`, where it has to be —
 * so what is asserted here is the rule it applies, the parsing both layers share, and the
 * property that matters: *a refusal protects the work rather than discarding it.*
 */
const withDraft: PendingWorkSummary = { ...EMPTY_PENDING, unsyncedSurveys: 1 };
const withPhoto: PendingWorkSummary = { ...EMPTY_PENDING, pendingMedia: 1 };

describe("Técnico A's work on a phone Técnico B signs in to", () => {
  it("A holding a draft and a photograph: B is refused, and the count names what a wipe would cost", () => {
    const decision = decideDeviceOwner({
      sessionUserId: B,
      localUserId: A,
      pending: { ...EMPTY_PENDING, unsyncedSurveys: 1, pendingMedia: 1 },
    });
    expect(decision.kind).toBe("blocked");
    expect(decision.kind === "blocked" && decision.total).toBe(2);
  });

  it("a draft alone is enough to refuse", () => {
    expect(decideDeviceOwner({ sessionUserId: B, localUserId: A, pending: withDraft }).kind).toBe(
      "blocked",
    );
  });

  it("a pending photograph alone is enough to refuse", () => {
    expect(decideDeviceOwner({ sessionUserId: B, localUserId: A, pending: withPhoto }).kind).toBe(
      "blocked",
    );
  });

  it("everything delivered: the pack is only a copy of what the server holds, so B may clear it", () => {
    expect(
      decideDeviceOwner({ sessionUserId: B, localUserId: A, pending: EMPTY_PENDING }).kind,
    ).toBe("clearable");
  });

  it("A signing back in finds their own phone, whatever is pending", () => {
    expect(decideDeviceOwner({ sessionUserId: A, localUserId: A, pending: withDraft }).kind).toBe(
      "same",
    );
  });

  it("a session still resolving is nobody, and nobody displaces anybody", () => {
    expect(
      decideDeviceOwner({ sessionUserId: null, localUserId: A, pending: withDraft }).kind,
    ).toBe("same");
  });

  it("a phone holding no pack has no owner to displace", () => {
    expect(
      decideDeviceOwner({ sessionUserId: B, localUserId: null, pending: EMPTY_PENDING }).kind,
    ).toBe("same");
  });
});

describe("the session both layers read", () => {
  it("reads the technician from a resolved session", () => {
    expect(sessionUserId({ user: { id: A } })).toBe(A);
  });

  it("an unresolved session is nobody — never an empty string that could match a stored blank", () => {
    expect(sessionUserId(null)).toBeNull();
    expect(sessionUserId(undefined)).toBeNull();
    expect(sessionUserId({})).toBeNull();
    expect(sessionUserId({ user: null })).toBeNull();
    expect(sessionUserId({ user: { id: "" } })).toBeNull();
    expect(sessionUserId({ user: { id: 7 } })).toBeNull();
  });
});
