import { z } from "zod";

import {
  commandOutcomeSchema,
  packAssignmentSchema,
  packCampaignSchema,
  mediaLocationProvenance as mediaLocationProvenanceV4,
  packProjectSchema,
  packSurveyVersionSchema,
  packValiditySchema,
  wireLocationSchema,
} from "./protocol";

/**
 * Protocol v4: a technician's work is not only surveys (ADR-041).
 *
 * ## Why a second module and not a bigger one
 *
 * Every v3 object is `.strict()`. A field added to one of them is a parse error on a device
 * built against v3 — which is the point of `.strict()`, and the reason the version number
 * exists. So v3 stays exactly as it is, byte for byte, and v4 lives beside it: new endpoints,
 * new literals, and the v3 schemas **reused where the shape is genuinely the same** rather than
 * copied. `packAssignmentSchema` describes an assignment identically in both; re-declaring it
 * would be two definitions of one fact, and the one that drifted would be found on a phone.
 *
 * A device speaking v3 keeps working against `/api/field/*`. A device speaking v4 uses
 * `/api/field/v4/*`. There is no negotiation and no shared body that means two things — the brief
 * for this block asked for clarity over cleverness, and a URL segment is the clearest version
 * marker there is.
 *
 * ## What changed, and why each change needed a version
 *
 * - **Work is a union, not a campaign.** A project with a closed survey campaign and five
 *   pending invitations is a project a technician must be able to work in. v3's pack has a
 *   required `campaign`, so it cannot express that at all; v4's `surveyWork` is nullable.
 * - **Discovery answers with a list.** v3's `/scope` has a terminal `multiple_field_projects`
 *   state, because the app held one pack by database constraint. v4 returns the projects and
 *   lets the person choose, which is the decision that was being withheld from them.
 * - **One new command.** `socialization.delivery.record`, with its own payload and its own
 *   conflict vocabulary.
 */
export const FIELD_SYNC_PROTOCOL_VERSION_V4 = 4;

/** Bumped from 1: the pack's top level is a different object (`surveyWork`, `socializationWork`). */
export const FIELD_PACK_SCHEMA_VERSION_V4 = 2;

const uuid = z.string().uuid();
const deviceInstant = z.iso.datetime();

/* ---------------------------------------------------------------------------------------------
 * Discovery — in which projects do I have work?
 * ------------------------------------------------------------------------------------------ */

export const WORK_KINDS = ["survey", "socialization"] as const;
export const workKindSchema = z.enum(WORK_KINDS);
export type WorkKind = z.infer<typeof workKindSchema>;

export const fieldProjectWithWorkSchema = z
  .object({
    tenantSlug: z.string().min(1).max(80),
    projectSlug: z.string().min(1).max(80),
    projectName: z.string().min(1).max(200),
    /** Which kinds of work are waiting. Both may be present; at least one always is. */
    work: z.array(workKindSchema).min(1),
  })
  .strict();
export type FieldProjectWithWork = z.infer<typeof fieldProjectWithWorkSchema>;

/**
 * Every project this technician has work in — and nothing about the ones they merely belong to.
 *
 * Eligibility is **work**, not membership: an own survey assignment that is `PENDING` or
 * `IN_PROGRESS` in an `ACTIVE` campaign, or an own `PENDING` invitation. A person added to six
 * projects and given work in one has one project here.
 *
 * The list is returned even when it has one entry, so the application decides what to do with
 * one and with five by the same code path. What it must not do is **pick** when there are
 * several: that is a person's choice about whose morning this is.
 */
export const fieldWorkScopeResponseSchema = z
  .object({
    protocolVersion: z.literal(FIELD_SYNC_PROTOCOL_VERSION_V4),
    projects: z.array(fieldProjectWithWorkSchema),
  })
  .strict();
export type FieldWorkScopeResponse = z.infer<typeof fieldWorkScopeResponseSchema>;

/* ---------------------------------------------------------------------------------------------
 * The pack
 * ------------------------------------------------------------------------------------------ */

/**
 * One invitation, as a technician needs to deliver it — and no more.
 *
 * The event's words, the parcel's code, and a label if somebody wrote one. No other parcel of
 * the project, no other technician's invitation, no survey answer, no geometry, no attendance.
 * `revision` is what the device sends back with a delivery, so a reassignment that happened
 * while it was offline is a conflict rather than a silent re-attribution.
 */
export const packInvitationSchema = z
  .object({
    invitationId: uuid,
    revision: z.number().int().positive(),
    status: z.enum(["PENDING", "DELIVERED", "REFUSED", "CANCELLED"]),
    parcelId: uuid,
    parcelCode: z.string().min(1).max(40),
    sectorLabel: z.string().max(120).nullable(),
    /** Already formatted (`2+840`): surveying notation reads the same in either language. */
    chainageLabel: z.string().max(40).nullable(),
    recipientLabel: z.string().max(160).nullable(),
    eventId: uuid,
    eventTitle: z.string().min(1).max(200),
    startsAt: z.iso.datetime(),
    timezone: z.string().min(3).max(60),
    locationLabel: z.string().min(1).max(300),
    purpose: z.string().max(1000).nullable(),
  })
  .strict();
export type PackInvitation = z.infer<typeof packInvitationSchema>;

/** The survey half, absent when the project has no active campaign. */
export const packSurveyWorkSchema = z
  .object({ campaign: packCampaignSchema, assignments: z.array(packAssignmentSchema) })
  .strict();
export type PackSurveyWork = z.infer<typeof packSurveyWorkSchema>;

export const packSocializationWorkSchema = z
  .object({ invitations: z.array(packInvitationSchema) })
  .strict();
export type PackSocializationWork = z.infer<typeof packSocializationWorkSchema>;

/**
 * A questionnaire a technician may answer **without having been assigned anything**.
 *
 * The pack's other sections answer *what work is mine?* — an assignment, an invitation. This one
 * answers a different question: *what may I fill in at an assembly convened before the cartography
 * arrived?* So it carries the definition and nothing else. There is no campaign in it, because
 * there is no campaign; no assignment, because there is none; and no parcel, because that is the
 * point.
 *
 * The catalogues travel in the pack's existing `catalogues` section, which is already whole and
 * project-independent, so a loose capture's cascade works in airplane mode with no addition.
 */
export const packLooseSurveySchema = z
  .object({
    instrumentName: z.string().min(1).max(200),
    surveyVersion: packSurveyVersionSchema,
  })
  .strict();
export type PackLooseSurvey = z.infer<typeof packLooseSurveySchema>;

export const packLooseWorkSchema = z
  .object({ surveys: z.array(packLooseSurveySchema).max(20) })
  .strict();
export type PackLooseWork = z.infer<typeof packLooseWorkSchema>;

/**
 * The v4 pack.
 *
 * `surveyWork` is **nullable** and that single change is most of why this version exists: a
 * project whose campaign closed last month, with five invitations still to deliver, must produce
 * a valid and operable pack. In v3 it could not — `campaign` was required — so the device was
 * told `no_active_campaign` and had nothing to do in a project where it had plenty.
 */
/**
 * An entry of an official list: the code an answer stores, the name a screen shows, and the word
 * the publisher uses for it.
 *
 * `kind` travels because *YANTZAZA · Cabecera cantonal* and *CHICAÑA · Parroquia rural* are the
 * same level of the same cascade and not the same kind of place, and a phone with no signal has no
 * second source to ask. Defaulted rather than required so a pack built before this field parses.
 */
export const packTerritoryEntrySchema = z
  .object({
    code: z.string().min(1).max(12),
    name: z.string().min(1).max(160),
    kind: z.string().max(60).default(""),
  })
  .strict();

export const packCataloguesSchema = z
  .object({
    territory: z
      .object({
        catalogue: z.literal("ec-dpa"),
        edition: z.string().min(1).max(20),
        /** Shown beside the control, so the reader can see which edition answered. */
        sourceLabel: z.string().min(1).max(200),
        provinces: z.array(packTerritoryEntrySchema),
        cantons: z.array(packTerritoryEntrySchema.extend({ province: z.string().min(1).max(12) })),
        parishes: z.array(packTerritoryEntrySchema.extend({ canton: z.string().min(1).max(12) })),
      })
      .strict(),
  })
  .strict();
export type PackCatalogues = z.infer<typeof packCataloguesSchema>;

/**
 * The regime the device declares, and it is declared rather than inferred.
 *
 * This was `z.literal("DEMO_SIMULATION")` while `LIVE_OPERATIONAL` was refused by name whatever the
 * caller's role: admitting it would have described a capability the product did not have and put a
 * value on a phone the server always rejected. Migration 0084 built the authorization the gate
 * reads, so the refusal is now conditional and the enum states both values the wire may carry.
 *
 * Widening it is only half. A device built before the authorization existed declares
 * `DEMO_SIMULATION` for everything, and a project with real interviews accepting that would file a
 * household's answers **as a simulation** — so the server refuses a declaration that disagrees with
 * the project (`requiredCaptureRegime`), and refuses it rather than correcting it. Which regime a
 * project is under now travels in the pack as `captureRegime`, to a client that asks for it
 * (TD-189). An application that has not been rebuilt does not ask, goes on declaring
 * `DEMO_SIMULATION`, and is refused by name in an authorized project — which is the honest
 * outcome, and its pending work is kept on the phone rather than discarded.
 */
export const looseDeclaredRegimeSchema = z.enum(["DEMO_SIMULATION", "LIVE_OPERATIONAL"]);
export type LooseDeclaredRegime = z.infer<typeof looseDeclaredRegimeSchema>;

/**
 * The regime a capture made in this project must declare, and until when (TD-189, ADR-057).
 *
 * Two fields and no third: there is nothing here that says *why*, because a device has no use for
 * the reference of a decision it did not take, and a reason travelling to a phone is a reason that
 * ends up on a screen somebody photographs.
 */
export const packCaptureRegimeSchema = z
  .object({
    required: looseDeclaredRegimeSchema,
    validUntil: z.iso.datetime().nullable(),
  })
  .strict();
export type PackCaptureRegime = z.infer<typeof packCaptureRegimeSchema>;

export const workPackSchema = z
  .object({
    schemaVersion: z.literal(FIELD_PACK_SCHEMA_VERSION_V4),
    protocolVersion: z.literal(FIELD_SYNC_PROTOCOL_VERSION_V4),
    technician: z
      .object({ userId: uuid, email: z.email(), name: z.string().max(200).nullable() })
      .strict(),
    project: packProjectSchema,
    surveyWork: packSurveyWorkSchema.nullable(),
    /**
     * **Every** current instrument, when the client said it can read more than one.
     *
     * A study uses more than one delivered sheet, and until migration 0065 a project could run one
     * campaign, so only one of them reached a phone. This is the list; `surveyWork` above stays
     * and carries the **first** of it, because an application built before this field parses this
     * object strictly and a new key would stop it downloading work altogether — the opposite of
     * what a correction is for. An old device therefore keeps the instrument it already had and
     * sees no other until it is updated (ADR-028 §compatibility).
     *
     * Nullish rather than optional-with-default: a server that does not send it and a client that
     * cannot read it must both behave exactly as they did yesterday.
     */
    surveyWorks: z.array(packSurveyWorkSchema).nullish(),
    socializationWork: packSocializationWorkSchema,
    /**
     * The closed lists a question draws its answer from, so the cascade works in airplane mode.
     *
     * Optional for the same reason the question's controls are (`protocol.ts`): an application
     * built before ADR-042 parses this object strictly and would refuse a pack carrying a key it
     * does not know. Sent only to a client that asks.
     *
     * The catalogue travels **whole**, not narrowed to the project's own province: a household's
     * address, a birthplace and a deed can name anywhere in the country, and a technician four
     * hours from a signal cannot fetch the rest.
     */
    catalogues: packCataloguesSchema.nullish(),
    /**
     * The questionnaires answerable with no assignment at all (migration 0066).
     *
     * Nullish and **sent only to a client that asks** (`supports.looseCapture`), for the reason
     * `catalogues` above gives and `surveyWorks` gives again: every object here is `.strict()`, so
     * a key an installed build does not know would stop it downloading work altogether — the
     * opposite of what this is for.
     *
     * Its presence is what lets a device prepare a jornada in a project where the technician has no
     * parcel, no invitation and no campaign, which until now answered `no_work_assigned` and
     * withheld the definitions, the catalogues and the validity window together.
     */
    looseWork: packLooseWorkSchema.nullish(),
    /**
     * **Which base these rows came from** — an opaque token the server mints per project (TD-166).
     *
     * The question it answers is the one a device cannot otherwise answer: *are the rows I am
     * holding from the base I downloaded them from?* Until now a phone compared identifiers, and
     * identifiers survive a reload — the same e-mail, the same project slug and the same parcel
     * code come back over different rows, so a queue minted against the old base was replayed
     * against the new one and the verdict was *same*.
     *
     * It sits at the **top level and not inside `project`**, because `packProjectSchema` is
     * `.strict()` and an installed build parses it: a key inside it would stop that build
     * downloading work at all. Nullish and sent only to a client that asks
     * (`supports.dataGeneration`), which is the rule `catalogues`, `surveyWorks` and `looseWork`
     * already follow.
     *
     * **It is not a timestamp and not a counter.** A reader cannot tell from it how old a base is
     * or which of two is newer, and that is deliberate: the only question is equality, and a value
     * that invited ordering would be read as a version of the study.
     */
    dataGeneration: uuid.nullish(),
    /**
     * **What this project's captures are**, as of the moment the pack was built (TD-189).
     *
     * Until now a device declared `DEMO_SIMULATION` for every loose capture and every temporary
     * parcel, because that was the only regime the server would accept. ADR-057 made the answer a
     * property of the project — an authorization is recorded, or it is not — and the server
     * refuses a declaration that disagrees with it rather than correcting it. A device that cannot
     * learn the answer therefore cannot capture in an authorized project at all.
     *
     * Top level, nullish, and sent only to a client that asks (`supports.captureRegime`), which is
     * the rule `catalogues`, `surveyWorks`, `looseWork` and `dataGeneration` already follow: every
     * object here is `.strict()`, so a key an installed build does not know would stop it
     * downloading work altogether. **No protocol version was spent on this**, deliberately — a
     * bump answers 426 to the installed 22 and 23, and a phone with a day of pending work would
     * be unable to deliver it.
     *
     * `validUntil` is what the authorization in force says, so a device four hours from a signal
     * can warn before it declares something the server will refuse. It is **not** a licence to
     * keep capturing past it: the server re-reads the authorization inside the transaction, and a
     * capture that arrives after it lapsed is refused and kept on the phone.
     */
    captureRegime: packCaptureRegimeSchema.nullish(),
    validity: packValiditySchema,
    cursor: z.string().min(1).max(200),
  })
  .strict();
export type WorkPack = z.infer<typeof workPackSchema>;

export const workPackResponseSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pack"), pack: workPackSchema }).strict(),
  z
    .object({
      kind: z.literal("no_work"),
      /**
       * `no_work` now means *neither kind*. `no_active_campaign` is no longer a reason on its
       * own, because a project can have no campaign and plenty to do.
       */
      reason: z.enum(["no_work_assigned", "no_project_membership"]),
      message: z.string().min(1).max(400),
    })
    .strict(),
]);
export type WorkPackResponse = z.infer<typeof workPackResponseSchema>;

/* ---------------------------------------------------------------------------------------------
 * Pull
 * ------------------------------------------------------------------------------------------ */

/**
 * What a device sends to reconcile: **what it currently holds**, by id.
 *
 * There is no cursor, and its absence is the design rather than an omission. v3's pull carries
 * one because its response is shaped like a change feed; v4's is a *current-set reconciliation* —
 * the server answers with the whole of this technician's work in this project, which is a few
 * dozen rows, and the device replaces its view with it. A cursor would be a value the server
 * accepted and never read, which is worse than no cursor: a later reader would believe it meant
 * something.
 *
 * This schema is the one the route parses and the one the client sends. It briefly was not —
 * the contract declared `cursor` while both ends used the two id arrays — and a wire format that
 * only one side believes in is the drift this package exists to prevent.
 */
export const workPullRequestSchema = z
  .object({
    tenantSlug: z.string().min(1).max(80),
    projectSlug: z.string().min(1).max(80),
    /** Assignment ids this device holds. The server names the ones that are no longer its own. */
    knownAssignmentIds: z.array(uuid).max(2000).default([]),
    knownInvitationIds: z.array(uuid).max(2000).default([]),
    /**
     * What this application understands — the same declaration the pack request carries.
     *
     * It was missing here, and the omission was not cosmetic: the pack honoured
     * `multiInstrument` and sent three instruments, and the **pull** had no way to ask for them,
     * so every ordinary update after the first download answered about one campaign only. A
     * device that downloaded three sheets and then synchronised normally stopped hearing about
     * two of them — new assignments never arrived, withdrawn ones never disappeared, and nothing
     * on screen said so.
     *
     * Optional, because an installed build sends nothing and must keep receiving exactly the
     * response it parses today.
     */
    supports: z
      .object({
        controls: z.boolean().optional(),
        /** Exclusive choices and locked inactive questions (ADR-042, December 14 amendment). */
        questionRules: z.boolean().optional(),
        /**
         * Whether this build knows that two questions can be answered together or not at all.
         *
         * Asked for rather than assumed, like every other flag here: the pack's objects are
         * `.strict()`, so `pairedWithQuestionCode` on a build that has never seen it would stop it
         * downloading work at all. A build that does not ask is sent no pair — and if the sheet
         * actually declares one, it is told to update instead, because a device that rendered X and
         * Y without the rule would send back one coordinate without the other.
         */
        pairRules: z.boolean().optional(),
        multiInstrument: z.boolean().optional(),
        /** Whether this build understands a questionnaire with no assignment behind it (0066). */
        looseCapture: z.boolean().optional(),
        /**
         * Whether this build can read the base's generation token and act on it (TD-166).
         *
         * Asked for rather than assumed, for the reason every other flag here is: the pack's
         * objects are `.strict()`, so a key an installed build does not know would stop it
         * downloading work altogether.
         */
        dataGeneration: z.boolean().optional(),
        /**
         * Whether this build can read what regime this project's captures are (TD-189).
         *
         * Asked for rather than assumed, for the reason every other flag here exists. A build that
         * does not ask keeps declaring `DEMO_SIMULATION`, which is what it has always done and
         * what an unauthorized project still requires.
         */
        captureRegime: z.boolean().optional(),
        /**
         * Whether this build can read the owner the cartography names for a parcel (ADR-064).
         *
         * Asked for rather than assumed, for the reason every other flag here is: the pack's
         * objects are `.strict()`, so `ownerReference` on a build that has never seen it would
         * stop it downloading work at all. A build that does not ask is sent no reference, and
         * nothing about its pack changes.
         */
        ownerReference: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type WorkPullRequest = z.infer<typeof workPullRequestSchema>;

/**
 * What changed that this technician's device needs to know.
 *
 * A bounded **current set** of each kind, plus the ids that are no longer theirs. Not a change
 * feed: this is one person's work in one project, it is small, and a device that reconciles
 * against the current truth cannot drift the way one replaying a log can. Building CDC for a few
 * dozen rows would be a system to operate.
 *
 * `revokedInvitationIds` is what makes a reassignment visible to the device that lost it. The
 * application removes the row from its list and **keeps any local work against it**, marking it
 * for review — nothing here authorises deleting a technician's capture.
 */
/**
 * The survey half of a pull: what changed, not the questionnaire again.
 *
 * v3's pull deliberately carries `campaignStatus` and `surveyVersionId` rather than the campaign
 * object, because a questionnaire is large and unchanged between pulls — a device that already
 * downloaded it needs to know whether the version it holds is still the one being asked, which
 * is an id comparison. v4 keeps that and makes the whole thing nullable.
 */
export const pullSurveyChangesSchema = z
  .object({
    campaignStatus: z.enum(["DRAFT", "ACTIVE", "CLOSED"]),
    surveyVersionId: uuid,
    assignments: z.array(packAssignmentSchema),
  })
  .strict();
export type PullSurveyChanges = z.infer<typeof pullSurveyChangesSchema>;

export const workPullResponseSchema = z
  .object({
    protocolVersion: z.literal(FIELD_SYNC_PROTOCOL_VERSION_V4),
    surveyChanges: pullSurveyChangesSchema.nullable(),
    /**
     * Every current instrument, for a client that said it can read more than one.
     *
     * `surveyChanges` above stays and carries the first, for the compatibility reason
     * `surveyWorks` gives. Nullish, so a server that does not send it and a client that cannot
     * read it both behave exactly as they did yesterday.
     */
    surveyChangesList: z.array(pullSurveyChangesSchema).nullish(),
    revokedAssignmentIds: z.array(uuid),
    socializationWork: packSocializationWorkSchema,
    revokedInvitationIds: z.array(uuid),
    /**
     * The same answer the pack carries, refreshed (TD-189).
     *
     * It is here as well as in the pack because *Sincronizar ahora* is what a technician presses
     * during a day, and an authorization recorded after the morning's download would otherwise
     * not reach the phone until it downloaded work again. Nullish and sent only to a client that
     * asks, for the reason `surveyChangesList` above gives.
     */
    captureRegime: packCaptureRegimeSchema.nullish(),
    validity: packValiditySchema,
    cursor: z.string().min(1).max(200),
  })
  .strict();
export type WorkPullResponse = z.infer<typeof workPullResponseSchema>;

/* ---------------------------------------------------------------------------------------------
 * The delivery command
 * ------------------------------------------------------------------------------------------ */

export const DELIVERY_OUTCOMES_WIRE = ["DELIVERED", "ABSENT", "REFUSED", "OTHER"] as const;
export const deliveryOutcomeWireSchema = z.enum(DELIVERY_OUTCOMES_WIRE);

/**
 * What happened at a gate.
 *
 * `invitationRevision` is read from the pack and sent back unchanged: the server compares it and
 * refuses rather than overwriting, which is how a delivery captured before a reassignment stops
 * being attributed to the wrong person.
 *
 * `localAttemptId` is minted when the technician saves and never regenerated. It is what makes a
 * retry one attempt rather than two, independently of `commandId` — a device that lost its
 * outbox but kept its records still cannot produce a second row.
 *
 * `storedObjectId` is required for `DELIVERED` by the domain, not by this schema: the refusal
 * belongs where it can say *why*, and a phone that posted without it should read a sentence
 * rather than a validation error.
 */
export const socializationDeliveryPayloadSchema = z
  .object({
    invitationId: uuid,
    invitationRevision: z.number().int().positive(),
    localAttemptId: uuid,
    outcome: deliveryOutcomeWireSchema,
    note: z.string().max(300).nullable(),
    location: wireLocationSchema.nullable(),
    storedObjectId: uuid.nullable(),
  })
  .strict();
export type SocializationDeliveryPayload = z.infer<typeof socializationDeliveryPayloadSchema>;

export const V4_COMMAND_TYPES = [
  "visit.start",
  "survey.upsert_draft",
  "survey.submit",
  "visit.finish",
  "media.declare",
  "socialization.delivery.record",
] as const;

const v4Envelope = {
  commandId: uuid,
  protocolVersion: z.literal(FIELD_SYNC_PROTOCOL_VERSION_V4),
  deviceRevision: z.number().int().nonnegative(),
  occurredAt: deviceInstant,
  appVersion: z.string().min(1).max(40),
  packSchemaVersion: z.number().int().positive(),
} as const;

/**
 * The one command v4 adds.
 *
 * The other five are unchanged in meaning, and the v4 sync route accepts them by rewriting the
 * envelope's version — see `apps/web/app/api/field/v4/sync/route.ts`. Restating their payloads
 * here would be five more definitions to keep in step with v3's for no benefit.
 */
export const socializationDeliveryCommandSchema = z
  .object({
    ...v4Envelope,
    type: z.literal("socialization.delivery.record"),
    payload: socializationDeliveryPayloadSchema,
  })
  .strict();
export type SocializationDeliveryCommand = z.infer<typeof socializationDeliveryCommandSchema>;

/** Why the server would not record a delivery. Mirrors the application's own vocabulary. */
export const DELIVERY_CONFLICT_REASONS_WIRE = [
  "invitation_reassigned",
  "invitation_revision_changed",
  "invitation_cancelled",
  "event_cancelled",
  "already_settled",
] as const;
export const deliveryConflictReasonSchema = z.enum(DELIVERY_CONFLICT_REASONS_WIRE);
export type DeliveryConflictReasonWire = z.infer<typeof deliveryConflictReasonSchema>;

/**
 * The result of one v4 command.
 *
 * A superset of v3's by two nullable fields, in a schema of its own, because adding them to v3's
 * `.strict()` object is exactly the change that breaks an older device's parse.
 */
export const v4CommandResultSchema = z
  .object({
    commandId: uuid,
    outcome: commandOutcomeSchema,
    visitId: uuid.nullable(),
    instanceId: uuid.nullable(),
    instanceStatus: z.enum(["IN_PROGRESS", "SUBMITTED"]).nullable(),
    assignmentStatus: z.enum(["PENDING", "IN_PROGRESS", "COMPLETED", "CANCELLED"]).nullable(),
    /** Set only by `socialization.delivery.record`. */
    attemptId: uuid.nullable(),
    invitationStatus: z.enum(["PENDING", "DELIVERED", "REFUSED", "CANCELLED"]).nullable(),
    conflictReason: z.string().max(60).nullable(),
    message: z.string().max(400).nullable(),
  })
  .strict();
export type V4CommandResult = z.infer<typeof v4CommandResultSchema>;

export const V4_SYNC_PUSH_LIMIT = 50;

export const v4SyncPushRequestSchema = z
  .object({
    tenantSlug: z.string().min(1).max(80),
    projectSlug: z.string().min(1).max(80),
    /**
     * Loosely typed on purpose at the envelope level: the five inherited commands are validated
     * by v3's own discriminated union after the version is rewritten, and the new one by its own
     * schema. One `z.unknown()` here beats a second copy of five payload definitions.
     */
    commands: z.array(z.unknown()).min(1).max(V4_SYNC_PUSH_LIMIT),
    /**
     * The base this batch was minted against (TD-166).
     *
     * **Optional, and this is the one direction where that is safe**: this schema is parsed by the
     * server, so a build already in somebody's pocket that sends nothing keeps being understood.
     * Absent therefore means *this device cannot tell*, never *the base matches* — a server that
     * read silence as agreement would be answering the question with an assumption.
     *
     * It travels on the **push** rather than only on the pull because of the order a device
     * synchronises in: it sends before it fetches, so a phone that does not yet know the base was
     * re-created would otherwise deliver a day's work into it and only then be told. With the
     * token here the refusal happens at the end that knows, before anything is written.
     */
    dataGeneration: uuid.optional(),
  })
  .strict();
export type V4SyncPushRequest = z.infer<typeof v4SyncPushRequestSchema>;

export const v4SyncPushResponseSchema = z
  .object({
    protocolVersion: z.literal(FIELD_SYNC_PROTOCOL_VERSION_V4),
    results: z.array(v4CommandResultSchema),
    cursor: z.string().min(1).max(200),
  })
  .strict();
export type V4SyncPushResponse = z.infer<typeof v4SyncPushResponseSchema>;

/* ---------------------------------------------------------------------------------------------
 * Evidence upload — the same three steps as field media, in its own namespace
 * ------------------------------------------------------------------------------------------ */

/**
 * The bytes do not travel on the command channel, for the reason ADR-032 gives about
 * photographs: intent, PUT straight to the provider, finalize, and only then the command.
 *
 * The namespace is `socialization-evidence` and the server chooses it; the device cannot name
 * one. A delivery photograph is private evidence — nothing re-encodes it, nothing strips its
 * EXIF, and no public route resolves its prefix.
 */
export const evidenceIntentRequestSchema = z
  .object({
    tenantSlug: z.string().min(1).max(80),
    projectSlug: z.string().min(1).max(80),
    filename: z.string().min(1).max(255),
    mimeType: z.string().min(3).max(200),
    sizeBytes: z.number().int().positive(),
    /*
     * Which base this device was minted against (TD-166). **Optional on the wire**, because a build
     * from before the token existed must still receive a reason it can show rather than a
     * validation error it cannot — and the server refuses silence by name, one step before it signs
     * a URL, so an out-of-date application leaves no orphan object in the bucket.
     */
    dataGeneration: uuid.optional(),
  })
  .strict();
export type EvidenceIntentRequest = z.infer<typeof evidenceIntentRequestSchema>;

export const evidenceIntentResponseSchema = z
  .object({
    intentId: uuid,
    url: z.string().min(1).max(4000),
    method: z.literal("PUT"),
    headers: z.record(z.string(), z.string()),
    objectKey: z.string().min(1).max(400),
    expiresAt: deviceInstant,
    maxBytes: z.number().int().positive(),
  })
  .strict();
export type EvidenceIntentResponse = z.infer<typeof evidenceIntentResponseSchema>;

export const evidenceFinalizeRequestSchema = z
  .object({
    tenantSlug: z.string().min(1).max(80),
    projectSlug: z.string().min(1).max(80),
    intentId: uuid,
    objectKey: z.string().min(1).max(400),
  })
  .strict();
export type EvidenceFinalizeRequest = z.infer<typeof evidenceFinalizeRequestSchema>;

export const evidenceFinalizeResponseSchema = z
  .object({ storedObjectId: uuid, sizeBytes: z.number().int().nonnegative() })
  .strict();
export type EvidenceFinalizeResponse = z.infer<typeof evidenceFinalizeResponseSchema>;

/* ---------------------------------------------------------------------------------------------
 * Local vocabulary — the device's own states for a delivery
 * ------------------------------------------------------------------------------------------ */

/**
 * What the phone believes about one delivery attempt.
 *
 * `REQUIRES_REVIEW` is the state the conflict path produces, and it is the reason the list is
 * not three items long: an attempt the server refused is **kept**, with its photograph, and a
 * person decides. Nothing in this application deletes a technician's capture.
 */
export const LOCAL_DELIVERY_STATES = [
  "SAVED",
  "EVIDENCE_PENDING",
  "READY_TO_SYNC",
  "SYNCING",
  "SYNCED",
  "SYNC_ERROR",
  "REQUIRES_REVIEW",
] as const;
export const localDeliveryStateSchema = z.enum(LOCAL_DELIVERY_STATES);
export type LocalDeliveryState = z.infer<typeof localDeliveryStateSchema>;

/* ---------------------------------------------------------------------------------------------
 * Commands for an interview that has no destination yet (migration 0066)
 * ------------------------------------------------------------------------------------------ */

/**
 * The context of a loose capture, on the wire: a **closed** object.
 *
 * Closed rather than open, and that is the control. A loose capture must not become a parallel
 * route for writing identifiable data outside the protections of SECURITY.md §10, and an unknown
 * key is how a respondent's name, identity number or home coordinate would arrive. The server
 * parses this strictly and refuses the whole command rather than dropping the key, because a
 * command that silently lost part of its payload would report success for work that did not happen.
 */
export const looseCaptureContextWireSchema = z
  .object({
    placeReference: z.string().trim().min(1).max(200).optional(),
    communityLabel: z.string().trim().min(1).max(200).optional(),
    suggestedRoadLabel: z.string().trim().min(1).max(200).optional(),
    occurredOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    notes: z.string().trim().min(1).max(2000).optional(),
  })
  .strict();
export type LooseCaptureContextWire = z.infer<typeof looseCaptureContextWireSchema>;

const looseOpenPayload = z
  .object({
    /** Minted once on the device at the moment of intent. The folio derives from it. */
    captureId: uuid,
    surveyVersionId: uuid,
    declaredRegime: looseDeclaredRegimeSchema,
    context: looseCaptureContextWireSchema.default({}),
  })
  .strict();

/**
 * The answers of a loose capture, plus what the technician literally typed.
 *
 * `editTexts` is the audited defect, fixed on the wire as well as locally: the device kept the raw
 * numeric text only in screen state and persisted the *interpreted* answer, so `"1,23.5"` and `"-"`
 * came back blank on reopen and `"15,"` became `"15"`. The exact characters travel beside the
 * typed answer so a reviewer can see what was written, and **an invalid one is never promoted to a
 * final answer** — it is kept, shown, and flagged.
 */
const looseAnswersPayload = z
  .object({
    captureId: uuid,
    context: looseCaptureContextWireSchema.optional(),
    answers: z.record(z.string().min(1).max(60), z.unknown()),
    editTexts: z.record(z.string().min(1).max(60), z.string().max(200)).optional(),
  })
  .strict();

/**
 * A photograph of a loose capture, declared after its bytes are already stored.
 *
 * The same split as `media.declare`: the expensive, failure-prone half — intent, PUT, verify, hash
 * — has already happened and produced a `stored_object`, so this command is cheap and a retry is
 * safe. It names the **folio** rather than a visit, because a photograph taken at an assembly is
 * not evidence of having been at a parcel and must never be presented as one.
 *
 * The location fields are v3's, imported rather than restated, including the platform's own
 * `locationMocked` — an emulator's every position is mocked, and that is a fact to record, not a
 * conclusion of ours.
 */
const looseMediaDeclarePayload = z
  .object({
    captureId: uuid,
    localId: uuid,
    storedObjectId: uuid,
    kind: z.enum(["parcel", "affectation", "access", "other", "sketch"]),
    capturedAt: deviceInstant,
    note: z.string().max(300).nullable(),
    location: wireLocationSchema.nullable(),
    /**
     * El croquis del predio, que es un adjunto de la ficha y no una fotografía de la visita
     * (migración 0086). Los tres campos van juntos o no va ninguno, y el servidor lo comprueba:
     * un croquis sin ficha ni apartado es un archivo colgado de una visita.
     *
     * **No hay subida de versión de protocolo.** `.strict()` rechaza campos *desconocidos*; añadir
     * uno opcional ensancha lo que el servidor acepta sin romper a un teléfono ya instalado, que
     * sencillamente no lo manda. Lo que sí obligó a subirla, en su momento, fue el Field Pack: eso
     * viaja del servidor al dispositivo, y ahí un campo nuevo es un error de análisis en el móvil.
     */
    surveyInstanceId: uuid.nullable().optional(),
    section: z.string().min(1).max(200).nullable().optional(),
    /** De dónde salió el archivo. Sólo `camera` puede llevar posición, y lo impone la base. */
    source: z.enum(["camera", "gallery", "file"]).nullable().optional(),
    ...mediaLocationProvenanceV4,
  })
  .strict();

/**
 * Where a loose capture belongs, placed by the technician who held it.
 *
 * This is the command that closes the circle: an interview whose parcel is not in the cartography
 * cannot be submitted, so if only coordination could place it, cartography would never learn the
 * parcel existed and somebody would have to go back and ask the household again. Placing is not
 * delivering — no visit, no answer sent, no assignment consumed, no coverage — so it is safe to do
 * from a draft, and the server says so rather than this schema.
 *
 * **No coordinate.** There is nowhere here for a position, which is how *GPS may suggest, never
 * decide* is enforced on the wire as well as in the use-case. The road is a label and the parcel is
 * an identifier the technician chose from their own Field Pack.
 *
 * `isPrimary` is **not** on the wire: a technician placing their own interview is stating where it
 * belongs, not adding a secondary reference, and the server records it as the destination. The link
 * identifier comes back in the result's `message`, so a device can later withdraw the placement it
 * made without having to guess an identifier the server minted.
 */
const looseLinkPayload = z
  .object({
    captureId: uuid,
    linkKind: z.enum(["ROAD", "PARCEL"]),
    parcelId: uuid.nullable(),
    roadLabel: z.string().min(1).max(160).nullable(),
    reason: z.string().min(4).max(500),
  })
  .strict();

/** Undoing a placement the device made. Names the link, so an obsolete screen cannot undo a newer decision. */
const looseLinkWithdrawPayload = z
  .object({
    captureId: uuid,
    linkId: uuid,
    reason: z.string().min(4).max(500),
  })
  .strict();

/* ------------------------------------------------------------------------------------------------
 * A parcel the cartography does not have
 * --------------------------------------------------------------------------------------------- */

/**
 * What a technician can say about a place the delivered cartography does not contain: a **closed**
 * object, for the reason the loose-capture context above is closed.
 *
 * `neighbourReference` is what somebody says out loud — *entre el 118 y el 119* — and deliberately
 * not a parcel identifier: it is a hint for whoever later places this on a map, and nothing in the
 * product resolves it.
 */
export const temporaryParcelContextWireSchema = z
  .object({
    placeReference: z.string().trim().min(1).max(200).optional(),
    communityLabel: z.string().trim().min(1).max(200).optional(),
    suggestedRoadLabel: z.string().trim().min(1).max(200).optional(),
    neighbourReference: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type TemporaryParcelContextWire = z.infer<typeof temporaryParcelContextWireSchema>;

/**
 * Declaring a parcel the cartography does not have, from the roadside and with no connectivity.
 *
 * The identifier is minted once on the device at the moment of intent and the folio is **derived**
 * from it, so the folio a technician reads aloud in the field is the folio the server writes — no
 * round trip, no renumbering, and the same folio on a retry.
 *
 * The position is the technician's own, optional, and a *suggestion*: it never decides where the
 * parcel is. `locationOutcome` carries why there is none when there is none, because "the platform
 * refused" and "there was no fix" are different facts and neither is a coordinate.
 */
const temporaryDeclarePayload = z
  .object({
    temporaryParcelId: uuid,
    declaredRegime: looseDeclaredRegimeSchema,
    context: temporaryParcelContextWireSchema.default({}),
    declaredOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    notes: z.string().trim().min(1).max(500).optional(),
    location: wireLocationSchema.nullable().default(null),
    locationOutcome: z
      .enum(["not_attempted", "captured", "denied", "unavailable"])
      .default("not_attempted"),
  })
  .strict();

/**
 * Attaching a loose interview to a placeholder the technician declared (ADR-051).
 *
 * Its **own command** rather than a third `linkKind` inside `loose.link`: widening that payload
 * would add a value to a `.strict()` schema the installed builds already parse, and the rule at
 * `COMMAND_TYPES` says that is what forces a protocol bump. A new discriminant does not — an older
 * device never sends it and an older server answers `rejected` for a type it does not know, which
 * is a sentence a technician can read rather than a parse failure.
 *
 * `isPrimary` is not on the wire, for the same reason `loose.link` leaves it out: a technician
 * saying where their own interview belongs is stating the destination. The link identifier comes
 * back in the result's `message`, so the placement can be withdrawn with `loose.link.withdraw`,
 * which needs no change at all — a withdrawal names a link, not a kind of destination.
 */
const temporaryLinkPayload = z
  .object({
    captureId: uuid,
    temporaryParcelId: uuid,
    reason: z.string().min(4).max(500),
  })
  .strict();

export const temporaryLinkCommandSchema = z
  .object({
    ...v4Envelope,
    type: z.literal("temporary.link"),
    payload: temporaryLinkPayload,
  })
  .strict();

export const temporaryDeclareCommandSchema = z
  .object({
    ...v4Envelope,
    type: z.literal("temporary.declare"),
    payload: temporaryDeclarePayload,
  })
  .strict();

export const looseOpenCommandSchema = z
  .object({ ...v4Envelope, type: z.literal("loose.open"), payload: looseOpenPayload })
  .strict();
export const looseDraftCommandSchema = z
  .object({ ...v4Envelope, type: z.literal("loose.upsert_draft"), payload: looseAnswersPayload })
  .strict();
export const looseSubmitCommandSchema = z
  .object({ ...v4Envelope, type: z.literal("loose.submit"), payload: looseAnswersPayload })
  .strict();
export const looseMediaCommandSchema = z
  .object({
    ...v4Envelope,
    type: z.literal("loose.media.declare"),
    payload: looseMediaDeclarePayload,
  })
  .strict();
export const looseLinkCommandSchema = z
  .object({ ...v4Envelope, type: z.literal("loose.link"), payload: looseLinkPayload })
  .strict();
export const looseLinkWithdrawCommandSchema = z
  .object({
    ...v4Envelope,
    type: z.literal("loose.link.withdraw"),
    payload: looseLinkWithdrawPayload,
  })
  .strict();

/**
 * The seven together, for a route that accepts any of them.
 *
 * The last four were added **without** bumping `FIELD_SYNC_PROTOCOL_VERSION`, for the reason
 * stated at `COMMAND_TYPES` in `protocol.ts`: a new discriminant changes no existing command's
 * meaning, an older device never sends it, and `commandResultSchema` gained no field — which is the
 * thing that would actually break an older device's `.strict()` parse.
 */
export const looseCaptureCommandSchema = z.discriminatedUnion("type", [
  looseOpenCommandSchema,
  looseDraftCommandSchema,
  looseSubmitCommandSchema,
  looseMediaCommandSchema,
  looseLinkCommandSchema,
  looseLinkWithdrawCommandSchema,
  temporaryDeclareCommandSchema,
  temporaryLinkCommandSchema,
]);
export type LooseCaptureCommand = z.infer<typeof looseCaptureCommandSchema>;
