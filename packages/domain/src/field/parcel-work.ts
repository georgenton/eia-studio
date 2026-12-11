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
 * `app.field_assignment_one_responsible_per_parcel` (migration 0069) refuses a commit in which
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
