import { randomUUID } from "node:crypto";

import {
  CAPABILITY_KEYS,
  TENANT_ROLE_PERMISSIONS,
  PROJECT_ROLE_PERMISSIONS,
  type CapabilitySet,
  type ProjectRole,
  type RequestContext,
} from "@eia/domain";
import {
  asContext,
  attempt,
  createProjectMembership,
  createTenantMembership,
  createUser,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  type TwoTenantWorld,
} from "@eia/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createSurveyTemplate,
  publishSurveyVersion,
  saveSurveyDefinition,
} from "../src/field/authoring";
import { createSurveyCampaign } from "../src/field/create-campaign";
import {
  listPersonalCaptureAuthorizations,
  recordPersonalCaptureAuthorization,
  revokePersonalCaptureAuthorization,
} from "../src/field/personal-capture-authorization";
import { declareTemporaryParcel } from "../src/field/temporary-parcels";
import { activateCampaign, createLooseCapture } from "../src/field/use-cases";

/**
 * Whether this study may record identifiable personal data (ADR-057, migración 0084), through the
 * use-cases rather than through the pure rule.
 *
 * `packages/domain/test/personal-capture-authorization.test.ts` already proves the arithmetic of
 * `authorizesPersonalCapture`. What is proved **here** is the part a pure function cannot: that the
 * application path reads a real row, in the caller's transaction, and that the refusal survives
 * every way the row can fail to apply — absent, expired, withdrawn, belonging to another project.
 *
 * Everything is synthetic. The "personal" question asks for a name and nobody answers it: no
 * interview is captured in this file, and the authorizations reference invented minutes.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;

interface Person {
  readonly userId: string;
  readonly membershipId: string;
  readonly tenantMembershipId: string;
}

let admin: Person;
let coordinatorPerson: Person;
let technician: Person;

const ALL_CAPABILITIES = Object.fromEntries(
  CAPABILITY_KEYS.map((k: string) => [k, true]),
) as CapabilitySet;

function ctxFor(person: Person, role: ProjectRole, projectId = w.projectX.id): RequestContext {
  return {
    requestId: randomUUID(),
    userId: person.userId,
    tenantId: w.tenantA.id,
    tenantSlug: w.tenantA.slug,
    tenantMembershipId: person.tenantMembershipId,
    tenantRole: "MEMBER",
    projectId,
    projectSlug: projectId === w.projectX.id ? w.projectX.slug : w.projectY.slug,
    projectMembershipId: person.membershipId,
    projectRole: role,
    implicitOwnerProjectAccess: false,
    permissions: PROJECT_ROLE_PERMISSIONS[role],
    capabilities: ALL_CAPABILITIES,
    locale: "es-EC",
  } as RequestContext;
}

/**
 * The one who may record the decision: an organisation administrator.
 *
 * The permission set is the union of ADMIN's tenant keys and a coordinator's project keys, because
 * a real administrator who is also on the project resolves to both (TENANCY.md §2.1). What the
 * test needs from it is `security.manage`, which no project role carries.
 */
function adminCtx(projectId = w.projectX.id): RequestContext {
  const base = ctxFor(admin, "COORDINATOR", projectId);
  return {
    ...base,
    tenantRole: "ADMIN",
    permissions: new Set([
      ...TENANT_ROLE_PERMISSIONS.ADMIN,
      ...PROJECT_ROLE_PERMISSIONS.COORDINATOR,
    ]) as RequestContext["permissions"],
  } as RequestContext;
}

const coordinator = (projectId = w.projectX.id) =>
  ctxFor(coordinatorPerson, "COORDINATOR", projectId);

async function join(label: string, role: ProjectRole, projectId: string): Promise<Person> {
  const user = await createUser(db.migrator, label);
  const tenantMembership = await createTenantMembership(db.migrator, {
    tenantId: w.tenantA.id,
    userId: user.id,
    role: "MEMBER",
  });
  const projectMembership = await createProjectMembership(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    tenantMembershipId: tenantMembership.id,
    role,
  });
  return {
    userId: user.id,
    membershipId: projectMembership.id,
    tenantMembershipId: tenantMembership.id,
  };
}

/** One question marked personal, so the gate has something to refuse. Nobody answers it. */
const DEFINITION = {
  questions: [
    {
      code: "household_head",
      ordinal: 0,
      type: "SHORT_TEXT" as const,
      prompt: "Nombre de quien responde",
      helpText: null,
      required: false,
      sensitivity: "PERSONAL" as const,
      section: null,
      options: [],
      translations: {},
    },
  ],
};

async function publishedSheet(key: string, projectId = w.projectX.id): Promise<string> {
  const ctx = coordinator(projectId);
  const created = await createSurveyTemplate(db.runtime, ctx, {
    key,
    name: `Ficha ${key}`,
    description: null,
  });
  await saveSurveyDefinition(db.runtime, ctx, {
    versionId: created.versionId,
    definition: DEFINITION,
  });
  await publishSurveyVersion(db.runtime, ctx, { versionId: created.versionId });
  return created.versionId;
}

async function campaignOn(versionId: string, name: string, projectId = w.projectX.id) {
  const created = await createSurveyCampaign(db.runtime, coordinator(projectId), {
    name,
    surveyVersionId: versionId,
    captureChannel: "NATIVE_WEB",
  });
  return created.campaignId;
}

/** What regime the project's campaigns were opened under, read straight from provenance. */
async function regimeOf(campaignId: string, projectId = w.projectX.id): Promise<string> {
  const rows = await asContext(
    db.runtime,
    coordinator(projectId),
    async (tx) =>
      (
        await tx.execute<{ regime: string }>(sql`
          select pr.regime::text as regime
            from app.survey_campaign c
            join app.provenance_record pr on pr.tenant_id = c.tenant_id and pr.id = c.provenance_id
           where c.tenant_id = ${w.tenantA.id} and c.id = ${campaignId}
        `)
      ).rows,
  );
  return rows[0]?.regime ?? "";
}

const MINUTE = "Acta de revisión de privacidad 2026-014";

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  admin = await join("Administración de la organización", "COORDINATOR", w.projectX.id);
  coordinatorPerson = await join("Coordinación del proyecto", "COORDINATOR", w.projectX.id);
  technician = await join("Técnica de campo", "FIELD_TECHNICIAN", w.projectX.id);
  await createProjectMembership(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectY.id,
    tenantMembershipId: coordinatorPerson.tenantMembershipId,
    role: "COORDINATOR",
  });
}, 120_000);

afterAll(async () => {
  await db.close();
});

describe("recording the decision", () => {
  it("is refused to a coordinator and accepted from organisation administration", async () => {
    await expect(
      recordPersonalCaptureAuthorization(db.runtime, coordinator(), {
        reference: MINUTE,
        regimes: ["LIVE_OPERATIONAL"],
      }),
    ).rejects.toThrow();

    const recorded = await recordPersonalCaptureAuthorization(db.runtime, adminCtx(), {
      reference: MINUTE,
      regimes: ["LIVE_OPERATIONAL"],
    });
    expect(recorded.reference).toBe(MINUTE);
    expect(recorded.regimes).toEqual(["LIVE_OPERATIONAL"]);
    expect(recorded.revokedAt).toBeNull();
    expect(recorded.recordedByUserId).toBe(admin.userId);
  });

  it("refuses an expiry already in the past, and a reference of two characters", async () => {
    await expect(
      recordPersonalCaptureAuthorization(db.runtime, adminCtx(), {
        reference: MINUTE,
        regimes: ["LIVE_OPERATIONAL"],
        expiresAt: new Date(Date.now() - 1000),
      }),
    ).rejects.toThrow();
    await expect(
      recordPersonalCaptureAuthorization(db.runtime, adminCtx(), {
        reference: "ok",
        regimes: ["LIVE_OPERATIONAL"],
      }),
    ).rejects.toThrow();
  });

  it("is append-only: the row cannot be edited or deleted, by anyone", async () => {
    const rows = await listPersonalCaptureAuthorizations(db.runtime, coordinator());
    const target = rows[0];
    expect(target).toBeDefined();
    const updated = await attempt(
      db.migrator.execute(
        sql`update app.personal_capture_authorization set reference = 'otra cosa entera'
             where id = ${target!.id}`,
      ),
    );
    expect(updated).toMatch(/personal_capture_authorization_append_only/);
    const deleted = await attempt(
      db.migrator.execute(
        sql`delete from app.personal_capture_authorization where id = ${target!.id}`,
      ),
    );
    expect(deleted).toMatch(/personal_capture_authorization_append_only/);
  });

  it("is readable to the project without security.manage, because it must be", async () => {
    const seen = await listPersonalCaptureAuthorizations(db.runtime, coordinator());
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]!.reference).toBe(MINUTE);
  });
});

describe("the gate on a campaign", () => {
  /**
   * The gate runs **before** the workflow check, on purpose: *if a campaign must not exist, the
   * reason a reader sees is not that it lacks assignments*. So the proof that the authorization
   * opened it is that activation gets as far as the assignment check and fails there instead.
   *
   * This test deliberately does not create assignments. What is under test is the gate, and a
   * campaign that activates for a different reason would prove less, not more.
   */
  it("lets a LIVE_OPERATIONAL campaign with a personal question past the gate", async () => {
    const versionId = await publishedSheet("ficha_con_autorizacion");
    const campaignId = await campaignOn(versionId, "Operación autorizada");
    expect(await regimeOf(campaignId)).toBe("LIVE_OPERATIONAL");
    await expect(activateCampaign(db.runtime, coordinator(), campaignId)).rejects.toThrow(
      /no assignments/,
    );
  });

  it("refuses once the authorization is withdrawn, and the withdrawal keeps its reason", async () => {
    const rows = await listPersonalCaptureAuthorizations(db.runtime, coordinator());
    const live = rows.find((r) => r.revokedAt === null);
    expect(live).toBeDefined();
    const revoked = await revokePersonalCaptureAuthorization(db.runtime, adminCtx(), {
      authorizationId: live!.id,
      reason: "La revisión se reabre tras el cambio de alcance",
    });
    expect(revoked.revokedAt).not.toBeNull();
    expect(revoked.revocationReason).toBe("La revisión se reabre tras el cambio de alcance");
    // The authorization it was is still readable: a withdrawal is a second row, never an edit.
    expect(revoked.reference).toBe(MINUTE);

    const versionId = await publishedSheet("ficha_tras_retirada");
    const campaignId = await campaignOn(versionId, "Operación tras la retirada");
    await expect(activateCampaign(db.runtime, coordinator(), campaignId)).rejects.toThrow(
      /personal/i,
    );
  });

  it("refuses when the authorization has expired, and accepts before it does", async () => {
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await recordPersonalCaptureAuthorization(db.runtime, adminCtx(), {
      reference: "Acta de revisión con vigencia 2026-015",
      regimes: ["LIVE_OPERATIONAL"],
      expiresAt,
    });

    const before = await campaignOn(
      await publishedSheet("ficha_dentro_de_vigencia"),
      "Dentro de vigencia",
    );
    // Past the gate, stopped by the assignment check — see the note above.
    await expect(activateCampaign(db.runtime, coordinator(), before, new Date())).rejects.toThrow(
      /no assignments/,
    );

    const after = await campaignOn(
      await publishedSheet("ficha_fuera_de_vigencia"),
      "Fuera de vigencia",
    );
    const anHourLater = new Date(expiresAt.getTime() + 1000);
    await expect(activateCampaign(db.runtime, coordinator(), after, anHourLater)).rejects.toThrow(
      /personal/i,
    );
  });

  it("does not cross projects: project Y is refused by project X's authorization", async () => {
    const versionId = await publishedSheet("ficha_de_otro_proyecto", w.projectY.id);
    const campaignId = await campaignOn(versionId, "Operación en otro proyecto", w.projectY.id);
    await expect(
      activateCampaign(db.runtime, coordinator(w.projectY.id), campaignId),
    ).rejects.toThrow(/personal/i);
  });
});

describe("the gate on a loose interview", () => {
  /** A technician captures; the authorization is the project's, not theirs. */
  function technicianCtx(): RequestContext {
    return ctxFor(technician, "FIELD_TECHNICIAN");
  }

  it("refuses a LIVE_OPERATIONAL interview while nothing in force covers it", async () => {
    // Everything recorded so far is either withdrawn or expires within the hour; push past it.
    const rows = await listPersonalCaptureAuthorizations(db.runtime, coordinator());
    for (const row of rows) {
      if (row.revokedAt === null) {
        await revokePersonalCaptureAuthorization(db.runtime, adminCtx(), {
          authorizationId: row.id,
          reason: "Se retira para probar la negativa sin autorización",
        });
      }
    }
    const versionId = await publishedSheet("ficha_suelta_sin_autorizacion");
    await expect(
      createLooseCapture(db.runtime, technicianCtx(), {
        captureId: randomUUID(),
        surveyVersionId: versionId,
        declaredRegime: "LIVE_OPERATIONAL",
      }),
    ).rejects.toThrow();
  });

  it("accepts it once the same project records one, and the folio is the device's", async () => {
    await recordPersonalCaptureAuthorization(db.runtime, adminCtx(), {
      reference: "Acta de revisión de privacidad 2026-016",
      regimes: ["LIVE_OPERATIONAL"],
    });
    const versionId = await publishedSheet("ficha_suelta_con_autorizacion");
    const captureId = randomUUID();
    const created = await createLooseCapture(db.runtime, technicianCtx(), {
      captureId,
      surveyVersionId: versionId,
      declaredRegime: "LIVE_OPERATIONAL",
    });
    expect(created.captureId).toBe(captureId);
    expect(created.folio.length).toBeGreaterThan(0);
  });

  /**
   * The mirror of the gate, and the reason the wire enum could be widened at all (ADR-057 §5).
   *
   * With an authorization in force, a device that declares DEMO_SIMULATION is **refused**, not
   * corrected: accepting it would file a household's real answers as a simulation, which is the one
   * relabelling nobody downstream could ever detect.
   */
  it("refuses DEMO_SIMULATION while the project is authorized, instead of relabelling", async () => {
    const versionId = await publishedSheet("ficha_suelta_demo");
    await expect(
      createLooseCapture(db.runtime, technicianCtx(), {
        captureId: randomUUID(),
        surveyVersionId: versionId,
        declaredRegime: "DEMO_SIMULATION",
      }),
    ).rejects.toThrow(/declared_regime_disagrees_with_project/);
  });

  it("accepts DEMO_SIMULATION again once nothing is in force", async () => {
    for (const row of await listPersonalCaptureAuthorizations(db.runtime, coordinator())) {
      if (row.revokedAt === null) {
        await revokePersonalCaptureAuthorization(db.runtime, adminCtx(), {
          authorizationId: row.id,
          reason: "Se retira para volver al estado ordinario del producto",
        });
      }
    }
    const versionId = await publishedSheet("ficha_suelta_demo_sin_autorizacion");
    const created = await createLooseCapture(db.runtime, technicianCtx(), {
      captureId: randomUUID(),
      surveyVersionId: versionId,
      declaredRegime: "DEMO_SIMULATION",
    });
    expect(created.alreadyExisted).toBe(false);
  });
});

describe("the gate on a parcel the cartography does not have", () => {
  /**
   * The third path, and the one §2.4 of the order names explicitly: a technician declares a parcel
   * from the roadside. It passes the same gate as a loose interview, because a declaration made in
   * a real operation is a real operation.
   */
  it("refuses a LIVE_OPERATIONAL declaration with nothing in force, and accepts with one", async () => {
    for (const row of await listPersonalCaptureAuthorizations(db.runtime, coordinator())) {
      if (row.revokedAt === null) {
        await revokePersonalCaptureAuthorization(db.runtime, adminCtx(), {
          authorizationId: row.id,
          reason: "Se retira para probar el folio temporal sin autorización",
        });
      }
    }
    const technicianCtx = ctxFor(technician, "FIELD_TECHNICIAN");
    await expect(
      declareTemporaryParcel(db.runtime, technicianCtx, {
        temporaryParcelId: randomUUID(),
        declaredRegime: "LIVE_OPERATIONAL",
      }),
    ).rejects.toThrow();

    await recordPersonalCaptureAuthorization(db.runtime, adminCtx(), {
      reference: "Acta de revisión de privacidad 2026-017",
      regimes: ["LIVE_OPERATIONAL"],
    });
    const declared = await declareTemporaryParcel(db.runtime, technicianCtx, {
      temporaryParcelId: randomUUID(),
      declaredRegime: "LIVE_OPERATIONAL",
    });
    expect(declared.folio.length).toBeGreaterThan(0);
  });
});

describe("what the database refuses on its own", () => {
  it("refuses a regime outside the domain's vocabulary, and refuses DEMO_SIMULATION", async () => {
    for (const bad of ["DEMO_SIMULATION", "HISTORICAL_OBSERVED", "CUALQUIER_COSA"]) {
      const refused = await attempt(
        db.migrator.execute(sql`
          insert into app.personal_capture_authorization
            (id, tenant_id, project_id, reference, regimes, recorded_by_user_id)
          values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id},
                  'Acta inventada para la prueba', ARRAY[${bad}]::text[], ${admin.userId})
        `),
      );
      expect(refused, bad).toMatch(/regimes_known/);
    }
  });

  it("refuses an empty regime list", async () => {
    const refused = await attempt(
      db.migrator.execute(sql`
        insert into app.personal_capture_authorization
          (id, tenant_id, project_id, reference, regimes, recorded_by_user_id)
        values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id},
                'Acta inventada para la prueba', ARRAY[]::text[], ${admin.userId})
      `),
    );
    expect(refused).toMatch(/regimes_present/);
  });

  it("refuses a second withdrawal of the same authorization", async () => {
    const rows = await listPersonalCaptureAuthorizations(db.runtime, coordinator());
    const withdrawn = rows.find((r) => r.revokedAt !== null);
    expect(withdrawn).toBeDefined();
    await expect(
      revokePersonalCaptureAuthorization(db.runtime, adminCtx(), {
        authorizationId: withdrawn!.id,
        reason: "Un segundo intento de retirar lo ya retirado",
      }),
    ).rejects.toThrow();
  });
});
