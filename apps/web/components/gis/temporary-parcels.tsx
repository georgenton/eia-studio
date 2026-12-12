"use client";

import type { TemporaryParcelSummary } from "@eia/application";
import { TEMPORARY_PARCEL_DECISIONS, type TemporaryParcelDecision } from "@eia/domain";
import { Chip, EmptyState, Panel, PanelBody, PanelHeader } from "@eia/ui";
import { useState, useTransition } from "react";

import { useI18n } from "@/components/i18n/locale-provider";
import { temporaryParcelDecisionLabel, temporaryParcelStateLabel } from "@/lib/labels";
import {
  decideTemporaryParcelAction,
  type TemporaryParcelActionResult,
} from "@/lib/temporary-parcel-actions";

import styles from "./temporary-parcels.module.css";

/**
 * *Predios temporales por revisar* — the parcels the cartography does not have (ADR-051).
 *
 * ## What this screen does not do
 *
 * It does not **create a parcel**. Not with any decision, not even *debe llegar en la próxima
 * entrega*: cartography enters through a delivery with its file, its fingerprint and the person
 * responsible for it (ADR-045), and a parcel minted here would have no geometry, no chainage and no
 * source in the one table whose rows come from a delivered dataset. The screen says so in words,
 * under every form, because somebody will reasonably expect the opposite.
 *
 * It does not **suggest a destination by proximity**. The technician's position is shown as what it
 * is — where the person stood, with the reason there is none when there is none — and the parcels
 * are the project's, in chainage order, with no distance anywhere. A person decides and writes why.
 *
 * It does not show an **answer, a photograph or a respondent**. The queue's read model has nowhere
 * to put one; the count of associated interviews is a count, and opening them is the field inbox,
 * behind its own permission.
 *
 * ## Why a settled placeholder stays on the list
 *
 * Because the decision and its reason are what somebody later needs in order to understand why a
 * folio points where it points. The unsettled ones come first, which is the read model's ordering
 * so the queue and any other reader cannot disagree.
 */
export function TemporaryParcelsSurface({
  temporaryParcels,
  parcels,
  tenant,
  project,
}: {
  temporaryParcels: ReadonlyArray<TemporaryParcelSummary>;
  parcels: ReadonlyArray<{ readonly parcelId: string; readonly parcelCode: string }>;
  tenant: string;
  project: string;
}) {
  const { t, fmt } = useI18n();
  const pending = temporaryParcels.filter(
    (parcel) => parcel.state === "PENDING_CARTOGRAPHY",
  ).length;

  return (
    <div className={styles.surface}>
      <Panel>
        <PanelHeader
          badge={
            temporaryParcels.length === 0 ? undefined : (
              <Chip tone={pending === 0 ? "ok" : "warn"}>
                {pending === 0
                  ? t("field.temporaryParcels.allSettled")
                  : t("field.temporaryParcels.pendingCount", { count: fmt.count(pending) })}
              </Chip>
            )
          }
          label={t("field.temporaryParcels.title")}
          note={t("field.temporaryParcels.lead")}
        />
        <PanelBody>
          {temporaryParcels.length === 0 ? (
            <EmptyState
              description={t("field.temporaryParcels.noneNote")}
              title={t("field.temporaryParcels.none")}
            />
          ) : (
            temporaryParcels.map((parcel) => (
              <TemporaryParcelCard
                key={parcel.temporaryParcelId}
                parcels={parcels}
                project={project}
                temporaryParcel={parcel}
                tenant={tenant}
              />
            ))
          )}
        </PanelBody>
      </Panel>
      <p className={styles.note}>{t("field.temporaryParcels.noParcelCreatedNotice")}</p>
    </div>
  );
}

function TemporaryParcelCard({
  temporaryParcel,
  parcels,
  tenant,
  project,
}: {
  temporaryParcel: TemporaryParcelSummary;
  parcels: ReadonlyArray<{ readonly parcelId: string; readonly parcelCode: string }>;
  tenant: string;
  project: string;
}) {
  const { t, fmt } = useI18n();
  const [decision, setDecision] = useState<TemporaryParcelDecision>("AWAITS_NEW_CARTOGRAPHY");
  const [parcelId, setParcelId] = useState<string>("");
  const [justification, setJustification] = useState("");
  const [message, setMessage] = useState<TemporaryParcelActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const settled = temporaryParcel.state !== "PENDING_CARTOGRAPHY";

  return (
    <div className={styles.card} data-testid="temporary-parcel-card">
      <div className={styles.head}>
        <div>
          <span className={styles.folio}>{temporaryParcel.folio}</span>
          <p className={styles.note}>{t("field.temporaryParcels.folioNote")}</p>
        </div>
        <Chip tone={settled ? "neutral" : "warn"}>
          {temporaryParcelStateLabel(t, temporaryParcel.state)}
        </Chip>
      </div>

      <ul className={styles.facts}>
        <li>
          <span className={styles.factLabel}>{t("field.temporaryParcels.declaredBy")}</span>
          {temporaryParcel.declaredByName ?? t("field.temporaryParcels.unknownPerson")}
        </li>
        <li>
          <span className={styles.factLabel}>{t("field.temporaryParcels.receivedOn")}</span>
          {fmt.dateTime(new Date(temporaryParcel.createdAt))}
        </li>
        {temporaryParcel.declaredOn === null ? null : (
          <li>
            <span className={styles.factLabel}>{t("field.temporaryParcels.declaredOn")}</span>
            {temporaryParcel.declaredOn}
          </li>
        )}
        {temporaryParcel.placeReference === null ? null : (
          <li>
            <span className={styles.factLabel}>{t("field.temporaryParcels.place")}</span>
            {temporaryParcel.placeReference}
          </li>
        )}
        {temporaryParcel.communityLabel === null ? null : (
          <li>
            <span className={styles.factLabel}>{t("field.temporaryParcels.community")}</span>
            {temporaryParcel.communityLabel}
          </li>
        )}
        {temporaryParcel.suggestedRoadLabel === null ? null : (
          <li>
            <span className={styles.factLabel}>{t("field.temporaryParcels.suggestedRoad")}</span>
            {temporaryParcel.suggestedRoadLabel}
          </li>
        )}
        {temporaryParcel.neighbourReference === null ? null : (
          <li>
            <span className={styles.factLabel}>
              {t("field.temporaryParcels.neighbourReference")}
            </span>
            {temporaryParcel.neighbourReference}
          </li>
        )}
        <li>
          <span className={styles.factLabel}>{t("field.temporaryParcels.linkedCaptures")}</span>
          {fmt.count(temporaryParcel.looseCaptureCount)}
        </li>
      </ul>

      {temporaryParcel.notes === null ? null : (
        <p className={styles.note}>
          {t("field.temporaryParcels.fieldNote")}: {temporaryParcel.notes}
        </p>
      )}

      <PositionLine temporaryParcel={temporaryParcel} />

      {temporaryParcel.decisions.length === 0 ? (
        <p className={styles.note}>{t("field.temporaryParcels.historyEmpty")}</p>
      ) : (
        <ul className={styles.history}>
          {temporaryParcel.decisions.map((entry) => (
            <li key={entry.decisionId}>
              <strong>{temporaryParcelDecisionLabel(t, entry.decision)}</strong>
              {entry.parcelCode === null ? "" : ` · ${entry.parcelCode}`} ·{" "}
              {t("field.temporaryParcels.decidedBy", {
                name: entry.decidedByName ?? t("field.temporaryParcels.unknownPerson"),
              })}{" "}
              · {fmt.dateTime(new Date(entry.decidedAt))}
              <div className={styles.note}>{entry.justification}</div>
            </li>
          ))}
        </ul>
      )}

      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          startTransition(async () => {
            const result = await decideTemporaryParcelAction({
              tenant,
              project,
              temporaryParcelId: temporaryParcel.temporaryParcelId,
              decision,
              parcelId: parcelId === "" ? null : parcelId,
              justification,
            });
            setMessage(result);
            if (result.ok) setJustification("");
          });
        }}
      >
        <label className={styles.field}>
          {t("field.temporaryParcels.decisionTitle")}
          <select
            data-testid="temporary-parcel-decision"
            onChange={(event) => {
              setDecision(event.target.value as TemporaryParcelDecision);
              setParcelId("");
              setMessage(null);
            }}
            value={decision}
          >
            {TEMPORARY_PARCEL_DECISIONS.map((key) => (
              <option key={key} value={key}>
                {temporaryParcelDecisionLabel(t, key)}
              </option>
            ))}
          </select>
        </label>

        {decision === "MATCHES_EXISTING_PARCEL" ? (
          parcels.length === 0 ? (
            <p className={`${styles.note} ${styles.wide}`}>
              {t("field.temporaryParcels.noParcels")}
            </p>
          ) : (
            <label className={styles.field}>
              {t("field.temporaryParcels.chooseParcel")}
              <select
                data-testid="temporary-parcel-target"
                onChange={(event) => setParcelId(event.target.value)}
                value={parcelId}
              >
                <option value="">—</option>
                {parcels.map((parcel) => (
                  <option key={parcel.parcelId} value={parcel.parcelId}>
                    {parcel.parcelCode}
                  </option>
                ))}
              </select>
            </label>
          )
        ) : null}

        <p className={`${styles.note} ${styles.wide}`}>
          {t(`field.temporaryParcels.decisionHelp.${decision}` as "field.temporaryParcels.lead")}
        </p>

        <label className={`${styles.field} ${styles.wide}`}>
          {t("field.temporaryParcels.justification")}
          <textarea
            data-testid="temporary-parcel-justification"
            onChange={(event) => setJustification(event.target.value)}
            rows={2}
            value={justification}
          />
          <span className={styles.note}>{t("field.temporaryParcels.justificationHint")}</span>
        </label>

        <div className={styles.actions}>
          <button
            data-testid="temporary-parcel-decide"
            disabled={pending || justification.trim().length < 12}
            type="submit"
          >
            {pending ? t("field.temporaryParcels.deciding") : t("field.temporaryParcels.decide")}
          </button>
          {message === null ? null : (
            <span className={`${styles.feedback} ${message.ok ? styles.ok : styles.bad}`}>
              {message.ok ? message.message : message.error}
            </span>
          )}
        </div>
        <p className={`${styles.note} ${styles.wide}`}>
          {t("field.temporaryParcels.decisionNote")}
        </p>
      </form>
    </div>
  );
}

/**
 * Where the technician stood, said as what it is.
 *
 * A placeholder with no position is not an incomplete declaration: a device whose platform refused
 * location, or that had no fix, is the ordinary case in a corridor with no coverage, and the line
 * names which of the two it was rather than printing a dash.
 */
function PositionLine({ temporaryParcel }: { temporaryParcel: TemporaryParcelSummary }) {
  const { t, fmt } = useI18n();
  const outcome = t(
    `field.temporaryParcels.positionOutcome.${temporaryParcel.locationOutcome}` as "field.temporaryParcels.lead",
  );
  return (
    <div>
      <span className={styles.factLabel}>{t("field.temporaryParcels.technicianPosition")}</span>
      <div className={styles.note}>
        {temporaryParcel.location === null
          ? `${t("field.temporaryParcels.noPosition")} · ${outcome}`
          : `${fmt.decimal(temporaryParcel.location.latitude, 5)}, ${fmt.decimal(
              temporaryParcel.location.longitude,
              5,
            )} · ${outcome}${
              temporaryParcel.locationAccuracyM === null
                ? ""
                : ` · ${t("field.temporaryParcels.accuracy", {
                    value: fmt.decimal(temporaryParcel.locationAccuracyM, 1),
                  })}`
            }`}
      </div>
      <p className={styles.note}>{t("field.temporaryParcels.technicianPositionNote")}</p>
    </div>
  );
}
