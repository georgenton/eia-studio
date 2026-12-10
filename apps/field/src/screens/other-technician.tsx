import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { authClient } from "../auth/client";
import type { DeviceOwnerDecision } from "../core/device-owner";
import { wipeLocalData } from "../db/open";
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

  const clear = async () => {
    setBusy(true);
    try {
      if (db) await wipeLocalData(db);
      onCleared();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("auth.signOutFailed"));
    } finally {
      setBusy(false);
    }
  };

  const leave = async () => {
    setBusy(true);
    try {
      await authClient.signOut();
      onSignedOut();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("auth.signOutFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <View style={styles.content}>
        <Title>{t("mobile.otherTechnicianTitle")}</Title>
        {decision.kind === "blocked" ? (
          <>
            <Notice
              text={t("mobile.otherTechnicianBlocked", { count: decision.total })}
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
