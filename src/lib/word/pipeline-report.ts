// ─── Pipeline (Piping) report — WORD (.docx) generator ───
// The editable counterpart of generatePipelineReportPdf (src/lib/pdf/
// pipeline-report.ts), built on the SHARED docx toolkit (word/docx-kit.ts)
// exactly like the Hardness / ECT Word generators: the same page furniture
// (logo band header on every page, "Page N" footer), the same section order
// as the PDF (front page → Table of Contents → findings → drawings →
// type-specific test tables → photographs → certification), the same table
// column geometry (the PDF's column widths, proportionally rescaled to the
// page by the shared validator), rich-text findings with their formatting
// preserved, the 2×3 photo gallery with combined-border caption cells, the
// one-drawing-per-page section and the two-per-page certificate slots.
//
// An IR block list is built from the same report row the PDF reads, then
// validated and corrected BEFORE the document is packed. The ToC page
// numbers are measured from a rendered pass (soffice + pdftotext landmarks)
// so the Word ToC matches the printed pages — the same two-pass approach
// generateEctReportWord uses.
//
// Supported subtypes (the Piping module): PIPELINE_THICKNESS,
// PIPELINE_WELD_SCAN, PIPELINE_DPT, PIPELINE_MPT, PIPELINE_VISUAL,
// PIPELINE_CONDITION. Vessel / Tank rows stored on the same model fall back
// to the shared sections (findings + drawings + photographs + certificates).
import { pipeDiaDisplay, pipeSizeLabel } from "../domain/pipe-standards";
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
  ShadingType,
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
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type {
  DptObservation,
  PipelineInspection,
  ReportPhoto,
  ThicknessMeasurement,
  VisualInspectionObservation,
} from "@prisma/client";
import { db } from "@/lib/db";
import {
  loadEmbeddableImage,
  findServiceLogo,
  imageSize,
  parseRt1,
  rasterizePdfPages,
  type PdfRtSeg,
  type LinkedDrawing,
} from "@/lib/pdf/pipeline-report";
import { resolveStoredFile } from "@/lib/storage-paths";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import { rlaCompanyLogoPath, rlaClientLogoPath } from "@/lib/rla-logos";
import { normalizeRlaShellCalc, computeRlaShell } from "@/lib/rla-shell-calc";
import { normalizeRlaDishCalc, computeRlaDish } from "@/lib/rla-dish-calc";
import { normalizeRlaNozzleCalc, computeRlaNozzle, NOZZLE_FORMULA_CITATION, TABLE_UG45_CITATION, UG16_B4_CITATION } from "@/lib/rla-nozzle-calc";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "@/lib/reviewed-by";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  FRONT_LOGO_BOX_PORTRAIT,
  REPORT_TYPE_TITLE,
  equipmentHeadingFor,
  buildFrontPageInfoRows,
  type FrontPageInfoReport,
} from "@/lib/report-frontpage";
import { displayWeldType, formatWithUnit } from "@/lib/dpt-units";
import {
  vutmRowsFromReport,
  vutmMinOfSpots,
  vutmWallLossPct,
  vutmWallLossDisplay,
  utmFormatMm,
  type VesselOrientation,
} from "@/lib/vutm-rows";
import {
  HARDNESS_MEASUREMENT_COLUMNS,
  hardnessColumnAverage,
  hardnessInstrumentType,
  hardnessUnit,
  type HardnessFormState,
} from "@/lib/hardness-form";
import {
  parseThicknessTablesConfig,
  DEFAULT_TABLE_ID,
  type ThicknessTableConfig,
} from "@/lib/thickness-tables";
import { fmtMeasurement } from "@/lib/measurement-utils";
import { TABLE, fitBox, ptToTwip, ptToPx, DOCX } from "@/lib/hardness-layout";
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
  textWidthPt,
  wrapLinesPt,
  imageFormat,
  par,
  pageBreak,
  spacer,
  keepWhole,
  textParCell,
  FONT_FAMILY,
  NO_BORDER,
  noBorders,
} from "@/lib/word/docx-kit";

// ═══ Page geometry — the PDF's portrait A4 (the app's only download
//     orientation), the same numbers generatePipelineReportPdf uses ═══
const PAGE_MARGIN = 28;                       // PDF MARGIN
const PAGE_W = 595.28;                        // A4 portrait width (pt)
const PAGE_H = 841.89;                        // A4 portrait height (pt)
const PAGE_MAX_Y = PAGE_H - 62;               // content stops above the footer
const HEADER_BAND_H = FRONT_LOGO_BOX_PORTRAIT.h; // 75 pt logo band
const PAGE_HEADER_GAP_BELOW = 10;
// contentTopY — what the PDF's drawPageHeader returns on every page
const CONTENT_TOP = PAGE_MARGIN + HEADER_BAND_H + PAGE_HEADER_GAP_BELOW; // 113

// ═══ Type scale (the Word export spec) ═══
// Body and table text 12.5 pt, sub-headings 14.5 pt, main section titles
// 16 pt; the front-page company / title sizes come from report-frontpage.
const FONT_MAIN = 16;
const FONT_SUB = 14.5;
const FONT_BODY = 12.5;
const LINE_H = 15.6;                          // one wrapped line ≈ 1.25 × 12.5
const halfPt = (pt: number): number => Math.round(pt * 2);

const usableWPt = PAGE_W - 2 * PAGE_MARGIN;   // 539.28 pt
const contentWTwip = DOCX.contentWTwip;

// ═══ Table palette — the PDF's clean engineering style ═══
const FILL_HEADER = "F1F4F9";
const HEADER_FG = "1F2937";
const ACCENT = "1F2937";                      // DPT_ACCENT — dark neutral slate
const CONTENT_TEXT = "2B2B2B";
const RESULT_ACCEPT_BG = "DCFCE7";
const RESULT_ACCEPT_FG = "166534";
const RESULT_REJECT_BG = "FEE2E2";
const RESULT_REJECT_FG = "991B1B";
const PHOTO_BORDER = "374151";                // TABLE_OUTER_BORDER
const AREA_BORDER = "DDDDDD";                 // certificate / drawing image areas

// UT thickness reading tables print like the PDF's portrait system columns
type PdfColumn = { key: string; header: string; width: number; group?: string };

// Column width that fits the widest clock header word ("O'clock") at the
// Word export's table font, plus generous cell padding (the renderers'
// own metric rounding can differ from fontkit's advance by a point).
const CLOCK_COL_W = Math.max(44, Math.ceil(textWidthPt("O'clock", FONT_BODY, true)) + 4 * TABLE.cellPad);

const SYSTEM_COLUMNS_PORTRAIT: PdfColumn[] = [
  // Test Point — FIRST column (renamed from "Pt No", per the client's
  // correction; same stored pointNo values, no duplicate column).
  { key: "pointNo",   header: "Test Point",         width: 40 },
  { key: "diaInch",   header: "Dia\n(inch)",  width: 38 },
  { key: "schedule",  header: "Sch.",          width: 56 },
  { key: "nominal",   header: "Nom.\nTHK.",    width: 52 },
  { key: "component", header: "Comp.\nType",   width: 46 },
  // The four clock-position readings share one merged "Readings (mm)" band.
  // The PDF portrait header rotates these labels (docx cannot rotate table
  // text through the shared kit), so the Word export uses the landscape
  // header text ("12 / O'clock" on two lines) in columns sized from the
  // real Carlito metrics of "O'clock" at the 12.5 pt table font.
  { key: "north",     header: "12\nO'clock",   width: CLOCK_COL_W, group: "Readings (mm)" },
  { key: "east",      header: "3\nO'clock",    width: CLOCK_COL_W, group: "Readings (mm)" },
  { key: "south",     header: "6\nO'clock",    width: CLOCK_COL_W, group: "Readings (mm)" },
  { key: "west",      header: "9\nO'clock",    width: CLOCK_COL_W, group: "Readings (mm)" },
  { key: "obsMin",    header: "Min.\nTHK.",    width: 40 },
  // Wall Loss (%) — the Vessel / Tank calculation reused: ((nominal −
  // observed min) / nominal) × 100 via the shared vutm helpers.
  { key: "wallLoss",  header: "Wall\nLoss (%)", width: 40 },
  { key: "findings",  header: "Findings / Comments", width: 0 },
];

const NO_DRAWINGS_REPORT_TYPES = [
  "PIPELINE_DPT", "PIPELINE_MPT", "PIPELINE_WELD_SCAN", "PIPELINE_CONDITION",
  "VESSEL_DPT", "VESSEL_MPT", "VESSEL_WELD_SCAN", "VESSEL_COMBINED",
  "TANK_DPT", "TANK_MPT", "TANK_WELD_SCAN",
];
const UT_REPORT_TYPES = ["PIPELINE_THICKNESS", "VESSEL_UTM", "TANK_UTM"];

// ═══ Local display helpers (the PDF's private helpers, mirrored) ═══
function titleCaseCaption(s: string): string {
  return s.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1));
}
function stripMmSuffix(value: string): string {
  return String(value ?? "").trim().replace(/\s*mm\s*$/i, "").trim();
}
function pdfDigitsOnly(value: string): string {
  return String(value ?? "").replace(/[^0-9]/g, "");
}
function isoDate(value: unknown): string | null {
  if (!value) return null;
  try {
    const d = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 10);
  } catch {
    return null;
  }
}

// Column widths that can never clip a header word — the PDF's
// distributeColumnWidths measured with the SAME Carlito metrics the PDF uses.
function distributeColumnWidths(
  headers: string[],
  weights: number[],
  usable: number,
  fontSize: number,
  minOverrides?: Record<number, number>,
): number[] {
  const pad = 9;
  const mins = headers.map((h, i) => {
    const words = h.split(/[\s\n]+/).filter(Boolean);
    const widest = words.length > 0
      ? Math.max(...words.map((wd) => textWidthPt(wd, fontSize, true)))
      : 0;
    return Math.min(usable, Math.max(widest + pad, minOverrides?.[i] ?? 0));
  });
  const minSum = mins.reduce((a, b) => a + b, 0);
  if (minSum >= usable) return mins.map((m) => (m / minSum) * usable);
  const wSum = weights.reduce((a, b) => a + b, 0);
  const slack = usable - minSum;
  return mins.map((m, i) => m + (slack * weights[i]) / wSum);
}

// The PDF's calcColumnWidths: fixed widths + the zero-width columns share
// the remainder (floor 40 pt — the shared validator rescales any overflow).
function calcColumnWidths(columns: PdfColumn[]): number[] {
  let fixed = 0;
  for (const c of columns) if (c.width > 0) fixed += c.width;
  const fillW = usableWPt - fixed;
  return columns.map((c) => (c.width > 0 ? c.width : Math.max(40, fillW)));
}

// ToC typography — main sections 13 pt bold, subsections 12.5 pt regular
// (the PDF's TOC_MAIN_PT / TOC_SUB_PT, at the Word export's body scale).
const FONT_TOC_MAIN = 13;
const FONT_TOC_SUB = 12.5;

// Front-page / condition-grid cell — bordered label (bold) or value cell
// with a vertically centred paragraph (the PDF's #888 info-grid cells).
function frontCellSpec(text: string, bold: boolean, wTwip: number): CellSpec {
  return {
    wTwip,
    children: [par(
      [{ text: text ?? "", bold: bold || undefined, sizeHalfPt: halfPt(FONT_BODY), color: "000000" }],
      { lineTwip: ptToTwip(LINE_H) },
    )],
  };
}

// The DPT redesigned 9-column results table — widths from the PDF's
// distributeColumnWidths, the Result cell keeps its Accept / Reject tint.
function dptResultsTableBlock(
  rows: Array<{ serialNo: number | string; part: string; weld: string; dim: string; joints: string; indType: string; size: string; obs: string; res?: string }>,
): TableBlock {
  const headers = ["Sl.\nNo.", "Part\nDetails", "Type of\nWeld", "Weld\nDimension\n(mm)", "No. of\nJoints", "Type of\nIndication", "Size of\nIndication\n(mm)", "Observation", "Result"];
  const rejectedW = Math.max(textWidthPt("Rejected", FONT_BODY, true), textWidthPt("Accepted", FONT_BODY, true)) + 12;
  const widths = distributeColumnWidths(headers, [26, 88, 55, 60, 44, 62, 62, 128, 46], usableWPt, FONT_BODY, { [headers.length - 1]: rejectedW });
  const resIdx = headers.length - 1;
  const rowsData = rows.map((r) => {
    const res = r.res === "Accepted" || r.res === "Rejected" ? r.res : "—";
    const styles: Array<{ fill?: string; fg?: string } | undefined> = headers.map((_, i) => {
      if (i !== resIdx) return undefined;
      if (res === "Accepted") return { fill: RESULT_ACCEPT_BG, fg: RESULT_ACCEPT_FG };
      if (res === "Rejected") return { fill: RESULT_REJECT_BG, fg: RESULT_REJECT_FG };
      return undefined;
    });
    return {
      cells: [String(r.serialNo), r.part || "—", r.weld || "—", r.dim || "—", r.joints || "—", r.indType || "—", r.size || "—", r.obs || "—", res],
      boldCols: [resIdx],
      styles,
    };
  });
  const aligns: Align[] = headers.map((_, i) => (i === 0 || i === resIdx ? "center" : "left"));
  return dataTable(headers, widths, rowsData, { align: aligns, minRowH: 22 });
}

// ═══ Image loading — the shared embeddable-image pipeline + header parse ═══
async function loadDocImage(filePath: string): Promise<DocImage | null> {
  const buf = await loadEmbeddableImage(filePath);
  if (!buf) return null;
  const fmt = imageFormat(buf);
  if (!fmt) return null;
  const dims = imageSize(buf, null as never);
  if (!dims || dims.w <= 0 || dims.h <= 0) return null;
  return { buf, fmt, w: dims.w, h: dims.h };
}
async function loadRasterPage(png: Buffer): Promise<DocImage | null> {
  const fmt = imageFormat(png);
  if (!fmt) return null;
  const dims = imageSize(png, null as never);
  if (!dims || dims.w <= 0 || dims.h <= 0) return null;
  return { buf: png, fmt, w: dims.w, h: dims.h };
}

// ═══ ToC entry model — the PDF's TocEntry + the ECT Word generator's
//     two-pass measurement ═══
type TocRec = { num: string; title: string; indent: boolean; page: number; landmark: string | null };
type TocRow = { num: string; title: string; indent: boolean; page: number };

function measureTocPages(docx: Buffer, entries: TocRec[]): Map<string, number> {
  const out = new Map<string, number>();
  let dir: string | null = null;
  try {
    dir = mkdtempSync(join(tmpdir(), "pipeline-word-toc-"));
    const docxPath = join(dir, "measure.docx");
    const pdfPath = join(dir, "measure.pdf");
    writeFileSync(docxPath, docx);
    const r = spawnSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", dir, docxPath], { timeout: 90_000 });
    if (r.status !== 0 || !existsSync(pdfPath)) return out;
    const text = spawnSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (text.status !== 0) return out;
    const pages = (text.stdout as string).split("\f");
    // scan only the pages AFTER the ToC — every heading also appears as a
    // ToC row, which would otherwise match its own entry. The first body
    // page is the page right after the ToC page.
    const tocIdx = pages.findIndex((p) => p.includes("TABLE OF CONTENTS"));
    const bodyStart = tocIdx >= 0 ? Math.min(tocIdx + 1, pages.length) : 0;
    for (const e of entries) {
      if (!e.landmark) continue;
      for (let i = bodyStart; i < pages.length; i++) {
        if (pages[i].includes(e.landmark)) { out.set(e.num, i + 1); break; }
      }
    }
  } catch {
    // no renderer available — ToC prints without page numbers
  } finally {
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
  return out;
}

// ═══ Reusable layout blocks (the PDF's geometry, Word units) ═══

// two-column label/value table — the PDF's kvRow model (label fill #f1f4f9,
// bold labels, wrapped values, 22 pt minimum rows)
function twoColTable(rows: Array<[string, string]>, labelWPt = usableWPt * 0.38): TableBlock {
  const labelW = ptToTwip(labelWPt);
  const valueW = contentWTwip - labelW;
  const rowsSpec = rows.map(([l, v]) => {
    const lines = Math.max(
      wrapLinesPt(l, labelWPt - 2 * TABLE.cellPad, FONT_BODY, true).length,
      wrapLinesPt(v, usableWPt - labelWPt - 2 * TABLE.cellPad, FONT_BODY).length,
    );
    const h = Math.max(TABLE.minRowH, lines * LINE_H + 2 * TABLE.cellPad);
    return {
      exactHeightTwip: ptToTwip(h),
      cells: [
        textParCell(l, { wTwip: labelW, fill: FILL_HEADER, bold: true, sizeHalfPt: halfPt(FONT_BODY) }, ptToTwip(LINE_H)),
        textParCell(v, { wTwip: valueW, sizeHalfPt: halfPt(FONT_BODY) }, ptToTwip(LINE_H)),
      ],
    };
  });
  return { kind: "table", colWidths: [labelW, valueW], rows: keepWhole(rowsSpec), borders: "grid" };
}

// generic data table with a light-blue header row; per-cell styling
// (the Accept / Reject result-cell colouring) and per-column alignment
function dataTable(
  headers: string[],
  widthsPt: number[],
  rowsData: Array<{ cells: string[]; boldCols?: number[]; styles?: Array<{ fill?: string; fg?: string } | undefined> }>,
  opts: { align?: Align[]; minRowH?: number } = {},
): TableBlock {
  const widths = widthsPt.map(ptToTwip);
  widths[widths.length - 1] += contentWTwip - widths.reduce((a, b) => a + b, 0);
  const headLines = headers.map((h, c) => wrapLinesPt(h, widthsPt[c] - 2 * TABLE.cellPad, FONT_BODY, true).length);
  const headH = Math.max(26, Math.max(...headLines) * LINE_H + 10);
  const rows: RowSpec[] = [{
    header: true,
    exactHeightTwip: ptToTwip(headH),
    cells: headers.map((h, c) => textParCell(h, {
      wTwip: widths[c], fill: FILL_HEADER, bold: true, align: "center",
      sizeHalfPt: halfPt(FONT_BODY),
    }, ptToTwip(LINE_H))),
  }];
  for (const r of rowsData) {
    const boldCols = r.boldCols ?? [];
    const lines = Math.max(...r.cells.map((cell, c) =>
      wrapLinesPt(cell, widthsPt[c] - 2 * TABLE.cellPad, FONT_BODY, boldCols.includes(c)).length));
    const h = Math.max(opts.minRowH ?? 26, lines * LINE_H + 8);
    rows.push({
      exactHeightTwip: ptToTwip(h),
      cells: r.cells.map((cell, c) => {
        const st = r.styles?.[c];
        const spec: CellSpec = {
          wTwip: widths[c],
          children: [par(
            [{
              text: cell,
              bold: boldCols.includes(c) || undefined,
              sizeHalfPt: halfPt(FONT_BODY),
              color: st?.fg ? st.fg.replace("#", "").toUpperCase() : "000000",
            }],
            { align: opts.align?.[c], lineTwip: ptToTwip(LINE_H) },
          )],
        };
        if (st?.fill && st.fill.toUpperCase() !== "#FFFFFF") spec.fill = st.fill.replace("#", "").toUpperCase();
        return spec;
      }),
    });
  }
  return { kind: "table", colWidths: widths, rows: keepWhole(rows), borders: "grid" };
}

// a bordered full-width image area of exact height (drawing pages,
// certificate image zones, the front-page photo box); when the image is
// missing a grey message prints inside the area (the PDF's placeholder)
function imageArea(img: DocImage | null, areaHPt: number, borderHex = AREA_BORDER, fitPadPt = 12, placeholderText?: string): TableBlock {
  return {
    kind: "table",
    colWidths: [contentWTwip],
    borders: "grid",
    rows: [{
      exactHeightTwip: ptToTwip(areaHPt),
      cells: [{
        wTwip: contentWTwip,
        borderHex,
        children: img
          ? [{ kind: "image", img, maxWPt: usableWPt - fitPadPt, maxHPt: areaHPt - fitPadPt, align: "center" } as ImageBlock]
          : [placeholderText
            ? par([{ text: placeholderText, sizeHalfPt: halfPt(FONT_BODY), color: "999999" }], { align: "center", lineTwip: ptToTwip(LINE_H) })
            : { kind: "par", runs: [{ text: "" }] }],
      }],
    }],
  };
}

// a bordered single-cell text box (the condition-assessment multi-line
// fields) — natural height, rich text inside
function textBox(children: (ParBlock | ImageBlock)[], borderHex = "BBBBBB"): TableBlock {
  return {
    kind: "table",
    colWidths: [contentWTwip],
    borders: "grid",
    rows: [{ cells: [{ wTwip: contentWTwip, borderHex, children }] }],
  };
}

// rich text ("RT1:" run model) → Word blocks: one paragraph per RT1
// paragraph, list markers with a hanging indent, per-paragraph alignment,
// bold / italic / underline / colour / highlight / size preserved
function richToBlocks(text: string, defaultJustify: boolean): Block[] {
  const out: Block[] = [];
  const segs = parseRt1(text);
  if (!segs || segs.length === 0) {
    const plain = String(text ?? "").replace(/\r\n/g, "\n");
    for (const line of plain.split("\n")) {
      out.push(par(
        [{ text: line, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }],
        { align: defaultJustify ? "both" : "left", lineTwip: ptToTwip(LINE_H + 1), afterTwip: ptToTwip(3) },
      ));
    }
    return out;
  }
  type RPara = { segs: PdfRtSeg[]; align: Align; lb?: "ul" | "ol" };
  const paras: RPara[] = [];
  let curSegs: PdfRtSeg[] = [];
  let curHasJ = false;
  let curJ: boolean | "center" | "right" | undefined;
  let curLb: "ul" | "ol" | undefined;
  const flush = () => {
    const align: Align = curJ === true ? "both"
      : curJ === "center" ? "center"
      : curJ === "right" ? "right"
      : defaultJustify ? "both" : "left";
    paras.push({ segs: curSegs, align, lb: curLb });
    curSegs = [];
    curHasJ = false;
    curJ = undefined;
    curLb = undefined;
  };
  for (const seg of segs) {
    if (seg.j === true) { curHasJ = true; curJ = true; }
    else if (seg.j === false) { if (!curHasJ || curJ === true) { curHasJ = true; curJ = false; } }
    else if (seg.j === "center") { if (!curHasJ || curJ === false) { curHasJ = true; curJ = "center"; } }
    else if (seg.j === "right") { if (!curHasJ || curJ === false) { curHasJ = true; curJ = "right"; } }
    if (!curLb && seg.lb) curLb = seg.lb;
    const parts = (seg.t ?? "").split("\n");
    parts.forEach((part, pi) => {
      if (pi > 0) flush();
      if (part) curSegs.push({ ...seg, t: part });
    });
  }
  flush();
  let olCounter = 0;
  for (const p of paras) {
    const isList = p.lb === "ul" || p.lb === "ol";
    if (p.lb === "ol") olCounter += 1;
    else if (p.lb === "ul") olCounter = 0;
    const runs: RunSpec[] = [];
    if (isList) runs.push({ text: p.lb === "ul" ? "• " : `${olCounter}. `, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT });
    for (const seg of p.segs) {
      const size = seg.s && seg.s > 0 ? Math.max(15, Math.round(halfPt(FONT_BODY) * seg.s)) : halfPt(FONT_BODY);
      runs.push({
        text: seg.t ?? "",
        bold: seg.b, italics: seg.i, underline: seg.u,
        color: seg.c ? seg.c.replace("#", "").toUpperCase() : CONTENT_TEXT,
        highlight: seg.h, sizeHalfPt: size,
      });
    }
    out.push(par(runs, {
      align: p.align,
      lineTwip: ptToTwip(LINE_H + 1),
      afterTwip: ptToTwip(3),
      ...(isList ? { indentLeftTwip: ptToTwip(18), indentHangingTwip: ptToTwip(18) } : {}),
    }));
  }
  return out;
}

// ═══ Entry point ═══
export async function generatePipelineReportWord(
  reportId: string,
  tocData?: Array<{ num: string; title: string; indent: boolean; page: number }>,
): Promise<Buffer> {
  // ── Data loading — the SAME relations the PDF download route loads ──
  const meta = await db.pipelineInspection.findUnique({ where: { id: reportId }, select: { reportType: true } });
  if (!meta) throw new Error(`Pipeline report not found: ${reportId}`);
  const t = String(meta.reportType ?? "PIPELINE_THICKNESS");
  const usesMeasurements = t === "PIPELINE_THICKNESS";
  const usesDptObservations =
    t === "PIPELINE_DPT" || t === "VESSEL_DPT" || t === "PIPELINE_MPT" ||
    t === "PIPELINE_VISUAL" || t === "PIPELINE_CONDITION" || t === "RLE";
  const usesVisualObservations = t === "PIPELINE_VISUAL" || t === "PIPELINE_CONDITION";

  const include: {
    client: unknown; plant: unknown; inspector: unknown; approver: unknown;
    reportPhotos: unknown; certificates: unknown; drawingLinks: unknown;
    measurements?: unknown; dptObservations?: unknown; visualObservations?: unknown;
  } = {
    client: { select: { id: true, name: true, logoPath: true, contactName: true, contactPhone: true, contactEmail: true, address: true } },
    plant: { select: { id: true, name: true, location: true, address: true } },
    inspector: { select: { id: true, name: true, email: true } },
    approver: { select: { id: true, name: true, email: true } },
    reportPhotos: { orderBy: { sortOrder: "asc" } },
    certificates: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    drawingLinks: {
      include: {
        drawing: {
          include: {
            client: { select: { id: true, name: true } },
            plant: { select: { id: true, name: true } },
            revisions: { orderBy: { createdAt: "desc" } },
          },
        },
      },
    },
  };
  if (usesMeasurements) {
    include.measurements = { orderBy: { sortOrder: "asc" } };
  }
  if (usesDptObservations) include.dptObservations = { orderBy: { sortOrder: "asc" } };
  if (usesVisualObservations) include.visualObservations = { orderBy: { sortOrder: "asc" } };

  const report = await db.pipelineInspection.findUnique({
    where: { id: reportId },
    include: include as never,
  });
  if (!report) throw new Error(`Pipeline report not found: ${reportId}`);
  const rep = report as unknown as PipelineInspection & {
    client: { id: string; name: string; logoPath: string | null; contactName: string | null; contactPhone: string | null; contactEmail: string | null; address: string | null };
    plant: { id: string; name: string | null; location: string | null; address: string | null };
    inspector: { id: string; name: string; email: string };
    approver: { id: string; name: string; email: string } | null;
    reportPhotos: ReportPhoto[];
    certificates: Array<{ id: string; category: string; title: string; caption: string | null; fileName: string; filePath: string; fileExtension: string; mimeType: string; sortOrder: number }>;
    measurements?: ThicknessMeasurement[];
    dptObservations?: DptObservation[];
    visualObservations?: VisualInspectionObservation[];
    drawingLinks?: Array<{
      drawingRevisionId: string | null;
      caption?: string | null;
      drawing: {
        id: string; title: string; drawingNumber: string; drawingType: string;
        client?: { name: string } | null;
        plant?: { name: string } | null;
        revisions: Array<{ id: string; revisionNumber: string; isActive: boolean; fileName: string; filePath: string; fileExtension: string; mimeType: string }>;
      };
    }>;
  };

  const reportType = t;
  const titleText = REPORT_TYPE_TITLE[reportType] ?? REPORT_TYPE_TITLE.PIPELINE_THICKNESS;
  const equipmentHeading = equipmentHeadingFor(reportType);

  // Linked drawings resolved exactly like the PDF route does.
  const linkedDrawings: LinkedDrawing[] = [];
  for (const link of rep.drawingLinks ?? []) {
    const drawing = link.drawing;
    const activeRev = link.drawingRevisionId
      ? drawing.revisions.find((r) => r.id === link.drawingRevisionId)
      : drawing.revisions.find((r) => r.isActive) ?? drawing.revisions[0];
    if (activeRev) {
      linkedDrawings.push({
        id: drawing.id,
        title: drawing.title,
        drawingNumber: drawing.drawingNumber,
        drawingType: drawing.drawingType,
        revisionNumber: activeRev.revisionNumber,
        fileName: activeRev.fileName,
        filePath: activeRev.filePath,
        fileExtension: activeRev.fileExtension,
        mimeType: activeRev.mimeType,
        clientName: drawing.client?.name,
        plantName: drawing.plant?.name,
        caption: link.caption ?? null,
      });
    }
  }

  const measurements = rep.measurements ?? [];
  const dptObservations = rep.dptObservations ?? [];
  const visualObservations = rep.visualObservations ?? [];
  // Exclude PRIMARY photos from the gallery — they show on the front page.
  const allPhotos = (rep.reportPhotos ?? []).filter((p) => p.category !== "PRIMARY");
  const certificates = rep.certificates ?? [];

  // ── Header logos — the shared resolution chain (uploaded logo → name map
  // ── Fixed RLA logos (RLE): every RLA report prints the SAME two
  // predefined assets (rla-logos.ts is the single source of truth) —
  // TQ Cert – A TATA Enterprise LEFT, TÜV INDIA RIGHT. The ArunTech
  // service logo, the client logoPath upload and any client-name mapping
  // can never override them, regardless of the selected client or saved
  // report data. ──
  const isRleWordLogos = reportType === "RLE";
  const serviceLogo = await (async (): Promise<DocImage | null> => {
    if (isRleWordLogos) {
      const p = rlaCompanyLogoPath();
      return p ? loadDocImage(p) : null;
    }
    const p = findServiceLogo();
    return p ? loadDocImage(p) : null;
  })();
  let clientLogoPath = isRleWordLogos
    ? rlaClientLogoPath()
    : (rep.client.logoPath ?? null);
  if (!isRleWordLogos && (!clientLogoPath || !existsSync(clientLogoPath))) {
    const mapped = resolveClientLogo(rep.client.name);
    clientLogoPath = mapped ? join(CLIENT_LOGO_DIR, mapped) : null;
    if (clientLogoPath && !existsSync(clientLogoPath)) clientLogoPath = null;
  }
  const clientLogo = clientLogoPath ? await loadDocImage(clientLogoPath) : null;

  // ── ToC registration — the PDF's tocMainEntry / tocSubEntry counters ──
  let tocMainCount = 0;
  const tocSubCounts = new Map<number, number>();
  const collected: TocRec[] = [];
  const tocMainEntry = (title: string, landmark?: string | null): number => {
    tocMainCount += 1;
    collected.push({ num: String(tocMainCount), title, indent: false, page: 0, landmark: landmark === undefined ? `${tocMainCount}. ${title}` : landmark });
    return tocMainCount;
  };
  const tocSubEntry = (mainNum: number, title: string, landmark?: string | null): string => {
    const sub = (tocSubCounts.get(mainNum) ?? 0) + 1;
    tocSubCounts.set(mainNum, sub);
    const num = `${mainNum}.${sub}`;
    collected.push({ num, title, indent: true, page: 0, landmark: landmark === undefined ? `${num} ${title}` : landmark });
    return num;
  };
  // A test-type branch registers its main section lazily (at its first
  // subsection) — exactly the PDF's makeTocBranch.
  const makeTocBranch = (title: string) => {
    let mainNum: number | null = null;
    const main = (): number => {
      if (mainNum === null) mainNum = tocMainEntry(title);
      return mainNum;
    };
    return { main, sub: (subTitle: string, landmark?: string | null) => tocSubEntry(main(), subTitle, landmark) };
  };
  // THIRD-level ToC entry — children of a subsection (RLA report: the
  // inspection methods inside "3.6 Site Observation"). Same ToC row style
  // as subsections; the full dotted number keeps the hierarchy readable.
  const tocSubSubCounts = new Map<string, number>();
  const tocSubSubEntry = (parentNum: string, title: string): string => {
    const k = (tocSubSubCounts.get(parentNum) ?? 0) + 1;
    tocSubSubCounts.set(parentNum, k);
    const num = `${parentNum}.${k}`;
    collected.push({ num, title, indent: true, page: 0, landmark: `${num} ${title}` });
    return num;
  };
  interface TocBranchLike {
    main: () => number | string;
    sub: (title: string, landmark?: string | null) => string;
  }
  const rleHeadingText = (num: number | string, title: string): string =>
    typeof num === "number" ? `${num}. ${title}` : `${num} ${title}`;
  // A branch whose MAIN number is a pre-allocated third-level number
  // ("3.6.2") — the RLA inspection methods render as children of
  // "3.6 Site Observation"; their own children number as body-only
  // fourth-level numbers ("3.6.2.1") and stay out of the index.
  const makeTocSubBranch = (parentNum: string, title: string): TocBranchLike => {
    const num = tocSubSubEntry(parentNum, title);
    let child = 0;
    return { main: () => num, sub: (subTitle: string) => `${num}.${++child}` };
  };
  // RLA (RLE) restructure state — "3. Remnant Life Calculation" allocates
  // 3.1–3.6 in print order; the Site Observation sub number parents the
  // method branches allocated later.
  let rleRemnantBranch: ReturnType<typeof makeTocBranch> | null = null;
  let rleSiteSubNum = "";
  const rleMethodBranch = (title: string): TocBranchLike | null =>
    rleSiteSubNum ? makeTocSubBranch(rleSiteSubNum, title) : null;
  // The FIRST RLE drawing page carries this heading (set by the Remnant
  // Life body before renderLinkedDrawingWordPages runs).
  let rleDrawingSectionHeading: string | null = null;

  // ═══ PAGE 1 — FRONT PAGE (General Information) ═══
  const front: Block[] = [];
  const body: Block[] = [];

  const fmtDMY = (d: string | Date | null | undefined): string => {
    if (!d) return "—";
    try {
      const dt = typeof d === "string" ? new Date(d) : d;
      if (Number.isNaN(dt.getTime())) return String(d);
      return `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")}/${dt.getFullYear()}`;
    } catch { return String(d); }
  };

  const hasPrimaryPhoto = Boolean(rep.primaryPhotoPath) && existsSync(String(rep.primaryPhotoPath));
  // RLE first page (client request): ONLY the header band, the two editable
  // rich caption lines, the equipment photo and the footer — NO client/
  // report details table and NO sign-off block.
  const isRleWord = reportType === "RLE";
  const clientDetails = [
    rep.client.contactName, rep.client.contactPhone, rep.client.contactEmail, rep.client.address,
  ].map((s) => String(s ?? "").trim()).filter(Boolean).join("  ·  ");
  const infoRows = buildFrontPageInfoRows(
    { ...(rep as unknown as Record<string, unknown>), clientDetails } as unknown as FrontPageInfoReport,
    { includeEmptyRows: !hasPrimaryPhoto },
  );

  const frontCellPar = (text: string, bold: boolean): ParBlock => par(
    [{ text, bold, sizeHalfPt: halfPt(FONT_BODY), color: "000000" }],
    { lineTwip: ptToTwip(LINE_H) },
  );
  // Row heights mirror the PDF's measured rows (22 pt minimum, wrapped
  // values grow the row).
  const infoRowH = (label: string, value: string, labelWPt: number, valueWPt: number): number => {
    const lines = Math.max(
      wrapLinesPt(label, labelWPt - 2 * TABLE.cellPad, FONT_BODY, true).length,
      wrapLinesPt(value, valueWPt - 2 * TABLE.cellPad, FONT_BODY).length,
    );
    return Math.max(22, lines * LINE_H + 2 * TABLE.cellPad);
  };

  if (isRleWord) {
    // RLA first page (client layout correction): TWO bordered rich-text
    // title boxes (Box 1 Equipment Name, Box 2 Equipment Description /
    // Title) sit directly ABOVE the reference diagram — they share the
    // diagram container's exact width, are horizontally centred, carry
    // centre-aligned text and grow in height with the entered text (no
    // overflow — the text wraps inside the borders). The diagram sits in a
    // FIXED standard container (Portrait / Landscape selected in the
    // editor; ≈A4 aspect ratio; aspect-fit — never stretched or cropped).
    // The Reviewed By / Approved By sign-off (Name, Designation, Date,
    // Signature) is RESTORED below the diagram, above the footer. The
    // three-column spacer rows centre the narrow (portrait) content.
    const rleWordCaps: string[] = [];
    try {
      const rawJson = (rep as any).rleSiteObservation;
      if (typeof rawJson === "string" && rawJson.trim() !== "") {
        const raw = JSON.parse(rawJson);
        rleWordCaps.push(String(raw?.frontCaption1 ?? ""));
        rleWordCaps.push(String(raw?.frontCaption2 ?? ""));
      }
    } catch { /* malformed blob → no captions */ }
    const wantPortrait = String((rep as any).rleFrontImageLayout ?? "") === "PORTRAIT";
    const contWPt = wantPortrait ? Math.min(280, usableWPt) : usableWPt;
    const contHPt = wantPortrait ? 380 : Math.min(Math.round(usableWPt / 1.414), 330);
    const contWTw = ptToTwip(contWPt);
    const sideWTw = Math.max(0, Math.floor((contentWTwip - contWTw) / 2));
    const emptySideCell = (): CellSpec => ({
      wTwip: sideWTw,
      children: [par([{ text: "" }], { lineTwip: ptToTwip(LINE_H) })],
    });
    // RT1 → centred paragraphs (the shared renderer rules: bold / italic /
    // underline / colour / highlight / size).
    const rleCapParBlocks = (capVal: string): ParBlock[] => {
      const segs = parseRt1(capVal);
      const out: ParBlock[] = [];
      if (!segs || segs.length === 0) return out;
      let curRuns: Array<{ text: string; bold?: boolean; italics?: boolean; underline?: boolean; color?: string; highlight?: string; sizeHalfPt: number }> = [];
      const flushRuns = () => {
        if (!curRuns.length) return;
        out.push(par(curRuns, { align: "center", lineTwip: ptToTwip(LINE_H), afterTwip: ptToTwip(2) }));
        curRuns = [];
      };
      for (const seg of segs) {
        const size = seg.s && seg.s > 0 ? Math.max(14, Math.round(halfPt(FONT_BODY) * seg.s)) : halfPt(FONT_BODY);
        const chunks = (seg.t ?? "").split("\n");
        chunks.forEach((chunk, ci) => {
          curRuns.push({
            text: chunk,
            bold: seg.b, italics: seg.i, underline: seg.u,
            color: seg.c ? seg.c.replace("#", "").toUpperCase() : CONTENT_TEXT,
            highlight: seg.h, sizeHalfPt: size,
          });
          if (ci < chunks.length - 1) flushRuns();
        });
      }
      flushRuns();
      return out;
    };
    // Box 1 + Box 2 — bordered, container width, centred, height-adaptive.
    for (const capVal of rleWordCaps) {
      const kids = rleCapParBlocks(capVal);
      front.push({
        kind: "table",
        colWidths: [sideWTw, contWTw, sideWTw],
        borders: "none",
        rows: [{
          cantSplit: true,
          cells: [
            emptySideCell(),
            {
              wTwip: contWTw,
              borderHex: "999999",
              children: kids.length ? kids : [par([{ text: "" }], { lineTwip: ptToTwip(LINE_H) })],
            },
            emptySideCell(),
          ],
        }],
      } as TableBlock);
      front.push(spacer(3));
    }
    front.push(spacer(2));
    // The reference diagram inside its fixed standard container — centred,
    // aspect-fit (never stretched or cropped), or the same quiet
    // placeholder the PDF cover shows before the first upload.
    const rleFrontImg = hasPrimaryPhoto ? await loadDocImage(String(rep.primaryPhotoPath)) : null;
    const rleImgKids: (ParBlock | ImageBlock)[] = rleFrontImg
      ? [{ kind: "image", img: rleFrontImg, maxWPt: contWPt - 16, maxHPt: contHPt - 16, align: "center" } as ImageBlock]
      : [par(
          [{ text: "Equipment image will appear here \u2014 upload a primary inspection photo from the editor.", sizeHalfPt: halfPt(FONT_BODY), color: "999999" }],
          { align: "center", lineTwip: ptToTwip(LINE_H) },
        )];
    front.push({
      kind: "table",
      colWidths: [sideWTw, contWTw, sideWTw],
      borders: "none",
      rows: [{
        exactHeightTwip: ptToTwip(contHPt),
        cantSplit: true,
        cells: [
          emptySideCell(),
          { wTwip: contWTw, borderHex: "999999", children: rleImgKids },
          emptySideCell(),
        ],
      }],
    } as TableBlock);
    front.push(spacer(6));
    // Restored sign-off — Reviewed By | Approved By with Name, Designation,
    // Date and a Signature strip, the same bordered style as the reports
    // that never dropped it.
    const rleSignWTw = ptToTwip(Math.floor(usableWPt / 2));
    const rleSignCell = (label: string, name: string, designation: string, dateVal: string): CellSpec => ({
      wTwip: rleSignWTw,
      children: [
        par([{ text: label, bold: true, sizeHalfPt: halfPt(FONT_BODY), color: "000000" }], { lineTwip: ptToTwip(LINE_H) }),
        par([{ text: "", sizeHalfPt: halfPt(FONT_BODY) }], { lineTwip: ptToTwip(28) }),
        par([{ text: "Signature", sizeHalfPt: halfPt(8), color: "888888" }], { lineTwip: ptToTwip(10) }),
        par([{ text: name, bold: true, sizeHalfPt: halfPt(FONT_BODY), color: "000000" }], { lineTwip: ptToTwip(LINE_H) }),
        par([{ text: designation || "\u2014", sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }], { lineTwip: ptToTwip(LINE_H) }),
        par([{ text: `Date: ${dateVal}`, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }], { lineTwip: ptToTwip(LINE_H) }),
      ],
    });
    front.push({
      kind: "table",
      colWidths: [rleSignWTw, rleSignWTw],
      borders: "grid",
      rows: [{
        cantSplit: true,
        exactHeightTwip: ptToTwip(96),
        cells: [
          rleSignCell(
            "Reviewed By",
            String((rep as any).secondReviewedByName || REVIEWED_BY_NAME),
            String((rep as any).secondReviewedByDesignation || REVIEWED_BY_DESIGNATION),
            (rep as any).secondReviewedAt ? isoDate((rep as any).secondReviewedAt) ?? "\u2014" : "\u2014",
          ),
          rleSignCell(
            "Approved By",
            String((rep as any).approvedByName ?? rep.approver?.name ?? "\u2014"),
            String((rep as any).approvedByDesignation ?? ""),
            rep.approvedAt ? isoDate(rep.approvedAt) ?? "\u2014" : "\u2014",
          ),
        ],
      }],
    } as TableBlock);
  } else if (!hasPrimaryPhoto) {
    // Case 2 — NO primary photograph: the two-column Label | Value table.
    // The PDF grows every row evenly toward the band height (capped at
    // 44 pt); the same distribution is applied here.
    const tvLabelW = 150;
    const tvValueW = usableWPt - tvLabelW;
    const gapAbove = 10;
    const gapBelow = 14;
    const signOffBlockH = 92;
    const bottomSignOffY = PAGE_H - 62 - signOffBlockH - 6;
    const maxRowY = bottomSignOffY - 12;
    const bandTop = CONTENT_TOP + gapAbove;
    const bandH = Math.max(0, maxRowY - gapBelow - bandTop);
    const measured = infoRows.map(([label, rawValue]) => {
      const valStr = String(rawValue ?? "").trim() === "" ? "—" : String(rawValue);
      return { label, valStr, naturalH: infoRowH(label, valStr, tvLabelW, tvValueW) };
    });
    const naturalTotal = measured.reduce((acc, m) => acc + m.naturalH, 0);
    const ROW_H_CAP = 44;
    const minNatural = measured.length ? Math.min(...measured.map((m) => m.naturalH)) : 0;
    const grow = measured.length && bandH > naturalTotal
      ? Math.max(0, Math.min(ROW_H_CAP - minNatural, Math.floor((bandH - naturalTotal) / measured.length)))
      : 0;
    const labelW = ptToTwip(tvLabelW);
    const valueW = contentWTwip - labelW;
    const rowsSpec: RowSpec[] = measured.map((m) => {
      const rowH = Math.max(m.naturalH, Math.min(ROW_H_CAP, m.naturalH + grow));
      return {
        exactHeightTwip: ptToTwip(rowH),
        cells: [
          frontCellSpec(m.label, true, labelW),
          frontCellSpec(m.valStr, false, valueW),
        ],
      };
    });
    front.push({ kind: "table", colWidths: [labelW, valueW], rows: rowsSpec, borders: "grid" });
  } else {
    // Case 1 — photograph present: the compact FOUR-column
    // Label | Value | Label | Value grid.
    const fwLabelW = 120;
    const fwValueW = (usableWPt - 2 * fwLabelW) / 2;
    const labelW = ptToTwip(fwLabelW);
    const valueW = ptToTwip(fwValueW);
    const rowsSpec: RowSpec[] = [];
    for (let i = 0; i < infoRows.length; i += 2) {
      const left = infoRows[i];
      const right = infoRows[i + 1] ?? ["", "—"];
      const lv = String(left[1] ?? "").trim() === "" ? "—" : String(left[1]);
      const rv = String(right[1] ?? "").trim() === "" ? "—" : String(right[1]);
      const h = Math.max(
        infoRowH(String(left[0] ?? ""), lv, fwLabelW, fwValueW),
        infoRowH(String(right[0] ?? ""), rv, fwLabelW, fwValueW),
        22,
      );
      rowsSpec.push({
        exactHeightTwip: ptToTwip(h),
        cells: [
          frontCellSpec(String(left[0] ?? ""), true, labelW),
          frontCellSpec(lv, false, valueW),
          frontCellSpec(String(right[0] ?? ""), true, labelW),
          frontCellSpec(rv, false, valueW),
        ],
      });
    }
    front.push({ kind: "table", colWidths: [labelW, valueW, labelW, valueW], rows: rowsSpec, borders: "grid" });
  }

  // ── PRIMARY INSPECTION PHOTO — caption strip + photograph in ONE
  //    combined bordered box, right below the details grid ──
  const primaryPhotoCaption = ((rep.reportPhotos ?? []) as Array<Record<string, unknown>>)
    .find((p) => p.category === "PRIMARY")
    ?.caption;
  const primaryUserCaption = String(primaryPhotoCaption ?? "").trim();
  const primaryCapText =
    primaryUserCaption && primaryUserCaption !== "Primary inspection photo"
      ? titleCaseCaption(primaryUserCaption)
      : "";
  // (RLE draws its own fixed-container diagram + title boxes above — the
  // shared primary-photo block below applies to every other report type.)
  if (hasPrimaryPhoto && !isRleWord) {
    const primaryBuf = await loadDocImage(String(rep.primaryPhotoPath));
    if (primaryBuf) {
      const boxHPt = 300;
      const capStripH = primaryCapText ? 18 : 0;
      const kids: (ParBlock | ImageBlock)[] = [];
      if (primaryCapText) {
        kids.push(par(
          [{ text: primaryCapText, bold: true, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }],
          { align: "center", lineTwip: ptToTwip(LINE_H), keepNext: true },
        ));
      }
      kids.push({
        kind: "image", img: primaryBuf,
        maxWPt: usableWPt - 16, maxHPt: boxHPt - capStripH - 12, align: "center",
      } as ImageBlock);
      front.push({
        kind: "table",
        colWidths: [contentWTwip],
        borders: "grid",
        rows: [{
          exactHeightTwip: ptToTwip(boxHPt),
          cells: [{ wTwip: contentWTwip, borderHex: PHOTO_BORDER, children: kids }],
        }],
      } as TableBlock);
      front.push(spacer(4));
    }
  }

  // ── SIGN-OFF — Inspected By | Reviewed By | Approved By ──
  // RLE: the sign-off block is REMOVED from the first page (client request).
  if (!isRleWord) {
  const signW = usableWPt / 3;
  const signBlocks = [
    {
      label: "Inspected By",
      name: rep.inspectorName ?? "—",
      designation: rep.inspectorDesignation ?? "",
      dateVal: rep.inspectedByDate ? isoDate(rep.inspectedByDate) ?? "—" : isoDate(rep.inspectionDate) ?? "—",
    },
    {
      label: "Reviewed By",
      name: rep.secondReviewedByName || REVIEWED_BY_NAME,
      designation: rep.secondReviewedByDesignation || REVIEWED_BY_DESIGNATION,
      dateVal: rep.secondReviewedAt ? isoDate(rep.secondReviewedAt) ?? "—" : "—",
    },
    {
      label: "Approved By",
      name: rep.approvedByName ?? rep.approver?.name ?? "—",
      designation: rep.approvedByDesignation ?? "",
      dateVal: rep.approvedAt ? isoDate(rep.approvedAt) ?? "—" : "—",
    },
  ];
  front.push(spacer(8));
  front.push(par(
    [{ text: "Sign-Off", bold: true, sizeHalfPt: halfPt(FONT_BODY) }],
    { lineTwip: ptToTwip(LINE_H), afterTwip: ptToTwip(4), keepNext: true },
  ));
  front.push({
    kind: "table",
    colWidths: [ptToTwip(signW), ptToTwip(signW), ptToTwip(signW)],
    borders: "grid",
    rows: [{
      exactHeightTwip: ptToTwip(64),
      cells: signBlocks.map((b) => ({
        wTwip: ptToTwip(signW),
        borderHex: "999999",
        children: [
          par([{ text: b.label, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }], { lineTwip: ptToTwip(LINE_H) }),
          par([{ text: b.name, bold: true, sizeHalfPt: halfPt(FONT_BODY) }], { lineTwip: ptToTwip(LINE_H) }),
          par([{ text: b.designation || "—", sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }], { lineTwip: ptToTwip(LINE_H) }),
          par([{ text: `Date: ${b.dateVal}`, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }], { lineTwip: ptToTwip(LINE_H) }),
        ],
      })),
    }],
  } as TableBlock);
  }

  // ToC entry 1 — General Information (the front page just built).
  // RLA (client correction): General Information is REMOVED from the
  // Table of Contents entirely — the numbering starts at the findings.
  if (reportType !== "RLE") {
    collected.push({ num: "1", title: "General Information", indent: false, page: 1, landmark: null });
    tocMainCount = 1;
  }

  // ═══ BODY — findings sections (drawn only when they contain text, the
  //     PDF's rule), registered under ONE lazy "Inspection Details" branch ═══
  let inspectionDetailsMain: number | null = null;
  const detailsMain = (): number => {
    if (inspectionDetailsMain === null) inspectionDetailsMain = tocMainEntry("Inspection Details");
    return inspectionDetailsMain;
  };
  const drawHeadingAndBody = (
    headingText: string,
    bodyText: string | null | undefined,
    registerNum: () => string,
  ): void => {
    const text = String(bodyText ?? "").trim();
    if (!text) return;
    const sectionNum = registerNum();
    body.push(par(
      [{ text: `${sectionNum} ${headingText}`, bold: true, sizeHalfPt: halfPt(FONT_SUB), color: "000000" }],
      { lineTwip: ptToTwip(FONT_SUB + 2), afterTwip: ptToTwip(8), keepNext: true },
    ));
    for (const b of richToBlocks(text, true)) body.push(b);
    body.push(spacer(6));
  };

  // RLA EXCLUSION (client correction): the four descriptive sections are
  // REMOVED from the RLA report completely (editor, PDF, Word, Table of
  // Contents and numbering). The RLA findings print under "Inspection
  // Details" as 3.1 Result and Conclusion and 3.2 Observation and Summary
  // ONLY (see the RLE chapter below). Every other report family keeps
  // these sections untouched.
  if (reportType !== "RLE") {
  drawHeadingAndBody("Inspection Description", rep.inspectionDescription,
    () => tocSubEntry(detailsMain(), "Inspection Description"));
  drawHeadingAndBody("Summary Of Site Observations", rep.siteObservationSummary,
    () => tocSubEntry(detailsMain(), "Summary Of Site Observations"));
  drawHeadingAndBody("Results", rep.results,
    () => tocSubEntry(detailsMain(), "Results"));
  drawHeadingAndBody("Conclusion", rep.conclusion,
    () => tocSubEntry(detailsMain(), "Conclusion"));
  } // end reportType !== "RLE" — descriptive sections excluded from RLA

  // ═══ ENGINEERING DRAWINGS — one page per drawing (one page per raster
  //     page for uploaded PDFs); DPT / MPT / Weld Scan / Condition reports
  //     carry no drawings, exactly like the PDF ═══
  const includeDrawings = !NO_DRAWINGS_REPORT_TYPES.includes(reportType as never);
  const isUtDrawings = UT_REPORT_TYPES.includes(reportType);
  // RLA (RLE): the linked drawings print inside "3.2 Equipment Drawing"
  // (renderRleRemnantLife below) — the generic position is skipped for that
  // report type; the SAME renderer is reused there.
  const renderLinkedDrawingWordPages = async (): Promise<void> => {
  if (linkedDrawings.length > 0) {
    let drawingsRegistered = false;
    const registerDrawingsToc = (): void => {
      if (reportType === "RLE") return; // the ToC entry is the "3.2 Equipment Drawing" branch sub
      if (!drawingsRegistered) {
        drawingsRegistered = true;
        tocMainEntry(isUtDrawings ? "UT Drawings" : "Engineering Drawings");
      }
    };
    let drawingSeq = 0;
    let utSectionHeadingPending = isUtDrawings;
    const drawingHeadBlock = (drawing: LinkedDrawing, seq: number, withSection: boolean): void => {
      if (withSection) {
        body.push(par(
          [{ text: rleDrawingSectionHeading ?? "UT Drawings", bold: true, sizeHalfPt: halfPt(FONT_SUB), color: "000000" }],
          { lineTwip: ptToTwip(FONT_SUB + 2), afterTwip: ptToTwip(6), keepNext: true },
        ));
      }
      if (isUtDrawings) {
        body.push(par(
          [{ text: `Drawing ${seq}`, bold: true, sizeHalfPt: halfPt(FONT_BODY) }],
          { align: "center", lineTwip: ptToTwip(LINE_H), afterTwip: ptToTwip(2), keepNext: true },
        ));
        const cap = (drawing.caption ?? "").trim();
        if (cap) {
          body.push(par(
            [{ text: cap, sizeHalfPt: halfPt(10) }],
            { align: "center", lineTwip: ptToTwip(13), afterTwip: ptToTwip(2), keepNext: true },
          ));
        }
      } else {
        const cap = (drawing.caption ?? "").trim();
        const heading = cap ? `Drawing ${seq} – ${cap}` : `Drawing ${seq}`;
        body.push(par(
          [{ text: heading, bold: true, sizeHalfPt: halfPt(FONT_BODY) }],
          { align: "center", lineTwip: ptToTwip(LINE_H), afterTwip: ptToTwip(4), keepNext: true },
        ));
      }
    };
    const drawingPlaceholder = (message: string, drawing: LinkedDrawing, seq: number, withSection: boolean): void => {
      drawingHeadBlock(drawing, seq, withSection);
      body.push(textBox([
        par([{ text: message, sizeHalfPt: halfPt(FONT_BODY), color: "999999" }], { align: "center", lineTwip: ptToTwip(LINE_H + 1) }),
      ], "CCCCCC"));
    };
    for (const drawing of linkedDrawings) {
      drawingSeq += 1;
      const withSection = utSectionHeadingPending || rleDrawingSectionHeading !== null;
      utSectionHeadingPending = false;
      rleDrawingSectionHeading = null;
      body.push(pageBreak());
      registerDrawingsToc();
      const filePath = resolveStoredFile(drawing.filePath);
      const ext = (drawing.fileExtension || "").toLowerCase();
      if (!filePath) {
        drawingPlaceholder(`[File missing on disk: ${drawing.fileName}]\nThe drawing file could not be found.`, drawing, drawingSeq, withSection);
        continue;
      }
      if (ext === ".pdf") {
        const pageBuffers = await rasterizePdfPages(filePath);
        if (pageBuffers.length === 0) {
          drawingPlaceholder(`[Could not rasterize PDF: ${drawing.fileName}]`, drawing, drawingSeq, withSection);
          continue;
        }
        for (let p = 0; p < pageBuffers.length; p++) {
          if (p > 0) body.push(pageBreak());
          const img = await loadRasterPage(pageBuffers[p]);
          drawingHeadBlock(drawing, drawingSeq, withSection && p === 0);
          body.push(imageArea(img, PAGE_MAX_Y - CONTENT_TOP - 108));
        }
      } else if ([".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff"].includes(ext)) {
        const img = await loadDocImage(filePath);
        if (!img) {
          drawingPlaceholder(`[Could not read image: ${drawing.fileName}]`, drawing, drawingSeq, withSection);
          continue;
        }
        drawingHeadBlock(drawing, drawingSeq, withSection);
        body.push(imageArea(img, PAGE_MAX_Y - CONTENT_TOP - 108));
      } else {
        drawingPlaceholder(
          `[${ext.toUpperCase()} File: ${drawing.fileName}]\nPreview is not available for native CAD formats. The original file is preserved on disk and can be downloaded separately.`,
          drawing, drawingSeq, withSection,
        );
      }
    }
    // After the drawings the body always starts on a fresh page (the PDF's
    // "y = 0" page-full sentinel).
    body.push(pageBreak());
    }
  };
  if (includeDrawings && reportType !== "RLE" && linkedDrawings.length > 0) {
    await renderLinkedDrawingWordPages();
  }

  // ═══ BODY CONTENT — type-specific (the PDF's per-type branches) ═══
  const subHeadingPar = (text: string): ParBlock => par(
    [{ text, bold: true, sizeHalfPt: halfPt(FONT_SUB), color: ACCENT }],
    { lineTwip: ptToTwip(FONT_SUB + 2), afterTwip: ptToTwip(6), keepNext: true },
  );
  const mainHeadingPar = (text: string): ParBlock => par(
    [{ text, bold: true, sizeHalfPt: halfPt(FONT_MAIN), color: ACCENT }],
    { lineTwip: ptToTwip(FONT_MAIN + 2), afterTwip: ptToTwip(6), keepNext: true },
  );
  const emptyPar = (): ParBlock => ({ kind: "par", runs: [{ text: "" }] });
  let currentBranch: TocBranchLike | null = null;

  if (reportType === "PIPELINE_THICKNESS") {
    // ─── MULTI-TABLE MEASUREMENT RENDERER WITH AUTOMATIC INDEX NUMBERING ───
    const tables: ThicknessTableConfig[] = parseThicknessTablesConfig(
      (rep as unknown as { thicknessTablesConfig?: string | null }).thicknessTablesConfig ?? null,
    );
    const customCols = ((): Array<{ id: string; name: string; unit: string }> => {
      try {
        const cc = JSON.parse(rep.customColumns || "[]");
        if (Array.isArray(cc)) return cc;
      } catch {}
      return [];
    })();
    const allCols: PdfColumn[] = [
      ...SYSTEM_COLUMNS_PORTRAIT,
      ...customCols.map((cc) => ({
        key: `custom_${cc.id}`,
        header: cc.name + (cc.unit ? `\n(${cc.unit})` : ""),
        width: 40,
      })),
    ];
    const colWidthsPt = calcColumnWidths(allCols);
    const groupIdxStart = 5; // north..west share the "Readings (mm)" band

    const getCustomColumnValue = (m: ThicknessMeasurement, colId: string): string => {
      try {
        const vals = JSON.parse(m.customColumnValues || "{}");
        return String(vals[colId] ?? "");
      } catch { return ""; }
    };
    const measurementCells = (m: ThicknessMeasurement): string[] => {
      const out: string[] = [];
      for (const c of allCols) {
        let text = "";
        switch (c.key) {
          case "diaInch": text = pipeDiaDisplay(m.pipeSizeInch); break;
          case "schedule": text = m.pipeSchedule; break;
          case "nominal": text = m.nominalThicknessMm !== null ? m.nominalThicknessMm.toFixed(2) : "—"; break;
          case "component": text = m.componentTypeCode; break;
          case "pointNo": text = m.pointNo; break;
          case "north": text = fmtMeasurement(m.northMm, m.northStatus); break;
          case "east": text = fmtMeasurement(m.eastMm, m.eastStatus); break;
          case "south": text = fmtMeasurement(m.southMm, m.southStatus); break;
          case "west": text = fmtMeasurement(m.westMm, m.westStatus); break;
          case "obsMin": text = m.observedMinimumMm !== null ? m.observedMinimumMm.toFixed(2) : "—"; break;
          // Wall Loss (%) — the Vessel / Tank calculation reused:
          // ((nominal − observed min) / nominal) × 100, one decimal at most.
          case "wallLoss": text = vutmWallLossDisplay(vutmWallLossPct(
            m.nominalThicknessMm === null ? null : String(m.nominalThicknessMm),
            m.observedMinimumMm === null ? null : String(m.observedMinimumMm),
          )); break;
          case "findings": text = m.findingsComments ?? ""; break;
          default:
            if (c.key.startsWith("custom_")) text = getCustomColumnValue(m, c.key.replace("custom_", ""));
            break;
        }
        out.push(text);
      }
      return out;
    };

    const thicknessTableBlock = (rowsData: string[][]): TableBlock => {
      const widths = colWidthsPt.map(ptToTwip);
      const groupCellW = colWidthsPt.slice(groupIdxStart, groupIdxStart + 4).reduce((a, b) => a + b, 0);
      // Header structure: row A carries the non-group column labels (they
      // vertical-merge across both header rows) plus the "Readings (mm)"
      // group band over the four reading columns; row B continues the merged
      // labels and shows the individual reading-column labels.
      const nonGroupBefore = allCols.slice(0, groupIdxStart);
      const nonGroupAfter = allCols.slice(groupIdxStart + 4);
      const groupCols = allCols.slice(groupIdxStart, groupIdxStart + 4);
      const labelLines = (h: string, w: number): number =>
        h.split("\n").reduce((n, seg) => Math.max(n, wrapLinesPt(seg, w - 2 * TABLE.cellPad, FONT_BODY, true).length), 1);
      const beforeLines = Math.max(...nonGroupBefore.map((c, i) => labelLines(c.header, colWidthsPt[i])));
      const afterLines = Math.max(...nonGroupAfter.map((c, k) => labelLines(c.header, colWidthsPt[groupIdxStart + 4 + k])));
      const rowAH = Math.max(24, Math.max(beforeLines, afterLines) * LINE_H + 10);
      const rowBH = Math.max(24, Math.max(...groupCols.map((c) => labelLines(c.header, colWidthsPt[groupIdxStart]))) * LINE_H + 10);
      const headerRows: RowSpec[] = [
        {
          header: true,
          exactHeightTwip: ptToTwip(rowAH),
          cells: [
            ...nonGroupBefore.map((c, i) =>
              textParCell(c.header, { wTwip: widths[i], fill: FILL_HEADER, bold: true, align: "center", sizeHalfPt: halfPt(FONT_BODY), verticalMerge: VerticalMergeType.RESTART }, ptToTwip(LINE_H))),
            {
              children: [par([{ text: "Readings (mm)", bold: true, sizeHalfPt: halfPt(FONT_BODY), color: HEADER_FG }], { align: "center", lineTwip: ptToTwip(LINE_H) })],
              wTwip: ptToTwip(groupCellW), fill: FILL_HEADER, columnSpan: 4,
            },
            ...nonGroupAfter.map((c, k) => {
              const i = groupIdxStart + 4 + k;
              return textParCell(c.header, { wTwip: widths[i], fill: FILL_HEADER, bold: true, align: "center", sizeHalfPt: halfPt(FONT_BODY), verticalMerge: VerticalMergeType.RESTART }, ptToTwip(LINE_H)) as CellSpec;
            }),
          ],
        },
        {
          header: true,
          exactHeightTwip: ptToTwip(rowBH),
          cells: [
            ...nonGroupBefore.map(() =>
              ({ children: [emptyPar()], verticalMerge: VerticalMergeType.CONTINUE } as CellSpec)),
            ...groupCols.map((c, k) =>
              textParCell(c.header, {
                wTwip: widths[groupIdxStart + k], fill: FILL_HEADER, bold: true, align: "center",
                sizeHalfPt: halfPt(FONT_BODY),
              }, ptToTwip(LINE_H))),
            ...nonGroupAfter.map(() =>
              ({ children: [emptyPar()], verticalMerge: VerticalMergeType.CONTINUE } as CellSpec)),
          ],
        },
      ];
      const bodyRows: RowSpec[] = rowsData.map((cells) => {
        const lines = Math.max(...cells.map((cell, c) =>
          wrapLinesPt(cell, colWidthsPt[c] - 2 * TABLE.cellPad, FONT_BODY).length));
        const h = Math.max(26, lines * LINE_H + 8);
        return {
          exactHeightTwip: ptToTwip(h),
          cells: cells.map((cell, c) => textParCell(cell, {
            wTwip: widths[c], align: allCols[c].key === "findings" ? "left" : "center",
            sizeHalfPt: halfPt(FONT_BODY),
          }, ptToTwip(LINE_H))),
        };
      });
      return { kind: "table", colWidths: widths, rows: keepWhole([...headerRows, ...bodyRows]), borders: "grid" };
    };

    const thicknessBranch = makeTocBranch("Thickness Measurement");
    currentBranch = thicknessBranch;
    const thMain = thicknessBranch.main();
    body.push(mainHeadingPar(`${thMain}. Thickness Measurement`));
    // The Index / sub-table list under the parent heading.
    for (let i = 0; i < tables.length; i++) {
      body.push(par(
        [{ text: `${thMain}.${i + 1} – ${tables[i].label}`, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }],
        { lineTwip: ptToTwip(LINE_H), afterTwip: ptToTwip(2), indentLeftTwip: ptToTwip(12) },
      ));
    }
    body.push(spacer(8));
    for (let tIdx = 0; tIdx < tables.length; tIdx++) {
      const table = tables[tIdx];
      const subNum = tocSubEntry(thMain, table.label, `${thMain}.${tIdx + 1} – ${table.label}`);
      body.push(subHeadingPar(`${subNum} – ${table.label}`));
      const tableMeasurements = measurements.filter(
        (m) => (m.tableGroup ?? DEFAULT_TABLE_ID) === table.id,
      );
      const rowsData = tableMeasurements.map((m) => measurementCells(m));
      if (rowsData.length === 0) {
        body.push({
          kind: "table",
          colWidths: colWidthsPt.map(ptToTwip),
          borders: "grid",
          rows: [{
            exactHeightTwip: ptToTwip(28),
            cells: [{
              wTwip: contentWTwip, columnSpan: colWidthsPt.length,
              children: [par(
                [{ text: `No measurement rows in ${subNum} – ${table.label}.`, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }],
                { align: "center", lineTwip: ptToTwip(LINE_H) },
              )],
            }],
          }],
        } as TableBlock);
      } else {
        body.push(thicknessTableBlock(rowsData));
      }
      if (tIdx < tables.length - 1) body.push(spacer(14));
    }
  } else if (reportType === "PIPELINE_VISUAL") {
    // ─── VISUAL OBSERVATIONS TABLE ───
    const visCols: PdfColumn[] = [
      { key: "vPtNo",        header: "Pt No",               width: 40 },
      { key: "vLocation",    header: "Location",             width: 80 },
      { key: "vPipeCond",    header: "Pipeline\nCondition",  width: 60 },
      { key: "vExtSurf",     header: "External\nSurface",    width: 60 },
      { key: "vCoatPaint",   header: "Coating /\nPaint",     width: 60 },
      { key: "vCorrosion",   header: "Corrosion",            width: 55 },
      { key: "vLeakage",     header: "Leakage",              width: 50 },
      { key: "vDamage",      header: "Damage /\nDeformation", width: 70 },
      { key: "vSupports",    header: "Supports /\nHangers",  width: 60 },
      { key: "vWeld",        header: "Weld\nJoint",          width: 55 },
      { key: "vInsulation",  header: "Insulation",           width: 55 },
      { key: "vFindings",    header: "Findings",             width: 0 },
      { key: "vRecs",        header: "Recommendations",      width: 0 },
      { key: "vComments",    header: "Inspector\nComments",  width: 0 },
    ];
    const visWidthsPt = calcColumnWidths(visCols);
    const visualBranch = makeTocBranch("Visual Inspection");
    currentBranch = visualBranch;
    const visMain = visualBranch.main();
    body.push(mainHeadingPar(`${visMain}. Visual Inspection Observations`));
    tocSubEntry(visMain, "Visual Observations Table", null);
    const rowsData = visualObservations.map((o) => [
      o.pointNo, o.location ?? "", o.pipelineCondition ?? "", o.externalSurfaceCondition ?? "",
      o.coatingPaintCondition ?? "", o.corrosionObserved ?? "", o.leakageObserved ?? "",
      o.damageOrDeformation ?? "", o.supportsHangersCondition ?? "", o.weldJointCondition ?? "",
      o.insulationCondition ?? "", o.findings ?? "", o.recommendations ?? "", o.inspectorComments ?? "",
    ].map((v) => String(v ?? "")));
    body.push(dataTable(
      visCols.map((c) => c.header),
      visWidthsPt,
      rowsData.map((cells) => ({ cells })),
      { align: visCols.map(() => "left" as Align), minRowH: 28 },
    ));
  } else if (reportType === "PIPELINE_CONDITION") {
    // ─── CONDITION ASSESSMENT FIELDS ───
    const conditionBranch = makeTocBranch("Condition Assessment");
    currentBranch = conditionBranch;
    const condMain = conditionBranch.main();
    body.push(mainHeadingPar(`${condMain}. Condition Assessment`));
    const singleLineFields: Array<[string, string]> = [
      ["Pipeline Age (years)", rep.pipelineAgeYears != null ? String(rep.pipelineAgeYears) : "—"],
      ["Service / Fluid", rep.serviceFluid ?? "—"],
      ["Operating Condition", rep.operatingCondition ?? "—"],
      ["Overall Condition Rating", rep.overallConditionRating ?? "—"],
      ["Risk / Priority Level", rep.riskPriorityLevel ?? "—"],
      ["Previous Inspection Reference", rep.previousInspectionRef ?? "—"],
    ];
    {
      const condLabelW = 180;
      const condValueW = (usableWPt - 2 * condLabelW) / 2;
      const labelW = ptToTwip(condLabelW);
      const valueW = ptToTwip(condValueW);
      const rowsSpec: RowSpec[] = [];
      for (let i = 0; i < singleLineFields.length; i += 2) {
        const left = singleLineFields[i];
        const right = singleLineFields[i + 1] ?? ["", "—"];
        const h = Math.max(
          infoRowH(left[0], left[1], condLabelW, condValueW),
          infoRowH(right[0], right[1], condLabelW, condValueW),
          22,
        );
        rowsSpec.push({
          exactHeightTwip: ptToTwip(h),
          cells: [
            frontCellSpec(left[0], true, labelW),
            frontCellSpec(left[1], false, valueW),
            frontCellSpec(right[0], true, labelW),
            frontCellSpec(right[1], false, valueW),
          ],
        });
      }
      body.push({ kind: "table", colWidths: [labelW, valueW, labelW, valueW], rows: rowsSpec, borders: "grid" });
    }
    const multiLineFields: Array<[string, string | null | undefined]> = [
      ["Corrosion Condition", rep.corrosionCondition],
      ["Damage Assessment", rep.damageAssessment],
      ["Current Inspection Findings", rep.currentInspectionFindings],
      ["Recommendations", rep.recommendations],
      ["Next Inspection Recommendation", rep.nextInspectionRecommendation],
    ];
    for (const [label, value] of multiLineFields) {
      const text = String(value ?? "").trim();
      if (!text) continue;
      body.push(par(
        [{ text: label, bold: true, sizeHalfPt: halfPt(FONT_BODY) }],
        { lineTwip: ptToTwip(LINE_H), afterTwip: ptToTwip(4), keepNext: true },
      ));
      body.push(textBox(richToBlocks(text, false).filter((b) => b.kind === "par") as ParBlock[]));
      body.push(spacer(8));
    }
  } else if (reportType === "PIPELINE_DPT") {
    // ─── DPT / DPPT REPORT BODY ───
    const pdptBranch = makeTocBranch("Dye Penetrant Testing");
    currentBranch = pdptBranch;
    const dptReport = rep as unknown as Record<string, unknown>;
    // 1. DYE PENETRANT PROCEDURE — every row shows "—" when blank
    {
      const procedureRows: Array<[string, string | null]> = [
        ["Date of Examination", dptReport.dptDateOfExamination ? isoDate(dptReport.dptDateOfExamination) : null],
        ["Testing Standard", dptReport.dptTestingStandard as string | null],
        ["Acceptance Criteria", dptReport.dptAcceptanceCriteria as string | null],
        ["Surface Preparation", dptReport.dptSurfacePreparation as string | null],
        ["Surface Temperature", formatWithUnit(dptReport.dptSurfaceTemperature as string | null, "°C")],
        ["Penetrant Type", dptReport.dptPenetrantType as string | null],
        ["Method of Pre-cleaning", dptReport.dptMethodOfPreCleaning as string | null],
        ["Drying Time After Pre-cleaning", formatWithUnit(dptReport.dptDryingTimeAfterPreCleaning as string | null, "minutes")],
        ["Method of Applying Penetrant", dptReport.dptMethodOfApplyingPenetrant as string | null],
        ["Penetrating Time", formatWithUnit(dptReport.dptPenetratingTime as string | null, "minutes")],
        ["Method of Removing Excess Penetrant", dptReport.dptMethodOfRemovingExcessPenetrant as string | null],
        ["Method of Applying Developer", dptReport.dptMethodOfApplyingDeveloper as string | null],
        ["Development Time", formatWithUnit(dptReport.dptDevelopmentTime as string | null, "minutes")],
        ["Interpretation Time", formatWithUnit(dptReport.dptInterpretationTime as string | null, "minutes")],
        ["Lighting Equipment", formatWithUnit(dptReport.dptLightingEquipment as string | null, "Lux")],
        ["Post Cleaning", dptReport.dptPostCleaning as string | null],
      ];
      const sub = pdptBranch.sub("Dye Penetrant Procedure");
      body.push(subHeadingPar(`${sub} Dye Penetrant Procedure`));
      body.push(twoColTable(procedureRows.map(([l, v]) => [l, v && String(v).trim() ? String(v).trim() : "—"])));
      body.push(spacer(8));
    }
    // 2. CONSUMABLE DETAILS — Solvent / Penetrant / Developer
    {
      const consumableRows: Array<[string, string | null, string | null]> = [
        ["Solvent", dptReport.dptSolventMake as string | null, (dptReport.dptSolventProduct as string | null) ?? (dptReport.dptSolventCleaner as string | null)],
        ["Penetrant", dptReport.dptPenetrantMake as string | null, (dptReport.dptPenetrantProduct as string | null) ?? (dptReport.dptPenetrant as string | null)],
        ["Developer", dptReport.dptDeveloperMake as string | null, (dptReport.dptDeveloperProduct as string | null) ?? (dptReport.dptDeveloper as string | null)],
      ];
      const sub = pdptBranch.sub("Consumable Details");
      body.push(subHeadingPar(`${sub} Consumable Details`));
      const widths = [usableWPt * 0.18, usableWPt * 0.30, usableWPt - usableWPt * 0.18 - usableWPt * 0.30];
      const headers = ["Consumable", "Type / Make", "Product / Description"];
      body.push(dataTable(
        headers,
        widths,
        consumableRows.map((row) => ({
          cells: row.map((v, i) => (v && String(v).trim()) ? String(v).trim() : (i === 0 ? "" : "—")),
          boldCols: [0],
        })),
        { align: ["left", "left", "left"], minRowH: 22 },
      ));
      body.push(spacer(10));
    }
    // 3. DPT INSPECTION RESULTS — the 9-column redesigned table
    {
      const sub = pdptBranch.sub("DPT Inspection Results");
      body.push(subHeadingPar(`${sub} DPT Inspection Results`));
      body.push(dptResultsTableBlock(
        (dptObservations as Array<Record<string, unknown>>).map((o, i) => ({
          serialNo: (o.serialNo as number) ?? i + 1,
          part: String(o.description ?? ""),
          weld: displayWeldType(o.weldType as string, o.customWeldType as string),
          dim: stripMmSuffix(String(o.weldDimension ?? "")),
          joints: String(o.noOfJoints ?? ""),
          indType: String(o.indicationType ?? ""),
          size: formatWithUnit(String(o.indicationSize ?? ""), "mm"),
          obs: String(o.observationResult || o.remarks || o.result || ""),
          res: String(o.resultStatus ?? ""),
        })),
      ));
    }
  } else if (reportType === "PIPELINE_MPT") {
    // ─── MPT (MAGNETIC PARTICLE TESTING) REPORT BODY ───
    const pmptBranch = makeTocBranch("Magnetic Particle Testing");
    currentBranch = pmptBranch;
    const mptReport = rep as unknown as Record<string, unknown>;
    // 1. MAGNETIC PARTICLE TESTING PARAMETERS — empty fields omitted
    {
      const mptParams: Array<[string, string | null]> = [
        ["Date of Examination", mptReport.mptDateOfExamination ? isoDate(mptReport.mptDateOfExamination) : null],
        ["Testing Standard", mptReport.mptTestingStandard as string | null],
        ["Acceptance Criteria", mptReport.mptAcceptanceCriteria as string | null],
        ["Surface Preparation", mptReport.mptSurfacePreparation as string | null],
        ["Surface Temperature", formatWithUnit(mptReport.mptSurfaceTemperature as string | null, "°C")],
        ["Type of Instrument", mptReport.mptTypeOfInstrument as string | null],
        ["Instrument Serial No.", mptReport.mptInstrumentSerialNo as string | null],
        ["Instrument / Calibration Date", mptReport.mptCalibrationDate ? isoDate(mptReport.mptCalibrationDate) : null],
        ["Type of Magnetization", mptReport.mptTypeOfMagnetization as string | null],
        ...(((mptReport.mptTypeOfInstrument as string | null) ?? "") === "" || mptReport.mptTypeOfInstrument === "Electromagnetic Yoke"
          ? [["Yoke Lifting Capacity", mptReport.mptAcYokeLiftingCapacity as string | null] as [string, string | null]]
          : []),
        ["Pole Spacing", formatWithUnit(mptReport.mptAcYokePoleSpacing as string | null, "mm")],
        ["MPT Method", mptReport.mptMethod as string | null],
        ["Type of Current", mptReport.mptTypeOfCurrent as string | null],
        ["Contrast Medium", mptReport.mptContrastMedium as string | null],
        ["Method of Pre-cleaning", mptReport.mptMethodOfPreCleaning as string | null],
        ["Method of Applying White Contrast", mptReport.mptMethodOfApplyingWhiteContrast as string | null],
        ["Magnetic Medium", mptReport.mptMagneticMedium as string | null],
        ["Method of Applying Magnetic Medium", mptReport.mptMethodOfApplyingMagneticMedium as string | null],
        ["Development Time", formatWithUnit(mptReport.mptDevelopmentTime as string | null, "minutes")],
        ["Interpretation Time", formatWithUnit(mptReport.mptInterpretationTime as string | null, "minutes")],
        ["Lighting Equipment", mptReport.mptLightingEquipment as string | null],
        ["Post Cleaning", mptReport.mptPostCleaning as string | null],
      ];
      const sub = pmptBranch.sub("Magnetic Particle Testing Parameters");
      body.push(subHeadingPar(`${sub} Magnetic Particle Testing Parameters`));
      const filled = mptParams.filter(([, v]) => v && String(v).trim());
      if (filled.length > 0) body.push(twoColTable(filled.map(([l, v]) => [l, String(v).trim()])));
      body.push(spacer(8));
    }
    // 2. CONSUMABLE DETAILS — White Contrast / Wet Magnetic Particle Ink
    {
      const sub = pmptBranch.sub("Consumable Details");
      body.push(subHeadingPar(`${sub} Consumable Details`));
      const consUsable = usableWPt;
      const consColWidths = [90, 110, Math.max(120, consUsable - 90 - 110)];
      const headers = ["Consumable", "Make", "Product / Description"];
      const consSrc = {
        WhiteContrastMake: (mptReport.mptWhiteContrastMake as string | null) ?? (mptReport.mptWhiteContrast as string | null),
        WhiteContrastProduct: mptReport.mptWhiteContrastProduct as string | null,
        InkMake: (mptReport.mptInkMake as string | null) ?? (mptReport.mptWetParticleIronInk as string | null),
        InkProduct: mptReport.mptInkProduct as string | null,
      };
      const consumableRows: Array<[string, string | null, string | null]> = [
        ["White Contrast", consSrc.WhiteContrastMake, consSrc.WhiteContrastProduct],
        ["Wet Magnetic Particle Ink / Suspension", consSrc.InkMake, consSrc.InkProduct],
      ];
      body.push(dataTable(
        headers,
        consColWidths,
        consumableRows.map((row) => ({
          cells: row.map((v, i) => (v && String(v).trim()) ? String(v).trim() : (i === 0 ? "" : "—")),
          boldCols: [0],
        })),
        { align: ["left", "left", "left"], minRowH: 22 },
      ));
      body.push(spacer(10));
    }
    // 3. MPT INSPECTION RESULTS — DPT observation infrastructure, MPT columns
    {
      const mptCustomCols = ((): Array<{ id: string; name: string; unit: string }> => {
        try {
          const cc = JSON.parse((mptReport.mptCustomColumns as string) ?? "[]");
          if (Array.isArray(cc)) return cc;
        } catch {}
        return [];
      })();
      const slColW = 40, descColW = 150, weldColW = 70, jointsColW = 55, indicationSizeColW = 65, resultColW = 55;
      const fixedW = slColW + descColW + weldColW + jointsColW + indicationSizeColW + resultColW;
      const MIN_REMARKS_W = 90;
      const MIN_CUSTOM_W = 34;
      let customColW = 60;
      if (mptCustomCols.length > 0) {
        customColW = Math.max(MIN_CUSTOM_W, Math.floor((usableWPt - fixedW - MIN_REMARKS_W) / mptCustomCols.length));
      }
      const customTotalW = mptCustomCols.length * customColW;
      const remarksW = usableWPt - fixedW - customTotalW;
      const colWidths = [slColW, descColW, weldColW, jointsColW, indicationSizeColW, resultColW,
        ...mptCustomCols.map(() => customColW), remarksW];
      const colHeaders = ["Sl.\nNo", "Description", "Weld\nType", "No. of\nJoints", "Indication\nSize\n(mm)", "Result",
        ...mptCustomCols.map((c) => c.name + (c.unit ? `\n(${c.unit})` : "")), "Remarks"];
      const sub = pmptBranch.sub("MPT Inspection Results");
      body.push(subHeadingPar(`${sub} MPT Inspection Results`));
      const resultIdx = 5;
      const rowsData = (mptReport.dptObservations as Array<Record<string, unknown>> ?? dptObservations as unknown as Array<Record<string, unknown>>).map((obs) => {
        const cells: string[] = [];
        for (let i = 0; i < colHeaders.length; i++) {
          if (i === 0) cells.push(String(obs.serialNo ?? ""));
          else if (i === 1) cells.push(String(obs.description ?? "—"));
          else if (i === 2) cells.push(String(obs.weldType ?? "—"));
          else if (i === 3) cells.push(pdfDigitsOnly(String(obs.noOfJoints ?? "")) || "—");
          else if (i === 4) cells.push(stripMmSuffix(String(obs.indicationSize ?? "")) || "—");
          else if (i === resultIdx) cells.push(String(obs.result ?? ""));
          else if (i === colHeaders.length - 1) cells.push(String(obs.remarks ?? "—"));
          else {
            const colIdx = i - 6;
            let v = "—";
            if (colIdx >= 0 && colIdx < mptCustomCols.length) {
              try {
                const vals = JSON.parse((obs.customColumnValues as string) || "{}");
                v = String(vals[mptCustomCols[colIdx].id] ?? "—");
              } catch { v = "—"; }
            }
            cells.push(v);
          }
        }
        // The Result cell keeps its pass/fail tint on every row (the PDF's
        // drawDptRow fills green unless the result is exactly "Reject").
        const styles: Array<{ fill?: string; fg?: string } | undefined> = colHeaders.map((_, i) => {
          if (i !== resultIdx) return undefined;
          return String(obs.result ?? "") === "Reject"
            ? { fill: RESULT_REJECT_BG, fg: RESULT_REJECT_FG }
            : { fill: RESULT_ACCEPT_BG, fg: RESULT_ACCEPT_FG };
        });
        return { cells, boldCols: [resultIdx], styles };
      });
      body.push(dataTable(
        colHeaders,
        colWidths,
        rowsData,
        { align: colHeaders.map((_, i) => (i === 0 || i === resultIdx ? "center" : "left") as Align), minRowH: 28 },
      ));
    }
  } else if (reportType === "PIPELINE_WELD_SCAN") {
    // ─── WELD SCAN REPORT BODY — Instrument Details, Test Probe Details,
    //     Scanning Details, Test Results ───
    const pwsBranch = makeTocBranch("Weld Scan");
    currentBranch = pwsBranch;
    const wsReport = rep as unknown as Record<string, unknown>;
    const parseRows = (json: unknown): Array<Record<string, string>> => {
      try {
        const parsed = JSON.parse(String(json ?? "[]"));
        if (Array.isArray(parsed)) return parsed as Array<Record<string, string>>;
      } catch {}
      return [];
    };
    // Multi-column data table from JSON rows (equal / ratio widths)
    const wsMultiColTable = (
      heading: string,
      headers: string[],
      rowFields: string[],
      jsonStr: unknown,
      dateFields: string[] = [],
      colRatios?: number[],
    ): void => {
      const dataRows = parseRows(jsonStr);
      if (dataRows.length === 0) return; // empty tables are skipped entirely
      const sub = pwsBranch.sub(heading);
      body.push(subHeadingPar(`${sub} ${heading}`));
      const sum = colRatios ? colRatios.reduce((a, b) => a + b, 0) : headers.length;
      const widths = colRatios
        ? colRatios.map((r) => (usableWPt / sum) * r)
        : headers.map(() => usableWPt / headers.length);
      const rowsData = dataRows.map((row, r) => ({
        cells: headers.map((_, i) => {
          let val = "";
          if (i === 0 && heading.includes("Test Results")) {
            val = String(r + 1);
          } else {
            const fieldIdx = heading.includes("Test Results") ? i - 1 : i;
            const field = rowFields[fieldIdx];
            val = String(row[field] ?? "");
            if (dateFields.includes(field) && val) val = isoDate(val) ?? val;
          }
          return val;
        }),
      }));
      body.push(dataTable(
        headers,
        widths,
        rowsData,
        { align: headers.map(() => "center" as Align), minRowH: 26 },
      ));
      body.push(spacer(6));
    };
    // 1. Instrument Details
    wsMultiColTable(
      "Instrument Details",
      ["Instrument Type", "Machine Make", "Model", "M/c Sr. No.", "Calibration Due Date"],
      ["equipmentType", "machineMake", "model", "mcSrNo", "calibrationDueDate"],
      wsReport.wsInstrumentRows,
      ["calibrationDueDate"],
    );
    // 2. Test Probe Details
    wsMultiColTable(
      "Test Probe Details",
      ["Probe Type", "Probe Angle", "Frequency", "Size", "Probe No.", "Range", "Ref dB", "Scan dB"],
      ["probeType", "probeAngle", "frequency", "size", "probeNo", "range", "referenceDb", "scanningDb"],
      wsReport.wsProbeRows,
      [],
      [1.4, 1, 1.1, 1.2, 0.9, 0.9, 0.8, 0.9],
    );
    // 3. Scanning Details — two (label | value) pairs per row
    {
      const wsCalibSpec = String(wsReport.wsScanningCalibrationBlockSpec ?? "").trim();
      const scanPairs: Array<[string, string | null]> = [
        ["Calibration Block (DAC Block)", wsReport.wsScanningCalibrationBlock as string | null],
        ["Reference Level", wsReport.wsScanningReferenceLevel as string | null],
        ["Extent of Examination", wsReport.wsScanningExtentOfExamination as string | null],
        ["Flaw Sizing Technique", wsReport.wsScanningFlawSizingTechnique as string | null],
        ["Surface Condition", wsReport.wsScanningSurfaceCondition as string | null],
        ...(wsCalibSpec ? [["Calibration Block Specification", wsCalibSpec] as [string, string | null]] : []),
        ["", null],
      ];
      const hasData = scanPairs.some(([, v]) => v && String(v).trim());
      if (hasData) {
        const sub = pwsBranch.sub("Scanning Details");
        body.push(subHeadingPar(`${sub} Scanning Details`));
        const labelW = usableWPt * 0.25;
        const valueW = (usableWPt - 2 * labelW) / 2;
        const labelTw = ptToTwip(labelW);
        const valueTw = ptToTwip(valueW);
        const rowsSpec: RowSpec[] = [];
        for (let i = 0; i < scanPairs.length; i += 2) {
          const left = scanPairs[i];
          const right = scanPairs[i + 1] ?? ["", null];
          const lv = left[1] && String(left[1]).trim() ? String(left[1]).trim() : "";
          const rv = right[1] && String(right[1]).trim() ? String(right[1]).trim() : "";
          const lines = Math.max(
            wrapLinesPt(String(left[0] ?? ""), labelW - 2 * TABLE.cellPad, FONT_BODY, true).length,
            wrapLinesPt(lv, valueW - 2 * TABLE.cellPad, FONT_BODY).length,
            wrapLinesPt(String(right[0] ?? ""), labelW - 2 * TABLE.cellPad, FONT_BODY, true).length,
            wrapLinesPt(rv, valueW - 2 * TABLE.cellPad, FONT_BODY).length,
          );
          const h = Math.max(20, lines * LINE_H + 8);
          rowsSpec.push({
            exactHeightTwip: ptToTwip(h),
            cells: [
              textParCell(String(left[0] ?? ""), { wTwip: labelTw, fill: FILL_HEADER, bold: true, sizeHalfPt: halfPt(FONT_BODY) }, ptToTwip(LINE_H)),
              textParCell(lv, { wTwip: valueTw, sizeHalfPt: halfPt(FONT_BODY) }, ptToTwip(LINE_H)),
              textParCell(String(right[0] ?? ""), { wTwip: labelTw, fill: FILL_HEADER, bold: true, sizeHalfPt: halfPt(FONT_BODY) }, ptToTwip(LINE_H)),
              textParCell(rv, { wTwip: valueTw, sizeHalfPt: halfPt(FONT_BODY) }, ptToTwip(LINE_H)),
            ],
          });
        }
        body.push({ kind: "table", colWidths: [labelTw, valueTw, labelTw, valueTw], rows: keepWhole(rowsSpec), borders: "grid" });
        body.push(spacer(4));
      }
    }
    // 4. Test Results — Probe Type column hidden when the report says so
    {
      const wsProbeTypeHidden = wsReport.wsProbeTypeHidden === true;
      const wsTrHeaders = ["Sl. No", "Description", "Identification No.", "Weld Type", "Probe Type", "Probe", "Beam Path (BP) (mm)", "Skip Distance (SD) (mm)", "Depth (mm)", "Echo Height (%)", "Length (mm)", "Observation", "Result"];
      const wsTrFields = ["description", "identificationNo", "weldType", "probeType", "probe", "bp", "sd", "depth", "echoHeight", "length", "observation", "result"];
      const wsTrRatios = [0.5, 1.05, 1.05, 0.85, 1.35, 0.75, 0.95, 1.0, 0.8, 0.95, 0.8, 1.1, 0.8];
      if (wsProbeTypeHidden) {
        wsTrHeaders.splice(4, 1);
        wsTrFields.splice(3, 1);
        wsTrRatios.splice(4, 1);
      }
      wsMultiColTable(
        "Test Results",
        wsTrHeaders,
        wsTrFields,
        wsReport.wsTestResultRows,
        [],
        wsTrRatios,
      );
    }
  } else if (reportType === "RLE") {
    // ─── RLA (REMAINING LIFE ASSESSMENT) — full Word mirror of the PDF ───
    // 3.1 Result and Conclusion · 3.2 Observation and Summary (the "2
    // Inspection Details" group is reserved; the old 2.3 Remnant Life
    // Summary bare heading was removed) · 4 Site Observation · 5 UT
    // (Probe Details REMOVED entirely) · 6 Weld Scan · 7 MPT · 8 DPT ·
    // 9 Hardness Testing · Certification (the shared certification
    // section below). Each method's photographs ride as a "Photographs"
    // subsection of its own branch — the shared gallery is skipped for RLA.
    const rleBlob = (() => {
      try {
        const rawJson = (rep as unknown as Record<string, unknown>).rleSiteObservation;
        if (typeof rawJson === "string" && rawJson.trim() !== "") {
          const raw = JSON.parse(rawJson) as Record<string, unknown>;
          return {
            internal: String(raw?.internalDescription ?? ""),
            result: String(raw?.resultConclusion ?? ""),
            obs: String(raw?.observationSummary ?? ""),
            cap1: String(raw?.frontCaption1 ?? ""),
            cap2: String(raw?.frontCaption2 ?? ""),
          };
        }
      } catch { /* malformed blob → blank sections */ }
      return { internal: "", result: "", obs: "", cap1: "", cap2: "" };
    })();

    const rleStripMm = (v: string): string => String(v ?? "").replace(/\s*mm\s*$/i, "").trim();
    const rleDigits = (v: string): string => String(v ?? "").replace(/[^0-9]/g, "");
    const rleMm = (v: string): string => {
      const t = String(v ?? "").trim();
      return t && !t.includes("mm") ? t + " mm" : t;
    };
    const rleIso = (d: unknown): string | null => {
      if (d === null || d === undefined || String(d).trim() === "") return null;
      try {
        const dt = new Date(String(d));
        return Number.isNaN(dt.getTime()) ? String(d) : dt.toISOString().slice(0, 10);
      } catch { return String(d); }
    };
    const rleResultText = (result: unknown, resultCustom: unknown): string => {
      const r = String(result ?? "");
      if (r === "Custom") return String(resultCustom ?? "").trim() || "\u2014";
      return r === "Accepted" || r === "Rejected" ? r : "\u2014";
    };
    const rleLoadPhoto = async (filePath: string): Promise<DocImage | null> => {
      try { return await loadDocImage(filePath); } catch { return null; }
    };
    const rleHeading = (text: string, main = false): void => {
      const fs = main ? FONT_MAIN : FONT_SUB;
      body.push(par(
        [{ text, bold: true, sizeHalfPt: halfPt(fs), color: "000000" }],
        { lineTwip: ptToTwip(fs + 2), afterTwip: ptToTwip(main ? 8 : 5), keepNext: true },
      ));
    };
    const rleRegister = (num: string, title: string): void => {
      collected.push({ num, title, indent: false, page: 0, landmark: num + " " + title });
    };
    const rleKvSection = (
      branch: TocBranchLike | null,
      title: string,
      rows: Array<[string, string | null]>,
      skipEmpty = false,
    ): void => {
      const num = branch ? branch.sub(title) : null;
      if (num) rleHeading(num + " " + title);
      const labelW = ptToTwip(Math.floor(rleUsableW * 0.38));
      const valueW = contentWTwip - labelW;
      const rowsSpec: RowSpec[] = [];
      for (const [label, rawVal] of rows) {
        const v = String(rawVal ?? "").trim();
        if (skipEmpty && !v) continue;
        rowsSpec.push({
          cells: [
            { wTwip: labelW, fill: "F1F4F9", children: [par([{ text: label, bold: true, sizeHalfPt: halfPt(FONT_BODY), color: "111827" }], { lineTwip: ptToTwip(LINE_H) })] },
            { wTwip: valueW, children: [par([{ text: v || "\u2014", sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }], { lineTwip: ptToTwip(LINE_H) })] },
          ],
        });
      }
      if (rowsSpec.length === 0) return;
      body.push({ kind: "table", colWidths: [labelW, valueW], rows: rowsSpec, borders: "grid" } as TableBlock);
      body.push(spacer(6));
    };
    const rleGridTable = (
      headers: string[],
      widthsPdf: number[],
      rows: Array<Array<string | string[]>>,
      opts?: { centerCols?: number[]; boldCols?: number[]; resultGuard?: boolean; fontSize?: number },
    ): void => {
      const sum = widthsPdf.reduce((a, b) => a + b, 0);
      const wTw = widthsPdf.map((w) => ptToTwip(Math.max(28, Math.floor((w / sum) * rleUsableW))));
      const fs = opts?.fontSize ?? 11;
      const headerRow = {
        // header: true → the row repeats on every continuation page
        // (tblHeader), so a split table always carries its column headers.
        header: true,
        cells: headers.map((h, i) => ({
          wTwip: wTw[i], fill: "F1F4F9",
          children: [par([{ text: h, bold: true, sizeHalfPt: halfPt(9.5), color: "111827" }], { align: "center", lineTwip: ptToTwip(11) })],
        })),
      };
      const dataRows = rows.map((cells) => ({
        cells: cells.map((c, i) => {
          let text: string | string[] = c;
          if (opts?.resultGuard && i === cells.length - 1) {
            const sv = Array.isArray(c) ? c.join(" ") : String(c ?? "");
            text = sv === "Accepted" || sv === "Rejected" ? sv : "\u2014";
          }
          const lines = Array.isArray(text) ? (text.length ? text : ["\u2014"]) : (String(text ?? "").trim() ? [String(text)] : ["\u2014"]);
          const center = opts?.centerCols?.includes(i) ?? false;
          const bold = opts?.boldCols?.includes(i) ?? false;
          return {
            wTwip: wTw[i],
            children: lines.map((ln) => par(
              [{ text: ln, bold, sizeHalfPt: halfPt(fs), color: CONTENT_TEXT }],
              { align: center ? "center" : "left", lineTwip: ptToTwip(13) },
            )),
          };
        }),
      }));
      body.push({ kind: "table", colWidths: wTw, borders: "grid", rows: [headerRow, ...dataRows] } as TableBlock);
      body.push(spacer(6));
    };
    const rleGridSection = (
      branch: TocBranchLike,
      title: string,
      headers: string[],
      widthsPdf: number[],
      rows: Array<Array<string | string[]>>,
      opts?: { centerCols?: number[]; boldCols?: number[]; resultGuard?: boolean; fontSize?: number },
    ): void => {
      const num = branch.sub(title);
      rleHeading(num + " " + title);
      rleGridTable(headers, widthsPdf, rows, opts);
    };
    const rleGallery = async (
      photos: ReportPhoto[],
      branch: TocBranchLike,
      heading: string,
    ): Promise<void> => {
      if (!photos.length) return;
      const num = branch.sub(heading);
      // RLA (client correction): no forced page break — the gallery starts
      // on the current page when the preceding section leaves room for at
      // least one complete photograph box. Rows are cantSplit, so an
      // individual photograph box is never split across pages; Word/Writer
      // paginate between complete rows and keep the 6-per-page rhythm on
      // full pages. Heading keepNext keeps the heading with its content.
      rleHeading(num + " " + heading);
      const cellW = Math.floor((rleUsableW - 12) / 2);
      const cellWTw = ptToTwip(cellW);
      const gapTw = ptToTwip(12);
      for (let i = 0; i < photos.length; i += 2) {
        const cells: CellSpec[] = [];
        for (let k = 0; k < 2; k++) {
          const ph: ReportPhoto | undefined = photos[i + k];
          if (!ph) {
            cells.push({ wTwip: cellWTw, children: [{ kind: "par", runs: [{ text: "" }] }] });
            continue;
          }
          const kids: (ParBlock | ImageBlock)[] = [
            par([{ text: "Figure " + (i + k + 1), bold: true, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }], { align: "center", lineTwip: ptToTwip(LINE_H) }),
          ];
          const cap = titleCaseCaption((ph.caption ?? "").trim());
          if (cap) kids.push(par([{ text: cap, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }], { align: "center", lineTwip: ptToTwip(LINE_H) }));
          const img = await rleLoadPhoto(ph.filePath);
          if (img) kids.push({ kind: "image", img, maxWPt: cellW - 16, maxHPt: 210, align: "center" } as ImageBlock);
          cells.push({ wTwip: cellWTw, borderHex: "D4D4D8", children: kids });
        }
        body.push({
          kind: "table",
          colWidths: [cellWTw, gapTw, cellWTw],
          borders: "none",
          rows: [{ cells: [cells[0], { wTwip: gapTw, children: [{ kind: "par", runs: [{ text: "" }] }] }, cells[1]] }],
        } as TableBlock);
        body.push(spacer(8));
      }
    };
    const rleUsableW = usableWPt;

    // ── FINDINGS — RLA numbering (client correction): "General Information"
    //    and "Inspection Details" are removed from the ToC; the findings
    //    are MAIN sections 1 and 2 (registered at their own ToC rows with
    //    real page numbers); every later branch (Site Observation, UT, …)
    //    numbers on from 3. ──
    tocMainCount += 1;
    const rleChR = tocMainCount; // main section 1
    rleRegister(String(rleChR), "Result and Conclusion");
    rleHeading(rleChR + " Result and Conclusion", true);
    for (const b of richToBlocks(rleBlob.result, true)) body.push(b);
    body.push(spacer(6));
    tocMainCount += 1;
    const rleChO = tocMainCount; // main section 2
    rleRegister(String(rleChO), "Observation and Summary");
    rleHeading(rleChO + " Observation and Summary", true);
    for (const b of richToBlocks(rleBlob.obs, true)) body.push(b);
    body.push(spacer(6));
    // (the old 2.3 Remnant Life Summary bare heading was REMOVED — no
    // placeholder headings remain)

    // ── 3.6 SITE OBSERVATION + THE INSPECTION METHODS ──
    // Wrapped so the Remnant Life body can call it at the client-required
    // position (AFTER 3.1–3.5). The method branches allocate their
    // third-level numbers (3.6.1 … 3.6.6) from the Site Observation sub
    // number in print order.
    const renderRleSiteAndMethods = async (): Promise<void> => {
    // 3.6 SITE OBSERVATION — a SUBSECTION of "3. Remnant Life Calculation"
    rleSiteSubNum = rleRemnantBranch ? rleRemnantBranch.sub("Site Observation") : "";
    rleHeading(rleSiteSubNum + " Site Observation", true);
    // 3.6.1 API VISUAL INSPECTION — groups the four existing subheadings
    // (names preserved: "Internal Inspection Description" is renamed to
    // "Internal Inspection" and the old bare "Internal Inspection"
    // duplicate section is removed, per the client's corrections).
    const rleApiNum = rleSiteSubNum ? tocSubSubEntry(rleSiteSubNum, "API Visual Inspection") : "";
    let rleApiChild = 0;
    const rleApiBranch: TocBranchLike = {
      main: () => rleApiNum,
      sub: () => `${rleApiNum}.${++rleApiChild}`,
    };
    // 3.6.1.1 External Inspection — intentionally EMPTY bordered area
    {
      const num = rleApiBranch.sub("External Inspection");
      rleHeading(num + " External Inspection");
      body.push({
        kind: "table",
        colWidths: [contentWTwip],
        borders: "grid",
        rows: [{ exactHeightTwip: ptToTwip(100), cells: [{ wTwip: contentWTwip, children: [emptyPar()] }] }],
      } as TableBlock);
      body.push(spacer(6));
    }
    // 3.6.1.2 External Inspection Photographs
    await rleGallery(allPhotos.filter((pp) => pp.category === "SITE_EXT"), rleApiBranch, "External Inspection Photographs");
    // 3.6.1.3 INTERNAL INSPECTION (renamed from "Internal Inspection
    // Description"; the old bare "Internal Inspection" duplicate section
    // was REMOVED — its number is never consumed)
    {
      const num = rleApiBranch.sub("Internal Inspection");
      rleHeading(num + " Internal Inspection");
      if (rleBlob.internal.trim() !== "") {
        for (const b of richToBlocks(rleBlob.internal, true)) body.push(b);
        body.push(spacer(4));
      }
    }
    // 3.6.1.4 Internal Inspection Photographs
    await rleGallery(allPhotos.filter((pp) => pp.category === "SITE_INT"), rleApiBranch, "Internal Inspection Photographs");

    // ── 3.6.2 UT — Probe Details (the longitudinal-wave grid) REMOVED for RLE ──
    const rleUtBranch = (rleMethodBranch("UT")) ?? makeTocBranch("UT");
    rleHeading(rleHeadingText(rleUtBranch.main(), "UT"), true);
    rleKvSection(rleUtBranch, "UT Thickness Measurement Parameters", [
      ["Date of Examination", rleIso(rep.vutmDateOfExamination)],
      ["Testing Standard", rep.vutmTestingStandard],
      ["Acceptance Criteria", rep.vutmAcceptanceCriteria],
      ["UT Procedure", rep.vutmUtProcedure],
      ["Equipment Make", rep.vutmEquipmentMake],
      ["Equipment Model", rep.vutmEquipmentModel],
      ["Equipment Serial Number", rep.vutmEquipmentSerialNo],
      ["Calibration Due Date", rleIso(rep.vutmCalibrationDueDate)],
      // RLA (RLE): the cable row is split into "Cable Type" and "Cable
      // Length" (meters) in the same order as the form. Reports saved
      // before the split fall back to the legacy combined value.
      ...(() => {
        const raw = String(rep.vutmCableLengthAndType ?? "").trim();
        const numMatch = raw.match(/\d+(?:\.\d+)?/);
        const at = numMatch?.index ?? 0;
        const legacyType = numMatch
          ? (raw.slice(0, at) + raw.slice(at + numMatch[0].length)).replace(/[,;]+/g, " ").replace(/\b(m|meter|meters|metre|metres)\b/gi, " ").replace(/\s+/g, " ").trim()
          : raw;
        const legacyLength = numMatch ? numMatch[0] : "";
        const cableType = String(rep.rleCableType ?? "").trim() || legacyType;
        const cableLength = String(rep.rleCableLength ?? "").trim() || legacyLength;
        return [
          ["Cable Type", cableType],
          ["Cable Length", cableLength ? `${cableLength} m` : ""],
        ] as Array<[string, string]>;
      })(),
      ["Type of Crystal", rep.vutmTypeOfCrystal],
      ["Calibration Block Dimension / MOC", rep.vutmCalibrationBlock],
      ["Surface Temperature", formatWithUnit(rep.vutmSurfaceTemperature, "\u00b0C")],
      ["Method", rep.vutmMethod],
      ["Couplant", rep.vutmCouplant],
      ["Surface Preparation", rep.vutmSurfacePreparation],
      ["Surface Finish", rep.vutmSurfaceFinish],
    ], false);
    {
      const utmIsVertical = rep.vesselOrientation === "VERTICAL";
      const utmRows = vutmRowsFromReport(
        rep.vutmShellRows, rep.vutmDishRows, rep.vutmNozzleRows,
        (utmIsVertical ? "VERTICAL" : "HORIZONTAL") as VesselOrientation,
      );
      const showWl = rep.vutmWallLossInReport !== false;
      const clockLabels = utmIsVertical
        ? ["North", "East", "South", "West"]
        : ["12 O'clock", "3 O'clock", "6 O'clock", "9 O'clock"];
      const clockKeys = ["c12", "c3", "c6", "c9"] as const;
      const gridRows = utmRows.map((r) => {
        const clocks = clockKeys.map((k) => {
          const arr = (r as unknown as Record<string, unknown>)[k];
          return Array.isArray(arr) ? (arr as unknown[]).map((x) => String(x ?? "").trim()).filter(Boolean) : [];
        });
        const minVal = vutmMinOfSpots(clocks[0], clocks[1], clocks[2], clocks[3]);
        const wl = vutmWallLossDisplay(vutmWallLossPct(String(r.nominalThickness ?? ""), minVal));
        const cells: Array<string | string[]> = [
          String(r.moc ?? "\u2014"),
          String(r.componentType ?? "\u2014"),
          String(r.componentId ?? "\u2014"),
          String(r.schedule ?? "\u2014"),
          rleMm(String(r.nominalThickness ?? "")),
          ...clocks,
          minVal || "\u2014",
        ];
        if (showWl) cells.push(wl);
        return cells;
      });
      rleGridSection(
        rleUtBranch,
        "UT Thickness Measurement Readings",
        ["MOC", "Comp. Type", "Comp. ID", "Sch.", "Nom. THK.", ...clockLabels, "Min. THK.", ...(showWl ? ["Wall Loss"] : [])],
        [54, 62, 64, 26, 36, 70, 70, 70, 70, 38, ...(showWl ? [34] : [])],
        gridRows,
        { centerCols: [3, 4, 5, 6, 7, 8, 9, 10], fontSize: 10 },
      );
    }
    await rleGallery(allPhotos.filter((pp) => pp.category === "UT"), rleUtBranch, "Photographs");

    // ── 3.6.3 WELD SCAN (its own Probe Details section is removed for RLE) ──
    const rleWsBranch = (rleMethodBranch("Weld Scan")) ?? makeTocBranch("Weld Scan");
    rleHeading(rleHeadingText(rleWsBranch.main(), "Weld Scan"), true);
    {
      const spec = String(rep.vwsCalibrationBlockSpec ?? "").trim();
      rleKvSection(rleWsBranch, "Weld Scan Testing Parameters", [
        ["Date of Examination", rleIso(rep.vwsDateOfExamination)],
        ["Testing Standard", rep.vwsTestingStandard],
        ["Acceptance Criteria", rep.vwsAcceptanceCriteria],
        ["UT Procedure", rep.vwsUtProcedure],
        ["Equipment Make", rep.vwsEquipmentMake],
        ["Equipment Model", rep.vwsEquipmentModel],
        ["Equipment Serial Number", rep.vwsEquipmentSerialNo],
        ["Calibration Due Date", rleIso(rep.vwsCalibrationDueDate)],
        ["Cable Length", formatWithUnit(rep.vwsCableLength, "m")],
        ["Cable Type", rep.vwsCableType],
        ["Calibration Block", rep.vwsCalibrationBlock],
        ...(spec ? [["Calibration Block Specification", spec] as [string, string | null]] : []),
        ["Calibration Block Material / MOC", rep.vwsCalibrationBlockMoc],
        ["Reference Reflector", rep.vwsReferenceReflector],
        ["Reference Level", rep.vwsReferenceLevel],
        ["Flaw Sizing Technique", rep.vwsFlawSizingTechnique],
        ["Surface Temperature", formatWithUnit(rep.vwsSurfaceTemperature, "\u00b0C")],
        ["Method", rep.vwsTestingMethod],
        ["Couplant", rep.vwsCouplant],
        ["Surface Preparation", rep.vwsSurfacePreparation],
        ["Surface Finish", rep.vwsSurfaceFinish],
        ["Extent of Scanning", rep.vwsExtentOfScanning],
      ], false);
      type VwsRow = Record<string, unknown>;
      let vwsRows: VwsRow[] = [];
      try {
        const parsed = JSON.parse(rep.vwsDetailRows ?? "[]");
        if (Array.isArray(parsed)) vwsRows = parsed as VwsRow[];
      } catch { /* malformed → empty table */ }
      rleGridSection(
        rleWsBranch,
        "Weld Scan Testing Details",
        ["Sl. No", "Component", "Plate / Weld ID", "Weld Dimension (mm)", "Probe Angle", "Probe Frequency", "Observation", "Result"],
        [30, 72, 88, 72, 55, 55, 105, 62],
        vwsRows.map((o, ri) => [
          String(ri + 1),
          String(o.component ?? "\u2014"),
          String(o.plateWeldId ?? "\u2014"),
          // Weld Dimension is entered in mm (fixed unit in the editor);
          // rleStripMm keeps legacy free-text values readable.
          rleStripMm(String(o.weldDimension ?? "")) || "\u2014",
          // Probe Angle: preset options already carry "°" — a bare number
          // (custom angle typed in the editor) is displayed with the unit.
          (/^\d+(\.\d+)?$/.test(String(o.probeAngle ?? "").trim())
            ? `${String(o.probeAngle).trim()}\u00b0`
            : String(o.probeAngle ?? "")) || "\u2014",
          formatWithUnit(String(o.probeFrequency ?? ""), "MHz") || "\u2014",
          String(o.observationResult ?? "\u2014"),
          rleResultText(o.result, o.resultCustom),
        ]),
        { centerCols: [0, 7], boldCols: [0, 7] },
      );
    }
    await rleGallery(allPhotos.filter((pp) => pp.category === "WELD_SCAN"), rleWsBranch, "Photographs");

    // ── 3.6.4 MPT (Consumable Details removed for RLE) ──
    const rleMptBranch = (rleMethodBranch("MPT")) ?? makeTocBranch("MPT");
    rleHeading(rleHeadingText(rleMptBranch.main(), "MPT"), true);
    {
      const isYoke = String(rep.mptTypeOfInstrument ?? "") === "" || String(rep.mptTypeOfInstrument ?? "") === "Electromagnetic Yoke";
      rleKvSection(rleMptBranch, "MPT Testing Parameters", [
        ["Date of Examination", rleIso(rep.mptDateOfExamination)],
        ["Testing Standard", rep.mptTestingStandard],
        ["Acceptance Criteria", rep.mptAcceptanceCriteria],
        ["Surface Preparation", rep.mptSurfacePreparation],
        ["Surface Temperature", formatWithUnit(rep.mptSurfaceTemperature, "\u00b0C")],
        ["Type of Instrument", rep.mptTypeOfInstrument],
        ["Instrument Serial No.", rep.mptInstrumentSerialNo],
        ["Instrument / Calibration Date", rleIso(rep.mptCalibrationDate)],
        ["Type of Magnetization", rep.mptTypeOfMagnetization],
        ...(isYoke ? [["Yoke Lifting Capacity", rep.mptAcYokeLiftingCapacity] as [string, string | null]] : []),
        ["Pole Spacing", formatWithUnit(rep.mptAcYokePoleSpacing, "mm")],
        ["MPT Method", rep.mptMethod],
        ["Type of Current", rep.mptTypeOfCurrent],
        ["Contrast Medium", rep.mptContrastMedium],
        ["Method of Pre-cleaning", rep.mptMethodOfPreCleaning],
        ["Method of Applying White Contrast", rep.mptMethodOfApplyingWhiteContrast],
        ["Magnetic Medium", rep.mptMagneticMedium],
        ["Method of Applying Magnetic Medium", rep.mptMethodOfApplyingMagneticMedium],
        ["Development Time", formatWithUnit(rep.mptDevelopmentTime, "minutes")],
        ["Interpretation Time", formatWithUnit(rep.mptInterpretationTime, "minutes")],
        ["Lighting Equipment", rep.mptLightingEquipment],
        ["Post Cleaning", rep.mptPostCleaning],
      ], true);
      type VmptRow = Record<string, unknown>;
      let vmptRows: VmptRow[] = [];
      try {
        const parsed = JSON.parse(rep.vmptRows ?? "[]");
        if (Array.isArray(parsed)) vmptRows = parsed as VmptRow[];
      } catch { /* malformed → empty table */ }
      rleGridSection(
        rleMptBranch,
        "MPT Testing Details",
        ["Sl. No", "Part Details", "ID", "Weld Dimension (mm)", "No. of Joints", "Size of Indication Approx. (mm)", "Observation", "Result"],
        [36, 110, 55, 80, 50, 75, 75, 58],
        vmptRows.map((o, ri) => [
          String(ri + 1),
          String(o.partDetails ?? "\u2014"),
          String(o.idNo ?? "\u2014"),
          rleStripMm(String(o.weldDimension ?? "")) || "\u2014",
          rleDigits(String(o.noOfJoints ?? "")) || "\u2014",
          rleStripMm(String(o.indicationSize ?? "")) || "\u2014",
          String(o.observationResult ?? "\u2014"),
          rleResultText(o.result, o.resultCustom),
        ]),
        { centerCols: [0, 7], boldCols: [7] },
      );
    }
    await rleGallery(allPhotos.filter((pp) => pp.category === "MPT"), rleMptBranch, "Photographs");

    // ── 3.6.5 DPT (Consumable Details removed for RLE) ──
    const rleDptBranch = (rleMethodBranch("DPT")) ?? makeTocBranch("DPT");
    rleHeading(rleHeadingText(rleDptBranch.main(), "DPT"), true);
    rleKvSection(rleDptBranch, "DPT Testing Parameters", [
      ["Date of Examination", rleIso(rep.dptDateOfExamination)],
      ["Testing Standard", rep.dptTestingStandard],
      ["Acceptance Criteria", rep.dptAcceptanceCriteria],
      ["Surface Preparation", rep.dptSurfacePreparation],
      ["Surface Temperature", formatWithUnit(rep.dptSurfaceTemperature, "\u00b0C")],
      ["Penetrant Type", rep.dptPenetrantType],
      ["Method of Pre-cleaning", rep.dptMethodOfPreCleaning],
      ["Drying Time After Pre-cleaning", formatWithUnit(rep.dptDryingTimeAfterPreCleaning, "minutes")],
      ["Method of Applying Penetrant", rep.dptMethodOfApplyingPenetrant],
      ["Penetrating Time", formatWithUnit(rep.dptPenetratingTime, "minutes")],
      ["Method of Removing Excess Penetrant", rep.dptMethodOfRemovingExcessPenetrant],
      ["Method of Applying Developer", rep.dptMethodOfApplyingDeveloper],
      ["Development Time", formatWithUnit(rep.dptDevelopmentTime, "minutes")],
      ["Interpretation Time", formatWithUnit(rep.dptInterpretationTime, "minutes")],
      ["Lighting Equipment", formatWithUnit(rep.dptLightingEquipment, "Lux")],
      ["Post Cleaning", rep.dptPostCleaning],
    ], false);
    rleGridSection(
      rleDptBranch,
      "DPT Testing Details",
      ["Sl. No.", "Part Details", "Type of Weld", "Weld Dimension (mm)", "No. of Joints", "Type of Indication", "Size of Indication (mm)", "Observation", "Result"],
      [26, 88, 55, 60, 44, 62, 62, 128, 46],
      (rep.dptObservations ?? []).map((o, i) => [
        String((o as unknown as Record<string, unknown>).serialNo ?? i + 1),
        String(o.description ?? "\u2014"),
        displayWeldType(o.weldType, o.customWeldType) || "\u2014",
        rleStripMm(String(o.weldDimension ?? "")) || "\u2014",
        String(o.noOfJoints ?? "\u2014"),
        String(o.indicationType ?? "\u2014"),
        formatWithUnit(String(o.indicationSize ?? ""), "mm") || "\u2014",
        String(o.observationResult || o.remarks || o.result || "\u2014"),
        (o as unknown as Record<string, unknown>).resultStatus === "Custom"
          ? String((o as unknown as Record<string, unknown>).resultCustom ?? o.result ?? "").trim() || "\u2014"
          : String(o.resultStatus ?? ""),
      ]),
      { centerCols: [0, 8], boldCols: [8], resultGuard: true },
    );
    await rleGallery(allPhotos.filter((pp) => pp.category === "DPT" || pp.category === "INSPECTION"), rleDptBranch, "Photographs");

    // ── 3.6.6 HARDNESS TESTING ──
    const rleHardBranch = (rleMethodBranch("Hardness Testing")) ?? makeTocBranch("Hardness Testing");
    rleHeading(rleHeadingText(rleHardBranch.main(), "Hardness Testing"), true);
    {
      let hard: {
        instrument: { makeModel: string; slNo: string; type: string; typeCustom: string };
        summary: { moc: string; acceptanceCriteria: string; acceptanceValue: string; unit: string; unitCustom: string };
        resultGroups: Array<{ id: string; slNo: string; description: string; jointNo: string; result: string; readings: Array<{ id: string; values: Record<string, string>; result: string }> }>;
      } = {
        instrument: { makeModel: "", slNo: "", type: "", typeCustom: "" },
        summary: { moc: "", acceptanceCriteria: "", acceptanceValue: "", unit: "", unitCustom: "" },
        resultGroups: [],
      };
      try {
        const rawJson = (rep as unknown as Record<string, unknown>).rleHardnessData;
        if (typeof rawJson === "string" && rawJson.trim() !== "") {
          const raw = JSON.parse(rawJson) as Record<string, unknown>;
          if (raw && (raw.instrument || raw.summary || Array.isArray(raw.resultGroups))) {
            const inst = (raw.instrument ?? {}) as Record<string, unknown>;
            const summ = (raw.summary ?? {}) as Record<string, unknown>;
            hard = {
              instrument: {
                makeModel: String(inst.makeModel ?? ""),
                slNo: String(inst.slNo ?? ""),
                type: String(inst.type ?? ""),
                typeCustom: String(inst.typeCustom ?? ""),
              },
              summary: {
                moc: String(summ.moc ?? ""),
                acceptanceCriteria: String(summ.acceptanceCriteria ?? ""),
                acceptanceValue: String(summ.acceptanceValue ?? ""),
                unit: String(summ.unit ?? ""),
                unitCustom: String(summ.unitCustom ?? ""),
              },
              resultGroups: Array.isArray(raw.resultGroups) ? raw.resultGroups as typeof hard.resultGroups : [],
            };
          }
        }
      } catch { /* malformed JSON → blank section */ }
      const hardState = hard as unknown as HardnessFormState;
      rleKvSection(rleHardBranch, "Hardness Testing Parameters", [
        ["Instrument Make & Model", hard.instrument.makeModel],
        ["Instrument Sl. No.", hard.instrument.slNo],
        ["Type of Instrument", hardnessInstrumentType(hardState)],
      ], false);
      const rleUnitStr = hardnessUnit(hardState);
      rleKvSection(rleHardBranch, "Hardness Testing Details", [
        ["MOC", hard.summary.moc],
        ["Acceptance Criteria", hard.summary.acceptanceCriteria],
        ["Value", [hard.summary.acceptanceValue, rleUnitStr].filter(Boolean).join(" ") || null],
      ], false);
      if (hard.resultGroups.length > 0) {
        const unitSuffix = rleUnitStr ? " (" + rleUnitStr + ")" : "";
        const headers = [
          "Sl.No.", "Description", "Joint No.",
          ...HARDNESS_MEASUREMENT_COLUMNS.map((c) => c.label + unitSuffix),
          "Result",
        ];
        const widthsPdf = [40, 90, 56, 57, 57, 57, 57, 57, 66];
        const gridRows: Array<Array<string | string[]>> = [];
        for (const group of hard.resultGroups) {
          const readings = group.readings.length > 0 ? group.readings : [{ id: "", values: { pm1: "", haz1: "", weld: "", haz2: "", pm2: "" }, result: "" }];
          readings.forEach((rd, ri) => {
            gridRows.push([
              ri === 0 ? String(group.slNo ?? "") : "",
              ri === 0 ? String(group.description ?? "") : "",
              ri === 0 ? String(group.jointNo ?? "") : "",
              ...HARDNESS_MEASUREMENT_COLUMNS.map((c) => String(rd.values?.[c.key] ?? "")),
              ri === 0 ? String(group.result ?? "") : "",
            ]);
          });
          gridRows.push([
            "", "Average", "",
            ...HARDNESS_MEASUREMENT_COLUMNS.map((c) => hardnessColumnAverage(group as never, c.key)),
            "",
          ]);
        }
        // The matrix prints directly beneath the details table (no third
        // ToC subsection — exactly the PDF's layout).
        rleGridTable(headers, widthsPdf, gridRows, { centerCols: [0, 2, 3, 4, 5, 6, 7, 8], boldCols: [8], fontSize: 10 });
      }
    }
    await rleGallery(allPhotos.filter((pp) => pp.category === "HARDNESS"), rleHardBranch, "Photographs");
    };

    // ── 3. REMNANT LIFE CALCULATION (client-required order) ──
    // 3.1 Shell calculation (formulas, corrosion-rate and remaining-life
    // tables — unchanged logic) → 3.2 Equipment Drawing → 3.3 Equipment
    // Technical Data (the Design Data table) → 3.4 Reference Standard →
    // 3.5 Scope of Inspection → 3.6 Site Observation + methods (3.6.1–3.6.6).
    // "4. Certification" follows afterwards.
    const renderRleRemnantLife = async (): Promise<void> => {
    // Inputs from the rlaShellCalc JSON blob (the editor's step 3); results
    // recomputed via the shared src/lib/rla-shell-calc.ts so the Word
    // document always matches the editor and the PDF. No sample values —
    // missing inputs print "—" with notes, units sit beside every value,
    // the section flows naturally across pages.
    const rlaCalcState = normalizeRlaShellCalc(
      (rep as unknown as Record<string, unknown>).rlaShellCalc,
    );
    const rl = computeRlaShell(rlaCalcState);
    // Section 3.2 — Dish End Remanent Life Calculation (same blob/total-
    // recomputation pattern as the shell: editor, PDF and Word all call the
    // identical pure function — the numbers can never disagree).
    const rlaDishState = normalizeRlaDishCalc(
      (rep as unknown as Record<string, unknown>).rlaDishCalc,
    );
    const rld = computeRlaDish(rlaDishState);
    const rlaCalcBranch = makeTocBranch("Remnant Life Calculation");
    rleRemnantBranch = rlaCalcBranch;
    rleHeading(rleHeadingText(rlaCalcBranch.main(), "Remnant Life Calculation"), true);
    const rlaShellNum = rlaCalcBranch.sub("Shell Remnant Life Calculation");
    rleHeading(`${rlaShellNum} Shell Remnant Life Calculation`);
    body.push(par(
      [{ text: "Minimum required thickness per ASME Section VIII, Division 1, UG-27(c)(1), subject to its applicability requirements. The corrosion allowance (CA) is displayed separately and is NOT added to the retirement thickness.", sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }],
      { lineTwip: ptToTwip(LINE_H) },
    ));
    body.push(spacer(4));
    const rlaVal = (v: string): string => (String(v ?? "").trim() !== "" ? String(v).trim() : "\u2014");
    const rlaNum2 = (v: number | null, dp = 2, unit = ""): string =>
      v === null || !Number.isFinite(v) ? "\u2014" : `${v.toFixed(dp)}${unit ? ` ${unit}` : ""}`;
    const rlaDmy = (iso: string): string => {
      const t = String(iso ?? "").trim();
      return /^\d{4}-\d{2}-\d{2}$/.test(t)
        ? `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`
        : t || "\u2014";
    };
    const rlaNotePar = (text: string, grey = false): void => {
      body.push(par(
        [{ text, sizeHalfPt: halfPt(FONT_BODY), color: grey ? "6B7280" : CONTENT_TEXT }],
        { lineTwip: ptToTwip(LINE_H) },
      ));
      body.push(spacer(3));
    };
    const rlaWarnPar = (text: string, red = false): void => {
      body.push(par(
        [{ text, bold: true, sizeHalfPt: halfPt(FONT_BODY), color: red ? "B91C1C" : "92400E" }],
        { lineTwip: ptToTwip(LINE_H) },
      ));
      body.push(spacer(3));
    };
    // Unnumbered block heading + the bordered label/value table (same
    // visual language as rleKvSection, without consuming ToC rows).
    const rlaKv = (title: string, rows: Array<[string, string | null]>): void => {
      rleHeading(title);
      const labelW = ptToTwip(Math.floor(rleUsableW * 0.45));
      const valueW = contentWTwip - labelW;
      const rowsSpec: RowSpec[] = rows.map(([label, rawVal]) => ({
        cells: [
          { wTwip: labelW, fill: "F1F4F9", children: [par([{ text: label, bold: true, sizeHalfPt: halfPt(FONT_BODY), color: "111827" }], { lineTwip: ptToTwip(LINE_H) })] },
          { wTwip: valueW, children: [par([{ text: String(rawVal ?? "").trim() || "\u2014", bold: rawVal === null ? false : undefined, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }], { lineTwip: ptToTwip(LINE_H) })] },
        ],
      }));
      body.push({ kind: "table", colWidths: [labelW, valueW], rows: rowsSpec, borders: "grid" } as TableBlock);
      body.push(spacer(6));
    };

    // (The Design Data table moved to "3.3 Equipment Technical Data" —
    // client-required order. Formulas, values and logic unchanged.)

    // ── B. MINIMUM REQUIRED THICKNESS – SHELL ──
    rleHeading("Minimum Required Thickness – Shell");
    rlaNotePar(
      "Formula: t_required = (P × R) / (S × E − 0.6 × P), with R = D / 2 (inside radius). Reference: ASME Section VIII, Division 1, UG-27(c)(1), subject to its applicability requirements.",
    );
    rlaKv("Design data used", [
      ["Design pressure (P)", rlaNum2(rl.P, 2, "MPa")],
      ["Inside radius (R = D / 2)", rlaNum2(rl.R, 2, "mm")],
      ["Allowable stress (S)", rlaNum2(rl.S, 2, "MPa")],
      ["Joint efficiency (E)", rlaNum2(rl.E, 2)],
    ]);
    rlaKv("Result", [
      ["Calculated minimum required shell thickness (t_required)", rlaNum2(rl.tReq, 2, "mm")],
    ]);
    if (rl.D !== null && rl.P !== null && rl.S !== null && rl.E !== null && rl.R !== null && rl.tReq !== null) {
      rlaNotePar(
        `t_required = (P × R) / (S × E − 0.6 × P) = (${rl.P.toFixed(2)} × ${rl.R.toFixed(2)}) / (${rl.S.toFixed(2)} × ${rl.E.toFixed(2)} − 0.6 × ${rl.P.toFixed(2)}) = ${rl.tReq.toFixed(2)} mm`,
      );
    }
    if (rl.tReqError) rlaWarnPar(rl.tReqError, true);

    // ── C. CORROSION RATE DETERMINATION – SHELL ──
    rleHeading("Corrosion Rate Determination – Shell");
    rlaNotePar(
      "CR = (reference thickness − current thickness) / time interval, in mm/year. The time interval is computed automatically from the two inspection dates — dates and readings are never generated.",
      true,
    );
    rleHeading("A. Long-Term Corrosion Rate (LT)");
    rlaKv("Long-Term inspection history", [
      ["Initial inspection date", rlaDmy(rlaCalcState.lt.referenceDate)],
      ["Initial measured thickness", rlaCalcState.lt.referenceThickness.trim() ? `${rlaCalcState.lt.referenceThickness.trim()} mm` : "\u2014"],
      ["Current inspection date", rlaDmy(rlaCalcState.lt.currentDate)],
      ["Current measured thickness", rlaCalcState.lt.currentThickness.trim() ? `${rlaCalcState.lt.currentThickness.trim()} mm` : "\u2014"],
      ["Time interval", rlaNum2(rl.lt.intervalYears, 2, "years")],
      ["Corrosion rate CR(LT)", rlaNum2(rl.lt.rate, 2, "mm/year")],
    ]);
    if (rl.lt.intervalYears !== null && rl.lt.rate !== null && rl.lt.rate > 0) {
      rlaNotePar(
        `CR(LT) = (initial thickness − current thickness) / time interval = (${rlaCalcState.lt.referenceThickness.trim()} − ${rlaCalcState.lt.currentThickness.trim()}) / ${rl.lt.intervalYears.toFixed(2)} years = ${rl.lt.rate.toFixed(2)} mm/year`,
      );
    }
    if (rl.lt.error) rlaWarnPar(rl.lt.error);
    if (rl.lt.warning) rlaWarnPar(rl.lt.warning);
    rleHeading("B. Short-Term Corrosion Rate (ST)");
    rlaKv("Short-Term inspection history", [
      ["Previous inspection date", rlaDmy(rlaCalcState.st.referenceDate)],
      ["Previous measured thickness", rlaCalcState.st.referenceThickness.trim() ? `${rlaCalcState.st.referenceThickness.trim()} mm` : "\u2014"],
      ["Current inspection date", rlaDmy(rlaCalcState.st.currentDate)],
      ["Current measured thickness", rlaCalcState.st.currentThickness.trim() ? `${rlaCalcState.st.currentThickness.trim()} mm` : "\u2014"],
      ["Time interval", rlaNum2(rl.st.intervalYears, 2, "years")],
      ["Corrosion rate CR(ST)", rlaNum2(rl.st.rate, 2, "mm/year")],
    ]);
    if (rl.st.intervalYears !== null && rl.st.rate !== null && rl.st.rate > 0) {
      rlaNotePar(
        `CR(ST) = (previous thickness − current thickness) / time interval = (${rlaCalcState.st.referenceThickness.trim()} − ${rlaCalcState.st.currentThickness.trim()}) / ${rl.st.intervalYears.toFixed(2)} years = ${rl.st.rate.toFixed(2)} mm/year`,
      );
    }
    if (rl.st.error) rlaWarnPar(rl.st.error);
    if (rl.st.warning) rlaWarnPar(rl.st.warning);

    // ── D. REMAINING LIFE CALCULATION – SHELL ──
    rleHeading("Remaining Life Calculation – Shell");
    rlaNotePar(
      "Remaining Life (years) = (Actual Thickness − Required Thickness) / Corrosion Rate · Half Remaining Life = Remaining Life / 2. Both corrosion rates are computed and the HIGHER numerical rate is selected automatically — zero or negative rates are flagged and never used.",
    );
    rlaKv("Remaining life calculation", [
      ["Current actual thickness", rlaNum2(rl.actual, 2, "mm")],
      ["Minimum required shell thickness", rlaNum2(rl.tReq, 2, "mm")],
      ["Selected corrosion rate", rl.selectedRate === null ? "\u2014" : rl.selectedRate === "LT" ? "Long-Term Corrosion Rate (LT)" : "Short-Term Corrosion Rate (ST)"],
      ["Corrosion rate used", rlaNum2(rl.selectedRateValue, 2, "mm/year") + (rl.selectedRateValue === null ? "" : " (the higher corrosion rate, selected automatically)")],
      ["Calculated remaining life", rlaNum2(rl.remainingLife, 2, "years")],
      ["Half remaining life", rlaNum2(rl.halfLife, 2, "years")],
    ]);
    if (rl.remainingLife !== null && rl.selectedRateValue !== null && rl.tReq !== null && !rl.atOrBelowRequired) {
      rlaNotePar(
        `Remaining Life = (actual − required) / corrosion rate = (${rl.actual?.toFixed(2)} − ${rl.tReq.toFixed(2)}) / ${rl.selectedRateValue.toFixed(2)} = ${rl.remainingLife.toFixed(2)} years`,
      );
    }
    if (rl.selectedRateError) rlaWarnPar(rl.selectedRateError);
    if (rl.lifeError) rlaWarnPar(rl.lifeError, true);

    // ── E. INSPECTION RECOMMENDATION ──
    rleHeading("Inspection Recommendation");
    rlaKv("Recommendation", [
      ["Remaining life", rlaNum2(rl.remainingLife, 2, "years")],
      ["Half remaining life", rlaNum2(rl.halfLife, 2, "years")],
      ["Inspection interval applied", rl.intervalAppliedYears === null ? "\u2014" : `${rl.intervalAppliedYears.toFixed(2)} years${rl.nextDueBasis ? ` — ${rl.nextDueBasis}` : ""}`],
      ["Next inspection due date", rl.nextDue === null ? "\u2014" : `${rl.nextDueLabel ?? rlaDmy(rl.nextDue)}${rl.nextDueSource === "manual" ? " (manually approved month)" : ""}`],
    ]);
    if (rl.nextDue === null) {
      rlaNotePar(
        "The next inspection due date is computed once the remaining life and the current inspection date of the selected rate are available — no date is assumed.",
        true,
      );
    }
    for (const w of rl.warnings) {
      rlaWarnPar(w, w.startsWith("RETIREMENT"));
    }

    // ── 3.2 DISH END REMANENT LIFE CALCULATION ──
    // A separate calculation implementation immediately after Shell: the
    // minimum required thickness comes from the SELECTED HEAD GEOMETRY's
    // own formula — the shell UG-27 value is never reused. Same automatic
    // workflow (date-driven intervals, higher-rate auto selection).
    const rlaDishNum = rlaCalcBranch.sub("Dish End Remnant Life Calculation");
    rleHeading(`${rlaDishNum} Dish End Remnant Life Calculation`);
    body.push(par(
      [{ text: `Head type: ${rld.headLabel}. Applicable formula: ${rld.headFormula} — ${rld.headClause}. The formula follows the selected geometry and is never interchanged.`, sizeHalfPt: halfPt(FONT_BODY), color: "6B7280" }],
      { lineTwip: ptToTwip(LINE_H) },
    ));
    body.push(spacer(4));

    // ── A. HEAD GEOMETRY AND DESIGN DATA – DISH END ──
    rleHeading("Head Geometry and Design Data – Dish End");
    {
      const dishRows: Array<[string, string | null]> = [
        ["Inside diameter (D)", rlaNum2(rld.D, 2, "mm")],
        ["Design pressure (P)", rlaNum2(rld.P, 2, "MPa")],
        ["Allowable stress (S)", rlaNum2(rld.S, 2, "MPa")],
        ["Joint efficiency (E)", rlaNum2(rld.E, 2)],
      ];
      if (rld.L !== null) dishRows.push(["Crown radius (L)", rlaNum2(rld.L, 2, "mm")]);
      if (rld.r !== null) dishRows.push(["Knuckle radius (r)", rlaNum2(rld.r, 2, "mm")]);
      if (rld.M !== null) dishRows.push(["Torispherical shape factor (M)", rlaNum2(rld.M, 4)]);
      if (rld.K !== null) dishRows.push(["Shape factor (K)", rlaNum2(rld.K, 4)]);
      if (rld.C !== null) dishRows.push(["Flat-head factor (C)", rlaNum2(rld.C, 4)]);
      if (rld.alphaDeg !== null) dishRows.push(["Half apex angle (α)", rlaNum2(rld.alphaDeg, 2, "°")]);
      rlaKv("Inputs used", dishRows);
    }
    if (rld.designError) rlaWarnPar(rld.designError, true);

    // ── B. MINIMUM REQUIRED THICKNESS – DISH END ──
    rleHeading("Minimum Required Thickness – Dish End");
    rlaNotePar(
      `Formula: ${rld.headFormula}. Reference: ${rld.headClause}, subject to its applicability requirements.`,
    );
    rlaKv("Result", [
      ["Calculated minimum required dish end thickness (t_required)", rlaNum2(rld.tReq, 2, "mm")],
    ]);
    if (rld.tReq !== null && rld.D !== null && rld.P !== null && rld.S !== null && rld.E !== null) {
      const geom = rld.M !== null
        ? `L = ${rld.L?.toFixed(2)} mm, r = ${rld.r?.toFixed(2)} mm, M = ${rld.M.toFixed(4)}`
        : rld.K !== null
          ? `K = ${rld.K.toFixed(4)}`
          : rld.C !== null
            ? `C = ${rld.C.toFixed(4)}`
            : rld.alphaDeg !== null
              ? `α = ${rld.alphaDeg.toFixed(2)}°, cos α = ${Math.cos((rld.alphaDeg * Math.PI) / 180).toFixed(4)}`
              : "";
      rlaNotePar(
        `Substitution with the entered design data (${geom ? `${geom}; ` : ""}D = ${rld.D.toFixed(2)} mm, P = ${rld.P.toFixed(2)} MPa, S = ${rld.S.toFixed(2)} MPa, E = ${rld.E.toFixed(2)}): t_required = ${rld.tReq.toFixed(2)} mm`,
      );
    }
    if (rld.tReqError && !rld.designError) rlaWarnPar(rld.tReqError, true);

    // ── C. CORROSION RATE DETERMINATION – DISH END ──
    rleHeading("Corrosion Rate Determination – Dish End");
    rlaNotePar(
      "CR = (reference thickness − current thickness) / time interval, in mm/year. The time interval is computed automatically from the two inspection dates — dates and readings are never generated.",
      true,
    );
    rleHeading("A. Long-Term Corrosion Rate (LT)");
    rlaKv("Long-Term Corrosion Rate (LT)", [
      ["Initial inspection date", rlaDmy(rlaDishState.lt.referenceDate)],
      ["Initial measured thickness", rlaVal(`${rlaDishState.lt.referenceThickness} mm`.replace(/^— mm$/, "—"))],
      ["Current inspection date", rlaDmy(rlaDishState.lt.currentDate)],
      ["Current measured thickness", rlaVal(`${rlaDishState.lt.currentThickness} mm`.replace(/^— mm$/, "—"))],
      ["Time interval", rld.lt.intervalYears === null ? "—" : `${rld.lt.intervalYears.toFixed(2)} years`],
      ["Corrosion rate CR(LT)", rld.lt.rate === null ? "—" : `${rld.lt.rate.toFixed(2)} mm/year`],
    ]);
    if (rld.lt.intervalYears !== null && rld.lt.rate !== null && rld.lt.rate > 0) {
      rlaNotePar(
        `CR(LT) = (initial thickness − current thickness) / time interval = (${rlaDishState.lt.referenceThickness.trim()} − ${rlaDishState.lt.currentThickness.trim()}) / ${rld.lt.intervalYears.toFixed(2)} years = ${rld.lt.rate.toFixed(2)} mm/year`,
      );
    }
    if (rld.lt.error) rlaWarnPar(rld.lt.error, false);
    if (rld.lt.warning) rlaWarnPar(rld.lt.warning, false);

    rleHeading("B. Short-Term Corrosion Rate (ST)");
    rlaKv("Short-Term Corrosion Rate (ST)", [
      ["Previous inspection date", rlaDmy(rlaDishState.st.referenceDate)],
      ["Previous measured thickness", rlaVal(`${rlaDishState.st.referenceThickness} mm`.replace(/^— mm$/, "—"))],
      ["Current inspection date", rlaDmy(rlaDishState.st.currentDate)],
      ["Current measured thickness", rlaVal(`${rlaDishState.st.currentThickness} mm`.replace(/^— mm$/, "—"))],
      ["Time interval", rld.st.intervalYears === null ? "—" : `${rld.st.intervalYears.toFixed(2)} years`],
      ["Corrosion rate CR(ST)", rld.st.rate === null ? "—" : `${rld.st.rate.toFixed(2)} mm/year`],
    ]);
    if (rld.st.intervalYears !== null && rld.st.rate !== null && rld.st.rate > 0) {
      rlaNotePar(
        `CR(ST) = (previous thickness − current thickness) / time interval = (${rlaDishState.st.referenceThickness.trim()} − ${rlaDishState.st.currentThickness.trim()}) / ${rld.st.intervalYears.toFixed(2)} years = ${rld.st.rate.toFixed(2)} mm/year`,
      );
    }
    if (rld.st.error) rlaWarnPar(rld.st.error, false);
    if (rld.st.warning) rlaWarnPar(rld.st.warning, false);

    // ── D. REMAINING LIFE CALCULATION – DISH END ──
    rleHeading("Remaining Life Calculation – Dish End");
    rlaNotePar(
      "Remaining Life (years) = (Actual Thickness − Required Thickness) / Corrosion Rate · Half Remaining Life = Remaining Life / 2. Both corrosion rates are computed and the HIGHER numerical rate is selected automatically — zero or negative rates are flagged and never used.",
    );
    rlaKv("Remaining Life Calculation – Dish End", [
      ["Current actual thickness", rlaNum2(rld.actual, 2, "mm")],
      ["Minimum required dish end thickness", rlaNum2(rld.tReq, 2, "mm")],
      ["Selected corrosion rate", rld.selectedRate === null ? "—" : rld.selectedRate === "LT" ? "Long-Term Corrosion Rate (LT)" : "Short-Term Corrosion Rate (ST)"],
      ["Corrosion rate used", rld.selectedRateValue === null ? "—" : `${rld.selectedRateValue.toFixed(2)} mm/year (the higher corrosion rate, selected automatically)`],
      ["Calculated remaining life", rlaNum2(rld.remainingLife, 2, "years")],
      ["Half remaining life", rlaNum2(rld.halfLife, 2, "years")],
    ]);
    if (rld.remainingLife !== null && rld.selectedRateValue !== null && rld.tReq !== null && !rld.atOrBelowRequired) {
      rlaNotePar(
        `Remaining Life = (actual − required) / corrosion rate = (${rld.actual?.toFixed(2)} − ${rld.tReq.toFixed(2)}) / ${rld.selectedRateValue.toFixed(2)} = ${rld.remainingLife.toFixed(2)} years`,
      );
    }
    if (rld.selectedRateError) rlaWarnPar(rld.selectedRateError, false);
    if (rld.lifeError) rlaWarnPar(rld.lifeError, true);

    // ── E. INSPECTION RECOMMENDATION – DISH END ──
    rleHeading("Inspection Recommendation – Dish End");
    rlaKv("Inspection Recommendation – Dish End", [
      ["Remaining life", rlaNum2(rld.remainingLife, 2, "years")],
      ["Half remaining life", rlaNum2(rld.halfLife, 2, "years")],
      ["Inspection interval applied", rld.intervalAppliedYears === null ? "—" : `${rld.intervalAppliedYears.toFixed(2)} years${rld.nextDueBasis ? ` — ${rld.nextDueBasis}` : ""}`],
      ["Next inspection due date", rld.nextDue === null ? "—" : `${rld.nextDueLabel ?? rlaDmy(rld.nextDue)}${rld.nextDueSource === "manual" ? " (manually approved month)" : ""}`],
    ]);
    for (const w of rld.warnings) {
      rlaWarnPar(w, w.startsWith("RETIREMENT"));
    }


    const rleNotePar = (text: string): void => {
      body.push(par(
        [{ text, sizeHalfPt: halfPt(FONT_BODY), color: "6B7280" }],
        { lineTwip: ptToTwip(LINE_H) },
      ));
      body.push(spacer(3));
    };

    // ── 3.3 NOZZLE REMANENT LIFE CALCULATION ──
    // Third Remanent Life Calculation section, immediately after Dish End
    // (client-required order; the ToC branch allocates the next sub number
    // automatically). Multiple nozzles — every entry carries its own design
    // data and its own corrosion/remaining-life blocks, computed by the SAME
    // pure function the editor and the PDF use (src/lib/rla-nozzle-calc.ts).
    const rlaNozzleState = normalizeRlaNozzleCalc(
      (rep as unknown as Record<string, unknown>).rlaNozzleCalc,
    );
    const rlaNozzleNum = rlaCalcBranch.sub("Nozzle Remnant Life Calculation");
    rleHeading(`${rlaNozzleNum} Nozzle Remnant Life Calculation`);
    rleNotePar(
      `Minimum required nozzle thickness per the reference nozzle formula — ${NOZZLE_FORMULA_CITATION}. Combined with the ` +
      `UG-16(b)(4) and Table UG-45 requirements of ASME Section VIII, Division 1, UG-45. ${UG16_B4_CITATION}. ` +
      `${TABLE_UG45_CITATION}. The final minimum required thickness already includes the corrosion allowance once and is ` +
      `used as the retirement thickness — CA is never added again downstream.`,
    );
    if (rlaNozzleState.nozzles.length === 0) {
      rleNotePar(
        "No nozzles have been added to this report — the nozzle calculation prints once nozzle entries are created in the editor.",
      );
    }
    for (const nozzleEntry of rlaNozzleState.nozzles) {
      const rln = computeRlaNozzle(nozzleEntry, rl);
      const nzTag = nozzleEntry.design.tag.trim() || "Nozzle";
      const nzLoc = nozzleEntry.design.location.trim();
      const nzSize = [nozzleEntry.design.nps ? `${nozzleEntry.design.nps}" NPS` : "", nozzleEntry.design.schedule].filter(Boolean).join(" · ");
      rleHeading(`Nozzle ${nzTag}${nzLoc ? ` — ${nzLoc}` : ""}${nzSize ? ` (${nzSize})` : ""}`);

      // ── A. NOZZLE DETAILS AND DESIGN DATA ──
      const nzMm = (v: number | null): string => (v === null ? "\u2014" : `${v.toFixed(2)} mm`);
      const nzV = (v: string): string => (v && String(v).trim() !== "" ? String(v).trim() : "\u2014");
      rlaKv(`Nozzle Details and Design Data — ${nzTag}`, [
        ["Nozzle Identification", nzV(nozzleEntry.design.tag)],
        ["Nozzle Type / Location", nzV(nozzleEntry.design.location)],
        ["Nozzle Diameter (NPS)", nzV(nozzleEntry.design.nps)],
        ["Nozzle Schedule", nzV(nozzleEntry.design.schedule)],
        ["Nozzle Outside Diameter (OD)", nzMm(rln.od)],
        ["Nozzle Nominal Thickness", nzMm(rln.tNominal)],
        ["Actual Measured Thickness", nzMm(rln.tActual)],
        ["Nozzle Inside Diameter (D)", nzMm(rln.D)],
        ["Nozzle Inside Radius (R = D / 2)", nzMm(rln.R)],
        ["Maximum Corroded Inside Diameter (Di)", nzMm(rln.Di)],
        ["Design Pressure (P)", rln.P === null ? "\u2014" : `${rln.P.toFixed(2)} MPa`],
        ["Allowable Stress (S)", rln.S === null ? "\u2014" : `${rln.S.toFixed(2)} MPa`],
        ["Weld Joint Efficiency (E)", rln.E === null ? "\u2014" : rln.E.toFixed(2)],
        ["Corrosion Allowance (CA)", nzMm(rln.CA)],
        ["Standard Wall (STD) Nominal Thickness — Table UG-45 basis", nzMm(rln.stdWall)],
        ["Shell Min. Required Thickness — External Pressure (UG-28), optional", nozzleEntry.design.externalShellThicknessMm.trim() ? `${nozzleEntry.design.externalShellThicknessMm.trim()} mm` : "\u2014"],
      ]);
      if (rln.designError) rlaWarnPar(rln.designError, false);

      // ── B. UG-16(b) AND UG-45 THICKNESS ASSESSMENT ──
      rlaKv(`UG-16(b) and UG-45 Thickness Assessment — ${nzTag}`, [
        ["1. Minimum Required Nozzle Thickness (tn) — t = P × D / (2 × (S × E + P))", nzMm(rln.tn)],
        ["2. Required Minimum Thickness — UG-16(b)(4) (2.4 mm / 3/32 in., exclusive of CA)", nzMm(rln.ug16b4)],
        ["3. Minimum Required Thickness (ta) = max(tn, UG-16(b)(4)) + CA", nzMm(rln.ta)],
        [
          "4. Minimum Required Thickness of Shell (Internal Pressure) — tb1 = max(t_shell UG-27(c)(1), UG-16(b)(4)) + CA",
          rln.tb1Available ? nzMm(rln.tb1) : "\u2014 — Shell Design Data missing",
        ],
        [
          "5. Minimum Required Thickness of Shell (External Pressure) — tb2 (UG-28) + CA",
          rln.tb2Applicable ? nzMm(rln.tb2) : "N/A",
        ],
        [
          "6. Thickness Given in Table UG-45 (+ CA) — tb3" +
            (rln.tb3Basis === "auto" ? " (auto: 0.875 × STD wall of the nozzle size, from the piping reference data)" :
             rln.tb3Basis === "override" ? " (manually entered value)" : " (not available)"),
          nzMm(rln.tb3),
        ],
        [
          "7. Determine tb = min[tb3, max(tb1, tb2)]" + (rln.tb2Applicable ? "" : " — tb2 N/A → min[tb3, tb1]"),
          nzMm(rln.tb),
        ],
        [
          "8. Final Minimum Required Thickness — UG-45 = max(ta, tb) — retirement thickness (CA already included)",
          rln.tUg45 === null ? "\u2014" : `${rln.tUg45.toFixed(2)} mm`,
        ],
      ]);
      if (rln.tn !== null && rln.tUg45 !== null) {
        rleNotePar(
          `tn = (P × D) / (2 × (S × E + P)) = (${rln.P?.toFixed(2)} × ${rln.D?.toFixed(2)}) / (2 × (${rln.S?.toFixed(2)} × ${rln.E?.toFixed(2)} + ${rln.P?.toFixed(2)})) = ${rln.tn.toFixed(2)} mm · ` +
          `ta = max(${rln.tn.toFixed(2)}, ${rln.ug16b4.toFixed(2)}) + CA = ${rln.ta?.toFixed(2)} mm · ` +
          `tb = min[tb3, max(tb1, tb2)] = ${rln.tb?.toFixed(2)} mm · ` +
          `tUG-45 = max(ta, tb) = ${rln.tUg45.toFixed(2)} mm`,
        );
      }
      if (rln.tbError) rlaWarnPar(rln.tbError, false);

      // ── C. CORROSION RATE DETERMINATION ──
      rleHeading(`Corrosion Rate Determination – Nozzle ${nzTag}`);
      rleNotePar(
        "CR = (reference thickness − current thickness) / time interval, in mm/year. The time interval is computed automatically from the two inspection dates — dates and readings are never generated.",
      );
      rlaKv(`A. Long-Term Corrosion Rate (LT) — ${nzTag}`, [
        ["Initial inspection date", rlaDmy(nozzleEntry.lt.referenceDate)],
        ["Initial measured thickness", nozzleEntry.lt.referenceThickness.trim() ? `${nozzleEntry.lt.referenceThickness.trim()} mm` : "\u2014"],
        ["Current inspection date", rlaDmy(nozzleEntry.lt.currentDate)],
        ["Current measured thickness", nozzleEntry.lt.currentThickness.trim() ? `${nozzleEntry.lt.currentThickness.trim()} mm` : "\u2014"],
        ["Time interval", rln.lt.intervalYears === null ? "\u2014" : `${rln.lt.intervalYears.toFixed(2)} years`],
        ["Corrosion rate CR(LT)", rln.lt.rate === null ? "\u2014" : `${rln.lt.rate.toFixed(2)} mm/year`],
      ]);
      if (rln.lt.intervalYears !== null && rln.lt.rate !== null && rln.lt.rate > 0) {
        rleNotePar(
          `CR(LT) = (initial thickness − current thickness) / time interval = (${nozzleEntry.lt.referenceThickness.trim()} − ${nozzleEntry.lt.currentThickness.trim()}) / ${rln.lt.intervalYears.toFixed(2)} years = ${rln.lt.rate.toFixed(2)} mm/year`,
        );
      }
      if (rln.lt.error) rlaWarnPar(rln.lt.error, false);
      if (rln.lt.warning) rlaWarnPar(rln.lt.warning, false);

      rlaKv(`B. Short-Term Corrosion Rate (ST) — ${nzTag}`, [
        ["Previous inspection date", rlaDmy(nozzleEntry.st.referenceDate)],
        ["Previous measured thickness", nozzleEntry.st.referenceThickness.trim() ? `${nozzleEntry.st.referenceThickness.trim()} mm` : "\u2014"],
        ["Current inspection date", rlaDmy(nozzleEntry.st.currentDate)],
        ["Current measured thickness", nozzleEntry.st.currentThickness.trim() ? `${nozzleEntry.st.currentThickness.trim()} mm` : "\u2014"],
        ["Time interval", rln.st.intervalYears === null ? "\u2014" : `${rln.st.intervalYears.toFixed(2)} years`],
        ["Corrosion rate CR(ST)", rln.st.rate === null ? "\u2014" : `${rln.st.rate.toFixed(2)} mm/year`],
      ]);
      if (rln.st.intervalYears !== null && rln.st.rate !== null && rln.st.rate > 0) {
        rleNotePar(
          `CR(ST) = (previous thickness − current thickness) / time interval = (${nozzleEntry.st.referenceThickness.trim()} − ${nozzleEntry.st.currentThickness.trim()}) / ${rln.st.intervalYears.toFixed(2)} years = ${rln.st.rate.toFixed(2)} mm/year`,
        );
      }
      if (rln.st.error) rlaWarnPar(rln.st.error, false);
      if (rln.st.warning) rlaWarnPar(rln.st.warning, false);

      // ── D. REMAINING LIFE CALCULATION ──
      rlaKv(`Remaining Life Calculation – Nozzle ${nzTag}`, [
        ["Current actual nozzle thickness", rln.actual === null ? "\u2014" : `${rln.actual.toFixed(2)} mm`],
        ["Final minimum required nozzle thickness (UG-45)", rln.tUg45 === null ? "\u2014" : `${rln.tUg45.toFixed(2)} mm`],
        [
          "Selected corrosion rate",
          rln.selectedRateValue === null
            ? "\u2014"
            : `${rln.selectedRate === "LT" ? "Long-Term Corrosion Rate (LT)" : "Short-Term Corrosion Rate (ST)"} — ${rln.selectedRateValue.toFixed(2)} mm/year (the higher corrosion rate, selected automatically)`,
        ],
        ["Remaining Life RL = (T_actual − T_required) / CR", rln.remainingLife === null ? "\u2014" : `${rln.remainingLife.toFixed(2)} years`],
        ["Half Remaining Life HL = RL / 2", rln.halfLife === null ? "\u2014" : `${rln.halfLife.toFixed(2)} years`],
      ]);
      if (rln.remainingLife !== null && rln.selectedRateValue !== null && rln.tUg45 !== null && !rln.atOrBelowRequired) {
        rleNotePar(
          `Remaining Life = (actual − required) / corrosion rate = (${rln.actual?.toFixed(2)} − ${rln.tUg45.toFixed(2)}) / ${rln.selectedRateValue.toFixed(2)} = ${rln.remainingLife.toFixed(2)} years`,
        );
      }
      if (rln.selectedRateError) rlaWarnPar(rln.selectedRateError, false);
      if (rln.lifeError) rlaWarnPar(rln.lifeError, true);

      // ── E. INSPECTION RECOMMENDATION ──
      rlaKv(`Inspection Recommendation – Nozzle ${nzTag}`, [
        ["Remaining life", rln.remainingLife === null ? "\u2014" : `${rln.remainingLife.toFixed(2)} years`],
        ["Half remaining life", rln.halfLife === null ? "\u2014" : `${rln.halfLife.toFixed(2)} years`],
        [
          "Inspection interval applied",
          rln.intervalAppliedYears === null ? "\u2014" : `${rln.intervalAppliedYears.toFixed(2)} years${rln.nextDueBasis ? ` — ${rln.nextDueBasis}` : ""}`,
        ],
        [
          "Next inspection due date",
          rln.nextDue === null ? "\u2014" : `${rln.nextDueLabel ?? rlaDmy(rln.nextDue)}${rln.nextDueSource === "manual" ? " (manually approved month)" : ""}`,
        ],
      ]);
      if (rln.nextDue === null) {
        rleNotePar(
          "The next inspection due date is computed once the remaining life and the current inspection date of the selected rate are available — no date is assumed.",
        );
      }
      for (const w of rln.warnings) {
        rlaWarnPar(w, w.startsWith("RETIREMENT"));
      }
    }

    // Editable free-text sections (Reference Standard / Scope of
    // Inspection): stored in the rleSiteObservation JSON blob; when
    // nothing is stored only the heading prints — never placeholder text.
    const rleBlob2 = (() => {
      try {
        const rawJson = (rep as unknown as Record<string, unknown>).rleSiteObservation;
        if (typeof rawJson === "string" && rawJson.trim() !== "") {
          const raw = JSON.parse(rawJson) as Record<string, unknown>;
          return {
            referenceStandard: String(raw?.referenceStandard ?? ""),
            scopeOfInspection: String(raw?.scopeOfInspection ?? ""),
          };
        }
      } catch { /* malformed JSON → blank */ }
      return { referenceStandard: "", scopeOfInspection: "" };
    })();
    const rleTextSection = (num: number | string, title: string, text: string): void => {
      rleHeading(rleHeadingText(num, title));
      if (text.trim() !== "") {
        for (const line of text.split(/\r?\n/)) {
          const t = line.trim();
          if (!t) continue;
          body.push(par(
            [{ text: t, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }],
            { lineTwip: ptToTwip(LINE_H) },
          ));
        }
        body.push(spacer(4));
      }
    };

    // ── 3.2 EQUIPMENT DRAWING (linked drawings, one per page) ──
    const rleDrawingSub = rlaCalcBranch.sub("Equipment Drawing");
    if (linkedDrawings.length > 0) {
      rleDrawingSectionHeading = `${rleDrawingSub} Equipment Drawing`;
      await renderLinkedDrawingWordPages();
    } else {
      rleHeading(`${rleDrawingSub} Equipment Drawing`);
      body.push(par(
        [{ text: "No equipment drawing has been linked to this report.", sizeHalfPt: halfPt(FONT_BODY), color: "6B7280" }],
        { lineTwip: ptToTwip(LINE_H) },
      ));
      body.push(spacer(3));
    }

    // ── 3.3 EQUIPMENT TECHNICAL DATA (the Design Data table) ──
    const rleTechSub = rlaCalcBranch.sub("Equipment Technical Data");
    rleHeading(`${rleTechSub} Equipment Technical Data`);
    rleGridTable(
      ["Parameter", "Symbol", "Value", "Unit"],
      [42, 12, 30, 16],
      [
        ["Shell Diameter", "D", rlaVal(rlaCalcState.design.shellDiameter), "mm"],
        ["Shell Thickness", "t", rlaVal(rlaCalcState.design.shellThickness), "mm"],
        ["Design Pressure", "P", rlaVal(rlaCalcState.design.designPressure), "MPa"],
        ["Allowable Stress", "S", rlaVal(rlaCalcState.design.allowableStress), "MPa"],
        ["Joint Efficiency", "E", rlaVal(rlaCalcState.design.jointEfficiency), "\u2014"],
        ["Corrosion Allowance", "CA", rlaVal(rlaCalcState.design.corrosionAllowance), "mm"],
      ],
      { centerCols: [1, 3], boldCols: [0] },
    );

    // ── 3.4 REFERENCE STANDARD ──
    rleTextSection(rlaCalcBranch.sub("Reference Standard"), "Reference Standard", rleBlob2.referenceStandard);
    // ── 3.5 SCOPE OF INSPECTION ──
    rleTextSection(rlaCalcBranch.sub("Scope of Inspection"), "Scope of Inspection", rleBlob2.scopeOfInspection);

    // ── 3.6 SITE OBSERVATION + THE INSPECTION METHODS (3.6.1–3.6.6) ──
    await renderRleSiteAndMethods();
    };

    await renderRleRemnantLife();

  } else {
    // Vessel / Tank rows stored on the same model render the shared
    // sections only (findings + drawings + photographs + certificates).
    currentBranch = null;
  }

  // ═══ INSPECTION PHOTOGRAPHS — EXACTLY 6 per page in a 2×3 grid on fresh
  //     pages, combined-border cells with "Figure N" + caption above the
  //     photograph (the pipeline gallery variant) ═══
  const loadPhoto = async (filePath: string): Promise<DocImage | null> => {
    try { return await loadDocImage(filePath); } catch { return null; }
  };
  {
    const galleryGapX = 12;
    const galleryGapY = 12;
    const captionH_photos = 36;
    // Grid geometry measured from the real top of a FRESH gallery page (the
    // pageBreak paragraph ≈2pt + the section heading ≈26pt), with the
    // measured LibreOffice/Word overhead of an exact-height row (~3pt each)
    // and an 8pt rounding reserve — three rows ALWAYS fit above the footer.
    const rowH_photos = Math.floor(
      (PAGE_MAX_Y - CONTENT_TOP - 2 - 26 - 2 * galleryGapY - 3 * 3 - 8) / 3,
    );
    const photoBoxH = rowH_photos - captionH_photos;
    const cellW_photos = Math.floor((usableWPt - galleryGapX) / 2);
    const cellWTw = ptToTwip(cellW_photos);
    const gapWTw = ptToTwip(galleryGapX);

    const photoCell = (img: DocImage | null, photo: ReportPhoto, figureNo: number): CellSpec => {
      const kids: (ParBlock | ImageBlock)[] = [];
      kids.push(par(
        [{ text: `Figure ${figureNo}`, bold: true, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }],
        { align: "center", lineTwip: ptToTwip(LINE_H) },
      ));
      const cap = titleCaseCaption((photo.caption ?? "").trim());
      if (cap) {
        kids.push(par(
          [{ text: cap, sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }],
          { align: "center", lineTwip: ptToTwip(LINE_H) },
        ));
      }
      if (img) {
        kids.push({
          kind: "image", img,
          maxWPt: cellW_photos - 16, maxHPt: photoBoxH - 12,
          align: "center",
        } as ImageBlock);
      }
      return { wTwip: cellWTw, borderHex: PHOTO_BORDER, children: kids };
    };
    const emptyCell = (): CellSpec => ({ wTwip: cellWTw, children: [{ kind: "par", runs: [{ text: "" }] }] });

    if (reportType !== "RLE" && allPhotos.length > 0) {
      const bufs = await Promise.all(allPhotos.map((ph) => loadPhoto(ph.filePath)));
      body.push(pageBreak());
      if (currentBranch) {
        const sub = currentBranch.sub("Inspection Photographs");
        body.push(par(
          [{ text: `${sub} Inspection Photographs`, bold: true, sizeHalfPt: halfPt(FONT_SUB), color: "000000" }],
          { lineTwip: ptToTwip(FONT_SUB + 2), afterTwip: ptToTwip(8), keepNext: true },
        ));
      } else {
        body.push(par(
          [{ text: "Inspection Photographs", bold: true, sizeHalfPt: halfPt(FONT_SUB), color: "000000" }],
          { lineTwip: ptToTwip(FONT_SUB + 2), afterTwip: ptToTwip(8), keepNext: true },
        ));
      }
      let rowsOnPage = 0;
      for (let i = 0; i < allPhotos.length; i += 2) {
        const cells: CellSpec[] = [photoCell(bufs[i], allPhotos[i], i + 1)];
        cells.push({ wTwip: gapWTw, children: [{ kind: "par", runs: [{ text: "" }] }] });
        if (i + 1 < allPhotos.length) cells.push(photoCell(bufs[i + 1], allPhotos[i + 1], i + 2));
        else cells.push(emptyCell());
        body.push({
          kind: "table",
          colWidths: [cellWTw, gapWTw, cellWTw],
          rows: [{ cells, exactHeightTwip: ptToTwip(rowH_photos) }],
          borders: "none",
        } as TableBlock);
        rowsOnPage += 1;
        if (i + 2 >= allPhotos.length) break;
        // A full page hands straight to the next one — a trailing spacer
        // here would overflow the page and strand the page break on a
        // near-empty page.
        if (rowsOnPage === 3) {
          body.push(pageBreak());
          rowsOnPage = 0;
        } else {
          body.push(spacer(galleryGapY));
        }
      }
    }
  }

  // ═══ CERTIFICATION — ONE continuous two-per-page flow across BOTH
  //     categories (Equipment first, then Personnel, upload order); a lone
  //     final certificate occupies the TOP half at the same fixed size ═══
  if (certificates.length > 0) {
    const flowCerts = [
      ...certificates.filter((c) => c.category === "EQUIPMENT"),
      ...certificates.filter((c) => c.category === "PERSONNEL"),
    ];
    const certBranch = makeTocBranch("Certification");
    const CERT_GAP = 24;
    const CERT_SUBHEAD_H = 22;
    const CERT_SLOT_OVERHEAD = 58;
    const certFirstPageTop = CONTENT_TOP + 44;
    const certSlotH = Math.floor((PAGE_MAX_Y - certFirstPageTop - CERT_GAP) / 2);
    // −8 pt: measured render overhead of an exact-height area row, so both
    // slots of a page always stay inside the printable height.
    const certImgH = Math.max(40, certSlotH - CERT_SLOT_OVERHEAD - 8);

    const certHeadingLabel = (cert: typeof certificates[number]): string => {
      const title = (cert.title || "").trim();
      if (cert.category === "PERSONNEL") {
        if (title.includes("NDT Level 3")) return "NDT Level 3 Certificate";
        if (title.includes("NDT Level 2")) return "NDT Level 2 Certificate";
        return "Inspector Certificate";
      }
      return "Instrument Calibration Certificate";
    };
    const pendingSectionHeads: Record<string, boolean> = { EQUIPMENT: true, PERSONNEL: true };
    const sectionHeadingFor = (cert: typeof certificates[number]): string | null => {
      if (!pendingSectionHeads[cert.category]) return null;
      pendingSectionHeads[cert.category] = false;
      const label = cert.category === "EQUIPMENT" ? "Instrument Calibration" : "Inspector Certificates";
      return `${certBranch.sub(label)} ${label}`;
    };
    const renderCertSlot = async (cert: typeof certificates[number], sectionHeading: string | null): Promise<number> => {
      if (sectionHeading) {
        body.push(par(
          [{ text: sectionHeading, bold: true, sizeHalfPt: halfPt(FONT_SUB) }],
          { lineTwip: ptToTwip(FONT_SUB + 2), afterTwip: ptToTwip(4), keepNext: true },
        ));
      }
      body.push(par(
        [{ text: certHeadingLabel(cert), bold: true, sizeHalfPt: halfPt(FONT_BODY) }],
        { align: "center", lineTwip: ptToTwip(LINE_H), afterTwip: ptToTwip(2), keepNext: true },
      ));
      const certCaption = (cert.caption ?? "").trim();
      if (certCaption) {
        body.push(par(
          [{ text: certCaption, italics: true, sizeHalfPt: halfPt(FONT_BODY) }],
          { align: "center", lineTwip: ptToTwip(LINE_H), afterTwip: ptToTwip(2), keepNext: true },
        ));
      }
      const certPath = resolveStoredFile(cert.filePath);
      const ext = (cert.fileExtension || "").toLowerCase();
      let page1: DocImage | null = null;
      let extraPages: DocImage[] = [];
      if (!certPath) {
        body.push(imageArea(null, certImgH, AREA_BORDER, 12, `[File missing: ${cert.fileName}]`));
        return 0;
      }
      if (ext === ".pdf") {
        const pageBuffers = await rasterizePdfPages(certPath);
        if (pageBuffers.length === 0) {
          body.push(imageArea(null, certImgH, AREA_BORDER, 12, "[Could not rasterize PDF certificate]"));
          return 0;
        }
        page1 = await loadRasterPage(pageBuffers[0]);
        for (let p = 1; p < pageBuffers.length; p++) {
          const img = await loadRasterPage(pageBuffers[p]);
          if (img) extraPages.push(img);
        }
      } else if ([".png", ".jpg", ".jpeg"].includes(ext)) {
        page1 = await loadDocImage(certPath);
      }
      body.push(imageArea(page1, certImgH));
      // Remaining pages of the SAME PDF certificate: full-area pages with
      // the certificate's heading + caption repeated above each one.
      for (let p = 0; p < extraPages.length; p++) {
        body.push(pageBreak());
        body.push(par(
          [{ text: certHeadingLabel(cert), bold: true, sizeHalfPt: halfPt(FONT_BODY) }],
          { align: "center", lineTwip: ptToTwip(LINE_H), afterTwip: ptToTwip(2), keepNext: true },
        ));
        if (certCaption) {
          body.push(par(
            [{ text: certCaption, italics: true, sizeHalfPt: halfPt(FONT_BODY) }],
            { align: "center", lineTwip: ptToTwip(LINE_H), afterTwip: ptToTwip(2), keepNext: true },
          ));
        }
        body.push(par(
          [{ text: `Page ${p + 2} of ${extraPages.length + 1}`, sizeHalfPt: halfPt(8), color: CONTENT_TEXT }],
          { align: "center", lineTwip: ptToTwip(11), afterTwip: ptToTwip(6), keepNext: true },
        ));
        const fy = CONTENT_TOP + 18 + (certCaption ? 18 : 0) + 18;
        body.push(imageArea(extraPages[p], PAGE_MAX_Y - fy - 14));
      }
      return extraPages.length;
    };

    for (let start = 0; start < flowCerts.length; start += 2) {
      // RLA (client correction): the certificate section no longer forces a
      // fresh first page — the heading and the first complete certificate
      // flow directly after the preceding section, and Word/Writer places
      // that slot on the current page whenever it fits (each slot is a
      // non-splitting block: if the remaining space is less than the slot,
      // the whole slot moves to the next page — a certificate is never
      // split and never resized). Every other report type keeps the
      // fresh-page rule.
      if (!(reportType === "RLE" && start === 0)) body.push(pageBreak());
      const isFirstPage = start === 0;
      if (isFirstPage) {
        body.push(mainHeadingPar(`${certBranch.main()}. Certification`));
        body.push(spacer(4));
      }
      const extra = await renderCertSlot(flowCerts[start], sectionHeadingFor(flowCerts[start]));
      if (start + 1 >= flowCerts.length) continue; // odd total → lone top-half certificate
      if (extra > 0) {
        // The first certificate's extra PDF pages consumed this page — the
        // second starts on a fresh page, top half, same fixed size.
        body.push(pageBreak());
        await renderCertSlot(flowCerts[start + 1], sectionHeadingFor(flowCerts[start + 1]));
      } else {
        body.push(spacer(CERT_GAP));
        await renderCertSlot(flowCerts[start + 1], sectionHeadingFor(flowCerts[start + 1]));
      }
    }
  }

  // ── OVERRIDE NOTE ──
  if (rep.overrideReason) {
    body.push(par(
      [{ text: "Override Applied (Recorded):", bold: true, sizeHalfPt: halfPt(8), color: "AA0000" }],
      { lineTwip: ptToTwip(11), beforeTwip: ptToTwip(10), keepNext: true },
    ));
    body.push(par(
      [{ text: rep.overrideReason, sizeHalfPt: halfPt(7), color: "000000" }],
      { lineTwip: ptToTwip(10), afterTwip: ptToTwip(4) },
    ));
  } else if (reportType === "VESSEL_UTM" || reportType === "TANK_UTM") {
    // ─── UT THICKNESS MEASUREMENT READINGS — the same table the PDF prints
    //     (MOC | Comp. Type | Comp. ID | Pipe Size | Sch. | Nom. THK. |
    //     four clock/direction readings | Min. THK. | Wall Loss), so the
    //     Word export matches the editor and the PDF. Header row repeats
    //     on continuation pages (tblHeader); rows never split. ───
    const utmBranch = makeTocBranch("UT Thickness Measurement Readings");
    currentBranch = utmBranch;
    const utmMain = utmBranch.main();
    body.push(mainHeadingPar(`${utmMain}. UT Thickness Measurement Readings`));

    // Row source per type. Vessel: the shared VUTM row model (shell +
    // legacy dish/nozzle columns). Tank: the tutmPlateRows JSON (same
    // shape the editor saves).
    type UtmGridRow = {
      moc: string; componentType: string; componentId: string;
      size: string; schedule: string; nominalThickness: string;
      c12: string[]; c3: string[]; c6: string[]; c9: string[];
    };
    let utmRows: UtmGridRow[] = [];
    if (reportType === "VESSEL_UTM") {
      const vesselOrientation = (rep.vesselOrientation === "VERTICAL" ? "VERTICAL" : "HORIZONTAL") as VesselOrientation;
      utmRows = vutmRowsFromReport(
        rep.vutmShellRows, rep.vutmDishRows, rep.vutmNozzleRows, vesselOrientation,
      ) as unknown as UtmGridRow[];
    } else {
      try {
        const parsed = JSON.parse(rep.tutmPlateRows ?? "[]");
        if (Array.isArray(parsed)) {
          utmRows = parsed.map((r: Record<string, unknown>) => {
            const spots = (key: string): string[] => {
              const v = r[key];
              return Array.isArray(v) && v.length > 0
                ? (v as unknown[]).map((x) => String(x ?? "").trim()).filter(Boolean)
                : [];
            };
            return {
              moc: String(r.moc ?? "").trim(),
              componentType: String(r.componentType ?? "").trim(),
              componentId: String(r.componentId ?? "").trim(),
              size: String(r.size ?? "").trim(),
              schedule: String(r.schedule ?? "").trim(),
              nominalThickness: String(r.nominalThickness ?? "").trim(),
              c12: spots("c12"), c3: spots("c3"), c6: spots("c6"), c9: spots("c9"),
            };
          });
        }
      } catch { /* malformed JSON → empty table */ }
    }

    const utmIsVertical = reportType === "VESSEL_UTM" && rep.vesselOrientation === "VERTICAL";
    const clockLabels = utmIsVertical
      ? ["North", "East", "South", "West"]
      : ["12 O'clock", "3 O'clock", "6 O'clock", "9 O'clock"];
    const clockKeys = ["c12", "c3", "c6", "c9"] as const;
    const showWl = reportType === "VESSEL_UTM"
      ? rep.vutmWallLossInReport !== false
      : rep.tutmWallLossInReport !== false;

    if (utmRows.length === 0) {
      body.push(par(
        [{ text: "No UT thickness readings recorded.", sizeHalfPt: halfPt(FONT_BODY), color: CONTENT_TEXT }],
        { lineTwip: ptToTwip(LINE_H) },
      ));
    } else {
      const utmHeaders = [
        "MOC", "Comp.\nType", "Comp.\nID", "Pipe\nSize", "Sch.", "Nom.\nTHK.",
        ...clockLabels, "Min.\nTHK.", ...(showWl ? ["Wall\nLoss"] : []),
      ];
      const utmWidths = [54, 58, 60, 34, 26, 36, 70, 70, 70, 70, 38, ...(showWl ? [34] : [])];
      const wSum = utmWidths.reduce((a, b) => a + b, 0);
      const utmColTw = utmWidths.map((w) => ptToTwip(Math.max(28, Math.floor((w / wSum) * usableWPt))));
      const utmHeaderRow = {
        // header: true → the row repeats on every continuation page
        // (tblHeader), so a split table always carries its column headers.
        header: true,
        cells: utmHeaders.map((h, i) => ({
          wTwip: utmColTw[i], fill: "F1F4F9",
          children: [par(
            [{ text: h, bold: true, sizeHalfPt: halfPt(9.5), color: "111827" }],
            { align: "center", lineTwip: ptToTwip(11) },
          )],
        })),
      };
      const utmDataRows = utmRows.map((r) => {
        const clocks = clockKeys.map((k) => {
          const arr = (r as unknown as Record<string, unknown>)[k];
          return Array.isArray(arr)
            ? (arr as unknown[]).map((x) => String(x ?? "").trim()).filter(Boolean)
            : [];
        });
        const minVal = vutmMinOfSpots(clocks[0], clocks[1], clocks[2], clocks[3]);
        const wl = vutmWallLossDisplay(vutmWallLossPct(String(r.nominalThickness ?? ""), minVal));
        const cells: Array<string | string[]> = [
          String(r.moc || "\u2014"),
          String(r.componentType || "\u2014"),
          String(r.componentId || "\u2014"),
          pipeSizeLabel(String(r.size ?? "")) || "\u2014",
          String(r.schedule || "\u2014"),
          utmFormatMm(String(r.nominalThickness ?? "")) || "\u2014",
          ...clocks.map((g) => (g.length ? g : "\u2014")),
          minVal || "\u2014",
        ];
        if (showWl) cells.push(wl || "\u2014");
        return {
          cells: cells.map((c, i) => {
            const lines = Array.isArray(c) ? (c.length ? c : ["\u2014"]) : [String(c)];
            return {
              wTwip: utmColTw[i],
              children: lines.map((ln) => par(
                [{ text: ln, sizeHalfPt: halfPt(10), color: CONTENT_TEXT }],
                { align: i >= 3 ? "center" : "left", lineTwip: ptToTwip(13) },
              )),
            };
          }),
        };
      });
      body.push({
        kind: "table",
        colWidths: utmColTw,
        borders: "grid",
        rows: [utmHeaderRow, ...utmDataRows],
      } as TableBlock);
    }
  }

  // ═══ PAGE 2 — TABLE OF CONTENTS (numbers measured in pass two) ═══
  const tocRows: TocRow[] = tocData && tocData.length > 0
    ? tocData.map((e) => ({ num: e.num, title: e.title, indent: e.indent, page: e.page }))
    : collected.map((e) => ({ num: e.num, title: e.title, indent: e.indent, page: e.page }));
  const tocBlocks: Block[] = [];
  tocBlocks.push(par(
    [{ text: "TABLE OF CONTENTS", bold: true, sizeHalfPt: halfPt(FONT_MAIN) }],
    { align: "center", lineTwip: ptToTwip(FONT_MAIN + 2), afterTwip: ptToTwip(10), keepNext: true },
  ));
  for (const e of tocRows) {
    tocBlocks.push({
      kind: "par",
      runs: [
        { text: `${e.indent ? "        " : ""}${e.indent ? `${e.num}  ${e.title}` : `${e.num}. ${e.title}`}`, bold: !e.indent, sizeHalfPt: e.indent ? halfPt(FONT_TOC_SUB) : halfPt(FONT_TOC_MAIN) },
        { text: "\t", sizeHalfPt: halfPt(FONT_TOC_SUB) },
        { text: e.page > 0 ? String(e.page) : "", bold: !e.indent, sizeHalfPt: e.indent ? halfPt(FONT_TOC_SUB) : halfPt(FONT_TOC_MAIN) },
      ],
      lineTwip: ptToTwip(15),
      afterTwip: e.indent ? ptToTwip(6) : ptToTwip(14),
      indentLeftTwip: e.indent ? ptToTwip(18) : undefined,
      tabStop: { positionTwip: contentWTwip - ptToTwip(6), leader: "dot" },
    } as ParBlock);
  }
  tocBlocks.push(pageBreak());

  // ═══ VALIDATION + CORRECTION — before the document is packed ═══
  const allBlocks: Block[] = [...front, pageBreak(), ...tocBlocks, ...body];
  const validation = validateAndCorrectBlocks(allBlocks);
  if (validation.corrections.length > 0) {
    console.warn("[pipeline-docx] layout corrections applied:", validation.corrections);
  }

  // ═══ PAGE FURNITURE — the shared header band (logo | company + equipment
  //     heading + title | logo) and the "Page N" footer, identical to the
  //     PDF's drawPageHeader / drawFooter ═══
  const logoBoxWPt = FRONT_LOGO_BOX_PORTRAIT.w;
  const logoBoxHPt = FRONT_LOGO_BOX_PORTRAIT.h;
  const logoBoxWPx = ptToPx(logoBoxWPt) - 8;
  const logoBoxHPx = ptToPx(logoBoxHPt) - 8;
  const ddd = { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" };
  const logoPar = (img: DocImage | null, fallback: string): Paragraph => {
    if (!img) {
      return new Paragraph({
        children: [new TextRun({ text: fallback, font: FONT_FAMILY, size: 14, color: "999999" })],
        alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
      });
    }
    const fit = fitBox(img.w, img.h, logoBoxWPx, logoBoxHPx);
    return new Paragraph({
      children: [new ImageRun({ data: img.buf, type: img.fmt, transformation: { width: Math.round(fit.w), height: Math.round(fit.h) } })],
      alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
    });
  };
  const logoBand = new Table({
    width: { size: contentWTwip, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [ptToTwip(logoBoxWPt), contentWTwip - 2 * ptToTwip(logoBoxWPt), ptToTwip(logoBoxWPt)],
    borders: { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER, insideHorizontal: NO_BORDER, insideVertical: NO_BORDER },
    rows: [new TableRow({
      height: { value: ptToTwip(logoBoxHPt), rule: "exact" as never },
      cantSplit: true,
      children: [
        new TableCell({
          children: [logoPar(serviceLogo, "ARUNTECH\nLogo")],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: ptToTwip(logoBoxWPt), type: WidthType.DXA },
          borders: serviceLogo ? noBorders : { top: ddd, bottom: ddd, left: ddd, right: ddd },
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
        new TableCell({
          children: [
            new Paragraph({
              children: [new TextRun({ text: REPORT_COMPANY_NAME, font: FONT_FAMILY, size: halfPt(REPORT_COMPANY_FONT_PT), bold: true, color: REPORT_COMPANY_BLUE.replace("#", "").toUpperCase() })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 0, line: ptToTwip(REPORT_COMPANY_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
            ...(equipmentHeading
              ? [new Paragraph({
                children: [new TextRun({ text: equipmentHeading, font: FONT_FAMILY, size: halfPt(FONT_SUB), bold: true, color: HEADER_FG })],
                alignment: AlignmentType.CENTER,
                spacing: { after: 0, line: ptToTwip(FONT_SUB + 2), lineRule: LineRuleType.EXACT },
              })]
              : []),
            new Paragraph({
              children: [new TextRun({ text: titleText, font: FONT_FAMILY, size: halfPt(REPORT_TITLE_FONT_PT), bold: true })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 0, line: ptToTwip(REPORT_TITLE_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
          ],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: contentWTwip - 2 * ptToTwip(logoBoxWPt), type: WidthType.DXA },
          borders: noBorders,
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
        new TableCell({
          children: [logoPar(clientLogo, `${rep.client.name.slice(0, 28)}\nClient Logo`)],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: ptToTwip(logoBoxWPt), type: WidthType.DXA },
          borders: clientLogo ? noBorders : { top: ddd, bottom: ddd, left: ddd, right: ddd },
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
      ],
    })],
  });
  const pageHeader = new Header({ children: [logoBand] });
  const pageFooter = new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 0, line: ptToTwip(9), lineRule: LineRuleType.EXACT },
      children: [
        new TextRun({ text: "Page ", font: FONT_FAMILY, size: halfPt(7), color: "666666" }),
        new TextRun({ children: [PageNumber.CURRENT], font: FONT_FAMILY, size: halfPt(7), color: "666666" }),
      ],
    })],
  });

  const doc = new Document({
    styles: { default: { document: { run: { font: FONT_FAMILY, size: halfPt(FONT_BODY) } } } },
    sections: [{
      properties: {
        page: {
          size: { width: DOCX.pageWTwip, height: DOCX.pageHTwip },
          margin: {
            top: ptToTwip(CONTENT_TOP),      // body starts below the header band
            right: DOCX.marginTwip,
            bottom: ptToTwip(62),            // content stops at the PDF's pageMaxY ceiling
            left: DOCX.marginTwip,
            header: ptToTwip(PAGE_MARGIN),   // header band starts at the margin line
            footer: ptToTwip(11),            // "Page N" at the PDF's footer position
          },
        },
      },
      headers: { default: pageHeader },
      footers: { default: pageFooter },
      children: materialise(allBlocks),
    }],
  });

  const packed = Buffer.from(await Packer.toBuffer(doc));

  // Pass two — measure where each section heading landed and REGENERATE with
  // real ToC page numbers (only when the caller did not supply them).
  if (!tocData || tocData.length === 0) {
    const measured = measureTocPages(packed, collected);
    if (measured.size > 0) {
      const order = collected.map((e) => ({
        num: e.num,
        title: e.title,
        indent: e.indent,
        page: e.num === "1" ? 1 : measured.get(e.num) ?? 0,
      }));
      for (let i = order.length - 1; i >= 0; i--) {
        if (order[i].num !== "1" && order[i].page === 0) order[i].page = order[i + 1]?.page ?? 0;
      }
      const numbered = order.filter((e) => e.num === "1" || e.page > 0);
      return generatePipelineReportWord(reportId, numbered);
    }
  }
  return packed;
}




