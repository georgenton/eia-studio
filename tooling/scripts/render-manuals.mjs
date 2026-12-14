#!/usr/bin/env node

// Builds the PDFs from Markdown and copies those exact bytes to the web.
// Requires Pandoc 3+ and Python with ReportLab; no network access or credentials are used.
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const python = process.env.CODEX_PRIMARY_RUNTIME_PYTHON || "python3";
const result = spawnSync(python, [join(root, "tooling/scripts/render-manuals.py")], {
  cwd: root,
  stdio: "inherit",
});
if (result.error) {
  throw new Error(`No se pudo iniciar Python: ${result.error.message}`);
}
process.exitCode = result.status ?? 1;
