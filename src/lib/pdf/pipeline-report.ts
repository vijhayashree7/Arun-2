// Server-side PDF generator for the Pipeline Thickness Measurement Report.
// Uses pdfkit (pure JS, no native deps) and the system `pdftoppm` binary
// (poppler-utils) to rasterize PDF drawing pages into PNG buffers.
//
// Design principles:
//   1. Header layout is fully deterministic — every y position is
//      calculated from the previous block's measured height plus an
//      explicit gap. No text is ever drawn at a "magic" y coordinate,
//      so the title can NEVER overlap the subtitle, logos, or info grid.
//   2. Orientation handling: pdfkit's `size` (a 2-element [w,h] array)
//      is the source of truth for page dimensions. We do NOT also pass
//      `layout: orientation`, because that flag tells pdfkit to swap
//      width/height — which (combined with the array form of `size`)
//      produced portrait dimensions even when landscape was requested.
//   3. Drawings appear BEFORE the measurement table. Each drawing image
//      (PNG/JPG/JPEG/WEBP) gets one full page, centered, preserving
//      aspect ratio. Each page of an uploaded PDF drawing is rasterized
//      via pdftoppm and embedded as a separate page, preserving the
//      source page's orientation and aspect ratio.
//   4. If no drawings are attached, the measurement table starts on the
//      same page as the header (if there's room) or on a fresh page.
//   5. Page order: cover/header → drawings (one per page) → measurement
//      table → inspection description → findings → comments → photos →
//      sign-off.

import { pipeDiaDisplay, pipeSizeLabel } from "../domain/pipe-standards";
import { displayWeldType, formatWithUnit } from "../dpt-units";
import { equipmentHeadingFor } from "../report-frontpage";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "../reviewed-by";
import { normalizeRlaShellCalc, computeRlaShell } from "../rla-shell-calc";
import { normalizeRlaDishCalc, computeRlaDish } from "../rla-dish-calc";
import { normalizeRlaNozzleCalc, computeRlaNozzle, NOZZLE_FORMULA_CITATION, TABLE_UG45_CITATION, UG16_B4_CITATION, UG16_B4_MIN_MM } from "../rla-nozzle-calc";
import { rlaCompanyLogoPath, rlaClientLogoPath } from "../rla-logos";
import PDFDocument from "pdfkit";
import type { Writable } from "stream";
import { PassThrough } from "stream";
import type {
  PipelineInspection,
  ThicknessMeasurement,
  VisualInspectionObservation,
  Client,
  Plant,
  User,
  ReportPhoto,
} from "@prisma/client";
import { readFileSync, existsSync, statSync } from "fs";
import { execFile } from "child_process";
import { promisify } from "util";
import { tmpdir } from "os";
import { join } from "path";
import { mkdtempSync, readdirSync, unlinkSync, rmdirSync } from "fs";
import {
  vutmMinOfSpots,
  vutmRowsFromReport,
  vutmWallLossPct,
  vutmWallLossDisplay,
  utmFormatMm,
  type VutmClockRow,
  type VesselOrientation,
} from "@/lib/vutm-rows";
import {
  resolveClientLogo,
  CLIENT_LOGO_DIR,
} from "@/lib/client-logo-mapping";
import {
  parseThicknessTablesConfig,
  DEFAULT_TABLE_ID,
  type ThicknessTableConfig,
} from "@/lib/thickness-tables";
import { fmtMeasurement } from "@/lib/measurement-utils";
import {
  HARDNESS_CUSTOM_SENTINEL,
  HARDNESS_MEASUREMENT_COLUMNS,
  hardnessColumnAverage,
  hardnessInstrumentType,
  hardnessUnit,
  type HardnessResultGroup,
  type HardnessFormState,
} from "@/lib/hardness-form";
import { matrixWidths, TABLE as HARDNESS_TABLE, FONTS as HARDNESS_FONTS } from "@/lib/hardness-layout";
// Shared front-page design source — ONE implementation for the downloaded
// PDF and the on-screen preview (requirement: the two must be identical).
import {
  REPORT_TYPE_TITLE,
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  FRONT_LOGO_BOX_PORTRAIT,
  FRONT_LOGO_BOX_LANDSCAPE,
  buildFrontPageInfoRows,
  type FrontPageInfoReport,
} from "@/lib/report-frontpage";
import { WORKSPACE_ROOT } from "@/lib/workspace-root";
import { resolveStoredFile } from "@/lib/storage-paths";

const execFileAsync = promisify(execFile);


// The former decorative footer-band image (report-footer-band.png — a
// screenshot that had been saved as the band asset and embedded at the
// bottom of every page of every report) was removed in full: reports now
// end cleanly above the page number. Content ceilings keep the exact
// values they always had, so no layout changes.

// ─── Fonts: Calibri everywhere ───
// Calibri is the standard font for the ENTIRE report — body paragraphs,
// headings, tables, sign-off blocks and captions. Calibri itself is not
// installed on this server, so the PDF embeds Carlito — the
// metric-compatible open clone (identical widths and line heights, so every
// width measurement that flows through the shared helpers stays exact).
// Carlito TTFs are subset-embedded into every exported PDF, so the output
// renders identically in viewers that have no Calibri installed. Geist
// TTFs remain a secondary embedded fallback; the built-in Helvetica faces
// are a last resort. Arial is never used.
export const CALIBRI_REGULAR = join(process.env.WORKSPACE_ROOT || process.cwd(), "assets", "fonts", "Carlito-Regular.ttf");
export const CALIBRI_BOLD = join(process.env.WORKSPACE_ROOT || process.cwd(), "assets", "fonts", "Carlito-Bold.ttf");
export const CALIBRI_ITALIC = join(process.env.WORKSPACE_ROOT || process.cwd(), "assets", "fonts", "Carlito-Italic.ttf");
export const CALIBRI_BOLD_ITALIC = join(process.env.WORKSPACE_ROOT || process.cwd(), "assets", "fonts", "Carlito-BoldItalic.ttf");

const GEIST_REGULAR = `${WORKSPACE_ROOT}/node_modules/geist/dist/fonts/geist-sans/Geist-Regular.ttf`;
const GEIST_BOLD = `${WORKSPACE_ROOT}/node_modules/geist/dist/fonts/geist-sans/Geist-Bold.ttf`;
const GEIST_MEDIUM = `${WORKSPACE_ROOT}/node_modules/geist/dist/fonts/geist-sans/Geist-Medium.ttf`;
const GEIST_ITALIC = `${WORKSPACE_ROOT}/node_modules/geist/dist/fonts/geist-sans/Geist-Italic.ttf`;
const GEIST_BOLD_ITALIC = `${WORKSPACE_ROOT}/node_modules/geist/dist/fonts/geist-sans/Geist-BoldItalic.ttf`;

export const FONT_REGULAR = existsSync(CALIBRI_REGULAR)
  ? "Calibri"
  : existsSync(GEIST_REGULAR) ? "GeistSans" : "Helvetica";
export const FONT_BOLD = existsSync(CALIBRI_BOLD)
  ? "Calibri-Bold"
  : existsSync(GEIST_BOLD) ? "GeistSans-Bold" : "Helvetica-Bold";
// Italic faces for rich-text runs (bold+italic / italic) — registered below.
export const FONT_ITALIC = existsSync(CALIBRI_ITALIC)
  ? "Calibri-Italic"
  : existsSync(GEIST_ITALIC) ? "GeistSans-Italic" : "Helvetica-Oblique";
export const FONT_BOLD_ITALIC = existsSync(CALIBRI_BOLD_ITALIC)
  ? "Calibri-BoldItalic"
  : existsSync(GEIST_BOLD_ITALIC) ? "GeistSans-BoldItalic" : "Helvetica-BoldOblique";

export const TABLE_FONT_REGULAR = existsSync(CALIBRI_REGULAR) ? "Calibri" : FONT_REGULAR;
export const TABLE_FONT_BOLD = existsSync(CALIBRI_BOLD) ? "Calibri-Bold" : FONT_BOLD;
export const TABLE_FONT_ITALIC = existsSync(CALIBRI_ITALIC) ? "Calibri-Italic" : FONT_ITALIC;
export const TABLE_FONT_BOLD_ITALIC = existsSync(CALIBRI_BOLD_ITALIC)
  ? "Calibri-BoldItalic"
  : FONT_BOLD_ITALIC;

// ─── Heading hierarchy: main section headings 16pt, subsection/table-group
// headings 14pt. Table headings and table contents keep their established
// compact engineering sizes (see the individual table helpers).
const FONT_SIZE_MAIN = 16;
const FONT_SIZE_SUB = 14;
const FONT_SIZE_BODY = 12.5;

// Client instruction: a small, CONSISTENT vertical gap between a section
// heading and the table directly below it. Every heading→table site in this
// generator advances exactly HEADING_TO_TABLE_TOP (30 pt) from the heading
// top to the table top — a 14 pt heading leaves ≈13 pt of clear space below
// its text — the SAME distance the VBT / ECT / RFET-family modules use, so
// the spacing looks identical in every non-Metro report. Headings followed
// by paragraphs, photographs or drawings keep their original spacing.
const HEADING_TO_TABLE_TOP = 30;
// 12 pt sub-headings that introduce a table use the same clear space
// (12 pt + 16 pt = 28 pt from the sub-heading top to the table top).
const SUBHEADING_TO_TABLE_TOP = 28;

// ─── Table of Contents entries (collected during the first render pass) ───
interface TocEntry {
  num: string;      // "1", "2.1", ...
  title: string;
  page: number;     // absolute page number where the heading is drawn
  level: 1 | 2 | 3;     // 1 = main section, 2 = subsection, 3 = sub-subsection
}

// Service company logo path (uploaded by admin via /api/settings/service-logo)
export function findServiceLogo(): string | null {
  const dir = `${WORKSPACE_ROOT}/storage/logos`;
  for (const ext of ["png", "jpg", "jpeg", "webp", "gif"]) {
    const p = join(dir, `service-company.${ext}`);
    if (existsSync(p)) return p;
  }
  return null;
}

// ─── Report type metadata ───
// The title is the only piece used directly by the PDF generator; the
// shortLabel / accent are used by the UI (not here).
type ReportType =
  | "PIPELINE_THICKNESS"
  | "PIPELINE_VISUAL"
  | "PIPELINE_CONDITION"
  | "PIPELINE_DPT"
  | "PIPELINE_MPT"
  | "PIPELINE_WELD_SCAN"
  | "VESSEL_DPT"
  | "VESSEL_MPT"
  | "VESSEL_WELD_SCAN"
  | "VESSEL_UTM"
  | "VESSEL_COMBINED"
  | "RLE"
  | "TANK_DPT"
  | "TANK_MPT"
  | "TANK_WELD_SCAN"
  | "TANK_UTM";

// REPORT_TYPE_TITLE now lives in @/lib/report-frontpage (shared with the
// preview so both surfaces always show the same Title Case report title,
// dynamically prefixed by equipment category: Piping / Vessel / Tank).

function getReportType(raw: any): ReportType {
  const v = String(raw ?? "PIPELINE_THICKNESS");
  if (
    v === "PIPELINE_VISUAL" ||
    v === "PIPELINE_CONDITION" ||
    v === "PIPELINE_DPT" ||
    v === "PIPELINE_MPT" ||
    v === "PIPELINE_WELD_SCAN" ||
    v === "VESSEL_DPT" ||
    v === "VESSEL_MPT" ||
    v === "VESSEL_WELD_SCAN" ||
    v === "VESSEL_UTM" ||
    v === "VESSEL_COMBINED" ||
    v === "RLE" ||
    v === "TANK_DPT" ||
    v === "TANK_MPT" ||
    v === "TANK_WELD_SCAN" ||
    v === "TANK_UTM"
  ) return v;
  return "PIPELINE_THICKNESS";
}

// Report types that DO NOT include engineering drawing uploads. For these
// types the PDF skips the drawing-pages section entirely and goes straight
// from the cover/findings to the inspection table.
// VESSEL_UTM and TANK_UTM were removed from this list: Vessel UT and
// Tank UT reports now carry Engineering Drawings like Piping UT Thickness
// (one page per drawing in the PDF, centered, aspect ratio preserved).
const NO_DRAWINGS_REPORT_TYPES: ReportType[] = [
  "PIPELINE_DPT",
  "PIPELINE_MPT",
  "PIPELINE_WELD_SCAN",
  "PIPELINE_CONDITION",
  "VESSEL_DPT",
  "VESSEL_MPT",
  "VESSEL_WELD_SCAN",
  // The Combined NDT report carries exactly the four client-specified
  // sections (UT / Weld Scan / MPT / DPT + their image sections) — no
  // engineering-drawings section, same as the individual DPT / MPT /
  // Weld Scan reports it composes.
  "VESSEL_COMBINED",
  // The RLE module composes the same four Vessel sections + the Hardness
  // Testing section — no engineering-drawings section, same as the
  // Combined NDT report.
  "RLE",
  "TANK_DPT",
  "TANK_MPT",
  "TANK_WELD_SCAN",
];

export interface LinkedDrawing {
  id: string;
  title: string;
  drawingNumber: string;
  drawingType: string;
  revisionNumber: string;
  fileName: string;
  filePath: string;
  fileExtension: string;
  mimeType: string;
  clientName?: string | null;
  plantName?: string | null;
  /** Editable per-report caption shown under the drawing in the PDF.
   *  Empty/null → the automatic default "Drawing <sequence>" is used. */
  caption?: string | null;
}

export interface PdfReportInput {
  report: PipelineInspection & {
    client: Pick<Client, "id" | "name" | "logoPath">;
    plant: Pick<Plant, "id" | "name" | "location" | "address">;
    inspector: Pick<User, "id" | "name" | "email">;
    approver: Pick<User, "id" | "name" | "email"> | null;
    reportPhotos?: ReportPhoto[];
    visualObservations?: VisualInspectionObservation[];
    certificates?: Array<{
      id: string;
      category: string;
      title: string;
      caption?: string | null;
      fileName: string;
      filePath: string;
      fileExtension: string;
      mimeType: string;
      sortOrder: number;
    }>;
    dptObservations?: Array<{
      id: string;
      serialNo: number;
      sortOrder: number;
      description: string | null;
      weldType: string | null;
      indicationSize?: string | null;
      result: string;
      remarks: string | null;
      customColumnValues: string | null;
    }>;
  };
  measurements: ThicknessMeasurement[];
  photos?: ReportPhoto[];
  linkedDrawings?: LinkedDrawing[];
}

type Doc = PDFDocument.PDFDocument;

// A4 in points (1pt = 1/72 inch). We pass the [w,h] array directly as
// `size`, so for landscape we use [841.89, 595.28] (w>h) and for portrait
// [595.28, 841.89]. We do NOT also pass `layout`, because that flag
// re-swaps the dimensions.
const PAGE_SIZES = {
  landscape: [841.89, 595.28] as [number, number],
  portrait: [595.28, 841.89] as [number, number],
};

// ─── Table colour palette (clean, professional, engineering-report style) ───
// All tables in the report use the same neutral palette:
//   • Header background: very light grey (#f1f5f9) — readable, not distracting
//   • Header text: dark grey / near-black (#1f2937) — high contrast
//   • Outer border: dark grey (#374151) — solid, clearly visible
//   • Internal cell borders: medium grey (#9ca3af) — distinct but not heavy
//   • Row data text: black (#000)
//
// The previous palette used report-type-specific accent colours (green for
// thickness, blue for visual, purple for DPT). Per spec, those heavy
// colours have been removed in favour of a single clean engineering style
// across all tables. The only colour exception is the DPT result cell,
// which keeps its Accept (green tint) / Reject (red tint) colour coding
// because it conveys meaningful pass/fail information.

export const MARGIN = 28;
const TABLE_HEADER_BG = "#f1f4f9";        // very mild light blue (exact reference shade)
const TABLE_HEADER_FG = "#1f2937";        // dark grey
// Body/table CONTENT text colour — dark charcoal (client request:
// slightly darker, near-black but not pure black). Headings, table
// headers, footers and status colours deliberately keep their own shades.
const CONTENT_TEXT = "#2b2b2b";
// DPT standard colours (light-blue scheme sampled from the reference
// screenshot). Table header backgrounds already use TABLE_HEADER_BG, the
// same light blue as the reference; these two cover the remaining DPT
// accent elements: section heading text and the parameter-table label fill.
const DPT_ACCENT = "#1f2937";   // dark neutral slate — uniform readable accent, no purple/blue
const DPT_LABEL_BG = "#f1f4f9"; // light blue fill sampled from the reference
const TABLE_OUTER_BORDER = "#374151";     // dark grey outer border
const TABLE_INNER_BORDER = "#9ca3af";     // medium grey inner borders

interface Column {
  key: string;
  header: string;
  width: number;
  vertical?: boolean;
  /** When set, contiguous columns sharing this label get one merged group
   *  band above the main header row (the four clock-position reading
   *  columns share "Readings (mm)"). */
  group?: string;
}

const UT_REPORT_TYPES: ReportType[] = ["PIPELINE_THICKNESS", "VESSEL_UTM", "TANK_UTM"];

const SYSTEM_COLUMNS_LANDSCAPE: Column[] = [
  // Test Point — FIRST column (renamed from "Point No", per the client's
  // correction; same stored pointNo values, no duplicate column).
  { key: "pointNo",   header: "Test Point",                  width: 40 },
  { key: "diaInch",   header: "Dia mm\n(inch)",            width: 50 },
  { key: "schedule",  header: "Pipe\nSch.",                 width: 55 },
  { key: "nominal",   header: "Nom.\nTHK.",           width: 55 },
  { key: "component", header: "Comp.\nType",                width: 60 },
  // The four clock-position readings share one merged "Clock Position
  // Readings" band above the individual labels.
  { key: "north",     header: "12 O'clock\nNorth",           width: 55, vertical: true, group: "Readings (mm)" },
  { key: "east",      header: "3 O'clock\nEast",             width: 55, vertical: true, group: "Readings (mm)" },
  { key: "south",     header: "6 O'clock\nSouth",            width: 55, vertical: true, group: "Readings (mm)" },
  { key: "west",      header: "9 O'clock\nWest",             width: 55, vertical: true, group: "Readings (mm)" },
  // Observed Min. THK. renders horizontally: its long words ("Observed")
  // do not fit the rotated text width and would break mid-word.
  { key: "obsMin",    header: "Observed\nMin. THK.",   width: 60 },
  // Wall Loss (%) — the Vessel / Tank calculation reused: ((nominal −
  // observed min) / nominal) × 100 via the shared vutm helpers.
  { key: "wallLoss",  header: "Wall\nLoss (%)",             width: 50 },
  { key: "findings",  header: "Findings / Comments",         width: 0 },
];

const SYSTEM_COLUMNS_PORTRAIT: Column[] = [
  // Test Point — FIRST column (renamed from "Pt No", per the client's
  // correction; same stored pointNo values, no duplicate column).
  { key: "pointNo",   header: "Test Point",            width: 40 },
  { key: "diaInch",   header: "Dia\n(inch)",     width: 38 },
  { key: "schedule",  header: "Sch.",             width: 56 },
  { key: "nominal",   header: "Nom.\nTHK.", width: 52 },
  { key: "component", header: "Comp.\nType",      width: 46 },
  { key: "north",     header: "12 O'clock",       width: 36, vertical: true, group: "Readings (mm)" },
  { key: "east",      header: "3 O'clock",        width: 36, vertical: true, group: "Readings (mm)" },
  { key: "south",     header: "6 O'clock",        width: 36, vertical: true, group: "Readings (mm)" },
  { key: "west",      header: "9 O'clock",        width: 36, vertical: true, group: "Readings (mm)" },
  { key: "obsMin",    header: "Min.\nTHK.", width: 40 },
  { key: "wallLoss",  header: "Wall\nLoss (%)",  width: 40 },
  { key: "findings",  header: "Findings / Comments", width: 0 },
];

function calcColumnWidths(columns: Column[], pageWidth: number): number[] {
  const usable = pageWidth - 2 * MARGIN;
  let fixed = 0;
  for (const c of columns) if (c.width > 0) fixed += c.width;
  const fillW = usable - fixed;
  return columns.map((c) => (c.width > 0 ? c.width : Math.max(100, fillW)));
}

function getCustomColumns(report: any): Array<{ id: string; name: string; unit: string }> {
  try {
    const cc = JSON.parse(report.customColumns || "[]");
    if (Array.isArray(cc)) return cc;
  } catch {}
  return [];
}

function getCustomColumnValue(measurement: any, colId: string): string {
  try {
    const vals = JSON.parse(measurement.customColumnValues || "{}");
    return vals[colId] ?? "";
  } catch { return ""; }
}

/**
 * Render every page of a PDF file to PNG buffers using the system
 * `pdftoppm` (poppler-utils) binary. Returns an array of PNG buffers
 * in page order (one buffer per page).
 *
 * Falls back to an empty array if the binary or file is unavailable,
 * so the rest of the report can still be generated.
 */
// Rasterized PDF-certificate pages, cached per file (path + mtime + size).
// The report is rendered twice per download (two-pass TOC) and PDF
// certificates are rasterized with poppler at 150 DPI — by far the most
// expensive step. Caching keeps the second pass instant and makes repeat
// downloads of unchanged reports much faster. Bounded to 12 certificate
// files (oldest evicted first).
const rasterCache = new Map<string, Buffer[]>();
const RASTER_CACHE_MAX = 12;

// Shared with the VBT report generator (VBT PDF drawings accept uploaded
// PDF files and rasterize one output page per source page, same as here).
export async function rasterizePdfPages(pdfPath: string): Promise<Buffer[]> {
  if (!existsSync(pdfPath)) return [];
  try {
    const st = statSync(pdfPath);
    const key = `${pdfPath}:${st.mtimeMs}:${st.size}`;
    const hit = rasterCache.get(key);
    if (hit) {
      // LRU-ish refresh: delete + re-insert to keep recency order.
      rasterCache.delete(key);
      rasterCache.set(key, hit);
      return hit;
    }
    const pages = await rasterizePdfPagesUncached(pdfPath);
    if (pages.length > 0) {
      rasterCache.set(key, pages);
      while (rasterCache.size > RASTER_CACHE_MAX) {
        const oldest = rasterCache.keys().next().value as string;
        rasterCache.delete(oldest);
      }
    }
    return pages;
  } catch {
    return rasterizePdfPagesUncached(pdfPath);
  }
}

async function rasterizePdfPagesUncached(pdfPath: string): Promise<Buffer[]> {
  if (!existsSync(pdfPath)) return [];
  const tmpDir = mkdtempSync(join(tmpdir(), "pdf-raster-"));
  const outPrefix = join(tmpDir, "page");
  try {
    // -png : output PNG
    // -r 150 : 150 DPI — high enough for print, low enough for fast raster
    await execFileAsync("pdftoppm", [
      "-png",
      "-r", "150",
      pdfPath,
      outPrefix,
    ], { timeout: 60_000, maxBuffer: 20 * 1024 * 1024 });
    // pdftoppm pads page numbers with leading zeros. List and sort.
    const files = readdirSync(tmpDir)
      .filter((f) => f.startsWith("page-") && f.endsWith(".png"))
      .sort((a, b) => {
        const na = parseInt(a.replace(/[^0-9]/g, ""), 10);
        const nb = parseInt(b.replace(/[^0-9]/g, ""), 10);
        return na - nb;
      });
    return files.map((f) => readFileSync(join(tmpDir, f)));
  } catch (err) {
    console.error(`[pdf] rasterizePdfPages failed for ${pdfPath}:`, (err as Error).message);
    return [];
  } finally {
    // Clean up tmp dir
    try {
      const files = readdirSync(tmpDir);
      for (const f of files) {
        try { unlinkSync(join(tmpDir, f)); } catch {}
      }
      try { rmdirSync(tmpDir); } catch {}
    } catch {}
  }
}

/**
 * Read an image file into a buffer. Returns null if the file is missing
 * or unreadable.
 */
export function readImageBuffer(filePath: string): Buffer | null {
  try {
    if (!existsSync(filePath)) return null;
    return readFileSync(filePath);
  } catch {
    return null;
  }
}

// Load an image file as a buffer pdfkit can embed, PREPARED for embedding:
// PNG/JPEG/WebP sources are downscaled to the print-resolution cap (images
// are placed into boxes of at most ~540 pt; 1400 px on the long edge is
// ≈ 2.6× that box — indistinguishable in the PDF at any zoom the review
// offers) and re-encoded to the cheapest safe codec: opaque sources become
// JPEG q88 (pdfkit embeds JPEG bytes directly via DCTDecode — no bitmap
// decode, a fraction of the memory of PNG), sources with transparency stay
// palette-compressed PNG. Files already within the cap and small on disk
// pass through byte-for-byte, so small logos/certificates lose nothing.
// This is what keeps photo-heavy reports from OOM-ing the server during
// generation (full-size screenshots decode to multi-MB raw bitmaps per
// embed, twice per generation because of the two-pass TOC render).
// Embedded-image cache shared by BOTH generation passes (the TOC pass and
// the final pass render the same photos/logos twice). Keyed by file path +
// byte length so an edited file is never served stale. Bounded to keep
// memory predictable on very large reports.
const embeddableImageCache = new Map<string, Buffer>();
const EMBEDDABLE_IMAGE_CACHE_MAX = 120;
const EMBED_MAX_DIM = 1400;          // px cap on the long edge (~2.6× the largest photo box)
const EMBED_PASSTHROUGH_BYTES = 350_000; // small files embed untouched

// sharp decodes a PNG at its FULL native resolution before resizing (a
// 2880×1800 screenshot needs a ~20 MB raw bitmap). The gallery loads all
// photos with Promise.all — unthrottled, that's N parallel full decodes and
// a native-memory spike that can OOM the server on photo-heavy reports.
// A tiny semaphore keeps at most 3 sharp pipelines alive at once; callers
// keep their Promise.all ergonomics, the cache still serves both passes.
const SHARP_CONCURRENCY = 1;
let sharpActive = 0;
const sharpWaiters: Array<() => void> = [];
async function withSharpSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (sharpActive >= SHARP_CONCURRENCY) {
    await new Promise<void>((resolve) => sharpWaiters.push(resolve));
  }
  sharpActive++;
  try {
    return await fn();
  } finally {
    sharpActive--;
    sharpWaiters.shift()?.();
  }
}

type SharpPipeline = {
  rotate: () => SharpPipeline;
  resize: (w: number, h: number, opts?: { fit?: string; withoutEnlargement?: boolean }) => SharpPipeline;
  jpeg: (opts?: { quality?: number; progressive?: boolean }) => SharpPipeline;
  flatten: (opts?: { background?: string }) => SharpPipeline;
  png: (opts?: { compressionLevel?: number; palette?: boolean }) => SharpPipeline;
  toBuffer: () => Promise<Buffer>;
  metadata: () => Promise<{ hasAlpha?: boolean }>;
};

export async function loadEmbeddableImage(filePath: string): Promise<Buffer | null> {
  // Legacy absolute paths stored in old reports are re-rooted to the actual
  // storage location on this machine before any disk access, so previously
  // uploaded photos/images resolve instead of silently vanishing.
  const resolved = resolveStoredFile(filePath);
  if (!resolved) return null;
  const stat = existsSync(resolved) ? statSync(resolved) : null;
  const cacheKey = `${resolved}:${stat?.size ?? 0}`;
  const hit = embeddableImageCache.get(cacheKey);
  if (hit) return hit;

  const buf = readImageBuffer(resolved);
  if (!buf) return null;
  const ext = (resolved.split(".").pop() ?? "").toLowerCase();
  let result: Buffer;
  const needsPrepare =
    buf.length > EMBED_PASSTHROUGH_BYTES ||
    ext === "webp" ||
    ext === "tif" || ext === "tiff" ||
    // Oversized PNG/JPEG: check pixel dimensions from the file header.
    (() => {
      const d = imageSize(buf, null as never);
      return d.w > EMBED_MAX_DIM || d.h > EMBED_MAX_DIM;
    })();
  if (!needsPrepare) {
    result = buf;
  } else {
    try {
      result = await withSharpSlot(async () => {
        const mod = await import("sharp");
        // sharp's CJS/ESM interop: the callable factory may sit on .default
        const sharp = (((mod as unknown as { default?: unknown }).default ?? mod) as unknown) as
          (b: Buffer, opts?: { concurrency?: number }) => SharpPipeline;
        // concurrency: 2 caps libvips worker threads per pipeline — a full
        // native decode of a large screenshot then costs ~1 bitmap, not 4+.
        let pipe = sharp(buf, { concurrency: 1 }).rotate(); // bake EXIF orientation (pdfkit ignores it)
        pipe = pipe.resize(EMBED_MAX_DIM, EMBED_MAX_DIM, { fit: "inside", withoutEnlargement: true });
        // ALWAYS JPEG, with any transparency flattened onto white: pdfkit's
        // PNG path (RGBA decode + pako re-deflate per embed) retains huge
        // external buffers and was OOM-killing photo-heavy reports, while
        // JPEG embeds via DCTDecode with zero pixel decoding. Every embed
        // site already fills its box with white first, so flattened
        // transparency renders identically.
        return await pipe.flatten({ background: "#ffffff" }).jpeg({ quality: 88, progressive: false }).toBuffer();
      });
    } catch (e) {
      result = buf; // fall back to the raw buffer; embed failure is handled by the caller
    }
  }
  if (embeddableImageCache.size >= EMBEDDABLE_IMAGE_CACHE_MAX) {
    const oldest = embeddableImageCache.keys().next().value;
    if (oldest !== undefined) embeddableImageCache.delete(oldest);
  }
  embeddableImageCache.set(cacheKey, result);
  return result;
}

/**
 * Compute the (width, height) at which to draw an image inside a
 * bounding box, preserving aspect ratio (no stretching, no cropping).
 */
export function fitInside(
  imgW: number,
  imgH: number,
  boxW: number,
  boxH: number,
): { w: number; h: number; x: number; y: number } {
  if (imgW <= 0 || imgH <= 0) {
    // Unreadable image dimensions — fill the box minimally
    return { w: boxW, h: boxH * 0.6, x: 0, y: boxH * 0.2 };
  }
  const ratio = Math.min(boxW / imgW, boxH / imgH);
  const w = imgW * ratio;
  const h = imgH * ratio;
  // Center inside the box
  const x = (boxW - w) / 2;
  const y = (boxH - h) / 2;
  return { w, h, x, y };
}

// Per-path cache of logo file contents + intrinsic dimensions, shared
// across pages and generation passes (logos repeat on every page).
const logoImageCache = new Map<string, { buf: Buffer; dims: { w: number; h: number } }>();

// ─── Rich text ("RT1:" run model) ───
// Mirrors the storage model in src/components/rich-text.tsx: narrative
// fields edited with the formatting toolbar are stored as
// "RT1:" + JSON { segs: [{ t, b, i, u, c, h, j }] }. Plain-text values (all
// existing reports) never carry the prefix and render exactly as before.
// Only #rrggbb colours are accepted (the editor normalizes to hex), so no
// HTML or script content can ever reach the PDF through these fields.
export interface PdfRtSeg {
  t: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  c?: string;
  h?: string;
  /** Paragraph alignment of the run's paragraph: true = justified,
   *  false = explicitly left, "center" / "right" = those alignments,
   *  undefined = inherit the section default (the call-site justify option).
   *  The string values are additive — every pre-existing report stores only
   *  true / false / undefined and renders exactly as before. */
  j?: boolean | "center" | "right";
  /** Font-size multiplier relative to the field's base size (quantised,
   *  absent = default). Same model the editor stores. */
  s?: number;
  /** Paragraph list marker: "ul" = bulleted, "ol" = numbered (decimal). */
  lb?: "ul" | "ol";
}

const RT1_PREFIX = "RT1:";
const RT1_COLOUR_RE = /^#[0-9a-fA-F]{6}$/;

/** Parse a stored narrative value into runs — null when it is plain text. */

// ─── Rich-segment colour sanity (black-bar prevention) ───
// A DARK highlight painted behind black text produces the "black bar" that
// hides the affected line (pasted HTML can carry such colours even though
// the toolbar palette cannot). Highlights are therefore only kept when they
// are light, and text colours only when they are not (near-)white — applied
// at parse time so EXISTING corrupted reports render their text correctly.
const RT_HL_MIN_LUMINANCE = 0.5;
const RT_TEXT_MAX_LUMINANCE = 0.85;

function rtColourLuminance(hex: string): number {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return -1;
  const v = m[1];
  const r = parseInt(v.slice(0, 2), 16) / 255;
  const g = parseInt(v.slice(2, 4), 16) / 255;
  const b = parseInt(v.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function rtSafeHighlight(hex: string): string | undefined {
  return rtColourLuminance(hex) >= RT_HL_MIN_LUMINANCE ? hex.toLowerCase() : undefined;
}

function rtSafeTextColour(hex: string): string | undefined {
  const lum = rtColourLuminance(hex);
  return lum >= 0 && lum <= RT_TEXT_MAX_LUMINANCE ? hex.toLowerCase() : undefined;
}

export function parseRt1(value: string | null | undefined): PdfRtSeg[] | null {
  if (!value || !value.startsWith(RT1_PREFIX)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value.slice(RT1_PREFIX.length));
  } catch {
    return null;
  }
  const raw = (parsed as { segs?: unknown } | null)?.segs;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 4000) return null;
  const segs: PdfRtSeg[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") return null;
    const o = r as Record<string, unknown>;
    const t = typeof o.t === "string" ? o.t.slice(0, 20000) : "";
    if (!t) continue;
    const seg: PdfRtSeg = { t };
    if (o.b === true) seg.b = true;
    if (o.i === true) seg.i = true;
    if (o.u === true) seg.u = true;
    if (typeof o.c === "string" && RT1_COLOUR_RE.test(o.c)) { const c = rtSafeTextColour(o.c); if (c) seg.c = c; }
    if (typeof o.h === "string" && RT1_COLOUR_RE.test(o.h)) { const h = rtSafeHighlight(o.h); if (h) seg.h = h; }
    if (o.j === true) seg.j = true;
    else if (o.j === false) seg.j = false;
    else if (o.j === "center") seg.j = "center";
    else if (o.j === "right") seg.j = "right";
    if (typeof o.s === "number" && Number.isFinite(o.s) && o.s >= 0.6 && o.s <= 2.6) {
      const q = Math.round(o.s * 20) / 20;
      if (q !== 1) seg.s = q;
    }
    if (o.lb === "ul" || o.lb === "ol") seg.lb = o.lb;
    segs.push(seg);
  }
  return segs.length ? segs : null;
}

/**
 * Remove UNINTENDED blank space from a rich-text body before it is laid
 * out in the PDF:
 *   - runs that contain only line breaks / whitespace are dropped from the
 *     start and the end of the body (a stray "Enter" in the editor must not
 *     push the whole section down — the report on-screen stays untouched);
 *   - 2+ consecutive blank lines INSIDE the body collapse to one, so
 *     paragraph separation stays visible but never excessive.
 * Actual typed text, styling, colours and interior single blank lines are
 * preserved exactly.
 */
export function sanitizeRt1Segs(segs: PdfRtSeg[]): PdfRtSeg[] {
  const BLANK = /^[\n\r\s]+$/;
  const out: PdfRtSeg[] = [];
  let blankRun = 0;
  let seenText = false;
  const pending: PdfRtSeg[] = [];
  for (const seg of segs) {
    if (BLANK.test(seg.t)) {
      // whitespace-only run: normalise its newlines to at most one blank line
      const nls = (seg.t.match(/\n/g) ?? []).length;
      if (nls > 1) blankRun += nls - 1; // interior of the run is already one 

      blankRun += 1;
      if (!seenText) continue;          // leading blank run — drop entirely
      pending.push({ ...seg, t: "\n" });
      continue;
    }
    if (blankRun > 0 && pending.length) {
      // collapse: keep only the first pending blank seg of the run
      out.push(pending[0]);
      pending.length = 0;
    }
    blankRun = 0;
    seenText = true;
    out.push(seg);
  }
  return out;
}

/** Plain-text twin of sanitizeRt1Segs for non-RT1 description values. */
function sanitizePlainBody(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === "") start++;
  while (end > start && lines[end - 1].trim() === "") end--;
  const kept: string[] = [];
  let blanks = 0;
  for (let i = start; i < end; i++) {
    if (lines[i].trim() === "") {
      blanks++;
      if (blanks <= 1) kept.push("");
    } else {
      blanks = 0;
      kept.push(lines[i]);
    }
  }
  return kept.join("\n");
}

interface PdfRtChunk {
  text: string;
  seg: PdfRtSeg;
  w: number;
}

function pdfRtFont(seg: PdfRtSeg): string {
  if (seg.b && seg.i) return FONT_BOLD_ITALIC;
  if (seg.b) return FONT_BOLD;
  if (seg.i) return FONT_ITALIC;
  return FONT_REGULAR;
}

/**
 * Word-wrap rich runs into lines of positioned chunks. Spaces belong to
 * the FOLLOWING chunk (so trailing spaces never widen a line end), and a
 * word wider than the whole column is split per character.
 */
function layoutRichLines(doc: Doc, w: number, segs: PdfRtSeg[], fontSize: number): PdfRtChunk[][] {
  const lines: PdfRtChunk[][] = [];
  let line: PdfRtChunk[] = [];
  let lineW = 0;
  const pushLine = () => {
    lines.push(line);
    line = [];
    lineW = 0;
  };
  const addWord = (text: string, seg: PdfRtSeg, forceSpace: boolean) => {
    const font = pdfRtFont(seg);
    doc.font(font).fontSize(fontSize * (seg.s ?? 1));
    let wordW = doc.widthOfString(text);
    const spaceW = lineW > 0 || forceSpace ? doc.widthOfString(" ") : 0;
    if (lineW + spaceW + wordW <= w || line.length === 0) {
      if (wordW > w && line.length === 0) {
        // Single word wider than the column — split per character.
        let chunk = "";
        let chunkW = 0;
        for (const ch of text) {
          const cw = doc.widthOfString(ch);
          if (chunkW + cw > w && chunk) {
            line.push({ text: chunk, seg, w: chunkW });
            pushLine();
            chunk = "";
            chunkW = 0;
          }
          chunk += ch;
          chunkW += cw;
        }
        if (chunk) {
          line.push({ text: chunk, seg, w: chunkW });
          lineW += chunkW;
        }
        return;
      }
      // The leading space is pushed as its OWN chunk (same total width):
      // that lets the justify pass stretch inter-word gaps on wrapped
      // lines without touching the words themselves.
      if (lineW > 0) {
        line.push({ text: " ", seg, w: spaceW });
        lineW += spaceW;
      }
      line.push({ text, seg, w: wordW });
      lineW += wordW;
      return;
    }
    pushLine();
    addWord(text, seg, false);
  };
  for (const seg of segs) {
    const parts = seg.t.split("\n");
    parts.forEach((part, pi) => {
      if (pi > 0) pushLine(); // "\n" — hard break
      const words = part.split(/ +/).filter((s) => s !== "");
      for (const word of words) addWord(word, seg, false);
    });
  }
  if (line.length > 0 || lines.length === 0) pushLine();
  return lines;
}

/** List indent used for bulleted/numbered paragraphs (marker column +
    hanging indent). */
export const RT_LIST_INDENT = 18;

/** Split rich runs into paragraphs (at every line break), resolving the
    per-paragraph alignment and list marker exactly like drawRichBlock —
    the shared basis for height measurement AND drawing. */
interface RtPara {
  segs: PdfRtSeg[];
  justify: boolean;
  lb?: "ul" | "ol";
}

// Resolved paragraph alignment for drawing: "left" | "justify" | "center" |
// "right". Legacy data (only boolean j values) resolves exactly as before —
// true → justify, false → left, absent → the call-site default.
export type RtAlign = "left" | "justify" | "center" | "right";

function rtParagraphs(segs: PdfRtSeg[], defaultJustify: boolean): Array<RtPara & { align: RtAlign }> {
  const paras: Array<RtPara & { align: RtAlign }> = [];
  let curSegs: PdfRtSeg[] = [];
  let curHasJ = false;
  let curJ: boolean | "center" | "right" = false;
  let curLb: "ul" | "ol" | undefined;
  const flush = () => {
    const j = curHasJ ? curJ : (defaultJustify === true ? true : undefined);
    paras.push({
      segs: curSegs,
      justify: j === true,
      lb: curLb,
      align: j === true ? "justify" : j === false ? "left" : j === "center" ? "center" : j === "right" ? "right" : defaultJustify ? "justify" : "left",
    });
    curSegs = [];
    curHasJ = false;
    curLb = undefined;
  };
  for (const seg of segs) {
    if (seg.j === true) { curHasJ = true; curJ = true; }
    else if (seg.j === false) { if (!curHasJ || curJ === true) { curHasJ = true; curJ = false; } }
    else if (seg.j === "center") { if (!curHasJ || curJ === false) { curHasJ = true; curJ = "center"; } }
    else if (seg.j === "right") { if (!curHasJ || curJ === false) { curHasJ = true; curJ = "right"; } }
    if (!curLb && seg.lb) curLb = seg.lb;
    const parts = seg.t.split("\n");
    parts.forEach((part, pi) => {
      if (pi > 0) flush();
      if (part) curSegs.push({ ...seg, t: part });
    });
  }
  flush();
  return paras;
}

/** Line height of one laid-out line — the base line height scaled by the
    largest font-size multiplier on the line (all-default lines keep the
    exact plain height, so existing reports are pixel-identical). */
function rtLineH(chunks: PdfRtChunk[], lineH: number): number {
  let maxS = 1;
  for (const c of chunks) {
    if (c.seg.s && c.seg.s > maxS) maxS = c.seg.s;
  }
  return lineH * maxS;
}

/** Height of a wrapped rich block at the given font size. */
export function richBlockHeight(doc: Doc, w: number, segs: PdfRtSeg[], fontSize: number, lineH: number): number {
  let total = 0;
  for (const para of rtParagraphs(segs, false)) {
    const pw = para.lb ? w - RT_LIST_INDENT : w;
    for (const chunks of layoutRichLines(doc, pw, para.segs, fontSize)) {
      total += rtLineH(chunks, lineH);
    }
  }
  return total;
}

/**
 * Draw a wrapped rich-text block with highlight backgrounds, per-run
 * fonts/colours, underlines and page-break flow. Text is drawn chunk by
 * chunk with lineBreak:false (no pdfkit LineWrapper → no phantom pages).
 * Returns the y position after the last line.
 */
export function drawRichBlock(
  doc: Doc,
  x: number,
  startY: number,
  w: number,
  segs: PdfRtSeg[],
  fontSize: number,
  opts: { lineH: number; maxY: number; onPageBreak: () => number; justify?: boolean },
): { y: number; height: number } {
  const lineH = opts.lineH;
  // Per-paragraph justification: runs carry the paragraph alignment set by
  // the editor toolbar (j=true justified, j=false explicitly left, absent =
  // inherit this call site's default via opts.justify). The block is laid
  // out one paragraph at a time so each paragraph's final line stays
  // left-aligned — the same rule the plain-text path gets from pdfkit's
  // align:"justify". List paragraphs (lb) lay out narrower and get a
  // bullet / decimal marker with a hanging indent.
  const paras = rtParagraphs(segs, opts.justify === true);
  let y = startY;
  let olCounter = 0;
  for (const para of paras) {
    const isList = para.lb === "ul" || para.lb === "ol";
    if (para.lb === "ol") olCounter += 1;
    else if (para.lb === "ul") olCounter = 0;
    const pw = isList ? w - RT_LIST_INDENT : w;
    const paraLines = layoutRichLines(doc, pw, para.segs, fontSize);
    for (let li = 0; li < paraLines.length; li++) {
      const chunks = paraLines[li];
      const thisH = rtLineH(chunks, lineH);
      if (y + thisH > opts.maxY) y = opts.onPageBreak();
      // Justification: on every non-final line of a justified paragraph, the
      // spare width is distributed evenly across the standalone space chunks
      // so both paragraph edges line up. Words themselves are never stretched.
      if (para.align === "justify" && li < paraLines.length - 1) {
        const lineW = chunks.reduce((a, c) => a + c.w, 0);
        const spare = pw - lineW;
        if (spare > 0.5) {
          const spaceIdx = chunks.map((c, i) => (c.text.trim() === "" ? i : -1)).filter((i) => i >= 0);
          if (spaceIdx.length > 0) {
            const add = spare / spaceIdx.length;
            for (const si of spaceIdx) chunks[si] = { ...chunks[si], w: chunks[si].w + add };
          }
        }
      }
      // Centred / right-aligned paragraphs: shift the whole line by the spare
      // width (left over after the laid-out line) inside the paragraph area.
      // Every line of the paragraph shifts — including the last one.
      let alignShift = 0;
      if (para.align === "center" || para.align === "right") {
        const lineW = chunks.reduce((a, c) => a + c.w, 0);
        const spare = Math.max(0, pw - lineW);
        alignShift = para.align === "center" ? spare / 2 : spare;
      }
      // Highlight backgrounds first (behind the text).
      let cx = x + alignShift;
      for (const chunk of chunks) {
        if (chunk.seg.h && rtColourLuminance(chunk.seg.h) >= RT_HL_MIN_LUMINANCE) {
          doc.save();
          doc.rect(cx, y + 1, chunk.w, thisH - 2).fill(chunk.seg.h);
          doc.restore();
        }
        cx += chunk.w;
      }
      // List marker on the first line of a list paragraph (hanging indent:
      // wrapped lines align with the text, not the marker).
      if (isList && li === 0) {
        doc.font(FONT_REGULAR).fontSize(fontSize * (chunks[0]?.seg.s ?? 1)).fillColor("#000000");
        const marker = para.lb === "ul" ? "\u2022" : `${olCounter}.`;
        doc.text(marker, x + 2, y + 1, { lineBreak: false });
        doc.fillColor("#000");
      }
      const textX = (isList ? x + RT_LIST_INDENT : x) + alignShift;
      // Then the text runs.
      cx = textX;
      for (const chunk of chunks) {
        const font = pdfRtFont(chunk.seg);
        doc.font(font).fontSize(fontSize * (chunk.seg.s ?? 1));
        const colour = chunk.seg.c ?? "#000000";
        doc.fillColor(colour);
        doc.text(chunk.text, cx, y + 1, { lineBreak: false });
        if (chunk.seg.u) {
          doc.save();
          doc.lineWidth(0.6);
          const uy = y + 1 + fontSize * (chunk.seg.s ?? 1) * 1.02;
          doc.moveTo(cx, uy).lineTo(cx + chunk.w, uy).stroke(colour);
          doc.restore();
        }
        cx += chunk.w;
      }
      doc.fillColor("#000");
      y += thisH;
    }
  }
  return { y, height: y - startY };
}

/**
 * Get the intrinsic pixel dimensions of an image buffer so we can
 * preserve its aspect ratio when fitting it on a page.
 */
export function imageSize(buf: Buffer, doc: Doc): { w: number; h: number } {
  try {
    // pdfkit exposes `doc.image` which can compute the intrinsic size
    // by passing `fit: [1, 1]` and reading back. But the simplest
    // approach is to call `doc.image(buf, 0, 0, { fit: [1, 1] })` then
    // check `doc.y` — that's brittle. Instead, parse PNG/JPEG headers.
    if (buf.length < 24) return { w: 0, h: 0 };
    // PNG: bytes 0-7 = signature, then IHDR chunk with width (4 bytes BE) + height (4 bytes BE)
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      return { w, h };
    }
    // JPEG: scan for SOF0 (0xFFC0) or SOF2 (0xFFC2) marker
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        // SOF0, SOF1, SOF2, SOF3 etc carry the dimensions
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          const h = buf.readUInt16BE(i + 5);
          const w = buf.readUInt16BE(i + 7);
          return { w, h };
        }
        // Skip this marker segment
        const segLen = buf.readUInt16BE(i + 2);
        i += 2 + segLen;
      }
    }
    // WebP / TIFF / others — fall back to pdfkit's own probing by
    // drawing invisibly with fit:[1,1] and reading the resulting size.
    // This is a last resort and may not be accurate.
    return { w: 0, h: 0 };
  } catch {
    return { w: 0, h: 0 };
  }
}

export async function generatePipelineReportPdf(
  input: PdfReportInput,
  out: Writable,
  orientation: "landscape" | "portrait" = "landscape",
): Promise<void> {
  // ── Two-pass generation (accurate Table of Contents page numbers) ──
  //   Pass 1 renders the whole report into a discard sink with the TOC page
  //   reserved (one page, heading only) and records the exact page number of
  //   every section heading along the way. Pass 2 re-renders with the
  //   collected entries written onto the reserved TOC page — the body layout
  //   is identical in both passes, so the recorded page numbers are exact.
  const collected: TocEntry[] = [];
  // MULTI-PAGE TOC RESERVATION LOOP — the ToC may legitimately span more
  // than one page (client correction: never shrink or cut entries to fit).
  // The reservation must equal the pages the drawn entries actually occupy,
  // or every body page number would shift. Iterate to convergence:
  //   1. render pass 1 reserving N pages, collect entries;
  //   2. simulate the drawn layout over the collected entries → needed N';
  //   3. if N' ≠ N, re-render pass 1 with N' (page numbers shift with the
  //      reservation) and repeat — converges in 1-2 extra iterations.
  // Pass 2 then renders the final document with the converged reservation
  // and the recorded page numbers, both exact.
  let tocPages = 1;
  let finalEntries: TocEntry[] = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    collected.length = 0;
    const stats: { tocPagesNeeded?: number } = {};
    {
      const sink = new PassThrough();
      sink.resume();
      await new Promise<void>((resolve, reject) => {
        sink.on("finish", () => resolve());
        sink.on("error", reject);
        runGeneration(input, sink, orientation, null, collected, {
          reservedTocPages: tocPages,
          stats,
        }).catch(reject);
      });
    }
    finalEntries = collected.slice();
    const needed = Math.max(1, stats.tocPagesNeeded ?? 1);
    if (needed === tocPages) break;
    tocPages = needed;
  }
  await runGeneration(input, out, orientation, finalEntries, [], {
    reservedTocPages: tocPages,
  });
}

async function runGeneration(
  input: PdfReportInput,
  out: Writable,
  orientation: "landscape" | "portrait",
  tocData: TocEntry[] | null,
  collected: TocEntry[],
  tocOpts?: { reservedTocPages?: number; stats?: { tocPagesNeeded?: number } },
): Promise<void> {
  // How many pages the Table of Contents occupies. Pass 1 reserves exactly
  // this many (heading page + continuations) so every body page number is
  // final; pass 2 draws the entries into the same space. The caller
  // (generatePipelineReportPdf) converges the reservation against the
  // simulated entry layout, so a ToC that naturally spans 2+ pages is
  // always rendered with correct page numbers.
  const reservedTocPages = Math.max(1, tocOpts?.reservedTocPages ?? 1);
  const pageSize = PAGE_SIZES[orientation];
  const pageW = pageSize[0];
  const pageH = pageSize[1];

  // Determine the report type → drives the title and the body content
  // (thickness table vs visual observations table vs condition assessment fields).
  const reportType = getReportType((input.report as any).reportType);
  const titleText = REPORT_TYPE_TITLE[reportType];
  // Equipment-category heading drawn between the company name and the
  // report title ("Process Piping" / "Process Vessel" / "Process Tank").
  // Metro reports are generated by metro-report.ts and never reach this.
  const equipmentHeading = equipmentHeadingFor(reportType);

  const doc = new PDFDocument({
    size: pageSize,           // ← [w, h] array, NO `layout` flag (it would re-swap)
    margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
    info: {
      Title: `${titleText} ${input.report.reportNumber}`,
      Author: input.report.inspectorName,
      Subject: input.report.pipelineDescription ?? "Pipeline Inspection",
      Producer: "Inspection Report Automation System",
    },
  });

  // Register Geist Sans fonts (if available)
  if (existsSync(GEIST_REGULAR)) doc.registerFont("GeistSans", GEIST_REGULAR);
  if (existsSync(GEIST_BOLD)) doc.registerFont("GeistSans-Bold", GEIST_BOLD);
  if (existsSync(GEIST_MEDIUM)) doc.registerFont("GeistSans-Medium", GEIST_MEDIUM);
  if (existsSync(GEIST_ITALIC)) doc.registerFont("GeistSans-Italic", GEIST_ITALIC);
  if (existsSync(GEIST_BOLD_ITALIC)) doc.registerFont("GeistSans-BoldItalic", GEIST_BOLD_ITALIC);

  // Register the Calibri-metric (Carlito) faces used by the report tables.
  if (existsSync(CALIBRI_REGULAR)) doc.registerFont("Calibri", CALIBRI_REGULAR);
  if (existsSync(CALIBRI_BOLD)) doc.registerFont("Calibri-Bold", CALIBRI_BOLD);
  if (existsSync(CALIBRI_ITALIC)) doc.registerFont("Calibri-Italic", CALIBRI_ITALIC);
  if (existsSync(CALIBRI_BOLD_ITALIC)) doc.registerFont("Calibri-BoldItalic", CALIBRI_BOLD_ITALIC);

  doc.pipe(out);

  const report = input.report;
  const measurements = input.measurements;
  const visualObservations =
    input.report.visualObservations ?? (report as any).visualObservations ?? [];
  // Exclude PRIMARY-category photos from the Inspection Photographs gallery.
  // PRIMARY photos are shown on the first page in their designated position;
  // they must NOT also appear in the gallery section.
  const allPhotos = (input.photos ?? input.report.reportPhotos ?? []).filter(
    (p: any) => p.category !== "PRIMARY",
  );
  const customCols = getCustomColumns(report);
  const linkedDrawings = input.linkedDrawings ?? (report as any).linkedDrawings ?? [];
  const certificates: Array<{
    id: string; category: string; title: string; caption?: string | null; fileName: string;
    filePath: string; fileExtension: string; mimeType: string; sortOrder: number;
  }> = (report as any).certificates ?? [];

  // Determine columns: system + custom
  const systemCols = orientation === "landscape"
    ? SYSTEM_COLUMNS_LANDSCAPE
    : SYSTEM_COLUMNS_PORTRAIT;
  const allCols: Column[] = [
    ...systemCols,
    ...customCols.map((cc) => ({
      key: `custom_${cc.id}`,
      header: cc.name + (cc.unit ? `\n(${cc.unit})` : ""),
      width: orientation === "landscape" ? 60 : 40,
    })),
  ];
  const colWidths = calcColumnWidths(allCols, pageW);

  let pageNo = 0;
  const drawFooter = () => {
    pageNo += 1;
    doc.fontSize(7).fillColor("#666").font(FONT_REGULAR);
    const footerText =
      `Page ${pageNo}`;
    // IMPORTANT: we draw the footer BELOW the printable area (y = pageH - 18,
    // while the printable bottom is pageH - MARGIN = pageH - 28). If we used
    // `doc.text(footerText, x, y, { width, align: 'center' })`, pdfkit would
    // create a LineWrapper whose `maxY = pageH - bottomMargin`, then check
    // `document.y > maxY` (577 > 567) and trigger an automatic page-break,
    // pushing the footer (and every subsequent draw) onto a brand-new page —
    // producing a phantom empty page before every content page.
    //
    // To avoid that, we draw the footer without `width` and with
    // `lineBreak: false`. With no `width`, pdfkit skips the LineWrapper and
    // calls `_fragment` directly at the exact (x, y) — no page-break check.
    // We manually center the text by computing its width with `widthOfString`
    // and offsetting x.
    const footerW = doc.widthOfString(footerText);
    const footerX = MARGIN + (pageW - 2 * MARGIN - footerW) / 2;
    doc.text(footerText, footerX, pageH - 18, { lineBreak: false });
    doc.fillColor("#000");
  };

  const addNewPage = () => {
    doc.addPage({
      size: pageSize,
      margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
    });
    drawFooter();

    // ── FULL-SIZE SHARED PAGE HEADER (every page after page 1) ──
    // The SAME drawPageHeader() that renders page 1's header renders the
    // repeated header here — Table of Contents page, every report body
    // page, inspection photograph pages and certificate pages — so the
    // header arrangement, typography and logo sizes are IDENTICAL on every
    // page (same logo boxes, same 14 pt blue company name, same 13 pt
    // black report title). It returns the Y where content starts, below
    // the band, so the header can never overlap the page content.
    contentTopY = drawPageHeader(MARGIN);
    return contentTopY;
  };

  // ── TOC registration (fills `collected` during both passes) ──
  // `pageNo` is maintained by drawFooter() — it is the exact page number
  // printed in the footer, which is what the TOC must show.
  let tocMainCount = 0;
  const tocSubCounts = new Map<number, number>();
  const tocMainEntry = (title: string): number => {
    const num = ++tocMainCount;
    collected.push({ num: String(num), title, page: pageNo, level: 1 });
    return num;
  };
  const tocSubEntry = (mainNum: number, title: string): string => {
    const sub = (tocSubCounts.get(mainNum) ?? 0) + 1;
    tocSubCounts.set(mainNum, sub);
    collected.push({ num: `${mainNum}.${sub}`, title, page: pageNo, level: 2 });
    return `${mainNum}.${sub}`;
  };
  // THIRD-level ToC entry — children of a subsection (RLA report: the
  // inspection methods inside "3.6 Site Observation" → 3.6.1 API Visual
  // Inspection, 3.6.2 UT …). The parent number is the already-rendered
  // sub number string ("3.6"); the drawn label carries the full number.
  const tocSubSubCounts = new Map<string, number>();
  const tocSubSubEntry = (parentNum: string, title: string): string => {
    const k = (tocSubSubCounts.get(parentNum) ?? 0) + 1;
    tocSubSubCounts.set(parentNum, k);
    const num = `${parentNum}.${k}`;
    collected.push({ num, title, page: pageNo, level: 3 });
    return num;
  };
  // A test-type branch registers its main section lazily (at the page where
  // its first subsection heading is drawn) and exposes `sub()` returning the
  // rendered "3.1"-style number so drawn headings always match the TOC.
  const makeTocBranch = (title: string) => {
    let mainNum: number | null = null;
    const main = (): number => {
      if (mainNum === null) mainNum = tocMainEntry(title);
      return mainNum;
    };
    return {
      main,
      sub: (subTitle: string): string => tocSubEntry(main(), subTitle),
    };
  };
  // A branch whose MAIN number is a pre-allocated THIRD-level number
  // ("3.6.2") — used by the RLA (RLE) report where the inspection methods
  // (UT / Weld Scan / MPT / DPT / Hardness Testing / API Visual Inspection)
  // render as children of "3.6 Site Observation" instead of main sections.
  // Their own children (Parameters / Readings / Photographs …) number as
  // body-only fourth-level numbers ("3.6.2.1") and stay out of the index.
  interface TocBranchLike {
    main: () => number | string;
    sub: (title: string) => string;
  }
  const tocHeadingText = (num: number | string, title: string): string =>
    typeof num === "number" ? `${num}. ${title}` : `${num} ${title}`;
  const makeTocSubBranch = (parentNum: string, title: string): TocBranchLike => {
    const num = tocSubSubEntry(parentNum, title);
    let child = 0;
    return {
      main: () => num,
      sub: (subTitle: string): string => `${num}.${++child}`,
    };
  };
  // RLA (RLE) restructure state: the "3. Remnant Life Calculation" branch
  // allocates "3.1"–"3.6" subs in print order; the Site Observation sub
  // number ("3.6") parents the method branches allocated later.
  let rleRemnantBranch: ReturnType<typeof makeTocBranch> | null = null;
  let rleSiteSubNum = "";
  // The FIRST RLE drawing page carries this heading (set by the Remnant
  // Life body before renderLinkedDrawingPages runs).
  let rleDrawingSectionHeading: string | null = null;
  // A method branch (UT / Weld Scan / MPT / DPT / Hardness Testing / API
  // Visual Inspection) as a child of "3.6 Site Observation" — only while
  // the RLA report renders; other report types never set rleSiteSubNum.
  const rleMethodBranch = (title: string): TocBranchLike | null =>
    rleSiteSubNum ? makeTocSubBranch(rleSiteSubNum, title) : null;
  // The test-type branch currently being rendered — the shared photo gallery
  // registers itself as a subsection of it.
  let currentTestBranch: TocBranchLike | null = null;

  // Footer for page 1
  drawFooter();

  // ═══════════════════════════════════════════════════════════════
  // PAGE 1: TITLE + SUBTITLE + LOGOS + HEADER INFO GRID
  //
  // Every y position is computed from the previous block's measured
  // height + an explicit gap. The title can NEVER overlap anything
  // else, no matter how long it is or how many lines it wraps to.
  // ═══════════════════════════════════════════════════════════════
  const usableW = pageW - 2 * MARGIN;
  let cursorY = MARGIN;
  // Y where page content may start on the CURRENT page. Page 1 content
  // flows from cursorY after the full header; every page created by
  // addNewPage() draws the compact repeated header and moves this down.
  let contentTopY = MARGIN;

  // Logo box dimensions — from the SHARED front-page source so the preview
  // renders the exact same boxes (1 pt = 1.333 px on screen). Fixed,
  // consistent boxes: ArunTech logo LEFT, client logo RIGHT, each logo
  // contain-fitted and centered (never cropped / stretched).
  const logoH = orientation === "landscape"
    ? FRONT_LOGO_BOX_LANDSCAPE.h
    : FRONT_LOGO_BOX_PORTRAIT.h;
  const logoW = orientation === "landscape"
    ? FRONT_LOGO_BOX_LANDSCAPE.w
    : FRONT_LOGO_BOX_PORTRAIT.w;

  // ── SHARED PAGE HEADER — ONE rendering function for EVERY page ──
  //   [ArunTech logo (left)] [company name + report title (center)] [client logo (right)]
  // Company name 14 pt bold in the blue sampled from the ArunTech logo
  // (#1F91BA); report title 13 pt bold black in Title Case, dynamic per
  // equipment category + inspection type. Both are centre-aligned in the
  // gap between the two logo boxes so they can never underlap them.
  // Page 1, the Table of Contents page, every report body page, the
  // inspection photograph pages and the certificate pages all render THIS
  // one function, so the header arrangement, typography and logo sizes are
  // identical on every page of the downloaded PDF. (The old compact
  // repeated header on continuation pages is gone; the old "Report No |
  // Rev | Date | Status" metadata line stays removed — Report No. and Date
  // live in the front-page information table, see buildFrontPageInfoRows.)
  //
  // Client logo resolution — SHARED, EXACT-match resolver. Priority:
  //   1. If the client has its own uploaded logo (logoPath) and the file
  //      exists, use that — it's their real brand asset.
  //   2. Else, look up the normalized-name → logo-file map.
  //   3. Else, leave it as null — the placeholder text will be drawn
  //      instead. NEVER substitute another company's logo.
  // ── Fixed RLA logos (RLE): every RLA report prints the SAME two
  // predefined assets (rla-logos.ts is the single source of truth) —
  // TQ Cert – A TATA Enterprise LEFT, TÜV INDIA RIGHT. The ArunTech
  // service logo, the client logoPath upload and any client-name mapping
  // can never override them, regardless of the selected client, plant or
  // saved report data.
  const isRleReport = reportType === "RLE";
  const serviceLogoPath = isRleReport ? rlaCompanyLogoPath() : findServiceLogo();
  let clientLogoPath = isRleReport
    ? rlaClientLogoPath()
    : (report.client.logoPath ?? null);
  if (!isRleReport && (!clientLogoPath || !existsSync(clientLogoPath))) {
    const mappedFile = resolveClientLogo(report.client.name);
    if (mappedFile) {
      const candidate = join(CLIENT_LOGO_DIR, mappedFile);
      if (existsSync(candidate)) {
        clientLogoPath = candidate;
      } else {
        clientLogoPath = null;
      }
    } else {
      clientLogoPath = null;
    }
  }

  // PREPARE the two header logos ONCE per generation through the shared
  // image pipeline (loadEmbeddableImage): client logos can be multi-MB
  // PNGs, and the repeated header re-embeds both logos on EVERY page of
  // BOTH passes — pdfkit cannot dedup Buffer embeds, so a raw 1.5 MB PNG
  // logo was being re-decoded to a ~100 MB RGBA bitmap per embed
  // (multi-GB RSS on long reports). Prepared buffers are small JPEGs that
  // pdfkit embeds via DCTDecode with zero pixel decoding.
  const logoPrepared = new Map<string, Buffer>();
  for (const lp of [serviceLogoPath, clientLogoPath]) {
    if (!lp || logoPrepared.has(lp)) continue;
    const prepared = await loadEmbeddableImage(lp);
    if (prepared) logoPrepared.set(lp, prepared);
  }

  // Helper: draw a logo inside a fixed container, preserving aspect ratio.
  // The image is scaled to fill as much of the container as possible while
  // keeping its original proportions (object-fit: contain). Uses 92% of
  // container width and 88% of container height as the available image
  // area, then centers the image within that area — client logos come in
  // many dimensions and shapes, so they are fitted proportionally and
  // NEVER stretched, cropped or distorted.
  const drawLogoInBox = (logoPath: string | null, boxX: number, boxY: number, boxW: number, boxH: number, fallbackText: string) => {
    // No container border when a real logo is drawn — the logo prints
    // clean with no line framing or crossing it. The placeholder box is
    // only drawn when the logo file is missing (keeps the slot visible).
    const hasLogo = Boolean(logoPath && existsSync(logoPath));
    if (!hasLogo) doc.rect(boxX, boxY, boxW, boxH).stroke("#ddd");
    if (logoPath && hasLogo) {
      try {
        // Cache the file read + dimension probe per path — the shared
        // header re-draws both logos on EVERY page across BOTH generation
        // passes, so without the cache every page re-reads and re-probes
        // the same image files (measurable PDF-build slowdown).
        let cached = logoImageCache.get(logoPath);
        if (!cached) {
          // Prefer the PREPARED logo buffer (small JPEG, cheap embeds —
          // see logoPrepared above); fall back to the raw file.
          const prepared = logoPrepared.get(logoPath);
          const buf = prepared ?? readFileSync(logoPath);
          cached = { buf, dims: imageSize(buf, doc) };
          logoImageCache.set(logoPath, cached);
        }
        const logoBuf = cached.buf;
        const dims = cached.dims;
        if (dims.w > 0 && dims.h > 0) {
          // Available area inside the container (92% width, 88% height)
          const availW = boxW * 0.92;
          const availH = boxH * 0.88;
          // Scale ratio: fit entirely within available area (object-fit: contain)
          const ratio = Math.min(availW / dims.w, availH / dims.h);
          const drawW = dims.w * ratio;
          const drawH = dims.h * ratio;
          // Center the image inside the container
          const drawX = boxX + (boxW - drawW) / 2;
          const drawY = boxY + (boxH - drawH) / 2;
          doc.image(logoBuf, drawX, drawY, { width: drawW, height: drawH });
        } else {
          // Fallback: use pdfkit's fit if dimensions can't be read
          doc.image(logoBuf, boxX + 4, boxY + 4, { fit: [boxW - 8, boxH - 8], align: "center", valign: "center" });
        }
      } catch {
        doc.fontSize(7).fillColor("#999").font(FONT_REGULAR);
        doc.text(fallbackText, boxX, boxY + (boxH - 14) / 2, { width: boxW, align: "center" });
      }
    } else {
      doc.fontSize(7).fillColor("#999").font(FONT_REGULAR);
      doc.text(fallbackText, boxX, boxY + (boxH - 14) / 2, { width: boxW, align: "center" });
    }
    doc.fillColor("#000");
  };

  // THE shared header renderer — called once per page, on every page.
  // `topY` = top of the header band; returns the Y where page content
  // starts (below the band + a uniform gap), so the header can never
  // overlap the page content.
  const PAGE_HEADER_GAP_BELOW = 10;
  const drawPageHeader = (topY: number): number => {
    const hPad = orientation === "landscape" ? 14 : 5;
    const centerX = MARGIN + logoW + hPad;
    const centerW = usableW - 2 * (logoW + hPad);
    // Vertically stack the three centred text lines within the logo band:
    // 14 pt company line ≈ 17 pt + 12 pt equipment heading ≈ 15 pt +
    // 13 pt title line ≈ 16 pt ≈ 48 pt in a 75 pt band → start ≈ 12 pt
    // from the band top. Order per spec: company name, equipment heading,
    // report title.
    doc.font(FONT_BOLD).fontSize(REPORT_COMPANY_FONT_PT).fillColor(REPORT_COMPANY_BLUE);
    doc.text(REPORT_COMPANY_NAME, centerX, topY + 12, { width: centerW, align: "center" });
    doc.fillColor("#000");
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#1f2937");
    if (equipmentHeading) {
      doc.text(equipmentHeading, centerX, topY + 31, { width: centerW, align: "center" });
    }
    doc.font(FONT_BOLD).fontSize(REPORT_TITLE_FONT_PT).fillColor("#000");
    doc.text(titleText, centerX, topY + (equipmentHeading ? 48 : 38), { width: centerW, align: "center" });
    doc.fillColor("#000");
    // Left: Aruntech (service company) logo — permanently fixed.
    drawLogoInBox(serviceLogoPath, MARGIN, topY, logoW, logoH, "ARUNTECH\nLogo");
    // Right: selected client's logo — dynamically determined.
    const clientShort = report.client.name.length > 28
      ? report.client.name.slice(0, 28)
      : report.client.name;
    drawLogoInBox(clientLogoPath, pageW - MARGIN - logoW, topY, logoW, logoH, `${clientShort}\nClient Logo`);
    return topY + logoH + PAGE_HEADER_GAP_BELOW;
  };

  // PAGE 1 header — same function every other page uses.
  cursorY = drawPageHeader(MARGIN);

  // Date helpers for the front-page information table (VESSEL_UTM From/To
  // Date rows) and the sign-off date. The old header metadata line
  // ("Report No | Rev | Date | Status") was removed entirely — Report No.
  // and Date are now the first two rows of the information table.
  const fromDateStr = (report as any).fromDate
    ? new Date((report as any).fromDate).toISOString().slice(0, 10)
    : new Date(report.inspectionDate).toISOString().slice(0, 10);
  const toDateStr = (report as any).toDate
    ? new Date((report as any).toDate).toISOString().slice(0, 10)
    : fromDateStr;
  // DD/MM/YYYY display formatting for the table rows lives in the shared
  // builder (fmtReportDateDMY) — the same function the preview uses.

  // ── HEADER INFO GRID ──
  // Larger, easy-to-read client details for senior reviewers.
  // Client Name and Plant Name are rendered in a larger bold font.
  // Two pairs of (label, value) per row with generous spacing.
  const labelW = orientation === "landscape" ? 170 : 120;
  const valueW = (pageW - 2 * MARGIN - 2 * labelW) / 2;
  const minRowH = 22;       // increased from 14 → 22 for readability
  // Round 19: the front-page information table uses the PARAGRAPH font
  // (12pt Geist) for EVERY Piping / Vessel / Tank report family — table
  // text and paragraph text look exactly alike.
  const fontSizeInfo = FONT_SIZE_BODY;
  const cellPad = 5;

  // The row list comes from the SHARED front-page source — identical row
  // order and labels in the downloaded PDF and the on-screen preview:
  // Report No. first, Date immediately after it, then the client /
  // location / plant / equipment / MOC / applicable standard details.
  // Tank / Vessel reports additionally carry a Client Details row (contact
  // name / phone / e-mail / address composed from the client record) and
  // NO Inspector row (the inspector stays in the sign-off block below);
  // rows without a value are skipped entirely.
  // The primary photograph decides the first-page layout: WITH a photo the
  // established layout is kept; WITHOUT one the details table shows every
  // report field and is vertically centered on the page (see below).
  const hasPrimaryPhoto =
    Boolean((report as any).primaryPhotoPath) &&
    existsSync(String((report as any).primaryPhotoPath));
  const clientRec = (report as unknown as { client?: Record<string, unknown> }).client ?? {};
  const clientDetails = [
    clientRec.contactName, clientRec.contactPhone, clientRec.contactEmail, clientRec.address,
  ].map((s: unknown) => String(s ?? "").trim()).filter(Boolean).join("  ·  ");
  // VESSEL_DPT / TANK_DPT: the first-page details table switches layout
  // with the photo — WITH inspection photos a 4-column key-value grid
  // (Label | Value | Label | Value), WITHOUT them the vertically arranged
  // two-column table. Both layouts render EVERY report field (empty ones
  // as "—"), so no information is lost when the layout switches.
  const isDptFrontPage = reportType === "VESSEL_DPT" || reportType === "TANK_DPT";
  const infoRows = buildFrontPageInfoRows(
    { ...(report as unknown as Record<string, unknown>), clientDetails } as unknown as FrontPageInfoReport,
    { includeEmptyRows: isDptFrontPage ? true : !hasPrimaryPhoto },
  );

  // The sign-off block height (heading + boxes + padding)
  const signOffBlockH = 20 + 64 + 8; // heading + box + gap = 92pt (12pt text)
  // Position the sign-off at the bottom of the first page, above the footer.
  // When NO primary photo was uploaded the block instead flows NATURALLY
  // below the details grid (30 pt gap), so the page never shows a large
  // empty band where the photo would have been — the bottom-anchored
  // position is kept as the ceiling in case a very long details grid
  // nearly reaches the footer.
  const bottomSignOffY = pageH - 62 - signOffBlockH - 6; // above the page number
  // With a photo the sign-off stays anchored to the page bottom; without
  // one it is repositioned NATURALLY below the details grid just before it
  // is drawn (see the reassignment in the sign-off block).
  let signOffY = bottomSignOffY;
  const maxRowY = bottomSignOffY - 12; // info grid must end 12pt above the sign-off
  // For pages AFTER the first page (no sign-off), the available space
  // extends to just above the footer.
  const pageMaxY = pageH - 62; // above the page number

  // ── HEADER INFO GRID ──
  // ── CONDITIONAL FRONT-PAGE LAYOUT (all Piping / Vessel / Tank types) ──
  // NO inspection photograph  → two-column Label | Value table, ONE field
  //   per row, rows filling the band, Sign-Off at the bottom of page 1.
  // Inspection photo uploaded → compact FOUR-column Label | Value | Label |
  //   Value grid for EVERY family, followed by the figure/photo section.
  // The photo section and sign-off below are family-agnostic.
  const isTankOrVesselLayout =
    reportType.startsWith("TANK_") || reportType.startsWith("VESSEL_");
  // RLE first page (client request): ONLY the header band, two editable
  // rich caption lines, the primary equipment photo and the footer —
  // NO client/report details table and NO sign-off block. The captions
  // are RT1 rich text (bold / italic / colour / gold highlight /
  // alignment), stored in the rleSiteObservation blob.
  const isRleFront = reportType === "RLE";
  if (isRleFront) {
    // ── RLA FIRST PAGE (client layout correction) ──
    // Header band → two bordered rich-text title boxes (Box 1 Equipment
    // Name, Box 2 Equipment Description / Title) directly above the
    // reference diagram → the diagram inside a FIXED standard container
    // (Portrait or Landscape, selected in the editor, A4 aspect ratio) →
    // the Reviewed By / Approved By sign-off → footer. Both boxes share
    // the container's exact width, are horizontally centred with
    // centre-aligned text and grow in height with the entered text (the
    // text wraps inside the box and can never extend past its borders).
    // The image is aspect-fit inside the container — never stretched,
    // cropped or replaced.
    const rleRichLineH = FONT_SIZE_BODY * 1.28;
    const rleCaps: string[] = [];
    try {
      const rawJson = (report as any).rleSiteObservation;
      if (typeof rawJson === "string" && rawJson.trim() !== "") {
        const raw = JSON.parse(rawJson);
        rleCaps.push(String(raw?.frontCaption1 ?? ""));
        rleCaps.push(String(raw?.frontCaption2 ?? ""));
      }
    } catch { /* malformed blob → no captions */ }
    // Fixed standard containers (pt, ≈A4 aspect ratio): Landscape spans
    // the usable width; Portrait is the centred A4-proportioned column.
    const LANDSCAPE_RATIO = 1.414;
    const PORTRAIT_W = 280;
    const PORTRAIT_H = 380;
    const wantPortrait = String((report as any).rleFrontImageLayout ?? "") === "PORTRAIT";
    const stdContW = wantPortrait
      ? Math.min(PORTRAIT_W, usableW)
      : usableW;
    const stdContH = wantPortrait
      ? PORTRAIT_H
      : Math.min(Math.round(usableW / LANDSCAPE_RATIO), 330);
    // 1) Measure the two title boxes at the container width.
    const rleBoxPad = 5;
    const rleBoxInnerW = stdContW - 2 * rleBoxPad - 4;
    const boxHeights = rleCaps.map((capVal) => {
      const capSegsRaw = parseRt1(capVal);
      const capSegs = capSegsRaw ? sanitizeRt1Segs(capSegsRaw) : null;
      if (!capSegs || !capSegs.length) return { h: 24, segs: null as PdfRtSeg[] | null };
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
      const contentH = richBlockHeight(doc, rleBoxInnerW, capSegs, FONT_SIZE_BODY, rleRichLineH);
      return { h: Math.max(24, contentH + 10), segs: capSegs };
    });
    // 2) Fixed sign-off band height (separator + heading + two boxes).
    const rleSignBoxH = 96;
    const rleSignBandH = 10 + 18 + rleSignBoxH + 10;
    // 3) Fit the container between the boxes and the sign-off. The standard
    //    container size holds whenever the page can carry it; with very
    //    tall box text the container shrinks (keeping its aspect ratio)
    //    rather than overlapping the footer or the sign-off.
    const rleGaps = 8 + 10 + 12;
    const pageBottom = pageMaxY - 6;
    const availForPhoto = pageBottom - cursorY
      - boxHeights.reduce((a, b) => a + b.h, 0) - rleGaps - rleSignBandH;
    let contW = stdContW;
    let contH = stdContH;
    if (availForPhoto < contH) {
      contH = Math.max(160, availForPhoto);
      contW = wantPortrait
        ? Math.max(160, Math.min(stdContW, Math.round(contH * (PORTRAIT_W / PORTRAIT_H))))
        : Math.max(220, Math.min(stdContW, Math.round(contH * LANDSCAPE_RATIO)));
    }
    const contX = MARGIN + (usableW - contW) / 2;
    // 4) Draw the two bordered title boxes — centred under their own
    //    width, centre-aligned rich text, height from the content.
    let rleCapY = cursorY + 4;
    boxHeights.forEach((box, bi) => {
      doc.rect(contX, rleCapY, contW, box.h).stroke("#999");
      if (box.segs) {
        // Force centre alignment inside the box (client requirement) and
        // clip to the inner width so text can never extend past the border.
        const centred = box.segs.map((s) => ({ ...s, j: "center" as const }));
        drawRichBlock(doc, contX + rleBoxPad, rleCapY + 5, rleBoxInnerW, centred, FONT_SIZE_BODY, {
          lineH: rleRichLineH,
          maxY: rleCapY + box.h - 4,
          onPageBreak: () => rleCapY + box.h - 4, // never flows out of the box
          justify: false,
        });
      }
      rleCapY += box.h + (bi === 0 ? 6 : 0);
    });
    // 5) The reference diagram inside its fixed container — fit (never
    //    stretch or crop), centred on both axes, framed.
    const rlePhotoTop = rleCapY + 10;
    const rlePhotoBottom = pageBottom - rleSignBandH;
    // The fixed standard container is always visible — the image is centred
    // inside it at its aspect-fit size (portrait leaves symmetric margins).
    doc.rect(contX, rlePhotoTop, contW, rlePhotoBottom - rlePhotoTop).stroke("#bbb");
    const rlePhoto = (report as any).primaryPhotoPath ?? null;
    if (rlePhoto && existsSync(String(rlePhoto))) {
      try {
        const photoBuf = await loadEmbeddableImage(String(rlePhoto));
        if (!photoBuf) throw new Error("primary photo unreadable");
        const dims = imageSize(photoBuf, doc);
        if (dims.w > 0 && dims.h > 0) {
          const availW = contW - 24;
          const availH = rlePhotoBottom - rlePhotoTop - 24;
          const ratio = Math.min(availW / dims.w, availH / dims.h);
          const drawW = dims.w * ratio;
          const drawH = dims.h * ratio;
          const frameW = drawW + 12;
          const frameH = drawH + 12;
          const frameX = contX + (contW - frameW) / 2;
          const frameY = rlePhotoTop + (rlePhotoBottom - rlePhotoTop - frameH) / 2;
          doc.rect(frameX, frameY, frameW, frameH).stroke("#999");
          doc.image(photoBuf, frameX + 6, frameY + 6, { width: drawW, height: drawH });
        } else {
          doc.image(photoBuf, contX + 6, rlePhotoTop + 6, {
            fit: [contW - 12, rlePhotoBottom - rlePhotoTop - 12],
            align: "center", valign: "center",
          });
        }
      } catch (err) {
        doc.rect(contX, rlePhotoTop, contW, rlePhotoBottom - rlePhotoTop).stroke("#bbb");
        doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
        doc.text("[The equipment image could not be embedded]", contX, rlePhotoTop + (rlePhotoBottom - rlePhotoTop) / 2 - 6, { width: contW, align: "center" });
        doc.fillColor("#000");
        console.error("[RLE PDF] primary photo embed failed:", err);
      }
    } else {
      doc.rect(contX, rlePhotoTop, contW, rlePhotoBottom - rlePhotoTop).stroke("#bbb");
      doc.font(FONT_REGULAR).fontSize(9.5).fillColor("#999");
      doc.text("Equipment image will appear here — upload a primary inspection photo from the editor.", contX, rlePhotoTop + (rlePhotoBottom - rlePhotoTop) / 2 - 6, { width: contW, align: "center" });
      doc.fillColor("#000");
    }
    // 6) Restored sign-off — Reviewed By | Approved By (Name, Designation,
    //    Date, Signature), the same bordered style as the other reports.
    const rleSignSepY = pageBottom - rleSignBandH + 4;
    doc.moveTo(MARGIN, rleSignSepY).lineTo(pageW - MARGIN, rleSignSepY).stroke("#ccc");
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
    doc.text("Sign-Off", MARGIN, rleSignSepY + 6);
    doc.fillColor("#000");
    const rleSignBoxY = rleSignSepY + 22;
    const rleSignW = (usableW - 8) / 2;
    const rleSignBlocks = [
      {
        label: "Reviewed By",
        name: (report as any).secondReviewedByName || REVIEWED_BY_NAME,
        designation: (report as any).secondReviewedByDesignation || REVIEWED_BY_DESIGNATION,
        dateVal: (report as any).secondReviewedAt
          ? new Date((report as any).secondReviewedAt).toISOString().slice(0, 10)
          : "—",
      },
      {
        label: "Approved By",
        name: (report as any).approvedByName ?? (report as any).approver?.name ?? "—",
        designation: (report as any).approvedByDesignation ?? "",
        dateVal: report.approvedAt
          ? new Date(report.approvedAt).toISOString().slice(0, 10)
          : "—",
      },
    ];
    for (let rsi = 0; rsi < rleSignBlocks.length; rsi++) {
      const rb = rleSignBlocks[rsi];
      const rx = MARGIN + rsi * (rleSignW + 8);
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.rect(rx, rleSignBoxY, rleSignW, rleSignBoxH).stroke("#999");
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text(rb.label, rx + 6, rleSignBoxY + 4, { width: rleSignW - 12 });
      doc.fillColor("#000");
      // Signature strip: empty signing area above a baseline.
      const sigBaseY = rleSignBoxY + 36;
      doc.moveTo(rx + 6, sigBaseY).lineTo(rx + rleSignW - 6, sigBaseY).stroke("#bbb");
      doc.font(FONT_REGULAR).fontSize(8).fillColor("#888");
      doc.text("Signature", rx + 6, sigBaseY + 1, { width: rleSignW - 12 });
      doc.fillColor("#000");
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text(rb.name, rx + 6, sigBaseY + 13, { width: rleSignW - 12 });
      doc.fillColor("#000");
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.text(rb.designation || "—", rx + 6, sigBaseY + 28, { width: rleSignW - 12 });
      doc.fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.text(`Date: ${rb.dateVal}`, rx + 6, sigBaseY + 43, { width: rleSignW - 12 });
      doc.fillColor("#000");
    }
  } else if (!hasPrimaryPhoto) {
    // ═══ Case 2 — NO primary photograph ═══
    // One unified two-column Label | Value table for every report family
    // (Tank / Vessel / Piping). Every report field is shown — a field the
    // form left empty renders as "—", so no report information is omitted.
    //
    // The table FILLS the band between the page header and the sign-off
    // block: row heights are grown evenly (capped so single-line rows are
    // never stretched into slabs; wrapped rows keep their natural height)
    // so the grid spans the full page width and a substantial, evenly
    // spaced portion of the page height. Any room left over after the cap
    // is centered between the header and the sign-off, so the page reads
    // as a balanced, complete report page — header → information table →
    // sign-off — without large blank bands anywhere.
    const tvLabelW = orientation === "landscape" ? 190 : 150;
    const tvValueW = usableW - tvLabelW;
    // Measure pass — natural (content) height of every row, identical
    // math to the draw pass so the distributed heights are exact.
    const measured = infoRows.map(([label, rawValue]) => {
      doc.font(FONT_BOLD).fontSize(fontSizeInfo);
      const labelH = doc.heightOfString(label, { width: tvLabelW - 2 * cellPad });
      doc.font(FONT_REGULAR).fontSize(fontSizeInfo);
      const valStr = String(rawValue ?? "").trim() === "" ? "—" : String(rawValue);
      const valH = doc.heightOfString(valStr, { width: tvValueW - 2 * cellPad });
      return {
        label,
        valStr,
        labelH,
        valH,
        naturalH: Math.max(22, Math.max(labelH, valH) + cellPad * 2),
        rowH: 0,
      };
    });
    // Height distribution: start from the natural heights, then grow every
    // row by the SAME amount toward the available band height. Wrapped rows
    // (e.g. Client Details) keep at least their natural height via the
    // Math.max below; the cap keeps single-line rows from ballooning.
    const gapAbove = 10; // breathing room under the page header band
    const gapBelow = 14; // breathing room above the sign-off separator
    const bandTop = cursorY + gapAbove;
    const bandH = Math.max(0, maxRowY - gapBelow - bandTop);
    const naturalTotal = measured.reduce((acc, m) => acc + m.naturalH, 0);
    const ROW_H_CAP = 44;
    const minNatural = measured.length
      ? Math.min(...measured.map((m) => m.naturalH))
      : 0;
    const grow = measured.length && bandH > naturalTotal
      ? Math.max(
          0,
          Math.min(
            ROW_H_CAP - minNatural,
            Math.floor((bandH - naturalTotal) / measured.length),
          ),
        )
      : 0;
    for (const m of measured) m.rowH = Math.max(m.naturalH, Math.min(ROW_H_CAP, m.naturalH + grow));
    const totalH = measured.reduce((acc, m) => acc + m.rowH, 0);
    // Center whatever room is left (after the cap) between the header and
    // the sign-off, splitting the remaining whitespace evenly.
    cursorY = bandTop + Math.max(0, Math.floor((bandH - totalH) / 2));
    for (const m of measured) {
      // Never let the table overlap the sign-off block.
      if (cursorY + m.rowH > maxRowY) break;
      // Vertically center each cell's text inside its grown row.
      const labelY = cursorY + Math.max(cellPad - 2, (m.rowH - m.labelH) / 2);
      const valueY = cursorY + Math.max(cellPad - 2, (m.rowH - m.valH) / 2);
      doc.font(FONT_BOLD).fontSize(fontSizeInfo).fillColor("#000");
      doc.rect(MARGIN, cursorY, tvLabelW, m.rowH).stroke("#888");
      doc.text(m.label, MARGIN + cellPad, labelY, {
        width: tvLabelW - 2 * cellPad,
        align: "left",
      });
      doc.font(FONT_REGULAR).fontSize(fontSizeInfo);
      doc.rect(MARGIN + tvLabelW, cursorY, tvValueW, m.rowH).stroke("#888");
      doc.text(m.valStr, MARGIN + tvLabelW + cellPad, valueY, {
        width: tvValueW - 2 * cellPad,
        align: "left",
      });
      cursorY += m.rowH;
    }
  }
  // Case 1 (photograph present) — the compact FOUR-column Label | Value |
  // Label | Value grid for EVERY family (Piping, Vessel, Tank), matching
  // the photo-enabled first-page reference layout. The RLA report is
  // excluded: its first page prints ONLY the header, the two editable
  // caption lines and the equipment image (client requirement — the
  // details table must never appear on the RLA cover page).
  if (hasPrimaryPhoto && !isRleFront)
  for (let i = 0; i < infoRows.length; i += 2) {
    const left = infoRows[i];
    const right = infoRows[i + 1] ?? ["", "—"];

    // Calculate wrapped heights for each cell
    const leftFontSize = fontSizeInfo;
    const rightFontSize = fontSizeInfo;

    doc.font(FONT_BOLD).fontSize(fontSizeInfo);
    const leftLabelH = doc.heightOfString(left[0] ?? "", { width: labelW - 2 * cellPad });
    const rightLabelH = doc.heightOfString(right[0] ?? "", { width: labelW - 2 * cellPad });
    doc.font(FONT_REGULAR).fontSize(leftFontSize);
    const leftValStr = left[1] ?? "—";
    const rightValStr = right[1] ?? "—";
    const leftValH = doc.heightOfString(leftValStr, { width: valueW - 2 * cellPad });
    doc.font(FONT_REGULAR).fontSize(rightFontSize);
    const rightValH = doc.heightOfString(rightValStr, { width: valueW - 2 * cellPad });

    const maxContentH = Math.max(leftLabelH, leftValH, rightLabelH, rightValH);
    const rowH = Math.max(minRowH, maxContentH + cellPad * 2);

    // If this row would overlap the sign-off area, stop the info grid here
    if (cursorY + rowH > maxRowY) {
      // Not enough room for all rows on the first page — the remaining
      // rows will be on the next page (rare case with very long values).
      // For now, break the loop and let the sign-off be positioned at the bottom.
      break;
    }

    // Draw left label cell
    doc.font(FONT_BOLD).fontSize(fontSizeInfo).fillColor("#000");
    doc.rect(MARGIN, cursorY, labelW, rowH).stroke("#888");
    doc.text(left[0] ?? "", MARGIN + cellPad, cursorY + cellPad, {
      width: labelW - 2 * cellPad, align: "left", height: rowH - 2 * cellPad,
    });
    // Draw left value cell — same regular styling as every other value
    doc.font(FONT_REGULAR).fontSize(leftFontSize);
    doc.rect(MARGIN + labelW, cursorY, valueW, rowH).stroke("#888");
    doc.text(leftValStr, MARGIN + labelW + cellPad, cursorY + cellPad, {
      width: valueW - 2 * cellPad, align: "left", height: rowH - 2 * cellPad,
    });

    // Draw right label cell
    const rightX = MARGIN + labelW + valueW;
    doc.font(FONT_BOLD).fontSize(fontSizeInfo);
    doc.rect(rightX, cursorY, labelW, rowH).stroke("#888");
    doc.text(right[0] ?? "", rightX + cellPad, cursorY + cellPad, {
      width: labelW - 2 * cellPad, align: "left", height: rowH - 2 * cellPad,
    });
    // Draw right value cell — same regular styling as every other value
    doc.font(FONT_REGULAR).fontSize(rightFontSize);
    doc.rect(rightX + labelW, cursorY, valueW, rowH).stroke("#888");
    doc.text(rightValStr, rightX + labelW + cellPad, cursorY + cellPad, {
      width: valueW - 2 * cellPad, align: "left", height: rowH - 2 * cellPad,
    });

    cursorY += rowH;
  }

  // ═══════════════════════════════════════════════════════════════
  // PRIMARY INSPECTION PHOTO — displayed on the first page, between
  // the client details and the sign-off block.
  //
  // The photo is dynamically sized to fill the AVAILABLE vertical space
  // between the bottom of the client details and the top of the
  // sign-off block — NOT capped at a small fixed height.
  //
  // The image's intrinsic aspect ratio is always preserved. The photo
  // is centered horizontally within the usable page width.
  // ═══════════════════════════════════════════════════════════════
  // Figure numbering source for the report: the front-page primary photo
  // (when displayed) still occupies FIGURE 1 in the counter, so the other
  // photo galleries keep their current numbering (FIGURE 2, 3, …) — but the
  // primary photo itself is NOT labelled with a figure number; it shows
  // only the user-entered caption.
  const primaryPhotoPath = (report as any).primaryPhotoPath ?? null;
  // RLE draws its primary photo in its own first-page branch above.
  if (!isRleFront && primaryPhotoPath && existsSync(primaryPhotoPath)) {
    // Calculate the available vertical space:
    //   signOffY      = top of the sign-off block (anchored to page bottom)
    //   cursorY       = bottom of the client details grid
    //   12pt gap      = breathing room above the sign-off separator line
    //   (the "Primary Inspection Photo" heading is intentionally NOT drawn
    //   per report spec — the photograph itself stays on the front page)
    //   8pt margin    = small gap above the image
    const gapAboveSignOff = 14;
    const gapBelowLabel = 8;
    const photoAvailH = signOffY - gapAboveSignOff - cursorY - gapBelowLabel;

    // Caption of the primary inspection photo (stored on its ReportPhoto
    // record when the primary photo was uploaded) — drawn ABOVE the image.
    const primaryPhotoCaption = ((report as any).reportPhotos ?? (input.photos ?? []) as Array<Record<string, unknown>>)
      .find((p: Record<string, unknown>) => p.category === "PRIMARY")
      ?.caption ?? "";

    if (photoAvailH > 40) {
      try {
        const photoBuf = await loadEmbeddableImage(primaryPhotoPath);
        if (!photoBuf) throw new Error("primary photo unreadable");

        // Available area for the image
        const photoAvailW = usableW;
        const imageTopY = cursorY + gapBelowLabel;

        // Get the intrinsic pixel dimensions of the image
        const dims = imageSize(photoBuf, doc);
        const imgW = dims.w;
        const imgH = dims.h;

        if (imgW > 0 && imgH > 0) {
          // Calculate the best fit that maximizes the image size within
          // the available area while preserving aspect ratio.
          // ratio = min(availW / imgW, availH / imgH)
          if (isTankOrVesselLayout) {
            // Tank / Vessel: caption and photograph together in ONE
            // combined bordered box — caption strip on top (only when the
            // user entered a caption; never a filename or automatic
            // caption), photograph fitted below at its original aspect
            // ratio. The box fills the available band between the details
            // grid and the sign-off block, so no empty photo area is
            // reserved when there is no image (the box is only drawn when
            // a primary photo exists) and the sign-off stays in place.
            const capText = primaryPhotoCaption && primaryPhotoCaption !== "Primary inspection photo"
              ? String(primaryPhotoCaption)
              : "";
            const capStripH = capText ? 18 : 0;
            const boxY = imageTopY;
            const boxH = photoAvailH;
            const innerH = boxH - capStripH - 4;
            const ratio = Math.min((photoAvailW - 8) / imgW, innerH / imgH);
            const drawW = imgW * ratio;
            const drawH = imgH * ratio;
            const drawX = MARGIN + (photoAvailW - drawW) / 2;
            const drawY = boxY + capStripH + 2 + Math.max(0, (innerH - drawH) / 2);

            // White fill first (transparent PNGs), then the caption —
            // ONLY the caption (Title Case, reference body size): no
            // figure label, no section label, no filename.
            doc.rect(MARGIN, boxY, photoAvailW, boxH).fill("#ffffff");
            if (capText) {
              doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
              let disp1 = titleCaseCaption(capText);
              if (doc.widthOfString(disp1) > photoAvailW - 12) {
                const keep1 = Math.floor(((photoAvailW - 12) / Math.max(1, doc.widthOfString(disp1))) * disp1.length);
                disp1 = disp1.slice(0, Math.max(1, keep1 - 1)) + "…";
              }
              const w1 = doc.widthOfString(disp1);
              doc.text(disp1, MARGIN + Math.max(4, (photoAvailW - w1) / 2), boxY + 4, { lineBreak: false });
              doc.fillColor("#000");
            }
            doc.image(photoBuf, drawX, drawY, {
              fit: [drawW, drawH],
              align: "center",
              valign: "center",
            });
            doc.rect(MARGIN, boxY, photoAvailW, boxH).stroke(TABLE_OUTER_BORDER);
            cursorY = boxY + boxH + 4;
          } else {
            // Pipeline reports use the same combined bordered box as
            // Tank / Vessel: caption strip on top, photograph fitted below
            // at its original aspect ratio (fit — never stretched).
            //
            // PRIMARY PHOTO CAPTION — only what the user entered, verbatim:
            // blank stays blank. No automatic "FIGURE 1" / "Figure 1: …"
            // label, no filename, and not the "Primary inspection photo"
            // default the upload endpoint stores for empty captions.
            const userCaption = String(primaryPhotoCaption ?? "").trim();
            const capText =
              userCaption && userCaption !== "Primary inspection photo"
                ? userCaption
                : "";
            const capStripH = capText ? 18 : 0;
            const boxY = imageTopY;
            const boxH = photoAvailH;
            const innerH = boxH - capStripH - 4;
            const ratio = Math.min((photoAvailW - 8) / imgW, innerH / imgH);
            const drawW = imgW * ratio;
            const drawH = imgH * ratio;
            const drawX = MARGIN + (photoAvailW - drawW) / 2;
            const drawY = boxY + capStripH + 2 + Math.max(0, (innerH - drawH) / 2);

            // White fill first, then the caption — ONLY the caption
            // (Title Case, reference body size): no figure label, no
            // section label, no filename.
            doc.rect(MARGIN, boxY, photoAvailW, boxH).fill("#ffffff");
            if (capText) {
              doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
              let disp1 = titleCaseCaption(capText);
              if (doc.widthOfString(disp1) > photoAvailW - 12) {
                const keep1 = Math.floor(((photoAvailW - 12) / Math.max(1, doc.widthOfString(disp1))) * disp1.length);
                disp1 = disp1.slice(0, Math.max(1, keep1 - 1)) + "…";
              }
              const w1 = doc.widthOfString(disp1);
              doc.text(disp1, MARGIN + Math.max(4, (photoAvailW - w1) / 2), boxY + 4, { lineBreak: false });
              doc.fillColor("#000");
            }
            doc.image(photoBuf, drawX, drawY, {
              fit: [drawW, drawH],
              align: "center",
              valign: "center",
            });
            doc.rect(MARGIN, boxY, photoAvailW, boxH).stroke(TABLE_OUTER_BORDER);
            cursorY = boxY + boxH + 4;
          }
        } else {
          // Couldn't parse image dimensions — use pdfkit's fit as fallback
          doc.image(photoBuf, MARGIN, imageTopY, {
            fit: [photoAvailW, photoAvailH],
            align: "center",
            valign: "top",
          });
          cursorY = imageTopY + photoAvailH + 4;
        }
      } catch {
        // Skip if image can't be read
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // SIGN-OFF — positioned at the BOTTOM of the first page.
  // Three signatories: Inspected By, Reviewed By, Approved By.
  // Each with name, designation, and date. Visually separated from the
  // client details above by a gap. The sign-off is anchored to the
  // bottom of the page (above the footer) regardless of how tall the
  // info grid is.
  // ═══════════════════════════════════════════════════════════════
  // RLE: the sign-off block is REMOVED from the first page (client
  // request — the page carries only header, captions, image, footer).
  if (!isRleFront) {
    const signW = (pageW - 2 * MARGIN - 2 * 4) / 3;
    const signBlocks = [
      {
        label: "Inspected By",
        name: report.inspectorName ?? "—",
        designation: (report as any).inspectorDesignation ?? "",
        // Editable sign-off date (calendar picker in the editor); legacy
        // reports fall back to the examination date they always showed.
        dateVal: (report as any).inspectedByDate
          ? new Date((report as any).inspectedByDate).toISOString().slice(0, 10)
          : fromDateStr,
      },
      {
        label: "Reviewed By",
        // Company-fixed reviewer (src/lib/reviewed-by.ts); the standard is
        // also the fallback when a legacy row has no stored reviewer.
        name: (report as any).secondReviewedByName || REVIEWED_BY_NAME,
        designation: (report as any).secondReviewedByDesignation || REVIEWED_BY_DESIGNATION,
        dateVal: (report as any).secondReviewedAt
          ? new Date((report as any).secondReviewedAt).toISOString().slice(0, 10)
          : "—",
      },
      {
        label: "Approved By",
        // Use the editable approvedByName field; fall back to approver.name
        name: (report as any).approvedByName ?? report.approver?.name ?? "—",
        designation: (report as any).approvedByDesignation ?? "",
        dateVal: report.approvedAt
          ? new Date(report.approvedAt).toISOString().slice(0, 10)
          : "—",
      },
    ];

    // Draw a horizontal separator line above the sign-off. Both layouts
    // anchor the sign-off toward the lower portion of the page: with a
    // photograph it always was; without one the centered details table
    // now leaves balanced whitespace above and below (the old early
    // reflow — which pulled the sign-off up under a top-hugging table —
    // is gone). Clamped so it can never cross the footer.
    doc.moveTo(MARGIN, signOffY - 6)
      .lineTo(pageW - MARGIN, signOffY - 6)
      .stroke("#ccc");

    // Draw sign-off heading
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
    doc.text("Sign-Off", MARGIN, signOffY);
    const boxY = signOffY + 20;

    for (let i = 0; i < signBlocks.length; i++) {
      const b = signBlocks[i];
      const x = MARGIN + i * (signW + 4);
      // Draw bordered box for each signatory
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.rect(x, boxY, signW, 64).stroke("#999");
      doc.text(b.label, x + 4, boxY + 4, { width: signW - 8 });
      doc.fillColor("#000");
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY);
      doc.text(b.name, x + 4, boxY + 20, { width: signW - 8 });
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.text(b.designation || "—", x + 4, boxY + 36, { width: signW - 8 });
      doc.fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.text(`Date: ${b.dateVal}`, x + 4, boxY + 50, { width: signW - 8 });
      doc.fillColor("#000");
    }
  }

  // ── TOC entry 1: General Information (the front page just rendered) ──
  // RLA (client correction): General Information is REMOVED from the
  // Table of Contents entirely — the numbering starts at the findings.
  if (reportType !== "RLE") {
    tocMainEntry("General Information");
  }

  // ═══════════════════════════════════════════════════════════════
  // TABLE OF CONTENTS — page 2, immediately after the front page.
  // Pass 1 draws only the heading and reserves reservedTocPages pages
  // (so every body page number is already final); pass 2 fills in the
  // collected section entries with their exact page numbers.
  //
  // MULTI-PAGE (client correction): the ToC is NEVER shrunk or truncated
  // to force one page — entries keep the comfortable 13/12 pt typography,
  // long titles WRAP instead of being cut, and the list continues
  // naturally onto the next page whenever it needs more room. The
  // reserved page count comes from the caller (generatePipelineReportPdf),
  // computed with the SAME row-metrics helper used here, so the
  // reservation always matches the drawn layout exactly and every
  // reported page number stays correct after pagination.
  // ═══════════════════════════════════════════════════════════════
  const TOC_MAIN_PT = 13;
  const TOC_SUB_PT = 12;
  const TOC_SUBSUB_PT = 11;
  const TOC_LINE_FACTOR = 1.3;
  const TOC_GROUP_GAP = 10;
  const TOC_CONT_TOP_PAD = 4;
  /** Shared row metrics for the draw pass and the page-count simulation —
      one source of truth so the reservation can never drift from the
      drawn layout (deterministic word wrap, no mid-word cuts). */
  const tocRowMetrics = (e: TocEntry) => {
    // Tier derives from the number shape itself — "4" = main, "4.1" =
    // subsection, "3.6.1" = sub-subsection — so drawn and simulated rows
    // always agree.
    const segs = e.num.split(".").length;
    const isMain = segs === 1;
    const isSubsub = segs >= 3;
    const entryPt = isMain ? TOC_MAIN_PT : isSubsub ? TOC_SUBSUB_PT : TOC_SUB_PT;
    doc.font(isMain ? FONT_BOLD : FONT_REGULAR).fontSize(entryPt);
    const pageStr = String(e.page);
    const pageStrW = doc.widthOfString(pageStr);
    const indent = isMain ? 0 : isSubsub ? 36 : 18;
    const label = isMain ? `${e.num}. ${e.title}` : `${e.num}  ${e.title}`;
    const maxLabelW = Math.max(60, pageW - 2 * MARGIN - indent - pageStrW - 30);
    const words = label.split(/\s+/);
    const lines: string[] = [];
    let cur = "";
    for (const w of words) {
      const t = cur ? `${cur} ${w}` : w;
      if (!cur || doc.widthOfString(t) <= maxLabelW) cur = t;
      else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    const lineH = entryPt * TOC_LINE_FACTOR;
    const rowH = Math.max(isMain ? 30 : isSubsub ? 20 : 22, lines.length * lineH + 6);
    return { isMain, entryPt, pageStr, pageStrW, indent, maxLabelW, lines, lineH, rowH };
  };
  // First row Y on a ToC page: 14 gap + heading + rule + 16 (mirrored by
  // the block below) — the simulation uses the same offset.
  const tocFirstRowY = (contentTop: number) => contentTop + 60;
  /** Count the pages the real entry list occupies with the drawn layout.
      Runs at the END of pass 1 (all entries collected) so the caller can
      re-reserve exactly this many ToC pages and re-render. */
  const simulateTocPages = (): number => {
    if (!collected.length) return 1;
    let sy = tocFirstRowY(contentTopY);
    let pages = 1;
    let first = true;
    for (const e of collected) {
      const m = tocRowMetrics(e);
      if (m.isMain && !first) sy += TOC_GROUP_GAP;
      first = false;
      if (sy + m.rowH > pageMaxY) {
        pages += 1;
        sy = contentTopY + TOC_CONT_TOP_PAD;
      }
      sy += m.rowH;
    }
    return pages;
  };
  const tocTopY = addNewPage();
  {
    // Comfortable breathing room between the page header band and the
    // "TABLE OF CONTENTS" heading.
    let ty = tocTopY + 14;
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_MAIN).fillColor("#000");
    doc.text("TABLE OF CONTENTS", MARGIN, ty, { width: usableW });
    ty += 30;
    doc.moveTo(MARGIN, ty - 10).lineTo(pageW - MARGIN, ty - 10).stroke(TABLE_OUTER_BORDER);
    // Clear space between the heading/rule and the first section entry.
    ty += 16;
    if (tocData && tocData.length > 0) {
      let first = true;
      for (const e of tocData) {
        const m = tocRowMetrics(e);
        // Extra space before every main section (except the first) so the
        // section groups read clearly separated from their subheadings.
        if (m.isMain && !first) ty += TOC_GROUP_GAP;
        first = false;
        // NATURAL PAGINATION: when the next row no longer fits, continue
        // on a fresh page — rows are never compressed and entries are
        // never cut off.
        if (ty + m.rowH > pageMaxY) ty = addNewPage() + TOC_CONT_TOP_PAD;
        const labelX = MARGIN + m.indent;
        doc.font(m.isMain ? FONT_BOLD : FONT_REGULAR).fontSize(m.entryPt).fillColor("#000");
        // Draw each wrapped line explicitly (no pdfkit LineWrapper → no
        // phantom page breaks); the dotted leader and the right-aligned
        // page number sit on the LAST line of the entry.
        m.lines.forEach((line, li) => {
          const ly = ty + li * m.lineH;
          doc.text(line, labelX, ly, { lineBreak: false });
          if (li === m.lines.length - 1) {
            const lastW = doc.widthOfString(line);
            const dotY = ly + (m.isMain ? 1 : 0);
            const dotStart = labelX + lastW + 6;
            const dotEnd = pageW - MARGIN - m.pageStrW - 6;
            if (dotEnd > dotStart + 8) {
              doc.font(FONT_REGULAR).fontSize(TOC_SUB_PT).fillColor("#9ca3af");
              const dot = " .";
              const dotW = doc.widthOfString(dot);
              for (let dx = dotStart; dx + dotW < dotEnd; dx += dotW) {
                doc.text(dot, dx, dotY, { lineBreak: false });
              }
              doc.fillColor("#000");
              doc.font(m.isMain ? FONT_BOLD : FONT_REGULAR).fontSize(m.entryPt).fillColor("#000");
            }
            doc.text(m.pageStr, pageW - MARGIN - m.pageStrW, ly, { lineBreak: false });
          }
        });
        ty += m.rowH;
      }
    } else {
      // Pass 1 — the ToC pages are RESERVED: the heading page plus any
      // extra pages the converged reservation demands. Body page numbers
      // stay exact because the reservation equals the drawn layout.
      for (let p = 1; p < reservedTocPages; p++) addNewPage();
    }
    doc.fillColor("#000");
  }

  // After the first page (header + sign-off) and the reserved TOC page,
  // start a new page for the remaining sections.
  // The TOC page (page 2) is RESERVED for the table of contents itself — the
  // report body always starts on a fresh page, whether or not findings content
  // exists. (Before the TOC existed, `y = 0` acted as a "no page yet" sentinel
  // that let startBodyOnFreshPage create the body page lazily; with the TOC
  // page as the current page that sentinel drew body content ON TOP of the TOC.)
  let y: number = addNewPage();

  // ═══════════════════════════════════════════════════════════════
  // SECTION ORDER (per latest spec — the descriptive sections
  // "Inspection Description", "Summary Of Site Observations" and
  // "Results" are no longer printed; only user-entered findings and
  // conclusion content reach the PDF):
  //   1. Test Results (data tables)
  //   2. Inspection Details → Conclusion (user-entered)
  //   3. Engineering Drawings
  //   4. Thickness Measurement Table / Inspection Data
  //   5. Inspection Photographs
  //   6. Certification (Equipment + Personnel)
  //
  // PAGE-BREAK RULE (applies to ALL sections):
  //   A heading must NEVER appear alone at the bottom of a page with its
  //   content starting on the next page. The helper below computes the
  //   body height BEFORE drawing the heading, then checks whether heading
  //   + body fit together on the current page. If they don't, BOTH move
  //   to a new page. This guarantees the heading is always visually
  //   connected to at least the beginning of its content.
  // ═══════════════════════════════════════════════════════════════

  // Helper: draw a bold heading followed by a body paragraph, ensuring the
  // heading is never left alone at the bottom of a page.
  //
  // Parameters:
  //   headingText    — the bold heading to render
  //   bodyText       — the body paragraph (plain text, will wrap)
  //   gapBefore      — vertical gap before the heading (default 8pt)
  //   gapAfter       — vertical gap between heading and body (default 14pt)
  //   headingFontSize — font size for the heading (default 9pt)
  //   bodyFontSize   — font size for the body (default 8pt)
  //
  // Behaviour:
  //   • Computes bodyH = wrapped height of bodyText at bodyFontSize.
  //   • Computes headingH ≈ 12pt (single line at 9pt).
  //   • totalH = gapBefore + headingH + gapAfter + bodyH + 6.
  //   • If y + totalH > pageMaxY, BOTH heading and body move to a new page.
  //   • If bodyH itself exceeds a full page, the body is rendered with
  //     pdfkit's auto-flow (the heading stays with the first portion of
  //     the body, the rest flows across pages naturally).
  const drawHeadingAndBody = (
    headingText: string,
    bodyText: string,
    gapBefore = 8,
    gapAfter = 8, // description sits immediately below its heading
    headingFontSize = FONT_SIZE_SUB,
    bodyFontSize = FONT_SIZE_BODY,
    onPage?: () => string | void,
  ) => {
    if (!bodyText || !bodyText.trim()) return;
    const usableW = pageW - 2 * MARGIN;
    // Rich values ("RT1:" run model) keep their bold/italic/underline,
    // text colours and highlight backgrounds in the PDF: the body is
    // measured with the rich layout engine and drawn run by run with the
    // same page-break flow as the plain path. Plain values are unchanged.
    const richSegsRaw = parseRt1(bodyText);
    // Unintended leading/trailing blank lines (stray Enters in the editor)
    // are stripped and interior double blank lines collapsed — headings sit
    // directly above their text with a consistent, tight gap. Typed text
    // and formatting are preserved.
    const sanitizedRich = richSegsRaw ? sanitizeRt1Segs(richSegsRaw) : null;
    const richSegs = sanitizedRich && sanitizedRich.length ? sanitizedRich : null;
    const richLineH = bodyFontSize * 1.28;
    // Compute body height at the body font size (BEFORE drawing the heading,
    // so we can decide whether to move to a new page first).
    let bodyH: number;
    if (richSegs) {
      doc.font(FONT_REGULAR).fontSize(bodyFontSize);
      bodyH = richBlockHeight(doc, usableW, richSegs, bodyFontSize, richLineH);
    } else {
      doc.font(FONT_REGULAR).fontSize(bodyFontSize);
      bodyH = doc.heightOfString(bodyText, { width: usableW });
    }
    // Heading height measured with the bold font at the heading size —
    // long headings wrap, so measure instead of assuming one line. The
    // "9.99 " prefix overestimates by at most a few points, which only
    // ever adds breathing room.
    doc.font(FONT_BOLD).fontSize(headingFontSize);
    const headingH = doc.heightOfString(`9.99 ${headingText}`, { width: usableW }) + 3;
    // PAGE-BREAK RULE: if heading + body don't fit on the current page,
    // move BOTH to a new page. This is the key rule — a heading must
    // NEVER appear alone at the bottom of a page.
    // If the body alone is taller than a full page, only require that the
    // heading + ~3 lines of body fit (the rest flows across pages naturally).
    const minBodyPreviewH = bodyFontSize * 3 + 4; // ~3 lines of body text
    const minNeeded = gapBefore + headingH + gapAfter + minBodyPreviewH;
    const totalNeeded = gapBefore + headingH + gapAfter + bodyH + 6;
    const needed = bodyH > pageMaxY - MARGIN ? minNeeded : totalNeeded;
    if (y + needed > pageMaxY) {
      y = addNewPage();
    }
    // TOC registration — AFTER the page-break decision, so the recorded
    // page number is the page the heading actually lands on. The callback
    // returns the TOC number ("2.1") and the heading displays that exact
    // number — one numbering source shared by the TOC and the body.
    const sectionNum = onPage ? onPage() : undefined;
    // Draw heading
    y += gapBefore;
    doc.font(FONT_BOLD).fontSize(headingFontSize).fillColor("#000");
    const headingLabel =
      typeof sectionNum === "string" && sectionNum ? `${sectionNum} ${headingText}` : headingText;
    doc.text(headingLabel, MARGIN, y, { width: usableW });
    // Move to body_top (heading height + gap-after)
    y += headingH + gapAfter;
    // Draw body — pdfkit will auto-flow across pages if the body is long.
    // The heading has already been drawn above on the same page, so it
    // stays visually connected to the start of the body.
    if (richSegs) {
      const drawn = drawRichBlock(doc, MARGIN, y, usableW, richSegs, bodyFontSize, {
        lineH: richLineH,
        maxY: pageMaxY,
        onPageBreak: () => addNewPage(),
        justify: true, // paragraph content is justified (item: text justification)
      });
      y = drawn.y + 6;
      doc.fillColor("#000");
      return;
    }
    const plainBody = sanitizePlainBody(bodyText);
    if (!plainBody.trim()) return;
    doc.font(FONT_REGULAR).fontSize(bodyFontSize);
    // Paragraph content is justified: both edges of every paragraph line
    // up (pdfkit stretches inter-word spaces; the last line stays left).
    doc.text(plainBody, MARGIN, y, { width: usableW, align: "justify" });
    // After pdfkit renders the text (possibly across multiple pages), doc.y
    // is the current y position. Sync our local y.
    y = doc.y + 6;
    doc.fillColor("#000");
  };

  // Findings sections share one TOC main section ("Inspection Details");
  // it is registered lazily at the first drawn findings heading.
  let inspectionDetailsMain: number | null = null;
  const detailsMain = (): number => {
    if (inspectionDetailsMain === null) inspectionDetailsMain = tocMainEntry("Inspection Details");
    return inspectionDetailsMain;
  };

  // ── INSPECTION DESCRIPTION / SUMMARY OF SITE OBSERVATIONS / RESULTS ──
  // Restored: the descriptive sections entered in the form's step 3 are
  // printed again for every report type, in the original order and with
  // their original names, gaps and font sizes. Each section is drawn only
  // when it actually contains text (empty sections stay hidden), and the
  // Conclusion below renumbers automatically via the shared TOC counter.
  // Rich-text values keep their bold/italic/underline, colours and
  // highlights through drawHeadingAndBody's rich layout engine.
  // RLA EXCLUSION (client correction): the four descriptive sections
  // (Inspection Description · Summary Of Site Observations · Results ·
  // Conclusion) are REMOVED from the RLA report completely — editor,
  // PDF, Word, Table of Contents and numbering. The RLA report's findings
  // print under "Inspection Details" as 3.1 Result and Conclusion and
  // 3.2 Observation and Summary ONLY (see renderRleResultsBody). Every
  // other report family keeps these sections untouched.
  if (reportType !== "RLE") {

  // ── 1. INSPECTION DESCRIPTION ──
  if (report.inspectionDescription) {
    drawHeadingAndBody(
      "Inspection Description",
      report.inspectionDescription,
      10,  // larger gap before this section
      14,
      FONT_SIZE_SUB,
      FONT_SIZE_BODY,
      () => tocSubEntry(detailsMain(), "Inspection Description"),
    );
  }

  // ── 2. SUMMARY OF SITE OBSERVATIONS ──
  {
    const text = ((report as any).siteObservationSummary ?? "").trim();
    if (text) {
      drawHeadingAndBody(
        "Summary Of Site Observations",
        text,
        8,
        14,
        FONT_SIZE_SUB,
        FONT_SIZE_BODY,
        () => tocSubEntry(detailsMain(), "Summary Of Site Observations"),
      );
    }
  }

  // ── 3. RESULTS ──
  {
    const text = ((report as any).results ?? "").trim();
    if (text) {
      drawHeadingAndBody(
        "Results",
        text,
        8,
        14,
        FONT_SIZE_SUB,
        FONT_SIZE_BODY,
        () => tocSubEntry(detailsMain(), "Results"),
      );
    }
  }

  // ── CONCLUSION (auto-numbered under Inspection Details) ──
  {
    const text = ((report as any).conclusion ?? "").trim();
    if (text) {
      drawHeadingAndBody(
        "Conclusion",
        text,
        8,
        8,
        FONT_SIZE_SUB,
        FONT_SIZE_BODY,
        () => tocSubEntry(detailsMain(), "Conclusion"),
      );
    }
  }
  } // end reportType !== "RLE" — descriptive sections excluded from RLA

  // ═══════════════════════════════════════════════════════════════
  // 5. DRAWING PAGES — each drawing image (or each page of a PDF drawing)
  // gets its own full PDF page, centered, preserving aspect ratio.
  // Drawings appear BEFORE the measurement table.
  //
  // IMPORTANT: DPT / DPPT, MPT, Weld Scan, and Condition Assessment
  // reports DO NOT include engineering drawing uploads. For those report
  // types the linkedDrawings array is ignored entirely (the form hides
  // the drawing upload step too), so the PDF jumps straight from the
  // cover / findings to the inspection table.
  // ═══════════════════════════════════════════════════════════════
  const includeDrawings = !NO_DRAWINGS_REPORT_TYPES.includes(reportType);
  // RLA (RLE): the linked drawings print inside "3.2 Equipment Drawing"
  // (renderRleRemnantLifeBody) — the generic position below is skipped for
  // that report type; the SAME renderer is reused there so the drawing
  // pages keep their exact layout everywhere.
  const renderLinkedDrawingPages = async (): Promise<void> => {
    if (linkedDrawings.length === 0) return;
    let drawingsRegistered = false;
    const registerDrawingsToc = () => {
      if (reportType === "RLE") return; // the ToC entry is the "3.2 Equipment Drawing" branch sub
      if (!drawingsRegistered) {
        drawingsRegistered = true;
        // UT thickness reports head the section "UT Drawings"; the other
        // drawing-carrying types (Visual / Condition / VBT) keep the
        // existing "Engineering Drawings" heading.
        tocMainEntry(UT_REPORT_TYPES.includes(reportType) ? "UT Drawings" : "Engineering Drawings");
      }
    };
    // Caption sequence: the automatic drawing number is ALWAYS displayed
    // and the user caption (DrawingInspectionLink.caption) is shown
    // alongside it — the caption never replaces the number:
    //   no caption  → "Drawing 1"
    //   caption     → "Drawing 1 – Pipeline Layout"
    let drawingSeq = 0;
    // VBT renders through its own generator; this comparison stays only as a
    // legacy guard for old records (the string form keeps it type-safe).
    const isVbtDrawings = (reportType as string) === "VBT";
    // UT drawing pages (Pipeline / Vessel / Tank UT) use the split layout:
    // the automatic "Drawing N" heading on its own line + the custom
    // caption below it. Other families keep the combined single-line band.
    const isUtDrawings = UT_REPORT_TYPES.includes(reportType);
    const drawingHeading = (seq: number, caption: string): string => {
      const c = caption.trim();
      let heading = c ? `Drawing ${seq} – ${c}` : `Drawing ${seq}`;
      // Keep the heading on one line: shrink overly long captions with an
      // ellipsis instead of overflowing the page edge.
      const maxW = pageW - 2 * MARGIN - 8;
      while (doc.widthOfString(heading) > maxW && c.length > 8) {
        const cut = Math.floor(heading.length * (maxW / doc.widthOfString(heading)));
        heading = heading.slice(0, Math.max(8, cut - 1)).trimEnd() + "…";
      }
      return heading;
    };
    // UT thickness reports print the section heading "UT Drawings" on the
    // first drawing page (the TOC entry carries the same title); other
    // drawing-carrying families keep their existing page layout.
    const printsUtDrawingsHeading = UT_REPORT_TYPES.includes(reportType);
    let utDrawingsHeadingPending = printsUtDrawingsHeading;
    for (const drawing of linkedDrawings) {
      drawingSeq += 1;
      const sectionHeading = utDrawingsHeadingPending
        ? "UT Drawings"
        : (rleDrawingSectionHeading ?? undefined);
      utDrawingsHeadingPending = false;
      rleDrawingSectionHeading = null;
      const captionText = drawingHeading(drawingSeq, drawing.caption ?? "");
      const utHeading = `Drawing ${drawingSeq}`;
      const utCaption = (drawing.caption ?? "").trim();
      const ext = (drawing.fileExtension || "").toLowerCase();
      const filePath = resolveStoredFile(drawing.filePath);

      if (!filePath) {
        // Missing file — still emit a placeholder page so the structure
        // is visible
        addNewPage();
        registerDrawingsToc();
        drawDrawingPlaceholder(
          doc, drawing,
          `[File missing on disk: ${drawing.fileName}]\n\nThe drawing file could not be found.`,
          captionText, pageW, pageH, contentTopY, sectionHeading,
          isUtDrawings ? utHeading : undefined, isUtDrawings ? utCaption : undefined,
        );
        continue;
      }

      if (ext === ".pdf") {
        // Rasterize each page of the PDF drawing
        const pageBuffers = await rasterizePdfPages(filePath);
        if (pageBuffers.length === 0) {
          addNewPage();
          drawDrawingPlaceholder(
            doc, drawing,
            `[Could not rasterize PDF: ${drawing.fileName}]\n\n` +
            `The PDF could not be converted to images. The file may be corrupted ` +
            `or the conversion tool is unavailable.`,
            captionText, pageW, pageH, contentTopY, sectionHeading,
            isUtDrawings ? utHeading : undefined, isUtDrawings ? utCaption : undefined,
          );
          continue;
        }
        // One output page per source PDF page
        for (let p = 0; p < pageBuffers.length; p++) {
          addNewPage();
          registerDrawingsToc();
          if (isVbtDrawings) {
            drawVbtDrawingPage(doc, drawing, pageBuffers[p], captionText, pageW, pageH, contentTopY);
          } else {
            drawDrawingImagePage(doc, drawing, pageBuffers[p], captionText, pageW, pageH, contentTopY, sectionHeading,
              isUtDrawings ? utHeading : undefined, isUtDrawings ? utCaption : undefined);
          }
        }
      } else if (
        ext === ".png" || ext === ".jpg" || ext === ".jpeg" ||
        ext === ".webp" || ext === ".tif" || ext === ".tiff"
      ) {
        // Embed the image directly on its own page
        const imgBuf = readImageBuffer(filePath);
        if (!imgBuf) {
          addNewPage();
          drawDrawingPlaceholder(
            doc, drawing,
            `[Could not read image: ${drawing.fileName}]`,
            captionText, pageW, pageH, contentTopY,
            undefined,
            isUtDrawings ? utHeading : undefined, isUtDrawings ? utCaption : undefined,
          );
          continue;
        }
        addNewPage();
        registerDrawingsToc();
        if (isVbtDrawings) {
          drawVbtDrawingPage(doc, drawing, imgBuf, captionText, pageW, pageH, contentTopY);
        } else {
          drawDrawingImagePage(doc, drawing, imgBuf, captionText, pageW, pageH, contentTopY, sectionHeading,
            isUtDrawings ? utHeading : undefined, isUtDrawings ? utCaption : undefined);
        }
      } else {
        // DWG / DXF / unsupported — show a placeholder
        addNewPage();
        registerDrawingsToc();
        drawDrawingPlaceholder(
          doc, drawing,
          `[${ext.toUpperCase()} File: ${drawing.fileName}]\n\n` +
          `Preview is not available for native CAD formats. The original file ` +
          `is preserved on disk and can be downloaded separately.`,
          captionText, pageW, pageH, contentTopY, sectionHeading,
          isUtDrawings ? utHeading : undefined, isUtDrawings ? utCaption : undefined,
        );
      }
    }
    // The drawings loop leaves the LAST drawing page as the current page
    // while `y` still points at whatever body/findings page preceded it.
    // Reset the cursor to "page full" semantics: every body branch below
    // must start on a fresh page (startBodyOnFreshPage treats y === 0 as
    // "create a page", and the thickness branch's explicit checks break
    // first). Without this, body content could draw on top of a drawing.
    y = 0;
  };
  if (includeDrawings && reportType !== "RLE") await renderLinkedDrawingPages();

  // ═══════════════════════════════════════════════════════════════
  // BODY CONTENT — type-specific
  //   • PIPELINE_THICKNESS → measurement table (11 columns + custom)
  //   • PIPELINE_VISUAL    → visual observations table
  //   • PIPELINE_CONDITION → condition assessment fields (labeled grid)
  //
  // If drawings were emitted, the body starts on a fresh page.
  // Otherwise, continue on the same page if there's room, else a new page.
  // ═══════════════════════════════════════════════════════════════
  // Exact measurement-table header height (main row + clock group band) —
  // used for the page-break checks and the y advancement after each
  // drawTableHeader call, so the two can never disagree.
  const tableHeaderH = tableHeaderTotalH(doc, allCols, colWidths);
  const rowH2 = orientation === "landscape" ? 34 : 28;
  // `y` was already declared above (before the findings sections).

  // Helper: decide whether to start on a fresh page or continue.
  // Uses pageMaxY (not maxRowY) because these pages don't have a sign-off.
  // If y === 0, no page was created after the first page (because there
  // was no findings content), so we MUST create a new page here — the
  // first page is full with the cover/sign-off and can't hold body content.
  // If drawings were emitted (only possible when includeDrawings is true
  // AND at least one drawing was attached), the body always starts on a
  // fresh page. Otherwise, continue on the same page if there's room,
  // else a new page.
  const startBodyOnFreshPage = (neededSpace: number) => {
    if (y === 0) {
      // No page exists after the first page — create one now.
      y = addNewPage();
    } else if (includeDrawings && linkedDrawings.length > 0) {
      y = addNewPage();
    } else if (y + neededSpace > pageMaxY) {
      y = addNewPage();
    } else {
      y += 10;
    }
  };

// ─── VESSEL SECTION RENDERERS (shared with the Combined NDT report) ───
// The four bodies below are the EXACT code that used to run inline in the
// per-type branches, moved verbatim into local functions so the Combined
// NDT report (VESSEL_COMBINED) can call all four in sequence. Every
// existing report type renders byte-identical output (same code, same
// closures, same order of operations — the branches simply call them).

type GalleryPhoto = (typeof allPhotos)[number];

const renderVesselDptBody = () => {
    // ─── VESSEL DPT REPORT BODY ───
    // Renders, in this order:
    //   1. "DYE PENETRANT TESTING PARAMETERS" — two-column table with
    //      Vessel Orientation + Date of Examination + 16 typeable fields.
    //   2. "Consumable Details" — 3-row grid (Solvent / Penetrant /
    //      Developer) × Make / Product / Batch Number / Expiry Date.
    //   3. "Dye Penetrant Testing Details" — table with Part Details |
    //      Type of Weld | Size of Indication Approx. (mm) |
    //      Observation & Result.
    //   4. Photographs are handled by the shared photo-gallery section
    //      below ("Inspection Photographs").
    startBodyOnFreshPage(160);

    const vdptReport = report as any;
    const vdptIsRle = reportType === "RLE";
    const vdptBranch = (vdptIsRle ? rleMethodBranch("DPT") : null) ?? makeTocBranch(vdptIsRle ? "DPT" : "Dye Penetrant Testing");
    currentTestBranch = vdptBranch;

    // ─── 1. DYE PENETRANT TESTING PARAMETERS ───
    {
      const procedureRows: Array<[string, string | null]> = [
        ["Date of Examination", vdptReport.dptDateOfExamination
          ? new Date(vdptReport.dptDateOfExamination).toISOString().slice(0, 10)
          : null],
        ["Testing Standard", vdptReport.dptTestingStandard],
        ["Acceptance Criteria", vdptReport.dptAcceptanceCriteria],
        ["Surface Preparation", vdptReport.dptSurfacePreparation],
        ["Surface Temperature", formatWithUnit(vdptReport.dptSurfaceTemperature, "°C")],
        ["Penetrant Type", vdptReport.dptPenetrantType],
        ["Method of Pre-cleaning", vdptReport.dptMethodOfPreCleaning],
        ["Drying Time After Pre-cleaning", formatWithUnit(vdptReport.dptDryingTimeAfterPreCleaning, "minutes")],
        ["Method of Applying Penetrant", vdptReport.dptMethodOfApplyingPenetrant],
        ["Penetrating Time", formatWithUnit(vdptReport.dptPenetratingTime, "minutes")],
        ["Method of Removing Excess Penetrant", vdptReport.dptMethodOfRemovingExcessPenetrant],
        ["Method of Applying Developer", vdptReport.dptMethodOfApplyingDeveloper],
        ["Development Time", formatWithUnit(vdptReport.dptDevelopmentTime, "minutes")],
        ["Interpretation Time", formatWithUnit(vdptReport.dptInterpretationTime, "minutes")],
        ["Lighting Equipment", formatWithUnit(vdptReport.dptLightingEquipment, "Lux")],
        ["Post Cleaning", vdptReport.dptPostCleaning],
      ];
      const dptParamsTitle = vdptIsRle ? "DPT Testing Parameters" : "Dye Penetrant Testing Parameters";
      y = drawDptProcedureTable(doc, procedureRows, `${vdptBranch.sub(dptParamsTitle)} ${dptParamsTitle}`, DPT_ACCENT, y, pageW, pageMaxY, addNewPage, { fontSize: FONT_SIZE_BODY });      y += 8;
    }

    // ─── 2. CONSUMABLE DETAILS ───
    // 3 rows (Solvent / Penetrant / Developer) × 5 columns
    // (Consumable | Make | Product / Description | Batch Number | Expiry Date).
    // RLE: this section is REMOVED entirely from the report (client
    // correction) — no heading, no table and no blank space remains.
    if (!vdptIsRle) {
      // drawDptTableHeader draws a fixed 36pt-tall header — advance y by
      // the same amount so the first data row never overlaps the header.
      const consumableRows: Array<[string, string | null, string | null]> = [
        ["Solvent", vdptReport.vdptSolventMake, vdptReport.vdptSolventProduct],
        ["Penetrant", vdptReport.vdptPenetrantMake, vdptReport.vdptPenetrantProduct],
        ["Developer", vdptReport.vdptDeveloperMake, vdptReport.vdptDeveloperProduct],
      ];
      y = drawDptConsumablesTable(doc, consumableRows, `${vdptBranch.sub("Consumable Details")} Consumable Details`, DPT_ACCENT, y, pageW, pageMaxY, addNewPage, contentTopY, { fontSize: FONT_SIZE_BODY });      y += 10;
    }

    // ─── 3. DYE PENETRANT TESTING DETAILS ───
    // Table: Sl. No | Part Details | Type of Weld | Size of Indication
    // Approx. (mm) | Observation & Result. Rows come from the shared
    // DptObservation storage (description → Part Details, weldType →
    // Type of Weld, indicationSize → Size of Indication, remarks →
    // Observation & Result).
    const vdptObs = vdptReport.dptObservations ?? report.dptObservations ?? [];
    // Redesigned 10 pt results table — new column set with Weld Dimension
    // and Type of Indication; legacy rows fall back to remarks / result
    // for the Observation & Result cell.
      const dptDetailsTitle = vdptIsRle ? "DPT Testing Details" : "Dye Penetrant Testing Details";
      y = drawDptResultsTable(
        doc,
        (vdptObs as Array<Record<string, unknown>>).map((o, i) => ({
          serialNo: (o.serialNo as number) ?? i + 1,
          part: String(o.description ?? ""),
          weld: displayWeldType(o.weldType as string, o.customWeldType as string),
          dim: stripMmSuffix(String(o.weldDimension ?? "")),
          joints: String(o.noOfJoints ?? ""),
          indType: String(o.indicationType ?? ""),
          size: formatWithUnit(String(o.indicationSize ?? ""), "mm"),
          obs: String(o.observationResult || o.remarks || o.result || ""),
          // Result: the dropdown value, or the typed custom result when
          // "Custom" is selected (RLE).
          res: vdptIsRle && o.resultStatus === "Custom"
            ? String(o.resultCustom ?? o.result ?? "").trim()
            : String(o.resultStatus ?? ""),
        })),
        `${vdptBranch.sub(dptDetailsTitle)} ${dptDetailsTitle}`,
      DPT_ACCENT,
      "No DPT details recorded.",
      y, pageW, pageMaxY, addNewPage, contentTopY, { fontSize: FONT_SIZE_BODY, neutralResult: vdptIsRle },
    );
  };

const renderVesselMptBody = () => {
    // ─── VESSEL MPT REPORT BODY ───
    // Renders, in this order:
    //   1. "Magnetic Particle Testing Parameters" — two-column table with
    //      Vessel Orientation line + Date of Examination + 18 typeable
    //      procedure fields (all editable in the form, nothing hardcoded).
    //   2. "Consumable Details" — 2-row grid (White Contrast / Wet Particle
    //      Iron Ink) × Make / Product / Lot Number / Expiry Date.
    //   3. "Magnetic Particle Testing Details" — table with Part Details |
    //      ID | Weld Dimension | Size of Indication Approx. (mm) |
    //      Observation & Result. Rows come from the vmptRows JSON column.
    //   4. Photographs are handled by the shared photo-gallery section
    //      below ("Inspection Photographs").
    startBodyOnFreshPage(160);

    const vmptReport = report as any;
    const vmptIsRle = reportType === "RLE";
    const vmptBranch = (vmptIsRle ? rleMethodBranch("MPT") : null) ?? makeTocBranch(vmptIsRle ? "MPT" : "Magnetic Particle Testing");
    currentTestBranch = vmptBranch;

    // ─── 1. MAGNETIC PARTICLE TESTING PARAMETERS ───
    {
      const procRowH = 18;
      if (y + 24 + procRowH > pageMaxY) { y = addNewPage(); }
      y += 6;
      const mptParamsTitle = vmptIsRle ? "MPT Testing Parameters" : "Magnetic Particle Testing Parameters";
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(DPT_ACCENT);
      doc.text(`${vmptBranch.sub(mptParamsTitle)} ${mptParamsTitle}`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      const procedureRows: Array<[string, string | null]> = [
        ["Date of Examination", vmptReport.mptDateOfExamination
          ? new Date(vmptReport.mptDateOfExamination).toISOString().slice(0, 10)
          : null],
        ["Testing Standard", vmptReport.mptTestingStandard],
        ["Acceptance Criteria", vmptReport.mptAcceptanceCriteria],
        ["Surface Preparation", vmptReport.mptSurfacePreparation],
        ["Surface Temperature", formatWithUnit(vmptReport.mptSurfaceTemperature, "°C")],
        ["Type of Instrument", vmptReport.mptTypeOfInstrument],
        ["Instrument Serial No.", vmptReport.mptInstrumentSerialNo],
        ["Instrument / Calibration Date", vmptReport.mptCalibrationDate
          ? new Date(vmptReport.mptCalibrationDate).toISOString().slice(0, 10)
          : null],
        ["Type of Magnetization", vmptReport.mptTypeOfMagnetization],
        ...((vmptReport.mptTypeOfInstrument ?? "") === "" || vmptReport.mptTypeOfInstrument === "Electromagnetic Yoke"
          ? [["Yoke Lifting Capacity", vmptReport.mptAcYokeLiftingCapacity] as [string, string | null]]
          : []),
        ["Pole Spacing", formatWithUnit(vmptReport.mptAcYokePoleSpacing, "mm")],
        ["MPT Method", vmptReport.mptMethod],
        ["Type of Current", vmptReport.mptTypeOfCurrent],
        ["Contrast Medium", vmptReport.mptContrastMedium],
        ["Method of Pre-cleaning", vmptReport.mptMethodOfPreCleaning],
        ["Method of Applying White Contrast", vmptReport.mptMethodOfApplyingWhiteContrast],
        ["Magnetic Medium", vmptReport.mptMagneticMedium],
        ["Method of Applying Magnetic Medium", vmptReport.mptMethodOfApplyingMagneticMedium],
        ["Development Time", formatWithUnit(vmptReport.mptDevelopmentTime, "minutes")],
        ["Interpretation Time", formatWithUnit(vmptReport.mptInterpretationTime, "minutes")],
        ["Lighting Equipment", vmptReport.mptLightingEquipment],
        ["Post Cleaning", vmptReport.mptPostCleaning],
      ];

      const procLabelW = (pageW - 2 * MARGIN) * 0.38;
      const procValueW = (pageW - 2 * MARGIN) - procLabelW;

      for (const [label, value] of procedureRows) {
        // Empty fields are omitted entirely — no "—" filler rows.
        if (!value || !String(value).trim()) continue;
        const m = kvRowMetrics(doc, label, String(value), procLabelW, procValueW);
        if (y + m.rowH > pageMaxY) { y = addNewPage(); }
        drawKvRow(doc, y, procLabelW, procValueW, m);
        y += m.rowH;
      }
      y += 8;
    }

    // ─── 2. CONSUMABLE DETAILS ───
    // 2 rows (White Contrast / Wet Magnetic Particle Ink / Suspension) ×
    // 3 columns (Consumable | Make | Product / Description). Lot Number and
    // Expiry Date were removed from the report (the DB keeps the legacy
    // columns for old records). Vessel uses the vmpt* Make / Product columns.
    // RLE: this section is REMOVED entirely from the report (client
    // correction) — no heading, no table and no blank space remains.
    if (!vmptIsRle) {
      const consUsable = pageW - 2 * MARGIN;
      const consColWidths = orientation === "landscape"
        ? [110, 160, Math.max(160, consUsable - 110 - 160)]
        : [90, 110, Math.max(120, consUsable - 90 - 110)];
      const consHeaders = ["Consumable", "Make", "Product / Description"];
      // Measure the REAL wrapped header height BEFORE the heading so the
      // heading + header + first row always travel together (no orphaned
      // headings at the bottom of a page).
      const realConsHeaderH = gridHeaderHeight(doc, consHeaders, consColWidths);
      if (y + 24 + realConsHeaderH + 22 > pageMaxY) { y = addNewPage(); }
      y += 4;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(DPT_ACCENT);
      doc.text(`${vmptBranch.sub("Consumable Details")} Consumable Details`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      drawDptTableHeader(doc, consHeaders, consColWidths, y, pageW, TABLE_BODY_FONT, realConsHeaderH);
      y += realConsHeaderH;

      const consumableRows: Array<[string, string | null, string | null]> = [
        ["White Contrast", vmptReport.vmptWhiteContrastMake, vmptReport.vmptWhiteContrastProduct],
        ["Wet Magnetic Particle Ink / Suspension", vmptReport.vmptInkMake, vmptReport.vmptInkProduct],
      ];

      for (const row of consumableRows) {
        const cells = row.map((v, i) => (v && String(v).trim()) ? String(v).trim() : (i === 0 ? "" : "—"));
        const { linesPer, rowH: rh, lineH } = gridRowMetrics(doc, cells, consColWidths, [0], TABLE_BODY_FONT, 22);
        if (y + rh > pageMaxY) {
          addNewPage();
          drawDptTableHeader(doc, consHeaders, consColWidths, contentTopY, pageW, TABLE_BODY_FONT, realConsHeaderH);
          y = contentTopY + realConsHeaderH;
        }
        drawGridRow(doc, linesPer, consColWidths, y, rh, lineH, ["left", "left", "left"], [0]);
        y += rh;
      }
      y += 10;
    }

    // ─── 3. MAGNETIC PARTICLE TESTING DETAILS ───
    // Table: Sl. No | Part Details | ID | Weld Dimension | Size of
    // Indication Approx. (mm) | Observation & Result. Rows come from the
    // vmptRows JSON column stored on the report.
    {
      let vmptObs: Array<Record<string, string>> = [];
      try {
        const parsed = JSON.parse(vmptReport.vmptRows ?? "[]");
        if (Array.isArray(parsed)) vmptObs = parsed;
      } catch {}
      const vRowH = 28;
      const vUsable = pageW - 2 * MARGIN;
      const vSlW = 36;
      const vPartW = orientation === "landscape" ? 150 : 110;
      const vIdW = orientation === "landscape" ? 70 : 55;
      const vDimW = orientation === "landscape" ? 100 : 80;
      const vJointW = orientation === "landscape" ? 58 : 50;
      const vSizeW = orientation === "landscape" ? 85 : 75;
      // Observation and Result are separate columns; Result is a narrow
      // dropdown column sized for the "Rejected" label at the body font.
      const vResW = orientation === "landscape" ? 66 : 58;
      // Observation takes the EXACT remainder so the column sum always
      // equals the usable page width — a floor here made the table wider
      // than the margins in portrait (header and body right borders
      // disagreed by ~5pt and the table crossed the right margin).
      const vObsW = vUsable - vSlW - vPartW - vIdW - vDimW - vJointW - vSizeW - vResW;
      const vColWidths = [vSlW, vPartW, vIdW, vDimW, vJointW, vSizeW, vObsW, vResW];
      const vHeaders = ["Sl.\nNo", "Part Details", "ID", "Weld\nDimension\n(mm)", "No. of\nJoints", "Size of Indication\nApprox. (mm)", "Observation", "Result"];

      // Measure the REAL wrapped header height BEFORE drawing the heading,
      // and fit heading + header + first row together — a section heading
      // must never sit alone at the bottom of a page while its table moves
      // to the next one.
      const realVHeaderH = gridHeaderHeight(doc, vHeaders, vColWidths);
      if (y + 24 + realVHeaderH + vRowH > pageMaxY) { y = addNewPage(); }
      y += 4;
      const mptDetailsTitle = vmptIsRle ? "MPT Testing Details" : "Magnetic Particle Testing Details";
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(DPT_ACCENT);
      doc.text(`${vmptBranch.sub(mptDetailsTitle)} ${mptDetailsTitle}`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      drawDptTableHeader(doc, vHeaders, vColWidths, y, pageW, TABLE_BODY_FONT, realVHeaderH);
      y += realVHeaderH;

      for (let ri = 0; ri < vmptObs.length; ri++) {
        const obs = vmptObs[ri];
        const cells: string[] = [
          String(ri + 1),
          obs.partDetails ?? "—",
          obs.idNo ?? "—",
          stripMmSuffix(String(obs.weldDimension ?? "")) || "—",
          pdfDigitsOnly(String(obs.noOfJoints ?? "")) || "—",
          stripMmSuffix(String(obs.indicationSize ?? "")) || "—",
          obs.observationResult ?? "—",
          // Result: the dropdown value, or the typed custom result when
          // "Custom" is selected (RLE).
          obs.result === "Custom"
            ? ((obs.resultCustom ?? "").trim() || "—")
            : obs.result === "Accepted" || obs.result === "Rejected" ? obs.result : "—",
        ];
        const { linesPer, rowH: rh, lineH } = gridRowMetrics(doc, cells, vColWidths, [vColWidths.length - 1], TABLE_BODY_FONT, 26);
        // Widow rule: a continuation page never holds a single data row.
        const rowsAfter = vmptObs.length - ri - 1;
        const widowBreak = rowsAfter === 1 && y + 2 * rh > pageMaxY;
        if (y + rh > pageMaxY || widowBreak) {
          addNewPage();
          drawDptTableHeader(doc, vHeaders, vColWidths, contentTopY, pageW, TABLE_BODY_FONT, realVHeaderH);
          y = contentTopY + realVHeaderH;
        }
        const aligns: Array<"left" | "center"> = vHeaders.map((_, i) => (i === 0 || i === vHeaders.length - 1 ? "center" : "left"));
        // RLE: neutral result cells — no red / green highlighting.
        const resStyle = !vmptIsRle && obs.result === "Accepted"
          ? { bg: DPT_RESULT_ACCEPT_BG, fg: DPT_RESULT_ACCEPT_FG }
          : !vmptIsRle && obs.result === "Rejected"
            ? { bg: DPT_RESULT_REJECT_BG, fg: DPT_RESULT_REJECT_FG }
            : undefined;
        const cellStyles = vHeaders.map((_, i) => (i === vHeaders.length - 1 ? resStyle : undefined));
        drawGridRow(doc, linesPer, vColWidths, y, rh, lineH, aligns, [], TABLE_BODY_FONT, cellStyles);
        y += rh;
      }

    }
  };

const renderVesselWeldScanBody = () => {
    // ─── VESSEL WELD SCAN REPORT BODY ───
    // Renders, in this order:
    //   1. "Weld Scan Testing Parameters" — two-column table grouped into
    //      General Information / Equipment Details / Cable Details /
    //      Calibration Details / Other Testing Parameters (all typeable,
    //      nothing hardcoded from any sample).
    //   2. "Probe Details" — fixed 4-probe grid (Longitudinal Wave 0°,
    //      Shear Wave 45° / 60° / 70°) with Frequency / Probe Size /
    //      Serial Number entered by the user.
    //   3. "Weld Scan Testing Details" — Vessel column set: Sl. No |
    //      Component | Plate / Weld ID | Weld Dimension | Probe Angle |
    //      Probe Frequency | Observation & Result. Rows come from the
    //      vwsDetailRows JSON column. The header row repeats on page
    //      breaks so long tables stay readable.
    //   4. Photographs are handled by the shared photo-gallery section
    //      below (after the testing details, before certification).
    startBodyOnFreshPage(200);

    const vwsReport = report as any;
    const vwsIsRle = reportType === "RLE";
    const vwsBranch = (vwsIsRle ? rleMethodBranch("Weld Scan") : null) ?? makeTocBranch("Weld Scan");
    currentTestBranch = vwsBranch;
    const vwsUsableW = pageW - 2 * MARGIN;
    const vwsAccent = "#1f2937"; // dark neutral slate — unified light-blue theme

    // Helper: draw one two-column label/value row. Group header rows are
    // drawn as full-width tinted rows.
    const vwsRowH = 18;
    const vwsLabelW = vwsUsableW * 0.38;
    const vwsValueW = vwsUsableW - vwsLabelW;
    const drawVwsParamRow = (label: string, value: string | null | undefined, isDate = false) => {
      // Same metrics-first pattern as drawUtmParamRow — no pre-painted
      // strip, so a page break can never leave an empty row behind.
      let displayText = value && String(value).trim() ? String(value).trim() : "";
      if (isDate && displayText) {
        try { displayText = new Date(displayText).toISOString().slice(0, 10); } catch {}
      }
      const m = kvRowMetrics(doc, label, displayText, vwsLabelW, vwsValueW);
      if (y + m.rowH > pageMaxY) { y = addNewPage(); }
      drawKvRow(doc, y, vwsLabelW, vwsValueW, m);
      y += m.rowH;
    };

    // ─── 1. WELD SCAN TESTING PARAMETERS ───
    {
      if (y + 24 + vwsRowH > pageMaxY) { y = addNewPage(); }
      y += 6;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(vwsAccent);
      doc.text(`${vwsBranch.sub("Weld Scan Testing Parameters")} Weld Scan Testing Parameters`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      drawVwsParamRow("Date of Examination", vwsReport.vwsDateOfExamination, true);
      drawVwsParamRow("Testing Standard", vwsReport.vwsTestingStandard);
      drawVwsParamRow("Acceptance Criteria", vwsReport.vwsAcceptanceCriteria);
      drawVwsParamRow("UT Procedure", vwsReport.vwsUtProcedure);

      drawVwsParamRow("Equipment Make", vwsReport.vwsEquipmentMake);
      drawVwsParamRow("Equipment Model", vwsReport.vwsEquipmentModel);
      drawVwsParamRow("Equipment Serial Number", vwsReport.vwsEquipmentSerialNo);
      drawVwsParamRow("Calibration Due Date", vwsReport.vwsCalibrationDueDate, true);

      drawVwsParamRow("Cable Length", formatWithUnit(vwsReport.vwsCableLength, "m"));
      drawVwsParamRow("Cable Type", vwsReport.vwsCableType);

      drawVwsParamRow("Calibration Block", vwsReport.vwsCalibrationBlock);
      // Admin-configured exact specification of the selected calibration
      // block (row only present when the admin filled it in).
      const vwsCalibSpec = (vwsReport.vwsCalibrationBlockSpec ?? "").trim();
      if (vwsCalibSpec) {
        drawVwsParamRow("Calibration Block Specification", vwsCalibSpec);
      }
      drawVwsParamRow("Calibration Block Material / MOC", vwsReport.vwsCalibrationBlockMoc);
      drawVwsParamRow("Reference Reflector", vwsReport.vwsReferenceReflector);
      drawVwsParamRow("Reference Level", vwsReport.vwsReferenceLevel);

      drawVwsParamRow("Flaw Sizing Technique", vwsReport.vwsFlawSizingTechnique);
      drawVwsParamRow("Surface Temperature", formatWithUnit(vwsReport.vwsSurfaceTemperature, "°C"));
      drawVwsParamRow("Method", vwsReport.vwsTestingMethod);
      drawVwsParamRow("Couplant", vwsReport.vwsCouplant);
      drawVwsParamRow("Surface Preparation", vwsReport.vwsSurfacePreparation);
      drawVwsParamRow("Surface Finish", vwsReport.vwsSurfaceFinish);
      drawVwsParamRow("Extent of Scanning", vwsReport.vwsExtentOfScanning);
      y += 8;
    }

    // ─── 2. PROBE DETAILS (fixed 4-probe grid) ───
    // RLE: this section is REMOVED entirely from the report (client
    // correction) — no heading, no table and no blank space remains. The
    // standalone Vessel reports keep it unchanged.
    if (!vwsIsRle) {
      let vwsProbes: Array<Record<string, string>> = [];
      try {
        const parsed = JSON.parse(vwsReport.vwsProbeDetails ?? "[]");
        if (Array.isArray(parsed)) vwsProbes = parsed;
      } catch {}
      const pRowH = 22; // minimum-row estimate for the fit checks
      const pUsable = pageW - 2 * MARGIN;
      const pColWidths = orientation === "landscape"
        ? [170, 80, 130, 130, Math.max(120, pUsable - 170 - 80 - 130 - 130)]
        : [130, 65, 95, 95, Math.max(90, pUsable - 130 - 65 - 95 - 95)];
      const pHeaders = ["Probe", "Probe Angle", "Frequency", "Probe Size", "Serial Number"];
      const realPHeaderH = gridHeaderHeight(doc, pHeaders, pColWidths);

      if (y + 24 + realPHeaderH + pRowH > pageMaxY) { y = addNewPage(); }
      y += 4;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(vwsAccent);
      doc.text(`${vwsBranch.sub("Probe Details")} Probe Details`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      const drawProbeHeader = (headerY: number) => {
        doc.rect(MARGIN, headerY, pUsable, realPHeaderH).fill(TABLE_HEADER_BG);
        doc.rect(MARGIN, headerY, pUsable, realPHeaderH).stroke(TABLE_OUTER_BORDER);
        let x = MARGIN;
        doc.font(TABLE_FONT_BOLD).fontSize(TABLE_BODY_FONT).fillColor(TABLE_HEADER_FG);
        for (let i = 0; i < pHeaders.length; i++) {
          if (i > 0) doc.moveTo(x, headerY).lineTo(x, headerY + realPHeaderH).stroke(TABLE_INNER_BORDER);
          const lines = wrapPdfCellLines(doc, pHeaders[i], Math.max(14, pColWidths[i] - 4), TABLE_FONT_BOLD, TABLE_BODY_FONT);
          let ly = headerY + (realPHeaderH - lines.length * TABLE_BODY_LINE_H) / 2 + 1;
          for (const ln of lines) {
            doc.text(ln, x + 2, ly, { width: Math.max(14, pColWidths[i] - 4), align: "center" });
            ly += TABLE_BODY_LINE_H;
          }
          x += pColWidths[i];
        }
        doc.fillColor("#000");
      };
      drawProbeHeader(y);
      y += realPHeaderH;

      for (const probe of vwsProbes) {
        const cells = [
          probe.probeType === "Longitudinal Wave" ? "Longitudinal Wave Probe" : "Shear Wave Probe",
          probe.probeAngle ?? "",
          formatWithUnit(probe.frequency ?? "", "MHz"),
          probe.probeSize ?? "",
          probe.serialNo ?? "",
        ];
        const { linesPer, rowH: rh, lineH } = gridRowMetrics(doc, cells, pColWidths, [0], TABLE_BODY_FONT, 22);
        if (y + rh > pageMaxY) {
          addNewPage();
          drawProbeHeader(MARGIN);
          y = contentTopY + realPHeaderH;
        }
        const aligns: Array<"left" | "center"> = pHeaders.map((_, i) => (i === 0 ? "left" : "center"));
        drawGridRow(doc, linesPer, pColWidths, y, rh, lineH, aligns, [0]);
        y += rh;
      }
      y += 10;
    }

    // ─── 3. WELD SCAN TESTING DETAILS (Vessel column set) ───
    {
      let vwsObs: Array<Record<string, string>> = [];
      try {
        const parsed = JSON.parse(vwsReport.vwsDetailRows ?? "[]");
        if (Array.isArray(parsed)) vwsObs = parsed;
      } catch {}
      const dRowH = 30; // minimum-row estimate for the fit checks
      const dUsable = pageW - 2 * MARGIN;
      const dSlW = 30;
      // RLE portrait widths: the OLD set summed to 478pt + the 80pt
      // Observation floor = 558pt — wider than the usable page, so the
      // Result column (heading + values) spilled past the right margin.
      // The RLE set shrinks the fixed columns so the sum ALWAYS equals the
      // usable width (Observation = exact remainder) and the Result column
      // fits its heading and values centred with no overlap. The standalone
      // Vessel reports keep their existing widths.
      const dCompW = orientation === "landscape" ? 110 : (vwsIsRle ? 72 : 85);
      const dWeldW = orientation === "landscape" ? 130 : (vwsIsRle ? 88 : 100);
      const dDimW = orientation === "landscape" ? 110 : (vwsIsRle ? 72 : 85);
      const dAngleW = 55;
      const dFreqW = orientation === "landscape" ? 80 : (vwsIsRle ? 55 : 65);
      // Observation and Result are separate columns; Result is a narrow
      // dropdown column sized for the "Rejected" label at the body font.
      const dResW = orientation === "landscape" ? 66 : (vwsIsRle ? 62 : 58);
      const dObsW = vwsIsRle
        ? dUsable - dSlW - dCompW - dWeldW - dDimW - dAngleW - dFreqW - dResW
        : Math.max(80, dUsable - dSlW - dCompW - dWeldW - dDimW - dAngleW - dFreqW - dResW);
      const dColWidths = [dSlW, dCompW, dWeldW, dDimW, dAngleW, dFreqW, dObsW, dResW];
      const dHeaders = ["Sl.\nNo", "Component", "Plate / Weld ID", "Weld\nDimension\n(mm)", "Probe\nAngle", "Probe Frequency", "Observation", "Result"];

      // An EMPTY table needs only the heading + note: without this, an
      // empty section could still be pushed to its own page (a page with
      // just a table header and a large empty area below).
      const realDHeaderH = gridHeaderHeight(doc, dHeaders, dColWidths);
      if (y + (vwsObs.length > 0 ? 24 + realDHeaderH + dRowH : 56) > pageMaxY) { y = addNewPage(); }
      y += 4;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(vwsAccent);
      doc.text(`${vwsBranch.sub("Weld Scan Testing Details")} Weld Scan Testing Details`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      const drawDetailsHeader = (headerY: number) => {
        doc.rect(MARGIN, headerY, dUsable, realDHeaderH).fill(TABLE_HEADER_BG);
        doc.rect(MARGIN, headerY, dUsable, realDHeaderH).stroke(TABLE_OUTER_BORDER);
        let x = MARGIN;
        doc.font(TABLE_FONT_BOLD).fontSize(TABLE_BODY_FONT).fillColor(TABLE_HEADER_FG);
        for (let i = 0; i < dHeaders.length; i++) {
          if (i > 0) doc.moveTo(x, headerY).lineTo(x, headerY + realDHeaderH).stroke(TABLE_INNER_BORDER);
          const lines = dHeaders[i].split("\n").flatMap((seg) => wrapPdfCellLines(doc, seg, Math.max(14, dColWidths[i] - 4), TABLE_FONT_BOLD, TABLE_BODY_FONT));
          let ly = headerY + (realDHeaderH - lines.length * TABLE_BODY_LINE_H) / 2 + 1;
          for (const ln of lines) {
            doc.text(ln, x + 2, ly, { width: Math.max(14, dColWidths[i] - 4), align: "center" });
            ly += TABLE_BODY_LINE_H;
          }
          x += dColWidths[i];
        }
        doc.fillColor("#000");
      };
      if (vwsObs.length > 0) {
        drawDetailsHeader(y);
        y += realDHeaderH;
      }

      for (let ri = 0; ri < vwsObs.length; ri++) {
        const obs = vwsObs[ri];
        const cells: string[] = [
          String(ri + 1),
          obs.component ?? "",
          obs.plateWeldId ?? "",
          // Weld Dimension is entered in mm (fixed unit in the editor);
          // stripMmSuffix keeps legacy free-text values readable.
          stripMmSuffix(String(obs.weldDimension ?? "")),
          // Probe Angle: preset options already carry "°" — a bare number
          // (custom angle typed in the editor) is displayed with the unit.
          /^\d+(\.\d+)?$/.test(String(obs.probeAngle ?? "").trim())
            ? `${String(obs.probeAngle).trim()}\u00b0`
            : String(obs.probeAngle ?? ""),
          formatWithUnit(obs.probeFrequency ?? "", "MHz"),
          obs.observationResult ?? "",
          // Result: the dropdown value, or the typed custom result when
          // "Custom" is selected (RLE).
          obs.result === "Custom"
            ? ((obs.resultCustom ?? "").trim() || "—")
            : obs.result === "Accepted" || obs.result === "Rejected" ? obs.result : "—",
        ];
        const { linesPer, rowH: rh, lineH } = gridRowMetrics(doc, cells, dColWidths, [0, dColWidths.length - 1], TABLE_BODY_FONT, 26);
        // Widow rule: a continuation page never holds a single data row.
        const rowsAfter = vwsObs.length - ri - 1;
        const widowBreak = rowsAfter === 1 && y + 2 * rh > pageMaxY;
        if (y + rh > pageMaxY || widowBreak) {
          addNewPage();
          drawDetailsHeader(MARGIN);
          y = contentTopY + realDHeaderH;
        }
        const aligns: Array<"left" | "center"> = dHeaders.map((_, i) => (i === 0 || i === dHeaders.length - 1 ? "center" : "left"));
        // RLE: neutral result cells — no red / green highlighting. The
        // standalone Vessel reports keep their colour coding.
        const resStyle = !vwsIsRle && obs.result === "Accepted"
          ? { bg: DPT_RESULT_ACCEPT_BG, fg: DPT_RESULT_ACCEPT_FG }
          : !vwsIsRle && obs.result === "Rejected"
            ? { bg: DPT_RESULT_REJECT_BG, fg: DPT_RESULT_REJECT_FG }
            : undefined;
        const cellStyles = dHeaders.map((_, i) => (i === dHeaders.length - 1 ? resStyle : undefined));
        drawGridRow(doc, linesPer, dColWidths, y, rh, lineH, aligns, [0], TABLE_BODY_FONT, cellStyles);
        y += rh;
      }
      y += 6;
    }
  };

/**
 * Split a legacy combined "Cable Length and Type" value (e.g. "2.0 meters,
 * Coaxial") into { length, type } — used by the RLA (RLE) UT parameters
 * PDF/Word rows when a report saved before the cable split has no split
 * values yet. Mirrors the form-view helper of the same purpose.
 */
function splitLegacyCablePdf(value: string): { length: string; type: string } {
  const raw = String(value ?? "").trim();
  if (!raw) return { length: "", type: "" };
  const numMatch = raw.match(/\d+(?:\.\d+)?/);
  if (!numMatch) return { length: "", type: raw };
  const at = numMatch.index ?? 0;
  const type = (raw.slice(0, at) + raw.slice(at + numMatch[0].length))
    .replace(/[,;]+/g, " ")
    .replace(/\b(m|meter|meters|metre|metres)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return { length: numMatch[0], type };
}

const renderVesselUtmBody = () => {
    // ─── VESSEL UT THICKNESS MEASUREMENT REPORT BODY ───
    // Renders, in this order:
    //   1. "UT Thickness Measurement Parameters" — grouped two-column
    //      table (General Information / Equipment Details / Cable &
    //      Crystal Details / Calibration Details / Other Testing
    //      Parameters). All values are typeable, nothing hardcoded.
    //   3. "Probe Details — Longitudinal Wave (0°)" — repeatable probe
    //      grid (Frequency / Size / S.No. per row).
    //   4. "UT Thickness Measurement Readings" — ONE unified clock-
    //      position table: every component row shows its 12 / 3 / 6 / 9
    //      o'clock readings (every reading the user entered — one per
    //      line, no empty slots) and the auto-calculated Minimum
    //      Measured Thickness (recomputed from the stored readings,
    //      never trusted from storage). Legacy orientation-based row
    //      shapes (horizontal / vertical / dish / nozzle) are converted
    //      transparently.
    //   5. Photographs are handled by the shared photo-gallery section
    //      below (heading "Photographs – During UT Thickness
    //      Measurement" for this report type).
    startBodyOnFreshPage(240);

    const utmReport = report as any;
    // ToC structure — three main sections, matching the drawn headings:
    //   1. UT Thickness Measurement Parameters   (1.1 … 1.5 group bands)
    //   2. Probe Details                         (2.1 Longitudinal Wave (0°))
    //   3. UT Thickness Measurement Readings     (+ shared photo gallery)
    // Each heading is drawn with its registered ToC number and advances y
    // by the heading's MEASURED height — headings can never overlap the
    // content below (the old code advanced a fixed 16-18pt and overlapped
    // whenever the raw template-expression text wrapped).
    const vutmHeading = (branch: ReturnType<typeof makeTocBranch>, title: string) => {
      const text = `${branch.main()}. ${title}`;
      if (y + 26 > pageMaxY) y = addNewPage();
      y += 6;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(utmAccent);
      const h = doc.heightOfString(text, { width: utmUsableW });
      doc.text(text, MARGIN, y, { width: utmUsableW });
      doc.fillColor("#000");
      // h + 13 → the same ≈13 pt clear space below the heading text the
      // fixed HEADING_TO_TABLE_TOP sites leave for a one-line 14 pt heading
      // (h ≈ 17 → 30 pt); a wrapped heading still clears its own height.
      y += h + 13;
    };
    // RLE heading hierarchy: "UT" is the MAIN heading and the parameters /
    // probe details / readings / photograph galleries are numbered
    // SUBHEADINGS underneath it. The standalone Vessel reports keep their
    // existing main-section headings untouched.
    const utmIsRle = reportType === "RLE";
    const vutmMainBranch = (utmIsRle ? rleMethodBranch("UT") : null) ?? (utmIsRle ? makeTocBranch("UT") : null);
    const vutmParamsBranch = makeTocBranch("UT Thickness Measurement Parameters");
    const vutmProbeBranch = makeTocBranch("Probe Details");
    const vutmReadingsBranch = makeTocBranch("UT Thickness Measurement Readings");
    currentTestBranch = vutmMainBranch ?? vutmReadingsBranch;
    // The orientation (VESSEL_UTM only) decides the readings-table
    // structure: VERTICAL → direction rows, otherwise clock rows.
    const utmIsVertical = utmReport.vesselOrientation === "VERTICAL";
    const utmUsableW = pageW - 2 * MARGIN;
    // Wall Loss (%) column appears in the report / PDF only when the
    // "Include in Final Report" checkbox is enabled (default: included
    // for reports saved before the toggle existed).
    const utmShowWallLoss = utmReport.vutmWallLossInReport !== false;
    const utmAccent = "#1f2937"; // dark neutral slate — unified light-blue theme

    // RLE: draw a numbered SUBHEADING of the "UT" main section ("N.M Title").
    const utmSubHeading = (title: string) => {
      const text = `${vutmMainBranch!.sub(title)} ${title}`;
      if (y + 26 > pageMaxY) y = addNewPage();
      y += 6;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(utmAccent);
      const h = doc.heightOfString(text, { width: utmUsableW });
      doc.text(text, MARGIN, y, { width: utmUsableW });
      doc.fillColor("#000");
      y += h + 13;
    };
    // Dispatch: RLE → subheading of "UT"; standalone reports → their own
    // numbered main heading (unchanged).
    const utmSectionHeading = (title: string) => {
      if (utmIsRle && vutmMainBranch) { utmSubHeading(title); return; }
      if (title === "Probe Details") vutmHeading(vutmProbeBranch, title);
      else if (title === "UT Thickness Measurement Readings") vutmHeading(vutmReadingsBranch, title);
      else vutmHeading(vutmParamsBranch, title);
    };

    const utmRowH = 18;
    const utmLabelW = utmUsableW * 0.38;
    const utmValueW = utmUsableW - utmLabelW;
    const drawUtmParamRow = (label: string, value: string | null | undefined, isDate = false) => {
      // Metrics FIRST, then one fit check, then ONE draw: the old code
      // pre-painted 18pt rects before measuring — when a row landed in the
      // 18-22pt window at a page boundary the pre-painted strip stayed
      // behind as an unwanted EMPTY ROW at the bottom of the table.
      let displayText = value && String(value).trim() ? String(value).trim() : "";
      if (isDate && displayText) {
        try { displayText = new Date(displayText).toISOString().slice(0, 10); } catch {}
      }
      const m = kvRowMetrics(doc, label, displayText, utmLabelW, utmValueW);
      if (y + m.rowH > pageMaxY) { y = addNewPage(); }
      drawKvRow(doc, y, utmLabelW, utmValueW, m);
      y += m.rowH;
    };

    // ─── 1. EQUIPMENT TYPE / INSPECTION / ORIENTATION LINE ── REMOVED
    // The client asked for the "Equipment Type: Vessel / Inspection: UT
    // Thickness Measurement / Orientation: …" block to be removed from the
    // report entirely (the page header above already carries the equipment
    // heading and report title, so the information was redundant).

    // ─── 2. UT THICKNESS MEASUREMENT PARAMETERS ───
    {
      if (y + 24 + utmRowH > pageMaxY) { y = addNewPage(); }
      utmSectionHeading("UT Thickness Measurement Parameters");

      drawUtmParamRow("Date of Examination", utmReport.vutmDateOfExamination, true);
      drawUtmParamRow("Testing Standard", utmReport.vutmTestingStandard);
      drawUtmParamRow("Acceptance Criteria", utmReport.vutmAcceptanceCriteria);
      drawUtmParamRow("UT Procedure", utmReport.vutmUtProcedure);

      drawUtmParamRow("Equipment Make", utmReport.vutmEquipmentMake);
      drawUtmParamRow("Equipment Model", utmReport.vutmEquipmentModel);
      drawUtmParamRow("Equipment Serial Number", utmReport.vutmEquipmentSerialNo);
      drawUtmParamRow("Calibration Due Date", utmReport.vutmCalibrationDueDate, true);

      if (utmIsRle) {
        // RLA (RLE): the cable row is split into "Cable Type" and "Cable
        // Length" (meters) in the same order as the form. Reports saved
        // before the split fall back to the legacy combined value.
        const legacyCable = splitLegacyCablePdf(utmReport.vutmCableLengthAndType);
        const rleCableType = String(utmReport.rleCableType ?? "").trim() || legacyCable.type;
        const rleCableLength = String(utmReport.rleCableLength ?? "").trim() || legacyCable.length;
        drawUtmParamRow("Cable Type", rleCableType);
        drawUtmParamRow("Cable Length", rleCableLength ? `${rleCableLength} m` : "");
      } else {
        drawUtmParamRow("Cable Length and Type", utmReport.vutmCableLengthAndType);
      }
      drawUtmParamRow("Type of Crystal", utmReport.vutmTypeOfCrystal);

      drawUtmParamRow("Calibration Block Dimension / MOC", utmReport.vutmCalibrationBlock);

      drawUtmParamRow("Surface Temperature", formatWithUnit(utmReport.vutmSurfaceTemperature, "°C"));
      drawUtmParamRow("Method", utmReport.vutmMethod);
      drawUtmParamRow("Couplant", utmReport.vutmCouplant);
      drawUtmParamRow("Surface Preparation", utmReport.vutmSurfacePreparation);
      drawUtmParamRow("Surface Finish", utmReport.vutmSurfaceFinish);
      y += 8;
    }

    // ─── 3. PROBE DETAILS (repeatable Longitudinal Wave 0° grid) ───
    // RLE: this subsection is REMOVED entirely (client request) — no
    // heading, no "Longitudinal Wave (0°)" label, no probe grid and no
    // empty placeholder; the Readings subsection follows directly and its
    // subsection number shifts up automatically.
    if (!utmIsRle) {
      let utmProbes: Array<Record<string, unknown>> = [];
      try {
        const parsed = JSON.parse(utmReport.vutmLwProbeRows ?? "[]");
        if (Array.isArray(parsed) && parsed.length > 0) utmProbes = parsed;
      } catch {}
      const pRowH = 22; // minimum-row estimate for the fit checks
      const pUsable = utmUsableW;
      const pColWidths = orientation === "landscape"
        ? [170, 80, 130, 120, Math.max(120, pUsable - 170 - 80 - 130 - 120)]
        : [120, 55, 90, 85, Math.max(85, pUsable - 120 - 55 - 90 - 85)];
      const pHeaders = ["Probe", "Probe Angle", "Frequency", "Size", "S.No."];
      const realPHeaderH = gridHeaderHeight(doc, pHeaders, pColWidths);

      if (y + 24 + realPHeaderH + pRowH > pageMaxY) { y = addNewPage(); }
      utmSectionHeading("Probe Details");

      // 2.1 — the probe grid itself (registered in the ToC as a subsection).
      // RLE prints it as a plain bold label (a third heading level is not
      // part of the required hierarchy); standalone reports keep the
      // numbered subsection.
      {
        const probeSub = utmIsRle
          ? "Longitudinal Wave (0°)"
          : `${vutmProbeBranch.sub("Longitudinal Wave (0°)")} Longitudinal Wave (0°)`;
        doc.font(TABLE_FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor(utmAccent);
        doc.text(probeSub, MARGIN, y);
        doc.fillColor("#000");
        y += 16;
      }

      const drawUtmProbeHeader = (headerY: number) => {
        doc.rect(MARGIN, headerY, pUsable, realPHeaderH).fill(TABLE_HEADER_BG);
        doc.rect(MARGIN, headerY, pUsable, realPHeaderH).stroke(TABLE_OUTER_BORDER);
        let x = MARGIN;
        doc.font(TABLE_FONT_BOLD).fontSize(TABLE_BODY_FONT).fillColor(TABLE_HEADER_FG);
        for (let i = 0; i < pHeaders.length; i++) {
          if (i > 0) doc.moveTo(x, headerY).lineTo(x, headerY + realPHeaderH).stroke(TABLE_INNER_BORDER);
          const lines = wrapPdfCellLines(doc, pHeaders[i], Math.max(14, pColWidths[i] - 4), TABLE_FONT_BOLD, TABLE_BODY_FONT);
          let ly = headerY + (realPHeaderH - lines.length * TABLE_BODY_LINE_H) / 2 + 1;
          for (const ln of lines) {
            doc.text(ln, x + 2, ly, { width: Math.max(14, pColWidths[i] - 4), align: "center" });
            ly += TABLE_BODY_LINE_H;
          }
          x += pColWidths[i];
        }
        doc.fillColor("#000");
      };
      drawUtmProbeHeader(y);
      y += realPHeaderH;

      for (const probe of utmProbes) {
        const cells = [
          "Longitudinal Wave Probe",
          "0°",
          String(probe.frequency ?? ""),
          formatWithUnit(String(probe.probeSize ?? ""), "mm Ø"),
          String(probe.serialNo ?? ""),
        ];
        const { linesPer, rowH: rh, lineH } = gridRowMetrics(doc, cells, pColWidths, [0], TABLE_BODY_FONT, 22);
        if (y + rh > pageMaxY) {
          addNewPage();
          drawUtmProbeHeader(MARGIN);
          y = contentTopY + realPHeaderH;
        }
        const aligns: Array<"left" | "center"> = pHeaders.map((_, i) => (i === 0 ? "left" : "center"));
        drawGridRow(doc, linesPer, pColWidths, y, rh, lineH, aligns, [0]);
        y += rh;
      }
      y += 10;
    }

    // ─── 4. UT THICKNESS MEASUREMENT READINGS ───
    {
      // Parse the readings-row columns (defensively) into rows matching
      // the report's orientation. Legacy orientation-based shapes
      // (horizontal 4-spot rows, vertical direction rows, dish rows,
      // nozzle rows) are converted transparently — every stored reading
      // survives into the report.
      const utmRows = vutmRowsFromReport(
        utmReport.vutmShellRows,
        utmReport.vutmDishRows,
        utmReport.vutmNozzleRows,
        (utmIsVertical ? "VERTICAL" : "HORIZONTAL") as VesselOrientation,
      );

      // NOTE: the "UT Thickness Measurement Readings" section heading is
      // drawn further down, together with its "Component Measurements"
      // sub-heading and the readings table header — they form ONE block
      // (a heading must never be orphaned at the bottom of a page while
      // its table starts on the next one).

      // Generic spot-value renderer: paragraph-font cells that WRAP (never
      // truncate) and stay vertically centred in the row.
      const drawUtmCell = (
        text: string,
        x: number,
        rowY: number,
        w: number,
        rowH: number,
        align: "left" | "center" = "center",
        bold = false,
        fontSize = UTM_READINGS_FONT,
        noWrap = false,
      ) => {
        // Component ID mode: the value is drawn as ONE unbroken line —
        // 10–11-digit IDs never split, never gain separators. Only when the
        // raw value is wider than the cell does the font shrink minimally
        // to keep the whole ID inside its column.
        if (noWrap) {
          const raw = String(text ?? "").trim() || "—";
          const avail = Math.max(14, w - 6);
          doc.font(bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR).fontSize(fontSize).fillColor("#000");
          const tw = doc.widthOfString(raw);
          doc.fontSize(tw > avail ? Math.max(4, fontSize * (avail / tw)) : fontSize);
          doc.text(raw, x + 3, rowY + (rowH - UTM_READINGS_LINE_H) / 2 + 1, { width: avail, align });
          doc.fillColor("#000");
          return;
        }
        const lines = wrapPdfCellLines(doc, String(text ?? "").trim() || "—", Math.max(14, w - 6), bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR, fontSize);
        doc.font(bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR).fontSize(fontSize).fillColor("#000");
        let ly = rowY + (rowH - lines.length * UTM_READINGS_LINE_H) / 2 + 1;
        for (const ln of lines) {
          doc.text(ln, x + 3, ly, { width: Math.max(14, w - 6), align });
          ly += UTM_READINGS_LINE_H;
        }
        doc.fillColor("#000");
      };

      // ─── 4a. COMPONENT TABLE — orientation-specific ───
        // HORIZONTAL: clock-position table (all components).
        // Portrait widths sized so the real MOC text ("Stainless Steel")
        // and the multi-word headers never wrap mid-word; the four clock
        // columns share the remainder (≈70pt each — a reading value such
        // as "62.7" always fits on one line).
        const uInfoW = orientation === "landscape"
        // Pipe Size column (fraction-formatted NPS, e.g. "1¼″") — the UT
        // table always shows the size selected in the editor.
        ? { moc: 62, comp: 76, id: 62, size: 44, sch: 30, nom: 46, min: 48, wl: 40 }
        : { moc: 54, comp: 58, id: 60, size: 34, sch: 26, nom: 36, min: 38, wl: 34 };
        const uInfoSum = uInfoW.moc + uInfoW.comp + uInfoW.id + uInfoW.size + uInfoW.sch + uInfoW.nom + uInfoW.min
          + (utmShowWallLoss ? uInfoW.wl : 0);
        const uClockW = Math.max(34, (utmUsableW - uInfoSum) / 4);
        const uClockKeys = ["c12", "c3", "c6", "c9"] as const;
        const uMinRowH = 22;
        const uPad = 5;
        // Extra vertical gap between readings inside a clock cell — the
        // separator line is drawn in the middle of this gap.
        const uSepGap = 6;
        const uCellText = (v: unknown): string => String(v ?? "").trim();

        // Reading-column labels follow the orientation: clock positions
        // (HORIZONTAL) or compass directions (VERTICAL) over the same
        // c12/c3/c6/c9 fields (north=12, east=3, south=6, west=9). All four
        // readings share one merged group band above the individual labels.
        const utmClockLabels = utmIsVertical
          ? ["North", "East", "South", "West"]
          : // Explicit line break so all four headings wrap identically
            // (number on the first line, "O'clock" on the second) no matter
            // how narrow the columns are — 12 can never look different
            // from 3/6/9.
            ["12\nO'clock", "3\nO'clock", "6\nO'clock", "9\nO'clock"];
        const utmGroupLabel = utmIsVertical
          ? "Direction Readings (mm)"
          : "Readings (mm)";
        const UTM_CLOCK_IDX = [6, 7, 8, 9]; // positions in uHeadDefs below
        const uHeadDefs: Array<[string, number]> = [
          ["MOC", uInfoW.moc],
          ["Comp.\nType", uInfoW.comp],
          ["Comp.\nID", uInfoW.id],
          ["Pipe\nSize", uInfoW.size],
          ["Sch.", uInfoW.sch],
          ["Nom.\nTHK.", uInfoW.nom],
          [utmClockLabels[0], uClockW],
          [utmClockLabels[1], uClockW],
          [utmClockLabels[2], uClockW],
          [utmClockLabels[3], uClockW],
          ["Min.\nTHK.", uInfoW.min],
        ];
        if (utmShowWallLoss) uHeadDefs.push(["Wall\nLoss", uInfoW.wl]);
        // Main header height grows with the wrapped 12pt headings; the
        // group band height adapts to the wrapped band label (the four
        // clock columns are narrow in portrait).
        const uMainH = Math.max(26, Math.max(...uHeadDefs.map(([t, w]) =>
          wrapPdfCellLines(doc, t, Math.max(14, w - 4), TABLE_FONT_BOLD, UTM_READINGS_FONT).length)) * UTM_READINGS_LINE_H + 10);
        const uBandW = uClockW * 4;
        const uGroupH = wrapPdfCellLines(doc, utmGroupLabel, Math.max(14, uBandW - 6), TABLE_FONT_BOLD, UTM_READINGS_FONT).length
          * UTM_READINGS_LINE_H + HEADER_GROUP_BAND_PAD;
        const uHeaderH = uMainH + uGroupH;

        const drawUtmRowsHeader = (headerY: number) => {
          doc.rect(MARGIN, headerY, utmUsableW, uHeaderH).fill(TABLE_HEADER_BG);
          doc.rect(MARGIN, headerY, utmUsableW, uHeaderH).stroke(TABLE_OUTER_BORDER);
          // Merged group band across the four reading columns.
          const bandX = MARGIN + uHeadDefs.slice(0, UTM_CLOCK_IDX[0]).reduce((s, [, w]) => s + w, 0);
          const bandW = UTM_CLOCK_IDX.reduce((s, i) => s + uHeadDefs[i][1], 0);
          doc.font(TABLE_FONT_BOLD).fontSize(UTM_READINGS_FONT).fillColor(TABLE_HEADER_FG);
          doc.text(utmGroupLabel, bandX + 2, headerY + (uGroupH - UTM_READINGS_LINE_H) / 2 + 1,
            { width: Math.max(14, bandW - 4), align: "center", lineGap: 0 });
          // Divider between the grouped heading band and the individual
          // column labels — spans the full width of the grouped columns so
          // the band reads as a proper merged header cell.
          doc.moveTo(bandX, headerY + uGroupH).lineTo(bandX + bandW, headerY + uGroupH)
            .stroke(TABLE_INNER_BORDER);
          let x = MARGIN;
          for (let i = 0; i < uHeadDefs.length; i++) {
            const [label, w] = uHeadDefs[i];
            const isClock = UTM_CLOCK_IDX.includes(i);
            // Column separators inside the group band only appear between
            // ungrouped columns — the band reads as one merged cell.
            if (i > 0) {
              const prevClock = UTM_CLOCK_IDX.includes(i - 1);
              const sepTop = isClock && prevClock ? headerY + uGroupH : headerY;
              doc.moveTo(x, sepTop).lineTo(x, headerY + uHeaderH).stroke(TABLE_INNER_BORDER);
            }
            // Grouped column labels sit below the band; others centre on
            // the full header height.
            const labelY = headerY + (isClock ? uGroupH : 0);
            const labelH = isClock ? uMainH : uHeaderH;
            const lines = wrapPdfCellLines(doc, label, Math.max(14, w - 4), TABLE_FONT_BOLD, UTM_READINGS_FONT);
            let ly = labelY + (labelH - lines.length * UTM_READINGS_LINE_H) / 2 + 1;
            for (const ln of lines) {
              doc.text(ln, x + 2, ly, { width: Math.max(14, w - 4), align: "center", lineGap: 0 });
              ly += UTM_READINGS_LINE_H;
            }
            x += w;
          }
          doc.fillColor("#000");
        };

        // Section heading + sub-heading + table header + first row move
        // TOGETHER: guard the whole block BEFORE drawing the heading so
        // the heading can never sit alone at the bottom of a page.
        // 72 ≈ section heading block (6 + ~18 + 8) + gap 6 + sub-heading
        // ~16 + gap 16, all consumed before the table header is drawn.
        if (y + 72 + (utmRows.length > 0 ? uHeaderH + uMinRowH : 56) > pageMaxY) { y = addNewPage(); }
        utmSectionHeading("UT Thickness Measurement Readings");
        y += 6;
        doc.font(TABLE_FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor(utmAccent);
        doc.text(utmIsVertical
          ? "Component Measurements (Directions)"
          : "Component Measurements", MARGIN, y);
        doc.fillColor("#000");
        y += 16;
        if (utmRows.length > 0) {
          drawUtmRowsHeader(y);
          y += uHeaderH;
        }

        for (const row of utmRows) {
          const clkRow = row as VutmClockRow;
          // Readings per clock position — every entered reading, blank
          // slots excluded (never rendered).
          const spotGroups = uClockKeys.map((k) =>
            Array.isArray(clkRow[k])
              ? (clkRow[k] as Array<unknown>).map((s) => uCellText(s))
              : [],
          );
          const cells = spotGroups.map((g) => g.filter((s) => s !== ""));
          // Wrapped line counts at the paragraph font — the info cells AND
          // every reading line participate in the row height.
          const infoDefs: Array<[string, number]> = [
            [uCellText(clkRow.moc) || "—", uInfoW.moc],
            [uCellText(clkRow.componentType) || "—", uInfoW.comp],
            [uCellText(clkRow.componentId) || "—", uInfoW.id],
            [pipeSizeLabel(uCellText(clkRow.size)) || "—", uInfoW.size],
            [uCellText(clkRow.schedule) || "—", uInfoW.sch],
            [utmFormatMm(uCellText(clkRow.nominalThickness)) || "—", uInfoW.nom],
          ];
          // The Component ID (infoDefs[2]) always renders as ONE line —
          // count it as a single line for the row height.
          const infoLines = Math.max(1, ...infoDefs.map(([t, w], i) =>
            i === 2 ? 1 : wrapPdfCellLines(doc, t, Math.max(14, w - 6), TABLE_FONT_REGULAR, UTM_READINGS_FONT).length));
          const clockRowH = cells.map((g) => {
            const ln = g.reduce((n, line) => n + wrapPdfCellLines(doc, line, Math.max(14, uClockW - 6), TABLE_FONT_REGULAR, UTM_READINGS_FONT).length, 0);
            return ln * UTM_READINGS_LINE_H + Math.max(0, g.length - 1) * uSepGap;
          });
          const rowH = Math.max(uMinRowH, uPad * 2 + Math.max(infoLines * UTM_READINGS_LINE_H, ...clockRowH));
          if (y + rowH > pageMaxY || (utmRows.length - utmRows.indexOf(row) - 1 === 1 && y + 2 * rowH > pageMaxY)) {
            // Widow rule: the next (last) row would sit alone under the
            // repeated header — move this row over so the continuation page
            // keeps at least two data rows.
            // Continuation pages: the repeated table header starts BELOW the
            // page header band (logo | company | title), never on top of it —
            // addNewPage() returns the content top (drawPageHeader result),
            // and the header is drawn there. First data row follows below
            // the complete table header.
            y = addNewPage();
            drawUtmRowsHeader(y);
            y += uHeaderH;
          }
          doc.rect(MARGIN, y, utmUsableW, rowH).stroke(TABLE_OUTER_BORDER);
          const infoCells: Array<[string, number, "left" | "center", boolean, boolean]> = [
            [uCellText(clkRow.moc), uInfoW.moc, "left", false, false],
            [uCellText(clkRow.componentType), uInfoW.comp, "left", false, false],
            // Component ID: ONE unbroken line — never split across lines.
            [uCellText(clkRow.componentId), uInfoW.id, "left", false, true],
            [pipeSizeLabel(uCellText(clkRow.size)), uInfoW.size, "center", false, false],
            [uCellText(clkRow.schedule), uInfoW.sch, "center", false, false],
            [utmFormatMm(uCellText(clkRow.nominalThickness)), uInfoW.nom, "center", false, false],
          ];
          let cx = MARGIN;
          for (const [text, w, align, bold, noWrap] of infoCells) {
            doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke(TABLE_INNER_BORDER);
            drawUtmCell(text, cx, y, w, rowH, align, bold, UTM_READINGS_FONT, noWrap);
            cx += w;
          }
          for (const lines of cells) {
            doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke(TABLE_INNER_BORDER);
            if (lines.length === 0) {
              drawUtmCell("—", cx, y, uClockW, rowH, "center", false);
            } else {
              // One reading per visual row (wrapped), vertically centred in
              // the cell, with a subtle separator line between consecutive
              // readings so individual values are easy to distinguish.
              doc.font(TABLE_FONT_REGULAR).fontSize(UTM_READINGS_FONT).fillColor("#000");
              const groups = lines.map((line) => wrapPdfCellLines(doc, line, Math.max(14, uClockW - 6), TABLE_FONT_REGULAR, UTM_READINGS_FONT));
              const blockH = groups.reduce((n, g) => n + g.length * UTM_READINGS_LINE_H, 0)
                + Math.max(0, groups.length - 1) * uSepGap;
              let ly = y + Math.max(2, (rowH - blockH) / 2);
              groups.forEach((g, gi) => {
                if (gi > 0) {
                  const sepY = ly - uSepGap / 2;
                  doc.save().moveTo(cx + 3, sepY).lineTo(cx + uClockW - 3, sepY)
                    .lineWidth(0.5).strokeColor("#d4d4d8").stroke().restore();
                }
                for (const disp of g) {
                  doc.text(disp, cx + 3, ly, { width: Math.max(14, uClockW - 6), align: "center" });
                  ly += UTM_READINGS_LINE_H;
                }
                if (gi < groups.length - 1) ly += uSepGap;
              });
              doc.fillColor("#000");
            }
            cx += uClockW;
          }
          doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke(TABLE_INNER_BORDER);
          const minVal = vutmMinOfSpots(spotGroups[0], spotGroups[1], spotGroups[2], spotGroups[3]);
          drawUtmCell(minVal || "—", cx, y, uInfoW.min, rowH, "center", true);
          if (utmShowWallLoss) {
            cx += uInfoW.min;
            doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke(TABLE_INNER_BORDER);
            drawUtmCell(
              vutmWallLossDisplay(vutmWallLossPct(clkRow.nominalThickness, minVal)),
              cx, y, uInfoW.wl, rowH, "center", true,
            );
          }
          doc.fillColor("#000");
          y += rowH;
        }
        y += 8;

      y += 6;
    }
  };

// ONE shared photo gallery — 6 photographs per page in a 2×3 grid on a
// fresh page, aspect ratio preserved, captions kept with their photo.
// `dptVariant` reproduces the per-method gallery variant each report
// family uses today (DPT/MPT → caption-only cells with Figure numbering,
// UT/Weld Scan → the standard combined-border cell). Non-combined
// reports call this ONCE with every inspection photo, exactly as before;
// the Combined NDT report calls it once per method section.

// ─── RLE — HARDNESS TESTING BODY (the fifth RLE section) ───
// Reuses the Hardness Testing module's tables VERBATIM: the two-column
// "Hardness Testing Parameters" rows (Instrument Make & Model / Sl. No. /
// Type of Instrument) and the "Hardness Testing Details" block (summary
// info rows + the joint readings matrix with the five measurement columns,
// ONE joint-level Accept / Reject result spanning the joint's rows and the
// auto-computed Average row). Rendered with THIS generator's table helpers
// (drawDptProcedureTable + the light-blue matrix style) so page flow,
// fonts and borders match the surrounding RLE sections. The data comes
// from the report's rleHardnessData JSON blob (the editor persists it).
const renderRleHardnessBody = () => {
    startBodyOnFreshPage(160);

    const rleHardBranch = (reportType === "RLE" ? rleMethodBranch("Hardness Testing") : null) ?? makeTocBranch("Hardness Testing");
    currentTestBranch = rleHardBranch;

    // The hardness section data — a missing or malformed blob falls back to
    // the blank shape (empty fields, one joint group with one blank reading
    // row); the section never breaks the PDF.
    let hard: {
      instrument: { makeModel: string; slNo: string; type: string; typeCustom: string };
      summary: { moc: string; acceptanceCriteria: string; acceptanceValue: string; unit: string; unitCustom: string };
      resultGroups: HardnessResultGroup[];
    } = {
      instrument: { makeModel: "", slNo: "", type: "", typeCustom: "" },
      summary: { moc: "", acceptanceCriteria: "", acceptanceValue: "", unit: "", unitCustom: "" },
      resultGroups: [],
    };
    try {
      const rawJson = (report as any).rleHardnessData;
      if (typeof rawJson === "string" && rawJson.trim() !== "") {
        const raw = JSON.parse(rawJson);
        if (raw && (raw.instrument || raw.summary || Array.isArray(raw.resultGroups))) {
          hard = {
            instrument: {
              makeModel: String(raw.instrument?.makeModel ?? ""),
              slNo: String(raw.instrument?.slNo ?? ""),
              type: String(raw.instrument?.type ?? ""),
              typeCustom: String(raw.instrument?.typeCustom ?? ""),
            },
            summary: {
              moc: String(raw.summary?.moc ?? ""),
              acceptanceCriteria: String(raw.summary?.acceptanceCriteria ?? ""),
              acceptanceValue: String(raw.summary?.acceptanceValue ?? ""),
              unit: String(raw.summary?.unit ?? ""),
              unitCustom: String(raw.summary?.unitCustom ?? ""),
            },
            resultGroups: Array.isArray(raw.resultGroups) ? raw.resultGroups : [],
          };
        }
      }
    } catch { /* malformed JSON → blank section */ }

    // ─── 5a. HARDNESS TESTING PARAMETERS (the Instrument Used table) ───
    {
      const paramRows: Array<[string, string | null]> = [
        ["Instrument Make & Model", hard.instrument.makeModel],
        ["Instrument Sl. No.", hard.instrument.slNo],
        ["Type of Instrument", hardnessInstrumentType(hard as unknown as HardnessFormState)],
      ];
      y = drawDptProcedureTable(
        doc, paramRows,
        `${rleHardBranch.sub("Hardness Testing Parameters")} Hardness Testing Parameters`,
        DPT_ACCENT, y, pageW, pageMaxY, addNewPage, { fontSize: FONT_SIZE_BODY },
      );
      y += 8;
    }

    // ─── 5b. HARDNESS TESTING DETAILS ───
    // Summary info rows (MOC / Acceptance Criteria / Value), then the joint
    // readings matrix — the EXACT column set of the Hardness Testing
    // module: Sl.No. | Description | Joint No. | Parent Metal-1 | HAZ-1 |
    // Weld | HAZ-2 | Parent Metal-2 | Result (+ auto Average row).
    const rleUnitStr = hardnessUnit(hard as unknown as HardnessFormState);
    {
      const valueStr = [hard.summary.acceptanceValue, rleUnitStr].filter(Boolean).join(" ");
      const summaryRows: Array<[string, string | null]> = [
        ["MOC", hard.summary.moc],
        ["Acceptance Criteria", hard.summary.acceptanceCriteria],
        ["Value", valueStr || null],
      ];
      y = drawDptProcedureTable(
        doc, summaryRows,
        `${rleHardBranch.sub("Hardness Testing Details")} Hardness Testing Details`,
        DPT_ACCENT, y, pageW, pageMaxY, addNewPage, { fontSize: FONT_SIZE_BODY },
      );
      y += 4;
    }

    // The readings matrix — same layout constants as the Hardness Testing
    // PDF (hardness-layout.ts: column widths, row heights, fonts).
    if (hard.resultGroups.length > 0) {
      const usable = pageW - 2 * MARGIN;
      const { widths, measW } = matrixWidths(usable);
      const idW = widths[0];
      const descW = widths[1];
      const jointW = widths[2];
      const resultW2 = widths[widths.length - 1];
      const matFontSz = HARDNESS_FONTS.table;      // 12 — same as the module
      const matLineH = HARDNESS_FONTS.cellLineH;   // 13
      const matPad = HARDNESS_TABLE.cellPad;       // 5
      const unitSuffix = rleUnitStr ? ` (${rleUnitStr})` : "";
      const headers = [
        "Sl.No.", "Description", "Joint No.",
        ...HARDNESS_MEASUREMENT_COLUMNS.map((c) => `${c.label}${unitSuffix}`),
        "Result",
      ];
      const headFontSize = HARDNESS_FONTS.matrixHead;       // 9
      const headLineH = HARDNESS_FONTS.matrixHeadLineH;     // 11
      const headH = Math.max(
        HARDNESS_TABLE.matrixMinRowH,
        Math.max(...headers.map((h, c) =>
          wrapPdfCellLines(doc, h, widths[c] - 2 * matPad, TABLE_FONT_BOLD, headFontSize).length,
        )) * headLineH + 2 * matPad,
      );
      const freshPageAvail = pageMaxY - contentTopY;

      const drawMatrixHeaderRow = (): void => {
        let x = MARGIN;
        for (let c = 0; c < headers.length; c++) {
          doc.rect(x, y, widths[c], headH).fillAndStroke(DPT_LABEL_BG, TABLE_OUTER_BORDER);
          doc.font(TABLE_FONT_BOLD).fontSize(headFontSize).fillColor("#000");
          const hs = wrapPdfCellLines(doc, headers[c], widths[c] - 2 * matPad, TABLE_FONT_BOLD, headFontSize);
          let hy = y + (headH - hs.length * headLineH) / 2 + 1;
          for (const ln of hs) {
            doc.text(ln, x + matPad, hy, { width: widths[c] - 2 * matPad, align: "center", lineBreak: false });
            hy += headLineH;
          }
          x += widths[c];
        }
        doc.fillColor("#000");
        y += headH;
      };

      const rowHeightOf = (row: { values: Record<string, string> }): number => {
        const measLines = HARDNESS_MEASUREMENT_COLUMNS.map((c) =>
          wrapPdfCellLines(doc, row.values[c.key] ?? "", measW - 2 * matPad, TABLE_FONT_REGULAR, matFontSz).length);
        return Math.max(HARDNESS_TABLE.matrixMinRowH, Math.max(...measLines) * matLineH + 2 * matPad);
      };

      // The joint-level Result cell — ONE Accept / Reject decision per
      // joint, spanning all of the joint's reading rows (and the Average
      // row for whole blocks — same presentation as the module's PDF).
      const drawHardResultCell = (group: HardnessResultGroup, height: number, withText: boolean): void => {
        const x = MARGIN + idW + descW + jointW + measW * HARDNESS_MEASUREMENT_COLUMNS.length;
        doc.rect(x, y, resultW2, height).stroke(TABLE_INNER_BORDER);
        const resLines = withText
          ? wrapPdfCellLines(doc, group.result ?? "", resultW2 - 2 * matPad, TABLE_FONT_BOLD, matFontSz)
          : [""];
        doc.font(TABLE_FONT_BOLD).fontSize(matFontSz).fillColor("#000");
        let rly = y + (height - resLines.length * matLineH) / 2 + 1;
        for (const ln of resLines) {
          doc.text(ln, x + matPad, rly, { width: resultW2 - 2 * matPad, align: "center", lineBreak: false });
          rly += matLineH;
        }
        doc.fillColor("#000");
      };

      // Identification cells (Sl.No. / Description / Joint No.) as one
      // rowspan block beside `height` worth of reading rows.
      const drawHardIdentification = (group: HardnessResultGroup, height: number, withText: boolean): void => {
        const idLines = withText ? wrapPdfCellLines(doc, group.slNo, idW - 2 * matPad, TABLE_FONT_REGULAR, matFontSz) : [""];
        const descLines = withText ? wrapPdfCellLines(doc, group.description, descW - 2 * matPad, TABLE_FONT_REGULAR, matFontSz) : [""];
        const jointLines = withText ? wrapPdfCellLines(doc, group.jointNo, jointW - 2 * matPad, TABLE_FONT_REGULAR, matFontSz) : [""];
        const cells = [
          { w: idW, lines: idLines, align: "center" as const },
          { w: descW, lines: descLines, align: "left" as const },
          { w: jointW, lines: jointLines, align: "center" as const },
        ];
        let x = MARGIN;
        for (const cell of cells) {
          doc.rect(x, y, cell.w, height).stroke(TABLE_INNER_BORDER);
          doc.font(TABLE_FONT_REGULAR).fontSize(matFontSz).fillColor("#000");
          let ly = y + (height - cell.lines.length * matLineH) / 2 + 1;
          for (const ln of cell.lines) {
            doc.text(ln, x + matPad, ly, { width: cell.w - 2 * matPad, align: cell.align, lineBreak: false });
            ly += matLineH;
          }
          x += cell.w;
        }
        doc.fillColor("#000");
      };

      const drawHardAverageRow = (group: HardnessResultGroup, withResultCell = false): void => {
        const avgSpanW = idW + descW + jointW;
        if (y + HARDNESS_TABLE.avgRowH > pageMaxY) y = addNewPage();
        doc.rect(MARGIN, y, avgSpanW, HARDNESS_TABLE.avgRowH).stroke(TABLE_INNER_BORDER);
        doc.font(TABLE_FONT_BOLD).fontSize(matFontSz).fillColor("#000");
        doc.text("Average", MARGIN + matPad, y + 8, { width: avgSpanW - 2 * matPad, lineBreak: false });
        let x = MARGIN + avgSpanW;
        for (const col of HARDNESS_MEASUREMENT_COLUMNS) {
          doc.rect(x, y, measW, HARDNESS_TABLE.avgRowH).stroke(TABLE_INNER_BORDER);
          doc.font(TABLE_FONT_BOLD).fontSize(matFontSz).fillColor("#000");
          const avg = hardnessColumnAverage(group, col.key);
          doc.text(avg, x + matPad, y + 8, { width: measW - 2 * matPad, align: "center", lineBreak: false });
          x += measW;
        }
        if (withResultCell) {
          doc.rect(x, y, resultW2, HARDNESS_TABLE.avgRowH).stroke(TABLE_INNER_BORDER);
        }
        doc.fillColor("#000");
        y += HARDNESS_TABLE.avgRowH;
      };

      // One reading row WITHOUT the identification / result columns (both
      // are rowspan cells drawn separately).
      const drawHardReadingRowOnly = (row: { values: Record<string, string> }, rowH: number): void => {
        let x = MARGIN + idW + descW + jointW;
        for (const col of HARDNESS_MEASUREMENT_COLUMNS) {
          doc.rect(x, y, measW, rowH).stroke(TABLE_INNER_BORDER);
          doc.font(TABLE_FONT_REGULAR).fontSize(matFontSz).fillColor("#000");
          const lines = wrapPdfCellLines(doc, row.values[col.key] ?? "", measW - 2 * matPad, TABLE_FONT_REGULAR, matFontSz);
          let ly = y + (rowH - lines.length * matLineH) / 2 + 1;
          for (const ln of lines) {
            doc.text(ln, x + matPad, ly, { width: measW - 2 * matPad, align: "center", lineBreak: false });
            ly += matLineH;
          }
          x += measW;
        }
        doc.fillColor("#000");
        y += rowH;
      };

      const drawHardWholeBlock = (group: HardnessResultGroup): void => {
        drawMatrixHeaderRow();
        const rows = group.readings;
        const rowHs = rows.map((r) => rowHeightOf(r));
        const identH = rowHs.reduce((a, b) => a + b, 0);
        drawHardIdentification(group, identH, true);
        rows.forEach((row, r) => {
          drawHardReadingRowOnly(row, rowHs[r]);
        });
        // The joint Result spans the reading rows AND the Average row (no
        // separating line — the reference layout). Drawn last so its x
        // position sits after the five reading columns.
        y -= identH;
        drawHardResultCell(group, identH + HARDNESS_TABLE.avgRowH, true);
        y += identH;
        drawHardAverageRow(group);
        y += HARDNESS_TABLE.blockGap;
      };

      const drawHardSplitBlock = (group: HardnessResultGroup): void => {
        // Block taller than a full page: split at reading-row boundaries,
        // headings repeat per fragment, identification text and the joint
        // Result ride the first fragment only.
        let idx = 0;
        let firstFragment = true;
        while (idx < group.readings.length) {
          if (pageMaxY - y < headH + rowHeightOf(group.readings[idx]) + HARDNESS_TABLE.avgRowH + 8) {
            y = addNewPage();
          }
          drawMatrixHeaderRow();
          if (firstFragment) {
            let fitH = 0;
            let r = idx;
            while (r < group.readings.length && fitH + rowHeightOf(group.readings[r]) <= pageMaxY - y - HARDNESS_TABLE.avgRowH) {
              fitH += rowHeightOf(group.readings[r]);
              r += 1;
            }
            if (r === idx) { r = idx + 1; }
            const identH = group.readings.slice(idx, r).reduce((a, rr) => a + rowHeightOf(rr), 0);
            drawHardIdentification(group, identH, true);
            for (let i = idx; i < r; i++) {
              drawHardReadingRowOnly(group.readings[i], rowHeightOf(group.readings[i]));
            }
            y -= identH;
            drawHardResultCell(group, identH, true);
            y += identH;
            idx = r;
            firstFragment = false;
          } else {
            while (idx < group.readings.length && y + rowHeightOf(group.readings[idx]) + HARDNESS_TABLE.avgRowH <= pageMaxY) {
              drawHardReadingRowOnly(group.readings[idx], rowHeightOf(group.readings[idx]));
              idx += 1;
            }
          }
          if (idx >= group.readings.length) {
            drawHardAverageRow(group, true);
            y += HARDNESS_TABLE.blockGap;
          }
        }
      };

      for (const group of hard.resultGroups) {
        const rows = group.readings.length > 0
          ? group.readings
          : [{ id: "", values: { pm1: "", haz1: "", weld: "", haz2: "", pm2: "" }, result: "" }];
        const rowHs = rows.map((r) => rowHeightOf(r));
        const blockH = headH + rowHs.reduce((a, b) => a + b, 0) + HARDNESS_TABLE.avgRowH + HARDNESS_TABLE.blockGap;
        if (blockH <= pageMaxY - y) {
          drawHardWholeBlock({ ...group, readings: rows });
        } else if (blockH <= freshPageAvail) {
          // Move the joint to the next page WHOLE — its readings are never
          // separated from each other or from their identification.
          y = addNewPage();
          drawHardWholeBlock({ ...group, readings: rows });
        } else {
          drawHardSplitBlock({ ...group, readings: rows });
        }
      }
      y += 2;
    }
};

const renderPhotosGallery = async (
  photos: GalleryPhoto[],
  galleryHeading: string,
  dptVariant: boolean,
): Promise<void> => {
  if (photos.length === 0) return;
    // ═══════════════════════════════════════════════════════════════
    // PHOTO GALLERY — EXACTLY 6 photographs per page in a 2-column ×
    // 3-row grid (per spec). Every photograph keeps its original aspect
    // ratio inside its own bordered cell (drawPhotoCell uses fit, never
    // stretch). Captions/filenames sit underneath each photograph.
    // More than 6 photos → additional pages with the same layout.
    // Fewer than 6 on the last page → only the available photographs are
    // drawn (no empty placeholder boxes). No photo is ever dropped.
    // ═══════════════════════════════════════════════════════════════
    // Pre-load every photo ONCE, in PARALLEL (converting unsupported formats
    // to PNG via sharp) so each gallery page renders real photographs, never
    // placeholders. Parallel loading is a significant speed-up for reports
    // with many photographs and the results are cached across both
    // generation passes (TOC pass + final pass).
    const photoBufs: Array<Buffer | null> = await Promise.all(
      photos.map((ph: ReportPhoto) => loadEmbeddableImage(ph.filePath)),
    );

    const PHOTOS_PER_PAGE = 6;
    const GRID_COLS = 2;
    const GRID_ROWS = 3;
    const gapX = 12;
    const gapY = 12;
    // Two-line centred caption strip (figure number on its own line,
    // caption centred beneath it) — one uniform height across every
    // Piping / Vessel / Tank gallery so all three categories align.
    const captionH_photos = 36;
    const headingH_photos = 20; // heading line + gap below

    // Grid geometry: 3 rows must ALWAYS fit on a fresh page below the
    // heading, so every gallery page uses the identical layout. The 8pt
    // pre-heading gap is subtracted so row 3 (and its caption) can never
    // cross the page boundary — a caption drawn with `width` would
    // otherwise trigger pdfkit's LineWrapper page-break and orphan itself
    // onto the next page.
    const preHeadingGap = 8;
    // Grid geometry: measured from the real top of a FRESH gallery page —
    // the page header band ends at contentTopY — so three rows always fit
    // above the footer and every gallery page uses the identical layout.
    // DPT pages draw no heading, giving the grid the full band.
    const gridTopY = contentTopY + preHeadingGap + headingH_photos;
    const gridAvailH = pageMaxY - gridTopY;
    const rowH_photos = Math.floor((gridAvailH - (GRID_ROWS - 1) * gapY) / GRID_ROWS);
    const cellW_photos = Math.floor((pageW - 2 * MARGIN - (GRID_COLS - 1) * gapX) / GRID_COLS);
    const photoBoxH = rowH_photos - captionH_photos;
    const gridH = GRID_ROWS * rowH_photos + (GRID_ROWS - 1) * gapY;

    // (The gallery heading arrives via the `galleryHeading` parameter —
    // the original per-type heading choice is made at each call site.)

    // RLA (client correction): the gallery NO LONGER forces a fresh first
    // page. If the preceding table/section leaves room for one or more
    // COMPLETE photograph boxes (whole 2-photo rows at the standard fixed
    // cell size, captions included), the first photographs are placed on
    // the current page and the rest continue on fresh pages in the
    // unchanged 2×3 grid. Boxes are never resized to fill space and a box
    // is only drawn when it fits completely — no box is ever split. Every
    // other report type keeps the fresh-first-page rule.
    const isRleGalleryFlow = reportType === "RLE";
    let firstPageRows = GRID_ROWS;
    if (isRleGalleryFlow) {
      const rowBlock = rowH_photos + gapY;
      const availH = pageMaxY - (y + preHeadingGap) - headingH_photos;
      const spaceRows = Math.floor((availH + gapY) / rowBlock);
      firstPageRows = Math.max(0, Math.min(GRID_ROWS, spaceRows));
      if (firstPageRows === 0) {
        y = addNewPage() + preHeadingGap;
        firstPageRows = GRID_ROWS;
      } else {
        y += preHeadingGap; // same offset as a fresh gallery page
      }
    } else {
      // First gallery page: ALWAYS a fresh page (other report types — the
      // client explicitly requires that their inspection photographs are
      // never drawn beneath other report content).
      y = addNewPage() + preHeadingGap;
    }
    const chunkSizes: number[] = [firstPageRows * GRID_COLS];
    for (let i = chunkSizes[0]; i < photos.length; i += PHOTOS_PER_PAGE) chunkSizes.push(PHOTOS_PER_PAGE);
    let chunkStart = 0;
    for (let ci = 0; ci < chunkSizes.length; ci++) {
      const size = chunkSizes[ci];
      const start = chunkStart;
      chunkStart += size;
      if (ci === 0) {
        // (The fresh page + pre-heading gap were applied above — every
        // gallery page, first or continuation, uses the same offset.)
        // "Inspection Photographs" heading above the photo layout — same
        // subsection style (bold, sub-heading size) as every other report
        // section. The TOC entry and its page number are registered here.
        if (currentTestBranch) {
          doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
          doc.text(`${currentTestBranch.sub(galleryHeading)} ${galleryHeading}`, MARGIN, y);
        } else {
          doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
          doc.text(galleryHeading, MARGIN, y);
        }
        y += headingH_photos;
      } else {
        // Continuation page: same 2×3 grid, nothing but photos, starting at
        // exactly the same offset as the first page (uniform layout).
        y = addNewPage() + preHeadingGap;
      }

      const group = photos.slice(start, start + size);
      for (let g = 0; g < group.length; g++) {
        const col = g % GRID_COLS;
        const row = Math.floor(g / GRID_COLS);
        const px = MARGIN + col * (cellW_photos + gapX);
        const py = y + row * (rowH_photos + gapY);
        // drawPhotoCell draws the caption strip in the top of the cell and
        // fits the image below it (px, py + strip, cellW, photoBox),
        // preserving aspect ratio.
        // DPT/MPT cells show only the user caption (blank strip when empty)
        // with "Figure N:" numbering. ALL Tank / Vessel galleries (DPT, MPT,
        // Weld Scan, UT Thickness) additionally use the combined layout:
        // the caption sits directly above the photograph inside ONE bordered
        // box (never a separate caption box), and no filename or automatic
        // caption is generated when no caption was entered.
        // Pipeline reports adopt the Tank/Vessel combined bordered cell and
        // always number their figures: a manual caption prints as
        // "Figure N: …", an empty one gets the automatic "FIGURE N" label —
        // never a filename. Vessel / Tank keep their existing behaviour.
        const isPipelineLayout = reportType.startsWith("PIPELINE_");
        // RLE: every photograph gallery uses the SAME Vessel-style layout —
        // 2×3 grid (six per page), original aspect ratio, figure number and
        // editable caption INSIDE the combined bordered box.
        const isRleGallery = reportType === "RLE";
        // Numbering starts at Figure 1 and runs sequentially — the
        // primary photo shows its caption only and takes no number.
        const figureNo = start + g + 1;
        const tvGalleryOpts = isTankOrVesselLayout || isRleGallery
          ? { figureNo, hideFilenameFallback: true, combinedBorder: true, centeredCaption: true, captionStripH: captionH_photos }
          : isPipelineLayout
            ? { figureNo, hideFilenameFallback: true, captionStripH: captionH_photos, combinedBorder: true, autoFigureCaption: true, centeredCaption: true }
            : undefined;
        drawPhotoCell(doc, group[g], px, py, cellW_photos, photoBoxH, FONT_REGULAR, photoBufs[start + g],
          dptVariant
            ? isPipelineLayout
              ? { figureNo, hideFilenameFallback: true, captionStripH: captionH_photos, combinedBorder: true, autoFigureCaption: true, centeredCaption: true }
              : { figureNo: start + g + 1, hideFilenameFallback: true, captionStripH: captionH_photos, combinedBorder: isTankOrVesselLayout || isRleGallery, centeredCaption: true }
            : tvGalleryOpts);
      }
      // Advance by the rows actually drawn on this page (the first page
      // may hold fewer than three rows when it shares the page with the
      // preceding table).
      const rowsDrawn = Math.ceil(group.length / GRID_COLS);
      y += rowsDrawn * rowH_photos + (rowsDrawn - 1) * gapY + 8;
    }
};

  if (reportType === "PIPELINE_THICKNESS") {
    // ─── MULTI-TABLE MEASUREMENT RENDERER WITH AUTOMATIC INDEX NUMBERING ───
    //
    // Structure:
    //   7. Thickness Measurement                        ← parent heading
    //     7.1 – [Label of Table 1]                     ← index entry
    //     7.2 – [Label of Table 2]                     ← index entry
    //     7.3 – [Label of Table 3]                     ← index entry
    //
    //   7.1 – [Label of Table 1]                       ← table heading + data
    //   7.2 – [Label of Table 2]                       ← table heading + data
    //   7.3 – [Label of Table 3]                       ← table heading + data
    //
    // The "7" prefix is the fixed section number (THICKNESS_SECTION_NUMBER).
    // The ".N" suffix is dynamically derived from each table's position in
    // the ordered list — adding, deleting, or reordering tables automatically
    // renumbers everything. The Index list mirrors the table headings so the
    // reader sees a consistent table of contents.
    const tables: ThicknessTableConfig[] = parseThicknessTablesConfig(
      (report as PipelineInspection & { thicknessTablesConfig?: string | null }).thicknessTablesConfig ?? null,
    );

    const thicknessBranch = makeTocBranch("Thickness Measurement");

    // ── Draw the parent section heading: "<N>. Thickness Measurement" ──
    // (N is the dynamically assigned TOC section number)
    {
      const parentH = 24;
      // Ensure the parent heading + index list + at least one table header
      // + one row all fit; otherwise start on a fresh page.
      const indexRowH = 14;
      const indexBlockH = tables.length * indexRowH + 8;
      const neededH = parentH + indexBlockH + tableHeaderH + rowH2;
      if (y === 0 || y + neededH > pageMaxY) {
        // Assign the returned cursor — after the drawings loop `y` can be
        // 0 ("page full" sentinel). y === 0 means the current page is the
        // last drawing page: start a fresh page so the heading below can
        // never draw at y = 0 over the shared page header band (or on top
        // of the drawing).
        y = addNewPage();
      }
      const thMain = thicknessBranch.main();
      currentTestBranch = thicknessBranch;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_MAIN).fillColor("#1f2937");
      doc.text(`${thMain}. Thickness Measurement`, MARGIN, y, { width: pageW - 2 * MARGIN, align: "left" });
      y += parentH;
      // Thin divider under the parent heading.
      doc.moveTo(MARGIN, y - 6).lineTo(pageW - MARGIN, y - 6).stroke("#374151");
      doc.fillColor("#000");
    }

    // ── Draw the Index / Table of Contents for this section ──
    // Lists every sub-table with its automatic number: "7.1 – Label", etc.
    {
      const indexRowH = 17;
      for (let i = 0; i < tables.length; i++) {
        const entry = `${thicknessBranch.main()}.${i + 1} – ${tables[i].label}`;
        if (y + indexRowH > pageMaxY) {
          y = addNewPage();
        }
        doc.font(TABLE_FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
        // Indent the index entries to make them visually subordinate to
        // the parent heading.
        doc.text(entry, MARGIN + 12, y, { width: pageW - 2 * MARGIN - 12, align: "left" });
        y += indexRowH;
      }
      doc.fillColor("#000");
      // Gap after the index block, before the first table.
      y += 10;
    }

    // ── Render each table with its numbered heading ──
    for (let tIdx = 0; tIdx < tables.length; tIdx++) {
      const table = tables[tIdx];
      // Printed heading number comes from the TOC registration below —
      // one numbering source; the fallback keeps TS happy until the
      // heading block assigns the real value (always before any use).
      let tableNumberedHeading = `${thicknessBranch.main()}.${tIdx + 1} – ${table.label}`;
      // Partition measurements into THIS table.
      const tableMeasurements = measurements.filter(
        (m) => (m.tableGroup ?? DEFAULT_TABLE_ID) === table.id,
      );

      // Draw the numbered table heading: "7.N – [Label]"
      {
        // Make sure we have room for the heading + at least the table
        // header + one row before drawing.
        if (y + 18 + tableHeaderH + rowH2 > pageMaxY) {
          y = addNewPage();
        }
        // Register in the TOC and print that exact number.
        tableNumberedHeading = `${tocSubEntry(thicknessBranch.main(), table.label)} – ${table.label}`;
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#1f2937");
        doc.text(tableNumberedHeading, MARGIN, y, { width: pageW - 2 * MARGIN, align: "left" });
        y += HEADING_TO_TABLE_TOP;
        // Thin divider under the heading.
        doc.moveTo(MARGIN, y - 4).lineTo(pageW - MARGIN, y - 4).stroke("#9ca3af");
        doc.fillColor("#000");
      }

      // Always start the table on a fresh page if there isn't enough
      // room for the header + at least one row.
      startBodyOnFreshPage(tableHeaderH + rowH2);
      drawTableHeader(doc, allCols, colWidths, y, pageW);
      y += tableHeaderH;

      if (tableMeasurements.length === 0) {
        // Empty table — draw a single "no rows" row.
        if (y + rowH2 > pageMaxY) {
          addNewPage();
          drawTableHeader(doc, allCols, colWidths, contentTopY, pageW);
          y = contentTopY + tableHeaderH;
        }
        // Render a single merged cell with the empty message.
        doc.rect(MARGIN, y, pageW - 2 * MARGIN, rowH2).stroke(TABLE_OUTER_BORDER);
        doc.font(TABLE_FONT_REGULAR).fontSize(UTM_READINGS_FONT).fillColor(CONTENT_TEXT);
        doc.text(
          `No measurement rows in ${tableNumberedHeading}.`,
          MARGIN + 4, y + (rowH2 - 10) / 2,
          { width: pageW - 2 * MARGIN - 8, align: "center" },
        );
        doc.fillColor("#000");
        y += rowH2;
      } else {
        for (const m of tableMeasurements) {
          const rh = measurementRowHeight(doc, m, allCols, colWidths);
          if (y + rh > pageMaxY) {
            addNewPage();
            // Re-emit the numbered heading + table header on the new page
            // so the reader knows which table the continuation belongs to.
            doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#1f2937");
            // Anchor the repeated heading INSIDE the content area (below the
            // compact repeated page header), never at the page top margin.
            doc.text(`${tableNumberedHeading} (continued)`, MARGIN, contentTopY, { width: pageW - 2 * MARGIN, align: "left" });
            doc.fillColor("#000");
            drawTableHeader(doc, allCols, colWidths, contentTopY + HEADING_TO_TABLE_TOP, pageW);
            y = contentTopY + HEADING_TO_TABLE_TOP + tableHeaderH;
          }
          drawMeasurementRow(doc, m, allCols, colWidths, y, rh, report, customCols);
          y += rh;
        }
      }

      // Small visual gap between consecutive tables.
      if (tIdx < tables.length - 1) {
        y += 14;
      }
    }
  } else if (reportType === "PIPELINE_VISUAL") {
    // ─── VISUAL OBSERVATIONS TABLE ───
    // Render a multi-column table with one row per observation point.
    // Landscape orientation is strongly recommended for this table
    // (it has 13 columns).
    const visCols: Column[] = [
      { key: "vPtNo",        header: "Pt No",              width: 40 },
      { key: "vLocation",    header: "Location",            width: 80 },
      { key: "vPipeCond",    header: "Pipeline\nCondition", width: 60 },
      { key: "vExtSurf",     header: "External\nSurface",   width: 60 },
      { key: "vCoatPaint",   header: "Coating /\nPaint",    width: 60 },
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
    const visColWidths = calcColumnWidths(visCols, pageW);
    const visualBranch = makeTocBranch("Visual Inspection");
    currentTestBranch = visualBranch;
    startBodyOnFreshPage(tableHeaderH + rowH2);
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_MAIN).fillColor("#1f2937");
    doc.text(`${visualBranch.main()}. Visual Inspection Observations`, MARGIN, y,
      { width: pageW - 2 * MARGIN, align: "left" });
    y += 28;
    tocSubEntry(visualBranch.main(), "Visual Observations Table");
    drawVisualTableHeader(doc, visCols, visColWidths, y, pageW);
    y += tableHeaderH;
    for (const o of visualObservations) {
      if (y + rowH2 > pageMaxY) {
        addNewPage();
        drawVisualTableHeader(doc, visCols, visColWidths, contentTopY, pageW);
        y = contentTopY + tableHeaderH;
      }
      drawVisualObservationRow(doc, o, visCols, visColWidths, y);
      y += rowH2;
    }
  } else if (reportType === "PIPELINE_CONDITION") {
    // ─── CONDITION ASSESSMENT FIELDS ───
    const conditionBranch = makeTocBranch("Condition Assessment");
    currentTestBranch = conditionBranch;
    startBodyOnFreshPage(80);
    y = drawConditionAssessment(doc, report as any, y, pageW, pageH, MARGIN, pageMaxY, addNewPage,
      () => conditionBranch.main());
  } else if (reportType === "PIPELINE_DPT") {
    // ─── DPT / DPPT REPORT BODY ───
    // Renders, in this order:
    //   1. "3. DYE PENETRANT PROCEDURE" — two-column table with 17 rows
    //      (Date of Examination + 16 typeable procedure fields).
    //   2. "Consumable Details" — two-column table with 3 rows
    //      (Solvent, Penetrant, Developer).
    //   3. DPT Inspection Results — observation table with auto-serial
    //      numbers, Accept / Reject result, custom columns.
    //
    // DPT reports do NOT include engineering drawing uploads — the
    // drawing section is skipped entirely above for this report type.
    startBodyOnFreshPage(160);

    const dptReport = report as any;
    const pdptBranch = makeTocBranch("Dye Penetrant Testing");
    currentTestBranch = pdptBranch;

    // ─── 3. DYE PENETRANT PROCEDURE ───
    // Two-column table: left = field name (bold), right = value.
    // All values are typeable text from the form (or "—" if blank).
    // PAGE-BREAK RULE: ensure heading + first row fit together.
    {
      const procedureRows: Array<[string, string | null]> = [
        ["Date of Examination", dptReport.dptDateOfExamination
          ? new Date(dptReport.dptDateOfExamination).toISOString().slice(0, 10)
          : null],
        ["Testing Standard", dptReport.dptTestingStandard],
        ["Acceptance Criteria", dptReport.dptAcceptanceCriteria],
        ["Surface Preparation", dptReport.dptSurfacePreparation],
        ["Surface Temperature", formatWithUnit(dptReport.dptSurfaceTemperature, "°C")],
        ["Penetrant Type", dptReport.dptPenetrantType],
        ["Method of Pre-cleaning", dptReport.dptMethodOfPreCleaning],
        ["Drying Time After Pre-cleaning", formatWithUnit(dptReport.dptDryingTimeAfterPreCleaning, "minutes")],
        ["Method of Applying Penetrant", dptReport.dptMethodOfApplyingPenetrant],
        ["Penetrating Time", formatWithUnit(dptReport.dptPenetratingTime, "minutes")],
        ["Method of Removing Excess Penetrant", dptReport.dptMethodOfRemovingExcessPenetrant],
        ["Method of Applying Developer", dptReport.dptMethodOfApplyingDeveloper],
        ["Development Time", formatWithUnit(dptReport.dptDevelopmentTime, "minutes")],
        ["Interpretation Time", formatWithUnit(dptReport.dptInterpretationTime, "minutes")],
        ["Lighting Equipment", formatWithUnit(dptReport.dptLightingEquipment, "Lux")],
        ["Post Cleaning", dptReport.dptPostCleaning],
      ];
      y = drawDptProcedureTable(doc, procedureRows, `${pdptBranch.sub("Dye Penetrant Procedure")} Dye Penetrant Procedure`, DPT_ACCENT, y, pageW, pageMaxY, addNewPage);      y += 8;
    }

    // ─── CONSUMABLE DETAILS ───
    // Three rows: Solvent, Penetrant, Developer. Same two-column layout
    // as the procedure section. The values are the actual product / make
    // / material entered by the user (or selected from the dropdown).
    // PAGE-BREAK RULE: ensure heading + first row fit together.
    {
      const consumableRows: Array<[string, string | null, string | null]> = [
        ["Solvent", dptReport.dptSolventMake, dptReport.dptSolventProduct ?? dptReport.dptSolventCleaner],
        ["Penetrant", dptReport.dptPenetrantMake, dptReport.dptPenetrantProduct ?? dptReport.dptPenetrant],
        ["Developer", dptReport.dptDeveloperMake, dptReport.dptDeveloperProduct ?? dptReport.dptDeveloper],
      ];
      y = drawDptConsumablesTable(doc, consumableRows, `${pdptBranch.sub("Consumable Details")} Consumable Details`, DPT_ACCENT, y, pageW, pageMaxY, addNewPage, contentTopY);      y += 10;
    }

    // ─── DPT INSPECTION RESULTS TABLE ───
    // Dynamic table: system columns (Sl. No, Description, Weld Type,
    // Result, Remarks) + any user-added custom columns. Serial numbers
    // are auto-generated. Result is Accept / Reject.
    const dptObs = dptReport.dptObservations ?? report.dptObservations ?? [];
    // Redesigned 10 pt results table (see drawDptResultsTable). Legacy
    // observation rows fall back to remarks / result for the Observation
    // & Result cell — no saved data is dropped.
    y = drawDptResultsTable(
      doc,
      (dptObs as Array<Record<string, unknown>>).map((o, i) => ({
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
      `${pdptBranch.sub("DPT Inspection Results")} DPT Inspection Results`,
      DPT_ACCENT,
      "No DPT observations recorded.",
      y, pageW, pageMaxY, addNewPage, contentTopY,
    );
  } else if (reportType === "VESSEL_DPT") {
    renderVesselDptBody();
  } else if (reportType === "VESSEL_MPT") {
    renderVesselMptBody();
  } else if (reportType === "PIPELINE_MPT") {
    // ─── MPT (MAGNETIC PARTICLE TESTING) REPORT BODY ───
    // Renders, in this order:
    //   1. "5.1 Magnetic Particle Testing Parameters" — two-column table
    //      with Date of Examination + 20 typeable parameter fields.
    //   2. "Consumable Details" — two-column table with 2 fields.
    //   3. MPT Inspection Results — observation table with auto-serial
    //      numbers, Accept / Reject result, custom columns.
    startBodyOnFreshPage(160);

    const mptReport = report as any;
    const pmptBranch = makeTocBranch("Magnetic Particle Testing");
    currentTestBranch = pmptBranch;

    // ─── 5.1 MAGNETIC PARTICLE TESTING PARAMETERS ───
    {
      const procRowH = 22;
      if (y + 24 + procRowH > pageMaxY) { y = addNewPage(); }
      y += 6;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(DPT_ACCENT);
      doc.text(`${pmptBranch.sub("Magnetic Particle Testing Parameters")} Magnetic Particle Testing Parameters`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      const mptParams: Array<[string, string | null]> = [
        ["Date of Examination", mptReport.mptDateOfExamination
          ? new Date(mptReport.mptDateOfExamination).toISOString().slice(0, 10)
          : null],
        ["Testing Standard", mptReport.mptTestingStandard],
        ["Acceptance Criteria", mptReport.mptAcceptanceCriteria],
        ["Surface Preparation", mptReport.mptSurfacePreparation],
        ["Surface Temperature", formatWithUnit(mptReport.mptSurfaceTemperature, "°C")],
        ["Type of Instrument", mptReport.mptTypeOfInstrument],
        ["Instrument Serial No.", mptReport.mptInstrumentSerialNo],
        ["Instrument / Calibration Date", mptReport.mptCalibrationDate
          ? new Date(mptReport.mptCalibrationDate).toISOString().slice(0, 10)
          : null],
        ["Type of Magnetization", mptReport.mptTypeOfMagnetization],
        ...((mptReport.mptTypeOfInstrument ?? "") === "" || mptReport.mptTypeOfInstrument === "Electromagnetic Yoke"
          ? [["Yoke Lifting Capacity", mptReport.mptAcYokeLiftingCapacity] as [string, string | null]]
          : []),
        ["Pole Spacing", formatWithUnit(mptReport.mptAcYokePoleSpacing, "mm")],
        ["MPT Method", mptReport.mptMethod],
        ["Type of Current", mptReport.mptTypeOfCurrent],
        ["Contrast Medium", mptReport.mptContrastMedium],
        ["Method of Pre-cleaning", mptReport.mptMethodOfPreCleaning],
        ["Method of Applying White Contrast", mptReport.mptMethodOfApplyingWhiteContrast],
        ["Magnetic Medium", mptReport.mptMagneticMedium],
        ["Method of Applying Magnetic Medium", mptReport.mptMethodOfApplyingMagneticMedium],
        ["Development Time", formatWithUnit(mptReport.mptDevelopmentTime, "minutes")],
        ["Interpretation Time", formatWithUnit(mptReport.mptInterpretationTime, "minutes")],
        ["Lighting Equipment", mptReport.mptLightingEquipment],
        ["Post Cleaning", mptReport.mptPostCleaning],
      ];

      const labelW = (pageW - 2 * MARGIN) * 0.38;
      const valueW = (pageW - 2 * MARGIN) - labelW;

      for (const [label, value] of mptParams) {
        // Empty fields are omitted entirely — no "—" filler rows.
        if (!value || !String(value).trim()) continue;
        const m = kvRowMetrics(doc, label, String(value), labelW, valueW);
        if (y + m.rowH > pageMaxY) { y = addNewPage(); }
        drawKvRow(doc, y, labelW, valueW, m);
        y += m.rowH;
      }
      y += 8;
    }

    // ─── 2. CONSUMABLE DETAILS ───
    // 2 rows (White Contrast / Wet Magnetic Particle Ink / Suspension) ×
    // 3 columns (Consumable | Make | Product / Description). Lot Number and
    // Expiry Date were removed from the report (the DB keeps the legacy
    // columns for old records). Piping's legacy single-text consumables fall back into the Make column.
    {
      const consUsable = pageW - 2 * MARGIN;
      const consColWidths = orientation === "landscape"
        ? [110, 160, Math.max(160, consUsable - 110 - 160)]
        : [90, 110, Math.max(120, consUsable - 90 - 110)];
      const consHeaders = ["Consumable", "Make", "Product / Description"];
      // Measure the REAL wrapped header height BEFORE the heading so the
      // heading + header + first row always travel together (no orphaned
      // headings at the bottom of a page).
      const realConsHeaderH = gridHeaderHeight(doc, consHeaders, consColWidths);
      if (y + 24 + realConsHeaderH + 22 > pageMaxY) { y = addNewPage(); }
      y += 4;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(DPT_ACCENT);
      doc.text(`${pmptBranch.sub("Consumable Details")} Consumable Details`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      const consSrc = {
        WhiteContrastMake: mptReport.mptWhiteContrastMake ?? mptReport.mptWhiteContrast ?? null,
        WhiteContrastProduct: mptReport.mptWhiteContrastProduct ?? null,
        InkMake: mptReport.mptInkMake ?? mptReport.mptWetParticleIronInk ?? null,
        InkProduct: mptReport.mptInkProduct ?? null,
      };

      drawDptTableHeader(doc, consHeaders, consColWidths, y, pageW, TABLE_BODY_FONT, realConsHeaderH);
      y += realConsHeaderH;

      const consumableRows: Array<[string, string | null, string | null]> = [
        ["White Contrast", consSrc.WhiteContrastMake, consSrc.WhiteContrastProduct],
        ["Wet Magnetic Particle Ink / Suspension", consSrc.InkMake, consSrc.InkProduct],
      ];

      for (const row of consumableRows) {
        const cells = row.map((v, i) => (v && String(v).trim()) ? String(v).trim() : (i === 0 ? "" : "—"));
        const { linesPer, rowH: rh, lineH } = gridRowMetrics(doc, cells, consColWidths, [0], TABLE_BODY_FONT, 22);
        if (y + rh > pageMaxY) {
          addNewPage();
          drawDptTableHeader(doc, consHeaders, consColWidths, contentTopY, pageW, TABLE_BODY_FONT, realConsHeaderH);
          y = contentTopY + realConsHeaderH;
        }
        drawGridRow(doc, linesPer, consColWidths, y, rh, lineH, ["left", "left", "left"], [0]);
        y += rh;
      }
      y += 10;
    }

    // ─── MPT INSPECTION RESULTS TABLE ───
    // Reuses the same DPT observation infrastructure (the DptObservation
    // model and API are shared between DPT and MPT reports).
    {
      const mptObs = mptReport.dptObservations ?? [];
      let mptCustomCols: Array<{ id: string; name: string; unit: string }> = [];
      try {
        const cc = JSON.parse(mptReport.mptCustomColumns ?? "[]");
        if (Array.isArray(cc)) mptCustomCols = cc;
      } catch {}

      // headerH (estimate for the fit checks) — the REAL header height is
      // computed from the wrapped 12pt headings right before drawing.
      const headerH = 48;
      const rowH = 28;
      const slColW = 40;
      const descColW = 160;
      const weldColW = 70;
      const jointsColW = 55;
      const indicationSizeColW = 55;
      const resultColW = 55;
      const fixedW = slColW + descColW + weldColW + jointsColW + indicationSizeColW + resultColW;
      // Custom columns shrink (never below ~34pt) and Remarks takes the
      // exact remainder so the column sum ALWAYS equals the usable page
      // width. The old Math.max(100, …) floor on Remarks let the table
      // blow past the right margin once custom columns were added.
      const usableW2 = pageW - 2 * MARGIN;
      const MIN_REMARKS_W = 90;
      const MIN_CUSTOM_W = 34;
      let customColW = 60;
      if (mptCustomCols.length > 0) {
        customColW = Math.max(
          MIN_CUSTOM_W,
          Math.floor((usableW2 - fixedW - MIN_REMARKS_W) / mptCustomCols.length),
        );
      }
      const customTotalW = mptCustomCols.length * customColW;
      const remarksW = usableW2 - fixedW - customTotalW;
      const colWidths = [slColW, descColW, weldColW, jointsColW, indicationSizeColW, resultColW, ...mptCustomCols.map(() => customColW), remarksW];
      const colHeaders = ["Sl.\nNo", "Description", "Weld\nType", "No. of\nJoints", "Indication\nSize\n(mm)", "Result", ...mptCustomCols.map(c => c.name + (c.unit ? `\n(${c.unit})` : "")), "Remarks"];

      // Measure the REAL wrapped header height BEFORE the heading so the
      // heading + table header + first row fit together — a heading must
      // never sit alone at the bottom of a page while its table moves on.
      const realHeaderH = gridHeaderHeight(doc, colHeaders, colWidths);
      if (y + 24 + realHeaderH + rowH > pageMaxY) { y = addNewPage(); }
      y += 4;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(DPT_ACCENT);
      doc.text(`${pmptBranch.sub("MPT Inspection Results")} MPT Inspection Results`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      drawDptTableHeader(doc, colHeaders, colWidths, y, pageW, DPT_TABLE_FONT, realHeaderH);
      y += realHeaderH;

      for (const obs of mptObs) {
        const rh = dptRowHeight(doc, obs, colHeaders, colWidths, mptCustomCols);
        if (y + rh > pageMaxY) {
          addNewPage();
          drawDptTableHeader(doc, colHeaders, colWidths, contentTopY, pageW, DPT_TABLE_FONT, realHeaderH);
          y = contentTopY + realHeaderH;
        }
        drawDptRow(doc, obs, colHeaders, colWidths, y, mptCustomCols);
        y += rh;
      }

    }
  } else if (reportType === "PIPELINE_WELD_SCAN") {
    // ─── WELD SCAN REPORT BODY ───
    // Renders all 4 sections: Instrument Details, Test Probe Details,
    // Scanning Details, Test Results.
    startBodyOnFreshPage(200);

    const wsReport = report as any;
    const pwsBranch = makeTocBranch("Weld Scan");
    currentTestBranch = pwsBranch;
    const usableW = pageW - 2 * MARGIN;

    // Helper: draw a multi-column data table from JSON rows
    const drawWsMultiColTable = (heading: string, headers: string[], rowFields: string[], jsonStr: string, dateFields: string[] = [], tocBranch?: { sub: (t: string) => string }, colRatios?: number[]) => {
      const rowH = 26; // minimum-row estimate for the section fit checks
      const colCount = headers.length;
      const colW = colRatios
        ? usableW / colRatios.reduce((a, b) => a + b, 0)
        : usableW / colCount;
      const colWidths = colRatios
        ? colRatios.map((r) => (usableW / colRatios.reduce((a, b) => a + b, 0)) * r)
        : headers.map(() => colW);
      // Header height adapts to the TALLEST wrapped heading so multi-line
      // headings (e.g. "Skip Distance (SD) (mm)") never overlap the border
      // or the first data row. Headings wrap naturally within their column.
      doc.font(TABLE_FONT_BOLD).fontSize(TABLE_BODY_FONT);
      let maxHeadH = 0;
      for (let i = 0; i < headers.length; i++) {
        const hh = doc.heightOfString(headers[i], { width: colWidths[i] - 6 });
        if (hh > maxHeadH) maxHeadH = hh;
      }
      const headerH = Math.max(30, Math.ceil(maxHeadH) + 12);
      // Only render if there are rows
      let dataRows: any[] = [];
      try { const parsed = JSON.parse(jsonStr || "[]"); if (Array.isArray(parsed)) dataRows = parsed; } catch {}
      if (dataRows.length === 0) return; // Skip empty tables

      if (y + 24 + headerH + rowH > pageMaxY) { y = addNewPage(); }
      y += 6;
      const headingLabel = tocBranch ? `${tocBranch.sub(heading)} ${heading}` : heading;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
      doc.text(headingLabel, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      const drawHeader = (headerY: number) => {
        doc.rect(MARGIN, headerY, usableW, headerH).fill(TABLE_HEADER_BG);
        doc.rect(MARGIN, headerY, usableW, headerH).stroke(TABLE_OUTER_BORDER);
        let x = MARGIN;
        doc.font(TABLE_FONT_BOLD).fontSize(TABLE_BODY_FONT).fillColor(TABLE_HEADER_FG);
        for (let i = 0; i < headers.length; i++) {
          if (i > 0) doc.moveTo(x, headerY).lineTo(x, headerY + headerH).stroke(TABLE_INNER_BORDER);
          // Wrap within the column and center the text block vertically
          const th = doc.heightOfString(headers[i], { width: colWidths[i] - 6 });
          doc.text(headers[i], x + 3, headerY + Math.max(3, (headerH - th) / 2), { width: colWidths[i] - 6, align: "center" });
          x += colWidths[i];
        }
        doc.fillColor("#000");
      };
      drawHeader(y);
      y += headerH;

      for (let r = 0; r < dataRows.length; r++) {
        // Build the row's display values first so the page-break check uses
        // the REAL wrapped height — rows never cross into the footer band.
        const vals: string[] = [];
        for (let i = 0; i < headers.length; i++) {
          let val = "";
          if (i === 0 && heading.includes("Test Results")) {
            val = String(r + 1);
          } else {
            const fieldIdx = heading.includes("Test Results") ? i - 1 : i;
            const field = rowFields[fieldIdx];
            val = dataRows[r][field] ?? "";
            if (dateFields.includes(field) && val) {
              try { val = new Date(val).toISOString().slice(0, 10); } catch {}
            }
          }
          vals.push(String(val));
        }
        const { linesPer, rowH: rh, lineH } = gridRowMetrics(doc, vals, colWidths, [], TABLE_BODY_FONT, 26);
        if (y + rh > pageMaxY) {
          y = addNewPage();
          drawHeader(y);
          y += headerH;
        }
        drawGridRow(doc, linesPer, colWidths, y, rh, lineH, headers.map(() => "center" as const), []);
        y += rh;
      }
      y += 6;
    };

    // Helper: draw the Scanning Details table — two (label | value) pairs
    // per row, matching the reference form:
    //   row 1: Calibration Block (DAC Block) | Reference Level
    //   row 2: Extent of Examination         | Flaw Sizing Technique
    //   row 3: Surface Condition             | —
    const drawWsScanningDetails = () => {
      const rowH = 24; // minimum-row estimate for the section fit check
      const labelW = usableW * 0.25;
      const valueW = (usableW - 2 * labelW) / 2;
      // Admin-configured exact specification of the selected calibration
      // block gets its own row directly after the block name so it is
      // always fully readable in the PDF.
      const wsCalibSpec = (wsReport.wsScanningCalibrationBlockSpec ?? "").trim();
      const scanPairs: Array<[string, string | null]> = [
        ["Calibration Block (DAC Block)", wsReport.wsScanningCalibrationBlock],
        ["Reference Level", wsReport.wsScanningReferenceLevel],
        ["Extent of Examination", wsReport.wsScanningExtentOfExamination],
        ["Flaw Sizing Technique", wsReport.wsScanningFlawSizingTechnique],
        ["Surface Condition", wsReport.wsScanningSurfaceCondition],
        ...(wsCalibSpec ? [["Calibration Block Specification", wsCalibSpec] as [string, string | null]] : []),
        ["", null],
      ];
      // Only render if any value is non-empty
      const hasData = scanPairs.some(([, v]) => v && String(v).trim());
      if (!hasData) return;

      if (y + 24 + rowH * 3 > pageMaxY) { y = addNewPage(); }
      y += 4;
      const scanNum = pwsBranch.sub("Scanning Details");
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
      doc.text(`${scanNum} Scanning Details`, MARGIN, y);
      y += HEADING_TO_TABLE_TOP;

      for (let i = 0; i < scanPairs.length; i += 2) {
        const left = scanPairs[i];
        const right = scanPairs[i + 1] ?? ["", null];
        // Paragraph-font cells that WRAP — long option names like
        // "VW Step Block – 1 mm to 10 mm (10-step)" stay fully visible
        // across lines instead of being shrunk or truncated.
        const ll = wrapPdfCellLines(doc, String(left[0] ?? ""), Math.max(14, labelW - 6), TABLE_FONT_BOLD, TABLE_BODY_FONT);
        const lv = wrapPdfCellLines(doc, left[1] && String(left[1]).trim() ? String(left[1]).trim() : "", Math.max(14, valueW - 6), TABLE_FONT_REGULAR, TABLE_BODY_FONT);
        const rl = wrapPdfCellLines(doc, String(right[0] ?? ""), Math.max(14, labelW - 6), TABLE_FONT_BOLD, TABLE_BODY_FONT);
        const rv = wrapPdfCellLines(doc, right[1] && String(right[1]).trim() ? String(right[1]).trim() : "", Math.max(14, valueW - 6), TABLE_FONT_REGULAR, TABLE_BODY_FONT);
        const rh = Math.max(20, Math.max(ll.length, lv.length, rl.length, rv.length) * TABLE_BODY_LINE_H + 8);
        if (y + rh > pageMaxY) { y = addNewPage(); }
        doc.rect(MARGIN, y, labelW, rh).fill("#f1f4f9");
        doc.rect(MARGIN + labelW, y, valueW, rh).fill("#ffffff");
        doc.rect(MARGIN + labelW + valueW, y, labelW, rh).fill("#f1f4f9");
        doc.rect(MARGIN + 2 * labelW + valueW, y, valueW, rh).fill("#ffffff");
        doc.font(TABLE_FONT_BOLD).fontSize(TABLE_BODY_FONT).fillColor("#000");
        let ly = y + (rh - ll.length * TABLE_BODY_LINE_H) / 2 + 1;
        for (const ln of ll) { doc.text(ln, MARGIN + 3, ly, { width: Math.max(14, labelW - 6) }); ly += TABLE_BODY_LINE_H; }
        doc.font(TABLE_FONT_REGULAR).fontSize(TABLE_BODY_FONT);
        let lvy = y + (rh - lv.length * TABLE_BODY_LINE_H) / 2 + 1;
        for (const ln of lv) { doc.text(ln, MARGIN + labelW + 3, lvy, { width: Math.max(14, valueW - 6) }); lvy += TABLE_BODY_LINE_H; }
        doc.font(TABLE_FONT_BOLD).fontSize(TABLE_BODY_FONT);
        let rly = y + (rh - rl.length * TABLE_BODY_LINE_H) / 2 + 1;
        for (const ln of rl) { doc.text(ln, MARGIN + labelW + valueW + 3, rly, { width: Math.max(14, labelW - 6) }); rly += TABLE_BODY_LINE_H; }
        doc.font(TABLE_FONT_REGULAR).fontSize(TABLE_BODY_FONT);
        let rvy = y + (rh - rv.length * TABLE_BODY_LINE_H) / 2 + 1;
        for (const ln of rv) { doc.text(ln, MARGIN + 2 * labelW + valueW + 3, rvy, { width: Math.max(14, valueW - 6) }); rvy += TABLE_BODY_LINE_H; }
        doc.rect(MARGIN, y, usableW, rh).stroke(TABLE_OUTER_BORDER);
        doc.moveTo(MARGIN + labelW, y).lineTo(MARGIN + labelW, y + rh).stroke(TABLE_INNER_BORDER);
        doc.moveTo(MARGIN + labelW + valueW, y).lineTo(MARGIN + labelW + valueW, y + rh).stroke(TABLE_INNER_BORDER);
        doc.moveTo(MARGIN + 2 * labelW + valueW, y).lineTo(MARGIN + 2 * labelW + valueW, y + rh).stroke(TABLE_INNER_BORDER);
        doc.fillColor("#000");
        y += rh;
      }
      doc.fillColor("#000");
      y += 4;
    };

    // 1. Instrument Details (column renamed per spec: Instrument Type)
    drawWsMultiColTable(
      "Instrument Details",
      ["Instrument Type", "Machine Make", "Model", "M/c Sr. No.", "Calibration Due Date"],
      ["equipmentType", "machineMake", "model", "mcSrNo", "calibrationDueDate"],
      wsReport.wsInstrumentRows ?? "[]",
      ["calibrationDueDate"],
      pwsBranch,
    );

    // 2. Test Probe Details
    drawWsMultiColTable(
      "Test Probe Details",
      ["Probe Type", "Probe Angle", "Frequency", "Size", "Probe No.", "Range", "Ref dB", "Scan dB"],
      ["probeType", "probeAngle", "frequency", "size", "probeNo", "range", "referenceDb", "scanningDb"],
      wsReport.wsProbeRows ?? "[]",
      [],
      pwsBranch,
      [1.4, 1, 1.1, 1.2, 0.9, 0.9, 0.8, 0.9],
    );

    // 3. Scanning Details
    drawWsScanningDetails();

    // 4. Test Results — headings carry the full forms and measurement units.
    // Probe Type column: shown by default; when the report's saved
    // wsProbeTypeHidden flag is set the column is excluded from the PDF
    // entirely (heading, values and its width share) and the remaining
    // columns stretch to fill the printable width — the underlying
    // wsTestResultRows data is untouched, so restoring the column in the
    // editor brings the values back.
    const wsProbeTypeHidden = wsReport.wsProbeTypeHidden === true;
    const wsTrHeaders = ["Sl. No", "Description", "Identification No.", "Weld Type", "Probe Type", "Probe", "Beam Path (BP) (mm)", "Skip Distance (SD) (mm)", "Depth (mm)", "Echo Height (%)", "Length (mm)", "Observation", "Result"];
    const wsTrFields = ["description", "identificationNo", "weldType", "probeType", "probe", "bp", "sd", "depth", "echoHeight", "length", "observation", "result"];
    const wsTrRatios = [0.5, 1.05, 1.05, 0.85, 1.35, 0.75, 0.95, 1.0, 0.8, 0.95, 0.8, 1.1, 0.8];
    if (wsProbeTypeHidden) {
      // headers idx 4 = "Probe Type"; rowFields idx 3 = "probeType"
      wsTrHeaders.splice(4, 1);
      wsTrFields.splice(3, 1);
      wsTrRatios.splice(4, 1);
    }
    drawWsMultiColTable(
      "Test Results",
      wsTrHeaders,
      wsTrFields,
      wsReport.wsTestResultRows ?? "[]",
      [],
      pwsBranch,
      wsTrRatios,
    );
  } else if (reportType === "VESSEL_WELD_SCAN") {
    renderVesselWeldScanBody();
  } else if (reportType === "VESSEL_UTM") {
    renderVesselUtmBody();
  } else if (reportType === "TANK_DPT") {
    // ─── TANK DPT REPORT BODY (Tank equipment — Storage Tank) ───
    // Completely separate from the Vessel DPT branch above — renders the
    // same section ORDER but from the tank's own tdpt* fields:
    //   1. "Dye Penetrant Testing Parameters" — two-column table with
    //      Date of Examination + 16 typeable fields.
    //   2. "Consumable Details" — 3-row grid (Solvent / Penetrant /
    //      Developer) × Make / Product / Batch Number / Expiry Date.
    //   3. "Dye Penetrant Testing Details" — rows from the tank's own
    //      tdptObservationRows JSON column.
    //   4. Photographs are handled by the shared photo-gallery section.
    startBodyOnFreshPage(160);

    const tdptReport = report as any;
    const tdptBranch = makeTocBranch("Dye Penetrant Testing");
    currentTestBranch = tdptBranch;
    const tdptAccent = DPT_ACCENT; // light-blue scheme — standard DPT accent

    // ─── 1. DYE PENETRANT TESTING PARAMETERS ───
    {
      const procedureRows: Array<[string, string | null]> = [
        ["Date of Examination", tdptReport.tdptDateOfExamination
          ? new Date(tdptReport.tdptDateOfExamination).toISOString().slice(0, 10)
          : null],
        ["Testing Standard", tdptReport.tdptTestingStandard],
        ["Acceptance Criteria", tdptReport.tdptAcceptanceCriteria],
        ["Surface Preparation", tdptReport.tdptSurfacePreparation],
        ["Surface Temperature", formatWithUnit(tdptReport.tdptSurfaceTemperature, "°C")],
        ["Penetrant Type", tdptReport.tdptPenetrantType],
        ["Method of Pre-cleaning", tdptReport.tdptMethodOfPreCleaning],
        ["Drying Time After Pre-cleaning", formatWithUnit(tdptReport.tdptDryingTimeAfterPreCleaning, "minutes")],
        ["Method of Applying Penetrant", tdptReport.tdptMethodOfApplyingPenetrant],
        ["Penetrating Time", formatWithUnit(tdptReport.tdptPenetratingTime, "minutes")],
        ["Method of Removing Excess Penetrant", tdptReport.tdptMethodOfRemovingExcessPenetrant],
        ["Method of Applying Developer", tdptReport.tdptMethodOfApplyingDeveloper],
        ["Development Time", formatWithUnit(tdptReport.tdptDevelopmentTime, "minutes")],
        ["Interpretation Time", formatWithUnit(tdptReport.tdptInterpretationTime, "minutes")],
        ["Lighting Equipment", formatWithUnit(tdptReport.tdptLightingEquipment, "Lux")],
        ["Post Cleaning", tdptReport.tdptPostCleaning],
      ];
      y = drawDptProcedureTable(doc, procedureRows, `${tdptBranch.sub("Dye Penetrant Testing Parameters")} Dye Penetrant Testing Parameters`, tdptAccent, y, pageW, pageMaxY, addNewPage);      y += 8;
    }

    // ─── 2. CONSUMABLE DETAILS ───
    // 3 rows (Solvent / Penetrant / Developer) × 5 columns.
    {
      const consumableRows: Array<[string, string | null, string | null]> = [
        ["Solvent", tdptReport.tdptSolventMake, tdptReport.tdptSolventProduct],
        ["Penetrant", tdptReport.tdptPenetrantMake, tdptReport.tdptPenetrantProduct],
        ["Developer", tdptReport.tdptDeveloperMake, tdptReport.tdptDeveloperProduct],
      ];
      y = drawDptConsumablesTable(doc, consumableRows, `${tdptBranch.sub("Consumable Details")} Consumable Details`, tdptAccent, y, pageW, pageMaxY, addNewPage, contentTopY);      y += 10;
    }

    // ─── 3. DYE PENETRANT TESTING DETAILS ───
    // Table: Sl. No | Part Details | ID | Weld Dimension | Size of
    // Indication Approx. (mm) | Observation & Result. Rows come from the
    // tank's own tdptObservationRows JSON column.
    let tdptObs: Array<Record<string, string>> = [];
    try {
      const parsed = JSON.parse(tdptReport.tdptObservationRows ?? "[]");
      if (Array.isArray(parsed)) tdptObs = parsed;
    } catch {}
    // Redesigned 10 pt results table — new column set with Type of Weld
    // and Type of Indication. Legacy idNo values stay stored in the JSON
    // but are no longer a displayed column.
    y = drawDptResultsTable(
      doc,
      tdptObs.map((o, i) => ({
        serialNo: i + 1,
        part: String(o.partDetails ?? ""),
        weld: displayWeldType(o.weldType as string, o.customWeldType as string),
        dim: stripMmSuffix(String(o.weldDimension ?? "")),
        joints: String(o.noOfJoints ?? ""),
        indType: String(o.indicationType ?? ""),
        size: formatWithUnit(String(o.indicationSize ?? ""), "mm"),
        obs: String(o.observationResult || ""),
        res: String(o.result ?? ""),
      })),
      `${tdptBranch.sub("Dye Penetrant Testing Details")} Dye Penetrant Testing Details`,
      tdptAccent,
      "No DPT details recorded.",
      y, pageW, pageMaxY, addNewPage, contentTopY,
    );
  } else if (reportType === "TANK_MPT") {
    // ─── TANK MPT REPORT BODY (Tank equipment — Storage Tank) ───
    // Completely separate from the Vessel MPT branch above — renders the
    // same section ORDER but from the tank's own tmpt* fields:
    //   1. "Magnetic Particle Testing Parameters" — two-column table.
    //   2. "Consumable Details" — 2-row grid (White Contrast / Wet
    //      Particle Iron Ink) × Make / Product / Lot Number / Expiry.
    //   3. "Magnetic Particle Testing Details" — rows from the tank's
    //      own tmptRows JSON column.
    //   4. Photographs are handled by the shared photo-gallery section.
    startBodyOnFreshPage(160);

    const tmptReport = report as any;
    const tmptBranch = makeTocBranch("Magnetic Particle Testing");
    currentTestBranch = tmptBranch;
    const tmptAccent = DPT_ACCENT; // light-blue theme shared with the DPT reports

    // ─── 1. MAGNETIC PARTICLE TESTING PARAMETERS ───
    {
      const procRowH = 18;
      if (y + 24 + procRowH > pageMaxY) { y = addNewPage(); }
      y += 6;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(tmptAccent);
      doc.text(`${tmptBranch.sub("Magnetic Particle Testing Parameters")} Magnetic Particle Testing Parameters`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      const procedureRows: Array<[string, string | null]> = [
        ["Date of Examination", tmptReport.tmptDateOfExamination
          ? new Date(tmptReport.tmptDateOfExamination).toISOString().slice(0, 10)
          : null],
        ["Testing Standard", tmptReport.tmptTestingStandard],
        ["Acceptance Criteria", tmptReport.tmptAcceptanceCriteria],
        ["Surface Preparation", tmptReport.tmptSurfacePreparation],
        ["Surface Temperature", formatWithUnit(tmptReport.tmptSurfaceTemperature, "°C")],
        ["Type of Instrument", tmptReport.tmptTypeOfInstrument],
        ["Instrument Serial No.", tmptReport.tmptInstrumentSerialNo],
        ["Instrument / Calibration Date", tmptReport.tmptCalibrationDate
          ? new Date(tmptReport.tmptCalibrationDate).toISOString().slice(0, 10)
          : null],
        ["Type of Magnetization", tmptReport.tmptTypeOfMagnetization],
        ...((tmptReport.tmptTypeOfInstrument ?? "") === "" || tmptReport.tmptTypeOfInstrument === "Electromagnetic Yoke"
          ? [["Yoke Lifting Capacity", tmptReport.tmptAcYokeLiftingCapacity] as [string, string | null]]
          : []),
        ["Pole Spacing", formatWithUnit(tmptReport.tmptAcYokePoleSpacing, "mm")],
        ["MPT Method", tmptReport.tmptMethod],
        ["Type of Current", tmptReport.tmptTypeOfCurrent],
        ["Contrast Medium", tmptReport.tmptContrastMedium],
        ["Method of Pre-cleaning", tmptReport.tmptMethodOfPreCleaning],
        ["Method of Applying White Contrast", tmptReport.tmptMethodOfApplyingWhiteContrast],
        ["Magnetic Medium", tmptReport.tmptMagneticMedium],
        ["Method of Applying Magnetic Medium", tmptReport.tmptMethodOfApplyingMagneticMedium],
        ["Development Time", formatWithUnit(tmptReport.tmptDevelopmentTime, "minutes")],
        ["Interpretation Time", formatWithUnit(tmptReport.tmptInterpretationTime, "minutes")],
        ["Lighting Equipment", tmptReport.tmptLightingEquipment],
        ["Post Cleaning", tmptReport.tmptPostCleaning],
      ];

      const procLabelW = (pageW - 2 * MARGIN) * 0.38;
      const procValueW = (pageW - 2 * MARGIN) - procLabelW;

      for (const [label, value] of procedureRows) {
        // Empty fields are omitted entirely — no "—" filler rows.
        if (!value || !String(value).trim()) continue;
        const m = kvRowMetrics(doc, label, String(value), procLabelW, procValueW);
        if (y + m.rowH > pageMaxY) { y = addNewPage(); }
        drawKvRow(doc, y, procLabelW, procValueW, m);
        y += m.rowH;
      }
      y += 8;
    }

    // ─── 2. CONSUMABLE DETAILS ───
    // 2 rows (White Contrast / Wet Magnetic Particle Ink / Suspension) ×
    // 3 columns (Consumable | Make | Product / Description). Lot Number and
    // Expiry Date were removed from the report (the DB keeps the legacy
    // columns for old records). Tank uses the tmpt* Make / Product columns.
    {
      const consUsable = pageW - 2 * MARGIN;
      const consColWidths = orientation === "landscape"
        ? [110, 160, Math.max(160, consUsable - 110 - 160)]
        : [90, 110, Math.max(120, consUsable - 90 - 110)];
      const consHeaders = ["Consumable", "Make", "Product / Description"];
      // Measure the REAL wrapped header height BEFORE the heading so the
      // heading + header + first row always travel together (no orphaned
      // headings at the bottom of a page).
      const realConsHeaderH = gridHeaderHeight(doc, consHeaders, consColWidths);
      if (y + 24 + realConsHeaderH + 22 > pageMaxY) { y = addNewPage(); }
      y += 4;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(tmptAccent);
      doc.text(`${tmptBranch.sub("Consumable Details")} Consumable Details`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      drawDptTableHeader(doc, consHeaders, consColWidths, y, pageW, TABLE_BODY_FONT, realConsHeaderH);
      y += realConsHeaderH;

      const consumableRows: Array<[string, string | null, string | null]> = [
        ["White Contrast", tmptReport.tmptWhiteContrastMake, tmptReport.tmptWhiteContrastProduct],
        ["Wet Magnetic Particle Ink / Suspension", tmptReport.tmptInkMake, tmptReport.tmptInkProduct],
      ];

      for (const row of consumableRows) {
        const cells = row.map((v, i) => (v && String(v).trim()) ? String(v).trim() : (i === 0 ? "" : "—"));
        const { linesPer, rowH: rh, lineH } = gridRowMetrics(doc, cells, consColWidths, [0], TABLE_BODY_FONT, 22);
        if (y + rh > pageMaxY) {
          addNewPage();
          drawDptTableHeader(doc, consHeaders, consColWidths, contentTopY, pageW, TABLE_BODY_FONT, realConsHeaderH);
          y = contentTopY + realConsHeaderH;
        }
        drawGridRow(doc, linesPer, consColWidths, y, rh, lineH, ["left", "left", "left"], [0]);
        y += rh;
      }
      y += 10;
    }

    // ─── 3. MAGNETIC PARTICLE TESTING DETAILS ───
    // Table: Sl. No | Part Details | ID | Weld Dimension | Size of
    // Indication Approx. (mm) | Observation & Result. Rows come from the
    // tank's own tmptRows JSON column.
    {
      let tmptObs: Array<Record<string, string>> = [];
      try {
        const parsed = JSON.parse(tmptReport.tmptRows ?? "[]");
        if (Array.isArray(parsed)) tmptObs = parsed;
      } catch {}
      const vRowH = 28;
      const vUsable = pageW - 2 * MARGIN;
      const vSlW = 36;
      const vPartW = orientation === "landscape" ? 150 : 110;
      const vIdW = orientation === "landscape" ? 70 : 55;
      const vDimW = orientation === "landscape" ? 100 : 80;
      const vJointW = orientation === "landscape" ? 58 : 50;
      const vSizeW = orientation === "landscape" ? 85 : 75;
      // Observation and Result are separate columns; Result is a narrow
      // dropdown column sized for the "Rejected" label at the body font.
      const vResW = orientation === "landscape" ? 66 : 58;
      // Observation takes the EXACT remainder so the column sum always
      // equals the usable page width — a floor here made the table wider
      // than the margins in portrait (header and body right borders
      // disagreed by ~5pt and the table crossed the right margin).
      const vObsW = vUsable - vSlW - vPartW - vIdW - vDimW - vJointW - vSizeW - vResW;
      const vColWidths = [vSlW, vPartW, vIdW, vDimW, vJointW, vSizeW, vObsW, vResW];
      const vHeaders = ["Sl.\nNo", "Part Details", "ID", "Weld\nDimension\n(mm)", "No. of\nJoints", "Size of Indication\nApprox. (mm)", "Observation", "Result"];

      // Measure the REAL wrapped header height BEFORE the heading so the
      // heading and its table always travel together (never an orphaned
      // heading at the bottom of a page).
      const realVHeaderH0 = gridHeaderHeight(doc, vHeaders, vColWidths);
      if (y + 24 + realVHeaderH0 + vRowH > pageMaxY) { y = addNewPage(); }
      y += 4;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(tmptAccent);
      doc.text(`${tmptBranch.sub("Magnetic Particle Testing Details")} Magnetic Particle Testing Details`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      drawDptTableHeader(doc, vHeaders, vColWidths, y, pageW, TABLE_BODY_FONT, realVHeaderH0);
      y += realVHeaderH0;

      for (let ri = 0; ri < tmptObs.length; ri++) {
        const obs = tmptObs[ri];
        const cells: string[] = [
          String(ri + 1),
          obs.partDetails ?? "—",
          obs.idNo ?? "—",
          stripMmSuffix(String(obs.weldDimension ?? "")) || "—",
          pdfDigitsOnly(String(obs.noOfJoints ?? "")) || "—",
          stripMmSuffix(String(obs.indicationSize ?? "")) || "—",
          obs.observationResult ?? "—",
          obs.result === "Accepted" || obs.result === "Rejected" ? obs.result : "—",
        ];
        const { linesPer, rowH: rh, lineH } = gridRowMetrics(doc, cells, vColWidths, [vColWidths.length - 1], TABLE_BODY_FONT, 26);
        const rowsAfter = tmptObs.length - ri - 1;
        const widowBreak = rowsAfter === 1 && y + 2 * rh > pageMaxY;
        if (y + rh > pageMaxY || widowBreak) {
          addNewPage();
          drawDptTableHeader(doc, vHeaders, vColWidths, contentTopY, pageW, TABLE_BODY_FONT, realVHeaderH0);
          y = contentTopY + realVHeaderH0;
        }
        const aligns: Array<"left" | "center"> = vHeaders.map((_, i) => (i === 0 || i === vHeaders.length - 1 ? "center" : "left"));
        const resStyle = obs.result === "Accepted"
          ? { bg: DPT_RESULT_ACCEPT_BG, fg: DPT_RESULT_ACCEPT_FG }
          : obs.result === "Rejected"
            ? { bg: DPT_RESULT_REJECT_BG, fg: DPT_RESULT_REJECT_FG }
            : undefined;
        const cellStyles = vHeaders.map((_, i) => (i === vHeaders.length - 1 ? resStyle : undefined));
        drawGridRow(doc, linesPer, vColWidths, y, rh, lineH, aligns, [], TABLE_BODY_FONT, cellStyles);
        y += rh;
      }

    }
  } else if (reportType === "TANK_WELD_SCAN") {
    // ─── TANK WELD SCAN REPORT BODY (Tank equipment — Storage Tank) ───
    // Completely separate from the Vessel Weld Scan branch above —
    // renders the same section ORDER but from the tank's own tws* fields:
    //   1. "Weld Scan Testing Parameters" — grouped two-column table
    //      (General Information / Equipment Details / Cable Details /
    //      Calibration Details / Other Testing Parameters).
    //   2. "Probe Details" — fixed 4-probe grid.
    //   3. "Weld Scan Testing Details" — Tank column set: Sl. No |
    //      Course / Plate | Weld Seam ID | Weld Dimension | Probe Angle |
    //      Probe Frequency | Observation & Result (twsDetailRows JSON).
    //   4. Photographs are handled by the shared photo-gallery section.
    startBodyOnFreshPage(200);

    const twsReport = report as any;
    const twsBranch = makeTocBranch("Weld Scan");
    currentTestBranch = twsBranch;
    const twsUsableW = pageW - 2 * MARGIN;
    const twsAccent = "#1f2937"; // dark neutral slate — unified light-blue theme

    // Helper: draw one two-column label/value row. Group header rows are
    // drawn as full-width tinted rows.
    const twsRowH = 18;
    const twsLabelW = twsUsableW * 0.38;
    const twsValueW = twsUsableW - twsLabelW;
    const drawTwsParamRow = (label: string, value: string | null | undefined, isDate = false) => {
      if (y + twsRowH > pageMaxY) { y = addNewPage(); }
      doc.rect(MARGIN, y, twsLabelW, twsRowH).fill("#f1f4f9");
      doc.rect(MARGIN + twsLabelW, y, twsValueW, twsRowH).fill("#ffffff");
      doc.rect(MARGIN, y, twsUsableW, twsRowH).stroke(TABLE_OUTER_BORDER);
      doc.moveTo(MARGIN + twsLabelW, y).lineTo(MARGIN + twsLabelW, y + twsRowH).stroke(TABLE_INNER_BORDER);
      let displayText = value && String(value).trim() ? String(value).trim() : "";
      if (isDate && displayText) {
        try { displayText = new Date(displayText).toISOString().slice(0, 10); } catch {}
      }
      // Paragraph-font cells that WRAP — long option names stay fully
      // visible across lines instead of being shrunk or truncated.
      const m = kvRowMetrics(doc, label, displayText, twsLabelW, twsValueW);
      if (y + m.rowH > pageMaxY) { y = addNewPage(); }
      drawKvRow(doc, y, twsLabelW, twsValueW, m);
      y += m.rowH;
    };

    // ─── 1. WELD SCAN TESTING PARAMETERS ───
    {
      if (y + 24 + twsRowH > pageMaxY) { y = addNewPage(); }
      y += 6;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(twsAccent);
      doc.text(`${twsBranch.sub("Weld Scan Testing Parameters")} Weld Scan Testing Parameters`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      drawTwsParamRow("Date of Examination", twsReport.twsDateOfExamination, true);
      drawTwsParamRow("Testing Standard", twsReport.twsTestingStandard);
      drawTwsParamRow("Acceptance Criteria", twsReport.twsAcceptanceCriteria);
      drawTwsParamRow("UT Procedure", twsReport.twsUtProcedure);

      drawTwsParamRow("Equipment Make", twsReport.twsEquipmentMake);
      drawTwsParamRow("Equipment Model", twsReport.twsEquipmentModel);
      drawTwsParamRow("Equipment Serial Number", twsReport.twsEquipmentSerialNo);
      drawTwsParamRow("Calibration Due Date", twsReport.twsCalibrationDueDate, true);

      drawTwsParamRow("Cable Length", formatWithUnit(twsReport.twsCableLength, "m"));
      drawTwsParamRow("Cable Type", twsReport.twsCableType);

      drawTwsParamRow("Calibration Block", twsReport.twsCalibrationBlock);
      drawTwsParamRow("Calibration Block Material / MOC", twsReport.twsCalibrationBlockMoc);
      drawTwsParamRow("Reference Reflector", twsReport.twsReferenceReflector);
      drawTwsParamRow("Reference Level", twsReport.twsReferenceLevel);

      drawTwsParamRow("Flaw Sizing Technique", twsReport.twsFlawSizingTechnique);
      drawTwsParamRow("Surface Temperature", formatWithUnit(twsReport.twsSurfaceTemperature, "°C"));
      drawTwsParamRow("Method", twsReport.twsTestingMethod);
      drawTwsParamRow("Couplant", twsReport.twsCouplant);
      drawTwsParamRow("Surface Preparation", twsReport.twsSurfacePreparation);
      drawTwsParamRow("Surface Finish", twsReport.twsSurfaceFinish);
      drawTwsParamRow("Extent of Scanning", twsReport.twsExtentOfScanning);
      y += 8;
    }

    // ─── 2. PROBE DETAILS (fixed 4-probe grid) ───
    {
      let twsProbes: Array<Record<string, string>> = [];
      try {
        const parsed = JSON.parse(twsReport.twsProbeDetails ?? "[]");
        if (Array.isArray(parsed)) twsProbes = parsed;
      } catch {}
      const pRowH = 22; // minimum-row estimate for the fit checks
      const pUsable = pageW - 2 * MARGIN;
      const pColWidths = orientation === "landscape"
        ? [170, 80, 130, 130, Math.max(120, pUsable - 170 - 80 - 130 - 130)]
        : [130, 65, 95, 95, Math.max(90, pUsable - 130 - 65 - 95 - 95)];
      const pHeaders = ["Probe", "Probe Angle", "Frequency", "Probe Size", "Serial Number"];
      const realPHeaderH = gridHeaderHeight(doc, pHeaders, pColWidths);

      if (y + 24 + realPHeaderH + pRowH > pageMaxY) { y = addNewPage(); }
      y += 4;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(twsAccent);
      doc.text(`${twsBranch.sub("Probe Details")} Probe Details`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      const drawTwsProbeHeader = (headerY: number) => {
        doc.rect(MARGIN, headerY, pUsable, realPHeaderH).fill(TABLE_HEADER_BG);
        doc.rect(MARGIN, headerY, pUsable, realPHeaderH).stroke(TABLE_OUTER_BORDER);
        let x = MARGIN;
        doc.font(TABLE_FONT_BOLD).fontSize(TABLE_BODY_FONT).fillColor(TABLE_HEADER_FG);
        for (let i = 0; i < pHeaders.length; i++) {
          if (i > 0) doc.moveTo(x, headerY).lineTo(x, headerY + realPHeaderH).stroke(TABLE_INNER_BORDER);
          const lines = wrapPdfCellLines(doc, pHeaders[i], Math.max(14, pColWidths[i] - 4), TABLE_FONT_BOLD, TABLE_BODY_FONT);
          let ly = headerY + (realPHeaderH - lines.length * TABLE_BODY_LINE_H) / 2 + 1;
          for (const ln of lines) {
            doc.text(ln, x + 2, ly, { width: Math.max(14, pColWidths[i] - 4), align: "center" });
            ly += TABLE_BODY_LINE_H;
          }
          x += pColWidths[i];
        }
        doc.fillColor("#000");
      };
      drawTwsProbeHeader(y);
      y += realPHeaderH;

      for (const probe of twsProbes) {
        const cells = [
          probe.probeType === "Longitudinal Wave" ? "Longitudinal Wave Probe" : "Shear Wave Probe",
          probe.probeAngle ?? "",
          formatWithUnit(probe.frequency ?? "", "MHz"),
          probe.probeSize ?? "",
          probe.serialNo ?? "",
        ];
        const { linesPer, rowH: rh, lineH } = gridRowMetrics(doc, cells, pColWidths, [0], TABLE_BODY_FONT, 22);
        if (y + rh > pageMaxY) {
          addNewPage();
          drawTwsProbeHeader(MARGIN);
          y = contentTopY + realPHeaderH;
        }
        const aligns: Array<"left" | "center"> = pHeaders.map((_, i) => (i === 0 ? "left" : "center"));
        drawGridRow(doc, linesPer, pColWidths, y, rh, lineH, aligns, [0]);
        y += rh;
      }
      y += 10;
    }

    // ─── 3. WELD SCAN TESTING DETAILS (Tank column set) ───
    {
      let twsObs: Array<Record<string, string>> = [];
      try {
        const parsed = JSON.parse(twsReport.twsDetailRows ?? "[]");
        if (Array.isArray(parsed)) twsObs = parsed;
      } catch {}
      const dRowH = 30; // minimum-row estimate for the fit checks
      const dUsable = pageW - 2 * MARGIN;
      const dSlW = 30;
      const dCompW = orientation === "landscape" ? 110 : 85;
      const dWeldW = orientation === "landscape" ? 130 : 100;
      const dDimW = orientation === "landscape" ? 110 : 85;
      const dAngleW = 55;
      const dFreqW = orientation === "landscape" ? 80 : 65;
      // Observation and Result are separate columns; Result is a narrow
      // dropdown column sized for the "Rejected" label at the body font.
      const dResW = orientation === "landscape" ? 66 : 58;
      const dObsW = Math.max(80, dUsable - dSlW - dCompW - dWeldW - dDimW - dAngleW - dFreqW - dResW);
      const dColWidths = [dSlW, dCompW, dWeldW, dDimW, dAngleW, dFreqW, dObsW, dResW];
      const dHeaders = ["Sl.\nNo", "Course / Plate", "Weld Seam ID", "Weld Dimension", "Probe\nAngle", "Probe Frequency", "Observation", "Result"];
      const realDHeaderH = gridHeaderHeight(doc, dHeaders, dColWidths);

      if (y + (twsObs.length > 0 ? 24 + realDHeaderH + dRowH : 56) > pageMaxY) { y = addNewPage(); }
      y += 4;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(twsAccent);
      doc.text(`${twsBranch.sub("Weld Scan Testing Details")} Weld Scan Testing Details`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      const drawTwsDetailsHeader = (headerY: number) => {
        doc.rect(MARGIN, headerY, dUsable, realDHeaderH).fill(TABLE_HEADER_BG);
        doc.rect(MARGIN, headerY, dUsable, realDHeaderH).stroke(TABLE_OUTER_BORDER);
        let x = MARGIN;
        doc.font(TABLE_FONT_BOLD).fontSize(TABLE_BODY_FONT).fillColor(TABLE_HEADER_FG);
        for (let i = 0; i < dHeaders.length; i++) {
          if (i > 0) doc.moveTo(x, headerY).lineTo(x, headerY + realDHeaderH).stroke(TABLE_INNER_BORDER);
          const lines = dHeaders[i].split("\n").flatMap((seg) => wrapPdfCellLines(doc, seg, Math.max(14, dColWidths[i] - 4), TABLE_FONT_BOLD, TABLE_BODY_FONT));
          let ly = headerY + (realDHeaderH - lines.length * TABLE_BODY_LINE_H) / 2 + 1;
          for (const ln of lines) {
            doc.text(ln, x + 2, ly, { width: Math.max(14, dColWidths[i] - 4), align: "center" });
            ly += TABLE_BODY_LINE_H;
          }
          x += dColWidths[i];
        }
        doc.fillColor("#000");
      };
      if (twsObs.length > 0) {
        drawTwsDetailsHeader(y);
        y += realDHeaderH;
      }

      for (let ri = 0; ri < twsObs.length; ri++) {
        const obs = twsObs[ri];
        const cells: string[] = [
          String(ri + 1),
          obs.component ?? "",
          obs.plateWeldId ?? "",
          obs.weldDimension ?? "",
          obs.probeAngle ?? "",
          formatWithUnit(obs.probeFrequency ?? "", "MHz"),
          obs.observationResult ?? "",
          obs.result === "Accepted" || obs.result === "Rejected" ? obs.result : "—",
        ];
        const { linesPer, rowH: rh, lineH } = gridRowMetrics(doc, cells, dColWidths, [0, dColWidths.length - 1], TABLE_BODY_FONT, 26);
        // Widow rule: a continuation page never holds a single data row.
        const rowsAfter = twsObs.length - ri - 1;
        const widowBreak = rowsAfter === 1 && y + 2 * rh > pageMaxY;
        if (y + rh > pageMaxY || widowBreak) {
          addNewPage();
          drawTwsDetailsHeader(MARGIN);
          y = contentTopY + realDHeaderH;
        }
        const aligns: Array<"left" | "center"> = dHeaders.map((_, i) => (i === 0 || i === dHeaders.length - 1 ? "center" : "left"));
        const resStyle = obs.result === "Accepted"
          ? { bg: DPT_RESULT_ACCEPT_BG, fg: DPT_RESULT_ACCEPT_FG }
          : obs.result === "Rejected"
            ? { bg: DPT_RESULT_REJECT_BG, fg: DPT_RESULT_REJECT_FG }
            : undefined;
        const cellStyles = dHeaders.map((_, i) => (i === dHeaders.length - 1 ? resStyle : undefined));
        drawGridRow(doc, linesPer, dColWidths, y, rh, lineH, aligns, [0], TABLE_BODY_FONT, cellStyles);
        y += rh;
      }
      y += 6;
    }
  } else if (reportType === "TANK_UTM") {
    // ─── TANK UT THICKNESS MEASUREMENT REPORT BODY (Tank equipment —
    // Storage Tank) ─── Completely separate from the Vessel UT Thickness
    // Measurement branch above — renders the same section ORDER but from
    // the tank's own tutm* fields:
    //   1. "UT Thickness Measurement Parameters" — grouped two-column
    //      table (General Information / Equipment Details / Cable &
    //      Crystal Details / Calibration Details / Other Testing
    //      Parameters).
    //   3. "Probe Details — Longitudinal Wave (0°)" — repeatable probe
    //      grid (Frequency / Size / S.No. per row).
    //   4. "UT Thickness Measurement Readings" — course/plate clock-
    //      position table (12 / 3 / 6 / 9 o'clock readings + auto-
    //      calculated Minimum Measured Thickness, recomputed from the
    //      stored readings).
    //   5. Photographs are handled by the shared photo-gallery section.
    startBodyOnFreshPage(240);

    const tutmReport = report as any;
    const tutmBranch = makeTocBranch("UT Thickness Measurement");
    currentTestBranch = tutmBranch;
    const tutmUsableW = pageW - 2 * MARGIN;
    const tutmAccent = "#1f2937"; // dark neutral slate — unified light-blue theme
    // Wall Loss (%) column appears only when the "Include in Final
    // Report" checkbox is enabled (default: included, same as Vessel UT).
    const tutmShowWallLoss = (tutmReport as { tutmWallLossInReport?: boolean }).tutmWallLossInReport !== false;

    const tutmRowH = 18;
    const tutmLabelW = tutmUsableW * 0.38;
    const tutmValueW = tutmUsableW - tutmLabelW;
    const drawTutmParamRow = (label: string, value: string | null | undefined, isDate = false) => {
      if (y + tutmRowH > pageMaxY) { y = addNewPage(); }
      doc.rect(MARGIN, y, tutmLabelW, tutmRowH).fill("#f1f4f9");
      doc.rect(MARGIN + tutmLabelW, y, tutmValueW, tutmRowH).fill("#ffffff");
      doc.rect(MARGIN, y, tutmUsableW, tutmRowH).stroke(TABLE_OUTER_BORDER);
      doc.moveTo(MARGIN + tutmLabelW, y).lineTo(MARGIN + tutmLabelW, y + tutmRowH).stroke(TABLE_INNER_BORDER);
      let displayText = value && String(value).trim() ? String(value).trim() : "";
      if (isDate && displayText) {
        try { displayText = new Date(displayText).toISOString().slice(0, 10); } catch {}
      }
      const m = kvRowMetrics(doc, label, displayText, tutmLabelW, tutmValueW);
      if (y + m.rowH > pageMaxY) { y = addNewPage(); }
      drawKvRow(doc, y, tutmLabelW, tutmValueW, m);
      y += m.rowH;
    };

    // ─── 1. EQUIPMENT TYPE / INSPECTION LINE ── REMOVED
    // The client asked for the "Equipment Type: Tank / Inspection: UT
    // Thickness Measurement" block to be removed from the report entirely
    // (the page header already carries the equipment heading and title).

    // ─── 2. UT THICKNESS MEASUREMENT PARAMETERS ───
    {
      if (y + 24 + tutmRowH > pageMaxY) { y = addNewPage(); }
      y += 6;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(tutmAccent);
      doc.text(`${tutmBranch.sub("UT Thickness Measurement Parameters")} UT Thickness Measurement Parameters`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      drawTutmParamRow("Date of Examination", tutmReport.tutmDateOfExamination, true);
      drawTutmParamRow("Testing Standard", tutmReport.tutmTestingStandard);
      drawTutmParamRow("Acceptance Criteria", tutmReport.tutmAcceptanceCriteria);
      drawTutmParamRow("UT Procedure", tutmReport.tutmUtProcedure);

      drawTutmParamRow("Equipment Make", tutmReport.tutmEquipmentMake);
      drawTutmParamRow("Equipment Model", tutmReport.tutmEquipmentModel);
      drawTutmParamRow("Equipment Serial Number", tutmReport.tutmEquipmentSerialNo);
      drawTutmParamRow("Calibration Due Date", tutmReport.tutmCalibrationDueDate, true);

      drawTutmParamRow("Cable Length and Type", tutmReport.tutmCableLengthAndType);
      drawTutmParamRow("Type of Crystal", tutmReport.tutmTypeOfCrystal);

      drawTutmParamRow("Calibration Block Dimension / MOC", tutmReport.tutmCalibrationBlock);

      drawTutmParamRow("Surface Temperature", formatWithUnit(tutmReport.tutmSurfaceTemperature, "°C"));
      drawTutmParamRow("Method", tutmReport.tutmMethod);
      drawTutmParamRow("Couplant", tutmReport.tutmCouplant);
      drawTutmParamRow("Surface Preparation", tutmReport.tutmSurfacePreparation);
      drawTutmParamRow("Surface Finish", tutmReport.tutmSurfaceFinish);
      y += 8;
    }

    // ─── 3. PROBE DETAILS (repeatable Longitudinal Wave 0° grid) ───
    {
      let tutmProbes: Array<Record<string, unknown>> = [];
      try {
        const parsed = JSON.parse(tutmReport.tutmLwProbeRows ?? "[]");
        if (Array.isArray(parsed) && parsed.length > 0) tutmProbes = parsed;
      } catch {}
      const pRowH = 22; // minimum-row estimate for the fit checks
      const pUsable = tutmUsableW;
      const pColWidths = orientation === "landscape"
        ? [170, 80, 130, 120, Math.max(120, pUsable - 170 - 80 - 130 - 120)]
        : [120, 55, 90, 85, Math.max(85, pUsable - 120 - 55 - 90 - 85)];
      const pHeaders = ["Probe", "Probe Angle", "Frequency", "Size", "S.No."];
      const realPHeaderH = gridHeaderHeight(doc, pHeaders, pColWidths);

      if (y + 24 + realPHeaderH + pRowH > pageMaxY) { y = addNewPage(); }
      y += 4;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(tutmAccent);
      doc.text(`${tutmBranch.sub("Probe Details — Longitudinal Wave (0°)")} Probe Details — Longitudinal Wave (0°)`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;

      const drawTutmProbeHeader = (headerY: number) => {
        doc.rect(MARGIN, headerY, pUsable, realPHeaderH).fill(TABLE_HEADER_BG);
        doc.rect(MARGIN, headerY, pUsable, realPHeaderH).stroke(TABLE_OUTER_BORDER);
        let x = MARGIN;
        doc.font(TABLE_FONT_BOLD).fontSize(TABLE_BODY_FONT).fillColor(TABLE_HEADER_FG);
        for (let i = 0; i < pHeaders.length; i++) {
          if (i > 0) doc.moveTo(x, headerY).lineTo(x, headerY + realPHeaderH).stroke(TABLE_INNER_BORDER);
          const lines = wrapPdfCellLines(doc, pHeaders[i], Math.max(14, pColWidths[i] - 4), TABLE_FONT_BOLD, TABLE_BODY_FONT);
          let ly = headerY + (realPHeaderH - lines.length * TABLE_BODY_LINE_H) / 2 + 1;
          for (const ln of lines) {
            doc.text(ln, x + 2, ly, { width: Math.max(14, pColWidths[i] - 4), align: "center" });
            ly += TABLE_BODY_LINE_H;
          }
          x += pColWidths[i];
        }
        doc.fillColor("#000");
      };
      drawTutmProbeHeader(y);
      y += realPHeaderH;

      for (const probe of tutmProbes) {
        const cells = [
          "Longitudinal Wave Probe",
          "0°",
          String(probe.frequency ?? ""),
          formatWithUnit(String(probe.probeSize ?? ""), "mm Ø"),
          String(probe.serialNo ?? ""),
        ];
        const { linesPer, rowH: rh, lineH } = gridRowMetrics(doc, cells, pColWidths, [0], TABLE_BODY_FONT, 22);
        if (y + rh > pageMaxY) {
          addNewPage();
          drawTutmProbeHeader(MARGIN);
          y = contentTopY + realPHeaderH;
        }
        const aligns: Array<"left" | "center"> = pHeaders.map((_, i) => (i === 0 ? "left" : "center"));
        drawGridRow(doc, linesPer, pColWidths, y, rh, lineH, aligns, [0]);
        y += rh;
      }
      y += 10;
    }

    // ─── 4. UT THICKNESS MEASUREMENT READINGS (course/plate clock
    //     positions) ───
    // NOTE: the section heading is drawn further down, together with its
    // "Component Measurements" sub-heading and the table header — they
    // form ONE block (a heading must never be orphaned at the bottom of a
    // page while its table starts on the next one).
    {
      let tutmRows: Array<Record<string, unknown>> = [];
      try {
        const parsed = JSON.parse(tutmReport.tutmPlateRows ?? "[]");
        if (Array.isArray(parsed)) tutmRows = parsed;
      } catch {}

      // Generic spot-value renderer: paragraph-font cells that WRAP (never
      // truncate) and stay vertically centred in the row.
      const drawTutmCell = (
        text: string,
        x: number,
        rowY: number,
        w: number,
        rowH: number,
        align: "left" | "center" = "center",
        bold = false,
        fontSize = UTM_READINGS_FONT,
        noWrap = false,
      ) => {
        // Component ID mode: ONE unbroken line (see drawUtmCell).
        if (noWrap) {
          const raw = String(text ?? "").trim() || "—";
          const avail = Math.max(14, w - 6);
          doc.font(bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR).fontSize(fontSize).fillColor("#000");
          const tw = doc.widthOfString(raw);
          doc.fontSize(tw > avail ? Math.max(4, fontSize * (avail / tw)) : fontSize);
          doc.text(raw, x + 3, rowY + (rowH - UTM_READINGS_LINE_H) / 2 + 1, { width: avail, align });
          doc.fillColor("#000");
          return;
        }
        const lines = wrapPdfCellLines(doc, String(text ?? "").trim() || "—", Math.max(14, w - 6), bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR, fontSize);
        doc.font(bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR).fontSize(fontSize).fillColor("#000");
        let ly = rowY + (rowH - lines.length * UTM_READINGS_LINE_H) / 2 + 1;
        for (const ln of lines) {
          doc.text(ln, x + 3, ly, { width: Math.max(14, w - 6), align });
          ly += UTM_READINGS_LINE_H;
        }
        doc.fillColor("#000");
      };

      const tInfoW = orientation === "landscape"
        ? { moc: 62, comp: 80, id: 66, size: 50, sched: 44, nom: 46, min: 48, wl: 40 }
        : { moc: 46, comp: 58, id: 64, size: 44, sched: 38, nom: 34, min: 38, wl: 34 };
      const tInfoSum = tInfoW.moc + tInfoW.comp + tInfoW.id + tInfoW.size + tInfoW.sched
        + tInfoW.nom + tInfoW.min + (tutmShowWallLoss ? tInfoW.wl : 0);
      const tClockW = Math.max(34, (tutmUsableW - tInfoSum) / 4);
      const tClockKeys = ["c12", "c3", "c6", "c9"] as const;
      const tMinRowH = 22;
      const tPad = 5;
      // Extra vertical gap between readings inside a clock cell — the
      // separator line is drawn in the middle of this gap.
      const tSepGap = 6;
      const tCellText = (v: unknown): string => String(v ?? "").trim();

      // Same column set as the Vessel UT horizontal table (MOC |
      // Comp. Type | Comp. ID | Pipe Size | Sch. | Nom. THK. |
      // clock readings under one "Readings (mm)" band |
      // Min. THK. | Wall Loss). All four clock readings share one merged
      // group band above the individual labels.
      const T_CLOCK_IDX = [6, 7, 8, 9]; // positions in tHeadDefs below
      const tHeadDefs: Array<[string, number]> = [
        ["MOC", tInfoW.moc],
        ["Comp.\nType", tInfoW.comp],
        ["Comp.\nID", tInfoW.id],
        ["Pipe\nSize", tInfoW.size],
        ["Sch.", tInfoW.sched],
        ["Nom.\nTHK.", tInfoW.nom],
        ["12\nO'clock", tClockW],
        ["3\nO'clock", tClockW],
        ["6\nO'clock", tClockW],
        ["9\nO'clock", tClockW],
        ["Min.\nTHK.", tInfoW.min],
      ];
      if (tutmShowWallLoss) tHeadDefs.push(["Wall\nLoss", tInfoW.wl]);
      // Main header height grows with the wrapped 12pt headings; the group
      // band height adapts to the wrapped band label.
      const tMainH = Math.max(26, Math.max(...tHeadDefs.map(([t, w]) =>
        wrapPdfCellLines(doc, t, Math.max(14, w - 4), TABLE_FONT_BOLD, UTM_READINGS_FONT).length)) * UTM_READINGS_LINE_H + 10);
      const tBandW = tClockW * 4;
      const tGroupH = wrapPdfCellLines(doc, "Readings (mm)", Math.max(14, tBandW - 6), TABLE_FONT_BOLD, UTM_READINGS_FONT).length
        * UTM_READINGS_LINE_H + HEADER_GROUP_BAND_PAD;
      const tHeaderH = tMainH + tGroupH;

      const drawTutmRowsHeader = (headerY: number) => {
        doc.rect(MARGIN, headerY, tutmUsableW, tHeaderH).fill(TABLE_HEADER_BG);
        doc.rect(MARGIN, headerY, tutmUsableW, tHeaderH).stroke(TABLE_OUTER_BORDER);
        // Merged group band across the four clock-reading columns.
        const bandX = MARGIN + tHeadDefs.slice(0, T_CLOCK_IDX[0]).reduce((s, [, w]) => s + w, 0);
        const bandW = T_CLOCK_IDX.reduce((s, i) => s + tHeadDefs[i][1], 0);
        doc.font(TABLE_FONT_BOLD).fontSize(UTM_READINGS_FONT).fillColor(TABLE_HEADER_FG);
        doc.text("Readings (mm)", bandX + 2, headerY + (tGroupH - UTM_READINGS_LINE_H) / 2 + 1,
          { width: Math.max(14, bandW - 4), align: "center", lineGap: 0 });
        // Divider between the group band and the individual clock labels —
        // full width of the grouped columns (same as the vessel UT header).
        doc.moveTo(bandX, headerY + tGroupH).lineTo(bandX + bandW, headerY + tGroupH)
          .stroke(TABLE_INNER_BORDER);
        let x = MARGIN;
        for (let i = 0; i < tHeadDefs.length; i++) {
          const [label, w] = tHeadDefs[i];
          const isClock = T_CLOCK_IDX.includes(i);
          // Separators between grouped columns start below the band, so the
          // band reads as one merged heading cell.
          if (i > 0) {
            const prevClock = T_CLOCK_IDX.includes(i - 1);
            const sepTop = isClock && prevClock ? headerY + tGroupH : headerY;
            doc.moveTo(x, sepTop).lineTo(x, headerY + tHeaderH).stroke(TABLE_INNER_BORDER);
          }
          const labelY = headerY + (isClock ? tGroupH : 0);
          const labelH = isClock ? tMainH : tHeaderH;
          const lines = wrapPdfCellLines(doc, label, Math.max(14, w - 4), TABLE_FONT_BOLD, UTM_READINGS_FONT);
          let ly = labelY + (labelH - lines.length * UTM_READINGS_LINE_H) / 2 + 1;
          for (const ln of lines) {
            doc.text(ln, x + 2, ly, { width: Math.max(14, w - 4), align: "center", lineGap: 0 });
            ly += UTM_READINGS_LINE_H;
          }
          x += w;
        }
        doc.fillColor("#000");
      };

      // Section heading + sub-heading + table header + first row move
      // TOGETHER: guard the whole block BEFORE drawing the heading so the
      // heading can never sit alone at the bottom of a page.
      // 96 = gap 4 + main heading advance 30 (14 pt heading + the standard
      // ≈13 pt clear space) + sub-heading advance 28 (12 pt + the same
      // clear space), all consumed before the table header is drawn.
      if (y + 96 + (tutmRows.length > 0 ? tHeaderH + tMinRowH : 56) > pageMaxY) { y = addNewPage(); }
      y += 4;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(tutmAccent);
      doc.text(`${tutmBranch.sub("UT Thickness Measurement Readings")} UT Thickness Measurement Readings`, MARGIN, y);
      doc.fillColor("#000");
      y += HEADING_TO_TABLE_TOP;
      doc.font(TABLE_FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor(tutmAccent);
      doc.text("Component Measurements", MARGIN, y);
      doc.fillColor("#000");
      y += SUBHEADING_TO_TABLE_TOP;
      if (tutmRows.length > 0) {
        drawTutmRowsHeader(y);
        y += tHeaderH;
      }

      for (const row of tutmRows) {
        // Readings per clock position — every entered reading, blank
        // slots excluded (never rendered).
        const spotGroups = tClockKeys.map((k) => {
          const v = row[k];
          const arr = Array.isArray(v) ? (v as Array<unknown>).map((s) => tCellText(s)) : [];
          return arr;
        });
        const cells = spotGroups.map((g) => g.filter((s) => s !== ""));
        // Wrapped line counts at the paragraph font — the info cells AND
        // every reading line participate in the row height.
        const infoDefs: Array<[string, number]> = [
          [tCellText(row.moc) || "—", tInfoW.moc],
          [tCellText(row.componentType) || "—", tInfoW.comp],
          [tCellText(row.componentId) || "—", tInfoW.id],
          [pipeSizeLabel(tCellText(row.size)) || "—", tInfoW.size],
          [tCellText(row.schedule) || "—", tInfoW.sched],
          [utmFormatMm(tCellText(row.nominalThickness)) || "—", tInfoW.nom],
        ];
        // The Component ID (infoDefs[2]) always renders as ONE line —
        // count it as a single line for the row height.
        const infoLines = Math.max(1, ...infoDefs.map(([t, w], i) =>
          i === 2 ? 1 : wrapPdfCellLines(doc, t, Math.max(14, w - 6), TABLE_FONT_REGULAR, UTM_READINGS_FONT).length));
        const clockRowH = cells.map((g) => {
          const ln = g.reduce((n, line) => n + wrapPdfCellLines(doc, line, Math.max(14, tClockW - 6), TABLE_FONT_REGULAR, UTM_READINGS_FONT).length, 0);
          return ln * UTM_READINGS_LINE_H + Math.max(0, g.length - 1) * tSepGap;
        });
        const rowH = Math.max(tMinRowH, tPad * 2 + Math.max(infoLines * UTM_READINGS_LINE_H, ...clockRowH));
        if (y + rowH > pageMaxY || (tutmRows.length - tutmRows.indexOf(row) - 1 === 1 && y + 2 * rowH > pageMaxY)) {
          // Widow rule: never leave a single data row on a continuation page.
          // Continuation pages: the repeated table header starts BELOW the
          // page header band (logo | company | title), never on top of it —
          // addNewPage() returns the content top (drawPageHeader result),
          // and the header is drawn there. First data row follows below
          // the complete table header.
          y = addNewPage();
          drawTutmRowsHeader(y);
          y += tHeaderH;
        }
        doc.rect(MARGIN, y, tutmUsableW, rowH).stroke(TABLE_OUTER_BORDER);
        const infoCells: Array<[string, number, "left" | "center", boolean, boolean]> = [
          [tCellText(row.moc), tInfoW.moc, "left", false, false],
          [tCellText(row.componentType), tInfoW.comp, "left", false, false],
          // Component ID: ONE unbroken line — never split across lines.
          [tCellText(row.componentId), tInfoW.id, "left", false, true],
          [pipeSizeLabel(tCellText(row.size)), tInfoW.size, "left", false, false],
          [tCellText(row.schedule), tInfoW.sched, "left", false, false],
          [utmFormatMm(tCellText(row.nominalThickness)), tInfoW.nom, "center", false, false],
        ];
        let cx = MARGIN;
        for (const [text, w, align, bold, noWrap] of infoCells) {
          doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke(TABLE_INNER_BORDER);
          drawTutmCell(text, cx, y, w, rowH, align, bold, UTM_READINGS_FONT, noWrap);
          cx += w;
        }
        for (const lines of cells) {
          doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke(TABLE_INNER_BORDER);
          if (lines.length === 0) {
            drawTutmCell("—", cx, y, tClockW, rowH, "center", false);
          } else {
            // One reading per visual row (wrapped), vertically centred in
            // the cell, with a subtle separator line between consecutive
            // readings so individual values are easy to distinguish.
            doc.font(TABLE_FONT_REGULAR).fontSize(UTM_READINGS_FONT).fillColor("#000");
            const groups = lines.map((line) => wrapPdfCellLines(doc, line, Math.max(14, tClockW - 6), TABLE_FONT_REGULAR, UTM_READINGS_FONT));
            const blockH = groups.reduce((n, g) => n + g.length * UTM_READINGS_LINE_H, 0)
              + Math.max(0, groups.length - 1) * tSepGap;
            let ly = y + Math.max(2, (rowH - blockH) / 2);
            groups.forEach((g, gi) => {
              if (gi > 0) {
                const sepY = ly - tSepGap / 2;
                doc.save().moveTo(cx + 3, sepY).lineTo(cx + tClockW - 3, sepY)
                  .lineWidth(0.5).strokeColor("#d4d4d8").stroke().restore();
              }
              for (const disp of g) {
                doc.text(disp, cx + 3, ly, { width: Math.max(14, tClockW - 6), align: "center" });
                ly += UTM_READINGS_LINE_H;
              }
              if (gi < groups.length - 1) ly += tSepGap;
            });
            doc.fillColor("#000");
          }
          cx += tClockW;
        }
        doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke(TABLE_INNER_BORDER);
        const minVal = vutmMinOfSpots(spotGroups[0], spotGroups[1], spotGroups[2], spotGroups[3]);
        drawTutmCell(minVal || "—", cx, y, tInfoW.min, rowH, "center", true);
        if (tutmShowWallLoss) {
          cx += tInfoW.min;
          doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke(TABLE_INNER_BORDER);
          drawTutmCell(
            vutmWallLossDisplay(vutmWallLossPct(String(row.nominalThickness ?? ""), minVal)),
            cx, y, tInfoW.wl, rowH, "center", true,
          );
        }
        doc.fillColor("#000");
        y += rowH;
      }
      y += 8;
    }
  } else if (reportType === "VESSEL_COMBINED") {
    // ─── COMBINED NDT REPORT BODY (Vessel) ───
    // ONE report composing the four existing Vessel sections in the
    // exact client-specified order. Every section is the untouched
    // Vessel implementation (the functions above); each method's image
    // section is drawn directly after its testing-details table:
    //   1. UT Table → UTMS
    //   2. Weld Scan Table → Weld Scan MS
    //   3. MPT Table → MPT MS
    //   4. DPT Table → DPT Photograph
    // Photos are grouped per method by their category tags
    // (UT / WELD_SCAN / MPT / DPT); unclassified legacy photos would
    // appear in the last gallery so nothing is ever dropped.
    const utGalleryPhotos = allPhotos.filter((p) => p.category === "UT");
    const wsGalleryPhotos = allPhotos.filter((p) => p.category === "WELD_SCAN");
    const mptGalleryPhotos = allPhotos.filter((p) => p.category === "MPT");
    const dptGalleryPhotos = allPhotos.filter(
      (p) => p.category === "DPT" || p.category === "INSPECTION",
    );
    await renderVesselUtmBody();
    await renderPhotosGallery(utGalleryPhotos, "UTMS", false);
    await renderVesselWeldScanBody();
    await renderPhotosGallery(wsGalleryPhotos, "Weld Scan MS", false);
    await renderVesselMptBody();
    await renderPhotosGallery(mptGalleryPhotos, "MPT MS", true);
    await renderVesselDptBody();
    await renderPhotosGallery(dptGalleryPhotos, "DPT Photograph", true);
  } else if (reportType === "RLE") {
    // ─── RLE (REMAINING LIFE EVALUATION) BODY ───
    // ONE report composing FIVE sections in the exact client-specified
    // order. Sections 1-4 are the UNTOUCHED Vessel renderers (the same
    // functions the Combined NDT report calls); section 5 reuses the
    // Hardness Testing module's tables. Each method's photographs are
    // drawn directly after its tables, grouped by their category tags
    // (UT / WELD_SCAN / MPT / DPT / HARDNESS); unclassified legacy photos
    // appear in the DPT gallery so nothing is ever dropped.
    //   1. Site Observation (External + Internal Inspection + photographs)
    //   2. UT Thickness (table + photographs)
    //   3. Weld Scan (table + photographs)
    //   4. MPT (table + photographs)
    //   5. DPT (table + photographs)
    //   6. Hardness Testing (parameters + details + photographs)
    const siteExtPhotos = allPhotos.filter((p) => p.category === "SITE_EXT");
    const siteIntPhotos = allPhotos.filter((p) => p.category === "SITE_INT");
    const utGalleryPhotos = allPhotos.filter((p) => p.category === "UT");
    const wsGalleryPhotos = allPhotos.filter((p) => p.category === "WELD_SCAN");
    const mptGalleryPhotos = allPhotos.filter((p) => p.category === "MPT");
    const dptGalleryPhotos = allPhotos.filter(
      (p) => p.category === "DPT" || p.category === "INSPECTION",
    );
    const hardGalleryPhotos = allPhotos.filter((p) => p.category === "HARDNESS");

    // ─── SITE OBSERVATION (the new main section BEFORE UT Thickness) ───
    // One "Site Observation" main heading containing ALL FIVE subsections
    // in the required order: 1) External Inspection (intentionally EMPTY
    // table — no columns, labels or values yet), 2) External Inspection
    // Photographs (inline gallery, aspect ratio preserved, editable
    // captions, automatic Figure numbering), 3) Internal Inspection
    // Description (prints the stored free text; blank when none entered),
    // 4) Internal Inspection (its own distinct subsection) and 5) Internal
    // Inspection Photographs. The UT Thickness body that follows and every
    // subsequent section are UNTOUCHED. Numbering uses the same ToC branch
    // convention as the other RLE sections, so headings stay sequential.
    const renderRleSiteObservationBody = async () => {
      startBodyOnFreshPage(160);
      // 3.6 SITE OBSERVATION — a SUBSECTION of "3. Remnant Life
      // Calculation" (client-required order). Its inspection-method
      // children (API Visual Inspection, UT, Weld Scan, MPT, DPT,
      // Hardness Testing) allocate their third-level numbers from
      // rleSiteSubNum in print order.
      rleSiteSubNum = rleRemnantBranch ? rleRemnantBranch.sub("Site Observation") : "";
      const siteUsableW = pageW - 2 * MARGIN;

      // The stored Internal Inspection Description JSON blob
      // ({internalDescription}) — missing / malformed → blank, never a crash.
      let siteInternalDescription = "";
      try {
        const rawJson = (report as any).rleSiteObservation;
        if (typeof rawJson === "string" && rawJson.trim() !== "") {
          const raw = JSON.parse(rawJson);
          siteInternalDescription = String(raw?.internalDescription ?? "");
        }
      } catch { /* malformed JSON → blank description */ }

      // Main heading — same style as the other RLE section headings
      // (bold, sub-heading size, numbered via the ToC branch, measured
      // height so the content below can never overlap).
      const siteMainHeading = `${rleSiteSubNum} Site Observation`;
      if (y + 26 > pageMaxY) y = addNewPage();
      y += 6;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
      const siteMainH = doc.heightOfString(siteMainHeading, { width: siteUsableW });
      doc.text(siteMainHeading, MARGIN, y, { width: siteUsableW });
      y += siteMainH + 13;

      // 3.6.1 API VISUAL INSPECTION — groups the four existing subheadings
      // (names preserved: "Internal Inspection Description" is renamed to
      // "Internal Inspection" and the old bare "Internal Inspection"
      // duplicate section is removed, per the client's corrections).
      const apiVisualNum = rleSiteSubNum ? tocSubSubEntry(rleSiteSubNum, "API Visual Inspection") : "";
      let apiChild = 0;
      const apiBranch: TocBranchLike = {
        main: () => apiVisualNum,
        sub: (): string => `${apiVisualNum}.${++apiChild}`,
      };
      currentTestBranch = apiBranch;
      // ─── 3.6.1.1 EXTERNAL INSPECTION — intentionally EMPTY table ───
      // A blank bordered table area with NO columns, NO labels and NO
      // values — kept empty, ready for future updates.
      const extSub = `${apiBranch.sub("External Inspection")} External Inspection`;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
      y += 4;
      const extSubH = doc.heightOfString(extSub, { width: siteUsableW });
      if (y + extSubH + 100 > pageMaxY) y = addNewPage();
      doc.text(extSub, MARGIN, y, { width: siteUsableW });
      y += extSubH + 8;
      const siteEmptyTableH = 100;
      doc.save();
      doc.lineWidth(0.75).rect(MARGIN, y, siteUsableW, siteEmptyTableH).stroke();
      doc.restore();
      y += siteEmptyTableH + 14;

      // ─── N.2 EXTERNAL INSPECTION PHOTOGRAPHS ───
      // The shared gallery (fresh page, 2×3 grid, original aspect ratio,
      // caption strips with automatic Figure numbering). Empty → renders
      // nothing (no heading, no numbering consumed).
      await renderPhotosGallery(siteExtPhotos, "External Inspection Photographs", true);

      // ─── 3.6.1.3 INTERNAL INSPECTION (renamed from "Internal Inspection
      //     Description"; the old bare "Internal Inspection" duplicate
      //     section was REMOVED — its number is never consumed) ───
      const intSub = `${apiBranch.sub("Internal Inspection")} Internal Inspection`;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
      y += 6;
      const intSubH = doc.heightOfString(intSub, { width: siteUsableW });
      if (y + intSubH > pageMaxY) y = addNewPage();
      doc.text(intSub, MARGIN, y, { width: siteUsableW });
      y += intSubH + 8;
      if (siteInternalDescription.trim() !== "") {
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
        const descH = doc.heightOfString(siteInternalDescription, { width: siteUsableW });
        if (y + descH > pageMaxY) y = addNewPage();
        doc.text(siteInternalDescription, MARGIN, y, { width: siteUsableW });
        y += descH + 10;
      }

      // ─── N.5 INTERNAL INSPECTION PHOTOGRAPHS ───
      await renderPhotosGallery(siteIntPhotos, "Internal Inspection Photographs", true);
    };

    // ─── INSPECTION DETAILS FINDINGS (client-specified chapter 3) ───
    // 3.1 Result and Conclusion + 3.2 Observation and Summary are the
    // editable rich-text sections; the old 2.3 Remnant Life Summary bare
    // heading was removed (client retains ONLY 3.1 and 3.2 — no
    // placeholder headings). The chapter ALWAYS prints and starts on
    // its own fresh page. "Inspection Details" is reserved as main
    // section 2 (no drawn parent heading — TOC group only) and the two
    // findings headings register as literal "3.1 / 3.2" main-style
    // entries — every later branch (Site Observation, UT, …) numbers on
    // from 4.
    const rleResultsBlob = (() => {
      try {
        const rawJson = (report as any).rleSiteObservation;
        if (typeof rawJson === "string" && rawJson.trim() !== "") {
          const raw = JSON.parse(rawJson);
          return {
            result: String(raw?.resultConclusion ?? ""),
            obs: String(raw?.observationSummary ?? ""),
          };
        }
      } catch { /* malformed blob → blank sections */ }
      return { result: "", obs: "" };
    })();

    const renderRleResultsBody = async () => {
      startBodyOnFreshPage(160);
      // RLA (client correction): "General Information" and "Inspection
      // Details" no longer appear in the Table of Contents — the numbering
      // STARTS at the findings: "1 Result and Conclusion" and
      // "2 Observation and Summary" are MAIN sections (registered by
      // drawResultHeading at the exact page each heading is drawn), and
      // every later branch (Site Observation, UT, …) numbers on from 3.
      const rleRichLineH = FONT_SIZE_BODY * 1.28;
      const resultsUsableW = pageW - 2 * MARGIN;
      const drawResultHeading = (num: string, title: string) => {
        const text = `${num} ${title}`;
        collected.push({ num, title, page: pageNo, level: 1 });
        if (y + 26 > pageMaxY) y = addNewPage();
        y += 6;
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_MAIN).fillColor("#000");
        const h = doc.heightOfString(text, { width: resultsUsableW });
        doc.text(text, MARGIN, y, { width: resultsUsableW });
        y += h + 10;
        doc.fillColor("#000");
      };
      const drawRichFlow = (value: string) => {
        const segsRaw = parseRt1(value);
        const segs = segsRaw ? sanitizeRt1Segs(segsRaw) : null;
        if (!segs || !segs.length) return;
        const bodyH = richBlockHeight(doc, resultsUsableW, segs, FONT_SIZE_BODY, rleRichLineH);
        if (y + bodyH > pageMaxY) y = addNewPage();
        const drawn = drawRichBlock(doc, MARGIN, y, resultsUsableW, segs, FONT_SIZE_BODY, {
          lineH: rleRichLineH,
          maxY: pageMaxY,
          onPageBreak: () => addNewPage(),
          justify: true,
        });
        y = drawn.y + 8;
        doc.fillColor("#000");
      };
      const chR = ++tocMainCount; // main section 1 — Result and Conclusion
      drawResultHeading(String(chR), "Result and Conclusion");
      drawRichFlow(rleResultsBlob.result);
      const chO = ++tocMainCount; // main section 2 — Observation and Summary
      drawResultHeading(String(chO), "Observation and Summary");
      drawRichFlow(rleResultsBlob.obs);
      // (the old 2.3 Remnant Life Summary bare heading was REMOVED — the
      // headings "1 Result and Conclusion" and "2 Observation and Summary"
      // are drawn above with their rich content; no placeholder headings remain)
    };

    // ─── RLA — SECTION 3: REMNANT LIFE CALCULATION (client-required
    // order) ─── After "1 Result and Conclusion" and "2 Observation and
    // Summary" the report continues with the Remnant Life Calculation and
    // every inspection section inside it, in exactly this order:
    //   3.1  Shell Remnant Life Calculation (formulas, corrosion-rate and
    //        remaining-life calculation tables — unchanged calculation logic)
    //   3.2  Equipment Drawing (linked drawings, one per page)
    //   3.3  Equipment Technical Data (the Design Data table)
    //   3.4  Reference Standard (editable, stored with the report)
    //   3.5  Scope of Inspection (editable, stored with the report)
    //   3.6  Site Observation
    //     3.6.1  API Visual Inspection (the four existing subheadings)
    //     3.6.2 UT · 3.6.3 Weld Scan · 3.6.4 MPT · 3.6.5 DPT ·
    //     3.6.6  Hardness Testing
    // "4. Certification" closes the report. The section numbering, the
    // editor headings and the Table of Contents all come from the same
    // ToC branch allocations, so they can never disagree.
    const renderRleRemnantLifeBody = async () => {
      startBodyOnFreshPage(160);
      const rlaCalcBranch = makeTocBranch("Remnant Life Calculation");
      rleRemnantBranch = rlaCalcBranch;
      currentTestBranch = rlaCalcBranch;
      const rlaState = normalizeRlaShellCalc((report as any).rlaShellCalc);
      const rl = computeRlaShell(rlaState);
      // Section 3.2 — Dish End Remanent Life Calculation (same blob/total-
      // recomputation pattern as the shell: the editor, PDF and Word all
      // call the identical pure function).
      const rlaDishState = normalizeRlaDishCalc((report as any).rlaDishCalc);
      const rld = computeRlaDish(rlaDishState);
      const rlaUsable = pageW - 2 * MARGIN;
      // Reference Standard + Scope of Inspection are stored inside the
      // rleSiteObservation JSON blob (alongside internalDescription) —
      // missing / malformed JSON → blank, never a crash.
      let rleReferenceStandard = "";
      let rleScopeText = "";
      try {
        const rawJson = (report as any).rleSiteObservation;
        if (typeof rawJson === "string" && rawJson.trim() !== "") {
          const raw = JSON.parse(rawJson);
          rleReferenceStandard = String(raw?.referenceStandard ?? "");
          rleScopeText = String(raw?.scopeOfInspection ?? "");
        }
      } catch { /* malformed JSON → blank fields */ }
      const calcFont = FONT_SIZE_BODY;
      const calcLineH = Math.max(DPT_LINE_H, calcFont * 1.3);
      const rlaDmy = (iso: string): string => {
        const t = String(iso ?? "").trim();
        return /^\d{4}-\d{2}-\d{2}$/.test(t)
          ? `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`
          : t || "—";
      };

      // Bold block heading (e.g. "Design Data – Shell") — never left alone
      // at the bottom of a page.
      const rlaBlockHeading = (text: string) => {
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
        const h = doc.heightOfString(text, { width: rlaUsable });
        // Keep the heading with the note + first table row that follow it
        // (headings must never sit alone at the bottom of a page while the
        // table they belong to starts on the next one).
        if (y + h + 100 > pageMaxY) y = addNewPage();
        y += 8;
        doc.text(text, MARGIN, y, { width: rlaUsable });
        y += h + 6;
      };
      // Regular note line (formula explanations, reference wording).
      const rlaNote = (text: string, colour = "#374151") => {
        doc.font(FONT_REGULAR).fontSize(calcFont).fillColor(colour);
        const h = doc.heightOfString(text, { width: rlaUsable });
        if (y + h > pageMaxY) y = addNewPage();
        doc.text(text, MARGIN, y, { width: rlaUsable });
        y += h + 6;
        doc.fillColor("#000");
      };
      // Warning line (amber "measured data" / red "retirement condition").
      const rlaWarning = (text: string, red = false) => {
        doc.font(FONT_BOLD).fontSize(calcFont).fillColor(red ? "#b91c1c" : "#92400e");
        const h = doc.heightOfString(text, { width: rlaUsable });
        if (y + h > pageMaxY) y = addNewPage();
        doc.text(text, MARGIN, y, { width: rlaUsable });
        y += h + 6;
        doc.fillColor("#000");
      };

      // Generic bordered table painter (same visual language as the DPT
      // procedure tables: grey label cells, wrapping cells, Calibri).
      // Each row = array of cells {text, bold, bg, w, align}; w = width
      // weight (relative). Returns the advanced y.
      // HEADING-WITH-TABLE RULE (client request): when the first row is a
      // banded header (every cell bold + filled) it repeats at the top of
      // every continuation page, so a table split across pages always
      // carries its column headers.
      const rlaTable = (
        rows: Array<Array<{ text: string; bold?: boolean; bg?: boolean; w: number; align?: "left" | "center" }>>,
      ) => {
        if (rows.length === 0) return;
        const totalW = rows[0]?.reduce((a, c) => a + c.w, 0) ?? 1;
        const headerCells = rows.length > 1 && rows[0].every((c) => c.bold && c.bg) ? rows[0] : null;
        type RlaMeasuredCell = { text: string; bold?: boolean; bg?: boolean; w: number; align?: "left" | "center"; cw: number; lines: string[] };
        const measureRow = (cells: typeof rows[number]): { measured: RlaMeasuredCell[]; rH: number } => {
          let maxLines = 1;
          const measured = cells.map((c) => {
            const cw = (rlaUsable * c.w) / totalW;
            const lines = wrapPdfCellLines(doc, c.text, cw - 8, c.bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR, calcFont);
            maxLines = Math.max(maxLines, lines.length);
            return { ...c, cw, lines };
          });
          const rH = Math.max(20, maxLines * calcLineH + 8);
          return { measured, rH };
        };
        const drawRow = (measured: RlaMeasuredCell[], rH: number): void => {
          let x = MARGIN;
          for (const c of measured) {
            doc.rect(x, y, c.cw, rH).fill(c.bg ? DPT_LABEL_BG : "#ffffff");
            doc.font(c.bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR).fontSize(calcFont).fillColor("#000");
            const textX = c.align === "center" ? x + (c.cw - doc.widthOfString(c.text)) / 2 : x + 4;
            let ly = y + (rH - c.lines.length * calcLineH) / 2 + 1;
            for (const ln of c.lines) {
              doc.text(ln, textX, ly, { width: c.cw - 8, lineBreak: false });
              ly += calcLineH;
            }
            x += c.cw;
          }
          // borders: outer + verticals
          doc.rect(MARGIN, y, rlaUsable, rH).stroke(TABLE_OUTER_BORDER);
          let vx = MARGIN;
          for (let i = 0; i < measured.length - 1; i++) {
            vx += (rlaUsable * measured[i].w) / totalW;
            doc.moveTo(vx, y).lineTo(vx, y + rH).stroke(TABLE_INNER_BORDER);
          }
          doc.fillColor("#000");
        };
        const paintRow = (cells: typeof rows[number], isHeader = false): number => {
          const { measured, rH } = measureRow(cells);
          if (y + rH > pageMaxY) {
            y = addNewPage();
            if (headerCells && !isHeader) {
              // continuation page starts with the repeated header row
              paintRow(headerCells, true);
            }
          }
          drawRow(measured, rH);
          y += rH;
          return rH;
        };
        // WHOLE-TABLE RULE (client request): a table that fits on a fresh
        // page but not in the space remaining here moves to the next page
        // complete — it is never compressed or overlapped. Tables taller
        // than a full page flow row by row with the header repeated.
        const bodyRows = headerCells ? rows.slice(1) : rows;
        const totalH =
          (headerCells ? measureRow(headerCells).rH : 0) +
          bodyRows.reduce((a, c) => a + measureRow(c).rH, 0);
        if (y + totalH > pageMaxY) y = addNewPage();
        if (headerCells) paintRow(headerCells, true);
        for (const cells of bodyRows) paintRow(cells);
        y += 6;
      };
      const V = (v: string): string => (v && String(v).trim() !== "" ? String(v).trim() : "—");

      // ── MAIN HEADING "3. Remnant Life Calculation" ──
      const rlaMainHeading = tocHeadingText(rlaCalcBranch.main(), "Remnant Life Calculation");
      if (y + 26 > pageMaxY) y = addNewPage();
      y += 6;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
      const rlaMainH = doc.heightOfString(rlaMainHeading, { width: rlaUsable });
      doc.text(rlaMainHeading, MARGIN, y, { width: rlaUsable });
      y += rlaMainH + 12;

      // ── 3.1 SHELL REMNANT LIFE CALCULATION ──
      const rlaShellHeading = tocHeadingText(
        rlaCalcBranch.sub("Shell Remnant Life Calculation"),
        "Shell Remnant Life Calculation",
      );
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
      const rlaShellH = doc.heightOfString(rlaShellHeading, { width: rlaUsable });
      if (y + rlaShellH + 30 > pageMaxY) y = addNewPage();
      doc.text(rlaShellHeading, MARGIN, y, { width: rlaUsable });
      y += rlaShellH + 8;
      rlaNote(
        "Minimum required thickness per ASME Section VIII, Division 1, UG-27(c)(1), subject to its applicability requirements. The corrosion allowance (CA) is displayed separately and is NOT added to the retirement thickness.",
        "#6B7280",
      );

      // (The Design Data table moved to "3.3 Equipment Technical Data" —
      // client-required order. The calculation formulas, values and logic
      // are UNCHANGED.)

      // ── B. MINIMUM REQUIRED THICKNESS – SHELL ──
      rlaBlockHeading("Minimum Required Thickness – Shell");
      rlaNote(
        "Formula: t_required = (P × R) / (S × E − 0.6 × P), with R = D / 2 (inside radius). Reference: ASME Section VIII, Division 1, UG-27(c)(1), subject to its applicability requirements.",
      );
      rlaTable([
        [{ text: "Design pressure (P)", bold: true, bg: true, w: 55 }, { text: rl.P === null ? "—" : rl.P.toFixed(2), w: 30 }, { text: "MPa", w: 15, align: "center" }],
        [{ text: "Inside radius (R = D / 2)", bold: true, bg: true, w: 55 }, { text: rl.R === null ? "—" : rl.R.toFixed(2), w: 30 }, { text: "mm", w: 15, align: "center" }],
        [{ text: "Allowable stress (S)", bold: true, bg: true, w: 55 }, { text: rl.S === null ? "—" : rl.S.toFixed(2), w: 30 }, { text: "MPa", w: 15, align: "center" }],
        [{ text: "Joint efficiency (E)", bold: true, bg: true, w: 55 }, { text: rl.E === null ? "—" : rl.E.toFixed(2), w: 30 }, { text: "—", w: 15, align: "center" }],
        [{ text: "Calculated minimum required shell thickness (t_required)", bold: true, bg: true, w: 55 }, { text: rl.tReq === null ? "—" : rl.tReq.toFixed(2), bold: true, w: 30 }, { text: "mm", w: 15, align: "center" }],
      ]);
      if (rl.D !== null && rl.P !== null && rl.S !== null && rl.E !== null && rl.R !== null && rl.tReq !== null) {
        rlaNote(
          `t_required = (P × R) / (S × E − 0.6 × P) = (${rl.P.toFixed(2)} × ${rl.R.toFixed(2)}) / (${rl.S.toFixed(2)} × ${rl.E.toFixed(2)} − 0.6 × ${rl.P.toFixed(2)}) = ${rl.tReq.toFixed(2)} mm`,
        );
      }
      if (rl.tReqError) rlaWarning(rl.tReqError, true);

      // ── C. CORROSION RATE DETERMINATION – SHELL ──
      rlaBlockHeading("Corrosion Rate Determination – Shell");
      rlaNote(
        "CR = (reference thickness − current thickness) / time interval, in mm/year. The time interval is computed automatically from the two inspection dates — dates and readings are never generated.",
        "#6B7280",
      );
      // Block A — Long-Term
      rlaBlockHeading("A. Long-Term Corrosion Rate (LT)");
      rlaTable([
        [{ text: "Initial inspection date", bold: true, bg: true, w: 55 }, { text: rlaDmy(rlaState.lt.referenceDate), w: 45 }],
        [{ text: "Initial measured thickness", bold: true, bg: true, w: 55 }, { text: `${V(rlaState.lt.referenceThickness)} mm`.replace(/^— mm$/, "—"), w: 45 }],
        [{ text: "Current inspection date", bold: true, bg: true, w: 55 }, { text: rlaDmy(rlaState.lt.currentDate), w: 45 }],
        [{ text: "Current measured thickness", bold: true, bg: true, w: 55 }, { text: `${V(rlaState.lt.currentThickness)} mm`.replace(/^— mm$/, "—"), w: 45 }],
        [{ text: "Time interval", bold: true, bg: true, w: 55 }, { text: rl.lt.intervalYears === null ? "—" : `${rl.lt.intervalYears.toFixed(2)} years`, w: 45 }],
        [{ text: "Corrosion rate CR(LT)", bold: true, bg: true, w: 55 }, { text: rl.lt.rate === null ? "—" : `${rl.lt.rate.toFixed(2)} mm/year`, bold: true, w: 45 }],
      ]);
      if (rl.lt.intervalYears !== null && rl.lt.rate !== null && rl.lt.rate > 0) {
        rlaNote(
          `CR(LT) = (initial thickness − current thickness) / time interval = (${rlaState.lt.referenceThickness.trim()} − ${rlaState.lt.currentThickness.trim()}) / ${rl.lt.intervalYears.toFixed(2)} years = ${rl.lt.rate.toFixed(2)} mm/year`,
        );
      }
      if (rl.lt.error) rlaWarning(rl.lt.error, false);
      if (rl.lt.warning) rlaWarning(rl.lt.warning, false);

      // Block B — Short-Term
      rlaBlockHeading("B. Short-Term Corrosion Rate (ST)");
      rlaTable([
        [{ text: "Previous inspection date", bold: true, bg: true, w: 55 }, { text: rlaDmy(rlaState.st.referenceDate), w: 45 }],
        [{ text: "Previous measured thickness", bold: true, bg: true, w: 55 }, { text: `${V(rlaState.st.referenceThickness)} mm`.replace(/^— mm$/, "—"), w: 45 }],
        [{ text: "Current inspection date", bold: true, bg: true, w: 55 }, { text: rlaDmy(rlaState.st.currentDate), w: 45 }],
        [{ text: "Current measured thickness", bold: true, bg: true, w: 55 }, { text: `${V(rlaState.st.currentThickness)} mm`.replace(/^— mm$/, "—"), w: 45 }],
        [{ text: "Time interval", bold: true, bg: true, w: 55 }, { text: rl.st.intervalYears === null ? "—" : `${rl.st.intervalYears.toFixed(2)} years`, w: 45 }],
        [{ text: "Corrosion rate CR(ST)", bold: true, bg: true, w: 55 }, { text: rl.st.rate === null ? "—" : `${rl.st.rate.toFixed(2)} mm/year`, bold: true, w: 45 }],
      ]);
      if (rl.st.intervalYears !== null && rl.st.rate !== null && rl.st.rate > 0) {
        rlaNote(
          `CR(ST) = (previous thickness − current thickness) / time interval = (${rlaState.st.referenceThickness.trim()} − ${rlaState.st.currentThickness.trim()}) / ${rl.st.intervalYears.toFixed(2)} years = ${rl.st.rate.toFixed(2)} mm/year`,
        );
      }
      if (rl.st.error) rlaWarning(rl.st.error, false);
      if (rl.st.warning) rlaWarning(rl.st.warning, false);

      // ── D. REMAINING LIFE CALCULATION – SHELL ──
      rlaBlockHeading("Remaining Life Calculation – Shell");
      rlaNote(
        "Remaining Life (years) = (Actual Thickness − Required Thickness) / Corrosion Rate · Half Remaining Life = Remaining Life / 2. Both corrosion rates are computed and the HIGHER numerical rate is selected automatically — zero or negative rates are flagged and never used.",
      );
      rlaTable([
        [{ text: "Current actual thickness", bold: true, bg: true, w: 55 }, { text: rl.actual === null ? "—" : `${rl.actual.toFixed(2)} mm`, w: 45 }],
        [{ text: "Minimum required shell thickness", bold: true, bg: true, w: 55 }, { text: rl.tReq === null ? "—" : `${rl.tReq.toFixed(2)} mm`, w: 45 }],
        [{ text: "Selected corrosion rate", bold: true, bg: true, w: 55 }, { text: rl.selectedRate === null ? "—" : rl.selectedRate === "LT" ? "Long-Term Corrosion Rate (LT)" : "Short-Term Corrosion Rate (ST)", w: 45 }],
        [{ text: "Corrosion rate used", bold: true, bg: true, w: 55 }, { text: rl.selectedRateValue === null ? "—" : `${rl.selectedRateValue.toFixed(2)} mm/year (the higher corrosion rate, selected automatically)`, w: 45 }],
        [{ text: "Calculated remaining life", bold: true, bg: true, w: 55 }, { text: rl.remainingLife === null ? "—" : `${rl.remainingLife.toFixed(2)} years`, bold: true, w: 45 }],
        [{ text: "Half remaining life", bold: true, bg: true, w: 55 }, { text: rl.halfLife === null ? "—" : `${rl.halfLife.toFixed(2)} years`, bold: true, w: 45 }],
      ]);
      if (rl.remainingLife !== null && rl.selectedRateValue !== null && rl.tReq !== null && !rl.atOrBelowRequired) {
        rlaNote(
          `Remaining Life = (actual − required) / corrosion rate = (${rl.actual?.toFixed(2)} − ${rl.tReq.toFixed(2)}) / ${rl.selectedRateValue.toFixed(2)} = ${rl.remainingLife.toFixed(2)} years`,
        );
      }
      if (rl.selectedRateError) rlaWarning(rl.selectedRateError, false);
      if (rl.lifeError) rlaWarning(rl.lifeError, true);

      // ── E. INSPECTION RECOMMENDATION ──
      rlaBlockHeading("Inspection Recommendation");
      rlaTable([
        [{ text: "Remaining life", bold: true, bg: true, w: 55 }, { text: rl.remainingLife === null ? "—" : `${rl.remainingLife.toFixed(2)} years`, w: 45 }],
        [{ text: "Half remaining life", bold: true, bg: true, w: 55 }, { text: rl.halfLife === null ? "—" : `${rl.halfLife.toFixed(2)} years`, w: 45 }],
        [
          { text: "Inspection interval applied", bold: true, bg: true, w: 55 },
          { text: rl.intervalAppliedYears === null ? "—" : `${rl.intervalAppliedYears.toFixed(2)} years${rl.nextDueBasis ? ` — ${rl.nextDueBasis}` : ""}`, w: 45 },
        ],
        [
          { text: "Next inspection due date", bold: true, bg: true, w: 55 },
          { text: rl.nextDue === null ? "—" : `${rl.nextDueLabel ?? rlaDmy(rl.nextDue)}${rl.nextDueSource === "manual" ? " (manually approved month)" : ""}`, bold: true, w: 45 },
        ],
      ]);
      if (rl.nextDue === null) {
        rlaNote(
          "The next inspection due date is computed once the remaining life and the current inspection date of the selected rate are available — no date is assumed.",
          "#6B7280",
        );
      }

      // ── validation warnings (collected by the shared calculator) ──
      for (const w of rl.warnings) {
        rlaWarning(w, w.startsWith("RETIREMENT"));
      }

      // ── 3.2 DISH END REMANENT LIFE CALCULATION ──
      // A separate calculation implementation immediately after Shell: the
      // minimum required thickness comes from the SELECTED HEAD GEOMETRY's
      // own formula — the shell UG-27 value is never reused. Same automatic
      // workflow (date-driven intervals, higher-rate auto selection) and the
      // same keep-heading-with-table pagination as the shell block.
      const rlaDishHeading = tocHeadingText(
        rlaCalcBranch.sub("Dish End Remnant Life Calculation"),
        "Dish End Remnant Life Calculation",
      );
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
      const rlaDishH = doc.heightOfString(rlaDishHeading, { width: rlaUsable });
      if (y + rlaDishH + 30 > pageMaxY) y = addNewPage();
      doc.text(rlaDishHeading, MARGIN, y, { width: rlaUsable });
      y += rlaDishH + 8;
      rlaNote(
        `Head type: ${rld.headLabel}. Applicable formula: ${rld.headFormula} — ${rld.headClause}. The formula follows the selected geometry and is never interchanged.`,
        "#6B7280",
      );

      // ── A. HEAD GEOMETRY AND DESIGN DATA – DISH END ──
      rlaBlockHeading("Head Geometry and Design Data – Dish End");
      {
        const dishRows: Array<Array<{ text: string; bold?: boolean; bg?: boolean; w: number; align?: "center" }>> = [
          [{ text: "Inside diameter (D)", bold: true, bg: true, w: 55 }, { text: rld.D === null ? "—" : rld.D.toFixed(2), w: 30 }, { text: "mm", w: 15, align: "center" }],
          [{ text: "Design pressure (P)", bold: true, bg: true, w: 55 }, { text: rld.P === null ? "—" : rld.P.toFixed(2), w: 30 }, { text: "MPa", w: 15, align: "center" }],
          [{ text: "Allowable stress (S)", bold: true, bg: true, w: 55 }, { text: rld.S === null ? "—" : rld.S.toFixed(2), w: 30 }, { text: "MPa", w: 15, align: "center" }],
          [{ text: "Joint efficiency (E)", bold: true, bg: true, w: 55 }, { text: rld.E === null ? "—" : rld.E.toFixed(2), w: 30 }, { text: "—", w: 15, align: "center" }],
        ];
        if (rld.L !== null) dishRows.push([{ text: "Crown radius (L)", bold: true, bg: true, w: 55 }, { text: rld.L.toFixed(2), w: 30 }, { text: "mm", w: 15, align: "center" }]);
        if (rld.r !== null) dishRows.push([{ text: "Knuckle radius (r)", bold: true, bg: true, w: 55 }, { text: rld.r.toFixed(2), w: 30 }, { text: "mm", w: 15, align: "center" }]);
        if (rld.M !== null) dishRows.push([{ text: "Torispherical shape factor (M)", bold: true, bg: true, w: 55 }, { text: rld.M.toFixed(4), w: 30 }, { text: "—", w: 15, align: "center" }]);
        if (rld.K !== null) dishRows.push([{ text: "Shape factor (K)", bold: true, bg: true, w: 55 }, { text: rld.K.toFixed(4), w: 30 }, { text: "—", w: 15, align: "center" }]);
        if (rld.C !== null) dishRows.push([{ text: "Flat-head factor (C)", bold: true, bg: true, w: 55 }, { text: rld.C.toFixed(4), w: 30 }, { text: "—", w: 15, align: "center" }]);
        if (rld.alphaDeg !== null) dishRows.push([{ text: "Half apex angle (α)", bold: true, bg: true, w: 55 }, { text: rld.alphaDeg.toFixed(2), w: 30 }, { text: "°", w: 15, align: "center" }]);
        rlaTable(dishRows);
      }
      if (rld.designError) rlaWarning(rld.designError, true);

      // ── B. MINIMUM REQUIRED THICKNESS – DISH END ──
      rlaBlockHeading("Minimum Required Thickness – Dish End");
      rlaNote(
        `Formula: ${rld.headFormula}. Reference: ${rld.headClause}, subject to its applicability requirements.`,
      );
      rlaTable([
        [{ text: "Calculated minimum required dish end thickness (t_required)", bold: true, bg: true, w: 55 }, { text: rld.tReq === null ? "—" : rld.tReq.toFixed(2), bold: true, w: 30 }, { text: "mm", w: 15, align: "center" }],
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
        rlaNote(
          `Substitution with the entered design data (${geom ? `${geom}; ` : ""}D = ${rld.D.toFixed(2)} mm, P = ${rld.P.toFixed(2)} MPa, S = ${rld.S.toFixed(2)} MPa, E = ${rld.E.toFixed(2)}): t_required = ${rld.tReq.toFixed(2)} mm`,
        );
      }
      if (rld.tReqError && !rld.designError) rlaWarning(rld.tReqError, true);

      // ── C. CORROSION RATE DETERMINATION – DISH END ──
      rlaBlockHeading("Corrosion Rate Determination – Dish End");
      rlaNote(
        "CR = (reference thickness − current thickness) / time interval, in mm/year. The time interval is computed automatically from the two inspection dates — dates and readings are never generated.",
        "#6B7280",
      );
      rlaBlockHeading("A. Long-Term Corrosion Rate (LT)");
      rlaTable([
        [{ text: "Initial inspection date", bold: true, bg: true, w: 55 }, { text: rlaDmy(rlaDishState.lt.referenceDate), w: 45 }],
        [{ text: "Initial measured thickness", bold: true, bg: true, w: 55 }, { text: `${V(rlaDishState.lt.referenceThickness)} mm`.replace(/^— mm$/, "—"), w: 45 }],
        [{ text: "Current inspection date", bold: true, bg: true, w: 55 }, { text: rlaDmy(rlaDishState.lt.currentDate), w: 45 }],
        [{ text: "Current measured thickness", bold: true, bg: true, w: 55 }, { text: `${V(rlaDishState.lt.currentThickness)} mm`.replace(/^— mm$/, "—"), w: 45 }],
        [{ text: "Time interval", bold: true, bg: true, w: 55 }, { text: rld.lt.intervalYears === null ? "—" : `${rld.lt.intervalYears.toFixed(2)} years`, w: 45 }],
        [{ text: "Corrosion rate CR(LT)", bold: true, bg: true, w: 55 }, { text: rld.lt.rate === null ? "—" : `${rld.lt.rate.toFixed(2)} mm/year`, bold: true, w: 45 }],
      ]);
      if (rld.lt.intervalYears !== null && rld.lt.rate !== null && rld.lt.rate > 0) {
        rlaNote(
          `CR(LT) = (initial thickness − current thickness) / time interval = (${rlaDishState.lt.referenceThickness.trim()} − ${rlaDishState.lt.currentThickness.trim()}) / ${rld.lt.intervalYears.toFixed(2)} years = ${rld.lt.rate.toFixed(2)} mm/year`,
        );
      }
      if (rld.lt.error) rlaWarning(rld.lt.error, false);
      if (rld.lt.warning) rlaWarning(rld.lt.warning, false);

      rlaBlockHeading("B. Short-Term Corrosion Rate (ST)");
      rlaTable([
        [{ text: "Previous inspection date", bold: true, bg: true, w: 55 }, { text: rlaDmy(rlaDishState.st.referenceDate), w: 45 }],
        [{ text: "Previous measured thickness", bold: true, bg: true, w: 55 }, { text: `${V(rlaDishState.st.referenceThickness)} mm`.replace(/^— mm$/, "—"), w: 45 }],
        [{ text: "Current inspection date", bold: true, bg: true, w: 55 }, { text: rlaDmy(rlaDishState.st.currentDate), w: 45 }],
        [{ text: "Current measured thickness", bold: true, bg: true, w: 55 }, { text: `${V(rlaDishState.st.currentThickness)} mm`.replace(/^— mm$/, "—"), w: 45 }],
        [{ text: "Time interval", bold: true, bg: true, w: 55 }, { text: rld.st.intervalYears === null ? "—" : `${rld.st.intervalYears.toFixed(2)} years`, w: 45 }],
        [{ text: "Corrosion rate CR(ST)", bold: true, bg: true, w: 55 }, { text: rld.st.rate === null ? "—" : `${rld.st.rate.toFixed(2)} mm/year`, bold: true, w: 45 }],
      ]);
      if (rld.st.intervalYears !== null && rld.st.rate !== null && rld.st.rate > 0) {
        rlaNote(
          `CR(ST) = (previous thickness − current thickness) / time interval = (${rlaDishState.st.referenceThickness.trim()} − ${rlaDishState.st.currentThickness.trim()}) / ${rld.st.intervalYears.toFixed(2)} years = ${rld.st.rate.toFixed(2)} mm/year`,
        );
      }
      if (rld.st.error) rlaWarning(rld.st.error, false);
      if (rld.st.warning) rlaWarning(rld.st.warning, false);

      // ── D. REMAINING LIFE CALCULATION – DISH END ──
      rlaBlockHeading("Remaining Life Calculation – Dish End");
      rlaNote(
        "Remaining Life (years) = (Actual Thickness − Required Thickness) / Corrosion Rate · Half Remaining Life = Remaining Life / 2. Both corrosion rates are computed and the HIGHER numerical rate is selected automatically — zero or negative rates are flagged and never used.",
      );
      rlaTable([
        [{ text: "Current actual thickness", bold: true, bg: true, w: 55 }, { text: rld.actual === null ? "—" : `${rld.actual.toFixed(2)} mm`, w: 45 }],
        [{ text: "Minimum required dish end thickness", bold: true, bg: true, w: 55 }, { text: rld.tReq === null ? "—" : `${rld.tReq.toFixed(2)} mm`, w: 45 }],
        [{ text: "Selected corrosion rate", bold: true, bg: true, w: 55 }, { text: rld.selectedRate === null ? "—" : rld.selectedRate === "LT" ? "Long-Term Corrosion Rate (LT)" : "Short-Term Corrosion Rate (ST)", w: 45 }],
        [{ text: "Corrosion rate used", bold: true, bg: true, w: 55 }, { text: rld.selectedRateValue === null ? "—" : `${rld.selectedRateValue.toFixed(2)} mm/year (the higher corrosion rate, selected automatically)`, w: 45 }],
        [{ text: "Calculated remaining life", bold: true, bg: true, w: 55 }, { text: rld.remainingLife === null ? "—" : `${rld.remainingLife.toFixed(2)} years`, bold: true, w: 45 }],
        [{ text: "Half remaining life", bold: true, bg: true, w: 55 }, { text: rld.halfLife === null ? "—" : `${rld.halfLife.toFixed(2)} years`, bold: true, w: 45 }],
      ]);
      if (rld.remainingLife !== null && rld.selectedRateValue !== null && rld.tReq !== null && !rld.atOrBelowRequired) {
        rlaNote(
          `Remaining Life = (actual − required) / corrosion rate = (${rld.actual?.toFixed(2)} − ${rld.tReq.toFixed(2)}) / ${rld.selectedRateValue.toFixed(2)} = ${rld.remainingLife.toFixed(2)} years`,
        );
      }
      if (rld.selectedRateError) rlaWarning(rld.selectedRateError, false);
      if (rld.lifeError) rlaWarning(rld.lifeError, true);

      // ── E. INSPECTION RECOMMENDATION – DISH END ──
      rlaBlockHeading("Inspection Recommendation – Dish End");
      rlaTable([
        [{ text: "Remaining life", bold: true, bg: true, w: 55 }, { text: rld.remainingLife === null ? "—" : `${rld.remainingLife.toFixed(2)} years`, w: 45 }],
        [{ text: "Half remaining life", bold: true, bg: true, w: 55 }, { text: rld.halfLife === null ? "—" : `${rld.halfLife.toFixed(2)} years`, w: 45 }],
        [
          { text: "Inspection interval applied", bold: true, bg: true, w: 55 },
          { text: rld.intervalAppliedYears === null ? "—" : `${rld.intervalAppliedYears.toFixed(2)} years${rld.nextDueBasis ? ` — ${rld.nextDueBasis}` : ""}`, w: 45 },
        ],
        [
          { text: "Next inspection due date", bold: true, bg: true, w: 55 },
          { text: rld.nextDue === null ? "—" : `${rld.nextDueLabel ?? rlaDmy(rld.nextDue)}${rld.nextDueSource === "manual" ? " (manually approved month)" : ""}`, bold: true, w: 45 },
        ],
      ]);
      for (const w of rld.warnings) {
        rlaWarning(w, w.startsWith("RETIREMENT"));
      }

      // ── 3.3 NOZZLE REMANENT LIFE CALCULATION ──
      // Third Remanent Life Calculation section, immediately after Dish End
      // (client-required order; the ToC branch allocates the next sub number
      // automatically). Multiple nozzles — every entry carries its own design
      // data and its own corrosion/remaining-life blocks. The UG-45 sequence
      // (tn → UG-16(b)(4) → ta → tb1 → tb2 → tb3 → tb → tUG-45) is computed
      // by the SAME pure function the editor uses (src/lib/rla-nozzle-calc.ts)
      // — the numbers can never disagree between surfaces.
      const rlaNozzleState = normalizeRlaNozzleCalc((report as any).rlaNozzleCalc);
      const rlaNozzleHeading = tocHeadingText(
        rlaCalcBranch.sub("Nozzle Remnant Life Calculation"),
        "Nozzle Remnant Life Calculation",
      );
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
      const rlaNozzleH = doc.heightOfString(rlaNozzleHeading, { width: rlaUsable });
      if (y + rlaNozzleH + 30 > pageMaxY) y = addNewPage();
      doc.text(rlaNozzleHeading, MARGIN, y, { width: rlaUsable });
      y += rlaNozzleH + 8;
      rlaNote(
        `Minimum required nozzle thickness per the reference nozzle formula — ${NOZZLE_FORMULA_CITATION}. ` +
        `Combined with the UG-16(b)(4) and Table UG-45 requirements of ASME Section VIII, Division 1, UG-45. ` +
        `${UG16_B4_CITATION}. ${TABLE_UG45_CITATION}. The final minimum required thickness already includes the ` +
        `corrosion allowance once and is used as the retirement thickness — CA is never added again downstream.`,
        "#6B7280",
      );
      if (rlaNozzleState.nozzles.length === 0) {
        rlaNote("No nozzles have been added to this report — the nozzle calculation prints once nozzle entries are created in the editor.", "#6B7280");
      }
      for (const nozzleEntry of rlaNozzleState.nozzles) {
        const rln = computeRlaNozzle(nozzleEntry, rl);
        const nzTag = nozzleEntry.design.tag.trim() || "Nozzle";
        const nzLoc = nozzleEntry.design.location.trim();
        const nzSize = [nozzleEntry.design.nps ? `${nozzleEntry.design.nps}" NPS` : "", nozzleEntry.design.schedule].filter(Boolean).join(" · ");
        const nzTitle = `Nozzle ${nzTag}${nzLoc ? ` — ${nzLoc}` : ""}${nzSize ? ` (${nzSize})` : ""}`;
        rlaBlockHeading(nzTitle);

        // ── A. NOZZLE DETAILS AND DESIGN DATA ──
        rlaBlockHeading("Nozzle Details and Design Data");
        const Vn = (v: string): string => (v && String(v).trim() !== "" ? String(v).trim() : "—");
        rlaTable([
          [{ text: "Nozzle Identification", bold: true, bg: true, w: 55 }, { text: Vn(nozzleEntry.design.tag), w: 30 }, { text: "—", w: 15, align: "center" }],
          [{ text: "Nozzle Type / Location", bold: true, bg: true, w: 55 }, { text: Vn(nozzleEntry.design.location), w: 30 }, { text: "—", w: 15, align: "center" }],
          [{ text: "Nozzle Diameter (NPS)", bold: true, bg: true, w: 55 }, { text: Vn(nozzleEntry.design.nps), w: 30 }, { text: "inch", w: 15, align: "center" }],
          [{ text: "Nozzle Schedule", bold: true, bg: true, w: 55 }, { text: Vn(nozzleEntry.design.schedule), w: 30 }, { text: "—", w: 15, align: "center" }],
          [{ text: "Nozzle Outside Diameter (OD)", bold: true, bg: true, w: 55 }, { text: rln.od === null ? "—" : rln.od.toFixed(2), w: 30 }, { text: "mm", w: 15, align: "center" }],
          [{ text: "Nozzle Nominal Thickness", bold: true, bg: true, w: 55 }, { text: rln.tNominal === null ? "—" : rln.tNominal.toFixed(2), w: 30 }, { text: "mm", w: 15, align: "center" }],
          [{ text: "Actual Measured Thickness", bold: true, bg: true, w: 55 }, { text: rln.tActual === null ? "—" : rln.tActual.toFixed(2), w: 30 }, { text: "mm", w: 15, align: "center" }],
          [{ text: "Nozzle Inside Diameter (D)", bold: true, bg: true, w: 55 }, { text: rln.D === null ? "—" : rln.D.toFixed(2), w: 30 }, { text: "mm", w: 15, align: "center" }],
          [{ text: "Nozzle Inside Radius (R = D / 2)", bold: true, bg: true, w: 55 }, { text: rln.R === null ? "—" : rln.R.toFixed(2), w: 30 }, { text: "mm", w: 15, align: "center" }],
          [{ text: "Maximum Corroded Inside Diameter (Di)", bold: true, bg: true, w: 55 }, { text: rln.Di === null ? "—" : rln.Di.toFixed(2), w: 30 }, { text: "mm", w: 15, align: "center" }],
          [{ text: "Design Pressure (P)", bold: true, bg: true, w: 55 }, { text: rln.P === null ? "—" : rln.P.toFixed(2), w: 30 }, { text: "MPa", w: 15, align: "center" }],
          [{ text: "Allowable Stress (S)", bold: true, bg: true, w: 55 }, { text: rln.S === null ? "—" : rln.S.toFixed(2), w: 30 }, { text: "MPa", w: 15, align: "center" }],
          [{ text: "Weld Joint Efficiency (E)", bold: true, bg: true, w: 55 }, { text: rln.E === null ? "—" : rln.E.toFixed(2), w: 30 }, { text: "—", w: 15, align: "center" }],
          [{ text: "Corrosion Allowance (CA)", bold: true, bg: true, w: 55 }, { text: rln.CA === null ? "—" : rln.CA.toFixed(2), w: 30 }, { text: "mm", w: 15, align: "center" }],
          [{ text: "Standard Wall (STD) Nominal Thickness — Table UG-45 basis", bold: true, bg: true, w: 55 }, { text: rln.stdWall === null ? "—" : rln.stdWall.toFixed(2), w: 30 }, { text: "mm", w: 15, align: "center" }],
          [{ text: "Shell Min. Required Thickness — External Pressure (UG-28), optional", bold: true, bg: true, w: 55 }, { text: Vn(nozzleEntry.design.externalShellThicknessMm), w: 30 }, { text: "mm", w: 15, align: "center" }],
        ]);
        if (rln.designError) rlaWarning(rln.designError, false);

        // ── B. UG-16(b) AND UG-45 THICKNESS ASSESSMENT ──
        rlaBlockHeading("UG-16(b) and UG-45 Thickness Assessment");
        rlaTable([
          [{ text: "1. Minimum Required Nozzle Thickness (tn) — t = P × D / (2 × (S × E + P))", bold: true, bg: true, w: 55 }, { text: rln.tn === null ? "—" : rln.tn.toFixed(2), bold: true, w: 30 }, { text: "mm", w: 15, align: "center" }],
          [{ text: "2. Required Minimum Thickness — UG-16(b)(4) (2.4 mm / 3/32 in., exclusive of CA)", bold: true, bg: true, w: 55 }, { text: rln.ug16b4.toFixed(2), bold: true, w: 30 }, { text: "mm", w: 15, align: "center" }],
          [{ text: "3. Minimum Required Thickness (ta) = max(tn, UG-16(b)(4)) + CA", bold: true, bg: true, w: 55 }, { text: rln.ta === null ? "—" : rln.ta.toFixed(2), bold: true, w: 30 }, { text: "mm", w: 15, align: "center" }],
          [
            { text: "4. Minimum Required Thickness of Shell (Internal Pressure) — tb1 = max(t_shell UG-27(c)(1), UG-16(b)(4)) + CA", bold: true, bg: true, w: 55 },
            { text: rln.tb1Available ? (rln.tb1 === null ? "—" : rln.tb1.toFixed(2)) : "—", bold: true, w: 30 },
            { text: "mm", w: 15, align: "center" },
          ],
          [
            { text: "5. Minimum Required Thickness of Shell (External Pressure) — tb2 (UG-28) + CA", bold: true, bg: true, w: 55 },
            { text: rln.tb2Applicable ? (rln.tb2 === null ? "—" : rln.tb2.toFixed(2)) : "N/A", bold: true, w: 30 },
            { text: "mm", w: 15, align: "center" },
          ],
          [
            {
              text: "6. Thickness Given in Table UG-45 (+ CA) — tb3" +
                (rln.tb3Basis === "auto" ? " (auto: 0.875 × STD wall of the nozzle size, from the piping reference data)" :
                 rln.tb3Basis === "override" ? " (manually entered value)" : " (not available)"),
              bold: true, bg: true, w: 55,
            },
            { text: rln.tb3 === null ? "—" : rln.tb3.toFixed(2), bold: true, w: 30 },
            { text: "mm", w: 15, align: "center" },
          ],
          [
            { text: "7. Determine tb = min[tb3, max(tb1, tb2)]" + (rln.tb2Applicable ? "" : " — tb2 N/A → min[tb3, tb1]"), bold: true, bg: true, w: 55 },
            { text: rln.tb === null ? "—" : rln.tb.toFixed(2), bold: true, w: 30 },
            { text: "mm", w: 15, align: "center" },
          ],
          [
            { text: "8. Final Minimum Required Thickness — UG-45 = max(ta, tb) — retirement thickness (CA already included)", bold: true, bg: true, w: 55 },
            { text: rln.tUg45 === null ? "—" : rln.tUg45.toFixed(2), bold: true, w: 30 },
            { text: "mm", w: 15, align: "center" },
          ],
        ]);
        if (rln.tn !== null && rln.tUg45 !== null) {
          rlaNote(
            `tn = (P × D) / (2 × (S × E + P)) = (${rln.P?.toFixed(2)} × ${rln.D?.toFixed(2)}) / (2 × (${rln.S?.toFixed(2)} × ${rln.E?.toFixed(2)} + ${rln.P?.toFixed(2)})) = ${rln.tn.toFixed(2)} mm · ` +
            `ta = max(${rln.tn.toFixed(2)}, ${rln.ug16b4.toFixed(2)}) + CA = ${rln.ta?.toFixed(2)} mm · ` +
            `tb = min[tb3, max(tb1, tb2)] = ${rln.tb?.toFixed(2)} mm · ` +
            `tUG-45 = max(ta, tb) = ${rln.tUg45.toFixed(2)} mm`,
          );
        }
        if (rln.tbError) rlaWarning(rln.tbError, false);

        // ── C. CORROSION RATE DETERMINATION ──
        rlaBlockHeading("Corrosion Rate Determination – Nozzle");
        rlaNote(
          "CR = (reference thickness − current thickness) / time interval, in mm/year. The time interval is computed automatically from the two inspection dates — dates and readings are never generated.",
          "#6B7280",
        );
        rlaBlockHeading("A. Long-Term Corrosion Rate (LT)");
        rlaTable([
          [{ text: "Initial inspection date", bold: true, bg: true, w: 55 }, { text: rlaDmy(nozzleEntry.lt.referenceDate), w: 45 }],
          [{ text: "Initial measured thickness", bold: true, bg: true, w: 55 }, { text: `${Vn(nozzleEntry.lt.referenceThickness)} mm`.replace(/^— mm$/, "—"), w: 45 }],
          [{ text: "Current inspection date", bold: true, bg: true, w: 55 }, { text: rlaDmy(nozzleEntry.lt.currentDate), w: 45 }],
          [{ text: "Current measured thickness", bold: true, bg: true, w: 55 }, { text: `${Vn(nozzleEntry.lt.currentThickness)} mm`.replace(/^— mm$/, "—"), w: 45 }],
          [{ text: "Time interval", bold: true, bg: true, w: 55 }, { text: rln.lt.intervalYears === null ? "—" : `${rln.lt.intervalYears.toFixed(2)} years`, w: 45 }],
          [{ text: "Corrosion rate CR(LT)", bold: true, bg: true, w: 55 }, { text: rln.lt.rate === null ? "—" : `${rln.lt.rate.toFixed(2)} mm/year`, bold: true, w: 45 }],
        ]);
        if (rln.lt.intervalYears !== null && rln.lt.rate !== null && rln.lt.rate > 0) {
          rlaNote(
            `CR(LT) = (initial thickness − current thickness) / time interval = (${nozzleEntry.lt.referenceThickness.trim()} − ${nozzleEntry.lt.currentThickness.trim()}) / ${rln.lt.intervalYears.toFixed(2)} years = ${rln.lt.rate.toFixed(2)} mm/year`,
          );
        }
        if (rln.lt.error) rlaWarning(rln.lt.error, false);
        if (rln.lt.warning) rlaWarning(rln.lt.warning, false);

        rlaBlockHeading("B. Short-Term Corrosion Rate (ST)");
        rlaTable([
          [{ text: "Previous inspection date", bold: true, bg: true, w: 55 }, { text: rlaDmy(nozzleEntry.st.referenceDate), w: 45 }],
          [{ text: "Previous measured thickness", bold: true, bg: true, w: 55 }, { text: `${Vn(nozzleEntry.st.referenceThickness)} mm`.replace(/^— mm$/, "—"), w: 45 }],
          [{ text: "Current inspection date", bold: true, bg: true, w: 55 }, { text: rlaDmy(nozzleEntry.st.currentDate), w: 45 }],
          [{ text: "Current measured thickness", bold: true, bg: true, w: 55 }, { text: `${Vn(nozzleEntry.st.currentThickness)} mm`.replace(/^— mm$/, "—"), w: 45 }],
          [{ text: "Time interval", bold: true, bg: true, w: 55 }, { text: rln.st.intervalYears === null ? "—" : `${rln.st.intervalYears.toFixed(2)} years`, w: 45 }],
          [{ text: "Corrosion rate CR(ST)", bold: true, bg: true, w: 55 }, { text: rln.st.rate === null ? "—" : `${rln.st.rate.toFixed(2)} mm/year`, bold: true, w: 45 }],
        ]);
        if (rln.st.intervalYears !== null && rln.st.rate !== null && rln.st.rate > 0) {
          rlaNote(
            `CR(ST) = (previous thickness − current thickness) / time interval = (${nozzleEntry.st.referenceThickness.trim()} − ${nozzleEntry.st.currentThickness.trim()}) / ${rln.st.intervalYears.toFixed(2)} years = ${rln.st.rate.toFixed(2)} mm/year`,
          );
        }
        if (rln.st.error) rlaWarning(rln.st.error, false);
        if (rln.st.warning) rlaWarning(rln.st.warning, false);

        // ── D. REMAINING LIFE CALCULATION ──
        rlaBlockHeading("Remaining Life Calculation – Nozzle");
        rlaNote(
          "Remaining Life (years) = (Actual Thickness − Required Thickness) / Corrosion Rate · Half Remaining Life = Remaining Life / 2. The required thickness is the FINAL UG-45 value (corrosion allowance already included once — never added again). Both corrosion rates are computed and the HIGHER numerical rate is selected automatically — zero or negative rates are flagged and never used.",
        );
        rlaTable([
          [{ text: "Current actual nozzle thickness", bold: true, bg: true, w: 55 }, { text: rln.actual === null ? "—" : `${rln.actual.toFixed(2)} mm`, w: 45 }],
          [{ text: "Final minimum required nozzle thickness (UG-45)", bold: true, bg: true, w: 55 }, { text: rln.tUg45 === null ? "—" : `${rln.tUg45.toFixed(2)} mm`, w: 45 }],
          [{ text: "Selected corrosion rate", bold: true, bg: true, w: 55 }, { text: rln.selectedRate === null ? "—" : rln.selectedRate === "LT" ? "Long-Term Corrosion Rate (LT)" : "Short-Term Corrosion Rate (ST)", w: 45 }],
          [{ text: "Corrosion rate used", bold: true, bg: true, w: 55 }, { text: rln.selectedRateValue === null ? "—" : `${rln.selectedRateValue.toFixed(2)} mm/year (the higher corrosion rate, selected automatically)`, w: 45 }],
          [{ text: "Remaining Life RL = (T_actual − T_required) / CR", bold: true, bg: true, w: 55 }, { text: rln.remainingLife === null ? "—" : `${rln.remainingLife.toFixed(2)} years`, bold: true, w: 45 }],
          [{ text: "Half Remaining Life HL = RL / 2", bold: true, bg: true, w: 55 }, { text: rln.halfLife === null ? "—" : `${rln.halfLife.toFixed(2)} years`, bold: true, w: 45 }],
        ]);
        if (rln.remainingLife !== null && rln.selectedRateValue !== null && rln.tUg45 !== null && !rln.atOrBelowRequired) {
          rlaNote(
            `Remaining Life = (actual − required) / corrosion rate = (${rln.actual?.toFixed(2)} − ${rln.tUg45.toFixed(2)}) / ${rln.selectedRateValue.toFixed(2)} = ${rln.remainingLife.toFixed(2)} years`,
          );
        }
        if (rln.selectedRateError) rlaWarning(rln.selectedRateError, false);
        if (rln.lifeError) rlaWarning(rln.lifeError, true);

        // ── E. INSPECTION RECOMMENDATION ──
        rlaBlockHeading("Inspection Recommendation – Nozzle");
        rlaTable([
          [{ text: "Remaining life", bold: true, bg: true, w: 55 }, { text: rln.remainingLife === null ? "—" : `${rln.remainingLife.toFixed(2)} years`, w: 45 }],
          [{ text: "Half remaining life", bold: true, bg: true, w: 55 }, { text: rln.halfLife === null ? "—" : `${rln.halfLife.toFixed(2)} years`, w: 45 }],
          [
            { text: "Inspection interval applied", bold: true, bg: true, w: 55 },
            { text: rln.intervalAppliedYears === null ? "—" : `${rln.intervalAppliedYears.toFixed(2)} years${rln.nextDueBasis ? ` — ${rln.nextDueBasis}` : ""}`, w: 45 },
          ],
          [
            { text: "Next inspection due date", bold: true, bg: true, w: 55 },
            { text: rln.nextDue === null ? "—" : `${rln.nextDueLabel ?? rlaDmy(rln.nextDue)}${rln.nextDueSource === "manual" ? " (manually approved month)" : ""}`, bold: true, w: 45 },
          ],
        ]);
        if (rln.nextDue === null) {
          rlaNote(
            "The next inspection due date is computed once the remaining life and the current inspection date of the selected rate are available — no date is assumed.",
            "#6B7280",
          );
        }
        for (const w of rln.warnings) {
          rlaWarning(w, w.startsWith("RETIREMENT"));
        }
      }

      // Editable free-text sections (Reference Standard / Scope of
      // Inspection): the heading always travels with its content — when
      // nothing is stored yet only the heading prints (never a placeholder
      // box or dummy text).
      const rleTextSection = (num: number | string, title: string, body: string) => {
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
        const head = tocHeadingText(num, title);
        const h = doc.heightOfString(head, { width: rlaUsable });
        if (y + h + 60 > pageMaxY) y = addNewPage();
        doc.text(head, MARGIN, y, { width: rlaUsable });
        y += h + 8;
        doc.fillColor("#000");
        if (body.trim() !== "") {
          doc.font(FONT_REGULAR).fontSize(calcFont).fillColor("#000");
          for (const line of body.split(/\r?\n/)) {
            const t = line.trim();
            if (!t) { y += Math.round(calcLineH * 0.6); continue; }
            const lh = doc.heightOfString(t, { width: rlaUsable });
            if (y + lh > pageMaxY) y = addNewPage();
            doc.text(t, MARGIN, y, { width: rlaUsable });
            y += lh + 4;
          }
          y += 8;
          doc.fillColor("#000");
        }
      };

      // ── 3.2 EQUIPMENT DRAWING (linked drawings, one per page) ──
      const drawingSubNum = rlaCalcBranch.sub("Equipment Drawing");
      if (linkedDrawings.length > 0) {
        // The FIRST drawing page carries the section heading, so the
        // heading can never be orphaned on the previous page.
        rleDrawingSectionHeading = `${drawingSubNum} Equipment Drawing`;
        await renderLinkedDrawingPages();
      } else {
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
        const dHead = `${drawingSubNum} Equipment Drawing`;
        const dH = doc.heightOfString(dHead, { width: rlaUsable });
        if (y + dH + 40 > pageMaxY) y = addNewPage();
        doc.text(dHead, MARGIN, y, { width: rlaUsable });
        y += dH + 8;
        doc.fillColor("#000");
        rlaNote("No equipment drawing has been linked to this report.", "#6B7280");
      }

      // ── 3.3 EQUIPMENT TECHNICAL DATA (the Design Data table) ──
      const techSubNum = rlaCalcBranch.sub("Equipment Technical Data");
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
      const techHead = `${techSubNum} Equipment Technical Data`;
      const techH = doc.heightOfString(techHead, { width: rlaUsable });
      // Heading-with-table rule: the heading moves to the next page
      // together with the table whenever the pair does not fit.
      if (y + techH + 120 > pageMaxY) y = addNewPage();
      doc.text(techHead, MARGIN, y, { width: rlaUsable });
      y += techH + 8;
      rlaTable([
        [
          { text: "Parameter", bold: true, bg: true, w: 42 },
          { text: "Symbol", bold: true, bg: true, w: 12, align: "center" },
          { text: "Value", bold: true, bg: true, w: 30 },
          { text: "Unit", bold: true, bg: true, w: 16, align: "center" },
        ],
        [{ text: "Shell Diameter", bold: true, bg: true, w: 42 }, { text: "D", bold: true, bg: true, w: 12, align: "center" }, { text: V(rlaState.design.shellDiameter), w: 30 }, { text: "mm", w: 16, align: "center" }],
        [{ text: "Shell Thickness", bold: true, bg: true, w: 42 }, { text: "t", bold: true, bg: true, w: 12, align: "center" }, { text: V(rlaState.design.shellThickness), w: 30 }, { text: "mm", w: 16, align: "center" }],
        [{ text: "Design Pressure", bold: true, bg: true, w: 42 }, { text: "P", bold: true, bg: true, w: 12, align: "center" }, { text: V(rlaState.design.designPressure), w: 30 }, { text: "MPa", w: 16, align: "center" }],
        [{ text: "Allowable Stress", bold: true, bg: true, w: 42 }, { text: "S", bold: true, bg: true, w: 12, align: "center" }, { text: V(rlaState.design.allowableStress), w: 30 }, { text: "MPa", w: 16, align: "center" }],
        [{ text: "Joint Efficiency", bold: true, bg: true, w: 42 }, { text: "E", bold: true, bg: true, w: 12, align: "center" }, { text: V(rlaState.design.jointEfficiency), w: 30 }, { text: "—", w: 16, align: "center" }],
        [{ text: "Corrosion Allowance", bold: true, bg: true, w: 42 }, { text: "CA", bold: true, bg: true, w: 12, align: "center" }, { text: V(rlaState.design.corrosionAllowance), w: 30 }, { text: "mm", w: 16, align: "center" }],
      ]);

      // ── 3.4 REFERENCE STANDARD ──
      rleTextSection(rlaCalcBranch.sub("Reference Standard"), "Reference Standard", rleReferenceStandard);
      // ── 3.5 SCOPE OF INSPECTION ──
      rleTextSection(rlaCalcBranch.sub("Scope of Inspection"), "Scope of Inspection", rleScopeText);

      // ── 3.6 SITE OBSERVATION + THE INSPECTION METHODS ──
      // The bodies allocate their third-level numbers (3.6.1 … 3.6.6) from
      // the Site Observation sub number in print order.
      await renderRleSiteObservationBody();      // 3.6 + 3.6.1 API Visual Inspection
      await renderVesselUtmBody();               // 3.6.2 UT
      await renderPhotosGallery(utGalleryPhotos, "Photographs", false);
      await renderVesselWeldScanBody();          // 3.6.3 Weld Scan
      await renderPhotosGallery(wsGalleryPhotos, "Photographs", false);
      await renderVesselMptBody();               // 3.6.4 MPT
      await renderPhotosGallery(mptGalleryPhotos, "Photographs", true);
      await renderVesselDptBody();               // 3.6.5 DPT
      await renderPhotosGallery(dptGalleryPhotos, "Photographs", true);
      renderRleHardnessBody();                   // 3.6.6 Hardness Testing
      await renderPhotosGallery(hardGalleryPhotos, "Photographs", true);
    };

    await renderRleResultsBody();
    // 3. REMNANT LIFE CALCULATION — 3.1 … 3.6.6 all render inside this
    // body; "4. Certification" follows (the certificate section below).
    await renderRleRemnantLifeBody();
  }

  // ═══════════════════════════════════════════════════════════════
  // 7. PHOTOGRAPHS (gallery) — after the measurement table, before
  // certification.
  // Sequential layout: render photos one at a time, tracking the current
  // column position within the row and the current row Y position.
  // When a photo + caption doesn't fit in the remaining space, move the
  // ENTIRE photo (image + caption) to the next page — never split.
  // ═══════════════════════════════════════════════════════════════
  // DPT and MPT reports (Piping / Vessel / Tank) use the light-blue
  // DPT gallery variant: the "Inspection Photographs" heading above the
  // layout and caption-only cells with "Figure N:" numbering (blank strip
  // when no caption was entered — never the filename). Other report
  // types (UT / Weld Scan / Visual) keep their existing gallery layout.
  const isDptGallery =
    reportType === "PIPELINE_DPT" || reportType === "VESSEL_DPT" || reportType === "TANK_DPT" ||
    reportType === "PIPELINE_MPT" || reportType === "VESSEL_MPT" || reportType === "TANK_MPT";
  // The shared gallery renders ONCE here for every non-combined report —
  // same heading, same variant, same position in the flow as before.
  if (reportType !== "VESSEL_COMBINED" && reportType !== "RLE") {
    const photoTitle =
      reportType === "VESSEL_UTM"
        ? "Photographs – During UT Thickness Measurement"
        : "Inspection Photographs";
    await renderPhotosGallery(allPhotos, photoTitle, isDptGallery);
  }

  // ═══════════════════════════════════════════════════════════════
  // ═══════════════════════════════════════════════════════════════
  // 8. CERTIFICATION SECTION — after inspection photographs.
  // Layout rules (continuous sequence across BOTH certificate
  // categories):
  //   - Equipment/Instrument certificates and Personnel/Inspector
  //     certificates form ONE continuous sequence in upload order.
  //     Pages are filled two certificates at a time ACROSS the
  //     category boundary — a category change never starts a new page.
  //   - Maximum TWO certificates per A4 portrait page: first in the
  //     upper half, second in the lower half. An odd total leaves the
  //     final certificate alone in the upper half of the last page.
  //     Pages are generated automatically as required.
  //   - Each certificate carries its OWN heading immediately above it
  //     (Instrument Calibration Certificate / NDT Level 3 Certificate /
  //     NDT Level 2 Certificate / Inspector Certificate). Two different
  //     headings on one page are drawn separately, one per slot —
  //     headings are never merged or reused between certificates.
  //   - The numbered category sub-heading (e.g. "N.1 Instrument
  //     Calibration") travels with the FIRST certificate of its
  //     category, wherever the continuous flow places it (even in the
  //     lower half of a page).
  //   - The optional manual caption is drawn under the certificate's
  //     heading; the caption line is reserved even when blank.
  //     Uploaded filenames / document names are never used as captions
  //     or headings.
  //   - No automatic bracketed numbering is added in this section.
  //   - Aspect ratio is always preserved (fit — never stretch or
  //     crop); each certificate is centred inside its half-page slot
  //     with consistent margins.
  //   - Multi-page PDF certificates: page 1 occupies the slot, the
  //     remaining pages continue on their own full-area pages (heading
  //     + caption repeated), and the next certificate starts on a fresh
  //     page. Every uploaded certificate appears exactly once.
  //   - No blank pages when no certificates are uploaded.
  // ═══════════════════════════════════════════════════════════════
  if (certificates.length > 0) {
    // ALL report types use the ONE continuous two-per-page certificate
    // flow below — every certificate gets the same half-page slot and
    // layout; a final lone certificate occupies the TOP half at the
    // same size (bottom half empty), never a full-page enlargement.
    // ONE continuous sequence: Equipment certificates first (upload
    // order), then Personnel certificates (upload order — no NDT-level
    // reordering). `certificates` is already sorted by category, then
    // sortOrder, so each filtered list preserves upload order.
    const flowCerts: Array<typeof certificates[0]> = [
      ...certificates.filter((c) => c.category === "EQUIPMENT"),
      ...certificates.filter((c) => c.category === "PERSONNEL"),
    ];
    const certBranch = makeTocBranch("Certification");

    const CERT_SUBHEAD_H = 22; // category sub-heading line (bold 14pt) — first cert of a category only
    const CERT_HEADING_H = 18; // per-certificate heading line (bold 11pt)
    const CERT_CAPTION_H = 18; // manual caption line (italic 10pt); reserved even when blank
    const CERT_GAP = 24;       // vertical gap between the two certificates
    // UNIFORM SLOT GEOMETRY: the overhead below is reserved in EVERY slot
    // (even when the category sub-heading is absent) and the image area is
    // a fixed height, so every certificate renders at the SAME size on
    // every page — including a lone final certificate in the top half.
    const CERT_SLOT_OVERHEAD = CERT_SUBHEAD_H + CERT_HEADING_H + CERT_CAPTION_H; // 58
    const certFirstPageTop = contentTopY + 44; // page 1 also carries the section main heading
    const certSlotH = Math.floor((pageMaxY - certFirstPageTop - CERT_GAP) / 2); // half-page slot
    const certImgH = Math.max(40, certSlotH - CERT_SLOT_OVERHEAD); // fixed image height

    // Per-certificate heading. Derived from the certificate's category /
    // upload section — NEVER from the uploaded filename or document name.
    const certHeadingLabel = (cert: typeof certificates[0]): string => {
      const t = (cert.title || "").trim();
      if (cert.category === "PERSONNEL") {
        if (t.includes("NDT Level 3")) return "NDT Level 3 Certificate";
        if (t.includes("NDT Level 2")) return "NDT Level 2 Certificate";
        return "Inspector Certificate";
      }
      return "Instrument Calibration Certificate";
    };

    // Returns the numbered category sub-heading when this certificate is
    // the FIRST of its category in the flow (and registers the TOC entry
    // on exactly the page where the heading is drawn); null afterwards.
    const pendingSectionHeads: Record<string, boolean> = { EQUIPMENT: true, PERSONNEL: true };
    const sectionHeadingFor = (cert: typeof certificates[0]): string | null => {
      if (!pendingSectionHeads[cert.category]) return null;
      pendingSectionHeads[cert.category] = false;
      const label = cert.category === "EQUIPMENT" ? "Instrument Calibration" : "Inspector Certificates";
      return `${certBranch.sub(label)} ${label}`;
    };

    // Draw ONE certificate inside a rectangular slot: optional category
    // sub-heading, then the certificate's own heading, then the manual
    // caption line, then the certificate image centred in the remaining
    // area. Returns the number of extra pages a multi-page PDF
    // certificate produced (those were drawn on their own pages).
    const drawCertSlot = async (
      cert: typeof certificates[0],
      slotX: number,
      slotY: number,
      slotW: number,
      imgH: number,
      sectionHeading: string | null,
    ): Promise<number> => {
      // The category sub-heading (when this is the first certificate of its
      // category) sits in a band that is RESERVED in every slot — slots
      // without a sub-heading keep the band blank so every certificate's
      // heading, caption and image line up at identical offsets.
      if (sectionHeading) {
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
        doc.text(sectionHeading, slotX, slotY, { width: slotW });
      }
      // The certificate's own heading — immediately above it, centred.
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text(certHeadingLabel(cert), slotX, slotY + CERT_SUBHEAD_H, { width: slotW, align: "center" });
      // Manual caption only — never the filename; when no caption was
      // entered the area stays blank but remains reserved so slots stay
      // aligned.
      const certCaption = (cert.caption ?? "").trim();
      if (certCaption) {
        doc.font(FONT_ITALIC).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text(certCaption, slotX, slotY + CERT_SUBHEAD_H + CERT_HEADING_H + 1, { width: slotW, align: "center" });
        doc.fillColor("#000");
      }

      // FIXED image area — identical for every certificate in the report.
      const imgY = slotY + CERT_SLOT_OVERHEAD;
      const imageH = Math.max(40, imgH);
      // Light border around the certificate's image area
      doc.rect(slotX, imgY, slotW, imageH).stroke("#ddd");

      const certPath = resolveStoredFile(cert.filePath);
      if (!certPath) {
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#999");
        doc.text(`[File missing: ${cert.fileName}]`, slotX, imgY + imageH / 2, { width: slotW, align: "center" });
        doc.fillColor("#000");
        return 0;
      }

      const ext = (cert.fileExtension || "").toLowerCase();
      if (ext === ".pdf") {
        // Rasterize each page of the PDF certificate
        const pageBuffers = await rasterizePdfPages(certPath);
        if (pageBuffers.length === 0) {
          doc.fillColor("#999").fontSize(FONT_SIZE_BODY).font(FONT_REGULAR);
          doc.text("[Could not rasterize PDF certificate]", slotX, imgY + imageH / 2, { width: slotW, align: "center" });
          doc.fillColor("#000");
          return 0;
        }
        // Page 1 of the PDF certificate goes into the slot
        try {
          doc.image(pageBuffers[0], slotX, imgY, { fit: [slotW, imageH], align: "center", valign: "center" });
        } catch {}
        // Remaining pages of the SAME PDF certificate: full-area pages with
        // the certificate's heading + caption repeated above each one.
        for (let p = 1; p < pageBuffers.length; p++) {
          addNewPage();
          let fy = contentTopY;
          doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
          doc.text(certHeadingLabel(cert), MARGIN, fy, { width: usableW, align: "center" });
          fy += CERT_HEADING_H;
          if (certCaption) {
            doc.font(FONT_ITALIC).fontSize(FONT_SIZE_BODY).fillColor("#000");
            doc.text(certCaption, MARGIN, fy + 1, { width: usableW, align: "center" });
            doc.fillColor("#000");
          }
          fy += CERT_CAPTION_H;
          doc.font(FONT_REGULAR).fontSize(8).fillColor(CONTENT_TEXT);
          doc.text(`Page ${p + 1} of ${pageBuffers.length}`, MARGIN, fy, { width: usableW, align: "center" });
          doc.fillColor("#000");
          const fullY = fy + 14;
          const fullH = pageMaxY - fullY;
          doc.rect(MARGIN, fullY, usableW, fullH).stroke("#ddd");
          try {
            doc.image(pageBuffers[p], MARGIN, fullY, { fit: [usableW, fullH], align: "center", valign: "center" });
          } catch {}
        }
        return pageBuffers.length - 1;
      }
      if ([".png", ".jpg", ".jpeg"].includes(ext)) {
        try {
          const imgBuf = await loadEmbeddableImage(certPath);
          if (!imgBuf) throw new Error("unreadable image");
          doc.image(imgBuf, slotX, imgY, { fit: [slotW, imageH], align: "center", valign: "center" });
        } catch {
          doc.fillColor("#999").fontSize(FONT_SIZE_BODY).font(FONT_REGULAR);
          doc.text("[Could not embed image]", slotX, imgY + imageH / 2, { width: slotW, align: "center" });
          doc.fillColor("#000");
        }
        return 0;
      }
      return 0;
    };

    // Walk the continuous sequence two certificates at a time. A pair may
    // straddle the category boundary (e.g. the last Equipment certificate
    // in the upper half and the first Personnel certificate in the lower
    // half of the same page) — the category change never forces a new page.
    // RLA (client correction): certificates no longer force a fresh first
    // page. If the preceding section leaves MORE than half a page of
    // usable space, the FIRST complete certificate (its full fixed slot —
    // heading, caption and image area — never a partial one) is placed on
    // the current page under the section heading, and the remaining
    // certificates continue two-per-page from a fresh page. Every other
    // report type keeps the fresh-page-per-pair rule. A certificate is
    // never split across pages and never resized.
    let certFlowStart = 0;
    if (reportType === "RLE" && flowCerts.length > 0) {
      const certHeadingH = 26;
      const remainingBefore = pageMaxY - y;
      if (remainingBefore >= certHeadingH + certSlotH + 8) {
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_MAIN).fillColor("#000");
        doc.text(`${certBranch.main()}. Certification`, MARGIN, y, { width: usableW });
        doc.fillColor("#000");
        await drawCertSlot(flowCerts[0], MARGIN, y + certHeadingH, usableW, certImgH, sectionHeadingFor(flowCerts[0]));
        certFlowStart = 1;
      }
    }
    for (let start = certFlowStart; start < flowCerts.length; start += 2) {
      addNewPage();
      const isFirstPage = start === 0;
      if (isFirstPage) {
        // Section main heading on the FIRST certificate page (never alone).
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_MAIN).fillColor("#000");
        doc.text(`${certBranch.main()}. Certification`, MARGIN, contentTopY, { width: usableW });
      }
      // Slot tops: page 1 starts below the main heading; later pages start
      // at contentTopY. The slot size and image height are FIXED constants,
      // so a certificate never changes size between (or within) pages — a
      // lone final certificate occupies the TOP half at the same size as
      // every other certificate and the bottom half stays empty.
      const slotTop = isFirstPage ? certFirstPageTop : contentTopY;
      const pair = flowCerts.slice(start, start + 2);
      const twoUp = pair.length === 2;

      // First certificate of the pair (upper half)
      const extraPages = await drawCertSlot(pair[0], MARGIN, slotTop, usableW, certImgH, sectionHeadingFor(pair[0]));
      if (!twoUp) continue; // odd total → final certificate alone in the upper half
      if (extraPages > 0) {
        // The first certificate's extra PDF pages consumed the rest of this
        // page — the second certificate starts on a fresh page, top half,
        // same fixed size.
        addNewPage();
        await drawCertSlot(pair[1], MARGIN, contentTopY, usableW, certImgH, sectionHeadingFor(pair[1]));
      } else {
        // Second certificate (lower half)
        const slot2Y = slotTop + certSlotH + CERT_GAP;
        await drawCertSlot(pair[1], MARGIN, slot2Y, usableW, certImgH, sectionHeadingFor(pair[1]));
      }
    }
    // After certificates, set y to pageMaxY so any following
    // content starts on a fresh page.
    y = pageMaxY;
  }
  // ── OVERRIDE NOTE ──
  if (report.overrideReason) {
    y += 60;
    doc.font(FONT_BOLD).fontSize(8).fillColor("#a00");
    doc.text("Override Applied (Recorded):", MARGIN, y, { width: 200 });
    doc.font(FONT_REGULAR).fillColor("#000").fontSize(7);
    doc.text(report.overrideReason, MARGIN + 140, y, {
      width: pageW - 2 * MARGIN - 140,
    });
  }

  // NOTE: The sign-off is now on the first page (after the info grid),
  // not at the end of the document. See the "SIGN-OFF" block above.

  // Pass 1 only: report how many pages the collected ToC entries occupy
  // with the exact layout the draw pass uses — the caller re-reserves
  // that many pages and re-renders until the reservation matches.
  if (!tocData && tocOpts?.stats) {
    tocOpts.stats.tocPagesNeeded = simulateTocPages();
  }

  doc.end();
}

// ─── PHOTO CELL HELPER ───
// Draws a single photo cell: bordered rectangle, fitted image (centered,
// aspect ratio preserved), and caption below — all within a fixed-size
// cell. No overlap with adjacent cells.

// Height of the caption strip that sits ABOVE each photograph.
const PHOTO_CAPTION_STRIP_H = 16;

/** Title Case ("Camel Case") for display: first letter of every word
 *  capitalised, the rest of each word kept exactly as typed (acronyms like
 *  UT / DAC are preserved). */
function titleCaseCaption(s: string): string {
  return s.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1));
}

export function drawPhotoCell(
  doc: Doc,
  photo: ReportPhoto,
  x: number,
  y: number,
  photoW: number,
  photoH: number,
  fontRegular: string,
  preBuf?: Buffer | null,
  opts?: { figureNo?: number; hideFilenameFallback?: boolean; captionStripH?: number; combinedBorder?: boolean; autoFigureCaption?: boolean; centeredCaption?: boolean; captionFontSize?: number; captionBelow?: boolean },
) {
  // Caption strip height: 16pt by default; DPT report galleries pass a
  // taller strip (captionStripH) so the figure caption keeps a small,
  // consistent vertical gap above the photograph and never touches it.
  const stripH = opts?.captionStripH ?? PHOTO_CAPTION_STRIP_H;
  // captionBelow (Metro galleries): the caption strip sits BELOW the
  // photograph instead of above it — the total cell height (stripH +
  // photoH) and the combined border are unchanged, so callers that keep
  // the default layout are unaffected.
  const below = opts?.captionBelow === true;
  // Layout per spec: the caption strip occupies the TOP of the cell and the
  // photograph sits BELOW it, inside a bordered box of `photoH` points.
  // Total cell height = stripH + photoH.
  const imgY = below ? y + 2 : y + stripH;
  const capY = below ? y + photoH : y;

  // 1. Fill the whole cell with white first — handles transparent PNGs and
  //    gives a consistent background regardless of the image's own one.
  doc.rect(x, y, photoW, stripH + photoH).fill("#ffffff");

  // 2. Caption ABOVE the image. DPT galleries pass hideFilenameFallback:
  //    only the user-entered caption is shown (blank strip when empty —
  //    never the filename, a placeholder or a default label), optionally
  //    numbered "Figure N:". Other report types keep the filename fallback.
  doc.font(fontRegular).fontSize(opts?.captionFontSize ?? FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
  // Captions print in Title Case ("Camel Case"); the stored caption text
  // is never modified — this is display formatting only.
  let caption = titleCaseCaption((photo.caption ?? "").trim());
  if (!caption && !opts?.hideFilenameFallback) caption = photo.fileName || "";
  const maxCaptionW = photoW;
  // Figure numbering is a SEPARATE element from the caption: "Figure N" is
  // drawn as its own label and the caption text beside it, so changing the
  // figure number never alters the caption text itself. All text is drawn
  // WITHOUT `width`/LineWrapper: a caption near the page bottom must never
  // trigger pdfkit's automatic page-break (which would silently move the
  // current page and misplace the following cells).
  if (below) {
    // Caption BELOW the photograph, one centred line: the bold standard
    // figure label ("Figure N"), or "Figure N: <custom caption>" when the
    // user entered one — an uploaded filename is never displayed and an
    // empty caption shows only the figure number. Long captions truncate
    // with an ellipsis so the strip never wraps or overlaps the photo.
    doc.font(fontRegular).fontSize(opts?.captionFontSize ?? FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
    const numText = opts?.figureNo ? `Figure ${opts.figureNo}` : "";
    let capDisp = caption;
    if (numText && capDisp) {
      const maxCapW = photoW - 8 - doc.font(FONT_BOLD).widthOfString(numText) - doc.font(fontRegular).widthOfString(": ");
      if (doc.font(fontRegular).widthOfString(capDisp) > maxCapW) {
        const charsToKeep = Math.floor((maxCapW / Math.max(1, doc.font(fontRegular).widthOfString(capDisp))) * capDisp.length);
        capDisp = capDisp.slice(0, Math.max(1, charsToKeep - 1)) + "…";
      }
    }
    const sepW = numText && capDisp ? doc.font(fontRegular).widthOfString(": ") : 0;
    const numW = numText ? doc.font(FONT_BOLD).widthOfString(numText) : 0;
    const capW = capDisp ? doc.font(fontRegular).widthOfString(capDisp) : 0;
    const startX = x + (photoW - (numW + sepW + capW)) / 2;
    const textY = capY + 3;
    if (numText) {
      doc.font(FONT_BOLD).text(numText, startX, textY, { lineBreak: false });
    }
    if (capDisp) {
      doc.font(fontRegular).text(capDisp, startX + numW + sepW, textY, { lineBreak: false });
    }
    doc.fillColor("#000");
  } else if (opts?.figureNo) {
    const numText = `Figure ${opts.figureNo}`;
    if (opts?.centeredCaption) {
      // Centred two-line strip: the figure number centred on its own line
      // and the caption centred beneath it (Title Case). Long captions
      // truncate with an ellipsis; the photograph below stays unchanged.
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.text(numText, x + (photoW - doc.widthOfString(numText)) / 2, capY + 3, { lineBreak: false });
      if (caption) {
        doc.font(fontRegular).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
        let disp = caption;
        if (doc.widthOfString(disp) > photoW - 8) {
          const charsToKeep = Math.floor(
            ((photoW - 8) / Math.max(1, doc.widthOfString(disp))) * disp.length,
          );
          disp = disp.slice(0, Math.max(1, charsToKeep - 1)) + "…";
        }
        doc.text(disp, x + (photoW - doc.widthOfString(disp)) / 2, capY + 18, { lineBreak: false });
      }
      doc.fillColor("#000");
    } else {
    const numW = doc.widthOfString(numText);
    if (caption) {
      const capLeft = x + 4 + numW + 10;
      const capMaxW = Math.max(20, maxCaptionW - (capLeft - x) - 4);
      let disp = caption;
      if (doc.widthOfString(disp) > capMaxW) {
        const charsToKeep = Math.floor(
          (capMaxW / Math.max(1, doc.widthOfString(disp))) * disp.length,
        );
        disp = disp.slice(0, Math.max(1, charsToKeep - 1)) + "…";
      }
      doc.text(numText, x + 4, capY + 3, { lineBreak: false });
      const dispW = doc.widthOfString(disp);
      const capX2 = dispW >= capMaxW ? capLeft : capLeft + Math.max(0, (capMaxW - dispW) / 2);
      doc.text(disp, capX2, capY + 3, { lineBreak: false });
    } else {
      // No caption entered: only the automatic figure number — centred,
      // never a filename or a placeholder.
      doc.text(numText, x + (maxCaptionW - numW) / 2, capY + 3, { lineBreak: false });
    }
    doc.fillColor("#000");
    }
  } else {
    if (doc.widthOfString(caption) > maxCaptionW) {
      const charsToKeep = Math.floor(
        (maxCaptionW / Math.max(1, doc.widthOfString(caption))) * caption.length,
      );
      caption = caption.slice(0, Math.max(1, charsToKeep - 1)) + "…";
    }
    const capW = doc.widthOfString(caption);
    const capX = capW >= maxCaptionW ? x : x + (maxCaptionW - capW) / 2;
    doc.text(caption, capX, capY + 3, { lineBreak: false });
    doc.fillColor("#000");
  }

  // 3. Embed the image (fitted, centered, aspect ratio preserved) in the
  //    area BELOW the caption. A 2pt inset keeps the border crisp.
  const photoPath = resolveStoredFile(photo.filePath);
  if (photoPath && (preBuf !== undefined ? preBuf : existsSync(photoPath))) {
    try {
      const imgBuf = preBuf !== undefined ? preBuf : readFileSync(photoPath);
      if (!imgBuf) throw new Error("unreadable");
      doc.image(imgBuf, x + 2, imgY + 2, {
        fit: [photoW - 4, photoH - 4],
        align: "center",
        valign: "center",
      });
    } catch {
      doc.fillColor("#999").fontSize(7).font(fontRegular);
      doc.text("[Image Unreadable]", x + 4, imgY + photoH / 2 - 5, {
        width: photoW - 8, align: "center",
      });
      doc.fillColor("#000");
    }
  } else {
    doc.fillColor("#999").fontSize(7).font(fontRegular);
    doc.text(`[File Missing: ${photo.fileName}]`, x + 4, imgY + photoH / 2 - 5, {
      width: photoW - 8, align: "center",
    });
    doc.fillColor("#000");
  }

  // 4. Draw the image-box border ON TOP so it's always visible (a clean
  //    dark grey border, consistent with the table styling).
  //    Tank / Vessel reports use ONE combined border around the WHOLE cell
  //    (caption strip + photograph together in a single bordered box — the
  //    caption is not a separate box); other report types keep the border
  //    around the image area only.
  if (opts?.combinedBorder) {
    doc.rect(x, y, photoW, stripH + photoH).stroke(TABLE_OUTER_BORDER);
  } else {
    // Border around the image area only: below the caption strip (default)
    // or at the top of the cell when the caption sits underneath.
    doc.rect(x, below ? y : imgY, photoW, photoH).stroke(TABLE_OUTER_BORDER);
  }
  doc.fillColor("#000");
}

// ─── DRAWING PAGE HELPERS ───
// Layout per the client spec: the shared company page header (drawn by
// addNewPage → drawPageHeader) is kept; NO drawing metadata (title /
// drawing number / revision / type / client-plant line) is drawn; the
// editable caption sits directly ABOVE the drawing; the page footer
// carries only the page number (drawFooter). Nothing else.

/** Default caption for the Nth drawing ("Drawing 1", "Drawing 2", …). */
// VBT drawing page (Part 9.3 / 9.4 — VBT report family ONLY; every other
// report family keeps drawDrawingImagePage exactly as before):
//   • bold "Drawing N – Caption" heading, centred above the image
//   • image fitted inside the printable area, centred horizontally AND
//     vertically (landscape and portrait originals alike, aspect ratio
//     preserved — never stretched, distorted or cropped)
//   • a neat professional border with consistent thickness and padding
//     around the drawing, consistent across all drawing pages
//   • proper top / bottom / left / right margins — nothing overlaps the
//     footer or page number
function drawVbtDrawingPage(
  doc: Doc,
  drawing: LinkedDrawing,
  imgBuf: Buffer,
  headingText: string,
  pageW: number,
  pageH: number,
  contentTop: number,
) {
  const headingH = 32;
  const availW = pageW - 2 * MARGIN;
  const availH = pageH - contentTop - MARGIN - headingH;
  const areaX = MARGIN;
  const areaY = contentTop + headingH;

  // Bold heading, centred above the drawing.
  doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY + 1).fillColor("#000");
  const headW = doc.widthOfString(headingText);
  doc.text(headingText, MARGIN + (availW - headW) / 2, contentTop + 6, { lineBreak: false });
  doc.fillColor("#000");

  // Determine intrinsic image dimensions and fit, preserving aspect ratio,
  // centred inside the available area (fitInside centres on both axes).
  const dims = imageSize(imgBuf, doc);
  const fit = fitInside(dims.w, dims.h, availW, availH);

  // Professional border around the drawing — consistent 1pt line with a
  // fixed padding, identical on every drawing page.
  const pad = 12;
  doc.lineWidth(1);
  doc.rect(areaX + fit.x - pad, areaY + fit.y - pad, fit.w + 2 * pad, fit.h + 2 * pad).stroke("#8a8a8a");

  try {
    doc.image(imgBuf, areaX + fit.x, areaY + fit.y, { width: fit.w, height: fit.h });
  } catch (err) {
    doc.fillColor("#999").fontSize(FONT_SIZE_BODY).font(FONT_REGULAR);
    doc.text(
      `[Could not embed image: ${(err as Error).message}]`,
      areaX + 20, areaY + availH / 2 - 10,
      { width: availW - 40, align: "center" },
    );
    doc.fillColor("#000");
  }
}

function drawDrawingImagePage(
  doc: Doc,
  drawing: LinkedDrawing,
  imgBuf: Buffer,
  captionText: string,
  pageW: number,
  pageH: number,
  contentTop: number,
  sectionHeading?: string,
  utHeading?: string,
  utCaption?: string,
) {
  // UT drawing pages (Pipeline / Vessel / Tank UT): the automatic drawing
  // heading ("Drawing 1") sits on its OWN line and the custom caption is
  // rendered directly BELOW it on separate line(s) — never side by side.
  // The drawing itself prints slightly smaller than the full content area
  // ( DrawingScale of the available box), centred on the page, aspect
  // ratio preserved (landscape and portrait alike), with a neat border
  // hugging the fitted image. Other drawing-carrying report families keep
  // the previous layout unchanged.
  const isUtLayout = typeof utHeading === "string";
  const captionH = isUtLayout ? utCaptionBlockH(utCaption) : 22;
  const headingH = sectionHeading ? 24 : 0;
  const availW = pageW - 2 * MARGIN;
  const availH = pageH - contentTop - MARGIN - captionH - headingH;
  const boxX = MARGIN;
  const boxY = contentTop + captionH + headingH;
  if (sectionHeading) {
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
    doc.text(sectionHeading, MARGIN, contentTop + 2, { lineBreak: false });
    doc.fillColor("#000");
  }

  if (isUtLayout) {
    // Heading line: automatic numbering, centred, on its own line.
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
    doc.text(utHeading!, MARGIN, contentTop + headingH + 2, {
      width: availW, align: "center", lineBreak: false,
    });
    // Caption line(s) directly BELOW the heading — visually subordinate
    // (regular weight, smaller size), up to two lines, then ellipsis.
    const cap = (utCaption ?? "").trim();
    if (cap) {
      doc.font(FONT_REGULAR).fontSize(UT_CAPTION_FONT).fillColor("#000");
      doc.text(cap, MARGIN, contentTop + headingH + UT_HEAD_LINE_H + 2, {
        width: availW,
        align: "center",
        height: UT_CAPTION_MAX_LINES * (UT_CAPTION_FONT + 4),
        ellipsis: true,
        lineGap: 1,
      });
    }
    doc.fillColor("#000");
  } else {
    // Caption directly ABOVE the drawing. Drawn with the lineBreak:false
    // trick (no width → no LineWrapper page-break check) so text near the
    // page bottom can never spawn a phantom page.
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
    const capW = doc.widthOfString(captionText);
    const capX = MARGIN + (availW - capW) / 2;
    doc.text(captionText, capX, contentTop + headingH + 2, { lineBreak: false });
    doc.fillColor("#000");
  }

  if (isUtLayout) {
    // Slightly smaller drawing area: shrink the available box to
    // DRAWING_SCALE of its size and centre it on the page.
    const drawAreaW = availW * DRAWING_SCALE;
    const drawAreaH = availH * DRAWING_SCALE;
    const areaX = boxX + (availW - drawAreaW) / 2;
    const areaY = boxY + (availH - drawAreaH) / 2;

    // Determine intrinsic image dimensions and fit preserving aspect ratio
    const dims = imageSize(imgBuf, doc);
    const fit = fitInside(dims.w, dims.h, drawAreaW, drawAreaH);

    // Neat border hugging the fitted image (small padding), so landscape
    // and portrait drawings each get a tidy frame around the picture.
    try {
      doc.rect(areaX + fit.x - UT_DRAW_PAD, areaY + fit.y - UT_DRAW_PAD,
        fit.w + UT_DRAW_PAD * 2, fit.h + UT_DRAW_PAD * 2).stroke("#ddd");
      doc.image(imgBuf, areaX + fit.x, areaY + fit.y, { width: fit.w, height: fit.h });
    } catch (err) {
      // If pdfkit can't decode the buffer, show a clear message
      doc.fillColor("#999").fontSize(FONT_SIZE_BODY).font(FONT_REGULAR);
      doc.text(
        `[Could not embed image: ${(err as Error).message}]`,
        areaX + 20, areaY + drawAreaH / 2 - 10,
        { width: drawAreaW - 40, align: "center" },
      );
      doc.fillColor("#000");
    }
    return;
  }

  // Image area (faint outline so the printable area is visible)
  doc.rect(boxX, boxY, availW, availH).stroke("#ddd");

  // Determine intrinsic image dimensions and fit preserving aspect ratio
  const dims = imageSize(imgBuf, doc);
  const fit = fitInside(dims.w, dims.h, availW, availH);

  // Draw image centered inside the box
  try {
    doc.image(imgBuf, boxX + fit.x, boxY + fit.y, { width: fit.w, height: fit.h });
  } catch (err) {
    // If pdfkit can't decode the buffer, show a clear message
    doc.fillColor("#999").fontSize(FONT_SIZE_BODY).font(FONT_REGULAR);
    doc.text(
      `[Could not embed image: ${(err as Error).message}]`,
      boxX + 20, boxY + availH / 2 - 10,
      { width: availW - 40, align: "center" },
    );
    doc.fillColor("#000");
  }
}

// ── UT drawing-page layout constants (Pipeline / Vessel / Tank UT) ──
// The drawing prints slightly smaller than before: DRAWING_SCALE of the
// available content area (was 1.0), centred on the page.
const DRAWING_SCALE = 0.9;
const UT_HEAD_LINE_H = 16;              // "Drawing N" heading line height
const UT_CAPTION_FONT = 10;             // caption font — subordinate to heading
const UT_CAPTION_MAX_LINES = 2;         // caption occupies at most two lines
const UT_DRAW_PAD = 4;                  // border padding around the fitted image
// Reserved caption block height: heading line + up to two caption lines.
function utCaptionBlockH(utCaption?: string): number {
  const cap = (utCaption ?? "").trim();
  return UT_HEAD_LINE_H + (cap ? UT_CAPTION_MAX_LINES * (UT_CAPTION_FONT + 4) : 0);
}

function drawDrawingPlaceholder(
  doc: Doc,
  drawing: LinkedDrawing,
  message: string,
  captionText: string,
  pageW: number,
  pageH: number,
  contentTop: number,
  sectionHeading?: string,
  utHeading?: string,
  utCaption?: string,
) {
  if (sectionHeading) {
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
    doc.text(sectionHeading, MARGIN, contentTop + 2, { lineBreak: false });
    doc.fillColor("#000");
  }
  const isUtLayout = typeof utHeading === "string";
  const availW = pageW - 2 * MARGIN;
  const captionH = isUtLayout ? utCaptionBlockH(utCaption) : 22;
  const boxY = contentTop + captionH;
  const boxH = pageH - contentTop - MARGIN - captionH;

  if (isUtLayout) {
    // UT layout: heading on its own line, caption below it (same split as
    // a real drawing page). With a section heading ("UT Drawings") the
    // drawing heading drops one line below it.
    const utHeadY = contentTop + (sectionHeading ? 24 : 0) + 2;
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
    doc.text(utHeading!, MARGIN, utHeadY, {
      width: availW, align: "center", lineBreak: false,
    });
    const cap = (utCaption ?? "").trim();
    if (cap) {
      doc.font(FONT_REGULAR).fontSize(UT_CAPTION_FONT).fillColor("#000");
      doc.text(cap, MARGIN, utHeadY + UT_HEAD_LINE_H, {
        width: availW,
        align: "center",
        height: UT_CAPTION_MAX_LINES * (UT_CAPTION_FONT + 4),
        ellipsis: true,
        lineGap: 1,
      });
    }
    doc.fillColor("#000");
  } else {
    // Caption above the placeholder box — same position as a real drawing
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
    const capW = doc.widthOfString(captionText);
    const capX = MARGIN + (availW - capW) / 2;
    doc.text(captionText, capX, contentTop + 2, { lineBreak: false });
    doc.fillColor("#000");
  }

  // Box
  doc.rect(MARGIN, boxY, availW, boxH).stroke("#ccc");
  doc.fillColor("#999").fontSize(FONT_SIZE_BODY).font(FONT_REGULAR);
  doc.text(message, MARGIN + 20, boxY + boxH / 2 - 30, {
    width: availW - 40, align: "center",
  });
  doc.fillColor("#000");
}

// ─── VISUAL OBSERVATION TABLE HELPERS ───
// These mirror drawTableHeader / drawMeasurementRow but for the visual
// inspection observation rows. The header uses the same clean engineering
// palette as the thickness table (no heavy colour accents).

function drawVisualTableHeader(doc: Doc, columns: Column[], colWidths: number[], y: number, pageW: number) {
  const usable = pageW - 2 * MARGIN;
  const headerH = 36;
  doc.rect(MARGIN, y, usable, headerH).fill(TABLE_HEADER_BG);
  doc.rect(MARGIN, y, usable, headerH).stroke(TABLE_OUTER_BORDER);
  let x = MARGIN;
  doc.font(TABLE_FONT_BOLD).fontSize(7.5).fillColor(TABLE_HEADER_FG);
  for (let i = 0; i < columns.length; i++) {
    const c = columns[i];
    const w = colWidths[i];
    if (i > 0) {
      doc.moveTo(x, y).lineTo(x, y + headerH).stroke(TABLE_INNER_BORDER);
    }
    const lines = c.header.split("\n");
    const lineH = 9;
    const totalH = lines.length * lineH;
    let ly = y + (headerH - totalH) / 2 + 1;
    for (const ln of lines) {
      doc.text(ln, x + 3, ly, { width: w - 6, align: "center" });
      ly += lineH;
    }
    x += w;
  }
  doc.fillColor("#000");
}

function drawVisualObservationRow(
  doc: Doc,
  o: VisualInspectionObservation,
  columns: Column[],
  colWidths: number[],
  y: number,
) {
  const rowH = 28;
  const usable = doc.page.width - 2 * MARGIN;
  doc.rect(MARGIN, y, usable, rowH).stroke(TABLE_OUTER_BORDER);
  let x = MARGIN;
  const cellPad = 4;
  doc.font(TABLE_FONT_REGULAR).fontSize(7.5).fillColor("#000");

  for (let i = 0; i < columns.length; i++) {
    const c = columns[i];
    const w = colWidths[i];
    let text = "";
    switch (c.key) {
      case "vPtNo":       text = o.pointNo; break;
      case "vLocation":   text = o.location ?? ""; break;
      case "vPipeCond":   text = o.pipelineCondition ?? ""; break;
      case "vExtSurf":    text = o.externalSurfaceCondition ?? ""; break;
      case "vCoatPaint":  text = o.coatingPaintCondition ?? ""; break;
      case "vCorrosion":  text = o.corrosionObserved ?? ""; break;
      case "vLeakage":    text = o.leakageObserved ?? ""; break;
      case "vDamage":     text = o.damageOrDeformation ?? ""; break;
      case "vSupports":   text = o.supportsHangersCondition ?? ""; break;
      case "vWeld":       text = o.weldJointCondition ?? ""; break;
      case "vInsulation": text = o.insulationCondition ?? ""; break;
      case "vFindings":   text = o.findings ?? ""; break;
      case "vRecs":       text = o.recommendations ?? ""; break;
      case "vComments":   text = o.inspectorComments ?? ""; break;
    }
    if (i > 0) {
      doc.moveTo(x, y).lineTo(x, y + rowH).stroke(TABLE_INNER_BORDER);
    }
    const maxW = w - 2 * cellPad;
    // Truncate with ellipsis if too long
    const wrapped = doc.widthOfString(text) > maxW
      ? text.slice(0, Math.floor((maxW / Math.max(1, doc.widthOfString(text))) * text.length)) + "…"
      : text;
    doc.text(wrapped, x + cellPad, y + (rowH - 10) / 2, {
      width: maxW, align: "left",
    });
    x += w;
  }
  doc.fillColor("#000");
}

// ─── CONDITION ASSESSMENT HELPER ───
// Renders the condition assessment fields as a labeled grid (single-line
// fields) followed by multi-line text blocks for the longer fields.
// Returns the new y cursor after drawing all fields.

function drawConditionAssessment(
  doc: Doc,
  report: any,
  startY: number,
  pageW: number,
  _pageH: number,
  margin: number,
  maxRowY: number,
  addNewPage: () => void,
  registerMain?: () => void,
): number {
  let y = startY;

  // Section heading
  if (y + 20 > maxRowY) { addNewPage(); y = margin; }
  if (registerMain) registerMain();
  doc.font(FONT_BOLD).fontSize(FONT_SIZE_MAIN).fillColor("#000");
  doc.text("Condition Assessment", margin, y, { width: pageW - 2 * margin, align: "left" });
  y += 22;

  // Single-line fields rendered as a 2-column label/value grid
  const singleLineFields: Array<[string, string | null | undefined]> = [
    ["Pipeline Age (years)", report.pipelineAgeYears != null ? String(report.pipelineAgeYears) : "—"],
    ["Service / Fluid", report.serviceFluid],
    ["Operating Condition", report.operatingCondition],
    ["Overall Condition Rating", report.overallConditionRating],
    ["Risk / Priority Level", report.riskPriorityLevel],
    ["Previous Inspection Reference", report.previousInspectionRef],
  ];

  const labelW = 180;
  const valueW = (pageW - 2 * margin - 2 * labelW) / 2;
  const minRowH = 16;
  const fontSizeInfo = FONT_SIZE_BODY;
  const cellPad = 4;

  for (let i = 0; i < singleLineFields.length; i += 2) {
    const left = singleLineFields[i];
    const right = singleLineFields[i + 1] ?? ["", "—"];

    doc.font(TABLE_FONT_BOLD).fontSize(fontSizeInfo);
    const leftLabelH = doc.heightOfString(left[0] ?? "", { width: labelW - 2 * cellPad });
    const rightLabelH = doc.heightOfString(right[0] ?? "", { width: labelW - 2 * cellPad });
    doc.font(TABLE_FONT_REGULAR).fontSize(fontSizeInfo);
    const leftValStr = left[1] ?? "—";
    const rightValStr = right[1] ?? "—";
    const leftValH = doc.heightOfString(leftValStr, { width: valueW - 2 * cellPad });
    const rightValH = doc.heightOfString(rightValStr, { width: valueW - 2 * cellPad });
    const rowH = Math.max(minRowH, Math.max(leftLabelH, leftValH, rightLabelH, rightValH) + cellPad * 2);

    if (y + rowH > maxRowY) { addNewPage(); y = margin; }

    // Left label
    doc.font(TABLE_FONT_BOLD).fontSize(fontSizeInfo).fillColor("#000");
    doc.rect(margin, y, labelW, rowH).stroke("#888");
    doc.text(left[0] ?? "", margin + cellPad, y + cellPad, { width: labelW - 2 * cellPad, align: "left" });
    // Left value
    doc.font(TABLE_FONT_REGULAR).fontSize(fontSizeInfo);
    doc.rect(margin + labelW, y, valueW, rowH).stroke("#888");
    doc.text(leftValStr, margin + labelW + cellPad, y + cellPad, { width: valueW - 2 * cellPad, align: "left" });

    // Right label
    const rightX = margin + labelW + valueW;
    doc.font(TABLE_FONT_BOLD).fontSize(fontSizeInfo);
    doc.rect(rightX, y, labelW, rowH).stroke("#888");
    doc.text(right[0] ?? "", rightX + cellPad, y + cellPad, { width: labelW - 2 * cellPad, align: "left" });
    // Right value
    doc.font(TABLE_FONT_REGULAR).fontSize(fontSizeInfo);
    doc.rect(rightX + labelW, y, valueW, rowH).stroke("#888");
    doc.text(rightValStr, rightX + labelW + cellPad, y + cellPad, { width: valueW - 2 * cellPad, align: "left" });

    y += rowH;
  }

  // Multi-line text blocks
  const multiLineFields: Array<[string, string | null | undefined]> = [
    ["Corrosion Condition", report.corrosionCondition],
    ["Damage Assessment", report.damageAssessment],
    ["Current Inspection Findings", report.currentInspectionFindings],
    ["Recommendations", report.recommendations],
    ["Next Inspection Recommendation", report.nextInspectionRecommendation],
  ];

  for (const [label, value] of multiLineFields) {
    const text = (value ?? "").trim();
    if (!text) continue;  // skip empty fields entirely
    // Rich values keep their formatting inside the bordered box; plain
    // values wrap exactly as before.
    const richSegsRaw = parseRt1(value);
    const sanitizedRich = richSegsRaw ? sanitizeRt1Segs(richSegsRaw) : null;
    const richSegs = sanitizedRich && sanitizedRich.length ? sanitizedRich : null;
    const boxW = pageW - 2 * margin - 8;
    const boxLineH = 12 * 1.28;
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
    const plainText = richSegs ? sanitizePlainBody(text) : text;
    const textH = richSegs
      ? richBlockHeight(doc, boxW, richSegs, 12, boxLineH)
      : doc.heightOfString(plainText, { width: boxW });
    const blockH = 18 + textH + 8;  // label + gap + text + bottom pad
    if (y + blockH > maxRowY) { addNewPage(); y = margin; }
    // Label
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
    doc.text(label, margin, y);
    y += 16;
    // Bordered text box
    doc.rect(margin, y, pageW - 2 * margin, textH + 8).stroke("#bbb");
    if (richSegs) {
      drawRichBlock(doc, margin + 4, y + 4, boxW, richSegs, 12, {
        lineH: boxLineH,
        maxY: maxRowY,
        onPageBreak: () => {
          addNewPage();
          return margin;
        },
      });
    } else {
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
      doc.text(plainText, margin + 4, y + 4, { width: boxW, align: "left" });
    }
    y += textH + 8 + 8;
  }

  return y;
}

// ─── DPT TABLE HELPERS ───
// Same clean engineering palette as the thickness and visual tables.
// The ONLY colour exception is the Result cell, which keeps its Accept
// (green tint) / Reject (red tint) colour coding because that conveys
// meaningful pass/fail information at a glance.

// Result cell colour coding (kept — meaningful pass/fail signal)
const DPT_RESULT_ACCEPT_BG = "#dcfce7";   // light green
const DPT_RESULT_ACCEPT_FG = "#166534";   // dark green
const DPT_RESULT_REJECT_BG = "#fee2e2";   // light red
const DPT_RESULT_REJECT_FG = "#991b1b";   // dark red


// ─── DPT SHARED TABLE RENDERERS (DPT redesign) ───
// The Piping / Vessel / Tank DPT branches render their parameter,
// consumable and results tables at 10 pt (per the DPT redesign) with
// word-wrapped cells and row heights that grow with the content — text
// is never truncated mid-word or clipped. These helpers are used ONLY by
// the three DPT branches; the MPT branches keep their own renderers.

// Round 19: table text uses the PARAGRAPH font everywhere — 12pt Geist
// (FONT_SIZE_BODY), never smaller than the description text.
const DPT_TABLE_FONT = FONT_SIZE_BODY;
const DPT_LINE_H = 15;

// Word-wrap a cell value into lines that fit maxW at the given font/size.
// Words longer than the column are hard-broken so nothing overflows.
function wrapPdfCellLines(doc: Doc, text: string, maxW: number, font: string, size: number): string[] {
  doc.font(font).fontSize(size);
  const src = (text ?? "").toString();
  if (!src.trim()) return [""];
  // An explicit "\n" inside a label is a FORCED line break ("Comp.\nType",
  // "Pipe\nSize", "12\nO'clock"): every segment wraps independently and the
  // segments always render on their own lines — never collapsed into one
  // line when they happen to fit (that made some clock headings stack while
  // others stayed on one line). Long single words still split without
  // hyphens; Component ID cells never reach this path (noWrap mode).
  const lines: string[] = [];
  for (const segment of src.split("\n")) {
    const words = segment.split(/\s+/).filter(Boolean);
    if (words.length === 0) { lines.push(""); continue; }
    let cur = "";
    for (const raw of words) {
      let word = raw;
      while (doc.widthOfString(word) > maxW && word.length > 1) {
        let cut = word.length - 1;
        while (cut > 1 && doc.widthOfString(word.slice(0, cut)) > maxW) cut--;
        if (cur) { lines.push(cur); cur = ""; }
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const test = cur ? cur + " " + word : word;
      if (doc.widthOfString(test) <= maxW || !cur) cur = test;
      else { lines.push(cur); cur = word; }
    }
    if (cur) lines.push(cur);
  }
  return lines.length ? lines : [""];
}

// 10 pt two-column DPT parameter table (label | value) — shared by the
// Piping / Vessel / Tank DPT branches.
// ─── 12pt TABLE PRIMITIVES (round 19) ───
// Every Piping / Vessel / Tank table uses the paragraph font (12pt Geist):
// text WRAPS (never truncates — a truncated value would hide report data),
// rows grow with the wrapped line count, and header rows size themselves
// from the wrapped heading lines.
const TABLE_BODY_FONT = FONT_SIZE_BODY; // 12pt — identical to paragraphs
const TABLE_BODY_LINE_H = 15;           // 1.25 × 12 — body line pitch
// UT Thickness Measurement Reading Tables (Pipeline thickness tables,
// Vessel "Component Measurements" readings, Tank course/plate readings)
// print at 10pt per report spec — table headings, column headings and
// entered measurement values alike. Strictly scoped to those tables;
// every other table keeps TABLE_BODY_FONT (12pt).
const UTM_READINGS_FONT = 10;
const UTM_READINGS_LINE_H = 12.5;       // 1.25 × 10 — matches gridRowMetrics line pitch

function gridHeaderHeight(doc: Doc, headers: string[], widths: number[], fontSz = TABLE_BODY_FONT): number {
  let maxLines = 1;
  for (let i = 0; i < headers.length; i++) {
    const lines = headers[i].split("\n").flatMap((seg) =>
      wrapPdfCellLines(doc, seg, Math.max(14, widths[i] - 6), TABLE_FONT_BOLD, fontSz));
    if (lines.length > maxLines) maxLines = lines.length;
  }
  return Math.max(26, maxLines * fontSz * 1.25 + 10);
}

function gridRowMetrics(
  doc: Doc,
  cells: string[],
  widths: number[],
  boldCols: number[],
  fontSz = TABLE_BODY_FONT,
  minRowH = 26,
) {
  const lineH = Math.max(12.5, fontSz * 1.25);
  const linesPer = cells.map((c, i) =>
    wrapPdfCellLines(doc, (c && String(c).trim()) || "—", Math.max(14, widths[i] - 6), boldCols.includes(i) ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR, fontSz));
  const rowH = Math.max(minRowH, Math.max(1, ...linesPer.map((l) => l.length)) * lineH + 8);
  return { linesPer, rowH, lineH };
}

function drawGridRow(
  doc: Doc,
  linesPer: string[][],
  widths: number[],
  y: number,
  rowH: number,
  lineH: number,
  aligns: Array<"left" | "center">,
  boldCols: number[],
  fontSz = TABLE_BODY_FONT,
  styles?: Array<{ bg?: string; fg?: string } | undefined>,
) {
  const usable = widths.reduce((a, b) => a + b, 0);
  doc.rect(MARGIN, y, usable, rowH).stroke(TABLE_OUTER_BORDER);
  let cx = MARGIN;
  for (let i = 0; i < linesPer.length; i++) {
    if (i > 0) doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke(TABLE_INNER_BORDER);
    const st = styles?.[i];
    if (st?.bg) {
      doc.save();
      doc.rect(cx, y, widths[i], rowH).fill(st.bg);
      doc.restore();
    }
    doc.font(boldCols.includes(i) ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR).fontSize(fontSz).fillColor(st?.fg ?? "#000");
    const lines = linesPer[i];
    let ly = y + (rowH - lines.length * lineH) / 2 + 1;
    for (const ln of lines) {
      doc.text(ln, cx + 4, ly, { width: Math.max(14, widths[i] - 6), align: aligns[i] ?? "left" });
      ly += lineH;
    }
    cx += widths[i];
  }
  doc.fillColor("#000");
}

function kvRowMetrics(
  doc: Doc,
  label: string,
  value: string,
  labelW: number,
  valueW: number,
  fontSz = TABLE_BODY_FONT,
) {
  const lineH = Math.max(12.5, fontSz * 1.3);
  const labelLines = wrapPdfCellLines(doc, label, Math.max(14, labelW - 8), TABLE_FONT_BOLD, fontSz);
  const valueLines = wrapPdfCellLines(doc, (value && value.trim()) || "—", Math.max(14, valueW - 8), TABLE_FONT_REGULAR, fontSz);
  const rowH = Math.max(22, Math.max(labelLines.length, valueLines.length) * lineH + 8);
  return { labelLines, valueLines, rowH, lineH };
}

function drawKvRow(
  doc: Doc,
  y: number,
  labelW: number,
  valueW: number,
  m: ReturnType<typeof kvRowMetrics>,
  fill = DPT_LABEL_BG,
  fontSz = TABLE_BODY_FONT,
) {
  const usable = labelW + valueW;
  doc.rect(MARGIN, y, labelW, m.rowH).fill(fill);
  doc.rect(MARGIN + labelW, y, valueW, m.rowH).fill("#ffffff");
  doc.rect(MARGIN, y, usable, m.rowH).stroke(TABLE_OUTER_BORDER);
  doc.moveTo(MARGIN + labelW, y).lineTo(MARGIN + labelW, y + m.rowH).stroke(TABLE_INNER_BORDER);
  doc.font(TABLE_FONT_BOLD).fontSize(fontSz).fillColor("#000");
  let ly = y + (m.rowH - m.labelLines.length * m.lineH) / 2 + 1;
  for (const ln of m.labelLines) {
    doc.text(ln, MARGIN + 4, ly, { width: Math.max(14, labelW - 8) });
    ly += m.lineH;
  }
  doc.font(TABLE_FONT_REGULAR).fontSize(fontSz).fillColor("#000");
  let vy = y + (m.rowH - m.valueLines.length * m.lineH) / 2 + 1;
  for (const ln of m.valueLines) {
    doc.text(ln, MARGIN + labelW + 4, vy, { width: Math.max(14, valueW - 8) });
    vy += m.lineH;
  }
  doc.fillColor("#000");
}

function drawDptProcedureTable(
  doc: Doc,
  rows: Array<[string, string | null]>,
  heading: string,
  accent: string,
  y: number,
  pageW: number,
  pageMaxY: number,
  addNewPage: () => number,
  // VESSEL_DPT passes { fontSize: FONT_SIZE_BODY } so the table text
  // matches the paragraph/description font exactly (same family, same
  // size). Without the option every other report keeps the existing
  // DPT_TABLE_FONT rendering unchanged.
  opts?: { fontSize?: number },
): number {
  const rowH = 22;
  if (y + 24 + rowH > pageMaxY) y = addNewPage();
  y += 6;
  doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(accent);
  doc.text(heading, MARGIN, y);
  doc.fillColor("#000");
  y += HEADING_TO_TABLE_TOP;
  const usable = pageW - 2 * MARGIN;
  const labelW = usable * 0.38;
  const valueW = usable - labelW;
  {
    // Labels AND values wrap (never truncate — a truncated value would
    // hide report data) and rows grow with the wrapped line count, so the
    // paragraph-size font keeps the same column widths without clipping.
    // Bold labels stay bold, regular values stay regular.
    const fontSz = opts?.fontSize ?? DPT_TABLE_FONT;
    const lineH = Math.max(DPT_LINE_H, fontSz * 1.3);
    for (const [label, value] of rows) {
      const labelLines = wrapPdfCellLines(doc, label, labelW - 8, TABLE_FONT_BOLD, fontSz);
      const valueText = value && value.trim() ? value.trim() : "—";
      const valueLines = wrapPdfCellLines(doc, valueText, valueW - 8, TABLE_FONT_REGULAR, fontSz);
      const maxLines = Math.max(1, labelLines.length, valueLines.length);
      const rH = Math.max(22, maxLines * lineH + 8);
      if (y + rH > pageMaxY) y = addNewPage();
      doc.rect(MARGIN, y, labelW, rH).fill(DPT_LABEL_BG);
      doc.rect(MARGIN + labelW, y, valueW, rH).fill("#ffffff");
      doc.rect(MARGIN, y, usable, rH).stroke(TABLE_OUTER_BORDER);
      doc.moveTo(MARGIN + labelW, y).lineTo(MARGIN + labelW, y + rH).stroke(TABLE_INNER_BORDER);
      doc.font(TABLE_FONT_BOLD).fontSize(fontSz).fillColor("#000");
      let ly = y + (rH - labelLines.length * lineH) / 2 + 1;
      for (const ln of labelLines) {
        doc.text(ln, MARGIN + 4, ly, { width: labelW - 8 });
        ly += lineH;
      }
      doc.font(TABLE_FONT_REGULAR).fontSize(fontSz).fillColor("#000");
      let vy = y + (rH - valueLines.length * lineH) / 2 + 1;
      for (const ln of valueLines) {
        doc.text(ln, MARGIN + labelW + 4, vy, { width: valueW - 8 });
        vy += lineH;
      }
      y += rH;
    }
    doc.fillColor("#000");
    return y + 8;
  }
}

// 10 pt three-column Consumable Details table (Consumable | Type / Make |
// Product / Description) — shared by the three DPT branches.
function drawDptConsumablesTable(
  doc: Doc,
  rows: Array<[string, string | null, string | null]>,
  heading: string,
  accent: string,
  y: number,
  pageW: number,
  pageMaxY: number,
  addNewPage: () => number,
  contentTopY: number,
  opts?: { fontSize?: number },
): number {
  // fontSz/lineH fall back to the exact 10pt/12.5pt values the shared
  // branches have always used, so the default path is pixel-identical.
  const fontSz = opts?.fontSize ?? DPT_TABLE_FONT;
  const lineH = Math.max(DPT_LINE_H, fontSz * 1.25);
  const headerH = Math.max(22, fontSz * 1.25 + 9);
  const minRowH = 22;
  if (y + 24 + headerH + minRowH > pageMaxY) y = addNewPage();
  y += 4;
  doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(accent);
  doc.text(heading, MARGIN, y);
  doc.fillColor("#000");
  y += HEADING_TO_TABLE_TOP;
  const usable = pageW - 2 * MARGIN;
  const widths = [usable * 0.18, usable * 0.30, usable - usable * 0.18 - usable * 0.30];
  const headers = ["Consumable", "Type / Make", "Product / Description"];
  drawDptTableHeader(doc, headers, widths, y, pageW, fontSz, headerH);
  y += headerH;
  for (const row of rows) {
    const linesPer = row.map((v, i) =>
      wrapPdfCellLines(doc, (v && String(v).trim()) || (i === 0 ? "" : "—"), widths[i] - 8, i === 0 ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR, fontSz));
    const maxLines = Math.max(1, ...linesPer.map((l) => l.length));
    const rowH = Math.max(minRowH, maxLines * lineH + 8);
    if (y + rowH > pageMaxY) {
      addNewPage();
      drawDptTableHeader(doc, headers, widths, contentTopY, pageW, fontSz, headerH);
      y = contentTopY + headerH;
    }
    doc.rect(MARGIN, y, usable, rowH).stroke(TABLE_OUTER_BORDER);
    let cx = MARGIN;
    for (let i = 0; i < 3; i++) {
      if (i > 0) doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke(TABLE_INNER_BORDER);
      doc.font(i === 0 ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR).fontSize(fontSz).fillColor("#000");
      const lines = linesPer[i];
      let ly = y + (rowH - lines.length * lineH) / 2 + 1;
      for (const ln of lines) {
        doc.text(ln, cx + 4, ly, { width: widths[i] - 8, align: "left" });
        ly += lineH;
      }
      cx += widths[i];
    }
    doc.fillColor("#000");
    y += rowH;
  }
  doc.fillColor("#000");
  return y + 10;
}

// 10 pt seven-column DPT results table — Sl. No. | Part Details | Type of
// Weld | Weld Dimension | Type of Indication | Size of Indication (mm) |
// Observation & Result. Cells wrap and row heights grow with the content,
// Weld Dimension prints under a "(mm)" column header — strip any trailing
// "mm" a legacy free-text entry may carry so the unit never doubles up
// ("Weld Dimension (mm): 150 mm").
function stripMmSuffix(value: string): string {
  return String(value ?? "").trim().replace(/\s*mm\s*$/i, "").trim();
}

// No. of Joints is a count: print digits only. Legacy rows saved before the
// field became numeric-only may carry "5mm" or "Five joints" — the stored
// report is untouched, but a joints cell can never display words.
function pdfDigitsOnly(value: string): string {
  return String(value ?? "").replace(/[^0-9]/g, "");
}

// so no value is ever truncated or clipped. Shared by the three DPT
// branches.

/**
 * Column widths that can never clip a header word: every column starts at
 * the width of its widest header word (+ padding, measured with the actual
 * header font at the actual size), and the remaining page width is shared
 * out proportionally to the supplied weights. This replaces the hard-coded
 * 10 pt-era widths — at the 12 pt body font they left columns narrower than
 * words like "Indication", which is what made headers overlap/clipt.
 */
function distributeColumnWidths(
  doc: Doc,
  headers: string[],
  weights: number[],
  usable: number,
  fontSize: number,
  minOverrides?: Record<number, number>,
): number[] {
  const pad = 9; // 3pt left + 3pt right cell padding + 3pt slack
  const mins = headers.map((h, i) => {
    doc.font(TABLE_FONT_BOLD).fontSize(fontSize);
    const words = h.split(/[\s\n]+/).filter(Boolean);
    return Math.min(usable, Math.max(Math.max(...words.map((wd) => doc.widthOfString(wd))) + pad, minOverrides?.[i] ?? 0));
  });
  const minSum = mins.reduce((a, b) => a + b, 0);
  if (minSum >= usable) return mins.map((m) => m / minSum * usable);
  const wSum = weights.reduce((a, b) => a + b, 0);
  const slack = usable - minSum;
  return mins.map((m, i) => m + (slack * weights[i]) / wSum);
}

function drawDptResultsTable(
  doc: Doc,
  rows: Array<{ serialNo: number | string; part: string; weld: string; dim: string; joints: string; indType: string; size: string; obs: string; res?: string }>,
  heading: string,
  accent: string,
  emptyText: string,
  y: number,
  pageW: number,
  pageMaxY: number,
  addNewPage: () => number,
  contentTopY: number,
  opts?: { fontSize?: number; neutralResult?: boolean },
): number {
  // fontSz/lineH fall back to the exact 10pt/12.5pt values the shared
  // branches have always used. The header height is MEASURED from the
  // wrapped headers (gridHeaderHeight — the same wrapping drawDptTableHeader
  // now uses when drawing), so measurement and drawing can never desync.
  const fontSz = opts?.fontSize ?? DPT_TABLE_FONT;
  const lineH = Math.max(DPT_LINE_H, fontSz * 1.25);
  const minRowH = 22;
  const usable = pageW - 2 * MARGIN;
  // Observation and Result are separate columns (the old combined
  // "Observation & Result" cell merged free text with the pass/fail call).
  const headers = ["Sl.\nNo.", "Part\nDetails", "Type of\nWeld", "Weld\nDimension\n(mm)", "No. of\nJoints", "Type of\nIndication", "Size of\nIndication\n(mm)", "Observation", "Result"];
  // The Result column must hold the widest OPTION word (drawn bold) on one
  // line — a mid-word break there would look like damage.
  doc.font(TABLE_FONT_BOLD).fontSize(fontSz);
  const rejectedW = Math.max(doc.widthOfString("Rejected"), doc.widthOfString("Accepted")) + 12;
  const widths = distributeColumnWidths(doc, headers, [26, 88, 55, 60, 44, 62, 62, 128, 46], usable, fontSz, {
    [headers.length - 1]: rejectedW,
  });
  const headerH = gridHeaderHeight(doc, headers, widths, fontSz);
  const resIdx = headers.length - 1;
  if (y + 24 + headerH + minRowH > pageMaxY) y = addNewPage();
  y += 4;
  doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor(accent);
  doc.text(heading, MARGIN, y);
  doc.fillColor("#000");
  y += HEADING_TO_TABLE_TOP;
  drawDptTableHeader(doc, headers, widths, y, pageW, fontSz, headerH);
  y += headerH;
  for (const r of rows) {
    const cells = [String(r.serialNo), r.part || "—", r.weld || "—", r.dim || "—", r.joints || "—", r.indType || "—", r.size || "—", r.obs || "—", (r.res === "Accepted" || r.res === "Rejected") ? r.res : "—"];
    // Result cell: measured with the bold face it is drawn in, so the row
    // height always contains the styled text.
    const linesPer = cells.map((c, i) => wrapPdfCellLines(doc, c, Math.max(14, widths[i] - 6), i === resIdx ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR, fontSz));
    const maxLines = Math.max(1, ...linesPer.map((l) => l.length));
    const rowH = Math.max(minRowH, maxLines * lineH + 8);
    if (y + rowH > pageMaxY) {
      addNewPage();
      drawDptTableHeader(doc, headers, widths, contentTopY, pageW, fontSz, headerH);
      y = contentTopY + headerH;
    }
    // RLE (neutralResult): plain result cells — no red / green highlighting.
    const resStyle = !opts?.neutralResult && r.res === "Accepted"
      ? { bg: DPT_RESULT_ACCEPT_BG, fg: DPT_RESULT_ACCEPT_FG }
      : !opts?.neutralResult && r.res === "Rejected"
        ? { bg: DPT_RESULT_REJECT_BG, fg: DPT_RESULT_REJECT_FG }
        : undefined;
    doc.rect(MARGIN, y, usable, rowH).stroke(TABLE_OUTER_BORDER);
    let cx = MARGIN;
    for (let i = 0; i < cells.length; i++) {
      if (i > 0) doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke(TABLE_INNER_BORDER);
      if (i === resIdx && resStyle) {
        doc.save();
        doc.rect(cx, y, widths[i], rowH).fill(resStyle.bg);
        doc.restore();
      }
      doc.font(i === resIdx ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR).fontSize(fontSz).fillColor(i === resIdx && resStyle ? resStyle.fg : "#000");
      const lines = linesPer[i];
      let ly = y + (rowH - lines.length * lineH) / 2 + 1;
      for (const ln of lines) {
        doc.text(ln, cx + 3, ly, { width: Math.max(14, widths[i] - 6), align: i === 0 || i === resIdx ? "center" : "left" });
        ly += lineH;
      }
      cx += widths[i];
    }
    doc.fillColor("#000");
    y += rowH;
  }
  // No placeholder row: the table ends directly after the last actual
  // data row (an empty table shows just its header). emptyText is kept in
  // the signature for call-site compatibility but is never drawn.
  return y + 10;
}

function drawDptTableHeader(doc: Doc, headers: string[], colWidths: number[], y: number, pageW: number, fontSize = 7.5, headerH = 36) {
  // The header band is sized from the COLUMN SUM — exactly what drawGridRow
  // uses for the body rows — so the header and body right borders always
  // line up, even for callers whose column widths are computed dynamically.
  const usable = colWidths.reduce((a, b) => a + b, 0);
  doc.rect(MARGIN, y, usable, headerH).fill(TABLE_HEADER_BG);
  doc.rect(MARGIN, y, usable, headerH).stroke(TABLE_OUTER_BORDER);
  let x = MARGIN;
  doc.font(TABLE_FONT_BOLD).fontSize(fontSize).fillColor(TABLE_HEADER_FG);
  const lineH = fontSize * 1.25;
  for (let i = 0; i < headers.length; i++) {
    const w = colWidths[i];
    if (i > 0) {
      doc.moveTo(x, y).lineTo(x, y + headerH).stroke(TABLE_INNER_BORDER);
    }
    // Wrap EVERY explicit "\n" segment to the column width — the same
    // wrapping gridHeaderHeight uses for measuring — so a header word wider
    // than its column flows onto its own line. Drawing raw doc.text with
    // only the explicit breaks let PDFKit's internal line-breaker take over
    // on overflow: it hard-broke the word ("Indicatio") and consumed an
    // extra line, so the following segment was drawn on top of it (the
    // "Size of Indicatio(mm)" / "Weld Dimensio(mm)" header overlap).
    const lines = headers[i].split("\n").flatMap((seg) =>
      wrapPdfCellLines(doc, seg, Math.max(14, w - 6), TABLE_FONT_BOLD, fontSize));
    const totalH = lines.length * lineH;
    let ly = y + (headerH - totalH) / 2 + 1;
    for (const ln of lines) {
      doc.text(ln, x + 3, ly, { width: Math.max(14, w - 6), align: "center" });
      ly += lineH;
    }
    x += w;
  }
  doc.fillColor("#000");
}

function dptRowCells(
  obs: { serialNo: number; description: string | null; weldType: string | null; noOfJoints?: string | null; indicationSize?: string | null; result: string; remarks: string | null; customColumnValues: string | null },
  headers: string[],
  customCols: Array<{ id: string; name: string; unit: string }>,
): string[] {
  const resultIdx = 5;
  const cells: string[] = [];
  for (let i = 0; i < headers.length; i++) {
    if (i === 0) cells.push(String(obs.serialNo));
    else if (i === 1) cells.push(obs.description ?? "—");
    else if (i === 2) cells.push(obs.weldType ?? "—");
    else if (i === 3) cells.push(pdfDigitsOnly(String(obs.noOfJoints ?? "")) || "—");
    else if (i === 4) cells.push(stripMmSuffix(String(obs.indicationSize ?? "")) || "—");
    else if (i === resultIdx) cells.push(obs.result);
    else if (i === headers.length - 1) cells.push(obs.remarks ?? "—");
    else {
      const colIdx = i - 6;
      let v = "—";
      if (colIdx >= 0 && colIdx < customCols.length) {
        try {
          const vals = JSON.parse(obs.customColumnValues || "{}");
          v = vals[customCols[colIdx].id] ?? "—";
        } catch { v = "—"; }
      }
      cells.push(String(v));
    }
  }
  return cells;
}

// Height of one results row at the paragraph font (pre-computed so the
// caller can page-break BEFORE drawing — rows never cross the footer).
function dptRowHeight(
  doc: Doc,
  obs: { serialNo: number; description: string | null; weldType: string | null; noOfJoints?: string | null; indicationSize?: string | null; result: string; remarks: string | null; customColumnValues: string | null },
  headers: string[],
  colWidths: number[],
  customCols: Array<{ id: string; name: string; unit: string }>,
): number {
  const cells = dptRowCells(obs, headers, customCols);
  return gridRowMetrics(doc, cells, colWidths, [5], TABLE_BODY_FONT, 28).rowH;
}

function drawDptRow(
  doc: Doc,
  obs: { serialNo: number; description: string | null; weldType: string | null; noOfJoints?: string | null; indicationSize?: string | null; result: string; remarks: string | null; customColumnValues: string | null },
  headers: string[],
  colWidths: number[],
  y: number,
  customCols: Array<{ id: string; name: string; unit: string }>,
): number {
  const resultIdx = 5;
  const cells = dptRowCells(obs, headers, customCols);
  const boldCols = [resultIdx];
  const { linesPer, rowH, lineH } = gridRowMetrics(doc, cells, colWidths, boldCols, TABLE_BODY_FONT, 28);
  // Outer row border — drawGridRow (below) strokes the outer rect from the
  // column sum; no second rect here (the old pre-stroke used the page
  // usable width and could disagree with the column sum, drawing two
  // misaligned nested borders around the row).
  doc.font(TABLE_FONT_REGULAR).fontSize(TABLE_BODY_FONT).fillColor("#000");

  // First pass: fill the Result cell background
  let fx = MARGIN;
  for (let i = 0; i < headers.length; i++) {
    if (i === resultIdx) {
      const w = colWidths[i];
      doc.rect(fx, y, w, rowH).fill(obs.result === "Reject" ? DPT_RESULT_REJECT_BG : DPT_RESULT_ACCEPT_BG);
    }
    fx += colWidths[i];
  }

  // Second pass: draw wrapped text (never truncated) and column separators.
  const aligns: Array<"left" | "center"> = headers.map((_, i) => (i === 0 || i === resultIdx ? "center" : "left"));
  drawGridRow(doc, linesPer, colWidths, y, rowH, lineH, aligns, boldCols);
  return rowH;
}

// ─── TABLE HELPERS ───
// Clean, professional engineering-report style:
//   • Light header background, dark header text
//   • Solid dark outer border around the whole table
//   • Medium grey internal column borders
//   • Medium grey row separators
//   • Consistent 0.5pt border weight
//   • Cell padding 3pt horizontal, 5pt vertical (centred text)

// Vertical padding of the merged group band drawn above the main header
// row when columns carry a `group` label. The band height adapts to the
// wrapped label: one 12pt line when the band is wide enough, more when the
// grouped columns are narrow (portrait tables).
const HEADER_GROUP_BAND_PAD = 4;

/** Wrapped line count of every distinct group label at its band width. */
function groupBandHeight(doc: Doc, columns: Column[], colWidths: number[]): number {
  let maxLines = 1;
  let i = 0;
  while (i < columns.length) {
    const g = columns[i].group;
    if (!g) { i++; continue; }
    let bandW = 0;
    let j = i;
    while (j < columns.length && columns[j].group === g) { bandW += colWidths[j]; j++; }
    const lines = wrapPdfCellLines(doc, g, Math.max(14, bandW - 6), TABLE_FONT_BOLD, UTM_READINGS_FONT).length;
    if (lines > maxLines) maxLines = lines;
    i = j;
  }
  return maxLines * UTM_READINGS_LINE_H + HEADER_GROUP_BAND_PAD;
}

/** Total header height for `columns`: main header row + group band(s). */
function tableHeaderTotalH(doc: Doc, columns: Column[], colWidths: number[]): number {
  const mainH = gridHeaderHeight(
    doc,
    columns.map((c) => (c.vertical ? c.header.split("\n").join(" ") : c.header)),
    colWidths,
    UTM_READINGS_FONT,
  );
  return mainH + (columns.some((c) => c.group) ? groupBandHeight(doc, columns, colWidths) : 0);
}

function drawTableHeader(doc: Doc, columns: Column[], colWidths: number[], y: number, pageW: number): number {
  const usable = pageW - 2 * MARGIN;
  const hasGroups = columns.some((c) => c.group);
  const groupH = hasGroups ? groupBandHeight(doc, columns, colWidths) : 0;
  // Main header row sits BELOW the optional group band; its height grows
  // with the wrapped 12pt heading lines.
  const headerH = tableHeaderTotalH(doc, columns, colWidths) - groupH;
  const totalH = headerH + groupH;
  // Header background — very light grey fill (band + main row share it)
  doc.rect(MARGIN, y, usable, totalH).fill(TABLE_HEADER_BG);
  // Outer border around the entire header block
  doc.rect(MARGIN, y, usable, totalH).stroke(TABLE_OUTER_BORDER);
  // Merged group bands: contiguous columns sharing a `group` label get one
  // cell spanning their widths above the main header row (same style as
  // the form editor's colSpan group headings).
  let gx = MARGIN;
  for (let i = 0; i < columns.length; i++) {
    const g = columns[i].group;
    if (!g) { gx += colWidths[i]; continue; }
    let j = i;
    let bandW = 0;
    while (j < columns.length && columns[j].group === g) { bandW += colWidths[j]; j++; }
    const lines = wrapPdfCellLines(doc, g, Math.max(14, bandW - 6), TABLE_FONT_BOLD, UTM_READINGS_FONT);
    doc.font(TABLE_FONT_BOLD).fontSize(UTM_READINGS_FONT).fillColor(TABLE_HEADER_FG);
    let ly = y + (groupH - lines.length * UTM_READINGS_LINE_H) / 2 + 1;
    for (const ln of lines) {
      doc.text(ln, gx + 3, ly, { width: Math.max(14, bandW - 6), align: "center" });
      ly += UTM_READINGS_LINE_H;
    }
    // Divider between the group band and the individual column labels —
    // spans the full band width (same rule as the vessel/tank headers).
    doc.moveTo(gx, y + groupH).lineTo(gx + bandW, y + groupH).stroke(TABLE_INNER_BORDER);
    gx += bandW;
    i = j - 1;
  }
  // Internal column separators. Inside a group band the separators between
  // the grouped columns start BELOW the band, so the band reads as one
  // merged heading cell.
  let x = MARGIN;
  doc.font(TABLE_FONT_BOLD).fontSize(UTM_READINGS_FONT).fillColor(TABLE_HEADER_FG);
  for (let i = 0; i < columns.length; i++) {
    const c = columns[i];
    const w = colWidths[i];
    if (i > 0) {
      // Vertical separator between columns — grouped columns only below
      // the band; ungrouped columns span the full header height.
      const sepTop = c.group && columns[i - 1].group === c.group ? y + groupH : y;
      doc.moveTo(x, sepTop).lineTo(x, y + totalH).stroke(TABLE_INNER_BORDER);
    }
    // The label area of grouped columns starts below the band.
    const labelY = y + groupH;
    const labelH = headerH;
    if (c.vertical) {
      // Vertical (rotated) heading — used for the clock-position columns.
      // Each wrapped line is drawn explicitly and the line stack is centred
      // inside the column: pdfkit's internal wrap would break long words
      // ("O'clock") and let the line stack overflow into the next column.
      // The rotated wrap width derives from the header height, which
      // shrinks with the 10pt reading-table font — floor it at the longest
      // word so a word can never split mid-way (e.g. "O'cloc / k").
      const verticalText = c.header.split("\n").join(" ");
      doc.font(TABLE_FONT_BOLD).fontSize(UTM_READINGS_FONT);
      const longestWord = Math.max(
        ...verticalText.split(/\s+/).filter(Boolean).map((wd) => doc.widthOfString(wd)),
      );
      const vWrapW = Math.max(14, labelH - 8, longestWord + 2);
      const lines = wrapPdfCellLines(doc, verticalText,
        vWrapW, TABLE_FONT_BOLD, UTM_READINGS_FONT);
      const step = UTM_READINGS_LINE_H;
      doc.save();
      doc.translate(x + Math.max(2, (w - (lines.length - 1) * step) / 2), labelY + labelH - 4);
      doc.rotate(-90);
      for (const ln of lines) {
        // No width option here: pdfkit re-wraps at the width even with
        // lineBreak:false, which split long words ("O'cloc" / "k"). Each
        // line is already wrapped to fit by wrapPdfCellLines above.
        doc.text(ln, 0, 0, { align: "left", lineBreak: false });
        doc.translate(0, step);
      }
      doc.restore();
    } else {
      // Wrap each heading segment at the paragraph font and centre the
      // block vertically inside the (grown) header row.
      const lines = c.header.split("\n").flatMap((seg) => wrapPdfCellLines(doc, seg, Math.max(14, w - 6), TABLE_FONT_BOLD, UTM_READINGS_FONT));
      doc.font(TABLE_FONT_BOLD).fontSize(UTM_READINGS_FONT).fillColor(TABLE_HEADER_FG);
      const totalH2 = lines.length * UTM_READINGS_LINE_H;
      let ly = labelY + (labelH - totalH2) / 2 + 1;
      for (const ln of lines) {
        doc.text(ln, x + 3, ly, { width: Math.max(14, w - 6), align: "center" });
        ly += UTM_READINGS_LINE_H;
      }
    }
    x += w;
  }
  doc.fillColor("#000");
  return totalH;
}

function measurementCells(m: ThicknessMeasurement, columns: Column[]): string[] {
  const out: string[] = [];
  for (const c of columns) {
    let text = "";
    switch (c.key) {
      case "diaInch":   text = pipeDiaDisplay(m.pipeSizeInch); break;
      case "schedule":  text = m.pipeSchedule; break;
      case "nominal":   text = m.nominalThicknessMm !== null ? m.nominalThicknessMm.toFixed(2) : "—"; break;
      case "component": text = m.componentTypeCode; break;
      case "pointNo":   text = m.pointNo; break;
      case "north":     text = fmtMeasurement(m.northMm, m.northStatus); break;
      case "east":      text = fmtMeasurement(m.eastMm, m.eastStatus); break;
      case "south":     text = fmtMeasurement(m.southMm, m.southStatus); break;
      case "west":      text = fmtMeasurement(m.westMm, m.westStatus); break;
      case "obsMin":    text = m.observedMinimumMm !== null ? m.observedMinimumMm.toFixed(2) : "—"; break;
      // Wall Loss (%) — the Vessel / Tank calculation reused:
      // ((nominal − observed min) / nominal) × 100, one decimal at most.
      case "wallLoss":  text = vutmWallLossDisplay(vutmWallLossPct(
        m.nominalThicknessMm === null ? null : String(m.nominalThicknessMm),
        m.observedMinimumMm === null ? null : String(m.observedMinimumMm),
      )); break;
      case "findings":  text = m.findingsComments ?? ""; break;
      default:
        if (c.key.startsWith("custom_")) {
          const colId = c.key.replace("custom_", "");
          text = getCustomColumnValue(m, colId);
        }
        break;
    }
    out.push(text);
  }
  return out;
}

function measurementRowHeight(doc: Doc, m: ThicknessMeasurement, columns: Column[], colWidths: number[]): number {
  return gridRowMetrics(doc, measurementCells(m, columns), colWidths, [], UTM_READINGS_FONT, 26).rowH;
}

function drawMeasurementRow(
  doc: Doc,
  m: ThicknessMeasurement,
  columns: Column[],
  colWidths: number[],
  y: number,
  rowH: number,
  _report: any,
  _customCols: any[],
) {
  void _report;
  const usable = doc.page.width - 2 * MARGIN;
  // Row background — alternating very-faint tint for readability
  // (the caller is responsible for tracking row index if alternation is
  // desired; here we just use plain white for the row body so the table
  // looks clean and uniform.)
  // Wrapped cells at the paragraph font — never truncated.
  const cells = measurementCells(m, columns);
  const { linesPer, rowH: h, lineH } = gridRowMetrics(doc, cells, colWidths, [], UTM_READINGS_FONT, 26);
  const aligns: Array<"left" | "center"> = columns.map((c) => (c.key === "findings" ? "left" : "center"));
  drawGridRow(doc, linesPer, colWidths, y, h, lineH, aligns, []);
}
