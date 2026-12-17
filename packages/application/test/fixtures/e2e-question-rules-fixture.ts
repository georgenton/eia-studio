import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { createDatabase, createPool } from "@eia/db";
import { ROAD_EIA_SOCIAL_PROFILE } from "@eia/domain";
import { sql } from "drizzle-orm";

import {
  createParcelWithGeometry,
  createProvenanceRecord,
  createSpatialDatasetVersion,
  createTenant,
  createTenantMembership,
  createUser,
  setTenantCapability,
} from "../../../testing/src/factories";
import { assignParcelToTechnician } from "../../src/field/parcel-work";
import {
  applyOfficialSurveyImport,
  planOfficialSurveyImport,
} from "../../src/field/official-survey-import";
import { createProject } from "../../src/tenancy/projects";
import { buildRequestContext } from "../../src/tenancy/request-context";
import { syntheticOfficialDelivery } from "./synthetic-official-delivery";

/**
 * An isolated arrangement for the real web questionnaire journey.
 *
 * This creates only its own tenant, project and synthetic identity. It never resets the database
 * or changes a shared E2E identity. Publication and assignment run through the same use-cases and
 * runtime role as the product; the migrator is used only for the tenant, provenance and geometry
 * factories. Authentication is provisioned through the existing synthetic-identity operator.
 *
 * Kept in a separate TS process because Playwright's CommonJS loader cannot load the ESM database
 * barrel. It is not an application endpoint and refuses any non-local, non-test environment.
 */
const run = promisify(execFile);
const root = fileURLToPath(new URL("../../../../", import.meta.url));

function localUrl(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (!value) throw new Error(`${key} is required for the isolated E2E fixture`);
  const url = new URL(value);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new Error(`${key} must name a loopback host for the isolated E2E fixture`);
  }
  return value;
}

async function main() {
  if (process.env.APP_ENV !== "test" || process.env.DEMO_FIXTURES_ENABLED !== "true") {
    throw new Error("the question-rules fixture requires APP_ENV=test and demo fixtures enabled");
  }
  const runtimeUrl = localUrl("DATABASE_URL");
  const migratorUrl = localUrl("DATABASE_MIGRATOR_URL");
  const webUrl = localUrl("PUBLIC_APP_URL");
  localUrl("BETTER_AUTH_URL");
  localUrl("E2E_BASE_URL", webUrl);

  const runtimePool = createPool(runtimeUrl, { max: 1, applicationName: "eia-e2e-rules" });
  const migratorPool = createPool(migratorUrl, { max: 1, applicationName: "eia-e2e-rules-setup" });
  const runtime = createDatabase(runtimePool);
  const migrator = createDatabase(migratorPool);
  try {
    const suffix = randomUUID().slice(0, 8);
    const tenant = await createTenant(migrator, `alexis-e2e-${suffix}`);
    const owner = await createUser(migrator, `owner-rules-${suffix}`);
    await createTenantMembership(migrator, {
      tenantId: tenant.id,
      userId: owner.id,
      role: "OWNER",
    });
    for (const key of ["core.projects", "gis.maps", "gis.parcels", "field.surveys"]) {
      await setTenantCapability(migrator, {
        tenantId: tenant.id,
        key,
        entitled: true,
        enabled: true,
      });
    }
    const sessionUser = {
      subject: owner.id,
      email: owner.email,
      name: "Coordinación sintética de las reglas",
      emailVerified: true,
    };
    const tenantContext = await buildRequestContext(runtime, {
      sessionUser,
      tenantSlug: tenant.slug,
    });
    const projectSlug = "cuestionarios-alexis";
    const { projectId } = await createProject(runtime, tenantContext, {
      slug: projectSlug,
      name: "Prueba sintética de las cuatro correcciones",
      profileKey: ROAD_EIA_SOCIAL_PROFILE.key,
    });
    const context = await buildRequestContext(runtime, {
      sessionUser,
      tenantSlug: tenant.slug,
      projectSlug,
    });

    const technicianEmail = `alexis-rules-${suffix}@example.invalid`;
    await run(
      "pnpm",
      [
        "--filter",
        "@eia/web",
        "provision:identity",
        "--email",
        technicianEmail,
        "--name",
        "Técnico de prueba de formularios",
        "--tenant",
        tenant.slug,
        "--tenant-role",
        "MEMBER",
        "--project",
        projectSlug,
        "--project-role",
        "FIELD_TECHNICIAN",
      ],
      { cwd: root, env: process.env, timeout: 45_000 },
    );
    const membership = await migrator.execute<{ id: string }>(sql`
      select pm.id from app.project_membership pm
        join app.tenant_membership tm on tm.id = pm.tenant_membership_id
        join app."user" u on u.id = tm.user_id
       where pm.tenant_id = ${tenant.id} and pm.project_id = ${projectId}
         and u.email = ${technicianEmail} and pm.role = 'FIELD_TECHNICIAN'
    `);
    const assigneeMembershipId = membership.rows[0]?.id;
    if (!assigneeMembershipId) throw new Error("the isolated technician was not provisioned");

    const specification = syntheticOfficialDelivery();
    const plan = await planOfficialSurveyImport(runtime, context, {
      specification,
      documents: "all",
    });
    if (plan.approval?.action !== "publish") {
      throw new Error("the isolated project did not offer first publication");
    }
    const published = await applyOfficialSurveyImport(runtime, context, {
      specification,
      documents: "all",
      approvedFingerprint: plan.approval.fingerprint,
      newVersion: false,
    });
    /* However many sheets the delivery carries: four since 17 December 2026, and not a literal. */
    const delivered = (specification as { documents: ReadonlyArray<unknown> }).documents.length;
    if (
      published.instruments.length !== delivered ||
      published.instruments.some((i) => !i.applied)
    ) {
      throw new Error(`the isolated project did not publish exactly ${delivered} questionnaires`);
    }

    const provenance = await createProvenanceRecord(migrator, {
      tenantId: tenant.id,
      projectId,
      regime: "DEMO_SIMULATION",
      title: "Geometría sintética para comprobar las preguntas",
    });
    const dataset = await createSpatialDatasetVersion(migrator, {
      tenantId: tenant.id,
      projectId,
      provenanceId: provenance.id,
    });
    const parcelCode = "SINTETICO-1";
    const parcel = await createParcelWithGeometry(migrator, {
      tenantId: tenant.id,
      projectId,
      provenanceId: provenance.id,
      datasetVersionId: dataset.id,
      parcelCode,
      lon: -78.9412,
      lat: -4.0761,
    });
    const assignment = await assignParcelToTechnician(runtime, context, {
      parcelIds: [parcel.parcelId],
      assigneeMembershipId,
      declaredRegime: "DEMO_SIMULATION",
    });
    if (assignment.kind !== "assigned" || assignment.accesses.length !== delivered) {
      throw new Error("the isolated parcel did not receive every delivered questionnaire");
    }
    console.log(
      JSON.stringify({
        tenantSlug: tenant.slug,
        projectSlug,
        technicianEmail,
        parcelCode,
        assignments: assignment.accesses.map((access) => ({
          templateKey: access.templateKey,
          assignmentId: access.assignmentId,
          versionLabel: access.surveyVersionLabel,
        })),
      }),
    );
  } finally {
    await Promise.all([runtimePool.end(), migratorPool.end()]);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "isolated question-rules fixture failed");
  process.exitCode = 1;
});
