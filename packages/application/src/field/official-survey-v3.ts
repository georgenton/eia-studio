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
