import "server-only";

import {
  appEnvSchema,
  authEnvSchema,
  basemapEnvSchema,
  emailEnvSchema,
  loadEnv,
  runtimeDatabaseEnvSchema,
  assistantEnvSchema,
  documentReviewerEnvSchema,
  socialEnvSchema,
  storageEnvSchema,
  type AppEnv,
  type AuthEnv,
  type EmailEnv,
  type RuntimeDatabaseEnv,
} from "@eia/contracts";
import {
  resolveAiAdapterAvailability,
  resolveDocumentReviewerAvailability,
  resolveBasemapCatalogue,
  resolveMobileBasemap,
  resolveClassifierAvailability,
  resolveStorageAvailability,
  type BasemapCatalogue,
  type MobileBasemap,
  type ClassifierAvailability,
  type StorageAvailability,
} from "@eia/domain";

import {
  FIELD_APP_SANPABLO_SCHEME,
  FIELD_APP_SCHEME,
  resolveTrustedOrigins,
  vercelHosts,
} from "./trusted-origins";

interface WebEnv {
  readonly app: AppEnv;
  readonly database: RuntimeDatabaseEnv;
  readonly auth: AuthEnv;
  readonly email: EmailEnv;
  /**
   * Whether assisted coding may run here at all, resolved once from `APP_ENV` and the social
   * variables (IG4-001). `UNAVAILABLE` disables the coding half of Social Intelligence and never
   * the deterministic tabulation, and it never falls back to the in-process fake.
   */
  readonly classifier: ClassifierAvailability;
  /**
   * Whether the document assistant may write a narrative paragraph (Slice 6). Retrieval and
   * citation do not depend on it: `UNAVAILABLE` degrades the answer, never the surface.
   */
  readonly assistant: ClassifierAvailability;
  /** Whether AI document review may run here, and why not when it may not (ADR-035). */
  readonly reviewer: ClassifierAvailability;
  /**
   * The origins Better Auth accepts state-changing requests from, resolved once from explicit
   * configuration plus this deployment's own platform hostnames (`trusted-origins.ts`).
   */
  readonly trustedOrigins: readonly string[];
  /**
   * The reference backgrounds the map may offer here (`docs/BASEMAP_POLICY.md`).
   *
   * Resolved from configuration and never required: with nothing set this is the neutral
   * catalogue, and the GIS surface is exactly what it is today — the study's own cartography on
   * a plain ground. A basemap is geographic context, never project evidence.
   */
  readonly basemap: BasemapCatalogue;
  /** Null until a User-Agent-restricted key exists; the device then draws its croquis. */
  readonly mobileBasemap: MobileBasemap | null;
  /**
   * Whether a file can be stored here at all, resolved once from `APP_ENV` and the storage
   * variables (ADR-031). The same shape as `classifier`, for the same reason: an unset
   * configuration means *unavailable*, never a quiet fallback to a store whose contents vanish
   * with the process. Surfaces that do not store a file are unaffected.
   */
  readonly storage: StorageAvailability;
  /**
   * What was configured, for the adapter to build from. Present whatever `storage` resolved to;
   * `getStorage()` reads `storage` first and never these values.
   */
  readonly storageConfig: {
    readonly bucket: string | undefined;
    readonly region: string | undefined;
    readonly endpoint: string | undefined;
    readonly accessKeyId: string | undefined;
    readonly secretAccessKey: string | undefined;
  };
}

let cached: WebEnv | null = null;

/**
 * Preview deployments get their origin from the platform, not from configuration: Vercel assigns
 * a per-branch/per-deployment hostname that cannot be known in advance. When `PUBLIC_APP_URL` or
 * `BETTER_AUTH_URL` are not set explicitly, they are derived from Vercel's own variables so that
 * Better Auth's base URL matches the origin actually serving the request. Explicit values always
 * win, which is how staging and production are pinned to their real hostnames.
 *
 * The base URL can only be *one* of a deployment's two hostnames, and a reviewer may arrive on
 * either; trusting both is `resolveTrustedOrigins`' job, not this function's.
 */
function withPlatformDefaults(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const host = source.VERCEL_BRANCH_URL ?? source.VERCEL_URL;
  if (!host) return source;
  const origin = `https://${host}`;
  return {
    ...source,
    PUBLIC_APP_URL: source.PUBLIC_APP_URL ?? origin,
    BETTER_AUTH_URL: source.BETTER_AUTH_URL ?? origin,
  };
}

/** Validated lazily at first use so `next build` does not require runtime secrets. */
/**
 * The basemap configuration, read once and handed to both resolvers.
 *
 * Two resolvers because the two callers are restricted differently at the provider and neither
 * key works in the other's place — see `resolveMobileBasemap`.
 */
function basemapEnvironment(
  source: NodeJS.ProcessEnv,
): Parameters<typeof resolveBasemapCatalogue>[0] {
  const basemap = loadEnv("basemap", basemapEnvSchema, source);
  return {
    provider: basemap.BASEMAP_PROVIDER,
    maptilerKey: basemap.MAPTILER_KEY,
    maptilerMobileKey: basemap.MAPTILER_MOBILE_KEY,
    customTileUrl: basemap.BASEMAP_TILE_URL,
    customAttribution: basemap.BASEMAP_ATTRIBUTION,
  };
}

export function getEnv(): WebEnv {
  if (cached) return cached;
  const source = withPlatformDefaults(process.env);
  const app = loadEnv("app", appEnvSchema, source);
  const auth = loadEnv("auth", authEnvSchema, source);
  const social = loadEnv("social", socialEnvSchema, source);
  const assistant = loadEnv("assistant", assistantEnvSchema, source);
  const reviewer = loadEnv("documentReviewer", documentReviewerEnvSchema, source);
  const storage = loadEnv("storage", storageEnvSchema, source);
  cached = {
    app,
    auth,
    database: loadEnv("database", runtimeDatabaseEnvSchema, source),
    email: loadEnv("email", emailEnvSchema, source),
    classifier: resolveClassifierAvailability({
      appEnv: app.APP_ENV,
      classifier: social.SOCIAL_CLASSIFIER,
      model: social.SOCIAL_CLASSIFIER_MODEL,
      gatewayApiKeyPresent: social.AI_GATEWAY_API_KEY !== undefined,
    }),
    assistant: resolveAiAdapterAvailability({
      appEnv: app.APP_ENV,
      variable: "ASSISTANT_GENERATOR",
      modelVariable: "ASSISTANT_GENERATOR_MODEL",
      feature: "assisted prose",
      adapter: assistant.ASSISTANT_GENERATOR,
      model: assistant.ASSISTANT_GENERATOR_MODEL,
      credentialPresent: assistant.AI_GATEWAY_API_KEY !== undefined,
    }),
    reviewer: resolveDocumentReviewerAvailability({
      appEnv: app.APP_ENV,
      reviewer: reviewer.DOCUMENT_REVIEWER,
      model: reviewer.DOCUMENT_REVIEWER_MODEL,
      gatewayApiKeyPresent: reviewer.AI_GATEWAY_API_KEY !== undefined,
    }),
    storage: resolveStorageAvailability({
      appEnv: app.APP_ENV,
      provider: storage.STORAGE_PROVIDER,
      bucket: storage.STORAGE_BUCKET,
      region: storage.STORAGE_REGION,
      endpoint: storage.STORAGE_ENDPOINT,
      credentialsPresent:
        storage.STORAGE_ACCESS_KEY_ID !== undefined &&
        storage.STORAGE_SECRET_ACCESS_KEY !== undefined,
    }),
    storageConfig: {
      bucket: storage.STORAGE_BUCKET,
      region: storage.STORAGE_REGION,
      endpoint: storage.STORAGE_ENDPOINT,
      accessKeyId: storage.STORAGE_ACCESS_KEY_ID,
      secretAccessKey: storage.STORAGE_SECRET_ACCESS_KEY,
    },
    basemap: resolveBasemapCatalogue(basemapEnvironment(source)),
    /**
     * The one background a **phone** may be given, which is not the browser's.
     *
     * A separate key, restricted at the provider by User-Agent rather than by origin, because a
     * native application sends no `Referer` and the browser key answers 403 to it. Null until
     * that key exists, which the device renders as "croquis without a background" rather than as
     * an empty square.
     */
    mobileBasemap: resolveMobileBasemap(basemapEnvironment(source)),
    trustedOrigins: resolveTrustedOrigins({
      configured: auth.AUTH_TRUSTED_ORIGINS,
      baseURL: auth.BETTER_AUTH_URL,
      publicAppUrl: app.PUBLIC_APP_URL,
      vercel: vercelHosts(source),
      // EIA Field's own scheme, a constant of this repository rather than configuration: it is the
      // one our `app.json` registers, and making it settable would let an environment variable
      // decide which application may complete a sign-in.
      mobileSchemes: [FIELD_APP_SCHEME, FIELD_APP_SANPABLO_SCHEME],
      appEnv: app.APP_ENV,
    }),
  };
  return cached;
}
