import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, TextInput, View } from "react-native";

import { looseCopy } from "../core/loose-copy";
import { linkLooseCaptureToTemporary } from "../core/temporary-session";
import { readLooseCapture, type LooseCaptureRow } from "../db/loose-repo";
import {
  listTemporaryParcels,
  readLiveLooseLink,
  type LooseLinkRow,
  type TemporaryParcelRow,
} from "../db/temporary-repo";
import { useLocaleState, useT } from "../i18n";
import { useField } from "../store";
import { theme } from "../theme";
import { Body, Button, Caption, Card, Chip, Heading, Label, Notice, Screen, Title } from "../ui";

/**
 * *Asociar a temporal* — say which placeholder a loose interview belongs to (ADR-051, ADR-050).
 *
 * ## Attaching is not delivering
 *
 * This screen creates no visit, sends no answer, consumes no assignment and evidences no coverage.
 * It writes one statement with a reason, and the interview's own state — *Guardado en este
 * teléfono*, *Respaldado en servidor*, *Enviada* — is untouched by it. That separation is the whole
 * point of placing a **draft**: the circle this closes was that a sheet could not be submitted
 * because the parcel number did not exist, and could not be placed because it had not been
 * submitted, so Cartography never heard of the parcel and the number never arrived.
 *
 * ## The reason is typed, never generated
 *
 * «Pertenece al predio temporal», written by the application, would be a sentence nobody said, in a
 * field whose only purpose is that somebody said it. Four characters is the floor the wire enforces.
 *
 * ## Only placeholders this phone declared
 *
 * A technician places their own work, from the list this device holds. A folio somebody else
 * declared is not offered here: deciding about another person's capture is the workspace's grant
 * (`field.temporary_parcels.review`), and this screen has no way to reach one.
 */
export function TemporaryLinkScreen({
  captureId,
  onBack,
}: {
  captureId: string;
  onBack: () => void;
}) {
  const t = useT();
  const { locale } = useLocaleState();
  const copy = looseCopy(locale);
  const { db, refresh } = useField();

  const [capture, setCapture] = useState<LooseCaptureRow | null>(null);
  const [temporaries, setTemporaries] = useState<ReadonlyArray<TemporaryParcelRow>>([]);
  const [live, setLive] = useState<LooseLinkRow | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!db) return;
    void (async () => {
      setCapture(await readLooseCapture(db, captureId));
      setTemporaries(await listTemporaryParcels(db));
      setLive(await readLiveLooseLink(db, captureId));
    })();
  }, [db, captureId]);

  const attach = async () => {
    if (!db || chosen === null) return;
    setBusy(true);
    try {
      await linkLooseCaptureToTemporary(db, {
        captureId,
        temporaryParcelId: chosen,
        reason: reason.trim(),
      });
      setLive(await readLiveLooseLink(db, captureId));
      setMessage(t("mobile.temporaryLinkSaved"));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Label>{capture?.folio ?? ""}</Label>
        <Title>{t("mobile.temporaryLinkTitle")}</Title>
        <Body muted>{t("mobile.temporaryLinkBody")}</Body>

        {live === null ? null : (
          <Card>
            <Heading>
              {temporaries.find((row) => row.id === live.temporaryParcelId)?.folio ?? ""}
            </Heading>
            <Body muted>{live.reason}</Body>
            <Chip
              text={t(
                `mobile.temporaryLinkState${live.state}` as "mobile.temporaryLinkStatePENDING_PUSH",
              )}
              tone={
                live.state === "RECORDED" ? "ok" : live.state === "SYNC_ERROR" ? "crit" : "warn"
              }
            />
          </Card>
        )}

        {temporaries.length === 0 ? (
          <Notice text={t("mobile.temporaryLinkNone")} tone="warn" />
        ) : (
          temporaries.map((row) => (
            <Card key={row.id} onPress={() => setChosen(row.id)}>
              <Heading>{t("mobile.temporaryFolio", { folio: row.folio })}</Heading>
              <Body muted>
                {[
                  row.context.placeReference,
                  row.context.communityLabel,
                  row.context.neighbourReference,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Body>
              {row.id === chosen ? <Notice text={copy.chosen} tone="ok" /> : null}
            </Card>
          ))
        )}

        <Label>{t("mobile.temporaryLinkReason")}</Label>
        <TextInput
          accessibilityLabel={t("mobile.temporaryLinkReason")}
          maxLength={500}
          multiline
          onChangeText={setReason}
          style={[styles.input, styles.multiline]}
          value={reason}
        />
        <Caption>{t("mobile.temporaryLinkReasonHelp")}</Caption>

        {message === null ? null : <Notice text={message} tone="ok" />}

        <View style={styles.actions}>
          <Button
            /* Four characters is the wire's floor, checked here so the refusal is not a round trip. */
            disabled={busy || chosen === null || reason.trim().length < 4}
            label={t("mobile.temporaryLink")}
            onPress={() => void attach()}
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
