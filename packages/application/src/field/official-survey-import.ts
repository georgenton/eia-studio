/**
 * Loading the three delivered questionnaires **from inside the product**.
 *
 * ## Why this file exists
 *
 * Until now the only way a `SurveyVersion` of the delivered instruments could reach a project was
 * `pnpm survey:import-official`, a command that refuses `APP_ENV=production` twice over — by
 * environment and by database name — and rightly so: an operator script pointed at a live study is
 * the failure IG3-001 is about. The consequence was that a production project could be created and
 * its cartography loaded through the product, and then stop, because the step that makes a campaign
 * assignable had no product route at all.
 *
 * So the decision — *which questionnaires does this project ask?* — moves here, where a request
 * context, a capability, two permissions and row-level security apply, and the command becomes one
 * of two callers rather than the only one. Nothing about what is written changes: it is still
 * `createSurveyTemplate` → `saveSurveyDefinition` → `publishSurveyVersion`, the same three
 * use-cases the per-question authoring surface calls (ADR-037).
 *
 * ## Two phases, and the fingerprint between them
 *
 * `planOfficialSurveyImport` writes nothing and returns what it would do, with a **fingerprint over
 * the whole run**. `applyOfficialSurveyImport` refuses unless it is handed that exact fingerprint,
 * so what a person approved on screen is what gets written: a specification edited between the
 * preview and the click produces a different fingerprint and a refusal, rather than publishing a
 * questionnaire nobody read.
 *
 * One fingerprint over three instruments, not three. Somebody asked to paste three could paste two
 * and a stale one, and nothing would be able to tell.
 *
 * ## What it refuses
 *
 * - A published version that **differs** is never overwritten, because a published version is frozen
 *   and the answers already given keep the questionnaire they were asked (ADR-006, ADR-037). A
 *   correction is the next version, and opening one is an explicit `newVersion`.
 * - A definition already published **identically** is answered, not duplicated — so running the
 *   same delivery twice leaves one version per instrument.
 * - Publishing is `field.instruments.publish`; a *Gestor de información* can preview and write the
 *   draft and cannot decide that households will be asked it.
 *
 * The specification itself is a derived document, never committed and never a database row: it is
 * read as input, and the questionnaire this project asks is what ends up stored.
 */
import { createHash } from "node:crypto";

import { type Database } from "@eia/db";
import {
  authoredDefinitionSchema,
  InvalidInput,
  requireCapability,
  requirePermission,
  type RequestContext,
} from "@eia/domain";
import {
  createSurveyDraft,
  createSurveyTemplate,
  loadSurveyAuthoring,
  publishSurveyVersion,
  saveSurveyDefinition,
  type SurveyAuthoringView,
} from "./authoring";
import {
  buildOfficialSurveyDefinition,
  expectationMismatches,
  expectationOf,
  fingerprintOfOfficialSurvey,
  OFFICIAL_SURVEYS,
  type Json,
} from "./official-survey-definition";

/* ---------------------------------------------------------------------------------------------
 * what a caller asks for, and what it gets back
 * ------------------------------------------------------------------------------------------ */

export interface OfficialSurveyImportRequest {
  /** The delivered specification, parsed. Never stored; read as input. */
  readonly specification: Json;
  /** `"all"` is the delivery's own order, which is not alphabetical. */
  readonly documents: "all" | ReadonlyArray<string>;
}

export type OfficialSurveyImportOutcome =
  /** No template of this key exists: it would be created with its first published version. */
  | "would_create"
  /** The template exists and this definition would be published as its next version. */
  | "would_add_version"
  /** This exact definition is already published here. Nothing to do. */
  | "already_published"
  /**
   * A published version exists and differs, and the caller did not ask to open the next one. The
   * run refuses rather than overwriting what households were asked.
   */
  | "needs_new_version";

export interface OfficialSurveyImportInstrument {
  readonly documentId: string;
  readonly templateKey: string;
  readonly name: string;
  readonly questions: number;
  /** What the delivered specification said this sheet comes to, when it says so. */
  readonly declaredInSpec: number | null;
  readonly declaredScalar: number | null;
  /** What this product declared it comes to, and every way the build disagreed with it. */
  readonly expectation: {
    readonly declared: ReturnType<typeof expectationOf> | null;
    readonly mismatches: ReadonlyArray<string>;
  };
  readonly personalQuestions: number;
  readonly requiredForOperation: number;
  readonly countsAsEvaluation: number;
  readonly sections: ReadonlyArray<string>;
  readonly pendingDecisions: ReadonlyArray<{ readonly code: string; readonly because: string }>;
  readonly inProject: {
    readonly templateId: string | null;
    readonly versions: ReadonlyArray<{ readonly label: string; readonly status: string }>;
    readonly alreadyPublishedAs: string | null;
  };
  readonly fingerprint: string;
  readonly outcome: OfficialSurveyImportOutcome;
  /** Only on an apply. `false` with a reason when the instrument was answered rather than written. */
  readonly applied: boolean;
  readonly reason: string | null;
  readonly versionId: string | null;
  readonly publishedAs: string | null;
}

export interface OfficialSurveySelectorView {
  readonly templates: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly versions: ReadonlyArray<{ readonly label: string; readonly status: string }>;
  }>;
  /**
   * Anything in the selector that a campaign could wrongly pick. The requirement is not «the three
   * were written» but «the three are what is there»: a leftover draft or a training version in that
   * list is a wrong form a technician can be sent out with.
   */
  readonly findings: ReadonlyArray<string>;
}

export interface OfficialSurveyImportResult {
  readonly mode: "plan" | "apply";
  readonly runFingerprint: string;
  readonly instruments: ReadonlyArray<OfficialSurveyImportInstrument>;
  readonly selector: OfficialSurveySelectorView;
}

/* ---------------------------------------------------------------------------------------------
 * the pure half: what the specification says, and what this run is called
 * ------------------------------------------------------------------------------------------ */

type Built = ReturnType<typeof buildOfficialSurveyDefinition>;

interface Planned {
  readonly built: Built;
  readonly document: Json;
  readonly fingerprint: string;
  readonly mismatches: ReadonlyArray<string>;
}

function asArray(value: unknown): ReadonlyArray<Json> {
  return Array.isArray(value) ? (value as ReadonlyArray<Json>) : [];
}

/**
 * Build every requested instrument, and name the run.
 *
 * Exported because both callers need the fingerprint before they touch a database — the command to
 * print it, the surface to put it in the form it will post back.
 */
export function planOfficialSurveyDefinitions(request: OfficialSurveyImportRequest): {
  readonly planned: ReadonlyArray<Planned>;
  readonly runFingerprint: string;
} {
  const documentIds =
    request.documents === "all"
      ? OFFICIAL_SURVEYS.map((survey) => survey.documentId)
      : request.documents;
  if (documentIds.length === 0) {
    throw new InvalidInput("no instrument was named, so there is nothing to read");
  }

  const documents = asArray(request.specification["documents"]);
  const planned = documentIds.map((id) => {
    const document = documents.find((d) => String(d["id"]) === id);
    if (document === undefined) {
      throw new InvalidInput(`the specification has no document "${id}"`);
    }
    const built = buildOfficialSurveyDefinition(document);
    return {
      built,
      document,
      fingerprint: fingerprintOfOfficialSurvey(built),
      mismatches: expectationMismatches(built),
    };
  });

  const runFingerprint =
    planned.length === 1 && planned[0] !== undefined
      ? planned[0].fingerprint
      : createHash("sha256")
          .update(planned.map((p) => `${p.built.documentId}:${p.fingerprint}`).join("\n"))
          .digest("hex");

  /*
   * A build that disagrees with its declared expectation stops the run — in a plan too, and before
   * anything is read from the database. `OFFICIAL_SURVEYS` is the only thing standing between a
   * change to the engine and a question count that moves without anybody noticing, and the
   * specification is never committed, so there is nothing else to diff against.
   *
   * An operator who was told the count moved and shrugged is a different outcome from one who was
   * never told. It is refused here rather than in each caller so a surface cannot import quietly
   * what the command refuses.
   */
  const disagreeing = planned.filter((plan) => plan.mismatches.length > 0);
  if (disagreeing.length > 0) {
    throw new InvalidInput(
      "the built definition disagrees with what this product declares for it — " +
        disagreeing
          .map((plan) => `${plan.built.documentId}: ${plan.mismatches.join("; ")}`)
          .join(" · ") +
        ". Either the specification changed or the engine did; neither is a thing to import quietly",
    );
  }

  return { planned, runFingerprint };
}

/**
 * The same questionnaire, already published?
 *
 * ## Why not field by field
 *
 * It was, and the comparison could never answer yes for a question that carries any control.
 * `saveSurveyDefinition` parses a definition through `authoredDefinitionSchema`, which fills every
 * absent key of a `constraints`, `appliesWhen` or `catalog` object with `null`. So what comes back
 * out of the database for a date question is
 * `{"format":"plain","unit":null,"maxDate":null,"minDate":null,...}` while what the builder
 * produces is `{"format":"plain"}` — identical questionnaires, and `JSON.stringify` of each is not
 * the same string.
 *
 * The consequence was quiet and bad. Re-reading the same delivery reported *needs a new version*
 * for all three instruments rather than *already published*, so the only thing standing between an
 * operator and a second published version of every questionnaire was the refusal that asks for
 * `newVersion` — and somebody who passed it, believing they were re-importing the same sheets,
 * would have given the project two published versions of each and a campaign a choice to make.
 * «An identical re-import duplicates nothing» was true only because it refused everything.
 *
 * ## What it does instead
 *
 * Both sides are parsed through **the same schema the storage applies**, so the defaults land on
 * each equally, and then compared as canonical JSON with object keys sorted — key order is a fact
 * about how a definition was written down, never about what it asks. A side that does not parse
 * compares as different, which is the safe direction: the schema is `.strict()`, so an unknown key
 * makes a questionnaire unrecognised rather than silently equal.
 */
export function sameOfficialDefinition(built: Built, published: Json): boolean {
  const mine = authoredDefinitionSchema.safeParse({ questions: built.questions });
  const theirs = authoredDefinitionSchema.safeParse(published);
  if (!mine.success || !theirs.success) return false;
  return canonicalJson(mine.data) === canonicalJson(theirs.data);
}

/** JSON with object keys in a fixed order, so two equal definitions are one string. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, raw: unknown) =>
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? Object.fromEntries(
          Object.entries(raw as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : raw,
  );
}

export function officialSelectorFindings(view: SurveyAuthoringView): ReadonlyArray<string> {
  const findings: string[] = [];
  const expected = new Set(OFFICIAL_SURVEYS.map((survey) => survey.templateKey));
  for (const template of view.templates) {
    if (!expected.has(template.key)) {
      findings.push(
        `the selector also offers "${template.key}", which is not one of the three delivered ` +
          "instruments",
      );
      continue;
    }
    const published = template.versions.filter((v) => v.status === "PUBLISHED");
    const drafts = template.versions.filter((v) => v.status === "DRAFT");
    if (published.length === 0) findings.push(`${template.key} has no published version`);
    if (published.length > 1) {
      findings.push(
        `${template.key} has ${published.length} published versions ` +
          `(${published.map((v) => v.versionLabel).join(", ")}): a campaign would have to choose`,
      );
    }
    if (drafts.length > 0) {
      findings.push(`${template.key} has a draft left open (${drafts[0]?.versionLabel ?? "?"})`);
    }
  }
  for (const survey of OFFICIAL_SURVEYS) {
    if (!view.templates.some((template) => template.key === survey.templateKey)) {
      findings.push(`${survey.templateKey} is missing from the selector`);
    }
  }
  return findings;
}

function selectorOf(view: SurveyAuthoringView): OfficialSurveySelectorView {
  return {
    templates: view.templates.map((template) => ({
      key: template.key,
      name: template.name,
      versions: template.versions.map((v) => ({ label: v.versionLabel, status: v.status })),
    })),
    findings: officialSelectorFindings(view),
  };
}

/* ---------------------------------------------------------------------------------------------
 * plan
 * ------------------------------------------------------------------------------------------ */

/**
 * What loading this delivery would do to this project. Writes nothing.
 *
 * `field.instruments.author` rather than `project.intake.read`, because a preview of the three
 * instruments is a reading of the questionnaire this project is about to ask, and the person who
 * may see it is the person who may write one.
 */
export async function planOfficialSurveyImport(
  db: Database,
  ctx: RequestContext,
  request: OfficialSurveyImportRequest,
): Promise<OfficialSurveyImportResult> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.instruments.author");

  const { planned, runFingerprint } = planOfficialSurveyDefinitions(request);
  const view = await loadSurveyAuthoring(db, ctx);

  const instruments: OfficialSurveyImportInstrument[] = [];
  for (const plan of planned) {
    const resolved = await resolveAgainstProject(db, ctx, plan, view);
    instruments.push(
      instrumentOf(plan, resolved, {
        applied: false,
        reason: null,
        versionId: null,
        publishedAs: null,
      }),
    );
  }

  return { mode: "plan", runFingerprint, instruments, selector: selectorOf(view) };
}

/* ---------------------------------------------------------------------------------------------
 * apply
 * ------------------------------------------------------------------------------------------ */

export interface ApplyOfficialSurveyImportRequest extends OfficialSurveyImportRequest {
  /** The fingerprint the plan printed. A different one refuses the whole run. */
  readonly approvedFingerprint: string;
  /**
   * Open the next version of a template whose published one differs. Without it such an instrument
   * refuses, because a published version is frozen and its answers keep it.
   */
  readonly newVersion?: boolean;
}

export async function applyOfficialSurveyImport(
  db: Database,
  ctx: RequestContext,
  request: ApplyOfficialSurveyImportRequest,
): Promise<OfficialSurveyImportResult> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.instruments.author");
  /*
   * Checked here as well as inside `publishSurveyVersion`, so a caller without it is refused before
   * a draft is written rather than after — a draft left open is one of the findings the selector
   * exists to report.
   */
  requirePermission(ctx, "field.instruments.publish");

  const { planned, runFingerprint } = planOfficialSurveyDefinitions(request);
  if (request.approvedFingerprint !== runFingerprint) {
    throw new InvalidInput(
      `this run's fingerprint is ${runFingerprint}, not the one approved` +
        (planned.length > 1
          ? ". A run over several instruments is approved by one fingerprint over all of them"
          : ""),
    );
  }

  const before = await loadSurveyAuthoring(db, ctx);
  const instruments: OfficialSurveyImportInstrument[] = [];

  for (const plan of planned) {
    const resolved = await resolveAgainstProject(db, ctx, plan, before);

    if (resolved.outcome === "already_published") {
      instruments.push(
        instrumentOf(plan, resolved, {
          applied: false,
          reason: `already published as ${resolved.alreadyPublishedAs ?? "?"}`,
          versionId: null,
          publishedAs: resolved.alreadyPublishedAs,
        }),
      );
      continue;
    }
    if (resolved.outcome === "needs_new_version" && request.newVersion !== true) {
      instruments.push(
        instrumentOf(plan, resolved, {
          applied: false,
          reason:
            `${plan.built.templateKey} already has a published version that differs. ` +
            "A correction is the next version: ask for one explicitly.",
          versionId: null,
          publishedAs: null,
        }),
      );
      continue;
    }

    /*
     * Which sheet this definition was transcribed from, so the provenance drawer says
     * `IMPORTED_DOCUMENT` and names the file rather than claiming somebody typed it here.
     *
     * `copyFromVersionId` stays null on purpose: a draft is written from the printed sheet, never
     * from an already-adapted definition, which is what would double the operational adaptations.
     */
    const transcribedFrom = {
      label: String(plan.document["source_file"] ?? plan.built.documentId),
      sha256: String(plan.document["source_sha256"] ?? ""),
    };

    let versionId: string;
    if (resolved.templateId === null) {
      const created = await createSurveyTemplate(db, ctx, {
        key: plan.built.templateKey,
        name: plan.built.name,
        description: plan.built.description,
        transcribedFrom,
      });
      versionId = created.versionId;
    } else if (resolved.openDraftId !== null) {
      versionId = resolved.openDraftId;
    } else {
      const created = await createSurveyDraft(db, ctx, {
        templateId: resolved.templateId,
        copyFromVersionId: null,
        transcribedFrom,
      });
      versionId = created.versionId;
    }

    await saveSurveyDefinition(db, ctx, {
      versionId,
      definition: { questions: plan.built.questions } as never,
    });
    const published = await publishSurveyVersion(db, ctx, { versionId });
    instruments.push(
      instrumentOf(plan, resolved, {
        applied: true,
        reason: null,
        versionId,
        publishedAs: published.versionLabel,
      }),
    );
  }

  /* Read back, because «what is in the selector now» is the question the run has to answer. */
  const after = await loadSurveyAuthoring(db, ctx);
  return { mode: "apply", runFingerprint, instruments, selector: selectorOf(after) };
}

/* ---------------------------------------------------------------------------------------------
 * shared: this instrument, against this project
 * ------------------------------------------------------------------------------------------ */

interface Resolved {
  readonly templateId: string | null;
  readonly versions: ReadonlyArray<{ readonly label: string; readonly status: string }>;
  readonly alreadyPublishedAs: string | null;
  readonly openDraftId: string | null;
  readonly outcome: OfficialSurveyImportOutcome;
}

async function resolveAgainstProject(
  db: Database,
  ctx: RequestContext,
  plan: Planned,
  view: SurveyAuthoringView,
): Promise<Resolved> {
  const template = view.templates.find((t) => t.key === plan.built.templateKey) ?? null;
  if (template === null) {
    return {
      templateId: null,
      versions: [],
      alreadyPublishedAs: null,
      openDraftId: null,
      outcome: "would_create",
    };
  }

  const versions = template.versions.map((v) => ({ label: v.versionLabel, status: v.status }));
  const published = template.versions.filter((v) => v.status === "PUBLISHED");
  const draft = template.versions.find((v) => v.status === "DRAFT") ?? null;

  /*
   * One definition at a time, read in full. The selector summary carries a question count and not
   * the questions, and «same count» is not «same questionnaire».
   */
  let alreadyPublishedAs: string | null = null;
  for (const version of published) {
    const selection = await loadSurveyAuthoring(db, ctx, version.id);
    if (
      selection.selected &&
      sameOfficialDefinition(plan.built, selection.selected.definition as unknown as Json)
    ) {
      alreadyPublishedAs = version.versionLabel;
      break;
    }
  }

  const outcome: OfficialSurveyImportOutcome =
    alreadyPublishedAs !== null
      ? "already_published"
      : published.length > 0 && draft === null
        ? "needs_new_version"
        : "would_add_version";

  return {
    templateId: template.id,
    versions,
    alreadyPublishedAs,
    openDraftId: draft?.id ?? null,
    outcome,
  };
}

function instrumentOf(
  plan: Planned,
  resolved: Resolved,
  applied: {
    readonly applied: boolean;
    readonly reason: string | null;
    readonly versionId: string | null;
    readonly publishedAs: string | null;
  },
): OfficialSurveyImportInstrument {
  const { built, document } = plan;
  return {
    documentId: built.documentId,
    templateKey: built.templateKey,
    name: built.name,
    questions: built.questions.length,
    declaredInSpec:
      typeof document["field_inventory_count"] === "number"
        ? document["field_inventory_count"]
        : null,
    declaredScalar:
      typeof document["scalar_field_inventory_count"] === "number"
        ? document["scalar_field_inventory_count"]
        : null,
    expectation: { declared: expectationOf(built.documentId) ?? null, mismatches: plan.mismatches },
    personalQuestions: built.questions.filter((q) => q.sensitivity !== "NON_PERSONAL").length,
    requiredForOperation: built.questions.filter((q) => q.required).length,
    countsAsEvaluation: built.questions.filter((q) => q.countsAsEvaluation).length,
    sections: [...new Set(built.questions.map((q) => q.section))].filter(
      (section): section is string => section !== null,
    ),
    pendingDecisions: [],
    inProject: {
      templateId: resolved.templateId,
      versions: resolved.versions,
      alreadyPublishedAs: resolved.alreadyPublishedAs,
    },
    fingerprint: plan.fingerprint,
    outcome: resolved.outcome,
    ...applied,
  };
}
