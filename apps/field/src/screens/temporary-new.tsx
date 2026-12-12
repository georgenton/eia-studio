import type { TemporaryParcelContextWire } from "@eia/field-sync-contract";
import { useState } from "react";
import { ScrollView, StyleSheet, TextInput, View } from "react-native";

import { looseCopy } from "../core/loose-copy";
import { readPhotographLocation, type PhotographLocation } from "../core/photograph-location";
import { declareTemporaryParcelOnDevice } from "../core/temporary-session";
import { useLocaleState, useT } from "../i18n";
import { useField } from "../store";
import { theme } from "../theme";
import { Body, Button, Caption, Label, Notice, Screen, Title } from "../ui";

/**
 * *Declarar predio temporal* — a parcel the delivered cartography does not have (ADR-051).
 *
 * ## What this screen refuses to ask for
 *
 * A parcel code. There is no field for one, there is no field that could become one, and the folio
 * the screen hands back is called a *referencia provisional* in both languages — because the moment
 * a technician can type `171` into a phone, the study has a parcel nobody delivered. Declaring ten
 * of these leaves the official parcel count exactly where it was.
 *
 * A polygon, too. The order the cartography arrives in is not the order the field work happens in,
 * and a geometry invented at a gate would be worse than none: it would be drawn on a map and read
 * as a boundary. The position below is the technician's **own**, optional, and says so on screen.
 *
 * ## Every field is optional
 *
 * Including the place. A declaration that could not be made because a field was blank is a parcel
 * that never gets recorded and a household that never gets interviewed — and the closed vocabulary
 * is the privacy control: a place, a community, a road somebody named, whose neighbour it is, an
 * observation. There is nowhere here to put a person, and the server refuses any other key.
 */
export function TemporaryNewScreen({
  onDeclared,
  onBack,
}: {
  onDeclared: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const { locale } = useLocaleState();
  const copy = looseCopy(locale);
  const { db, workPack, localOwnerUserId, refresh } = useField();

  const [placeReference, setPlaceReference] = useState("");
  const [communityLabel, setCommunityLabel] = useState("");
  const [suggestedRoadLabel, setSuggestedRoadLabel] = useState("");
  const [neighbourReference, setNeighbourReference] = useState("");
  const [notes, setNotes] = useState("");
  const [where, setWhere] = useState<PhotographLocation | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  /*
   * The position is read here, once, through the same helper every other surface uses. A refusal
   * and a failed fix are recorded as what they are and the declaration goes ahead either way: a
   * placeholder nobody could declare because the GPS was cold is the defect this closes.
   */
  const locate = async () => {
    setBusy(true);
    try {
      const read = await readPhotographLocation();
      setWhere(read);
      setMessage(
        read.outcome === "captured"
          ? t("mobile.temporaryLocationCaptured")
          : read.outcome === "denied"
            ? t("mobile.temporaryLocationDenied")
            : t("mobile.temporaryLocationUnavailable"),
      );
    } finally {
      setBusy(false);
    }
  };

  const declare = async () => {
    if (!db || !workPack) return;
    setBusy(true);
    try {
      /*
       * Trimmed, and absent when empty rather than an empty string: the context's fields are
       * `.min(1).optional()`, so a field nobody filled in travels as nothing at all. A blank
       * stored where nothing belongs is a statement the technician did not make.
       */
      const text = (value: string): string | undefined => {
        const trimmed = value.trim();
        return trimmed === "" ? undefined : trimmed;
      };
      const place = text(placeReference);
      const community = text(communityLabel);
      const road = text(suggestedRoadLabel);
      const neighbour = text(neighbourReference);
      const context: TemporaryParcelContextWire = {
        ...(place === undefined ? {} : { placeReference: place }),
        ...(community === undefined ? {} : { communityLabel: community }),
        ...(road === undefined ? {} : { suggestedRoadLabel: road }),
        ...(neighbour === undefined ? {} : { neighbourReference: neighbour }),
      };
      const declared = await declareTemporaryParcelOnDevice(db, {
        tenantSlug: workPack.project.tenantSlug,
        projectSlug: workPack.project.projectSlug,
        // Whose work this is, as the pack says. The server reads the session and never this
        // value; it is here so the declaration stays pushable after a pack refresh replaces one.
        technicianUserId: localOwnerUserId ?? workPack.technician.userId,
        context,
        notes: text(notes) ?? null,
        where,
      });
      await refresh();
      setMessage(t("mobile.temporaryDeclared", { folio: declared.folio }));
      onDeclared();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Label>{workPack?.project.projectName ?? ""}</Label>
        <Title>{t("mobile.temporaryTitle")}</Title>
        {/* Said before anything is typed, because it is what the folio is not. */}
        <Notice text={t("mobile.temporaryIntro")} tone="warn" />

        <Label>{t("mobile.temporaryContextHeading")}</Label>
        <Body muted>{t("mobile.temporaryContextBody")}</Body>

        <Label>{copy.placeReference}</Label>
        <TextInput
          accessibilityLabel={copy.placeReference}
          maxLength={200}
          onChangeText={setPlaceReference}
          style={styles.input}
          value={placeReference}
        />
        <Label>{copy.communityLabel}</Label>
        <TextInput
          accessibilityLabel={copy.communityLabel}
          maxLength={200}
          onChangeText={setCommunityLabel}
          style={styles.input}
          value={communityLabel}
        />
        <Label>{copy.suggestedRoadLabel}</Label>
        <TextInput
          accessibilityLabel={copy.suggestedRoadLabel}
          maxLength={200}
          onChangeText={setSuggestedRoadLabel}
          style={styles.input}
          value={suggestedRoadLabel}
        />
        <Caption>{copy.suggestedRoadHelp}</Caption>
        <Label>{t("mobile.temporaryNeighbourReference")}</Label>
        <TextInput
          accessibilityLabel={t("mobile.temporaryNeighbourReference")}
          maxLength={200}
          onChangeText={setNeighbourReference}
          style={styles.input}
          value={neighbourReference}
        />
        {/* The one field a reader could mistake for a person, so it is named as land. */}
        <Caption>{t("mobile.temporaryNeighbourHelp")}</Caption>
        <Label>{t("mobile.temporaryNotes")}</Label>
        <TextInput
          accessibilityLabel={t("mobile.temporaryNotes")}
          maxLength={500}
          multiline
          onChangeText={setNotes}
          style={[styles.input, styles.multiline]}
          value={notes}
        />

        <Button
          disabled={busy}
          label={t("mobile.temporaryUseLocation")}
          onPress={() => void locate()}
          tone="secondary"
        />
        <Caption>{t("mobile.temporaryLocationHelp")}</Caption>

        {message === null ? null : <Notice text={message} tone="ok" />}

        <View style={styles.actions}>
          <Button
            disabled={busy || !db || !workPack}
            label={t("mobile.temporaryDeclare")}
            onPress={() => void declare()}
          />
          <Button label={t("common.back")} onPress={onBack} tone="secondary" />
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.md },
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
