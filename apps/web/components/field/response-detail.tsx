import type { SurveyResponseDetail } from "@eia/application";
import { Panel, PanelBody, PanelHeader, StatusChip } from "@eia/ui";
import Link from "next/link";

import type { I18n } from "@/lib/locale";

import styles from "./responses.module.css";

/**
 * Una entrevista, leída contra la versión con la que se contestó.
 *
 * La pantalla escribe las tres cosas que pueden ocurrirle a una pregunta — *Respondida*,
 * *Sin responder* y *Respondida · dato reservado* — y ninguna de ellas es una celda en blanco. Un
 * cero es un cero, un «No» es un «No» y una opción *Ninguna* es la opción que alguien eligió.
 *
 * No hay aquí ningún control de escritura y ningún autoguardado: abrir esta página no inicia una
 * visita, no toca el borrador del técnico y no cambia su fecha.
 */
export function ResponseDetailSurface({
  detail,
  basePath,
  backHref,
  canExport,
  i18n: { t, fmt },
}: {
  detail: SurveyResponseDetail;
  basePath: string;
  backHref: string;
  canExport: boolean;
  i18n: I18n;
}) {
  const h = detail.header;
  const sections: Array<{ heading: string | null; lines: typeof detail.answers }> = [];
  for (const line of detail.answers) {
    const last = sections.at(-1);
    if (last && last.heading === line.section) last.lines = [...last.lines, line];
    else sections.push({ heading: line.section, lines: [line] });
  }

  return (
    <div className={styles.surface}>
      <Panel>
        <PanelHeader
          action={
            canExport ? (
              <span className={styles.actions}>
                <a className={styles.control} href={`${basePath}/respuestas.xlsx`}>
                  {t("field.responses.downloadXlsx")}
                </a>
                <a className={styles.control} href={`${basePath}/respuestas.csv`}>
                  {t("field.responses.downloadCsv")}
                </a>
              </span>
            ) : undefined
          }
          badge={
            <StatusChip
              label={t(`vocabulary.instanceStatus.${h.status}`)}
              tone={h.status === "SUBMITTED" ? "ok" : "neutral"}
            />
          }
          label={`${h.reference} · ${h.instrumentName}`}
          note={t("field.responses.readOnlyNotice")}
        />
        <PanelBody>
          {h.status === "IN_PROGRESS" ? (
            <p className={styles.notice}>{t("field.responses.draftNotice")}</p>
          ) : null}
          {h.correctsInstanceId === null ? null : (
            <p className={styles.notice}>
              {t("field.responses.correctionOf")} ·{" "}
              <Link href={`${backHref}/${h.correctsInstanceId}`} prefetch={false}>
                {t("field.responses.view")}
              </Link>
            </p>
          )}
          {h.supersededByInstanceId === null ? null : (
            <p className={styles.notice}>
              {t("field.responses.supersededBy")} ·{" "}
              <Link href={`${backHref}/${h.supersededByInstanceId}`} prefetch={false}>
                {t("field.responses.view")}
              </Link>
            </p>
          )}
          <div className={styles.meta}>
            <div>
              <span className={styles.metaLabel}>{t("responsesExport.project")}</span>
              {detail.projectName}
            </div>
            <div>
              <span className={styles.metaLabel}>{t("responsesExport.parcel")}</span>
              <span className={styles.mono}>
                {h.parcelCode ?? h.temporaryParcelCode ?? t("field.responses.empty")}
              </span>
            </div>
            <div>
              <span className={styles.metaLabel}>{t("responsesExport.kind")}</span>
              {t(`responsesExport.responseKind.${h.kind}`)}
            </div>
            <div>
              <span className={styles.metaLabel}>{t("responsesExport.version")}</span>
              <span className={styles.mono}>{h.versionLabel}</span>
            </div>
            <div>
              <span className={styles.metaLabel}>{t("responsesExport.technician")}</span>
              {h.technicianLabel}
            </div>
            <div>
              <span className={styles.metaLabel}>{t("responsesExport.startedAt")}</span>
              {h.startedAt === null ? "—" : fmt.dateTime(h.startedAt)}
            </div>
            <div>
              <span className={styles.metaLabel}>{t("responsesExport.submittedAt")}</span>
              {h.submittedAt === null ? "—" : fmt.dateTime(h.submittedAt)}
            </div>
            <div>
              <span className={styles.metaLabel}>{t("responsesExport.lastReceivedAt")}</span>
              {h.lastReceivedAt === null
                ? t("field.responses.empty")
                : fmt.dateTime(h.lastReceivedAt)}
            </div>
          </div>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader label={t("field.responses.attachments")} />
        <PanelBody>
          {detail.attachments.length === 0 ? (
            <p className={styles.notice}>{t("field.responses.noAttachments")}</p>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("responsesExport.attachmentKind")}</th>
                  <th>{t("responsesExport.capturedAt")}</th>
                  <th>{t("responsesExport.mimeType")}</th>
                  <th>{t("responsesExport.sizeBytes")}</th>
                  <th>{t("responsesExport.note")}</th>
                </tr>
              </thead>
              <tbody>
                {detail.attachments.map((attachment) => (
                  <tr key={attachment.id}>
                    <td>{attachment.kind}</td>
                    <td>{fmt.dateTime(attachment.capturedAt)}</td>
                    <td className={styles.mono}>{attachment.mimeType ?? "—"}</td>
                    <td className={styles.mono}>
                      {attachment.sizeBytes === null ? "—" : fmt.bytes(attachment.sizeBytes)}
                    </td>
                    <td>{attachment.note ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          label={t("field.responses.answers")}
          note={t("responsesExport.responseCount", { count: h.answeredCount })}
        />
        <PanelBody>
          {sections.map((section, index) => (
            <section key={`${section.heading ?? "sin-seccion"}-${index}`}>
              {section.heading === null ? null : (
                <h3 className={styles.sectionHeading}>{section.heading}</h3>
              )}
              {section.lines.map((line) => (
                <div className={styles.answerRow} data-testid="answer-line" key={line.code}>
                  <span className={styles.mono}>{line.code}</span>
                  <span>{line.prompt}</span>
                  {line.state === "ANSWERED" ? (
                    <span className={styles.answerValue} data-answer-state="ANSWERED">
                      {line.readable === "boolean.yes"
                        ? t("common.yes")
                        : line.readable === "boolean.no"
                          ? t("common.no")
                          : line.readable}
                    </span>
                  ) : (
                    <span className={styles.answerAbsent} data-answer-state={line.state}>
                      {t(`responsesExport.answerState.${line.state}`)}
                    </span>
                  )}
                </div>
              ))}
            </section>
          ))}
        </PanelBody>
      </Panel>

      <p>
        <Link href={backHref} prefetch={false}>
          {t("field.responses.title")}
        </Link>
      </p>
    </div>
  );
}
