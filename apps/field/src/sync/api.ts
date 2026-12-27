import {
  evidenceFinalizeResponseSchema,
  evidenceIntentResponseSchema,
  fieldPackResponseSchema,
  fieldScopeResponseSchema,
  fieldWorkScopeResponseSchema,
  mediaFinalizeResponseSchema,
  mediaIntentResponseSchema,
  syncPullResponseSchema,
  syncPushResponseSchema,
  type FieldPackResponse,
  type FieldScopeResponse,
  type MediaFinalizeResponse,
  type MediaIntentResponse,
  type SyncCommand,
  type SyncPullResponse,
  type SyncPushResponse,
  type EvidenceFinalizeResponse,
  type EvidenceIntentResponse,
  type FieldWorkScopeResponse,
  type V4SyncPushResponse,
  type WorkPackResponse,
  type WorkPullRequest,
  type WorkPullResponse,
  v4SyncPushResponseSchema,
  workPackResponseSchema,
  workPullRequestSchema,
  workPullResponseSchema,
  FIELD_MAP_SCHEMA_VERSION_BASEMAP,
  fieldMapResponseV3Schema,
  type FieldMapResponseV3,
} from "@eia/field-sync-contract";

import { authHeaders } from "../auth/client";
import { fieldConfig } from "../config";

/**
 * The three calls this application makes, and how it tells "the server said no" from "the server
 * was not there".
 *
 * That distinction is the whole of offline behaviour. A `TransportError` means *try again later*
 * and the outbox keeps its command; anything the server actually answered is a decision the device
 * must act on and stop retrying. Conflating them is how a queue either loses work or never drains.
 */
export class TransportError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "TransportError";
  }
}

export class ServerError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
  ) {
    super(`${status}: ${detail}`);
    this.name = "ServerError";
  }
}

const TIMEOUT_MS = 30_000;

async function post(path: string, body: unknown): Promise<unknown> {
  const config = fieldConfig();
  let response: Response;
  try {
    response = await fetch(`${config.apiBaseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    // No response at all: DNS, TCP, TLS, timeout, aeroplane mode. Retryable, always.
    throw new TransportError(error instanceof Error ? error.message : "sin conexión");
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new ServerError(response.status, detail.slice(0, 300));
  }
  return response.json();
}

/**
 * Asked once, by a device that holds no pack: *whose work am I here to do?*
 *
 * Every other call here names a tenant and a project because the pack already said which. This is
 * the one that comes before it, and it sends nothing at all — the session is the whole question.
 */
export async function resolveFieldScope(): Promise<FieldScopeResponse> {
  return fieldScopeResponseSchema.parse(await post("/api/field/scope", {}));
}

export async function downloadFieldPack(input: {
  tenantSlug: string;
  projectSlug: string;
}): Promise<FieldPackResponse> {
  return fieldPackResponseSchema.parse(await post("/api/field/pack", input));
}

export async function pushCommands(input: {
  tenantSlug: string;
  projectSlug: string;
  commands: ReadonlyArray<SyncCommand>;
}): Promise<SyncPushResponse> {
  return syncPushResponseSchema.parse(
    await post("/api/field/sync", { ...input, commands: [...input.commands] }),
  );
}

export async function pullChanges(input: {
  tenantSlug: string;
  projectSlug: string;
  cursor: string | null;
  knownAssignmentIds: ReadonlyArray<string>;
}): Promise<SyncPullResponse> {
  return syncPullResponseSchema.parse(
    await post("/api/field/pull", { ...input, knownAssignmentIds: [...input.knownAssignmentIds] }),
  );
}

/* ---------------------------------------------------------------------------------------------
 * Media upload — the two calls whose payload is not JSON (ADR-032)
 * ------------------------------------------------------------------------------------------ */

export async function requestMediaIntent(input: {
  tenantSlug: string;
  projectSlug: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  /*
   * Which base this device was minted against (TD-166). Sent here as well as on the push, because
   * the bytes travel first: a refusal that arrived only with the declaration command would leave
   * the file in the bucket with nothing pointing at it.
   */
  dataGeneration?: string | null;
}): Promise<MediaIntentResponse> {
  const { dataGeneration, ...rest } = input;
  return mediaIntentResponseSchema.parse(
    await post("/api/field/media/intent", {
      ...rest,
      ...(dataGeneration === null || dataGeneration === undefined ? {} : { dataGeneration }),
    }),
  );
}

export async function finalizeMediaUpload(input: {
  tenantSlug: string;
  projectSlug: string;
  intentId: string;
  objectKey: string;
}): Promise<MediaFinalizeResponse> {
  return mediaFinalizeResponseSchema.parse(await post("/api/field/media/finalize", input));
}

/**
 * The bytes, straight to the provider.
 *
 * Deliberately **not** through `post`: there is no session on this request and there must not be
 * one. The only authorisation is the signature the provider put in the URL, which is why its life
 * is measured in minutes — sending a session cookie to a storage vendor would hand them a
 * credential for this product (SECURITY.md §7).
 *
 * Uploaded from the file system rather than read into memory: a 4 MB photograph held as a
 * base64 string on a low-end handset is three times its size in a heap that is already tight.
 */
export async function putFileToProvider(input: {
  url: string;
  headers: Record<string, string>;
  fileUri: string;
}): Promise<void> {
  const { uploadAsync, FileSystemUploadType } = await import("expo-file-system/legacy");
  let result: { status: number };
  try {
    result = await uploadAsync(input.url, input.fileUri, {
      httpMethod: "PUT",
      uploadType: FileSystemUploadType.BINARY_CONTENT,
      headers: input.headers,
    });
  } catch (error) {
    throw new TransportError(error instanceof Error ? error.message : "sin conexión");
  }
  if (result.status < 200 || result.status >= 300) {
    // The provider refused the signature or the content type. A decision, not an outage — but the
    // device's answer is the same either way: keep the file, and ask for a fresh intent later.
    throw new ServerError(result.status, "el proveedor rechazó la carga");
  }
}

/* ---------------------------------------------------------------------------------------------
 * Protocol v4 (ADR-041) — the same transport, different paths
 * ------------------------------------------------------------------------------------------ */

/**
 * The v4 calls live at `/api/field/v4/*` and the v3 ones above are untouched.
 *
 * Both sets exist in this build on purpose: `ensureWorkPack` converts a v3 pack a handset was
 * holding when the application was updated, and until that device next reaches a signal it is
 * still running v3's survey work from v3's tables. The v4 calls are what it uses the moment it
 * does reach one.
 */
export async function resolveWorkScope(): Promise<FieldWorkScopeResponse> {
  return fieldWorkScopeResponseSchema.parse(await post("/api/field/v4/scope", {}));
}

export async function downloadWorkPack(input: {
  tenantSlug: string;
  projectSlug: string;
}): Promise<WorkPackResponse> {
  /*
   * This build understands the question controls and the catalogues (ADR-042), and says so. A
   * build that did not would send nothing here and receive the pack it has always parsed, which
   * is how the handsets already in the field keep working while this one gains a calendar, a
   * numeric keypad and a territorial cascade.
   */
  return workPackResponseSchema.parse(
    await post("/api/field/v4/pack", {
      ...input,
      // What this build can read. `multiInstrument` is why a project running three delivered
      // sheets puts all three on the phone rather than only the first (migración 0065);
      // `looseCapture` is why it also carries the questionnaires that may be answered with no
      // predio at all (migración 0066). A server that predates either key ignores it, so an
      // installed older build and an older server both keep behaving exactly as they did.
      supports: SUPPORTS,
    }),
  );
}

/**
 * What this build of EIA Field can read, declared in one place.
 *
 * It is one constant and not two literals because the pack and the pull **must agree**: the pack
 * honoured `multiInstrument` and sent three instruments while the pull had no way to ask for them,
 * so every ordinary update after the first download answered about one campaign only and a device
 * holding three stopped hearing about two of them. One object, two call sites, no drift.
 */
const SUPPORTS = {
  controls: true,
  questionRules: true,
  /** This build knows that two questions can be answered together or not at all. */
  pairRules: true,
  multiInstrument: true,
  looseCapture: true,
  dataGeneration: true,
  captureRegime: true,
  /**
   * This build can read the owner the cartography names for a parcel (ADR-064).
   *
   * Declared rather than assumed, like every flag here: the pack's parcel object is `.strict()`,
   * so a server that sent `ownerReference` to a build that had never seen it would stop that
   * technician downloading work at all. Declaring it is also what makes the server read the
   * `pii.parcel_owner_reference` rows in the first place — a build that does not ask costs nothing.
   */
  ownerReference: true,
} as const;

/**
 * ## The ordering `dataGeneration` creates, which is not optional
 *
 * The pack and pull routes parse `supports` with a `.strict()` object, so a server that predates
 * the key **rejects the request with 400** rather than ignoring it — the same trap
 * `acceptsSchemaVersion` sprang on `fetchFieldMap`, and the same correction: a build carrying this
 * constant cannot download work from an older server at all.
 *
 * `questionRules` follows the same ordering: exclusive choices and locked inactive questions must
 * never be silently discarded to satisfy an older client's parser.
 *
 * So: **deploy the server, then distribute the application.** An environment is ready for this
 * build when its own `/api/field/v4/pack` answers 401 rather than 400 to a body carrying
 * `supports: { dataGeneration: true, questionRules: true }` — one command, not a memory.
 */

export async function pullWork(input: WorkPullRequest): Promise<WorkPullResponse> {
  // Parsed on the way **out** as well, against the same schema the route parses it with: a
  // request this client could not have formed is a bug found here rather than as a 400.
  return workPullResponseSchema.parse(
    await post(
      "/api/field/v4/pull",
      workPullRequestSchema.parse({
        // The same declaration the pack request makes, through the same constant. Without it the
        // server answers about the first instrument only, and a device holding three stops hearing
        // about two of them.
        supports: SUPPORTS,
        ...input,
      }),
    ),
  );
}

/**
 * The cartography for the caller's own work in one project.
 *
 * A **separate** call from the pack, deliberately: the pack's schemas are `.strict()` and travel
 * server → device, so a map inside one would be a parse error on every installed build. A build
 * that does not know about this endpoint simply never calls it.
 *
 * It is also separate in *time*: a technician downloads work far more often than cartography
 * changes, and a corridor is the largest thing on the wire. Asking for it explicitly is what makes
 * "download the map before you leave" a thing a person can do rather than a side effect.
 */
export async function fetchFieldMap(input: {
  tenantSlug: string;
  projectSlug: string;
}): Promise<FieldMapResponseV3> {
  /*
   * This build can read version 3 — every piece of a multi-part parcel, its holes, and the
   * reference background — so it says so, and the server answers in that version and no other.
   *
   * ## The ordering this creates, which is not optional
   *
   * `fieldMapRequestSchema` is `.strict()`, so a server that predates `acceptsSchemaVersion`
   * **rejects a request carrying it** with 400. An earlier comment here claimed such a server
   * would ignore the unknown field; that was wrong, and it mattered: it is the difference
   * between "safe in any order" and "the server must be deployed first".
   *
   * So: deploy the server, then distribute the application.
   *
   * An earlier version of this comment then said that every environment this repository controls
   * already served the field, "checked, not assumed". It was neither: #95 reached **staging
   * only**, and the three environments answered an unauthenticated probe like this on
   * 27 November 2026 —
   *
   *   | environment | body without the field | body with `acceptsSchemaVersion: 3` |
   *   |---|---|---|
   *   | `eia-demo.syntavera.dev`    | 401 | **400** |
   *   | `eia.syntavera.dev`         | 401 | **400** |
   *   | `eia-staging.syntavera.dev` | 401 | 401 |
   *
   * — so the demo and production builds of that day would have failed to download a map. Both
   * were deployed before this build was published. The rule stands and the claim does not: an
   * environment is safe for this build when its own `/api/field/v4/map` answers 401 rather than
   * 400 to that probe, which is one command and not a memory.
   */
  return fieldMapResponseV3Schema.parse(
    await post("/api/field/v4/map", {
      ...input,
      acceptsSchemaVersion: FIELD_MAP_SCHEMA_VERSION_BASEMAP,
    }),
  );
}

export async function pushWorkCommands(input: {
  tenantSlug: string;
  projectSlug: string;
  commands: ReadonlyArray<unknown>;
  /**
   * The base this batch was minted against (TD-166), when this device knows it.
   *
   * Sent on the **push** and not only asked for on the pull, because of the order a device
   * synchronises in: it sends before it fetches, so a phone that has not yet heard the base was
   * re-created would otherwise deliver a day's work into it and be told afterwards. With the token
   * here the server refuses the batch before writing anything, and the queue is set aside intact.
   *
   * Omitted entirely when unknown — a server reads absence as *this device cannot tell*, and
   * sending `null` would be a different claim as well as a parse error.
   */
  dataGeneration?: string | null;
}): Promise<V4SyncPushResponse> {
  const { dataGeneration, ...rest } = input;
  return v4SyncPushResponseSchema.parse(
    await post("/api/field/v4/sync", {
      ...rest,
      commands: [...input.commands],
      ...(dataGeneration === null || dataGeneration === undefined ? {} : { dataGeneration }),
    }),
  );
}

/**
 * Evidence of a delivery: its own namespace, and therefore its own two calls.
 *
 * Not `/api/field/media/*`, which writes into `field-media`. The namespaces are what keep a
 * delivery photograph out of every query written for a visit's photographs, and out of every
 * public route (ADR-041).
 */
export async function requestEvidenceIntent(input: {
  tenantSlug: string;
  projectSlug: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  /** Which base this device was minted against (TD-166), for the reason `requestMediaIntent` gives. */
  dataGeneration?: string | null;
}): Promise<EvidenceIntentResponse> {
  const { dataGeneration, ...rest } = input;
  return evidenceIntentResponseSchema.parse(
    await post("/api/field/v4/evidence/intent", {
      ...rest,
      ...(dataGeneration === null || dataGeneration === undefined ? {} : { dataGeneration }),
    }),
  );
}

export async function finalizeEvidenceUpload(input: {
  tenantSlug: string;
  projectSlug: string;
  intentId: string;
  objectKey: string;
}): Promise<EvidenceFinalizeResponse> {
  return evidenceFinalizeResponseSchema.parse(await post("/api/field/v4/evidence/finalize", input));
}
