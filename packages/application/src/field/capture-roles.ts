import { CAPTURE_PROJECT_ROLES } from "@eia/domain";
import { sql, type SQL } from "drizzle-orm";

/**
 * ## Who may be sent to a parcel, in SQL
 *
 * Five predicates across four files compared `pm.role = 'FIELD_TECHNICIAN'` literally, and read
 * as *somebody who can be sent out and capture*. While exactly one role captured, the literal and
 * the meaning agreed. `SOCIAL_FIELD_SPECIALIST` (ADR-053) separates them: the role holds
 * `field.capture`, and every one of those five queries would have refused it — the eligibility
 * list would omit the person, and the recipient check would answer `NotFound` on an assignment a
 * coordinator had just chosen.
 *
 * So the list is **derived from the permission map** (`CAPTURE_PROJECT_ROLES`) rather than typed
 * out again. A role that gains `field.capture` is eligible here on the same commit, and a role
 * that loses it stops being eligible, with nothing to remember.
 *
 * The values are bound as parameters, not interpolated.
 */
export const captureRoleList: SQL = sql.join(
  CAPTURE_PROJECT_ROLES.map((role) => sql`${role}`),
  sql`, `,
);
