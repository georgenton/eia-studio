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
import { dirname, resolve } from "node:path";

import {
  applyOwnerReferenceImport,
  linkOwnerReferences,
  planOwnerReferenceImport,
} from "../src/gis/owner-reference";
import { buildRequestContext } from "../src/tenancy/request-context";
import { resolveDescriptorPath } from "./resolve-descriptor-path";

/**
 * Carga la referencia de propietario que trae la cartografía (ADR-062).
 *
 * Tres modos, y la separación es la decisión:
 *
 *   plan  <descriptor.json>   qué haría, sin escribir
 *   apply <descriptor.json>   escribe las referencias, **sin vincularlas a ningún predio**
 *   link  <descriptor.json>   resuelve código → predio, una vez importada la cartografía
 *
 * `apply` se puede correr **antes** del eje: una referencia sin predio vinculado es uno de los dos
 * estados que esta tabla distingue. `link` es idempotente y se puede correr las veces que haga
 * falta; una correspondencia ambigua se informa y no se resuelve.
 *
 * Las tres negativas son las de `gis:corridor-intake`, por las mismas razones: producción se
 * rechaza, una base cuyo nombre no es el que el descriptor espera se rechaza, y un rol de ejecución
 * que puede saltarse RLS se rechaza. Nada de aquí imprime una URL ni una credencial, y **ningún
 * nombre de propietario se escribe en la salida**: se cuentan, no se listan.
 */
loadDotenv({ path: resolve(process.cwd(), "../../.env"), quiet: true });
loadDotenv({ path: resolve(process.cwd(), ".env"), quiet: true });

const [mode, descriptorPath] = process.argv.slice(2);
if ((mode !== "plan" && mode !== "apply" && mode !== "link") || descriptorPath === undefined) {
  console.error(
    "owner-reference: usage\n" +
      "  plan  <descriptor.json>\n" +
      "  apply <descriptor.json>\n" +
      "  link  <descriptor.json>",
  );
  process.exit(2);
}

const app = loadEnv("app", appEnvSchema);
if (app.APP_ENV === "production") {
  console.error("owner-reference: not in production");
  process.exit(1);
}

const descriptorFile = resolveDescriptorPath(descriptorPath, process.env, process.cwd());
let descriptorText: string;
try {
  descriptorText = readFileSync(descriptorFile, "utf8");
} catch {
  console.error(`owner-reference: no descriptor at ${descriptorFile}`);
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

/**
 * Las filas, de un archivo local y explícito.
 *
 * Cada una es `{ parcelCode, rawValue }`: el código auténtico **como texto** y lo que el campo de
 * la entrega decía, literal. El archivo se verifica contra la huella que el descriptor declara,
 * porque «de qué entrega salió esto» es parte del dato.
 */
function rows(): Array<{ parcelCode: string; rawValue: string }> {
  const rel = text("rowsFile");
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(rel)) {
    throw new Error("rowsFile must be a local path, not a URL");
  }
  const bytes = readFileSync(resolve(base, rel));
  const digest = createHash("sha256").update(bytes).digest("hex");
  const declared = text("rowsFileSha256");
  if (digest !== declared) {
    throw new Error(`refusing: rowsFile hashes ${digest}, descriptor declares ${declared}`);
  }
  const parsed = JSON.parse(bytes.toString("utf8")) as unknown;
  if (!Array.isArray(parsed)) throw new Error("rowsFile must be an array");
  return parsed.map((row, index) => {
    const r = row as Record<string, unknown>;
    if (typeof r["parcelCode"] !== "string") {
      throw new Error(`row ${index}: parcelCode must be a string, so 001 stays 001`);
    }
    if (typeof r["rawValue"] !== "string") {
      throw new Error(`row ${index}: rawValue must be a string, '' included`);
    }
    return { parcelCode: r["parcelCode"], rawValue: r["rawValue"] };
  });
}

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

const database = loadEnv("database", runtimeDatabaseEnvSchema);
const migrator = loadEnv("migrator", migratorDatabaseEnvSchema);
const pool = connect(database.DATABASE_URL, "eia-owner-reference", 2);
const db = createDatabase(pool);
const lookupPool = connect(migrator.DATABASE_MIGRATOR_URL, "eia-owner-reference-lookup", 1);
const lookup = createDatabase(lookupPool);

interface Destination {
  readonly db: string;
  readonly host: string;
  readonly port: number | null;
  readonly usr: string;
  readonly bypass: boolean;
  readonly cluster: string | null;
}

/**
 * Qué es, de verdad, una conexión.
 *
 * `inet_server_addr()` y `inet_server_port()` los contesta **el servidor**, así que un túnel SSH no
 * los disfraza: dicen a qué instancia se llegó, no a dónde se marcó. `system_identifier` es el
 * identificador único del clúster, no es secreto, y es lo único que distingue dos instancias cuyas
 * bases **se llaman igual** — que es precisamente el caso que una etiqueta de entorno no cubre. Si
 * el rol no puede leerlo, queda nulo y el resto de las comprobaciones siguen en pie.
 */
async function identify(connection: typeof db, label: string): Promise<Destination> {
  const row = (
    await connection.execute<{
      db: string;
      host: string | null;
      port: number | null;
      usr: string;
      bypass: boolean | null;
    }>(
      sql`select current_database() as db,
                 host(inet_server_addr()) as host,
                 inet_server_port() as port,
                 current_user as usr,
                 (select rolbypassrls from pg_roles where rolname = current_user) as bypass`,
    )
  ).rows[0];
  if (row === undefined) throw new Error(`could not identify the ${label} connection`);
  let cluster: string | null = null;
  try {
    const sysid = (
      await connection.execute<{ id: string }>(
        sql`select system_identifier::text as id from pg_control_system()`,
      )
    ).rows[0];
    cluster = sysid?.id ?? null;
  } catch {
    // Un rol sin permiso para leerlo no es un motivo para no escribir; las demás comprobaciones
    // siguen, y la del clúster sólo se exige cuando el descriptor la declara.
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

/**
 * **Las dos conexiones**, antes de construir contexto y antes de escribir.
 *
 * La versión anterior comprobaba el nombre de la base sólo en `lookup` y, de la conexión que
 * **escribe**, únicamente el rol y `BYPASSRLS`. Una configuración mezclada —`DATABASE_MIGRATOR_URL`
 * de staging y `DATABASE_URL` de otro destino— pasaba la guarda y escribía en el sitio equivocado si
 * allí existían la identidad y las membresías. No se observó que ocurriera; era posible, y eso basta.
 */
async function assertExpectedDatabase(): Promise<void> {
  const expected = text("expectedDatabase");
  const expectedCluster = descriptor["expectedSystemIdentifier"];

  const read = await identify(lookup, "read");
  const write = await identify(db, "write");

  for (const [label, d] of [
    ["read", read],
    ["write", write],
  ] as const) {
    if (d.db !== expected) {
      throw new Error(
        `refusing: the ${label} connection is on database ${d.db}, descriptor expects ${expected}`,
      );
    }
    if (/prod/i.test(d.db)) {
      throw new Error(`refusing: database ${d.db} looks like production`);
    }
  }

  // Mismo nombre no es mismo sitio. Dos instancias pueden tener una base llamada igual, y es
  // exactamente el caso en el que una etiqueta de entorno no dice nada.
  if (read.host !== write.host || read.port !== write.port) {
    throw new Error(
      `refusing: the read connection is on ${read.host}:${String(read.port)} and the write ` +
        `connection on ${write.host}:${String(write.port)} — same name, different server`,
    );
  }
  if (read.cluster !== null && write.cluster !== null && read.cluster !== write.cluster) {
    throw new Error(
      "refusing: the two connections report different cluster identifiers — same name, different instance",
    );
  }
  if (typeof expectedCluster === "string" && expectedCluster !== "") {
    const seen = write.cluster ?? read.cluster;
    if (seen === null) {
      throw new Error(
        "refusing: the descriptor declares expectedSystemIdentifier and neither connection can read it",
      );
    }
    if (seen !== expectedCluster) {
      throw new Error(
        `refusing: cluster ${seen} is not the ${expectedCluster} the descriptor expects`,
      );
    }
  }

  if (write.bypass) {
    throw new Error(`refusing: the runtime role ${write.usr} can bypass row level security`);
  }

  console.error(
    `owner-reference: database ${write.db} on ${write.host}:${String(write.port)} · ` +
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

  const source = {
    label: text("sourceLabel"),
    sha256: text("sourceSha256"),
    date: text("sourceDate"),
  };

  if (mode === "link") {
    const result = await linkOwnerReferences(db, ctx, { sourceLabel: source.label });
    console.log(
      `vinculadas ${result.linked} · ya vinculadas ${result.alreadyLinked} · ` +
        `sin predio ${result.withoutParcel.length} · ambiguas ${result.ambiguous.length}`,
    );
    if (result.withoutParcel.length > 0) {
      console.log(`  sin predio con ese código: ${result.withoutParcel.join(", ")}`);
    }
    if (result.ambiguous.length > 0) {
      console.log(`  AMBIGUAS, no vinculadas: ${result.ambiguous.join(", ")}`);
    }
  } else {
    const delivered = rows();
    const plan = await planOwnerReferenceImport(db, ctx, { source, rows: delivered });
    console.log(
      `entrega ${plan.source.label} (${plan.source.date})\n` +
        `  filas ${plan.total} · con nombre ${plan.usable} · por confirmar ${plan.unknown} · ` +
        `nombres distintos ${plan.distinctNames}\n` +
        `  reintento idéntico ${plan.identicalRetry} · a escribir ${plan.toInsert}`,
    );
    for (const divergence of plan.divergences) {
      console.log(`  DIVERGENCIA: ${divergence}`);
    }
    if (plan.contradictedByAnotherSource.length > 0) {
      console.log(
        `  OTRA FUENTE YA ES LA VIGENTE para: ${plan.contradictedByAnotherSource.join(", ")}`,
      );
    }
    for (const problem of plan.problems) console.log(`  problema: ${problem}`);

    if (mode === "apply") {
      if (plan.problems.length > 0) {
        throw new Error("refusing: the delivery does not validate; see the problems above");
      }
      if (plan.divergences.length > 0) {
        // `apply` se negaría igualmente dentro de la transacción; esto lo dice antes de abrirla.
        throw new Error("refusing: the delivery diverges from what is stored; see above");
      }
      const provenanceId = text("provenanceId");
      const result = await applyOwnerReferenceImport(db, ctx, {
        source,
        rows: delivered,
        provenanceId,
      });
      console.log(
        `escritas ${result.inserted} · sin cambio ${result.unchanged} · ` +
          `omitidas por otra fuente ${result.skippedContradicted.length}`,
      );
      console.log("  ninguna queda vinculada a un predio: eso es `link`, después del eje.");
    }
  }
} catch (error) {
  console.error(`owner-reference: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await pool.end();
  await lookupPool.end();
}
