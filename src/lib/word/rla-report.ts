// ─── RLA (Remaining Life Assessment) report — WORD (.docx) generator ───
// The Word counterpart of generateRlaFirstPagePdf (src/lib/pdf/rla-report.ts),
// built on the SHARED docx toolkit (word/docx-kit.ts) exactly like the
// Hardness and ECT Word generators. Both exports read their page geometry
// and table column widths from the same source (the RLA PDF's constants and
// the shared hardness-layout page model), so the Word download and the PDF
// download are the same document:
//   1. Cover page — service logo LEFT, company name + report title CENTERED,
//      client logo RIGHT, the framed main image, the three sign-off boxes.
//   2. Table of Contents — entries collected from the sections that actually
//      print; page numbers EXACT via a two-pass measurement (the same
//      architecture ect-report.ts uses, and the caller may also supply the
//      measured rows through tocData).
//   3. Result → Observation and Summary (rich text through the shared RT1
//      engine) and the Remanent Life Summary heading + component table.
//   4. Remanent Life Calculation — always on its own fresh page: the main
//      heading, Design Data and Head Geometry, the seven client-specified
//      sub-sections with their calculation tables, Applicable Code References.
//   5+ Inspection photographs and drawings — ONE per page, heading ABOVE,
//      framed image, editable caption BELOW.
// Excluded (enabled=false) sections, photos and drawings never reach the
// document — and never reach the Table of Contents either, exactly like the
// PDF. An IR block list is built from the same values the PDF uses, then
// validated and corrected BEFORE the .docx is materialised.
import {
  AlignmentType,
  Document,
  Footer,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  TextRun,
} from "docx";
import { spawnSync } from "child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs";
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
import { rlaCompanyLogoPath, rlaClientLogoPath } from "@/lib/rla-logos";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
} from "@/lib/report-frontpage";
import {
  RLA_REPORT_TITLE,
  RLA_SECTION_TITLES,
  RLA_BODY_TITLES,
  RLA_CALC_KEYS,
  RLA_CALC_LABELS,
  RLA_TECH_CATEGORIES,
  normalizeRlaFormState,
  buildRlaSectionPlan,
  utAverage,
  type RlaFormState,
  type RlaSectionPlanEntry,
  type RlaSignatory,
} from "@/lib/rla-form";
import {
  computeRla,
  derivedRlaIntervals,
  fmt,
  lengthToMm,
  RLA_HEAD_LABEL,
  RLA_HEAD_CLAUSE,
  type RlaCalcResult,
  type RlaCalcStep,
  type RlaComponentResult,
} from "@/lib/rla-calculations";
import { PAGE, HEADER, TABLE, ptToTwip, DOCX } from "@/lib/hardness-layout";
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
  safeParse,
  par,
  pageBreak,
  spacer,
  textParCell,
  FONT_FAMILY,
} from "@/lib/word/docx-kit";

// ═══ Type scale (the shared Word report hierarchy) ═══
// body / table text 12.5 pt, subheadings 14.5 pt, main section titles 16 pt —
// Calibri (metric twin of the PDF's Carlito) everywhere via docx-kit.
const BODY_PT = 12.5;
const SUB_PT = 14.5;
const MAIN_PT = 16;
const BODY_HALF = Math.round(BODY_PT * 2); // 25
const SUB_HALF = Math.round(SUB_PT * 2);   // 29
const MAIN_HALF = Math.round(MAIN_PT * 2); // 32

// ═══ Page geometry — the RLA PDF's exact numbers ═══
// PAGE_W/PAGE_H/MARGIN come from the shared layout (A4 portrait, 28 pt);
// CONTENT_BOTTOM is the RLA PDF's own printable bottom (PAGE_H − 62, so
// everything ends above the page number).
const CONTENT_BOTTOM_PT = PAGE.h - 62;
const CONTENT_H_PT = CONTENT_BOTTOM_PT - PAGE.margin;
const USABLE_W = PAGE.w - 2 * PAGE.margin;
const CONTENT_W = DOCX.contentWTwip;

const FILL_HEADER = "EEF2F7";   // the RLA PDF's calc-table header fill
const BORDER_GREY = "999999";   // the RLA PDF's table/frame border colour
const NOTE_GREY = "555555";     // the small print notes
const FOOTER_GREY = "666666";   // the "Page N" footer colour
const CELL_LINE_H = 15;         // one wrapped line at 12.5 pt
const RICH_LINE_H = 16;         // rich-text line height (12.5 × 1.28)

// ── Image budgets (pt) ──
const MAIN_IMG_MAX_W = USABLE_W - 24;  // the PDF's framed main image (6 pt pad)
const MAIN_IMG_MAX_H = 495;            // cover band + image + sign-off ≤ page

// ── Calculation table geometry — the RLA PDF's exact column widths ──
const CALC_TABLE_COLS = [95, 160, 148, 64, 72];

type RlaTocEntry = { num: string; title: string; level: 0 | 1 | 2; page: number };

// ═══ Image loading — the same pipeline the PDF uses ═══
async function loadDocImage(filePath: string): Promise<DocImage | null> {
  try {
    const buf = await loadEmbeddableImage(filePath);
    if (!buf) return null;
    const fmt = imageFormat(buf);
    if (!fmt) return null;
    const dims = imageSize(buf, null as never);
    if (!dims || dims.w <= 0 || dims.h <= 0) return null;
    return { buf, fmt, w: dims.w, h: dims.h };
  } catch {
    return null;
  }
}

// ═══ Table builders ═══

// A calc-style grid table: light-blue header row, grey single-line borders,
// wrapped cells with computed exact row heights (never overflows), left
// aligned text — the drawRlaTable look in Word units.
function gridTable(
  headers: string[],
  widthsPt: number[],
  rowsData: string[][],
  opts: { minRowH?: number } = {},
): TableBlock {
  const widths = widthsPt.map(ptToTwip);
  widths[widths.length - 1] += CONTENT_W - widths.reduce((a, b) => a + b, 0);
  const wrapW = (c: number) => Math.max(24, widthsPt[c] - 2 * TABLE.cellPad);
  const headLines = headers.map((h, c) => wrapLinesPt(h, wrapW(c), BODY_PT, true).length);
  const headH = Math.max(TABLE.minRowH, Math.max(...headLines) * CELL_LINE_H + 2 * TABLE.cellPad);
  const rows: RowSpec[] = [{
    header: true,
    exactHeightTwip: ptToTwip(headH),
    cells: headers.map((h, c) => textParCell(h, {
      wTwip: widths[c], fill: FILL_HEADER, bold: true, borderHex: BORDER_GREY, sizeHalfPt: BODY_HALF,
    }, ptToTwip(CELL_LINE_H))),
  }];
  for (const r of rowsData) {
    const lines = Math.max(1, ...r.map((cell, c) => wrapLinesPt(cell, wrapW(c), BODY_PT).length));
    const h = Math.max(opts.minRowH ?? TABLE.minRowH, lines * CELL_LINE_H + 2 * TABLE.cellPad);
    rows.push({
      exactHeightTwip: ptToTwip(h),
      cells: r.map((cell, c) => textParCell(cell, {
        wTwip: widths[c], borderHex: BORDER_GREY, sizeHalfPt: BODY_HALF,
      }, ptToTwip(CELL_LINE_H))),
    });
  }
  return { kind: "table", colWidths: widths, rows, borders: "grid" };
}

// A full-width bordered image area (one cell, grey border, image centered
// with its aspect ratio preserved) — the PDF's #999 drawing/photo frame.
function imageFrame(img: DocImage, maxWPt: number, maxHPt: number): TableBlock {
  return {
    kind: "table",
    colWidths: [CONTENT_W],
    borders: "none",
    rows: [{
      cells: [{
        wTwip: CONTENT_W,
        borderHex: BORDER_GREY,
        children: [{ kind: "image", img, maxWPt, maxHPt, align: "center" } as ImageBlock],
      }],
    }],
  };
}

// The cover's placeholder band when the main image is missing / unreadable —
// a quiet framed area with the same text the PDF prints.
function placeholderFrame(text: string, heightPt: number): TableBlock {
  return {
    kind: "table",
    colWidths: [CONTENT_W],
    borders: "none",
    rows: [{
      exactHeightTwip: ptToTwip(heightPt),
      cells: [{
        wTwip: CONTENT_W,
        borderHex: "BBBBBB",
        children: [par([{ text, sizeHalfPt: BODY_HALF, color: FOOTER_GREY }], { align: "center" })],
      }],
    }],
  };
}

// ═══ Calculation helpers — copied verbatim from the RLA PDF generator ═══

function calcStepTableRows(steps: RlaCalcStep[]): string[][] {
  // Maximum two decimals for every displayed value (client request) — the
  // engine keeps full internal precision.
  return steps.map((st) => [
    st.label,
    st.formula,
    st.substitution,
    `${fmt(st.value, 2)} ${st.unit}`.trim(),
    st.reference,
  ]);
}

function rateStepsOf(c: RlaComponentResult): RlaCalcStep[] {
  return c.steps.filter(
    (st) =>
      st.label.includes("corrosion rate") ||
      st.label.includes("Corrosion Rate") ||
      st.label.includes("remaining life") ||
      st.label.includes("Remaining life") ||
      st.label.includes("Half remaining"),
  );
}

// ═══ ToC page-number measurement — render the pass-one docx with soffice and
// locate each heading's page via pdftotext landmarks. Falls back to blank
// numbers when the renderer is unavailable. ═══
function measureTocPages(docx: Buffer, landmarks: string[]): Map<string, number> {
  const out = new Map<string, number>();
  let dir: string | null = null;
  try {
    dir = mkdtempSync(join(tmpdir(), "rla-word-toc-"));
    const docxPath = join(dir, "measure.docx");
    const pdfPath = join(dir, "measure.pdf");
    writeFileSync(docxPath, docx);
    const r = spawnSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", dir, docxPath], { timeout: 90_000 });
    if (r.status !== 0 || !existsSync(pdfPath)) return out;
    const text = spawnSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (text.status !== 0) return out;
    const pages = (text.stdout as string).split("\f");
    // scan only the pages AFTER the ToC — every heading also appears as a
    // ToC row, which would otherwise match its own entry.
    const tocIdx = pages.findIndex((p) => p.includes("TABLE OF CONTENTS"));
    let bodyStart = tocIdx >= 0 ? tocIdx + 1 : 0;
    // skip ToC continuation pages (pages dense with dotted-leader rows) so a
    // spilled ToC never reports its own rows as section pages
    while (bodyStart < pages.length && ((pages[bodyStart].match(/\.\s*\.\s*\./g) ?? []).length >= 3)) {
      bodyStart += 1;
    }
    for (const lm of landmarks) {
      for (let i = bodyStart; i < pages.length; i++) {
        if (pages[i].includes(lm)) { out.set(lm, i + 1); break; }
      }
    }
  } catch {
    // no renderer available — the ToC prints without page numbers
  } finally {
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
  return out;
}

// ═══ Entry point ═══
export async function generateRlaReportWord(
  reportId: string,
  tocData?: Array<{ num: string; title: string; indent: boolean; page: number }>,
): Promise<Buffer> {
  // ── Data loading — the SAME DB model + form-state normalizer the PDF
  //    generator uses (copied from renderRlaReportPdf). ──
  const report = await db.rlaAssessment.findUnique({
    where: { id: reportId },
    include: { client: { select: { id: true, name: true, logoPath: true } } },
  });
  if (!report) throw new Error(`RLA report not found: ${reportId}`);
  const state: RlaFormState =
    normalizeRlaFormState("RLA_FIRST_PAGE", safeParse(report.formState)) ??
    normalizeRlaFormState("RLA_FIRST_PAGE", {})!;

  // ── The shared RLA calculation (the editor shows exactly this) ──
  const calc: RlaCalcResult = computeRla(
    state.calc,
    report.inspectionDate instanceof Date
      ? report.inspectionDate.toISOString().slice(0, 10)
      : String(report.inspectionDate ?? "").slice(0, 10),
  );

  // ── Fixed report logos (client request) ── same rule as the PDF: the
  // SAME two predefined assets for EVERY RLA report (rla-logos.ts is the
  // single source of truth), regardless of client, plant, employee account
  // or saved data. loadDocImage preserves the aspect ratio.
  const serviceLogoPath = rlaCompanyLogoPath();
  const clientLogoPath = rlaClientLogoPath();
  const serviceLogo = serviceLogoPath ? await loadDocImage(serviceLogoPath) : null;
  const clientLogo = clientLogoPath ? await loadDocImage(clientLogoPath) : null;
  const signImgs = await Promise.all(
    [state.inspectedBy, state.reviewedBy, state.approvedBy].map(
      async (s) => (s.signaturePath ? loadDocImage(s.signaturePath) : null),
    ),
  );
  const mainImage = state.mainImagePath && existsSync(state.mainImagePath)
    ? await loadDocImage(state.mainImagePath)
    : null;

  // ── Print conditions — a section prints only when enabled AND non-empty
  //    (empty rich sections stay hidden; heading-only sections always print).
  //    The printing SET comes from the shared section plan (built below). ──
  const richSegs = (value: string): PdfRtSeg[] | null => {
    const raw = parseRt1(value);
    const segs = raw ? sanitizeRt1Segs(raw) : null;
    return segs && segs.length > 0 ? segs : null;
  };
  const resultSegs = richSegs(state.result.value);
  const obsSegs = richSegs(state.observationSummary.value);

  // Rich-text blocks into an arbitrary target (the cover captions use it
  // before the body's pushRich exists). defaultAlign applies when a segment
  // carries no explicit alignment (cover captions default to centered).
  const pushRichInto = (target: Block[], segs: PdfRtSeg[], defaultAlign: Align = "both"): void => {
    let currentAlign: string | undefined;
    let paraRuns: RunSpec[] = [];
    const flush = () => {
      if (paraRuns.length === 0) return;
      const align: Align = currentAlign === "center" ? "center"
        : currentAlign === "right" ? "right"
        : currentAlign === "left" ? "left"
        : defaultAlign;
      target.push(par(paraRuns, { align, lineTwip: ptToTwip(RICH_LINE_H), afterTwip: ptToTwip(4) }));
      paraRuns = [];
    };
    for (const seg of segs) {
      if (seg.j !== undefined) currentAlign = seg.j === true ? "both" : seg.j === false ? "left" : seg.j;
      const size = seg.s && seg.s > 0 ? Math.max(14, Math.round(BODY_HALF * seg.s)) : BODY_HALF;
      const chunks = (seg.t ?? "").split("\n");
      chunks.forEach((chunk, ci) => {
        paraRuns.push({
          text: chunk,
          bold: seg.b, italics: seg.i, underline: seg.u,
          color: seg.c ? seg.c.replace("#", "").toUpperCase() : undefined,
          highlight: seg.h, sizeHalfPt: size,
        });
        if (ci < chunks.length - 1) flush();
      });
    }
    flush();
  };

  // ═══ COVER BLOCKS (page 1) ═══
  const cover: Block[] = [];
  {
    // Logo band — service logo | company + report title + equipment | client
    // logo, NO borders (the PDF cover draws the same arrangement).
    const logoWPt = HEADER.logoBoxW * 0.92;
    const logoHPt = HEADER.logoBoxH * 0.88;
    const midW = CONTENT_W - 2 * ptToTwip(HEADER.logoBoxW);
    const centerChildren: ParBlock[] = [
      par(
        [{ text: REPORT_COMPANY_NAME, bold: true, sizeHalfPt: Math.round(REPORT_COMPANY_FONT_PT * 2), color: REPORT_COMPANY_BLUE.replace("#", "").toUpperCase() }],
        { align: "center", lineTwip: ptToTwip(REPORT_COMPANY_FONT_PT + 2) },
      ),
      par(
        [{ text: RLA_REPORT_TITLE, bold: true, sizeHalfPt: Math.round(REPORT_TITLE_FONT_PT * 2) }],
        { align: "center", lineTwip: ptToTwip(REPORT_TITLE_FONT_PT + 2), afterTwip: ptToTwip(4) },
      ),
    ];
    const logoCell = (img: DocImage | null): CellSpec => ({
      wTwip: ptToTwip(HEADER.logoBoxW),
      ...(img ? {} : { borderHex: "DDDDDD" }),
      children: img
        ? [{ kind: "image", img, maxWPt: logoWPt, maxHPt: logoHPt, align: "center" } as ImageBlock]
        : [spacer(56)],
    });
    cover.push({
      kind: "table",
      colWidths: [ptToTwip(HEADER.logoBoxW), midW, ptToTwip(HEADER.logoBoxW)],
      borders: "none",
      rows: [{
        cantSplit: true,
        cells: [
          logoCell(serviceLogo),
          { wTwip: midW, children: centerChildren },
          logoCell(clientLogo),
        ],
      }],
    } as TableBlock);
    // Two editable caption lines ABOVE the equipment image (line 1 =
    // Equipment Name, line 2 = equipment description / title) — rich text
    // with the shared formatting (bold / italic / colour / gold highlight /
    // alignment). NO client/report details table and NO sign-off boxes on
    // the first page (explicit client request).
    cover.push(spacer(8));
    for (const cap of [state.frontCaption1, state.frontCaption2]) {
      const capSegs = richSegs(cap.value);
      if (capSegs) pushRichInto(cover, capSegs, "center");
    }
    cover.push(spacer(6));
    // Main image — framed and centered, aspect ratio preserved (never
    // stretched or cropped), the same quiet placeholder when absent.
    if (mainImage) {
      cover.push(imageFrame(mainImage, MAIN_IMG_MAX_W, MAIN_IMG_MAX_H));
    } else {
      cover.push(placeholderFrame(
        state.mainImagePath
          ? "[The main image could not be embedded]"
          : "Main image will appear here — upload one from the RLA editor.",
        470,
      ));
    }
  }

  // ═══ BODY BLOCKS (pages 3+) — built first so the ToC rows are known ═══
  // The SAME numbered plan the PDF and the editor consume (buildRlaSectionPlan):
  // 1 Equipment Drawing · 2 Equipment Technical Data (2.1 Reference Standard ·
  // 2.2 Scope of Inspection) · 3 Site Observation (3.1–3.6) · 4 Result ·
  // 5 Observation and Summary · 6 Remanent Life Summary · 7 Remanent Life
  // Calculation (7.1–7.7) · 8 Inspection Photographs.
  const bodyBlocks: Block[] = [];
  const collected: Array<{ num: string; title: string; level: 0 | 1 | 2; landmark: string }> = [];
  const plan = buildRlaSectionPlan(state);
  let planIdx = 0;
  // Consume the plan: returns the numbered entry when the next planned
  // section is `key`; null means that section does not print.
  const take = (key: string): RlaSectionPlanEntry | null => {
    const e = plan[planIdx];
    if (e && e.key === key) {
      planIdx += 1;
      return e;
    }
    return null;
  };
  const pushToc = (entry: RlaSectionPlanEntry): void => {
    collected.push({ num: entry.num, title: entry.title, level: entry.level, landmark: `${entry.num}. ${entry.title}` });
  };

  const mainHeading = (text: string, gapBefore = 0): void => {
    bodyBlocks.push(par(
      [{ text, bold: true, sizeHalfPt: MAIN_HALF }],
      {
        lineTwip: ptToTwip(MAIN_PT), beforeTwip: ptToTwip(gapBefore),
        afterTwip: ptToTwip(6), keepNext: true,
      },
    ));
  };
  const subHeading = (text: string, gapBefore = 0): void => {
    bodyBlocks.push(par(
      [{ text, bold: true, sizeHalfPt: SUB_HALF }],
      {
        lineTwip: ptToTwip(SUB_PT), beforeTwip: ptToTwip(gapBefore),
        afterTwip: ptToTwip(4), keepNext: true,
      },
    ));
  };
  const subSubHeading = (text: string, gapBefore = 0): void => {
    bodyBlocks.push(par(
      [{ text, bold: true, sizeHalfPt: BODY_HALF }],
      {
        lineTwip: ptToTwip(CELL_LINE_H), beforeTwip: ptToTwip(gapBefore),
        afterTwip: ptToTwip(3), keepNext: true,
      },
    ));
  };
  // Plan-aware numbered heading (0 = 16 pt, 1 = 14.5 pt, 2 = 12.5 pt bold).
  const planHeading = (entry: RlaSectionPlanEntry, gapBefore = 0): void => {
    const text = `${entry.num}. ${entry.title}`;
    if (entry.level === 0) mainHeading(text, gapBefore);
    else if (entry.level === 1) subHeading(text, gapBefore);
    else subSubHeading(text, gapBefore);
    pushToc(entry);
  };
  // Labeled sub-block inside a Details subsection — unnumbered, kept with
  // its content (Observation and Results / Acceptance Criteria).
  const pushLabeledRich = (label: string, value: string): void => {
    const segs = richSegs(value);
    if (!segs) return;
    subSubHeading(label, 4);
    pushRich(segs);
  };
  const pushNarrative = (value: string): void => {
    const segs = richSegs(value);
    if (segs) pushRich(segs);
  };

  // ── Rich-text section — the shared RT1 engine's Word rendering (the same
  //    run model the Hardness/ECT Word generators use): bold / italic /
  //    underline / colour / highlight / list markers / justification ──
  const pushRich = (segs: PdfRtSeg[]): void => {
    let listCounter = 0;
    let currentAlign: string | undefined;
    let paraRuns: RunSpec[] = [];
    const flush = () => {
      if (paraRuns.length === 0) return;
      const align: Align = currentAlign === "center" ? "center"
        : currentAlign === "right" ? "right"
        : currentAlign === "left" ? "left"
        : "both"; // the PDF renders narrative sections justified
      bodyBlocks.push(par(paraRuns, { align, lineTwip: ptToTwip(RICH_LINE_H), afterTwip: ptToTwip(6) }));
      paraRuns = [];
    };
    for (const seg of segs) {
      if (seg.lb === "ol") { flush(); listCounter += 1; paraRuns = [{ text: `${listCounter}. ` }]; currentAlign = undefined; }
      if (seg.lb === "ul") { flush(); paraRuns = [{ text: "• " }]; currentAlign = undefined; }
      if (seg.j !== undefined) currentAlign = seg.j === true ? "both" : seg.j === false ? "left" : seg.j;
      const size = seg.s && seg.s > 0 ? Math.max(14, Math.round(BODY_HALF * seg.s)) : BODY_HALF;
      const chunks = (seg.t ?? "").split("\n");
      chunks.forEach((chunk, ci) => {
        paraRuns.push({
          text: chunk,
          bold: seg.b, italics: seg.i, underline: seg.u,
          color: seg.c ? seg.c.replace("#", "").toUpperCase() : undefined,
          highlight: seg.h, sizeHalfPt: size,
        });
        if (ci < chunks.length - 1) flush();
      });
    }
    flush();
  };

  // ── Photographs of one subsection — heading + one photograph per page ──
  const pushPhotoGroup = async (entry: RlaSectionPlanEntry, photos: Array<{ path: string; caption: string; enabled: boolean }>): Promise<void> => {
    const printable: Array<{ path: string; caption: string }> = [];
    for (const p of photos) {
      if (!p.enabled || !p.path || !existsSync(p.path)) continue;
      printable.push({ path: p.path, caption: p.caption });
    }
    if (!printable.length) return; // files vanished — numbering stays consistent
    planHeading(entry, 4);
    for (const [pi, photo] of printable.entries()) {
      const img = await loadDocImage(photo.path);
      if (!img) continue;
      if (pi > 0) bodyBlocks.push(pageBreak());
      const cap = photo.caption.trim();
      const headH = CELL_LINE_H + 6;
      const capH = cap ? wrapLinesPt(cap, USABLE_W - 12, BODY_PT).length * CELL_LINE_H + 8 : 0;
      bodyBlocks.push(par(
        [{ text: `Photograph ${pi + 1}`, bold: true, sizeHalfPt: BODY_HALF }],
        { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(6), keepNext: true },
      ));
      bodyBlocks.push(imageFrame(img, USABLE_W - 24, Math.max(120, CONTENT_H_PT - headH - capH - 14) - 12));
      if (cap) {
        bodyBlocks.push(par(
          [{ text: cap, sizeHalfPt: BODY_HALF }],
          { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
        ));
      }
    }
  };

  // ── 1 EQUIPMENT DRAWING — one drawing per page: heading ABOVE, framed
  //    drawing, editable caption BELOW (moved to the FRONT of the report) ──
  const drawingEntry = take("drawing");
  if (drawingEntry) {
    let first = true;
    for (const drawing of state.drawings) {
      if (!drawing.enabled || !drawing.imagePath || !existsSync(drawing.imagePath)) continue;
      if (first) { pushToc(drawingEntry); first = false; }
      bodyBlocks.push(pageBreak());
      const headText = drawing.heading.trim() || "Drawing";
      const headLines = wrapLinesPt(headText, USABLE_W - 6, BODY_PT, true).length;
      const headH = headLines * CELL_LINE_H + 6;
      bodyBlocks.push(par(
        [{ text: headText, bold: true, sizeHalfPt: BODY_HALF }],
        { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(6), keepNext: true },
      ));
      const img = await loadDocImage(drawing.imagePath);
      if (img) {
        const cap = drawing.caption.trim();
        const capH = cap ? wrapLinesPt(cap, USABLE_W - 12, BODY_PT).length * CELL_LINE_H + 8 : 0;
        bodyBlocks.push(imageFrame(img, USABLE_W - 24, Math.max(120, CONTENT_H_PT - headH - capH - 14) - 12));
        if (cap) {
          bodyBlocks.push(par(
            [{ text: cap, sizeHalfPt: BODY_HALF }],
            { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
          ));
        }
      } else {
        bodyBlocks.push(par(
          [{ text: "[The drawing could not be read]", italics: true, sizeHalfPt: BODY_HALF, color: FOOTER_GREY }],
          { align: "center", lineTwip: ptToTwip(CELL_LINE_H) },
        ));
      }
    }
  }

  // ── 2 EQUIPMENT TECHNICAL DATA (+ 2.1 Reference Standard · 2.2 Scope of
  //    Inspection — the scope sits immediately before Site Observation) ──
  const techEntry = take("techData");
  if (techEntry) {
    planHeading(techEntry, 4);
    // Banded parameter table — one sub-table per category band, fixed units
    // printed as part of the value format.
    for (const cat of RLA_TECH_CATEGORIES) {
      const catRows = state.equipmentTechData.rows.filter((r) => r.category === cat);
      if (!catRows.length) continue;
      subSubHeading(cat, 6);
      bodyBlocks.push(gridTable(
        ["Parameter", "Value"],
        [240, USABLE_W - 240],
        catRows.map((r) => [r.label, r.value.trim() ? `${r.value.trim()}${r.unit ? ` ${r.unit}` : ""}` : "\u2014"]),
      ));
      bodyBlocks.push(spacer(4));
    }
    bodyBlocks.push(spacer(TABLE.blockGap));

    const refEntry = take("refStandard");
    if (refEntry) {
      planHeading(refEntry, 4);
      bodyBlocks.push(gridTable(
        ["S.No", "Standard / Code", "Description"],
        [36, 180, USABLE_W - 216],
        state.referenceStandards.rows.map((r, i) => [
          String(i + 1), // S.No is always the row's position — auto-numbered
          r.code.trim() || "\u2014",
          r.description.trim() || "\u2014",
        ]),
      ));
      bodyBlocks.push(spacer(TABLE.blockGap));
    }

    const scopeEntry = take("scope");
    if (scopeEntry) {
      planHeading(scopeEntry, 4);
      const scopeSegs = richSegs(state.scopeOfInspection.text.value);
      if (scopeSegs) pushRich(scopeSegs);
      if (state.scopeOfInspection.rows.length > 0) {
        bodyBlocks.push(spacer(4));
        bodyBlocks.push(gridTable(
          ["Inspection Type", "Purpose"],
          [180, USABLE_W - 180],
          state.scopeOfInspection.rows.map((r) => [
            r.inspectionType.trim() || "\u2014",
            r.purpose.trim() || "\u2014",
          ]),
        ));
      }
      bodyBlocks.push(spacer(TABLE.blockGap));
    }
  }

  // ── 3 SITE OBSERVATION (3.1 API Visual · 3.2 UT · 3.3 Weld Scan · 3.4 MPT ·
  //    3.5 DPT · 3.6 Hardness — each with Parameters / Details / Photographs) ──
  const soEntry = take("siteObservation");
  if (soEntry) {
    planHeading(soEntry, 4);
    const av = state.siteObservation.apiVisual;
    const avEntry = take("apiVisual");
    if (avEntry) {
      planHeading(avEntry, 4);
      const extEntry = take("av.external");
      if (extEntry) {
        planHeading(extEntry, 2);
        const segs = richSegs(av.external.value);
        if (segs) pushRich(segs);
      }
      const extPhotosEntry = take("av.externalPhotos");
      if (extPhotosEntry) await pushPhotoGroup(extPhotosEntry, av.externalPhotos);
      const intEntry = take("av.internal");
      if (intEntry) {
        planHeading(intEntry, 2);
        const segs = richSegs(av.internal.value);
        if (segs) pushRich(segs);
      }
      const intPhotosEntry = take("av.internalPhotos");
      if (intPhotosEntry) await pushPhotoGroup(intPhotosEntry, av.internalPhotos);
    }

    const renderMethod = async (
      key: string,
      g: typeof state.siteObservation.utThickness,
      paramsKey: string | null,
      detailsKey: string,
      photosKey: string,
      renderDetails: () => void,
    ): Promise<void> => {
      const gEntry = take(key);
      if (!gEntry) return;
      planHeading(gEntry, 4);
      const pEntry = paramsKey ? take(paramsKey) : null;
      if (pEntry) {
        planHeading(pEntry, 2);
        bodyBlocks.push(gridTable(
          ["Parameter", "Value"],
          [180, USABLE_W - 180],
          g.parameters.map((r) => [r.parameter.trim() || "\u2014", r.value.trim() || "\u2014"]),
        ));
        bodyBlocks.push(spacer(4));
      }
      const dEntry = take(detailsKey);
      if (dEntry) {
        planHeading(dEntry, 2);
        renderDetails();
      }
      const phEntry = take(photosKey);
      if (phEntry) await pushPhotoGroup(phEntry, g.photos);
    };

    // 4.2 UT Thickness Measurement — Probe Details (parameters) removed:
    // readings with a computed Avg. column, narrative and photographs only.
    await renderMethod("ut", state.siteObservation.utThickness, null, "ut.readings", "ut.photos", () => {
      const g2 = state.siteObservation.utThickness;
      if (g2.readings.length > 0) {
        bodyBlocks.push(gridTable(
          ["Sl.", "Component", "Location", "R1 (mm)", "R2 (mm)", "R3 (mm)", "Avg. (mm)"],
          [30, 95, 125, 52, 52, 52, USABLE_W - 406],
          g2.readings.map((r, i) => [
            String(i + 1),
            r.component.trim() || "\u2014",
            r.location.trim() || "\u2014",
            r.r1.trim() || "\u2014",
            r.r2.trim() || "\u2014",
            r.r3.trim() || "\u2014",
            utAverage(r) || "\u2014",
          ]),
        ));
        bodyBlocks.push(spacer(4));
      }
      pushNarrative(g2.narrative.value);
    });

    // 3.3 Weld Scan — Item | Description details.
    await renderMethod("weld", state.siteObservation.weldScan, "weld.params", "weld.details", "weld.photos", () => {
      const g2 = state.siteObservation.weldScan;
      if (g2.details.length > 0) {
        bodyBlocks.push(gridTable(
          ["Item", "Description"],
          [180, USABLE_W - 180],
          g2.details.map((r) => [r.item.trim() || "\u2014", r.description.trim() || "\u2014"]),
        ));
        bodyBlocks.push(spacer(4));
      }
      pushNarrative(g2.narrative.value);
    });

    // 3.4 MPT / 3.5 DPT — details narrative + Observation and Results.
    for (const gKey of ["mpt", "dpt"] as const) {
      const g2 = state.siteObservation[gKey];
      await renderMethod(gKey, g2, `${gKey}.params`, `${gKey}.details`, `${gKey}.photos`, () => {
        pushNarrative(g2.narrative.value);
        pushLabeledRich("Observation and Results", g2.results.value);
      });
    }

    // 3.6 Hardness Testing — readings + acceptance criteria.
    await renderMethod("hardness", state.siteObservation.hardness, "hardness.params", "hardness.details", "hardness.photos", () => {
      const g2 = state.siteObservation.hardness;
      if (g2.hardnessReadings.length > 0) {
        bodyBlocks.push(gridTable(
          ["Sl.", "Location / Component", "Value 1", "Value 2", "Value 3", "Remarks"],
          [30, 150, 58, 58, 58, USABLE_W - 354],
          g2.hardnessReadings.map((r, i) => [
            String(i + 1),
            r.location.trim() || "\u2014",
            r.v1.trim() || "\u2014",
            r.v2.trim() || "\u2014",
            r.v3.trim() || "\u2014",
            r.remarks.trim() || "\u2014",
          ]),
        ));
        bodyBlocks.push(spacer(4));
      }
      pushLabeledRich("Acceptance Criteria", g2.acceptance.value);
    });
  }

  // ── 4 RESULT · 5 OBSERVATION AND SUMMARY · 6 REMNANT LIFE SUMMARY — the
  //    three headings ALWAYS print (6 is bare; the client provides its
  //    table later) ──
  const resultEntry = take("result");
  if (resultEntry) {
    planHeading(resultEntry, 4);
    if (resultSegs) pushRich(resultSegs);
    bodyBlocks.push(spacer(TABLE.blockGap));
  }
  const obsEntry = take("observationSummary");
  if (obsEntry) {
    planHeading(obsEntry, 8);
    if (obsSegs) pushRich(obsSegs);
    bodyBlocks.push(spacer(TABLE.blockGap));
  }
  const rlSummaryEntry = take("rlSummary");
  if (rlSummaryEntry) planHeading(rlSummaryEntry, 8); // heading only — NO table

  // ── 7 REMANENT LIFE CALCULATION — ALWAYS on its own fresh page ──
  const readingsTable = (title: string, r: RlaComponentResult): void => {
    const intervals = title === "Shell"
      ? state.calc.readingsShell
      : title === "Dish end"
        ? state.calc.readingsDish
        : null;
    // Intervals follow the engine: derived from the inspection dates when a
    // valid date pair is present (client request), otherwise the typed years.
    const derived = intervals ? derivedRlaIntervals(intervals) : null;
    const ltShown = derived?.lt !== null && derived?.lt !== undefined && derived.lt !== null
      ? derived.lt.toFixed(2)
      : intervals?.intervalLt || "\u2014";
    const stShown = derived?.st !== null && derived?.st !== undefined && derived.st !== null
      ? derived.st.toFixed(2)
      : intervals?.intervalSt || "\u2014";
    const datesShown = intervals
      ? `${intervals.dateInitial || "\u2014"} / ${intervals.datePrevious || "\u2014"} / ${intervals.dateCurrent || "\u2014"}`
      : "\u2014";
    bodyBlocks.push(gridTable(
      ["Component", "t initial (mm)", "t previous (mm)", "t actual (mm)", "Intervals LT / ST (yr)", "Inspection dates (initial / previous / current)"],
      [90, 88, 88, 88, 85, 100],
      [[
        title,
        r.tInitial !== null ? fmt(r.tInitial, 2) : "\u2014",
        r.tPrevious !== null ? fmt(r.tPrevious, 2) : "\u2014",
        fmt(r.tActual, 2),
        `${ltShown} / ${stShown}`,
        datesShown,
      ]],
    ));
  };

  const calcEntry = take("remanentLifeCalculation");
  if (calcEntry) {
    bodyBlocks.push(pageBreak()); // separate page, exactly as the client specified
    planHeading(calcEntry, 0);
    if (state.remanentLifeCalculation.enabled) {
      subHeading("Design Data and Head Geometry", 4);
      bodyBlocks.push(gridTable(["Parameter", "Value", "Unit", "Reference"], [150, 180, 90, 119], [
        ["Equipment", state.equipmentName.trim() || "\u2014", "", ""],
        ["Vessel orientation", state.calc.vesselOrientation === "VERTICAL" ? "Vertical pressure vessel" : "Horizontal pressure vessel", "", ""],
        ["Head type (dish end)", RLA_HEAD_LABEL[state.calc.headType], "", RLA_HEAD_CLAUSE[state.calc.headType]],
        ["Design pressure P", fmt(Number(state.calc.designPressure) || null, 4), state.calc.pressureUnit === "MPa" ? "MPa" : state.calc.pressureUnit === "KGF_CM2" ? "kg/cm\u00b2" : state.calc.pressureUnit === "BAR" ? "bar" : "psi", "\u2014"],
        ["Allowable stress S", fmt(Number(state.calc.allowableStress) || null, 2), state.calc.stressUnit === "MPa" ? "MPa" : state.calc.stressUnit === "KGF_CM2" ? "kg/cm\u00b2" : state.calc.stressUnit === "BAR" ? "bar" : "psi", "ASME Sec. II, Part D"],
        ["Weld joint efficiency E", fmt(Number(state.calc.jointEfficiency) || null, 2), "\u2014", "ASME VIII-1, UW-12"],
        ["Corrosion allowance CA", fmt(lengthToMm(Number(state.calc.corrosionAllowance) || 0, state.calc.corrosionAllowanceUnit) || null, 2), "mm", "\u2014"],
        ["Shell inside diameter D", fmt(lengthToMm(Number(state.calc.shellDiameterMm) || 0, state.calc.shellDiameterUnit) || null, 1), "mm", "\u2014"],
        ["Shell design thickness", fmt(lengthToMm(Number(state.calc.shellDesignThicknessMm) || 0, state.calc.shellDesignThicknessUnit) || null, 2), "mm", "\u2014"],
        ["Dish end inside diameter D", fmt(lengthToMm(Number(state.calc.dishDiameterMm) || 0, state.calc.dishDiameterUnit) || null, 1), "mm", "\u2014"],
        ["Dish end design thickness", fmt(lengthToMm(Number(state.calc.dishDesignThicknessMm) || 0, state.calc.dishDesignThicknessUnit) || null, 2), "mm", "\u2014"],
        ["Shell MOC", state.calc.shellMoc || "\u2014", "", ""],
        ["Head MOC", state.calc.headMoc || "\u2014", "", ""],
        ["Nozzle MOC", state.calc.nozzleMoc || "\u2014", "", ""],
      ]));
      bodyBlocks.push(spacer(6));
    }
    for (const key of RLA_CALC_KEYS) {
      const subEntry = take(`calc.${key}`);
      if (!subEntry) continue;
      planHeading(subEntry, 6);
      switch (key) {
        case "shellLife": {
          if (calc.shell) {
            readingsTable("Shell", calc.shell);
            bodyBlocks.push(spacer(4));
            bodyBlocks.push(gridTable(
              ["Step", "Formula", "Substitution", "Result", "Reference"],
              CALC_TABLE_COLS,
              calcStepTableRows(rateStepsOf(calc.shell)),
            ));
          }
          break;
        }
        case "dishEndLife": {
          if (calc.dish) {
            readingsTable("Dish end", calc.dish);
            bodyBlocks.push(spacer(4));
            bodyBlocks.push(gridTable(
              ["Step", "Formula", "Substitution", "Result", "Reference"],
              CALC_TABLE_COLS,
              calcStepTableRows(rateStepsOf(calc.dish)),
            ));
          }
          break;
        }
        case "nozzleLife": {
          for (const nz of calc.nozzles) {
            subHeading(nz.label, 4);
            if (nz.tActual !== null) {
              bodyBlocks.push(gridTable(
                ["Nozzle", "t initial (mm)", "t previous (mm)", "t actual (mm)", "Pipe OD (mm)"],
                [107.8, 107.8, 107.8, 107.8, 107.8],
                [[nz.label, nz.tInitial !== null ? fmt(nz.tInitial, 2) : "\u2014", nz.tPrevious !== null ? fmt(nz.tPrevious, 2) : "\u2014", fmt(nz.tActual, 2), nz.odMm !== null ? fmt(nz.odMm, 2) : "\u2014"]],
              ));
              bodyBlocks.push(spacer(4));
              bodyBlocks.push(gridTable(
                ["Step", "Formula", "Substitution", "Result", "Reference"],
                CALC_TABLE_COLS,
                calcStepTableRows(rateStepsOf(nz)),
              ));
            }
            bodyBlocks.push(spacer(4));
          }
          break;
        }
        case "allowableStress": {
          bodyBlocks.push(gridTable(
            ["Component", "MOC", "Max. allowable stress S", "Joint efficiency E"],
            [110, 175, 130, 124],
            [
              ["Shell", state.calc.shellMoc || "\u2014", `${fmt(Number(state.calc.allowableStress) || null, 2)} ${state.calc.stressUnit === "MPa" ? "MPa" : state.calc.stressUnit === "KGF_CM2" ? "kg/cm\u00b2" : "psi"}`, fmt(Number(state.calc.jointEfficiency) || null, 2)],
              ["Dish end", state.calc.headMoc || "\u2014", "\u2014", "\u2014"],
              ["Nozzles", state.calc.nozzleMoc || "\u2014", "\u2014", "\u2014"],
            ],
          ));
          bodyBlocks.push(spacer(4));
          break;
        }
        case "shellMinThickness": {
          if (calc.shell) {
            bodyBlocks.push(gridTable(
              ["Step", "Formula", "Substitution", "Result", "Reference"],
              CALC_TABLE_COLS,
              calcStepTableRows(calc.shell.steps),
            ));
            bodyBlocks.push(spacer(4));
          }
          break;
        }
        case "dishEndMinThickness": {
          if (calc.dish) {
            bodyBlocks.push(gridTable(
              ["Step", "Formula", "Substitution", "Result", "Reference"],
              CALC_TABLE_COLS,
              calcStepTableRows(calc.dish.steps),
            ));
            bodyBlocks.push(spacer(4));
          }
          break;
        }
        case "nozzleMinThickness": {
          for (const nz of calc.nozzles) {
            subHeading(nz.label, 4);
            if (nz.steps.length > 0) {
              bodyBlocks.push(gridTable(
                ["Step", "Formula", "Substitution", "Result", "Reference"],
                CALC_TABLE_COLS,
                calcStepTableRows(nz.steps),
              ));
              bodyBlocks.push(spacer(4));
            }
          }
          break;
        }
      }
    }
    // Applicable code references (RLA Calculation Software.pdf §7).
    if (state.remanentLifeCalculation.enabled) {
      subHeading("Applicable Code References", 8);
      const refs: string[][] = [
        ["Cylindrical shell", "ASME VIII-1, UG-27(c)(1)"],
        [state.calc.headType === "TORI_STANDARD" ? "Standard torispherical head" : state.calc.headType === "TORI_GENERAL" ? "General torispherical head" : state.calc.headType === "HEMISPHERICAL" ? "Hemispherical head" : state.calc.headType === "FLAT" ? "Flat head" : state.calc.headType === "CONICAL" ? "Conical head" : "Ellipsoidal head", RLA_HEAD_CLAUSE[state.calc.headType]],
        ["Nozzle neck thickness", "ASME VIII-1, UG-45 + UG-16(b)"],
        ["Allowable stress", "ASME Section II, Part D"],
        ["Joint efficiency", "ASME VIII-1, UW-12"],
        ["Remaining life calculation", "API 510, Section 7.1 / 7.2 (11th edition)"],
        ["General metal loss", "API 579-1, Part 4"],
        ["Local metal loss", "API 579-1, Part 5"],
        ["Pitting corrosion", "API 579-1, Part 6"],
      ];
      bodyBlocks.push(gridTable(["Assessment", "Code reference"], [269, 270], refs));
      bodyBlocks.push(spacer(4));
      const note = "The formulas above are for internal pressure and are subject to the respective code applicability limits. Verify the clause references and formula applicability limits against the controlled copy of the applicable ASME code edition before issuing the final client report.";
      bodyBlocks.push(par(
        [{ text: note, sizeHalfPt: BODY_HALF, color: NOTE_GREY }],
        { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
      ));
    }
  }

  // ── 8 INSPECTION PHOTOGRAPHS — one per page, heading ABOVE, caption BELOW ──
  const photosEntry = take("photos");
  if (photosEntry) {
    const printablePhotos = state.photos.filter((p) => p.enabled && !!p.path && existsSync(p.path));
    if (printablePhotos.length > 0) {
      planHeading(photosEntry, 4);
      for (const [pi, photo] of printablePhotos.entries()) {
        const img = await loadDocImage(photo.path);
        if (!img) continue;
        if (pi > 0) bodyBlocks.push(pageBreak());
        const cap = photo.caption.trim();
        const headH = CELL_LINE_H + 6;
        const capH = cap ? wrapLinesPt(cap, USABLE_W - 12, BODY_PT).length * CELL_LINE_H + 8 : 0;
        bodyBlocks.push(par(
          [{ text: `Photograph ${pi + 1}`, bold: true, sizeHalfPt: BODY_HALF }],
          { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(6), keepNext: true },
        ));
        bodyBlocks.push(imageFrame(img, USABLE_W - 24, Math.max(120, CONTENT_H_PT - headH - capH - 14) - 12));
        if (cap) {
          bodyBlocks.push(par(
            [{ text: cap, sizeHalfPt: BODY_HALF }],
            { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
          ));
        }
      }
    }
  }
  const hasBody = plan.length > 0;
  // ═══ ToC rows — the SAME entry list the PDF's pushToc collects (hierarchical
  //     plan numbers, indented by level). Fixed row rhythm — when the entries
  //     exceed one page the index continues onto the next page, exactly like
  //     the PDF; fonts and spacing are NEVER reduced. Page numbers come from
  //     tocData (pass two) or stay blank in pass one for the measuring pass. ═══
  const tocEntries: RlaTocEntry[] =
    tocData && tocData.length > 0
      ? tocData.map((t) => ({ num: t.num, title: t.title, level: (t.indent ? 1 : 0) as 0 | 1 | 2, page: t.page }))
      : collected.map((c) => ({ num: c.num, title: c.title, level: c.level, page: 0 }));
  const tocRows: Block[] = [];
  {
    for (const e of tocEntries) {
      const pageStr = e.page > 0 ? String(e.page) : "";
      const pageW = textWidthPt(pageStr, BODY_PT, e.level === 0);
      const label = `${e.num}. ${e.title}`;
      // Manual truncation keeps every entry on one line (the PDF's rule).
      const maxLabelW = USABLE_W - pageW - 30 - (e.level > 0 ? e.level * 16 : 0);
      let label2 = label;
      const labelW = textWidthPt(label2, BODY_PT, e.level === 0);
      if (labelW > maxLabelW) {
        const keep = Math.floor((maxLabelW / Math.max(1, labelW)) * label2.length);
        label2 = label2.slice(0, Math.max(1, keep - 1)) + "\u2026";
      }
      tocRows.push({
        kind: "par",
        runs: [
          { text: label2, bold: e.level === 0, sizeHalfPt: BODY_HALF },
          { text: "\t", sizeHalfPt: BODY_HALF },
          { text: pageStr, bold: e.level === 0, sizeHalfPt: BODY_HALF },
        ],
        lineTwip: ptToTwip(CELL_LINE_H),
        afterTwip: ptToTwip(6),
        indentLeftTwip: e.level > 0 ? ptToTwip(e.level * 16) : undefined,
        tabStop: { positionTwip: CONTENT_W - ptToTwip(6), leader: "dot" },
      } as ParBlock);
    }
  }

  // ═══ ASSEMBLY — cover → ToC → body, then validate & correct, then pack ═══
  const body: Block[] = [
    ...cover,
    pageBreak(),
    par(
      [{ text: "TABLE OF CONTENTS", bold: true, sizeHalfPt: MAIN_HALF }],
      { lineTwip: ptToTwip(MAIN_PT), afterTwip: ptToTwip(10), keepNext: true },
    ),
    ...tocRows,
  ];
  if (hasBody) body.push(pageBreak());
  body.push(...bodyBlocks);

  const validation = validateAndCorrectBlocks(body);
  if (validation.corrections.length > 0) {
    console.warn("[rla-docx] layout corrections applied:", validation.corrections);
  }

  const doc = new Document({
    styles: { default: { document: { run: { font: FONT_FAMILY, size: BODY_HALF } } } },
    sections: [{
      properties: {
        page: {
          size: { width: DOCX.pageWTwip, height: DOCX.pageHTwip },
          margin: {
            top: ptToTwip(PAGE.margin),       // body starts at the PDF's 28 pt margin
            right: DOCX.marginTwip,
            bottom: ptToTwip(62),             // content stops at the RLA PDF's CONTENT_BOTTOM
            left: DOCX.marginTwip,
            header: ptToTwip(PAGE.margin),
            footer: ptToTwip(11),             // "Page N" at the PDF's footer position
          },
        },
      },
      footers: { default: pageFooter() },
      children: materialise(body),
    }],
  });

  const packed = Buffer.from(await Packer.toBuffer(doc));

  // Pass two — measure where each heading landed and REGENERATE with real
  // ToC page numbers (only when the caller did not supply them).
  if (!tocData || tocData.length === 0) {
    const measured = measureTocPages(packed, collected.map((c) => c.landmark));
    if (measured.size > 0) {
      // every printed ToC row gets a page: direct landmark hit, or inherit
      // the next measured entry's page. Numbers/levels come from the plan.
      const numbered: RlaTocEntry[] = collected.map((c) => ({
        num: c.num,
        title: c.title,
        level: c.level,
        page: measured.get(c.landmark) ?? 0,
      }));
      for (let i = numbered.length - 1; i >= 0; i--) {
        if (numbered[i].page === 0) numbered[i].page = numbered[i + 1]?.page ?? 0;
      }
      return generateRlaReportWord(reportId, numbered.map((n) => ({ num: n.num, title: n.title, indent: n.level > 0, page: n.page })));
    }
  }
  return packed;
}

// ── The "Page N" footer — the same furniture as the PDF's drawFooter ──
function pageFooter(): Footer {
  return new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 0, line: ptToTwip(PAGE.footerFontSize + 2), lineRule: LineRuleType.EXACT },
      children: [
        new TextRun({ text: "Page ", font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: FOOTER_GREY }),
        new TextRun({ children: [PageNumber.CURRENT], font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: FOOTER_GREY }),
      ],
    })],
  });
}
