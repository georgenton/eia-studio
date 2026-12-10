import { buildTerritoryIndex, isStudyZone, territoryOptionLabel } from "@eia/domain";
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

  /**
   * The audit of 9 December counted this same file by territorial type, and these are its figures.
   *
   * A total hides what it is made of: *1 049 parroquias* is 825 rurales, 222 cabeceras cantonales
   * and 2 zonas en estudio, and reporting the total alone is how this product first described the
   * catalogue. The breakdown is asserted exactly, not with `toBeGreaterThan`, because a change in
   * any of the three is an edition change somebody has to read before it reaches a technician.
   */
  it("counts itself by territorial type, exactly as the audited edition does", () => {
    expect(EC_TERRITORY.source.fileSha256).toBe(
      "4be891339beb3cc0c0727420485016cd4d1b93369a4ce9c305534404c7bed836",
    );
    expect(EC_TERRITORY.breakdown.provinces).toEqual({ PROVINCIA: 24, "ZONA EN ESTUDIO": 1 });
    expect(EC_TERRITORY.breakdown.cantons).toEqual({ CANTÓN: 222, "ZONA EN ESTUDIO": 1 });
    expect(EC_TERRITORY.breakdown.parishes).toEqual({
      "PARROQUIA RURAL": 825,
      "CABECERA CANTONAL": 222,
      "ZONA EN ESTUDIO": 2,
    });
  });

  /**
   * What this edition does **not** hold, so it cannot be claimed later.
   *
   * In the state's coding scheme a canton's urban parishes are numbered 01…49 and its *cabecera
   * cantonal* is 50. This file holds no code below 50: the urban parishes are absent and each
   * canton's urban area is one cabecera row. CUENCA has fifteen urban parishes and one row here.
   * A cabecera cantonal is therefore never *the* urban parish of an address.
   */
  it("holds cabeceras cantonales and rural parishes, and no urban parish at all", () => {
    expect(EC_TERRITORY.parishes.some((entry) => entry.code.slice(-2) < "50")).toBe(false);
    const heads = EC_TERRITORY.parishes.filter((entry) => entry.kind === "CABECERA CANTONAL");
    expect(heads.every((entry) => entry.code.slice(-2) === "50")).toBe(true);
    const cuenca = EC_TERRITORY.parishes.filter((entry) => entry.canton === "0101");
    expect(cuenca.filter((entry) => entry.kind === "CABECERA CANTONAL")).toHaveLength(1);
  });

  it("marks a zone under study as one, at every level it appears", () => {
    const provinces = EC_TERRITORY.provinces.filter(isStudyZone);
    expect(provinces.map((entry) => entry.code)).toEqual(["90"]);
    expect(EC_TERRITORY.cantons.filter(isStudyZone).map((entry) => entry.code)).toEqual(["9006"]);
    // One of the two sits under an ordinary canton: MORONA, in Morona Santiago.
    const parishes = EC_TERRITORY.parishes.filter(isStudyZone);
    expect(parishes.map((entry) => entry.canton).sort()).toEqual(["1401", "9006"]);
  });

  it("reads a parish with the word the state uses for it", () => {
    const index = buildTerritoryIndex(EC_TERRITORY);
    const yantzaza = index.options("ec_canton", "19").find((option) => option.name === "YANTZAZA");
    const parishes = index.options("ec_parish", yantzaza!.code);
    const seat = parishes.find((option) => option.kind === "CABECERA CANTONAL");
    const rural = parishes.find((option) => option.kind === "PARROQUIA RURAL");
    expect(territoryOptionLabel(seat!)).toBe(`${seat!.name} · Cabecera cantonal`);
    expect(territoryOptionLabel(rural!)).toBe(`${rural!.name} · Parroquia rural`);
    // A province says nothing extra: nobody needs «AZUAY · Provincia».
    const azuay = index.options("ec_province", null).find((option) => option.name === "AZUAY");
    expect(territoryOptionLabel(azuay!)).toBe("AZUAY");
    // And a zone under study already says so in its published name.
    const zone = index.options("ec_province", null).find((option) => option.studyZone);
    expect(territoryOptionLabel(zone!)).toBe(zone!.name);
  });

  it("says nothing about a code it does not hold", () => {
    const index = buildTerritoryIndex(EC_TERRITORY);
    expect(index.lookup.parentOf("ec_province", "99")).toBeUndefined();
    expect(index.labelOf("ec_canton", "9999")).toBeNull();
  });
});
