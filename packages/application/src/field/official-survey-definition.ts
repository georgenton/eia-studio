import { createHash } from "node:crypto";

import {
  EVALUATION_QUESTIONS,
  OFFICIAL_SURVEY_CONTROLS,
  OPERATIONAL_ADDITIONS,
  REQUIRED_FOR_OPERATION,
  SPLIT_FIELDS,
  type AddedQuestion,
  type FieldControls,
} from "./official-survey-controls";
import { AFFECTED_AREAS_TITLE, RETIRED_FIELDS } from "./official-survey-v3";

/**
 * Turning the specification of a **printed** questionnaire into a definition, and nothing else.
 *
 * This module holds the whole of that translation and **touches no database, no environment and no
 * process**: `import-official-survey.ts` is the operator's command and this is the arithmetic it
 * runs, which is why the arithmetic can be pinned by a test (`official-survey-import.test.ts`)
 * without a connection and without the delivered file, which is never committed.
 *
 * The rules it follows — invent nothing, load no handwritten answer, make nothing required that the
 * paper does not, represent no drawing or signature as a question, truncate nothing — are written
 * out in the command's own header and in `docs/SURVEY_AUTHORING.md` §11.
 */
/* ---------------------------------------------------------------------------------------------
 * the printed sheet
 * ------------------------------------------------------------------------------------------ */

/**
 * The four delivered instruments, in the delivery's own order, with what each must come to.
 *
 * ## Why the counts are declared here and not only measured
 *
 * The specification file is the consultancy's delivery and is **never committed** (§11 of
 * `docs/SURVEY_AUTHORING.md`), so no test in this repository can open it. That leaves one way for a
 * change to this engine to move a question count without anybody noticing: nothing to compare
 * against. So the count each instrument must come to is written down, the command refuses an import
 * whose build disagrees, and a test pins the table. The engine and the expectation now have to be
 * changed in the same commit, by somebody who says why.
 *
 * ## The arithmetic, which is not the same in all three
 *
 * `questions` is **not** the specification's `scalar_field_inventory_count`, and the difference is
 * the point:
 *
 * | Instrument | printed scalar fields | engine | why |
 * |---|---|---|---|
 * | `levantamiento_areas_afectadas` | 79 | 79 | nothing added, nothing split |
 * | `encuesta_socioeconomica` | 128 | 128 | nothing added, nothing split |
 * | `servicios_ecosistemicos` | 55 | 57 | one printed blank *«Provincia – Cantón – Parroquia»* becomes the three dependent selectors of the state's catalogue (`SPLIT_FIELDS`): −1 + 3 |
 * | `precio_comercial_predios` | 37 | 38 | `c_crops_apply` — the sheet prints the condition *CULTIVOS (SI APLICA)* and never prints the question that decides it (`OPERATIONAL_ADDITIONS`) |
 *
 * Each adaptation is keyed by the identifier of a **printed** field, and the build fails when that
 * field is absent. So an import can only ever start from the printed sheet: a definition that has
 * already been adapted no longer prints `eco_location` or `c_crop_type` to adapt, and 38 cannot
 * become 39. `official-survey-import.test.ts` asserts that rather than leaving it to be inferred.
 *
 * `requiredForOperation` and `personal` are declared for the same reason: an engine change that
 * quietly made a personal field required, or dropped a minimum, would otherwise pass every check.
 *
 * Everything in this table is **pilot data** — this consultancy's instruments, their titles and
 * their sizes — and lives here, in the import path, never in `@eia/domain`, `apps/*` or
 * `@eia/ui` (CLAUDE.md rule 3).
 */
export interface OfficialSurveyExpectation {
  /** The id the specification gives the document. */
  readonly documentId: string;
  /**
   * The questionnaire key.
   *
   * Declared rather than derived from the document id, because a key is a durable identifier a
   * campaign and a field pack carry: it is chosen once, in Spanish, and never reshaped by a change
   * to the specification file.
   */
  readonly templateKey: string;
  /** The printed title, verbatim, which becomes the template's name. */
  readonly title: string;
  /** How many questions the engine must come to. */
  readonly questions: number;
  /** How many `REQUIRED_FOR_OPERATION` names, which the paper itself demands of none. */
  readonly requiredForOperation: number;
  /** How many carry a sensitivity other than `NON_PERSONAL` (TD-137). */
  readonly personal: number;
}

/**
 * El nombre con el que el producto llama a un instrumento, cuando no es el del documento.
 *
 * El título impreso dice *FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS / ADQUISICIÓN
 * DE TIERRAS*, y lo seguirá diciendo: es la palabra del consultor y el documento no se reescribe.
 * Lo que la coordinación pidió el 17 de diciembre de 2026 es que el **producto** no la repita, por
 * una razón de uso y no de estilo — esta ficha levanta el área afectada, y quien la abre en el
 * teléfono para medir un cerramiento no está adquiriendo tierras.
 *
 * Es una tabla de uno. Un segundo nombre distinto del entregado tendría que estar aquí, a la vista,
 * y no escondido en el renderizador que lo imprime.
 */
const OPERATIONAL_TITLES: Readonly<Record<string, string>> = {
  affected_areas_land_acquisition: AFFECTED_AREAS_TITLE,
};

export const OFFICIAL_SURVEYS: ReadonlyArray<OfficialSurveyExpectation> = [
  {
    documentId: "affected_areas_land_acquisition",
    templateKey: "levantamiento_areas_afectadas",
    title: AFFECTED_AREAS_TITLE,
    questions: 73,
    requiredForOperation: 5,
    personal: 8,
  },
  {
    documentId: "socioeconomic_household_survey",
    templateKey: "encuesta_socioeconomica",
    title:
      "ENCUESTA PARA EL LEVANTAMIENTO DE INFORMACIÓN SOCIOECONÓMICA DEL PROYECTO CONSULTORÍA " +
      "DE APOYO AMBIENTAL Y SOCIAL",
    /*
     * 130, recalculado y no heredado de un informe.
     *
     * 128 era la cuenta antes del 18 de diciembre de 2026. El par de coordenadas sustituye un campo
     * por dos (−1 + 2) y «Otras (especifique)» añade uno: 130. La cuenta la declara esta tabla y la
     * comprueba la importación antes de escribir nada, así que un descuadre detiene el plan en vez
     * de publicar un cuestionario que nadie contó.
     */
    questions: 130,
    requiredForOperation: 3,
    /* 41: la X y la Y conservan la categoría personal de la coordenada que sustituyen. */
    personal: 41,
  },
  {
    documentId: "ecosystem_services",
    templateKey: "servicios_ecosistemicos",
    title: "FORMULARIO DE IDENTIFICACIÓN Y VALORACIÓN DE SERVICIOS ECOSISTÉMICOS",
    questions: 57,
    requiredForOperation: 5,
    personal: 1,
  },
  {
    /*
     * Delivered, and **not** part of the December 2026 operation.
     *
     * Visión Ambiental's clarification of 17 December names three sheets for Bramadora – La
     * Alegría, and the commercial-value sheet is not one of them: the socioeconomic survey takes
     * its place. It stays in this table because it stays in the project — its version, its
     * questions and whatever was ever captured against it are read exactly as before (ADR-006,
     * ADR-037), and a sheet removed from this table would be reported as one the delivery does
     * not contain. What retires it from the operation is its **campaign**, closed in the product,
     * and its delivery position, which is now last.
     */
    documentId: "commercial_value_affected_parcels",
    templateKey: "precio_comercial_predios",
    title: "ANÁLISIS DE PRECIO COMERCIAL DE PREDIOS AFECTADOS",
    questions: 38,
    requiredForOperation: 8,
    personal: 4,
  },
];

/** Derived from the table above, so the keys and their order cannot drift from the expectations. */
export const TEMPLATE_KEYS: Record<string, string> = Object.fromEntries(
  OFFICIAL_SURVEYS.map((survey) => [survey.documentId, survey.templateKey]),
);

export function expectationOf(documentId: string): OfficialSurveyExpectation | undefined {
  return OFFICIAL_SURVEYS.find((survey) => survey.documentId === documentId);
}

/**
 * Where a delivered sheet comes in the delivery, 1-based, or `null` for a document this table
 * does not declare.
 *
 * It is the position in `OFFICIAL_SURVEYS` and not the position in whatever subset a run chose to
 * import: `--document precio` alone is still the **second** sheet. The number is stored on the
 * template (migration 0071) and is what every surface sorts a project's instruments by, so getting
 * it from a filtered list would make the order depend on how somebody ran the import.
 */
export function deliveryOrdinalOf(documentId: string): number | null {
  const index = OFFICIAL_SURVEYS.findIndex((survey) => survey.documentId === documentId);
  return index === -1 ? null : index + 1;
}

/**
 * What the built definition disagrees with the declared expectation about, if anything.
 *
 * Returned rather than thrown so the plan can print every disagreement at once: an operator who
 * has to re-run three times to learn three numbers reads the third and forgets the first.
 */
export function expectationMismatches(built: Built): ReadonlyArray<string> {
  const expected = expectationOf(built.documentId);
  if (expected === undefined) return [`no expectation is declared for ${built.documentId}`];
  const mismatches: string[] = [];
  const check = (what: string, actual: unknown, declared: unknown): void => {
    if (actual !== declared) {
      mismatches.push(`${what}: built ${String(actual)}, declared ${String(declared)}`);
    }
  };
  check("questionnaire key", built.templateKey, expected.templateKey);
  check("title", built.name, expected.title);
  check("questions", built.questions.length, expected.questions);
  check(
    "required for operation",
    built.questions.filter((question) => question.required).length,
    expected.requiredForOperation,
  );
  check(
    "personal questions",
    built.questions.filter((question) => question.sensitivity !== "NON_PERSONAL").length,
    expected.personal,
  );
  return mismatches;
}

export type Json = Record<string, unknown>;

export interface SourceField {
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
/**
 * Not answers. A sketch, a signature and a photograph are evidence of a visit (ADR-032).
 *
 * The socioeconomic sheet prints *«Fotografía del frente del predio»* above a blank, and the thing
 * it asks for is a photograph. Representing it as a question would give the product a text box
 * where a technician would type a description of a photograph nobody took; `field_media` is where
 * a photograph of a visit goes, and the printed *«Código fotografía»* beside it stays a question
 * because it is a line somebody writes on.
 */
const GRAPHIC_KINDS = new Set(["drawing_area", "signature_area", "photograph_area"]);
/** Labels whose answer is a paragraph rather than a line. */
const LONG_LABEL = /observaci|comentari|caracter[íi]stic|descripci/i;
/**
 * What a printed field's declared category means for where its value is stored (TD-137, ADR-056).
 *
 * Until the socioeconomic survey arrived this was a set of four names, and everything else fell to
 * `NON_PERSONAL` by default — which was right while the three sheets asked only for a name, a
 * C. I. or RUC, a telephone and an address. That sheet asks about **health, disability, ethnic
 * self-identification, religion, migratory status and political opinion**, and a default of
 * `NON_PERSONAL` would have written all of it into `app.survey_answer` beside the parcel codes.
 *
 * So the mapping is now explicit in both directions and a category this table does not name is an
 * **error** rather than a silent `NON_PERSONAL`: the next sheet somebody transcribes cannot
 * introduce a personal category by omission.
 *
 * Two deliberate absences:
 *
 * - `signature` is not here, because a signature is never a question (`GRAPHIC_KINDS`).
 * - `age` is `NON_PERSONAL`, as it already was on the ecosystem sheet. An age on its own
 *   identifies nobody, and the moment it does — *«Edad»* under *tercera edad* — it is asked as a
 *   vulnerability indicator and carries that category instead.
 */
const SENSITIVITY_OF_PERSONAL_DATA: Record<string, "NON_PERSONAL" | "PERSONAL" | "SENSITIVE"> = {
  age: "NON_PERSONAL",
  name: "PERSONAL",
  identity_or_tax_identifier: "PERSONAL",
  phone: "PERSONAL",
  home_address: "PERSONAL",
  /** Where a household is, to the metre. `docs/SECURITY.md` §10 lists it with the names. */
  dwelling_coordinates: "PERSONAL",
  /** What a household lives on. §10 lists individual income. */
  household_income: "PERSONAL",
  /** Belonging to a group §10 calls an individual vulnerability indicator. */
  vulnerability_indicator: "PERSONAL",
  health: "SENSITIVE",
  disability: "SENSITIVE",
  ethnic_origin: "SENSITIVE",
  religion: "SENSITIVE",
  political_opinion: "SENSITIVE",
  migratory_status: "SENSITIVE",
};

function sensitivityOf(field: SourceField): "NON_PERSONAL" | "PERSONAL" | "SENSITIVE" {
  if (typeof field.personal_data !== "string") return "NON_PERSONAL";
  const declared = SENSITIVITY_OF_PERSONAL_DATA[field.personal_data];
  if (declared === undefined) {
    throw new Error(
      `printed field ${field.id} declares the personal category "${field.personal_data}", ` +
        "which this engine does not classify: add it to SENSITIVITY_OF_PERSONAL_DATA rather " +
        "than letting it fall to NON_PERSONAL",
    );
  }
  return declared;
}

export function asArray(value: unknown): ReadonlyArray<Json> {
  return Array.isArray(value) ? (value as ReadonlyArray<Json>) : [];
}

/** Walk the sheet in printed order: a section's own fields, then its groups, then its tables. */
function place(document: Json, headingFallbacks: string[]): ReadonlyArray<Placed> {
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
          section: compose(heading, groupHeading, headingFallbacks),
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
            section: compose(title, label, headingFallbacks),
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
 *
 * The fallbacks are collected into the caller's own array rather than a module-level one, so two
 * documents built in the same process — which is what `--document all` does — cannot report each
 * other's.
 */
function compose(outer: string, inner: string, headingFallbacks: string[]): string {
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

export interface AuthoredQuestion {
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

export interface Built {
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
  /**
   * Notes that did not fit the help text, reported rather than written to `stderr`.
   *
   * Three documents are now built in one process, so a warning printed from inside the build
   * would reach a reader with no document beside it. The plan prints these itself.
   */
  readonly droppedNotes: ReadonlyArray<{ code: string; dropped: number }>;
}

export function buildOfficialSurveyDefinition(document: Json): Built {
  const headingFallbacks: string[] = [];
  const droppedNotes: Array<{ code: string; dropped: number }> = [];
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
  /*
   * `enSeccion` es el apartado del campo impreso al que sustituye una partición.
   *
   * Un apartado agrupa un tramo seguido de preguntas — la regla que la pantalla de redacción
   * impone desde ADR-037 — así que una partición que declarase su propio encabezado partiría en dos
   * el del campo que reemplaza y el cuestionario no se podría publicar. Donde estaba el espacio
   * impreso es además donde un lector espera encontrarlo.
   */
  const pushAdded = (added: AddedQuestion, enSeccion?: string): void => {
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
              ...(added.constraints.exclusiveOptionCodes === undefined
                ? {}
                : { exclusiveOptionCodes: added.constraints.exclusiveOptionCodes }),
              /*
               * Ausente y `null` no son lo mismo aquí: la clave que no está es la que un cliente
               * antiguo nunca ha visto, y el paquete de campo la borra en vez de enviarla vacía.
               */
              ...(added.constraints.pairedWithQuestionCode === undefined ||
              added.constraints.pairedWithQuestionCode === null
                ? {}
                : { pairedWithQuestionCode: added.constraints.pairedWithQuestionCode }),
            },
      appliesWhen: added.appliesWhen ?? null,
      catalog: added.catalog ?? null,
      /* The paper demands nothing of a question the paper does not print. */
      required: false,
      countsAsEvaluation: false,
      sensitivity: added.sensitivity ?? "NON_PERSONAL",
      section: added.section ?? enSeccion ?? "",
      options: (added.options ?? []).map((option, ordinal) => ({
        code: option.code,
        ordinal,
        label: option.label,
        translations: {},
      })),
      translations: {},
    });
  };

  for (const item of place(document, headingFallbacks)) {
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
      for (const added of replacement) pushAdded(added, section);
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
        droppedNotes.push({ code: field.id, dropped: notes.length - kept.length });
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
            ...(declared.constraints.exclusiveOptionCodes === undefined
              ? {}
              : { exclusiveOptionCodes: declared.constraints.exclusiveOptionCodes }),
          };

    for (const addition of declared?.additionalOptions ?? []) {
      if (options.some((option) => option.code === addition.code)) {
        throw new Error(
          `confirmed option collides with a printed option: ${field.id}.${addition.code}`,
        );
      }
      options.push({ ...addition, ordinal: options.length, translations: {} });
    }

    questions.push({
      code: field.id,
      ordinal: questions.length,
      type,
      prompt: declared?.prompt ?? prompt,
      helpText: declared?.helpText === undefined ? helpText : declared.helpText,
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
      sensitivity: sensitivityOf(field),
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
  /*
   * Las preguntas retiradas se quitan aquí, antes de que nada las numere o las marque.
   *
   * No se borran del documento: el documento entregado sigue imprimiendo las seis filas de
   * coordenadas, y este módulo sigue leyéndolas. Lo que se retira es su presencia en el
   * cuestionario que el producto pregunta, porque la coordinación comprobó que V5 y V6 nunca se
   * llenan y seis campos vacíos en cada ficha son seis oportunidades de dudar si falta el dato o
   * si no había.
   *
   * El enunciado es la guarda. Si una revisión del documento cambiara lo que imprime la fila 5,
   * este `throw` detiene la construcción en vez de retirar en silencio una pregunta distinta de la
   * encargada — y detenerla es lo correcto, porque un plan de importación que retira lo que no era
   * produce un cuestionario que nadie pidió y que nadie revisó.
   */
  for (const retired of RETIRED_FIELDS[templateKey] ?? []) {
    const found = questions.filter((question) => question.code === retired.code);
    if (found.length === 0) continue;
    if (found.length > 1 || found[0]?.prompt !== retired.expectedPrompt) {
      throw new Error(
        `RETIRED_FIELDS names ${retired.code}, whose prompt is not "${retired.expectedPrompt}"`,
      );
    }
    questions.splice(
      questions.findIndex((question) => question.code === retired.code),
      1,
    );
  }
  for (const [index, question] of questions.entries()) {
    if (question.ordinal !== index) questions[index] = { ...question, ordinal: index };
  }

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
    name: OPERATIONAL_TITLES[documentId] ?? String(document["title"]),
    description,
    questions,
    graphicEvidence,
    staticTexts,
    headingFallbacks,
    droppedNotes,
  };
}

export function fingerprintOfOfficialSurvey(built: Built): string {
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
