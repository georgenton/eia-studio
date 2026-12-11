import { foreignKey, index, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

import { app, project, projectMembership, user } from "./app";
import { surveyCampaign, surveyTemplate, surveyVersion } from "./field";

/**
 * Own-capture authorization: one person, one operation, a window (ADR-043).
 *
 * The rules live in migration 0067 — append-only by `REVOKE UPDATE, DELETE` *and* trigger, the
 * row-ownership policy of SECURITY.md §10b, and the privileged helper
 * `app.has_capture_authorization(tenant, project, campaign, surveyVersion)`. This file is the
 * typed surface over those tables and asserts none of it.
 *
 * Three tables because there are three statements: coordination authorized, for these
 * instruments, and (sometimes) took it back. None of the three is ever updated; a renewal is a
 * second grant and a change of mind is a revocation.
 */

/**
 * Coordination authorized this person to capture, for this operation, between these instants.
 *
 * `subject_membership_id` is a **project membership**, like `fieldAssignment.assigneeMembershipId`
 * and for the same reason: the authorization cannot outlive the membership that justifies it.
 * `subject_user_id` is denormalised beside it so a policy compares two columns rather than running
 * a membership subquery; migration 0067's trigger keeps the two in step.
 */
export const captureAuthorization = app.table(
  "capture_authorization",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    subjectMembershipId: uuid("subject_membership_id").notNull(),
    subjectUserId: uuid("subject_user_id").notNull(),
    /**
     * The *operativo*, in exactly one of two kinds — `num_nonnulls(...) = 1` by CHECK.
     *
     * A `survey_campaign` is what a **parcel** capture belongs to, and it is what the product
     * already calls an operation on screen. A loose capture (migration 0066) has no campaign
     * reachable from it at all, so for that one the operation is a **jornada the coordinator
     * names**: a label, because the thing has no row and inventing one would show up as an
     * operation nobody opened.
     */
    operationCampaignId: uuid("operation_campaign_id"),
    operationLabel: text("operation_label"),
    validFrom: timestamp("valid_from", { withTimezone: true, mode: "date" }).notNull(),
    /** NOT NULL: this, and not the operation pointer, is what stops a standing capture right. */
    validUntil: timestamp("valid_until", { withTimezone: true, mode: "date" }).notNull(),
    /** Why, in coordination's own words. A CHECK refuses fewer than twelve characters. */
    reason: text("reason").notNull(),
    grantedByUserId: uuid("granted_by_user_id").notNull(),
    grantedAt: timestamp("granted_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("capture_authorization_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "capture_authorization_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "capture_authorization_subject_fk",
      columns: [t.tenantId, t.subjectMembershipId],
      foreignColumns: [projectMembership.tenantId, projectMembership.id],
    }),
    foreignKey({
      name: "capture_authorization_subject_user_fk",
      columns: [t.subjectUserId],
      foreignColumns: [user.id],
    }),
    foreignKey({
      name: "capture_authorization_campaign_fk",
      columns: [t.tenantId, t.operationCampaignId],
      foreignColumns: [surveyCampaign.tenantId, surveyCampaign.id],
    }),
    foreignKey({
      name: "capture_authorization_granted_by_fk",
      columns: [t.grantedByUserId],
      foreignColumns: [user.id],
    }),
    index("capture_authorization_subject_idx").on(
      t.tenantId,
      t.projectId,
      t.subjectUserId,
      t.validUntil,
    ),
    index("capture_authorization_operation_idx").on(
      t.tenantId,
      t.projectId,
      t.operationCampaignId,
      t.operationLabel,
    ),
  ],
);

/**
 * The questionnaire versions the authorization covers, named one by one.
 *
 * An allowlist and never a wildcard: "every questionnaire of this project" would be a different
 * authorization from the one coordination gave, and a version published next month would join it
 * silently.
 */
export const captureAuthorizationInstrument = app.table(
  "capture_authorization_instrument",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    authorizationId: uuid("authorization_id").notNull(),
    /** Stored beside the version because a person reads the authorization as a *ficha*. */
    templateId: uuid("template_id").notNull(),
    surveyVersionId: uuid("survey_version_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("capture_authorization_instrument_tenant_id_id_key").on(t.tenantId, t.id),
    unique("capture_authorization_instrument_unique").on(
      t.tenantId,
      t.authorizationId,
      t.surveyVersionId,
    ),
    foreignKey({
      name: "capture_authorization_instrument_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "capture_authorization_instrument_authorization_fk",
      columns: [t.tenantId, t.authorizationId],
      foreignColumns: [captureAuthorization.tenantId, captureAuthorization.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "capture_authorization_instrument_template_fk",
      columns: [t.tenantId, t.templateId],
      foreignColumns: [surveyTemplate.tenantId, surveyTemplate.id],
    }),
    foreignKey({
      name: "capture_authorization_instrument_version_fk",
      columns: [t.tenantId, t.surveyVersionId],
      foreignColumns: [surveyVersion.tenantId, surveyVersion.id],
    }),
  ],
);

/**
 * Coordination took it back.
 *
 * One per authorization, by unique constraint, and effective **the moment the row exists**: the
 * helper asks whether one exists and never compares `revoked_at` to the clock, so a revocation is
 * never scheduled and never missed by a transaction that happened to start first.
 */
export const captureAuthorizationRevocation = app.table(
  "capture_authorization_revocation",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    authorizationId: uuid("authorization_id").notNull(),
    reason: text("reason").notNull(),
    revokedByUserId: uuid("revoked_by_user_id").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("capture_authorization_revocation_tenant_id_id_key").on(t.tenantId, t.id),
    unique("capture_authorization_revocation_once").on(t.tenantId, t.authorizationId),
    foreignKey({
      name: "capture_authorization_revocation_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "capture_authorization_revocation_authorization_fk",
      columns: [t.tenantId, t.authorizationId],
      foreignColumns: [captureAuthorization.tenantId, captureAuthorization.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "capture_authorization_revocation_user_fk",
      columns: [t.revokedByUserId],
      foreignColumns: [user.id],
    }),
  ],
);
