import { describe, expect, it } from "vitest";

import { normaliseOwnerReference } from "../src/gis/owner-reference";

/**
 * `SIN DATO` no es una persona (ADR-062).
 *
 * La entrega de San Pablo trae 122 polígonos: 92 con un nombre aprovechable, 29 con el campo vacío
 * y uno que dice literalmente `SIN DATO`. Contar ese último entre los 92 sería inventarse un
 * propietario llamado así, y es exactamente lo que esta función impide.
 */
describe("normaliseOwnerReference", () => {
  it("conserva un nombre, normalizando sólo los espacios", () => {
    expect(normaliseOwnerReference("  Juan   Pérez  ")).toBe("Juan Pérez");
  });

  it("no es una persona: el vacío", () => {
    expect(normaliseOwnerReference("")).toBeNull();
    expect(normaliseOwnerReference("   ")).toBeNull();
  });

  it("no es una persona: el literal que trae la entrega", () => {
    expect(normaliseOwnerReference("SIN DATO")).toBeNull();
    expect(normaliseOwnerReference("sin dato")).toBeNull();
    expect(normaliseOwnerReference(" Sin Dato ")).toBeNull();
  });

  it("no altera las mayúsculas ni la acentuación del nombre", () => {
    // La entrega escribe los nombres como los escribió; corregirlos sería reescribir la fuente.
    expect(normaliseOwnerReference("MARÍA DEL CARMEN")).toBe("MARÍA DEL CARMEN");
  });
});
