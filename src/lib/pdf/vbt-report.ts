// ─── VBT report PDF generator — standard front page + VBT reference body ──
// The first page follows the SAME front-page design as Piping / Vessel /
// Tank (Vessel UT reference): ArunTech logo LEFT (real service logo),
// client logo RIGHT, company name in the logo-sampled blue, "Storage Tank"
// equipment heading, "Vacuum Box Testing Report" title, the shared
// front-page information table (buildFrontPageInfoRows — identical rows and
// order), the conditional primary-photo layout and the standard Sign-Off
// block (Prepared By / Reviewed By / Approved By). The old red-band cover
// layout is gone.
//
// Report sequence (per the Vessel UT page-by-page flow):
//   Page 1  — standard front page (General Information + photo + Sign-Off)
//   Page 2  — Table of Contents (two-pass — exact page numbers)
//   2  Test Parameters (2.1 Test Locations)
//   3  Results and Conclusions
//   4  Observations
//   5  Tank Technical Details (fixed units appended)
//   6  Reference Standards
//   7  List of Inspection Activities
//   8  Tank Bottom Plate Drawing (ONE drawing per page)
//   9  Vacuum Box Test Photographs (2×3 grid, "Figure N" captions)
//   10 Calibration Certificate (one per page)
// Completely empty sections are hidden — the ToC only lists sections that
// were actually rendered. Every page carries the standard header (logo |
// company | client logo) and the "Page N" footer.
import PDFDocument from "pdfkit";
import { PassThrough } from "stream";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { db } from "@/lib/db";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "../reviewed-by";
import {
  MARGIN,
  FONT_BOLD,
  FONT_REGULAR,
  TABLE_FONT_BOLD,
  TABLE_FONT_REGULAR,
  loadEmbeddableImage,
  rasterizePdfPages,
  findServiceLogo,
  imageSize,
  fitInside,
  parseRt1,
  sanitizeRt1Segs,
  drawRichBlock,
  type PdfRtSeg,
} from "./pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  FRONT_LOGO_BOX_PORTRAIT,
  buildFrontPageInfoRows,
  type FrontPageInfoReport,
} from "@/lib/report-frontpage";
import {
  normalizeVbtFormState,
  type VbtFormState,
  type VbtJointWeldRow,
} from "@/lib/vbt-form";

type Doc = PDFDocument.PDFDocument;

const PAGE_W = 595.28; // A4 portrait
const PAGE_H = 841.89;
const CONTENT_BOTTOM = PAGE_H - 46;

// ── Font sizes — the same hierarchy as the Piping / Vessel / Tank family
// (main 16 / sub 14 / body 12); tables print at 12 pt like every report.
const FONT_SIZE_MAIN = 16;
const FONT_SIZE_SUB = 14;
const FONT_SIZE_BODY = 12.5;
const FONT_SIZE_TABLE = 12.5;
// Client instruction: a small, CONSISTENT vertical gap between a section
// heading and the table directly below it. The standard heading advance
// (14 pt heading + 10 pt) is followed by one extra TABLE_HEAD_GAP at every
// heading→table site → 30 pt from the heading top to the table top, the
// SAME distance every other non-Metro module now uses. Headings followed
// by paragraphs, photographs or drawings keep the original spacing.
const TABLE_HEAD_GAP = 6;
// Vessel typography standard (pipeline-report.ts): rich-text body uses a
// 1.28 × font-size line pitch — identical to the Vessel family.
const RICH_LINE_H = FONT_SIZE_BODY * 1.28;
const USABLE_W = PAGE_W - 2 * MARGIN;

// Front-page greys — identical to the standard front page.
const INFO_BORDER = "#888";
const SIGNOFF_BORDER = "#999";
const CONTENT_TEXT = "#2b2b2b";
const TABLE_OUTER_BORDER = "#374151";
const TABLE_BORDER = "#000000";
const LIGHT_BLUE_FILL = "#f1f4f9"; // existing light-blue table label fill

const VBT_BLUE = "#0070C0";
const VBT_EQUIPMENT_LABEL = "Storage Tank";
// Front-page / page-header title (Part 2): ONLY "VACUUM BOX TESTING" — the
// old long "Tank Bottom Plate Weld Inspection by Vacuum Box Testing (VBT)"
// wording (brackets included) is fully removed. The same Vessel-UT-style
// font, size, bold weight, colour and centred position are unchanged; the
// constant feeds both the front page and the shared page header, so every
// page stays consistent.
const VBT_REPORT_TITLE = "VACUUM BOX TESTING";

interface VbtTocEntry {
  num: string;
  title: string;
  indent: boolean;
  page: number;
}

// Fixed ToC order — entries whose section has no content are dropped
// (hidden sections never appear in the ToC).
const VBT_TOC_ORDER: Array<{ num: string; title: string; indent?: boolean }> = [
  { num: "1", title: "General Information" },
  { num: "2", title: "Test Parameters" },
  { num: "2.1", title: "Test Locations", indent: true },
  { num: "3", title: "Results and Conclusions" },
  { num: "4", title: "Observations" },
  { num: "5", title: "Tank Technical Details" },
  { num: "6", title: "Reference Standards" },
  { num: "7", title: "List of Inspection Activities" },
  { num: "8", title: "Tank Bottom Plate Drawing" },
  { num: "9", title: "Vacuum Box Test Photographs" },
  { num: "10", title: "Certification" },
  { num: "10.1", title: "Calibration Certificates", indent: true },
  { num: "10.2", title: "Inspection Certificates", indent: true },
  { num: "10.3", title: "Equipment / Instrument Certificates", indent: true },
];

function registerFonts(doc: Doc) {
  // The full Calibri (Carlito) family — the same registration set as the
  // Vessel generator: regular, bold, italic and bold-italic faces, so rich
  // text runs (drawRichBlock) can use every weight without a missing-font
  // crash. Carlito is metric-compatible with Calibri and subset-embedded.
  const cdir = join(process.env.WORKSPACE_ROOT || process.cwd(), "assets", "fonts");
  if (existsSync(join(cdir, "Carlito-Regular.ttf"))) doc.registerFont("Calibri", join(cdir, "Carlito-Regular.ttf"));
  if (existsSync(join(cdir, "Carlito-Bold.ttf"))) doc.registerFont("Calibri-Bold", join(cdir, "Carlito-Bold.ttf"));
  if (existsSync(join(cdir, "Carlito-Italic.ttf"))) doc.registerFont("Calibri-Italic", join(cdir, "Carlito-Italic.ttf"));
  if (existsSync(join(cdir, "Carlito-BoldItalic.ttf"))) doc.registerFont("Calibri-BoldItalic", join(cdir, "Carlito-BoldItalic.ttf"));
}

function safeParse(json: string | null | undefined): unknown {
  if (!json) return {};
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

function fmtDMY(d: Date | string | null | undefined): string {
  if (!d) return "";
  try {
    const dt = typeof d === "string" ? new Date(d) : d;
    if (Number.isNaN(dt.getTime())) return String(d);
    const dd = String(dt.getDate()).padStart(2, "0");
    const mm = String(dt.getMonth() + 1).padStart(2, "0");
    return `${dd}/${mm}/${dt.getFullYear()}`;
  } catch {
    return String(d);
  }
}

function fmtIso(d: Date | string | null | undefined): string {
  if (!d) return "—";
  try {
    const dt = typeof d === "string" ? new Date(d) : d;
    if (Number.isNaN(dt.getTime())) return String(d);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  } catch {
    return String(d);
  }
}

/** Append the fixed unit to a bare numeric value ("1.2" → "1.2 m").
    Values that already carry text print verbatim. */
function withUnit(value: string, unit: string): string {
  const v = (value ?? "").trim();
  if (!v) return "";
  return /^-?\d+(\.\d+)?$/.test(v) ? `${v} ${unit}` : v;
}

function titleCaseCaption(s: string): string {
  return s.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1));
}

// ─── Local word-wrap for table cells (plain strings) ───
function wrapCell(doc: Doc, text: string, maxW: number, font: string, size: number): string[] {
  doc.font(font).fontSize(size);
  const words = String(text ?? "").split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return [""];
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
  return lines;
}

// ═══ Two-pass entry point (exact ToC page numbers) ═══
export async function generateVbtReportPdf(
  writable: import("stream").Writable,
  reportId: string,
): Promise<void> {
  const collected: VbtTocEntry[] = [];
  let totalPageCount = 0;
  {
    const sink = new PassThrough();
    sink.resume();
    await new Promise<void>((resolve, reject) => {
      sink.on("finish", () => resolve());
      sink.on("error", reject);
      renderVbtReportPdf(sink, reportId, null, collected, (n) => { totalPageCount = n; }).catch(reject);
    });
  }
  await renderVbtReportPdf(writable, reportId, collected, [], () => undefined, totalPageCount);
}

async function renderVbtReportPdf(
  out: import("stream").Writable,
  reportId: string,
  tocData: VbtTocEntry[] | null,
  collected: VbtTocEntry[],
  onPageCount: (n: number) => void,
  pageTotal: number | null = null,
): Promise<void> {
  const report = await db.vbtInspection.findUnique({
    where: { id: reportId },
    include: {
      client: {
        select: {
          id: true, name: true, logoPath: true,
          contactName: true, contactPhone: true, contactEmail: true, address: true,
        },
      },
      plant: { select: { id: true, name: true, location: true } },
      photos: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    },
  });
  if (!report) throw new Error(`VBT report not found: ${reportId}`);

  const state: VbtFormState = normalizeVbtFormState(safeParse(report.formState));

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: MARGIN, info: {
    Title: `${report.reportNumber} — Vacuum Box Testing`,
    Author: REPORT_COMPANY_NAME,
  } });
  doc.pipe(out);
  registerFonts(doc);

  // ── Logos — uploaded logoPath first, then the normalized-name map ──
  // Service logo: the SAME shared resolver the Piping / Vessel / Tank
  // reports use — the real ArunTech logo is always printed on the left.
  const serviceLogoPath = findServiceLogo();
  let clientLogoPath = report.client.logoPath ?? null;
  if (!clientLogoPath || !existsSync(clientLogoPath)) {
    const mappedFile = resolveClientLogo(report.client.name);
    clientLogoPath = mappedFile ? join(CLIENT_LOGO_DIR, mappedFile) : null;
    if (clientLogoPath && !existsSync(clientLogoPath)) clientLogoPath = null;
  }
  // Prepared buffers (small JPEGs) — the header re-embeds both logos on
  // EVERY page of BOTH passes; raw multi-MB PNGs would re-decode each time.
  const logoPrepared = new Map<string, Buffer>();
  for (const lp of [serviceLogoPath, clientLogoPath]) {
    if (!lp || logoPrepared.has(lp)) continue;
    const prepared = await loadEmbeddableImage(lp);
    if (prepared) logoPrepared.set(lp, prepared);
  }
  const logoImageCache = new Map<string, { buf: Buffer; dims: { w: number; h: number } }>();

  const logoH = FRONT_LOGO_BOX_PORTRAIT.h;
  const logoW = FRONT_LOGO_BOX_PORTRAIT.w;
  const PAGE_HEADER_GAP_BELOW = 10;

  // Draw a logo inside a fixed container, aspect ratio preserved (contain),
  // centered — the exact behaviour of the standard front page. No container
  // border when a real logo is drawn; the placeholder box only appears when
  // the logo file is missing.
  const drawLogoInBox = (logoPath: string | null, boxX: number, boxY: number, boxW: number, boxH: number, fallbackText: string) => {
    const hasLogo = Boolean(logoPath && existsSync(logoPath));
    if (!hasLogo) doc.rect(boxX, boxY, boxW, boxH).stroke("#ddd");
    if (logoPath && hasLogo) {
      try {
        let cached = logoImageCache.get(logoPath);
        if (!cached) {
          const prepared = logoPrepared.get(logoPath);
          const buf = prepared ?? readFileSync(logoPath);
          cached = { buf, dims: imageSize(buf, doc) };
          logoImageCache.set(logoPath, cached);
        }
        const logoBuf = cached.buf;
        const dims = cached.dims;
        if (dims.w > 0 && dims.h > 0) {
          const availW = boxW * 0.92;
          const availH = boxH * 0.88;
          const ratio = Math.min(availW / dims.w, availH / dims.h);
          const drawW = dims.w * ratio;
          const drawH = dims.h * ratio;
          doc.image(logoBuf, boxX + (boxW - drawW) / 2, boxY + (boxH - drawH) / 2, {
            width: drawW, height: drawH,
          });
        } else {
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

  // ── THE shared page header — the SAME arrangement as Piping / Vessel /
  //    Tank, on page 1 AND every following page: [ArunTech logo | company
  //    name (blue) / Storage Tank / Vacuum Box Testing Report | client logo].
  const drawPageHeader = (topY: number): number => {
    const hPad = 5;
    const centerX = MARGIN + logoW + hPad;
    const centerW = USABLE_W - 2 * (logoW + hPad);
    doc.font(FONT_BOLD).fontSize(REPORT_COMPANY_FONT_PT).fillColor(REPORT_COMPANY_BLUE);
    doc.text(REPORT_COMPANY_NAME, centerX, topY + 12, { width: centerW, align: "center" });
    doc.fillColor("#000");
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#1f2937");
    doc.text(VBT_EQUIPMENT_LABEL, centerX, topY + 31, { width: centerW, align: "center" });
    doc.font(FONT_BOLD).fontSize(REPORT_TITLE_FONT_PT).fillColor("#000");
    doc.text(VBT_REPORT_TITLE, centerX, topY + 48, { width: centerW, align: "center" });
    doc.fillColor("#000");
    drawLogoInBox(serviceLogoPath, MARGIN, topY, logoW, logoH, "ARUNTECH\nLogo");
    const clientShort = report.client.name.length > 28
      ? report.client.name.slice(0, 28)
      : report.client.name;
    drawLogoInBox(clientLogoPath, PAGE_W - MARGIN - logoW, topY, logoW, logoH, `${clientShort}\nClient Logo`);
    return topY + logoH + PAGE_HEADER_GAP_BELOW;
  };

  function drawPageFooter(doc: Doc, pageNo: number): void {
    // Vessel footer standard: 7 pt regular grey "Page N", centred BELOW the
    // printable area (y = pageH - 18). Drawn WITHOUT a width (manual
    // centring via widthOfString) so pdfkit's line-fit check never
    // auto-creates a page (an auto-break here produced blank pages).
    const pg: any = doc.page as any;
    const margins = pg.margin ?? pg.margins;
    const prevBottom = margins.bottom;
    margins.bottom = 14;
    doc.font(FONT_REGULAR).fontSize(7).fillColor("#666");
    const footerText = `Page ${pageNo}`;
    const footerW = doc.widthOfString(footerText);
    doc.text(footerText, MARGIN + (USABLE_W - footerW) / 2, PAGE_H - 18, { lineBreak: false });
    margins.bottom = prevBottom;
    doc.fillColor("#000");
  }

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

  // ── PAGE 1 — STANDARD FRONT PAGE ──
  let pageNo = 1;
  let y = drawPageHeader(MARGIN);
  drawPageFooter(doc, pageNo);
  collected.push({ num: "1", title: "General Information", indent: false, page: 1 });

  // Shared front-page information rows — the SAME builder the Piping /
  // Vessel / Tank reports use, fed with the VBT fields. reportType
  // "TANK_UTM" selects the Tank-family branch: Equipment / Tank Description
  // row labels, the Client Details row, no Inspector row, valueless rows
  // dropped — identical to every Tank report front page.
  const clientDetails = [
    report.client.contactName, report.client.contactPhone,
    report.client.contactEmail, report.client.address,
  ].map((s) => String(s ?? "").trim()).filter(Boolean).join("  ·  ");
  const infoRows = buildFrontPageInfoRows({
    reportType: "TANK_UTM",
    reportNumber: report.reportNumber,
    inspectionDate: report.inspectionDate,
    fromDate: report.inspectionDate,
    toDate: report.inspectionDate,
    client: { name: report.client.name },
    clientDetails,
    plant: { name: report.plant?.name ?? null, location: report.plant?.location ?? report.location ?? null },
    inspectionArea: state.unit,
    pipelineDescription: state.tankName,
    pipelineIdentificationNumber: state.tankNo,
    materialOfConstruction: state.technical.material,
    applicableStandard: "",
    standardEdition: "",
    inspectorName: report.inspectorName ?? "",
  } as unknown as FrontPageInfoReport);

  // Primary inspection photograph (category PRIMARY) decides the layout —
  // exactly like the standard front page: compact 4-column grid + combined
  // photo box WITH a photo; full-width two-column table WITHOUT one.
  const primaryPhotos = photosIn("PRIMARY");
  const primaryPhoto = primaryPhotos[0] ?? null;
  const primaryPhotoBuf = primaryPhoto ? await loadPhoto(primaryPhoto.id) : null;
  const hasPrimaryPhoto = Boolean(primaryPhotoBuf);

  const fontSizeInfo = FONT_SIZE_BODY;
  const cellPad = 5;
  const minRowH = 22;
  const labelW = 120;
  const valueW = (PAGE_W - 2 * MARGIN - 2 * labelW) / 2;

  // The sign-off block height (heading + boxes + padding). Signature scans
  // make the boxes taller (86 pt instead of 64 pt).
  // Sign-off dates print in the application format (dd/mm/yyyy):
  // Prepared/Reviewed come from the calendar pickers (ISO stored), and the
  // Approved By date is stamped automatically by admin approval
  // (report.approvedAt) — never typed by the user.
  const signDate = (raw: string): string => {
    const v = (raw ?? "").trim();
    return v ? fmtDMY(v) : "";
  };
  const signScans = [
    { cat: "SIGN_PREPARED", label: "Prepared By", name: state.signPrepared.name, designation: state.signPrepared.designation, dateVal: signDate(state.signPrepared.date) },
    // Reviewed By is company-fixed (../reviewed-by.ts); the standard also
    // covers legacy states stored before the field existed.
    { cat: "SIGN_REVIEWED", label: "Reviewed By", name: state.signReviewed.name || REVIEWED_BY_NAME, designation: state.signReviewed.designation || REVIEWED_BY_DESIGNATION, dateVal: signDate(state.signReviewed.date) },
    { cat: "SIGN_APPROVED", label: "Approved By", name: state.signApproved.name, designation: state.signApproved.designation, dateVal: report.approvedAt ? fmtDMY(report.approvedAt) : "" },
  ];
  const scanBufs: Array<Buffer | null> = [];
  for (const s of signScans) {
    const rec = photosIn(s.cat)[0];
    scanBufs.push(rec ? await loadPhoto(rec.id) : null);
  }
  const anyScan = scanBufs.some((b) => Boolean(b));
  const signBoxH = anyScan ? 86 : 64;
  const signOffBlockH = 20 + signBoxH + 8;
  const bottomSignOffY = PAGE_H - 62 - signOffBlockH - 6;
  let signOffY = bottomSignOffY;
  const maxRowY = bottomSignOffY - 12;

  if (!hasPrimaryPhoto) {
    // ── Case 2 — NO primary photograph: one full-width two-column
    //    Label | Value table, rows grown evenly to fill the band between
    //    the header and the sign-off (same maths as the standard page).
    const tvLabelW = 150;
    const tvValueW = USABLE_W - tvLabelW;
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
    const gapAbove = 10;
    const gapBelow = 14;
    const bandTop = y + gapAbove;
    const bandH = Math.max(0, maxRowY - gapBelow - bandTop);
    const naturalTotal = measured.reduce((acc, m) => acc + m.naturalH, 0);
    const ROW_H_CAP = 44;
    const minNatural = measured.length ? Math.min(...measured.map((m) => m.naturalH)) : 0;
    const grow = measured.length && bandH > naturalTotal
      ? Math.max(0, Math.min(ROW_H_CAP - minNatural, Math.floor((bandH - naturalTotal) / measured.length)))
      : 0;
    for (const m of measured) m.rowH = Math.max(m.naturalH, Math.min(ROW_H_CAP, m.naturalH + grow));
    const totalH = measured.reduce((acc, m) => acc + m.rowH, 0);
    y = bandTop + Math.max(0, Math.floor((bandH - totalH) / 2));
    for (const m of measured) {
      if (y + m.rowH > maxRowY) break;
      const labelY = y + Math.max(cellPad - 2, (m.rowH - m.labelH) / 2);
      const valueY = y + Math.max(cellPad - 2, (m.rowH - m.valH) / 2);
      doc.font(FONT_BOLD).fontSize(fontSizeInfo).fillColor("#000");
      doc.rect(MARGIN, y, tvLabelW, m.rowH).stroke(INFO_BORDER);
      doc.text(m.label, MARGIN + cellPad, labelY, { width: tvLabelW - 2 * cellPad, align: "left" });
      doc.font(FONT_REGULAR).fontSize(fontSizeInfo);
      doc.rect(MARGIN + tvLabelW, y, tvValueW, m.rowH).stroke(INFO_BORDER);
      doc.text(m.valStr, MARGIN + tvLabelW + cellPad, valueY, { width: tvValueW - 2 * cellPad, align: "left" });
      y += m.rowH;
    }
  }
  // ── Case 1 — primary photograph present: compact FOUR-column
  //    Label | Value | Label | Value grid (the standard photo layout).
  if (hasPrimaryPhoto)
  for (let i = 0; i < infoRows.length; i += 2) {
    const left = infoRows[i];
    const right = infoRows[i + 1] ?? ["", "—"];
    doc.font(FONT_BOLD).fontSize(fontSizeInfo);
    const leftLabelH = doc.heightOfString(left[0] ?? "", { width: labelW - 2 * cellPad });
    const rightLabelH = doc.heightOfString(right[0] ?? "", { width: labelW - 2 * cellPad });
    doc.font(FONT_REGULAR).fontSize(fontSizeInfo);
    const leftValStr = left[1] ?? "—";
    const rightValStr = right[1] ?? "—";
    const leftValH = doc.heightOfString(leftValStr, { width: valueW - 2 * cellPad });
    const rightValH = doc.heightOfString(rightValStr, { width: valueW - 2 * cellPad });
    const maxContentH = Math.max(leftLabelH, leftValH, rightLabelH, rightValH);
    const rowH = Math.max(minRowH, maxContentH + cellPad * 2);
    if (y + rowH > maxRowY) break;
    doc.font(FONT_BOLD).fontSize(fontSizeInfo).fillColor("#000");
    doc.rect(MARGIN, y, labelW, rowH).stroke(INFO_BORDER);
    doc.text(left[0] ?? "", MARGIN + cellPad, y + cellPad, { width: labelW - 2 * cellPad, align: "left", height: rowH - 2 * cellPad });
    doc.font(FONT_REGULAR).fontSize(fontSizeInfo);
    doc.rect(MARGIN + labelW, y, valueW, rowH).stroke(INFO_BORDER);
    doc.text(leftValStr, MARGIN + labelW + cellPad, y + cellPad, { width: valueW - 2 * cellPad, align: "left", height: rowH - 2 * cellPad });
    const rightX = MARGIN + labelW + valueW;
    doc.font(FONT_BOLD).fontSize(fontSizeInfo);
    doc.rect(rightX, y, labelW, rowH).stroke(INFO_BORDER);
    doc.text(right[0] ?? "", rightX + cellPad, y + cellPad, { width: labelW - 2 * cellPad, align: "left", height: rowH - 2 * cellPad });
    doc.font(FONT_REGULAR).fontSize(fontSizeInfo);
    doc.rect(rightX + labelW, y, valueW, rowH).stroke(INFO_BORDER);
    doc.text(rightValStr, rightX + labelW + cellPad, y + cellPad, { width: valueW - 2 * cellPad, align: "left", height: rowH - 2 * cellPad });
    y += rowH;
  }

  // ── PRIMARY INSPECTION PHOTOGRAPH — combined bordered box (caption strip
  //    on top when the user entered one, photograph fitted below), filling
  //    the band between the details and the sign-off. Same as Tank / Vessel.
  if (primaryPhotoBuf) {
    const gapAboveSignOff = 14;
    const gapBelowLabel = 8;
    const photoAvailH = signOffY - gapAboveSignOff - y - gapBelowLabel;
    if (photoAvailH > 40) {
      const dims = imageSize(primaryPhotoBuf, doc);
      const imgW = dims.w;
      const imgH = dims.h;
      if (imgW > 0 && imgH > 0) {
        const photoAvailW = USABLE_W;
        const imageTopY = y + gapBelowLabel;
        const capRaw = (primaryPhoto?.caption ?? "").trim();
        const capText = capRaw && capRaw !== "Primary inspection photo" ? capRaw : "";
        const capStripH = capText ? 18 : 0;
        const boxY = imageTopY;
        const boxH = photoAvailH;
        const innerH = boxH - capStripH - 4;
        const ratio = Math.min((photoAvailW - 8) / imgW, innerH / imgH);
        const drawW = imgW * ratio;
        const drawH = imgH * ratio;
        const drawX = MARGIN + (photoAvailW - drawW) / 2;
        const drawY = boxY + capStripH + 2 + Math.max(0, (innerH - drawH) / 2);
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
        doc.image(primaryPhotoBuf, drawX, drawY, { fit: [drawW, drawH], align: "center", valign: "center" });
        doc.rect(MARGIN, boxY, photoAvailW, boxH).stroke(TABLE_OUTER_BORDER);
        y = boxY + boxH + 4;
      }
    }
  }

  // ── SIGN-OFF — bottom of the first page, standard three-box block
  //    (Prepared By / Reviewed By / Approved By). When a signature scan was
  //    uploaded for a signatory it is drawn inside that signatory's box.
  {
    const signW = (PAGE_W - 2 * MARGIN - 2 * 4) / 3;
    doc.moveTo(MARGIN, signOffY - 6).lineTo(PAGE_W - MARGIN, signOffY - 6).stroke("#ccc");
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
    doc.text("Sign-Off", MARGIN, signOffY);
    const boxY = signOffY + 20;
    for (let i = 0; i < signScans.length; i++) {
      const b = signScans[i];
      const x = MARGIN + i * (signW + 4);
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.rect(x, boxY, signW, signBoxH).stroke(SIGNOFF_BORDER);
      doc.text(b.label, x + 4, boxY + 4, { width: signW - 8 });
      doc.fillColor("#000");
      let nameY = boxY + 20;
      const scan = scanBufs[i];
      if (scan) {
        try {
          const dims = imageSize(scan, doc);
          if (dims.w > 0 && dims.h > 0) {
            const fit = fitInside(dims.w, dims.h, signW - 12, 26);
            doc.image(scan, x + (signW - fit.w) / 2, boxY + 17 + (26 - fit.h) / 2, {
              width: fit.w, height: fit.h,
            });
          } else {
            doc.image(scan, x + 6, boxY + 17, { fit: [signW - 12, 26], align: "center", valign: "center" });
          }
        } catch { /* skip unreadable scan */ }
        nameY = boxY + 44;
      }
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY);
      doc.text(b.name || "—", x + 4, nameY, { width: signW - 8 });
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.text(b.designation || "—", x + 4, nameY + 16, { width: signW - 8 });
      doc.fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.text(`Date: ${b.dateVal?.trim() || "—"}`, x + 4, nameY + 30, { width: signW - 8 });
      doc.fillColor("#000");
    }
  }

  const addVbtPage = (): number => {
    doc.addPage();
    pageNo += 1;
    y = drawPageHeader(MARGIN); // same standard header on EVERY page
    return y;
  };

  // ── PAGE 2 — TABLE OF CONTENTS (reserved in both passes) ──
  addVbtPage();
  // Vessel ToC typography: 16 pt bold left-aligned title, main sections
  // 13 pt bold (30 pt row pitch), indented subsections 12 pt regular
  // (22 pt pitch, 18 pt indent), 12 pt grey dot leaders.
  const tocTop = y;
  const TOC_MAIN_PT = 13;
  const TOC_SUB_PT = 12;
  doc.font(FONT_BOLD).fontSize(FONT_SIZE_MAIN).fillColor("#000");
  doc.text("TABLE OF CONTENTS", MARGIN, tocTop + 14, { width: USABLE_W, lineBreak: false });
  y = tocTop + 14 + 30;
  doc.moveTo(MARGIN, y - 10).lineTo(PAGE_W - MARGIN, y - 10).stroke("#999");
  y += 16;
  const tocRows: VbtTocEntry[] = tocData && tocData.length > 0
    ? tocData
    : VBT_TOC_ORDER.map((e) => ({ num: e.num, title: e.title, indent: !!e.indent, page: 0 }));
  for (const e of tocRows) {
    const isMain = !e.indent;
    // Vessel label format: main sections "8. Title", subsections indented
    // 18 pt with "10.1  Title" (two spaces after the number).
    const indent = isMain ? 0 : 18;
    const label = isMain ? `${e.num}. ${e.title}` : `${e.num}  ${e.title}`;
    doc.font(isMain ? FONT_BOLD : FONT_REGULAR).fontSize(isMain ? TOC_MAIN_PT : TOC_SUB_PT).fillColor("#000");
    doc.text(label, MARGIN + 6 + indent, y, { lineBreak: false });
    const labelW2 = doc.widthOfString(label);
    const pageStr = e.page > 0 ? String(e.page) : "";
    const pageStrW = doc.widthOfString(pageStr || "0");
    const dotStart = MARGIN + 6 + indent + labelW2 + 6;
    const dotEnd = PAGE_W - MARGIN - 6 - pageStrW - 6;
    if (dotEnd > dotStart + 8) {
      doc.font(FONT_REGULAR).fontSize(TOC_SUB_PT).fillColor("#9ca3af");
      const dot = " .";
      const dotW = doc.widthOfString(dot);
      for (let dx = dotStart; dx + dotW < dotEnd; dx += dotW) {
        doc.text(dot, dx, y + 1, { lineBreak: false });
      }
      doc.fillColor("#000");
    }
    if (pageStr) {
      doc.font(isMain ? FONT_BOLD : FONT_REGULAR).fontSize(isMain ? TOC_MAIN_PT : TOC_SUB_PT).fillColor("#000");
      doc.text(pageStr, PAGE_W - MARGIN - 6 - pageStrW, y, { lineBreak: false });
    }
    doc.fillColor("#000");
    y += isMain ? 30 : 22;
  }
  drawPageFooter(doc, pageNo);

  // The ToC page carries ONLY the ToC (same as the standard flow) — every
  // report section starts on a fresh page after it.

  // ── section helpers (a heading is only drawn when its section has
  //    content, and the ToC only records rendered sections) ──
  const recordToc = (num: string, title: string, indent: boolean) => {
    const existing = collected.find((e) => e.num === num);
    if (existing) existing.page = pageNo;
    else collected.push({ num, title, indent, page: pageNo });
  };
  const sectionHeading = (num: string, title: string, indent = false): void => {
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
    doc.text(`${num}. ${title}`, MARGIN, y, { width: USABLE_W, lineBreak: false });
    y += FONT_SIZE_SUB + 10;
    recordToc(num, title, indent);
    doc.fillColor("#000");
  };
  const ensureSpace = (minSpace: number): void => {
    if (y + minSpace > CONTENT_BOTTOM) {
      addVbtPage();
    }
  };

  const drawRichText = (value: string): void => {
    const plain = (value ?? "").trim();
    if (!plain) return;
    const segs: PdfRtSeg[] | null = parseRt1(value);
    const rich = segs && segs.length > 0 ? sanitizeRt1Segs(segs) : null;
    if (rich) {
      const drawn = drawRichBlock(doc, MARGIN, y, USABLE_W, rich, FONT_SIZE_BODY, {
        lineH: RICH_LINE_H,
        maxY: CONTENT_BOTTOM,
        onPageBreak: () => { addVbtPage(); return y; },
        justify: true,
      });
      y = drawn.y + 10;
    } else {
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      for (const para of plain.split(/\n+/)) {
        const h = doc.heightOfString(para, { width: USABLE_W });
        if (y + h > CONTENT_BOTTOM) { addVbtPage(); }
        doc.text(para, MARGIN, y, { width: USABLE_W, align: "justify" });
        y += h + 8;
      }
      y += 4;
    }
  };

  // First content page — created LAZILY by the first section that actually
  // renders. An untouched report (every section empty) therefore produces
  // NO trailing blank page after the ToC.
  let contentPageStarted = false;
  const ensureContentPage = (): void => {
    if (!contentPageStarted) {
      addVbtPage();
      contentPageStarted = true;
    }
  };

  // Shared 2-column label/value table renderer (light-blue label fill) —
  // used by Test Parameters and Tank Technical Details. Vessel typography
  // standard: Calibri 12 pt cell text on a 15 pt line pitch (the Vessel
  // TABLE_BODY_LINE_H), rows padded +10.
  const drawTwoColTable = (rows: Array<[string, string]>, labelW = USABLE_W * 0.38): void => {
    const valueW2 = USABLE_W - labelW;
    const lineH = 15;
    const pad = 5;
    for (const [label, value] of rows) {
      const labelLines = wrapCell(doc, label, labelW - 2 * pad, TABLE_FONT_BOLD, FONT_SIZE_TABLE);
      const valueLines = wrapCell(doc, value, valueW2 - 2 * pad, TABLE_FONT_REGULAR, FONT_SIZE_TABLE);
      const rowH = Math.max(22, Math.max(labelLines.length, valueLines.length) * lineH + 2 * pad);
      if (y + rowH > CONTENT_BOTTOM) { addVbtPage(); }
      doc.rect(MARGIN, y, labelW, rowH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
      doc.rect(MARGIN + labelW, y, valueW2, rowH).stroke(TABLE_BORDER);
      doc.font(TABLE_FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      let ly = y + (rowH - labelLines.length * lineH) / 2 + 2;
      for (const ln of labelLines) {
        doc.text(ln, MARGIN + pad, ly, { width: labelW - 2 * pad, lineBreak: false });
        ly += lineH;
      }
      doc.font(TABLE_FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      ly = y + (rowH - valueLines.length * lineH) / 2 + 2;
      for (const ln of valueLines) {
        doc.text(ln, MARGIN + labelW + pad, ly, { width: valueW2 - 2 * pad, lineBreak: false });
        ly += lineH;
      }
      doc.fillColor("#000");
      y += rowH;
    }
    y += 14;
  };

  // ── 2. TEST PARAMETERS — first content section (Page 3 of the flow) ──
  {
    const paramRows: Array<[string, string]> = [
      ["Type of Vacuum Box Used", state.typeOfVacuumBoxUsed],
      ["Test Pressure", state.testPressure],
      ["Test Medium", state.testMedium],
      ["Test Surface Temperature (°C)", state.testSurfaceTemperature],
      ["Duration of Test (Minutes)", withUnit(state.durationOfTest, "Minutes")],
      ["Vacuum Box - Flat — Sl.No.", state.vacuumBoxFlatSerial],
      ["Vacuum Box – Flat, Calibration Due", fmtDMY(state.vacuumBoxFlatCalDue)],
      ["Vacuum Box - Corner — Sl.No.", state.vacuumBoxCornerSerial],
      ["Vacuum Box – Corner, Calibration Due", fmtDMY(state.vacuumBoxCornerCalDue)],
      ["Pressure Gauge Serial No.", state.pressureGaugeSerialNo],
      ["Pressure Gauge Calibration Due.", fmtDMY(state.pressureGaugeCalDue)],
      ["Acceptance Criteria", state.acceptanceCriteria],
    ];
    const filled = paramRows.filter(([, v]) => (v ?? "").trim());
    const locRows = state.jointWeldRows.filter((r) =>
      (r.location ?? "").trim() || (r.joint ?? "").trim() || (r.weld ?? "").trim());
    if (filled.length > 0 || locRows.length > 0) {
      ensureContentPage();
      ensureSpace(120);
      sectionHeading("2", "Test Parameters");
      y += TABLE_HEAD_GAP;
      if (filled.length > 0) drawTwoColTable(filled);

      // 2.1 Test Locations — grouped joint/weld rows (contiguous rows
      // sharing a location print as ONE grouped row, like the reference).
      if (locRows.length > 0) {
        ensureSpace(120);
        sectionHeading("2.1", "Test Locations", true);
        y += TABLE_HEAD_GAP;
        const colLoc = USABLE_W * 0.34;
        const colJoint = USABLE_W * 0.33;
        const colWeld = USABLE_W - colLoc - colJoint;
        const lineH = 15; // Vessel TABLE_BODY_LINE_H — 12 pt text on 15 pt pitch
        const pad = 5;
        const headH = 22;
        if (y + headH > CONTENT_BOTTOM) { addVbtPage(); }
        doc.rect(MARGIN, y, colLoc, headH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
        doc.rect(MARGIN + colLoc, y, colJoint, headH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
        doc.rect(MARGIN + colLoc + colJoint, y, colWeld, headH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
        doc.font(TABLE_FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        doc.text("Test Location", MARGIN + pad, y + headH / 2 - 6, { width: colLoc - 2 * pad, align: "center", lineBreak: false });
        doc.text("Type of Joint", MARGIN + colLoc + pad, y + headH / 2 - 6, { width: colJoint - 2 * pad, align: "center", lineBreak: false });
        doc.text("Type of Weld", MARGIN + colLoc + colJoint + pad, y + headH / 2 - 6, { width: colWeld - 2 * pad, align: "center", lineBreak: false });
        doc.fillColor("#000");
        y += headH;
        // Group contiguous rows with the same (non-empty) location.
        let i = 0;
        while (i < locRows.length) {
          const loc = (locRows[i].location ?? "").trim();
          let j = i;
          while (j + 1 < locRows.length && loc && (locRows[j + 1].location ?? "").trim() === loc) j += 1;
          const group = locRows.slice(i, j + 1);
          const cellLines = group.map((r) => ({
            loc: wrapCell(doc, loc || "—", colLoc - 2 * pad, TABLE_FONT_REGULAR, FONT_SIZE_TABLE),
            joint: wrapCell(doc, r.joint || "—", colJoint - 2 * pad, TABLE_FONT_REGULAR, FONT_SIZE_TABLE),
            weld: wrapCell(doc, r.weld || "—", colWeld - 2 * pad, TABLE_FONT_REGULAR, FONT_SIZE_TABLE),
          }));
          // Group height = the SUM of the sub-row heights (one sub-row per
          // grouped record: max(joint lines, weld lines) + padding) — the
          // joint/weld cells must never overflow the group's outline.
          const groupH = Math.max(22, cellLines.reduce(
            (acc, c) => acc + Math.max(c.joint.length, c.weld.length) * lineH + 2 * pad, 0));
          if (y + groupH > CONTENT_BOTTOM) { addVbtPage(); }
          doc.rect(MARGIN, y, colLoc, groupH).stroke(TABLE_BORDER);
          doc.rect(MARGIN + colLoc, y, colJoint, groupH).stroke(TABLE_BORDER);
          doc.rect(MARGIN + colLoc + colJoint, y, colWeld, groupH).stroke(TABLE_BORDER);
          // Location cell — vertically centred across the whole group.
          doc.font(TABLE_FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
          {
            const locLines = cellLines[0].loc;
            let ly = y + (groupH - locLines.length * lineH) / 2 + 2;
            for (const ln of locLines) {
              doc.text(ln, MARGIN + pad, ly, { width: colLoc - 2 * pad, align: "center", lineBreak: false });
              ly += lineH;
            }
          }
          // Joint / weld cells — one sub-row per grouped record, with
          // light separators inside the group.
          let cy = y;
          for (const c of cellLines) {
            const subH = Math.max(c.joint.length, c.weld.length) * lineH + 2 * pad;
            if (cy > y) {
              doc.moveTo(MARGIN + colLoc, cy).lineTo(PAGE_W - MARGIN, cy).stroke("#c9c9c9");
            }
            doc.font(TABLE_FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
            let ly = cy + (subH - c.joint.length * lineH) / 2 + 2;
            for (const ln of c.joint) {
              doc.text(ln, MARGIN + colLoc + pad, ly, { width: colJoint - 2 * pad, align: "center", lineBreak: false });
              ly += lineH;
            }
            ly = cy + (subH - c.weld.length * lineH) / 2 + 2;
            for (const ln of c.weld) {
              doc.text(ln, MARGIN + colLoc + colJoint + pad, ly, { width: colWeld - 2 * pad, align: "center", lineBreak: false });
              ly += lineH;
            }
            doc.fillColor("#000");
            cy += subH;
          }
          doc.fillColor("#000");
          y += groupH;
          i = j + 1;
        }
        y += 14;
      }
    }
  }

  // ── 3. RESULTS AND CONCLUSIONS (hidden when empty) ──
  if ((state.results ?? "").trim()) {
    ensureContentPage();
    ensureSpace(120);
    sectionHeading("3", "Results and Conclusions");
    drawRichText(state.results);
    y += 6;
  }

  // ── 4. OBSERVATIONS (hidden when empty) ──
  if ((state.observations ?? "").trim()) {
    ensureContentPage();
    ensureSpace(120);
    sectionHeading("4", "Observations");
    drawRichText(state.observations);
    y += 6;
  }

  // ── 5. TANK TECHNICAL DETAILS — fixed units appended (hidden when empty) ──
  {
    const tech = state.technical;
    const rows: Array<[string, string]> = [
      ["Item", tech.item],
      ["Tank No", tech.tankNo],
      ["Tank Description", tech.tankDescription],
      ["Tank Diameter", withUnit(tech.tankDiameter, "m")],
      ["Tank Height", withUnit(tech.tankHeight, "m")],
      ["Capacity", withUnit(tech.capacity, "m³")],
      ["Material", tech.material],
      ["Bottom Plate Thickness", withUnit(tech.bottomPlateThickness, "mm")],
      ["No. of Annular Plates", tech.noOfAnnularPlates],
      ["No. of Sketch Plates", tech.noOfSketchPlates],
      ["No. of Welds for Flat Test", tech.noOfWeldsForFlatTest],
      ["Total Length of Welds-Flat", withUnit(tech.totalLengthOfWeldsFlat, "m")],
      ["Total Length of Welds-Corner", withUnit(tech.totalLengthOfWeldsCorner, "m")],
      ["Type of Construction", tech.typeOfConstruction],
    ];
    const filled = rows.filter(([, v]) => (v ?? "").trim());
    if (filled.length > 0) {
      ensureContentPage();
      ensureSpace(120);
      sectionHeading("5", "Tank Technical Details");
      y += TABLE_HEAD_GAP;
      drawTwoColTable(filled);
    }
  }

  // ── 6. REFERENCE STANDARDS (hidden when empty or never touched) ──
  // The standards table ships prefilled with the format's standing
  // documents; a report whose standards were never edited by the user
  // prints nothing here (empty-section requirement). Touched tables print
  // whole — entered information is never hidden.
  {
    const standards = state.standards.filter((s) => (s.code ?? "").trim() || (s.description ?? "").trim());
    if (standards.length > 0 && state.standardsTouched) {
      ensureContentPage();
      ensureSpace(120);
      sectionHeading("6", "Reference Standards");
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text("The following documents shall be referred to in conjunction with this procedure:", MARGIN, y, {
        width: USABLE_W, lineBreak: false,
      });
      y += 22;
      const sW = USABLE_W * 0.78;
      const codeW = sW * 0.32;
      const descW = sW - codeW;
      const lineH = 15; // Vessel TABLE_BODY_LINE_H — 12 pt text on 15 pt pitch
      const pad = 5;
      for (const s of standards) {
        const codeLines = wrapCell(doc, s.code, codeW - 2 * pad, TABLE_FONT_REGULAR, FONT_SIZE_TABLE);
        const descLines = wrapCell(doc, s.description, descW - 2 * pad, TABLE_FONT_REGULAR, FONT_SIZE_TABLE);
        const rowH = Math.max(22, Math.max(codeLines.length, descLines.length) * lineH + 2 * pad);
        if (y + rowH > CONTENT_BOTTOM) { addVbtPage(); }
        doc.rect(MARGIN, y, codeW, rowH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
        doc.rect(MARGIN + codeW, y, descW, rowH).stroke(TABLE_BORDER);
        doc.font(TABLE_FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        let ly = y + (rowH - codeLines.length * lineH) / 2 + 2;
        for (const ln of codeLines) {
          doc.text(ln, MARGIN + pad, ly, { width: codeW - 2 * pad, lineBreak: false });
          ly += lineH;
        }
        ly = y + (rowH - descLines.length * lineH) / 2 + 2;
        for (const ln of descLines) {
          doc.text(ln, MARGIN + codeW + pad, ly, { width: descW - 2 * pad, lineBreak: false });
          ly += lineH;
        }
        doc.fillColor("#000");
        y += rowH;
      }
      y += 14;
    }
  }

  // ── 7. LIST OF INSPECTION ACTIVITIES (hidden when empty or never touched) ──
  {
    const activities = state.activities.filter((a) => (a.label ?? "").trim());
    if (activities.length > 0 && state.activitiesTouched) {
      ensureContentPage();
      ensureSpace(100);
      sectionHeading("7", "List of Inspection Activities");
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text("The Inspection details are given below", MARGIN, y, { width: USABLE_W, lineBreak: false });
      y += 22;
      for (const a of activities) {
        const lines = wrapCell(doc, a.label, USABLE_W - 60, FONT_REGULAR, FONT_SIZE_BODY);
        const h = lines.length * 17 + 6;
        if (y + h > CONTENT_BOTTOM) { addVbtPage(); }
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text("•", MARGIN + 24, y + 1, { width: 12, lineBreak: false });
        doc.text(a.label, MARGIN + 42, y, { width: USABLE_W - 60 });
        y += h;
      }
      y += 6;
    }
  }

  // ── 8. TANK BOTTOM PLATE DRAWING — two drawings per page ──
  // Layout standard (client requirement):
  //   • NO forced page break and NO blank page after the List of Inspection
  //     Activities: the section heading prints in the remaining space of the
  //     current page and the FIRST drawing uses that same page. Only when
  //     the remaining space cannot hold a readable drawing slot do the
  //     drawings start on the next page.
  //   • Every following page holds TWO drawings (upper + lower half); an
  //     odd last drawing occupies the upper half at the SAME size as every
  //     other slot.
  //   • Every drawing has an automatic bold heading "Drawing N" — it is
  //     NEVER replaced by the caption. The optional user caption prints on
  //     its own line directly below the heading; both sit above the image.
  //   • Each drawing is centred inside a neat bordered area, aspect ratio
  //     preserved (fit — never stretched, cropped or distorted); landscape
  //     and portrait drawings alike.
  //   • PDF drawings are rasterized page-by-page: every source page becomes
  //     one slot carrying the same "Drawing N" heading.
  const drawingPhotos = photosIn("DRAWING");
  if (drawingPhotos.length > 0) {
    const isPdfDrawing = (p: (typeof drawingPhotos)[number]): boolean =>
      (p.mimeType ?? "").toLowerCase().includes("pdf") ||
      (p.fileName ?? "").toLowerCase().endsWith(".pdf");
    // Flatten the uploads into render slots: an image drawing is one slot;
    // a PDF drawing contributes one slot per source page (every slot of the
    // same drawing repeats its "Drawing N" heading).
    const slots: Array<{ seq: number; caption: string; buf: () => Promise<Buffer | null> }> = [];
    {
      let seqCounter = 0;
      for (const p of drawingPhotos) {
        seqCounter += 1;
        const seq = seqCounter;
        const caption = (p.caption ?? "").trim();
        if (isPdfDrawing(p) && p.filePath && existsSync(p.filePath)) {
          const pageBuffers = await rasterizePdfPages(p.filePath);
          for (const pageBuf of pageBuffers) {
            slots.push({ seq, caption, buf: async () => pageBuf });
          }
        } else {
          slots.push({ seq, caption, buf: async () => loadPhoto(p.id) });
        }
      }
    }
    const DRAW_HEAD_PT = FONT_SIZE_BODY + 1; // 13 pt bold — Vessel drawing-heading size
    const DRAW_CAP_PT = FONT_SIZE_BODY;      // 12 pt regular caption line
    const SLOT_GAP = 18;        // vertical gap between the two half-page slots
    const MIN_SLOT_IMG_H = 150; // below this a drawing slot is unreadable
    const AREA_PAD = 12;        // padding between the border and the image
    const headBlockH = (caption: string): number =>
      DRAW_HEAD_PT + 8 + (caption ? DRAW_CAP_PT + 6 : 0);
    // One drawing inside the area [areaTop, areaTop + areaH]: the automatic
    // bold heading, then the optional caption line, then a neat border with
    // the image fitted and centred inside it.
    const renderDrawingSlot = async (
      s: (typeof slots)[number],
      areaTop: number,
      areaH: number,
    ): Promise<void> => {
      // Automatic heading — ALWAYS printed, never replaced by the caption.
      doc.font(FONT_BOLD).fontSize(DRAW_HEAD_PT).fillColor("#000");
      doc.text(`Drawing ${s.seq}`, MARGIN, areaTop, {
        width: USABLE_W, align: "center", lineBreak: false,
      });
      let yy = areaTop + DRAW_HEAD_PT + 8;
      if (s.caption) {
        // Optional caption — separate line, below the heading, above the
        // image; overly long captions shrink with an ellipsis instead of
        // overflowing the page.
        doc.font(FONT_REGULAR).fontSize(DRAW_CAP_PT).fillColor("#000");
        let cap = s.caption;
        if (doc.widthOfString(cap) > USABLE_W - 8) {
          const keep = Math.floor(((USABLE_W - 8) / doc.widthOfString(cap)) * cap.length);
          cap = cap.slice(0, Math.max(1, keep - 1)).trimEnd() + "…";
        }
        doc.text(cap, MARGIN, yy, { width: USABLE_W, align: "center", lineBreak: false });
        yy += DRAW_CAP_PT + 6;
      }
      doc.fillColor("#000");
      // Neat border around the drawing area; the image is fitted and
      // centred inside it (aspect ratio preserved — never stretched,
      // cropped or distorted; landscape and portrait alike).
      const imgTop = yy;
      const imgH = Math.max(40, areaTop + areaH - imgTop);
      doc.lineWidth(1);
      doc.rect(MARGIN, imgTop, USABLE_W, imgH).stroke("#8a8a8a");
      const buf = await s.buf();
      if (buf) {
        try {
          const dims = imageSize(buf, doc);
          if (dims.w > 0 && dims.h > 0) {
            const fit = fitInside(dims.w, dims.h, USABLE_W - 2 * AREA_PAD, imgH - 2 * AREA_PAD);
            doc.image(buf, MARGIN + (USABLE_W - fit.w) / 2, imgTop + (imgH - fit.h) / 2, {
              width: fit.w, height: fit.h,
            });
          } else {
            doc.image(buf, MARGIN + AREA_PAD, imgTop + AREA_PAD, {
              fit: [USABLE_W - 2 * AREA_PAD, imgH - 2 * AREA_PAD],
              align: "center", valign: "center",
            });
          }
        } catch { /* skip unreadable image — the border keeps the slot neat */ }
      } else {
        doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
        doc.text("[The drawing could not be embedded]", MARGIN, imgTop + imgH / 2 - 6, {
          width: USABLE_W, align: "center",
        });
        doc.fillColor("#000");
      }
    };

    // First drawing page: continue on the CURRENT page (left over from the
    // previous section — usually the List of Inspection Activities) when a
    // real body section already rendered on it (contentPageStarted) and it
    // can hold heading + a readable slot; otherwise start on a fresh page.
    // The ToC page and the front page are never reused — the ToC page
    // carries only the ToC.
    const remainH = CONTENT_BOTTOM - y;
    const firstOverhead = 24 /* section-heading band */ + headBlockH(slots[0].caption) + 4;
    if (contentPageStarted && remainH >= firstOverhead + MIN_SLOT_IMG_H) {
      sectionHeading("8", "Tank Bottom Plate Drawing");
      y += 4;
      await renderDrawingSlot(slots[0], y, CONTENT_BOTTOM - y - 6);
      drawPageFooter(doc, pageNo);
    } else {
      const pageTop = addVbtPage();
      sectionHeading("8", "Tank Bottom Plate Drawing");
      await renderDrawingSlot(slots[0], pageTop + 30, CONTENT_BOTTOM - pageTop - 34);
      drawPageFooter(doc, pageNo);
    }
    // Remaining drawings — TWO per page, upper + lower half, fixed slot
    // geometry on every page (a drawing never changes size between pages).
    let idx = 1;
    while (idx < slots.length) {
      const pageTop = addVbtPage();
      const slotH = Math.floor((CONTENT_BOTTOM - pageTop - SLOT_GAP) / 2);
      await renderDrawingSlot(slots[idx], pageTop + 2, slotH - 2);
      if (idx + 1 < slots.length) {
        await renderDrawingSlot(
          slots[idx + 1],
          pageTop + slotH + SLOT_GAP,
          CONTENT_BOTTOM - (pageTop + slotH + SLOT_GAP),
        );
      }
      drawPageFooter(doc, pageNo);
      idx += 2;
    }
    y = CONTENT_BOTTOM + 40; // the next section always starts on a fresh page
  }

  // ── 9. VACUUM BOX TEST PHOTOGRAPHS — 2×3 grid, figure headings ──
  // Unlimited photographs: the grid automatically allocates continuation
  // pages (6 per page). Photos that cannot be decoded are dropped instead
  // of leaving empty bordered cells or blank pages behind.
  // Each cell is ONE bordered container: the bold figure heading
  // ("Figure N" or "Figure N – <caption>") sits INSIDE the container above
  // the photograph; nothing prints below the image.
  {
    const galleryPhotos = photosIn("INSPECTION");
    const gallery: Array<{ id: string; buf: Buffer; caption: string }> = [];
    for (const p of galleryPhotos) {
      const buf = await loadPhoto(p.id);
      if (buf) gallery.push({ id: p.id, buf, caption: (p.caption ?? "").trim() });
    }
    if (gallery.length > 0) {
      addVbtPage();
      y += 4;
      sectionHeading("9", "Vacuum Box Test Photographs");
      const GRID_COLS = 2;
      const GRID_ROWS = 3;
      const gap = 6;
      const HEAD_H = 16; // figure heading band inside the top of each cell
      let idx = 0;
      let firstPage = true;
      while (idx < gallery.length) {
        if (!firstPage) { addVbtPage(); }
        firstPage = false;
        const gridTop = y + 6;
        const cellW = (USABLE_W - (GRID_COLS - 1) * gap) / GRID_COLS;
        const cellH = Math.floor((CONTENT_BOTTOM - gridTop - (GRID_ROWS - 1) * gap) / GRID_ROWS);
        for (let r = 0; r < GRID_ROWS && idx < gallery.length; r++) {
          for (let c = 0; c < GRID_COLS && idx < gallery.length; c++) {
            const cx = MARGIN + c * (cellW + gap);
            const cy = gridTop + r * (cellH + gap);
            const g = gallery[idx];
            const headText = g.caption
              ? `Figure ${idx + 1} – ${g.caption}`
              : `Figure ${idx + 1}`;
            doc.rect(cx, cy, cellW, cellH).stroke("#bbb");
            doc.font(FONT_BOLD).fontSize(9.5).fillColor("#000");
            doc.text(headText, cx + 4, cy + 3, { width: cellW - 8, align: "center", lineBreak: false });
            doc.fillColor("#000");
            // Photograph area inside the same container, below the heading —
            // fitted and centred, aspect ratio preserved.
            const imgY = cy + HEAD_H;
            const imgH = cellH - HEAD_H;
            try {
              const dims = imageSize(g.buf, doc);
              if (dims.w > 0 && dims.h > 0) {
                const fit = fitInside(dims.w, dims.h, cellW - 8, imgH - 8);
                doc.image(g.buf, cx + (cellW - fit.w) / 2, imgY + (imgH - fit.h) / 2, {
                  width: fit.w,
                  height: fit.h,
                });
              } else {
                doc.image(g.buf, cx + 4, imgY + 4, { fit: [cellW - 8, imgH - 8], align: "center", valign: "center" });
              }
            } catch { /* skip unreadable image */ }
            idx += 1;
          }
        }
        y = gridTop + GRID_ROWS * cellH + (GRID_ROWS - 1) * gap + 10;
      }
    }
  }

  // ── 10. CERTIFICATION — separate certificate sections, Vessel layout ──
  // Same arrangement as the Vessel report certification section:
  //   - Three separate certificate types, each under its own sub-heading:
  //     10.1 Calibration Certificates, 10.2 Inspection Certificates,
  //     10.3 Equipment / Instrument Certificates. Types are NEVER mixed —
  //     each keeps its own heading wherever the flow places it.
  //   - ONE continuous flow across all three types (upload order within a
  //     type; a type change never starts a new page): pages are filled two
  //     certificates at a time — first in the upper half, second in the
  //     lower half. An odd total leaves the final certificate alone in the
  //     upper half of the last page at the SAME size as every other slot.
  //   - Uniform slot geometry (identical to Vessel): every slot reserves
  //     the sub-heading band (22), the certificate heading band (18) and
  //     the caption band (18), so every certificate renders at the SAME
  //     size with the same margins on every page — page 1 starts below the
  //     section main heading, later pages at the content top.
  //   - Per-certificate heading above the image (bold, centred — Vessel's
  //     heading style): "Certificate N" or "Certificate N – <caption>"
  //     with a continuous number across the whole certification section;
  //     numbering stays correct when certificates are removed.
  //   - Aspect ratio always preserved (fit — never stretch or crop); each
  //     certificate is centred inside its bordered half-page slot.
  //   - Legacy reports whose certificates were uploaded to the single
  //     "CERTIFICATE" pool render under the Calibration sub-heading.
  //   - No blank pages when no certificates are uploaded.
  {
    const legacyCerts = photosIn("CERTIFICATE");
    const certTypes: Array<{ tocNum: string; sub: string; photos: typeof report.photos }> = [
      { tocNum: "10.1", sub: "Calibration Certificates", photos: [...photosIn("CERT_CALIBRATION"), ...legacyCerts] },
      { tocNum: "10.2", sub: "Inspection Certificates", photos: photosIn("CERT_INSPECTION") },
      { tocNum: "10.3", sub: "Equipment / Instrument Certificates", photos: photosIn("CERT_EQUIPMENT") },
    ];
    const flow = certTypes.flatMap((t) => t.photos.map((photo) => ({ photo, type: t })));
    if (flow.length > 0) {
      // Vessel slot geometry — identical constants, identical maths.
      const CERT_SUBHEAD_H = 22; // type sub-heading band (bold) — first cert of a type only
      const CERT_HEADING_H = 18; // per-certificate heading band (bold, centred)
      const CERT_CAPTION_H = 18; // caption band — reserved in EVERY slot
      const CERT_GAP = 24;       // vertical gap between the two slots
      const CERT_SLOT_OVERHEAD = CERT_SUBHEAD_H + CERT_HEADING_H + CERT_CAPTION_H; // 58
      const pendingSubs = new Map(certTypes.map((t) => [t.tocNum, true]));
      // Draw ONE certificate inside a half-page slot: optional type
      // sub-heading, then the certificate's own heading, then the
      // certificate image centred in the bordered remaining area.
      const drawCertSlot = async (
        photo: typeof report.photos[number],
        slotY: number,
        type: (typeof certTypes)[number],
      ): Promise<void> => {
        if (pendingSubs.get(type.tocNum) === true) {
          pendingSubs.set(type.tocNum, false);
          doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
          doc.text(`${type.tocNum} ${type.sub}`, MARGIN, slotY, { width: USABLE_W });
          recordToc(type.tocNum, type.sub, true);
          doc.fillColor("#000");
        }
        const capText = (photo.caption ?? "").trim();
        const certHead = capText
          ? `Certificate ${certSeq} – ${capText}`
          : `Certificate ${certSeq}`;
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text(certHead, MARGIN, slotY + CERT_SUBHEAD_H, { width: USABLE_W, align: "center", lineBreak: false });
        doc.fillColor("#000");
        // Fixed bordered image area — identical for every certificate.
        const imgY = slotY + CERT_SLOT_OVERHEAD;
        doc.rect(MARGIN, imgY, USABLE_W, certImgH).stroke("#ddd");
        const buf = await loadPhoto(photo.id);
        if (buf) {
          try {
            const dims = imageSize(buf, doc);
            if (dims.w > 0 && dims.h > 0) {
              const fit = fitInside(dims.w, dims.h, USABLE_W - 12, certImgH - 12);
              doc.image(buf, MARGIN + (USABLE_W - fit.w) / 2, imgY + (certImgH - fit.h) / 2, {
                width: fit.w,
                height: fit.h,
              });
            } else {
              doc.image(buf, MARGIN, imgY, { fit: [USABLE_W, certImgH], align: "center", valign: "center" });
            }
          } catch { /* skip unreadable image */ }
        } else {
          doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#999");
          doc.text("[The certificate could not be embedded]", MARGIN, imgY + certImgH / 2 - 6, { width: USABLE_W, align: "center" });
          doc.fillColor("#000");
        }
        certSeq += 1;
      };

      let certSeq = 1;
      let certFirstPageTop = 0;
      let certSlotH = 0;
      let certImgH = 0;
      let idx = 0;
      let firstPage = true;
      while (idx < flow.length) {
        const pageTop = addVbtPage();
        let slotTop: number;
        if (firstPage) {
          // Section main heading on the FIRST certificate page (never
          // alone); slots start below it — the same 44pt heading band as
          // the Vessel section (+4pt VBT section offset).
          y = pageTop + 4;
          sectionHeading("10", "Certification");
          certFirstPageTop = pageTop + 48;
          certSlotH = Math.floor((CONTENT_BOTTOM - certFirstPageTop - CERT_GAP) / 2);
          certImgH = Math.max(40, certSlotH - CERT_SLOT_OVERHEAD);
          slotTop = certFirstPageTop;
          firstPage = false;
        } else {
          // Later pages start at the content top — the slot size and image
          // height are FIXED, so a certificate never changes size between
          // (or within) pages.
          slotTop = pageTop;
        }
        // A pair may straddle a type boundary — the type change never
        // forces a new page; each type's sub-heading travels with its own
        // first certificate.
        const pair = flow.slice(idx, idx + 2);
        await drawCertSlot(pair[0].photo, slotTop, pair[0].type);
        if (pair.length === 2) {
          await drawCertSlot(pair[1].photo, slotTop + certSlotH + CERT_GAP, pair[1].type);
        }
        idx += 2;
      }
      y = CONTENT_BOTTOM + 40; // certification is the last section
    }
  }

  onPageCount(pageNo);
  doc.end();
}
