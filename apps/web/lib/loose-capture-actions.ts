"use server";

import { linkLooseCapture, withdrawLooseCaptureLink } from "@eia/application";
import { DomainError, NotFound, PayloadRejected, PermissionDenied } from "@eia/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { looseLinkRefusalLabel } from "@/lib/labels";
import { getTranslator } from "@/lib/locale";
import { resolveSurfaceAccess } from "@/lib/surface-access";

/**
 * Recording where an interview captured without a parcel belongs (migración 0066).
 *
 * Thin, like every server action here: validate the scope, resolve the context, call the use-case.
 * Neither the permission nor the rules — a draft cannot be placed, a parcel of another project is
 * refused, a superseded link cannot be superseded again — are decided in this layer.
 *
 * **No coordinate is accepted.** The form sends a road label or a parcel identifier a person
 * chose, and there is nowhere in this payload for a position, which is how "GPS may suggest, never
 * decide" is enforced rather than promised.
 *
 * A refusal arrives as a code and is given words here, from the catalogue: the use-case carries no
 * copy, so the same refusal reads correctly in both languages (ADR-029).
 */
export type LooseLinkActionResult = { ok: true; message: string } | { ok: false; error: string };

const payload = z
  .object({
    tenant: z.string(),
    project: z.string(),
    captureId: z.string(),
    linkKind: z.enum(["ROAD", "PARCEL"]),
    parcelId: z.string().nullable(),
    roadLabel: z.string().nullable(),
    isPrimary: z.boolean(),
    reason: z.string(),
    supersedesLinkId: z.string().nullable(),
  })
  .strict();

export async function linkLooseCaptureAction(raw: unknown): Promise<LooseLinkActionResult> {
  const input = payload.parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    const outcome = await linkLooseCapture(getDb(), access.ctx, {
      captureId: input.captureId,
      link:
        input.linkKind === "PARCEL"
          ? {
              linkKind: "PARCEL" as const,
              parcelId: input.parcelId ?? "",
              isPrimary: input.isPrimary,
              reason: input.reason,
              ...(input.supersedesLinkId ? { supersedesLinkId: input.supersedesLinkId } : {}),
            }
          : {
              linkKind: "ROAD" as const,
              roadLabel: input.roadLabel ?? "",
              isPrimary: input.isPrimary,
              reason: input.reason,
              ...(input.supersedesLinkId ? { supersedesLinkId: input.supersedesLinkId } : {}),
            },
    });
    if (!outcome.ok) return { ok: false, error: looseLinkRefusalLabel(t, outcome.refusal) };

    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, message: t("field.looseCaptures.linked") };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    // A capture this caller cannot see is indistinguishable from one that does not exist, and the
    // message says the same for both (ADR-016).
    if (error instanceof NotFound) {
      return { ok: false, error: t("field.looseCaptures.notFound") };
    }
    if (error instanceof PermissionDenied) {
      return { ok: false, error: t("field.looseCaptures.readOnlyNote") };
    }
    if (error instanceof DomainError) return { ok: false, error: t("actions.noSurfaceAccess") };
    if (error instanceof z.ZodError) return { ok: false, error: t("actions.checkPayload") };
    throw error;
  }
}

/**
 * Undoing a destination somebody recorded by mistake.
 *
 * Same shape as the action above and the same thin layer: the permission, who may undo whose work
 * and whether the named link is still the live one are the use-case's decisions. Nothing is
 * deleted — the withdrawal is another row — so this action has no destructive path to guard.
 */
const withdrawalPayload = z
  .object({
    tenant: z.string(),
    project: z.string(),
    captureId: z.string(),
    linkId: z.string(),
    reason: z.string(),
  })
  .strict();

export async function withdrawLooseCaptureLinkAction(raw: unknown): Promise<LooseLinkActionResult> {
  const input = withdrawalPayload.parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    const outcome = await withdrawLooseCaptureLink(getDb(), access.ctx, {
      captureId: input.captureId,
      linkId: input.linkId,
      reason: input.reason,
    });
    if (!outcome.ok) return { ok: false, error: looseLinkRefusalLabel(t, outcome.refusal) };

    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, message: t("field.looseCaptures.withdrawn") };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof NotFound) {
      return { ok: false, error: t("field.looseCaptures.notFound") };
    }
    if (error instanceof PermissionDenied) {
      return { ok: false, error: t("field.looseCaptures.readOnlyNote") };
    }
    if (error instanceof DomainError) return { ok: false, error: t("actions.noSurfaceAccess") };
    if (error instanceof z.ZodError) return { ok: false, error: t("actions.checkPayload") };
    throw error;
  }
}
