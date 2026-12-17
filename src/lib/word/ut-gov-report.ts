// ─── UT (GOV) report — WORD (.docx) generator ───
// The editable counterpart of generateUtGovReportPdf (src/lib/pdf/ut-gov-report.ts),
// built on the SHARED docx toolkit (word/docx-kit.ts). The reference-format
// PDF is the layout source of truth and its font sizes are FROZEN by the
// client (the thickness measurement tables are legally sensitive) — every
// size below is copied verbatim from the PDF generator:
//   • every page: the reference header band [Think Gas logo | equipment
//     label | TÜV INDIA logo] with the Client / Report No. / Page row under
//     it, and the reference footer (Copyright / Disclaimer / TUV India
//     address + TÜV NORD GROUP mark + "Page N of M"). No ArunTech branding.
//   • page 1: the reference cover table (ULTRASONIC THICKNESS MEASUREMENT
//     REPORT / State / Location / Name of Asset / Asset Identification No. /
//     Date of Inspection / cover photograph) and the reference sign-off
//     block (Inspected by / Reviewed by / Approved by, fixed company row).
//   • page 2: TABLE OF CONTENTS (the ten reference sections, dot leaders,
//     page numbers measured from a rendered pass like the ECT Word export).
//   • sections 1-10: rich-text narratives, the Technical Data grid, the
//     drawing pages, the 5.1/5.2 measurement tables at 8 pt with the
//     light-green (#CCFFCC) two/three-row headers and the reference's red
//     (#EE0000) header columns, the Remarks & Comments + Certification block
//     closing BOTH tables (with the signature scans), the reference standard,
//     the fixed 3×2 photograph grid, the 12-row parameter table and the
//     one-per-page certificate pages.
import { pipeSizeLabel } from "../domain/pipe-standards";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  ImageRun,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  VerticalMergeType,
  WidthType,
} from "docx";
import { spawnSync } from "child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { db } from "@/lib/db";
import {
  loadEmbeddableImage,
  imageSize,
  parseRt1,
  sanitizeRt1Segs,
  type PdfRtSeg,
} from "@/lib/pdf/pipeline-report";
import {
  normalizeUtGovFormState,
  utGovSections,
  utGovParameterRows,
  utGovStandardTexts,
  utGovMinThickness,
  utGovWallLossPct,
  utGovDifference,
  UT_GOV_VESSEL,
  UT_GOV_CLOCK_KEYS,
  UT_GOV_SIGNOFF_COMPANIES,
  UT_GOV_Y_COLUMNS,
  isUtGovReportType,
  type UtGovFormState,
  type UtGovReportType,
  type UtGovParameterRow,
} from "@/lib/ut-gov-form";
// The SHARED docx toolkit — IR block model, validation/correction pass and
// the docx materialiser live in word/docx-kit.ts (used by every report's
// Word generator).
import {
  type Block,
  type ParBlock,
  type ImageBlock,
  type CellSpec,
  type RowSpec,
  type TableBlock,
  type RunSpec,
  type DocImage,
  type Align,
  validateAndCorrectBlocks,
  materialise,
  mkRun,
  wrapLinesPt,
  imageFormat,
  safeParse,
  par,
  pageBreak,
  spacer,
  keepWhole,
  FONT_FAMILY,
  NO_BORDER,
  noBorders,
} from "@/lib/word/docx-kit";
import { DOCX, fitBox, ptToTwip, ptToPx } from "@/lib/hardness-layout";

// ═══ Reference geometry — copied verbatim from the PDF generator ═══
const PAGE_W = 595.28; // A4 portrait, pt
const PAGE_H = 841.89;
const MARGIN = 28;
const USABLE_W = PAGE_W - 2 * MARGIN;

const BAND_ROW1_H = 48;  // logo band row
const BAND_ROW2_H = 26;  // Client / Report No. / Page row
const CONTENT_TOP = MARGIN + BAND_ROW1_H + BAND_ROW2_H + 10; // 112
const FOOTER_TOP = PAGE_H - 46;                              // copyright/disclaimer block
const CONTENT_BOTTOM = FOOTER_TOP - 8;                       // 787.89
const CONTENT_H = CONTENT_BOTTOM - CONTENT_TOP;              // 675.89 pt of body per page

// ── Reference colours ──
const GREEN_FILL = "#CCFFCC";   // measurement-table header fill
const RED_TEXT = "#EE0000";     // red header columns / acceptance criteria
const BORDER_HEX = "000000";
const FOOTER_RED = "#C00000";
const TOC_DOT_COLOUR = "555555";

// ── Reference font sizes — FROZEN, copied 1:1 from the PDF generator ──
const COVER_TITLE_PT = 15;
const COVER_ROW_PT = 13;
const HEADING_PT = 13;
const BODY_PT = 12;
const TECH_PT = 12;
const WIDE_PT = 8;             // 5.1 / 5.2 measurement tables
const WIDE_MIN_ROW = 16;
const GRID_PAD = 3;            // cell padding in the PDF grid (vertical)
// docx-kit's materialiseCell fixes the horizontal cell margins at
// TABLE.cellPad = 5 pt per side, so every wrap measurement below subtracts
// 2 × 5 pt — the Word text area is never wider than what Word will render.
const WORD_CELL_PAD_PT = 5;

// ── Fixed reference assets (the ONLY logos used — never the ArunTech logo,
//    never client-uploaded logos) ──
const UT_GOV_ASSET_DIR = join(process.cwd(), "src", "assets", "ut-gov");
const LOGO_THINKGAS = join(UT_GOV_ASSET_DIR, "thinkgas-logo.png");
const LOGO_TUVINDIA = join(UT_GOV_ASSET_DIR, "tuvindia-logo.png");
const LOGO_TUVNORD_FOOTER = join(UT_GOV_ASSET_DIR, "tuvnord-footer.png");

function loadAsset(pathStr: string): Buffer | null {
  try {
    if (existsSync(pathStr)) return readFileSync(pathStr);
  } catch { /* unreadable asset — caller renders without it */ }
  return null;
}

// Word-side geometry (twips) — the PDF page converted once, here.
const CONTENT_W_TW = DOCX.contentWTwip;                    // 10786 (the PDF's USABLE_W)
const MARGIN_TW = ptToTwip(MARGIN);
const TOP_MARGIN_TW = ptToTwip(CONTENT_TOP);               // body starts at the PDF's CONTENT_TOP
const BOTTOM_MARGIN_TW = ptToTwip(PAGE_H - CONTENT_BOTTOM); // body stops at the PDF's CONTENT_BOTTOM
const HEADER_DIST_TW = ptToTwip(MARGIN);                   // header band starts at the margin line
const FOOTER_DIST_TW = ptToTwip(6);                        // footer block hugs the page bottom

type UtGovTocEntry = { num: string; title: string; indent: boolean; page: number };

async function loadDocImage(filePath: string): Promise<DocImage | null> {
  const buf = await loadEmbeddableImage(filePath);
  if (!buf) return null;
  const fmt = imageFormat(buf);
  if (!fmt) return null;
  const dims = imageSize(buf, null as never);
  if (!dims || dims.w <= 0 || dims.h <= 0) return null;
  return { buf, fmt, w: dims.w, h: dims.h };
}

// ═══════════════ Spanned-grid table builder (the PDF's drawGrid twin) ═══════════════
// Rows of cells with column spans and vertical merges, per-cell fill / red
// text / bold / alignment / font size. Header rows (header: true, leading
// the table) repeat after every page split; data rows split at row
// boundaries. Row heights are measured with the same Carlito metrics the PDF
// measures (docx-kit's textWidthPt is metric-identical), so the Word tables
// paginate like the PDF's.
type GAlign = "left" | "center";
interface GCell {
  text: string;
  colSpan?: number;      // ≥1 — columns covered
  vMergeRows?: number;   // ≥2 — vertical merge over N rows (RESTART here, continuations generated)
  bold?: boolean;
  red?: boolean;
  fill?: string;
  align?: GAlign;
  size?: number;         // pt (default: the table's size)
  image?: DocImage | null;      // image inside the cell (cover photo, signature scans)
  imageMaxWPt?: number;
  imageMaxHPt?: number;
}
interface GRow {
  cells: GCell[];
  h?: number;            // fixed row height in pt (else measured)
  header?: boolean;      // header rows repeat after a page split
  minRowH?: number;
}

function gridTable(
  widthsPt: number[],
  rows: GRow[],
  opts: { size: number; minRowH: number },
): TableBlock {
  const nCols = widthsPt.length;
  const widthsTw = widthsPt.map(ptToTwip);
  widthsTw[widthsTw.length - 1] += CONTENT_W_TW - widthsTw.reduce((a, b) => a + b, 0);
  const colWPt = (start: number, span: number): number =>
    widthsTw.slice(start, start + span).reduce((a, b) => a + b, 0) / 20;

  // Columns covered from above by vertical merges (per row).
  const covered = rows.map(() => new Set<number>());
  for (let ri = 0; ri < rows.length; ri++) {
    let c = 0;
    for (const cell of rows[ri].cells) {
      while (covered[ri].has(c)) c += 1;
      const span = cell.colSpan ?? 1;
      const vm = cell.vMergeRows ?? 1;
      for (let k = 1; k < vm && ri + k < rows.length; k++) {
        for (let s = 0; s < span; s++) covered[ri + k].add(c + s);
      }
      c += span;
    }
  }
  const startColOf = (ri: number, cellIdx: number): number => {
    let c = 0;
    let i = 0;
    for (const cell of rows[ri].cells) {
      if (i === cellIdx) {
        while (covered[ri].has(c)) c += 1;
        return c;
      }
      c += cell.colSpan ?? 1;
      i += 1;
    }
    return c;
  };

  // Row heights (pt) — measured from the row's own single-row cells, exactly
  // like drawGrid: lines × (size × 1.25) + 2 × GRID_PAD, at least minRowH.
  const heights = rows.map((r, ri) => {
    if (r.h !== undefined) return r.h;
    let h = Math.max(r.minRowH ?? opts.minRowH, 2 * GRID_PAD + opts.size * 1.25);
    r.cells.forEach((cell, ci) => {
      if ((cell.vMergeRows ?? 1) > 1) return;
      const start = startColOf(ri, ci);
      const span = cell.colSpan ?? 1;
      const size = cell.size ?? opts.size;
      const lines = wrapLinesPt(cell.text, colWPt(start, span) - 2 * WORD_CELL_PAD_PT, size, !!cell.bold).length;
      h = Math.max(h, lines * (size * 1.25) + 2 * GRID_PAD);
    });
    return h;
  });
  // Enlarge the LAST spanned row when a vertical-merge cell needs more height
  // (the merged content must fit inside the fixed-height rows or Word clips it).
  rows.forEach((r, ri) => {
    r.cells.forEach((cell, ci) => {
      const vm = cell.vMergeRows ?? 1;
      if (vm <= 1) return;
      const start = startColOf(ri, ci);
      const span = cell.colSpan ?? 1;
      const size = cell.size ?? opts.size;
      const lines = wrapLinesPt(cell.text, colWPt(start, span) - 2 * WORD_CELL_PAD_PT, size, !!cell.bold).length;
      const need = lines * (size * 1.25) + 2 * GRID_PAD;
      let have = 0;
      for (let k = ri; k < Math.min(ri + vm, heights.length); k++) have += heights[k];
      if (have < need) heights[Math.min(ri + vm - 1, heights.length - 1)] += need - have;
    });
  });

  const cellSpec = (cell: GCell, startCol: number, span: number, vMerge?: typeof VerticalMergeType.RESTART): CellSpec => {
    const size = cell.size ?? opts.size;
    const wTw = widthsTw.slice(startCol, startCol + span).reduce((a, b) => a + b, 0);
    const wPt = wTw / 20;
    const children: (ParBlock | ImageBlock)[] = [];
    if (cell.image) {
      children.push({
        kind: "image",
        img: cell.image,
        maxWPt: Math.max(8, cell.imageMaxWPt ?? wPt - 2 * WORD_CELL_PAD_PT),
        maxHPt: Math.max(8, cell.imageMaxHPt ?? 22),
        align: "center",
      } as ImageBlock);
    } else {
      children.push(par(
        [{
          text: cell.text ?? "",
          bold: cell.bold,
          color: cell.red ? RED_TEXT.replace("#", "").toUpperCase() : undefined,
          sizeHalfPt: Math.round(size * 2),
        }],
        { align: (cell.align ?? "center") as Align, lineTwip: ptToTwip(size * 1.25) },
      ));
    }
    return {
      wTwip: wTw,
      columnSpan: span > 1 ? span : undefined,
      fill: cell.fill ? cell.fill.replace("#", "").toUpperCase() : undefined,
      verticalMerge: vMerge,
      children,
    };
  };
  const contCell = (col: number): CellSpec => ({
    wTwip: widthsTw[col],
    verticalMerge: VerticalMergeType.CONTINUE,
    children: [{ kind: "par", runs: [{ text: "" }] }],
  });
  const blankCell = (col: number): CellSpec => ({
    wTwip: widthsTw[col],
    children: [{ kind: "par", runs: [{ text: "" }] }],
  });

  // Every grid position present in every row — real cells, explicit
  // CONTINUE cells for columns merged from above, and blanks at the tail
  // (the validator would otherwise pad/truncate the row).
  const rowsSpec: RowSpec[] = rows.map((r, ri) => {
    const cells: CellSpec[] = [];
    let c = 0;
    r.cells.forEach((cell, ci) => {
      while (covered[ri].has(c)) {
        cells.push(contCell(c));
        c += 1;
      }
      const span = cell.colSpan ?? 1;
      const vm = cell.vMergeRows ?? 1;
      cells.push(cellSpec(cell, c, span, vm > 1 ? VerticalMergeType.RESTART : undefined));
      c += span;
      void ci;
    });
    while (c < nCols) {
      cells.push(covered[ri].has(c) ? contCell(c) : blankCell(c));
      c += 1;
    }
    return {
      header: r.header,
      exactHeightTwip: ptToTwip(heights[ri]),
      cells,
    };
  });
  return { kind: "table", colWidths: widthsTw, rows: rowsSpec, borders: "grid" };
}

// ═══════════════ Page furniture ═══════════════

// The reference header band — logo | equipment label | logo, then the
// Client / Report No. / Page N of M row. Bordered black like the PDF's
// stroked band; both rows exact height so the body starts at CONTENT_TOP.
function buildPageHeader(
  thinkGas: DocImage | null,
  tuvIndia: DocImage | null,
  headerLabel: string,
  clientName: string,
  reportNo: string,
): Header {
  const logoCellW = 150;
  const logoBoxWPx = ptToPx(logoCellW - 12);
  const logoBoxHPx = ptToPx(BAND_ROW1_H - 10);
  const line = { style: BorderStyle.SINGLE, size: 4, color: BORDER_HEX };
  const bandBorders = { top: line, bottom: line, left: line, right: line, insideHorizontal: line, insideVertical: line };
  const logoPar = (img: DocImage | null): Paragraph => {
    if (!img) {
      return new Paragraph({
        children: [],
        alignment: AlignmentType.CENTER,
        spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
      });
    }
    const fit = fitBox(img.w, img.h, logoBoxWPx, logoBoxHPx);
    return new Paragraph({
      children: [new ImageRun({
        data: img.buf, type: img.fmt,
        transformation: { width: Math.round(fit.w), height: Math.round(fit.h) },
      })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
    });
  };
  const cellMargins = { top: 20, bottom: 20, left: 40, right: 40 };
  const centerW = USABLE_W - 2 * logoCellW;
  const band = new Table({
    width: { size: CONTENT_W_TW, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [ptToTwip(logoCellW), CONTENT_W_TW - 2 * ptToTwip(logoCellW), ptToTwip(logoCellW)],
    borders: bandBorders,
    rows: [
      new TableRow({
        height: { value: ptToTwip(BAND_ROW1_H), rule: "exact" as never },
        cantSplit: true,
        children: [
          new TableCell({
            children: [logoPar(thinkGas)],
            verticalAlign: VerticalAlign.CENTER,
            width: { size: ptToTwip(logoCellW), type: WidthType.DXA },
            margins: cellMargins,
          }),
          new TableCell({
            children: [new Paragraph({
              children: [new TextRun({ text: headerLabel, font: FONT_FAMILY, size: 28, bold: true, color: "000000" })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 0, line: ptToTwip(16), lineRule: LineRuleType.EXACT },
            })],
            verticalAlign: VerticalAlign.CENTER,
            width: { size: CONTENT_W_TW - 2 * ptToTwip(logoCellW), type: WidthType.DXA },
            margins: cellMargins,
          }),
          new TableCell({
            children: [logoPar(tuvIndia)],
            verticalAlign: VerticalAlign.CENTER,
            width: { size: ptToTwip(logoCellW), type: WidthType.DXA },
            margins: cellMargins,
          }),
        ],
      }),
      new TableRow({
        height: { value: ptToTwip(BAND_ROW2_H), rule: "exact" as never },
        cantSplit: true,
        children: [
          new TableCell({
            children: [
              new Paragraph({
                children: [new TextRun({ text: "Client:", font: FONT_FAMILY, size: 16, bold: true, color: "000000" })],
                alignment: AlignmentType.CENTER,
                spacing: { after: 0, line: ptToTwip(10), lineRule: LineRuleType.EXACT },
              }),
              new Paragraph({
                children: [new TextRun({ text: clientName, font: FONT_FAMILY, size: 16, bold: true, color: "000000" })],
                alignment: AlignmentType.CENTER,
                spacing: { after: 0, line: ptToTwip(10), lineRule: LineRuleType.EXACT },
              }),
            ],
            verticalAlign: VerticalAlign.CENTER,
            width: { size: ptToTwip(logoCellW), type: WidthType.DXA },
            margins: cellMargins,
          }),
          new TableCell({
            children: [new Paragraph({
              children: [new TextRun({ text: `Report No.: ${reportNo}`, font: FONT_FAMILY, size: 18, bold: true, color: "000000" })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 0, line: ptToTwip(11), lineRule: LineRuleType.EXACT },
            })],
            verticalAlign: VerticalAlign.CENTER,
            width: { size: CONTENT_W_TW - 2 * ptToTwip(logoCellW), type: WidthType.DXA },
            margins: cellMargins,
          }),
          new TableCell({
            children: [new Paragraph({
              children: [new TextRun({
                children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES],
                font: FONT_FAMILY, size: 18, bold: true, color: "000000",
              })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 0, line: ptToTwip(11), lineRule: LineRuleType.EXACT },
            })],
            verticalAlign: VerticalAlign.CENTER,
            width: { size: ptToTwip(logoCellW), type: WidthType.DXA },
            margins: cellMargins,
          }),
        ],
      }),
    ],
  });
  // A table cannot be the last element of a header — close with a hairline.
  const tail = new Paragraph({ children: [], spacing: { after: 0, line: 20, lineRule: LineRuleType.EXACT } });
  return new Header({ children: [band, tail] });
}

// The reference footer — Copyright / Disclaimer / TUV India address lines at
// 6.8 pt (rounded to 7 pt — whole half-points only in Word), then the
// "Page N of M" line with the TÜV NORD GROUP mark on the right.
function buildPageFooter(tuvNord: DocImage | null): Footer {
  const SMALL = 14; // 7 pt — the PDF's 6.8 pt footer text at Word's half-point grain
  const segLine = (lead: string, rest: string): Paragraph => new Paragraph({
    children: [
      mkRun({ text: lead, bold: true, color: FOOTER_RED.replace("#", "").toUpperCase(), sizeHalfPt: SMALL }),
      mkRun({ text: rest, sizeHalfPt: SMALL, color: "000000" }),
    ],
    alignment: AlignmentType.LEFT,
    spacing: { after: 0, line: ptToTwip(9), lineRule: LineRuleType.EXACT },
  });
  const pagePar = new Paragraph({
    children: [new TextRun({
      children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES],
      font: FONT_FAMILY, size: 18, bold: true, color: "000000",
    })],
    alignment: AlignmentType.LEFT,
    spacing: { after: 0, line: ptToTwip(11), lineRule: LineRuleType.EXACT },
  });
  let logoPar: Paragraph;
  if (tuvNord) {
    const fit = fitBox(tuvNord.w, tuvNord.h, ptToPx(118), ptToPx(17));
    logoPar = new Paragraph({
      children: [new ImageRun({
        data: tuvNord.buf, type: tuvNord.fmt,
        transformation: { width: Math.round(fit.w), height: Math.round(fit.h) },
      })],
      alignment: AlignmentType.RIGHT,
      spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
    });
  } else {
    logoPar = new Paragraph({
      children: [],
      alignment: AlignmentType.RIGHT,
      spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
    });
  }
  const footerTable = new Table({
    width: { size: CONTENT_W_TW, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [7000, CONTENT_W_TW - 7000],
    borders: { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER, insideHorizontal: NO_BORDER, insideVertical: NO_BORDER },
    rows: [
      new TableRow({
        cantSplit: true,
        children: [new TableCell({
          columnSpan: 2,
          children: [
            segLine("Copyright:", " This document is the property of TUV India Private Limited and should not be reproduced, except in full without the consent of TUV India Pvt. Ltd."),
            segLine("Disclaimer:", " This report is based on the NDT results and does not cover integrity of entire equipment."),
            segLine("TUV India Pvt. Ltd. (TÜV NORD GROUP)", ", 2nd Floor, Dhun Building, #827, Anna Salai, Chennai - 600 002, India"),
          ],
          verticalAlign: VerticalAlign.CENTER,
          borders: noBorders,
          margins: { top: 0, bottom: 0, left: 0, right: 0 },
        })],
      }),
      new TableRow({
        cantSplit: true,
        height: { value: ptToTwip(19), rule: "exact" as never },
        children: [
          new TableCell({
            children: [pagePar],
            verticalAlign: VerticalAlign.CENTER,
            borders: noBorders,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
          }),
          new TableCell({
            children: [logoPar],
            verticalAlign: VerticalAlign.CENTER,
            borders: noBorders,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
          }),
        ],
      }),
    ],
  });
  const tail = new Paragraph({ children: [], spacing: { after: 0, line: 20, lineRule: LineRuleType.EXACT } });
  return new Footer({ children: [footerTable, tail] });
}

// ── ToC page-number measurement: render the pass-one docx with soffice and
// locate each section heading's page via pdftotext landmarks. Falls back to
// blank numbers when the renderer is unavailable. ──
function measureTocPages(docx: Buffer, landmarks: string[]): Map<string, number> {
  const out = new Map<string, number>();
  let dir: string | null = null;
  try {
    dir = mkdtempSync(join(tmpdir(), "ut-gov-word-toc-"));
    const docxPath = join(dir, "measure.docx");
    const pdfPath = join(dir, "measure.pdf");
    writeFileSync(docxPath, docx);
    const r = spawnSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", dir, docxPath], { timeout: 90_000 });
    if (r.status !== 0 || !existsSync(pdfPath)) return out;
    const text = spawnSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (text.status !== 0) return out;
    const pages = (text.stdout as string).split("\f");
    const tocIdx = pages.findIndex((p) => p.includes("TABLE OF CONTENTS"));
    if (tocIdx < 0) return out;
    // scan only the pages AFTER the ToC — every heading also appears as a
    // ToC row, which would otherwise match its own entry.
    for (const lm of landmarks) {
      for (let i = tocIdx + 1; i < pages.length; i++) {
        if (pages[i].includes(lm)) { out.set(lm, i + 1); break; }
      }
    }
  } catch {
    // no renderer available — ToC prints without page numbers
  } finally {
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
  return out;
}

// ═══ Entry point ═══
export async function generateUtGovReportWord(
  reportId: string,
  tocData?: Array<{ num: string; title: string; indent: boolean; page: number }>,
): Promise<Buffer> {
  const report = await db.utGovReport.findUnique({
    where: { id: reportId },
    include: {
      client: {
        select: {
          id: true, name: true, logoPath: true,
          contactName: true, contactPhone: true, contactEmail: true, address: true,
        },
      },
      plant: { select: { id: true, name: true, location: true } },
      inspector: { select: { id: true, name: true } },
      approvedBy: { select: { id: true, name: true } },
      photos: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    },
  });
  if (!report) throw new Error(`UT (GOV) report not found: ${reportId}`);

  const reportType: UtGovReportType = isUtGovReportType(report.reportType)
    ? report.reportType
    : UT_GOV_VESSEL;
  const vessel = reportType === UT_GOV_VESSEL;
  const state: UtGovFormState = normalizeUtGovFormState(safeParse(report.formState), reportType);
  const sections = utGovSections(reportType, state);
  // Dynamic section numbers: a cleared Results / Observation section is
  // skipped entirely and the numbering closes up — every heading looks its
  // number up by its (unique) section title.
  const sectionNum = (title: string): string => sections.find((s) => s.title === title)?.num ?? "";

  const loadPhoto = async (id: string): Promise<DocImage | null> => {
    const rec = report.photos.find((p) => p.id === id);
    if (!rec) return null;
    try { return await loadDocImage(rec.filePath); } catch { return null; }
  };
  const photosIn = (category: string) =>
    report.photos
      .filter((p) => p.category === category)
      .sort((a, b) => a.sortOrder - b.sortOrder);

  // ── Fixed reference logos (never the ArunTech logo, never client logos) ──
  const thinkGasLogo = await (async (): Promise<DocImage | null> => {
    const buf = loadAsset(LOGO_THINKGAS);
    if (!buf) return null;
    const fmt = imageFormat(buf);
    if (!fmt) return null;
    const dims = imageSize(buf, null as never);
    if (!dims || dims.w <= 0 || dims.h <= 0) return null;
    return { buf, fmt, w: dims.w, h: dims.h };
  })();
  const tuvIndiaLogo = await (async (): Promise<DocImage | null> => {
    const buf = loadAsset(LOGO_TUVINDIA);
    if (!buf) return null;
    const fmt = imageFormat(buf);
    if (!fmt) return null;
    const dims = imageSize(buf, null as never);
    if (!dims || dims.w <= 0 || dims.h <= 0) return null;
    return { buf, fmt, w: dims.w, h: dims.h };
  })();
  const tuvNordLogo = await (async (): Promise<DocImage | null> => {
    const buf = loadAsset(LOGO_TUVNORD_FOOTER);
    if (!buf) return null;
    const fmt = imageFormat(buf);
    if (!fmt) return null;
    const dims = imageSize(buf, null as never);
    if (!dims || dims.w <= 0 || dims.h <= 0) return null;
    return { buf, fmt, w: dims.w, h: dims.h };
  })();

  const body: Block[] = [];
  const sectionHeading = (num: string, title: string): void => {
    body.push(par(
      [{ text: `${num}. ${title}`, bold: true, sizeHalfPt: Math.round(HEADING_PT * 2) }],
      { lineTwip: ptToTwip(HEADING_PT), afterTwip: ptToTwip(9), keepNext: true },
    ));
  };
  const italicNote = (text: string): ParBlock => par(
    [{ text, italics: true, sizeHalfPt: Math.round(BODY_PT * 2), color: "2B2B2B" }],
    { lineTwip: ptToTwip(BODY_PT * 1.28), afterTwip: ptToTwip(12) },
  );

  // ── Rich text — the PDF's drawRichText twin (RT1 segments preserved,
  //    justified by default like the PDF's justify: true, list markers with
  //    the hanging indent) ──
  const pushRichText = (value: string): void => {
    const plain = (value ?? "").trim();
    if (!plain) return;
    const segs: PdfRtSeg[] | null = parseRt1(value);
    const rich = segs && segs.length > 0 ? sanitizeRt1Segs(segs) : null;
    if (rich) {
      let paraRuns: RunSpec[] = [];
      let currentAlign: Align = "both";
      let listCounter = 0;
      const flush = () => {
        if (paraRuns.length === 0) return;
        body.push(par(paraRuns, { align: currentAlign, lineTwip: ptToTwip(BODY_PT * 1.28), afterTwip: 0 }));
        paraRuns = [];
      };
      for (const seg of rich) {
        if (seg.lb === "ol") {
          flush();
          listCounter += 1;
          paraRuns = [{ text: `${listCounter}. ` }];
          currentAlign = "both";
        } else if (seg.lb === "ul") {
          flush();
          paraRuns = [{ text: "• " }];
          currentAlign = "both";
        }
        const a: Align | undefined = seg.j === true ? "both"
          : seg.j === false ? "left"
          : seg.j === "center" ? "center"
          : seg.j === "right" ? "right"
          : undefined;
        if (a !== undefined) currentAlign = a;
        paraRuns.push({
          text: seg.t ?? "",
          bold: seg.b, italics: seg.i, underline: seg.u,
          color: seg.c ? seg.c.replace("#", "").toUpperCase() : undefined,
          highlight: seg.h,
          sizeHalfPt: seg.s && seg.s > 0 ? Math.max(14, Math.round(BODY_PT * 2 * seg.s)) : Math.round(BODY_PT * 2),
        });
        if (seg.t?.includes("\n")) flush();
      }
      flush();
      body.push(spacer(10));
    } else {
      for (const paraText of plain.split(/\n+/)) {
        body.push(par([{ text: paraText }], {
          align: "both",
          lineTwip: ptToTwip(BODY_PT * 1.28),
          afterTwip: ptToTwip(8),
        }));
      }
      body.push(spacer(4));
    }
  };

  // ═══ PAGE 1 — the reference cover ═══
  {
    const labelW = 260;
    const coverWidths = [labelW, USABLE_W - labelW];
    const coverRows: GRow[] = [
      { cells: [{ text: "ULTRASONIC THICKNESS MEASUREMENT REPORT", bold: true, colSpan: 2, size: COVER_TITLE_PT }], h: 30 },
      { cells: [{ text: "State", bold: true }, { text: state.cover.state, bold: true }], h: 26 },
      { cells: [{ text: "Location", bold: true }, { text: state.cover.location, bold: true }], h: 26 },
      { cells: [{ text: "Name of Asset", bold: true }, { text: state.cover.nameOfAsset, bold: true }], h: 26 },
      { cells: [{ text: "Asset Identification No.", bold: true }, { text: state.cover.assetIdNo, bold: true }], h: 26 },
      { cells: [{ text: "Date of Inspection", bold: true }, { text: state.cover.dateOfInspection, bold: true }], h: 26 },
    ];
    // Cover photograph row — the reference prints the asset photo inside the
    // bordered cover table (an upload slot in the editor).
    const coverPhoto = photosIn("COVER")[0]
      ?? (state.coverPhotoId ? report.photos.find((p) => p.id === state.coverPhotoId) : null);
    const coverBuf = coverPhoto ? await loadPhoto(coverPhoto.id) : null;
    coverRows.push({
      cells: [{
        text: "", colSpan: 2, image: coverBuf,
        imageMaxWPt: USABLE_W - 16, imageMaxHPt: 250 - 16,
      }],
      h: 250,
    });
    body.push(gridTable(coverWidths, coverRows, { size: COVER_ROW_PT, minRowH: 26 }));

    // Sign-off block — role headers, signature row, FIXED company row, empty
    // row, date row (10.5 pt, centred).
    body.push(spacer(22));
    const so = state.coverSignOff;
    const colW3 = USABLE_W / 3;
    const signRows: GRow[] = [
      { cells: [{ text: "Inspected by", bold: true }, { text: "Reviewed by", bold: true }, { text: "Approved by", bold: true }], h: 26 },
      { cells: [{ text: so.inspectedName }, { text: so.reviewedName }, { text: so.approvedName }], h: 26 },
      { cells: [
        { text: UT_GOV_SIGNOFF_COMPANIES.inspected, bold: true },
        { text: UT_GOV_SIGNOFF_COMPANIES.reviewed, bold: true },
        { text: UT_GOV_SIGNOFF_COMPANIES.approved, bold: true },
      ], h: 26 },
      { cells: [{ text: "" }, { text: "" }, { text: "" }], h: 26 },
      { cells: [
        { text: so.inspectedDate, bold: true },
        { text: so.reviewedDate, bold: true },
        { text: so.approvedDate, bold: true },
      ], h: 26 },
    ];
    const signTable = gridTable([colW3, colW3, colW3], signRows, { size: 10.5, minRowH: 26 });
    body.push({ ...signTable, rows: keepWhole(signTable.rows) });
  }
  body.push(pageBreak());

  // ═══ PAGE 2 — TABLE OF CONTENTS ═══
  {
    body.push(spacer(16));
    body.push(par(
      [{ text: "TABLE OF CONTENTS", bold: true, sizeHalfPt: 28 }],
      { align: "center", lineTwip: ptToTwip(18), afterTwip: 0, keepNext: true },
    ));
    body.push(spacer(12));
    body.push(par(
      [{ text: "Page", bold: true, sizeHalfPt: 20 }],
      { align: "right", lineTwip: ptToTwip(12), afterTwip: 0, keepNext: true },
    ));
    body.push(spacer(16));
    // The SAME row list the PDF's ToC prints — the ten main sections only
    // (indent entries are skipped exactly like the PDF). Page numbers come
    // from the measuring pass; blank until then.
    const tocRows: UtGovTocEntry[] = tocData && tocData.length > 0
      ? tocData
      : sections.map((e) => ({ num: e.num, title: e.title, indent: false, page: 0 }));
    for (const e of tocRows) {
      if (e.indent) continue;
      body.push({
        kind: "par",
        runs: [
          { text: `${e.num}. ${e.title}`, bold: true, sizeHalfPt: 22 },
          { text: "\t", sizeHalfPt: 22, color: TOC_DOT_COLOUR },
          { text: e.page > 0 ? String(e.page) : "", bold: true, sizeHalfPt: 22 },
        ],
        lineTwip: ptToTwip(14),
        afterTwip: ptToTwip(6),
        indentLeftTwip: ptToTwip(10),
        tabStop: { positionTwip: CONTENT_W_TW - ptToTwip(6), leader: "dot" },
      } as ParBlock);
    }
    // The index never shares its page with report content — section 1 always
    // starts on a fresh page after the Table of Contents.
    body.push(pageBreak());
  }

  // ═══ 1. RESULTS AND CONCLUSIONS ═══
  // A section the user cleared/deleted is skipped entirely — heading, body
  // AND ToC entry — and the numbering closes up (deleted content stays
  // deleted), the same policy as the borescope reports.
  if (state.results.trim()) {
    sectionHeading(sectionNum("Results and Conclusions"), "Results and Conclusions");
    pushRichText(state.results);
  }

  // ═══ 2. OBSERVATION ═══
  if (state.observations.trim()) {
    sectionHeading(sectionNum("Observation"), "Observation");
    pushRichText(state.observations);
  }

  // ═══ 3. TECHNICAL DATA — the reference's own label|value grid ═══
  {
    sectionHeading(sectionNum("Technical Data"), "Technical Data");
    const t = state.technical;
    const bar = (v: string) => ((v ?? "").trim() ? `${v.trim()} bar` : "");
    const mm = (v: string) => ((v ?? "").trim() ? `${v.trim()}mm` : "");
    const L = (text: string): GCell => ({ text, bold: true });
    const V = (text: string): GCell => ({ text: text ?? "", bold: true });
    if (vessel) {
      const widths = [140, 70, 130, 100, USABLE_W - 440];
      const infoRows: GRow[] = [
        { cells: [{ ...L("Vessel Description"), colSpan: 2 }, V(t.description), L("Design Code"), V(t.designCode)] },
        { cells: [{ ...L("Fluid Service"), colSpan: 2 }, V(t.fluidService), L("Inspection Code"), V(t.inspectionCode)] },
        { cells: [{ ...L("Design Pressure"), colSpan: 2 }, V(bar(t.designPressure)), L("Design Temp."), V(t.designTemperature)] },
        { cells: [{ ...L("Operating Pressure"), colSpan: 2 }, V(bar(t.operatingPressure)), L("Operating Temperature"), V(t.operatingTemperature)] },
        { cells: [{ ...L("MOC"), colSpan: 2 }, V(t.moc), L("Joint Efficiency"), V(t.jointEfficiency)] },
        { cells: [{ ...L("Corosion Allowance"), colSpan: 2 }, V(mm(t.corrosionAllowance)), L("Month / Year Commisioned"), V(t.monthYearCommissioned)] },
        { cells: [{ ...L("Shell Nominal Thickness (mm)"), colSpan: 2 }, V(t.shellNominalThickness), L("Dishend Nominal Thickness (mm)"), V(t.dishEndNominalThickness)] },
      ];
      const nozzleHeader: GRow = {
        header: true,
        cells: [
          L("Nozzle No."), L("Nozzle Size (inch)"), L("Nozzle Sch."),
          L("Nozzle Nominal Thickness (mm)"), L("Remarks"),
        ],
      };
      const nozzleRows: GRow[] = state.nozzles.map((n) => ({
        cells: [
          { text: n.nozzleNo }, { text: pipeSizeLabel(n.sizeInch) }, { text: n.schedule },
          { text: n.nominalThickness }, { text: n.remarks, align: "left" },
        ],
      }));
      body.push(gridTable(widths, [...infoRows, nozzleHeader, ...nozzleRows], { size: TECH_PT, minRowH: 24 }));
    } else {
      const widths = [150, 110, 105, USABLE_W - 365];
      const infoRows: GRow[] = [
        { cells: [L("Pipeline Description"), V(t.description), L("Design Code"), V(t.designCode)] },
        { cells: [L("Fluid Service"), V(t.fluidService), L("Inspection Code"), V(t.inspectionCode)] },
        { cells: [L("Design Pressure"), V(bar(t.designPressure)), L("Design Temp."), V(t.designTemperature)] },
        { cells: [L("Operating Pressure"), V(bar(t.operatingPressure)), L("Operating Temperature"), V(t.operatingTemperature)] },
        { cells: [L("MOC"), V(t.moc), L("Joint Efficiency"), V(t.jointEfficiency)] },
        { cells: [L("Corosion Allowance"), V(mm(t.corrosionAllowance)), L("Month / Year Commisioned"), V(t.monthYearCommissioned)] },
      ];
      const pipeHeader: GRow = {
        header: true,
        cells: [L("Sl.No"), L("Pipe Size (Inch)"), L("Pipe Schedule"), L("Nominal Wall Thickness (mm)")],
      };
      const pipeRows: GRow[] = state.pipes.map((p, i) => ({
        cells: [
          { text: String(i + 1) }, { text: pipeSizeLabel(p.pipeSizeInch) },
          { text: p.pipeSchedule }, { text: p.nominalWallThickness },
        ],
      }));
      body.push(gridTable(widths, [...infoRows, pipeHeader, ...pipeRows], { size: TECH_PT, minRowH: 24 }));
    }
    body.push(spacer(14));
  }

  // ═══ 4. VESSEL DRAWING / PIPELINE ISOMETRIC DRAWING ═══
  // The reference prints the drawing plain under the heading — no border,
  // no caption. Extra drawings continue one per page.
  {
    sectionHeading(sectionNum(vessel ? "Vessel Drawing" : "Pipeline Isometric Drawing"),
      vessel ? "Vessel Drawing" : "Pipeline Isometric Drawing");
    const drawingPhotos = photosIn("DRAWING");
    if (drawingPhotos.length === 0) {
      body.push(italicNote(vessel ? "No vessel drawing uploaded yet." : "No pipeline isometric drawing uploaded yet."));
    } else {
      for (let i = 0; i < drawingPhotos.length; i++) {
        if (i > 0) body.push(pageBreak());
        const buf = await loadPhoto(drawingPhotos[i].id);
        if (!buf) continue;
        body.push({
          kind: "image",
          img: buf,
          maxWPt: USABLE_W - 4,
          maxHPt: i === 0 ? CONTENT_H - (HEADING_PT + 9) - 10 : CONTENT_H - 10,
          align: "center",
        } as ImageBlock);
      }
    }
  }

  // ═══ 5. UT THICKNESS MEASUREMENT DATA ═══
  // ONE heading for the section, then the observed table and the readings
  // table (each closing with the Remarks & Comments row and the
  // Certification block). 8 pt, light-green two/three-row headers, the
  // reference's red header columns. No 5.1 / 5.2 sub-headings.
  {
    sectionHeading(sectionNum(vessel
      ? "Vessel UT Thickness Measurement Data"
      : "Pipeline UT Thickness Measurement Data"), vessel
      ? "Vessel UT Thickness Measurement Data"
      : "Pipeline UT Thickness Measurement Data");

    // Signature scans ride in the Certification block's first row (above the
    // Tested by / Verified by columns).
    const certSignatures: Array<DocImage | null> = [
      photosIn("SIGN_TESTED")[0] ? await loadPhoto(photosIn("SIGN_TESTED")[0].id) : null,
      photosIn("SIGN_VERIFIED")[0] ? await loadPhoto(photosIn("SIGN_VERIFIED")[0].id) : null,
    ];
    const certBlockRows = (): GRow[] => {
      const cert = state.certification;
      return [
        { cells: [{ text: "Remarks & Comments:", bold: true, align: "left", colSpan: 4 }], h: 24 },
        { cells: [
          { text: "Certification", vMergeRows: 5 },
          { text: "Signature" },
          { text: "", image: certSignatures[0], imageMaxHPt: 22 },
          { text: "", image: certSignatures[1], imageMaxHPt: 22 },
        ], h: 30 },
        { cells: [{ text: "Name" }, { text: cert.testedBy.name }, { text: cert.verifiedBy.name }], h: 22 },
        { cells: [{ text: "Date" }, { text: cert.testedBy.date }, { text: cert.verifiedBy.date }], h: 22 },
        { cells: [
          { text: "" },
          { text: "Tested by (M/s.TUV)", bold: true },
          { text: "Verified by (AG&P / TG)", bold: true },
        ], h: 26 },
        { cells: [
          { text: "Designation" },
          { text: cert.testedBy.designation },
          { text: cert.verifiedBy.designation },
        ], h: 22 },
      ];
    };
    const certWidths = [56, 64, (USABLE_W - 120) / 2, (USABLE_W - 120) / 2];
    // The block (remarks + 5 certification rows ≈ 146 pt) is kept together —
    // every paragraph but the last row's keeps with the next, so Word moves
    // the whole block like the PDF's height check does.
    const pushCertBlock = (): void => {
      const tbl = gridTable(certWidths, certBlockRows(), { size: WIDE_PT, minRowH: WIDE_MIN_ROW });
      body.push({ ...tbl, rows: keepWhole(tbl.rows) } as TableBlock);
      body.push(spacer(12));
    };

    // ── Observed table (12 / 3 / 6 / 9 o'clock readings) ──
    const sizeLabel = vessel ? "Nozzle Size (Inch)" : "Pipe Size (Inch)";
    const schedLabel = vessel ? "Nozzle Schedule" : "Pipe Schedule";
    const obsWidths = [27, 36, 36, 62, 28, 34, 30, 25, 25, 25, 25, 28, 26, USABLE_W - 407];
    const RS = (text: string, extra: Partial<GCell> = {}): GCell =>
      ({ text, bold: true, vMergeRows: 2, fill: GREEN_FILL, size: 7.5, ...extra });
    const clockCell = (k: typeof UT_GOV_CLOCK_KEYS[number]): GCell => ({
      text: k === "r12" ? "12'o Clock" : k === "r3" ? "3'o Clock" : k === "r6" ? "6'o Clock" : "9'o Clock",
      bold: true, fill: GREEN_FILL, size: 7.5,
    });
    const obsHeader: GRow[] = [
      {
        header: true,
        cells: [
          RS("UT Spot No."),
          RS("Location Reference (mm)", vessel ? { red: true } : {}),
          RS("SAP Measuring Point No.", { red: true }),
          RS("Measuring Point Description"),
          RS(sizeLabel),
          RS(schedLabel),
          RS("Nom. Thk. In mm"),
          { text: "Observed Thickness (mm) Measurement Location", bold: true, colSpan: 4, fill: GREEN_FILL, size: 7.5 },
          RS("Min. Thk. (mm)"),
          RS("% of Wall Loss"),
          RS("Remarks"),
        ],
      },
      { header: true, cells: UT_GOV_CLOCK_KEYS.map((k) => clockCell(k)) },
    ];
    const obsData: GRow[] = state.observedRows.map((r) => ({
      cells: [
        { text: r.spotNo }, { text: r.locationRef }, { text: r.sapPointNo },
        { text: r.pointDescription }, { text: pipeSizeLabel(r.sizeInch) }, { text: r.schedule },
        { text: r.nominalThk },
        { text: r.r12 }, { text: r.r3 }, { text: r.r6 }, { text: r.r9 },
        { text: utGovMinThickness(r) }, { text: utGovWallLossPct(r) },
        { text: r.remarks },
      ],
    }));
    body.push(gridTable(obsWidths, [...obsHeader, ...obsData], { size: WIDE_PT, minRowH: WIDE_MIN_ROW }));
    pushCertBlock();

    // ── Readings table (Y1-Y4 rounds with dates) ──
    const readWidths = [27, 36, 36, 84, 28, 34, 36, 36, 25, 25, 25, 25, USABLE_W - 412];
    const nomLabel = vessel ? "Nom. Thk. In mm" : "Nom. Thk. In mm (or) Design Thk.(mm)";
    const R3 = (text: string, extra: Partial<GCell> = {}): GCell =>
      ({ text, bold: true, vMergeRows: 3, fill: GREEN_FILL, size: 7.5, ...extra });
    const readHeader: GRow[] = [
      {
        header: true,
        cells: [
          R3("UT Spot No."),
          R3("Location Reference (mm)", vessel ? { red: true } : {}),
          R3("SAP Measuring Point No.", { red: true }),
          R3("Measuring Point Description"),
          R3(sizeLabel),
          R3(schedLabel),
          R3(nomLabel),
          R3("Original Thk. (mm)", { red: true }),
          { text: vessel ? "Thickness Measurement Readings (mm)" : "", bold: true, colSpan: 4, fill: GREEN_FILL, size: 7.5 },
          R3("Diff. (Original vs Measured)"),
        ],
      },
      { header: true, cells: UT_GOV_Y_COLUMNS.map((y) => ({ text: y.label, bold: true, fill: GREEN_FILL, size: 7.5 })) },
      { header: true, cells: UT_GOV_Y_COLUMNS.map(() => ({ text: "Dt.", bold: true, fill: GREEN_FILL, size: 7.5 })) },
    ];
    const readData: GRow[] = state.readingRows.map((r) => ({
      cells: [
        { text: r.spotNo }, { text: r.locationRef }, { text: r.sapPointNo },
        { text: r.pointDescription }, { text: pipeSizeLabel(r.sizeInch) }, { text: r.schedule },
        { text: r.nominalThk }, { text: r.originalThk },
        { text: r.y1 }, { text: r.y2 }, { text: r.y3 }, { text: r.y4 },
        { text: utGovDifference(r) },
      ],
    }));
    body.push(gridTable(readWidths, [...readHeader, ...readData], { size: WIDE_PT, minRowH: WIDE_MIN_ROW }));
    pushCertBlock();
    body.push(spacer(4));
  }

  // ═══ 6. REFERENCE STANDARD ═══
  {
    sectionHeading(sectionNum("Reference Standard"), "Reference Standard");
    const stdWidths = [50, USABLE_W - 50];
    const stdRows: GRow[] = [
      { header: true, cells: [{ text: "Sl.No.", bold: true }, { text: "Description", bold: true }] },
      ...utGovStandardTexts(state).map((text, i) => ({
        cells: [{ text: String(i + 1) }, { text, align: "left" as GAlign }],
      })),
    ];
    body.push(gridTable(stdWidths, stdRows, { size: BODY_PT, minRowH: 24 }));
    body.push(spacer(10));
  }

  // ═══ 7. PHOTOGRAPHS – EXTERNAL INSPECTION ═══
  // Dedicated page: the heading sits directly above the reference's fixed
  // 3×2 photograph grid — six clearly defined bordered boxes per page, empty
  // boxes preserved, each image fitted inside its own box (aspect ratio
  // kept), upload order maintained. Further photographs continue on further
  // pages with the same six-box layout (heading only on the first).
  {
    body.push(pageBreak());
    sectionHeading(sectionNum("Photographs – External Inspection"), "Photographs – External Inspection");
    const photos = photosIn("PHOTO");
    const GRID_COLS = 3;
    const GRID_ROWS = 2;
    const PER_PAGE = GRID_COLS * GRID_ROWS;
    const gap = 6;
    const HEAD_H = HEADING_PT + 9 + 4;
    const cellH = Math.floor((CONTENT_H - HEAD_H - gap) / GRID_ROWS);
    const cellWpt = (USABLE_W - (GRID_COLS - 1) * gap) / GRID_COLS;
    const photoBufs: Array<DocImage | null> = [];
    for (const p of photos) photoBufs.push(await loadPhoto(p.id));
    const widthsTw = [cellWpt, gap, cellWpt, gap, cellWpt].map(ptToTwip);
    widthsTw[widthsTw.length - 1] += CONTENT_W_TW - widthsTw.reduce((a, b) => a + b, 0);
    const gapCell = (col: number): CellSpec => ({
      wTwip: widthsTw[col],
      children: [{ kind: "par", runs: [{ text: "" }] }],
    });
    const photoCell = (idx: number, col: number): CellSpec => ({
      wTwip: widthsTw[col],
      borderHex: BORDER_HEX,
      children: idx < photoBufs.length && photoBufs[idx]
        ? [{ kind: "image", img: photoBufs[idx]!, maxWPt: cellWpt - 10, maxHPt: cellH - 10, align: "center" } as ImageBlock]
        : [{ kind: "par", runs: [{ text: "" }] }],
    });
    for (let start = 0; start < photos.length || start === 0; start += PER_PAGE) {
      if (start > 0) body.push(pageBreak());
      const rows: RowSpec[] = [
        {
          exactHeightTwip: ptToTwip(cellH),
          cells: [photoCell(start, 0), gapCell(1), photoCell(start + 1, 2), gapCell(3), photoCell(start + 2, 4)],
        },
        {
          exactHeightTwip: ptToTwip(gap),
          cells: [gapCell(0), gapCell(1), gapCell(2), gapCell(3), gapCell(4)],
        },
        {
          exactHeightTwip: ptToTwip(cellH),
          cells: [photoCell(start + 3, 0), gapCell(1), photoCell(start + 4, 2), gapCell(3), photoCell(start + 5, 4)],
        },
      ];
      body.push({ kind: "table", colWidths: widthsTw, rows, borders: "none" } as TableBlock);
    }
  }

  // ═══ 8. ULTRASONIC THICKNESS MEASUREMENT PARAMETERS ═══
  // The reference's 12-row label/value table — equipment and probe data
  // combined exactly as printed there (red Acceptance Criteria value).
  {
    sectionHeading(sectionNum("Ultrasonic Thickness Measurement Parameters"),
      "Ultrasonic Thickness Measurement Parameters");
    const paramRows: UtGovParameterRow[] = utGovParameterRows(state.parameters);
    const parWidths = [230, USABLE_W - 230];
    const parRows: GRow[] = paramRows.map((r) => ({
      cells: [
        { text: r.label, bold: true, align: "left" },
        { text: r.value, align: "left", red: !!r.red },
      ],
    }));
    body.push(gridTable(parWidths, parRows, { size: BODY_PT, minRowH: 26 }));
    body.push(spacer(10));
  }

  // ═══ 9. ASNT NDT UT L-2 CERTIFICATES — one per page, no borders ═══
  {
    sectionHeading(sectionNum("ASNT NDT UT L-2 Certificates"), "ASNT NDT UT L-2 Certificates");
    const certs = photosIn("CERT_ASNT_L2");
    if (certs.length === 0) {
      body.push(italicNote("No ASNT NDT UT L-2 certificates uploaded yet."));
    } else {
      // Exactly ONE certificate per page, original upload order, fitted
      // inside the page (aspect ratio preserved — no cropping, stretching,
      // captions or filenames).
      for (let i = 0; i < certs.length; i++) {
        if (i > 0) body.push(pageBreak());
        const buf = await loadPhoto(certs[i].id);
        if (!buf) continue;
        body.push({
          kind: "image",
          img: buf,
          maxWPt: USABLE_W - 8,
          maxHPt: i === 0 ? CONTENT_H - (HEADING_PT + 9) - 8 : CONTENT_H - 8,
          align: "center",
        } as ImageBlock);
      }
    }
  }

  // ═══ 10. UT INSTRUMENT CALIBRATION CERTIFICATE — centred, no borders ═══
  {
    sectionHeading(sectionNum("UT Instrument Calibration Certificate"), "UT Instrument Calibration Certificate");
    const certs = photosIn("CERT_INSTRUMENT");
    if (certs.length === 0) {
      body.push(italicNote("No UT instrument calibration certificate uploaded yet."));
    } else {
      // Exactly ONE calibration certificate per page.
      for (let i = 0; i < certs.length; i++) {
        if (i > 0) body.push(pageBreak());
        const buf = await loadPhoto(certs[i].id);
        if (!buf) continue;
        body.push({
          kind: "image",
          img: buf,
          maxWPt: USABLE_W - 8,
          maxHPt: i === 0 ? CONTENT_H - (HEADING_PT + 9) - 8 : CONTENT_H - 8,
          align: "center",
        } as ImageBlock);
      }
    }
  }

  // A document body may not end on a table — close with a hairline.
  body.push(spacer(1));

  // ═══ VALIDATION + CORRECTION — before the document is packed ═══
  const validation = validateAndCorrectBlocks(body, { imageRowMinTwip: ptToTwip(24) });
  if (validation.corrections.length > 0) {
    console.warn("[ut-gov-docx] layout corrections applied:", validation.corrections);
  }

  const doc = new Document({
    styles: { default: { document: { run: { font: FONT_FAMILY, size: Math.round(BODY_PT * 2) } } } },
    sections: [{
      properties: {
        page: {
          size: { width: DOCX.pageWTwip, height: DOCX.pageHTwip },
          margin: {
            top: TOP_MARGIN_TW,       // body starts exactly at the PDF's CONTENT_TOP
            right: MARGIN_TW,
            bottom: BOTTOM_MARGIN_TW, // body stops at the PDF's CONTENT_BOTTOM
            left: MARGIN_TW,
            header: HEADER_DIST_TW,   // header band starts at the margin line
            footer: FOOTER_DIST_TW,   // the reference footer hugs the page bottom
          },
        },
      },
      headers: { default: buildPageHeader(
        thinkGasLogo,
        tuvIndiaLogo,
        state.cover.headerLabel || (vessel ? "BLOW DOWN VESSEL" : "PNG/CNG PIPELINES"),
        (report.client.name ?? "").trim() || "Think Gas Distribution Pvt Ltd",
        (report.reportNumber ?? "").trim(),
      ) },
      footers: { default: buildPageFooter(tuvNordLogo) },
      children: materialise(body),
    }],
  });

  const packed = Buffer.from(await Packer.toBuffer(doc));

  // Pass two — measure where each section heading landed and REGENERATE with
  // real ToC page numbers (only when the caller did not supply them).
  if (!tocData || tocData.length === 0) {
    const mainSections = sections.filter((s) => !s.indent);
    const landmarks = mainSections.map((s) => `${s.num}. ${s.title}`);
    const measured = measureTocPages(packed, landmarks);
    if (measured.size > 0) {
      const order: UtGovTocEntry[] = mainSections.map((s) => ({
        num: s.num,
        title: s.title,
        indent: false,
        page: measured.get(`${s.num}. ${s.title}`) ?? 0,
      }));
      // every printed ToC row gets a page: a landmark that never landed
      // inherits the NEXT measured entry's page.
      for (let i = order.length - 1; i >= 0; i--) {
        if (order[i].page === 0) order[i].page = order[i + 1]?.page ?? 0;
      }
      return generateUtGovReportWord(reportId, order);
    }
  }
  return packed;
}
