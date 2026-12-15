"use client";

import { useState, useTransition } from "react";

import { closeCampaignAction } from "@/lib/field-work-actions";
import { useI18n } from "@/components/i18n/locale-provider";

import styles from "./field-overview.module.css";

/**
 * Ending an operation, with its consequences said out loud first.
 *
 * Two presses rather than one, and the second one only after a paragraph naming what closing does:
 * phones stop downloading it, no new capture can be sent against it, the parcels become free for
 * somebody else in the next campaign, and **nothing already captured moves or changes** — the
 * assignments, visits, sheets, answers and photographs stay, and a sheet already answered keeps
 * for ever the questionnaire version it was asked with (ADR-006, ADR-026).
 *
 * This is the control the relevo to a corrected questionnaire needs. Until it existed the only
 * paths out of an active campaign were the demonstration seeder and `supersedeOtherCampaigns`,
 * which closes *the other* campaigns of the instrument — a different decision, and the wrong one
 * for somebody who means to end this one.
 */
export function CampaignCloser({
  tenant,
  project,
  campaignId,
  assignments,
  submitted,
}: {
  readonly tenant: string;
  readonly project: string;
  readonly campaignId: string;
  readonly assignments: number;
  readonly submitted: number;
}) {
  const { t, fmt } = useI18n();
  const [asked, setAsked] = useState(false);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (message !== null) {
    return (
      <p className={styles.historyNote} data-testid="campaign-closed">
        {message}
      </p>
    );
  }

  if (!asked) {
    return (
      <div className={styles.closeBlock}>
        <button
          className={styles.closeAsk}
          data-testid="campaign-close-ask"
          onClick={() => setAsked(true)}
          type="button"
        >
          {t("field.campaign.closeTitle")}
        </button>
        {error !== null && <p data-testid="campaign-close-error">{error}</p>}
      </div>
    );
  }

  return (
    <div className={styles.closeBlock} data-testid="campaign-close-confirm">
      <p>{t("field.campaign.closeLead")}</p>
      <p>
        {t("field.campaign.closeConsequences", {
          assignments: fmt.count(assignments),
          submitted: fmt.count(submitted),
        })}
      </p>
      <div className={styles.closeActions}>
        <button
          className={styles.closeConfirm}
          data-testid="campaign-close-confirm-button"
          disabled={pending}
          onClick={() => {
            setError(null);
            startTransition(async () => {
              const result = await closeCampaignAction({ tenant, project, campaignId });
              if (result.ok) setMessage(result.message);
              else {
                setError(result.error);
                setAsked(false);
              }
            });
          }}
          type="button"
        >
          {t("field.campaign.closeConfirm")}
        </button>
        <button
          className={styles.closeCancel}
          data-testid="campaign-close-cancel"
          disabled={pending}
          onClick={() => setAsked(false)}
          type="button"
        >
          {t("field.campaign.closeCancel")}
        </button>
      </div>
      {error !== null && <p data-testid="campaign-close-error">{error}</p>}
    </div>
  );
}
