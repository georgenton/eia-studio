import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SCRIPT = join(
  resolve(dirname(fileURLToPath(import.meta.url)), ".."),
  "scripts/import-official-survey.ts",
);

/**
 * Una bandera sin valor se lee por su presencia.
 *
 * Lo que esto detecta: `--new-version` se leía con `flag()`, que devuelve **el argumento
 * siguiente**. Escrita al final de la línea —que es donde se escribe una bandera— devolvía
 * `undefined`, el importe se comportaba como si nadie la hubiera pedido, y entonces se negaba con
 * *«ya hay una versión publicada que difiere, y una corrección es la versión siguiente»*: un
 * mensaje correcto que describe exactamente lo que se le estaba pidiendo hacer. Un operador puede
 * perder mucho rato leyendo un estado que su propia línea de órdenes inventó.
 *
 * Se comprueba sobre el texto del guion porque no hay arnés para invocarlo con `argv` propios;
 * lo que se afirma es justo lo que estaba mal: con qué función se lee esa bandera.
 */
describe("las banderas del importe oficial", () => {
  const fuente = readFileSync(SCRIPT, "utf8");

  it("lee --new-version por presencia y no por el argumento siguiente", () => {
    expect(fuente).toContain('newVersion: boolFlag("new-version")');
    expect(fuente).not.toContain('flag("new-version")');
  });

  it("deja flag() para las que sí llevan valor", () => {
    for (const conValor of ["fingerprint", "tls-servername", "tls-ca"]) {
      expect(fuente).toContain(`flag("${conValor}")`);
    }
  });
});
