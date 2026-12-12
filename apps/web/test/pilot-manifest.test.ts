import { describe, expect, it } from "vitest";

import { pilotManifestSchema } from "../scripts/pilot-manifest";

/**
 * The manifest of `provision:pilot`, asserted against what the **product** accepts.
 *
 * The script creates a project through `createProject` and then fills its identity through
 * `updateProjectIntake`, which are the two use-cases *Nuevo proyecto* and *Preparar proyecto*
 * call. Both have always accepted a project whose official title and location are not yet known.
 * This file exists so that the script cannot quietly become stricter than the surface it drives:
 * a delivery that states a road's name and not its official title is an ordinary delivery, and the
 * alternative to accepting it is inventing a title for a document a client will read.
 */
const BASE = {
  tenant: { slug: "una-consultora", name: "Una Consultora" },
  technicalOwner: { email: "responsable@example.invalid", name: "Responsable Técnica" },
  project: {
    slug: "una-via",
    name: "Una Vía",
    profileKey: "road_eia_social",
    officialTitle: null,
    locationLabel: null,
    programmeReference: null,
    offlineMode: "optional",
  },
  people: [],
};

describe("el manifiesto de provision:pilot", () => {
  it("acepta un proyecto cuyo título oficial y ubicación todavía no se han declarado", () => {
    const outcome = pilotManifestSchema.safeParse(BASE);
    expect(outcome.success).toBe(true);
  });

  it("acepta que no se nombre a nadie: la titularidad ya alcanza el proyecto", () => {
    const outcome = pilotManifestSchema.safeParse({ ...BASE, people: [] });
    expect(outcome.success).toBe(true);
  });

  it("sigue aceptándolos cuando sí se declaran", () => {
    const outcome = pilotManifestSchema.safeParse({
      ...BASE,
      project: {
        ...BASE.project,
        officialTitle: "ESTUDIO DE IMPACTO AMBIENTAL DE LA VÍA …",
        locationLabel: "Cantón X, provincia Y",
      },
    });
    expect(outcome.success).toBe(true);
  });

  it("no acepta un título vacío disfrazado de declarado", () => {
    const outcome = pilotManifestSchema.safeParse({
      ...BASE,
      project: { ...BASE.project, officialTitle: "" },
    });
    expect(outcome.success).toBe(false);
    const paths = new Set(
      outcome.success ? [] : outcome.error.issues.map((issue) => issue.path.join(".")),
    );
    expect(paths.has("project.officialTitle")).toBe(true);
  });

  it("sigue exigiendo lo que el producto exige: un identificador y un nombre", () => {
    for (const field of ["slug", "name", "profileKey"] as const) {
      const project = { ...BASE.project, [field]: "" };
      expect(pilotManifestSchema.safeParse({ ...BASE, project }).success).toBe(false);
    }
  });

  it("rechaza un campo que nadie declaró", () => {
    const outcome = pilotManifestSchema.safeParse({
      ...BASE,
      project: { ...BASE.project, titulo: "por si acaso" },
    });
    expect(outcome.success).toBe(false);
  });
});
