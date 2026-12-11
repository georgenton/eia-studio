import { buildTerritoryIndex, type TerritoryIndex } from "@eia/domain/mobile";
import type { PackQuestion, WireAnswer, WorkPack } from "@eia/field-sync-contract";

/**
 * The provincia → cantón → parroquia catalogue the device downloaded, as one index — read the
 * **same** way by every screen that asks a territorial question.
 *
 * ## Why this moved out of a screen
 *
 * It was built inline in `screens/survey.tsx`, so only the assigned sheet had it.
 * `screens/loose-capture.tsx` rendered the very same `QuestionField` with `territory={null}` and
 * reviewed its answers with no catalogue, which means the interview that exists *because* the
 * cartography has not arrived — the one filled in at an assembly, offline, by definition — was the
 * one with no cascade: a parroquia list that never narrowed to the cantón, and a submit that could
 * not check the code against anything. One copy, in one place, because a second reader of the same
 * catalogue is a second set of answers about what a valid code is.
 *
 * The catalogue travels in the pack's existing `catalogues` section, which is whole and
 * project-independent, so this works in airplane mode with nothing added to the protocol.
 */

/**
 * The packed rows counted by territorial type.
 *
 * The catalogue's own artefact carries this breakdown; a pack carries the rows, so the phone
 * recounts them rather than being told a total it cannot check.
 */
function tally(rows: ReadonlyArray<{ readonly kind: string }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) out[row.kind] = (out[row.kind] ?? 0) + 1;
  return out;
}

export function territoryIndexOf(pack: WorkPack | null): TerritoryIndex | null {
  const catalogue = pack?.catalogues?.territory ?? null;
  if (!catalogue) return null;
  // The pack carries the lists; the index is the domain's own reader of them.
  return buildTerritoryIndex({
    catalogue: "ec-dpa",
    edition: catalogue.edition,
    source: {
      publisher: catalogue.sourceLabel,
      dataset: catalogue.sourceLabel,
      portal: "https://www.datosabiertos.gob.ec",
      resourceUrl: "",
      retrievedOn: "1970-01-01",
      fileSha256: "0".repeat(64),
      fileName: "pack",
    },
    counts: {
      provinces: catalogue.provinces.length,
      cantons: catalogue.cantons.length,
      parishes: catalogue.parishes.length,
    },
    breakdown: {
      provinces: tally(catalogue.provinces),
      cantons: tally(catalogue.cantons),
      parishes: tally(catalogue.parishes),
    },
    provinces: [...catalogue.provinces],
    cantons: [...catalogue.cantons],
    parishes: [...catalogue.parishes],
  });
}

/** The code the level above this one holds, so a cascade can narrow its list. */
export function parentCodeOf(
  question: PackQuestion,
  answers: Record<string, WireAnswer>,
): string | null {
  const parent = question.catalog?.parentQuestionCode ?? null;
  if (parent === null) return null;
  const answer = answers[parent];
  if (answer === undefined || answer.kind !== "text") return null;
  return answer.value.trim() === "" ? null : answer.value.trim();
}
