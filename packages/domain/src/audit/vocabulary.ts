/**
 * Audit vocabulary and safety rules (SECURITY.md §9). Pure: the domain owns *what* may be
 * recorded; `@eia/application` owns *how* it is written (append-only, same transaction).
 */
export const AUDIT_ACTIONS = [
  "tenant.created",
  "tenant.membership.added",
  "tenant.membership.role_changed",
  "tenant.membership.removed",
  "project.created",
  // Preparing a project, and the one column that moves it out of planning (ADR-030).
  "project.intake.updated",
  "project.activated",
  // An upload is authorised once and proved once (ADR-031). Neither line carries a filename: an
  // audit entry is read by more people than the row is, and a filename can name a person.
  "storage.upload.intent_issued",
  "storage.upload.finalized",
  "document.version.uploaded",
  "document.version.extracted",
  /**
   * A short-lived link to an original file was minted (ADR-034).
   *
   * SECURITY.md §9 already requires auditing "presigned URL issuance for PII objects", and a
   * delivered study is exactly that kind of object — its `privacy_classification` is a claim
   * somebody made, and `REVIEW_REQUIRED` means nobody has looked. So every issuance is recorded,
   * not only the ones somebody declared sensitive.
   */
  "document.version.download_issued",
  "project.membership.added",
  // Corregir el papel de alguien ya asignado: la auditoría guarda el anterior y el nuevo.
  "project.membership.role_changed",
  "project.membership.removed",
  "capability.tenant.changed",
  "capability.project.changed",
  "access.owner_implicit_project",
  "access.denied",
  // FieldFlow (Slice 3). Material workflow events only: the row records *that* a response was
  // submitted, never what it said. Ordinary row mutations are not audited — an event store that
  // mirrors every write is noise nobody reads.
  "field.campaign.created",
  "field.campaign.activated",
  "field.campaign.closed",
  /*
   * Taking a delivered instrument out of the operation, and putting it back (migration 0085).
   * Audited beside the campaign events because it is the stronger statement of the two: a closed
   * campaign is a round of work that ended, a retired instrument is a questionnaire this study
   * stops asking. The reason somebody gave is part of the record — it is about the study, and the
   * only honest answer a reader will find in a year to «why does this sheet stop here?».
   */
  "field.instrument.retired",
  "field.instrument.restored",
  /*
   * Deciding who goes where. `reassigned` has existed since Slice 3; `created` joins it now that
   * assigning a parcel is a product act rather than a seeder's doing. Both carry identifiers and
   * nothing a person wrote: an assignment's note is free text about a household.
   */
  "field.assignment.created",
  "field.assignment.reassigned",
  /*
   * A parcel stops being anybody's (TD-169). Its own verb rather than a `reassigned` to nobody,
   * because the history of a parcel should distinguish *it changed hands* from *it went back to the
   * pool*: a reader asking «who was sent here?» gets a different answer in each case. Identifiers
   * and a count; no parcel code, no technician's name, never the note.
   */
  "field.assignment.released",
  /*
   * One parcel handed to one person for every sheet the project asks — the decision an operator
   * actually takes, recorded once rather than as three unrelated `created` lines. The counts are
   * the point of the line: how many parcels, how many sheets, how many rows it produced and how
   * many it found already there. No parcel code, no technician's name, and never the note.
   */
  "field.parcel.work_assigned",
  /*
   * Writing a questionnaire inside the product (ADR-037). Two lines, for the two moments that
   * matter: a new definition was opened for editing, and somebody decided households may be asked
   * it. Saving a draft is not audited — a draft is a document being written, and a row per
   * keystroke is noise nobody reads; what the draft finally said is what publication records.
   *
   * Neither line carries a prompt, an option's words or a section heading: a questionnaire's text
   * lives on the version, once, and a second copy here would be a second thing to keep in step.
   */
  "field.survey.drafted",
  "field.survey.published",
  /*
   * Socializations (ADR-041). Five moments, and what each line does **not** carry is the design:
   * never a `recipient_label`, never an attempt's note, never a coordinate, never the filename of
   * a photograph. An invitation names a household's gate and a note is free text somebody typed
   * at it; an audit line is read by more people than either.
   *
   * `invitations_generated` records a count rather than a list, for the same reason: the parcels
   * a convocation reached is a question for the surface, under RLS, not for a log.
   */
  "field.socialization.event_created",
  "field.socialization.event_scheduled",
  "field.socialization.event_cancelled",
  "field.socialization.invitations_generated",
  "field.socialization.invitation_reassigned",
  "field.socialization.delivery_recorded",
  /*
   * Correcting a submitted response (ADR-038). Three moments: somebody asked for a response to be
   * captured again, a technician captured it, or the request was withdrawn.
   *
   * The line carries **identifiers only** — which response, which correction, which assignment.
   * Never the reason, because a coordinator explaining an error naturally quotes the answer that
   * was wrong; never the old value and never the new one. What changed lives in the two responses,
   * each attributed and each permanent, and a second copy here would be a second place to leak it.
   */
  /*
   * Quién bajó las respuestas, cuándo, de qué proyecto, con qué filtro y cuántas (ADR-059 §9.3).
   *
   * La línea lleva el formato, el número de encuestas, el número de filas de respuesta, si el
   * archivo incluyó valores personales y el filtro **descrito**, no sus valores: un filtro por
   * predio o por folio nombra un sitio y a veces a una familia. Nunca una respuesta, nunca el
   * nombre de nadie y nunca los bytes.
   */
  "field.responses.exported",
  "field.survey.correction_requested",
  "field.survey.correction_applied",
  "field.survey.correction_cancelled",
  /*
   * Own-capture authorization (ADR-043). Two moments, and they are the two the owner asked to be
   * able to audit: coordination authorized a named person for one operation, and coordination took
   * it back.
   *
   * The line carries identifiers, the operation, how many instruments were named, and the window's
   * end as a date. **Never the reason** — a coordinator explaining why somebody was authorized
   * naturally writes about a person and a situation, and the reason already lives on the row,
   * attributed and permanent, under RLS. A second copy here would be a second place to leak it.
   */
  "field.capture_authorization.granted",
  "field.capture_authorization.revoked",
  /*
   * Whether this *study* may collect identifiable personal data (ADR-057, migración 0084).
   *
   * The **reference is recorded here**, unlike the reason above, and the difference is the point:
   * a reference is an identifier of a decision taken elsewhere — a minute, a memorandum, a file
   * number — and the one question this entry must answer later is *which decision was this*. It is
   * nobody's personal datum and it is not a secret. The regimes go with it; nothing else does.
   */
  "field.personal_capture.authorization_recorded",
  "field.personal_capture.authorization_revoked",
  "field.survey.submitted",
  "field.media.declared",
  // An interview opened and submitted before its destination existed (migration 0066). The folio
  // and counts only: the place and the community are what somebody wrote about where they were.
  "field.loose_capture.opened",
  "field.loose_capture.submitted",
  "field.loose_capture.linked",
  // And undone: a placement withdrawn, which leaves the folio unplaced again with both decisions
  // and both authors in the history. The row names which link it undid and nothing about why.
  "field.loose_capture.link_withdrawn",
  /*
   * A parcel the cartography does not have, declared from the roadside, and what Cartography
   * decided about it (ADR-051). The folio, whether a position arrived, and which decision was
   * taken. Never the place, the community, the neighbour reference, the note, the coordinate or
   * the justification's prose — which can quote what somebody said at an assembly.
   */
  "field.temporary_parcel.declared",
  "field.temporary_parcel.decided",
  /*
   * La referencia de propietario que trae la cartografía: cargada, vinculada a un predio, retirada
   * (ADR-062). La fila lleva la **fuente** —su etiqueta, su huella y su fecha— y recuentos, porque
   * «bajo qué entrega decimos esto» es justamente lo que hay que poder responder después.
   *
   * **Nunca un nombre.** Es un dato personal que vive en `pii` precisamente para no leerse sin
   * permiso, y copiarlo al registro lo pondría donde `audit.read` basta para verlo.
   */
  "gis.owner_reference.imported",
  "gis.owner_reference.linked",
  "gis.owner_reference.withdrawn",
  /*
   * Somebody declared that this project's operational rows are a different generation from now on
   * (TD-166): a base restored or re-imported under a project row that survived. The row carries
   * the reason and **never the token** — a reader of the log would otherwise hold the one value a
   * device uses to decide whether the day's work it is carrying belongs to this base.
   */
  "field.data_generation.rotated",
  /*
   * Somebody was handed one photograph of a visit (ADR-034). A presigned GET over an object
   * that may show a house, a vehicle or a face is exactly the issuance SECURITY.md §9 requires
   * to be recorded. The row carries the visit and the kind; never the filename, the key, the
   * link, the technician's note or the coordinate.
   */
  "field.media.download_issued",
  /*
   * Somebody read *where* one photograph was taken. The point is the technician's own position at
   * a moment, which is the same class of datum as the image and is read one photograph at a time,
   * so the reading is recorded for the same reason the issuance is. The row carries the visit and
   * the kind; never the coordinate itself — an audit line is read by more people than the row is.
   */
  "field.media.location_read",
  // Social Intelligence (Slice 4). Two events, for the two moments that matter: text left this
  // system for a model, and a human settled what a response means. Neither row carries a word of
  // what was said — counts, codes and configuration only.
  "social.classification_run.started",
  "social.coding.reviewed",
  // Quality Gate (Slice 5). The run's counts, and the transition a decision produced. Never the
  // justification: a specialist's reasoning about a study lives on the finding, attributed and
  // permanent, and copying it into the audit log would put the same text in two places that can
  // disagree.
  "quality.run.completed",
  "quality.finding.decided",
  // Document intelligence (Slice 6). What was ingested, and that a question was asked of the
  // project's documents. Never the document text and never the question's answer: the passages
  // live in one place with one retention rule, and copying them here would create a second.
  "documents.version.ingested",
  "documents.assistant.asked",
  /*
   * AI document review (Wave 3, ADR-035). Three moments, and the first is the one the compliance
   * review will ask about: **passages of this project's documents left for a model**. The line
   * records the lens, how many versions were in the corpus, the adapter, the model and whether
   * the call was live — never a passage, never a candidate's words, never a document's filename.
   *
   * `refused` is audited too, and deliberately: a run stopped by the privacy gate is a decision
   * the product made about somebody's data, and a refusal that left no trace would be
   * indistinguishable from a run nobody attempted.
   */
  "documents.review.run_started",
  "documents.review.run_refused",
  "documents.review.candidate_decided",
  /*
   * The template library (Wave 3, ADR-036). Three moments: a firm's own `.docx` was registered as
   * a version, somebody decided documents may be produced from it, and one was produced.
   *
   * Never the filename — a template is named by whoever wrote it, and an audit line is read by
   * more people than the row is (ADR-031 §1). Never the rendered bytes, and never a value the
   * document printed.
   */
  "templates.version.uploaded",
  "templates.version.activated",
  "templates.document.generated",
  "templates.document.download_issued",
  // Report generation (Slice 7). That a version was produced, from how many facts, and whether a
  // model wrote its prose. Never the chapter's text: the version holds it, immutably, once.
  "reports.version.generated",
  "reports.version.downloaded",
  // The client portal. Publishing is the moment something leaves the firm's own working record
  // and becomes what a customer is told, so it is audited; opening the preview is ordinary
  // reading and is not. The row carries the version and the figure count, never the payload.
  "portal.publication.published",
  /**
   * The editorial page going out, and coming back. Counts and a sequence — never the page's text,
   * which is read by more people in an audit export than on the site itself.
   */
  "portal.editorial.published",
  "portal.editorial.withdrawn",
  /** Lengths and a flag, never the words a firm chose for itself. */
  "portal.editorial.profile_set",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditEvent {
  readonly action: AuditAction;
  readonly objectKind: string;
  readonly objectId: string | null;
  readonly reason?: string | null;
  /** Small, non-sensitive facts (role names, capability keys, booleans). */
  readonly details?: Readonly<Record<string, string | number | boolean | null>>;
}

export interface AuditActor {
  readonly userId: string | null;
  readonly kind: "user" | "system" | "job";
  readonly requestId: string | null;
}

export interface AuditScope {
  readonly tenantId: string;
  readonly projectId: string | null;
}

const FORBIDDEN_DETAIL_KEYS = /password|secret|token|cookie|authorization|phone|email/i;

export function assertSafeDetails(details: AuditEvent["details"]): void {
  if (!details) return;
  for (const key of Object.keys(details)) {
    if (FORBIDDEN_DETAIL_KEYS.test(key)) {
      throw new Error(`audit details must not contain sensitive key "${key}"`);
    }
  }
}
