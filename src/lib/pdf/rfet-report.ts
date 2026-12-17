// ─── RFET (Remote Field Electromagnetic Testing) report PDF generator ───
// Front page follows the SAME standard design as VBT / Piping / Vessel /
// Tank (the client instruction: use the existing ArunTech front page, never
// the Word document's first page): ArunTech logo LEFT, client logo RIGHT,
// company name in the logo-sampled blue, equipment heading, "EDDY CURRENT
// TESTING" title, the shared front-page information table
// (buildFrontPageInfoRows — identical rows and order) and the standard
// Sign-Off block (Prepared By / Reviewed By / Approved By).
//
// Report sequence (the RFET reference format, pages 3-11):
//   Page 1  — standard front page (General Information + photo + Sign-Off)
//   Page 2  — Table of Contents (two-pass — exact page numbers, bold main
//             headings, regular decimal subheadings)
//   1  Results and Conclusions          (4 editable report entries)
//   2  Observations                     (9 fixed colour-coded rows + custom)
//   3  Inspection Summary               (auto-calculated percentages)
//   4  Equipment – Tube – Examination Details
//   5  Instrument Used                  (+ TWO instrument images in one row:
//                                         standard image LEFT, user upload
//                                         RIGHT)
//   6  Purpose                          (fixed text; highlighted equipment
//                                         name + identification number)
//   7  Tube Sheet Photographs           (ONE photograph per page, Figure N)
//   8  Tube Identification and Numbering Convention
//   9  Tube Inspection                  (9.1 horizontal Legend Key,
//                                         9.2 Tube-by-Tube Result Register
//                                         — ALWAYS the same PDF page)
//   10 Tube Layout and Tube-by-Tube Results (single image, full page,
//                                         heading LEFT-aligned)
//   11 Calibration Standard
//   12 Calibration Tube Results          (single image, half page)
//   13 Reference Documents               (3 fixed entries)
//   14 Personnel Qualification and Certification (first row locked)
//   15 Certificates                      (15.1 ASNT NDT – RFET Level-3,
//                                         15.2 RFET Level-2,
//                                         15.3 RFET Instrument Calibration
//                                         — ONE certificate per PDF page)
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
  loadEmbeddableImage,
  findServiceLogo,
  imageSize,
  fitInside,
  parseRt1,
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
  normalizeRfetFormState,
  rfetInspectionSummary,
  RFET_TOC_ORDER,
  rfetLegendColour,
  rfetRegisterColourKey,
  rfetRenderPurposeText,
  rfetActiveReferenceDocs,
  RFET_LEGEND_KEY,
  RFET_OBSERVATION_STANDARDS,
  type RfetFormState,
  type RfetRegisterRow,
} from "@/lib/rfet-form";

type Doc = PDFDocument.PDFDocument;

const PAGE_W = 595.28; // A4 portrait
const PAGE_H = 841.89;
const CONTENT_BOTTOM = PAGE_H - 46;

// ── Font sizes — the same hierarchy as the Piping / Vessel / Tank / VBT
// family (main 16 / sub 14 / body 12); tables print at 12 pt.
const FONT_SIZE_MAIN = 16;
const FONT_SIZE_SUB = 14;
const FONT_SIZE_BODY = 12.5;
const FONT_SIZE_TABLE = 12.5;
const USABLE_W = PAGE_W - 2 * MARGIN;

// Client instruction: a small, CONSISTENT vertical gap between a section
// heading and the table directly below it. The standard heading advance
// (14 pt heading + 10 pt) is followed by one extra TABLE_HEAD_GAP at every
// heading→table site → 30 pt from the heading top to the table top, the
// SAME distance every other non-Metro module now uses. 12 pt sub-headings
// that introduce a table get the same clear space (12 + 16 = 28 pt).
// Headings followed by paragraphs, photographs or drawings keep the
// original spacing.
const TABLE_HEAD_GAP = 6;

// Front-page greys — identical to the standard front page.
const INFO_BORDER = "#888";
const SIGNOFF_BORDER = "#999";
const CONTENT_TEXT = "#2b2b2b";
const TABLE_OUTER_BORDER = "#374151";
const TABLE_BORDER = "#000000";
const LIGHT_BLUE_FILL = "#f1f4f9"; // existing light-blue table header/label fill

const RFET_REPORT_TITLE = "EDDY CURRENT TESTING";
// The FIXED instrument photograph (the reference document's instrument
// image). Part of the report template — embedded in every RFET report without
// any user upload. Replace this file to change the image everywhere.
const RFET_INSTRUMENT_TEMPLATE_IMG = join(process.cwd(), "public", "rfet", "instrument-olympus-ms5800.png");

interface RfetTocEntry {
  num: string;
  title: string;
  indent: boolean;
  page: number;
}


function registerFonts(doc: Doc) {
  const cdir = join(process.env.WORKSPACE_ROOT || process.cwd(), "assets", "fonts");
  if (existsSync(join(cdir, "Carlito-Regular.ttf"))) doc.registerFont("Calibri", join(cdir, "Carlito-Regular.ttf"));
  if (existsSync(join(cdir, "Carlito-Bold.ttf"))) doc.registerFont("Calibri-Bold", join(cdir, "Carlito-Bold.ttf"));
  if (existsSync(join(cdir, "Carlito-Italic.ttf"))) doc.registerFont("Calibri", join(cdir, "Carlito-Regular.ttf"));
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

function titleCaseCaption(s: string): string {
  return s.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1));
}

// ─── Local word-wrap for table cells (plain strings) ───
// Line-aware: explicit "\n" line breaks (e.g. the personnel qualification
// block) start a NEW wrapped segment instead of being flattened into one
// continuous run of words.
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

// ═══ Two-pass entry point (exact ToC page numbers) ═══
export async function generateRfetReportPdf(
  writable: import("stream").Writable,
  reportId: string,
): Promise<void> {
  const collected: RfetTocEntry[] = [];
  let totalPageCount = 0;
  {
    const sink = new PassThrough();
    sink.resume();
    await new Promise<void>((resolve, reject) => {
      sink.on("finish", () => resolve());
      sink.on("error", reject);
      renderRfetReportPdf(sink, reportId, null, collected, (n) => { totalPageCount = n; }).catch(reject);
    });
  }
  await renderRfetReportPdf(writable, reportId, collected, [], () => undefined, totalPageCount);
}

async function renderRfetReportPdf(
  out: import("stream").Writable,
  reportId: string,
  tocData: RfetTocEntry[] | null,
  collected: RfetTocEntry[],
  onPageCount: (n: number) => void,
  pageTotal: number | null = null,
): Promise<void> {
  const report = await db.rfetInspection.findUnique({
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
  if (!report) throw new Error(`RFET report not found: ${reportId}`);

  const state: RfetFormState = normalizeRfetFormState(safeParse(report.formState));

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: MARGIN, info: {
    Title: `${report.reportNumber} — Remote Field Electromagnetic Testing`,
    Author: REPORT_COMPANY_NAME,
  } });
  doc.pipe(out);
  registerFonts(doc);

  // ── Logos — uploaded logoPath first, then the normalized-name map ──
  const serviceLogoPath = findServiceLogo();
  let clientLogoPath = report.client.logoPath ?? null;
  if (!clientLogoPath || !existsSync(clientLogoPath)) {
    const mappedFile = resolveClientLogo(report.client.name);
    clientLogoPath = mappedFile ? join(CLIENT_LOGO_DIR, mappedFile) : null;
    if (clientLogoPath && !existsSync(clientLogoPath)) clientLogoPath = null;
  }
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

  // ── THE shared page header — the SAME arrangement as VBT / Piping /
  //    Vessel / Tank, on page 1 AND every following page: [ArunTech logo |
  //    company name (blue) / EDDY CURRENT TESTING | client logo].
  //    The obsolete "Tubular Equipment" heading was removed on client
  //    instruction: the two remaining lines are vertically centred in the
  //    75 pt logo band (14 pt company ≈ 17 pt + 13 pt title ≈ 16 pt ≈ 33 pt
  //    → start ≈ 21 pt from the band top, same maths as the pipeline
  //    header's three-line stack).
  const drawPageHeader = (topY: number): number => {
    const hPad = 5;
    const centerX = MARGIN + logoW + hPad;
    const centerW = USABLE_W - 2 * (logoW + hPad);
    doc.font(FONT_BOLD).fontSize(REPORT_COMPANY_FONT_PT).fillColor(REPORT_COMPANY_BLUE);
    doc.text(REPORT_COMPANY_NAME, centerX, topY + 21, { width: centerW, align: "center" });
    doc.fillColor("#000");
    doc.font(FONT_BOLD).fontSize(REPORT_TITLE_FONT_PT).fillColor("#000");
    doc.text(RFET_REPORT_TITLE, centerX, topY + 40, { width: centerW, align: "center" });
    doc.fillColor("#000");
    drawLogoInBox(serviceLogoPath, MARGIN, topY, logoW, logoH, "ARUNTECH\nLogo");
    const clientShort = report.client.name.length > 28
      ? report.client.name.slice(0, 28)
      : report.client.name;
    drawLogoInBox(clientLogoPath, PAGE_W - MARGIN - logoW, topY, logoW, logoH, `${clientShort}\nClient Logo`);
    return topY + logoH + PAGE_HEADER_GAP_BELOW;
  };

  function drawPageFooter(doc: Doc, pageNo: number): void {
    const pg: any = doc.page as any;
    const margins = pg.margin ?? pg.margins;
    const prevBottom = margins.bottom;
    margins.bottom = 14;
    doc.font(FONT_REGULAR).fontSize(8.5).fillColor("#333");
    doc.text(`Page ${pageNo}`, MARGIN, PAGE_H - 30, { width: USABLE_W, align: "center", lineBreak: false });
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
    pipelineDescription: state.equipmentName,
    pipelineIdentificationNumber: state.equipmentIdNo,
    materialOfConstruction: state.equipment.tubeMaterial,
    applicableStandard: "",
    standardEdition: "",
    inspectorName: report.inspectorName ?? "",
  } as unknown as FrontPageInfoReport);

  const primaryPhotos = photosIn("PRIMARY");
  const primaryPhoto = primaryPhotos[0] ?? null;
  const primaryPhotoBuf = primaryPhoto ? await loadPhoto(primaryPhoto.id) : null;
  const hasPrimaryPhoto = Boolean(primaryPhotoBuf);

  const fontSizeInfo = FONT_SIZE_BODY;
  const cellPad = 5;
  const minRowH = 22;
  const labelW = 120;
  const valueW = (PAGE_W - 2 * MARGIN - 2 * labelW) / 2;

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

  // ── SIGN-OFF — bottom of the first page, standard three-box block ──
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

  const addRfetPage = (): number => {
    doc.addPage();
    pageNo += 1;
    y = drawPageHeader(MARGIN); // same standard header on EVERY page
    // "Page N" footer stamped the moment the page is created — no page can
    // ever end up unnumbered, wherever the content flow breaks (client
    // request: sequential page numbers, recalculated as content moves).
    drawPageFooter(doc, pageNo);
    return y;
  };

  // ── PAGE 2 — TABLE OF CONTENTS (reserved in both passes) ──
  addRfetPage();
  doc.font(FONT_BOLD).fontSize(13).fillColor("#000");
  doc.text("TABLE OF CONTENTS", MARGIN, y, { width: USABLE_W, align: "center", lineBreak: false });
  y += 26;
  doc.moveTo(MARGIN, y).lineTo(PAGE_W - MARGIN, y).stroke("#999");
  y += 16;
  const tocRows: RfetTocEntry[] = tocData && tocData.length > 0
    ? tocData
    : RFET_TOC_ORDER.map((e) => ({ num: e.num, title: e.title, indent: !!e.indent, page: 0 }));
  for (const e of tocRows) {
    const label = `${e.indent ? "     " : ""}${e.num}. ${e.title}`;
    // Typography: main section rows are BOLD, indented decimal subheadings
    // are REGULAR weight — dot leaders and page numbers as in every report.
    doc.font(e.indent ? FONT_REGULAR : FONT_BOLD).fontSize(11).fillColor("#000");
    doc.text(label, MARGIN + 6, y, { lineBreak: false });
    const labelW2 = doc.widthOfString(label);
    const pageStr = e.page > 0 ? String(e.page) : "";
    const pageStrW = doc.widthOfString(pageStr || "0");
    const dotStart = MARGIN + 6 + labelW2 + 6;
    const dotEnd = PAGE_W - MARGIN - 6 - pageStrW - 6;
    if (dotEnd > dotStart + 8) {
      doc.font(FONT_REGULAR).fontSize(10).fillColor("#9ca3af");
      const dot = " .";
      const dotW = doc.widthOfString(dot);
      for (let dx = dotStart; dx + dotW < dotEnd; dx += dotW) {
        doc.text(dot, dx, y + 1, { lineBreak: false });
      }
      doc.fillColor("#000");
    }
    if (pageStr) {
      doc.font(e.indent ? FONT_REGULAR : FONT_BOLD).fontSize(11).fillColor("#000");
      doc.text(pageStr, PAGE_W - MARGIN - 6 - pageStrW, y, { lineBreak: false });
    }
    doc.fillColor("#000");
    y += 24;
  }
  // (footer drawn by addRfetPage at page creation — no duplicate here)

  // ── section helpers ──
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
      addRfetPage();
    }
  };

  // Fixed-format two-column table: label cell (light blue) + value cell.
  // Used by Results & Conclusions, Equipment, Instrument, Calibration,
  // Reference Documents, Tube Identification.
  const drawTwoColTable = (rows: Array<[string, string]>, labelW = USABLE_W * 0.38): void => {
    const valueW2 = USABLE_W - labelW;
    const lineH = 13;
    const pad = 5;
    for (const [label, value] of rows) {
      const labelLines = wrapCell(doc, label, labelW - 2 * pad, FONT_BOLD, FONT_SIZE_TABLE);
      const valueLines = wrapCell(doc, value, valueW2 - 2 * pad, FONT_REGULAR, FONT_SIZE_TABLE);
      const rowH = Math.max(22, Math.max(labelLines.length, valueLines.length) * lineH + 2 * pad);
      if (y + rowH > CONTENT_BOTTOM) { addRfetPage(); }
      doc.rect(MARGIN, y, labelW, rowH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
      doc.rect(MARGIN + labelW, y, valueW2, rowH).stroke(TABLE_BORDER);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      let ly = y + (rowH - labelLines.length * lineH) / 2 + 2;
      for (const ln of labelLines) {
        doc.text(ln, MARGIN + pad, ly, { width: labelW - 2 * pad, lineBreak: false });
        ly += lineH;
      }
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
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

  // Generic multi-column bordered table with a light-blue header row.
  // A row may carry `dotCol`: that cell renders a SMALL CIRCULAR colour
  // indicator (the reference's circular colour coding) followed by its
  // text — never a large coloured rectangle.
  const drawDataTable = (
    headers: string[],
    widths: number[],
    rowsData: Array<{ cells: string[]; fill?: string; textDark?: boolean; dotHex?: string; dotCol?: number }>,
    opts: { align?: Array<"left" | "center"> } = {},
  ): void => {
    const lineH = 13;
    const pad = 5;
    // Header cells wrap like body cells and are vertically CENTRED within
    // their own (grown) cell height — single-line and multi-line headings
    // both sit exactly in the middle (the fixed offset could push a wrapped
    // heading off-centre or over the row below).
    const headLines = headers.map((h, c) =>
      wrapCell(doc, h, widths[c] - 2 * pad, FONT_BOLD, FONT_SIZE_TABLE));
    const headH = Math.max(22, Math.max(...headLines.map((l) => l.length)) * lineH + 2 * pad);
    if (y + headH > CONTENT_BOTTOM) { addRfetPage(); }
    let x = MARGIN;
    for (let c = 0; c < headers.length; c++) {
      doc.rect(x, y, widths[c], headH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      let hy = y + (headH - headLines[c].length * lineH) / 2 + 2;
      for (const ln of headLines[c]) {
        doc.text(ln, x + pad, hy, {
          width: widths[c] - 2 * pad, align: "center", lineBreak: false,
        });
        hy += lineH;
      }
      x += widths[c];
    }
    doc.fillColor("#000");
    y += headH;
    for (const r of rowsData) {
      const cellLines = r.cells.map((cell, c) =>
        wrapCell(doc, cell, widths[c] - 2 * pad, FONT_REGULAR, FONT_SIZE_TABLE));
      const rowH = Math.max(22, Math.max(...cellLines.map((l) => l.length)) * lineH + 2 * pad);
      if (y + rowH > CONTENT_BOTTOM) { addRfetPage(); }
      const fill = r.fill ?? "#FFFFFF";
      x = MARGIN;
      for (let c = 0; c < r.cells.length; c++) {
        doc.rect(x, y, widths[c], rowH).fillAndStroke(fill, TABLE_BORDER);
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE)
          .fillColor(r.textDark === false ? "#FFFFFF" : "#000000");
        const lines = cellLines[c];
        if (r.dotCol === c && r.dotHex) {
          // Small circular colour indicator. With marker text (the X for
          // PNG) the dot + text group is centred; without text the circle
          // alone is centred exactly within the cell.
          const dotR = 4.5;
          const textW = Math.max(...lines.map((ln) => doc.widthOfString(ln)));
          const hasText = lines.some((ln) => ln.trim().length > 0);
          const startX = hasText
            ? x + Math.max(pad, (widths[c] - (dotR * 2 + 6 + textW)) / 2) + dotR
            : x + widths[c] / 2;
          const cy = y + rowH / 2;
          doc.save();
          doc.circle(startX, cy, dotR).fill(r.dotHex);
          doc.lineWidth(0.75).circle(startX, cy, dotR).stroke("#666666");
          doc.restore();
          if (hasText) {
            let dly = y + (rowH - lines.length * lineH) / 2 + 2;
            doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
            for (const ln of lines) {
              doc.text(ln, startX + dotR + 6, dly, { width: widths[c], lineBreak: false });
              dly += lineH;
            }
          }
        } else {
          let ly = y + (rowH - lines.length * lineH) / 2 + 2;
          for (const ln of lines) {
            doc.text(ln, x + pad, ly, {
              width: widths[c] - 2 * pad,
              align: opts.align?.[c] ?? "left",
              lineBreak: false,
            });
            ly += lineH;
          }
        }
        x += widths[c];
      }
      doc.fillColor("#000");
      y += rowH;
    }
    y += 14;
  };

  // First content page — created LAZILY by the first section that renders.
  let contentPageStarted = false;
  const ensureContentPage = (): void => {
    if (!contentPageStarted) {
      addRfetPage();
      contentPageStarted = true;
    }
  };

  // ═══ 1. RESULTS AND CONCLUSIONS — four editable report entries ═══
  {
    ensureContentPage();
    ensureSpace(160);
    sectionHeading("1", "Results and Conclusions");
    y += TABLE_HEAD_GAP;
    // The light-blue header row with the highlighted "Report entry" heading,
    // then the four item rows — exactly the reference page-3 structure.
    const headH = 22;
    const itemW = USABLE_W * 0.38;
    const entryW = USABLE_W - itemW;
    doc.rect(MARGIN, y, itemW, headH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
    doc.rect(MARGIN + itemW, y, entryW, headH).fillAndStroke("#cfe2f3", TABLE_BORDER);
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
    doc.text("Item", MARGIN + cellPad, y + headH / 2 - 6, { width: itemW - 2 * cellPad, align: "center", lineBreak: false });
    doc.text("Report entry", MARGIN + itemW + cellPad, y + headH / 2 - 6, { width: entryW - 2 * cellPad, align: "center", lineBreak: false });
    doc.fillColor("#000");
    y += headH;
    const rcRows: Array<[string, string]> = [
      ["Scope completed", state.scopeCompleted],
      ["Findings", state.findings],
      ["Coverage limitations", state.coverageLimitations],
      ["Conclusion", state.conclusion],
    ];
    const lineH = 13;
    for (const [label, value] of rcRows) {
      const labelLines = wrapCell(doc, label, itemW - 2 * cellPad, FONT_BOLD, FONT_SIZE_TABLE);
      const valueLines = wrapCell(doc, value || " ", entryW - 2 * cellPad, FONT_REGULAR, FONT_SIZE_TABLE);
      const rowH = Math.max(30, Math.max(labelLines.length, valueLines.length) * lineH + 2 * cellPad);
      if (y + rowH > CONTENT_BOTTOM) { addRfetPage(); }
      doc.rect(MARGIN, y, itemW, rowH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
      doc.rect(MARGIN + itemW, y, entryW, rowH).stroke(TABLE_BORDER);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      let ly = y + (rowH - labelLines.length * lineH) / 2 + 2;
      for (const ln of labelLines) {
        doc.text(ln, MARGIN + cellPad, ly, { width: itemW - 2 * cellPad, lineBreak: false });
        ly += lineH;
      }
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      ly = y + (rowH - valueLines.length * lineH) / 2 + 2;
      for (const ln of valueLines) {
        doc.text(ln, MARGIN + itemW + cellPad, ly, { width: entryW - 2 * cellPad, align: "justify", lineBreak: false });
        ly += lineH;
      }
      doc.fillColor("#000");
      y += rowH;
    }
    y += 14;
  }

  // ═══ 2. OBSERVATIONS — exactly the nine fixed rows + custom rows ═══
  // Every colour-coded row also carries a Color cell with the EXACT wall-loss
  // range printed inside it (contrast-aware: white text on blue/red, black on
  // white/green/yellow) — never a bare colour without its percentage.
  {
    ensureContentPage();
    ensureSpace(160);
    sectionHeading("2", "Observations");
    y += TABLE_HEAD_GAP;
    const rowsData = RFET_OBSERVATION_STANDARDS.map((s, i) => {
      const colour = rfetLegendColour(s.colourKey);
      const qty = state.observationQuantities[s.key] ?? "";
      return {
        // Plugged Tubes (Sl.No. 3): an unfilled quantity cell prints a
        // white centred hyphen on the black row instead of an empty box;
        // a typed value (including 0) always prints unchanged.
        cells: [String(i + 1), s.description, colour?.label ?? "", qty || (s.colourKey === "PLUGGED" ? "-" : "")],
        fill: colour?.hex ?? "#FFFFFF",
        textDark: colour?.textDark ?? true,
      };
    });
    for (const c of state.observationCustoms) {
      const colour = rfetLegendColour(c.colourKey);
      rowsData.push({
        cells: [String(rowsData.length + 1), c.description, colour?.label ?? "", c.quantity],
        fill: colour?.hex ?? "#FFFFFF",
        textDark: colour?.textDark ?? true,
      });
    }
    drawDataTable(
      ["Sl.No.", "Description", "Color", "Quantity"],
      [USABLE_W * 0.10, USABLE_W * 0.50, USABLE_W * 0.20, USABLE_W * 0.20],
      rowsData,
      { align: ["center", "left", "center", "center"] },
    );
  }

  // ═══ 3. INSPECTION SUMMARY — auto-calculated from the observations ═══
  // The Color Coding column shows ONLY small circular indicators: EMPTY for
  // Total/Inspected (no circle, no label), a dot-only circle for the
  // wall-loss and Plugged rows (the range is already in the Description
  // column — no duplicate text beside the circle), and the X marker beside
  // the PNG circle.
  {
    ensureContentPage();
    ensureSpace(160);
    sectionHeading("3", "Inspection Summary");
    y += TABLE_HEAD_GAP;
    const summary = rfetInspectionSummary(state);
    const rowsData = summary.map((r) => {
      const isCountRow = r.description === "Total No. of Tubes" || r.description === "Inspected Tubes";
      const colour = rfetLegendColour(r.colourKey);
      const isPng = r.colourKey === "PNG";
      return {
        // quantity is the display string: "-" = the observation field is
        // EMPTY, "0" = a real entered zero (kept, never blanked).
        cells: [r.description, isPng ? "X" : "", r.quantity !== "-" ? r.quantity : "", r.percentage],
        fill: "#FFFFFF",
        textDark: true,
        dotHex: isCountRow ? undefined : colour?.hex ?? "#FFFFFF",
        dotCol: 1,
      };
    });
    drawDataTable(
      ["Description", "Color Coding", "No. of Tubes", "Percentage (%)"],
      [USABLE_W * 0.40, USABLE_W * 0.22, USABLE_W * 0.19, USABLE_W * 0.19],
      rowsData,
      { align: ["left", "center", "center", "center"] },
    );
  }

  // ═══ 4. EQUIPMENT – TUBE – EXAMINATION DETAILS ═══
  {
    ensureContentPage();
    ensureSpace(160);
    sectionHeading("4", "Equipment – Tube – Examination Details");
    y += TABLE_HEAD_GAP;
    const eq = state.equipment;
    const rows: Array<[string, string]> = [
      ["Equipment Tag.No.", eq.equipmentTagNo],
      ["Equipment Description", eq.equipmentDescription],
      ["Tube Material", eq.tubeMaterial],
      ["Tube Outside Diameter", eq.tubeOutsideDiameter ? `${eq.tubeOutsideDiameter} mm` : ""],
      ["Tube Wall Thickness", eq.tubeWallThickness ? `${eq.tubeWallThickness} mm` : ""],
      ["Tube Length", eq.tubeLength ? `${eq.tubeLength} mm` : ""],
      ["Total No. of Tubes", eq.totalNoOfTubes],
    ];
    drawTwoColTable(rows);
  }

  // ═══ 5. INSTRUMENT USED (+ instrument image inside the table) ═══
  {
    ensureContentPage();
    // Client request: heading + table + BOTH instrument images stay
    // TOGETHER — the pre-check covers the table and the image band, so an
    // insufficient remainder moves the whole group to the next page (never
    // splitting the images away from the table, never squeezing them).
    ensureSpace(470);
    sectionHeading("5", "Instrument Used");
    y += TABLE_HEAD_GAP;
    const ins = state.instrument;
    const rows: Array<[string, string]> = [
      ["Instrument Make & Model", ins.instrumentMakeModel],
      ["Software Details", ins.softwareDetails],
      ["Instrument Sl.No.", ins.instrumentSlNo],
      ["Probe Used", ins.probeUsed],
      ["Probe Sl.No.", ins.probeSlNo],
      // Fixed units: mm for the probe diameter, m for the probe length —
      // appended only to bare numeric values, never to Custom text.
      ["Probe Diameter", /^\d+(\.\d+)?$/.test(ins.probeDiameter.trim()) ? `${ins.probeDiameter.trim()} mm` : ins.probeDiameter],
      ["Length of Probe", /^\d+(\.\d+)?$/.test(ins.lengthOfProbe.trim()) ? `${ins.lengthOfProbe.trim()} m` : ins.lengthOfProbe],
    ];
    drawTwoColTable(rows);
    // The instrument images print INSIDE the table area as ONE row of TWO
    // equal side-by-side bordered boxes (equal widths, equal heights, clean
    // borders, aligned vertically): LEFT = the predefined STANDARD instrument
    // photograph (always present — the user never uploads or re-uploads it),
    // RIGHT = the user's own uploaded INSTRUMENT photograph (replacable,
    // saved with the report). Both fitted inside their boxes with the aspect
    // ratio preserved — never stretched, distorted or cropped.
    const instrumentPhoto = photosIn("INSTRUMENT")[0] ?? null;
    const uploadedBuf = instrumentPhoto ? await loadPhoto(instrumentPhoto.id) : null;
    let standardBuf: Buffer | null = null;
    if (existsSync(RFET_INSTRUMENT_TEMPLATE_IMG)) {
      try { standardBuf = await loadEmbeddableImage(RFET_INSTRUMENT_TEMPLATE_IMG); } catch { standardBuf = null; }
    }
    if (standardBuf || uploadedBuf) {
      const imgH = 210; // fixed, reasonably sized band inside the table flow
      if (y + imgH > CONTENT_BOTTOM) { addRfetPage(); }
      const gap = 14;
      const cellW = (USABLE_W - gap) / 2;
      const drawInstrumentCell = (buf: Buffer | null, cx: number): void => {
        doc.rect(cx, y, cellW, imgH).stroke(TABLE_BORDER);
        if (!buf) return; // nothing uploaded yet — clean empty bordered box
        const dims = imageSize(buf, doc);
        if (dims.w <= 0 || dims.h <= 0) return;
        const fit = fitInside(dims.w, dims.h, cellW - 14, imgH - 12);
        doc.image(buf, cx + (cellW - fit.w) / 2, y + (imgH - fit.h) / 2, {
          width: fit.w, height: fit.h,
        });
      };
      drawInstrumentCell(standardBuf, MARGIN);                    // standard — LEFT
      drawInstrumentCell(uploadedBuf, MARGIN + cellW + gap);      // upload — RIGHT
      y += imgH + 14;
    }
  }

  // ═══ 6. PURPOSE — the TWO rich-text boxes print with their formatting
  //        (bold / italic / underline / colour / highlight / alignment incl.
  //        justify). No formatting is forced; plain text stays plain. The
  //        reference sentence stays live: {equipmentName}/{equipmentIdNo}
  //        tokens substitute the stored equipment values at render time. ═══
  {
    ensureContentPage();
    ensureSpace(120);
    sectionHeading("6", "Purpose");
    const purposeBlocks = [state.purposeText1]
      .map((t) => rfetRenderPurposeText(t, state));
    const purposeLineH = FONT_SIZE_BODY * 1.4;
    for (const blockText of purposeBlocks) {
      if (!blockText.trim()) continue;
      const segs: PdfRtSeg[] | null = parseRt1(blockText);
      if (segs && segs.length > 0) {
        const res = drawRichBlock(doc, MARGIN, y, USABLE_W, segs, FONT_SIZE_BODY, {
          lineH: purposeLineH,
          maxY: CONTENT_BOTTOM,
          onPageBreak: () => {
            return addRfetPage();
          },
        });
        y = res.y + 12;
      } else {
        // Plain-text fallback (legacy content that never carried RT1 markup)
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
        const lines = wrapCell(doc, blockText, USABLE_W, FONT_REGULAR, FONT_SIZE_BODY);
        if (y + lines.length * purposeLineH > CONTENT_BOTTOM) { addRfetPage(); }
        for (const ln of lines) {
          doc.text(ln, MARGIN, y, { width: USABLE_W, lineBreak: false });
          y += purposeLineH;
        }
        doc.fillColor("#000");
        y += 12;
      }
    }
    y += 2;

    // Additional remarks (purposeText2) and the Optional Image After Purpose
    // were REMOVED per client request — nothing extra prints after the
    // Purpose text and no placeholder page is created.
  }

  // ═══ 7. TUBE SHEET PHOTOGRAPHS — ONE photograph per PDF page ═══
  // Automatic "Figure N" heading ALWAYS above the image; an entered caption
  // prints on its own line directly below the figure number — both sit above
  // the image (the caption never replaces the figure number). The image is
  // centred with its aspect ratio preserved (portrait and landscape alike),
  // inside a neat bordered area.
  {
    const sheetPhotos = photosIn("TUBESHEET");
    const gallery: Array<{ id: string; buf: Buffer | null; caption: string }> = [];
    for (const p of sheetPhotos) {
      gallery.push({ id: p.id, buf: await loadPhoto(p.id), caption: (p.caption ?? "").trim() });
    }
    const drawable = gallery.filter((g) => g.buf);
    if (drawable.length > 0) {
      let seq = 0;
      for (const g of drawable) {
        seq += 1;
        addRfetPage();
        if (seq === 1) {
          // The section heading appears in the final report, exactly where
          // the ToC entry points — directly above the first photograph.
          recordToc("7", "Tube Sheet Photographs", false);
          sectionHeading("7", "Tube Sheet Photographs");
        }
        y += 4;
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text(`Figure ${seq}`, MARGIN, y, { width: USABLE_W, align: "center", lineBreak: false });
        y += FONT_SIZE_BODY + 6;
        if (g.caption) {
          doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
          let cap = g.caption;
          if (doc.widthOfString(cap) > USABLE_W - 8) {
            const keep = Math.floor(((USABLE_W - 8) / doc.widthOfString(cap)) * cap.length);
            cap = cap.slice(0, Math.max(1, keep - 1)).trimEnd() + "…";
          }
          doc.text(cap, MARGIN, y, { width: USABLE_W, align: "center", lineBreak: false });
          y += FONT_SIZE_BODY + 6;
        }
        doc.fillColor("#000");
        const availTop = y + 2;
        const availH = CONTENT_BOTTOM - availTop - 12;
        doc.rect(MARGIN, availTop, USABLE_W, availH).stroke("#ddd");
        const dims = imageSize(g.buf!, doc);
        if (dims.w > 0 && dims.h > 0) {
          const fit = fitInside(dims.w, dims.h, USABLE_W - 10, Math.max(60, availH - 10));
          doc.image(g.buf!, MARGIN + (USABLE_W - fit.w) / 2, availTop + (availH - fit.h) / 2, {
            width: fit.w, height: fit.h,
          });
        }
        // (footer drawn by addRfetPage at page creation — no duplicate here)
        // The photograph owns its page: push y past the content bottom so
        // the next section always starts on a fresh page (Tube Identification
        // must never share a photograph page).
        y = CONTENT_BOTTOM + 40;
      }
    }
  }

  // ═══ 8. TUBE IDENTIFICATION AND NUMBERING CONVENTION ═══
  {
    ensureContentPage();
    ensureSpace(160);
    sectionHeading("8", "Tube Identification and Numbering Convention");
    y += TABLE_HEAD_GAP;
    const ti = state.tubeIdentification;
    // Only FILLED fields print — an unfilled numbering method never shows an
    // empty row, and (Row/Column being mutually exclusive) only the selected
    // method appears.
    const rows: Array<[string, string]> = (
      [
        ["Inspection viewing face", ti.inspectionViewingFace],
        ["Tube Numbering", ti.tubeNumbering],
        ["Row Numbering", ti.rowNumbering],
        ["Column Numbering", ti.columnNumbering],
      ] as Array<[string, string]>
    ).filter(([, v]) => v.trim() !== "");
    if (rows.length === 0) {
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#666666");
      doc.text("Not filled in — no numbering convention selected.", MARGIN, y, { width: USABLE_W, lineBreak: false });
      doc.fillColor("#000");
      y += FONT_SIZE_BODY + 14;
    } else {
      drawTwoColTable(rows, USABLE_W * 0.42);
    }
  }

  // ═══ 9. TUBE INSPECTION — 9.1 horizontal Legend Key + 9.2 Result Register
  //        on the SAME PDF page (never split) ═══
  {
    ensureContentPage();
    ensureSpace(300);
    sectionHeading("9", "Tube Inspection");
    y += TABLE_HEAD_GAP;

    // 9.1 Legend Key — HORIZONTAL: one row of seven colour cells spanning
    // the full width; the exact percentage range prints INSIDE each cell
    // (contrast-aware: white text on blue/red/black, black on
    // white/green/yellow; PNG shows the X marker). Fixed content.
    const sub = (t: string) => {
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text(t, MARGIN, y, { width: USABLE_W, lineBreak: false });
      // 12 pt sub-heading + 16 pt → 28 pt to the table top — the same ≈13 pt
      // of clear space below the text the 14 pt section headings now leave.
      y += FONT_SIZE_BODY + 16;
      doc.fillColor("#000");
    };
    sub("9.1 Legend Key");
    recordToc("9.1", "Legend Key", true);
    {
      const n = RFET_LEGEND_KEY.length;
      const gap = 4;
      const cellW = (USABLE_W - (n - 1) * gap) / n;
      const swatchH = 26;
      const labelH = 30;
      let x = MARGIN;
      for (const c of RFET_LEGEND_KEY) {
        doc.rect(x, y, cellW, swatchH).fillAndStroke(c.hex, TABLE_BORDER);
        // "Plugged" prints INSIDE its black swatch in WHITE — the label is
        // always clearly readable on the black background.
        const inside = c.key === "PNG" ? "X" : c.key === "PLUGGED" ? "Plugged" : c.label;
        if (inside) {
          doc.font(FONT_BOLD).fontSize(9).fillColor(c.textDark === false ? "#FFFFFF" : "#000000");
          doc.text(inside, x, y + swatchH / 2 - 5, { width: cellW, align: "center", lineBreak: false });
        }
        // The percentage range appears ONLY inside its rectangle — no
        // duplicate label below. Only PNG keeps a caption underneath (its X
        // marker is not the full label); Plugged now reads inside its swatch.
        if (c.key === "PNG") {
          doc.font(FONT_REGULAR).fontSize(8.5).fillColor("#000");
          const lines = wrapCell(doc, c.label, cellW - 2, FONT_REGULAR, 8.5);
          let ly = y + swatchH + 3;
          for (const ln of lines.slice(0, 2)) {
            doc.text(ln, x, ly, { width: cellW, align: "center", lineBreak: false });
            ly += 11;
          }
        }
        void 0;
        doc.fillColor("#000");
        x += cellW + gap;
      }
      y += swatchH + labelH + 10;
    }

    // 9.2 Tube-by-Tube Result Register — same page as the Legend Key.
    ensureSpace(120);
    sub("9.2 Tube-by-Tube Result Register");
    recordToc("9.2", "Tube-by-Tube Result Register", true);
    const regRows: Array<{ cells: string[]; fill?: string; textDark?: boolean }> =
      state.registerRows.map((r: RfetRegisterRow, i: number) => {
        // ONE colour mapping shared with the editor (rfetRegisterColourKey):
        // a Plugged row keeps its black background with WHITE text, and an
        // empty/unknown result stays on white (never an accidental black row).
        const colour = rfetLegendColour(rfetRegisterColourKey(r.result));
        return {
          cells: [String(i + 1), r.rowColumnNo, r.tubeNo, r.result, r.observation],
          fill: colour?.hex ?? "#FFFFFF",
          textDark: colour?.textDark ?? true,
        };
      });
    if (regRows.length === 0) {
      regRows.push({ cells: ["—", "—", "—", "—", "No tube records entered"], fill: "#FFFFFF", textDark: true });
    }
    drawDataTable(
      ["Sl.No.", "Row No. / Column No.", "Tube No.", "Result", "Observation"],
      [USABLE_W * 0.09, USABLE_W * 0.20, USABLE_W * 0.16, USABLE_W * 0.24, USABLE_W * 0.31],
      regRows,
      { align: ["center", "center", "center", "center", "left"] },
    );
  }

  // ═══ 10. TUBE LAYOUT AND TUBE-BY-TUBE RESULTS — full page image ═══
  {
    const layoutPhoto = photosIn("TUBE_LAYOUT")[0] ?? null;
    const layoutBuf = layoutPhoto ? await loadPhoto(layoutPhoto.id) : null;
    if (layoutBuf) {
      const dims = imageSize(layoutBuf, doc);
      if (dims.w > 0 && dims.h > 0) {
        addRfetPage();
        recordToc("10", "Tube Layout and Tube-by-Tube Results", false);
        y += 4;
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY + 1).fillColor("#000");
        const headText = "10. Tube Layout and Tube-by-Tube Results";
        // LEFT-aligned at the content margin (per the client's correction —
        // never centred); font, size, weight and numbering unchanged.
        doc.text(headText, MARGIN, y, { lineBreak: false });
        doc.fillColor("#000");
        y += 26;
        const availTop = y + 4;
        const availH = CONTENT_BOTTOM - availTop - 12;
        doc.rect(MARGIN, availTop, USABLE_W, availH).stroke("#ddd");
        const fit = fitInside(dims.w, dims.h, USABLE_W - 10, Math.max(60, availH - 10));
        doc.image(layoutBuf, MARGIN + (USABLE_W - fit.w) / 2, availTop + (availH - fit.h) / 2, {
          width: fit.w, height: fit.h,
        });
        y = CONTENT_BOTTOM + 40;
      }
    }
  }

  // ═══ 11. CALIBRATION STANDARD ═══
  {
    ensureContentPage();
    ensureSpace(200);
    sectionHeading("11", "Calibration Standard");
    y += TABLE_HEAD_GAP;
    const cal = state.calibration;
    const rows: Array<[string, string]> = [
      ["Calibration Tube Standard", cal.calibrationTubeStandard],
      ["Tube MOC", cal.tubeMoc],
      ["Tube Outside Diameter", cal.tubeOutsideDiameter ? `${cal.tubeOutsideDiameter} mm` : ""],
      ["Tube Wall Thickness", cal.tubeWallThickness ? `${cal.tubeWallThickness} mm` : ""],
      ["Tube Length", cal.tubeLength ? `${cal.tubeLength} mm` : ""],
      ["Artificial Reflectors", cal.artificialReflectors],
    ];
    drawTwoColTable(rows, USABLE_W * 0.34);
  }

  // ═══ 12. CALIBRATION TUBE RESULTS — half-page image ═══
  {
    const calibPhoto = photosIn("CALIBRATION_RESULT")[0] ?? null;
    const calibBuf = calibPhoto ? await loadPhoto(calibPhoto.id) : null;
    if (calibBuf) {
      const dims = imageSize(calibBuf, doc);
      if (dims.w > 0 && dims.h > 0) {
        ensureContentPage();
        ensureSpace(320);
        sectionHeading("12", "Calibration Tube Results");
        const halfH = Math.min(340, CONTENT_BOTTOM - y - 12);
        doc.rect(MARGIN, y, USABLE_W, halfH).stroke("#ddd");
        const fit = fitInside(dims.w, dims.h, USABLE_W - 12, Math.max(60, halfH - 12));
        doc.image(calibBuf, MARGIN + (USABLE_W - fit.w) / 2, y + (halfH - fit.h) / 2, {
          width: fit.w, height: fit.h,
        });
        y += halfH + 14;
      }
    }
  }

  // ═══ 13. REFERENCE DOCUMENTS — active entries only (deleted ones excluded) ═══
  {
    ensureContentPage();
    ensureSpace(160);
    sectionHeading("13", "Reference Documents");
    y += TABLE_HEAD_GAP;
    const rowsData = rfetActiveReferenceDocs(state).map((docText, i) => ({
      cells: [String(i + 1), docText],
      fill: "#FFFFFF",
      textDark: true,
    }));
    drawDataTable(
      ["Sl.No.", "Reference Document"],
      [USABLE_W * 0.12, USABLE_W * 0.88],
      rowsData,
      { align: ["center", "left"] },
    );
  }

  // ═══ 14. PERSONNEL QUALIFICATION AND CERTIFICATION ═══
  // Every row is a plain editable entry on a WHITE background — no coloured
  // fill, no highlighted prefill block anywhere.
  {
    ensureContentPage();
    ensureSpace(160);
    sectionHeading("14", "Personnel Qualification and Certification");
    y += TABLE_HEAD_GAP;
    const rowsData = state.personnel.map((p, i) => ({
      cells: [String(i + 1), p.name, p.position, p.qualification],
      fill: "#FFFFFF",
      textDark: true,
    }));
    drawDataTable(
      ["Sl.No.", "Name", "Position", "Qualification"],
      [USABLE_W * 0.10, USABLE_W * 0.26, USABLE_W * 0.28, USABLE_W * 0.36],
      rowsData,
      { align: ["center", "left", "left", "left"] },
    );
  }

  // ═══ 15. CERTIFICATES — separate sections, TWO certificates per PDF page
  // (the Vessel certificate layout): each type keeps its own sub-heading and
  // continuous numbering; every slot prints its heading — and caption, when
  // entered — above a bordered, centred image (aspect ratio preserved,
  // portrait and landscape alike). An odd last certificate occupies the upper
  // slot at the SAME size as every other slot.
  {
    const certTypes: Array<{ tocNum: string; sub: string; photos: typeof report.photos }> = [
      { tocNum: "15.1", sub: "ASNT NDT – RFET Level-3 Certificate", photos: photosIn("CERT_RFET_L3") },
      { tocNum: "15.2", sub: "RFET Level-2 Certificates", photos: photosIn("CERT_RFET_L2") },
      { tocNum: "15.3", sub: "RFET Instrument Calibration Certificate", photos: photosIn("CERT_RFET_INSTRUMENT") },
    ];
    const flow = certTypes.flatMap((t) => t.photos.map((photo) => ({ photo, type: t })));
    if (flow.length > 0) {
      const pendingSubs = new Map(certTypes.map((t) => [t.tocNum, true]));
      const CERT_SUBHEAD_H = FONT_SIZE_SUB + 10; // reserved sub-heading band
      const SLOT_GAP = 16;
      let certSeq = 0;
      let sectionTocDone = false;
      const renderCertSlot = async (
        item: (typeof flow)[number],
        slotTop: number,
        slotH: number,
      ): Promise<void> => {
        const type = item.type;
        let yy = slotTop;
        if (pendingSubs.get(type.tocNum) === true) {
          pendingSubs.set(type.tocNum, false);
          doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
          doc.text(`${type.tocNum} ${type.sub}`, MARGIN, yy, { width: USABLE_W, lineBreak: false });
          recordToc(type.tocNum, type.sub, true);
          doc.fillColor("#000");
          yy += CERT_SUBHEAD_H;
        }
        certSeq += 1;
        const capText = (item.photo.caption ?? "").trim();
        const certHead = capText ? `Certificate ${certSeq} – ${capText}` : `Certificate ${certSeq}`;
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text(certHead, MARGIN, yy, { width: USABLE_W, align: "center", lineBreak: false });
        doc.fillColor("#000");
        const imgY = yy + FONT_SIZE_BODY + 8;
        const imgH = Math.max(60, slotTop + slotH - imgY - 8);
        doc.rect(MARGIN, imgY, USABLE_W, imgH).stroke("#ddd");
        const buf = await loadPhoto(item.photo.id);
        if (buf) {
          try {
            const dims = imageSize(buf, doc);
            if (dims.w > 0 && dims.h > 0) {
              const fit = fitInside(dims.w, dims.h, USABLE_W - 12, imgH - 12);
              doc.image(buf, MARGIN + (USABLE_W - fit.w) / 2, imgY + (imgH - fit.h) / 2, {
                width: fit.w, height: fit.h,
              });
            } else {
              doc.image(buf, MARGIN, imgY, { fit: [USABLE_W, imgH], align: "center", valign: "center" });
            }
          } catch { /* skip unreadable image */ }
        }
      };
      let idx = 0;
      while (idx < flow.length) {
        addRfetPage();
        if (!sectionTocDone) {
          sectionTocDone = true;
          recordToc("15", "Certificates", false);
        }
        const pageTop = y;
        const slotH = Math.floor((CONTENT_BOTTOM - pageTop - SLOT_GAP) / 2);
        await renderCertSlot(flow[idx], pageTop + 2, slotH - 2);
        if (idx + 1 < flow.length) {
          await renderCertSlot(
            flow[idx + 1],
            pageTop + slotH + SLOT_GAP,
            CONTENT_BOTTOM - (pageTop + slotH + SLOT_GAP),
          );
        }
        // (footer drawn by addRfetPage at page creation — no duplicate here)
        idx += 2;
        y = CONTENT_BOTTOM + 40;
      }
    }
  }

  onPageCount(pageNo);
  doc.end();
}
