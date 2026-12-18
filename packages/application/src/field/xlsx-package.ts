/**
 * Un `.xlsx` de verdad, con fflate y sin dependencia nueva.
 *
 * Estaba dentro del generador de *preguntas*; vive aquí porque ahora hay un segundo libro —el de
 * *respuestas*— y dos copias del empaquetador terminarían divergiendo justo donde no se nota: en
 * el escapado.
 *
 * Todas las celdas son `inlineStr`. Eso conserva los ceros iniciales de una cédula o un teléfono
 * sin recurrir a `="00123"`, y hace que un texto que empiece por `=`, `+`, `-` o `@` sea texto y
 * no una fórmula que la hoja de cálculo ejecute al abrirla. El dato no se modifica para
 * conseguirlo: se escribe tal cual, y es el tipo de celda el que lo declara.
 */

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const SPREADSHEET_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONSHIP_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_RELATIONSHIP_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

/** All cells are inline strings, including text starting with =, +, -, or @. No formula is emitted. */
export function xml(value: string): string {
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

export function column(index: number): string {
  let name = "";
  for (let current = index + 1; current > 0; current = Math.floor((current - 1) / 26)) {
    name = String.fromCharCode(65 + ((current - 1) % 26)) + name;
  }
  return name;
}

export interface Sheet {
  readonly name: string;
  readonly introductoryRows: ReadonlyArray<string>;
  readonly headings: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
  readonly widths: ReadonlyArray<number>;
}

export function worksheet(sheet: Sheet): string {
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

/** Empaqueta las hojas en un libro real. El `mtime` fijo hace el archivo reproducible. */
export async function packWorkbook(sheets: ReadonlyArray<Sheet>): Promise<Uint8Array> {
  const { strToU8, zipSync } = await import("fflate");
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
  return zipSync(files, { level: 6, mtime: new Date("2000-01-01T00:00:00Z") });
}

/** Un nombre de hoja válido: 31 caracteres y ninguno de los que Excel prohíbe. */
export function safeSheetName(name: string, fallback: string): string {
  const cleaned = name.replace(/[\\/?*[\]:']/gu, " ").trim();
  return (cleaned || fallback).slice(0, 31);
}
