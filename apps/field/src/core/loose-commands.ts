import {
  FIELD_PACK_SCHEMA_VERSION_V4,
  FIELD_SYNC_PROTOCOL_VERSION_V4,
  looseDraftCommandSchema,
  looseMediaCommandSchema,
  looseOpenCommandSchema,
  looseSubmitCommandSchema,
  temporaryDeclareCommandSchema,
  temporaryLinkCommandSchema,
  type LooseCaptureContextWire,
  type LooseCaptureCommand,
  type TemporaryParcelContextWire,
  type WireAnswer,
  type WireLocation,
  type LooseDeclaredRegime,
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
  /**
   * What this project's captures are, as the server last told this phone (TD-189).
   *
   * Optional, and absent means `DEMO_SIMULATION` — the regime this application declared for every
   * capture until the pack began carrying the answer. A caller that does not pass it therefore
   * behaves exactly as this code did yesterday, which is the direction a missing value must fail
   * in: declaring a real interview because nobody said otherwise is the one mistake invariant 4
   * exists to prevent.
   */
  readonly captureRegime?: LooseDeclaredRegime | undefined;
}

/**
 * The regime a command will declare: what the server said, or the simulation when nobody said.
 *
 * One function and not a literal at each call site, so there is exactly one place where *absent*
 * is turned into a value — and so a reader looking for «where does this phone decide a capture is
 * real?» finds one answer.
 */
export function declaredRegimeOf(ctx: LooseCommandContext): LooseDeclaredRegime {
  return ctx.captureRegime ?? LOOSE_DECLARED_REGIME;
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
 * What a capture declares when **nobody has said otherwise** — and it stays the simulation.
 *
 * This was the only value a device could ever declare: `LIVE_OPERATIONAL` was refused by name on
 * the server whatever the caller's role, so offering the choice would have taught a technician
 * their work was lost. Migration 0084 and ADR-057 made the answer a property of the project — an
 * authorization somebody recorded, or none — and the pack now carries it (TD-189).
 *
 * It did not become a global switch. It became the **default when the phone has not been told**:
 * an application that has not been rebuilt, a server that predates the field, a project nobody
 * authorized. Each of those is a capture that must be filed as what it honestly is, and the
 * server refuses the other direction rather than correcting it.
 *
 * A row already written keeps the label it was given. Nothing here rewrites provenance.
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
      declaredRegime: declaredRegimeOf(ctx),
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

/**
 * Declare a parcel the delivered cartography does not have, from where it is (ADR-051).
 *
 * The identifier is minted once, here, and the folio is **derived** from it — `deriveTemporaryFolio`
 * is the same function the server runs — so the folio a technician writes on a sheet in a plaza
 * with no signal is the folio the server will hold. No round trip, no renumbering, the same folio
 * on a retry.
 *
 * The position is the technician's own and optional: it suggests where this is and never decides
 * it. `locationOutcome` says why there is none when there is none, because *the platform refused*
 * and *there was no fix* are different facts and neither of them is a coordinate.
 */
export function temporaryDeclareCommand(
  ctx: LooseCommandContext,
  input: {
    readonly temporaryParcelId: string;
    readonly context: TemporaryParcelContextWire;
    readonly declaredOn: string;
    readonly notes: string | null;
    readonly location: WireLocation | null;
    readonly locationOutcome: "not_attempted" | "captured" | "denied" | "unavailable";
  },
): LooseCaptureCommand {
  return temporaryDeclareCommandSchema.parse({
    ...envelope(ctx),
    type: "temporary.declare",
    payload: {
      temporaryParcelId: input.temporaryParcelId,
      declaredRegime: declaredRegimeOf(ctx),
      context: input.context,
      declaredOn: input.declaredOn,
      ...(input.notes === null ? {} : { notes: input.notes }),
      location: input.location,
      locationOutcome: input.locationOutcome,
    },
  });
}

/**
 * Say that a loose interview belongs to a placeholder.
 *
 * Its own command rather than a third destination inside `loose.link`, for the reason the contract
 * states: widening that strict payload would break the parse of a build already in somebody's
 * pocket. The link identifier comes back in the result, and withdrawing it is the unchanged
 * `loose.link.withdraw` — a withdrawal names a link, not a kind of destination.
 */
export function temporaryLinkCommand(
  ctx: LooseCommandContext,
  input: {
    readonly captureId: string;
    readonly temporaryParcelId: string;
    readonly reason: string;
  },
): LooseCaptureCommand {
  return temporaryLinkCommandSchema.parse({
    ...envelope(ctx),
    type: "temporary.link",
    payload: {
      captureId: input.captureId,
      temporaryParcelId: input.temporaryParcelId,
      reason: input.reason,
    },
  });
}

/**
 * Every type the outbox and the settlement must agree is a loose command.
 *
 * `temporary.declare` and `temporary.link` are here even though a placeholder is not a capture:
 * they travel on the same queue, through the same endpoint, and a type missing from this list is
 * a command the settlement would not recognise as its own.
 */
export const LOOSE_COMMAND_TYPES = [
  "loose.open",
  "loose.upsert_draft",
  "loose.submit",
  "loose.media.declare",
  "loose.link",
  "loose.link.withdraw",
  "temporary.declare",
  "temporary.link",
] as const;

export function isLooseCommandType(type: string): boolean {
  return (LOOSE_COMMAND_TYPES as ReadonlyArray<string>).includes(type);
}
