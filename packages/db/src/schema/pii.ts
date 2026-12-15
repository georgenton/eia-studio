import {
  boolean,
  date,
  foreignKey,
  numeric,
  pgSchema,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { project } from "./app";
import { surveyAnswer, surveyInstance, surveyOption, surveyQuestion } from "./field";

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
