/**
 * Which of the four things the *Encuestas* section of *Mi trabajo* is saying.
 *
 * It is a function rather than a ternary in the screen because the defect it fixes was a **wrong
 * condition**, not wrong words: one branch answered for two different absences, and a phone that
 * had downloaded nothing was told its coordinator had assigned it nothing. A ternary cannot be
 * asserted; this can, and `apps/field/test/survey-section-state.test.ts` asserts all four.
 *
 * The four are not degrees of the same thing:
 *
 * - `no-project` — this device holds no road at all. Nothing has been asked of the server, so
 *   nothing may be claimed about what the server would say. The action downloads.
 * - `no-sheets-here` — a road **is** downloaded and carries no campaign for this technician. That
 *   is a statement about what the server did answer, and it is honest. The action changes road; it
 *   deliberately does not offer to download again, because the download already happened.
 * - `none-match` — there are sheets and the search box hid them.
 * - `sheets` — the list.
 *
 * A **failed download** is deliberately not here. It is not a state of this section: the device
 * keeps whatever it held and the reason goes in the screen's message line, so nothing on screen
 * disappears because the road was out of signal.
 */
export type SurveySectionState = "no-project" | "no-sheets-here" | "none-match" | "sheets";

export function surveySectionState(input: {
  /** The active project. `null` on a device that has downloaded nothing. */
  readonly hasProject: boolean;
  /** The survey half of that project. `null` when the road runs no campaign for this person. */
  readonly hasSurveyWork: boolean;
  /** How many parcel cards survive the search box. */
  readonly visibleCount: number;
}): SurveySectionState {
  if (!input.hasProject) return "no-project";
  if (!input.hasSurveyWork) return "no-sheets-here";
  if (input.visibleCount === 0) return "none-match";
  return "sheets";
}
