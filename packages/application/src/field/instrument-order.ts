import { sql, type SQL } from "drizzle-orm";

/**
 * In what order a project's instruments are offered, decided once and in one place.
 *
 * ## The question this answers
 *
 * A study is delivered as *a sequence of sheets*. The technician fills the first, then the second,
 * then the third, and the coordinator reads the campaign in the same sequence. Until migration 0071
 * nothing in this product stored that sequence, so every surface fell back to the one thing it had
 * — the instrument's **name** — and the phone fell back to the order its Field Pack happened to
 * arrive in. Those two disagreed for the delivery this product was built around, and inside one
 * parcel's card there was no order at all: *Mi trabajo* sorts by status, chainage and parcel code,
 * and three sheets of one parcel tie on all three.
 *
 * ## Why it is a number and not a list of names
 *
 * A product that knows which three sheets a consultancy delivered is a product with one client
 * inside it (CLAUDE.md rule 3). `survey_template.delivery_ordinal` is declared by whatever loaded
 * the instrument — the official import takes it from the document's place in the delivered
 * specification (ADR-048) — and the product only sorts by it.
 *
 * ## Why NULL sorts last rather than first
 *
 * Every template that existed before 0071 has none, and a project that has never declared one must
 * keep the alphabetical order it already showed. An instrument added later without a declared
 * position therefore appears **after** the delivered ones rather than in the middle of them.
 */
export const UNDECLARED_DELIVERY_ORDINAL = 32_767;

/**
 * The aliases the queries that need this use for `app.survey_template`.
 *
 * A closed union rather than a string: the fragment is built with `sql.raw`, and `raw` over
 * anything a caller could compose is how a query builder becomes an injection.
 */
export type InstrumentAlias = "t" | "st";

/** `order by ${instrumentDeliveryOrder("t")}` — ordinal, then name, then key as the final tiebreak. */
export function instrumentDeliveryOrder(alias: InstrumentAlias): SQL {
  return sql.raw(
    `coalesce(${alias}.delivery_ordinal, ${UNDECLARED_DELIVERY_ORDINAL}), ${alias}.name, ${alias}.key`,
  );
}

/**
 * `where ${operationalInstrument("t")}` — the instrument has not been retired from the operation.
 *
 * One fragment, in the same module as the ordering, because the two answer the halves of the same
 * question: *which instruments does this study operate, and in what order?* The audit of
 * 17 December 2026 found the second answered in one place and the first answered nowhere — the
 * campaign opener, the joint assignment from a parcel, the loose-survey selector, the Field Pack
 * and the questionnaire export each decided for themselves, and they disagreed. Closing a
 * campaign took the sheet out of three of them and left it in the other four.
 *
 * Reading history is deliberately **not** governed by this: a finding, a report citation, a
 * correction lineage and a submitted response of a retired instrument all read exactly as before.
 * What this predicate guards is the creation of new work.
 */
export function operationalInstrument(alias: InstrumentAlias): SQL {
  return sql.raw(`${alias}.retired_at is null`);
}
