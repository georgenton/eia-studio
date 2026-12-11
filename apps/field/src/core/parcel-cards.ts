import type { LocalSurveyState } from "@eia/field-sync-contract";

import type { LocalAssignmentRow } from "../db/repo";

/**
 * *Mi trabajo*, as a list of **predios** rather than a list of assignments.
 *
 * ## What was wrong, and why it was wrong in the dangerous direction
 *
 * A project runs one campaign per delivered sheet (migración 0065), so a technician holds up to
 * three assignments for the same predio on the same morning. The screen grouped by the **sheet**:
 * a heading per instrument, and under each one a row reading *Predio 021*. Three sheets for one
 * predio were therefore three unrelated lines with the same title, in three different parts of a
 * scrolling list, and nothing on any of them said which of the three the technician was about to
 * open. The owner's own measure — assign a predio in the web, refresh the phone, find one card
 * with three surveys — was not met by a screen that had no concept of a predio at all.
 *
 * ## Grouping is by the server's identifier, and by nothing else
 *
 * `parcelId` (local migration 12). Not the code, which is unique **per project** and is a business
 * identifier people retype; not the sector label, which is prose; not the position in the list,
 * which is not an identity. Each of those merges two predios the day two of them are called
 * *021* — and a merged card is a technician filling one predio's sheet while believing it is
 * another's, which is worse than three confusing rows.
 *
 * A row whose `parcelId` is null — written by a build that did not store it — is therefore **not**
 * grouped with anything, not even with a row carrying the same code. It becomes a card of its own
 * that says the device cannot yet tell which predio it is, and keeps every draft, answer, command
 * and photograph while it says so. There is no «Predio 0»: a missing identifier is reported as
 * missing, never printed as a number.
 *
 * ## Everything here is pure
 *
 * No database, no React, no translator: rows in, cards out. The states and actions a technician
 * reads are decided here and tested on a laptop, so «submitting the first sheet must not close the
 * other two» is an assertion rather than a hope.
 */

/** What a technician can do with one sheet, right now. An icon **and** a word, never a colour. */
export const SHEET_ACTIONS = ["START", "CONTINUE", "REVIEW", "OPEN"] as const;
export type SheetAction = (typeof SHEET_ACTIONS)[number];

/**
 * The five words a predio's work is described with, on the card and on each of its rows.
 *
 * Deliberately *not* the seven values of `LOCAL_SURVEY_STATES`: `SYNCING` is a moment inside a
 * request, and `SYNC_ERROR` and `CONFLICT` ask the same thing of the person standing in the field
 * — look at this one. The words themselves live in `core/loose-copy.ts` (TD-156); this is the
 * vocabulary, and the glyph beside each is the same mark in both languages, as
 * `ASSIGNMENT_STATUS_PRESENTATION` does in the domain.
 */
export const SHEET_STATES = [
  "NOT_STARTED",
  "DRAFT",
  "READY_TO_SYNC",
  "SYNCED",
  "NEEDS_ATTENTION",
] as const;
export type SheetState = (typeof SHEET_STATES)[number];

export const SHEET_STATE_GLYPH: Readonly<Record<SheetState, string>> = {
  NOT_STARTED: "○",
  DRAFT: "◐",
  READY_TO_SYNC: "↑",
  SYNCED: "✓",
  NEEDS_ATTENTION: "!",
};

export const SHEET_ACTION_GLYPH: Readonly<Record<SheetAction, string>> = {
  START: "▶",
  CONTINUE: "✎",
  REVIEW: "!",
  OPEN: "·",
};

export interface ParcelCardSheet {
  /** The assignment this row opens. The row is an assignment; the card is a predio. */
  readonly assignmentId: string;
  /** What the sheet is called, as the pack declared it. Null on a row that never named one. */
  readonly instrumentName: string | null;
  readonly state: SheetState;
  readonly action: SheetAction;
  /** The device's own survey state, kept so a screen can render the label it already has. */
  readonly surveyState: LocalSurveyState;
  /** A revisit says what it is before it is opened (ADR-038). Never a previous answer. */
  readonly isCorrection: boolean;
  readonly revoked: boolean;
  /**
   * Whether this sheet is part of what the device still owes the server.
   *
   * **A sheet that is available and not started is not a debt.** It is work nobody has begun, and
   * counting it would inflate every number a technician is asked to trust — the card's own
   * summary, the chip, the badge and the sign-out refusal. The database agrees:
   * `summarisePendingWork` counts `local_survey` rows whose state is neither `SYNCED` nor
   * `NOT_STARTED`, and a sheet nobody has started has no `local_survey` row at all.
   */
  readonly owed: boolean;
}

export interface ParcelCard {
  /** Stable React key. Derived from the identity, never from a position in a list. */
  readonly key: string;
  /** Null when this device cannot yet say which predio the work belongs to. */
  readonly parcelId: string | null;
  /** The business code, as stored. Never a stand-in: see `hasCode`. */
  readonly parcelCode: string;
  readonly hasCode: boolean;
  readonly sectorLabel: string | null;
  readonly chainageLabel: string | null;
  readonly side: string | null;
  readonly sheets: ReadonlyArray<ParcelCardSheet>;
  /** The card's own state: the worst thing any of its sheets is doing. */
  readonly state: SheetState;
  /** How many of its sheets this device still owes the server. May be zero with work present. */
  readonly owed: number;
  /**
   * An assignment to hand to the offline map.
   *
   * *Ubicar predio* is drawn from the cartography this device holds, which is keyed by assignment
   * (`screens/parcel-map.tsx`), so the card offers the first of its own. Any of them resolves to
   * the same geometry, because they are the same predio — which is the point of the card.
   */
  readonly locateAssignmentId: string;
}

/** The sheet state a row is in, from what the device knows about it. */
export function sheetStateOf(row: LocalAssignmentRow): SheetState {
  // A revoked assignment needs a person whatever its survey says: the server has taken the work
  // away and the device is still holding what was captured against it (ADR-028).
  if (row.revokedAt !== null) return "NEEDS_ATTENTION";
  switch (row.surveyState) {
    case "NOT_STARTED":
      return "NOT_STARTED";
    case "DRAFT":
      return "DRAFT";
    case "READY_TO_SYNC":
    case "SYNCING":
      return "READY_TO_SYNC";
    case "SYNCED":
      return "SYNCED";
    default:
      return "NEEDS_ATTENTION";
  }
}

/**
 * What to offer on the row.
 *
 * Four actions and no fifth. `REVIEW` and `OPEN` are different promises: the first says something
 * needs attention and the sheet can still be edited, the second says there is nothing to do but
 * read it. A locally submitted sheet is **not** editable (`core/survey-state.ts`), so it opens
 * read-only rather than offering *Continuar* over answers that are already frozen.
 */
export function sheetActionOf(state: SheetState): SheetAction {
  switch (state) {
    case "NOT_STARTED":
      return "START";
    case "DRAFT":
      return "CONTINUE";
    case "NEEDS_ATTENTION":
      return "REVIEW";
    default:
      return "OPEN";
  }
}

const WORST: ReadonlyArray<SheetState> = [
  "NEEDS_ATTENTION",
  "DRAFT",
  "READY_TO_SYNC",
  "NOT_STARTED",
  "SYNCED",
];

/**
 * The card's state: the first of its sheets' states in order of what a technician must act on.
 *
 * `SYNCED` is last, so a predio is only *Enviada* when **every** one of its sheets is — which is
 * the whole reason the card exists. `NOT_STARTED` sits above it, because a predio with one sheet
 * delivered and two untouched is not a finished predio.
 */
export function cardStateOf(sheets: ReadonlyArray<ParcelCardSheet>): SheetState {
  for (const candidate of WORST) {
    if (sheets.some((sheet) => sheet.state === candidate)) return candidate;
  }
  return "NOT_STARTED";
}

function sheetOf(row: LocalAssignmentRow): ParcelCardSheet {
  const state = sheetStateOf(row);
  return {
    assignmentId: row.id,
    instrumentName: row.instrumentName,
    state,
    action: sheetActionOf(state),
    surveyState: row.surveyState,
    isCorrection: row.correctsAssignmentId !== null,
    revoked: row.revokedAt !== null,
    // Not started is not owed; delivered is not owed. Everything in between is.
    owed: state !== "NOT_STARTED" && state !== "SYNCED",
  };
}

/**
 * One card per predio, in the order the technician drives.
 *
 * Insertion order: `listAssignments` already orders by abscissa and then by code, which is the
 * order of the road, and a card appears where its first sheet did. Sheets inside a card are
 * ordered by the **name of the sheet**, because the product declares no order for its
 * instruments — an alphabetical order that is the same on every phone and after every refresh is
 * worth more here than the arbitrary order rows came back in. Assignment id breaks a tie, so the
 * order is total.
 */
export function groupByParcel(rows: ReadonlyArray<LocalAssignmentRow>): ReadonlyArray<ParcelCard> {
  const order: string[] = [];
  const groups = new Map<string, LocalAssignmentRow[]>();

  for (const row of rows) {
    /*
     * The key is the identity or nothing. A row with no `parcelId` is keyed by its **own
     * assignment id**, so two such rows never merge — not even when they carry the same code,
     * which is precisely the case where merging would be a guess presented as a fact.
     */
    const key = row.parcelId === null ? `assignment:${row.id}` : `parcel:${row.parcelId}`;
    const found = groups.get(key);
    if (found) found.push(row);
    else {
      groups.set(key, [row]);
      order.push(key);
    }
  }

  return order.map((key) => {
    const items = groups.get(key) ?? [];
    const first = items[0]!;
    const sheets = [...items]
      .sort((a, b) => {
        const left = a.instrumentName ?? "";
        const right = b.instrumentName ?? "";
        return left === right ? a.id.localeCompare(b.id) : left.localeCompare(right);
      })
      .map(sheetOf);
    return {
      key,
      parcelId: first.parcelId,
      parcelCode: first.parcelCode.trim(),
      // A blank code is reported as blank. There is no «Predio 0» and no «Predio —»: a stand-in
      // for a missing datum is a datum somebody will later read as one.
      hasCode: first.parcelCode.trim() !== "",
      sectorLabel: first.sectorLabel,
      chainageLabel: first.chainageLabel,
      side: first.side,
      sheets,
      state: cardStateOf(sheets),
      owed: sheets.filter((sheet) => sheet.owed).length,
      locateAssignmentId: first.id,
    };
  });
}

/** Does this list of cards hold a predio the device cannot name? Drives the notice, once. */
export function hasUnidentifiedParcel(cards: ReadonlyArray<ParcelCard>): boolean {
  return cards.some((card) => card.parcelId === null);
}
