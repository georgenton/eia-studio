import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import {
  readableAnswer,
  type ResponsesExport,
  type SurveyResponseDetail,
} from "../src/field/responses";
import {
  renderResponsesCsv,
  renderResponsesWorkbook,
  type ResponsesWorkbookTranslator,
} from "../src/field/responses-xlsx";
import type { SurveyQuestionView } from "../src/field/read-models";

const t: ResponsesWorkbookTranslator = (key, params) =>
  [key, ...Object.values(params ?? {})].join(" · ");

const decimal = (value: number) => value.toString().replace(".", ",");

function question(input: Partial<SurveyQuestionView>): SurveyQuestionView {
  return {
    id: "q",
    code: "q_1",
    ordinal: 1,
    type: "SHORT_TEXT",
    prompt: "Una pregunta",
    helpText: null,
    required: false,
    sensitivity: "NON_PERSONAL",
    section: "1. IDENTIFICACIÓN",
    constraints: null,
    appliesWhen: null,
    countsAsEvaluation: false,
    catalog: null,
    options: [],
    translations: {},
    optionTranslations: {},
    ...input,
  } as SurveyQuestionView;
}

describe("readableAnswer", () => {
  it("writes a zero rather than leaving the cell empty", () => {
    const line = readableAnswer(
      question({ type: "INTEGER" }),
      { kind: "number", value: 0 },
      decimal,
    );
    expect(line.state).toBe("ANSWERED");
    expect(line.readable).toBe("0");
  });

  it("writes a No rather than leaving the cell empty", () => {
    const line = readableAnswer(
      question({ type: "BOOLEAN" }),
      { kind: "boolean", value: false },
      decimal,
    );
    expect(line.state).toBe("ANSWERED");
    expect(line.readable).toBe("boolean.no");
  });

  it("writes the label of a chosen option, including one that means none", () => {
    const q = question({
      type: "SINGLE_CHOICE",
      options: [
        { id: "1", code: "TOTAL", label: "Total", ordinal: 1 },
        { id: "3", code: "NINGUNA", label: "Ninguna", ordinal: 3 },
      ],
    });
    const line = readableAnswer(q, { kind: "option", optionCode: "NINGUNA" }, decimal);
    expect(line.state).toBe("ANSWERED");
    expect(line.readable).toBe("Ninguna");
    expect(line.optionCodes).toEqual(["NINGUNA"]);
  });

  it("writes every option of a multi-select, not only the first", () => {
    const q = question({
      type: "MULTI_CHOICE",
      options: [
        { id: "1", code: "A", label: "Agua entubada", ordinal: 1 },
        { id: "2", code: "B", label: "Pozo", ordinal: 2 },
        { id: "3", code: "C", label: "Río", ordinal: 3 },
      ],
    });
    const line = readableAnswer(q, { kind: "options", optionCodes: ["A", "C"] }, decimal);
    expect(line.readable).toBe("Agua entubada · Río");
    expect(line.optionCodes).toEqual(["A", "C"]);
  });

  /**
   * Las tres cosas que pueden ocurrirle a una pregunta, y por qué son tres.
   *
   * Un `undefined` dice que nadie contestó. Un `reserved` dice que sí hay respuesta y que quien lee
   * no puede verla (ADR-056). Llamar «sin responder» a lo segundo afirmaría algo falso sobre el
   * trabajo de un técnico, y dejar la celda en blanco lo parecería igual.
   */
  it("tells apart an unanswered question from one whose value is withheld", () => {
    const q = question({ sensitivity: "PERSONAL" });
    expect(readableAnswer(q, undefined, decimal).state).toBe("UNANSWERED");
    expect(readableAnswer(q, { kind: "reserved" }, decimal).state).toBe("RESERVED");
  });
});

function detail(lines: ReadonlyArray<ReturnType<typeof readableAnswer>>): SurveyResponseDetail {
  return {
    header: {
      instanceId: "11111111-1111-7111-8111-111111111111",
      kind: "ASSIGNED",
      reference: "P-0041",
      parcelCode: "P-0041",
      temporaryParcelCode: null,
      instrumentName: "FICHA DE LEVANTAMIENTO",
      instrumentKey: "levantamiento_areas_afectadas",
      versionLabel: "v3",
      technicianLabel: "Técnico de prueba",
      status: "SUBMITTED",
      startedAt: new Date("2026-12-17T10:00:00Z"),
      submittedAt: new Date("2026-12-17T11:00:00Z"),
      lastAnswerReceivedAt: new Date("2026-12-17T11:00:00Z"),
      regime: "DEMO_SIMULATION",
      answeredCount: lines.length,
      attachmentCount: 0,
      correctsInstanceId: null,
      supersededByInstanceId: null,
    },
    projectName: "Proyecto de prueba",
    campaignName: "Campaña",
    answers: lines,
    attachments: [],
  };
}

function exported(responses: ReadonlyArray<SurveyResponseDetail>): ResponsesExport {
  return {
    tenantName: "Organización",
    projectName: "Proyecto de prueba",
    projectSlug: "proyecto",
    workspaceBasePath: "/t/acme/p/proyecto",
    environment: "test",
    regimes: ["DEMO_SIMULATION"],
    generatedAt: new Date("2026-12-17T12:00:00Z"),
    filtersDescription: "borradores=incluidos",
    includesDrafts: true,
    exportsPersonalValues: true,
    matched: responses.length,
    responses,
  };
}

describe("renderResponsesWorkbook", () => {
  it("is a real workbook with the three sheets, not a renamed CSV", async () => {
    const file = await renderResponsesWorkbook({
      export: exported([
        detail([readableAnswer(question({}), { kind: "text", value: "Sí" }, decimal)]),
      ]),
      t,
    });
    expect(file.fileName).toMatch(/\.xlsx$/u);
    const entries = unzipSync(file.bytes);
    expect(Object.keys(entries)).toContain("xl/workbook.xml");
    const workbook = strFromU8(entries["xl/workbook.xml"]!);
    expect(workbook).toContain("responsesExport.sheetResponses");
    expect(workbook).toContain("responsesExport.sheetAnswers");
    // Excel corta un nombre de hoja a 31 caracteres; `safeSheetName` lo hace antes que él.
    expect(workbook).toContain("responsesExport.sheetAttachment");
  });

  /**
   * Una cédula que empieza por cero sigue empezando por cero, y sin `="00123"`.
   *
   * Toda celda es `inlineStr`, de modo que el dato se escribe tal cual y es el tipo de celda el que
   * dice que es texto. Una fórmula del tipo `="00123"` conservaría el aspecto y destruiría el dato:
   * lo que quedaría en la hoja sería una fórmula, no lo que el técnico anotó.
   */
  it("keeps a leading zero and never emits a formula", async () => {
    const file = await renderResponsesWorkbook({
      export: exported([
        detail([
          readableAnswer(
            question({ code: "s_id" }),
            { kind: "text", value: "0012345678" },
            decimal,
          ),
          readableAnswer(
            question({ code: "s_note" }),
            { kind: "text", value: "=SUMA(A1:A9)" },
            decimal,
          ),
        ]),
      ]),
      t,
    });
    const entries = unzipSync(file.bytes);
    const answersSheet = strFromU8(entries["xl/worksheets/sheet2.xml"]!);
    expect(answersSheet).toContain("0012345678");
    expect(answersSheet).toContain('t="inlineStr"');
    expect(answersSheet).not.toContain("<f>");
    expect(answersSheet).toContain("=SUMA(A1:A9)");
  });
});

describe("renderResponsesCsv", () => {
  it("carries quotes, separators, newlines and accents, and guards a formula", () => {
    const file = renderResponsesCsv({
      export: exported([
        detail([
          readableAnswer(
            question({ code: "s_note" }),
            { kind: "text", value: 'Dijo "no", y añadió:\nmás tarde; quizá' },
            decimal,
          ),
          readableAnswer(question({ code: "s_f" }), { kind: "text", value: "=1+1" }, decimal),
        ]),
      ]),
      t,
    });
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(file.bytes);
    expect(file.fileName).toMatch(/\.csv$/u);
    // El BOM es lo que hace que Excel en Windows lea las tildes sin que nadie toque el fichero.
    expect(text.startsWith("\uFEFF")).toBe(true);
    expect(text).toContain('"Dijo ""no"", y añadió:\nmás tarde; quizá"');
    // Una comilla simple delante: la hoja lo trata como texto y el dato no se altera.
    expect(text).toContain('"\'=1+1"');
  });

  it("writes a row per question, including the ones nobody answered", () => {
    const file = renderResponsesCsv({
      export: exported([
        detail([
          readableAnswer(question({ code: "a" }), { kind: "number", value: 0 }, decimal),
          readableAnswer(question({ code: "b" }), undefined, decimal),
          readableAnswer(question({ code: "c" }), { kind: "reserved" }, decimal),
        ]),
      ]),
      t,
    });
    const text = new TextDecoder().decode(file.bytes);
    expect(text).toContain("responsesExport.answerState.ANSWERED");
    expect(text).toContain("responsesExport.answerState.UNANSWERED");
    expect(text).toContain("responsesExport.answerState.RESERVED");
  });
});
