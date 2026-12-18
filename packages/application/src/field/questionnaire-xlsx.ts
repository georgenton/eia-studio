import type { QuestionType } from "@eia/domain";

import type { ExportedQuestionnaire, QuestionnaireExport } from "./questionnaire-export";
import type { SurveyQuestionView } from "./read-models";
import { packWorkbook, type Sheet } from "./xlsx-package";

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

  const slug = data.projectSlug.replace(/[^a-zA-Z0-9_-]/gu, "-").slice(0, 100) || "proyecto";
  return {
    fileName: `preguntas-${slug}-${input.generatedAt.toISOString().slice(0, 10)}.xlsx`,
    bytes: await packWorkbook(sheets),
  };
}
