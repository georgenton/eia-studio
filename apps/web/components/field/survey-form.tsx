"use client";

import type { AnswerView, AssignmentDetail, SurveyQuestionView } from "@eia/application";
import {
  DEFAULT_MAX_LENGTH,
  incompatibleTerritorialAnswers,
  isApplicable,
  isChoiceQuestion,
  isInactiveQuestionLocked,
  /*
   * Del dominio y no de la capa de aplicación: éste es un componente de cliente, y un valor
   * importado de `@eia/application` arrastra el controlador de PostgreSQL al paquete del
   * navegador. La constante vive en `@eia/domain` precisamente porque la leen tres clientes.
   */
  holdsSketchAnchor,
  SKETCH_SECTION,
  toggleMultiChoiceOption,
  type LocationOutcome,
  type TerritoryCatalogue,
} from "@eia/domain";
import type { Locale, Translator } from "@eia/i18n";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition } from "react";

import { useI18n } from "@/components/i18n/locale-provider";
import {
  saveDraftAction,
  startVisitAction,
  submitSurveyAction,
  type FieldActionResult,
} from "@/lib/field-actions";
import { locationOutcomeLabel } from "@/lib/labels";
import { localizeQuestion } from "@/lib/survey-locale";

import {
  formatNumber,
  hasAnswer,
  parseNumber,
  resolveIssues,
  sectionsOf,
  sectionStatus,
  territoryIndexOf,
  toAnswerMap,
  toReviewable,
  type AnswerState,
  type RawState,
  type ResolvedIssue,
} from "./survey-answer-state";
import { SketchAttachment } from "./sketch-attachment";
import { IssueSummary, SectionIndex, TerritorySelect } from "./survey-sections";
import styles from "./survey-form.module.css";

/**
 * The capture surface: start a visit, answer the published questionnaire, save a draft, submit.
 *
 * ## What the field test changed here
 *
 * On 27 November a technician filled the official affectations sheet from end to end and the
 * capture stayed where it was. The form was one unbroken list of seventy-nine questions with no
 * headings a reader could navigate by, a number field that erased what it could not parse, and —
 * when a submit was refused — one line of status text. Three things follow from that, and they are
 * most of this file: the sheet is rendered **by its own apartados** with an index beside it; a
 * refused submit opens a list of **every** problem, each entry a control that moves the caret to
 * the question it names; and nothing a person typed is ever taken away to make a rule pass.
 *
 * ## What this component is not
 *
 * It is not a survey designer and it is not a schema-driven form framework. It renders the eight
 * question types the domain defines, against a version that is already published and can no longer
 * change, and it decides nothing about whether an answer is acceptable: that is
 * `reviewSubmission`, the same function the phone runs and the server runs.
 *
 * ## Where the truth lives
 *
 * Every button posts to a server action that rebuilds the request context, re-resolves the
 * assignment's ownership and re-validates every answer against the version the *campaign* names.
 * The state below is a convenience for typing; it is never the thing that decides what is saved.
 */
type FormState = { readonly answers: AnswerState; readonly raw: RawState };

function initialAnswers(detail: AssignmentDetail): AnswerState {
  return { ...detail.answers };
}

/** Browser geolocation, asked for once, never fabricated. */
async function readLocation(): Promise<
  | {
      outcome: "captured";
      latitude: number;
      longitude: number;
      accuracyM: number | null;
      capturedAt: string;
    }
  | { outcome: Exclude<LocationOutcome, "captured"> }
> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return { outcome: "unavailable" };
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          outcome: "captured",
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          // A device that reports no usable accuracy — 0, NaN, an emulated fix — still gave a
          // real coordinate. The reading is kept and the accuracy recorded as unknown, rather
          // than losing the visit over a number the schema would rightly refuse.
          accuracyM:
            Number.isFinite(position.coords.accuracy) && position.coords.accuracy > 0
              ? position.coords.accuracy
              : null,
          // The device's own reading time, kept separate from the server's visit timestamps.
          capturedAt: new Date(position.timestamp).toISOString(),
        }),
      (error) =>
        // A refusal is a fact about the visit, recorded as such. Nothing invents a coordinate.
        resolve({ outcome: error.code === error.PERMISSION_DENIED ? "denied" : "unavailable" }),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
    );
  });
}

export function SurveyForm({
  detail,
  tenant,
  project,
  backHref,
  locale,
  territory,
  today,
}: {
  detail: AssignmentDetail;
  tenant: string;
  project: string;
  backHref: string;
  /** Resolved by the page; the questionnaire is rendered in it, the answers are not. */
  locale: Locale;
  /**
   * The project's civil date, computed by the server and sent down with the page.
   *
   * The browser is **not** asked for it. `maxDateIsToday` is the one constraint whose answer
   * depends on when it is asked, and a browser reading UTC offered tomorrow's date all evening
   * while the server refused it — the review said nothing was missing and the sheet would not go
   * (matrix defect D1). Sending it from the side that decides means the two cannot disagree, and
   * a page left open past midnight is stale in the safe direction: it offers yesterday.
   */
  today: string;
  /**
   * The official territorial catalogue, or null when no question of this version draws on one.
   * The page decides, so a questionnaire with no territorial question ships none of it.
   */
  territory: TerritoryCatalogue | null;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<FormState>(() => ({
    answers: initialAnswers(detail),
    /*
     * What was typed and could not be read, restored from the draft (matrix defect D2).
     *
     * It used to start empty on every load while the sheet's own copy promised the characters are
     * kept: a technician who typed `1,23.5`, saved and came back found the question blank, with no
     * way to tell whether they had typed it at all.
     */
    raw: { ...detail.editTexts },
  }));
  const [result, setResult] = useState<FieldActionResult | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement | null>(null);
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const statusId = useId();

  const submitted = detail.assignment.instanceStatus === "SUBMITTED";
  const visitDone = detail.visit !== null && detail.visit.status === "COMPLETED";
  const territoryIndex = useMemo(() => territoryIndexOf(territory), [territory]);
  const sections = useMemo(() => sectionsOf(detail.questions), [detail.questions]);
  const reviewable = useMemo(() => detail.questions.map(toReviewable), [detail.questions]);
  const answerMap = useMemo(() => toAnswerMap(state.answers), [state.answers]);

  /*
   * Recomputed on every change once the technician has asked to send: the summary has to shrink as
   * answers are corrected, which is the difference between a list of problems and a list of
   * accusations. Before that first attempt it stays silent — a form that objects while you are
   * still filling it in teaches people to ignore it.
   */
  const issues = useMemo<ReadonlyArray<ResolvedIssue>>(
    () =>
      reviewing
        ? resolveIssues(detail.questions, state.answers, state.raw, t, {
            territory: territoryIndex,
            today,
          })
        : [],
    [reviewing, detail.questions, state.answers, state.raw, t, territoryIndex, today],
  );
  /*
   * What is wrong, question by question: this form's own review first, and then whatever the
   * server said about a particular question.
   *
   * The second half was missing. A refusal that named a field — a text over the ceiling, an answer
   * the server could not read — arrived as `fieldErrors` and the component painted only the
   * general sentence, so *«Revisa el formulario»* appeared with nothing marked anywhere (matrix
   * defect D16). The server's word is added rather than preferred: a question this form has
   * already explained keeps the explanation written for the person filling it in.
   */
  const issueByQuestion = useMemo(() => {
    const map = new Map<string, ResolvedIssue>();
    for (const issue of issues)
      if (!map.has(issue.questionCode)) map.set(issue.questionCode, issue);
    const fromServer = result !== null && !result.ok ? (result.fieldErrors ?? {}) : {};
    for (const [code, message] of Object.entries(fromServer)) {
      if (map.has(code)) continue;
      const question = detail.questions.find((entry) => entry.code === code);
      if (question === undefined) continue;
      map.set(code, {
        questionCode: code,
        code: "server_refusal",
        prompt: question.prompt,
        section: question.section,
        message,
      });
    }
    return map;
  }, [issues, result, detail.questions]);

  const setAnswer = useCallback((code: string, value: AnswerView | undefined, raw?: string) => {
    setState((current) => {
      const answers = { ...current.answers };
      if (value === undefined) delete answers[code];
      else answers[code] = value;
      const rawValues = { ...current.raw };
      if (raw === undefined) delete rawValues[code];
      else rawValues[code] = raw;
      return { answers, raw: rawValues };
    });
  }, []);

  /*
   * Which answers a territorial change left dangling, said at once rather than at *Enviar*
   * (matrix defect D4).
   *
   * The review stays silent until the first send on purpose — a form that objects while you are
   * still filling it in teaches people to ignore it — but a province that no longer matches the
   * canton under it is not an objection to an unfinished sheet: it is something that *just
   * happened* because of the keystroke before this one, and the copy for it
   * (`field.territory.cleared`) had been written and wired to nothing.
   */
  const dangling = useMemo(() => {
    if (territoryIndex === null) return null;
    const codes = incompatibleTerritorialAnswers(reviewable, answerMap, territoryIndex.lookup);
    if (codes.length === 0) return null;
    const names = codes
      .map((code) => detail.questions.find((entry) => entry.code === code)?.prompt ?? code)
      .join(", ");
    const parent = codes
      .map(
        (code) =>
          detail.questions.find((entry) => entry.code === code)?.catalog?.parentQuestionCode ??
          null,
      )
      .find((value) => value !== null);
    const parentPrompt = detail.questions.find((entry) => entry.code === parent)?.prompt ?? "";
    return t("field.territory.cleared", { parent: parentPrompt, child: names });
  }, [reviewable, answerMap, territoryIndex, detail.questions, t]);

  /**
   * Changing a province does not rewrite the canton underneath it.
   *
   * The technician chose that canton and only they can choose again, so the incompatible answer is
   * **kept** and reported by the review as one to choose again. Clearing it silently would be a
   * correct form and a lost answer.
   */
  const goToQuestion = useCallback((code: string) => {
    const host = formRef.current?.querySelector<HTMLElement>(`[data-question="${code}"]`);
    if (!host) return;
    const section = host.closest<HTMLElement>("[data-section]")?.dataset["section"] ?? null;
    if (section) setActiveSection(section);
    host.scrollIntoView({ behavior: "smooth", block: "center" });
    host
      .querySelector<HTMLElement>(
        "input:not([type=hidden]), textarea, select, [role=radiogroup] input",
      )
      ?.focus({ preventScroll: true });
  }, []);

  const goToSection = useCallback((key: string) => {
    setActiveSection(key);
    formRef.current
      ?.querySelector<HTMLElement>(`[data-section="${key}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  useEffect(() => {
    if (reviewing && issues.length > 0) summaryRef.current?.focus();
  }, [reviewing, issues.length]);

  const beginVisit = () => {
    startTransition(async () => {
      const location = await readLocation();
      const outcome = await startVisitAction({
        tenant,
        project,
        assignmentId: detail.assignment.id,
        locationOutcome: location.outcome,
        latitude: location.outcome === "captured" ? location.latitude : null,
        longitude: location.outcome === "captured" ? location.longitude : null,
        accuracyM: location.outcome === "captured" ? location.accuracyM : null,
        capturedAt: location.outcome === "captured" ? location.capturedAt : null,
      });
      setResult(outcome);
      if (outcome.ok) window.location.reload();
    });
  };

  const send = (action: typeof saveDraftAction) => {
    startTransition(async () => {
      const outcome = await action({
        tenant,
        project,
        assignmentId: detail.assignment.id,
        visitId: detail.visit?.id ?? null,
        answers: toPayload(state.answers, detail.questions),
        // Only what did not parse: an answer that reads correctly needs no second copy of itself.
        editTexts: unreadableTexts(state, detail.questions),
      });
      setResult(outcome);
      if (outcome.ok && action === submitSurveyAction) window.location.reload();
    });
  };

  /**
   * *Enviar* always runs, and always says what it found.
   *
   * The button is never disabled to express that something is missing: a disabled control is a
   * refusal with no reason, and the only way to learn the reason was to guess. So the whole
   * questionnaire is reviewed — including apartados nobody has scrolled to — and either the
   * summary opens or the answers go.
   */
  const trySubmit = () => {
    setReviewing(true);
    const found = resolveIssues(detail.questions, state.answers, state.raw, t, {
      territory: territoryIndex,
      today,
    });
    if (found.length > 0) {
      setResult(null);
      return;
    }
    send(submitSurveyAction);
  };

  return (
    <form
      className={styles.form}
      ref={formRef}
      onSubmit={(event) => {
        event.preventDefault();
        trySubmit();
      }}
    >
      <section aria-labelledby={`${statusId}-visit`} className={styles.visitBlock}>
        <h2 className={styles.sectionTitle} id={`${statusId}-visit`}>
          {t("field.visit")}
        </h2>
        {detail.visit === null ? (
          <>
            <p className={styles.hint}>{t("field.visitLocationHint")}</p>
            <button
              className={styles.primary}
              disabled={pending}
              onClick={beginVisit}
              type="button"
            >
              {pending ? t("field.startingVisit") : t("field.startVisit")}
            </button>
          </>
        ) : (
          <dl className={styles.visitFacts}>
            <div>
              <dt>{t("common.status")}</dt>
              <dd>{t(visitDone ? "field.visitCompleted" : "field.visitInProgress")}</dd>
            </div>
            <div>
              <dt>{t("field.locationOutcome")}</dt>
              <dd>
                {locationOutcomeLabel(t, detail.visit.locationOutcome)}
                {detail.visit.locationOutcome === "captured" && detail.visit.accuracyM !== null ? (
                  <span className={styles.accuracy}>
                    {" "}
                    · ±{Math.round(detail.visit.accuracyM)} m
                  </span>
                ) : null}
              </dd>
            </div>
          </dl>
        )}
      </section>

      {detail.visit === null ? null : (
        <>
          {/*
              What the technician is filling in, before the first answer: the instrument by name,
              the version it is, the campaign it belongs to and the parcel it is about.
          */}
          <header className={styles.instrument} data-testid="survey-instrument">
            <p className={styles.instrumentCampaign}>{detail.assignment.campaignName}</p>
            <h2 className={styles.instrumentName}>{detail.assignment.surveyTemplateName}</h2>
            <p className={styles.instrumentFacts}>
              <span className={styles.version}>{detail.assignment.surveyVersionLabel}</span>
              {" · "}
              {t("field.parcel")} {detail.assignment.parcelCode}
              {detail.assignment.sectorLabel ? ` · ${detail.assignment.sectorLabel}` : ""}
              {" · "}
              {t("field.questionCount", { count: detail.questions.length })}
            </p>
          </header>

          {submitted ? (
            <p className={styles.submittedNote} role="status">
              {t("field.submittedNote")}
            </p>
          ) : null}

          <div ref={summaryRef} tabIndex={-1}>
            <IssueSummary
              issues={issues}
              onDismiss={() => setReviewing(false)}
              onGo={goToQuestion}
              t={t}
            />
          </div>

          <SectionIndex
            activeKey={activeSection}
            onGo={goToSection}
            sections={sections}
            statusOf={(section) => sectionStatus(section, state.answers, issues, detail.questions)}
            t={t}
          />

          {sections.map((section, position) => (
            <section className={styles.block} data-section={section.key} key={section.key}>
              {section.title ? (
                <h3 className={styles.blockTitle}>
                  <span className={styles.blockPosition}>
                    {t("field.sections.position", {
                      current: position + 1,
                      total: sections.length,
                    })}
                  </span>
                  {section.title}
                </h3>
              ) : null}
              <ol className={styles.questions}>
                {section.questions.map((question) => {
                  const definition = reviewable.find((entry) => entry.code === question.code);
                  const applicable =
                    definition === undefined || isApplicable(definition, answerMap);
                  return (
                    <QuestionField
                      answer={state.answers[question.code]}
                      applicable={applicable}
                      disabled={submitted || pending}
                      issue={issueByQuestion.get(question.code)}
                      key={question.id}
                      locale={locale}
                      onChange={setAnswer}
                      question={localizeQuestion(question, locale)}
                      questions={detail.questions}
                      raw={state.raw[question.code]}
                      t={t}
                      territory={territoryIndex}
                      territoryParentCode={parentCodeOf(question, state.answers)}
                      today={today}
                    />
                  );
                })}
              </ol>
              {holdsSketchAnchor(section.questions) ? (
                /*
                 * El croquis se dibuja **después** del apartado al que pertenece la pregunta de
                 * actividad económica, con su propio encabezado. No es un apartado de la
                 * definición: un apartado viaja en las preguntas (ADR-037), el croquis no es una
                 * pregunta, y un encabezado sin preguntas debajo no existe en este modelo.
                 * `sketchAfterSectionOf` lo deriva, así que los dos clientes lo colocan igual sin
                 * un campo nuevo en el paquete de campo.
                 */
                <SketchAttachment
                  assignmentId={detail.assignment.id}
                  basePath={`/t/${tenant}/p/${project}`}
                  editable={!submitted && !pending && !visitDone}
                  project={project}
                  section={SKETCH_SECTION}
                  sketches={detail.sketches}
                  surveyInstanceId={detail.assignment.instanceId}
                  tenant={tenant}
                  visitId={detail.assignment.openVisitId}
                />
              ) : null}
            </section>
          ))}
        </>
      )}

      {dangling === null ? null : (
        <p aria-live="polite" className={styles.error}>
          {dangling}
        </p>
      )}

      <div aria-live="polite" className={styles.status} id={statusId}>
        {result === null ? null : result.ok ? (
          <span className={styles.ok}>{result.message ?? t("field.saved")}</span>
        ) : (
          <span className={styles.error}>{result.error}</span>
        )}
      </div>

      {detail.visit === null || submitted ? (
        <a className={styles.secondary} href={backHref}>
          {t("field.backToMyWork")}
        </a>
      ) : (
        <div className={styles.actions}>
          {/* Two distinct verbs. A draft never demands the required answers — a technician saving
              half a form mid-visit is the ordinary case, and refusing it invites invented values. */}
          <button
            className={styles.secondary}
            disabled={pending}
            onClick={() => send(saveDraftAction)}
            type="button"
          >
            {t("field.saveDraft")}
          </button>
          <button
            className={styles.primary}
            data-testid="survey-submit"
            disabled={pending}
            type="submit"
          >
            {pending ? t("field.submitting") : t("field.submitForm")}
          </button>
        </div>
      )}
    </form>
  );
}

/** The code the level above this one holds, so a cascade can narrow its list. */
function parentCodeOf(question: SurveyQuestionView, answers: AnswerState): string | null {
  const parent = question.catalog?.parentQuestionCode ?? null;
  if (parent === null) return null;
  const answer = answers[parent];
  if (answer === undefined || answer.kind !== "text") return null;
  return answer.value.trim() === "" ? null : answer.value.trim();
}

/**
 * The characters a technician typed into a question that could not read them (matrix defect D2).
 *
 * A question with a parsed answer is not here: the answer *is* the record, and storing the keystrokes
 * beside it would be a second version of the same figure. What is here is exactly what the review
 * reports as `expected_number` — the text that would otherwise be lost on save.
 */
function unreadableTexts(
  state: FormState,
  questions: ReadonlyArray<SurveyQuestionView>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [code, raw] of Object.entries(state.raw)) {
    if (raw.trim() === "") continue;
    if (state.answers[code] !== undefined) continue;
    if (!questions.some((question) => question.code === code)) continue;
    out[code] = raw.slice(0, 200);
  }
  return out;
}

function toPayload(answers: AnswerState, questions: ReadonlyArray<SurveyQuestionView>) {
  const known = new Set(questions.map((question) => question.code));
  /*
   * `reserved` no es un valor y no se envía. Es lo que el servidor devolvió para decir *hay
   * respuesta y no la puedes leer* (TD-183); mandarlo de vuelta sería que el formulario propusiera
   * como respuesta una marca de lectura. El esquema del límite lo rechazaría —no admite esa
   * variante— y el rechazo llegaría como un fallo de guardado sin explicación.
   */
  return Object.fromEntries(
    Object.entries(answers).filter(
      ([code, answer]) => known.has(code) && answer.kind !== "reserved",
    ),
  ) as Record<string, AnswerView>;
}

function QuestionField({
  question,
  questions,
  answer,
  raw,
  issue,
  applicable,
  disabled,
  locale,
  territory,
  territoryParentCode,
  today,
  onChange,
  t,
}: {
  question: SurveyQuestionView;
  questions: ReadonlyArray<SurveyQuestionView>;
  answer: AnswerView | undefined;
  raw: string | undefined;
  issue: ResolvedIssue | undefined;
  applicable: boolean;
  disabled: boolean;
  locale: Locale;
  territory: ReturnType<typeof territoryIndexOf>;
  territoryParentCode: string | null;
  /** The project's civil date, from the server. See `SurveyForm`'s prop of the same name. */
  today: string;
  onChange: (code: string, value: AnswerView | undefined, raw?: string) => void;
  t: Translator;
}) {
  const id = `q-${question.code}`;
  const helpId = question.helpText ? `${id}-help` : undefined;
  const errorId = issue ? `${id}-error` : undefined;
  const unitId = question.constraints?.unit ? `${id}-unit` : undefined;
  const noteId = applicable ? undefined : `${id}-note`;
  // All announced with the control, so a screen reader hears the help, the unit and the failure.
  const describedBy = [helpId, unitId, noteId, errorId].filter(Boolean).join(" ") || undefined;

  // A group of radios or checkboxes is named by a `<legend>`; a single input is named by its own
  // `<label>`. Using a fieldset for both leaves the text, number and date controls with no
  // accessible name at all — the legend names the group, never the control inside it.
  const isGroup = isChoiceQuestion(question.type) || question.type === "BOOLEAN";

  const prompt = (
    <>
      {question.prompt}
      {question.required ? (
        // Not colour alone: the word is the signal, and it is part of the accessible name.
        <span className={styles.required}> ({t("common.required").toLowerCase()})</span>
      ) : null}
    </>
  );

  const body = (
    <>
      {question.helpText ? (
        <p className={styles.help} id={helpId}>
          {question.helpText}
        </p>
      ) : null}
      {applicable ? null : (
        <p className={styles.help} id={noteId}>
          {t("field.territory.notApplicable")}
        </p>
      )}
      {/*
       * Contestada, y quien lee no puede ver el valor (TD-183, ADR-056).
       *
       * Antes no se decía nada: la respuesta no llegaba en el mapa y el control salía vacío, así que
       * un revisor sin `pii.read` leía la ficha como si al hogar no le hubieran preguntado el
       * nombre. Decirlo no amplía nada — el valor sigue siendo ilegible y la política no cambia —,
       * sólo deja de afirmar una ausencia que no existe.
       */}
      {answer?.kind === "reserved" ? (
        <p className={styles.help}>{t("field.answer.reserved")}</p>
      ) : null}

      <QuestionControl
        answer={answer}
        describedBy={describedBy}
        disabled={disabled || isInactiveQuestionLocked(question, applicable)}
        id={id}
        invalid={issue !== undefined}
        locale={locale}
        onChange={onChange}
        question={question}
        questions={questions}
        raw={raw}
        t={t}
        territory={territory}
        territoryParentCode={territoryParentCode}
        today={today}
      />

      {question.constraints?.unit ? (
        <p className={styles.unit} id={unitId}>
          {question.constraints.unit}
        </p>
      ) : null}

      {issue ? (
        <p className={styles.fieldError} id={errorId}>
          {issue.message}
        </p>
      ) : null}
    </>
  );

  return (
    <li
      className={`${styles.question} ${applicable ? "" : styles.questionInactive}`}
      /*
       * Dos mitades de un par caben una al lado de otra cuando hay sitio, y se apilan cuando no.
       *
       * Es un atributo y una regla de CSS, no una excepción en el renderizador: la lista sigue
       * siendo una lista de preguntas en el orden de la hoja, y X e Y siguen siendo dos preguntas
       * con sus dos códigos, sus dos columnas en la exportación y sus dos respuestas.
       */
      data-paired={question.constraints?.pairedWithQuestionCode == null ? undefined : "true"}
      data-question={question.code}
    >
      {isGroup ? (
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>{prompt}</legend>
          {body}
        </fieldset>
      ) : (
        <div className={styles.fieldset}>
          <label className={styles.legend} htmlFor={id}>
            {prompt}
          </label>
          {body}
        </div>
      )}
    </li>
  );
}

function QuestionControl({
  question,
  questions,
  answer,
  raw,
  id,
  describedBy,
  invalid,
  disabled,
  locale,
  territory,
  territoryParentCode,
  today,
  onChange,
  t,
}: {
  question: SurveyQuestionView;
  questions: ReadonlyArray<SurveyQuestionView>;
  answer: AnswerView | undefined;
  raw: string | undefined;
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
  disabled: boolean;
  locale: Locale;
  territory: ReturnType<typeof territoryIndexOf>;
  territoryParentCode: string | null;
  /** The project's civil date, from the server. See `SurveyForm`'s prop of the same name. */
  today: string;
  onChange: (code: string, value: AnswerView | undefined, raw?: string) => void;
  t: Translator;
}) {
  const common = {
    id,
    "aria-describedby": describedBy,
    "aria-invalid": invalid || undefined,
    "aria-required": question.required || undefined,
    disabled,
    className: styles.control,
  } as const;

  const catalog = question.catalog ?? null;
  if (catalog !== null && catalog.kind !== "country" && territory !== null) {
    const parentPrompt =
      catalog.parentQuestionCode === null
        ? null
        : (questions.find((entry) => entry.code === catalog.parentQuestionCode)?.prompt ??
          catalog.parentQuestionCode);
    return (
      <TerritorySelect
        describedBy={describedBy}
        disabled={disabled}
        id={id}
        index={territory}
        invalid={invalid}
        kind={catalog.kind}
        onChange={(code) =>
          onChange(question.code, code === "" ? undefined : { kind: "text", value: code })
        }
        parentCode={territoryParentCode}
        parentPrompt={parentPrompt}
        required={question.required}
        t={t}
        value={answer?.kind === "text" ? answer.value : ""}
      />
    );
  }

  switch (question.type) {
    case "LONG_TEXT":
      return (
        <textarea
          {...common}
          className={`${styles.control} ${styles.textarea}`}
          /*
           * The same ceiling the review and the server apply, which is what makes it a ceiling.
           * Without the default a 5 000-character paragraph was typed without obstacle and then
           * refused with *«Revisa el formulario»* and no explanation (matrix defect D16); the
           * number is the domain's, not this component's (`review.ts`, `DEFAULT_MAX_LENGTH`).
           */
          maxLength={question.constraints?.maxLength ?? DEFAULT_MAX_LENGTH.LONG_TEXT}
          onChange={(event) => onChange(question.code, { kind: "text", value: event.target.value })}
          rows={4}
          value={answer?.kind === "text" ? answer.value : ""}
        />
      );

    case "SHORT_TEXT": {
      const format = question.constraints?.format ?? "plain";
      return (
        <input
          {...common}
          /*
           * An identifier is digits a person reads back, not a number: a numeric keypad helps and
           * `type="number"` would strip the leading zero that makes it findable.
           *
           * A telephone is **not** the same keypad. The validator admits `+`, parentheses, hyphens
           * and spaces (`PHONE_SHAPE`), and a pure-numeric keypad cannot type any of them: a
           * technician asked for `+593 (07) 260 1234` had to abandon the form of the number the
           * household dictated (matrix defect D8). `tel` brings up the keypad *with* those keys.
           */
          inputMode={format === "identifier" ? "numeric" : format === "phone" ? "tel" : undefined}
          maxLength={question.constraints?.maxLength ?? DEFAULT_MAX_LENGTH.SHORT_TEXT}
          onChange={(event) => onChange(question.code, { kind: "text", value: event.target.value })}
          type="text"
          value={answer?.kind === "text" ? answer.value : ""}
        />
      );
    }

    case "INTEGER":
    case "DECIMAL": {
      /*
       * `type="text"` on purpose. A `type="number"` input hands back an empty string for anything
       * it dislikes, so `2,5` typed into a whole-number question vanished as it was typed and the
       * person was asked to correct a field that was now blank. Here the keystrokes stay, the
       * review says what is wrong with them, and `inputMode` still brings up the right keypad.
       */
      const shown = raw ?? (answer?.kind === "number" ? formatNumber(answer.value, locale) : "");
      return (
        <input
          {...common}
          inputMode={question.type === "INTEGER" ? "numeric" : "decimal"}
          onChange={(event) => {
            const text = event.target.value;
            const parsed = parseNumber(text);
            if (parsed.kind === "blank") return onChange(question.code, undefined);
            if (parsed.kind === "unparseable") {
              return onChange(question.code, undefined, text);
            }
            onChange(question.code, { kind: "number", value: parsed.value as number }, text);
          }}
          type="text"
          value={shown}
        />
      );
    }

    case "DATE":
      return (
        <input
          {...common}
          max={
            question.constraints?.maxDateIsToday
              ? today
              : (question.constraints?.maxDate ?? undefined)
          }
          min={question.constraints?.minDate ?? undefined}
          onChange={(event) =>
            onChange(
              question.code,
              event.target.value === "" ? undefined : { kind: "date", value: event.target.value },
            )
          }
          type="date"
          value={answer?.kind === "date" ? answer.value : ""}
        />
      );

    case "BOOLEAN":
      return (
        <div
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          aria-required={question.required || undefined}
          className={styles.choices}
          role="radiogroup"
        >
          {[
            { value: true, label: t("common.yes") },
            { value: false, label: t("common.no") },
          ].map((option) => (
            <label className={styles.choice} key={String(option.value)}>
              <input
                checked={answer?.kind === "boolean" && answer.value === option.value}
                disabled={disabled}
                name={id}
                onChange={() => onChange(question.code, { kind: "boolean", value: option.value })}
                type="radio"
              />
              {option.label}
            </label>
          ))}
        </div>
      );

    case "SINGLE_CHOICE":
      return (
        <div
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          aria-required={question.required || undefined}
          className={styles.choices}
          role="radiogroup"
        >
          {question.options.map((option) => (
            <label className={styles.choice} key={option.id}>
              <input
                checked={answer?.kind === "option" && answer.optionCode === option.code}
                disabled={disabled}
                name={id}
                onChange={() =>
                  onChange(question.code, { kind: "option", optionCode: option.code })
                }
                type="radio"
              />
              {option.label}
            </label>
          ))}
        </div>
      );

    case "MULTI_CHOICE": {
      const selected = answer?.kind === "options" ? answer.optionCodes : [];
      return (
        /*
         * `role="group"` and the same three attributes the single controls carry. A checkbox list
         * used to be a bare `<div>`: a reader heard the options and neither the help text, nor
         * that an answer was required, nor that the one given was wrong (matrix defects D5, D6).
         */
        <div
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          aria-required={question.required || undefined}
          className={styles.choices}
          role="group"
        >
          {question.options.map((option) => (
            <label className={styles.choice} key={option.id}>
              <input
                checked={selected.includes(option.code)}
                disabled={disabled}
                onChange={() => {
                  const next = toggleMultiChoiceOption(
                    selected,
                    option.code,
                    question.constraints?.exclusiveOptionCodes,
                  );
                  onChange(question.code, { kind: "options", optionCodes: next });
                }}
                type="checkbox"
              />
              {option.label}
            </label>
          ))}
        </div>
      );
    }
  }
}

/** Exported for the capture tests: whether a question has an answer worth counting. */
export { hasAnswer };
