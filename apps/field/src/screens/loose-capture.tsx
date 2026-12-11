import type { PackQuestion, WireAnswer } from "@eia/field-sync-contract";
import { isApplicable, type ReviewableQuestion } from "@eia/domain/mobile";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet, TextInput, View } from "react-native";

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
import {
  attachLooseMediaLocation,
  isLooseEditable,
  listLooseMedia,
  readLooseAnswers,
  readLooseCapture,
  type LooseCaptureRow,
  type LooseMediaRow,
} from "../db/loose-repo";
import { useLocaleState, useT } from "../i18n";
import { useField } from "../store";
import { theme } from "../theme";
import { Body, Button, Card, Chip, Label, Notice, Screen, Title } from "../ui";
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
  onBack,
}: {
  captureId: string;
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
  const [reviewing, setReviewing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [place, setPlace] = useState("");
  const [notes, setNotes] = useState("");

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

  const issues = useMemo<ReadonlyArray<ReviewedIssue>>(() => {
    const found = reviewAnswers(questions, answers, raw, t, null);
    // Unreadable text always; the rest once a submit has been asked for. The same rule the
    // ordinary sheet follows, and for the same reason.
    return reviewing ? found : found.filter((entry) => entry.code === "expected_number");
  }, [reviewing, questions, answers, raw, t]);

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
    setCapture(await readLooseCapture(db, captureId));
  };

  const submit = async () => {
    if (!db) return;
    setReviewing(true);
    const found = reviewAnswers(questions, answers, raw, t, null);
    if (found.length > 0) {
      // **Invalid text is never sent as a final answer.** It stays in the draft, with its
      // warning, which is what the edit-text column exists for.
      setMessage(null);
      return;
    }
    await submitLooseCapture(db, captureId);
    setMessage(copy.submittedOnDevice);
    await refresh();
    setCapture(await readLooseCapture(db, captureId));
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
      <ScrollView contentContainerStyle={styles.content}>
        {/* The folio, and the reference the technician wrote. Never a person. */}
        <Label>{survey.instrumentName}</Label>
        <Title>{capture.folio}</Title>
        <Body muted>{capture.context.placeReference ?? copy.noReference}</Body>
        <View style={styles.chips}>
          <Chip text={copy[`state${capture.state}`]} tone={editable ? "warn" : "ok"} />
          <Chip text={copy.declaredRegime} tone="warn" />
          {/* There is no predio yet, and the screen says so rather than leaving a blank. */}
          <Chip text={copy.noDestinationYet} tone="warn" />
        </View>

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

        {sections.map((group) =>
          group.questions.map((localized) => {
            const question = questions.find((entry) => entry.code === localized.code);
            if (question === undefined) return null;
            const definition = reviewable.find((entry) => entry.code === localized.code);
            return (
              <QuestionField
                answer={answers[question.code]}
                applicable={definition === undefined || isApplicable(definition, toMap(answers))}
                editable={editable}
                focused={false}
                issue={issues.find((entry) => entry.questionCode === question.code)}
                key={question.code}
                locale={locale}
                localized={localized}
                onChange={(value, rawText) => void setAnswer(question, value, rawText)}
                prompts={questions}
                question={question}
                raw={raw[question.code]}
                territory={null}
                territoryParent={null}
              />
            );
          }),
        )}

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
});
