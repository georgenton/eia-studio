import { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, TextInput, View } from "react-native";

import { looseCopy } from "../core/loose-copy";
import { countPendingWork } from "../core/project-switch";
import { downloadProject } from "../sync/engine";
import { useLocaleState, useT } from "../i18n";
import { useField } from "../store";
import { theme } from "../theme";
import { Body, Button, Card, Chip, Heading, Label, Notice, Screen, Title } from "../ui";
import type { LocalAssignmentRow } from "../db/repo";
import type { LocalInvitationRow } from "../db/repo-v4";
import type { LooseCaptureRow } from "../db/loose-repo";

/**
 * The visible rows, in the order they came, grouped by the sheet each is for.
 *
 * Insertion order rather than sorted: the list is already ordered by chainage and parcel code,
 * which is the order a technician drives, and the groups follow the order their first parcel
 * appears in. `showHeading` is false when there is only one group, so the single-instrument
 * screen is exactly what it was.
 */
function groupByInstrument(rows: ReadonlyArray<LocalAssignmentRow>): ReadonlyArray<{
  instrument: string | null;
  items: ReadonlyArray<LocalAssignmentRow>;
  showHeading: boolean;
}> {
  const groups: Array<{ instrument: string | null; items: LocalAssignmentRow[] }> = [];
  for (const row of rows) {
    const found = groups.find((group) => group.instrument === row.instrumentName);
    if (found) found.items.push(row);
    else groups.push({ instrument: row.instrumentName, items: [row] });
  }
  const showHeading = groups.length > 1;
  return groups.map((group) => ({ ...group, showHeading }));
}

/**
 * *Mi trabajo* — the list a technician opens standing beside a road.
 *
 * It shows two states per row and never merges them: what the **server** thinks of the assignment,
 * and what this **device** holds. A row that says *Enviada en el dispositivo · pendiente de
 * sincronización* is telling the truth about both, and that sentence is the reason this
 * application exists.
 */
export function MyWorkScreen({
  onOpen,
  onOpenInvitation,
  onChooseProject,
  onNewLooseCapture,
  onOpenLooseCapture,
}: {
  onOpen: (assignmentId: string) => void;
  onOpenInvitation: (invitationId: string) => void;
  onChooseProject: () => void;
  onNewLooseCapture: () => void;
  onOpenLooseCapture: (captureId: string) => void;
}) {
  const t = useT();
  const { locale } = useLocaleState();
  const copy = looseCopy(locale);
  const {
    workPack,
    pack,
    assignments,
    invitations,
    pendingWork,
    online,
    syncing,
    sync,
    refresh,
    db,
    offlineState,
    looseCaptures,
    looseWork,
    syncPause,
    resumeSync,
  } = useField();
  /*
   * What the chip counts.
   *
   * It used to count `sync_outbox` rows in state PENDING, and that is not what a technician reads
   * it as. With a photograph still on the phone the chip said **Todo sincronizado** — reproduced
   * on the emulator on 19 November 2026 — while the parcel itself still said *Pendiente de
   * subida*. A chip that says the day is delivered when it is not is worse than no chip.
   *
   * `countPendingWork` is the same arithmetic the sign-out guard uses, so the two cannot drift.
   */
  const undelivered = countPendingWork(pendingWork);

  const [query, setQuery] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  /*
   * Re-download the active road's work. **Choosing** a road is the selector's job, and a device
   * with none is sent there rather than having one picked for it.
   */
  const download = async () => {
    if (!db || !workPack) {
      onChooseProject();
      return;
    }
    const result = await downloadProject(db, {
      tenantSlug: workPack.project.tenantSlug,
      projectSlug: workPack.project.projectSlug,
    });
    setMessage(result.ok ? t("mobile.workUpdated") : result.message);
    await refresh();
  };

  const needle = query.trim().toLowerCase();
  const visibleInvitations = invitations.filter(
    (invitation) =>
      needle === "" ||
      invitation.parcelCode.toLowerCase().includes(needle) ||
      invitation.eventTitle.toLowerCase().includes(needle),
  );
  const visible = assignments.filter(
    (assignment) =>
      needle === "" ||
      assignment.parcelCode.toLowerCase().includes(needle) ||
      (assignment.sectorLabel ?? "").toLowerCase().includes(needle) ||
      (assignment.chainageLabel ?? "").includes(needle),
  );

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl onRefresh={() => void sync()} refreshing={syncing} />}
      >
        <View style={styles.header}>
          <Label>{workPack?.project.projectName ?? t("mobile.downloadedWork")}</Label>
          <Title>{t("mobile.myWork")}</Title>
          <View style={styles.chips}>
            <Chip
              text={online ? t("systemState.online") : t("systemState.offline")}
              tone={online ? "ok" : "warn"}
            />
            <Chip
              text={
                undelivered === 0
                  ? t("mobile.allSynced")
                  : t("mobile.pendingCount", { count: undelivered })
              }
              tone={undelivered === 0 ? "ok" : "warn"}
            />
          </View>
        </View>

        {offlineState === "expired" ? (
          <Notice text={t("mobile.offlineExpired")} tone="crit" />
        ) : offlineState === "expiring" ? (
          <Notice text={t("mobile.offlineExpiring")} tone="warn" />
        ) : null}

        {/*
         * Synchronisation has stopped and a retry cannot help: say which cause it is, and offer
         * the one action that can. Until this existed a 401 retried for ever behind a count that
         * would not go down (`core/outbox-policy.ts`). Every draft and every photograph is kept.
         */}
        {syncPause !== null ? (
          <Card>
            <Notice
              text={
                syncPause === "reauthenticate" ? copy.pausedReauthenticate : copy.pausedUploadLink
              }
              tone="warn"
            />
            <Button label={copy.resumeSync} onPress={() => void resumeSync()} tone="secondary" />
          </Card>
        ) : null}

        {message ? <Notice text={message} tone="ok" /> : null}

        <TextInput
          accessibilityLabel={t("common.search")}
          onChangeText={setQuery}
          placeholder={t("mobile.searchPlaceholder")}
          style={styles.search}
          value={query}
        />

        {/*
         * Two kinds of work, never merged. A technician's surveys and their invitations are
         * different jobs with different states, and one list with one counter would answer
         * neither question. A project with no survey work shows no campaign at all rather
         * than an empty one — `pack` is null in that case, by design.
         */}
        <Label>{t("mobile.surveys")}</Label>
        {pack === null ? (
          <Card>
            <Body muted>{t("mobile.noSurveyWork")}</Body>
          </Card>
        ) : visible.length === 0 ? (
          <Card>
            <Heading>{t("mobile.noAssignments")}</Heading>
            <Body muted>{t("mobile.noAssignmentsBody")}</Body>
          </Card>
        ) : (
          /*
           * Grouped by sheet, and **only** when the technician holds more than one (migración
           * 0065). One parcel can need afectaciones and precio comercial on the same morning, and
           * two rows reading *P-003* with nothing between them is the worst version of that: what
           * is being opened has to be legible before it is opened. With a single instrument the
           * heading would be furniture on a phone held in one hand, so it is not drawn.
           */
          groupByInstrument(visible).map((group) => (
            <View key={group.instrument ?? "sin-ficha"}>
              {group.showHeading ? (
                <Label>
                  {group.instrument ?? pack.campaign.surveyVersion.templateName} ·{" "}
                  {t("mobile.pendingOfTotal", {
                    pending: String(
                      group.items.filter(
                        (row) =>
                          row.surveyState !== "SYNCED" && row.surveyState !== "READY_TO_SYNC",
                      ).length,
                    ),
                    total: String(group.items.length),
                  })}
                </Label>
              ) : null}
              {group.items.map((assignment) => (
                <AssignmentRow assignment={assignment} key={assignment.id} onOpen={onOpen} />
              ))}
            </View>
          ))
        )}

        {/*
         * ## Encuestas sueltas — a list of its own, and never a merged one
         *
         * Separate from *Mis predios* because they are a different kind of thing: nobody handed
         * them out, nothing can revoke them, and they survive every pack refresh.
         *
         * **Two interviews of the same form are two rows.** They are told apart by their folio and
         * by the reference the technician typed, and they are never deduplicated by a coincidence
         * of words or of position — two households at one assembly write the same place name, and
         * merging them would throw an interview away.
         */}
        <Label>{copy.sectionTitle}</Label>
        {looseCaptures.length === 0 ? (
          <Card>
            <Heading>{copy.sectionEmpty}</Heading>
            <Body muted>{copy.sectionEmptyBody}</Body>
          </Card>
        ) : (
          looseCaptures
            .filter(
              (capture) =>
                needle === "" ||
                capture.folio.toLowerCase().includes(needle) ||
                (capture.context.placeReference ?? "").toLowerCase().includes(needle) ||
                (capture.context.communityLabel ?? "").toLowerCase().includes(needle),
            )
            .map((capture) => (
              <LooseRow
                capture={capture}
                copy={copy}
                key={capture.id}
                onOpen={onOpenLooseCapture}
              />
            ))
        )}
        <Button
          /*
           * Offered only when the device can actually name a questionnaire to open. A build that
           * would have to guess must not offer to start an interview against nothing.
           */
          disabled={looseWork === null || looseWork.surveys.length === 0}
          label={copy.newCapture}
          onPress={onNewLooseCapture}
          tone="secondary"
        />

        <Label>{t("mobile.invitations")}</Label>
        {visibleInvitations.length === 0 ? (
          <Card>
            <Heading>{t("mobile.noInvitations")}</Heading>
            <Body muted>{t("mobile.noInvitationsBody")}</Body>
          </Card>
        ) : (
          visibleInvitations.map((invitation) => (
            <InvitationRow invitation={invitation} key={invitation.id} onOpen={onOpenInvitation} />
          ))
        )}

        <View style={styles.actions}>
          <Button
            disabled={!online || syncing}
            hint={t("mobile.syncNow")}
            label={syncing ? t("mobile.syncing") : t("mobile.syncNow")}
            onPress={() => void sync()}
          />
          <Button
            disabled={!online}
            label={t("mobile.refreshWork")}
            onPress={() => void download()}
            tone="secondary"
          />
          <Button label={t("mobile.changeProject")} onPress={onChooseProject} tone="secondary" />
        </View>
      </ScrollView>
    </Screen>
  );
}

function AssignmentRow({
  assignment,
  onOpen,
}: {
  assignment: LocalAssignmentRow;
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const revoked = assignment.revokedAt !== null;
  return (
    <Card onPress={() => onOpen(assignment.id)}>
      <Heading>
        {t("mobile.parcel")} {assignment.parcelCode}
      </Heading>
      {/* A revisit is not a second household (ADR-038); the row says so before it is opened. */}
      {assignment.correctsAssignmentId !== null ? (
        <Chip text={t("mobile.correctionRevisit")} tone="warn" />
      ) : null}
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
      <View style={styles.chips}>
        <Chip
          text={t(
            `mobile.localSurveyState.${assignment.surveyState}` as "mobile.localSurveyState.DRAFT",
          )}
          tone={
            assignment.surveyState === "SYNCED"
              ? "ok"
              : assignment.surveyState === "CONFLICT" || assignment.surveyState === "SYNC_ERROR"
                ? "crit"
                : assignment.surveyState === "NOT_STARTED"
                  ? "neutral"
                  : "warn"
          }
        />
        {revoked ? <Chip text={t("mobile.localSurveyState.CONFLICT")} tone="crit" /> : null}
      </View>
    </Card>
  );
}

/**
 * One invitation, with the two states that must not be merged: what the **server** last said
 * about it, and what this **device** holds against it.
 *
 * `REQUIRES_REVIEW` stays visible after another sync, because it is not a transport failure
 * that will clear itself — a person has to look at it.
 */
function InvitationRow({
  invitation,
  onOpen,
}: {
  invitation: LocalInvitationRow;
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const state = invitation.attemptState;
  return (
    <Card onPress={() => onOpen(invitation.id)}>
      <Heading>
        {t("mobile.parcel")} {invitation.parcelCode}
      </Heading>
      <Body>{invitation.eventTitle}</Body>
      <Body muted>
        {[
          new Date(invitation.startsAt).toLocaleString(),
          invitation.locationLabel,
          invitation.recipientLabel,
        ]
          .filter(Boolean)
          .join(" · ")}
      </Body>
      <View style={styles.chips}>
        {state === null ? (
          <Chip text={t("mobile.recordDelivery")} tone="neutral" />
        ) : (
          <Chip
            text={t(`mobile.deliveryState${state}` as "mobile.deliveryStateSAVED")}
            tone={
              state === "SYNCED"
                ? "ok"
                : state === "REQUIRES_REVIEW" || state === "SYNC_ERROR"
                  ? "crit"
                  : "warn"
            }
          />
        )}
        {invitation.revoked ? <Chip text={t("mobile.invitationRevoked")} tone="crit" /> : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.md },
  header: { gap: theme.space.xs },
  chips: { flexDirection: "row", gap: theme.space.sm, flexWrap: "wrap" },
  search: {
    minHeight: theme.touch,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: theme.radius,
    backgroundColor: theme.surface,
    paddingHorizontal: theme.space.md,
    fontSize: theme.font.body,
    color: theme.ink,
  },
  actions: { gap: theme.space.sm, marginTop: theme.space.md },
});

/**
 * One loose interview, identified the only two ways it can honestly be identified.
 *
 * **The folio and the reference the technician wrote.** No person's name appears here: an
 * interview is identified by where it happened, never by who answered — and `local_loose_capture`
 * has nowhere to put a respondent even if a screen wanted one.
 *
 * The photograph count is on the row because *did my two photographs attach to A and not to B?*
 * is the question the owner's own test asks, and answering it should not require opening anything.
 */
function LooseRow({
  capture,
  copy,
  onOpen,
}: {
  capture: LooseCaptureRow;
  copy: ReturnType<typeof looseCopy>;
  onOpen: (captureId: string) => void;
}) {
  // A **label for** the stored state, never the stored value (ADR-025, invariant 13). The key is
  // derived from the enum so a state the database can hold and the screen cannot name does not
  // compile.
  const stateLabel = copy[`state${capture.state}`];
  return (
    <Card onPress={() => onOpen(capture.id)}>
      <Heading>{capture.folio}</Heading>
      <Body muted>{capture.context.placeReference ?? copy.noReference}</Body>
      <Body muted>
        {[capture.instrumentName, capture.context.communityLabel].filter(Boolean).join(" · ")}
      </Body>
      <View style={styles.chips}>
        <Chip
          text={stateLabel}
          tone={
            capture.state === "SYNCED"
              ? "ok"
              : capture.state === "CONFLICT" || capture.state === "SYNC_ERROR"
                ? "crit"
                : "warn"
          }
        />
        {capture.photographs > 0 ? (
          <Chip text={`${capture.photographs} ${copy.photographCount}`} tone="ok" />
        ) : null}
        {/* The regime is a label for a stored value, never the stored value itself (ADR-025). */}
        <Chip text={copy.declaredRegime} tone="warn" />
      </View>
    </Card>
  );
}
