import type { SurveyResponseDetail } from "@eia/application";
import { Panel, PanelBody, PanelHeader, StatusChip } from "@eia/ui";
import Link from "next/link";

import type { Translator } from "@eia/i18n";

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

/**
 * La palabra de un valor guardado, comprobada contra el catálogo.
 *
 * El modelo de lectura tipa `kind` y `origin` como `string` porque vienen de una columna, así que
 * `t()` con una plantilla no se puede verificar. El `switch` devuelve la comprobación a la
 * compilación: una palabra que falte en un idioma rompe la construcción en vez de aparecer en
 * pantalla como `gallery`.
 */
function mediaWord(t: Translator, ns: "mediaKind" | "mediaSource", value: string): string {
  if (ns === "mediaKind") {
    switch (value) {
      case "parcel":
        return t("vocabulary.mediaKind.parcel");
      case "affectation":
        return t("vocabulary.mediaKind.affectation");
      case "access":
        return t("vocabulary.mediaKind.access");
      case "sketch":
        return t("vocabulary.mediaKind.sketch");
      default:
        return t("vocabulary.mediaKind.other");
    }
  }
  switch (value) {
    case "camera":
      return t("vocabulary.mediaSource.camera");
    case "gallery":
      return t("vocabulary.mediaSource.gallery");
    default:
      return t("vocabulary.mediaSource.file");
  }
}

export function ResponseDetailSurface({
  detail,
  basePath,
  workspacePath,
  backHref,
  canExport,
  i18n: { t, fmt },
}: {
  detail: SurveyResponseDetail;
  basePath: string;
  /** La raíz del proyecto, `/t/:tenant/p/:project`: de ahí cuelga la ruta de medios. */
  workspacePath: string;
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
              <span className={styles.metaLabel}>{t("responsesExport.lastAnswerReceivedAt")}</span>
              {h.lastAnswerReceivedAt === null
                ? t("field.responses.empty")
                : fmt.dateTime(h.lastAnswerReceivedAt)}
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
                  <th>{t("responsesExport.attachmentSection")}</th>
                  <th>{t("responsesExport.attachmentOrigin")}</th>
                  <th>{t("responsesExport.fileName")}</th>
                  <th>{t("responsesExport.capturedAt")}</th>
                  <th>{t("responsesExport.mimeType")}</th>
                  <th>{t("responsesExport.sizeBytes")}</th>
                  <th>{t("responsesExport.note")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {detail.attachments.map((attachment) => (
                  <tr key={attachment.id}>
                    <td>{mediaWord(t, "mediaKind", attachment.kind)}</td>
                    {/* El apartado que lo pide, para que un croquis se lea como croquis y no como
                        una fotografía más del predio. */}
                    <td>{attachment.section ?? "—"}</td>
                    {/* En palabras: `gallery` en pantalla no le dice a nadie si hubo visita. */}
                    <td data-attachment-origin={attachment.origin ?? ""}>
                      {attachment.origin === null
                        ? "—"
                        : mediaWord(t, "mediaSource", attachment.origin)}
                    </td>
                    <td>{attachment.originalFilename ?? "—"}</td>
                    <td>{fmt.dateTime(attachment.capturedAt)}</td>
                    <td className={styles.mono}>{attachment.mimeType ?? "—"}</td>
                    <td className={styles.mono}>
                      {attachment.sizeBytes === null ? "—" : fmt.bytes(attachment.sizeBytes)}
                    </td>
                    <td>{attachment.note ?? ""}</td>
                    <td>
                      {/*
                        La ruta privada que ya existe para abrir una fotografía de campo
                        (`…/media/:id?from=field`), no una URL firmada guardada en la página. Quien
                        la siga vuelve a pasar por su sesión y por la política de fila de
                        `field_media`: un técnico llega a la suya, coordinación a la del proyecto, y
                        cualquier otro recibe el mismo 404 que un adjunto inexistente.

                        Cuelga de `workspacePath` y **no** de `basePath`. `basePath` es la URL de
                        esta encuesta —la que usan sus dos descargas—, y la ruta de medios vive bajo
                        el proyecto, así que colgarla de aquí daba
                        `…/field/responses/:instanceId/media/:id`, que no es ninguna ruta: el enlace
                        *Abrir* respondía 404 en todos los adjuntos.
                      */}
                      <a
                        data-testid="attachment-open"
                        href={`${workspacePath}/media/${attachment.id}?from=field`}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {t("common.open")}
                      </a>
                    </td>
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
                  {/*
                    Contestada y hoy ya no aplica. Son dos hechos distintos y los dos se escriben:
                    borrar de la lectura un valor que el técnico sí escribió —porque una condición
                    cambió después— sería ocultar trabajo hecho.
                  */}
                  {line.state === "ANSWERED" && !line.applicable ? (
                    <span className={styles.answerAbsent} data-answer-applicable="false">
                      {t("responsesExport.answerState.NOT_APPLICABLE")}
                    </span>
                  ) : null}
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
