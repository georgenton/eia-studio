/**
 * The day a questionnaire is answered on, as the people answering it would write it.
 *
 * ## Why this is not `new Date().toISOString().slice(0, 10)`
 *
 * `maxDateIsToday` is the one constraint whose answer depends on **when** it is asked, and the
 * three places that asked it did not agree. The server computes Ecuador's civil date; both clients
 * computed UTC's. Ecuador is UTC−5, so between 19:00 and midnight local the browser offered — and
 * accepted — tomorrow's date, the review on screen reported nothing missing, and the submission was
 * refused by the server naming a question the technician had just filled in correctly. The fix is
 * not a looser server: a visit dated tomorrow has not happened. It is one definition of *today*
 * (matrix defect D1, 12 December 2026).
 *
 * ## Why the offset is an argument rather than a constant
 *
 * A civil date is a fact about a *place*, and this module is the pure domain: it knows nothing
 * about which country a study is in. The caller that does know supplies the offset — the server
 * from the project's calendar, the device from its own — so adding a second country later changes
 * a configuration value rather than this arithmetic.
 */

/** Ten characters, `YYYY-MM-DD`, from an instant and the offset of the calendar that reads it. */
export function civilDate(now: Date, utcOffsetMinutes: number): string {
  const shifted = new Date(now.getTime() + utcOffsetMinutes * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}
