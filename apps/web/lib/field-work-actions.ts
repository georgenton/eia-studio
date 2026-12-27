"use server";

import {
  activateCampaign,
  assignParcelToTechnician,
  closeCampaign,
  createSurveyCampaign,
  createSocializationEvent,
  generateInvitations,
  reassignInvitation,
  reassignParcelResponsible,
  releaseParcelResponsible,
  restoreInstrument,
  retireInstrument,
  transitionSocializationEvent,
  updateSocializationEvent,
} from "@eia/application";
import { CAPTURE_REGIMES, CampaignNotActivatable, DomainError, PayloadRejected } from "@eia/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDb } from "@/lib/db";
import { regimeLabel } from "@/lib/labels";
import { getTranslator, type Translator } from "@/lib/locale";
import { resolveSurfaceAccess } from "@/lib/surface-access";

/**
 * Deciding who goes where, and convening the people a road runs past.
 *
 * Thin by design (ARCHITECTURE §3): validate, resolve the context, call the use-case. No
 * authorization decision is taken here — `resolveSurfaceAccess` answers 404 for a project the
 * caller cannot see, and each use-case requires its own permission underneath.
 */
const scope = z.object({ tenant: z.string().min(1), project: z.string().min(1) });

export type FieldWorkResult = { ok: true; message: string } | { ok: false; error: string };

/**
 * A refusal a person should read, as opposed to one that is this product's own fault.
 *
 * A `DomainError`'s message is developer-facing English: it belongs in logs and tests, not on a
 * Spanish screen (ADR-025). Where the domain offers a code, the reader gets the catalogue's
 * sentence instead. Everything else still falls back to the message, which is honest about being
 * the best this surface currently has, and is the next thing worth narrowing.
 */
const CAMPAIGN_NOT_ACTIVATABLE_MESSAGES = {
  CLOSED: "actions.campaignNotActivatableClosed",
  SURVEY_VERSION_NOT_PUBLISHED: "actions.campaignNotActivatableVersionNotPublished",
  NO_ASSIGNMENTS: "actions.campaignNotActivatableNoAssignments",
  ANOTHER_ACTIVE_FOR_INSTRUMENT: "actions.campaignNotActivatableSameInstrument",
} as const;

function toResult(error: unknown, t: Translator): FieldWorkResult | null {
  if (error instanceof CampaignNotActivatable) {
    return { ok: false, error: t(CAMPAIGN_NOT_ACTIVATABLE_MESSAGES[error.reasonCode]) };
  }
  if (error instanceof PayloadRejected) return { ok: false, error: t("actions.checkPayload") };
  if (error instanceof DomainError) return { ok: false, error: error.message };
  return null;
}

function revalidateField(tenant: string, project: string): void {
  revalidatePath(`/t/${tenant}/p/${project}/field`, "layout");
}

/**
 * Opening the operation, and then deciding it is the current one.
 *
 * Two actions rather than one, because they are two decisions: a draft can be looked at, have
 * parcels assigned to it and be abandoned; activating is the moment a technician's phone starts
 * downloading it. The use-cases underneath hold every rule — a published questionnaire, at least
 * one assignment, a channel the offline policy permits, and only one active campaign per project.
 */
export async function createCampaignAction(raw: unknown): Promise<FieldWorkResult> {
  const input = scope
    .extend({
      name: z.string().trim().min(3).max(120),
      surveyVersionId: z.uuid(),
      captureChannel: z.enum(["NATIVE_WEB", "EIA_FIELD_MOBILE"]),
      startsOn: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable()
        .default(null),
      targetOn: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable()
        .default(null),
    })
    .strict()
    .parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };
  try {
    const created = await createSurveyCampaign(getDb(), access.ctx, {
      name: input.name,
      surveyVersionId: input.surveyVersionId,
      captureChannel: input.captureChannel,
      startsOn: input.startsOn,
      targetOn: input.targetOn,
    });
    revalidateField(input.tenant, input.project);
    return {
      ok: true,
      message: created.reused ? t("field.campaign.alreadyOpen") : t("field.campaign.created"),
    };
  } catch (error) {
    return toResult(error, t) ?? throwIt(error);
  }
}

/**
 * Ending the operation, from the page that shows it.
 *
 * `closeCampaign` has existed since ADR-026 and had no caller on the web: a campaign could be
 * opened and activated from the product and only ever closed by the demonstration seeder or by
 * `supersedeOtherCampaigns`, which is a different act with a different scope. Adopting a corrected
 * questionnaire needs exactly this one — close what ran, activate its successor — so the surface
 * that shows a campaign now offers it, behind the permission the use-case already requires.
 *
 * No confirmation is taken here: the component states the consequences and asks, and this runs
 * once the person has answered. The use-case refuses a campaign that is not closable, and the
 * refusal arrives as its own sentence.
 */
export async function closeCampaignAction(raw: unknown): Promise<FieldWorkResult> {
  const input = scope.extend({ campaignId: z.uuid() }).strict().parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };
  try {
    await closeCampaign(getDb(), access.ctx, input.campaignId);
    revalidateField(input.tenant, input.project);
    return { ok: true, message: t("field.campaign.closed") };
  } catch (error) {
    return toResult(error, t) ?? throwIt(error);
  }
}

/**
 * Taking a delivered instrument out of the operation, and putting it back.
 *
 * Beside the campaign actions because the page that shows the campaigns is where somebody decides
 * what the operation consists of — but it is a different and stronger act: closing a campaign ends
 * a round of work, and this stops the questionnaire being asked at all. The use-case closes
 * whatever campaigns are still open on the way, requires `field.instruments.publish`, and demands a
 * reason in somebody's own words.
 */
export async function retireInstrumentAction(raw: unknown): Promise<FieldWorkResult> {
  const input = scope
    .extend({ templateId: z.uuid(), reason: z.string().trim().min(1).max(500) })
    .strict()
    .parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };
  try {
    const retired = await retireInstrument(getDb(), access.ctx, {
      templateId: input.templateId,
      reason: input.reason,
    });
    revalidateField(input.tenant, input.project);
    revalidatePath(`/t/${input.tenant}/p/${input.project}/prepare`, "layout");
    return {
      ok: true,
      message: t("field.instrument.retired", {
        name: retired.templateName,
        campaigns: String(retired.closedCampaigns.length),
      }),
    };
  } catch (error) {
    return toResult(error, t) ?? throwIt(error);
  }
}

export async function restoreInstrumentAction(raw: unknown): Promise<FieldWorkResult> {
  const input = scope.extend({ templateId: z.uuid() }).strict().parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };
  try {
    const restored = await restoreInstrument(getDb(), access.ctx, {
      templateId: input.templateId,
    });
    revalidateField(input.tenant, input.project);
    revalidatePath(`/t/${input.tenant}/p/${input.project}/prepare`, "layout");
    return { ok: true, message: t("field.instrument.restored", { name: restored.templateName }) };
  } catch (error) {
    return toResult(error, t) ?? throwIt(error);
  }
}

export async function activateCampaignAction(raw: unknown): Promise<FieldWorkResult> {
  const input = scope.extend({ campaignId: z.uuid() }).strict().parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };
  try {
    await activateCampaign(getDb(), access.ctx, input.campaignId);
    revalidateField(input.tenant, input.project);
    return { ok: true, message: t("field.campaign.activated") };
  } catch (error) {
    return toResult(error, t) ?? throwIt(error);
  }
}

/*
 * *Asignar un predio a una campaña* and *Cambiar el técnico de una asignación* used to be two
 * server actions of their own, behind the per-campaign board. Both are gone, and the board with
 * them (ADR-046): one parcel is one decision, so the product offers one act for handing it over
 * (`assignTechnicianAction`) and one for moving it (`changeParcelResponsibleAction`).
 *
 * The use-cases underneath still exist and still refuse what they must — `assignParcel` refuses an
 * assignment that would leave a parcel partially assigned, `reassignAssignment` refuses moving one
 * sheet of a parcel that has several — because removing a surface is not authorization
 * (invariant 2) and both are reachable from a test and from any future caller.
 */

const eventFields = {
  title: z.string().min(3).max(200),
  purpose: z.string().max(1000).nullable(),
  startsAt: z.string().min(1).max(40),
  timezone: z.string().min(3).max(60),
  locationLabel: z.string().min(3).max(300),
};

export async function createEventAction(raw: unknown): Promise<FieldWorkResult> {
  const input = scope.extend(eventFields).strict().parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };
  try {
    await createSocializationEvent(getDb(), access.ctx, {
      title: input.title,
      purpose: input.purpose === null || input.purpose.trim() === "" ? null : input.purpose,
      startsAt: new Date(input.startsAt),
      timezone: input.timezone,
      locationLabel: input.locationLabel,
    });
    revalidateField(input.tenant, input.project);
    return { ok: true, message: t("field.socializations.created") };
  } catch (error) {
    return toResult(error, t) ?? throwIt(error);
  }
}

export async function updateEventAction(raw: unknown): Promise<FieldWorkResult> {
  const input = scope
    .extend({ eventId: z.uuid(), ...eventFields })
    .strict()
    .parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };
  try {
    await updateSocializationEvent(getDb(), access.ctx, {
      eventId: input.eventId,
      title: input.title,
      purpose: input.purpose === null || input.purpose.trim() === "" ? null : input.purpose,
      startsAt: new Date(input.startsAt),
      timezone: input.timezone,
      locationLabel: input.locationLabel,
    });
    revalidateField(input.tenant, input.project);
    return { ok: true, message: t("field.socializations.saved") };
  } catch (error) {
    return toResult(error, t) ?? throwIt(error);
  }
}

export async function transitionEventAction(raw: unknown): Promise<FieldWorkResult> {
  const input = scope
    .extend({
      eventId: z.uuid(),
      to: z.enum(["SCHEDULED", "CANCELLED", "COMPLETED"]),
      reason: z.string().max(400).nullable(),
    })
    .strict()
    .parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };
  try {
    await transitionSocializationEvent(getDb(), access.ctx, {
      eventId: input.eventId,
      to: input.to,
      reason: input.reason === null || input.reason.trim() === "" ? null : input.reason,
    });
    revalidateField(input.tenant, input.project);
    return {
      ok: true,
      message:
        input.to === "CANCELLED"
          ? t("field.socializations.cancelled")
          : t("field.socializations.saved"),
    };
  } catch (error) {
    return toResult(error, t) ?? throwIt(error);
  }
}

export async function generateInvitationsAction(raw: unknown): Promise<FieldWorkResult> {
  const input = scope
    .extend({
      eventId: z.uuid(),
      parcels: z
        .array(
          z
            .object({
              parcelId: z.uuid(),
              assigneeMembershipId: z.uuid(),
              recipientLabel: z.string().max(160).nullable(),
            })
            .strict(),
        )
        .min(1)
        .max(500),
    })
    .strict()
    .parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };
  try {
    const result = await generateInvitations(getDb(), access.ctx, {
      eventId: input.eventId,
      parcels: input.parcels.map((p) => ({
        parcelId: p.parcelId,
        assigneeMembershipId: p.assigneeMembershipId,
        recipientLabel:
          p.recipientLabel === null || p.recipientLabel.trim() === "" ? null : p.recipientLabel,
      })),
    });
    revalidateField(input.tenant, input.project);
    return {
      ok: true,
      message: t("field.socializations.generated", {
        created: String(result.created),
        skipped: String(result.skipped),
      }),
    };
  } catch (error) {
    return toResult(error, t) ?? throwIt(error);
  }
}

export async function reassignInvitationAction(raw: unknown): Promise<FieldWorkResult> {
  const input = scope
    .extend({ invitationId: z.uuid(), assigneeMembershipId: z.uuid() })
    .strict()
    .parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };
  try {
    await reassignInvitation(getDb(), access.ctx, {
      invitationId: input.invitationId,
      assigneeMembershipId: input.assigneeMembershipId,
    });
    revalidateField(input.tenant, input.project);
    return { ok: true, message: t("field.socializations.saved") };
  } catch (error) {
    return toResult(error, t) ?? throwIt(error);
  }
}

/* ---------------------------------------------------------------------------------------------
 * «Asignar técnico»: one parcel, one person, every sheet the project asks
 * ------------------------------------------------------------------------------------------ */

/**
 * The outcome of one combined assignment, already in the reader's language.
 *
 * Richer than `FieldWorkResult` because three of the four outcomes are *decisions*, not failures:
 * a parcel somebody else already holds, a sheet nobody has published, a project with no
 * questionnaire at all. Each comes back as a title and a list of sentences, resolved from the
 * catalogue here on the server (ADR-025: a code never reaches a screen), so the component renders
 * strings and decides nothing.
 */
export type AssignTechnicianResult =
  | { ok: true; message: string; notes: ReadonlyArray<string> }
  | { ok: false; title: string; reasons: ReadonlyArray<string> };

const NOT_READY_MESSAGES = {
  NO_PUBLISHED_VERSION: "field.assignments.notReadyNoPublishedVersion",
  AMBIGUOUS_PUBLISHED_VERSION: "field.assignments.notReadyAmbiguousVersion",
  NO_CAMPAIGN: "field.assignments.notReadyNoCampaign",
  CAMPAIGN_VERSION_NOT_PUBLISHED: "field.assignments.notReadyCampaignVersionNotPublished",
  AMBIGUOUS_CAMPAIGN: "field.assignments.notReadyAmbiguousCampaign",
} as const;

export async function assignTechnicianAction(raw: unknown): Promise<AssignTechnicianResult> {
  const input = scope
    .extend({
      parcelIds: z.array(z.uuid()).min(1).max(400),
      assigneeMembershipId: z.uuid(),
      /**
       * What a campaign opened by this act **is**, when one has to be opened and the project does
       * not already say (ADR-046). Absent is a legitimate state, not a default: the use-case
       * answers `regime-not-declared` and writes nothing.
       */
      declaredRegime: z.enum(CAPTURE_REGIMES).nullable().default(null),
      /**
       * Prepare the board and leave activating as a separate step.
       *
       * Default `true`, so the button behaves exactly as it did. `false` is the coordinator saying
       * *hand the parcels out now, decide about opening the operation afterwards* — which matters
       * because activation runs in the same transaction, so a refusal there used to roll the
       * hand-out back for whoever held `field.campaigns.manage` and keep it for whoever did not.
       */
      activateNow: z.boolean().default(true),
    })
    .strict()
    .parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") {
    return { ok: false, title: t("actions.noSurfaceAccess"), reasons: [] };
  }
  try {
    const outcome = await assignParcelToTechnician(getDb(), access.ctx, {
      parcelIds: input.parcelIds,
      assigneeMembershipId: input.assigneeMembershipId,
      note: null,
      declaredRegime: input.declaredRegime,
      activateNow: input.activateNow,
    });
    revalidateField(input.tenant, input.project);
    revalidatePath(`/t/${input.tenant}/p/${input.project}/parcels`, "layout");

    if (outcome.kind === "no-instruments") {
      return { ok: false, title: t("field.assignments.noInstruments"), reasons: [] };
    }
    if (outcome.kind === "instruments-not-ready") {
      return {
        ok: false,
        title: t("field.assignments.notReadyTitle"),
        reasons: outcome.blocked.map((b) =>
          t(NOT_READY_MESSAGES[b.reason], { instrument: b.templateName }),
        ),
      };
    }
    if (outcome.kind === "regime-not-declared") {
      return {
        ok: false,
        title: t("field.assignments.regimeTitle"),
        reasons: [
          outcome.projectRegime === null
            ? t("field.assignments.regimeUndeclared", { sheets: outcome.sheets.join(" · ") })
            : t("field.assignments.regimeDisagrees", {
                regime: regimeLabel(t, outcome.projectRegime),
              }),
        ],
      };
    }
    if (outcome.kind === "parcels-held") {
      return {
        ok: false,
        title: t("field.assignments.heldTitle"),
        reasons: outcome.held.map((hold) =>
          t(
            hold.reason === "WORK_CAPTURED"
              ? "field.assignments.heldWorkCaptured"
              : "field.assignments.heldOtherResponsible",
            {
              parcel: hold.parcelCode,
              person: hold.assigneeName ?? t("field.assignments.heldUnknownPerson"),
            },
          ),
        ),
      };
    }

    const notes: string[] = [];
    if (outcome.reused > 0) {
      notes.push(t("field.assignments.assignedReused", { reused: String(outcome.reused) }));
    }
    if (outcome.activatedCampaignIds.length > 0) {
      notes.push(
        t("field.assignments.activatedCampaigns", {
          count: String(outcome.activatedCampaignIds.length),
        }),
      );
    }
    if (outcome.awaitingActivationCampaignIds.length > 0) {
      notes.push(
        t("field.assignments.awaitingActivation", {
          count: String(outcome.awaitingActivationCampaignIds.length),
        }),
      );
    }
    return {
      ok: true,
      message: t("field.assignments.assignedOk", {
        parcels: String(input.parcelIds.length),
        accesses: String(outcome.accesses.length),
        person: outcome.assigneeName ?? "",
      }),
      notes,
    };
  } catch (error) {
    const refusal = toResult(error, t);
    if (refusal !== null && refusal.ok === false) {
      return { ok: false, title: refusal.error, reasons: [] };
    }
    return throwIt(error);
  }
}

/** Anything that is not a refusal a person can act on is this product's bug, and is thrown. */
function throwIt(error: unknown): never {
  throw error;
}

/**
 * *Cambiar de responsable*: one parcel, every live sheet, one person.
 *
 * The act TD-157 was waiting for. Before it, moving who goes to a parcel meant moving each sheet
 * separately through the per-campaign board, and migration 0068 refused the commit halfway with a
 * `unique_violation` — a database error where a sentence belonged.
 */
export async function changeParcelResponsibleAction(raw: unknown): Promise<FieldWorkResult> {
  const input = scope
    .extend({ parcelId: z.uuid(), assigneeMembershipId: z.uuid() })
    .strict()
    .parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };
  try {
    const outcome = await reassignParcelResponsible(getDb(), access.ctx, {
      parcelId: input.parcelId,
      assigneeMembershipId: input.assigneeMembershipId,
    });
    revalidateField(input.tenant, input.project);
    revalidatePath(`/t/${input.tenant}/p/${input.project}/parcels`, "layout");

    switch (outcome.kind) {
      case "moved":
        return {
          ok: true,
          message: t("field.assignments.responsibleMoved", {
            parcel: outcome.parcelCode,
            person: outcome.assigneeName ?? t("field.assignments.heldUnknownPerson"),
            fichas: String(outcome.moved),
          }),
        };
      case "unchanged":
        return {
          ok: true,
          message: t("field.assignments.responsibleUnchanged", {
            parcel: outcome.parcelCode,
            person: outcome.assigneeName ?? t("field.assignments.heldUnknownPerson"),
          }),
        };
      case "nothing-assigned":
        return {
          ok: false,
          error: t("field.assignments.responsibleNothingAssigned", {
            parcel: outcome.parcelCode,
          }),
        };
      case "work-captured":
        return {
          ok: false,
          error: t("field.assignments.responsibleWorkCaptured", {
            parcel: outcome.parcelCode,
            person: outcome.assigneeName ?? t("field.assignments.heldUnknownPerson"),
          }),
        };
    }
  } catch (error) {
    return toResult(error, t) ?? throwIt(error);
  }
}

/**
 * *Dejar sin responsable* — the act TD-169 recorded as missing.
 *
 * It names no technician, so it takes no `assigneeMembershipId`: there is nothing to choose. The
 * four outcomes are the use-case's own, and `work-captured` is the one worth reading — it says the
 * parcel keeps its responsible person **and** why, rather than reporting a success that wrote
 * nothing.
 */
export async function releaseParcelResponsibleAction(raw: unknown): Promise<FieldWorkResult> {
  const input = scope.extend({ parcelId: z.uuid() }).strict().parse(raw);
  const t = await getTranslator();
  const access = await resolveSurfaceAccess(input.tenant, input.project, "field");
  if (access.kind !== "ok") return { ok: false, error: t("actions.noSurfaceAccess") };
  try {
    const outcome = await releaseParcelResponsible(getDb(), access.ctx, {
      parcelId: input.parcelId,
    });
    revalidateField(input.tenant, input.project);
    revalidatePath(`/t/${input.tenant}/p/${input.project}/parcels`, "layout");

    switch (outcome.kind) {
      case "released":
        return {
          ok: true,
          message: t("field.assignments.responsibleReleased", {
            parcel: outcome.parcelCode,
            fichas: String(outcome.released),
            person: outcome.previousAssigneeName ?? t("field.assignments.heldUnknownPerson"),
          }),
        };
      case "nothing-assigned":
        return {
          ok: false,
          error: t("field.assignments.responsibleReleaseNothingAssigned", {
            parcel: outcome.parcelCode,
          }),
        };
      case "work-captured":
        return {
          ok: false,
          error: t("field.assignments.responsibleReleaseWorkCaptured", {
            parcel: outcome.parcelCode,
            person: outcome.assigneeName ?? t("field.assignments.heldUnknownPerson"),
          }),
        };
    }
  } catch (error) {
    return toResult(error, t) ?? throwIt(error);
  }
}
