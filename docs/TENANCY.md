# Tenancy, membership and authorization model

> Related: ADR-001 (multi-tenancy), ADR-004 (RLS), ADR-009 (client portal), ADR-010 (identity
> provider boundary), `docs/SECURITY.md`. Aligned with Gate 1 decisions D-015 (roles) and D-016
> (Better Auth scope).

## 1. Concepts

```mermaid
erDiagram
  USER ||--o{ TENANT_MEMBERSHIP : "has"
  TENANT ||--o{ TENANT_MEMBERSHIP : "grants"
  TENANT ||--o{ PROJECT : "owns"
  TENANT_MEMBERSHIP ||--o{ PROJECT_MEMBERSHIP : "assigned via"
  PROJECT ||--o{ PROJECT_MEMBERSHIP : "has"
  ROLE ||--o{ ROLE_PERMISSION : "includes"
  PERMISSION ||--o{ ROLE_PERMISSION : "granted by"
  TENANT_MEMBERSHIP }o--|| ROLE : "tenant_role"
  PROJECT_MEMBERSHIP }o--|| ROLE : "project_role"
  PROJECT ||--o{ CLIENT_PORTAL_GRANT : "publishes to"
  USER ||--o{ CLIENT_PORTAL_GRANT : "external viewer"
```

| Entity | Meaning | Key attributes |
|---|---|---|
| **User** | Global identity (one person, one login); the identity provider (Better Auth, ADR-010) owns credentials and sessions, EIA Studio owns everything below | id, email (unique), name, mfa_enrolled, status, identity_provider_subject |
| **Tenant** | An organisation, normally a consulting firm | id, slug, name, plan, status, settings (allowed email domains, PII retention policy, MFA policy) |
| **TenantMembership** | A user's membership in one tenant | id, tenant_id, user_id, tenant_role, status (invited / active / suspended), invited_by, accepted_at |
| **Project** | Belongs to exactly one tenant | id, tenant_id, slug, name, profile_key, profile_version, lifecycle, settings |
| **ProjectMembership** | Assignment of a **tenant membership** (not a raw user) to a project | id, tenant_id, project_id, tenant_membership_id, project_role, status |
| **Role** | Named permission bundle; scope = `tenant` or `project` | key, scope, system (bool), permissions[] |
| **Permission** | Atomic action key in a catalogue | key (e.g. `parcels.write`, `pii.read`, `deliverables.approve`), scope |
| **ClientPortalGrant** | External read-only access to one project's **published** portal projection | id, tenant_id, project_id, user_id, status, granted_by, expires_at |

Design choices:

1. `ProjectMembership` references `TenantMembership`, not `User`. A project assignment therefore
   cannot exist without an active tenant membership, and suspending the tenant membership
   suspends every project assignment atomically.
2. A user may belong to many tenants; nothing about a user is tenant-owned except memberships.
3. A project belongs to one tenant; the `(tenant_id, project_id)` pair is carried by every
   project-scoped row and enforced by composite foreign keys.
4. Client users are **not** project members. `CLIENT` is not a `ProjectMembership` role
   (Gate 1 D-015). Client access is represented **exclusively** through `ClientPortalGrant`,
   which is only consulted by the portal surface. The prototype's "Usuarios" table lists the
   client as a row with role "Cliente (read-only)"; the UI can list grants alongside memberships,
   but the models are distinct so internal permission resolution never sees client rows.

## 2. Roles (Gate 1 D-015)

### 2.1 Tenant roles

| Role | Meaning | Tenant-wide permissions | Project data access |
|---|---|---|---|
| `OWNER` | Organisation-wide control; cannot be removed if last owner | all administrative permissions: `tenant.transfer`, `tenant.delete`, `billing.manage`, `members.manage`, `roles.assign`, `modules.manage`, `templates.manage`, `security.manage`, `integrations.manage`, `projects.create`, `projects.archive`, `audit.read`, `portfolio.read` | **Implicit access to every project of the tenant**, computed (never stored) as the `COORDINATOR` permission set. PII access under this implicit access remains subject to the PII resource policy and is **always audited**. |
| `ADMIN` | Tenant and project administration | `members.manage`, `roles.assign` (not above ADMIN), `modules.manage`, `templates.manage`, `security.manage`, `integrations.manage`, `projects.create`, `projects.archive`, `project.members.manage`, `audit.read`, `portfolio.read` (all projects: names, state, progress only) | **No implicit access to sensitive project data.** Reading or writing project data (parcels, surveys, PII, social, quality, documents) requires an explicit `ProjectMembership` with a project role. |
| `MEMBER` | Staff without administrative rights | `portfolio.read` (own projects only), `profile.self` | Only through explicit `ProjectMembership`. No implicit administrative access. |

### 2.2 Project roles

Derived from the README role list and the prototype matrix (PRODUCT.md §3):

| Role | Label (UI) | Permissions (project scope) |
|---|---|---|
| `COORDINATOR` | Coordinador de proyecto | project.configure, project.members.manage, project.intake.read, project.intake.write, parcels.write, field.write, field.validate, field.instruments.author, field.instruments.publish, field.corrections.request, social.read, quality.write, reports.write, deliverables.approve, portal.publish, pii.read (audited) |
| `FIELD_GIS_COORDINATOR` | Coordinación de campo y cartografía | project.intake.read, parcels.read, parcels.write, geometry.import, field.read, field.assignments.manage, field.temporary_parcels.review, field.corrections.request, documents.read, quality.read, provenance.read |
| `PROJECT_DATA_MANAGER` | Gestor de información | project.intake.read, project.intake.write, parcels.read, parcels.write, geometry.import, field.read, field.instruments.author, documents.read, documents.write, provenance.read |
| `SOCIAL_SPECIALIST` | Especialista social | parcels.read, field.read, field.corrections.request, social.write (coding, taxonomy proposal decisions), quality.write, reports.write, pii.read, pii.export (audited) |
| `ENVIRONMENTAL_SPECIALIST` | Especialista ambiental | parcels.read, field.read, documents.write, quality.write, reports.write |
| `GIS_SPECIALIST` | Cartógrafo / GIS | parcels.write, geometry.import, field.read (no PII), quality.read |
| `FIELD_TECHNICIAN` | Técnico de campo | parcels.read, field.assignments.read_own, field.capture (own assignments), media.upload |
| `REVIEWER` | Revisor | documents.read, quality.review (decide findings), reports.review |
| `COORDINATOR_GIS` | Coordinación de proyecto y cartografía | `COORDINATOR` ∪ `PROJECT_DATA_MANAGER` ∪ `GIS_SPECIALIST` (ADR-053) |
| `COORDINATOR_REVIEWER` | Coordinación y revisión | `COORDINATOR` ∪ `ENVIRONMENTAL_SPECIALIST` ∪ `REVIEWER` (ADR-053) |
| `SOCIAL_FIELD_SPECIALIST` | Especialista social y técnico de campo | `SOCIAL_SPECIALIST` ∪ `FIELD_TECHNICIAN` (ADR-053) |
| `VIEWER` | Internal read-only | *.read except pii |

There is no `CLIENT` project role. Client access = `ClientPortalGrant` only (§1, ADR-009).

### 2.2a Three people hold more than one job (ADR-053)

A `ProjectMembership` stores **one** role, and the consultancy's own staff list assigns three
people more than one. The three combined roles above are the answer, and each is the **union of
roles that already exist**, computed from `PROJECT_ROLE_PERMISSIONS` rather than written out
again — so a combination cannot hold a key no part of it holds, and a test asserts both halves of
that sentence.

What a combination still does not do is authorize a capture. `field.capture.authorized` is held
by no role at all (`PERMISSIONS_HELD_BY_NO_ROLE`); holding a technician's job is not the same as
being authorized for a particular operation, which stays a row per person (ADR-043).

`FIELD_GIS_COORDINATOR` is unchanged and stays: somebody may do cartography and field
coordination without coordinating the project.

### 2.3 Notes vs the bundle

- The prototype matrix has no column for "Revisor" nor for "Especialista ambiental"; Gate 1
  confirmed both as explicit project roles (`REVIEWER`, `ENVIRONMENTAL_SPECIALIST`).
- `PROJECT_DATA_MANAGER` is newer than the bundle (ADR-030) and has no column in it either. It was
  added as a role rather than as a "permission bundle" because this model has no custom-role
  mechanism — a bundle would have been a role without a name — and because its permissions belong
  beside every other role's, in code.
- The prototype shows the owner with projects "Todos": modelled as the OWNER's implicit,
  computed project access. The prototype does not show an ADMIN; ADMIN has no implicit project
  data access.
- "Proyectos y configuración RW" for the coordinator is read as **project** configuration, not
  tenant administration.
- "Aprobación de entregables = A" for Admin and Coord. is modelled as `deliverables.approve`,
  held by `COORDINATOR` (and by OWNER through implicit access); an ADMIN needs a project
  membership to approve.
- Custom roles per tenant are **not** in v0.2; the model allows them later (`Role.system = false`)
  without schema change, but they are intentionally out of scope.

## 3. Permission catalogue (specification level)

Permissions are typed keys grouped by module, declared in `core/authz/permissions.ts`:

```
tenant:    tenant.transfer, tenant.delete, billing.manage, members.manage, roles.assign,
           modules.manage, templates.manage, security.manage, integrations.manage,
           projects.create, projects.archive, audit.read, portfolio.read
project:   project.configure, project.members.manage,
           project.intake.read, project.intake.write,
           parcels.read, parcels.write,
           geometry.import, field.read, field.campaigns.manage, field.assignments.manage,
           field.assignments.read_own, field.responses.read,
           field.capture, field.validate, field.write,
           field.instruments.author, field.instruments.publish,
           field.corrections.request, field.responses.export,
           media.upload, documents.read, documents.write, social.read, social.write,
           social.ai.run, social.coding.review,
           taxonomy.approve, quality.read, quality.write, quality.review,
           reports.write, reports.review, deliverables.approve,
           portal.preview, portal.publish,
           pii.read, pii.export, provenance.read
portal:    portal.view   (only valid inside PortalContext)
```

Rules:
- A permission is either tenant-scoped or project-scoped, never both.
- Capability gates and permission gates are independent: `social.write` on a project where
  `social.ai_coding` is disabled still cannot invoke AI coding (FEATURES.md).
- `pii.*` permissions are additionally subject to a resource policy (the project must have PII
  enabled, the user must have accepted the confidentiality notice) and are always audited.

### 3.1 Field permissions, and why reading responses is its own grant (Slice 3)

`field.read` and `field.responses.read` are different permissions, and the distinction is the one
place in the product where project access is deliberately not enough.

| Key | Grants | Held by |
|---|---|---|
| `field.read` | the operational workflow: campaigns, their progress, assignments and per-technician counts | COORDINATOR, SOCIAL_SPECIALIST, ENVIRONMENTAL_SPECIALIST, GIS_SPECIALIST, REVIEWER, VIEWER |
| `field.campaigns.manage` | create, activate and close campaigns | COORDINATOR |
| `field.assignments.manage` | assign and reassign work | COORDINATOR, SOCIAL_SPECIALIST |
| `field.assignments.read_own` | see *my* assignments and nobody else's | FIELD_TECHNICIAN (and implied for anyone with `field.read`) |
| `field.capture` | start a visit, save a draft, submit a response — on my own assignments | FIELD_TECHNICIAN, COORDINATOR |
| `field.responses.read` | read an individual response and its answers, whoever captured it | COORDINATOR, SOCIAL_SPECIALIST, REVIEWER |
| `field.instruments.author` | write a **draft** questionnaire: questions, order, options, the second language | COORDINATOR, PROJECT_DATA_MANAGER |
| `field.instruments.publish` | publish it, so a campaign may resolve answers against it for ever | COORDINATOR |
| `field.corrections.request` | ask for a submitted response to be captured again, and withdraw the request | COORDINATOR, SOCIAL_SPECIALIST |
| `field.responses.export` | download the responses received, as a workbook or as CSV | COORDINATOR, SOCIAL_SPECIALIST, REVIEWER |

A `FIELD_TECHNICIAN` holds neither `field.read` nor `field.responses.read`: they see their own
work and no one else's. A `GIS_SPECIALIST` holds `field.read` but not `field.responses.read`: they
can see that a parcel has been visited without reading what a household answered.

This is enforced twice. The use-cases check the permission; and the row-level policies on
`field_assignment`, `field_visit`, `survey_instance` and `survey_answer` add *either this row is
the caller's own, or the caller holds `field.responses.read`* on top of project access. The second
condition reaches the database as the transaction-local setting `app.field_responses_access`, set
by the application layer from the resolved permission — the same shape as `app.pii_access`
(SECURITY.md §5). A caller that forgets to set it sees only its own rows, which is the safe
direction to fail in.

It is not, however, the safe direction for a **count**. Until migration 0059 the field progress
figures were ordinary aggregates over those same rows, so a role holding `field.read` and not
`field.responses.read` — a `PROJECT_DATA_MANAGER`, a `GIS_SPECIALIST` — was shown *0 asignadas ·
0 enviadas* for a campaign a coordinator read as 13 and 8. Nothing failed, nothing was denied, and
the number on the screen was false. The counts now come from two SECURITY DEFINER counters that
return integers and identifiers and have nowhere to put an answer, so **how many** no longer
requires permission to read **which**; opening one household's ficha is unchanged (SECURITY.md
§10b, TD-045).

### 3.2 Social permissions, and the one that is reused rather than duplicated (Slice 4)

Social Intelligence has three distinguishable acts, and they are not the same grant.

| Key | Grants | Held by |
|---|---|---|
| `social.read` | the deterministic analytics: tabulation, workflow counts, validated theme distribution | COORDINATOR, SOCIAL_SPECIALIST, REVIEWER, VIEWER |
| `social.ai.run` | start a classification run — text leaves this system for a model | SOCIAL_SPECIALIST |
| `social.coding.review` | settle what a response means: submit the validated coding | SOCIAL_SPECIALIST, REVIEWER |
| `field.responses.read` | **reused, not duplicated**: read the individual open response, and therefore any coding of it | COORDINATOR, SOCIAL_SPECIALIST, REVIEWER |

Two decisions are worth stating rather than leaving to be inferred.

**Reading an individual open response is not a new permission.** It is the same datum
`field.responses.read` already governs (SECURITY.md §10b), so the Social surfaces require that key
rather than minting a parallel one that could drift from it. A classification and a review are
statements *about* that response, and their RLS policies say so with an `EXISTS` over
`survey_answer` whose own policy has already applied.

**A COORDINATOR watches; a SOCIAL_SPECIALIST decides.** The coordinator sees the analytics, the
queue's progress and the run history, and holds neither `social.ai.run` nor
`social.coding.review`: sending a project's responses to a model, and settling what they mean, are
specialist acts. A REVIEWER may settle a coding — that is what the role means — but does not
initiate model runs. A FIELD_TECHNICIAN holds none of these keys and no `field.responses.read`, so
the Social route denies them; a GIS or environmental specialist likewise.

### 3.3 Quality permissions: checking is not deciding (Slice 5)

The Quality Gate splits one workflow across two grants that already existed, and the split is
deliberate rather than incidental.

| Key | Grants | Held by |
|---|---|---|
| `quality.read` | the findings, their evidence and the decision history | COORDINATOR, SOCIAL_SPECIALIST, ENVIRONMENTAL_SPECIALIST, GIS_SPECIALIST, REVIEWER, VIEWER |
| `quality.write` | **run** the rule set over the project | COORDINATOR, SOCIAL_SPECIALIST, ENVIRONMENTAL_SPECIALIST |
| `quality.review` | **settle** a finding: accept, dismiss, resolve, reopen | REVIEWER |

A specialist runs the check and reads what it found; a **reviewer decides what it means**. That is
what the role is for, and it is why the pilot fixture provisions a fifth synthetic identity rather
than letting the coordinator settle their own project's findings.

No new permission was minted. A finding is a statement about documents and counts, not about an
individual's answers, so it sits behind ordinary project access and does **not** inherit the
`field.responses.read` door of §3.1 — a GIS specialist must be able to see a finding about a parcel
count without being able to read what a household answered, and the row-level policies say so.

Aggregate analytics also require `field.responses.read` today, for a reason that is a limitation
rather than a policy: the counts are computed from response rows under RLS, so a caller who cannot
see those rows would be shown *zeros* rather than a denial — a plausible-looking, entirely false
tabulation. Denying is the honest outcome; a published aggregate projection that a viewer could
read without seeing rows is recorded as TD-045.

### 3.4 Portal permissions: preparing is not publishing (ADR-027)

| Key | Grants | Held by |
|---|---|---|
| `portal.preview` | build and read the draft, read the publication history, open the standalone client view | COORDINATOR, REVIEWER |
| `portal.publish` | make a draft the thing the client sees | COORDINATOR |

A REVIEWER checks what would go out and cannot send it, which is the same split the Quality Gate
makes between running a check and settling a finding. A VIEWER and a FIELD_TECHNICIAN hold neither:
a portal publication is a statement the firm makes to its customer, and reading the draft is reading
what the firm is about to say.

There is still no `CLIENT` project role (D-015). Client access remains `ClientPortalGrant`, which is
modelled and not implemented (TD-005); the internal preview is an internal session, not a stand-in
for one.

### 3.5 The mobile channel mints no permission (ADR-028)

EIA Field is a second client for the permissions a `FIELD_TECHNICIAN` already holds, and that is the
decision: `field.assignments.read_own` scopes the Field Pack, `field.capture` gates every command,
and the row-level policies of §3.1 apply unchanged because the device's commands are executed by the
same use-cases the web form calls.

A technician therefore reaches, from a phone, exactly what they reach from a browser: their own
assignments, their own visits, their own captures. They do not gain `field.read`,
`field.responses.read`, `social.read`, `quality.read` or `portal.preview` by being on a device, and
an integration test asserts each of those is absent from a technician's resolved context.

`app.field_sync_receipt` adds one further condition to the ordinary predicate — `user_id =
app.current_user_id()` — because a receipt names what one person's device did, and a list of another
technician's day is not project reference data.

`media.upload` was granted to `FIELD_TECHNICIAN` at Gate 1 and had nothing to grant until ADR-032.
It now gates `createUploadIntent` for the `field-media` namespace and `declareFieldMedia`, and it is
deliberately *not* held by a COORDINATOR: filing evidence of a visit is capture work, and somebody
who never went to the parcel has nothing to declare about it. Reading a photograph is the separate
`field.responses.read`, for the reason §3.1 gives about a household's answers.

### 3.5 Preparing a project is not configuring it (ADR-030)

Eight studies cannot each be a developer task, and the people who will load their files are data
staff rather than coordinators. `PROJECT_DATA_MANAGER` — *Gestor de información* — is the project
role that prepares a project so the product can operate it.

| Key | Grants | Held by |
|---|---|---|
| `project.intake.read` | open *Preparar proyecto* and read its readiness report | COORDINATOR, PROJECT_DATA_MANAGER, REVIEWER, VIEWER |
| `project.intake.write` | edit the project's identity and the settings under modules already on | COORDINATOR, PROJECT_DATA_MANAGER |

`project.configure` is deliberately not granted to the data manager. That key is the write side of
the capability resolver, and turning a module off hides routes for everybody on the project;
preparing a project is filling in what the product needs to run it. Two acts, two keys.

The role's shape is what is **absent** from it. No `field.responses.read`, so a person who loads a
project's files never reads what a household answered — and the row-level policies of §3.1 enforce
that again underneath. No `pii.read`. No `social.coding.review` or `quality.review`, so they settle
nothing. No `portal.publish`, so they make no statement to the client. Nothing tenant-wide.

`field.read` *is* granted: the operational workflow — campaigns, assignments, counts — which the
readiness report reads, and which §3.1 already distinguishes from an individual's answers.

### 3.6 Writing the questionnaire is not deciding it is asked (ADR-037)

Until Go-Live Wave A a `SurveyVersion` could be created only by the demonstration seeder. Writing
one is now a product act, and it is **two** grants rather than one.

| Key | Grants | Held by |
|---|---|---|
| `field.instruments.author` | edit a `DRAFT` definition: its questions, their order, their options, their second language | COORDINATOR, PROJECT_DATA_MANAGER |
| `field.instruments.publish` | publish it — from that moment a campaign resolves answers against it for ever, and nothing about it may change again | COORDINATOR |

The split is the one the Quality Gate already makes between running a check and settling a finding
(§3.3), and ADR-036 makes between validating a template and activating it.

`PROJECT_DATA_MANAGER` gains the first because writing the instrument *is* preparation — a project
with no questionnaire cannot be operated at all — and not the second, because deciding that
households will be asked something is a statement the firm makes and this role makes none. Nothing
else about the role moved: no `field.responses.read`, no `pii.read`, no `social.coding.review`, no
`quality.review`, no `portal.publish`, and an integration test asserts each absence.

Neither key authorizes reading an answer. The questionnaire is the form, not anybody's responses,
and §3.1's door is unchanged.

### 3.8 Cartography and field coordination are one person (ADR-052)

A project membership stores **one** role, and until 14 December 2026 no role held both halves of
the work one person on this programme actually does. `GIS_SPECIALIST` imports geometry and settles
a temporary parcel and cannot assign a parcel to anybody; `COORDINATOR` assigns and places an
interview and holds no `geometry.import`; `PROJECT_DATA_MANAGER` imports and reads the workflow and
assigns nothing.

`FIELD_GIS_COORDINATOR` — *Coordinación de campo y cartografía* — is that combination as a role, and
nothing wider. The alternative was one line: `geometry.import` on `COORDINATOR`. It was refused
because that key is the write that **replaces a study's territory**, and it would then be held by
every coordinator of every project of every tenant. A role is granted one membership at a time.

What is absent is the shape of it: no `pii.read`, no `pii.export`, no `field.responses.read`, no
`field.capture`, no `field.instruments.publish`, no `project.configure`, no `portal.publish`, no
`reports.write`, no `deliverables.approve`, no `quality.review`, nothing `social.*`, and nothing
tenant-wide. Each absence is asserted.

**Reading the queue of interviews waiting for a destination** is the one place this role required a
change below the use-cases. Until migration 0078 `app.field_loose_capture` admitted *this row is
mine, or I hold `field.responses.read`*, so for a role that may place an interview and may not read
one the inbox would have been **empty rather than denied** — the plausible, entirely false reading
TD-045 is about. 0078 widens the folio and its destination (the capture, a `survey_instance` whose
`loose_capture_id` is not null, and the `field_media` of a folio) behind a new transaction-local
flag set from `field.corrections.request`, and leaves `app.survey_answer` alone. It also **hardens**
that table: its policy's `EXISTS` used to inherit the ownership condition from the instance's
policy, and now carries it itself.

The answers are therefore refused by the database and not trimmed by a read model, and the count is
rendered as *not included in your role* rather than as the zero the query would produce.

### 3.8 Reading a response is not taking it out of the product (ADR-059)

The product could receive an interview and had no screen that showed it, and no way to hand it over
that was not a SQL query outside RLS. *Encuestas y respuestas* is that screen, and it is **two**
grants rather than one.

| Key | Grants | Held by |
|---|---|---|
| `field.responses.read` | **reused, not duplicated**: open an interview and read its questions and answers (§3.1) | COORDINATOR, SOCIAL_SPECIALIST, REVIEWER |
| `field.responses.export` | download that set as a real `.xlsx` or a UTF-8 CSV | COORDINATOR, SOCIAL_SPECIALIST, REVIEWER |

The split is not ceremony. A viewer leaves the datum where it was, under the session of whoever read
it and with their trail; an export copies it into a file that afterwards travels by email, where
there is no RLS, no audit and no expiry. It is deliberately **not** `project.intake.read`, which
protects the questions workbook — a document with not one answer inside — and it is not inferred from
`pii.read`: a personal value additionally needs `pii.export`, and a caller without it reads
*Respondida · dato reservado* in that cell rather than a blank that looks like loss. The exclusion
is applied **in the read**, not afterwards: `loadInstanceAnswers` replaces the `pii.survey_answer_value`
join with a row of nulls when the caller cannot export, so the value never reaches the process. An
earlier draft of this work read with the original context and masked the result, which made the
guarantee hold for a caller without `pii.read` and not for one who held it without `pii.export`.

`COORDINATOR` gains `pii.export`, which until now only `SOCIAL_SPECIALIST` held. That is a real
widening and it is written down rather than slipped in: a role that allocates the parcels and answers
for what the study received, and that cannot export the respondent's name, hands over a file full of
gaps that read as missing data.

A `REVIEWER` exports and does **not** gain `pii.export`: checking completeness and coherence does not
require knowing whose sheet each one is.

`FIELD_GIS_COORDINATOR` and `COORDINATOR_GIS` are different roles and do not receive the same thing
here. The first coordinates territory and never held `field.responses.read`; the second is the union
that includes project coordination. A role without the download key **does not see the button**,
rather than seeing one that fails.

Neither key authorizes writing. The surface offers no *Guardar*, no *Enviar* and no *Iniciar visita*,
mounts no form and autosaves nothing on open; correcting what was captured is still a revisit (§3.7).

### 3.7 Asking for a response to be captured again (ADR-038)

A submitted response is never edited. Correcting one means **a new capture on a new assignment**,
with an explicit relation saying which response it replaces — and one permission decides who may
start that.

| Key | Grants | Held by |
|---|---|---|
| `field.corrections.request` | request a correction of a submitted response, and cancel a request that has not been captured | COORDINATOR, SOCIAL_SPECIALIST |

The two roles that hold it are the two that read an individual response (§3.1, §3.2) and are
therefore the people who notice one is wrong.

It is deliberately **not** `field.capture`: somebody who could decide their own work was wrong and
quietly replace it is the failure invariant 9 exists to prevent. It is not `field.validate` either
— validating is accepting what arrived; this is saying it must be captured again.

A `FIELD_TECHNICIAN` holds neither this key nor `field.responses.read`: they receive the revisit,
capture it, and see the reason it exists — never the previous household's answers.
`PROJECT_DATA_MANAGER` gains nothing at all, because a correction names a household's response and
that role reads none (ADR-030).

Reading the **lineage** — what was submitted, what replaced it, and why — is `field.responses.read`,
because it is a statement about a household's answers and belongs behind the same door
(SECURITY.md §10b). A technician's own correction row is visible to them through the policy's second
branch, which admits the caller's own correction assignment and nothing else.

## 3a. Identity provider boundary (Gate 1 D-016, ADR-010)

Better Auth is approved **provisionally** for identity, authentication and session management
only. It is **not** the source of truth for authorization.

| Owned by Better Auth | Owned by EIA Studio domain (`core`) |
|---|---|
| credentials, password policy, magic links, TOTP/2FA, sessions and devices, later SAML/OIDC | `TenantMembership`, `ProjectMembership`, `Role`, `Permission`, `ClientPortalGrant`, the capability resolver |

Rules:
- The only value the domain reads from the identity layer is the authenticated `userId`
  (mapped to `User.identity_provider_subject`). No tenant, role or permission claim from the
  identity layer is ever used for authorization.
- Better Auth's organisation/role plugins (if enabled for invitations or SSO convenience) are
  **not** mirrored into domain roles; membership rows are created by domain use-cases, and a
  reconciliation job may only flag divergences, never grant access.
- Swapping the identity provider must not change any authorization test.

## 4. Active context

- The **URL** is the source of truth for active tenant and project: `/t/:tenant/p/:project/...`.
  Cookies may remember the last context only to redirect from `/`.
- The server builds `RequestContext` per request (ARCHITECTURE.md §3). It is immutable and passed
  explicitly to use-cases; an `AsyncLocalStorage` copy exists for infrastructure (logging, DB).
- Switching tenant or project is a navigation, never a mutation of server state.
- Any identifier in a request payload that names a tenant or project is **validated against the
  context**, not trusted: a `project_id` in a form body that differs from `ctx.projectId` is
  rejected with `PermissionDenied`, and the attempt is audited.
- Resources are always loaded with the context (`repo.findParcel(ctx, id)`), and repositories add
  `tenant_id = ctx.tenantId AND project_id = ctx.projectId` to every query even though RLS would
  also block the row. Two layers, one failure = still safe.

```mermaid
sequenceDiagram
  participant B as Browser
  participant L as Layout loader
  participant A as authz/capabilities
  participant D as DB (RLS)
  B->>L: GET /t/acme/p/river-eia/gis
  L->>L: session → userId
  L->>D: tenant by slug + membership(userId)  [tx: app.user_id]
  L->>D: project by slug + project membership(tenant_membership)
  L->>A: resolveCapabilities(tenant, project)
  L->>A: resolvePermissions(tenantRole, projectRole)
  L-->>B: shell with rail from capabilities; page from use-case(ctx)
  Note over L,D: every use-case query runs in a tx with SET LOCAL app.tenant_id/app.project_id
```

## 5. Defense in depth (summary; details in SECURITY.md)

| Layer | Control |
|---|---|
| Identity | authenticated session, MFA policy per tenant role |
| Context | URL-derived, membership-verified, immutable per request |
| Application authz | `requirePermission` + resource policies in every use-case |
| Capability | `requireCapability` in every server action, handler, job |
| Repository | tenant/project predicates on every query |
| Database | RLS on every tenant-owned table; app role cannot bypass; composite FKs |
| Jobs | payload carries tenant/project; worker sets RLS context; job cannot run without it |
| Storage | tenant/project key prefixes; presigned URLs issued only after authz |
| Vector | chunk rows carry tenant/project and RLS; queries filter by project |
| Portal | separate DB role, separate schema, separate context type |
| Audit | every role change, PII read/export, publication and capability toggle recorded |

## 6. Privilege escalation prevention

- Only `OWNER`/`ADMIN` with `roles.assign` may change roles; no one can grant a role above their
  own (OWNER > ADMIN > MEMBER; an ADMIN cannot grant OWNER; a COORDINATOR cannot grant
  COORDINATOR to self on other projects; an ADMIN cannot grant themself project data access
  without an audited membership change).
- The last owner cannot be demoted or removed; ownership transfer is a two-step, audited action.
- Invitations are constrained by the tenant's allowed email domains; external invitations require
  admin approval (prototype Security tab).
- Project capability overrides can only **restrict** (ADR-002). Writes attempting to enable a
  capability the tenant does not have are rejected server-side and audited.
- Server actions accept `strict()` zod schemas: unknown fields (e.g. `role`, `tenant_id`) are
  rejected, preventing mass assignment.
- Session tenant/project claims and identity-provider organisation roles are never used for
  authorization; only the URL + DB memberships (ADR-010).
- Portal users cannot obtain an internal session: `ClientPortalGrant` and `TenantMembership` are
  resolved by different loaders and different DB roles.
- Rate limiting and lockout on auth endpoints; MFA required for owner/admin/coordinator roles per
  the prototype's security settings.

## 7. Tests this model must pass (defined in TESTING_STRATEGY.md)

- Tenant A cannot read or mutate Tenant B via UI routes, server actions, route handlers, jobs,
  storage URLs, or vector search.
- Changing `project_id` in a URL or payload for a project the user is not assigned to yields
  `permission denied` and an audit entry.
- Client viewer cannot reach any internal route or read any operational table.
- A disabled capability cannot be invoked through any server entry point.
- Role changes above one's own level are rejected.
- An ADMIN without project membership cannot read parcels, surveys, PII, social, quality or
  documents of any project; an OWNER can, and every PII read is audited.
