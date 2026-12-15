import type { LooseCaptureDetail, LooseLinkChoices } from "@eia/application";
import { Chip, EmptyState, Panel, PanelBody, PanelHeader, StatusChip } from "@eia/ui";
import Link from "next/link";

import { looseLinkKindLabel, looseLinkStateLabel, mediaKindLabel } from "@/lib/labels";
import type { I18n } from "@/lib/locale";
import { fieldMediaHref } from "@/lib/media-links";
import { localizeQuestion } from "@/lib/survey-locale";

import { LooseCaptureLinkFlow } from "./loose-capture-link-flow";
import styles from "./loose-captures.module.css";

/**
 * One interview: what was captured, what was answered, and every destination ever recorded for it.
 *
 * The history shows the superseded links too, each with its author, its date and its reason,
 * because correcting a destination is a second row and not a rewrite (migración 0066). What a
 * reader must be able to see is that somebody decided one thing, somebody later decided another,
 * and both decisions are attributed.
 *
 * Photographs hang from the folio (ADR-032, migración 0066) and are read here for display only;
 * the rule about what they are — a photograph of an interview, never evidence of a visit — belongs
 * to `declareLooseMedia`, and the copy says it rather than restating it in code. Each file is
 * opened through the one download route, which mints a five-minute signature per file after
 * reading the row under this caller's own context.
 */
export function LooseCaptureDetailSurface({
  detail,
  choices,
  canLink,
  tenant,
  project,
  listPath,
  i18n: { t, fmt, locale },
}: {
  detail: LooseCaptureDetail;
  /** Null when the caller may read the interview and not decide its destination. */
  choices: LooseLinkChoices | null;
  canLink: boolean;
  tenant: string;
  project: string;
  listPath: string;
  i18n: I18n;
}) {
  const { capture } = detail;
  const submitted = capture.responseStatus === "SUBMITTED";
  const liveLink = detail.links.find((link) => link.live) ?? null;

  return (
    <div className={styles.surface}>
      <Panel>
        <PanelHeader
          label={capture.folio}
          note={`${capture.instrumentName} · ${capture.versionLabel}`}
          badge={
            <StatusChip
              label={looseLinkStateLabel(t, capture.linkState)}
              tone={capture.linkState === "UNLINKED" ? "warn" : "ok"}
            />
          }
          action={
            <Link className={styles.link} href={listPath}>
              {t("field.looseCaptures.back")}
            </Link>
          }
        />
        <PanelBody>
          <dl className={styles.pairs}>
            <dt>{t("field.looseCaptures.capturedBy")}</dt>
            <dd>{capture.capturedByName ?? t("field.looseCaptures.unknownPerson")}</dd>
            {capture.occurredOn ? (
              <>
                <dt>{t("field.looseCaptures.occurredOn")}</dt>
                <dd>{fmt.isoDate(capture.occurredOn)}</dd>
              </>
            ) : null}
            <dt>{t("field.looseCaptures.receivedOn")}</dt>
            <dd>{fmt.dateTime(new Date(capture.createdAt))}</dd>
            {capture.communityLabel ? (
              <>
                <dt>{t("field.looseCaptures.community")}</dt>
                <dd>{capture.communityLabel}</dd>
              </>
            ) : null}
            {capture.placeReference ? (
              <>
                <dt>{t("field.looseCaptures.place")}</dt>
                <dd>{capture.placeReference}</dd>
              </>
            ) : null}
            {capture.suggestedRoadLabel ? (
              <>
                <dt>{t("field.looseCaptures.suggestedRoad")}</dt>
                <dd>
                  {capture.suggestedRoadLabel}
                  <p className={styles.note}>{t("field.looseCaptures.suggestedRoadNote")}</p>
                </dd>
              </>
            ) : null}
            {detail.notes ? (
              <>
                <dt>{t("field.looseCaptures.fieldNote")}</dt>
                <dd>{detail.notes}</dd>
              </>
            ) : null}
          </dl>
          {/*
           * A community interview that a reviewer settled on its road and its community is
           * finished. Said here once, where somebody might otherwise go looking for a parcel.
           */}
          {capture.linkState === "LINKED_TO_ROAD" ? (
            <p className={styles.note}>{t("field.looseCaptures.communityOnlyNotice")}</p>
          ) : null}
          {submitted ? null : (
            <p className={styles.note}>{t("field.looseCaptures.draftPlaceableNotice")}</p>
          )}
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          label={t("field.looseCaptures.historyTitle")}
          note={t("field.looseCaptures.historyNote")}
        />
        <PanelBody>
          {detail.links.length === 0 ? (
            <EmptyState title={t("field.looseCaptures.historyEmpty")} />
          ) : (
            <ul className={styles.history}>
              {detail.links.map((link) => (
                <li
                  className={`${styles.entry} ${link.live ? styles.entryLive : ""}`}
                  data-testid="loose-capture-link-entry"
                  key={link.linkId}
                >
                  <div className={styles.entryHead}>
                    <span>
                      {looseLinkKindLabel(t, link.kind)} · {link.label}
                    </span>
                    <Chip tone={link.live ? "ok" : "neutral"}>
                      {link.live
                        ? t("field.looseCaptures.historyLive")
                        : link.isPrimary
                          ? t("field.looseCaptures.historySuperseded")
                          : t("field.looseCaptures.historyReference")}
                    </Chip>
                  </div>
                  <div className={styles.muted}>
                    {t("field.looseCaptures.linkedBy", {
                      name: link.linkedByName ?? t("field.looseCaptures.unknownPerson"),
                    })}
                    {" · "}
                    {fmt.dateTime(new Date(link.linkedAt))}
                    {link.supersedesLinkId ? ` · ${t("field.looseCaptures.historyCorrects")}` : ""}
                  </div>
                  {/* The reason, verbatim. It is what somebody signed the decision with. */}
                  <p className={styles.reason}>
                    {t("field.looseCaptures.reasonGiven", { reason: link.reason })}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          label={t("field.looseCaptures.answersTitle")}
          note={t("field.looseCaptures.answersNote")}
        />
        <PanelBody>
          {/*
            Two different silences, told apart (ADR-052 §4). An interview nobody has answered yet
            and an interview this role does not read look identical in the data — an empty record
            — and reading one as the other is the whole failure the notice prevents.
          */}
          {detail.answersWithheld ? (
            <EmptyState title={t("field.looseCaptures.answersWithheld")} />
          ) : Object.keys(detail.answers).length === 0 ? (
            <EmptyState title={t("field.looseCaptures.noAnswers")} />
          ) : (
            <dl className={styles.pairs}>
              {detail.questions.map((raw) => {
                const question = localizeQuestion(raw, locale);
                const answer = detail.answers[question.code];
                // A question nobody answered is simply absent: a blank row standing in for an
                // answer is the placeholder this surface must not print.
                if (!answer) return null;
                return (
                  <div key={question.id} style={{ display: "contents" }}>
                    <dt>{question.prompt}</dt>
                    <dd>{readAnswer(answer, question, { t, fmt })}</dd>
                  </div>
                );
              })}
            </dl>
          )}
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          label={t("field.looseCaptures.photographs")}
          note={
            detail.media.length > 0
              ? `${t("field.looseCaptures.photographsCount")}: ${fmt.count(detail.media.length)}`
              : undefined
          }
        />
        <PanelBody>
          {detail.media.length === 0 ? (
            <p className={styles.note}>{t("field.looseCaptures.noPhotographs")}</p>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("field.looseCaptures.photographKind")}</th>
                  <th>{t("field.looseCaptures.photographCapturedAt")}</th>
                  <th>{t("field.looseCaptures.photographNote")}</th>
                  <th>{t("field.looseCaptures.photographSize")}</th>
                  <th>{t("field.looseCaptures.photographFile")}</th>
                </tr>
              </thead>
              <tbody>
                {detail.media.map((item) => (
                  <tr data-testid="loose-capture-photograph" key={item.mediaId}>
                    <td>{mediaKindLabel(t, item.kind)}</td>
                    <td>
                      {fmt.dateTime(new Date(item.capturedAt))}
                      <span className={styles.muted}>
                        {" · "}
                        {item.hasLocation
                          ? t("field.looseCaptures.photographHasLocation")
                          : t("field.looseCaptures.photographNoLocation")}
                      </span>
                    </td>
                    <td>{item.note ?? t("common.missing")}</td>
                    <td>{fmt.bytes(item.sizeBytes)}</td>
                    <td>
                      {/*
                        No `target="_blank"`: the handler answers 303 to a link that lives for five
                        minutes, and a tab left open on an expired credential is a tab showing an
                        error nobody can act on.
                      */}
                      <a
                        href={fieldMediaHref(tenant, project, item.mediaId, "field")}
                        rel="noreferrer"
                      >
                        {t("field.looseCaptures.photographOpen")}
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className={styles.note}>{t("field.looseCaptures.photographsNote")}</p>
        </PanelBody>
      </Panel>

      {canLink && choices ? (
        <LooseCaptureLinkFlow
          captureId={capture.captureId}
          choices={choices}
          liveLink={
            liveLink
              ? { linkId: liveLink.linkId, kind: liveLink.kind, label: liveLink.label }
              : null
          }
          project={project}
          submitted={submitted}
          suggestedRoadLabel={capture.suggestedRoadLabel}
          tenant={tenant}
        />
      ) : (
        <Panel>
          <PanelHeader label={t("field.looseCaptures.linkTitle")} />
          <PanelBody>
            <p className={styles.note}>{t("field.looseCaptures.readOnlyNote")}</p>
          </PanelBody>
        </Panel>
      )}
    </div>
  );
}

/**
 * An answer, in words. Option answers are rendered through the option's **label**, never its code:
 * a code is a stored value and this is a screen (ADR-025).
 */
function readAnswer(
  answer: LooseCaptureDetail["answers"][string],
  question: ReturnType<typeof localizeQuestion>,
  { t, fmt }: Pick<I18n, "t" | "fmt">,
): string {
  switch (answer.kind) {
    // Contestada y con el valor reservado (TD-183). Se dice; no se deja la fila en blanco, que es
    // lo que esta pantalla hacía y lo que hace leer una ficha como incompleta.
    case "reserved":
      return t("field.answer.reserved");
    case "text":
      return answer.value;
    case "number":
      return fmt.decimal(answer.value);
    case "boolean":
      return answer.value ? t("common.yes") : t("common.no");
    case "date":
      return fmt.isoDate(answer.value);
    case "option":
      return labelOf(question, answer.optionCode);
    case "options":
      return answer.optionCodes.map((code) => labelOf(question, code)).join(" · ");
  }
}

function labelOf(question: ReturnType<typeof localizeQuestion>, code: string): string {
  // A code with no option in this version is shown as the code: it is the questionnaire's own
  // identifier, and inventing a word for it would be inventing an answer.
  return question.options.find((option) => option.code === code)?.label ?? code;
}
