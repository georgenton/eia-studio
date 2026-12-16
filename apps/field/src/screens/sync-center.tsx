import type { ConflictReason } from "@eia/field-sync-contract";
import type { Translator } from "@eia/i18n";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import { looseCopy } from "../core/loose-copy";
import { countPendingWork } from "../core/project-switch";
import { pendingCommands, type OutboxRow } from "../db/repo";
import { listQuarantinedWork, type QuarantinedWorkRow } from "../db/work-scope-repo";
import { useLocaleState, useT } from "../i18n";
import { useField } from "../store";
import { theme } from "../theme";
import { Body, Button, Card, Chip, Heading, Label, Notice, Screen, Title } from "../ui";

/**
 * The screen a technician opens when they want to know whether their day arrived.
 *
 * It answers in counts and in plain sentences: how many commands are waiting, what failed and why,
 * which assignments need somebody to look. It deliberately shows **no answer content** — a
 * diagnostics screen that prints what a household said is a second, unprotected copy of the
 * response.
 */
export function SyncCenterScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  const {
    db,
    pending,
    online,
    syncing,
    sync,
    lastSyncAt,
    lastOutcome,
    assignments,
    workPack,
    pendingWork,
    invitations,
  } = useField();
  const { locale } = useLocaleState();
  const copy = looseCopy(locale);
  const [queue, setQueue] = useState<ReadonlyArray<OutboxRow>>([]);
  /*
   * Work set aside because the server is no longer the base this device downloaded from
   * (`db/work-scope-repo.ts`). Read here and nowhere else in the sync path: nothing sends it.
   */
  const [setAside, setSetAside] = useState<ReadonlyArray<QuarantinedWorkRow>>([]);

  useEffect(() => {
    if (!db) return;
    void pendingCommands(db, 50).then(setQueue);
    void listQuarantinedWork(db).then(setSetAside);
  }, [db, pending, syncing]);

  /** The same arithmetic as Mi trabajo, Ajustes and the sign-out refusal. */
  const undelivered = countPendingWork(pendingWork);

  /*
   * Deliveries a person has to look at. They stay here after another sync, because
   * `REQUIRES_REVIEW` is not a transport failure that clears itself — the outbox has stopped
   * retrying them on purpose.
   */
  const needsReview = invitations.filter(
    (invitation) =>
      invitation.attemptState === "REQUIRES_REVIEW" || invitation.attemptState === "SYNC_ERROR",
  );

  const conflicted = assignments.filter(
    (assignment) => assignment.surveyState === "CONFLICT" || assignment.revokedAt !== null,
  );

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Label>{t("mobile.syncCentre")}</Label>
          <Title>{t("mobile.syncCentre")}</Title>
          <View style={styles.chips}>
            <Chip
              text={online ? t("systemState.online") : t("systemState.offline")}
              tone={online ? "ok" : "warn"}
            />
            <Chip
              text={
                undelivered === 0
                  ? t("mobile.noPending")
                  : t("mobile.pendingCount", { count: undelivered })
              }
              tone={undelivered === 0 ? "ok" : "warn"}
            />
          </View>
          <Body muted>
            {lastSyncAt
              ? t("mobile.lastSync", { when: new Date(lastSyncAt).toLocaleString(t.locale) })
              : t("mobile.neverSynced")}
          </Body>
          {workPack === null ? null : (
            <Body muted>
              {t("mobile.activeProject")}: {workPack.project.projectName}
            </Body>
          )}
          {pendingWork.pendingEvidence > 0 ? (
            <Body muted>
              {pendingWork.pendingEvidence} {t("mobile.pendingPendingEvidence")}
            </Body>
          ) : null}
          {/*
            "Órdenes pendientes" below is the command queue, and it is honestly labelled. What
            this screen was missing is everything that is *not* a queued command: a photograph
            still uploading, a draft never submitted, and an order the server refused, which no
            amount of waiting will clear. Naming them here is what makes the four screens agree.
          */}
          {pendingWork.pendingMedia > 0 ? (
            <Body muted>{t("mobile.syncPendingMedia", { count: pendingWork.pendingMedia })}</Body>
          ) : null}
          {/*
            ## *Por completar* and *por enviar* are not the same debt (TD-187)
            This line read *«4 ficha(s) sin enviar»* over `unsyncedSurveys`, which counts drafts
            too, beside *«Órdenes pendientes: nada pendiente»*. Both sentences were true and
            together they were misleading: four half-typed forms were named as a delivery debt, so
            a technician waited for a connection that could not discharge them.

            Two counts now, each with its own sentence, and `unsyncedSurveys` is untouched —
            `countPendingWork`, the sign-out refusal and the project-switch block all ask *is this
            phone holding work?*, and a draft is work.
          */}
          {pendingWork.unsyncedSurveys - pendingWork.draftSurveys > 0 ? (
            <Body muted>
              {t("mobile.syncUnsentSurveys", {
                count: pendingWork.unsyncedSurveys - pendingWork.draftSurveys,
              })}
            </Body>
          ) : null}
          {pendingWork.draftSurveys > 0 ? (
            <Body muted>{t("mobile.syncDraftSurveys", { count: pendingWork.draftSurveys })}</Body>
          ) : null}
          {/*
            Not a failure and not a queue that is stuck: a ficha deliberately held back until the
            photograph of its visit has been delivered, because a closed visit cannot afterwards
            accept one (`core/outbox-policy.ts`).
          */}
          {lastOutcome && lastOutcome.withheldForMedia > 0 ? (
            <Body muted>
              {t("mobile.syncWithheldForMedia", { count: lastOutcome.withheldForMedia })}
            </Body>
          ) : null}
          {/*
            A photograph taken before its visit was started. The synchronisation has always
            skipped these — correctly, since there is no visit for the server to attach them to —
            and until now it skipped them in silence, which is how predio 100's photograph spent
            three synchronisations looking like an ordinary pending upload (ADR-032).

            A warning rather than a muted line, because it is the only pending item on this screen
            that waiting will not clear.
          */}
          {lastOutcome && lastOutcome.mediaHeldForVisit > 0 ? (
            <Notice
              text={t("mobile.syncHeldForVisit", { count: lastOutcome.mediaHeldForVisit })}
              tone="warn"
            />
          ) : null}
          {/*
            **The server refused the whole queue because it names another base** (TD-166).
            First on this screen, above every count, because it is the only line here that changes
            what the counts mean: nothing was sent, nothing was lost, and waiting will not help.
            It says so in those words and tells the technician to speak to the coordination rather
            than to clear anything.
          */}
          {lastOutcome?.staleGeneration === true ? (
            <Notice text={t("mobile.syncStaleGeneration")} tone="crit" />
          ) : null}
          {pendingWork.outboxFailed > 0 ? (
            <Notice
              text={t("mobile.syncNeedsAttention", { count: pendingWork.outboxFailed })}
              tone="warn"
            />
          ) : null}
        </View>

        {/*
         * **Two counts, never one.** What this phone still holds is not what the server confirmed,
         * and the screen says which is which — because the one sentence nothing in this
         * application may imply is that clearing the server empties a disconnected phone. It
         * cannot: a device learns of a change at its next contact and not before, exactly as
         * ADR-028 records for a revoked account.
         */}
        <Card>
          <Heading>{copy.deviceVsServerHeading}</Heading>
          <Body muted>{copy.deviceVsServerBody}</Body>
          <Body>
            {undelivered} {copy.deviceStillHas}
          </Body>
          <Body muted>{copy.serverClearingNote}</Body>
          {setAside.length > 0 ? (
            <>
              <Notice
                text={`${setAside.length} ${copy.setAsideCount}. ${copy.setAsideBody}`}
                tone="warn"
              />
              <Body muted>{copy.setAsideKeptPrivate}</Body>
              {/* A reference and a kind. No answer content: this screen prints none, ever. */}
              {setAside.map((item) => (
                <Body key={item.id} muted>
                  {item.reference ?? item.kind}
                </Body>
              ))}
            </>
          ) : null}
        </Card>

        {lastOutcome?.error ? <Notice text={lastOutcome.error} tone="warn" /> : null}

        <Card>
          <Heading>{t("mobile.pendingCommands")}</Heading>
          {queue.length === 0 ? (
            <Body muted>{t("mobile.nothingPending")}</Body>
          ) : (
            queue.map((row) => (
              <View key={row.commandId} style={styles.row}>
                <Body>{describe(t, row.commandType)}</Body>
                <Body muted>
                  {row.attempts === 0
                    ? t("mobile.queued")
                    : `${t("mobile.attempts", { count: row.attempts })}${
                        row.lastError ? ` · ${row.lastError}` : ""
                      }`}
                </Body>
              </View>
            ))
          )}
        </Card>

        {needsReview.length > 0 ? (
          <Card>
            <Heading>{t("mobile.deliveryStateREQUIRES_REVIEW")}</Heading>
            <Body muted>{t("mobile.needsReviewBody")}</Body>
            {needsReview.map((invitation) => (
              <View key={invitation.id} style={styles.row}>
                {/*
                 * The parcel and the state, and nothing else. Not the recipient's label, not the
                 * technician's note, not the coordinates, not a filename: a diagnostics screen is
                 * photographed and sent to support.
                 */}
                <Body>
                  {t("mobile.parcel")} {invitation.parcelCode}
                </Body>
                <Body muted>
                  {t(
                    `mobile.deliveryState${invitation.attemptState ?? "SAVED"}` as "mobile.deliveryStateSAVED",
                  )}
                </Body>
              </View>
            ))}
          </Card>
        ) : null}

        {conflicted.length > 0 ? (
          <Card>
            <Heading>{t("mobile.needsReview")}</Heading>
            <Body muted>{t("mobile.needsReviewBody")}</Body>
            {conflicted.map((assignment) => (
              <View key={assignment.id} style={styles.row}>
                <Body>
                  {t("mobile.parcel")} {assignment.parcelCode}
                </Body>
                {/*
                 * What the server said, preferred over the closed vocabulary.
                 *
                 * A `conflictReason` has one translated label per member, which is right when the
                 * reason is one of five. A refusal carries free Spanish the server wrote for this
                 * case — *ya fue enviada con otras respuestas desde otro dispositivo* — and that
                 * sentence is the difference between a technician who knows what to do and one
                 * reading *no se pudo enviar*.
                 */}
                <Body muted>
                  {assignment.lastMessage ??
                    (assignment.conflictReason
                      ? t(
                          `mobile.conflictReason.${assignment.conflictReason as ConflictReason}` as "mobile.conflictReason.campaign_closed",
                        )
                      : t("mobile.localSurveyState.CONFLICT"))}
                </Body>
              </View>
            ))}
          </Card>
        ) : null}

        <Button
          disabled={!online || syncing}
          label={syncing ? t("mobile.syncing") : t("mobile.syncNow")}
          onPress={() => void sync()}
        />
        <Button label={t("common.back")} onPress={onBack} tone="secondary" />
      </ScrollView>
    </Screen>
  );
}

/**
 * A command type as a sentence. The catalogue's keys carry no dots — lookup is by dotted path —
 * so the mapping from the wire's `visit.start` to `mobile.commandType.visitStart` lives here.
 */
function describe(t: Translator, commandType: string): string {
  switch (commandType) {
    case "visit.start":
      return t("mobile.commandType.visitStart");
    case "survey.upsert_draft":
      return t("mobile.commandType.surveyUpsertDraft");
    case "survey.submit":
      return t("mobile.commandType.surveySubmit");
    case "visit.finish":
      return t("mobile.commandType.visitFinish");
    case "socialization.delivery.record":
      return t("mobile.commandDelivery");
    default:
      return commandType;
  }
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.md },
  header: { gap: theme.space.xs },
  chips: { flexDirection: "row", gap: theme.space.sm, flexWrap: "wrap" },
  row: { paddingVertical: theme.space.sm, borderTopWidth: 1, borderTopColor: theme.hairline },
});
