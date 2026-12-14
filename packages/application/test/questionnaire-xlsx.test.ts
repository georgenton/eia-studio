import { DEFAULT_CONSTRAINTS } from "@eia/domain";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import type { QuestionnaireExport } from "../src/field/questionnaire-export";
import {
  renderQuestionnaireWorkbook,
  type QuestionnaireWorkbookTranslator,
} from "../src/field/questionnaire-xlsx";
import type { SurveyQuestionView } from "../src/field/read-models";

const t: QuestionnaireWorkbookTranslator = (key, params) =>
  [key, ...Object.values(params ?? {})].join(" · ");

function question(input: Partial<SurveyQuestionView>): SurveyQuestionView {
  return {
    id: "question",
    code: "question",
    ordinal: 0,
    type: "SHORT_TEXT",
    prompt: "Una pregunta",
    helpText: null,
    required: false,
    sensitivity: "NON_PERSONAL",
    section: "Apartado",
    constraints: null,
    appliesWhen: null,
    countsAsEvaluation: false,
    catalog: null,
    options: [],
    translations: {},
    optionTranslations: {},
    ...input,
  };
}

const changes = question({
  id: "changes",
  code: "has_changes",
  type: "SINGLE_CHOICE",
  prompt: "¿Ha percibido cambios?",
  options: [
    { id: "yes", code: "yes", label: "Sí", ordinal: 0 },
    { id: "no", code: "no", label: "No", ordinal: 1 },
  ],
});
const details = question({
  id: "details",
  code: "details",
  ordinal: 1,
  prompt: "¿Cuáles?",
  appliesWhen: {
    whenQuestionCode: "has_changes",
    anyOfOptionCodes: ["yes"],
    disableWhenNotApplicable: true,
  },
});
const impact = question({
  id: "impact",
  code: "impact",
  ordinal: 2,
  type: "MULTI_CHOICE",
  prompt: "Impactos",
  constraints: { ...DEFAULT_CONSTRAINTS, exclusiveOptionCodes: ["none"] },
  options: [
    { id: "positive", code: "positive", label: "Positivos", ordinal: 0 },
    { id: "negative", code: "negative", label: "Negativos", ordinal: 1 },
    { id: "none", code: "none", label: "Ninguna", ordinal: 2 },
  ],
});

const data: QuestionnaireExport = {
  tenantName: "Organización de ensayo",
  projectName: "Proyecto de ensayo",
  projectSlug: "ensayo",
  questionnaires: ["v1", "v2", "v3"].map((versionLabel) => ({
    templateKey: "ficha_de_ensayo",
    templateName: "Ficha de revisión / con un nombre largo [de ensayo]",
    versionLabel,
    publishedAt: "2026-12-14T12:00:00.000Z",
    campaigns:
      versionLabel === "v1" ? [{ name: "Operativo de ensayo", status: "ACTIVE" as const }] : [],
    questions: [details, impact, changes],
  })),
};

async function workbook(exported = data) {
  const result = await renderQuestionnaireWorkbook({
    export: exported,
    generatedAt: new Date("2026-12-14T13:00:00.000Z"),
    t,
  });
  const files = unzipSync(result.bytes);
  return { ...result, files, part: (path: string) => strFromU8(files[path]!) };
}

describe("published questions as an Excel workbook", () => {
  it("contains a real workbook, its index and a distinct named sheet for every version", async () => {
    const result = await workbook();
    expect(result.fileName).toBe("preguntas-ensayo-2026-12-14.xlsx");
    expect([...result.bytes.slice(0, 2)]).toEqual([0x50, 0x4b]);
    const names = [...result.part("xl/workbook.xml").matchAll(/<sheet name="([^"]+)"/gu)].map(
      (match) => match[1]!,
    );
    expect(names).toHaveLength(4);
    expect(new Set(names).size).toBe(4);
    expect(names.every((name) => name.length <= 31 && !/[\\/?*[\]:]/u.test(name))).toBe(true);
    expect(names.slice(1).map((name) => name.slice(-2))).toEqual(["v1", "v2", "v3"]);
    const index = result.part("xl/worksheets/sheet1.xml");
    expect(index).toContain("Operativo de ensayo");
    expect(index).toContain("vocabulary.campaignStatus.ACTIVE");
    expect(result.part("xl/_rels/workbook.xml.rels")).toContain('Target="worksheets/sheet4.xml"');
    expect(result.part("[Content_Types].xml")).toContain("spreadsheetml.sheet.main+xml");
  });

  it("keeps the questions in order and carries options, applicability and exclusive choices", async () => {
    const sheet = (await workbook()).part("xl/worksheets/sheet2.xml");
    expect(sheet.indexOf('r="C9"')).toBeLessThan(sheet.indexOf('r="C10"'));
    expect(sheet).toContain(
      '<c r="C9" s="0" t="inlineStr"><is><t xml:space="preserve">has_changes</t>',
    );
    expect(sheet).toContain(
      '<c r="C10" s="0" t="inlineStr"><is><t xml:space="preserve">details</t>',
    );
    expect(sheet).toContain("none · Ninguna");
    expect(sheet).toContain("questionnaireExport.disabledOtherwise");
    expect(sheet).toContain("questionnaireExport.exclusiveOptions · Ninguna");
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain('<autoFilter ref="A8:K11"/>');
    expect(sheet).toContain("questionnaireExport.notes");
  });

  it("exports formula-looking strings as inert text and preserves codes with leading zeroes", async () => {
    const dangerous = [
      '=HYPERLINK("https://example.invalid","abrir")',
      "+1+1",
      "-1+1",
      "@SUM(A1:A2)",
      "00123",
      "A & B < C",
    ];
    const exported: QuestionnaireExport = {
      ...data,
      questionnaires: [
        {
          ...data.questionnaires[0]!,
          questions: dangerous.map((prompt, ordinal) =>
            question({ prompt, ordinal, code: `q${ordinal}` }),
          ),
        },
      ],
    };
    const result = await workbook(exported);
    const sheet = result.part("xl/worksheets/sheet2.xml");
    expect(sheet).toContain("=HYPERLINK(&quot;https://example.invalid&quot;,&quot;abrir&quot;)");
    expect(sheet).toContain(">00123</t>");
    expect(sheet).toContain("A &amp; B &lt; C");
    expect(sheet).not.toMatch(/<f(?:\s|>)/u);
    expect(sheet.match(/<c /gu)?.length).toBe(sheet.match(/t="inlineStr"/gu)?.length);
    expect(
      Object.keys(result.files).some((path) => /externalLinks|vbaProject|connections/iu.test(path)),
    ).toBe(false);
    expect(result.part("xl/_rels/workbook.xml.rels")).not.toContain('TargetMode="External"');
  });
});
