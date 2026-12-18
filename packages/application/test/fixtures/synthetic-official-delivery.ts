import {
  buildOfficialSurveyDefinition,
  expectationOf,
  OFFICIAL_SURVEYS,
  type Json,
} from "../../src/field/official-survey-definition";

/**
 * A delivery that is not the delivery: four sheets invented here, built to the sizes this product
 * declares for the real ones.
 *
 * ## Why it exists, and what it is not
 *
 * The consultancy's specification of the delivered sheets is **never committed**
 * (`docs/SURVEY_AUTHORING.md` §11): the sheets it describes are completed and signed, and the
 * questions themselves are the client's document. So the positive path — preview, approve, publish,
 * read the selector back — cannot be proved in CI against the real file, and a test that skipped it
 * would be leaving the one path an operator actually takes unproved.
 *
 * This fixture is the way out, and its honesty depends on one thing: **it is not the delivered
 * questionnaire and it never claims to be.** The prompts are filler, the options are filler, and
 * nothing here is a transcription of anything. What it does reproduce exactly is the *shape* the
 * import path cares about:
 *
 * - the four document ids, keys and printed titles this product declares (`OFFICIAL_SURVEYS`);
 * - the field identifiers every operating rule is keyed to, so the adaptations fire: the required
 *   minimums, the evaluation sets, the one split blank and the one added question;
 * - the declared counts — 79, 130, 57 and 38 questions, 5/3/5/8 required and 8/41/1/4 personal —
 *   reached by
 *   padding with plainly-named filler fields, because `planOfficialSurveyDefinitions` refuses a
 *   build that disagrees with the declared table and a fixture that came to 22 questions would be
 *   testing a path the product does not allow.
 *
 * So this file proves the *mechanism*: that a delivery of the declared shape previews, approves and
 * publishes once, and that a second identical run writes nothing. It proves nothing about the
 * delivered sheets' contents, and the real file is read in an isolated environment instead.
 *
 * No personal data of anybody: the fields marked `personal_data` carry a kind and a filler label,
 * and no value is ever captured against this definition.
 */

type Field = Record<string, unknown>;

function field(id: string, kind: string, extra: Field = {}): Field {
  return {
    id,
    source_label: id,
    source_response_kind: kind,
    required_in_source: null,
    ...extra,
  };
}
const text = (id: string, extra: Field = {}): Field => field(id, "free_text", extra);
const date = (id: string): Field => field(id, "date_blank");
const amount = (id: string): Field => field(id, "amount_blank");
const choice = (id: string, options: ReadonlyArray<string>): Field =>
  field(id, "single_choice_explicit", { source_options: options });
const multiChoice = (id: string, label: string, options: ReadonlyArray<string>): Field =>
  field(id, "checkbox_options_unspecified_cardinality", {
    source_label: label,
    source_options: options,
  });
const side = (id: string): Field => ({
  ...choice(id, ["DER", "IZQ"]),
  source_label: "LADO: DER/IZQ",
});

/** A filler field, named so nobody mistakes it for a transcription. */
const filler = (n: number, personal = false): Field =>
  text(`relleno_${String(n).padStart(2, "0")}`, personal ? { personal_data: "name" } : {});

interface Section {
  readonly heading: string;
  readonly fields: ReadonlyArray<Field>;
}

/** Where the padding goes: the section that may grow without breaking a contiguous heading. */
const PADDED = "RELLENO SINTÉTICO";

const SHEETS: Record<string, ReadonlyArray<Section>> = {
  affected_areas_land_acquisition: [
    {
      heading: "IDENTIFICACIÓN SINTÉTICA",
      fields: [
        date("a_date"),
        text("a_parcel_parcel_number"),
        text("a_parcel_province"),
        text("a_parcel_canton"),
        text("a_parcel_parish"),
        side("a_parcel_side_initial"),
        side("a_parcel_side_final"),
        choice("a_tenure", ["Propietario posee escrituras", "Posesión sin escrituras"]),
        date("a_registry_date"),
        amount("a_registry_area"),
        text("a_lien"),
        text("a_economic_activity"),
        text("a_boundary_norte"),
        text("a_vertex_1"),
        {
          ...choice("a_impact_type", ["1. TOTAL", "2 PARCIAL"]),
          source_label: "TIPO DE AFECTACIÓN",
        },
        text("a_impact_notes"),
        text("a_land_area"),
        text("a_road_length"),
        text("a_fence_length"),
        text("a_house_area"),
        text("a_trees_count"),
        text("a_crops_area"),
        text("a_other_detail"),
      ],
    },
    { heading: PADDED, fields: [] },
  ],
  commercial_value_affected_parcels: [
    {
      heading: "IDENTIFICACIÓN SINTÉTICA",
      fields: [
        date("c_date"),
        text("c_parcel_parcel_number"),
        text("c_parcel_province"),
        text("c_parcel_canton"),
        text("c_parcel_parish"),
        side("c_parcel_side_initial"),
        side("c_parcel_side_final"),
        amount("c_price_per_m2"),
        choice("c_value_source", ["Avalúo municipal", "Otro"]),
        text("c_value_source_other"),
      ],
    },
    { heading: PADDED, fields: [] },
    /*
     * The one added question declares this heading for itself and is placed immediately before
     * `c_crop_type`, so the printed section it lands in has to be the same one or the heading would
     * be interrupted — which publication refuses (ADR-037).
     */
    {
      heading: "5. PRECIO COMERCIAL ESTIMADO · CULTIVOS (SI APLICA)",
      fields: [text("c_crop_type")],
    },
  ],
  /*
   * The socioeconomic sheet, reduced to the identifiers its rules are keyed to.
   *
   * Every field here exists because a control, a minimum or a printed condition names it; the
   * remaining hundred-odd questions are filler. The four conditions need their parent to be a
   * choice carrying the option the sheet prints, and to come first, so each pair is written in
   * printed order rather than grouped by kind.
   */
  socioeconomic_household_survey: [
    {
      heading: "IDENTIFICACIÓN SINTÉTICA",
      fields: [
        date("s_date"),
        text("s_informant_id"),
        text("s_phone"),
        text("s_neighbourhood"),
        text("s_parish"),
        text("s_canton"),
        /*
         * Personal, como en la entrega: es la coordenada de una vivienda.
         *
         * Importa porque `SPLIT_FIELDS` la parte en X e Y y las dos **heredan su categoría**. Si
         * aquí fuera un campo corriente, el relleno sintético aportaría las personales declaradas y
         * la partición añadiría dos más, de modo que el recuento cuadraría por casualidad al revés:
         * sumando donde la entrega sustituye.
         */
        text("s_coordinates", { personal_data: "dwelling_coordinates" }),
        amount("s_altitude"),
        amount("s_household_size"),
        amount("s_people_under_12"),
        amount("s_people_12_17"),
        amount("s_people_18_64"),
        amount("s_people_over_65"),
        amount("s_age"),
        choice("s_single_head", ["SI", "NO"]),
        choice("s_single_head_sex", ["Mujer", "Hombre"]),
        choice("s_ethnicity", ["Mestizo", "Indígena"]),
        text("s_ethnic_group"),
        choice("s_elderly_self", ["SI", "NO"]),
        amount("s_elderly_self_age"),
        amount("s_parcel_size"),
        amount("s_transport_cost"),
        amount("s_expense_rank_food"),
        amount("s_expense_rank_housing"),
        amount("s_expense_rank_clothing"),
        amount("s_expense_rank_education"),
        amount("s_expense_rank_transport"),
        amount("s_expense_rank_medicine"),
        choice("s_knows_programme", ["SI", "NO"]),
        text("s_knows_programme_detail"),
        /*
         * Los enunciados y las opciones que los planificadores del 18 de diciembre esperan.
         *
         * Un planificador se niega en bloque si el enunciado no es el que encargaron, que es
         * justamente lo que impide corregir una pregunta distinta de la pedida. Para que la
         * comprobación de que las dos rutas coinciden signifique algo, el ejemplar sintético tiene
         * que presentarle el mismo enunciado que la entrega.
         */
        multiChoice("s_stay_reason", "Motivo de permanencia en el sector", [
          "Vivienda",
          "Comercio",
        ]),
        choice("s_affected_area", ["Especifique", "Ninguna"]),
        text("s_affected_area_specify"),
      ],
    },
    /*
     * One field per evaluation pattern the sheet declares, so none of the 45 matches nothing.
     *
     * `EVALUATION_QUESTIONS` is what decides whether a capture has observed anything at all, and
     * the build refuses a pattern that matches no question — which is the check that would catch a
     * renamed field before a campaign did. Keeping one named field per pattern here is therefore
     * not padding: it is the list under test.
     */
    {
      heading: "OBSERVACIÓN SINTÉTICA",
      fields: [
        text("s_education"),
        text("s_family_type"),
        text("s_work_activity_1"),
        text("s_income_part_1"),
      ],
    },
    /*
     * La fila de PARTICIPACIÓN · Otros, en su propio encabezado y justo antes del siguiente.
     *
     * El apartado existe aquí porque la adición operativa cuelga de esta fila y lleva su mismo
     * encabezado: un apartado agrupa un tramo seguido, así que la pregunta de detalle tiene que
     * quedar pegada a ella y no al campo que la precede en la hoja. Reproducir la vecindad de la
     * entrega — la fila, después otro apartado — es lo que hace que esta comprobación signifique
     * algo.
     */
    {
      heading: "PARTICIPACIÓN · Otros",
      fields: [
        multiChoice("s_income_part_otros", "Otros · Padre / Madre / Hijos/hijas", [
          "Padre",
          "Madre",
          "Hijos/hijas",
        ]),
      ],
    },
    {
      heading: "OBSERVACIÓN SINTÉTICA · INGRESOS",
      fields: [
        text("s_household_income"),
        text("s_wall_material"),
        text("s_roof_material"),
        text("s_housing_legal"),
        text("s_services_other"),
        text("s_sewerage"),
        text("s_phone_service"),
        text("s_internet"),
        text("s_public_transport"),
        text("s_waste"),
        text("s_property_use"),
        text("s_disability_self"),
        text("s_illness_permanent_self"),
        text("s_malnutrition"),
        text("s_pregnant"),
        text("s_tenure"),
        text("s_infrastructure_affected"),
        text("s_frontage_description"),
        text("s_cover_type_1"),
        text("s_religion"),
        text("s_native_language"),
        text("s_heritage_affected"),
        text("s_refugee_self"),
        text("s_political_opinion"),
        text("s_resource_dependency"),
        text("s_influence"),
        text("s_conflicts_known"),
        text("s_payment_agreement"),
        text("s_concerns"),
        text("s_gender_equal_opportunities"),
        text("s_gender_why"),
        text("s_gender_changes"),
      ],
    },
    { heading: PADDED, fields: [] },
  ],
  ecosystem_services: [
    /*
     * The three questions the split produces declare this heading for themselves, so the printed
     * blank they replace sits under it too.
     */
    {
      heading: "INFORMACIÓN GENERAL / Datos de identificación",
      fields: [
        date("eco_date"),
        text("eco_community"),
        text("eco_location", { source_label: "Provincia – Cantón – Parroquia" }),
      ],
    },
    {
      heading: "SERVICIOS SINTÉTICOS",
      fields: [
        text("eco_provision_1_1"),
        text("eco_regulation_1_1"),
        text("eco_cultural_1_1"),
        ...[1, 2, 3, 4].map((row) =>
          multiChoice(`eco_provision_${row}_4`, "¿Uso individual o comunitario?", [
            "Individual",
            "Colectivo",
          ]),
        ),
        {
          ...choice("eco_changes", ["Sí", "No"]),
          source_label:
            "1. ¿Ha percibido cambios importantes en el ambiente natural en los últimos 10 años?",
        },
        text("eco_changes_detail", { source_label: "¿Cuáles?" }),
        multiChoice(
          "eco_impacts",
          "2. ¿Qué impactos cree que puede generar el proyecto vial en estos servicios?",
          ["Positivos", "Negativos"],
        ),
        text("eco_impacts_detail"),
        text("eco_measures"),
      ],
    },
    { heading: PADDED, fields: [] },
  ],
};

function documentOf(documentId: string, padding: ReadonlyArray<Field>, sha256: string): Json {
  const sections = (SHEETS[documentId] ?? []).map((section) => ({
    source_heading: section.heading,
    fields: section.heading === PADDED ? padding : section.fields,
  }));
  const expectation = expectationOf(documentId);
  return {
    id: documentId,
    title: expectation?.title ?? documentId,
    source_file: `sintetica-${documentId}.pdf`,
    source_sha256: sha256,
    page_count: 1,
    sections: sections.filter((section) => section.fields.length > 0),
  };
}

/**
 * Build one synthetic sheet to its declared size.
 *
 * Two passes rather than a hand-counted constant: the first says how many questions the named
 * fields come to once the adaptations have fired, and the second pads the difference. A control
 * that starts adding a question therefore changes the padding and not the assertion, which is the
 * only way a fixture pinned to 79/38/57 stays true to a table it does not own.
 */
export function syntheticOfficialDocument(documentId: string, sha256?: string): Json {
  const expectation = expectationOf(documentId);
  if (expectation === undefined) throw new Error(`no expectation for ${documentId}`);
  const hash = sha256 ?? "a".repeat(64);
  const sinRelleno = buildOfficialSurveyDefinition(documentOf(documentId, [], hash)).questions;
  const base = sinRelleno.length;
  /*
   * Lo personal también se cuenta en dos pasos, y por la misma razón que el total.
   *
   * Los campos con nombre ya aportan categorías: `s_coordinates` es la coordenada de una vivienda y
   * su partición en X e Y hereda esa categoría, así que son dos. Rellenar después con las 41
   * declaradas daría 43 y el descuadre señalaría al motor en vez de al relleno. Se rellena la
   * diferencia.
   */
  const personalesConNombre = sinRelleno.filter(
    (question) => question.sensitivity !== "NON_PERSONAL",
  ).length;
  const needed = expectation.questions - base;
  if (needed < 0) {
    throw new Error(
      `the synthetic ${documentId} already comes to ${base}, past the declared ` +
        `${expectation.questions}: remove a named field rather than padding backwards`,
    );
  }
  const padding = Array.from({ length: needed }, (_, index) =>
    filler(index + 1, index < expectation.personal - personalesConNombre),
  );
  return documentOf(documentId, padding, hash);
}

/** The four, in the delivery's own order. */
export function syntheticOfficialDelivery(sha256?: string): Json {
  return {
    documents: OFFICIAL_SURVEYS.map((survey) =>
      syntheticOfficialDocument(survey.documentId, sha256),
    ),
  };
}
