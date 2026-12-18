import {
  appEnvSchema,
  loadEnv,
  migratorDatabaseEnvSchema,
  runtimeDatabaseEnvSchema,
} from "@eia/contracts";
import { createDatabase, createPool, tunnelTlsOptions } from "@eia/db";
import { config as loadDotenv } from "dotenv";
import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { buildRequestContext } from "../src/tenancy/request-context";
import {
  OFFICIAL_SURVEY_CONTROLS,
  OPERATIONAL_ADDITIONS,
  OPERATIONAL_RULE_ORIGIN,
  SPLIT_FIELDS,
} from "../src/field/official-survey-controls";
import {
  OFFICIAL_SURVEYS,
  buildOfficialSurveyDefinition,
  expectationMismatches,
  expectationOf,
  fingerprintOfOfficialSurvey,
  asArray,
  type Built,
  type Json,
} from "../src/field/official-survey-definition";
import {
  applyOfficialSurveyImport,
  blockingSelectorFindings,
  planOfficialSurveyImport,
  type OfficialSurveyImportInstrument,
} from "../src/field/official-survey-import";

/**
 * Operator-assisted import of a consultancy's **printed** questionnaire into a `SurveyVersion`.
 *
 * `plan` reads the specification, builds the definition and prints it with a fingerprint; `apply`
 * writes it once, and only with that fingerprint. Everything that decides anything — permissions,
 * RLS, validation, the publication trigger — stays in the use-cases a coordinator's browser calls
 * (ADR-037): this file maps printed labels onto the eight question types and nothing else.
 *
 * ## What it refuses to do
 *
 * - **Invent.** A unit the sheet does not print, a cardinality it does not declare, a UTM zone it
 *   does not name, a currency, a calculation, a skip rule: each is an error here, not a default.
 *   The specification's own `ambiguity` and `implementation_note` become help text, so the
 *   contradiction a technician will meet on paper is the one the screen shows.
 * - **Load the example's answers.** The delivered sheets are completed and signed. The
 *   specification carries labels only (`handwritten_answers_transcribed: false`), and this importer
 *   reads no `default_value` into a question.
 * - **Make a field required** because it would be tidier. `required_in_source` is null on every
 *   field of these three sheets, so every question is optional and empty, zero, "NO" and
 *   unanswered stay four different things.
 * - **Represent a drawing or a signature as a question.** A sketch area and a signature area are
 *   not answers; they are reported as graphic evidence, and the product's answer to them is a
 *   photograph of the visit (ADR-032) — never a typed name, which is not a signature.
 * - **Truncate.** A composed heading or help text over the engine's limit fails the import.
 *
 * ## The three, in one run
 *
 * `--document all` covers the three delivered instruments in the delivery's order, because that is
 * what a project needs: three published versions, one each, and nothing else in the selector a
 * campaign picks from. One run is approved by one fingerprint over all three, and it reads the
 * selector back afterwards and names anything in it that is not one of them — another template, a
 * second published version, a draft left open. `apply` fails if that list is not empty, so "the
 * three were written" and "the three are what is there" are not allowed to differ silently.
 *
 * The translation itself lives in `official-survey-definition.ts`, which touches no database, and
 * the count each instrument must come to is declared there (`OFFICIAL_SURVEYS`) and checked here
 * before anything is written.
 *
 *   pnpm --filter @eia/application survey:import-official plan \
 *     --spec ./tres-plantillas.json --document all \
 *     --tenant vision-ambiental --project bramadora-la-alegria \
 *     --actor someone@example.org --expect-database eia_staging
 */
loadDotenv({ path: resolve(process.cwd(), "../../.env"), quiet: true });
loadDotenv({ path: resolve(process.cwd(), ".env"), quiet: true });

const mode = process.argv[2];
function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
/**
 * Una bandera sin valor, por su presencia.
 *
 * `flag` devuelve *el argumento siguiente*, así que `--new-version` escrito al final de la línea
 * —que es donde se escribe una bandera— devolvía `undefined` y el importe se comportaba como si
 * nadie la hubiera pedido. Y entonces se negaba con *«ya hay una versión publicada que difiere, y
 * una corrección es la versión siguiente»*, que describe exactamente lo que se le estaba pidiendo
 * hacer: un mensaje correcto para un estado que la propia línea de órdenes había inventado.
 */
function boolFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}
function required(name: string): string {
  const value = flag(name);
  if (value === undefined || value.trim() === "") {
    console.error(`survey:import-official: --${name} is required`);
    process.exit(2);
  }
  return value.trim();
}
if (mode !== "plan" && mode !== "apply") {
  console.error(
    "survey:import-official: usage\n" +
      "  plan  --spec <file> --document <id|all> --tenant <slug> --project <slug> --actor <email> --expect-database <name>\n" +
      "  apply <same flags> --fingerprint <approval.fingerprint printed by the plan> [--new-version]",
  );
  process.exit(2);
}
const approvedFingerprint = flag("fingerprint");
if (mode === "apply" && (approvedFingerprint === undefined || approvedFingerprint.length !== 64)) {
  console.error(
    "survey:import-official: apply needs the approval fingerprint printed by a plan read\n" +
      "against this same project. The delivery fingerprint is not it: it names the three\n" +
      "definitions and nothing about where they would be written.",
  );
  process.exit(2);
}

const app = loadEnv("app", appEnvSchema);
if (app.APP_ENV === "production") {
  console.error("survey:import-official: not in production");
  process.exit(1);
}

/* ---------------------------------------------------------------------------------------------
 * the connection
 * ------------------------------------------------------------------------------------------ */

const specPath = required("spec");
const documentArgument = required("document");
const tenantSlug = required("tenant");
const projectSlug = required("project");
const actorEmail = required("actor");
const expectedDatabase = required("expect-database");

const spec = JSON.parse(readFileSync(resolve(process.cwd(), specPath), "utf8")) as Json;

/**
 * Which documents this run covers, in the **delivery's** order.
 *
 * `--document all` is the ordinary case: a consultancy delivers three instruments for one road and
 * the project needs all three, each with exactly one published version and nothing else beside
 * them. Running the command three times could leave the second refused and the third never
 * attempted, and an operator reading three separate reports has to hold the whole selector in their
 * head to notice. One run reads the project once at the end and says what is in it.
 *
 * The order is `OFFICIAL_SURVEYS`', which is the delivery's and is not alphabetical.
 */
const documentIds =
  documentArgument === "all"
    ? OFFICIAL_SURVEYS.map((survey) => survey.documentId)
    : [documentArgument];

interface Planned {
  readonly built: Built;
  readonly document: Json;
  readonly fingerprint: string;
  readonly mismatches: ReadonlyArray<string>;
}

const planned: Planned[] = documentIds.map((id) => {
  const document = asArray(spec["documents"]).find((d) => String(d["id"]) === id);
  if (document === undefined) {
    console.error(`survey:import-official: the specification has no document "${id}"`);
    process.exit(1);
  }
  const built = buildOfficialSurveyDefinition(document);
  return {
    built,
    document,
    fingerprint: fingerprintOfOfficialSurvey(built),
    mismatches: expectationMismatches(built),
  };
});

const database = loadEnv("database", runtimeDatabaseEnvSchema);
const migrator = loadEnv("migrator", migratorDatabaseEnvSchema);
const tlsServername = flag("tls-servername");
const tlsCaPath = flag("tls-ca");
function connect(connectionString: string, applicationName: string, max: number) {
  if (!tlsServername) return createPool(connectionString, { max, applicationName });
  const url = new URL(connectionString);
  url.searchParams.delete("sslmode");
  return createPool(url.toString(), {
    max,
    applicationName,
    statementTimeoutMs: null,
    ssl: tunnelTlsOptions(tlsServername, tlsCaPath),
  });
}
const pool = connect(database.DATABASE_URL, "eia-survey-import", 2);
const db = createDatabase(pool);
const lookupPool = connect(migrator.DATABASE_MIGRATOR_URL, "eia-survey-import-lookup", 1);
const lookup = createDatabase(lookupPool);

async function assertExpectedDatabase(): Promise<void> {
  const row = (await lookup.execute<{ db: string }>(sql`select current_database() as db`))
    .rows[0] as { db: string } | undefined;
  if (row === undefined) throw new Error("could not identify the database");
  if (row.db !== expectedDatabase) {
    throw new Error(`refusing: connected to database ${row.db}, expected ${expectedDatabase}`);
  }
  if (/prod/i.test(row.db)) throw new Error(`refusing: database ${row.db} looks like production`);
  const runtime = (
    await db.execute<{ usr: string; bypass: boolean }>(
      sql`select current_user as usr,
                 (select rolbypassrls from pg_roles where rolname = current_user) as bypass`,
    )
  ).rows[0] as { usr: string; bypass: boolean } | undefined;
  if (runtime === undefined) throw new Error("could not identify the runtime connection");
  if (runtime.bypass === true) {
    throw new Error(`refusing: the runtime role ${runtime.usr} can bypass row level security`);
  }
  console.error(
    `survey:import-official: database ${row.db} · runtime role ${runtime.usr} (no bypassrls)`,
  );
}

function reportOf(
  plan: Planned,
  instrument: OfficialSurveyImportInstrument,
): Record<string, unknown> {
  const { built, document, fingerprint, mismatches } = plan;
  return {
    document: built.documentId,
    questionnaire: { key: built.templateKey, name: built.name },
    counts: {
      questions: built.questions.length,
      declaredInSpec: document["field_inventory_count"] ?? null,
      declaredScalar: document["scalar_field_inventory_count"] ?? null,
      graphicEvidence: built.graphicEvidence.length,
      byType: built.questions.reduce<Record<string, number>>((acc, q) => {
        acc[q.type] = (acc[q.type] ?? 0) + 1;
        return acc;
      }, {}),
      personal: built.questions.filter((q) => q.sensitivity !== "NON_PERSONAL").length,
      requiredBySource: 0,
      requiredForOperation: built.questions.filter((q) => q.required).length,
      countsAsEvaluation: built.questions.filter((q) => q.countsAsEvaluation).length,
    },
    /*
     * What this instrument was declared to come to, and whether it did (`OFFICIAL_SURVEYS`).
     *
     * The specification is never committed, so this is the only thing standing between a change to
     * the engine and a question count that moves without anybody noticing.
     */
    expectation: {
      declared: expectationOf(built.documentId) ?? null,
      mismatches,
    },
    operationalRules: {
      origin: OPERATIONAL_RULE_ORIGIN,
      required: built.questions
        .filter((q) => q.required)
        .map((q) => ({ code: q.code, section: q.section, prompt: q.prompt })),
      evaluationSet: built.questions.filter((q) => q.countsAsEvaluation).map((q) => q.code),
      added: (OPERATIONAL_ADDITIONS[built.documentId] ?? []).map((a) => ({
        code: a.question.code,
        before: a.before,
        because: a.question.because,
      })),
      split: Object.entries(SPLIT_FIELDS[built.documentId] ?? {}).map(([printed, into]) => ({
        printed,
        into: into.map((q) => q.code),
      })),
    },
    sections: [...new Set(built.questions.map((q) => q.section))],
    controls: built.questions
      .filter((q) => q.constraints !== null || q.appliesWhen !== null || q.catalog !== null)
      .map((q) => ({
        code: q.code,
        prompt: q.prompt,
        type: q.type,
        constraints: q.constraints,
        appliesWhen: q.appliesWhen,
        catalog: q.catalog,
        basis: (OFFICIAL_SURVEY_CONTROLS[built.documentId] ?? {})[q.code]?.basis ?? null,
        because: (OFFICIAL_SURVEY_CONTROLS[built.documentId] ?? {})[q.code]?.because ?? null,
      })),
    pendingDecisions: Object.entries(OFFICIAL_SURVEY_CONTROLS[built.documentId] ?? {})
      .filter(([, controls]) => controls.basis === "pending")
      .map(([code, controls]) => ({ code, because: controls.because })),
    graphicEvidence: built.graphicEvidence,
    staticTextsNotRepresentable: built.staticTexts,
    headingFallbacks: built.headingFallbacks,
    notesThatDidNotFitTheHelp: built.droppedNotes,
    inProject: instrument.inProject,
    outcome: instrument.outcome,
    applied: instrument.applied,
    reason: instrument.reason,
    versionId: instrument.versionId,
    publishedAs: instrument.publishedAs,
    fingerprint,
  };
}

try {
  await assertExpectedDatabase();

  const user = await lookup.execute(
    sql`select id, email from app."user" where email = ${actorEmail}`,
  );
  const found = user.rows[0] as { id: string; email: string } | undefined;
  if (!found) throw new Error(`no application user with address ${actorEmail}`);
  const ctx = await buildRequestContext(db, {
    sessionUser: { subject: found.id, email: found.email, name: null, emailVerified: true },
    tenantSlug,
    projectSlug,
  });

  /*
   * The decision is the use-case's (ADR-048).
   *
   * What is already published here, whether this definition is the same one, whether a correction
   * needs the next version, and what the selector holds afterwards are answered in
   * `@eia/application` — so this command and *Preparar proyecto › Formularios* cannot disagree
   * about whether a project already asks a questionnaire. What stays here is what only a command
   * needs: the database guard, the actor lookup, and the deep per-instrument diagnostics, which are
   * rebuilt from the specification without touching the database.
   */
  const request = {
    specification: spec as Json,
    documents: documentArgument === "all" ? ("all" as const) : [documentArgument],
  };
  const result =
    mode === "plan"
      ? await planOfficialSurveyImport(db, ctx, request)
      : await applyOfficialSurveyImport(db, ctx, {
          ...request,
          approvedFingerprint: approvedFingerprint ?? "",
          newVersion: boolFlag("new-version"),
        });

  const reports = result.instruments.map((instrument) => {
    const plan = planned.find((p) => p.built.documentId === instrument.documentId);
    if (plan === undefined) throw new Error(`no plan for ${instrument.documentId}`);
    return reportOf(plan, instrument);
  });
  const findings = result.selector.findings;
  const selector = result.selector;

  console.log(
    JSON.stringify(
      {
        mode,
        /* The delivery's own fingerprint; it names the definitions and no project. */
        runFingerprint: result.runFingerprint,
        /*
         * The one action this plan offers and the approval that binds it — the project, the
         * delivery, the action and the state it was read against. `null` means nothing is on
         * offer: an open draft is in the way, or the delivery is already published here.
         */
        approval: result.approval,
        instruments: reports,
        selectorAfterwards: selector,
      },
      null,
      2,
    ),
  );
  if (mode === "plan") {
    for (const plan of planned) {
      console.log(
        JSON.stringify(
          { document: plan.built.documentId, questions: plan.built.questions },
          null,
          2,
        ),
      );
    }
  }
  const correction = result.instruments.some(
    (instrument) => instrument.publishedAs !== null && instrument.publishedAs !== "v1",
  );
  const blocking = blockingSelectorFindings(findings, {
    covered: new Set(planned.map((p) => p.built.templateKey)),
    correction,
  });
  if (mode === "apply" && blocking.length !== findings.length) {
    console.error(
      "survey:import-official: informado, no bloqueante — " +
        findings
          .filter((finding) => !blocking.includes(finding))
          .map((finding) => `${finding.code}=${finding.templateKey}`)
          .join(" · "),
    );
  }
  if (mode === "apply" && blocking.length > 0) {
    throw new Error(
      "the three instruments were written, but the selector is not yet exactly those three: " +
        blocking
          .map((finding) =>
            Object.entries(finding)
              .map(
                ([key, value]) =>
                  `${key}=${Array.isArray(value) ? value.join(",") : String(value)}`,
              )
              .join(" "),
          )
          .join(" · "),
    );
  }
} catch (error) {
  console.error(
    `survey:import-official: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
} finally {
  await pool.end();
  await lookupPool.end();
}
