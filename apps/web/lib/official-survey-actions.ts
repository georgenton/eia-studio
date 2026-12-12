"use server";

import {
  applyOfficialSurveyImport,
  OfficialSurveyApprovalStale,
  OfficialSurveyRunBlocked,
  planOfficialSurveyImport,
  type OfficialSurveyImportResult,
} from "@eia/application";
import { DomainError, PayloadRejected } from "@eia/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { getTranslator } from "@/lib/locale";
import { resolveSurfaceAccess } from "@/lib/surface-access";

/**
 * Loading the three delivered questionnaires from *Preparar proyecto › Formularios* (ADR-048).
 *
 * Thin, like every action here: validate, resolve the context, call the use-case. Both permissions
 * — `field.instruments.author` to preview, and `field.instruments.publish` as well to apply — are
 * the use-case's, so this layer decides nothing about who may do what.
 *
 * The specification arrives as **text** rather than as an object, for two reasons. It is a file the
 * operator chose, so the browser has a string and nothing else; and parsing it here means a
 * malformed delivery is a message about the file rather than a rejected server action with no
 * explanation. The text is never stored: what ends up in the database is the questionnaire.
 */

export type OfficialSurveyActionResult =
  { ok: true; result: OfficialSurveyImportResult } | { ok: false; error: string };

const scope = z.object({ tenant: z.string(), project: z.string() });

/**
 * At most two megabytes of specification.
 *
 * The three delivered sheets come to about ninety kilobytes; the bound exists so a mistaken file —
 * a photograph, an archive, a database dump — is refused by size before anything tries to parse it
 * as the delivery.
 */
const MAX_SPECIFICATION_BYTES = 2_000_000;

const payload = scope.extend({
  specification: z.string().min(2).max(MAX_SPECIFICATION_BYTES),
  /** `null` is the delivery's three, in the delivery's own order. */
  documents: z.array(z.string().min(1)).nullable(),
});

function parseSpecification(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function run(
  raw: unknown,
  mode: "plan" | "apply",
  extra: { approvedFingerprint?: string; newVersion?: boolean } = {},
): Promise<OfficialSurveyActionResult> {
  const input =
    mode === "plan"
      ? payload.strict().parse(raw)
      : payload
          .extend({ approvedFingerprint: z.string().length(64), newVersion: z.boolean() })
          .strict()
          .parse(raw);

  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "intake");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };

  const specification = parseSpecification(input.specification);
  if (specification === undefined || specification === null || typeof specification !== "object") {
    return { ok: false, error: t("officialSurveys.notJson") };
  }

  const request = {
    specification: specification as never,
    documents: input.documents === null ? ("all" as const) : input.documents,
  };

  try {
    const result =
      mode === "plan"
        ? await planOfficialSurveyImport(getDb(), access.ctx, request)
        : await applyOfficialSurveyImport(getDb(), access.ctx, {
            ...request,
            approvedFingerprint: extra.approvedFingerprint ?? "",
            newVersion: extra.newVersion ?? false,
          });
    if (mode === "apply") {
      revalidatePath(`/t/${input.tenant}/p/${input.project}`, "layout");
    }
    return { ok: true, result };
  } catch (error) {
    /*
     * The two refusals a person can actually meet are said in their language. Everything else is a
     * domain message in English, which is a leak this file cannot fix on its own (TD-170).
     */
    if (error instanceof OfficialSurveyApprovalStale) {
      return { ok: false, error: t("officialSurveys.approvalStale") };
    }
    if (error instanceof OfficialSurveyRunBlocked) {
      return { ok: false, error: t("officialSurveys.runBlocked") };
    }
    if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
    if (error instanceof DomainError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: t("actions.checkPayload") };
    throw error;
  }
}

/** What loading this delivery would do. Writes nothing. */
export async function planOfficialSurveysAction(raw: unknown): Promise<OfficialSurveyActionResult> {
  return run(raw, "plan");
}

/**
 * Write it, and only with the fingerprint the preview showed.
 *
 * A specification edited between the preview and the click produces a different fingerprint and a
 * refusal, rather than publishing a questionnaire nobody read.
 */
export async function applyOfficialSurveysAction(
  raw: unknown,
): Promise<OfficialSurveyActionResult> {
  const parsed = z
    .object({ approvedFingerprint: z.string().length(64), newVersion: z.boolean() })
    .passthrough()
    .parse(raw);
  return run(raw, "apply", {
    approvedFingerprint: parsed.approvedFingerprint,
    newVersion: parsed.newVersion,
  });
}
