#!/usr/bin/env node
// Two checks over the migrations folder, both run by `pnpm db:check` in CI (docs/CI.md Stage C):
//
//   1. drift — `drizzle-kit generate` must produce no new migration when schema and migrations
//      agree;
//   2. order — the journal's `when` values must increase, because the migrator decides what to
//      apply by comparing them against the newest timestamp already in the database.
import { execSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = resolve(pkg, "migrations");

/*
 * A migration whose journal timestamp is lower than one already applied is **silently skipped**,
 * and only against a database that has history: drizzle reads
 * `order by created_at desc limit 1` once, before the loop, and applies a migration only when
 * that value is lower than the migration's own `when`
 * (`drizzle-orm/pg-core/dialect.cjs`, `migrate`).
 *
 * From scratch every migration applies regardless of order, because the comparison is against
 * nothing — which is why the integration suite, the container gate and every ephemeral database
 * pass while a persistent environment quietly stops at the out-of-order entry. Migration 0072
 * reached staging this way: `pnpm db:migrate` reported success and wrote nothing, and the two
 * enum values it adds were missing until the journal was corrected.
 *
 * `FIRST_ORDERED_IDX` grandfathers what came before. Entry 0071 is out of order and is **not**
 * rewritten: it is already applied in persistent environments with its original timestamp, and
 * raising it above the newest applied value is exactly the instruction that would make an applied
 * migration run a second time.
 */
const FIRST_ORDERED_IDX = 72;
const journal = JSON.parse(readFileSync(resolve(dir, "meta/_journal.json"), "utf8"));
let highest = 0;
for (const entry of journal.entries) {
  if (entry.idx >= FIRST_ORDERED_IDX && entry.when <= highest) {
    console.error(
      `migration ${entry.tag} is out of order: when=${entry.when} is not above ${highest},` +
        " the highest timestamp before it.",
    );
    console.error("A persistent database would skip it without an error. Raise its `when` in");
    console.error("migrations/meta/_journal.json above every earlier entry.");
    process.exit(1);
  }
  highest = Math.max(highest, entry.when);
}
const before = new Set(readdirSync(dir));
// `drizzle-kit generate` prints some failures and still exits 0 — a snapshot whose `prevId`
// collides with a sibling's, which is what two branches generating from the same head produce.
// It then creates no file, so a check that only counts files reports "no drift" over a tree the
// migrator cannot read. The output is therefore inspected as well as the directory.
const output = execSync("pnpm exec drizzle-kit generate --name drift_check", {
  cwd: pkg,
  stdio: "pipe",
  encoding: "utf8",
});
const complaint = output
  .split("\n")
  .find((line) => /^\s*(Error|error):/.test(line) || /collision/i.test(line));
if (complaint !== undefined) {
  console.error(`drizzle-kit refused to read the migrations: ${complaint.trim()}`);
  console.error(
    "Two migrations generated from the same head collide. Regenerate the later one on top of the",
  );
  console.error(
    "earlier (delete its .sql, its meta snapshot and its journal entry, then generate).",
  );
  execSync("git checkout -- migrations/meta && git clean -fdq migrations", { cwd: pkg });
  process.exit(1);
}
const after = readdirSync(dir).filter((f) => !before.has(f));
if (after.length > 0) {
  console.error(`schema drift detected: drizzle-kit would create ${after.join(", ")}`);
  console.error(
    "Run `pnpm db:generate`, review the SQL, and commit it (or revert the schema change).",
  );
  execSync("git checkout -- migrations/meta && git clean -fdq migrations", { cwd: pkg });
  process.exit(1);
}
console.log("migrations: no drift");
