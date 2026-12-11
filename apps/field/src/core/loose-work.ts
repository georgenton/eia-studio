import type { PackLooseSurvey, PackQuestion, WorkPack } from "@eia/field-sync-contract";

/**
 * The questionnaires a technician may answer **without having been assigned anything**.
 *
 * The pack's other sections answer *what work is mine?*; this one answers *what may I fill in at an
 * assembly convened before the cartography arrived?* It is `nullish` in `workPackSchema` and is
 * sent only to a client that declared `supports.looseCapture`, so a device whose server predates
 * the section reads `null` — and a `null` here means **do not offer to open an interview**, rather
 * than offering to open one against nothing.
 *
 * No tolerant re-parsing: `workPackSchema` has already validated the whole pack, so a second
 * schema here would be a second definition of one fact. `pack.looseWork` is typed, and reading it
 * through this module keeps the `null`/`undefined` distinction in one place rather than in every
 * screen.
 *
 * The catalogues are the pack's existing `catalogues` section, which is already whole and
 * project-independent — so a loose capture's territorial cascade works in airplane mode with no
 * addition here.
 */
export interface LooseSurvey {
  readonly surveyVersionId: string;
  readonly instrumentName: string;
  readonly versionLabel: string;
  readonly templateName: string;
  readonly questions: ReadonlyArray<PackQuestion>;
}

export interface LooseWork {
  readonly surveys: ReadonlyArray<LooseSurvey>;
}

function toLooseSurvey(entry: PackLooseSurvey): LooseSurvey {
  return {
    surveyVersionId: entry.surveyVersion.id,
    instrumentName: entry.instrumentName,
    versionLabel: entry.surveyVersion.versionLabel,
    templateName: entry.surveyVersion.templateName,
    questions: entry.surveyVersion.questions,
  };
}

export function looseWorkOf(pack: WorkPack | null): LooseWork | null {
  const section = pack?.looseWork;
  if (section === null || section === undefined) return null;
  return { surveys: section.surveys.map(toLooseSurvey) };
}

/**
 * The definition a capture names, or `null`.
 *
 * `null` is a **recoverable state with an action** — synchronise — and deliberately not "open the
 * first sheet instead". Falling back there would record answers against a form nobody asked, which
 * is the defect `packForAssignment` was corrected for.
 */
export function looseSurveyFor(pack: WorkPack | null, surveyVersionId: string): LooseSurvey | null {
  const work = looseWorkOf(pack);
  return work?.surveys.find((entry) => entry.surveyVersionId === surveyVersionId) ?? null;
}
