import { describe, expect, it } from "vitest";

import { ownerReferenceValue } from "../src/field/field-pack";

/**
 * Lo encontró el dato, no el código.
 *
 * La entrega de San Pablo trae 122 filas y la consulta que las resume dio *121 con nombre · 1 sin
 * dato*, lo que no cuadraba con el 92 / 30 que el informe de la importación había dado. La diferencia
 * eran **29 cadenas vacías**: no son nulas, así que pasaban el contrato y el teléfono dibujaba un
 * hueco donde debía leerse *Sin dato en la cartografía*.
 *
 * Un hueco y una ausencia declarada no son lo mismo: el primero parece que algo se perdió.
 */
describe("una grafía en blanco no es un nombre", () => {
  it("lee la cadena vacía como ausencia", () => {
    expect(ownerReferenceValue("")).toBeNull();
  });

  it("lee los espacios como ausencia", () => {
    expect(ownerReferenceValue("   ")).toBeNull();
    expect(ownerReferenceValue("\t\n ")).toBeNull();
  });

  it("conserva el nulo como nulo", () => {
    expect(ownerReferenceValue(null)).toBeNull();
  });

  it("conserva «SIN DATO» tal cual, porque lo dice el documento", () => {
    // ADR-062: la grafía entregada sobrevive. Es la palabra de la consultoría, no una deducción
    // nuestra, y sustituirla por nuestra propia frase sería reescribir la fuente.
    expect(ownerReferenceValue("SIN DATO")).toBe("SIN DATO");
  });

  it("recorta el nombre sin cambiarlo", () => {
    expect(ownerReferenceValue("  LUIS ANDRADE  ")).toBe("LUIS ANDRADE");
    expect(ownerReferenceValue("MARÍA DEL CARMEN")).toBe("MARÍA DEL CARMEN");
  });
});
