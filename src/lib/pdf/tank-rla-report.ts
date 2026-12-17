// ─── Tank RLA PDF generator (REBUILT to match the Vessel RLA structure) ───
//
// Cover = Vessel RLA first-page design: fixed TQ Cert (left) + TÜV INDIA
// (right) logos, centered company name + report title, two caption lines,
// main asset photograph, footer. No asset-details table, no sign-off boxes
// on the cover (matching Vessel RLA).
//
// Body sections in Vessel RLA document order: Tank Technical Data → Tank
// Nozzle Data → Tank Drawing – Shell (one drawing per page) → UT Thickness
// Measurement – Shell (Loc-1…Loc-8) → Observation and Summary → Conclusions
// & Recommendations → Sign-off. Tables use the family style (header fill
// #eef2f7, borders #999/#bbb, 9.5 pt) with headers repeated on every
// continuation page. The TOC page numbers are produced by the same
// converging multi-pass mechanics as the Vessel RLA PDF — never hardcoded.
import PDFDocument from "pdfkit";
import type PDFKit from "pdfkit";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { PassThrough } from "stream";
import { db } from "@/lib/db";
import {
  MARGIN,
  FONT_BOLD,
  FONT_REGULAR,
  loadEmbeddableImage,
  imageSize,
  fitInside,
} from "./pipeline-report";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
} from "@/lib/report-frontpage";
import { rlaCompanyLogoPath, rlaClientLogoPath } from "@/lib/rla-logos";
import { vutmFractionDisplay } from "@/lib/vessel-ut-reference";
import {
  TANK_RLA_REPORT_TITLE,
  TANK_RLA_CUSTOM,
  TANK_RLA_UT_LOCATIONS,
  normalizeTankRlaFormState,
  buildTankRlaSectionPlan,
  resolveLocationMinT,
  resolveLocationWallLoss,
  isLocationMinAuto,
  isLocationWallLossAuto,
  type TankRlaFormState,
  type TankRlaSignatory,
  type TankRlaTechnicalData,
  type TankRlaNozzleRow,
  type TankRlaUtShell,
  type TankRlaSectionPlanEntry,
} from "@/lib/tank-rla-form";

// ── Display helpers — resolve a dropdown-with-Custom field to its printed
//    text (the chosen option, or the free Custom text when Custom was picked). ──
function resolveOption(value: string, custom: string): string {
  if (!value) return "";
  if (value === TANK_RLA_CUSTOM) return custom || "";
  return value;
}

/** Rendered nozzle size with the inch mark: standard NPS → "6″" / "1¼″";
    custom numeric → "6.5″". Blank when nothing is set. */
function nozzleSizeDisplay(n: TankRlaNozzleRow): string {
  if (n.size === TANK_RLA_CUSTOM) return n.sizeCustom ? `${n.sizeCustom}\u2033` : "";
  if (!n.size) return "";
  // Standard NPS labels come from the verified dataset; vutmFractionDisplay
  // appends the ″ inch mark (and vulgar-fraction glyphs the chart uses).
  return vutmFractionDisplay(n.size);
}

/** Rendered nozzle schedule: the short label as stored, or the Custom text. */
function nozzleScheduleDisplay(n: TankRlaNozzleRow): string {
  if (n.schedule === TANK_RLA_CUSTOM) return n.scheduleCustom || "";
  return n.schedule || "";
}

/** Rendered nozzle number / description (Custom resolved). */
function nozzleNoDisplay(n: TankRlaNozzleRow): string {
  return n.nozzleNo === TANK_RLA_CUSTOM ? (n.nozzleNoCustom || "") : (n.nozzleNo || "");
}
function nozzleDescDisplay(n: TankRlaNozzleRow): string {
  return n.description === TANK_RLA_CUSTOM ? (n.descriptionCustom || "") : (n.description || "");
}

// ── Tank Technical Data → ordered {key, value} rows for the key/value table.
//    Only filled fields are emitted. Units are appended SEPARATELY (KL, mm, m,
//    °C, bar…) so the stored numeric value is never mixed with its unit.
//    Dropdown-with-Custom fields print the chosen option or the Custom text.
function techDataRows(t: TankRlaTechnicalData): Array<{ key: string; value: string }> {
  const out: Array<{ key: string; value: string }> = [];
  const push = (key: string, value: string): void => {
    const v = String(value ?? "").trim();
    if (v) out.push({ key, value: v });
  };
  push("Asset No.", t.assetNo);
  push("Asset Description", t.assetDescription);
  push("Capacity", t.capacity ? `${t.capacity} KL` : "");
  push("Fluid Handled", t.fluidHandled);
  push("Material", resolveOption(t.material, t.materialCustom));
  push("Corrosion Allowance", t.corrosionAllowance ? `${t.corrosionAllowance} mm` : "");
  push("Joint Efficiency", t.jointEfficiency);
  push("Design Pressure", t.designPressure ? `${t.designPressure} ${t.designPressureUnit}` : "");
  push("Operating Pressure", t.operatingPressure ? `${t.operatingPressure} ${t.operatingPressureUnit}` : "");
  push("Design Temperature", t.designTemperature ? `${t.designTemperature} °C` : "");
  push("Operating Temperature", t.operatingTemperature ? `${t.operatingTemperature} °C` : "");
  push("Shell Thickness", t.shellThickness ? `${t.shellThickness} mm` : "");
  push("Roof Thickness", t.roofThickness ? `${t.roofThickness} mm` : "");
  push("Bottom Plate Thickness", t.bottomPlateThickness ? `${t.bottomPlateThickness} mm` : "");
  push("Internal Diameter", t.internalDiameter ? `${t.internalDiameter} m` : "");
  push("Nominal Tank Diameter", t.nominalTankDiameter ? `${t.nominalTankDiameter} m` : "");
  push("Tank Height", t.tankHeight ? `${t.tankHeight} m` : "");
  push("Total Tank Height", t.totalTankHeight ? `${t.totalTankHeight} m` : "");
  push("Asset Position", resolveOption(t.assetPosition, t.assetPositionCustom));
  push("Design Code", resolveOption(t.designCode, t.designCodeCustom));
  push("Specific Gravity", t.specificGravity);
  push("Design Specific Gravity", t.designSpecificGravity);
  push("Tank Type", resolveOption(t.tankType, t.tankTypeCustom));
  push("Roof Type", resolveOption(t.roofType, t.roofTypeCustom));
  push("Foundation Type", resolveOption(t.foundationType, t.foundationTypeCustom));
  push("Design Liquid Level", t.designLiquidLevel ? `${t.designLiquidLevel} m` : "");
  push("Maximum Operating Liquid Level", t.maxOperatingLiquidLevel ? `${t.maxOperatingLiquidLevel} m` : "");
  push("Applicable Design Standard & Edition", t.applicableDesignStandard);
  return out;
}

type Doc = PDFKit.PDFDocument;

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const CONTENT_BOTTOM = PAGE_H - MARGIN - 14;
const USABLE_W = PAGE_W - 2 * MARGIN;
const LOGO_BOX_W = 100;
const LOGO_BOX_H = 75;

// Same body typography as the RLA family.
const FONT_SIZE_SECTION = 14;
const FONT_SIZE_TOC_MAIN = 13;
const FONT_SIZE_BODY = 12.5;
const TABLE_FONT = 9.5;
const TABLE_LINE_H = TABLE_FONT * 1.3 + 1;

// ── Table of Contents entries (collected during the recording passes) ──
interface TankRlaTocEntry {
  num: string;
  title: string;
  page: number;
  level: 0 | 1 | 2;
}

const TOC_ROW_H: Record<0 | 1 | 2, number> = { 0: 30, 1: 24, 2: 21 };
const TOC_FONT: Record<0 | 1 | 2, number> = { 0: FONT_SIZE_TOC_MAIN, 1: 12, 2: 11.5 };
const TOC_INDENT: Record<0 | 1 | 2, number> = { 0: 0, 1: 18, 2: 36 };

function tocPagesNeeded(entries: TankRlaTocEntry[]): number {
  if (entries.length === 0) return 1;
  const titleH = 60;
  const contHeaderH = 26;
  let pages = 1;
  let y = MARGIN + titleH;
  for (const e of entries) {
    const h = TOC_ROW_H[e.level];
    if (y + h > CONTENT_BOTTOM) {
      pages += 1;
      y = MARGIN + contHeaderH;
    }
    y += h;
  }
  return pages;
}

function drawFooter(doc: Doc, pageNo: number) {
  doc.fontSize(7).fillColor("#666").font(FONT_REGULAR);
  const footerText = `Page ${pageNo}`;
  const footerW = doc.widthOfString(footerText);
  const footerX = MARGIN + (USABLE_W - footerW) / 2;
  doc.text(footerText, footerX, PAGE_H - 18, { lineBreak: false });
  doc.fillColor("#000");
}

function registerFonts(doc: Doc) {
  const cdir = join(process.env.WORKSPACE_ROOT || process.cwd(), "assets", "fonts");
  if (existsSync(join(cdir, "Carlito-Regular.ttf"))) doc.registerFont("Calibri", join(cdir, "Carlito-Regular.ttf"));
  if (existsSync(join(cdir, "Carlito-Bold.ttf"))) doc.registerFont("Calibri-Bold", join(cdir, "Carlito-Bold.ttf"));
  if (existsSync(join(cdir, "Carlito-Italic.ttf"))) doc.registerFont("Calibri-Italic", join(cdir, "Carlito-Italic.ttf"));
  if (existsSync(join(cdir, "Carlito-BoldItalic.ttf"))) doc.registerFont("Calibri-BoldItalic", join(cdir, "Carlito-BoldItalic.ttf"));
}

/** Draw a logo fitted inside a fixed box, aspect ratio preserved. */
function drawLogoInBox(
  doc: Doc, logoPath: string | null, boxX: number, boxY: number,
  boxW: number, boxH: number, fallbackText: string,
) {
  const hasLogo = Boolean(logoPath && existsSync(logoPath));
  if (!hasLogo) doc.rect(boxX, boxY, boxW, boxH).stroke("#ddd");
  if (hasLogo && logoPath) {
    try {
      const buf = readFileSync(logoPath);
      const dims = imageSize(buf, doc);
      if (dims.w > 0 && dims.h > 0) {
        const fitted = fitInside(dims.w, dims.h, boxW * 0.92, boxH * 0.88);
        doc.image(buf, boxX + (boxW - fitted.w) / 2, boxY + (boxH - fitted.h) / 2, {
          width: fitted.w, height: fitted.h,
        });
      } else {
        doc.image(buf, boxX + 4, boxY + 4, { fit: [boxW - 8, boxH - 8], align: "center", valign: "center" });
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
}

/** Wrap text into cell-width lines (used by every table + paragraph). */
function wrapTankCell(doc: Doc, text: string, width: number, size = TABLE_FONT, bold = false): string[] {
  doc.font(bold ? FONT_BOLD : FONT_REGULAR).fontSize(size);
  const maxW = width - 6;
  const out: string[] = [];
  for (const seg of String(text ?? "").split("\n")) {
    const words = seg.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(""); continue; }
    let cur = "";
    for (const w of words) {
      const attempt = cur ? `${cur} ${w}` : w;
      if (doc.widthOfString(attempt) <= maxW || !cur) cur = attempt;
      else { out.push(cur); cur = w; }
    }
    out.push(cur);
  }
  return out.length ? out : [""];
}

/** One bordered table with a light header fill; headers repeat when the
    table flows onto a continuation page (the family rule). */
function drawTankTable(
  doc: Doc, yIn: number, colWidths: number[], header: string[],
  rows: string[][], opts: { maxY: number; onPageBreak: () => number; align?: Array<"left" | "center"> },
): number {
  const totalW = colWidths.reduce((a, b) => a + b, 0);
  let y = yIn;
  const drawRow = (cells: string[], isHeader: boolean): number => {
    const wrapped = cells.map((c, i) => wrapTankCell(doc, c, colWidths[i], TABLE_FONT, isHeader));
    const lineCount = Math.max(1, ...wrapped.map((w) => w.length));
    const rowH = lineCount * TABLE_LINE_H + 4;
    if (y + rowH > opts.maxY) {
      y = opts.onPageBreak();
      doc.rect(MARGIN, y, totalW, TABLE_LINE_H + 4).fill("#eef2f7");
      doc.rect(MARGIN, y, totalW, TABLE_LINE_H + 4).stroke("#999");
      let hx = MARGIN;
      header.forEach((h, i) => {
        doc.font(FONT_BOLD).fontSize(TABLE_FONT).fillColor("#000");
        doc.text(h, hx + 3, y + 2, { width: colWidths[i] - 6, lineBreak: false });
        hx += colWidths[i];
      });
      doc.fillColor("#000");
      y += TABLE_LINE_H + 4;
    }
    if (isHeader) doc.rect(MARGIN, y, totalW, rowH).fill("#eef2f7");
    doc.rect(MARGIN, y, totalW, rowH).stroke("#999");
    let cx = MARGIN;
    doc.font(isHeader ? FONT_BOLD : FONT_REGULAR).fontSize(TABLE_FONT).fillColor("#000");
    wrapped.forEach((lines, i) => {
      if (i > 0) doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke("#bbb");
      const align = opts.align?.[i] ?? "left";
      let ly = y + Math.max(2, (rowH - lines.length * TABLE_LINE_H) / 2 + 1);
      for (const ln of lines) {
        if (align === "center") {
          const w = doc.widthOfString(ln);
          doc.text(ln, cx + Math.max(3, (colWidths[i] - w) / 2), ly, { lineBreak: false });
        } else {
          doc.text(ln, cx + 3, ly, { width: colWidths[i] - 6, lineBreak: false });
        }
        ly += TABLE_LINE_H;
      }
      cx += colWidths[i];
    });
    doc.fillColor("#000");
    return y + rowH;
  };
  y = drawRow(header, true);
  for (const r of rows) y = drawRow(r, false);
  return y;
}

/** Two-column key/value table — LEFT column bold (the label), RIGHT regular. */
function drawKeyValueTable(
  doc: Doc, yIn: number, rows: Array<{ key: string; value: string }>,
  opts: { maxY: number; onPageBreak: () => number; keyWidth: number },
): number {
  const valW = USABLE_W - opts.keyWidth;
  let y = yIn;
  rows.forEach((r, idx) => {
    const keyLines = wrapTankCell(doc, r.key || "—", opts.keyWidth, TABLE_FONT, true);
    const valLines = wrapTankCell(doc, r.value || "—", valW, TABLE_FONT, false);
    const lineCount = Math.max(1, keyLines.length, valLines.length);
    const rowH = lineCount * TABLE_LINE_H + 4;
    if (y + rowH > opts.maxY) y = opts.onPageBreak();
    if (idx % 2 === 1) doc.rect(MARGIN, y, USABLE_W, rowH).fill("#f7f7f8");
    doc.rect(MARGIN, y, USABLE_W, rowH).stroke("#999");
    doc.moveTo(MARGIN + opts.keyWidth, y).lineTo(MARGIN + opts.keyWidth, y + rowH).stroke("#bbb");
    doc.font(FONT_BOLD).fontSize(TABLE_FONT).fillColor("#000");
    let ky = y + Math.max(2, (rowH - keyLines.length * TABLE_LINE_H) / 2 + 1);
    for (const ln of keyLines) {
      doc.text(ln, MARGIN + 3, ky, { width: opts.keyWidth - 6, lineBreak: false });
      ky += TABLE_LINE_H;
    }
    doc.font(FONT_REGULAR).fontSize(TABLE_FONT).fillColor("#000");
    let vy = y + Math.max(2, (rowH - valLines.length * TABLE_LINE_H) / 2 + 1);
    for (const ln of valLines) {
      doc.text(ln, MARGIN + opts.keyWidth + 3, vy, { width: valW - 6, lineBreak: false });
      vy += TABLE_LINE_H;
    }
    y += rowH;
  });
  doc.fillColor("#000");
  return y;
}

function drawParagraph(doc: Doc, text: string, yIn: number, maxY: number, addPage: () => number, size = FONT_SIZE_BODY): number {
  const lines = wrapTankCell(doc, text, USABLE_W, size);
  let y = yIn;
  for (const ln of lines) {
    if (y + size * 1.4 > maxY) y = addPage();
    doc.font(FONT_REGULAR).fontSize(size).fillColor("#000");
    doc.text(ln, MARGIN, y, { width: USABLE_W, lineBreak: false });
    y += size * 1.4;
  }
  doc.fillColor("#000");
  return y;
}

/** One bordered sign-off box: label, signature (image or signing line),
    name, designation, date — same block structure as the other RLA reports. */
function drawSignBox(
  doc: Doc, x: number, y: number, w: number, h: number,
  label: string, sign: TankRlaSignatory,
) {
  doc.rect(x, y, w, h).stroke("#999");
  const pad = 6;
  const innerW = w - 2 * pad;
  doc.font(FONT_BOLD).fontSize(9).fillColor("#000");
  doc.text(label, x + pad, y + 4, { width: innerW });
  const sigTop = y + 16;
  const sigH = 34;
  let hasSig = false;
  if (sign.signaturePath && existsSync(sign.signaturePath)) {
    try {
      const buf = readFileSync(sign.signaturePath);
      const dims = imageSize(buf, doc);
      if (dims.w > 0 && dims.h > 0) {
        const fitted = fitInside(dims.w, dims.h, innerW, sigH - 2);
        doc.image(buf, x + pad + (innerW - fitted.w) / 2, sigTop + (sigH - fitted.h) / 2, {
          width: fitted.w, height: fitted.h,
        });
        hasSig = true;
      }
    } catch { /* fall through to the signing line */ }
  }
  if (!hasSig) {
    doc.moveTo(x + pad, sigTop + sigH).lineTo(x + w - pad, sigTop + sigH).stroke("#888");
  }
  doc.font(FONT_REGULAR).fontSize(8.5).fillColor("#000");
  doc.text(`Name: ${sign.name || "—"}`, x + pad, sigTop + sigH + 5, { width: innerW });
  doc.text(`Designation: ${sign.designation || "—"}`, x + pad, sigTop + sigH + 17, { width: innerW });
  doc.text(`Date: ${sign.date || "—"}`, x + pad, sigTop + sigH + 29, { width: innerW });
  doc.fillColor("#000");
}

function safeParse(json: string | null | undefined): unknown {
  if (!json) return {};
  try { return JSON.parse(json); } catch { return {}; }
}

// ─── Core renderer — one full pass (cover + TOC + body). When `collected`
//     is an array it records TOC entries (recording pass); when `tocEntries`
//     is provided it prints the finalized TOC (final pass). ───
async function renderTankRlaPdf(
  writable: import("stream").Writable,
  reportId: string,
  tocEntries: TankRlaTocEntry[] | null,
  collected: TankRlaTocEntry[] | null,
  tocPages: number,
): Promise<void> {
  const report = await db.tankRlaAssessment.findUnique({
    where: { id: reportId },
    include: { client: { select: { id: true, name: true } } },
  });
  if (!report) throw new Error("Tank RLA report not found");
  const state: TankRlaFormState = normalizeTankRlaFormState(safeParse(report.formState));
  const plan = buildTankRlaSectionPlan(state);
  const serviceLogoPath = rlaCompanyLogoPath();
  const clientLogoPath = rlaClientLogoPath();

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: MARGIN, info: {
    Title: `${TANK_RLA_REPORT_TITLE} — ${report.reportNumber}`,
    Author: "ARUN TECH INDUSTRIAL SERVICES PVT LTD",
    Creator: "ArunTech Inspection System",
  } });
  registerFonts(doc);
  doc.pipe(writable);

  let pageNo = 1;
  const addTankRlaPage = (): number => {
    doc.addPage({ size: [PAGE_W, PAGE_H], margin: MARGIN });
    pageNo += 1;
    drawFooter(doc, pageNo);
    return MARGIN;
  };

  const pushToc = (entry: TankRlaSectionPlanEntry, page: number): void => {
    if (collected) collected.push({ num: entry.num, title: entry.title, page, level: entry.level });
  };

  // ═══ PAGE 1 — COVER (Vessel RLA first-page design) ═══
  const topY = MARGIN;
  const hPad = 5;
  const centerX = MARGIN + LOGO_BOX_W + hPad;
  const centerW = PAGE_W - 2 * MARGIN - 2 * (LOGO_BOX_W + hPad);
  doc.font(FONT_BOLD).fontSize(REPORT_COMPANY_FONT_PT).fillColor(REPORT_COMPANY_BLUE);
  doc.text(REPORT_COMPANY_NAME, centerX, topY + 16, { width: centerW, align: "center" });
  doc.fillColor("#000");
  doc.font(FONT_BOLD).fontSize(REPORT_TITLE_FONT_PT).fillColor("#000");
  doc.text(TANK_RLA_REPORT_TITLE, centerX, topY + 40, { width: centerW, align: "center" });
  doc.fillColor("#000");
  drawLogoInBox(doc, serviceLogoPath, MARGIN, topY, LOGO_BOX_W, LOGO_BOX_H, "TQ Cert\nLogo");
  drawLogoInBox(doc, clientLogoPath, PAGE_W - MARGIN - LOGO_BOX_W, topY, LOGO_BOX_W, LOGO_BOX_H, "TÜV INDIA\nClient Logo");

  // Two caption lines above the equipment image.
  let captionBottom = topY + LOGO_BOX_H + 8;
  for (const cap of [state.frontCaption1, state.frontCaption2]) {
    if (!cap.trim()) continue;
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
    const lines = wrapTankCell(doc, cap, USABLE_W, FONT_SIZE_BODY);
    for (const ln of lines) {
      if (captionBottom + FONT_SIZE_BODY * 1.4 > CONTENT_BOTTOM) break;
      doc.text(ln, MARGIN, captionBottom, { width: USABLE_W, align: "center", lineBreak: false });
      captionBottom += FONT_SIZE_BODY * 1.4;
    }
    captionBottom += 4;
  }

  // Main image — fills the band to the footer, framed #999, centered.
  const MIN_IMG_BAND_H = 220;
  const imgTop = Math.min(captionBottom + 6, CONTENT_BOTTOM - MIN_IMG_BAND_H);
  const imgBottom = CONTENT_BOTTOM - 6;
  const imgX = MARGIN;
  const imgW = USABLE_W;
  const imgH = imgBottom - imgTop;
  if (state.mainImagePath && existsSync(state.mainImagePath)) {
    try {
      const prepared = await loadEmbeddableImage(state.mainImagePath);
      const buf = prepared ?? readFileSync(state.mainImagePath);
      const dims = imageSize(buf, doc);
      if (dims.w > 0 && dims.h > 0) {
        const availW = imgW - 24;
        const availH = imgH - 24;
        const ratio = Math.min(availW / dims.w, availH / dims.h);
        const drawW = dims.w * ratio;
        const drawH = dims.h * ratio;
        const frameW = drawW + 12;
        const frameH = drawH + 12;
        const frameX = imgX + (imgW - frameW) / 2;
        const frameY = imgTop + (imgH - frameH) / 2;
        doc.rect(frameX, frameY, frameW, frameH).stroke("#999");
        doc.image(buf, frameX + 6, frameY + 6, { width: drawW, height: drawH });
      } else {
        doc.image(buf, imgX + 6, imgTop + 6, { fit: [imgW - 12, imgH - 12], align: "center", valign: "center" });
      }
    } catch {
      doc.rect(imgX, imgTop, imgW, imgH).stroke("#bbb");
      doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
      doc.text("[The main image could not be embedded]", imgX, imgTop + imgH / 2 - 6, { width: imgW, align: "center" });
      doc.fillColor("#000");
    }
  } else {
    doc.rect(imgX, imgTop, imgW, imgH).stroke("#bbb");
    doc.font(FONT_REGULAR).fontSize(9.5).fillColor("#999");
    doc.text("Main image will appear here — upload one from the Tank RLA editor.", imgX, imgTop + imgH / 2 - 6, { width: imgW, align: "center" });
    doc.fillColor("#000");
  }
  drawFooter(doc, 1);

  // ═══ PAGES 2..(1+tocPages) — TABLE OF CONTENTS ═══
  // Pre-compute which TOC page + y each finalized entry lands on (same row
  // heights the page-count estimator used) so the printed layout matches.
  const tocLayout: Array<{ entry: TankRlaTocEntry; page: number; y: number }> = [];
  if (tocEntries) {
    let walkPage = 0;
    let walkY = MARGIN + 60; // title block on the first TOC page
    for (const e of tocEntries) {
      const h = TOC_ROW_H[e.level];
      if (walkY + h > CONTENT_BOTTOM) {
        walkPage += 1;
        walkY = MARGIN + 26; // continued-page header
      }
      tocLayout.push({ entry: e, page: walkPage, y: walkY });
      walkY += h;
    }
  }
  for (let t = 0; t < tocPages; t += 1) {
    addTankRlaPage();
    if (t === 0) {
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SECTION).fillColor("#000");
      doc.text("Table of Contents", MARGIN, MARGIN, { width: USABLE_W });
    } else {
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TOC_MAIN).fillColor("#000");
      doc.text("Table of Contents (continued)", MARGIN, MARGIN, { width: USABLE_W });
    }
    for (const slot of tocLayout) {
      if (slot.page !== t) continue;
      const e = slot.entry;
      doc.font(e.level === 0 ? FONT_BOLD : FONT_REGULAR).fontSize(TOC_FONT[e.level]).fillColor("#000");
      const indent = MARGIN + TOC_INDENT[e.level];
      doc.text(`${e.num}. ${e.title}`, indent, slot.y, { width: USABLE_W - TOC_INDENT[e.level] - 50 });
      doc.text(String(e.page), MARGIN + USABLE_W - 40, slot.y, { width: 40, align: "right", lineBreak: false });
    }
  }

  // ═══ BODY — plan-driven, in Vessel RLA document order ═══
  let y = addTankRlaPage(); // first body page
  const tableFlow = { maxY: CONTENT_BOTTOM, onPageBreak: addTankRlaPage };

  const drawSectionHeading = (text: string, size: number, gapBefore: number, followSpace: number): void => {
    if (y + gapBefore + size + 3 + followSpace > CONTENT_BOTTOM) y = addTankRlaPage();
    y += gapBefore;
    doc.font(FONT_BOLD).fontSize(size).fillColor("#000");
    doc.text(text, MARGIN, y, { width: USABLE_W });
    y += size + 3;
    doc.fillColor("#000");
  };
  const drawPlanHeading = (entry: TankRlaSectionPlanEntry, followSpace: number): void => {
    drawSectionHeading(
      `${entry.num}. ${entry.title}`,
      entry.level === 0 ? FONT_SIZE_SECTION : entry.level === 1 ? 12.5 : 12,
      entry.level === 0 ? 10 : 6,
      followSpace,
    );
    pushToc(entry, pageNo);
  };
  const emptyNote = (): void => {
    doc.font(FONT_REGULAR).fontSize(10).fillColor("#777");
    doc.text("No data entered for this section.", MARGIN, y, { width: USABLE_W });
    doc.fillColor("#000");
    y += 14;
  };

  // Cursor over the plan — the plan is ordered (tech < nozzle < drawing < ut
  // < obs < conc) and the take() calls below are made in that same order, so
  // take(key) only needs to check the current entry: if it matches, consume +
  // return it; otherwise the section is absent (return null, do NOT advance,
  // so the next take() still sees the right entry).
  let planIdx = 0;
  const take = (key: string): TankRlaSectionPlanEntry | null => {
    if (planIdx < plan.length && plan[planIdx].key === key) {
      const e = plan[planIdx];
      planIdx += 1;
      return e;
    }
    return null;
  };

  // 1. Tank Technical Data
  const techEntry = take("tech");
  if (techEntry) {
    drawPlanHeading(techEntry, 60);
    const techRows = [
      ...techDataRows(state.tech),
      ...state.techExtra
        .filter((r) => r.label.trim() || r.value.trim())
        .map((r) => ({ key: r.label || "—", value: r.value || "—" })),
    ];
    if (techRows.length) {
      y = drawKeyValueTable(doc, y + 2, techRows, { ...tableFlow, keyWidth: USABLE_W * 0.42 });
    } else {
      emptyNote();
    }
    y += 6;
  }

  // 2. Tank Nozzle Data — 5-column table (No., Description, Size ″, Schedule, Thickness mm)
  const nozzleEntry = take("nozzle");
  if (nozzleEntry) {
    drawPlanHeading(nozzleEntry, 60);
    const colNo = 58;
    const colSize = 70;
    const colSched = 84;
    const colThk = 72;
    const colDesc = USABLE_W - colNo - colSize - colSched - colThk;
    y = drawTankTable(
      doc, y + 2,
      [colNo, colDesc, colSize, colSched, colThk],
      ["Nozzle No.", "Nozzle Description", "Nozzle Size (\u2033)", "Nozzle Schedule", "Nozzle Thickness (mm)"],
      state.nozzleRows.map((r) => [
        nozzleNoDisplay(r) || "—",
        nozzleDescDisplay(r) || "—",
        nozzleSizeDisplay(r) || "—",
        nozzleScheduleDisplay(r) || "—",
        r.thickness ? `${r.thickness} mm` : "—",
      ]),
      { ...tableFlow, align: ["left", "left", "center", "center", "center"] },
    );
    y += 6;
  }

  // 3. Tank Drawing – Shell — one drawing per page
  const drawingEntry = take("drawing");
  if (drawingEntry) {
    let firstDrawingPage = -1;
    for (let i = 0; i < state.shellDrawings.length; i += 1) {
      const d = state.shellDrawings[i];
      if (!d.enabled || !d.imagePath || !existsSync(d.imagePath)) continue;
      y = addTankRlaPage(); // one drawing per page
      if (firstDrawingPage < 0) {
        firstDrawingPage = pageNo;
        // Parent section heading stays with the first drawing (spec: keep the
        // section heading with the first drawing).
        drawSectionHeading(`${drawingEntry.num}. ${drawingEntry.title}`, FONT_SIZE_SECTION, 6, 26);
      }
      drawSectionHeading(`${drawingEntry.num}.${i + 1}. ${d.heading || `Tank Drawing – Shell ${i + 1}`}`, 12.5, 8, 60);
      if (d.caption.trim()) {
        doc.font(FONT_REGULAR).fontSize(10).fillColor("#444");
        doc.text(d.caption, MARGIN, y, { width: USABLE_W });
        y += 16;
        doc.fillColor("#000");
      }
      // Draw the drawing fitted inside the remaining band.
      const drawTop = y + 4;
      const drawBottom = CONTENT_BOTTOM - 6;
      const drawBoxH = drawBottom - drawTop;
      try {
        const prepared = await loadEmbeddableImage(d.imagePath);
        const buf = prepared ?? readFileSync(d.imagePath);
        const dims = imageSize(buf, doc);
        if (dims.w > 0 && dims.h > 0) {
          const ratio = Math.min((USABLE_W - 16) / dims.w, (drawBoxH - 16) / dims.h);
          const dw = dims.w * ratio;
          const dh = dims.h * ratio;
          const fx = MARGIN + (USABLE_W - dw) / 2;
          const fy = drawTop + (drawBoxH - dh) / 2;
          doc.rect(fx - 4, fy - 4, dw + 8, dh + 8).stroke("#999");
          doc.image(buf, fx, fy, { width: dw, height: dh });
        }
      } catch {
        doc.rect(MARGIN, drawTop, USABLE_W, drawBoxH).stroke("#bbb");
        doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
        doc.text("[Drawing could not be embedded]", MARGIN, drawTop + drawBoxH / 2 - 6, { width: USABLE_W, align: "center" });
        doc.fillColor("#000");
      }
      y = CONTENT_BOTTOM;
    }
    if (firstDrawingPage >= 0) pushToc(drawingEntry, firstDrawingPage);
  }

  // 4. UT Thickness Measurement – Shell
  const utEntry = take("ut");
  if (utEntry) {
    drawPlanHeading(utEntry, 80);

    // ── Bespoke reference-table renderer ──
    // Reproduces the PDF reference layout: Asset No / MOC / Shell identification
    // rows, a "UT Thickness by Vertical Direction" band, a grouped header
    // ("Scanning Location / Height" + "UT Thickness Readings (mm)" spanning
    // Loc-1…Loc-8), then Nominal / Minimum Thickness / % Wall Loss summary rows
    // (Min & Wall Loss per-location), then the data rows. The ENTIRE header
    // block repeats on every continuation page; each data row is kept intact
    // (never split across pages).
    const labelCol = 96;
    const locW = (USABLE_W - labelCol) / TANK_RLA_UT_LOCATIONS;
    const colX = (i: number) => MARGIN + labelCol + i * locW;
    const valX = MARGIN + labelCol;
    const valW = USABLE_W - labelCol;
    const ROW_H = TABLE_LINE_H + 4;
    const BAND_H = TABLE_LINE_H + 6;
    const HEAD_FILL = "#eef2f7";
    const BAND_FILL = "#dfe7f1";
    const SUM_FILL = "#f5f7fa";
    const GRID = "#999";
    const headerH = 3 * ROW_H + BAND_H + 2 * ROW_H + 3 * ROW_H; // info + band + grouped + summary

    const cell = (
      x: number, cy: number, w: number, h: number, text: string,
      opts: { bold?: boolean; fill?: string; align?: "left" | "center"; size?: number; color?: string } = {},
    ): void => {
      if (opts.fill) doc.rect(x, cy, w, h).fill(opts.fill);
      doc.rect(x, cy, w, h).stroke(GRID);
      const sz = opts.size ?? TABLE_FONT;
      doc.font(opts.bold ? FONT_BOLD : FONT_REGULAR).fontSize(sz).fillColor(opts.color ?? "#000");
      const lines = wrapTankCell(doc, text, w, sz, Boolean(opts.bold));
      const lh = sz * 1.3 + 1;
      let ly = cy + Math.max(2, (h - lines.length * lh) / 2 + 1);
      const align = opts.align ?? "left";
      for (const ln of lines) {
        if (align === "center") {
          const tw = doc.widthOfString(ln);
          doc.text(ln, x + (w - tw) / 2, ly, { width: w, lineBreak: false });
        } else {
          doc.text(ln, x + 3, ly, { width: w - 6, lineBreak: false });
        }
        ly += lh;
      }
      doc.fillColor("#000");
    };

    // Draw the full header block for one shell at topY; returns the new y.
    const drawHeaderBlock = (shell: TankRlaUtShell, topY: number): number => {
      let cy = topY;
      // 1-3. Asset No / MOC / Shell identification (label + merged value).
      cell(MARGIN, cy, labelCol, ROW_H, "Asset No.", { bold: true, fill: HEAD_FILL });
      cell(valX, cy, valW, ROW_H, shell.assetNo || "—", { fill: HEAD_FILL });
      cy += ROW_H;
      cell(MARGIN, cy, labelCol, ROW_H, "MOC (Material of Construction)", { bold: true, fill: HEAD_FILL });
      cell(valX, cy, valW, ROW_H, shell.moc || "—", { fill: HEAD_FILL });
      cy += ROW_H;
      cell(MARGIN, cy, labelCol, ROW_H, "Shell", { bold: true, fill: HEAD_FILL });
      cell(valX, cy, valW, ROW_H, shell.label || "—", { fill: HEAD_FILL });
      cy += ROW_H;
      // 4. UT Thickness by Vertical Direction band (full width).
      cell(MARGIN, cy, USABLE_W, BAND_H, "UT Thickness by Vertical Direction", { bold: true, fill: BAND_FILL, align: "center", size: TABLE_FONT + 0.5 });
      cy += BAND_H;
      // 5-6. Grouped header — label cell spans the two header rows (rowspan);
      //      row 5 carries "UT Thickness Readings (mm)" merged across Loc-1..8,
      //      row 6 carries the Loc-1..Loc-8 sub-headers.
      cell(MARGIN, cy, labelCol, 2 * ROW_H, "Scanning Location / Height", { bold: true, fill: HEAD_FILL, align: "center" });
      cell(valX, cy, valW, ROW_H, "UT Thickness Readings (mm)", { bold: true, fill: HEAD_FILL, align: "center" });
      for (let i = 0; i < TANK_RLA_UT_LOCATIONS; i += 1) {
        cell(colX(i), cy + ROW_H, locW, ROW_H, `Loc-${i + 1}`, { bold: true, fill: HEAD_FILL, align: "center" });
      }
      cy += 2 * ROW_H;
      // 7. Nominal Thickness (mm) — single shell value, merged across the 8 cols.
      cell(MARGIN, cy, labelCol, ROW_H, "Nominal Thickness (mm)", { bold: true, fill: SUM_FILL });
      cell(valX, cy, valW, ROW_H, shell.nominalThickness ? `${shell.nominalThickness} mm` : "—", { fill: SUM_FILL, align: "center" });
      cy += ROW_H;
      // 8. Minimum Thickness (mm) — per location. Auto values grey, manual black.
      cell(MARGIN, cy, labelCol, ROW_H, "Minimum Thickness (mm)", { bold: true, fill: SUM_FILL });
      for (let i = 0; i < TANK_RLA_UT_LOCATIONS; i += 1) {
        const v = resolveLocationMinT(shell, i);
        cell(colX(i), cy, locW, ROW_H, v || "—", { fill: SUM_FILL, align: "center", color: isLocationMinAuto(shell, i) ? "#777" : "#000", bold: !isLocationMinAuto(shell, i) });
      }
      cy += ROW_H;
      // 9. % of Wall Loss — per location.
      cell(MARGIN, cy, labelCol, ROW_H, "% of Wall Loss", { bold: true, fill: SUM_FILL });
      for (let i = 0; i < TANK_RLA_UT_LOCATIONS; i += 1) {
        const v = resolveLocationWallLoss(shell, i);
        cell(colX(i), cy, locW, ROW_H, v ? `${v}%` : "—", { fill: SUM_FILL, align: "center", color: isLocationWallLossAuto(shell, i) ? "#777" : "#000", bold: !isLocationWallLossAuto(shell, i) });
      }
      cy += ROW_H;
      return cy;
    };

    state.utShells.forEach((s, si) => {
      // Numbered sub-heading (6.5.1, 6.5.2, …) — keeps with its first content.
      drawSectionHeading(`${utEntry.num}.${si + 1}. ${s.label || `Shell-${si + 1}`}`, 12, 6, headerH + ROW_H);
      if (y + headerH > CONTENT_BOTTOM) y = addTankRlaPage();
      y = drawHeaderBlock(s, y);
      // Data rows — unlimited; full header repeats on every continuation page.
      for (const row of s.rows) {
        const labelLines = wrapTankCell(doc, row.rowLabel || "—", labelCol, TABLE_FONT, false);
        const rowH = Math.max(1, labelLines.length) * TABLE_LINE_H + 4;
        if (y + rowH > CONTENT_BOTTOM) {
          y = addTankRlaPage();
          y = drawHeaderBlock(s, y);
        }
        cell(MARGIN, y, labelCol, rowH, row.rowLabel || "—", { align: "left" });
        for (let ci = 0; ci < TANK_RLA_UT_LOCATIONS; ci += 1) {
          cell(colX(ci), y, locW, rowH, String(row.readings[ci] ?? "") || "—", { align: "center" });
        }
        y += rowH;
      }
      y += 6;
    });
    y += 4;
  }

  // 5. Observation and Summary — multiple entries, numbered.
  const obsEntry = take("obs");
  if (obsEntry) {
    drawPlanHeading(obsEntry, 60);
    const entries = state.observations
      .map((o) => String(o.text ?? "").trim())
      .filter((t) => t.length > 0);
    if (entries.length) {
      entries.forEach((text, i) => {
        // Bold "Observation N" lead-in on its own line, then the wrapped body.
        if (y + 16 > CONTENT_BOTTOM) y = addTankRlaPage();
        doc.font(FONT_BOLD).fontSize(TABLE_FONT).fillColor("#000");
        doc.text(`Observation ${i + 1}`, MARGIN, y, { width: USABLE_W, lineBreak: false });
        y += TABLE_LINE_H;
        doc.font(FONT_REGULAR).fontSize(TABLE_FONT).fillColor("#000");
        y = drawParagraph(doc, text, y + 1, CONTENT_BOTTOM, addTankRlaPage, TABLE_FONT);
        y += 10;
      });
    } else {
      emptyNote();
    }
    y += 4;
  }

  // 6. Conclusions & Recommendations — 4-column table (Sl. No. auto, Component /
  //    Area, Inspection Observation, Recommendation). Headers repeat across pages.
  const concEntry = take("conc");
  if (concEntry) {
    drawPlanHeading(concEntry, 60);
    const colSl = 38;
    const colComp = USABLE_W * 0.24;
    const colObs = USABLE_W * 0.38;
    const colRec = USABLE_W - colSl - colComp - colObs;
    y = drawTankTable(
      doc, y + 2,
      [colSl, colComp, colObs, colRec],
      ["Sl. No.", "Component / Area", "Inspection Observation", "Recommendation"],
      state.conclusions.map((r, i) => [
        String(i + 1),
        r.componentArea || "—",
        r.observation || "—",
        r.recommendation || "—",
      ]),
      { ...tableFlow, align: ["center", "left", "left", "left"] },
    );
    y += 6;
  }

  // 7. Sign-off — at the end of the body (3-column, same format as the RLA family).
  const signBoxH = 96;
  if (y + signBoxH + 20 > CONTENT_BOTTOM) y = addTankRlaPage();
  drawSectionHeading("Sign-Off", FONT_SIZE_SECTION, 10, signBoxH + 10);
  const boxW = USABLE_W / 3;
  const signTop = y + 4;
  drawSignBox(doc, MARGIN, signTop, boxW, signBoxH, "Prepared By", state.signPrepared);
  drawSignBox(doc, MARGIN + boxW, signTop, boxW, signBoxH, "Reviewed By", state.signReviewed);
  drawSignBox(doc, MARGIN + 2 * boxW, signTop, boxW, signBoxH, "Approved By", state.signApproved);

  doc.end();
  await new Promise<void>((resolve) => doc.on("end", resolve));
}

// ─── Public entry point — converging multi-pass generation (exact TOC page
//     numbers, identical to the Vessel RLA behaviour) ───
export async function generateTankRlaReportPdf(
  writable: import("stream").Writable,
  reportId: string,
): Promise<void> {
  let tocPages = 1;
  let finalEntries: TankRlaTocEntry[] = [];
  for (let iter = 0; iter < 3; iter += 1) {
    const sink = new PassThrough();
    sink.resume();
    const collected: TankRlaTocEntry[] = [];
    await new Promise<void>((resolve, reject) => {
      sink.on("finish", () => resolve());
      sink.on("error", reject);
      renderTankRlaPdf(sink, reportId, null, collected, tocPages).catch(reject);
    });
    const needed = tocPagesNeeded(collected);
    finalEntries = collected;
    if (needed === tocPages) break;
    tocPages = needed;
  }
  await renderTankRlaPdf(writable, reportId, finalEntries, [], tocPages);
}
