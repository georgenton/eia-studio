import { civilDate } from "@eia/domain/mobile";

/**
 * What day it is **where the work is happening**.
 *
 * ## The defect
 *
 * Every «today» in the application was `new Date().toISOString().slice(0, 10)` — the calendar day
 * in **UTC**. Ecuador is UTC−5, so from 19:00 local onwards UTC has already turned over: an
 * assembly held on a Tuesday evening recorded a Wednesday, and a question constrained to
 * `maxDateIsToday` offered a day that had not happened yet. Both are wrong in the direction that
 * is hardest to notice afterwards, because the date looks perfectly ordinary in the data.
 *
 * ## Why a fixed offset rather than a time zone
 *
 * `Intl.DateTimeFormat` with `timeZone: "America/Guayaquil"` is the correct expression of the
 * intent, and on a React Native runtime without full ICU data it silently falls back to UTC —
 * which is the bug, returned by the thing that was supposed to fix it. Mainland Ecuador has been
 * UTC−5 with **no daylight saving** since 1993, so the offset is a constant and the arithmetic is
 * exact, deterministic and testable on a laptop. Intl is still tried first, and the constant is
 * the fallback rather than the other way round.
 *
 * Galápagos is UTC−6. The study areas this product is for are mainland road corridors, and a
 * project that needs another zone needs a configured one rather than a second constant here.
 */
export const FIELD_TIME_ZONE = "America/Guayaquil";

/** Mainland Ecuador, no daylight saving since 1993. */
const FIELD_UTC_OFFSET_MINUTES = -5 * 60;

/** The calendar day in the field, as `YYYY-MM-DD`. */
export function fieldToday(now: Date = new Date()): string {
  try {
    // `en-CA` formats as `YYYY-MM-DD`, which is the shape every answer and constraint uses.
    const formatted = new Intl.DateTimeFormat("en-CA", {
      timeZone: FIELD_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
  } catch {
    // No ICU data for the zone. The constant below is exact for mainland Ecuador.
  }
  // The arithmetic itself is the domain's and is tested there, with the hours that produced D1.
  return civilDate(now, FIELD_UTC_OFFSET_MINUTES);
}
