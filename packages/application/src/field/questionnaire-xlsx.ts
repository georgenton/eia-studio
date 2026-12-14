import type { QuestionType } from "@eia/domain";

import type { ExportedQuestionnaire, QuestionnaireExport } from "./questionnaire-export";
import type { SurveyQuestionView } from "./read-models";

type WorkbookWord =
  | "title"
  | "index"
  | "project"
  | "tenant"
  | "exportedAt"
  | "scopeNote"
  | "sheet"
  | "instrument"
  | "version"
  | "publishedAt"
  | "campaigns"
  | "noCampaign"
  | "questionCount"
  | "code"
  | "ordinal"
  | "section"
  | "prompt"
  | "type"
  | "options"
  | "required"
  | "condition"
  | "constraints"
  | "help"
  | "notes"
  | "always"
  | "noExtraRules"
  | "appliesWhen"
  | "disabledOtherwise"
  | "minimum"
  | "maximum"
  | "maxLength"
  | "minDate"
  | "maxDate"
  | "maxDateToday"
  | "unit"
  | "exclusiveOptions"
  | "identifier"
  | "phone"
  | "chainage"
  | "country"
  | "ec_province"
  | "ec_canton"
  | "ec_parish"
  | "catalogParent";

export type QuestionnaireWorkbookMessage =
  | `questionnaireExport.${WorkbookWord}`
  | `vocabulary.questionType.${QuestionType}`
  | `vocabulary.campaignStatus.${"DRAFT" | "ACTIVE" | "CLOSED"}`
  | "common.yes"
  | "common.no";

export type QuestionnaireWorkbookTranslator = (
  key: QuestionnaireWorkbookMessage,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface RenderedQuestionnaireWorkbook {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const SPREADSHEET_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONSHIP_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_RELATIONSHIP_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

/** All cells are inline strings, including text starting with =, +, -, or @. No formula is emitted. */
function xml(value: string): string {
  return value
    .replace(/\p{Cc}/gu, (character) => (/[\t\n\r]/u.test(character) ? character : "\uFFFD"))
    .replace(/[\uFFFE\uFFFF]/gu, "\uFFFD")
    .replace(/_x(?=[0-9a-f]{4}_)/giu, "_x005F_x")
    .replace(
      /[&<>"']/gu,
      (character) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&apos;",
        })[character]!,
    );
}

function column(index: number): string {
  let name = "";
  for (let current = index + 1; current > 0; current = Math.floor((current - 1) / 26)) {
    name = String.fromCharCode(65 + ((current - 1) % 26)) + name;
  }
  return name;
}

interface Sheet {
  readonly name: string;
  readonly introductoryRows: ReadonlyArray<string>;
  readonly headings: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
  readonly widths: ReadonlyArray<number>;
}

function worksheet(sheet: Sheet): string {
  const headingRow = sheet.introductoryRows.length + 2;
  const lastColumn = column(sheet.headings.length - 1);
  const lastRow = headingRow + sheet.rows.length;
  const rows = [...sheet.introductoryRows.map((text) => [text]), [], sheet.headings, ...sheet.rows];
  const body = rows
    .map((values, index) => {
      const row = index + 1;
      const style = row === 1 ? 2 : row === headingRow ? 1 : 0;
      const lineCount =
        index < sheet.introductoryRows.length
          ? 2
          : Math.max(
              1,
              ...values.map((value, col) =>
                value
                  .split(/\r?\n/u)
                  .reduce(
                    (count, line) =>
                      count + Math.max(1, Math.ceil(line.length / (sheet.widths[col] ?? 35))),
                    0,
                  ),
              ),
            );
      const height = Math.min(409, Math.max(row === 1 ? 30 : 24, lineCount * 15 + 8));
      const cells = values
        .map(
          (value, col) =>
            `<c r="${column(col)}${row}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`,
        )
        .join("");
      return `<row r="${row}" ht="${height}" customHeight="1">${cells}</row>`;
    })
    .join("");
  const merged = sheet.introductoryRows
    .map((_, index) => `<mergeCell ref="A${index + 1}:${lastColumn}${index + 1}"/>`)
    .join("");
  return `${XML_HEADER}<worksheet xmlns="${SPREADSHEET_NS}">
    <dimension ref="A1:${lastColumn}${lastRow}"/>
    <sheetViews><sheetView workbookViewId="0"><pane ySplit="${headingRow}" topLeftCell="A${headingRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${headingRow + 1}" sqref="A${headingRow + 1}"/></sheetView></sheetViews>
    <sheetFormatPr defaultRowHeight="24"/>
    <cols>${sheet.widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("")}</cols>
    <sheetData>${body}</sheetData>
    <autoFilter ref="A${headingRow}:${lastColumn}${lastRow}"/>
    <mergeCells count="${sheet.introductoryRows.length}">${merged}</mergeCells>
    <pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/>
    <pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
  </worksheet>`;
}

function sheetName(questionnaire: ExportedQuestionnaire, index: number): string {
  const prefix = `${String(index + 1).padStart(2, "0")} `;
  const suffix = ` ${questionnaire.versionLabel}`;
  const name =
    questionnaire.templateName.replace(/[\\/?*[\]:']/gu, " ").trim() || questionnaire.templateKey;
  return `${prefix}${name.slice(0, 31 - prefix.length - suffix.length)}${suffix}`;
}

function condition(
  question: SurveyQuestionView,
  questions: ReadonlyArray<SurveyQuestionView>,
  t: QuestionnaireWorkbookTranslator,
): string {
  const rule = question.appliesWhen;
  if (!rule) return t("questionnaireExport.always");
  const parent = questions.find((candidate) => candidate.code === rule.whenQuestionCode);
  const options = rule.anyOfOptionCodes.map(
    (code) => parent?.options.find((option) => option.code === code)?.label ?? code,
  );
  const description = t("questionnaireExport.appliesWhen", {
    question: `${rule.whenQuestionCode} · ${parent?.prompt ?? rule.whenQuestionCode}`,
    options: options.join(" / "),
  });
  return rule.disableWhenNotApplicable
    ? `${description}\n${t("questionnaireExport.disabledOtherwise")}`
    : description;
}

function constraints(question: SurveyQuestionView, t: QuestionnaireWorkbookTranslator): string {
  const rules: string[] = [];
  const c = question.constraints;
  if (c) {
    if (c.minNumber !== null) rules.push(t("questionnaireExport.minimum", { value: c.minNumber }));
    if (c.maxNumber !== null) rules.push(t("questionnaireExport.maximum", { value: c.maxNumber }));
    if (c.maxLength !== null)
      rules.push(t("questionnaireExport.maxLength", { value: c.maxLength }));
    if (c.minDate !== null) rules.push(t("questionnaireExport.minDate", { value: c.minDate }));
    if (c.maxDate !== null) rules.push(t("questionnaireExport.maxDate", { value: c.maxDate }));
    if (c.maxDateIsToday) rules.push(t("questionnaireExport.maxDateToday"));
    if (c.unit) rules.push(t("questionnaireExport.unit", { value: c.unit }));
    if (c.format !== "plain") rules.push(t(`questionnaireExport.${c.format}`));
    if (c.exclusiveOptionCodes?.length)
      rules.push(
        t("questionnaireExport.exclusiveOptions", {
          options: c.exclusiveOptionCodes
            .map((code) => question.options.find((option) => option.code === code)?.label ?? code)
            .join(" / "),
        }),
      );
  }
  if (question.catalog) {
    rules.push(t(`questionnaireExport.${question.catalog.kind}`));
    if (question.catalog.parentQuestionCode)
      rules.push(
        t("questionnaireExport.catalogParent", { code: question.catalog.parentQuestionCode }),
      );
  }
  return rules.length ? rules.join("\n") : t("questionnaireExport.noExtraRules");
}

function campaignNames(
  questionnaire: ExportedQuestionnaire,
  t: QuestionnaireWorkbookTranslator,
): string {
  return (
    questionnaire.campaigns
      .map((campaign) => `${campaign.name} · ${t(`vocabulary.campaignStatus.${campaign.status}`)}`)
      .join("\n") || t("questionnaireExport.noCampaign")
  );
}

/**
 * A small, genuine .xlsx package. fflate is already used by the document adapters. Keeping every
 * cell textual preserves codes/leading zeroes and prevents spreadsheet formula execution, without
 * a new runtime dependency or a fake CSV renamed as Excel. The workbook contains no captured data.
 */
export async function renderQuestionnaireWorkbook(input: {
  readonly export: QuestionnaireExport;
  readonly generatedAt: Date;
  readonly t: QuestionnaireWorkbookTranslator;
}): Promise<RenderedQuestionnaireWorkbook> {
  const { strToU8, zipSync } = await import("fflate");
  const { export: data, t } = input;
  const names = data.questionnaires.map(sheetName);
  const sheets: Sheet[] = [
    {
      name: t("questionnaireExport.index"),
      introductoryRows: [
        t("questionnaireExport.title"),
        `${t("questionnaireExport.tenant")} · ${data.tenantName} — ${t("questionnaireExport.project")} · ${data.projectName}`,
        `${t("questionnaireExport.exportedAt")} · ${input.generatedAt.toISOString()}`,
        t("questionnaireExport.scopeNote"),
      ],
      headings: [
        "sheet",
        "instrument",
        "code",
        "version",
        "campaigns",
        "publishedAt",
        "questionCount",
      ].map((key) => t(`questionnaireExport.${key as WorkbookWord}`)),
      rows: data.questionnaires.map((questionnaire, index) => [
        names[index]!,
        questionnaire.templateName,
        questionnaire.templateKey,
        questionnaire.versionLabel,
        campaignNames(questionnaire, t),
        questionnaire.publishedAt,
        String(questionnaire.questions.length),
      ]),
      widths: [32, 55, 30, 12, 44, 28, 12],
    },
  ];
  for (const [index, questionnaire] of data.questionnaires.entries()) {
    sheets.push({
      name: names[index]!,
      introductoryRows: [
        `${questionnaire.templateName} · ${questionnaire.versionLabel}`,
        `${t("questionnaireExport.project")} · ${data.projectName}`,
        `${t("questionnaireExport.code")} · ${questionnaire.templateKey}`,
        `${t("questionnaireExport.publishedAt")} · ${questionnaire.publishedAt}`,
        `${t("questionnaireExport.campaigns")} · ${campaignNames(questionnaire, t)}`,
        t("questionnaireExport.scopeNote"),
      ],
      headings: [
        "ordinal",
        "section",
        "code",
        "prompt",
        "type",
        "options",
        "required",
        "condition",
        "constraints",
        "help",
        "notes",
      ].map((key) => t(`questionnaireExport.${key as WorkbookWord}`)),
      rows: [...questionnaire.questions]
        .sort((a, b) => a.ordinal - b.ordinal)
        .map((question, position) => [
          String(position + 1),
          question.section ?? "",
          question.code,
          question.prompt,
          t(`vocabulary.questionType.${question.type}`),
          question.options.map((option) => `${option.code} · ${option.label}`).join("\n"),
          t(question.required ? "common.yes" : "common.no"),
          condition(question, questionnaire.questions, t),
          constraints(question, t),
          question.helpText ?? "",
          "",
        ]),
      widths: [7, 35, 28, 68, 22, 42, 14, 60, 45, 55, 42],
    });
  }

  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    ),
    "_rels/.rels": strToU8(
      `${XML_HEADER}<Relationships xmlns="${PACKAGE_RELATIONSHIP_NS}"><Relationship Id="rId1" Type="${RELATIONSHIP_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `${XML_HEADER}<workbook xmlns="${SPREADSHEET_NS}" xmlns:r="${RELATIONSHIP_NS}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((sheet, i) => `<sheet name="${xml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `${XML_HEADER}<Relationships xmlns="${PACKAGE_RELATIONSHIP_NS}">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELATIONSHIP_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="styles" Type="${RELATIONSHIP_NS}/styles" Target="styles.xml"/></Relationships>`,
    ),
    "xl/styles.xml": strToU8(
      `${XML_HEADER}<styleSheet xmlns="${SPREADSHEET_NS}"><fonts count="3"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="16"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF175B65"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="49" fontId="2" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ),
  };
  sheets.forEach((sheet, index) => {
    files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(worksheet(sheet));
  });
  const slug = data.projectSlug.replace(/[^a-zA-Z0-9_-]/gu, "-").slice(0, 100) || "proyecto";
  return {
    fileName: `preguntas-${slug}-${input.generatedAt.toISOString().slice(0, 10)}.xlsx`,
    bytes: zipSync(files, { level: 6, mtime: new Date("2000-01-01T00:00:00Z") }),
  };
}
