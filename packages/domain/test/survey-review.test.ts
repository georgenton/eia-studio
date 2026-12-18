import { describe, expect, it } from "vitest";

import {
  assertAuthoredVersionPublishable,
  assertSubmissionComplete,
  DEFAULT_CONSTRAINTS,
  DEFAULT_MAX_LENGTH,
  incompatibleTerritorialAnswers,
  isApplicable,
  reviewSubmission,
  type AnswerInput,
  type CatalogKind,
  type QuestionConstraints,
  type ReviewableQuestion,
  type TerritoryLookup,
} from "../src/index";

/**
 * What the 27 November field test could not be told, asserted.
 *
 * A technician filled the official affectations sheet end to end and the capture stayed on the
 * device, because the only thing the screen could say was that something was wrong. Every test
 * here is a sentence the product can now put beside a question.
 */

const question = (
  overrides: Partial<ReviewableQuestion> & Pick<ReviewableQuestion, "code" | "type">,
): ReviewableQuestion => ({
  ordinal: 0,
  prompt: overrides.code,
  helpText: null,
  required: false,
  sensitivity: "NON_PERSONAL",
  options: [],
  ...overrides,
});

const constraints = (overrides: Partial<QuestionConstraints>): QuestionConstraints => ({
  ...DEFAULT_CONSTRAINTS,
  ...overrides,
});

const answers = (entries: Record<string, AnswerInput>): ReadonlyMap<string, AnswerInput> =>
  new Map(Object.entries(entries));

const text = (value: string): AnswerInput => ({ kind: "text", value });
const option = (optionCode: string): AnswerInput => ({ kind: "option", optionCode });
const num = (value: number): AnswerInput => ({ kind: "number", value });

/** Zamora Chinchipe → Yantzaza → a parish of it, as the DPA codes nest. */
const ecuador: TerritoryLookup = {
  parentOf(kind: CatalogKind, code: string) {
    const table: Record<CatalogKind, Record<string, string | null>> = {
      country: { EC: null, CO: null },
      ec_province: { "19": "EC", "11": "EC" },
      ec_canton: { "1906": "19", "1101": "11" },
      ec_parish: { "190650": "1906", "110150": "1101" },
    };
    return table[kind][code];
  },
};

describe("reviewSubmission", () => {
  it("reports every problem, not only the first", () => {
    const questions = [
      question({ code: "fecha", type: "DATE", ordinal: 0, required: true }),
      question({ code: "area", type: "DECIMAL", ordinal: 1, required: true }),
      question({ code: "nombre", type: "SHORT_TEXT", ordinal: 2, required: true }),
    ];
    const issues = reviewSubmission(questions, answers({}));
    expect(issues.map((issue) => issue.questionCode)).toEqual(["fecha", "area", "nombre"]);
    expect(new Set(issues.map((issue) => issue.code))).toEqual(new Set(["required"]));
  });

  it("lists issues in the order of the sheet, whatever order the answers arrived in", () => {
    const questions = [
      question({ code: "tercera", type: "SHORT_TEXT", ordinal: 2, required: true }),
      question({ code: "primera", type: "SHORT_TEXT", ordinal: 0, required: true }),
      question({ code: "segunda", type: "SHORT_TEXT", ordinal: 1, required: true }),
    ];
    expect(reviewSubmission(questions, answers({})).map((issue) => issue.questionCode)).toEqual([
      "primera",
      "segunda",
      "tercera",
    ]);
  });

  it("treats whitespace as unanswered for a required text question", () => {
    const questions = [question({ code: "nombre", type: "SHORT_TEXT", required: true })];
    const issues = reviewSubmission(questions, answers({ nombre: { kind: "text", value: "   " } }));
    expect(issues).toEqual([{ questionCode: "nombre", code: "required_blank" }]);
  });

  it("counts zero and a chosen No as answers", () => {
    const questions = [
      question({ code: "arboles", type: "INTEGER", required: true }),
      question({
        code: "gravamen",
        type: "SINGLE_CHOICE",
        required: true,
        options: [
          { code: "si", label: "SI", ordinal: 0 },
          { code: "no", label: "NO", ordinal: 1 },
        ],
      }),
    ];
    const issues = reviewSubmission(
      questions,
      answers({
        arboles: { kind: "number", value: 0 },
        gravamen: { kind: "option", optionCode: "no" },
      }),
    );
    expect(issues).toEqual([]);
  });

  it("refuses a decimal where the sheet asks for a whole number, and says the value", () => {
    const questions = [question({ code: "pisos", type: "INTEGER" })];
    const issues = reviewSubmission(questions, answers({ pisos: { kind: "number", value: 2.5 } }));
    expect(issues).toEqual([
      { questionCode: "pisos", code: "expected_integer", params: { value: 2.5 } },
    ]);
  });

  it("applies only the bounds the sheet states", () => {
    const bounded = question({
      code: "edad",
      type: "INTEGER",
      constraints: constraints({ minNumber: 0, maxNumber: 120 }),
    });
    const unbounded = question({ code: "area", type: "DECIMAL" });
    expect(reviewSubmission([bounded], answers({ edad: { kind: "number", value: 130 } }))).toEqual([
      { questionCode: "edad", code: "above_max", params: { max: 120 } },
    ]);
    expect(reviewSubmission([bounded], answers({ edad: { kind: "number", value: -1 } }))).toEqual([
      { questionCode: "edad", code: "below_min", params: { min: 0 } },
    ]);
    // Nothing printed a ceiling for an area, so nothing imposes one.
    expect(
      reviewSubmission([unbounded], answers({ area: { kind: "number", value: 9_999_999 } })),
    ).toEqual([]);
  });

  it("keeps an identifier's leading zeros and refuses one that is not digits", () => {
    const cedula = question({
      code: "a_owner_id",
      type: "SHORT_TEXT",
      constraints: constraints({ format: "identifier" }),
    });
    expect(
      reviewSubmission([cedula], answers({ a_owner_id: { kind: "text", value: "0102312312" } })),
    ).toEqual([]);
    expect(
      reviewSubmission([cedula], answers({ a_owner_id: { kind: "text", value: "01-023 123" } })),
    ).toEqual([{ questionCode: "a_owner_id", code: "identifier_not_digits" }]);
  });

  it("refuses a date in the future only where the question says so", () => {
    const birth = question({
      code: "nacimiento",
      type: "DATE",
      constraints: constraints({ maxDateIsToday: true }),
    });
    const planned = question({ code: "prevista", type: "DATE" });
    const given = answers({
      nacimiento: { kind: "date", value: "2030-01-01" },
      prevista: { kind: "date", value: "2030-01-01" },
    });
    const issues = reviewSubmission([birth, planned], given, { today: "2026-12-09" });
    expect(issues).toEqual([
      { questionCode: "nacimiento", code: "future_date", params: { today: "2026-12-09" } },
    ]);
  });

  it("names a date that is not a real day", () => {
    const questions = [question({ code: "fecha", type: "DATE" })];
    const issues = reviewSubmission(
      questions,
      answers({ fecha: { kind: "date", value: "2026-02-31" } }),
    );
    expect(issues[0]?.code).toBe("expected_date");
  });

  it("refuses an option that is not this version's", () => {
    const questions = [
      question({
        code: "lado",
        type: "SINGLE_CHOICE",
        options: [
          { code: "der", label: "DER", ordinal: 0 },
          { code: "izq", label: "IZQ", ordinal: 1 },
        ],
      }),
    ];
    const issues = reviewSubmission(
      questions,
      answers({ lado: { kind: "option", optionCode: "centro" } }),
    );
    expect(issues).toEqual([
      { questionCode: "lado", code: "unknown_option", params: { option: "centro" } },
    ]);
  });

  it("keeps every chosen option of a multiple selection", () => {
    const questions = [
      question({
        code: "fuente",
        type: "MULTI_CHOICE",
        options: [
          { code: "mercado", label: "Mercado local", ordinal: 0 },
          { code: "avaluo", label: "Avalúo catastral", ordinal: 1 },
        ],
      }),
    ];
    expect(
      reviewSubmission(
        questions,
        answers({ fuente: { kind: "options", optionCodes: ["mercado", "avaluo"] } }),
      ),
    ).toEqual([]);
  });
});

describe("a question that applies only sometimes", () => {
  const tenure = question({
    code: "a_tenure",
    type: "SINGLE_CHOICE",
    ordinal: 0,
    options: [
      { code: "escrituras", label: "PROPIETARIO POSEE ESCRITURAS", ordinal: 0 },
      { code: "posesionario", label: "POSESIONARIO", ordinal: 1 },
    ],
  });
  const registryDate = question({
    code: "a_registry_date",
    type: "DATE",
    ordinal: 1,
    required: true,
    appliesWhen: { whenQuestionCode: "a_tenure", anyOfOptionCodes: ["escrituras"] },
  });

  it("is required when its condition holds", () => {
    const issues = reviewSubmission(
      [tenure, registryDate],
      answers({ a_tenure: { kind: "option", optionCode: "escrituras" } }),
    );
    expect(issues).toEqual([{ questionCode: "a_registry_date", code: "required" }]);
  });

  it("is not required when it does not apply", () => {
    const issues = reviewSubmission(
      [tenure, registryDate],
      answers({ a_tenure: { kind: "option", optionCode: "posesionario" } }),
    );
    expect(issues).toEqual([]);
  });

  it("stays required while the controlling question is unanswered", () => {
    // Silence is not an excuse: treating it as "does not apply" would quietly drop a required
    // answer because an earlier tick was forgotten.
    expect(isApplicable(registryDate, answers({}))).toBe(true);
    expect(reviewSubmission([tenure, registryDate], answers({}))).toEqual([
      { questionCode: "a_registry_date", code: "required" },
    ]);
  });

  it("keeps an answer that stopped applying, and does not complain about it", () => {
    const issues = reviewSubmission(
      [tenure, registryDate],
      answers({
        a_tenure: { kind: "option", optionCode: "posesionario" },
        a_registry_date: { kind: "date", value: "2020-05-05" },
      }),
    );
    expect(issues).toEqual([]);
  });
});

describe("the territorial cascade", () => {
  const province = question({
    code: "provincia",
    type: "SHORT_TEXT",
    ordinal: 0,
    catalog: { kind: "ec_province", parentQuestionCode: null },
  });
  const canton = question({
    code: "canton",
    type: "SHORT_TEXT",
    ordinal: 1,
    catalog: { kind: "ec_canton", parentQuestionCode: "provincia" },
  });
  const parish = question({
    code: "parroquia",
    type: "SHORT_TEXT",
    ordinal: 2,
    catalog: { kind: "ec_parish", parentQuestionCode: "canton" },
  });
  const all = [province, canton, parish];

  it("accepts a consistent chain", () => {
    const issues = reviewSubmission(
      all,
      answers({
        provincia: { kind: "text", value: "19" },
        canton: { kind: "text", value: "1906" },
        parroquia: { kind: "text", value: "190650" },
      }),
      { territory: ecuador },
    );
    expect(issues).toEqual([]);
  });

  it("refuses a canton of another province", () => {
    const issues = reviewSubmission(
      all,
      answers({
        provincia: { kind: "text", value: "19" },
        canton: { kind: "text", value: "1101" },
      }),
      { territory: ecuador },
    );
    expect(issues).toEqual([
      { questionCode: "canton", code: "catalog_parent_mismatch", params: { parent: "provincia" } },
    ]);
  });

  it("says which level has to be chosen first", () => {
    const issues = reviewSubmission(all, answers({ canton: { kind: "text", value: "1906" } }), {
      territory: ecuador,
    });
    expect(issues).toEqual([
      { questionCode: "canton", code: "catalog_parent_missing", params: { parent: "provincia" } },
    ]);
  });

  it("refuses a code the catalogue does not hold", () => {
    const issues = reviewSubmission(
      [province],
      answers({ provincia: { kind: "text", value: "99" } }),
      { territory: ecuador },
    );
    expect(issues).toEqual([
      { questionCode: "provincia", code: "catalog_unknown_code", params: { code: "99" } },
    ]);
  });

  it("names the answers a change of province left dangling, and rewrites none of them", () => {
    const given = answers({
      provincia: { kind: "text", value: "11" },
      canton: { kind: "text", value: "1906" },
      parroquia: { kind: "text", value: "190650" },
    });
    /*
     * The canton no longer belongs to the province, and the parish hangs under that canton — so
     * **both** have to be chosen again, and the summary says so in one pass. Reporting only the
     * canton would show one entry where two answers are wrong, and the second would appear only
     * after the first was corrected (Bloque C: *«el resumen debe conducir también a la parroquia
     * si resulta afectada»*).
     */
    expect(incompatibleTerritorialAnswers(all, given, ecuador)).toEqual(["canton", "parroquia"]);
    // And rewrites neither: the technician chose them, and only they can choose again.
    expect(given.get("canton")).toEqual({ kind: "text", value: "1906" });
    expect(given.get("parroquia")).toEqual({ kind: "text", value: "190650" });
  });

  it("checks nothing about territory when no catalogue is supplied", () => {
    const issues = reviewSubmission(all, answers({ provincia: { kind: "text", value: "99" } }));
    expect(issues).toEqual([]);
  });
});

describe("a draft is not a submission", () => {
  it("reports what is wrong with what is written, and never what is missing", () => {
    const questions = [
      question({ code: "fecha", type: "DATE", ordinal: 0, required: true }),
      question({ code: "pisos", type: "INTEGER", ordinal: 1 }),
    ];
    const issues = reviewSubmission(questions, answers({ pisos: { kind: "number", value: 2.5 } }), {
      requireComplete: false,
    });
    expect(issues.map((issue) => issue.code)).toEqual(["expected_integer"]);
  });
});

describe("the server's gate and the technician's list are one implementation", () => {
  it("throws for the same questionnaire the review calls incomplete", () => {
    const questions = [question({ code: "fecha", type: "DATE", required: true })];
    expect(reviewSubmission(questions, answers({}))).toHaveLength(1);
    expect(() => assertSubmissionComplete(questions, answers({}))).toThrow(/fecha/);
  });

  it("still refuses an answer to a question this version does not have", () => {
    const questions = [question({ code: "fecha", type: "DATE" })];
    expect(() =>
      assertSubmissionComplete(questions, answers({ otra: { kind: "text", value: "x" } })),
    ).toThrow(/does not exist/);
  });

  it("accepts what the review finds nothing wrong with", () => {
    const questions = [
      question({ code: "fecha", type: "DATE", required: true }),
      question({ code: "nota", type: "LONG_TEXT" }),
    ];
    const given = answers({
      fecha: { kind: "date", value: "2026-12-09" },
      nota: { kind: "text", value: "sin novedad" },
    });
    expect(reviewSubmission(questions, given)).toEqual([]);
    expect(() => assertSubmissionComplete(questions, given)).not.toThrow();
  });
});

describe("publishing a questionnaire that carries controls", () => {
  const base = (code: string, extra: Record<string, unknown> = {}) => ({
    code,
    ordinal: 0,
    type: "SHORT_TEXT" as const,
    prompt: code,
    helpText: null,
    required: false,
    sensitivity: "NON_PERSONAL" as const,
    section: null,
    options: [],
    translations: {},
    ...extra,
  });

  const tenure = base("a_tenure", {
    ordinal: 0,
    type: "SINGLE_CHOICE" as const,
    options: [
      { code: "escrituras", ordinal: 0, label: "PROPIETARIO POSEE ESCRITURAS", translations: {} },
      { code: "posesionario", ordinal: 1, label: "POSESIONARIO", translations: {} },
    ],
  });

  it("accepts a condition that names a real option of a real question", () => {
    expect(() =>
      assertAuthoredVersionPublishable({
        questions: [
          tenure,
          base("a_registry_date", {
            ordinal: 1,
            type: "DATE" as const,
            appliesWhen: { whenQuestionCode: "a_tenure", anyOfOptionCodes: ["escrituras"] },
          }),
        ],
      }),
    ).not.toThrow();
  });

  it("refuses a condition on a question this version does not have", () => {
    expect(() =>
      assertAuthoredVersionPublishable({
        questions: [
          base("a_registry_date", {
            type: "DATE" as const,
            appliesWhen: { whenQuestionCode: "a_tenure", anyOfOptionCodes: ["escrituras"] },
          }),
        ],
      }),
    ).toThrow(/no such question/);
  });

  it("refuses a condition on an option that question does not offer", () => {
    expect(() =>
      assertAuthoredVersionPublishable({
        questions: [
          tenure,
          base("a_registry_date", {
            ordinal: 1,
            type: "DATE" as const,
            appliesWhen: { whenQuestionCode: "a_tenure", anyOfOptionCodes: ["arrendatario"] },
          }),
        ],
      }),
    ).toThrow(/does not offer/);
  });

  it("refuses a question whose own answer decides whether it is asked", () => {
    expect(() =>
      assertAuthoredVersionPublishable({
        questions: [
          base("a_tenure", {
            type: "SINGLE_CHOICE" as const,
            options: [
              { code: "si", ordinal: 0, label: "SI", translations: {} },
              { code: "no", ordinal: 1, label: "NO", translations: {} },
            ],
            appliesWhen: { whenQuestionCode: "a_tenure", anyOfOptionCodes: ["si"] },
          }),
        ],
      }),
    ).toThrow(/its own answer/);
  });

  it("refuses two conditions that depend on each other", () => {
    const choice = (code: string, when: string) =>
      base(code, {
        type: "SINGLE_CHOICE" as const,
        options: [
          { code: "si", ordinal: 0, label: "SI", translations: {} },
          { code: "no", ordinal: 1, label: "NO", translations: {} },
        ],
        appliesWhen: { whenQuestionCode: when, anyOfOptionCodes: ["si"] },
      });
    expect(() =>
      assertAuthoredVersionPublishable({
        questions: [
          { ...choice("uno", "dos"), ordinal: 0 },
          { ...choice("dos", "uno"), ordinal: 1 },
        ],
      }),
    ).toThrow(/circle/);
  });

  it("refuses a catalogue level above a question the sheet asks later", () => {
    expect(() =>
      assertAuthoredVersionPublishable({
        questions: [
          base("canton", {
            ordinal: 0,
            catalog: { kind: "ec_canton", parentQuestionCode: "provincia" },
          }),
          base("provincia", {
            ordinal: 1,
            catalog: { kind: "ec_province", parentQuestionCode: null },
          }),
        ],
      }),
    ).toThrow(/asks later/);
  });

  it("refuses a catalogue on a question that would store a number", () => {
    expect(() =>
      assertAuthoredVersionPublishable({
        questions: [
          base("provincia", {
            type: "DECIMAL" as const,
            catalog: { kind: "ec_province", parentQuestionCode: null },
          }),
        ],
      }),
    ).toThrow(/stores a code/);
  });
});

/**
 * *«Al menos una respuesta propia de la evaluación, fuera de la cabecera y de los datos
 * prellenados»* — Visión Ambiental's operating rule of 18 September 2026, Bloque B.
 *
 * The rule exists because every other required field of these sheets can be satisfied from what
 * the assignment already told the technician: a date, a parcel number and three territorial
 * levels. A sheet carrying only those has recorded nothing anybody looked at.
 */
describe("at least one of the sheet's own findings", () => {
  const header = question({
    code: "a_parcel_parcel_number",
    type: "SHORT_TEXT",
    ordinal: 0,
    required: true,
  });
  const tenure = question({
    code: "a_tenure",
    type: "SINGLE_CHOICE",
    ordinal: 1,
    countsAsEvaluation: true,
    options: [
      { code: "posesionario", label: "POSESIONARIO", ordinal: 0 },
      { code: "propietario_posee_escrituras", label: "PROPIETARIO POSEE ESCRITURAS", ordinal: 1 },
    ],
  });
  const affected = question({
    code: "a_land_affected",
    type: "SINGLE_CHOICE",
    ordinal: 2,
    countsAsEvaluation: true,
    options: [
      { code: "si", label: "SI", ordinal: 0 },
      { code: "no", label: "NO", ordinal: 1 },
    ],
  });
  const measure = question({
    code: "a_land_measure",
    type: "DECIMAL",
    ordinal: 3,
    countsAsEvaluation: true,
  });
  const sheet = [header, tenure, affected, measure];

  it("refuses a sheet whose only answers are its header", () => {
    const issues = reviewSubmission(sheet, answers({ a_parcel_parcel_number: text("041") }));
    expect(issues.map((issue) => issue.code)).toEqual(["evaluation_answer_missing"]);
    // Anchored on the first evaluative question, so the summary's entry leads somewhere useful.
    expect(issues[0]?.questionCode).toBe("a_tenure");
  });

  it("counts an answer of «NO» as an answer", () => {
    const issues = reviewSubmission(
      sheet,
      answers({ a_parcel_parcel_number: text("041"), a_land_affected: option("no") }),
    );
    expect(issues).toEqual([]);
  });

  it("counts a true zero as an answer", () => {
    const issues = reviewSubmission(
      sheet,
      answers({
        a_parcel_parcel_number: text("041"),
        a_land_measure: { kind: "number", value: 0 },
      }),
    );
    expect(issues).toEqual([]);
  });

  it("does not let a question that no longer applies discharge the rule", () => {
    const registryArea = question({
      code: "a_registry_area",
      type: "DECIMAL",
      ordinal: 4,
      countsAsEvaluation: true,
      appliesWhen: {
        whenQuestionCode: "a_tenure",
        anyOfOptionCodes: ["propietario_posee_escrituras"],
      },
    });
    const issues = reviewSubmission(
      [header, tenure, registryArea],
      answers({
        a_parcel_parcel_number: text("041"),
        // A tenure that is not «posee escrituras», so the registral block does not apply …
        a_tenure: option("posesionario"),
      }),
    );
    // … and the sheet is sendable, because answering the tenure *is* an evaluation answer.
    expect(issues).toEqual([]);
  });

  it("says nothing when the version declares no evaluation set", () => {
    const plain = [question({ code: "q1", type: "SHORT_TEXT" })];
    expect(reviewSubmission(plain, answers({}))).toEqual([]);
  });

  it("is silent while a draft is being saved", () => {
    const issues = reviewSubmission(sheet, answers({}), { requireComplete: false });
    expect(issues).toEqual([]);
  });
});

/**
 * The defects of form and validation the 174-question matrix recorded, each as the sentence the
 * product now puts beside a question.
 */
describe("an abscissa keeps its notation", () => {
  const chainage = question({
    code: "a_parcel_chainage_initial",
    type: "SHORT_TEXT",
    constraints: constraints({ format: "chainage" }),
  });

  it.each(["2+840", "0+000", "12+345", "2 + 840", "2+840,50", "12+345.5"])(
    "accepts %s",
    (value) => {
      expect(
        reviewSubmission([chainage], answers({ a_parcel_chainage_initial: text(value) })),
      ).toEqual([]);
    },
  );

  it.each(["2840", "2+84", "km 2+840", "dos más ochocientos", "2+", "+840"])(
    "refuses %s, because the sheet asks for the notation and not a bare number",
    (value) => {
      expect(
        reviewSubmission([chainage], answers({ a_parcel_chainage_initial: text(value) })),
      ).toEqual([{ questionCode: "a_parcel_chainage_initial", code: "chainage_not_abscissa" }]);
    },
  );

  it("says nothing about a question that declares no format", () => {
    const plain = question({ code: "sector", type: "SHORT_TEXT" });
    expect(reviewSubmission([plain], answers({ sector: text("2840") }))).toEqual([]);
  });
});

describe("a question that stopped applying is not measured", () => {
  const trigger = question({
    code: "has_building",
    type: "SINGLE_CHOICE",
    options: [
      { code: "YES", label: "Sí", ordinal: 0 },
      { code: "NO", label: "No", ordinal: 1 },
    ],
  });
  const area = question({
    code: "building_area",
    type: "DECIMAL",
    ordinal: 1,
    required: true,
    constraints: constraints({ minNumber: 10 }),
    appliesWhen: { whenQuestionCode: "has_building", anyOfOptionCodes: ["YES"] },
  });

  it("leaves an answer below the minimum alone once the question no longer applies", () => {
    expect(
      reviewSubmission(
        [trigger, area],
        answers({ has_building: option("NO"), building_area: { kind: "number", value: 2 } }),
        { requireComplete: true },
      ),
    ).toEqual([]);
  });

  it("still measures it while it does apply", () => {
    expect(
      reviewSubmission(
        [trigger, area],
        answers({ has_building: option("YES"), building_area: { kind: "number", value: 2 } }),
        { requireComplete: true },
      ),
    ).toEqual([{ questionCode: "building_area", code: "below_min", params: { min: 10 } }]);
  });
});

describe("the ceiling a control must carry", () => {
  it("is the one the review applies when a question declares none", () => {
    const long = question({ code: "notes", type: "LONG_TEXT" });
    const short = question({ code: "name", type: "SHORT_TEXT" });
    expect(
      reviewSubmission([long], answers({ notes: text("x".repeat(DEFAULT_MAX_LENGTH.LONG_TEXT)) })),
    ).toEqual([]);
    expect(
      reviewSubmission(
        [long],
        answers({ notes: text("x".repeat(DEFAULT_MAX_LENGTH.LONG_TEXT + 1)) }),
      ),
    ).toEqual([
      {
        questionCode: "notes",
        code: "too_long",
        params: { max: DEFAULT_MAX_LENGTH.LONG_TEXT, length: DEFAULT_MAX_LENGTH.LONG_TEXT + 1 },
      },
    ]);
    expect(
      reviewSubmission(
        [short],
        answers({ name: text("x".repeat(DEFAULT_MAX_LENGTH.SHORT_TEXT + 1)) }),
      ),
    ).toEqual([
      {
        questionCode: "name",
        code: "too_long",
        params: {
          max: DEFAULT_MAX_LENGTH.SHORT_TEXT,
          length: DEFAULT_MAX_LENGTH.SHORT_TEXT + 1,
        },
      },
    ]);
  });
});

/*
 * Half a pair of coordinates (ADR-042 constraint `pairedWithQuestionCode`).
 *
 * The question is optional and stays optional: a technician who took no reading leaves both blank
 * and the sheet goes. What the rule refuses is a northing with no easting — a number nobody can
 * place, and one a reader months later cannot tell from a reading that was lost.
 */
describe("a pair is answered together or not at all", () => {
  const pair = () => [
    question({
      code: "x",
      type: "DECIMAL",
      ordinal: 0,
      constraints: constraints({ pairedWithQuestionCode: "y" }),
    }),
    question({
      code: "y",
      type: "DECIMAL",
      ordinal: 1,
      constraints: constraints({ pairedWithQuestionCode: "x" }),
    }),
  ];

  it("accepts both blank, because the question is optional", () => {
    expect(reviewSubmission(pair(), answers({}))).toEqual([]);
  });

  it("accepts both answered", () => {
    const issues = reviewSubmission(pair(), answers({ x: num(758123.5), y: num(-9512345.25) }));
    expect(issues).toEqual([]);
  });

  it("names the blank half when only one is answered", () => {
    const issues = reviewSubmission(pair(), answers({ x: num(758123.5) }));
    expect(issues).toEqual([
      { questionCode: "y", code: "pair_incomplete", params: { partner: "x" } },
    ]);
  });

  it("names the other half when the other one is the blank one", () => {
    const issues = reviewSubmission(pair(), answers({ y: num(-9512345.25) }));
    expect(issues).toEqual([
      { questionCode: "x", code: "pair_incomplete", params: { partner: "y" } },
    ]);
  });

  it("treats whitespace as blank, like every other rule here", () => {
    const issues = reviewSubmission(pair(), answers({ x: num(758123.5), y: text("   ") }));
    expect(issues).toEqual([
      { questionCode: "y", code: "pair_incomplete", params: { partner: "x" } },
    ]);
  });

  it("does not block a draft: half a pair is how a technician works", () => {
    const issues = reviewSubmission(pair(), answers({ x: num(758123.5) }), {
      requireComplete: false,
    });
    expect(issues).toEqual([]);
  });

  it("says nothing when no pair is declared, which is every other question", () => {
    const loose = [
      question({ code: "x", type: "DECIMAL", ordinal: 0 }),
      question({ code: "y", type: "DECIMAL", ordinal: 1 }),
    ];
    expect(reviewSubmission(loose, answers({ x: num(758123.5) }))).toEqual([]);
  });

  it("does not fire on a half whose question does not apply", () => {
    const conditional = [
      question({
        code: "tiene",
        type: "SINGLE_CHOICE",
        ordinal: 0,
        options: [
          { code: "si", label: "SI", ordinal: 0 },
          { code: "no", label: "NO", ordinal: 1 },
        ],
      }),
      question({
        code: "x",
        type: "DECIMAL",
        ordinal: 1,
        constraints: constraints({ pairedWithQuestionCode: "y" }),
        appliesWhen: { whenQuestionCode: "tiene", anyOfOptionCodes: ["si"] },
      }),
      question({
        code: "y",
        type: "DECIMAL",
        ordinal: 2,
        constraints: constraints({ pairedWithQuestionCode: "x" }),
        appliesWhen: { whenQuestionCode: "tiene", anyOfOptionCodes: ["si"] },
      }),
    ];
    const issues = reviewSubmission(
      conditional,
      answers({ tiene: option("no"), x: num(758123.5) }),
    );
    expect(issues).toEqual([]);
  });
});
