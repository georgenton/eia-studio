import { randomUUID } from "node:crypto";

import { fieldSchema } from "@eia/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  attempt,
  createProvenanceRecord,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  type TwoTenantWorld,
} from "../src/index";

/** Actual PostgreSQL CHECKs, not the TypeScript mirror that missed migration 0063's key lists. */
const db = getTestDatabase();
let world: TwoTenantWorld;
const templateId = randomUUID();
const versionId = randomUUID();
let ordinal = 0;

beforeAll(async () => {
  await resetDatabase(db.migrator);
  world = await seedTwoTenantWorld(db.migrator);
  const provenance = await createProvenanceRecord(db.migrator, {
    tenantId: world.tenantA.id,
    projectId: world.projectX.id,
  });
  await db.migrator.insert(fieldSchema.surveyTemplate).values({
    id: templateId,
    tenantId: world.tenantA.id,
    projectId: world.projectX.id,
    key: "question_rules",
    name: "Question rules test",
  });
  await db.migrator.insert(fieldSchema.surveyVersion).values({
    id: versionId,
    tenantId: world.tenantA.id,
    projectId: world.projectX.id,
    templateId,
    versionLabel: "v1",
    status: "DRAFT",
    provenanceId: provenance.id,
  });
});
afterAll(() => db.close());

async function insertQuestion(input: { constraints?: unknown; appliesWhen?: unknown }) {
  ordinal += 1;
  // Undefined is SQL NULL; explicit null is the JSON null value, a different shape.
  const constraints = input.constraints === undefined ? null : JSON.stringify(input.constraints);
  const appliesWhen = input.appliesWhen === undefined ? null : JSON.stringify(input.appliesWhen);
  return db.migrator.execute(sql`
    insert into app.survey_question
      (id, tenant_id, project_id, version_id, code, ordinal, type, prompt, constraints, applies_when)
    values (${randomUUID()}, ${world.tenantA.id}, ${world.projectX.id}, ${versionId},
      ${`question_${ordinal}`}, ${ordinal}, 'MULTI_CHOICE', 'Question controls',
      ${constraints}::jsonb, ${appliesWhen}::jsonb)
    returning constraints, applies_when
  `);
}

const condition = { whenQuestionCode: "has_changed", anyOfOptionCodes: ["yes"] };

describe("0080 · question control CHECKs accept old and new contracts", () => {
  it("keeps SQL NULL unchanged", async () => {
    const result = await insertQuestion({});
    expect(result.rows[0]).toEqual({ constraints: null, applies_when: null });
  });

  it.each([
    {},
    { format: "plain", maxLength: 300 },
    { exclusiveOptionCodes: [] },
    { exclusiveOptionCodes: ["none"] },
    { format: "plain", exclusiveOptionCodes: ["none", "unknown"] },
  ])("preserves the constraints object %j", async (constraints) => {
    const result = await insertQuestion({ constraints });
    expect(result.rows[0]?.constraints).toEqual(constraints);
  });

  it.each([
    condition,
    { ...condition, disableWhenNotApplicable: false },
    { ...condition, disableWhenNotApplicable: true },
  ])("preserves the condition %j", async (appliesWhen) => {
    const result = await insertQuestion({ appliesWhen });
    expect(result.rows[0]?.applies_when).toEqual(appliesWhen);
  });

  it.each(
    [
      null,
      [],
      { unknownRule: true },
      { format: "invented" },
      { exclusiveOptionCodes: null },
      { exclusiveOptionCodes: "none" },
      { exclusiveOptionCodes: [null] },
      { exclusiveOptionCodes: [1] },
      { exclusiveOptionCodes: [{}] },
      { exclusiveOptionCodes: [["none"]] },
      { exclusiveOptionCodes: [""] },
      { exclusiveOptionCodes: ["None"] },
      { exclusiveOptionCodes: ["a".repeat(41)] },
      { exclusiveOptionCodes: Array.from({ length: 31 }, () => "none") },
    ].map((constraints) => ({ constraints })),
  )("refuses invalid constraints %j", async ({ constraints }) => {
    expect(await attempt(insertQuestion({ constraints }))).toMatch(
      /survey_question_constraints_shape/,
    );
  });

  /*
   * 0087 · el par. La misma historia que 0080: el tipo, el esquema del cable y el revisor
   * compartido aceptaban `pairedWithQuestionCode`, y guardar un borrador que lo usaba fallaba
   * aquí. Ausente y nulo significan los dos *sin par*, porque un borrador copiado puede traer
   * un nulo explícito de una pregunta a la que se le quitó la pareja.
   */
  it.each(
    [
      { pairedWithQuestionCode: "s_coordinates_y" },
      { pairedWithQuestionCode: null },
      { maxLength: 40, pairedWithQuestionCode: "otra_pregunta" },
      { exclusiveOptionCodes: ["ninguna"], pairedWithQuestionCode: "otra_pregunta" },
    ].map((constraints) => ({ constraints })),
  )("accepts a declared pair %j", async ({ constraints }) => {
    const [row] = (await insertQuestion({ constraints })).rows as { constraints: unknown }[];
    expect(row?.constraints).toEqual(constraints);
  });

  it.each(
    [
      { pairedWithQuestionCode: "" },
      { pairedWithQuestionCode: "S_Coordinates_Y" },
      { pairedWithQuestionCode: "9_empieza_por_digito" },
      { pairedWithQuestionCode: "a".repeat(41) },
      { pairedWithQuestionCode: 7 },
      { pairedWithQuestionCode: ["s_coordinates_y"] },
      { pairedWithQuestionCode: { code: "s_coordinates_y" } },
    ].map((constraints) => ({ constraints })),
  )("refuses an invalid pair %j", async ({ constraints }) => {
    expect(await attempt(insertQuestion({ constraints }))).toMatch(
      /survey_question_constraints_shape/,
    );
  });

  it.each(
    [
      null,
      [],
      {},
      { anyOfOptionCodes: ["yes"] },
      { whenQuestionCode: "has_changed" },
      { ...condition, anyOfOptionCodes: [] },
      { ...condition, anyOfOptionCodes: "yes" },
      { ...condition, unknownRule: true },
      { ...condition, disableWhenNotApplicable: null },
      { ...condition, disableWhenNotApplicable: "true" },
      { ...condition, disableWhenNotApplicable: 1 },
      { ...condition, disableWhenNotApplicable: [] },
      { ...condition, disableWhenNotApplicable: {} },
    ].map((appliesWhen) => ({ appliesWhen })),
  )("refuses invalid applicability %j", async ({ appliesWhen }) => {
    expect(await attempt(insertQuestion({ appliesWhen }))).toMatch(
      /survey_question_applies_when_shape/,
    );
  });
});
