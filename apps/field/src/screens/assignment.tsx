import * as Crypto from "expo-crypto";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import { mediaHoldNeedsAction, mediaHoldReason } from "@eia/domain/mobile";

import { CAPTURE_REFUSAL_COPY, mayPhotograph, mayStartCapture } from "../core/capture-guard";
import { readCapturedImage } from "../core/captured-image";
import { preparePhotographSelection, type PhotographSource } from "../core/photograph-selection";
// One implementation, shared with the loose-capture screen: what it is careful about is easy to
// be careless about twice.
import { readPhotographLocation } from "../core/photograph-location";
import { settledVisitOutcome, wireLocationFor } from "../core/visit-location";
import { visitStartCommand } from "../core/commands";
import { looseCopy } from "../core/loose-copy";
import { sheetAttentionReasonOf } from "../core/parcel-cards";
import { mediaStateFor } from "../core/media-upload";
import {
  attachMediaLocation,
  enqueue,
  insertVisit,
  listMediaForAssignment,
  settleVisitLocation,
  upsertSurvey,
} from "../db/repo";
import type { LocalMediaRecord } from "../db/repo";
import { captureMedia } from "../sync/media";
import { fieldConfig } from "../config";
import { useLocaleState, useT } from "../i18n";
import { useField } from "../store";
import { theme } from "../theme";
import { Body, Button, Card, Chip, Heading, Label, Notice, Screen, Title } from "../ui";

/**
 * One assignment: where the parcel is, and the two actions a technician takes there.
 *
 * ## Location
 *
 * Asked for when the visit starts, and recorded as **what happened**: captured, denied,
 * unavailable, or not attempted. A refused permission is a fact about the visit, not an error to
 * retry until it succeeds, and a coordinate is never synthesised to fill the column. It is the
 * *technician's* position at that moment — the domain says so, and this screen says so on the
 * button — never an inference about where a household lives.
 */
export function AssignmentScreen({
  assignmentId,
  onOpenSurvey,
  onLocateParcel,
  onBack,
}: {
  assignmentId: string;
  onOpenSurvey: (assignmentId: string) => void;
  /** *Ubicar predio*: the offline map, drawn from geometry this device already holds. */
  onLocateParcel: (assignmentId: string) => void;
  onBack: () => void;
}) {
  const t = useT();
  const { locale } = useLocaleState();
  const { db, packForAssignment, assignments, refresh, offlineState, lastSyncAt } = useField();
  // The sheet this assignment is for (migración 0065), never whichever one came first.
  const pack = packForAssignment(assignmentId);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [media, setMedia] = useState<ReadonlyArray<LocalMediaRecord>>([]);
  // Bumped after a capture, so the effect below re-reads. A counter rather than a callback,
  // because the hooks must run before the early return and a stable dependency is what makes that
  // readable.
  const [mediaVersion, setMediaVersion] = useState(0);
  const assignment = assignments.find((row) => row.id === assignmentId);
  // Null on every sheet that is not in attention; see `core/parcel-cards.ts`.
  const attentionReason = assignment === undefined ? null : sheetAttentionReasonOf(assignment);

  /*
   * Re-read on a capture **and on a synchronisation**.
   *
   * `mediaVersion` bumps at the shutter, which is the only moment this screen used to know
   * about. A ficha left open while the technician pressed *Sincronizar* therefore went on
   * showing *Pendiente de subida* for a photograph the server had already acknowledged — the
   * row and the file were by then gone from the database and the chip was a picture of the past.
   * `lastSyncAt` moves exactly once per synchronisation, so this is a re-read and not a poll:
   * no interval, no subscription, nothing that runs while the screen is idle.
   */
  useEffect(() => {
    if (!db) return;
    let cancelled = false;
    void (async () => {
      const rows = await listMediaForAssignment(db, assignmentId);
      if (!cancelled) setMedia(rows);
    })();
    return () => {
      cancelled = true;
    };
  }, [assignmentId, db, mediaVersion, lastSyncAt]);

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

  if (!assignment || !pack) {
    return (
      <Screen>
        <ScrollView contentContainerStyle={styles.content}>
          <Title>{t("mobile.parcelUnavailable")}</Title>
          <Button label={t("common.back")} onPress={onBack} tone="secondary" />
        </ScrollView>
      </Screen>
    );
  }

  /**
   * Start the visit, **then** ask where the device is.
   *
   * The previous order awaited `readPhotographLocation()` first. That read is bounded at twelve
   * seconds and begins with Android's own permission dialog, which is not bounded at all, so a
   * technician standing in front of the parcel pressed *Iniciar visita* and watched a screen do
   * nothing — and an application killed during the wait produced no visit and no draft at all.
   *
   * So the visit and its draft are written offline, with the position `pending`, and the sheet
   * opens. The platform is asked afterwards; whatever it answers is recorded exactly, including
   * «no se obtuvo posición», and the `visit.start` command is formed only once the outcome is one
   * the wire admits. A visit left `pending` by an application that died is settled and queued by
   * the next synchronisation (`visitsWithoutStartCommand`), so answers can never be captured
   * against a visit the server will never hear about.
   */
  const startVisit = async () => {
    if (!db) return;
    setBusy(true);
    setMessage(null);
    const visitId = Crypto.randomUUID();
    try {
      await insertVisit(db, {
        id: visitId,
        assignmentId: assignment.id,
        latitude: null,
        longitude: null,
        accuracyM: null,
        locationCapturedAt: null,
        locationMocked: null,
        // Local only. Never on the wire: see `core/visit-location.ts`.
        locationOutcome: "pending",
      });
      const surveyId = Crypto.randomUUID();
      await upsertSurvey(db, {
        id: surveyId,
        assignmentId: assignment.id,
        visitId,
        surveyVersionId: pack.campaign.surveyVersion.id,
        state: "DRAFT",
      });
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("mobile.startVisit"));
      setBusy(false);
      return;
    }

    /*
     * The ficha opens now. The position is still being asked for, and this promise is deliberately
     * not awaited before navigating: everything it does is a local write and a queue insert, and
     * if it never finishes — the application is killed, the dialog is left open — the
     * synchronisation repair finishes it instead.
     */
    setBusy(false);
    onOpenSurvey(assignment.id);

    void (async () => {
      const where = await readPhotographLocation();
      const outcome = settledVisitOutcome(where);
      await settleVisitLocation(db, visitId, {
        outcome,
        latitude: where.latitude,
        longitude: where.longitude,
        accuracyM: where.accuracyM,
        locatedAt: where.locatedAt,
        // The platform's own flag. An emulator reports every position as mocked, and a simulated
        // point must stay distinguishable from a measured one (ADR-032).
        mocked: where.mocked,
      });
      await enqueue(db, {
        entityKind: "visit",
        entityLocalId: visitId,
        command: visitStartCommand(
          {
            appVersion: fieldConfig().appVersion,
            deviceRevision: 0,
            occurredAt: new Date(),
            newId: () => Crypto.randomUUID(),
          },
          {
            assignmentId: assignment.id,
            location: wireLocationFor(where),
            locationOutcome: outcome,
          },
        ),
      });
      await refresh();
    })();
  };

  /*
   * **May anything be captured here at all?**
   *
   * This used to be `assignment.localSurveyId !== null` and nothing else, which asks only *does
   * this phone hold a draft?* On a clean installation the answer is no for a response that was
   * submitted from the web weeks ago — the server's assignment is `COMPLETED` and its instance
   * `SUBMITTED` — so the screen offered *Iniciar visita* and three cameras over a finished
   * interview. An independent audit reproduced it.
   *
   * `mayStartCapture` reads the server's own statement beside the device's (`core/capture-guard.ts`).
   * A legitimate correction revisit still works, because ADR-038's revisit is its own assignment
   * with its own response and the pack carries no instance for it.
   */
  const capture = mayStartCapture(assignment);
  const photographs = mayPhotograph(assignment);
  const hasLocalWork = capture.kind === "under_way";

  /**
   * Take a photograph, and keep it before anything else is attempted.
   *
   * The order is the guarantee (ADR-032): the file is copied into this application's own directory
   * and the row is written **first**, offline, with no server involved. Upload happens later, when
   * there is signal, and the local file is not released until the server says the row exists.
   *
   * The technician chooses camera or gallery explicitly. A gallery image keeps that origin and
   * never receives this phone's current position; both paths keep the existing visit/ACK rules.
   */
  const capturePhotograph = async (
    kind: "parcel" | "affectation" | "access" | "other",
    source: PhotographSource,
  ) => {
    if (!db || busy || offlineState === "expired" || photographs.kind === "refused") return;
    setMessage(null);
    setBusy(true);
    try {
      const permission =
        source === "camera"
          ? await ImagePicker.requestCameraPermissionsAsync()
          : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setMessage(
          t(source === "camera" ? "mobile.cameraDenied" : "mobile.photographsGalleryDenied"),
        );
        return;
      }
      const shot =
        source === "camera"
          ? await ImagePicker.launchCameraAsync({
              mediaTypes: ["images"],
              allowsEditing: false,
              quality: 0.8,
              exif: false,
            })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ["images"],
              allowsEditing: false,
              allowsMultipleSelection: false,
              exif: false,
            });
      const selected = await preparePhotographSelection(shot, source, readCapturedImage);
      if (selected.kind === "cancelled") return;
      if (selected.kind === "unsupported") {
        setMessage(looseCopy(locale).unsupportedImage);
        return;
      }
      /*
       * **The photograph is kept before anything that can block is attempted.**
       *
       * This used to `await readLocation()` first and pass the result into `captureMedia`, which
       * meant the file was still in the picker's cache — a directory the operating system clears
       * on its own schedule — for as long as the platform took to answer. `getCurrentPositionAsync`
       * has no timeout of its own, so indoors, with the aerial blocked, that wait is unbounded:
       * a technician who backgrounded the app, or an Android that reclaimed it, lost the
       * photograph entirely and the row that would have described it was never written.
       *
       * Now the order is the one every other durable thing in this application uses: persist,
       * then enrich. `captureMedia` copies the file into the application's own documents directory
       * and writes the row marked `pending`, and the position is attached to that row afterwards.
       * A process that dies in between leaves a photograph with its location recorded as
       * unavailable, which is a true statement and a deliverable file.
       */
      const localId = await captureMedia(db, {
        ...selected.media,
        assignmentId,
        visitServerId: assignment.openVisitId ?? null,
        kind,
        note: null,
      });
      setMediaVersion((version) => version + 1);
      /*
       * Bounded, and its outcome is always written. The photograph is already safe, so the only
       * thing at stake here is whether the study learns where it was taken — never the evidence
       * itself. A refusal, a timeout and a platform error are three different recorded facts, and
       * none of them is a coordinate.
       *
       * **Its own `try`**, because the row is left marked `pending` until something settles it and
       * the synchronisation skips a `pending` row belonging to this very run. A throw from the
       * platform here — `requestForegroundPermissionsAsync` is outside the bounded block below —
       * used to land in the outer `catch`, leaving the row waiting for an answer that would never
       * come, for the lifetime of the process. `settleAbandonedMediaLocations` now also writes off
       * a wait older than two minutes, so this is the first of two independent guards rather than
       * the only one.
       */
      if (selected.media.locationIntent === "will_ask") {
        try {
          const where = await readPhotographLocation();
          await attachMediaLocation(db, localId, where);
        } catch {
          await attachMediaLocation(db, localId, {
            outcome: "unavailable",
            latitude: null,
            longitude: null,
            accuracyM: null,
            locatedAt: null,
            mocked: null,
            source: null,
          });
        }
      }
      setMediaVersion((version) => version + 1);
      /*
       * **And the shared summary.** `mediaVersion` only re-reads this parcel's own list; the store
       * holds the number every other surface shows — the chip, the badge, Ajustes and the Centro
       * de sincronización. Without this it stayed as it was until the next synchronisation or
       * pull-to-refresh: observed on the emulator on 19 November 2026 with the chip reading
       * *2 por sincronizar* while the phone held three things.
       *
       * What this is **not**: a data-loss fix. The sign-out refusal does not read this number —
       * since ADR-028's hardening it calls `summarisePendingWork` against the database at the
       * moment of the tap, precisely because a snapshot can be stale (`screens/settings.tsx`).
       * The defect here is a count a technician reads, which is reason enough.
       */
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("mobile.captureFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Label>{pack.campaign.name}</Label>
          <Title>
            {t("mobile.parcel")} {assignment.parcelCode}
          </Title>
          <Body muted>
            {[
              assignment.sectorLabel,
              assignment.chainageLabel
                ? `${t("mobile.chainageAbbrev")} ${assignment.chainageLabel}`
                : null,
              assignment.side
                ? t(`vocabulary.parcelSide.${assignment.side}` as "vocabulary.parcelSide.left")
                : null,
            ]
              .filter(Boolean)
              .join(" · ") || t("mobile.noContext")}
          </Body>
          {/*
              El propietario que nombra la cartografía (ADR-062, ADR-064).
              Tres estados y no dos. Ausente del todo: el servidor no lo mandó, y la pantalla no
              dice nada en vez de afirmar que no hay propietario. Presente con valor: la grafía
              entregada, etiquetada como de otro y por confirmar. Presente sin valor: el archivo no
              nombra a nadie, y eso se dice con esas palabras — nunca con un hueco que se lea como
              un fallo de descarga.
          */}
          {assignment.ownerReference !== null ? (
            <View style={styles.ownerReference}>
              <Label>{t("mobile.ownerReference")}</Label>
              <Body>{assignment.ownerReference.value ?? t("mobile.ownerReferenceMissing")}</Body>
              <Body muted>{t("mobile.ownerReferenceNote")}</Body>
            </View>
          ) : null}
        </View>

        {/*
            A correction revisit says what it is and why, and nothing about the previous answers
            (ADR-038). The reason is a coordinator's own words; the old response stays on the
            server, where reading it is a permission this technician does not hold.
        */}
        {assignment.correctsAssignmentId !== null ? (
          <>
            <Chip text={t("mobile.correctionRevisit")} tone="warn" />
            <Notice text={t("mobile.correctionNotice")} tone="warn" />
            {assignment.correctionReason ? (
              <Body muted>
                {t("mobile.correctionWhy", { reason: assignment.correctionReason })}
              </Body>
            ) : null}
          </>
        ) : null}
        {assignment.revokedAt ? <Notice text={t("mobile.assignmentRevoked")} tone="crit" /> : null}
        {offlineState === "expired" ? (
          <Notice text={t("mobile.offlineExpired")} tone="crit" />
        ) : null}
        {message ? <Notice text={message} tone="crit" /> : null}

        <Card>
          {/*
            El título operativo, entero y sin cortar. *Mi trabajo* muestra una versión recortada
            para poder elegir entre tres fichas en un teléfono (`core/sheet-title.ts`); éste es el
            sitio que dice qué ficha es, así que aquí no se abrevia nada.

            El rótulo decía *«como lo entregó la consultoría»* y dejó de ser cierto el 17 de
            diciembre de 2026: la coordinación pidió que el producto no repita
            *«/ ADQUISICIÓN DE TIERRAS»*, y el documento entregado la sigue imprimiendo. Un rótulo
            que atribuye a la consultoría un título que el producto acortó es peor que no tener
            rótulo, porque lo que afirma es comprobable y es falso.
          */}
          <Label>{looseCopy(locale).sheetOfficialTitle}</Label>
          <Heading>{pack.campaign.surveyVersion.templateName}</Heading>
          <Body muted>
            {t("common.version")} {pack.campaign.surveyVersion.versionLabel}
          </Body>
          <Chip
            text={t("mobile.questions", { count: pack.campaign.surveyVersion.questions.length })}
          />
          {/*
            ## Why this sheet needs a person, said *here* (TD-187)
            Checked on 15 dec 2026 with work from a closed campaign: this screen showed the title,
            **Versión v1**, the 79 questions and the photograph section, and **no action and no
            reason**. Nothing had been lost — the server held those responses and coordination read
            them from the web — but a technician standing in the road could not tell that, could
            not see the answers (a permission they do not hold, SECURITY.md §10b), and was not told
            the one thing that would have let them finish the work: that it has to be captured
            again, here, against the version in force.

            The sentence comes from the same derivation the list uses, so the two cannot drift.
          */}
          {attentionReason !== null ? (
            <Notice text={looseCopy(locale)[`attention${attentionReason}`]} tone="warn" />
          ) : null}
        </Card>

        <Card>
          <Heading>{t("mobile.photographs")}</Heading>
          {/* The distinction that matters on a phone with no signal: *on the device* is not
           *the server has it*, and a photograph waiting for a connection is safe. */}
          <Body muted>{t("mobile.photographsNote")}</Body>
          <Body muted>{t("mobile.photographsGalleryHint")}</Body>
          {media.length === 0 ? (
            <Body muted>{t("mobile.noPhotographs")}</Body>
          ) : (
            <View style={styles.mediaList}>
              {media.map((item) => {
                const hold = mediaHoldReason(item);
                /*
                 * The state, and — only when it adds something — why it is not moving. A chip
                 * that repeated *Pendiente de subida · lista para enviarse* on every photograph
                 * would bury the one that is actually stuck.
                 */
                const needsAction = mediaHoldNeedsAction(hold);
                return (
                  <Chip
                    key={item.localId}
                    text={`${t(`vocabulary.mediaKind.${item.kind}` as "vocabulary.mediaKind.parcel")} · ${t(
                      `vocabulary.mediaState.${mediaStateFor({
                        ...item,
                        attempts: item.attempts,
                      })}` as "vocabulary.mediaState.PENDING_UPLOAD",
                    )}${item.source === null ? "" : ` · ${t(`vocabulary.mediaSource.${item.source}` as "vocabulary.mediaSource.camera")}`}${
                      needsAction
                        ? ` · ${t(`vocabulary.mediaHold.${hold}` as "vocabulary.mediaHold.ready")}`
                        : ""
                    }`}
                    tone={needsAction ? "warn" : "neutral"}
                  />
                );
              })}
            </View>
          )}
          {/*
            The one hold a technician has to resolve, said in the place where they would resolve
            it (ADR-032). A photograph taken before the visit was started has no visit to belong
            to; it is safe on the device and it will never leave until there is one. Before this
            notice existed the screen said only *Pendiente de subida*, which was true and told
            nobody anything: predio 100's photograph sat there across three synchronisations on
            26 November 2026 while the server had neither the visit nor the photograph.
          */}
          {media.some((item) => mediaHoldNeedsAction(mediaHoldReason(item))) ? (
            <Notice text={t("mobile.photographsNeedVisit")} tone="warn" />
          ) : null}
          {/*
            A photograph is evidence of a visit (ADR-032), so «may I photograph this?» and «may I
            visit this?» are one question and one function answers both. Offering the camera over
            a response the server already holds would accumulate photographs with no visit to
            belong to, and every declaration of them would be refused.
          */}
          {photographs.kind === "refused" ? (
            <Notice
              text={looseCopy(locale)[CAPTURE_REFUSAL_COPY[photographs.reason]]}
              tone="warn"
            />
          ) : (
            <View style={styles.mediaActions}>
              {(["parcel", "affectation", "access"] as const).map((kind) => (
                <View key={kind} style={styles.mediaGroup}>
                  <Label>
                    {t(`vocabulary.mediaKind.${kind}` as "vocabulary.mediaKind.parcel")}
                  </Label>
                  <Button
                    disabled={busy || offlineState === "expired"}
                    label={looseCopy(locale).takePhotograph}
                    onPress={() => void capturePhotograph(kind, "camera")}
                    tone="secondary"
                  />
                  <Button
                    disabled={busy || offlineState === "expired"}
                    label={t("mobile.photographsGallery")}
                    onPress={() => void capturePhotograph(kind, "gallery")}
                    tone="secondary"
                  />
                </View>
              ))}
            </View>
          )}
        </Card>

        <View style={styles.actions}>
          {/*
            Above the capture actions on purpose: finding the parcel comes before working it, and
            a technician who is lost is not going to start a ficha first.
          */}
          <Button
            label={t("mobile.mapTitle")}
            onPress={() => onLocateParcel(assignment.id)}
            tone="secondary"
          />
          {hasLocalWork ? (
            <Button
              label={t("mobile.continueSurvey")}
              onPress={() => onOpenSurvey(assignment.id)}
            />
          ) : capture.kind === "refused" ? (
            /*
             * Refused, with the reason, and **nothing is offered instead**. No *Iniciar* over a
             * response the server already holds, and no answer either: that the interview was
             * submitted is not what it said, and reading a household's response is a permission
             * this technician does not hold (SECURITY.md §10b).
             */
            <>
              <Notice
                text={looseCopy(locale)[CAPTURE_REFUSAL_COPY[capture.reason]]}
                tone={capture.reason === "revoked" ? "crit" : "warn"}
              />
              {capture.reason === "already_submitted" ? (
                <Body muted>{looseCopy(locale).responseOnServer}</Body>
              ) : null}
            </>
          ) : (
            <Button
              disabled={busy || offlineState === "expired"}
              hint={t("vocabulary.locationOutcome.captured")}
              label={busy ? t("mobile.startingVisit") : t("mobile.startVisit")}
              onPress={() => void startVisit()}
            />
          )}
          <Button label={t("common.back")} onPress={onBack} tone="secondary" />
        </View>
      </ScrollView>
    </Screen>
  );
}

/**
 * Ask once, and record the answer honestly.
 *
 * Four outcomes, and three of them are "no coordinate". A denied permission is not retried in a
 * loop and never becomes a fabricated point: the visit is recorded with *why* it has no location,
 * which is a fact the study can read later.
 */

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.md },
  header: { gap: theme.space.xs },
  actions: { gap: theme.space.sm, marginTop: theme.space.md },
  mediaList: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.xs },
  mediaActions: { gap: theme.space.md },
  mediaGroup: { gap: theme.space.xs },
  ownerReference: { gap: theme.space.xs, marginTop: theme.space.sm },
});
