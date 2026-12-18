import type {
  QuestionApplicability,
  QuestionCatalog,
  QuestionConstraints,
  QuestionType,
} from "@eia/domain";

/**
 * What each printed field asks for beyond its type, and where that comes from.
 *
 * ## Why this is a declared overlay rather than something inferred
 *
 * The specification of a delivered sheet records what is **printed**: a label, an alternative, a
 * unit beside a blank, a note in the margin. It does not record that *C. I./RUC* is a string of
 * digits whose leading zero matters, or that *PROVINCIA* is one of twenty-four entries in a state
 * catalogue, or that section 2.2 is only asked of somebody who holds deeds. Those are readings of
 * the sheet, and a reading is a decision somebody has to be able to disagree with.
 *
 * So every entry below carries its **basis**, in one of three kinds:
 *
 *   `printed`  — the sheet itself says it, in the words quoted beside the entry.
 *   `product`  — EIA Studio decided it, and the reason is written out. A technician can still be
 *                wrong about a date, but no technician dates a visit in 2031.
 *   `pending`  — somebody has to decide and nobody has. Nothing is enforced; the entry exists so
 *                the matrix can list it as an open question rather than silently inventing a rule.
 *
 * ## Obligatoriness, and the two things it must not confuse
 *
 * The three delivered sheets mark **no** field as obligatory (`required_in_source` is null on
 * every one), and that fact is preserved: `requiredBySource` records what the paper demands, which
 * is nothing. What the product enforces is separate and declared as `requiredForOperation`, with
 * its own origin.
 *
 * **Whose rule it is.** An earlier version of this file attributed the minimums to an instruction
 * of Visión Ambiental dated 18 September 2026. That attribution had no documentary backing — the
 * repository holds no such instruction, and the date is the Go-Live readiness wave's, not a
 * consultancy decision's. It is corrected here rather than left standing: these are **operating
 * decisions of the development team for the December 2026 staging trial**, proposed by reading the
 * delivered sheets, and they are pending confirmation by the consultancy (TD-144). Writing
 * somebody else's name on a rule they did not make is the same failure as writing an obligation
 * into a sheet that does not state one.
 *
 * The two claims are different and the matrix prints them in different columns, because the
 * original source keeps describing its own obligatoriness.
 *
 * A minimum that makes a sheet sendable is also not a definition of a finished survey. Nothing
 * here says a levantamiento is complete or approved; `docs/SURVEY_AUTHORING.md` §13 records that
 * criterion as the consultancy's, and unwritten.
 */

export type ControlBasis = "printed" | "product" | "pending" | "operational";

export interface FieldControls {
  /** Overrides the type the importer derives from the printed response kind. */
  readonly type?: QuestionType;
  /** Wording confirmed after the printed delivery, kept with its recorded basis. */
  readonly prompt?: string;
  readonly helpText?: string | null;
  readonly additionalOptions?: ReadonlyArray<{ readonly code: string; readonly label: string }>;
  readonly constraints?: Partial<QuestionConstraints>;
  readonly appliesWhen?: QuestionApplicability;
  readonly catalog?: QuestionCatalog;
  readonly basis: ControlBasis;
  /** Why, in one line, quoting the sheet when the basis is `printed`. */
  readonly because: string;
}

/**
 * A question this product adds, which the delivered sheet does not print.
 *
 * There is exactly one reason to add one, and *CULTIVOS (SI APLICA)* is it: the sheet prints a
 * condition and prints no question that decides it, so a technician on paper decides by leaving
 * the block blank — and a blank block and an absent one are the same ink. On a screen they are not,
 * and the difference has to be somebody's answer rather than the product's guess.
 *
 * Every added question is marked `operational` in the matrix and carries the instruction it comes
 * from. None of them is a transcription, and none is ever presented as one.
 */
export interface AddedQuestion {
  readonly code: string;
  readonly type: "SHORT_TEXT" | "LONG_TEXT" | "INTEGER" | "DECIMAL" | "DATE" | "SINGLE_CHOICE";
  readonly prompt: string;
  readonly helpText: string | null;
  /** El apartado. Ausente en una partición: hereda el del campo impreso al que sustituye. */
  readonly section?: string;
  readonly options?: ReadonlyArray<{ readonly code: string; readonly label: string }>;
  /**
   * La categoría del dato, cuando no es la predeterminada.
   *
   * Una pregunta que este producto añade no suele tocar datos personales, y por eso lo normal es
   * `NON_PERSONAL`. Partir un campo que sí lo es, no: la X y la Y de una vivienda son la misma
   * coordenada de la misma casa que estaba en el campo único, y heredarla como «sin datos
   * personales» la sacaría del esquema `pii` sin que nadie lo hubiera decidido. La coordinación lo
   * dejó dicho el 18 de diciembre de 2026: **conservan la categoría del campo que sustituyen**.
   */
  readonly sensitivity?: "NON_PERSONAL" | "PERSONAL" | "SENSITIVE";
  readonly constraints?: Partial<QuestionConstraints>;
  readonly appliesWhen?: QuestionApplicability;
  readonly catalog?: QuestionCatalog;
  readonly because: string;
}

const identifier = (because: string): FieldControls => ({
  constraints: { format: "identifier" },
  basis: "printed",
  because,
});

const phone = (because: string): FieldControls => ({
  constraints: { format: "phone" },
  basis: "printed",
  because,
});

/** Why every count of people is floored at zero. */
const COUNT_OF_PEOPLE =
  "La hoja imprime un recuadro para un número de personas y ningún límite. Un número negativo " +
  "de personas no es un dato; se avisa en el momento y no al revisar.";

/** A sheet filled during a visit is not dated after the visit. */
const notInTheFuture: FieldControls = {
  constraints: { maxDateIsToday: true },
  basis: "product",
  because:
    "La hoja no imprime un límite. Una ficha se llena durante la visita, así que una fecha " +
    "posterior a hoy es un error de tecleo y no un dato: se avisa en el momento, no al revisar.",
};

/** The affectations sheet's section 2.2 is printed as conditional. */
const onlyWithDeeds: QuestionApplicability = {
  whenQuestionCode: "a_tenure",
  anyOfOptionCodes: ["propietario_posee_escrituras"],
};

/**
 * The crops block of the commercial sheet, which the sheet makes conditional without asking.
 *
 * `c_crops_apply` is this product's own question (`OPERATIONAL_ADDITIONS`), so the condition it
 * controls is marked `operational` rather than printed. Unanswered leaves the block **applicable**
 * — the general rule in `isApplicable` — which is what *pendiente por determinar* means here: the
 * fields stay available and nothing is required of them.
 */
const onlyWithCrops: QuestionApplicability = {
  whenQuestionCode: "c_crops_apply",
  anyOfOptionCodes: ["si_aplica"],
};

/** *Otro:* beside the value-source checkboxes applies when that box is the one ticked. */
const onlyOtherValueSource: QuestionApplicability = {
  whenQuestionCode: "c_value_source",
  anyOfOptionCodes: ["otro"],
};

export type OfficialClarificationKind =
  | "single_choice"
  | "side_initial"
  | "side_final"
  | "conditional_detail"
  | "exclusive_none"
  | "explicit_none";

export interface ConfirmedFieldClarification extends FieldControls {
  readonly kind: OfficialClarificationKind;
  readonly expectedPrompt: string;
  readonly expectedType: QuestionType;
  readonly expectedOptionCodes: ReadonlyArray<string>;
}

const CLARIFICATION_ORIGIN =
  "Aclaración de Alexis en las capturas de WhatsApp del 11 de diciembre de 2026, confirmada " +
  "por Jorge el 14 de diciembre de 2026. Se aplica en una nueva versión, sin alterar respuestas.";

/** La tercera edición de la ficha de afectaciones, encargada el 17 de diciembre de 2026. */
const CLARIFICATION_ORIGIN_V3 =
  "Orden de coordinación del 17 de diciembre de 2026 sobre la ficha definitiva de afectaciones. " +
  "Se aplica en una nueva versión, sin alterar respuestas ya entregadas.";

const sideClarification = (side: "initial" | "final"): ConfirmedFieldClarification => ({
  kind: side === "initial" ? "side_initial" : "side_final",
  expectedPrompt: "LADO: DER/IZQ",
  expectedType: "SINGLE_CHOICE",
  expectedOptionCodes: ["der", "izq"],
  prompt: `LADO: DER/IZQ · ABS ${side === "initial" ? "I" : "F"}`,
  helpText: `Lado de la vía en la abscisa ${side === "initial" ? "inicial" : "final"}.`,
  basis: "operational",
  because: CLARIFICATION_ORIGIN,
});

const individualOrCollective: ConfirmedFieldClarification = {
  kind: "single_choice",
  expectedPrompt: "¿Uso individual o comunitario?",
  expectedType: "MULTI_CHOICE",
  expectedOptionCodes: ["individual", "colectivo"],
  type: "SINGLE_CHOICE",
  helpText: "Selecciona una sola opción: Individual o Colectivo.",
  basis: "operational",
  because: CLARIFICATION_ORIGIN,
};

/**
 * The exact identifiers in the neutral inventory delivered by the consultancy. The same table
 * adapts a fresh import and plans a correction of a copied draft. No renderer recognises a pilot
 * question by its words, and no published version is edited by this table.
 */
export const CONFIRMED_FIELD_CLARIFICATIONS: Readonly<
  Record<string, Readonly<Record<string, ConfirmedFieldClarification>>>
> = {
  levantamiento_areas_afectadas: {
    a_parcel_side_initial: sideClarification("initial"),
    a_parcel_side_final: sideClarification("final"),
    /*
     * *Ninguna* es una respuesta, no la ausencia de una.
     *
     * La ficha impresa ofrece TOTAL y PARCIAL y nada más, así que un predio que no resulta
     * afectado se quedaba sin casilla y el técnico lo dejaba en blanco — y en blanco es
     * exactamente lo mismo que *todavía no se ha preguntado*. Con la tercera opción, *no hay
     * afectación* se puede decir y se puede contar.
     *
     * Es `SINGLE_CHOICE`, así que no hace falta exclusividad: elegir *Ninguna* descarta las otras
     * dos por construcción. Y no se marca por defecto ni vacía ningún otro campo: un croquis, unas
     * coordenadas o unas observaciones ya escritas siguen donde estaban, porque quien respondió
     * *Ninguna* puede estar diciendo que la afectación que se midió antes ya no procede, no que lo
     * medido nunca ocurrió.
     */
    a_impact_type: {
      kind: "explicit_none",
      expectedPrompt: "TIPO DE AFECTACIÓN",
      expectedType: "SINGLE_CHOICE",
      expectedOptionCodes: ["o_1_total", "o_2_parcial"],
      helpText:
        "Selecciona una sola opción. Si el predio no resulta afectado, selecciona Ninguna: es una " +
        "respuesta y no un campo sin llenar.",
      additionalOptions: [{ code: "ninguna", label: "Ninguna" }],
      basis: "operational",
      because: CLARIFICATION_ORIGIN_V3,
    },
  },
  precio_comercial_predios: {
    c_parcel_side_initial: sideClarification("initial"),
    c_parcel_side_final: sideClarification("final"),
  },
  servicios_ecosistemicos: {
    eco_provision_1_4: individualOrCollective,
    eco_provision_2_4: individualOrCollective,
    eco_provision_3_4: individualOrCollective,
    eco_provision_4_4: individualOrCollective,
    eco_changes_detail: {
      kind: "conditional_detail",
      expectedPrompt: "¿Cuáles?",
      expectedType: "SHORT_TEXT",
      expectedOptionCodes: [],
      helpText:
        "Responde sólo si percibiste cambios. Si eliges No, este campo queda deshabilitado.",
      appliesWhen: {
        whenQuestionCode: "eco_changes",
        anyOfOptionCodes: ["si"],
        disableWhenNotApplicable: true,
      },
      basis: "operational",
      because: CLARIFICATION_ORIGIN,
    },
    eco_impacts: {
      kind: "exclusive_none",
      expectedPrompt:
        "2. ¿Qué impactos cree que puede generar el proyecto vial en estos servicios?",
      expectedType: "MULTI_CHOICE",
      expectedOptionCodes: ["positivos", "negativos"],
      helpText:
        "Puedes seleccionar Positivos y Negativos. Si no esperas impactos, selecciona Ninguna.",
      additionalOptions: [{ code: "ninguna", label: "Ninguna" }],
      constraints: { exclusiveOptionCodes: ["ninguna"] },
      basis: "operational",
      because: CLARIFICATION_ORIGIN,
    },
  },
};

export const OFFICIAL_SURVEY_CONTROLS: Record<string, Record<string, FieldControls>> = {
  affected_areas_land_acquisition: {
    ...CONFIRMED_FIELD_CLARIFICATIONS["levantamiento_areas_afectadas"],
    a_date: notInTheFuture,

    a_owner_id: identifier("«Conservar como texto, no como número; no perder ceros iniciales.»"),
    a_owner_phone: phone("«Conservar como texto.»"),
    a_interviewee_id: identifier(
      "«Conservar como texto, no como número; no perder ceros iniciales.»",
    ),
    a_interviewee_phone: phone("«Conservar como texto.»"),

    /*
     * The three levels the state publishes, in the order the sheet prints them. A canton is
     * narrowed by the province above it and a parish by the canton, which is what makes
     * *«asdasd»* — what the November test typed into all three — impossible to send.
     */
    a_parcel_province: {
      catalog: { kind: "ec_province", parentQuestionCode: null },
      basis: "product",
      because:
        "PROVINCIA es una de las 24 provincias del Estado. La hoja no imprime la lista porque " +
        "quien la llena a mano ya la sabe; una pantalla que acepta cualquier texto, no.",
    },
    a_parcel_canton: {
      catalog: { kind: "ec_canton", parentQuestionCode: "a_parcel_province" },
      basis: "product",
      because: "CANTÓN pertenece a la provincia anterior; el catálogo del Estado lo dice.",
    },
    a_parcel_parish: {
      catalog: { kind: "ec_parish", parentQuestionCode: "a_parcel_canton" },
      basis: "product",
      because: "PARROQUIA pertenece al cantón anterior; el catálogo del Estado lo dice.",
    },
    a_parcel_sector: {
      basis: "pending",
      because:
        "SECTOR no tiene catálogo verificable. Queda como texto hasta que Visión Ambiental " +
        "entregue la lista de sectores del proyecto, si decide cerrarla.",
    },

    a_parcel_chainage_initial: {
      constraints: { format: "chainage" },
      basis: "printed",
      because:
        "«No hay formato ni unidad exigidos en la etiqueta; conservar la notación de abscisa y " +
        "no convertirla a un número desnudo.»",
    },
    a_parcel_chainage_final: {
      constraints: { format: "chainage" },
      basis: "printed",
      because:
        "«No hay formato ni unidad exigidos en la etiqueta; conservar la notación de abscisa y " +
        "no convertirla a un número desnudo.»",
    },

    a_registry_date: { ...notInTheFuture, appliesWhen: onlyWithDeeds },
    a_registry_area: {
      constraints: { unit: "m²", minNumber: 0 },
      basis: "printed",
      because: "«ÁREA TOTAL (m²)», y una superficie no es negativa.",
      appliesWhen: onlyWithDeeds,
    },
    a_lien: {
      appliesWhen: onlyWithDeeds,
      basis: "printed",
      because: "«2.2 INFORMACIÓN REGISTRAL DE LA PROPIEDAD (SOLO SI TIENE ESCRITURAS)»",
    },

    a_land_measure: {
      constraints: { unit: "m²", minNumber: 0 },
      basis: "printed",
      because: "La fila imprime TERRENO (m²).",
    },
    a_road_measure: {
      constraints: { unit: "m", minNumber: 0 },
      basis: "printed",
      because: "La fila imprime CAMINO (m).",
    },

    a_6_date: notInTheFuture,
  },

  /*
   * The socioeconomic survey (`Formato_encuesta.pdf`, seven pages, fifteen sections).
   *
   * Everything here is either a format the printed label itself states — an identity number, a
   * telephone — or a product decision about a blank the paper leaves open, and each says which.
   * Nothing adds an option the sheet does not print, and nothing makes a question conditional
   * that the sheet does not make conditional: where the paper writes *«en caso la respuesta sea
   * afirmativa»* or *«Si selecciono indígena»*, the condition is printed and is applied; where it
   * only leaves a blank beside a SI/NO, the blank stays available whatever was answered.
   */
  socioeconomic_household_survey: {
    s_date: notInTheFuture,
    s_informant_id: identifier(
      "«Número de cedula del Informante»: un identificador con ceros iniciales, nunca un número.",
    ),
    s_phone: phone("Un teléfono se conserva como texto."),

    /*
     * The canton comes from the state's catalogue; the parish cannot.
     *
     * The sheet prints *«Barrio…Parroquia… Cantón:…»* in that order, and the catalogue reads a
     * parish **under** its canton — a dependent selector whose parent the sheet asks later is
     * refused at publication, and rightly so. Closing the parish would mean reordering the
     * printed line. The canton is closed, from the national list, because the sheet prints no
     * province to narrow it by.
     */
    s_canton: {
      catalog: { kind: "ec_canton", parentQuestionCode: null },
      basis: "product",
      because:
        "CANTÓN es uno de los cantones del Estado. La hoja no imprime la provincia, así que la " +
        "lista no se estrecha; aun así es una lista y no un texto libre.",
    },
    s_parish: {
      basis: "pending",
      because:
        "PARROQUIA queda como texto: la hoja la pide antes que el cantón y el catálogo oficial " +
        "lee una parroquia bajo su cantón. Cerrarla exigiría invertir el orden impreso, que no " +
        "es una decisión de este producto.",
    },
    s_neighbourhood: {
      basis: "pending",
      because:
        "BARRIO no tiene catálogo verificable, igual que SECTOR en la ficha de afectaciones.",
    },
    s_coordinates: {
      basis: "pending",
      because:
        "La hoja imprime un solo espacio para el par de coordenadas, sin orden ni sistema de " +
        "referencia. Separarlo en dos números exigía decidir cuál va primero, que es un dato " +
        "de la consultora y no del producto. El 18 de diciembre de 2026 la coordinación lo " +
        "decidió — X y luego Y — y `planCoordinateSplit` escribe esa decisión en la versión " +
        "siguiente. Lo que sigue sin declararse, y por tanto sin inventarse, es el sistema de " +
        "referencia, la zona, el datum y la unidad.",
    },
    /*
     * Vivienda **o** comercio **o** las dos.
     *
     * La hoja imprime dos casillas y el producto las leyó como una elección única, que obliga a
     * quien vive encima de su tienda a tachar la mitad de la verdad. La coordinación pidió el 18 de
     * diciembre de 2026 poder marcar una o las dos. No se añade una opción «Ambas»: eso sería un
     * tercer código para un hecho que ya cabe en los dos que hay, y rompería cualquier recuento que
     * se haya hecho antes contando «vivienda».
     */
    s_stay_reason: {
      type: "MULTI_CHOICE",
      helpText: "Puedes seleccionar una o ambas opciones.",
      basis: "operational",
      because:
        "Las dos razones no se excluyen: una vivienda con local en la planta baja es las dos " +
        "cosas. Los dos códigos impresos se conservan y la obligación no cambia.",
    },

    /*
     * La cuarta casilla de PARTICIPACIÓN · Otros.
     *
     * La fila imprime padre, madre e hijos/hijas, y en campo apareció repetidamente quien no es
     * ninguno de los tres — un abuelo, una nieta, un yerno. Sin una cuarta casilla esa respuesta se
     * perdía o se forzaba dentro de «hijos/hijas», que es una afirmación falsa sobre un hogar.
     */
    s_income_part_otros: {
      additionalOptions: [{ code: "otras", label: "Otras" }],
      basis: "operational",
      because:
        "Padre, madre e hijos/hijas no agotan quién aporta en un hogar. «Otras» es combinable " +
        "con las tres y su detalle se pide aparte, en `s_income_part_otros_detail`.",
    },

    s_altitude: {
      constraints: { unit: "m s. n. m.", minNumber: 0 },
      basis: "product",
      because:
        "La hoja no imprime la unidad de «Altitud». Metros sobre el nivel del mar es la única " +
        "lectura compatible con el resto de la ficha; se enuncia en pantalla en lugar de " +
        "suponerse al revisar.",
    },

    /* Counts of people. Whole, and never negative. */
    s_household_size: { constraints: { minNumber: 0 }, basis: "product", because: COUNT_OF_PEOPLE },
    s_people_under_12: {
      constraints: { minNumber: 0 },
      basis: "product",
      because: COUNT_OF_PEOPLE,
    },
    s_people_12_17: { constraints: { minNumber: 0 }, basis: "product", because: COUNT_OF_PEOPLE },
    s_people_18_64: { constraints: { minNumber: 0 }, basis: "product", because: COUNT_OF_PEOPLE },
    s_people_over_65: { constraints: { minNumber: 0 }, basis: "product", because: COUNT_OF_PEOPLE },
    s_age: {
      constraints: { minNumber: 0, maxNumber: 120 },
      basis: "product",
      because:
        "La hoja imprime un recuadro para la edad y ningún límite. Un número fuera de 0 a 120 " +
        "es un error de tecleo y se avisa en el momento.",
    },
    s_elderly_self_age: {
      constraints: { minNumber: 0, maxNumber: 120 },
      basis: "product",
      because: "Mismo criterio que «Edad» del perfil demográfico.",
    },
    s_parcel_size: {
      constraints: { minNumber: 0 },
      basis: "pending",
      because:
        "«¿Qué dimensión tiene su predio?» no trae unidad impresa. Queda sin unidad declarada " +
        "hasta que Visión Ambiental diga si son metros cuadrados o hectáreas; poner una sería " +
        "inventarla.",
    },
    s_transport_cost: {
      constraints: { minNumber: 0 },
      basis: "printed",
      because: "«Costo:» de la fila «Transporte público».",
    },

    /*
     * The six expenses, which the sheet asks to rank *«del 1 al 5»* over six printed items.
     *
     * The range is the sheet's own and is applied as it is printed. That six items are ranked on
     * a scale of five is a finding to report, not a defect to repair: the sheet is quoted in the
     * help text and nothing here reconciles it.
     */
    ...Object.fromEntries(
      [
        "s_expense_rank_food",
        "s_expense_rank_housing",
        "s_expense_rank_clothing",
        "s_expense_rank_education",
        "s_expense_rank_transport",
        "s_expense_rank_medicine",
      ].map((code) => [
        code,
        {
          constraints: { minNumber: 1, maxNumber: 5 },
          basis: "printed" as const,
          because: "«poner del 1 al 5 según su calificación»",
        },
      ]),
    ),

    /* The conditions the sheet prints, and only those. */
    s_single_head_sex: {
      appliesWhen: { whenQuestionCode: "s_single_head", anyOfOptionCodes: ["si"] },
      basis: "printed",
      because: "«en caso la respuesta sea afirmativa indicar si es mujer u hombre»",
    },
    s_ethnic_group: {
      appliesWhen: { whenQuestionCode: "s_ethnicity", anyOfOptionCodes: ["indigena"] },
      basis: "printed",
      because: "«Si selecciono indígena, a que grupo étnico pertenece?»",
    },
    s_knows_programme_detail: {
      appliesWhen: { whenQuestionCode: "s_knows_programme", anyOfOptionCodes: ["si"] },
      basis: "printed",
      because: "«Si su respuesta es SI, detalle brevemente ¿Qué y por qué conoce?»",
    },
    s_affected_area_specify: {
      appliesWhen: { whenQuestionCode: "s_affected_area", anyOfOptionCodes: ["especifique"] },
      basis: "printed",
      because: "«Especifique ( )» es una de las casillas impresas de esa misma fila.",
    },
  },

  commercial_value_affected_parcels: {
    ...CONFIRMED_FIELD_CLARIFICATIONS["precio_comercial_predios"],
    c_date: notInTheFuture,
    c_7_date: notInTheFuture,
    c_owner_id: identifier("La ficha pide C. I./RUC, que es un identificador con ceros iniciales."),
    c_owner_phone: phone("Un teléfono se conserva como texto."),
    c_parcel_province: {
      catalog: { kind: "ec_province", parentQuestionCode: null },
      basis: "product",
      because: "Mismo criterio que la ficha de afectaciones.",
    },
    c_parcel_canton: {
      catalog: { kind: "ec_canton", parentQuestionCode: "c_parcel_province" },
      basis: "product",
      because: "Mismo criterio que la ficha de afectaciones.",
    },
    c_parcel_parish: {
      catalog: { kind: "ec_parish", parentQuestionCode: "c_parcel_canton" },
      basis: "product",
      because: "Mismo criterio que la ficha de afectaciones.",
    },
    c_land_area: {
      constraints: { unit: "m²", minNumber: 0 },
      basis: "printed",
      because: "«ÁREA DEL TERRENO (EN m²)»",
    },
    c_fence_area: {
      constraints: { unit: "m", minNumber: 0 },
      basis: "printed",
      because: "«ÁREA CERRAMIENTO (m)» — la hoja imprime metros, no metros cuadrados.",
    },
    c_price_per_m2: {
      constraints: { minNumber: 0 },
      basis: "printed",
      because:
        "«PRECIO POR m² estimado». La hoja no imprime moneda, así que no se impone ninguna; " +
        "sólo que un precio no es negativo.",
    },
    c_house_age: {
      type: "INTEGER",
      constraints: { minNumber: 0, maxNumber: 300 },
      basis: "product",
      because:
        "«AÑOS ANTIGÜEDAD» es un conteo de años. El máximo es un tope de teclado, no una " +
        "afirmación sobre la edad de las casas del corredor.",
    },
    c_crop_type: {
      appliesWhen: onlyWithCrops,
      basis: "operational",
      because:
        "«CULTIVOS (SI APLICA)» — la condición está impresa; la pregunta que la decide la añade " +
        "este producto (c_crops_apply).",
    },
    c_crop_age: {
      type: "INTEGER",
      constraints: { minNumber: 0, maxNumber: 300 },
      appliesWhen: onlyWithCrops,
      basis: "product",
      because: "«EDAD DEL CULTIVO (AÑOS)» es un conteo de años.",
    },
    c_crop_area: {
      appliesWhen: onlyWithCrops,
      basis: "operational",
      because:
        "«CULTIVOS (SI APLICA)». La hoja no imprime unidad para este campo y no se impone " +
        "ninguna.",
    },
    c_value_source_other: {
      appliesWhen: onlyOtherValueSource,
      basis: "printed",
      because:
        "«Otro:» es el texto junto a la casilla «Otro» de «Fuente del valor»: aplica cuando esa " +
        "casilla está marcada y no antes.",
    },
    c_other_age: {
      type: "INTEGER",
      constraints: { minNumber: 0, maxNumber: 300 },
      basis: "product",
      because: "«AÑOS ANTIGÜEDAD» es un conteo de años.",
    },
  },

  ecosystem_services: {
    ...CONFIRMED_FIELD_CLARIFICATIONS["servicios_ecosistemicos"],
    eco_date: notInTheFuture,
    eco_age: {
      type: "INTEGER",
      constraints: { minNumber: 0, maxNumber: 120 },
      basis: "product",
      because:
        "«Edad» de una persona entrevistada. El rango es el de una vida humana; la hoja no lo " +
        "imprime porque nadie escribe 300 a mano.",
    },
    /*
     * `eco_location` is not listed here because it no longer exists as a question: the single
     * printed blank «Provincia – Cantón – Parroquia» became the three selectors declared in
     * `SPLIT_FIELDS`, which is where its reasoning lives.
     */
    eco_community: {
      constraints: { maxLength: 120 },
      basis: "operational",
      because:
        "«Comunidad» es la unidad de trabajo de esta ficha y sigue siendo texto: Visión Ambiental " +
        "aprobó mantenerlo así en los instrumentos actuales. Se valida como texto — se exige, se " +
        "limita su longitud y un espacio en blanco no cuenta como respuesta. Queda abierto si " +
        "alguna vez se entrega una lista cerrada de comunidades del proyecto.",
    },
  },
};

/** Every control this overlay declares, flattened for the matrix the report carries. */
export function declaredControls(): ReadonlyArray<{
  readonly document: string;
  readonly field: string;
  readonly controls: FieldControls;
}> {
  return Object.entries(OFFICIAL_SURVEY_CONTROLS).flatMap(([document, fields]) =>
    Object.entries(fields).map(([field, controls]) => ({ document, field, controls })),
  );
}

/* ---------------------------------------------------------------------------------------------
 * Operating rules proposed for the December 2026 staging trial — ours, not the consultancy's
 * ------------------------------------------------------------------------------------------ */

/**
 * The origin every rule below carries, so a reader can tell it from a transcription.
 *
 * Quoted once rather than repeated per entry, because it is the same instruction throughout and
 * paraphrasing it twenty times would let the paraphrases drift apart.
 */
export const OPERATIONAL_RULE_ORIGIN =
  "Regla operativa propuesta por el equipo de desarrollo para la prueba en staging de diciembre " +
  "de 2026, pendiente de confirmación por Visión Ambiental. No es una exigencia de la hoja " +
  "entregada, que no marca ningún campo como obligatorio.";

/**
 * What a new capture must carry before it can be sent, per instrument.
 *
 * Read the shape of each list rather than its length. Each one is *date + identification of the
 * unit of work + a valid territorial location*, and then whatever makes that particular sheet say
 * something: for the commercial sheet the price and the source of the price, which is the sheet's
 * entire purpose; for the other two, at least one answer from the evaluation itself
 * (`EVALUATION_QUESTIONS`), because every field above can be satisfied from what the assignment
 * already told the technician.
 *
 * `project`, `instrument`, `version`, `responsible` and the unit of work are **not** here: the
 * product knows all five from the assignment the capture opens against, and asking a technician to
 * retype what the server already holds is how the November sheet came to carry *«asdasd»*.
 */
export const REQUIRED_FOR_OPERATION: Record<string, ReadonlyArray<string>> = {
  affected_areas_land_acquisition: [
    "a_date",
    "a_parcel_parcel_number",
    "a_parcel_province",
    "a_parcel_canton",
    "a_parcel_parish",
  ],
  /*
   * Two names, and that is the whole minimum.
   *
   * Every other sheet's list is *date + the unit of work + a valid territorial location*, and
   * this one has no unit of its own to name: the household is the parcel the assignment already
   * opened against, and the sheet prints no parcel number to retype. What is left is the date and
   * the canton, which is the only territorial field here the product can check at all (the parish
   * and the barrio are text, §3 of the controls above). Nothing from the interview itself is
   * required, because a household may decline any part of it and a half-answered survey is still
   * what happened.
   */
  /*
   * `s_income_part_otros_detail` se exige, y la aplicabilidad decide cuándo.
   *
   * Una pregunta que este producto añade no se exige por regla general, porque el papel no la
   * imprime y exigir lo que nadie firmó inventa una obligación. Ésta es la excepción y tiene
   * motivo: marcar «Otras» sin decir quién no registra nada, así que o se dice o no se marca.
   * Mientras la casilla no esté marcada la pregunta **no aplica** y no exige nada — ni en pantalla,
   * ni al guardar un borrador, ni al enviar.
   */
  socioeconomic_household_survey: ["s_date", "s_canton", "s_income_part_otros_detail"],
  commercial_value_affected_parcels: [
    "c_date",
    "c_parcel_parcel_number",
    "c_parcel_province",
    "c_parcel_canton",
    "c_parcel_parish",
    "c_price_per_m2",
    "c_value_source",
    /*
     * Required, and only reachable when *Otro* is ticked: `appliesWhen` below makes it
     * inapplicable otherwise, and the review never asks for an answer to a question that does not
     * apply. So this is "obligatorio cuando se elija «Otro»" in the one place both halves live.
     */
    "c_value_source_other",
  ],
  ecosystem_services: [
    "eco_date",
    "eco_community",
    "eco_location_province",
    "eco_location_canton",
    "eco_location_parish",
  ],
};

/**
 * Which questions are the sheet's own findings, as opposed to its header or its identification.
 *
 * Declared by section, in the sheet's own numbering, and expanded to field identifiers by the
 * importer — which fails if a pattern matches nothing, so a renamed field cannot quietly empty the
 * set. An entry is either an exact identifier or a prefix ending in `*`.
 *
 * **Afectaciones**: 2.1 tenencia, 2.2 registral, 2.3 actividad económica, 2.5 linderos y
 * coordenadas, 3 tipo de afectación, 4 afectaciones del terreno. Left out on purpose: the header,
 * 1.1 and 1.2 (who the owner and the interviewee are), 2.- (where the parcel is — identification,
 * and already required above), 5 comentarios and 6 firmas. A free comment is not a finding about
 * the parcel, and a sheet whose only content is a comment has recorded no observation.
 *
 * **Servicios ecosistémicos**: A provisión, B regulación, C culturales, D percepción. Left out:
 * the identification block and the signatures.
 *
 * **Precio comercial** declares no set at all, deliberately: its evaluation *is* the price and the
 * source of the price, and both are in the required list, so a second rule saying "something must
 * be evaluated" would have nothing left to add.
 */
export const EVALUATION_QUESTIONS: Record<string, ReadonlyArray<string>> = {
  affected_areas_land_acquisition: [
    "a_tenure",
    "a_registry_date",
    "a_registry_area",
    "a_lien",
    "a_economic_activity",
    "a_boundary_*",
    "a_vertex_*",
    "a_impact_type",
    "a_impact_notes",
    "a_land_*",
    "a_road_*",
    "a_fence_*",
    "a_house_*",
    "a_trees_*",
    "a_crops_*",
    "a_other_*",
  ],
  /*
   * The survey itself, which is everything after the identification block.
   *
   * It is a wide set on purpose: fifteen sections, and a household that answers any one of them
   * has been interviewed. The identification block (§1), the demographic profile (§3) and the
   * signatures are outside it, because each can be filled from what the technician already knows
   * on arriving.
   */
  socioeconomic_household_survey: [
    "s_education",
    "s_household_size",
    "s_family_type",
    "s_single_head*",
    "s_people_*",
    "s_work_activity*",
    "s_income_part_*",
    "s_household_income*",
    "s_expense_*",
    "s_wall_material*",
    "s_roof_material*",
    "s_housing_legal*",
    "s_services_*",
    "s_sewerage",
    "s_phone_service",
    "s_internet",
    "s_public_transport",
    "s_transport_*",
    "s_waste",
    "s_property_use*",
    "s_disability_*",
    "s_illness_*",
    "s_malnutrition*",
    "s_pregnant*",
    "s_tenure",
    "s_parcel_size",
    "s_affected_*",
    "s_infrastructure_*",
    "s_frontage_*",
    "s_cover_*",
    "s_religion*",
    "s_native_language",
    "s_heritage_*",
    "s_refugee_*",
    "s_elderly_*",
    "s_political_*",
    "s_resource_*",
    "s_knows_programme*",
    "s_influence*",
    "s_conflicts_known",
    "s_payment_agreement",
    "s_concerns",
    "s_gender_equal_opportunities",
    "s_gender_why",
    "s_gender_changes",
  ],
  ecosystem_services: [
    "eco_provision_*",
    "eco_regulation_*",
    "eco_cultural_*",
    "eco_changes",
    "eco_changes_detail",
    "eco_impacts",
    "eco_impacts_detail",
    "eco_measures",
  ],
};

/**
 * One printed field that becomes more than one control, and the correspondence written down.
 *
 * The ecosystem-services sheet prints **one** blank headed *«Provincia – Cantón – Parroquia»*. A
 * person filling it by hand writes three names on one line; a screen that offers one text box gets
 * *asdasd*, which is exactly what the November test produced in the other sheet's three separate
 * boxes. So the one blank becomes the three dependent selectors the state's catalogue supports,
 * and each one quotes the printed heading it comes from so the correspondence is on screen rather
 * than in a changelog.
 *
 * Answers already given to the single field are **not** migrated or reinterpreted: they live under
 * the version they were asked in, which is immutable, and are read there (ADR-006, ADR-037).
 */
export const SPLIT_FIELDS: Record<string, Record<string, ReadonlyArray<AddedQuestion>>> = {
  socioeconomic_household_survey: {
    /*
     * Un solo espacio impreso para el par de coordenadas, y dos números en pantalla.
     *
     * Lo que el campo único producía era un texto libre en el que cabía «758123,45 / -9512345,25»,
     * «758123.45  9512345.25» o «ver croquis», y nada de eso se puede exportar como dos columnas ni
     * comparar con una abscisa. La coordinación decidió el 18 de diciembre de 2026 el único dato que
     * el producto no podía poner: **X primero y luego Y**.
     *
     * Lo que sigue sin declararse sigue sin inventarse: no hay sistema de referencia, ni zona UTM,
     * ni datum, ni unidad. Por eso `unit` queda nulo y la ayuda del campo único desaparece — decía
     * por qué había un solo espacio, y ya no lo hay.
     *
     * Las dos se declaran **pareja**: una abscisa sin ordenada no es media posición, es ninguna.
     * `required` sigue siendo el del campo impreso (opcional), así que las dos pueden quedar
     * vacías; lo que no puede quedar es una sola.
     */
    s_coordinates: [
      {
        code: "s_coordinates_x",
        type: "DECIMAL",
        prompt: "Coordenada X",
        helpText: null,
        sensitivity: "PERSONAL",
        constraints: { unit: null, pairedWithQuestionCode: "s_coordinates_y" },
        because:
          "Primera mitad del par que la hoja imprime en un solo espacio. El orden X–Y lo decidió " +
          "la coordinación el 18 de diciembre de 2026.",
      },
      {
        code: "s_coordinates_y",
        type: "DECIMAL",
        prompt: "Coordenada Y",
        helpText: null,
        sensitivity: "PERSONAL",
        constraints: { unit: null, pairedWithQuestionCode: "s_coordinates_x" },
        because:
          "Segunda mitad del mismo par. Se responde con la X o no se responde: una sola no " +
          "localiza nada.",
      },
    ],
  },
  ecosystem_services: {
    eco_location: [
      {
        code: "eco_location_province",
        type: "SHORT_TEXT",
        prompt: "Provincia",
        helpText:
          "La hoja imprime un solo espacio, «Provincia – Cantón – Parroquia». Aquí se pide en " +
          "tres selectores del catálogo oficial del Estado; el dato registrado es el mismo.",
        section: "INFORMACIÓN GENERAL / Datos de identificación",
        catalog: { kind: "ec_province", parentQuestionCode: null },
        because: "Primer nivel de la línea «Provincia – Cantón – Parroquia» de la hoja.",
      },
      {
        code: "eco_location_canton",
        type: "SHORT_TEXT",
        prompt: "Cantón",
        helpText: "Segundo nivel de la línea «Provincia – Cantón – Parroquia» de la hoja.",
        section: "INFORMACIÓN GENERAL / Datos de identificación",
        catalog: { kind: "ec_canton", parentQuestionCode: "eco_location_province" },
        because: "Segundo nivel de la línea «Provincia – Cantón – Parroquia» de la hoja.",
      },
      {
        code: "eco_location_parish",
        type: "SHORT_TEXT",
        prompt: "Parroquia",
        helpText: "Tercer nivel de la línea «Provincia – Cantón – Parroquia» de la hoja.",
        section: "INFORMACIÓN GENERAL / Datos de identificación",
        catalog: { kind: "ec_parish", parentQuestionCode: "eco_location_canton" },
        because: "Tercer nivel de la línea «Provincia – Cantón – Parroquia» de la hoja.",
      },
    ],
  },
};

/**
 * Questions this product adds, placed immediately before a printed field.
 *
 * Only one, and it exists because the sheet asks a question of itself and never writes it down.
 */
export const OPERATIONAL_ADDITIONS: Record<
  string,
  ReadonlyArray<{ readonly before: string; readonly question: AddedQuestion }>
> = {
  socioeconomic_household_survey: [
    {
      before: "s_household_income",
      question: {
        code: "s_income_part_otros_detail",
        type: "SHORT_TEXT",
        prompt: "Otras (especifique)",
        helpText:
          "Se habilita al marcar «Otras» en la fila anterior. Mientras no esté marcada no " +
          "aplica, no se pide y no impide enviar la ficha.",
        /* Bajo el mismo encabezado que la fila que lo activa: un apartado agrupa un tramo seguido. */
        section: "PARTICIPACIÓN · Otros",
        appliesWhen: {
          whenQuestionCode: "s_income_part_otros",
          anyOfOptionCodes: ["otras"],
          disableWhenNotApplicable: true,
        },
        constraints: { maxLength: 120 },
        /*
         * Quién más aporta en un hogar, en las palabras de quien contesta. No es el «Otros
         * (especifique)» de otra sección y no se reutiliza ninguno: este cuelga de esta fila.
         */
        because:
          "Marcar «Otras» sin poder decir quién no registra nada. El texto es libre y se exige " +
          "sólo mientras la casilla esté marcada.",
      },
    },
  ],
  commercial_value_affected_parcels: [
    {
      before: "c_crop_type",
      question: {
        code: "c_crops_apply",
        type: "SINGLE_CHOICE",
        prompt: "CULTIVOS (SI APLICA): ¿este apartado aplica al predio?",
        helpText:
          "La hoja imprime «CULTIVOS (SI APLICA)» y no imprime la pregunta que lo decide. Esta " +
          "pregunta es una adaptación operativa, no una transcripción. Mientras no se responda, " +
          "el apartado queda pendiente por determinar y sus campos siguen disponibles.",
        /*
         * Under the sheet's own *CULTIVOS (SI APLICA)* heading, and not under its parent.
         *
         * A heading groups a contiguous run of questions — the rule the authoring surface enforces
         * since ADR-037 — and section 5 has already run and been interrupted by *QUE INCLUYE LA
         * PROPIEDAD* and *CASA* by the time this question arrives. Putting it back under the
         * parent made section 5 appear twice, which the product refuses rather than reorders.
         * Under the crops heading it is also where a reader expects it: the heading, the question
         * that says whether the block applies, and then the block.
         */
        section: "5. PRECIO COMERCIAL ESTIMADO · CULTIVOS (SI APLICA)",
        options: [
          { code: "si_aplica", label: "Sí, el predio tiene cultivos" },
          { code: "no_aplica", label: "No, el predio no tiene cultivos" },
        ],
        because:
          "«El bloque es condicional en el texto, pero no hay una pregunta Sí/No anterior sobre " +
          "existencia de cultivos» — nota de implementación de la propia especificación.",
      },
    },
  ],
};
