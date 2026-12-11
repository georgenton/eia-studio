import { describe, expect, it } from "vitest";

import {
  assertCaptureAuthorizationGrantable,
  assertCaptureAuthorizationRevocable,
  captureAuthorizationCoversOperation,
  captureAuthorizationState,
  CAPTURE_AUTHORIZATION_GRANTS,
  CAPTURE_AUTHORIZATION_LABEL_MAX_LENGTH,
  CAPTURE_AUTHORIZATION_MAX_WINDOW_DAYS,
  CAPTURE_AUTHORIZATION_NAMESPACES,
  CaptureAuthorizationRejected,
  decideCaptureAuthorization,
  PERMISSIONS_HELD_BY_NO_ROLE,
  PROJECT_PERMISSIONS,
  PROJECT_ROLES,
  PROJECT_ROLE_PERMISSIONS,
  TENANT_ROLES,
  TENANT_ROLE_PERMISSIONS,
  type CaptureAuthorizationRecord,
} from "../src/index";

const NOW = new Date("2026-12-11T12:00:00Z");
const USER = "11111111-1111-1111-1111-111111111111";
const PROJECT = "22222222-2222-2222-2222-222222222222";
const CAMPAIGN = "33333333-3333-3333-3333-333333333333";
const VERSION = "44444444-4444-4444-4444-444444444444";
const TEMPLATE = "55555555-5555-5555-5555-555555555555";

function authorization(
  overrides: Partial<CaptureAuthorizationRecord> = {},
): CaptureAuthorizationRecord {
  return {
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    projectId: PROJECT,
    subjectUserId: USER,
    subjectMembershipId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
    operation: { kind: "CAMPAIGN", campaignId: CAMPAIGN },
    validFrom: new Date("2026-12-01T00:00:00Z"),
    validUntil: new Date("2026-12-31T00:00:00Z"),
    instruments: [{ templateId: TEMPLATE, surveyVersionId: VERSION }],
    revokedAt: null,
    subjectMembershipActive: true,
    ...overrides,
  };
}

const query = {
  now: NOW,
  userId: USER,
  projectId: PROJECT,
  campaignId: CAMPAIGN as string | null,
  surveyVersionId: VERSION,
};

/** The jornada: the operation a loose capture belongs to, which has no campaign at all. */
const JORNADA = "Asamblea de Los Hachos, 11 de diciembre";
const looseQuery = { ...query, campaignId: null };

describe("the authorization is per person, never per role", () => {
  /**
   * The owner's instruction, as an assertion: *«No alteres por defecto los permisos de todos los
   * gestores.»* If a role ever picks this key up, this test fails before anybody's access changes.
   */
  it("no role holds field.capture.authorized", () => {
    expect(PROJECT_PERMISSIONS).toContain("field.capture.authorized");
    for (const role of PROJECT_ROLES) {
      expect(
        (PROJECT_ROLE_PERMISSIONS[role] as ReadonlySet<string>).has("field.capture.authorized"),
        `${role} must not hold field.capture.authorized`,
      ).toBe(false);
    }
    for (const role of TENANT_ROLES) {
      expect(
        (TENANT_ROLE_PERMISSIONS[role] as ReadonlySet<string>).has("field.capture.authorized"),
        `${role} must not hold field.capture.authorized`,
      ).toBe(false);
    }
    expect(PERMISSIONS_HELD_BY_NO_ROLE.has("field.capture.authorized")).toBe(true);
  });

  /** ADR-030's shape, unchanged. The role that loads a project's files still reads no answers. */
  it("PROJECT_DATA_MANAGER keeps exactly the role it had", () => {
    const manager = PROJECT_ROLE_PERMISSIONS.PROJECT_DATA_MANAGER as ReadonlySet<string>;
    for (const absent of [
      "field.capture",
      "field.capture.authorized",
      "field.responses.read",
      "media.upload",
      "pii.read",
      "quality.review",
      "social.coding.review",
      "portal.publish",
      "project.configure",
      "field.instruments.publish",
    ]) {
      expect(manager.has(absent), `PROJECT_DATA_MANAGER must not hold ${absent}`).toBe(false);
    }
  });

  /**
   * What the authorization reaches, as an enumeration rather than a paragraph.
   *
   * `media.upload` gates two namespaces (`field-media` and `socialization-evidence`, ADR-041), so
   * the authorization names the **namespace** and not the permission. One namespace, and the
   * convocation's is not it.
   */
  it("reaches own capture and own field-media evidence, and no other namespace", () => {
    expect([...CAPTURE_AUTHORIZATION_GRANTS]).toEqual(["field.capture.own", "field.media.own"]);
    expect([...CAPTURE_AUTHORIZATION_NAMESPACES]).toEqual(["field-media"]);
    expect([...CAPTURE_AUTHORIZATION_NAMESPACES]).not.toContain("socialization-evidence");
    expect([...CAPTURE_AUTHORIZATION_NAMESPACES]).not.toContain("documents");
    for (const grant of CAPTURE_AUTHORIZATION_GRANTS) {
      expect(grant).not.toContain("responses");
    }
  });
});

describe("decideCaptureAuthorization", () => {
  it("authorizes the subject, for the named operation and instrument, inside the window", () => {
    const decision = decideCaptureAuthorization([authorization()], query);
    expect(decision.authorized).toBe(true);
    if (decision.authorized) {
      expect(decision.grants).toEqual(CAPTURE_AUTHORIZATION_GRANTS);
      expect(decision.namespaces).toEqual(CAPTURE_AUTHORIZATION_NAMESPACES);
    }
  });

  it("refuses with no authorization at all", () => {
    expect(decideCaptureAuthorization([], query)).toEqual({
      authorized: false,
      refusal: "none_granted",
    });
  });

  it("refuses another person's authorization", () => {
    const other = authorization({ subjectUserId: "99999999-9999-9999-9999-999999999999" });
    expect(decideCaptureAuthorization([other], query)).toEqual({
      authorized: false,
      refusal: "not_this_person",
    });
  });

  it("refuses another operation's authorization", () => {
    const other = authorization({
      operation: { kind: "CAMPAIGN", campaignId: "88888888-8888-8888-8888-888888888888" },
    });
    expect(decideCaptureAuthorization([other], query)).toEqual({
      authorized: false,
      refusal: "not_this_operation",
    });
  });

  it("refuses an instrument that is not on the allowlist", () => {
    const other = authorization({
      instruments: [
        { templateId: TEMPLATE, surveyVersionId: "77777777-7777-7777-7777-777777777777" },
      ],
    });
    expect(decideCaptureAuthorization([other], query)).toEqual({
      authorized: false,
      refusal: "instrument_not_allowed",
    });
  });

  it("refuses before the window opens and after it closes", () => {
    const scheduled = authorization({
      validFrom: new Date("2026-12-20T00:00:00Z"),
      validUntil: new Date("2026-12-28T00:00:00Z"),
    });
    expect(decideCaptureAuthorization([scheduled], query)).toEqual({
      authorized: false,
      refusal: "not_yet_valid",
    });
    const expired = authorization({
      validFrom: new Date("2026-11-01T00:00:00Z"),
      validUntil: new Date("2026-12-01T00:00:00Z"),
    });
    expect(decideCaptureAuthorization([expired], query)).toEqual({
      authorized: false,
      refusal: "expired",
    });
  });

  it("refuses a revoked authorization whatever its window says", () => {
    const revoked = authorization({ revokedAt: new Date("2026-12-05T00:00:00Z") });
    expect(decideCaptureAuthorization([revoked], query)).toEqual({
      authorized: false,
      refusal: "revoked",
    });
  });

  /** A revocation dated in the future is still a revocation: it is a record, not a schedule. */
  it("refuses even when the revocation's timestamp is later than now", () => {
    const revoked = authorization({ revokedAt: new Date("2027-01-01T00:00:00Z") });
    expect(decideCaptureAuthorization([revoked], query).authorized).toBe(false);
  });

  it("refuses when the membership behind it is not active", () => {
    const suspended = authorization({ subjectMembershipActive: false });
    expect(decideCaptureAuthorization([suspended], query)).toEqual({
      authorized: false,
      refusal: "membership_inactive",
    });
  });

  /**
   * One good row wins; and when none is good, the refusal reported is the one that got furthest,
   * so an unrelated grant in another operation cannot mask a revocation in this one.
   */
  it("reports the furthest refusal and prefers a valid row", () => {
    const unrelated = authorization({
      id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
      operation: { kind: "CAMPAIGN", campaignId: "88888888-8888-8888-8888-888888888888" },
    });
    const revoked = authorization({ revokedAt: new Date("2026-12-05T00:00:00Z") });
    expect(decideCaptureAuthorization([unrelated, revoked], query)).toEqual({
      authorized: false,
      refusal: "revoked",
    });
    expect(
      decideCaptureAuthorization([unrelated, revoked, authorization()], query).authorized,
    ).toBe(true);
  });
});

describe("captureAuthorizationState", () => {
  it("names the five states, revocation first", () => {
    const base = {
      validFrom: new Date("2026-12-01T00:00:00Z"),
      validUntil: new Date("2026-12-31T00:00:00Z"),
      revokedAt: null,
      subjectMembershipActive: true,
    };
    expect(captureAuthorizationState(base, NOW)).toBe("active");
    expect(captureAuthorizationState({ ...base, subjectMembershipActive: false }, NOW)).toBe(
      "suspended",
    );
    expect(captureAuthorizationState({ ...base, validFrom: new Date("2027-01-01") }, NOW)).toBe(
      "scheduled",
    );
    expect(captureAuthorizationState({ ...base, validUntil: new Date("2026-12-02") }, NOW)).toBe(
      "expired",
    );
    // Revoked outranks expired and suspended: it is a decision somebody took.
    expect(
      captureAuthorizationState(
        { ...base, validUntil: new Date("2026-12-02"), revokedAt: NOW },
        NOW,
      ),
    ).toBe("revoked");
  });
});

describe("assertCaptureAuthorizationGrantable", () => {
  const grantable = {
    now: NOW,
    operation: { kind: "CAMPAIGN" as const, campaignId: CAMPAIGN },
    validFrom: new Date("2026-12-11T00:00:00Z"),
    validUntil: new Date("2026-12-25T00:00:00Z"),
    instruments: [{ templateId: TEMPLATE, surveyVersionId: VERSION }],
    reason: "Levantamiento de apoyo en el operativo de afectaciones",
    subjectUserId: USER,
    grantedByUserId: "66666666-6666-6666-6666-666666666666",
  };

  it("accepts a well-formed grant", () => {
    expect(() => assertCaptureAuthorizationGrantable(grantable)).not.toThrow();
  });

  it("refuses an empty allowlist: an authorization with no instrument authorizes nothing", () => {
    expect(() =>
      assertCaptureAuthorizationGrantable({ ...grantable, instruments: [] }),
    ).toThrowError(CaptureAuthorizationRejected);
  });

  it("refuses the same version twice", () => {
    expect(() =>
      assertCaptureAuthorizationGrantable({
        ...grantable,
        instruments: [
          { templateId: TEMPLATE, surveyVersionId: VERSION },
          { templateId: TEMPLATE, surveyVersionId: VERSION },
        ],
      }),
    ).toThrowError(CaptureAuthorizationRejected);
  });

  it("refuses a window longer than the cap, and one already closed", () => {
    const tooLong = new Date(
      grantable.validFrom.getTime() +
        (CAPTURE_AUTHORIZATION_MAX_WINDOW_DAYS + 1) * 24 * 60 * 60 * 1000,
    );
    expect(() =>
      assertCaptureAuthorizationGrantable({ ...grantable, validUntil: tooLong }),
    ).toThrowError(/longer than/);
    expect(() =>
      assertCaptureAuthorizationGrantable({
        ...grantable,
        validFrom: new Date("2026-10-01T00:00:00Z"),
        validUntil: new Date("2026-10-20T00:00:00Z"),
      }),
    ).toThrowError(/already closed/);
  });

  it("refuses a reason nobody could act on", () => {
    expect(() => assertCaptureAuthorizationGrantable({ ...grantable, reason: "ok" })).toThrowError(
      /twelve characters/,
    );
  });

  /** The whole point of the row is that coordination decided, not the person who benefits. */
  it("refuses a self-authorization", () => {
    expect(() =>
      assertCaptureAuthorizationGrantable({ ...grantable, grantedByUserId: USER }),
    ).toThrowError(/own capture/);
  });
});

describe("assertCaptureAuthorizationRevocable", () => {
  it("refuses a second revocation and an unexplained one", () => {
    expect(() =>
      assertCaptureAuthorizationRevocable({
        alreadyRevoked: true,
        reason: "Terminó el apoyo acordado",
      }),
    ).toThrowError(/already revoked/);
    expect(() =>
      assertCaptureAuthorizationRevocable({ alreadyRevoked: false, reason: "no" }),
    ).toThrowError(/twelve characters/);
    expect(() =>
      assertCaptureAuthorizationRevocable({
        alreadyRevoked: false,
        reason: "Terminó el apoyo acordado con coordinación",
      }),
    ).not.toThrow();
  });
});

/**
 * The operation has two kinds, and a null campaign is not a wildcard (ADR-043 §3).
 *
 * Migration 0066 made `survey_instance.assignment_id` nullable: a response may now hang from a
 * `field_loose_capture` — an interview at an assembly held before the cartography arrives, where
 * there is no active campaign, no parcel, no geometry and no assignment. An authorization that
 * could only name a campaign would be uncallable for exactly the capture it was asked for.
 *
 * The two negative controls below are the ones that matter, because the obvious implementation
 * (`IS NOT DISTINCT FROM`, or an `if (!campaignId) return true`) passes every other test in this
 * file and turns one operation's authorization into a standing right.
 */
describe("the operation, in its two kinds", () => {
  it("covers the campaign it names, and no other", () => {
    const op = { kind: "CAMPAIGN", campaignId: CAMPAIGN } as const;
    expect(captureAuthorizationCoversOperation(op, CAMPAIGN)).toBe(true);
    expect(captureAuthorizationCoversOperation(op, "88888888-8888-8888-8888-888888888888")).toBe(
      false,
    );
  });

  it("authorizes a capture with no campaign when the operation is a jornada", () => {
    const jornada = authorization({ operation: { kind: "JORNADA", label: JORNADA } });
    expect(decideCaptureAuthorization([jornada], looseQuery)).toMatchObject({ authorized: true });
  });

  /** A campaign authorization asked with no campaign: **false**. */
  it("does not let a campaign authorization answer for a capture with no campaign", () => {
    const campaign = authorization();
    expect(captureAuthorizationCoversOperation(campaign.operation, null)).toBe(false);
    expect(decideCaptureAuthorization([campaign], looseQuery)).toEqual({
      authorized: false,
      refusal: "not_this_operation",
    });
  });

  /** A jornada authorization asked with a campaign: **false**. */
  it("does not let a jornada authorization answer for a campaign's capture", () => {
    const jornada = authorization({ operation: { kind: "JORNADA", label: JORNADA } });
    expect(captureAuthorizationCoversOperation(jornada.operation, CAMPAIGN)).toBe(false);
    expect(decideCaptureAuthorization([jornada], query)).toEqual({
      authorized: false,
      refusal: "not_this_operation",
    });
  });

  /** And a jornada is still bounded by its window, which is what stops a standing right. */
  it("expires a jornada authorization like any other", () => {
    const jornada = authorization({
      operation: { kind: "JORNADA", label: JORNADA },
      validFrom: new Date("2026-11-01T00:00:00Z"),
      validUntil: new Date("2026-11-30T00:00:00Z"),
    });
    expect(decideCaptureAuthorization([jornada], looseQuery)).toEqual({
      authorized: false,
      refusal: "expired",
    });
  });

  it("states the jornada's state and name like a campaign's", () => {
    const jornada = authorization({ operation: { kind: "JORNADA", label: JORNADA } });
    expect(captureAuthorizationState(jornada, NOW)).toBe("active");
  });
});

describe("naming a jornada", () => {
  const base = {
    now: NOW,
    validFrom: new Date("2026-12-11T00:00:00Z"),
    validUntil: new Date("2026-12-25T00:00:00Z"),
    instruments: [{ templateId: TEMPLATE, surveyVersionId: VERSION }],
    reason: "Entrevistas de asamblea antes de que llegue la cartografía",
    subjectUserId: USER,
    grantedByUserId: "66666666-6666-6666-6666-666666666666",
  };

  it("accepts a named jornada", () => {
    expect(() =>
      assertCaptureAuthorizationGrantable({
        ...base,
        operation: { kind: "JORNADA", label: JORNADA },
      }),
    ).not.toThrow();
  });

  /**
   * `""` is not null, so the database's `num_nonnulls(...) = 1` would have been satisfied by an
   * operation named nothing. The emptiness has to be refused in words.
   */
  it("refuses a jornada nobody could recognise", () => {
    for (const label of ["", "   ", "a", "sí"]) {
      expect(() =>
        assertCaptureAuthorizationGrantable({
          ...base,
          operation: { kind: "JORNADA", label },
        }),
      ).toThrowError(CaptureAuthorizationRejected);
    }
  });

  it("refuses a jornada name used as a second reason field", () => {
    expect(() =>
      assertCaptureAuthorizationGrantable({
        ...base,
        operation: {
          kind: "JORNADA",
          label: "x".repeat(CAPTURE_AUTHORIZATION_LABEL_MAX_LENGTH + 1),
        },
      }),
    ).toThrowError(/longer than/);
  });
});
