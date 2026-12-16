import { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, TextInput, View } from "react-native";

import { looseCopy } from "../core/loose-copy";
import {
  groupByParcel,
  hasUnidentifiedParcel,
  SHEET_ACTION_GLYPH,
  SHEET_STATE_GLYPH,
  type ParcelCard,
  type SheetState,
} from "../core/parcel-cards";
import { shortSheetLabel } from "../core/sheet-title";
import { countPendingWork } from "../core/project-switch";
import { surveySectionState } from "../core/survey-section-state";
import { downloadProject } from "../sync/engine";
import { useLocaleState, useT } from "../i18n";
import { useField } from "../store";
import { theme } from "../theme";
import { Body, Button, Card, Chip, Heading, Label, Notice, Screen, Title } from "../ui";
import type { LocalInvitationRow } from "../db/repo-v4";
import type { LooseCaptureRow } from "../db/loose-repo";
import type { TemporaryParcelRow } from "../db/temporary-repo";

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
  onDeclareTemporary,
  onLocateParcel,
}: {
  onOpen: (assignmentId: string) => void;
  onOpenInvitation: (invitationId: string) => void;
  onChooseProject: () => void;
  onNewLooseCapture: () => void;
  onOpenLooseCapture: (captureId: string) => void;
  onDeclareTemporary: () => void;
  onLocateParcel: (assignmentId: string) => void;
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
    temporaryParcels,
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

  /*
   * Which of the four the section is in, decided in one place and asserted in
   * `apps/field/test/survey-section-state.test.ts`. The condition used to be `pack === null` for
   * two different absences, which is the defect this replaces.
   */
  const sectionState = surveySectionState({
    hasProject: workPack !== null,
    hasSurveyWork: pack !== null,
    visibleCount: visible.length,
  });
  // Grouped after filtering, so a search for an abscissa leaves the matching predio's card whole.
  const cards = groupByParcel(visible);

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
        {sectionState === "no-project" ? (
          /*
           * ## Three absences, and they are not the same sentence
           *
           * This card used to read *«Este proyecto no tiene encuestas asignadas a ti ahora
           * mismo»* whenever `pack` was null, and on a phone that has downloaded nothing there is
           * no «este proyecto» to say that about: the sentence asserted a fact about the server
           * the device had never asked for. A technician reading it had been told their
           * coordinator gave them nothing, when what happened is that nobody pressed *Elegir vía*.
           *
           * Replacing the words fixed half of it and left the condition wrong, because `pack` is
           * only the **survey** half: a device can hold a `workPack` — a road, its invitations,
           * its loose questionnaires — with no campaign at all. So the condition is now `workPack`
           * for *nothing downloaded* and `pack` for *downloaded, no sheets for you here*, and the
           * second one does not offer to download anything, because the download already happened.
           *
           * A failed download is the third, and it is not this card: `download()` keeps whatever
           * the device already held and puts the reason in `message` above, so nothing that was
           * on screen disappears because the road was out of signal.
           */
          <Card>
            <Body muted>{t("mobile.noSurveyWork")}</Body>
            <Button
              label={t("mobile.noSurveyWorkAction")}
              onPress={onChooseProject}
              tone="secondary"
            />
          </Card>
        ) : sectionState === "no-sheets-here" ? (
          <Card>
            <Body muted>{t("mobile.noSurveyWorkHere")}</Body>
            <Button label={t("mobile.changeProject")} onPress={onChooseProject} tone="secondary" />
          </Card>
        ) : sectionState === "none-match" ? (
          <Card>
            <Heading>{t("mobile.noAssignments")}</Heading>
            <Body muted>{t("mobile.noAssignmentsBody")}</Body>
          </Card>
        ) : (
          /*
           * ## One card per **predio**, with its sheets inside it
           *
           * This list used to be grouped by the sheet: a heading per instrument, and under each
           * one a row reading *Predio 021*. A project runs one campaign per delivered sheet
           * (migración 0065), so three sheets for the same predio were three unrelated lines with
           * the same title in three places, and nothing said which was which.
           *
           * The grouping key is the server's `parcelId` and nothing else (`core/parcel-cards.ts`):
           * a code is unique per project and is retyped by people, a label is prose, and a
           * position in a list is not an identity. A row this device cannot identify stands alone
           * and says so — never «Predio 0», never merged with another by a coincidence of codes.
           */
          <>
            {hasUnidentifiedParcel(cards) ? (
              <Notice text={copy.parcelUnidentifiedBody} tone="warn" />
            ) : null}
            {cards.map((card) => (
              <ParcelCardView
                card={card}
                copy={copy}
                key={card.key}
                onLocate={onLocateParcel}
                onOpen={onOpen}
              />
            ))}
          </>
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

        {/*
         * ## Predios temporales — a third list, and labelled headings rather than tabs
         *
         * The order asked for *pestañas*. This screen has none and gains none: the three lists are
         * labelled sections in one scroll, which is what *Mis predios* and *Encuestas sueltas*
         * already were. Tabs would hide two thirds of the day's work behind a tap, and the thing a
         * technician does at a gate is read down the screen — a placeholder declared five minutes
         * ago has to be visible beside the interview that is about to be attached to it. The
         * deviation is recorded in `docs/FIELD_TEMPORARY_PARCELS.md`.
         *
         * **A folio is not a parcel code.** Every row says *referencia provisional*, the official
         * parcel count is untouched by anything on this list, and what Cartography decides is read
         * in the workspace: a phone that has been out of signal for a day would otherwise show a
         * decision somebody has since reversed.
         */}
        <Label>{t("mobile.temporarySection")}</Label>
        {temporaryParcels.length === 0 ? (
          <Card>
            <Heading>{t("mobile.temporaryEmpty")}</Heading>
            <Body muted>{t("mobile.temporaryEmptyBody")}</Body>
          </Card>
        ) : (
          temporaryParcels
            .filter(
              (row) =>
                needle === "" ||
                row.folio.toLowerCase().includes(needle) ||
                (row.context.placeReference ?? "").toLowerCase().includes(needle) ||
                (row.context.communityLabel ?? "").toLowerCase().includes(needle),
            )
            .map((row) => <TemporaryRow key={row.id} row={row} />)
        )}
        <Button
          label={t("mobile.temporaryDeclare")}
          onPress={onDeclareTemporary}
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

/**
 * The card of one predio: a header a technician can read at arm's length, and its sheets.
 *
 * ## What is on the header, and what is deliberately not
 *
 * The **code**, large, because that is what is painted on the stake and written on the delivered
 * sheet. Then the context — sector, abscissa, side — and the card's own state. *Ubicar predio*
 * sits on the header rather than inside a sheet, because where the predio is does not depend on
 * which form is being filled in.
 *
 * A predio this device cannot identify says exactly that, and offers the one action that fixes
 * it. It does **not** invent a number: «Predio 0» is a datum somebody would later read as one.
 *
 * ## The three sheets are independent, and the card must not imply otherwise
 *
 * Each row carries its own name, its own state and its own action, and submitting one changes
 * nothing about the others — `groupByParcel` derives each from its own assignment, so this is a
 * property of the data rather than a promise made by a screen. A sheet that is available and not
 * started is **not** a synchronisation debt and is not counted in `owed`, which is why a freshly
 * assigned predio shows three actions and *Nada pendiente de envío*.
 *
 * Collapsed by default past the first card? No: the sheets are the work. They are shown, and the
 * disclosure only removes them, because a technician who has to tap to discover that a predio
 * needs three forms will fill in one.
 */
function ParcelCardView({
  card,
  copy,
  onOpen,
  onLocate,
}: {
  card: ParcelCard;
  copy: ReturnType<typeof looseCopy>;
  onOpen: (id: string) => void;
  onLocate: (id: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(true);
  const context =
    [
      card.sectorLabel,
      card.chainageLabel ? `${t("mobile.chainageAbbrev")} ${card.chainageLabel}` : null,
      card.side ? t(`vocabulary.parcelSide.${card.side}` as "vocabulary.parcelSide.left") : null,
    ]
      .filter(Boolean)
      .join(" · ") || t("mobile.noContext");

  return (
    <Card>
      {/* A label for the state, with its glyph: never colour alone (ADR-025, ADR-029). */}
      <Title>
        {card.parcelId === null
          ? copy.parcelUnidentified
          : card.hasCode
            ? `${copy.parcelCardHeading} ${card.parcelCode}`
            : copy.parcelWithoutCode}
      </Title>
      <Body muted>{context}</Body>
      <View style={styles.chips}>
        {/*
         * **The breakdown, not one word.** This chip used to show `card.state` — the worst thing
         * any of the three sheets is doing — and with one sheet delivered and two untouched that
         * reads *Sin iniciar*, over a predio somebody has already filled in a form for. No single
         * word is true of three sheets in three states, so the card reads them out: *1 enviada ·
         * 2 disponibles*.
         *
         * `card.state` keeps its own job, which is the one state that must shout before the
         * counts are read.
         */}
        {card.state === "NEEDS_ATTENTION" ? (
          <Chip
            text={`${SHEET_STATE_GLYPH.NEEDS_ATTENTION} ${copy.sheetStateNEEDS_ATTENTION}`}
            tone="crit"
          />
        ) : null}
        {card.summary.map((part) => (
          <Chip
            key={part.state}
            text={`${SHEET_STATE_GLYPH[part.state]} ${part.count} ${
              part.count === 1 ? copy[`summaryOne${part.state}`] : copy[`summaryMany${part.state}`]
            }`}
            tone={sheetTone(part.state)}
          />
        ))}
        <Chip
          text={
            card.owed - card.owedDrafts === 0
              ? copy.owedNone
              : `${card.owed - card.owedDrafts} ${copy.owedSome}`
          }
          tone={card.owed - card.owedDrafts === 0 ? "ok" : "warn"}
        />
        {/* Kept apart from the one above: a draft is not waiting for signal, it is waiting for
            somebody to finish writing it, and telling a technician to synchronise it is advice
            that cannot work (TD-187). */}
        {card.owedDrafts === 0 ? null : (
          <Chip text={`${card.owedDrafts} ${copy.owedDrafts}`} tone="warn" />
        )}
      </View>

      <Button
        label={copy.locateParcel}
        onPress={() => onLocate(card.locateAssignmentId)}
        tone="secondary"
      />

      <Button
        label={open ? copy.hideSheets : copy.showSheets}
        onPress={() => setOpen(!open)}
        tone="secondary"
      />

      {open ? (
        <View style={styles.sheets}>
          <Label>{copy.sheetsHeading}</Label>
          {card.sheets.map((sheet, index) => (
            <Card key={sheet.assignmentId} onPress={() => onOpen(sheet.assignmentId)}>
              {/*
               * **A short label to choose by; the full title inside the sheet.** The delivered
               * names run to seventy characters — *FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA
               * ÁREAS AFECTADAS / ADQUISICIÓN DE TIERRAS* — and three of those wrapping over
               * three lines each is not a choice somebody makes beside a road. `shortSheetLabel`
               * **cuts** and marks the cut; it never rewords, abbreviates or renames, and the
               * assignment screen shows the consultancy's title in full.
               */}
              <Heading>
                {index + 1}. {shortSheetLabel(sheet.instrumentName) ?? copy.sheetUnnamed}
              </Heading>
              {/* A revisit is not a second household (ADR-038); the row says so unopened. */}
              {sheet.isCorrection ? (
                <Chip text={t("mobile.correctionRevisit")} tone="warn" />
              ) : null}
              {sheet.revoked ? <Chip text={copy.sheetRevoked} tone="crit" /> : null}
              {/*
               * Where the capture is, when it is not here. A response submitted from the web used
               * to read *Sin iniciar* with *Iniciar* offered beside it, because the device read
               * its own empty journal and nothing else. It says where the work is instead — and
               * says nothing about what was answered, which is a permission a technician does not
               * hold (SECURITY.md §10b).
               */}
              {!sheet.holdsLocalWork && sheet.remoteCapture !== "NONE" && !sheet.revoked ? (
                <Chip
                  text={
                    sheet.remoteCapture === "SUBMITTED_ELSEWHERE"
                      ? copy.sheetDeliveredElsewhere
                      : copy.sheetStartedElsewhere
                  }
                  tone={sheet.remoteCapture === "SUBMITTED_ELSEWHERE" ? "ok" : "warn"}
                />
              ) : null}
              <View style={styles.chips}>
                <Chip
                  text={`${SHEET_STATE_GLYPH[sheet.state]} ${copy[`sheetState${sheet.state}`]}`}
                  tone={sheetTone(sheet.state)}
                />
                {/*
                 * The action, as a word with an icon. Four of them, chosen from the sheet's real
                 * state rather than from its position: *Iniciar* on a predio nobody has begun,
                 * *Continuar borrador* on one half filled, *Revisar* on one that needs a person,
                 * *Ver ficha* on one already submitted and therefore no longer editable.
                 */}
                <Chip
                  text={`${SHEET_ACTION_GLYPH[sheet.action]} ${copy[`action${sheet.action}`]}`}
                  tone="neutral"
                />
              </View>
              {/*
               * **Why** it needs a person, and what to do about it (TD-187).
               *
               * A technician read *«! Requiere atención · Empezada en otro dispositivo»*, opened
               * the sheet, and found the questionnaire with no action and no explanation. The
               * word was true and useless: four situations shared it, and the one that happens
               * most — a draft stranded on another phone — has an answer the screen never gave,
               * which is that the sheet has to be captured again here. It is said in the list,
               * before the sheet is opened, because deciding to walk back to a house is a
               * decision taken standing in the road.
               */}
              {sheet.attentionReason !== null ? (
                <Body muted>{copy[`attention${sheet.attentionReason}`]}</Body>
              ) : null}
            </Card>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

/**
 * The tone of a state's chip, in one place rather than in two ternaries that can disagree.
 *
 * A colour is never the only mark: every chip carries `SHEET_STATE_GLYPH` and a word (ADR-025).
 */
function sheetTone(state: SheetState): "ok" | "warn" | "crit" | "neutral" {
  switch (state) {
    case "SYNCED":
      return "ok";
    case "NEEDS_ATTENTION":
      return "crit";
    case "NOT_STARTED":
      return "neutral";
    default:
      return "warn";
  }
}

/**
 * One invitation, with the two states that must not be merged: what the **server** last said
 * about it, and what this **device** holds against it.
 *
 * `REQUIRES_REVIEW` stays visible after another sync, because it is not a transport failure
 * that will clear itself — a person has to look at it.
 */
/**
 * One placeholder, as **this device** knows it.
 *
 * The folio is announced as a *referencia provisional* in both languages, never as a parcel number,
 * and there is no column here that could be read as one. The state is the phone's — saved here,
 * backed up on the server, refused — and the pending-Cartography line is a fact about every
 * placeholder rather than a decision read from a stale copy.
 */
function TemporaryRow({ row }: { row: TemporaryParcelRow }) {
  const t = useT();
  const where =
    [row.context.placeReference, row.context.communityLabel, row.context.neighbourReference]
      .filter(Boolean)
      .join(" · ") || t("mobile.noContext");
  return (
    <Card>
      <Heading>{t("mobile.temporaryFolio", { folio: row.folio })}</Heading>
      <Body muted>{where}</Body>
      <View style={styles.chips}>
        <Chip
          text={t(`mobile.temporaryState${row.state}` as "mobile.temporaryStatePENDING_PUSH")}
          tone={row.state === "DECLARED" ? "ok" : row.state === "SYNC_ERROR" ? "crit" : "warn"}
        />
        {/* True of every placeholder on this list, and the reason it is not a parcel yet. The
            chip says who looks at it, never what they settled: this device is not told the
            decision (temporary-repo.ts), so a chip claiming one would state what nobody here
            knows — and would keep stating it after Cartography had already resolved it. */}
        <Chip text={t("mobile.temporaryPendingCartography")} tone="neutral" />
        {row.linkedCaptures === 0 ? null : (
          <Chip
            text={t("mobile.temporaryLinkedCaptures", { count: row.linkedCaptures })}
            tone="neutral"
          />
        )}
      </View>
      <Body muted>{t("mobile.temporaryDecisionNotHere")}</Body>
    </Card>
  );
}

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
  sheets: { gap: theme.space.sm },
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
