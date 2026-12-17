// ─── UT (GOV) report PDF generator — STRICT reference-format implementation ──
//
// The two UT (GOV) reference documents (Vessel_UT / Piping_UT sample reports)
// ARE the design standard — nothing here follows the standard ArunTech
// template. Reproduced exactly:
//   • EVERY page: the reference header band  [Think Gas logo | equipment
//     label | TÜV INDIA logo] with the Client / Report No. / Page row under
//     it, and the reference footer (Copyright / Disclaimer / TÜV India
//     address + TÜV NORD GROUP mark + "Page N of M"). NO ArunTech logo or
//     branding anywhere.
//   • Page 1: the reference cover table (ULTRASONIC THICKNESS MEASUREMENT
//     REPORT / State / Location / Name of Asset / Asset Identification No. /
//     Date of Inspection / cover photograph) and the reference sign-off
//     block (Inspected by / Reviewed by / Approved by with the two fixed
//     company names).
//   • Page 2: TABLE OF CONTENTS with the ten reference sections.
//   • Sections 1-10 with the reference's own tables: the measurement tables
//     print at 8 pt with LIGHT-GREEN (#CCFFCC) two/three-row headers, the
//     reference's RED (#EE0000) header columns (SAP Measuring Point No.,
//     vessel Location Reference, Original Thk.), the "Remarks & Comments" +
//     "Certification" block closing BOTH section-5 tables, the Technical
//     Data table with the reference's exact labels, the 12-row parameter
//     table, and the certificate pages (two ASNT certificates side by side,
//     the calibration certificate centred — no borders, no captions).
//
// Report sequence (two independent variants — they never merge):
//   1  Results and Conclusions          6  Reference Standard
//   2  Observation                      7  Photographs – External Inspection
//   3  Technical Data                   8  Ultrasonic Thickness Measurement
//   4  Vessel Drawing /                    Parameters
//      Pipeline Isometric Drawing       9  ASNT NDT UT L-2 Certificates
//   5  … UT Thickness Measurement Data  10 UT Instrument Calibration
//      (5.1 Observed, 5.2 Readings,        Certificate
//       Remarks & Comments + Certification closing both tables)
import PDFDocument from "pdfkit";
import { pipeSizeLabel } from "../domain/pipe-standards";
import { PassThrough } from "stream";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { db } from "@/lib/db";
import {
  MARGIN,
  FONT_BOLD,
  FONT_REGULAR,
  FONT_ITALIC,
  loadEmbeddableImage,
  imageSize,
  fitInside,
  parseRt1,
  sanitizeRt1Segs,
  drawRichBlock,
  type PdfRtSeg,
} from "./pipeline-report";
import {
  normalizeUtGovFormState,
  utGovSections,
  utGovParameterRows,
  utGovStandardTexts,
  utGovMinThickness,
  utGovWallLossPct,
  utGovDifference,
  utGovTechnicalRows,
  UT_GOV_VESSEL,
  UT_GOV_CLOCK_KEYS,
  UT_GOV_SIGNOFF_COMPANIES,
  UT_GOV_Y_COLUMNS,
  isUtGovReportType,
  type UtGovFormState,
  type UtGovReportType,
  type UtGovParameterRow,
} from "@/lib/ut-gov-form";

type Doc = PDFDocument.PDFDocument;

const PAGE_W = 595.28; // A4 portrait
const PAGE_H = 841.89;
const USABLE_W = PAGE_W - 2 * MARGIN;

// ── Reference geometry ──
const BAND_ROW1_H = 48;  // logo band row
const BAND_ROW2_H = 26;  // Client / Report No. / Page row
const BAND_BOTTOM = MARGIN + BAND_ROW1_H + BAND_ROW2_H;
const CONTENT_TOP = BAND_BOTTOM + 10;         // first content top on every page
const FOOTER_TOP = PAGE_H - 46;               // copyright/disclaimer block
const CONTENT_BOTTOM = FOOTER_TOP - 8;

// ── Reference colours ──
const GREEN_FILL = "#CCFFCC";   // measurement-table header fill
const RED_TEXT = "#EE0000";     // red header columns / acceptance criteria
const BORDER = "#000000";
const FOOTER_RED = "#C00000";

// ── Reference font sizes ──
const COVER_TITLE_PT = 15;
const COVER_ROW_PT = 13;
const HEADING_PT = 13;
const BODY_PT = 12;
const TECH_PT = 12;
const WIDE_PT = 8;             // 5.1 / 5.2 measurement tables
const WIDE_LINE_H = 9.5;
const GRID_PAD = 3;

// ── Fixed reference assets (extracted from the reference documents — the
//    ONLY logos used; never the ArunTech logo, never client-uploaded logos).
const UT_GOV_ASSET_DIR = join(process.cwd(), "src", "assets", "ut-gov");
const LOGO_THINKGAS = join(UT_GOV_ASSET_DIR, "thinkgas-logo.png");      // 528×86
const LOGO_TUVINDIA = join(UT_GOV_ASSET_DIR, "tuvindia-logo.png");      // 223×102
const LOGO_TUVNORD_FOOTER = join(UT_GOV_ASSET_DIR, "tuvnord-footer.png"); // 1500×237

function loadAsset(pathStr: string): Buffer | null {
  try {
    if (existsSync(pathStr)) return readFileSync(pathStr);
  } catch { /* unreadable asset — caller renders without it */ }
  return null;
}

// ─── Local word-wrap for table cells (plain strings) ───
function wrapCell(doc: Doc, text: string, maxW: number, font: string, size: number): string[] {
  doc.font(font).fontSize(size);
  const out: string[] = [];
  for (const seg of String(text ?? "").split("\n")) {
    const words = seg.split(/\s+/).filter((w) => w.length > 0);
    if (words.length === 0) {
      out.push("");
      continue;
    }
    const lines: string[] = [];
    let cur = "";
    for (const w of words) {
      const attempt = cur ? `${cur} ${w}` : w;
      if (doc.widthOfString(attempt) <= maxW || !cur) cur = attempt;
      else {
        lines.push(cur);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
    out.push(...lines);
  }
  return out;
}

interface UtGovTocEntry {
  num: string;
  title: string;
  indent: boolean;
  page: number;
}

// ═══ Two-pass entry point (exact ToC page numbers) ═══
export async function generateUtGovReportPdf(
  writable: import("stream").Writable,
  reportId: string,
): Promise<void> {
  const collected: UtGovTocEntry[] = [];
  let totalPageCount = 0;
  {
    const sink = new PassThrough();
    sink.resume();
    await new Promise<void>((resolve, reject) => {
      sink.on("finish", () => resolve());
      sink.on("error", reject);
      renderUtGovReportPdf(sink, reportId, null, collected, (n) => { totalPageCount = n; }).catch(reject);
    });
  }
  await renderUtGovReportPdf(writable, reportId, collected, [], () => undefined, totalPageCount);
}

// ═══ Generic spanned-grid table renderer ═══
// One renderer drives EVERY reference table (cover, technical data, 5.1/5.2
// measurement tables, reference standard, parameters): rows of cells with
// column/row spans, per-cell fill / red text / bold / alignment / font size.
type GridAlign = "left" | "center";
interface GridCell {
  text: string;
  colSpan?: number;   // ≥1 — columns covered
  rowSpan?: number;   // ≥1 — rows covered
  bold?: boolean;
  red?: boolean;
  fill?: string;
  align?: GridAlign;
  size?: number;
  minH?: number;      // per-row minimum handled at ROW level below
}
interface GridRow {
  cells: GridCell[];
  h?: number;         // fixed row height (else measured)
  header?: boolean;   // header rows repeat after a page split
}

async function renderUtGovReportPdf(
  out: import("stream").Writable,
  reportId: string,
  tocData: UtGovTocEntry[] | null,
  collected: UtGovTocEntry[],
  onPageCount: (n: number) => void,
  _pageTotal: number | null = null,
): Promise<void> {
  void onPageCount;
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

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: MARGIN, info: {
    Title: `${report.reportNumber} — UT (GOV) ${vessel ? "Vessel UT" : "Piping UT"}`,
    Author: "TUV India Pvt Ltd",
  } });
  doc.pipe(out);
  registerFonts(doc);

  // ── Fixed reference logos (never the ArunTech logo, never client logos) ──
  const thinkGasBuf = loadAsset(LOGO_THINKGAS);
  const tuvIndiaBuf = loadAsset(LOGO_TUVINDIA);
  const tuvNordBuf = loadAsset(LOGO_TUVNORD_FOOTER);

  const photoBuf = new Map<string, Buffer | null>();
  const loadPhoto = async (id: string): Promise<Buffer | null> => {
    if (photoBuf.has(id)) return photoBuf.get(id)!;
    const rec = report.photos.find((p) => p.id === id);
    let buf: Buffer | null = null;
    if (rec) {
      try { buf = await loadEmbeddableImage(rec.filePath); } catch { buf = null; }
    }
    photoBuf.set(id, buf);
    return buf;
  };
  const photosIn = (category: string) =>
    report.photos
      .filter((p) => p.category === category)
      .sort((a, b) => a.sortOrder - b.sortOrder);

  let pageNo = 0;

  // ── The reference page header — logo band + Client / Report No. / Page ──
  const drawPageHeader = (): number => {
    const bandTop = MARGIN;
    const logoCellW = 150;
    const centerW = USABLE_W - 2 * logoCellW;
    // Row 1 — logos + equipment label, one bordered band.
    doc.rect(MARGIN, bandTop, USABLE_W, BAND_ROW1_H).stroke(BORDER);
    doc.moveTo(MARGIN + logoCellW, bandTop).lineTo(MARGIN + logoCellW, bandTop + BAND_ROW1_H).stroke(BORDER);
    doc.moveTo(MARGIN + logoCellW + centerW, bandTop).lineTo(MARGIN + logoCellW + centerW, bandTop + BAND_ROW1_H).stroke(BORDER);
    const fitDraw = (buf: Buffer | null, x: number, y: number, w: number, h: number) => {
      if (!buf) return;
      try {
        const dims = imageSize(buf, doc);
        if (dims.w > 0 && dims.h > 0) {
          const fit = fitInside(dims.w, dims.h, w, h);
          doc.image(buf, x + (w - fit.w) / 2, y + (h - fit.h) / 2, { width: fit.w, height: fit.h });
          return;
        }
        doc.image(buf, x, y, { fit: [w, h], align: "center", valign: "center" });
      } catch { /* skip unreadable logo */ }
    };
    fitDraw(thinkGasBuf, MARGIN + 6, bandTop + 5, logoCellW - 12, BAND_ROW1_H - 10);
    doc.font(FONT_BOLD).fontSize(14).fillColor("#000");
    doc.text(state.cover.headerLabel || (vessel ? "BLOW DOWN VESSEL" : "PNG/CNG PIPELINES"),
      MARGIN + logoCellW, bandTop + (BAND_ROW1_H - 14) / 2 + 2,
      { width: centerW, align: "center", lineBreak: false });
    fitDraw(tuvIndiaBuf, MARGIN + logoCellW + centerW + 6, bandTop + 5, logoCellW - 12, BAND_ROW1_H - 10);
    // Row 2 — Client | Report No. | Page N of M.
    const r2y = bandTop + BAND_ROW1_H;
    doc.rect(MARGIN, r2y, USABLE_W, BAND_ROW2_H).stroke(BORDER);
    doc.moveTo(MARGIN + logoCellW, r2y).lineTo(MARGIN + logoCellW, r2y + BAND_ROW2_H).stroke(BORDER);
    doc.moveTo(MARGIN + logoCellW + centerW, r2y).lineTo(MARGIN + logoCellW + centerW, r2y + BAND_ROW2_H).stroke(BORDER);
    doc.font(FONT_BOLD).fontSize(8).fillColor("#000");
    const clientName = (report.client.name ?? "").trim() || "Think Gas Distribution Pvt Ltd";
    doc.text("Client:", MARGIN + 4, r2y + 4, { width: logoCellW - 8, align: "center", lineBreak: false });
    doc.text(clientName, MARGIN + 4, r2y + 14, { width: logoCellW - 8, align: "center", lineBreak: false });
    doc.fontSize(9);
    doc.text(`Report No.: ${(report.reportNumber ?? "").trim()}`,
      MARGIN + logoCellW + 4, r2y + (BAND_ROW2_H - 9) / 2 + 1,
      { width: centerW - 8, align: "center", lineBreak: false });
    doc.text(`Page ${pageNo} of ${pageTotal ?? "-"}`,
      MARGIN + logoCellW + centerW + 4, r2y + (BAND_ROW2_H - 9) / 2 + 1,
      { width: logoCellW - 8, align: "center", lineBreak: false });
    doc.fillColor("#000");
    return r2y + BAND_ROW2_H + 10;
  };

  // ── The reference footer — copyright / disclaimer / address + TÜV NORD
  //    GROUP mark + "Page N of M". Red bold lead-ins exactly as printed.
  function drawPageFooter(): void {
    // The footer texts sit below the normal content area — widen the page's
    // bottom margin for the duration of the footer drawing (otherwise pdfkit
    // auto-adds a blank page on the next text call).
    const pg: any = doc.page as any;
    const margins = pg.margin ?? pg.margins;
    const prevBottom = margins.bottom;
    margins.bottom = 12;
    const segLine = (y: number, segs: Array<[string, string, boolean]>) => {
      let x = MARGIN;
      for (const [text, color, bold] of segs) {
        doc.font(bold ? FONT_BOLD : FONT_REGULAR).fontSize(6.8).fillColor(color);
        doc.text(text, x, y, { lineBreak: false, width: PAGE_W - MARGIN - x });
        x += doc.widthOfString(text);
      }
      doc.fillColor("#000");
    };
    segLine(FOOTER_TOP, [
      ["Copyright:", FOOTER_RED, true],
      [" This document is the property of TUV India Private Limited and should not be reproduced, except in full without the consent of TUV India Pvt. Ltd.", "#000", false],
    ]);
    segLine(FOOTER_TOP + 9, [
      ["Disclaimer:", FOOTER_RED, true],
      [" This report is based on the NDT results and does not cover integrity of entire equipment.", "#000", false],
    ]);
    segLine(FOOTER_TOP + 18, [
      ["TUV India Pvt. Ltd. (TÜV NORD GROUP)", FOOTER_RED, true],
      [", 2nd Floor, Dhun Building, #827, Anna Salai, Chennai - 600 002, India", "#000", false],
    ]);
    doc.font(FONT_BOLD).fontSize(9).fillColor("#000");
    doc.text(`Page ${pageNo} of ${pageTotal ?? "-"}`, MARGIN, PAGE_H - 14, { lineBreak: false });
    if (tuvNordBuf) {
      try {
        const dims = imageSize(tuvNordBuf, doc);
        if (dims.w > 0 && dims.h > 0) {
          const fit = fitInside(dims.w, dims.h, 118, 17);
          doc.image(tuvNordBuf, PAGE_W - MARGIN - fit.w, PAGE_H - 32, { width: fit.w, height: fit.h });
        }
      } catch { /* skip */ }
    }
    doc.fillColor("#000");
    margins.bottom = prevBottom;
    doc.y = CONTENT_TOP; // never leave doc.y below the content area
  }

  const addUtGovPage = (): number => {
    doc.addPage();
    pageNo += 1;
    const top = drawPageHeader();
    drawPageFooter();
    curY = top; // the page cursor ALWAYS follows the new page — callers that
    return top; // also assign it are unaffected (same value).
  };

  // ── safeParse / fonts (hoisted module-local helpers) ──
  const pageTotal = _pageTotal;

  function registerFonts(d: Doc) {
    // The Calibri-metric faces under the SAME names pipeline-report uses
    // (FONT_REGULAR / FONT_BOLD / FONT_ITALIC are "Calibri…").
    const cdir = join(process.env.WORKSPACE_ROOT || process.cwd(), "assets", "fonts");
    if (existsSync(join(cdir, "Carlito-Regular.ttf"))) d.registerFont("Calibri", join(cdir, "Carlito-Regular.ttf"));
    if (existsSync(join(cdir, "Carlito-Bold.ttf"))) d.registerFont("Calibri-Bold", join(cdir, "Carlito-Bold.ttf"));
    if (existsSync(join(cdir, "Carlito-Italic.ttf"))) d.registerFont("Calibri-Italic", join(cdir, "Carlito-Italic.ttf"));
    if (existsSync(join(cdir, "Carlito-BoldItalic.ttf"))) d.registerFont("Calibri-BoldItalic", join(cdir, "Carlito-BoldItalic.ttf"));
  }

  function safeParse(json: string | null | undefined): unknown {
    if (!json) return {};
    try {
      return JSON.parse(json);
    } catch {
      return {};
    }
  }

  // ═══ Spanned-grid table renderer ═══
  // Rows of cells with column/row spans, per-cell fill / red / bold /
  // alignment / font size. Header rows (marked header: true, leading the
  // table) repeat after every page split; data rows split at row boundaries.
  const drawGrid = (
    widths: number[],
    rows: GridRow[],
    opts: { size?: number; lineH?: number; minRowH?: number; onNewPage: () => void },
  ): void => {
    const size = opts.size ?? TECH_PT;
    const minRowH = opts.minRowH ?? 0;
    const colX: number[] = [MARGIN];
    for (const w of widths) colX.push(colX[colX.length - 1] + w);
    const totalCols = widths.length;

    const headerCount = rows.findIndex((r) => !r.header);
    const headerRows = headerCount < 0 ? rows : rows.slice(0, headerCount);

    // Row heights: measured from the row's own single-row cells (font-aware);
    // rows fully covered by spans from above keep their measured height.
    const heights = rows.map((r) => {
      if (r.h) return r.h;
      let h = Math.max(minRowH, 2 * GRID_PAD + size * 1.25);
      for (const c of r.cells) {
        if ((c.rowSpan ?? 1) > 1) continue;
        const cSize = c.size ?? size;
        const span = c.colSpan ?? 1;
        const idx = colIndexOf(r, c);
        const cw = widths.slice(idx, idx + span).reduce((a, b) => a + b, 0);
        const cLines = wrapCell(doc, c.text, cw - 2 * GRID_PAD, (c.bold ?? false) ? FONT_BOLD : FONT_REGULAR, cSize);
        h = Math.max(h, cLines.length * (cSize * 1.25) + 2 * GRID_PAD);
      }
      return h;
    });

    function colIndexOf(r: GridRow, target: GridCell): number {
      // Column position = next free column, accounting for spans from the
      // rows above (rowSpan continuation) and colSpans to the left.
      const rowIdx = rows.indexOf(r);
      const covered = new Set<number>();
      for (let i = 0; i < rowIdx; i++) {
        let c = 0;
        for (const cc of rows[i].cells) {
          const rs = cc.rowSpan ?? 1;
          if (rs > 1 && i + rs > rowIdx) {
            for (let k = 0; k < (cc.colSpan ?? 1); k++) covered.add(c + k);
          }
          c += cc.colSpan ?? 1;
        }
      }
      let c = 0;
      for (const cc of r.cells) {
        if (cc === target) {
          while (covered.has(c)) c += 1;
          return c;
        }
        c += cc.colSpan ?? 1;
      }
      while (covered.has(c)) c += 1;
      return c;
    }

    // Enlarge the last spanned row when a rowSpan cell needs more height.
    rows.forEach((r, ri) => {
      for (const c of r.cells) {
        const rs = c.rowSpan ?? 1;
        if (rs <= 1) continue;
        const span = c.colSpan ?? 1;
        const idx = colIndexOf(r, c);
        const cw = widths.slice(idx, idx + span).reduce((a, b) => a + b, 0);
        const cSize = c.size ?? size;
        const cLines = wrapCell(doc, c.text, cw - 2 * GRID_PAD, (c.bold ?? false) ? FONT_BOLD : FONT_REGULAR, cSize);
        const need = cLines.length * (cSize * 1.25) + 2 * GRID_PAD;
        let have = 0;
        for (let k = ri; k < Math.min(ri + rs, heights.length); k++) have += heights[k];
        if (have < need) heights[Math.min(ri + rs - 1, heights.length - 1)] += need - have;
      }
    });

    const drawCell = (c: GridCell, rowIdx: number, x: number, w: number, yTop: number, h: number): void => {
      const cSize = c.size ?? size;
      const cLineH = cSize * 1.25;
      if (c.fill) doc.rect(x, yTop, w, h).fillAndStroke(c.fill, BORDER);
      else doc.rect(x, yTop, w, h).stroke(BORDER);
      const font = (c.bold ?? false) ? FONT_BOLD : FONT_REGULAR;
      const lines = wrapCell(doc, c.text, w - 2 * GRID_PAD, font, cSize);
      doc.font(font).fontSize(cSize).fillColor(c.red ? RED_TEXT : "#000");
      let ly = yTop + (h - lines.length * cLineH) / 2 + 2;
      for (const ln of lines) {
        doc.text(ln, x + GRID_PAD, ly, { width: w - 2 * GRID_PAD, align: c.align ?? "center", lineBreak: false });
        ly += cLineH;
      }
      doc.fillColor("#000");
    };

    const drawRow = (ri: number, yTop: number): void => {
      const r = rows[ri];
      let c = 0;
      for (const cell of r.cells) {
        while (isCovered(ri, c)) c += 1;
        const span = cell.colSpan ?? 1;
        const rs = cell.rowSpan ?? 1;
        const x = colX[c];
        const w = widths.slice(c, c + span).reduce((a, b) => a + b, 0);
        const h = heights.slice(ri, ri + rs).reduce((a, b) => a + b, 0);
        drawCell(cell, ri, x, w, yTop, h);
        c += span;
      }
      function isCovered(ri2: number, col: number): boolean {
        for (let i = 0; i < ri2; i++) {
          let cc = 0;
          for (const cell of rows[i].cells) {
            const rs = cell.rowSpan ?? 1;
            const span = cell.colSpan ?? 1;
            if (rs > 1 && i + rs > ri2 && col >= cc && col < cc + span) return true;
            cc += span;
          }
        }
        return false;
      }
    };

    const drawHeaderBlock = (yTop: number): number => {
      let y = yTop;
      for (let i = 0; i < headerRows.length; i++) {
        drawRow(i, y);
        y += heights[i];
      }
      return y;
    };

    // Data rows split at row boundaries; the header block repeats.
    const headerH = headerRows.reduce((a, r, i) => a + heights[i], 0);
    let y = curY;
    if (headerRows.length > 0) {
      if (y + headerH > CONTENT_BOTTOM) { opts.onNewPage(); y = curY; }
      y = drawHeaderBlock(y);
    }
    for (let i = headerRows.length; i < rows.length; i++) {
      if (y + heights[i] > CONTENT_BOTTOM) {
        opts.onNewPage();
        y = curY;
        if (headerRows.length > 0) y = drawHeaderBlock(y);
      }
      drawRow(i, y);
      y += heights[i];
    }
    curY = y;
  };

  // Current y of the page cursor (the grid renderer writes back into it).
  let curY = CONTENT_TOP;
  // ── PAGE 1 — the reference cover ──
  {
    pageNo += 1;
    curY = drawPageHeader();
    drawPageFooter();

    const labelW = 260;
    const valueW = USABLE_W - labelW;
    const coverRows: GridRow[] = [
      { cells: [{ text: "ULTRASONIC THICKNESS MEASUREMENT REPORT", bold: true, colSpan: 2, size: COVER_TITLE_PT }], h: 30, header: false },
      { cells: [{ text: "State", bold: true }, { text: state.cover.state, bold: true }], h: 26 },
      { cells: [{ text: "Location", bold: true }, { text: state.cover.location, bold: true }], h: 26 },
      { cells: [{ text: "Name of Asset", bold: true }, { text: state.cover.nameOfAsset, bold: true }], h: 26 },
      { cells: [{ text: "Asset Identification No.", bold: true }, { text: state.cover.assetIdNo, bold: true }], h: 26 },
      { cells: [{ text: "Date of Inspection", bold: true }, { text: state.cover.dateOfInspection, bold: true }], h: 26 },
    ];
    // Draw the cover rows with the grid renderer (no header repetition, no
    // page splitting — the cover always fits page 1).
    const coverWidths = [labelW, valueW];
    {
      const colX: number[] = [MARGIN];
      for (const w of coverWidths) colX.push(colX[colX.length - 1] + w);
      for (const r of coverRows) {
        const h = r.h ?? 26;
        for (const c of r.cells) {
          const span = c.colSpan ?? 1;
          let idx = 0;
          for (const cc of r.cells) { if (cc === c) break; idx += cc.colSpan ?? 1; }
          const x = colX[idx];
          const w = coverWidths.slice(idx, idx + span).reduce((a, b) => a + b, 0);
          doc.rect(x, curY, w, h).stroke(BORDER);
          doc.font(FONT_BOLD).fontSize(c.size ?? COVER_ROW_PT).fillColor("#000");
          doc.text(c.text, x + 4, curY + (h - (c.size ?? COVER_ROW_PT)) / 2 + 2,
            { width: w - 8, align: "center", lineBreak: false });
          doc.fillColor("#000");
        }
        curY += h;
      }
    }
    // Cover photograph row — the reference prints the asset photo inside the
    // bordered cover table (an upload slot in the editor).
    const photoH = 250;
    doc.rect(MARGIN, curY, USABLE_W, photoH).stroke(BORDER);
    const coverPhoto = photosIn("COVER")[0]
      ?? (state.coverPhotoId ? report.photos.find((p) => p.id === state.coverPhotoId) : null);
    if (coverPhoto) {
      const buf = await loadPhoto(coverPhoto.id);
      if (buf) {
        try {
          const dims = imageSize(buf, doc);
          if (dims.w > 0 && dims.h > 0) {
            const fit = fitInside(dims.w, dims.h, USABLE_W - 16, photoH - 16);
            doc.image(buf, MARGIN + (USABLE_W - fit.w) / 2, curY + (photoH - fit.h) / 2, { width: fit.w, height: fit.h });
          } else {
            doc.image(buf, MARGIN + 8, curY + 8, { fit: [USABLE_W - 16, photoH - 16], align: "center", valign: "center" });
          }
        } catch { /* skip unreadable cover photo */ }
      }
    }
    curY += photoH + 22;

    // Sign-off block — the reference's own table: role headers, signature
    // row, FIXED company row, empty row, date row.
    const so = state.coverSignOff;
    const colW3 = USABLE_W / 3;
    const signRows: Array<Array<[string, boolean]>> = [
      [["Inspected by", true], ["Reviewed by", true], ["Approved by", true]],
      [[so.inspectedName, false], [so.reviewedName, false], [so.approvedName, false]],
      [[UT_GOV_SIGNOFF_COMPANIES.inspected, true], [UT_GOV_SIGNOFF_COMPANIES.reviewed, true], [UT_GOV_SIGNOFF_COMPANIES.approved, true]],
      [["", false], ["", false], ["", false]],
      [[so.inspectedDate, true], [so.reviewedDate, true], [so.approvedDate, true]],
    ];
    for (const row of signRows) {
      const h = 26;
      for (let i = 0; i < 3; i++) {
        const x = MARGIN + i * colW3;
        doc.rect(x, curY, colW3, h).stroke(BORDER);
        const [text, bold] = row[i];
        if (text) {
          doc.font(bold ? FONT_BOLD : FONT_REGULAR).fontSize(10.5).fillColor("#000");
          doc.text(text, x + 4, curY + (h - 10.5) / 2 + 2, { width: colW3 - 8, align: "center", lineBreak: false });
          doc.fillColor("#000");
        }
      }
      curY += h;
    }
  }
  // ── PAGE 2 — TABLE OF CONTENTS ──
  addUtGovPage();
  {
    doc.font(FONT_BOLD).fontSize(14).fillColor("#000");
    doc.text("TABLE OF CONTENTS", MARGIN, curY + 16, { width: USABLE_W, align: "center", lineBreak: false });
    doc.font(FONT_BOLD).fontSize(10);
    doc.text("Page", PAGE_W - MARGIN - 60, curY + 44, { width: 60, align: "right", lineBreak: false });
    curY += 70;
    const tocRows: UtGovTocEntry[] = tocData && tocData.length > 0
      ? tocData
      : sections.map((e) => ({ num: e.num, title: e.title, indent: false, page: 0 }));
    doc.font(FONT_BOLD).fontSize(11);
    const pageNumX = PAGE_W - MARGIN - 34; // page numbers right-aligned column
    for (const e of tocRows) {
      if (e.indent) continue; // the reference ToC lists the ten main sections only
      const label = `${e.num}. ${e.title}`;
      const pageStr = e.page > 0 ? String(e.page) : "";
      // Dotted leader between the title and its page number (the reference
      // ToC style) — dots fill exactly the space between the two texts.
      const labelW = doc.widthOfString(label);
      const pageW = doc.widthOfString(pageStr);
      const dotArea = Math.max(12, pageNumX - (MARGIN + 10 + labelW) - pageW - 10);
      const dot = doc.widthOfString(".");
      const dots = ".".repeat(Math.max(0, Math.floor(dotArea / dot)));
      doc.fillColor("#000");
      doc.text(label, MARGIN + 10, curY, { lineBreak: false });
      doc.font(FONT_REGULAR).fontSize(11).fillColor("#555555");
      doc.text(dots, MARGIN + 10 + labelW + 6, curY, { lineBreak: false, width: dotArea + 8, ellipsis: true });
      doc.font(FONT_BOLD).fontSize(11).fillColor("#000");
      doc.text(pageStr, pageNumX, curY, { width: 34, align: "right", lineBreak: false });
      doc.fillColor("#000");
      curY += 20;
    }
    // The index never shares its page with report content — section 1 always
    // starts on a fresh page after the Table of Contents.
    addUtGovPage();
  }

  // ── section helpers ──
  const recordToc = (num: string, title: string) => {
    const existing = collected.find((e) => e.num === num);
    if (existing) existing.page = pageNo;
    else collected.push({ num, title, indent: false, page: pageNo });
  };
  const sectionHeading = (num: string, title: string): void => {
    ensureSpace(80);
    doc.font(FONT_BOLD).fontSize(HEADING_PT).fillColor("#000");
    doc.text(`${num}. ${title}`, MARGIN, curY, { width: USABLE_W, lineBreak: false });
    curY += HEADING_PT + 9;
    recordToc(num, title);
    doc.fillColor("#000");
  };
  const ensureSpace = (minSpace: number): void => {
    if (curY + minSpace > CONTENT_BOTTOM) addUtGovPage();
  };

  const drawRichText = (value: string): void => {
    const plain = (value ?? "").trim();
    if (!plain) return;
    const segs: PdfRtSeg[] | null = parseRt1(value);
    const rich = segs && segs.length > 0 ? sanitizeRt1Segs(segs) : null;
    if (rich) {
      const drawn = drawRichBlock(doc, MARGIN, curY, USABLE_W, rich, BODY_PT, {
        lineH: BODY_PT * 1.28,
        maxY: CONTENT_BOTTOM,
        onPageBreak: () => { addUtGovPage(); return curY; },
        justify: true,
      });
      curY = drawn.y + 10;
    } else {
      doc.font(FONT_REGULAR).fontSize(BODY_PT).fillColor("#000");
      for (const para of plain.split(/\n+/)) {
        const h = doc.heightOfString(para, { width: USABLE_W });
        if (curY + h > CONTENT_BOTTOM) { addUtGovPage(); }
        doc.text(para, MARGIN, curY, { width: USABLE_W, align: "justify" });
        curY += h + 8;
      }
      curY += 4;
    }
  };
  // ═══ 1. RESULTS AND CONCLUSIONS ═══
  // A section the user cleared/deleted is skipped entirely — heading, body
  // AND ToC entry — and the numbering closes up (deleted content stays
  // deleted), the same policy as the borescope reports.
  if (state.results.trim()) {
    sectionHeading(sectionNum("Results and Conclusions"), "Results and Conclusions");
    drawRichText(state.results);
  }

  // ═══ 2. OBSERVATION ═══
  if (state.observations.trim()) {
    sectionHeading(sectionNum("Observation"), "Observation");
    drawRichText(state.observations);
  }
  // ═══ 3. TECHNICAL DATA — the reference's own label|value grid ═══
  // Vessel: 5-column table (label spans 2) closing with the nozzle rows;
  // Piping: 4-column table closing with the pipe rows. Labels/values bold
  // 12 pt centred, detail rows regular — exactly the reference tables.
  {
    sectionHeading(sectionNum("Technical Data"), "Technical Data");
    ensureSpace(140);
    const t = state.technical;
    const bar = (v: string) => ((v ?? "").trim() ? `${v.trim()} bar` : "");
    const mm = (v: string) => ((v ?? "").trim() ? `${v.trim()}mm` : "");
    type TC = GridCell;
    const L = (text: string): TC => ({ text, bold: true });
    const V = (text: string): TC => ({ text: text ?? "", bold: true });
    if (vessel) {
      const widths = [140, 70, 130, 100, USABLE_W - 440];
      const infoRows: GridRow[] = [
        { cells: [{ ...L("Vessel Description"), colSpan: 2 }, V(t.description), L("Design Code"), V(t.designCode)] },
        { cells: [{ ...L("Fluid Service"), colSpan: 2 }, V(t.fluidService), L("Inspection Code"), V(t.inspectionCode)] },
        { cells: [{ ...L("Design Pressure"), colSpan: 2 }, V(bar(t.designPressure)), L("Design Temp."), V(t.designTemperature)] },
        { cells: [{ ...L("Operating Pressure"), colSpan: 2 }, V(bar(t.operatingPressure)), L("Operating Temperature"), V(t.operatingTemperature)] },
        { cells: [{ ...L("MOC"), colSpan: 2 }, V(t.moc), L("Joint Efficiency"), V(t.jointEfficiency)] },
        { cells: [{ ...L("Corosion Allowance"), colSpan: 2 }, V(mm(t.corrosionAllowance)), L("Month / Year Commisioned"), V(t.monthYearCommissioned)] },
        { cells: [{ ...L("Shell Nominal Thickness (mm)"), colSpan: 2 }, V(t.shellNominalThickness), L("Dishend Nominal Thickness (mm)"), V(t.dishEndNominalThickness)] },
      ];
      const nozzleHeader: GridRow = {
        header: true,
        cells: [
          L("Nozzle No."), L("Nozzle Size (inch)"), L("Nozzle Sch."),
          L("Nozzle Nominal Thickness (mm)"), L("Remarks"),
        ],
      };
      const nozzleRows: GridRow[] = state.nozzles.map((n) => ({
        cells: [
          { text: n.nozzleNo }, { text: pipeSizeLabel(n.sizeInch) }, { text: n.schedule },
          { text: n.nominalThickness }, { text: n.remarks, align: "left" as GridAlign },
        ],
      }));
      drawGrid(widths, [...infoRows, nozzleHeader, ...nozzleRows], {
        size: TECH_PT, minRowH: 24, onNewPage: () => { addUtGovPage(); },
      });
    } else {
      const widths = [150, 110, 105, USABLE_W - 365];
      const infoRows: GridRow[] = [
        { cells: [L("Pipeline Description"), V(t.description), L("Design Code"), V(t.designCode)] },
        { cells: [L("Fluid Service"), V(t.fluidService), L("Inspection Code"), V(t.inspectionCode)] },
        { cells: [L("Design Pressure"), V(bar(t.designPressure)), L("Design Temp."), V(t.designTemperature)] },
        { cells: [L("Operating Pressure"), V(bar(t.operatingPressure)), L("Operating Temperature"), V(t.operatingTemperature)] },
        { cells: [L("MOC"), V(t.moc), L("Joint Efficiency"), V(t.jointEfficiency)] },
        { cells: [L("Corosion Allowance"), V(mm(t.corrosionAllowance)), L("Month / Year Commisioned"), V(t.monthYearCommissioned)] },
      ];
      const pipeHeader: GridRow = {
        header: true,
        cells: [L("Sl.No"), L("Pipe Size (Inch)"), L("Pipe Schedule"), L("Nominal Wall Thickness (mm)")],
      };
      const pipeRows: GridRow[] = state.pipes.map((p, i) => ({
        cells: [
          { text: String(i + 1) }, { text: pipeSizeLabel(p.pipeSizeInch) },
          { text: p.pipeSchedule }, { text: p.nominalWallThickness },
        ],
      }));
      drawGrid(widths, [...infoRows, pipeHeader, ...pipeRows], {
        size: TECH_PT, minRowH: 24, onNewPage: () => { addUtGovPage(); },
      });
    }
    curY += 14;
  }
  // ═══ 4. VESSEL DRAWING / PIPELINE ISOMETRIC DRAWING ═══
  // The reference prints the drawing plain under the heading — no border,
  // no caption. Extra drawings continue one per page.
  {
    sectionHeading(sectionNum(vessel ? "Vessel Drawing" : "Pipeline Isometric Drawing"),
      vessel ? "Vessel Drawing" : "Pipeline Isometric Drawing");
    const drawingPhotos = photosIn("DRAWING");
    if (drawingPhotos.length === 0) {
      doc.font(FONT_ITALIC).fontSize(BODY_PT).fillColor("#2b2b2b");
      doc.text(vessel ? "No vessel drawing uploaded yet." : "No pipeline isometric drawing uploaded yet.",
        MARGIN, curY + 4, { width: USABLE_W, lineBreak: false });
      curY += 30;
      doc.fillColor("#000");
    } else {
      for (let i = 0; i < drawingPhotos.length; i++) {
        if (i > 0) addUtGovPage();
        const buf = await loadPhoto(drawingPhotos[i].id);
        if (buf) {
          try {
            const dims = imageSize(buf, doc);
            const maxH = CONTENT_BOTTOM - curY - 10;
            if (dims.w > 0 && dims.h > 0) {
              const fit = fitInside(dims.w, dims.h, USABLE_W, Math.max(60, maxH));
              doc.image(buf, MARGIN + (USABLE_W - fit.w) / 2, curY + Math.max(0, (maxH - fit.h) / 2), { width: fit.w, height: fit.h });
            } else {
              doc.image(buf, MARGIN, curY, { fit: [USABLE_W, Math.max(60, maxH)], align: "center", valign: "center" });
            }
          } catch { /* skip unreadable drawing */ }
        }
        curY = CONTENT_BOTTOM + 1;
      }
    }
  }

  // ═══ 5. UT THICKNESS MEASUREMENT DATA ═══
  // The reference prints ONE heading for the section, then the observed
  // table and the readings table (each closing with the Remarks & Comments
  // row and the Certification block). 8 pt, light-green two/three-row
  // headers, the reference's red header columns. No 5.1 / 5.2 sub-headings.
  const WIDE_MIN_ROW = 16;
  // Typed "Remarks & Comments" narrative (form section 5.3) — printed inside
  // each measurement table's Remarks & Comments block. Previously collected
  // by the form but never rendered in the PDF (audit 2026-12-15).
  const remarksPlain = (() => {
    const raw = (state.remarks ?? "").trim();
    if (!raw) return "";
    const segs = parseRt1(raw);
    if (segs && segs.length > 0) return segs.map((s) => s.t ?? "").join("").trim();
    return raw.replace(/<[^>]*>/g, "").trim();
  })();
  const certBlock = (): GridRow[] => {
    const cert = state.certification;
    return [
      { cells: [{ text: "Remarks & Comments:", bold: true, align: "left", colSpan: 4 }], h: 24 },
      ...(remarksPlain
        ? [{ cells: [{ text: remarksPlain, align: "left" as const, colSpan: 4 }] } as GridRow]
        : []),
      { cells: [
        { text: "Certification", rowSpan: 5 },
        { text: "Signature" },
        { text: "", minH: 0 }, { text: "", minH: 0 },
      ], h: 30 },
      { cells: [{ text: "Name" }, { text: cert.testedBy.name }, { text: cert.verifiedBy.name }], h: 22 },
      { cells: [{ text: "Date" }, { text: cert.testedBy.date }, { text: cert.verifiedBy.date }], h: 22 },
      { cells: [{ text: "" }, { text: "Tested by (M/s.TUV)", bold: true }, { text: "Verified by (AG&P / TG)", bold: true }], h: 26 },
      { cells: [{ text: "Designation" }, { text: cert.testedBy.designation }, { text: cert.verifiedBy.designation }], h: 22 },
    ];
  };
  // Signature scans ride in the Certification block's first row (above the
  // Tested by / Verified by columns).
  const certSignatures: Array<Buffer | null> = [
    photosIn("SIGN_TESTED")[0] ? await loadPhoto(photosIn("SIGN_TESTED")[0].id) : null,
    photosIn("SIGN_VERIFIED")[0] ? await loadPhoto(photosIn("SIGN_VERIFIED")[0].id) : null,
  ];
  const drawCertBlock = (widths: number[]): void => {
    const rows = certBlock();
    // Height check: remarks + 5 certification rows ≈ 146 — keep together.
    const blockH = 24 + 30 + 22 + 22 + 26 + 22;
    if (curY + blockH > CONTENT_BOTTOM) addUtGovPage();
    drawGrid(widths, rows, { size: WIDE_PT, lineH: WIDE_LINE_H, minRowH: WIDE_MIN_ROW, onNewPage: () => { addUtGovPage(); } });
    // Signature scans inside the first certification row (value cells).
    const sigY = curY - (22 + 22 + 26 + 22 + 30) + 3;
    const labelColW = widths[1];
    const valueWs = [widths[2], widths[3]];
    for (let i = 0; i < 2; i++) {
      const buf = certSignatures[i];
      if (!buf) continue;
      try {
        const dims = imageSize(buf, doc);
        if (dims.w > 0 && dims.h > 0) {
          const x = MARGIN + widths[0] + labelColW + valueWs.slice(0, i).reduce((a, b) => a + b, 0);
          const fit = fitInside(dims.w, dims.h, valueWs[i] - 8, 24);
          doc.image(buf, x + (valueWs[i] - fit.w) / 2, sigY + (30 - fit.h) / 2, { width: fit.w, height: fit.h });
        }
      } catch { /* skip */ }
    }
    curY += 12;
  };

  {
    sectionHeading(sectionNum(vessel
      ? "Vessel UT Thickness Measurement Data"
      : "Pipeline UT Thickness Measurement Data"), vessel
      ? "Vessel UT Thickness Measurement Data"
      : "Pipeline UT Thickness Measurement Data");

    // ── Observed table (12 / 3 / 6 / 9 o'clock readings) ──
    ensureSpace(200);
    const sizeLabel = vessel ? "Nozzle Size (Inch)" : "Pipe Size (Inch)";
    const schedLabel = vessel ? "Nozzle Schedule" : "Pipe Schedule";
    const obsWidths = [27, 36, 36, 62, 28, 34, 30, 25, 25, 25, 25, 28, 26, USABLE_W - 407];
    const RS = (text: string, extra: Partial<GridCell> = {}): GridCell =>
      ({ text, bold: true, rowSpan: 2, fill: GREEN_FILL, size: 7.5, ...extra });
    const obsHeader: GridRow[] = [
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
      {
        header: true,
        cells: UT_GOV_CLOCK_KEYS.map((k) => ({
          text: k === "r12" ? "12'o Clock" : k === "r3" ? "3'o Clock" : k === "r6" ? "6'o Clock" : "9'o Clock",
          bold: true, fill: GREEN_FILL, size: 7.5,
        })),
      },
    ];
    const obsData: GridRow[] = state.observedRows.map((r) => ({
      cells: [
        { text: r.spotNo }, { text: r.locationRef }, { text: r.sapPointNo },
        { text: r.pointDescription }, { text: pipeSizeLabel(r.sizeInch) }, { text: r.schedule },
        { text: r.nominalThk },
        { text: r.r12 }, { text: r.r3 }, { text: r.r6 }, { text: r.r9 },
        { text: utGovMinThickness(r) }, { text: utGovWallLossPct(r) },
        { text: r.remarks },
      ],
    }));
    drawGrid(obsWidths, [...obsHeader, ...obsData], {
      size: WIDE_PT, lineH: WIDE_LINE_H, minRowH: WIDE_MIN_ROW, onNewPage: () => { addUtGovPage(); },
    });
    drawCertBlock([56, 64, (USABLE_W - 120) / 2, (USABLE_W - 120) / 2]);

    // ── Readings table (Y1-Y4 rounds with dates) ──
    ensureSpace(200);
    const readWidths = [27, 36, 36, 84, 28, 34, 36, 36, 25, 25, 25, 25, USABLE_W - 412];
    const nomLabel = vessel ? "Nom. Thk. In mm" : "Nom. Thk. In mm (or) Design Thk.(mm)";
    const readHeader: GridRow[] = [
      {
        header: true,
        cells: [
          { text: "UT Spot No.", bold: true, rowSpan: 3, fill: GREEN_FILL, size: 7.5 },
          { text: "Location Reference (mm)", bold: true, rowSpan: 3, fill: GREEN_FILL, size: 7.5, red: vessel },
          { text: "SAP Measuring Point No.", bold: true, rowSpan: 3, fill: GREEN_FILL, size: 7.5, red: true },
          { text: "Measuring Point Description", bold: true, rowSpan: 3, fill: GREEN_FILL, size: 7.5 },
          { text: sizeLabel, bold: true, rowSpan: 3, fill: GREEN_FILL, size: 7.5 },
          { text: schedLabel, bold: true, rowSpan: 3, fill: GREEN_FILL, size: 7.5 },
          { text: nomLabel, bold: true, rowSpan: 3, fill: GREEN_FILL, size: 7.5 },
          { text: "Original Thk. (mm)", bold: true, rowSpan: 3, fill: GREEN_FILL, size: 7.5, red: true },
          { text: vessel ? "Thickness Measurement Readings (mm)" : "", bold: true, colSpan: 4, fill: GREEN_FILL, size: 7.5 },
          { text: "Diff. (Original vs Measured)", bold: true, rowSpan: 3, fill: GREEN_FILL, size: 7.5 },
        ],
      },
      {
        header: true,
        cells: UT_GOV_Y_COLUMNS.map((y) => ({ text: y.label, bold: true, fill: GREEN_FILL, size: 7.5 })),
      },
      {
        header: true,
        cells: UT_GOV_Y_COLUMNS.map(() => ({ text: "Dt.", bold: true, fill: GREEN_FILL, size: 7.5 })),
      },
    ];
    const readData: GridRow[] = state.readingRows.map((r) => ({
      cells: [
        { text: r.spotNo }, { text: r.locationRef }, { text: r.sapPointNo },
        { text: r.pointDescription }, { text: pipeSizeLabel(r.sizeInch) }, { text: r.schedule },
        { text: r.nominalThk }, { text: r.originalThk },
        { text: r.y1 }, { text: r.y2 }, { text: r.y3 }, { text: r.y4 },
        { text: utGovDifference(r) },
      ],
    }));
    drawGrid(readWidths, [...readHeader, ...readData], {
      size: WIDE_PT, lineH: WIDE_LINE_H, minRowH: WIDE_MIN_ROW, onNewPage: () => { addUtGovPage(); },
    });
    drawCertBlock([56, 64, (USABLE_W - 120) / 2, (USABLE_W - 120) / 2]);
    curY += 4;
  }
  // ═══ 6. REFERENCE STANDARD ═══
  {
    sectionHeading(sectionNum("Reference Standard"), "Reference Standard");
    ensureSpace(120);
    const widths = [50, USABLE_W - 50];
    const rows: GridRow[] = [
      { header: true, cells: [{ text: "Sl.No.", bold: true }, { text: "Description", bold: true }] },
      ...utGovStandardTexts(state).map((text, i) => ({
        cells: [{ text: String(i + 1) }, { text, align: "left" as GridAlign }],
      })),
    ];
    drawGrid(widths, rows, { size: BODY_PT, minRowH: 24, onNewPage: () => { addUtGovPage(); } });
    curY += 10;
  }
  // ═══ 7. PHOTOGRAPHS – EXTERNAL INSPECTION ═══
  // The section takes a DEDICATED page: the heading sits directly above the
  // reference's fixed 3×2 photograph grid — six clearly defined bordered
  // boxes per page, empty boxes preserved, each image fitted inside its own
  // box (aspect ratio kept, never stretched, never overflowing), upload
  // order maintained. Further photographs continue on further pages with
  // the same six-box layout (heading only on the first).
  {
    const photos = photosIn("PHOTO");
    const GRID_COLS = 3;
    const GRID_ROWS = 2;
    const PER_PAGE = GRID_COLS * GRID_ROWS;
    const gap = 6;
    const HEAD_H = HEADING_PT + 9 + 4;
    const cellH = Math.floor((CONTENT_BOTTOM - CONTENT_TOP - HEAD_H - gap) / GRID_ROWS);
    const gridBlockH = GRID_ROWS * cellH + (GRID_ROWS - 1) * gap;
    // The heading + grid block never splits — it takes a fresh page when the
    // current one cannot hold it.
    if (curY + HEAD_H + gridBlockH > CONTENT_BOTTOM) addUtGovPage();
    sectionHeading(sectionNum("Photographs – External Inspection"), "Photographs – External Inspection");
    for (let start = 0; start < photos.length || start === 0; start += PER_PAGE) {
      if (start > 0) addUtGovPage();
      const gridTop = curY;
      for (let r = 0; r < GRID_ROWS; r++) {
        for (let c = 0; c < GRID_COLS; c++) {
          const x = MARGIN + c * ((USABLE_W - (GRID_COLS - 1) * gap) / GRID_COLS + gap);
          const y = gridTop + r * (cellH + gap);
          const w = (USABLE_W - (GRID_COLS - 1) * gap) / GRID_COLS;
          doc.rect(x, y, w, cellH).stroke(BORDER);
          const idx = start + r * GRID_COLS + c;
          if (idx >= photos.length) continue; // empty box keeps the grid
          const buf = await loadPhoto(photos[idx].id);
          if (!buf) continue;
          try {
            const dims = imageSize(buf, doc);
            if (dims.w > 0 && dims.h > 0) {
              const fit = fitInside(dims.w, dims.h, w - 10, cellH - 10);
              doc.image(buf, x + (w - fit.w) / 2, y + (cellH - fit.h) / 2, { width: fit.w, height: fit.h });
            } else {
              doc.image(buf, x + 5, y + 5, { fit: [w - 10, cellH - 10], align: "center", valign: "center" });
            }
          } catch { /* skip unreadable photo */ }
        }
      }
      curY = gridTop + gridBlockH;
      if (start > 0) curY = CONTENT_BOTTOM + 1;
    }
    curY = CONTENT_BOTTOM + 1;
  }

  // ═══ 8. ULTRASONIC THICKNESS MEASUREMENT PARAMETERS ═══
  // The reference's 12-row label/value table — equipment and probe data
  // combined exactly as printed there (red Acceptance Criteria value).
  {
    sectionHeading(sectionNum("Ultrasonic Thickness Measurement Parameters"),
      "Ultrasonic Thickness Measurement Parameters");
    ensureSpace(120);
    const paramRows: UtGovParameterRow[] = utGovParameterRows(state.parameters);
    const widths = [230, USABLE_W - 230];
    const rows: GridRow[] = paramRows.map((r) => ({
      cells: [
        { text: r.label, bold: true, align: "left" as GridAlign },
        { text: r.value, align: "left" as GridAlign, red: !!r.red },
      ],
    }));
    drawGrid(widths, rows, { size: BODY_PT, minRowH: 26, onNewPage: () => { addUtGovPage(); } });
    curY += 10;
  }
  // ═══ 9. ASNT NDT UT L-2 CERTIFICATES — two side by side, no borders ═══
  {
    sectionHeading(sectionNum("ASNT NDT UT L-2 Certificates"), "ASNT NDT UT L-2 Certificates");
    const certs = photosIn("CERT_ASNT_L2");
    if (certs.length === 0) {
      doc.font(FONT_ITALIC).fontSize(BODY_PT).fillColor("#2b2b2b");
      doc.text("No ASNT NDT UT L-2 certificates uploaded yet.", MARGIN, curY + 4, { width: USABLE_W, lineBreak: false });
      curY += 30;
      doc.fillColor("#000");
    } else {
      // Exactly ONE certificate per page, original upload order, fitted
      // inside the page (aspect ratio preserved — no cropping, stretching
      // captions or filenames).
      for (let i = 0; i < certs.length; i++) {
        if (i > 0) addUtGovPage();
        const slotH = CONTENT_BOTTOM - curY - 8;
        const buf = await loadPhoto(certs[i].id);
        if (buf) {
          try {
            const dims = imageSize(buf, doc);
            if (dims.w > 0 && dims.h > 0) {
              const fit = fitInside(dims.w, dims.h, USABLE_W - 8, Math.max(60, slotH));
              doc.image(buf, MARGIN + (USABLE_W - fit.w) / 2, curY + Math.max(0, (slotH - fit.h) / 2), { width: fit.w, height: fit.h });
            } else {
              doc.image(buf, MARGIN, curY, { fit: [USABLE_W, Math.max(60, slotH)], align: "center", valign: "center" });
            }
          } catch { /* skip */ }
        }
        curY = CONTENT_BOTTOM + 1;
      }
    }
  }

    // ═══ 10. UT INSTRUMENT CALIBRATION CERTIFICATE — centred, no borders ═══
  {
    sectionHeading(sectionNum("UT Instrument Calibration Certificate"), "UT Instrument Calibration Certificate");
    const certs = photosIn("CERT_INSTRUMENT");
    if (certs.length === 0) {
      doc.font(FONT_ITALIC).fontSize(BODY_PT).fillColor("#2b2b2b");
      doc.text("No UT instrument calibration certificate uploaded yet.", MARGIN, curY + 4, { width: USABLE_W, lineBreak: false });
      curY += 30;
      doc.fillColor("#000");
    } else {
      // Exactly ONE calibration certificate per page.
      for (let i = 0; i < certs.length; i++) {
        if (i > 0) addUtGovPage();
        const slotH = CONTENT_BOTTOM - curY - 8;
        const buf = await loadPhoto(certs[i].id);
        if (buf) {
          try {
            const dims = imageSize(buf, doc);
            if (dims.w > 0 && dims.h > 0) {
              const fit = fitInside(dims.w, dims.h, USABLE_W - 8, Math.max(60, slotH));
              doc.image(buf, MARGIN + (USABLE_W - fit.w) / 2, curY + Math.max(0, (slotH - fit.h) / 2), { width: fit.w, height: fit.h });
            } else {
              doc.image(buf, MARGIN, curY, { fit: [USABLE_W, Math.max(60, slotH)], align: "center", valign: "center" });
            }
          } catch { /* skip */ }
        }
        curY = CONTENT_BOTTOM + 1;
      }
    }
  }

    // (Every page received its header + footer when created.)
  onPageCount(pageNo);
  doc.end();
}


