import type { PackQuestion, WireAnswer } from "@eia/field-sync-contract";
import {
  isApplicable,
  type LooseCaptureStanding,
  type ReviewableQuestion,
} from "@eia/domain/mobile";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";

import { reviewAnswers, toReviewableQuestion, type ReviewedIssue } from "../core/answers";
import { looseCopy } from "../core/loose-copy";
import { looseSurveyFor } from "../core/loose-work";
import { readPhotographLocation } from "../core/photograph-location";
import type { LooseContextWire } from "../core/loose-commands";
import {
  attachLoosePhotograph,
  saveLooseAnswerNow,
  saveLooseContextNow,
  saveLooseDraft,
  submitLooseCapture,
} from "../core/loose-session";
import { localizedSections } from "../core/localized-question";
import { parentCodeOf, territoryIndexOf } from "../core/territory";
import {
  attachLooseMediaLocation,
  isLooseEditable,
  listLooseMedia,
  readLooseAnswers,
  readLooseCapture,
  readStandingOfCapture,
  type LooseCaptureRow,
  type LooseMediaRow,
} from "../db/loose-repo";
import { useLocaleState, useT } from "../i18n";
import { useField } from "../store";
import { theme } from "../theme";
import { Body, Button, Card, Chip, Heading, Label, Notice, Screen, Title } from "../ui";
import { QuestionField } from "./survey";

/**
 * An interview that has no predio: its folio, what the technician wrote, its answers, its photographs.
 *
 * ## What is the same as the ordinary sheet, and deliberately so
 *
 * The questionnaire is rendered by `QuestionField` — the very same control, imported rather than
 * copied — the answers are written **per keystroke**, *Guardar borrador* means *this device will
 * not lose it*, and a submit is refused while any typed figure cannot be read as a number. A
 * second set of rules about what an answer is would disagree with the first one the day either
 * was corrected.
 *
 * ## What is different
 *
 * There is no assignment, no visit and no parcel, and nothing here can invent one. The title is
 * the folio and the reference the technician typed — **never a person's name** — and the row has
 * nowhere to put a respondent even if a screen wanted one. Photographs attach to the folio.
 */
export function LooseCaptureScreen({
  captureId,
  onAttachToTemporary,
  onBack,
}: {
  captureId: string;
  onAttachToTemporary: (captureId: string) => void;
  onBack: () => void;
}) {
  const t = useT();
  const { locale } = useLocaleState();
  const copy = looseCopy(locale);
  const { db, workPack, refresh } = useField();

  const [capture, setCapture] = useState<LooseCaptureRow | null>(null);
  const [answers, setAnswers] = useState<Record<string, WireAnswer>>({});
  const [raw, setRaw] = useState<Record<string, string>>({});
  const [media, setMedia] = useState<ReadonlyArray<LooseMediaRow>>([]);
  /*
   * The three axes, read rather than inferred (ADR-050 §5). They are separate state from `capture`
   * because one of them — whether the server has it — is not a column of the capture: it is the
   * live placement and the unacknowledged photographs read beside it, and the whole point of the
   * separation is that *«Respaldado en servidor»* must not be a restatement of «I pressed send».
   */
  const [standing, setStanding] = useState<LooseCaptureStanding | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [place, setPlace] = useState("");
  const [notes, setNotes] = useState("");
  const [sectionIndex, setSectionIndex] = useState(0);
  const [focusCode, setFocusCode] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView | null>(null);
  const offsets = useRef<Record<string, number>>({});

  useEffect(() => {
    if (!db) return;
    void (async () => {
      const row = await readLooseCapture(db, captureId);
      setCapture(row);
      setPlace(row?.context.placeReference ?? "");
      setNotes(row?.context.notes ?? "");
      const stored = await readLooseAnswers(db, captureId);
      setAnswers(stored.answers);
      // Restored **exactly** as typed — trailing separator and lone minus sign included — so the
      // warning beside such a question reappears and the correction has something to correct.
      setRaw(stored.editTexts);
      setMedia(await listLooseMedia(db, captureId));
      if (row !== null) setStanding(await readStandingOfCapture(db, row));
    })();
  }, [db, captureId]);

  const survey = useMemo(
    () => (capture === null ? null : looseSurveyFor(workPack, capture.surveyVersionId)),
    [workPack, capture],
  );
  const questions = useMemo<ReadonlyArray<PackQuestion>>(() => survey?.questions ?? [], [survey]);
  const reviewable = useMemo<ReadonlyArray<ReviewableQuestion>>(
    () => questions.map(toReviewableQuestion),
    [questions],
  );
  const sections = useMemo(() => localizedSections(questions, locale), [questions, locale]);

  /*
   * The **same** catalogue the assigned sheet uses, read the same way (`core/territory.ts`).
   *
   * This screen passed `territory={null}`, so the one interview that exists *because* the
   * cartography has not arrived — filled in at an assembly, offline, by definition — was the one
   * with no provincia → cantón → parroquia cascade and no check of a territorial code on submit.
   * The catalogue travels in the pack and needs no signal.
   */
  const territory = useMemo(() => territoryIndexOf(workPack), [workPack]);

  const issues = useMemo<ReadonlyArray<ReviewedIssue>>(() => {
    const found = reviewAnswers(questions, answers, raw, t, territory, locale);
    // Unreadable text always; the rest once a submit has been asked for. The same rule the
    // ordinary sheet follows, and for the same reason.
    return reviewing ? found : found.filter((entry) => entry.code === "expected_number");
  }, [reviewing, questions, answers, raw, t, territory, locale]);

  const issuesBySection = useMemo(
    () =>
      localizedSections(questions, locale).map(
        (group) =>
          issues.filter((issue) => group.questions.some((q) => q.code === issue.questionCode))
            .length,
      ),
    [questions, locale, issues],
  );

  if (capture === null) {
    return (
      <Screen>
        <ScrollView contentContainerStyle={styles.content}>
          <Title>{copy.captureTitle}</Title>
          <Body muted>{t("common.loading")}</Body>
          <Button label={t("common.back")} onPress={onBack} tone="secondary" />
        </ScrollView>
      </Screen>
    );
  }

  /*
   * Two different absences, never one sentence. The interview exists and names a questionnaire
   * this device does not hold: recoverable, with an action — synchronise. It is deliberately not
   * "open the first sheet instead", which is what the parcel screen used to do and which recorded
   * answers against a form nobody asked.
   */
  if (survey === null) {
    return (
      <Screen>
        <ScrollView contentContainerStyle={styles.content}>
          <Title>{capture.folio}</Title>
          <Notice text={t("mobile.surveyDefinitionMissingBody")} tone="warn" />
          <Button label={t("common.back")} onPress={onBack} tone="secondary" />
        </ScrollView>
      </Screen>
    );
  }

  const editable = isLooseEditable(capture.state);
  const current = sections[sectionIndex] ?? sections[0] ?? null;

  /** Jump to the offending question: its section, its focus, its position on the screen. */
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

  const setAnswer = async (question: PackQuestion, answer: WireAnswer, rawText?: string) => {
    if (!db) return;
    setAnswers((current) => ({ ...current, [question.code]: answer }));
    setRaw((current) => {
      const next = { ...current };
      if (rawText === undefined) delete next[question.code];
      else next[question.code] = rawText;
      return next;
    });
    // Per keystroke, with the characters. A draft that lives only in React state is a draft a
    // telephone call, a battery or the OS reclaiming memory can take away.
    await saveLooseAnswerNow(db, captureId, question.code, answer, rawText ?? null);
  };

  const saveContext = async (next: { place?: string; note?: string }) => {
    if (!db) return;
    const text = (value: string): string | undefined => {
      const trimmed = value.trim();
      return trimmed === "" ? undefined : trimmed;
    };
    const placeValue = text(next.place ?? place);
    const noteValue = text(next.note ?? notes);
    const context: LooseContextWire = {
      ...(placeValue === undefined ? {} : { placeReference: placeValue }),
      ...(noteValue === undefined ? {} : { notes: noteValue }),
      ...(capture.context.communityLabel === undefined
        ? {}
        : { communityLabel: capture.context.communityLabel }),
      ...(capture.context.suggestedRoadLabel === undefined
        ? {}
        : { suggestedRoadLabel: capture.context.suggestedRoadLabel }),
      ...(capture.context.occurredOn === undefined
        ? {}
        : { occurredOn: capture.context.occurredOn }),
    };
    await saveLooseContextNow(db, captureId, context);
  };

  const saveDraft = async () => {
    if (!db) return;
    const result = await saveLooseDraft(db, captureId);
    // Said rather than silently ignored: a button that does nothing and reports nothing is a
    // button a technician presses again — which is how the count used to go up.
    setMessage(result.kind === "queued" ? copy.draftSaved : copy.nothingToSave);
    await refresh();
    const reloaded = await readLooseCapture(db, captureId);
    setCapture(reloaded);
    if (reloaded !== null) setStanding(await readStandingOfCapture(db, reloaded));
  };

  const submit = async () => {
    if (!db) return;
    setReviewing(true);
    const found = reviewAnswers(questions, answers, raw, t, territory, locale);
    if (found.length > 0) {
      // The index above now says **what** is missing and **where**, and each row jumps to the
      // question. A refusal with no index is a refusal a technician cannot act on.
      setSectionIndex(
        Math.max(
          localizedSections(questions, locale).findIndex((group) =>
            group.questions.some((q) => q.code === found[0]?.questionCode),
          ),
          0,
        ),
      );
      // **Invalid text is never sent as a final answer.** It stays in the draft, with its
      // warning, which is what the edit-text column exists for.
      setMessage(null);
      return;
    }
    await submitLooseCapture(db, captureId);
    setMessage(copy.submittedOnDevice);
    await refresh();
    const reloaded = await readLooseCapture(db, captureId);
    setCapture(reloaded);
    if (reloaded !== null) setStanding(await readStandingOfCapture(db, reloaded));
  };

  /**
   * *Tomar fotografía* — the camera, never the photo library (ADR-032).
   *
   * A picker over the whole device is a picker over everything else on it, so
   * `launchCameraAsync` is called directly and the library permission is never requested. The
   * file is kept before anything that can block; the position is attached afterwards and its
   * absence is recorded as an outcome rather than fabricated.
   */
  const photograph = async () => {
    if (!db) return;
    setMessage(null);
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setMessage(copy.cameraDenied);
      return;
    }
    setBusy(true);
    try {
      const shot = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"],
        // Nothing is edited, resized or re-encoded by us: a photograph a device silently altered
        // is not the photograph the technician took.
        allowsEditing: false,
        quality: 0.8,
        exif: false,
      });
      if (shot.canceled || !shot.assets[0]) return;
      const kept = await attachLoosePhotograph(db, {
        captureId,
        sourceUri: shot.assets[0].uri,
        kind: "other",
        note: null,
      });
      if (kept.kind === "unsupported") {
        // Refused with a sentence. Nothing stored, nothing relabelled.
        setMessage(copy.unsupportedImage);
        return;
      }
      /*
       * Bounded, and its outcome is always written. The photograph is already safe, so the only
       * thing at stake here is whether the study learns where it was taken — never the evidence
       * itself. Its own `try`, because a throw from the platform must not leave the row waiting
       * for an answer that will never come.
       */
      try {
        const where = await readPhotographLocation();
        await attachLooseMediaLocation(db, kept.localId, {
          outcome: where.outcome,
          latitude: where.latitude,
          longitude: where.longitude,
          accuracyM: where.accuracyM,
          locatedAt: where.locatedAt,
          mocked: where.mocked,
          source: where.source,
        });
      } catch {
        // A platform throw is recorded as what it is. Three of the four outcomes are "no
        // coordinate", and none of them is ever a fabricated point.
        await attachLooseMediaLocation(db, kept.localId, {
          outcome: "unavailable",
          latitude: null,
          longitude: null,
          accuracyM: null,
          locatedAt: null,
          mocked: null,
          source: null,
        });
      }
      setMedia(await listLooseMedia(db, captureId));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        ref={scrollRef}
      >
        {/* The folio, and the reference the technician wrote. Never a person. */}
        <Label>{survey.instrumentName}</Label>
        <Title>{capture.folio}</Title>
        <Body muted>{capture.context.placeReference ?? copy.noReference}</Body>
        {/*
         * Three questions, three chips (ADR-050 §5). Has the interview finished, does the server
         * have it, and does anybody know where it belongs — read in that order because that is
         * the order a technician asks them, and never collapsed into one word.
         */}
        <View style={styles.chips}>
          <Chip text={copy[`state${capture.state}`]} tone={editable ? "warn" : "ok"} />
          <Chip
            text={t(`mobile.looseCaptureSync.${standing?.sync ?? "HELD_ON_DEVICE"}`)}
            tone={standing?.sync === "BACKED_UP" ? "ok" : "warn"}
          />
          <Chip
            text={t(`vocabulary.looseLinkState.${standing?.territorial ?? "UNLINKED"}`)}
            tone={standing?.territorial === "UNLINKED" ? "warn" : "ok"}
          />
          <Chip text={copy.declaredRegime} tone="warn" />
        </View>
        {standing !== null && capture.conflictReason === null ? (
          /*
            Withheld while there is a conflict. A capture the server rejected can carry a
            `server_id` from an earlier acknowledgement, so the headline would read *«Entrevista
            terminada y recibida por el servidor»* directly above a red notice saying it needs
            review — true, reassuring and exactly the wrong thing to read first.
          */
          <Notice
            text={t(`vocabulary.looseCaptureStandingNote.${standing.headline}`)}
            tone={standing.headline === "HELD_ON_DEVICE" ? "warn" : "ok"}
          />
        ) : null}
        {standing !== null && standing.photosPending > 0 ? (
          /*
            A capture whose answers arrived and whose photographs did not is **not** backed up in
            the sense a technician means when they ask whether they can go home, so the count is
            its own line and never folded into the sync chip.
          */
          <Notice
            text={t("mobile.loosePhotosPending", { count: standing.photosPending })}
            tone="warn"
          />
        ) : null}

        {!editable ? <Notice text={copy.readOnly} tone="warn" /> : null}
        {capture.conflictReason !== null ? (
          <Notice text={capture.conflictReason} tone="crit" />
        ) : null}
        {message ? <Notice text={message} tone="ok" /> : null}

        <Label>{copy.placeReference}</Label>
        <TextInput
          accessibilityLabel={copy.placeReference}
          editable={editable}
          onChangeText={(text) => {
            setPlace(text);
            void saveContext({ place: text });
          }}
          style={styles.input}
          value={place}
        />
        <Label>{copy.notes}</Label>
        <TextInput
          accessibilityLabel={copy.notes}
          editable={editable}
          multiline
          onChangeText={(text) => {
            setNotes(text);
            void saveContext({ note: text });
          }}
          style={[styles.input, styles.multiline]}
          value={notes}
        />

        {/*
         * The error index: what is missing, and where. Each row jumps to its question.
         *
         * This screen used to refuse a submit with no list at all, so «falta algo» was the whole
         * message on a form of forty questions. A draft can still always be saved — that button
         * is never gated by an issue, because losing what was typed is worse than storing
         * something incomplete.
         */}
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

        {current ? (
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
              const question = questions.find((entry) => entry.code === localized.code);
              if (question === undefined) return null;
              const definition = reviewable.find((entry) => entry.code === localized.code);
              return (
                <View
                  key={question.code}
                  onLayout={(event) => {
                    offsets.current[question.code] = event.nativeEvent.layout.y;
                  }}
                >
                  <QuestionField
                    answer={answers[question.code]}
                    applicable={
                      definition === undefined || isApplicable(definition, toMap(answers))
                    }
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

        <Label>{copy.photographsHeading}</Label>
        {media.length === 0 ? (
          <Card>
            <Body muted>{copy.noPhotographs}</Body>
          </Card>
        ) : (
          media.map((row) => (
            <Card key={row.localId}>
              <Body>{row.capturedAt}</Body>
              {/*
               * The file is released only when the **server acknowledges the row**, never when
               * the PUT returns 200 — so «en el dispositivo» is read from `serverMediaId`.
               */}
              <Chip
                text={row.serverMediaId === null ? copy.photographKept : copy.photographDelivered}
                tone={row.serverMediaId === null ? "warn" : "ok"}
              />
            </Card>
          ))
        )}

        <View style={styles.actions}>
          <Button
            disabled={!editable || busy}
            label={copy.takePhotograph}
            onPress={() => void photograph()}
            tone="secondary"
          />
          <Button
            disabled={!editable}
            label={t("mobile.saveDraft")}
            onPress={() => void saveDraft()}
            tone="secondary"
          />
          {/*
           * Offered on a **draft**, which is the whole point (ADR-050, ADR-051).
           *
           * The circle this breaks: the sheet asks for a parcel number that does not exist, so it
           * cannot be submitted; an unsubmitted sheet could not be placed; so Cartography never
           * heard of the parcel and the number never arrived. Placing is not delivering — no
           * visit, no answer sent, no assignment consumed, no coverage — so there is nothing
           * unfinished about an interview whose destination is already recorded.
           */}
          <Button
            label={t("mobile.temporaryLink")}
            onPress={() => onAttachToTemporary(captureId)}
            tone="secondary"
          />
          <Button
            disabled={!editable}
            label={t("mobile.submitOnDevice")}
            onPress={() => void submit()}
          />
          <Button label={t("common.back")} onPress={onBack} tone="secondary" />
        </View>
      </ScrollView>
    </Screen>
  );
}

/** The answers in the shape `isApplicable` reads. */
function toMap(answers: Record<string, WireAnswer>): Map<string, WireAnswer> {
  return new Map(Object.entries(answers));
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.md },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.xs },
  actions: { gap: theme.space.sm, marginTop: theme.space.md },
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
  multiline: { minHeight: 96, paddingVertical: theme.space.sm, textAlignVertical: "top" },
  issueList: { gap: theme.space.sm },
  issue: { minHeight: theme.touch, justifyContent: "center" },
  sectionBar: { gap: theme.space.xs },
  sectionNav: { flexDirection: "row", gap: theme.space.sm },
});
