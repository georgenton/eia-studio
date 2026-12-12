import { describe, expect, it } from "vitest";

import {
  assertLooseLinkAllowed,
  assertLooseLinkWithdrawalAllowed,
  deriveFolio,
  FOLIO_PREFIX,
  isFolio,
  looseCaptureContextSchema,
  looseCaptureLinkRequestSchema,
  mayCaptureLoosely,
  readLinkState,
  readLooseCaptureStanding,
} from "../src/field/loose-capture";

describe("the folio", () => {
  it("is derived from the identifier, so the device needs no network to show one", () => {
    const folio = deriveFolio("018f4c2a-7b1d-7e33-9c04-5a6b7c8d9e0f");
    expect(folio).toMatch(/^E-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}$/);
    expect(isFolio(folio)).toBe(true);
  });

  it("is stable: the same identifier always reads the same, so a retry cannot mint a second one", () => {
    const id = "018f4c2a-7b1d-7e33-9c04-5a6b7c8d9e0f";
    expect(deriveFolio(id)).toBe(deriveFolio(id));
  });

  /**
   * The reason the derivation reads the *low* bits. Two UUID v7s minted in the same session share
   * their timestamp prefix almost entirely; folios taken from the front would differ by one
   * character, which is useless for telling interview A from interview B out loud.
   */
  it("distinguishes two captures made in the same millisecond", () => {
    const a = deriveFolio("018f4c2a-7b1d-7e33-9c04-000000000001");
    const b = deriveFolio("018f4c2a-7b1d-7e33-9c04-ffffffffffff");
    expect(a).not.toBe(b);
    // And they differ in more than the last symbol, so a mis-heard character is not a collision.
    const differing = [...a].filter((character, index) => character !== b[index]).length;
    expect(differing).toBeGreaterThan(1);
  });

  it("uses no character a person could mishear: no I, L, O or U", () => {
    const alphabet = new Set<string>();
    for (let n = 0; n < 400; n += 1) {
      const hex = n.toString(16).padStart(12, "0");
      for (const character of deriveFolio(`018f4c2a-7b1d-7e33-9c04-${hex}`).slice(2)) {
        alphabet.add(character);
      }
    }
    for (const forbidden of ["I", "L", "O", "U"]) {
      expect(alphabet.has(forbidden)).toBe(false);
    }
  });

  it("carries no name: it is a function of the identifier and nothing else", () => {
    // There is no parameter a respondent's name could enter through — asserted by the signature.
    expect(deriveFolio.length).toBe(1);
    expect(() => deriveFolio("Rosa Chamba")).toThrow(/uuid/);
  });

  it("refuses to derive one from something that is not an identifier", () => {
    expect(() => deriveFolio("")).toThrow();
    expect(() => deriveFolio("018f4c2a7b1d7e339c045a6b7c8d9e")).toThrow();
  });

  it("does not mistake a parcel code for a folio", () => {
    expect(isFolio("023A")).toBe(false);
    expect(isFolio("P-0041")).toBe(false);
    expect(isFolio(`${FOLIO_PREFIX}0123456I`)).toBe(false);
  });
});

describe("what a loose capture may carry", () => {
  it("accepts a place and a community, which is what a technician knows at an assembly", () => {
    const parsed = looseCaptureContextSchema.parse({
      placeReference: "Casa comunal, junto al puente",
      communityLabel: "Comunidad de ejemplo",
      occurredOn: "2026-12-15",
    });
    expect(parsed.communityLabel).toBe("Comunidad de ejemplo");
  });

  it("accepts nothing at all, because the point is answering before knowing anything", () => {
    expect(looseCaptureContextSchema.parse({})).toEqual({});
  });

  /**
   * The control that matters. A loose capture must not become a parallel route for writing
   * identifiable data outside the protections of SECURITY.md §10, so the schema is closed and an
   * unknown key is refused rather than stored.
   */
  it("refuses a key nobody declared, which is how a name would arrive", () => {
    expect(() => looseCaptureContextSchema.parse({ respondentName: "Rosa Chamba" })).toThrow();
    expect(() => looseCaptureContextSchema.parse({ cedula: "1102334455" })).toThrow();
    expect(() => looseCaptureContextSchema.parse({ latitude: -3.75 })).toThrow();
  });

  it("refuses a date that is not a date", () => {
    expect(() => looseCaptureContextSchema.parse({ occurredOn: "15/12/2026" })).toThrow();
  });
});

describe("where it turned out to belong", () => {
  it("records a road by label, because when only the axis exists there is no parcel to name", () => {
    const parsed = looseCaptureLinkRequestSchema.parse({
      linkKind: "ROAD",
      roadLabel: "Puente del Amor - Los Hachos",
      isPrimary: true,
      reason: "asamblea celebrada en la via",
    });
    expect(parsed.linkKind).toBe("ROAD");
  });

  it("will not take a parcel without a parcel, nor a road without a label", () => {
    expect(() =>
      looseCaptureLinkRequestSchema.parse({
        linkKind: "PARCEL",
        isPrimary: true,
        reason: "porque",
      }),
    ).toThrow();
    expect(() =>
      looseCaptureLinkRequestSchema.parse({ linkKind: "ROAD", isPrimary: true, reason: "porque" }),
    ).toThrow();
  });

  it("demands a reason, because a link is a decision about somebody else's work", () => {
    expect(() =>
      looseCaptureLinkRequestSchema.parse({
        linkKind: "ROAD",
        roadLabel: "Via",
        isPrimary: true,
        reason: "ok",
      }),
    ).toThrow();
  });

  it("reads unlinked as a resting state, not an error", () => {
    expect(readLinkState([])).toBe("UNLINKED");
    expect(readLinkState([{ linkKind: "ROAD", isPrimary: true }])).toBe("LINKED_TO_ROAD");
    expect(readLinkState([{ linkKind: "PARCEL", isPrimary: true }])).toBe("LINKED_TO_PARCEL");
  });

  it("ignores a superseded link when reading the state", () => {
    expect(
      readLinkState([
        { linkKind: "ROAD", isPrimary: false },
        { linkKind: "PARCEL", isPrimary: true },
      ]),
    ).toBe("LINKED_TO_PARCEL");
  });
});

describe("the rules", () => {
  const author = "11111111-1111-7111-8111-111111111111";
  const otherTechnician = "22222222-2222-7222-8222-222222222222";
  const coordination = "33333333-3333-7333-8333-333333333333";
  const submitted = {
    capture: { capturedByUserId: author },
    actor: { userId: coordination, mayDecideForOthers: true },
    captureProjectId: "p1",
  };

  it("allows coordination to place an interview that arrived", () => {
    expect(assertLooseLinkAllowed(submitted)).toEqual({ ok: true });
  });

  /**
   * The circle this closes: an interview whose parcel is not in the cartography cannot be
   * submitted, so under the old rule it could never be placed, so cartography never saw it, so the
   * number never arrived. Placing is not delivering — no visit, no answer sent, no assignment
   * consumed, no coverage — so a destination recorded while the interview is open settles nothing
   * about the answers.
   */
  it("lets the author place their own unfinished interview", () => {
    expect(
      assertLooseLinkAllowed({
        capture: { capturedByUserId: author },
        actor: { userId: author, mayDecideForOthers: false },
        captureProjectId: "p1",
      }),
    ).toEqual({ ok: true });
  });

  it("refuses another technician, who may decide nothing about this work", () => {
    expect(
      assertLooseLinkAllowed({
        capture: { capturedByUserId: author },
        actor: { userId: otherTechnician, mayDecideForOthers: false },
        captureProjectId: "p1",
      }),
    ).toEqual({ ok: false, refusal: "another_technicians_capture" });
  });

  it("withdraws a placement, and refuses to withdraw what was never placed", () => {
    const mine = {
      capture: { capturedByUserId: author },
      actor: { userId: author, mayDecideForOthers: false },
    };
    expect(assertLooseLinkWithdrawalAllowed({ ...mine, liveLink: { exists: true } })).toEqual({
      ok: true,
    });
    expect(assertLooseLinkWithdrawalAllowed({ ...mine, liveLink: { exists: false } })).toEqual({
      ok: false,
      refusal: "no_live_link_to_withdraw",
    });
    expect(
      assertLooseLinkWithdrawalAllowed({
        capture: { capturedByUserId: author },
        actor: { userId: otherTechnician, mayDecideForOthers: false },
        liveLink: { exists: true },
      }),
    ).toEqual({ ok: false, refusal: "another_technicians_capture" });
  });

  it("refuses a parcel of another project", () => {
    expect(assertLooseLinkAllowed({ ...submitted, parcel: { projectId: "p2" } })).toEqual({
      ok: false,
      refusal: "parcel_of_another_project",
    });
  });

  it("refuses to correct a link that does not exist, or one already corrected", () => {
    expect(
      assertLooseLinkAllowed({
        ...submitted,
        supersedes: { exists: false, alreadySuperseded: false },
      }),
    ).toEqual({ ok: false, refusal: "superseded_link_not_found" });
    expect(
      assertLooseLinkAllowed({
        ...submitted,
        supersedes: { exists: true, alreadySuperseded: true },
      }),
    ).toEqual({ ok: false, refusal: "superseded_link_already_superseded" });
  });

  /**
   * GPS may suggest a candidate; it never decides one. The enforcement is that there is nowhere in
   * the input for a coordinate to have chosen on somebody's behalf — the location of an assembly is
   * not the location of a parcel.
   */
  it("takes no coordinate, so a position cannot decide a destination", () => {
    const refused = assertLooseLinkAllowed({
      ...submitted,
      // @ts-expect-error -- a coordinate is not part of this decision, and that is the point
      latitude: -3.75,
      longitude: -78.76,
    });
    expect(refused).toEqual({ ok: true });
  });

  it("answers a published questionnaire and refuses a draft", () => {
    expect(mayCaptureLoosely({ surveyVersion: { status: "PUBLISHED" } })).toBe(true);
    expect(mayCaptureLoosely({ surveyVersion: { status: "DRAFT" } })).toBe(false);
  });

  /**
   * The absence is the feature: capturing loosely requires no campaign, no assignment, no parcel,
   * no visit and no geometry, and the input has nowhere to put any of them.
   */
  it("requires neither campaign, assignment, parcel, visit nor geometry", () => {
    expect(Object.keys({ surveyVersion: { status: "PUBLISHED" } })).toEqual(["surveyVersion"]);
    expect(mayCaptureLoosely({ surveyVersion: { status: "PUBLISHED" } })).toBe(true);
  });
});

describe("three axes, and the line a card shows", () => {
  const standing = (
    over: Partial<Parameters<typeof readLooseCaptureStanding>[0]> = {},
  ): ReturnType<typeof readLooseCaptureStanding> =>
    readLooseCaptureStanding({
      serverAcknowledged: true,
      submitted: false,
      linkState: "UNLINKED",
      photosPending: 0,
      ...over,
    });

  it("never says «backed up» on the device's own belief", () => {
    // The sentence a technician trusts when they decide it is safe to stop worrying.
    const held = standing({
      serverAcknowledged: false,
      submitted: true,
      linkState: "LINKED_TO_PARCEL",
    });
    expect(held.sync).toBe("HELD_ON_DEVICE");
    expect(held.headline).toBe("HELD_ON_DEVICE");
    // And the interview axis still says what the technician did, which is a separate fact.
    expect(held.interview).toBe("SUBMITTED");
  });

  it("distinguishes waiting for cartography from being unfinished", () => {
    const waiting = standing();
    expect(waiting.headline).toBe("AWAITING_CARTOGRAPHY");
    expect(waiting.interview).toBe("DRAFT");
    expect(waiting.territorial).toBe("UNLINKED");
    const placed = standing({ linkState: "LINKED_TO_PARCEL" });
    expect(placed.headline).toBe("BACKED_UP");
    const road = standing({ linkState: "LINKED_TO_ROAD" });
    expect(road.headline).toBe("BACKED_UP");
  });

  it("says «sent» only for an interview the server has and the technician finished", () => {
    expect(standing({ submitted: true, linkState: "LINKED_TO_PARCEL" }).headline).toBe("SUBMITTED");
    expect(standing({ submitted: true }).headline).toBe("SUBMITTED");
  });

  it("counts the photographs apart, because answers arriving is not photographs arriving", () => {
    const withPhotos = standing({ linkState: "LINKED_TO_PARCEL", photosPending: 3 });
    expect(withPhotos.headline).toBe("BACKED_UP");
    expect(withPhotos.photosPending).toBe(3);
    expect(standing({ photosPending: -2 }).photosPending).toBe(0);
  });
});
