// ─── RFET report — WORD (.docx) generator ───
// The editable counterpart of generateRfetReportPdf, built on the SHARED docx
// toolkit (word/docx-kit.ts) exactly like the Hardness Word generator: the
// same page furniture (logo band header on every page, "Page N" footer), the
// same section order as the PDF (front page → ToC → sections 1–15), the same
// table structures (light-blue headers, uniform single-line borders, fixed
// widths, vertically centred cells), rich-text Purpose blocks with their
// formatting preserved, one photograph per Tube Sheet page, the Legend Key
// row, the colour-coded register (white text on the black Plugged rows) and
// the two-per-page certificate slots. An IR block list is built from the
// same values the PDF uses, validated and corrected BEFORE the document is
// packed, and the ToC page numbers are measured from a rendered pass so the
// Word ToC matches the printed pages.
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
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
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
  fitInside,
  type PdfRtSeg,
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
import {
  normalizeRfetFormState,
  rfetInspectionSummary,
  rfetLegendColour,
  rfetRegisterColourKey,
  rfetRenderPurposeText,
  rfetActiveReferenceDocs,
  RFET_LEGEND_KEY,
  RFET_OBSERVATION_STANDARDS,
  RFET_TOC_ORDER,
  type RfetFormState,
  type RfetRegisterRow,
} from "@/lib/rfet-form";
import {
  PAGE,
  HEADER,
  FONTS,
  HEADING,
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
  par,
  pageBreak,
  spacer,
  keepWhole,
  textParCell,
  sectionHeading,
  mkRun,
  FONT_FAMILY,
  NO_BORDER,
  noBorders,
} from "@/lib/word/docx-kit";

const RFET_REPORT_TITLE = "EDDY CURRENT TESTING";
const FONT_SIZE_SUB = FONTS.sub;
const FONT_SIZE_BODY = FONTS.body;
const FILL_HEADER = "F1F4F9";
const CELL_LINE_H = FONTS.cellLineH;
const INFO_BORDER = "999999";

type RfetTocEntry = { num: string; title: string; indent: boolean; page: number };

async function loadDocImage(filePath: string): Promise<DocImage | null> {
  const buf = await loadEmbeddableImage(filePath);
  if (!buf) return null;
  const fmt = imageFormat(buf);
  if (!fmt) return null;
  const dims = imageSize(buf, null as never);
  if (!dims || dims.w <= 0 || dims.h <= 0) return null;
  return { buf, fmt, w: dims.w, h: dims.h };
}

function safeParse(json: string | null | undefined): unknown {
  if (!json) return {};
  try { return JSON.parse(json); } catch { return {}; }
}

// ═══════════════ RFET layout blocks (the PDF's geometry, Word units) ═══════════════

const usableWPt = PAGE.w - 2 * PAGE.margin;
const contentWTwip = DOCX.contentWTwip;

// two-column label/value table — the RFET PDF's exact maths (22 pt minimum
// rows, 13 pt lines, 5 pt padding), label width 0.38 of the usable width by
// default.
function twoColTable(rows: Array<[string, string]>, labelWPt = usableWPt * 0.38, valueAlign: Align = "left"): TableBlock {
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
        textParCell(l, { wTwip: labelW, fill: FILL_HEADER, bold: true }),
        textParCell(v, { wTwip: valueW, align: valueAlign }),
      ],
    };
  });
  return { kind: "table", colWidths: [labelW, valueW], rows: keepWhole(rowsSpec), borders: "grid" };
}

// generic data table with a light-blue header row + optional per-row fill /
// text colour (the colour-coded register and the observations table).
function dataTable(
  headers: string[],
  widthsPt: number[],
  rowsData: Array<{ cells: string[]; fill?: string; textDark?: boolean }>,
  opts: { align?: Align[]; minRowH?: number; repeatHeader?: boolean } = {},
): TableBlock {
  const widths = widthsPt.map(ptToTwip);
  widths[widths.length - 1] += contentWTwip - widths.reduce((a, b) => a + b, 0);
  const headLines = headers.map((h, c) => wrapLinesPt(h, widthsPt[c] - 2 * TABLE.cellPad, FONT_SIZE_BODY, true).length);
  const headH = Math.max(TABLE.minRowH, Math.max(...headLines) * CELL_LINE_H + 2 * TABLE.cellPad);
  const rows: RowSpec[] = [{
    header: opts.repeatHeader ?? true,
    exactHeightTwip: ptToTwip(headH),
    cells: headers.map((h, c) => textParCell(h, { wTwip: widths[c], fill: FILL_HEADER, bold: true, align: "center" })),
  }];
  for (const r of rowsData) {
    const lines = Math.max(...r.cells.map((cell, c) => wrapLinesPt(cell, widthsPt[c] - 2 * TABLE.cellPad, FONT_SIZE_BODY).length));
    const h = Math.max(opts.minRowH ?? TABLE.minRowH, lines * CELL_LINE_H + 2 * TABLE.cellPad);
    rows.push({
      exactHeightTwip: ptToTwip(h),
      cells: r.cells.map((cell, c) => ({
        ...textParCell(cell, { wTwip: widths[c], align: opts.align?.[c] }),
        ...(r.fill && r.fill.toUpperCase() !== "#FFFFFF" ? { fill: r.fill.replace("#", "").toUpperCase() } : {}),
        ...(r.textDark === false
          ? { children: [par([{ text: cell, sizeHalfPt: Math.round(FONT_SIZE_BODY * 2), color: "FFFFFF" }], { align: opts.align?.[c], lineTwip: ptToTwip(CELL_LINE_H) })] }
          : {}),
      }) as CellSpec),
    });
  }
  return { kind: "table", colWidths: widths, rows: keepWhole(rows), borders: "grid" };
}

// a bordered full-width image area of exact height (tube sheet pages, tube
// layout, calibration result, certificate image zones).
function imageArea(img: DocImage | null, areaHPt: number, borderHex = "DDDDDD", fitPadPt = 12): TableBlock {
  return {
    kind: "table",
    colWidths: [contentWTwip],
    borders: "grid",
    rows: [{
      exactHeightTwip: ptToTwip(areaHPt),
      cells: [{
        wTwip: contentWTwip,
        borderHex,
        children: img
          ? [{ kind: "image", img, maxWPt: usableWPt - fitPadPt, maxHPt: areaHPt - fitPadPt, align: "center" } as ImageBlock]
          : [{ kind: "par", runs: [{ text: "" }] }],
      }],
    }],
  };
}

// the header band (logo | company + title | logo) — identical to the PDF's
function buildPageHeader(serviceLogo: DocImage | null, clientLogo: DocImage | null, clientName: string, title: string): Header {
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
              spacing: { after: ptToTwip(4), line: ptToTwip(REPORT_COMPANY_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
            new Paragraph({
              children: [new TextRun({ text: title, font: FONT_FAMILY, size: Math.round(REPORT_TITLE_FONT_PT * 2), bold: true })],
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
          children: [logoPar(clientLogo, `${clientName.slice(0, 24)}\nClient Logo`)],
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
    dir = mkdtempSync(join(tmpdir(), "rfet-word-toc-"));
    const docxPath = join(dir, "measure.docx");
    const pdfPath = join(dir, "measure.pdf");
    writeFileSync(docxPath, docx);
    const r = spawnSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", dir, docxPath], { timeout: 90_000 });
    if (r.status !== 0 || !existsSync(pdfPath)) return out;
    const text = spawnSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (text.status !== 0) return out;
    const pages = (text.stdout as string).split("\f");
    // scan only the pages AFTER the ToC — every heading also appears as a
    // ToC row, which would otherwise match its own entry (all numbers = 2).
    const bodyStart = Math.min(
      pages.findIndex((p) => p.includes("TABLE OF CONTENTS")) + 2,
      pages.length,
    );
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

// ═══ Entry point ═══
export async function generateRfetReportWord(
  reportId: string,
  tocData?: Array<{ num: string; title: string; indent: boolean; page: number }>,
): Promise<Buffer> {
  const report = await db.rfetInspection.findUnique({
    where: { id: reportId },
    include: {
      client: { select: { id: true, name: true, logoPath: true, contactName: true, contactPhone: true, contactEmail: true, address: true } },
      plant: { select: { id: true, name: true, location: true } },
      photos: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    },
  });
  if (!report) throw new Error(`RFET report not found: ${reportId}`);
  const state: RfetFormState = normalizeRfetFormState(safeParse(report.formState));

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

  const fmtDMY = (d: string | Date | null | undefined): string => {
    if (!d) return "";
    try {
      const dt = typeof d === "string" ? new Date(d) : d;
      if (Number.isNaN(dt.getTime())) return String(d);
      return `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")}/${dt.getFullYear()}`;
    } catch { return String(d); }
  };

  const body: Block[] = [];
  const afterGap = () => body.push(spacer(TABLE.blockGap + 2));

  // ── helpers shared by the section builders ──
  const richBlocksToBody = (texts: string[], gapAfter = 12): void => {
    const lineH = ptToTwip(FONT_SIZE_BODY * 1.4);
    for (const t of texts) {
      if (!t.trim()) continue;
      const segs: PdfRtSeg[] | null = parseRt1(t);
      if (segs && segs.length > 0) {
        // rt1 → Word runs: one paragraph per RT1 paragraph (lb = list break)
        let paraRuns: RunSpec[] = [];
        const flush = () => {
          if (paraRuns.length === 0) return;
          body.push(par(paraRuns, { lineTwip: ptToTwip(CELL_LINE_H + 1), afterTwip: ptToTwip(6) }));
          paraRuns = [];
        };
        for (const seg of segs) {
          if (seg.lb === "ol" || seg.lb === "ul") flush();
          if (seg.t?.includes("\n")) {
            const chunks = seg.t.split("\n");
            chunks.forEach((chunk, ci) => {
              paraRuns.push({
                text: chunk,
                bold: seg.b, italics: seg.i, underline: seg.u,
                color: seg.c ? seg.c.replace("#", "").toUpperCase() : undefined,
                highlight: seg.h, sizeHalfPt: Math.round(FONT_SIZE_BODY * 2),
              });
              if (ci < chunks.length - 1) flush();
            });
          } else {
            paraRuns.push({
              text: seg.t ?? "",
              bold: seg.b, italics: seg.i, underline: seg.u,
              color: seg.c ? seg.c.replace("#", "").toUpperCase() : undefined,
              highlight: seg.h, sizeHalfPt: Math.round(FONT_SIZE_BODY * 2),
            });
          }
        }
        flush();
        body.push(spacer(gapAfter / 4));
      } else {
        for (const line of t.split("\n")) {
          body.push(par([{ text: line }], { lineTwip: ptToTwip(CELL_LINE_H + 1), afterTwip: ptToTwip(6) }));
        }
        body.push(spacer(gapAfter / 4));
      }
    }
  };

  // ═══ PAGE 1 — FRONT PAGE (General Information) ═══
  const clientDetails = [
    report.client.contactName, report.client.contactPhone,
    report.client.contactEmail, report.client.address,
  ].map((x) => String(x ?? "").trim()).filter(Boolean).join("  ·  ");
  const infoRows: Array<[string, string]> = (buildFrontPageInfoRows({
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
  } as unknown as FrontPageInfoReport)) as Array<[string, string]>;

  body.push(twoColTable(infoRows.map(([l, v]) => [l, String(v ?? "").trim() || "—"])));
  const primaryPhoto = photosIn("PRIMARY")[0] ?? null;
  const primaryBuf = primaryPhoto ? await loadPhoto(primaryPhoto.id) : null;
  if (primaryBuf) {
    body.push(imageArea(primaryBuf, 220));
  }
  // sign-off strip — the three signatory blocks (Prepared / Reviewed / Approved)
  const signRows: Array<[string, string]> = [
    ["Prepared By", [state.signPrepared.name || "—", state.signPrepared.designation || "—", `Date: ${fmtDMY(state.signPrepared.date) || "—"}`].join("  ·  ")],
    ["Reviewed By", [state.signReviewed.name || REVIEWED_BY_NAME, state.signReviewed.designation || REVIEWED_BY_DESIGNATION, `Date: ${fmtDMY(state.signReviewed.date) || "—"}`].join("  ·  ")],
    ["Approved By", [state.signApproved.name || "—", state.signApproved.designation || "—", `Date: ${report.approvedAt ? fmtDMY(report.approvedAt) : "—"}`].join("  ·  ")],
  ];
  body.push(twoColTable(signRows));
  body.push(pageBreak());

  // ═══ PAGE 2 — TABLE OF CONTENTS (numbers measured in pass two) ═══
  body.push(par([{ text: "TABLE OF CONTENTS", bold: true, sizeHalfPt: 26 }], {
    align: "center", lineTwip: ptToTwip(18), afterTwip: ptToTwip(10), keepNext: true,
  }));
  // The SAME row list the PDF's ToC prints: "1. General Information" first,
  // then every recorded section in order. Page numbers come from the
  // measuring pass; entries whose landmark never landed inherit the page of
  // the NEXT measured entry (sub-headings share their parent's page).
  const measuredToc = tocData && tocData.length > 0 ? tocData : null;
  const tocEntries: RfetTocEntry[] = measuredToc ?? [
    { num: "1", title: "General Information", indent: false, page: 1 },
    ...RFET_TOC_ORDER.filter((e) => e.num !== "1").map((e) => ({ num: e.num, title: e.title, indent: !!e.indent, page: 0 })),
  ];
  const tocLandmarks = RFET_TOC_ORDER.map((e) => `${e.num}. ${e.title}`);
  for (const e of tocEntries) {
    body.push({
      kind: "par",
      runs: [
        { text: `${e.indent ? "        " : ""}${e.num}. ${e.title}`, bold: !e.indent, sizeHalfPt: 22 },
        { text: "\t", sizeHalfPt: 22 },
        { text: e.page > 0 ? String(e.page) : "", bold: !e.indent, sizeHalfPt: 22 },
      ],
      lineTwip: ptToTwip(15),
      afterTwip: ptToTwip(6),
      indentLeftTwip: e.indent ? ptToTwip(16) : undefined,
      tabStop: { positionTwip: contentWTwip - ptToTwip(6), leader: "dot" },
    } as ParBlock);
  }
  body.push(pageBreak());

  // ═══ 1. RESULTS AND CONCLUSIONS ═══
  body.push(sectionHeading("1. Results and Conclusions"));
  body.push(twoColTable([
    ["Scope Completed", state.scopeCompleted],
    ["Findings", state.findings],
    ["Coverage Limitations", state.coverageLimitations],
    ["Conclusion", state.conclusion],
  ], usableWPt * 0.24, "both"));
  afterGap();

  // ═══ 2. OBSERVATIONS ═══
  body.push(sectionHeading("2. Observations"));
  {
    const rowsData = RFET_OBSERVATION_STANDARDS.map((sd, i) => {
      const colour = rfetLegendColour(sd.colourKey);
      const qty = state.observationQuantities[sd.key] ?? "";
      return {
        cells: [String(i + 1), sd.description, colour?.label ?? "", qty || (sd.colourKey === "PLUGGED" ? "-" : "")],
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
    body.push(dataTable(
      ["Sl.No.", "Description", "Color", "Quantity"],
      [usableWPt * 0.10, usableWPt * 0.50, usableWPt * 0.20, usableWPt * 0.20],
      rowsData,
      { align: ["center", "left", "center", "center"] },
    ));
  }
  afterGap();

  // ═══ 3. INSPECTION SUMMARY ═══
  body.push(sectionHeading("3. Inspection Summary"));
  {
    const summary = rfetInspectionSummary(state);
    const rowsData = summary.map((r) => {
      const isCountRow = r.description === "Total No. of Tubes" || r.description === "Inspected Tubes";
      const colour = rfetLegendColour(r.colourKey);
      const isPng = r.colourKey === "PNG";
      return {
        cells: [r.description, isPng ? "X" : "", r.quantity !== "-" ? r.quantity : "", r.percentage],
        fill: "#FFFFFF",
        textDark: true,
        dotHex: isCountRow ? undefined : colour?.hex ?? "#FFFFFF",
      };
    });
    // The Color Coding column = a small coloured circle + optional marker —
    // rendered as a coloured ● glyph (the Word twin of the PDF's dot).
    const rowsSpec: RowSpec[] = [{
      header: true,
      cells: ["Description", "Color Coding", "No. of Tubes", "Percentage (%)"].map((h, c) =>
        textParCell(h, { wTwip: ptToTwip(usableWPt * [0.40, 0.22, 0.19, 0.19][c]), fill: FILL_HEADER, bold: true, align: "center" })),
    }];
    const widths = [0.40, 0.22, 0.19, 0.19].map((k) => ptToTwip(usableWPt * k));
    widths[widths.length - 1] += contentWTwip - widths.reduce((a, b) => a + b, 0);
    for (const r of rowsData) {
      rowsSpec.push({
        cells: [
          textParCell(r.cells[0], { wTwip: widths[0] }),
          {
            wTwip: widths[1],
            children: [par(
              [
                { text: "● ", color: (r.dotHex ?? "#FFFFFF").replace("#", "").toUpperCase(), sizeHalfPt: Math.round(FONT_SIZE_BODY * 2) },
                ...(r.cells[1] ? [{ text: r.cells[1], sizeHalfPt: Math.round(FONT_SIZE_BODY * 2) } as RunSpec] : []),
              ],
              { align: "center", lineTwip: ptToTwip(CELL_LINE_H) },
            )],
          },
          textParCell(r.cells[2], { wTwip: widths[2], align: "center" }),
          textParCell(r.cells[3], { wTwip: widths[3], align: "center" }),
        ],
      });
    }
    body.push({ kind: "table", colWidths: widths, rows: keepWhole(rowsSpec), borders: "grid" });
  }
  afterGap();

  // ═══ 4. EQUIPMENT – TUBE – EXAMINATION DETAILS ═══
  body.push(sectionHeading("4. Equipment – Tube – Examination Details"));
  body.push(twoColTable([
    ["Equipment Tag.No.", state.equipment.equipmentTagNo],
    ["Equipment Description", state.equipment.equipmentDescription],
    ["Tube Material", state.equipment.tubeMaterial],
    ["Tube Outside Diameter", state.equipment.tubeOutsideDiameter ? `${state.equipment.tubeOutsideDiameter} mm` : ""],
    ["Tube Wall Thickness", state.equipment.tubeWallThickness ? `${state.equipment.tubeWallThickness} mm` : ""],
    ["Tube Length", state.equipment.tubeLength ? `${state.equipment.tubeLength} mm` : ""],
    ["Total No. of Tubes", state.equipment.totalNoOfTubes],
  ]));
  afterGap();

  // ═══ 5. INSTRUMENT USED (+ the two instrument images inside the table) ═══
  body.push(sectionHeading("5. Instrument Used"));
  body.push(twoColTable([
    ["Instrument Make & Model", state.instrument.instrumentMakeModel],
    ["Software Details", state.instrument.softwareDetails],
    ["Instrument Sl.No.", state.instrument.instrumentSlNo],
    ["Probe Used", state.instrument.probeUsed],
    ["Probe Sl.No.", state.instrument.probeSlNo],
    ["Probe Diameter", /^\d+(\.\d+)?$/.test(state.instrument.probeDiameter.trim()) ? `${state.instrument.probeDiameter.trim()} mm` : state.instrument.probeDiameter],
    ["Length of Probe", /^\d+(\.\d+)?$/.test(state.instrument.lengthOfProbe.trim()) ? `${state.instrument.lengthOfProbe.trim()} m` : state.instrument.lengthOfProbe],
  ]));
  {
    const instrumentPhoto = photosIn("INSTRUMENT")[0] ?? null;
    const uploadedBuf = instrumentPhoto ? await loadPhoto(instrumentPhoto.id) : null;
    let standardBuf: DocImage | null = null;
    const stdPath = join(process.cwd(), "public", "rfet", "instrument-olympus-ms5800.png");
    if (existsSync(stdPath)) {
      try { standardBuf = await loadDocImage(stdPath); } catch { standardBuf = null; }
    }
    if (standardBuf || uploadedBuf) {
      // two equal side-by-side bordered image cells with a real gap
      const cellWPt = (usableWPt - 14) / 2;
      const imgRow: RowSpec = {
        exactHeightTwip: ptToTwip(210),
        cells: [
          {
            wTwip: ptToTwip(cellWPt), borderHex: "999999",
            children: standardBuf ? [{ kind: "image", img: standardBuf, maxWPt: cellWPt - 12, maxHPt: 198, align: "center" } as ImageBlock] : [{ kind: "par", runs: [{ text: "" }] }],
          },
          { wTwip: ptToTwip(14), children: [{ kind: "par", runs: [{ text: "" }] }] },
          {
            wTwip: ptToTwip(cellWPt), borderHex: "999999",
            children: uploadedBuf ? [{ kind: "image", img: uploadedBuf, maxWPt: cellWPt - 12, maxHPt: 198, align: "center" } as ImageBlock] : [{ kind: "par", runs: [{ text: "" }] }],
          },
        ],
      };
      body.push({
        kind: "table",
        colWidths: [ptToTwip(cellWPt), ptToTwip(14), ptToTwip(cellWPt)],
        rows: [imgRow],
        borders: "none",
      });
      body.push(par(
        [
          { text: "Standard Instrument", sizeHalfPt: Math.round(10 * 2), color: "666666" },
          { text: "                                                  ", sizeHalfPt: Math.round(10 * 2) },
          { text: "Your Instrument Photo", sizeHalfPt: Math.round(10 * 2), color: "666666" },
        ],
        { align: "center", lineTwip: ptToTwip(13), afterTwip: 0 },
      ));
    }
  }
  afterGap();

  // ═══ 6. PURPOSE — the rich-text block with its formatting ═══
  body.push(sectionHeading("6. Purpose"));
  richBlocksToBody([
    rfetRenderPurposeText(state.purposeText1, state),
  ]);
  // Additional remarks (purposeText2) and the Optional Image After Purpose
  // were REMOVED per client request — nothing extra prints after the
  // Purpose text and no placeholder block is left behind.
  afterGap();

  // ═══ 7. TUBE SHEET PHOTOGRAPHS — ONE per page with the section heading ═══
  {
    const sheetPhotos = photosIn("TUBESHEET");
    let seq = 0;
    for (const p of sheetPhotos) {
      const buf = await loadPhoto(p.id);
      if (!buf) continue;
      seq += 1;
      body.push(pageBreak());
      if (seq === 1) body.push(sectionHeading("7. Tube Sheet Photographs"));
      body.push(par([{ text: `Figure ${seq}`, bold: true, sizeHalfPt: Math.round(FONT_SIZE_BODY * 2) }],
        { align: "center", lineTwip: ptToTwip(CELL_LINE_H), keepNext: true }));
      const cap = (p.caption ?? "").trim();
      if (cap) {
        body.push(par([{ text: cap, sizeHalfPt: Math.round(FONT_SIZE_BODY * 2) }],
          { align: "center", lineTwip: ptToTwip(CELL_LINE_H), keepNext: true }));
      }
      // heading (24 pt) + figure line + caption line + padding must fit
      // above the image area on the SAME page (no spilled near-empty pages)
      body.push(imageArea(buf, PAGE.contentBottom - HEADER.contentTop - 108));
    }
    void seq;
  }

  // ═══ 8. TUBE IDENTIFICATION AND NUMBERING CONVENTION — only FILLED fields ═══
  body.push(pageBreak());
  body.push(sectionHeading("8. Tube Identification and Numbering Convention"));
  {
    const ti = state.tubeIdentification;
    const rows = ([
      ["Inspection viewing face", ti.inspectionViewingFace],
      ["Tube Numbering", ti.tubeNumbering],
      ["Row Numbering", ti.rowNumbering],
      ["Column Numbering", ti.columnNumbering],
    ] as Array<[string, string]>).filter(([, v]) => v.trim() !== "");
    if (rows.length === 0) {
      body.push(par([{ text: "Not filled in — no numbering convention selected.", italics: true, sizeHalfPt: Math.round(FONT_SIZE_BODY * 2), color: "666666" }],
        { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(14) }));
    } else {
      body.push(twoColTable(rows, usableWPt * 0.42));
    }
  }
  afterGap();

  // ═══ 9. TUBE INSPECTION — 9.1 Legend Key + 9.2 Result Register ═══
  body.push(sectionHeading("9. Tube Inspection"));
  body.push(par([{ text: "9.1 Legend Key", bold: true, sizeHalfPt: Math.round(FONT_SIZE_BODY * 2) }],
    { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(8), keepNext: true }));
  {
    // one row of seven colour swatches — labels INSIDE, white on dark fills
    const n = RFET_LEGEND_KEY.length;
    const gap = ptToTwip(4);
    const cellW = Math.floor((contentWTwip - (n - 1) * gap) / n);
    const row: RowSpec = {
      cells: RFET_LEGEND_KEY.map((c) => ({
        wTwip: cellW,
        fill: c.hex.replace("#", "").toUpperCase(),
        children: [par(
          [{ text: c.key === "PNG" ? "X" : c.key === "PLUGGED" ? "Plugged" : c.label, bold: true, sizeHalfPt: 18, color: c.textDark === false ? "FFFFFF" : "000000" }],
          { align: "center", lineTwip: ptToTwip(11) },
        )],
      })),
      exactHeightTwip: ptToTwip(26),
    };
    const widths = RFET_LEGEND_KEY.map(() => cellW);
    widths[0] += contentWTwip - (cellW * n + gap * (n - 1));
    body.push({
      kind: "table",
      colWidths: widths.flatMap((w, i) => (i < n - 1 ? [w, gap] : [w])),
      rows: [{
        cells: RFET_LEGEND_KEY.flatMap((c, i) => {
          const cell = row.cells[i];
          return i < n - 1
            ? [cell, { wTwip: gap, children: [{ kind: "par", runs: [{ text: "" }] }] }]
            : [cell];
        }),
        exactHeightTwip: ptToTwip(26),
      }],
      borders: "grid",
    });
    // caption below PNG only (Plugged reads inside its swatch)
    body.push(par([{ text: "Probe Not Going (X)", sizeHalfPt: 17, color: "444444" }], { lineTwip: ptToTwip(11), afterTwip: ptToTwip(10) }));
  }
  body.push(par([{ text: "9.2 Tube-by-Tube Result Register", bold: true, sizeHalfPt: Math.round(FONT_SIZE_BODY * 2) }],
    { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(8), keepNext: true }));
  {
    const regRows = state.registerRows.map((r: RfetRegisterRow, i: number) => {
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
    body.push(dataTable(
      ["Sl.No.", "Row No. / Column No.", "Tube No.", "Result", "Observation"],
      [usableWPt * 0.09, usableWPt * 0.20, usableWPt * 0.16, usableWPt * 0.24, usableWPt * 0.31],
      regRows,
      { align: ["center", "center", "center", "center", "left"] },
    ));
  }
  afterGap();

  // ═══ 10. TUBE LAYOUT — full page ═══
  {
    const layoutPhoto = photosIn("TUBE_LAYOUT")[0] ?? null;
    const layoutBuf = layoutPhoto ? await loadPhoto(layoutPhoto.id) : null;
    if (layoutBuf) {
      body.push(pageBreak());
      body.push(sectionHeading("10. Tube Layout and Tube-by-Tube Results"));
      body.push(imageArea(layoutBuf, PAGE.contentBottom - HEADER.contentTop - 70));
    }
  }

  // ═══ 11. CALIBRATION STANDARD ═══
  body.push(pageBreak());
  body.push(sectionHeading("11. Calibration Standard"));
  body.push(twoColTable([
    ["Calibration Tube Standard", state.calibration.calibrationTubeStandard],
    ["Tube MOC", state.calibration.tubeMoc],
    ["Tube Outside Diameter", state.calibration.tubeOutsideDiameter ? `${state.calibration.tubeOutsideDiameter} mm` : ""],
    ["Tube Wall Thickness", state.calibration.tubeWallThickness ? `${state.calibration.tubeWallThickness} mm` : ""],
    ["Tube Length", state.calibration.tubeLength ? `${state.calibration.tubeLength} mm` : ""],
    ["Artificial Reflectors", state.calibration.artificialReflectors],
  ], usableWPt * 0.34));
  afterGap();

  // ═══ 12. CALIBRATION TUBE RESULTS — half-page image ═══
  {
    const calibPhoto = photosIn("CALIBRATION_RESULT")[0] ?? null;
    const calibBuf = calibPhoto ? await loadPhoto(calibPhoto.id) : null;
    if (calibBuf) {
      body.push(sectionHeading("12. Calibration Tube Results"));
      body.push(imageArea(calibBuf, 330));
    }
  }

  // ═══ 13. REFERENCE DOCUMENTS — active entries only (deleted ones excluded) ═══
  body.push(sectionHeading("13. Reference Documents"));
  body.push(dataTable(
    ["Sl.No.", "Reference Document"],
    [usableWPt * 0.12, usableWPt * 0.88],
    rfetActiveReferenceDocs(state).map((d, i) => ({ cells: [String(i + 1), d], fill: "#FFFFFF", textDark: true })),
    { align: ["center", "left"] },
  ));
  afterGap();

  // ═══ 14. PERSONNEL QUALIFICATION AND CERTIFICATION — plain white rows ═══
  body.push(sectionHeading("14. Personnel Qualification and Certification"));
  body.push(dataTable(
    ["Sl.No.", "Name", "Position", "Qualification"],
    [usableWPt * 0.10, usableWPt * 0.26, usableWPt * 0.28, usableWPt * 0.36],
    state.personnel.map((p, i) => ({ cells: [String(i + 1), p.name, p.position, p.qualification], fill: "#FFFFFF", textDark: true })),
    { align: ["center", "left", "left", "left"] },
  ));
  afterGap();

  // ═══ 15. CERTIFICATES — typed sub-sections, TWO slots per page ═══
  {
    const certTypes: Array<{ tocNum: string; sub: string; cat: string }> = [
      { tocNum: "15.1", sub: "ASNT NDT – RFET Level-3 Certificate", cat: "CERT_RFET_L3" },
      { tocNum: "15.2", sub: "RFET Level-2 Certificates", cat: "CERT_RFET_L2" },
      { tocNum: "15.3", sub: "RFET Instrument Calibration Certificate", cat: "CERT_RFET_INSTRUMENT" },
    ];
    const flow: Array<{ photo: { id: string; caption: string | null }; type: typeof certTypes[number] }> = [];
    for (const t of certTypes) {
      for (const photo of photosIn(t.cat)) flow.push({ photo, type: t });
    }
    if (flow.length > 0) {
      const pendingSubs = new Map(certTypes.map((t) => [t.tocNum, true]));
      // each slot: sub-heading band (first slot of a type) + "Certificate N"
      // line + caption line + the bordered image area — measured like the PDF
      const slotH = Math.floor((PAGE.contentBottom - HEADER.contentTop - 24) / 2) - 10;
      const areaH = Math.max(60, slotH - 46);
      let certSeq = 0;
      let idx = 0;
      const renderSlot = (item: typeof flow[number]) => {
        const type = item.type;
        if (pendingSubs.get(type.tocNum) === true) {
          pendingSubs.set(type.tocNum, false);
          body.push(par([{ text: `${type.tocNum} ${type.sub}`, bold: true, sizeHalfPt: Math.round(FONT_SIZE_SUB * 2) }],
            { lineTwip: ptToTwip(FONT_SIZE_SUB), afterTwip: ptToTwip(6), keepNext: true }));
        }
        certSeq += 1;
        const capText = (item.photo.caption ?? "").trim();
        const certHead = capText ? `Certificate ${certSeq} – ${capText}` : `Certificate ${certSeq}`;
        body.push(par([{ text: certHead, bold: true, sizeHalfPt: Math.round(FONT_SIZE_BODY * 2) }],
          { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(6), keepNext: true }));
        return loadPhoto(item.photo.id).then((buf) => {
          body.push(imageArea(buf, areaH));
        });
      };
      while (idx < flow.length) {
        body.push(pageBreak());
        await renderSlot(flow[idx]);
        if (idx + 1 < flow.length) {
          body.push(spacer(16));
          await renderSlot(flow[idx + 1]);
        }
        idx += 2;
      }
    }
  }
  // ═══ VALIDATION + CORRECTION — before the document is packed ═══
  const validation = validateAndCorrectBlocks(body);
  if (validation.corrections.length > 0) {
    console.warn("[rfet-docx] layout corrections applied:", validation.corrections);
  }

  const doc = new Document({
    styles: { default: { document: { run: { font: FONT_FAMILY, size: Math.round(FONT_SIZE_BODY * 2) } } } },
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
      headers: { default: buildPageHeader(serviceLogo, clientLogo, report.client.name, RFET_REPORT_TITLE) },
      footers: { default: pageFooter() },
      children: materialise(body),
    }],
  });

  const packed = Buffer.from(await Packer.toBuffer(doc));

  // Pass two — measure where each section heading landed and REGENERATE with
  // real ToC page numbers (only when the caller did not supply them).
  if (!tocData || tocData.length === 0) {
    const measured = measureTocPages(packed, tocLandmarks);
    if (measured.size > 0) {
      // every printed ToC row gets a page: direct landmark hit, or inherit
      // the next measured entry's page (sub-headings ride their parent's).
      const order = RFET_TOC_ORDER.map((e) => ({
        num: e.num,
        title: e.title,
        indent: !!e.indent,
        page: measured.get(`${e.num}. ${e.title}`) ?? 0,
      }));
      for (let i = order.length - 1; i >= 0; i--) {
        if (order[i].page === 0) order[i].page = order[i + 1]?.page ?? 0;
      }
      const numbered = [
        { num: "1", title: "General Information", indent: false, page: 1 },
        ...order.filter((e) => e.num !== "1" && e.page > 0),
      ];
      return generateRfetReportWord(reportId, numbered);
    }
  }
  return packed;
}
