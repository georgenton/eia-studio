import { foreignKey, index, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

import { app, project, user } from "./app";

/**
 * Whether this study may collect identifiable personal data at all (ADR-057).
 *
 * This is **not** ADR-043's `capture_authorization`, which answers *may this person capture this
 * instrument today*. That one is operational: coordination hands out work. This one is the
 * privacy decision of SECURITY.md §10a — *has somebody with the authority to decide it resolved
 * that real interviews may be recorded in this study* — and until it exists the two gates in
 * `@eia/domain` refuse every regime but `DEMO_SIMULATION`, whatever the caller's role.
 *
 * The product **records** the decision; it does not make it, judge it or sign for it. What the row
 * holds is a reference to the decision taken elsewhere, the regimes it covers, and when it runs
 * out. Nobody's name, no consent, no legal conclusion.
 *
 * Two tables because there are two statements: *this was authorized* and *this was withdrawn*.
 * Neither is ever edited — a renewal is a second row and a change of mind is a revocation — so the
 * study can always answer **why** real capture was open on the day a response was recorded, with
 * the record it was open under rather than the one in force now.
 */
export const personalCaptureAuthorization = app.table(
  "personal_capture_authorization",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /**
     * The decision's own reference, in the consultancy's words: the minute, the memorandum, the
     * review's file number. A CHECK refuses fewer than twelve characters, for the reason
     * `specialist_review.justification` has the same one — "ok" cannot stand as the recorded
     * ground on which a study started interviewing households.
     *
     * It is deliberately free text and deliberately **not** validated against anything. A product
     * that checked the shape of a legal reference would be asserting it knows what a valid one
     * looks like, which is exactly the judgement this table refuses to make.
     */
    reference: text("reference").notNull(),
    /**
     * Which capture regimes the decision covers, as an array the domain reads.
     *
     * A CHECK refuses an empty array and refuses any value outside
     * `PERSONAL_CAPTURE_AUTHORIZED_REGIMES`, which holds one. `DEMO_SIMULATION` is out because a
     * simulation needs no authorization; `HISTORICAL_OBSERVED` is out because a historical figure
     * is read from a delivered study rather than captured from a household.
     */
    regimes: text("regimes").array().notNull(),
    /**
     * Nullable, unlike ADR-043's window.
     *
     * An operational capture right is a shift and must end. A privacy decision may be open-ended —
     * *this study may interview, until we say otherwise* — and forcing a date would make the
     * product invent an expiry nobody decided. Withdrawal is the revocation row, never an edit.
     *
     * The column is named for the field the domain already reads (`expiresAt`), and the start is
     * `recorded_at`: ADR-057's rule has no second instant, and adding a `valid_from` the pure
     * function never consults would be a column that looks like a condition and is none.
     */
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
    recordedByUserId: uuid("recorded_by_user_id").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("personal_capture_authorization_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "personal_capture_authorization_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "personal_capture_authorization_recorded_by_fk",
      columns: [t.recordedByUserId],
      foreignColumns: [user.id],
    }),
    index("personal_capture_authorization_window_idx").on(t.tenantId, t.projectId, t.expiresAt),
  ],
);

/** Taking it back, once, with a reason and without erasing what was authorized before. */
export const personalCaptureAuthorizationRevocation = app.table(
  "personal_capture_authorization_revocation",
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
    unique("personal_capture_authorization_revocation_tenant_id_id_key").on(t.tenantId, t.id),
    unique("personal_capture_authorization_revocation_once").on(t.tenantId, t.authorizationId),
    foreignKey({
      name: "personal_capture_authorization_revocation_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "personal_capture_authorization_revocation_authorization_fk",
      columns: [t.tenantId, t.authorizationId],
      foreignColumns: [personalCaptureAuthorization.tenantId, personalCaptureAuthorization.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "personal_capture_authorization_revocation_user_fk",
      columns: [t.revokedByUserId],
      foreignColumns: [user.id],
    }),
  ],
);
