import { useState } from "react";
import { ScrollView, StyleSheet, TextInput, View } from "react-native";

import { fieldToday } from "../core/field-day";
import { looseCopy } from "../core/loose-copy";
import { openLooseCapture } from "../core/loose-session";
import type { LooseContextWire } from "../core/loose-commands";
import { useLocaleState, useT } from "../i18n";
import { useField } from "../store";
import { theme } from "../theme";
import { Body, Button, Card, Heading, Label, Notice, Screen, Title } from "../ui";

/**
 * *Nueva encuesta sin predio* — choose the sheet, write what is known, open the interview.
 *
 * ## Why the context is asked for here and not only afterwards
 *
 * Because the only two things that will ever identify this interview are its folio and what the
 * technician writes about where it happened, and the moment to ask is while they are standing
 * there. Every field is optional and editable afterwards: an interview that could not be opened
 * because a field was blank is an interview that does not get captured at all.
 *
 * None of these fields is a person. The closed vocabulary — a place, a community, a road somebody
 * named, a day, an observation — is the control: the server refuses any other key, and there is
 * nowhere in the row or on the wire to put a respondent (`core/loose-commands.ts`).
 *
 * The questionnaire list comes from the pack's own `looseWork` section. A device that cannot name
 * one shows the recoverable state and the action — synchronise — rather than offering to open an
 * interview against nothing.
 */
export function LooseNewScreen({
  onOpened,
  onBack,
}: {
  onOpened: (captureId: string) => void;
  onBack: () => void;
}) {
  const t = useT();
  const { locale } = useLocaleState();
  const copy = looseCopy(locale);
  const { db, workPack, looseWork, localOwnerUserId, refresh } = useField();

  const [surveyVersionId, setSurveyVersionId] = useState<string | null>(null);
  const [placeReference, setPlaceReference] = useState("");
  const [communityLabel, setCommunityLabel] = useState("");
  const [suggestedRoadLabel, setSuggestedRoadLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const surveys = looseWork?.surveys ?? [];
  const chosen = surveys.find((entry) => entry.surveyVersionId === surveyVersionId) ?? null;

  if (surveys.length === 0) {
    return (
      <Screen>
        <ScrollView contentContainerStyle={styles.content}>
          <Title>{copy.noInstruments}</Title>
          <Body muted>{copy.noInstrumentsBody}</Body>
          <Button label={t("common.back")} onPress={onBack} tone="secondary" />
        </ScrollView>
      </Screen>
    );
  }

  const open = async () => {
    if (!db || !workPack || chosen === null) return;
    setBusy(true);
    try {
      /*
       * Trimmed, and absent when empty rather than an empty string: the context's fields are
       * `.min(1).optional()`, so a field nobody filled in must travel as nothing at all. A blank
       * stored where nothing belongs is a statement the technician did not make.
       */
      const text = (value: string): string | undefined => {
        const trimmed = value.trim();
        return trimmed === "" ? undefined : trimmed;
      };
      const place = text(placeReference);
      const community = text(communityLabel);
      const road = text(suggestedRoadLabel);
      const observation = text(notes);
      const context: LooseContextWire = {
        ...(place === undefined ? {} : { placeReference: place }),
        ...(community === undefined ? {} : { communityLabel: community }),
        ...(road === undefined ? {} : { suggestedRoadLabel: road }),
        ...(observation === undefined ? {} : { notes: observation }),
        // The device's own day, in the device's own calendar. Not a workflow timestamp.
        // The day of the interview as it is **in the field** (`core/field-day.ts`): an assembly
        // held on a Tuesday evening in Ecuador was being recorded as a Wednesday, because UTC had
        // already turned over.
        occurredOn: fieldToday(),
      };
      const opened = await openLooseCapture(db, {
        tenantSlug: workPack.project.tenantSlug,
        projectSlug: workPack.project.projectSlug,
        // Whose work this is, as the pack says. The server reads the session and never this
        // value; it is here so the capture stays pushable after a pack refresh replaces one.
        technicianUserId: localOwnerUserId ?? workPack.technician.userId,
        surveyVersionId: chosen.surveyVersionId,
        instrumentName: chosen.instrumentName,
        context,
      });
      await refresh();
      onOpened(opened.captureId);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Label>{workPack?.project.projectName ?? ""}</Label>
        <Title>{copy.newCapture}</Title>

        <Label>{copy.chooseInstrument}</Label>
        <Body muted>{copy.chooseInstrumentBody}</Body>
        {surveys.map((survey) => (
          <Card
            key={survey.surveyVersionId}
            onPress={() => setSurveyVersionId(survey.surveyVersionId)}
          >
            <Heading>{survey.instrumentName}</Heading>
            <Body muted>
              {[survey.templateName, survey.versionLabel].filter(Boolean).join(" · ")}
            </Body>
            {survey.surveyVersionId === surveyVersionId ? (
              <Notice text={copy.chosen} tone="ok" />
            ) : null}
          </Card>
        ))}

        <Label>{copy.contextHeading}</Label>
        <Body muted>{copy.contextBody}</Body>
        <Label>{copy.placeReference}</Label>
        <TextInput
          accessibilityLabel={copy.placeReference}
          onChangeText={setPlaceReference}
          style={styles.input}
          value={placeReference}
        />
        <Label>{copy.communityLabel}</Label>
        <TextInput
          accessibilityLabel={copy.communityLabel}
          onChangeText={setCommunityLabel}
          style={styles.input}
          value={communityLabel}
        />
        <Label>{copy.suggestedRoadLabel}</Label>
        <TextInput
          accessibilityLabel={copy.suggestedRoadLabel}
          onChangeText={setSuggestedRoadLabel}
          style={styles.input}
          value={suggestedRoadLabel}
        />
        {/* Said out loud, because it is the one field a reader could mistake for a reference. */}
        <Body muted>{copy.suggestedRoadHelp}</Body>
        <Label>{copy.notes}</Label>
        <TextInput
          accessibilityLabel={copy.notes}
          multiline
          onChangeText={setNotes}
          style={[styles.input, styles.multiline]}
          value={notes}
        />

        <View style={styles.actions}>
          <Button
            disabled={chosen === null || busy}
            label={copy.openCapture}
            onPress={() => void open()}
          />
          <Button label={t("common.back")} onPress={onBack} tone="secondary" />
        </View>
      </ScrollView>
    </Screen>
  );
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
