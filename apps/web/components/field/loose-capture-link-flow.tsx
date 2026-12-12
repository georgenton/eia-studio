"use client";

import type { LooseLinkChoices } from "@eia/application";
import { Panel, PanelBody, PanelHeader } from "@eia/ui";
import { useId, useState, useTransition } from "react";

import { useI18n } from "@/components/i18n/locale-provider";
import { looseLinkKindLabel } from "@/lib/labels";
import {
  linkLooseCaptureAction,
  withdrawLooseCaptureLinkAction,
} from "@/lib/loose-capture-actions";

import styles from "./loose-captures.module.css";

/**
 * *Elegir vía → elegir predio o comunidad → revisar → confirmar vínculo.*
 *
 * Four steps because there are four decisions, and the third one is the point: a person reads back
 * what they are about to record — the road, the place, whether it is *the* destination, and the
 * reason they are giving — before anything is written. A link is append-only, so the review step is
 * the only place it can be reconsidered.
 *
 * **Nothing here is suggested by position.** The roads are the project's cartography plus the label
 * somebody wrote down in the field, marked as what it is; the parcels are the project's, in
 * chainage order. There is no distance, no "nearest", no coordinate in the payload and none in the
 * use-case. The location of an assembly is not the location of a parcel.
 *
 * The fourth step is a single button, and after it the form is done: a second destination for the
 * same interview is a **correction**, which starts from the current one and says so.
 */
export function LooseCaptureLinkFlow({
  tenant,
  project,
  captureId,
  choices,
  submitted,
  suggestedRoadLabel,
  liveLink,
}: {
  tenant: string;
  project: string;
  captureId: string;
  choices: LooseLinkChoices;
  /**
   * Whether the interview is finished. It no longer decides whether the control exists — a draft
   * may be placed, which is how a parcel reaches the cartography without re-interviewing a
   * household — and is used to say so on screen.
   */
  submitted: boolean;
  suggestedRoadLabel: string | null;
  /*
   * The destination the study currently takes, whatever kind it is — including a placeholder a
   * technician declared from the roadside (ADR-051), which this form does not offer and must still
   * be able to read: a correction starts from the current destination, and a kind this component
   * did not know would make the one surface that can correct it refuse to render.
   */
  liveLink: {
    linkId: string;
    kind: "ROAD" | "PARCEL" | "TEMPORARY_PARCEL";
    label: string;
  } | null;
}) {
  const { t } = useI18n();
  const formId = useId();
  const [step, setStep] = useState(0);
  const [road, setRoad] = useState<string>(choices.roads[0]?.label ?? suggestedRoadLabel ?? "");
  const [typedRoad, setTypedRoad] = useState("");
  const [usesTypedRoad, setUsesTypedRoad] = useState(choices.roads.length === 0);
  const [toParcel, setToParcel] = useState(false);
  const [parcelId, setParcelId] = useState<string>(choices.parcels[0]?.parcelId ?? "");
  const [isPrimary, setIsPrimary] = useState(true);
  const [reason, setReason] = useState("");
  const [corrects, setCorrects] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  /* Undoing a destination is its own little form, with its own reason. */
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState("");

  const roadLabel = usesTypedRoad ? typedRoad.trim() : road;
  const parcel = choices.parcels.find((candidate) => candidate.parcelId === parcelId) ?? null;
  const STEPS = [
    t("field.looseCaptures.stepRoad"),
    t("field.looseCaptures.stepPlace"),
    t("field.looseCaptures.stepReview"),
    t("field.looseCaptures.stepConfirm"),
  ];

  const confirm = () => {
    setMessage(null);
    setError(null);
    startTransition(async () => {
      const result = await linkLooseCaptureAction({
        tenant,
        project,
        captureId,
        linkKind: toParcel ? "PARCEL" : "ROAD",
        parcelId: toParcel ? parcelId : null,
        roadLabel: toParcel ? null : roadLabel,
        isPrimary,
        reason: reason.trim(),
        // A correction names the link it replaces, so the first one keeps its author and reason.
        supersedesLinkId: corrects && liveLink ? liveLink.linkId : null,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(result.message);
      setStep(0);
      setReason("");
    });
  };

  const withdraw = () => {
    if (!liveLink) return;
    setMessage(null);
    setError(null);
    startTransition(async () => {
      const result = await withdrawLooseCaptureLinkAction({
        tenant,
        project,
        captureId,
        linkId: liveLink.linkId,
        reason: withdrawReason.trim(),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(result.message);
      setWithdrawing(false);
      setWithdrawReason("");
    });
  };

  const canAdvance =
    step === 0
      ? roadLabel !== "" || toParcel
      : step === 1
        ? !toParcel || parcelId !== ""
        : reason.trim().length >= 4;

  return (
    <Panel>
      <PanelHeader
        label={t("field.looseCaptures.linkTitle")}
        note={t("field.looseCaptures.stepPosition", {
          current: String(step + 1),
          total: String(STEPS.length),
        })}
      />
      <PanelBody>
        <ol className={styles.steps}>
          {STEPS.map((label, index) => (
            <li className={index === step ? styles.stepCurrent : undefined} key={label}>
              {index + 1}. {label}
            </li>
          ))}
        </ol>

        <p className={styles.note}>{t("field.looseCaptures.noProximityNotice")}</p>

        {/* Step 1 — the road. */}
        {step === 0 ? (
          <>
            {choices.roads.length === 0 ? (
              <p className={styles.note}>{t("field.looseCaptures.noRoads")}</p>
            ) : (
              <label className={styles.field} htmlFor={`${formId}-road`}>
                {t("field.looseCaptures.chooseRoad")}
                <select
                  className={styles.select}
                  data-testid="loose-link-road"
                  disabled={usesTypedRoad}
                  id={`${formId}-road`}
                  onChange={(event) => setRoad(event.target.value)}
                  value={road}
                >
                  {choices.roads.map((candidate) => (
                    <option key={candidate.label} value={candidate.label}>
                      {candidate.label}
                    </option>
                  ))}
                </select>
                <span className={styles.help}>
                  {choices.roads.find((candidate) => candidate.label === road)?.fromCartography
                    ? t("field.looseCaptures.roadFromCartography")
                    : t("field.looseCaptures.roadFromField")}
                </span>
              </label>
            )}
            <label className={styles.choice} htmlFor={`${formId}-typed`}>
              <input
                checked={usesTypedRoad}
                id={`${formId}-typed`}
                onChange={(event) => setUsesTypedRoad(event.target.checked)}
                type="checkbox"
              />
              {t("field.looseCaptures.roadOther")}
            </label>
            {usesTypedRoad ? (
              <label className={styles.field} htmlFor={`${formId}-typed-label`}>
                {t("field.looseCaptures.roadLabel")}
                <input
                  className={styles.input}
                  data-testid="loose-link-road-label"
                  id={`${formId}-typed-label`}
                  maxLength={200}
                  onChange={(event) => setTypedRoad(event.target.value)}
                  value={typedRoad}
                />
              </label>
            ) : null}
          </>
        ) : null}

        {/* Step 2 — a parcel, or the community and the road, which is a complete destination. */}
        {step === 1 ? (
          <>
            <label className={styles.choice} htmlFor={`${formId}-community`}>
              <input
                checked={!toParcel}
                id={`${formId}-community`}
                name={`${formId}-place`}
                onChange={() => setToParcel(false)}
                type="radio"
              />
              <span>
                {t("field.looseCaptures.toCommunity")}
                <span className={styles.help}> {t("field.looseCaptures.toCommunityHelp")}</span>
              </span>
            </label>
            <label className={styles.choice} htmlFor={`${formId}-parcel-choice`}>
              <input
                checked={toParcel}
                disabled={choices.parcels.length === 0}
                id={`${formId}-parcel-choice`}
                name={`${formId}-place`}
                onChange={() => setToParcel(true)}
                type="radio"
              />
              {t("field.looseCaptures.toParcel")}
            </label>
            {choices.parcels.length === 0 ? (
              <p className={styles.note}>{t("field.looseCaptures.noParcels")}</p>
            ) : toParcel ? (
              <label className={styles.field} htmlFor={`${formId}-parcel`}>
                {t("field.looseCaptures.chooseParcel")}
                <select
                  className={styles.select}
                  data-testid="loose-link-parcel"
                  id={`${formId}-parcel`}
                  onChange={(event) => setParcelId(event.target.value)}
                  value={parcelId}
                >
                  {choices.parcels.map((candidate) => (
                    <option key={candidate.parcelId} value={candidate.parcelId}>
                      {candidate.parcelCode}
                      {candidate.sectorLabel ? ` · ${candidate.sectorLabel}` : ""}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </>
        ) : null}

        {/* Step 3 — read it back, say why, and decide whether it is *the* destination. */}
        {step === 2 ? (
          <>
            <dl className={styles.pairs}>
              <dt>{t("field.looseCaptures.reviewTitle")}</dt>
              <dd data-testid="loose-link-review">
                {toParcel && parcel
                  ? `${looseLinkKindLabel(t, "PARCEL")} · ${parcel.parcelCode}`
                  : `${looseLinkKindLabel(t, "ROAD")} · ${roadLabel}`}
              </dd>
            </dl>
            <p className={styles.note}>{t("field.looseCaptures.reviewNotDelivery")}</p>
            <label className={styles.choice} htmlFor={`${formId}-primary`}>
              <input
                checked={isPrimary}
                id={`${formId}-primary`}
                onChange={(event) => setIsPrimary(event.target.checked)}
                type="checkbox"
              />
              {isPrimary ? t("field.looseCaptures.primary") : t("field.looseCaptures.additional")}
            </label>
            {liveLink && isPrimary ? (
              <label className={styles.choice} htmlFor={`${formId}-corrects`}>
                <input
                  checked={corrects}
                  data-testid="loose-link-corrects"
                  id={`${formId}-corrects`}
                  onChange={(event) => setCorrects(event.target.checked)}
                  type="checkbox"
                />
                <span>
                  {t("field.looseCaptures.correct")}
                  <span className={styles.help}> {t("field.looseCaptures.correctHint")}</span>
                </span>
              </label>
            ) : null}
            <label className={styles.field} htmlFor={`${formId}-reason`}>
              {t("field.looseCaptures.reason")}
              <textarea
                className={styles.textarea}
                data-testid="loose-link-reason"
                id={`${formId}-reason`}
                maxLength={500}
                onChange={(event) => setReason(event.target.value)}
                value={reason}
              />
              <span className={styles.help}>{t("field.looseCaptures.reasonHint")}</span>
            </label>
          </>
        ) : null}

        {/* Step 4 — one button, and what it is about to do in one line. */}
        {step === 3 ? (
          <p className={styles.note} data-testid="loose-link-confirm-line">
            {toParcel && parcel
              ? `${looseLinkKindLabel(t, "PARCEL")} · ${parcel.parcelCode}`
              : `${looseLinkKindLabel(t, "ROAD")} · ${roadLabel}`}
            {" · "}
            {t("field.looseCaptures.reasonGiven", { reason: reason.trim() })}
          </p>
        ) : null}
        {/*
          The review step is where what is about to happen is stated, so the one thing a reader
          might fear about placing an unfinished interview — that it sends it — is denied here,
          beside the button, rather than only in the header above.
         */}
        {step === 3 && !submitted ? (
          <p className={styles.note} data-testid="loose-link-draft-note">
            {t("field.looseCaptures.draftPlaceableNotice")}
          </p>
        ) : null}

        <div className={styles.controls}>
          {step > 0 ? (
            <button
              className={styles.secondary}
              disabled={pending}
              onClick={() => setStep(step - 1)}
              type="button"
            >
              {t("common.back")}
            </button>
          ) : null}
          {step < 3 ? (
            <button
              className={styles.primary}
              data-testid="loose-link-next"
              disabled={!canAdvance || pending}
              onClick={() => setStep(step + 1)}
              type="button"
            >
              {STEPS[step + 1]}
            </button>
          ) : (
            <button
              className={styles.primary}
              data-testid="loose-link-confirm"
              disabled={pending || reason.trim().length < 4}
              onClick={confirm}
              type="button"
            >
              {pending ? t("field.looseCaptures.confirming") : t("field.looseCaptures.confirm")}
            </button>
          )}
        </div>

        {/*
          Undoing a destination, which exists because a folio attached to the wrong road in the
          middle of an assembly has to be detachable. It is offered only while there *is* a live
          destination, and it writes another row: the first decision keeps its author and its
          reason, and the interview reads as awaiting Cartography again.
         */}
        {liveLink ? (
          <div className={styles.withdrawal}>
            {withdrawing ? (
              <>
                <label className={styles.field} htmlFor={`${formId}-withdraw-reason`}>
                  {t("field.looseCaptures.withdrawReason")}
                  <input
                    className={styles.input}
                    data-testid="loose-link-withdraw-reason"
                    id={`${formId}-withdraw-reason`}
                    onChange={(event) => setWithdrawReason(event.target.value)}
                    type="text"
                    value={withdrawReason}
                  />
                </label>
                <p className={styles.note}>{t("field.looseCaptures.withdrawHint")}</p>
                <div className={styles.controls}>
                  <button
                    className={styles.secondary}
                    disabled={pending}
                    onClick={() => setWithdrawing(false)}
                    type="button"
                  >
                    {t("field.looseCaptures.cancel")}
                  </button>
                  <button
                    className={styles.primary}
                    data-testid="loose-link-withdraw-confirm"
                    disabled={pending || withdrawReason.trim().length < 4}
                    onClick={withdraw}
                    type="button"
                  >
                    {pending
                      ? t("field.looseCaptures.withdrawing")
                      : t("field.looseCaptures.withdrawConfirm")}
                  </button>
                </div>
              </>
            ) : (
              <button
                className={styles.secondary}
                data-testid="loose-link-withdraw"
                onClick={() => setWithdrawing(true)}
                type="button"
              >
                {t("field.looseCaptures.withdraw")}
              </button>
            )}
          </div>
        ) : null}

        {message ? <p className={styles.ok}>{message}</p> : null}
        {error ? (
          <p className={styles.error} data-testid="loose-link-error">
            {error}
          </p>
        ) : null}
      </PanelBody>
    </Panel>
  );
}
