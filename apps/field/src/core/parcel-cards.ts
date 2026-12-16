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

/**
 * What the **server** says it already holds for one sheet.
 *
 * ## The defect this exists to close
 *
 * `sheetStateOf` read `row.surveyState` alone, and `listAssignments` resolves that to
 * `NOT_STARTED` whenever there is no `local_survey` row. So a response submitted from the web —
 * server assignment `COMPLETED`, server instance `SUBMITTED` — read as *Sin iniciar* on a clean
 * installation, and the card offered **Iniciar** on all three sheets. An independent audit
 * reproduced it. The absence of a local row is not evidence that nothing was captured; it is the
 * absence of evidence, and the server's own statement is the fact.
 *
 * Both halves of that statement are read, because either alone can be the one that is set: the
 * instance's own status, and the assignment's. `COMPLETED` is what the server calls an assignment
 * whose response was submitted (`packAssignmentSchema`), and a pack that carries it without an
 * instance status still must not produce a *Iniciar*.
 */
export const REMOTE_CAPTURES = ["NONE", "DRAFT_ELSEWHERE", "SUBMITTED_ELSEWHERE"] as const;
export type RemoteCapture = (typeof REMOTE_CAPTURES)[number];

/** What the server already holds for this assignment, from the pack's own fields. */
export function remoteCaptureOf(
  row: Pick<LocalAssignmentRow, "serverStatus" | "instanceId" | "instanceStatus">,
): RemoteCapture {
  if (row.instanceStatus === "SUBMITTED" || row.serverStatus === "COMPLETED") {
    return "SUBMITTED_ELSEWHERE";
  }
  // An instance the server holds that it has not been told is finished: a draft, and not
  // necessarily this device's. `instanceId` alone is enough — a status the pack did not fill in
  // is unknown, and unknown work is still work.
  if (row.instanceStatus === "IN_PROGRESS" || row.instanceId !== null) return "DRAFT_ELSEWHERE";
  return "NONE";
}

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
  /** What the server already holds, independently of what this device holds. */
  readonly remoteCapture: RemoteCapture;
  /** Whether this device holds a `local_survey` row for the sheet at all. */
  readonly holdsLocalWork: boolean;
  /**
   * Whether this sheet is part of what the device still owes the server.
   *
   * **A sheet that is available and not started is not a debt.** It is work nobody has begun, and
   * counting it would inflate every number a technician is asked to trust — the card's own
   * summary, the chip, the badge and the sign-out refusal. The database agrees:
   * `summarisePendingWork` counts `local_survey` rows whose state is neither `SYNCED` nor
   * `NOT_STARTED`, and a sheet nobody has started has no `local_survey` row at all.
   *
   * Read from the **local** survey state and never from the state the card displays, which is a
   * different question. A response submitted from another device reads *Enviada* and is owed by
   * nobody here; a revoked assignment with nothing captured against it needs a person and owes
   * the server nothing either. Deriving the debt from the displayed state made both of those a
   * pending delivery that no synchronisation could ever discharge.
   */
  readonly owed: boolean;
  /**
   * Why this sheet needs a person, when it does. `null` on every other sheet.
   *
   * Non-null **exactly** when `state === "NEEDS_ATTENTION"`, which is asserted rather than
   * trusted: a word on screen whose explanation came from a second, drifting derivation would be
   * worse than the single word it replaced.
   */
  readonly attentionReason: SheetAttentionReason | null;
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
  /** What the card reads out: how many sheets are in each state, worst first. */
  readonly summary: ReadonlyArray<SheetStateCount>;
  /**
   * How many of its sheets this device still owes the server. May be zero with work present.
   *
   * Split, because the two halves ask for different things from the technician (TD-187): a
   * **draft** is work nobody has finished, and no amount of signal closes it; a **finished**
   * sheet is work that only needs a connection. One number told somebody with two half-written
   * sheets to go and find coverage.
   */
  readonly owed: number;
  /** Of `owed`, the ones nobody has finished writing. Synchronising does not reduce this. */
  readonly owedDrafts: number;
  /**
   * An assignment to hand to the offline map.
   *
   * *Ubicar predio* is drawn from the cartography this device holds, which is keyed by assignment
   * (`screens/parcel-map.tsx`), so the card offers the first of its own. Any of them resolves to
   * the same geometry, because they are the same predio — which is the point of the card.
   */
  readonly locateAssignmentId: string;
}

/**
 * The sheet state a row is in, from what the device knows **and** what the server said.
 *
 * Two sources, and neither one is allowed to answer alone. The device's state is authoritative
 * about the device: a draft on this phone is a draft on this phone whatever a server thinks. The
 * server's state is authoritative about the study: a response it holds as submitted exists,
 * whether or not this installation ever saw it.
 *
 * The one case where they disagree irreconcilably — a draft being typed here against a response
 * the server already holds as **submitted** — is `NEEDS_ATTENTION` and nothing is touched. The
 * answers stay exactly as they were typed (invariant 9), the local state stays whatever it was,
 * and the screen says a person has to settle it. Overwriting either side is the one thing this
 * function must never cause: not the remote response, which is somebody's submitted interview,
 * and not the local draft, which may be hours of work in a valley with no signal.
 *
 * A survey already sent from **this** device (`READY_TO_SYNC`, `SYNCING`) is not that case. It is
 * the ordinary one: our own submission is in flight, or its receipt was lost, and the server
 * replays the receipt as `duplicate` on the next synchronisation (`core/survey-state.ts`).
 * Shouting *Requiere atención* at a technician for the commonest sequence in the application
 * would teach them to ignore the word.
 */
export function sheetStateOf(row: LocalAssignmentRow): SheetState {
  // A revoked assignment needs a person whatever its survey says: the server has taken the work
  // away and the device is still holding what was captured against it (ADR-028).
  if (row.revokedAt !== null) return "NEEDS_ATTENTION";
  const remote = remoteCaptureOf(row);
  switch (row.surveyState) {
    case "NOT_STARTED":
      // The device holds nothing, so the server's own statement is the only fact there is.
      if (remote === "SUBMITTED_ELSEWHERE") return "SYNCED";
      if (remote === "DRAFT_ELSEWHERE") return "NEEDS_ATTENTION";
      return "NOT_STARTED";
    case "DRAFT":
      return remote === "SUBMITTED_ELSEWHERE" ? "NEEDS_ATTENTION" : "DRAFT";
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
/**
 * **Why** a sheet needs a person — because *Requiere atención* is four different situations.
 *
 * ## The defect this names (TD-187)
 *
 * A technician opened a predio reading *«! Requiere atención · Empezada en otro dispositivo»*,
 * found the title, the version, the 79 questions and the photograph section, and **no action and
 * no reason**. Nothing was lost — the server held those responses and coordination read them from
 * the web — but *«it is kept in the database»* is not *«the technician can get it back»*, and only
 * the first was true. One word was standing in for four situations whose answers differ:
 *
 * - `ASSIGNMENT_REVOKED` — the study took the work away. Whatever was captured stays, and the
 *   person who settles it is coordination, not whoever is standing beside the road.
 * - `DRAFT_ON_ANOTHER_DEVICE` — some device began this sheet and never submitted it. **It cannot
 *   be continued here**: the answers are on that device and this product never moves a draft
 *   between phones. Finishing it means capturing again, on the version in force, and the screen
 *   has to say so rather than opening a form that looks resumable and is not.
 * - `SUBMITTED_WHILE_DRAFTING` — the study already holds a submitted response and this device
 *   holds a draft of the same sheet. Neither is touched (invariant 9) and neither is thrown away;
 *   which one counts is a correction, and that is a decision somebody with the permission makes.
 * - `UNCLASSIFIED_LOCAL_STATE` — the device cannot place its own row. The useful action is the
 *   diagnostics screen, not a guess.
 *
 * `null` for every sheet that is not in attention: a reason is not a label with a blank option.
 */
export type SheetAttentionReason =
  | "ASSIGNMENT_REVOKED"
  | "DRAFT_ON_ANOTHER_DEVICE"
  | "SUBMITTED_WHILE_DRAFTING"
  | "UNCLASSIFIED_LOCAL_STATE";

export function sheetAttentionReasonOf(row: LocalAssignmentRow): SheetAttentionReason | null {
  // Same order as `sheetStateOf`, and deliberately so: a reason that disagreed with the state it
  // explains would be worse than no reason at all.
  if (row.revokedAt !== null) return "ASSIGNMENT_REVOKED";
  const remote = remoteCaptureOf(row);
  switch (row.surveyState) {
    case "NOT_STARTED":
      if (remote === "SUBMITTED_ELSEWHERE") return null;
      return remote === "DRAFT_ELSEWHERE" ? "DRAFT_ON_ANOTHER_DEVICE" : null;
    case "DRAFT":
      return remote === "SUBMITTED_ELSEWHERE" ? "SUBMITTED_WHILE_DRAFTING" : null;
    case "READY_TO_SYNC":
    case "SYNCING":
    case "SYNCED":
      return null;
    default:
      return "UNCLASSIFIED_LOCAL_STATE";
  }
}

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

/** How many of a predio's sheets are in each state, in the order a technician reads them. */
export interface SheetStateCount {
  readonly state: SheetState;
  readonly count: number;
}

/**
 * The order the breakdown is read in: what must be acted on, then what is done, then what is free.
 *
 * `SYNCED` before `NOT_STARTED` so a predio with one sheet delivered reads *1 enviada · 2
 * disponibles* — the sentence the owner's own measure asks for.
 */
const SUMMARY_ORDER: ReadonlyArray<SheetState> = [
  "NEEDS_ATTENTION",
  "READY_TO_SYNC",
  "DRAFT",
  "SYNCED",
  "NOT_STARTED",
];

/**
 * What a predio's work actually is, in counts rather than in one word.
 *
 * ## Why one word was wrong
 *
 * The card showed `cardStateOf` — the worst thing any sheet is doing — as its summary. With one
 * sheet delivered and two untouched that reads **Sin iniciar**, which is false about a predio
 * somebody has already filled in a form for, and it is false in the direction that costs work:
 * a technician reading *Sin iniciar* has no reason to look inside, and the delivered sheet is
 * invisible until they do.
 *
 * No single word is true of three sheets in three states, so the card stops trying to find one.
 * `cardStateOf` keeps its own meaning — what to act on first — and is still what raises
 * *Requiere atención*; this is what the card reads out.
 */
export function summariseSheets(
  sheets: ReadonlyArray<ParcelCardSheet>,
): ReadonlyArray<SheetStateCount> {
  return SUMMARY_ORDER.map((state) => ({
    state,
    count: sheets.filter((sheet) => sheet.state === state).length,
  })).filter((entry) => entry.count > 0);
}

function sheetOf(row: LocalAssignmentRow): ParcelCardSheet {
  const state = sheetStateOf(row);
  const remoteCapture = remoteCaptureOf(row);
  const holdsLocalWork = row.localSurveyId !== null;
  return {
    assignmentId: row.id,
    instrumentName: row.instrumentName,
    state,
    /*
     * `OPEN` rather than whatever the state would offer, when the capture is the **server's** and
     * not this device's. There is nothing here to continue and nothing here to fix: the response
     * was captured elsewhere, this phone does not hold its answers, and reading them is a
     * permission a technician does not have (SECURITY.md §10b). A revoked row keeps `REVIEW`,
     * because there the thing needing attention is on this device.
     */
    action:
      !holdsLocalWork && remoteCapture !== "NONE" && row.revokedAt === null
        ? "OPEN"
        : sheetActionOf(state),
    surveyState: row.surveyState,
    isCorrection: row.correctsAssignmentId !== null,
    revoked: row.revokedAt !== null,
    remoteCapture,
    holdsLocalWork,
    // Not started is not owed; delivered is not owed. Everything this device holds in between is.
    owed: row.surveyState !== "NOT_STARTED" && row.surveyState !== "SYNCED",
    /*
     * Why, when the state is `NEEDS_ATTENTION`, and null otherwise (TD-187). Carried on the sheet
     * rather than recomputed by the screen, so the sentence and the badge cannot disagree.
     */
    attentionReason: sheetAttentionReasonOf(row),
  };
}

/** Where a row with no position sorts: after every row that has one, never at zero. */
const NO_POSITION = Number.MAX_SAFE_INTEGER;

function byDeliveryOrder(a: LocalAssignmentRow, b: LocalAssignmentRow): number {
  const left = a.instrumentPosition ?? NO_POSITION;
  const right = b.instrumentPosition ?? NO_POSITION;
  if (left !== right) return left - right;
  const leftName = a.instrumentName ?? "";
  const rightName = b.instrumentName ?? "";
  if (leftName !== rightName) return leftName.localeCompare(rightName);
  return a.id.localeCompare(b.id);
}

/**
 * One card per predio, in the order the technician drives.
 *
 * Insertion order: `listAssignments` already orders by abscissa and then by code, which is the
 * order of the road, and a card appears where its first sheet did.
 *
 * ## Sheets inside a card are in the **delivery's** order, not in alphabetical order
 *
 * They used to be sorted by the sheet's name, on the stated grounds that the product declares no
 * order for its instruments. It does declare one — it just does not travel as a field yet. With
 * the delivered titles, alphabetical puts *ANÁLISIS DE PRECIO COMERCIAL DE PREDIOS AFECTADOS*
 * before *FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS*, so the second form of the
 * delivery is offered first. A list of this road's three template keys in `apps/field` is what
 * CLAUDE.md rule 3 forbids, so the device sorts by `instrumentPosition` — the position the pack
 * arrived in, stored by local migration 13 — and never re-decides the order itself.
 *
 * A row with no position sorts **last**, by name: a position nobody sent is not position zero.
 * Name then assignment id break the remaining ties, so the order is total and identical on every
 * phone and after every refresh.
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
    const sheets = [...items].sort(byDeliveryOrder).map(sheetOf);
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
      summary: summariseSheets(sheets),
      owed: sheets.filter((sheet) => sheet.owed).length,
      owedDrafts: sheets.filter((sheet) => sheet.owed && sheet.surveyState === "DRAFT").length,
      locateAssignmentId: first.id,
    };
  });
}

/** Does this list of cards hold a predio the device cannot name? Drives the notice, once. */
export function hasUnidentifiedParcel(cards: ReadonlyArray<ParcelCard>): boolean {
  return cards.some((card) => card.parcelId === null);
}
