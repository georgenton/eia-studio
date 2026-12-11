import { randomUUID } from "node:crypto";

import {
  CAPABILITY_KEYS,
  PROJECT_ROLE_PERMISSIONS,
  type CapabilitySet,
  type ProjectRole,
  type RequestContext,
} from "@eia/domain";
import {
  asContext,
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

import { listEligibleTechnicians } from "../src/field/assignments";
import {
  grantCaptureAuthorization,
  hasCaptureAuthorizationInDatabase,
  listCaptureAuthorizationOptions,
  listCaptureAuthorizations,
  resolveCaptureAuthorization,
  revokeCaptureAuthorization,
} from "../src/field/capture-authorization";
import {
  createSurveyTemplate,
  publishSurveyVersion,
  saveSurveyDefinition,
} from "../src/field/authoring";
import { createSurveyCampaign } from "../src/field/create-campaign";

/**
 * Granting, revoking and resolving an own-capture authorization, through the use-cases (ADR-043).
 *
 * Everything is synthetic: three invented identities, a two-question form about a fence, and one
 * operation. No personal data, and the authorization grants nobody anything beyond this test's
 * throwaway database.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;

interface Person {
  readonly userId: string;
  readonly membershipId: string;
  readonly tenantMembershipId: string;
}

let alexys: Person;
let otherManager: Person;
let technician: Person;
let coordinatorPerson: Person;

let campaignId: string;
let versionId: string;
let templateId: string;
let otherVersionId: string;
let otherTemplateId: string;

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

const coordinator = () => ctxFor(coordinatorPerson, "COORDINATOR");
const dataManager = () => ctxFor(alexys, "PROJECT_DATA_MANAGER");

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

/** A boundary, not a household. */
const DEFINITION = {
  questions: [
    {
      code: "fence_present",
      ordinal: 0,
      type: "BOOLEAN" as const,
      prompt: "¿El predio tiene cerramiento?",
      helpText: null,
      required: true,
      sensitivity: "NON_PERSONAL" as const,
      section: null,
      options: [],
      translations: {},
    },
  ],
};

async function publishedSheet(key: string): Promise<{ versionId: string; templateId: string }> {
  const ctx = coordinator();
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
  const rows = await asContext(
    db.runtime,
    ctx,
    async (tx) =>
      (
        await tx.execute<{ template_id: string }>(
          sql`select template_id from app.survey_version where id = ${created.versionId}`,
        )
      ).rows,
  );
  return { versionId: created.versionId, templateId: rows[0]?.template_id ?? "" };
}

const window = () => ({
  validFrom: new Date(Date.now() - 60 * 60 * 1000),
  validUntil: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
});

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  coordinatorPerson = await join("app-ca-coordinator", "COORDINATOR", w.projectX.id);
  alexys = await join("app-ca-alexys", "PROJECT_DATA_MANAGER", w.projectX.id);
  otherManager = await join("app-ca-other", "PROJECT_DATA_MANAGER", w.projectX.id);
  technician = await join("app-ca-technician", "FIELD_TECHNICIAN", w.projectX.id);

  const sheet = await publishedSheet("ca_cerramiento");
  versionId = sheet.versionId;
  templateId = sheet.templateId;
  const other = await publishedSheet("ca_precio");
  otherVersionId = other.versionId;
  otherTemplateId = other.templateId;

  campaignId = (
    await createSurveyCampaign(db.runtime, coordinator(), {
      name: "Operativo de cerramientos",
      surveyVersionId: versionId,
      captureChannel: "EIA_FIELD_MOBILE",
      startsOn: null,
      targetOn: null,
    })
  ).campaignId;
});

afterAll(() => db.close());

describe("granting", () => {
  it("records the decision, its instruments and an audit line without the reason", async () => {
    const granted = await grantCaptureAuthorization(db.runtime, coordinator(), {
      subjectMembershipId: alexys.membershipId,
      operation: { kind: "CAMPAIGN", campaignId },
      instruments: [{ templateId, surveyVersionId: versionId }],
      ...window(),
      reason: "Apoyo de levantamiento autorizado para este operativo",
    });
    expect(granted.subjectUserId).toBe(alexys.userId);
    expect(granted.instrumentCount).toBe(1);

    const audit = await db.migrator.execute<{
      action: string;
      object_id: string;
      details: Record<string, unknown>;
      reason: string | null;
    }>(sql`
      select action, object_id, details, reason from audit.log
       where action = 'field.capture_authorization.granted'
       order by occurred_at desc limit 1
    `);
    const row = audit.rows[0];
    expect(row?.object_id).toBe(granted.authorizationId);
    expect(row?.details).toMatchObject({ instrumentCount: 1 });
    // The reason lives on the row, attributed and permanent. Never a second copy here.
    expect(row?.reason).toBeNull();
    expect(JSON.stringify(row?.details)).not.toContain("Apoyo de levantamiento");
  });

  it("refuses a caller without field.campaigns.manage", async () => {
    await expect(
      grantCaptureAuthorization(db.runtime, dataManager(), {
        subjectMembershipId: otherManager.membershipId,
        operation: { kind: "CAMPAIGN", campaignId },
        instruments: [{ templateId, surveyVersionId: versionId }],
        ...window(),
        reason: "Un gestor no autoriza a otro gestor",
      }),
    ).rejects.toThrow();
  });

  it("refuses a self-authorization even from a coordinator", async () => {
    await expect(
      grantCaptureAuthorization(db.runtime, coordinator(), {
        subjectMembershipId: coordinatorPerson.membershipId,
        operation: { kind: "CAMPAIGN", campaignId },
        instruments: [{ templateId, surveyVersionId: versionId }],
        ...window(),
        reason: "Nadie se autoriza a sí mismo, ni coordinación",
      }),
    ).rejects.toThrow(/own capture/);
  });

  it("refuses an unpublished questionnaire and one from another project", async () => {
    const draft = await createSurveyTemplate(db.runtime, coordinator(), {
      key: "ca_borrador",
      name: "Ficha borrador",
      description: null,
    });
    await expect(
      grantCaptureAuthorization(db.runtime, coordinator(), {
        subjectMembershipId: alexys.membershipId,
        operation: { kind: "CAMPAIGN", campaignId },
        instruments: [{ templateId: draft.templateId, surveyVersionId: draft.versionId }],
        ...window(),
        reason: "Una ficha en borrador no se pregunta a nadie",
      }),
    ).rejects.toThrow(/not published/);

    await expect(
      grantCaptureAuthorization(db.runtime, coordinator(), {
        subjectMembershipId: alexys.membershipId,
        operation: { kind: "CAMPAIGN", campaignId },
        instruments: [{ templateId, surveyVersionId: randomUUID() }],
        ...window(),
        reason: "Una versión que no es de este proyecto",
      }),
    ).rejects.toThrow();
  });

  it("refuses a window longer than the cap", async () => {
    await expect(
      grantCaptureAuthorization(db.runtime, coordinator(), {
        subjectMembershipId: otherManager.membershipId,
        operation: { kind: "CAMPAIGN", campaignId },
        instruments: [{ templateId, surveyVersionId: versionId }],
        validFrom: new Date(),
        validUntil: new Date(Date.now() + 200 * 24 * 60 * 60 * 1000),
        reason: "Hasta nuevo aviso es justo lo que no se concede",
      }),
    ).rejects.toThrow(/longer than/);
  });
});

describe("resolving", () => {
  it("the TypeScript rule and the SQL helper agree", async () => {
    const decision = await resolveCaptureAuthorization(db.runtime, dataManager(), {
      campaignId,
      surveyVersionId: versionId,
    });
    expect(decision.authorized).toBe(true);
    expect(
      await hasCaptureAuthorizationInDatabase(db.runtime, dataManager(), {
        campaignId,
        surveyVersionId: versionId,
      }),
    ).toBe(true);
  });

  it("names the refusal for an instrument that is not on the allowlist, in both", async () => {
    const decision = await resolveCaptureAuthorization(db.runtime, dataManager(), {
      campaignId,
      surveyVersionId: otherVersionId,
    });
    expect(decision).toEqual({ authorized: false, refusal: "instrument_not_allowed" });
    expect(
      await hasCaptureAuthorizationInDatabase(db.runtime, dataManager(), {
        campaignId,
        surveyVersionId: otherVersionId,
      }),
    ).toBe(false);
  });

  it("refuses another data manager with no authorization, in both", async () => {
    const other = ctxFor(otherManager, "PROJECT_DATA_MANAGER");
    expect(
      await resolveCaptureAuthorization(db.runtime, other, {
        campaignId,
        surveyVersionId: versionId,
      }),
    ).toEqual({ authorized: false, refusal: "none_granted" });
    expect(
      await hasCaptureAuthorizationInDatabase(db.runtime, other, {
        campaignId,
        surveyVersionId: versionId,
      }),
    ).toBe(false);
  });

  /** Asking about somebody else is reading the project's workflow, and needs `field.read`. */
  it("refuses to answer about another person without field.read", async () => {
    await expect(
      resolveCaptureAuthorization(db.runtime, ctxFor(technician, "FIELD_TECHNICIAN"), {
        campaignId,
        surveyVersionId: versionId,
        userId: alexys.userId,
      }),
    ).rejects.toThrow();
  });
});

describe("revoking", () => {
  it("writes a row, refuses a second one, and the helper stops saying yes", async () => {
    const subject = await join("app-ca-revoked", "PROJECT_DATA_MANAGER", w.projectX.id);
    const granted = await grantCaptureAuthorization(db.runtime, coordinator(), {
      subjectMembershipId: subject.membershipId,
      operation: { kind: "CAMPAIGN", campaignId },
      instruments: [{ templateId, surveyVersionId: versionId }],
      ...window(),
      reason: "Apoyo acordado para la semana del operativo",
    });
    const subjectCtx = ctxFor(subject, "PROJECT_DATA_MANAGER");
    expect(
      await hasCaptureAuthorizationInDatabase(db.runtime, subjectCtx, {
        campaignId,
        surveyVersionId: versionId,
      }),
    ).toBe(true);

    await revokeCaptureAuthorization(db.runtime, coordinator(), {
      authorizationId: granted.authorizationId,
      reason: "Terminó el apoyo acordado con coordinación",
    });

    expect(
      await hasCaptureAuthorizationInDatabase(db.runtime, subjectCtx, {
        campaignId,
        surveyVersionId: versionId,
      }),
    ).toBe(false);
    expect(
      await resolveCaptureAuthorization(db.runtime, subjectCtx, {
        campaignId,
        surveyVersionId: versionId,
      }),
    ).toEqual({ authorized: false, refusal: "revoked" });

    await expect(
      revokeCaptureAuthorization(db.runtime, coordinator(), {
        authorizationId: granted.authorizationId,
        reason: "Revocar dos veces no es un segundo hecho",
      }),
    ).rejects.toThrow(/already revoked/);

    const audit = await db.migrator.execute<{ object_id: string }>(sql`
      select object_id from audit.log
       where action = 'field.capture_authorization.revoked'
       order by occurred_at desc limit 1
    `);
    expect(audit.rows[0]?.object_id).toBe(granted.authorizationId);
  });

  it("refuses a caller without field.campaigns.manage", async () => {
    const [row] = (
      await db.migrator.execute<{ id: string }>(
        sql`select id from app.capture_authorization order by granted_at limit 1`,
      )
    ).rows;
    await expect(
      revokeCaptureAuthorization(db.runtime, dataManager(), {
        authorizationId: row?.id ?? randomUUID(),
        reason: "Un gestor no revoca su propia autorización",
      }),
    ).rejects.toThrow();
  });
});

describe("reading", () => {
  it("the coordinator's list names the operation, the instruments and the state", async () => {
    const list = await listCaptureAuthorizations(db.runtime, coordinator());
    expect(list.length).toBeGreaterThan(0);
    const mine = list.find((a) => a.subjectUserId === alexys.userId);
    expect(mine?.operationName).toBe("Operativo de cerramientos");
    expect(mine?.state).toBe("active");
    expect(mine?.instruments.map((i) => i.surveyVersionId)).toEqual([versionId]);
    // No reason on the list item: the surface shows the decision, not its wording.
    expect(Object.keys(mine ?? {})).not.toContain("reason");
  });

  it("the grant form offers no technician and never the caller", async () => {
    const options = await listCaptureAuthorizationOptions(db.runtime, coordinator());
    const ids = options.members.map((m) => m.membershipId);
    expect(ids).toContain(alexys.membershipId);
    // A technician captures by role; authorizing one would be a row that changes nothing.
    expect(ids).not.toContain(technician.membershipId);
    expect(ids).not.toContain(coordinatorPerson.membershipId);
    expect(options.operations.map((o) => o.campaignId)).toContain(campaignId);
    expect(options.instruments.map((i) => i.surveyVersionId)).toEqual(
      expect.arrayContaining([versionId, otherVersionId]),
    );
    expect(otherTemplateId).not.toBe(templateId);
  });

  /**
   * A `PROJECT_DATA_MANAGER` **does** hold `field.read` (ADR-030), so the authorized person reads
   * the project's list — the operational workflow, which is what a list of who may capture is.
   * What they must still not read is anybody's answers, and §3.1's door is untouched.
   *
   * A role without `field.read` sees only its own row, which is the policy's second branch; the
   * row-level suite proves that one directly, as `eia_app`, with raw contexts.
   */
  it("a technician sees none of the project's authorizations", async () => {
    const list = await listCaptureAuthorizations(
      db.runtime,
      ctxFor(technician, "FIELD_TECHNICIAN"),
    );
    expect(list).toEqual([]);
    expect(
      (PROJECT_ROLE_PERMISSIONS.PROJECT_DATA_MANAGER as ReadonlySet<string>).has("field.read"),
    ).toBe(true);
    expect(
      (PROJECT_ROLE_PERMISSIONS.FIELD_TECHNICIAN as ReadonlySet<string>).has("field.read"),
    ).toBe(false);
  });
});

describe("what the authorization does not widen", () => {
  /**
   * The owner's distinction, through the real read model: an authorized data manager is **not** a
   * candidate for ordinary parcel assignments. `listEligibleTechnicians` asks for the role, and an
   * authorization writes no membership.
   */
  it("does not make the authorized person a candidate for parcel assignments", async () => {
    const candidates = await listEligibleTechnicians(db.runtime, coordinator(), campaignId);
    const ids = candidates.map((c) => c.membershipId);
    expect(ids).toContain(technician.membershipId);
    expect(ids).not.toContain(alexys.membershipId);
  });

  /**
   * And it adds no permission to the person's resolved context. The authorization is a row the
   * capture path consults; it is not a role, and `PROJECT_ROLE_PERMISSIONS` is what a context is
   * built from (ADR-030's shape, unchanged).
   */
  it("leaves the authorized person's permission set exactly as their role defines it", () => {
    const ctx = dataManager();
    expect(ctx.permissions).toBe(PROJECT_ROLE_PERMISSIONS.PROJECT_DATA_MANAGER);
    for (const absent of [
      "field.capture",
      "field.capture.authorized",
      "field.responses.read",
      "media.upload",
    ] as const) {
      expect((ctx.permissions as ReadonlySet<string>).has(absent)).toBe(false);
    }
  });
});

/**
 * The operation that has no campaign (ADR-043 §3, migration 0066).
 *
 * The owner's first deliverable is a technician capturing an interview at an assembly held before
 * the cartography arrives: no active campaign, no parcel, no geometry, no assignment. An
 * authorization whose operation had to be a campaign could not have been written for it at all —
 * so these are the tests that say the mechanism reaches the case it exists for.
 */
describe("a jornada, for a capture with no campaign", () => {
  let subject: Person;

  beforeAll(async () => {
    subject = await join("app-ca-jornada", "PROJECT_DATA_MANAGER", w.projectX.id);
    await grantCaptureAuthorization(db.runtime, coordinator(), {
      subjectMembershipId: subject.membershipId,
      operation: { kind: "JORNADA", label: "Asamblea de Los Hachos, 11 de diciembre" },
      instruments: [{ templateId, surveyVersionId: versionId }],
      ...window(),
      reason: "Entrevistas de asamblea antes de que llegue la cartografía",
    });
  });

  it("authorizes a capture with no campaign, in the rule and in the helper alike", async () => {
    const ctx = ctxFor(subject, "PROJECT_DATA_MANAGER");
    expect(
      await resolveCaptureAuthorization(db.runtime, ctx, {
        campaignId: null,
        surveyVersionId: versionId,
      }),
    ).toMatchObject({ authorized: true });
    expect(
      await hasCaptureAuthorizationInDatabase(db.runtime, ctx, {
        campaignId: null,
        surveyVersionId: versionId,
      }),
    ).toBe(true);
  });

  /** NULL is not a wildcard, in either implementation. */
  it("refuses the campaign's capture, and refuses a campaign authorization asked with none", async () => {
    const jornadaCtx = ctxFor(subject, "PROJECT_DATA_MANAGER");
    expect(
      await resolveCaptureAuthorization(db.runtime, jornadaCtx, {
        campaignId,
        surveyVersionId: versionId,
      }),
    ).toEqual({ authorized: false, refusal: "not_this_operation" });
    expect(
      await hasCaptureAuthorizationInDatabase(db.runtime, jornadaCtx, {
        campaignId,
        surveyVersionId: versionId,
      }),
    ).toBe(false);

    // And the other direction: Alexys holds a campaign authorization and no jornada.
    expect(
      await resolveCaptureAuthorization(db.runtime, dataManager(), {
        campaignId: null,
        surveyVersionId: versionId,
      }),
    ).toEqual({ authorized: false, refusal: "not_this_operation" });
    expect(
      await hasCaptureAuthorizationInDatabase(db.runtime, dataManager(), {
        campaignId: null,
        surveyVersionId: versionId,
      }),
    ).toBe(false);
  });

  it("shows up in the list as a jornada, by its own name", async () => {
    const list = await listCaptureAuthorizations(db.runtime, coordinator());
    const mine = list.find((a) => a.subjectUserId === subject.userId);
    expect(mine?.operationKind).toBe("JORNADA");
    expect(mine?.operationCampaignId).toBeNull();
    expect(mine?.operationName).toBe("Asamblea de Los Hachos, 11 de diciembre");
    // The campaign authorization is still listed beside it, by the campaign's name.
    const campaignOne = list.find((a) => a.subjectUserId === alexys.userId);
    expect(campaignOne?.operationKind).toBe("CAMPAIGN");
    expect(campaignOne?.operationName).toBe("Operativo de cerramientos");
  });

  it("refuses a jornada nobody could recognise", async () => {
    await expect(
      grantCaptureAuthorization(db.runtime, coordinator(), {
        subjectMembershipId: otherManager.membershipId,
        operation: { kind: "JORNADA", label: "   " },
        instruments: [{ templateId, surveyVersionId: versionId }],
        ...window(),
        reason: "Una jornada sin nombre no es una jornada",
      }),
    ).rejects.toThrow();
  });

  /** A jornada is still bounded: the window is what prevents a standing capture right. */
  it("still refuses a window longer than the cap", async () => {
    await expect(
      grantCaptureAuthorization(db.runtime, coordinator(), {
        subjectMembershipId: otherManager.membershipId,
        operation: { kind: "JORNADA", label: "Asamblea sin fecha de término" },
        instruments: [{ templateId, surveyVersionId: versionId }],
        validFrom: new Date(),
        validUntil: new Date(Date.now() + 200 * 24 * 60 * 60 * 1000),
        reason: "Hasta nuevo aviso es justo lo que no se concede",
      }),
    ).rejects.toThrow(/longer than/);
  });

  it("records the kind in the audit line, and the jornada's own words nowhere in it", async () => {
    const audit = await db.migrator.execute<{ details: Record<string, unknown> }>(sql`
      select details from audit.log
       where action = 'field.capture_authorization.granted'
         and details->>'operationKind' = 'JORNADA'
       order by occurred_at desc limit 1
    `);
    const details = audit.rows[0]?.details;
    expect(details).toMatchObject({ operationKind: "JORNADA", operationCampaignId: null });
    // The label is a coordinator's words about a place and a day; it stays on the row.
    expect(JSON.stringify(details)).not.toContain("Los Hachos");
  });
});
