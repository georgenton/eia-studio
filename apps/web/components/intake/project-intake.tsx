"use client";

import type {
  PersonalCaptureAuthorizationRow,
  ProjectIntakeView,
  SurveyAuthoringView,
} from "@eia/application";
import {
  FIELD_OFFLINE_MODES,
  PROJECT_ROLES,
  type ReadinessCheck,
  type ReadinessRuleKey,
} from "@eia/domain";
import type { MessageKey } from "@eia/i18n";
import { Chip, Panel, PanelBody, PanelHeader, StatusChip } from "@eia/ui";
import { useState, useTransition } from "react";

import { useI18n } from "@/components/i18n/locale-provider";
import {
  activateProjectAction,
  assignProjectMemberAction,
  changeProjectMemberRoleAction,
  saveProjectIntakeAction,
} from "@/lib/intake-actions";
import {
  captureChannelLabel,
  documentKindLabel,
  documentPrivacyLabel,
  documentProcessingLabel,
  offlineModeLabel,
  projectRoleLabel,
} from "@/lib/labels";

import {
  recordPersonalCaptureAuthorizationAction,
  revokePersonalCaptureAuthorizationAction,
} from "@/lib/personal-capture-authorization-actions";

import { INTAKE_STAGES, type IntakeStage } from "./stages";
import { SurveyAuthoring } from "./survey-authoring";

import styles from "./intake.module.css";

/**
 * *Preparar proyecto* — eight stages of one page (ADR-030).
 *
 * ## Why it is not a wizard with a saved position
 *
 * A wizard remembers where somebody got to; that is a second story about the project, and it is
 * the one that goes stale. These stages are **sections of the project as it is**: the reader moves
 * between them freely, every one shows what is there now, and *Preparación* is the single place
 * that says what is still missing. There is nothing to resume, because nothing was left half-done
 * anywhere but in the project itself.
 *
 * ## What it refuses to say
 *
 * Readiness means **EIA Studio can operate this project** and nothing more. Not that the study is
 * finished, not that its documents agree, and certainly not that anything complies — those are a
 * specialist's conclusions and a Quality Gate's findings (invariant 11). The copy says so at the
 * top of the stage and again beside the verdict, because a green tick is exactly the artefact
 * somebody would otherwise quote.
 */

export function ProjectIntake({
  view,
  authoring,
  captureAuthorizations,
  captureInForceId,
  canAuthorizeCapture,
  stage,
  basePath,
  tenant,
  project,
}: {
  view: ProjectIntakeView;
  /** The questionnaires stage's own read model; null when the caller may not read it. */
  authoring: SurveyAuthoringView | null;
  /** The capture authorizations (ADR-057); null when the caller may not read them. */
  captureAuthorizations: readonly PersonalCaptureAuthorizationRow[] | null;
  /** Which of them is in force, decided on the server with the domain predicate. */
  captureInForceId: string | null;
  /** `security.manage`, for rendering only — the server action checks it again. */
  canAuthorizeCapture: boolean;
  stage: IntakeStage;
  basePath: string;
  tenant: string;
  project: string;
}) {
  const { t } = useI18n();
  return (
    <div className={styles.surface}>
      <p className={styles.lead}>{t("intake.lead")}</p>
      <nav aria-label={t("intake.title")}>
        <ul className={styles.stages}>
          {INTAKE_STAGES.map((entry, index) => (
            <li key={entry.key}>
              <a
                aria-current={entry.key === stage ? "page" : undefined}
                className={`${styles.stage} ${entry.key === stage ? styles.stageCurrent : ""}`}
                href={`${basePath}?stage=${entry.key}`}
              >
                <span className={styles.stageIndex}>{index + 1}</span>
                {t(entry.label)}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {stage === "project" ? <ProjectStage project={project} tenant={tenant} view={view} /> : null}
      {stage === "team" ? (
        <TeamStage basePath={basePath} project={project} tenant={tenant} view={view} />
      ) : null}
      {stage === "gis" ? <GisStage view={view} /> : null}
      {stage === "documents" ? <DocumentsStage view={view} /> : null}
      {stage === "surveys" ? (
        authoring ? (
          <SurveyAuthoring basePath={basePath} project={project} tenant={tenant} view={authoring} />
        ) : (
          <SurveysStage view={view} />
        )
      ) : null}
      {stage === "templates" ? <TemplatesStage view={view} /> : null}
      {stage === "readiness" ? <ReadinessStage view={view} /> : null}
      {stage === "activation" ? (
        <>
          <ActivationStage project={project} tenant={tenant} view={view} />
          {captureAuthorizations ? (
            <CaptureAuthorizationStage
              authorizations={captureAuthorizations}
              inForceId={captureInForceId}
              manageable={canAuthorizeCapture}
              project={project}
              tenant={tenant}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function ProjectStage({
  view,
  tenant,
  project,
}: {
  view: ProjectIntakeView;
  tenant: string;
  project: string;
}) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    name: view.project.name,
    officialTitle: view.project.officialTitle ?? "",
    programmeReference: view.project.programmeReference ?? "",
    locationLabel: view.project.locationLabel ?? "",
    offlineMode: view.offlineMode as string,
  });
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();

  const save = () => {
    setMessage(null);
    startTransition(async () => {
      const result = await saveProjectIntakeAction({
        tenant,
        project,
        name: form.name,
        officialTitle: form.officialTitle,
        programmeReference: form.programmeReference,
        locationLabel: form.locationLabel,
        offlineMode: form.offlineMode,
      });
      setFailed(!result.ok);
      setMessage(result.ok ? result.message : result.error);
    });
  };

  return (
    <Panel>
      <PanelHeader label={t("intake.stageProject")} />
      <PanelBody>
        {view.editable ? null : <p className={styles.note}>{t("intake.readOnly")}</p>}
        <div className={styles.fields}>
          <Field
            disabled={!view.editable}
            label={t("intake.projectName")}
            onChange={(value) => setForm((f) => ({ ...f, name: value }))}
            value={form.name}
          />
          <Field
            disabled={!view.editable}
            label={t("intake.officialTitle")}
            onChange={(value) => setForm((f) => ({ ...f, officialTitle: value }))}
            value={form.officialTitle}
          />
          <Field
            disabled={!view.editable}
            label={t("intake.programmeReference")}
            onChange={(value) => setForm((f) => ({ ...f, programmeReference: value }))}
            value={form.programmeReference}
          />
          <Field
            disabled={!view.editable}
            label={t("intake.locationLabel")}
            onChange={(value) => setForm((f) => ({ ...f, locationLabel: value }))}
            value={form.locationLabel}
          />
          <div className={styles.field}>
            <label className={styles.label} htmlFor="offline-mode">
              {t("intake.offlineMode")}
            </label>
            <select
              className={styles.select}
              disabled={!view.editable}
              id="offline-mode"
              onChange={(event) => setForm((f) => ({ ...f, offlineMode: event.target.value }))}
              value={form.offlineMode}
            >
              {FIELD_OFFLINE_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {offlineModeLabel(t, mode)}
                </option>
              ))}
            </select>
          </div>
          {/* The profile and the lifecycle are read here and changed elsewhere: a profile is a
              snapshot taken at creation (ADR-003), and the lifecycle moves at Activación. */}
          <div className={styles.field}>
            <span className={styles.label}>{t("field.captureChannel")}</span>
            <span className={styles.readonlyValue}>
              {view.campaign.captureChannel === null
                ? t("common.missing")
                : captureChannelLabel(t, view.campaign.captureChannel)}
            </span>
          </div>
          <div className={styles.field}>
            <span className={styles.label}>{t("intake.profile")}</span>
            <span className={styles.readonlyValue}>
              {t(`vocabulary.profile.${view.project.profileKey}` as MessageKey)}
            </span>
          </div>
          <div className={styles.field}>
            <span className={styles.label}>{t("intake.lifecycle")}</span>
            <span className={styles.readonlyValue}>
              {t(`vocabulary.lifecycle.${view.project.lifecycle}` as MessageKey)}
            </span>
          </div>
        </div>
        {view.editable ? (
          <div className={styles.actions}>
            <button className={styles.primary} disabled={pending} onClick={save} type="button">
              {pending ? t("intake.saving") : t("intake.save")}
            </button>
            {message ? (
              <span
                aria-live="polite"
                className={`${styles.feedback} ${failed ? styles.bad : styles.ok}`}
                role="status"
              >
                {message}
              </span>
            ) : null}
          </div>
        ) : null}
      </PanelBody>
    </Panel>
  );
}

function TeamStage({
  view,
  basePath,
  tenant,
  project,
}: {
  view: ProjectIntakeView;
  basePath: string;
  tenant: string;
  project: string;
}) {
  const { t } = useI18n();
  return (
    <Panel>
      <PanelHeader label={t("intake.stageTeam")} />
      <PanelBody>
        <p className={styles.note}>{t("intake.teamNote")}</p>
        {view.team.length === 0 ? (
          <p className={styles.empty}>{t("intake.teamEmpty")}</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("intake.teamMember")}</th>
                <th scope="col">{t("intake.teamRole")}</th>
                <th scope="col">{t("common.status")}</th>
                {view.teamCandidates === null ? null : (
                  <th scope="col">{t("intake.teamChangeRole")}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {view.team.map((member) => (
                <tr key={member.membershipId}>
                  <td>{member.displayName ?? t("common.missing")}</td>
                  <td>{projectRoleLabel(t, member.role)}</td>
                  <td>{member.status}</td>
                  {view.teamCandidates === null ? null : (
                    <td>
                      {member.isSelf ? (
                        <span className={styles.note}>{t("intake.teamSelf")}</span>
                      ) : (
                        <ChangeMemberRoleForm
                          basePath={basePath}
                          member={member}
                          project={project}
                          tenant={tenant}
                        />
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {/*
          Adding somebody is a **coordination** act, so the form appears only for a reader who
          holds `project.members.manage` — `teamCandidates` is null for everyone else, which is a
          different thing from nobody being left to add, and the copy says which.

          It exists because without it a project created in this product could not be staffed in
          this product at all: the use-case was written and tested and had no caller (TD-111).
        */}
        {view.teamCandidates === null ? null : view.teamCandidates.length === 0 ? (
          <p className={styles.note}>{t("intake.teamAllAssigned")}</p>
        ) : (
          <AssignMemberForm
            basePath={basePath}
            candidates={view.teamCandidates}
            project={project}
            tenant={tenant}
          />
        )}
      </PanelBody>
    </Panel>
  );
}

/**
 * Corregir el papel de quien ya está en el proyecto.
 *
 * Una persona tiene **un** papel en un proyecto —lo garantiza el índice único— así que corregirlo
 * es actualizar la fila, no añadir otra. Hasta que esto existió no había forma de hacerlo en el
 * producto: un papel tecleado una vez se quedaba, y alguien que reúne más de un oficio (ADR-053)
 * no se podía recolocar sin tocar la base a mano.
 *
 * La fila del propio lector no lleva este control, y la tabla dice por qué en vez de dejar un
 * hueco: nadie se cambia a sí mismo.
 */
function ChangeMemberRoleForm({
  basePath,
  member,
  project,
  tenant,
}: {
  basePath: string;
  member: ProjectIntakeView["team"][number];
  project: string;
  tenant: string;
}) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [role, setRole] = useState<string>(member.role);
  const fieldId = `${basePath}-role-${member.membershipId}`;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          const outcome = await changeProjectMemberRoleAction({
            tenant,
            project,
            membershipId: member.membershipId,
            role,
          });
          setResult(
            outcome.ok ? { ok: true, text: outcome.message } : { ok: false, text: outcome.error },
          );
        });
      }}
    >
      <label className={styles.label} htmlFor={fieldId}>
        {t("intake.teamChangeRole")}
      </label>
      <select
        className={styles.select}
        id={fieldId}
        onChange={(event) => setRole(event.target.value)}
        value={role}
      >
        {PROJECT_ROLES.map((key) => (
          <option key={key} value={key}>
            {projectRoleLabel(t, key)}
          </option>
        ))}
      </select>
      <button className={styles.primary} disabled={pending || role === member.role} type="submit">
        {pending ? t("intake.saving") : t("intake.teamChangeRole")}
      </button>
      {result ? (
        <span
          aria-live="polite"
          className={`${styles.feedback} ${result.ok ? styles.ok : styles.bad}`}
          role="status"
        >
          {result.text}
        </span>
      ) : null}
    </form>
  );
}

/**
 * One person, one role, one button.
 *
 * No invitations, no bulk import and no custom roles: this is the gap between *a project exists*
 * and *somebody can open it*, and nothing more. The role list is the domain's, so a role the
 * product does not have cannot be typed into it.
 */
function AssignMemberForm({
  basePath,
  candidates,
  project,
  tenant,
}: {
  basePath: string;
  candidates: NonNullable<ProjectIntakeView["teamCandidates"]>;
  project: string;
  tenant: string;
}) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [member, setMember] = useState(candidates[0]?.tenantMembershipId ?? "");
  const [role, setRole] = useState<string>("FIELD_TECHNICIAN");
  const fieldId = `${basePath}-assign`;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          const outcome = await assignProjectMemberAction({
            tenant,
            project,
            tenantMembershipId: member,
            role,
          });
          setResult(
            outcome.ok ? { ok: true, text: outcome.message } : { ok: false, text: outcome.error },
          );
        });
      }}
    >
      <div className={styles.fields}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${fieldId}-member`}>
            {t("intake.teamMember")}
          </label>
          <select
            className={styles.select}
            id={`${fieldId}-member`}
            onChange={(event) => setMember(event.target.value)}
            value={member}
          >
            {candidates.map((candidate) => (
              <option key={candidate.tenantMembershipId} value={candidate.tenantMembershipId}>
                {candidate.displayName ?? t("common.missing")}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${fieldId}-role`}>
            {t("intake.teamRole")}
          </label>
          <select
            className={styles.select}
            id={`${fieldId}-role`}
            onChange={(event) => setRole(event.target.value)}
            value={role}
          >
            {PROJECT_ROLES.map((key) => (
              <option key={key} value={key}>
                {projectRoleLabel(t, key)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className={styles.actions}>
        <button className={styles.primary} disabled={pending || member === ""} type="submit">
          {pending ? t("intake.saving") : t("intake.teamAdd")}
        </button>
        {result ? (
          <span
            aria-live="polite"
            className={`${styles.feedback} ${result.ok ? styles.ok : styles.bad}`}
            role="status"
          >
            {result.text}
          </span>
        ) : null}
      </div>
    </form>
  );
}

function GisStage({ view }: { view: ProjectIntakeView }) {
  const { t, fmt } = useI18n();
  const empty = view.cartography.activeDatasets === 0;
  return (
    <Panel>
      <PanelHeader label={t("intake.stageGis")} />
      <PanelBody>
        <p className={styles.note}>{t("intake.gisNote")}</p>
        {empty ? (
          <p className={styles.empty}>{t("intake.gisEmpty")}</p>
        ) : (
          <ul className={styles.counts}>
            <li>
              {t("intake.gisDatasets", { count: fmt.count(view.cartography.activeDatasets) })}
            </li>
            <li>
              {t("intake.gisParcels", { count: fmt.count(view.cartography.parcelsWithGeometry) })}
            </li>
          </ul>
        )}
      </PanelBody>
    </Panel>
  );
}

function DocumentsStage({ view }: { view: ProjectIntakeView }) {
  const { t, fmt } = useI18n();
  return (
    <Panel>
      <PanelHeader label={t("intake.stageDocuments")} />
      <PanelBody>
        {/* The distinction this stage exists to make: uploaded is not processed. */}
        <p className={styles.note}>{t("intake.documentsNote")}</p>
        {view.documents.length === 0 ? (
          <p className={styles.empty}>{t("intake.documentsEmpty")}</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("documents.code")}</th>
                <th scope="col">{t("documents.document")}</th>
                <th scope="col">{t("documents.kind")}</th>
                <th scope="col">{t("common.version")}</th>
                <th scope="col">{t("documents.state")}</th>
              </tr>
            </thead>
            <tbody>
              {view.documents.map((document) => (
                <tr key={document.code}>
                  <td className={styles.code}>{document.code}</td>
                  <td>{document.title}</td>
                  {/* The stored value is `report`; what a reader sees is the word for it. */}
                  <td>{documentKindLabel(t, document.kind)}</td>
                  <td className={styles.code}>
                    {document.versionLabel}
                    {document.versionCount > 1
                      ? t("documents.ofVersions", { count: fmt.count(document.versionCount) })
                      : ""}
                  </td>
                  <td>
                    {document.processingState === ""
                      ? "—"
                      : documentProcessingLabel(t, document.processingState)}
                    {document.privacyClassification === "" ||
                    document.privacyClassification === "NO_PERSONAL_DATA_KNOWN" ? null : (
                      <span className={styles.subtle}>
                        {t("documents.privacy")}:{" "}
                        {documentPrivacyLabel(t, document.privacyClassification)}
                      </span>
                    )}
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

function SurveysStage({ view }: { view: ProjectIntakeView }) {
  const { t } = useI18n();
  return (
    <Panel>
      <PanelHeader label={t("intake.stageSurveys")} />
      <PanelBody>
        <p className={styles.note}>{t("intake.surveysNote")}</p>
        {view.surveys.some((survey) => survey.retired) ? (
          <p className={styles.note}>{t("intake.surveyRetiredNote")}</p>
        ) : null}
        {view.surveys.length === 0 ? (
          <p className={styles.empty}>{t("intake.surveysEmpty")}</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("reports.questionnaire")}</th>
                <th scope="col">{t("common.version")}</th>
                <th scope="col">{t("common.status")}</th>
                <th scope="col">{t("locale.label")}</th>
              </tr>
            </thead>
            <tbody>
              {view.surveys.map((survey) => (
                <tr key={`${survey.templateName}-${survey.versionLabel}`}>
                  <td>{survey.templateName}</td>
                  <td className={styles.code}>{survey.versionLabel}</td>
                  <td>
                    {/*
                     * A retired instrument says so here and nowhere else. Every surface that
                     * creates work has dropped it (migration 0085); this page is where somebody
                     * preparing the project learns that a delivered sheet is no longer asked.
                     */}
                    <StatusChip
                      label={t(
                        survey.retired
                          ? "intake.surveyRetired"
                          : survey.status === "PUBLISHED"
                            ? "intake.surveyPublished"
                            : "intake.surveyDraft",
                      )}
                      tone={
                        survey.retired ? "warn" : survey.status === "PUBLISHED" ? "ok" : "neutral"
                      }
                    />
                  </td>
                  <td>{t("intake.surveyLanguages", { languages: survey.locales.join(" · ") })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </PanelBody>
    </Panel>
  );
}

function TemplatesStage({ view }: { view: ProjectIntakeView }) {
  const { t } = useI18n();
  return (
    <Panel>
      <PanelHeader label={t("intake.stageTemplates")} />
      <PanelBody>
        <p className={styles.note}>{t("intake.templatesNote")}</p>
        {view.profile ? (
          <ul className={styles.counts}>
            <li>
              {t("intake.templatesInstruments")}:{" "}
              {t(`vocabulary.profileDescription.${view.profile.key}` as MessageKey)}
            </li>
          </ul>
        ) : null}
        <p className={styles.empty}>{t("intake.templatesPending")}</p>
      </PanelBody>
    </Panel>
  );
}

const OUTCOME_GLYPH: Readonly<Record<ReadinessCheck["outcome"], string>> = {
  satisfied: "✓",
  blocked: "○",
  not_applicable: "—",
};

function ReadinessStage({ view }: { view: ProjectIntakeView }) {
  const { t } = useI18n();
  return (
    <Panel>
      <PanelHeader
        label={t("intake.stageReadiness")}
        badge={
          <Chip tone={view.readiness.operable ? "ok" : "warn"}>
            {t(view.readiness.operable ? "intake.readinessOperable" : "intake.readinessBlocked")}
          </Chip>
        }
      />
      <PanelBody>
        <p className={styles.note}>{t("intake.readinessScopeNote")}</p>
        <ul className={styles.checks}>
          {view.readiness.checks.map((check) => (
            <li className={styles.check} key={check.key}>
              <span aria-hidden="true" className={styles.glyph}>
                {OUTCOME_GLYPH[check.outcome]}
              </span>
              <span>
                <span className={styles.checkName}>{ruleLabel(t, check.key)}</span>
                <span className={styles.checkWhat}>{ruleWhat(t, check.key)}</span>
                {check.detail ? (
                  <span className={styles.checkDetail}>{detailLine(t, check)}</span>
                ) : null}
              </span>
              <span className={styles.severity}>
                {t(check.severity === "required" ? "intake.required" : "intake.advisory")} ·{" "}
                {t(
                  check.outcome === "satisfied"
                    ? "intake.outcomeSatisfied"
                    : check.outcome === "blocked"
                      ? "intake.outcomeBlocked"
                      : "intake.outcomeNotApplicable",
                )}
              </span>
            </li>
          ))}
        </ul>
      </PanelBody>
    </Panel>
  );
}

function ActivationStage({
  view,
  tenant,
  project,
}: {
  view: ProjectIntakeView;
  tenant: string;
  project: string;
}) {
  const { t } = useI18n();
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();

  const activate = () => {
    setMessage(null);
    startTransition(async () => {
      const result = await activateProjectAction({ tenant, project });
      setFailed(!result.ok);
      setMessage(result.ok ? result.message : result.error);
    });
  };

  const alreadyLeftPlanning = view.project.lifecycle !== "planning";
  return (
    <Panel>
      <PanelHeader label={t("intake.stageActivation")} />
      <PanelBody>
        <p className={styles.verdict}>
          {t(view.readiness.operable ? "intake.readinessOperable" : "intake.readinessBlocked")}
        </p>
        <p className={styles.note}>{t("intake.activationNote")}</p>
        {alreadyLeftPlanning ? (
          <p className={styles.empty}>{t("intake.alreadyActive")}</p>
        ) : (
          <div className={styles.actions}>
            <button
              className={styles.primary}
              disabled={pending || !view.editable || !view.readiness.operable}
              onClick={activate}
              type="button"
            >
              {pending ? t("intake.activating") : t("intake.activate")}
            </button>
            {message ? (
              <span
                aria-live="polite"
                className={`${styles.feedback} ${failed ? styles.bad : styles.ok}`}
                role="status"
              >
                {message}
              </span>
            ) : null}
          </div>
        )}
      </PanelBody>
    </Panel>
  );
}

/**
 * The authorization under which this project may collect identifiable personal data (ADR-057).
 *
 * It sits beside activation because the two questions are adjacent — *can the product operate this
 * project?* and *may this project record real people?* — and deliberately **is not** the same
 * decision: activation is `project.configure`, this is `security.manage`, an organisation
 * permission. A coordinator reads which authorization governs their project and can enter none.
 *
 * Everything here is a record, never a judgement. No wording says an authorization is valid,
 * sufficient or lawful; what is shown is a reference somebody entered, when, and under whose name.
 * Withdrawing writes a second row and deletes nothing, so a project can always answer *under which
 * reference were these households interviewed?* — including after the answer changed.
 */
function CaptureAuthorizationStage({
  authorizations,
  inForceId,
  manageable,
  tenant,
  project,
}: {
  authorizations: readonly PersonalCaptureAuthorizationRow[];
  /** Decided on the server with `authorizesPersonalCapture`; never re-derived here. */
  inForceId: string | null;
  manageable: boolean;
  tenant: string;
  project: string;
}) {
  const { t, fmt } = useI18n();
  const [reference, setReference] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();

  const inForce = authorizations.find((row) => row.id === inForceId);
  const history = authorizations.filter((row) => row.id !== inForceId);

  const run = (action: () => Promise<{ ok: boolean; message?: string; error?: string }>) => {
    setMessage(null);
    startTransition(async () => {
      const result = await action();
      setFailed(!result.ok);
      setMessage(result.ok ? (result.message ?? null) : (result.error ?? null));
    });
  };

  return (
    <Panel>
      <PanelHeader label={t("intake.captureTitle")} />
      <PanelBody>
        <p className={styles.note}>{t("intake.captureNote")}</p>

        {inForce ? (
          <dl className={styles.fields}>
            <div className={styles.field}>
              <dt className={styles.label}>{t("intake.captureActive")}</dt>
              <dd className={styles.readonlyValue}>{inForce.reference}</dd>
            </div>
            <div className={styles.field}>
              <dt className={styles.label}>{t("intake.captureExpiry")}</dt>
              <dd className={styles.readonlyValue}>
                {inForce.expiresAt ? fmt.dateTime(inForce.expiresAt) : t("intake.captureNoExpiry")}
              </dd>
            </div>
            <div className={styles.field}>
              <dt className={styles.label}>{t("intake.captureRecordedAt")}</dt>
              <dd className={styles.readonlyValue}>{fmt.dateTime(inForce.recordedAt)}</dd>
            </div>
          </dl>
        ) : (
          <p className={styles.empty}>{t("intake.captureNone")}</p>
        )}

        {!manageable ? <p className={styles.subtle}>{t("intake.captureNotYours")}</p> : null}

        {manageable && !inForce ? (
          <div className={styles.fields}>
            <Field
              disabled={pending}
              label={t("intake.captureReference")}
              onChange={setReference}
              value={reference}
            />
            <p className={styles.subtle}>{t("intake.captureReferenceHint")}</p>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="capture-expiry">
                {t("intake.captureExpiry")}
              </label>
              <input
                className={styles.input}
                id="capture-expiry"
                onChange={(event) => setExpiresAt(event.target.value)}
                type="date"
                value={expiresAt}
              />
            </div>
            <p className={styles.subtle}>{t("intake.captureExpiryHint")}</p>
            <div className={styles.actions}>
              <button
                className={styles.primary}
                disabled={pending || reference.trim().length < 12}
                onClick={() =>
                  run(() =>
                    recordPersonalCaptureAuthorizationAction({
                      tenant,
                      project,
                      reference,
                      expiresAt,
                    }),
                  )
                }
                type="button"
              >
                {pending ? t("intake.captureRecording") : t("intake.captureRecord")}
              </button>
            </div>
          </div>
        ) : null}

        {manageable && inForce ? (
          <div className={styles.fields}>
            <Field
              disabled={pending}
              label={t("intake.captureRevokeReason")}
              onChange={setReason}
              value={reason}
            />
            <p className={styles.subtle}>{t("intake.captureRevokeReasonHint")}</p>
            <div className={styles.actions}>
              <button
                className={styles.primary}
                disabled={pending || reason.trim().length < 12}
                onClick={() =>
                  run(() =>
                    revokePersonalCaptureAuthorizationAction({
                      tenant,
                      project,
                      authorizationId: inForce.id,
                      reason,
                    }),
                  )
                }
                type="button"
              >
                {pending ? t("intake.captureRevoking") : t("intake.captureRevoke")}
              </button>
            </div>
          </div>
        ) : null}

        {message ? (
          <span
            aria-live="polite"
            className={`${styles.feedback} ${failed ? styles.bad : styles.ok}`}
            role="status"
          >
            {message}
          </span>
        ) : null}

        {history.length > 0 ? (
          <>
            <p className={styles.label}>{t("intake.captureHistory")}</p>
            <ul className={styles.stack}>
              {history.map((row) => (
                <li key={row.id}>
                  <span className={styles.code}>{row.reference}</span>{" "}
                  <Chip tone="neutral">
                    {row.revokedAt ? t("intake.captureWasRevoked") : t("intake.captureExpired")}
                  </Chip>{" "}
                  <span className={styles.subtle}>{fmt.dateTime(row.recordedAt)}</span>
                  {row.revocationReason ? (
                    <span className={styles.subtle}> · {row.revocationReason}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </PanelBody>
    </Panel>
  );
}

function Field({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = `intake-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      <input
        className={styles.input}
        disabled={disabled}
        id={id}
        onChange={(event) => onChange(event.target.value)}
        type="text"
        value={value}
      />
    </div>
  );
}

type Translate = ReturnType<typeof useI18n>["t"];

/** `project.identity` → `project_identity`: a catalogue key carries no dots (ADR-029). */
const flat = (key: ReadinessRuleKey) => key.replace(/\./g, "_");

const ruleLabel = (t: Translate, key: ReadinessRuleKey) =>
  t(`intake.rule.${flat(key)}` as MessageKey);
const ruleWhat = (t: Translate, key: ReadinessRuleKey) =>
  t(`intake.ruleWhat.${flat(key)}` as MessageKey);

/**
 * The detail beside a check, from the values the rule returned.
 *
 * The domain hands back *values* rather than a sentence (ADR-029), so a reader in either language
 * sees the same figure with their own words around it.
 */
function detailLine(t: Translate, check: ReadinessCheck): string {
  const detail = check.detail ?? {};
  return Object.entries(detail)
    .map(([field, value]) =>
      // `reason` is a code with its own words, not a value to interpolate: `NOT_CONFIGURED` on a
      // consultant's screen is the leak `e2e/vocabulary.spec.ts` exists to catch.
      field === "reason"
        ? t(`intake.storageReason.${String(value)}` as MessageKey)
        : t(`intake.ruleDetail.${field}` as MessageKey, { [field]: String(value) }),
    )
    .join(" · ");
}
