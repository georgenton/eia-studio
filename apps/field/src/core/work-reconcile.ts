import type { PackSurveyWork, PullSurveyChanges, WorkPack } from "@eia/field-sync-contract";

/**
 * What a pull means for the instruments this device is holding.
 *
 * ## Why this is a function and not three lines inside the engine
 *
 * It was three lines inside the engine, and they were wrong in a way nothing could see. A project
 * can run one campaign per delivered sheet (migración 0065), so a technician holds up to three
 * questionnaires; the pull reconciled **the first** and left the rest standing with whatever
 * assignments they had when they were downloaded. New work never arrived, withdrawn work never
 * left, and the screen said *sincronizado*.
 *
 * Pulled out here so each rule is a sentence somebody can read and a test can hold:
 *
 * - every instrument is reconciled, not the first;
 * - matched by **survey version**, never by position in a list — two lists zipped by index hand
 *   one campaign another campaign's assignments the first time the server orders them
 *   differently, and the symptom is a technician looking at the wrong sheet;
 * - an instrument the pull no longer mentions is **dropped**, because its campaign is closed and
 *   a device that kept it would show work nobody is running;
 * - a version the pull names and this device does not hold means a **new questionnaire**, which
 *   the pull cannot deliver — it carries ids and assignments, deliberately, because a
 *   questionnaire is large and unchanged between pulls. The caller fetches the pack.
 */
export interface WorkReconciliation {
  /** The instruments this device should hold after the pull, in the order it held them. */
  readonly works: ReadonlyArray<PackSurveyWork>;
  /*
   * There is deliberately **no flat list of assignments here.**
   *
   * There was one, and the engine wrote it in a single call with no instrument named, so the
   * local writer filled the campaign and version from the stored pack's first row and an
   * assignment of the second campaign became the first one's. A technician opened one sheet and
   * was handed another. The unit that may be written is a *work* — assignments together with the
   * campaign and version they belong to — and keeping the flattened one available for
   * convenience is keeping the mistake available.
   */
  /** The pull named a questionnaire this device does not have; fetch the pack. */
  readonly needsDefinitions: boolean;
}

/** The instruments a stored pack holds, whichever shape it was written in. */
export function heldWorks(pack: WorkPack): ReadonlyArray<PackSurveyWork> {
  if (pack.surveyWorks !== null && pack.surveyWorks !== undefined && pack.surveyWorks.length > 0) {
    return pack.surveyWorks;
  }
  return pack.surveyWork === null ? [] : [pack.surveyWork];
}

/** What the pull actually said, whichever shape the server answered in. */
export function changedWorks(changes: {
  readonly surveyChanges: PullSurveyChanges | null;
  readonly surveyChangesList?: ReadonlyArray<PullSurveyChanges> | null | undefined;
}): ReadonlyArray<PullSurveyChanges> {
  if (changes.surveyChangesList !== null && changes.surveyChangesList !== undefined) {
    return changes.surveyChangesList;
  }
  return changes.surveyChanges === null ? [] : [changes.surveyChanges];
}

export function reconcileWorks(
  held: ReadonlyArray<PackSurveyWork>,
  changed: ReadonlyArray<PullSurveyChanges>,
): WorkReconciliation {
  const byVersion = new Map(changed.map((work) => [work.surveyVersionId, work]));
  const heldVersions = new Set(held.map((work) => work.campaign.surveyVersion.id));

  const works = held
    .map((work) => {
      const update = byVersion.get(work.campaign.surveyVersion.id);
      return update === undefined
        ? null
        : { campaign: work.campaign, assignments: update.assignments };
    })
    .filter((work): work is PackSurveyWork => work !== null);

  return {
    works,
    needsDefinitions: changed.some((work) => !heldVersions.has(work.surveyVersionId)),
  };
}
