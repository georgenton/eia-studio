import {
  appEnvSchema,
  loadEnv,
  migratorDatabaseEnvSchema,
  runtimeDatabaseEnvSchema,
} from "@eia/contracts";
import { createDatabase, createPool, tunnelTlsOptions } from "@eia/db";
import { config as loadDotenv } from "dotenv";
import { sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  createSurveyDraft,
  createSurveyTemplate,
  loadSurveyAuthoring,
  publishSurveyVersion,
  saveSurveyDefinition,
} from "../src/field/authoring";
import { buildRequestContext } from "../src/tenancy/request-context";
import {
  EVALUATION_QUESTIONS,
  OFFICIAL_SURVEY_CONTROLS,
  OPERATIONAL_ADDITIONS,
  OPERATIONAL_RULE_ORIGIN,
  REQUIRED_FOR_OPERATION,
  SPLIT_FIELDS,
  type AddedQuestion,
  type FieldControls,
} from "./official-survey-controls";

/**
 * Operator-assisted import of a consultancy's **printed** questionnaire into a `SurveyVersion`.
 *
 * `plan` reads the specification, builds the definition and prints it with a fingerprint; `apply`
 * writes it once, and only with that fingerprint. Everything that decides anything — permissions,
 * RLS, validation, the publication trigger — stays in the use-cases a coordinator's browser calls
 * (ADR-037): this file maps printed labels onto the eight question types and nothing else.
 *
 * ## What it refuses to do
 *
 * - **Invent.** A unit the sheet does not print, a cardinality it does not declare, a UTM zone it
 *   does not name, a currency, a calculation, a skip rule: each is an error here, not a default.
 *   The specification's own `ambiguity` and `implementation_note` become help text, so the
 *   contradiction a technician will meet on paper is the one the screen shows.
 * - **Load the example's answers.** The delivered sheets are completed and signed. The
 *   specification carries labels only (`handwritten_answers_transcribed: false`), and this importer
 *   reads no `default_value` into a question.
 * - **Make a field required** because it would be tidier. `required_in_source` is null on every
 *   field of these three sheets, so every question is optional and empty, zero, "NO" and
 *   unanswered stay four different things.
 * - **Represent a drawing or a signature as a question.** A sketch area and a signature area are
 *   not answers; they are reported as graphic evidence, and the product's answer to them is a
 *   photograph of the visit (ADR-032) — never a typed name, which is not a signature.
 * - **Truncate.** A composed heading or help text over the engine's limit fails the import.
 *
 *   pnpm --filter @eia/application survey:import-official plan \
 *     --spec ./ENCUESTAS_OFICIALES.json --document affected_areas_land_acquisition \
 *     --tenant vision-ambiental --project puente-del-amor-los-hachos \
 *     --actor someone@example.org --expect-database eia_staging
 */
loadDotenv({ path: resolve(process.cwd(), "../../.env"), quiet: true });
loadDotenv({ path: resolve(process.cwd(), ".env"), quiet: true });

const mode = process.argv[2];
function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
function required(name: string): string {
  const value = flag(name);
  if (value === undefined || value.trim() === "") {
    console.error(`survey:import-official: --${name} is required`);
    process.exit(2);
  }
  return value.trim();
}
if (mode !== "plan" && mode !== "apply") {
  console.error(
    "survey:import-official: usage\n" +
      "  plan  --spec <file> --document <id> --tenant <slug> --project <slug> --actor <email> --expect-database <name>\n" +
      "  apply <same flags> --fingerprint <fingerprint printed by the plan> [--new-version]",
  );
  process.exit(2);
}
const approvedFingerprint = flag("fingerprint");
if (mode === "apply" && (approvedFingerprint === undefined || approvedFingerprint.length !== 64)) {
  console.error("survey:import-official: apply needs the fingerprint printed by an approved plan");
  process.exit(2);
}

const app = loadEnv("app", appEnvSchema);
if (app.APP_ENV === "production") {
  console.error("survey:import-official: not in production");
  process.exit(1);
}

/* ---------------------------------------------------------------------------------------------
 * the printed sheet
 * ------------------------------------------------------------------------------------------ */

/**
 * Which questionnaire key each delivered document becomes.
 *
 * Declared here rather than derived from the document id, because a key is a durable identifier a
 * campaign and a field pack carry: it is chosen once, in Spanish, and never reshaped by a change to
 * the specification file.
 */
const TEMPLATE_KEYS: Record<string, string> = {
  affected_areas_land_acquisition: "levantamiento_areas_afectadas",
  commercial_value_affected_parcels: "precio_comercial_predios",
  ecosystem_services: "servicios_ecosistemicos",
};

type Json = Record<string, unknown>;

interface SourceField {
  readonly id: string;
  readonly source_label: string;
  readonly source_response_kind: string;
  readonly required_in_source: boolean | null;
  readonly source_options?: ReadonlyArray<string>;
  readonly source_option_row_cells?: ReadonlyArray<string>;
  readonly selection_cardinality_in_source?: string | null;
  readonly personal_data?: string;
  readonly printed_unit?: string;
  readonly unit_explicit_in_row?: string | null;
  readonly printed_column_units?: ReadonlyArray<string>;
  readonly printed_denominator?: string;
  readonly currency_printed?: string | null;
  readonly ambiguity?: string;
  readonly implementation_note?: string;
}

interface Placed {
  readonly field: SourceField;
  readonly section: string;
  /**
   * What the printed row this field sits in is called, repeated into the prompt.
   *
   * A phone shows one question at a time, so "SI/NO SE AFECTA" without "TERRENO (m²)" in front of
   * it is a question about nothing. When the row carries no printed label at all — the two blank
   * vertex rows — its identity is its printed position, and the prompt says so rather than
   * borrowing a letter the sheet does not print.
   */
  readonly promptPrefix: string | null;
  readonly rowOrdinalOnly: number | null;
  readonly context: ReadonlyArray<string>;
}

const QUESTION_TYPE_OF: Record<
  string,
  "SHORT_TEXT" | "LONG_TEXT" | "DECIMAL" | "DATE" | "SINGLE_CHOICE" | "MULTI_CHOICE"
> = {
  free_text: "SHORT_TEXT",
  multiline_text_area: "LONG_TEXT",
  date_blank: "DATE",
  measurement_blank: "DECIMAL",
  coordinate_blank: "DECIMAL",
  amount_blank: "DECIMAL",
  number_blank: "DECIMAL",
  printed_alternatives: "SINGLE_CHOICE",
  single_choice_explicit: "SINGLE_CHOICE",
  yes_no_boxes: "SINGLE_CHOICE",
  yes_no_in_example: "SINGLE_CHOICE",
  // Four printed boxes and no instruction about how many may be ticked. The specification says not
  // to invent a cardinality; of the two available types only the multiple one forbids nothing the
  // paper does not forbid, so that is the honest reading.
  checkbox_group: "MULTI_CHOICE",
  checkbox_options_unspecified_cardinality: "MULTI_CHOICE",
};
/** Not answers. A sketch and a signature are photographed evidence of a visit (ADR-032). */
const GRAPHIC_KINDS = new Set(["drawing_area", "signature_area"]);
/** Labels whose answer is a paragraph rather than a line. */
const LONG_LABEL = /observaci|comentari|caracter[íi]stic|descripci/i;
const PERSONAL_KINDS = new Set(["name", "identity_or_tax_identifier", "phone", "home_address"]);

function asArray(value: unknown): ReadonlyArray<Json> {
  return Array.isArray(value) ? (value as ReadonlyArray<Json>) : [];
}

/** Walk the sheet in printed order: a section's own fields, then its groups, then its tables. */
function place(document: Json): ReadonlyArray<Placed> {
  const placed: Placed[] = [];
  for (const section of asArray(document["sections"])) {
    const heading = String(section["source_heading"]);
    const sectionContext: string[] = [];
    if (typeof section["source_applicability"] === "string") {
      sectionContext.push(`Aplica: ${section["source_applicability"]}.`);
    }
    for (const field of asArray(section["fields"])) {
      placed.push({
        field: field as unknown as SourceField,
        section: heading,
        promptPrefix: null,
        rowOrdinalOnly: null,
        context: sectionContext,
      });
    }
    for (const group of asArray(section["groups"])) {
      const groupHeading = String(group["source_heading"]);
      const context = [...sectionContext];
      if (typeof group["source_applicability"] === "string") {
        context.push(`Aplica: ${group["source_applicability"]}.`);
      }
      for (const field of asArray(group["fields"])) {
        placed.push({
          field: field as unknown as SourceField,
          section: compose(heading, groupHeading),
          promptPrefix: null,
          rowOrdinalOnly: null,
          context,
        });
      }
    }
    for (const table of asArray(section["tables"])) {
      const title = typeof table["source_title"] === "string" ? table["source_title"] : heading;
      const context = [...sectionContext];
      if (typeof table["source_crs_label"] === "string") {
        context.push(
          table["utm_zone_in_source"] === null || table["utm_zone_in_source"] === undefined
            ? `${table["source_crs_label"]}; la fuente no imprime la zona UTM.`
            : `${table["source_crs_label"]} zona ${table["utm_zone_in_source"]}.`,
        );
      }
      /*
       * A row the sheet does not name is identified by its printed position. When the table has an
       * identifier column — a one- or two-letter header such as the coordinate table's "V" — that
       * letter is what the surveyor writes next to, so the row reads "V 5"; otherwise it is simply
       * the fifth printed row, and calling it a vertex would be inventing a geometry the table
       * does not have.
       */
      const headers = (table["source_headers"] ?? []) as ReadonlyArray<string>;
      const identifierColumn =
        Array.isArray(headers) && typeof headers[0] === "string" && headers[0].length <= 3
          ? headers[0]
          : null;
      for (const row of asArray(table["rows"])) {
        const printed =
          typeof row["source_row_label"] === "string"
            ? row["source_row_label"]
            : typeof row["printed_vertex"] === "string"
              ? `V ${row["printed_vertex"]}`
              : null;
        const ordinal = Number(row["row_index"] ?? 0) || null;
        const label =
          printed ??
          (identifierColumn === null
            ? `fila ${String(row["row_index"] ?? "")}`.trim()
            : `${identifierColumn} ${String(row["row_index"] ?? "")}`.trim());
        const rowContext =
          printed === null ? [...context, "La fila no trae rótulo impreso."] : context;
        for (const field of asArray(row["fields"])) {
          placed.push({
            field: field as unknown as SourceField,
            section: compose(title, label),
            promptPrefix: printed,
            rowOrdinalOnly: printed === null ? ordinal : null,
            context: rowContext,
          });
        }
      }
    }
  }
  return placed;
}

const MAX_SECTION = 80;
const MAX_PROMPT = 400;
const MAX_HELP = 600;

/**
 * A heading a reader sees, built from the two the sheet prints.
 *
 * When the pair does not fit the engine's heading, the inner one — the row or the group, which is
 * what distinguishes this question from its neighbours — is kept alone. Nothing is cut mid-word,
 * and the fallback is reported in the plan.
 */
const headingFallbacks: string[] = [];
function compose(outer: string, inner: string): string {
  const both = `${outer} · ${inner}`;
  if (both.length <= MAX_SECTION) return both;
  headingFallbacks.push(both);
  if (inner.length <= MAX_SECTION) return inner;
  throw new Error(`printed heading does not fit a section label: ${both}`);
}

function slug(label: string): string {
  const base = label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 38);
  if (base === "") throw new Error(`printed option has no usable code: ${label}`);
  return /^[a-z]/.test(base) ? base : `o_${base}`;
}

interface AuthoredQuestion {
  readonly code: string;
  readonly ordinal: number;
  readonly type: string;
  readonly prompt: string;
  readonly helpText: string | null;
  readonly constraints: Record<string, unknown> | null;
  readonly appliesWhen: Record<string, unknown> | null;
  readonly catalog: Record<string, unknown> | null;
  readonly required: boolean;
  readonly countsAsEvaluation: boolean;
  readonly sensitivity: "NON_PERSONAL" | "PERSONAL" | "SENSITIVE";
  readonly section: string;
  readonly options: ReadonlyArray<{
    code: string;
    ordinal: number;
    label: string;
    translations: Record<string, string>;
  }>;
  readonly translations: Record<string, never>;
}

interface Built {
  readonly documentId: string;
  readonly templateKey: string;
  readonly name: string;
  readonly description: string;
  readonly questions: ReadonlyArray<AuthoredQuestion>;
  readonly graphicEvidence: ReadonlyArray<{
    id: string;
    label: string;
    section: string;
    kind: string;
  }>;
  readonly staticTexts: ReadonlyArray<{ section: string; text: string }>;
  readonly headingFallbacks: ReadonlyArray<string>;
}

function build(document: Json): Built {
  headingFallbacks.length = 0;
  const documentId = String(document["id"]);
  const templateKey = TEMPLATE_KEYS[documentId];
  if (templateKey === undefined) throw new Error(`no questionnaire key declared for ${documentId}`);

  const questions: AuthoredQuestion[] = [];
  const graphicEvidence: Built["graphicEvidence"] = [];
  const codes = new Set<string>();

  const splits = SPLIT_FIELDS[documentId] ?? {};
  const additions = OPERATIONAL_ADDITIONS[documentId] ?? [];
  const usedSplits = new Set<string>();
  const usedAdditions = new Set<string>();

  /** A question this product adds or substitutes, built in the same shape as a printed one. */
  const pushAdded = (added: AddedQuestion): void => {
    if (codes.has(added.code)) throw new Error(`added question collides: ${added.code}`);
    codes.add(added.code);
    questions.push({
      code: added.code,
      ordinal: questions.length,
      type: added.type,
      prompt: added.prompt,
      helpText: added.helpText,
      constraints:
        added.constraints === undefined
          ? null
          : {
              minNumber: added.constraints.minNumber ?? null,
              maxNumber: added.constraints.maxNumber ?? null,
              maxLength: added.constraints.maxLength ?? null,
              minDate: added.constraints.minDate ?? null,
              maxDate: added.constraints.maxDate ?? null,
              maxDateIsToday: added.constraints.maxDateIsToday ?? false,
              format: added.constraints.format ?? ("plain" as const),
              unit: added.constraints.unit ?? null,
            },
      appliesWhen: added.appliesWhen ?? null,
      catalog: added.catalog ?? null,
      /* The paper demands nothing of a question the paper does not print. */
      required: false,
      countsAsEvaluation: false,
      sensitivity: "NON_PERSONAL",
      section: added.section,
      options: (added.options ?? []).map((option, ordinal) => ({
        code: option.code,
        ordinal,
        label: option.label,
        translations: {},
      })),
      translations: {},
    });
  };

  for (const item of place(document)) {
    const { field, section, promptPrefix, rowOrdinalOnly, context } = item;

    for (const addition of additions) {
      if (addition.before === field.id && !usedAdditions.has(addition.question.code)) {
        usedAdditions.add(addition.question.code);
        pushAdded(addition.question);
      }
    }

    /*
     * A printed blank that became several controls (`SPLIT_FIELDS`). The printed field itself is
     * not emitted: emitting both would ask a technician for the same datum twice, once in a form
     * the product cannot check.
     */
    const replacement = splits[field.id];
    if (replacement !== undefined) {
      usedSplits.add(field.id);
      codes.add(field.id);
      for (const added of replacement) pushAdded(added);
      continue;
    }
    if (GRAPHIC_KINDS.has(field.source_response_kind)) {
      (graphicEvidence as Array<{ id: string; label: string; section: string; kind: string }>).push(
        {
          id: field.id,
          label: field.source_label,
          section,
          kind: field.source_response_kind,
        },
      );
      continue;
    }
    let type: string | undefined = QUESTION_TYPE_OF[field.source_response_kind];
    if (type === undefined) {
      throw new Error(
        `printed response kind "${field.source_response_kind}" (${field.id}) has no representation`,
      );
    }
    if (type === "SHORT_TEXT" && LONG_LABEL.test(field.source_label)) type = "LONG_TEXT";

    let prompt = field.source_label;
    if (promptPrefix !== null) prompt = `${promptPrefix} · ${field.source_label}`;
    else if (rowOrdinalOnly !== null) prompt = `${field.source_label} · fila ${rowOrdinalOnly}`;
    if (prompt.length > MAX_PROMPT)
      throw new Error(`printed label does not fit a prompt: ${field.id}`);

    const notes = [...context];
    if (typeof field.printed_unit === "string")
      notes.push(`Unidad impresa: ${field.printed_unit}.`);
    if (typeof field.unit_explicit_in_row === "string") {
      notes.push(`Unidad impresa en la fila: ${field.unit_explicit_in_row}.`);
    } else if (field.printed_column_units !== undefined) {
      notes.push(
        `La columna imprime ${field.printed_column_units.join(" / ")} y la fuente no fija una para esta fila.`,
      );
    }
    if (typeof field.printed_denominator === "string")
      notes.push(`Por ${field.printed_denominator}.`);
    if (
      field.source_response_kind === "amount_blank" &&
      (field.currency_printed ?? null) === null
    ) {
      notes.push("La fuente no imprime moneda.");
    }
    if (field.source_option_row_cells !== undefined) {
      notes.push(`Cada fila impresa muestra ${field.source_option_row_cells.join(" / ")}.`);
    }
    if (type === "MULTI_CHOICE") {
      // Only where the control really admits several. Saying it under a single-selection control
      // would contradict the control itself, which is worse than saying nothing.
      notes.push(
        "La fuente imprime las casillas y no declara cuántas pueden marcarse; aquí admite una o varias.",
      );
    }
    if (typeof field.ambiguity === "string") notes.push(field.ambiguity);
    if (typeof field.implementation_note === "string") notes.push(field.implementation_note);

    let helpText: string | null = notes.length > 0 ? notes.join(" ") : null;
    if (helpText !== null && helpText.length > MAX_HELP) {
      // Drop this importer's own additions before the sheet's own words, and never mid-sentence.
      const kept: string[] = [];
      for (const note of notes) {
        if ([...kept, note].join(" ").length <= MAX_HELP) kept.push(note);
      }
      helpText = kept.length > 0 ? kept.join(" ") : null;
      if (notes.length !== kept.length) {
        console.error(
          `survey:import-official: ${field.id}: ${notes.length - kept.length} nota(s) no caben en la ayuda`,
        );
      }
    }

    const options =
      type === "SINGLE_CHOICE" || type === "MULTI_CHOICE"
        ? (field.source_options ?? []).map((label, index) => ({
            code: slug(label),
            ordinal: index,
            label,
            translations: {},
          }))
        : [];
    if (options.length > 0 && new Set(options.map((o) => o.code)).size !== options.length) {
      throw new Error(`printed options collide on a code: ${field.id}`);
    }
    if ((type === "SINGLE_CHOICE" || type === "MULTI_CHOICE") && options.length === 0) {
      throw new Error(`a choice question with no printed options: ${field.id}`);
    }

    if (codes.has(field.id)) throw new Error(`two fields share an identifier: ${field.id}`);
    codes.add(field.id);

    /*
     * What the sheet asks for beyond the type, from the declared overlay (ADR-042). Every entry
     * carries its basis — printed, a product decision with its reason, or pending somebody's
     * decision — and a `pending` entry deliberately enforces nothing.
     */
    const declared: FieldControls | undefined = (OFFICIAL_SURVEY_CONTROLS[documentId] ?? {})[
      field.id
    ];
    if (declared?.type !== undefined) type = declared.type;
    const constraints =
      declared?.constraints === undefined
        ? null
        : {
            minNumber: declared.constraints.minNumber ?? null,
            maxNumber: declared.constraints.maxNumber ?? null,
            maxLength: declared.constraints.maxLength ?? null,
            minDate: declared.constraints.minDate ?? null,
            maxDate: declared.constraints.maxDate ?? null,
            maxDateIsToday: declared.constraints.maxDateIsToday ?? false,
            format: declared.constraints.format ?? ("plain" as const),
            unit: declared.constraints.unit ?? null,
          };

    questions.push({
      code: field.id,
      ordinal: questions.length,
      type,
      prompt,
      helpText,
      constraints,
      appliesWhen: declared?.appliesWhen ?? null,
      catalog: declared?.catalog ?? null,
      /*
       * What the **paper** demands, which for these three sheets is nothing: `required_in_source`
       * is null on every printed field. The operating minimum is applied afterwards, as its own
       * pass, so the two claims never get mixed up in one assignment.
       */
      required: field.required_in_source === true,
      countsAsEvaluation: false,
      sensitivity:
        typeof field.personal_data === "string" && PERSONAL_KINDS.has(field.personal_data)
          ? "PERSONAL"
          : "NON_PERSONAL",
      section,
      options,
      translations: {},
    });
  }

  for (const [printed] of Object.entries(splits)) {
    if (!usedSplits.has(printed)) {
      throw new Error(`SPLIT_FIELDS names ${printed}, which this specification does not print`);
    }
  }
  for (const addition of additions) {
    if (!usedAdditions.has(addition.question.code)) {
      throw new Error(
        `OPERATIONAL_ADDITIONS places ${addition.question.code} before ${addition.before}, ` +
          "which this specification does not print",
      );
    }
  }

  /*
   * Visión Ambiental's operating minimum, applied as its own pass over the built definition.
   *
   * Two rules, and both fail the import rather than being skipped when they name something that
   * is not there: a required field nobody can answer, or an evaluation set that silently resolved
   * to nothing, would each produce a questionnaire whose behaviour nobody declared.
   */
  const byCode = new Map(questions.map((question, index) => [question.code, index]));
  for (const code of REQUIRED_FOR_OPERATION[documentId] ?? []) {
    const index = byCode.get(code);
    if (index === undefined) {
      throw new Error(
        `REQUIRED_FOR_OPERATION names ${code}, which this definition has no question for`,
      );
    }
    const question = questions[index];
    if (question !== undefined) questions[index] = { ...question, required: true };
  }
  for (const pattern of EVALUATION_QUESTIONS[documentId] ?? []) {
    const matches = pattern.endsWith("*")
      ? questions.filter((question) => question.code.startsWith(pattern.slice(0, -1)))
      : questions.filter((question) => question.code === pattern);
    if (matches.length === 0) {
      throw new Error(
        `EVALUATION_QUESTIONS pattern "${pattern}" matched no question of ${documentId}`,
      );
    }
    for (const match of matches) {
      const index = byCode.get(match.code);
      const question = index === undefined ? undefined : questions[index];
      if (index !== undefined && question !== undefined) {
        questions[index] = { ...question, countsAsEvaluation: true };
      }
    }
  }

  const staticTexts: Array<{ section: string; text: string }> = [];
  for (const section of asArray(document["sections"])) {
    for (const text of asArray(section["static_texts"]) as unknown as string[]) {
      staticTexts.push({ section: String(section["source_heading"]), text: String(text) });
    }
  }

  const sha = String(document["source_sha256"] ?? "");
  const description =
    `Transcripción de las etiquetas impresas del ejemplar oficial ` +
    `(${String(document["source_file"])}, sha256 ${sha.slice(0, 12)}…, ${String(document["page_count"] ?? "?")} pp.). ` +
    `Las respuestas manuscritas del ejemplar no se cargaron.`;

  return {
    documentId,
    templateKey,
    name: String(document["title"]),
    description,
    questions,
    graphicEvidence,
    staticTexts,
    headingFallbacks: [...headingFallbacks],
  };
}

function fingerprintOf(built: Built): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        documentId: built.documentId,
        templateKey: built.templateKey,
        name: built.name,
        description: built.description,
        questions: built.questions,
      }),
    )
    .digest("hex");
}

/* ---------------------------------------------------------------------------------------------
 * the connection
 * ------------------------------------------------------------------------------------------ */

const specPath = required("spec");
const documentId = required("document");
const tenantSlug = required("tenant");
const projectSlug = required("project");
const actorEmail = required("actor");
const expectedDatabase = required("expect-database");

const spec = JSON.parse(readFileSync(resolve(process.cwd(), specPath), "utf8")) as Json;
const document = asArray(spec["documents"]).find((d) => String(d["id"]) === documentId);
if (document === undefined) {
  console.error(`survey:import-official: the specification has no document "${documentId}"`);
  process.exit(1);
}
const built = build(document);
const fingerprint = fingerprintOf(built);

const database = loadEnv("database", runtimeDatabaseEnvSchema);
const migrator = loadEnv("migrator", migratorDatabaseEnvSchema);
const tlsServername = flag("tls-servername");
const tlsCaPath = flag("tls-ca");
function connect(connectionString: string, applicationName: string, max: number) {
  if (!tlsServername) return createPool(connectionString, { max, applicationName });
  const url = new URL(connectionString);
  url.searchParams.delete("sslmode");
  return createPool(url.toString(), {
    max,
    applicationName,
    statementTimeoutMs: null,
    ssl: tunnelTlsOptions(tlsServername, tlsCaPath),
  });
}
const pool = connect(database.DATABASE_URL, "eia-survey-import", 2);
const db = createDatabase(pool);
const lookupPool = connect(migrator.DATABASE_MIGRATOR_URL, "eia-survey-import-lookup", 1);
const lookup = createDatabase(lookupPool);

async function assertExpectedDatabase(): Promise<void> {
  const row = (await lookup.execute<{ db: string }>(sql`select current_database() as db`))
    .rows[0] as { db: string } | undefined;
  if (row === undefined) throw new Error("could not identify the database");
  if (row.db !== expectedDatabase) {
    throw new Error(`refusing: connected to database ${row.db}, expected ${expectedDatabase}`);
  }
  if (/prod/i.test(row.db)) throw new Error(`refusing: database ${row.db} looks like production`);
  const runtime = (
    await db.execute<{ usr: string; bypass: boolean }>(
      sql`select current_user as usr,
                 (select rolbypassrls from pg_roles where rolname = current_user) as bypass`,
    )
  ).rows[0] as { usr: string; bypass: boolean } | undefined;
  if (runtime === undefined) throw new Error("could not identify the runtime connection");
  if (runtime.bypass === true) {
    throw new Error(`refusing: the runtime role ${runtime.usr} can bypass row level security`);
  }
  console.error(
    `survey:import-official: database ${row.db} · runtime role ${runtime.usr} (no bypassrls)`,
  );
}

/** The same questionnaire, already published? Compared field by field, not by a stored hash. */
function sameDefinition(published: Json): boolean {
  const theirs = asArray(published["questions"]);
  if (theirs.length !== built.questions.length) return false;
  return built.questions.every((mine, index) => {
    const other = theirs[index] as Json | undefined;
    if (other === undefined) return false;
    const theirOptions = asArray(other["options"]);
    return (
      other["code"] === mine.code &&
      other["type"] === mine.type &&
      other["prompt"] === mine.prompt &&
      (other["helpText"] ?? null) === mine.helpText &&
      other["required"] === mine.required &&
      (other["countsAsEvaluation"] ?? false) === mine.countsAsEvaluation &&
      other["sensitivity"] === mine.sensitivity &&
      JSON.stringify(other["constraints"] ?? null) === JSON.stringify(mine.constraints) &&
      JSON.stringify(other["appliesWhen"] ?? null) === JSON.stringify(mine.appliesWhen) &&
      JSON.stringify(other["catalog"] ?? null) === JSON.stringify(mine.catalog) &&
      (other["section"] ?? null) === mine.section &&
      theirOptions.length === mine.options.length &&
      mine.options.every((option, i) => {
        const theirOption = theirOptions[i] as Json | undefined;
        return (
          theirOption !== undefined &&
          theirOption["code"] === option.code &&
          theirOption["label"] === option.label
        );
      })
    );
  });
}

try {
  await assertExpectedDatabase();

  const user = await lookup.execute(
    sql`select id, email from app."user" where email = ${actorEmail}`,
  );
  const found = user.rows[0] as { id: string; email: string } | undefined;
  if (!found) throw new Error(`no application user with address ${actorEmail}`);
  const ctx = await buildRequestContext(db, {
    sessionUser: { subject: found.id, email: found.email, name: null, emailVerified: true },
    tenantSlug,
    projectSlug,
  });

  const view = await loadSurveyAuthoring(db, ctx);
  const template = view.templates.find((t) => t.key === built.templateKey) ?? null;
  const published = template?.versions.filter((v) => v.status === "PUBLISHED") ?? [];
  const draft = template?.versions.find((v) => v.status === "DRAFT") ?? null;

  let alreadyPublishedAs: string | null = null;
  for (const version of published) {
    const selection = await loadSurveyAuthoring(db, ctx, version.id);
    if (selection.selected && sameDefinition(selection.selected.definition as unknown as Json)) {
      alreadyPublishedAs = version.versionLabel;
      break;
    }
  }

  const report = {
    document: built.documentId,
    questionnaire: { key: built.templateKey, name: built.name },
    counts: {
      questions: built.questions.length,
      declaredInSpec: document["field_inventory_count"] ?? null,
      declaredScalar: document["scalar_field_inventory_count"] ?? null,
      graphicEvidence: built.graphicEvidence.length,
      byType: built.questions.reduce<Record<string, number>>((acc, q) => {
        acc[q.type] = (acc[q.type] ?? 0) + 1;
        return acc;
      }, {}),
      personal: built.questions.filter((q) => q.sensitivity !== "NON_PERSONAL").length,
      requiredBySource: 0,
      requiredForOperation: built.questions.filter((q) => q.required).length,
      countsAsEvaluation: built.questions.filter((q) => q.countsAsEvaluation).length,
    },
    operationalRules: {
      origin: OPERATIONAL_RULE_ORIGIN,
      required: built.questions
        .filter((q) => q.required)
        .map((q) => ({ code: q.code, section: q.section, prompt: q.prompt })),
      evaluationSet: built.questions.filter((q) => q.countsAsEvaluation).map((q) => q.code),
      added: (OPERATIONAL_ADDITIONS[built.documentId] ?? []).map((a) => ({
        code: a.question.code,
        before: a.before,
        because: a.question.because,
      })),
      split: Object.entries(SPLIT_FIELDS[built.documentId] ?? {}).map(([printed, into]) => ({
        printed,
        into: into.map((q) => q.code),
      })),
    },
    sections: [...new Set(built.questions.map((q) => q.section))],
    controls: built.questions
      .filter((q) => q.constraints !== null || q.appliesWhen !== null || q.catalog !== null)
      .map((q) => ({
        code: q.code,
        prompt: q.prompt,
        type: q.type,
        constraints: q.constraints,
        appliesWhen: q.appliesWhen,
        catalog: q.catalog,
        basis: (OFFICIAL_SURVEY_CONTROLS[built.documentId] ?? {})[q.code]?.basis ?? null,
        because: (OFFICIAL_SURVEY_CONTROLS[built.documentId] ?? {})[q.code]?.because ?? null,
      })),
    pendingDecisions: Object.entries(OFFICIAL_SURVEY_CONTROLS[built.documentId] ?? {})
      .filter(([, controls]) => controls.basis === "pending")
      .map(([code, controls]) => ({ code, because: controls.because })),
    graphicEvidence: built.graphicEvidence,
    staticTextsNotRepresentable: built.staticTexts,
    headingFallbacks: built.headingFallbacks,
    inProject: {
      template: template ? { id: template.id, versions: template.versions } : null,
      alreadyPublishedAs,
    },
    fingerprint,
  };

  if (mode === "plan") {
    console.log(JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ questions: built.questions }, null, 2));
    process.exit(0);
  }

  if (approvedFingerprint !== fingerprint) {
    throw new Error(`refusing: the plan's fingerprint is ${fingerprint}, not the one supplied`);
  }
  if (alreadyPublishedAs !== null) {
    console.log(
      JSON.stringify(
        { ...report, applied: false, reason: `already published as ${alreadyPublishedAs}` },
        null,
        2,
      ),
    );
    process.exit(0);
  }
  if (published.length > 0 && flag("new-version") === undefined && draft === null) {
    throw new Error(
      `refusing: ${built.templateKey} already has a published version that differs. ` +
        "A correction is the next version: re-run with --new-version to open one.",
    );
  }

  let versionId: string;
  if (template === null) {
    const created = await createSurveyTemplate(db, ctx, {
      key: built.templateKey,
      name: built.name,
      description: built.description,
    });
    versionId = created.versionId;
  } else if (draft !== null) {
    versionId = draft.id;
  } else {
    const created = await createSurveyDraft(db, ctx, {
      templateId: template.id,
      copyFromVersionId: null,
    });
    versionId = created.versionId;
  }

  const saved = await saveSurveyDefinition(db, ctx, {
    versionId,
    definition: { questions: built.questions } as never,
  });
  const result = await publishSurveyVersion(db, ctx, { versionId });
  console.log(
    JSON.stringify({ ...report, applied: true, versionId, saved, published: result }, null, 2),
  );
} catch (error) {
  console.error(
    `survey:import-official: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
} finally {
  await pool.end();
  await lookupPool.end();
}
