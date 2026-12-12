import { type SessionUser } from "@eia/domain";
import {
  createAssignment,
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
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildRequestContext, buildWorkPack } from "../src/index";

/**
 * The order a project's instruments reach a phone, and the one that must not move (migration 0071).
 *
 * Three campaigns activated in one act share an `activated_at` to the microsecond, so the server's
 * old `order by c.activated_at, c.id` tie-broke on a **UUID** — a different order on every
 * project, and nothing to do with the sequence the sheets are filled in. The web, meanwhile,
 * ordered by title. Two clients, two answers, neither of them the delivery's.
 *
 * The fixture here is built so the two orders **disagree**: the instrument that is second in the
 * delivery is activated first. A test where they agree would pass with the bug still in.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;
let technician: { id: string; email: string; membershipId: string };
let prov: string;
let datasetVersionId: string;
const parcels: string[] = [];
const campaigns: Record<string, string> = {};

const CAPABILITIES = ["core.projects", "gis.maps", "gis.parcels", "field.surveys"] as const;

const PACK_OPTIONS = {
  sessionExpiresAt: new Date(Date.now() + 24 * 3600 * 1000),
  technician: { email: "tecnico@example.invalid", name: null },
};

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

/**
 * One instrument: a published questionnaire, its declared place in the delivery, an active
 * campaign and one parcel assigned to the technician.
 *
 * `delivery_ordinal` is written with the migrator connection rather than through a use-case
 * because the use-case that declares one is the official import (ADR-048), and this test is about
 * what every surface does with the number, not about who wrote it.
 */
async function instrument(name: string, deliveryOrdinal: number | null): Promise<void> {
  const survey = await createPublishedSurvey(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov,
  });
  await db.migrator.execute(sql`
    update app.survey_template
       set name = ${name}, delivery_ordinal = ${deliveryOrdinal}
     where id = (select template_id from app.survey_version where id = ${survey.versionId})
  `);
  const campaign = await createCampaign(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov,
    surveyVersionId: survey.versionId,
    captureChannel: "EIA_FIELD_MOBILE",
  });
  campaigns[name] = campaign.id;
  const parcel = parcels.shift();
  if (parcel === undefined) throw new Error("the fixture ran out of parcels");
  await createAssignment(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov,
    campaignId: campaign.id,
    parcelId: parcel,
    assigneeMembershipId: technician.membershipId,
    assigneeUserId: technician.id,
  });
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
  const user = await createUser(db.migrator, "order-technician");
  const tenantMembership = await createTenantMembership(db.migrator, {
    tenantId: w.tenantA.id,
    userId: user.id,
    role: "MEMBER",
  });
  const projectMembership = await createProjectMembership(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    tenantMembershipId: tenantMembership.id,
    role: "FIELD_TECHNICIAN",
  });
  /* The assignment names the **project** membership: that is what the composite FK points at. */
  technician = { ...user, membershipId: projectMembership.id };

  prov = (
    await createProvenanceRecord(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      regime: "DEMO_SIMULATION",
    })
  ).id;
  datasetVersionId = (
    await createSpatialDatasetVersion(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
    })
  ).id;
  for (const code of ["A-001", "A-002", "A-003"]) {
    const parcel = await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      datasetVersionId,
      provenanceId: prov,
      parcelCode: code,
    });
    parcels.push(parcel.parcelId);
  }

  /*
   * Activated in an order that is **not** the delivery's: the second sheet first. One at a time
   * and awaited, so `activated_at` really does ascend in this order and the old behaviour is
   * reproducible rather than a coin toss.
   */
  await instrument("Precio comercial", 2);
  await instrument("Afectaciones", 1);
  await instrument("Servicios ecosistémicos", 3);
});

afterAll(() => db.close());

describe("a technician with work in the three delivered sheets", () => {
  it("receives them in the delivery's order, not in the order they were activated", async () => {
    const response = await buildWorkPack(db.runtime, await contextFor(technician), {
      ...PACK_OPTIONS,
      supports: { controls: true, multiInstrument: true },
    });
    expect(response.kind).toBe("pack");
    if (response.kind !== "pack") return;

    expect(
      response.pack.surveyWorks?.map((work) => work.campaign.surveyVersion.templateName),
    ).toEqual(["Afectaciones", "Precio comercial", "Servicios ecosistémicos"]);
  });

  it("still hands a one-instrument client the sheet it was already reading", async () => {
    const response = await buildWorkPack(db.runtime, await contextFor(technician), PACK_OPTIONS);
    expect(response.kind).toBe("pack");
    if (response.kind !== "pack") return;

    /*
     * Not *Afectaciones*. An APK in a technician's hand reads one `surveyWork`, and moving it onto
     * a different sheet from a server deploy would find somebody mid-parcel with another form.
     * Installed builds keep the earliest activated; the delivery's order reaches a device that can
     * hold all three.
     */
    expect(response.pack.surveyWork?.campaign.surveyVersion.templateName).toBe("Precio comercial");
    /* A client that did not ask for several instruments is offered none: the field is absent. */
    expect(response.pack.surveyWorks ?? null).toBeNull();
  });

  it("puts an instrument nobody declared a position for after the three", async () => {
    const extra = await createPublishedSurvey(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
    });
    await db.migrator.execute(sql`
      update app.survey_template
         set name = ${"AAA — escrita a mano"}, delivery_ordinal = null
       where id = (select template_id from app.survey_version where id = ${extra.versionId})
    `);
    const campaign = await createCampaign(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      surveyVersionId: extra.versionId,
      captureChannel: "EIA_FIELD_MOBILE",
    });
    const parcel = await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      datasetVersionId,
      provenanceId: prov,
      parcelCode: "A-004",
    });
    await createAssignment(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      campaignId: campaign.id,
      parcelId: parcel.parcelId,
      assigneeMembershipId: technician.membershipId,
      assigneeUserId: technician.id,
    });

    const response = await buildWorkPack(db.runtime, await contextFor(technician), {
      ...PACK_OPTIONS,
      supports: { controls: true, multiInstrument: true },
    });
    expect(response.kind).toBe("pack");
    if (response.kind !== "pack") return;

    /* First by name, and still last: an undeclared position is not «the first one». */
    expect(
      response.pack.surveyWorks?.map((work) => work.campaign.surveyVersion.templateName),
    ).toEqual([
      "Afectaciones",
      "Precio comercial",
      "Servicios ecosistémicos",
      "AAA — escrita a mano",
    ]);
  });
});
