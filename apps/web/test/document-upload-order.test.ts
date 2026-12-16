import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * El fichero sale del navegador **después** de que el formulario se haya aceptado, no antes.
 *
 * Esta prueba lee el componente en vez de ejecutarlo, y es a propósito. Lo que puede volver a
 * romperse no es una regla de validación —esas viven en `@eia/application` y tienen sus propias
 * pruebas— sino **el orden de tres llamadas**: comprobar, pedir el intento, transferir. Hasta el 16
 * de diciembre de 2026 la comprobación era la última, así que una PROCEDENCIA vacía rechazaba el
 * formulario cuando los bytes ya estaban en el almacén y quedaba un objeto que ninguna versión
 * nombraba. Se vio en staging: dos objetos de espacio `documents` para una sola versión.
 *
 * Nadie perdía trabajo. Pero una persona esperaba a que se transfirieran noventa megabytes para que
 * le dijeran que faltaba un campo, volvía a esperar al reintentar, y el almacén se quedaba con un
 * fichero del que ninguna fila hablaba.
 *
 * Una prueba de interfaz no habría atrapado esto, porque el formulario se comporta igual visto
 * desde fuera: el mensaje de error es el mismo. Lo único que cambia es qué llegó al proveedor antes
 * de enseñarlo.
 */
describe("la carga de un documento comprueba antes de transferir", () => {
  const fuente = readFileSync(
    join(import.meta.dirname, "..", "components", "documents", "document-upload.tsx"),
    "utf8",
  );

  const posicionDe = (llamada: string): number => {
    const i = fuente.indexOf(`await ${llamada}(`);
    expect(i, `no encuentro la llamada a ${llamada}`).toBeGreaterThan(-1);
    return i;
  };

  it("comprueba el formulario antes de pedir un intento de carga", () => {
    expect(posicionDe("checkDocumentUploadAction")).toBeLessThan(
      posicionDe("requestDocumentUploadAction"),
    );
  });

  it("pide el intento antes de finalizar", () => {
    expect(posicionDe("requestDocumentUploadAction")).toBeLessThan(
      posicionDe("completeDocumentUploadAction"),
    );
  });

  it("y no sigue adelante cuando la comprobación falla", () => {
    const tras = fuente.slice(posicionDe("checkDocumentUploadAction"));
    const hastaElIntento = tras.slice(0, tras.indexOf("requestDocumentUploadAction"));
    // Entre comprobar y transferir tiene que haber una salida; si no, el aviso sería decorativo.
    expect(hastaElIntento).toMatch(/if \(!\w+\.ok\)/);
    expect(hastaElIntento).toContain("return;");
  });

  it("manda los mismos campos a comprobar y a finalizar, sin una segunda copia", () => {
    // `borrador` se construye una vez y se reutiliza: dos listas de campos se separan en cuanto
    // alguien toca una, y la que se quedaría atrás es la que decide si se transfiere para nada.
    expect(fuente).toMatch(/const borrador = \{/);
    expect(fuente).toContain("checkDocumentUploadAction(borrador)");
    expect(fuente).toContain("...borrador,");
  });
});
