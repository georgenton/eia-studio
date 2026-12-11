import type { PackQuestion, WorkPack } from "@eia/field-sync-contract";
import { z } from "zod";

/**
 * The questionnaires this project may be surveyed with when there is no parcel to survey.
 *
 * ## Why the pack is read through a schema of this application's own
 *
 * `looseWork` is an **optional** section of the v4 pack, and the client's first duty towards it is
 * to tolerate its absence: a server that predates it sends nothing, and that must be the ordinary
 * no-op rather than an error on a screen. `workPackSchema` is `.strict()`, so once the contract
 * declares the section it travels; until then — and for any server that chooses not to send it —
 * this reader answers with an empty list and the device simply offers no loose capture.
 *
 * Reading it here rather than through the contract's type also means the shape is **validated**
 * on the way in on the device: a pack whose `looseWork` is half-formed produces no questionnaires
 * instead of a screen that renders an undefined question list. The schema deliberately mirrors
 * `packSurveyWork`'s definition rather than inventing a second vocabulary.
 *
 * **Removal trigger:** when `looseWork` is part of `workPackSchema`, replace `looseWorkSchema`
 * with the contract's own type and keep this module as the accessor.
 */
const looseSurveySchema = z.object({
  surveyVersionId: z.string().min(1),
  instrumentName: z.string().min(1),
  /**
   * The questions, in the pack's own question shape.
   *
   * Passed through rather than re-described: the control registry in `screens/survey.tsx` reads
   * `PackQuestion`, and a second declaration of seventy-nine questions' worth of fields is a
   * second thing to keep in step. `passthrough` because the contract's question has grown twice
   * already (`section`, then the ADR-042 controls) and a strict copy here would refuse a pack the
   * contract itself accepts.
   */
  definition: z.object({
    id: z.string().min(1),
    versionLabel: z.string().min(1).optional(),
    templateName: z.string().min(1).optional(),
    questions: z.array(z.looseObject({ code: z.string().min(1) })).min(1),
  }),
});

const looseWorkSchema = z.object({
  surveys: z.array(looseSurveySchema),
  validUntil: z.string().min(1),
});

export interface LooseSurvey {
  readonly surveyVersionId: string;
  readonly instrumentName: string;
  readonly versionLabel: string | null;
  readonly questions: ReadonlyArray<PackQuestion>;
}

export interface LooseWork {
  readonly surveys: ReadonlyArray<LooseSurvey>;
  readonly validUntil: string;
}

/**
 * What the stored pack says about loose capture, or `null` when it says nothing.
 *
 * `null` and *an empty list* are deliberately the same outcome for the caller — no questionnaire
 * to offer — because a project that carries none and a server that does not speak this at all are
 * the same fact from a technician's position: there is nothing to open.
 */
export function looseWorkOf(pack: WorkPack | null): LooseWork | null {
  if (pack === null) return null;
  const raw = (pack as { looseWork?: unknown }).looseWork;
  if (raw === null || raw === undefined) return null;
  const parsed = looseWorkSchema.safeParse(raw);
  if (!parsed.success) return null;
  const surveys = parsed.data.surveys.map((survey) => ({
    surveyVersionId: survey.surveyVersionId,
    instrumentName: survey.instrumentName,
    versionLabel: survey.definition.versionLabel ?? null,
    // One cast, in one place, with the reason beside it: `looseObject` validated that each entry
    // is an object carrying a `code`, and the control registry reads the rest of the pack's own
    // question shape. Re-describing seventy-nine fields here would be the drift this avoids.
    questions: survey.definition.questions as unknown as ReadonlyArray<PackQuestion>,
  }));
  return { surveys, validUntil: parsed.data.validUntil };
}

/** One questionnaire by version, or `null` when this device no longer holds that definition. */
export function looseSurveyFor(pack: WorkPack | null, surveyVersionId: string): LooseSurvey | null {
  const work = looseWorkOf(pack);
  if (work === null) return null;
  return work.surveys.find((survey) => survey.surveyVersionId === surveyVersionId) ?? null;
}
