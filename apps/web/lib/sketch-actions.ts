"use server";

import {
  createUploadIntent,
  declareFieldMedia,
  finalizeUpload,
  type MemoryStorage,
} from "@eia/application";
import { DomainError, PayloadRejected } from "@eia/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { getTranslator } from "@/lib/locale";
import { getStorage } from "@/lib/storage";
import { resolveSurfaceAccess } from "@/lib/surface-access";

/**
 * Adjuntar el croquis del predio desde el navegador, en los mismos tres pasos que un documento.
 *
 * Los bytes **no** pasan por el servidor: el navegador pide una intención, hace el PUT contra el
 * proveedor y después pide finalizar, que comprueba contra el proveedor y no contra la palabra del
 * navegador (ADR-031). Lo único que este archivo hace es resolver un contexto y traducir un error;
 * cada decisión — el permiso, el formato, la clave, el techo de tamaño, los bytes mágicos, el hash,
 * y que un croquis nombre su ficha — vive en los casos de uso de `@eia/application`, que son los
 * mismos que llama el teléfono.
 *
 * `source` es `gallery` o `file` y **nunca** `camera`: un navegador de escritorio no toma la
 * fotografía, la elige. Decirlo importa porque la base impone que sólo una captura de cámara lleve
 * posición, y porque quien lea el expediente después no estuvo ahí.
 */
const scope = z.object({ tenant: z.string(), project: z.string() });

export type SketchIntentResult =
  | {
      ok: true;
      intentId: string;
      url: string;
      method: string;
      headers: Record<string, string>;
      objectKey: string;
      viaServer: boolean;
    }
  | { ok: false; error: string };

export async function requestSketchUploadAction(raw: unknown): Promise<SketchIntentResult> {
  const input = scope
    .extend({ filename: z.string(), mimeType: z.string(), sizeBytes: z.number() })
    .strict()
    .parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  const storage = getStorage();
  if (!storage) return { ok: false, error: t("documents.storageUnavailable") };

  try {
    const intent = await createUploadIntent(getDb(), access.ctx, storage, {
      namespace: "field-media",
      filename: input.filename,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
    });
    return {
      ok: true,
      intentId: intent.intentId,
      url: intent.url,
      method: intent.method,
      headers: { ...intent.headers },
      objectKey: intent.key,
      viaServer: intent.url.startsWith("memory://"),
    };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    throw error;
  }
}

export type SketchResult = { ok: true; mediaId: string } | { ok: false; error: string };

export async function attachSketchAction(raw: unknown): Promise<SketchResult> {
  const input = scope
    .extend({
      intentId: z.string(),
      objectKey: z.string(),
      assignmentId: z.string(),
      visitId: z.string(),
      surveyInstanceId: z.string(),
      section: z.string(),
      localId: z.string(),
      source: z.enum(["gallery", "file"]),
      note: z.string().max(300).nullable(),
    })
    .strict()
    .parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  const storage = getStorage();
  if (!storage) return { ok: false, error: t("documents.storageUnavailable") };

  try {
    const stored = await finalizeUpload(getDb(), access.ctx, storage as MemoryStorage, {
      intentId: input.intentId,
      objectKey: input.objectKey,
    });
    const declared = await declareFieldMedia(getDb(), access.ctx, {
      assignmentId: input.assignmentId,
      visitId: input.visitId,
      localId: input.localId,
      storedObjectId: stored.storedObjectId,
      kind: "sketch",
      capturedAt: new Date().toISOString(),
      note: input.note,
      /*
       * Sin posición, y no por falta de permiso del navegador: un archivo elegido no se tomó aquí.
       * `locationOutcome: "not_attempted"` dice exactamente eso — no se intentó — en lugar de
       * dejar un silencio que después se leería como *no se pudo*.
       */
      location: null,
      locationOutcome: "not_attempted" as const,
      surveyInstanceId: input.surveyInstanceId,
      section: input.section,
      source: input.source,
    });
    revalidatePath(`/t/${input.tenant}/p/${input.project}/field`);
    return { ok: true, mediaId: declared.mediaId };
  } catch (error) {
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    throw error;
  }
}
