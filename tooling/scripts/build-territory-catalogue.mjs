#!/usr/bin/env node
/**
 * Turn the official territorial workbook into the catalogue the product ships.
 *
 * The source is CONALI's *Organización Territorial del Estado*, published on Ecuador's open-data
 * portal, and this script is the only thing that writes
 * `packages/contracts/src/territory/ec-dpa.generated.json`. Running it again with the same file
 * produces the same bytes, and the file it writes carries where it came from: the resource URL,
 * the edition the portal publishes it under, and the SHA-256 of the workbook that was read. A
 * catalogue whose provenance is a developer's memory is a catalogue nobody can check.
 *
 * Nothing is renamed, reordered or title-cased. The names are what the state publishes, including
 * their capitals and their accents, because an answer is a code and a label is a quotation.
 *
 *   node tooling/scripts/build-territory-catalogue.mjs ./circunscripciones-ecuador-conali.xlsx \
 *     --edition 2026 --url https://… --retrieved 2026-12-09
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateRawSync } from "node:zlib";

/* A workbook is a ZIP; this reads the two members it needs without a dependency. */
function unzip(buffer) {
  const files = new Map();
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error("not a zip file");
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error("bad central directory");
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    files.set(name, method === 0 ? raw : inflateRawSync(raw));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

const UNESCAPE = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
const unescapeXml = (value) =>
  value.replace(/&(amp|lt|gt|quot|apos);/g, (entity) => UNESCAPE[entity]);

/**
 * Enough XML for a spreadsheet, and no more.
 *
 * Two shapes have to be read correctly or rows go missing in silence: a cell may be
 * `<c …>…</c>` or the self-closing `<c …/>`, and a shared string may hold several `<t>` runs.
 * The first version of this script used one regex for both and lost four provinces and every
 * canton without saying so — which is why the counts below are asserted rather than printed.
 */
function matchAll(xml, tag) {
  const pattern = new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`, "g");
  const out = [];
  let match;
  while ((match = pattern.exec(xml)) !== null) {
    out.push({ attrs: match[1] ?? "", body: match[2] ?? "" });
  }
  return out;
}

function sharedStrings(xml) {
  return matchAll(xml, "si").map((si) =>
    unescapeXml(
      matchAll(si.body, "t")
        .map((t) => t.body)
        .join(""),
    ),
  );
}

function sheetRows(xml, shared) {
  return matchAll(xml, "row").map((row) =>
    matchAll(row.body, "c").map((cell) => {
      const value = matchAll(cell.body, "v")[0];
      if (value === undefined) return "";
      return / t="s"/.test(cell.attrs)
        ? (shared[Number(value.body)] ?? "")
        : unescapeXml(value.body);
    }),
  );
}

const [source, ...rest] = process.argv.slice(2);
if (!source) {
  console.error("usage: build-territory-catalogue.mjs <workbook.xlsx> [--edition 2026] [--url …]");
  process.exit(2);
}
const flag = (name, fallback) => {
  const index = rest.indexOf(`--${name}`);
  return index >= 0 ? rest[index + 1] : fallback;
};

const bytes = readFileSync(resolve(source));
const files = unzip(bytes);
const shared = sharedStrings(files.get("xl/sharedStrings.xml").toString("utf8"));
const read = (member) => sheetRows(files.get(member).toString("utf8"), shared);

const provinceRows = read("xl/worksheets/sheet1.xml").slice(1);
const cantonRows = read("xl/worksheets/sheet2.xml").slice(1);
const parishRows = read("xl/worksheets/sheet3.xml").slice(1);

/* The workbook ends with three TOTAL rows; a total is not a parish. */
const isCode = (value, length) => new RegExp(`^\\d{${length}}$`).test((value ?? "").trim());

/*
 * The territorial type of each row, and where it comes from.
 *
 * The parish sheet publishes it in a column of its own, named `TXT`: *CABECERA CANTONAL*,
 * *PARROQUIA RURAL*, *ZONA EN ESTUDIO*. The province and canton sheets publish **no such column**
 * — they carry a code and a name and nothing else — so for those two levels the type is derived
 * from the published name, which is the only signal the file gives: a row called
 * *ZONA EN ESTUDIO: JUVAL (CAÑAR-CHIMBORAZO)* is an area whose limits are being decided and not a
 * province like the other twenty-four. Derived, and recorded as derived, rather than asserted.
 */
const STUDY_ZONE = "ZONA EN ESTUDIO";
const typeOf = (name, ordinary) =>
  name.trim().toUpperCase().startsWith(STUDY_ZONE) ? STUDY_ZONE : ordinary;

const provinces = provinceRows
  .filter((row) => isCode(row[0], 2) && (row[1] ?? "").trim() !== "")
  .map((row) => ({
    code: row[0].trim(),
    name: row[1].trim(),
    kind: typeOf(row[1], "PROVINCIA"),
  }));

const cantons = cantonRows
  .filter((row) => isCode(row[2], 4) && (row[3] ?? "").trim() !== "")
  .map((row) => ({
    code: row[2].trim(),
    name: row[3].trim(),
    province: row[0].trim(),
    kind: typeOf(row[3], "CANTÓN"),
  }));

const parishes = parishRows
  .filter((row) => isCode(row[4], 6) && (row[5] ?? "").trim() !== "")
  .map((row) => ({
    code: row[4].trim(),
    name: row[5].trim(),
    canton: row[2].trim(),
    kind: (row[6] ?? "").trim(),
  }));

const tally = (rows) => {
  const out = {};
  for (const row of rows) out[row.kind] = (out[row.kind] ?? 0) + 1;
  return out;
};

/* Every child must name a parent the catalogue holds, or the cascade is a lie. */
const provinceCodes = new Set(provinces.map((entry) => entry.code));
const cantonCodes = new Set(cantons.map((entry) => entry.code));
for (const canton of cantons) {
  if (!provinceCodes.has(canton.province)) {
    throw new Error(`canton ${canton.code} names province ${canton.province}, which is not listed`);
  }
}
for (const parish of parishes) {
  if (!cantonCodes.has(parish.canton)) {
    throw new Error(`parish ${parish.code} names canton ${parish.canton}, which is not listed`);
  }
  if (!parish.code.startsWith(parish.canton)) {
    throw new Error(`parish ${parish.code} does not sit under canton ${parish.canton}`);
  }
}

if (provinces.length < 24 || cantons.length < 200 || parishes.length < 1000) {
  throw new Error(
    `the workbook was not read whole: ${provinces.length} provinces, ${cantons.length} cantons, ` +
      `${parishes.length} parishes. Ecuador has 24 provinces and 221 cantons; a short read means ` +
      "the parser dropped rows, not that the state dissolved them.",
  );
}

/*
 * Every parish row must carry a type, and the types must be the three the sheet publishes. A
 * fourth value is not a bug in this script: it is an edition that changed its vocabulary, and the
 * screen shows the word, so somebody has to read it before it reaches a technician.
 */
const KNOWN_PARISH_KINDS = new Set(["CABECERA CANTONAL", "PARROQUIA RURAL", STUDY_ZONE]);
for (const parish of parishes) {
  if (!KNOWN_PARISH_KINDS.has(parish.kind)) {
    throw new Error(
      `parish ${parish.code} (${parish.name}) is published as "${parish.kind}", which this ` +
        "edition's vocabulary does not contain. Read the column before shipping it.",
    );
  }
}

/*
 * What this catalogue does **not** contain, asserted so it cannot be claimed later.
 *
 * In the state's own coding scheme the parishes of a canton are numbered 01…49 for the urban ones
 * and 50 for the *cabecera cantonal*, with the rural ones from 51. This edition holds no code
 * below 50 at all: the urban parishes are absent by construction and each canton's urban area is
 * represented by its single cabecera row. CUENCA has fifteen urban parishes and one row here.
 * So a cabecera cantonal must never be presented as *the* urban parish of an address, and a form
 * that needs that level needs another source (`docs/TERRITORY_CATALOGUE.md` §4).
 */
const urban = parishes.filter((parish) => parish.code.slice(-2) < "50");
if (urban.length > 0) {
  throw new Error(
    `${urban.length} parish codes below …50 appeared (e.g. ${urban[0].code} ${urban[0].name}). ` +
      "This edition is documented as holding no urban parishes; it now holds some, and the " +
      "scope statement in docs/TERRITORY_CATALOGUE.md is wrong until somebody rereads it.",
  );
}
const heads = parishes.filter((parish) => parish.kind === "CABECERA CANTONAL");
if (heads.some((parish) => parish.code.slice(-2) !== "50")) {
  throw new Error("a cabecera cantonal is coded other than …50; the scope statement assumes it");
}

const catalogue = {
  catalogue: "ec-dpa",
  edition: flag("edition", "2026"),
  source: {
    publisher: "CONALI · Consejo Nacional de Límites Internos",
    dataset: "Organización Territorial del Estado",
    portal: "https://www.datosabiertos.gob.ec/dataset/organizacion-territorial-del-estado",
    resourceUrl: flag("url", ""),
    retrievedOn: flag("retrieved", new Date().toISOString().slice(0, 10)),
    fileSha256: createHash("sha256").update(bytes).digest("hex"),
    fileName: source.split("/").pop(),
  },
  counts: {
    provinces: provinces.length,
    cantons: cantons.length,
    parishes: parishes.length,
  },
  breakdown: {
    provinces: tally(provinces),
    cantons: tally(cantons),
    parishes: tally(parishes),
  },
  provinces,
  cantons,
  parishes,
};

const out = resolve("packages/contracts/src/territory/ec-dpa.generated.json");
writeFileSync(out, `${JSON.stringify(catalogue, null, 1)}\n`, "utf8");
const describe = (counted) =>
  Object.entries(counted)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([kind, n]) => `${n} ${kind}`)
    .join(" + ");
console.error(
  `territory → ${out}\n` +
    `  provincias ${provinces.length}: ${describe(catalogue.breakdown.provinces)}\n` +
    `  cantones   ${cantons.length}: ${describe(catalogue.breakdown.cantons)}\n` +
    `  parroquias ${parishes.length}: ${describe(catalogue.breakdown.parishes)}`,
);
