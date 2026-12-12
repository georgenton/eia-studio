"use client";

import type { OfficialSurveyImportResult } from "@eia/application";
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
 * ## Preview, then publish, and the fingerprint between them
 *
 * *Previsualizar* writes nothing and shows what each instrument would do, with a fingerprint over
 * the whole run. *Publicar* sends that fingerprint back, and the server refuses if the run it
 * computes is not the one that was approved: a file changed between the two clicks publishes
 * nothing rather than publishing something nobody read.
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

  const publish = (newVersion: boolean) => {
    if (specification === null || result === null) return;
    startTransition(async () => {
      const outcome = await applyOfficialSurveysAction({
        tenant,
        project,
        specification,
        documents: null,
        approvedFingerprint: result.runFingerprint,
        newVersion,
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
    if (instrument.applied) {
      return t("officialSurveys.applied", { label: instrument.publishedAs ?? "?" });
    }
    if (instrument.reason !== null) {
      return t("officialSurveys.notApplied", { reason: instrument.reason });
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
    }
  };

  /* Offered only when the run actually needs it, so «next version» is never the ordinary path. */
  const anyNeedsNewVersion =
    result !== null && result.instruments.some((i) => i.outcome === "needs_new_version");
  const anythingToWrite =
    result !== null &&
    result.mode === "plan" &&
    result.instruments.some((i) => i.outcome !== "already_published");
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
          {canPublish && anythingToWrite ? (
            <button
              className={styles.primary}
              data-testid="official-survey-apply"
              disabled={pending}
              onClick={() => publish(false)}
              type="button"
            >
              {t("officialSurveys.apply")}
            </button>
          ) : null}
          {canPublish && anyNeedsNewVersion ? (
            <button
              className={styles.primary}
              data-testid="official-survey-apply-new-version"
              disabled={pending}
              onClick={() => publish(true)}
              type="button"
            >
              {t("officialSurveys.applyWithNewVersion")}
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
                  <p className={styles.subtle} key={finding}>
                    {finding}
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
