# Staging operations — the commands nobody can run for you

> Related: `docs/DEPLOYMENT.md`, `docs/OBJECT_STORAGE.md` §7, `docs/SECURITY.md` §12a,
> ADR-031, ADR-034. Production is out of scope here and stays manual and gated
> (`DEPLOYMENT.md` §6).

This page is the exact sequence an operator runs, and what to look for afterwards. Nothing here is
a guess about what staging holds: where the answer was unknown, the procedure started by finding
out, and §0 records what it found.

## 0. What has been done, and when

| | Status | When |
|---|---|---|
| Migrations 0034 … 0047 applied to staging | **DONE** | 17 September 2026, during Wave 3 |
| Migrations **0048 … 0049** applied to staging | **DONE** — 0 new tables; 3 new columns (`survey_question.section`, `survey_question_translation.section`, `survey_version.published_by_user_id`) and 2 new CHECKs. Ledger 48 → 50 | 18 September 2026, Go-Live Wave A PR A |
| Migrations **0050 … 0051** applied to staging | **DONE** — 1 new table (`app.survey_correction`), 1 new column (`field_assignment.corrects_assignment_id`), and the first **view** this schema has ever had: `app.effective_survey_instance`, confirmed `security_invoker=true` on the real database. Ledger 50 → 52 | 18 September 2026, Go-Live Wave A PR B |
| Baseline before and after, and the table diff | **DONE** — §2 records the exact diff | same |
| `pnpm test:staging` | **DONE — 99 passed, 8 files**, including 8 new Wave 3 assertions against the real database | same |
| Object storage activated on staging | **DONE 11 Dec 2026** — Cloudflare R2 `syntavera-eia-staging`, provisioned by the owner (TD-090) | — |
| Media smoke test on staging | **DONE 11 Dec 2026** — a photograph captured on an Android handset reached the bucket and the workspace serves it back; the key carries no filename (§3a) | — |
| Document smoke test on staging | **DONE, 11 Dec 2026.** A synthetic PDF uploaded from *Documentos* became v1, the worker extracted it to 1 page and 1 passage, a corrected file became v2 with v1's passage intact, and the download returned the same bytes. The CORS rule existed but named the Coolify service hostname instead of the public one (TD-150). |

Facts about staging, recorded so the next operator does not have to rediscover them:

- PostgreSQL **17.6**, database `eia_staging`, reached through Railway's TCP proxy;
- roles present: `eia_app`, `eia_app_login`, `eia_policy`. **There is no `eia_migrator` role** —
  staging was provisioned with the platform's `postgres` superuser as the schema owner, so the
  migrator URL below is that superuser's, not a separate migration role;
- before Wave 3: **34** migrations applied. After Wave 3: **48**. After Go-Live Wave A PR A: **50**. After PR B:
  **52**, which is every entry in the journal. `pnpm test:staging` passes **109** assertions at that point —
  ten of them new, and the one worth naming is that the effective-response view runs as the *caller*: without
  `security_invoker` it would hand back rows the caller's policies refuse, and every analytic in this product
  reads it (ADR-038).

The credentials themselves are in the platform's environment configuration and are not in this
repository — only the procedure is (CLAUDE.md rule 20).

## 1. Before anything: what is staging on right now

```bash
export EIA_STAGING_MIGRATOR_URL='postgres://…'     # eia_migrator
export EIA_STAGING_RUNTIME_URL='postgres://…'      # eia_app
psql "$EIA_STAGING_MIGRATOR_URL" -c \
  "select count(*) as applied, max(created_at) as last from drizzle.__drizzle_migrations"
```

Compare `applied` with the number of entries in `packages/db/migrations/meta/_journal.json`
(`jq '.entries | length'`). A gap is the migrations below.

## 2. Applying migrations 0034 … 0043 (and 0044+ when they exist)

**Additive and forward-only**, every one: new tables, new columns, new enum values, two new
SECURITY DEFINER helpers, and one `DROP NOT NULL`. No backfill, no destructive change, no RLS
weakened (ADR-031, ADR-032, ADR-033).

```bash
# 1 · baseline, so "what changed" is answerable afterwards rather than asserted
psql "$EIA_STAGING_MIGRATOR_URL" -Atc \
  "select table_schema||'.'||table_name from information_schema.tables
    where table_schema in ('app','audit','portal') order by 1" > /tmp/staging-tables-before.txt

# 2 · apply
DATABASE_MIGRATOR_URL="$EIA_STAGING_MIGRATOR_URL" pnpm db:migrate

# 3 · baseline after, and the difference
psql "$EIA_STAGING_MIGRATOR_URL" -Atc \
  "select table_schema||'.'||table_name from information_schema.tables
    where table_schema in ('app','audit','portal') order by 1" > /tmp/staging-tables-after.txt
diff /tmp/staging-tables-before.txt /tmp/staging-tables-after.txt
```

Expected difference, and nothing else — **this is the diff the 17 September 2026 run actually
produced**, fourteen new tables and nothing removed or altered:

```
> app.survey_question_translation      Wave 2 · bilingual questionnaires (ADR-029)
> app.survey_option_translation
> app.upload_intent                    Wave 2 · object storage (ADR-031)
> app.stored_object
> app.field_media                      Wave 2 · field photographs (ADR-032)
> app.document_review_run              Wave 3 · AI document review (ADR-035)
> app.document_review_source
> app.document_review_candidate
> app.document_review_evidence
> app.document_review_decision
> app.report_template                  Wave 3 · the template library (ADR-036)
> app.report_template_version
> app.generated_document
```

Go-Live Wave A's two pairs add **no** table between them except one, and a table diff is therefore
not the right baseline for them — take a **column** and **view** baseline as well:

```
> app.survey_question.section                    PR A · questionnaire authoring (ADR-037)
> app.survey_question_translation.section
> app.survey_version.published_by_user_id
> app.field_assignment.corrects_assignment_id    PR B · corrections (ADR-038)
> app.survey_correction                          (the one new table)
> app.effective_survey_instance                  (a VIEW, not a table)
```

Wave 3's migrations also add two values to `app.storage_namespace` (`templates`, `generated`), two
SECURITY DEFINER queue helpers and their release functions, and the immutability triggers — none of
which appear in a table diff, and all of which `pnpm test:staging` asserts directly.

Then the non-destructive suite, which **reads** and rolls back every write (SECURITY.md §12a):

```bash
EIA_STAGING_MIGRATOR_URL=… EIA_STAGING_RUNTIME_URL=… pnpm test:staging
```

It fails if the environment carries the ephemeral marker — i.e. if these URLs point at a throwaway
container rather than staging. That is the guard, and it is meant to be believed.

**Do not** run `pnpm test:integration` against these URLs. It truncates (IG3-001), and it refuses
to run against anything without the marker, but the separation is the point.

## 3. Object storage (TD-090 — resolved for staging, 11 Dec 2026)

Staging has a bucket: Cloudflare R2 `syntavera-eia-staging`. It was verified **functionally**, not by
reading configuration — see §3a. A browser can now upload to it as well: TD-150 is closed and §3b records what it actually was. The variables are:

```
STORAGE_PROVIDER=s3
STORAGE_BUCKET=eia-studio-staging
STORAGE_REGION=auto                      # `auto` for Cloudflare R2
STORAGE_ENDPOINT=https://…               # omit entirely for AWS S3
STORAGE_ACCESS_KEY_ID=…
STORAGE_SECRET_ACCESS_KEY=…
```

Set them on **both** the web project and the worker service. They must name the same bucket: the
web process writes the bytes and the worker reads them, and `memory` — the only alternative — is
per process and is refused outside `local` and `test` anyway (ADR-031 §5, TD-100).

Afterwards, four things to try in staging, in order:

1. upload a PDF on *Documentos* → the row reads **En cola**;
2. wait for the worker → **Listo**, with passages and a page number;
3. *Descargar original* → the file comes back;
4. `audit.log` holds `document.version.download_issued` with the document and version, **and no
   filename**.

If step 2 does not happen, the worker's log says which: `document extraction disabled` means its
own storage variables are missing.


### 3a. What was actually verified, and how (11 Dec 2026)

Configuration being present is not the same as storage working, so this was checked by moving a
file rather than by reading variables.

A synthetic photograph was captured on an Android handset running the staging APK (código 15),
on an assignment of the trial campaign, with the device **offline** at capture time. On
reconnection the device synchronised and the on-screen line *«1 fotografía(s) todavía en el
teléfono»* disappeared — the local file is released only when the server acknowledges the row,
never when the PUT returns 200 (ADR-032).

| Checked | Result |
|---|---|
| `app.field_media` row | written, kind `parcel`, `location_outcome = captured`, `location_mocked = false` |
| `app.stored_object` row | `image/jpeg`, 27 908 bytes, namespace `field-media`, SHA-256 **computed from the bytes read back** |
| Provenance regime | `LIVE_OPERATIONAL` — a real capture on a real campaign, not a simulation |
| Key layout | `t/{tenantId}/p/{projectId}/field-media/{objectId}` — six segments, **no filename**, verified over all 22 stored objects |
| The workspace | the parcel's *Fotografías* tab lists it with type, time, location and size |
| *Abrir* | 303 → presigned R2 GET → **200**, filename supplied by `Content-Disposition` (ADR-034) |

### 3b. The browser gap, and what it actually was (TD-150, closed 11 Dec 2026)

An upload started from *Documentos* used to fail at the CORS preflight. The first reading of it was
wrong in a way worth keeping: the bucket was described as having **no** CORS rule. It had one, and
its single allowed origin was `https://vih786wuduzmldekoq3zdies.syntavera.dev` — the **Coolify
service hostname**, not the public name a browser sends. At the preflight a rule that does not match
and a rule that does not exist give the same 403, and only reading the dashboard told them apart.

The product's behaviour throughout was right: it reported `uploadTransferFailed`, **not**
`storageUnavailable`, and wrote no version row, so nothing ever pointed at a file that was not
there. React Native issues no preflight, which is why the handset path worked all along.

The fix added the public origin and changed nothing else — methods, headers, `ExposeHeaders: ETag`
and `MaxAgeSeconds: 3600` are byte-identical, no rule was removed, no wildcard was used, and the
bucket still has no custom domain and no public development URL. The previous policy is kept
privately outside the repository so it can be restored exactly.

**GET was deliberately not added.** The download is a navigation to a 303, which a browser does not
preflight; only a cross-origin `fetch()` of that link fails, and that is an artificial flow rather
than the product's. A permission widened to make a test pass is a permission nobody asked for.

| Check | Result |
|---|---|
| `OPTIONS` with `Origin: https://eia-staging.syntavera.dev` | **204**, origin echoed, `Allow-Methods: PUT`, `Allow-Headers: content-type`, `Max-Age: 3600` |
| `OPTIONS` with an unlisted origin (negative control) | **403** |
| Upload a synthetic PDF from *Documentos* | *Cargado como versión v1* |
| Extraction by the separate worker | **READY · 1 page · 1 passage**, "Texto extraído de un PDF" |
| Upload a corrected file to the same document | *Cargado como versión v2*, listed as **v2 de 2**; v1 keeps its passage |
| Stored SHA-256 of both versions | equal to the local files — and computed by the server from the bytes read back, never from what the client declared |
| Storage keys | six segments, no filename, no extension; the name kept on the row |
| *Descargar original* | 303 → presigned GET → **200**, filename only on `Content-Disposition` |
| The downloaded file | byte-identical to the original |
| Download without `documents.read` (`GIS_SPECIALIST` holds none) | **404** |
| Download with no session | **404** — the same answer, so it confirms nothing |

## 4. What must never be done here

| | |
|---|---|
| Real personal data | forbidden until the compliance review of SECURITY.md §10a passes. Staging holds synthetic, PII-free demo data |
| A public bucket | every object is private; every read is a short-lived signed URL |
| `pnpm test:integration` against staging | it truncates. Use `pnpm test:staging` |
| Exposing staging publicly | it sits behind deployment protection, and the client view is an internal session (TD-078). **Amended in Wave C (TD-120)**: exactly one hostname, `eia-field-uat.vercel.app`, is exempted so a technician's phone can sign in at all — a phone has no Vercel session and never will. The exemption removes Vercel's outer barrier and **nothing of this product's own**: Better Auth, memberships, capabilities, RLS and field assignment isolation are unchanged, and `FIELD_MOBILE_BUILDS.md` §9 proves it request by request. It is acceptable here because staging holds synthetic, PII-free data; it would not be acceptable for a deployment that held a study's real records. Disabling protection project-wide, and any bypass secret carried by the mobile bundle, stay forbidden |
| A production deploy | manual, gated, and not from here (`DEPLOYMENT.md` §6) |

## 5. Local equivalent, for rehearsal

Everything above has a local rehearsal that needs no credentials:

```bash
pnpm e2e:storage      # one MinIO, shared by the web servers and the worker
pnpm db:migrate
DEMO_USER_PASSWORD=… pnpm e2e:prepare
pnpm e2e              # includes the full upload → worker → citation → download pipeline
```

That is the same topology staging has — two processes, one bucket — which is why the pipeline test
is worth having (ADR-034 §6).

---

## 12. Staging después de Coolify (10 de diciembre de 2026)

Las secciones anteriores describen la etapa de Railway. Desde ADR-040 la base de datos es nuestra y
staging vive en el host de OVH a través de Coolify, así que el *destino* y el *procedimiento*
cambiaron. Esto es lo que son hoy, comprobado y no recordado.

### 12.1 El destino, comprobado antes de tocar nada

| | Valor | Cómo se comprobó |
|---|---|---|
| Servicio | `eia-staging` (`vih786wuduzmldekoq3zdies`), contenedores `web-…` y `worker-…` | API de Coolify |
| Aplicación | `APP_ENV=staging`, `PUBLIC_APP_URL=https://eia-staging.syntavera.dev` | `docker inspect` del contenedor web |
| Base de datos | contenedor `jdcqxkyx3v5gkd1uatrvzet7` (recurso *eia-staging-postgres-v2*), **base `eia_studio_staging_3437c386`**, PostgreSQL 17.6 | el `DATABASE_URL` del propio contenedor web, leído con la contraseña enmascarada |
| Migraciones aplicadas | **63** de 66 entradas del diario | `select count(*) from drizzle.__drizzle_migrations` |

El detalle que importa: el mismo contenedor sirve una base `eia_studio_staging` **que la aplicación
no usa**, y que está trece migraciones por detrás. Contar migraciones contra el nombre obvio habría
dado una respuesta falsa y tranquilizadora. El destino se lee del contenedor que sirve, no del
nombre del recurso.

### 12.2 El respaldo, comprobado antes de migrar

- Respaldo programado: `pg_dumpall` diario (`0 3 * * *`), 7 copias locales **y** copia a S3.
- Últimas cuatro ejecuciones: `success`. La más reciente, 10 dic 2026 08:00 UTC, 879 868 bytes.
- Además, **un volcado inmediatamente anterior a esta migración**, tomado a mano y verificado:
  `/data/coolify/backups/eia-staging-pre-0063-0065-20261210T154230Z.sql.gz`, 751 037 bytes,
  `gzip -t` correcto, 85 `CREATE TABLE` dentro.

### 12.3 El plan de recuperación

Las migraciones son hacia adelante. Revertir la **aplicación** es volver a `EIA_IMAGE` al digest
anterior y redesplegar; revertir el **esquema** es restaurar, no redesplegar
(`docs/EIA_BACKUP_RECOVERY.md`). Para estas tres en concreto, 0063 y 0064 añaden columnas
anulables y 0065 añade una función y un disparador, así que la reversión dirigida es
`DROP TRIGGER survey_campaign_one_active_per_instrument ON app.survey_campaign` y
`DROP FUNCTION app.survey_campaign_one_active_per_instrument()`; ninguna de las tres borra ni
reescribe una fila.

### 12.4 Cómo se aplican

La migración es una invocación de un solo uso de la **misma imagen**, en el host, en la red donde
el certificado del servidor coincide con el nombre que se marca, y con la credencial del migrador
en un fichero **aparte** del entorno del servicio:

```
docker run --rm --network coolify \
  --env-file /data/coolify/services/<servicio>/app.env \
  --env-file /data/coolify/services/<servicio>/migrator.env \
  -v /data/coolify/services/<servicio>/run/eia-ca:/run/eia-ca:ro \
  ghcr.io/georgenton/eia-studio@sha256:<digest> \
  node packages/db/dist/migrate.js
```

Ninguna credencial sale del host. Después se vuelve a contar el diario y se compara con
`jq '.entries | length' packages/db/migrations/meta/_journal.json`.

> **Corregido el 15 de diciembre de 2026.** Este apartado decía: *«El contenedor que sirve no lleva
> `DATABASE_MIGRATOR_URL` —el compose no se lo pasa, a propósito—»*, y leía la credencial del
> `.env` del servicio. La primera mitad es verdad del `compose.yml` y **falsa del despliegue**:
> Coolify inyecta el fichero de entorno completo del servicio en cada contenedor, no sólo las
> variables que el compose sustituye con `${...}`. Comprobado sobre los contenedores en marcha, el
> web y el worker de pruebas **sí** llevaban `DATABASE_MIGRATOR_URL`. De ahí los dos ficheros: la
> credencial vive en `migrator.env` (root, 600), que sólo lee este trabajo, y el contenedor que
> sirve recibe `app.env`. Ver TD-182.
