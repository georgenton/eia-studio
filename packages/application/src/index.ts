// Application layer: authorization-aware orchestration over persistence (ADR-015).
// Depends on @eia/domain (rules) and @eia/db (adapters); never the reverse.
export { recordAudit } from "./audit/record";
export {
  buildRequestContext,
  ensureUser,
  listUserTenants,
  resolveAccessContext,
} from "./tenancy/request-context";
export type { AccessContext } from "./tenancy/request-context";
export type { BuildRequestContextInput } from "./tenancy/request-context";
export {
  addTenantMembership,
  changeTenantMembershipRole,
  createTenant,
  createTenantInputSchema,
  DEFAULT_PLAN_ENTITLEMENTS,
  slugSchema,
} from "./tenancy/tenants";
export type { CreateTenantResult } from "./tenancy/tenants";
export {
  addProjectMembership,
  changeProjectMembershipRole,
  createProject,
  createProjectInputSchema,
  listPortfolio,
  setProjectCapability,
  setTenantCapability,
} from "./tenancy/projects";
export type { PortfolioProject } from "./tenancy/projects";
export {
  loadProjectCapabilityOverrides,
  loadTenantCapabilitySettings,
  projectProfileDefaults,
} from "./tenancy/capability-settings";
export { loadCommandCenter } from "./projects/command-center";
export type { CommandCenterView, ProjectHeader } from "./projects/command-center";
export { loadWorkspaceHeader, loadPortfolio } from "./projects/portfolio";
export {
  buildPublishableImage,
  describeImageMetadata,
  EDITORIAL_IMAGE_LIMITS,
} from "./portal/editorial-image";
export type { EditorialImageDerivative } from "./portal/editorial-image";
export {
  createEditorialPhoto,
  EDITORIAL_NAMESPACE,
  EditorialRevisionConflict,
  loadEditorialDraft,
  loadEditorialTenantProfile,
  loadPublicEditorialIndex,
  loadPublicEditorialPage,
  publishEditorial,
  resolvePublicEditorialAsset,
  saveEditorialDraft,
  updateEditorialTenantProfile,
  withdrawEditorial,
} from "./portal/editorial";
export type {
  EditorialDraftView,
  EditorialPhoto,
  EditorialTenantProfileView,
  PublicEditorialIndex,
  PublicEditorialIndexEntry,
  PublicEditorialAsset,
  PublicEditorialPage,
  PublishedEditorial,
} from "./portal/editorial";
export {
  checkDocumentVersionDraft,
  documentVersionDraftSchema,
  uploadDocumentVersion,
  uploadDocumentVersionInputSchema,
} from "./documents/upload";
export type { UploadedDocumentVersion } from "./documents/upload";
export { createMemoryStorage } from "./storage/memory-adapter";
export type { MemoryStorage } from "./storage/memory-adapter";
export { createS3Storage } from "./storage/s3-adapter";
export type { S3StorageConfig } from "./storage/s3-adapter";
export {
  createUploadIntent,
  finalizeUpload,
  finalizeUploadInputSchema,
  presignStoredObjectDownload,
  uploadIntentInputSchema,
} from "./storage/upload";
export { resolveFinalizedUpload } from "./storage/upload";
export type { FinalizedUpload, IssuedUploadIntent } from "./storage/upload";
export { declareFieldMedia, loadParcelMedia, loadVisitMedia } from "./field/media";
export { loadFieldMap } from "./field/map";
export type { DeclaredFieldMedia, VisitMedia } from "./field/media";
export {
  issueFieldMediaDownload,
  loadFieldMediaLocation,
  type FieldMediaLocation,
} from "./field/media-download";
export type { FieldMediaDownloadLink } from "./field/media-download";
export {
  activateProject,
  loadProjectIntake,
  updateProjectIntake,
  updateProjectIntakeInputSchema,
} from "./projects/intake";
export {
  consultancyManifestSchema,
  consultancyPersonSchema,
  deliveredLayerSchema,
  EMPTY_SNAPSHOT,
  plan as planConsultancyIntake,
} from "./intake/consultancy-manifest";
export type {
  ConsultancyManifest,
  IntakeOutcome,
  IntakePlan,
  IntakeSnapshot,
  IntakeStep,
} from "./intake/consultancy-manifest";
export type {
  IntakeDocument,
  IntakeSurvey,
  IntakeTeamMember,
  ProjectIntakeView,
  StorageReadiness,
} from "./projects/intake";
export type { PortfolioCard, PortfolioView } from "./projects/portfolio";
export {
  facetsOf,
  loadProvenanceRecords,
  loadProvenanceView,
  toProvenanceRecord,
} from "./projects/provenance";
export {
  AnalysisCrsUnusable,
  assertAnalysisSridUsable,
  assertSourceSridUsable,
  inspectAnalysisSrid,
} from "./gis/analysis-crs";
export type { AnalysisCrsCheck } from "./gis/analysis-crs";
export {
  loadAssignmentDetail,
  loadFieldOverview,
  loadFieldProgress,
  loadFieldProgressByInstrument,
  loadMyWork,
  loadParcelFieldProgress,
  loadParcelVisits,
  loadSurveyQuestions,
} from "./field/read-models";
export type {
  AnswerView,
  AssignmentDetail,
  AssignmentSketch,
  FieldCampaignSummary,
  FieldOverview,
  FieldProgressSummary,
  MyAssignment,
  ParcelFieldProgress,
  ParcelFieldProgressView,
  ParcelVisitEntry,
  SurveyQuestionView,
  TechnicianWorkload,
} from "./field/read-models";
export {
  createSurveyCampaign,
  createSurveyCampaignInputSchema,
  listPublishableSurveyVersions,
} from "./field/create-campaign";
export type { CreatedSurveyCampaign, CreateSurveyCampaignInput } from "./field/create-campaign";
export { retireInstrument, restoreInstrument } from "./field/retire-instrument";
export type { InstrumentRetirement, RetireInstrumentInput } from "./field/retire-instrument";
export {
  activateCampaign,
  closeCampaign,
  completeVisit,
  createLooseCapture,
  /* The project's civil date: the page sends it to the form so the two cannot disagree (D1). */
  projectToday,
  saveLooseSurveyDraft,
  saveSurveyDraft,
  submitLooseSurvey,
  startVisit,
  submitSurveyInstance,
} from "./field/use-cases";
export type {
  CampaignActivation,
  InstanceResult,
  SaveDraftInput,
  StartVisitInput,
  VisitResult,
} from "./field/use-cases";
export {
  createSurveyDraft,
  createSurveyTemplate,
  loadSurveyAuthoring,
  publishSurveyVersion,
  saveSurveyDefinition,
  renameOpenCampaignsOfTemplate,
  renameSurveyTemplate,
} from "./field/authoring";
export type {
  AuthoringSelection,
  AuthoringTemplateSummary,
  AuthoringVersionSummary,
  CreateSurveyDraftInput,
  CreateSurveyTemplateInput,
  PublishSurveyVersionInput,
  SaveSurveyDefinitionInput,
  SurveyAuthoringView,
} from "./field/authoring";
export { loadQuestionnaireExport } from "./field/questionnaire-export";
export type { ExportedQuestionnaire, QuestionnaireExport } from "./field/questionnaire-export";
export { renderQuestionnaireWorkbook } from "./field/questionnaire-xlsx";
export {
  buildResponsesExport,
  loadSurveyResponseDetail,
  loadSurveyResponses,
  readableAnswer,
} from "./field/responses";
export type {
  AnswerState,
  ResponseAnswerLine,
  ResponseAttachment,
  ResponseKind,
  ResponsesExport,
  SurveyResponseDetail,
  SurveyResponseFilters,
  SurveyResponseList,
  SurveyResponseRow,
} from "./field/responses";
export { renderResponsesCsv, renderResponsesWorkbook } from "./field/responses-xlsx";
export type {
  RenderedResponsesFile,
  ResponsesWorkbookMessage,
  ResponsesWorkbookTranslator,
} from "./field/responses-xlsx";
export type {
  QuestionnaireWorkbookMessage,
  QuestionnaireWorkbookTranslator,
  RenderedQuestionnaireWorkbook,
} from "./field/questionnaire-xlsx";
// Las tres fichas entregadas, cargadas desde el producto (ADR-048): el CLI es un caller más.
export {
  applyOfficialSurveyImport,
  officialSelectorFindings,
  OfficialSurveyApprovalStale,
  OfficialSurveyRunBlocked,
  planOfficialSurveyDefinitions,
  planOfficialSurveyImport,
  sameOfficialDefinition,
} from "./field/official-survey-import";
export type {
  ApplyOfficialSurveyImportRequest,
  OfficialSelectorFinding,
  OfficialSurveyApproval,
  OfficialSurveyApprovedAction,
  OfficialSurveyImportInstrument,
  OfficialSurveyImportOutcome,
  OfficialSurveyImportRequest,
  OfficialSurveyImportResult,
  OfficialSurveySelectorView,
  VerifiedPublications,
  VerifiedTemplate,
} from "./field/official-survey-import";
export {
  buildOfficialSurveyDefinition,
  expectationMismatches,
  expectationOf,
  fingerprintOfOfficialSurvey,
  OFFICIAL_SURVEYS,
  TEMPLATE_KEYS,
} from "./field/official-survey-definition";
export { planOfficialSurveyClarifications } from "./field/official-survey-clarifications";
export {
  AFFECTED_AREAS_TITLE,
  AFFECTED_AREAS_TITLE_BEFORE,
  COORDINATE_SPLIT,
  INTEGER_COUNT_FIELDS,
  PARTICIPATION_OTHER,
  planCoordinateSplit,
  planFieldRetirement,
  planIntegerCounts,
  planParticipationOther,
  planStayReasonMultiple,
  RETIRED_FIELDS,
  SKETCH_SECTION,
  SKETCH_SECTION_AFTER_CODE,
  STAY_REASON_MULTIPLE,
  type CoordinateSplitPlan,
  type FieldRetirementPlan,
  type IntegerCountPlan,
  type ParticipationOtherPlan,
  type StayReasonPlan,
} from "./field/official-survey-v3";
export type {
  OfficialClarificationFindingReason,
  OfficialSurveyClarificationPlan,
} from "./field/official-survey-clarifications";
export {
  cancelSurveyCorrection,
  loadCorrectionLineage,
  requestSurveyCorrection,
} from "./field/corrections";
export type {
  CancelCorrectionInput,
  CorrectionLineage,
  CorrectionLineageEntry,
  RequestCorrectionInput,
  RequestedCorrection,
} from "./field/corrections";
export {
  linkLooseCapture,
  linkLooseCaptureInputSchema,
  listLooseCaptures,
  listLooseLinkChoices,
  loadLooseCaptureDetail,
  withdrawLooseCaptureLink,
  withdrawLooseCaptureLinkInputSchema,
} from "./field/loose-capture-links";
export type {
  LinkLooseCaptureInput,
  LooseCaptureDetail,
  LooseCaptureMedia,
  LooseCaptureSummary,
  LooseLinkChoices,
  LooseLinkDestinationView,
  LooseLinkEntry,
  LooseLinkOutcome,
  LooseLinkRefusalCode,
  LooseLinkWithdrawalCode,
  LooseLinkWithdrawalOutcome,
  WithdrawLooseCaptureLinkInput,
} from "./field/loose-capture-links";
/* Parcels the cartography does not have, and what Cartography decides about them (ADR-051). */
export {
  decideTemporaryParcel,
  decideTemporaryParcelInputSchema,
  declareTemporaryParcel,
  declareTemporaryParcelInputSchema,
  listOwnTemporaryParcels,
  listTemporaryParcelChoices,
  listTemporaryParcels,
} from "./field/temporary-parcels";
export type {
  DecideTemporaryParcelInput,
  DeclareTemporaryParcelInput,
  TemporaryParcelDecisionOutcome,
  TemporaryParcelDecisionView,
  TemporaryParcelResult,
  TemporaryParcelSummary,
} from "./field/temporary-parcels";
export { readsAllFieldResponses, withFieldContext } from "./field/context";
/* Which generation of a project's operational rows a device is talking about (TD-166). */
export {
  assertFieldUploadGeneration,
  readProjectDataGeneration,
  rotateProjectDataGeneration,
} from "./field/data-generation";
/* Own-capture authorization: granting, revoking, reading and resolving one (ADR-043). */
export {
  CAPTURE_AUTHORIZATION_EFFECT,
  grantCaptureAuthorization,
  grantCaptureAuthorizationInputSchema,
  hasCaptureAuthorizationInDatabase,
  listCaptureAuthorizationOptions,
  listCaptureAuthorizations,
  resolveCaptureAuthorization,
  revokeCaptureAuthorization,
  revokeCaptureAuthorizationInputSchema,
} from "./field/capture-authorization";

/**
 * Whether this study may collect identifiable personal data at all (ADR-057, migración 0084).
 *
 * Different question from the block above, and deliberately a different table: that one is
 * *may this person capture this instrument today*, this one is *has the review of SECURITY.md §10a
 * concluded that real interviews may be recorded here*.
 */
export {
  listPersonalCaptureAuthorizations,
  readEffectivePersonalCaptureAuthorization,
  recordPersonalCaptureAuthorization,
  recordPersonalCaptureAuthorizationInputSchema,
  revokePersonalCaptureAuthorization,
  revokePersonalCaptureAuthorizationInputSchema,
  type PersonalCaptureAuthorizationRow,
} from "./field/personal-capture-authorization";
export type {
  CaptureAuthorizationListItem,
  CaptureAuthorizationOptions,
  GrantCaptureAuthorizationInput,
  GrantedCaptureAuthorization,
} from "./field/capture-authorization";
export {
  assignParcel,
  assignParcelInputSchema,
  listEligibleTechnicians,
  loadAssignmentBoard,
  loadCurrentAssignmentBoard,
  reassignAssignment,
  reassignAssignmentInputSchema,
} from "./field/assignments";
// «Asignar técnico»: one parcel, one person, every sheet the project asks (one transaction).
export {
  assignParcelToTechnician,
  assignParcelToTechnicianInputSchema,
  loadParcelAssignmentPlan,
  loadParcelWorkBoard,
  reassignParcelResponsible,
  reassignParcelResponsibleInputSchema,
  releaseParcelResponsible,
  releaseParcelResponsibleInputSchema,
} from "./field/parcel-work";
export type {
  AssignParcelToTechnicianInput,
  AssignParcelToTechnicianOutcome,
  GrantedAccess,
  ParcelAssignmentCandidate,
  ParcelAssignmentPlan,
  ParcelHoldWithCode,
  ParcelWorkBoard,
  ParcelWorkCard,
  ParcelWorkFicha,
  ReassignParcelResponsibleInput,
  ReassignParcelResponsibleOutcome,
  ReleaseParcelResponsibleInput,
  ReleaseParcelResponsibleOutcome,
} from "./field/parcel-work";
export {
  createSocializationEvent,
  createEventInputSchema,
  generateInvitations,
  generateInvitationsInputSchema,
  listInvitationCandidates,
  reassignInvitation,
  reassignInvitationInputSchema,
  recordDeliveryAttempt,
  recordDeliveryInputSchema,
  listSocializationEvents,
  loadPrintableInvitation,
  loadSocializationEvent,
  transitionSocializationEvent,
  eventTransitionInputSchema,
  updateSocializationEvent,
  updateEventInputSchema,
  DELIVERY_CONFLICT_REASONS,
} from "./field/socializations";
export type {
  CreateEventInput,
  DeliveryConflictReason,
  EventTransitionInput,
  GenerateInvitationsInput,
  InvitationCandidate,
  ReassignInvitationInput,
  RecordDeliveryInput,
  RecordDeliveryResult,
  PrintableInvitation,
  SocializationEventDetail,
  SocializationEventSummary,
  SocializationInvitationRow,
  UpdateEventInput,
} from "./field/socializations";
export type {
  AssignmentBoard,
  AssignmentBoardRow,
  AssignParcelInput,
  EligibleTechnician,
  ReassignAssignmentInput,
} from "./field/assignments";
// EIA Field (Production V1, Wave 1): the scoped download a technician works from offline.
export { buildFieldPack, decodeCursor, encodeCursor } from "./field/field-pack";
export { resolveFieldScope } from "./field/scope";
export type { FieldPackOptions } from "./field/field-pack";
export { processSyncCommands, processWorkSyncCommands, pullFieldChanges } from "./field/sync";
export {
  buildWorkPack,
  encodeWorkCursor,
  pullWorkChanges,
  resolveFieldWorkScope,
} from "./field/work-v4";
export type { WorkPackOptions } from "./field/work-v4";
export type { ProcessSyncOptions } from "./field/sync";
export { activateDatasetVersion } from "./gis/activate-dataset-version";
export type { DatasetActivation } from "./gis/activate-dataset-version";
export {
  applyCorridorIntake,
  CORRIDOR_INTAKE_CONTRACT,
  corridorIntakeInputSchema,
  planCorridorIntake,
  PROVISIONAL_SOURCE_CODE,
} from "./gis/corridor-intake";
export type {
  AlignmentFacts,
  CorridorIntakeInput,
  CorridorIntakePlan,
  CorridorIntakeProblem,
  CorridorIntakeResult,
  DeliveryExtentFacts,
} from "./gis/corridor-intake";
export { refuseDestination } from "./gis/destination-guard";
export type { Destination, DestinationExpectation } from "./gis/destination-guard";
export {
  applyOwnerReferenceImport,
  linkOwnerReferences,
  normaliseOwnerReference,
  planOwnerReferenceImport,
  withdrawOwnerReference,
} from "./gis/owner-reference";
export type {
  OwnerReferenceImportPlan,
  OwnerReferenceImportResult,
  OwnerReferenceLinkResult,
  OwnerReferenceRow,
  OwnerReferenceSource,
} from "./gis/owner-reference";
export { CORRIDOR_STAGE_STATES, loadCorridorStage } from "./gis/corridor-stage";
export type {
  ActiveAlignmentView,
  CorridorDeliveryVersion,
  CorridorStageState,
  CorridorStageView,
} from "./gis/corridor-stage";
export {
  loadParcelExplorer,
  loadParcelWorkspace,
  loadTerritorialSummary,
  PARCEL_PAYLOAD_LIMIT,
} from "./gis/read-models";
export { loadCorridorMilestones, measureRoute } from "./gis/route-measure";
export type { CorridorMilestones, RouteMeasurement } from "./gis/route-measure";
export type {
  LayerProvenance,
  ParcelAffectation,
  ParcelExplorerView,
  ParcelFeature,
  ParcelNeighbour,
  ParcelReferencePoint,
  ParcelRow,
  ParcelSurroundings,
  ParcelWorkspaceView,
  TerritorialSummary,
} from "./gis/read-models";

// Social Intelligence (Slice 4): deterministic tabulation, AI proposals, human validation.
export {
  loadDistributions,
  loadOpenQuestion,
  loadOpenResponses,
  loadPublishedTaxonomy,
  loadRuns,
  loadSocialMetrics,
  loadSocialVersions,
  loadTabulation,
  loadTaxonomyDefinition,
} from "./social/read-models";
export type {
  ClassificationRunSummary,
  OpenResponseRow,
  SocialDistributions,
  SocialSurveyVersionOption,
  SocialTabulation,
  SocialWorkflowMetrics,
  TaxonomyVersionSummary,
} from "./social/read-models";
export {
  startClassificationRun,
  startRunInputSchema,
  submitHumanReview,
  submitReviewInputSchema,
} from "./social/use-cases";
export type {
  ClassificationRunConfig,
  ReviewResult,
  StartedRun,
  StartRunInput,
  SubmitReviewInput,
} from "./social/use-cases";
export { AiGatewayClassifier, createClassifier, FakeClassifier } from "./social/classifier";
export type { FakeScenario } from "./social/classifier";
export {
  PROMPT_VERSION,
  promptHash,
  renderSystemPrompt,
  renderTaxonomy,
  renderUserPrompt,
} from "./social/prompt";
export {
  claimNextClassification,
  processClassification,
  releaseStaleClaims,
} from "./social/worker";
export type { ClaimedClassification, ProcessOutcome } from "./social/worker";

// Quality Gate (Slice 5). The rule catalogue itself lives in @eia/domain (ADR-020).
export { runQualityCheck } from "./quality/run";
export type { QualityRunResult } from "./quality/run";
export { decideQualityFinding, decideFindingInputSchema } from "./quality/review";
export type { DecideFindingInput, FindingDecisionResult } from "./quality/review";
export { loadQualityOverview, loadFindingDetail } from "./quality/read-models";
export type {
  FindingDetail,
  FindingEvidenceItem,
  FindingReviewEntry,
  FindingSummary,
  QualityOverview,
} from "./quality/read-models";

// Document intelligence (Slice 6). Retrieval is full-text; there is no embedding path (ADR-021).
export {
  claimNextExtraction,
  processDocumentExtraction,
  queueDocumentExtraction,
  releaseStaleExtractions,
} from "./documents/extraction";
export type { ExtractionClaim, ExtractionOutcome } from "./documents/extraction";
export { extractPdf, PdfUnreadable, PDF_LIMITS } from "./documents/extract-pdf";
export { extractDocx, DocxUnreadable } from "./documents/extract-docx";
export { issueDocumentDownload } from "./documents/download";
export type { DocumentDownloadLink } from "./documents/download";
export { ingestDocumentVersion } from "./documents/ingest";
export type { IngestedVersion } from "./documents/ingest";
export { FullTextRetriever } from "./documents/retriever";
export { askDocuments } from "./documents/assistant";
export type { AssistantAsk, AssistantConfig, AssistantResponse } from "./documents/assistant";
export {
  AiGatewayAssistantGenerator,
  createAssistantGenerator,
  FakeAssistantGenerator,
  renderAssistantSystemPrompt,
  renderAssistantUserPrompt,
} from "./documents/generator";
export type { FakeGeneratorScenario } from "./documents/generator";
export {
  claimNextDocumentReview,
  decideDocumentReviewCandidate,
  listDocumentReviewCandidates,
  listDocumentReviewRuns,
  processDocumentReview,
  releaseStaleDocumentReviews,
  startDocumentReviewRun,
  REVIEW_PASSAGE_LIMIT,
} from "./documents/review";
export type {
  DecidedCandidate,
  ReviewCandidateRow,
  ReviewClaim,
  ReviewOutcome,
  ReviewRunRow,
  StartReviewInput,
  StartedReviewRun,
} from "./documents/review";
export {
  AiGatewayDocumentReviewer,
  createDocumentReviewer,
  FakeDocumentReviewer,
  renderReviewSystemPrompt,
  renderReviewUserPrompt,
  DOCUMENT_REVIEW_PROMPT_VERSION,
} from "./documents/reviewer";
export type { FakeReviewerScenario } from "./documents/reviewer";
// The template library (Wave 3, ADR-036). The renderer has no database access, and no model is
// anywhere on this path.
export {
  activateTemplateVersion,
  createReportTemplate,
  createTemplateInputSchema,
  generateDocumentFromTemplate,
  listGeneratedDocuments,
  listReportTemplates,
  revalidateTemplateVersion,
  uploadTemplateVersion,
  uploadTemplateVersionInputSchema,
  issueGeneratedDocumentDownload,
} from "./templates/use-cases";
export type {
  CreateTemplateInput,
  GeneratedDocumentResult,
  GeneratedDocumentRow,
  TemplateRow,
  TemplateVersionRow,
  UploadTemplateVersionInput,
  UploadedTemplateVersion,
  GeneratedDocumentLink,
} from "./templates/use-cases";
export { buildTemplateBinding } from "./templates/binding";
export type { BuildBindingInput } from "./templates/binding";
export {
  assertTemplateArchiveSafe,
  inspectDocxArchive,
  readTemplateManifest,
  renderTemplate,
  TEMPLATE_ARCHIVE_LIMITS,
} from "./templates/renderer";
export type { RenderedTemplate } from "./templates/renderer";
export { loadDocuments, loadDocumentVersion } from "./documents/read-models";
export type { DocumentSummary, DocumentVersionDetail } from "./documents/read-models";

// Report generation (Slice 7). The snapshot is the deliverable; prose renders it (ADR-022).
export { importPgasChapter, clearPgas } from "./pgas/import";
export type { PgasImportResult } from "./pgas/import";
export { loadPgasPlan } from "./pgas/read-models";
export type { PgasPlanView, PgasPlanSummary } from "./pgas/read-models";
export { generateSocialChapter } from "./reports/generate";
export type { GeneratedReportVersion, ReportGeneratorConfig } from "./reports/generate";
export { buildSocialSnapshot } from "./reports/snapshot";
export {
  AiGatewayNarrativeGenerator,
  createNarrativeGenerator,
  FakeNarrativeGenerator,
  renderChapterSystemPrompt,
  renderChapterUserPrompt,
} from "./reports/generator";
export type { FakeNarrativeScenario } from "./reports/generator";
export { renderChapterDocx } from "./reports/docx";
export type { RenderedDocx } from "./reports/docx";
export { loadReportOverview, loadReportVersion } from "./reports/read-models";
export type {
  ReportOverview,
  ReportVersionDetail,
  ReportVersionSummary,
} from "./reports/read-models";

// Client portal (ADR-027). A publication, not a mirror: the builder allowlists, the publish
// use-case writes once, and the client view reads the projection and nothing else.
export { buildClientPublicationDraft } from "./portal/build";
export type { PublicationDraft, WithheldFigure } from "./portal/build";
export { publishClientPublication } from "./portal/publish";
export type { PublishResult } from "./portal/publish";
export { loadPortalManagement, loadPublishedClientView } from "./portal/read-models";
export type {
  PortalManagementView,
  PublicationHistoryEntry,
  PublishedClientView,
} from "./portal/read-models";

export { supersedeOtherCampaigns } from "./field/campaign-canonicalization";
export type { CampaignSupersession } from "./field/campaign-canonicalization";
