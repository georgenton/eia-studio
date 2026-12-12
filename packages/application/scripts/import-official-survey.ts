import {
  appEnvSchema,
  loadEnv,
  migratorDatabaseEnvSchema,
  runtimeDatabaseEnvSchema,
} from "@eia/contracts";
import { createDatabase, createPool, tunnelTlsOptions } from "@eia/db";
import { config as loadDotenv } from "dotenv";
import { sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  createSurveyDraft,
  createSurveyTemplate,
  loadSurveyAuthoring,
  publishSurveyVersion,
  saveSurveyDefinition,
} from "../src/field/authoring";
import { buildRequestContext } from "../src/tenancy/request-context";
import {
  OFFICIAL_SURVEY_CONTROLS,
  OPERATIONAL_ADDITIONS,
  OPERATIONAL_RULE_ORIGIN,
  SPLIT_FIELDS,
} from "./official-survey-controls";
import {
  OFFICIAL_SURVEYS,
  buildOfficialSurveyDefinition,
  expectationMismatches,
  expectationOf,
  fingerprintOfOfficialSurvey,
  asArray,
  type Built,
  type Json,
} from "./official-survey-definition";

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
      "  apply <same flags> --fingerprint <runFingerprint printed by the plan> [--new-version]",
  );
  process.exit(2);
}
const approvedFingerprint = flag("fingerprint");
if (mode === "apply" && (approvedFingerprint === undefined || approvedFingerprint.length !== 64)) {
  console.error("survey:import-official: apply needs the fingerprint printed by an approved plan");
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

/**
 * One approval for one operation.
 *
 * A run over three instruments is approved by one fingerprint over the three, in order, rather than
 * by three flags: an operator who had to paste three would be able to paste two and a stale one,
 * and the command would have no way to tell.
 */
const runFingerprint =
  planned.length === 1 && planned[0] !== undefined
    ? planned[0].fingerprint
    : createHash("sha256")
        .update(planned.map((p) => `${p.built.documentId}:${p.fingerprint}`).join("\n"))
        .digest("hex");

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

/** The same questionnaire, already published? Compared field by field, not by a stored hash. */
function sameDefinition(built: Built, published: Json): boolean {
  const theirs = asArray(published["questions"]);
  if (theirs.length !== built.questions.length) return false;
  return built.questions.every((mine, index) => {
    const other = theirs[index] as Json | undefined;
    if (other === undefined) return false;
    const theirOptions = asArray(other["options"]);
    return (
      other["code"] === mine.code &&
      other["type"] === mine.type &&
      other["prompt"] === mine.prompt &&
      (other["helpText"] ?? null) === mine.helpText &&
      other["required"] === mine.required &&
      (other["countsAsEvaluation"] ?? false) === mine.countsAsEvaluation &&
      other["sensitivity"] === mine.sensitivity &&
      JSON.stringify(other["constraints"] ?? null) === JSON.stringify(mine.constraints) &&
      JSON.stringify(other["appliesWhen"] ?? null) === JSON.stringify(mine.appliesWhen) &&
      JSON.stringify(other["catalog"] ?? null) === JSON.stringify(mine.catalog) &&
      (other["section"] ?? null) === mine.section &&
      theirOptions.length === mine.options.length &&
      mine.options.every((option, i) => {
        const theirOption = theirOptions[i] as Json | undefined;
        return (
          theirOption !== undefined &&
          theirOption["code"] === option.code &&
          theirOption["label"] === option.label
        );
      })
    );
  });
}

type Authoring = Awaited<ReturnType<typeof loadSurveyAuthoring>>;
type Template = Authoring["templates"][number];

function reportOf(
  plan: Planned,
  template: Template | null,
  alreadyPublishedAs: string | null,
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
    inProject: {
      template: template ? { id: template.id, versions: template.versions } : null,
      alreadyPublishedAs,
    },
    fingerprint,
  };
}

/**
 * What the questionnaire selector of this project holds, once the run is over.
 *
 * The requirement is not "the three were written" but "the three are what is there": a campaign is
 * assigned by picking a questionnaire from a list, and a training version or a leftover draft in
 * that list is a wrong form a technician can choose. So the selector is read back and anything in
 * it that is not one of the three — and any of the three that is not exactly one published version
 * with no draft open — is named.
 */
function selectorFindings(view: Authoring): ReadonlyArray<string> {
  const findings: string[] = [];
  const expected = new Set(OFFICIAL_SURVEYS.map((survey) => survey.templateKey));
  for (const template of view.templates) {
    if (!expected.has(template.key)) {
      findings.push(
        `the selector also offers "${template.key}", which is not one of the three delivered ` +
          "instruments",
      );
      continue;
    }
    const published = template.versions.filter((v) => v.status === "PUBLISHED");
    const drafts = template.versions.filter((v) => v.status === "DRAFT");
    if (published.length === 0) findings.push(`${template.key} has no published version`);
    if (published.length > 1) {
      findings.push(
        `${template.key} has ${published.length} published versions ` +
          `(${published.map((v) => v.versionLabel).join(", ")}): a campaign would have to choose`,
      );
    }
    if (drafts.length > 0) {
      findings.push(`${template.key} has a draft left open (${drafts[0]?.versionLabel ?? "?"})`);
    }
  }
  for (const survey of OFFICIAL_SURVEYS) {
    if (!view.templates.some((template) => template.key === survey.templateKey)) {
      findings.push(`${survey.templateKey} is missing from the selector`);
    }
  }
  return findings;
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

  if (mode === "apply" && approvedFingerprint !== runFingerprint) {
    throw new Error(
      `refusing: this run's fingerprint is ${runFingerprint}, not the one supplied` +
        (planned.length > 1
          ? ". A run over several instruments is approved by one fingerprint over all of them"
          : ""),
    );
  }

  /*
   * A build that disagrees with its declared expectation stops the run — in `plan` too, and before
   * anything is written. An operator who was told the count moved and shrugged is a different
   * outcome from one who was never told.
   */
  const disagreeing = planned.filter((p) => p.mismatches.length > 0);
  if (disagreeing.length > 0) {
    throw new Error(
      "refusing: the built definition disagrees with what OFFICIAL_SURVEYS declares — " +
        disagreeing.map((p) => `${p.built.documentId}: ${p.mismatches.join("; ")}`).join(" · ") +
        ". Either the specification changed or the engine did; neither is a thing to import quietly",
    );
  }

  const reports: Array<Record<string, unknown>> = [];

  for (const plan of planned) {
    const { built } = plan;
    const view = await loadSurveyAuthoring(db, ctx);
    const template = view.templates.find((t) => t.key === built.templateKey) ?? null;
    const published = template?.versions.filter((v) => v.status === "PUBLISHED") ?? [];
    const draft = template?.versions.find((v) => v.status === "DRAFT") ?? null;

    let alreadyPublishedAs: string | null = null;
    for (const version of published) {
      const selection = await loadSurveyAuthoring(db, ctx, version.id);
      if (
        selection.selected &&
        sameDefinition(built, selection.selected.definition as unknown as Json)
      ) {
        alreadyPublishedAs = version.versionLabel;
        break;
      }
    }

    const report = reportOf(plan, template, alreadyPublishedAs);

    if (mode === "plan") {
      reports.push(report);
      continue;
    }

    if (alreadyPublishedAs !== null) {
      reports.push({
        ...report,
        applied: false,
        reason: `already published as ${alreadyPublishedAs}`,
      });
      continue;
    }
    if (published.length > 0 && flag("new-version") === undefined && draft === null) {
      throw new Error(
        `refusing: ${built.templateKey} already has a published version that differs. ` +
          "A correction is the next version: re-run with --new-version to open one.",
      );
    }

    /*
     * Which sheet this definition was transcribed from, so the provenance drawer says
     * `IMPORTED_DOCUMENT` and names the file rather than claiming somebody typed it here.
     *
     * `copyFromVersionId` stays null for the same reason the counts cannot double-adapt: a draft
     * is written from the printed sheet, never from an already-adapted definition.
     */
    const transcribedFrom = {
      label: String(plan.document["source_file"] ?? built.documentId),
      sha256: String(plan.document["source_sha256"] ?? ""),
    };

    let versionId: string;
    if (template === null) {
      const created = await createSurveyTemplate(db, ctx, {
        key: built.templateKey,
        name: built.name,
        description: built.description,
        transcribedFrom,
      });
      versionId = created.versionId;
    } else if (draft !== null) {
      versionId = draft.id;
    } else {
      const created = await createSurveyDraft(db, ctx, {
        templateId: template.id,
        copyFromVersionId: null,
        transcribedFrom,
      });
      versionId = created.versionId;
    }

    const saved = await saveSurveyDefinition(db, ctx, {
      versionId,
      definition: { questions: built.questions } as never,
    });
    const result = await publishSurveyVersion(db, ctx, { versionId });
    reports.push({ ...report, applied: true, versionId, saved, published: result });
  }

  /*
   * Read the selector back — after a plan as well as after an apply, because an operator deciding
   * whether to apply wants to know what is already in the list.
   */
  const after = await loadSurveyAuthoring(db, ctx);
  const findings = selectorFindings(after);
  const selector = {
    templates: after.templates.map((template) => ({
      key: template.key,
      name: template.name,
      versions: template.versions.map((v) => ({ label: v.versionLabel, status: v.status })),
    })),
    findings,
  };

  console.log(
    JSON.stringify(
      { mode, runFingerprint, instruments: reports, selectorAfterwards: selector },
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
  if (mode === "apply" && findings.length > 0) {
    throw new Error(
      `the three instruments were written, but the selector is not yet exactly those three: ${findings.join(" · ")}`,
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
