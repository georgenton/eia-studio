"use server";

import {
  recordPersonalCaptureAuthorization,
  revokePersonalCaptureAuthorization,
} from "@eia/application";
import { DomainError, PayloadRejected } from "@eia/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { getTranslator } from "@/lib/locale";
import { resolveSurfaceAccess } from "@/lib/surface-access";

import type { IntakeActionResult } from "@/lib/intake-actions";

/**
 * The entry point TD-190 was about.
 *
 * **Not** `capture-authorization-actions.ts`, which is next to it and is a different thing: that
 * one is ADR-043's own-capture window — may *this technician* capture *this sheet* right now —
 * behind `field.campaigns.manage`. This one is ADR-057's: may this **project** record identifiable
 * personal data at all, behind `security.manage`. Two tables on purpose, two files, and names that
 * cannot be mistaken for each other at a call site.
 *
 * `recordPersonalCaptureAuthorization` and `revokePersonalCaptureAuthorization` have existed,
 * permission-checked, audited and tested, since ADR-057 — and nothing called them. A table whose
 * only way to gain a row is somebody typing SQL is not a product feature: the row names who
 * decided and under which reference, and a hand-written insert makes both of those a fiction.
 *
 * These two actions are deliberately thin, like every other action in this app: validate the
 * scope, resolve the real session context, call the use-case. They decide nothing. The check that
 * matters is the use-case's `security.manage`, which is an **organisation** permission — a
 * coordinator cannot authorize their own project to start interviewing households — and the
 * row-level policy says the same thing underneath.
 *
 * There is no signature, no approval workflow and no second party: the product records a decision
 * taken elsewhere. Anything more would be this code asserting that an authorization is valid,
 * which is exactly what SECURITY.md §10a says it must never do.
 */

const recordInput = z
  .object({
    tenant: z.string(),
    project: z.string(),
    reference: z.string(),
    /** The form sends `""` for *no expiry*, which is the ordinary case, not an error. */
    expiresAt: z.string().optional(),
  })
  .strict();

const revokeInput = z
  .object({
    tenant: z.string(),
    project: z.string(),
    authorizationId: z.string(),
    reason: z.string(),
  })
  .strict();

export async function recordPersonalCaptureAuthorizationAction(
  raw: unknown,
): Promise<IntakeActionResult> {
  /*
   * `safeParse`, not `parse`, and the reason is on the record: a required field left blank in the
   * cartography form threw the ZodError out of the action, which Next answered as HTTP 500 and
   * React rendered as «A server error occurred», taking the whole surface and everything typed
   * into it with it (`apps/web/test/gis-intake-blank-field.test.ts`). A reference under twelve
   * characters is an ordinary thing for somebody to send, not a crash.
   */
  const parsed = recordInput.safeParse(raw);
  const t = await getTranslator();
  if (!parsed.success) return { ok: false, error: t("actions.checkPayload") };
  const input = parsed.data;
  const access = await resolveSurfaceAccess(input.tenant, input.project, "intake");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  const expiry = input.expiresAt?.trim();
  try {
    await recordPersonalCaptureAuthorization(getDb(), access.ctx, {
      reference: input.reference,
      /*
       * One regime, and not a choice the form offers. `PERSONAL_CAPTURE_AUTHORIZED_REGIMES` holds
       * exactly `LIVE_OPERATIONAL`: a picker over a one-item list would suggest the other values
       * were refused here rather than never having been candidates.
       */
      regimes: ["LIVE_OPERATIONAL"],
      expiresAt: expiry ? expiry : null,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, message: t("intake.captureRecorded") };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    throw error;
  }
}

export async function revokePersonalCaptureAuthorizationAction(
  raw: unknown,
): Promise<IntakeActionResult> {
  const parsed = revokeInput.safeParse(raw);
  const t = await getTranslator();
  if (!parsed.success) return { ok: false, error: t("actions.checkPayload") };
  const input = parsed.data;
  const access = await resolveSurfaceAccess(input.tenant, input.project, "intake");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    await revokePersonalCaptureAuthorization(getDb(), access.ctx, {
      authorizationId: input.authorizationId,
      reason: input.reason,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, message: t("intake.captureRevoked") };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    throw error;
  }
}
