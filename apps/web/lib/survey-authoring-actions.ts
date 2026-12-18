"use server";

import {
  createSurveyDraft,
  createSurveyTemplate,
  publishSurveyVersion,
  renameOpenCampaignsOfTemplate,
  renameSurveyTemplate,
  saveSurveyDefinition,
} from "@eia/application";
import { authoredDefinitionSchema, DomainError, PayloadRejected } from "@eia/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { getTranslator } from "@/lib/locale";
import { resolveSurfaceAccess } from "@/lib/surface-access";

/**
 * Writing a questionnaire, from the browser (ADR-037).
 *
 * Thin, like every server action in this application: validate the payload, resolve the context,
 * call the use-case. Neither the permission nor the draft/published distinction is decided here —
 * both are the use-case's, and the database's underneath it.
 */
export type AuthoringActionResult =
  { ok: true; message: string; versionId?: string } | { ok: false; error: string };

const scope = z.object({ tenant: z.string(), project: z.string() });

export async function createSurveyTemplateAction(raw: unknown): Promise<AuthoringActionResult> {
  const input = scope
    .extend({
      key: z.string(),
      name: z.string(),
      description: z.string().nullable(),
    })
    .strict()
    .parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "intake");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    const created = await createSurveyTemplate(getDb(), access.ctx, {
      key: input.key,
      name: input.name,
      description: input.description,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, message: t("authoring.created"), versionId: created.versionId };
  } catch (error) {
    return await failure(error, t("actions.checkPayload"));
  }
}

export async function createSurveyDraftAction(raw: unknown): Promise<AuthoringActionResult> {
  const input = scope
    .extend({ templateId: z.string(), copyFromVersionId: z.string().nullable() })
    .strict()
    .parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "intake");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    const created = await createSurveyDraft(getDb(), access.ctx, {
      templateId: input.templateId,
      copyFromVersionId: input.copyFromVersionId,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return {
      ok: true,
      message: t("authoring.draftOpened", { version: created.versionLabel }),
      versionId: created.versionId,
    };
  } catch (error) {
    return await failure(error, t("actions.checkPayload"));
  }
}

export async function saveSurveyDefinitionAction(raw: unknown): Promise<AuthoringActionResult> {
  /*
   * The domain's own schema, reused rather than restated. A second description of what a
   * questionnaire is would be a second thing to keep in step with the first, and the boundary
   * this action guards is the *context*, not the shape.
   */
  const input = scope
    .extend({ versionId: z.string(), definition: authoredDefinitionSchema })
    .strict()
    .parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "intake");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    await saveSurveyDefinition(getDb(), access.ctx, {
      versionId: input.versionId,
      definition: input.definition,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, message: t("intake.saved") };
  } catch (error) {
    return await failure(error, t("actions.checkPayload"));
  }
}

export async function publishSurveyVersionAction(raw: unknown): Promise<AuthoringActionResult> {
  const input = scope.extend({ versionId: z.string() }).strict().parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "intake");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    const published = await publishSurveyVersion(getDb(), access.ctx, {
      versionId: input.versionId,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return { ok: true, message: t("authoring.published", { version: published.versionLabel }) };
  } catch (error) {
    return await failure(error, t("actions.checkPayload"));
  }
}

async function failure(error: unknown, fallback: string): Promise<AuthoringActionResult> {
  const t = await getTranslator();
  if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
  if (error instanceof DomainError) return { ok: false, error: error.message };
  if (error instanceof z.ZodError) return { ok: false, error: fallback };
  throw error;
}

/**
 * Poner al día el título operativo de un instrumento.
 *
 * ## Por qué esto es una pantalla y no sólo una orden de consola
 *
 * El título se corrige hoy por el importe oficial, y el importe **se niega a correr contra
 * producción** —por `APP_ENV`, dos veces, a propósito: un cuestionario de producción lo publica una
 * persona en el producto—. Esa negativa es un control y no se rodea; lo que faltaba era la puerta
 * del producto. El 17 dic 2026 coordinación pidió retirar «/ ADQUISICIÓN DE TIERRAS» del título
 * operativo, y en producción no había dónde hacerlo.
 *
 * ## Qué cambia y qué no
 *
 * El nombre **no está** en la definición, ni en su hash, ni en el Paquete de Campo, igual que
 * `delivery_ordinal` no lo está (ADR-049): se pone al día sobre una versión ya publicada y
 * congelada sin tocar una sola pregunta, una opción, un denominador ni una respuesta. Se renombra la
 * plantilla y, con ella, las campañas **sin cerrar** que la reparten, que es el segundo sitio donde
 * vive el mismo título y el que cuatro pantallas de la web leen. Una campaña cerrada conserva el
 * nombre con el que cerró.
 *
 * **No sustituye una campaña ni la mueve de versión.** Adoptar una versión corregida es otra cosa, y
 * es una decisión de coordinación.
 *
 * El documento entregado sigue imprimiendo su propio título; esto es el nombre con el que el
 * producto lo llama.
 */
export async function renameSurveyTemplateAction(raw: unknown): Promise<AuthoringActionResult> {
  const input = scope.extend({ templateId: z.string(), name: z.string() }).strict().parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "intake");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  try {
    const outcome = await renameSurveyTemplate(getDb(), access.ctx, {
      templateId: input.templateId,
      name: input.name,
    });
    const campaigns = await renameOpenCampaignsOfTemplate(getDb(), access.ctx, {
      templateId: input.templateId,
      name: input.name,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    return {
      ok: true,
      message:
        outcome === "renamed" || campaigns > 0 ? t("authoring.renamed") : t("authoring.renameSame"),
    };
  } catch (error) {
    return await failure(error, t("actions.checkPayload"));
  }
}
