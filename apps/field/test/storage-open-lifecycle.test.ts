import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **The productive open, driven.**
 *
 * `storage-open.test.ts` asserts the *decision* — what a failed attempt should do next — over
 * `planStorageOpenRetry`, which is real code. Its other three blocks exercised **local copies** of
 * `attemptOpen` and of the shared-open memoisation written inside the test file: they described
 * the intended shape and could not fail if the shipped functions stopped having it.
 *
 * These run `openLocalDatabase` and `discardLocalDatabase` themselves, with only the native
 * boundary replaced — `expo-sqlite`, `expo-secure-store`, `expo-crypto`. Every assertion below
 * fails if the productive lifecycle is reverted.
 *
 * Nothing here touches a real database, a real keystore or a real device.
 */

interface FakeDb {
  readonly id: number;
  closed: boolean;
  readonly statements: string[];
  execAsync(sql: string): Promise<void>;
  getFirstAsync<T>(sql: string): Promise<T | null>;
  runAsync(...args: unknown[]): Promise<void>;
  withTransactionAsync(work: () => Promise<void>): Promise<void>;
  closeAsync(): Promise<void>;
}

/** What the native layer is told to do on the next open. */
let behaviour: {
  /** A statement whose execution throws, matched as a substring. */
  failOn: string | null;
  /** Whether `pragma cipher_version` answers like a SQLCipher build. */
  encrypted: boolean;
  /** Fail the open call itself, before any handle exists. */
  failOpen: Error | null;
  /** Hold the open until released, so two callers can overlap on one attempt. */
  gate: Promise<void> | null;
};

const opened: FakeDb[] = [];
let nextId = 0;

function makeDb(): FakeDb {
  const db: FakeDb = {
    id: ++nextId,
    closed: false,
    statements: [],
    async execAsync(sql: string) {
      db.statements.push(sql);
      if (behaviour.failOn !== null && sql.includes(behaviour.failOn)) {
        throw new Error(`Call to function 'NativeDatabase.execAsync' has been rejected: ${sql}`);
      }
    },
    async getFirstAsync<T>(sql: string): Promise<T | null> {
      if (sql.includes("cipher_version")) {
        return (behaviour.encrypted ? { cipher_version: "4.5.6 community" } : {}) as T;
      }
      if (sql.includes("schema_version")) return null;
      return null;
    },
    async runAsync() {},
    async withTransactionAsync(work: () => Promise<void>) {
      await work();
    },
    async closeAsync() {
      db.closed = true;
    },
  };
  return db;
}

const secureStore = new Map<string, string>();
const deleted: string[] = [];

vi.mock("expo-sqlite", () => ({
  openDatabaseAsync: async () => {
    if (behaviour.gate !== null) await behaviour.gate;
    if (behaviour.failOpen !== null) throw behaviour.failOpen;
    const db = makeDb();
    opened.push(db);
    return db;
  },
  deleteDatabaseAsync: async (name: string) => {
    deleted.push(name);
  },
}));

vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: "when-unlocked",
  getItemAsync: async (k: string) => secureStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => {
    secureStore.set(k, v);
  },
  deleteItemAsync: async (k: string) => {
    secureStore.delete(k);
  },
}));

vi.mock("expo-crypto", () => ({
  getRandomBytes: (n: number) => new Uint8Array(n).fill(7),
}));

const mod = await import("../src/db/open");
const { discardLocalDatabase, wipeLocalData, KEY_ALIAS, DATABASE_NAME } = mod;
/**
 * The productive function, read back as what the native double actually returns.
 *
 * `openLocalDatabase` is typed against `SQLiteDatabase`; what it hands back here is the fake above,
 * and the assertions are about that object's own bookkeeping — whether it was closed, and which
 * statements ran on it. The cast is at the boundary of the mock and nowhere else: the function
 * under test is the shipped one, imported from `src`.
 */
const openLocalDatabase = mod.openLocalDatabase as unknown as () => Promise<FakeDb>;

beforeEach(async () => {
  behaviour = { failOn: null, encrypted: true, failOpen: null, gate: null };
  opened.length = 0;
  deleted.length = 0;
  nextId = 0;
  secureStore.clear();
  // Each test starts with nothing held, whatever the previous one left behind.
  await discardLocalDatabase();
});

describe("a failed attempt closes the connector it opened", () => {
  it("closes it when the key statement fails, and reports the original error", async () => {
    behaviour.failOn = "pragma key";
    await expect(openLocalDatabase()).rejects.toThrow(/NativeDatabase/);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.closed).toBe(true);
  });

  it("closes it when a later statement fails", async () => {
    behaviour.failOn = "journal_mode";
    await expect(openLocalDatabase()).rejects.toThrow(/NativeDatabase/);
    expect(opened[0]!.closed).toBe(true);
  });

  it("leaves it open when the attempt succeeds", async () => {
    const db = await openLocalDatabase();
    expect(opened).toHaveLength(1);
    expect(opened[0]!.closed).toBe(false);
    expect(db).toBe(opened[0]);
  });

  it("keys the connection before anything else runs on it", async () => {
    await openLocalDatabase();
    expect(opened[0]!.statements[0]).toContain("pragma key");
  });
});

describe("an unencrypted database is refused, and nothing is degraded or deleted", () => {
  it("refuses when the build has no SQLCipher", async () => {
    behaviour.encrypted = false;
    await expect(openLocalDatabase()).rejects.toMatchObject({
      name: "LocalDatabaseNotEncrypted",
    });
  });

  it("closes the connector and keeps the file and the key", async () => {
    behaviour.encrypted = false;
    await expect(openLocalDatabase()).rejects.toThrow();
    expect(opened[0]!.closed).toBe(true);
    expect(deleted).toHaveLength(0);
    expect(secureStore.has(KEY_ALIAS)).toBe(true);
  });

  it("never falls back to an unencrypted open", async () => {
    behaviour.encrypted = false;
    await expect(openLocalDatabase()).rejects.toThrow();
    // One attempt, one connector. A second would be the fallback this must not have.
    expect(opened).toHaveLength(1);
  });
});

describe("two callers, one attempt", () => {
  it("share the connector rather than opening two", async () => {
    let release = () => {};
    behaviour.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = openLocalDatabase();
    const second = openLocalDatabase();
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    expect(opened).toHaveLength(1);
  });

  it("gives a later caller the connector that is already open", async () => {
    const a = await openLocalDatabase();
    const b = await openLocalDatabase();
    expect(b).toBe(a);
    expect(opened).toHaveLength(1);
  });

  /**
   * The remount case, which is why the handle is held here rather than by the caller.
   *
   * A cancelled effect used to close the handle it received. Both effects receive the same one, so
   * the departing effect closed the connector the live effect had just stored. Here: a second
   * caller arrives, the first "cancels" — which, in the shipped provider, now means it returns
   * without closing — and the connector the second holds is still open.
   */
  it("a caller that walks away does not take the connector with it", async () => {
    const shared = await openLocalDatabase();
    const stillHeld = await openLocalDatabase();
    expect(stillHeld).toBe(shared);
    expect(shared.closed).toBe(false);
  });
});

describe("discarding before a retry", () => {
  it("closes the connector and opens a fresh one on the next attempt", async () => {
    const first = await openLocalDatabase();
    await discardLocalDatabase();
    expect(first.closed).toBe(true);
    const second = await openLocalDatabase();
    expect(second).not.toBe(first);
    expect(opened).toHaveLength(2);
    expect(opened[1]!.closed).toBe(false);
  });

  it("never leaves the previous connector open while the next one is being opened", async () => {
    const first = await openLocalDatabase();
    await discardLocalDatabase();
    await openLocalDatabase();
    const alive = opened.filter((db) => !db.closed);
    expect(alive).toHaveLength(1);
    expect(alive[0]).not.toBe(first);
  });

  it("keeps the key, the file and therefore the drafts, photographs and queue", async () => {
    await openLocalDatabase();
    const key = secureStore.get(KEY_ALIAS);
    await discardLocalDatabase();
    expect(secureStore.get(KEY_ALIAS)).toBe(key);
    expect(deleted).toHaveLength(0);
  });

  it("tolerates a connector that cannot be closed, because that is the broken case", async () => {
    const db = await openLocalDatabase();
    db.closeAsync = async () => {
      throw new Error("Call to function 'NativeDatabase.closeAsync' has been rejected");
    };
    await expect(discardLocalDatabase()).resolves.toBeUndefined();
    // And the next open still produces a new connector rather than returning the broken one.
    const next = await openLocalDatabase();
    expect(next).not.toBe(db);
  });

  it("does nothing when there is nothing held", async () => {
    await expect(discardLocalDatabase()).resolves.toBeUndefined();
    expect(opened).toHaveLength(0);
  });

  it("recovers automatically: a transient failure, then a clean open", async () => {
    behaviour.failOn = "journal_mode";
    await expect(openLocalDatabase()).rejects.toThrow(/NativeDatabase/);
    await discardLocalDatabase();
    behaviour.failOn = null;
    const db = await openLocalDatabase();
    expect(db.closed).toBe(false);
    // The encryption guarantee is not relaxed by the retry.
    expect(db.statements[0]).toContain("pragma key");
    expect(deleted).toHaveLength(0);
    expect(secureStore.has(KEY_ALIAS)).toBe(true);
  });

  it("reuses the same key across a failure and its recovery", async () => {
    behaviour.failOn = "journal_mode";
    await expect(openLocalDatabase()).rejects.toThrow();
    const afterFailure = secureStore.get(KEY_ALIAS);
    await discardLocalDatabase();
    behaviour.failOn = null;
    await openLocalDatabase();
    expect(secureStore.get(KEY_ALIAS)).toBe(afterFailure);
  });
});

describe("signing out is the one path that deletes", () => {
  it("drops the file and the key, and stops handing out the old connector", async () => {
    const db = await openLocalDatabase();
    await wipeLocalData(db as never);
    expect(db.closed).toBe(true);
    expect(deleted).toEqual([DATABASE_NAME]);
    expect(secureStore.has(KEY_ALIAS)).toBe(false);
    const next = await openLocalDatabase();
    expect(next).not.toBe(db);
  });
});
