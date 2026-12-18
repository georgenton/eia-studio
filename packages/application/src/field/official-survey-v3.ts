import type { AuthoredDefinition, AuthoredQuestion } from "@eia/domain";

/**
 * La tercera edición de la ficha de áreas afectadas, en los términos en que la encargaron.
 *
 * Tres cambios, y ninguno de ellos toca una versión publicada: lo que esto produce es el borrador
 * de la **siguiente** versión, que se publica por la ruta de autoría como cualquier otra (ADR-006,
 * ADR-037). Las respuestas ya entregadas conservan el cuestionario que se les preguntó.
 *
 * 1. **El título operativo pierde `/ ADQUISICIÓN DE TIERRAS`.** El documento entregado lo lleva, y
 *    esa palabra es del consultor, así que el documento sigue diciéndolo: lo que cambia es cómo
 *    nombra el producto el instrumento en pantalla, en el selector del teléfono y en las
 *    descargas. `TITLE_BEFORE` se conserva aquí precisamente para poder comprobar que lo que se
 *    renombra es la ficha que se cree y no otra con un nombre parecido.
 * 2. **TIPO DE AFECTACIÓN gana `Ninguna`.** Es una respuesta explícita, no un valor por defecto y
 *    no un borrador de nada: marcarla no vacía ningún otro campo.
 * 3. **Se retiran los seis campos de V5 y V6** del área afectada — V, Y y X de cada fila. V1 a V4
 *    y las demás secciones de coordenadas se conservan, y la geometría cartográfica del predio no
 *    la escribe este cuestionario, así que no se toca.
 */
export const AFFECTED_AREAS_TITLE_BEFORE =
  "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS / ADQUISICIÓN DE TIERRAS";

/** El título exacto que pidió la coordinación. No se traduce y no se abrevia. */
export const AFFECTED_AREAS_TITLE = "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS";

/**
 * El encabezado del croquis, donde la coordinación pidió leerlo.
 *
 * El documento entregado lo imprime como *2.4*; la ficha operativa lo coloca tras *2.3 ACTIVIDAD
 * ECONÓMICA DEL PREDIO* con el número que la coordinación usa al hablar de ella. Una sección es un
 * encabezado y nada más (ADR-037): moverla no cambia ningún código, ninguna opción, ningún
 * denominador y ni siquiera el hash de la definición.
 */
/* Una sola declaración, en el dominio, porque también la lee el teléfono. */
export { holdsSketchAnchor, SKETCH_SECTION, SKETCH_SECTION_AFTER_CODE } from "@eia/domain";

/** La pregunta tras la cual se lee el croquis, para no fijar un ordinal que cualquier edición mueve. */

/**
 * Lo que se retira, con el enunciado que debe tener para retirarse.
 *
 * El enunciado es la guarda: si otra edición reusó `a_vertex_5_y` para otra cosa, el plan se
 * **niega** en lugar de borrar una pregunta distinta de la encargada. Es la misma cautela que
 * `CONFIRMED_FIELD_CLARIFICATIONS` aplica para corregir una.
 */
export const RETIRED_FIELDS: Readonly<Record<string, ReadonlyArray<RetiredField>>> = {
  levantamiento_areas_afectadas: [
    { code: "a_vertex_5_label", expectedPrompt: "V · fila 5" },
    { code: "a_vertex_5_y", expectedPrompt: "Y · fila 5" },
    { code: "a_vertex_5_x", expectedPrompt: "X · fila 5" },
    { code: "a_vertex_6_label", expectedPrompt: "V · fila 6" },
    { code: "a_vertex_6_y", expectedPrompt: "Y · fila 6" },
    { code: "a_vertex_6_x", expectedPrompt: "X · fila 6" },
  ],
};

export interface RetiredField {
  readonly code: string;
  readonly expectedPrompt: string;
}

export type RetirementFindingReason =
  "missing_question" | "duplicate_question" | "unexpected_prompt" | "referenced_by_condition";

export interface FieldRetirementPlan {
  readonly status: "ready" | "already_applied" | "refused" | "unsupported_template";
  readonly definition: AuthoredDefinition;
  readonly retired: ReadonlyArray<string>;
  readonly findings: ReadonlyArray<{
    readonly questionCode: string;
    readonly reason: RetirementFindingReason;
  }>;
}

/**
 * Quitar del borrador las preguntas retiradas, o negarse entero.
 *
 * Puro: ni base de datos, ni reloj, ni fichero. Un hallazgo devuelve la definición original y no
 * una retirada a medias, porque media retirada deja un apartado con una sola coordenada de tres y
 * nadie sabría si falta por error o por decisión.
 */
export function planFieldRetirement(
  templateKey: string,
  definition: AuthoredDefinition,
): FieldRetirementPlan {
  const rules = RETIRED_FIELDS[templateKey];
  if (rules === undefined) {
    return { status: "unsupported_template", definition, retired: [], findings: [] };
  }

  const findings: Array<FieldRetirementPlan["findings"][number]> = [];
  const retiring = new Set<string>();

  for (const rule of rules) {
    const found = definition.questions.filter((question) => question.code === rule.code);
    const question = found[0];
    if (question === undefined) continue; // Ya retirada: no es un hallazgo, es el estado final.
    if (found.length !== 1) {
      findings.push({ questionCode: rule.code, reason: "duplicate_question" });
      continue;
    }
    if (normalise(question.prompt) !== normalise(rule.expectedPrompt)) {
      findings.push({ questionCode: rule.code, reason: "unexpected_prompt" });
      continue;
    }
    retiring.add(rule.code);
  }

  /*
   * Una pregunta que gobierna la aplicabilidad de otra no se retira en silencio: dejaría una
   * condición apuntando a un código que ya no existe, y `isApplicable` trata una condición cuya
   * pregunta no respondió nadie como **aplicable** — es decir, la pregunta dependiente volvería a
   * aparecer siempre, que es justo lo contrario de lo que su autor quiso.
   */
  for (const question of definition.questions) {
    const when = question.appliesWhen?.whenQuestionCode;
    if (when !== undefined && retiring.has(when) && !retiring.has(question.code)) {
      findings.push({ questionCode: when, reason: "referenced_by_condition" });
    }
  }

  if (findings.length > 0) return { status: "refused", definition, retired: [], findings };
  if (retiring.size === 0) {
    return { status: "already_applied", definition, retired: [], findings: [] };
  }

  const kept = definition.questions.filter((question) => !retiring.has(question.code));
  return {
    status: "ready",
    // El ordinal se recompone: dejar huecos haría que un renderizador ordenara por un número que
    // ya no es consecutivo, y el ordinal no identifica nada — el código sí.
    definition: { questions: kept.map((question, index) => renumber(question, index)) },
    retired: [...retiring],
    findings: [],
  };
}

/* ---------------------------------------------------------------------------------------------
 * Personas y edades se cuentan con números enteros
 * ------------------------------------------------------------------------------------------ */

/**
 * Siete preguntas de la encuesta socioeconómica que piden personas o años y admiten decimales.
 *
 * El defecto es del importe, no del documento: la ficha entregada pregunta *# personas entre 12 y
 * 17 años* y nadie ha vivido 2,5 años ni ha contado media persona. Mientras el tipo sea `DECIMAL`
 * el teléfono abre un teclado con coma, el formulario web admite `2,5`, y la tabulación acaba
 * sumando un hogar y medio.
 *
 * **No se corrige sobre la versión publicada.** Esto produce el borrador de la siguiente, que se
 * publica por la ruta de autoría como cualquier otra (ADR-006, ADR-037): las respuestas ya dadas
 * conservan el cuestionario que se les preguntó, incluido su tipo, y el que lea una respuesta
 * antigua sabrá contra qué se capturó.
 *
 * Lo que **no** entra aquí, y por qué: `s_altitude` son metros, `s_transport_cost` es dinero y
 * `s_parcel_size` es superficie — las tres admiten decimales con razón. Los seis `s_expense_rank_*`
 * son posiciones de un orden y en rigor son enteros, pero nadie lo encargó y cambiar un rango es
 * una decisión sobre la ficha, no la corrección de un error de importe.
 */
export const INTEGER_COUNT_FIELDS: Readonly<Record<string, ReadonlyArray<RetiredField>>> = {
  encuesta_socioeconomica: [
    { code: "s_age", expectedPrompt: "Edad" },
    { code: "s_household_size", expectedPrompt: "Nº de individuos" },
    { code: "s_people_under_12", expectedPrompt: "# personas menores 12 años" },
    { code: "s_people_12_17", expectedPrompt: "# personas entre 12 y 17 años" },
    { code: "s_people_18_64", expectedPrompt: "# personas entre 18 y 64 años" },
    { code: "s_people_over_65", expectedPrompt: "Mayores a 65 años" },
    { code: "s_elderly_self_age", expectedPrompt: "Edad (tercera edad)" },
  ],
};

export type IntegerCountFindingReason =
  "duplicate_question" | "unexpected_prompt" | "unexpected_type";

export interface IntegerCountPlan {
  readonly status: "ready" | "already_applied" | "refused" | "unsupported_template";
  readonly definition: AuthoredDefinition;
  readonly corrected: ReadonlyArray<string>;
  readonly findings: ReadonlyArray<{
    readonly questionCode: string;
    readonly reason: IntegerCountFindingReason;
  }>;
}

/**
 * Pasar de `DECIMAL` a `INTEGER` las siete, o negarse entero.
 *
 * Puro: ni base de datos, ni reloj, ni fichero. El enunciado y el tipo de partida son la guarda —
 * si otra edición reusó `s_age` para otra cosa, o la dejó como texto, el plan se **niega** en vez de
 * cambiar el tipo de una pregunta distinta de la encargada. Media corrección dejaría dos preguntas
 * del mismo apartado contando de maneras distintas, que es peor que ninguna: la tabla de
 * composición del hogar sumaría enteros con decimales sin que nada en pantalla lo dijera.
 *
 * `already_applied` no es un fallo: es el estado final, y es lo que contesta una segunda ejecución.
 */
export function planIntegerCounts(
  templateKey: string,
  definition: AuthoredDefinition,
): IntegerCountPlan {
  const rules = INTEGER_COUNT_FIELDS[templateKey];
  if (rules === undefined) {
    return { status: "unsupported_template", definition, corrected: [], findings: [] };
  }

  const findings: Array<IntegerCountPlan["findings"][number]> = [];
  const correcting = new Set<string>();

  for (const rule of rules) {
    const found = definition.questions.filter((question) => question.code === rule.code);
    const question = found[0];
    if (question === undefined) continue; // Ausente: no es un hallazgo, es otra edición de la ficha.
    if (found.length !== 1) {
      findings.push({ questionCode: rule.code, reason: "duplicate_question" });
      continue;
    }
    if (normalise(question.prompt) !== normalise(rule.expectedPrompt)) {
      findings.push({ questionCode: rule.code, reason: "unexpected_prompt" });
      continue;
    }
    if (question.type === "INTEGER") continue; // Ya corregida.
    if (question.type !== "DECIMAL") {
      findings.push({ questionCode: rule.code, reason: "unexpected_type" });
      continue;
    }
    correcting.add(rule.code);
  }

  if (findings.length > 0) return { status: "refused", definition, corrected: [], findings };
  if (correcting.size === 0) {
    return { status: "already_applied", definition, corrected: [], findings: [] };
  }

  return {
    status: "ready",
    definition: {
      questions: definition.questions.map((question) =>
        correcting.has(question.code) ? { ...question, type: "INTEGER" as const } : question,
      ),
    },
    corrected: [...correcting],
    findings: [],
  };
}

/**
 * Colocar el encabezado del croquis tras la actividad económica del predio.
 *
 * No añade pregunta ninguna: el croquis es un adjunto, y un adjunto no es una respuesta escrita.
 * Lo que esto hace es dejar el encabezado escrito en la definición para que web y teléfono lo
 * rendericen en el mismo sitio y en el mismo orden.
 */
export function sectionAfter(definition: AuthoredDefinition, code: string): string | null {
  const at = definition.questions.findIndex((question) => question.code === code);
  if (at === -1) return null;
  return definition.questions[at]?.section ?? null;
}

function renumber(question: AuthoredQuestion, ordinal: number): AuthoredQuestion {
  return question.ordinal === ordinal ? question : { ...question, ordinal };
}

function normalise(text: string): string {
  return text.replace(/\s+/gu, " ").trim().toLocaleUpperCase("es-EC");
}

/* ---------------------------------------------------------------------------------------------
 * Los tres cambios que pidió la coordinación el 18 de diciembre
 * ------------------------------------------------------------------------------------------ */

/**
 * *Coordenadas* deja de ser una línea y pasa a ser X e Y.
 *
 * El importe conservó un solo espacio porque la hoja entregada imprime uno solo y no dice cuál va
 * primero (`official-survey-controls.ts`, `s_coordinates`): decidirlo habría sido inventar un dato
 * de la consultora. **Ya no lo es.** La coordinación encargó X y luego Y, en ese orden, y eso es lo
 * que el producto escribe — sin sistema de referencia, sin zona, sin datum y sin unidad, porque
 * ninguno de esos cuatro está declarado en la fuente y ninguno se deduce de un par de números.
 *
 * Qué se conserva y por qué:
 *
 * - **`PERSONAL`.** Son las coordenadas de la vivienda de alguien. Partirlas en dos no las vuelve
 *   menos identificativas; si acaso al contrario, porque ahora son operables.
 * - **Opcional, como estaba.** Las dos pueden quedar vacías. Lo que no puede quedar es *una*: el
 *   par se declara con `pairedWithQuestionCode` en ambas mitades y el revisor compartido pide
 *   completarlo **al enviar**, nunca al guardar borrador.
 * - **El tipo numérico que ya existe**, con decimales y signo. Sin conversión, sin redondeo y sin
 *   intercambiar ejes.
 *
 * Lo que **no** hace: tocar `s_altitude`, ni releer las respuestas ya dadas. Una entrevista
 * capturada contra la versión anterior conserva su línea única y su cuestionario (ADR-006); nadie
 * la parte en dos por inferencia, porque «¿cuál de los dos números escribió primero?» no es una
 * pregunta que el producto pueda contestar por una persona.
 */
export const COORDINATE_SPLIT = {
  templateKey: "encuesta_socioeconomica",
  sourceCode: "s_coordinates",
  expectedPrompt: "Coordenadas",
  parts: [
    { code: "s_coordinates_x", prompt: "Coordenada X", prompt_en: "Coordinate X" },
    { code: "s_coordinates_y", prompt: "Coordenada Y", prompt_en: "Coordinate Y" },
  ],
} as const;

export type CoordinateSplitFindingReason =
  | "missing_question"
  | "duplicate_question"
  | "unexpected_prompt"
  | "code_already_used"
  | "referenced_by_condition";

export interface CoordinateSplitPlan {
  readonly status: "ready" | "already_applied" | "refused" | "unsupported_template";
  readonly definition: AuthoredDefinition;
  readonly added: ReadonlyArray<string>;
  readonly findings: ReadonlyArray<{
    readonly questionCode: string;
    readonly reason: CoordinateSplitFindingReason;
  }>;
}

export function planCoordinateSplit(
  templateKey: string,
  definition: AuthoredDefinition,
): CoordinateSplitPlan {
  if (templateKey !== COORDINATE_SPLIT.templateKey) {
    return { status: "unsupported_template", definition, added: [], findings: [] };
  }

  const partCodes = COORDINATE_SPLIT.parts.map((part) => part.code);
  const already = partCodes.filter((code) =>
    definition.questions.some((question) => question.code === code),
  );
  const source = definition.questions.filter(
    (question) => question.code === COORDINATE_SPLIT.sourceCode,
  );

  if (already.length === partCodes.length && source.length === 0) {
    return { status: "already_applied", definition, added: [], findings: [] };
  }

  const findings: Array<CoordinateSplitPlan["findings"][number]> = [];

  /* Media aplicación anterior, o un código reutilizado para otra cosa: no se sigue adelante. */
  for (const code of already) {
    findings.push({ questionCode: code, reason: "code_already_used" });
  }

  const question = source[0];
  if (question === undefined) {
    findings.push({ questionCode: COORDINATE_SPLIT.sourceCode, reason: "missing_question" });
  } else if (source.length !== 1) {
    findings.push({ questionCode: COORDINATE_SPLIT.sourceCode, reason: "duplicate_question" });
  } else if (normalise(question.prompt) !== normalise(COORDINATE_SPLIT.expectedPrompt)) {
    findings.push({ questionCode: COORDINATE_SPLIT.sourceCode, reason: "unexpected_prompt" });
  }

  /*
   * Nadie condiciona nada a las coordenadas hoy, pero si alguien lo hiciera, retirarlas dejaría la
   * condición apuntando a un código inexistente — e `isApplicable` trata una condición sin
   * respuesta como **aplicable**, de modo que la pregunta dependiente reaparecería siempre.
   */
  for (const other of definition.questions) {
    if (other.appliesWhen?.whenQuestionCode === COORDINATE_SPLIT.sourceCode) {
      findings.push({ questionCode: other.code, reason: "referenced_by_condition" });
    }
  }

  if (findings.length > 0 || question === undefined) {
    return { status: "refused", definition, added: [], findings };
  }

  const [x, y] = COORDINATE_SPLIT.parts;
  if (x === undefined || y === undefined) {
    return { status: "refused", definition, added: [], findings };
  }

  const build = (
    part: (typeof COORDINATE_SPLIT.parts)[number],
    partner: string,
    ordinal: number,
  ): AuthoredQuestion => ({
    code: part.code,
    ordinal,
    type: "DECIMAL",
    prompt: part.prompt,
    /* La ayuda que justificaba el espacio único se retira: ya no describe la pregunta. */
    helpText: null,
    required: question.required,
    sensitivity: question.sensitivity,
    section: question.section,
    options: [],
    constraints: {
      minNumber: null,
      maxNumber: null,
      maxLength: null,
      minDate: null,
      maxDate: null,
      maxDateIsToday: false,
      format: "plain",
      /* Sin unidad: la fuente no declara ninguna y un «m» inventado diría dónde está la casa. */
      unit: null,
      pairedWithQuestionCode: partner,
    },
    appliesWhen: null,
    catalog: null,
    countsAsEvaluation: question.countsAsEvaluation ?? null,
    translations: Object.fromEntries(
      Object.entries(question.translations).map(([locale, value]) => [
        locale,
        {
          prompt: locale.startsWith("en") ? part.prompt_en : part.prompt,
          helpText: null,
          section: value.section,
        },
      ]),
    ),
  });

  const at = definition.questions.findIndex(
    (candidate) => candidate.code === COORDINATE_SPLIT.sourceCode,
  );
  const rest = definition.questions.filter(
    (candidate) => candidate.code !== COORDINATE_SPLIT.sourceCode,
  );
  const inserted = [
    ...rest.slice(0, at),
    build(x, y.code, 0),
    build(y, x.code, 0),
    ...rest.slice(at),
  ];

  return {
    status: "ready",
    definition: { questions: inserted.map((item, index) => renumber(item, index)) },
    added: partCodes,
    findings: [],
  };
}

/**
 * *Motivo de permanencia en el sector* admite vivienda y comercio a la vez.
 *
 * La hoja imprime dos casillas y no dice cuántas pueden marcarse; el importe eligió una sola, que
 * es la lectura estricta y resultó ser la equivocada: en el corredor hay predios donde la familia
 * vive **y** atiende una tienda en la misma casa, y obligar a elegir hacía que la mitad del hecho
 * se perdiera en el acto de registrarlo.
 *
 * **No se crea una opción «Ambas».** Sería un tercer código que significa lo mismo que los dos
 * primeros juntos, y a la hora de tabular habría que decidir si cuenta como vivienda, como comercio
 * o como ninguno de los dos — tres respuestas posibles para un dato que el documento no distingue.
 * Marcar las dos casillas dice exactamente lo que ocurre, y cada una sigue contándose por sí misma.
 *
 * Los dos códigos se conservan (`vivienda`, `comercio`), y con ellos las respuestas ya dadas: una
 * entrevista que marcó *Vivienda* contra la versión anterior sigue significando *Vivienda*.
 */
export const STAY_REASON_MULTIPLE = {
  templateKey: "encuesta_socioeconomica",
  code: "s_stay_reason",
  expectedPrompt: "Motivo de permanencia en el sector",
  expectedOptionCodes: ["vivienda", "comercio"],
  helpText: "Puedes seleccionar una o ambas opciones.",
  helpText_en: "You may select one or both options.",
} as const;

export type StayReasonFindingReason =
  | "missing_question"
  | "duplicate_question"
  | "unexpected_prompt"
  | "unexpected_type"
  | "unexpected_options";

export interface StayReasonPlan {
  readonly status: "ready" | "already_applied" | "refused" | "unsupported_template";
  readonly definition: AuthoredDefinition;
  readonly findings: ReadonlyArray<{
    readonly questionCode: string;
    readonly reason: StayReasonFindingReason;
  }>;
}

export function planStayReasonMultiple(
  templateKey: string,
  definition: AuthoredDefinition,
): StayReasonPlan {
  if (templateKey !== STAY_REASON_MULTIPLE.templateKey) {
    return { status: "unsupported_template", definition, findings: [] };
  }

  const found = definition.questions.filter(
    (question) => question.code === STAY_REASON_MULTIPLE.code,
  );
  const question = found[0];
  const refuse = (reason: StayReasonFindingReason): StayReasonPlan => ({
    status: "refused",
    definition,
    findings: [{ questionCode: STAY_REASON_MULTIPLE.code, reason }],
  });

  if (question === undefined) return refuse("missing_question");
  if (found.length !== 1) return refuse("duplicate_question");
  if (normalise(question.prompt) !== normalise(STAY_REASON_MULTIPLE.expectedPrompt)) {
    return refuse("unexpected_prompt");
  }

  /* Las opciones son la guarda real: un enunciado puede repetirse, este par no. */
  const codes = [...question.options].sort((a, b) => a.ordinal - b.ordinal).map((o) => o.code);
  if (
    codes.length !== STAY_REASON_MULTIPLE.expectedOptionCodes.length ||
    codes.some((code, index) => code !== STAY_REASON_MULTIPLE.expectedOptionCodes[index])
  ) {
    return refuse("unexpected_options");
  }

  if (question.type === "MULTI_CHOICE") {
    return { status: "already_applied", definition, findings: [] };
  }
  if (question.type !== "SINGLE_CHOICE") return refuse("unexpected_type");

  return {
    status: "ready",
    definition: {
      questions: definition.questions.map((candidate) =>
        candidate.code === STAY_REASON_MULTIPLE.code
          ? {
              ...candidate,
              type: "MULTI_CHOICE" as const,
              helpText: STAY_REASON_MULTIPLE.helpText,
              translations: Object.fromEntries(
                Object.entries(candidate.translations).map(([locale, value]) => [
                  locale,
                  {
                    ...value,
                    helpText: locale.startsWith("en")
                      ? STAY_REASON_MULTIPLE.helpText_en
                      : STAY_REASON_MULTIPLE.helpText,
                  },
                ]),
              ),
            }
          : candidate,
      ),
    },
    findings: [],
  };
}

/**
 * *PARTICIPACIÓN · Otros* gana una cuarta casilla, **Otras**, y su propia especificación.
 *
 * La fila imprime *Padre / Madre / Hijos/hijas* y la familia que genera el ingreso no siempre cabe
 * en esas tres: el esposo, una abuela, un nieto. Hasta ahora quien participaba sin ser ninguno de
 * los tres no tenía casilla, y lo que no tiene casilla no se cuenta.
 *
 * Dos decisiones que no son obvias:
 *
 * 1. **Una especificación propia, no la de otra sección.** El producto ya tiene un *Otros
 *    (especifique)* a pocas preguntas de aquí — `s_household_role_other`, el del parentesco del
 *    informante — y reutilizarlo habría mezclado dos hechos distintos en un campo: quién contesta
 *    la ficha y quién más aporta al ingreso. Son dos columnas en la exportación porque son dos
 *    preguntas.
 * 2. **`NON_PERSONAL`, como las demás especificaciones de categoría.** La regla que sigue esta
 *    encuesta es que una especificación libre hereda la sensibilidad de *aquello de lo que habla*:
 *    salud es `SENSITIVE` (`s_disability_self_detail`), un importe de ingreso es `PERSONAL`
 *    (`s_household_income_other`), y un parentesco es `NON_PERSONAL` — que es exactamente lo que
 *    declara `s_household_role_other`, el precedente más cercano que existe.
 *
 * La aplicabilidad es la que ya existe (ADR-042): el campo **no se oculta ni se borra** cuando se
 * desmarca *Otras*; se atenúa, deja de bloquear el envío y conserva lo escrito, de modo que marcar
 * y desmarcar no le cuesta a nadie el texto que ya había tecleado.
 */
export const PARTICIPATION_OTHER = {
  templateKey: "encuesta_socioeconomica",
  code: "s_income_part_otros",
  expectedPrompt: "Otros · Padre / Madre / Hijos/hijas",
  expectedOptionCodes: ["padre", "madre", "hijos_hijas"],
  newOption: { code: "otras", label: "Otras", label_en: "Others" },
  detail: {
    code: "s_income_part_otros_detail",
    prompt: "Otras (especifique)",
    prompt_en: "Others (specify)",
  },
} as const;

export type ParticipationOtherFindingReason =
  | "missing_question"
  | "duplicate_question"
  | "unexpected_prompt"
  | "unexpected_type"
  | "unexpected_options"
  | "code_already_used";

export interface ParticipationOtherPlan {
  readonly status: "ready" | "already_applied" | "refused" | "unsupported_template";
  readonly definition: AuthoredDefinition;
  readonly findings: ReadonlyArray<{
    readonly questionCode: string;
    readonly reason: ParticipationOtherFindingReason;
  }>;
}

export function planParticipationOther(
  templateKey: string,
  definition: AuthoredDefinition,
): ParticipationOtherPlan {
  if (templateKey !== PARTICIPATION_OTHER.templateKey) {
    return { status: "unsupported_template", definition, findings: [] };
  }

  const found = definition.questions.filter(
    (question) => question.code === PARTICIPATION_OTHER.code,
  );
  const question = found[0];
  const refuse = (
    reason: ParticipationOtherFindingReason,
    code: string = PARTICIPATION_OTHER.code,
  ): ParticipationOtherPlan => ({
    status: "refused",
    definition,
    findings: [{ questionCode: code, reason }],
  });

  if (question === undefined) return refuse("missing_question");
  if (found.length !== 1) return refuse("duplicate_question");
  if (normalise(question.prompt) !== normalise(PARTICIPATION_OTHER.expectedPrompt)) {
    return refuse("unexpected_prompt");
  }
  if (question.type !== "MULTI_CHOICE") return refuse("unexpected_type");

  const codes = [...question.options].sort((a, b) => a.ordinal - b.ordinal).map((o) => o.code);
  const hasDetail = definition.questions.some(
    (candidate) => candidate.code === PARTICIPATION_OTHER.detail.code,
  );
  const expected = PARTICIPATION_OTHER.expectedOptionCodes;

  if (
    codes.length === expected.length + 1 &&
    expected.every((code, index) => codes[index] === code) &&
    codes[expected.length] === PARTICIPATION_OTHER.newOption.code &&
    hasDetail
  ) {
    return { status: "already_applied", definition, findings: [] };
  }

  /* Ni media aplicación anterior ni un código reutilizado: las dos mitades van juntas. */
  if (hasDetail) return refuse("code_already_used", PARTICIPATION_OTHER.detail.code);
  if (codes.length !== expected.length || codes.some((code, index) => code !== expected[index])) {
    return refuse("unexpected_options");
  }

  const withOption: AuthoredQuestion = {
    ...question,
    options: [
      ...question.options,
      {
        code: PARTICIPATION_OTHER.newOption.code,
        ordinal: question.options.length,
        label: PARTICIPATION_OTHER.newOption.label,
        translations: Object.fromEntries(
          Object.keys(question.translations).map((locale) => [
            locale,
            locale.startsWith("en")
              ? PARTICIPATION_OTHER.newOption.label_en
              : PARTICIPATION_OTHER.newOption.label,
          ]),
        ),
      },
    ],
  };

  const detail: AuthoredQuestion = {
    code: PARTICIPATION_OTHER.detail.code,
    ordinal: 0,
    type: "SHORT_TEXT",
    prompt: PARTICIPATION_OTHER.detail.prompt,
    helpText: null,
    /*
     * Obligatoria, pero sólo cuando aplica: el revisor compartido no exige una pregunta que no
     * aplica, así que esto dice «si marcaste Otras, di cuáles» y no dice nada en ningún otro caso.
     */
    required: true,
    sensitivity: "NON_PERSONAL",
    section: question.section,
    options: [],
    constraints: null,
    appliesWhen: {
      whenQuestionCode: PARTICIPATION_OTHER.code,
      anyOfOptionCodes: [PARTICIPATION_OTHER.newOption.code],
      disableWhenNotApplicable: true,
    },
    catalog: null,
    countsAsEvaluation: question.countsAsEvaluation ?? null,
    translations: Object.fromEntries(
      Object.entries(question.translations).map(([locale, value]) => [
        locale,
        {
          prompt: locale.startsWith("en")
            ? PARTICIPATION_OTHER.detail.prompt_en
            : PARTICIPATION_OTHER.detail.prompt,
          helpText: null,
          section: value.section,
        },
      ]),
    ),
  };

  const at = definition.questions.findIndex(
    (candidate) => candidate.code === PARTICIPATION_OTHER.code,
  );
  const next = [
    ...definition.questions.slice(0, at),
    withOption,
    detail,
    ...definition.questions.slice(at + 1),
  ];

  return {
    status: "ready",
    definition: { questions: next.map((item, index) => renumber(item, index)) },
    findings: [],
  };
}
