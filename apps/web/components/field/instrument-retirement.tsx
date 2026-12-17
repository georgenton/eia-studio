"use client";

import { useState, useTransition } from "react";

import { useI18n } from "@/components/i18n/locale-provider";
import { restoreInstrumentAction, retireInstrumentAction } from "@/lib/field-work-actions";

import styles from "./field-overview.module.css";

/**
 * Taking a delivered instrument out of the operation, from the page that shows the operation.
 *
 * Beside `CampaignCloser` and deliberately not the same control. Closing a campaign ends a round
 * of work; this says the study stops asking the questionnaire — it is gone from the parcel
 * assignment, from the loose-survey selector on both clients, from the Field Pack and from the
 * export of the current operation, and the server refuses a direct request that tries to start a
 * capture against it (migration 0085).
 *
 * Three things the person sees before they can press it: what retiring preserves, that any open
 * campaign closes with it, and a reason they have to write. The reason is not a formality — it is
 * what a reader finds in a year when a delivered sheet stops in the middle of a campaign.
 */
export function InstrumentRetirement({
  tenant,
  project,
  templateId,
  templateName,
  retired,
}: {
  readonly tenant: string;
  readonly project: string;
  readonly templateId: string;
  readonly templateName: string;
  readonly retired: boolean;
}) {
  const { t } = useI18n();
  const [asked, setAsked] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (message !== null) {
    return (
      <p className={styles.historyNote} data-testid="instrument-retirement-done">
        {message}
      </p>
    );
  }

  if (retired) {
    return (
      <div className={styles.closeBlock}>
        <p className={styles.historyNote}>{t("field.instrument.retiredBadge")}</p>
        <button
          className={styles.closeCancel}
          data-testid="instrument-restore"
          disabled={pending}
          onClick={() => {
            setError(null);
            startTransition(async () => {
              const result = await restoreInstrumentAction({ tenant, project, templateId });
              if (result.ok) setMessage(result.message);
              else setError(result.error);
            });
          }}
          type="button"
        >
          {t("field.instrument.restore")}
        </button>
        {error !== null && <p data-testid="instrument-retirement-error">{error}</p>}
      </div>
    );
  }

  if (!asked) {
    return (
      <div className={styles.closeBlock}>
        <button
          className={styles.closeAsk}
          data-testid="instrument-retire-ask"
          onClick={() => setAsked(true)}
          type="button"
        >
          {t("field.instrument.retireTitle")}
        </button>
        {error !== null && <p data-testid="instrument-retirement-error">{error}</p>}
      </div>
    );
  }

  return (
    <div className={styles.closeBlock} data-testid="instrument-retire-confirm">
      <p>
        <strong>{t("field.instrument.retireAsk", { name: templateName })}</strong>
      </p>
      <p>{t("field.instrument.retireLead")}</p>
      <p>{t("field.instrument.retireWarning")}</p>
      <label htmlFor={`retire-reason-${templateId}`}>{t("field.instrument.retireReason")}</label>
      <textarea
        data-testid="instrument-retire-reason"
        id={`retire-reason-${templateId}`}
        onChange={(event) => setReason(event.target.value)}
        rows={3}
        value={reason}
      />
      <p className={styles.historyNote}>{t("field.instrument.retireReasonHint")}</p>
      <div className={styles.closeActions}>
        <button
          className={styles.closeConfirm}
          data-testid="instrument-retire-confirm-button"
          disabled={pending || reason.trim().length < 12}
          onClick={() => {
            setError(null);
            startTransition(async () => {
              const result = await retireInstrumentAction({
                tenant,
                project,
                templateId,
                reason: reason.trim(),
              });
              if (result.ok) setMessage(result.message);
              else {
                setError(result.error);
                setAsked(false);
              }
            });
          }}
          type="button"
        >
          {t("field.instrument.retireConfirm")}
        </button>
        <button
          className={styles.closeCancel}
          data-testid="instrument-retire-cancel"
          disabled={pending}
          onClick={() => setAsked(false)}
          type="button"
        >
          {t("field.campaign.closeCancel")}
        </button>
      </div>
      {error !== null && <p data-testid="instrument-retirement-error">{error}</p>}
    </div>
  );
}
