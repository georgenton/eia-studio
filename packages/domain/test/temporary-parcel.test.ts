import { describe, expect, it } from "vitest";

import {
  assertTemporaryParcelDecisionAllowed,
  deriveTemporaryFolio,
  isTemporaryFolio,
  readTemporaryParcelState,
  TEMPORARY_FOLIO_PREFIX,
  temporaryParcelContextSchema,
  type TemporaryParcelDecision,
} from "../src/field/temporary-parcel";

const ID = "018f6e4b-9c2d-7a55-8e16-7c8d9e0f1a2b";

describe("the folio of a parcel nobody has mapped", () => {
  it("is derived from the identifier, so it exists in airplane mode and never changes", () => {
    const folio = deriveTemporaryFolio(ID);
    expect(folio).toBe(deriveTemporaryFolio(ID));
    expect(folio.startsWith(TEMPORARY_FOLIO_PREFIX)).toBe(true);
    expect(folio).toHaveLength(TEMPORARY_FOLIO_PREFIX.length + 6);
  });

  it("reads out loud: no I, no L, no O, no U", () => {
    const symbols = deriveTemporaryFolio(ID).slice(TEMPORARY_FOLIO_PREFIX.length);
    expect(symbols).not.toMatch(/[ILOU]/);
  });

  it("tells two placeholders declared seconds apart apart", () => {
    // Both UUID v7, same millisecond prefix, different random tail. Deriving from the front would
    // give the same folio for both, which is the one thing a folio must not do.
    const a = deriveTemporaryFolio("018f6e4b-9c2d-7a55-8e16-7c8d9e0f1a2b");
    const b = deriveTemporaryFolio("018f6e4b-9c2d-7a55-8e16-7c8d9e0f1a2c");
    expect(a).not.toBe(b);
  });

  /**
   * The guarantee the December order asks for in as many words: *never turn the TMP folio into a
   * cadastral number*. It holds by shape — a parcel code in this programme is a number the
   * delivered cartography assigned — and there is no column here to put one in.
   */
  it("is never mistaken for a parcel code", () => {
    expect(isTemporaryFolio(deriveTemporaryFolio(ID))).toBe(true);
    for (const code of ["1", "170", "171", "0", "999", "P-0041", ""]) {
      expect(isTemporaryFolio(code)).toBe(false);
    }
  });

  it("refuses to derive a folio from anything that is not an identifier", () => {
    expect(() => deriveTemporaryFolio("171")).toThrow(/uuid/i);
  });
});

describe("what a technician may say about it", () => {
  it("takes a place and a community, and nothing a name could arrive in", () => {
    const parsed = temporaryParcelContextSchema.safeParse({
      placeReference: "Después del puente, mano derecha",
      communityLabel: "La Bramadora",
      suggestedRoadLabel: "Vía a La Alegría",
      neighbourReference: "Entre el 118 y el 119",
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses a key nobody declared", () => {
    const parsed = temporaryParcelContextSchema.safeParse({
      ownerName: "una persona",
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts a placeholder that says almost nothing, because that is the point", () => {
    expect(temporaryParcelContextSchema.safeParse({}).success).toBe(true);
  });
});

describe("what Cartography decides", () => {
  const justification = "Revisado con la entrega de diciembre y el acta de la asamblea.";

  it("derives the state from the last decision, and starts as a queue", () => {
    expect(readTemporaryParcelState([])).toBe("PENDING_CARTOGRAPHY");
    expect(readTemporaryParcelState([{ decision: "MATCHES_EXISTING_PARCEL" }])).toBe("MATCHED");
    expect(readTemporaryParcelState([{ decision: "AWAITS_NEW_CARTOGRAPHY" }])).toBe(
      "AWAITING_DELIVERY",
    );
    // A change of mind is a newer row, never an edit of the first one.
    expect(
      readTemporaryParcelState([{ decision: "DISMISSED" }, { decision: "AWAITS_NEW_CARTOGRAPHY" }]),
    ).toBe("AWAITING_DELIVERY");
  });

  it("requires a justification somebody could read back", () => {
    expect(
      assertTemporaryParcelDecisionAllowed({
        decision: "AWAITS_NEW_CARTOGRAPHY",
        decisionProjectId: "p1",
        justification: "ok",
      }),
    ).toEqual({ ok: false, refusal: "justification_too_short" });
  });

  it("refuses a match with no parcel, and a parcel with no match", () => {
    expect(
      assertTemporaryParcelDecisionAllowed({
        decision: "MATCHES_EXISTING_PARCEL",
        decisionProjectId: "p1",
        justification,
      }),
    ).toEqual({ ok: false, refusal: "parcel_required_for_match" });
    expect(
      assertTemporaryParcelDecisionAllowed({
        decision: "AWAITS_NEW_CARTOGRAPHY",
        parcel: { projectId: "p1" },
        decisionProjectId: "p1",
        justification,
      }),
    ).toEqual({ ok: false, refusal: "parcel_named_without_match" });
  });

  it("refuses a parcel of another project", () => {
    expect(
      assertTemporaryParcelDecisionAllowed({
        decision: "MATCHES_EXISTING_PARCEL",
        parcel: { projectId: "p2" },
        decisionProjectId: "p1",
        justification,
      }),
    ).toEqual({ ok: false, refusal: "parcel_not_in_this_project" });
  });

  it("accepts the three decisions this module has, and has no fourth", () => {
    const decisions: TemporaryParcelDecision[] = [
      "MATCHES_EXISTING_PARCEL",
      "AWAITS_NEW_CARTOGRAPHY",
      "DISMISSED",
    ];
    for (const decision of decisions) {
      const outcome = assertTemporaryParcelDecisionAllowed({
        decision,
        decisionProjectId: "p1",
        justification,
        ...(decision === "MATCHES_EXISTING_PARCEL" ? { parcel: { projectId: "p1" } } : {}),
      });
      expect(outcome).toEqual({ ok: true });
    }
  });
});
