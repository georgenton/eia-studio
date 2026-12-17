#!/usr/bin/env python3
"""Build user manuals from Pandoc's Markdown AST with the verified SyntaVera assets."""

from hashlib import sha256
from html import escape
import json
from pathlib import Path
import shutil
import subprocess

from reportlab import rl_config
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate, Flowable, Frame, HRFlowable, Image, KeepTogether, PageBreak,
    PageTemplate, Paragraph, Spacer, Table, TableStyle,
)
from reportlab.platypus.tableofcontents import TableOfContents

ROOT = Path(__file__).resolve().parents[2]
MANUALS = ROOT / "docs/manuales"
FONTS = MANUALS / "marca/fonts"
SYMBOL = MANUALS / "marca/syntavera-symbol.png"
INK = colors.HexColor("#0C0F12")
BLUE = colors.HexColor("#12475F")
MUTED = colors.HexColor("#5C686F")
LINE = colors.HexColor("#DFDBD2")
PAPER = colors.HexColor("#FAF9F6")
WIDTH, HEIGHT = A4
MARGIN = 21 * mm
BODY_WIDTH = WIDTH - 2 * MARGIN
rl_config.useA85 = False

for name, file in [
    ("Plex", "IBM-Plex-Sans-normal-400.ttf"),
    ("Plex-Bold", "IBM-Plex-Sans-normal-600.ttf"),
    ("Plex-Italic", "IBM-Plex-Sans-italic-400.ttf"),
    ("Plex-BoldItalic", "IBM-Plex-Sans-italic-600.ttf"),
    ("Newsreader", "Newsreader-normal-400.ttf"),
    ("Newsreader-Medium", "Newsreader-normal-500.ttf"),
]:
    pdfmetrics.registerFont(TTFont(name, str(FONTS / file)))
pdfmetrics.registerFontFamily(
    "Plex", normal="Plex", bold="Plex-Bold", italic="Plex-Italic", boldItalic="Plex-BoldItalic"
)
pdfmetrics.registerFontFamily(
    "Newsreader", normal="Newsreader", bold="Newsreader-Medium",
    italic="Newsreader", boldItalic="Newsreader-Medium",
)

STYLES = {
    "body": ParagraphStyle("Body", fontName="Plex", fontSize=10.7, leading=15,
                           textColor=INK, spaceAfter=8, allowWidows=False),
    "h1": ParagraphStyle("H1", fontName="Newsreader", fontSize=23, leading=27,
                         textColor=BLUE, spaceBefore=17, spaceAfter=11, keepWithNext=True),
    "h2": ParagraphStyle("H2", fontName="Plex-Bold", fontSize=13.5, leading=18,
                         textColor=INK, spaceBefore=14, spaceAfter=8, keepWithNext=True),
    "h3": ParagraphStyle("H3", fontName="Plex-Bold", fontSize=11, leading=15,
                         textColor=BLUE, spaceBefore=10, spaceAfter=6, keepWithNext=True),
    "quote": ParagraphStyle("Quote", fontName="Plex", fontSize=10, leading=14,
                            textColor=BLUE, leftIndent=11, rightIndent=11, spaceBefore=3,
                            spaceAfter=8),
    "caption": ParagraphStyle("Caption", fontName="Plex", fontSize=8.8, leading=12,
                              textColor=MUTED, alignment=TA_CENTER, spaceBefore=6, spaceAfter=12),
    "table": ParagraphStyle("Table", fontName="Plex", fontSize=9.5, leading=13,
                            textColor=INK),
    "tablehead": ParagraphStyle("TableHead", fontName="Plex-Bold", fontSize=9.5,
                                leading=13, textColor=BLUE),
    "cover": ParagraphStyle("Cover", fontName="Newsreader", fontSize=34, leading=39,
                            textColor=INK, spaceAfter=20),
    "subtitle": ParagraphStyle("Subtitle", fontName="Plex", fontSize=14, leading=20,
                               textColor=MUTED, spaceAfter=12),
    "label": ParagraphStyle("Label", fontName="Plex-Bold", fontSize=10, leading=14,
                            textColor=BLUE, spaceAfter=13),
}


def inline(nodes):
    text = []
    for node in nodes:
        kind, value = node["t"], node.get("c")
        if kind == "Str":
            text.append(escape(value).replace("→", "›"))
        elif kind in ("Space", "SoftBreak"):
            text.append(" ")
        elif kind == "LineBreak":
            text.append("<br/>")
        elif kind in ("Strong", "Emph"):
            tag = "b" if kind == "Strong" else "i"
            text.append(f"<{tag}>{inline(value)}</{tag}>")
        elif kind == "Code":
            text.append(escape(value[1]))
        elif kind == "Link":
            text.append(f'<link href="{escape(value[2][0], quote=True)}" color="#12475F">'
                        f'{inline(value[1])}</link>')
        elif kind == "Span":
            text.append(inline(value[1]))
        elif kind == "Quoted":
            text.append("«" + inline(value[1]) + "»")
        else:
            raise ValueError(f"Unsupported manual inline: {kind}")
    return "".join(text)


def block_text(blocks):
    return "<br/>".join(inline(b["c"]) for b in blocks if b["t"] in ("Para", "Plain"))


class ScreenshotCrop(Flowable):
    """Frame a real screenshot in the PDF while preserving its original file."""
    def __init__(self, path, crop):
        super().__init__()
        self.path = str(path)
        self.left, self.top, self.imageWidth, self.imageHeight = crop
        self.fullWidth, self.fullHeight = ImageReader(self.path).getSize()

    def wrap(self, available_width, available_height):
        return self.drawWidth, self.drawHeight

    def draw(self):
        scale = self.drawWidth / self.imageWidth
        canvas = self.canv
        canvas.saveState()
        clip = canvas.beginPath()
        clip.rect(0, 0, self.drawWidth, self.drawHeight)
        canvas.clipPath(clip, stroke=0)
        canvas.drawImage(self.path, -self.left * scale,
                         -(self.fullHeight - self.top - self.imageHeight) * scale,
                         width=self.fullWidth * scale, height=self.fullHeight * scale)
        canvas.restoreState()


def figure(block):
    # Pandoc 3 represents an image paragraph as a Figure containing an Image inline.
    items = block["c"][2]
    img = next(n for b in items for n in b["c"] if n["t"] == "Image")
    attr, alt, target = img["c"]
    image_path = MANUALS / target[0]
    attrs = dict(attr[2])
    desired = float(attrs.get("width", "100%").rstrip("%")) / 100 * BODY_WIDTH
    if "crop" in attrs:
        photo = ScreenshotCrop(image_path, [float(v) for v in attrs["crop"].split(",")])
    else:
        photo = Image(str(image_path))
    scale = min(desired / photo.imageWidth, 505 / photo.imageHeight)
    photo.drawWidth = photo.imageWidth * scale
    photo.drawHeight = photo.imageHeight * scale
    photo.hAlign = "CENTER"
    return [photo, Paragraph(inline(alt), STYLES["caption"])]


def table(block):
    content = block["c"]
    heads = content[3][1]
    rows = list(heads)
    for body in content[4]:
        rows.extend(body[2])
        rows.extend(body[3])
    rows.extend(content[5][1])
    data = []
    for number, row in enumerate(rows):
        style = STYLES["tablehead"] if number < len(heads) else STYLES["table"]
        data.append([Paragraph(block_text(cell[4]), style) for cell in row[1]])
    specs = content[2]
    widths = [c[1].get("c", 1 / len(specs)) for c in specs]
    total = sum(widths)
    grid = Table(data, colWidths=[BODY_WIDTH * w / total for w in widths],
                 repeatRows=len(heads), hAlign="LEFT")
    grid.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BACKGROUND", (0, 0), (-1, len(heads) - 1), colors.HexColor("#E4EEF3")),
        ("LINEBELOW", (0, 0), (-1, len(heads) - 1), 0.65, BLUE),
        ("LINEBELOW", (0, len(heads)), (-1, -1), 0.3, LINE),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
    ]))
    return [grid, Spacer(1, 10)]


def flow(blocks, quote=False):
    result = []
    for block in blocks:
        kind, value = block["t"], block.get("c")
        if kind in ("Para", "Plain"):
            p = Paragraph(inline(value), STYLES["quote" if quote else "body"])
            if p.getPlainText().startswith("Qué hacer:"):
                p.keepWithNext = True
            result.append(p)
        elif kind == "Header":
            level, attr, words = value
            p = Paragraph(inline(words), STYLES[f"h{min(level, 3)}"])
            p.manual_level = level
            if level <= 2:
                p.manual_heading = (level - 1, attr[0])
            result.append(p)
        elif kind == "Figure":
            # A step must travel with its screen. Nesting KeepTogether objects
            # makes ReportLab split the instruction away from a tall image.
            paired = figure(block)
            if (result and isinstance(result[-1], Paragraph)
                    and result[-1].getPlainText().startswith("Qué hacer:")):
                paired.insert(0, result.pop())
                while (result and isinstance(result[-1], Paragraph)
                       and hasattr(result[-1], "manual_level")):
                    paired.insert(0, result.pop())
            result.append(KeepTogether(paired))
        elif kind == "BlockQuote":
            result.extend(flow(value, quote=True))
        elif kind in ("BulletList", "OrderedList"):
            ordered = kind == "OrderedList"
            items = value[1] if ordered else value
            start = value[0][0] if ordered else 1
            entries = []
            for index, item in enumerate(items, start):
                text = block_text(item)
                style = ParagraphStyle("List", parent=STYLES["body"], leftIndent=15,
                                       firstLineIndent=0, bulletIndent=0, spaceAfter=5)
                entries.append(Paragraph(text, style, bulletText=f"{index}." if ordered else "•"))
            if result and getattr(result[-1], "manual_level", None) == 3:
                entries.insert(0, result.pop())
                result.append(KeepTogether(entries))
            elif (len(result) > 1 and isinstance(result[-1], Paragraph)
                    and getattr(result[-2], "manual_level", None) == 3):
                entries[0:0] = result[-2:]
                del result[-2:]
                result.append(KeepTogether(entries))
            else:
                result.extend(entries)
            result.append(Spacer(1, 3))
        elif kind == "Table":
            paired = table(block)
            if (result and isinstance(result[-1], Paragraph)
                    and result[-1].getPlainText().startswith("Qué debe pasar:")):
                paired.insert(0, result.pop())
            result.append(KeepTogether(paired))
        elif kind == "HorizontalRule":
            result.extend([Spacer(1, 5), HRFlowable(width="100%", thickness=0.4,
                                                  color=LINE, spaceAfter=10)])
        else:
            raise ValueError(f"Unsupported manual block: {kind}")
    return result


class ManualDocument(BaseDocTemplate):
    def __init__(self, filename, short_title, pocket=False):
        super().__init__(str(filename), pagesize=A4, leftMargin=MARGIN, rightMargin=MARGIN,
                         topMargin=24 * mm, bottomMargin=21 * mm, title=short_title,
                         author="SyntaVera", pageCompression=1)
        self.short_title, self.pocket = short_title, pocket
        frame = Frame(self.leftMargin, self.bottomMargin, self.width, self.height,
                      leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
        self.addPageTemplates(PageTemplate(id="manual", frames=[frame], onPage=self.page_brand))

    def page_brand(self, canvas, doc):
        canvas.saveState()
        if doc.page == 1 and not self.pocket:
            canvas.setFillColor(PAPER)
            canvas.rect(0, 0, WIDTH, HEIGHT, fill=1, stroke=0)
            canvas.drawImage(str(SYMBOL), MARGIN, HEIGHT - 109, width=45, height=45, mask="auto")
            canvas.setFont("Newsreader", 32)
            canvas.setFillColor(INK)
            canvas.drawString(MARGIN + 55, HEIGHT - 96, "SyntaVera")
        else:
            canvas.drawImage(str(SYMBOL), MARGIN, HEIGHT - 43, width=20, height=20, mask="auto")
            canvas.setFont("Newsreader", 14)
            canvas.setFillColor(INK)
            canvas.drawString(MARGIN + 26, HEIGHT - 38, "SyntaVera")
            canvas.setFont("Plex", 9)
            canvas.setFillColor(MUTED)
            canvas.drawRightString(WIDTH - MARGIN, HEIGHT - 37, "EIA Studio")
            canvas.setStrokeColor(LINE)
            canvas.setLineWidth(0.4)
            canvas.line(MARGIN, HEIGHT - 52, WIDTH - MARGIN, HEIGHT - 52)
            canvas.setFont("Plex", 8)
            canvas.drawString(MARGIN, 34, self.short_title)
            canvas.drawRightString(WIDTH - MARGIN, 34, str(doc.page))
        canvas.restoreState()

    def afterFlowable(self, item):
        if hasattr(item, "manual_heading"):
            level, key = item.manual_heading
            self.canv.bookmarkPage(key)
            self.canv.addOutlineEntry(item.getPlainText(), key, level=level, closed=False)
            self.notify("TOCEntry", (level, item.getPlainText(), self.page, key))


def render(name, title, short_title, toc=False, pocket=False):
    ast = json.loads(subprocess.check_output(["pandoc", str(MANUALS / f"{name}.md"), "-t", "json"]))
    meta = ast["meta"]
    subtitle = inline(meta["subtitle"]["c"])
    date = inline(meta["date"]["c"])
    target = MANUALS / "pdf" / f"{name}.pdf"
    doc = ManualDocument(target, short_title, pocket)
    story = []
    if pocket:
        story.extend([Paragraph(title, STYLES["h1"]), Paragraph(subtitle, STYLES["body"]),
                      Paragraph(date, STYLES["quote"]), Spacer(1, 4)])
    else:
        story.extend([Spacer(1, 130), Paragraph("EIA STUDIO", STYLES["label"]),
                      Paragraph(title, STYLES["cover"]), Paragraph(subtitle, STYLES["subtitle"]),
                      Spacer(1, 55), HRFlowable(width=84, thickness=1.3, color=BLUE, hAlign="LEFT"),
                      Spacer(1, 12), Paragraph("<b>Visión Ambiental</b>", STYLES["body"]),
                      Paragraph("Bramadora - La Alegría", STYLES["body"]), Spacer(1, 9),
                      Paragraph(date, STYLES["body"]),
                      Paragraph("Edición para revisión y práctica", STYLES["quote"]), PageBreak()])
    if toc:
        contents = TableOfContents()
        contents.levelStyles = [
            ParagraphStyle("Contents1", fontName="Plex-Bold", fontSize=10.5, leading=15,
                           textColor=BLUE, spaceBefore=9, spaceAfter=4),
            ParagraphStyle("Contents2", fontName="Plex", fontSize=10, leading=14,
                           textColor=INK, leftIndent=12, spaceAfter=4),
        ]
        story.extend([Paragraph("Encuentra el paso que necesitas", STYLES["h1"]),
                      Spacer(1, 10), contents, PageBreak()])
    story.extend(flow(ast["blocks"]))
    doc.multiBuild(story)
    published = ROOT / "apps/web/public/manuales" / target.name
    shutil.copyfile(target, published)
    print(f"{target.name}  {sha256(target.read_bytes()).hexdigest()}")


if __name__ == "__main__":
    if not shutil.which("pandoc"):
        raise SystemExit("Se necesita Pandoc 3 o posterior para leer los manuales.")
    (MANUALS / "pdf").mkdir(exist_ok=True)
    (ROOT / "apps/web/public/manuales").mkdir(parents=True, exist_ok=True)
    render("MANUAL-TECNICO-DE-CAMPO", "Manual del técnico de campo", "Técnico de campo", toc=True)
    render("MANUAL-CARTOGRAFIA-Y-COORDINACION", "Manual de coordinación y cartografía",
           "Coordinación y cartografía", toc=True)
    render("RECORRIDO-14-DICIEMBRE", "Recorrido de revisión", "Recorrido de revisión")
    render("RECORRIDO-15-DICIEMBRE", "Las tres fichas corregidas",
           "Recorrido de aceptación")
    render("RECORRIDO-17-DICIEMBRE", "Tres fichas definitivas",
           "Recorrido del 17 de diciembre")
    render("HOJA-ANTES-Y-DESPUES", "Antes de salir y al volver", "Hoja de bolsillo", pocket=True)
