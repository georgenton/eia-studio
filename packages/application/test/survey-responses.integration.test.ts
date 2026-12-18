import { NotFound, PermissionDenied, type ProjectRole, type SessionUser } from "@eia/domain";
import {
  createAssignment,
  createCampaign,
  createMultiChoiceAnswer,
  createParcelWithGeometry,
  createPersonalTextAnswer,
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
import { randomUUID } from "node:crypto";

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
  options: { answerConcern?: boolean } = {},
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
    // Sin estas tres, la mitad de lo que esta prueba afirma se cumple sola: un cuestionario de
    // preguntas `NON_PERSONAL` no tiene ningún valor que `pii.survey_answer_value` pueda guardar.
    personalCode: "cedula_informante",
    sensitiveCode: "observacion_salud",
    conditionalCode: "cuales_preocupaciones",
  });
  // La versión de cartografía activa del proyecto, si ya la hay: un proyecto tiene una sola activa
  // por índice, y crear una segunda sería pelearse con una garantía correcta para sembrar datos.
  const yaActiva = (
    await db.migrator.execute(sql`
      select id from app.spatial_dataset_version
       where tenant_id = ${w.tenantA.id} and project_id = ${projectId} and is_active
       limit 1
    `)
  ).rows[0] as { id: string } | undefined;
  const dataset =
    yaActiva ??
    (await createSpatialDatasetVersion(db.migrator, {
      tenantId: w.tenantA.id,
      projectId,
      provenanceId: prov,
    }));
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
  if (options.answerConcern !== undefined) {
    await db.migrator.execute(sql`
      insert into app.survey_answer (id, tenant_id, project_id, instance_id, question_id,
                                     boolean_value)
      values (gen_random_uuid(), ${w.tenantA.id}, ${projectId}, ${visit.instanceId},
              ${survey.questionIds.has_concern!}, ${options.answerConcern})
    `);
  }

  // Una cédula con cero inicial y una observación sensible, cada una por el camino que separa su
  // valor: el cascarón en `app` sin valor, el valor en `pii` (ADR-056).
  await createPersonalTextAnswer(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    instanceId: visit.instanceId,
    questionId: survey.questionIds.cedula_informante!,
    text: "0912345678",
  });
  await createPersonalTextAnswer(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    instanceId: visit.instanceId,
    questionId: survey.questionIds.observacion_salud!,
    text: "Declara una condición de salud",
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
    // Dos no personales y dos personales: la cuenta es de respuestas, no de valores legibles.
    expect(list.rows[0]!.answeredCount).toBe(4);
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
    projectSlug: "proyecto-x",
    workspaceBasePath: "/t/acme/p/proyecto-x",
    environment: "test",
    generatedAt: new Date("2026-12-17T12:00:00Z"),
    filtersDescription: "borradores=incluidos",
    filterFields: ["drafts_included"],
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

    // El valor concreto, no una bandera: la cédula existe, está contestada, y lo que sale del
    // modelo es la constancia de que hay respuesta sin la respuesta.
    const cedula = data.responses[0]!.answers.find((line) => line.code === "cedula_informante");
    expect(cedula?.sensitivity).toBe("PERSONAL");
    expect(cedula?.state).toBe("RESERVED");
    expect(cedula?.readable).toBe("");
    const salud = data.responses[0]!.answers.find((line) => line.code === "observacion_salud");
    expect(salud?.state).toBe("RESERVED");

    // Y no está en ninguna otra parte del objeto, que es lo que después se convierte en bytes.
    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain("0912345678");
    expect(serialized).not.toContain("condición de salud");
  });

  /**
   * Quien sí exporta se lleva el valor, y con su cero inicial.
   *
   * Es la otra mitad de la pareja: si la prueba de arriba fuera lo único, pasaría igual con un
   * modelo que no leyera nunca ningún valor personal.
   */
  it("gives coordination the personal value itself, leading zero intact", async () => {
    const ctx = await ctxFor(coordinator);
    const data = await buildResponsesExport(db.runtime, ctx, {}, options);
    const cedula = data.responses[0]!.answers.find((line) => line.code === "cedula_informante");
    expect(cedula?.state).toBe("ANSWERED");
    expect(cedula?.readable).toBe("0912345678");
    const salud = data.responses[0]!.answers.find((line) => line.code === "observacion_salud");
    expect(salud?.readable).toBe("Declara una condición de salud");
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

/**
 * Las regresiones de la revisión del 17 de diciembre.
 *
 * Cada una falla contra la implementación anterior, y eso es lo que las hace valer: una prueba que
 * pasaba igual antes del arreglo no comprueba el arreglo.
 */
describe("what the review of PR #188 found", () => {
  const options = {
    tenantName: "Organización",
    projectName: "Proyecto X",
    projectSlug: "proyecto-x",
    workspaceBasePath: "/t/acme/p/proyecto-x",
    environment: "test",
    generatedAt: new Date("2026-12-17T18:00:00Z"),
    filtersDescription: "borradores=incluidos",
    filterFields: ["drafts_included"],
  };

  /**
   * A2 — un identificador malformado no amplía la selección.
   *
   * `filterSql` convertía un `instanceId` no-UUID en `null`, y `null` quitaba el filtro: la
   * descarga **individual** de `…/no-es-un-uuid/respuestas.csv` entregaba el proyecto entero.
   */
  it("refuses a malformed identifier instead of downloading the whole project", async () => {
    const ctx = await ctxFor(coordinator);
    for (const bad of ["no-es-un-uuid", "' or 1=1 --", ""]) {
      await expect(
        buildResponsesExport(db.runtime, ctx, { instanceId: bad }, options),
      ).rejects.toBeInstanceOf(NotFound);
      await expect(loadSurveyResponseDetail(db.runtime, ctx, bad)).rejects.toBeInstanceOf(NotFound);
    }
  });

  /**
   * A3 — una suelta corregida aparece una vez y con su destino vigente.
   *
   * Las dos filas se siembran con la forma que escribe `linkLooseCapture`: ambas `is_primary`, la
   * segunda apuntando a la primera con `supersedes_link_id`. Leyendo sólo `is_primary` —lo que hacía
   * el `join` anterior— la encuesta salía **dos veces**, una de ellas con el predio anterior al
   * lado del nuevo.
   */
  it("shows a relinked loose capture once, at its live destination", async () => {
    const ctx = await ctxFor(coordinator);
    const prov = (
      await createProvenanceRecord(db.migrator, {
        tenantId: w.tenantA.id,
        projectId: w.projectX.id,
        regime: "DEMO_SIMULATION",
      })
    ).id;
    const survey = await createPublishedSurvey(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
    });
    // La versión de cartografía que ya está activa: una segunda la rechaza el índice que garantiza
    // que un proyecto tiene una sola activa, y ese índice no es un obstáculo de la prueba.
    const activa = (
      await db.migrator.execute(sql`
        select id from app.spatial_dataset_version
         where tenant_id = ${w.tenantA.id} and project_id = ${w.projectX.id} and is_active
         limit 1
      `)
    ).rows[0] as { id: string };
    const viejo = await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      datasetVersionId: activa.id,
      provenanceId: prov,
      parcelCode: "PRED-SUELTA-VIEJO",
    });
    const nuevo = await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      datasetVersionId: activa.id,
      provenanceId: prov,
      parcelCode: "PRED-SUELTA-NUEVO",
    });

    const captureId = randomUUID();
    await db.migrator.execute(sql`
      insert into app.field_loose_capture
        (id, tenant_id, project_id, folio, survey_version_id, captured_by_user_id, provenance_id)
      values (${captureId}, ${w.tenantA.id}, ${w.projectX.id}, 'E-REGRESION-A3',
              ${survey.versionId}, ${technician.id}, ${prov})
    `);
    const primero = randomUUID();
    await db.migrator.execute(sql`
      insert into app.field_loose_capture_link
        (id, tenant_id, project_id, loose_capture_id, link_kind, parcel_id, is_primary,
         supersedes_link_id, linked_by_user_id, reason)
      values (${primero}, ${w.tenantA.id}, ${w.projectX.id}, ${captureId}, 'PARCEL',
              ${viejo.parcelId}, true, null, ${coordinator.id}, 'colocación inicial del folio')
    `);
    await db.migrator.execute(sql`
      insert into app.field_loose_capture_link
        (id, tenant_id, project_id, loose_capture_id, link_kind, parcel_id, is_primary,
         supersedes_link_id, linked_by_user_id, reason)
      values (gen_random_uuid(), ${w.tenantA.id}, ${w.projectX.id}, ${captureId}, 'PARCEL',
              ${nuevo.parcelId}, true, ${primero}, ${coordinator.id}, 'corrección del destino')
    `);
    const instanceId = randomUUID();
    await db.migrator.execute(sql`
      insert into app.survey_instance
        (id, tenant_id, project_id, survey_version_id, respondent_user_id, status, started_at,
         submitted_at, provenance_id, loose_capture_id)
      values (${instanceId}, ${w.tenantA.id}, ${w.projectX.id}, ${survey.versionId},
              ${technician.id}, 'SUBMITTED', now(), now(), ${prov}, ${captureId})
    `);

    const mine = (rows: ReadonlyArray<{ instanceId: string }>) =>
      rows.filter((row) => row.instanceId === instanceId);

    const list = await loadSurveyResponses(db.runtime, ctx, { search: "E-REGRESION-A3" });
    expect(mine(list.rows)).toHaveLength(1);
    expect(list.rows[0]!.parcelCode).toBe("PRED-SUELTA-NUEVO");

    // Y el filtro por el predio definitivo la encuentra, aunque nació sin asignación.
    const porPredio = await loadSurveyResponses(db.runtime, ctx, { search: "PRED-SUELTA-NUEVO" });
    expect(mine(porPredio.rows)).toHaveLength(1);
    const porElViejo = await loadSurveyResponses(db.runtime, ctx, { search: "PRED-SUELTA-VIEJO" });
    expect(mine(porElViejo.rows)).toHaveLength(0);

    const data = await buildResponsesExport(db.runtime, ctx, { instanceId }, options);
    expect(data.responses).toHaveLength(1);
    expect(data.responses[0]!.header.parcelCode).toBe("PRED-SUELTA-NUEVO");
  });

  /**
   * A4 — *No aplica* no es *Sin responder*.
   *
   * La ficha de prueba tiene una pregunta condicionada a la booleana obligatoria, y esa booleana no
   * se contestó. El evaluador del dominio trata una condicionante en blanco como *sí aplica*, que es
   * la dirección segura; en cuanto se responde que **no**, la condicionada deja de aplicar y el
   * vacío deja de ser una omisión del técnico.
   */
  it("tells a question that did not apply from one nobody answered", async () => {
    const ctx = await ctxFor(coordinator);
    const detail = await loadSurveyResponseDetail(db.runtime, ctx, submittedInstanceId);
    const condicionada = detail.answers.find((line) => line.code === "cuales_preocupaciones");
    // Sin la booleana contestada, la pregunta sigue aplicando y el vacío es una omisión.
    expect(condicionada?.state).toBe("UNANSWERED");
    expect(condicionada?.applicable).toBe(true);

    const prov = (
      await createProvenanceRecord(db.migrator, {
        tenantId: w.tenantA.id,
        projectId: w.projectX.id,
        regime: "DEMO_SIMULATION",
      })
    ).id;
    const otra = await seedResponse(
      w.projectX.id,
      "PRED-NO-APLICA",
      (await makePerson("tecnico-no-aplica", "FIELD_TECHNICIAN", w.projectX.id))
        .projectMembershipId!,
      technician.id,
      { answerConcern: false },
    );
    expect(prov).toBeTruthy();

    const conNo = await loadSurveyResponseDetail(db.runtime, ctx, otra);
    const linea = conNo.answers.find((line) => line.code === "cuales_preocupaciones");
    expect(linea?.applicable).toBe(false);
    expect(linea?.state).toBe("NOT_APPLICABLE");
    // Y el «No» de la condicionante es una respuesta, no una celda vacía.
    const booleana = conNo.answers.find((line) => line.code === "has_concern");
    expect(booleana?.state).toBe("ANSWERED");
    expect(booleana?.readable).toBe("boolean.no");
  });

  /**
   * A7 — el rastro lleva los campos del filtro y no sus valores.
   *
   * Un filtro por predio o por folio nombra un sitio y a veces a una familia. La descripción con
   * valores viaja en la cabecera del archivo, donde su lector ya tiene permiso para leerla.
   */
  it("audits which filter fields were used, never their values and never an answer", async () => {
    const ctx = await ctxFor(coordinator);
    await buildResponsesExport(
      db.runtime,
      ctx,
      { search: "E-REGRESION-A3" },
      {
        ...options,
        filtersDescription: "predio/folio=E-REGRESION-A3",
        filterFields: ["search"],
        format: "csv" as const,
      },
    );
    const rows = await db.migrator.execute(sql`
      select details::text as details
        from audit.log
       where tenant_id = ${w.tenantA.id} and action = 'field.responses.exported'
       order by occurred_at desc
       limit 1
    `);
    const details = (rows.rows[0] as { details: string }).details;
    expect(details).toContain("search");
    expect(details).not.toContain("E-REGRESION-A3");
    expect(details).not.toContain("0912345678");
    expect(details).not.toContain("Dijo");
  });

  /**
   * A1 — el archivo trae el conjunto, no la página.
   *
   * 501 instancias sobre la misma visita, que es la forma barata de pasar del techo de pantalla sin
   * levantar 501 campañas. Antes la exportación recorría `list.rows`, recortada a 500: el Excel
   * llegaba con una encuesta de menos y su cabecera decía que traía el filtro entero.
   */
  it("exports every response the filter matches, past the screen's own ceiling", async () => {
    const ctx = await ctxFor(coordinator);
    const before = await loadSurveyResponses(db.runtime, ctx);
    const padding = 501 - before.total;
    expect(padding).toBeGreaterThan(0);

    /*
     * La forma del operativo: predios asignados.
     *
     * Una asignación admite una sola instancia por versión —`survey_instance_assignment_version_idx`,
     * y es correcto—, así que 501 entrevistas son 501 predios con su asignación, su visita y su
     * ficha. Se siembran en cuatro sentencias como migrador, copiando la geometría del predio que ya
     * existe, porque lo que esta prueba mide es la lectura, no la siembra.
     */
    const semilla = (
      await db.migrator.execute(sql`
        select fa.campaign_id, fa.assignee_membership_id, fa.assignee_user_id,
               p.provenance_id, p.side::text as side,
               si.survey_version_id, si.provenance_id as instance_provenance
          from app.survey_instance si
          join app.field_assignment fa on fa.tenant_id = si.tenant_id and fa.id = si.assignment_id
          join app.parcel p on p.tenant_id = fa.tenant_id and p.id = fa.parcel_id
         where si.tenant_id = ${w.tenantA.id} and si.id = ${submittedInstanceId}
      `)
    ).rows[0] as Record<string, string>;

    await db.migrator.execute(sql`
      insert into app.parcel (id, tenant_id, project_id, parcel_code, side, provenance_id)
      select gen_random_uuid(), ${w.tenantA.id}, ${w.projectX.id}, 'PRED-A1-' || n,
             ${semilla.side}::app.parcel_side, ${semilla.provenance_id}
        from generate_series(1, ${padding}) as n
    `);
    await db.migrator.execute(sql`
      insert into app.field_assignment (id, tenant_id, project_id, campaign_id, parcel_id,
                                        assignee_membership_id, assignee_user_id, status,
                                        provenance_id)
      select gen_random_uuid(), ${w.tenantA.id}, ${w.projectX.id}, ${semilla.campaign_id}, p.id,
             ${semilla.assignee_membership_id}, ${semilla.assignee_user_id}, 'COMPLETED',
             ${semilla.provenance_id}
        from app.parcel p
       where p.tenant_id = ${w.tenantA.id} and p.parcel_code like 'PRED-A1-%'
    `);
    await db.migrator.execute(sql`
      insert into app.field_visit (id, tenant_id, project_id, assignment_id, technician_user_id,
                                   status, started_at, completed_at, location_outcome,
                                   provenance_id)
      select gen_random_uuid(), ${w.tenantA.id}, ${w.projectX.id}, fa.id,
             ${semilla.assignee_user_id}, 'COMPLETED', now(), now(), 'not_attempted',
             ${semilla.provenance_id}
        from app.field_assignment fa
        join app.parcel p on p.tenant_id = fa.tenant_id and p.id = fa.parcel_id
       where fa.tenant_id = ${w.tenantA.id} and p.parcel_code like 'PRED-A1-%'
    `);
    await db.migrator.execute(sql`
      insert into app.survey_instance (id, tenant_id, project_id, assignment_id, visit_id,
                                       survey_version_id, respondent_user_id, status, started_at,
                                       submitted_at, provenance_id)
      select gen_random_uuid(), ${w.tenantA.id}, ${w.projectX.id}, fv.assignment_id, fv.id,
             ${semilla.survey_version_id}, ${semilla.assignee_user_id}, 'SUBMITTED', now(), now(),
             ${semilla.instance_provenance}
        from app.field_visit fv
        join app.field_assignment fa on fa.tenant_id = fv.tenant_id and fa.id = fv.assignment_id
        join app.parcel p on p.tenant_id = fa.tenant_id and p.id = fa.parcel_id
       where fv.tenant_id = ${w.tenantA.id} and p.parcel_code like 'PRED-A1-%'
    `);

    const list = await loadSurveyResponses(db.runtime, ctx);
    expect(list.total).toBe(501);
    // La pantalla sigue siendo una pantalla.
    expect(list.rows).toHaveLength(500);

    const data = await buildResponsesExport(db.runtime, ctx, {}, options);
    expect(data.matched).toBe(501);
    expect(data.responses).toHaveLength(501);
    // Y sin repetir ninguna: el orden es estable y la lectura una sola instantánea.
    expect(new Set(data.responses.map((one) => one.header.instanceId)).size).toBe(501);
  });
});
