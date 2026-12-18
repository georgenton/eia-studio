import type { InstanceStatus } from "@eia/domain";

import type { SurveyResponseFilters } from "@eia/application";

/**
 * El filtro que la pantalla enseña y el que la descarga aplica son el mismo.
 *
 * Vive aquí, y no en cada ruta, porque la obligación de §9 es que el archivo traiga **todo** el
 * conjunto que cumple el filtro: si la página y la descarga lo interpretaran por separado, el
 * usuario vería una cifra y bajaría otra, y nadie lo notaría hasta tener el Excel delante.
 */
export interface ParsedResponseFilters {
  readonly filters: SurveyResponseFilters;
  readonly values: {
    readonly instrumentKey: string;
    readonly search: string;
    readonly technicianUserId: string;
    readonly status: string;
    readonly from: string;
    readonly to: string;
    readonly includeDrafts: boolean;
  };
  readonly description: string;
  /**
   * Qué campos se filtraron, **sin sus valores**, para el rastro de auditoría.
   *
   * `description` lleva los valores y viaja en la cabecera del archivo, donde sirve y donde su
   * lector ya tiene permiso para leerlos. Un filtro por predio o por folio nombra un sitio y a veces
   * a una familia, así que `audit.log` se queda con los nombres de los campos (SECURITY.md §9).
   */
  readonly fields: ReadonlyArray<string>;
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/u;

function one(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return (value ?? "").trim();
}

export function parseResponseFilters(
  input: Readonly<Record<string, string | string[] | undefined>>,
): ParsedResponseFilters {
  const instrumentKey = one(input.ficha).slice(0, 120);
  const search = one(input.q).slice(0, 80);
  const rawTechnician = one(input.tecnico);
  const technicianUserId = UUID_SHAPE.test(rawTechnician) ? rawTechnician : "";
  const rawStatus = one(input.estado);
  const status: InstanceStatus | "" =
    rawStatus === "SUBMITTED" || rawStatus === "IN_PROGRESS" ? rawStatus : "";
  const rawFrom = one(input.desde);
  const from = DATE_SHAPE.test(rawFrom) ? rawFrom : "";
  const rawTo = one(input.hasta);
  const to = DATE_SHAPE.test(rawTo) ? rawTo : "";
  // Ausente significa *incluir*: el valor por defecto de §9 es que los borradores recibidos
  // aparezcan, y sólo un `no` explícito —o una casilla desmarcada— los deja fuera.
  const includeDrafts = one(input.borradores) !== "no";

  const parts: string[] = [];
  if (instrumentKey) parts.push(`ficha=${instrumentKey}`);
  if (search) parts.push(`predio/folio=${search}`);
  if (technicianUserId) parts.push("técnico=1");
  if (status) parts.push(`estado=${status}`);
  if (from) parts.push(`desde=${from}`);
  if (to) parts.push(`hasta=${to}`);
  parts.push(includeDrafts ? "borradores=incluidos" : "borradores=excluidos");

  return {
    filters: {
      instrumentKey: instrumentKey || null,
      search: search || null,
      technicianUserId: technicianUserId || null,
      status: status || null,
      fromDate: from || null,
      toDate: to || null,
      includeDrafts,
    },
    values: { instrumentKey, search, technicianUserId, status, from, to, includeDrafts },
    description: parts.join(" · "),
    fields: [
      ...(instrumentKey ? ["instrument"] : []),
      ...(search ? ["search"] : []),
      ...(technicianUserId ? ["technician"] : []),
      ...(status ? ["status"] : []),
      ...(from ? ["from"] : []),
      ...(to ? ["to"] : []),
      includeDrafts ? "drafts_included" : "drafts_excluded",
    ],
  };
}
