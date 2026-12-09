import { z } from "zod";

import type { CatalogKind, TerritoryLookup } from "./review";

/**
 * Ecuador's territorial division, as data the three clients share.
 *
 * ## What is a code and what is a label
 *
 * An answer stores the **code** — `19`, `1905`, `190550` — and the screen shows the label the
 * state publishes. The distinction is the whole reason this module exists: a name is spelled more
 * than one way (*Yanzatza*, *Yantzaza*), is renamed by decree, and sorts differently with and
 * without its accents, while a DPA code is stable and nests. `"01"` is also not `1`: the leading
 * zero is part of the code, which is why every code here is a string and no arithmetic is ever
 * done on one.
 *
 * ## Why the data is not here
 *
 * `@eia/domain` depends on zod alone (ADR-015) and holds no fixtures. The catalogue itself is
 * generated from the official workbook into `@eia/contracts`
 * (`tooling/scripts/build-territory-catalogue.mjs`), the browser reads it from there, and the
 * phone receives it inside the Field Pack so that the cascade works in airplane mode. The rules
 * for reading it — which this module holds — are the same in all three.
 */

export const territoryEntrySchema = z
  .object({
    code: z.string().min(1).max(12),
    name: z.string().min(1).max(160),
  })
  .strict();

export const territoryCatalogueSchema = z
  .object({
    catalogue: z.literal("ec-dpa"),
    /** The edition the publisher gives it, shown beside the control. */
    edition: z.string().min(1).max(20),
    source: z
      .object({
        publisher: z.string().min(1).max(160),
        dataset: z.string().min(1).max(160),
        portal: z.string().url(),
        resourceUrl: z.string(),
        retrievedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        fileSha256: z.string().length(64),
        fileName: z.string().min(1).max(200),
      })
      .strict(),
    counts: z
      .object({
        provinces: z.number().int().positive(),
        cantons: z.number().int().positive(),
        parishes: z.number().int().positive(),
      })
      .strict(),
    provinces: z.array(territoryEntrySchema).min(1),
    cantons: z.array(territoryEntrySchema.extend({ province: z.string().min(1).max(12) })).min(1),
    parishes: z
      .array(
        territoryEntrySchema.extend({
          canton: z.string().min(1).max(12),
          /** What the state calls it: *cabecera cantonal*, *parroquia rural*, *zona en estudio*. */
          kind: z.string().max(60).default(""),
        }),
      )
      .min(1),
  })
  .strict();
export type TerritoryCatalogue = z.infer<typeof territoryCatalogueSchema>;

export interface TerritoryOption {
  readonly code: string;
  readonly name: string;
  /** The code this entry hangs under; `null` for a province. */
  readonly parent: string | null;
}

/**
 * Fold case and accents so a search matches what a technician types.
 *
 * *canar* finds CAÑAR and *loja* finds LOJA, because somebody with gloves on and one hand free
 * does not reach for the ñ. The stored name is untouched; only the comparison is folded.
 */
export function normaliseForSearch(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ñ/gi, "n").toLowerCase().trim();
}

export interface TerritoryIndex {
  readonly edition: string;
  readonly lookup: TerritoryLookup;
  /** Every entry of a level, under a parent when the level has one. */
  options(kind: CatalogKind, parentCode: string | null): ReadonlyArray<TerritoryOption>;
  /** The published name of a code, or `null` when this edition does not hold it. */
  labelOf(kind: CatalogKind, code: string): string | null;
  /** Entries of a level whose name contains the query, accents and case folded. */
  search(
    kind: CatalogKind,
    parentCode: string | null,
    query: string,
    limit?: number,
  ): ReadonlyArray<TerritoryOption>;
}

/**
 * Build the index the clients query.
 *
 * Done once per catalogue rather than per keystroke: on a four-year-old phone a linear scan of a
 * thousand parishes on every character typed is the difference between a list that appears and a
 * list that stutters.
 */
export function buildTerritoryIndex(catalogue: TerritoryCatalogue): TerritoryIndex {
  const byKind = new Map<CatalogKind, ReadonlyArray<TerritoryOption>>([
    [
      "ec_province",
      catalogue.provinces.map((entry) => ({ code: entry.code, name: entry.name, parent: null })),
    ],
    [
      "ec_canton",
      catalogue.cantons.map((entry) => ({
        code: entry.code,
        name: entry.name,
        parent: entry.province,
      })),
    ],
    [
      "ec_parish",
      catalogue.parishes.map((entry) => ({
        code: entry.code,
        name: entry.name,
        parent: entry.canton,
      })),
    ],
    ["country", []],
  ]);

  const index = new Map<CatalogKind, Map<string, TerritoryOption>>();
  const folded = new Map<CatalogKind, ReadonlyArray<{ option: TerritoryOption; key: string }>>();
  for (const [kind, options] of byKind) {
    index.set(kind, new Map(options.map((option) => [option.code, option])));
    folded.set(
      kind,
      options.map((option) => ({ option, key: normaliseForSearch(option.name) })),
    );
  }

  const under = (kind: CatalogKind, parentCode: string | null) => {
    const options = byKind.get(kind) ?? [];
    if (parentCode === null) return options;
    return options.filter((option) => option.parent === parentCode);
  };

  return {
    edition: catalogue.edition,
    lookup: {
      parentOf(kind, code) {
        const entry = index.get(kind)?.get(code);
        return entry === undefined ? undefined : entry.parent;
      },
    },
    options: (kind, parentCode) => under(kind, parentCode),
    labelOf: (kind, code) => index.get(kind)?.get(code)?.name ?? null,
    search(kind, parentCode, query, limit = 50) {
      const needle = normaliseForSearch(query);
      const pool = folded.get(kind) ?? [];
      const out: TerritoryOption[] = [];
      for (const entry of pool) {
        if (parentCode !== null && entry.option.parent !== parentCode) continue;
        if (needle !== "" && !entry.key.includes(needle)) continue;
        out.push(entry.option);
        if (out.length >= limit) break;
      }
      return out;
    },
  };
}

/** The levels, outermost first, as the cascade asks for them. */
export const TERRITORY_LEVELS: ReadonlyArray<CatalogKind> = [
  "ec_province",
  "ec_canton",
  "ec_parish",
];
