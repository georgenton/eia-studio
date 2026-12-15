import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { authClient } from "./src/auth/client";
import { decideDeviceOwner, sessionUserId } from "./src/core/device-owner";
import { countPendingWork, retryableNow } from "./src/core/project-switch";
import { AssignmentScreen } from "./src/screens/assignment";
import { InvitationDeliveryScreen } from "./src/screens/invitation-delivery";
import { LooseCaptureScreen } from "./src/screens/loose-capture";
import { LooseNewScreen } from "./src/screens/loose-new";
import { TemporaryLinkScreen } from "./src/screens/temporary-link";
import { TemporaryNewScreen } from "./src/screens/temporary-new";
import { MyWorkScreen } from "./src/screens/my-work";
import { OtherTechnicianScreen } from "./src/screens/other-technician";
import { ParcelMapScreen } from "./src/screens/parcel-map";
import { ProjectSelectorScreen } from "./src/screens/project-selector";
import { SettingsScreen } from "./src/screens/settings";
import { SignInScreen } from "./src/screens/sign-in";
import { SurveyScreen } from "./src/screens/survey";
import { SyncCenterScreen } from "./src/screens/sync-center";
import { LocaleGate, useT } from "./src/i18n";
import { FieldProvider, useField } from "./src/store";
import { theme } from "./src/theme";
import { Body, Button, Notice, Screen, Title } from "./src/ui";

/**
 * Five screens and a stack of one.
 *
 * A router would be a dependency, a build step and a set of conventions in exchange for navigation
 * this application can express as a discriminated union. It is written out because it is small
 * enough to read in one sitting, which is worth more here than the generality.
 */
type Route =
  | { readonly name: "my-work" }
  | { readonly name: "assignment"; readonly assignmentId: string }
  | { readonly name: "survey"; readonly assignmentId: string }
  | { readonly name: "parcel-map"; readonly assignmentId: string }
  // Protocol v4 (ADR-041): a road to choose, and an invitation to deliver.
  | { readonly name: "projects" }
  | { readonly name: "delivery"; readonly invitationId: string }
  | { readonly name: "sync" }
  // An interview that has no predio (migración 0066): choose the sheet, then capture it.
  | { readonly name: "loose-new" }
  | { readonly name: "loose-capture"; readonly captureId: string }
  // A parcel the delivered cartography does not have (ADR-051): declare it, and place an
  // interview on it. `temporary-link` carries the capture because the placement is a statement
  // about that interview and about nothing else.
  | { readonly name: "temporary-new" }
  | { readonly name: "temporary-link"; readonly captureId: string }
  | { readonly name: "settings" };

export default function App() {
  return (
    <SafeAreaProvider>
      <FieldProvider>
        <Root />
      </FieldProvider>
    </SafeAreaProvider>
  );
}

function Root() {
  const { data: session, isPending } = authClient.useSession();
  const { db: database } = useField();
  return (
    <LocaleGate db={database}>
      <Routed session={session} sessionPending={isPending} />
    </LocaleGate>
  );
}

function Routed({ session, sessionPending }: { session: unknown; sessionPending: boolean }) {
  const t = useT();
  const [route, setRoute] = useState<Route>({ name: "my-work" });
  const {
    db,
    openError,
    openRetryable,
    retryOpen,
    sync,
    online,
    pendingWork,
    localOwnerUserId,
    refresh,
    syncPause,
  } = useField();
  /*
   * The fifth place this was counted differently.
   *
   * The badge read `sync_outbox` alone, so on 19 November 2026 the bar said
   * *Sincronizar ahora (1)* on the same screen whose chip said *2 por sincronizar*. One
   * arithmetic for all of them — the chip, Ajustes, the Centro de sincronización, the
   * sign-out refusal and this (`core/project-switch.ts`).
   */
  const pending = countPendingWork(pendingWork);
  /*
   * **A different number for the trigger**, and the difference is the point.
   *
   * `pending` is what this phone is holding, which is what the badge shows and what the sign-out
   * refusal protects. `deliverable` is what a request could actually move — a queued command, a
   * photograph, a delivery photograph. A refused order and an unsubmitted draft are in the first
   * and not the second (`core/project-switch.ts`).
   *
   * Triggering on the first made the trigger permanent: the attempt ran, changed nothing, ended,
   * and ending re-ran it. Observed on the emulator on 19 November 2026 with one saved draft.
   */
  const deliverable = retryableNow(pendingWork);
  const owner = decideDeviceOwner({
    sessionUserId: sessionUserId(session),
    localUserId: localOwnerUserId,
    pending: pendingWork,
  });

  /*
   * The guaranteed synchronisation pathways: opening the application, and connectivity returning
   * while it is open. Both are foreground and both are the technician's own action or an event
   * they can see the result of — which is the point. Background sync is an enhancement that has
   * not been built, and nothing about data safety is allowed to depend on one (Phase 18).
   *
   * `sync` is referentially stable now (`store.tsx`), so this effect runs when the **situation**
   * changes — connectivity, or something new to deliver — and not when a synchronisation ends.
   */
  const attempt = useCallback(() => {
    /*
     * **Paused means paused**, and this is where that is enforced.
     *
     * A 401 used to be treated as a lost signal, so the effect below fired again the moment
     * anything changed and the device retried a request that could never succeed for as long as
     * somebody held it (`core/outbox-policy.ts`). Nothing is discarded; what stops is the
     * *automatic* attempt. A technician's own press on *Reintentar la sincronización* clears the
     * flag and tries anyway, because the thing they just fixed is usually the cause.
     */
    if (syncPause !== null) return;
    // A photograph whose upload failed has no outbox row until its bytes are stored, and it is
    // exactly the thing that should go when signal returns; `retryableNow` counts it.
    if (online && deliverable > 0) void sync();
  }, [online, deliverable, sync, syncPause]);

  useEffect(() => {
    attempt();
  }, [attempt]);

  if (sessionPending) {
    return (
      <SafeAreaView style={styles.centre}>
        <ActivityIndicator color={theme.accent} size="large" />
      </SafeAreaView>
    );
  }

  if (!session) {
    return (
      <SafeAreaView style={styles.flex}>
        <StatusBar style="dark" />
        <SignInScreen onSignedIn={() => setRoute({ name: "my-work" })} />
      </SafeAreaView>
    );
  }

  /*
   * The storage failure screen, and why it is two screens (ADR-054).
   *
   * It used to be one, and it ended in «pide una compilación de desarrollo … o reinstala la
   * aplicación». A technician standing in a valley reads that as *reinstall*, and reinstalling
   * deletes the encrypted database, the drafts, the photographs and the queue — a day of field
   * work, to recover from a failure that a second attempt usually clears.
   *
   * So the two causes now say different things. A transient failure offers *Reintentar* and the
   * instruction that works (close the application fully, do not uninstall). A database that
   * opened **unencrypted** offers no button at all, because there is nothing to retry: the
   * refusal is deliberate and the fix is a correctly installed application.
   */
  if (openError) {
    return (
      <SafeAreaView style={styles.flex}>
        <Screen>
          <View style={styles.centreContent}>
            <Title>{t("mobile.storageFailedTitle")}</Title>
            <Notice text={openError} tone="crit" />
            <Body muted>{t("mobile.storageFailedBody")}</Body>
            <Body muted>
              {openRetryable
                ? t("mobile.storageFailedRetryBody")
                : t("mobile.storageFailedNotEncryptedBody")}
            </Body>
            {openRetryable ? (
              <Button label={t("mobile.storageFailedRetry")} onPress={retryOpen} />
            ) : null}
          </View>
        </Screen>
      </SafeAreaView>
    );
  }

  if (!db) {
    return (
      <SafeAreaView style={styles.centre}>
        <ActivityIndicator color={theme.accent} size="large" />
      </SafeAreaView>
    );
  }

  /*
   * Whose phone is this? (`core/device-owner.ts`)
   *
   * Between the session gate above and the screens below, because the screens read the local
   * database and the whole point is that a second technician never sees what is in it. Signing
   * out already deletes the database; what was missing is that nothing stopped somebody else
   * signing *in* on top of it, and on 10 December 2026 a test account was shown another
   * technician's assignments and offered *Continuar ficha* on their draft.
   */
  if (owner.kind !== "same") {
    return (
      <SafeAreaView style={styles.flex}>
        <StatusBar style="dark" />
        <OtherTechnicianScreen
          decision={owner}
          onCleared={() => {
            setRoute({ name: "my-work" });
            void refresh();
          }}
          onSignedOut={() => setRoute({ name: "my-work" })}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.flex}>
      <StatusBar style="dark" />
      {route.name === "my-work" ? (
        <MyWorkScreen
          onChooseProject={() => setRoute({ name: "projects" })}
          onLocateParcel={(assignmentId) => setRoute({ name: "parcel-map", assignmentId })}
          onNewLooseCapture={() => setRoute({ name: "loose-new" })}
          onOpen={(assignmentId) => setRoute({ name: "assignment", assignmentId })}
          onOpenInvitation={(invitationId) => setRoute({ name: "delivery", invitationId })}
          onDeclareTemporary={() => setRoute({ name: "temporary-new" })}
          onOpenLooseCapture={(captureId) => setRoute({ name: "loose-capture", captureId })}
        />
      ) : route.name === "projects" ? (
        <ProjectSelectorScreen onDone={() => setRoute({ name: "my-work" })} />
      ) : route.name === "delivery" ? (
        <InvitationDeliveryScreen
          invitationId={route.invitationId}
          onBack={() => setRoute({ name: "my-work" })}
        />
      ) : route.name === "assignment" ? (
        <AssignmentScreen
          assignmentId={route.assignmentId}
          onBack={() => setRoute({ name: "my-work" })}
          onLocateParcel={(assignmentId) => setRoute({ name: "parcel-map", assignmentId })}
          onOpenSurvey={(assignmentId) => setRoute({ name: "survey", assignmentId })}
        />
      ) : route.name === "parcel-map" ? (
        <ParcelMapScreen
          assignmentId={route.assignmentId}
          onBack={() => setRoute({ name: "assignment", assignmentId: route.assignmentId })}
        />
      ) : route.name === "survey" ? (
        <SurveyScreen
          assignmentId={route.assignmentId}
          onBack={() => setRoute({ name: "my-work" })}
        />
      ) : route.name === "sync" ? (
        <SyncCenterScreen onBack={() => setRoute({ name: "my-work" })} />
      ) : route.name === "loose-new" ? (
        <LooseNewScreen
          onBack={() => setRoute({ name: "my-work" })}
          // Straight into the interview that was just opened: the technician is standing in front
          // of the person they are about to interview, not in front of a list.
          onOpened={(captureId) => setRoute({ name: "loose-capture", captureId })}
        />
      ) : route.name === "loose-capture" ? (
        <LooseCaptureScreen
          captureId={route.captureId}
          onAttachToTemporary={(captureId) => setRoute({ name: "temporary-link", captureId })}
          onBack={() => setRoute({ name: "my-work" })}
        />
      ) : route.name === "temporary-new" ? (
        <TemporaryNewScreen
          // Back to the list, where the folio now appears: the technician needs to read it, and
          // often to write it on a paper sheet, before they interview anybody.
          onBack={() => setRoute({ name: "my-work" })}
          onDeclared={() => setRoute({ name: "my-work" })}
        />
      ) : route.name === "temporary-link" ? (
        <TemporaryLinkScreen
          captureId={route.captureId}
          onBack={() => setRoute({ name: "loose-capture", captureId: route.captureId })}
        />
      ) : (
        <SettingsScreen
          onBack={() => setRoute({ name: "my-work" })}
          onSignedOut={() => setRoute({ name: "my-work" })}
        />
      )}
      <View style={styles.tabs}>
        <Button
          label={t("mobile.myWork")}
          onPress={() => setRoute({ name: "my-work" })}
          tone={route.name === "my-work" ? "primary" : "secondary"}
        />
        <Button
          label={pending > 0 ? `${t("mobile.syncNow")} (${pending})` : t("mobile.syncNow")}
          onPress={() => setRoute({ name: "sync" })}
          tone={route.name === "sync" ? "primary" : "secondary"}
        />
        <Button
          label={t("mobile.settings")}
          onPress={() => setRoute({ name: "settings" })}
          tone={route.name === "settings" ? "primary" : "secondary"}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: theme.canvas },
  centre: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.canvas,
  },
  centreContent: {
    padding: theme.space.lg,
    gap: theme.space.md,
    flex: 1,
    justifyContent: "center",
  },
  tabs: {
    flexDirection: "row",
    gap: theme.space.sm,
    padding: theme.space.sm,
    borderTopWidth: 1,
    borderTopColor: theme.border,
    backgroundColor: theme.surface,
  },
});
