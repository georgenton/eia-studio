/**
 * Typed domain errors. They map to the system states of the design (ARCHITECTURE.md §11) and
 * never carry secrets or another tenant's identifiers in their public fields.
 */
export type DomainErrorCode =
  | "PERMISSION_DENIED"
  | "FEATURE_DISABLED"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "TENANT_CONSISTENCY_VIOLATION"
  | "ROLE_ESCALATION"
  | "AI_UNAVAILABLE";

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  constructor(code: DomainErrorCode, message: string) {
    super(message);
    this.name = "DomainError";
    this.code = code;
  }
}

/** State 6 ("permission denied"): names the role and the restricted data, never the resource. */
export class PermissionDenied extends DomainError {
  readonly role: string | null;
  readonly restrictedData: string;
  constructor(input: { role?: string | null; restrictedData: string }) {
    super("PERMISSION_DENIED", `Permission denied for ${input.restrictedData}`);
    this.name = "PermissionDenied";
    this.role = input.role ?? null;
    this.restrictedData = input.restrictedData;
  }
}

/** State 7 ("feature disabled"): copy is generated from catalogue metadata. */
export class FeatureDisabled extends DomainError {
  readonly capability: string;
  readonly whoCanEnable: string;
  constructor(input: { capability: string; whoCanEnable: string }) {
    super("FEATURE_DISABLED", `Capability ${input.capability} is disabled`);
    this.name = "FeatureDisabled";
    this.capability = input.capability;
    this.whoCanEnable = input.whoCanEnable;
  }
}

export class NotFound extends DomainError {
  constructor(what: string) {
    super("NOT_FOUND", `${what} not found`);
    this.name = "NotFound";
  }
}

export class InvalidInput extends DomainError {
  constructor(message: string) {
    super("INVALID_INPUT", message);
    this.name = "InvalidInput";
  }
}

/**
 * A payload did not match the schema at a boundary.
 *
 * Separate from `InvalidInput` because of what it must **not** carry. A schema library writes its
 * complaints in English — *Too small: expected string to have >=3 characters* — and the boundaries
 * used to fold that prose into the error message, which the web actions then returned verbatim to
 * a screen whose every other word is Spanish. ADR-029's rule is that the layers below hold no copy
 * and the catalogue holds everything a reader sees; prose smuggled out in an error message is
 * still copy, and it had the added property of being in the wrong language.
 *
 * So this error carries **field paths and nothing else**. A path is an identifier, like a column
 * name: it is not written for a reader, it is useful in a log, and the surface decides what a
 * person is told. The field list is what lets a form say *which* field, in its own language, once
 * somebody builds that; today the surfaces say "check what you sent", which is honest and
 * localized, and better than correct detail nobody can read.
 */
export class PayloadRejected extends InvalidInput {
  constructor(readonly fields: ReadonlyArray<string>) {
    // An issue about the object itself — an unrecognized key, a wrong shape — has no path, and
    // "rejected at: name, " reads like a truncation rather than a fact.
    const named = fields.map((field) => (field.length > 0 ? field : "(root)"));
    super(`payload rejected at: ${named.length > 0 ? named.join(", ") : "(root)"}`);
    this.name = "PayloadRejected";
  }
}

export class TenantConsistencyViolation extends DomainError {
  constructor(message: string) {
    super("TENANT_CONSISTENCY_VIOLATION", message);
    this.name = "TenantConsistencyViolation";
  }
}

export class RoleEscalation extends DomainError {
  constructor(message: string) {
    super("ROLE_ESCALATION", message);
    this.name = "RoleEscalation";
  }
}

/**
 * State "AI unavailable": assisted coding cannot run here, and no row is written pretending it
 * could. `reason` is the operator-facing cause (IG4-001); the message is safe to show a user.
 */
export class AiUnavailable extends DomainError {
  readonly reason: string;
  constructor(input: { reason: string; detail: string }) {
    super("AI_UNAVAILABLE", input.detail);
    this.name = "AiUnavailable";
    this.reason = input.reason;
  }
}
