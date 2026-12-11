import type { PackQuestion, WireAnswer } from "@eia/field-sync-contract";
import {
  buildTerritoryIndex,
  isApplicable,
  type ReviewableQuestion,
  type TerritoryIndex,
} from "@eia/domain/mobile";
import * as Crypto from "expo-crypto";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from "react-native";

import { CatalogField } from "../components/catalog-field";
import { DateField } from "../components/date-field";
import { reviewAnswers, toReviewableQuestion, type ReviewedIssue } from "../core/answers";
import { looseCopy } from "../core/loose-copy";
import { parseWrittenNumber } from "../core/numbers";
import { localizedSections, type LocalizedQuestion } from "../core/localized-question";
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
import { Body, Button, Card, Chip, Heading, Label, Notice, Screen, Title } from "../ui";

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
/**
 * The packed rows counted by territorial type.
 *
 * The catalogue's own artefact carries this breakdown; a pack carries the rows, so the phone
 * recounts them rather than being told a total it cannot check.
 */
function tally(rows: ReadonlyArray<{ readonly kind: string }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) out[row.kind] = (out[row.kind] ?? 0) + 1;
  return out;
}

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

  const territory = useMemo<TerritoryIndex | null>(() => {
    const catalogue = workPack?.catalogues?.territory ?? null;
    if (!catalogue) return null;
    // The pack carries the lists; the index is the domain's own reader of them.
    return buildTerritoryIndex({
      catalogue: "ec-dpa",
      edition: catalogue.edition,
      source: {
        publisher: catalogue.sourceLabel,
        dataset: catalogue.sourceLabel,
        portal: "https://www.datosabiertos.gob.ec",
        resourceUrl: "",
        retrievedOn: "1970-01-01",
        fileSha256: "0".repeat(64),
        fileName: "pack",
      },
      counts: {
        provinces: catalogue.provinces.length,
        cantons: catalogue.cantons.length,
        parishes: catalogue.parishes.length,
      },
      breakdown: {
        provinces: tally(catalogue.provinces),
        cantons: tally(catalogue.cantons),
        parishes: tally(catalogue.parishes),
      },
      provinces: [...catalogue.provinces],
      cantons: [...catalogue.cantons],
      parishes: [...catalogue.parishes],
    });
  }, [workPack]);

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
    const found = reviewAnswers(questions, answers, raw, t, territory);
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
  }, [reviewing, questions, answers, raw, t, territory]);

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
    const found = reviewAnswers(questions, answers, raw, t, territory);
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
    // The layout for that section has not happened yet; the offset is read after it does.
    setTimeout(() => {
      const offset = offsets.current[code];
      if (offset !== undefined)
        scrollRef.current?.scrollTo({ y: Math.max(offset - 80, 0), animated: true });
    }, 120);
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
                  <Label>{issue.message}</Label>
                </Pressable>
              ))}
            </View>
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
              onPress={() => void saveDraft()}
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

/** The code the level above this one holds, so a cascade can narrow its list. */
function parentCodeOf(question: PackQuestion, answers: Record<string, WireAnswer>): string | null {
  const parent = question.catalog?.parentQuestionCode ?? null;
  if (parent === null) return null;
  const answer = answers[parent];
  if (answer === undefined || answer.kind !== "text") return null;
  return answer.value.trim() === "" ? null : answer.value.trim();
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
        {applicable ? null : <Label>{t("field.territory.notApplicable")}</Label>}
        {renderControl({
          question,
          prompts,
          localized,
          answer,
          raw,
          editable: editable && applicable,
          locale,
          territory,
          territoryParent,
          onChange,
        })}
        {question.constraints?.unit ? <Label>{question.constraints.unit}</Label> : null}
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
                onPress={() => onChange({ kind: "option", optionCode: option.code })}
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
                    optionCodes: selected
                      ? chosen.filter((code) => code !== option.code)
                      : [...chosen, option.code],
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
              ? new Date().toISOString().slice(0, 10)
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
          inputMode={
            question.constraints?.format === "identifier" ||
            question.constraints?.format === "phone"
              ? "numeric"
              : "text"
          }
          maxLength={question.constraints?.maxLength ?? undefined}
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
  headerFacts: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.xs },
  sectionBar: { gap: 2, paddingTop: theme.space.sm },
  sectionNav: { flexDirection: "row", gap: theme.space.sm },
  actions: { gap: theme.space.sm, marginTop: theme.space.md },
  issueList: { gap: theme.space.xs, marginTop: theme.space.sm },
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
