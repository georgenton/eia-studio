"use client";

import { Panel, PanelBody, PanelHeader } from "@eia/ui";
import { useState, useTransition } from "react";

import { useI18n } from "@/components/i18n/locale-provider";
import { activateCampaignAction, createCampaignAction } from "@/lib/field-work-actions";

import styles from "./field-work.module.css";

export interface PublishedVersionOption {
  readonly id: string;
  readonly label: string;
  readonly templateName: string;
  /** @deprecated Read `templateCampaignName`; kept while callers migrate. */
  readonly currentCampaignName: string | null;
  /** A campaign on **this version** that has not closed, when there is one. */
  readonly ownCampaignName: string | null;
  /** The campaign currently in the field for **this sheet**, on whatever version. */
  readonly templateCampaignName: string | null;
}

/**
 * Opening the operation that field work belongs to.
 *
 * Until this existed, a project with cartography and a published questionnaire reached *Asignación
 * de predios* and found an empty state: there was no campaign, and nothing on any screen could
 * make one. The surface is deliberately small — a name, a published questionnaire, a channel, two
 * optional dates — because a campaign is an operational snapshot, not a plan: no calendar, no
 * distribution rules, no bulk assignment.
 *
 * Creating and activating are two buttons because they are two decisions. A draft can be looked
 * at, have parcels assigned to it and be abandoned; activating is the moment a technician's phone
 * starts downloading it, and the server refuses it until a published questionnaire, at least one
 * assignment and a compatible channel are all true.
 */
export function CampaignOpener({
  tenant,
  project,
  versions,
  draft,
}: {
  readonly tenant: string;
  readonly project: string;
  readonly versions: readonly PublishedVersionOption[];
  /** A campaign that exists but has not been activated, when there is one. */
  readonly draft: {
    readonly id: string;
    readonly name: string;
    readonly assignments: number;
  } | null;
}) {
  const { t } = useI18n();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /*
   * **A version is offered unless that version already has a campaign.**
   *
   * Two facts that look like one. A sheet runs one *active* campaign at a time (migración 0065),
   * and a version may have a campaign of its own. Filtering on the first hid every version of a
   * sheet that was in the field — including the corrected one somebody had just published, which
   * is precisely the version they now want to prepare. The use-case always allowed that draft; no
   * screen could ask for it.
   *
   * So the filter is `ownCampaignName`: opening a second campaign on the same version would be
   * asking for an operation that already exists. A version whose *sheet* is in the field on
   * another version is offered, and says so — what it creates is a draft beside the live one, and
   * the relevo is still two deliberate acts afterwards.
   */
  const openable = versions.filter((v) => v.ownCampaignName === null);
  const taken = versions.filter((v) => v.ownCampaignName !== null);
  const [name, setName] = useState("");
  const [versionId, setVersionId] = useState(openable[0]?.id ?? "");
  const chosen = openable.find((v) => v.id === versionId);
  const [startsOn, setStartsOn] = useState("");
  const [targetOn, setTargetOn] = useState("");

  function run(
    action: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>,
  ) {
    setMessage(null);
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.ok) setMessage(result.message);
      else setError(result.error);
    });
  }

  if (draft !== null) {
    return (
      <Panel>
        <PanelHeader label={t("field.campaign.draftTitle")} />
        <PanelBody>
          <p className={styles.lead}>{t("field.campaign.draftLead")}</p>
          <p data-testid="campaign-draft-name">
            <strong>{draft.name}</strong> ·{" "}
            {t("field.campaign.assignmentCount", { count: String(draft.assignments) })}
          </p>
          <button
            className={styles.primary}
            data-testid="campaign-activate"
            disabled={pending}
            onClick={() => {
              run(() => activateCampaignAction({ tenant, project, campaignId: draft.id }));
            }}
            type="button"
          >
            {t("field.campaign.activate")}
          </button>
          {message !== null && <p data-testid="campaign-ok">{message}</p>}
          {/* The server's own words: why it cannot be activated yet is the useful part. */}
          {error !== null && <p data-testid="campaign-error">{error}</p>}
        </PanelBody>
      </Panel>
    );
  }

  return (
    <Panel>
      <PanelHeader label={t("field.campaign.createTitle")} />
      <PanelBody>
        <p className={styles.lead}>{t("field.campaign.createLead")}</p>
        {openable.length === 0 ? (
          <p data-testid="campaign-no-versions">
            {versions.length === 0
              ? t("field.campaign.noVersions")
              : t("field.campaign.allInstrumentsTaken")}
          </p>
        ) : (
          <div className={styles.form}>
            <label className={styles.field}>
              {t("field.campaign.name")}
              <input
                data-testid="campaign-name"
                onChange={(e) => setName(e.target.value)}
                placeholder={t("field.campaign.namePlaceholder")}
                type="text"
                value={name}
              />
            </label>
            <label className={styles.field}>
              {t("field.campaign.version")}
              <select
                data-testid="campaign-version"
                onChange={(e) => setVersionId(e.target.value)}
                value={versionId}
              >
                {openable.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.templateName} · {v.label}
                    {v.templateCampaignName === null
                      ? ""
                      : ` ${t("field.campaign.successorSuffix")}`}
                  </option>
                ))}
              </select>
            </label>
            {/*
             * What pressing *Crear campaña* will and will not do, said before it is pressed. A
             * draft beside a live campaign is the correct and surprising case: nothing moves to
             * the new version until somebody closes the current operation and activates this one.
             */}
            {chosen !== undefined && chosen.templateCampaignName !== null && (
              <p className={styles.lead} data-testid="campaign-successor-note">
                {t("field.campaign.successorNote", {
                  instrument: chosen.templateName,
                  campaign: chosen.templateCampaignName,
                })}
              </p>
            )}
            <label className={styles.field}>
              {t("field.campaign.startsOn")}
              <input
                data-testid="campaign-starts-on"
                onChange={(e) => setStartsOn(e.target.value)}
                type="date"
                value={startsOn}
              />
            </label>
            <label className={styles.field}>
              {t("field.campaign.targetOn")}
              <input
                data-testid="campaign-target-on"
                onChange={(e) => setTargetOn(e.target.value)}
                type="date"
                value={targetOn}
              />
            </label>
            <button
              className={styles.primary}
              data-testid="campaign-create"
              disabled={pending || name.trim().length < 3 || versionId === ""}
              onClick={() => {
                run(() =>
                  createCampaignAction({
                    tenant,
                    project,
                    name: name.trim(),
                    surveyVersionId: versionId,
                    // The phone is the channel this exists for; the web form stays available to a
                    // project configured for it, and the server decides which the policy allows.
                    captureChannel: "EIA_FIELD_MOBILE",
                    startsOn: startsOn === "" ? null : startsOn,
                    targetOn: targetOn === "" ? null : targetOn,
                  }),
                );
              }}
              type="button"
            >
              {t("field.campaign.create")}
            </button>
          </div>
        )}
        {taken.length > 0 && (
          <ul className={styles.muted} data-testid="campaign-taken">
            {taken.map((v) => (
              <li key={v.id}>
                {t("field.campaign.instrumentTaken", {
                  instrument: v.templateName,
                  version: v.label,
                  campaign: v.ownCampaignName ?? "",
                })}
              </li>
            ))}
          </ul>
        )}
        {message !== null && <p data-testid="campaign-ok">{message}</p>}
        {error !== null && <p data-testid="campaign-error">{error}</p>}
      </PanelBody>
    </Panel>
  );
}
