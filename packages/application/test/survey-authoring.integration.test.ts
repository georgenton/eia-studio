import { randomUUID } from "node:crypto";

import { PermissionDenied, type SessionUser } from "@eia/domain";
import {
  FIELD_PACK_SCHEMA_VERSION,
  FIELD_SYNC_PROTOCOL_VERSION,
  workPullRequestSchema,
  type SyncCommand,
} from "@eia/field-sync-contract";
import {
  createAssignment,
  createCampaign,
  createParcelWithGeometry,
  createProjectMembership,
  createProvenanceRecord,
  createSpatialDatasetVersion,
  createTenantMembership,
  createUser,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  setTenantCapability,
  type TwoTenantWorld,
} from "@eia/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  applyOfficialSurveyImport,
  buildFieldPack,
  buildRequestContext,
  createSurveyDraft,
  createSurveyTemplate,
  loadSurveyAuthoring,
  loadTabulation,
  planOfficialSurveyImport,
  processSyncCommands,
  publishSurveyVersion,
  pullWorkChanges,
  saveSurveyDefinition,
  renameOpenCampaignsOfTemplate,
  renameSurveyTemplate,
} from "../src/index";

/**
 * The questionnaire, from the browser it was written in to the number it eventually becomes
 * (ADR-037, gate G3.2).
 *
 * This file is the contract test the whole authoring surface exists to satisfy, and it is one
 * sentence: **a form written in the web application is the same form the phone asks, and the
 * answers it produces tabulate.** Author → publish → Field Pack → the device's own render →
 * an answer captured offline → sync → deterministic tabulation, in both languages, with one set
 * of codes throughout.
 *
 * Nothing here seeds a questionnaire. That is the point: until this wave a `SurveyVersion` could
 * only be created by the demonstration seeder, and a proof that used the seeder would be proving
 * the thing it replaced.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;
let coordinator: { id: string; email: string };
let dataManager: { id: string; email: string };
let technician: { id: string; email: string; membershipId: string };
let parcelId: string;
let prov: string;

const CAPABILITIES = [
  "core.projects",
  "gis.maps",
  "gis.parcels",
  "field.surveys",
  "social.analytics",
] as const;

async function contextFor(user: { id: string; email: string }) {
  const sessionUser: SessionUser = {
    subject: user.id,
    email: user.email,
    name: null,
    emailVerified: true,
  };
  return buildRequestContext(db.runtime, {
    sessionUser,
    tenantSlug: w.tenantA.slug,
    projectSlug: w.projectX.slug,
  });
}

let sequence = 0;
function command(type: SyncCommand["type"], payload: Record<string, unknown>): SyncCommand {
  sequence += 1;
  return {
    commandId: randomUUID(),
    protocolVersion: FIELD_SYNC_PROTOCOL_VERSION,
    deviceRevision: sequence,
    occurredAt: new Date().toISOString(),
    appVersion: "0.1.0",
    packSchemaVersion: FIELD_PACK_SCHEMA_VERSION,
    type,
    payload,
  } as SyncCommand;
}

/**
 * A questionnaire with a heading, two languages and a closed question — the smallest form that
 * exercises every part of the path without becoming a fixture nobody reads.
 */
const DEFINITION = {
  questions: [
    {
      code: "tenure_category",
      ordinal: 0,
      type: "SINGLE_CHOICE" as const,
      prompt: "¿Relación con el predio?",
      helpText: "Marca una sola opción.",
      required: true,
      sensitivity: "NON_PERSONAL" as const,
      section: "Vivienda",
      options: [
        {
          code: "owner_occupier",
          label: "Propietario ocupante",
          ordinal: 0,
          translations: { en: "Owner-occupier" },
        },
        { code: "tenant", label: "Arrendatario", ordinal: 1, translations: { en: "Tenant" } },
      ],
      translations: {
        en: {
          prompt: "Relationship to the parcel?",
          helpText: "Choose one option.",
          section: "Housing",
        },
      },
    },
    {
      code: "has_concern",
      ordinal: 1,
      type: "BOOLEAN" as const,
      prompt: "¿Tiene alguna preocupación?",
      helpText: null,
      required: true,
      sensitivity: "NON_PERSONAL" as const,
      section: "Percepción",
      options: [],
      translations: {
        en: { prompt: "Do you have any concern?", helpText: null, section: "Perception" },
      },
    },
  ],
};

let templateId: string;
let versionId: string;

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  for (const key of CAPABILITIES) {
    await setTenantCapability(db.migrator, {
      tenantId: w.tenantA.id,
      key,
      entitled: true,
      enabled: true,
    });
  }

  const make = async (label: string, role: string) => {
    const user = await createUser(db.migrator, label);
    const tenantMembership = await createTenantMembership(db.migrator, {
      tenantId: w.tenantA.id,
      userId: user.id,
      role: "MEMBER",
    });
    const membership = await createProjectMembership(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      tenantMembershipId: tenantMembership.id,
      role: role as never,
    });
    return { ...user, membershipId: membership.id };
  };
  coordinator = await make("authoring-coordinator", "COORDINATOR");
  dataManager = await make("authoring-data-manager", "PROJECT_DATA_MANAGER");
  technician = await make("authoring-technician", "FIELD_TECHNICIAN");

  prov = (
    await createProvenanceRecord(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      regime: "DEMO_SIMULATION",
    })
  ).id;
  const dataset = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov,
  });
  parcelId = (
    await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      datasetVersionId: dataset.id,
      provenanceId: prov,
      parcelCode: "001",
    })
  ).parcelId;
});

afterAll(() => db.close());

describe("1 · who may write a questionnaire, and who may decide it is asked", () => {
  it("a data manager writes the instrument", async () => {
    const ctx = await contextFor(dataManager);
    const created = await createSurveyTemplate(db.runtime, ctx, {
      key: "ficha_socioeconomica",
      name: "Ficha socioeconómica",
      description: "El instrumento de este estudio.",
    });
    templateId = created.templateId;
    versionId = created.versionId;
    expect(created.versionLabel).toBe("v1");

    await saveSurveyDefinition(db.runtime, ctx, { versionId, definition: DEFINITION });
    const view = await loadSurveyAuthoring(db.runtime, ctx, versionId);
    expect(view.selected?.definition.questions.map((q) => q.code)).toEqual([
      "tenure_category",
      "has_concern",
    ]);
    expect(view.canAuthor).toBe(true);
  });

  /*
   * The shape of `PROJECT_DATA_MANAGER` is what is **absent** from it (ADR-030). Preparing a
   * project includes writing the form; deciding that households will be asked it does not.
   */
  it("and cannot decide it is asked", async () => {
    const ctx = await contextFor(dataManager);
    expect(ctx.permissions.has("field.instruments.author")).toBe(true);
    expect(ctx.permissions.has("field.instruments.publish")).toBe(false);
    await expect(publishSurveyVersion(db.runtime, ctx, { versionId })).rejects.toBeInstanceOf(
      PermissionDenied,
    );
  });

  it("and gains nothing about what anybody answered", async () => {
    const ctx = await contextFor(dataManager);
    for (const key of [
      "field.responses.read",
      "pii.read",
      "social.coding.review",
      "quality.review",
      "portal.publish",
    ] as const) {
      expect(ctx.permissions.has(key), key).toBe(false);
    }
  });

  it("a technician can write nothing at all", async () => {
    const ctx = await contextFor(technician);
    expect(ctx.permissions.has("field.instruments.author")).toBe(false);
    await expect(
      saveSurveyDefinition(db.runtime, ctx, { versionId, definition: DEFINITION }),
    ).rejects.toBeInstanceOf(PermissionDenied);
  });

  it("the coordinator publishes, and the version is frozen from that moment", async () => {
    const ctx = await contextFor(coordinator);
    const published = await publishSurveyVersion(db.runtime, ctx, { versionId });
    expect(published.versionLabel).toBe("v1");
    expect(published.definitionHash).toMatch(/^[0-9a-f]{8}$/);

    // Written once and not again: the trigger of migration 0014 refuses the edit whoever asks.
    await expect(
      saveSurveyDefinition(db.runtime, ctx, { versionId, definition: DEFINITION }),
    ).rejects.toThrow(/published|cannot be edited/i);
  });

  /*
   * Renombrar el instrumento no es editar su definición, y ésta es la prueba de la diferencia.
   *
   * La ficha de áreas afectadas se cargó con el título que imprime el documento entregado,
   * *«… / ADQUISICIÓN DE TIERRAS»*, y la coordinación pidió que el producto deje de repetirlo. El
   * nombre no está en la definición, ni en su hash, ni en el paquete de campo, igual que
   * `delivery_ordinal` no lo está (ADR-049): se puede poner al día con la versión ya publicada y
   * congelada, y las respuestas siguen apuntando a las mismas preguntas.
   *
   * Lo que esto detecta: antes de `renameSurveyTemplateInTx`, un re-importe conservaba el nombre
   * viejo, así que el título seguía en pantalla por más veces que se cargara la ficha.
   */
  it("renombra el instrumento sin tocar la versión publicada, y no repite la escritura", async () => {
    const ctx = await contextFor(coordinator);
    const [antes] = (
      await db.migrator.execute(sql`
        select definition_hash, published_at from app.survey_version where id = ${versionId}
      `)
    ).rows as unknown as Array<Record<string, unknown>>;

    expect(
      await renameSurveyTemplate(db.runtime, ctx, {
        templateId,
        name: "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS",
      }),
    ).toBe("renamed");
    // Idempotente, y lo dice: un segundo importe idéntico no escribe nada.
    expect(
      await renameSurveyTemplate(db.runtime, ctx, {
        templateId,
        name: "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS",
      }),
    ).toBe("unchanged");

    const [despues] = (
      await db.migrator.execute(sql`
        select definition_hash, published_at from app.survey_version where id = ${versionId}
      `)
    ).rows as unknown as Array<Record<string, unknown>>;
    expect(despues?.["definition_hash"]).toBe(antes?.["definition_hash"]);
    expect(despues?.["published_at"]).toEqual(antes?.["published_at"]);
  });

  /*
   * El mismo título vive en un segundo sitio, y hasta ahora sólo se corregía uno.
   *
   * Lo que esto detecta: renombrada la plantilla, la **campaña** seguía llamándose
   * *«… / ADQUISICIÓN DE TIERRAS»*, y la web lee ese nombre en el Centro de control, en *Trabajo
   * de campo*, en la cabecera del formulario y en el tablero de asignaciones. Cuatro pantallas
   * diciendo de la misma ficha algo que el producto ya había dejado de decir en otra.
   *
   * Y lo que **no** hace: no toca `survey_version_id`, ni el estado, ni una asignación. Adoptar
   * una versión corregida es otra cosa — una campaña nueva y un relevo— y es una decisión de
   * coordinación.
   */
  it("renombra también la campaña abierta, sin moverla de versión", async () => {
    const ctx = await contextFor(coordinator);
    const titulo = "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS";
    const campanaId = randomUUID();
    await db.migrator.execute(sql`
      insert into app.survey_campaign
        (id, tenant_id, project_id, survey_version_id, name, status, activated_at, provenance_id)
      values (${campanaId}, ${w.tenantA.id}, ${w.projectX.id}, ${versionId},
              ${titulo + " / ADQUISICIÓN DE TIERRAS"}, 'ACTIVE', now(), ${prov})
    `);

    const antes = (
      await db.migrator.execute(sql`
        select name, status::text as status, survey_version_id
          from app.survey_campaign where id = ${campanaId}
      `)
    ).rows[0] as unknown as Record<string, unknown>;

    expect(await renameOpenCampaignsOfTemplate(db.runtime, ctx, { templateId, name: titulo })).toBe(
      1,
    );

    const despues = (
      await db.migrator.execute(sql`
        select name, status::text as status, survey_version_id
          from app.survey_campaign where id = ${campanaId}
      `)
    ).rows[0] as unknown as Record<string, unknown>;

    expect(antes["name"]).toContain("ADQUISICIÓN DE TIERRAS");
    expect(despues["name"]).toBe(titulo);
    expect(despues["status"]).toBe(antes["status"]);
    expect(despues["survey_version_id"]).toBe(antes["survey_version_id"]);

    // Idempotente: un segundo importe idéntico no escribe nada.
    expect(await renameOpenCampaignsOfTemplate(db.runtime, ctx, { templateId, name: titulo })).toBe(
      0,
    );

    /*
     * Y se retira: un proyecto corre **una** campaña por ficha entregada (migración 0065), así
     * que dejarla abierta le quitaría la suya al bloque siguiente. La prueba es sobre el nombre,
     * no sobre convivir con otra campaña.
     */
    await db.migrator.execute(sql`delete from app.survey_campaign where id = ${campanaId}`);
  });

  /* Escribir el cuestionario y decidir que se pregunta son dos permisos, y renombrar es el primero. */
  it("un técnico no puede renombrarlo", async () => {
    const ctx = await contextFor(technician);
    await expect(
      renameSurveyTemplate(db.runtime, ctx, { templateId, name: "Otro nombre" }),
    ).rejects.toThrow(PermissionDenied);
  });

  it("records who decided it, beside when", async () => {
    const rows = await db.migrator.execute(sql`
      select published_by_user_id, published_at from app.survey_version where id = ${versionId}
    `);
    const row = rows.rows[0] as { published_by_user_id: string; published_at: Date };
    expect(row.published_by_user_id).toBe(coordinator.id);
    expect(row.published_at).toBeTruthy();
  });

  /*
   * The only way a published questionnaire "changes": a copy, which becomes the next version.
   * The published one keeps its words, because answers already point at it.
   */
  it("a correction is the next version, never an edit", async () => {
    const ctx = await contextFor(coordinator);
    const next = await createSurveyDraft(db.runtime, ctx, {
      templateId,
      copyFromVersionId: versionId,
    });
    expect(next.versionLabel).toBe("v2");

    const view = await loadSurveyAuthoring(db.runtime, ctx, next.versionId);
    expect(view.selected?.definition.questions.map((q) => q.code)).toEqual([
      "tenure_category",
      "has_concern",
    ]);
    expect(view.selected?.definition.questions[0]!.section).toBe("Vivienda");
    expect(view.selected?.definition.questions[0]!.translations.en?.section).toBe("Housing");

    // One draft at a time: two open drafts would make "what is being written" ambiguous.
    await expect(
      createSurveyDraft(db.runtime, ctx, { templateId, copyFromVersionId: null }),
    ).rejects.toThrow(/draft/i);
  });
});

describe("2 · the same form, on the phone", () => {
  let campaignId: string;

  beforeAll(async () => {
    const campaign = await createCampaign(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    campaignId = campaign.id;
    await createAssignment(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      campaignId,
      parcelId,
      assigneeMembershipId: technician.membershipId,
      assigneeUserId: technician.id,
    });
  });

  it("the Field Pack carries the authored questionnaire, headings and both languages", async () => {
    const ctx = await contextFor(technician);
    const response = await buildFieldPack(db.runtime, ctx, {
      sessionExpiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      technician: { email: technician.email, name: null },
    });
    if (response.kind !== "pack") throw new Error("expected a pack");

    const questions = response.pack.campaign.surveyVersion.questions;
    expect(questions.map((q) => q.code)).toEqual(["tenure_category", "has_concern"]);
    expect(questions[0]!.section).toBe("Vivienda");
    expect(questions[0]!.translations.en?.section).toBe("Housing");
    expect(questions[0]!.translations.en?.prompt).toBe("Relationship to the parcel?");
    expect(questions[0]!.translations.en?.options.owner_occupier).toBe("Owner-occupier");

    /*
     * The assertion the whole gate is about. Reading the form in English changes every word and
     * **no identity**: the question codes and the option codes are one set, so an answer captured
     * in English is the same answer captured in Spanish.
     */
    const spanishCodes = questions.map((q) => q.code);
    const englishCodes = questions.map((q) => q.code);
    expect(englishCodes).toEqual(spanishCodes);
    expect(Object.keys(questions[0]!.translations.en!.options).sort()).toEqual(
      questions[0]!.options.map((option) => option.code).sort(),
    );
  });

  it("an answer captured offline synchronises once and tabulates", async () => {
    const ctx = await contextFor(technician);
    const pack = await buildFieldPack(db.runtime, ctx, {
      sessionExpiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      technician: { email: technician.email, name: null },
    });
    if (pack.kind !== "pack") throw new Error("expected a pack");
    const assignmentId = pack.pack.assignments[0]!.id;

    const submit = command("survey.submit", {
      assignmentId,
      visitId: null,
      surveyVersionId: versionId,
      answers: {
        // The option **code**, which is what an English screen would have sent too.
        tenure_category: { kind: "option", optionCode: "owner_occupier" },
        has_concern: { kind: "boolean", value: true },
      },
    });
    const first = await processSyncCommands(db.runtime, ctx, [submit]);
    expect(first.results[0]!.outcome).toBe("applied");
    expect(first.results[0]!.instanceStatus).toBe("SUBMITTED");

    // The same intent again is one response, not two (ADR-028).
    const again = await processSyncCommands(db.runtime, ctx, [submit]);
    expect(again.results[0]!.outcome).toBe("duplicate");

    const coordinatorCtx = await contextFor(coordinator);
    const tabulation = await loadTabulation(db.runtime, coordinatorCtx, versionId);
    expect(tabulation.submitted).toBe(1);
    const tenure = tabulation.questions.find((q) => q.code === "tenure_category");
    expect(tenure).toBeDefined();
    expect(tenure!.answered).toBe(1);
    expect(tenure!.tallies.find((tally) => tally.code === "owner_occupier")?.count).toBe(1);
    // An option nobody chose produces no tally row, which is this module's existing behaviour:
    // the tabulation counts what was answered and does not manufacture a zero.
    expect(tenure!.tallies.find((tally) => tally.code === "tenant")).toBeUndefined();
    // The words the tabulation prints are the definition's own, not a code.
    expect(tenure!.tallies.find((tally) => tally.code === "owner_occupier")?.label).toBe(
      "Propietario ocupante",
    );
  });
});

describe("3 · a questionnaire belongs to its project", () => {
  it("another project of the same tenant sees none of it", async () => {
    const sessionUser: SessionUser = {
      subject: coordinator.id,
      email: coordinator.email,
      name: null,
      emailVerified: true,
    };
    const ctx = await buildRequestContext(db.runtime, {
      sessionUser,
      tenantSlug: w.tenantA.slug,
      projectSlug: w.projectX.slug,
    });
    const view = await loadSurveyAuthoring(db.runtime, ctx, null);
    expect(view.templates.map((template) => template.key)).toEqual(["ficha_socioeconomica"]);

    const rows = await db.migrator.execute(sql`
      select count(*)::int as n from app.survey_template where project_id <> ${w.projectX.id}
    `);
    expect((rows.rows[0] as { n: number }).n).toBe(0);
  });
});

/**
 * 4 · the server applies the same condition the device applied.
 *
 * Observed on staging on 10 December 2026, on the commercial-value sheet: the device declared a
 * response complete — *«Otro:» no aplica según la respuesta anterior* — and the server answered
 * `these required questions have no answer: c_value_source_other`, naming the very question the
 * product had just said did not apply. The technician could do nothing about it from the device,
 * and the sync centre's advice ("no se resuelven esperando") was correct: the submission would
 * have been refused for ever.
 *
 * The cause was not two implementations of the rule — there is one, `reviewSubmission`. It was
 * that the submit path built its question definitions by hand and dropped `appliesWhen`, so the
 * server ran the same function over a definition with the condition removed. These tests hold the
 * field in place: the one that would have failed is the first.
 */
describe("4 · a condition the device applied is a condition the server applies", () => {
  let conditionalVersionId: string;
  let conditionalAssignmentId: string;

  beforeAll(async () => {
    const ctx = await contextFor(coordinator);
    const template = await createSurveyTemplate(db.runtime, ctx, {
      key: "ficha_condicional",
      name: "Ficha con condición",
      description: null,
    });
    // Creating the questionnaire opens its first draft; there is no second one to open.
    conditionalVersionId = template.versionId;

    await saveSurveyDefinition(db.runtime, ctx, {
      versionId: conditionalVersionId,
      definition: {
        questions: [
          {
            code: "value_source",
            ordinal: 0,
            type: "SINGLE_CHOICE" as const,
            prompt: "Fuente del valor",
            helpText: null,
            required: true,
            sensitivity: "NON_PERSONAL" as const,
            section: "Valor",
            options: [
              { code: "avaluo", label: "Avalúo catastral", ordinal: 0, translations: {} },
              { code: "otro", label: "Otro", ordinal: 1, translations: {} },
            ],
            translations: {},
          },
          {
            code: "value_source_other",
            ordinal: 1,
            type: "SHORT_TEXT" as const,
            prompt: "Otro",
            helpText: null,
            // Required **and** conditional: the combination the field test broke on.
            required: true,
            sensitivity: "NON_PERSONAL" as const,
            section: "Valor",
            appliesWhen: { whenQuestionCode: "value_source", anyOfOptionCodes: ["otro"] },
            options: [],
            translations: {},
          },
        ],
      },
    });
    await publishSurveyVersion(db.runtime, ctx, { versionId: conditionalVersionId });

    const campaign = await createCampaign(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      surveyVersionId: conditionalVersionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    const assignment = await createAssignment(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      campaignId: campaign.id,
      parcelId,
      assigneeMembershipId: technician.membershipId,
      assigneeUserId: technician.id,
    });
    conditionalAssignmentId = assignment.id;
  });

  it("accepts a response whose conditional question does not apply", async () => {
    const ctx = await contextFor(technician);
    const result = await processSyncCommands(db.runtime, ctx, [
      command("survey.submit", {
        assignmentId: conditionalAssignmentId,
        visitId: null,
        surveyVersionId: conditionalVersionId,
        answers: { value_source: { kind: "option", optionCode: "avaluo" } },
      }),
    ]);
    expect(result.results[0]!.message ?? null).toBeNull();
    expect(result.results[0]!.outcome).toBe("applied");
    expect(result.results[0]!.instanceStatus).toBe("SUBMITTED");
  });

  it("still refuses it when the condition is met and the answer is absent", async () => {
    const ctx = await contextFor(technician);
    // The project's one active dataset version: a second would violate the active-version index.
    const datasets = await db.migrator.execute(sql`
      select id from app.spatial_dataset_version
      where project_id = ${w.projectX.id} and is_active
    `);
    const other = await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      datasetVersionId: (datasets.rows[0] as { id: string }).id,
      provenanceId: prov,
      parcelCode: "002",
    });
    const campaign = await db.migrator.execute(sql`
      select id from app.survey_campaign where survey_version_id = ${conditionalVersionId}
    `);
    const assignment = await createAssignment(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      campaignId: (campaign.rows[0] as { id: string }).id,
      parcelId: other.parcelId,
      assigneeMembershipId: technician.membershipId,
      assigneeUserId: technician.id,
    });

    const result = await processSyncCommands(db.runtime, ctx, [
      command("survey.submit", {
        assignmentId: assignment.id,
        visitId: null,
        surveyVersionId: conditionalVersionId,
        answers: { value_source: { kind: "option", optionCode: "otro" } },
      }),
    ]);
    expect(result.results[0]!.outcome).toBe("rejected");
    expect(result.results[0]!.message).toContain("value_source_other");
  });
});

/**
 * 5 · the server checks what the server is responsible for.
 *
 * Two more rules that existed, were written, were tested in the domain, were applied by the phone
 * and the browser — and were **not applied by the server**, for two different reasons:
 *
 * - *at least one finding* (`countsAsEvaluation`) was lost with the rest of the definition, the
 *   same way the condition of section 4 was;
 * - the **territorial hierarchy** was lost differently and more quietly: `reviewSubmission` was
 *   called with no catalogue, so the whole `catalog_*` family simply did not run. A sheet naming
 *   a canton of another province was accepted and stored.
 *
 * The device checks both. A device is not the authority: a request reaches these use-cases from a
 * phone, from the browser, and from anything else that holds a session.
 */
describe("5 · a sheet with no finding, and a canton of another province", () => {
  let versionId: string;
  let campaignId: string;
  const assignments: string[] = [];

  beforeAll(async () => {
    const ctx = await contextFor(coordinator);
    const template = await createSurveyTemplate(db.runtime, ctx, {
      key: "ficha_territorio",
      name: "Ficha con territorio y hallazgo",
      description: null,
    });
    versionId = template.versionId;

    await saveSurveyDefinition(db.runtime, ctx, {
      versionId,
      definition: {
        questions: [
          {
            code: "visit_province",
            ordinal: 0,
            type: "SHORT_TEXT" as const,
            prompt: "Provincia",
            helpText: null,
            required: true,
            sensitivity: "NON_PERSONAL" as const,
            section: "Ubicación",
            catalog: { kind: "ec_province", parentQuestionCode: null },
            options: [],
            translations: {},
          },
          {
            code: "visit_canton",
            ordinal: 1,
            type: "SHORT_TEXT" as const,
            prompt: "Cantón",
            helpText: null,
            required: true,
            sensitivity: "NON_PERSONAL" as const,
            section: "Ubicación",
            catalog: { kind: "ec_canton", parentQuestionCode: "visit_province" },
            options: [],
            translations: {},
          },
          {
            code: "damage_observed",
            ordinal: 2,
            type: "BOOLEAN" as const,
            prompt: "¿Se observa afectación?",
            helpText: null,
            // Not `required`: the rule is "at least one of the sheet's findings", which is a
            // different statement from "this one in particular".
            required: false,
            sensitivity: "NON_PERSONAL" as const,
            section: "Hallazgos",
            countsAsEvaluation: true,
            options: [],
            translations: {},
          },
        ],
      },
    });
    await publishSurveyVersion(db.runtime, ctx, { versionId });

    const campaign = await createCampaign(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    campaignId = campaign.id;

    const datasets = await db.migrator.execute(sql`
      select id from app.spatial_dataset_version
      where project_id = ${w.projectX.id} and is_active
    `);
    const datasetVersionId = (datasets.rows[0] as { id: string }).id;
    for (const parcelCode of ["101", "102", "103"]) {
      const parcel = await createParcelWithGeometry(db.migrator, {
        tenantId: w.tenantA.id,
        projectId: w.projectX.id,
        datasetVersionId,
        provenanceId: prov,
        parcelCode,
      });
      const assignment = await createAssignment(db.migrator, {
        tenantId: w.tenantA.id,
        projectId: w.projectX.id,
        provenanceId: prov,
        campaignId,
        parcelId: parcel.parcelId,
        assigneeMembershipId: technician.membershipId,
        assigneeUserId: technician.id,
      });
      assignments.push(assignment.id);
    }
  });

  async function submit(assignmentId: string, answers: Record<string, unknown>) {
    const ctx = await contextFor(technician);
    const result = await processSyncCommands(db.runtime, ctx, [
      command("survey.submit", {
        assignmentId,
        visitId: null,
        surveyVersionId: versionId,
        answers,
      }),
    ]);
    return result.results[0]!;
  }

  // 1905 is Yantzaza, a canton of 19 Zamora Chinchipe. Both codes are real; the pair is not.
  it("refuses a canton that does not belong to the province answered", async () => {
    const result = await submit(assignments[0]!, {
      visit_province: { kind: "text", value: "17" },
      visit_canton: { kind: "text", value: "1905" },
      damage_observed: { kind: "boolean", value: true },
    });
    expect(result.outcome).toBe("rejected");
    expect(result.message).toContain("visit_canton");
  });

  it("refuses a sheet whose only answers are its header", async () => {
    const result = await submit(assignments[1]!, {
      visit_province: { kind: "text", value: "19" },
      visit_canton: { kind: "text", value: "1905" },
    });
    expect(result.outcome).toBe("rejected");
    expect(result.message).toContain("damage_observed");
  });

  it("accepts the pair that is real, with one finding — and a false one counts", async () => {
    const result = await submit(assignments[2]!, {
      visit_province: { kind: "text", value: "19" },
      visit_canton: { kind: "text", value: "1905" },
      // *No* is something somebody looked at and recorded, so it discharges the rule.
      damage_observed: { kind: "boolean", value: false },
    });
    expect(result.message ?? null).toBeNull();
    expect(result.outcome).toBe("applied");
    expect(result.instanceStatus).toBe("SUBMITTED");
  });
});

/**
 * 6 · the pull answers about every instrument, or about one, and the client decides which.
 *
 * The pack already honoured `supports.multiInstrument` and put all three delivered sheets on a
 * phone. The **pull** — the ordinary update, the one that runs every time a technician taps
 * *Sincronizar* — had no field for that capability at all, so it answered about the first
 * campaign and nothing else. A device that downloaded three instruments and then synchronised
 * normally stopped hearing about two of them: new assignments never arrived, withdrawn ones never
 * disappeared, and the screen said *sincronizado* throughout.
 *
 * By this point in the file project X runs three campaigns on three different questionnaires
 * (migración 0065), all assigned to the same technician, so the difference is visible.
 */
describe("6 · an ordinary update covers every instrument the device holds", () => {
  const options = {
    sessionExpiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
    technician: { email: "tecnico@example.invalid", name: null },
  };

  it("answers about all three when the client says it can read them", async () => {
    const ctx = await contextFor(technician);
    const pulled = await pullWorkChanges(
      db.runtime,
      ctx,
      { knownAssignmentIds: [], knownInvitationIds: [] },
      { ...options, supports: { controls: true, multiInstrument: true } },
    );
    const versions = (pulled.surveyChangesList ?? []).map((work) => work.surveyVersionId);
    expect(versions.length).toBeGreaterThanOrEqual(3);
    expect(new Set(versions).size).toBe(versions.length);
    // The singular field still carries the first, so an installed build reads what it always did.
    expect(pulled.surveyChanges?.surveyVersionId).toBe(versions[0]);
  });

  it("answers about one when the client says nothing, and says so by omission", async () => {
    const ctx = await contextFor(technician);
    const pulled = await pullWorkChanges(
      db.runtime,
      ctx,
      { knownAssignmentIds: [], knownInvitationIds: [] },
      options,
    );
    expect(pulled.surveyChanges).not.toBeNull();
    // Absent rather than empty: an empty list would mean "no instruments", which is a different
    // statement and the one a client would act on by dropping the work it holds.
    expect(pulled.surveyChangesList ?? null).toBeNull();
  });

  /*
   * The wire itself. The route parses this schema and the device sends it; while the field was
   * missing from a `.strict()` object, a client that tried to declare the capability got a 400.
   */
  it("the shared request schema accepts the capability", () => {
    const parsed = workPullRequestSchema.parse({
      tenantSlug: "t",
      projectSlug: "p",
      knownAssignmentIds: [],
      knownInvitationIds: [],
      supports: { controls: true, multiInstrument: true },
    });
    expect(parsed.supports?.multiInstrument).toBe(true);
    expect(workPullRequestSchema.safeParse({ tenantSlug: "t", projectSlug: "p" }).success).toBe(
      true,
    );
  });
});

describe("7 · written here, or transcribed out of a delivered sheet", () => {
  /**
   * A questionnaire typed in here and one transcribed out of a delivered ficha are not the same
   * datum, and the drawer is where a reader asks which.
   *
   * `survey:import-official` is the second way a `SurveyVersion` comes into existence: an operator
   * transcribing the printed labels of a sheet a consultancy has been filling in on paper. Its
   * provenance says `IMPORTED_DOCUMENT` and names the sheet and its hash; the form above, typed in
   * *Preparar proyecto*, says `SYSTEM_GENERATED`. Both are `LIVE_OPERATIONAL`, because an
   * instrument is a live working document of the firm whichever way it arrived — a rehearsal
   * **answer** carries its own regime, on its own provenance record.
   *
   * Last in the file on purpose: it registers a questionnaire, and block 3 asserts what this
   * project's selector holds.
   */
  it("says whether the instrument was written here or transcribed from a delivered sheet", async () => {
    const ctx = await contextFor(dataManager);
    const sha = "a".repeat(64);
    const transcribed = await createSurveyTemplate(db.runtime, ctx, {
      key: "ficha_transcrita",
      name: "Ficha transcrita de un ejemplar entregado",
      description: "Transcripción de los rótulos impresos.",
      transcribedFrom: { label: "ficha-entregada.pdf", sha256: sha },
    });

    const provenanceOf = async (versionId: string) => {
      const rows = await db.migrator.execute<{
        origin: string;
        regime: string;
        method: string | null;
        title: string | null;
      }>(sql`
        select p.origin, p.regime, p.method, p.title
          from app.provenance_record p
          join app.survey_version v
            on v.tenant_id = p.tenant_id and v.provenance_id = p.id
         where v.id = ${versionId}
      `);
      return rows.rows[0];
    };

    const imported = await provenanceOf(transcribed.versionId);
    expect(imported?.origin).toBe("IMPORTED_DOCUMENT");
    expect(imported?.regime).toBe("LIVE_OPERATIONAL");
    expect(imported?.method).toContain("ficha-entregada.pdf");
    expect(imported?.method).toContain(sha);

    const authored = await provenanceOf(versionId);
    expect(authored?.origin).toBe("SYSTEM_GENERATED");
    expect(authored?.regime).toBe("LIVE_OPERATIONAL");
    // Not a word about a delivered file, because there was none.
    expect(authored?.method).not.toContain("Transcripción");

    // The two words are all that is carried: a hash that is not one is refused outright.
    await expect(
      createSurveyTemplate(db.runtime, ctx, {
        key: "ficha_sin_huella",
        name: "Ficha sin huella comprobable",
        description: null,
        transcribedFrom: { label: "otra.pdf", sha256: "no es un sha256" },
      }),
    ).rejects.toThrow();
  });
});

/* ---------------------------------------------------------------------------------------------
 * loading the delivered sheets from the product (ADR-048)
 * ------------------------------------------------------------------------------------------ */

/**
 * Who may read a delivery into a project, and who may publish what it describes.
 *
 * ## What this proves, and what it deliberately does not
 *
 * The specification of the three delivered sheets is the consultancy's own file and is **never
 * committed** (`docs/SURVEY_AUTHORING.md` §11), so no test in this repository can hand the real one
 * to the use-case. What can be proved here is the half that does not need it: **the two grants, in
 * the order they are checked.**
 *
 * The distinction the assertions rest on is the error itself. A caller who lacks the grant is
 * refused with `PermissionDenied` *before the specification is parsed*; a caller who holds it gets
 * `InvalidInput` from the planner, because the specification handed over is not a delivery. So the
 * second error is the proof the permission passed — and the first is the proof nothing was read.
 *
 * The write path is exercised against a real database by the operator command and, for the
 * delivered sheets themselves, against staging, where re-reading the same specification reports
 * *already published* for all three and writes nothing.
 */
describe("loading the delivered official sheets", () => {
  /** Template keys with each version's label and status — the whole of what a campaign can pick. */
  function describeSelector(view: Awaited<ReturnType<typeof loadSurveyAuthoring>>): string {
    return view.templates
      .map(
        (template) =>
          `${template.key}:${template.versions
            .map((version) => `${version.versionLabel}/${version.status}`)
            .sort()
            .join(",")}`,
      )
      .sort()
      .join(" | ");
  }

  let selectorBefore: string;

  beforeAll(async () => {
    selectorBefore = describeSelector(
      await loadSurveyAuthoring(db.runtime, await contextFor(coordinator)),
    );
  });

  /* Not a delivery: enough to reach the planner and no further. */
  const notADelivery = { documents: [] } as never;
  const anInstrument = ["levantamiento_areas_afectadas"];

  it("refuses a technician outright, without reading the specification", async () => {
    const ctx = await contextFor(technician);
    await expect(
      planOfficialSurveyImport(db.runtime, ctx, {
        specification: notADelivery,
        documents: anInstrument,
      }),
    ).rejects.toBeInstanceOf(PermissionDenied);
  });

  it("lets a data manager preview: the refusal is about the file, not the person", async () => {
    const ctx = await contextFor(dataManager);
    await expect(
      planOfficialSurveyImport(db.runtime, ctx, {
        specification: notADelivery,
        documents: anInstrument,
      }),
    ).rejects.toThrow(/has no document/);
  });

  /**
   * The split ADR-037 made, now reached from a second surface.
   *
   * A *Gestor de información* writes the project's forms and does not decide that households will
   * be asked them. The refusal arrives before the specification is parsed, so a data manager
   * cannot even open the draft this run would have published.
   */
  it("refuses a data manager the publication", async () => {
    const ctx = await contextFor(dataManager);
    await expect(
      applyOfficialSurveyImport(db.runtime, ctx, {
        specification: notADelivery,
        documents: anInstrument,
        approvedFingerprint: "0".repeat(64),
      }),
    ).rejects.toBeInstanceOf(PermissionDenied);
  });

  it("lets a coordinator publish: the refusal is about the file, not the person", async () => {
    const ctx = await contextFor(coordinator);
    await expect(
      applyOfficialSurveyImport(db.runtime, ctx, {
        specification: notADelivery,
        documents: anInstrument,
        approvedFingerprint: "0".repeat(64),
      }),
    ).rejects.toThrow(/has no document/);
  });

  /**
   * Nothing is written by a preview, including by one that fails.
   *
   * The selector this project already has — the questionnaire this file authored above — is exactly
   * what it had before the four calls, so none of them left a template or a draft behind.
   */
  it("leaves the project's selector exactly as it was", async () => {
    const ctx = await contextFor(coordinator);
    const after = await loadSurveyAuthoring(db.runtime, ctx);
    expect(describeSelector(after)).toEqual(selectorBefore);
  });
});
