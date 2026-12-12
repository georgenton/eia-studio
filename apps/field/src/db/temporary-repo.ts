import type { TemporaryParcelContextWire } from "@eia/field-sync-contract";
import type * as SQLite from "expo-sqlite";

/**
 * Every read and write for a parcel the delivered cartography does not have (local migration 14).
 *
 * Its own file for the reason the table is its own: the parcel queries in `repo.ts` are written for
 * work the server handed out, and a placeholder a technician declared from the roadside must not be
 * reachable from any of them. `applyAssignments` must never revoke one, `parcelCards` must never
 * show one as a predio, and the way that is guaranteed is that there is nothing in those statements
 * to reach these rows with.
 *
 * The two rules the rest of this device's storage was built on hold here too. The identifier is the
 * **device's**, minted once at the moment of intent and never regenerated, and the folio is derived
 * from it rather than handed out — which is what lets a technician read it aloud in a plaza with no
 * signal. And the row holds no person: a place, a community, a road somebody named, a reference to
 * the neighbours, a day and an observation.
 */

const nowIso = () => new Date().toISOString();

/**
 * What this **device** knows about the placeholder, which is not what Cartography decided.
 *
 * `PENDING_PUSH` until the server answers, `DECLARED` once it has, `SYNC_ERROR` when it refused.
 * The workspace shows what Cartography settled — matched, awaiting a delivery, dismissed — and that
 * is deliberately **not** mirrored here: a phone that has been out of signal for a day would
 * otherwise display a decision somebody has since reversed. A device says what it declared.
 */
export const TEMPORARY_LOCAL_STATES = ["PENDING_PUSH", "DECLARED", "SYNC_ERROR"] as const;
export type TemporaryLocalState = (typeof TEMPORARY_LOCAL_STATES)[number];

export interface TemporaryParcelRow {
  readonly id: string;
  readonly folio: string;
  readonly tenantSlug: string;
  readonly projectSlug: string;
  readonly technicianUserId: string;
  readonly declaredRegime: string;
  readonly context: TemporaryParcelContextWire;
  readonly declaredOn: string;
  readonly notes: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly accuracyM: number | null;
  readonly locationOutcome: string;
  readonly locationMocked: boolean | null;
  readonly state: TemporaryLocalState;
  readonly declaredCommandId: string | null;
  readonly lastMessage: string | null;
  readonly syncedAt: string | null;
  readonly createdAt: string;
  /** How many loose interviews this device has placed on the placeholder, acknowledged or not. */
  readonly linkedCaptures: number;
}

interface TemporarySqlRow {
  id: string;
  folio: string;
  tenant_slug: string;
  project_slug: string;
  technician_user_id: string;
  declared_regime: string;
  place_reference: string | null;
  community_label: string | null;
  suggested_road_label: string | null;
  neighbour_reference: string | null;
  declared_on: string;
  notes: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  location_outcome: string;
  location_mocked: number | null;
  state: string;
  declared_command_id: string | null;
  last_message: string | null;
  synced_at: string | null;
  created_at: string;
  linked_captures: number;
}

function toTemporary(row: TemporarySqlRow): TemporaryParcelRow {
  return {
    id: row.id,
    folio: row.folio,
    tenantSlug: row.tenant_slug,
    projectSlug: row.project_slug,
    technicianUserId: row.technician_user_id,
    declaredRegime: row.declared_regime,
    context: {
      ...(row.place_reference === null ? {} : { placeReference: row.place_reference }),
      ...(row.community_label === null ? {} : { communityLabel: row.community_label }),
      ...(row.suggested_road_label === null
        ? {}
        : { suggestedRoadLabel: row.suggested_road_label }),
      ...(row.neighbour_reference === null ? {} : { neighbourReference: row.neighbour_reference }),
    },
    declaredOn: row.declared_on,
    notes: row.notes,
    latitude: row.latitude,
    longitude: row.longitude,
    accuracyM: row.accuracy_m,
    locationOutcome: row.location_outcome,
    locationMocked: row.location_mocked === null ? null : row.location_mocked === 1,
    state: (TEMPORARY_LOCAL_STATES as ReadonlyArray<string>).includes(row.state)
      ? (row.state as TemporaryLocalState)
      : "PENDING_PUSH",
    declaredCommandId: row.declared_command_id,
    lastMessage: row.last_message,
    syncedAt: row.synced_at,
    createdAt: row.created_at,
    linkedCaptures: row.linked_captures,
  };
}

const SELECT_TEMPORARY = `
  select t.*,
         (select count(*) from local_loose_link l
           where l.temporary_parcel_id = t.id and l.withdrawn_at is null) as linked_captures
    from local_temporary_parcel t`;

/**
 * Declare a placeholder. `insert or ignore`, so the same intent twice is one row.
 *
 * The folio is **not** computed here: it is derived where the identifier is minted, so the screen
 * that shows it and the command that carries it cannot disagree about what this placeholder is
 * called.
 */
export async function declareTemporaryParcelLocally(
  db: SQLite.SQLiteDatabase,
  input: {
    readonly id: string;
    readonly folio: string;
    readonly tenantSlug: string;
    readonly projectSlug: string;
    readonly technicianUserId: string;
    readonly declaredRegime: string;
    readonly context: TemporaryParcelContextWire;
    readonly declaredOn: string;
    readonly notes: string | null;
    readonly latitude: number | null;
    readonly longitude: number | null;
    readonly accuracyM: number | null;
    readonly locationOutcome: string;
    readonly locationMocked: boolean | null;
  },
): Promise<void> {
  await db.runAsync(
    `insert or ignore into local_temporary_parcel
       (id, folio, tenant_slug, project_slug, technician_user_id, declared_regime,
        place_reference, community_label, suggested_road_label, neighbour_reference,
        declared_on, notes, latitude, longitude, accuracy_m, location_outcome, location_mocked,
        state, created_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_PUSH', ?)`,
    input.id,
    input.folio,
    input.tenantSlug,
    input.projectSlug,
    input.technicianUserId,
    input.declaredRegime,
    input.context.placeReference ?? null,
    input.context.communityLabel ?? null,
    input.context.suggestedRoadLabel ?? null,
    input.context.neighbourReference ?? null,
    input.declaredOn,
    input.notes,
    input.latitude,
    input.longitude,
    input.accuracyM,
    input.locationOutcome,
    input.locationMocked === null ? null : input.locationMocked ? 1 : 0,
    nowIso(),
  );
}

/** Every placeholder this device declared, newest first. Never deduplicated, for ADR-050's reason. */
export async function listTemporaryParcels(
  db: SQLite.SQLiteDatabase,
): Promise<ReadonlyArray<TemporaryParcelRow>> {
  const rows = await db.getAllAsync<TemporarySqlRow>(
    `${SELECT_TEMPORARY} order by t.created_at desc`,
  );
  return rows.map(toTemporary);
}

export async function readTemporaryParcel(
  db: SQLite.SQLiteDatabase,
  id: string,
): Promise<TemporaryParcelRow | null> {
  const row = await db.getFirstAsync<TemporarySqlRow>(`${SELECT_TEMPORARY} where t.id = ?`, id);
  return row === null ? null : toTemporary(row);
}

/** Remember which command announced this placeholder, so a retry is recognised as the same one. */
export async function markTemporaryDeclared(
  db: SQLite.SQLiteDatabase,
  id: string,
  commandId: string,
): Promise<void> {
  await db.runAsync(
    `update local_temporary_parcel set declared_command_id = ? where id = ?`,
    commandId,
    id,
  );
}

/** What the server answered about the declaration. `message` is bounded operational text. */
export async function settleTemporaryParcel(
  db: SQLite.SQLiteDatabase,
  id: string,
  input: { readonly state: TemporaryLocalState; readonly message: string | null },
): Promise<void> {
  await db.runAsync(
    `update local_temporary_parcel
        set state = ?, last_message = ?, synced_at = case when ? = 'DECLARED' then ? else synced_at end
      where id = ?`,
    input.state,
    input.message,
    input.state,
    nowIso(),
    id,
  );
}

/* ------------------------------------------------------------------------------------------------
 * Where an interview was said to belong
 * --------------------------------------------------------------------------------------------- */

export interface LooseLinkRow {
  readonly id: string;
  readonly captureId: string;
  readonly linkKind: "TEMPORARY_PARCEL" | "PARCEL" | "ROAD";
  readonly temporaryParcelId: string | null;
  readonly parcelId: string | null;
  readonly roadLabel: string | null;
  readonly reason: string;
  readonly state: "PENDING_PUSH" | "RECORDED" | "SYNC_ERROR";
  readonly commandId: string | null;
  readonly serverLinkId: string | null;
  readonly lastMessage: string | null;
  readonly withdrawnAt: string | null;
  readonly createdAt: string;
}

interface LinkSqlRow {
  id: string;
  capture_id: string;
  link_kind: string;
  temporary_parcel_id: string | null;
  parcel_id: string | null;
  road_label: string | null;
  reason: string;
  state: string;
  command_id: string | null;
  server_link_id: string | null;
  last_message: string | null;
  withdrawn_at: string | null;
  created_at: string;
}

function toLink(row: LinkSqlRow): LooseLinkRow {
  return {
    id: row.id,
    captureId: row.capture_id,
    linkKind:
      row.link_kind === "PARCEL" || row.link_kind === "ROAD" ? row.link_kind : "TEMPORARY_PARCEL",
    temporaryParcelId: row.temporary_parcel_id,
    parcelId: row.parcel_id,
    roadLabel: row.road_label,
    reason: row.reason,
    state:
      row.state === "RECORDED" || row.state === "SYNC_ERROR"
        ? (row.state as "RECORDED" | "SYNC_ERROR")
        : "PENDING_PUSH",
    commandId: row.command_id,
    serverLinkId: row.server_link_id,
    lastMessage: row.last_message,
    withdrawnAt: row.withdrawn_at,
    createdAt: row.created_at,
  };
}

/** Record the placement this device made. One row per placement, never an update of an older one. */
export async function recordLooseLinkLocally(
  db: SQLite.SQLiteDatabase,
  input: {
    readonly id: string;
    readonly captureId: string;
    readonly temporaryParcelId: string;
    readonly reason: string;
    readonly commandId: string;
  },
): Promise<void> {
  await db.runAsync(
    `insert or ignore into local_loose_link
       (id, capture_id, link_kind, temporary_parcel_id, reason, state, command_id, created_at)
     values (?, ?, 'TEMPORARY_PARCEL', ?, ?, 'PENDING_PUSH', ?, ?)`,
    input.id,
    input.captureId,
    input.temporaryParcelId,
    input.reason,
    input.commandId,
    nowIso(),
  );
}

/** The live placement of a capture, as this device knows it. A withdrawn one is not live. */
export async function readLiveLooseLink(
  db: SQLite.SQLiteDatabase,
  captureId: string,
): Promise<LooseLinkRow | null> {
  const row = await db.getFirstAsync<LinkSqlRow>(
    `select * from local_loose_link
      where capture_id = ? and withdrawn_at is null
      order by created_at desc limit 1`,
    captureId,
  );
  return row === null ? null : toLink(row);
}

/**
 * What the server answered about a placement.
 *
 * `serverLinkId` is the identifier a later withdrawal names, and it exists only once the server has
 * answered: until then the placement is this device's and unacknowledged, which is what the card
 * says rather than claiming it is recorded.
 */
export async function settleLooseLink(
  db: SQLite.SQLiteDatabase,
  commandId: string,
  input: {
    readonly state: "RECORDED" | "SYNC_ERROR";
    readonly serverLinkId: string | null;
    readonly message: string | null;
  },
): Promise<void> {
  await db.runAsync(
    `update local_loose_link
        set state = ?, server_link_id = coalesce(?, server_link_id), last_message = ?
      where command_id = ?`,
    input.state,
    input.serverLinkId,
    input.message,
    commandId,
  );
}
