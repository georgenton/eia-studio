/**
 * Reading a number the way somebody writes one, and refusing the ambiguous ones.
 *
 * The same rule as the browser's (`apps/web/components/field/survey-answer-state.ts`), written
 * once per client because neither can import the other's. What it must not do is guess: `1,234.5`
 * is one thousand two hundred and thirty-four and a half in one convention and one point two three
 * four five in the other, and a surveyed area that silently means a thousand times more than the
 * technician wrote is an error nobody downstream can catch.
 */
export type WrittenNumber =
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "blank" }
  | { readonly kind: "unparseable" };

export function parseWrittenNumber(raw: string): WrittenNumber {
  const text = raw.trim();
  if (text === "") return { kind: "blank" };
  if (!/^[-+]?[\d.,]+$/.test(text)) return { kind: "unparseable" };

  const commas = (text.match(/,/g) ?? []).length;
  const dots = (text.match(/\./g) ?? []).length;
  let normalised = text;

  if (commas > 0 && dots > 0) {
    const decimal = text.lastIndexOf(",") > text.lastIndexOf(".") ? "," : ".";
    const grouping = decimal === "," ? "." : ",";
    const parts = text.split(decimal);
    if (parts.length !== 2) return { kind: "unparseable" };
    const whole = parts[0] ?? "";
    if (!new RegExp(`^[-+]?\\d{1,3}(\\${grouping}\\d{3})+$`).test(whole)) {
      return { kind: "unparseable" };
    }
    normalised = `${whole.split(grouping).join("")}.${parts[1] ?? ""}`;
  } else if (commas > 1 || dots > 1) {
    const separator = commas > 1 ? "," : ".";
    if (!new RegExp(`^[-+]?\\d{1,3}(\\${separator}\\d{3})+$`).test(text)) {
      return { kind: "unparseable" };
    }
    normalised = text.split(separator).join("");
  } else {
    normalised = text.replace(",", ".");
  }

  const value = Number(normalised);
  if (!Number.isFinite(value)) return { kind: "unparseable" };
  return { kind: "number", value };
}
