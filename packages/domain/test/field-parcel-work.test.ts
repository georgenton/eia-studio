import { describe, expect, it } from "vitest";

import {
  FICHA_STATES,
  FICHA_STATE_PRESENTATION,
  PROJECT_ROLE_PERMISSIONS,
  resolveFichaState,
  resolveInstrument,
  resolveParcelHold,
  type InstrumentFacts,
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
