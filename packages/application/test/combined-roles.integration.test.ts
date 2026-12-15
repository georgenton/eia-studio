import { PROJECT_ROLE_PERMISSIONS, type ProjectRole, type SessionUser } from "@eia/domain";
import {
  createCampaign,
  createParcelWithGeometry,
  createProjectMembership,
  createProvenanceRecord,
  createPublishedSurvey,
  createSpatialDatasetVersion,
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
  assignParcel,
  buildRequestContext,
  listCaptureAuthorizationOptions,
  listEligibleTechnicians,
} from "../src/index";

/**
 * The three combined profiles against a real database (ADR-053).
 *
 * The unit test says the permission sets are the unions they claim to be. This one says the rest
 * of the product agrees: that the enum accepts the value, that `buildRequestContext` resolves the
 * membership into the right permissions, and — the part that was actually broken — that the five
 * SQL predicates which used to read `pm.role = 'FIELD_TECHNICIAN'` now admit anybody who
 * captures. A role granted `field.capture` and then refused by the query that lists who may
 * receive work is a permission that exists and does nothing.
 *
 * Everything is synthetic: a tenant the suite made, people called "comb-…", a parcel from the
 * fixture factory, and a two-question form. No real person and no real study.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;

type Person = { id: string; email: string; membershipId: string };
let coordinator: Person;
let socialFieldSpecialist: Person;
let plainTechnician: Person;
let plainSocialSpecialist: Person;
let coordinatorGis: Person;
let coordinatorReviewer: Person;

let campaignId: string;
const parcelIds: string[] = [];

async function join(label: string, role: ProjectRole): Promise<Person> {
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
    role,
  });
  return { ...user, membershipId: membership.id };
}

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

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  for (const key of ["core.projects", "gis.maps", "gis.parcels", "field.surveys"] as const) {
    await setTenantCapability(db.migrator, {
      tenantId: w.tenantA.id,
      key,
      entitled: true,
      enabled: true,
    });
  }

  coordinator = await join("comb-coordinator", "COORDINATOR");
  socialFieldSpecialist = await join("comb-social-field", "SOCIAL_FIELD_SPECIALIST");
  plainTechnician = await join("comb-technician", "FIELD_TECHNICIAN");
  plainSocialSpecialist = await join("comb-social", "SOCIAL_SPECIALIST");
  coordinatorGis = await join("comb-coordinator-gis", "COORDINATOR_GIS");
  coordinatorReviewer = await join("comb-coordinator-reviewer", "COORDINATOR_REVIEWER");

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
    openTextCode: "concern_text",
    numericCode: "household_size",
  });
  const dataset = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov,
  });
  for (const code of ["601", "602"]) {
    const parcel = await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      datasetVersionId: dataset.id,
      provenanceId: prov,
      parcelCode: code,
    });
    parcelIds.push(parcel.parcelId);
  }
  campaignId = (
    await createCampaign(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      surveyVersionId: survey.versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    })
  ).id;
}, 300_000);

afterAll(() => db.close());

describe("a membership can name a combined role", () => {
  it("the database accepts the three values and the context resolves their permissions", async () => {
    for (const [person, role] of [
      [coordinatorGis, "COORDINATOR_GIS"],
      [coordinatorReviewer, "COORDINATOR_REVIEWER"],
      [socialFieldSpecialist, "SOCIAL_FIELD_SPECIALIST"],
    ] as const) {
      const ctx = await contextFor(person);
      expect(ctx.projectRole).toBe(role);
      // A resolved set also carries the tenant membership's own keys, so this is containment
      // rather than equality: every project key of the role, and no project key beyond it.
      for (const key of PROJECT_ROLE_PERMISSIONS[role]) {
        expect(ctx.permissions.has(key), `${role} should resolve ${key}`).toBe(true);
      }
      for (const other of ["geometry.import", "field.capture", "quality.review"] as const) {
        expect(ctx.permissions.has(other)).toBe(PROJECT_ROLE_PERMISSIONS[role].has(other));
      }
    }
  });

  /** What each combination was added to make possible, through the resolved context. */
  it("resolves the key each single role could not provide", async () => {
    const gis = await contextFor(coordinatorGis);
    expect(gis.permissions.has("geometry.import")).toBe(true);
    expect(gis.permissions.has("field.assignments.manage")).toBe(true);

    const reviewer = await contextFor(coordinatorReviewer);
    for (const key of ["quality.review", "reports.review", "social.coding.review"] as const) {
      expect(reviewer.permissions.has(key)).toBe(true);
    }

    const social = await contextFor(socialFieldSpecialist);
    expect(social.permissions.has("field.capture")).toBe(true);
    expect(social.permissions.has("media.upload")).toBe(true);
    // …without losing the social half, which a role swap would have cost.
    expect(social.permissions.has("social.coding.review")).toBe(true);
  });
});

describe("who may be sent to a parcel", () => {
  /**
   * The failure this change exists to prevent: the list is built in SQL, and the literal it used
   * to compare against stopped meaning *somebody who captures*.
   */
  it("the eligibility list includes a combined role that captures", async () => {
    const ctx = await contextFor(coordinator);
    const ids = (await listEligibleTechnicians(db.runtime, ctx, campaignId)).map(
      (t) => t.membershipId,
    );
    expect(ids).toContain(plainTechnician.membershipId);
    expect(ids).toContain(socialFieldSpecialist.membershipId);
    // And nobody who does not capture, however senior.
    expect(ids).not.toContain(plainSocialSpecialist.membershipId);
    expect(ids).not.toContain(coordinatorGis.membershipId);
    expect(ids).not.toContain(coordinatorReviewer.membershipId);
  });

  it("a parcel can actually be assigned to one, and to a plain technician too", async () => {
    const ctx = await contextFor(coordinator);
    const combined = await assignParcel(db.runtime, ctx, {
      campaignId,
      parcelId: parcelIds[0]!,
      assigneeMembershipId: socialFieldSpecialist.membershipId,
      note: null,
    });
    expect(combined.assignmentId).toMatch(/^[0-9a-f-]{36}$/i);

    const plain = await assignParcel(db.runtime, ctx, {
      campaignId,
      parcelId: parcelIds[1]!,
      assigneeMembershipId: plainTechnician.membershipId,
      note: null,
    });
    expect(plain.assignmentId).toMatch(/^[0-9a-f-]{36}$/i);
  });

  /**
   * The inverse predicate, which had to move with the others: the grant form lists people who do
   * **not** capture by role, because authorizing somebody who already captures would be a row
   * that changes nothing and a screen that implies it did.
   */
  it("the capture-authorization form offers neither kind of capturing role", async () => {
    const ctx = await contextFor(coordinator);
    const members = (await listCaptureAuthorizationOptions(db.runtime, ctx)).members.map(
      (m) => m.membershipId,
    );
    expect(members).not.toContain(plainTechnician.membershipId);
    expect(members).not.toContain(socialFieldSpecialist.membershipId);
    // Somebody who does not capture by role is still offered.
    expect(members).toContain(coordinatorGis.membershipId);
  });
});
