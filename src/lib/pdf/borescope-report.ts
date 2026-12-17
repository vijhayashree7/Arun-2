// ─── Borescope Inspection Report PDF generator ───
// ELEVENTH main report module. Follows the SAME design standards as the
// Vessel / Tank / Piping / Hardness family: identical font family (Carlito /
// Calibri metrics), heading hierarchy, light-blue table headers, borders,
// margins, the shared page header (ArunTech logo | company name + report
// title | client logo) on EVERY page and the "Page N" footer.
//
// Layout (the client's Borescope reference document, rendered in the
// application's standard cover style):
//   Page 1        — cover: header band, the information table (Report No.,
//                   Date, Client, Location, Plant, Equipment No., Equipment
//                   Description) and the Prepared By / Reviewed By /
//                   Approved By sign-off table (Name / Designation /
//                   Signature scan / Date).
//   Page 2+       — TABLE OF CONTENTS, generated automatically: every main
//                   section and every tube subsection (6.1 … 6.N) with dotted
//                   leaders and the EXACT page number (two-pass generation —
//                   the reservation converges so numbers never drift when
//                   tube entries are added or removed). No manual typing.
//   Body          — 1 Result and Conclusion (rich text) · 2 Observation
//                   (rich text) · 3 Tube Details (FIXED labels + editable
//                   values) · 4 Inspection Instrument Used (FIXED labels +
//                   editable values) · 5 Photographs – Tube Layout (aspect-
//                   fitted) · 6 Borescope Report (one subsection per tube,
//                   the family's 6-per-page 2×3 image grid with automatic
//                   "Figure N" captions).
import PDFDocument from "pdfkit";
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
  findServiceLogo,
  imageSize,
  fitInside,
  parseRt1,
  sanitizeRt1Segs,
  drawRichBlock,
  drawPhotoCell,
  type PdfRtSeg,
} from "./pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  FRONT_LOGO_BOX_PORTRAIT,
  fmtReportDateDMY,
} from "@/lib/report-frontpage";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "@/lib/reviewed-by";
// The SHARED layout definition — every page, table, grid and slot
// measurement comes from borescope-layout.ts (the same source the Word
// generator reads), so the two exports are the same document.
import {
  PAGE,
  HEADER,
  FONTS,
  HEADING,
  TABLE,
  COVER,
  TUBE_LAYOUT,
  PHOTO_GRID,
  TOC,
  photoGridGeometry,
  fitBox,
} from "@/lib/borescope-layout";
import {
  normalizeBorescopeFormState,
  borescopeTubeTitle,
  BORESCOPE_TUBE_DETAIL_FIELDS,
  BORESCOPE_INSTRUMENT_FIELDS,
  type BorescopeFormState,
} from "@/lib/borescope-form";

type Doc = PDFDocument.PDFDocument;

const PAGE_W = PAGE.w;
const PAGE_H = PAGE.h;
const CONTENT_BOTTOM = PAGE.contentBottom;
const USABLE_W = PAGE_W - 2 * MARGIN;

const FONT_SIZE_MAIN = FONTS.main;
const FONT_SIZE_SUB = FONTS.sub;
const FONT_SIZE_BODY = FONTS.body;
const FONT_SIZE_TABLE = FONTS.table;
const lineH = FONTS.cellLineH;
const cellPad = TABLE.cellPad;

const TABLE_BORDER = TABLE.border;
const LIGHT_BLUE_FILL = TABLE.headerFill;
const CONTENT_TEXT = "#2b2b2b";

// Above the "Page N" footer (the family's pageMaxY).
const PAGE_MAX_Y = PAGE_H - 62;

const BORESCOPE_REPORT_TITLE = "BORESCOPE INSPECTION REPORT";

interface BorescopeTocEntry {
  num: string;      // "1", "6.1", ...
  title: string;
  page: number;     // absolute page number where the heading is drawn
  level: 1 | 2;     // 1 = main section, 2 = tube subsection
}

function registerFonts(doc: Doc) {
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

// ═══ Entry point — two-pass generation (exact ToC page numbers) ═══
// Pass 1 renders the whole report into a discard sink with N ToC pages
// reserved and records the exact page number of every section heading along
// the way. The reservation N is converged against a layout simulation of the
// collected entries (the ToC legitimately spans several pages with 52 tube
// subsections). Pass 2 re-renders with the collected entries written onto the
// reserved pages — the body layout is identical in both passes, so the
// recorded page numbers are exact.
export async function generateBorescopeReportPdf(
  writable: import("stream").Writable,
  reportId: string,
): Promise<void> {
  const collected: BorescopeTocEntry[] = [];
  let tocPages = 1;
  let finalEntries: BorescopeTocEntry[] = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    collected.length = 0;
    const stats: { tocPagesNeeded?: number } = {};
    {
      const sink = new PassThrough();
      sink.resume();
      await new Promise<void>((resolve, reject) => {
        sink.on("finish", () => resolve());
        sink.on("error", reject);
        renderBorescopeReportPdf(sink, reportId, null, collected, tocPages, stats).catch(reject);
      });
    }
    finalEntries = collected.slice();
    const needed = Math.max(1, stats.tocPagesNeeded ?? 1);
    if (needed === tocPages) break;
    tocPages = needed;
  }
  await renderBorescopeReportPdf(writable, reportId, finalEntries, [], tocPages, undefined);
}

async function renderBorescopeReportPdf(
  out: import("stream").Writable,
  reportId: string,
  tocData: BorescopeTocEntry[] | null,
  collected: BorescopeTocEntry[],
  reservedTocPages: number,
  stats?: { tocPagesNeeded?: number },
): Promise<void> {
  const report = await db.borescopeInspection.findUnique({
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
  if (!report) throw new Error(`Borescope report not found: ${reportId}`);

  const state: BorescopeFormState = normalizeBorescopeFormState(safeParse(report.formState));

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: MARGIN, info: {
    Title: `${report.reportNumber} — Borescope Inspection Report`,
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
  const PAGE_HEADER_GAP_BELOW = 6;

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

  // ── THE shared page header — the SAME arrangement as VBT / ECT /
  //    Piping / Vessel / Tank / Hardness, on page 1 AND every following
  //    page: [ArunTech logo | company name (blue) / BORESCOPE INSPECTION
  //    REPORT | client logo]. Every page draws THIS one function.
  const drawPageHeader = (topY: number): number => {
    const hPad = 5;
    const centerX = MARGIN + logoW + hPad;
    const centerW = USABLE_W - 2 * (logoW + hPad);
    doc.font(FONT_BOLD).fontSize(REPORT_COMPANY_FONT_PT).fillColor(REPORT_COMPANY_BLUE);
    doc.text(REPORT_COMPANY_NAME, centerX, topY + HEADER.companyTextTop, { width: centerW, align: "center" });
    doc.fillColor("#000");
    doc.font(FONT_BOLD).fontSize(REPORT_TITLE_FONT_PT).fillColor("#000");
    doc.text(BORESCOPE_REPORT_TITLE, centerX, topY + HEADER.titleTextTop, { width: centerW, align: "center" });
    doc.fillColor("#000");
    drawLogoInBox(serviceLogoPath, MARGIN, topY, logoW, logoH, "ARUNTECH\nLogo");
    const clientShort = report.client.name.length > 28
      ? report.client.name.slice(0, 28)
      : report.client.name;
    drawLogoInBox(clientLogoPath, PAGE_W - MARGIN - logoW, topY, logoW, logoH, `${clientShort}\nClient Logo`);
    const below = topY + logoH + PAGE_HEADER_GAP_BELOW;
    return below + 8;
  };

  function drawPageFooter(doc: Doc, pageNo: number): void {
    const pg: any = doc.page as any;
    const margins = pg.margin ?? pg.margins;
    const prevBottom = margins.bottom;
    margins.bottom = 14;
    doc.font(FONT_REGULAR).fontSize(PAGE.footerFontSize).fillColor("#333");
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

  // ── PAGE 1 — the cover ──
  const HEADER_CONTENT_TOP = HEADER.contentTop;
  let pageNo = 1;
  let y = drawPageHeader(MARGIN);
  drawPageFooter(doc, pageNo);

  const addBorescopePage = (): number => {
    doc.addPage();
    pageNo += 1;
    y = drawPageHeader(MARGIN); // same standard header on EVERY page
    drawPageFooter(doc, pageNo); // ...and the "Page N" footer on EVERY page
    return y;
  };

  // ── TOC registration (fills `collected` during both passes) ──
  const recordToc = (num: string, title: string, level: 1 | 2) => {
    const existing = collected.find((e) => e.num === num);
    if (existing) existing.page = pageNo;
    else collected.push({ num, title, page: pageNo, level });
  };

  const sectionHeading = (num: string, title: string): void => {
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
    doc.text(`${num}. ${title}`, MARGIN, y, { width: USABLE_W, lineBreak: false });
    y += HEADING.advance;
    doc.fillColor("#000");
    recordToc(num, title, 1);
  };
  // Tube subsection heading — 12 pt bold so the 52 subsections read as
  // children of "6. Borescope Report" (the reference's own numbering).
  const tubeSubHeading = (num: string, title: string): void => {
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
    doc.text(`${num}  ${title}`, MARGIN, y, { width: USABLE_W, lineBreak: false });
    y += FONT_SIZE_BODY + 8;
    doc.fillColor("#000");
    recordToc(num, title, 2);
  };
  const ensureSpace = (minSpace: number): void => {
    if (y + minSpace > CONTENT_BOTTOM) {
      addBorescopePage();
    }
  };

  // Fixed-format two-column table: FIXED label cell (light blue) + value
  // cell — the family's standard label/value table (Sections 3 and 4).
  const drawTwoColTable = (rows: Array<[string, string]>, labelW: number): void => {
    const valueW = USABLE_W - labelW;
    for (const [label, value] of rows) {
      const labelLines = wrapCell(doc, label, labelW - 2 * cellPad, FONT_BOLD, FONT_SIZE_TABLE);
      const valueLines = wrapCell(doc, value, valueW - 2 * cellPad, FONT_REGULAR, FONT_SIZE_TABLE);
      const rowH = Math.max(TABLE.minRowH, Math.max(labelLines.length, valueLines.length) * lineH + 2 * cellPad);
      if (y + rowH > CONTENT_BOTTOM) { addBorescopePage(); }
      doc.rect(MARGIN, y, labelW, rowH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
      doc.rect(MARGIN + labelW, y, valueW, rowH).stroke(TABLE_BORDER);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      let ly = y + (rowH - labelLines.length * lineH) / 2 + 1;
      for (const ln of labelLines) {
        doc.text(ln, MARGIN + cellPad, ly, { width: labelW - 2 * cellPad, lineBreak: false });
        ly += lineH;
      }
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      ly = y + (rowH - valueLines.length * lineH) / 2 + 1;
      for (const ln of valueLines) {
        doc.text(ln, MARGIN + labelW + cellPad, ly, { width: valueW - 2 * cellPad, align: "left", lineBreak: false });
        ly += lineH;
      }
      doc.fillColor("#000");
      y += rowH;
    }
    y += 14;
  };

  // Rich text — the family's rich-text body (RT1 segments preserved,
  // justified like the family's Purpose / Results blocks).
  const drawRichText = (value: string): void => {
    const plain = (value ?? "").trim();
    if (!plain) return;
    const segs: PdfRtSeg[] | null = parseRt1(value);
    const rich = segs && segs.length > 0 ? sanitizeRt1Segs(segs) : null;
    if (rich) {
      const res = drawRichBlock(doc, MARGIN, y, USABLE_W, rich, FONT_SIZE_BODY, {
        lineH: lineH + 1,
        maxY: CONTENT_BOTTOM,
        onPageBreak: () => addBorescopePage(),
        justify: true,
      });
      y = res.y + 14;
    } else {
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      for (const para of plain.split(/\n+/)) {
        const h = doc.heightOfString(para, { width: USABLE_W });
        if (y + h > CONTENT_BOTTOM) { addBorescopePage(); }
        doc.text(para, MARGIN, y, { width: USABLE_W, align: "justify" });
        y += h + 8;
      }
      doc.fillColor("#000");
      y += 10;
    }
  };

  // ═══ COVER — information table + sign-off (all values from the form) ═══
  {
    y += COVER.titleGap - 10;
    const labelW = COVER.labelW;
    const valueW = USABLE_W - labelW;
    const dash = (v: string | null | undefined) =>
      (v ?? "").trim() ? String(v).trim() : "—";
    const infoRows: Array<[string, string]> = [
      ["Report No.", dash(report.reportNumber)],
      ["Date", fmtReportDateDMY(report.inspectionDate)],
      ["Client", dash(report.client.name)],
      ["Location", dash(report.plant?.location ?? report.location)],
      ["Plant Name", dash(report.plant?.name)],
      ["Equipment No.", dash(state.tubeDetails.equipmentNo)],
      ["Equipment Description", dash(state.tubeDetails.equipmentDescription)],
    ];
    for (const [label, value] of infoRows) {
      const labelLines = wrapCell(doc, label, labelW - 2 * cellPad, FONT_BOLD, FONT_SIZE_TABLE);
      const valueLines = wrapCell(doc, value, valueW - 2 * cellPad, FONT_REGULAR, FONT_SIZE_TABLE);
      const rowH = Math.max(COVER.rowH, Math.max(labelLines.length, valueLines.length) * lineH + 2 * cellPad);
      doc.rect(MARGIN, y, labelW, rowH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
      doc.rect(MARGIN + labelW, y, valueW, rowH).stroke(TABLE_BORDER);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      let ly = y + (rowH - labelLines.length * lineH) / 2 + 1;
      for (const ln of labelLines) {
        doc.text(ln, MARGIN + cellPad, ly, { width: labelW - 2 * cellPad, lineBreak: false });
        ly += lineH;
      }
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      ly = y + (rowH - valueLines.length * lineH) / 2 + 1;
      for (const ln of valueLines) {
        doc.text(ln, MARGIN + labelW + cellPad, ly, { width: valueW - 2 * cellPad, align: "left", lineBreak: false });
        ly += lineH;
      }
      doc.fillColor("#000");
      y += rowH;
    }

    // ── Sign-off table — Prepared By / Reviewed By / Approved By with the
    //    Name / Designation / Signature / Date rows (the reference's own
    //    sign-off). Names default to the inspection record when the form
    //    left them blank; the Reviewed By fallback is the company-fixed
    //    standard (src/lib/reviewed-by.ts) — the same default the other
    //    front-page modules use.
    y += 22;
    const colW = USABLE_W / 3;
    const so = state.signOff;
    const signRows: Array<{ label: string; name: string; designation: string; date: string; signCategory: string }> = [
      {
        label: "Prepared By",
        name: so.prepared.name.trim() || report.inspectorName || "—",
        designation: so.prepared.designation,
        date: so.prepared.date,
        signCategory: "SIGN_PREPARED",
      },
      {
        label: "Reviewed By",
        name: so.reviewed.name.trim() || REVIEWED_BY_NAME,
        designation: so.reviewed.designation.trim() || REVIEWED_BY_DESIGNATION,
        date: so.reviewed.date,
        signCategory: "SIGN_REVIEWED",
      },
      {
        label: "Approved By",
        name: so.approved.name.trim() || report.approvedBy?.name || "—",
        designation: so.approved.designation,
        date: so.approved.date,
        signCategory: "SIGN_APPROVED",
      },
    ];
    const sigScan = async (category: string): Promise<Buffer | null> => {
      const rec = photosIn(category)[0];
      if (!rec) return null;
      return loadPhoto(rec.id);
    };
    const scans = await Promise.all(signRows.map((r) => sigScan(r.signCategory)));

    const drawSignRow = (cells: Array<{ lines: string[]; font: string; align?: "left" | "center" }>, rowH: number): void => {
      let x = MARGIN;
      for (const cell of cells) {
        doc.rect(x, y, colW, rowH).stroke(TABLE_BORDER);
        doc.font(cell.font).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        let ly = y + (rowH - cell.lines.length * lineH) / 2 + 1;
        for (const ln of cell.lines) {
          doc.text(ln, x + cellPad, ly, {
            width: colW - 2 * cellPad,
            align: cell.align ?? "left",
            lineBreak: false,
          });
          ly += lineH;
        }
        doc.fillColor("#000");
        x += colW;
      }
      y += rowH;
    };

    // Header row: the three role labels (light blue, centred, bold).
    drawSignRow(signRows.map((r) => ({ lines: [r.label], font: FONT_BOLD, align: "center" as const })), COVER.signColHeaderH);
    // Name row.
    drawSignRow(signRows.map((r) => ({ lines: wrapCell(doc, r.name, colW - 2 * cellPad, FONT_BOLD, FONT_SIZE_TABLE), font: FONT_BOLD })), COVER.signRowH);
    // Designation row.
    drawSignRow(signRows.map((r) => ({ lines: wrapCell(doc, r.designation || "—", colW - 2 * cellPad, FONT_REGULAR, FONT_SIZE_TABLE), font: FONT_REGULAR })), COVER.signRowH);
    // Signature row — the uploaded scans drawn inside their cells.
    {
      const rowH = COVER.signatureRowH;
      let x = MARGIN;
      for (let i = 0; i < 3; i++) {
        doc.rect(x, y, colW, rowH).stroke(TABLE_BORDER);
        const buf = scans[i];
        if (buf) {
          try {
            const dims = imageSize(buf, doc);
            if (dims.w > 0 && dims.h > 0) {
              const fit = fitInside(dims.w, dims.h, colW - 10, rowH - 8);
              doc.image(buf, x + (colW - fit.w) / 2, y + (rowH - fit.h) / 2, { width: fit.w, height: fit.h });
            }
          } catch { /* skip unreadable scan */ }
        }
        x += colW;
      }
      y += rowH;
    }
    // Date row.
    drawSignRow(signRows.map((r) => ({ lines: [r.date.trim() || "—"], font: FONT_REGULAR, align: "center" as const })), COVER.signRowH);
  }

  // ═══ PAGE 2+ — TABLE OF CONTENTS (generated automatically) ═══
  const tocRowMetrics = (e: BorescopeTocEntry) => {
    const entryPt = e.level === 1 ? TOC.mainPt : TOC.subPt;
    doc.font(e.level === 1 ? FONT_BOLD : FONT_REGULAR).fontSize(entryPt);
    const pageStr = String(e.page);
    const pageStrW = doc.widthOfString(pageStr);
    const indent = e.level === 1 ? 0 : 18;
    const label = e.level === 1 ? `${e.num}. ${e.title}` : `${e.num}  ${e.title}`;
    const maxLabelW = Math.max(60, PAGE_W - 2 * MARGIN - indent - pageStrW - 30);
    const words = label.split(/\s+/);
    const lines: string[] = [];
    let cur = "";
    for (const w of words) {
      const t = cur ? `${cur} ${w}` : w;
      if (!cur || doc.widthOfString(t) <= maxLabelW) cur = t;
      else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    const lineHt = entryPt * TOC.lineFactor;
    const rowH = Math.max(e.level === 1 ? TOC.mainRowMinH : TOC.subRowMinH, lines.length * lineHt + 6);
    return { entryPt, pageStr, pageStrW, indent, lines, lineH: lineHt, rowH };
  };
  // Count the pages the real entry list occupies with the drawn layout
  // (runs at the END of pass 1 so the caller can re-reserve exactly this
  // many ToC pages and re-render — numbers never drift).
  const simulateTocPages = (): number => {
    if (!collected.length) return 1;
    let sy = HEADER_CONTENT_TOP + TOC.firstRowGap;
    let pages = 1;
    let first = true;
    for (const e of collected) {
      const m = tocRowMetrics(e);
      if (m && e.level === 1 && !first) sy += TOC.groupGap;
      first = false;
      if (sy + m.rowH > PAGE_MAX_Y) {
        pages += 1;
        sy = HEADER_CONTENT_TOP + TOC.contTopPad;
      }
      sy += m.rowH;
    }
    return pages;
  };

  addBorescopePage(); // the ToC never shares its page with the cover
  {
    let ty = y + 14;
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_MAIN).fillColor("#000");
    doc.text("TABLE OF CONTENTS", MARGIN, ty, { width: USABLE_W });
    ty += 30;
    doc.moveTo(MARGIN, ty - 10).lineTo(PAGE_W - MARGIN, ty - 10).stroke(TABLE_BORDER);
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
    doc.text("Page", PAGE_W - MARGIN - 40, ty, { width: 40, align: "right", lineBreak: false });
    doc.fillColor("#000");
    ty += 16;
    if (tocData && tocData.length > 0) {
      let first = true;
      for (const e of tocData) {
        const m = tocRowMetrics(e);
        if (e.level === 1 && !first) ty += TOC.groupGap;
        first = false;
        // NATURAL PAGINATION: when the next row no longer fits, continue
        // on a fresh page — rows are never compressed, entries never cut.
        if (ty + m.rowH > PAGE_MAX_Y) ty = addBorescopePage() + TOC.contTopPad;
        const labelX = MARGIN + m.indent;
        doc.font(e.level === 1 ? FONT_BOLD : FONT_REGULAR).fontSize(m.entryPt).fillColor("#000");
        // Draw each wrapped line explicitly (no pdfkit LineWrapper → no
        // phantom page breaks); the dotted leader and the right-aligned
        // page number sit on the LAST line of the entry.
        m.lines.forEach((line, li) => {
          const ly = ty + li * m.lineH;
          doc.text(line, labelX, ly, { lineBreak: false });
          if (li === m.lines.length - 1) {
            const lastW = doc.widthOfString(line);
            const dotY = ly + (e.level === 1 ? 1 : 0);
            const dotStart = labelX + lastW + 6;
            const dotEnd = PAGE_W - MARGIN - m.pageStrW - 6;
            if (dotEnd > dotStart + 8) {
              doc.font(FONT_REGULAR).fontSize(TOC.subPt).fillColor("#9ca3af");
              const dot = " .";
              const dotW = doc.widthOfString(dot);
              for (let dx = dotStart; dx + dotW < dotEnd; dx += dotW) {
                doc.text(dot, dx, dotY, { lineBreak: false });
              }
              doc.fillColor("#000");
              doc.font(e.level === 1 ? FONT_BOLD : FONT_REGULAR).fontSize(m.entryPt).fillColor("#000");
            }
            doc.text(m.pageStr, PAGE_W - MARGIN - m.pageStrW, ly, { lineBreak: false });
          }
        });
        ty += m.rowH;
      }
      doc.fillColor("#000");
    } else {
      // Pass 1 — the ToC pages are RESERVED: the heading page plus any
      // extra pages the converged reservation demands. Body page numbers
      // stay exact because the reservation equals the drawn layout.
      doc.fillColor("#000");
      for (let p = 1; p < reservedTocPages; p++) addBorescopePage();
    }
  }

  // The report body always starts on a fresh page after the Table of Contents.
  y = addBorescopePage();

  // Sections are numbered dynamically: a rich-text section the user has
  // cleared/deleted (Result and Conclusion, Observation) is skipped
  // entirely — heading, body AND ToC entry — and the numbering closes up
  // instead of leaving a gap (deleted content stays deleted).
  let secNo = 0;
  const nextSectionNo = (): string => String(++secNo);

  // ═══ 1. RESULT AND CONCLUSION ═══
  if (state.resultConclusion.trim()) {
    sectionHeading(nextSectionNo(), "Result and Conclusion");
    drawRichText(state.resultConclusion);
    y += 6;
  }

  // ═══ 2. OBSERVATION ═══
  if (state.observation.trim()) {
    sectionHeading(nextSectionNo(), "Observation");
    drawRichText(state.observation);
    y += 6;
  }

  // ═══ 3. TUBE DETAILS — FIXED labels + editable values ═══
  {
    ensureSpace(220);
    sectionHeading(nextSectionNo(), "Tube Details");
    y += HEADING.tableGap;
    const labelW = 200;
    drawTwoColTable(
      BORESCOPE_TUBE_DETAIL_FIELDS.map((f) => [f.label, state.tubeDetails[f.key] ?? ""]),
      labelW,
    );
  }

  // ═══ 4. INSPECTION INSTRUMENT USED — FIXED labels + editable values ═══
  {
    ensureSpace(180);
    sectionHeading(nextSectionNo(), "Inspection Instrument Used");
    y += HEADING.tableGap;
    drawTwoColTable(
      BORESCOPE_INSTRUMENT_FIELDS.map((f) => [f.label, state.instrument[f.key] ?? ""]),
      200,
    );
  }

  // ═══ 5. PHOTOGRAPHS – TUBE LAYOUT ═══
  // The tube layout photograph, aspect-preserved, fitted neatly inside the
  // page (never stretched or distorted). A fresh page is taken when the
  // remaining space cannot hold the minimum image height.
  {
    const layoutRec = report.photos.find(
      (p) => p.category === "TUBE_LAYOUT" && (state.tubeLayoutPhotoId ? p.id === state.tubeLayoutPhotoId : true),
    ) ?? photosIn("TUBE_LAYOUT")[0];
    sectionHeading(nextSectionNo(), "Photographs – Tube Layout");
    const buf = layoutRec ? await loadPhoto(layoutRec.id) : null;
    if (!buf) {
      doc.font(FONT_ITALIC).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.text("No tube layout photograph uploaded yet.", MARGIN, y + 4, { width: USABLE_W, lineBreak: false });
      doc.fillColor("#000");
      y += 30;
    } else {
      let availH = CONTENT_BOTTOM - y - 8;
      if (availH < TUBE_LAYOUT.minImageH) {
        y = addBorescopePage();
        availH = CONTENT_BOTTOM - HEADER_CONTENT_TOP - 8;
      }
      const dims = imageSize(buf, doc);
      const fit = dims.w > 0 && dims.h > 0
        ? fitBox(dims.w, dims.h, USABLE_W - 8, availH)
        : { w: USABLE_W - 8, h: availH * 0.6 };
      const imgY = y + 4;
      doc.rect(MARGIN, imgY, USABLE_W, fit.h + 8).stroke(TUBE_LAYOUT.border);
      doc.image(buf, MARGIN + (USABLE_W - fit.w) / 2, imgY + 4, { width: fit.w, height: fit.h });
      y = imgY + fit.h + 8 + 14;
    }
  }

  // ═══ 6. BORESCOPE REPORT — one tube photograph per page (large) ═══
  // Each tube's inspection photographs are printed ONE PER PAGE — large,
  // centred, aspect ratio preserved (fit — never stretched or cropped), with
  // the tube subsection heading ("6.N Row N – Xth Tube") and a continuous
  // "Figure N" caption identifying each photograph. Follows the Vessel DPT
  // image-presentation standard (one photograph per page, generous margins,
  // the photo fills the available page area). Tubes with no photo keep a
  // one-line subsection heading.
  let figNo = 0; // continuous automatic figure numbering across §6 + §7
  {
    sectionHeading(nextSectionNo(), "Borescope Report");
    let firstPhoto = true;
    for (let t = 0; t < state.tubes.length; t++) {
      const tube = state.tubes[t];
      const num = `${secNo}.${t + 1}`;
      const title = borescopeTubeTitle(tube);
      const photoRecs = tube.photos
        .map((id) => report.photos.find((p) => p.id === id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p));
      if (photoRecs.length === 0) {
        ensureSpace(FONT_SIZE_BODY + 8 + 30);
        tubeSubHeading(num, title);
        doc.font(FONT_ITALIC).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
        doc.text("No photographs uploaded yet.", MARGIN, y + 2, { width: USABLE_W, lineBreak: false });
        doc.fillColor("#000");
        y += 30;
        continue;
      }
      for (let pi = 0; pi < photoRecs.length; pi++) {
        const photo = photoRecs[pi];
        // One photograph per page: the first may share the page the section
        // heading opened on (if a sizable image still fits); every later
        // photograph starts a fresh page.
        if (!firstPhoto || y + TUBE_LAYOUT.minImageH > CONTENT_BOTTOM) {
          y = addBorescopePage();
        }
        firstPhoto = false;
        tubeSubHeading(num, title);
        figNo += 1;
        // Figure caption above the photograph.
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text(`Figure ${figNo}`, MARGIN, y, { width: USABLE_W, lineBreak: false });
        y += FONT_SIZE_BODY + 6;
        const buf = await loadPhoto(photo.id);
        if (!buf) {
          doc.font(FONT_ITALIC).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
          doc.text("(image unavailable)", MARGIN, y + 2, { width: USABLE_W, lineBreak: false });
          doc.fillColor("#000");
          y += 30;
          continue;
        }
        // Large image: fill the available page area, centred, aspect-preserved.
        const availH = CONTENT_BOTTOM - y - 8;
        const dims = imageSize(buf, doc);
        const fit = dims.w > 0 && dims.h > 0
          ? fitBox(dims.w, dims.h, USABLE_W - 8, availH)
          : { w: USABLE_W - 8, h: availH * 0.6 };
        const imgY = y + 4;
        doc.rect(MARGIN, imgY, USABLE_W, fit.h + 8).stroke(TUBE_LAYOUT.border);
        doc.image(buf, MARGIN + (USABLE_W - fit.w) / 2, imgY + 4, { width: fit.w, height: fit.h });
        y = imgY + fit.h + 8 + 14;
      }
    }
  }

  // ═══ 7. INSPECTION PHOTOGRAPHS — general gallery (six per page, 2×3) ═══
  // The general inspection photograph pool (category PHOTO): SIX per A4
  // page, TWO per row, THREE rows, one consistent SMALLER cell size (the
  // reference sizing — not "slightly too large"), aspect ratio preserved
  // (fit — never stretched or cropped), equal gaps, combined border per
  // cell, automatic "Figure N" caption above each photograph (numbering
  // continues from §6). Fewer than six remaining photographs are laid out
  // neatly without empty boxes.
  {
    const galleryRecs = photosIn("PHOTO");
    if (galleryRecs.length > 0) {
      sectionHeading(nextSectionNo(), "Inspection Photographs");
      // Smaller than the legacy full-page grid: a fixed row height well below
      // the page-distributed maximum so the photographs read at the reference
      // size. Two columns, three rows per page → six photographs per page.
      const GAP_X = 14;
      const GAP_Y = 16;
      const CAPTION_H = PHOTO_GRID.captionStripH; // 36 — "Figure N" strip
      const ROW_H = 168;                           // smaller reference row height
      const cellW = Math.floor((USABLE_W - GAP_X) / 2);
      const photoBoxH = ROW_H - CAPTION_H;
      const galleryBufs: Array<Buffer | null> = await Promise.all(
        galleryRecs.map((p) => loadPhoto(p.id)),
      );
      const drawGalleryRow = (group: typeof galleryRecs, rowTop: number, firstIndex: number): void => {
        group.forEach((photo, g) => {
          const px = MARGIN + g * (cellW + GAP_X);
          figNo += 1;
          drawPhotoCell(
            doc,
            photo as unknown as Parameters<typeof drawPhotoCell>[1],
            px, rowTop, cellW, photoBoxH,
            FONT_REGULAR,
            galleryBufs[firstIndex + g],
            {
              figureNo: figNo,
              hideFilenameFallback: true,
              captionStripH: CAPTION_H,
              combinedBorder: true,
              centeredCaption: true,
            },
          );
        });
      };
      // Rows continue onto fresh pages; the last page holds whatever remains
      // (1–6 photographs) without empty placeholder boxes.
      let idx = 0;
      // Fill the current page first (rows that still fit here).
      let rowsLeft = Math.max(
        0,
        Math.floor((CONTENT_BOTTOM - y + GAP_Y) / (ROW_H + GAP_Y)),
      );
      while (idx < galleryRecs.length && rowsLeft >= 1) {
        const group = galleryRecs.slice(idx, idx + 2);
        drawGalleryRow(group, y, idx);
        idx += group.length;
        y += ROW_H + GAP_Y;
        rowsLeft -= 1;
      }
      while (idx < galleryRecs.length) {
        y = addBorescopePage();
        const rows = Math.min(3, Math.ceil((galleryRecs.length - idx) / 2));
        for (let r = 0; r < rows; r++) {
          const group = galleryRecs.slice(idx, idx + 2);
          if (group.length === 0) break;
          drawGalleryRow(group, y, idx);
          idx += group.length;
          y += ROW_H + GAP_Y;
        }
      }
      y += 8;
    }
  }

  // ═══ 8. ORIGINAL HOSE SCOPE DATA (migrated reports only) ═══
  // Reports consolidated from the former Hose Scope module carry their
  // original front-page fields + "Hose Inspection Details" row table here,
  // verbatim, so no saved data is lost. Rendered as a labelled legacy
  // appendix; absent on Borescope reports created from scratch.
  if (state.legacyHoseScope) {
    const lh = state.legacyHoseScope;
    sectionHeading(nextSectionNo(), "Original Hose Scope Data (migrated)");
    // Front-page fields as a two-column label/value table.
    const frontRows: Array<[string, string]> = [
      ["Equipment Description", lh.equipmentDescription],
      ["Equipment ID No.", lh.equipmentIdNo],
      ["Unit Name", lh.unitName],
      ["Service Medium", lh.serviceMedium],
      ["Hose Type", lh.hoseType],
      ["Hose Size", lh.hoseSize],
      ["Manufacturer", lh.manufacturer],
      ["Reference Standard", lh.referenceStandard],
    ].map(([l, v]) => [l, (v ?? "").trim() ? String(v).trim() : "—"]) as Array<[string, string]>;
    drawTwoColTable(frontRows, COVER.labelW);
    // Hose Inspection Details row table.
    if (lh.rows.length > 0) {
      ensureSpace(40);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text("Hose Inspection Details", MARGIN, y, { width: USABLE_W, lineBreak: false });
      y += FONT_SIZE_BODY + 8;
      const cols: Array<{ key: string; label: string; w: number }> = [
        { key: "tubeNo", label: "Tube No.", w: 60 },
        { key: "serialNo", label: "Serial No.", w: 80 },
        { key: "lengthM", label: "Length (m)", w: 70 },
        { key: "qty", label: "Qty", w: 45 },
        { key: "boreDiaMm", label: "Bore Dia (mm)", w: 80 },
        { key: "result", label: "Result", w: 90 },
        { key: "remarks", label: "Remarks", w: USABLE_W - 60 - 80 - 70 - 45 - 80 - 90 },
      ];
      const headerH = TABLE.minRowH;
      if (y + headerH > CONTENT_BOTTOM) { addBorescopePage(); }
      // header row
      let cx = MARGIN;
      for (const c of cols) {
        doc.rect(cx, y, c.w, headerH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        doc.text(c.label, cx + cellPad, y + (headerH - lineH) / 2 + 1, { width: c.w - 2 * cellPad, lineBreak: false });
        cx += c.w;
      }
      y += headerH;
      for (const r of lh.rows) {
        const valLines = cols.map((c) => {
          const v = String((r as Record<string, unknown>)[c.key] ?? "").trim() || "—";
          return wrapCell(doc, v, c.w - 2 * cellPad, FONT_REGULAR, FONT_SIZE_TABLE);
        });
        const rowH = Math.max(TABLE.minRowH, Math.max(...valLines.map((l) => l.length)) * lineH + 2 * cellPad);
        if (y + rowH > CONTENT_BOTTOM) { addBorescopePage(); }
        cx = MARGIN;
        for (let ci = 0; ci < cols.length; ci++) {
          const c = cols[ci];
          doc.rect(cx, y, c.w, rowH).stroke(TABLE_BORDER);
          doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
          let ly = y + (rowH - valLines[ci].length * lineH) / 2 + 1;
          for (const ln of valLines[ci]) {
            doc.text(ln, cx + cellPad, ly, { width: c.w - 2 * cellPad, align: "left", lineBreak: false });
            ly += lineH;
          }
          cx += c.w;
        }
        y += rowH;
      }
      y += 14;
    }
    if ((lh.tubeLayoutNote ?? "").trim() || (lh.photoNote ?? "").trim()) {
      ensureSpace(40);
      if ((lh.tubeLayoutNote ?? "").trim()) {
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text("Tube Layout Note:", MARGIN, y, { width: USABLE_W, lineBreak: false });
        y += FONT_SIZE_BODY + 4;
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
        doc.text(lh.tubeLayoutNote, MARGIN, y, { width: USABLE_W });
        y += FONT_SIZE_BODY + 10;
      }
      if ((lh.photoNote ?? "").trim()) {
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text("Photo Note:", MARGIN, y, { width: USABLE_W, lineBreak: false });
        y += FONT_SIZE_BODY + 4;
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
        doc.text(lh.photoNote, MARGIN, y, { width: USABLE_W });
        y += FONT_SIZE_BODY + 10;
      }
      doc.fillColor("#000");
    }
  }

  // Pass 1: report how many pages the drawn ToC entries will occupy so the
  // caller can re-reserve exactly that many (and re-render).
  if (stats) {
    stats.tocPagesNeeded = simulateTocPages();
  }

  // (Every page — including the last — already received its footer when the
  // page was created, so no end-of-report footer call is needed.)
  doc.end();
}
