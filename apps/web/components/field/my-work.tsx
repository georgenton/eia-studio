import type { MyAssignment } from "@eia/application";
import { ASSIGNMENT_STATUS_PRESENTATION, formatChainage } from "@eia/domain";

import { assignmentStatusLabel, instanceStatusLabel } from "@/lib/labels";
import type { I18n } from "@/lib/locale";

import styles from "./my-work.module.css";

/**
 * The technician's list — the one screen this slice designs for a phone first.
 *
 * It is deliberately **not** the coordinator dashboard at a narrow width. A technician standing at
 * a gate needs the parcel code, where it is, what state the work is in, and one obvious thing to
 * press. Campaign totals, workload tables and progress percentages are somebody else's question and
 * would be noise here.
 *
 * Every assignment shown is the technician's own: `loadMyWork` filters on the caller's user id and
 * the RLS policy denies another technician's row underneath. This list is a *view* of that, never
 * the thing enforcing it.
 */
export function MyWork({
  assignments,
  assignmentPath,
  i18n: { t, fmt },
}: {
  assignments: ReadonlyArray<MyAssignment>;
  assignmentPath: (assignmentId: string) => string;
  i18n: I18n;
}) {
  if (assignments.length === 0) {
    return (
      <div className={styles.empty} data-system-state="empty">
        <h1 className={styles.title}>{t("field.myWorkTitle")}</h1>
        <p className={styles.emptyNote}>{t("field.myWorkEmptyNote")}</p>
      </div>
    );
  }

  const pending = assignments.filter((a) => a.status !== "COMPLETED").length;

  /*
   * Grouped by instrument, and **only** when there is more than one.
   *
   * A project can now run a campaign per delivered sheet (migration 0065), so one parcel may need
   * afectaciones and precio comercial on the same morning. Two cards reading *P-003* with nothing
   * between them is the worst version of that: the technician must know which sheet they are
   * opening before they open it. With a single instrument the heading would be a line of furniture
   * on a phone held in one hand, so it is not drawn.
   */
  const groups: Array<{ instrument: string; items: MyAssignment[] }> = [];
  for (const assignment of assignments) {
    const name = assignment.surveyTemplateName;
    const found = groups.find((group) => group.instrument === name);
    if (found) found.items.push(assignment);
    else groups.push({ instrument: name, items: [assignment] });
  }
  const grouped = groups.length > 1;

  return (
    <div className={styles.surface}>
      <header className={styles.header}>
        <h1 className={styles.title}>{t("field.myWorkTitle")}</h1>
        <p className={styles.summary}>
          {t("field.myWorkSummary", {
            total: fmt.count(assignments.length),
            pending: fmt.count(pending),
          })}
          {grouped
            ? ` · ${t("field.myWorkInstrumentCount", { count: fmt.count(groups.length) })}`
            : ""}
        </p>
      </header>

      {groups.map((group) => (
        <section key={group.instrument}>
          {grouped ? (
            <h2 className={styles.instrument}>
              {group.instrument}
              <span className={styles.instrumentCount}>
                {t("field.myWorkGroupSummary", {
                  total: fmt.count(group.items.length),
                  pending: fmt.count(group.items.filter((a) => a.status !== "COMPLETED").length),
                })}
              </span>
            </h2>
          ) : null}
          <ul className={styles.list}>
            {group.items.map((assignment) => {
              const action =
                assignment.status === "COMPLETED"
                  ? t("field.viewSubmittedForm")
                  : assignment.instanceId
                    ? t("field.continueForm")
                    : assignment.openVisitId && assignment.visitStatus === "IN_PROGRESS"
                      ? t("field.continueVisit")
                      : t("field.startVisit");
              return (
                <li key={assignment.id}>
                  {/* The whole card is the target: a 44 px minimum is not enough on a phone held in
                  one hand, in the sun, wearing gloves. */}
                  <a className={styles.card} href={assignmentPath(assignment.id)}>
                    <div className={styles.cardHead}>
                      <span className={styles.code}>{assignment.parcelCode}</span>
                      <span className={`${styles.state} ${styles[assignment.status]}`}>
                        <span aria-hidden="true">
                          {ASSIGNMENT_STATUS_PRESENTATION[assignment.status].glyph}
                        </span>{" "}
                        {assignmentStatusLabel(t, assignment.status)}
                      </span>
                    </div>
                    {/* A revisit is not a second household (ADR-038); the card says so before it is
                    opened, and carries the reason rather than the previous answers. */}
                    {assignment.correctsAssignmentId !== null ? (
                      <p className={styles.correction}>
                        {t("field.correctionRequested")}
                        {assignment.correctionReason ? ` · ${assignment.correctionReason}` : ""}
                      </p>
                    ) : null}
                    <p className={styles.context}>
                      {assignment.sectorLabel ?? t("gis.noSector")}
                      {assignment.chainageM === null
                        ? ""
                        : ` · ${t("gis.chainageAbbrev")} ${formatChainage(assignment.chainageM)}`}
                    </p>
                    {assignment.instanceStatus ? (
                      <p className={styles.instance}>
                        {t("field.formLine", {
                          status: instanceStatusLabel(t, assignment.instanceStatus),
                        })}
                      </p>
                    ) : null}
                    <span className={styles.action}>{action}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
