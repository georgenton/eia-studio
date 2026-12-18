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
 * ## Two phases, and two different fingerprints between them
 *
 * `planOfficialSurveyImport` writes nothing and returns what it would do.
 * `applyOfficialSurveyImport` refuses unless it is handed an approval that still describes the
 * operation it is about to perform.
 *
 * There are two fingerprints and they answer different questions, which is why they are not one:
 *
 * - **`runFingerprint`** names *the delivery*: the three definitions this specification builds, and
 *   nothing else. It is the historical fingerprint, it is what the template control compares, and a
 *   project it was never read against has no bearing on it.
 * - **`approval.fingerprint`** names *the operation*: this tenant, this project, these documents in
 *   this order, **this action**, the specification as delivered, each sheet's own file and full
 *   SHA-256, and the state of the project the preview was read against — every template, every
 *   version, every open draft, and the outcome each instrument resolved to.
 *
 * The first one could not carry the second's job. A delivery is the same delivery whichever project
 * reads it, so a fingerprint over the definitions alone said nothing about *where* the operator was
 * about to write them, nothing about whether a published version had appeared since the preview,
 * and — because a definition's description quotes only the first twelve characters of its sheet's
 * hash — nothing about the other fifty-two. Changing the project, the action, or the sixty-fourth
 * character of `source_sha256` now invalidates an approval; it used to leave it intact.
 *
 * ## One action, offered or not offered
 *
 * A plan offers **at most one** action, and the fingerprint binds that action: `publish`, or
 * `publish_next_version` when the delivery is a correction of something already published. When a
 * run cannot be written at all — an open draft in the way, or nothing to do — it offers none, and
 * the surface has no ordinary publish button to press. «Publish» and «publish as the next version»
 * were both on screen at once while only one of them was what the preview described.
 *
 * ## What it refuses
 *
 * - **Any unauthorised conflict refuses the whole run**, before anything is written. Publishing two
 *   of three sheets and skipping the third leaves a project whose selector holds two new
 *   questionnaires and one from before, which is a worse state than the one the operator started
 *   with and a harder one to notice.
 * - **A draft is never appropriated.** A `DRAFT` version this run did not open is somebody's work,
 *   with its own author and its own provenance; the import does not replace its content and does
 *   not publish it. It asks for the draft to be resolved and a new preview taken.
 * - A published version that **differs** is never overwritten, because a published version is frozen
 *   and the answers already given keep the questionnaire they were asked (ADR-006, ADR-037). A
 *   correction is the next version, and asking for one is a different approved action.
 * - A definition already published **identically** is answered, not duplicated — so running the
 *   same delivery twice leaves one version per instrument.
 * - Publishing is `field.instruments.publish`; a *Gestor de información* can preview and write the
 *   draft and cannot decide that households will be asked it.
 *
 * ## One transaction, and the project locked
 *
 * The write half runs in a single transaction, over the `InTx` half of the authoring use-cases, so
 * three sheets are one commit or none. It takes `lockProjectForOperationChange` first and then
 * **re-resolves the plan against the state it just locked**, recomputing the approval fingerprint
 * there: two operators publishing at the same instant cannot both read «nothing is published here»
 * and both write. The second one's approval no longer describes the project, so it is refused with
 * nothing written, and retrying after a fresh preview is safe.
 *
 * The specification itself is a derived document, never committed and never a database row: it is
 * read as input, and the questionnaire this project asks is what ends up stored.
 */
import { createHash } from "node:crypto";

import { type Database, type DbTx } from "@eia/db";
import {
  authoredDefinitionSchema,
  InvalidInput,
  requireCapability,
  requirePermission,
  type RequestContext,
} from "@eia/domain";
import { withDbContext } from "@eia/db";
import { sql } from "drizzle-orm";

import {
  createSurveyDraftInTx,
  completeDeliveryOrdinalInTx,
  renameOpenCampaignsOfTemplateInTx,
  renameSurveyTemplateInTx,
  createSurveyTemplateInTx,
  loadSurveyAuthoringInTx,
  publishSurveyVersionInTx,
  saveSurveyDefinitionInTx,
  type SurveyAuthoringView,
} from "./authoring";
import {
  buildOfficialSurveyDefinition,
  deliveryOrdinalOf,
  expectationMismatches,
  expectationOf,
  fingerprintOfOfficialSurvey,
  OFFICIAL_SURVEYS,
  type Json,
} from "./official-survey-definition";
import { lockProjectForOperationChange } from "./project-operation-lock";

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
  | "needs_new_version"
  /**
   * There is an open draft of this questionnaire that this run did not write. It belongs to
   * whoever opened it; the import neither replaces its content nor publishes it.
   */
  | "blocked_by_draft";

/**
 * Something in the campaign selector that a campaign could wrongly pick, as a code rather than a
 * sentence.
 *
 * A code because the reader is a consultant and the screen is Spanish (ADR-025): a finding built
 * as an English string in the application layer is a string the surface can only print. The
 * catalogue translates the code; the identifiers inside it — a template key, a version label —
 * are the product's own names and are printed as they are.
 */
export type OfficialSelectorFinding =
  /** A questionnaire that is not one of the three delivered instruments. */
  | { readonly code: "not_delivered"; readonly templateKey: string }
  /** One of the three is not in this project at all. */
  | { readonly code: "missing"; readonly templateKey: string }
  | { readonly code: "no_published"; readonly templateKey: string }
  | {
      readonly code: "several_published";
      readonly templateKey: string;
      readonly labels: ReadonlyArray<string>;
    }
  | { readonly code: "draft_open"; readonly templateKey: string; readonly label: string }
  /** It is published, and what it asks is not what this delivery says. */
  | { readonly code: "content_differs"; readonly templateKey: string; readonly label: string }
  /** This run did not read that instrument, so nothing here has compared its content. */
  | { readonly code: "content_unchecked"; readonly templateKey: string };

/* ---------------------------------------------------------------------------------------------
 * qué hallazgo del selector impide dar por buena una ejecución
 * ------------------------------------------------------------------------------------------ */

/**
 * De todo lo que el selector encontró, lo que **impide** dar la ejecución por buena.
 *
 * La comprobación del selector pregunta *¿el proyecto tiene exactamente las tres, con una versión
 * publicada cada una, y cada una pregunta lo entregado?*. Es la pregunta correcta al cargar las
 * tres de golpe sobre un proyecto vacío, y deja de serlo en dos casos que no son errores:
 *
 * - **Una ejecución de un solo documento.** `content_unchecked` de las otras dos y `missing` de
 *   una cuarta son hechos sobre instrumentos que esta ejecución no leyó. Informarlos es correcto;
 *   fallar por ellos convierte un importe correcto en un error, y un operador que lee «falló» deja
 *   de mirar lo que sí se escribió.
 * - **Una corrección.** `several_published` y `content_differs` sobre la ficha recién corregida son
 *   lo que *significa* publicar la versión siguiente: la anterior sigue ahí y conserva sus
 *   palabras, porque las respuestas ya dadas apuntan a ella (ADR-006). Con el guardián anterior
 *   ninguna corrección podía terminar sin informarse como fallo.
 *
 * Nada se relaja sobre el documento que **sí** se leyó: un borrador abierto, una plantilla que no
 * está, ninguna versión publicada, o un cuestionario que no es de la entrega, siguen parando.
 */
export function blockingSelectorFindings(
  findings: ReadonlyArray<OfficialSelectorFinding>,
  context: { readonly covered: ReadonlySet<string>; readonly correction: boolean },
): ReadonlyArray<OfficialSelectorFinding> {
  return findings.filter((finding) => {
    if (finding.code === "content_unchecked") return false;
    if (!context.covered.has(finding.templateKey)) return false;
    if (
      context.correction &&
      (finding.code === "several_published" || finding.code === "content_differs")
    ) {
      return false;
    }
    return true;
  });
}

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
    /** The label of a draft that is in the way, when one is. */
    readonly openDraftLabel: string | null;
  };
  readonly fingerprint: string;
  readonly outcome: OfficialSurveyImportOutcome;
  /** Only on an apply. `false` with a reason when the instrument was answered rather than written. */
  readonly applied: boolean;
  readonly reason: string | null;
  readonly versionId: string | null;
  readonly publishedAs: string | null;
  /**
   * The delivery position this apply **finished declaring** on an instrument that had none
   * (ADR-049), or null when there was nothing to finish — which is every plan, every new
   * instrument, and every re-run over a project whose order is already declared.
   */
  readonly deliveryOrdinalCompleted: number | null;
  /** Si este importe puso al día el nombre operativo del instrumento. */
  readonly renamed: boolean;
}

export interface OfficialSurveySelectorView {
  readonly templates: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly versions: ReadonlyArray<{ readonly label: string; readonly status: string }>;
  }>;
  /**
   * Anything in the selector that a campaign could wrongly pick. The requirement is not «the three
   * were written» but «the three are what is there»: a leftover draft, a training version, or a
   * published version whose questions are not the delivered ones, is a wrong form a technician can
   * be sent out with.
   */
  readonly findings: ReadonlyArray<OfficialSelectorFinding>;
}

/**
 * Two refusals the surface has to be able to say in the reader's language.
 *
 * Both are `InvalidInput`, so nothing about how a caller handles a domain error changes; what the
 * subclass adds is a name the web action can switch on. The alternative was matching on the
 * message, which is an English sentence — and an English sentence is exactly what must not reach a
 * Spanish screen (ADR-025).
 */
export class OfficialSurveyApprovalStale extends InvalidInput {
  constructor(message: string) {
    super(message);
    this.name = "OfficialSurveyApprovalStale";
  }
}

export class OfficialSurveyRunBlocked extends InvalidInput {
  constructor(message: string) {
    super(message);
    this.name = "OfficialSurveyRunBlocked";
  }
}

/**
 * The three things an approved run can do, and never two of them by accident.
 *
 * `complete_order` is the one that writes no questionnaire at all: the delivery is already here,
 * identical, and what is missing is the **position** of one or more of its instruments — which is
 * the state of every project loaded before ADR-049. It is a separate action rather than a silent
 * repair inside an import that was approved for something else, and it is offered only when there
 * is nothing else to do.
 */
export type OfficialSurveyApprovedAction =
  "publish" | "publish_next_version" | "complete_order" | "rename_instruments";

export interface OfficialSurveyApproval {
  /** Binds this project, this delivery, this state and the action below. */
  readonly fingerprint: string;
  readonly action: OfficialSurveyApprovedAction;
}

export interface OfficialSurveyImportResult {
  readonly mode: "plan" | "apply";
  /** The delivery's own fingerprint: the definitions, and nothing about any project. */
  readonly runFingerprint: string;
  /** The single action this plan offers, or `null` when it offers none. */
  readonly approval: OfficialSurveyApproval | null;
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

function requireProject(ctx: RequestContext): string {
  if (!ctx.projectId) throw new InvalidInput("this action needs a project context");
  return ctx.projectId;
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

/* ---------------------------------------------------------------------------------------------
 * what is published here, and does it ask what the delivery asks
 * ------------------------------------------------------------------------------------------ */

/**
 * For one template: the published versions whose **content** is this delivery's.
 *
 * `checked` is false for a questionnaire this run did not read — the caller named one document and
 * the other two were never compared against anything. Saying nothing about them would read as
 * saying they are right, which is the mistake the count-only selector made in a louder way.
 */
export interface VerifiedTemplate {
  readonly checked: boolean;
  readonly matching: ReadonlySet<string>;
  /**
   * Cómo se llaman hoy las campañas **sin cerrar** de esta plantilla.
   *
   * El título operativo vive en dos sitios: la plantilla y el nombre de la campaña que la
   * reparte, y la web lee el segundo en cuatro pantallas. Comparar sólo la plantilla dejaba la
   * vista previa diciendo «nada que hacer» con el título retirado a la vista en todas ellas. Las
   * cerradas no se miran: una campaña cerrada es historia y conserva el nombre con el que cerró.
   */
  readonly openCampaignNames: ReadonlyArray<string>;
}

export type VerifiedPublications = ReadonlyMap<string, VerifiedTemplate>;

async function verifyPublished(
  tx: DbTx,
  ctx: RequestContext,
  planned: ReadonlyArray<Planned>,
  view: SurveyAuthoringView,
): Promise<VerifiedPublications> {
  const verified = new Map<string, VerifiedTemplate>();
  for (const template of view.templates) {
    verified.set(template.key, { checked: false, matching: new Set(), openCampaignNames: [] });
  }
  for (const plan of planned) {
    const template = view.templates.find((t) => t.key === plan.built.templateKey);
    if (template === undefined) continue;
    const matching = new Set<string>();
    /*
     * One definition at a time, read in full. The selector summary carries a question count and
     * not the questions, and «same count» is not «same questionnaire» — which is exactly how a
     * project holding a different v1 of one sheet reported a clean selector.
     */
    for (const version of template.versions.filter((v) => v.status === "PUBLISHED")) {
      const selection = await loadSurveyAuthoringInTx(tx, ctx, version.id);
      if (
        selection.selected &&
        sameOfficialDefinition(plan.built, selection.selected.definition as unknown as Json)
      ) {
        matching.add(version.id);
      }
    }
    const campaigns = await tx.execute(sql`
      select c.name
        from app.survey_campaign c
        join app.survey_version v on v.tenant_id = c.tenant_id and v.id = c.survey_version_id
       where c.tenant_id = ${ctx.tenantId}
         and c.project_id = ${requireProject(ctx)}
         and v.template_id = ${template.id}
         and c.status <> 'CLOSED'
    `);
    verified.set(template.key, {
      checked: true,
      matching,
      openCampaignNames: campaigns.rows.map((row) => String((row as { name: unknown }).name)),
    });
  }
  return verified;
}

export function officialSelectorFindings(
  view: SurveyAuthoringView,
  verified: VerifiedPublications,
): ReadonlyArray<OfficialSelectorFinding> {
  const findings: OfficialSelectorFinding[] = [];
  const expected = new Set(OFFICIAL_SURVEYS.map((survey) => survey.templateKey));
  for (const template of view.templates) {
    if (!expected.has(template.key)) {
      findings.push({ code: "not_delivered", templateKey: template.key });
      continue;
    }
    const published = template.versions.filter((v) => v.status === "PUBLISHED");
    const drafts = template.versions.filter((v) => v.status === "DRAFT");
    if (published.length === 0) findings.push({ code: "no_published", templateKey: template.key });
    if (published.length > 1) {
      findings.push({
        code: "several_published",
        templateKey: template.key,
        labels: published.map((v) => v.versionLabel),
      });
    }
    for (const draft of drafts) {
      findings.push({ code: "draft_open", templateKey: template.key, label: draft.versionLabel });
    }

    const check = verified.get(template.key);
    if (check === undefined || !check.checked) {
      if (published.length > 0)
        findings.push({ code: "content_unchecked", templateKey: template.key });
      continue;
    }
    for (const version of published) {
      if (!check.matching.has(version.id)) {
        findings.push({
          code: "content_differs",
          templateKey: template.key,
          label: version.versionLabel,
        });
      }
    }
  }
  for (const survey of OFFICIAL_SURVEYS) {
    if (!view.templates.some((template) => template.key === survey.templateKey)) {
      findings.push({ code: "missing", templateKey: survey.templateKey });
    }
  }
  return findings;
}

function selectorOf(
  view: SurveyAuthoringView,
  verified: VerifiedPublications,
): OfficialSurveySelectorView {
  return {
    templates: view.templates.map((template) => ({
      key: template.key,
      name: template.name,
      versions: template.versions.map((v) => ({ label: v.versionLabel, status: v.status })),
    })),
    findings: officialSelectorFindings(view, verified),
  };
}

/* ---------------------------------------------------------------------------------------------
 * this instrument, against this project
 * ------------------------------------------------------------------------------------------ */

interface Resolved {
  readonly templateId: string | null;
  /** The position this project's instrument carries today, or null when it carries none. */
  readonly deliveryOrdinal: number | null;
  /** The position this run would finish declaring, or null when there is nothing to finish. */
  readonly ordinalToDeclare: number | null;
  readonly versions: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly status: string;
  }>;
  readonly alreadyPublishedAs: string | null;
  readonly openDraftLabel: string | null;
  /**
   * El título que este proyecto debería llevar, cuando no es el que lleva.
   *
   * El nombre no está en la definición ni en su hash, así que puede ponerse al día sobre una
   * versión ya congelada. Va **en la aprobación** porque es lo que la ejecución escribiría: una
   * vista previa que no lo nombrase estaría pidiendo permiso para otra cosa.
   */
  readonly nameToCorrect: string | null;
  readonly outcome: OfficialSurveyImportOutcome;
}

/**
 * Pure: the project has already been read, and every published definition already compared.
 *
 * The order of the branches is the decision. A draft that this run did not open takes precedence
 * over «this would be the next version», because reusing it was how an operator's unfinished work
 * got its content replaced and published under their name.
 */
function resolveAgainstProject(
  plan: Planned,
  view: SurveyAuthoringView,
  verified: VerifiedPublications,
): Resolved {
  const declared = deliveryOrdinalOf(plan.built.documentId);
  const template = view.templates.find((t) => t.key === plan.built.templateKey) ?? null;
  if (template === null) {
    return {
      templateId: null,
      deliveryOrdinal: null,
      /* Nothing to finish: a questionnaire this run creates is created with its position. */
      ordinalToDeclare: null,
      versions: [],
      alreadyPublishedAs: null,
      openDraftLabel: null,
      // Una plantilla que todavía no existe se creará con su nombre: no hay nada que corregir.
      nameToCorrect: null,
      outcome: "would_create",
    };
  }

  const versions = template.versions.map((v) => ({
    id: v.id,
    label: v.versionLabel,
    status: v.status,
  }));
  const published = template.versions.filter((v) => v.status === "PUBLISHED");
  const draft = template.versions.find((v) => v.status === "DRAFT") ?? null;
  const matching = verified.get(template.key)?.matching ?? new Set<string>();
  const alreadyPublishedAs =
    published.find((version) => matching.has(version.id))?.versionLabel ?? null;

  const outcome: OfficialSurveyImportOutcome =
    alreadyPublishedAs !== null
      ? "already_published"
      : draft !== null
        ? "blocked_by_draft"
        : published.length > 0
          ? "needs_new_version"
          : "would_add_version";

  return {
    templateId: template.id,
    deliveryOrdinal: template.deliveryOrdinal,
    ordinalToDeclare: template.deliveryOrdinal === null ? declared : null,
    versions,
    alreadyPublishedAs,
    openDraftLabel: draft?.versionLabel ?? null,
    nameToCorrect:
      template.name === plan.built.name &&
      (verified.get(template.key)?.openCampaignNames ?? []).every(
        (name) => name === plan.built.name,
      )
        ? null
        : plan.built.name,
    outcome,
  };
}

/* ---------------------------------------------------------------------------------------------
 * the approval: this operation, in this project, over this state
 * ------------------------------------------------------------------------------------------ */

/**
 * The version marker is part of the digest on purpose: it is what makes an approval minted by a
 * previous shape of this file refuse rather than coincide.
 */
const APPROVAL_SHAPE = "official-survey-approval/1";

function approvalFingerprint(input: {
  readonly ctx: RequestContext;
  readonly specification: Json;
  readonly documents: ReadonlyArray<string>;
  readonly newVersion: boolean;
  readonly planned: ReadonlyArray<Planned>;
  readonly resolved: ReadonlyArray<Resolved>;
}): string {
  return createHash("sha256")
    .update(
      canonicalJson({
        shape: APPROVAL_SHAPE,
        tenantId: input.ctx.tenantId,
        projectId: input.ctx.projectId ?? null,
        documents: input.documents,
        newVersion: input.newVersion,
        /*
         * The screen promises that a change to the file invalidates the approval, so the whole
         * specification is in the digest and not only the parts the builder happens to read.
         */
        specification: canonicalJson(input.specification),
        instruments: input.planned.map((plan, index) => ({
          documentId: plan.built.documentId,
          templateKey: plan.built.templateKey,
          definition: plan.fingerprint,
          /*
           * The whole hash, not the twelve characters a description quotes. Replacing the last
           * fifty-two of them left the definition — and therefore the old fingerprint — identical.
           */
          sourceFile: String(plan.document["source_file"] ?? ""),
          sourceSha256: String(plan.document["source_sha256"] ?? ""),
          state: input.resolved[index] ?? null,
        })),
      }),
    )
    .digest("hex");
}

/**
 * Which single action this plan offers, if any.
 *
 * A draft in the way offers nothing: resolving it is somebody's decision and a new preview is the
 * only honest next step. Nothing to write offers `complete_order` when a position is still
 * missing, and nothing at all when the delivery is here, identical, and in its declared order.
 */
function actionFor(resolved: ReadonlyArray<Resolved>): OfficialSurveyApprovedAction | null {
  if (resolved.some((r) => r.outcome === "blocked_by_draft")) return null;
  const toWrite = resolved.filter((r) => r.outcome !== "already_published");
  if (toWrite.length === 0) {
    /*
     * The delivery is already here and identical, so there is no version to write. There may
     * still be a **position** to declare, and that is an offer rather than a repair nobody asked
     * for: an operator previews it, sees which instruments it names, and approves it.
     */
    if (resolved.some((r) => r.ordinalToDeclare !== null)) return "complete_order";
    /*
     * Y el caso que faltaba: la entrega está, idéntica y en su orden, y el **título** que este
     * proyecto muestra ya no es el que el producto usa. Coordinación pidió el 17 dic 2026 retirar
     * «/ ADQUISICIÓN DE TIERRAS» del título operativo; sin esta rama, el importe contestaba «nada
     * que hacer» y el título retirado seguía en la plantilla y en el nombre de la campaña abierta,
     * que es lo que cuatro pantallas de la web leen. Es una acción propia porque escribe algo —y
     * por tanto se aprueba— y porque no publica ninguna versión: la definición no se toca.
     */
    return resolved.some((r) => r.nameToCorrect !== null) ? "rename_instruments" : null;
  }
  return toWrite.some((r) => r.outcome === "needs_new_version")
    ? "publish_next_version"
    : "publish";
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
  requireProject(ctx);

  const { planned, runFingerprint } = planOfficialSurveyDefinitions(request);

  /*
   * One transaction for the preview too: the list of versions and each definition read in it
   * describe the project at one instant, and the approval is a statement about that instant.
   */
  return withDbContext(db, ctx, async (tx) => {
    const view = await loadSurveyAuthoringInTx(tx, ctx);
    const verified = await verifyPublished(tx, ctx, planned, view);
    const resolved = planned.map((plan) => resolveAgainstProject(plan, view, verified));
    const action = actionFor(resolved);
    const documents = planned.map((plan) => plan.built.documentId);

    return {
      mode: "plan" as const,
      runFingerprint,
      approval:
        action === null
          ? null
          : {
              action,
              fingerprint: approvalFingerprint({
                ctx,
                specification: request.specification,
                documents,
                newVersion: action === "publish_next_version",
                planned,
                resolved,
              }),
            },
      instruments: planned.map((plan, index) =>
        instrumentOf(plan, resolved[index] as Resolved, {
          applied: false,
          reason: null,
          versionId: null,
          publishedAs: null,
        }),
      ),
      selector: selectorOf(view, verified),
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * apply
 * ------------------------------------------------------------------------------------------ */

export interface ApplyOfficialSurveyImportRequest extends OfficialSurveyImportRequest {
  /** The fingerprint the plan's approval carried. A different one refuses the whole run. */
  readonly approvedFingerprint: string;
  /**
   * Open the next version of a template whose published one differs. Without it such an instrument
   * refuses, because a published version is frozen and its answers keep it. It is part of the
   * approval, so it is the action that was reviewed rather than a flag added at the click.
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
   * a transaction is opened rather than after.
   */
  requirePermission(ctx, "field.instruments.publish");
  const projectId = requireProject(ctx);

  const { planned, runFingerprint } = planOfficialSurveyDefinitions(request);
  const newVersion = request.newVersion === true;
  const documents = planned.map((plan) => plan.built.documentId);

  return withDbContext(db, ctx, async (tx) => {
    /*
     * Before anything is read. Two operators who both read «nothing is published here» would both
     * write; the second one waits here instead, and then sees what the first committed.
     */
    await lockProjectForOperationChange(tx, ctx.tenantId, projectId);

    const before = await loadSurveyAuthoringInTx(tx, ctx);
    const verified = await verifyPublished(tx, ctx, planned, before);
    const resolved = planned.map((plan) => resolveAgainstProject(plan, before, verified));

    /*
     * The approval is re-derived from the state inside the lock, not from the state the preview
     * saw. A project that changed between the two — a version published, a draft opened, the
     * delivery edited — no longer matches what was approved, and the run refuses with nothing
     * written. Which is also what makes a retry safe: it is a fresh preview, a fresh approval.
     */
    const expected = approvalFingerprint({
      ctx,
      specification: request.specification,
      documents,
      newVersion,
      planned,
      resolved,
    });
    if (request.approvedFingerprint !== expected) {
      throw new OfficialSurveyApprovalStale(
        "this operation is not the one that was approved: the project, the delivery, the action " +
          "or what is already published here is not what the preview described. Preview it again " +
          "and approve what it shows.",
      );
    }

    /*
     * All of it, or none of it. A conflict on the third sheet used to leave the first two
     * published, which is a project nobody planned and a selector holding two new questionnaires
     * beside one from before.
     */
    const blocking = planned
      .map((plan, index) => ({ plan, state: resolved[index] as Resolved }))
      .filter(
        ({ state }) =>
          state.outcome === "blocked_by_draft" ||
          (state.outcome === "needs_new_version" && !newVersion),
      );
    if (blocking.length > 0) {
      throw new OfficialSurveyRunBlocked(
        "nothing was written, because this run cannot be completed as approved — " +
          blocking
            .map(({ plan, state }) =>
              state.outcome === "blocked_by_draft"
                ? `${plan.built.templateKey} has an open draft (${state.openDraftLabel ?? "?"}) ` +
                  "that this import did not write: resolve it and preview again"
                : `${plan.built.templateKey} already has a published version that differs, and ` +
                  "a correction is the next version",
            )
            .join(" · "),
      );
    }

    const instruments: OfficialSurveyImportInstrument[] = [];
    for (const [index, plan] of planned.entries()) {
      const state = resolved[index] as Resolved;

      /*
       * An instrument this project already holds may have been registered before a position could
       * be declared at all, and one with no position sorts last on both clients. The loader knows
       * where this sheet comes in the delivery it was handed, and the correspondence is the one
       * this run has just verified — this document, this questionnaire — so it finishes it.
       *
       * Idempotent and narrow: only `null` is written to, no version is created, no answer is
       * touched, and a position another instrument already holds is left alone and reported. See
       * `completeDeliveryOrdinalInTx`. It runs **before** the `already_published` branch on
       * purpose: a re-import that writes nothing is exactly the case where the order of a project
       * loaded by an earlier version of this code can still be completed.
       */
      let ordinalCompleted: number | null = null;
      const ordinal = deliveryOrdinalOf(plan.built.documentId);
      if (state.templateId !== null && ordinal !== null) {
        const outcome = await completeDeliveryOrdinalInTx(tx, ctx, {
          templateId: state.templateId,
          ordinal,
        });
        ordinalCompleted = outcome === "completed" ? ordinal : null;
      }

      /*
       * El nombre operativo, puesto al día antes de escribir nada más.
       *
       * Un instrumento que ya existe conservaba el nombre con que se cargó, así que la ficha de
       * áreas afectadas seguía leyéndose con *«/ ADQUISICIÓN DE TIERRAS»* en cada pantalla por más
       * veces que se re-importara. Renombrar no toca ninguna versión publicada: el nombre no está
       * en la definición ni en su hash (`renameSurveyTemplateInTx` explica por qué).
       *
       * Va **antes** de la rama `already_published`, por la misma razón que el ordinal: una
       * ficha cuya definición no cambió también tiene que dejar de repetir el título viejo, y si
       * esto estuviera después nunca se renombraría a la única que no necesita versión nueva.
       */
      let renamed: "renamed" | "unchanged" = "unchanged";
      if (state.templateId !== null) {
        renamed = await renameSurveyTemplateInTx(tx, ctx, {
          templateId: state.templateId,
          name: plan.built.name,
        });
        /*
         * Y el mismo título en la campaña abierta, que es donde cuatro pantallas de la web lo
         * leen. No sustituye la campaña ni la mueve de versión: sólo deja de decir de la misma
         * ficha dos cosas distintas según dónde se mire.
         */
        await renameOpenCampaignsOfTemplateInTx(tx, ctx, {
          templateId: state.templateId,
          name: plan.built.name,
        });
      }

      if (state.outcome === "already_published") {
        instruments.push(
          instrumentOf(plan, state, {
            applied: false,
            reason: `already published as ${state.alreadyPublishedAs ?? "?"}`,
            versionId: null,
            publishedAs: state.alreadyPublishedAs,
            deliveryOrdinalCompleted: ordinalCompleted,
            renamed: renamed === "renamed",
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
      if (state.templateId === null) {
        const created = await createSurveyTemplateInTx(tx, ctx, {
          key: plan.built.templateKey,
          name: plan.built.name,
          description: plan.built.description,
          transcribedFrom,
          /* The sheet's place in the delivery, so every surface offers the three in that order. */
          deliveryOrdinal: deliveryOrdinalOf(plan.built.documentId),
        });
        versionId = created.versionId;
      } else {
        const created = await createSurveyDraftInTx(tx, ctx, {
          templateId: state.templateId,
          copyFromVersionId: null,
          transcribedFrom,
        });
        versionId = created.versionId;
      }

      await saveSurveyDefinitionInTx(tx, ctx, {
        versionId,
        definition: { questions: plan.built.questions } as never,
      });
      const published = await publishSurveyVersionInTx(tx, ctx, { versionId });
      instruments.push(
        instrumentOf(plan, state, {
          applied: true,
          reason: null,
          versionId,
          publishedAs: published.versionLabel,
          deliveryOrdinalCompleted: ordinalCompleted,
          renamed: renamed === "renamed",
        }),
      );
    }

    /* Read back, because «what is in the selector now» is the question the run has to answer. */
    const after = await loadSurveyAuthoringInTx(tx, ctx);
    const verifiedAfter = await verifyPublished(tx, ctx, planned, after);
    return {
      mode: "apply" as const,
      runFingerprint,
      /* The operation is done; there is nothing left to approve. */
      approval: null,
      instruments,
      selector: selectorOf(after, verifiedAfter),
    };
  });
}

/* ---------------------------------------------------------------------------------------------
 * shared
 * ------------------------------------------------------------------------------------------ */

function instrumentOf(
  plan: Planned,
  resolved: Resolved,
  applied: {
    readonly applied: boolean;
    readonly reason: string | null;
    readonly versionId: string | null;
    readonly publishedAs: string | null;
    readonly deliveryOrdinalCompleted?: number | null;
    readonly renamed?: boolean;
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
      versions: resolved.versions.map((v) => ({ label: v.label, status: v.status })),
      alreadyPublishedAs: resolved.alreadyPublishedAs,
      openDraftLabel: resolved.openDraftLabel,
    },
    fingerprint: plan.fingerprint,
    outcome: resolved.outcome,
    deliveryOrdinalCompleted: applied.deliveryOrdinalCompleted ?? null,
    renamed: applied.renamed ?? false,
    ...applied,
  };
}
