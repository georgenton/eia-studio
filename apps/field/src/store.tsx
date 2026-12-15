import type { FieldPack, FieldProjectWithWork, WorkPack } from "@eia/field-sync-contract";
import { offlineAccessState, type OfflineAccessState } from "@eia/domain/mobile";
import * as Network from "expo-network";
import type * as SQLite from "expo-sqlite";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { discardLocalDatabase, openLocalDatabase } from "./db/open";
import { mayRetryByHand, planStorageOpenRetry } from "./core/storage-open";
import {
  countPending,
  listAssignments,
  readCursor,
  readPack,
  type LocalAssignmentRow,
} from "./db/repo";
import {
  ensureWorkPack,
  listInvitations,
  summarisePendingWork,
  type LocalInvitationRow,
} from "./db/repo-v4";
import { EMPTY_PENDING, type PendingWorkSummary } from "./core/project-switch";
import { looseWorkOf, type LooseWork } from "./core/loose-work";
import type { SyncPauseReason } from "./core/outbox-policy";
import { listLooseCaptures, type LooseCaptureRow } from "./db/loose-repo";
import { listTemporaryParcels, type TemporaryParcelRow } from "./db/temporary-repo";
import { sessionUserId } from "./core/device-owner";
import { authClient } from "./auth/client";
import { fieldPacksFromWorkPack } from "./core/pack-upgrade";
import {
  clearSyncPause,
  discoverProjects,
  downloadProject,
  readSyncPause,
  switchProject,
  synchronise,
  type SwitchProjectResult,
  type SyncOutcome,
} from "./sync/engine";

/**
 * Everything the screens share: the open database, the downloaded pack, the technician's rows and
 * whether there is a signal.
 *
 * One context rather than a state library. The application has five screens and one source of
 * truth — the local database — so the store's whole job is to re-read it after a write; a reducer
 * layer over that would be indirection without a decision in it.
 */
export interface FieldState {
  readonly db: SQLite.SQLiteDatabase | null;
  /** The active project (protocol v4). The one thing every screen reads its scope from. */
  readonly workPack: WorkPack | null;
  /**
   * The survey half in v3's shape, which is what `AssignmentScreen` and `SurveyScreen` read.
   *
   * An adapter rather than a rewrite: those two screens are where every answer this product has
   * ever collected was typed, and changing them to speak v4 would be risk taken for no gain.
   * `null` when the project has no survey work — and then no campaign appears, which is the
   * point: a closed campaign must not look like today's.
   */
  readonly pack: FieldPack | null;
  /**
   * One entry per current instrument, in the same v3 shape (migración 0065).
   *
   * A project can run a campaign per delivered sheet, so `pack` — the first — is no longer the
   * whole answer to «which questionnaire?». The screens resolve theirs from the assignment with
   * `packForAssignment`, and a row written before the device learned the difference falls back to
   * `pack`, which is the campaign it belongs to.
   */
  readonly packs: ReadonlyArray<FieldPack>;
  readonly packForAssignment: (assignmentId: string) => FieldPack | null;
  /**
   * Whose work this device is holding, as the server wrote it into the pack.
   *
   * `null` on a device that holds no pack at all. Read by the owner gate in `App.tsx`
   * (`core/device-owner.ts`) so a second technician signing in is not shown the first one's
   * assignments.
   */
  readonly localOwnerUserId: string | null;
  readonly assignments: ReadonlyArray<LocalAssignmentRow>;
  readonly invitations: ReadonlyArray<LocalInvitationRow>;
  /**
   * Interviews this device holds that belong to no predio.
   *
   * A list of its own, beside `assignments`, because they are a different kind of thing: nobody
   * handed them out, nothing can revoke them, and they survive every pack refresh. Two interviews
   * of the same form are two entries here and are **never** merged — they are told apart by their
   * folio and by the reference the technician wrote.
   */
  readonly looseCaptures: ReadonlyArray<LooseCaptureRow>;
  /**
   * The placeholders this device declared for parcels the cartography does not have (ADR-051).
   *
   * A list of its own for the same reason `looseCaptures` is one, and one more: a placeholder is
   * **not a parcel**. Nothing here is counted as coverage, nothing here has a parcel code, and what
   * Cartography decided about one is deliberately not mirrored — that is read in the workspace,
   * because a phone out of signal for a day would otherwise show a reversed decision.
   */
  readonly temporaryParcels: ReadonlyArray<TemporaryParcelRow>;
  /**
   * The questionnaires that may be answered with no predio, as the pack declared them.
   *
   * `null` on a device whose pack predates the section, or whose server does not send it. The
   * screens read it to decide whether to offer *Nueva encuesta sin predio* at all, which is the
   * honest answer: a build that cannot name a questionnaire must not offer to open one.
   */
  readonly looseWork: LooseWork | null;
  readonly pending: number;
  readonly pendingWork: PendingWorkSummary;
  readonly lastSyncAt: string | null;
  readonly online: boolean;
  readonly syncing: boolean;
  readonly lastOutcome: SyncOutcome | null;
  readonly offlineState: OfflineAccessState | null;
  readonly openError: string | null;
  /**
   * Whether the failure screen should offer *Reintentar*.
   *
   * False when the database opened **unencrypted**: there is nothing to retry there, and a
   * button that re-ran the same refusal would be a button that lies (ADR-054).
   */
  readonly openRetryable: boolean;
  /** The technician's own retry, after the automatic ones gave up. */
  readonly retryOpen: () => void;
  /**
   * Why automatic synchronisation has stopped, when it has, read from the local database.
   *
   * Survives a relaunch, because the cause does: a session revoked while the technician was in a
   * valley is still revoked when they reopen the application. `App.tsx` reads it before every
   * automatic attempt, so a 401 stops retrying instead of retrying for ever.
   */
  readonly syncPause: SyncPauseReason | null;
  readonly refresh: () => Promise<void>;
  readonly sync: () => Promise<void>;
  /**
   * Let the automatic attempts start again, at the technician's say-so.
   *
   * Clears the flag and **nothing else**: no draft, no photograph and no queued command is
   * touched. That is the promise the pause makes, and it is why pausing is not failing.
   */
  readonly resumeSync: () => Promise<void>;
  readonly discover: () => Promise<
    | { readonly ok: true; readonly projects: ReadonlyArray<FieldProjectWithWork> }
    | { readonly ok: false; readonly message: string }
  >;
  /** The first pack on a device that holds none. Changing road is `switchTo`. */
  readonly adopt: (scope: {
    tenantSlug: string;
    projectSlug: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  readonly switchTo: (scope: {
    tenantSlug: string;
    projectSlug: string;
  }) => Promise<SwitchProjectResult>;
}

const FieldContext = createContext<FieldState | null>(null);

export function useField(): FieldState {
  const value = useContext(FieldContext);
  if (!value) throw new Error("useField outside FieldProvider");
  return value;
}

export function FieldProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<SQLite.SQLiteDatabase | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [openRetryable, setOpenRetryable] = useState(false);
  /** Bumped by `retryOpen`, which is the only thing that re-runs the opening effect. */
  const [openAttemptEpoch, setOpenAttemptEpoch] = useState(0);
  const [workPack, setWorkPack] = useState<WorkPack | null>(null);
  const [pack, setPack] = useState<FieldPack | null>(null);
  const [assignments, setAssignments] = useState<ReadonlyArray<LocalAssignmentRow>>([]);
  const [invitations, setInvitations] = useState<ReadonlyArray<LocalInvitationRow>>([]);
  const [looseCaptures, setLooseCaptures] = useState<ReadonlyArray<LooseCaptureRow>>([]);
  const [temporaryParcels, setTemporaryParcels] = useState<ReadonlyArray<TemporaryParcelRow>>([]);
  const [syncPause, setSyncPause] = useState<SyncPauseReason | null>(null);
  const [pending, setPending] = useState(0);
  const [pendingWork, setPendingWork] = useState<PendingWorkSummary>(EMPTY_PENDING);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [online, setOnline] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastOutcome, setLastOutcome] = useState<SyncOutcome | null>(null);

  const readAll = useCallback(async (handle: SQLite.SQLiteDatabase) => {
    /*
     * `ensureWorkPack` rather than `readWorkPack`: a handset that was in the field when the
     * application was updated holds a v3 pack and no v4 one, and converting it here is what
     * lets the technician keep working instead of being sent to find a signal.
     */
    setWorkPack(await ensureWorkPack(handle));
    // The v3 view the survey screens read. `null` when the project has no survey work, because
    // `saveWorkPack` clears `field_pack` in that case rather than leaving a closed campaign.
    setPack(await readPack(handle));
    setAssignments(await listAssignments(handle));
    setInvitations(await listInvitations(handle));
    // Read unconditionally, and **not** from the pack: a loose interview belongs to no assignment
    // and must be visible on a device whose pack was replaced or never downloaded.
    setLooseCaptures(await listLooseCaptures(handle));
    setTemporaryParcels(await listTemporaryParcels(handle));
    setSyncPause(await readSyncPause(handle));
    setPending(await countPending(handle));
    setPendingWork(await summarisePendingWork(handle));
    setLastSyncAt((await readCursor(handle))?.lastSyncAt ?? null);
  }, []);

  const refresh = useCallback(async () => {
    if (!db) return;
    await readAll(db);
  }, [db, readAll]);

  /*
   * Open the database and read it once, in one effect.
   *
   * Deliberately not two: a second effect that re-read whenever `db` changed would set state
   * synchronously on the render that produced the handle, which is the cascade React warns about.
   * Everything after this point re-reads through `refresh()` after a write, which is a user action
   * rather than a render.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setOpenError(null);
      setOpenRetryable(false);
      for (let attempt = 1; ; attempt += 1) {
        try {
          const opened = await openLocalDatabase();
          if (cancelled) {
            /*
             * **A cancelled effect closes nothing.**
             *
             * It used to close this handle, which was wrong in the one case that matters: two
             * effects awaiting the same in-flight open receive *the same* connector, so a remount
             * had the departing effect close the connector the live one had just stored. The
             * handle now lives in `db/open.ts` and is handed to whoever asks; deciding it is no
             * longer usable is `discardLocalDatabase`, and a cancellation is not that decision.
             */
            return;
          }
          setDb(opened);
          await readAll(opened);
          return;
        } catch (error: unknown) {
          if (cancelled) return;
          /*
           * Whatever failed, the connector this attempt was using is not trusted again.
           *
           * The failure may well be *after* the open — the first read of a half-torn-down
           * connector is exactly how this presents — and retrying without discarding would either
           * hand back the same broken handle for ever or, before the handle was cached, open a
           * second connector on the same file while the first stayed alive and ownerless.
           *
           * It closes and forgets. It does not delete the file, the key, the drafts, the
           * photographs or the queue: a failure to open is not a reason to lose a day of work.
           */
          await discardLocalDatabase();
          const plan = planStorageOpenRetry(error, attempt);
          if (plan.kind === "retry") {
            await new Promise((resolve) => setTimeout(resolve, plan.delayMs));
            if (cancelled) return;
            continue;
          }
          setOpenRetryable(mayRetryByHand(plan.reason));
          setOpenError(error instanceof Error ? error.message : "no se pudo abrir la base local");
          return;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // `readAll` is stable (`useCallback` with no dependencies); listing it would not change when
    // this runs. `openAttemptEpoch` is the technician's own retry and the only thing that re-runs
    // the open — a transient failure is retried inside the loop above, not by re-rendering.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAttemptEpoch]);

  const retryOpen = useCallback(() => {
    setOpenAttemptEpoch((epoch) => epoch + 1);
  }, []);

  /*
   * Connectivity is a **trigger**, never evidence.
   *
   * A device can be attached to a roadside access point that routes nowhere, or to a carrier that
   * answers DNS and nothing else. So this flag only decides whether it is worth *attempting* a
   * sync; whether the server is actually reachable is answered by the request itself, which is why
   * the outbox treats an unanswered call as retryable rather than as a failure.
   */
  useEffect(() => {
    let cancelled = false;
    const read = async () => {
      const state = await Network.getNetworkStateAsync();
      if (!cancelled) setOnline(Boolean(state.isInternetReachable ?? state.isConnected));
    };
    void read();
    const subscription = Network.addNetworkStateListener((state) => {
      setOnline(Boolean(state.isInternetReachable ?? state.isConnected));
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, []);

  /*
   * `sync` must not change identity when a synchronisation starts or ends.
   *
   * It used to depend on `syncing`, so `setSyncing(false)` produced a **new** `sync`, which
   * produced a new `attempt` in `App.tsx`, which re-ran the effect that calls it. With anything
   * left in the count the loop never closed: on the emulator on 19 November 2026, one saved draft
   * and an empty queue had the device synchronising every few seconds with nobody touching it.
   *
   * The guard against overlapping runs is the same guard, read from a ref instead of from state.
   * `syncing` stays as state because the screens render it — *Sincronizando…*, the disabled
   * button, the pull-to-refresh spinner — and that is all it is for now.
   */
  const syncingRef = useRef(false);
  /*
   * Whose session is driving this run.
   *
   * Read here, beside the engine call, rather than taken from the screen: the owner gate in
   * `App.tsx` decides which screen to render, and the automatic synchronisation is an effect that
   * has already run by then. `synchronise` refuses a run whose session does not match the
   * technician the local pack was downloaded for, and this is where it is told which that is.
   */
  const { data: session } = authClient.useSession();
  const signedInUserId = sessionUserId(session);
  const sync = useCallback(async () => {
    if (!db || syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const outcome = await synchronise(db, signedInUserId);
      setLastOutcome(outcome);
      await refresh();
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [db, refresh, signedInUserId]);

  const resumeSync = useCallback(async () => {
    if (!db) return;
    await clearSyncPause(db);
    await refresh();
  }, [db, refresh]);

  const discover = useCallback(async () => {
    if (!db) return { ok: false as const, message: "la base local no está abierta" };
    return discoverProjects(db);
  }, [db]);

  const adopt = useCallback(
    async (scope: { tenantSlug: string; projectSlug: string }) => {
      if (!db) return { ok: false, message: "la base local no está abierta" };
      const result = await downloadProject(db, scope);
      await refresh();
      return result.ok ? { ok: true } : { ok: false, message: result.message };
    },
    [db, refresh],
  );

  const switchTo = useCallback(
    async (scope: { tenantSlug: string; projectSlug: string }): Promise<SwitchProjectResult> => {
      if (!db) return { kind: "failed", message: "la base local no está abierta" };
      const result = await switchProject(db, scope, { online });
      await refresh();
      return result;
    },
    [db, online, refresh],
  );

  /**
   * The offline window comes from the **active project**, never from a pack left behind.
   *
   * `workPack.validity` and not `pack.validity`: on a socialization-only project there is no
   * `field_pack` at all, and reading one would make the application believe its access had
   * lapsed — or, worse, that an old project's window was still in force.
   */
  const offlineState = useMemo<OfflineAccessState | null>(
    () =>
      workPack
        ? offlineAccessState({ now: new Date(), expiresAt: new Date(workPack.validity.expiresAt) })
        : null,
    [workPack],
  );

  /**
   * The pack's technician, from the **active project** and then from the v3 pack behind it.
   *
   * Same reasoning as `offlineState` above: a socialization-only project has no `field_pack`, so
   * asking `pack` alone would answer `null` on a device that is plainly somebody's.
   */
  const localOwnerUserId = useMemo<string | null>(
    () => workPack?.technician.userId ?? pack?.technician.userId ?? null,
    [workPack, pack],
  );

  /** The questionnaires answerable with no predio, from the active pack. `null` when absent. */
  const looseWork = useMemo<LooseWork | null>(() => looseWorkOf(workPack), [workPack]);

  /** Every instrument the device holds, projected into the shape the survey screens read. */
  const packs = useMemo<ReadonlyArray<FieldPack>>(
    () => (workPack ? fieldPacksFromWorkPack(workPack) : pack ? [pack] : []),
    [workPack, pack],
  );

  const packForAssignment = useCallback(
    (assignmentId: string): FieldPack | null => {
      const row = assignments.find((entry) => entry.id === assignmentId);
      const versionId = row?.surveyVersionId ?? null;
      if (versionId !== null) {
        const matched = packs.find((entry) => entry.campaign.surveyVersion.id === versionId);
        /*
         * `null` when the row names a version this device does not hold — never the first pack.
         *
         * Falling back here used to look harmless and was the worst outcome in this file: an
         * assignment for the commercial sheet would open the afectaciones questionnaire, the
         * technician would fill in 79 questions, and the answers would be recorded against a
         * form nobody asked. A missing definition is a state the screen can recover from —
         * synchronise and it arrives; a silently substituted questionnaire is not.
         */
        return matched ?? null;
      }
      // A row from before migration 8 names no version, and belongs to the one campaign the
      // device held when it was written. That, and only that, is what the fallback is for.
      return packs[0] ?? pack;
    },
    [assignments, packs, pack],
  );

  const value = useMemo<FieldState>(
    () => ({
      db,
      workPack,
      pack,
      packs,
      packForAssignment,
      localOwnerUserId,
      assignments,
      invitations,
      looseCaptures,
      temporaryParcels,
      looseWork,
      pending,
      pendingWork,
      lastSyncAt,
      online,
      syncing,
      lastOutcome,
      offlineState,
      openError,
      openRetryable,
      retryOpen,
      syncPause,
      refresh,
      sync,
      resumeSync,
      discover,
      adopt,
      switchTo,
    }),
    [
      db,
      workPack,
      pack,
      packs,
      packForAssignment,
      localOwnerUserId,
      assignments,
      invitations,
      looseCaptures,
      temporaryParcels,
      looseWork,
      pending,
      pendingWork,
      lastSyncAt,
      online,
      syncing,
      lastOutcome,
      offlineState,
      openError,
      openRetryable,
      retryOpen,
      syncPause,
      refresh,
      sync,
      resumeSync,
      discover,
      adopt,
      switchTo,
    ],
  );

  return <FieldContext.Provider value={value}>{children}</FieldContext.Provider>;
}
