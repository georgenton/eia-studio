import { authoredDefinitionSchema, type AuthoredDefinition } from "@eia/domain";
import { describe, expect, it } from "vitest";

import {
  buildOfficialSurveyDefinition,
  expectationMismatches,
} from "../src/field/official-survey-definition";
import {
  AFFECTED_AREAS_TITLE,
  AFFECTED_AREAS_TITLE_BEFORE,
  COORDINATE_SPLIT,
  INTEGER_COUNT_FIELDS,
  PARTICIPATION_OTHER,
  RETIRED_FIELDS,
  STAY_REASON_MULTIPLE,
  planCoordinateSplit,
  planFieldRetirement,
  planIntegerCounts,
  planParticipationOther,
  planStayReasonMultiple,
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

/* ---------------------------------------------------------------------------------------------
 * Personas y edades se cuentan con números enteros
 * ------------------------------------------------------------------------------------------ */

const contador = (
  code: string,
  prompt: string,
  ordinal: number,
  type: AuthoredDefinition["questions"][number]["type"],
): AuthoredDefinition["questions"][number] => ({
  ...question(code, prompt, ordinal),
  type,
  section: "COMPOSICIÓN DEL HOGAR",
});

/** Las siete tal y como las importó la primera edición: todas con decimales. */
const sieteDecimales = (): AuthoredDefinition => ({
  questions: (INTEGER_COUNT_FIELDS.encuesta_socioeconomica ?? []).map((rule, index) =>
    contador(rule.code, rule.expectedPrompt, index, "DECIMAL"),
  ),
});

describe("personas y edades se cuentan con números enteros", () => {
  it("son siete, y cada una declara el enunciado con el que se reconoce", () => {
    const rules = INTEGER_COUNT_FIELDS.encuesta_socioeconomica ?? [];
    expect(rules).toHaveLength(7);
    for (const rule of rules) expect(rule.expectedPrompt.trim().length).toBeGreaterThan(0);
  });

  it("pasa las siete a entero y no toca nada más de la definición", () => {
    const antes = sieteDecimales();
    const plan = planIntegerCounts("encuesta_socioeconomica", antes);

    expect(plan.status).toBe("ready");
    expect(plan.corrected).toHaveLength(7);
    for (const q of plan.definition.questions) expect(q.type).toBe("INTEGER");
    // El enunciado, el código, el orden y el apartado son los mismos: sólo cambió el tipo.
    expect(plan.definition.questions.map((q) => [q.code, q.prompt, q.ordinal, q.section])).toEqual(
      antes.questions.map((q) => [q.code, q.prompt, q.ordinal, q.section]),
    );
    expect(authoredDefinitionSchema.safeParse(plan.definition).success).toBe(true);
  });

  it("una segunda vez no encuentra nada que corregir", () => {
    const yaHecho = planIntegerCounts("encuesta_socioeconomica", sieteDecimales()).definition;
    expect(planIntegerCounts("encuesta_socioeconomica", yaHecho).status).toBe("already_applied");
  });

  it("se niega entero si un enunciado no es el esperado, y no corrige las otras seis", () => {
    const definicion = sieteDecimales();
    const primera = definicion.questions[0];
    if (primera === undefined) throw new Error("fixture");
    const alterada: AuthoredDefinition = {
      questions: [
        { ...primera, prompt: "Edad del jefe de hogar" },
        ...definicion.questions.slice(1),
      ],
    };

    const plan = planIntegerCounts("encuesta_socioeconomica", alterada);
    expect(plan.status).toBe("refused");
    expect(plan.corrected).toEqual([]);
    expect(plan.findings).toEqual([{ questionCode: primera.code, reason: "unexpected_prompt" }]);
    // Y lo que devuelve es la definición de entrada, sin media corrección dentro.
    expect(plan.definition.questions.every((q) => q.type === "DECIMAL")).toBe(true);
  });

  it("se niega si una de las siete no pedía hoy un número con decimales", () => {
    const definicion = sieteDecimales();
    const segunda = definicion.questions[1];
    if (segunda === undefined) throw new Error("fixture");
    const alterada: AuthoredDefinition = {
      questions: [
        definicion.questions[0] as AuthoredDefinition["questions"][number],
        { ...segunda, type: "SHORT_TEXT" },
        ...definicion.questions.slice(2),
      ],
    };

    const plan = planIntegerCounts("encuesta_socioeconomica", alterada);
    expect(plan.status).toBe("refused");
    expect(plan.findings).toEqual([{ questionCode: segunda.code, reason: "unexpected_type" }]);
  });

  it("no dice nada de una ficha que no es la encuesta socioeconómica", () => {
    expect(planIntegerCounts("levantamiento_areas_afectadas", sieteDecimales()).status).toBe(
      "unsupported_template",
    );
  });

  it("las siete son las que la ficha entregada importó con decimales", () => {
    /*
     * Control sobre el documento sintético, no sobre mi memoria: cada código de la lista debe
     * existir en la definición que produce el importe, y debe haber llegado como DECIMAL. Si una
     * revisión del documento lo cambiara, esta prueba lo dice en vez de que el plan se niegue en
     * silencio en producción.
     */
    const construida = buildOfficialSurveyDefinition(
      syntheticOfficialDocument("socioeconomic_household_survey"),
    );
    let comprobadas = 0;
    for (const rule of INTEGER_COUNT_FIELDS.encuesta_socioeconomica ?? []) {
      const q = construida.questions.find((item) => item.code === rule.code);
      if (q === undefined) continue; // El documento sintético no reproduce las 128 preguntas.
      // El enunciado no se compara aquí: el documento sintético rellena con su propio código, y
      // el texto entregado no está en este repositorio. Lo que esta prueba mide es que los siete
      // códigos existen en el importe y que llegan pidiendo un número con decimales.
      expect([q.code, q.type]).toEqual([rule.code, "DECIMAL"]);
      comprobadas += 1;
    }
    // Sin esto la prueba pasaría sin comprobar nada el día que el fixture dejara de traerlas: es
    // exactamente el defecto A6 que esta misma tanda vino a corregir.
    expect(comprobadas).toBe(7);
  });
});

/* ---------------------------------------------------------------------------------------------
 * Los tres cambios del 18 de diciembre
 * ------------------------------------------------------------------------------------------ */

/** Una pregunta de la socioeconómica, con el apartado donde la imprime la hoja. */
const socio = (
  code: string,
  prompt: string,
  ordinal: number,
  extra: Partial<AuthoredDefinition["questions"][number]> = {},
): AuthoredDefinition["questions"][number] => ({
  ...question(code, prompt, ordinal),
  section: "1. DATOS DEL INFORMANTE",
  translations: { en: { prompt, helpText: null, section: "1. RESPONDENT DETAILS" } },
  ...extra,
});

describe("las coordenadas se parten en X e Y", () => {
  const vigente = (): AuthoredDefinition => ({
    questions: [
      socio("s_canton", "Cantón", 0),
      socio("s_coordinates", "Coordenadas", 1, {
        sensitivity: "PERSONAL",
        helpText: "La hoja imprime un solo espacio para el par de coordenadas.",
      }),
      socio("s_altitude", "Altitud", 2, { type: "DECIMAL" }),
    ],
  });

  it("produce dos números en el sitio de la línea única, y en ese orden", () => {
    const plan = planCoordinateSplit("encuesta_socioeconomica", vigente());
    expect(plan.status).toBe("ready");
    expect(plan.definition.questions.map((q) => q.code)).toEqual([
      "s_canton",
      "s_coordinates_x",
      "s_coordinates_y",
      "s_altitude",
    ]);
    const x = plan.definition.questions[1];
    const y = plan.definition.questions[2];
    expect([x?.type, y?.type]).toEqual(["DECIMAL", "DECIMAL"]);
    expect([x?.prompt, y?.prompt]).toEqual(["Coordenada X", "Coordenada Y"]);
  });

  it("conserva PERSONAL, la opcionalidad y el apartado, y no inventa unidad", () => {
    const plan = planCoordinateSplit("encuesta_socioeconomica", vigente());
    for (const code of ["s_coordinates_x", "s_coordinates_y"]) {
      const q = plan.definition.questions.find((candidate) => candidate.code === code);
      expect(q?.sensitivity).toBe("PERSONAL");
      expect(q?.required).toBe(false);
      expect(q?.section).toBe("1. DATOS DEL INFORMANTE");
      expect(q?.constraints?.unit).toBeNull();
      /* La ayuda que justificaba el espacio único ya no describe nada. */
      expect(q?.helpText).toBeNull();
    }
  });

  it("declara el par en las dos mitades, cada una apuntando a la otra", () => {
    const plan = planCoordinateSplit("encuesta_socioeconomica", vigente());
    const x = plan.definition.questions.find((q) => q.code === "s_coordinates_x");
    const y = plan.definition.questions.find((q) => q.code === "s_coordinates_y");
    expect(x?.constraints?.pairedWithQuestionCode).toBe("s_coordinates_y");
    expect(y?.constraints?.pairedWithQuestionCode).toBe("s_coordinates_x");
  });

  it("no toca Altitud", () => {
    const antes = vigente().questions[2];
    const plan = planCoordinateSplit("encuesta_socioeconomica", vigente());
    const despues = plan.definition.questions.find((q) => q.code === "s_altitude");
    expect({ ...despues, ordinal: 0 }).toEqual({ ...antes, ordinal: 0 });
  });

  it("se niega si el enunciado no es el que se encargó", () => {
    const otra: AuthoredDefinition = {
      questions: [socio("s_coordinates", "Coordenadas del vértice", 0)],
    };
    const plan = planCoordinateSplit("encuesta_socioeconomica", otra);
    expect(plan.status).toBe("refused");
    expect(plan.findings).toEqual([{ questionCode: "s_coordinates", reason: "unexpected_prompt" }]);
    expect(plan.definition).toEqual(otra);
  });

  it("se niega si alguno de los dos códigos ya está usado para otra cosa", () => {
    const mezcla: AuthoredDefinition = {
      questions: [
        socio("s_coordinates", "Coordenadas", 0),
        socio("s_coordinates_x", "Otra cosa que alguien llamó así", 1),
      ],
    };
    const plan = planCoordinateSplit("encuesta_socioeconomica", mezcla);
    expect(plan.status).toBe("refused");
    expect(plan.findings.map((f) => f.reason)).toContain("code_already_used");
  });

  it("una segunda ejecución contesta que ya está hecho", () => {
    const hecho = planCoordinateSplit("encuesta_socioeconomica", vigente()).definition;
    expect(planCoordinateSplit("encuesta_socioeconomica", hecho).status).toBe("already_applied");
  });

  it("el resultado sigue siendo una definición válida", () => {
    const plan = planCoordinateSplit("encuesta_socioeconomica", vigente());
    expect(() => authoredDefinitionSchema.parse(plan.definition)).not.toThrow();
  });
});

describe("el motivo de permanencia admite vivienda y comercio a la vez", () => {
  const opciones = [
    { code: "vivienda", ordinal: 0, label: "Vivienda", translations: { en: "Housing" } },
    { code: "comercio", ordinal: 1, label: "Comercio", translations: { en: "Business" } },
  ];
  const vigente = (): AuthoredDefinition => ({
    questions: [
      socio("s_stay_reason", "Motivo de permanencia en el sector", 0, {
        type: "SINGLE_CHOICE",
        options: opciones,
      }),
      socio("s_stay_years", "Años de permanencia en el sector", 1, {
        type: "SINGLE_CHOICE",
        options: [{ code: "uno_tres", ordinal: 0, label: "1 a 3 años", translations: {} }],
      }),
    ],
  });

  it("pasa a selección múltiple conservando los dos códigos", () => {
    const plan = planStayReasonMultiple("encuesta_socioeconomica", vigente());
    expect(plan.status).toBe("ready");
    const q = plan.definition.questions[0];
    expect(q?.type).toBe("MULTI_CHOICE");
    expect(q?.options.map((o) => o.code)).toEqual(["vivienda", "comercio"]);
  });

  it("no crea una opción «Ambas»", () => {
    const plan = planStayReasonMultiple("encuesta_socioeconomica", vigente());
    const etiquetas = plan.definition.questions[0]?.options.map((o) => o.label) ?? [];
    expect(etiquetas).toEqual(["Vivienda", "Comercio"]);
    expect(etiquetas.join(" ").toLowerCase()).not.toContain("ambas");
  });

  it("dice en los dos idiomas que se pueden marcar las dos", () => {
    const plan = planStayReasonMultiple("encuesta_socioeconomica", vigente());
    const q = plan.definition.questions[0];
    expect(q?.helpText).toBe("Puedes seleccionar una o ambas opciones.");
    expect(q?.translations["en"]?.helpText).toBe("You may select one or both options.");
  });

  it("no toca Años de permanencia", () => {
    const antes = vigente().questions[1];
    const plan = planStayReasonMultiple("encuesta_socioeconomica", vigente());
    expect(plan.definition.questions[1]).toEqual(antes);
  });

  it("se niega si las opciones no son las dos que se encargaron", () => {
    const otra: AuthoredDefinition = {
      questions: [
        socio("s_stay_reason", "Motivo de permanencia en el sector", 0, {
          type: "SINGLE_CHOICE",
          options: [...opciones, { code: "ambas", ordinal: 2, label: "Ambas", translations: {} }],
        }),
      ],
    };
    const plan = planStayReasonMultiple("encuesta_socioeconomica", otra);
    expect(plan.status).toBe("refused");
    expect(plan.findings).toEqual([
      { questionCode: "s_stay_reason", reason: "unexpected_options" },
    ]);
  });

  it("una segunda ejecución contesta que ya está hecho", () => {
    const hecho = planStayReasonMultiple("encuesta_socioeconomica", vigente()).definition;
    expect(planStayReasonMultiple("encuesta_socioeconomica", hecho).status).toBe("already_applied");
  });
});

describe("participación · Otros gana Otras y su especificación", () => {
  const tres = [
    { code: "padre", ordinal: 0, label: "Padre", translations: { en: "Father" } },
    { code: "madre", ordinal: 1, label: "Madre", translations: { en: "Mother" } },
    { code: "hijos_hijas", ordinal: 2, label: "Hijos/hijas", translations: { en: "Children" } },
  ];
  const vigente = (): AuthoredDefinition => ({
    questions: [
      socio("s_household_role_other", "Otros (especifique)", 0),
      socio("s_income_part_otros", "Otros · Padre / Madre / Hijos/hijas", 1, {
        type: "MULTI_CHOICE",
        options: tres,
        section: "PARTICIPACIÓN · Otros",
      }),
      socio("s_housing_type", "Tipo de vivienda", 2),
    ],
  });

  it("añade Otras como cuarta y conserva las tres anteriores", () => {
    const plan = planParticipationOther("encuesta_socioeconomica", vigente());
    expect(plan.status).toBe("ready");
    const q = plan.definition.questions.find((c) => c.code === "s_income_part_otros");
    expect(q?.options.map((o) => o.code)).toEqual(["padre", "madre", "hijos_hijas", "otras"]);
    expect(q?.type).toBe("MULTI_CHOICE");
  });

  it("añade un campo propio justo debajo, no reutiliza el de otra sección", () => {
    const plan = planParticipationOther("encuesta_socioeconomica", vigente());
    expect(plan.definition.questions.map((q) => q.code)).toEqual([
      "s_household_role_other",
      "s_income_part_otros",
      "s_income_part_otros_detail",
      "s_housing_type",
    ]);
    /* El de la otra sección queda exactamente como estaba. */
    expect(plan.definition.questions[0]).toEqual(vigente().questions[0]);
  });

  it("el detalle sólo aplica cuando Otras está marcada, y entonces se exige", () => {
    const plan = planParticipationOther("encuesta_socioeconomica", vigente());
    const detalle = plan.definition.questions.find((q) => q.code === "s_income_part_otros_detail");
    expect(detalle?.appliesWhen).toEqual({
      whenQuestionCode: "s_income_part_otros",
      anyOfOptionCodes: ["otras"],
      disableWhenNotApplicable: true,
    });
    expect(detalle?.required).toBe(true);
    expect(detalle?.type).toBe("SHORT_TEXT");
    /* Un parentesco, como `s_household_role_other`: ni salud ni importe. */
    expect(detalle?.sensitivity).toBe("NON_PERSONAL");
  });

  it("se niega si el código del detalle ya existe", () => {
    const base = vigente();
    const chocado: AuthoredDefinition = {
      questions: [
        ...base.questions,
        socio("s_income_part_otros_detail", "Algo que alguien ya puso aquí", 3),
      ],
    };
    const plan = planParticipationOther("encuesta_socioeconomica", chocado);
    expect(plan.status).toBe("refused");
    expect(plan.findings).toEqual([
      { questionCode: "s_income_part_otros_detail", reason: "code_already_used" },
    ]);
  });

  it("se niega si las tres opciones de partida no son las esperadas", () => {
    const otra: AuthoredDefinition = {
      questions: [
        socio("s_income_part_otros", "Otros · Padre / Madre / Hijos/hijas", 0, {
          type: "MULTI_CHOICE",
          options: [tres[0]!, tres[1]!],
        }),
      ],
    };
    expect(planParticipationOther("encuesta_socioeconomica", otra).findings).toEqual([
      { questionCode: "s_income_part_otros", reason: "unexpected_options" },
    ]);
  });

  it("una segunda ejecución contesta que ya está hecho", () => {
    const hecho = planParticipationOther("encuesta_socioeconomica", vigente()).definition;
    expect(planParticipationOther("encuesta_socioeconomica", hecho).status).toBe("already_applied");
  });

  it("el resultado sigue siendo una definición válida", () => {
    const plan = planParticipationOther("encuesta_socioeconomica", vigente());
    expect(() => authoredDefinitionSchema.parse(plan.definition)).not.toThrow();
  });
});

describe("las tres guardas miran la ficha que se les encargó", () => {
  it("ninguno de los tres hace nada sobre otra plantilla", () => {
    const vacia: AuthoredDefinition = { questions: [] };
    expect(planCoordinateSplit("levantamiento_areas_afectadas", vacia).status).toBe(
      "unsupported_template",
    );
    expect(planStayReasonMultiple("servicios_ecosistemicos", vacia).status).toBe(
      "unsupported_template",
    );
    expect(planParticipationOther("levantamiento_areas_afectadas", vacia).status).toBe(
      "unsupported_template",
    );
  });

  it("los tres nombran la encuesta socioeconómica y sólo esa", () => {
    expect(COORDINATE_SPLIT.templateKey).toBe("encuesta_socioeconomica");
    expect(STAY_REASON_MULTIPLE.templateKey).toBe("encuesta_socioeconomica");
    expect(PARTICIPATION_OTHER.templateKey).toBe("encuesta_socioeconomica");
  });
});
