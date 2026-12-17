// ─── VBT report — WORD (.docx) generator ───
// The editable counterpart of generateVbtReportPdf, built on the SHARED docx
// toolkit (word/docx-kit.ts) exactly like the ECT / Hardness Word generators:
// the same page furniture (logo band header with the "Storage Tank" equipment
// line on every page, "Page N" footer), the same section order as the PDF
// (front page → ToC → sections 2–10), the same table structures (light-blue
// label fills, uniform single-line borders, proportional widths, vertically
// centred cells), rich-text Results/Observations blocks, the grouped Test
// Locations table (contiguous rows sharing a location merge into ONE row),
// the 2×3 photograph grid with "Figure N" headings inside each bordered cell,
// the drawing slots (PDF drawings rasterized page-by-page, two per page) and
// the Vessel-style certification slots (three typed sub-sections, two
// half-page certificates per page). Empty sections are hidden and the ToC
// only lists rendered sections, like the PDF. An IR block list is validated
// and corrected BEFORE the document is packed, and the ToC page numbers are
// measured from a rendered pass so the Word ToC matches the printed pages.
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  ImageRun,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  VerticalMergeType,
  WidthType,
} from "docx";
import { spawnSync } from "child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { db } from "@/lib/db";
import {
  loadEmbeddableImage,
  findServiceLogo,
  imageSize,
  parseRt1,
  sanitizeRt1Segs,
  rasterizePdfPages,
} from "@/lib/pdf/pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "@/lib/reviewed-by";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  buildFrontPageInfoRows,
  type FrontPageInfoReport,
} from "@/lib/report-frontpage";
import { normalizeVbtFormState, type VbtFormState } from "@/lib/vbt-form";
import {
  PAGE,
  HEADER,
  TABLE,
  fitBox,
  ptToTwip,
  ptToPx,
  DOCX,
} from "@/lib/hardness-layout";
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
  keepWhole,
  textParCell,
  FONT_FAMILY,
  NO_BORDER,
  noBorders,
} from "@/lib/word/docx-kit";

const VBT_REPORT_TITLE = "VACUUM BOX TESTING";
const VBT_EQUIPMENT_LABEL = "Storage Tank";
// The requirement's Word type scale: body/table 12.5 pt, subheadings 14.5 pt,
// main titles 16 pt (the PDF prints 12 / 14 / 16 on the same geometry).
const FONT_SIZE_MAIN = 16;
const FONT_SIZE_SUB = 14.5;
const FONT_SIZE_BODY = 12.5;
const FONT_SIZE_TABLE = 12.5;
const MAIN_HALF = Math.round(FONT_SIZE_MAIN * 2);
const SUB_HALF = Math.round(FONT_SIZE_SUB * 2);
const BODY_HALF = Math.round(FONT_SIZE_BODY * 2);
const TABLE_HALF = Math.round(FONT_SIZE_TABLE * 2);
// VBT PDF table mechanics: 12 pt cell text on a 15 pt line pitch, 5 pt pad,
// 22 pt minimum rows (drawTwoColTable) — kept identical in Word.
const CELL_LINE_H = 15;
const RICH_LINE_H = FONT_SIZE_BODY * 1.28;
const TABLE_HEAD_GAP = 6;

const FILL_HEADER = "F1F4F9";
const INFO_BORDER = "888888";
const SIGNOFF_BORDER = "999999";
const CONTENT_TEXT = "2B2B2B";
const TABLE_OUTER_BORDER = "374151";
const DRAW_AREA_BORDER = "8A8A8A";
const GRID_BORDER = "BBBBBB";
const CERT_AREA_BORDER = "DDDDDD";

const usableWPt = PAGE.w - 2 * PAGE.margin;
const contentWTwip = DOCX.contentWTwip;
// Word body band: content top = HEADER.contentTop (shared layout), bottom =
// PAGE.contentBottom — the same maths every sibling Word generator uses.
const AVAIL_H = PAGE.contentBottom - HEADER.contentTop;

interface VbtTocEntry { num: string; title: string; indent: boolean; page: number }
interface RenderedTocEntry extends VbtTocEntry { landmark?: string }

async function loadDocImage(filePath: string): Promise<DocImage | null> {
  const buf = await loadEmbeddableImage(filePath);
  if (!buf) return null;
  const fmt = imageFormat(buf);
  if (!fmt) return null;
  const dims = imageSize(buf, null as never);
  if (!dims || dims.w <= 0 || dims.h <= 0) return null;
  return { buf, fmt, w: dims.w, h: dims.h };
}

function toDocImage(buf: Buffer | null): DocImage | null {
  if (!buf) return null;
  const fmt = imageFormat(buf);
  if (!fmt) return null;
  const dims = imageSize(buf, null as never);
  if (!dims || dims.w <= 0 || dims.h <= 0) return null;
  return { buf, fmt, w: dims.w, h: dims.h };
}

function fmtDMY(d: string | Date | null | undefined): string {
  if (!d) return "";
  try {
    const dt = typeof d === "string" ? new Date(d) : d;
    if (Number.isNaN(dt.getTime())) return String(d);
    return `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")}/${dt.getFullYear()}`;
  } catch { return String(d); }
}

/** Append the fixed unit to a bare numeric value ("1.2" → "1.2 m"). */
function withUnit(value: string, unit: string): string {
  const v = (value ?? "").trim();
  if (!v) return "";
  return /^-?\d+(\.\d+)?$/.test(v) ? `${v} ${unit}` : v;
}

function titleCaseCaption(s: string): string {
  return s.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1));
}

/** Truncate a one-line caption with an ellipsis so it can never wrap and
    push the exact-height image area off its page (the PDF's "…" rule). */
function fitCaptionOneLine(cap: string, maxWPt: number, sizePt: number): string {
  let c = (cap ?? "").trim();
  if (textWidthPt(c, sizePt) <= maxWPt) return c;
  while (c.length > 1 && textWidthPt(c, sizePt) > maxWPt) c = c.slice(0, -1).trimEnd();
  return `${c.trimEnd()}…`;
}

// ═════════════ VBT layout blocks (the PDF's geometry, Word units) ═════════════

// Section heading — 14.5 pt bold; a heading followed by a TABLE adds the
// VBT PDF's TABLE_HEAD_GAP so heading→table rhythm matches the PDF.
const sectionHeading = (label: string, tableFollows = false): ParBlock =>
  par([{ text: label, bold: true, sizeHalfPt: SUB_HALF }], {
    lineTwip: ptToTwip(FONT_SIZE_SUB + 1),
    afterTwip: ptToTwip(9 + (tableFollows ? TABLE_HEAD_GAP : 0)),
    keepNext: true,
  });

const emptyPar = (): ParBlock => ({ kind: "par", runs: [{ text: "" }] });

// Two-column label/value table — the VBT PDF's drawTwoColTable: light-blue
// bold label cell, plain value cell, 15 pt lines, 22 pt minimum rows.
function twoColTable(rows: Array<[string, string]>, labelWPt = usableWPt * 0.38): TableBlock {
  const labelW = ptToTwip(labelWPt);
  const valueW = contentWTwip - labelW;
  const rowsSpec = rows.map(([l, v]) => {
    const lines = Math.max(
      wrapLinesPt(l, labelWPt - 2 * TABLE.cellPad, FONT_SIZE_TABLE, true).length,
      wrapLinesPt(v, usableWPt - labelWPt - 2 * TABLE.cellPad, FONT_SIZE_TABLE).length,
    );
    const h = Math.max(TABLE.minRowH, lines * CELL_LINE_H + 2 * TABLE.cellPad);
    return {
      exactHeightTwip: ptToTwip(h),
      cells: [
        textParCell(l, { wTwip: labelW, fill: FILL_HEADER, bold: true, sizeHalfPt: TABLE_HALF }, ptToTwip(CELL_LINE_H)),
        textParCell(v, { wTwip: valueW, sizeHalfPt: TABLE_HALF }, ptToTwip(CELL_LINE_H)),
      ],
    };
  });
  return { kind: "table", colWidths: [labelW, valueW], rows: keepWhole(rowsSpec), borders: "grid" };
}

// The FRONT-PAGE information table — grey borders, NO label fill (the
// standard front page draws #888 rects, not the body's blue-label tables).
function infoTable(rows: Array<[string, string]>, labelWPt: number): TableBlock {
  const labelW = ptToTwip(labelWPt);
  const valueW = contentWTwip - labelW;
  const rowsSpec = rows.map(([l, v]) => {
    const lines = Math.max(
      wrapLinesPt(l, labelWPt - 2 * TABLE.cellPad, FONT_SIZE_BODY, true).length,
      wrapLinesPt(v, usableWPt - labelWPt - 2 * TABLE.cellPad, FONT_SIZE_BODY).length,
    );
    const h = Math.max(TABLE.minRowH, lines * CELL_LINE_H + 2 * TABLE.cellPad);
    return {
      exactHeightTwip: ptToTwip(h),
      cells: [
        { ...textParCell(l, { wTwip: labelW, bold: true, sizeHalfPt: BODY_HALF }, ptToTwip(CELL_LINE_H)), borderHex: INFO_BORDER },
        { ...textParCell(v, { wTwip: valueW, sizeHalfPt: BODY_HALF }, ptToTwip(CELL_LINE_H)), borderHex: INFO_BORDER },
      ],
    };
  });
  return { kind: "table", colWidths: [labelW, valueW], rows: keepWhole(rowsSpec), borders: "grid" };
}

// Front-page FOUR-column grid (Label | Value | Label | Value) — the layout
// the standard front page uses when a primary photograph is present.
function infoTable4(rows: Array<[string, string, string, string]>): TableBlock {
  const labelWPt = 120;
  const valueWPt = (usableWPt - 2 * labelWPt) / 2;
  const labelW = ptToTwip(labelWPt);
  const widths = [labelW, ptToTwip(valueWPt), labelW, ptToTwip(valueWPt)];
  widths[3] += contentWTwip - widths.reduce((a, b) => a + b, 0);
  const rowsSpec = rows.map(([ll, lv, rl, rv]) => {
    const lines = Math.max(
      wrapLinesPt(ll, labelWPt - 2 * TABLE.cellPad, FONT_SIZE_BODY, true).length,
      wrapLinesPt(lv, valueWPt - 2 * TABLE.cellPad, FONT_SIZE_BODY).length,
      wrapLinesPt(rl, labelWPt - 2 * TABLE.cellPad, FONT_SIZE_BODY, true).length,
      wrapLinesPt(rv, valueWPt - 2 * TABLE.cellPad, FONT_SIZE_BODY).length,
    );
    const h = Math.max(TABLE.minRowH, lines * CELL_LINE_H + 2 * TABLE.cellPad);
    const cell = (text: string, w: number, bold: boolean) => ({
      ...textParCell(text, { wTwip: w, bold, sizeHalfPt: BODY_HALF }, ptToTwip(CELL_LINE_H)),
      borderHex: INFO_BORDER,
    });
    return {
      exactHeightTwip: ptToTwip(h),
      cells: [cell(ll, widths[0], true), cell(lv, widths[1], false), cell(rl, widths[2], true), cell(rv, widths[3], false)],
    };
  });
  return { kind: "table", colWidths: widths, rows: keepWhole(rowsSpec), borders: "grid" };
}

// A bordered full-width image area of exact height (primary photo, drawings,
// certificate image zones) with an optional caption strip INSIDE the top.
function imageArea(
  img: DocImage | null,
  areaHPt: number,
  opts: { borderHex?: string; caption?: string; captionBold?: boolean; placeholder?: string } = {},
): TableBlock {
  const kids: (ParBlock | ImageBlock)[] = [];
  if (opts.caption) {
    kids.push(par(
      [{ text: opts.caption, bold: opts.captionBold ?? false, sizeHalfPt: BODY_HALF, color: CONTENT_TEXT }],
      { align: "center", lineTwip: ptToTwip(16), afterTwip: ptToTwip(2), keepNext: true },
    ));
  }
  if (img) {
    kids.push({
      kind: "image", img,
      maxWPt: usableWPt - 12, maxHPt: areaHPt - (opts.caption ? 22 : 0) - 12,
      align: "center",
    } as ImageBlock);
  } else {
    kids.push(par(
      [{ text: opts.placeholder ?? "", sizeHalfPt: 19, color: "999999" }],
      { align: "center", lineTwip: ptToTwip(12) },
    ));
  }
  return {
    kind: "table",
    colWidths: [contentWTwip],
    borders: "grid",
    rows: [{
      exactHeightTwip: ptToTwip(areaHPt),
      cells: [{ wTwip: contentWTwip, borderHex: opts.borderHex ?? "DDDDDD", children: kids }],
    }],
  };
}

// ═══ Entry point ═══
export async function generateVbtReportWord(
  reportId: string,
  tocData?: Array<{ num: string; title: string; indent: boolean; page: number }>,
): Promise<Buffer> {
  // ── Data loading — copied from the PDF generator (same model + state) ──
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

  const loadPhoto = async (id: string): Promise<DocImage | null> => {
    const rec = report.photos.find((p) => p.id === id);
    if (!rec) return null;
    try { return await loadDocImage(rec.filePath); } catch { return null; }
  };
  const photosIn = (category: string) =>
    report.photos.filter((p) => p.category === category).sort((a, b) => a.sortOrder - b.sortOrder);

  const serviceLogo = await (async (): Promise<DocImage | null> => {
    const p = findServiceLogo();
    return p ? loadDocImage(p) : null;
  })();
  let clientLogoPath = report.client.logoPath ?? null;
  if (!clientLogoPath || !existsSync(clientLogoPath)) {
    const mapped = resolveClientLogo(report.client.name);
    clientLogoPath = mapped ? join(CLIENT_LOGO_DIR, mapped) : null;
    if (clientLogoPath && !existsSync(clientLogoPath)) clientLogoPath = null;
  }
  const clientLogo = clientLogoPath ? await loadDocImage(clientLogoPath) : null;

  // ── Pre-load every image the body needs (the build below is synchronous) ──
  const primaryPhotos = photosIn("PRIMARY");
  const primaryPhoto = primaryPhotos[0] ?? null;
  const primaryBuf = primaryPhoto ? await loadPhoto(primaryPhoto.id) : null;

  const signScans = [
    { cat: "SIGN_PREPARED", label: "Prepared By", name: state.signPrepared.name, designation: state.signPrepared.designation, dateVal: (state.signPrepared.date ?? "").trim() ? fmtDMY(state.signPrepared.date) : "" },
    // Reviewed By is company-fixed (../reviewed-by.ts); the standard also
    // covers legacy states stored before the field existed.
    { cat: "SIGN_REVIEWED", label: "Reviewed By", name: state.signReviewed.name || REVIEWED_BY_NAME, designation: state.signReviewed.designation || REVIEWED_BY_DESIGNATION, dateVal: (state.signReviewed.date ?? "").trim() ? fmtDMY(state.signReviewed.date) : "" },
    { cat: "SIGN_APPROVED", label: "Approved By", name: state.signApproved.name, designation: state.signApproved.designation, dateVal: report.approvedAt ? fmtDMY(report.approvedAt) : "" },
  ];
  const scanBufs: Array<DocImage | null> = [];
  for (const s of signScans) {
    const rec = photosIn(s.cat)[0];
    scanBufs.push(rec ? await loadPhoto(rec.id) : null);
  }
  const anyScan = scanBufs.some((b) => Boolean(b));

  // 9 — gallery photos (undecodable ones are dropped, like the PDF).
  const gallery: Array<{ img: DocImage; caption: string }> = [];
  for (const p of photosIn("INSPECTION")) {
    const img = await loadPhoto(p.id);
    if (img) gallery.push({ img, caption: (p.caption ?? "").trim() });
  }

  // 8 — drawing slots: an image drawing is one slot; a PDF drawing
  // contributes one slot per rasterized source page (every slot of the same
  // drawing repeats its "Drawing N" heading).
  const drawingPhotos = photosIn("DRAWING");
  const drawSlots: Array<{ seq: number; caption: string; img: DocImage | null }> = [];
  {
    let seqCounter = 0;
    for (const p of drawingPhotos) {
      seqCounter += 1;
      const caption = (p.caption ?? "").trim();
      const isPdfDrawing = (p.mimeType ?? "").toLowerCase().includes("pdf")
        || (p.fileName ?? "").toLowerCase().endsWith(".pdf");
      if (isPdfDrawing && p.filePath && existsSync(p.filePath)) {
        try {
          const pageBuffers = await rasterizePdfPages(p.filePath);
          if (pageBuffers.length > 0) {
            for (const pageBuf of pageBuffers) drawSlots.push({ seq: seqCounter, caption, img: toDocImage(pageBuf) });
            continue;
          }
        } catch { /* fall through to the image slot below */ }
        drawSlots.push({ seq: seqCounter, caption, img: null });
      } else {
        drawSlots.push({ seq: seqCounter, caption, img: await loadPhoto(p.id) });
      }
    }
  }

  // 10 — certification flow (three typed sub-sections + the legacy pool).
  const legacyCerts = photosIn("CERTIFICATE");
  const certTypes: Array<{ tocNum: string; sub: string; photos: typeof report.photos }> = [
    { tocNum: "10.1", sub: "Calibration Certificates", photos: [...photosIn("CERT_CALIBRATION"), ...legacyCerts] },
    { tocNum: "10.2", sub: "Inspection Certificates", photos: photosIn("CERT_INSPECTION") },
    { tocNum: "10.3", sub: "Equipment / Instrument Certificates", photos: photosIn("CERT_EQUIPMENT") },
  ];
  const certFlow = certTypes.flatMap((t) => t.photos.map((photo) => ({ photo, type: t })));
  const certBufs = new Map<string, DocImage | null>();
  for (const item of certFlow) {
    if (!certBufs.has(item.photo.id)) certBufs.set(item.photo.id, await loadPhoto(item.photo.id));
  }

  // ── Section visibility — the SAME conditions the PDF uses; the ToC only
  //    lists sections that actually render. ──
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
  const filledParams = paramRows.filter(([, v]) => (v ?? "").trim());
  const locRows = state.jointWeldRows.filter((r) =>
    (r.location ?? "").trim() || (r.joint ?? "").trim() || (r.weld ?? "").trim());
  const tech = state.technical;
  const techRows: Array<[string, string]> = [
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
  const filledTech = techRows.filter(([, v]) => (v ?? "").trim());
  const standards = state.standards.filter((s) => (s.code ?? "").trim() || (s.description ?? "").trim());
  const showStandards = standards.length > 0 && state.standardsTouched;
  const activities = state.activities.filter((a) => (a.label ?? "").trim());
  const showActivities = activities.length > 0 && state.activitiesTouched;

  const tocEntries: RenderedTocEntry[] = [
    { num: "1", title: "General Information", indent: false, page: 1 },
  ];
  const addToc = (num: string, title: string, indent: boolean, landmark: string): void => {
    tocEntries.push({ num, title, indent, page: 0, landmark });
  };
  if (filledParams.length > 0 || locRows.length > 0) addToc("2", "Test Parameters", false, "2. Test Parameters");
  if (locRows.length > 0) addToc("2.1", "Test Locations", true, "2.1. Test Locations");
  if ((state.results ?? "").trim()) addToc("3", "Results and Conclusions", false, "3. Results and Conclusions");
  if ((state.observations ?? "").trim()) addToc("4", "Observations", false, "4. Observations");
  if (filledTech.length > 0) addToc("5", "Tank Technical Details", false, "5. Tank Technical Details");
  if (showStandards) addToc("6", "Reference Standards", false, "6. Reference Standards");
  if (showActivities) addToc("7", "List of Inspection Activities", false, "7. List of Inspection Activities");
  if (drawingPhotos.length > 0) addToc("8", "Tank Bottom Plate Drawing", false, "8. Tank Bottom Plate Drawing");
  if (gallery.length > 0) addToc("9", "Vacuum Box Test Photographs", false, "9. Vacuum Box Test Photographs");
  if (certFlow.length > 0) {
    addToc("10", "Certification", false, "10. Certification");
    for (const t of certTypes) {
      if (t.photos.length > 0) addToc(t.tocNum, t.sub, true, `${t.tocNum} ${t.sub}`);
    }
  }

  // ═══ BODY — block list, then validate & correct, then materialise ═══
  const body: Block[] = [];

  // ═══ PAGE 1 — STANDARD FRONT PAGE ═══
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
  } as unknown as FrontPageInfoReport) as Array<[string, string]>;

  body.push(spacer(6));
  if (primaryBuf) {
    // Case 1 — primary photograph present: compact FOUR-column grid.
    const paired: Array<[string, string, string, string]> = [];
    for (let i = 0; i < infoRows.length; i += 2) {
      const left = infoRows[i];
      const right = infoRows[i + 1] ?? ["", "—"];
      paired.push([left[0] ?? "", String(left[1] ?? ""), right[0] ?? "", String(right[1] ?? "—")]);
    }
    body.push(infoTable4(paired));
  } else {
    // Case 2 — NO primary photograph: full-width two-column Label | Value.
    body.push(infoTable(
      infoRows.map(([l, v]) => [l, String(v ?? "").trim() === "" ? "—" : String(v)]),
      150,
    ));
  }

  // ── PRIMARY INSPECTION PHOTOGRAPH — bordered box, title-cased caption
  //    strip on top, photograph fitted below (same as the standard front
  //    page; Word uses a fixed band height where the PDF fills the flow). ──
  if (primaryBuf) {
    const capRaw = (primaryPhoto?.caption ?? "").trim();
    const capText = capRaw && capRaw !== "Primary inspection photo" ? titleCaseCaption(capRaw) : "";
    body.push(spacer(8));
    body.push(imageArea(primaryBuf, 238, {
      borderHex: TABLE_OUTER_BORDER,
      caption: capText ? fitCaptionOneLine(capText, usableWPt - 12, FONT_SIZE_BODY) : "",
      captionBold: true,
    }));
  }

  // ── SIGN-OFF — the standard three-box block (Prepared / Reviewed /
  //    Approved); a signature scan is drawn inside its signatory's box. ──
  {
    body.push(spacer(12));
    body.push(par([{ text: "Sign-Off", bold: true, sizeHalfPt: BODY_HALF }], {
      lineTwip: ptToTwip(16), afterTwip: ptToTwip(4), keepNext: true,
    }));
    const signWPt = (usableWPt - 8) / 3;
    const gapWPt = 4;
    const signW = ptToTwip(signWPt);
    const widths = [signW, ptToTwip(gapWPt), signW, ptToTwip(gapWPt), signW];
    widths[4] += contentWTwip - widths.reduce((a, b) => a + b, 0);
    const signBoxH = anyScan ? 92 : 70; // Word needs a touch more than the PDF's 86/64 for 12.5 pt text
    const boxCell = (idx: number): CellSpec => {
      const b = signScans[idx];
      const scan = scanBufs[idx];
      const kids: (ParBlock | ImageBlock)[] = [
        par([{ text: b.label, sizeHalfPt: BODY_HALF, color: CONTENT_TEXT }], { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(2) }),
      ];
      if (scan) {
        kids.push({
          kind: "image", img: scan, maxWPt: signWPt - 12, maxHPt: 24, align: "center",
          afterTwip: ptToTwip(2),
        } as ImageBlock);
      }
      kids.push(par([{ text: b.name || "—", bold: true, sizeHalfPt: BODY_HALF }], { lineTwip: ptToTwip(CELL_LINE_H) }));
      kids.push(par([{ text: b.designation || "—", sizeHalfPt: BODY_HALF, color: CONTENT_TEXT }], { lineTwip: ptToTwip(CELL_LINE_H) }));
      kids.push(par([{ text: `Date: ${b.dateVal?.trim() || "—"}`, sizeHalfPt: BODY_HALF, color: CONTENT_TEXT }], { lineTwip: ptToTwip(CELL_LINE_H) }));
      return { wTwip: widths[idx * 2], borderHex: SIGNOFF_BORDER, children: kids };
    };
    const gapCell = (w: number): CellSpec => ({ wTwip: w, children: [emptyPar()] });
    body.push({
      kind: "table",
      colWidths: widths,
      borders: "none",
      rows: [{
        exactHeightTwip: ptToTwip(signBoxH),
        cells: [boxCell(0), gapCell(widths[1]), boxCell(1), gapCell(widths[3]), boxCell(2)],
      }],
    });
  }
  body.push(pageBreak());

  // ═══ PAGE 2 — TABLE OF CONTENTS (numbers measured in pass two) ═══
  const tocStart = body.length;
  body.push(pageBreak()); // the first content page — removed when nothing renders
  const contentBreakIndex = body.length - 1;
  let anySectionRendered = false;

  // ═══ 2. TEST PARAMETERS ═══
  if (filledParams.length > 0 || locRows.length > 0) {
    anySectionRendered = true;
    body.push(sectionHeading("2. Test Parameters", true));
    if (filledParams.length > 0) {
      body.push(twoColTable(filledParams));
      if (locRows.length > 0) body.push(spacer(14));
    }
    // 2.1 Test Locations — grouped joint/weld rows: contiguous rows sharing
    // a location print as ONE grouped row (the location cell vertically
    // merged across the group, like the PDF's spanned cell).
    if (locRows.length > 0) {
      body.push(sectionHeading("2.1. Test Locations", true));
      const colLoc = usableWPt * 0.34;
      const colJoint = usableWPt * 0.33;
      const colWeld = usableWPt - colLoc - colJoint;
      const widths = [ptToTwip(colLoc), ptToTwip(colJoint), ptToTwip(colWeld)];
      widths[2] += contentWTwip - widths.reduce((a, b) => a + b, 0);
      const headerRow: RowSpec = {
        header: true,
        exactHeightTwip: ptToTwip(TABLE.minRowH),
        cells: [
          textParCell("Test Location", { wTwip: widths[0], fill: FILL_HEADER, bold: true, align: "center", sizeHalfPt: TABLE_HALF }, ptToTwip(CELL_LINE_H)),
          textParCell("Type of Joint", { wTwip: widths[1], fill: FILL_HEADER, bold: true, align: "center", sizeHalfPt: TABLE_HALF }, ptToTwip(CELL_LINE_H)),
          textParCell("Type of Weld", { wTwip: widths[2], fill: FILL_HEADER, bold: true, align: "center", sizeHalfPt: TABLE_HALF }, ptToTwip(CELL_LINE_H)),
        ],
      };
      const allRows: RowSpec[] = [headerRow];
      const groupLastIdx: number[] = [];
      {
        let i = 0;
        while (i < locRows.length) {
          const loc = (locRows[i].location ?? "").trim();
          let j = i;
          while (j + 1 < locRows.length && loc && (locRows[j + 1].location ?? "").trim() === loc) j += 1;
          const group = locRows.slice(i, j + 1);
          const groupRows: RowSpec[] = [];
          group.forEach((r, gi) => {
            const jointLines = wrapLinesPt(r.joint || "—", colJoint - 2 * TABLE.cellPad, FONT_SIZE_TABLE).length;
            const weldLines = wrapLinesPt(r.weld || "—", colWeld - 2 * TABLE.cellPad, FONT_SIZE_TABLE).length;
            const h = Math.max(TABLE.minRowH, Math.max(jointLines, weldLines) * CELL_LINE_H + 2 * TABLE.cellPad);
            const merge = gi === 0 ? VerticalMergeType.RESTART : VerticalMergeType.CONTINUE;
            const locCell: CellSpec = gi === 0
              ? textParCell(loc || "—", { wTwip: widths[0], align: "center", verticalMerge: merge, sizeHalfPt: TABLE_HALF }, ptToTwip(CELL_LINE_H))
              : { children: [emptyPar()], wTwip: widths[0], verticalMerge: merge };
            groupRows.push({
              exactHeightTwip: ptToTwip(h),
              cells: [
                locCell,
                textParCell(r.joint || "—", { wTwip: widths[1], align: "center", sizeHalfPt: TABLE_HALF }, ptToTwip(CELL_LINE_H)),
                textParCell(r.weld || "—", { wTwip: widths[2], align: "center", sizeHalfPt: TABLE_HALF }, ptToTwip(CELL_LINE_H)),
              ],
            });
          });
          groupLastIdx.push(allRows.length + groupRows.length - 1);
          allRows.push(...groupRows);
          i = j + 1;
        }
      }
      // keep-whole: the header stays with the first group and every group
      // stays on one page; groups may break between groups (the PDF's rule).
      for (let ri = 0; ri < allRows.length - 1; ri++) {
        if (groupLastIdx.includes(ri)) continue;
        for (const c of allRows[ri].cells) {
          for (const ch of c.children) if (ch.kind === "par") ch.keepNext = true;
        }
      }
      body.push({ kind: "table", colWidths: widths, rows: allRows, borders: "grid" });
      body.push(spacer(14));
    }
  }

  // Rich-text narrative — the Word twin of the PDF's drawRichBlock (rt1 runs
  // with bold / italics / underline / colour / highlight preserved, section
  // default justified, 1.28 × line pitch).
  const richToBody = (value: string): void => {
    const plain = (value ?? "").trim();
    if (!plain) return;
    const segs = parseRt1(value);
    const rich = segs && segs.length > 0 ? sanitizeRt1Segs(segs) : null;
    const lineTwip = ptToTwip(RICH_LINE_H);
    if (rich) {
      let listCounter = 0;
      let paraRuns: RunSpec[] = [];
      let currentAlign: Align = "both";
      const flush = () => {
        if (paraRuns.length === 0) return;
        body.push(par(paraRuns, { align: currentAlign, lineTwip, afterTwip: ptToTwip(6) }));
        paraRuns = [];
      };
      for (const seg of rich) {
        if (seg.lb === "ol") { flush(); listCounter += 1; paraRuns = [{ text: `${listCounter}. ` }]; }
        else if (seg.lb === "ul") { flush(); paraRuns = [{ text: "• " }]; }
        currentAlign = seg.j === false ? "left"
          : seg.j === "center" ? "center"
          : seg.j === "right" ? "right"
          : "both";
        const sizeHalf = seg.s && seg.s > 0 ? Math.max(14, Math.round(BODY_HALF * seg.s)) : BODY_HALF;
        const pushChunk = (chunk: string, isLast: boolean): void => {
          paraRuns.push({
            text: chunk,
            bold: seg.b, italics: seg.i, underline: seg.u,
            color: seg.c ? seg.c.replace("#", "").toUpperCase() : undefined,
            highlight: seg.h, sizeHalfPt: sizeHalf,
          });
          if (!isLast) flush();
        };
        if (seg.t?.includes("\n")) {
          const chunks = seg.t.split("\n");
          chunks.forEach((c, ci) => pushChunk(c, ci === chunks.length - 1));
        } else {
          pushChunk(seg.t ?? "", true);
        }
      }
      flush();
      body.push(spacer(10));
    } else {
      for (const paraText of plain.split(/\n+/)) {
        body.push(par([{ text: paraText }], { align: "both", lineTwip, afterTwip: ptToTwip(8) }));
      }
      body.push(spacer(4));
    }
  };

  // ═══ 3. RESULTS AND CONCLUSIONS (hidden when empty) ═══
  if ((state.results ?? "").trim()) {
    anySectionRendered = true;
    body.push(sectionHeading("3. Results and Conclusions"));
    richToBody(state.results);
    body.push(spacer(6));
  }

  // ═══ 4. OBSERVATIONS (hidden when empty) ═══
  if ((state.observations ?? "").trim()) {
    anySectionRendered = true;
    body.push(sectionHeading("4. Observations"));
    richToBody(state.observations);
    body.push(spacer(6));
  }

  // ═══ 5. TANK TECHNICAL DETAILS — fixed units appended (hidden when empty) ═══
  if (filledTech.length > 0) {
    anySectionRendered = true;
    body.push(sectionHeading("5. Tank Technical Details", true));
    body.push(twoColTable(filledTech));
    body.push(spacer(14));
  }

  // ═══ 6. REFERENCE STANDARDS (hidden when empty or never touched) ═══
  if (showStandards) {
    anySectionRendered = true;
    body.push(sectionHeading("6. Reference Standards"));
    body.push(par(
      [{ text: "The following documents shall be referred to in conjunction with this procedure:", sizeHalfPt: BODY_HALF }],
      { lineTwip: ptToTwip(16), afterTwip: ptToTwip(8), keepNext: true },
    ));
    // The standards table spans 78 % of the usable width (the PDF's sW), the
    // code column light-blue — exactly the reference layout.
    const sW = usableWPt * 0.78;
    const codeWPt = sW * 0.32;
    const descWPt = sW - codeWPt;
    const widths = [ptToTwip(codeWPt), ptToTwip(descWPt)];
    const rowsSpec = standards.map((s) => {
      const lines = Math.max(
        wrapLinesPt(s.code, codeWPt - 2 * TABLE.cellPad, FONT_SIZE_TABLE).length,
        wrapLinesPt(s.description, descWPt - 2 * TABLE.cellPad, FONT_SIZE_TABLE).length,
      );
      const h = Math.max(TABLE.minRowH, lines * CELL_LINE_H + 2 * TABLE.cellPad);
      return {
        exactHeightTwip: ptToTwip(h),
        cells: [
          textParCell(s.code, { wTwip: widths[0], fill: FILL_HEADER, sizeHalfPt: TABLE_HALF }, ptToTwip(CELL_LINE_H)),
          textParCell(s.description, { wTwip: widths[1], sizeHalfPt: TABLE_HALF }, ptToTwip(CELL_LINE_H)),
        ],
      };
    });
    body.push({ kind: "table", colWidths: widths, rows: keepWhole(rowsSpec), borders: "grid" });
    body.push(spacer(14));
  }

  // ═══ 7. LIST OF INSPECTION ACTIVITIES (hidden when empty or never touched) ═══
  if (showActivities) {
    anySectionRendered = true;
    body.push(sectionHeading("7. List of Inspection Activities"));
    body.push(par(
      [{ text: "The Inspection details are given below", sizeHalfPt: BODY_HALF }],
      { lineTwip: ptToTwip(16), afterTwip: ptToTwip(8), keepNext: true },
    ));
    for (const a of activities) {
      body.push(par(
        [{ text: `•  ${a.label}`, sizeHalfPt: BODY_HALF }],
        {
          lineTwip: ptToTwip(17), afterTwip: ptToTwip(6),
          indentLeftTwip: ptToTwip(42), indentHangingTwip: ptToTwip(18),
        },
      ));
    }
    body.push(spacer(6));
  }

  // ═══ 8. TANK BOTTOM PLATE DRAWING — heading rides the first slot's page,
  //    remaining drawings TWO per page at fixed half-page slot geometry. ═══
  if (drawingPhotos.length > 0) {
    anySectionRendered = true;
    const DRAW_HEAD_HALF = Math.round((FONT_SIZE_BODY + 1) * 2); // 13.5 pt bold
    const headBlocks = (seq: number, caption: string): ParBlock[] => {
      const blocks: ParBlock[] = [par(
        [{ text: `Drawing ${seq}`, bold: true, sizeHalfPt: DRAW_HEAD_HALF }],
        { align: "center", lineTwip: ptToTwip(17), afterTwip: ptToTwip(6), keepNext: true },
      )];
      if (caption) {
        blocks.push(par(
          [{ text: fitCaptionOneLine(caption, usableWPt - 8, FONT_SIZE_TABLE), sizeHalfPt: TABLE_HALF }],
          { align: "center", lineTwip: ptToTwip(18), afterTwip: ptToTwip(4), keepNext: true },
        ));
      }
      return blocks;
    };
    const headBlockH = (caption: string): number => 23 + (caption ? 22 : 0);
    // First drawing uses the CURRENT page when it can hold heading + one
    // half-page slot (Word's keepNext moves the whole block otherwise) — the
    // PDF reuses the remaining space of the activities page the same way.
    body.push(sectionHeading("8. Tank Bottom Plate Drawing"));
    {
      const s0 = drawSlots[0];
      // Two half-page slots + gap must ALWAYS share one page — the extra
      // subtraction leaves room for the renderer's rounding (the PDF's
      // SLOT_GAP maths plus a Word safety margin).
      const slotH = Math.floor((AVAIL_H - 30) / 2);
      const areaH = Math.max(60, slotH - 2 - headBlockH(s0.caption));
      body.push(...headBlocks(s0.seq, s0.caption));
      body.push(imageArea(s0.img, areaH, { borderHex: DRAW_AREA_BORDER, placeholder: "[The drawing could not be embedded]" }));
    }
    // Remaining drawings — TWO per page, upper + lower half, fixed geometry.
    let idx = 1;
    while (idx < drawSlots.length) {
      const slotH = Math.floor((AVAIL_H - 30) / 2);
      body.push(pageBreak());
      const renderSlot = (s: (typeof drawSlots)[number]): void => {
        const areaH = Math.max(60, slotH - 2 - headBlockH(s.caption));
        body.push(...headBlocks(s.seq, s.caption));
        body.push(imageArea(s.img, areaH, { borderHex: DRAW_AREA_BORDER, placeholder: "[The drawing could not be embedded]" }));
      };
      renderSlot(drawSlots[idx]);
      if (idx + 1 < drawSlots.length) {
        body.push(spacer(16));
        renderSlot(drawSlots[idx + 1]);
      }
      idx += 2;
    }
  }

  // ═══ 9. VACUUM BOX TEST PHOTOGRAPHS — 2×3 grid, figure headings INSIDE the
  //    bordered cells; continuation pages allocate automatically (6 per page,
  //    undecodable photos dropped like the PDF). ═══
  if (gallery.length > 0) {
    anySectionRendered = true;
    body.push(pageBreak());
    body.push(sectionHeading("9. Vacuum Box Test Photographs"));
    const GRID_COLS = 2;
    const GRID_ROWS = 3;
    const GRID_GAP = 6;
    const HEAD_H = 16; // figure heading band inside the top of each cell
    const cellWPt = (usableWPt - GRID_GAP) / GRID_COLS;
    const gapW = ptToTwip(GRID_GAP);
    const widths = [ptToTwip(cellWPt), gapW, ptToTwip(cellWPt)];
    const gridTable = (startIdx: number, cellH: number): TableBlock => {
      const rows: RowSpec[] = [];
      for (let r = 0; r < GRID_ROWS; r++) {
        const cells: CellSpec[] = [];
        for (let c = 0; c < GRID_COLS; c++) {
          const gi = startIdx + r * GRID_COLS + c;
          if (gi < gallery.length) {
            const g = gallery[gi];
            const headText = g.caption ? `Figure ${gi + 1} – ${g.caption}` : `Figure ${gi + 1}`;
            cells.push({
              wTwip: widths[c === 0 ? 0 : 2],
              borderHex: GRID_BORDER,
              children: [
                par(
                  [{ text: fitCaptionOneLine(headText, cellWPt - 8, 9.5), bold: true, sizeHalfPt: 19 }],
                  { align: "center", lineTwip: ptToTwip(HEAD_H) },
                ),
                {
                  kind: "image", img: g.img,
                  maxWPt: cellWPt - 8, maxHPt: cellH - HEAD_H - 8,
                  align: "center",
                } as ImageBlock,
              ],
            });
          } else {
            cells.push({ wTwip: widths[c === 0 ? 0 : 2], children: [emptyPar()] });
          }
        }
        rows.push({
          exactHeightTwip: ptToTwip(cellH),
          cells: [cells[0], { wTwip: gapW, children: [emptyPar()] }, cells[1]],
        });
      }
      return { kind: "table", colWidths: widths, rows, borders: "none" };
    };
    // Page 1 — grid starts below the section heading (the PDF's gridTop).
    let idx = 0;
    let firstPage = true;
    while (idx < gallery.length) {
      if (!firstPage) body.push(pageBreak());
      firstPage = false;
      const gridTopOffset = idx === 0 ? 34.5 : 6; // heading band on the first page only
      const cellH = Math.floor((AVAIL_H - gridTopOffset - (GRID_ROWS - 1) * GRID_GAP) / GRID_ROWS);
      body.push(gridTable(idx, cellH));
      idx += GRID_COLS * GRID_ROWS;
    }
  }

  // ═══ 10. CERTIFICATION — three typed sub-sections, Vessel layout: ONE
  //    continuous flow, TWO half-page slots per page, uniform slot geometry
  //    (sub-heading band + certificate heading + caption band reserved),
  //    continuous "Certificate N" numbering across the whole section. ═══
  if (certFlow.length > 0) {
    anySectionRendered = true;
    const CERT_SUBHEAD_H = 22;
    const CERT_HEAD_H = 18;
    const CERT_CAPTION_H = 18;
    const CERT_GAP = 24;
    const CERT_SLOT_OVERHEAD = CERT_SUBHEAD_H + CERT_HEAD_H + CERT_CAPTION_H; // 58
    const slotH = Math.floor((AVAIL_H - 48 - CERT_GAP) / 2);
    const certImgH = Math.max(40, slotH - CERT_SLOT_OVERHEAD - 4); // 4 pt Word rounding safety
    const pendingSubs = new Map(certTypes.map((t) => [t.tocNum, true]));
    const renderSlot = (item: (typeof certFlow)[number]): void => {
      const type = item.type;
      if (pendingSubs.get(type.tocNum) === true) {
        pendingSubs.set(type.tocNum, false);
        body.push(par(
          [{ text: `${type.tocNum} ${type.sub}`, bold: true, sizeHalfPt: SUB_HALF }],
          { lineTwip: ptToTwip(CERT_SUBHEAD_H - 4), afterTwip: ptToTwip(4), keepNext: true },
        ));
      } else {
        body.push(spacer(CERT_SUBHEAD_H)); // the reserved sub-heading band
      }
      const capText = (item.photo.caption ?? "").trim();
      const certHead = capText ? `Certificate ${certSeq} – ${capText}` : `Certificate ${certSeq}`;
      body.push(par(
        [{ text: certHead, bold: true, sizeHalfPt: BODY_HALF }],
        { align: "center", lineTwip: ptToTwip(CERT_HEAD_H - 2), afterTwip: ptToTwip(2), keepNext: true },
      ));
      body.push(spacer(CERT_CAPTION_H - 4)); // the reserved caption band
      body.push(imageArea(certBufs.get(item.photo.id) ?? null, certImgH, {
        borderHex: CERT_AREA_BORDER,
        placeholder: "[The certificate could not be embedded]",
      }));
      certSeq += 1;
    };
    body.push(pageBreak());
    body.push(sectionHeading("10. Certification"));
    let certSeq = 1;
    let idx = 0;
    while (idx < certFlow.length) {
      renderSlot(certFlow[idx]);
      if (idx + 1 < certFlow.length) {
        body.push(spacer(CERT_GAP));
        renderSlot(certFlow[idx + 1]);
      }
      idx += 2;
      if (idx < certFlow.length) body.push(pageBreak());
    }
  }

  // The ToC page carries ONLY the ToC — without a rendered section the
  // trailing content-page break is removed (no blank page, like the PDF).
  if (!anySectionRendered) body.splice(contentBreakIndex, 1);

  // ═══ PAGE 2 — TABLE OF CONTENTS rows (spliced between the page breaks) ═══
  {
    const tocRows: VbtTocEntry[] = tocData && tocData.length > 0
      ? tocData
      : tocEntries.map((e) => ({ num: e.num, title: e.title, indent: e.indent, page: 0 }));
    const tocBlocks: Block[] = [
      par([{ text: "TABLE OF CONTENTS", bold: true, sizeHalfPt: MAIN_HALF }], {
        lineTwip: ptToTwip(20), afterTwip: ptToTwip(14), keepNext: true,
      }),
    ];
    for (const e of tocRows) {
      const isMain = !e.indent;
      const sizeHalf = isMain ? 26 : 24; // the PDF's 13 pt bold / 12 pt rows
      tocBlocks.push({
        kind: "par",
        runs: [
          { text: isMain ? `${e.num}. ${e.title}` : `${e.num}  ${e.title}`, bold: isMain, sizeHalfPt: sizeHalf },
          { text: "\t", sizeHalfPt: sizeHalf },
          { text: e.page > 0 ? String(e.page) : "", bold: isMain, sizeHalfPt: sizeHalf },
        ],
        lineTwip: ptToTwip(isMain ? 20 : 16),
        afterTwip: ptToTwip(isMain ? 10 : 6),
        indentLeftTwip: isMain ? undefined : ptToTwip(24),
        tabStop: { positionTwip: contentWTwip - ptToTwip(6), leader: "dot" },
      } as ParBlock);
    }
    body.splice(tocStart, 0, ...tocBlocks);
  }

  // ═══ VALIDATION + CORRECTION — before the document is packed ═══
  const validation = validateAndCorrectBlocks(body);
  if (validation.corrections.length > 0) {
    console.warn("[vbt-docx] layout corrections applied:", validation.corrections);
  }

  const doc = new Document({
    styles: { default: { document: { run: { font: FONT_FAMILY, size: BODY_HALF } } } },
    sections: [{
      properties: {
        page: {
          size: { width: DOCX.pageWTwip, height: DOCX.pageHTwip },
          margin: {
            top: ptToTwip(HEADER.contentTop),
            right: DOCX.marginTwip,
            bottom: DOCX.bottomMarginTwip,
            left: DOCX.marginTwip,
            header: ptToTwip(PAGE.margin),
            footer: DOCX.footerTwip,
          },
        },
      },
      headers: { default: buildPageHeader(serviceLogo, clientLogo, report.client.name) },
      footers: { default: pageFooter() },
      children: materialise(body),
    }],
  });

  const packed = Buffer.from(await Packer.toBuffer(doc));

  // Pass two — measure where each section heading landed and REGENERATE with
  // real ToC page numbers (only when the caller did not supply them).
  if (!tocData || tocData.length === 0) {
    const landmarks = tocEntries.filter((e) => e.landmark).map((e) => e.landmark!);
    const measured = measureTocPages(packed, landmarks);
    if (measured.size > 0) {
      const numbered = tocEntries.map((e) => ({
        num: e.num,
        title: e.title,
        indent: e.indent,
        page: e.num === "1" ? 1 : (e.landmark ? measured.get(e.landmark) ?? 0 : 0),
      }));
      // entries whose landmark never landed inherit the next measured page
      for (let i = numbered.length - 1; i >= 0; i--) {
        if (numbered[i].page === 0) numbered[i].page = numbered[i + 1]?.page ?? 0;
      }
      return generateVbtReportWord(reportId, numbered.filter((e) => e.num === "1" || e.page > 0));
    }
  }
  return packed;
}

// ═══════════════════ Page furniture (shared with the sibling generators) ═══════════════════

// The header band — [ArunTech logo | company (blue) / Storage Tank / VACUUM
// BOX TESTING | client logo], the SAME arrangement as the VBT PDF, on every
// page. The band row is exactly HEADER.logoBoxH tall so the body starts at
// the shared content top.
function buildPageHeader(serviceLogo: DocImage | null, clientLogo: DocImage | null, clientName: string): Header {
  const logoBoxWPx = ptToPx(HEADER.logoBoxW) - 8;
  const logoBoxHPx = ptToPx(HEADER.logoBoxH) - 8;
  const ddd = { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" };
  const logoPar = (img: DocImage | null, fallback: string): Paragraph => {
    if (!img) {
      return new Paragraph({
        children: [new TextRun({ text: fallback, font: FONT_FAMILY, size: 14, color: "999999" })],
        alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
      });
    }
    const fit = fitBox(img.w, img.h, logoBoxWPx, logoBoxHPx);
    return new Paragraph({
      children: [new ImageRun({ data: img.buf, type: img.fmt, transformation: { width: Math.round(fit.w), height: Math.round(fit.h) } })],
      alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
    });
  };
  const logoBand = new Table({
    width: { size: contentWTwip, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [ptToTwip(HEADER.logoBoxW), contentWTwip - 2 * ptToTwip(HEADER.logoBoxW), ptToTwip(HEADER.logoBoxW)],
    borders: { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER, insideHorizontal: NO_BORDER, insideVertical: NO_BORDER },
    rows: [new TableRow({
      height: { value: ptToTwip(HEADER.logoBoxH), rule: "exact" as never },
      cantSplit: true,
      children: [
        new TableCell({
          children: [logoPar(serviceLogo, "ARUNTECH\nLogo")],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: ptToTwip(HEADER.logoBoxW), type: WidthType.DXA },
          borders: serviceLogo ? noBorders : { top: ddd, bottom: ddd, left: ddd, right: ddd },
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
        new TableCell({
          children: [
            new Paragraph({
              children: [new TextRun({ text: REPORT_COMPANY_NAME, font: FONT_FAMILY, size: Math.round(REPORT_COMPANY_FONT_PT * 2), bold: true, color: REPORT_COMPANY_BLUE.replace("#", "").toUpperCase() })],
              alignment: AlignmentType.CENTER,
              spacing: { after: ptToTwip(2), line: ptToTwip(REPORT_COMPANY_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
            new Paragraph({
              children: [new TextRun({ text: VBT_EQUIPMENT_LABEL, font: FONT_FAMILY, size: Math.round(REPORT_COMPANY_FONT_PT * 2), bold: true, color: "1F2937" })],
              alignment: AlignmentType.CENTER,
              spacing: { after: ptToTwip(2), line: ptToTwip(REPORT_COMPANY_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
            new Paragraph({
              children: [new TextRun({ text: VBT_REPORT_TITLE, font: FONT_FAMILY, size: Math.round(REPORT_TITLE_FONT_PT * 2), bold: true })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 0, line: ptToTwip(REPORT_TITLE_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
          ],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: contentWTwip - 2 * ptToTwip(HEADER.logoBoxW), type: WidthType.DXA },
          borders: noBorders,
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
        new TableCell({
          children: [logoPar(clientLogo, `${clientName.slice(0, 28)}\nClient Logo`)],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: ptToTwip(HEADER.logoBoxW), type: WidthType.DXA },
          borders: clientLogo ? noBorders : { top: ddd, bottom: ddd, left: ddd, right: ddd },
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
      ],
    })],
  });
  return new Header({ children: [logoBand] });
}

const pageFooter = () => new Footer({
  children: [new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 0, line: ptToTwip(PAGE.footerFontSize + 2), lineRule: LineRuleType.EXACT },
    children: [
      new TextRun({ text: "Page ", font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: "333333" }),
      new TextRun({ children: [PageNumber.CURRENT], font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: "333333" }),
    ],
  })],
});

// ── ToC page-number measurement: render the pass-one docx with soffice and
// locate each section heading's page via pdftotext landmarks. Falls back to
// blank numbers when the renderer is unavailable. ──
function measureTocPages(docx: Buffer, landmarks: string[]): Map<string, number> {
  const out = new Map<string, number>();
  let dir: string | null = null;
  try {
    dir = mkdtempSync(join(tmpdir(), "vbt-word-toc-"));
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
    const bodyStart = tocIdx >= 0 ? tocIdx + 1 : 1;
    for (const lm of landmarks) {
      for (let i = bodyStart; i < pages.length; i++) {
        if (pages[i].includes(lm)) { out.set(lm, i + 1); break; }
      }
    }
  } catch {
    // no renderer available — ToC prints without page numbers
  } finally {
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
  return out;
}
