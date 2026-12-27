import { describe, expect, it } from "vitest";

import {
  OWNER_REFERENCE_MARKERS,
  ownerReferenceIsNameable,
  ownerReferenceValue,
} from "../src/field/field-pack";

/**
 * Un marcador se lee; no se ofrece (ADR-062, ADR-064).
 *
 * La entrega de San Pablo dice `SIN DATO` en un predio. Esa palabra es de la consultoría y se
 * conserva —el disparador de la base lo impone—, pero pulsar *Usar este nombre* y escribirla en el
 * nombre del informante convertiría una ausencia declarada en una respuesta.
 */
describe("qué grafía puede ofrecerse para rellenar un campo", () => {
  it("un nombre entregado se ofrece", () => {
    expect(ownerReferenceIsNameable("LUIS ANDRADE")).toBe(true);
  });

  it("el marcador de la entrega no se ofrece", () => {
    expect(ownerReferenceIsNameable("SIN DATO")).toBe(false);
  });

  it("ni en minúsculas, ni con espacios de más, ni con tilde", () => {
    expect(ownerReferenceIsNameable("sin dato")).toBe(false);
    expect(ownerReferenceIsNameable("  Sin Dato  ")).toBe(false);
    expect(ownerReferenceIsNameable("SIN INFORMACIÓN")).toBe(false);
  });

  it("la ausencia tampoco se ofrece", () => {
    expect(ownerReferenceIsNameable(null)).toBe(false);
    expect(ownerReferenceIsNameable("")).toBe(false);
    expect(ownerReferenceIsNameable("   ")).toBe(false);
  });

  /**
   * La razón de que la comparación sea exacta y no por subcadena.
   *
   * La entrega real trae un apellido que lleva las letras `NO ` dentro. Un `contains` sobre
   * «NO » suprimía la oferta de un propietario auténtico: el producto decidía que el nombre de
   * alguien era en realidad un hueco. Los nombres de esta prueba son ficticios.
   */
  it("un nombre que contiene las letras de un marcador sigue siendo un nombre", () => {
    expect(ownerReferenceIsNameable("SEVERINO FLORES")).toBe(true);
    expect(ownerReferenceIsNameable("NINA SANDOVAL")).toBe(true);
    expect(ownerReferenceIsNameable("MARIANO DATO BRAVO")).toBe(true);
    expect(ownerReferenceIsNameable("SINDY NOBOA")).toBe(true);
  });

  it("cada marcador de la lista es una frase, no un fragmento", () => {
    for (const marcador of OWNER_REFERENCE_MARKERS) {
      expect(ownerReferenceIsNameable(marcador)).toBe(false);
      expect(ownerReferenceIsNameable(marcador.toLowerCase())).toBe(false);
      // y nadie se llama así
      expect(marcador).toBe(marcador.trim().toUpperCase());
    }
  });

  it("leer y ofrecer son dos preguntas distintas", () => {
    // la cadena vacía es ausencia para las dos
    expect(ownerReferenceValue("")).toBeNull();
    expect(ownerReferenceIsNameable(ownerReferenceValue(""))).toBe(false);
    // el marcador se conserva al leerlo, y aun así no se ofrece
    expect(ownerReferenceValue("SIN DATO")).toBe("SIN DATO");
    expect(ownerReferenceIsNameable(ownerReferenceValue("SIN DATO"))).toBe(false);
  });
});
