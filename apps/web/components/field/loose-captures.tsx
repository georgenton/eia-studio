import type { LooseCaptureSummary } from "@eia/application";
import { Chip, EmptyState, Panel, PanelBody, PanelHeader, StatusChip } from "@eia/ui";
import Link from "next/link";

import { looseLinkKindLabel, looseLinkStateLabel } from "@/lib/labels";
import type { I18n } from "@/lib/locale";

import styles from "./loose-captures.module.css";

/**
 * *Encuestas por vincular* — the interviews that exist and have nowhere to belong yet.
 *
 * The unplaced ones are first because that is the only reason the list exists; the read model does
 * the ordering so the detail and the inbox cannot disagree. Three things this screen deliberately
 * does **not** say:
 *
 * - it never calls *sin vincular* a mistake. The interview is complete and it is the cartography
 *   that has not arrived;
 * - it never calls *vinculada a la vía* incomplete. A community interview whose destination a
 *   reviewer settled as a road and a community is finished, and marking it pending would be asking
 *   somebody for a precision the datum does not have;
 * - it never shows a stand-in. A capture with no community prints nothing in that line rather than
 *   a dash standing for a parcel nobody chose.
 */
export function LooseCapturesSurface({
  captures,
  basePath,
  i18n: { t, fmt },
}: {
  captures: ReadonlyArray<LooseCaptureSummary>;
  basePath: string;
  i18n: I18n;
}) {
  const pending = captures.filter((capture) => capture.linkState === "UNLINKED").length;

  return (
    <div className={styles.surface}>
      <Panel>
        <PanelHeader
          label={t("field.looseCaptures.title")}
          note={t("field.looseCaptures.lead")}
          badge={
            captures.length === 0 ? undefined : (
              <Chip tone={pending === 0 ? "ok" : "warn"}>
                {pending === 0
                  ? t("field.looseCaptures.allPlaced")
                  : t("field.looseCaptures.pendingCount", { count: fmt.count(pending) })}
              </Chip>
            )
          }
        />
        <PanelBody>
          {captures.length === 0 ? (
            <EmptyState
              description={t("field.looseCaptures.noneNote")}
              title={t("field.looseCaptures.none")}
            />
          ) : (
            captures.map((capture) => (
              <div className={styles.row} data-testid="loose-capture-row" key={capture.captureId}>
                <div>
                  <Link className={styles.link} href={`${basePath}/${capture.captureId}`}>
                    <span className={styles.folio}>{capture.folio}</span>
                  </Link>
                  <div className={styles.muted}>
                    {capture.instrumentName} · {capture.versionLabel}
                  </div>
                  <div className={styles.muted}>
                    {t("field.looseCaptures.linkedBy", {
                      name: capture.capturedByName ?? t("field.looseCaptures.unknownPerson"),
                    })}
                    {" · "}
                    {/*
                      The day of the interview when the technician wrote one down, and otherwise
                      the moment it was received — which is a different fact and is labelled as
                      one in the detail rather than silently standing in for it.
                     */}
                    {capture.occurredOn
                      ? fmt.isoDate(capture.occurredOn)
                      : fmt.dateTime(new Date(capture.createdAt))}
                  </div>
                  {/* What the technician wrote about where they were. Nothing stands in for a blank. */}
                  {capture.communityLabel ? (
                    <div className={styles.muted}>{capture.communityLabel}</div>
                  ) : null}
                  {capture.placeReference ? (
                    <div className={styles.muted}>{capture.placeReference}</div>
                  ) : null}
                </div>
                <div className={styles.right}>
                  <StatusChip
                    label={looseLinkStateLabel(t, capture.linkState)}
                    tone={capture.linkState === "UNLINKED" ? "warn" : "ok"}
                  />
                  {/*
                    Whether the interview is finished is a **different fact** from where it belongs,
                    and since a draft may now be placed (so that a parcel reaches the cartography
                    without anybody re-interviewing a household), a reader of this queue has to be
                    able to tell the two apart. A submitted interview carries no chip: the absence
                    is the ordinary case, and a chip on every line would mark nothing.
                   */}
                  {capture.responseStatus === "SUBMITTED" ? null : (
                    <Chip tone="neutral">
                      {capture.responseStatus === null
                        ? t("field.looseCaptures.openNoAnswersChip")
                        : t("field.looseCaptures.draftChip")}
                    </Chip>
                  )}
                  {capture.destination ? (
                    <span className={styles.muted}>
                      {looseLinkKindLabel(t, capture.destination.kind)} ·{" "}
                      {capture.destination.label}
                    </span>
                  ) : null}
                  {/*
                    `null` is *this role does not read answers*, and it says so rather than
                    printing the zero the query would produce for it (ADR-052 §4).
                  */}
                  <span className={styles.muted}>
                    {capture.answerCount === null
                      ? t("field.looseCaptures.answersNotIncluded")
                      : `${t("field.looseCaptures.answers")}: ${fmt.count(capture.answerCount)}`}
                  </span>
                  {/*
                    A real count, from `field_media` by folio. Printed only when there is one: a
                    zero beside every line would read as *the technician took none*, and on an
                    interview nobody photographed that is a statement the product cannot make.
                  */}
                  {capture.photoCount > 0 ? (
                    <span className={styles.muted}>
                      {t("field.looseCaptures.photographsCount")}: {fmt.count(capture.photoCount)}
                    </span>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </PanelBody>
      </Panel>
    </div>
  );
}
