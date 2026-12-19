import { createDatabase, createPool } from "@eia/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  attempt,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  type TwoTenantWorld,
} from "../../src/index";

/**
 * IG0-B01: the SECURITY DEFINER membership helpers are a privileged boundary. These tests assert
 * the hardening contract of migration 0004 and probe the abuse paths a reviewer would try.
 *
 * Threat model: RLS and these helpers defend against application authorization bugs, forged
 * tenant/project context and accidental cross-tenant access. They do not claim to defend against
 * arbitrary SQL executed on an already-compromised runtime connection.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;

/**
 * **Class 1 — membership predicates.** They answer one question about the caller, in `LANGUAGE
 * sql`, returning a boolean and nothing else. The strictest possible shape for a privileged
 * function: there is no row to leak, because the return type cannot carry one.
 */
const PRIVILEGED_PREDICATES = [
  "is_tenant_member",
  "is_tenant_admin",
  "is_tenant_owner",
  "has_project_membership",
  /*
   * Migration 0088. `has_project_access` used to be here, and the authoritative check it did is
   * now `resolve_project_access` — same membership read, same owner, same pinned search_path,
   * same boolean. What moved is how often a policy asks: the check ran once per row of every
   * table, 607 microseconds a call on the staging host, which is what made a campaign's answers
   * uncountable before `statement_timeout`. It now runs on the first question a transaction asks
   * about a project and records the answer in a transaction-local setting; `has_project_access`
   * is the invoker-rights wrapper that reads it, and is asserted separately below.
   */
  "resolve_project_access",
  "can_administer_project",
  "shares_tenant_with",
  "tenant_has_no_members",
  /*
   * ADR-043: *may the person this transaction is acting as capture this questionnaire version, in
   * this operation, right now?* It belongs in this class and not in a looser one — four uuids in,
   * one boolean out, in `LANGUAGE sql`, with the acting user read from the transaction setting
   * rather than taken as a parameter. A policy that calls it learns nothing but yes or no.
   */
  "has_capture_authorization",
] as const;

/**
 * **Class 2 — the background worker's job boundary (Slice 4).**
 *
 * A worker process has no session and no membership, so it cannot select a queue under RLS; and it
 * must not hold `BYPASSRLS`, which would trade a tenancy guarantee for a scheduling convenience.
 * These two functions are the narrow alternative, and they cannot be boolean: claiming work means
 * returning *which* work.
 *
 * What still holds, and is asserted below: fixed `search_path` without `public`, every object
 * schema-qualified, no dynamic SQL, `EXECUTE` revoked from PUBLIC, and — the rule that matters
 * most here — **every returned column is a uuid or a count**. No answer text, no category, no
 * response content crosses this boundary; the worker takes the identifiers and then does all of
 * its real reading inside an ordinary RLS transaction as the user who started the run.
 */
const PRIVILEGED_JOB_HELPERS = [
  "claim_classification",
  "release_stale_classifications",
  // ADR-033: the same boundary, for the document extraction queue. `claim_document_extraction`
  // returns four uuids — version, tenant, project, uploader — and no file, no key and no text.
  "claim_document_extraction",
  "release_stale_document_extractions",
  // ADR-035: and again for the AI review queue. `claim_document_review` returns four uuids — run,
  // tenant, project, initiator — and no lens text, no passage and no candidate.
  "claim_document_review",
  "release_stale_document_reviews",
] as const;

/**
 * **Class 3 — a bounded question with more than two answers (ADR-041).**
 *
 * `socialization_delivery_conflict` exists because a row-level policy doing its job produced the
 * wrong *answer*: an invitation reassigned while a phone was offline is correctly hidden from the
 * technician who captured a delivery against it, and "not found" is indistinguishable from a
 * malformed command — so the device would discard a photograph of a real delivery. The protocol
 * needs *conflict*, and that is a question only something outside RLS can answer.
 *
 * It cannot be a boolean, because *why* is the answer. So the rule for this class is the same one
 * the job helpers follow, one step along: the return type must be a **closed vocabulary**. An
 * enum with six labels is a place where a row's own words cannot be put; `text` would not be.
 */
const PRIVILEGED_BOUNDED_ANSWERS = [
  { name: "socialization_delivery_conflict", type: "app.socialization_delivery_block" },
] as const;

/**
 * **Class 4 — counting without reading (migration 0059).**
 *
 * `field.read` and `field.responses.read` are different grants, and the row policies enforce the
 * difference. Counting over those rows therefore produced **zeros** for a role that may see the
 * workflow and not the answers — a plausible, entirely false tabulation on a coordinator's screen
 * (TD-045). Denying the whole surface would have contradicted what the role is for, so the counts
 * moved behind these two.
 *
 * They cannot be boolean, and they are not claiming work, so they are their own class. The rule is
 * the one class 2 follows: **every returned column is a uuid or an integer**. There is no text
 * column, which is what makes "no answer can cross this boundary" a fact about the type rather
 * than a promise about the body — and the access check lives *inside* them, because `eia_policy`
 * carries BYPASSRLS.
 */
const PRIVILEGED_COUNTERS = [
  {
    name: "field_campaign_counts",
    columns: [
      "campaign_id",
      "pending",
      "in_progress",
      "completed",
      "cancelled",
      "submitted",
      "corrections_open",
    ],
  },
  {
    name: "field_technician_workload",
    columns: ["assignee_user_id", "pending", "in_progress", "completed"],
  },
  /*
   * The same class, one surface along (migration 0062). Colouring the Parcel Explorer by field
   * progress is an ordinary aggregate over the same rows, so a `GIS_SPECIALIST` would have been
   * shown a corridor of parcels painted *sin asignar* — the class-4 defect repeated in colour,
   * where it is harder to doubt.
   */
  {
    name: "field_parcel_progress",
    columns: ["parcel_id", "assigned", "submitted", "corrections_open"],
  },
] as const;

/**
 * **Class 5 — a privileged invariant trigger (ADR-043).**
 *
 * `capture_authorization_subject_consistent` checks that the denormalised `subject_user_id` really
 * is the user behind the `project_membership` named beside it, and that the membership is this
 * project's. It is privileged because the membership rows it must read may legitimately be
 * invisible to the caller, and a check that failed closed on *visibility* would refuse correct
 * grants while letting nothing extra through.
 *
 * It returns `trigger`, so it is not a predicate; the rule for this class is that it **returns no
 * data at all** — it either lets the insert stand or raises. There is nowhere in a trigger's
 * return for a row's words, which is what makes that a fact about the type.
 */
const PRIVILEGED_INVARIANT_TRIGGERS = ["capture_authorization_subject_consistent"] as const;

const PRIVILEGED = [
  ...PRIVILEGED_PREDICATES,
  ...PRIVILEGED_JOB_HELPERS,
  ...PRIVILEGED_BOUNDED_ANSWERS.map((f) => f.name),
  ...PRIVILEGED_COUNTERS.map((f) => f.name),
  ...PRIVILEGED_INVARIANT_TRIGGERS,
] as const;

/** A login role with no grants at all: stands in for "any role that only has PUBLIC". */
const PROBE_ROLE = "eia_probe_public";
const PROBE_PASSWORD = "probe-only-no-grants-0123456789";
let probeUrl: string;

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  const url = new URL(db.info.migratorUrl);
  const databaseName = url.pathname.slice(1);
  // Test-only role with no grants whatsoever: whatever it can do, PUBLIC can do.
  // Values are constants defined above, never external input.
  await dropProbeRole();
  await db.migrator.execute(
    sql.raw(`create role ${PROBE_ROLE} login password '${PROBE_PASSWORD}'`),
  );
  await db.migrator.execute(
    sql.raw(`grant connect on database "${databaseName}" to ${PROBE_ROLE}`),
  );
  url.username = PROBE_ROLE;
  url.password = PROBE_PASSWORD;
  probeUrl = url.toString();
});

afterAll(async () => {
  await dropProbeRole();
  await db.close();
});

/** DROP ROLE fails while the role still holds granted privileges, so drop those first. */
async function dropProbeRole(): Promise<void> {
  await db.migrator.execute(
    sql.raw(`do $$ begin
      if exists (select 1 from pg_roles where rolname = '${PROBE_ROLE}') then
        execute 'drop owned by ${PROBE_ROLE}';
        execute 'drop role ${PROBE_ROLE}';
      end if;
    end $$`),
  );
}

describe("hardening contract of the privileged helpers", () => {
  it("every SECURITY DEFINER function is owned by the dedicated NOLOGIN role", async () => {
    const result = await db.migrator.execute(sql`
      select p.proname as name, pg_get_userbyid(p.proowner) as owner, r.rolcanlogin as owner_can_login
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      join pg_roles r on r.oid = p.proowner
      where n.nspname in ('app', 'audit') and p.prosecdef
      order by p.proname
    `);
    const rows = result.rows as Array<{ name: string; owner: string; owner_can_login: boolean }>;
    expect(rows.map((r) => r.name)).toEqual([...PRIVILEGED].sort());
    for (const row of rows) {
      expect(row.owner, row.name).toBe("eia_policy");
      expect(row.owner_can_login, row.name).toBe(false);
    }
  });

  it("every function pins a secure search_path with pg_catalog first and pg_temp last", async () => {
    const result = await db.migrator.execute(sql`
      select p.proname as name, p.prosecdef as secdef, array_to_string(p.proconfig, ',') as cfg
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('app', 'audit') order by p.proname
    `);
    const rows = result.rows as Array<{ name: string; secdef: boolean; cfg: string | null }>;
    expect(rows.length).toBeGreaterThanOrEqual(13);
    for (const row of rows) {
      expect(row.cfg, `${row.name} must pin search_path`).toBeTruthy();
      const value = row.cfg!.replace("search_path=", "");
      const entries = value.split(",").map((s) => s.trim());
      expect(entries[0], `${row.name} first entry`).toBe("pg_catalog");
      expect(entries[entries.length - 1], `${row.name} last entry`).toBe("pg_temp");
      // only trusted, migrator-owned schemas may appear
      for (const entry of entries) expect(["pg_catalog", "app", "pg_temp"]).toContain(entry);
      expect(entries).not.toContain("public");
    }
  });

  it("PUBLIC cannot execute any helper; only the runtime group role is granted", async () => {
    const result = await db.migrator.execute(sql`
      select p.proname as name, coalesce(p.proacl::text, 'DEFAULT') as acl
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('app', 'audit') order by p.proname
    `);
    for (const row of result.rows as Array<{ name: string; acl: string }>) {
      // an ACL entry starting with "=" is the PUBLIC grant
      expect(row.acl, `${row.name} must not grant PUBLIC`).not.toMatch(/(^|,)=/);
      expect(row.acl, `${row.name} must not be DEFAULT (world-executable)`).not.toBe("DEFAULT");
    }
    const privileged = await db.migrator.execute(sql`
      select p.proname as name, has_function_privilege('eia_app', p.oid, 'EXECUTE') as app_exec
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.prosecdef
    `);
    for (const row of privileged.rows as Array<{ name: string; app_exec: boolean }>) {
      expect(row.app_exec, row.name).toBe(true);
    }
  });

  it("the privileged owner owns no tables, schemas or sequences and no login role inherits it", async () => {
    const owned = await db.migrator.execute(sql`
      select count(*)::int as n from (
        select 1 from pg_class c where c.relowner = (select oid from pg_roles where rolname = 'eia_policy')
        union all
        select 1 from pg_namespace where nspowner = (select oid from pg_roles where rolname = 'eia_policy')
      ) t
    `);
    expect((owned.rows[0] as { n: number }).n).toBe(0);
    const members = await db.migrator.execute(sql`
      select count(*)::int as n from pg_auth_members m
      join pg_roles grantee on grantee.oid = m.member
      where m.roleid = (select oid from pg_roles where rolname = 'eia_policy')
    `);
    expect((members.rows[0] as { n: number }).n).toBe(0);
  });

  it("every membership predicate returns a boolean and nothing else", async () => {
    const result = await db.migrator.execute(sql`
      select p.proname as name, pg_catalog.format_type(p.prorettype, null) as rettype
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.prosecdef
        and p.proname not in (${sql.join(
          [
            ...PRIVILEGED_JOB_HELPERS,
            ...PRIVILEGED_BOUNDED_ANSWERS.map((f) => f.name),
            ...PRIVILEGED_COUNTERS.map((f) => f.name),
            ...PRIVILEGED_INVARIANT_TRIGGERS,
          ].map((name) => sql`${name}`),
          sql`, `,
        )})
    `);
    expect(result.rows.length).toBe(PRIVILEGED_PREDICATES.length);
    for (const row of result.rows as Array<{ name: string; rettype: string }>) {
      expect(row.rettype, row.name).toBe("boolean");
    }
  });

  it("the invariant triggers return a trigger, so they can return no data at all", async () => {
    for (const name of PRIVILEGED_INVARIANT_TRIGGERS) {
      const rows = await db.migrator.execute<{ rettype: string }>(sql`
        select pg_catalog.format_type(p.prorettype, null) as rettype
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'app' and p.proname = ${name}
      `);
      expect(rows.rows[0]?.rettype, name).toBe("trigger");
    }
  });

  it("the bounded-answer helpers return a closed vocabulary, never text", async () => {
    for (const fn of PRIVILEGED_BOUNDED_ANSWERS) {
      const rows = await db.migrator.execute<{ rettype: string; kind: string }>(sql`
        select pg_catalog.format_type(p.prorettype, null) as rettype,
               t.typtype                                  as kind
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
          join pg_type t on t.oid = p.prorettype
         where n.nspname = 'app' and p.proname = ${fn.name}
      `);
      expect(rows.rows[0]?.rettype, fn.name).toBe(fn.type);
      // 'e' is an enum: the set of things this function can say is fixed by the type system,
      // so a future edit cannot quietly start returning a row's own words.
      expect(rows.rows[0]?.kind, fn.name).toBe("e");
    }
  });

  it("the job helpers return identifiers and counts, never content", async () => {
    // The boundary a background worker crosses. `claim_classification` returns four uuids;
    // `release_stale_classifications` returns how many claims it released. A text column here
    // would mean an answer's words could leave the tenant's RLS envelope.
    // A RETURNS TABLE function keeps its output columns in proargnames/proargmodes ('t' = table
    // column), not in a composite type, so that is what this reads.
    const claim = await db.migrator.execute(sql`
      select arg.name as column, pg_catalog.format_type(arg.type, null) as type
        from pg_proc p,
             lateral unnest(p.proargnames, p.proallargtypes, p.proargmodes)
               with ordinality as arg(name, type, mode, ord)
       where p.proname = 'claim_classification' and arg.mode = 't'
       order by arg.ord
    `);
    const columns = claim.rows as Array<{ column: string; type: string }>;
    expect(columns.map((c) => c.column)).toEqual([
      "classification_id",
      "tenant_id",
      "project_id",
      "initiated_by_user_id",
    ]);
    for (const column of columns) expect(column.type, column.column).toBe("uuid");

    // The document queue crosses the same boundary and must answer the same way: four uuids, and
    // no object key, no filename and no page of text (ADR-033).
    const extraction = await db.migrator.execute(sql`
      select arg.name as column, pg_catalog.format_type(arg.type, null) as type
        from pg_proc p,
             lateral unnest(p.proargnames, p.proallargtypes, p.proargmodes)
               with ordinality as arg(name, type, mode, ord)
       where p.proname = 'claim_document_extraction' and arg.mode = 't'
       order by arg.ord
    `);
    const extractionColumns = extraction.rows as Array<{ column: string; type: string }>;
    expect(extractionColumns.map((c) => c.column)).toEqual([
      "version_id",
      "tenant_id",
      "project_id",
      "imported_by_user_id",
    ]);
    for (const column of extractionColumns) expect(column.type, column.column).toBe("uuid");

    // The review queue crosses the same boundary and answers the same way (ADR-035).
    const review = await db.migrator.execute(sql`
      select arg.name as column, pg_catalog.format_type(arg.type, null) as type
        from pg_proc p,
             lateral unnest(p.proargnames, p.proallargtypes, p.proargmodes)
               with ordinality as arg(name, type, mode, ord)
       where p.proname = 'claim_document_review' and arg.mode = 't'
       order by arg.ord
    `);
    const reviewColumns = review.rows as Array<{ column: string; type: string }>;
    expect(reviewColumns.map((c) => c.column)).toEqual([
      "run_id",
      "tenant_id",
      "project_id",
      "initiated_by_user_id",
    ]);
    for (const column of reviewColumns) expect(column.type, column.column).toBe("uuid");

    for (const name of [
      "release_stale_classifications",
      "release_stale_document_extractions",
      "release_stale_document_reviews",
    ]) {
      const release = await db.migrator.execute(sql`
        select pg_catalog.format_type(p.prorettype, null) as rettype
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'app' and p.proname = ${name}
      `);
      expect((release.rows[0] as { rettype: string }).rettype, name).toBe("integer");
    }
  });

  it("the counters return identifiers and integers, never content", async () => {
    // The guarantee is the return type, not the body: a text column here would be a place an
    // answer, a parcel code or a technician's note could be put by a later edit, and nobody would
    // notice until it was on a screen.
    for (const fn of PRIVILEGED_COUNTERS) {
      const result = await db.migrator.execute(sql`
        select arg.name as column, pg_catalog.format_type(arg.type, null) as type
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace,
               lateral unnest(p.proargnames, p.proallargtypes, p.proargmodes)
                 with ordinality as arg(name, type, mode, ord)
         where n.nspname = 'app' and p.proname = ${fn.name} and arg.mode = 't'
         order by arg.ord
      `);
      const columns = result.rows as Array<{ column: string; type: string }>;
      expect(
        columns.map((c) => c.column),
        fn.name,
      ).toEqual([...fn.columns]);
      for (const column of columns) {
        expect(["uuid", "integer"], `${fn.name}.${column.column}`).toContain(column.type);
      }
    }
  });

  /*
   * The checks that make BYPASSRLS survivable, run as `eia_app` — the real runtime role — in a
   * real transaction context. Preparing fixtures with the migrator is fine; making the *protected*
   * call with it would hide exactly the failure these assert.
   *
   * Every one of them must **raise**. A privileged counter that answered a refusal with an empty
   * result would be reproducing the defect it was written to fix, one layer down: the read model
   * coalesces a missing row to zero.
   */
  const callCounters = async (
    settings: Record<string, string>,
    tenant: string,
    project: string,
  ) => {
    const errors: string[] = [];
    for (const fn of [
      "field_campaign_counts",
      "field_technician_workload",
      "field_parcel_progress",
    ]) {
      const error = await attempt(
        db.runtime.transaction(async (tx) => {
          for (const [key, value] of Object.entries(settings)) {
            await tx.execute(sql`select set_config(${key}, ${value}, true)`);
          }
          await tx.execute(
            sql`select * from ${sql.raw(`app.${fn}`)}(${tenant}::uuid, ${project}::uuid)`,
          );
        }),
      );
      errors.push(error ?? "NO ERROR");
    }
    return errors;
  };

  it("a counter refuses a caller with no access to the project", async () => {
    // Tenant B's owner is a real user with real memberships — just not here.
    for (const error of await callCounters(
      {
        "app.user_id": w.ownerB.id,
        "app.tenant_id": w.tenantA.id,
        "app.project_id": w.projectX.id,
        "app.field_read_access": "on",
      },
      w.tenantA.id,
      w.projectX.id,
    )) {
      expect(error).toMatch(/require access to the project/i);
    }
  });

  it("a counter refuses a member of the project who lacks field.read", async () => {
    // The contract `has_project_access` does not express. A technician belongs to the project and
    // must still not obtain its overview; without this the use-case's permission check would be
    // bypassable by calling the function directly.
    for (const error of await callCounters(
      {
        "app.user_id": w.memberA.id,
        "app.tenant_id": w.tenantA.id,
        "app.project_id": w.projectX.id,
        "app.field_read_access": "off",
      },
      w.tenantA.id,
      w.projectX.id,
    )) {
      expect(error).toMatch(/require the field\.read permission/i);
    }
  });

  it("a counter refuses a transaction with no context at all", async () => {
    for (const error of await callCounters({}, w.tenantA.id, w.projectX.id)) {
      expect(error).toMatch(/require a transaction context/i);
    }
  });

  it("a counter refuses an argument that contradicts the transaction", async () => {
    // Asking about project Y while acting on project X, and about tenant B while acting on A.
    for (const error of await callCounters(
      {
        "app.user_id": w.memberA.id,
        "app.tenant_id": w.tenantA.id,
        "app.project_id": w.projectX.id,
        "app.field_read_access": "on",
      },
      w.tenantA.id,
      w.projectY.id,
    )) {
      expect(error).toMatch(/not acting on/i);
    }
    for (const error of await callCounters(
      {
        "app.user_id": w.memberA.id,
        "app.tenant_id": w.tenantA.id,
        "app.project_id": w.projectX.id,
        "app.field_read_access": "on",
      },
      w.tenantB.id,
      w.projectZ.id,
    )) {
      expect(error).toMatch(/not acting on/i);
    }
  });

  it("the runtime role cannot execute the guard's reader as a way around it", async () => {
    // `app.field_read_access` is a transaction-local setting, so a caller who can set it
    // arbitrarily already holds the runtime role — the caveat IG0-B01 states. What must hold is
    // that the application never sets it without the permission, which the application tests
    // assert; here we only check the reader exists, is not privileged, and defaults to off.
    const row = await db.migrator.execute<{ secdef: boolean }>(sql`
      select p.prosecdef as secdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'app' and p.proname = 'can_read_field_workflow'
    `);
    expect(row.rows[0]?.secdef).toBe(false);
    const off = await db.runtime.transaction(async (tx) =>
      tx.execute<{ on: boolean }>(sql`select app.can_read_field_workflow() as on`),
    );
    expect(off.rows[0]?.on).toBe(false);
  });

  it("no helper body uses dynamic SQL", async () => {
    const result = await db.migrator.execute(sql`
      select p.proname as name, p.prosrc as src, l.lanname as lang
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      join pg_language l on l.oid = p.prolang
      where n.nspname = 'app' and p.prosecdef
    `);
    for (const row of result.rows as Array<{ name: string; src: string; lang: string }>) {
      // Membership predicates are plain SQL; the job helpers need control flow, so they are
      // plpgsql. Both are held to the rules that actually protect the boundary: no dynamic SQL,
      // no identifier interpolation, every relation schema-qualified.
      // Membership predicates are plain SQL. The job helpers need control flow, and so do the
      // counters: their guard must **raise**, because a privileged function that answered a
      // refusal with an empty result would be printing `0 asignadas` again (migration 0059).
      const needsControlFlow =
        (PRIVILEGED_JOB_HELPERS as ReadonlyArray<string>).includes(row.name) ||
        PRIVILEGED_COUNTERS.some((f) => f.name === row.name) ||
        // A class-5 trigger raises, which is control flow by definition.
        (PRIVILEGED_INVARIANT_TRIGGERS as ReadonlyArray<string>).includes(row.name);
      expect(row.lang, row.name).toBe(needsControlFlow ? "plpgsql" : "sql");
      // `EXECUTE` as a plpgsql statement is dynamic SQL; `FOR UPDATE ... ` is not. The job helpers
      // must not contain the former.
      expect(row.src.toLowerCase(), row.name).not.toMatch(
        /\bexecute\s+(?:'|format|quote)|format\s*\(|quote_ident/,
      );
      // every application relation reference is schema-qualified
      expect(row.src, row.name).not.toMatch(/\bfrom\s+(?!app\.)[a-z_]+\s/i);
    }
  });
});

describe("abuse paths", () => {
  it("a role with only PUBLIC privileges cannot execute the helpers or read the tables", async () => {
    const pool = createPool(probeUrl, { max: 1, applicationName: "eia-probe" });
    const probe = createDatabase(pool);
    try {
      for (const fn of ["is_tenant_member", "is_tenant_owner", "tenant_has_no_members"]) {
        const error = await attempt(
          probe.execute(sql`select ${sql.raw(`app.${fn}`)}(${w.tenantA.id}::uuid)`),
        );
        expect(error, fn).toMatch(/permission denied/i);
      }
      const projectFn = await attempt(
        probe.execute(
          sql`select app.has_project_access(${w.tenantA.id}::uuid, ${w.projectX.id}::uuid)`,
        ),
      );
      expect(projectFn).toMatch(/permission denied/i);
      const table = await attempt(probe.execute(sql`select count(*) from app.tenant`));
      expect(table).toMatch(/permission denied/i);
      const setting = await attempt(probe.execute(sql`select app.current_tenant_id()`));
      expect(setting).toMatch(/permission denied/i);
    } finally {
      await pool.end();
    }
  });

  it("the runtime role cannot become the privileged owner", async () => {
    expect(await attempt(db.runtime.execute(sql`set role eia_policy`))).toMatch(
      /permission denied/i,
    );
    expect(await attempt(db.runtime.execute(sql`set role postgres`))).toMatch(/permission denied/i);
    const membership = await db.runtime.execute(
      sql`select pg_has_role(current_user, 'eia_policy', 'MEMBER') as is_member`,
    );
    expect((membership.rows[0] as { is_member: boolean }).is_member).toBe(false);
  });

  it("the runtime role cannot create shadow objects where they would affect resolution", async () => {
    for (const schema of ["app", "audit", "public", "pg_catalog"]) {
      const priv = await db.runtime.execute(
        sql`select has_schema_privilege(${schema}, 'CREATE') as can_create`,
      );
      expect((priv.rows[0] as { can_create: boolean }).can_create, schema).toBe(false);
    }
    const create = await attempt(
      db.runtime.execute(sql`create table app.shadow_membership (x int)`),
    );
    expect(create).toMatch(/permission denied/i);
    const createPublic = await attempt(db.runtime.execute(sql`create table public.shadow (x int)`));
    expect(createPublic).toMatch(/permission denied/i);
  });

  it("a temporary table cannot shadow a relation used inside a definer function", async () => {
    // pg_temp is last in the search path AND every reference in the bodies is schema-qualified.
    // Even with a forged pg_temp.tenant_membership granting membership, the answer stays false.
    const pool = createPool(db.info.runtimeUrl, { max: 1, applicationName: "eia-shadow" });
    const single = createDatabase(pool);
    try {
      const shadowed = await single.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('app.user_id', ${w.ownerA.id}, true), set_config('app.tenant_id', ${w.tenantB.id}, true)`,
        );
        const created = await attempt(
          tx.execute(
            sql`create temporary table tenant_membership (tenant_id uuid, user_id uuid, status text, role text) on commit drop`,
          ),
        );
        if (created !== null) return { created, member: false, owner: false };
        await tx.execute(
          sql`insert into pg_temp.tenant_membership values (${w.tenantB.id}::uuid, ${w.ownerA.id}::uuid, 'active', 'OWNER')`,
        );
        const r = await tx.execute(
          sql`select app.is_tenant_member(${w.tenantB.id}::uuid) as member, app.is_tenant_owner(${w.tenantB.id}::uuid) as owner`,
        );
        return { created, ...(r.rows[0] as { member: boolean; owner: boolean }) };
      });
      expect(shadowed.member).toBe(false);
      expect(shadowed.owner).toBe(false);
    } finally {
      await pool.end();
    }
  });

  it("helpers called with arbitrary ids leak nothing across tenants", async () => {
    const probeIds = async (userId: string, ids: { tenant: string; project: string }) => {
      const pool = createPool(db.info.runtimeUrl, { max: 1, applicationName: "eia-abuse" });
      const single = createDatabase(pool);
      try {
        return await single.transaction(async (tx) => {
          await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
          const r = await tx.execute(sql`
            select app.is_tenant_member(${ids.tenant}::uuid) as member,
                   app.is_tenant_admin(${ids.tenant}::uuid) as admin,
                   app.is_tenant_owner(${ids.tenant}::uuid) as owner,
                   app.has_project_membership(${ids.tenant}::uuid, ${ids.project}::uuid) as pm,
                   app.has_project_access(${ids.tenant}::uuid, ${ids.project}::uuid) as access,
                   app.can_administer_project(${ids.tenant}::uuid, ${ids.project}::uuid) as admin_project,
                   app.tenant_has_no_members(${ids.tenant}::uuid) as empty,
                   app.shares_tenant_with(${w.ownerB.id}::uuid, ${ids.tenant}::uuid) as shares
          `);
          return r.rows[0] as Record<string, boolean>;
        });
      } finally {
        await pool.end();
      }
    };

    // Tenant A's OWNER pointing every helper at tenant B's ids: all false.
    const foreign = await probeIds(w.ownerA.id, { tenant: w.tenantB.id, project: w.projectZ.id });
    expect(Object.values(foreign).every((v) => v === false)).toBe(true);
    // `tenant_has_no_members` must not become an existence oracle for a foreign tenant that has
    // members: it answers false there, and false for an unknown id too.
    const unknown = await probeIds(w.ownerA.id, {
      tenant: "00000000-0000-4000-8000-000000000000",
      project: "00000000-0000-4000-8000-000000000001",
    });
    expect(unknown.empty).toBe(true); // unknown tenant genuinely has no members
    expect(unknown.member).toBe(false);
    expect(unknown.access).toBe(false);
    // positive control: the same helpers answer true for the caller's own tenant and project
    const own = await probeIds(w.memberA.id, { tenant: w.tenantA.id, project: w.projectX.id });
    expect(own.member).toBe(true);
    expect(own.pm).toBe(true);
    expect(own.access).toBe(true);
    expect(own.owner).toBe(false);
    expect(own.admin).toBe(false);
  });

  it("forged tenant/project settings do not widen what the helpers report", async () => {
    const pool = createPool(db.info.runtimeUrl, { max: 1, applicationName: "eia-forged" });
    const single = createDatabase(pool);
    try {
      const result = await single.transaction(async (tx) => {
        await tx.execute(sql`
          select set_config('app.user_id', ${w.memberA.id}, true),
                 set_config('app.tenant_id', ${w.tenantB.id}, true),
                 set_config('app.project_id', ${w.projectZ.id}, true)
        `);
        const r = await tx.execute(sql`
          select app.is_tenant_member(app.current_tenant_id()) as member,
                 app.has_project_access(app.current_tenant_id(), app.current_project_id()) as access,
                 (select count(*)::int from app.tenant where id = ${w.tenantB.id}) as foreign_tenants,
                 (select count(*)::int from app.project) as projects,
                 (select count(*)::int from app.tenant_membership where tenant_id = ${w.tenantB.id}) as foreign_memberships
        `);
        return r.rows[0] as {
          member: boolean;
          access: boolean;
          foreign_tenants: number;
          projects: number;
          foreign_memberships: number;
        };
      });
      // The forged tenant/project ids grant nothing: no membership, no project access, no row of
      // tenant B. (The caller still sees their OWN tenant through `is_tenant_member`, which is the
      // documented behaviour behind the tenant switcher, so only foreign rows are asserted here.)
      expect(result).toEqual({
        member: false,
        access: false,
        foreign_tenants: 0,
        projects: 0,
        foreign_memberships: 0,
      });
    } finally {
      await pool.end();
    }
  });
});

/**
 * Migration 0088 — the project-access answer is resolved once per transaction.
 *
 * Every project-scoped policy carries `app.has_project_access(tenant_id, project_id)`, so the
 * membership read ran once per row of every table: 607 microseconds a call on the staging host,
 * which made counting 2 276 survey answers take 1 571 ms against 1,2 ms with RLS off, and made a
 * finished campaign uncountable before `statement_timeout`. The authoritative check did not change
 * — it is `resolve_project_access`, asserted above with the other privileged predicates. What
 * these tests pin down is the cache in front of it: who may write it, what it is keyed by, and
 * that it cannot outlive the transaction that produced it.
 */
describe("project access is resolved once and cached inside the transaction", () => {
  const clave = (tenant: string, project: string) =>
    sql`'app.pa_' || translate(${tenant}::text || ${project}::text, '-', '')`;

  it("the wrapper decides nothing: invoker rights, pinned search_path, no PUBLIC execute", async () => {
    const row = await db.migrator.execute<{
      secdef: boolean;
      cfg: string | null;
      acl: string;
    }>(sql`
      select p.prosecdef as secdef,
             array_to_string(p.proconfig, ',') as cfg,
             coalesce(p.proacl::text, 'DEFAULT') as acl
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'app' and p.proname = 'has_project_access'
    `);
    const fn = row.rows[0]!;
    // It reads a setting and calls the privileged function; it must not carry privilege itself.
    expect(fn.secdef).toBe(false);
    expect(fn.cfg).toBe("search_path=pg_catalog, app, pg_temp");
    expect(fn.acl).not.toContain("{=X/"); // no grant to PUBLIC
    expect(fn.acl).toContain("eia_app");
  });

  it("the answer is keyed by the pair it was asked about, so one project's yes is not another's", async () => {
    const pool = createPool(db.info.runtimeUrl, { max: 1, applicationName: "eia-memo" });
    const single = createDatabase(pool);
    try {
      const result = await single.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.user_id', ${w.memberA.id}, true)`);
        const own = await tx.execute<{ access: boolean }>(
          sql`select app.has_project_access(${w.tenantA.id}::uuid, ${w.projectX.id}::uuid) as access`,
        );
        const foreign = await tx.execute<{ access: boolean }>(
          sql`select app.has_project_access(${w.tenantB.id}::uuid, ${w.projectZ.id}::uuid) as access`,
        );
        // asking again must give the same answer, now from the recorded one
        const again = await tx.execute<{ access: boolean }>(
          sql`select app.has_project_access(${w.tenantA.id}::uuid, ${w.projectX.id}::uuid) as access`,
        );
        const recorded = await tx.execute<{ own: string | null; other: string | null }>(sql`
          select current_setting(${clave(w.tenantA.id, w.projectX.id)}, true) as own,
                 current_setting(${clave(w.tenantB.id, w.projectZ.id)}, true) as other
        `);
        return {
          own: own.rows[0]!.access,
          foreign: foreign.rows[0]!.access,
          again: again.rows[0]!.access,
          recorded: recorded.rows[0]!,
        };
      });
      expect(result.own).toBe(true);
      expect(result.foreign).toBe(false);
      expect(result.again).toBe(true);
      // Each pair keeps its own answer; a denial is recorded as a denial, not as absence.
      expect(result.recorded.own).toBe("t");
      expect(result.recorded.other).toBe("f");
    } finally {
      await pool.end();
    }
  });

  it("the recorded answer does not survive the transaction that produced it", async () => {
    const pool = createPool(db.info.runtimeUrl, { max: 1, applicationName: "eia-memo-local" });
    const single = createDatabase(pool);
    try {
      await single.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.user_id', ${w.memberA.id}, true)`);
        await tx.execute(
          sql`select app.has_project_access(${w.tenantA.id}::uuid, ${w.projectX.id}::uuid)`,
        );
        const inside = await tx.execute<{ v: string | null }>(
          sql`select current_setting(${clave(w.tenantA.id, w.projectX.id)}, true) as v`,
        );
        expect(inside.rows[0]!.v).toBe("t");
      });
      // Same pooled connection, next transaction: nothing carried over.
      const after = await single.execute<{ v: string | null }>(
        sql`select current_setting(${clave(w.tenantA.id, w.projectX.id)}, true) as v`,
      );
      expect(after.rows[0]!.v == null || after.rows[0]!.v === "").toBe(true);
    } finally {
      await pool.end();
    }
  });

  it("it answers inside a read-only transaction, because every policy read depends on it", async () => {
    const pool = createPool(db.info.runtimeUrl, { max: 1, applicationName: "eia-memo-ro" });
    const single = createDatabase(pool);
    try {
      const access = await single.transaction(async (tx) => {
        await tx.execute(sql`set transaction read only`);
        await tx.execute(sql`select set_config('app.user_id', ${w.memberA.id}, true)`);
        const r = await tx.execute<{ access: boolean }>(
          sql`select app.has_project_access(${w.tenantA.id}::uuid, ${w.projectX.id}::uuid) as access`,
        );
        return r.rows[0]!.access;
      });
      expect(access).toBe(true);
    } finally {
      await pool.end();
    }
  });
});
