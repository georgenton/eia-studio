# ADR-043 — An authorization is a row about one person and one operation

- Status: Accepted
- Date: 11 December 2026
- Related: migration 0066 (a response may be anchored to a loose capture, with no campaign, no
  parcel and no assignment — the deliverable this ADR had to be callable for), ADR-004 (RLS and
  the privileged helper contract), ADR-015 (domain purity), ADR-018
  (offline capture is configuration), ADR-028 (the technician's device), ADR-030
  (`PROJECT_DATA_MANAGER`), ADR-031 (object storage namespaces), ADR-032 (a photograph is evidence
  of a visit), ADR-037 (writing the questionnaire is not deciding it is asked), ADR-038 (asking for
  a response to be captured again), ADR-041 (an invitation is the unit), SECURITY.md §5, §10b,
  §10e.1, TENANCY.md §3.1, §3.5, §3.6.
- Adds one project permission (`field.capture.authorized`) held by **no role**, three tables, two
  audit actions and one published SQL helper. Changes **no role's permission set**.
- Migration **0067**, applied after migration 0066. Records TD-152.

## Context

Alexys García is a *Gestor de información* (`PROJECT_DATA_MANAGER`) on a production road study. The
role is deliberately narrow (ADR-030): she loads the project's cartography and its corpus, she may
write a draft questionnaire, and she holds no `field.responses.read`, no `pii.read`, no
`quality.review`, no `social.coding.review`, no `portal.publish` and no `project.configure`. That
shape is right and this ADR does not change it.

What the study needs is narrower than the role and wider than it at once: when coordination
authorizes her for a **particular field operation**, she must be able to capture the questionnaire
herself and photograph her own visit — and go on importing cartography the rest of the time.

### What was ruled out, and why

**A general multi-role system.** The owner refused it explicitly, and the refusal is sound: a
person holding two roles means resolving permissions when they overlap, which is a decision about
`field.responses.read` and `pii.read` that nobody has taken (TD-142 records it, and it stays
recorded). A mechanism for *one authorized capture* must not be the thing that quietly settles it.

**Widening `PROJECT_DATA_MANAGER`.** One line in `PROJECT_ROLE_PERMISSIONS` would have given every
data manager, on every project of every tenant, a capture right nobody asked for. The need is one
person for a few weeks.

**A second identity.** Giving Alexys a technician account would detach the work from who did it:
the captures would be attributed to a login rather than to a person, and invariant 4's provenance
would record a technician who does not exist.

**A configuration flag.** `field.surveys.*` keys describe how an enabled module behaves
(FEATURES.md §1). *Who may capture* is not behaviour of a module; it is authorization, and a
configuration key that decided it would be a feature flag in the place a permission belongs.

## Decision

### 1. The authorization is a row, and the decisions are append-only

Three tables in `app`, created by migration 0067, because the thing being recorded has three
statements:

| Table | The statement it makes |
|---|---|
| `capture_authorization` | coordination authorized **this person**, for **this operation**, between **these two instants**, for **this reason** |
| `capture_authorization_instrument` | and for **these questionnaire versions**, named one by one |
| `capture_authorization_revocation` | and then coordination **took it back**, on this date, for this reason |

All three are append-only — `REVOKE UPDATE, DELETE, TRUNCATE` from `eia_app` **and** a BEFORE
UPDATE/DELETE trigger, the shape `specialist_review` uses (migration 0019). The `REVOKE` is the
load-bearing half and not decoration: migration 0002 set `ALTER DEFAULT PRIVILEGES IN SCHEMA app
GRANT SELECT, INSERT, UPDATE, DELETE`, so every new table in this schema arrives with full DML and
a narrower `GRANT` beside it changes nothing.

A renewal is a second grant. A change of mind is a revocation. Neither rewrites the first, because
the entire purpose of the row is to answer, later, *who allowed this, when, and until when*.

Two CHECKs carry the rest: `valid_until > valid_from`, and a reason of at least twelve characters —
the same threshold as `specialist_review_justification_present`, and for the same reason. Twelve
characters is not a quality bar; it stops "ok" from standing as the recorded reason somebody was
allowed to collect a study's data.

### 2. The subject is a **project membership**, not a user

The same choice `field_assignment.assigneeMembershipId` makes: an authorization to capture *in a
project* cannot outlive the membership that justifies it, so suspending the membership suspends the
authorization with no second write and no sweep. A tenant membership would have said *this person
works at the firm*, which is not the fact being recorded.

`subject_user_id` is denormalised beside it so a policy and the SQL helper can compare two columns
instead of running a membership subquery inside a policy that is itself evaluated on the membership
tables — the recursive shape migration 0014 already avoided. A SECURITY DEFINER BEFORE INSERT
trigger keeps the two in step: a row whose `subject_user_id` is not the membership's user would
authorize the wrong person while every foreign key still held.

### 3. An operation has two kinds, and the window is what bounds it

`num_nonnulls(operation_campaign_id, operation_label) = 1`. Exactly one, never both, never neither.

**The first kind is an existing concept: the campaign.** The product already calls a campaign an
*operativo* on screen — `field.currentOperation` reads *Operativo actual* — a parcel capture belongs
to one, and a project runs several at once, one per instrument (TD-143). No column was invented.

**The second kind has no row to point at.** Migration 0066 made `survey_instance.assignment_id`
nullable: a response may now hang from a `field_loose_capture` instead, which is an interview at an
assembly held **before the cartography arrives** — no active campaign, no parcel, no geometry, no
assignment. A `survey_instance` row now exists with no campaign reachable from it at all.

An earlier draft of this ADR made `operation_campaign_id` NOT NULL, and that was wrong in the way
that matters: it made the authorization **uncallable for precisely the capture it was requested
for**. The reasoning behind the NOT NULL — *an authorization with no operation would be a standing
capture right* — was sound, but the campaign pointer is not what does that work:

> **What prevents a standing capture right is `valid_until NOT NULL`.** The operation narrows *what*
> may be captured; the window decides *for how long*, and only the second can be left out by
> accident. It has its own test, asserting both the column's nullability and the refusal.

So the second kind is a **jornada the coordinator names**, in words — a label and not a foreign key,
for migration 0066's own reason: a road written by hand does not make a real road appear. Minting a
`survey_campaign` row to hold the pointer would be the same mistake as minting a parcel, and worse
than cosmetic: it would appear in campaign progress, in the one-active-campaign-per-instrument
trigger and in tabulation as an operation nobody opened.

In the domain the two kinds are a **discriminated union**, so *exactly one* is unrepresentable
otherwise rather than enforced by a check somebody could forget; the CHECK says the same thing in
the database's vocabulary. A `''` label would satisfy `num_nonnulls` and name an operation in form
only, so a second CHECK bounds it (4…120 characters) and the domain refuses it in words.

**A socialization event is deliberately not an operation here, in either kind.** Being charged with
an assembly is a different fact, recorded on `socialization_invitation` (ADR-041), and it neither
needs nor implies authorization to capture anybody's questionnaire. A jornada label may well
*describe* an assembly; the two remain different rows, the surface says so in words
(`assemblyNote`), and the owner asked for that distinction to survive.

The owner also asked that the assembly charge stay independent of **candidacy for ordinary parcel
assignments**. It does, and not by convention: `listEligibleTechnicians` selects
`pm.role = 'FIELD_TECHNICIAN'`, an authorization writes no membership and changes no role, and two
tests assert the authorized person is absent from that list — one against the read model, one
against the predicate in SQL.

### 4. The instruments are an allowlist, never a wildcard

`capture_authorization_instrument` names a template **and** a version, one row each.

There is no "every questionnaire of this project", because that would be a different authorization
from the one coordination gave, and a version published next month would join it silently. A
campaign names exactly one version today, so the list usually holds one row; it is a list anyway,
so that the narrowing is **stated** rather than inherited from whatever the operation later points
at.

Only a `PUBLISHED` version may be named. A draft is not something a household may be asked
(ADR-037), so authorizing somebody to capture one would authorize a capture that cannot
legitimately happen.

### 5. One new permission key, held by no role

`field.capture.authorized`, project-scoped.

It reaches a `RequestContext` only when a live authorization row names the caller, the operation and
the version. **No role holds it**, `PERMISSIONS_HELD_BY_NO_ROLE` names it, and a unit test walks
every tenant and project role and fails if any of them picks it up. That test is the owner's
instruction — *«No alteres por defecto los permisos de todos los gestores»* — expressed as an
assertion rather than as a comment.

It is a key at all, rather than a boolean passed around, because the authorization has to be
expressible in the one vocabulary `requirePermission` reads.

#### What it authorizes, and how `media.upload` was kept from widening

`CAPTURE_AUTHORIZATION_GRANTS` is an enumeration, so what is **absent** is checkable rather than
merely intended:

```
field.capture.own   start a visit, save a draft, submit a response — own assignments only
field.media.own     declare a photograph of one's own visit — `field-media` namespace only
```

`media.upload` gates **two** storage namespaces: `field-media` (ADR-032) and
`socialization-evidence` (ADR-041). Granting "the permission" would therefore have turned an
authorization to capture a questionnaire into a right to file evidence of a convocation — a
different operation, decided by a different person. So the authorization names the **namespace**,
not the permission: `CAPTURE_AUTHORIZATION_NAMESPACES` is the single literal `["field-media"]`,
typed as that literal rather than as `StorageNamespace` so that adding a namespace to the product
does not silently add it here, and a test asserts `socialization-evidence` and `documents` are
absent.

Nothing in the authorization touches `field.responses.read`. The row-level policies of
SECURITY.md §10b apply underneath exactly as before, and an integration test plants another
technician's assignment, visit and media and asserts the authorized person — with the helper
returning **true** — still counts zero of each.

### 6. The rule exists twice, and a test asserts the two agree

`decideCaptureAuthorization` in `@eia/domain` is pure: rows and an instant in, a decision out, no
database and no clock of its own (ADR-015). The refusal is **named** —
`none_granted · not_this_person · not_this_operation · instrument_not_allowed · not_yet_valid ·
expired · revoked · membership_inactive` — because *vencida* and *la ficha no está en la lista* lead
to two different actions and only one of them is granting again.

The same arithmetic exists in SQL, because a policy cannot call TypeScript. That duplication is
deliberate and is the kind that goes wrong silently, so an integration test asks both and compares.

### 7. The published helper (a contract other migrations call)

```sql
app.has_capture_authorization(p_tenant uuid, p_project uuid, p_campaign uuid,
                              p_survey_version uuid) RETURNS boolean
```

Four identifiers in, one boolean out. **`p_campaign` is nullable and NULL is not a wildcard**: a
loose capture has no campaign to pass, so NULL means *the operation with no campaign* and matches
only an authorization of the jornada kind. Both directions are asserted as negative controls — a
campaign authorization asked with NULL is false, and a jornada authorization asked with a campaign
is false — because the obvious implementation (`IS NOT DISTINCT FROM`, or treating a NULL argument
as "any") passes every other test and turns one operation's authorization into the standing right
this design refuses. The function is deliberately **not STRICT**, so a NULL argument reaches the
body as a value rather than short-circuiting the whole call to NULL.

It takes **no content** — no text, no payload, no row — and a
test asserts the signature verbatim, the `boolean` return, `SECURITY DEFINER`, the owner
`eia_policy`, the pinned `search_path = pg_catalog, app, pg_temp`, and that `PUBLIC` holds no
EXECUTE. Migration 0004's contract, followed rather than restated: the acting user is read from
`app.current_user_id()` and is not a parameter, because a caller who could name the user could name
somebody else.

It answers false in each of these ways, and each is a test: the authorization is another tenant's,
another project's, another **kind** of operation's, another campaign's or another person's; the
version is not on the allowlist; now
is before `valid_from` or at/after `valid_until`; a revocation row exists; or the project or tenant
membership behind it is no longer active.

**A revocation is immediate, and the helper never compares `revoked_at` to a clock.** `now()` is
the transaction's start time, so a timestamp comparison would have read a revocation committed
during an open capture as "in the future" and let the capture through — the one case where this
mechanism matters most and would have worked least. It asks whether a revocation *exists*. The
integration test opens a transaction as the subject, gets **true**, commits a revocation from
another connection, and asserts the very next statement in the still-open transaction gets
**false**.

### 8. Rows, and who may see or write them

The select predicate is `field_assignment`'s rather than `quality_finding`'s, and the difference is
the decision: an authorization names **one person and their work**, so project access alone is not
enough. *This row is mine, or I hold `field.read`* (`app.can_read_field_workflow`, migration 0059).
A `FIELD_TECHNICIAN` therefore sees their own authorization and nobody else's, exactly as they see
their own assignments; a coordinator, a data manager and a GIS specialist see the project's.

There is no `FOR ALL` policy anywhere in migration 0067. UPDATE and DELETE have no grant, no policy
**and** a trigger. The INSERT branches additionally require `app.can_read_field_workflow()` and
that the row is attributed to the caller (`granted_by_user_id = app.current_user_id()`,
`revoked_by_user_id = app.current_user_id()`), so a technician cannot author an authorization at all
and nobody can author one in somebody else's name.

Both child tables state the project conjunct themselves rather than delegating it to the parent.
The allowlist is where a widening would hide, and a reader of that file should not have to follow a
chain to learn which project it answers for.

### 9. Granting is `field.campaigns.manage`

Held by `COORDINATOR` alone. **No role gained a permission to make this work**: deciding that an
operation happens and what its terms are is already that key's meaning.

It is deliberately not `field.assignments.manage`, which a `SOCIAL_SPECIALIST` also holds: handing
somebody a parcel to survey and widening what somebody may do at all are different decisions, and
only the second is coordination's. It is project-scoped, so a tenant ADMIN with no project
membership cannot issue one.

Reading the project's authorizations is `field.read`; reading one's own needs nothing beyond project
access, because the policy already admits the subject's own row. **Nobody authorizes themselves** —
refused in the domain, kept off the screen by the options reader, and refused again by the insert
policy.

### 10. Audit

`field.capture_authorization.granted` and `field.capture_authorization.revoked`. The lines carry
identifiers, the operation, how many instruments were named and the window's end as a date.

**Never the reason.** A coordinator explaining why somebody was authorized naturally writes about a
person and a situation; the reason already lives on the row, attributed, permanent and under RLS,
and a second copy in a log that more people read in an export would be a second place to leak it.
The test asserts the audit row's `reason` is null and that the granted reason's words are absent
from `details`.

## Consequences

### What is deliberately not done yet

**Nothing in the capture path consults the authorization.** `submitSurveyInstance`,
`declareFieldMedia`, the Field Pack and the sync routes are untouched, and the owner's instruction
is the reason: *«Aplaza el cambio efectivo de permisos de la cuenta real hasta que Jorge confirme el
ámbito y la vigencia.»* So this wave ships the mechanism, the record and the check, and **grants
nobody anything**: no authorization row exists in any environment this repository controls, and no
seed or fixture writes one.

A mechanism nobody can observe is a mechanism nobody can check, so the operator path is a dry run
rather than a promise: `resolveCaptureAuthorization` and `hasCaptureAuthorizationInDatabase` answer
the application's question and the policy's question respectively, and *Comprobar* on the surface
reports the named refusal. A real scope and a real window can therefore be entered, read back and
confirmed before anything depends on them. TD-152 records what remains, with the removal trigger
being Jorge's confirmation.

### What this costs

The rule exists twice (§6), so the pair must be kept honest by a test rather than by discipline.

`has_capture_authorization` is a new privileged function, registered as its own class in
`security-definer.integration.test.ts` beside the membership predicates — and
`capture_authorization_subject_consistent` is registered as a fifth class, *a privileged invariant
trigger*: a SECURITY DEFINER function whose return type is `trigger`, so it returns no data at all
and either lets an insert stand or raises.

### What it does not change

ADR-030's role, ADR-037's split between authoring and publishing, ADR-038's correction workflow,
SECURITY.md §10b's door on responses, ADR-032's rules for a photograph, ADR-041's invitation, and
the 14-key capability catalogue. The surface sits under `field.surveys`, which a project already
has.
