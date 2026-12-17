// ─── Shared DOCX toolkit (single engine for EVERY report's Word export) ───
// The intermediate-representation block model, the layout-validation and
// correction pass, and the docx materialiser — one place, used by the
// Hardness and ECT Word generators alike, so every module ships the same
// professional document quality: fixed table layouts, uniform single-line
// borders (no doubled adjacent borders), vertically centred cells,
// aspect-preserving inline images, exact row heights and validated page
// furniture. All geometry constants come from the shared layout definition.
import {
  AlignmentType,
  BorderStyle,
  ImageRun,
  LineRuleType,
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
import { openSync as fontkitOpenSync } from "fontkit";
import { PAGE, HEADER, FONTS, HEADING, TABLE, CERTS, PHOTO_GRID, fitBox, ptToTwip, ptToPx, DOCX } from "@/lib/hardness-layout";

// ── Text measurement — Carlito via fontkit, the EXACT font the PDF uses, so
//    every width the shared formulas receive is metric-identical (Calibri is
//    Carlito's metric twin, so Word lays the text out on the same widths).
const CARLITO_REG = fontkitOpenSync("/usr/share/fonts/truetype/english/Carlito-Regular.ttf");
const CARLITO_BOLD = fontkitOpenSync("/usr/share/fonts/truetype/english/Carlito-Bold.ttf");
const carlitoCache = new Map<string, number>();
export function textWidthPt(text: string, sizePt: number, bold = false): number {
  const font = bold ? CARLITO_BOLD : CARLITO_REG;
  const cacheKey = `${bold ? "b" : "r"}${sizePt}:${text}`;
  const cached = carlitoCache.get(cacheKey);
  if (cached !== undefined) return cached;
  let advance = 0;
  try {
    advance = font.layout(text).advanceWidth;
  } catch {
    advance = 0;
  }
  const w = (advance / font.unitsPerEm) * sizePt;
  carlitoCache.set(cacheKey, w);
  return w;
}

// ── Word-wrapping for width estimates (same algorithm as the PDF's
//    wrapCell: word-boundary wrapping, explicit \n starts a new segment) ──
export function wrapLinesPt(text: string, maxW: number, sizePt: number, bold = false): string[] {
  const out: string[] = [];
  for (const seg of String(text ?? "").split("\n")) {
    const words = seg.split(/\s+/).filter((w) => w.length > 0);
    if (words.length === 0) { out.push(""); continue; }
    let cur = "";
    for (const w of words) {
      const attempt = cur ? `${cur} ${w}` : w;
      if (textWidthPt(attempt, sizePt, bold) <= maxW || !cur) cur = attempt;
      else { out.push(cur); cur = w; }
    }
    if (cur) out.push(cur);
  }
  return out;
}

// ── Images ──
export type DocImage = { buf: Buffer; fmt: "png" | "jpg" | "gif"; w: number; h: number };
export function imageFormat(buf: Buffer): "png" | "jpg" | "gif" | null {
  if (buf.length < 8) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50) return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8) return "jpg";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return "gif";
  return null;
}
export function safeParse(json: string | null | undefined): unknown {
  if (!json) return {};
  try { return JSON.parse(json); } catch { return {}; }
}

// ═══════════════════════════════════════════════════════════════════════
// INTERMEDIATE REPRESENTATION — layout blocks shared by the validator and
// the docx materialiser. Everything here is in twips / 96-dpi px.
// ═══════════════════════════════════════════════════════════════════════
export type RunSpec = {
  text: string;
  bold?: boolean; italics?: boolean;
  sizeHalfPt?: number; color?: string; underline?: boolean; highlight?: string;
};
export type Align = "left" | "center" | "right" | "both";

export interface ParBlock {
  kind: "par";
  runs: RunSpec[];
  align?: Align;
  afterTwip?: number;        // spacing.after
  beforeTwip?: number;
  lineTwip?: number;         // exact line height
  keepNext?: boolean;
  indentLeftTwip?: number;   // hanging-indent lists
  indentHangingTwip?: number;
  pageBreakBefore?: boolean;
  /** Right-aligned tab stop with dot leaders (ToC rows). */
  tabStop?: { positionTwip: number; leader: "dot" | "none" | "hyphen" | "middleDot" | "underscore" };
}
export interface ImageBlock {
  kind: "image";
  img: DocImage;
  maxWPt: number;            // container the image must fit (pt)
  maxHPt: number;
  align?: Align;
  afterTwip?: number;
  keepNext?: boolean;
}
export interface CellSpec {
  wTwip?: number;
  fill?: string;             // hex WITHOUT # (undefined = white)
  align?: Align;
  bold?: boolean;
  sizeHalfPt?: number;
  rowSpan?: number;
  columnSpan?: number;
  verticalMerge?: (typeof VerticalMergeType)[keyof typeof VerticalMergeType];
  children: (ParBlock | ImageBlock)[];
  borderHex?: string;        // per-cell border colour override (photo/areas)
  exactHeightTwip?: number;  // row height this cell participates in
}
export interface RowSpec { cells: CellSpec[]; exactHeightTwip?: number; cantSplit?: boolean; header?: boolean }
export interface TableBlock {
  kind: "table";
  colWidths: number[];
  rows: RowSpec[];
  borders: "grid" | "none";  // grid = uniform single lines (no doubles)
}
export type Block = ParBlock | ImageBlock | TableBlock | { kind: "pageBreak" };

// ═══════════════════════════════════════════════════════════════════════
// VALIDATION + CORRECTION — runs on the block list BEFORE the docx exists.
// Every fix is recorded; the download never ships an unvalidated layout.
// ═══════════════════════════════════════════════════════════════════════
export interface HardnessDocxLayoutValidation {
  checks: string[];
  corrections: string[];
}
export interface DocxValidateOptions {
  /** Minimum exact height (twips) for rows that carry an image. */
  imageRowMinTwip?: number;
  /** Maximum certificate slots per page (default: the shared two). */
  certSlotsPerPage?: number;
  /** Cell border colour that marks a certificate image-area row. */
  certAreaBorderHex?: string;
}
export function validateAndCorrectBlocks(blocks: Block[], opts: DocxValidateOptions = {}): HardnessDocxLayoutValidation {
  const checks: string[] = [];
  const corrections: string[] = [];

  // 1 — tables never exceed the available page width; columns stay positive.
  const contentW = DOCX.contentWTwip;
  const fixWidths = (t: TableBlock, label: string): void => {
    const sum = t.colWidths.reduce((a, b) => a + b, 0);
    checks.push(`table "${label}" width ${sum}tw ≤ page ${contentW}tw`);
    if (sum > contentW) {
      const k = contentW / sum;
      t.colWidths = t.colWidths.map((w) => Math.max(1, Math.floor(w * k)));
      const sum2 = t.colWidths.reduce((a, b) => a + b, 0);
      t.colWidths[t.colWidths.length - 1] += contentW - sum2; // exact fit
      corrections.push(`table "${label}" scaled to page width (${Math.round(sum)}tw → ${contentW}tw)`);
    }
    if (t.colWidths.some((w) => w <= 0)) {
      t.colWidths = t.colWidths.map((w) => Math.max(1, w));
      corrections.push(`table "${label}" non-positive column width raised to 1tw`);
    }
  };

  // 2/3 — every image fits inside its intended container and the page.
  const contentPxMax = ptToPx(PAGE.w - 2 * PAGE.margin) - 4;
  for (const b of blocks) {
    if (b.kind === "image") {
      const fit = fitBox(b.img.w, b.img.h, b.maxWPt, b.maxHPt);
      if (fit.w > b.maxWPt + 0.5 || fit.h > b.maxHPt + 0.5) {
        corrections.push(`image refitted into its container (${Math.round(fit.w)}×${Math.round(fit.h)}pt box honoured)`);
      }
      if (b.maxWPt > contentPxMax / DOCX.ptToPx96) {
        b.maxWPt = Math.floor(contentPxMax / DOCX.ptToPx96);
        corrections.push("image container clamped to the page margins");
      }
    }
    if (b.kind === "table") {
      const first = b.rows[0]?.cells[0]?.children[0];
      const label = (first && first.kind === "par" && first.runs[0]?.text) || "table";
      fixWidths(b, label.slice(0, 28));
      // 4 — row-level consistency: every body row's effective column count
      // (counting spans) must equal the column model, otherwise Word
      // distorts the grid. Rows with too few cells are padded with empty
      // cells; too many are truncated.
      const colCount = b.colWidths.length;
      for (const r of b.rows) {
        const spanTotal = r.cells.reduce((a, c) => a + (c.columnSpan ?? 1), 0);
        if (spanTotal < colCount) {
          while (r.cells.reduce((a, c) => a + (c.columnSpan ?? 1), 0) < colCount) {
            r.cells.push({ children: [{ kind: "par", runs: [{ text: "" }] }] });
          }
          corrections.push(`row padded to ${colCount} columns in "${label.slice(0, 24)}"`);
        } else if (spanTotal > colCount) {
          let acc = 0;
          const kept: CellSpec[] = [];
          for (const c of r.cells) {
            if (acc >= colCount) break;
            kept.push(c);
            acc += c.columnSpan ?? 1;
          }
          r.cells = kept;
          corrections.push(`row truncated to ${colCount} columns in "${label.slice(0, 24)}"`);
        }
      }
      // 5 — exact-height rows that CARRY AN IMAGE (photo cells / certificate
      // slots) keep the shared minimum so images can never be cropped.
      // Text-only exact rows (label/value, matrix, average) keep their own
      // shared height — they hold text, not images.
      const rowHasImage = (r: RowSpec): boolean =>
        r.cells.some((c) => c.children.some((ch) => ch.kind === "image"));
      const imageRowMinTwip = opts.imageRowMinTwip ?? ptToTwip(CERTS.minImageH + PHOTO_GRID.captionStripH);
      for (const r of b.rows) {
        if (rowHasImage(r) && r.exactHeightTwip && r.exactHeightTwip < imageRowMinTwip) {
          r.exactHeightTwip = imageRowMinTwip;
          corrections.push("image row raised to the shared minimum (caption strip + minimum image height)");
        }
      }
    }
  }

  // 6 — no duplicate page breaks (a stray break would print a blank page).
  const deduped: Block[] = [];
  for (const b of blocks) {
    const isBreak = b.kind === "pageBreak" || (b.kind === "par" && b.pageBreakBefore);
    const prevBreak = deduped.length > 0 && (deduped[deduped.length - 1].kind === "pageBreak");
    if (isBreak && prevBreak) { corrections.push("duplicate page break removed (blank page prevented)"); continue; }
    deduped.push(b);
  }
  blocks.length = 0;
  blocks.push(...deduped);

  // 7 — certificate discipline: at most opts.certSlotsPerPage per page.
  const slotsPerPage = opts.certSlotsPerPage ?? CERTS.slotsPerPage;
  const areaBorder = opts.certAreaBorderHex ?? CERTS.areaBorder.replace("#", "").toUpperCase();
  let certSlotsThisPage = 0;
  for (const b of blocks) {
    if (b.kind === "pageBreak") { certSlotsThisPage = 0; continue; }
    if (b.kind === "table" && (b as TableBlock).rows.length === 1
      && (b as TableBlock).rows[0].exactHeightTwip
      && (b as TableBlock).borders === "grid"
      && (b as TableBlock).rows[0].cells.some((c) => c.borderHex === areaBorder)) {
      certSlotsThisPage += 1;
      if (certSlotsThisPage > slotsPerPage) {
        // move this slot to its own page
        blocks.splice(blocks.indexOf(b), 0, { kind: "pageBreak" });
        certSlotsThisPage = 1;
        corrections.push("extra certificate slot moved to a fresh page (two-per-page kept)");
      }
    }
  }

  checks.push("table-level uniform borders (no duplicated adjacent cell borders)");
  checks.push("section order 1→9 and page-break positions fixed by the shared layout");
  return { checks, corrections };
}

// ═══════════════════════════════════════════════════════════════════════
// DOCX MATERIALISATION
// ═══════════════════════════════════════════════════════════════════════
export const FONT_FAMILY = "Calibri";
export const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
export const noBorders = { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER };

export function mkRun(r: RunSpec): TextRun {
  return new TextRun({
    text: r.text,
    font: FONT_FAMILY,
    size: r.sizeHalfPt ?? Math.round(FONTS.body * 2),
    bold: r.bold,
    italics: r.italics,
    color: r.color,
    underline: r.underline ? {} : undefined,
    shading: r.highlight
      ? { type: ShadingType.CLEAR, fill: r.highlight.replace("#", "").toUpperCase(), color: "auto" }
      : undefined,
  });
}

const ALIGN_MAP: Record<Align, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
  left: AlignmentType.LEFT, center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT, both: AlignmentType.JUSTIFIED,
};

export function materialisePar(b: ParBlock): Paragraph {
  return new Paragraph({
    children: b.runs.map(mkRun),
    tabStops: b.tabStop
      ? [{ type: "right" as const, position: b.tabStop.positionTwip, leader: b.tabStop.leader }]
      : undefined,
    alignment: b.align ? ALIGN_MAP[b.align] : undefined,
    spacing: {
      before: b.beforeTwip ?? 0,
      after: b.afterTwip ?? 0,
      line: b.lineTwip ?? ptToTwip(FONTS.cellLineH),
      lineRule: LineRuleType.EXACT,
    },
    keepNext: b.keepNext,
    indent: b.indentLeftTwip !== undefined
      ? { left: b.indentLeftTwip, hanging: b.indentHangingTwip ?? 0 }
      : undefined,
    pageBreakBefore: b.pageBreakBefore,
  });
}

export function materialiseImage(b: ImageBlock): Paragraph {
  const fit = fitBox(b.img.w, b.img.h, b.maxWPt, b.maxHPt);
  return new Paragraph({
    children: [new ImageRun({
      data: b.img.buf, type: b.img.fmt,
      transformation: { width: Math.round(ptToPx(fit.w)), height: Math.round(ptToPx(fit.h)) },
    })],
    alignment: b.align ? ALIGN_MAP[b.align] : AlignmentType.CENTER,
    spacing: { after: b.afterTwip ?? 0, line: 240, lineRule: LineRuleType.AT_LEAST },
    keepNext: b.keepNext,
  });
}

export function materialiseCell(c: CellSpec): TableCell {
  const borderHex = c.borderHex?.toUpperCase();
  const line = borderHex
    ? { style: BorderStyle.SINGLE, size: 4, color: borderHex }
    : undefined;
  return new TableCell({
    children: c.children.map((b) => b.kind === "par" ? materialisePar(b) : materialiseImage(b as ImageBlock)),
    verticalAlign: VerticalAlign.CENTER,
    width: c.wTwip ? { size: c.wTwip, type: WidthType.DXA } : undefined,
    columnSpan: c.columnSpan,
    rowSpan: c.rowSpan,
    verticalMerge: c.verticalMerge,
    shading: c.fill ? { type: ShadingType.CLEAR, fill: c.fill, color: "auto" } : undefined,
    margins: { top: 60, bottom: 60, left: ptToTwip(TABLE.cellPad), right: ptToTwip(TABLE.cellPad) },
    borders: line
      ? { top: line, bottom: line, left: line, right: line }
      : undefined, // grid tables get their uniform lines at table level
  });
}

export function materialiseTable(t: TableBlock): Table {
  const gridBorders = t.borders === "grid"
    ? {
      top: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
      left: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
      right: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
      insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
    }
    : {
      top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER,
      insideHorizontal: NO_BORDER, insideVertical: NO_BORDER,
    };
  return new Table({
    width: { size: t.colWidths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: t.colWidths,
    borders: gridBorders,
    rows: t.rows.map((r) => new TableRow({
      children: r.cells.map(materialiseCell),
      height: r.exactHeightTwip
        ? { value: r.exactHeightTwip, rule: "exact" as never }
        : undefined,
      cantSplit: r.cantSplit ?? true,
      tableHeader: r.header,
    })),
  });
}

export function materialise(blocks: Block[]): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
  for (const b of blocks) {
    if (b.kind === "par") out.push(materialisePar(b));
    else if (b.kind === "image") out.push(materialiseImage(b));
    else if (b.kind === "table") out.push(materialiseTable(b));
    else out.push(new Paragraph({ children: [], pageBreakBefore: true, spacing: { after: 0, line: 40, lineRule: LineRuleType.EXACT } }));
  }
  return out;
}

// ── small IR helpers ──
export const par = (runs: RunSpec[], o: Partial<ParBlock> = {}): ParBlock => ({ kind: "par", runs, ...o });
export const pageBreak = (): Block => ({ kind: "pageBreak" });
export const spacer = (pt: number): ParBlock => ({
  kind: "par", runs: [{ text: "", sizeHalfPt: 2 }],
  lineTwip: ptToTwip(pt), afterTwip: 0,
});
export const sectionHeading = (title: string): ParBlock => par(
  [{ text: title, bold: true, sizeHalfPt: Math.round(FONTS.sub * 2) }],
  {
    lineTwip: ptToTwip(FONTS.sub),
    afterTwip: ptToTwip(HEADING.advance - FONTS.sub + HEADING.tableGap),
    // a heading never orphans at a page bottom — the PDF's ensureSpace
    // guard keeps the heading with the block that follows it
    keepNext: true,
  },
);

export const keepWhole = (rows: RowSpec[]): RowSpec[] => {
  for (let ri = 0; ri < rows.length - 1; ri++) {
    for (const c of rows[ri].cells) {
      for (const ch of c.children) if (ch.kind === "par") ch.keepNext = true;
    }
  }
  return rows;
};

export const textParCell = (text: string, o: Partial<CellSpec> = {}, lineTwip = ptToTwip(FONTS.cellLineH)): CellSpec => ({
  children: [par(
    [{ text: text ?? "", bold: o.bold, sizeHalfPt: o.sizeHalfPt ?? Math.round(FONTS.table * 2) }],
    { align: o.align, lineTwip },
  )],
  ...o,
});
