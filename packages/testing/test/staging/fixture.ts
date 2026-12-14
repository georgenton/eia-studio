import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { Database } from "@eia/db";
import { sql } from "drizzle-orm";

import { getStagingDatabase } from "../../src/staging-fixture";

/** The eleven tables Slice 3 added, by name in the `app` schema. */
export const FIELD_TABLES = [
  "project_configuration",
  "survey_template",
  "survey_version",
  "survey_question",
  "survey_option",
  "survey_campaign",
  "field_assignment",
  "field_visit",
  "survey_instance",
  "survey_answer",
  "survey_answer_option",
] as const;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

interface ProjectManifest {
  readonly tenantSlug: string;
  readonly project: { readonly slug: string };
  readonly field: {
    readonly campaign: { readonly assignmentCount: number; readonly completedCount: number };
    readonly technician: { readonly email: string; readonly name: string };
    readonly secondTechnician: { readonly email: string; readonly name: string };
  };
}

/**
 * Read the demo fixture's manifest without naming the pilot.
 *
 * The project's name, province and customer belong in `fixtures/`, never in a package (CLAUDE.md
 * rule 3), so the manifest is *discovered* rather than addressed: one project fixture, one
 * manifest, and it names its own tenant. When a second fixture exists,
 * `EIA_STAGING_PROJECT_SLUG` says which environment is being verified.
 */
function readProjectManifest(): ProjectManifest {
  const base = resolve(ROOT, "fixtures", "projects");
  const manifests = readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => resolve(base, entry.name, "manifest.json"))
    .filter((path) => existsSync(path))
    .map((path) => JSON.parse(readFileSync(path, "utf8")) as ProjectManifest);

  const wanted = process.env.EIA_STAGING_PROJECT_SLUG;
  const chosen = wanted
    ? manifests.find((m) => m.project?.slug === wanted)
    : manifests.length === 1
      ? manifests[0]
      : undefined;

  if (!chosen) {
    throw new Error(
      wanted
        ? `no project fixture with slug ${wanted} under fixtures/projects`
        : `expected exactly one project fixture, found ${manifests.length}; ` +
            `set EIA_STAGING_PROJECT_SLUG to say which environment is being verified`,
    );
  }
  // Fail here, with the field that is missing, rather than three queries later with a SQL syntax
  // error from an undefined parameter.
  for (const [path, value] of [
    ["tenantSlug", chosen.tenantSlug],
    ["project.slug", chosen.project?.slug],
    ["field.technician.email", chosen.field?.technician?.email],
    ["field.secondTechnician.email", chosen.field?.secondTechnician?.email],
    ["field.campaign.assignmentCount", chosen.field?.campaign?.assignmentCount],
  ] as const) {
    if (value === undefined) throw new Error(`project fixture manifest has no ${path}`);
  }
  return chosen;
}

const manifest = readProjectManifest();

/**
 * The demo baseline, taken from the fixture rather than from a number typed here.
 *
 * `assignments` is the manifest's own `assignmentCount`. `submittedResponses` is derived the way
 * the seeder derives it — the first `completedCount` assignments that fall to the *primary*
 * technician, every third one going to the second — so this expectation follows the fixture if the
 * fixture changes, instead of pinning today's total and going stale.
 */
export const DEMO_BASELINE = {
  tenantSlug: manifest.tenantSlug,
  projectSlug: manifest.project.slug,
  coordinatorEmail: "coordinadora@demo.invalid",
  technicianEmail: manifest.field.technician.email,
  secondTechnicianEmail: manifest.field.secondTechnician.email,
  /** Exactly one campaign is the current operation; closed ones are history and may accumulate. */
  activeCampaigns: 1,
  surveyVersions: 1,
  assignments: manifest.field.campaign.assignmentCount,
  submittedResponses: Array.from(
    { length: manifest.field.campaign.completedCount },
    (_unused, index) => index,
  ).filter((index) => index % 3 !== 2).length,
} as const;

/**
 * Whether the environment under test is the one the demo fixture describes.
 *
 * Read from the environment, never from a flag somebody can set to make red go away. The manifest
 * says which project the demo fixture is; this asks the database whether that project is there.
 * Two outcomes, and they are different facts:
 *
 * - **the project is absent** → this environment is not that demonstration, so a suite asserting
 *   on its codings, findings and campaigns has nothing to verify here. Not a failure: a named
 *   result, reported as a skip with its reason, and listed by `applicability.staging.test.ts`.
 * - **the project is present but a piece inside it is missing** → the fixture is broken, which is
 *   what `MissingStagingFixture` has always said. Still a failure, and still refuses to repair it.
 *
 * Nothing here writes, and the query runs once per process because the module is shared.
 */
async function resolveDemoFixturePresence(): Promise<{
  readonly present: boolean;
  readonly expectedProjectSlug: string;
  readonly projectsInEnvironment: readonly string[];
}> {
  const db = getStagingDatabase();
  const result = await db.migrator.execute(sql`select slug from app.project order by slug`);
  const slugs = (result.rows as Array<{ slug: string }>).map((row) => row.slug);
  return {
    present: slugs.includes(DEMO_BASELINE.projectSlug),
    expectedProjectSlug: DEMO_BASELINE.projectSlug,
    projectsInEnvironment: slugs,
  };
}

export const DEMO_FIXTURE = await resolveDemoFixturePresence();

/** The suites whose subject is the demonstration, by file name, for the applicability report. */
export const DEMO_DEPENDENT_SUITES = [
  "documents.staging.test.ts",
  "fixture-contract.staging.test.ts",
  "isolation.staging.test.ts",
  "quality.staging.test.ts",
  "reports.staging.test.ts",
  "social.staging.test.ts",
] as const;

export interface StagingFixtureIds {
  readonly tenantId: string;
  readonly projectId: string;
  readonly coordinatorUserId: string;
  readonly technicianUserId: string;
  readonly secondTechnicianUserId: string;
  readonly campaignId: string;
  readonly surveyVersionId: string;
  readonly technicianAssignmentId: string;
  readonly secondTechnicianAssignmentId: string;
  readonly technicianInstanceId: string;
}

class MissingStagingFixture extends Error {
  constructor(what: string) {
    super(
      `staging verification needs the demo fixture: ${what} is missing. Restore it with ` +
        `DEMO_USER_PASSWORD=… pnpm e2e:prepare against the staging environment, then re-run. ` +
        `This suite never creates fixture rows itself.`,
    );
  }
}

async function one<T>(db: Database, query: ReturnType<typeof sql>, what: string): Promise<T> {
  const result = await db.execute(query);
  const row = result.rows[0] as T | undefined;
  if (!row) throw new MissingStagingFixture(what);
  return row;
}

/**
 * Resolve the persistent demo fixture's identifiers, read through the migrator connection.
 *
 * Nothing here writes. If a piece is missing the suite fails with an instruction rather than
 * seeding it: a verification suite that repairs what it is verifying proves nothing, and creating
 * rows here is exactly the lifecycle mixing IG3-001 is about.
 */
export async function loadStagingFixture(db: Database): Promise<StagingFixtureIds> {
  const tenant = await one<{ id: string }>(
    db,
    sql`select id from app.tenant where slug = ${DEMO_BASELINE.tenantSlug}`,
    `tenant ${DEMO_BASELINE.tenantSlug}`,
  );
  const project = await one<{ id: string }>(
    db,
    sql`select id from app.project
        where tenant_id = ${tenant.id} and slug = ${DEMO_BASELINE.projectSlug}`,
    `project ${DEMO_BASELINE.projectSlug}`,
  );

  const userId = async (email: string) =>
    (
      await one<{ id: string }>(
        db,
        sql`select id from app."user" where email = ${email}`,
        `synthetic identity ${email}`,
      )
    ).id;
  const coordinatorUserId = await userId(DEMO_BASELINE.coordinatorEmail);
  const technicianUserId = await userId(DEMO_BASELINE.technicianEmail);
  const secondTechnicianUserId = await userId(DEMO_BASELINE.secondTechnicianEmail);

  /*
   * The **current** operation, not the first one the project ever had (ADR-026).
   *
   * A persistent environment accumulates campaigns: one that ran and closed keeps its assignments
   * and its submitted responses, and it is still worth verifying — but it is not the operational
   * baseline a reviewer logs in to see. The order is the one `resolveCurrentCampaign` uses.
   */
  const campaign = await one<{ id: string; survey_version_id: string }>(
    db,
    sql`select id, survey_version_id from app.survey_campaign
        where tenant_id = ${tenant.id} and project_id = ${project.id}
        order by (status = 'ACTIVE') desc, activated_at desc nulls last, created_at desc
        limit 1`,
    "the current field campaign",
  );

  const assignmentOf = async (assignee: string, label: string) =>
    (
      await one<{ id: string }>(
        db,
        // Of the current operation: an assignment from a closed campaign would make the isolation
        // probes assert against work that is history rather than against today's baseline.
        sql`select id from app.field_assignment
            where tenant_id = ${tenant.id} and project_id = ${project.id}
              and campaign_id = ${campaign.id}
              and assignee_user_id = ${assignee}
            order by id limit 1`,
        `an assignment for ${label}`,
      )
    ).id;

  const technicianAssignmentId = await assignmentOf(technicianUserId, "the first technician");
  const secondTechnicianAssignmentId = await assignmentOf(
    secondTechnicianUserId,
    "the second technician",
  );

  const instance = await one<{ id: string }>(
    db,
    sql`select i.id from app.survey_instance i
          join app.field_assignment a on a.tenant_id = i.tenant_id and a.id = i.assignment_id
        where i.tenant_id = ${tenant.id} and i.project_id = ${project.id}
          and a.campaign_id = ${campaign.id}
          and i.respondent_user_id = ${technicianUserId} and i.status = 'SUBMITTED'
        order by i.id limit 1`,
    "a submitted response by the first technician",
  );

  return {
    tenantId: tenant.id,
    projectId: project.id,
    coordinatorUserId,
    technicianUserId,
    secondTechnicianUserId,
    campaignId: campaign.id,
    surveyVersionId: campaign.survey_version_id,
    technicianAssignmentId,
    secondTechnicianAssignmentId,
    technicianInstanceId: instance.id,
  };
}
