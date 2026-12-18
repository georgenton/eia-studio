"use client";

import type { SurveyAuthoringView } from "@eia/application";
import { planOfficialSurveyClarifications } from "@eia/application/survey-clarifications";
import {
  planCoordinateSplit,
  planFieldRetirement,
  planIntegerCounts,
  planParticipationOther,
  planStayReasonMultiple,
} from "@eia/application/survey-v3";
import {
  acceptsOptions,
  CANONICAL_SURVEY_LOCALE,
  QUESTION_SENSITIVITY,
  QUESTION_TYPES,
  sectionsOf,
  SURVEY_LOCALES,
  type AuthoredDefinition,
  type AuthoredQuestion,
  type QuestionType,
} from "@eia/domain";
import { Chip, Panel, PanelBody, PanelHeader, StatusChip } from "@eia/ui";
import { useState, useTransition } from "react";

import { useI18n } from "@/components/i18n/locale-provider";
import { OfficialSurveyLoad } from "@/components/intake/official-survey-load";
import { questionSensitivityLabel, questionTypeLabel } from "@/lib/labels";
import {
  createSurveyDraftAction,
  createSurveyTemplateAction,
  publishSurveyVersionAction,
  renameSurveyTemplateAction,
  saveSurveyDefinitionAction,
} from "@/lib/survey-authoring-actions";

import styles from "./intake.module.css";

/**
 * *Formularios* — writing the questionnaire this project goes to the field with (ADR-037).
 *
 * ## What this surface is not
 *
 * It is not a survey designer. There is no expression editor, no skip rule, no calculated field
 * and no new question type: the author picks from the eight types the product already knows how to
 * ask, answer offline, synchronise and count. Everything on this screen maps to a column that
 * already existed, which is why the phone renders what is written here without a second
 * interpreter.
 *
 * ## The one thing it says before it does anything
 *
 * Publishing is not undoable. The copy says so above the button rather than in a confirmation
 * afterwards, because the moment it is useful is before somebody clicks.
 */

const SECOND_LOCALE = SURVEY_LOCALES.find((locale) => locale !== CANONICAL_SURVEY_LOCALE)!;

type Draft = { questions: AuthoredQuestion[] };

export function SurveyAuthoring({
  view,
  tenant,
  project,
  basePath,
}: {
  view: SurveyAuthoringView;
  tenant: string;
  project: string;
  basePath: string;
}) {
  const { t } = useI18n();
  return (
    <div className={styles.stack}>
      {/*
       * Loading the delivered sheets comes before writing one by hand, because that is the order
       * the work happens in: a project is prepared from what was delivered, and the editor below
       * is for the question somebody adds afterwards (ADR-048).
       */}
      {view.canAuthor ? (
        <OfficialSurveyLoad canPublish={view.canPublish} project={project} tenant={tenant} />
      ) : null}

      <Panel>
        <PanelHeader label={t("authoring.title")} />
        <PanelBody>
          <p className={styles.note}>{t("authoring.lead")}</p>
          {view.templates.some((template) =>
            template.versions.some((version) => version.status === "PUBLISHED"),
          ) ? (
            <>
              <div className={styles.actions}>
                <a className={styles.primary} download href={`${basePath}/surveys.xlsx`}>
                  {t("authoring.downloadExcel")}
                </a>
              </div>
              <p className={styles.subtle}>{t("authoring.downloadExcelHint")}</p>
            </>
          ) : (
            <p className={styles.subtle}>{t("authoring.downloadExcelEmpty")}</p>
          )}
          {!view.canAuthor ? <p className={styles.empty}>{t("authoring.readOnly")}</p> : null}
          {view.canAuthor && !view.canPublish ? (
            <p className={styles.subtle}>{t("authoring.cannotPublish")}</p>
          ) : null}

          {view.templates.length === 0 ? (
            <p className={styles.empty}>{t("intake.surveysEmpty")}</p>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{t("reports.questionnaire")}</th>
                  <th scope="col">{t("common.version")}</th>
                  <th scope="col">{t("common.status")}</th>
                  <th scope="col">{t("locale.label")}</th>
                  <th scope="col">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {view.templates.flatMap((template) =>
                  template.versions.length === 0
                    ? [
                        <tr key={template.id}>
                          <td>{template.name}</td>
                          <td colSpan={4}>{t("authoring.noDraft")}</td>
                        </tr>,
                      ]
                    : template.versions.map((version) => (
                        <tr key={version.id}>
                          <td>{template.name}</td>
                          <td className={styles.code}>{version.versionLabel}</td>
                          <td>
                            <StatusChip
                              label={t(
                                version.status === "PUBLISHED"
                                  ? "intake.surveyPublished"
                                  : "intake.surveyDraft",
                              )}
                              tone={version.status === "PUBLISHED" ? "ok" : "neutral"}
                            />{" "}
                            {template.retiredAt !== null ? (
                              <StatusChip label={t("intake.surveyRetired")} tone="warn" />
                            ) : null}{" "}
                            {version.usedByCampaign ? (
                              <Chip>{t("authoring.usedByCampaign")}</Chip>
                            ) : null}
                          </td>
                          <td>
                            {t("authoring.questionsCount", { count: version.questionCount })} ·{" "}
                            {version.locales.join(" · ")}
                          </td>
                          <td>
                            <a href={`${basePath}?stage=surveys&version=${version.id}`}>
                              {version.status === "DRAFT"
                                ? t("authoring.edit")
                                : t("authoring.preview")}
                            </a>
                            {view.canAuthor &&
                            version.status === "PUBLISHED" &&
                            template.retiredAt === null ? (
                              <>
                                {" · "}
                                <NewVersionButton
                                  copyFromVersionId={version.id}
                                  label={t("authoring.newVersionFrom", {
                                    version: version.versionLabel,
                                  })}
                                  project={project}
                                  templateId={template.id}
                                  tenant={tenant}
                                />
                                {" · "}
                                <RenameTemplate
                                  current={template.name}
                                  project={project}
                                  templateId={template.id}
                                  tenant={tenant}
                                />
                              </>
                            ) : null}
                          </td>
                        </tr>
                      )),
                )}
              </tbody>
            </table>
          )}

          {view.canAuthor ? (
            <NewQuestionnaire basePath={basePath} project={project} tenant={tenant} />
          ) : null}
        </PanelBody>
      </Panel>

      {view.selected ? (
        <VersionEditor
          key={view.selected.versionId}
          canAuthor={view.canAuthor}
          canPublish={view.canPublish}
          project={project}
          selected={view.selected}
          templateKey={
            view.templates.find((template) => template.id === view.selected?.templateId)?.key ??
            null
          }
          tenant={tenant}
        />
      ) : null}
    </div>
  );
}

function NewQuestionnaire({
  tenant,
  project,
  basePath,
}: {
  tenant: string;
  project: string;
  basePath: string;
}) {
  const { t } = useI18n();
  const [form, setForm] = useState({ key: "", name: "", description: "" });
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          const result = await createSurveyTemplateAction({
            tenant,
            project,
            key: form.key,
            name: form.name,
            description: form.description.trim() === "" ? null : form.description,
          });
          setFailed(!result.ok);
          setMessage(result.ok ? result.message : result.error);
          if (result.ok && result.versionId) {
            window.location.assign(`${basePath}?stage=surveys&version=${result.versionId}`);
          }
        });
      }}
      style={{ marginTop: 18 }}
    >
      <h3 className={styles.label}>{t("authoring.newQuestionnaire")}</h3>
      <div className={styles.fields}>
        <div className={styles.field}>
          <label className={styles.field}>
            <span className={styles.label}>{t("authoring.keyLabel")}</span>
            <input
              className={styles.input}
              onChange={(event) => setForm({ ...form, key: event.target.value })}
              value={form.key}
            />
          </label>
          {/* Outside the label on purpose: a hint inside one becomes part of the field's
              accessible name, and a screen reader would read the whole paragraph as the label. */}
          <span className={styles.subtle}>{t("authoring.keyHint")}</span>
        </div>
        <label className={styles.field}>
          <span className={styles.label}>{t("authoring.nameLabel")}</span>
          <input
            className={styles.input}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            value={form.name}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.label}>{t("authoring.descriptionLabel")}</span>
          <input
            className={styles.input}
            onChange={(event) => setForm({ ...form, description: event.target.value })}
            value={form.description}
          />
        </label>
      </div>
      <div className={styles.actions}>
        <button className={styles.primary} disabled={pending} type="submit">
          {pending ? t("intake.saving") : t("authoring.create")}
        </button>
        {message ? (
          <span className={`${styles.feedback} ${failed ? styles.bad : styles.ok}`}>{message}</span>
        ) : null}
      </div>
    </form>
  );
}

/**
 * Corregir el título operativo de un instrumento.
 *
 * Está aquí, en la tabla de instrumentos, y no dentro del editor de una versión, porque el nombre
 * **no pertenece a la versión**: no está en la definición, ni en su hash, ni en el Paquete de
 * Campo. Ponerlo al día sobre una versión publicada y congelada no toca una sola pregunta (ADR-049
 * dejó el mismo razonamiento escrito para `delivery_ordinal`).
 *
 * Que exista como pantalla es lo que permite corregir un título **en producción**, donde el importe
 * oficial se niega a correr a propósito: un cuestionario de producción lo publica una persona en el
 * producto, y esa negativa es un control que no se rodea.
 */
function RenameTemplate({
  tenant,
  project,
  templateId,
  current,
}: {
  tenant: string;
  project: string;
  templateId: string;
  current: string;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(current);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button
        className={styles.linkish}
        data-testid="rename-open"
        onClick={() => setOpen(true)}
        type="button"
      >
        {t("authoring.rename")}
      </button>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          const result = await renameSurveyTemplateAction({ tenant, project, templateId, name });
          setFailed(!result.ok);
          setMessage(result.ok ? result.message : result.error);
          if (result.ok) setOpen(false);
        });
      }}
    >
      <label className={styles.field}>
        <span className={styles.label}>{t("authoring.renameTitle")}</span>
        <input
          className={styles.input}
          data-testid="rename-name"
          onChange={(event) => setName(event.target.value)}
          value={name}
        />
      </label>
      <span className={styles.subtle}>{t("authoring.renameHint")}</span>
      <div className={styles.actions}>
        <button
          className={styles.primary}
          data-testid="rename-save"
          disabled={pending || name.trim().length === 0}
          type="submit"
        >
          {pending ? t("intake.saving") : t("authoring.renameSave")}
        </button>
        <button className={styles.linkish} onClick={() => setOpen(false)} type="button">
          {t("common.cancel")}
        </button>
      </div>
      {message ? (
        <span className={`${styles.feedback} ${failed ? styles.bad : styles.ok}`}>{message}</span>
      ) : null}
    </form>
  );
}

function NewVersionButton({
  tenant,
  project,
  templateId,
  copyFromVersionId,
  label,
}: {
  tenant: string;
  project: string;
  templateId: string;
  copyFromVersionId: string | null;
  label: string;
}) {
  const { t } = useI18n();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <>
      <button
        className={styles.linkish}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const result = await createSurveyDraftAction({
              tenant,
              project,
              templateId,
              copyFromVersionId,
            });
            if (result.ok && result.versionId) {
              window.location.assign(`?stage=surveys&version=${result.versionId}`);
            } else if (!result.ok) {
              setMessage(result.error);
            }
          })
        }
        type="button"
      >
        {pending ? t("intake.saving") : label}
      </button>
      {message ? <span className={`${styles.feedback} ${styles.bad}`}>{message}</span> : null}
    </>
  );
}

/* ---------------------------------------------------------------------------------------------
 * the editor
 * ------------------------------------------------------------------------------------------ */

function emptyQuestion(ordinal: number): AuthoredQuestion {
  return {
    code: "",
    ordinal,
    type: "SHORT_TEXT",
    prompt: "",
    helpText: null,
    required: false,
    sensitivity: "NON_PERSONAL",
    section: null,
    options: [],
    translations: {},
  };
}

function VersionEditor({
  selected,
  templateKey,
  tenant,
  project,
  canAuthor,
  canPublish,
}: {
  selected: NonNullable<SurveyAuthoringView["selected"]>;
  templateKey: string | null;
  tenant: string;
  project: string;
  canAuthor: boolean;
  canPublish: boolean;
}) {
  const { t } = useI18n();
  const editable = canAuthor && selected.status === "DRAFT";
  const [draft, setDraft] = useState<Draft>({ questions: [...selected.definition.questions] });
  const [savedDefinition, setSavedDefinition] = useState(() => JSON.stringify(selected.definition));
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [previewLocale, setPreviewLocale] = useState<string>(CANONICAL_SURVEY_LOCALE);
  const [pending, start] = useTransition();

  const update = (index: number, next: AuthoredQuestion) => {
    const questions = [...draft.questions];
    questions[index] = next;
    setDraft({ questions });
  };

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= draft.questions.length) return;
    const questions = [...draft.questions];
    const a = questions[index]!;
    const b = questions[target]!;
    questions[index] = { ...b, ordinal: index };
    questions[target] = { ...a, ordinal: target };
    setDraft({ questions });
  };

  const renumbered = (questions: AuthoredQuestion[]): AuthoredQuestion[] =>
    questions.map((question, index) => ({ ...question, ordinal: index }));

  const currentDefinition = { questions: renumbered(draft.questions) };
  const hasUnsavedChanges = JSON.stringify(currentDefinition) !== savedDefinition;
  const retirement = editable ? planFieldRetirement(templateKey ?? "", currentDefinition) : null;
  const integers = editable ? planIntegerCounts(templateKey ?? "", currentDefinition) : null;
  /*
   * Los tres cambios del 18 de diciembre, cada uno su propio plan puro.
   *
   * Tres bloques y no uno solo con tres casillas: cada cambio tiene su guarda, su estado y su
   * motivo de negativa, y uno que falla no debe arrastrar a los otros dos. Lo que comparten es la
   * presentación, que es `PlanBlock` más abajo — la repetición que importaba evitar era la de la
   * lógica, no la de un encabezado.
   */
  const coordinates = editable ? planCoordinateSplit(templateKey ?? "", currentDefinition) : null;
  const stayReason = editable ? planStayReasonMultiple(templateKey ?? "", currentDefinition) : null;
  const participation = editable
    ? planParticipationOther(templateKey ?? "", currentDefinition)
    : null;
  const clarification = editable
    ? planOfficialSurveyClarifications(templateKey ?? "", currentDefinition)
    : null;

  return (
    <Panel>
      {/* A published version is not a draft, and a header that said so would be the one line on
          this page a reader would quote back. */}
      <PanelHeader
        label={`${selected.templateName} · ${t(
          selected.status === "DRAFT" ? "authoring.editing" : "authoring.viewing",
          { version: selected.versionLabel },
        )}`}
      />
      <PanelBody>
        {selected.status !== "DRAFT" ? (
          <p className={styles.note}>{t("authoring.immutableNote")}</p>
        ) : (
          <p className={styles.note}>{t("authoring.secondLanguageNote")}</p>
        )}

        {draft.questions.length === 0 ? (
          <p className={styles.empty}>{t("authoring.noQuestions")}</p>
        ) : null}

        {clarification && clarification.status !== "unsupported_template" ? (
          <section aria-label={t("authoring.captureReviewTitle")} className={styles.stack}>
            <h3>{t("authoring.captureReviewTitle")}</h3>
            <p className={styles.note}>{t("authoring.captureReviewHint")}</p>
            {clarification.status === "ready" ? (
              <>
                <ul>
                  {clarification.changes.map((change) => (
                    <li key={`${change.questionCode}-${change.kind}`}>
                      {clarification.definition.questions.find(
                        (question) => question.code === change.questionCode,
                      )?.prompt ?? change.questionCode}
                    </li>
                  ))}
                </ul>
                <div className={styles.actions}>
                  <button
                    className={styles.primary}
                    disabled={pending}
                    onClick={() => {
                      setDraft({ questions: [...clarification.definition.questions] });
                      setFailed(false);
                      setMessage(t("authoring.captureReviewApplied"));
                    }}
                    type="button"
                  >
                    {t("authoring.captureReviewApply")}
                  </button>
                </div>
              </>
            ) : (
              <p className={styles.note}>
                {t(
                  clarification.status === "already_applied"
                    ? "authoring.captureReviewCurrent"
                    : "authoring.captureReviewRefused",
                )}
              </p>
            )}
          </section>
        ) : null}

        {retirement && retirement.status !== "unsupported_template" ? (
          /*
           * La tercera edición de la ficha de áreas afectadas: retirar V5 y V6.
           *
           * Bloque aparte del de aclaraciones a propósito. Aquella **añade** — una ayuda, una
           * opción explícita — y ésta **quita**, que es la operación que hay que mirar dos veces.
           * Por eso el plan comprueba el enunciado de cada una de las seis antes de tocar nada: si
           * una revisión del documento cambiara lo que imprime la fila 5, la retirada se niega
           * entera en vez de llevarse otra pregunta por delante. Media retirada deja un apartado
           * con una coordenada de tres y nadie sabría si falta por error o por decisión.
           */
          <section aria-label={t("authoring.retirementTitle")} className={styles.stack}>
            <h3>{t("authoring.retirementTitle")}</h3>
            <p className={styles.note}>{t("authoring.retirementHint")}</p>
            {retirement.status === "ready" ? (
              <>
                <ul>
                  {retirement.retired.map((code) => (
                    <li key={code}>
                      {currentDefinition.questions.find((question) => question.code === code)
                        ?.prompt ?? code}
                    </li>
                  ))}
                </ul>
                <div className={styles.actions}>
                  <button
                    className={styles.primary}
                    data-testid="retirement-apply"
                    disabled={pending}
                    onClick={() => {
                      setDraft({ questions: [...retirement.definition.questions] });
                      setFailed(false);
                      setMessage(t("authoring.retirementApplied"));
                    }}
                    type="button"
                  >
                    {t("authoring.retirementApply")}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className={styles.note}>
                  {t(
                    retirement.status === "already_applied"
                      ? "authoring.retirementCurrent"
                      : "authoring.retirementRefused",
                  )}
                </p>
                {/* Qué pregunta y por qué, para que quien lo lea sepa dónde mirar. */}
                {retirement.findings.length === 0 ? null : (
                  <ul>
                    {retirement.findings.map((finding) => (
                      <li key={`${finding.questionCode}-${finding.reason}`}>
                        {`${finding.questionCode} · ${t(
                          `authoring.retirementReason.${finding.reason}`,
                        )}`}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        ) : null}

        {/*
         * Personas y edades, con números enteros.
         *
         * Tercer bloque, y el más pequeño de los tres, porque no añade ni quita pregunta ninguna:
         * cambia el tipo de siete que piden personas o años y admiten decimales. Es un defecto del
         * importe y no del documento entregado, así que lo que se corrige es cómo lo pregunta este
         * producto. El plan comprueba enunciado y tipo de partida de las siete antes de tocar nada:
         * media corrección dejaría el mismo apartado contando de dos maneras.
         */}
        {integers && integers.status !== "unsupported_template" ? (
          <section aria-label={t("authoring.integersTitle")} className={styles.stack}>
            <h3>{t("authoring.integersTitle")}</h3>
            <p className={styles.note}>{t("authoring.integersHint")}</p>
            {integers.status === "ready" ? (
              <>
                <ul>
                  {integers.corrected.map((code) => (
                    <li key={code}>
                      {currentDefinition.questions.find((question) => question.code === code)
                        ?.prompt ?? code}
                    </li>
                  ))}
                </ul>
                <div className={styles.actions}>
                  <button
                    className={styles.primary}
                    data-testid="integers-apply"
                    disabled={pending}
                    onClick={() => {
                      setDraft({ questions: [...integers.definition.questions] });
                      setFailed(false);
                      setMessage(t("authoring.integersApplied"));
                    }}
                    type="button"
                  >
                    {t("authoring.integersApply")}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className={styles.note}>
                  {t(
                    integers.status === "already_applied"
                      ? "authoring.integersCurrent"
                      : "authoring.integersRefused",
                  )}
                </p>
                {integers.findings.length === 0 ? null : (
                  <ul>
                    {integers.findings.map((finding) => (
                      <li key={`${finding.questionCode}-${finding.reason}`}>
                        {`${finding.questionCode} · ${t(
                          `authoring.integersReason.${finding.reason}`,
                        )}`}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        ) : null}

        {/*
         * Los tres que encargó la coordinación el 18 de diciembre.
         *
         * Cada uno es el borrador de la **siguiente** versión y ninguno toca una publicada: la
         * ficha que se le preguntó a un hogar sigue siendo la que se le preguntó (ADR-006).
         */}
        <PlanBlock
          apply={() => {
            if (coordinates === null) return;
            setDraft({ questions: [...coordinates.definition.questions] });
            setFailed(false);
            setMessage(t("authoring.coordinatesApplied"));
          }}
          disabled={pending}
          keys="coordinates"
          plan={coordinates}
          reasonLabel={(reason) => t(`authoring.coordinatesReason.${reason}`)}
          testId="coordinates-apply"
        />

        <PlanBlock
          apply={() => {
            if (stayReason === null) return;
            setDraft({ questions: [...stayReason.definition.questions] });
            setFailed(false);
            setMessage(t("authoring.stayReasonApplied"));
          }}
          disabled={pending}
          keys="stayReason"
          plan={stayReason}
          reasonLabel={(reason) => t(`authoring.stayReasonReason.${reason}`)}
          testId="stay-reason-apply"
        />

        <PlanBlock
          apply={() => {
            if (participation === null) return;
            setDraft({ questions: [...participation.definition.questions] });
            setFailed(false);
            setMessage(t("authoring.participationApplied"));
          }}
          disabled={pending}
          keys="participation"
          plan={participation}
          reasonLabel={(reason) => t(`authoring.participationReason.${reason}`)}
          testId="participation-apply"
        />

        {draft.questions.map((question, index) => (
          <QuestionEditor
            editable={editable}
            index={index}
            // Keyed by position, never by `question.code`: the code is a field the author is
            // typing, so keying by it changed this row's identity on every keystroke, which
            // remounted the input and dropped the focus after one character. `QuestionEditor`
            // holds no state of its own — it is driven by `question` and `onChange` — so a
            // positional key is both safe across *Subir* / *Bajar* and the only stable one.
            key={index}
            onChange={(next) => update(index, next)}
            onMove={(delta) => move(index, delta)}
            onRemove={() =>
              setDraft({
                questions: renumbered(draft.questions.filter((_, position) => position !== index)),
              })
            }
            question={question}
          />
        ))}

        {editable ? (
          <div className={styles.actions} style={{ marginTop: 12 }}>
            <button
              className={styles.primary}
              onClick={() =>
                setDraft({
                  questions: [...draft.questions, emptyQuestion(draft.questions.length)],
                })
              }
              type="button"
            >
              {t("authoring.addQuestion")}
            </button>
            <button
              className={styles.primary}
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const definition = { questions: renumbered(draft.questions) };
                  const result = await saveSurveyDefinitionAction({
                    tenant,
                    project,
                    versionId: selected.versionId,
                    definition,
                  });
                  if (result.ok) setSavedDefinition(JSON.stringify(definition));
                  setFailed(!result.ok);
                  setMessage(result.ok ? result.message : result.error);
                })
              }
              type="button"
            >
              {pending ? t("intake.saving") : t("intake.save")}
            </button>
          </div>
        ) : null}

        {editable && canPublish ? (
          <div style={{ marginTop: 12 }}>
            <p className={styles.note}>{t("authoring.publishWarning")}</p>
            {hasUnsavedChanges ? (
              <p className={styles.note}>{t("authoring.saveBeforePublish")}</p>
            ) : null}
            <button
              className={styles.primary}
              disabled={pending || hasUnsavedChanges}
              onClick={() =>
                start(async () => {
                  const result = await publishSurveyVersionAction({
                    tenant,
                    project,
                    versionId: selected.versionId,
                  });
                  setFailed(!result.ok);
                  setMessage(result.ok ? result.message : result.error);
                })
              }
              type="button"
            >
              {pending ? t("authoring.publishing") : t("authoring.publish")}
            </button>
          </div>
        ) : null}

        {message ? (
          <p className={`${styles.feedback} ${failed ? styles.bad : styles.ok}`}>{message}</p>
        ) : null}

        <Preview
          definition={{ questions: draft.questions }}
          locale={previewLocale}
          onLocale={setPreviewLocale}
        />
      </PanelBody>
    </Panel>
  );
}

/**
 * Un plan de corrección en pantalla: el estado, lo que hará, y por qué se niega si se niega.
 *
 * Presentación y nada más. La decisión de si un cambio puede aplicarse vive en su plan puro
 * (`@eia/application/survey-v3`), que es donde está probada; esto sólo la enseña. Los tres bloques
 * del 18 de diciembre comparten forma porque comparten forma, no porque compartan lógica: cada
 * plan comprueba sus propias guardas y se niega por su cuenta.
 *
 * `keys` es el prefijo del catálogo —`coordinates`, `stayReason`, `participation`— y de ahí salen
 * las seis claves de copia. Un prefijo que no exista rompe en la compilación, no en pantalla.
 */
function PlanBlock<Reason extends string>({
  apply,
  disabled,
  keys,
  plan,
  reasonLabel,
  testId,
}: {
  readonly apply: () => void;
  readonly disabled: boolean;
  readonly keys: "coordinates" | "stayReason" | "participation";
  readonly plan: {
    readonly status: "ready" | "already_applied" | "refused" | "unsupported_template";
    readonly findings: ReadonlyArray<{ readonly questionCode: string; readonly reason: Reason }>;
  } | null;
  /*
   * El motivo se traduce aquí fuera a propósito.
   *
   * Dentro, `Reason` es genérico y `authoring.${keys}Reason.${Reason}` no se puede comprobar
   * contra el catálogo; en la llamada la unión es concreta y el compilador verifica que exista un
   * mensaje para cada motivo que el plan puede devolver. Un motivo nuevo sin su copia rompe la
   * compilación, que es donde queremos enterarnos.
   */
  readonly reasonLabel: (reason: Reason) => string;
  readonly testId: string;
}) {
  const { t } = useI18n();
  /* Otra ficha: el bloque no existe, en vez de existir diciendo que no aplica. */
  if (plan === null || plan.status === "unsupported_template") return null;

  return (
    <section aria-label={t(`authoring.${keys}Title`)} className={styles.stack}>
      <h3>{t(`authoring.${keys}Title`)}</h3>
      <p className={styles.note}>{t(`authoring.${keys}Hint`)}</p>
      {plan.status === "ready" ? (
        <div className={styles.actions}>
          <button
            className={styles.primary}
            data-testid={testId}
            disabled={disabled}
            onClick={apply}
            type="button"
          >
            {t(`authoring.${keys}Apply`)}
          </button>
        </div>
      ) : (
        <>
          <p className={styles.note}>
            {t(
              plan.status === "already_applied"
                ? `authoring.${keys}Current`
                : `authoring.${keys}Refused`,
            )}
          </p>
          {plan.findings.length === 0 ? null : (
            <ul>
              {plan.findings.map((finding) => (
                <li key={`${finding.questionCode}-${finding.reason}`}>
                  {`${finding.questionCode} · ${reasonLabel(finding.reason)}`}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function QuestionEditor({
  question,
  index,
  editable,
  onChange,
  onRemove,
  onMove,
}: {
  question: AuthoredQuestion;
  index: number;
  editable: boolean;
  onChange: (next: AuthoredQuestion) => void;
  onRemove: () => void;
  onMove: (delta: number) => void;
}) {
  const { t } = useI18n();
  const translation = question.translations[SECOND_LOCALE] ?? {
    prompt: "",
    helpText: null,
    section: null,
  };

  const setTranslation = (next: {
    prompt: string;
    helpText: string | null;
    section: string | null;
  }) => {
    const translations = { ...question.translations };
    if (next.prompt.trim() === "" && (next.helpText ?? "") === "" && (next.section ?? "") === "") {
      delete translations[SECOND_LOCALE];
    } else {
      translations[SECOND_LOCALE] = next;
    }
    onChange({ ...question, translations });
  };

  return (
    <section
      style={{
        border: "1px solid var(--eia-hairline)",
        padding: 12,
        marginTop: 10,
        borderRadius: 2,
      }}
    >
      <div className={styles.actions} style={{ justifyContent: "space-between" }}>
        <span className={styles.label}>{index + 1}</span>
        {editable ? (
          <span className={styles.actions}>
            <button className={styles.linkish} onClick={() => onMove(-1)} type="button">
              {t("authoring.moveUp")}
            </button>
            <button className={styles.linkish} onClick={() => onMove(1)} type="button">
              {t("authoring.moveDown")}
            </button>
            <button className={styles.linkish} onClick={onRemove} type="button">
              {t("authoring.removeQuestion")}
            </button>
          </span>
        ) : null}
      </div>

      <div className={styles.fields}>
        <div className={styles.field}>
          <label className={styles.field}>
            <span className={styles.label}>{t("authoring.questionSection")}</span>
            <input
              className={styles.input}
              disabled={!editable}
              onChange={(event) =>
                onChange({
                  ...question,
                  section: event.target.value.trim() === "" ? null : event.target.value,
                })
              }
              value={question.section ?? ""}
            />
          </label>
          <span className={styles.subtle}>{t("authoring.sectionHint")}</span>
        </div>
        <div className={styles.field}>
          <label className={styles.field}>
            <span className={styles.label}>{t("authoring.questionCode")}</span>
            <input
              className={styles.input}
              disabled={!editable}
              onChange={(event) => onChange({ ...question, code: event.target.value })}
              value={question.code}
            />
          </label>
          <span className={styles.subtle}>{t("authoring.questionCodeHint")}</span>
        </div>
        <label className={styles.field}>
          <span className={styles.label}>{t("authoring.questionType")}</span>
          <select
            className={styles.select}
            disabled={!editable}
            onChange={(event) => {
              const type = event.target.value as QuestionType;
              onChange({
                ...question,
                type,
                options: acceptsOptions(type) ? question.options : [],
              });
            }}
            value={question.type}
          >
            {QUESTION_TYPES.map((type) => (
              <option key={type} value={type}>
                {questionTypeLabel(t, type)}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span className={styles.label}>{t("authoring.questionSensitivity")}</span>
          <select
            className={styles.select}
            disabled={!editable}
            onChange={(event) =>
              onChange({
                ...question,
                sensitivity: event.target.value as AuthoredQuestion["sensitivity"],
              })
            }
            value={question.sensitivity}
          >
            {QUESTION_SENSITIVITY.map((value) => (
              <option key={value} value={value}>
                {questionSensitivityLabel(t, value)}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span className={styles.label}>{t("authoring.questionRequired")}</span>
          <input
            checked={question.required}
            disabled={!editable}
            onChange={(event) => onChange({ ...question, required: event.target.checked })}
            type="checkbox"
          />
        </label>
      </div>

      <div className={styles.fields}>
        <label className={styles.field}>
          <span className={styles.label}>
            {t("authoring.canonicalLanguage")} · {t("authoring.questionPrompt")}
          </span>
          <input
            className={styles.input}
            disabled={!editable}
            onChange={(event) => onChange({ ...question, prompt: event.target.value })}
            value={question.prompt}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.label}>
            {t("authoring.canonicalLanguage")} · {t("authoring.questionHelp")}
          </span>
          <input
            className={styles.input}
            disabled={!editable}
            onChange={(event) =>
              onChange({
                ...question,
                helpText: event.target.value.trim() === "" ? null : event.target.value,
              })
            }
            value={question.helpText ?? ""}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.label}>
            {t("authoring.secondLanguage")} · {t("authoring.questionPrompt")}
          </span>
          <input
            className={styles.input}
            disabled={!editable}
            onChange={(event) => setTranslation({ ...translation, prompt: event.target.value })}
            value={translation.prompt}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.label}>
            {t("authoring.secondLanguage")} · {t("authoring.questionSection")}
          </span>
          <input
            className={styles.input}
            disabled={!editable}
            onChange={(event) =>
              setTranslation({
                ...translation,
                section: event.target.value.trim() === "" ? null : event.target.value,
              })
            }
            value={translation.section ?? ""}
          />
        </label>
      </div>

      {acceptsOptions(question.type) ? (
        <OptionsEditor editable={editable} onChange={onChange} question={question} />
      ) : null}
    </section>
  );
}

function OptionsEditor({
  question,
  editable,
  onChange,
}: {
  question: AuthoredQuestion;
  editable: boolean;
  onChange: (next: AuthoredQuestion) => void;
}) {
  const { t } = useI18n();
  const setOption = (index: number, next: AuthoredQuestion["options"][number]) => {
    const options = [...question.options];
    options[index] = next;
    onChange({ ...question, options });
  };

  return (
    <div style={{ marginTop: 8 }}>
      <span className={styles.label}>{t("authoring.options")}</span>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{t("authoring.optionCode")}</th>
            <th scope="col">
              {t("authoring.canonicalLanguage")} · {t("authoring.optionLabel")}
            </th>
            <th scope="col">
              {t("authoring.secondLanguage")} · {t("authoring.optionLabel")}
            </th>
            <th scope="col" />
          </tr>
        </thead>
        <tbody>
          {question.options.map((option, index) => (
            <tr key={index}>
              <td>
                {/* A cell has a column header but an input has no name, so each carries its own —
                    a table of unnamed boxes is unusable to anybody not looking at it. */}
                <input
                  aria-label={`${t("authoring.optionCode")} ${index + 1}`}
                  className={styles.input}
                  disabled={!editable}
                  onChange={(event) => setOption(index, { ...option, code: event.target.value })}
                  value={option.code}
                />
              </td>
              <td>
                <input
                  aria-label={`${t("authoring.canonicalLanguage")} · ${t("authoring.optionLabel")} ${index + 1}`}
                  className={styles.input}
                  disabled={!editable}
                  onChange={(event) => setOption(index, { ...option, label: event.target.value })}
                  value={option.label}
                />
              </td>
              <td>
                <input
                  aria-label={`${t("authoring.secondLanguage")} · ${t("authoring.optionLabel")} ${index + 1}`}
                  className={styles.input}
                  disabled={!editable}
                  onChange={(event) => {
                    const translations = { ...option.translations };
                    if (event.target.value.trim() === "") delete translations[SECOND_LOCALE];
                    else translations[SECOND_LOCALE] = event.target.value;
                    setOption(index, { ...option, translations });
                  }}
                  value={option.translations[SECOND_LOCALE] ?? ""}
                />
              </td>
              <td>
                {editable ? (
                  <button
                    className={styles.linkish}
                    onClick={() =>
                      onChange({
                        ...question,
                        options: question.options
                          .filter((_, position) => position !== index)
                          .map((entry, position) => ({ ...entry, ordinal: position })),
                      })
                    }
                    type="button"
                  >
                    {t("authoring.removeOption")}
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editable ? (
        <button
          className={styles.primary}
          onClick={() =>
            onChange({
              ...question,
              options: [
                ...question.options,
                {
                  code: "",
                  label: "",
                  ordinal: question.options.length,
                  translations: {},
                },
              ],
            })
          }
          type="button"
        >
          {t("authoring.addOption")}
        </button>
      ) : null}
    </div>
  );
}

/**
 * How the questionnaire reads, grouped exactly as the phone groups it.
 *
 * `sectionsOf` is the domain's, and the mobile application derives its own grouping from the same
 * field with the same rule — so what an author sees here is what a technician is shown, rather
 * than two renderings that happen to agree today.
 */
function Preview({
  definition,
  locale,
  onLocale,
}: {
  definition: AuthoredDefinition;
  locale: string;
  onLocale: (locale: string) => void;
}) {
  const { t } = useI18n();
  const groups = sectionsOf(definition);

  const words = (question: AuthoredQuestion) => {
    if (locale === CANONICAL_SURVEY_LOCALE) return question.prompt;
    return question.translations[locale]?.prompt || question.prompt;
  };
  const heading = (group: (typeof groups)[number]) => {
    if (group.section === null) return null;
    if (locale === CANONICAL_SURVEY_LOCALE) return group.section;
    return group.questions[0]?.translations[locale]?.section || group.section;
  };

  return (
    <div style={{ marginTop: 18 }}>
      <label className={styles.field} style={{ maxWidth: 240 }}>
        <span className={styles.label}>{t("authoring.previewIn")}</span>
        <select
          className={styles.select}
          onChange={(event) => onLocale(event.target.value)}
          value={locale}
        >
          {SURVEY_LOCALES.map((value) => (
            <option key={value} value={value}>
              {value === CANONICAL_SURVEY_LOCALE
                ? t("authoring.canonicalLanguage")
                : t("authoring.secondLanguage")}
            </option>
          ))}
        </select>
      </label>
      {groups.length === 0 ? (
        <p className={styles.empty}>{t("authoring.previewEmpty")}</p>
      ) : (
        groups.map((group, index) => (
          <div key={index} style={{ marginTop: 10 }}>
            {heading(group) !== null ? <h4 className={styles.label}>{heading(group)}</h4> : null}
            <ol className={styles.counts}>
              {group.questions.map((question) => (
                <li key={question.code}>
                  {words(question)}
                  {question.required ? " *" : ""}{" "}
                  <span className={styles.subtle}>{questionTypeLabel(t, question.type)}</span>
                </li>
              ))}
            </ol>
          </div>
        ))
      )}
    </div>
  );
}
