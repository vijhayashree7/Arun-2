// ─── Metro report PDF generation ───
// Four independent generators reproducing the four official Metro
// reference documents (portrait A4):
//   METRO_MPT   — Magnetic Particle Inspection Report
//   METRO_DPT   — Dye Penetrant Inspection Report
//   METRO_UT    — Ultrasonic Test Report
//   METRO_WPQT  — Welding Performance Qualification Test certificate
//
// Common rules (client requirement):
//   • Only the Arun Tech (service) logo — no client logo, no empty
//     client-logo box, on every Metro report. Piping/Vessel/Tank PDFs
//     keep their own header behaviour (untouched in pipeline-report.ts).
//   • Bordered-grid layout mirroring the reference sheets, with vertical
//     merges where the references merge cells.
//   • Inspection Photographs gallery: 2×3 grid per page, aspect ratio
//     preserved (drawPhotoCell fits, never stretches), unlimited photos,
//     automatic additional pages.
//   • The WPQT certificate photograph box holds exactly one photo.
import PDFDocument from "pdfkit";
import type PDFKit from "pdfkit";
import { join } from "path";
import { existsSync, readFileSync } from "fs";
import { db } from "@/lib/db";
import { readHiddenResultCols } from "@/lib/metro-result-columns";
import { minutesDisplay, readUtCustomColumns, withMetroHeaderValues, wpqtCertificateStatement, METRO_COMPANY_NAME, METRO_COMPANY_ADDRESS } from "@/lib/metro-form";
import {
  FONT_REGULAR,
  FONT_BOLD,
  MARGIN,
  findServiceLogo,
  loadEmbeddableImage,
  drawPhotoCell,
  CALIBRI_REGULAR,
  CALIBRI_BOLD,
  CALIBRI_ITALIC,
  CALIBRI_BOLD_ITALIC,
} from "./pipeline-report";
import {
  DPT_SURFACE_CONDITION_KEYS,
  DPT_STAGE_KEYS,
  WPQT_WELD_DETAIL_ROWS,
  type MetroMptRow,
  type MetroDptRow,
  type MetroUtRow,
} from "@/lib/metro-form";

type Doc = PDFKit.PDFDocument;

const PAGE_W = 595.28; // A4 portrait
const PAGE_H = 841.89;
const M = 30; // page margin
// Light-blue header fill for ALL table header rows — the same shade used
// by the piping/vessel/tank PDF generator (TABLE_HEADER_BG there) and by
// the reference screenshot, so every report type shares one table style.
const TABLE_HEADER_BG = "#f1f4f9";
const CONTENT_W = PAGE_W - 2 * M;
// Company header values come from the single source of truth in metro-form.ts
// (METRO_COMPANY_NAME / METRO_COMPANY_ADDRESS) so the editor banner and every
// PDF export can never disagree. Local aliases keep the drawing code readable.
const COMPANY_NAME = METRO_COMPANY_NAME;
const COMPANY_ADDRESS = METRO_COMPANY_ADDRESS;

// ─── Small drawing helpers ────────────────────────────────────────────

function registerFonts(doc: Doc) {
  const dir = join(process.env.WORKSPACE_ROOT || process.cwd(), "node_modules", "geist", "dist", "fonts", "geist-sans");
  const reg = join(dir, "Geist-Regular.ttf");
  const bold = join(dir, "Geist-Bold.ttf");
  if (existsSync(reg)) doc.registerFont("GeistSans", reg);
  if (existsSync(bold)) doc.registerFont("GeistSans-Bold", bold);
  // Calibri-metric (Carlito) faces — FONT_REGULAR/FONT_BOLD resolve to the
  // "Calibri*" names when the system Carlito files exist, and every other
  // PDF generator registers those aliases before use. Metro was the only
  // module missing this (audit 2026-12-15: ENOENT 'Calibri-Bold' on every
  // Metro PDF download).
  if (existsSync(CALIBRI_REGULAR)) doc.registerFont("Calibri", CALIBRI_REGULAR);
  if (existsSync(CALIBRI_BOLD)) doc.registerFont("Calibri-Bold", CALIBRI_BOLD);
  if (existsSync(CALIBRI_ITALIC)) doc.registerFont("Calibri-Italic", CALIBRI_ITALIC);
  if (existsSync(CALIBRI_BOLD_ITALIC)) doc.registerFont("Calibri-BoldItalic", CALIBRI_BOLD_ITALIC);
}

function setFont(doc: Doc, bold: boolean, size: number) {
  doc.font(bold ? FONT_BOLD : FONT_REGULAR).fontSize(size);
}

/** Measure the wrapped height of text inside a cell width. */
function textH(doc: Doc, text: string, w: number, size: number, bold: boolean): number {
  setFont(doc, bold, size);
  if (!text) return size * 1.25;
  return doc.heightOfString(text, { width: w });
}

interface CellOpts {
  bold?: boolean;
  size?: number;
  align?: "left" | "center";
  fill?: string;
  valign?: "top" | "center";
}

/** Draw one bordered cell with wrapped text (vertically centered by default). */
function cell(doc: Doc, x: number, y: number, w: number, h: number, text: string, opts: CellOpts = {}) {
  // Body / table / field / description text is standardised to Calibri 10 pt
  // across all four Metro reports (client request 2026-12-16). Headings and
  // important labels keep their own (larger) sizes passed via opts.size.
  const size = opts.size ?? 10;
  const bold = opts.bold ?? false;
  const align = opts.align ?? "center";
  if (opts.fill) doc.save().rect(x, y, w, h).fill(opts.fill).restore();
  doc.rect(x, y, w, h).stroke("#555");
  setFont(doc, bold, size);
  doc.fillColor("#000");
  const th = textH(doc, text, w - 6, size, bold);
  const ty = opts.valign === "top" ? y + 3 : y + Math.max(2, (h - th) / 2);
  doc.text(text || "", x + 3, ty, { width: w - 6, align, lineBreak: true });
}

/** Height a cell needs for its text (plus borders/padding). */
function cellH(doc: Doc, text: string, w: number, opts: CellOpts = {}): number {
  const size = opts.size ?? 10;
  return Math.max(16, textH(doc, text, w - 6, size, opts.bold ?? false) + 6);
}

/**
 * Largest font size ≤ `size` at which `text` still fits on ONE line inside
 * width `w` (floored at 6.5pt). Used for the manually typed report number:
 * the box keeps its original fixed dimensions and the value never wraps,
 * expands the row or distorts the cover layout — the exact entered value
 * is always preserved.
 */
function fitOneLineSize(doc: Doc, text: string, w: number, size: number, bold = false): number {
  let s = size;
  setFont(doc, bold, s);
  while (s > 6.5 && text && doc.widthOfString(text) > w - 6) {
    s = Math.max(6.5, Math.round((s - 0.5) * 2) / 2);
    setFont(doc, bold, s);
  }
  return s;
}

/** Draw the service logo fitted inside a bordered box (no fallback box art).
 *  The box carries a COMPLETE rectangular border (top, bottom, left, right
 *  all visible — restored 2026-12-16). The heading row starts AFTER the
 *  logo column (see headerBlock), so no border line crosses the logo
 *  image; the logo box's right edge coincides with the name / address /
 *  heading cells' left border, closing the header block cleanly. */
function logoBox(doc: Doc, x: number, y: number, w: number, h: number) {
  const logoPath = findServiceLogo();
  if (logoPath) {
    try {
      doc.image(logoPath, x + 3, y + 3, { fit: [w - 6, h - 6], align: "center", valign: "center" });
    } catch {
      setFont(doc, true, 9);
      doc.text("ARUNTECH", x + 3, y + h / 2 - 6, { width: w - 6, align: "center" });
    }
  } else {
    setFont(doc, true, 9);
    doc.text("ARUNTECH", x + 3, y + h / 2 - 6, { width: w - 6, align: "center" });
  }
  doc.rect(x, y, w, h).stroke("#555");
}

/**
 * Reference-style header block: logo cell on the left spanning the
 * company-name and address rows, then a full-width heading row.
 * The heading row starts after the logo column so its top border never
 * crosses the logo image; the full-width separator under the header is
 * still closed by the first content row's own top borders.
 * Returns the y position after the header.
 */
function headerBlock(doc: Doc, y: number, heading: string, withAddress: boolean, logoW = 92): number {
  const nameH = 22;
  const addrH = withAddress ? 20 : 0;
  const headH = 20;
  const totalH = nameH + addrH + headH;
  logoBox(doc, M, y, logoW, totalH);
  cell(doc, M + logoW, y, CONTENT_W - logoW, nameH, COMPANY_NAME, { bold: true, size: 11 });
  if (withAddress) {
    cell(doc, M + logoW, y + nameH, CONTENT_W - logoW, addrH, COMPANY_ADDRESS, { size: 10 });
  }
  cell(doc, M + logoW, y + nameH + addrH, CONTENT_W - logoW, headH, heading, { bold: true, size: 10.5 });
  return y + totalH;
}

// ─── Data table with vertical merges ──────────────────────────────────

export interface MetroTableCol {
  key: string;
  label: string;
  w: number;
  /** Merge vertically across consecutive rows with the same value. */
  merge?: boolean;
  align?: "left" | "center";
}

interface TableRow {
  [key: string]: string | number | undefined;
}

/**
 * Draw the results table: bordered header row, data rows with per-row
 * heights from wrapped content, and vertical merges for `merge` columns
 * when consecutive rows share an identical value (as in the reference
 * documents). Breaks to a new page when a row doesn't fit, repeating
 * the header. Returns end y.
 */
function dataTable(
  doc: Doc,
  y: number,
  cols: MetroTableCol[],
  rows: TableRow[],
  opts: { rowFontSize?: number; maxRowY?: number; onNewPage?: () => number; width?: number } = {},
): number {
  // Alignment correction (2026-12-16): the table ALWAYS spans exactly
  // `width` (default: the full content width). Column widths are scaled
  // proportionally first, so the table's left and right boundaries line up
  // with the bordered tables above and below it instead of ending short
  // (the fixed per-column widths used to sum to less than CONTENT_W).
  const targetW = opts.width ?? CONTENT_W;
  const totalW = cols.reduce((s, c) => s + c.w, 0);
  if (totalW > 0 && Math.abs(totalW - targetW) > 0.5) {
    const k = targetW / totalW;
    for (const c of cols) c.w = c.w * k;
  }
  const size = opts.rowFontSize ?? 8.5;
  const maxRowY = opts.maxRowY ?? PAGE_H - M;
  const headerH = Math.max(...cols.map((c) => cellH(doc, c.label, c.w, { bold: true, size: 10 })), 18);

  const drawHeader = (atY: number) => {
    let x = M;
    for (const c of cols) {
      cell(doc, x, atY, c.w, headerH, c.label, { bold: true, size: 10, fill: TABLE_HEADER_BG });
      x += c.w;
    }
  };

  let pageTop = 0;
  if (y + headerH + 22 > maxRowY) {
    if (opts.onNewPage) pageTop = opts.onNewPage();
  } else {
    pageTop = y;
  }
  drawHeader(pageTop);
  let cursor = pageTop + headerH;

  // Precompute row heights + merge spans.
  const heights = rows.map((r) => {
    let h = 16;
    for (const c of cols) {
      const v = String(r[c.key] ?? "");
      h = Math.max(h, cellH(doc, v, c.w, { size, align: c.align }));
    }
    return h;
  });
  const mergeKey = (r: TableRow, c: MetroTableCol) => (c.merge ? String(r[c.key] ?? "") : "");

  let i = 0;
  while (i < rows.length) {
    // Height of the merge block starting at i (merge columns share the
    // tallest run of identical values; simpler rule: extend the block
    // while every mergeable column either keeps its value or the block
    // keeps the FIRST row's values — the references merge whole groups).
    let span = 1;
    let blockH = heights[i];
    while (i + span < rows.length) {
      const nextH = blockH + heights[i + span];
      if (cursor + nextH > maxRowY) break;
      let mergeable = true;
      for (const c of cols) {
        if (!c.merge) continue;
        if (mergeKey(rows[i + span], c) !== "" && mergeKey(rows[i + span], c) !== mergeKey(rows[i], c)) {
          // different explicit value → stop merging this column's block
          mergeable = false;
        }
      }
      if (!mergeable) break;
      blockH = nextH;
      span += 1;
    }
    if (cursor + blockH > maxRowY && opts.onNewPage) {
      pageTop = opts.onNewPage();
      drawHeader(pageTop);
      cursor = pageTop + headerH;
      continue; // recompute the block on the fresh page
    }
    // Draw data cells row by row; mergeable columns only draw once per block.
    let rowY = cursor;
    const drawnMerge: Record<string, boolean> = {};
    for (let r = 0; r < span; r++) {
      const row = rows[i + r];
      let x = M;
      for (const c of cols) {
        if (c.merge && r > 0) { x += c.w; continue; }
        const v = String(row[c.key] ?? "");
        const h = c.merge ? blockH : heights[i + r];
        if (c.merge && drawnMerge[c.key]) { x += c.w; continue; }
        if (c.merge) {
          // Skip drawing if a later row in the block has a different
          // explicit value for this column (cell split) — draw per-row then.
          let uniform = true;
          for (let k = 0; k < span; k++) {
            const kv = mergeKey(rows[i + k], c);
            if (kv !== "" && kv !== mergeKey(row, c)) { uniform = false; break; }
          }
          if (!uniform) {
            // Draw this column per-row within the block (no merge).
            for (let k = 0; k < span; k++) {
              const vv = String(rows[i + k][c.key] ?? "");
              cell(doc, x, rowY, c.w, heights[i + k], vv, { size, align: c.align ?? "center" });
            }
            drawnMerge[c.key] = true;
            x += c.w;
            continue;
          }
          cell(doc, x, rowY, c.w, h, v, { size, align: c.align ?? "center", valign: "center" });
          drawnMerge[c.key] = true;
        } else {
          cell(doc, x, rowY, c.w, h, v, { size, align: c.align ?? "center" });
        }
        x += c.w;
      }
      rowY += heights[i + r];
    }
    cursor += blockH;
    i += span;
  }
  return cursor;
}

/**
 * Full-width labelled info row — used for the free-text
 * "Location" field on all four Metro reports.
 * Never breaks the reference layout (drawn as its own bordered row).
 */
function infoRowStrip(doc: Doc, y: number, label: string, value: string, labelW = 150): number {
  const h = Math.max(18, cellH(doc, value, CONTENT_W - labelW - 6, { size: 10 }));
  const maxRowY = PAGE_H - M;
  if (y + h > maxRowY) {
    doc.addPage();
    y = M;
  }
  cell(doc, M, y, labelW, h, label, { bold: true, size: 10 });
  cell(doc, M + labelW, y, CONTENT_W - labelW, h, value, { size: 10, align: "left" });
  return y + h;
}

/** Full-width bordered strip (conclusion note / notice row). */
function noteStrip(doc: Doc, y: number, text: string, size = 8.5, bold = false): number {
  const h = cellH(doc, text, CONTENT_W - 6, { size, bold });
  // Long conclusions wrap (cellH grows with the text) — but a strip that
  // no longer fits the page must break instead of crossing the footer.
  const maxRowY = PAGE_H - M;
  if (y + h > maxRowY) {
    doc.addPage();
    y = M;
  }
  cell(doc, M, y, CONTENT_W, h, text, { size, bold, align: "left", valign: "center" });
  return y + h;
}

// ─── Photographs gallery (2×3 per page, aspect preserved) ─────────────

interface PhotoLike {
  id: string;
  fileName: string;
  filePath: string;
  caption: string | null;
  mimeType: string;
}

/**
 * Inspection-photograph gallery — the SAME layout as the Piping, Vessel
 * and Tank reports (pipeline-report.ts renderPhotosGallery): exactly six
 * photographs per A4 page in a 2-column × 3-row grid with 12pt gaps, and
 * the identical caption treatment — a two-line centred caption strip at
 * the TOP of each combined bordered cell (bold "Figure N" on its own
 * line, the user's caption in Title Case centred beneath it), with the
 * photograph fitted below inside the same border (aspect ratio preserved,
 * never stretched or cropped). An uploaded filename is never shown; an
 * empty caption shows only the automatic figure number. Upload order is
 * preserved, numbering continues sequentially across pages, and every
 * gallery page uses identical geometry so rows never cross the margin.
 *
 * Returns the bottom y of the last drawn row so the caller can pin the
 * sign-off block underneath it (after ALL photographs).
 */
async function photoGallery(doc: Doc, photos: PhotoLike[], heading: string): Promise<number> {
  if (!photos.length) return M;
  const PHOTOS_PER_PAGE = 6;
  const GRID_COLS = 2;
  const GRID_ROWS = 3;
  const gapX = 12;  // same gaps as the Piping / Vessel / Tank galleries
  const gapY = 12;
  const captionH = 36; // two-line centred caption strip (figure no. + caption)
  const preHeadingGap = 8;
  const headingH = 20; // heading line + gap below it
  const contentBottom = PAGE_H - M; // uniform bottom margin on every page
  const gridTop = M + preHeadingGap + headingH;
  const rowH = Math.floor((contentBottom - gridTop - (GRID_ROWS - 1) * gapY) / GRID_ROWS);
  const cellW = Math.floor((CONTENT_W - (GRID_COLS - 1) * gapX) / GRID_COLS);
  const gridW = GRID_COLS * cellW + (GRID_COLS - 1) * gapX;
  const gridOffsetX = Math.max(0, Math.floor((CONTENT_W - gridW) / 2));
  const photoBoxH = rowH - captionH;

  const bufs: Array<Buffer | null> = [];
  for (const ph of photos) bufs.push(await loadEmbeddableImage(ph.filePath));

  let lastBottom = M;
  for (let start = 0; start < photos.length; start += PHOTOS_PER_PAGE) {
    doc.addPage();
    const y = M + preHeadingGap;
    setFont(doc, true, 10);
    doc.fillColor("#000");
    doc.text(start === 0 ? heading : `${heading} (cont.)`, M, y + 2);
    const gridY = y + headingH;
    const group = photos.slice(start, start + PHOTOS_PER_PAGE);
    for (let g = 0; g < group.length; g++) {
      const col = g % GRID_COLS;
      const row = Math.floor(g / GRID_COLS);
      const px = M + gridOffsetX + col * (cellW + gapX);
      const py = gridY + row * (rowH + gapY);
      drawPhotoCell(doc, group[g] as never, px, py, cellW, photoBoxH, FONT_REGULAR, bufs[start + g], {
        figureNo: start + g + 1,
        hideFilenameFallback: true,
        combinedBorder: true,
        centeredCaption: true,
        captionStripH: captionH,
      });
    }
    const rowsUsed = Math.ceil(group.length / GRID_COLS);
    lastBottom = gridY + rowsUsed * rowH + (rowsUsed - 1) * gapY;
  }
  return lastBottom;
}

// ─── Value helpers ────────────────────────────────────────────────────

type Rec = Record<string, unknown>;
/** Read a field from the form state — supports dotted paths ("signOff.inspectedName"). */
const S = (state: Rec, key: string): string => {
  let v: unknown = state;
  for (const part of key.split(".")) {
    if (v === null || v === undefined || typeof v !== "object") {
      v = undefined;
      break;
    }
    v = (v as Rec)[part];
  }
  if (v === undefined || v === null) return "";
  return String(v);
};
const Other = (state: Rec, key: string, otherKey: string): string => {
  const v = S(state, key);
  if (v === "Other" || v === "other") return S(state, otherKey) || "Other";
  return v;
};

function fmtDate(v: string | Date | null | undefined): string {
  if (!v) return "";
  const d = typeof v === "string" ? new Date(v) : v;
  if (isNaN(d.getTime())) return typeof v === "string" ? v : "";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}.${mm}.${d.getFullYear()}`;
}

// ─── MPT generator ────────────────────────────────────────────────────

function mptColumns(): MetroTableCol[] {
  return [
    { key: "sl", label: "Sl.No", w: 30 },
    { key: "strutId", label: "Strut Id", w: 58 },
    { key: "partNo", label: "Part No", w: 52 },
    { key: "description", label: "Description", w: 98, align: "left" },
    { key: "type", label: "Type", w: 58, merge: true },
    { key: "moc", label: "MOC", w: 44, merge: true },
    { key: "joint", label: "Joint", w: 44, merge: true },
    { key: "meter", label: "Meter", w: 38, merge: true },
    { key: "result", label: "Result", w: 58, merge: true },
    { key: "remarks", label: "Remarks", w: 43, merge: true },
  ];
}

async function generateMpt(doc: Doc, report: Rec, state: Rec, photos: PhotoLike[], clientName: string) {
  let y = headerBlock(doc, M, "MAGNETIC PARTICLE INSPECTION REPORT", true);
  const infoSize = 10;

  // Row 1: CLIENT (2-line block) | YOKE TYPE (spans 2 rows)
  const clientL1 = S(state, "clientLine1") || String(report.clientName ?? "");
  const clientL2 = S(state, "clientLine2");
  const clientH = cellH(doc, clientL1, 200, { size: infoSize }) + (clientL2 ? cellH(doc, clientL2, 200, { size: infoSize }) : 0);
  const yokeVal = Other(state, "yokeType", "yokeTypeOther");
  const row1H = Math.max(clientH + (clientL2 ? 0 : 0), cellH(doc, yokeVal, 150, { size: infoSize }), 30);
  cell(doc, M, y, 70, row1H, "CLIENT", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  const clientCellH = clientL2 ? clientH : row1H;
  if (clientL2) {
    cell(doc, M + 70, y, 200, cellH(doc, clientL1, 194, { size: infoSize }), clientL1, { size: infoSize });
    cell(doc, M + 70, y + cellH(doc, clientL1, 194, { size: infoSize }), 200, row1H - cellH(doc, clientL1, 194, { size: infoSize }), clientL2, { size: infoSize, bold: true });
  } else {
    cell(doc, M + 70, y, 200, row1H, clientL1, { size: infoSize });
  }
  cell(doc, M + 270, y, 100, row1H, "YOKE\nTYPE", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 370, y, CONTENT_W - 370, row1H, yokeVal, { size: infoSize, bold: true });
  y += row1H;

  // Row 2: Type of Instrument | Magnetic Medium | Report No.
  // The report-number box keeps its original fixed dimensions: the row
  // height never depends on the typed value and fitOneLineSize shrinks the
  // font just enough that even a long manually entered number stays on one
  // line inside the box — no expansion, no wrapping, no layout distortion.
  const mptReportNo = S(state, "reportNo");
  const rnW = CONTENT_W - 440;
  const rnSize = fitOneLineSize(doc, mptReportNo, rnW, infoSize);
  const r2 = Math.max(
    cellH(doc, S(state, "typeOfInstrument"), 120, { size: infoSize }),
    cellH(doc, Other(state, "magneticMedium", "magneticMediumOther"), 90, { size: infoSize }),
    cellH(doc, "Type of Instrument", 70, { bold: true, size: infoSize }),
    cellH(doc, "Magnetic Medium", 80, { bold: true, size: infoSize }),
    cellH(doc, "Report No.", 70, { bold: true, size: infoSize }),
    24,
  );
  cell(doc, M, y, 70, r2, "Type of Instrument", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 70, y, 120, r2, S(state, "typeOfInstrument"), { size: infoSize });
  cell(doc, M + 190, y, 80, r2, "Magnetic Medium", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 270, y, 100, r2, Other(state, "magneticMedium", "magneticMediumOther"), { size: infoSize });
  cell(doc, M + 370, y, 70, r2, "Report No.", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 440, y, rnW, r2, mptReportNo, { size: rnSize, align: "left" });
  y += r2;

  // Row 3: Instrument Sl.No | Contrast Medium | Inspection Date
  const r3 = Math.max(
    22,
    cellH(doc, "Instrument Sl.No", 70, { bold: true, size: infoSize }),
    cellH(doc, "Contrast Medium", 80, { bold: true, size: infoSize }),
    cellH(doc, "Inspection Date", 70, { bold: true, size: infoSize }),
    cellH(doc, S(state, "instrumentSlNo"), 120, { size: infoSize }),
    cellH(doc, Other(state, "contrastMedium", "contrastMediumOther"), 100, { size: infoSize }),
  );
  cell(doc, M, y, 70, r3, "Instrument Sl.No", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 70, y, 120, r3, S(state, "instrumentSlNo"), { size: infoSize });
  cell(doc, M + 190, y, 80, r3, "Contrast Medium", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 270, y, 100, r3, Other(state, "contrastMedium", "contrastMediumOther"), { size: infoSize });
  cell(doc, M + 370, y, 70, r3, "Inspection Date", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 440, y, CONTENT_W - 440, r3, fmtDate(S(state, "inspectionDate")), { size: infoSize });
  y += r3;

  // Row 4: Developer Make / Batch | Pole Spacing | Page No.
  const r4 = Math.max(
    22,
    cellH(doc, "Developer Make /\nBatch No", 70, { bold: true, size: infoSize }),
    cellH(doc, "Pole Spacing", 80, { bold: true, size: infoSize }),
    cellH(doc, "Page No.", 70, { bold: true, size: infoSize }),
    cellH(doc, S(state, "developerMakeBatch"), 120, { size: infoSize }),
    cellH(doc, Other(state, "poleSpacing", "poleSpacingOther"), 100, { size: infoSize }),
    cellH(doc, S(state, "pageNo"), 100, { size: infoSize }),
  );
  cell(doc, M, y, 70, r4, "Developer Make /\nBatch No", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 70, y, 120, r4, S(state, "developerMakeBatch"), { size: infoSize });
  cell(doc, M + 190, y, 80, r4, "Pole Spacing", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 270, y, 100, r4, Other(state, "poleSpacing", "poleSpacingOther"), { size: infoSize });
  cell(doc, M + 370, y, 70, r4, "Page No.", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 440, y, CONTENT_W - 440, r4, S(state, "pageNo"), { size: infoSize });
  y += r4;

  // Row 5: Type of Current | Surface Condition | Item Description
  const curVal = Other(state, "typeOfCurrent", "typeOfCurrentOther");
  const surfVal = Other(state, "surfaceCondition", "surfaceConditionOther");
  const itemDesc = S(state, "itemDescription");
  const r5 = Math.max(
    30,
    cellH(doc, itemDesc, CONTENT_W - 440 - 6, { size: infoSize }),
    cellH(doc, "Type of Current", 70, { bold: true, size: infoSize }),
    cellH(doc, "Surface Condition", 80, { bold: true, size: infoSize }),
    cellH(doc, "Item\nDescription", 70, { bold: true, size: infoSize }),
  );
  cell(doc, M, y, 70, r5, "Type of Current", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 70, y, 120, r5, curVal, { size: infoSize });
  cell(doc, M + 190, y, 80, r5, "Surface Condition", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 270, y, 100, r5, surfVal, { size: infoSize });
  cell(doc, M + 370, y, 70, r5, "Item\nDescription", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 440, y, CONTENT_W - 440, r5, itemDesc, { size: infoSize, align: "left" });
  y += r5;

  // Row 6: Demagnetize | Surface Temperature | Test Procedure
  const tempVal = Other(state, "surfaceTemperature", "surfaceTemperatureOther");
  const procVal = S(state, "testProcedure");
  const r6 = Math.max(
    30,
    cellH(doc, procVal, CONTENT_W - 440 - 6, { size: infoSize }),
    cellH(doc, "Demagnetize", 70, { bold: true, size: infoSize }),
    cellH(doc, "Surface Temperature", 80, { bold: true, size: infoSize }),
    cellH(doc, "Test Procedure", 70, { bold: true, size: infoSize }),
  );
  cell(doc, M, y, 70, r6, "Demagnetize", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 70, y, 120, r6, S(state, "demagnetize"), { size: infoSize });
  cell(doc, M + 190, y, 80, r6, "Surface Temperature", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 270, y, 100, r6, tempVal, { size: infoSize });
  cell(doc, M + 370, y, 70, r6, "Test Procedure", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 440, y, CONTENT_W - 440, r6, procVal, { size: infoSize, align: "left" });
  y += r6;

  // Record-level location typed at creation (legacy rows fall back to the plant name)
  const recLocation = String(report.location ?? "").trim() || String((report.plant as Rec | undefined)?.name ?? "").trim();
  y = infoRowStrip(doc, y + 2, "Location", recLocation);

  // Results table
  const rows = (Array.isArray(state.rows) ? state.rows : []) as Rec[];
  const tableRows: TableRow[] = rows.map((r, idx) => ({
    sl: String(idx + 1),
    strutId: String(r.strutId ?? ""),
    partNo: String(r.partNo ?? ""),
    description: String(r.description ?? ""),
    type: String(r.type ?? ""),
    moc: String(r.moc ?? ""),
    joint: String(r.joint ?? ""),
    meter: String(r.meter ?? ""),
    result: String(r.result ?? ""),
    remarks: String(r.remarks ?? ""),
  }));
  const maxRowY = PAGE_H - M;
  // Hidden removable columns (formState.hiddenResultColumns): the same list
  // hides columns in the form editor, the preview and here. Row data is
  // untouched — only the rendered columns change. Remaining widths are
  // scaled so the table still fills the full original width.
  const hiddenCols = readHiddenResultCols(state);
  const allCols = mptColumns();
  const mptCols = allCols.filter((c) => !hiddenCols.includes(c.key));
  const wScale = allCols.length !== mptCols.length
    ? allCols.reduce((s, c) => s + c.w, 0) / mptCols.reduce((s, c) => s + c.w, 0)
    : 1;
  for (const c of mptCols) c.w = c.w * wScale;
  y = dataTable(doc, y, mptCols, tableRows, {
    maxRowY,
    onNewPage: () => {
      doc.addPage();
      return M;
    },
  });

  // Conclusion strip — printed only when the user actually entered a
  // conclusion. A cleared/deleted conclusion stays cleared in the final
  // report (the old hard-coded "no significant defect" sentence used to be
  // restored here even after the user deleted it).
  const mptConclusion = S(state, "conclusion");
  if (mptConclusion) {
    y = noteStrip(doc, y + 2, mptConclusion);
  }

  // Inspection Photographs — pages of their own; the sign-off block is
  // then pinned to the bottom of the FINAL page (never between
  // photographs, never hard-coded to a page number).
  let lastContentY = y;
  if (photos.length) {
    lastContentY = await photoGallery(doc, photos, "Inspection Photographs");
  }
  pinSignOffToPageBottom(
    doc,
    lastContentY,
    signOffTotalH(doc, "Inspected by Arun Tech", S(state, "signOff.approvedByHeading") || `Reviewed by ${clientName}`),
    (atY) =>
      drawSignOff(doc, atY, {
        leftHeading: "Inspected by Arun Tech",
        rightHeading: S(state, "signOff.approvedByHeading") || `Reviewed by ${clientName}`,
        inspectedName: S(state, "signOff.inspectedName"),
        inspectedDate: S(state, "signOff.inspectedDate"),
        approvedName: S(state, "signOff.approvedName"),
        approvedDate: S(state, "signOff.approvedDate"),
      }),
  );
}

// ─── Two-column sign-off block (MPT / DPT — the reference format, also
//     used by Metro UT and Metro WPQT) ─────────────────────────────────

/** Exact block height for the given headings (the heading row grows for
 *  long client names — same measure as drawSignOff uses). */
function signOffHeadH(doc: Doc, leftHeading: string, rightHeading: string): number {
  return Math.max(
    20,
    cellH(doc, leftHeading, (CONTENT_W - 90) / 2 - 6, { bold: true, size: 10 }),
    cellH(doc, rightHeading, (CONTENT_W - 90) / 2 - 6, { bold: true, size: 10 }),
  );
}
const signOffTotalH = (doc: Doc, leftHeading: string, rightHeading: string): number =>
  signOffHeadH(doc, leftHeading, rightHeading) + 24 * 3 + 4;

/**
 * Pin a sign-off block flush to the bottom margin of the FINAL page.
 * The block always sits at the bottom (footer-style, consistent bottom
 * spacing). When the last content (e.g. the final photograph row) leaves
 * insufficient space, the ENTIRE block moves together to a fresh page and
 * is pinned to that page's bottom instead — it never overlaps content,
 * never splits, and is never hard-coded to a page number.
 */
function pinSignOffToPageBottom(
  doc: Doc,
  lastContentY: number,
  totalH: number,
  draw: (y: number) => void,
): void {
  const blockTop = PAGE_H - M - totalH;
  let atY = blockTop;
  if (lastContentY + 8 > blockTop) {
    doc.addPage();
    atY = PAGE_H - M - totalH;
  }
  draw(atY);
}

function drawSignOff(
  doc: Doc,
  y: number,
  o: { leftHeading: string; rightHeading: string; inspectedName: string; inspectedDate: string; approvedName: string; approvedDate: string },
): number {
  // Heading cells grow with a long client-derived heading (e.g.
  // "Reviewed by Cem India Projects Limited") — same borders and
  // typography, the row simply gets taller instead of overflowing.
  const headH = signOffHeadH(doc, o.leftHeading, o.rightHeading);
  const rowH = 24;
  const colW = (CONTENT_W - 90) / 2;
  // Page placement is decided by the caller (pinSignOffToPageBottom): the
  // sign-off is pinned to the bottom of the final page after all photos.
  cell(doc, M, y, 90, headH, "", { size: 10 });
  cell(doc, M + 90, y, colW, headH, o.leftHeading, { bold: true, size: 10 });
  cell(doc, M + 90 + colW, y, colW, headH, o.rightHeading, { bold: true, size: 10 });
  cell(doc, M, y + headH, 90, rowH, "Name", { bold: true, size: 10 });
  cell(doc, M + 90, y + headH, colW, rowH, o.inspectedName, { size: 10, align: "left", valign: "center" });
  cell(doc, M + 90 + colW, y + headH, colW, rowH, o.approvedName, { size: 10, align: "left", valign: "center" });
  cell(doc, M, y + headH + rowH, 90, rowH, "Signature", { bold: true, size: 10 });
  cell(doc, M + 90, y + headH + rowH, colW, rowH, "", {});
  cell(doc, M + 90 + colW, y + headH + rowH, colW, rowH, "", {});
  cell(doc, M, y + headH + rowH * 2, 90, rowH, "Date", { bold: true, size: 10 });
  cell(doc, M + 90, y + headH + rowH * 2, colW, rowH, o.inspectedDate, { size: 10 });
  cell(doc, M + 90 + colW, y + headH + rowH * 2, colW, rowH, o.approvedDate, { size: 10 });
  return y + headH + rowH * 3 + 4;
}

// ─── DPT generator ────────────────────────────────────────────────────

async function generateDpt(doc: Doc, report: Rec, state: Rec, photos: PhotoLike[], clientName: string) {
  let y = headerBlock(doc, M, "DYE PENETRANT INSPECTION REPORT", true);
  const infoSize = 10;
  const halfW = CONTENT_W / 2;

  // CLIENT | Report No. (fixed box, auto-fit one line)
  const clientL1 = S(state, "clientLine1") || clientName;
  const dptReportNo = S(state, "reportNo");
  const dptRnW = halfW - 62;
  const dptRnSize = fitOneLineSize(doc, dptReportNo, dptRnW, infoSize);
  const r1 = Math.max(cellH(doc, clientL1, halfW - 70 - 6, { size: infoSize }), 26);
  cell(doc, M, y, 70, r1, "CLIENT :", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 70, y, halfW - 70, r1, clientL1, { size: infoSize });
  cell(doc, M + halfW, y, 62, r1, "Report No.", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + halfW + 62, y, dptRnW, r1, dptReportNo, { size: dptRnSize, align: "left" });
  y += r1;

  // Sub Contract | Date
  const r2 = 20;
  cell(doc, M, y, 70, r2, "Sub Contract:", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 70, y, halfW - 70, r2, S(state, "subContract"), { size: infoSize });
  cell(doc, M + halfW, y, 62, r2, "Date", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + halfW + 62, y, halfW - 62, r2, S(state, "date"), { size: infoSize });
  y += r2;

  // Cleaner Make | Penetrant Time | Location
  const locVal = S(state, "location");
  const r3 = Math.max(30, cellH(doc, locVal, CONTENT_W - 70 - 80 - 90 - 6, { size: infoSize }));
  cell(doc, M, y, 70, r3, "Cleaner Make", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 70, y, 80, r3, S(state, "cleanerMake"), { size: infoSize });
  cell(doc, M + 150, y, 90, r3, "Penetrant Time", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  // The stored value is the user-entered NUMBER — the fixed "min" unit is
  // appended here ("10" → "10 min"). Legacy "10 MIN" strings normalize to
  // the same display.
  cell(doc, M + 240, y, 90, r3, minutesDisplay(S(state, "penetrantTime")), { size: infoSize });
  cell(doc, M + 330, y, 55, r3, "Location", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 385, y, CONTENT_W - 385, r3, locVal, { size: infoSize, align: "left" });
  y += r3;

  // Penetrant Make | Developing Time | Date of Inspection
  const r4 = Math.max(
    22,
    cellH(doc, S(state, "dateOfInspection"), CONTENT_W - 385 - 6, { size: infoSize }),
    cellH(doc, "Date of Inspection", 55, { bold: true, size: infoSize }),
    cellH(doc, "Penetrant Make", 70, { bold: true, size: infoSize }),
    cellH(doc, "Developing Time", 90, { bold: true, size: infoSize }),
  );
  cell(doc, M, y, 70, r4, "Penetrant Make", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 70, y, 80, r4, S(state, "penetrantMake"), { size: infoSize });
  cell(doc, M + 150, y, 90, r4, "Developing Time", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 240, y, 90, r4, minutesDisplay(S(state, "developingTime")), { size: infoSize });
  cell(doc, M + 330, y, 55, r4, "Date of Inspection", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 385, y, CONTENT_W - 385, r4, fmtDate(S(state, "dateOfInspection")), { size: infoSize, align: "left" });
  y += r4;

  // Developer Make | — | Inspection Request No
  // Right-hand label/value columns share the SAME boundaries as rows 3-4
  // (label at M+330 w=55, value at M+385) so the columns line up across
  // the info table (2026-12-16 alignment correction).
  const r5 = Math.max(
    20,
    cellH(doc, "Developer Make", 70, { bold: true, size: infoSize }),
    cellH(doc, "Inspection Request No", 55, { bold: true, size: infoSize }),
  );
  cell(doc, M, y, 70, r5, "Developer Make", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 70, y, 80, r5, S(state, "developerMake"), { size: infoSize });
  cell(doc, M + 150, y, 90, r5, "", { size: infoSize });
  cell(doc, M + 240, y, 90, r5, "", { size: infoSize });
  cell(doc, M + 330, y, 55, r5, "Inspection Request No", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 385, y, CONTENT_W - 385, r5, S(state, "inspectionRequestNo"), { size: infoSize });
  y += r5;

  // Material selection row
  const matVal = Other(state, "material", "materialOther");
  const matLine = `Carbon Steel ${matVal === "Carbon Steel" ? "✓" : "/"}  /    Mild Steel ${matVal === "Mild Steel" ? "✓" : "/"}  /    Stainless Steel ${matVal === "Stainless Steel" ? "✓" : "/"}  /    OTHER ${matVal === "Carbon Steel" || matVal === "Mild Steel" || matVal === "Stainless Steel" ? "" : `( ${matVal} ) ✓`}`;
  const rMat = 20;
  cell(doc, M, y, 160, rMat, "Material:", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  cell(doc, M + 160, y, CONTENT_W - 160, rMat, matLine, { size: infoSize, align: "left" });
  y += rMat;

  // Record-level location typed at creation (legacy rows fall back to the plant name)
  const recLocation = String(report.location ?? "").trim() || String((report.plant as Rec | undefined)?.name ?? "").trim();
  y = infoRowStrip(doc, y + 2, "Location", recLocation);

  // SURFACE CONDITION grid (3 rows × 3 pairs) + right info column
  const sc = (state.surfaceCondition ?? {}) as Rec;
  const scVal = (k: string): string => String(sc[k] ?? "N/A");
  const condKeys = DPT_SURFACE_CONDITION_KEYS.filter((k) => k !== "Other");
  const rightRows: Array<[string, string]> = [
    ["Acceptance Standard", S(state, "acceptanceStandard")],
    ["Surface Temperature", S(state, "surfaceTemperature")],
    ["Weld Type/ Configuration", S(state, "weldTypeConfiguration")],
  ];
  const labelW = 105;
  const gridW = CONTENT_W - labelW - 130;
  const colW3 = gridW / 3;
  const scRowH = Math.max(20, ...rightRows.map(([l, v]) => Math.max(cellH(doc, l, 100, { size: infoSize }), cellH(doc, v, 60, { size: infoSize }))));
  const scTotalH = scRowH * 3;
  const gridAvailW = gridW;
  cell(doc, M, y, labelW, scTotalH, "SURFACE CONDITION", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  for (let i = 0; i < 3; i++) {
    const gy = y + i * scRowH;
    for (let j = 0; j < 3; j++) {
      const key = condKeys[i * 3 + j];
      if (!key) continue;
      const gx = M + labelW + j * colW3;
      cell(doc, gx, gy, colW3 / 2, scRowH, key, { size: infoSize });
      cell(doc, gx + colW3 / 2, gy, colW3 / 2, scRowH, scVal(key), { size: infoSize });
    }
    const [rl, rv] = rightRows[i];
    cell(doc, M + labelW + gridW, gy, 80, scRowH, rl, { bold: true, size: infoSize });
    cell(doc, M + labelW + gridW + 80, gy, 50, scRowH, rv, { size: infoSize });
  }
  y += scTotalH;

  // STAGE OF EXAMINATION grid (3 rows × 2 pairs)
  const st = (state.stage ?? {}) as Rec;
  const stVal = (k: string): string => {
    const v = String(st[k] ?? "N/A");
    if (k === "Other") return S(state, "stageOther") || v;
    return v;
  };
  const stageRows: Array<[string, string, string, string]> = [
    [DPT_STAGE_KEYS[0], stVal(DPT_STAGE_KEYS[0]), DPT_STAGE_KEYS[2], stVal(DPT_STAGE_KEYS[2])],
    [DPT_STAGE_KEYS[1], stVal(DPT_STAGE_KEYS[1]), DPT_STAGE_KEYS[3], stVal(DPT_STAGE_KEYS[3])],
    [DPT_STAGE_KEYS[4], stVal(DPT_STAGE_KEYS[4]), "", ""],
  ];
  const stRowH = 20;
  const stTotalH = stRowH * 3;
  cell(doc, M, y, 260, stTotalH, "STAGE OF EXAMINATION", { bold: true, size: infoSize, fill: TABLE_HEADER_BG });
  const stColW = (CONTENT_W - 260) / 4;
  for (let i = 0; i < 3; i++) {
    const [l1, v1, l2, v2] = stageRows[i];
    const gy = y + i * stRowH;
    cell(doc, M + 260, gy, stColW, stRowH, l1, { size: infoSize });
    cell(doc, M + 260 + stColW, gy, stColW, stRowH, v1, { size: infoSize });
    cell(doc, M + 260 + stColW * 2, gy, stColW, stRowH, l2, { size: infoSize });
    cell(doc, M + 260 + stColW * 3, gy, stColW, stRowH, v2, { size: infoSize });
  }
  y += stTotalH;

  // EXAMINATION RESULTS heading
  const headH = 18;
  cell(doc, M, y, CONTENT_W, headH, "EXAMINATION RESULTS", { bold: true, size: 9.5 });
  y += headH;

  const cols: MetroTableCol[] = [
    { key: "sl", label: "Sl.No", w: 30 },
    { key: "walerLevel", label: "Waler Level", w: 88, merge: true },
    { key: "strutId", label: "Strut ID", w: 58 },
    { key: "qty", label: "Qty", w: 28 },
    { key: "description", label: "Description", w: 92, align: "left" },
    { key: "type", label: "Type", w: 56, merge: true },
    { key: "moc", label: "MOC", w: 40, merge: true },
    { key: "result", label: "Result", w: 62, merge: true },
    { key: "remarks", label: "Remarks", w: 69, merge: true },
  ];
  // Hidden removable columns — same list as the form editor and preview;
  // remaining widths scale so the table still fills the original width.
  {
    const hidden = readHiddenResultCols(state);
    if (hidden.length > 0) {
      const full = cols.reduce((s, c) => s + c.w, 0);
      const kept = cols.filter((c) => !hidden.includes(c.key));
      const scale = full / kept.reduce((s, c) => s + c.w, 0);
      for (const c of kept) c.w = c.w * scale;
      cols.length = 0;
      cols.push(...kept);
    }
  }
  const rows = (Array.isArray(state.rows) ? state.rows : []) as Rec[];
  const tableRows: TableRow[] = rows.map((r, idx) => ({
    sl: String(idx + 1),
    walerLevel: String(r.walerLevel ?? ""),
    strutId: String(r.strutId ?? ""),
    qty: String(r.qty ?? ""),
    description: String(r.description ?? ""),
    type: String(r.type ?? ""),
    moc: String(r.moc ?? ""),
    result: String(r.result ?? ""),
    remarks: String(r.remarks ?? ""),
  }));
  y = dataTable(doc, y, cols, tableRows, {
    maxRowY: PAGE_H - M,
    onNewPage: () => {
      doc.addPage();
      return M;
    },
  });

  // Inspection Photographs first (pages of their own); the approvals
  // sign-off block is then pinned to the bottom of the FINAL page.
  let lastContentY = y;
  if (photos.length) {
    lastContentY = await photoGallery(doc, photos, "Inspection Photographs");
  }
  const dptLeft = S(state, "inspectedByHeading") || "Inspected & Reviewed by Arun Tech Industrial Services Pvt Ltd";
  const dptRight = S(state, "approvedByHeading") || `Approved by ${clientName}`;
  pinSignOffToPageBottom(doc, lastContentY, signOffTotalH(doc, dptLeft, dptRight), (atY) =>
    drawSignOff(doc, atY, {
      leftHeading: dptLeft,
      rightHeading: dptRight,
      inspectedName: S(state, "inspectedName"),
      inspectedDate: S(state, "approvalDate"),
      approvedName: S(state, "approvedName"),
      approvedDate: S(state, "approvalDate"),
    }),
  );
}

// ─── UT generator ─────────────────────────────────────────────────────

async function generateUt(doc: Doc, report: Rec, state: Rec, photos: PhotoLike[], clientName: string) {
  let y = headerBlock(doc, M, "ULTRASONIC TEST REPORT", true);
  const infoSize = 10;
  const halfW = CONTENT_W / 2;

  const rows2: Array<[string, string, string, string]> = [
    ["Client:", S(state, "client"), "Test Report No:", S(state, "testReportNo")],
    ["Sub Contract:", S(state, "subContract"), "Test Date:", fmtDate(S(state, "testDate"))],
    ["Project:", S(state, "project"), "Material:", S(state, "material")],
    ["Job Location:", S(state, "jobLocation"), "Couplant:", S(state, "couplant")],
    ["Job Description:", S(state, "jobDescription"), "Reference Documents:", S(state, "referenceDocuments")],
  ];
  // Info rows; "Test Report No:" keeps a fixed-height box — the value is
  // auto-fitted to one line instead of growing the row.
  for (const [l1, v1, l2, v2] of rows2) {
    const isRn = l2 === "Test Report No:";
    const rnSz = isRn ? fitOneLineSize(doc, v2, halfW - 110, infoSize) : infoSize;
    const h = Math.max(
      17,
      cellH(doc, v1, halfW - 90 - 6, { size: infoSize }),
      ...(isRn ? [] : [cellH(doc, v2, halfW - 110 - 6, { size: infoSize })]),
    );
    cell(doc, M, y, 90, h, l1, { bold: true, size: infoSize, align: "left", valign: "top" });
    cell(doc, M + 90, y, halfW - 90, h, v1, { size: infoSize, align: "left", valign: "top" });
    cell(doc, M + halfW, y, 110, h, l2, { bold: true, size: infoSize, align: "left", valign: "top" });
    cell(doc, M + halfW + 110, y, halfW - 110, h, v2, { size: rnSz, align: "left", valign: "top" });
    y += h;
  }
  // UT Procedure No | value spans wide
  const hProc = 17;
  cell(doc, M, y, 90, hProc, "UT Procedure No:", { bold: true, size: infoSize, align: "left" });
  cell(doc, M + 90, y, CONTENT_W - 90, hProc, S(state, "utProcedureNo"), { size: infoSize, align: "center" });
  y += hProc;
  const hAcc = 17;
  cell(doc, M, y, 90, hAcc, "Acceptance Standard:", { bold: true, size: infoSize, align: "left" });
  cell(doc, M + 90, y, CONTENT_W - 90, hAcc, S(state, "acceptanceStandard"), { size: infoSize, align: "center" });
  y += hAcc;

  // Record-level location typed at creation (legacy rows fall back to the plant name)
  const recLocation = String(report.location ?? "").trim() || String((report.plant as Rec | undefined)?.name ?? "").trim();
  y = infoRowStrip(doc, y + 3, "Location", recLocation);

  // UFD Details
  y = noteStrip(doc, y + 4, "UFD Details:", 9, true);
  const ufd = (state.ufd ?? {}) as Rec;
  const ufdCols = [
    { key: "equipmentType", label: "Equipment type", w: 110 },
    { key: "machineMake", label: "Machine Make", w: 105 },
    { key: "model", label: "Model", w: 95 },
    { key: "machineSrNo", label: "M/c Sr.No.", w: 105 },
    { key: "calibrationDueDate", label: "Calibration Due Date", w: CONTENT_W - 415 },
  ];
  const ufdVals: TableRow = {
    equipmentType: S(ufd, "equipmentType"),
    machineMake: S(ufd, "machineMake"),
    model: S(ufd, "model"),
    machineSrNo: S(ufd, "machineSrNo"),
    calibrationDueDate: fmtDate(S(ufd, "calibrationDueDate")),
  };
  const ufdHeaderH = Math.max(...ufdCols.map((c) => cellH(doc, c.label, c.w, { bold: true, size: 10 })));
  let ux = M;
  for (const c of ufdCols) {
    cell(doc, ux, y, c.w, ufdHeaderH, c.label, { bold: true, size: 10 });
    ux += c.w;
  }
  y += ufdHeaderH;
  const ufdRowH = Math.max(...ufdCols.map((c) => cellH(doc, String(ufdVals[c.key] ?? ""), c.w, { size: infoSize })), 17);
  ux = M;
  for (const c of ufdCols) {
    cell(doc, ux, y, c.w, ufdRowH, String(ufdVals[c.key] ?? ""), { size: infoSize });
    ux += c.w;
  }
  y += ufdRowH;

  // Test probe details
  y = noteStrip(doc, y + 4, "Test probe details:", 9, true);
  const probeCols: MetroTableCol[] = [
    { key: "probeType", label: "Probe Type", w: 88 },
    { key: "probeAngle", label: "Probe Angle", w: 52 },
    { key: "frequency", label: "Frequency", w: 55 },
    { key: "size", label: "Size", w: 55 },
    { key: "probeNo", label: "Probe No", w: 70 },
    { key: "range", label: "Range", w: 45 },
    { key: "referenceDb", label: "Reference dB", w: 78 },
    { key: "scanningDb", label: "Scanning dB", w: 80 },
  ];
  const probes = (Array.isArray(state.probes) ? state.probes : []) as Rec[];
  const probeRows: TableRow[] = probes.map((p) => ({
    probeType: String(p.probeType ?? ""),
    probeAngle: String(p.probeAngle ?? ""),
    frequency: String(p.frequency ?? ""),
    size: String(p.size ?? ""),
    probeNo: String(p.probeNo ?? ""),
    range: String(p.range ?? ""),
    referenceDb: String(p.referenceDb ?? ""),
    scanningDb: String(p.scanningDb ?? ""),
  }));
  y = dataTable(doc, y, probeCols, probeRows, {
    maxRowY: PAGE_H - M,
    onNewPage: () => {
      doc.addPage();
      return M;
    },
  });

  // Scanning Details
  y = noteStrip(doc, y + 4, "Scanning Details:", 9, true);
  const sc = (state.scanning ?? {}) as Rec;
  const flawVal = S(sc, "flawSizingTechnique") === "Other" ? S(sc, "flawSizingOther") : S(sc, "flawSizingTechnique");
  const scanRows: Array<[string, string, string, string]> = [
    ["Calibration Block (DAC Block)", S(sc, "calibrationBlock"), "Reference Level:", S(sc, "referenceLevel")],
    ["Extent of Examination:", S(sc, "extentOfExamination"), "", ""],
    ["Surface Condition:", S(sc, "surfaceCondition"), "Flaw Sizing Tech:", flawVal],
  ];
  const scanLabelW = 175;
  const scanValW = 145;
  for (const [l1, v1, l2, v2] of scanRows) {
    const h = Math.max(18, cellH(doc, v1, scanValW - 6, { size: infoSize }), cellH(doc, v2, CONTENT_W - scanLabelW - scanValW - 110 - 6, { size: infoSize }));
    cell(doc, M, y, scanLabelW, h, l1, { bold: true, size: infoSize });
    cell(doc, M + scanLabelW, y, scanValW, h, v1, { size: infoSize });
    if (l2) {
      cell(doc, M + scanLabelW + scanValW, y, 110, h, l2, { bold: true, size: infoSize });
      cell(doc, M + scanLabelW + scanValW + 110, y, CONTENT_W - scanLabelW - scanValW - 110, h, v2, { size: infoSize });
    } else {
      cell(doc, M + scanLabelW + scanValW, y, CONTENT_W - scanLabelW - scanValW, h, "", {});
    }
    y += h;
  }

  // Test Results (the heading strip is drawn just before the table below,
  // after the portrait/landscape page decision, so it always sits on the
  // same page as the table)
  const resCols: MetroTableCol[] = [
    { key: "sl", label: "Sl.No", w: 32 },
    { key: "description", label: "Description", w: 100, align: "left" },
    { key: "numberOfJoints", label: "No.of. Joints", w: 55 },
    { key: "thickness", label: "Thickness", w: 62, merge: true },
    { key: "weldType", label: "WeldType", w: 62, merge: true },
    { key: "moc", label: "MOC", w: 45, merge: true },
    { key: "totalMeter", label: "Total meter", w: 55 },
    { key: "result", label: "Results", w: 112, merge: true },
  ];
  const resRows = (Array.isArray(state.rows) ? state.rows : []) as Rec[];
  // Custom "Add Column" columns (UT form) — appended after the fixed
  // columns; values live in each row's `custom` map keyed by column id.
  const customCols = readUtCustomColumns(state);
  // A4 landscape geometry for an over-wide results table (long side becomes
  // the page width, short side the height).
  const LAND_CONTENT_W = PAGE_H - 2 * M;
  const LAND_PAGE_H = PAGE_W;
  const tableRows: TableRow[] = resRows.map((r, idx) => {
    const cu = (r.custom as Rec | undefined) ?? {};
    const row: TableRow = {
      sl: String(idx + 1),
      description: String(r.description ?? ""),
      numberOfJoints: String(r.numberOfJoints ?? ""),
      thickness: String(r.thickness ?? ""),
      weldType: String(r.weldType ?? ""),
      moc: String(r.moc ?? ""),
      totalMeter: String(r.totalMeter ?? ""),
      result: String(r.result ?? ""),
    };
    for (const c of customCols) row[`c_${c.id}`] = String(cu[c.id] ?? "");
    return row;
  });
  const cols: MetroTableCol[] = [
    ...resCols.map((c) => ({ ...c })),
    ...customCols.map((c) => ({ key: `c_${c.id}`, label: c.label, w: 42 })),
  ];
  // Width strategy: unchanged when the desired widths fit the content
  // width. Otherwise columns are shrunk — but never below their minimum
  // readable width (the longest header/value word must fit on one line so
  // headings never break mid-word) — and if even those minimums cannot fit
  // a portrait page, the results table moves to a landscape page so nothing
  // is ever cut off. The note / sign-off blocks that follow return to a
  // portrait page.
  const fontW = (s: string, bold: boolean) => {
    setFont(doc, bold, 8.5);
    return doc.widthOfString(s);
  };
  const minW = cols.map((c) => {
    const words = [c.label, ...tableRows.map((r) => String(r[c.key] ?? ""))]
      .flatMap((v) => v.split(/\s+/)).filter(Boolean);
    return Math.min(Math.max(14, ...words.map((w) => fontW(w, true))) + 8, CONTENT_W);
  });
  let availW = CONTENT_W;
  let pageH = PAGE_H;
  if (minW.reduce((s, m) => s + m, 0) > CONTENT_W) {
    // Minimum readable widths exceed portrait → landscape results table.
    doc.addPage({ size: "A4", layout: "landscape", margin: 0 });
    y = M;
    availW = LAND_CONTENT_W;
    pageH = LAND_PAGE_H;
  }
  // Heading strip — full content width of the current page orientation.
  if (availW !== CONTENT_W) {
    const headH = 18;
    cell(doc, M, y + 4, LAND_CONTENT_W, headH, "Test Results:", { bold: true, size: 10 });
    y += headH + 4;
  } else {
    y = noteStrip(doc, y + 4, "Test Results:", 9, true);
  }
  // Start from the larger of desired / minimum width per column, then
  // distribute any remaining excess across the slack (columns never go
  // below their minimum, so headings never break mid-word).
  const targets = cols.map((c, i) => Math.max(c.w, minW[i]));
  const targetW = targets.reduce((s, t) => s + t, 0);
  if (targetW > availW) {
    const excess = targetW - availW;
    const slack = targets.map((t, i) => Math.max(0, t - minW[i]));
    const totalSlack = slack.reduce((s, m) => s + m, 0);
    if (totalSlack >= excess) {
      for (let i = 0; i < cols.length; i++) cols[i].w = targets[i] - excess * (slack[i] / totalSlack);
    } else {
      for (let i = 0; i < cols.length; i++) cols[i].w = minW[i];
    }
  }
  y = dataTable(doc, y, cols, tableRows, {
    maxRowY: pageH - M,
    width: availW,
    onNewPage: () => {
      doc.addPage(availW !== CONTENT_W ? { size: "A4", layout: "landscape", margin: 0 } : undefined);
      return M;
    },
  });
  if (availW !== CONTENT_W) {
    doc.addPage({ size: "A4", layout: "portrait", margin: 0 });
    y = M;
  }

  // Note — printed only when the user entered one (a deleted note stays
  // deleted in the final report).
  const utNote = S(state, "note");
  if (utNote) {
    y = noteStrip(doc, y + 2, `Note: ${utNote}`, 8.5, true);
  }

  // Inspection Photographs first (pages of their own); the sign-off block
  // is then pinned to the bottom of the final page.
  let lastContentY = y;
  if (photos.length) {
    lastContentY = await photoGallery(doc, photos, "Inspection Photographs");
  }
  // Sign-off — the SAME two-column block as Metro DPT / MPT (reference
  // format): "Inspected by Arun Tech" | "Reviewed by <client>", with
  // Name / Signature / Date rows. The previous "INSPECTED BY" single-row
  // block was replaced by this shared implementation.
  const utLeft = S(state, "inspectedByHeading") || "Inspected by Arun Tech";
  const utRight = S(state, "approvedByHeading") || `Reviewed by ${clientName}`;
  pinSignOffToPageBottom(doc, lastContentY, signOffTotalH(doc, utLeft, utRight), (atY) =>
    drawSignOff(doc, atY, {
      leftHeading: utLeft,
      rightHeading: utRight,
      inspectedName: S(state, "inspectedName"),
      inspectedDate: S(state, "inspectedDate"),
      approvedName: S(state, "approvedName"),
      approvedDate: S(state, "approvedDate"),
    }),
  );
}

// ─── WPQT generator ───────────────────────────────────────────────────

async function generateWpqt(doc: Doc, report: Rec, state: Rec, galleryPhotos: PhotoLike[], certPhoto: PhotoLike | null, clientName: string) {
  // Header: logo + company name + address + heading — the SAME headerBlock
  // call as MPT/DPT/UT (withAddress: true) so all four Metro reports share
  // one consistent company header (client request 2026-12-16). Only the
  // heading text is WPQT-specific.
  let y = headerBlock(doc, M, "WELDING PERFORMANCE QUALIFICATION TEST", true);
  const infoSize = 10;
  const halfW = CONTENT_W / 2;

  const rows2: Array<[string, string, string, string]> = [
    ["Sub-Contractor Ref:", S(state, "subContractorRef"), "Report No", S(state, "reportNo")],
    ["Company", S(state, "company"), "Date", S(state, "date")],
    ["Project Title", S(state, "projectTitle"), "Location", S(state, "location")],
  ];
  for (const [l1, v1, l2, v2] of rows2) {
    // "Report No" keeps a fixed-height box — the value is auto-fitted to
    // one line instead of growing the row.
    const isRn = l2 === "Report No";
    const rnSz = isRn ? fitOneLineSize(doc, v2, halfW - 70, infoSize) : infoSize;
    const h = Math.max(
      18,
      cellH(doc, v1, halfW - 105 - 6, { size: infoSize }),
      ...(isRn ? [] : [cellH(doc, v2, halfW - 70 - 6, { size: infoSize })]),
    );
    cell(doc, M, y, 105, h, l1, { bold: true, size: infoSize, align: "left" });
    cell(doc, M + 105, y, halfW - 105, h, v1, { size: infoSize, align: "left" });
    cell(doc, M + halfW, y, 70, h, l2, { bold: true, size: infoSize });
    cell(doc, M + halfW + 70, y, halfW - 70, h, v2, { size: rnSz });
    y += h;
  }

  // Record-level location typed at creation (legacy rows fall back to the plant name)
  const recLocation = String(report.location ?? "").trim() || String((report.plant as Rec | undefined)?.name ?? "").trim();
  y = infoRowStrip(doc, y + 3, "Location", recLocation);

  // Welder Approval Test Certificate heading
  const certHeadH = 18;
  y += 4;
  cell(doc, M, y, CONTENT_W, certHeadH, "Welder Approval Test Certificate as per BS 4871 and BS 4872 PART 1", { bold: true, size: 9.5 });
  y += certHeadH;

  // Welder details (left, 7 rows) + single photo box (right)
  const detailRows: Array<[string, string]> = [
    ["Welding Procedure Specification", S(state, "weldingProcedureSpecification")],
    ["Reference No", S(state, "referenceNo")],
    ["Welder's Name", S(state, "welderName")],
    ["Identification", S(state, "identification")],
    ["Date and Place of Test", S(state, "dateAndPlaceOfTest")],
    ["Employer", S(state, "employer")],
    ["Code / Testing Standard", S(state, "codeTestingStandard")],
  ];
  const detailLabelW = 130;
  const detailValW = CONTENT_W - detailLabelW - 170;
  const photoBoxW = 170;
  const detailsH = detailRows.reduce((acc, [l, v]) => acc + Math.max(17, cellH(doc, v, detailValW - 6, { size: infoSize }), cellH(doc, l, detailLabelW - 6, { size: infoSize })), 0);
  const blockH = Math.max(detailsH, 150);
  let dy = y;
  for (const [l, v] of detailRows) {
    const h = Math.max(17, cellH(doc, v, detailValW - 6, { size: infoSize }), cellH(doc, l, detailLabelW - 6, { size: infoSize }));
    cell(doc, M, dy, detailLabelW, h, l, { size: infoSize, align: "left" });
    cell(doc, M + detailLabelW, dy, detailValW, h, v, { size: infoSize, align: "left" });
    dy += h;
  }
  // Fill the remaining detail column height with empty bordered rows.
  if (dy < y + blockH) {
    cell(doc, M, dy, detailLabelW, y + blockH - dy, "", {});
    cell(doc, M + detailLabelW, dy, detailValW, y + blockH - dy, "", {});
  }
  // Dedicated single-photo box (right side, spans the welder details).
  doc.rect(M + CONTENT_W - photoBoxW, y, photoBoxW, blockH).stroke("#555");
  if (certPhoto && existsSync(certPhoto.filePath)) {
    try {
      const buf = readFileSync(certPhoto.filePath);
      doc.image(buf, M + CONTENT_W - photoBoxW + 4, y + 4, {
        fit: [photoBoxW - 8, blockH - 8],
        align: "center",
        valign: "center",
      });
    } catch { /* leave the box empty */ }
  }
  y += blockH;

  // Weld Test Details table (Description | Weld Test Details | Range)
  const wdHeadH = 18;
  y += 6;
  const wdCols: MetroTableCol[] = [
    { key: "description", label: "Description", w: 190 },
    { key: "details", label: "Weld Test Details", w: CONTENT_W - 190 - 190 },
    { key: "range", label: "Range of Application", w: 190 },
  ];
  const wdRows = (Array.isArray(state.weldDetails) ? state.weldDetails : []) as Rec[];
  const wdTableRows: TableRow[] = wdRows.map((r, i) => ({
    description: String(r.description ?? WPQT_WELD_DETAIL_ROWS[i] ?? ""),
    details: String(r.details ?? ""),
    range: String(r.range ?? ""),
  }));
  y = dataTable(doc, y, wdCols, wdTableRows, {
    maxRowY: PAGE_H - M,
    onNewPage: () => {
      doc.addPage();
      return M;
    },
  });

  // NDT Test and Report Details
  y += 6;
  const ndtHeadH = 18;
  cell(doc, M, y, 190, ndtHeadH, "Type of NDT Test & Report No.", { bold: true, size: 10 });
  cell(doc, M + 190, y, CONTENT_W - 190 - 190, ndtHeadH, "Test Result", { bold: true, size: 10 });
  cell(doc, M + CONTENT_W - 190, y, 190, ndtHeadH, "", { bold: true, size: 10 });
  y += ndtHeadH;
  const ndtValH = Math.max(
    24,
    cellH(doc, S(state, "ndtTestTypeAndReportNo"), 184, { size: infoSize }),
    cellH(doc, S(state, "ndtTestResult"), CONTENT_W - 380 - 6, { size: infoSize }),
  );
  cell(doc, M, y, 190, ndtValH, S(state, "ndtTestTypeAndReportNo"), { size: infoSize, align: "left" });
  cell(doc, M + 190, y, CONTENT_W - 190 - 190, ndtValH, S(state, "ndtTestResult"), { size: infoSize });
  cell(doc, M + CONTENT_W - 190, y, 190, ndtValH, "", {});
  y += ndtValH;

  // Issue and validity
  y += 6;
  const ivHeadH = 18;
  const ivW = CONTENT_W / 3;
  cell(doc, M, y, ivW, ivHeadH, "Date of Issue", { bold: true, size: 10 });
  cell(doc, M + ivW, y, ivW, ivHeadH, "Location", { bold: true, size: 10 });
  cell(doc, M + ivW * 2, y, ivW, ivHeadH, "Validity", { bold: true, size: 10 });
  y += ivHeadH;
  const ivValH = 18;
  cell(doc, M, y, ivW, ivValH, S(state, "dateOfIssue"), { size: infoSize });
  cell(doc, M + ivW, y, ivW, ivValH, S(state, "issueLocation"), { size: infoSize });
  cell(doc, M + ivW * 2, y, ivW, ivValH, S(state, "validity"), { size: infoSize });
  y += ivValH;

  // Certificate statement — FIXED declaration (client request 2026-12-16):
  // the statement is derived from the selected client name (wpqtCertificateStatement),
  // never the manually editable state value. The employee cannot modify or
  // delete it; changing the client updates it immediately here and in the
  // editor. Renders read-only in the editor, live preview (this PDF) and the
  // Word export alike.
  const certStatement = wpqtCertificateStatement(clientName);
  const stH = Math.max(44, cellH(doc, certStatement, CONTENT_W - 10, { size: 10 }) + 8);
  cell(doc, M, y + 4, CONTENT_W, stH, certStatement, { size: 10, align: "left", valign: "top" });
  y += stH + 4;

  // Additional Inspection Photographs first (unlimited gallery, separate
  // from the single certificate photo box above); the sign-off block is
  // then pinned to the bottom of the FINAL page.
  let lastContentY = y;
  if (galleryPhotos.length) {
    lastContentY = await photoGallery(doc, galleryPhotos, "Inspection Photographs");
  }
  // Sign-off — the SAME two-column block as Metro DPT / MPT (reference
  // format): "Inspected by Arun Tech" | "Accepted by <client>", with
  // Name / Signature / Date rows. The previous rotated single-row
  // "Accepted by" block was replaced by this shared implementation; the
  // existing Accepted-By signatory data stays in the right column.
  const wpqtLeft = S(state, "inspectedByHeading") || "Inspected by Arun Tech";
  const wpqtRight = S(state, "acceptedByHeading") || `Accepted by ${clientName}`;
  pinSignOffToPageBottom(doc, lastContentY, signOffTotalH(doc, wpqtLeft, wpqtRight), (atY) =>
    drawSignOff(doc, atY, {
      leftHeading: wpqtLeft,
      rightHeading: wpqtRight,
      inspectedName: S(state, "inspectedName"),
      inspectedDate: S(state, "inspectedDate"),
      approvedName: S(state, "acceptedName"),
      approvedDate: S(state, "acceptedDate"),
    }),
  );
}

// ─── Main entry ───────────────────────────────────────────────────────

export async function generateMetroReportPdf(stream: NodeJS.WritableStream, reportId: string): Promise<void> {
  const report = await db.metroInspection.findUnique({
    where: { id: reportId },
    include: {
      client: { select: { name: true } },
      plant: { select: { name: true, location: true } },
      inspector: { select: { name: true } },
      photos: { orderBy: { sortOrder: "asc" } },
    },
  });
  if (!report) throw new Error(`Metro report ${reportId} not found`);

  let formState: Rec = {};
  try {
    formState = JSON.parse(report.formState ?? "{}") as Rec;
  } catch {
    formState = {};
  }
  // The Report Header (Client / Report Number / Location) is authoritative —
  // mirror those values into the per-type fields so the PDF always matches
  // the preview and the Report Header, even for reports saved before this
  // synchronization existed.
  formState = withMetroHeaderValues(report.reportType, formState, {
    reportNumber: report.reportNumber,
    location: report.location ?? "",
    clientName: report.client?.name ?? "",
  }) as Rec;

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: 0, bufferPages: true, autoFirstPage: false });
  doc.pipe(stream);
  registerFonts(doc);
  doc.addPage();

  const gallery = report.photos.filter((p) => p.category === "INSPECTION");
  const cert = report.photos.find((p) => p.category === "CERTIFICATE") ?? null;

  switch (report.reportType) {
    case "METRO_MPT":
      await generateMpt(doc, report as unknown as Rec, formState, gallery, report.client.name);
      break;
    case "METRO_DPT":
      await generateDpt(doc, report as unknown as Rec, formState, gallery, report.client.name);
      break;
    case "METRO_UT":
      await generateUt(doc, report as unknown as Rec, formState, gallery, report.client.name);
      break;
    case "METRO_WPQT":
      await generateWpqt(doc, report as unknown as Rec, formState, gallery, cert, report.client.name);
      break;
    default:
      throw new Error(`Unknown Metro report type: ${report.reportType}`);
  }

  // Footer: page number on every page (bottom center). Each page uses its
  // own height/width — landscape pages (over-wide UT results tables) are
  // shorter than portrait ones, and a fixed portrait Y would fall outside
  // the page and spawn empty continuation pages.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const footW = doc.page.width - 2 * M;
    setFont(doc, false, 7.5);
    doc.fillColor("#666");
    doc.text(`Page ${i - range.start + 1}`, M, doc.page.height - 16, { width: footW, align: "center", lineBreak: false });
  }
  doc.fillColor("#000");

  doc.end();
  await new Promise<void>((resolve) => {
    stream.on("finish", () => resolve());
    stream.on("close", () => resolve());
  });
}
