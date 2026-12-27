import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  foreignKey,
  index,
  numeric,
  pgSchema,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { project, provenanceRecord } from "./app";
import { surveyAnswer, surveyInstance, surveyOption, surveyQuestion } from "./field";
import { parcel } from "./gis";

/**
 * Where an answer to a personal question actually lives (TD-137, ADR-056).
 *
 * ## The hole this closes
 *
 * The three official sheets ask for a name, a C. I. or RUC, a telephone number and a home address.
 * The importer marks those questions `PERSONAL`, and until this schema existed the product wrote
 * their answers into `app.survey_answer` like any other: **the mark was a label, not a
 * destination.** `SECURITY.md` §10 says those answers live in `pii` and never in the general
 * table; that was written and not implemented, and ADR-055 could only refuse to activate an
 * identifiable campaign while the destination was missing.
 *
 * ## The shape, and why the shell row stays in `app`
 *
 * An answer is **split**, not moved. `app.survey_answer` keeps the row — same id, same question,
 * same instance — with **every value column NULL**, enforced by a trigger rather than by
 * convention. The value itself is the row here.
 *
 * That split is what lets *«this household answered question 7»* stay an ordinary fact a
 * coordinator can count, a denominator can rest on and a progress figure can read, while *what
 * they answered* needs `pii.read`. Moving the row entirely would have made a personal question
 * indistinguishable from an unanswered one for everybody without that permission, which is a
 * false figure rather than a withheld one — the failure TD-045 already describes for field counts.
 *
 * ## Why not a column on `app.survey_answer`
 *
 * Because a grant cannot be written against a column the way it can against a schema. The whole
 * point is a boundary an operator, a backup, a dump and a future read-only analytics role all see:
 * `pii` is a place to refuse, and `app.survey_answer.text_value_personal` would be a convention.
 *
 * ## What is *not* here
 *
 * No respondent, no household identity, no coordinate, no photograph. This table holds the value a
 * technician typed into a question that was declared personal, and nothing else about the person.
 * Who was interviewed is still not a concept this product stores (SECURITY.md §10b).
 */
export const pii = pgSchema("pii");

export const surveyAnswerPersonalValue = pii.table(
  "survey_answer_value",
  {
    /** The same id as the shell row in `app.survey_answer`. One answer, one value. */
    answerId: uuid("answer_id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /**
     * Repeated from the shell row so this table's policy can reach `app.survey_instance` without
     * reading `app.survey_answer` first — a policy that depends on another table's policy to
     * decide who may read a *value* is a policy that fails open the day the other one is widened.
     */
    instanceId: uuid("instance_id").notNull(),
    /** Repeated for the same reason, and because the sensitivity that sent the value here is the
     * question's. A query that needs to know *which* personal question this answers should not
     * have to join through the table that deliberately holds nothing. */
    questionId: uuid("question_id").notNull(),
    textValue: text("text_value"),
    numberValue: numeric("number_value", { precision: 18, scale: 6 }),
    booleanValue: boolean("boolean_value"),
    dateValue: date("date_value"),
    optionId: uuid("option_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("survey_answer_value_tenant_id_answer_id_key").on(t.tenantId, t.answerId),
    /**
     * `cascade` is the point: a draft save replaces the whole answer set, and a personal value
     * whose shell row is gone would be an orphan nobody can reach, in the one table where an
     * unreachable row is worst. The delete in `app` carries the value with it.
     */
    foreignKey({
      name: "survey_answer_value_answer_fk",
      columns: [t.tenantId, t.answerId],
      foreignColumns: [surveyAnswer.tenantId, surveyAnswer.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_answer_value_instance_fk",
      columns: [t.tenantId, t.instanceId],
      foreignColumns: [surveyInstance.tenantId, surveyInstance.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "survey_answer_value_question_fk",
      columns: [t.tenantId, t.questionId],
      foreignColumns: [surveyQuestion.tenantId, surveyQuestion.id],
    }),
    foreignKey({
      name: "survey_answer_value_option_fk",
      columns: [t.tenantId, t.optionId],
      foreignColumns: [surveyOption.tenantId, surveyOption.id],
    }),
    foreignKey({
      name: "survey_answer_value_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
  ],
);

/**
 * Lo que la cartografía dice sobre a quién corresponde un predio (ADR-062).
 *
 * ## Por qué está aquí y no en `app.parcel`
 *
 * El campo `propietari` de la entrega trae el nombre de una persona identificable. `SECURITY.md`
 * §10 ya dice dónde viven esos, y la consecuencia práctica es la que importa: `app.parcel` no gana
 * ninguna columna, así que **ninguna consulta escrita para el mapa, el tablero o un recuento puede
 * devolverlo por accidente**. Esconderlo en `sector`, en una nota o en un identificador de negocio
 * habría sido exactamente eso.
 *
 * ## Es una referencia, nunca un informante
 *
 * La entrega afirma un nombre; el campo lo confirma. Se muestra siempre como *«Propietario según
 * cartografía — pendiente de confirmar»*, y no rellena por sí solo ningún informante, ningún
 * consentimiento y ninguna respuesta.
 *
 * ## Dos estados, distinguibles por un nulo
 *
 * Se adelanta **antes** de que exista el predio, porque la cartografía está bloqueada por el eje y
 * esta referencia no: `parcelId` es nulo mientras no haya a qué vincular. Cuando la cartografía
 * entra, se resuelve organización + proyecto + código contra el predio real y se vincula. Repetir
 * la carga es idempotente por *(organización, proyecto, fuente, código)*; una correspondencia
 * ambigua se informa y **no** se vincula.
 */
export const parcelOwnerReference = pii.table(
  "parcel_owner_reference",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /**
     * De qué entrega salió, y su huella. Una segunda entrega **no pisa** la primera: entra como
     * otra fuente, y cuál rige lo dice `isCurrent`, nunca el orden de inserción.
     */
    sourceLabel: text("source_label").notNull(),
    sourceSha256: text("source_sha256").notNull(),
    sourceDate: date("source_date").notNull(),
    /**
     * El código auténtico de la entrega, **como texto**: `001` es `001` y nunca `1`. Es la llave
     * contra la que se resolverá el predio cuando exista.
     */
    parcelCode: text("parcel_code").notNull(),
    /** Lo que el archivo decía, literal: el vacío y el `SIN DATO` incluidos. */
    rawValue: text("raw_value").notNull(),
    /**
     * El nombre cuando la entrega trae uno utilizable, y nulo cuando no.
     *
     * `SIN DATO` **no es una persona**: queda en `rawValue` y aquí nulo, de modo que *«92 útiles y
     * 30 por confirmar»* es una consulta y no un recuento que alguien rehace a mano.
     */
    ownerReference: text("owner_reference"),
    /** Nulo mientras la cartografía no esté importada. Ése es el primero de los dos estados. */
    parcelId: uuid("parcel_id"),
    linkedAt: timestamp("linked_at", { withTimezone: true, mode: "date" }),
    /** Cuál de las fuentes rige hoy para este código. Explícito, nunca inferido. */
    isCurrent: boolean("is_current").notNull().default(true),
    provenanceId: uuid("provenance_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    /** La idempotencia de la carga: la misma fuente y el mismo código son la misma fila. */
    unique("parcel_owner_reference_source_code_key").on(
      t.tenantId,
      t.projectId,
      t.sourceLabel,
      t.parcelCode,
    ),
    /**
     * Una sola referencia vigente por código. Dos fuentes que se contradicen es un hallazgo que se
     * reporta, y el índice impide que se resuelva en silencio.
     */
    uniqueIndex("parcel_owner_reference_current_key")
      .on(t.tenantId, t.projectId, t.parcelCode)
      .where(sql`is_current`),
    index("parcel_owner_reference_parcel_idx").on(t.tenantId, t.parcelId),
    foreignKey({
      name: "parcel_owner_reference_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [project.tenantId, project.id],
    }).onDelete("cascade"),
    /**
     * Organización, **proyecto** y predio.
     *
     * Con `(tenant_id, parcel_id)` una referencia del proyecto A podía apuntar a un predio del
     * proyecto B de la misma organización sin infringir ninguna restricción: el caso de uso
     * filtraba por proyecto, pero la base no lo garantizaba, y lo que el producto promete no puede
     * descansar en que ninguna ruta se equivoque nunca.
     */
    foreignKey({
      name: "parcel_owner_reference_parcel_fk",
      columns: [t.tenantId, t.projectId, t.parcelId],
      foreignColumns: [parcel.tenantId, parcel.projectId, parcel.id],
    }),
    foreignKey({
      name: "parcel_owner_reference_provenance_fk",
      columns: [t.tenantId, t.provenanceId],
      foreignColumns: [provenanceRecord.tenantId, provenanceRecord.id],
    }),
  ],
);
