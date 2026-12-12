import type { MyAssignment } from "@eia/application";
import {
  FICHA_STATE_PRESENTATION,
  formatChainage,
  groupMyWorkByParcel,
  type MyWorkParcelCard,
} from "@eia/domain";

import {
  fichaCount,
  fichaStateLabel,
  parcelCount,
  pendingParcelCount,
  toSendCount,
} from "@/lib/labels";
import type { I18n } from "@/lib/locale";

import styles from "./my-work.module.css";

/**
 * The technician's list — the one screen this slice designs for a phone first.
 *
 * It is deliberately **not** the coordinator dashboard at a narrow width. A technician standing at
 * a gate needs the parcel code, where it is, what state each sheet is in, and one obvious thing to
 * press. Campaign totals, workload tables and progress percentages are somebody else's question
 * and would be noise here.
 *
 * ## One card per predio, with its sheets inside it
 *
 * This list used to group by **instrument**: a heading per sheet, and under each a row reading
 * *P-003*. A project running three delivered sheets (migration 0065) therefore drew one predio as
 * three unrelated lines, in three parts of a scrolling list. The phone was corrected to read
 * predio-first and the desk was not, so the two clients disagreed about what a day's work is —
 * and the same technician can open both.
 *
 * The grouping itself is `groupMyWorkByParcel` in `@eia/domain`, which is also the vocabulary
 * `apps/field` draws from: *submitting one sheet must not close the other two* is a property of
 * the data rather than a promise two screens make separately.
 *
 * Every assignment shown is the technician's own: `loadMyWork` filters on the caller's user id and
 * the RLS policy denies another technician's row underneath. This list is a *view* of that, never
 * the thing enforcing it.
 */
export function MyWork({
  assignments,
  assignmentPath,
  i18n,
}: {
  assignments: ReadonlyArray<MyAssignment>;
  assignmentPath: (assignmentId: string) => string;
  i18n: I18n;
}) {
  const { t, fmt } = i18n;
  if (assignments.length === 0) {
    return (
      <div className={styles.empty} data-system-state="empty">
        <h1 className={styles.title}>{t("field.myWorkTitle")}</h1>
        <p className={styles.emptyNote}>{t("field.myWorkEmptyNote")}</p>
      </div>
    );
  }

  const cards = groupMyWorkByParcel(
    assignments.map((assignment) => ({
      assignmentId: assignment.id,
      parcelId: assignment.parcelId,
      parcelCode: assignment.parcelCode,
      sectorLabel: assignment.sectorLabel,
      chainageM: assignment.chainageM,
      instrumentName: assignment.surveyTemplateName,
      deliveryOrdinal: assignment.surveyTemplateDeliveryOrdinal,
      instanceStatus: assignment.instanceStatus,
      correctsAssignmentId: assignment.correctsAssignmentId,
      correctionReason: assignment.correctionReason,
    })),
  );
  const pending = cards.filter((card) => card.pending > 0).length;

  return (
    <div className={styles.surface}>
      <header className={styles.header}>
        <h1 className={styles.title}>{t("field.myWorkTitle")}</h1>
        <p className={styles.summary}>
          {[
            parcelCount(t, cards.length, fmt.count(cards.length)),
            fichaCount(t, assignments.length, fmt.count(assignments.length)),
            pendingParcelCount(t, pending, fmt.count(pending)),
          ].join(" · ")}
        </p>
      </header>

      <ul className={styles.list}>
        {cards.map((card) => (
          <li key={card.key}>
            <ParcelCard card={card} assignmentPath={assignmentPath} i18n={i18n} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One predio: a header a technician can read at arm's length, and its sheets.
 *
 * The **code** is large, because that is what is painted on the stake and written on the delivered
 * sheet; a predio with no code says so and does not invent «Predio 0», which is a figure somebody
 * would later read as one. Each sheet carries its own name, its own state and its own link,
 * because they are independent pieces of work and a card that implied otherwise would be lying.
 */
function ParcelCard({
  card,
  assignmentPath,
  i18n: { t, fmt },
}: {
  card: MyWorkParcelCard;
  assignmentPath: (assignmentId: string) => string;
  i18n: I18n;
}) {
  const context =
    [
      card.sectorLabel,
      card.chainageM === null
        ? null
        : `${t("gis.chainageAbbrev")} ${formatChainage(card.chainageM)}`,
    ]
      .filter((part): part is string => part !== null && part !== "")
      .join(" · ") || t("gis.noSector");

  return (
    <article className={styles.card} data-testid="my-work-parcel">
      <div className={styles.cardHead}>
        {/* The card's title. A heading rather than a span, so the list of the day's parcels is
        navigable by heading on a screen reader instead of being one undifferentiated run of text. */}
        <h2 className={styles.code}>
          {card.hasCode ? card.parcelCode : t("field.myWorkParcelWithoutCode")}
        </h2>
        <span className={`${styles.state} ${styles[card.state]}`}>
          <span aria-hidden="true">{FICHA_STATE_PRESENTATION[card.state].glyph}</span>{" "}
          {fichaStateLabel(t, card.state)}
        </span>
      </div>
      <p className={styles.context}>{context}</p>
      <p className={styles.cardCount}>
        {[
          fichaCount(t, card.sheets.length, fmt.count(card.sheets.length)),
          toSendCount(t, card.pending, fmt.count(card.pending)),
        ].join(" · ")}
      </p>

      <ul className={styles.sheets}>
        {card.sheets.map((sheet) => {
          /*
           * The action follows the sheet's own state, not its position: *Iniciar* on one nobody
           * has begun, *Continuar* on one half filled, *Ver ficha enviada* on one already
           * submitted and therefore no longer editable.
           */
          const action =
            sheet.state === "SUBMITTED"
              ? t("field.viewSubmittedForm")
              : sheet.state === "DRAFT"
                ? t("field.continueForm")
                : t("field.startVisit");
          return (
            <li key={sheet.assignmentId}>
              {/* The whole row is the target: a 44 px minimum is not enough on a phone held in
              one hand, in the sun, wearing gloves. */}
              <a
                className={styles.sheet}
                href={assignmentPath(sheet.assignmentId)}
                data-testid="my-work-ficha"
              >
                {/* Which predio this sheet belongs to, for whoever cannot see the heading
                above it: a link whose name is «Iniciar» does not say which household. */}
                <span className={styles.srOnly}>
                  {card.hasCode
                    ? t("field.myWorkFichaOfParcel", { code: card.parcelCode })
                    : t("field.myWorkParcelWithoutCode")}
                </span>
                <span className={styles.sheetName}>{sheet.instrumentName}</span>
                <span className={styles.sheetState}>
                  <span aria-hidden="true">{FICHA_STATE_PRESENTATION[sheet.state].glyph}</span>{" "}
                  {fichaStateLabel(t, sheet.state)}
                </span>
                {/* A revisit is not a second household (ADR-038); the row says so before it is
                opened, and carries the reason rather than the previous answers. */}
                {sheet.isCorrection ? (
                  <span className={styles.correction}>
                    {t("field.correctionRequested")}
                    {sheet.correctionReason ? ` · ${sheet.correctionReason}` : ""}
                  </span>
                ) : null}
                <span className={styles.action}>{action}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </article>
  );
}
