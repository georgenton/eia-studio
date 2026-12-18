import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Los enlaces del visor cuelgan de la raíz que les corresponde.
 *
 * Esta prueba existe por un defecto que ninguna comprobación de tipos podía ver: el enlace *Abrir*
 * de cada adjunto se construía con `basePath`, que es la URL **de esta encuesta** —la que usan sus
 * dos descargas—, mientras que la ruta de medios vive bajo el proyecto. El resultado era
 * `…/field/responses/:instanceId/media/:id`, que no es ninguna ruta: *Abrir* respondía **404 en
 * todos los adjuntos**, incluido el croquis, y el 404 es indistinguible del que recibe quien no
 * tiene permiso (ADR-016), así que no parecía un error sino una denegación.
 *
 * Se comprueba sobre el código y no sobre un render porque no hay arnés de React en este paquete;
 * lo que se afirma es justo lo que estaba mal — de qué variable cuelga cada enlace — y falla si
 * alguien vuelve a cambiarla.
 */
describe("los enlaces del detalle de una encuesta", () => {
  const detalle = readFileSync(join(WEB, "components/field/response-detail.tsx"), "utf8");
  const pagina = readFileSync(
    join(WEB, "app/t/[tenant]/p/[project]/field/responses/[instanceId]/page.tsx"),
    "utf8",
  );

  it("abre un adjunto por la ruta del proyecto y no por la de la encuesta", () => {
    expect(detalle).toContain("href={`${workspacePath}/media/${attachment.id}?from=field`}");
    expect(detalle).not.toContain("${basePath}/media/");
  });

  it("recibe esa raíz desde la página, que es quien conoce la organización y el proyecto", () => {
    expect(pagina).toContain("workspacePath={`/t/${tenant}/p/${project}`}");
  });

  /* Las dos descargas sí cuelgan de la encuesta: son suyas, y ahí `basePath` es lo correcto. */
  it("descarga esta encuesta desde su propia URL", () => {
    expect(detalle).toContain("`${basePath}/respuestas.xlsx`");
    expect(detalle).toContain("`${basePath}/respuestas.csv`");
  });
});
