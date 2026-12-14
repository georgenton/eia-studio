"use server";

import {
  applyCorridorIntake,
  planCorridorIntake,
  type CorridorIntakeInput,
  type CorridorIntakePlan,
  type CorridorIntakeResult,
} from "@eia/application";
import { CORRIDOR_INTAKE_STAGES, DomainError, PayloadRejected } from "@eia/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { getTranslator } from "@/lib/locale";
import { resolveSurfaceAccess } from "@/lib/surface-access";

/**
 * The staged cartography intake, from the browser (ADR-045).
 *
 * Thin, like every server action here: validate the payload, resolve the context, call the
 * use-case. **The authorization is the use-case's** — `requireCapability("gis.parcels")` and
 * `requirePermission("geometry.import")` — so a COORDINATOR, who holds `parcels.write` and not
 * `geometry.import`, is refused here even though the page they came from is theirs to read. The
 * screen also hides the form from them, and that hiding authorizes nothing.
 *
 * Two actions, because the product's own two steps are two decisions: **preview** writes nothing
 * and returns the plan, and **import** is handed the fingerprint of a plan a person read. The
 * fingerprint is recomputed inside the writing transaction, so a file edited between the two steps
 * is `STALE_OR_UNAPPROVED_PLAN` rather than a silent second import.
 */

export type GisIntakeActionResult =
  | { ok: true; plan: CorridorIntakePlan }
  | { ok: true; plan: CorridorIntakePlan; result: CorridorIntakeResult }
  | { ok: false; error: string };

const scope = z.object({ tenant: z.string(), project: z.string() });

/**
 * The delivery as the browser describes it.
 *
 * `strict()`, and the layers arrive as **parsed JSON** rather than as text this layer re-parses, so
 * there is one representation of the file on the wire and the use-case hashes exactly what it was
 * given.
 */
const deliverySchema = scope
  .extend({
    sourceLabel: z.string().min(1).max(200),
    sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
    receivedAt: z.string().min(4).max(40),
    sourceSrid: z.number().int().positive(),
    analysisSrid: z.number().int().positive(),
    parcelCodeField: z.string().min(1).max(60),
    condition: z.enum(["PRELIMINARY_DRAFT", "FINAL"]),
    stage: z.enum(CORRIDOR_INTAKE_STAGES),
    alignment: z.unknown().optional(),
    parcels: z.unknown().optional(),
    alignmentLabel: z.string().min(1).max(120).optional(),
    incorporateIntoAlignmentVersionLabel: z.string().min(1).max(200).optional(),
    declaredChainageOrigin: z.tuple([z.number().finite(), z.number().finite()]).optional(),
    identityConfirmedForNewPackage: z.boolean(),
    activate: z.boolean(),
  })
  .strict();

/** The payload minus the two fields that name the destination, which come from the context. */
function intakeInput(
  input: z.output<typeof deliverySchema>,
  tenantSlug: string,
  projectSlug: string,
): CorridorIntakeInput {
  const { tenant: _tenant, project: _project, ...delivery } = input;
  return { ...delivery, tenantSlug, projectSlug };
}

export async function previewCorridorDeliveryAction(raw: unknown): Promise<GisIntakeActionResult> {
  const t = await getTranslator();
  /*
   * `safeParse`, and before the translator rather than after. Until here the schema was applied
   * outside the `try`, so a blank date or a blank SHA-256 — two required fields of a long form —
   * left as an uncaught ZodError and the whole screen died with «A server error occurred». The same
   * error inside the `try` already had its message; it only never got there.
   */
  const parsedDelivery = deliverySchema.safeParse(raw);
  if (!parsedDelivery.success) return { ok: false, error: t("actions.checkPayload") };
  const input = parsedDelivery.data;
  const access = await resolveSurfaceAccess(input.tenant, input.project, "gis");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    const plan = await planCorridorIntake(
      getDb(),
      access.ctx,
      intakeInput(input, access.ctx.tenantSlug, input.project),
    );
    return { ok: true, plan };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: t("actions.checkPayload") };
    // A refusal from the use-case is operational text about the delivery, not a stack trace.
    if (error instanceof Error && error.message.startsWith("corridor intake")) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

export async function applyCorridorDeliveryAction(raw: unknown): Promise<GisIntakeActionResult> {
  const t = await getTranslator();
  // The same reason as above: a required field left blank is a reparo, not a crash.
  const parsed = deliverySchema
    .extend({ approvedPlanFingerprint: z.string().length(64) })
    .strict()
    .safeParse(raw);
  if (!parsed.success) return { ok: false, error: t("actions.checkPayload") };
  const { approvedPlanFingerprint, ...input } = parsed.data;
  const access = await resolveSurfaceAccess(input.tenant, input.project, "gis");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    const result = await applyCorridorIntake(
      getDb(),
      access.ctx,
      intakeInput(input, access.ctx.tenantSlug, input.project),
      approvedPlanFingerprint,
    );
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, plan: result.plan, result };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof Error && error.message.startsWith("corridor intake")) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}
