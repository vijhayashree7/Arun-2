// ─── Hardness report — SHARED LAYOUT DEFINITION (single source of truth) ───
// BOTH the PDF generator (src/lib/pdf/hardness-report.ts) and the Word
// generator (src/lib/word/hardness-report.ts) read every page, table, image
// and spacing measurement from THIS module, so the two exports are the same
// document rather than two approximations of it. Values are in PDF points
// unless noted; the DOCX block converts them to twips / 96-dpi pixels in one
// place so no generator does its own unit maths.
//
// The numbers below are the approved PDF geometry verbatim — changing a
// value here changes BOTH exports together.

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
export const REPORT_TITLE = "HARDNESS TESTING";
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
  matrixHead: 9,        // readings-matrix column headings
  matrixHeadLineH: 11,
  cellLineH: 13,        // one wrapped line inside a table cell
} as const;

// Section heading → following content rhythm: the heading line advances
// sub + 10 pt; heading→table sites add one more TABLE_HEAD_GAP (30 pt from
// heading top to table top).
export const HEADING = {
  advance: FONTS.sub + 10,
  tableGap: 6,
} as const;

// ── Table mechanics ──
export const TABLE = {
  border: "#000000",
  headerFill: "#f1f4f9",
  cellPad: 5,           // text inset in every cell (pt)
  minRowH: 22,          // two-col / data-table minimum row height
  matrixMinRowH: 24,    // readings-matrix reading-row minimum
  avgRowH: 26,          // Average row height
  blockGap: 12,         // gap after a table / between joint blocks
} as const;

// ── Fixed column widths (pt) ──
export const COLUMNS = {
  // 1. Item Description Details — ratios of the usable width
  item: { tag: 0.26, desc: 0.42 },
  // 4b/4c readings matrix — fixed identification columns + a reserved
  // Result column; the five measurement columns split what remains.
  matrix: { id: 40, desc: 90, joint: 56, result: 66 },
  // 8. Personnel
  personnel: { sl: 52, name: 118, pos: 150 },
  // 6. Calibration Standard — parameter column ratio
  calibration: { param: 0.38 },
} as const;

// The two-col label width — the PDF's exact formula. `longestLabel` is the
// widest label measured in the table's font (Carlito in the PDF, Carlito
// metrics via fontkit in Word — the same font, so the same widths).
export function twoColLabelWidth(longestLabel: number, usableW: number): number {
  return Math.min(
    Math.max(usableW * 0.38, longestLabel + 2 * TABLE.cellPad + 8),
    usableW * 0.5,
  );
}

export function matrixWidths(usableW: number): { widths: number[]; measW: number } {
  const { id, desc, joint, result } = COLUMNS.matrix;
  const measW = Math.floor(
    (usableW - id - desc - joint - result) / HARDNESS_MEASUREMENT_COLUMN_COUNT,
  );
  const resultW = usableW - id - desc - joint - measW * HARDNESS_MEASUREMENT_COLUMN_COUNT;
  return {
    measW,
    widths: [id, desc, joint, ...Array.from({ length: HARDNESS_MEASUREMENT_COLUMN_COUNT }, () => measW), resultW],
  };
}

// 5 measurement columns (PM-1, HAZ-1, Weld, HAZ-2, PM-2) — kept in sync with
// hardness-form's HARDNESS_MEASUREMENT_COLUMNS without importing app code
// into a pure layout module (import cycles stay impossible).
export const HARDNESS_MEASUREMENT_COLUMN_COUNT = 5;

// ── 3. Method-images grid (the 2 × 3 gallery) ──
export const PHOTO_GRID = {
  cols: 2,
  rowsPerFullPage: 3,
  gapX: 12,
  gapY: 12,
  captionStripH: 36,    // "Figure N" + caption zone above each photograph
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

// ── 9. Calibration certificates (two half-page slots per page) ──
export const CERTS = {
  headingH: 18,         // "Certificate N" line
  captionH: 18,         // manual caption line — reserved even when blank
  gap: 24,              // vertical gap between the two slots
  sectionHeadingH: 26,
  slotsPerPage: 2,
  areaBorder: "#dddddd",
  minImageH: 60,
} as const;

export function certSlotH(contentTop: number, contentBottom: number): number {
  return Math.floor((contentBottom - contentTop - CERTS.gap) / CERTS.slotsPerPage);
}

export function certImageAreaH(slotH: number): number {
  return Math.max(CERTS.minImageH, slotH - CERTS.headingH - CERTS.captionH);
}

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
  pageWTwip: Math.round(PAGE.w * 20),           // 11906
  pageHTwip: Math.round(PAGE.h * 20),           // 16838
  marginTwip: Math.round(PAGE.margin * 20),     // 560
  bottomMarginTwip: Math.round(PAGE.bottomMargin * 20), // 920
  footerTwip: Math.round((PAGE.footerTextTop - PAGE.footerFontSize) * 20), // footer distance from edge
  contentWTwip: Math.round((PAGE.w - 2 * PAGE.margin) * 20),
  headerBandHTwip: Math.round((HEADER.logoBoxH + HEADER.gapBelow + HEADER.textGap) * 20),
} as const;

export const ptToTwip = (pt: number): number => Math.round(pt * DOCX.ptToTwip);
export const ptToPx = (pt: number): number => Math.round(pt * DOCX.ptToPx96);
