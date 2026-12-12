import { describe, expect, it } from "vitest";

import {
  assertAssignmentReleasable,
  assertNarrowAssignmentAllowed,
  assertNarrowReassignmentAllowed,
  CAPTURE_REGIMES,
  FICHA_STATES,
  FICHA_STATE_PRESENTATION,
  groupMyWorkByParcel,
  PROJECT_ROLE_PERMISSIONS,
  resolveCaptureRegime,
  resolveFichaState,
  resolveInstrument,
  resolveParcelHold,
  type InstrumentFacts,
  type MyWorkSheetFacts,
} from "../src";

/**
 * The arithmetic of «un predio, una persona, todas las fichas», without a database.
 *
 * What these assert is mostly *refusals*: the places where the product could have guessed and
 * does not. A guess here would move households onto a questionnaire nobody chose, or attribute
 * one technician's work to another.
 */
const BASE: InstrumentFacts = {
  templateId: "t1",
  templateKey: "afectaciones",
  templateName: "Afectaciones y adquisición de tierras",
  publishedVersions: [],
  openCampaigns: [],
  callerMayOpenCampaign: true,
};

const CAMPAIGN = {
  campaignId: "c1",
  campaignName: "Afectaciones",
  status: "ACTIVE" as const,
  surveyVersionId: "v2",
  surveyVersionLabel: "v2",
  surveyVersionStatus: "PUBLISHED" as const,
};

describe("resolving which version a sheet is handed out against", () => {
  it("takes the version the current campaign names, even when another is published", () => {
    const resolution = resolveInstrument({
      ...BASE,
      publishedVersions: [
        { id: "v1", label: "v1" },
        { id: "v2", label: "v2" },
      ],
      openCampaigns: [CAMPAIGN],
    });
    expect(resolution.kind).toBe("plan");
    if (resolution.kind !== "plan") return;
    // Somebody chose v2 when they opened the campaign. That choice is not re-made here.
    expect(resolution.plan.surveyVersionId).toBe("v2");
    expect(resolution.plan.campaignId).toBe("c1");
    expect(resolution.plan.campaignStatus).toBe("ACTIVE");
  });

  it("prefers the active campaign over a draft of the same sheet", () => {
    const resolution = resolveInstrument({
      ...BASE,
      publishedVersions: [{ id: "v2", label: "v2" }],
      openCampaigns: [
        { ...CAMPAIGN, campaignId: "draft", status: "DRAFT", surveyVersionId: "v1" },
        CAMPAIGN,
      ],
    });
    expect(resolution.kind).toBe("plan");
    if (resolution.kind !== "plan") return;
    expect(resolution.plan.campaignId).toBe("c1");
  });

  it("takes the single published version when there is no campaign yet", () => {
    const resolution = resolveInstrument({
      ...BASE,
      publishedVersions: [{ id: "only", label: "v2" }],
    });
    expect(resolution.kind).toBe("plan");
    if (resolution.kind !== "plan") return;
    expect(resolution.plan.surveyVersionId).toBe("only");
    // Nothing exists to assign into yet; the caller opens it.
    expect(resolution.plan.campaignId).toBeNull();
  });

  it("refuses rather than choosing between two published versions", () => {
    const resolution = resolveInstrument({
      ...BASE,
      publishedVersions: [
        { id: "v1", label: "v1" },
        { id: "v2", label: "v2" },
      ],
    });
    expect(resolution.kind).toBe("blocked");
    if (resolution.kind !== "blocked") return;
    // «The latest» is an ordering, and an ordering is not a decision (ADR-037).
    expect(resolution.blocked.reason).toBe("AMBIGUOUS_PUBLISHED_VERSION");
    expect(resolution.blocked.templateKey).toBe("afectaciones");
  });

  it("names a sheet nobody has published", () => {
    const resolution = resolveInstrument(BASE);
    expect(resolution.kind).toBe("blocked");
    if (resolution.kind !== "blocked") return;
    expect(resolution.blocked.reason).toBe("NO_PUBLISHED_VERSION");
  });

  it("refuses when the caller may not open the campaign the sheet is missing", () => {
    const resolution = resolveInstrument({
      ...BASE,
      publishedVersions: [{ id: "only", label: "v2" }],
      callerMayOpenCampaign: false,
    });
    expect(resolution.kind).toBe("blocked");
    if (resolution.kind !== "blocked") return;
    expect(resolution.blocked.reason).toBe("NO_CAMPAIGN");
  });

  it("refuses a campaign that names a version which is not published", () => {
    const resolution = resolveInstrument({
      ...BASE,
      openCampaigns: [{ ...CAMPAIGN, surveyVersionStatus: "RETIRED" }],
    });
    expect(resolution.kind).toBe("blocked");
    if (resolution.kind !== "blocked") return;
    expect(resolution.blocked.reason).toBe("CAMPAIGN_VERSION_NOT_PUBLISHED");
  });

  it("refuses two drafts of one sheet rather than picking one", () => {
    const resolution = resolveInstrument({
      ...BASE,
      publishedVersions: [{ id: "v2", label: "v2" }],
      openCampaigns: [
        { ...CAMPAIGN, campaignId: "d1", status: "DRAFT" },
        { ...CAMPAIGN, campaignId: "d2", status: "DRAFT" },
      ],
    });
    expect(resolution.kind).toBe("blocked");
    if (resolution.kind !== "blocked") return;
    expect(resolution.blocked.reason).toBe("AMBIGUOUS_CAMPAIGN");
  });
});

describe("is a parcel free to hand to this person", () => {
  const live = (membershipId: string, workStarted = false) => ({
    campaignId: "c",
    assigneeMembershipId: membershipId,
    assigneeName: membershipId === "ana" ? "Ana" : "Pedro",
    workStarted,
  });

  it("is free when nothing is assigned", () => {
    expect(resolveParcelHold({ parcelId: "p", liveAssignments: [] }, "pedro")).toBeNull();
  });

  it("is free when every live assignment already names the same person", () => {
    const hold = resolveParcelHold(
      { parcelId: "p", liveAssignments: [live("pedro"), live("pedro", true)] },
      "pedro",
    );
    // A second click is not a second operation, and their own captured work is not a conflict.
    expect(hold).toBeNull();
  });

  it("is held when somebody else holds it, and names them", () => {
    const hold = resolveParcelHold({ parcelId: "p", liveAssignments: [live("ana")] }, "pedro");
    expect(hold?.reason).toBe("OTHER_RESPONSIBLE");
    expect(hold?.assigneeName).toBe("Ana");
  });

  it("reports captured work rather than mere ownership when both are true", () => {
    const hold = resolveParcelHold(
      { parcelId: "p", liveAssignments: [live("ana"), live("ana", true)] },
      "pedro",
    );
    // The stronger reason, because it names a different door: a revisit, not a reassignment.
    expect(hold?.reason).toBe("WORK_CAPTURED");
  });
});

describe("how one sheet of one parcel is standing", () => {
  it("is unassigned before anybody is asked", () => {
    expect(
      resolveFichaState({
        hasAssignment: false,
        instanceStatus: null,
        correctionRequested: false,
      }),
    ).toBe("UNASSIGNED");
  });

  it("is not started once it is available, which is not a synchronisation debt", () => {
    expect(
      resolveFichaState({ hasAssignment: true, instanceStatus: null, correctionRequested: false }),
    ).toBe("NOT_STARTED");
  });

  it("reads the response's own status", () => {
    expect(
      resolveFichaState({
        hasAssignment: true,
        instanceStatus: "IN_PROGRESS",
        correctionRequested: false,
      }),
    ).toBe("DRAFT");
    expect(
      resolveFichaState({
        hasAssignment: true,
        instanceStatus: "SUBMITTED",
        correctionRequested: false,
      }),
    ).toBe("SUBMITTED");
  });

  it("needs attention when a correction has been asked for", () => {
    expect(
      resolveFichaState({
        hasAssignment: true,
        instanceStatus: "SUBMITTED",
        correctionRequested: true,
      }),
    ).toBe("NEEDS_ATTENTION");
  });

  it("never derives «por sincronizar», which is the device's own state", () => {
    const derived = new Set(
      [null, "IN_PROGRESS" as const, "SUBMITTED" as const].flatMap((status) =>
        [true, false].flatMap((correction) =>
          [true, false].map((assigned) =>
            resolveFichaState({
              hasAssignment: assigned,
              instanceStatus: status,
              correctionRequested: correction,
            }),
          ),
        ),
      ),
    );
    expect(derived.has("PENDING_SYNC")).toBe(false);
  });

  it("gives every state a glyph, so none is readable by colour alone", () => {
    for (const state of FICHA_STATES) {
      expect(FICHA_STATE_PRESENTATION[state].glyph.length).toBeGreaterThan(0);
    }
    expect(new Set(FICHA_STATES.map((s) => FICHA_STATE_PRESENTATION[s].glyph)).size).toBe(
      FICHA_STATES.length,
    );
  });
});

describe("who may assign a parcel", () => {
  it("is the two roles that already decide who goes where, and nobody new", () => {
    const holders = (
      ["COORDINATOR", "PROJECT_DATA_MANAGER", "SOCIAL_SPECIALIST", "FIELD_TECHNICIAN"] as const
    ).filter((role) => PROJECT_ROLE_PERMISSIONS[role].has("field.assignments.manage"));
    // Unchanged by this work: the combined operation widened no role (TENANCY.md §3.1).
    expect(holders).toEqual(["COORDINATOR", "SOCIAL_SPECIALIST"]);
  });

  it("leaves opening and activating a campaign to the coordinator alone", () => {
    expect(PROJECT_ROLE_PERMISSIONS.COORDINATOR.has("field.campaigns.manage")).toBe(true);
    expect(PROJECT_ROLE_PERMISSIONS.SOCIAL_SPECIALIST.has("field.campaigns.manage")).toBe(false);
    expect(PROJECT_ROLE_PERMISSIONS.PROJECT_DATA_MANAGER.has("field.campaigns.manage")).toBe(false);
  });
});

/* ------------------------------------------------------------------------------------------- */

describe("what a campaign opened by the first assignment is", () => {
  it("takes what the person deciding declared", () => {
    expect(resolveCaptureRegime({ declared: "DEMO_SIMULATION", projectRegimes: [] })).toEqual({
      kind: "regime",
      regime: "DEMO_SIMULATION",
      source: "declared",
    });
  });

  it("reads the declaration this project's campaigns already carry", () => {
    expect(
      resolveCaptureRegime({
        declared: null,
        projectRegimes: ["DEMO_SIMULATION", "DEMO_SIMULATION"],
      }),
    ).toEqual({ kind: "regime", regime: "DEMO_SIMULATION", source: "project" });
  });

  it("refuses when nothing declares it, rather than reading the absence of rows as a rehearsal", () => {
    // The defect this closes went the other way — it wrote `LIVE_OPERATIONAL` on an empty base,
    // so the first click of a rehearsal produced live operational rows. «No rows yet, therefore a
    // demo» is the same mistake mirrored, and would be false for every real study's first day.
    expect(resolveCaptureRegime({ declared: null, projectRegimes: [] })).toEqual({
      kind: "undeclared",
    });
  });

  it("refuses a project whose campaigns already disagree with each other", () => {
    expect(
      resolveCaptureRegime({
        declared: null,
        projectRegimes: ["DEMO_SIMULATION", "LIVE_OPERATIONAL"],
      }),
    ).toEqual({ kind: "undeclared" });
  });

  it("refuses a declaration that contradicts the project, instead of overriding it", () => {
    expect(
      resolveCaptureRegime({
        declared: "LIVE_OPERATIONAL",
        projectRegimes: ["DEMO_SIMULATION"],
      }),
    ).toEqual({ kind: "disagrees", projectRegime: "DEMO_SIMULATION" });
  });

  it("ignores a regime a campaign cannot be run under", () => {
    // `HISTORICAL_OBSERVED` is a figure read from a finished study, not an operation somebody is
    // running. An unreadable value must not become a readable guess.
    expect(
      resolveCaptureRegime({ declared: null, projectRegimes: ["HISTORICAL_OBSERVED"] }),
    ).toEqual({ kind: "undeclared" });
  });

  it("offers exactly the two regimes an operation can be", () => {
    expect([...CAPTURE_REGIMES]).toEqual(["DEMO_SIMULATION", "LIVE_OPERATIONAL"]);
  });
});

describe("what the narrow per-campaign acts may no longer leave behind", () => {
  const nobody = { sheetCount: 3, liveAssignments: [], assigneeMembershipId: "a" };

  it("refuses one sheet of a parcel nobody holds on a project that asks three", () => {
    expect(() => assertNarrowAssignmentAllowed(nobody)).toThrow(/partially assigned/);
  });

  it("allows it on a project that asks exactly one", () => {
    expect(() => assertNarrowAssignmentAllowed({ ...nobody, sheetCount: 1 })).not.toThrow();
  });

  it("allows it when it completes a set the same person already holds", () => {
    // The legitimate «move one sheet»: a campaign opened after the parcel was handed over.
    expect(() =>
      assertNarrowAssignmentAllowed({
        ...nobody,
        liveAssignments: [{ assigneeMembershipId: "a" }, { assigneeMembershipId: "a" }],
      }),
    ).not.toThrow();
  });

  it("refuses when a live sheet of the parcel is somebody else's", () => {
    expect(() =>
      assertNarrowAssignmentAllowed({
        ...nobody,
        liveAssignments: [{ assigneeMembershipId: "b" }],
      }),
    ).toThrow(/somebody else/);
  });

  it("refuses moving one sheet of a parcel that has siblings, and names the parcel-wide act", () => {
    expect(() => assertNarrowReassignmentAllowed({ siblingCount: 2 })).toThrow(
      /responsible person/,
    );
  });

  it("still moves a parcel whose only live sheet is the one being moved", () => {
    expect(() => assertNarrowReassignmentAllowed({ siblingCount: 0 })).not.toThrow();
  });
});

describe("the technician's own list, grouped by predio", () => {
  const sheet = (over: Partial<MyWorkSheetFacts> = {}): MyWorkSheetFacts => ({
    assignmentId: "a1",
    parcelId: "p1",
    parcelCode: "P-003",
    sectorLabel: "La Alegría",
    chainageM: 2840,
    instrumentName: "Ficha socioeconómica",
    deliveryOrdinal: null,
    instanceStatus: null,
    correctsAssignmentId: null,
    correctionReason: null,
    ...over,
  });

  it("offers the three in the delivery's order, not in the alphabet's", () => {
    /*
     * The delivered titles, in the order the delivery declares them. Alphabetically the second
     * sheet would come first, so this is the case the web card used to get wrong while the phone
     * got it right — the disagreement between the two clients that ADR-049 exists to end.
     */
    const cards = groupMyWorkByParcel([
      sheet({
        assignmentId: "a2",
        instrumentName: "ANÁLISIS DE PRECIO COMERCIAL DE PREDIOS AFECTADOS",
        deliveryOrdinal: 2,
      }),
      sheet({
        assignmentId: "a1",
        instrumentName: "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS",
        deliveryOrdinal: 1,
      }),
      sheet({
        assignmentId: "a3",
        instrumentName: "SERVICIOS ECOSISTÉMICOS",
        deliveryOrdinal: 3,
      }),
    ]);
    expect(cards[0]!.sheets.map((s) => s.assignmentId)).toEqual(["a1", "a2", "a3"]);
  });

  it("puts a sheet nobody declared a position for last, and never at zero", () => {
    const cards = groupMyWorkByParcel([
      sheet({ assignmentId: "x", instrumentName: "Aaa sin posición", deliveryOrdinal: null }),
      sheet({ assignmentId: "y", instrumentName: "Zzz tercera", deliveryOrdinal: 3 }),
      sheet({ assignmentId: "z", instrumentName: "Mmm primera", deliveryOrdinal: 1 }),
    ]);
    expect(cards[0]!.sheets.map((s) => s.instrumentName)).toEqual([
      "Mmm primera",
      "Zzz tercera",
      "Aaa sin posición",
    ]);
  });

  it("is a total order: two sheets of the same instrument never swap between reloads", () => {
    const rows = [
      sheet({ assignmentId: "b", instrumentName: "Precio comercial", deliveryOrdinal: 2 }),
      sheet({ assignmentId: "a", instrumentName: "Precio comercial", deliveryOrdinal: 2 }),
    ];
    expect(groupMyWorkByParcel(rows)[0]!.sheets.map((s) => s.assignmentId)).toEqual(["a", "b"]);
    expect(groupMyWorkByParcel([...rows].reverse())[0]!.sheets.map((s) => s.assignmentId)).toEqual([
      "a",
      "b",
    ]);
  });

  it("draws one card for three sheets of one predio", () => {
    const cards = groupMyWorkByParcel([
      sheet({ assignmentId: "a1", instrumentName: "Socioeconómica" }),
      sheet({ assignmentId: "a2", instrumentName: "Afectaciones" }),
      sheet({ assignmentId: "a3", instrumentName: "Precio comercial" }),
    ]);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.sheets).toHaveLength(3);
    // With no declared position, by the sheet's own name — so the order is still the same on
    // every reload, which is the whole point of sorting at all.
    expect(cards[0]!.sheets.map((s) => s.instrumentName)).toEqual([
      "Afectaciones",
      "Precio comercial",
      "Socioeconómica",
    ]);
  });

  it("keeps two predios apart even when they print the same code", () => {
    const cards = groupMyWorkByParcel([
      sheet({ assignmentId: "a1", parcelId: "p1", parcelCode: "1" }),
      sheet({ assignmentId: "a2", parcelId: "p2", parcelCode: "1" }),
    ]);
    // Grouping by the code would merge them, and a merged card is a technician filling one
    // predio's sheet believing it is another's.
    expect(cards).toHaveLength(2);
  });

  it("reads *enviada* only when every sheet of the predio is", () => {
    const partly = groupMyWorkByParcel([
      sheet({ assignmentId: "a1", instanceStatus: "SUBMITTED" }),
      sheet({ assignmentId: "a2", instrumentName: "Otra", instanceStatus: null }),
    ]);
    expect(partly[0]!.state).toBe("NOT_STARTED");
    expect(partly[0]!.pending).toBe(1);

    const all = groupMyWorkByParcel([
      sheet({ assignmentId: "a1", instanceStatus: "SUBMITTED" }),
      sheet({ assignmentId: "a2", instrumentName: "Otra", instanceStatus: "SUBMITTED" }),
    ]);
    expect(all[0]!.state).toBe("SUBMITTED");
    expect(all[0]!.pending).toBe(0);
  });

  it("puts the sheet that needs a person first in the card's own state", () => {
    const cards = groupMyWorkByParcel([
      sheet({ assignmentId: "a1", instanceStatus: "SUBMITTED" }),
      // An instance half filled in is `IN_PROGRESS`; the *ficha* state for it is `DRAFT`.
      sheet({ assignmentId: "a2", instrumentName: "B", instanceStatus: "IN_PROGRESS" }),
    ]);
    expect(cards[0]!.state).toBe("DRAFT");
  });

  it("never invents a code for a predio that has none", () => {
    const cards = groupMyWorkByParcel([sheet({ parcelCode: "  " })]);
    expect(cards[0]!.hasCode).toBe(false);
    expect(cards[0]!.parcelCode).toBe("");
  });

  it("marks a revisit as what it is without turning the card into an alarm", () => {
    const cards = groupMyWorkByParcel([
      sheet({ correctsAssignmentId: "a0", correctionReason: "La abscisa no coincide" }),
    ]);
    expect(cards[0]!.sheets[0]!.isCorrection).toBe(true);
    expect(cards[0]!.sheets[0]!.correctionReason).toBe("La abscisa no coincide");
    // The technician holding the revisit has work to do, not an inconsistency to resolve: the
    // desk's `NEEDS_ATTENTION` means somebody has asked for a correction of a filed response.
    expect(cards[0]!.state).toBe("NOT_STARTED");
  });

  it("never derives the device's own state, which the server cannot know", () => {
    const states = groupMyWorkByParcel([
      sheet({ assignmentId: "a1" }),
      sheet({ assignmentId: "a2", instrumentName: "B", instanceStatus: "IN_PROGRESS" }),
      sheet({ assignmentId: "a3", instrumentName: "C", instanceStatus: "SUBMITTED" }),
    ]).flatMap((card) => [card.state, ...card.sheets.map((s) => s.state)]);
    expect(states).not.toContain("PENDING_SYNC");
  });
});

/* ---------------------------------------------------------------------------------------------
 * Giving a parcel back to the pool (TD-169)
 * ------------------------------------------------------------------------------------------ */

describe("a parcel can stop being anybody's — until somebody has been there", () => {
  const planned = {
    status: "PENDING" as const,
    hasVisit: false,
    hasInstance: false,
    hasMedia: false,
    isCorrection: false,
  };

  it("releases a planned assignment nobody has acted on", () => {
    expect(() => assertAssignmentReleasable(planned)).not.toThrow();
  });

  it("releases one the device has acknowledged but nobody has knocked on a door for", () => {
    // `IN_PROGRESS` with no visit is the rehearsal's real case, and keeping it hostage was the bug.
    expect(() => assertAssignmentReleasable({ ...planned, status: "IN_PROGRESS" })).not.toThrow();
  });

  for (const [label, facts] of [
    ["a visit", { hasVisit: true }],
    ["a response", { hasInstance: true }],
    ["a photograph", { hasMedia: true }],
  ] as const) {
    it(`refuses one that already carries ${label}`, () => {
      expect(() => assertAssignmentReleasable({ ...planned, ...facts })).toThrowError(
        /nobody holds/,
      );
    });
  }

  it("refuses a completed sheet and names the revisit rather than the release", () => {
    expect(() => assertAssignmentReleasable({ ...planned, status: "COMPLETED" })).toThrowError(
      /revisit/,
    );
  });

  it("refuses a correction revisit and sends the caller to the request instead", () => {
    expect(() => assertAssignmentReleasable({ ...planned, isCorrection: true })).toThrowError(
      /cancel the request/,
    );
  });

  it("says a cancelled one is already nobody's rather than reporting a success", () => {
    expect(() => assertAssignmentReleasable({ ...planned, status: "CANCELLED" })).toThrowError(
      /already cancelled/,
    );
  });

  /*
   * The two predicates refuse the same facts today and explain them differently, which is the
   * reason they are two functions: moving work would misattribute it, releasing it would orphan
   * it. A reader of the refusal is entitled to the one that applies.
   */
  it("explains a captured sheet as orphaning, not as misattribution", () => {
    let message = "";
    try {
      assertAssignmentReleasable({ ...planned, hasInstance: true });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("cannot be released");
    expect(message).not.toContain("somebody who did not do it");
  });
});
