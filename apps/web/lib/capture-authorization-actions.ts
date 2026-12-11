"use server";

import {
  grantCaptureAuthorization,
  resolveCaptureAuthorization,
  revokeCaptureAuthorization,
} from "@eia/application";
import { DomainError, PayloadRejected } from "@eia/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { getTranslator } from "@/lib/locale";
import { resolveSurfaceAccess } from "@/lib/surface-access";

/**
 * Granting, revoking and checking an own-capture authorization (ADR-043).
 *
 * Thin, like every server action here: validate, resolve the context, call the use-case. Neither
 * the permission (`field.campaigns.manage`) nor the window rules are decided in this layer.
 */
export type CaptureAuthorizationActionResult =
  { ok: true; message: string } | { ok: false; error: string };

const scope = z.object({ tenant: z.string(), project: z.string() });

export async function grantCaptureAuthorizationAction(
  raw: unknown,
): Promise<CaptureAuthorizationActionResult> {
  const input = scope
    .extend({
      subjectMembershipId: z.string(),
      /*
       * The operation arrives flat from a form and becomes the domain's union here. A form cannot
       * submit a discriminated union, and the alternative — two optional fields all the way down —
       * would have let "both" and "neither" through every layer until the CHECK.
       */
      operationKind: z.enum(["CAMPAIGN", "JORNADA"]),
      operationCampaignId: z.string().optional(),
      operationLabel: z.string().optional(),
      instruments: z.array(z.object({ templateId: z.string(), surveyVersionId: z.string() })),
      validFrom: z.string(),
      validUntil: z.string(),
      reason: z.string(),
    })
    .strict()
    .parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    await grantCaptureAuthorization(getDb(), access.ctx, {
      subjectMembershipId: input.subjectMembershipId,
      operation:
        input.operationKind === "CAMPAIGN"
          ? { kind: "CAMPAIGN", campaignId: input.operationCampaignId ?? "" }
          : { kind: "JORNADA", label: input.operationLabel ?? "" },
      instruments: input.instruments,
      validFrom: new Date(input.validFrom),
      validUntil: new Date(input.validUntil),
      reason: input.reason,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, message: t("field.captureAuthorization.granted") };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: t("actions.checkPayload") };
    // The domain's own refusal type: the window, the reason, the self-authorization rule.
    if (error instanceof Error && error.name === "CaptureAuthorizationRejected") {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

export async function revokeCaptureAuthorizationAction(
  raw: unknown,
): Promise<CaptureAuthorizationActionResult> {
  const input = scope
    .extend({ authorizationId: z.string(), reason: z.string() })
    .strict()
    .parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    await revokeCaptureAuthorization(getDb(), access.ctx, {
      authorizationId: input.authorizationId,
      reason: input.reason,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, message: t("field.captureAuthorization.revoked") };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    if (error instanceof Error && error.name === "CaptureAuthorizationRejected") {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

/**
 * The dry run: *would this authorization let this person capture this sheet right now?*
 *
 * It exists because nothing in the capture path consults the authorization yet (the owner deferred
 * the effective change), and a mechanism nobody can observe is a mechanism nobody can check. The
 * refusal is named, so the answer is actionable rather than a red cross.
 */
export async function checkCaptureAuthorizationAction(
  raw: unknown,
): Promise<CaptureAuthorizationActionResult> {
  const input = scope
    .extend({
      subjectUserId: z.string(),
      /** `null` asks about a capture with no campaign — a loose capture (migration 0066). */
      campaignId: z.string().nullable(),
      surveyVersionId: z.string(),
    })
    .strict()
    .parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    const decision = await resolveCaptureAuthorization(getDb(), access.ctx, {
      campaignId: input.campaignId,
      surveyVersionId: input.surveyVersionId,
      userId: input.subjectUserId,
    });
    if (decision.authorized) {
      return { ok: true, message: t("field.captureAuthorization.checkAllowed") };
    }
    return {
      ok: false,
      error: t("field.captureAuthorization.checkRefused", {
        reason: t(`field.captureAuthorization.refusal.${decision.refusal}`),
      }),
    };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    throw error;
  }
}
