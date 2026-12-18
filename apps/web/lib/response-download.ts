import {
  buildResponsesExport,
  loadWorkspaceHeader,
  renderResponsesCsv,
  renderResponsesWorkbook,
  type RenderedResponsesFile,
  type SurveyResponseFilters,
} from "@eia/application";
import { type RequestContext } from "@eia/domain";
import { NextResponse } from "next/server";

import { getDb } from "@/lib/db";
import { getI18n } from "@/lib/locale";

/**
 * Las dos descargas de *Encuestas y respuestas*, en un sitio.
 *
 * Qué se baja lo decide `buildResponsesExport`, que vuelve a exigir `field.responses.read` y
 * `field.responses.export` bajo el contexto verificado: esta función no autoriza nada, no comprueba
 * el permiso y **no escribe el rastro**. La constancia de quién bajó qué, cuándo, con qué filtro y
 * cuántas filas (§9.3) se escribe dentro del propio caso de uso, en la misma transacción con
 * contexto que leyó las respuestas — donde `audit.log` tiene su política de fila puesta y donde un
 * fallo al registrar hace fallar la descarga entera, en lugar de entregarla sin rastro.
 */
export async function respondWithResponsesExport(
  ctx: RequestContext,
  tenantSlug: string,
  projectSlug: string,
  filters: SurveyResponseFilters,
  filtersDescription: string,
  filterFields: ReadonlyArray<string>,
  format: "xlsx" | "csv",
): Promise<NextResponse> {
  const db = getDb();
  const header = await loadWorkspaceHeader(db, ctx);
  const projectName =
    header.projects.find((project) => project.slug === projectSlug)?.name ?? projectSlug;
  const generatedAt = new Date();

  const { t, fmt } = await getI18n();
  const data = await buildResponsesExport(db, ctx, filters, {
    tenantName: header.tenantName,
    projectName,
    projectSlug,
    /*
     * La dirección del espacio de trabajo, ya resuelta, para que un adjunto enumerado en el archivo
     * lleve un enlace que se abre (§9.2). Se compone de los mismos segmentos que la página en la que
     * está el lector, no de una variable de entorno con el dominio: un archivo descargado desde
     * staging no debe llevar enlaces a producción.
     */
    workspaceBasePath: `/t/${tenantSlug}/p/${projectSlug}`,
    /*
     * El entorno y el régimen van impresos en la cabecera porque un archivo se queda en el
     * ordenador de alguien durante meses. Un Excel con respuestas de ensayo y uno con entrevistas
     * reales se parecen demasiado, y la diferencia entre los dos es exactamente lo que el invariante
     * 4 obliga a decir donde el dato se lee.
     */
    environment: process.env.APP_ENV ?? "desconocido",
    generatedAt,
    filtersDescription,
    filterFields,
    format,
    /*
     * El mismo formateo que el visor, y por la misma razón que §9.4 pide un modelo de lectura
     * compartido: una cifra que en pantalla se lee «1,5» y en el archivo «1.5» son dos lecturas del
     * mismo dato, y quien compare las dos tendrá que decidir cuál es la buena.
     *
     * `exact` y no `decimal`: una respuesta es un dato que alguien tecleó, no un indicador. Con
     * `decimal` la coordenada `-9.512.345,25` salía `-9.512.345,3` y el archivo perdía veinticinco
     * centímetros de posición sin decirlo (aceptación del 18 dic 2026).
     */
    formatNumber: (value) => fmt.exact(value),
  });

  const file: RenderedResponsesFile =
    format === "xlsx"
      ? await renderResponsesWorkbook({ export: data, t })
      : renderResponsesCsv({ export: data, t });

  return new NextResponse(new Uint8Array(file.bytes), {
    headers: {
      "content-type":
        format === "xlsx"
          ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          : "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${file.fileName}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
