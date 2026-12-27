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
import { dirname, resolve } from "node:path";

import { refuseDestination, type Destination } from "../src/gis/destination-guard";
import { applyCorridorIntake, planCorridorIntake } from "../src/gis/corridor-intake";
import { buildRequestContext } from "../src/tenancy/request-context";
import { resolveDescriptorPath } from "./resolve-descriptor-path";

/**
 * Operator-assisted corridor intake: `plan` reports, `apply` writes once.
 *
 * Thin on purpose, and the same shape as `quality:run`: every decision — permissions, RLS,
 * validation, the transaction, idempotency — lives in the use-case, and this file only reads a
 * local descriptor, builds the caller's `RequestContext` from a real identity, and prints what
 * happened. It is **not** the demonstration seeder: nothing here writes a metric, a forecast, an
 * activity feed, a campaign or a questionnaire.
 *
 * The writing connection is the runtime role, which has no BYPASSRLS. The migrator connection is
 * used for exactly one thing — looking up the actor's `app.user` row before a context exists —
 * which is the same concession `quality:run` makes and for the same reason.
 *
 *   pnpm --filter @eia/application gis:corridor-intake plan  ./descriptor.json
 *   pnpm --filter @eia/application gis:corridor-intake apply ./descriptor.json
 *
 * A delivery that arrives in two parts is two descriptors (ADR-045). The first declares
 * `"stage": "AXIS_ONLY"` and names only `alignmentFile`; the second declares
 * `"stage": "PARCELS_INCORPORATION"`, names only `parcelsFile`, and names the axis version its
 * side and chainage are derived against in `incorporateIntoAlignmentVersionLabel` — printed by the
 * first run as `versionLabels.alignment`. Omitting `stage` is the undivided contract, unchanged.
 *
 * The three refusals below are unchanged and are the reason this is a script rather than a button:
 * production is refused, a database whose name is not the one the descriptor expects is refused,
 * and a runtime role that can bypass row level security is refused.
 */
loadDotenv({ path: resolve(process.cwd(), "../../.env"), quiet: true });
loadDotenv({ path: resolve(process.cwd(), ".env"), quiet: true });

const [mode, descriptorPath, approvedFingerprint] = process.argv.slice(2);
if ((mode !== "plan" && mode !== "apply") || descriptorPath === undefined) {
  console.error(
    "gis:corridor-intake: usage\n" +
      "  plan  <descriptor.json>\n" +
      "  apply <descriptor.json> <fingerprint-of-the-approved-plan>",
  );
  process.exit(2);
}
if (mode === "apply" && (approvedFingerprint === undefined || approvedFingerprint.length !== 64)) {
  // The fingerprint is supplied by the operator who read the plan, not rebuilt from the descriptor
  // being applied. A command that approves its own input approves nothing.
  console.error("gis:corridor-intake: apply needs the fingerprint printed by an approved plan");
  process.exit(2);
}

const app = loadEnv("app", appEnvSchema);
if (app.APP_ENV === "production") {
  console.error("gis:corridor-intake: not in production");
  process.exit(1);
}

const descriptorFile = resolveDescriptorPath(descriptorPath, process.env, process.cwd());
let descriptorText: string;
try {
  descriptorText = readFileSync(descriptorFile, "utf8");
} catch {
  // A stack trace about `fs.readFileSync` tells an operator nothing. The path actually tried does.
  console.error(`gis:corridor-intake: no descriptor at ${descriptorFile}`);
  process.exit(1);
}
const descriptor = JSON.parse(descriptorText) as Record<string, unknown>;
const base = dirname(descriptorFile);

function text(key: string): string {
  const value = descriptor[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`descriptor is missing ${key}`);
  }
  return value;
}

/** Layers are local, explicit paths. No URL is fetched. */
function layer(key: "alignment" | "parcels"): unknown {
  const rel = text(`${key}File`);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(rel)) {
    throw new Error(`${key}File must be a local path, not a URL`);
  }
  return JSON.parse(readFileSync(resolve(base, rel), "utf8"));
}

/**
 * A layer the descriptor may legitimately not name, because this stage does not deliver it
 * (ADR-045). `undefined` is the absence the use-case checks against the stage; an empty object
 * would be a layer it then had to refuse as unreadable.
 */
function optionalLayer(key: "alignment" | "parcels"): unknown {
  return descriptor[`${key}File`] === undefined ? undefined : layer(key);
}

/** Which half of the delivery this descriptor is. Absent means the undivided contract. */
function stage(): "AXIS_ONLY" | "PARCELS_INCORPORATION" | "AXIS_AND_PARCELS" {
  const value = descriptor["stage"];
  if (value === undefined) return "AXIS_AND_PARCELS";
  if (value === "AXIS_ONLY" || value === "PARCELS_INCORPORATION" || value === "AXIS_AND_PARCELS") {
    return value;
  }
  throw new Error(
    "stage must be AXIS_ONLY, PARCELS_INCORPORATION or AXIS_AND_PARCELS; a misspelt stage is " +
      "refused rather than read as the default",
  );
}

/** `[lon, lat]` of `0+000`, when the delivery states it. Checked against the geometry, not trusted. */
function declaredChainageOrigin(): [number, number] | undefined {
  const value = descriptor["declaredChainageOrigin"];
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    typeof value[0] !== "number" ||
    typeof value[1] !== "number"
  ) {
    throw new Error("declaredChainageOrigin must be [lon, lat] in degrees");
  }
  return [value[0], value[1]];
}

const database = loadEnv("database", runtimeDatabaseEnvSchema);
const migrator = loadEnv("migrator", migratorDatabaseEnvSchema);
/*
 * Through an SSH tunnel the certificate carries the database container's own name and the socket
 * dialled `localhost`, so the name has to be supplied. Both checks stay — the chain against the
 * internal CA and the certificate's own name — for the reason `apps/web/scripts/tunnel-tls.ts`
 * sets out at length (ADR-040). Without the flags this is the ordinary pool, unchanged.
 */
function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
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

const pool = connect(database.DATABASE_URL, "eia-corridor-intake", 2);
const db = createDatabase(pool);
const lookupPool = connect(migrator.DATABASE_MIGRATOR_URL, "eia-corridor-intake-lookup", 1);
const lookup = createDatabase(lookupPool);

/**
 * Qué es esta conexión, antes de leer o escribir nada.
 *
 * El ensayo anterior alcanzó la base de desarrollo del propio dueño porque nada decía qué base se
 * esperaba: sólo falló después, por un usuario ausente. Pero hasta ahora **sólo la conexión de
 * lectura** se contrastaba contra `expectedDatabase`, y de la que escribe se miraban el rol y
 * `BYPASSRLS`: una configuración mezclada pasaba la guarda y escribía en otro destino. Es el mismo
 * defecto que ya se corrigió en la carga de propietarios, y se cierra con la **misma** función, no
 * con una segunda copia que pueda divergir. No se imprime ninguna URL ni credencial.
 */
async function identify(connection: typeof db, label: string): Promise<Destination> {
  const row = (
    await connection.execute<{
      db: string;
      host: string | null;
      port: number | null;
      usr: string;
      bypass: boolean;
    }>(
      sql`select current_database() as db,
                 host(inet_server_addr()) as host,
                 inet_server_port() as port,
                 current_user as usr,
                 (select rolbypassrls from pg_roles where rolname = current_user) as bypass`,
    )
  ).rows[0];
  if (row === undefined) throw new Error(`could not identify the ${label} connection`);

  // No es un secreto, y distingue dos instancias cuyas bases se llaman igual. Un rol que no pueda
  // leerlo deja el dato nulo; el descriptor decide si eso basta.
  let cluster: string | null = null;
  try {
    const c = (
      await connection.execute<{ id: string }>(
        sql`select system_identifier::text as id from pg_control_system()`,
      )
    ).rows[0];
    cluster = c?.id ?? null;
  } catch {
    cluster = null;
  }

  return {
    db: row.db,
    host: row.host ?? "(socket)",
    port: row.port,
    usr: row.usr,
    bypass: row.bypass === true,
    cluster,
  };
}

async function assertExpectedDatabase(): Promise<void> {
  const expectedCluster = descriptor["expectedSystemIdentifier"];
  const read = await identify(lookup, "read");
  const write = await identify(db, "write");

  const refusal = refuseDestination(read, write, {
    database: text("expectedDatabase"),
    systemIdentifier: typeof expectedCluster === "string" ? expectedCluster : undefined,
  });
  if (refusal !== null) throw new Error(`refusing: ${refusal}`);

  console.error(
    `gis:corridor-intake: database ${write.db} on ${write.host}:${String(write.port)} · ` +
      `runtime role ${write.usr} (no bypassrls) · read role ${read.usr}`,
  );
}

try {
  await assertExpectedDatabase();
  const tenantSlug = text("tenantSlug");
  const projectSlug = text("projectSlug");
  const actorEmail = text("actorEmail");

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

  const deliveryStage = stage();
  const origin = declaredChainageOrigin();
  const incorporateInto = descriptor["incorporateIntoAlignmentVersionLabel"];
  const input = {
    tenantSlug,
    projectSlug,
    sourceLabel: text("sourceLabel"),
    sourceSha256: text("sourceSha256"),
    receivedAt: text("receivedAt"),
    sourceSrid: Number(descriptor["sourceSrid"]),
    analysisSrid: Number(descriptor["analysisSrid"]),
    parcelCodeField: text("parcelCodeField"),
    condition:
      descriptor["condition"] === "FINAL" ? ("FINAL" as const) : ("PRELIMINARY_DRAFT" as const),
    stage: deliveryStage,
    ...(deliveryStage === "PARCELS_INCORPORATION"
      ? {}
      : { alignmentLabel: text("alignmentLabel") }),
    alignment: optionalLayer("alignment"),
    parcels: optionalLayer("parcels"),
    ...(typeof incorporateInto === "string"
      ? { incorporateIntoAlignmentVersionLabel: incorporateInto }
      : {}),
    ...(origin === undefined ? {} : { declaredChainageOrigin: origin }),
    identityConfirmedForNewPackage: descriptor["identityConfirmedForNewPackage"] === true,
    activate: descriptor["activate"] === true,
  };

  if (mode === "plan") {
    const plan = await planCorridorIntake(db, ctx, input);
    console.log(JSON.stringify(plan, null, 2));
    process.exit(plan.applicable ? 0 : 1);
  }

  // Activation, when asked for, happens inside the use-case's own transaction.
  const result = await applyCorridorIntake(db, ctx, input, approvedFingerprint as string);
  console.log(JSON.stringify(result, null, 2));
} finally {
  await pool.end();
  await lookupPool.end();
}
