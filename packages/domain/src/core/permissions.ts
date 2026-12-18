/**
 * Typed permission catalogue (TENANCY.md §3). A permission has exactly one scope.
 * Server code references these constants, never ad-hoc strings.
 */
export const TENANT_PERMISSIONS = [
  /**
   * Configure what a consultancy calls itself on its own public landing (`/p/:tenant`).
   *
   * **Tenant-scoped, and that is the point.** `portal.editorial.write` is a *project* permission:
   * whoever edits one road's page would otherwise be able to rename the whole firm, because the
   * landing's name is one row shared by every project. Reusing it would have been a smaller diff
   * and the wrong boundary.
   */
  "portal.profile.manage",
  "tenant.transfer",
  "tenant.delete",
  "billing.manage",
  "members.manage",
  "roles.assign",
  "modules.manage",
  "templates.manage",
  "security.manage",
  "integrations.manage",
  "projects.create",
  "projects.archive",
  "project.members.manage",
  "audit.read",
  "portfolio.read",
  "profile.self",
] as const;

export const PROJECT_PERMISSIONS = [
  "project.configure",
  "project.members.manage",
  /*
   * Preparing a project is not configuring it (ADR-030).
   *
   * `project.configure` decides which *modules* a project has — it is the write side of the
   * capability resolver, and turning one off hides routes for everybody on the project. Preparing
   * a project is filling in what the product needs to run it: the study's title, where it is, the
   * settings under a module that is already on, and reading how far that preparation has got.
   * A data manager does the second and not the first, which is why these are two keys and not one.
   */
  "project.intake.read",
  "project.intake.write",
  "parcels.read",
  "parcels.write",
  "geometry.import",
  // Field permissions are deliberately finer than one `field.*` bundle. `field.read` is the
  // operational workflow — campaigns, assignments, progress — which a GIS or environmental
  // specialist may legitimately see. Reading an individual person's answers is a separate,
  // narrower grant, because "can open the project" must never imply "can read every household's
  // responses" (SECURITY.md §10).
  "field.read",
  "field.campaigns.manage",
  "field.assignments.manage",
  "field.assignments.read_own",
  "field.capture",
  /*
   * Own capture and own evidence, by a per-person authorization rather than by a role (ADR-043).
   *
   * **No role holds this key**, and that is the design. It reaches a `RequestContext` only when a
   * live `capture_authorization` row names the caller, the operation and the questionnaire version
   * — which is why it is a key at all rather than a boolean somebody passes around: the
   * authorization has to be *expressible* in the one vocabulary `requirePermission` reads.
   *
   * It authorizes exactly two things, enumerated in `CAPTURE_AUTHORIZATION_GRANTS`: starting a
   * visit and submitting a response **on the caller's own assignments**, and declaring a
   * photograph of the caller's **own** visit in the `field-media` namespace. It is deliberately
   * not an alias for `media.upload`, which also gates `socialization-evidence` (ADR-041): an
   * authorization to capture a questionnaire must not become a right to file evidence of a
   * convocation. And it grants nothing at all about another person's responses, another person's
   * photographs, or another technician's parcels — `field.responses.read` is untouched, and the
   * row-level policies of SECURITY.md §10b apply underneath exactly as before.
   */
  "field.capture.authorized",
  "field.responses.read",
  /*
   * Descargar las respuestas recibidas, como libro de cálculo o como CSV (ADR-059).
   *
   * Es una llave distinta de `field.responses.read` porque leer una entrevista en pantalla, bajo
   * la sesión de quien la lee y con su rastro, y **sacar el conjunto del producto** en un archivo
   * que después viaja por correo, no son el mismo acto. Un visor deja el dato donde estaba; una
   * exportación lo copia a un sitio donde ya no hay RLS, ni auditoría, ni caducidad.
   *
   * No se reutiliza `project.intake.read` — que protege el Excel de *preguntas*, un documento sin
   * una sola respuesta dentro — ni se deduce de `pii.read`: el valor personal exige además
   * `pii.export`, y quien no lo tenga recibe en esa celda *Respondida · dato reservado*, nunca un
   * blanco que parezca pérdida.
   */
  "field.responses.export",
  "field.validate",
  "field.write",
  /*
   * Writing the questionnaire, and deciding that people may be asked it, are two acts (ADR-037).
   *
   * `field.instruments.author` edits a DRAFT definition: questions, their order, their options and
   * their second language. It touches nothing anybody has answered, because a published version is
   * frozen by trigger and a correction is the next version.
   *
   * `field.instruments.publish` is the decision. From that moment a campaign can resolve answers
   * against the definition for ever, so it is held by the coordinator alone — the same split the
   * Quality Gate makes between running a check and settling a finding, and the one ADR-036 makes
   * between validating a template and activating it.
   */
  "field.instruments.author",
  "field.instruments.publish",
  /*
   * Asking for a submitted response to be corrected (ADR-038).
   *
   * It is not `field.capture`: a technician captures, and somebody who could decide their own work
   * was wrong and quietly replace it is the failure invariant 9 exists to prevent. It is not
   * `field.validate` either — validating is accepting what arrived; this is saying it must be
   * captured again. Requesting and cancelling are the same key, because withdrawing a request one
   * made is part of making it.
   */
  "field.corrections.request",
  /*
   * Reading the queue of parcels the cartography does not have, and settling each one (ADR-051).
   *
   * Its own key rather than `parcels.write` or `geometry.import`, because the December order asks
   * for a **specific permission verified on the server** for this inbox and because the act is
   * neither of those two: nothing here edits a parcel and nothing here imports geometry — somebody
   * says whether a placeholder a technician declared from the roadside is a parcel this study
   * already has, one the next delivery must bring, or a duplicate.
   *
   * Not `field.responses.read` either: a placeholder is a statement about territory, not about
   * what a household answered, and a cartographer must be able to settle one without being able to
   * read an interview (SECURITY.md §10b). What the queue returns carries no answer, no photograph
   * and nobody's identity, which is a property of the read model rather than a promise.
   */
  "field.temporary_parcels.review",
  /*
   * Convening the people a road runs past, and keeping track of who has been told.
   *
   * One key for the whole socialization surface — creating an event, generating invitations,
   * cancelling, and reading the attempts and their evidence — because they are one job done by
   * one person. It is held by the coordinator and the **social specialist**: consultation is what
   * a social specialist does, and needing a coordinator to press every button would make the
   * coordinator a bottleneck in somebody else's work.
   *
   * It does **not** carry the right to decide who goes. Choosing a technician for an invitation
   * is `field.assignments.manage`, the same key that decides who surveys a parcel, because it is
   * the same decision about the same people's days — and a specialist who holds both does so
   * because the role holds both, not because this key implied it.
   */
  "field.socializations.manage",
  "media.upload",
  "documents.read",
  "documents.write",
  // Social permissions are split the same way the field ones are, and for the same reason.
  // `social.read` is the deterministic, aggregated analytics — counts and distributions, nobody's
  // words. Reading an individual open response is not a new permission: it is the same datum
  // `field.responses.read` already governs, so the Social surfaces reuse that boundary instead of
  // minting a second key that could drift from it (SECURITY.md §10b).
  "social.read",
  "social.write",
  // Sending text to an external model, and settling what a response means, are separate acts from
  // reading analytics: one leaves the system, the other becomes the validated coding.
  "social.ai.run",
  "social.coding.review",
  "taxonomy.approve",
  "quality.read",
  "quality.write",
  "quality.review",
  "reports.write",
  "reports.review",
  "deliverables.approve",
  // The portal is a publication, and preparing one is not the same act as making it the thing the
  // client sees. `portal.preview` opens the draft and the standalone client view; `portal.publish`
  // decides. A reviewer checks what would go out without being able to send it.
  "portal.preview",
  "portal.publish",
  /**
   * Write the public editorial page's draft (Visión Ambiental, block 2).
   *
   * Its own key rather than a reuse of `portal.preview`, because the three acts are different and
   * the product already says so elsewhere: a specialist writes what the firm would say, a reviewer
   * reads it before anyone else can, and a coordinator decides it goes out. Folding writing into
   * preview would have given every reviewer an editor, and folding it into publish would have made
   * writing a paragraph a publishing decision.
   */
  "portal.editorial.write",
  "pii.read",
  "pii.export",
  "provenance.read",
] as const;

export type TenantPermission = (typeof TENANT_PERMISSIONS)[number];
export type ProjectPermission = (typeof PROJECT_PERMISSIONS)[number];
export type Permission = TenantPermission | ProjectPermission;
export type PermissionScope = "tenant" | "project";

const TENANT_SET: ReadonlySet<string> = new Set(TENANT_PERMISSIONS);
const PROJECT_SET: ReadonlySet<string> = new Set(PROJECT_PERMISSIONS);

/**
 * `project.members.manage` exists in both scopes on purpose: as a tenant permission it lets
 * OWNER/ADMIN administer memberships of any project (administration, not data access); as a
 * project permission it lets a COORDINATOR manage their own project's members.
 */
export function permissionScopes(permission: Permission): ReadonlyArray<PermissionScope> {
  const scopes: PermissionScope[] = [];
  if (TENANT_SET.has(permission)) scopes.push("tenant");
  if (PROJECT_SET.has(permission)) scopes.push("project");
  return scopes;
}

export function isTenantPermission(p: string): p is TenantPermission {
  return TENANT_SET.has(p);
}

export function isProjectPermission(p: string): p is ProjectPermission {
  return PROJECT_SET.has(p);
}
