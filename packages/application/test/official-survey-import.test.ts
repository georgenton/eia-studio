import { describe, expect, it } from "vitest";

import {
  EVALUATION_QUESTIONS,
  OFFICIAL_SURVEY_CONTROLS,
  OPERATIONAL_ADDITIONS,
  OPERATIONAL_RULE_ORIGIN,
  REQUIRED_FOR_OPERATION,
  SPLIT_FIELDS,
} from "../src/field/official-survey-controls";
import {
  OFFICIAL_SURVEYS,
  TEMPLATE_KEYS,
  buildOfficialSurveyDefinition,
  expectationMismatches,
  expectationOf,
  fingerprintOfOfficialSurvey,
  type Json,
} from "../src/field/official-survey-definition";
import {
  blockingSelectorFindings,
  officialSelectorFindings,
  planOfficialSurveyDefinitions,
  sameOfficialDefinition,
} from "../src/field/official-survey-import";

/**
 * The four delivered instruments, and the arithmetic that turns printed sheets into them.
 *
 * ## Why this test builds from a sheet it invents
 *
 * The specification of the delivered sheets is the consultancy's own file and is **never
 * committed** (`docs/SURVEY_AUTHORING.md` §11): the sheets it describes are completed and signed.
 * So this file cannot open it, and that shapes what is proved here and how.
 *
 * - **The counts are pinned as a declared table**, `OFFICIAL_SURVEYS`. The command builds the
 *   real specification and refuses to import a definition that disagrees with it, so a change to
 *   the engine that moved a count would have to move this table in the same commit — which is a
 *   diff a reviewer reads, rather than a number nobody compared.
 * - **The adaptation arithmetic is proved on a sheet invented here**, which carries the same printed
 *   field identifiers the adaptations are keyed to. That is enough to show the two things that
 *   matter: an adaptation applies once, and a definition that has already been adapted cannot be
 *   adapted again.
 */

/* ---------------------------------------------------------------------------------------------
 * a printed sheet, invented here
 * ------------------------------------------------------------------------------------------ */

type Field = Record<string, unknown>;

function text(id: string, label = id): Field {
  return { id, source_label: label, source_response_kind: "free_text", required_in_source: null };
}
function date(id: string): Field {
  return { id, source_label: id, source_response_kind: "date_blank", required_in_source: null };
}
function amount(id: string): Field {
  return { id, source_label: id, source_response_kind: "amount_blank", required_in_source: null };
}
function choice(id: string, options: ReadonlyArray<string>): Field {
  return {
    id,
    source_label: id,
    source_response_kind: "single_choice_explicit",
    required_in_source: null,
    source_options: options,
  };
}
function sheet(id: string, title: string, fields: ReadonlyArray<Field>): Json {
  return {
    id,
    title,
    source_file: "inventado.pdf",
    source_sha256: "0".repeat(64),
    page_count: 1,
    sections: [{ source_heading: "SECCIÓN ÚNICA", fields }],
  };
}

/**
 * The commercial sheet, reduced to what its rules name.
 *
 * Every identifier `REQUIRED_FOR_OPERATION` lists has to be present or the build fails — on
 * purpose: a minimum naming a question nobody can answer is a questionnaire whose behaviour
 * nobody declared.
 */
const COMMERCIAL_FIELDS: ReadonlyArray<Field> = [
  date("c_date"),
  text("c_parcel_parcel_number"),
  text("c_parcel_province"),
  text("c_parcel_canton"),
  text("c_parcel_parish"),
  amount("c_price_per_m2"),
  choice("c_value_source", ["Avalúo municipal", "Otro"]),
  text("c_value_source_other"),
  text("c_crop_type"),
  text("c_crop_age"),
  text("c_crop_area"),
];

/** The ecosystem sheet, likewise, with the one blank the engine splits. */
const ECOSYSTEM_FIELDS: ReadonlyArray<Field> = [
  date("eco_date"),
  text("eco_community"),
  text("eco_location", "Provincia – Cantón – Parroquia"),
  text("eco_provision_1_1"),
  text("eco_regulation_1_1"),
  text("eco_cultural_1_1"),
  choice("eco_changes", ["Sí", "No"]),
  text("eco_changes_detail"),
  {
    ...choice("eco_impacts", ["Positivos", "Negativos"]),
    source_response_kind: "checkbox_options_unspecified_cardinality",
  },
  text("eco_impacts_detail"),
  text("eco_measures"),
];

const commercialSheet = (fields: ReadonlyArray<Field> = COMMERCIAL_FIELDS): Json =>
  sheet(
    "commercial_value_affected_parcels",
    "ANÁLISIS DE PRECIO COMERCIAL DE PREDIOS AFECTADOS",
    fields,
  );
const ecosystemSheet = (fields: ReadonlyArray<Field> = ECOSYSTEM_FIELDS): Json =>
  sheet(
    "ecosystem_services",
    "FORMULARIO DE IDENTIFICACIÓN Y VALORACIÓN DE SERVICIOS ECOSISTÉMICOS",
    fields,
  );

/* ---------------------------------------------------------------------------------------------
 * the three, as declared
 * ------------------------------------------------------------------------------------------ */

describe("the four delivered instruments", () => {
  it("is exactly four, in the delivery's order, with the keys and titles delivered", () => {
    expect(
      OFFICIAL_SURVEYS.map((survey) => [survey.documentId, survey.templateKey, survey.title]),
    ).toEqual([
      [
        "affected_areas_land_acquisition",
        "levantamiento_areas_afectadas",
        "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS",
      ],
      [
        "socioeconomic_household_survey",
        "encuesta_socioeconomica",
        "ENCUESTA PARA EL LEVANTAMIENTO DE INFORMACIÓN SOCIOECONÓMICA DEL PROYECTO " +
          "CONSULTORÍA DE APOYO AMBIENTAL Y SOCIAL",
      ],
      [
        "ecosystem_services",
        "servicios_ecosistemicos",
        "FORMULARIO DE IDENTIFICACIÓN Y VALORACIÓN DE SERVICIOS ECOSISTÉMICOS",
      ],
      [
        "commercial_value_affected_parcels",
        "precio_comercial_predios",
        "ANÁLISIS DE PRECIO COMERCIAL DE PREDIOS AFECTADOS",
      ],
    ]);
  });

  /**
   * The numbers, pinned.
   *
   * 73 · 128 · 57 · 38 questions, measured against the delivered specification with this engine —
   * the first, third and fourth on 11 December 2026, the socioeconomic sheet on 17 December 2026 —
   * and 5 · 2 · 5 · 8 operating minimums and 8 · 40 · 1 · 4 personal questions with them. A change
   * to the engine that moves one of these has to change this line, and a change to this line is a
   * question a reviewer asks.
   *
   * The affectations sheet reads **73** and not 79 since 17 December 2026: the six fields of V5 and
   * V6 of the affected area — V, Y and X of each row — were retired by `RETIRED_FIELDS` because the
   * coordination found them never filled, and six blanks on every sheet are six chances to wonder
   * whether the datum is missing or whether there was none. V1 to V4 stay. The printed document is
   * unchanged and still prints all six rows: what was retired is the product's asking of them.
   *
   * The socioeconomic sheet's two figures are the ones worth reading twice. Its minimum is **two**
   * — the date and the canton — because everything else on those seven pages is what a household
   * said, and a questionnaire that refuses to be sent until somebody has answered for them is a
   * questionnaire that invites an invented answer. Its 40 personal questions are health,
   * disability, ethnicity, religion, political opinion, migratory status, income and the
   * identifiers, each classified from the category the sheet declares rather than from a default.
   */
  it("declares how many questions, minimums and personal fields each must come to", () => {
    expect(
      OFFICIAL_SURVEYS.map((survey) => [
        survey.templateKey,
        survey.questions,
        survey.requiredForOperation,
        survey.personal,
      ]),
    ).toEqual([
      ["levantamiento_areas_afectadas", 73, 5, 8],
      /* 130 desde el 18 dic 2026: el par X e Y (−1 + 2) y «Otras (especifique)» (+1). */
      ["encuesta_socioeconomica", 130, 3, 41],
      ["servicios_ecosistemicos", 57, 5, 1],
      ["precio_comercial_predios", 38, 8, 4],
    ]);
  });

  it("maps every document to its key and nothing else", () => {
    expect(TEMPLATE_KEYS).toEqual({
      affected_areas_land_acquisition: "levantamiento_areas_afectadas",
      socioeconomic_household_survey: "encuesta_socioeconomica",
      ecosystem_services: "servicios_ecosistemicos",
      commercial_value_affected_parcels: "precio_comercial_predios",
    });
  });

  /**
   * Where the counts come apart from the paper, and where they do not.
   *
   * The affectations sheet declares no addition and no split, so its 73 questions are its 79
   * printed scalar fields less the six retired, and there is nothing in it that could be adapted
   * twice. The socioeconomic
   * sheet declares neither either: 128 questions, 128 printed scalar fields, and no blank this
   * product decided to divide. The other two are +1 and −1+3, and those are the numbers the next
   * test holds to one application.
   */
  it("adapts three of the four and leaves the land-acquisition sheet alone", () => {
    expect(SPLIT_FIELDS["affected_areas_land_acquisition"]).toBeUndefined();
    expect(OPERATIONAL_ADDITIONS["affected_areas_land_acquisition"]).toBeUndefined();

    /*
     * La socioeconómica se adapta desde el 18 de diciembre de 2026: el par de coordenadas y la
     * cuarta casilla de participación. Antes de esa fecha no se tocaba, y este test lo afirmaba.
     */
    expect(Object.keys(SPLIT_FIELDS["socioeconomic_household_survey"] ?? {})).toEqual([
      "s_coordinates",
    ]);
    expect(SPLIT_FIELDS["socioeconomic_household_survey"]?.["s_coordinates"]).toHaveLength(2);
    expect(
      (OPERATIONAL_ADDITIONS["socioeconomic_household_survey"] ?? []).map((addition) => [
        addition.before,
        addition.question.code,
      ]),
    ).toEqual([["s_household_income", "s_income_part_otros_detail"]]);

    expect(Object.keys(SPLIT_FIELDS["ecosystem_services"] ?? {})).toEqual(["eco_location"]);
    expect(SPLIT_FIELDS["ecosystem_services"]?.["eco_location"]).toHaveLength(3);

    expect(
      (OPERATIONAL_ADDITIONS["commercial_value_affected_parcels"] ?? []).map((addition) => [
        addition.before,
        addition.question.code,
      ]),
    ).toEqual([["c_crop_type", "c_crops_apply"]]);
  });
});

/* ---------------------------------------------------------------------------------------------
 * the adaptation happens once, and cannot happen to its own output
 * ------------------------------------------------------------------------------------------ */

describe("an adaptation applies once", () => {
  it("adds the crops question before the printed field, exactly one of it", () => {
    const built = buildOfficialSurveyDefinition(commercialSheet());
    const codes = built.questions.map((question) => question.code);

    expect(codes.filter((code) => code === "c_crops_apply")).toHaveLength(1);
    expect(codes.indexOf("c_crops_apply")).toBe(codes.indexOf("c_crop_type") - 1);
    // One printed field in, two questions out: nothing printed was dropped to make room.
    expect(built.questions).toHaveLength(COMMERCIAL_FIELDS.length + 1);
  });

  it("turns the one printed territorial blank into three, and does not keep the blank", () => {
    const built = buildOfficialSurveyDefinition(ecosystemSheet());
    const codes = built.questions.map((question) => question.code);

    expect(codes).toContain("eco_location_province");
    expect(codes).toContain("eco_location_canton");
    expect(codes).toContain("eco_location_parish");
    // Asking for the same datum twice, once in a form the product cannot check.
    expect(codes).not.toContain("eco_location");
    expect(built.questions).toHaveLength(ECOSYSTEM_FIELDS.length - 1 + 3);
  });

  /**
   * The thing that stops 38 becoming 39 and 57 becoming 59.
   *
   * Every adaptation is keyed to the identifier of a **printed** field, and the build fails when
   * that field is absent rather than skipping the adaptation. A definition that has already been
   * adapted no longer prints `eco_location` or `c_crop_type`, so handing one back to the importer
   * is refused instead of adapted a second time.
   */
  it("refuses a sheet that no longer prints the field an adaptation is keyed to", () => {
    const alreadySplit = ECOSYSTEM_FIELDS.filter((field) => field["id"] !== "eco_location").concat([
      text("eco_location_province"),
      text("eco_location_canton"),
      text("eco_location_parish"),
    ]);
    expect(() => buildOfficialSurveyDefinition(ecosystemSheet(alreadySplit))).toThrow(
      /SPLIT_FIELDS names eco_location, which this specification does not print/,
    );

    const alreadyAdded = COMMERCIAL_FIELDS.filter((field) => field["id"] !== "c_crop_type").concat([
      text("c_crops_apply"),
    ]);
    expect(() => buildOfficialSurveyDefinition(commercialSheet(alreadyAdded))).toThrow(
      /OPERATIONAL_ADDITIONS places c_crops_apply before c_crop_type/,
    );
  });

  /**
   * And refuses the shape a re-feed actually has.
   *
   * Handing the importer its own output back does not usually *remove* the printed field — the
   * already-adapted definition still carries `c_crop_type` **and** the question the product added
   * before it. That is the second guard: a code the sheet now prints which an addition is about to
   * mint collides, and the build stops. Measured on the delivered specification on 11 December
   * 2026, a re-feed is refused for both adapted instruments and is a no-op for the third, which
   * declares no adaptation at all.
   */
  it("refuses a sheet that already prints the question the product adds", () => {
    // In the delivered definition `c_crops_apply` sits *before* `c_crop_type`, which is where the
    // addition would put it, so that is the order a re-feed has.
    const at = COMMERCIAL_FIELDS.findIndex((field) => field["id"] === "c_crop_type");
    const withBoth = [
      ...COMMERCIAL_FIELDS.slice(0, at),
      text("c_crops_apply"),
      ...COMMERCIAL_FIELDS.slice(at),
    ];
    expect(() => buildOfficialSurveyDefinition(commercialSheet(withBoth))).toThrow(
      /added question collides: c_crops_apply/,
    );

    // Whichever side of the printed field it lands on, the build stops rather than asking a
    // technician for the same datum twice.
    expect(() =>
      buildOfficialSurveyDefinition(
        commercialSheet(COMMERCIAL_FIELDS.concat([text("c_crops_apply")])),
      ),
    ).toThrow(/two fields share an identifier: c_crops_apply/);

    const atLocation = ECOSYSTEM_FIELDS.findIndex((field) => field["id"] === "eco_location");
    expect(() =>
      buildOfficialSurveyDefinition(
        ecosystemSheet([
          ...ECOSYSTEM_FIELDS.slice(0, atLocation),
          text("eco_location_province"),
          ...ECOSYSTEM_FIELDS.slice(atLocation),
        ]),
      ),
    ).toThrow(/added question collides: eco_location_province/);
    expect(() =>
      buildOfficialSurveyDefinition(
        ecosystemSheet(ECOSYSTEM_FIELDS.concat([text("eco_location_province")])),
      ),
    ).toThrow(/two fields share an identifier: eco_location_province/);
  });

  it("builds the same sheet twice in one process to the same definition", () => {
    const first = buildOfficialSurveyDefinition(ecosystemSheet());
    const second = buildOfficialSurveyDefinition(ecosystemSheet());

    expect(second.questions).toHaveLength(first.questions.length);
    expect(fingerprintOfOfficialSurvey(second)).toBe(fingerprintOfOfficialSurvey(first));
    // Three instruments are built in one run; neither may report the other's leftovers.
    expect(second.headingFallbacks).toEqual([]);
    expect(second.droppedNotes).toEqual([]);
  });

  it("fails an operating minimum that names a question the sheet has no field for", () => {
    const withoutPrice = COMMERCIAL_FIELDS.filter((field) => field["id"] !== "c_price_per_m2");
    expect(() => buildOfficialSurveyDefinition(commercialSheet(withoutPrice))).toThrow(
      /REQUIRED_FOR_OPERATION names c_price_per_m2/,
    );
  });
});

/* ---------------------------------------------------------------------------------------------
 * the declared expectation is what the command checks
 * ------------------------------------------------------------------------------------------ */

describe("what the command compares a build against", () => {
  it("names every disagreement at once rather than the first", () => {
    const mismatches = expectationMismatches(buildOfficialSurveyDefinition(commercialSheet()));

    // The sheet invented above is not the delivered one, so the counts differ — which is exactly
    // the condition the command refuses to import.
    expect(mismatches.join(" ")).toMatch(/questions: built 12, declared 38/);
    expect(mismatches.join(" ")).toMatch(/personal questions: built 0, declared 4/);
    // The key and the title are the delivered ones, so they do not appear.
    expect(mismatches.join(" ")).not.toMatch(/questionnaire key/);
    expect(mismatches.join(" ")).not.toMatch(/^title/m);
  });

  it("has an expectation for every document it has a key for", () => {
    for (const documentId of Object.keys(TEMPLATE_KEYS)) {
      expect(expectationOf(documentId)).toBeDefined();
    }
    expect(expectationMismatches({ documentId: "something_else" } as never)).toEqual([
      "no expectation is declared for something_else",
    ]);
  });
});

/* ---------------------------------------------------------------------------------------------
 * the territorial catalogue
 * ------------------------------------------------------------------------------------------ */

describe("the territorial catalogue", () => {
  /** The sheets that print all three territorial levels, and can therefore chain them. */
  const CHAINED_DOCUMENTS = [
    "affected_areas_land_acquisition",
    "ecosystem_services",
    "commercial_value_affected_parcels",
  ];

  /** Every catalogued question of the four instruments, from the overlay and from the split. */
  const catalogued = [
    ...Object.entries(OFFICIAL_SURVEY_CONTROLS).flatMap(([document, fields]) =>
      Object.entries(fields)
        .filter(([, controls]) => controls.catalog !== undefined)
        .map(([code, controls]) => ({ document, code, catalog: controls.catalog })),
    ),
    ...Object.entries(SPLIT_FIELDS).flatMap(([document, splits]) =>
      Object.values(splits)
        .flat()
        .filter((added) => added.catalog !== undefined)
        .map((added) => ({ document, code: added.code, catalog: added.catalog })),
    ),
  ];

  it("is the state's three levels and nothing else", () => {
    expect(catalogued.length).toBeGreaterThan(0);
    for (const entry of catalogued) {
      expect(["ec_province", "ec_canton", "ec_parish"]).toContain(entry.catalog?.kind);
    }
  });

  /**
   * A canton narrowed by its province and a parish by its canton, in each of the three sheets.
   *
   * This is the control that made *«asdasd»* — what the November test typed into all three boxes —
   * impossible to send, so what matters is not that a catalogue is declared but that the chain is
   * the real dependent one: a parish hanging off nothing would accept any parish in the country.
   */
  it("hangs a canton off its own sheet's province and a parish off its own sheet's canton", () => {
    const byDocument = new Map<string, typeof catalogued>();
    for (const entry of catalogued) {
      byDocument.set(entry.document, [...(byDocument.get(entry.document) ?? []), entry]);
    }
    // Every instrument asks where the parcel or the community is.
    expect([...byDocument.keys()].sort()).toEqual(Object.keys(TEMPLATE_KEYS).sort());

    for (const [document, entries] of byDocument) {
      if (!CHAINED_DOCUMENTS.includes(document)) continue;
      const of = (kind: string) => entries.find((entry) => entry.catalog?.kind === kind);
      const province = of("ec_province");
      const canton = of("ec_canton");
      const parish = of("ec_parish");

      expect(province, `${document} asks for a province`).toBeDefined();
      expect(canton, `${document} asks for a canton`).toBeDefined();
      expect(parish, `${document} asks for a parish`).toBeDefined();

      expect(province?.catalog?.parentQuestionCode).toBeNull();
      expect(canton?.catalog?.parentQuestionCode).toBe(province?.code);
      expect(parish?.catalog?.parentQuestionCode).toBe(canton?.code);
    }
  });

  /**
   * The socioeconomic sheet is the one that cannot be chained, and says so rather than pretending.
   *
   * Its first page prints *Barrio*, then *Parroquia*, then *Cantón* — the parish **before** the
   * canton, and no province at all. A dependent catalogue needs the parent answered first, so
   * hanging this parish off this canton would mean either reordering the delivered sheet or
   * offering a box that is empty until the technician scrolls down and back. Neither is a decision
   * a questionnaire importer gets to take about somebody else's instrument.
   *
   * So the canton is the national list — one catalogue, no parent — and the parish stays the free
   * text the sheet prints, with its reason recorded on the question rather than in a comment.
   */
  it("gives the socioeconomic sheet the national canton list, and no parish catalogue", () => {
    const entries = catalogued.filter(
      (entry) => entry.document === "socioeconomic_household_survey",
    );

    expect(entries.map((entry) => [entry.code, entry.catalog?.kind])).toEqual([
      ["s_canton", "ec_canton"],
    ]);
    expect(entries[0]?.catalog?.parentQuestionCode).toBeNull();

    const parish = OFFICIAL_SURVEY_CONTROLS["socioeconomic_household_survey"]?.["s_parish"];
    expect(parish?.catalog).toBeUndefined();
    expect(parish?.basis).toBe("pending");
    expect(parish?.because).toBeTruthy();
  });
});

/* ---------------------------------------------------------------------------------------------
 * what publishing these three does not change
 * ------------------------------------------------------------------------------------------ */

describe("the compliance gate is untouched by publishing a definition", () => {
  /**
   * A personal field is labelled, and the label is not a destination (TD-137).
   *
   * Publishing these three definitions says households *may be asked* these questions; it says
   * nothing about whether a real household's answer has anywhere to go, and SECURITY.md §10a's
   * review has authorised none. So the two claims are kept apart here: the importer classifies and
   * records, and it never makes a personal question something a capture cannot be sent without.
   */
  it("never makes a personal question required, and never counts it as an evaluation", () => {
    const personal = [
      { id: "p_name", kind: "name" },
      { id: "p_id", kind: "identity_or_tax_identifier" },
      { id: "p_phone", kind: "phone" },
      { id: "p_address", kind: "home_address" },
    ];
    const fields = COMMERCIAL_FIELDS.concat(
      personal.map(({ id, kind }) => ({ ...text(id), personal_data: kind })),
    );
    const built = buildOfficialSurveyDefinition(commercialSheet(fields));

    const marked = built.questions.filter((question) => question.sensitivity !== "NON_PERSONAL");
    expect(marked.map((question) => question.code).sort()).toEqual(
      personal.map(({ id }) => id).sort(),
    );
    for (const question of marked) {
      expect(question.sensitivity).toBe("PERSONAL");
      expect(question.required).toBe(false);
      expect(question.countsAsEvaluation).toBe(false);
    }
  });

  it("asks for no authorization, no consent and no signature", () => {
    const built = [
      buildOfficialSurveyDefinition(commercialSheet()),
      buildOfficialSurveyDefinition(ecosystemSheet()),
    ];
    /*
     * The sheets print a declaration above their signature lines and two signature areas each.
     * None of the three becomes a question: a signature is photographed evidence of a visit
     * (ADR-032) and a typed name is not a signature, and this product has no approved
     * authorization text for this campaign — so it writes none.
     */
    const added = [
      ...Object.values(OPERATIONAL_ADDITIONS)
        .flat()
        .map((addition) => addition.question),
      ...Object.values(SPLIT_FIELDS).flatMap((splits) => Object.values(splits).flat()),
    ];
    expect(added.length).toBeGreaterThan(0);
    for (const question of [...built.flatMap((one) => one.questions), ...added]) {
      const words = `${question.prompt} ${question.helpText ?? ""}`.toLowerCase();
      expect(words).not.toMatch(/\bautorizo\b|\bautorización\b|\bconsentimiento\b/);
      expect(words).not.toMatch(/\bfirma\b|\bfirmo\b/);
    }
  });

  it("builds a definition and nothing that could hold an answer", () => {
    const built = buildOfficialSurveyDefinition(ecosystemSheet());
    expect(Object.keys(built).sort()).toEqual([
      "description",
      "documentId",
      "droppedNotes",
      "graphicEvidence",
      "headingFallbacks",
      "name",
      "questions",
      "staticTexts",
      "templateKey",
    ]);
    for (const question of built.questions) {
      // The delivered example is completed and signed; no handwritten value is loaded as a default.
      expect(question).not.toHaveProperty("defaultValue");
      expect(question).not.toHaveProperty("value");
    }
  });
});

/* ---------------------------------------------------------------------------------------------
 * whose words these are
 * ------------------------------------------------------------------------------------------ */

describe("nothing here carries the previous road", () => {
  /**
   * The names and figures of the pilot study, which this delivery is not.
   *
   * `pnpm lint` already refuses these strings anywhere in `apps/` and `packages/` — and allowlists
   * `*.test.ts`, which is why they can be named here. This asserts the stronger thing: that the
   * definitions these three templates *produce* do not carry them either, including in a heading
   * or a help text composed by the engine out of several of the sheet's own notes.
   */
  const PREVIOUS_ROAD = [
    "zamora",
    "chinchipe",
    "puente del amor",
    "los hachos",
    "yantzaza",
    "provial",
    "ec-l1289",
    "2+840",
  ];

  it("does not appear in a declared rule, a title, a control's reason or a built definition", () => {
    const haystack = JSON.stringify([
      OFFICIAL_SURVEYS,
      OFFICIAL_SURVEY_CONTROLS,
      SPLIT_FIELDS,
      OPERATIONAL_ADDITIONS,
      REQUIRED_FOR_OPERATION,
      EVALUATION_QUESTIONS,
      OPERATIONAL_RULE_ORIGIN,
      buildOfficialSurveyDefinition(commercialSheet()),
      buildOfficialSurveyDefinition(ecosystemSheet()),
    ]).toLowerCase();

    for (const token of PREVIOUS_ROAD) expect(haystack).not.toContain(token);
  });

  /**
   * The minimums are ours until the consultancy says otherwise.
   *
   * An earlier version of the overlay attributed them to an instruction of Visión Ambiental that
   * the repository does not hold. Writing somebody else's name on a rule they did not make is the
   * same failure as writing an obligation into a sheet that does not state one, so the origin says
   * whose rule it is and that it is pending (TD-144).
   */
  it("says the operating minimums are the development team's, pending confirmation", () => {
    expect(OPERATIONAL_RULE_ORIGIN).toMatch(/equipo de desarrollo/);
    expect(OPERATIONAL_RULE_ORIGIN).toMatch(/pendiente de confirmación/);
    expect(OPERATIONAL_RULE_ORIGIN).not.toMatch(/18 sep/);
  });
});

/* ---------------------------------------------------------------------------------------------
 * reading the same delivery twice (ADR-048)
 * ------------------------------------------------------------------------------------------ */

/**
 * Is this questionnaire the one already published here?
 *
 * ## Why this describe exists at all
 *
 * The comparison used to be field by field, and it could never answer yes for a question carrying
 * any control. `saveSurveyDefinition` parses a definition through `authoredDefinitionSchema`, which
 * fills the absent keys of `constraints`, `appliesWhen` and `catalog` with `null`; so a date
 * question comes back out of the database as `{"format":"plain","unit":null,"maxDate":null,…}` while
 * the builder produces `{"format":"plain"}`. Two identical questionnaires, two different strings.
 *
 * The effect was that re-reading the same delivery reported *needs a new version* for all three
 * instruments, and the only thing between an operator and a second published version of each was
 * the refusal that asks for `newVersion` — which somebody re-importing the same sheets would
 * reasonably pass. «An identical re-import duplicates nothing» was true only because it refused
 * everything, including an identical one. Measured against staging, where the three were already
 * published from this very specification: `needs_new_version` before, `already_published as v1`
 * after.
 */
describe("the same questionnaire, read a second time", () => {
  /** What the storage gives back: the same definition, with every absent key filled with null. */
  function asStored(built: ReturnType<typeof buildOfficialSurveyDefinition>): Json {
    return JSON.parse(
      JSON.stringify({
        questions: built.questions.map((question) => ({
          ...question,
          constraints:
            question.constraints === undefined || question.constraints === null
              ? null
              : {
                  format: null,
                  unit: null,
                  minNumber: null,
                  maxNumber: null,
                  maxLength: null,
                  minDate: null,
                  maxDate: null,
                  ...question.constraints,
                },
        })),
      }),
    ) as Json;
  }

  it("is recognised even though the stored form carries every absent control as null", () => {
    const built = buildOfficialSurveyDefinition(commercialSheet());
    expect(sameOfficialDefinition(built, asStored(built))).toBe(true);
  });

  it("is recognised when the stored form writes the same keys in another order", () => {
    const built = buildOfficialSurveyDefinition(ecosystemSheet());
    const stored = JSON.parse(JSON.stringify(asStored(built))) as {
      questions: Array<Record<string, unknown>>;
    };
    stored.questions = stored.questions.map((question) =>
      Object.fromEntries(Object.entries(question).reverse()),
    );
    expect(sameOfficialDefinition(built, stored as unknown as Json)).toBe(true);
  });

  it("is not recognised when a question's prompt differs", () => {
    const built = buildOfficialSurveyDefinition(commercialSheet());
    const stored = JSON.parse(JSON.stringify(asStored(built))) as {
      questions: Array<Record<string, unknown>>;
    };
    const first = stored.questions[0];
    if (first !== undefined) first["prompt"] = "otra pregunta";
    expect(sameOfficialDefinition(built, stored as unknown as Json)).toBe(false);
  });

  it("is not recognised when the stored form has one question fewer", () => {
    const built = buildOfficialSurveyDefinition(commercialSheet());
    const stored = JSON.parse(JSON.stringify(asStored(built))) as {
      questions: Array<Record<string, unknown>>;
    };
    stored.questions = stored.questions.slice(1);
    expect(sameOfficialDefinition(built, stored as unknown as Json)).toBe(false);
  });

  /**
   * A stored definition this version cannot read is a different questionnaire, not an equal one.
   *
   * The schema is `.strict()`, so an unknown key fails the parse and the comparison answers no. The
   * safe direction: a questionnaire nobody can parse is one nobody should silently treat as the one
   * already published.
   */
  it("is not recognised when the stored form carries a key this version does not know", () => {
    const built = buildOfficialSurveyDefinition(commercialSheet());
    const stored = JSON.parse(JSON.stringify(asStored(built))) as {
      questions: Array<Record<string, unknown>>;
    };
    const first = stored.questions[0];
    if (first !== undefined) first["inventado"] = true;
    expect(sameOfficialDefinition(built, stored as unknown as Json)).toBe(false);
  });
});

/* ---------------------------------------------------------------------------------------------
 * what the campaign selector would offer
 * ------------------------------------------------------------------------------------------ */

/**
 * The requirement is not «the three were written» but «the three are what is there».
 *
 * A campaign is assigned by picking a questionnaire from a list. A training version, a leftover
 * draft or a one-question sheet in that list is a wrong form a technician can be sent out with, so
 * the selector is read back after the run and anything a campaign could wrongly pick is named.
 */
describe("the selector, read back", () => {
  type View = Parameters<typeof officialSelectorFindings>[0];
  type Verified = Map<
    string,
    { checked: boolean; matching: Set<string>; openCampaignNames: ReadonlyArray<string> }
  >;

  function view(
    templates: Array<{
      key: string;
      versions: Array<{ versionLabel: string; status: string }>;
    }>,
  ): View {
    return {
      templates: templates.map((template) => ({
        id: template.key,
        key: template.key,
        name: template.key,
        versions: template.versions.map((version) => ({
          id: `${template.key}:${version.versionLabel}`,
          versionLabel: version.versionLabel,
          status: version.status,
        })),
      })),
    } as unknown as View;
  }

  const keys = OFFICIAL_SURVEYS.map((survey) => survey.templateKey);
  const three = keys.map((key) => ({
    key,
    versions: [{ versionLabel: "v1", status: "PUBLISHED" }],
  }));

  /** Every published version of every named template was read and is this delivery's. */
  function allChecked(v: View, matching = true): Verified {
    return new Map(
      v.templates.map((template) => [
        template.key,
        {
          checked: true,
          matching: new Set(
            matching
              ? template.versions.filter((x) => x.status === "PUBLISHED").map((x) => x.id)
              : [],
          ),
          openCampaignNames: [],
        },
      ]),
    );
  }

  it("says nothing when the three are there, one published version each, and each asks what was delivered", () => {
    const v = view(three);
    expect(officialSelectorFindings(v, allChecked(v))).toEqual([]);
  });

  /**
   * The finding this file exists for.
   *
   * Counting versions said «one published version each», which is true and is not the question. A
   * project holding a *different* v1 of one sheet read as a clean selector, and a campaign opened
   * from it would have sent a technician out with the wrong form.
   */
  it("names a published version whose questions are not the delivered ones", () => {
    const v = view(three);
    const verified = allChecked(v);
    verified.set(keys[0]!, { checked: true, matching: new Set(), openCampaignNames: [] });
    const findings = officialSelectorFindings(v, verified);
    expect(findings).toEqual([{ code: "content_differs", templateKey: keys[0]!, label: "v1" }]);
  });

  /** A run that read one instrument has compared one instrument. Silence would read as approval. */
  it("says it has not checked the content of an instrument this run did not read", () => {
    const v = view(three);
    const verified = allChecked(v);
    verified.set(keys[2]!, { checked: false, matching: new Set(), openCampaignNames: [] });
    expect(officialSelectorFindings(v, verified)).toEqual([
      { code: "content_unchecked", templateKey: keys[2]! },
    ]);
  });

  it("names a questionnaire that is not one of the three", () => {
    const v = view([...three, { key: "ficha_de_entrenamiento", versions: [] }]);
    const findings = officialSelectorFindings(v, allChecked(v));
    expect(findings).toEqual([{ code: "not_delivered", templateKey: "ficha_de_entrenamiento" }]);
  });

  it("names one of the three that is missing", () => {
    const v = view(three.slice(1));
    expect(officialSelectorFindings(v, allChecked(v))).toEqual([
      { code: "missing", templateKey: keys[0]! },
    ]);
  });

  it("names two published versions, because a campaign would have to choose", () => {
    const v = view([
      {
        key: keys[0]!,
        versions: [
          { versionLabel: "v1", status: "PUBLISHED" },
          { versionLabel: "v2", status: "PUBLISHED" },
        ],
      },
      ...three.slice(1),
    ]);
    expect(officialSelectorFindings(v, allChecked(v))).toEqual([
      { code: "several_published", templateKey: keys[0]!, labels: ["v1", "v2"] },
    ]);
  });

  it("names a draft left open", () => {
    const v = view([
      {
        key: keys[0]!,
        versions: [
          { versionLabel: "v1", status: "PUBLISHED" },
          { versionLabel: "v2", status: "DRAFT" },
        ],
      },
      ...three.slice(1),
    ]);
    expect(officialSelectorFindings(v, allChecked(v))).toEqual([
      { code: "draft_open", templateKey: keys[0]!, label: "v2" },
    ]);
  });
});

/* ---------------------------------------------------------------------------------------------
 * planning a run over the delivery
 * ------------------------------------------------------------------------------------------ */

describe("planning the run", () => {
  it("refuses a specification that does not carry the named instrument", () => {
    expect(() =>
      planOfficialSurveyDefinitions({
        specification: { documents: [] } as unknown as Json,
        documents: [OFFICIAL_SURVEYS[0]!.documentId],
      }),
    ).toThrow(/has no document/);
  });

  it("refuses when nothing was named", () => {
    expect(() =>
      planOfficialSurveyDefinitions({
        specification: { documents: [] } as unknown as Json,
        documents: [],
      }),
    ).toThrow(/nothing to read/);
  });

  /**
   * A sheet the declared table says nothing about is refused here, in the planner.
   *
   * It used to be refused by the command, which meant a surface importing the same specification
   * could have written a questionnaire the command would not have. The refusal belongs where the
   * plan is made, so every caller gets it.
   */
  it("refuses a sheet the declared table says nothing about", () => {
    expect(() =>
      planOfficialSurveyDefinitions({
        specification: {
          documents: [{ id: "ficha_inventada", title: "Inventada", sections: [] }],
        } as unknown as Json,
        documents: ["ficha_inventada"],
      }),
    ).toThrow(/no questionnaire key declared|no expectation is declared/);
  });
});

describe("qué hallazgo del selector impide dar por buena una ejecución", () => {
  const cubiertas = new Set(["levantamiento_areas_afectadas"]);

  /*
   * Lo que esto detecta: el guardián fallaba sobre **toda** la lista. En una ejecución de un solo
   * documento eso incluye «no comprobé las otras dos» y «falta una cuarta», que son hechos sobre
   * instrumentos que la ejecución no leyó — y la corrección quedaba informada como fallo.
   */
  it("no bloquea por los instrumentos que esta ejecución no leyó", () => {
    const findings = [
      { code: "content_unchecked", templateKey: "encuesta_socioeconomica" },
      { code: "content_unchecked", templateKey: "servicios_ecosistemicos" },
      { code: "missing", templateKey: "precio_comercial_predios" },
    ] as const;
    expect(blockingSelectorFindings(findings, { covered: cubiertas, correction: false })).toEqual(
      [],
    );
  });

  /*
   * Y lo que esto detecta: una corrección publicada deja dos versiones y una anterior que difiere.
   * Es lo que significa publicar la siguiente (ADR-006). Fallar por ello es fallar por haber hecho
   * exactamente lo aprobado.
   */
  it("no bloquea por las dos versiones que una corrección deja", () => {
    const findings = [
      {
        code: "several_published",
        templateKey: "levantamiento_areas_afectadas",
        labels: ["v1", "v2"],
      },
      { code: "content_differs", templateKey: "levantamiento_areas_afectadas", label: "v1" },
    ] as const;
    expect(blockingSelectorFindings(findings, { covered: cubiertas, correction: true })).toEqual(
      [],
    );
    // Sin corrección sí bloquean: dos versiones publicadas que nadie pidió es otra cosa.
    expect(
      blockingSelectorFindings(findings, { covered: cubiertas, correction: false }),
    ).toHaveLength(2);
  });

  /* Y nada se relaja sobre el documento que sí se leyó. */
  it("sigue bloqueando por un borrador abierto, por la plantilla que falta y por lo no entregado", () => {
    const findings = [
      { code: "draft_open", templateKey: "levantamiento_areas_afectadas", label: "v3" },
      { code: "missing", templateKey: "levantamiento_areas_afectadas" },
      { code: "no_published", templateKey: "levantamiento_areas_afectadas" },
      { code: "not_delivered", templateKey: "levantamiento_areas_afectadas" },
    ] as const;
    expect(
      blockingSelectorFindings(findings, { covered: cubiertas, correction: true }),
    ).toHaveLength(4);
  });
});
