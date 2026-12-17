import { NotFound, PermissionDenied, type ProjectRole, type SessionUser } from "@eia/domain";
import {
  createAssignment,
  createCampaign,
  createMultiChoiceAnswer,
  createParcelWithGeometry,
  createProjectMembership,
  createProvenanceRecord,
  createPublishedSurvey,
  createSpatialDatasetVersion,
  createTenantMembership,
  createTextAnswer,
  createUser,
  createVisitWithInstance,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  setTenantCapability,
  type TwoTenantWorld,
} from "@eia/testing";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import {
  buildRequestContext,
  buildResponsesExport,
  loadSurveyResponseDetail,
  loadSurveyResponses,
} from "../src/index";

/**
 * *Encuestas y respuestas*: quién puede abrir una entrevista, y quién puede bajarla (ADR-059).
 *
 * Las dos preguntas no tienen la misma respuesta, y ésa es la prueba. Leer en pantalla bajo la
 * propia sesión y sacar el conjunto a un archivo que después viaja por correo son actos distintos,
 * así que son llaves distintas — y la que falta no se deduce de `pii.read` ni se toma prestada de
 * `project.intake.read`, que protege un Excel sin una sola respuesta dentro.
 *
 * Cada caso viene en pareja: algo que alguien sí puede, y la puerta que sigue cerrada a su lado.
 */
const session = (user: { id: string; email: string }): SessionUser => ({
  subject: user.id,
  email: user.email,
  name: null,
  emailVerified: true,
});

const CAPABILITIES = ["core.projects", "gis.maps", "gis.parcels", "field.surveys"] as const;

const db = getTestDatabase();
let w: TwoTenantWorld;

interface Person {
  readonly id: string;
  readonly email: string;
}

let coordinator: Person;
let reviewer: Person;
let gis: Person;
let technician: Person;
let submittedInstanceId: string;
let projectYInstanceId: string;

async function makePerson(label: string, role: ProjectRole | null, projectId: string) {
  const user = await createUser(db.migrator, label);
  const tenantMembership = await createTenantMembership(db.migrator, {
    tenantId: w.tenantA.id,
    userId: user.id,
    role: "MEMBER",
  });
  const projectMembership =
    role === null
      ? null
      : await createProjectMembership(db.migrator, {
          tenantId: w.tenantA.id,
          projectId,
          tenantMembershipId: tenantMembership.id,
          role,
        });
  return {
    user: { id: user.id, email: user.email },
    projectMembershipId: projectMembership?.id ?? null,
  };
}

const ctxFor = (user: Person, projectSlug = w.projectX.slug) =>
  buildRequestContext(db.runtime, {
    sessionUser: session(user),
    tenantSlug: w.tenantA.slug,
    projectSlug,
  });

async function seedResponse(
  projectId: string,
  parcelCode: string,
  membershipId: string,
  userId: string,
) {
  const prov = (
    await createProvenanceRecord(db.migrator, {
      tenantId: w.tenantA.id,
      projectId,
      regime: "DEMO_SIMULATION",
    })
  ).id;
  const survey = await createPublishedSurvey(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    provenanceId: prov,
    openTextCode: "observaciones",
  });
  const dataset = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    provenanceId: prov,
  });
  const parcel = await createParcelWithGeometry(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    datasetVersionId: dataset.id,
    provenanceId: prov,
    parcelCode,
  });
  const campaign = await createCampaign(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    provenanceId: prov,
    surveyVersionId: survey.versionId,
    name: `Campaña ${parcelCode}`,
  });
  const assignment = await createAssignment(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    provenanceId: prov,
    campaignId: campaign.id,
    parcelId: parcel.parcelId,
    assigneeMembershipId: membershipId,
    assigneeUserId: userId,
    status: "COMPLETED",
  });
  const visit = await createVisitWithInstance(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    provenanceId: prov,
    assignmentId: assignment.id,
    technicianUserId: userId,
    surveyVersionId: survey.versionId,
    // Se contesta y después se envía, que es el orden real: una respuesta enviada ya no admite otra
    // —lo impide `assert_answer_editable`— y una fixture que lo rodeara probaría una base que nadie
    // ejecuta (invariante 9).
    submitted: false,
  });
  // Dos respuestas y una pregunta sin contestar: el visor tiene que decir las tres cosas.
  await createTextAnswer(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    instanceId: visit.instanceId,
    questionId: survey.questionIds.observaciones!,
    text: 'Dijo "no"; y añadió, más tarde',
  });
  await createMultiChoiceAnswer(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    instanceId: visit.instanceId,
    questionId: survey.questionIds.tenure_category!,
    optionIds: [Object.values(survey.optionIds)[0]!],
  });
  await db.migrator.execute(
    sql`update app.survey_instance
           set status = 'SUBMITTED', submitted_at = now()
         where tenant_id = ${w.tenantA.id} and id = ${visit.instanceId}`,
  );
  return visit.instanceId;
}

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

  const coord = await makePerson("coordinacion", "COORDINATOR", w.projectX.id);
  coordinator = coord.user;
  reviewer = (await makePerson("revision", "REVIEWER", w.projectX.id)).user;
  gis = (await makePerson("cartografia", "GIS_SPECIALIST", w.projectX.id)).user;
  const tech = await makePerson("tecnico", "FIELD_TECHNICIAN", w.projectX.id);
  technician = tech.user;

  submittedInstanceId = await seedResponse(
    w.projectX.id,
    "PRED-RESP-001",
    tech.projectMembershipId!,
    technician.id,
  );

  const otherTech = await makePerson("tecnico-y", "FIELD_TECHNICIAN", w.projectY.id);
  await makePerson("coordinacion-y", "COORDINATOR", w.projectY.id);
  projectYInstanceId = await seedResponse(
    w.projectY.id,
    "PRED-RESP-Y01",
    otherTech.projectMembershipId!,
    otherTech.user.id,
  );
}, 120_000);

describe("reading what the server received", () => {
  it("shows a coordinator the submitted response with its own questionnaire version", async () => {
    const ctx = await ctxFor(coordinator);
    const list = await loadSurveyResponses(db.runtime, ctx);
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]!.parcelCode).toBe("PRED-RESP-001");
    expect(list.rows[0]!.status).toBe("SUBMITTED");
    expect(list.rows[0]!.answeredCount).toBe(2);
    expect(list.total).toBe(1);
  });

  /**
   * `field.read` no abre una entrevista.
   *
   * Cartografía ve que un predio fue visitado y no lee lo que contestó un hogar (SECURITY.md
   * §10b). La negación es lo honesto: si la consulta se ejecutara bajo su sesión, las políticas de
   * fila devolverían **cero respuestas** y la pantalla diría «sin captura recibida» de una
   * entrevista que existe.
   */
  it("denies a GIS specialist, who may see a visit happened and not what was answered", async () => {
    const ctx = await ctxFor(gis);
    await expect(loadSurveyResponses(db.runtime, ctx)).rejects.toBeInstanceOf(PermissionDenied);
    await expect(
      loadSurveyResponseDetail(db.runtime, ctx, submittedInstanceId),
    ).rejects.toBeInstanceOf(PermissionDenied);
  });

  it("denies a field technician, who reads their own work and nobody else's", async () => {
    const ctx = await ctxFor(technician);
    await expect(loadSurveyResponses(db.runtime, ctx)).rejects.toBeInstanceOf(PermissionDenied);
  });

  it("reads the detail against the version it was answered with, and names the three states", async () => {
    const ctx = await ctxFor(coordinator);
    const detail = await loadSurveyResponseDetail(db.runtime, ctx, submittedInstanceId);
    expect(detail.header.parcelCode).toBe("PRED-RESP-001");
    const states = detail.answers.map((line) => line.state);
    expect(states).toContain("ANSWERED");
    // La tercera pregunta del cuestionario de prueba no se contestó, y se escribe como tal.
    expect(states).toContain("UNANSWERED");
    const text = detail.answers.find((line) => line.code === "observaciones");
    expect(text?.readable).toBe('Dijo "no"; y añadió, más tarde');
  });

  it("answers 404 for a response of another project of the same tenant", async () => {
    const ctx = await ctxFor(coordinator);
    await expect(
      loadSurveyResponseDetail(db.runtime, ctx, projectYInstanceId),
    ).rejects.toBeInstanceOf(NotFound);
  });
});

describe("downloading what the server received", () => {
  const options = {
    tenantName: "Organización",
    projectName: "Proyecto X",
    generatedAt: new Date("2026-12-17T12:00:00Z"),
    filtersDescription: "borradores=incluidos",
  };

  it("lets coordination export the set, with its personal values", async () => {
    const ctx = await ctxFor(coordinator);
    const data = await buildResponsesExport(db.runtime, ctx, {}, options);
    expect(data.responses).toHaveLength(1);
    expect(data.exportsPersonalValues).toBe(true);
    expect(data.responses[0]!.answers.length).toBeGreaterThan(0);
  });

  /**
   * Revisión baja el conjunto y no se lleva el nombre.
   *
   * Comprobar completitud y coherencia no necesita saber de quién es cada ficha, así que el rol
   * tiene `field.responses.export` y no `pii.export`: el valor personal no se lee siquiera, y la
   * celda dice *reservada*, que es verdad —hay respuesta— y no es un hueco.
   */
  it("withholds personal values from a role that reads them and does not export them", async () => {
    const ctx = await ctxFor(reviewer);
    expect(ctx.permissions.has("field.responses.export")).toBe(true);
    expect(ctx.permissions.has("pii.export")).toBe(false);
    const data = await buildResponsesExport(db.runtime, ctx, {}, options);
    expect(data.exportsPersonalValues).toBe(false);
    expect(
      data.responses[0]!.answers.every(
        (line) => line.sensitivity === "NON_PERSONAL" || line.state !== "ANSWERED",
      ),
    ).toBe(true);
  });

  it("refuses the export to a role that cannot even read the responses", async () => {
    const ctx = await ctxFor(gis);
    await expect(buildResponsesExport(db.runtime, ctx, {}, options)).rejects.toBeInstanceOf(
      PermissionDenied,
    );
  });

  it("answers 404 rather than an empty workbook for one survey of another project", async () => {
    const ctx = await ctxFor(coordinator);
    await expect(
      buildResponsesExport(db.runtime, ctx, { instanceId: projectYInstanceId }, options),
    ).rejects.toBeInstanceOf(NotFound);
  });
});
