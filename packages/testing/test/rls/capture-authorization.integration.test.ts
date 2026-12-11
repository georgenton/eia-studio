import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asContext,
  attempt,
  createCampaign,
  createProjectMembership,
  createParcelWithGeometry,
  createProvenanceRecord,
  createPublishedSurvey,
  createSpatialDatasetVersion,
  createTenantMembership,
  createUser,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  type TwoTenantWorld,
} from "../../src/index";

/**
 * Own-capture authorization at the row level, and the helper other migrations call (ADR-043).
 *
 * **Every assertion here runs as `eia_app`**, through `asContext`, never as the migrator. A test
 * that proved a policy while connected as the owner would prove nothing: the owner is bound by
 * `FORCE ROW LEVEL SECURITY` and nothing else, and the question is what the runtime role sees.
 *
 * The seven refusals the owner asked for, in the order they appear below: another *Gestor de
 * información* with no authorization; another technician; another organisation; another project;
 * an authorization revoked **while a capture transaction is open**; an expired one; and a
 * questionnaire version that is not on the allowlist.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;

interface Person {
  readonly userId: string;
  readonly membershipId: string;
}

let alexys: Person; // a PROJECT_DATA_MANAGER in project X, authorized
let otherManager: Person; // a PROJECT_DATA_MANAGER in project X, never authorized
let technician: Person; // a FIELD_TECHNICIAN in project X
let coordinator: Person; // grants and revokes
let foreigner: Person; // tenant B
let managerInY: Person; // project Y of the same tenant

let provenanceX: string;
let campaignX: string;
let versionAllowed: string;
let versionNotAllowed: string;
let templateAllowed: string;
let parcelX: string;
let authorizationId: string;

const ctxX = (userId: string) => ({ userId, tenantId: w.tenantA.id, projectId: w.projectX.id });

async function join(label: string, role: string, tenantId: string, projectId: string) {
  const user = await createUser(db.migrator, label);
  const tenantMembership = await createTenantMembership(db.migrator, {
    tenantId,
    userId: user.id,
    role: "MEMBER",
  });
  const projectMembership = await createProjectMembership(db.migrator, {
    tenantId,
    projectId,
    tenantMembershipId: tenantMembership.id,
    role: role as "PROJECT_DATA_MANAGER",
  });
  return { userId: user.id, membershipId: projectMembership.id };
}

/**
 * Write a grant the way the product does — as the coordinator, under RLS, through `eia_app`.
 *
 * `fieldReadAccess` is on because the insert policy requires `app.can_read_field_workflow()`: a
 * coordinator holds `field.read`, and the application layer carries that into the transaction
 * exactly as `withFieldContext` does (SECURITY.md §10b).
 */
async function grant(input: {
  readonly subject: Person;
  /** `null` writes the jornada kind instead: the operation a loose capture belongs to. */
  readonly campaignId: string | null;
  readonly jornada?: string;
  readonly versionId: string;
  readonly templateId: string;
  readonly validFrom: string;
  readonly validUntil: string;
  readonly projectId?: string;
}): Promise<string> {
  const projectId = input.projectId ?? w.projectX.id;
  const id = randomUUID();
  await asContext(
    db.runtime,
    {
      userId: coordinator.userId,
      tenantId: w.tenantA.id,
      projectId,
      fieldWorkflowAccess: true,
    },
    async (tx) => {
      await tx.execute(sql`
        insert into app.capture_authorization
          (id, tenant_id, project_id, subject_membership_id, subject_user_id,
           operation_campaign_id, operation_label, valid_from, valid_until, reason,
           granted_by_user_id)
        values (${id}, ${w.tenantA.id}, ${projectId}, ${input.subject.membershipId},
                ${input.subject.userId}, ${input.campaignId},
                ${input.campaignId === null ? (input.jornada ?? "Asamblea de prueba, 11 dic") : null},
                ${input.validFrom}::timestamptz, ${input.validUntil}::timestamptz,
                'Apoyo autorizado por coordinación para este operativo',
                ${coordinator.userId})
      `);
      await tx.execute(sql`
        insert into app.capture_authorization_instrument
          (id, tenant_id, project_id, authorization_id, template_id, survey_version_id)
        values (${randomUUID()}, ${w.tenantA.id}, ${projectId}, ${id},
                ${input.templateId}, ${input.versionId})
      `);
    },
  );
  return id;
}

/** The policy's own question, asked as the caller it is about. */
async function helperSays(
  userId: string,
  scope: { tenantId: string; projectId: string },
  campaignId: string | null,
  versionId: string,
): Promise<boolean> {
  return asContext(db.runtime, { userId, ...scope }, async (tx) => {
    const result = await tx.execute<{ allowed: boolean }>(sql`
      select app.has_capture_authorization(
               ${scope.tenantId}::uuid, ${scope.projectId}::uuid,
               ${campaignId}::uuid, ${versionId}::uuid) as allowed
    `);
    return result.rows[0]?.allowed === true;
  });
}

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);

  alexys = await join("ca-alexys", "PROJECT_DATA_MANAGER", w.tenantA.id, w.projectX.id);
  otherManager = await join(
    "ca-other-manager",
    "PROJECT_DATA_MANAGER",
    w.tenantA.id,
    w.projectX.id,
  );
  technician = await join("ca-technician", "FIELD_TECHNICIAN", w.tenantA.id, w.projectX.id);
  coordinator = await join("ca-coordinator", "COORDINATOR", w.tenantA.id, w.projectX.id);
  foreigner = await join("ca-foreigner", "COORDINATOR", w.tenantB.id, w.projectZ.id);
  managerInY = await join("ca-manager-y", "PROJECT_DATA_MANAGER", w.tenantA.id, w.projectY.id);

  provenanceX = (
    await createProvenanceRecord(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      regime: "LIVE_OPERATIONAL",
    })
  ).id;

  const allowed = await createPublishedSurvey(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: provenanceX,
  });
  versionAllowed = allowed.versionId;
  templateAllowed = allowed.templateId;

  const notAllowed = await createPublishedSurvey(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: provenanceX,
  });
  versionNotAllowed = notAllowed.versionId;

  const datasetVersion = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: provenanceX,
  });
  parcelX = (
    await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: provenanceX,
      datasetVersionId: datasetVersion.id,
      parcelCode: "CA-001",
    })
  ).parcelId;

  campaignX = (
    await createCampaign(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: provenanceX,
      surveyVersionId: versionAllowed,
    })
  ).id;

  authorizationId = await grant({
    subject: alexys,
    campaignId: campaignX,
    versionId: versionAllowed,
    templateId: templateAllowed,
    validFrom: "2020-01-01T00:00:00Z",
    validUntil: "2099-01-01T00:00:00Z",
  });
});

afterAll(() => db.close());

describe("app.has_capture_authorization", () => {
  it("says yes to the authorized person, for the named operation and instrument", async () => {
    expect(
      await helperSays(
        alexys.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(true);
  });

  /** Negative control 1: another *Gestor de información*, same project, no authorization. */
  it("says no to another data manager with no authorization", async () => {
    expect(
      await helperSays(
        otherManager.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(false);
  });

  /** Negative control 2: a technician. They capture by role; they hold no authorization row. */
  it("says no to another technician", async () => {
    expect(
      await helperSays(
        technician.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(false);
  });

  /** Negative control 3: another organisation, asking about tenant A's identifiers. */
  it("says no across organisations", async () => {
    expect(
      await helperSays(
        foreigner.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(false);
    // And from inside their own tenant, naming tenant A's project: still nothing.
    expect(
      await helperSays(
        foreigner.userId,
        { tenantId: w.tenantB.id, projectId: w.projectZ.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(false);
  });

  /** Negative control 4: the same person, in another project of the same organisation. */
  it("says no in another project", async () => {
    expect(
      await helperSays(
        alexys.userId,
        { tenantId: w.tenantA.id, projectId: w.projectY.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(false);
    expect(
      await helperSays(
        managerInY.userId,
        { tenantId: w.tenantA.id, projectId: w.projectY.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(false);
  });

  /** Negative control 7: a version the allowlist does not name. */
  it("says no to a questionnaire version that is not on the allowlist", async () => {
    expect(
      await helperSays(
        alexys.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        campaignX,
        versionNotAllowed,
      ),
    ).toBe(false);
  });

  /** Negative control 6: a window that has closed. */
  it("says no to an expired authorization", async () => {
    const expiredSubject = await join(
      "ca-expired",
      "PROJECT_DATA_MANAGER",
      w.tenantA.id,
      w.projectX.id,
    );
    await grant({
      subject: expiredSubject,
      campaignId: campaignX,
      versionId: versionAllowed,
      templateId: templateAllowed,
      validFrom: "2020-01-01T00:00:00Z",
      validUntil: "2021-01-01T00:00:00Z",
    });
    expect(
      await helperSays(
        expiredSubject.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(false);
  });

  /** A window that has not opened yet is refused too, which is the other half of a window. */
  it("says no before the window opens", async () => {
    const future = await join("ca-future", "PROJECT_DATA_MANAGER", w.tenantA.id, w.projectX.id);
    await grant({
      subject: future,
      campaignId: campaignX,
      versionId: versionAllowed,
      templateId: templateAllowed,
      validFrom: "2099-01-01T00:00:00Z",
      validUntil: "2099-06-01T00:00:00Z",
    });
    expect(
      await helperSays(
        future.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(false);
  });

  /**
   * Negative control 5, and the one that matters most: **revoked during a capture**.
   *
   * The capture's transaction is already open and has already been told yes. The revocation is
   * committed from another connection. The next statement in the open transaction must see it.
   *
   * This is why the helper asks whether a revocation **exists** and never compares `revoked_at` to
   * `now()`: `now()` is the transaction's start time, so a timestamp comparison would have found
   * the revocation "in the future" and let the capture through — exactly the case the mechanism is
   * for.
   */
  it("stops saying yes mid-transaction when the authorization is revoked", async () => {
    const subject = await join("ca-midflight", "PROJECT_DATA_MANAGER", w.tenantA.id, w.projectX.id);
    const id = await grant({
      subject,
      campaignId: campaignX,
      versionId: versionAllowed,
      templateId: templateAllowed,
      validFrom: "2020-01-01T00:00:00Z",
      validUntil: "2099-01-01T00:00:00Z",
    });

    const ask = sql`
      select app.has_capture_authorization(
               ${w.tenantA.id}::uuid, ${w.projectX.id}::uuid,
               ${campaignX}::uuid, ${versionAllowed}::uuid) as allowed
    `;

    await asContext(db.runtime, ctxX(subject.userId), async (tx) => {
      const before = await tx.execute<{ allowed: boolean }>(ask);
      expect(before.rows[0]?.allowed).toBe(true);

      // Another connection, another transaction, committed while this one is open.
      await asContext(
        db.runtime,
        {
          userId: coordinator.userId,
          tenantId: w.tenantA.id,
          projectId: w.projectX.id,
          fieldWorkflowAccess: true,
        },
        async (other) => {
          await other.execute(sql`
            insert into app.capture_authorization_revocation
              (id, tenant_id, project_id, authorization_id, reason, revoked_by_user_id)
            values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${id},
                    'Terminó el apoyo acordado con coordinación', ${coordinator.userId})
          `);
        },
      );

      const after = await tx.execute<{ allowed: boolean }>(ask);
      expect(after.rows[0]?.allowed).toBe(false);
    });
  });

  /** A suspended membership ends the authorization without anybody having to revoke it. */
  it("says no once the membership behind it is suspended", async () => {
    const subject = await join("ca-suspended", "PROJECT_DATA_MANAGER", w.tenantA.id, w.projectX.id);
    await grant({
      subject,
      campaignId: campaignX,
      versionId: versionAllowed,
      templateId: templateAllowed,
      validFrom: "2020-01-01T00:00:00Z",
      validUntil: "2099-01-01T00:00:00Z",
    });
    expect(
      await helperSays(
        subject.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(true);
    await db.migrator.execute(sql`
      update app.project_membership set status = 'suspended' where id = ${subject.membershipId}
    `);
    expect(
      await helperSays(
        subject.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(false);
  });
});

/**
 * The operation has two kinds, and `p_campaign` is nullable (ADR-043 §3).
 *
 * Migration 0066 anchors a response to a `field_loose_capture` when there is no assignment — an
 * interview at an assembly held before the cartography arrives, where no campaign is reachable
 * from the row at all. The caller therefore has nothing to pass, and NULL means *the operation
 * with no campaign*.
 *
 * The two refusals below are the reason this is asserted rather than assumed: the obvious
 * implementation (`IS NOT DISTINCT FROM`, or treating a NULL argument as "any") passes every other
 * test in this file and turns one operation's authorization into a standing right across all of
 * them.
 */
describe("the operation with no campaign", () => {
  let jornadaSubject: Person;

  beforeAll(async () => {
    jornadaSubject = await join("ca-jornada", "PROJECT_DATA_MANAGER", w.tenantA.id, w.projectX.id);
    await grant({
      subject: jornadaSubject,
      campaignId: null,
      jornada: "Asamblea de Los Hachos, 11 de diciembre",
      versionId: versionAllowed,
      templateId: templateAllowed,
      validFrom: "2020-01-01T00:00:00Z",
      validUntil: "2099-01-01T00:00:00Z",
    });
  });

  it("says yes to a jornada authorization asked with no campaign", async () => {
    expect(
      await helperSays(
        jornadaSubject.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        null,
        versionAllowed,
      ),
    ).toBe(true);
  });

  /** Negative control: a **campaign** authorization asked with NULL. */
  it("says no when a campaign authorization is asked about a capture with no campaign", async () => {
    expect(
      await helperSays(
        alexys.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        null,
        versionAllowed,
      ),
    ).toBe(false);
  });

  /** Negative control: a **jornada** authorization asked with a campaign. */
  it("says no when a jornada authorization is asked about a campaign's capture", async () => {
    expect(
      await helperSays(
        jornadaSubject.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(false);
  });

  it("still refuses an instrument that is not on a jornada's allowlist", async () => {
    expect(
      await helperSays(
        jornadaSubject.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        null,
        versionNotAllowed,
      ),
    ).toBe(false);
  });

  it("still refuses a jornada across organisations and across projects", async () => {
    expect(
      await helperSays(
        jornadaSubject.userId,
        { tenantId: w.tenantA.id, projectId: w.projectY.id },
        null,
        versionAllowed,
      ),
    ).toBe(false);
    expect(
      await helperSays(
        foreigner.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        null,
        versionAllowed,
      ),
    ).toBe(false);
  });

  /** And a jornada is bounded by its window like any other, which is the real guard (§3). */
  it("still expires a jornada authorization", async () => {
    const subject = await join(
      "ca-jornada-vieja",
      "PROJECT_DATA_MANAGER",
      w.tenantA.id,
      w.projectX.id,
    );
    await grant({
      subject,
      campaignId: null,
      versionId: versionAllowed,
      templateId: templateAllowed,
      validFrom: "2020-01-01T00:00:00Z",
      validUntil: "2021-01-01T00:00:00Z",
    });
    expect(
      await helperSays(
        subject.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        null,
        versionAllowed,
      ),
    ).toBe(false);
  });

  /** A revocation settles a jornada the same way, and just as immediately. */
  it("stops saying yes to a jornada once it is revoked", async () => {
    const subject = await join(
      "ca-jornada-revocada",
      "PROJECT_DATA_MANAGER",
      w.tenantA.id,
      w.projectX.id,
    );
    const id = await grant({
      subject,
      campaignId: null,
      versionId: versionAllowed,
      templateId: templateAllowed,
      validFrom: "2020-01-01T00:00:00Z",
      validUntil: "2099-01-01T00:00:00Z",
    });
    await asContext(
      db.runtime,
      {
        userId: coordinator.userId,
        tenantId: w.tenantA.id,
        projectId: w.projectX.id,
        fieldWorkflowAccess: true,
      },
      async (tx) => {
        await tx.execute(sql`
          insert into app.capture_authorization_revocation
            (id, tenant_id, project_id, authorization_id, reason, revoked_by_user_id)
          values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${id},
                  'Terminó la jornada acordada con coordinación', ${coordinator.userId})
        `);
      },
    );
    expect(
      await helperSays(
        subject.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        null,
        versionAllowed,
      ),
    ).toBe(false);
  });
});

/**
 * Exactly one operation, and a window that always closes.
 *
 * `operation_campaign_id` is nullable now, so *an authorization always names an operation* is
 * carried by a CHECK rather than by NOT NULL; and the thing that actually prevents a standing
 * capture right is `valid_until NOT NULL`, which is asserted here rather than left to be inferred
 * from a column that turned out to be nullable.
 */
describe("exactly one operation, and a closed window", () => {
  const insert = (operationColumns: string, values: string) =>
    attempt(
      db.migrator.execute(
        sql.raw(`
          insert into app.capture_authorization
            (id, tenant_id, project_id, subject_membership_id, subject_user_id,
             ${operationColumns}, valid_from, valid_until, reason, granted_by_user_id)
          values (gen_random_uuid(), '${w.tenantA.id}', '${w.projectX.id}',
                  '${alexys.membershipId}', '${alexys.userId}', ${values},
                  now(), now() + interval '7 days',
                  'Una fila que nombra el operativo mal', '${coordinator.userId}')
        `),
      ),
    );

  it("refuses an authorization that names both kinds", async () => {
    expect(
      await insert(
        "operation_campaign_id, operation_label",
        `'${campaignX}', 'Asamblea y campaña'`,
      ),
    ).toMatch(/capture_authorization_one_operation/);
  });

  it("refuses an authorization that names neither", async () => {
    expect(await insert("operation_campaign_id, operation_label", "null, null")).toMatch(
      /capture_authorization_one_operation/,
    );
  });

  /** `''` is not null, so without its own CHECK it would satisfy `num_nonnulls(...) = 1`. */
  it("refuses a jornada named nothing, or named too much", async () => {
    expect(await insert("operation_campaign_id, operation_label", "null, '   '")).toMatch(
      /capture_authorization_operation_label_shape/,
    );
    expect(
      await insert("operation_campaign_id, operation_label", "null, repeat('x', 121)"),
    ).toMatch(/capture_authorization_operation_label_shape/);
    expect(
      await insert("operation_campaign_id, operation_label", "null, 'Asamblea de Los Hachos'"),
    ).toBeNull();
  });

  /** The guard against a standing right: no authorization is open-ended. */
  it("refuses an authorization with no end", async () => {
    const column = await db.migrator.execute<{ is_nullable: string }>(sql`
      select is_nullable from information_schema.columns
       where table_schema = 'app' and table_name = 'capture_authorization'
         and column_name = 'valid_until'
    `);
    expect(column.rows[0]?.is_nullable).toBe("NO");
    expect(
      await attempt(
        db.migrator.execute(sql`
          insert into app.capture_authorization
            (id, tenant_id, project_id, subject_membership_id, subject_user_id,
             operation_label, valid_from, valid_until, reason, granted_by_user_id)
          values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${alexys.membershipId},
                  ${alexys.userId}, 'Asamblea sin fecha de término', now(), null,
                  'Hasta nuevo aviso es justo lo que no se concede', ${coordinator.userId})
        `),
      ),
    ).toMatch(/valid_until/);
  });

  /** And the operation pointer, when it is a campaign, is still a real campaign of this project. */
  it("refuses a campaign operation that is not a campaign", async () => {
    expect(
      await insert("operation_campaign_id, operation_label", `'${randomUUID()}', null`),
    ).toMatch(/capture_authorization_campaign_fk/);
  });
});

describe("rows, and who may see or write them", () => {
  it("another organisation sees none of it", async () => {
    const counted = await asContext(
      db.runtime,
      { userId: foreigner.userId, tenantId: w.tenantB.id, projectId: w.projectZ.id },
      async (tx) =>
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from app.capture_authorization`,
          )
        ).rows[0]?.n,
    );
    expect(counted).toBe(0);
  });

  /** Project Y's context sees project X's authorizations not at all. */
  it("another project of the same organisation sees none of it", async () => {
    const counted = await asContext(
      db.runtime,
      {
        userId: managerInY.userId,
        tenantId: w.tenantA.id,
        projectId: w.projectY.id,
        fieldWorkflowAccess: true,
      },
      async (tx) =>
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from app.capture_authorization`,
          )
        ).rows[0]?.n,
    );
    expect(counted).toBe(0);
  });

  /**
   * The row-ownership predicate of SECURITY.md §10b, applied to an authorization: a caller with no
   * `field.read` sees **their own** and nobody else's.
   */
  it("a caller without field.read sees only their own authorization", async () => {
    /*
     * Asserted as *every row I see is mine* rather than as a count: a count would have to be
     * maintained as this file grows, and the policy's claim is about ownership, not arithmetic.
     */
    const own = await asContext(db.runtime, ctxX(alexys.userId), async (tx) =>
      (
        await tx.execute<{ subject_user_id: string }>(
          sql`select subject_user_id from app.capture_authorization`,
        )
      ).rows.map((r) => r.subject_user_id),
    );
    expect(own.length).toBeGreaterThan(0);
    expect(new Set(own)).toEqual(new Set([alexys.userId]));

    const technicianSees = await asContext(
      db.runtime,
      ctxX(technician.userId),
      async (tx) =>
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from app.capture_authorization`,
          )
        ).rows[0]?.n,
    );
    expect(technicianSees).toBe(0);
  });

  it("a caller with field.read sees somebody else's, and a caller without it does not", async () => {
    const read = (ctx: Parameters<typeof asContext>[1]) =>
      asContext(
        db.runtime,
        ctx,
        async (tx) =>
          (
            await tx.execute<{ n: number }>(
              sql`select count(*)::int as n from app.capture_authorization where id = ${authorizationId}`,
            )
          ).rows[0]?.n,
      );
    // The coordinator holds `field.read`; the authorization is Alexys's, not theirs.
    expect(await read({ ...ctxX(coordinator.userId), fieldWorkflowAccess: true })).toBe(1);
    // Another data manager on the same project holds no `field.read` and it is not their row.
    expect(await read(ctxX(otherManager.userId))).toBe(0);
  });

  /** Nobody authorizes themselves into the table: the insert policy names the granter. */
  it("refuses a grant attributed to somebody else", async () => {
    const refused = await attempt(
      asContext(
        db.runtime,
        { ...ctxX(alexys.userId), fieldWorkflowAccess: true },
        async (tx) =>
          await tx.execute(sql`
            insert into app.capture_authorization
              (id, tenant_id, project_id, subject_membership_id, subject_user_id,
               operation_campaign_id, valid_from, valid_until, reason, granted_by_user_id)
            values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${alexys.membershipId},
                    ${alexys.userId}, ${campaignX}, now(), now() + interval '7 days',
                    'Me autorizo a mí mismo, que es justo lo que no se puede',
                    ${coordinator.userId})
          `),
      ),
    );
    expect(refused).toMatch(/row-level security/i);
  });

  /** A technician cannot write one at all: the insert policy requires `field.read`. */
  it("refuses a grant written by a caller without field.read", async () => {
    const refused = await attempt(
      asContext(
        db.runtime,
        ctxX(technician.userId),
        async (tx) =>
          await tx.execute(sql`
            insert into app.capture_authorization
              (id, tenant_id, project_id, subject_membership_id, subject_user_id,
               operation_campaign_id, valid_from, valid_until, reason, granted_by_user_id)
            values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${technician.membershipId},
                    ${technician.userId}, ${campaignX}, now(), now() + interval '7 days',
                    'Un técnico no se autoriza a sí mismo', ${technician.userId})
          `),
      ),
    );
    expect(refused).toMatch(/row-level security/i);
  });

  /** The denormalised user must be the membership's user, or the row authorizes the wrong person. */
  it("refuses a grant whose subject user and membership disagree", async () => {
    const refused = await attempt(
      asContext(
        db.runtime,
        { ...ctxX(coordinator.userId), fieldWorkflowAccess: true },
        async (tx) =>
          await tx.execute(sql`
            insert into app.capture_authorization
              (id, tenant_id, project_id, subject_membership_id, subject_user_id,
               operation_campaign_id, valid_from, valid_until, reason, granted_by_user_id)
            values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${alexys.membershipId},
                    ${otherManager.userId}, ${campaignX}, now(), now() + interval '7 days',
                    'La membresía y la persona no coinciden', ${coordinator.userId})
          `),
      ),
    );
    expect(refused).toMatch(/capture_authorization_subject/);
  });
});

describe("a decision is never edited", () => {
  it("the runtime role has no UPDATE or DELETE on any of the three tables", async () => {
    const rows = await db.migrator.execute<{
      table_name: string;
      privilege_type: string;
    }>(sql`
      select table_name, privilege_type
        from information_schema.role_table_grants
       where grantee = 'eia_app' and table_schema = 'app'
         and table_name in ('capture_authorization', 'capture_authorization_instrument',
                            'capture_authorization_revocation')
       order by table_name, privilege_type
    `);
    const granted = rows.rows.map((r) => `${r.table_name}:${r.privilege_type}`);
    for (const table of [
      "capture_authorization",
      "capture_authorization_instrument",
      "capture_authorization_revocation",
    ]) {
      expect(granted, `${table} SELECT`).toContain(`${table}:SELECT`);
      expect(granted, `${table} INSERT`).toContain(`${table}:INSERT`);
      expect(granted, `${table} must not be updatable`).not.toContain(`${table}:UPDATE`);
      expect(granted, `${table} must not be deletable`).not.toContain(`${table}:DELETE`);
    }
  });

  /** And the trigger, so the owning role cannot either (the shape `specialist_review` uses). */
  it("the trigger refuses an UPDATE and a DELETE even for the owner", async () => {
    const updated = await attempt(
      db.migrator.execute(
        sql`update app.capture_authorization set reason = 'reescrito' where id = ${authorizationId}`,
      ),
    );
    expect(updated).toMatch(/capture_authorization_append_only/);
    const deleted = await attempt(
      db.migrator.execute(sql`delete from app.capture_authorization where id = ${authorizationId}`),
    );
    expect(deleted).toMatch(/capture_authorization_append_only/);
  });

  it("a reason nobody could act on is refused by the database too", async () => {
    const refused = await attempt(
      db.migrator.execute(sql`
        insert into app.capture_authorization
          (id, tenant_id, project_id, subject_membership_id, subject_user_id,
           operation_campaign_id, valid_from, valid_until, reason, granted_by_user_id)
        values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${alexys.membershipId},
                ${alexys.userId}, ${campaignX}, now(), now() + interval '7 days', 'ok',
                ${coordinator.userId})
      `),
    );
    expect(refused).toMatch(/capture_authorization_reason_present/);
  });

  it("a window with no duration is refused", async () => {
    const refused = await attempt(
      db.migrator.execute(sql`
        insert into app.capture_authorization
          (id, tenant_id, project_id, subject_membership_id, subject_user_id,
           operation_campaign_id, valid_from, valid_until, reason, granted_by_user_id)
        values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${alexys.membershipId},
                ${alexys.userId}, ${campaignX}, now(), now(),
                'Una ventana sin duración no autoriza nada', ${coordinator.userId})
      `),
    );
    expect(refused).toMatch(/capture_authorization_window/);
  });

  it("an authorization is revoked once", async () => {
    const id = await grant({
      subject: await join("ca-twice", "PROJECT_DATA_MANAGER", w.tenantA.id, w.projectX.id),
      campaignId: campaignX,
      versionId: versionAllowed,
      templateId: templateAllowed,
      validFrom: "2020-01-01T00:00:00Z",
      validUntil: "2099-01-01T00:00:00Z",
    });
    const revoke = () =>
      asContext(
        db.runtime,
        { ...ctxX(coordinator.userId), fieldWorkflowAccess: true },
        async (tx) =>
          await tx.execute(sql`
            insert into app.capture_authorization_revocation
              (id, tenant_id, project_id, authorization_id, reason, revoked_by_user_id)
            values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${id},
                    'Terminó el apoyo acordado con coordinación', ${coordinator.userId})
          `),
      );
    expect(await attempt(revoke())).toBeNull();
    expect(await attempt(revoke())).toMatch(/capture_authorization_revocation_once/);
  });
});

describe("the helper's own contract", () => {
  it("is SECURITY DEFINER, owned by eia_policy, with a pinned search_path and no PUBLIC grant", async () => {
    const rows = await db.migrator.execute<{
      secdef: boolean;
      owner: string;
      config: string[] | null;
      args: string;
      returns: string;
      public_execute: boolean;
    }>(sql`
      select p.prosecdef as secdef,
             pg_catalog.pg_get_userbyid(p.proowner) as owner,
             p.proconfig as config,
             pg_catalog.pg_get_function_identity_arguments(p.oid) as args,
             pg_catalog.format_type(p.prorettype, null) as returns,
             pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') as public_execute
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'app' and p.proname = 'has_capture_authorization'
    `);
    const fn = rows.rows[0];
    expect(fn).toBeDefined();
    expect(fn?.secdef).toBe(true);
    expect(fn?.owner).toBe("eia_policy");
    expect(fn?.returns).toBe("boolean");
    // The published signature, verbatim. A change here is a change to a contract other
    // migrations' policies call, so it fails this test rather than their policies at runtime.
    expect(fn?.args).toBe("p_tenant uuid, p_project uuid, p_campaign uuid, p_survey_version uuid");
    expect(fn?.config ?? []).toContain("search_path=pg_catalog, app, pg_temp");
    expect(fn?.public_execute).toBe(false);
  });

  it("takes no content: four uuids in, one boolean out", async () => {
    const rows = await db.migrator.execute<{ types: string }>(sql`
      select pg_catalog.pg_get_function_arguments(p.oid) as types
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'app' and p.proname = 'has_capture_authorization'
    `);
    const types = rows.rows[0]?.types ?? "";
    expect(types.match(/uuid/g)?.length).toBe(4);
    for (const forbidden of ["text", "jsonb", "json", "record", "bytea"]) {
      expect(types).not.toContain(forbidden);
    }
  });
});

describe("what an authorization does not do", () => {
  /**
   * The owner's words: *«El encargo de asamblea es independiente de ser candidato para
   * asignaciones prediales ordinarias. Mantén esa distinción.»*
   *
   * The candidate list for parcel assignment is `pm.role = 'FIELD_TECHNICIAN'`
   * (`listEligibleTechnicians`), and an authorization writes no membership and changes no role.
   * Asserted against the predicate itself rather than against a count, so it keeps holding if the
   * project gains technicians.
   */
  it("does not make the authorized person a candidate for parcel assignments", async () => {
    const rows = await asContext(
      db.runtime,
      { ...ctxX(coordinator.userId), fieldWorkflowAccess: true, fieldResponsesAccess: true },
      async (tx) =>
        (
          await tx.execute<{ user_id: string }>(sql`
            select tm.user_id
              from app.project_membership pm
              join app.tenant_membership tm
                on tm.tenant_id = pm.tenant_id and tm.id = pm.tenant_membership_id
             where pm.tenant_id = ${w.tenantA.id} and pm.project_id = ${w.projectX.id}
               and pm.status = 'active' and pm.role = 'FIELD_TECHNICIAN'
          `)
        ).rows,
    );
    const candidates = rows.map((r) => r.user_id);
    expect(candidates).toContain(technician.userId);
    expect(candidates).not.toContain(alexys.userId);
  });

  /**
   * It grants nothing about anybody's answers or photographs. `field.responses.read` is a separate
   * permission and the authorization neither carries it nor sets the transaction setting the
   * policies read, so the rows stay invisible — which is what `has_capture_authorization` returning
   * true must *not* change.
   */
  it("does not let the authorized person read another technician's responses or photographs", async () => {
    const assignmentId = randomUUID();
    const visitId = randomUUID();
    await db.migrator.execute(sql`
      insert into app.field_assignment
        (id, tenant_id, project_id, campaign_id, parcel_id, assignee_membership_id,
         assignee_user_id, status, provenance_id)
      values (${assignmentId}, ${w.tenantA.id}, ${w.projectX.id}, ${campaignX}, ${parcelX},
              ${technician.membershipId}, ${technician.userId}, 'PENDING', ${provenanceX})
    `);
    await db.migrator.execute(sql`
      insert into app.field_visit
        (id, tenant_id, project_id, assignment_id, technician_user_id, status, started_at,
         location_outcome, provenance_id)
      values (${visitId}, ${w.tenantA.id}, ${w.projectX.id}, ${assignmentId},
              ${technician.userId}, 'IN_PROGRESS', now(), 'not_attempted', ${provenanceX})
    `);

    // The authorized person, with their authorization live, and no `field.responses.read`.
    expect(
      await helperSays(
        alexys.userId,
        { tenantId: w.tenantA.id, projectId: w.projectX.id },
        campaignX,
        versionAllowed,
      ),
    ).toBe(true);

    const seen = await asContext(db.runtime, ctxX(alexys.userId), async (tx) => ({
      assignments: (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from app.field_assignment where id = ${assignmentId}`,
        )
      ).rows[0]?.n,
      visits: (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from app.field_visit where id = ${visitId}`,
        )
      ).rows[0]?.n,
      media: (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from app.field_media where visit_id = ${visitId}`,
        )
      ).rows[0]?.n,
    }));
    expect(seen.assignments).toBe(0);
    expect(seen.visits).toBe(0);
    expect(seen.media).toBe(0);
  });
});
