/**
 * A sheet's title, shortened enough to choose between three of them on a phone.
 *
 * ## The problem, in the delivery's own words
 *
 * The forms this study captures are called *FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS
 * AFECTADAS / ADQUISICIÓN DE TIERRAS*, *ANÁLISIS DE PRECIO COMERCIAL DE PREDIOS AFECTADOS* and
 * *FORMULARIO DE IDENTIFICACIÓN Y VALORACIÓN DE SERVICIOS ECOSISTÉMICOS*. Three of those on one
 * card, each wrapping over three lines, is not a choice a person makes standing beside a road.
 *
 * ## What this does, and the two things it must not do
 *
 * It **cuts**, and it says so with an ellipsis. It never rewords, never abbreviates, never
 * translates and never substitutes a friendlier name of ours: the consultancy's words are the
 * consultancy's, and the full title is shown unchanged inside the sheet itself.
 *
 * And it holds **no list of this project's sheets**. A map from `levantamiento_areas_afectadas` to
 * *Afectaciones* would read better and would be the pilot project's identifiers compiled into
 * `apps/field`, which CLAUDE.md rule 3 forbids and for good reason: the next road's delivery has
 * different sheets, and a device that recognised only these three would print the wrong short name
 * for them. A short label the server composes is what this product should eventually be sent.
 */

/**
 * Where a title may be cut before it is bounded.
 *
 * Every one of these separates a title from its continuation rather than sitting inside a phrase,
 * so the head before it reads as a whole. A comma is **not** here: *ÁREAS AFECTADAS, ADQUISICIÓN*
 * would lose half of what the sheet is for.
 */
const SEPARATORS = ["/", "—", "–", "|", ":", "(", ";"] as const;

/** The bound. Two lines of the card's heading at the sizes `theme.font` actually renders. */
export const SHORT_SHEET_LABEL_LIMIT = 40;

export function shortSheetLabel(
  name: string | null,
  limit = SHORT_SHEET_LABEL_LIMIT,
): string | null {
  if (name === null) return null;
  const whole = name.replace(/\s+/gu, " ").trim();
  if (whole === "") return null;

  let head = whole;
  for (const separator of SEPARATORS) {
    const at = head.indexOf(separator);
    // `> 0`: a title that *begins* with a separator has no head before it, and cutting there
    // would produce an empty label.
    if (at > 0) head = head.slice(0, at).trim();
  }
  if (head.length <= limit) return head;

  // Cut at a word boundary, so the ellipsis follows a word the reader can recognise rather than
  // half of one. A single word longer than the bound is cut inside itself, which is honest too.
  const words = head.slice(0, limit + 1).split(" ");
  if (words.length > 1) words.pop();
  const cut = words.join(" ").replace(/[\s,;.·-]+$/u, "");
  return `${cut === "" ? head.slice(0, limit) : cut}…`;
}
