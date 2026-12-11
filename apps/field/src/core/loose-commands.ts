import {
  FIELD_PACK_SCHEMA_VERSION_V4,
  FIELD_SYNC_PROTOCOL_VERSION_V4,
  type WireAnswer,
  type WireLocation,
} from "@eia/field-sync-contract";
import { z } from "zod";

/**
 * The four commands a loose capture sends, and the one rule they all share with the other six:
 * **`commandId` is minted once, at the moment of intent, and never regenerated.**
 *
 * ## Why the protocol version does not move
 *
 * `FIELD_SYNC_PROTOCOL_VERSION_V4` stays **4**. A new command *type* changes no existing meaning
 * — an older device simply never sends it, and an older server answers `rejected` for one it does
 * not know, which is a sentence rather than a parse failure deep inside a questionnaire. That is
 * the same reasoning `media.declare` was added under (OFFLINE_SYNC_PROTOCOL §3a); what forces a
 * bump is a **new field in a `.strict()` schema the other side already parses**, and there is
 * none here. The pack's new section is negotiated by `supports.looseCapture` instead.
 *
 * ## Why these payloads are validated here
 *
 * The commands are not members of the contract's `.strict()` union — deliberately, so an older
 * device cannot misparse one — exactly as `socialization.delivery.record` is not a member of v3's.
 * The v4 push request types its `commands` as `z.unknown()` for that reason. A payload this client
 * could not legitimately have formed is therefore a bug to find **here**, on the device, rather
 * than as a 400 after a four-hour drive, so each builder parses what it is about to queue.
 *
 * ## The context is a closed object
 *
 * `looseCaptureContextSchema` (the domain's, imported by the screens) is `.strict()` on the server
 * and the five fields below are the whole vocabulary. An unknown key is refused there, so none is
 * ever sent from here — and that closure is the control: it is where a respondent's name would
 * otherwise arrive, outside every protection SECURITY.md §10 describes.
 */

const uuid = z.string().uuid();

/** The closed context vocabulary, mirroring the domain's `looseCaptureContextSchema`. */
export const looseContextWireSchema = z.strictObject({
  placeReference: z.string().trim().min(1).max(200).optional(),
  communityLabel: z.string().trim().min(1).max(200).optional(),
  suggestedRoadLabel: z.string().trim().min(1).max(200).optional(),
  occurredOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  notes: z.string().trim().min(1).max(2000).optional(),
});
export type LooseContextWire = z.infer<typeof looseContextWireSchema>;

export interface LooseCommandContext {
  readonly appVersion: string;
  readonly deviceRevision: number;
  readonly occurredAt: Date;
  readonly newId: () => string;
}

/** A queued loose command, in the only shape the outbox and the push need to know about. */
export interface LooseCommand {
  readonly commandId: string;
  readonly type: string;
  readonly payload: unknown;
}

const envelopeSchema = z.strictObject({
  commandId: uuid,
  protocolVersion: z.literal(FIELD_SYNC_PROTOCOL_VERSION_V4),
  deviceRevision: z.number().int().nonnegative(),
  occurredAt: z.iso.datetime(),
  appVersion: z.string().min(1).max(40),
  packSchemaVersion: z.number().int().positive(),
});

function envelope(ctx: LooseCommandContext) {
  return {
    commandId: ctx.newId(),
    protocolVersion: FIELD_SYNC_PROTOCOL_VERSION_V4,
    deviceRevision: ctx.deviceRevision,
    occurredAt: ctx.occurredAt.toISOString(),
    appVersion: ctx.appVersion,
    packSchemaVersion: FIELD_PACK_SCHEMA_VERSION_V4,
  } as const;
}

const answersSchema = z.record(z.string().min(1), z.looseObject({ kind: z.string().min(1) }));

/**
 * The only regime a loose capture may declare today, and it is declared rather than inferred.
 *
 * `LIVE_OPERATIONAL` is refused **by name** on the server until the personal-data separation and
 * the review of SECURITY.md §10a are in place, so the device never offers the choice: a control
 * that could be set to a value the server rejects is a control that teaches a technician their
 * work was lost. When that gate opens this literal widens, and every row already written keeps
 * its honest label, because the regime was recorded per capture.
 */
export const LOOSE_DECLARED_REGIME = "DEMO_SIMULATION" as const;

export const looseOpenCommandSchema = envelopeSchema.extend({
  type: z.literal("loose.open"),
  payload: z.strictObject({
    captureId: uuid,
    surveyVersionId: uuid,
    declaredRegime: z.literal(LOOSE_DECLARED_REGIME),
    context: looseContextWireSchema,
  }),
});

export const looseDraftCommandSchema = envelopeSchema.extend({
  type: z.literal("loose.upsert_draft"),
  payload: z.strictObject({
    captureId: uuid,
    answers: answersSchema,
    context: looseContextWireSchema.optional(),
    /**
     * What the technician typed and this product could **not** read as an answer.
     *
     * Carried on a draft and deliberately **not** on a submit: a draft is unfinished work and
     * keeping the characters is how a reopen on any device shows the person what they were about
     * to correct. A submit is a statement, and a figure nobody can read is not one — the review
     * refuses the submission instead of sending the text as if it were a number.
     */
    editTexts: z.record(z.string().min(1), z.string().max(200)).optional(),
  }),
});

export const looseSubmitCommandSchema = envelopeSchema.extend({
  type: z.literal("loose.submit"),
  payload: z.strictObject({
    captureId: uuid,
    answers: answersSchema,
    context: looseContextWireSchema.optional(),
  }),
});

export const looseMediaDeclareCommandSchema = envelopeSchema.extend({
  type: z.literal("loose.media.declare"),
  payload: z.strictObject({
    captureId: uuid,
    localId: uuid,
    mimeType: z.string().min(1).max(100),
    byteSize: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    capturedAt: z.iso.datetime(),
    kind: z.enum(["parcel", "affectation", "access", "other"]),
    note: z.string().max(300).optional(),
    location: z
      .strictObject({
        latitude: z.number(),
        longitude: z.number(),
        accuracyM: z.number().nullable(),
        capturedAt: z.iso.datetime(),
      })
      .optional(),
  }),
});

export function looseOpenCommand(
  ctx: LooseCommandContext,
  input: {
    readonly captureId: string;
    readonly surveyVersionId: string;
    readonly context: LooseContextWire;
  },
): LooseCommand {
  return looseOpenCommandSchema.parse({
    ...envelope(ctx),
    type: "loose.open",
    payload: {
      captureId: input.captureId,
      surveyVersionId: input.surveyVersionId,
      declaredRegime: LOOSE_DECLARED_REGIME,
      context: input.context,
    },
  });
}

export function looseDraftCommand(
  ctx: LooseCommandContext,
  input: {
    readonly captureId: string;
    readonly answers: Readonly<Record<string, WireAnswer>>;
    readonly context: LooseContextWire;
    readonly editTexts: Readonly<Record<string, string>>;
  },
): LooseCommand {
  return looseDraftCommandSchema.parse({
    ...envelope(ctx),
    type: "loose.upsert_draft",
    payload: {
      captureId: input.captureId,
      answers: input.answers,
      context: input.context,
      // Omitted rather than sent empty: `exactOptionalPropertyTypes` draws that distinction and so
      // does the server, where absence means *this draft has nothing unreadable in it*.
      ...(Object.keys(input.editTexts).length === 0 ? {} : { editTexts: input.editTexts }),
    },
  });
}

export function looseSubmitCommand(
  ctx: LooseCommandContext,
  input: {
    readonly captureId: string;
    readonly answers: Readonly<Record<string, WireAnswer>>;
    readonly context: LooseContextWire;
  },
): LooseCommand {
  return looseSubmitCommandSchema.parse({
    ...envelope(ctx),
    type: "loose.submit",
    payload: {
      captureId: input.captureId,
      answers: input.answers,
      context: input.context,
    },
  });
}

/**
 * Declare a photograph whose bytes are already stored and verified.
 *
 * `localId` comes from the row rather than from `newId()`, for the reason `mediaDeclareCommand`
 * gives: `commandId` identifies *this attempt to tell the server* and `localId` identifies *the
 * photograph*, so a device that lost its outbox and re-formed the command still describes one.
 *
 * The `sha256` is of the bytes on disk, computed on the device. The server computed its own from
 * the bytes it read back at finalize (ADR-031), which is what lets it match this declaration to a
 * stored object within one project and namespace — and why an `ETag` would not do.
 */
export function looseMediaDeclareCommand(
  ctx: LooseCommandContext,
  input: {
    readonly captureId: string;
    readonly localId: string;
    readonly mimeType: string;
    readonly byteSize: number;
    readonly sha256: string;
    readonly capturedAt: string;
    readonly kind: "parcel" | "affectation" | "access" | "other";
    readonly note: string | null;
    readonly location: WireLocation | null;
  },
): LooseCommand {
  return looseMediaDeclareCommandSchema.parse({
    ...envelope(ctx),
    type: "loose.media.declare",
    payload: {
      captureId: input.captureId,
      localId: input.localId,
      mimeType: input.mimeType,
      byteSize: input.byteSize,
      sha256: input.sha256,
      capturedAt: input.capturedAt,
      kind: input.kind,
      ...(input.note === null ? {} : { note: input.note }),
      ...(input.location === null ? {} : { location: input.location }),
    },
  });
}

/** The four types, so the outbox and the settlement cannot disagree about what is a loose command. */
export const LOOSE_COMMAND_TYPES = [
  "loose.open",
  "loose.upsert_draft",
  "loose.submit",
  "loose.media.declare",
] as const;

export function isLooseCommandType(type: string): boolean {
  return (LOOSE_COMMAND_TYPES as ReadonlyArray<string>).includes(type);
}
