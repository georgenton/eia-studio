import { PayloadRejected } from "@eia/domain";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A validation message is copy, and copy does not live down here.
 *
 * On 11 December 2026, filling in a document upload with an empty *Procedencia* answered
 * **"Too small: expected string to have >=3 characters"** on a screen whose every other word is
 * Spanish. The cause was not a missing translation: the boundaries folded the schema library's
 * English prose into the error message, the web actions returned that message verbatim, and the
 * localized branch sitting right below in the same `catch` was unreachable for those paths.
 *
 * ADR-029's rule is that the layers below hold no copy and the catalogue holds everything a reader
 * sees. An error message that reaches a screen is something a reader sees.
 */
describe("a rejected payload carries field paths, not prose", () => {
  it("names the fields and quotes none of the library's words", () => {
    const schema = z.object({ sourceNote: z.string().min(3), size: z.number() }).strict();
    const parsed = schema.safeParse({ sourceNote: "", size: "no" });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;

    const error = new PayloadRejected(parsed.error.issues.map((i) => i.path.join(".")));
    expect(error.fields).toContain("sourceNote");
    expect(error.fields).toContain("size");

    // The exact sentence that reached the screen, and the shapes it comes in.
    expect(error.message).not.toMatch(/Too small|expected|Invalid|Required|characters/i);
    for (const issue of parsed.error.issues) {
      expect(error.message).not.toContain(issue.message);
    }
  });

  it("says something even when the whole payload is the wrong shape", () => {
    // A path-less issue must not produce an empty, meaningless message.
    expect(new PayloadRejected([]).message.trim().length).toBeGreaterThan(0);
  });

  it("is still an InvalidInput, so every existing boundary keeps refusing it", () => {
    const error: unknown = new PayloadRejected(["a"]);
    expect(error).toBeInstanceOf(PayloadRejected);
    expect((error as PayloadRejected).code).toBe("INVALID_INPUT");
  });
});

/**
 * The regression guard: no boundary may fold a schema library's messages into an error again.
 *
 * This is a source assertion rather than a behavioural one because the failure is invisible at
 * runtime — the English text is a perfectly valid string, and every test that only checks "it
 * refused" passes while the screen says the wrong thing in the wrong language.
 */
describe("no boundary serializes schema messages into an error", () => {
  it("nothing in the application layer maps issues to their messages", () => {
    const root = join(import.meta.dirname, "..", "src");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith(".ts")) {
          const text = readFileSync(full, "utf8");
          // `issues.map(i => i.message)` in any spelling of the parameter name.
          if (/issues\s*\.\s*map\s*\(\s*\(?\s*(\w+)\s*\)?\s*=>\s*\1\s*\.\s*message/.test(text)) {
            offenders.push(full.slice(root.length + 1));
          }
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
