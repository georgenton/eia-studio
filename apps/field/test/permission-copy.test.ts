import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Cada permiso que el inglés traduce tiene que existir en el idioma por defecto.
 *
 * `expo.locales` no está acotado por plataforma: `@expo/config-plugins` escribe `locales/en.json`
 * también en `res/values-b+en/strings.xml`, y `ExtraTranslation` de Android Lint —fatal en
 * `lintVitalRelease`— objeta con razón cuando una cadena traducida no tiene original. El plugin
 * `with-default-locale-permission-copy` existe por eso, y ADR-063 añadió un permiso sin añadir su
 * entrada: la compilación cayó al final de doce minutos, por una llave de iOS en un recurso de
 * Android.
 *
 * Un comentario pidiendo que no se olvide no es una guarda. Esto sí: las dos listas se comparan.
 */
describe("la copia de permisos del idioma por defecto", () => {
  const raiz = join(__dirname, "..");
  const ingles = JSON.parse(readFileSync(join(raiz, "locales/en.json"), "utf8")) as Record<
    string,
    string
  >;
  const plugin = readFileSync(join(raiz, "plugins/with-default-locale-permission-copy.js"), "utf8");

  it("cubre todas las claves que el inglés traduce", () => {
    const faltan = Object.keys(ingles).filter((clave) => !plugin.includes(`${clave}:`));
    // El mensaje nombra la clave: quien añada un permiso lee qué le falta, no que algo falla.
    expect(faltan).toEqual([]);
  });

  it("no traduce al inglés nada que el idioma por defecto no diga", () => {
    // La dirección contraria también importa: una entrada por defecto sin traducción inglesa deja a
    // un teléfono en inglés leyendo el permiso en español, que es un defecto más leve y real.
    const declaradas = [...plugin.matchAll(/^ {2}(NS[A-Za-z]+):$/gm)]
      .map((m) => m[1])
      .filter((clave): clave is string => clave !== undefined);
    expect(declaradas.filter((clave) => ingles[clave] === undefined)).toEqual([]);
  });

  it("pide los tres permisos que la aplicación usa de verdad", () => {
    // Ni más ni menos: micrófono está deshabilitado a propósito y no debe aparecer.
    expect(Object.keys(ingles).sort()).toEqual([
      "NSCameraUsageDescription",
      "NSLocationWhenInUseUsageDescription",
      "NSPhotoLibraryUsageDescription",
    ]);
  });
});
