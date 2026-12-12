import {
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
import { beforeAll, describe, expect, it } from "vitest";

import type { ProjectRole, SessionUser } from "@eia/domain";

import {
  buildRequestContext,
  decideTemporaryParcel,
  declareTemporaryParcel,
  listOwnTemporaryParcels,
  listTemporaryParcelChoices,
  listTemporaryParcels,
} from "../src/index";

/**
 * A parcel the cartography does not have, and the things that must not happen while recording it.
 *
 * The scenario is the one migration 0073 was written for. A technician reaches a house on the
 * corridor that the delivered cartography does not contain: an omission, a subdivision, an
 * inheritance, a delivery that arrived in stages. They declare a placeholder with a readable folio
 * and go on working. Later somebody in Cartography opens the queue and settles each one.
 *
 * What is asserted, beyond the happy path:
 *
 * - **ten placeholders leave the project's parcel count exactly as it was.** Before, after, and
 *   after every decision including *has to arrive in the next delivery*;
 * - **a folio is never a parcel code.** Its shape is refused by `app.parcel`'s own column, and
 *   nothing writes it there;
 * - **a technician settles nothing**, not even their own placeholder, and cannot read the queue;
 * - **a parcel of another project is refused**, and the refusal names no parcel;
 * - **a decision is append-only.** A change of mind is a newer row and the earlier one keeps its
 *   author, its date and its justification;
 * - **no coordinate decides anything.** A position may be declared and is read back as the
 *   technician's own, and there is nowhere in a decision for one — asserted by a rejected key.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;
let technician: Person;
let cartographer: Person;
let coordinator: Person;
let reviewer: Person;
let parcelX: string;
let parcelY: string;
let parcelsBefore: number;

type Person = { id: string; email: string };

const CAPABILITIES = ["core.projects", "gis.maps", "gis.parcels", "field.surveys"] as const;

/** Ten declared in the field, and the one that gets settled three different ways. */
const TEN = Array.from(
  { length: 10 },
  (_, index) => `018f6e4c-8d3f-7f55-9e26-7c8d9e0f${String(index + 10).padStart(4, "0")}`,
);
const SETTLED = TEN[0]!;
const MATCHED = TEN[1]!;
const DISMISSED = TEN[2]!;

async function contextFor(user: Person, projectSlug = w.projectX.slug, tenantSlug?: string) {
  const sessionUser: SessionUser = {
    subject: user.id,
    email: user.email,
    name: null,
    emailVerified: true,
  };
  return buildRequestContext(db.runtime, {
    sessionUser,
    tenantSlug: tenantSlug ?? w.tenantA.slug,
    projectSlug,
  });
}

async function member(
  label: string,
  role: ProjectRole,
  projectId = w.projectX.id,
): Promise<Person> {
  const user = await createUser(db.migrator, label);
  const tenantMembership = await createTenantMembership(db.migrator, {
    tenantId: w.tenantA.id,
    userId: user.id,
    role: "MEMBER",
  });
  await createProjectMembership(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    tenantMembershipId: tenantMembership.id,
    role: role as never,
  });
  return { id: user.id, email: user.email };
}

async function parcelCount(): Promise<number> {
  const rows = await db.migrator.execute(sql`
    select count(*)::int as n from app.parcel
     where tenant_id = ${w.tenantA.id} and project_id = ${w.projectX.id}
  `);
  return (rows.rows[0] as unknown as { n: number }).n;
}

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  for (const tenantId of [w.tenantA.id, w.tenantB.id]) {
    for (const capability of CAPABILITIES) {
      await setTenantCapability(db.migrator, {
        tenantId,
        key: capability,
        entitled: true,
        enabled: true,
      });
    }
  }

  const provenance = await createProvenanceRecord(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    regime: "DEMO_SIMULATION",
  });
  const datasetX = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: provenance.id,
  });
  parcelX = (
    await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: provenance.id,
      datasetVersionId: datasetX.id,
      parcelCode: "PRED-X-001",
    })
  ).parcelId;

  const provenanceY = await createProvenanceRecord(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectY.id,
    regime: "DEMO_SIMULATION",
  });
  const datasetY = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectY.id,
    provenanceId: provenanceY.id,
  });
  parcelY = (
    await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectY.id,
      provenanceId: provenanceY.id,
      datasetVersionId: datasetY.id,
      parcelCode: "PRED-Y-001",
    })
  ).parcelId;

  technician = await member("tecnico-temporales", "FIELD_TECHNICIAN");
  cartographer = await member("cartografia-temporales", "GIS_SPECIALIST");
  coordinator = await member("coordinacion-temporales", "COORDINATOR");
  reviewer = await member("revision-temporales", "REVIEWER");

  parcelsBefore = await parcelCount();

  // Ten declared from the roadside, by the person who was there.
  const ctx = await contextFor(technician);
  for (const [index, id] of TEN.entries()) {
    await declareTemporaryParcel(db.runtime, ctx, {
      temporaryParcelId: id,
      declaredRegime: "DEMO_SIMULATION",
      context: {
        placeReference: `Casa sin predio ${index + 1}`,
        communityLabel: "Comunidad de ensayo",
        neighbourReference: index === 0 ? "Entre el 118 y el 119" : undefined,
      },
      notes: index === 0 ? "El morador dice que se dividió el predio del padre." : undefined,
      location: index === 0 ? { latitude: -3.789, longitude: -78.715, accuracyM: 12.5 } : null,
      locationOutcome: index === 0 ? "captured" : "unavailable",
    });
  }
});

describe("a parcel the cartography does not have", () => {
  it("is declared with a readable folio, derived from the device's own identifier", async () => {
    const own = await listOwnTemporaryParcels(db.runtime, await contextFor(technician));
    expect(own).toHaveLength(10);
    for (const placeholder of own) {
      expect(placeholder.folio).toMatch(/^TMP-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{6}$/);
      expect(placeholder.state).toBe("PENDING_CARTOGRAPHY");
    }
    // Ten different houses, ten different folios.
    expect(new Set(own.map((placeholder) => placeholder.folio)).size).toBe(10);
  });

  it("is idempotent: the same intent twice is one placeholder with one folio", async () => {
    const ctx = await contextFor(technician);
    const again = await declareTemporaryParcel(db.runtime, ctx, {
      temporaryParcelId: SETTLED,
      declaredRegime: "DEMO_SIMULATION",
      context: { placeReference: "otra cosa" },
      location: null,
      locationOutcome: "not_attempted",
    });
    expect(again.alreadyExisted).toBe(true);
    const own = await listOwnTemporaryParcels(db.runtime, ctx);
    expect(own).toHaveLength(10);
    // And the retry did not overwrite what the first declaration said.
    const settled = own.find((placeholder) => placeholder.temporaryParcelId === SETTLED);
    expect(settled?.placeReference).toBe("Casa sin predio 1");
  });

  it("keeps the project's parcel count exactly as it was", async () => {
    expect(await parcelCount()).toBe(parcelsBefore);
  });

  it("carries the technician's own position as a reference, not a decision", async () => {
    const own = await listOwnTemporaryParcels(db.runtime, await contextFor(technician));
    const located = own.find((placeholder) => placeholder.temporaryParcelId === SETTLED);
    expect(located?.location?.latitude).toBeCloseTo(-3.789, 5);
    expect(located?.locationOutcome).toBe("captured");
    // And the ones with no fix say which of the two it was, rather than nothing.
    const unlocated = own.filter((placeholder) => placeholder.location === null);
    expect(unlocated).toHaveLength(9);
    expect(unlocated.every((placeholder) => placeholder.locationOutcome === "unavailable")).toBe(
      true,
    );
  });

  it("writes no parcel code anywhere, and the folio's shape is not one", async () => {
    const rows = await db.migrator.execute(sql`
      select count(*)::int as n from app.parcel
       where tenant_id = ${w.tenantA.id} and parcel_code like 'TMP-%'
    `);
    expect((rows.rows[0] as unknown as { n: number }).n).toBe(0);
  });
});

describe("who may settle one", () => {
  it("refuses the technician who declared it", async () => {
    const ctx = await contextFor(technician);
    await expect(
      decideTemporaryParcel(db.runtime, ctx, {
        temporaryParcelId: SETTLED,
        decision: "AWAITS_NEW_CARTOGRAPHY",
        parcelId: null,
        justification: "Yo mismo lo declaré y lo resuelvo.",
      }),
    ).rejects.toThrow(/permission/i);
  });

  it("shows the technician their own placeholders and not the project's queue", async () => {
    const ctx = await contextFor(technician);
    await expect(listTemporaryParcels(db.runtime, ctx)).rejects.toThrow(/permission/i);
    expect(await listOwnTemporaryParcels(db.runtime, ctx)).toHaveLength(10);
  });

  it("refuses a reviewer, who settles findings and not cartography", async () => {
    await expect(listTemporaryParcels(db.runtime, await contextFor(reviewer))).rejects.toThrow(
      /permission/i,
    );
  });

  it("admits the cartographer and the coordinator", async () => {
    expect(await listTemporaryParcels(db.runtime, await contextFor(cartographer))).toHaveLength(10);
    expect(await listTemporaryParcels(db.runtime, await contextFor(coordinator))).toHaveLength(10);
  });
});

describe("settling one", () => {
  it("records that it has to arrive in the next delivery, and creates no parcel", async () => {
    const ctx = await contextFor(cartographer);
    const outcome = await decideTemporaryParcel(db.runtime, ctx, {
      temporaryParcelId: SETTLED,
      decision: "AWAITS_NEW_CARTOGRAPHY",
      parcelId: null,
      justification: "El predio existe y falta en la entrega; entra en la próxima carga.",
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.state).toBe("AWAITING_DELIVERY");
    expect(await parcelCount()).toBe(parcelsBefore);
  });

  it("records a match, and names the parcel", async () => {
    const ctx = await contextFor(cartographer);
    const outcome = await decideTemporaryParcel(db.runtime, ctx, {
      temporaryParcelId: MATCHED,
      decision: "MATCHES_EXISTING_PARCEL",
      parcelId: parcelX,
      justification: "Es el PRED-X-001, que el técnico no reconoció en el momento.",
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.state).toBe("MATCHED");
    const queue = await listTemporaryParcels(db.runtime, ctx);
    const matched = queue.find((placeholder) => placeholder.temporaryParcelId === MATCHED);
    expect(matched?.decisions.at(-1)?.parcelCode).toBe("PRED-X-001");
    expect(await parcelCount()).toBe(parcelsBefore);
  });

  it("refuses a parcel of another project of the same organisation", async () => {
    const outcome = await decideTemporaryParcel(db.runtime, await contextFor(cartographer), {
      temporaryParcelId: DISMISSED,
      decision: "MATCHES_EXISTING_PARCEL",
      parcelId: parcelY,
      justification: "Apuntando a un predio de otro proyecto a propósito.",
    });
    expect(outcome).toEqual({ ok: false, refusal: "parcel_not_in_this_project" });
  });

  it("refuses a match that names no parcel, and a decision that names one it may not", async () => {
    const ctx = await contextFor(cartographer);
    expect(
      await decideTemporaryParcel(db.runtime, ctx, {
        temporaryParcelId: DISMISSED,
        decision: "MATCHES_EXISTING_PARCEL",
        parcelId: null,
        justification: "Una correspondencia sin predio señalado.",
      }),
    ).toEqual({ ok: false, refusal: "parcel_required_for_match" });
    expect(
      await decideTemporaryParcel(db.runtime, ctx, {
        temporaryParcelId: DISMISSED,
        decision: "DISMISSED",
        parcelId: parcelX,
        justification: "No procede, pero nombrando un predio igual.",
      }),
    ).toEqual({ ok: false, refusal: "parcel_named_without_match" });
  });

  it("refuses a justification nobody could act on", async () => {
    await expect(
      decideTemporaryParcel(db.runtime, await contextFor(cartographer), {
        temporaryParcelId: DISMISSED,
        decision: "DISMISSED",
        parcelId: null,
        justification: "ok",
      }),
    ).rejects.toThrow();
  });

  it("is append-only: a change of mind is a newer row and the first one stays", async () => {
    const ctx = await contextFor(cartographer);
    await decideTemporaryParcel(db.runtime, ctx, {
      temporaryParcelId: DISMISSED,
      decision: "DISMISSED",
      parcelId: null,
      justification: "Duplicado de la casa anterior, según el propio técnico.",
    });
    await decideTemporaryParcel(db.runtime, await contextFor(coordinator), {
      temporaryParcelId: DISMISSED,
      decision: "AWAITS_NEW_CARTOGRAPHY",
      parcelId: null,
      justification: "Revisado con el técnico: no es duplicado, falta en la entrega.",
    });

    const queue = await listTemporaryParcels(db.runtime, ctx);
    const placeholder = queue.find((entry) => entry.temporaryParcelId === DISMISSED);
    expect(placeholder?.decisions).toHaveLength(2);
    expect(placeholder?.decisions[0]?.decision).toBe("DISMISSED");
    expect(placeholder?.decisions[0]?.justification).toContain("Duplicado");
    expect(placeholder?.state).toBe("AWAITING_DELIVERY");

    // By grant and by trigger, not by the use-case being careful.
    await expect(
      db.runtime.execute(sql`
        update app.field_temporary_parcel_decision set justification = 'reescrito'
         where tenant_id = ${w.tenantA.id}
      `),
    ).rejects.toThrow();
  });

  it("leaves the parcel count alone after every decision taken so far", async () => {
    expect(await parcelCount()).toBe(parcelsBefore);
  });

  it("puts the unsettled ones first", async () => {
    const queue = await listTemporaryParcels(db.runtime, await contextFor(cartographer));
    const firstSettled = queue.findIndex(
      (placeholder) => placeholder.state !== "PENDING_CARTOGRAPHY",
    );
    const lastPending = queue.reduce(
      (last, placeholder, index) => (placeholder.state === "PENDING_CARTOGRAPHY" ? index : last),
      -1,
    );
    expect(lastPending).toBeLessThan(firstSettled);
  });

  it("has nowhere for a coordinate in a decision", async () => {
    await expect(
      decideTemporaryParcel(db.runtime, await contextFor(cartographer), {
        temporaryParcelId: SETTLED,
        decision: "AWAITS_NEW_CARTOGRAPHY",
        parcelId: null,
        justification: "Una decisión con una coordenada adjunta.",
        latitude: -3.789,
      } as never),
    ).rejects.toThrow();
  });
});

describe("another organisation", () => {
  /**
   * A placeholder of tenant A, reached with a context for tenant B's project.
   *
   * The declaring user is a member of tenant A and nothing else, so the context cannot even be
   * built for the other organisation — which is the first of the layers and the reason the second
   * is asserted on the rows directly: the policies name the tenant and the project, and the
   * registry test proves every project-scoped table's policy does.
   */
  it("cannot build a context for a project it is not a member of", async () => {
    await expect(contextFor(cartographer, w.projectZ.slug, w.tenantB.slug)).rejects.toThrow();
  });

  it("sees none of tenant A's placeholders on the runtime connection", async () => {
    const visible = await db.runtime.transaction(async (tx) => {
      await tx.execute(sql`
        select set_config('app.user_id', ${cartographer.id}, true),
               set_config('app.tenant_id', ${w.tenantB.id}, true),
               set_config('app.project_id', ${w.projectZ.id}, true),
               set_config('app.temporary_parcels_review', 'on', true)
      `);
      const rows = await tx.execute(sql`select count(*)::int as n from app.field_temporary_parcel`);
      return (rows.rows[0] as unknown as { n: number }).n;
    });
    expect(visible).toBe(0);
  });
});

describe("the parcels a reviewer may name", () => {
  it("are this project's, and only to somebody who settles placeholders", async () => {
    const choices = await listTemporaryParcelChoices(db.runtime, await contextFor(cartographer));
    expect(choices.map((parcel) => parcel.parcelCode)).toEqual(["PRED-X-001"]);
    await expect(
      listTemporaryParcelChoices(db.runtime, await contextFor(technician)),
    ).rejects.toThrow(/permission/i);
  });
});
