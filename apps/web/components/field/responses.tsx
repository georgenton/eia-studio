import type { SurveyResponseList } from "@eia/application";
import { Chip, EmptyState, Panel, PanelBody, PanelHeader, StatusChip } from "@eia/ui";
import Link from "next/link";

import type { I18n } from "@/lib/locale";

import styles from "./responses.module.css";

export interface ResponsesFilterValues {
  readonly instrumentKey: string;
  readonly search: string;
  readonly technicianUserId: string;
  readonly status: string;
  readonly from: string;
  readonly to: string;
  readonly includeDrafts: boolean;
}

/**
 * *Encuestas y respuestas* — la lista de lo que el servidor ha recibido.
 *
 * Tres decisiones visibles en la pantalla y no sólo en el código:
 *
 * - **un borrador recibido se nombra como tal.** El teléfono lo sincronizó y el técnico no lo ha
 *   enviado; llamarlo encuesta sería contar como terminado un trabajo que no lo está;
 * - **no hay ningún botón de escritura.** Ni *Guardar*, ni *Enviar*, ni *Iniciar visita*. Nada en
 *   este recorrido muta una respuesta, y el aviso lo dice en palabras porque la ausencia de un
 *   botón no explica por qué falta;
 * - **la descarga no es la página.** El filtro viaja en la URL y la ruta de descarga lo vuelve a
 *   leer, así que el archivo trae todo el conjunto y no las filas que caben en la pantalla.
 */
export function ResponsesSurface({
  list,
  basePath,
  filters,
  canExport,
  i18n: { t, fmt },
}: {
  list: SurveyResponseList;
  basePath: string;
  filters: ResponsesFilterValues;
  canExport: boolean;
  i18n: I18n;
}) {
  const query = new URLSearchParams();
  if (filters.instrumentKey) query.set("ficha", filters.instrumentKey);
  if (filters.search) query.set("q", filters.search);
  if (filters.technicianUserId) query.set("tecnico", filters.technicianUserId);
  if (filters.status) query.set("estado", filters.status);
  if (filters.from) query.set("desde", filters.from);
  if (filters.to) query.set("hasta", filters.to);
  if (!filters.includeDrafts) query.set("borradores", "no");
  const suffix = query.toString() ? `?${query.toString()}` : "";

  return (
    <div className={styles.surface}>
      <Panel>
        <PanelHeader
          action={
            <Link className={styles.control} href={`${basePath}${suffix}`} prefetch={false}>
              {t("field.responses.refresh")}
            </Link>
          }
          label={t("field.responses.title")}
          note={t("field.responses.description")}
        />
        <PanelBody>
          <p className={styles.notice}>{t("field.responses.readOnlyNotice")}</p>
          <form action={basePath} className={styles.filters} method="get">
            <label className={styles.field}>
              <span className={styles.label}>{t("field.responses.filterInstrument")}</span>
              <select className={styles.control} defaultValue={filters.instrumentKey} name="ficha">
                <option value="">{t("field.responses.filterAll")}</option>
                {list.instruments.map((instrument) => (
                  <option key={instrument.key} value={instrument.key}>
                    {instrument.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.label}>{t("field.responses.filterSearch")}</span>
              <input
                className={styles.control}
                defaultValue={filters.search}
                name="q"
                type="text"
              />
            </label>
            <label className={styles.field}>
              <span className={styles.label}>{t("field.responses.filterTechnician")}</span>
              <select
                className={styles.control}
                defaultValue={filters.technicianUserId}
                name="tecnico"
              >
                <option value="">{t("field.responses.filterAll")}</option>
                {list.technicians.map((technician) => (
                  <option key={technician.id} value={technician.id}>
                    {technician.label}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.label}>{t("field.responses.filterStatus")}</span>
              <select className={styles.control} defaultValue={filters.status} name="estado">
                <option value="">{t("field.responses.filterAll")}</option>
                <option value="SUBMITTED">{t("vocabulary.instanceStatus.SUBMITTED")}</option>
                <option value="IN_PROGRESS">{t("vocabulary.instanceStatus.IN_PROGRESS")}</option>
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.label}>{t("field.responses.filterFrom")}</span>
              <input
                className={styles.control}
                defaultValue={filters.from}
                name="desde"
                type="date"
              />
            </label>
            <label className={styles.field}>
              <span className={styles.label}>{t("field.responses.filterTo")}</span>
              <input
                className={styles.control}
                defaultValue={filters.to}
                name="hasta"
                type="date"
              />
            </label>
            <label className={styles.checkbox}>
              <input
                defaultChecked={filters.includeDrafts}
                name="borradores"
                type="checkbox"
                value="si"
              />
              {t("field.responses.includeDrafts")}
            </label>
            <div className={styles.actions}>
              <button className={styles.control} type="submit">
                {t("field.responses.apply")}
              </button>
              <Link className={styles.control} href={basePath} prefetch={false}>
                {t("field.responses.clear")}
              </Link>
            </div>
          </form>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          action={
            canExport ? (
              <span className={styles.actions}>
                <a className={styles.control} href={`${basePath}/respuestas.xlsx${suffix}`}>
                  {t("field.responses.downloadXlsx")}
                </a>
                <a className={styles.control} href={`${basePath}/respuestas.csv${suffix}`}>
                  {t("field.responses.downloadCsv")}
                </a>
              </span>
            ) : undefined
          }
          label={t("field.responses.downloadSet")}
          note={
            canExport
              ? t("field.responses.resultCount", { shown: list.rows.length, total: list.total })
              : t("field.responses.exportDenied")
          }
        />
        <PanelBody>
          {list.rows.length === 0 ? (
            <EmptyState
              description={t("field.responses.emptyHint")}
              title={t("field.responses.empty")}
            />
          ) : (
            <>
              {list.total > list.rows.length ? (
                <p className={styles.notice}>
                  {t("field.responses.truncated", { shown: list.rows.length })}
                </p>
              ) : null}
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("responsesExport.reference")}</th>
                    <th>{t("responsesExport.parcel")}</th>
                    <th>{t("responsesExport.instrument")}</th>
                    <th>{t("responsesExport.version")}</th>
                    <th>{t("responsesExport.technician")}</th>
                    <th>{t("responsesExport.status")}</th>
                    <th>{t("responsesExport.lastAnswerReceivedAt")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.rows.map((row) => (
                    <tr data-testid="response-row" key={row.instanceId}>
                      <td className={styles.mono}>{row.reference}</td>
                      <td className={styles.mono}>
                        {row.parcelCode ?? row.temporaryParcelCode ?? ""}
                      </td>
                      <td>{row.instrumentName}</td>
                      <td className={styles.mono}>{row.versionLabel}</td>
                      <td>{row.technicianLabel}</td>
                      <td>
                        <StatusChip
                          label={t(`vocabulary.instanceStatus.${row.status}`)}
                          tone={row.status === "SUBMITTED" ? "ok" : "neutral"}
                        />
                        {row.supersededByInstanceId === null ? null : (
                          <Chip tone="warn">{t("field.responses.supersededBy")}</Chip>
                        )}
                      </td>
                      <td>
                        {row.lastAnswerReceivedAt === null
                          ? t("field.responses.empty")
                          : fmt.dateTime(row.lastAnswerReceivedAt)}
                      </td>
                      <td>
                        <Link
                          href={`${basePath}/${row.instanceId}${suffix}`}
                          prefetch={false}
                          data-testid="response-open"
                        >
                          {t("field.responses.view")}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </PanelBody>
      </Panel>
    </div>
  );
}
