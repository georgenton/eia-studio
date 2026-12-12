import { createFormat, createTranslator } from "@eia/i18n";
import { describe, expect, it } from "vitest";

import { fichaCount, parcelCount, pendingParcelCount, toSendCount } from "../lib/labels";

/**
 * Singular and plural on *Mi trabajo*, in both languages.
 *
 * The header used to be one sentence with three numbers substituted into it, so a technician with
 * one parcel read «1 predios · 1 fichas · 0 predios por completar». The counts are now three
 * phrases joined with « · », each choosing between two keys — and zero takes the plural in both
 * languages, which is why the choice is `=== 1` rather than `> 1`.
 */
describe.each(["es-EC", "en"] as const)("counted phrases · %s", (locale) => {
  const t = createTranslator(locale);
  const fmt = createFormat(locale);
  const say = (fn: typeof parcelCount, n: number) => fn(t, n, fmt.count(n));

  it.each([0, 1, 4])("says a parcel count for %i", (n) => {
    const text = say(parcelCount, n);
    expect(text.startsWith(fmt.count(n))).toBe(true);
    expect(text.endsWith("s")).toBe(n !== 1);
  });

  it.each([0, 1, 3])("says a ficha count for %i", (n) => {
    expect(say(fichaCount, n).endsWith("s")).toBe(n !== 1);
  });

  it("says the pending parcels with the right noun", () => {
    expect(say(pendingParcelCount, 1)).toBe(
      locale === "es-EC" ? "1 predio por completar" : "1 parcel to complete",
    );
    expect(say(pendingParcelCount, 0)).toBe(
      locale === "es-EC" ? "0 predios por completar" : "0 parcels to complete",
    );
    expect(say(pendingParcelCount, 5)).toBe(
      locale === "es-EC" ? "5 predios por completar" : "5 parcels to complete",
    );
  });

  it("says what is still to send, where the phrase does not inflect", () => {
    expect(say(toSendCount, 1)).toBe(locale === "es-EC" ? "1 por enviar" : "1 still to send");
    expect(say(toSendCount, 2)).toBe(locale === "es-EC" ? "2 por enviar" : "2 still to send");
  });

  it("reads as a whole line the way the header composes it", () => {
    const line = [say(parcelCount, 1), say(fichaCount, 1), say(pendingParcelCount, 0)].join(" · ");
    expect(line).toBe(
      locale === "es-EC"
        ? "1 predio · 1 ficha · 0 predios por completar"
        : "1 parcel · 1 sheet · 0 parcels to complete",
    );
  });
});
