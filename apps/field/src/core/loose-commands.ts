import {
  FIELD_PACK_SCHEMA_VERSION_V4,
  FIELD_SYNC_PROTOCOL_VERSION_V4,
  looseDraftCommandSchema,
  looseMediaCommandSchema,
  looseOpenCommandSchema,
  looseSubmitCommandSchema,
  type LooseCaptureContextWire,
  type LooseCaptureCommand,
  type WireAnswer,
  type WireLocation,
} from "@eia/field-sync-contract";

/**
 * The four commands a loose capture sends, built against **the contract's own schemas**.
 *
 * ## Why these parse rather than merely construct
 *
 * The schemas are `.strict()` and they are the same objects the route parses, so a payload this
 * client could not legitimately have formed is a bug found **here**, on the device, rather than as
 * a 400 after a four-hour drive. Imported rather than restated for the reason v4 reuses v3's
 * assignment schema: two definitions of one fact, and the one that drifted would be found on a
 * phone.
 *
 * ## The one rule all four share
 *
 * `commandId` is minted once, at the moment of intent, and never regenerated. That is what makes a
 * retry one interview and one photograph rather than two.
 *
 * ## Why the protocol version does not move
 *
 * `FIELD_SYNC_PROTOCOL_VERSION_V4` stays **4**. A new command *type* changes no existing meaning —
 * an older device never sends it, and an older server answers `rejected` for one it does not know,
 * which is a sentence rather than a parse failure deep inside a questionnaire. What forces a bump
 * is a new field in a `.strict()` schema the other side already parses, and there is none: the
 * pack's new section is negotiated by `supports.looseCapture`.
 */

export type LooseContextWire = LooseCaptureContextWire;

export interface LooseCommandContext {
  readonly appVersion: string;
  readonly deviceRevision: number;
  readonly occurredAt: Date;
  readonly newId: () => string;
}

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

/**
 * The only regime a loose capture may declare today, and it is declared rather than inferred.
 *
 * `LIVE_OPERATIONAL` is refused **by name** on the server until the personal-data separation and
 * the review of SECURITY.md §10a are in place, so the device never offers the choice: a control
 * that could be set to a value the server always rejects is a control that teaches a technician
 * their work was lost. When that gate opens this literal widens, and every row already written
 * keeps the honest label it was given, because the regime was recorded per capture.
 */
export const LOOSE_DECLARED_REGIME = "DEMO_SIMULATION" as const;

export function looseOpenCommand(
  ctx: LooseCommandContext,
  input: {
    readonly captureId: string;
    readonly surveyVersionId: string;
    readonly context: LooseContextWire;
  },
): LooseCaptureCommand {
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
): LooseCaptureCommand {
  return looseDraftCommandSchema.parse({
    ...envelope(ctx),
    type: "loose.upsert_draft",
    payload: {
      captureId: input.captureId,
      answers: input.answers,
      context: input.context,
      /*
       * What the technician typed and this product could **not** read as an answer.
       *
       * Carried on a draft and deliberately **not** on a submit. A draft is unfinished work, and
       * the server stores these per question so a reopen — on this device or after a reinstall —
       * shows the person the characters they were about to correct. A submit is a statement, and a
       * figure nobody can read is not one: the review refuses the submission instead of promoting
       * invalid text to a final answer.
       *
       * Omitted rather than sent empty: `exactOptionalPropertyTypes` draws that distinction and so
       * does the server, where absence means *this draft has nothing unreadable in it*.
       */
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
): LooseCaptureCommand {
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
 * Declare a photograph whose bytes are already stored, by the **identifier** the store gave it.
 *
 * `storedObjectId` and not a hash. By the time this command is formed the bytes have been through
 * intent → PUT → finalize, which is what verified the format and the size and computed the
 * SHA-256, and finalize handed back the stored object's id. Matching by hash within a project and
 * namespace would be a second, weaker way of identifying a row that already has an identifier —
 * and two photographs of identical bytes would be ambiguous under it.
 *
 * `localId` comes from the row rather than from `newId()`: `commandId` identifies *this attempt to
 * tell the server* and `localId` identifies *the photograph*, so a device that lost its outbox and
 * re-formed the command still describes one.
 *
 * The three provenance fields are the protocol's own, `locationMocked` included — every position an
 * emulator reports is mocked, and that is a fact to record rather than a conclusion of ours.
 */
export function looseMediaDeclareCommand(
  ctx: LooseCommandContext,
  input: {
    readonly captureId: string;
    readonly localId: string;
    readonly storedObjectId: string;
    readonly kind: "parcel" | "affectation" | "access" | "other";
    readonly capturedAt: string;
    readonly note: string | null;
    readonly location: WireLocation | null;
    readonly locationOutcome: "captured" | "denied" | "unavailable" | "timed_out" | "not_attempted";
    readonly locationMocked: boolean | null;
    readonly locationSource: string | null;
  },
): LooseCaptureCommand {
  return looseMediaCommandSchema.parse({
    ...envelope(ctx),
    type: "loose.media.declare",
    payload: {
      captureId: input.captureId,
      localId: input.localId,
      storedObjectId: input.storedObjectId,
      kind: input.kind,
      capturedAt: input.capturedAt,
      note: input.note,
      location: input.location,
      locationOutcome: input.locationOutcome,
      locationMocked: input.locationMocked,
      locationSource: input.locationSource,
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
