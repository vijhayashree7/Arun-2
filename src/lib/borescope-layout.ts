// ─── Borescope report — SHARED LAYOUT DEFINITION (single source of truth) ───
// BOTH the PDF generator (src/lib/pdf/borescope-report.ts) and the Word
// generator (src/lib/word/borescope-report.ts) read every page, table, grid
// and spacing measurement from THIS module, so the two exports are the same
// document rather than two approximations of it. Values are in PDF points
// unless noted; the DOCX block converts them to twips / 96-dpi pixels in one
// place. The numbers mirror the approved family geometry (hardness-layout /
// the pipeline family) — changing a value here changes BOTH exports together.

// ── Page ──
export const PAGE = {
  w: 595.28,            // A4 portrait, pt
  h: 841.89,
  margin: 28,           // left / right / top content margin (pt)
  bottomMargin: 46,     // content stops here; the footer lives below it
  footerTextTop: 30,    // "Page N" text top from the page bottom edge (pt)
  footerFontSize: 8.5,
  contentBottom: 841.89 - 46,
} as const;

// ── Page header band (logo | company + title | logo) — every page ──
export const REPORT_TITLE = "BORESCOPE INSPECTION REPORT";
export const HEADER = {
  logoBoxW: 100,        // FRONT_LOGO_BOX_PORTRAIT (pt)
  logoBoxH: 75,
  gapBelow: 6,          // logo band → first content line
  textGap: 8,           // extra gap after the band (the PDF's +8)
  companyTextTop: 21,   // company name baseline offset inside the band
  titleTextTop: 40,     // report title offset inside the band
  contentTop: 28 + 75 + 6 + 8, // HEADER_CONTENT_TOP in the PDF (= 117)
} as const;

// ── Type scale (pt) — the family hierarchy ──
export const FONTS = {
  main: 16,
  sub: 14,              // section headings
  body: 12,
  table: 12,
  cellLineH: 13,        // one wrapped line inside a table cell
} as const;

// Section heading → following content rhythm (same as the family).
export const HEADING = {
  advance: FONTS.sub + 10,
  tableGap: 6,
} as const;

// ── Table mechanics ──
export const TABLE = {
  border: "#000000",
  headerFill: "#f1f4f9",   // light-blue label/value header fill (the family)
  cellPad: 5,
  minRowH: 22,
  blockGap: 12,
} as const;

// ── Cover geometry ──
export const COVER = {
  labelW: 150,          // info-table label column (pt)
  rowH: 24,             // info-table row height
  titleGap: 18,         // header band → info table gap
  signColHeaderH: 24,   // "Prepared By / Reviewed By / Approved By" row
  signRowH: 30,         // Name / Designation / Signature / Date rows
  signatureRowH: 40,    // signature scan row (taller — holds the scan)
} as const;

// ── 5. Tube Layout image ──
export const TUBE_LAYOUT = {
  minImageH: 200,       // never squeeze below this — go to a fresh page
  border: "#dddddd",
} as const;

// ── 6. Per-tube image grid (2 × 3 — the family's six-per-page gallery) ──
export const PHOTO_GRID = {
  cols: 2,
  rowsPerFullPage: 3,
  gapX: 12,
  gapY: 12,
  captionStripH: 36,    // "Figure N" strip above each photograph
  borderColor: "#374151",
  captionColor: "#2b2b2b",
} as const;

export function photoGridGeometry(usableW: number, contentTop: number, contentBottom: number) {
  const cellW = Math.floor(
    (usableW - (PHOTO_GRID.cols - 1) * PHOTO_GRID.gapX) / PHOTO_GRID.cols,
  );
  const stdRowH = Math.floor(
    (contentBottom - contentTop - (PHOTO_GRID.rowsPerFullPage - 1) * PHOTO_GRID.gapY)
      / PHOTO_GRID.rowsPerFullPage,
  );
  return { cellW, stdRowH, photoBoxH: stdRowH - PHOTO_GRID.captionStripH };
}

// ── Table of Contents (page 2+) ──
export const TOC = {
  mainPt: 13,
  subPt: 12,
  lineFactor: 1.3,
  groupGap: 10,
  contTopPad: 4,
  firstRowGap: 60,      // heading + rule + clearance before the first row
  mainRowMinH: 30,
  subRowMinH: 22,
} as const;

// ── Image fitting — the PDF's fitInside, shared ──
export function fitBox(
  imgW: number, imgH: number, boxW: number, boxH: number,
): { w: number; h: number } {
  if (imgW <= 0 || imgH <= 0) return { w: boxW, h: boxH * 0.6 };
  const ratio = Math.min(boxW / imgW, boxH / imgH);
  return { w: imgW * ratio, h: imgH * ratio };
}

// ── DOCX unit conversion (the ONLY place units are converted) ──
export const DOCX = {
  ptToTwip: 20,
  ptToPx96: 96 / 72,
  pageWTwip: Math.round(PAGE.w * 20),
  pageHTwip: Math.round(PAGE.h * 20),
  marginTwip: Math.round(PAGE.margin * 20),
  bottomMarginTwip: Math.round(PAGE.bottomMargin * 20),
  contentWTwip: Math.round((PAGE.w - 2 * PAGE.margin) * 20),
  headerBandHTwip: Math.round((HEADER.logoBoxH + HEADER.gapBelow + HEADER.textGap) * 20),
} as const;

export const ptToTwip = (pt: number): number => Math.round(pt * DOCX.ptToTwip);
export const ptToPx = (pt: number): number => Math.round(pt * DOCX.ptToPx96);
