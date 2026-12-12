import type { WorkPack } from "@eia/field-sync-contract";

/**
 * **Which base this phone's rows belong to**, and what to do when it is not the same base.
 *
 * ## The event
 *
 * An environment's operational data is zeroed — assignments, visits, instances, receipts — and
 * re-created. Afterwards the same account signs in, the same project slug resolves, and a parcel
 * with code `1` exists again. A phone that was in the field through all of that is holding a
 * queue naming assignment uuids that no longer exist, drafts against them, and photographs.
 *
 * Everything the device identified a project by until now is in the list of things that came back
 * identical: `work_pack` and `field_pack` store `tenant_slug`, `project_slug` and
 * `technician_email`, and not one uuid. So the device would have recognised the new base as its
 * own, replayed the old queue against it, and — the worst of the three — a draft or a photograph
 * could have been read as belonging to «predio 1» when the predio with code 1 is a different row.
 *
 * ## The rule
 *
 * Scope is **the identifiers the server mints**: the tenant's, the project's, the technician's
 * user id, and the server's own generation of the project's operational data when it sends one.
 * Not the email. Not the slug. Never a parcel code.
 *
 * A command carries the scope it was minted under and is **refused** when that is not the scope
 * in force — refused rather than replayed, and refused rather than deleted. Nothing in this file
 * throws work away; a change of scope sets undelivered work aside first
 * (`db/work-scope-repo.ts`) and only then lets the historical cache go.
 *
 * ## What this cannot see, and what is needed for it
 *
 * A zeroing that **re-creates** the project mints a new `projectId`, and `compareWorkScope` sees
 * it. A zeroing that keeps the project row and empties only its operational tables does not, and
 * **no field the pack carries today would reveal it**: `packProjectSchema` has `tenantId` and
 * `projectId`, `workPackSchema.technician` has `userId`, and there is nothing whose value changes
 * when a project's rows are re-created under it.
 *
 * What is needed from the server is one opaque token on the pack — `project.dataGeneration`, a
 * string the server changes whenever the project's operational rows are re-created, restored or
 * imported afresh. The device side is written against it already: pass it to `scopeOfPack` and
 * every rule below applies unchanged. Until it exists the field is `null`, which this module
 * treats as *unknown* and never as *the same* — a device can adopt an unknown generation, and it
 * can never conclude from one that the base is the one it left.
 *
 * **And nothing here claims that clearing a server empties a phone.** It cannot: a disconnected
 * device learns of a new base at its next contact and not before, which is the same limitation
 * ADR-028 records about a revoked account. The screens say so in those words.
 */
export interface WorkScope {
  readonly tenantId: string;
  readonly projectId: string;
  readonly technicianUserId: string;
  /** The server's generation of this project's operational data. Null = it sends none yet. */
  readonly generation: string | null;
}

/**
 * The scope as one comparable string, for the column a command carries.
 *
 * A composed token rather than four columns on `sync_outbox`, because the only question asked of
 * it is equality, and one value cannot be half-updated. `\u001f` — the unit separator — because no
 * uuid and no generation token the server could mint contains it, so two different scopes cannot
 * compose the same string.
 */
export function scopeTokenOf(scope: WorkScope): string {
  return [scope.tenantId, scope.projectId, scope.technicianUserId, scope.generation ?? "-"].join(
    "\u001f",
  );
}

export const SCOPE_VERDICTS = [
  /** Nothing was held: this device is learning its scope for the first time. */
  "adopted",
  "same",
  /** The server's generation of this project's data is not the one this device knew. */
  "new_generation",
  /** A different project id — including the same slug re-created over new rows. */
  "different_project",
  /** A different technician's identity on this installation. */
  "different_technician",
] as const;
export type ScopeVerdict = (typeof SCOPE_VERDICTS)[number];

/**
 * What the incoming scope is, relative to the one this device holds.
 *
 * The order of the tests is deliberate: *who* and *what project* before *which generation*, so a
 * device handed somebody else's work is told that rather than being told the data is newer.
 */
export function compareWorkScope(held: WorkScope | null, incoming: WorkScope): ScopeVerdict {
  if (held === null) return "adopted";
  if (held.technicianUserId !== incoming.technicianUserId) return "different_technician";
  if (held.tenantId !== incoming.tenantId || held.projectId !== incoming.projectId) {
    return "different_project";
  }
  /*
   * Only two **known** generations can differ. A device that knew none and is now told one
   * adopts it: learning a fact is not discovering a change, and treating it as one would set
   * every phone's work aside on the day the server starts sending the field.
   */
  if (
    held.generation !== null &&
    incoming.generation !== null &&
    held.generation !== incoming.generation
  ) {
    return "new_generation";
  }
  return "same";
}

/** Whether a verdict means the rows this device holds belong to a base that is gone. */
export function supersedesHeldWork(verdict: ScopeVerdict): boolean {
  return (
    verdict === "new_generation" ||
    verdict === "different_project" ||
    verdict === "different_technician"
  );
}

/**
 * The scope a pack describes.
 *
 * `generation` is `null` because the protocol carries no such field yet — see this module's own
 * note. It is read here, in one place, so that adding it to the contract is a one-line change on
 * the device and so that nothing else in the application has to know it is missing.
 */
export function scopeOfPack(pack: WorkPack, generation: string | null = null): WorkScope {
  return {
    tenantId: pack.project.tenantId,
    projectId: pack.project.projectId,
    technicianUserId: pack.technician.userId,
    generation,
  };
}

/** Why a queued command was not sent. A closed vocabulary, never a free sentence. */
export const SCOPE_REFUSALS = ["foreign_scope"] as const;
export type ScopeRefusal = (typeof SCOPE_REFUSALS)[number];

export interface ScopedOutboxRow {
  readonly seq: number;
  readonly scopeToken: string | null;
}

/**
 * Split a push into what may be sent and what must not, by scope alone.
 *
 * ## Why a null token is admitted
 *
 * A row queued before local migration 13 has no token, and the honest reading of it is *queued
 * against whatever base this phone was pointed at*, which is the base it is still pointed at
 * until a pack says otherwise. `db/work-scope-repo.ts` stamps those rows with the scope in force
 * the first time it adopts one, so the window in which a null token exists closes at the first
 * download — and inside that window nothing has changed about which base the phone is on.
 *
 * Refusing them instead would strand a day's work on every phone that merely updated the
 * application, which is the failure this whole mechanism exists to prevent.
 *
 * ## Why this is pure
 *
 * Rows in, two lists out. «A queue from the previous base is refused even though the email, the
 * slug and the parcel code all match» is then an assertion a laptop can make, which is the only
 * way anybody will believe it before Monday.
 */
export function withholdCommandsOutsideScope<Row extends ScopedOutboxRow>(
  rows: ReadonlyArray<Row>,
  current: string | null,
): { readonly send: ReadonlyArray<Row>; readonly refused: ReadonlyArray<Row> } {
  if (current === null) return { send: rows, refused: [] };
  const send: Row[] = [];
  const refused: Row[] = [];
  for (const row of rows) {
    if (row.scopeToken === null || row.scopeToken === current) send.push(row);
    else refused.push(row);
  }
  return { send, refused };
}

/**
 * Whether a local row may be read as belonging to a predio, by identity rather than by code.
 *
 * The third hazard of the zeroing, and the one with the worst outcome: after it, the predio with
 * code `1` is a different row, so **a code match is not a predio match**. This says the only
 * thing that is true — two rows are the same predio when the server's identifier for them is the
 * same — and it exists as a named function so that the test proving a photograph is not
 * re-attributed names the rule it is testing.
 *
 * `null` on either side is *unknown*, which is never *equal*: a row the device cannot identify
 * stands alone and says so (`core/parcel-cards.ts`), and that is the behaviour this preserves.
 */
export function sameParcel(held: string | null, incoming: string | null): boolean {
  return held !== null && incoming !== null && held === incoming;
}
