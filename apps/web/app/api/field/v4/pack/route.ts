import { buildWorkPack } from "@eia/application";
import {
  DomainError,
  FeatureDisabled,
  NotFound,
  PermissionDenied,
  PairRulesUpdateRequired,
  QuestionRulesUpdateRequired,
} from "@eia/domain";
import { createTranslator } from "@eia/i18n";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { authorizeMobileRequest, DENIED, UNAUTHENTICATED } from "@/lib/field-api";

export const dynamic = "force-dynamic";

/**
 * `POST /api/field/v4/pack` — everything a technician needs in one project, with no network.
 *
 * The difference from v3 that justifies the version: `surveyWork` may be **null**. A project
 * whose campaign closed, with five invitations still to deliver, produces a valid pack here and
 * produced `no_active_campaign` there.
 */
const requestSchema = z
  .object({
    tenantSlug: z.string().min(1).max(80),
    projectSlug: z.string().min(1).max(80),
    /**
     * What this application understands (ADR-041).
     *
     * Optional, and absent from every installed build: those parse the pack strictly and must go
     * on receiving exactly the shape they already read. A client that asks for `controls` gets the
     * question controls and the catalogues; one that does not, does not.
     */
    supports: z
      .object({
        controls: z.boolean().optional(),
        /** This client enforces exclusive choices and locks inactive fields when declared. */
        questionRules: z.boolean().optional(),
        /** This client knows that two questions are answered together or not at all. */
        pairRules: z.boolean().optional(),
        /** This client can read more than one current instrument (migration 0065). */
        multiInstrument: z.boolean().optional(),
        /** This client can answer a questionnaire with no assignment behind it (0066). */
        looseCapture: z.boolean().optional(),
        /** This client can read which base these rows came from, and act on it (TD-166). */
        dataGeneration: z.boolean().optional(),
        /** This client can read what regime this project's captures are (TD-189). */
        captureRegime: z.boolean().optional(),
        /** This client can read the owner the cartography names for a parcel (ADR-064). */
        ownerReference: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const auth = await authorizeMobileRequest(
    request,
    parsed.data.tenantSlug,
    parsed.data.projectSlug,
  );
  if (auth.kind === "unauthenticated") return UNAUTHENTICATED;
  if (auth.kind === "denied") return DENIED;

  try {
    const result = await buildWorkPack(getDb(), auth.ctx, {
      sessionExpiresAt: auth.sessionExpiresAt,
      technician: { email: auth.user.email, name: auth.user.name },
      supports: parsed.data.supports ?? {},
    });
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof QuestionRulesUpdateRequired || error instanceof PairRulesUpdateRequired) {
      // Old clients already display a non-2xx response body. No new success-response shape is
      // introduced, and a refused download cannot replace the pack or pending work on the phone.
      return new NextResponse(createTranslator("es-EC")("mobile.questionRulesUpdateRequired"), {
        status: 426,
        headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
      });
    }
    if (error instanceof FeatureDisabled || error instanceof NotFound) return DENIED;
    if (error instanceof PermissionDenied) return DENIED;
    if (error instanceof DomainError) {
      return NextResponse.json({ error: "refused", message: error.message }, { status: 409 });
    }
    throw error;
  }
}
