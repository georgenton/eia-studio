"use server";

import {
  completeVisit as completeVisitUseCase,
  loadFieldMediaLocation,
  saveSurveyDraft,
  startVisit as startVisitUseCase,
  submitSurveyInstance,
} from "@eia/application";
import { AnswerTypeMismatch, DomainError, PayloadRejected } from "@eia/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { getTranslator } from "@/lib/locale";

const noAccess = async () => (await getTranslator())("actions.noAssignmentAccess");

/** One line of copy, in the reader's language. Every message these actions return goes through it. */
async function translate(key: Parameters<Awaited<ReturnType<typeof getTranslator>>>[0]) {
  return (await getTranslator())(key);
}
import { resolveSurfaceAccess } from "@/lib/surface-access";

/**
 * FieldFlow server actions.
 *
 * Every one of them rebuilds the `RequestContext` from the session and the URL and re-runs the
 * capability and permission checks. Nothing a client sends is trusted: not the technician id, not
 * the project, not the assignment's ownership, not the survey version. The form does not even
 * carry those — the action re-resolves them — because a field the browser can edit is a field an
 * attacker can edit.
 *
 * They return a discriminated result rather than throwing across the boundary, so the form can
 * render an error beside the control that caused it instead of replacing the page with a stack
 * trace mid-visit.
 */
export type FieldActionResult =
  | { readonly ok: true; readonly message?: string; readonly redirectTo?: string }
  | { readonly ok: false; readonly error: string; readonly fieldErrors?: Record<string, string> };

/**
 * Deliberately not `.strict()`: this reads only the scope out of a payload that also carries the
 * action's own fields, each of which its own schema validates strictly. A strict schema here
 * rejected every mutation for "unrecognized keys".
 */
const scopeSchema = z.object({
  tenant: z.string().min(1).max(80),
  project: z.string().min(1).max(80),
});

/**
 * Resolve the caller for a FieldFlow mutation. The slugs come from the form because the action has
 * no URL of its own; they are looked up inside the caller's memberships, so a forged slug is
 * indistinguishable from one that does not exist.
 */
async function resolveFieldContext(raw: unknown) {
  const scope = scopeSchema.parse(raw);
  const access = await resolveSurfaceAccess(scope.tenant, scope.project, "field");
  if (access.kind !== "ok") return { access, scope } as const;
  return { access, scope } as const;
}

async function failureFor(error: unknown): Promise<FieldActionResult> {
  const t = await getTranslator();
  if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
  /*
   * A mismatched answer is named in the reader's language and by its question.
   *
   * `DomainError.message` below is English prose written for a log — *«INTEGER expects a whole
   * number, got 1.5»* — and a technician reading that learns nothing about which of forty
   * questions to look at (matrix defect D3). This one carries the code, so the sentence can.
   */
  if (error instanceof AnswerTypeMismatch) {
    return {
      ok: false,
      error: t("field.answerNotValid", { code: error.questionCode }),
      fieldErrors: { [error.questionCode]: t("field.issue.expected_number") },
    };
  }
  if (error instanceof DomainError) {
    return { ok: false, error: error.message };
  }
  if (error instanceof z.ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of error.issues) {
      const key = issue.path.join(".") || "form";
      fieldErrors[key] ??= issue.message;
    }
    return { ok: false, error: t("actions.checkForm"), fieldErrors };
  }
  // Anything else is a bug, not a user error; the reference id is what a log search needs.
  throw error;
}

/**
 * Where a photograph was taken, revealed one photograph at a time.
 *
 * It is an action rather than a column because `loadParcelMedia` deliberately returns *whether*
 * there is a point and never the point: a coordinate in a table is a coordinate in a screenshot,
 * and this one is a person's position at a moment. A reader who wants it asks for it, the reading
 * is audited, and the door is the one that already opens the photograph itself — the row-level
 * policy on `field_media`, which answers 404 for every reason it would refuse.
 */
export type MediaLocationResult =
  | {
      readonly ok: true;
      readonly latitude: number | null;
      readonly longitude: number | null;
      readonly accuracyM: number | null;
      readonly locatedAt: string | null;
      readonly capturedAt: string;
      readonly locationOutcome: string | null;
      readonly locationMocked: boolean | null;
      readonly locationSource: string | null;
    }
  | { readonly ok: false; readonly error: string };

export async function readMediaLocationAction(raw: unknown): Promise<MediaLocationResult> {
  const input = z
    .object({
      tenant: z.string(),
      project: z.string(),
      mediaId: z.string().uuid(),
    })
    .strict()
    .parse(raw);

  const { access } = await resolveFieldContext(input);
  if (access.kind !== "ok") return { ok: false, error: await noAccess() };

  try {
    const location = await loadFieldMediaLocation(getDb(), access.ctx, input.mediaId);
    return {
      ok: true,
      latitude: location.latitude,
      longitude: location.longitude,
      accuracyM: location.accuracyM,
      locatedAt: location.locatedAt,
      capturedAt: location.capturedAt,
      locationOutcome: location.locationOutcome,
      locationMocked: location.locationMocked,
      locationSource: location.locationSource,
    };
  } catch {
    /*
     * Every refusal is the same sentence. A caller editing identifiers must not be able to tell a
     * photograph of another project from one the policy excluded from one that does not exist.
     */
    return { ok: false, error: await noAccess() };
  }
}

export async function startVisitAction(raw: unknown): Promise<FieldActionResult> {
  const input = z
    .object({
      tenant: z.string(),
      project: z.string(),
      assignmentId: z.string().uuid(),
      locationOutcome: z.enum(["captured", "denied", "unavailable", "not_attempted"]),
      latitude: z.number().min(-90).max(90).nullable(),
      longitude: z.number().min(-180).max(180).nullable(),
      accuracyM: z.number().positive().nullable(),
      capturedAt: z.string().datetime().nullable(),
    })
    .strict()
    .parse(raw);

  const { access } = await resolveFieldContext(input);
  if (access.kind !== "ok") {
    return { ok: false, error: await noAccess() };
  }

  try {
    const hasPoint =
      input.locationOutcome === "captured" &&
      input.latitude !== null &&
      input.longitude !== null &&
      input.capturedAt !== null;

    await startVisitUseCase(
      getDb(),
      access.ctx,
      {
        assignmentId: input.assignmentId,
        locationOutcome: input.locationOutcome,
        location: hasPoint
          ? {
              latitude: input.latitude!,
              longitude: input.longitude!,
              accuracyM: input.accuracyM,
              capturedAt: new Date(input.capturedAt!),
            }
          : null,
      },
      // Este módulo es el formulario del navegador; el canal lo declara el servidor y no la
      // petición, para que una captura no pueda decir que vino de otro sitio.
      "NATIVE_WEB",
    );
  } catch (error) {
    return await failureFor(error);
  }

  revalidatePath(`/t/${input.tenant}/p/${input.project}/field`, "layout");
  return { ok: true };
}

const answerPayloadSchema = z.record(
  z.string().min(1).max(40),
  z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("text"), value: z.string().max(4000) }).strict(),
    z.object({ kind: z.literal("number"), value: z.number().finite() }).strict(),
    z.object({ kind: z.literal("boolean"), value: z.boolean() }).strict(),
    z.object({ kind: z.literal("date"), value: z.string() }).strict(),
    z.object({ kind: z.literal("option"), optionCode: z.string().max(40) }).strict(),
    z.object({ kind: z.literal("options"), optionCodes: z.array(z.string().max(40)) }).strict(),
    z.object({ kind: z.literal("blank") }).strict(),
  ]),
);

const answerActionSchema = z
  .object({
    tenant: z.string(),
    project: z.string(),
    assignmentId: z.string().uuid(),
    visitId: z.string().uuid().nullable(),
    answers: answerPayloadSchema,
    /**
     * What was literally typed into a question whose text could not be read as the question asks
     * (matrix defect D2). Bounded exactly as the use-case bounds it, and never an answer.
     */
    editTexts: z.record(z.string().min(1).max(60), z.string().max(200)).optional(),
  })
  .strict();

export async function saveDraftAction(raw: unknown): Promise<FieldActionResult> {
  const input = answerActionSchema.parse(raw);
  const { access } = await resolveFieldContext(input);
  if (access.kind !== "ok") {
    return { ok: false, error: await noAccess() };
  }

  let rejected: ReadonlyArray<string> = [];
  try {
    const saved = await saveSurveyDraft(
      getDb(),
      access.ctx,
      {
        assignmentId: input.assignmentId,
        visitId: input.visitId,
        answers: input.answers,
        ...(input.editTexts === undefined ? {} : { editTexts: input.editTexts }),
      },
      "NATIVE_WEB",
    );
    rejected = saved.rejectedQuestionCodes ?? [];
  } catch (error) {
    return await failureFor(error);
  }

  revalidatePath(
    `/t/${input.tenant}/p/${input.project}/field/assignments/${input.assignmentId}`,
    "page",
  );
  const t = await getTranslator();
  /*
   * A draft that dropped an answer says so, by question (matrix defect D3). Claiming «Borrador
   * guardado» over a save that stored thirty-nine of forty answers is the version of this defect
   * that a technician only discovers on the next reopen.
   */
  return {
    ok: true,
    message:
      rejected.length === 0
        ? t("field.draftSaved")
        : t("field.draftSavedWithRejected", {
            count: rejected.length,
            codes: rejected.join(", "),
          }),
  };
}

export async function submitSurveyAction(raw: unknown): Promise<FieldActionResult> {
  const input = answerActionSchema.parse(raw);
  const { access } = await resolveFieldContext(input);
  if (access.kind !== "ok") {
    return { ok: false, error: await noAccess() };
  }

  try {
    const result = await submitSurveyInstance(
      getDb(),
      access.ctx,
      { assignmentId: input.assignmentId, visitId: input.visitId, answers: input.answers },
      "NATIVE_WEB",
    );
    revalidatePath(`/t/${input.tenant}/p/${input.project}/field`, "layout");
    return {
      ok: true,
      // A retried submit is not an error: the caller's intent is already true.
      message: result.alreadySubmitted
        ? await translate("field.sheetAlreadySent")
        : await translate("field.sheetSent"),
    };
  } catch (error) {
    return await failureFor(error);
  }
}

export async function completeVisitAction(raw: unknown): Promise<FieldActionResult> {
  const input = z
    .object({
      tenant: z.string(),
      project: z.string(),
      visitId: z.string().uuid(),
    })
    .strict()
    .parse(raw);

  const { access } = await resolveFieldContext(input);
  if (access.kind !== "ok") {
    return { ok: false, error: await translate("actions.noVisitAccess") };
  }

  try {
    await completeVisitUseCase(getDb(), access.ctx, input.visitId);
  } catch (error) {
    return await failureFor(error);
  }
  revalidatePath(`/t/${input.tenant}/p/${input.project}/field`, "layout");
  return { ok: true };
}
