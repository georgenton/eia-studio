import {
  DEFAULT_CONSTRAINTS,
  FeatureDisabled,
  NotFound,
  PermissionDenied,
  authoredDefinitionSchema,
  type ProjectRole,
  type SessionUser,
} from "@eia/domain";
import {
  createCampaign,
  createProjectMembership,
  createProvenanceRecord,
  createTenantMembership,
  createUser,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  setTenantCapability,
  type TwoTenantWorld,
} from "@eia/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildRequestContext,
  createSurveyDraft,
  createSurveyTemplate,
  loadQuestionnaireExport,
  publishSurveyVersion,
  saveSurveyDefinition,
} from "../src/index";

const db = getTestDatabase();
let world: TwoTenantWorld;
let gis: { id: string; email: string };
let technician: { id: string; email: string };

const definition = authoredDefinitionSchema.parse({
  questions: [
    {
      code: "use",
      ordinal: 0,
      type: "SINGLE_CHOICE",
      prompt: "¿Uso individual o comunitario?",
      helpText: "Selecciona una opción.",
      required: true,
      sensitivity: "NON_PERSONAL",
      section: "Uso",
      constraints: DEFAULT_CONSTRAINTS,
      options: [
        { code: "individual", label: "Individual", ordinal: 0, translations: {} },
        { code: "collective", label: "Colectivo", ordinal: 1, translations: {} },
      ],
      translations: {},
    },
  ],
});

async function contextFor(
  user: { id: string; email: string },
  tenant = world.tenantA,
  project = world.projectX,
) {
  const sessionUser: SessionUser = {
    subject: user.id,
    email: user.email,
    name: null,
    emailVerified: true,
  };
  return buildRequestContext(db.runtime, {
    sessionUser,
    tenantSlug: tenant.slug,
    projectSlug: project.slug,
  });
}

beforeAll(async () => {
  await resetDatabase(db.migrator);
  world = await seedTwoTenantWorld(db.migrator);
  for (const tenant of [world.tenantA, world.tenantB]) {
    await setTenantCapability(db.migrator, {
      tenantId: tenant.id,
      key: "field.surveys",
      entitled: true,
      enabled: true,
    });
  }
  const member = async (label: string, role: ProjectRole) => {
    const user = await createUser(db.migrator, label);
    const membership = await createTenantMembership(db.migrator, {
      tenantId: world.tenantA.id,
      userId: user.id,
      role: "MEMBER",
    });
    await createProjectMembership(db.migrator, {
      tenantId: world.tenantA.id,
      projectId: world.projectX.id,
      tenantMembershipId: membership.id,
      role,
    });
    return user;
  };
  gis = await member("questionnaire-export-gis", "FIELD_GIS_COORDINATOR");
  technician = await member("questionnaire-export-technician", "FIELD_TECHNICIAN");

  const coordinator = await contextFor(world.ownerA);
  const first = await createSurveyTemplate(db.runtime, coordinator, {
    key: "ficha_uno",
    name: "Primera ficha",
    description: null,
    deliveryOrdinal: 1,
  });
  await saveSurveyDefinition(db.runtime, coordinator, { versionId: first.versionId, definition });
  await publishSurveyVersion(db.runtime, coordinator, { versionId: first.versionId });
  const provenance = await createProvenanceRecord(db.migrator, {
    tenantId: world.tenantA.id,
    projectId: world.projectX.id,
    regime: "DEMO_SIMULATION",
  });
  await createCampaign(db.migrator, {
    tenantId: world.tenantA.id,
    projectId: world.projectX.id,
    provenanceId: provenance.id,
    surveyVersionId: first.versionId,
    name: "Ensayo con v1",
  });

  const second = await createSurveyDraft(db.runtime, coordinator, {
    templateId: first.templateId,
    copyFromVersionId: first.versionId,
  });
  await saveSurveyDefinition(db.runtime, coordinator, {
    versionId: second.versionId,
    definition: {
      questions: definition.questions.map((q) => ({
        ...q,
        helpText: "Una sola opción para esta revisión.",
      })),
    },
  });
  await publishSurveyVersion(db.runtime, coordinator, { versionId: second.versionId });
  await createSurveyTemplate(db.runtime, coordinator, {
    key: "solo_borrador",
    name: "Todavía sin publicar",
    description: null,
  });

  for (const [owner, tenant, project, key] of [
    [world.ownerA, world.tenantA, world.projectY, "ficha_otro_proyecto"],
    [world.ownerB, world.tenantB, world.projectZ, "ficha_otro_tenant"],
  ] as const) {
    const ctx = await contextFor(owner, tenant, project);
    const other = await createSurveyTemplate(db.runtime, ctx, {
      key,
      name: key,
      description: null,
    });
    await saveSurveyDefinition(db.runtime, ctx, { versionId: other.versionId, definition });
    await publishSurveyVersion(db.runtime, ctx, { versionId: other.versionId });
  }
});

afterAll(() => db.close());

describe("questionnaire export: permissions, version scope and tenant isolation", () => {
  it("the field/GIS coordinator downloads published definitions without answer or authoring permission", async () => {
    const ctx = await contextFor(gis);
    expect(ctx.permissions.has("field.responses.read")).toBe(false);
    expect(ctx.permissions.has("field.instruments.author")).toBe(false);
    const result = await loadQuestionnaireExport(db.runtime, ctx);
    expect(result.questionnaires.map((q) => [q.templateKey, q.versionLabel])).toEqual([
      ["ficha_uno", "v1"],
      ["ficha_uno", "v2"],
    ]);
    expect(result.questionnaires[0]?.campaigns).toEqual([
      { name: "Ensayo con v1", status: "ACTIVE" },
    ]);
    expect(result.questionnaires[1]?.campaigns).toEqual([]);
    expect(result.questionnaires[0]?.questions[0]?.options.map((option) => option.code)).toEqual([
      "individual",
      "collective",
    ]);
    expect(result.questionnaires[0]?.questions[0]?.required).toBe(true);
    expect(JSON.stringify(result)).not.toContain("solo_borrador");
    expect(JSON.stringify(result)).not.toContain("ficha_otro_");
  });

  it("refuses a technician who cannot read the project preparation", async () => {
    await expect(
      loadQuestionnaireExport(db.runtime, await contextFor(technician)),
    ).rejects.toBeInstanceOf(PermissionDenied);
  });

  it("refuses the entry point when the surveys capability is disabled", async () => {
    const ctx = await contextFor(gis);
    await expect(
      loadQuestionnaireExport(db.runtime, {
        ...ctx,
        capabilities: { ...ctx.capabilities, "field.surveys": false },
      }),
    ).rejects.toBeInstanceOf(FeatureDisabled);
  });

  it("cannot export another project by substituting its id", async () => {
    const ctx = await contextFor(gis);
    await expect(
      loadQuestionnaireExport(db.runtime, { ...ctx, projectId: world.projectY.id }),
    ).rejects.toBeInstanceOf(NotFound);
    const ownProject = await loadQuestionnaireExport(
      db.runtime,
      await contextFor(world.ownerA, world.tenantA, world.projectY),
    );
    expect(ownProject.questionnaires.map((q) => q.templateKey)).toEqual(["ficha_otro_proyecto"]);
  });

  it("cannot export a foreign tenant even with a forged context; its owner still can", async () => {
    const ctx = await contextFor(gis);
    await expect(
      loadQuestionnaireExport(db.runtime, {
        ...ctx,
        tenantId: world.tenantB.id,
        projectId: world.projectZ.id,
      }),
    ).rejects.toBeInstanceOf(NotFound);
    const foreignOwner = await loadQuestionnaireExport(
      db.runtime,
      await contextFor(world.ownerB, world.tenantB, world.projectZ),
    );
    expect(foreignOwner.questionnaires.map((q) => q.templateKey)).toEqual(["ficha_otro_tenant"]);
  });
});
