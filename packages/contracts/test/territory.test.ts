import { buildTerritoryIndex } from "@eia/domain";
import { describe, expect, it } from "vitest";

import { EC_TERRITORY, EC_TERRITORY_EDITION } from "../src/territory/index";

/**
 * The shipped catalogue, checked against the country it describes.
 *
 * Not a snapshot of itself: these are facts about Ecuador's territorial division that a corrupted
 * regeneration would break. The pilot's own province is asserted by name because a cascade that
 * cannot reach Yantzaza is of no use to this project whatever its row count says.
 */
describe("the Ecuadorian territorial catalogue", () => {
  it("carries where it came from", () => {
    expect(EC_TERRITORY.source.publisher).toMatch(/CONALI/);
    expect(EC_TERRITORY.source.portal).toMatch(/datosabiertos\.gob\.ec/);
    expect(EC_TERRITORY.source.fileSha256).toHaveLength(64);
    expect(EC_TERRITORY.source.retrievedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(EC_TERRITORY_EDITION).toMatch(/^\d{4}$/);
  });

  it("holds the whole country", () => {
    // 24 provinces plus the zones under study the state lists beside them.
    expect(EC_TERRITORY.provinces.length).toBeGreaterThanOrEqual(24);
    expect(EC_TERRITORY.cantons.length).toBeGreaterThanOrEqual(221);
    expect(EC_TERRITORY.parishes.length).toBeGreaterThanOrEqual(1000);
    expect(EC_TERRITORY.counts.provinces).toBe(EC_TERRITORY.provinces.length);
    expect(EC_TERRITORY.counts.cantons).toBe(EC_TERRITORY.cantons.length);
    expect(EC_TERRITORY.counts.parishes).toBe(EC_TERRITORY.parishes.length);
  });

  it("keeps codes as strings, with their leading zeros", () => {
    const azuay = EC_TERRITORY.provinces.find((entry) => entry.name === "AZUAY");
    expect(azuay?.code).toBe("01");
    expect(EC_TERRITORY.cantons.every((entry) => /^\d{4}$/.test(entry.code))).toBe(true);
    expect(EC_TERRITORY.parishes.every((entry) => /^\d{6}$/.test(entry.code))).toBe(true);
  });

  it("nests: every canton under a listed province, every parish under its canton", () => {
    const provinces = new Set(EC_TERRITORY.provinces.map((entry) => entry.code));
    const cantons = new Map(EC_TERRITORY.cantons.map((entry) => [entry.code, entry.province]));
    for (const canton of EC_TERRITORY.cantons) {
      expect(provinces.has(canton.province)).toBe(true);
      expect(canton.code.startsWith(canton.province)).toBe(true);
    }
    for (const parish of EC_TERRITORY.parishes) {
      expect(cantons.has(parish.canton)).toBe(true);
      expect(parish.code.startsWith(parish.canton)).toBe(true);
    }
  });

  it("reaches the project's own territory", () => {
    const index = buildTerritoryIndex(EC_TERRITORY);
    const zamora = EC_TERRITORY.provinces.find((entry) => entry.name.startsWith("ZAMORA"));
    expect(zamora?.code).toBe("19");
    const yantzaza = index.options("ec_canton", "19").find((option) => option.name === "YANTZAZA");
    expect(yantzaza).toBeDefined();
    expect(index.lookup.parentOf("ec_canton", yantzaza!.code)).toBe("19");
    expect(index.options("ec_parish", yantzaza!.code).length).toBeGreaterThan(0);
  });

  it("finds a name typed without its accent or its ñ", () => {
    const index = buildTerritoryIndex(EC_TERRITORY);
    expect(index.search("ec_province", null, "canar").map((o) => o.name)).toContain("CAÑAR");
    expect(index.search("ec_province", null, "BOLIVAR").map((o) => o.name)).toContain("BOLÍVAR");
    expect(index.search("ec_canton", "19", "yantzaza").length).toBe(1);
  });

  it("says nothing about a code it does not hold", () => {
    const index = buildTerritoryIndex(EC_TERRITORY);
    expect(index.lookup.parentOf("ec_province", "99")).toBeUndefined();
    expect(index.labelOf("ec_canton", "9999")).toBeNull();
  });
});
