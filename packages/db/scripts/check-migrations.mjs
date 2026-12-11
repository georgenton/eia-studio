#!/usr/bin/env node
// Drift check: `drizzle-kit generate` must produce no new migration when schema and migrations
// agree. Runs in CI (docs/CI.md Stage C). Exits non-zero if a new file would be created.
import { execSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = resolve(pkg, "migrations");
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
