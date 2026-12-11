import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { authClient } from "../auth/client";
import { clearDeviceForNewTechnician, type DeviceOwnerDecision } from "../core/device-owner";
import { wipeLocalData } from "../db/open";
import { summarisePendingWork } from "../db/repo-v4";
import { useT } from "../i18n";
import { useField } from "../store";
import { Body, Button, Notice, Screen, Title } from "../ui";

/**
 * What a technician sees when they sign in on a phone that is holding somebody else's work.
 *
 * Two outcomes and no third, because the device cannot tell whether the previous technician has
 * finished (`core/device-owner.ts`):
 *
 *   - **clearable** — everything that was here is on the server, so starting clean destroys a
 *     copy and nothing else. One tap, named for what it does.
 *   - **blocked** — the previous technician is still holding work, and the only way out is that
 *     *they* sign in and sync it. The button signs this session out and returns to sign-in; it
 *     does not offer to erase, because erasing would be this product deleting somebody's field
 *     work so that another person could use the handset sooner.
 *
 * Nothing on this screen names the previous technician or shows any of their work. A phone that
 * has changed hands should not be the thing that tells the new holder who had it, what they were
 * assigned or where they were.
 *
 * ## Why the decision is taken twice
 *
 * The `decision` prop is what was true when this screen was rendered. Erasing happens when a
 * finger lands, which is later — and in between, a photograph being copied out of the camera cache
 * or a command failing its retry can write pending work into the database this screen is about to
 * delete. An independent review observed on 11 December 2026 that `clear` wiped on the strength of
 * the summary it had been handed and never looked again.
 *
 * So the database is asked again, in the same breath as the deletion, and a refusal here is
 * final for this screen: whatever appeared is somebody's field work, and this product does not
 * delete that to spare the next person a trip back into signal. A `useRef` guard rather than the
 * `busy` state, because two quick taps both read a `busy` that React has not re-rendered yet, and
 * the second one would be erasing against a check the first already passed.
 */
export function OtherTechnicianScreen({
  decision,
  onCleared,
  onSignedOut,
}: {
  readonly decision: Extract<DeviceOwnerDecision, { kind: "clearable" } | { kind: "blocked" }>;
  readonly onCleared: () => void;
  readonly onSignedOut: () => void;
}) {
  const t = useT();
  const { db } = useField();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Pending work found by the re-check, which blocks this screen from then on. */
  const [blockedNow, setBlockedNow] = useState<number | null>(null);
  const running = useRef(false);

  const clear = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      if (!db) {
        onCleared();
        return;
      }
      // Asks the database, not the prop, and does not wipe if anything is there.
      const outcome = await clearDeviceForNewTechnician({
        readPending: () => summarisePendingWork(db),
        wipe: () => wipeLocalData(db),
      });
      if (outcome.kind === "refused") {
        setBlockedNow(outcome.total);
        return;
      }
      onCleared();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("auth.signOutFailed"));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const leave = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await authClient.signOut();
      onSignedOut();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("auth.signOutFailed"));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const blockedTotal = blockedNow ?? (decision.kind === "blocked" ? decision.total : null);

  return (
    <Screen>
      <View style={styles.content}>
        <Title>{t("mobile.otherTechnicianTitle")}</Title>
        {blockedTotal !== null ? (
          <>
            <Notice
              text={t("mobile.otherTechnicianBlocked", { count: blockedTotal })}
              tone="crit"
            />
            <Button
              disabled={busy}
              label={t("mobile.otherTechnicianSignOut")}
              onPress={() => void leave()}
            />
          </>
        ) : (
          <>
            <Body muted>{t("mobile.otherTechnicianClearable")}</Body>
            <Button
              disabled={busy}
              label={t("mobile.otherTechnicianClear")}
              onPress={() => void clear()}
            />
            <Button
              disabled={busy}
              label={t("mobile.otherTechnicianSignOut")}
              onPress={() => void leave()}
              tone="secondary"
            />
          </>
        )}
        {error ? <Notice text={error} tone="crit" /> : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { flex: 1, gap: 16, justifyContent: "center" },
});
