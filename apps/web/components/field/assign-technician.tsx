"use client";

import type { EligibleTechnician, ParcelAssignmentPlan } from "@eia/application";
import { CAPTURE_REGIMES, formatChainage, type CaptureRegime } from "@eia/domain";
import { Panel, PanelBody, PanelHeader } from "@eia/ui";
import { useState, useTransition } from "react";

import { useI18n } from "@/components/i18n/locale-provider";
import { assignTechnicianAction, type AssignTechnicianResult } from "@/lib/field-work-actions";

import styles from "./field-work.module.css";

/**
 * *Asignar técnico* — the one act the owner's success measure is written about.
 *
 * «Abro el predio 1, lo asigno una vez a una sola persona, y esa persona encuentra el predio 1 con
 * sus tres encuestas.» So: one person chosen from one list, one button, and before pressing it a
 * line that says in words exactly what pressing it will do — *Predio 1 · Se habilitarán 3 encuestas
 * para la persona seleccionada*. The count comes from the server's plan, not from a constant here:
 * a project that asks four sheets must read four.
 *
 * ## What it refuses to be
 *
 * No three campaign pickers, no three technician pickers, no «asignar todo». The absence of an
 * automatic distribution is the design (see `assignments.ts`): somebody looks at the corridor and
 * decides, and the record says who decided.
 *
 * ## The map
 *
 * A link rather than a second live map. The product already situates a parcel over real ground —
 * basemap, neighbours, road segment — in the Parcel Workspace, and a second MapLibre session
 * inside a panel would be a second implementation of the same picture, one click away from the
 * one that is already right. Opened from the parcel detail that map is on the same screen.
 */
export function AssignTechnicianPanel({
  tenant,
  project,
  plan,
  technicians,
  mapHref,
}: {
  tenant: string;
  project: string;
  plan: ParcelAssignmentPlan;
  technicians: ReadonlyArray<EligibleTechnician>;
  /** Where «Ver el predio en el mapa» goes. Omitted when the map is already on this screen. */
  mapHref?: string;
}) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState("");
  /*
   * What this operation is — asked only when this assignment would open the project's first
   * campaign and nothing in the project declares it (ADR-046). Empty is a real state and is never
   * preselected: a default here would decide, silently, whether a day's field work becomes
   * historical fact or stays a rehearsal, and the regime cannot be relabelled afterwards.
   */
  const [regime, setRegime] = useState<CaptureRegime | "">("");
  const [result, setResult] = useState<AssignTechnicianResult | null>(null);
  const [pending, startTransition] = useTransition();

  const parcelIds = plan.parcels.map((parcel) => parcel.parcelId);
  const single = plan.parcels.length === 1 ? (plan.parcels[0] ?? null) : null;
  const fichaCount = plan.instruments.length;
  const accessCount = fichaCount * plan.parcels.length;

  /*
   * Repartir, y decidir si además se abre el operativo.
   *
   * La activación ocurre en la misma transacción que el reparto, así que una negativa —un
   * cuestionario con preguntas personales y ninguna autorización en vigor— deshace también las
   * asignaciones. Hasta que esto fue una elección, quién pulsaba decidía: un coordinador perdía el
   * reparto y una coordinación de campo y cartografía lo conservaba, porque no tener el permiso era
   * la única manera de no intentarlo.
   */
  const submit = (activateNow: boolean) => {
    setResult(null);
    startTransition(async () => {
      setResult(
        await assignTechnicianAction({
          tenant,
          project,
          parcelIds,
          assigneeMembershipId: chosen,
          declaredRegime: regime === "" ? null : regime,
          activateNow,
        }),
      );
    });
  };
  const blocked =
    pending ||
    chosen === "" ||
    plan.instruments.length === 0 ||
    (plan.regimeDeclarationRequired && regime === "");

  return (
    <Panel>
      <PanelHeader
        label={t("field.assignments.assignTechnician")}
        note={plan.alignmentLabel ?? undefined}
      />
      <PanelBody>
        {/* Where the work is. The road first, because a parcel code means nothing without it. */}
        <dl className={styles.identity}>
          {plan.alignmentLabel !== null ? (
            <>
              <dt>{t("field.assignments.road")}</dt>
              <dd>{plan.alignmentLabel}</dd>
            </>
          ) : null}
          {single !== null ? (
            <>
              <dt>{t("field.assignments.parcel")}</dt>
              <dd className={styles.parcel}>{single.parcelCode}</dd>
              {single.chainageM !== null ? (
                <>
                  <dt>{t("field.assignments.abscissa")}</dt>
                  {/* Surveying notation, identical in both languages (ADR-029). */}
                  <dd className={styles.parcel}>{formatChainage(Number(single.chainageM))}</dd>
                </>
              ) : null}
              {single.sectorLabel !== null ? (
                <>
                  <dt>{t("field.assignments.sector")}</dt>
                  <dd>{single.sectorLabel}</dd>
                </>
              ) : null}
            </>
          ) : null}
          <dt>{t("field.assignments.currentResponsible")}</dt>
          <dd>
            {single?.currentAssigneeName ?? t("field.assignments.noResponsible")}
            {single?.workStarted === true ? (
              <div className={styles.help}>{t("field.assignments.workStartedHelp")}</div>
            ) : null}
          </dd>
        </dl>

        {mapHref !== undefined ? (
          <p>
            <a className={styles.link} href={mapHref}>
              {t("field.assignments.openMap")}
            </a>
          </p>
        ) : null}

        {/* The sheets that will become available, named with the exact version each one is. */}
        <h4 className={styles.subheading}>{t("field.assignments.fichasToEnable")}</h4>
        <ul className={styles.fichaList}>
          {plan.instruments.map((instrument) => (
            <li key={instrument.templateId}>
              {instrument.templateName}{" "}
              <span className={styles.muted}>{instrument.surveyVersionLabel}</span>
            </li>
          ))}
        </ul>
        {plan.blocked.length > 0 ? (
          <p className={styles.error} role="alert">
            {t("field.assignments.notReadyTitle")}
          </p>
        ) : null}

        <div className={styles.form}>
          <label className={styles.field} htmlFor="assign-technician">
            {t("field.assignments.technician")}
            <select
              className={styles.select}
              data-testid="assign-technician"
              disabled={pending}
              id="assign-technician"
              onChange={(event) => setChosen(event.target.value)}
              value={chosen}
            >
              <option value="">{t("field.assignments.choose")}</option>
              {technicians.map((technician) => (
                <option key={technician.membershipId} value={technician.membershipId}>
                  {technician.name ?? technician.email}
                </option>
              ))}
            </select>
          </label>

          {/*
            What this operation is. Drawn only when the server says a campaign has to be opened and
            the project does not already say what it would be; a project whose campaigns already
            carry a regime reads it instead of being asked again.
           */}
          {plan.regimeDeclarationRequired ? (
            <label className={styles.field} htmlFor="assign-regime">
              {t("field.assignments.regimeQuestion")}
              <select
                className={styles.select}
                data-testid="assign-regime"
                disabled={pending}
                id="assign-regime"
                onChange={(event) => setRegime(event.target.value as CaptureRegime | "")}
                value={regime}
              >
                <option value="">{t("field.assignments.regimeChoose")}</option>
                {CAPTURE_REGIMES.map((value) => (
                  <option key={value} value={value}>
                    {t(`vocabulary.regime.${value}` as "vocabulary.regime.DEMO_SIMULATION")}
                  </option>
                ))}
              </select>
              <span className={styles.help}>{t("field.assignments.regimeHelp")}</span>
            </label>
          ) : plan.projectRegime !== null ? (
            <p className={styles.help} data-testid="assign-regime-known">
              {t("field.assignments.regimeOfProject", {
                regime: t(
                  `vocabulary.regime.${plan.projectRegime}` as "vocabulary.regime.DEMO_SIMULATION",
                ),
              })}
            </p>
          ) : null}

          {/* The sentence the owner asked for, in words, before the button. */}
          <p className={styles.lead} data-testid="assign-will-enable">
            {single !== null
              ? t("field.assignments.willEnable", {
                  parcel: single.parcelCode,
                  count: String(fichaCount),
                })
              : t("field.assignments.willEnableMany", {
                  parcels: String(plan.parcels.length),
                  count: String(accessCount),
                })}
          </p>

          <button
            className={styles.primary}
            data-testid="assign-confirm"
            disabled={blocked}
            onClick={() => submit(true)}
            type="button"
          >
            {t("field.assignments.confirmAssignment")}
          </button>

          {/*
           * Sólo para quien puede activar: para los demás no hay dos caminos que elegir, el
           * reparto queda pendiente de activación de todos modos y un segundo botón idéntico
           * sería ruido.
           */}
          {plan.callerMayActivate ? (
            <>
              <button
                className={styles.secondary}
                data-testid="assign-without-activating"
                disabled={blocked}
                onClick={() => submit(false)}
                type="button"
              >
                {t("field.assignments.assignWithoutActivating")}
              </button>
              <p className={styles.help}>{t("field.assignments.assignWithoutActivatingHelp")}</p>
            </>
          ) : null}
        </div>

        {result !== null && result.ok ? (
          <div data-testid="assign-ok" role="status">
            <p className={styles.ok}>{result.message}</p>
            {result.notes.map((note) => (
              <p className={styles.help} key={note}>
                {note}
              </p>
            ))}
          </div>
        ) : null}
        {result !== null && !result.ok ? (
          <div data-testid="assign-error" role="alert">
            <p className={styles.error}>{result.title}</p>
            {result.reasons.map((reason) => (
              <p className={styles.help} key={reason}>
                {reason}
              </p>
            ))}
          </div>
        ) : null}
      </PanelBody>
    </Panel>
  );
}
