import {
  assertAuthoredVersionPublishable,
  authoredDefinitionSchema,
  DEFAULT_CONSTRAINTS,
  QuestionRulesUpdateRequired,
  type AuthoredDefinition,
  type AuthoredQuestion,
} from "@eia/domain";
import {
  packQuestionApplicabilitySchema,
  packQuestionConstraintsSchema,
  packQuestionSchema,
  workPullRequestSchema,
} from "@eia/field-sync-contract";
import { describe, expect, it } from "vitest";

import { PairRulesUpdateRequired } from "@eia/domain";

import { packQuestions } from "../src/field/field-pack";
import { planOfficialSurveyClarifications } from "../src/field/official-survey-clarifications";
import {
  planCoordinateSplit,
  planParticipationOther,
  planStayReasonMultiple,
} from "../src/field/official-survey-v3";
import { CONFIRMED_FIELD_CLARIFICATIONS } from "../src/field/official-survey-controls";
import {
  buildOfficialSurveyDefinition,
  expectationMismatches,
  OFFICIAL_SURVEYS,
} from "../src/field/official-survey-definition";
import type { SurveyQuestionView } from "../src/field/read-models";
import { syntheticOfficialDocument } from "./fixtures/synthetic-official-delivery";

/** Only the printed question vocabulary, with no interviews or personal data. */
const question = (
  code: string,
  prompt: string,
  type: AuthoredQuestion["type"],
  options: ReadonlyArray<[string, string]> = [],
): AuthoredQuestion => ({
  code,
  ordinal: 0,
  type,
  prompt,
  helpText: null,
  required: false,
  sensitivity: "NON_PERSONAL",
  section: "PREGUNTAS DE ENSAYO",
  options: options.map(([optionCode, label], ordinal) => ({
    code: optionCode,
    label,
    ordinal,
    translations: {},
  })),
  translations: {},
});

const ecosystem = (): AuthoredDefinition => ({
  questions: [
    ...[1, 2, 3, 4].map((row) =>
      question(
        `eco_provision_${row}_4`,
        `¿Uso individual o comunitario? · fila ${row}`,
        "MULTI_CHOICE",
        [
          ["individual", "Individual"],
          ["colectivo", "Colectivo"],
        ],
      ),
    ),
    question(
      "eco_changes",
      "1. ¿Ha percibido cambios importantes en el ambiente natural en los últimos 10 años?",
      "SINGLE_CHOICE",
      [
        ["si", "Sí"],
        ["no", "No"],
      ],
    ),
    question("eco_changes_detail", "¿Cuáles?", "SHORT_TEXT"),
    question(
      "eco_impacts",
      "2. ¿Qué impactos cree que puede generar el proyecto vial en estos servicios?",
      "MULTI_CHOICE",
      [
        ["positivos", "Positivos"],
        ["negativos", "Negativos"],
      ],
    ),
  ].map((entry, ordinal) => ({ ...entry, ordinal })),
});

function asView(entry: AuthoredQuestion): SurveyQuestionView {
  return {
    ...entry,
    id: "00000000-0000-4000-8000-000000000001",
    constraints: entry.constraints ?? null,
    appliesWhen: entry.appliesWhen ?? null,
    catalog: entry.catalog ?? null,
    countsAsEvaluation: entry.countsAsEvaluation ?? false,
    options: entry.options.map((option) => ({ ...option, id: option.code })),
    optionTranslations: {},
  };
}

describe("the confirmed corrections on a copied questionnaire", () => {
  it("changes all four use rows, the dependent detail and the impact alternatives, without editing the original", () => {
    const original = ecosystem();
    const before = JSON.stringify(original);
    const plan = planOfficialSurveyClarifications("servicios_ecosistemicos", original);
    expect(plan.status).toBe("ready");
    expect(plan.changes.map((change) => change.questionCode)).toEqual([
      "eco_provision_1_4",
      "eco_provision_2_4",
      "eco_provision_3_4",
      "eco_provision_4_4",
      "eco_changes_detail",
      "eco_impacts",
    ]);
    expect(JSON.stringify(original)).toBe(before);
    expect(
      plan.definition.questions.slice(0, 4).every((entry) => entry.type === "SINGLE_CHOICE"),
    ).toBe(true);
    expect(
      plan.definition.questions.find((entry) => entry.code === "eco_changes_detail")?.appliesWhen,
    ).toEqual({
      whenQuestionCode: "eco_changes",
      anyOfOptionCodes: ["si"],
      disableWhenNotApplicable: true,
    });
    const impacts = plan.definition.questions.find((entry) => entry.code === "eco_impacts")!;
    expect(impacts.type).toBe("MULTI_CHOICE");
    expect(impacts.options.map((option) => option.code)).toEqual([
      "positivos",
      "negativos",
      "ninguna",
    ]);
    expect(impacts.constraints?.exclusiveOptionCodes).toEqual(["ninguna"]);
    expect(() => assertAuthoredVersionPublishable(plan.definition)).not.toThrow();
    expect(
      planOfficialSurveyClarifications("servicios_ecosistemicos", plan.definition).status,
    ).toBe("already_applied");
  });

  it.each(["constraints", "appliesWhen"] as const)(
    "recognises corrected questions after storage reorders %s object keys",
    (property) => {
      const applied = planOfficialSurveyClarifications("servicios_ecosistemicos", ecosystem());
      const reloaded: AuthoredDefinition = {
        questions: applied.definition.questions.map((entry) => {
          const value = entry[property];
          return value == null
            ? entry
            : { ...entry, [property]: Object.fromEntries(Object.entries(value).reverse()) };
        }),
      };
      // JSONB does not preserve insertion order. Values and array order are still identical.
      expect(reloaded).toEqual(applied.definition);
      expect(JSON.stringify(reloaded)).not.toBe(JSON.stringify(applied.definition));
      const plan = planOfficialSurveyClarifications("servicios_ecosistemicos", reloaded);
      expect(plan.status).toBe("already_applied");
      expect(plan.changes).toEqual([]);
      expect(plan.definition).toBe(reloaded);
    },
  );

  it("still detects a disabled conditional lock and an emptied exclusive-choice rule", () => {
    const applied = planOfficialSurveyClarifications("servicios_ecosistemicos", ecosystem());
    const changed: AuthoredDefinition = {
      questions: applied.definition.questions.map((entry) => {
        if (entry.code === "eco_changes_detail")
          return {
            ...entry,
            appliesWhen: { ...entry.appliesWhen!, disableWhenNotApplicable: false },
          };
        if (entry.code === "eco_impacts")
          return { ...entry, constraints: { ...entry.constraints!, exclusiveOptionCodes: [] } };
        return entry;
      }),
    };
    const plan = planOfficialSurveyClarifications("servicios_ecosistemicos", changed);
    expect(plan.status).toBe("ready");
    expect(plan.changes.map((entry) => entry.questionCode)).toEqual([
      "eco_changes_detail",
      "eco_impacts",
    ]);
    expect(plan.definition).toEqual(applied.definition);
  });

  it.each([
    ["levantamiento_areas_afectadas", "a"],
    ["precio_comercial_predios", "c"],
  ])("keeps both independent side answers in %s", (templateKey, prefix) => {
    const sides = ["initial", "final"].map((side, ordinal) => ({
      ...question(`${prefix}_parcel_side_${side}`, "LADO: DER/IZQ", "SINGLE_CHOICE", [
        ["der", "DER"],
        ["izq", "IZQ"],
      ]),
      ordinal,
    }));
    /*
     * La ficha de afectaciones declara además la tercera opción de TIPO DE AFECTACIÓN, y una
     * pregunta declarada que falta es una **negativa** y no un silencio: reusar su código para otra
     * cosa tiene que verse. Así que aquí va, para que lo que esta prueba mide sigan siendo los dos
     * lados.
     */
    const original: AuthoredDefinition = {
      questions:
        templateKey === "levantamiento_areas_afectadas"
          ? [
              ...sides,
              {
                ...question("a_impact_type", "TIPO DE AFECTACIÓN", "SINGLE_CHOICE", [
                  ["o_1_total", "1. TOTAL"],
                  ["o_2_parcial", "2 PARCIAL"],
                ]),
                ordinal: 2,
              },
            ]
          : sides,
    };
    const plan = planOfficialSurveyClarifications(templateKey, original);
    expect(plan.status).toBe("ready");
    expect(plan.definition.questions.slice(0, 2).map((entry) => entry.prompt)).toEqual([
      "LADO: DER/IZQ · ABS I",
      "LADO: DER/IZQ · ABS F",
    ]);
    expect(plan.definition.questions.map((entry) => entry.code)).toEqual(
      original.questions.map((entry) => entry.code),
    );
    expect(plan.definition.questions.slice(0, 2).map((entry) => entry.options)).toEqual(
      sides.map((entry) => entry.options),
    );
    expect(sides.every((entry) => entry.prompt === "LADO: DER/IZQ")).toBe(true);
  });

  it("does not reinterpret another template or a similar label on an unrelated question", () => {
    const original = ecosystem();
    expect(planOfficialSurveyClarifications("otra_ficha", original)).toMatchObject({
      status: "unsupported_template",
      definition: original,
      changes: [],
    });
    const extra = question("otra_pregunta", "¿Uso individual o comunitario?", "SHORT_TEXT");
    const plan = planOfficialSurveyClarifications("servicios_ecosistemicos", {
      questions: [...original.questions, extra],
    });
    expect(plan.status).toBe("ready");
    expect(plan.definition.questions.at(-1)).toBe(extra);
  });

  it.each([
    "missing_question",
    "duplicate_question",
    "unexpected_options",
    "unexpected_prompt",
    "controlling_question",
  ] as const)("refuses the whole proposed correction for %s", (reason) => {
    const original = ecosystem();
    const first = original.questions[0]!;
    const questions =
      reason === "missing_question"
        ? original.questions.slice(1)
        : reason === "duplicate_question"
          ? [...original.questions, first]
          : original.questions.map((entry) => {
              if (reason === "controlling_question" && entry.code === "eco_changes")
                return { ...entry, type: "MULTI_CHOICE" as const };
              if (entry.code !== first.code) return entry;
              if (reason === "unexpected_options")
                return {
                  ...entry,
                  options: [
                    ...entry.options,
                    { code: "otro", label: "Otro", ordinal: 2, translations: {} },
                  ],
                };
              if (reason === "unexpected_prompt")
                return { ...entry, prompt: "Una pregunta distinta" };
              return entry;
            });
    const input = { questions };
    const plan = planOfficialSurveyClarifications("servicios_ecosistemicos", input);
    expect(plan.status).toBe("refused");
    expect(plan.definition).toBe(input);
    expect(plan.changes).toEqual([]);
    expect(plan.findings.some((finding) => finding.reason === reason)).toBe(true);
  });
});

describe("the import and the copied-draft path agree", () => {
  /**
   * The sheets Alexys clarified after delivery, and therefore the ones a copied draft can be
   * planned against. The socioeconomic sheet is deliberately absent: nothing about it was
   * corrected after it was handed over, so there is no clarification to apply and
   * `planOfficialSurveyClarifications` says `unsupported_template` rather than inventing one.
   */
  const CLARIFIED = Object.keys(CONFIRMED_FIELD_CLARIFICATIONS);

  it.each(OFFICIAL_SURVEYS)(
    "keeps $questions questions for $templateKey and recognises a second application",
    (survey) => {
      const built = buildOfficialSurveyDefinition(syntheticOfficialDocument(survey.documentId));
      expect(expectationMismatches(built)).toEqual([]);
      const definition = authoredDefinitionSchema.parse({ questions: built.questions });
      expect(() => assertAuthoredVersionPublishable(definition)).not.toThrow();
      expect(planOfficialSurveyClarifications(survey.templateKey, definition).status).toBe(
        CLARIFIED.includes(survey.templateKey) ? "already_applied" : "unsupported_template",
      );
    },
  );

  /*
   * Los tres cambios del 18 de diciembre, por las dos rutas.
   *
   * Una corrección aprobada se aplica de dos maneras: sobre un borrador ya escrito, con su
   * planificador desde la pantalla de redacción, y sobre una importación nueva, plegada a la
   * construcción. Si las dos no producen lo mismo, el cuestionario que un informe cite dependerá de
   * cómo llegó a existir — y eso es indetectable mirando la tabla.
   *
   * `already_applied` es la forma de decir «lo que construiste ya es esto». Un `ready` aquí querría
   * decir que la importación dejó algo por corregir.
   */
  it("builds the socioeconomic sheet with the three December changes already applied", () => {
    const built = buildOfficialSurveyDefinition(
      syntheticOfficialDocument("socioeconomic_household_survey"),
    );
    const definition = authoredDefinitionSchema.parse({ questions: built.questions });

    expect(
      [
        planCoordinateSplit("encuesta_socioeconomica", definition),
        planStayReasonMultiple("encuesta_socioeconomica", definition),
        planParticipationOther("encuesta_socioeconomica", definition),
      ].map((plan) => [plan.status, plan.findings.map((finding) => finding.reason)]),
    ).toEqual([
      ["already_applied", []],
      ["already_applied", []],
      ["already_applied", []],
    ]);

    /* Y lo que cada uno dejó escrito, leído de la definición y no del plan. */
    const byCode = new Map(definition.questions.map((question) => [question.code, question]));
    const x = byCode.get("s_coordinates_x");
    const y = byCode.get("s_coordinates_y");
    expect([x?.type, y?.type]).toEqual(["DECIMAL", "DECIMAL"]);
    /* La categoría de la coordenada de una vivienda, no el NON_PERSONAL de una pregunta añadida. */
    expect([x?.sensitivity, y?.sensitivity]).toEqual(["PERSONAL", "PERSONAL"]);
    expect(x?.constraints?.pairedWithQuestionCode).toBe("s_coordinates_y");
    expect(y?.constraints?.pairedWithQuestionCode).toBe("s_coordinates_x");
    /* El campo único no sobrevive: pedirlo dos veces sería pedir el mismo dato sin poder checarlo. */
    expect(byCode.has("s_coordinates")).toBe(false);
    /* Y el apartado es el del espacio impreso al que sustituyen, o el encabezado quedaría partido. */
    expect(x?.section).toBe(byCode.get("s_canton")?.section);

    expect(byCode.get("s_stay_reason")?.type).toBe("MULTI_CHOICE");

    const otras = byCode.get("s_income_part_otros");
    expect(otras?.options.map((option) => option.code)).toContain("otras");
    const detail = byCode.get("s_income_part_otros_detail");
    expect(detail?.required).toBe(true);
    expect(detail?.appliesWhen).toEqual({
      whenQuestionCode: "s_income_part_otros",
      anyOfOptionCodes: ["otras"],
      disableWhenNotApplicable: true,
    });
    /* Bajo el encabezado de la fila que lo activa, no bajo el del campo que lo precede. */
    expect(detail?.section).toBe(otras?.section);
  });

  it("has a clarification table for every sheet that was clarified, and for no other", () => {
    expect(CLARIFIED.sort()).toEqual([
      "levantamiento_areas_afectadas",
      "precio_comercial_predios",
      "servicios_ecosistemicos",
    ]);
  });
});

describe("an installed client receives a definition it can enforce", () => {
  it("keeps old questionnaires downloadable with exactly the old control keys", () => {
    const old = ecosystem().questions.map(asView);
    const packed = packQuestions(old, true);
    expect(packed.every((entry) => packQuestionSchema.safeParse(entry).success)).toBe(true);
    expect(packed.every((entry) => entry.constraints === null && entry.appliesWhen === null)).toBe(
      true,
    );
  });

  it("keeps non-null controls readable by the old strict parser when new rules are inactive", () => {
    const legacyQuestionSchema = packQuestionSchema.extend({
      constraints: packQuestionConstraintsSchema
        .omit({ exclusiveOptionCodes: true })
        .strict()
        .nullable()
        .optional(),
      appliesWhen: packQuestionApplicabilitySchema
        .omit({ disableWhenNotApplicable: true })
        .strict()
        .nullable()
        .optional(),
    });
    const detail = asView(
      ecosystem().questions.find((entry) => entry.code === "eco_changes_detail")!,
    );
    const entry: SurveyQuestionView = {
      ...detail,
      constraints: { ...DEFAULT_CONSTRAINTS, maxLength: 40, exclusiveOptionCodes: [] },
      appliesWhen: {
        whenQuestionCode: "eco_changes",
        anyOfOptionCodes: ["si"],
        disableWhenNotApplicable: false,
      },
    };
    // An installed strict parser rejects even empty/false keys it has never heard of.
    expect(legacyQuestionSchema.safeParse(packQuestions([entry], true, true)[0]).success).toBe(
      false,
    );
    const legacy = packQuestions([entry], true)[0]!;
    expect(legacyQuestionSchema.safeParse(legacy).success).toBe(true);
    expect(legacy.constraints?.maxLength).toBe(40);
    expect(legacy.constraints).not.toHaveProperty("exclusiveOptionCodes");
    expect(legacy.appliesWhen).toEqual({
      whenQuestionCode: "eco_changes",
      anyOfOptionCodes: ["si"],
    });
  });

  it("requires an update instead of stripping a new rule from an old client's pack", () => {
    const plan = planOfficialSurveyClarifications("servicios_ecosistemicos", ecosystem());
    const questions = plan.definition.questions.map(asView);
    expect(() => packQuestions(questions, false)).toThrow(QuestionRulesUpdateRequired);
    expect(() => packQuestions(questions, true)).toThrow(QuestionRulesUpdateRequired);
    expect(() => packQuestions(questions, false, true)).toThrow(QuestionRulesUpdateRequired);
    const packed = packQuestions(questions, true, true);
    expect(packed.every((entry) => packQuestionSchema.safeParse(entry).success)).toBe(true);
    expect(
      packed.find((entry) => entry.code === "eco_impacts")?.constraints?.exclusiveOptionCodes,
    ).toEqual(["ninguna"]);
    expect(
      packed.find((entry) => entry.code === "eco_changes_detail")?.appliesWhen
        ?.disableWhenNotApplicable,
    ).toBe(true);
  });

  /*
   * The pair rule follows exactly the same contract, and is asked for separately.
   *
   * Separately because understanding exclusive choices is not understanding pairs: codes 29 and 17
   * declare `questionRules` and know nothing about `pairedWithQuestionCode`, so sending them one
   * would have them reject the whole pack with nothing on screen saying why.
   */
  it("strips the pair key from a pack for a build that did not ask, and keeps it for one that did", () => {
    const plain = asView(
      ecosystem().questions.find((entry) => entry.code === "eco_changes_detail")!,
    );
    /* A question that declares no pair: nothing to refuse, and the key must be absent. */
    const sinPar = packQuestions([plain], true, true, false)[0]!;
    expect(sinPar.constraints ?? {}).not.toHaveProperty("pairedWithQuestionCode");

    const x: SurveyQuestionView = {
      ...plain,
      code: "s_coordinates_x",
      type: "DECIMAL",
      constraints: { ...DEFAULT_CONSTRAINTS, pairedWithQuestionCode: "s_coordinates_y" },
      appliesWhen: null,
    };

    /* A build that did not ask is told to update, never handed half the rule. */
    expect(() => packQuestions([x], true, true, false)).toThrow(PairRulesUpdateRequired);
    expect(() => packQuestions([x], false, false, false)).toThrow(PairRulesUpdateRequired);

    const conPar = packQuestions([x], true, true, true)[0]!;
    expect(packQuestionSchema.safeParse(conPar).success).toBe(true);
    expect(conPar.constraints?.pairedWithQuestionCode).toBe("s_coordinates_y");
  });

  it("accepts the pair capability on the pull request", () => {
    expect(
      workPullRequestSchema.safeParse({
        tenantSlug: "tenant",
        projectSlug: "project",
        supports: { controls: true, questionRules: true, pairRules: true },
      }).success,
    ).toBe(true);
  });

  it("accepts the same new capability on the pull request", () => {
    expect(
      workPullRequestSchema.safeParse({
        tenantSlug: "tenant",
        projectSlug: "project",
        supports: { controls: true, questionRules: true },
      }).success,
    ).toBe(true);
  });
});
