import { deriveTemporaryFolio } from "@eia/domain/mobile";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isLooseCommandType, LOOSE_COMMAND_TYPES } from "../src/core/loose-commands";
import { temporaryDeclareCommand, temporaryLinkCommand } from "../src/core/loose-commands";
import { enqueue, pendingCommands } from "../src/db/repo";
import {
  declareTemporaryParcelLocally,
  listTemporaryParcels,
  markTemporaryDeclared,
  readLiveLooseLink,
  recordLooseLinkLocally,
  settleLooseLink,
  settleTemporaryParcel,
} from "../src/db/temporary-repo";
import { openTestDatabase, type LocalTestDatabase } from "./support/local-db";

/**
 * A parcel the delivered cartography does not have, on the phone that declared it (ADR-051).
 *
 * The scenario is a technician walking a corridor with no signal. They reach a house that is not in
 * the dataset their pack carries, declare a placeholder, read its folio aloud, write it on a paper
 * sheet, interview the household and attach the interview to the folio — all of it before any
 * server has heard of any of it.
 *
 * What is asserted:
 *
 * - **the folio is derived, not handed out**, so the one on the paper sheet is the one the server
 *   will hold, and a retry carries the same one;
 * - **ten placeholders are ten rows and no parcel code**, because nothing here writes one and there
 *   is nowhere in the row to put one;
 * - **nothing is deduplicated.** Two declarations at the same gate are two placeholders;
 * - a placement is recorded locally **before** it is queued, and is readable while unacknowledged;
 * - the server's answer settles the placement and **not the interview**.
 */
const UUID = (n: number) => `018f6f1a-4b2c-7d66-8e37-9a0b1c2d3e${String(n).padStart(2, "0")}`;

let local: LocalTestDatabase;

beforeEach(() => {
  local = openTestDatabase();
});
afterEach(() => {
  local.close();
});

/*
 * A fresh `commandId` per act, because that is the rule the outbox is built on: one identifier per
 * intent, minted once, never regenerated. Two acts sharing one would be one retry of one command.
 */
let minted = 90;
const context = {
  appVersion: "0.1.0",
  deviceRevision: 0,
  occurredAt: new Date("2026-12-12T15:00:00.000Z"),
  newId: () => UUID((minted += 1)),
};

async function declare(n: number) {
  const id = UUID(n);
  await declareTemporaryParcelLocally(local.db, {
    id,
    folio: deriveTemporaryFolio(id),
    tenantSlug: "consultora",
    projectSlug: "bramadora",
    technicianUserId: "tecnico-1",
    declaredRegime: "DEMO_SIMULATION",
    context: { placeReference: "Casa junto a la quebrada", communityLabel: "La Bramadora" },
    declaredOn: "2026-12-12",
    notes: null,
    latitude: null,
    longitude: null,
    accuracyM: null,
    locationOutcome: "not_attempted",
    locationMocked: null,
  });
  return id;
}

describe("the folio", () => {
  it("is derived from the identifier, so a retry reads the same one", () => {
    const id = UUID(10);
    expect(deriveTemporaryFolio(id)).toBe(deriveTemporaryFolio(id));
    expect(deriveTemporaryFolio(id)).toMatch(/^TMP-[0-9A-HJKMNP-TV-Z]{6}$/);
  });

  it("is not a parcel code, and nothing on the device can turn it into one", async () => {
    const id = await declare(10);
    const rows = await listTemporaryParcels(local.db);
    expect(rows[0]?.folio).toBe(deriveTemporaryFolio(id));
    // There is no column to put one in. Asserted against the table itself rather than hoped for.
    const columns = local.raw
      .prepare(`select name from pragma_table_info('local_temporary_parcel')`)
      .all() as unknown as ReadonlyArray<{ name: string }>;
    const names = columns.map((column) => column.name);
    expect(names).not.toContain("parcel_code");
    expect(names.some((name) => name.includes("parcel_code"))).toBe(false);
  });
});

describe("ten placeholders declared at ten gates", () => {
  it("are ten rows, never merged by a coincidence of words", async () => {
    for (let n = 10; n < 20; n += 1) await declare(n);
    const rows = await listTemporaryParcels(local.db);
    expect(rows.length).toBe(10);
    // Every one carries the same place text, which is exactly the coincidence that must not merge.
    expect(new Set(rows.map((row) => row.context.placeReference)).size).toBe(1);
    expect(new Set(rows.map((row) => row.folio)).size).toBe(10);
  });

  it("start as this phone's own statement and nothing more", async () => {
    await declare(10);
    const [row] = await listTemporaryParcels(local.db);
    expect(row?.state).toBe("PENDING_PUSH");
    expect(row?.syncedAt).toBeNull();
    expect(row?.linkedCaptures).toBe(0);
  });
});

describe("declaring and placing, offline", () => {
  it("queues one command per act, each on the shared outbox", async () => {
    const id = await declare(10);
    const declared = temporaryDeclareCommand(context, {
      temporaryParcelId: id,
      context: { placeReference: "Casa junto a la quebrada" },
      declaredOn: "2026-12-12",
      notes: null,
      location: null,
      locationOutcome: "not_attempted",
    });
    await enqueue(local.db, {
      command: declared,
      entityKind: "temporary",
      entityLocalId: id,
    });
    await markTemporaryDeclared(local.db, id, declared.commandId);

    const placement = temporaryLinkCommand(context, {
      captureId: UUID(50),
      temporaryParcelId: id,
      reason: "La entrevista es de la casa que declaré en este recorrido.",
    });
    await recordLooseLinkLocally(local.db, {
      id: UUID(60),
      captureId: UUID(50),
      temporaryParcelId: id,
      reason: "La entrevista es de la casa que declaré en este recorrido.",
      commandId: placement.commandId,
    });
    await enqueue(local.db, {
      command: placement,
      entityKind: "temporary-link",
      entityLocalId: UUID(50),
    });

    const outbox = await pendingCommands(local.db, 10);
    expect(outbox.map((row) => row.commandType)).toEqual(["temporary.declare", "temporary.link"]);
    expect(outbox.map((row) => row.entityKind)).toEqual(["temporary", "temporary-link"]);

    // Readable while nobody has acknowledged it, which is what the card has to be able to say.
    const live = await readLiveLooseLink(local.db, UUID(50));
    expect(live?.state).toBe("PENDING_PUSH");
    expect(live?.serverLinkId).toBeNull();
    expect(live?.temporaryParcelId).toBe(id);

    expect((await listTemporaryParcels(local.db))[0]?.linkedCaptures).toBe(1);
  });

  it("both types are loose commands, so the settlement recognises them as its own", () => {
    expect(isLooseCommandType("temporary.declare")).toBe(true);
    expect(isLooseCommandType("temporary.link")).toBe(true);
    expect(LOOSE_COMMAND_TYPES).toContain("temporary.link");
  });
});

describe("what the server answers", () => {
  it("backs up the placeholder, and says so in words a technician reads", async () => {
    const id = await declare(10);
    await settleTemporaryParcel(local.db, id, { state: "DECLARED", message: "TMP-ABC123" });
    const [row] = await listTemporaryParcels(local.db);
    expect(row?.state).toBe("DECLARED");
    expect(row?.syncedAt).not.toBeNull();
  });

  it("keeps a refused placeholder on the phone, with every field it was given", async () => {
    const id = await declare(10);
    await settleTemporaryParcel(local.db, id, {
      state: "SYNC_ERROR",
      message: "temporary_parcel_not_open",
    });
    const [row] = await listTemporaryParcels(local.db);
    expect(row?.state).toBe("SYNC_ERROR");
    expect(row?.context.placeReference).toBe("Casa junto a la quebrada");
    expect(row?.syncedAt).toBeNull();
  });

  it("settles the placement by its command, and remembers the link a withdrawal would name", async () => {
    const id = await declare(10);
    const commandId = UUID(70);
    await recordLooseLinkLocally(local.db, {
      id: UUID(60),
      captureId: UUID(50),
      temporaryParcelId: id,
      reason: "Pertenece a la casa declarada hoy.",
      commandId,
    });
    await settleLooseLink(local.db, commandId, {
      state: "RECORDED",
      serverLinkId: UUID(80),
      message: UUID(80),
    });
    const live = await readLiveLooseLink(local.db, UUID(50));
    expect(live?.state).toBe("RECORDED");
    expect(live?.serverLinkId).toBe(UUID(80));
  });
});
