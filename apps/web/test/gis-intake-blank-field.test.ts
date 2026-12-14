import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * A blank required field in the cartography delivery form is a reparo, not a crash.
 *
 * The form asks for a SHA-256 of the package and a reception date, both computed outside the
 * product, and sends whatever has been typed. Both actions applied their schema with `.parse`
 * **outside** the `try`, so a blank one left as an uncaught `ZodError`: HTTP 500, React error #441,
 * and the whole surface replaced by «A server error occurred» — with the delivery, the file and the
 * rest of the form gone. The same error one line further in already had its message.
 *
 * This is the only form in the product whose required values a person has to obtain elsewhere, so
 * it is the only one where arriving with one missing is ordinary rather than a bug in a caller.
 * Read as source because a server action cannot be invoked from a unit test.
 */
const FILE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "lib", "gis-intake-actions.ts");

describe("the cartography delivery form answers instead of dying", () => {
  const source = readFileSync(FILE, "utf8");

  it("validates with safeParse in both actions", () => {
    expect(source.match(/safeParse\(raw\)/g) ?? []).toHaveLength(2);
  });

  it("no longer throws the payload out of the action", () => {
    expect(source).not.toMatch(/deliverySchema\.parse\(raw\)/);
    expect(source).not.toMatch(/\.strict\(\)\s*\n?\s*\.parse\(raw\)/);
  });

  it("answers with the message the catch block already used", () => {
    const answers = source.match(/return \{ ok: false, error: t\("actions\.checkPayload"\) \}/g);
    expect((answers ?? []).length).toBeGreaterThanOrEqual(4);
  });
});
