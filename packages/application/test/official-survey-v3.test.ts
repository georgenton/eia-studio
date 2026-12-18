import { authoredDefinitionSchema, type AuthoredDefinition } from "@eia/domain";
import { describe, expect, it } from "vitest";

import {
  buildOfficialSurveyDefinition,
  expectationMismatches,
} from "../src/field/official-survey-definition";
import {
  AFFECTED_AREAS_TITLE,
  AFFECTED_AREAS_TITLE_BEFORE,
  RETIRED_FIELDS,
  planFieldRetirement,
} from "../src/field/official-survey-v3";
import { syntheticOfficialDocument } from "./fixtures/synthetic-official-delivery";

/** Una pregunta mínima pero válida, para no depender del documento en lo que se mide aquí. */
const question = (
  code: string,
  prompt: string,
  ordinal: number,
): AuthoredDefinition["questions"][number] => ({
  code,
  ordinal,
  type: "SHORT_TEXT",
  prompt,
  helpText: null,
  constraints: null,
  appliesWhen: null,
  catalog: null,
  required: false,
  countsAsEvaluation: false,
  sensitivity: "NON_PERSONAL",
  section: "COORDENADAS ÁREA AFECTADA (UTM WGS 84)",
  options: [],
  translations: {},
});

const vertices = (): AuthoredDefinition => ({
  questions: [
    question("a_vertex_4_y", "V D · Y", 0),
    question("a_vertex_4_x", "V D · X", 1),
    question("a_vertex_5_label", "V · fila 5", 2),
    question("a_vertex_5_y", "Y · fila 5", 3),
    question("a_vertex_5_x", "X · fila 5", 4),
    question("a_vertex_6_label", "V · fila 6", 5),
    question("a_vertex_6_y", "Y · fila 6", 6),
    question("a_vertex_6_x", "X · fila 6", 7),
  ],
});

describe("la ficha de afectaciones pierde V5 y V6", () => {
  it("retira exactamente seis y conserva V1 a V4", () => {
    const plan = planFieldRetirement("levantamiento_areas_afectadas", vertices());
    expect(plan.status).toBe("ready");
    expect([...plan.retired].sort()).toEqual([
      "a_vertex_5_label",
      "a_vertex_5_x",
      "a_vertex_5_y",
      "a_vertex_6_label",
      "a_vertex_6_x",
      "a_vertex_6_y",
    ]);
    expect(plan.definition.questions.map((q) => q.code)).toEqual(["a_vertex_4_y", "a_vertex_4_x"]);
  });

  /* El ordinal no identifica nada, pero un hueco haría que un renderizador ordenara por un número
     que ya no es consecutivo. */
  it("renumera lo que queda sin dejar huecos", () => {
    const plan = planFieldRetirement("levantamiento_areas_afectadas", vertices());
    expect(plan.definition.questions.map((q) => q.ordinal)).toEqual([0, 1]);
  });

  it("vuelve a aplicarse sin cambiar nada", () => {
    const once = planFieldRetirement("levantamiento_areas_afectadas", vertices());
    expect(planFieldRetirement("levantamiento_areas_afectadas", once.definition).status).toBe(
      "already_applied",
    );
  });

  /*
   * La guarda, y el comportamiento que detecta: sin ella, reusar `a_vertex_5_y` para otra pregunta
   * la borraría en silencio y nadie sabría qué se perdió.
   */
  it("se niega entero si un enunciado no es el encargado", () => {
    const changed: AuthoredDefinition = {
      questions: vertices().questions.map((q) =>
        q.code === "a_vertex_5_y" ? { ...q, prompt: "ÁREA TOTAL (m²)" } : q,
      ),
    };
    const plan = planFieldRetirement("levantamiento_areas_afectadas", changed);
    expect(plan.status).toBe("refused");
    expect(plan.findings).toEqual([{ questionCode: "a_vertex_5_y", reason: "unexpected_prompt" }]);
    expect(plan.definition.questions).toHaveLength(8);
  });

  it("se niega si lo retirado gobierna la aplicabilidad de lo que queda", () => {
    const depends: AuthoredDefinition = {
      questions: [
        ...vertices().questions,
        {
          ...question("a_otro", "OTRO", 8),
          appliesWhen: { whenQuestionCode: "a_vertex_5_label", anyOfOptionCodes: ["si"] },
        },
      ],
    };
    const plan = planFieldRetirement("levantamiento_areas_afectadas", depends);
    expect(plan.status).toBe("refused");
    expect(plan.findings).toEqual([
      { questionCode: "a_vertex_5_label", reason: "referenced_by_condition" },
    ]);
  });

  it("no inventa una retirada para una ficha que no la declara", () => {
    expect(planFieldRetirement("encuesta_socioeconomica", vertices()).status).toBe(
      "unsupported_template",
    );
    expect(Object.keys(RETIRED_FIELDS)).toEqual(["levantamiento_areas_afectadas"]);
  });
});

describe("la ficha construida desde el documento entregado", () => {
  const built = buildOfficialSurveyDefinition(
    syntheticOfficialDocument("affected_areas_land_acquisition"),
  );

  it("no contiene ninguno de los seis retirados y cuadra con lo declarado", () => {
    expect(expectationMismatches(built)).toEqual([]);
    for (const retired of RETIRED_FIELDS["levantamiento_areas_afectadas"] ?? []) {
      expect(built.questions.some((q) => q.code === retired.code)).toBe(false);
    }
    expect(authoredDefinitionSchema.parse({ questions: built.questions }).questions).toHaveLength(
      73,
    );
  });

  it("se llama como pidió la coordinación y no como lo imprime el documento", () => {
    expect(built.name).toBe(AFFECTED_AREAS_TITLE);
    expect(built.name).not.toContain("ADQUISICIÓN DE TIERRAS");
    expect(AFFECTED_AREAS_TITLE_BEFORE).toContain("ADQUISICIÓN DE TIERRAS");
  });

  /* *Ninguna* es una respuesta: está, se ve, y no es la primera. */
  it("ofrece Ninguna como tercera opción explícita del tipo de afectación", () => {
    const impact = built.questions.find((q) => q.code === "a_impact_type");
    expect(impact?.type).toBe("SINGLE_CHOICE");
    expect(impact?.options.map((o) => o.code)).toEqual(["o_1_total", "o_2_parcial", "ninguna"]);
    expect(impact?.options.at(-1)?.label).toBe("Ninguna");
    expect(impact?.required).toBe(false);
  });
});
