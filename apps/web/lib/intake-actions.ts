"use server";

import {
  activateProject,
  addProjectMembership,
  changeProjectMembershipRole,
  updateProjectIntake,
} from "@eia/application";
import { DomainError, PayloadRejected } from "@eia/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { storageReadiness } from "@/lib/storage";
import { getTranslator } from "@/lib/locale";
import { resolveSurfaceAccess } from "@/lib/surface-access";

export type IntakeActionResult =
  { ok: true; message: string } | { ok: false; error: string; blocked?: ReadonlyArray<string> };

const scope = z.object({ tenant: z.string(), project: z.string() });

/**
 * Save the project's own identity and its settings.
 *
 * Thin, like every server action here: validate, resolve the context, call the use-case. The
 * permission check is the use-case's (`project.intake.write`) — this layer never decides who may
 * do anything, it only refuses to call with a context it could not build.
 */
export async function saveProjectIntakeAction(raw: unknown): Promise<IntakeActionResult> {
  const input = scope
    .extend({
      name: z.string(),
      officialTitle: z.string().nullable(),
      programmeReference: z.string().nullable(),
      locationLabel: z.string().nullable(),
      offlineMode: z.string(),
    })
    .strict()
    .parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "intake");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    await updateProjectIntake(getDb(), access.ctx, {
      name: input.name,
      officialTitle: input.officialTitle,
      programmeReference: input.programmeReference,
      locationLabel: input.locationLabel,
      offlineMode: input.offlineMode,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, message: t("intake.saved") };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: t("actions.checkPayload") };
    throw error;
  }
}

/**
 * Move the project out of planning.
 *
 * The readiness report is recomputed inside the use-case, so the decision rests on the server's
 * picture of the project rather than on whatever the browser last rendered.
 */
export async function activateProjectAction(raw: unknown): Promise<IntakeActionResult> {
  const input = scope.strict().parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "intake");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    const result = await activateProject(getDb(), access.ctx, storageReadiness());
    if (result.blocked.length > 0) {
      return { ok: false, error: t("intake.activationBlocked"), blocked: result.blocked };
    }
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return {
      ok: true,
      message: result.lifecycle === "field" ? t("intake.activated") : t("intake.alreadyActive"),
    };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    throw error;
  }
}

/**
 * Put somebody on this project, with a role.
 *
 * The one write this surface makes that is not about the project's own data, and the reason it
 * exists at all: until it did, a project created in *Nuevo proyecto* could not be staffed anywhere
 * in the product. `addProjectMembership` has always been there, permission-checked and tested —
 * it simply had no caller (TD-111).
 *
 * Thin, like the others: validate, resolve the context, call the use-case. The check that matters
 * is the use-case's `project.members.manage`, which a `PROJECT_DATA_MANAGER` does not hold.
 */
export async function assignProjectMemberAction(raw: unknown): Promise<IntakeActionResult> {
  const input = scope
    .extend({ tenantMembershipId: z.uuid(), role: z.string() })
    .strict()
    .parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "intake");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    await addProjectMembership(getDb(), access.ctx, {
      tenantMembershipId: input.tenantMembershipId,
      role: input.role,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, message: t("intake.teamAdded") };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: t("actions.checkPayload") };
    throw error;
  }
}

/**
 * Corregir el papel de alguien que ya está en el proyecto.
 *
 * Existe porque hasta ahora no existía: `addProjectMembership` sólo inserta, el índice único
 * impide una segunda fila para la misma persona, y un papel tecleado una vez no se podía cambiar
 * desde el producto. La diferencia con asignar es ninguna en cuanto a permiso —decidir quién hace
 * qué es el mismo acto— y una en cuanto a sujeto: **nadie se cambia a sí mismo**, lo que el
 * caso de uso rechaza y esta acción traduce a un mensaje.
 */
export async function changeProjectMemberRoleAction(raw: unknown): Promise<IntakeActionResult> {
  const input = scope.extend({ membershipId: z.uuid(), role: z.string() }).strict().parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "intake");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    await changeProjectMembershipRole(getDb(), access.ctx, {
      membershipId: input.membershipId,
      role: input.role,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, message: t("intake.teamRoleChanged") };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: t("actions.checkPayload") };
    throw error;
  }
}
