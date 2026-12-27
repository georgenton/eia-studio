import type { PackQuestion, WireAnswer } from "@eia/field-sync-contract";
import {
  DEFAULT_MAX_LENGTH,
  incompatibleTerritorialAnswers,
  isApplicable,
  isInactiveQuestionLocked,
  holdsSketchAnchor,
  SKETCH_SECTION,
  toggleMultiChoiceOption,
  type ReviewableQuestion,
  type TerritoryIndex,
} from "@eia/domain/mobile";
import * as Crypto from "expo-crypto";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from "react-native";

import { CatalogField } from "../components/catalog-field";
import { SketchAttachment } from "../components/sketch-attachment";
import { DateField } from "../components/date-field";
import { reviewAnswers, toReviewableQuestion, type ReviewedIssue } from "../core/answers";
import { looseCopy } from "../core/loose-copy";
import { fieldToday } from "../core/field-day";
import { parseWrittenNumber } from "../core/numbers";
import { localizedSections, type LocalizedQuestion } from "../core/localized-question";
import { parentCodeOf, territoryIndexOf } from "../core/territory";
import { surveyDraftCommand, surveySubmitCommand } from "../core/commands";
import { fieldConfig } from "../config";
import { useLocaleState, useT } from "../i18n";
import {
  bumpDeviceRevision,
  enqueue,
  markSurveyDraftQueued,
  readAnswerEntries,
  saveAnswer,
  setSurveyState,
  surveyDraftNeedsQueueing,
} from "../db/repo";
import { isLocallyEditable } from "../core/survey-state";
import { useField } from "../store";
import { theme } from "../theme";
import { Body, Button, Caption, Card, Chip, Heading, Label, Notice, Screen, Title } from "../ui";

/**
 * The questionnaire, rendered from the downloaded version and validated with the server's rules.
 *
 * ## What the November field test changed here
 *
 * A technician filled the official affectations sheet — seventy-nine questions — as one unbroken
 * scroll, typed dates into a plain line, and could not find out why a submit did not go through.
 * So: the sheet is walked **one apartado at a time** with its position on screen, a date is tapped
 * on a calendar, a number keeps what was typed when it cannot be read as one, and a refused submit
 * opens the list of everything that needs attention, each entry a control that jumps to the
 * question it names.
 *
 * ## Two buttons, two different promises
 *
 * *Guardar borrador* means **this device will not lose it**: every answer is already in the
 * encrypted local database as it is typed, and the draft survives the app being killed.
 *
 * *Enviar en el dispositivo* means **the technician is finished**. It runs the domain's own
 * review — the same rules the server runs — freezes the answers and queues the submit. It does
 * *not* mean the server has it, and the screen never says it does.
 */
export function SurveyScreen({
  assignmentId,
  onBack,
}: {
  assignmentId: string;
  onBack: () => void;
}) {
  const t = useT();
  const { locale } = useLocaleState();
  const { db, packForAssignment, workPack, assignments, refresh } = useField();
  const assignment = assignments.find((row) => row.id === assignmentId);
  /*
   * The questionnaire of **this** assignment, not «the» questionnaire (migración 0065). A project
   * can run one campaign per delivered sheet, and filling in precio comercial against the
   * afectaciones form would store answers to questions nobody was asked.
   */
  const pack = packForAssignment(assignmentId);
  const [answers, setAnswers] = useState<Record<string, WireAnswer>>({});
  /**
   * What the technician **typed**, for the questions where the characters and the answer differ.
   *
   * It is also in the encrypted local database now, and that is the audited defect this fixes.
   * It used to live only here, while `saveAnswer` persisted the *interpreted* answer — so closing
   * the sheet and reopening it read back the reading and not the writing. `"1,23.5"` and `"-"`,
   * neither of which `parseWrittenNumber` can read, came back **blank**; `"15,"` came back `"15"`.
   * The first two take away the correction the person was about to make, and the third silently
   * changes what they wrote into something else.
   */
  const [raw, setRaw] = useState<Record<string, string>>({});
  const [reviewing, setReviewing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [sectionIndex, setSectionIndex] = useState(0);
  const [focusCode, setFocusCode] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView | null>(null);
  const offsets = useRef<Record<string, number>>({});

  const surveyId = assignment?.localSurveyId ?? null;
  const questions = useMemo(() => pack?.campaign.surveyVersion.questions ?? [], [pack]);
  const editable = assignment ? isLocallyEditable(assignment.surveyState) : false;

  const territory = useMemo(() => territoryIndexOf(workPack), [workPack]);

  const reviewable = useMemo<ReadonlyArray<ReviewableQuestion>>(
    () => questions.map(toReviewableQuestion),
    [questions],
  );
  const sections = useMemo(() => localizedSections(questions, locale), [questions, locale]);

  useEffect(() => {
    if (!db || !surveyId) return;
    void readAnswerEntries(db, surveyId).then((stored) => {
      setAnswers(stored.answers);
      // Restored exactly as typed, trailing separator and lone minus sign included. The warning
      // beside such a question therefore reappears on reopen, which is the point of keeping it.
      setRaw(stored.editTexts);
      setLoaded(true);
    });
  }, [db, surveyId]);

  /*
   * Recomputed as answers change once the technician has asked to send, so corrections visibly
   * clear the list. Derived rather than stored: a list of problems held in state is a list that
   * can disagree with the answers it describes.
   */
  const issues = useMemo<ReadonlyArray<ReviewedIssue>>(() => {
    const found = reviewAnswers(questions, answers, raw, t, territory, locale);
    /*
     * Everything after a refused submit; **text that is not a number, always**.
     *
     * Unreadable text is a fact about what is on the screen, so it is shown the moment it is read
     * back — now that `raw` is restored from the database, that includes a reopen hours later.
     * Showing the rest unasked would be different: telling somebody halfway through a
     * seventy-nine-question sheet about every answer they have not reached yet is noise, which is
     * why the full list waits for *Enviar*.
     */
    return reviewing ? found : found.filter((entry) => entry.code === "expected_number");
  }, [reviewing, questions, answers, raw, t, territory, locale]);

  // Plain function rather than `useCallback`: the React Compiler memoizes it, and a manual
  // dependency list here fights it for no benefit.
  const setAnswer = async (question: PackQuestion, answer: WireAnswer, rawText?: string) => {
    if (!db || !surveyId) return;
    setAnswers((current) => ({ ...current, [question.code]: answer }));
    setRaw((current) => {
      const next = { ...current };
      if (rawText === undefined) delete next[question.code];
      else next[question.code] = rawText;
      return next;
    });
    // Written as it is typed, **with the characters**. A draft that only exists in React state is
    // a draft that a phone call, a battery, or the OS reclaiming memory can take away.
    await saveAnswer(db, surveyId, question.code, answer, rawText ?? null);

    /*
     * Changing a province is said out loud, at the moment it is changed (matrix defect D4).
     *
     * The canton underneath is **not** rewritten — the technician chose it and only they may
     * choose again — but until now nothing was said either: the sheet simply carried a canton that
     * does not belong to the province above it until *Enviar* refused the whole thing. The copy
     * for this (`field.territory.cleared`) had been written and wired to nothing, and so had the
     * function that finds the dangling answers.
     */
    if (question.catalog && territory) {
      const next = new Map(toMap({ ...answers, [question.code]: answer }));
      const dangling = incompatibleTerritorialAnswers(reviewable, next, territory.lookup);
      const child = dangling
        .map((code) => questions.find((entry) => entry.code === code)?.prompt ?? code)
        .join(", ");
      if (child !== "") {
        setMessage(t("field.territory.cleared", { parent: question.prompt, child }));
      }
    }
  };

  /*
   * Two different absences, and they must not share one sentence.
   *
   * The assignment exists and names a questionnaire this device does not hold: a *recoverable*
   * state with an action — synchronise. It is deliberately not "open the first sheet instead",
   * which is what the device used to do, and which recorded answers against a form nobody asked.
   */
  if (assignment && !pack) {
    return (
      <Screen>
        <ScrollView contentContainerStyle={styles.content}>
          <Title>{t("mobile.surveyDefinitionMissing")}</Title>
          <Body muted>{t("mobile.surveyDefinitionMissingBody")}</Body>
          <Button label={t("common.back")} onPress={onBack} tone="secondary" />
        </ScrollView>
      </Screen>
    );
  }

  if (!assignment || !pack || !surveyId) {
    return (
      <Screen>
        <ScrollView contentContainerStyle={styles.content}>
          <Title>{t("mobile.surveyUnavailable")}</Title>
          <Body muted>{t("mobile.surveyUnavailableBody")}</Body>
          <Button label={t("common.back")} onPress={onBack} tone="secondary" />
        </ScrollView>
      </Screen>
    );
  }

  const saveDraft = async () => {
    if (!db) return;
    /*
     * ## Pressing *Guardar* without editing must deliver nothing
     *
     * This used to enqueue a command unconditionally — the opposite of what `core/media.ts` does
     * for a photograph, which asks `pendingCommandExists` first. Four presses produced four
     * identical deliveries of the same answers: harmless to the data, because the server replays
     * its receipt, and ruinous to a count a technician is asked to trust. It is also a count that
     * goes **up** when somebody is being careful.
     *
     * Everything is already saved either way; what the guard decides is whether there is anything
     * new to *deliver*.
     */
    if (!(await surveyDraftNeedsQueueing(db, surveyId))) {
      // Said rather than silently ignored: a button that does nothing and reports nothing is a
      // button a technician presses again. The copy is local for the reason `core/loose-copy.ts`
      // records — the shared catalogue belongs to another branch of this wave.
      setMessage(looseCopy(locale).nothingToSave);
      return;
    }
    const revision = await bumpDeviceRevision(db, surveyId);
    await setSurveyState(db, surveyId, "DRAFT");
    await enqueue(db, {
      entityKind: "survey",
      entityLocalId: surveyId,
      command: surveyDraftCommand(
        {
          appVersion: fieldConfig().appVersion,
          deviceRevision: revision,
          occurredAt: new Date(),
          newId: () => Crypto.randomUUID(),
        },
        {
          assignmentId: assignment.id,
          visitId: assignment.openVisitId,
          surveyVersionId: pack.campaign.surveyVersion.id,
          answers,
        },
      ),
    });
    // The watermark the guard above measures "since" against.
    await markSurveyDraftQueued(db, surveyId);
    setMessage(t("mobile.draftSaved"));
    await refresh();
  };

  const submitLocally = async () => {
    if (!db) return;
    setReviewing(true);
    const found = reviewAnswers(questions, answers, raw, t, territory, locale);
    if (found.length > 0) {
      setMessage(null);
      return;
    }
    const revision = await bumpDeviceRevision(db, surveyId);
    await setSurveyState(db, surveyId, "READY_TO_SYNC");
    await enqueue(db, {
      entityKind: "survey",
      entityLocalId: surveyId,
      command: surveySubmitCommand(
        {
          appVersion: fieldConfig().appVersion,
          deviceRevision: revision,
          occurredAt: new Date(),
          newId: () => Crypto.randomUUID(),
        },
        {
          assignmentId: assignment.id,
          visitId: assignment.openVisitId,
          surveyVersionId: pack.campaign.surveyVersion.id,
          answers,
        },
      ),
    });
    setMessage(t("mobile.submittedOnDevice"));
    await refresh();
  };

  /** Take the technician to a question: its apartado, then its place on the screen. */
  const goToQuestion = (code: string) => {
    const index = sections.findIndex((group) =>
      group.questions.some((question) => question.code === code),
    );
    if (index >= 0) setSectionIndex(index);
    setFocusCode(code);
    /*
     * The layout of that apartado has not happened yet, so the offset is read after it does — and
     * it is **looked for again** if it is not there yet (matrix defect D19).
     *
     * A single `setTimeout(120)` was a guess about how long a phone takes to lay out a screen, and
     * when the guess was wrong — a long apartado, a slow device, a cold start — nothing happened
     * at all: the technician tapped a problem in the summary and the list simply did not move. Ten
     * tries of 60 ms is six hundred milliseconds of patience; if the offset never appears the
     * apartado has still changed and the question is still highlighted, which is the part that
     * matters most.
     */
    let attempts = 0;
    const seek = () => {
      const offset = offsets.current[code];
      if (offset !== undefined) {
        scrollRef.current?.scrollTo({ y: Math.max(offset - 80, 0), animated: true });
        return;
      }
      attempts += 1;
      if (attempts < 10) setTimeout(seek, 60);
    };
    setTimeout(seek, 60);
  };

  const current = sections[Math.min(sectionIndex, Math.max(sections.length - 1, 0))];
  const issuesBySection = sections.map(
    (group) =>
      issues.filter((issue) => group.questions.some((q) => q.code === issue.questionCode)).length,
  );

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        ref={scrollRef}
      >
        <View style={styles.header}>
          <Label>{pack.campaign.name}</Label>
          <Title>{pack.campaign.surveyVersion.templateName}</Title>
          <View style={styles.headerFacts}>
            <Chip text={`${t("common.version")} ${pack.campaign.surveyVersion.versionLabel}`} />
            <Chip text={`${t("mobile.parcel")} ${assignment.parcelCode}`} />
            <Chip text={t("field.questionCount", { count: questions.length })} />
          </View>
        </View>

        {!editable ? <Notice text={t("mobile.readOnlyNotice")} tone="warn" /> : null}
        {message ? <Notice text={message} tone="ok" /> : null}

        {reviewing && issues.length > 0 ? (
          <Card>
            <Heading>
              {issues.length === 1
                ? t("field.review.one")
                : t("field.review.many", { count: issues.length })}
            </Heading>
            <Body muted>{t("field.review.lead")}</Body>
            <View style={styles.issueList}>
              {issues.map((issue) => (
                <Pressable
                  accessibilityHint={t("field.review.goTo")}
                  accessibilityRole="button"
                  key={`${issue.questionCode}:${issue.code}`}
                  onPress={() => goToQuestion(issue.questionCode)}
                  style={styles.issue}
                >
                  <Body>{issue.prompt}</Body>
                  <Caption tone="crit">{issue.message}</Caption>
                </Pressable>
              ))}
            </View>
            {/*
             * Which apartados have problems, and not only this one (matrix defect D12).
             *
             * The counts were already computed for every section and only the current one was
             * printed, so a technician standing on a clean section saw a summary of N problems
             * with nothing on screen to look at and no way to tell where they were. Each entry
             * jumps to its section, which is the same movement the list above makes.
             */}
            {issuesBySection.filter((count) => count > 0).length > 1 ? (
              <View style={styles.sectionIssues}>
                <Label>{t("field.sections.index")}</Label>
                {sections.map((group, index) =>
                  (issuesBySection[index] ?? 0) === 0 ? null : (
                    <Pressable
                      accessibilityHint={t("field.review.goTo")}
                      accessibilityRole="button"
                      key={group.section ?? `#${index}`}
                      onPress={() => {
                        const first = group.questions.find((question) =>
                          issues.some((issue) => issue.questionCode === question.code),
                        );
                        if (first) goToQuestion(first.code);
                      }}
                      style={styles.issue}
                    >
                      <Body>{group.section ?? t("field.sections.ungrouped")}</Body>
                      <Caption tone="crit">
                        {t("field.sections.withIssues", { count: issuesBySection[index] ?? 0 })}
                      </Caption>
                    </Pressable>
                  ),
                )}
              </View>
            ) : null}
          </Card>
        ) : null}

        {loaded && current ? (
          <>
            <View style={styles.sectionBar}>
              <Label>
                {t("field.sections.position", {
                  current: sectionIndex + 1,
                  total: sections.length,
                })}
              </Label>
              <Heading>{current.section ?? t("field.sections.ungrouped")}</Heading>
              {issuesBySection[sectionIndex] ? (
                <Label>
                  {t("field.sections.withIssues", { count: issuesBySection[sectionIndex] ?? 0 })}
                </Label>
              ) : null}
            </View>

            {current.questions.map((localized) => {
              const question = questions.find((entry) => entry.code === localized.code)!;
              const definition = reviewable.find((entry) => entry.code === localized.code);
              const applicable =
                definition === undefined || isApplicable(definition, toMap(answers));
              return (
                <View
                  key={question.code}
                  onLayout={(event) => {
                    offsets.current[question.code] = event.nativeEvent.layout.y;
                  }}
                >
                  {/*
                      El propietario de la cartografía, **ofrecido** a la pregunta que de verdad
                      lo pide (ADR-064).
                      Ofrecido y no puesto. El servidor resolvió a qué códigos puede ofrecerse
                      contra la definición publicada, así que la pantalla no adivina por el
                      enunciado; y sólo aparece mientras la casilla está vacía, porque rellenar
                      encima de lo que el técnico ya escribió sería sobrescribir una respuesta.
                      Pulsarlo es el acto del técnico en la puerta: a partir de ahí la respuesta
                      es suya, se corrige como cualquier otra, y la referencia original sigue
                      intacta en el estudio.
                  */}
                  {assignment?.ownerReference != null &&
                  assignment.ownerReference.value !== null &&
                  assignment.ownerReference.suggestsQuestionCodes.includes(question.code) &&
                  editable &&
                  applicable &&
                  answers[question.code] === undefined ? (
                    <View style={styles.ownerOffer}>
                      <Label>{t("mobile.ownerReference")}</Label>
                      <Body>{assignment.ownerReference.value}</Body>
                      <Button
                        label={t("mobile.ownerReferenceUse")}
                        onPress={() => {
                          const suggested = assignment.ownerReference?.value;
                          if (suggested === undefined || suggested === null) return;
                          void setAnswer(question, { kind: "text", value: suggested }, suggested);
                        }}
                        tone="secondary"
                      />
                      <Body muted>{t("mobile.ownerReferenceNote")}</Body>
                    </View>
                  ) : null}
                  <QuestionField
                    answer={answers[question.code]}
                    applicable={applicable}
                    editable={editable}
                    focused={focusCode === question.code}
                    issue={issues.find((entry) => entry.questionCode === question.code)}
                    locale={locale}
                    localized={localized}
                    onChange={(value, rawText) => void setAnswer(question, value, rawText)}
                    prompts={questions}
                    question={question}
                    raw={raw[question.code]}
                    territory={territory}
                    territoryParent={parentCodeOf(question, answers)}
                  />
                </View>
              );
            })}

            {holdsSketchAnchor(current.questions) && assignment && db ? (
              /*
               * El croquis **después** del apartado al que pertenece la pregunta de actividad
               * económica, con su propio encabezado, y en la misma pantalla: quien está llenando la
               * ficha lo adjunta donde lo lee. No es un apartado de la definición — un apartado
               * viaja en las preguntas (ADR-037) y el croquis no es una pregunta —, así que su
               * posición se deriva con `sketchAfterSectionOf`, el mismo cálculo que hace la web.
               * Si una versión futura retira esa pregunta, el bloque deja de aparecer en vez de
               * aparecer donde no toca.
               */
              <SketchAttachment
                assignmentId={assignment.id}
                db={db}
                editable={editable}
                onChanged={() => void refresh()}
                section={SKETCH_SECTION}
                visitServerId={assignment.openVisitId ?? null}
              />
            ) : null}

            <View style={styles.sectionNav}>
              <Button
                disabled={sectionIndex === 0}
                label={t("field.sections.previous")}
                onPress={() => {
                  setSectionIndex((index) => Math.max(index - 1, 0));
                  scrollRef.current?.scrollTo({ y: 0, animated: true });
                }}
                tone="secondary"
              />
              <Button
                disabled={sectionIndex >= sections.length - 1}
                label={t("field.sections.next")}
                onPress={() => {
                  setSectionIndex((index) => Math.min(index + 1, sections.length - 1));
                  scrollRef.current?.scrollTo({ y: 0, animated: true });
                }}
                tone="secondary"
              />
            </View>
          </>
        ) : null}

        {editable ? (
          <View style={styles.actions}>
            <Button
              label={t("mobile.saveDraft")}
              /*
               * A failure is said out loud (matrix defect D13).
               *
               * `void saveDraft()` discarded the rejection of a promise that writes to SQLite and
               * to the outbox: a draft that could not be stored — a disk full, a database locked
               * by a sync in flight — left the button looking as though it had worked, and the
               * technician learned otherwise after closing the sheet. The error text is bounded
               * operational copy; nothing of the answers reaches it.
               */
              onPress={() => {
                void saveDraft().catch(() => setMessage(t("mobile.draftSaveFailed")));
              }}
              tone="secondary"
            />
            <Button
              hint={t("mobile.submitOnDevice")}
              label={t("mobile.submitOnDevice")}
              onPress={() => void submitLocally()}
            />
          </View>
        ) : null}
        <Button label={t("common.back")} onPress={onBack} tone="secondary" />
      </ScrollView>
    </Screen>
  );
}

function toMap(answers: Record<string, WireAnswer>) {
  return new Map(Object.entries(answers));
}

/**
 * One question, exported so the loose-capture screen renders the **same** control.
 *
 * Exported rather than copied: this is where every answer this product has collected was typed —
 * the date calendar, the catalogue picker, the number that keeps what was written when it cannot
 * be read. A second renderer would be a second set of rules about what an answer is, and the two
 * would disagree the first time one of them was corrected.
 */
export function QuestionField({
  question,
  prompts,
  localized,
  answer,
  raw,
  issue,
  applicable,
  focused,
  editable,
  locale,
  territory,
  territoryParent,
  onChange,
}: {
  question: PackQuestion;
  prompts: ReadonlyArray<PackQuestion>;
  localized: LocalizedQuestion;
  answer: WireAnswer | undefined;
  raw: string | undefined;
  issue: ReviewedIssue | undefined;
  applicable: boolean;
  focused: boolean;
  editable: boolean;
  locale: string;
  territory: TerritoryIndex | null;
  territoryParent: string | null;
  onChange: (answer: WireAnswer, raw?: string) => void;
}) {
  const t = useT();
  return (
    <Card>
      <View style={[focused ? styles.focused : null, applicable ? null : styles.inactive]}>
        <Heading>
          {localized.prompt}
          {question.required ? " *" : ""}
        </Heading>
        {localized.helpText ? <Body muted>{localized.helpText}</Body> : null}
        {applicable ? null : <Caption>{t("field.territory.notApplicable")}</Caption>}
        {renderControl({
          question,
          prompts,
          localized,
          answer,
          raw,
          // Existing definitions stay editable. Only a new, explicit rule locks the control;
          // its stored answer remains visible and becomes editable again when it applies.
          editable: editable && !isInactiveQuestionLocked(question, applicable),
          locale,
          territory,
          territoryParent,
          onChange,
        })}
        {question.constraints?.unit ? <Caption>{question.constraints.unit}</Caption> : null}
        {issue ? <Notice text={issue.message} tone="crit" /> : null}
      </View>
    </Card>
  );
}

function renderControl({
  question,
  prompts,
  localized,
  answer,
  raw,
  editable,
  locale,
  territory,
  territoryParent,
  onChange,
}: {
  question: PackQuestion;
  prompts: ReadonlyArray<PackQuestion>;
  localized: LocalizedQuestion;
  answer: WireAnswer | undefined;
  raw: string | undefined;
  editable: boolean;
  locale: string;
  territory: TerritoryIndex | null;
  territoryParent: string | null;
  onChange: (answer: WireAnswer, raw?: string) => void;
}) {
  const catalog = question.catalog ?? null;
  if (catalog && catalog.kind !== "country") {
    const parentPrompt =
      catalog.parentQuestionCode === null
        ? null
        : (prompts.find((entry) => entry.code === catalog.parentQuestionCode)?.prompt ??
          catalog.parentQuestionCode);
    return (
      <CatalogField
        accessibilityLabel={localized.prompt}
        editable={editable}
        index={territory}
        kind={catalog.kind}
        onChange={(code) =>
          onChange(code === null ? { kind: "blank" } : { kind: "text", value: code })
        }
        parentCode={territoryParent}
        parentPrompt={parentPrompt}
        value={answer?.kind === "text" ? answer.value : ""}
      />
    );
  }

  switch (question.type) {
    case "BOOLEAN":
      return (
        <Switch
          accessibilityLabel={localized.prompt}
          disabled={!editable}
          onValueChange={(value) => onChange({ kind: "boolean", value })}
          value={answer?.kind === "boolean" ? answer.value : false}
        />
      );
    case "INTEGER":
    case "DECIMAL":
      /*
       * What was typed stays typed. The previous version turned anything it could not read into a
       * blank as the person wrote it, so `2,5` in a whole-number question erased itself and the
       * correction they were about to make had nothing left to correct.
       */
      return (
        <TextInput
          accessibilityLabel={localized.prompt}
          editable={editable}
          inputMode={question.type === "INTEGER" ? "numeric" : "decimal"}
          onChangeText={(text) => {
            const parsed = parseWrittenNumber(text);
            if (parsed.kind === "blank") return onChange({ kind: "blank" });
            if (parsed.kind === "unparseable") return onChange({ kind: "blank" }, text);
            onChange({ kind: "number", value: parsed.value }, text);
          }}
          style={styles.input}
          value={raw ?? (answer?.kind === "number" ? String(answer.value) : "")}
        />
      );
    case "SINGLE_CHOICE":
      return (
        <View style={styles.options}>
          {localized.options.map((option) => {
            const selected = answer?.kind === "option" && answer.optionCode === option.code;
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected, disabled: !editable }}
                disabled={!editable}
                key={option.code}
                /*
                 * Touching the chosen option again clears it (matrix defect D11).
                 *
                 * Until this the control could only ever *change* an answer, never withdraw one:
                 * a technician who tapped «Sí» on a question that turned out not to apply had no
                 * way back, while the catalogue and the date fields both offer one. A question
                 * nobody answered and a question answered wrongly are different facts, and the
                 * screen has to be able to say the first.
                 */
                onPress={() =>
                  onChange(
                    selected ? { kind: "blank" } : { kind: "option", optionCode: option.code },
                  )
                }
                style={[styles.option, selected ? styles.optionSelected : null]}
              >
                <Body>{option.label}</Body>
              </Pressable>
            );
          })}
        </View>
      );
    case "MULTI_CHOICE": {
      const chosen = answer?.kind === "options" ? answer.optionCodes : [];
      return (
        <View style={styles.options}>
          {localized.options.map((option) => {
            const selected = chosen.includes(option.code);
            return (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected, disabled: !editable }}
                disabled={!editable}
                key={option.code}
                onPress={() =>
                  onChange({
                    kind: "options",
                    optionCodes: toggleMultiChoiceOption(
                      chosen,
                      option.code,
                      question.constraints?.exclusiveOptionCodes,
                    ),
                  })
                }
                style={[styles.option, selected ? styles.optionSelected : null]}
              >
                <Body>{option.label}</Body>
              </Pressable>
            );
          })}
        </View>
      );
    }
    case "DATE":
      return (
        <DateField
          accessibilityLabel={localized.prompt}
          editable={editable}
          locale={locale}
          maxDate={
            question.constraints?.maxDateIsToday
              ? // The day **in the field**, not in UTC: after 19:00 in Ecuador the UTC calendar has
                // already turned over, and this bound would have offered tomorrow
                // (`core/field-day.ts`).
                fieldToday()
              : (question.constraints?.maxDate ?? null)
          }
          minDate={question.constraints?.minDate ?? null}
          onChange={(value) =>
            onChange(value === null ? { kind: "blank" } : { kind: "date", value })
          }
          value={answer?.kind === "date" ? answer.value : ""}
        />
      );
    default:
      return (
        <TextInput
          accessibilityLabel={localized.prompt}
          editable={editable}
          /*
           * A telephone is not an identifier. The validator admits `+`, parentheses, hyphens and
           * spaces, and Android's numeric keypad has none of those keys: a technician asked for
           * `+593 (07) 260 1234` could not type what the household dictated (matrix defect D8).
           */
          inputMode={
            question.constraints?.format === "identifier"
              ? "numeric"
              : question.constraints?.format === "phone"
                ? "tel"
                : "text"
          }
          /* The same ceiling the review applies, so a paragraph is stopped here and not after (D16). */
          maxLength={
            question.constraints?.maxLength ??
            (question.type === "LONG_TEXT"
              ? DEFAULT_MAX_LENGTH.LONG_TEXT
              : DEFAULT_MAX_LENGTH.SHORT_TEXT)
          }
          multiline={question.type === "LONG_TEXT"}
          onChangeText={(text) => onChange({ kind: "text", value: text })}
          style={[styles.input, question.type === "LONG_TEXT" ? styles.inputLong : null]}
          value={answer?.kind === "text" ? answer.value : ""}
        />
      );
  }
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.md },
  header: { gap: theme.space.xs },
  ownerOffer: { gap: theme.space.xs, paddingBottom: theme.space.sm },
  headerFacts: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.xs },
  sectionBar: { gap: 2, paddingTop: theme.space.sm },
  sectionNav: { flexDirection: "row", gap: theme.space.sm },
  actions: { gap: theme.space.sm, marginTop: theme.space.md },
  issueList: { gap: theme.space.xs, marginTop: theme.space.sm },
  sectionIssues: { gap: theme.space.xs, marginTop: theme.space.md },
  issue: {
    minHeight: theme.touch,
    justifyContent: "center",
    paddingVertical: theme.space.xs,
    paddingHorizontal: theme.space.sm,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: theme.radius,
  },
  focused: { borderLeftWidth: 3, borderLeftColor: theme.accent, paddingLeft: theme.space.sm },
  inactive: { opacity: 0.62 },
  input: {
    minHeight: theme.touch,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: theme.radius,
    backgroundColor: theme.surface,
    paddingHorizontal: theme.space.md,
    fontSize: theme.font.body,
    color: theme.ink,
  },
  inputLong: { minHeight: theme.touch * 2, textAlignVertical: "top", paddingTop: theme.space.sm },
  options: { gap: theme.space.sm },
  option: {
    minHeight: theme.touch,
    justifyContent: "center",
    paddingHorizontal: theme.space.md,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: theme.radius,
    backgroundColor: theme.surface,
  },
  optionSelected: { borderColor: theme.accent, backgroundColor: theme.accentSoft, borderWidth: 2 },
});
