import { randomUUID } from "node:crypto";

import type { ProjectRole, TenantRole } from "@eia/domain";
import { and, eq, sql } from "drizzle-orm";

import {
  appSchema,
  fieldSchema,
  gisSchema,
  pgasSchema,
  qualitySchema,
  socialSchema,
  type Database,
  piiSchema,
} from "@eia/db";

/**
 * Generic factories (TESTING_STRATEGY.md §1): tenant A / tenant B, projects X / Y / Z, users
 * with role names in their addresses. Never pilot data, never anything resembling a person.
 * Inserts run with the migrator connection (bypasses RLS) to arrange state; assertions then use
 * the runtime connection.
 */
/*
 * Derived from the authorization model rather than re-listed here. The hand-written copy went
 * stale the day `PROJECT_DATA_MANAGER` was added (ADR-030): the role existed, held permissions and
 * had a surface, and no test could create one — so the first test that needed it failed to compile
 * instead of failing on the behaviour it was written for. A role the product has is now a role the
 * factories can make, by construction.
 */
export type TenantRoleName = TenantRole;
export type ProjectRoleName = ProjectRole;

let counter = 0;
const next = () => (++counter).toString(36);

export async function createUser(
  db: Database,
  label: string,
): Promise<{ id: string; email: string }> {
  const id = randomUUID();
  const email = `${label}-${next()}@factory.test`;
  await db.insert(appSchema.user).values({ id, email, name: label });
  return { id, email };
}

export async function createTenant(
  db: Database,
  slug: string,
): Promise<{ id: string; slug: string }> {
  const [row] = await db
    .insert(appSchema.tenant)
    .values({ slug: `${slug}-${next()}`, name: `Tenant ${slug}` })
    .returning({ id: appSchema.tenant.id, slug: appSchema.tenant.slug });
  return row!;
}

export async function createTenantMembership(
  db: Database,
  input: { tenantId: string; userId: string; role: TenantRoleName },
): Promise<{ id: string }> {
  const [row] = await db
    .insert(appSchema.tenantMembership)
    .values({ tenantId: input.tenantId, userId: input.userId, role: input.role, status: "active" })
    .returning({ id: appSchema.tenantMembership.id });
  return row!;
}

export async function createProject(
  db: Database,
  input: { tenantId: string; slug: string },
): Promise<{ id: string; slug: string }> {
  const [row] = await db
    .insert(appSchema.project)
    .values({
      tenantId: input.tenantId,
      slug: `${input.slug}-${next()}`,
      name: `Project ${input.slug}`,
      profileKey: "test_profile",
      profileVersion: "1",
    })
    .returning({ id: appSchema.project.id, slug: appSchema.project.slug });
  return row!;
}

export async function createProjectMembership(
  db: Database,
  input: { tenantId: string; projectId: string; tenantMembershipId: string; role: ProjectRoleName },
): Promise<{ id: string }> {
  const [row] = await db
    .insert(appSchema.projectMembership)
    .values({ ...input, status: "active" })
    .returning({ id: appSchema.projectMembership.id });
  return row!;
}

export async function setTenantCapability(
  db: Database,
  input: { tenantId: string; key: string; entitled: boolean; enabled: boolean },
): Promise<void> {
  await db
    .insert(appSchema.tenantCapability)
    .values({
      tenantId: input.tenantId,
      capabilityKey: input.key,
      entitled: input.entitled,
      enabled: input.enabled,
    })
    .onConflictDoUpdate({
      target: [appSchema.tenantCapability.tenantId, appSchema.tenantCapability.capabilityKey],
      set: { entitled: input.entitled, enabled: input.enabled },
    });
}

export interface TwoTenantWorld {
  readonly tenantA: { id: string; slug: string };
  readonly tenantB: { id: string; slug: string };
  readonly ownerA: { id: string; email: string; membershipId: string };
  readonly adminA: { id: string; email: string; membershipId: string };
  readonly memberA: { id: string; email: string; membershipId: string };
  readonly ownerB: { id: string; email: string; membershipId: string };
  readonly projectX: { id: string; slug: string }; // tenant A, memberA is VIEWER
  readonly projectY: { id: string; slug: string }; // tenant A, memberA has no membership
  readonly projectZ: { id: string; slug: string }; // tenant B
  readonly memberAProjectXMembershipId: string;
}

/** Two tenants, three users in A (owner, admin, member), one owner in B, three projects. */
export async function seedTwoTenantWorld(db: Database): Promise<TwoTenantWorld> {
  const tenantA = await createTenant(db, "tenant-a");
  const tenantB = await createTenant(db, "tenant-b");
  const ownerAUser = await createUser(db, "owner-a");
  const adminAUser = await createUser(db, "admin-a");
  const memberAUser = await createUser(db, "member-a");
  const ownerBUser = await createUser(db, "owner-b");
  const ownerA = await createTenantMembership(db, {
    tenantId: tenantA.id,
    userId: ownerAUser.id,
    role: "OWNER",
  });
  const adminA = await createTenantMembership(db, {
    tenantId: tenantA.id,
    userId: adminAUser.id,
    role: "ADMIN",
  });
  const memberA = await createTenantMembership(db, {
    tenantId: tenantA.id,
    userId: memberAUser.id,
    role: "MEMBER",
  });
  const ownerB = await createTenantMembership(db, {
    tenantId: tenantB.id,
    userId: ownerBUser.id,
    role: "OWNER",
  });
  const projectX = await createProject(db, { tenantId: tenantA.id, slug: "project-x" });
  const projectY = await createProject(db, { tenantId: tenantA.id, slug: "project-y" });
  const projectZ = await createProject(db, { tenantId: tenantB.id, slug: "project-z" });
  const pm = await createProjectMembership(db, {
    tenantId: tenantA.id,
    projectId: projectX.id,
    tenantMembershipId: memberA.id,
    role: "VIEWER",
  });
  for (const tenantId of [tenantA.id, tenantB.id]) {
    for (const key of [
      "core.projects",
      "gis.maps",
      "gis.parcels",
      "quality.document_gate",
      "client.portal",
    ]) {
      await setTenantCapability(db, { tenantId, key, entitled: true, enabled: true });
    }
  }
  return {
    tenantA,
    tenantB,
    ownerA: { ...ownerAUser, membershipId: ownerA.id },
    adminA: { ...adminAUser, membershipId: adminA.id },
    memberA: { ...memberAUser, membershipId: memberA.id },
    ownerB: { ...ownerBUser, membershipId: ownerB.id },
    projectX,
    projectY,
    projectZ,
    memberAProjectXMembershipId: pm.id,
  };
}

/* ---------------------------------------------------------------------------------------------
 * Slice 1 factories: provenance-bearing project data.
 * ------------------------------------------------------------------------------------------- */

export async function createProvenanceRecord(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    regime?: "HISTORICAL_OBSERVED" | "LIVE_OPERATIONAL" | "DEMO_SIMULATION";
    title?: string;
    capturedAt?: Date;
  },
): Promise<{ id: string }> {
  const id = randomUUID();
  await db.insert(appSchema.provenanceRecord).values({
    id,
    tenantId: input.tenantId,
    projectId: input.projectId,
    regime: input.regime ?? "DEMO_SIMULATION",
    origin: "SYSTEM_GENERATED",
    transformations: ["ORIGINAL"],
    granularity: "AGGREGATE",
    title: input.title ?? `Provenance ${next()}`,
    note: "Factory record for isolation tests.",
    capturedAt: input.capturedAt ?? null,
    validationState: "PENDING",
  });
  return { id };
}

export async function createMetricSnapshot(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    key?:
      | "universe_estimated"
      | "surveys_complete"
      | "parcels_pending"
      | "corridor_length_km"
      | "consultation_participants";
    value?: number;
  },
): Promise<{ id: string }> {
  const id = randomUUID();
  await db.insert(appSchema.metricSnapshot).values({
    id,
    tenantId: input.tenantId,
    projectId: input.projectId,
    key: input.key ?? "universe_estimated",
    numericValue: String(input.value ?? 141),
    note: "factory",
    displayOrder: 0,
    provenanceId: input.provenanceId,
  });
  return { id };
}

/* ---------------------------------------------------------------------------------------------
 * Slice 2 factories: spatial datasets, parcels and geometry.
 *
 * Geometry is written through PostGIS (`ST_GeomFromText`) rather than as literal WKB, so the
 * tests exercise the same path the seeder uses: canonical `EPSG:4326` storage, with metres
 * measured by transforming into the dataset's own analysis CRS.
 * ------------------------------------------------------------------------------------------- */

/** A small square around a lon/lat, in degrees. Enough to be a valid, non-degenerate polygon. */
export function squareAround(lon: number, lat: number, sizeDeg = 0.002): string {
  const half = sizeDeg / 2;
  const ring = [
    [lon - half, lat - half],
    [lon + half, lat - half],
    [lon + half, lat + half],
    [lon - half, lat + half],
    [lon - half, lat - half],
  ];
  return `POLYGON((${ring.map(([x, y]) => `${x} ${y}`).join(",")}))`;
}

export async function createSpatialDatasetVersion(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    kind?: "alignment" | "parcels" | "affectations";
    versionLabel?: string;
    isActive?: boolean;
    supersedesVersionId?: string | null;
    origin?: "generated" | "imported" | "field_captured";
    generatorVersion?: string | null;
    datasetId?: string;
    /** EPSG the geometry arrived in. Canonical storage by default. */
    sourceSrid?: number;
    /** Projected EPSG this dataset's metres are measured in. UTM 17S by default. */
    analysisSrid?: number;
  },
): Promise<{ id: string; datasetId: string }> {
  const kind = input.kind ?? "parcels";
  let datasetId = input.datasetId;
  if (!datasetId) {
    const existing = await db
      .select({ id: gisSchema.spatialDataset.id })
      .from(gisSchema.spatialDataset)
      .where(
        and(
          eq(gisSchema.spatialDataset.tenantId, input.tenantId),
          eq(gisSchema.spatialDataset.projectId, input.projectId),
          eq(gisSchema.spatialDataset.kind, kind),
        ),
      );
    datasetId = existing[0]?.id;
    if (!datasetId) {
      datasetId = randomUUID();
      await db.insert(gisSchema.spatialDataset).values({
        id: datasetId,
        tenantId: input.tenantId,
        projectId: input.projectId,
        kind,
        label: `Factory ${kind} ${next()}`,
      });
    }
  }
  const id = randomUUID();
  const origin = input.origin ?? "generated";
  await db.insert(gisSchema.spatialDatasetVersion).values({
    id,
    tenantId: input.tenantId,
    projectId: input.projectId,
    datasetId,
    versionLabel: input.versionLabel ?? `${kind}_v${next()}`,
    origin,
    sourceSrid: input.sourceSrid ?? 4326,
    analysisSrid: input.analysisSrid ?? 32717,
    generatorVersion:
      input.generatorVersion === undefined
        ? origin === "generated"
          ? "corridor-generator@1"
          : null
        : input.generatorVersion,
    featureCount: 1,
    isActive: input.isActive ?? true,
    supersedesVersionId: input.supersedesVersionId ?? null,
    producedAt: new Date(),
    provenanceId: input.provenanceId,
  });
  return { id, datasetId };
}

export async function createParcelWithGeometry(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    datasetVersionId: string;
    parcelCode?: string;
    lon?: number;
    lat?: number;
    isActive?: boolean;
    parcelId?: string;
    /** Where this parcel's area is measured. Defaults to UTM 17S, like the pilot. */
    analysisSrid?: number;
    /**
     * The geometry, as WKT, when the default square will not do.
     *
     * Twenty of the study's 141 parcels are multi-part and rings can enclose holes, so the map
     * read models have to be tested against both. A factory that could only make squares meant
     * those paths were only ever exercised by hand.
     */
    wkt?: string;
  },
): Promise<{ parcelId: string; geometryId: string }> {
  const parcelId = input.parcelId ?? randomUUID();
  if (!input.parcelId) {
    await db.insert(gisSchema.parcel).values({
      id: parcelId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      parcelCode: input.parcelCode ?? `PRED-FAC-${String(next()).padStart(3, "0")}`,
      sectorLabel: "Tramo 1",
      side: "left",
      status: "confirmed",
      chainageM: "100.0",
      chainageMethod: "frontage_midpoint",
      frontageM: "60.0",
      provenanceId: input.provenanceId,
    });
  }
  const wkt = input.wkt ?? squareAround(input.lon ?? -78.93, input.lat ?? -4.07);
  const analysisSrid = input.analysisSrid ?? 32717;
  const geometryId = randomUUID();
  // Canonical geometry goes in as 4326; the area is measured by transforming into the analysis
  // CRS, which is the same thing the seeder does.
  await db.execute(sql`
    insert into app.parcel_geometry
      (id, tenant_id, project_id, parcel_id, dataset_version_id, geom, area_m2, is_active,
       provenance_id)
    values (
      ${geometryId}, ${input.tenantId}, ${input.projectId}, ${parcelId}, ${input.datasetVersionId},
      ST_Multi(ST_GeomFromText(${wkt}, 4326)),
      ST_Area(ST_Transform(ST_GeomFromText(${wkt}, 4326), ${sql.raw(String(analysisSrid))})),
      ${input.isActive ?? true},
      ${input.provenanceId}
    )
  `);
  return { parcelId, geometryId };
}

/* ---------------------------------------------------------------------------------------------
 * Slice 3 factories: campaigns, assignments, visits and responses.
 * ------------------------------------------------------------------------------------------- */

export interface SeededQuestionnaire {
  readonly templateId: string;
  readonly versionId: string;
  readonly questionIds: Readonly<Record<string, string>>;
  readonly optionIds: Readonly<Record<string, string>>;
}

/**
 * A tiny published questionnaire: one single-choice question and one required boolean.
 *
 * Published through the same path the application uses — insert as DRAFT, write questions, then
 * flip to PUBLISHED — because the immutability triggers refuse edits afterwards and a factory that
 * bypassed them would be testing a database nobody runs.
 */
export async function createPublishedSurvey(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    templateId?: string;
    versionLabel?: string;
    /** Option codes of the single-choice question; lets a v2 differ from a v1. */
    optionCodes?: ReadonlyArray<string>;
    questionCode?: string;
    /**
     * Add a `LONG_TEXT` question before publishing. It has to happen before, not after: a published
     * version is immutable and the trigger refuses the edit, which is exactly the guarantee a
     * factory must not work around.
     */
    openTextCode?: string;
    /**
     * Add an `INTEGER` question before publishing, for the same reason and with the same timing.
     * Off by default, so every existing fixture keeps the questionnaire it had.
     */
    numericCode?: string;
    /**
     * Preguntas **personales** y **sensibles** de verdad, antes de publicar.
     *
     * Sin ellas, una prueba que afirma proteger valores personales se cumple sola: un cuestionario
     * cuyas preguntas son todas `NON_PERSONAL` no tiene ningún valor que `pii.survey_answer_value`
     * pueda guardar, de modo que «el archivo no trae datos personales» es cierto porque no hay
     * ninguno, no porque algo los retenga (ADR-056, ADR-059 §3).
     *
     * `personalCode` es un `SHORT_TEXT` clasificado `PERSONAL` —una cédula con cero inicial, el caso
     * que §9.2 obliga a conservar como texto— y `sensitiveCode` uno clasificado `SENSITIVE`.
     */
    personalCode?: string;
    sensitiveCode?: string;
    /**
     * Una pregunta **condicionada** a la booleana `has_concern`, para que *No aplica* se pueda
     * distinguir de *Sin responder* con el mismo evaluador que valida una ficha (ADR-059 §8.1).
     */
    conditionalCode?: string;
    /**
     * Publish the same questions in a second language. Also before the flip: a translation is part
     * of the definition (ADR-029), so the same trigger refuses it afterwards.
     */
    translations?: {
      locale: string;
      questions: Readonly<Record<string, { prompt: string; helpText?: string | null }>>;
      options?: Readonly<Record<string, string>>;
    };
  },
): Promise<SeededQuestionnaire> {
  const templateId = input.templateId ?? randomUUID();
  if (!input.templateId) {
    await db.insert(fieldSchema.surveyTemplate).values({
      id: templateId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      key: `tmpl_${next()}`,
      name: `Cuestionario ${next()}`,
      description: null,
    });
  }

  const versionId = randomUUID();
  await db.insert(fieldSchema.surveyVersion).values({
    id: versionId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    templateId,
    versionLabel: input.versionLabel ?? `v${next()}`,
    status: "DRAFT",
    provenanceId: input.provenanceId,
  });

  const questionCode = input.questionCode ?? "tenure_category";
  const choiceId = randomUUID();
  await db.insert(fieldSchema.surveyQuestion).values({
    id: choiceId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    versionId,
    code: questionCode,
    ordinal: 0,
    type: "SINGLE_CHOICE",
    prompt: "¿Relación con el predio?",
    helpText: null,
    required: false,
    sensitivity: "NON_PERSONAL",
  });

  const optionIds: Record<string, string> = {};
  const codes = input.optionCodes ?? ["owner_occupier", "tenant"];
  for (const [ordinal, code] of codes.entries()) {
    const optionId = randomUUID();
    optionIds[code] = optionId;
    await db.insert(fieldSchema.surveyOption).values({
      id: optionId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      questionId: choiceId,
      code,
      label: code,
      ordinal,
    });
  }

  const requiredId = randomUUID();
  await db.insert(fieldSchema.surveyQuestion).values({
    id: requiredId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    versionId,
    code: "has_concern",
    ordinal: 1,
    type: "BOOLEAN",
    prompt: "¿Tiene alguna preocupación?",
    helpText: null,
    required: true,
    sensitivity: "NON_PERSONAL",
  });

  // A multi-choice question too, so `survey_answer_option` — the eleventh Slice 3 table, whose
  // rows carry a selection and therefore inherit an individual's visibility — has something for
  // the isolation suite to try to read across a boundary.
  const multiId = randomUUID();
  await db.insert(fieldSchema.surveyQuestion).values({
    id: multiId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    versionId,
    code: "services_present",
    ordinal: 2,
    type: "MULTI_CHOICE",
    prompt: "¿Qué servicios hay en el sector?",
    helpText: null,
    required: false,
    sensitivity: "NON_PERSONAL",
  });
  for (const [ordinal, code] of ["water", "power"].entries()) {
    const optionId = randomUUID();
    optionIds[`services_${code}`] = optionId;
    await db.insert(fieldSchema.surveyOption).values({
      id: optionId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      questionId: multiId,
      code,
      label: code,
      ordinal,
    });
  }

  const numericId = input.numericCode ? randomUUID() : null;
  if (numericId && input.numericCode) {
    await db.insert(fieldSchema.surveyQuestion).values({
      id: numericId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      versionId,
      code: input.numericCode,
      ordinal: 3,
      type: "INTEGER",
      prompt: "¿Cuántas personas habitan el predio?",
      helpText: null,
      required: false,
      sensitivity: "NON_PERSONAL",
    });
  }

  const personalId = input.personalCode ? randomUUID() : null;
  if (personalId && input.personalCode) {
    await db.insert(fieldSchema.surveyQuestion).values({
      id: personalId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      versionId,
      code: input.personalCode,
      ordinal: 40,
      type: "SHORT_TEXT",
      prompt: "Cédula del informante",
      helpText: null,
      required: false,
      sensitivity: "PERSONAL",
    });
  }

  const sensitiveId = input.sensitiveCode ? randomUUID() : null;
  if (sensitiveId && input.sensitiveCode) {
    await db.insert(fieldSchema.surveyQuestion).values({
      id: sensitiveId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      versionId,
      code: input.sensitiveCode,
      ordinal: 41,
      type: "SHORT_TEXT",
      prompt: "Observación de salud declarada por el informante",
      helpText: null,
      required: false,
      sensitivity: "SENSITIVE",
    });
  }

  const conditionalId = input.conditionalCode ? randomUUID() : null;
  if (conditionalId && input.conditionalCode) {
    await db.insert(fieldSchema.surveyQuestion).values({
      id: conditionalId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      versionId,
      code: input.conditionalCode,
      ordinal: 42,
      type: "LONG_TEXT",
      prompt: "¿Cuáles?",
      helpText: null,
      required: false,
      sensitivity: "NON_PERSONAL",
      // Se hace sólo si la booleana obligatoria se contestó que sí. Un «No» en aquélla deja ésta
      // fuera de la ficha, y entonces el vacío no es una omisión del técnico.
      appliesWhen: { whenQuestionCode: "has_concern", anyOfOptionCodes: ["true"] },
    });
  }

  const openText = input.openTextCode
    ? await addOpenTextQuestion(db, {
        tenantId: input.tenantId,
        projectId: input.projectId,
        versionId,
        code: input.openTextCode,
      })
    : null;

  const questionIds = {
    [questionCode]: choiceId,
    has_concern: requiredId,
    services_present: multiId,
    ...(openText && input.openTextCode ? { [input.openTextCode]: openText.questionId } : {}),
    ...(numericId && input.numericCode ? { [input.numericCode]: numericId } : {}),
    ...(personalId && input.personalCode ? { [input.personalCode]: personalId } : {}),
    ...(sensitiveId && input.sensitiveCode ? { [input.sensitiveCode]: sensitiveId } : {}),
    ...(conditionalId && input.conditionalCode ? { [input.conditionalCode]: conditionalId } : {}),
  };

  if (input.translations) {
    await addSurveyTranslations(db, {
      tenantId: input.tenantId,
      projectId: input.projectId,
      locale: input.translations.locale,
      questions: input.translations.questions,
      options: input.translations.options ?? {},
      questionIds,
      optionIds,
    });
  }

  await db
    .update(fieldSchema.surveyVersion)
    .set({ status: "PUBLISHED", publishedAt: new Date(), definitionHash: `hash_${next()}` })
    .where(eq(fieldSchema.surveyVersion.id, versionId));

  return {
    templateId,
    versionId,
    questionIds,
    optionIds,
  };
}

/**
 * One open-text answer on an existing instance, plus the question it answers.
 *
 * The stock questionnaire has no open-text question — Slice 3 did not need one — so this adds a
 * `LONG_TEXT` question to a *draft* version and returns both ids. Publishing is the caller's job,
 * because a published version is immutable and the order matters.
 */
export async function addOpenTextQuestion(
  db: Database,
  input: { tenantId: string; projectId: string; versionId: string; code?: string },
): Promise<{ questionId: string }> {
  const questionId = randomUUID();
  const ordinal = await db.execute(sql`
    select coalesce(max(ordinal), -1) + 1 as next from app.survey_question
     where tenant_id = ${input.tenantId} and version_id = ${input.versionId}
  `);
  await db.insert(fieldSchema.surveyQuestion).values({
    id: questionId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    versionId: input.versionId,
    code: input.code ?? `open_${next()}`,
    prompt: "Describa su preocupación en sus propias palabras",
    type: "LONG_TEXT",
    required: false,
    sensitivity: "NON_PERSONAL",
    ordinal: Number((ordinal.rows[0] as { next: number }).next),
  });
  return { questionId };
}

/** One answer carrying text. The shape a classification and a review are made about. */
export async function createTextAnswer(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    instanceId: string;
    questionId: string;
    text: string;
  },
): Promise<{ answerId: string }> {
  const answerId = randomUUID();
  await db.insert(fieldSchema.surveyAnswer).values({
    id: answerId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    instanceId: input.instanceId,
    questionId: input.questionId,
    textValue: input.text,
  });
  return { answerId };
}

/**
 * Una respuesta a una pregunta **personal o sensible**, por el camino que de verdad la separa.
 *
 * Dos filas, y el reparto es la prueba: el cascarón va a `app.survey_answer` con **todas** sus
 * columnas de valor en NULL, y el valor a `pii.survey_answer_value` (TD-137, ADR-056). Una fixture
 * que escribiera el texto en `app` probaría un modelo que esta base no tiene, y la aserción «el
 * archivo no trae datos personales» se cumpliría porque el dato nunca estuvo donde se protege.
 */
export async function createPersonalTextAnswer(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    instanceId: string;
    questionId: string;
    text: string;
  },
): Promise<{ answerId: string }> {
  const answerId = randomUUID();
  await db.insert(fieldSchema.surveyAnswer).values({
    id: answerId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    instanceId: input.instanceId,
    questionId: input.questionId,
  });
  await db.insert(piiSchema.surveyAnswerPersonalValue).values({
    answerId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    instanceId: input.instanceId,
    questionId: input.questionId,
    textValue: input.text,
  });
  return { answerId };
}

/**
 * A multi-choice answer and its selections, written the way the model requires: the
 * `survey_answer` row carries no typed value at all, and each choice is a `survey_answer_option`.
 */
export async function createMultiChoiceAnswer(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    instanceId: string;
    questionId: string;
    optionIds: ReadonlyArray<string>;
  },
): Promise<{ answerId: string }> {
  const answerId = randomUUID();
  await db.insert(fieldSchema.surveyAnswer).values({
    id: answerId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    instanceId: input.instanceId,
    questionId: input.questionId,
  });
  for (const optionId of input.optionIds) {
    await db.insert(fieldSchema.surveyAnswerOption).values({
      id: randomUUID(),
      tenantId: input.tenantId,
      projectId: input.projectId,
      answerId,
      optionId,
    });
  }
  return { answerId };
}

export async function createCampaign(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    surveyVersionId: string;
    status?: "DRAFT" | "ACTIVE" | "CLOSED";
    name?: string;
    /** `EIA_FIELD_MOBILE` is the channel that declares offline support (Production V1 Wave 1). */
    captureChannel?: "NATIVE_WEB" | "EIA_FIELD_MOBILE";
  },
): Promise<{ id: string }> {
  const id = randomUUID();
  const status = input.status ?? "ACTIVE";
  await db.insert(fieldSchema.surveyCampaign).values({
    id,
    tenantId: input.tenantId,
    projectId: input.projectId,
    name: input.name ?? `Campaña ${next()}`,
    surveyVersionId: input.surveyVersionId,
    status,
    captureChannel: input.captureChannel ?? "NATIVE_WEB",
    offlineModeAtActivation: status === "DRAFT" ? null : "disabled",
    activatedAt: status === "DRAFT" ? null : new Date(),
    provenanceId: input.provenanceId,
  });
  return { id };
}

export async function createAssignment(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    campaignId: string;
    parcelId: string;
    assigneeMembershipId: string;
    assigneeUserId: string;
    status?: "PENDING" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  },
): Promise<{ id: string }> {
  const id = randomUUID();
  await db.insert(fieldSchema.fieldAssignment).values({
    id,
    tenantId: input.tenantId,
    projectId: input.projectId,
    campaignId: input.campaignId,
    parcelId: input.parcelId,
    assigneeMembershipId: input.assigneeMembershipId,
    assigneeUserId: input.assigneeUserId,
    status: input.status ?? "PENDING",
    provenanceId: input.provenanceId,
  });
  return { id };
}

export async function createVisitWithInstance(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    assignmentId: string;
    technicianUserId: string;
    surveyVersionId: string;
    submitted?: boolean;
  },
): Promise<{ visitId: string; instanceId: string }> {
  const visitId = randomUUID();
  await db.execute(sql`
    insert into app.field_visit
      (id, tenant_id, project_id, assignment_id, technician_user_id, status, started_at,
       completed_at, location_outcome, provenance_id)
    values (${visitId}, ${input.tenantId}, ${input.projectId}, ${input.assignmentId},
            ${input.technicianUserId}, 'COMPLETED', now(), now(), 'not_attempted',
            ${input.provenanceId})
  `);

  const instanceId = randomUUID();
  await db.insert(fieldSchema.surveyInstance).values({
    id: instanceId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    assignmentId: input.assignmentId,
    visitId,
    surveyVersionId: input.surveyVersionId,
    respondentUserId: input.technicianUserId,
    status: "IN_PROGRESS",
    provenanceId: input.provenanceId,
  });
  if (input.submitted) {
    await db
      .update(fieldSchema.surveyInstance)
      .set({ status: "SUBMITTED", submittedAt: new Date() })
      .where(eq(fieldSchema.surveyInstance.id, instanceId));
  }
  return { visitId, instanceId };
}

/* ---------------------------------------------------------------------------------------------
 * Slice 4 factories: taxonomies, classification runs, proposals and reviews.
 * ------------------------------------------------------------------------------------------- */

export interface SeededTaxonomy {
  readonly taxonomyId: string;
  readonly versionId: string;
  readonly versionLabel: string;
  readonly categoryIds: Readonly<Record<string, string>>;
}

/**
 * A published taxonomy version.
 *
 * Published the way the application publishes one — insert DRAFT, write categories, flip to
 * PUBLISHED — because the immutability triggers refuse category writes afterwards, and a factory
 * that bypassed them would be exercising a database nobody runs.
 */
export async function createPublishedTaxonomy(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    taxonomyId?: string;
    versionLabel?: string;
    /** Codes of this version. `OTHER` is appended when absent: a scheme needs a residual. */
    codes?: ReadonlyArray<string>;
    sourceNote?: string;
  },
): Promise<SeededTaxonomy> {
  const taxonomyId = input.taxonomyId ?? randomUUID();
  if (!input.taxonomyId) {
    await db.insert(socialSchema.taxonomy).values({
      id: taxonomyId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      key: `tax_${next()}`,
      name: `Esquema ${next()}`,
      description: null,
    });
  }

  const versionId = randomUUID();
  const versionLabel = input.versionLabel ?? `v${next()}`;
  await db.insert(socialSchema.taxonomyVersion).values({
    id: versionId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    taxonomyId,
    versionLabel,
    status: "DRAFT",
    sourceNote: input.sourceNote ?? "DEMO / RECONSTRUIDA",
    provenanceId: input.provenanceId,
  });

  const codes = [...(input.codes ?? ["TOPIC_A", "TOPIC_B"])];
  if (!codes.includes("OTHER")) codes.push("OTHER");

  const categoryIds: Record<string, string> = {};
  for (const [ordinal, code] of codes.entries()) {
    const id = randomUUID();
    categoryIds[code] = id;
    await db.insert(socialSchema.taxonomyCategory).values({
      id,
      tenantId: input.tenantId,
      projectId: input.projectId,
      versionId,
      code,
      label: code.toLowerCase(),
      description: `Definición de la categoría ${code} para pruebas.`,
      ordinal,
    });
  }

  await db
    .update(socialSchema.taxonomyVersion)
    .set({
      status: "PUBLISHED",
      publishedAt: new Date(),
      definitionHash: `hash_${next()}`,
    })
    .where(eq(socialSchema.taxonomyVersion.id, versionId));

  return { taxonomyId, versionId, versionLabel, categoryIds };
}

export async function createClassificationRun(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    taxonomyVersionId: string;
    surveyVersionId: string;
    questionId: string;
    initiatedByUserId: string;
    requestedModel?: string;
    classifierKind?: string;
    promptVersion?: string;
    promptHash?: string;
  },
): Promise<{ id: string }> {
  const id = randomUUID();
  await db.insert(socialSchema.classificationRun).values({
    id,
    tenantId: input.tenantId,
    projectId: input.projectId,
    taxonomyVersionId: input.taxonomyVersionId,
    sourceSurveyVersionId: input.surveyVersionId,
    sourceQuestionId: input.questionId,
    requestedModel: input.requestedModel ?? "fake/deterministic",
    classifierKind: input.classifierKind ?? "fake",
    promptVersion: input.promptVersion ?? "social-open-coding@1",
    promptHash: input.promptHash ?? "0000000000000000",
    status: "PENDING",
    initiatedByUserId: input.initiatedByUserId,
    provenanceId: input.provenanceId,
  });
  return { id };
}

export async function createAiClassification(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    runId: string;
    answerId: string;
    status?: "PENDING" | "PROCESSING" | "SUCCEEDED" | "FAILED";
    confidence?: number | null;
    categoryIds?: ReadonlyArray<string>;
  },
): Promise<{ id: string }> {
  const id = randomUUID();
  await db.insert(socialSchema.aiClassification).values({
    id,
    tenantId: input.tenantId,
    projectId: input.projectId,
    runId: input.runId,
    answerId: input.answerId,
    status: input.status ?? "SUCCEEDED",
    confidence: input.confidence === undefined ? "0.850" : (input.confidence?.toFixed(3) ?? null),
    provenanceId: input.provenanceId,
  });
  for (const categoryId of input.categoryIds ?? []) {
    await db.insert(socialSchema.aiClassificationCategory).values({
      id: randomUUID(),
      tenantId: input.tenantId,
      projectId: input.projectId,
      classificationId: id,
      categoryId,
    });
  }
  return { id };
}

export async function createHumanReview(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    classificationId: string;
    answerId: string;
    taxonomyVersionId: string;
    reviewerUserId: string;
    reviewerMembershipId: string;
    decision?: "ACCEPTED" | "CORRECTED";
    categoryIds?: ReadonlyArray<string>;
  },
): Promise<{ id: string }> {
  const id = randomUUID();
  // One transaction, like the use-case: a review's categories are written with it, and the
  // finality trigger refuses a later transaction touching them. A factory that wrote them
  // separately would be exercising a path the application never takes.
  await db.transaction(async (tx) => {
    await tx.insert(socialSchema.humanReview).values({
      id,
      tenantId: input.tenantId,
      projectId: input.projectId,
      classificationId: input.classificationId,
      answerId: input.answerId,
      taxonomyVersionId: input.taxonomyVersionId,
      reviewerUserId: input.reviewerUserId,
      reviewerMembershipId: input.reviewerMembershipId,
      decision: input.decision ?? "ACCEPTED",
      provenanceId: input.provenanceId,
    });
    for (const categoryId of input.categoryIds ?? []) {
      await tx.insert(socialSchema.humanReviewCategory).values({
        id: randomUUID(),
        tenantId: input.tenantId,
        projectId: input.projectId,
        reviewId: id,
        categoryId,
      });
    }
  });
  return { id };
}

// ---------------------------------------------------------------------------------------------
// Quality Gate (Slice 5)
// ---------------------------------------------------------------------------------------------

/**
 * One extracted statement from a project's corpus.
 *
 * The default is a number because most rules compare counts; exactly one value must be set, which
 * the CHECK in migration 0019 enforces and this factory respects rather than works around.
 */
export async function createDocumentAssertion(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    key?: string;
    sourceRef?: string;
    valueText?: string;
    valueNumber?: number;
    valueDate?: string;
    valueBoolean?: boolean;
    quote?: string;
    qualifier?: string;
  },
): Promise<{ id: string }> {
  const id = randomUUID();
  const hasValue =
    input.valueText !== undefined ||
    input.valueNumber !== undefined ||
    input.valueDate !== undefined ||
    input.valueBoolean !== undefined;
  await db.insert(qualitySchema.documentAssertion).values({
    id,
    tenantId: input.tenantId,
    projectId: input.projectId,
    key: input.key ?? `fixture.value_${next()}`,
    sourceKind: "RECONSTRUCTED_CORPUS",
    sourceRef: input.sourceRef ?? `Documento ${next()}`,
    valueText: input.valueText ?? null,
    valueNumber:
      input.valueNumber !== undefined ? String(input.valueNumber) : hasValue ? null : "1",
    valueDate: input.valueDate ?? null,
    valueBoolean: input.valueBoolean ?? null,
    quote: input.quote ?? null,
    qualifier: input.qualifier ?? null,
    provenanceId: input.provenanceId,
  });
  return { id };
}

/**
 * A finding with its two sources, written in **one transaction**.
 *
 * The deferred constraint trigger checks the pair at commit, so a factory that wrote the finding
 * and its evidence separately would be refused — correctly. The same lesson `createHumanReview`
 * learned one slice ago.
 */
export async function createQualityFinding(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    userId: string;
    findingCode?: string;
    fingerprint?: string;
    requirementKey?: string;
    requirementVersion?: string;
    severity?: "high" | "medium" | "low";
    state?: "OPEN" | "UNDER_REVIEW" | "ACCEPTED" | "DISMISSED" | "RESOLVED";
  },
): Promise<{ id: string; runId: string; findingCode: string }> {
  const runId = randomUUID();
  const findingId = randomUUID();
  const findingCode = input.findingCode ?? `QG-${String(next()).padStart(3, "0")}`;
  await db.transaction(async (tx) => {
    await tx.insert(qualitySchema.qualityRun).values({
      id: runId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      trigger: "MANUAL",
      requirements: [`${input.requirementKey ?? "rule.affectation_count"}@1`],
      status: "COMPLETED",
      initiatedByUserId: input.userId,
      provenanceId: input.provenanceId,
    });
    await tx.insert(qualitySchema.qualityFinding).values({
      id: findingId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      findingCode,
      fingerprint: input.fingerprint ?? `fixture|${findingId}`,
      firstRunId: runId,
      lastRunId: runId,
      requirementKey: input.requirementKey ?? "rule.affectation_count",
      requirementVersion: input.requirementVersion ?? "1",
      type: "NUMERICAL_MISMATCH",
      severity: input.severity ?? "high",
      state: input.state ?? "OPEN",
      title: "Posible inconsistencia entre dos fuentes",
      explanation: "Dos documentos declaran cifras distintas para el mismo universo.",
      whyFlagged: "Ambas cifras quedan en duda mientras no se determine cuál rige.",
      suggestedAction: "Contrastar las dos fuentes y dejar constancia del criterio.",
      provenanceId: input.provenanceId,
    });
    for (const [ordinal, role] of (["SOURCE_A", "SOURCE_B"] as const).entries()) {
      await tx.insert(qualitySchema.findingEvidence).values({
        id: randomUUID(),
        tenantId: input.tenantId,
        projectId: input.projectId,
        findingId,
        role,
        locator: { kind: "project", field: "locationLabel" },
        label: `Fuente ${role === "SOURCE_A" ? "A" : "B"}`,
        quote: role === "SOURCE_A" ? "71" : "70",
        ordinal,
      });
    }
  });
  return { id: findingId, runId, findingCode };
}

export async function createSpecialistReview(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    findingId: string;
    reviewerUserId: string;
    decision?:
      "START_REVIEW" | "ACCEPT" | "DISMISS" | "RESOLVE" | "REQUEST_INTERDISCIPLINARY" | "REOPEN";
    fromState?: "OPEN" | "UNDER_REVIEW" | "ACCEPTED" | "DISMISSED" | "RESOLVED";
    toState?: "OPEN" | "UNDER_REVIEW" | "ACCEPTED" | "DISMISSED" | "RESOLVED";
    justification?: string;
  },
): Promise<{ id: string }> {
  const id = randomUUID();
  await db.insert(qualitySchema.specialistReview).values({
    id,
    tenantId: input.tenantId,
    projectId: input.projectId,
    findingId: input.findingId,
    decision: input.decision ?? "DISMISS",
    fromState: input.fromState ?? "OPEN",
    toState: input.toState ?? "DISMISSED",
    justification: input.justification ?? "Contrastado con la fuente vigente del expediente.",
    reviewerUserId: input.reviewerUserId,
  });
  return { id };
}

/* ---------------------------------------------------------------------------------------------
 * Client portal factories: the aggregate, geographic and plan-shaped inputs a publication is
 * built from. Nothing here resembles a person, a parcel owner or a response.
 * ------------------------------------------------------------------------------------------- */

/** A short two-segment centreline near the given point. Nobody's road; a valid MultiLineString. */
/**
 * Publish a questionnaire in a second language.
 *
 * Must run **before** the version is published: a translation is part of the definition and the
 * `survey_definition_frozen` trigger refuses it afterwards (ADR-029). A factory that worked around
 * that would be testing a database nobody runs.
 */
export async function addSurveyTranslations(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    locale: string;
    questions: Readonly<Record<string, { prompt: string; helpText?: string | null }>>;
    options?: Readonly<Record<string, string>>;
    questionIds: Readonly<Record<string, string>>;
    optionIds?: Readonly<Record<string, string>>;
  },
): Promise<void> {
  for (const [code, text] of Object.entries(input.questions)) {
    const questionId = input.questionIds[code];
    if (!questionId) continue;
    await db.insert(fieldSchema.surveyQuestionTranslation).values({
      id: randomUUID(),
      tenantId: input.tenantId,
      projectId: input.projectId,
      questionId,
      locale: input.locale,
      prompt: text.prompt,
      helpText: text.helpText ?? null,
    });
  }
  for (const [code, label] of Object.entries(input.options ?? {})) {
    const optionId = input.optionIds?.[code];
    if (!optionId) continue;
    await db.insert(fieldSchema.surveyOptionTranslation).values({
      id: randomUUID(),
      tenantId: input.tenantId,
      projectId: input.projectId,
      optionId,
      locale: input.locale,
      label,
    });
  }
}

export async function createAlignment(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    datasetVersionId: string;
    provenanceId: string;
    label?: string;
    lon?: number;
    lat?: number;
  },
): Promise<{ id: string }> {
  const id = randomUUID();
  const lon = input.lon ?? -78.72;
  const lat = input.lat ?? -3.79;
  const wkt = `MULTILINESTRING((${lon} ${lat}, ${lon + 0.01} ${lat + 0.005}, ${lon + 0.02} ${lat + 0.004}))`;
  await db.execute(sql`
    insert into app.alignment (id, tenant_id, project_id, dataset_version_id, label, geom, length_m, provenance_id)
    values (${id}, ${input.tenantId}, ${input.projectId}, ${input.datasetVersionId},
            ${input.label ?? `Eje factory ${next()}`},
            ST_Multi(ST_GeomFromText(${wkt}, 4326)), 2500.00, ${input.provenanceId})
  `);
  return { id };
}

export async function createInfluenceArea(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    datasetVersionId: string;
    provenanceId: string;
    kind?: "direct" | "indirect" | "direct_social" | "indirect_social";
    label?: string;
    lon?: number;
    lat?: number;
    sizeDeg?: number;
  },
): Promise<{ id: string }> {
  const id = randomUUID();
  const wkt = squareAround(input.lon ?? -78.72, input.lat ?? -3.79, input.sizeDeg ?? 0.02);
  await db.execute(sql`
    insert into app.influence_area (id, tenant_id, project_id, dataset_version_id, kind, label, geom, area_m2, provenance_id)
    values (${id}, ${input.tenantId}, ${input.projectId}, ${input.datasetVersionId},
            ${input.kind ?? "direct"}::app.influence_area_kind,
            ${input.label ?? `Área factory ${next()}`},
            ST_Multi(ST_GeomFromText(${wkt}, 4326)),
            ST_Area(ST_Transform(ST_GeomFromText(${wkt}, 4326), 32717)),
            ${input.provenanceId})
  `);
  return { id };
}

/** A minimal imported management plan: one run, its plans, and their measures. */
export async function createPgasChapter(
  db: Database,
  input: {
    tenantId: string;
    projectId: string;
    provenanceId: string;
    plans?: ReadonlyArray<{
      code?: string | null;
      title: string;
      measures: ReadonlyArray<{ programmeTitle?: string | null }>;
    }>;
  },
): Promise<{ runId: string }> {
  const plans = input.plans ?? [
    { code: "PL-01", title: "PLAN DE PRUEBA", measures: [{ programmeTitle: "PROGRAMA A" }] },
  ];
  const runId = randomUUID();
  const measureCount = plans.reduce((total, plan) => total + plan.measures.length, 0);
  await db.insert(pgasSchema.pgasImportRun).values({
    id: runId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    sourceFile: `factory-${next()}.json`,
    sourceSha256: randomUUID().replace(/-/g, "").repeat(2).slice(0, 64),
    planCount: plans.length,
    measureCount,
    importedAt: new Date(),
    isActive: true,
    provenanceId: input.provenanceId,
  });
  let planOrdinal = 0;
  for (const plan of plans) {
    const planId = randomUUID();
    await db.insert(pgasSchema.pgasPlan).values({
      id: planId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      importRunId: runId,
      ordinal: planOrdinal++,
      code: plan.code ?? null,
      title: plan.title,
      objective: null,
      place: null,
      // The table has nine columns in the delivered document, and a check constraint says a plan
      // carries at least eight (ADR-024): a heading row is part of what the import preserves.
      columnHeadings: [
        "N°",
        "ASPECTO AMBIENTAL",
        "IMPACTO IDENTIFICADO",
        "MEDIDAS PROPUESTAS",
        "INDICADORES",
        "MEDIO DE VERIFICACIÓN",
        "RESPONSABLE",
        "FRECUENCIA",
        "PLAZO",
      ],
    });
    let measureOrdinal = 0;
    for (const measure of plan.measures) {
      await db.insert(pgasSchema.pgasMeasure).values({
        id: randomUUID(),
        tenantId: input.tenantId,
        projectId: input.projectId,
        planId,
        ordinal: measureOrdinal,
        measureCode: `${plan.code ?? "PL"}-M${++measureOrdinal}`,
        statedNumber: String(measureOrdinal),
        programmeTitle: measure.programmeTitle ?? null,
        programmeOrdinal: 0,
        aspect: null,
        impact: null,
        measure: "Medida de prueba.",
        indicator: null,
        verification: null,
        responsible: null,
        frequency: null,
        deadline: null,
      });
    }
  }
  return { runId };
}
