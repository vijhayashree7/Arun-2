// ─── Hose Scope Inspection report PDF generator ───
// TWELFTH main report module. Follows the SAME design standards as the
// Piping / Vessel / Tank / VBT / ECT / Hardness family: identical font
// family and sizes, heading hierarchy, light-blue table headers, borders,
// margins, the shared page header (ArunTech logo LEFT — permanently fixed |
// company name + title | client logo RIGHT — auto from the existing
// client-logo mapping) and the "Page N" footer on every page.
//
// Report sequence (the standard ArunTech report workflow):
//   Page 1  — cover: report details (client / equipment / inspection
//             details), the front-page INSPECTION PHOTOGRAPH and the
//             Prepared By / Reviewed By / Approved By sign-off block at
//             the bottom.
//   Page 2+ — Hose Inspection Details table (unlimited user-added rows,
//             column headers repeat on continuation pages).
//   Page 3  — Tube Layout: exactly ONE image, fitted inside the margins
//             (aspect ratio preserved, never stretched).
//   Pages 4+— Inspection Photographs: the Piping / Vessel / Tank six-image
//             2×3 gallery — six photographs per A4 page, two per row,
//             automatic sequential "Figure N" captions, more than six
//             photographs continue onto further pages; nothing is drawn
//             when there are none (no blank pages).
import PDFDocument from "pdfkit";
import type PDFKit from "pdfkit";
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
  drawPhotoCell,
} from "./pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  FRONT_LOGO_BOX_PORTRAIT,
} from "@/lib/report-frontpage";
import {
  normalizeHoseScopeFormState,
  type HoseScopeFormState,
  type HoseScopeRow,
} from "@/lib/hosescope-form";

type Doc = PDFKit.PDFDocument;

const PAGE_W = 595.28; // A4 portrait — the whole family's page size
const PAGE_H = 841.89;
const USABLE_W = PAGE_W - 2 * MARGIN;
const CONTENT_BOTTOM = PAGE_H - MARGIN;

// Same greys / fills as the Piping / Vessel / Tank / Hardness family.
const TABLE_BORDER = "#d0d0d0";
const LIGHT_BLUE_FILL = "#f1f4f9";
const CONTENT_TEXT = "#2b2b2b";

const HOSE_SCOPE_REPORT_TITLE = "HOSE SCOPE INSPECTION REPORT";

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

/** Bordered table cell with wrapped, vertically centred text. */
function cell(
  doc: Doc, x: number, y: number, w: number, h: number, text: string,
  opts: { bold?: boolean; size?: number; align?: "left" | "center"; fill?: string; valign?: "top" } = {},
) {
  const size = opts.size ?? 9;
  if (opts.fill) doc.save().rect(x, y, w, h).fill(opts.fill).restore();
  doc.save().rect(x, y, w, h).lineWidth(0.75).stroke(TABLE_BORDER);
  doc.font(opts.bold ? FONT_BOLD : FONT_REGULAR).fontSize(size).fillColor(CONTENT_TEXT);
  const innerW = w - 8;
  const lines: string[] = [];
  for (const seg of String(text ?? "").split("\n")) {
    const words = seg.split(/\s+/).filter(Boolean);
    let cur = "";
    for (const word of words) {
      const attempt = cur ? `${cur} ${word}` : word;
      if (doc.widthOfString(attempt) <= innerW || !cur) cur = attempt;
      else { lines.push(cur); cur = word; }
    }
    lines.push(cur);
  }
  const lineH = size * 1.25;
  const textH = Math.max(lineH, lines.length * lineH);
  let ty = opts.valign === "top" ? y + 4 : y + Math.max(3, (h - textH) / 2);
  for (const line of lines) {
    doc.text(line, x + 4, ty, { width: innerW, align: opts.align ?? "center", lineBreak: false });
    ty += lineH;
  }
  doc.fillColor("#000");
}

/** Height a wrapped cell needs for its text (plus padding). */
function cellH(doc: Doc, text: string, w: number, size = 9, bold = false): number {
  doc.font(bold ? FONT_BOLD : FONT_REGULAR).fontSize(size);
  const innerW = w - 8;
  let lines = 1;
  for (const seg of String(text ?? "").split("\n")) {
    const words = seg.split(/\s+/).filter(Boolean);
    let cur = "";
    let segLines = 1;
    for (const word of words) {
      const attempt = cur ? `${cur} ${word}` : word;
      if (doc.widthOfString(attempt) <= innerW || !cur) cur = attempt;
      else { segLines += 1; cur = word; }
    }
    lines = Math.max(lines, segLines);
  }
  return Math.max(20, lines * size * 1.25 + 8);
}

// ═══ Entry point ═══
export async function generateHoseScopeReportPdf(
  writable: import("stream").Writable,
  reportId: string,
): Promise<void> {
  const report = await db.hoseScopeInspection.findUnique({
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
  if (!report) throw new Error(`Hose Scope report not found: ${reportId}`);

  const state: HoseScopeFormState = normalizeHoseScopeFormState(safeParse(report.formState));

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: MARGIN, bufferPages: true, autoFirstPage: false, info: {
    Title: `${report.reportNumber} — Hose Scope Inspection`,
    Author: REPORT_COMPANY_NAME,
  } });
  doc.pipe(writable);
  registerFonts(doc);
  doc.addPage();

  // ── Logos — uploaded logoPath first, then the normalized-name map.
  //    The ArunTech (service) logo is permanently fixed on the left; the
  //    client logo is populated automatically from the selected client via
  //    the existing client-logo mapping (or the client's own upload). ──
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

  // ── THE shared page header — the SAME arrangement as Piping / Vessel /
  //    Tank / Hardness, on page 1 AND every following page: [ArunTech logo
  //    (fixed) | company name (blue) / report title | client logo (auto)]. ──
  const drawPageHeader = (topY: number): number => {
    const hPad = 5;
    const centerX = MARGIN + logoW + hPad;
    const centerW = USABLE_W - 2 * (logoW + hPad);
    doc.font(FONT_BOLD).fontSize(REPORT_COMPANY_FONT_PT).fillColor(REPORT_COMPANY_BLUE);
    doc.text(REPORT_COMPANY_NAME, centerX, topY + 21, { width: centerW, align: "center" });
    doc.fillColor("#000");
    doc.font(FONT_BOLD).fontSize(REPORT_TITLE_FONT_PT).fillColor("#000");
    doc.text(HOSE_SCOPE_REPORT_TITLE, centerX, topY + 40, { width: centerW, align: "center" });
    doc.fillColor("#000");
    drawLogoInBox(serviceLogoPath, MARGIN, topY, logoW, logoH, "ARUNTECH\nLogo");
    const clientShort = report.client.name.length > 28
      ? report.client.name.slice(0, 28)
      : report.client.name;
    drawLogoInBox(clientLogoPath, PAGE_W - MARGIN - logoW, topY, logoW, logoH, `${clientShort}\nClient Logo`);
    const below = topY + logoH + PAGE_HEADER_GAP_BELOW;
    return below + 8;
  };

  const drawPageFooter = (pageNo: number): void => {
    // Footers are stamped in one pass over the buffered pages at the end of
    // generation (see below) — every page gets exactly one "Page N".
    void pageNo;
  };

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

  // ── PAGE 1 — cover: report details, inspection photograph, sign-off ──
  let pageNo = 1;
  let y = drawPageHeader(MARGIN);

  const addHoseScopePage = (): number => {
    doc.addPage();
    pageNo += 1;
    y = drawPageHeader(MARGIN); // same standard header on EVERY page
    return y;
  };

  const drawSectionHeading = (text: string, atY: number): number => {
    doc.font(FONT_BOLD).fontSize(14).fillColor("#000");
    doc.text(text, MARGIN, atY);
    doc.fillColor("#000");
    return atY + 14 + 8; // heading + the standard heading→table gap
  };

  // Report Details — bordered grid (label | value | label | value).
  const detailRows: Array<[string, string, string, string]> = [
    ["Report No.", report.reportNumber, "Date", fmtDMY(report.inspectionDate)],
    ["Client", report.client.name, "Plant / Location", [report.plant?.name, report.location].filter(Boolean).join(" · ") || report.plant?.location || report.location || ""],
    ["Inspector", report.inspectorName, "Unit Name", state.unitName],
    ["Equipment Description", state.equipmentDescription, "Equipment ID No.", state.equipmentIdNo],
    ["Service / Medium", state.serviceMedium, "Hose Type", state.hoseType],
    ["Hose Size", state.hoseSize, "Manufacturer", state.manufacturer],
    ["Reference Standard", state.referenceStandard, "", ""],
  ];
  const lblW = 110;
  const valW = (USABLE_W - 2 * lblW) / 2;
  for (const [l1, v1, l2, v2] of detailRows) {
    const h = Math.max(
      cellH(doc, v1, valW), cellH(doc, v2, valW),
      cellH(doc, l1, lblW, 9, true),
    );
    cell(doc, MARGIN, y, lblW, h, l1, { bold: true, fill: LIGHT_BLUE_FILL });
    cell(doc, MARGIN + lblW, y, valW, h, v1, { align: "left" });
    if (l2) {
      cell(doc, MARGIN + lblW + valW, y, lblW, h, l2, { bold: true, fill: LIGHT_BLUE_FILL });
      cell(doc, MARGIN + lblW + valW + lblW, y, valW, h, v2, { align: "left" });
    } else {
      cell(doc, MARGIN + lblW + valW, y, lblW + valW, h, "", { bold: true, fill: LIGHT_BLUE_FILL });
    }
    y += h;
  }

  // ── Front-page INSPECTION PHOTOGRAPH — the standard front-page slot.
  //    Fitted inside the available space above the sign-off (aspect ratio
  //    preserved, never stretched); nothing is drawn when no photograph
  //    was uploaded (no blank placeholder). ──
  const primary = photosIn("PRIMARY")[0] ?? null;

  // ── Cover SIGN-OFF — pinned to the bottom of the first page: the same
  //    Prepared By / Reviewed By / Approved By block structure as the other
  //    ArunTech reports (Name, Designation, Signature, Date per column;
  //    signature scans from the SIGN_* pools print inside the Signature
  //    row). The complete block always sits together on the cover page. ──
  const sigHeadH = 22;
  const sigRowH = 26;
  const sigRows = 4; // Name / Designation / Signature / Date
  const signOffH = sigHeadH + sigRowH * sigRows;
  const signTop = CONTENT_BOTTOM - signOffH;

  const primaryBuf = primary ? await loadPhoto(primary.id) : null;
  if (primary) {
    y = drawSectionHeading("Inspection Photograph", y + 6);
    const capH = 18;
    const areaTop = y;
    const areaH = Math.max(90, signTop - areaTop - 10);
    const areaW = Math.min(USABLE_W, areaH * 1.6); // keep a sensible frame
    const boxX = MARGIN + (USABLE_W - areaW) / 2;
    doc.save().rect(boxX, areaTop, areaW, areaH).lineWidth(0.75).stroke(TABLE_BORDER);
    if (primaryBuf) {
      const dims = imageSize(primaryBuf, doc);
      const fitted = fitInside(dims.w, dims.h, areaW - 10, areaH - 10);
      doc.image(primaryBuf, boxX + (areaW - fitted.w) / 2, areaTop + (areaH - fitted.h) / 2, {
        width: fitted.w, height: fitted.h,
      });
    }
    doc.font(FONT_ITALIC).fontSize(8.5).fillColor("#555");
    doc.text(primary.caption?.trim() ? primary.caption.trim() : "", MARGIN, areaTop + areaH + 3, {
      width: USABLE_W, align: "center", lineBreak: false,
    });
    doc.fillColor("#000");
  }

  // (Sign-off is drawn after the photo block so it can never overlap it —
  // the photo area was measured to end above signTop.)
  // The SAME sign-off block structure as the other ArunTech reports: a
  // bordered grid with a leading label column and three columns —
  // Prepared By / Reviewed By / Approved By — over Name / Designation /
  // Signature / Date rows; signature scans print inside their Signature
  // row (fitted, never stretched).
  const sigLblW = 62;
  const sigColW = (USABLE_W - sigLblW) / 3;
  const sigCols = ["Prepared By", "Reviewed By", "Approved By"];
  const sigData = [state.signPrepared, state.signReviewed, state.signApproved];
  const sigPhotos = [
    photosIn("SIGN_PREPARED")[0] ?? null,
    photosIn("SIGN_REVIEWED")[0] ?? null,
    photosIn("SIGN_APPROVED")[0] ?? null,
  ];
  const sigBufs: Array<Buffer | null> = [];
  for (const sp of sigPhotos) sigBufs.push(sp ? await loadPhoto(sp.id) : null);

  // Header row: empty label cell + the three headings.
  cell(doc, MARGIN, signTop, sigLblW, sigHeadH, "", { bold: true, fill: LIGHT_BLUE_FILL, size: 9.5 });
  for (let c = 0; c < 3; c++) {
    cell(doc, MARGIN + sigLblW + c * sigColW, signTop, sigColW, sigHeadH, sigCols[c], { bold: true, fill: LIGHT_BLUE_FILL, size: 9.5 });
  }
  const sigRowLabels = ["Name", "Designation", "Signature", "Date"];
  for (let r = 0; r < sigRows; r++) {
    const ry = signTop + sigHeadH + r * sigRowH;
    cell(doc, MARGIN, ry, sigLblW, sigRowH, sigRowLabels[r], { bold: true, fill: LIGHT_BLUE_FILL, size: 9 });
    for (let c = 0; c < 3; c++) {
      const d = sigData[c];
      const value = [d.name, d.designation, "", fmtDMY(d.date)][r];
      cell(doc, MARGIN + sigLblW + c * sigColW, ry, sigColW, sigRowH, value, {
        align: "left", size: 9,
      });
      if (r === 2 && sigBufs[c]) {
        const dims = imageSize(sigBufs[c]!, doc);
        const fitted = fitInside(dims.w, dims.h, sigColW - 12, sigRowH - 8);
        doc.image(sigBufs[c]!, MARGIN + sigLblW + c * sigColW + (sigColW - fitted.w) / 2, ry + (sigRowH - fitted.h) / 2, {
          width: fitted.w, height: fitted.h,
        });
      }
    }
  }

  // ── PAGE 2+ — HOSE INSPECTION DETAILS table (all saved rows; column
  //    headers repeat on continuation pages; numeric cells carry the fixed
  //    units in their column headings — "Length (m)", "Bore Dia (mm)" — so
  //    the number and unit always display neatly together). ──
  y = addHoseScopePage();
  y = drawSectionHeading("Hose Inspection Details", y);

  const cols: Array<{ key: keyof HoseScopeRow | "sl"; label: string; w: number }> = [
    { key: "sl", label: "Sl.No", w: 36 },
    { key: "tubeNo", label: "Tube No", w: 62 },
    { key: "serialNo", label: "Serial No", w: 82 },
    { key: "lengthM", label: "Length (m)", w: 72 },
    { key: "qty", label: "Qty", w: 46 },
    { key: "boreDiaMm", label: "Bore Dia (mm)", w: 82 },
    { key: "result", label: "Result", w: 78 },
    { key: "remarks", label: "Remarks", w: USABLE_W - 36 - 62 - 82 - 72 - 46 - 82 - 78 },
  ];
  const rows = state.rows;
  const rowH = (r: HoseScopeRow, idx: number): number => Math.max(
    22,
    ...cols.map((c) => c.key === "sl" ? 22 : cellH(doc, String(r[c.key] ?? ""), c.w, 9)),
    cellH(doc, String(idx + 1), 36, 9),
  );

  const drawTableHeader = (atY: number) => {
    let x = MARGIN;
    for (const c of cols) {
      cell(doc, x, atY, c.w, 24, c.label, { bold: true, fill: LIGHT_BLUE_FILL, size: 9 });
      x += c.w;
    }
    return atY + 24;
  };

  let cursor = drawTableHeader(y);
  for (let i = 0; i < rows.length; i++) {
    const h = rowH(rows[i], i);
    if (cursor + h > CONTENT_BOTTOM) {
      // Continuation page: the header repeats FIRST, so a header is never
      // separated from its data and rows are never cut off.
      y = addHoseScopePage();
      cursor = drawTableHeader(y);
    }
    let x = MARGIN;
    for (const c of cols) {
      const v = c.key === "sl" ? String(i + 1) : String(rows[i][c.key] ?? "");
      cell(doc, x, cursor, c.w, h, v, {
        align: c.key === "remarks" || c.key === "result" ? "left" : "center",
        size: 9,
      });
      x += c.w;
    }
    cursor += h;
  }
  // Empty state: the table always has at least one row from the form, but
  // guard anyway so the heading is never left alone on the page.
  if (rows.length === 0) {
    let x = MARGIN;
    for (const c of cols) {
      cell(doc, x, cursor, c.w, 22, "", { size: 9 });
      x += c.w;
    }
    cursor += 22;
  }

  // ── Tube Layout — exactly ONE image on its own page, fitted inside the
  //    page margins (aspect ratio preserved, never stretched or cropped),
  //    with the saved note beneath it. Nothing is drawn when no image was
  //    uploaded (no blank page). ──
  const layout = photosIn("TUBE_LAYOUT")[0] ?? null;
  if (layout) {
    y = addHoseScopePage();
    y = drawSectionHeading("Tube Layout", y);
    const layoutBuf = await loadPhoto(layout.id);
    const noteH = state.tubeLayoutNote.trim()
      ? cellH(doc, state.tubeLayoutNote.trim(), USABLE_W, 9) + 8
      : 0;
    const availH = CONTENT_BOTTOM - y - noteH - 6;
    if (layoutBuf) {
      const dims = imageSize(layoutBuf, doc);
      const fitted = fitInside(dims.w, dims.h, USABLE_W - 8, Math.max(120, availH));
      const ix = MARGIN + (USABLE_W - fitted.w) / 2;
      doc.save().rect(ix, y, fitted.w, fitted.h).lineWidth(0.75).stroke(TABLE_BORDER);
      doc.image(layoutBuf, ix, y, { width: fitted.w, height: fitted.h });
      doc.restore();
      y += fitted.h + 10;
    }
    if (state.tubeLayoutNote.trim()) {
      doc.font(FONT_ITALIC).fontSize(9).fillColor(CONTENT_TEXT);
      doc.text(state.tubeLayoutNote.trim(), MARGIN, y, { width: USABLE_W, align: "center" });
      doc.fillColor("#000");
    }
  }

  // ── Inspection Photographs — the Piping / Vessel / Tank six-image
  //    layout: EXACTLY six photographs per A4 page in a 2-column × 3-row
  //    grid (12 pt gaps), each inside ONE combined bordered cell with the
  //    standard caption strip — bold "Figure N" centred on its own line,
  //    the caption centred beneath it — and the photograph fitted below
  //    (aspect ratio preserved, never stretched). Sequential numbering
  //    continues across pages; fewer than six photographs keep the same
  //    grid without any blank placeholder boxes. ──
  const gallery = photosIn("PHOTO");
  if (gallery.length > 0) {
    const PHOTOS_PER_PAGE = 6;
    const GRID_COLS = 2;
    const GRID_ROWS = 3;
    const gapX = 12;
    const gapY = 12;
    const captionH = 36; // two-line centred caption strip (figure no. + caption)
    const preHeadingGap = 8;
    const headingH = 20;

    const gridTop = MARGIN + logoH + PAGE_HEADER_GAP_BELOW + 8 + preHeadingGap + headingH;
    const rowH = Math.floor((CONTENT_BOTTOM - gridTop - (GRID_ROWS - 1) * gapY) / GRID_ROWS);
    const cellW = Math.floor((USABLE_W - (GRID_COLS - 1) * gapX) / GRID_COLS);
    const photoBoxH = rowH - captionH;

    const bufs: Array<Buffer | null> = [];
    for (const ph of gallery) bufs.push(await loadPhoto(ph.id));

    for (let start = 0; start < gallery.length; start += PHOTOS_PER_PAGE) {
      y = addHoseScopePage();
      const headingY = y + preHeadingGap;
      doc.font(FONT_BOLD).fontSize(14).fillColor("#000");
      doc.text(start === 0 ? "Inspection Photographs" : "Inspection Photographs (cont.)", MARGIN, headingY);
      doc.fillColor("#000");
      const gridY = headingY + headingH;
      const group = gallery.slice(start, start + PHOTOS_PER_PAGE);
      for (let g = 0; g < group.length; g++) {
        const col = g % GRID_COLS;
        const row = Math.floor(g / GRID_COLS);
        const px = MARGIN + col * (cellW + gapX);
        const py = gridY + row * (rowH + gapY);
        drawPhotoCell(doc, group[g] as never, px, py, cellW, photoBoxH, FONT_REGULAR, bufs[start + g], {
          figureNo: start + g + 1,
          hideFilenameFallback: true,
          combinedBorder: true,
          centeredCaption: true,
          captionStripH: captionH,
        });
      }
    }
  }

  // ── Footer page numbers on every page (buffered pages). The bottom page
  //    margin is temporarily narrowed while stamping so the footer line
  //    never triggers pdfkit's automatic page break (the same technique the
  //    Hardness generator uses). ──
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const pg: { margin?: { bottom: number }; margins?: { bottom: number } } = doc.page as never;
    const margins = pg.margin ?? pg.margins;
    const prevBottom = margins?.bottom ?? MARGIN;
    if (margins) margins.bottom = 14;
    doc.font(FONT_REGULAR).fontSize(8).fillColor("#333");
    doc.text(`Page ${i - range.start + 1}`, MARGIN, PAGE_H - 30, { width: USABLE_W, align: "center", lineBreak: false });
    if (margins) margins.bottom = prevBottom;
    doc.fillColor("#000");
  }

  doc.end();
  await new Promise<void>((resolve) => {
    writable.on("finish", () => resolve());
    writable.on("close", () => resolve());
  });
}
