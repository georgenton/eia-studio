import type { PackSurveyWork, PullSurveyChanges } from "@eia/field-sync-contract";
import { describe, expect, it } from "vitest";

import { changedWorks, heldWorks, reconcileWorks } from "../src/core/work-reconcile";

/**
 * The multi-instrument pull, as rules rather than as a sync run.
 *
 * Every case here is a way the engine was wrong before this function existed: it reconciled the
 * first instrument and left the rest holding whatever they were downloaded with, while the screen
 * said *sincronizado*.
 */
function work(versionId: string, assignmentIds: ReadonlyArray<string>): PackSurveyWork {
  return {
    campaign: {
      id: `campaign-${versionId}`,
      name: `Campaña ${versionId}`,
      offlineMode: "required",
      surveyVersion: {
        id: versionId,
        versionLabel: "v1",
        templateKey: `template-${versionId}`,
        templateName: `Ficha ${versionId}`,
        definitionHash: "00000000",
        questions: [],
      },
    },
    assignments: assignmentIds.map((id) => assignment(id)),
  } as unknown as PackSurveyWork;
}

function assignment(id: string) {
  return { id, status: "PENDING", revision: 1 } as unknown as PackSurveyWork["assignments"][number];
}

function changes(versionId: string, assignmentIds: ReadonlyArray<string>): PullSurveyChanges {
  return {
    campaignStatus: "ACTIVE",
    surveyVersionId: versionId,
    assignments: assignmentIds.map((id) => assignment(id)),
  } as unknown as PullSurveyChanges;
}

describe("which instruments a device holds", () => {
  it("reads the plural list when the server sent one", () => {
    const pack = { surveyWork: work("a", []), surveyWorks: [work("a", []), work("b", [])] };
    expect(heldWorks(pack as never).map((w) => w.campaign.surveyVersion.id)).toEqual(["a", "b"]);
  });

  it("falls back to the singular for an older server, and to nothing for no work", () => {
    expect(heldWorks({ surveyWork: work("a", []), surveyWorks: null } as never)).toHaveLength(1);
    expect(heldWorks({ surveyWork: null, surveyWorks: null } as never)).toHaveLength(0);
    // An empty plural list is not "all of them": it is a server that sent nothing useful.
    expect(heldWorks({ surveyWork: work("a", []), surveyWorks: [] } as never)).toHaveLength(1);
  });
});

describe("what the pull said", () => {
  it("prefers the list, and an explicitly empty list means no current instrument", () => {
    expect(changedWorks({ surveyChanges: changes("a", []), surveyChangesList: [] })).toHaveLength(
      0,
    );
    expect(
      changedWorks({
        surveyChanges: null,
        surveyChangesList: [changes("a", []), changes("b", [])],
      }),
    ).toHaveLength(2);
  });

  it("falls back to the singular when the server did not send a list", () => {
    expect(changedWorks({ surveyChanges: changes("a", []) })).toHaveLength(1);
    expect(changedWorks({ surveyChanges: null })).toHaveLength(0);
  });
});

describe("reconciling three instruments", () => {
  const held = [work("a", ["a1"]), work("b", ["b1"]), work("c", ["c1"])];

  it("updates every instrument, not the first", () => {
    const result = reconcileWorks(held, [
      changes("a", ["a1", "a2"]),
      changes("b", ["b1"]),
      changes("c", ["c1", "c2"]),
    ]);
    expect(result.works.map((w) => w.assignments.map((a) => a.id))).toEqual([
      ["a1", "a2"],
      ["b1"],
      ["c1", "c2"],
    ]);
    // Deliberately asserted per work rather than over a flattened list: the flattened one was
    // removed, because writing it was how an assignment lost the instrument it belongs to.
    expect(result.needsDefinitions).toBe(false);
  });

  /*
   * The failure this guards is silent and total: zipped by index, campaign A would be handed
   * campaign C's assignments and the technician would open the wrong sheet with the right name
   * on it.
   */
  it("matches by survey version, never by position", () => {
    const result = reconcileWorks(held, [
      changes("c", ["c9"]),
      changes("a", ["a9"]),
      changes("b", ["b9"]),
    ]);
    expect(
      result.works.map((w) => [w.campaign.surveyVersion.id, w.assignments.map((a) => a.id)]),
    ).toEqual([
      ["a", ["a9"]],
      ["b", ["b9"]],
      ["c", ["c9"]],
    ]);
  });

  it("drops an instrument the pull no longer mentions", () => {
    const result = reconcileWorks(held, [changes("a", ["a1"]), changes("c", ["c1"])]);
    expect(result.works.map((w) => w.campaign.surveyVersion.id)).toEqual(["a", "c"]);
  });

  it("asks for the pack when the pull names a questionnaire the device does not hold", () => {
    const result = reconcileWorks(held, [
      ...held.map((w) => changes(w.campaign.surveyVersion.id, [])),
      changes("d", ["d1"]),
    ]);
    expect(result.needsDefinitions).toBe(true);
  });

  it("a first pull on a device holding nothing asks for the pack", () => {
    expect(reconcileWorks([], [changes("a", ["a1"])]).needsDefinitions).toBe(true);
    expect(reconcileWorks([], []).needsDefinitions).toBe(false);
  });
});
