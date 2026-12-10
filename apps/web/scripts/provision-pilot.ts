import {
  addProjectMembership,
  buildRequestContext,
  createProject,
  createTenant,
  updateProjectIntake,
} from "@eia/application";
import {
  appEnvSchema,
  authEnvSchema,
  loadEnv,
  migratorDatabaseEnvSchema,
  runtimeDatabaseEnvSchema,
} from "@eia/contracts";
import { appSchema, createDatabase, createPool } from "@eia/db";
import { PROJECT_ROLES, TENANT_ROLES, type ProjectRole, type TenantRole } from "@eia/domain";
import { betterAuth } from "better-auth";
import { config as loadDotenv } from "dotenv";
import { and, eq } from "drizzle-orm";
import { Pool as PgPool } from "pg";
import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";

import { createAuthOptions } from "../lib/auth-options";
import { tunnelTlsOptions } from "./tunnel-tls";

/**
 * Provision a **real** pilot organisation, its project and its people, idempotently.
 *
 * ## Why a third script, and what each one is for
 *
 * `provision:identity` creates a *synthetic* reviewer account: it accepts only
 * `demo.invalid`-style domains and **reconciles the credential**, which is right for a throwaway
 * identity and catastrophic for a real person's password. `bootstrap:owner` creates the first
 * owner of an **empty** deployment and refuses a database that already holds an organisation.
 * Neither can put twelve real people into a staging environment that already has a tenant, and
 * neither should be bent into doing it — bending them is how a real address ends up with a
 * credential somebody else generated.
 *
 * So this one exists, and its guarantees are the opposite of `provision:identity`'s:
 *
 * - **An existing identity is never touched.** No password is written, reconciled or reset for an
 *   address that already has one. A person who has signed in keeps their credential; the report
 *   says `identidad ya existía` and nothing else happens.
 * - **An initial password is generated per person, once**, only when the identity is new, and is
 *   written to a private file the operator names — never to stdout, the repository, a document or
 *   the APK.
 * - **A role is never silently replaced.** If a person already holds a different project role, the
 *   run **refuses that person** and says so, rather than overwriting the access somebody is using.
 *   The product stores one project role per membership today; until that changes, replacing is the
 *   only thing an upsert could do, and it is the wrong thing.
 * - **Nothing is destructive and everything is idempotent**: running it twice changes nothing and
 *   reports the same state.
 * - **`--dry-run` is the default posture**: it reads, decides and prints the plan without writing.
 *
 * ## What it refuses
 *
 * Production, by `APP_ENV`. It does not read a flag that lets the caller claim otherwise, and it
 * does not accept an environment override: the environment is whatever the deployment says it is.
 *
 * ## Where the people come from
 *
 * A manifest file **outside this repository**. The twelve people are real: their names, addresses
 * and roles are personal data, and a fixture in version control is the one place they must never
 * be (CLAUDE.md rule 15). The manifest path is an argument, and the file stays in the operator's
 * own private directory.
 *
 *   pnpm provision:pilot --manifest ~/.config/…/pilot.json --out ~/.config/…/accesos.json
 *   pnpm provision:pilot --manifest … --out … --apply
 */
loadDotenv({ path: resolve(process.cwd(), "../../.env"), quiet: true });
loadDotenv({ path: resolve(process.cwd(), ".env"), quiet: true });

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
const APPLY = process.argv.includes("--apply");

const personSchema = z
  .object({
    email: z.email(),
    name: z.string().trim().min(2),
    tenantRole: z.enum(TENANT_ROLES),
    projectRoles: z.array(z.enum(PROJECT_ROLES)),
    note: z.string().optional(),
  })
  .strict();

const manifestSchema = z
  .object({
    tenant: z.object({ slug: z.string().min(1), name: z.string().min(1) }).strict(),
    technicalOwner: z.object({ email: z.email(), name: z.string().min(2) }).strict(),
    project: z
      .object({
        slug: z.string().min(1),
        name: z.string().min(2),
        profileKey: z.string().min(1),
        officialTitle: z.string().min(2),
        locationLabel: z.string().min(2),
        programmeReference: z.string().nullable(),
        offlineMode: z.string().min(1),
      })
      .strict(),
    people: z.array(personSchema).min(1),
  })
  .strict();

const manifestPath = arg("manifest");
const outPath = arg("out");
if (!manifestPath || !outPath) {
  console.error("provision:pilot --manifest <ruta> --out <ruta> [--apply]");
  process.exit(1);
}
const manifest = manifestSchema.parse(JSON.parse(readFileSync(manifestPath, "utf8")));

const appEnv = loadEnv("app", appEnvSchema);
if (appEnv.APP_ENV === "production") {
  console.error(
    "provision:pilot refused: APP_ENV is production. This script creates real identities and " +
      "memberships; doing that in production is an owner decision with a compliance gate in " +
      "front of it (SECURITY.md §10a), not a command.",
  );
  process.exit(1);
}

const runtimeEnv = loadEnv("database", runtimeDatabaseEnvSchema);
const migratorEnv = loadEnv("migrator", migratorDatabaseEnvSchema);
const authEnv = loadEnv("auth", authEnvSchema);

/*
 * Through an SSH tunnel the certificate carries the database container's own name and the socket
 * dialled `localhost`, so the name has to be supplied. Both checks stay: the chain against the
 * internal CA, and the certificate's own name (ADR-040; see `tunnel-tls.ts` for why `servername`
 * alone does not do it). Without `--tls-servername` this is the ordinary pool, unchanged.
 */
const tlsServername = arg("tls-servername");
const tlsCaPath = arg("tls-ca");
function pool(connectionString: string, name: string) {
  if (!tlsServername) return createPool(connectionString, { max: 2, applicationName: name });
  const url = new URL(connectionString);
  url.searchParams.delete("sslmode");
  return new PgPool({
    connectionString: url.toString(),
    max: 2,
    application_name: name,
    ssl: tunnelTlsOptions(tlsServername, tlsCaPath),
  });
}

const runtimePool = pool(runtimeEnv.DATABASE_URL, "eia-provision-pilot");
const migratorPool = pool(migratorEnv.DATABASE_MIGRATOR_URL, "eia-provision-pilot");
const runtimeDb = createDatabase(runtimePool);
const migratorDb = createDatabase(migratorPool);

/** 20 characters from a 32-symbol alphabet: no look-alikes, nothing to transcribe wrongly. */
function initialPassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(20);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

interface Issued {
  readonly email: string;
  readonly name: string;
  readonly password: string;
}

const plan: string[] = [];
const issued: Issued[] = [];
const refused: string[] = [];

try {
  const identity = betterAuth({
    ...createAuthOptions({
      database: runtimeDb,
      baseURL: authEnv.BETTER_AUTH_URL,
      secret: authEnv.BETTER_AUTH_SECRET,
      trustedOrigins: [],
      // This process never serves a request, so no cookie it mints is ever sent anywhere.
      secureCookies: true,
    }),
    // Sign-up is disabled on the deployment (IG0-H01) and stays disabled: it is re-enabled inside
    // this process only, for the addresses this manifest names.
    emailAndPassword: { enabled: true, disableSignUp: false },
  });

  /* ---- 1. The technical owner, and the organisation it creates. ------------------------- */

  const ensureIdentity = async (
    email: string,
    name: string,
  ): Promise<{ id: string; created: boolean }> => {
    const existing = await migratorDb
      .select({ id: appSchema.user.id })
      .from(appSchema.user)
      .where(eq(appSchema.user.email, email));
    if (existing[0]) return { id: existing[0].id, created: false };

    const password = initialPassword();
    if (!APPLY) {
      plan.push(`crear identidad  ${email}`);
      return { id: `(dry-run:${email})`, created: true };
    }
    const created = await identity.api.signUpEmail({ body: { email, password, name } });
    issued.push({ email, name, password });
    await migratorDb
      .insert(appSchema.user)
      .values({ id: created.user.id, email, name })
      .onConflictDoNothing();
    return { id: created.user.id, created: true };
  };

  const owner = await ensureIdentity(manifest.technicalOwner.email, manifest.technicalOwner.name);
  if (!owner.created) plan.push(`identidad ya existía  ${manifest.technicalOwner.email}`);

  const tenants = await migratorDb
    .select({ id: appSchema.tenant.id })
    .from(appSchema.tenant)
    .where(eq(appSchema.tenant.slug, manifest.tenant.slug));
  let tenantId = tenants[0]?.id;
  if (tenantId) {
    plan.push(`organización ya existía  ${manifest.tenant.slug}`);
  } else if (APPLY) {
    const result = await createTenant(
      runtimeDb,
      { userId: owner.id, requestId: randomUUID() },
      { slug: manifest.tenant.slug, name: manifest.tenant.name },
    );
    tenantId = result.tenantId;
    plan.push(
      `organización creada  ${manifest.tenant.slug}  (propietario técnico: ${manifest.technicalOwner.email})`,
    );
  } else {
    plan.push(
      `crear organización  ${manifest.tenant.slug}  (propietario técnico: ${manifest.technicalOwner.email})`,
    );
  }

  /* ---- 2. The project. ------------------------------------------------------------------ */

  let projectId: string | undefined;
  if (tenantId) {
    const projects = await migratorDb
      .select({ id: appSchema.project.id })
      .from(appSchema.project)
      .where(
        and(
          eq(appSchema.project.tenantId, tenantId),
          eq(appSchema.project.slug, manifest.project.slug),
        ),
      );
    projectId = projects[0]?.id;
  }
  if (projectId) {
    plan.push(`proyecto ya existía  ${manifest.project.slug}`);
  } else if (APPLY && tenantId) {
    const ctx = await buildRequestContext(runtimeDb, {
      sessionUser: {
        subject: owner.id,
        email: manifest.technicalOwner.email,
        name: manifest.technicalOwner.name,
        emailVerified: true,
      },
      tenantSlug: manifest.tenant.slug,
      projectSlug: null,
    });
    const created = await createProject(runtimeDb, ctx, {
      slug: manifest.project.slug,
      name: manifest.project.name,
      profileKey: manifest.project.profileKey,
    });
    projectId = created.projectId;
    const projectCtx = await buildRequestContext(runtimeDb, {
      sessionUser: {
        subject: owner.id,
        email: manifest.technicalOwner.email,
        name: manifest.technicalOwner.name,
        emailVerified: true,
      },
      tenantSlug: manifest.tenant.slug,
      projectSlug: manifest.project.slug,
    });
    await updateProjectIntake(runtimeDb, projectCtx, {
      name: manifest.project.name,
      officialTitle: manifest.project.officialTitle,
      programmeReference: manifest.project.programmeReference,
      locationLabel: manifest.project.locationLabel,
      offlineMode: manifest.project.offlineMode,
    });
    plan.push(`proyecto creado  ${manifest.project.slug}`);
  } else {
    plan.push(`crear proyecto  ${manifest.project.slug}`);
  }

  /* ---- 3. The people. ------------------------------------------------------------------- */

  for (const person of manifest.people) {
    const who = await ensureIdentity(person.email, person.name);
    if (!who.created) plan.push(`identidad ya existía  ${person.email}`);

    if (!APPLY || !tenantId) {
      plan.push(
        `  membresía de organización  ${person.email} → ${person.tenantRole}` +
          (person.projectRoles.length
            ? `; proyecto → ${person.projectRoles.join(", ")}`
            : "; sin rol de proyecto"),
      );
      continue;
    }

    const existingTenant = await migratorDb
      .select({ id: appSchema.tenantMembership.id, role: appSchema.tenantMembership.role })
      .from(appSchema.tenantMembership)
      .where(
        and(
          eq(appSchema.tenantMembership.tenantId, tenantId),
          eq(appSchema.tenantMembership.userId, who.id),
        ),
      );
    let tenantMembershipId = existingTenant[0]?.id;
    if (tenantMembershipId) {
      if (existingTenant[0]!.role !== person.tenantRole) {
        refused.push(
          `${person.email}: ya es ${existingTenant[0]!.role} en la organización y el manifiesto ` +
            `pide ${person.tenantRole}. No se reemplaza un rol en uso.`,
        );
        continue;
      }
      plan.push(`  membresía de organización ya existía  ${person.email} (${person.tenantRole})`);
    } else {
      const [row] = await migratorDb
        .insert(appSchema.tenantMembership)
        .values({
          tenantId,
          userId: who.id,
          role: person.tenantRole as TenantRole,
          status: "active",
        })
        .returning({ id: appSchema.tenantMembership.id });
      tenantMembershipId = row!.id;
      plan.push(`  membresía de organización creada  ${person.email} → ${person.tenantRole}`);
    }

    if (person.projectRoles.length === 0 || !projectId) continue;

    const existingProject = await migratorDb
      .select({ role: appSchema.projectMembership.role })
      .from(appSchema.projectMembership)
      .where(
        and(
          eq(appSchema.projectMembership.projectId, projectId),
          eq(appSchema.projectMembership.tenantMembershipId, tenantMembershipId),
        ),
      );

    if (existingProject[0]) {
      const held = existingProject[0].role as ProjectRole;
      if (!person.projectRoles.includes(held)) {
        refused.push(
          `${person.email}: ya tiene el rol de proyecto ${held} y el manifiesto pide ` +
            `${person.projectRoles.join(", ")}. No se reemplaza un rol en uso.`,
        );
      } else {
        plan.push(`  rol de proyecto ya existía  ${person.email} (${held})`);
        if (person.projectRoles.length > 1) {
          refused.push(
            `${person.email}: el manifiesto pide ${person.projectRoles.length} roles de proyecto ` +
              `y el producto almacena uno. Queda ${held}; faltan ` +
              `${person.projectRoles.filter((r) => r !== held).join(", ")}.`,
          );
        }
      }
      continue;
    }

    const [first, ...rest] = person.projectRoles;
    const ctx = await buildRequestContext(runtimeDb, {
      sessionUser: {
        subject: owner.id,
        email: manifest.technicalOwner.email,
        name: manifest.technicalOwner.name,
        emailVerified: true,
      },
      tenantSlug: manifest.tenant.slug,
      projectSlug: manifest.project.slug,
    });
    await addProjectMembership(runtimeDb, ctx, {
      tenantMembershipId,
      role: first,
    });
    plan.push(`  rol de proyecto creado  ${person.email} → ${first}`);
    if (rest.length > 0) {
      refused.push(
        `${person.email}: el manifiesto pide también ${rest.join(", ")}. El producto almacena un ` +
          `rol de proyecto por persona; esos quedan pendientes y no se simulan.`,
      );
    }
  }

  /* ---- 4. What happened. ---------------------------------------------------------------- */

  console.log(
    APPLY ? "\n== aplicado" : "\n== simulación (sin escribir). Añade --apply para ejecutar",
  );
  for (const line of plan) console.log("   " + line);
  if (refused.length > 0) {
    console.log("\n== no hecho, y por qué");
    for (const line of refused) console.log("   · " + line);
  }

  if (issued.length > 0) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(
      outPath,
      JSON.stringify(
        {
          generado: new Date().toISOString(),
          entorno: appEnv.APP_ENV,
          organizacion: manifest.tenant.slug,
          aviso:
            "Accesos iniciales de identidades creadas por provision:pilot. Entregar en privado a " +
            "cada persona. No se reenvía ni se reemplaza una contraseña existente.",
          accesos: issued,
        },
        null,
        2,
      ) + "\n",
      { mode: 0o600 },
    );
    chmodSync(outPath, 0o600);
    console.log(`\n== ${issued.length} acceso(s) inicial(es) escrito(s) en ${outPath} (modo 600)`);
    console.log("   Las contraseñas no se imprimen aquí a propósito.");
  } else {
    console.log("\n== ningún acceso inicial nuevo: no se creó ninguna identidad");
  }
} finally {
  await runtimePool.end();
  await migratorPool.end();
}
