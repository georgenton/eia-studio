import type { QuestionApplicability, QuestionCatalog, QuestionConstraints } from "@eia/domain";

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
 * Nothing here makes a question **required**. The three sheets mark no field as obligatory, so the
 * product marks none: the minimum set is a decision the consultancy takes, and until it is taken a
 * submission is refused only for what is actually wrong with what was written.
 */

export type ControlBasis = "printed" | "product" | "pending";

export interface FieldControls {
  /** Overrides the type the importer derives from the printed response kind. */
  readonly type?: "SHORT_TEXT" | "LONG_TEXT" | "INTEGER" | "DECIMAL" | "DATE";
  readonly constraints?: Partial<QuestionConstraints>;
  readonly appliesWhen?: QuestionApplicability;
  readonly catalog?: QuestionCatalog;
  readonly basis: ControlBasis;
  /** Why, in one line, quoting the sheet when the basis is `printed`. */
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

export const OFFICIAL_SURVEY_CONTROLS: Record<string, Record<string, FieldControls>> = {
  affected_areas_land_acquisition: {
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

  commercial_value_affected_parcels: {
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
    c_crop_age: {
      type: "INTEGER",
      constraints: { minNumber: 0, maxNumber: 300 },
      basis: "product",
      because: "«EDAD DEL CULTIVO (AÑOS)» es un conteo de años.",
    },
    c_other_age: {
      type: "INTEGER",
      constraints: { minNumber: 0, maxNumber: 300 },
      basis: "product",
      because: "«AÑOS ANTIGÜEDAD» es un conteo de años.",
    },
  },

  ecosystem_services: {
    eco_date: notInTheFuture,
    eco_age: {
      type: "INTEGER",
      constraints: { minNumber: 0, maxNumber: 120 },
      basis: "product",
      because:
        "«Edad» de una persona entrevistada. El rango es el de una vida humana; la hoja no lo " +
        "imprime porque nadie escribe 300 a mano.",
    },
    eco_location: {
      basis: "pending",
      because:
        "«Provincia – Cantón – Parroquia» es UN solo espacio en la hoja. Partirlo en tres " +
        "preguntas cambiaría el formulario entregado; dejarlo como texto conserva la hoja. " +
        "Decisión pendiente de Visión Ambiental.",
    },
    eco_community: {
      basis: "pending",
      because:
        "«Comunidad» no tiene catálogo verificable. Queda como texto hasta que Visión Ambiental " +
        "entregue la lista de comunidades del proyecto.",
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
