"use client";

import type { OfficialSelectorFinding, OfficialSurveyImportResult } from "@eia/application";
import { Chip, Panel, PanelBody, PanelHeader } from "@eia/ui";
import { useRef, useState, useTransition } from "react";

import { useI18n } from "@/components/i18n/locale-provider";
import {
  applyOfficialSurveysAction,
  planOfficialSurveysAction,
} from "@/lib/official-survey-actions";

import styles from "./intake.module.css";

/**
 * *Cargar las fichas oficiales entregadas* (ADR-048).
 *
 * ## Why this panel exists beside the per-question editor
 *
 * The editor above writes a questionnaire one question at a time, which is the right surface for
 * writing one and an impractical one for 174 questions transcribed from three delivered sheets. The
 * only route for those was an operator command that refuses production — so a production project
 * could be created and its cartography loaded in the product and then stop, one step short of a
 * campaign being assignable.
 *
 * ## Preview, then one action
 *
 * *Previsualizar* writes nothing and shows what each instrument would do. What comes back with it
 * is **one** offered action and the approval that binds it — this project, this delivery, this
 * action and what is already published here. The screen renders that one button; the server
 * re-derives the same approval inside its transaction and refuses anything else.
 *
 * Both buttons used to be on screen at once, so «Publicar las fichas» was offered for a run the
 * preview had described as needing the next version, and a project that already held a different
 * version of one sheet could be left with two new questionnaires and one from before.
 *
 * The file never leaves the browser as a file. Its text is posted, parsed, used, and not stored —
 * what ends up in the project is the questionnaire.
 */
export function OfficialSurveyLoad({
  tenant,
  project,
  canPublish,
}: {
  tenant: string;
  project: string;
  canPublish: boolean;
}) {
  const { t } = useI18n();
  const fileInput = useRef<HTMLInputElement>(null);
  const [specification, setSpecification] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [result, setResult] = useState<OfficialSurveyImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const read = async (file: File): Promise<void> => {
    const text = await file.text();
    setSpecification(text);
    setFileName(file.name);
    /* A new file invalidates the approval: the fingerprint on screen is the old one's. */
    setResult(null);
    setError(null);
  };

  const preview = () => {
    if (specification === null) {
      setError(t("officialSurveys.noFile"));
      return;
    }
    startTransition(async () => {
      const outcome = await planOfficialSurveysAction({
        tenant,
        project,
        specification,
        documents: null,
      });
      if (outcome.ok) {
        setResult(outcome.result);
        setError(null);
      } else {
        setResult(null);
        setError(outcome.error);
      }
    });
  };

  const publish = () => {
    const approval = result?.approval ?? null;
    if (specification === null || approval === null) return;
    startTransition(async () => {
      const outcome = await applyOfficialSurveysAction({
        tenant,
        project,
        specification,
        documents: null,
        approvedFingerprint: approval.fingerprint,
        newVersion: approval.action === "publish_next_version",
      });
      if (outcome.ok) {
        setResult(outcome.result);
        setError(null);
      } else {
        setError(outcome.error);
      }
    });
  };

  const outcomeLabel = (instrument: OfficialSurveyImportResult["instruments"][number]): string => {
    /*
     * A position this run finished declaring is said beside the outcome rather than instead of it:
     * on a project loaded before ADR-049 the honest sentence is «already published — and the
     * delivery position is now declared», and the first half alone would hide a write.
     */
    const completed =
      instrument.deliveryOrdinalCompleted === null
        ? ""
        : ` · ${t("officialSurveys.orderCompleted", {
            position: String(instrument.deliveryOrdinalCompleted),
          })}`;
    if (instrument.applied) {
      return t("officialSurveys.applied", { label: instrument.publishedAs ?? "?" }) + completed;
    }
    if (instrument.reason !== null) {
      return t("officialSurveys.notApplied", { reason: instrument.reason }) + completed;
    }
    switch (instrument.outcome) {
      case "would_create":
        return t("officialSurveys.outcomeWouldCreate");
      case "would_add_version":
        return t("officialSurveys.outcomeWouldAddVersion");
      case "already_published":
        return t("officialSurveys.outcomeAlreadyPublished", {
          label: instrument.inProject.alreadyPublishedAs ?? "?",
        });
      case "needs_new_version":
        return t("officialSurveys.outcomeNeedsNewVersion");
      case "blocked_by_draft":
        return t("officialSurveys.outcomeBlockedByDraft", {
          label: instrument.inProject.openDraftLabel ?? "?",
        });
    }
  };

  /*
   * A finding is a code, not a sentence (ADR-025): the application layer names what it found and
   * this is where it is said in the reader's language. The identifiers inside one — a
   * questionnaire key, a version label — are the product's own names and are printed as they are.
   */
  const findingText = (finding: OfficialSelectorFinding): string => {
    switch (finding.code) {
      case "not_delivered":
        return t("officialSurveys.findingNotDelivered", { key: finding.templateKey });
      case "missing":
        return t("officialSurveys.findingMissing", { key: finding.templateKey });
      case "no_published":
        return t("officialSurveys.findingNoPublished", { key: finding.templateKey });
      case "several_published":
        return t("officialSurveys.findingSeveralPublished", {
          key: finding.templateKey,
          labels: finding.labels.join(", "),
        });
      case "draft_open":
        return t("officialSurveys.findingDraftOpen", {
          key: finding.templateKey,
          label: finding.label,
        });
      case "content_differs":
        return t("officialSurveys.findingContentDiffers", {
          key: finding.templateKey,
          label: finding.label,
        });
      case "content_unchecked":
        return t("officialSurveys.findingContentUnchecked", { key: finding.templateKey });
    }
  };

  /*
   * One offer, decided by the server from what it read. The screen never has to work out whether
   * «publish» or «publish as the next version» is the honest button, because offering both was
   * the defect: a run the preview described as a correction could be sent as an ordinary one.
   */
  const approval = result !== null && result.mode === "plan" ? result.approval : null;
  const blockedByDraft =
    result !== null && result.instruments.some((i) => i.outcome === "blocked_by_draft");
  const nothingToWrite =
    result !== null &&
    result.mode === "plan" &&
    result.approval === null &&
    !blockedByDraft &&
    result.instruments.every((i) => i.outcome === "already_published");
  const personal = result?.instruments.reduce((sum, i) => sum + i.personalQuestions, 0) ?? 0;

  return (
    <Panel>
      <PanelHeader label={t("officialSurveys.title")} />
      <PanelBody>
        <p className={styles.note}>{t("officialSurveys.lead")}</p>
        {!canPublish ? <p className={styles.subtle}>{t("officialSurveys.cannotPublish")}</p> : null}

        <div className={styles.field}>
          <label className={styles.label} htmlFor="official-survey-spec">
            {t("officialSurveys.chooseFile")}
          </label>
          <input
            accept="application/json,.json"
            className={styles.input}
            data-testid="official-survey-spec"
            id="official-survey-spec"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void read(file);
            }}
            ref={fileInput}
            type="file"
          />
          {fileName !== null ? <p className={styles.subtle}>{fileName}</p> : null}
        </div>

        <div className={styles.actions}>
          <button
            className={styles.primary}
            data-testid="official-survey-preview"
            disabled={pending || specification === null}
            onClick={preview}
            type="button"
          >
            {t("officialSurveys.preview")}
          </button>
          {canPublish && approval !== null ? (
            <button
              className={styles.primary}
              data-testid={
                approval.action === "publish_next_version"
                  ? "official-survey-apply-new-version"
                  : approval.action === "complete_order"
                    ? "official-survey-complete-order"
                    : "official-survey-apply"
              }
              disabled={pending}
              onClick={publish}
              type="button"
            >
              {approval.action === "publish_next_version"
                ? t("officialSurveys.applyWithNewVersion")
                : approval.action === "complete_order"
                  ? t("officialSurveys.applyCompleteOrder")
                  : t("officialSurveys.apply")}
            </button>
          ) : null}
        </div>

        {error !== null ? (
          <p className={styles.bad} role="alert">
            {error}
          </p>
        ) : null}

        {result !== null ? (
          <>
            <p className={styles.counts}>
              <span className={styles.label}>{t("officialSurveys.runFingerprint")}</span>{" "}
              <code className={styles.code} data-testid="official-survey-fingerprint">
                {result.runFingerprint}
              </code>
            </p>
            <p className={styles.subtle}>{t("officialSurveys.runFingerprintHelp")}</p>
            {approval !== null ? (
              <>
                <p className={styles.counts}>
                  <span className={styles.label}>{t("officialSurveys.approvalFingerprint")}</span>{" "}
                  <code className={styles.code} data-testid="official-survey-approval">
                    {approval.fingerprint}
                  </code>
                </p>
                <p className={styles.subtle}>{t("officialSurveys.approvalFingerprintHelp")}</p>
              </>
            ) : null}
            {blockedByDraft ? (
              <p className={styles.bad} data-testid="official-survey-blocked">
                {t("officialSurveys.blockedByDraft")}
              </p>
            ) : null}
            {nothingToWrite ? (
              <p className={styles.ok} data-testid="official-survey-nothing">
                {t("officialSurveys.nothingToWrite")}
              </p>
            ) : null}

            <table className={styles.table}>
              <tbody>
                {result.instruments.map((instrument) => (
                  <tr key={instrument.templateKey}>
                    <td>
                      <span className={styles.checkName}>{instrument.name}</span>
                      <span className={styles.subtle}>
                        {" "}
                        {t("officialSurveys.questions", { count: String(instrument.questions) })}
                        {instrument.declaredInSpec !== null &&
                        instrument.declaredInSpec !== instrument.questions
                          ? ` · ${t("officialSurveys.declaredInSpec", {
                              count: String(instrument.declaredInSpec),
                            })}`
                          : ""}
                      </span>
                    </td>
                    <td data-testid={`official-survey-outcome-${instrument.templateKey}`}>
                      {outcomeLabel(instrument)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {personal > 0 ? (
              <p className={styles.subtle}>
                {t("officialSurveys.personalQuestions", { count: String(personal) })} ·{" "}
                {t("officialSurveys.personalNotice")}
              </p>
            ) : null}

            <p className={styles.label}>{t("officialSurveys.selectorTitle")}</p>
            {result.selector.findings.length === 0 ? (
              <p className={styles.ok}>{t("officialSurveys.selectorClean")}</p>
            ) : (
              <>
                <p className={styles.bad}>{t("officialSurveys.selectorFindings")}</p>
                {result.selector.findings.map((finding) => (
                  <p className={styles.subtle} key={`${finding.code}:${finding.templateKey}`}>
                    {findingText(finding)}
                  </p>
                ))}
              </>
            )}
            <p className={styles.counts}>
              {result.selector.templates.map((template) => (
                <Chip key={template.key} tone="neutral">
                  {template.key}
                  {template.versions.length > 0
                    ? ` · ${template.versions.map((v) => `${v.label} ${v.status}`).join(" · ")}`
                    : ""}
                </Chip>
              ))}
            </p>
          </>
        ) : null}
      </PanelBody>
    </Panel>
  );
}
