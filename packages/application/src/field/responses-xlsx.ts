import type { InstanceStatus, QuestionSensitivity, QuestionType } from "@eia/domain";

import type { AnswerState, ResponsesExport, SurveyResponseDetail } from "./responses";
import { packWorkbook, safeSheetName, type Sheet } from "./xlsx-package";

type Word =
  | "title"
  | "project"
  | "tenant"
  | "exportedAt"
  | "filters"
  | "statesIncluded"
  | "responseCount"
  | "withDrafts"
  | "withoutDrafts"
  | "personalIncluded"
  | "personalWithheld"
  | "sheetResponses"
  | "sheetAnswers"
  | "sheetAttachments"
  | "reference"
  | "kind"
  | "parcel"
  | "temporaryParcel"
  | "instrument"
  | "version"
  | "technician"
  | "status"
  | "startedAt"
  | "submittedAt"
  | "lastReceivedAt"
  | "answeredCount"
  | "corrects"
  | "supersededBy"
  | "section"
  | "questionCode"
  | "questionPrompt"
  | "answer"
  | "answerStateColumn"
  | "optionCodes"
  | "sensitivity"
  | "attachmentKind"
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
  | `vocabulary.questionType.${QuestionType}`
  | `vocabulary.questionSensitivity.${QuestionSensitivity}`
  | `vocabulary.instanceStatus.${InstanceStatus}`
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

function iso(value: Date | null): string {
  return value === null ? "" : value.toISOString();
}

/**
 * Lo que el visor lee en pantalla, en celdas.
 *
 * `readable` ya viene resuelto por `readableAnswer`, de modo que una etiqueta de opción, un «No» y
 * un número se escriben aquí exactamente como se leen allí: la interpretación vive en un sitio y no
 * en dos. Lo único que esta capa decide es el idioma de las tres palabras que el modelo de lectura
 * deja como claves — `boolean.yes`, `boolean.no` y los tres estados de respuesta.
 */
function cellValue(readable: string, t: ResponsesWorkbookTranslator): string {
  if (readable === "boolean.yes") return t("common.yes");
  if (readable === "boolean.no") return t("common.no");
  return readable;
}

function headerRows(data: ResponsesExport, t: ResponsesWorkbookTranslator): ReadonlyArray<string> {
  return [
    t("responsesExport.title"),
    `${t("responsesExport.tenant")} · ${data.tenantName} — ${t("responsesExport.project")} · ${data.projectName}`,
    `${t("responsesExport.exportedAt")} · ${data.generatedAt.toISOString()}`,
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

function responseRow(
  detail: SurveyResponseDetail,
  t: ResponsesWorkbookTranslator,
): ReadonlyArray<string> {
  const h = detail.header;
  return [
    h.reference,
    t(`responsesExport.responseKind.${h.kind}`),
    h.parcelCode ?? "",
    h.temporaryParcelCode ?? "",
    h.instrumentName,
    h.versionLabel,
    h.technicianLabel,
    t(`vocabulary.instanceStatus.${h.status}`),
    iso(h.startedAt),
    iso(h.submittedAt),
    iso(h.lastReceivedAt),
    String(h.answeredCount),
    h.correctsInstanceId ?? "",
    h.supersededByInstanceId ?? "",
  ];
}

export async function renderResponsesWorkbook(input: {
  readonly export: ResponsesExport;
  readonly projectSlug: string;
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
        w("reference"),
        w("kind"),
        w("parcel"),
        w("temporaryParcel"),
        w("instrument"),
        w("version"),
        w("technician"),
        w("status"),
        w("startedAt"),
        w("submittedAt"),
        w("lastReceivedAt"),
        w("answeredCount"),
        w("corrects"),
        w("supersededBy"),
      ],
      rows: data.responses.map((detail) => responseRow(detail, t)),
      widths: [18, 18, 14, 16, 48, 10, 26, 14, 24, 24, 24, 12, 38, 38],
    },
    {
      name: safeSheetName(w("sheetAnswers"), "Respuestas"),
      introductoryRows: intro,
      headings: [
        w("reference"),
        w("parcel"),
        w("instrument"),
        w("version"),
        w("section"),
        w("questionCode"),
        w("questionPrompt"),
        w("answer"),
        w("answerStateColumn"),
        w("optionCodes"),
        w("sensitivity"),
        w("technician"),
        w("status"),
        w("submittedAt"),
        w("lastReceivedAt"),
      ],
      rows: data.responses.flatMap((detail) =>
        detail.answers.map((line) => [
          detail.header.reference,
          detail.header.parcelCode ?? detail.header.temporaryParcelCode ?? "",
          detail.header.instrumentName,
          detail.header.versionLabel,
          line.section ?? "",
          line.code,
          line.prompt,
          cellValue(line.readable, t),
          t(`responsesExport.answerState.${line.state}`),
          line.optionCodes.join(" "),
          t(`vocabulary.questionSensitivity.${line.sensitivity}`),
          detail.header.technicianLabel,
          t(`vocabulary.instanceStatus.${detail.header.status}`),
          iso(detail.header.submittedAt),
          iso(detail.header.lastReceivedAt),
        ]),
      ),
      widths: [16, 14, 40, 10, 38, 22, 70, 46, 24, 22, 20, 24, 14, 24, 24],
    },
    {
      name: safeSheetName(w("sheetAttachments"), "Adjuntos"),
      introductoryRows: intro,
      headings: [
        w("reference"),
        w("parcel"),
        w("attachmentKind"),
        w("capturedAt"),
        w("mimeType"),
        w("sizeBytes"),
        w("note"),
        w("link"),
      ],
      rows: data.responses.flatMap((detail) =>
        detail.attachments.map((attachment) => [
          detail.header.reference,
          detail.header.parcelCode ?? detail.header.temporaryParcelCode ?? "",
          attachment.kind,
          attachment.capturedAt.toISOString(),
          attachment.mimeType ?? "",
          attachment.sizeBytes === null ? "" : String(attachment.sizeBytes),
          attachment.note ?? "",
          // Una ruta estable del producto, no una URL firmada: la firma caduca y un enlace muerto
          // dentro de un archivo que alguien guardó parece una pérdida de evidencia.
          `/t/{tenant}/p/{project}/field/responses/${detail.header.instanceId}`,
        ]),
      ),
      widths: [16, 14, 18, 24, 26, 14, 50, 70],
    },
  ];

  const slug = input.projectSlug.replace(/[^a-zA-Z0-9_-]/gu, "-").slice(0, 100) || "proyecto";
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
 */
export function renderResponsesCsv(input: {
  readonly export: ResponsesExport;
  readonly projectSlug: string;
  readonly t: ResponsesWorkbookTranslator;
}): RenderedResponsesFile {
  const { export: data, t } = input;
  const w = (key: Word) => t(`responsesExport.${key}`);
  const lines: string[][] = [
    [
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
      w("optionCodes"),
      w("sensitivity"),
      w("technician"),
      w("status"),
      w("startedAt"),
      w("submittedAt"),
      w("lastReceivedAt"),
    ],
  ];
  for (const detail of data.responses) {
    for (const line of detail.answers) {
      lines.push([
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
        line.optionCodes.join(" "),
        t(`vocabulary.questionSensitivity.${line.sensitivity}`),
        detail.header.technicianLabel,
        t(`vocabulary.instanceStatus.${detail.header.status}`),
        iso(detail.header.startedAt),
        iso(detail.header.submittedAt),
        iso(detail.header.lastReceivedAt),
      ]);
    }
  }
  const body = lines.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const slug = input.projectSlug.replace(/[^a-zA-Z0-9_-]/gu, "-").slice(0, 100) || "proyecto";
  return {
    fileName: `respuestas-${slug}-${data.generatedAt.toISOString().slice(0, 10)}.csv`,
    bytes: new TextEncoder().encode(`\uFEFF${body}\r\n`),
  };
}

function csvCell(value: string): string {
  const guarded = /^[=+\-@\t\r]/u.test(value) ? `'${value}` : value;
  return `"${guarded.replace(/"/gu, '""')}"`;
}
