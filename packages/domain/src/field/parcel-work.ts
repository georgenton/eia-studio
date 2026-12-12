import { InvalidInput } from "../core/errors";
import { type CampaignStatus, type InstanceStatus } from "./workflow";
import { type SurveyVersionStatus } from "./survey";

/**
 * One parcel, one person, every sheet the project asks.
 *
 * Until now the product's unit of assignment was *a parcel in a campaign*, and a project running
 * three delivered sheets runs three campaigns (migración 0065), so sending somebody to predio 1
 * meant three separate acts against three separate boards. Nobody doing that work thinks of it as
 * three decisions: the decision is «Pedro levanta el predio 1», and the three fichas follow from
 * it. What follows below is the arithmetic of that single decision, kept pure so it can be read
 * and tested without a database.
 *
 * ## What is deliberately not here
 *
 * No routing, no round robin, no suggestion of who should go. The product still asks a person to
 * name a person (see `assignments.ts`). What changed is how many clicks that costs, not who
 * decides.
 */

/* ---------------------------------------------------------------------------------------------
 * The instruments of a project
 * ------------------------------------------------------------------------------------------ */

/**
 * Why one of the project's sheets cannot be handed out, as a code a surface translates.
 *
 * Codes rather than sentences, for ADR-025's reason: a thrown English message was once rendered
 * verbatim on a Spanish screen. Each one names a different act somebody must perform, which is
 * why they are not collapsed into «no está lista».
 */
export type InstrumentNotAssignableReason =
  /** The sheet exists as a questionnaire but no version of it has been published (ADR-037). */
  | "NO_PUBLISHED_VERSION"
  /**
   * Two or more published versions and no campaign naming one of them.
   *
   * Deliberately a refusal rather than a choice. «The latest» is an ordering, and an ordering is
   * not a decision: a correction is published as the next version while the campaign asking the
   * previous one is still in the field (ADR-037), so guessing here would silently move households
   * onto a questionnaire nobody said to ask.
   */
  | "AMBIGUOUS_PUBLISHED_VERSION"
  /** No current campaign over the sheet, and this caller may not open one. */
  | "NO_CAMPAIGN"
  /** The current campaign names a version that is a draft or has been retired. */
  | "CAMPAIGN_VERSION_NOT_PUBLISHED"
  /** Two draft campaigns over the same sheet: which one is the operation is undecided. */
  | "AMBIGUOUS_CAMPAIGN";

/** A sheet of the project, as the resolver sees it before deciding anything. */
export interface InstrumentFacts {
  readonly templateId: string;
  readonly templateKey: string;
  readonly templateName: string;
  /** Every published version of this sheet. Order is irrelevant and is never used to choose. */
  readonly publishedVersions: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  /**
   * The campaigns of this sheet that can still receive work — `DRAFT` or `ACTIVE`, never `CLOSED`.
   * A closed campaign is the record of an operation that ended (ADR-026) and receives nothing.
   */
  readonly openCampaigns: ReadonlyArray<{
    readonly campaignId: string;
    readonly campaignName: string;
    readonly status: Extract<CampaignStatus, "DRAFT" | "ACTIVE">;
    readonly surveyVersionId: string;
    readonly surveyVersionLabel: string;
    readonly surveyVersionStatus: SurveyVersionStatus;
  }>;
  /** Whether this caller may open a campaign, i.e. holds `field.campaigns.manage`. */
  readonly callerMayOpenCampaign: boolean;
}

/** One sheet that will be handed out, with the exact version it will be handed out against. */
export interface InstrumentPlan {
  readonly templateId: string;
  readonly templateKey: string;
  readonly templateName: string;
  readonly surveyVersionId: string;
  readonly surveyVersionLabel: string;
  /** Null when no campaign exists yet and one must be opened for this sheet. */
  readonly campaignId: string | null;
  readonly campaignName: string | null;
  /** Null together with `campaignId`; `DRAFT` means it still has to be activated. */
  readonly campaignStatus: Extract<CampaignStatus, "DRAFT" | "ACTIVE"> | null;
}

export interface InstrumentBlocked {
  readonly templateId: string;
  readonly templateKey: string;
  readonly templateName: string;
  readonly reason: InstrumentNotAssignableReason;
}

export type InstrumentResolution =
  | { readonly kind: "plan"; readonly plan: InstrumentPlan }
  | { readonly kind: "blocked"; readonly blocked: InstrumentBlocked };

/**
 * Which version of one sheet this assignment names, or why none can be named.
 *
 * The version is resolved **by id**, from one of exactly two sources, and from nowhere else:
 *
 * 1. the campaign that is already the sheet's current operation — somebody chose that version when
 *    they opened it, which is a decision this function must not second-guess; or
 * 2. the sheet's single published version, when there is exactly one and so no choice to make.
 *
 * Any other situation is a blocker with a code. In particular «the most recent published version»
 * is never consulted, because a published version is never withdrawn and a sheet accumulates them.
 */
export function resolveInstrument(facts: InstrumentFacts): InstrumentResolution {
  const blocked = (reason: InstrumentNotAssignableReason): InstrumentResolution => ({
    kind: "blocked",
    blocked: {
      templateId: facts.templateId,
      templateKey: facts.templateKey,
      templateName: facts.templateName,
      reason,
    },
  });

  // An ACTIVE campaign is the sheet's current operation, and there is at most one of them per
  // sheet per project (trigger `app.survey_campaign_one_active_per_instrument`).
  const active = facts.openCampaigns.filter((c) => c.status === "ACTIVE");
  const drafts = facts.openCampaigns.filter((c) => c.status === "DRAFT");
  const current = active[0] ?? (drafts.length === 1 ? drafts[0] : undefined);

  if (active.length === 0 && drafts.length > 1) return blocked("AMBIGUOUS_CAMPAIGN");

  if (current !== undefined) {
    if (current.surveyVersionStatus !== "PUBLISHED") {
      return blocked("CAMPAIGN_VERSION_NOT_PUBLISHED");
    }
    return {
      kind: "plan",
      plan: {
        templateId: facts.templateId,
        templateKey: facts.templateKey,
        templateName: facts.templateName,
        surveyVersionId: current.surveyVersionId,
        surveyVersionLabel: current.surveyVersionLabel,
        campaignId: current.campaignId,
        campaignName: current.campaignName,
        campaignStatus: current.status,
      },
    };
  }

  if (facts.publishedVersions.length === 0) return blocked("NO_PUBLISHED_VERSION");
  if (facts.publishedVersions.length > 1) return blocked("AMBIGUOUS_PUBLISHED_VERSION");
  if (!facts.callerMayOpenCampaign) return blocked("NO_CAMPAIGN");

  const sole = facts.publishedVersions[0];
  if (sole === undefined) return blocked("NO_PUBLISHED_VERSION");
  return {
    kind: "plan",
    plan: {
      templateId: facts.templateId,
      templateKey: facts.templateKey,
      templateName: facts.templateName,
      surveyVersionId: sole.id,
      surveyVersionLabel: sole.label,
      campaignId: null,
      campaignName: null,
      campaignStatus: null,
    },
  };
}

/* ---------------------------------------------------------------------------------------------
 * A parcel that is already somebody's
 * ------------------------------------------------------------------------------------------ */

/**
 * Why a parcel is not free to hand to this person.
 *
 * Both are *outcomes*, not errors: the surface renders a decision for somebody to take, because
 * both legitimate answers — «leave it with them» and «it must change hands» — are decisions the
 * product has no business taking by itself.
 */
export type ParcelHoldReason =
  /** A live assignment names somebody else. Reassigning is a separate, narrower act. */
  | "OTHER_RESPONSIBLE"
  /**
   * A visit, a response or a photograph already exists against this parcel.
   *
   * Not overwritten and not moved. Work captured is a statement one person made about one parcel
   * at one time; what a wrong response needs is a revisit (ADR-038), not a new owner.
   */
  | "WORK_CAPTURED";

/** One live ordinary assignment of a parcel, whatever campaign it belongs to. */
export interface ParcelResponsibilityFacts {
  readonly parcelId: string;
  readonly liveAssignments: ReadonlyArray<{
    readonly campaignId: string;
    readonly assigneeMembershipId: string;
    readonly assigneeName: string | null;
    readonly workStarted: boolean;
  }>;
}

export interface ParcelHold {
  readonly parcelId: string;
  readonly reason: ParcelHoldReason;
  /** Who currently holds it, for the sentence the surface shows. Never an owner's name. */
  readonly assigneeName: string | null;
}

/**
 * Is this parcel free to hand to `assigneeMembershipId`?
 *
 * `null` means yes — either nothing is assigned, or everything assigned already names the same
 * person, which is what makes a second click a no-op rather than a second set of rows.
 *
 * Work captured by **the same person** is not a hold: it is simply the state of their own work,
 * and this operation would change nothing about it. Work captured while somebody else is being
 * named is the one case where both reasons apply, and the stronger one is reported.
 */
export function resolveParcelHold(
  facts: ParcelResponsibilityFacts,
  assigneeMembershipId: string,
): ParcelHold | null {
  const foreign = facts.liveAssignments.filter(
    (a) => a.assigneeMembershipId !== assigneeMembershipId,
  );
  if (foreign.length === 0) return null;
  const withWork = foreign.find((a) => a.workStarted);
  const naming = withWork ?? foreign[0];
  return {
    parcelId: facts.parcelId,
    reason: withWork !== undefined ? "WORK_CAPTURED" : "OTHER_RESPONSIBLE",
    assigneeName: naming?.assigneeName ?? null,
  };
}

/**
 * One current responsibility per parcel, asserted over what a write is about to produce.
 *
 * The database says this too, and says it last: the deferred constraint trigger
 * `app.field_assignment_one_responsible_per_parcel` (migration 0068) refuses a commit in which
 * two live ordinary assignments of one parcel name two different people. This function exists so
 * the refusal arrives as a sentence rather than as a constraint violation, and so the rule is
 * readable in the language the product is written in.
 */
export class ParcelHasAnotherResponsible extends InvalidInput {
  constructor(readonly parcelId: string) {
    super(
      "this parcel is already somebody else's responsibility; a parcel has one responsible " +
        "person at a time, and changing who it is is a decision somebody takes rather than a " +
        "side effect of assigning",
    );
    this.name = "ParcelHasAnotherResponsible";
  }
}

/* ---------------------------------------------------------------------------------------------
 * How one ficha of one parcel is standing
 * ------------------------------------------------------------------------------------------ */

/**
 * The state of a single sheet of a single parcel, as a card shows it.
 *
 * Six values and no colour: every one carries a glyph as well as a word, because a state readable
 * only as a hue is not readable at all — and on a card with eighteen of them side by side, the
 * glyph is what somebody actually scans.
 *
 * `PENDING_SYNC` is in the vocabulary and is **never** derived by a desk read model. It is the
 * device's own state — answers captured in a valley and still in its outbox — and the server, by
 * construction, does not know about work it has not received. The label exists so the phone and
 * the desk say the same word for the same thing (ADR-029); inferring it from a server row would
 * mean the desk announcing a synchronisation nobody is waiting for.
 */
export const FICHA_STATES = [
  "UNASSIGNED",
  "NOT_STARTED",
  "DRAFT",
  "PENDING_SYNC",
  "SUBMITTED",
  "NEEDS_ATTENTION",
] as const;
export type FichaState = (typeof FICHA_STATES)[number];

/* Words: `vocabulary.fichaState.*` in `@eia/i18n`. */

export const FICHA_STATE_PRESENTATION: Readonly<Record<FichaState, { glyph: string }>> = {
  UNASSIGNED: { glyph: "—" },
  NOT_STARTED: { glyph: "○" },
  DRAFT: { glyph: "◐" },
  PENDING_SYNC: { glyph: "↑" },
  SUBMITTED: { glyph: "✓" },
  NEEDS_ATTENTION: { glyph: "!" },
};

/**
 * What a desk can honestly say about one ficha.
 *
 * An available ficha nobody has opened is `NOT_STARTED`, which is **not** a debt: the three sheets
 * of a parcel are each a piece of work somebody will do when they get there, and a surface that
 * counted an untouched one as pending would report a backlog the field does not have.
 */
export function resolveFichaState(facts: {
  readonly hasAssignment: boolean;
  readonly instanceStatus: InstanceStatus | null;
  /** A correction has been requested for the response filed here (ADR-038). */
  readonly correctionRequested: boolean;
}): FichaState {
  if (!facts.hasAssignment) return "UNASSIGNED";
  if (facts.correctionRequested) return "NEEDS_ATTENTION";
  if (facts.instanceStatus === "SUBMITTED") return "SUBMITTED";
  if (facts.instanceStatus === "IN_PROGRESS") return "DRAFT";
  return "NOT_STARTED";
}

/* ---------------------------------------------------------------------------------------------
 * Which regime the work this operation creates belongs to
 * ------------------------------------------------------------------------------------------ */

/**
 * The two regimes a field operation can be, and the one thing that must never decide between them.
 *
 * `HISTORICAL_OBSERVED` is not here: a campaign is an operation somebody is running now, not a
 * figure read out of a finished study.
 */
export const CAPTURE_REGIMES = ["DEMO_SIMULATION", "LIVE_OPERATIONAL"] as const;
export type CaptureRegime = (typeof CAPTURE_REGIMES)[number];

export function isCaptureRegime(value: unknown): value is CaptureRegime {
  return value === "DEMO_SIMULATION" || value === "LIVE_OPERATIONAL";
}

export type CaptureRegimeResolution =
  /** `declared` — somebody said so now; `project` — the project's own campaigns already say so. */
  | {
      readonly kind: "regime";
      readonly regime: CaptureRegime;
      readonly source: "declared" | "project";
    }
  /** Nothing to read and nobody declared. The caller must write nothing. */
  | { readonly kind: "undeclared" }
  /** The declaration contradicts what this project's existing campaigns say. */
  | { readonly kind: "disagrees"; readonly projectRegime: CaptureRegime };

/**
 * The regime a campaign about to be opened should carry — read, never guessed.
 *
 * ## The defect this replaces
 *
 * A campaign opened as a side effect of the first assignment was written `LIVE_OPERATIONAL`,
 * unconditionally, because that is what the explicit campaign opener writes. So the **first click
 * on an empty rehearsal base produced live operational rows**: every visit, every response and
 * every photograph that followed read its regime from that campaign and inherited the label. That
 * is the conversion of a rehearsal into historical fact that invariant 4 exists to forbid, and it
 * is worse than usual here, because `DEMO_SIMULATION` is also the gate that decides whether a
 * response may ever be sent to a model (SECURITY.md §10c).
 *
 * ## Why «no rows yet, therefore a rehearsal» is not the fix
 *
 * It is a guess that is false the first time a real study starts empty — which is every real study
 * on its first day. The absence of rows says nothing at all about what the rows will be.
 *
 * ## What is actually declared, today
 *
 * The **campaign's own provenance record** is this product's declaration of regime for a whole
 * capture chain: `campaignIsDemo` decides a visit's regime, the visit decides the response's, and
 * the visit decides a photograph's. So there are exactly two honest sources, and this function
 * admits only those two:
 *
 * 1. a **declaration by the person deciding**, at the moment the campaign is opened; or
 * 2. the regime this project's **existing campaigns already carry**, when they agree — which is
 *    reading a declaration somebody made earlier, not inferring one from silence.
 *
 * Anything else is `undeclared`, and the caller writes nothing. There is no default in either
 * direction, for the reason IG4-001 gives about the classifier: a wrong `LIVE_OPERATIONAL` turns a
 * rehearsal into fact, and a wrong `DEMO_SIMULATION` hides real household answers from every
 * control that looks for live personal data *and* opens the door to a model.
 */
export function resolveCaptureRegime(facts: {
  readonly declared: CaptureRegime | null;
  /** The regimes the project's campaigns carry, as stored. Unknown values are ignored. */
  readonly projectRegimes: ReadonlyArray<string>;
}): CaptureRegimeResolution {
  const present = new Set(facts.projectRegimes.filter(isCaptureRegime));
  const settled = present.size === 1 ? [...present][0] : undefined;

  if (facts.declared !== null) {
    if (settled !== undefined && settled !== facts.declared) {
      return { kind: "disagrees", projectRegime: settled };
    }
    return { kind: "regime", regime: facts.declared, source: "declared" };
  }
  if (settled !== undefined) return { kind: "regime", regime: settled, source: "project" };
  return { kind: "undeclared" };
}

/* ---------------------------------------------------------------------------------------------
 * The narrow per-campaign acts, and what they may no longer leave behind
 * ------------------------------------------------------------------------------------------ */

/**
 * Why a single-sheet assignment is refused on a project that asks several sheets.
 *
 * `assignParcel` is the older, narrower act: one parcel into one campaign. On a project running one
 * campaign per delivered sheet (migration 0065) it can leave a parcel **partially assigned** — a
 * technician opens predio 1 expecting the sheets the study asks and finds one, with nothing on any
 * screen saying which is missing or why. Since migration 0068 it can also be refused by the
 * database, as a constraint violation rather than as a sentence.
 *
 * The refusal is therefore in the use-case, where hiding a surface never was authorization
 * (invariant 2). What stays permitted is the case that is genuinely one sheet's worth of work:
 *
 * - a project that asks exactly **one** sheet, where no partial set is possible; and
 * - a parcel whose live sheets already name **this same person**, where the act completes a set
 *   somebody already decided — a sheet whose campaign was opened after the parcel was assigned.
 */
export type NarrowAssignmentRefusal =
  /** The parcel has nothing live and the project asks more than one sheet. */
  | "WOULD_LEAVE_PARCEL_PARTIAL"
  /** A live sheet of this parcel names somebody else. One parcel, one person (migration 0068). */
  | "ANOTHER_RESPONSIBLE";

export class ParcelAssignmentWouldBePartial extends InvalidInput {
  constructor(readonly reason: NarrowAssignmentRefusal) {
    super(
      reason === "ANOTHER_RESPONSIBLE"
        ? "this parcel is already somebody else's responsibility; a parcel is one person's work " +
            "across every sheet the project asks, so change the parcel's responsible person " +
            "rather than one sheet of it"
        : "this project asks more than one sheet, so assigning one campaign at a time would " +
            "leave the parcel partially assigned; assign the parcel, which hands over every " +
            "sheet in one transaction",
    );
    this.name = "ParcelAssignmentWouldBePartial";
  }
}

export function assertNarrowAssignmentAllowed(facts: {
  /** How many sheets the project asks — its own `survey_template` rows, not the product's. */
  readonly sheetCount: number;
  /** Every live ordinary assignment of this parcel, whatever campaign it belongs to. */
  readonly liveAssignments: ReadonlyArray<{ readonly assigneeMembershipId: string }>;
  readonly assigneeMembershipId: string;
}): void {
  const foreign = facts.liveAssignments.some(
    (a) => a.assigneeMembershipId !== facts.assigneeMembershipId,
  );
  if (foreign) throw new ParcelAssignmentWouldBePartial("ANOTHER_RESPONSIBLE");
  if (facts.liveAssignments.length === 0 && facts.sheetCount > 1) {
    throw new ParcelAssignmentWouldBePartial("WOULD_LEAVE_PARCEL_PARTIAL");
  }
}

/**
 * Moving **one** sheet of a parcel that has several, which is the hole TD-157 recorded.
 *
 * Migration 0068 refuses a commit in which two live ordinary assignments of one parcel name two
 * different people, so a coordinator who changed the technician of one ficha got a
 * `unique_violation` from a trigger instead of a sentence — unless they happened to change all
 * three. The rule is the one the owner asked for; what was missing was an act that performs it.
 *
 * So the narrow move is refused **when there is a sibling to contradict**, and the refusal names
 * the act that moves the whole parcel in one transaction. A parcel with a single live sheet still
 * moves narrowly, because there is nothing it could leave inconsistent, and a **correction
 * revisit** is untouched: who performs a correction is part of what was requested (ADR-038), and
 * the trigger excludes those rows for the same reason.
 */
export class ParcelResponsibilityMovesWholeParcel extends InvalidInput {
  constructor(readonly siblingCount: number) {
    super(
      "this parcel has other sheets assigned, and a parcel has one responsible person across all " +
        "of them; move the parcel's responsible person, which moves every live sheet in one " +
        "transaction, rather than one sheet of it",
    );
    this.name = "ParcelResponsibilityMovesWholeParcel";
  }
}

export function assertNarrowReassignmentAllowed(facts: {
  /** Live ordinary assignments of the same parcel **other than** the one being moved. */
  readonly siblingCount: number;
}): void {
  if (facts.siblingCount > 0) {
    throw new ParcelResponsibilityMovesWholeParcel(facts.siblingCount);
  }
}

/* ---------------------------------------------------------------------------------------------
 * *Mi trabajo*, as a list of parcels
 * ------------------------------------------------------------------------------------------ */

/**
 * One card per parcel on the technician's own list, which is what the phone already draws.
 *
 * ## What was wrong
 *
 * The web list grouped by **instrument**: a heading per sheet, and under each a row reading
 * *P-003*. A project running three delivered sheets (migration 0065) therefore showed one parcel
 * as three unrelated lines, in three parts of a scrolling list, with nothing on any of them saying
 * which sheet was about to open. The phone was corrected to read parcel-first; the desk was not, so
 * **the two clients disagreed about what a day's work is** — and the owner's success measure is
 * written about exactly that agreement.
 *
 * ## Grouping is by the server's identifier and by nothing else
 *
 * `parcelId`. Not the code, which is text somebody typed and is unique only per project; not the
 * sector, which is prose; not the position, which is not an identity. Each of those merges two
 * parcels the day two of them print the same number, and a merged card is a technician filling one
 * parcel's sheet believing it is another's — worse than three confusing rows.
 *
 * ## Why this is pure
 *
 * The same reason `apps/field/src/core/parcel-cards.ts` is: «submitting the first sheet must not
 * close the other two» is then an assertion rather than a hope. The two implementations are
 * deliberately separate — one reads a device's local rows and the other a server read model — and
 * what they share is this vocabulary, `FICHA_STATES`, so the words and the glyphs cannot drift.
 */
export interface MyWorkSheetFacts {
  readonly assignmentId: string;
  readonly parcelId: string;
  readonly parcelCode: string;
  readonly sectorLabel: string | null;
  readonly chainageM: number | null;
  /** The sheet by the name it carries, so a technician knows which they are opening. */
  readonly instrumentName: string;
  /**
   * Where this sheet comes in the delivery that declared it, 1-based, or null when nobody declared
   * one. The server reads it from the instrument; this function never derives it from a name.
   */
  readonly deliveryOrdinal: number | null;
  readonly instanceStatus: InstanceStatus | null;
  /** A revisit says what it is before it is opened (ADR-038). Never a previous answer. */
  readonly correctsAssignmentId: string | null;
  readonly correctionReason: string | null;
}

export interface MyWorkSheet {
  readonly assignmentId: string;
  readonly instrumentName: string;
  readonly state: FichaState;
  readonly isCorrection: boolean;
  readonly correctionReason: string | null;
}

export interface MyWorkParcelCard {
  /** Stable key, derived from the identity and never from a position in a list. */
  readonly key: string;
  readonly parcelId: string;
  readonly parcelCode: string;
  /** False when the code is blank. There is no «Predio 0» and no stand-in. */
  readonly hasCode: boolean;
  readonly sectorLabel: string | null;
  readonly chainageM: number | null;
  readonly sheets: ReadonlyArray<MyWorkSheet>;
  /** The card's own state: the first thing any of its sheets needs. */
  readonly state: FichaState;
  /** Sheets still to deliver. A sheet nobody has started counts; a submitted one does not. */
  readonly pending: number;
}

/**
 * The order in which a technician must act, which is what a card's own state reports.
 *
 * `SUBMITTED` is last, so a parcel reads *Enviada* only when **every** one of its sheets is — the
 * whole reason the card exists. `NOT_STARTED` sits above it, because a parcel with one sheet
 * delivered and two untouched is not a finished parcel. `PENDING_SYNC` is in the vocabulary and
 * never derived here: it is the device's own state, and the server does not know about work it has
 * not received.
 */
const CARD_STATE_ORDER: ReadonlyArray<FichaState> = [
  "NEEDS_ATTENTION",
  "DRAFT",
  "PENDING_SYNC",
  "UNASSIGNED",
  "NOT_STARTED",
  "SUBMITTED",
];

export function resolveParcelCardState(sheets: ReadonlyArray<{ state: FichaState }>): FichaState {
  for (const candidate of CARD_STATE_ORDER) {
    if (sheets.some((sheet) => sheet.state === candidate)) return candidate;
  }
  return "NOT_STARTED";
}

/** Where a sheet with no declared ordinal sorts: after every sheet that has one, never at zero. */
const NO_DELIVERY_ORDINAL = Number.MAX_SAFE_INTEGER;

function bySheetDeliveryOrder(a: MyWorkSheetFacts, b: MyWorkSheetFacts): number {
  const left = a.deliveryOrdinal ?? NO_DELIVERY_ORDINAL;
  const right = b.deliveryOrdinal ?? NO_DELIVERY_ORDINAL;
  if (left !== right) return left - right;
  if (a.instrumentName !== b.instrumentName) {
    return a.instrumentName.localeCompare(b.instrumentName);
  }
  return a.assignmentId.localeCompare(b.assignmentId);
}

export function groupMyWorkByParcel(
  rows: ReadonlyArray<MyWorkSheetFacts>,
): ReadonlyArray<MyWorkParcelCard> {
  const order: string[] = [];
  const groups = new Map<string, MyWorkSheetFacts[]>();
  for (const row of rows) {
    const found = groups.get(row.parcelId);
    if (found) found.push(row);
    else {
      groups.set(row.parcelId, [row]);
      order.push(row.parcelId);
    }
  }

  return order.map((parcelId) => {
    const items = groups.get(parcelId) ?? [];
    const first = items[0]!;
    /*
     * In the **delivery's** order, then by name, then by assignment id.
     *
     * It used to be by name alone, on the stated grounds that the product declares no order for a
     * project's instruments. It does declare one (ADR-049) — the ordinal the loader wrote on the
     * instrument — and with the delivered titles alphabetical happens to agree for these three and
     * would stop agreeing the day a fourth arrives or a title is corrected. An order that is right
     * by coincidence is the defect, not the order it produced.
     *
     * A sheet with no ordinal sorts **last**: a position nobody declared is not position zero. The
     * two remaining keys make the order total, so it is identical on every reload — and identical
     * to `apps/field/src/core/parcel-cards.ts`, which takes the same decision from the position the
     * pack delivered. The two implementations stay separate; the ordering rule is the same one.
     */
    const sheets: MyWorkSheet[] = [...items].sort(bySheetDeliveryOrder).map((row) => ({
      assignmentId: row.assignmentId,
      instrumentName: row.instrumentName,
      state: resolveFichaState({
        hasAssignment: true,
        instanceStatus: row.instanceStatus,
        // A revisit is work to do, not an alarm: the row says it is a correction and carries the
        // reason. `NEEDS_ATTENTION` on the desk means somebody has asked for a correction of a
        // response already filed, which is not what a technician holding the revisit sees.
        correctionRequested: false,
      }),
      isCorrection: row.correctsAssignmentId !== null,
      correctionReason: row.correctionReason,
    }));

    return {
      key: `parcel:${parcelId}`,
      parcelId,
      parcelCode: first.parcelCode.trim(),
      hasCode: first.parcelCode.trim() !== "",
      sectorLabel: first.sectorLabel,
      chainageM: first.chainageM,
      sheets,
      state: resolveParcelCardState(sheets),
      pending: sheets.filter((sheet) => sheet.state !== "SUBMITTED").length,
    };
  });
}
