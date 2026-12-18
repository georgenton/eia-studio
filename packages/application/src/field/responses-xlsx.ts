import type {
  FieldMediaKind,
  FieldMediaSource,
  InstanceStatus,
  QuestionSensitivity,
  QuestionType,
  Regime,
} from "@eia/domain";

import type { AnswerState, ResponsesExport, SurveyResponseDetail } from "./responses";
import { packWorkbook, safeSheetName, type Sheet } from "./xlsx-package";

type Word =
  | "title"
  | "project"
  | "tenant"
  | "environment"
  | "regime"
  | "exportedAt"
  | "filters"
  | "responseCount"
  | "withDrafts"
  | "withoutDrafts"
  | "personalIncluded"
  | "personalWithheld"
  | "sheetResponses"
  | "sheetAnswers"
  | "sheetAttachments"
  | "instanceId"
  | "reference"
  | "kind"
  | "parcel"
  | "temporaryParcel"
  | "instrument"
  | "version"
  | "technician"
  | "status"
  | "currency"
  | "startedAt"
  | "submittedAt"
  | "lastAnswerReceivedAt"
  | "answeredCount"
  | "corrects"
  | "supersededBy"
  | "section"
  | "questionCode"
  | "questionPrompt"
  | "answer"
  | "answerStateColumn"
  | "applicable"
  | "optionCodes"
  | "sensitivity"
  | "attachmentKind"
  | "attachmentSection"
  | "attachmentOrigin"
  | "fileName"
  | "capturedAt"
  | "sizeBytes"
  | "mimeType"
  | "note"
  | "link"
  | "none";

export type ResponsesWorkbookMessage =
  | `responsesExport.${Word}`
  | `responsesExport.answerState.${AnswerState}`
  | `responsesExport.responseKind.${"ASSIGNED" | "LOOSE"}`
  | `responsesExport.currencyState.${"CURRENT" | "SUPERSEDED"}`
  | `vocabulary.questionType.${QuestionType}`
  | `vocabulary.questionSensitivity.${QuestionSensitivity}`
  | `vocabulary.instanceStatus.${InstanceStatus}`
  | `vocabulary.regime.${Regime}`
  /* La clase y la procedencia de un adjunto: el libro los imprime en palabras (ADR-025, ADR-060). */
  | `vocabulary.mediaKind.${FieldMediaKind}`
  | `vocabulary.mediaSource.${FieldMediaSource}`
  | "common.yes"
  | "common.no";

export type ResponsesWorkbookTranslator = (
  key: ResponsesWorkbookMessage,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface RenderedResponsesFile {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

/**
 * La clase y la procedencia de un adjunto, en palabras y no en el valor almacenado.
 *
 * Imprimían `parcel`, `affectation`, `sketch`, `gallery` — el valor de la columna, en inglés, en un
 * entregable que recibe una consultoría. La regla de ADR-025 es exactamente ésta: *un valor
 * almacenado no se presenta; se presenta una etiqueta para él*, y el visor ya lo hacía mientras el
 * libro no. El `switch` existe para que el catálogo se compruebe en compilación: `t()` con una
 * plantilla no se verifica, y una palabra que falte en un idioma saldría impresa como su clave.
 */
function kindWord(t: ResponsesWorkbookTranslator, kind: string): string {
  switch (kind) {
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

function originWord(t: ResponsesWorkbookTranslator, origin: string | null): string {
  switch (origin) {
    case "camera":
      return t("vocabulary.mediaSource.camera");
    case "gallery":
      return t("vocabulary.mediaSource.gallery");
    case "file":
      return t("vocabulary.mediaSource.file");
    default:
      /* Una fila anterior a ADR-060 no declaró procedencia, y en blanco es lo honesto: decir
         «cámara» por omisión sería afirmar algo que nadie registró. */
      return "";
  }
}

function iso(value: Date | null): string {
  return value === null ? "" : value.toISOString();
}

/**
 * Lo que el visor lee en pantalla, en celdas.
 *
 * `readable` ya viene resuelto por `readableAnswer`, de modo que una etiqueta de opción, un «No» y
 * un número se escriben aquí exactamente como se leen allí: la interpretación vive en un sitio y no
 * en dos. Lo único que esta capa decide es el idioma de las dos palabras que el modelo de lectura
 * deja como claves.
 */
function cellValue(readable: string, t: ResponsesWorkbookTranslator): string {
  if (readable === "boolean.yes") return t("common.yes");
  if (readable === "boolean.no") return t("common.no");
  return readable;
}

/**
 * La dirección del adjunto dentro del producto, con el inquilino y el proyecto **resueltos**.
 *
 * Tres decisiones, y ninguna es nueva.
 *
 * Es **la ruta que ya existe**: `…/p/:project/media/:mediaId?from=field`, la misma que abre una
 * fotografía desde *Encuestas por vincular*. Una segunda ruta hacia el mismo archivo sería un
 * segundo sitio donde la autorización puede desviarse, y lo que decide —`issueFieldMediaDownload`,
 * bajo la política de fila de `field_media`— está debajo de las dos.
 *
 * Es una ruta **autenticada del producto**, no una URL firmada: una firma caduca en cinco minutos, y
 * un enlace muerto dentro de un archivo que alguien guardó hace semanas parece una pérdida de
 * evidencia. Quien abra este enlace vuelve a pasar por su sesión y sus permisos, hoy y en marzo.
 *
 * Y lleva el inquilino y el proyecto sustituidos. La primera versión escribía literalmente
 * `/t/{tenant}/p/{project}/…`, que no es un enlace sino una plantilla sin rellenar.
 */
function attachmentHref(data: ResponsesExport, _detail: SurveyResponseDetail, mediaId: string) {
  return `${data.workspaceBasePath}/media/${mediaId}?from=field`;
}

function headerRows(data: ResponsesExport, t: ResponsesWorkbookTranslator): ReadonlyArray<string> {
  return [
    t("responsesExport.title"),
    `${t("responsesExport.tenant")} · ${data.tenantName} — ${t("responsesExport.project")} · ${data.projectName}`,
    [
      `${t("responsesExport.environment")} · ${data.environment}`,
      `${t("responsesExport.regime")} · ${
        data.regimes.length === 0
          ? "—"
          : data.regimes.map((regime) => t(`vocabulary.regime.${regime}`)).join(" / ")
      }`,
      `${t("responsesExport.exportedAt")} · ${data.generatedAt.toISOString()}`,
    ].join("   ·   "),
    `${t("responsesExport.filters")} · ${data.filtersDescription}`,
    [
      data.includesDrafts ? t("responsesExport.withDrafts") : t("responsesExport.withoutDrafts"),
      data.exportsPersonalValues
        ? t("responsesExport.personalIncluded")
        : t("responsesExport.personalWithheld"),
      t("responsesExport.responseCount", { count: data.responses.length }),
    ].join(" · "),
  ];
}

/** Vigente o sustituida, también en los datos planos: la historia no se mezcla con lo actual. */
function currency(detail: SurveyResponseDetail, t: ResponsesWorkbookTranslator): string {
  return detail.header.supersededByInstanceId === null
    ? t("responsesExport.currencyState.CURRENT")
    : t("responsesExport.currencyState.SUPERSEDED");
}

function responseRow(
  detail: SurveyResponseDetail,
  t: ResponsesWorkbookTranslator,
): ReadonlyArray<string> {
  const h = detail.header;
  return [
    h.instanceId,
    h.reference,
    t(`responsesExport.responseKind.${h.kind}`),
    h.parcelCode ?? "",
    h.temporaryParcelCode ?? "",
    h.instrumentName,
    h.versionLabel,
    h.technicianLabel,
    t(`vocabulary.instanceStatus.${h.status}`),
    currency(detail, t),
    iso(h.startedAt),
    iso(h.submittedAt),
    iso(h.lastAnswerReceivedAt),
    String(h.answeredCount),
    h.correctsInstanceId ?? "",
    h.supersededByInstanceId ?? "",
  ];
}

export async function renderResponsesWorkbook(input: {
  readonly export: ResponsesExport;
  readonly t: ResponsesWorkbookTranslator;
}): Promise<RenderedResponsesFile> {
  const { export: data, t } = input;
  const intro = headerRows(data, t);
  const w = (key: Word) => t(`responsesExport.${key}`);

  const sheets: Sheet[] = [
    {
      name: safeSheetName(w("sheetResponses"), "Encuestas"),
      introductoryRows: intro,
      headings: [
        w("instanceId"),
        w("reference"),
        w("kind"),
        w("parcel"),
        w("temporaryParcel"),
        w("instrument"),
        w("version"),
        w("technician"),
        w("status"),
        w("currency"),
        w("startedAt"),
        w("submittedAt"),
        w("lastAnswerReceivedAt"),
        w("answeredCount"),
        w("corrects"),
        w("supersededBy"),
      ],
      rows: data.responses.map((detail) => responseRow(detail, t)),
      widths: [38, 18, 14, 14, 16, 48, 10, 26, 14, 16, 24, 24, 24, 12, 38, 38],
    },
    {
      name: safeSheetName(w("sheetAnswers"), "Respuestas"),
      introductoryRows: intro,
      headings: [
        w("instanceId"),
        w("reference"),
        w("parcel"),
        w("instrument"),
        w("version"),
        w("section"),
        w("questionCode"),
        w("questionPrompt"),
        w("answer"),
        w("answerStateColumn"),
        w("applicable"),
        w("optionCodes"),
        w("sensitivity"),
        w("technician"),
        w("status"),
        w("currency"),
        w("submittedAt"),
        w("lastAnswerReceivedAt"),
      ],
      rows: data.responses.flatMap((detail) =>
        detail.answers.map((line) => [
          detail.header.instanceId,
          detail.header.reference,
          detail.header.parcelCode ?? detail.header.temporaryParcelCode ?? "",
          detail.header.instrumentName,
          detail.header.versionLabel,
          line.section ?? "",
          line.code,
          line.prompt,
          cellValue(line.readable, t),
          t(`responsesExport.answerState.${line.state}`),
          line.applicable ? t("common.yes") : t("common.no"),
          line.optionCodes.join(" "),
          t(`vocabulary.questionSensitivity.${line.sensitivity}`),
          detail.header.technicianLabel,
          t(`vocabulary.instanceStatus.${detail.header.status}`),
          currency(detail, t),
          iso(detail.header.submittedAt),
          iso(detail.header.lastAnswerReceivedAt),
        ]),
      ),
      widths: [38, 16, 14, 40, 10, 38, 22, 70, 46, 26, 12, 22, 20, 24, 14, 16, 24, 24],
    },
    {
      name: safeSheetName(w("sheetAttachments"), "Adjuntos"),
      introductoryRows: intro,
      headings: [
        w("instanceId"),
        w("reference"),
        w("parcel"),
        w("attachmentKind"),
        w("attachmentSection"),
        w("attachmentOrigin"),
        w("fileName"),
        w("capturedAt"),
        w("mimeType"),
        w("sizeBytes"),
        w("note"),
        w("link"),
      ],
      rows: data.responses.flatMap((detail) =>
        detail.attachments.map((attachment) => [
          detail.header.instanceId,
          detail.header.reference,
          detail.header.parcelCode ?? detail.header.temporaryParcelCode ?? "",
          kindWord(t, attachment.kind),
          attachment.section ?? "",
          originWord(t, attachment.origin),
          attachment.originalFilename ?? "",
          attachment.capturedAt.toISOString(),
          attachment.mimeType ?? "",
          attachment.sizeBytes === null ? "" : String(attachment.sizeBytes),
          attachment.note ?? "",
          attachmentHref(data, detail, attachment.id),
        ]),
      ),
      widths: [38, 16, 14, 18, 44, 20, 36, 24, 26, 14, 40, 76],
    },
  ];

  const slug = data.projectSlug.replace(/[^a-zA-Z0-9_-]/gu, "-").slice(0, 100) || "proyecto";
  return {
    fileName: `respuestas-${slug}-${data.generatedAt.toISOString().slice(0, 10)}.xlsx`,
    bytes: await packWorkbook(sheets),
  };
}

/**
 * El mismo contenido en CSV, UTF-8 con BOM.
 *
 * El BOM es lo que hace que Excel en Windows abra las tildes bien sin que nadie toque el fichero.
 * Un valor que empiece por `=`, `+`, `-` o `@` se emite anteponiendo una comilla simple, que las
 * hojas de cálculo interpretan como «esto es texto»: el dato original no se altera y la fórmula no
 * se ejecuta. Las comillas, los saltos de línea y los puntos y comas viajan entrecomillados.
 *
 * Las cuatro líneas de cabecera van como comentarios `#`, de modo que el archivo lleva proyecto,
 * entorno, régimen, extracción y filtros sin que nadie tenga que buscarlos en otro sitio.
 */
export function renderResponsesCsv(input: {
  readonly export: ResponsesExport;
  readonly t: ResponsesWorkbookTranslator;
}): RenderedResponsesFile {
  const { export: data, t } = input;
  const w = (key: Word) => t(`responsesExport.${key}`);
  const lines: string[][] = [
    [
      w("instanceId"),
      w("reference"),
      w("kind"),
      w("parcel"),
      w("temporaryParcel"),
      w("instrument"),
      w("version"),
      w("section"),
      w("questionCode"),
      w("questionPrompt"),
      w("answer"),
      w("answerStateColumn"),
      w("applicable"),
      w("optionCodes"),
      w("sensitivity"),
      w("technician"),
      w("status"),
      w("currency"),
      w("startedAt"),
      w("submittedAt"),
      w("lastAnswerReceivedAt"),
    ],
  ];
  for (const detail of data.responses) {
    for (const line of detail.answers) {
      lines.push([
        detail.header.instanceId,
        detail.header.reference,
        t(`responsesExport.responseKind.${detail.header.kind}`),
        detail.header.parcelCode ?? "",
        detail.header.temporaryParcelCode ?? "",
        detail.header.instrumentName,
        detail.header.versionLabel,
        line.section ?? "",
        line.code,
        line.prompt,
        cellValue(line.readable, t),
        t(`responsesExport.answerState.${line.state}`),
        line.applicable ? t("common.yes") : t("common.no"),
        line.optionCodes.join(" "),
        t(`vocabulary.questionSensitivity.${line.sensitivity}`),
        detail.header.technicianLabel,
        t(`vocabulary.instanceStatus.${detail.header.status}`),
        currency(detail, t),
        iso(detail.header.startedAt),
        iso(detail.header.submittedAt),
        iso(detail.header.lastAnswerReceivedAt),
      ]);
    }
  }
  const preamble = headerRows(data, t)
    .map((row) => `# ${row.replace(/\r?\n/gu, " ")}`)
    .join("\r\n");
  const body = lines.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const slug = data.projectSlug.replace(/[^a-zA-Z0-9_-]/gu, "-").slice(0, 100) || "proyecto";
  return {
    fileName: `respuestas-${slug}-${data.generatedAt.toISOString().slice(0, 10)}.csv`,
    bytes: new TextEncoder().encode(`\uFEFF${preamble}\r\n${body}\r\n`),
  };
}

/**
 * Los adjuntos en CSV, aparte, porque una fila de adjunto y una fila de respuesta no son lo mismo.
 *
 * El libro de cálculo los pone en su hoja; el CSV plano no tiene hojas, así que la descarga CSV del
 * conjunto entrega el fichero de respuestas y éste queda disponible para quien lo pida por su
 * propia ruta. No se mezclan en un solo CSV con columnas vacías a medias.
 */
export function renderAttachmentsCsv(input: {
  readonly export: ResponsesExport;
  readonly t: ResponsesWorkbookTranslator;
}): RenderedResponsesFile {
  const { export: data, t } = input;
  const w = (key: Word) => t(`responsesExport.${key}`);
  const lines: string[][] = [
    [
      w("instanceId"),
      w("reference"),
      w("parcel"),
      w("attachmentKind"),
      w("attachmentSection"),
      w("attachmentOrigin"),
      w("fileName"),
      w("capturedAt"),
      w("mimeType"),
      w("sizeBytes"),
      w("note"),
      w("link"),
    ],
  ];
  for (const detail of data.responses) {
    for (const attachment of detail.attachments) {
      lines.push([
        detail.header.instanceId,
        detail.header.reference,
        detail.header.parcelCode ?? detail.header.temporaryParcelCode ?? "",
        kindWord(t, attachment.kind),
        attachment.section ?? "",
        originWord(t, attachment.origin),
        attachment.originalFilename ?? "",
        attachment.capturedAt.toISOString(),
        attachment.mimeType ?? "",
        attachment.sizeBytes === null ? "" : String(attachment.sizeBytes),
        attachment.note ?? "",
        attachmentHref(data, detail, attachment.id),
      ]);
    }
  }
  const slug = data.projectSlug.replace(/[^a-zA-Z0-9_-]/gu, "-").slice(0, 100) || "proyecto";
  return {
    fileName: `adjuntos-${slug}-${data.generatedAt.toISOString().slice(0, 10)}.csv`,
    bytes: new TextEncoder().encode(
      `\uFEFF${lines.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`,
    ),
  };
}

function csvCell(value: string): string {
  const guarded = /^[=+\-@\t\r]/u.test(value) ? `'${value}` : value;
  return `"${guarded.replace(/"/gu, '""')}"`;
}
