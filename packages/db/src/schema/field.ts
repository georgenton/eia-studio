import {
  boolean,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { app, project, projectMembership, provenanceRecord, user } from "./app";
import { parcel } from "./gis";
import { storedObject } from "./storage";

/**
 * FieldFlow tables (DATA_MODEL.md §3.4, design v0.2 §04–05).
 *
 * The shape of this module is decided by two things it must survive.
 *
 * **A questionnaire changes while fieldwork is running.** So a response points at a
 * `survey_version`, never at a template, and a published version is immutable — enforced by
 * triggers in migration 0014, not only by a use-case. Answers therefore keep the exact questions
 * they were given, for ever, including after the version is retired.
 *
 * **A technician must not be able to read the project's other responses.** So `survey_instance`
 * and its answers are reachable at the row level only by their own technician, or by a role
 * holding `field.responses.read` — a separate permission from "can open the project". The policies
 * in 0014 say this again in SQL, because a permission check that lives only in a use-case is one
 * repository call away from being bypassed.
 *
 * Answers are typed columns, not a JSONB blob: a blob cannot be constrained, cannot be indexed
 * usefully, and cannot guarantee a choice still exists as an option of that version — three costs
 * paid entirely by the Social slice that reads them next.
 *
 * Vocabularies are duplicated from @eia/domain on purpose (db must not depend on domain); a test
 * asserts both lists stay identical.
 */

const createdAt = () =>
  timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();

/**
 * A visit's captured point. Canonical `EPSG:4326`, like every other geometry (ADR-017); a visit
 * point needs no analysis CRS, because nothing measures a distance from it.
 */
/** Exported so socializations uses the same column type rather than declaring a second one. */
export const pointColumn = customType<{ data: string; driverData: string }>({
  dataType: () => "geometry(Point,4326)",
});

export const surveyVersionStatus = app.enum("survey_version_status", [
  "DRAFT",
  "PUBLISHED",
  "RETIRED",
]);

export const questionType = app.enum("survey_question_type", [
  "SHORT_TEXT",
  "LONG_TEXT",
  "INTEGER",
  "DECIMAL",
  "BOOLEAN",
  "SINGLE_CHOICE",
  "MULTI_CHOICE",
  "DATE",
]);

export const questionSensitivity = app.enum("survey_question_sensitivity", [
  "NON_PERSONAL",
  "PERSONAL",
  "SENSITIVE",
]);

export const campaignStatus = app.enum("survey_campaign_status", ["DRAFT", "ACTIVE", "CLOSED"]);

/**
 * Vocabularies are duplicated from @eia/domain on purpose (db must not depend on domain); a test
 * asserts the lists stay identical. `EIA_FIELD_MOBILE` arrives with the first-party application
 * in Production V1 Wave 1 and is the first channel that declares offline support.
 */
export const captureChannel = app.enum("field_capture_channel", ["NATIVE_WEB", "EIA_FIELD_MOBILE"]);

export const assignmentStatus = app.enum("field_assignment_status", [
  "PENDING",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
]);

export const visitStatus = app.enum("field_visit_status", ["IN_PROGRESS", "COMPLETED"]);

export const locationOutcome = app.enum("field_location_outcome", [
  "captured",
  "denied",
  "unavailable",
  "not_attempted",
]);

export const instanceStatus = app.enum("survey_instance_status", ["IN_PROGRESS", "SUBMITTED"]);

/** A correction settles once: requested, then applied or cancelled (ADR-038). */
export const correctionState = app.enum("survey_correction_state", [
  "REQUESTED",
  "APPLIED",
  "CANCELLED",
]);

/* ---------------------------------------------------------------------------------------------
 * Project configuration (FEATURES.md §4)
 * ------------------------------------------------------------------------------------------ */

/**
 * Typed project settings, validated against `CONFIGURATION_REGISTRY` before they are written.
 *
 * Only the project layer exists. FEATURES.md also describes tenant defaults; that layer arrives
 * with a setting that needs one, because an unread table is a switch that appears to do something
 * and does not.
 */
export const projectConfiguration = app.table(
  "project_configuration",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    key: text("key").notNull(),
    /** Stored as text and parsed by the registry's zod schema; the registry owns the type. */
    value: text("value").notNull(),
    changedBy: uuid("changed_by"),
    changedAt: timestamp("changed_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("project_configuration_project_key_key").on(t.tenantId, t.projectId, t.key),
    foreignKey({
      name: "project_configuration_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
  ],
);

/* ---------------------------------------------------------------------------------------------
 * Questionnaire definition
 * ------------------------------------------------------------------------------------------ */

/** The questionnaire as a concept. Holds a name and an owner; never a question. */
export const surveyTemplate = app.table(
  "survey_template",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    /*
     * Where this instrument comes in the delivery that declared it, 1-based.
     *
     * NULL means nobody has declared one, and NULL sorts **last**, behind the instruments that
     * have — so a project that predates migration 0071 keeps the alphabetical order it had.
     * Never derived from the name, the key or the id: the order three delivered sheets are filled
     * in is a fact about the delivery, and a product that inferred it from a title would be
     * guessing on behalf of whoever printed them.
     */
    deliveryOrdinal: smallint("delivery_ordinal"),
    /*
     * Taken out of the operation, without being taken out of the record (migration 0085).
     *
     * An instrument a consultancy delivered and then stopped using keeps everything it already
     * has — versions, questions, answers, assignments, findings, report citations — and gains one
     * restriction: **no new work may be created against it**. Which is why this is a column and
     * not a delete, and why it is on the template rather than on a version: a questionnaire is
     * retired as a questionnaire, and retiring v2 while v1 stayed on offer would be the same
     * defect one version lower.
     *
     * The three columns are written together or not at all, and the reason is somebody's own
     * words with a minimum length, both by CHECK.
     */
    retiredAt: timestamp("retired_at", { withTimezone: true, mode: "date" }),
    retiredByUserId: uuid("retired_by_user_id"),
    retiredReason: text("retired_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("survey_template_project_key_key").on(t.tenantId, t.projectId, t.key),
    unique("survey_template_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "survey_template_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
  ],
);

/**
 * One immutable questionnaire definition. Answers reference this, so once it is `PUBLISHED`
 * nothing about it or its questions may change: migration 0014 refuses the UPDATE and the DELETE.
 */
export const surveyVersion = app.table(
  "survey_version",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    templateId: uuid("template_id").notNull(),
    versionLabel: text("version_label").notNull(),
    status: surveyVersionStatus("status").notNull().default("DRAFT"),
    /** Deterministic fingerprint of the definition; lets a mismatch be detected, not identity. */
    definitionHash: text("definition_hash"),
    publishedAt: timestamp("published_at", { withTimezone: true, mode: "date" }),
    /** Who decided people may be asked this. Null while it is a draft (ADR-037). */
    publishedByUserId: uuid("published_by_user_id"),
    retiredAt: timestamp("retired_at", { withTimezone: true, mode: "date" }),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("survey_version_template_label_key").on(t.tenantId, t.templateId, t.versionLabel),
    unique("survey_version_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "survey_version_template_fk",
      columns: [t.tenantId, t.templateId],
      foreignColumns: [surveyTemplate.tenantId, surveyTemplate.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_version_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_version_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    foreignKey({
      name: "survey_version_published_by_fk",
      columns: [t.publishedByUserId],
      foreignColumns: [user.id],
    }),
    index("survey_version_template_status_idx").on(t.tenantId, t.templateId, t.status),
  ],
);

/**
 * The three control shapes a question may carry, mirrored from `@eia/domain`.
 *
 * Duplicated on purpose, for the reason `quality.ts` gives at length: `@eia/db` must not depend on
 * `@eia/domain`. `packages/application/test/schema-alignment.integration-free.test.ts` assigns the
 * domain's own types to these, so a divergence fails the suite rather than a technician's phone.
 */
export interface QuestionConstraintsJson {
  readonly minNumber: number | null;
  readonly maxNumber: number | null;
  readonly maxLength: number | null;
  readonly minDate: string | null;
  readonly maxDate: string | null;
  readonly maxDateIsToday: boolean;
  readonly format: "plain" | "identifier" | "phone" | "chainage";
  readonly unit: string | null;
  readonly exclusiveOptionCodes?: ReadonlyArray<string> | undefined;
}

export interface QuestionApplicabilityJson {
  readonly whenQuestionCode: string;
  readonly anyOfOptionCodes: ReadonlyArray<string>;
  readonly disableWhenNotApplicable?: boolean | undefined;
}

export interface QuestionCatalogJson {
  readonly kind: "country" | "ec_province" | "ec_canton" | "ec_parish";
  readonly parentQuestionCode: string | null;
}

export const surveyQuestion = app.table(
  "survey_question",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    versionId: uuid("version_id").notNull(),
    code: text("code").notNull(),
    ordinal: integer("ordinal").notNull(),
    type: questionType("type").notNull(),
    prompt: text("prompt").notNull(),
    helpText: text("help_text"),
    /**
     * A heading this question is read under, and nothing else (ADR-037).
     *
     * Not an entity: no id, no order of its own, no rule. Nothing about an answer depends on it,
     * which is why it is a label on the question rather than a table beside it — a section table
     * would be a second thing a tabulation could be grouped by, and there is only one.
     */
    section: text("section"),
    required: boolean("required").notNull().default(false),
    /**
     * This question is one of the sheet's own findings, not its header (migración 0064).
     *
     * A submission must carry at least one answer among the questions of a version that declare
     * it, which is the one rule that cannot be written per field: every required field of these
     * sheets can be satisfied from what the assignment already said.
     */
    countsAsEvaluation: boolean("counts_as_evaluation").notNull().default(false),
    /** Classification for a future retention/export policy; it authorizes nothing today. */
    sensitivity: questionSensitivity("sensitivity").notNull().default("NON_PERSONAL"),
    /**
     * What the delivered sheet asks for beyond the type (migración 0063, ADR-042).
     *
     * `constraints` carries bounds, a length, a printed unit and the format a string holds — a
     * cédula is digits with its leading zeros, not a number. `appliesWhen` carries the one
     * condition the sheets print. `catalog` binds the answer to an official list and names the
     * question above it in the cascade. All three are null on every version published before
     * them, which is exactly what keeps those versions reading as they did.
     */
    constraints: jsonb("constraints").$type<QuestionConstraintsJson>(),
    appliesWhen: jsonb("applies_when").$type<QuestionApplicabilityJson>(),
    catalog: jsonb("catalog").$type<QuestionCatalogJson>(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("survey_question_version_code_key").on(t.tenantId, t.versionId, t.code),
    unique("survey_question_version_ordinal_key").on(t.tenantId, t.versionId, t.ordinal),
    unique("survey_question_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "survey_question_version_fk",
      columns: [t.tenantId, t.versionId],
      foreignColumns: [surveyVersion.tenantId, surveyVersion.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_question_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
  ],
);

/** Choices belong to a question of a specific version, which is what scopes an answer's meaning. */
export const surveyOption = app.table(
  "survey_option",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    questionId: uuid("question_id").notNull(),
    code: text("code").notNull(),
    label: text("label").notNull(),
    ordinal: integer("ordinal").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("survey_option_question_code_key").on(t.tenantId, t.questionId, t.code),
    unique("survey_option_question_ordinal_key").on(t.tenantId, t.questionId, t.ordinal),
    unique("survey_option_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "survey_option_question_fk",
      columns: [t.tenantId, t.questionId],
      foreignColumns: [surveyQuestion.tenantId, surveyQuestion.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_option_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
  ],
);

/* ---------------------------------------------------------------------------------------------
 * Operational field work
 * ------------------------------------------------------------------------------------------ */

/** The operational container: project → published survey version → assignments → progress. */
export const surveyCampaign = app.table(
  "survey_campaign",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    name: text("name").notNull(),
    surveyVersionId: uuid("survey_version_id").notNull(),
    status: campaignStatus("status").notNull().default("DRAFT"),
    captureChannel: captureChannel("capture_channel").notNull().default("NATIVE_WEB"),
    /**
     * The project's `field.surveys.offline_mode` as it stood when the campaign was activated.
     * Snapshotted so a later settings change cannot retroactively invalidate work already done,
     * and so the record says what rule the activation was judged against.
     */
    offlineModeAtActivation: text("offline_mode_at_activation"),
    startsOn: date("starts_on"),
    targetOn: date("target_on"),
    activatedAt: timestamp("activated_at", { withTimezone: true, mode: "date" }),
    closedAt: timestamp("closed_at", { withTimezone: true, mode: "date" }),
    createdBy: uuid("created_by"),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("survey_campaign_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "survey_campaign_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_campaign_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    foreignKey({
      name: "survey_campaign_version_fk",
      columns: [t.tenantId, t.surveyVersionId],
      foreignColumns: [surveyVersion.tenantId, surveyVersion.id],
    }),
    index("survey_campaign_project_status_idx").on(t.tenantId, t.projectId, t.status),
  ],
);

/**
 * One technician asked to survey one parcel for one campaign.
 *
 * `assignee_membership_id` is a **project membership**, not a raw user: an assignment cannot
 * outlive the membership that justifies it, and suspending the membership suspends the work.
 */
export const fieldAssignment = app.table(
  "field_assignment",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    parcelId: uuid("parcel_id").notNull(),
    assigneeMembershipId: uuid("assignee_membership_id").notNull(),
    /** Denormalised from the membership so RLS can compare without a recursive policy. */
    assigneeUserId: uuid("assignee_user_id").notNull(),
    status: assignmentStatus("status").notNull().default("PENDING"),
    /**
     * Set when this assignment exists only to capture a correction of another one (ADR-038).
     *
     * A correction is a **new** assignment rather than a reopening of the original, so *who was
     * originally assigned* and *who performed the correction* are two rows rather than one
     * overwritten column, and `survey_instance`'s `(assignment, version)` uniqueness — what makes
     * a retried offline submit a no-op — is untouched. It stays in the same campaign and on the
     * same parcel, because tabulation is scoped by campaign.
     */
    correctsAssignmentId: uuid("corrects_assignment_id"),
    note: text("note"),
    assignedAt: timestamp("assigned_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true, mode: "date" }),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    /*
     * One live *ordinary* assignment per parcel per campaign; re-assignment moves the row, not a
     * new one. Migration 0051 replaces the plain unique constraint this used to be with a partial
     * unique index excluding correction assignments (ADR-038), so the rule is unchanged for the
     * assignments it was written about and a correction can sit beside the work it corrects.
     */
    unique("field_assignment_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "field_assignment_campaign_fk",
      columns: [t.tenantId, t.campaignId],
      foreignColumns: [surveyCampaign.tenantId, surveyCampaign.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_assignment_parcel_fk",
      columns: [t.tenantId, t.parcelId],
      foreignColumns: [parcel.tenantId, parcel.id],
    }),
    foreignKey({
      name: "field_assignment_assignee_fk",
      columns: [t.tenantId, t.assigneeMembershipId],
      foreignColumns: [projectMembership.tenantId, projectMembership.id],
    }),
    foreignKey({
      name: "field_assignment_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_assignment_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    foreignKey({
      name: "field_assignment_corrects_fk",
      columns: [t.tenantId, t.correctsAssignmentId],
      foreignColumns: [t.tenantId, t.id],
    }),
    index("field_assignment_assignee_idx").on(t.tenantId, t.projectId, t.assigneeUserId),
    index("field_assignment_campaign_status_idx").on(t.tenantId, t.campaignId, t.status),
  ],
);

/** The field event itself. Lifecycle timestamps are server time; the location's is the device's. */
export const fieldVisit = app.table(
  "field_visit",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    assignmentId: uuid("assignment_id").notNull(),
    technicianUserId: uuid("technician_user_id").notNull(),
    status: visitStatus("status").notNull().default("IN_PROGRESS"),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    location: pointColumn("location"),
    locationAccuracyM: numeric("location_accuracy_m", { precision: 10, scale: 1 }),
    /** The browser's own reading time — a different fact from `started_at`. */
    locationCapturedAt: timestamp("location_captured_at", { withTimezone: true, mode: "date" }),
    /** Why there is no point, when there is none. Recorded truthfully; never fabricated. */
    locationOutcome: locationOutcome("location_outcome").notNull().default("not_attempted"),
    note: text("note"),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("field_visit_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "field_visit_assignment_fk",
      columns: [t.tenantId, t.assignmentId],
      foreignColumns: [fieldAssignment.tenantId, fieldAssignment.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_visit_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_visit_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    index("field_visit_assignment_idx").on(t.tenantId, t.assignmentId),
    index("field_visit_technician_idx").on(t.tenantId, t.projectId, t.technicianUserId),
  ],
);

/* ---------------------------------------------------------------------------------------------
 * An interview that exists before its destination does
 * ------------------------------------------------------------------------------------------ */

export const looseCaptureLinkKind = app.enum("loose_capture_link_kind", [
  "ROAD",
  "PARCEL",
  // Migration 0073: a placeholder for a parcel the cartography does not have (ADR-051).
  "TEMPORARY_PARCEL",
]);

/**
 * A survey captured at an assembly held before the cartography arrived (ADR, migration 0066).
 *
 * Field work in this product was handed out parcel by parcel, so a ficha needed an assignment, an
 * assignment needed a parcel and a campaign, and a campaign needed at least one assignment before
 * it could be activated. At a meeting convened before any of those exist, the interview still
 * happens — and this is where it goes, rather than into a parcel somebody invented to hold it.
 *
 * **The folio and the id are two things.** The id is a UUID the device mints at the moment of
 * intent, offline and once. The folio is its readable form, derived from that same id so nobody
 * has to ask a server for a number: a folio the server assigned would not exist while the phone is
 * in airplane mode, which is exactly when it has to be read out loud.
 *
 * Nothing here points at a road or a parcel. `suggestedRoadLabel` is what the technician wrote
 * down, and writing a road's name does not make a road exist. Territorial links are
 * {@link fieldLooseCaptureLink}, they can be zero, and they arrive later.
 *
 * Closes TD-139: the ecosystem-services form asks about a *community*, not a parcel, so publishing
 * it did not make it capturable.
 */
export const fieldLooseCapture = app.table(
  "field_loose_capture",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    folio: text("folio").notNull(),
    surveyVersionId: uuid("survey_version_id").notNull(),
    capturedByUserId: uuid("captured_by_user_id").notNull(),
    placeReference: text("place_reference"),
    communityLabel: text("community_label"),
    suggestedRoadLabel: text("suggested_road_label"),
    occurredOn: date("occurred_on", { mode: "string" }),
    notes: text("notes"),
    provenanceId: uuid("provenance_id").notNull(),
    /**
     * What the technician literally typed, while the draft is open.
     *
     * The audited defect's other half: the device persisted the *interpreted* answer, so `"1,23.5"`
     * and `"-"` came back blank on reopen and `"15,"` became `"15"`. A backup that loses that
     * version is not whole, and this product does not announce one that is not.
     */
    draftEditTexts: jsonb("draft_edit_texts").$type<Record<string, string>>(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("field_loose_capture_tenant_id_id_key").on(t.tenantId, t.id),
    unique("field_loose_capture_folio_key").on(t.tenantId, t.projectId, t.folio),
    foreignKey({
      name: "field_loose_capture_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_loose_capture_version_fk",
      columns: [t.tenantId, t.surveyVersionId],
      foreignColumns: [surveyVersion.tenantId, surveyVersion.id],
    }),
    foreignKey({
      name: "field_loose_capture_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    foreignKey({
      name: "field_loose_capture_author_fk",
      columns: [t.capturedByUserId],
      foreignColumns: [user.id],
    }),
    index("field_loose_capture_author_idx").on(
      t.tenantId,
      t.projectId,
      t.capturedByUserId,
      t.createdAt,
    ),
  ],
);

/**
 * Where a loose capture turned out to belong — zero, one or several places.
 *
 * A community interview serves several parcels and is not duplicated for each: references are
 * added to it. Append-only by grant **and** trigger, because the author and the original place are
 * part of the datum: correcting a wrong destination is another row that supersedes, never a
 * rewrite. One live primary link per capture, so two coordinators linking at once produce a
 * visible conflict rather than two silent destinations.
 *
 * Linking is not delivering, and it never evidences that anybody visited a home.
 */
export const fieldLooseCaptureLink = app.table(
  "field_loose_capture_link",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    looseCaptureId: uuid("loose_capture_id").notNull(),
    linkKind: looseCaptureLinkKind("link_kind").notNull(),
    /** Set only by a `TEMPORARY_PARCEL` link; a CHECK admits exactly one destination column. */
    temporaryParcelId: uuid("temporary_parcel_id"),
    parcelId: uuid("parcel_id"),
    roadLabel: text("road_label"),
    isPrimary: boolean("is_primary").notNull().default(false),
    supersedesLinkId: uuid("supersedes_link_id"),
    linkedByUserId: uuid("linked_by_user_id").notNull(),
    reason: text("reason").notNull(),
    linkedAt: timestamp("linked_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("field_loose_capture_link_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "field_loose_capture_link_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_loose_capture_link_capture_fk",
      columns: [t.tenantId, t.looseCaptureId],
      foreignColumns: [fieldLooseCapture.tenantId, fieldLooseCapture.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_loose_capture_link_parcel_fk",
      columns: [t.tenantId, t.parcelId],
      foreignColumns: [parcel.tenantId, parcel.id],
    }),
    foreignKey({
      name: "field_loose_capture_link_actor_fk",
      columns: [t.linkedByUserId],
      foreignColumns: [user.id],
    }),
    index("field_loose_capture_link_capture_idx").on(t.tenantId, t.looseCaptureId, t.linkedAt),
  ],
);

/* ---------------------------------------------------------------------------------------------
 * Responses
 * ------------------------------------------------------------------------------------------ */

export const surveyInstance = app.table(
  "survey_instance",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /**
     * One of these two, never both and never neither — `survey_instance_single_anchor` says so in
     * the database. A ficha captured against an assignment keeps the assignment it always had; an
     * interview held at an assembly before any cartography existed hangs from its own folio.
     */
    assignmentId: uuid("assignment_id"),
    looseCaptureId: uuid("loose_capture_id"),
    visitId: uuid("visit_id"),
    surveyVersionId: uuid("survey_version_id").notNull(),
    respondentUserId: uuid("respondent_user_id").notNull(),
    status: instanceStatus("status").notNull().default("IN_PROGRESS"),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    submittedAt: timestamp("submitted_at", { withTimezone: true, mode: "date" }),
    provenanceId: uuid("provenance_id").notNull(),
    /**
     * What the technician literally typed, per question, while this response is a draft.
     *
     * The twin of `field_loose_capture.draft_edit_texts`, and for the same reason: until migration
     * 0074 an assignment's draft kept the raw text only in screen state, so `"1,23.5"`, `"-"` and
     * `"15,"` came back blank or straightened on reopen while the sheet's own copy promised that
     * what was typed is kept (matrix defect D2). Stored verbatim, bounded, and **never promoted to
     * an answer**: a value that does not parse stays an edit text and the question stays
     * unanswered.
     */
    draftEditTexts: jsonb("draft_edit_texts").$type<Record<string, string>>(),
    createdAt: createdAt(),
  },
  (t) => [
    /*
     * One response per assignment per version — the invariant that makes a double-submit a no-op
     * rather than a second household. Since migration 0066 it is a **partial** unique index
     * (`WHERE assignment_id IS NOT NULL`) with a twin for `loose_capture_id`, because a constraint
     * cannot be partial and a null assignment would otherwise stop being unique at all. Both live
     * in reviewed SQL, like every other partial index in this schema.
     */
    unique("survey_instance_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "survey_instance_assignment_fk",
      columns: [t.tenantId, t.assignmentId],
      foreignColumns: [fieldAssignment.tenantId, fieldAssignment.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_instance_loose_capture_fk",
      columns: [t.tenantId, t.looseCaptureId],
      foreignColumns: [fieldLooseCapture.tenantId, fieldLooseCapture.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_instance_visit_fk",
      columns: [t.tenantId, t.visitId],
      foreignColumns: [fieldVisit.tenantId, fieldVisit.id],
    }),
    foreignKey({
      name: "survey_instance_version_fk",
      columns: [t.tenantId, t.surveyVersionId],
      foreignColumns: [surveyVersion.tenantId, surveyVersion.id],
    }),
    foreignKey({
      name: "survey_instance_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_instance_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    index("survey_instance_respondent_idx").on(t.tenantId, t.projectId, t.respondentUserId),
    index("survey_instance_version_status_idx").on(t.tenantId, t.surveyVersionId, t.status),
  ],
);

/**
 * One answer to one question: mutually exclusive typed columns, never a blob.
 *
 * A CHECK in 0014 enforces that the filled column matches the question's type, so a number cannot
 * land where a date belongs and the Social slice can read a column instead of casting a string.
 */
export const surveyAnswer = app.table(
  "survey_answer",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    instanceId: uuid("instance_id").notNull(),
    questionId: uuid("question_id").notNull(),
    textValue: text("text_value"),
    numberValue: numeric("number_value", { precision: 18, scale: 6 }),
    booleanValue: boolean("boolean_value"),
    dateValue: date("date_value"),
    /** `SINGLE_CHOICE` only; `MULTI_CHOICE` uses `survey_answer_option`. */
    optionId: uuid("option_id"),
    answeredAt: timestamp("answered_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("survey_answer_instance_question_key").on(t.tenantId, t.instanceId, t.questionId),
    unique("survey_answer_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "survey_answer_instance_fk",
      columns: [t.tenantId, t.instanceId],
      foreignColumns: [surveyInstance.tenantId, surveyInstance.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_answer_question_fk",
      columns: [t.tenantId, t.questionId],
      foreignColumns: [surveyQuestion.tenantId, surveyQuestion.id],
    }),
    foreignKey({
      name: "survey_answer_option_fk",
      columns: [t.tenantId, t.optionId],
      foreignColumns: [surveyOption.tenantId, surveyOption.id],
    }),
    foreignKey({
      name: "survey_answer_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    index("survey_answer_question_idx").on(t.tenantId, t.questionId),
  ],
);

/** Multi-choice selections, normalised so a tabulation is a GROUP BY rather than a string parse. */
export const surveyAnswerOption = app.table(
  "survey_answer_option",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    answerId: uuid("answer_id").notNull(),
    optionId: uuid("option_id").notNull(),
  },
  (t) => [
    unique("survey_answer_option_answer_option_key").on(t.tenantId, t.answerId, t.optionId),
    foreignKey({
      name: "survey_answer_option_answer_fk",
      columns: [t.tenantId, t.answerId],
      foreignColumns: [surveyAnswer.tenantId, surveyAnswer.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_answer_option_option_fk",
      columns: [t.tenantId, t.optionId],
      foreignColumns: [surveyOption.tenantId, surveyOption.id],
    }),
    foreignKey({
      name: "survey_answer_option_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    index("survey_answer_option_option_idx").on(t.tenantId, t.optionId),
  ],
);

/**
 * Which response replaces which, and why (ADR-038).
 *
 * The row *is* the supersession: there is no `superseded` flag on `survey_instance`, because a
 * boolean on the thing being replaced is a fact two writers can disagree about, and because
 * "replaced by what?" is the question every reader actually has.
 *
 * `correcting_instance_id` is null while the correction is `REQUESTED` — nobody has captured
 * anything yet — and is set in the same transaction that submits the correcting response. Until
 * then the original stays effective, which is what makes an unfinished correction harmless.
 *
 * `reason` is a person's operational words and is shown beside the lineage. It never reaches the
 * audit log, because a reason can quote an answer (SECURITY.md §9).
 */
export const surveyCorrection = app.table(
  "survey_correction",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /** The submitted response being replaced. Effective at the moment of the request. */
    originalInstanceId: uuid("original_instance_id").notNull(),
    /** The assignment created to carry the correction capture. */
    correctionAssignmentId: uuid("correction_assignment_id").notNull(),
    /** The response that replaced it, once one has been submitted. */
    correctingInstanceId: uuid("correcting_instance_id"),
    state: correctionState("state").notNull().default("REQUESTED"),
    reason: text("reason").notNull(),
    requestedByUserId: uuid("requested_by_user_id").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    appliedAt: timestamp("applied_at", { withTimezone: true, mode: "date" }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true, mode: "date" }),
    cancelledByUserId: uuid("cancelled_by_user_id"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("survey_correction_tenant_id_id_key").on(t.tenantId, t.id),
    /** One assignment carries one correction, so a work item is never ambiguous. */
    unique("survey_correction_assignment_key").on(t.tenantId, t.correctionAssignmentId),
    foreignKey({
      name: "survey_correction_original_fk",
      columns: [t.tenantId, t.originalInstanceId],
      foreignColumns: [surveyInstance.tenantId, surveyInstance.id],
    }),
    foreignKey({
      name: "survey_correction_correcting_fk",
      columns: [t.tenantId, t.correctingInstanceId],
      foreignColumns: [surveyInstance.tenantId, surveyInstance.id],
    }),
    foreignKey({
      name: "survey_correction_assignment_fk",
      columns: [t.tenantId, t.correctionAssignmentId],
      foreignColumns: [fieldAssignment.tenantId, fieldAssignment.id],
    }),
    foreignKey({
      name: "survey_correction_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    index("survey_correction_original_idx").on(t.tenantId, t.originalInstanceId),
    index("survey_correction_state_idx").on(t.tenantId, t.projectId, t.state),
  ],
);

/**
 * A questionnaire in more than one language, without becoming more than one questionnaire.
 *
 * ## The identity rule
 *
 * A question is its `code`. Its `type`, its options' codes, its ordinal and its required-ness are
 * language-neutral, and an answer points at the **option code**, never at a label. So a bilingual
 * form is one `survey_version` with one set of questions, plus a row here per language — not
 * `pregunta_es` and `question_en`, which would double every tabulation, split every coding and make
 * "the same question" a judgement call.
 *
 * ## The canonical text stays where it is
 *
 * `survey_question.prompt` remains the `es-EC` wording: the language the questionnaires were
 * written in, and the one every existing version already holds. A translation row is an *addition*
 * for another locale, so nothing had to be migrated and a version with no translations behaves
 * exactly as it did before.
 *
 * ## A translation is part of the definition (ADR-029)
 *
 * Which means it is frozen when the version is published, by the same trigger that freezes the
 * questions themselves. Adding a translation to a questionnaire technicians are already answering
 * would change what a respondent was asked *after* they answered it — the precise failure
 * ADR-006's immutability exists to prevent, and it does not become acceptable because the change is
 * "only a translation".
 */
export const surveyQuestionTranslation = app.table(
  "survey_question_translation",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    questionId: uuid("question_id").notNull(),
    /** A BCP-47 tag from `@eia/i18n`'s closed list; text, so a new locale needs no migration. */
    locale: text("locale").notNull(),
    prompt: text("prompt").notNull(),
    helpText: text("help_text"),
    /**
     * The heading, in this language (ADR-037).
     *
     * It lives here rather than in a table of its own because a section *is* part of the
     * questionnaire's words, and these rows are already frozen with the definition by the same
     * trigger. A second table would have been a second thing to freeze.
     */
    section: text("section"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("survey_question_translation_key").on(t.tenantId, t.questionId, t.locale),
    foreignKey({
      name: "survey_question_translation_question_fk",
      columns: [t.tenantId, t.questionId],
      foreignColumns: [surveyQuestion.tenantId, surveyQuestion.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_question_translation_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
  ],
);

export const surveyOptionTranslation = app.table(
  "survey_option_translation",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    optionId: uuid("option_id").notNull(),
    locale: text("locale").notNull(),
    label: text("label").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("survey_option_translation_key").on(t.tenantId, t.optionId, t.locale),
    foreignKey({
      name: "survey_option_translation_option_fk",
      columns: [t.tenantId, t.optionId],
      foreignColumns: [surveyOption.tenantId, surveyOption.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_option_translation_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
  ],
);

/**
 * What the server has already done for a device, so that doing it again changes nothing.
 *
 * ## Why a table and not "make the use-cases idempotent"
 *
 * Most of them already are. `startVisit` returns the open visit rather than starting a second;
 * `submitSurveyInstance` returns an already-submitted response as a result rather than an error;
 * one `survey_instance` exists per assignment and version by unique constraint. What none of them
 * can do is tell a *retry* from a *new intent* — and the difference matters in one direction that
 * a phone in a valley produces constantly: a draft command retried after its own submit succeeded
 * would otherwise raise `InstanceAlreadySubmitted` for ever, and a queue that can never drain is
 * how a technician's later work stops arriving.
 *
 * So the device names each intent once (`command_id`, generated when the technician acts and never
 * regenerated), and this table remembers what that intent produced. The second arrival replays the
 * stored answer. The uniqueness constraint is the guarantee; the rest of the row is what makes an
 * incident readable afterwards.
 *
 * `device_revision` is the other half: it orders one device's edits to one entity, so a draft that
 * overtook a newer one is recognised as stale and acknowledged as superseded rather than applied
 * backwards over fresher answers.
 */
export const syncCommandType = app.enum("field_sync_command_type", [
  "visit.start",
  "survey.upsert_draft",
  "survey.submit",
  "visit.finish",
  "media.declare",
  // Protocol v4 (ADR-041). A new value and no new meaning for an old one: a v3 device never
  // sends it, and the receipt table is what makes a retry of it one row rather than two.
  "socialization.delivery.record",
  /*
   * Migration 0066. Four values rather than reusing `survey.upsert_draft`, because a receipt is
   * read afterwards to answer *what did this device actually do?*, and a loose interview and a
   * parcel ficha are different acts. Reusing a literal would make the two indistinguishable in
   * the one table built to tell them apart.
   */
  "loose.open",
  "loose.upsert_draft",
  "loose.submit",
  "loose.media.declare",
  /*
   * Migration 0072. The technician places their own interview, and undoes a placement they got
   * wrong. Two values for the same reason as the four above: a receipt answers *what did this
   * device do?*, and «dijo a dónde pertenece» and «deshizo lo que dijo» are different answers.
   */
  "loose.link",
  "loose.link.withdraw",
  /*
   * A parcel the cartography does not have, declared from the roadside (migration 0073, ADR-051).
   * Its own literal for the same reason: declaring a placeholder is not opening an interview.
   */
  "temporary.declare",
  /*
   * Migration 0075. The interview belongs to a placeholder somebody declared. Its own literal
   * rather than a third destination inside `loose.link`, which is also why it is its own command
   * on the wire: an installed build parses that payload strictly.
   */
  "temporary.link",
]);

export const syncCommandOutcome = app.enum("field_sync_outcome", [
  "applied",
  "duplicate",
  "superseded",
  "conflict",
  "rejected",
]);

export const fieldSyncReceipt = app.table(
  "field_sync_receipt",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /** The technician the session resolved to. Never a value the device sent. */
    userId: uuid("user_id").notNull(),
    /** Generated on the device at the moment of intent; the whole mechanism rests on it. */
    commandId: uuid("command_id").notNull(),
    commandType: syncCommandType("command_type").notNull(),
    outcome: syncCommandOutcome("outcome").notNull(),
    /** Which local entity the command was about, so a stale revision can be recognised. */
    entityKind: text("entity_kind").notNull(),
    entityId: uuid("entity_id"),
    deviceRevision: integer("device_revision").notNull().default(0),
    /** The `CommandResult` that was returned, replayed verbatim on a retry. */
    result: jsonb("result").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // The guarantee. One command id, one outcome, per project.
    unique("field_sync_receipt_command_key").on(t.tenantId, t.projectId, t.commandId),
    index("field_sync_receipt_entity_idx").on(t.tenantId, t.projectId, t.userId, t.entityId),
    foreignKey({
      name: "field_sync_receipt_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
  ],
);

/* ---------------------------------------------------------------------------------------------
 * Field media (ADR-032)
 * ------------------------------------------------------------------------------------------ */

export const fieldMediaKind = app.enum("field_media_kind", [
  "parcel",
  "affectation",
  "access",
  "other",
  /*
   * El croquis del predio, que es un adjunto de la ficha y no una fotografía de la visita
   * (migración 0086). Los cuatro de arriba dicen *qué se fotografió*; éste dice *qué apartado se
   * está contestando*, y por eso va aparte: una consulta escrita para las fotografías de una visita
   * no devuelve croquis, y al revés.
   */
  "sketch",
]);

/**
 * A photograph a technician took on a visit.
 *
 * **It is not a file.** The bytes are a `stored_object`, verified by this product before this row
 * exists (ADR-031); this row is the statement that the photograph belongs to this visit, was taken
 * at this moment, and means this. Deleting the row would orphan an object; there is no path that
 * deletes either.
 *
 * **`local_id` is the idempotency, and it comes from the device.** Minted once when the shutter
 * closes, never regenerated. A unique index on `(tenant_id, visit_id, local_id)` means a retry —
 * after a lost response, a crashed application, a reinstalled outbox — cannot produce a second row
 * for one photograph. The sync receipt would also catch the ordinary retry; this catches the one
 * where the receipt is gone and the gallery is not.
 *
 * **Row ownership, not project access.** A photograph of a parcel can hold a person, a house
 * number or a number plate, so the policy is the one `survey_instance` uses: your own, or
 * `field.responses.read`. A GIS specialist may know a parcel was visited without seeing the
 * photographs taken there (SECURITY.md §10b).
 *
 * `location` is where the **technician** stood, like a visit's — never a household's address, and
 * never fabricated when the device had no fix.
 */
export const fieldMedia = app.table(
  "field_media",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /**
     * The visit this is evidence of — **absent** when the photograph belongs to a loose capture.
     *
     * A photograph of an assembly is not evidence of having been at a parcel, and must never be
     * presented as such, so it hangs from the folio instead. A database CHECK admits exactly one
     * anchor: the visit-and-assignment pair, or the folio.
     */
    visitId: uuid("visit_id"),
    assignmentId: uuid("assignment_id"),
    looseCaptureId: uuid("loose_capture_id"),
    /** The technician whose device captured it. The session's user, never a value it sent. */
    capturedByUserId: uuid("captured_by_user_id").notNull(),
    /** Minted on the device at capture; the unique index below is the no-duplicate guarantee. */
    localId: uuid("local_id").notNull(),
    storedObjectId: uuid("stored_object_id").notNull(),
    kind: fieldMediaKind("kind").notNull(),
    /** The device's clock at the shutter. A different fact from `created_at`. */
    capturedAt: timestamp("captured_at", { withTimezone: true, mode: "date" }).notNull(),
    note: text("note"),
    location: pointColumn("location"),
    locationAccuracyM: numeric("location_accuracy_m", { precision: 10, scale: 1 }),
    /**
     * When the *position* was obtained, which is not when the shutter fired (migration 0060).
     *
     * The device persists the photograph first and asks the platform afterwards, so these two
     * instants are seconds apart by design. Null means the device reported no moment, or got no
     * fix; nothing is derived from `captured_at` to fill it.
     */
    locatedAt: timestamp("located_at", { withTimezone: true, mode: "date" }),
    /**
     * What is known about the *attempt*, beyond whether a point arrived (migration 0061).
     *
     * All three are nullable and **null means unknown** — a photograph declared by a build that
     * predates this, or one whose platform reported nothing. Null is never "no position": that is
     * what a null `location` says. Nothing derives these from the point or from `captured_at`.
     */
    locationOutcome: text("location_outcome"),
    /** The platform's own flag. Every position an emulator reports is a mocked one. */
    locationMocked: boolean("location_mocked"),
    locationSource: text("location_source"),
    /**
     * La ficha a la que pertenece el adjunto, su versión y su apartado (migración 0086).
     *
     * Nulos en una fotografía de visita, obligatorios en un croquis. Una fotografía pertenece a la
     * visita; un croquis pertenece al cuestionario que se llenó en ella, y sin la versión nadie
     * sabría después si el croquis que mira corresponde a las preguntas que lee.
     */
    surveyInstanceId: uuid("survey_instance_id"),
    surveyVersionId: uuid("survey_version_id"),
    section: text("section"),
    /**
     * `camera`, `gallery` o `file`, y ninguno por defecto.
     *
     * Una imagen elegida de la galería no es una fotografía tomada durante la visita. La base lo
     * impone: sólo `camera` puede llevar posición.
     */
    source: text("source"),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("field_media_tenant_id_id_key").on(t.tenantId, t.id),
    // One photograph, however many times its device says so.
    unique("field_media_local_key").on(t.tenantId, t.visitId, t.localId),
    // One stored object backs exactly one media row: a second row over the same bytes would be
    // the duplicate `local_id` prevents, arriving by another door.
    unique("field_media_object_key").on(t.tenantId, t.storedObjectId),
    foreignKey({
      name: "field_media_visit_fk",
      columns: [t.tenantId, t.visitId],
      foreignColumns: [fieldVisit.tenantId, fieldVisit.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_media_survey_instance_fk",
      columns: [t.tenantId, t.surveyInstanceId],
      foreignColumns: [surveyInstance.tenantId, surveyInstance.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_media_survey_version_fk",
      columns: [t.tenantId, t.surveyVersionId],
      foreignColumns: [surveyVersion.tenantId, surveyVersion.id],
    }).onDelete("cascade"),
    index("field_media_survey_instance_idx").on(t.tenantId, t.surveyInstanceId),
    foreignKey({
      name: "field_media_assignment_fk",
      columns: [t.tenantId, t.assignmentId],
      foreignColumns: [fieldAssignment.tenantId, fieldAssignment.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_media_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    // The bytes must exist and belong to this tenant. A media row pointing at nothing is the
    // orphan this table's docblock says there is no path to.
    foreignKey({
      name: "field_media_object_fk",
      columns: [t.tenantId, t.storedObjectId],
      foreignColumns: [storedObject.tenantId, storedObject.id],
    }),
    foreignKey({
      name: "field_media_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    index("field_media_visit_idx").on(t.tenantId, t.visitId),
    index("field_media_technician_idx").on(t.tenantId, t.projectId, t.capturedByUserId),
  ],
);

/** What Cartography decided about a placeholder. Three values, and no `CREATE_PARCEL` (ADR-051). */
export const temporaryParcelDecisionKind = app.enum("temporary_parcel_decision", [
  "MATCHES_EXISTING_PARCEL",
  "AWAITS_NEW_CARTOGRAPHY",
  "DISMISSED",
]);

/**
 * A parcel the cartography does not have, declared by the technician who found it (migration 0073).
 *
 * The decision and the reasoning are in `docs/DECISIONS/ADR-051`; what matters when reading this
 * table is what is **absent** from it: no parcel code, no polygon, no owner, no respondent. The
 * point is where the technician stood — optional, with the same vocabulary `field_visit` uses for
 * why there is none when there is none — and never a household's address.
 *
 * Editable by its author while they are still in the field, and frozen in identity and authorship
 * by trigger. What the placeholder *is* gets decided in the table below, not by editing this one.
 */
export const fieldTemporaryParcel = app.table(
  "field_temporary_parcel",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /** `TMP-` and six symbols, derived from the identifier on the device. A CHECK holds the shape. */
    folio: text("folio").notNull(),
    declaredByUserId: uuid("declared_by_user_id").notNull(),
    placeReference: text("place_reference"),
    communityLabel: text("community_label"),
    suggestedRoadLabel: text("suggested_road_label"),
    /** "Entre el 118 y el 119", in the technician's words. Deliberately not a parcel reference. */
    neighbourReference: text("neighbour_reference"),
    declaredOn: date("declared_on", { mode: "string" }),
    notes: text("notes"),
    location: pointColumn("location"),
    locationAccuracyM: numeric("location_accuracy_m", { precision: 10, scale: 1 }),
    locationCapturedAt: timestamp("location_captured_at", { withTimezone: true, mode: "date" }),
    locationOutcome: locationOutcome("location_outcome").notNull().default("not_attempted"),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("field_temporary_parcel_tenant_id_id_key").on(t.tenantId, t.id),
    unique("field_temporary_parcel_folio_key").on(t.tenantId, t.projectId, t.folio),
    foreignKey({
      name: "field_temporary_parcel_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_temporary_parcel_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
    foreignKey({
      name: "field_temporary_parcel_author_fk",
      columns: [t.declaredByUserId],
      foreignColumns: [user.id],
    }),
    index("field_temporary_parcel_project_idx").on(t.tenantId, t.projectId, t.createdAt),
  ],
);

/**
 * What somebody in Cartography decided, and why. Append-only by grant *and* trigger.
 *
 * A change of mind is a newer row, so the placeholder's state is **derived from the last decision**
 * and stored nowhere: a status column would be a second answer to a question these rows already
 * answer, and the two would eventually disagree.
 */
export const fieldTemporaryParcelDecision = app.table(
  "field_temporary_parcel_decision",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    temporaryParcelId: uuid("temporary_parcel_id").notNull(),
    decision: temporaryParcelDecisionKind("decision").notNull(),
    /** Only a `MATCHES_EXISTING_PARCEL` decision may name one; a CHECK says so. */
    parcelId: uuid("parcel_id"),
    /** Twelve characters minimum, like a specialist review's (ADR-020). */
    justification: text("justification").notNull(),
    decidedByUserId: uuid("decided_by_user_id").notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("field_temporary_parcel_decision_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "field_temporary_parcel_decision_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_temporary_parcel_decision_parcel_temp_fk",
      columns: [t.tenantId, t.temporaryParcelId],
      foreignColumns: [fieldTemporaryParcel.tenantId, fieldTemporaryParcel.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "field_temporary_parcel_decision_parcel_fk",
      columns: [t.tenantId, t.parcelId],
      foreignColumns: [parcel.tenantId, parcel.id],
    }),
    foreignKey({
      name: "field_temporary_parcel_decision_actor_fk",
      columns: [t.decidedByUserId],
      foreignColumns: [user.id],
    }),
    index("field_temporary_parcel_decision_parcel_idx").on(
      t.tenantId,
      t.temporaryParcelId,
      t.decidedAt,
    ),
  ],
);
