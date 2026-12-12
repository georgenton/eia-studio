"use client";

import type { CorridorIntakePlan, CorridorStageView } from "@eia/application";
import {
  CORRIDOR_INTAKE_STAGES,
  type BoundaryOverlapReview,
  type CorridorIntakeStage,
} from "@eia/domain";
import { Chip, Panel, PanelBody, PanelHeader } from "@eia/ui";
import { useState, useTransition } from "react";

import { useI18n } from "@/components/i18n/locale-provider";
import {
  applyCorridorDeliveryAction,
  previewCorridorDeliveryAction,
  type GisIntakeActionResult,
} from "@/lib/gis-intake-actions";
import { corridorIntakeStageLabel, deliveryConditionLabel } from "@/lib/labels";

import styles from "./corridor-intake.module.css";

/**
 * *Carga de cartografía* — the staged delivery, on screen (ADR-045).
 *
 * ## What this screen says that no screen said before
 *
 * Which **stage** the project is at. A project with an active axis and no polygons used to render
 * *este proyecto aún no tiene geometría*, which was false: it had a corridor the field team could
 * already work from. Here it reads *predios pendientes de carga*, and the axis is shown with the
 * end the product will call `0+000`, so a cartographer can recognise it before any abscissa exists.
 *
 * ## Why the form is hidden from some readers and that is not the control
 *
 * The form is rendered only when `view.canImport`, which is `geometry.import`. Hiding it is
 * presentation: both server actions call the use-case, and the use-case checks the capability and
 * the permission again. A COORDINATOR holds `parcels.write` and **not** `geometry.import`, so they
 * read this page and are refused the import whichever way they reach it.
 *
 * ## The file never leaves the request it was read in
 *
 * The GeoJSON is parsed in the browser and sent as part of the action's payload, which is bounded:
 * a delivery over `MAX_LAYER_BYTES` is refused here with the operator tool named, rather than
 * failing somewhere inside the framework's body limit.
 */

/** Comfortably under the server action body limit, so the refusal is ours and says what to do. */
const MAX_LAYER_BYTES = 900_000;

type Condition = "PRELIMINARY_DRAFT" | "FINAL";

export function CorridorIntake({
  view,
  tenant,
  project,
}: {
  view: CorridorStageView;
  tenant: string;
  project: string;
}) {
  const { t } = useI18n();
  return (
    <div className={styles.surface}>
      <p className={styles.lead}>{t("gis.intake.lead")}</p>
      <StatePanel view={view} />
      <HistoryPanel view={view} />
      {view.canImport ? (
        <DeliveryForm project={project} tenant={tenant} view={view} />
      ) : (
        <Panel>
          <PanelHeader label={t("gis.intake.formTitle")} />
          <PanelBody>
            <p className={styles.note}>{t("gis.intake.importDenied")}</p>
          </PanelBody>
        </Panel>
      )}
    </div>
  );
}

/**
 * Which delivered parcels claim the same ground, on screen (ADR-045 §6).
 *
 * The same component over the plan's review — *what this delivery would bring in* — and over the
 * stage's — *what is on the map now*. It names the pairs and their areas, counts the ones that are
 * one boundary drawn twice, and says in words that nothing was repaired and that a definitive
 * affectation should wait. It does **not** say which of the two parcels is right, because geometry
 * cannot answer that and the person who surveyed it can.
 */
function BoundaryReviewBlock({ review }: { review: BoundaryOverlapReview }) {
  const { t, fmt } = useI18n();
  if (review.pendingReview.length === 0) {
    return <p className={styles.note}>{t("gis.intake.boundaryReviewNone")}</p>;
  }
  return (
    <>
      <h3 className={styles.stateTitle}>{t("gis.intake.boundaryReview")}</h3>
      <p className={styles.note}>{t("gis.intake.boundaryReviewBody")}</p>
      <ul className={styles.facts}>
        <li>
          <span className={styles.factLabel}>{t("gis.intake.boundaryReviewPairs")}</span>
          {fmt.count(review.pendingReview.length)}
        </li>
        <li>
          <span className={styles.factLabel}>{t("gis.intake.boundaryReviewMeasured")}</span>
          {fmt.count(review.pairsMeasured)}
        </li>
        <li>
          <span className={styles.factLabel}>{t("gis.intake.boundaryReviewLargest")}</span>
          {review.largestAreaM2 === null
            ? t("common.missing")
            : `${fmt.decimal(review.largestAreaM2, 2)} m²`}
        </li>
        <li>
          <span className={styles.factLabel}>{t("gis.intake.boundaryReviewParcels")}</span>
          {review.codesPendingReview.join(" · ")}
        </li>
      </ul>
      <ul className={styles.problems}>
        {review.pendingReview.map((pair) => (
          <li key={`${pair.a}-${pair.b}`}>
            {pair.a} · {pair.b} — {fmt.decimal(pair.areaM2, 2)} m²
          </li>
        ))}
      </ul>
      {review.withinDigitisingTolerance > 0 ? (
        <p className={styles.note}>
          {t("gis.intake.boundaryReviewTolerance", {
            pairs: fmt.count(review.withinDigitisingTolerance),
            threshold: fmt.decimal(review.thresholdM2, 2),
          })}
        </p>
      ) : null}
    </>
  );
}

function StatePanel({ view }: { view: CorridorStageView }) {
  const { t, fmt } = useI18n();
  const axis = view.activeAlignment;
  const title =
    view.state === "NO_CARTOGRAPHY"
      ? t("gis.intake.stateNone")
      : view.state === "PARCELS_PENDING"
        ? t("gis.intake.statePending")
        : t("gis.intake.stateComplete");
  const body =
    view.state === "NO_CARTOGRAPHY"
      ? t("gis.intake.stateNoneBody")
      : view.state === "PARCELS_PENDING"
        ? t("gis.intake.statePendingBody")
        : null;
  return (
    <Panel>
      <PanelHeader label={t("gis.intake.title")} />
      <PanelBody>
        <h2 className={styles.stateTitle}>{title}</h2>
        {body ? <p className={styles.note}>{body}</p> : null}
        {axis ? (
          <ul className={styles.facts}>
            <li>
              <span className={styles.factLabel}>{t("gis.intake.axis")}</span>
              {axis.label}
            </li>
            <li>
              <span className={styles.factLabel}>{t("gis.intake.axisLength")}</span>
              {fmt.decimal(axis.lengthM, 2)} m
            </li>
            <li>
              <span className={styles.factLabel}>{t("gis.intake.condition")}</span>
              {axis.version.deliveryCondition === null
                ? t("common.missing")
                : deliveryConditionLabel(t, axis.version.deliveryCondition)}
            </li>
            <li>
              <span className={styles.factLabel}>{t("gis.intake.stage")}</span>
              {axis.version.intakeStage === null
                ? t("common.missing")
                : corridorIntakeStageLabel(t, axis.version.intakeStage)}
            </li>
            <li>
              <span className={styles.factLabel}>{t("gis.intake.parcelsLoaded")}</span>
              {fmt.count(view.parcelsWithActiveGeometry)}
            </li>
          </ul>
        ) : null}
        {/*
         * An abscissa derived from the first vertex of a delivered line reads `2+840` exactly like
         * a surveyed station does. The screen says which it is, every time there is an axis to
         * measure along, rather than only when somebody thinks to ask.
         */}
        {axis ? <p className={styles.note}>{t("gis.intake.chainageCalculated")}</p> : null}
        {view.boundaryReview === null ? null : <BoundaryReviewBlock review={view.boundaryReview} />}
      </PanelBody>
    </Panel>
  );
}

function HistoryPanel({ view }: { view: CorridorStageView }) {
  const { t, fmt } = useI18n();
  return (
    <Panel>
      <PanelHeader label={t("gis.intake.history")} />
      <PanelBody>
        <p className={styles.note}>{t("gis.intake.historyNote")}</p>
        {view.history.length === 0 ? (
          <p className={styles.note}>{t("gis.intake.historyEmpty")}</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("gis.intake.versionLabel")}</th>
                <th scope="col">{t("gis.intake.stage")}</th>
                <th scope="col">{t("gis.intake.condition")}</th>
                <th scope="col">{t("gis.intake.features")}</th>
                <th scope="col">{t("gis.intake.measuredAgainst")}</th>
                <th scope="col">{t("gis.intake.producedAt")}</th>
                <th scope="col">{t("common.status")}</th>
              </tr>
            </thead>
            <tbody>
              {view.history.map((version) => (
                <tr key={version.versionId}>
                  <td className={styles.mono}>{version.versionLabel}</td>
                  <td>
                    {version.intakeStage === null
                      ? t("common.missing")
                      : corridorIntakeStageLabel(t, version.intakeStage)}
                  </td>
                  <td>
                    {version.deliveryCondition === null
                      ? t("common.missing")
                      : deliveryConditionLabel(t, version.deliveryCondition)}
                  </td>
                  <td>{fmt.count(version.featureCount)}</td>
                  <td className={styles.mono}>
                    {version.measuredAgainstVersionLabel ?? t("common.missing")}
                  </td>
                  <td>{fmt.isoDateShort(version.producedAt)}</td>
                  <td>
                    <Chip tone={version.isActive ? "ok" : "neutral"}>
                      {version.isActive ? t("gis.intake.active") : t("gis.intake.superseded")}
                    </Chip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </PanelBody>
    </Panel>
  );
}

interface LayerFile {
  readonly geojson: unknown;
  readonly bytes: number;
}

function DeliveryForm({
  view,
  tenant,
  project,
}: {
  view: CorridorStageView;
  tenant: string;
  project: string;
}) {
  const { t } = useI18n();
  const [pending, startTransition] = useTransition();
  const [stage, setStage] = useState<CorridorIntakeStage>(
    view.state === "NO_CARTOGRAPHY" ? "AXIS_ONLY" : "PARCELS_INCORPORATION",
  );
  const [sourceLabel, setSourceLabel] = useState("");
  const [sourceSha256, setSourceSha256] = useState("");
  const [receivedAt, setReceivedAt] = useState("");
  const [sourceSrid, setSourceSrid] = useState("4326");
  const [analysisSrid, setAnalysisSrid] = useState("32717");
  const [parcelCodeField, setParcelCodeField] = useState("codigo_predio");
  const [condition, setCondition] = useState<Condition>("PRELIMINARY_DRAFT");
  const [alignmentLabel, setAlignmentLabel] = useState("");
  const [incorporateInto, setIncorporateInto] = useState(
    view.activeAlignment?.version.versionLabel ?? "",
  );
  const [declaredOrigin, setDeclaredOrigin] = useState("");
  const [activate, setActivate] = useState(true);
  const [identityConfirmed, setIdentityConfirmed] = useState(false);
  const [alignment, setAlignment] = useState<LayerFile | null>(null);
  const [parcels, setParcels] = useState<LayerFile | null>(null);
  const [plan, setPlan] = useState<CorridorIntakePlan | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const needsAxis = stage !== "PARCELS_INCORPORATION";
  const needsParcels = stage !== "AXIS_ONLY";

  async function readLayer(
    file: File | undefined,
    set: (value: LayerFile | null) => void,
  ): Promise<void> {
    setPlan(null);
    if (file === undefined) {
      set(null);
      return;
    }
    if (file.size > MAX_LAYER_BYTES) {
      set(null);
      setMessage({ ok: false, text: t("gis.intake.fileTooLarge") });
      return;
    }
    try {
      const text = await file.text();
      set({ geojson: JSON.parse(text), bytes: file.size });
      setMessage(null);
    } catch {
      set(null);
      setMessage({ ok: false, text: t("gis.intake.fileUnreadable") });
    }
  }

  /** Exactly what both actions receive, so *preview* and *import* describe the same delivery. */
  function payload(): Record<string, unknown> {
    const origin = declaredOrigin
      .split(",")
      .map((part) => Number(part.trim()))
      .filter((value) => Number.isFinite(value));
    return {
      tenant,
      project,
      stage,
      sourceLabel,
      sourceSha256,
      receivedAt,
      sourceSrid: Number(sourceSrid),
      analysisSrid: Number(analysisSrid),
      parcelCodeField,
      condition,
      ...(needsAxis ? { alignmentLabel, alignment: alignment?.geojson } : {}),
      ...(needsParcels ? { parcels: parcels?.geojson } : {}),
      ...(stage === "PARCELS_INCORPORATION"
        ? { incorporateIntoAlignmentVersionLabel: incorporateInto }
        : {}),
      ...(origin.length === 2 ? { declaredChainageOrigin: [origin[0], origin[1]] } : {}),
      identityConfirmedForNewPackage: identityConfirmed,
      activate,
    };
  }

  function handle(result: GisIntakeActionResult, successText: string): void {
    if (!result.ok) {
      setPlan(null);
      setMessage({ ok: false, text: result.error });
      return;
    }
    setPlan(result.plan);
    setMessage({ ok: true, text: successText });
  }

  return (
    <Panel>
      <PanelHeader label={t("gis.intake.formTitle")} />
      <PanelBody>
        <p className={styles.note}>{t("gis.intake.crsNote")}</p>
        <p className={styles.note}>{t("gis.intake.operatorScript")}</p>
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              handle(
                await previewCorridorDeliveryAction(payload()),
                t("gis.intake.planNothingWritten"),
              );
            });
          }}
        >
          <label className={styles.field}>
            {t("gis.intake.stageField")}
            <select
              onChange={(event) => {
                setStage(event.target.value as CorridorIntakeStage);
                setPlan(null);
              }}
              value={stage}
            >
              {CORRIDOR_INTAKE_STAGES.map((key) => (
                <option key={key} value={key}>
                  {corridorIntakeStageLabel(t, key)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            {t("gis.intake.sourceLabel")}
            <input onChange={(e) => setSourceLabel(e.target.value)} value={sourceLabel} />
          </label>
          <label className={styles.field}>
            {t("gis.intake.sourceSha256")}
            <input onChange={(e) => setSourceSha256(e.target.value.trim())} value={sourceSha256} />
          </label>
          <label className={styles.field}>
            {t("gis.intake.receivedAt")}
            <input
              onChange={(e) => setReceivedAt(e.target.value)}
              placeholder="2026-12-11T00:00:00Z"
              value={receivedAt}
            />
          </label>
          <label className={styles.field}>
            {t("gis.intake.sourceSrid")}
            <input onChange={(e) => setSourceSrid(e.target.value)} value={sourceSrid} />
          </label>
          <label className={styles.field}>
            {t("gis.intake.analysisSrid")}
            <input onChange={(e) => setAnalysisSrid(e.target.value)} value={analysisSrid} />
          </label>
          <label className={styles.field}>
            {t("gis.intake.conditionField")}
            <select onChange={(e) => setCondition(e.target.value as Condition)} value={condition}>
              {(["PRELIMINARY_DRAFT", "FINAL"] as const).map((key) => (
                <option key={key} value={key}>
                  {deliveryConditionLabel(t, key)}
                </option>
              ))}
            </select>
          </label>
          {needsAxis ? (
            <>
              <label className={styles.field}>
                {t("gis.intake.alignmentLabel")}
                <input onChange={(e) => setAlignmentLabel(e.target.value)} value={alignmentLabel} />
              </label>
              <label className={styles.field}>
                {t("gis.intake.alignmentFile")}
                <input
                  accept=".geojson,.json,application/geo+json,application/json"
                  onChange={(e) => void readLayer(e.target.files?.[0], setAlignment)}
                  type="file"
                />
              </label>
              <label className={styles.field}>
                {t("gis.intake.declaredOrigin")}
                <input
                  onChange={(e) => setDeclaredOrigin(e.target.value)}
                  placeholder="-78,9123 · -3,8041"
                  value={declaredOrigin}
                />
              </label>
            </>
          ) : null}
          {needsParcels ? (
            <>
              <label className={styles.field}>
                {t("gis.intake.parcelsFile")}
                <input
                  accept=".geojson,.json,application/geo+json,application/json"
                  onChange={(e) => void readLayer(e.target.files?.[0], setParcels)}
                  type="file"
                />
              </label>
              <label className={styles.field}>
                {t("gis.intake.parcelCodeField")}
                <input
                  onChange={(e) => setParcelCodeField(e.target.value)}
                  value={parcelCodeField}
                />
              </label>
            </>
          ) : null}
          {stage === "PARCELS_INCORPORATION" ? (
            <label className={styles.field}>
              {t("gis.intake.incorporateInto")}
              <input
                onChange={(e) => setIncorporateInto(e.target.value.trim())}
                value={incorporateInto}
              />
            </label>
          ) : null}
          <label className={styles.checkbox}>
            <input
              checked={activate}
              onChange={(e) => setActivate(e.target.checked)}
              type="checkbox"
            />
            {t("gis.intake.activate")}
          </label>
          <label className={styles.checkbox}>
            <input
              checked={identityConfirmed}
              onChange={(e) => setIdentityConfirmed(e.target.checked)}
              type="checkbox"
            />
            {t("gis.intake.identityConfirmed")}
          </label>
          <div className={styles.actions}>
            <button className={styles.secondary} disabled={pending} type="submit">
              {pending ? t("gis.intake.previewing") : t("gis.intake.preview")}
            </button>
            <button
              className={styles.primary}
              disabled={
                pending || plan === null || !(plan.applicable || plan.reusesExistingVersions)
              }
              onClick={() => {
                if (plan === null) return;
                startTransition(async () => {
                  const result = await applyCorridorDeliveryAction({
                    ...payload(),
                    approvedPlanFingerprint: plan.fingerprint,
                  });
                  handle(
                    result,
                    "result" in result && result.result.noop
                      ? t("gis.intake.noopMessage")
                      : t("gis.intake.appliedMessage"),
                  );
                });
              }}
              type="button"
            >
              {pending ? t("gis.intake.applying") : t("gis.intake.apply")}
            </button>
            {message ? (
              <span
                aria-live="polite"
                className={`${styles.feedback} ${message.ok ? styles.ok : styles.bad}`}
                role="status"
              >
                {message.text}
              </span>
            ) : null}
          </div>
        </form>
        <p className={styles.note}>{t("gis.intake.identityConfirmedNote")}</p>
        {plan ? <PlanReport plan={plan} /> : null}
      </PanelBody>
    </Panel>
  );
}

/**
 * The plan, reported as the four separate answers it is.
 *
 * `problems: []` does not mean a map was imported, and it does not even mean the delivery is
 * applicable: a refusal is its own field. So the reader sees the problems, the refusal, whether it
 * is applicable and what it would write — never one green tick standing for all four.
 */
function PlanReport({ plan }: { plan: CorridorIntakePlan }) {
  const { t, fmt } = useI18n();
  return (
    <div style={{ marginTop: 16 }}>
      <h3 className={styles.stateTitle}>{t("gis.intake.planTitle")}</h3>
      <ul className={styles.facts}>
        <li>
          <span className={styles.factLabel}>{t("gis.intake.stage")}</span>
          {corridorIntakeStageLabel(t, plan.stage)}
        </li>
        <li>
          <span className={styles.factLabel}>{t("common.status")}</span>
          <Chip tone={plan.applicable ? "ok" : "crit"}>
            {plan.applicable ? t("gis.intake.planApplicable") : t("gis.intake.planNotApplicable")}
          </Chip>
        </li>
        <li>
          <span className={styles.factLabel}>{t("gis.intake.refusal")}</span>
          {plan.refusal ?? t("gis.intake.noRefusal")}
        </li>
        <li>
          <span className={styles.factLabel}>{t("gis.intake.problems")}</span>
          {plan.problems.length === 0
            ? t("gis.intake.noProblems")
            : fmt.count(plan.problems.length)}
        </li>
        <li>
          {t("gis.intake.readCounts", {
            alignments: fmt.count(plan.alignmentsRead),
            parcels: fmt.count(plan.parcelsRead),
          })}
        </li>
        <li>
          <span className={styles.factLabel}>{t("gis.intake.toCreate")}</span>
          {fmt.count(plan.parcelsToCreate)}
        </li>
        <li>
          <span className={styles.factLabel}>{t("gis.intake.toMatch")}</span>
          {fmt.count(plan.parcelsToMatch)}
        </li>
        <li>
          <span className={styles.factLabel}>{t("gis.intake.layersAbsent")}</span>
          {plan.layersAbsent.join(" · ")}
        </li>
        {plan.alignmentFacts ? (
          <>
            <li>
              <span className={styles.factLabel}>{t("gis.intake.axisLength")}</span>
              {fmt.decimal(plan.alignmentFacts.lengthM, 2)} m
            </li>
            <li>
              <span className={styles.factLabel}>{t("gis.intake.axisPieces")}</span>
              {fmt.count(plan.alignmentFacts.routeParts)}
            </li>
            <li>
              <span className={styles.factLabel}>{t("gis.intake.axisOrigin")}</span>
              {plan.alignmentFacts.origin === null
                ? t("common.missing")
                : `${fmt.decimal(plan.alignmentFacts.origin[1], 5)}, ${fmt.decimal(plan.alignmentFacts.origin[0], 5)}`}
            </li>
            <li>
              <span className={styles.factLabel}>{t("gis.intake.axisTerminus")}</span>
              {plan.alignmentFacts.terminus === null
                ? t("common.missing")
                : `${fmt.decimal(plan.alignmentFacts.terminus[1], 5)}, ${fmt.decimal(plan.alignmentFacts.terminus[0], 5)}`}
            </li>
            <li>
              <span className={styles.factLabel}>{t("gis.intake.axisBearing")}</span>
              {plan.alignmentFacts.bearingDegrees === null
                ? t("common.missing")
                : `${fmt.decimal(plan.alignmentFacts.bearingDegrees, 1)}°`}
            </li>
          </>
        ) : null}
        {plan.measuredAgainstVersionLabel ? (
          <li>
            <span className={styles.factLabel}>{t("gis.intake.measuredAgainst")}</span>
            <span className={styles.mono}>{plan.measuredAgainstVersionLabel}</span>
          </li>
        ) : null}
        <li>
          <span className={styles.factLabel}>{t("gis.intake.fingerprint")}</span>
          <span className={styles.mono}>{plan.fingerprint}</span>
        </li>
      </ul>
      {plan.extent.locationVerifiable ? null : (
        <p className={styles.note}>{t("gis.intake.locationUnverifiable")}</p>
      )}
      {plan.alignmentFacts === null ? null : (
        <p className={styles.note}>
          {plan.alignmentFacts.declaredOriginNearerTo === null
            ? t("gis.intake.chainageCalculated")
            : t("gis.intake.chainageDeclared")}
        </p>
      )}
      {plan.boundaryReview === null ? null : <BoundaryReviewBlock review={plan.boundaryReview} />}
      {plan.reusesExistingVersions ? <p className={styles.note}>{t("gis.intake.reuses")}</p> : null}
      {plan.problems.length > 0 ? (
        <ul className={styles.problems}>
          {plan.problems.map((problem) => (
            <li key={`${problem.code}-${problem.subjects.join(",")}`}>
              {problem.detail}
              {problem.subjects.length > 0 ? ` — ${problem.subjects.join(", ")}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
