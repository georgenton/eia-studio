import { territoryCatalogueSchema, type TerritoryCatalogue } from "@eia/domain";

import generated from "./ec-dpa.generated.json" with { type: "json" };

/**
 * The territorial catalogue the product ships, checked once at import.
 *
 * The JSON beside this file is written only by `tooling/scripts/build-territory-catalogue.mjs`
 * from the state's own workbook, and it carries where it came from — publisher, dataset, resource
 * URL, the date it was retrieved and the SHA-256 of the file that was read — so *which edition is
 * this?* is answered by the artefact rather than by a changelog entry somebody has to trust.
 *
 * Parsing it here rather than casting it means a hand-edited catalogue fails at boot, in the
 * process that serves it, instead of at a technician's thumb in the field.
 */
export const EC_TERRITORY: TerritoryCatalogue = territoryCatalogueSchema.parse(generated);

export const EC_TERRITORY_EDITION = EC_TERRITORY.edition;
export const EC_TERRITORY_SOURCE = EC_TERRITORY.source;
