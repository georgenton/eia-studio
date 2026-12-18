import type { fieldSchema } from "@eia/db";
import {
  appSchema,
  reviewSchema,
  socializationSchema,
  storageSchema,
  templatesSchema,
} from "@eia/db";
import { describe, expect, it } from "vitest";

import {
  DELIVERY_OUTCOMES,
  SOCIALIZATION_EVENT_STATUSES,
  SOCIALIZATION_INVITATION_STATUSES,
  STORAGE_NAMESPACES,
  TEMPLATE_KINDS,
  TEMPLATE_LOCALES,
  TEMPLATE_VERSION_STATES,
  REVIEW_CANDIDATE_DECISIONS,
  REVIEW_CANDIDATE_STATES,
  REVIEW_EVIDENCE_ROLES,
  REVIEW_LENS_KEYS,
  REVIEW_RUN_STATUSES,
  REVIEW_SUPPORT_KINDS,
  PROJECT_ROLES,
  TENANT_ROLES,
  REGIMES,
  ORIGINS,
  TRANSFORMATIONS,
  GRANULARITIES,
  provenanceFacetsSchema,
  type QuestionApplicability,
  type QuestionCatalog,
  type QuestionConstraints,
} from "@eia/domain";

describe("db ↔ domain vocabulary alignment", () => {
  it("the question control columns hold exactly the domain's shapes (migration 0063)", () => {
    // Assignment in both directions: a field added on one side and not the other stops compiling
    // here, which is the whole point of duplicating the shapes rather than importing them.
    const constraints: QuestionConstraints = {
      minNumber: 0,
      maxNumber: 120,
      maxLength: 300,
      minDate: "1900-01-01",
      maxDate: null,
      maxDateIsToday: true,
      format: "identifier",
      pairedWithQuestionCode: null,
      unit: "m²",
    };
    const appliesWhen: QuestionApplicability = {
      whenQuestionCode: "a_tenure",
      anyOfOptionCodes: ["escrituras"],
    };
    const catalog: QuestionCatalog = { kind: "ec_canton", parentQuestionCode: "provincia" };

    const asColumn: {
      constraints: typeof fieldSchema.surveyQuestion.$inferInsert.constraints;
      appliesWhen: typeof fieldSchema.surveyQuestion.$inferInsert.appliesWhen;
      catalog: typeof fieldSchema.surveyQuestion.$inferInsert.catalog;
    } = { constraints, appliesWhen, catalog };

    expect(asColumn.constraints?.format).toBe("identifier");
    expect(asColumn.appliesWhen?.anyOfOptionCodes).toEqual(["escrituras"]);
    expect(asColumn.catalog?.kind).toBe("ec_canton");
  });

  it("role enums in the database equal the domain role lists (D-015)", () => {
    expect([...appSchema.tenantRole.enumValues]).toEqual([...TENANT_ROLES]);
    expect([...appSchema.projectRole.enumValues]).toEqual([...PROJECT_ROLES]);
    expect(appSchema.projectRole.enumValues).not.toContain("CLIENT");
  });

  it("provenance facets are the four approved vocabularies (D-013), not a source_type enum", () => {
    expect(REGIMES).toEqual(["HISTORICAL_OBSERVED", "LIVE_OPERATIONAL", "DEMO_SIMULATION"]);
    expect(ORIGINS).toEqual([
      "FIELD_CAPTURE",
      "IMPORTED_DOCUMENT",
      "IMPORTED_DATASET",
      "SYSTEM_GENERATED",
    ]);
    expect(TRANSFORMATIONS).toEqual(["ORIGINAL", "RECONSTRUCTED", "DERIVED", "ANONYMIZED"]);
    expect(GRANULARITIES).toEqual(["INDIVIDUAL", "AGGREGATE"]);
    expect(
      provenanceFacetsSchema.safeParse({
        regime: "DEMO_SIMULATION",
        origin: "SYSTEM_GENERATED",
        transformations: [],
        granularity: null,
      }).success,
    ).toBe(false);
    expect(
      provenanceFacetsSchema.safeParse({
        regime: "HISTORICAL_OBSERVED",
        origin: "IMPORTED_DOCUMENT",
        transformations: ["ORIGINAL"],
        granularity: "AGGREGATE",
        source_type: "REAL_AGGREGATE",
      }).success,
    ).toBe(false);
  });

  /*
   * AI document review (ADR-035). `@eia/db` must not import `@eia/domain`, so these vocabularies
   * exist twice; this is the test that keeps the two copies from drifting. The lens list is the
   * one that matters most — it is a candidate's whole classification, and a key in the database
   * the domain does not know would be a candidate nothing could render.
   */
  it("the review vocabularies in the database equal the domain's", () => {
    expect([...reviewSchema.reviewLens.enumValues]).toEqual([...REVIEW_LENS_KEYS]);
    expect([...reviewSchema.reviewRunStatus.enumValues]).toEqual([...REVIEW_RUN_STATUSES]);
    expect([...reviewSchema.reviewCandidateState.enumValues]).toEqual([...REVIEW_CANDIDATE_STATES]);
    expect([...reviewSchema.reviewCandidateDecision.enumValues]).toEqual([
      ...REVIEW_CANDIDATE_DECISIONS,
    ]);
    expect([...reviewSchema.reviewSupportKind.enumValues]).toEqual([...REVIEW_SUPPORT_KINDS]);
    expect([...reviewSchema.reviewEvidenceRole.enumValues]).toEqual([...REVIEW_EVIDENCE_ROLES]);
  });

  it("a review candidate carries no severity and no confidence", () => {
    // Both would be a model deciding something it has nothing to calibrate against (ADR-035 §5).
    const columns = Object.keys(reviewSchema.documentReviewCandidate);
    expect(columns).not.toContain("severity");
    expect(columns).not.toContain("confidence");
    expect(columns).not.toContain("score");
  });

  /*
   * The template library (ADR-036). The locale list is the one that matters most: ES and EN are
   * different versions of the same template, and a locale the database allowed but the domain did
   * not know would be a version nothing could render.
   */
  it("the template vocabularies in the database equal the domain's", () => {
    expect([...templatesSchema.templateKind.enumValues]).toEqual([...TEMPLATE_KINDS]);
    expect([...templatesSchema.templateLocale.enumValues]).toEqual([...TEMPLATE_LOCALES]);
    expect([...templatesSchema.templateVersionState.enumValues]).toEqual([
      ...TEMPLATE_VERSION_STATES,
    ]);
  });

  it("the storage namespaces are the four the domain declares, never mixed", () => {
    expect([...storageSchema.storageNamespace.enumValues]).toEqual([...STORAGE_NAMESPACES]);
    expect(STORAGE_NAMESPACES).toContain("templates");
    expect(STORAGE_NAMESPACES).toContain("generated");
    // A delivery photograph is private evidence and is never the namespace a visitor is served.
    expect(STORAGE_NAMESPACES).toContain("socialization-evidence");
    expect(STORAGE_NAMESPACES).toContain("portal-editorial");
  });

  it("socialization vocabularies in the database equal the domain's (ADR-041)", () => {
    expect([...socializationSchema.socializationEventStatus.enumValues]).toEqual([
      ...SOCIALIZATION_EVENT_STATUSES,
    ]);
    expect([...socializationSchema.socializationInvitationStatus.enumValues]).toEqual([
      ...SOCIALIZATION_INVITATION_STATUSES,
    ]);
    expect([...socializationSchema.socializationDeliveryOutcome.enumValues]).toEqual([
      ...DELIVERY_OUTCOMES,
    ]);
  });
});
