"use server";

import { decideTemporaryParcel } from "@eia/application";
import { DomainError, NotFound, PayloadRejected, PermissionDenied } from "@eia/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { temporaryParcelRefusalLabel } from "@/lib/labels";
import { getTranslator } from "@/lib/locale";
import { resolveSurfaceAccess } from "@/lib/surface-access";

/**
 * Settling what a parcel the cartography does not have turns out to be (migración 0073).
 *
 * Thin, like every server action here: validate the scope, resolve the context, call the use-case.
 * The permission, the mandatory justification and the rules — a match must name a parcel of this
 * project, and no other decision may name one — are the use-case's and the domain's.
 *
 * **No coordinate is accepted**, which is how "a GPS suggestion never decides the link" is
 * enforced rather than promised: there is nowhere in this payload to put one.
 */
export type TemporaryParcelActionResult =
  { ok: true; message: string } | { ok: false; error: string };

const payload = z
  .object({
    tenant: z.string(),
    project: z.string(),
    temporaryParcelId: z.string(),
    decision: z.enum(["MATCHES_EXISTING_PARCEL", "AWAITS_NEW_CARTOGRAPHY", "DISMISSED"]),
    parcelId: z.string().nullable(),
    justification: z.string(),
  })
  .strict();

export async function decideTemporaryParcelAction(
  raw: unknown,
): Promise<TemporaryParcelActionResult> {
  const input = payload.parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "gis");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    const outcome = await decideTemporaryParcel(getDb(), access.ctx, {
      temporaryParcelId: input.temporaryParcelId,
      decision: input.decision,
      parcelId: input.decision === "MATCHES_EXISTING_PARCEL" ? input.parcelId : null,
      justification: input.justification,
    });
    if (!outcome.ok) return { ok: false, error: temporaryParcelRefusalLabel(t, outcome.refusal) };

    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return {
      ok: true,
      message:
        outcome.relinkedCaptures > 0
          ? t("field.temporaryParcels.decidedAndRelinked", { count: outcome.relinkedCaptures })
          : t("field.temporaryParcels.decided"),
    };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    // A placeholder this caller cannot see is indistinguishable from one that does not exist
    // (ADR-016), and a project with no cartography reads the same as one that refused.
    if (error instanceof NotFound) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof PermissionDenied) {
      return { ok: false, error: t("field.temporaryParcels.readOnlyNote") };
    }
    if (error instanceof DomainError) return { ok: false, error: t("actions.noSurfaceAccess") };
    if (error instanceof z.ZodError) return { ok: false, error: t("actions.checkPayload") };
    throw error;
  }
}
