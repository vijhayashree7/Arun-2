// ─── Hardness Testing report — WORD (.docx) generator ───
// The Word counterpart of generateHardnessReportPdf. BOTH generators read
// their page geometry, type scale, table column widths, photo-grid cells and
// certificate slots from the SHARED layout definition
// (src/lib/hardness-layout.ts), so the Word download and the PDF download
// are the same document — same section order, same page furniture, same
// table geometry, same image placement, same page breaks.
//
// Pipeline: an intermediate BLOCK list is built from the shared layout
// values, then a validation-and-correction pass fixes any layout defect
// (tables wider than the page, images outside their containers, missing
// cells in a row, duplicate page breaks, over-tall certificate slots) BEFORE
// the .docx is materialised — the download never carries an unvalidated
// layout. Only the Hardness module is touched.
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
  VerticalMergeType,
  WidthType,
} from "docx";
import { openSync as fontkitOpenSync } from "fontkit";
import { existsSync } from "fs";
import { join } from "path";
import { db } from "@/lib/db";
import {
  loadEmbeddableImage,
  findServiceLogo,
  imageSize,
  parseRt1,
  type PdfRtSeg,
} from "@/lib/pdf/pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
} from "@/lib/report-frontpage";
import {
  normalizeHardnessFormState,
  hardnessColumnAverage,
  hardnessInstrumentType,
  hardnessUnit,
  HARDNESS_MEASUREMENT_COLUMNS,
  HARDNESS_REFERENCE_DOCUMENTS,
  type HardnessFormState,
  type HardnessResultGroup,
} from "@/lib/hardness-form";
// The SHARED docx toolkit — IR block model, validation/correction pass and
// the docx materialiser live in word/docx-kit.ts (used by every report's
// Word generator), together with the shared layout definition.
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
  mkRun,
  textWidthPt,
  wrapLinesPt,
  imageFormat,
  safeParse,
  par,
  pageBreak,
  spacer,
  keepWhole,
  textParCell,
  sectionHeading,
  FONT_FAMILY,
  NO_BORDER,
  noBorders,
} from "@/lib/word/docx-kit";
import {
  PAGE,
  HEADER,
  REPORT_TITLE,
  FONTS,
  HEADING,
  TABLE,
  COLUMNS,
  PHOTO_GRID,
  CERTS,
  twoColLabelWidth,
  matrixWidths,
  photoGridGeometry,
  certSlotH,
  certImageAreaH,
  fitBox,
  ptToTwip,
  ptToPx,
  DOCX,
} from "@/lib/hardness-layout";

// ═══ Entry point ═══
export async function generateHardnessReportDocx(reportId: string): Promise<Buffer> {
  const report = await db.hardnessInspection.findUnique({
    where: { id: reportId },
    include: {
      client: { select: { id: true, name: true, logoPath: true } },
      photos: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    },
  });
  if (!report) throw new Error(`Hardness report not found: ${reportId}`);
  const state: HardnessFormState = normalizeHardnessFormState(safeParse(report.formState));

  const loadDocImage = async (filePath: string): Promise<DocImage | null> => {
    const buf = await loadEmbeddableImage(filePath);
    if (!buf) return null;
    const fmt = imageFormat(buf);
    if (!fmt) return null;
    const dims = imageSize(buf, null as never);
    if (!dims || dims.w <= 0 || dims.h <= 0) return null;
    return { buf, fmt, w: dims.w, h: dims.h };
  };
  const loadPhotoById = async (id: string): Promise<DocImage | null> => {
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

  // ── SHARED geometry (the same numbers the PDF generator uses) ──
  const usableWPt = PAGE.w - 2 * PAGE.margin;
  const headerTop = HEADER.contentTop;
  const contentBottom = PAGE.contentBottom;
  const grid = photoGridGeometry(usableWPt, headerTop, contentBottom);
  const stdCertSlot = certSlotH(headerTop, contentBottom);
  const certAreaH = certImageAreaH(stdCertSlot);
  const logoBoxWPt = HEADER.logoBoxW;
  const logoBoxHPt = HEADER.logoBoxH;

  // ═══ PAGE HEADER — logo | company + title | logo, NO borders (the PDF
  //     band has none), the exact shared font sizes, the band row exactly
  //     logoBoxH tall so the body starts at HEADER.contentTop. ═══
  const logoBoxWPx = ptToPx(logoBoxWPt) - 8;
  const logoBoxHPx = ptToPx(logoBoxHPt) - 8;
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
    width: { size: DOCX.contentWTwip, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [ptToTwip(logoBoxWPt), DOCX.contentWTwip - 2 * ptToTwip(logoBoxWPt), ptToTwip(logoBoxWPt)],
    borders: {
      top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER,
      insideHorizontal: NO_BORDER, insideVertical: NO_BORDER,
    },
    rows: [new TableRow({
      height: { value: ptToTwip(logoBoxHPt), rule: "exact" as never },
      cantSplit: true,
      children: [
        new TableCell({
          children: [logoPar(serviceLogo, "ARUNTECH\nLogo")],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: ptToTwip(logoBoxWPt), type: WidthType.DXA },
          borders: serviceLogo ? noBorders : { top: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, bottom: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, left: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, right: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" } },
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
              children: [new TextRun({ text: REPORT_TITLE, font: FONT_FAMILY, size: Math.round(REPORT_TITLE_FONT_PT * 2), bold: true })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 0, line: ptToTwip(REPORT_TITLE_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
          ],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: DOCX.contentWTwip - 2 * ptToTwip(logoBoxWPt), type: WidthType.DXA },
          borders: noBorders,
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
        new TableCell({
          children: [logoPar(clientLogo, `${report.client.name.slice(0, 24)}\nClient Logo`)],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: ptToTwip(logoBoxWPt), type: WidthType.DXA },
          borders: clientLogo ? noBorders : { top: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, bottom: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, left: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, right: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" } },
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
      ],
    })],
  });
  const pageHeader = new Header({ children: [logoBand] });
  const pageFooter = new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 0, line: ptToTwip(PAGE.footerFontSize + 2), lineRule: LineRuleType.EXACT },
      children: [
        new TextRun({ text: "Page ", font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: "333333" }),
        new TextRun({ children: [PageNumber.CURRENT], font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: "333333" }),
      ],
    })],
  });

  // ═══ BODY — block list, then validate & correct, then materialise ═══
  const body: Block[] = [];
  const afterTableGap = HEADING.advance - FONTS.sub; // the PDF's post-table y advance (16 pt)

  const unitStr = hardnessUnit(state);
  const unitSuffix = unitStr ? ` (${unitStr})` : "";

  // ── two-column label/value table — the shared width formula with the
  //    SAME Carlito metrics the PDF measures ──
  const twoColTable = (rows: Array<[string, string]>, labelWArg?: number): TableBlock => {
    const longest = Math.max(...rows.map(([l]) => textWidthPt(l, FONTS.table, true)));
    const labelWpt = labelWArg ?? twoColLabelWidth(longest, usableWPt);
    const labelW = ptToTwip(labelWpt);
    const valueW = DOCX.contentWTwip - labelW;
    // row heights mirror the PDF: enough EXACT-13pt lines, minimum 22 pt
    const rowsSpec = rows.map(([l, v]) => {
      const lines = Math.max(
        wrapLinesPt(l, labelWpt - 2 * TABLE.cellPad, FONTS.table, true).length,
        wrapLinesPt(v, usableWPt - labelWpt - 2 * TABLE.cellPad, FONTS.table).length,
      );
      const h = Math.max(TABLE.minRowH, lines * FONTS.cellLineH + 2 * TABLE.cellPad);
      return {
        exactHeightTwip: ptToTwip(h),
        cells: [
          textParCell(l, { wTwip: labelW, fill: "F1F4F9", bold: true }),
          textParCell(v, { wTwip: valueW }),
        ],
      };
    });
    return { kind: "table", colWidths: [labelW, valueW], rows: keepWhole(rowsSpec), borders: "grid" };
  };

  // ── generic data table with a light-blue header row ──
  const dataTable = (
    headers: string[],
    widthsPt: number[],
    rowsData: Array<{ cells: string[] }>,
    opts: { align?: Align[]; minRowH?: number } = {},
  ): TableBlock => {
    const widths = widthsPt.map(ptToTwip);
    widths[widths.length - 1] += DOCX.contentWTwip - widths.reduce((a, b) => a + b, 0);
    const headLines = headers.map((h, c) => wrapLinesPt(h, widthsPt[c] - 2 * TABLE.cellPad, FONTS.table, true).length);
    const headH = Math.max(TABLE.minRowH, Math.max(...headLines) * FONTS.cellLineH + 2 * TABLE.cellPad);
    const rows: RowSpec[] = [{
      header: true,
      exactHeightTwip: ptToTwip(headH),
      cells: headers.map((h, c) => textParCell(h, {
        wTwip: widths[c], fill: "F1F4F9", bold: true, align: "center",
      })),
    }];
    for (const r of rowsData) {
      const lines = Math.max(...r.cells.map((cell, c) => wrapLinesPt(cell, widthsPt[c] - 2 * TABLE.cellPad, FONTS.table).length));
      const h = Math.max(opts.minRowH ?? TABLE.minRowH, lines * FONTS.cellLineH + 2 * TABLE.cellPad);
      rows.push({
        exactHeightTwip: ptToTwip(h),
        cells: r.cells.map((cell, c) => textParCell(cell, { wTwip: widths[c], align: opts.align?.[c] })),
      });
    }
    return { kind: "table", colWidths: widths, rows: keepWhole(rows), borders: "grid" };
  };

  // ═══ 1. ITEM DESCRIPTION DETAILS ═══
  body.push(sectionHeading("1. Item Description Details"));
  body.push(dataTable(
    ["Item Tag. No.", "Item Description", "Item MOC"],
    [usableWPt * COLUMNS.item.tag, usableWPt * COLUMNS.item.desc, usableWPt * (1 - COLUMNS.item.tag - COLUMNS.item.desc)],
    state.items.map((it) => ({ cells: [it.itemTagNo, it.itemDescription, it.itemMoc] })),
    { align: ["left", "left", "left"] },
  ));
  body.push(spacer(TABLE.blockGap + 2));

  // ═══ 2. INSTRUMENT USED ═══
  body.push(sectionHeading("2. Instrument Used"));
  body.push(twoColTable([
    ["Instrument Make & Model", state.instrument.makeModel],
    ["Instrument Sl. No.", state.instrument.slNo],
    ["Type of Instrument", hardnessInstrumentType(state)],
  ]));
  body.push(spacer(TABLE.blockGap + 2));

  // ═══ 3. HARDNESS TESTING METHOD IMAGES — the 2 × 3 shared grid ═══
  // Rows keep the STANDARD full-page cell height everywhere (the PDF's
  // invariant), each photograph inside ONE bordered cell (caption strip
  // above the image), a real 12 pt gap between cells, up to six per page.
  body.push(sectionHeading("3. Hardness Testing Method Images"));
  {
    const methodPhotos = photosIn("METHOD");
    if (methodPhotos.length === 0) {
      body.push(par(
        [{ text: "No method photographs uploaded yet.", italics: true, sizeHalfPt: Math.round(FONTS.body * 2), color: "2B2B2B" }],
        { lineTwip: ptToTwip(FONTS.cellLineH), afterTwip: ptToTwip(30 - FONTS.cellLineH) },
      ));
    } else {
      const bufs = await Promise.all(methodPhotos.map((p) => loadPhotoById(p.id)));
      const photoCell = (img: DocImage | null, photo: { caption: string | null } | undefined, figNo: number, wTwip: number): CellSpec => {
        const kids: (ParBlock | ImageBlock)[] = [];
        kids.push(par(
          [{ text: `Figure ${figNo}`, bold: true, sizeHalfPt: Math.round(FONTS.body * 2), color: PHOTO_GRID.captionColor.replace("#", "").toUpperCase() }],
          { align: "center", lineTwip: ptToTwip(FONTS.cellLineH) },
        ));
        const cap = (photo?.caption ?? "").trim();
        if (cap) {
          kids.push(par(
            [{ text: cap, sizeHalfPt: Math.round(FONTS.body * 2), color: PHOTO_GRID.captionColor.replace("#", "").toUpperCase() }],
            { align: "center", lineTwip: ptToTwip(FONTS.cellLineH) },
          ));
        }
        if (img) {
          kids.push({
            kind: "image", img,
            maxWPt: grid.cellW - 16, maxHPt: grid.photoBoxH - 12,
            align: "center",
          });
        }
        return {
          wTwip, children: kids,
          borderHex: PHOTO_GRID.borderColor.replace("#", "").toUpperCase(),
        };
      };
      const gapW = ptToTwip(PHOTO_GRID.gapX);
      for (let i = 0; i < methodPhotos.length; i += PHOTO_GRID.cols) {
        const cells: CellSpec[] = [photoCell(bufs[i], methodPhotos[i], i + 1, ptToTwip(grid.cellW))];
        if (i + 1 < methodPhotos.length) {
          cells.push(photoCell(bufs[i + 1], methodPhotos[i + 1], i + 2, ptToTwip(grid.cellW)));
        } else {
          cells.push({ wTwip: ptToTwip(grid.cellW), children: [{ kind: "par", runs: [{ text: "" }] }], borderHex: undefined });
        }
        // middle column = the real gap between the two photo cells
        const row: RowSpec = { cells: [cells[0], { wTwip: gapW, children: [{ kind: "par", runs: [{ text: "" }] }], borderHex: undefined }, cells[1]], exactHeightTwip: ptToTwip(grid.stdRowH) };
        body.push({ kind: "table", colWidths: [ptToTwip(grid.cellW), gapW, ptToTwip(grid.cellW)], rows: [row], borders: "none" });
        if (i + PHOTO_GRID.cols < methodPhotos.length) body.push(spacer(PHOTO_GRID.gapY));
      }
    }
  }
  body.push(spacer(TABLE.blockGap));

  // ═══ 4. INSPECTION SUMMARY ═══
  body.push(sectionHeading("4. Inspection Summary"));
  body.push(twoColTable([
    ["MOC", state.summary.moc],
    ["Acceptance Criteria", state.summary.acceptanceCriteria],
    ["Value", [state.summary.acceptanceValue, unitStr].filter(Boolean).join(" ")],
  ]));
  body.push(spacer(TABLE.blockGap));

  // 4b/4c — the readings matrix: ONE bordered grid per joint, the shared
  // column widths, identification cells spanning the joint's reading rows,
  // ONE joint-level Result spanning rows AND the Average row, white Average
  // row (exactly the PDF — no fill), whole blocks kept on one page.
  {
    const { widths: mWidths, measW } = matrixWidths(usableWPt);
    const mWidthsTw = mWidths.map(ptToTwip);
    const idW = mWidths[0], descW = mWidths[1], jointW = mWidths[2];
    const resultW2 = mWidths[mWidths.length - 1];
    const headLines = [
      "Sl.No.", "Description", "Joint No.",
      ...HARDNESS_MEASUREMENT_COLUMNS.map((c) => `${c.label}${unitSuffix}`),
      "Result",
    ].map((h, c) => wrapLinesPt(h, mWidths[c] - 2 * TABLE.cellPad, FONTS.matrixHead, true).length);
    const headH = Math.max(
      TABLE.matrixMinRowH,
      Math.max(...headLines) * FONTS.matrixHeadLineH + 2 * TABLE.cellPad,
    );
    const matrixHeaderRow = (): RowSpec => ({
      header: true,
      exactHeightTwip: ptToTwip(headH),
      cells: [
        "Sl.No.", "Description", "Joint No.",
        ...HARDNESS_MEASUREMENT_COLUMNS.map((c) => `${c.label}${unitSuffix}`),
        "Result",
      ].map((h, c) => textParCell(h, {
        wTwip: mWidthsTw[c], fill: "F1F4F9", bold: true, align: "center",
        sizeHalfPt: Math.round(FONTS.matrixHead * 2),
      }, ptToTwip(FONTS.matrixHeadLineH))),
    });
    // Every body row carries ALL grid positions with EXPLICIT vertical merges
    // (a rowSpan cell alone leaves the continuation rows without merge
    // markers and the Word grid collapses — the exact "extra lines /
    // distorted table" defect this rewrite exists to prevent).
    const emptyPar = (): ParBlock => ({ kind: "par", runs: [{ text: "" }] });
    const readingRow = (row: { values: Record<string, string> }, isFirst: boolean, group: HardnessResultGroup, readingCount: number): RowSpec => {
      const measLines = HARDNESS_MEASUREMENT_COLUMNS.map((c) =>
        wrapLinesPt(row.values[c.key] ?? "", measW - 2 * TABLE.cellPad, FONTS.table).length);
      const h = Math.max(TABLE.matrixMinRowH, Math.max(...measLines) * FONTS.cellLineH + 2 * TABLE.cellPad);
      const merge = isFirst ? VerticalMergeType.RESTART : VerticalMergeType.CONTINUE;
      const cells: CellSpec[] = [];
      if (isFirst) {
        cells.push(
          textParCell(group.slNo, { wTwip: mWidthsTw[0], align: "center", verticalMerge: merge }),
          textParCell(group.description, { wTwip: mWidthsTw[1], verticalMerge: merge }),
          textParCell(group.jointNo, { wTwip: mWidthsTw[2], align: "center", verticalMerge: merge }),
        );
      } else {
        cells.push(
          { children: [emptyPar()], wTwip: mWidthsTw[0], verticalMerge: merge },
          { children: [emptyPar()], wTwip: mWidthsTw[1], verticalMerge: merge },
          { children: [emptyPar()], wTwip: mWidthsTw[2], verticalMerge: merge },
        );
      }
      for (const col of HARDNESS_MEASUREMENT_COLUMNS) {
        cells.push(textParCell(row.values[col.key] ?? "", { wTwip: mWidthsTw[3], align: "center" }));
      }
      cells.push(textParCell(group.result ?? "", {
        wTwip: mWidthsTw[mWidthsTw.length - 1], align: "center", bold: true,
        verticalMerge: isFirst ? VerticalMergeType.RESTART : VerticalMergeType.CONTINUE,
      }));
      return { exactHeightTwip: ptToTwip(h), cells };
    };
    const averageRow = (group: HardnessResultGroup): RowSpec => ({
      exactHeightTwip: ptToTwip(TABLE.avgRowH),
      cells: [
        textParCell("Average", {
          wTwip: mWidthsTw[0] + mWidthsTw[1] + mWidthsTw[2], columnSpan: 3, bold: true,
        }),
        ...HARDNESS_MEASUREMENT_COLUMNS.map((col) => textParCell(
          hardnessColumnAverage(group, col.key),
          { wTwip: mWidthsTw[3], align: "center", bold: true },
        )),
        // the joint Result spans this row too — explicit continuation cell
        { children: [emptyPar()], wTwip: mWidthsTw[mWidthsTw.length - 1], verticalMerge: VerticalMergeType.CONTINUE },
      ],
    });
    for (const group of state.resultGroups) {
      const readings = group.readings.length > 0
        ? group.readings
        : [{ id: "", values: { pm1: "", haz1: "", weld: "", haz2: "", pm2: "" }, result: "" }];
      const rows: RowSpec[] = [matrixHeaderRow()];
      readings.forEach((row, ri) => {
        rows.push(readingRow(row, ri === 0, group, readings.length));
      });
      rows.push(averageRow(group));
      // keep-whole: every paragraph except those in the last row keeps with
      // the next — Word moves the entire joint block like the PDF does.
      for (let ri = 0; ri < rows.length - 1; ri++) {
        for (const c of rows[ri].cells) {
          for (const ch of c.children) if (ch.kind === "par") ch.keepNext = true;
        }
      }
      body.push({ kind: "table", colWidths: mWidthsTw, rows, borders: "grid" });
      body.push(spacer(TABLE.blockGap));
    }
  }

  // ═══ 5. PURPOSE — rich text, the same formatting model as the PDF ═══
  body.push(sectionHeading("5. Purpose"));
  {
    const segs: PdfRtSeg[] | null = parseRt1(state.purpose);
    const text = state.purpose?.trim() ? state.purpose : "";
    if (segs && segs.length > 0) {
      let listCounter = 0;
      let currentAlign: string | undefined;
      let paraRuns: RunSpec[] = [];
      const flush = () => {
        if (paraRuns.length === 0) return;
        const align: Align = currentAlign === "center" ? "center"
          : currentAlign === "right" ? "right"
          : currentAlign === "both" ? "both" : "left";
        body.push(par(paraRuns, { align, lineTwip: ptToTwip(FONTS.cellLineH + 1), afterTwip: ptToTwip(6) }));
        paraRuns = [];
      };
      for (const seg of segs) {
        if (seg.lb === "ol") { flush(); listCounter += 1; paraRuns = [{ text: `${listCounter}. ` }]; currentAlign = undefined; }
        if (seg.lb === "ul") { flush(); paraRuns = [{ text: "• " }]; currentAlign = undefined; }
        const align = seg.j === true ? "both" : seg.j === false ? "left" : seg.j;
        if (align !== undefined) currentAlign = align as string;
        const size = seg.s && seg.s > 0 ? Math.max(14, Math.round(FONTS.body * 2 * seg.s)) : Math.round(FONTS.body * 2);
        paraRuns.push({
          text: seg.t ?? "",
          bold: seg.b, italics: seg.i, underline: seg.u,
          color: seg.c ? seg.c.replace("#", "").toUpperCase() : undefined,
          highlight: seg.h, sizeHalfPt: size,
        });
        if (seg.t?.includes("\n")) flush();
      }
      flush();
    } else if (text) {
      for (const line of text.split("\n")) {
        body.push(par([{ text: line }], { lineTwip: ptToTwip(FONTS.cellLineH + 1), afterTwip: ptToTwip(6) }));
      }
    }
    body.push(spacer(TABLE.blockGap + 2));
  }

  // ═══ 6. CALIBRATION STANDARD ═══
  body.push(sectionHeading("6. Calibration Standard"));
  body.push(dataTable(
    ["Reference-standard parameter", "Verified record"],
    [usableWPt * COLUMNS.calibration.param, usableWPt * (1 - COLUMNS.calibration.param)],
    [
      { cells: ["Calibration Standard", state.calibration.calibrationStandard] },
      { cells: ["Calibration", state.calibration.calibration] },
      { cells: ["Acceptance Criteria", state.calibration.acceptanceCriteria] },
    ],
  ));
  body.push(spacer(TABLE.blockGap + 2));

  // ═══ 7. REFERENCE STANDARDS — the saved dynamic list, numbered bullets
  //     with the PDF's 22 pt hanging indent (deleted entries were removed
  //     from the list by the editor and never print) ═══
  body.push(sectionHeading("7. Reference Standards"));
  {
    const saved = state.referenceDocs.length > 0 ? state.referenceDocs : HARDNESS_REFERENCE_DOCUMENTS;
    saved.forEach((d, idx) => {
      const runs: RunSpec[] = [{ text: `${idx + 1}. `, bold: true }];
      runs.push({ text: d.title ?? "", bold: true });
      if (d.description) runs.push({ text: `: ${d.description}` });
      body.push(par(runs, {
        lineTwip: ptToTwip(FONTS.cellLineH),
        afterTwip: ptToTwip(4),
        indentLeftTwip: ptToTwip(22),
        indentHangingTwip: ptToTwip(22),
      }));
    });
    body.push(spacer(TABLE.blockGap));
  }

  // ═══ 8. PERSONNEL QUALIFICATION AND CERTIFICATION ═══
  body.push(sectionHeading("8. Personnel Qualification and Certification"));
  body.push(dataTable(
    ["Sl. No.", "Name", "Position", "Qualification"],
    [COLUMNS.personnel.sl, COLUMNS.personnel.name, COLUMNS.personnel.pos,
      usableWPt - COLUMNS.personnel.sl - COLUMNS.personnel.name - COLUMNS.personnel.pos],
    state.personnel.map((p, i) => ({ cells: [String(i + 1), p.name, p.position, p.qualification] })),
    { align: ["center", "left", "left", "left"] },
  ));
  body.push(spacer(TABLE.blockGap + 2));

  // ═══ 9. HARDNESS TESTER CALIBRATION CERTIFICATE — the shared half-page
  //     slots: bordered image area (exactly the PDF's #ddd rect), automatic
  //     "Certificate N" + caption ABOVE the image, two slots per page, a
  //     lone final certificate in the top slot ═══
  {
    const certs = photosIn("CERTIFICATE");
    if (certs.length > 0) {
      const bufs = await Promise.all(certs.map((p) => loadPhotoById(p.id)));
      const certSlotBlocks = (img: DocImage | null, caption: string, num: number, areaHPt: number): Block[] => {
        const out: Block[] = [];
        out.push(par(
          [{ text: `Certificate ${num}`, bold: true, sizeHalfPt: Math.round(FONTS.body * 2) }],
          { align: "center", lineTwip: ptToTwip(FONTS.cellLineH), keepNext: true, afterTwip: 0 },
        ));
        if (caption) {
          out.push(par(
            [{ text: caption, italics: true, sizeHalfPt: Math.round(FONTS.body * 2) }],
            { align: "center", lineTwip: ptToTwip(FONTS.cellLineH), keepNext: true, afterTwip: 0 },
          ));
        }
        // reserved caption zone even when blank — CERTS.captionH total
        out.push(spacer(Math.max(0, CERTS.captionH - FONTS.cellLineH)));
        // the bordered image area — ONE exact-height bordered row (the PDF's
        // #ddd rect), image fitted inside with the aspect ratio preserved
        out.push({
          kind: "table",
          colWidths: [DOCX.contentWTwip],
          borders: "grid",
          rows: [{
            exactHeightTwip: ptToTwip(areaHPt),
            cells: [{
              wTwip: DOCX.contentWTwip,
              borderHex: CERTS.areaBorder.replace("#", "").toUpperCase(),
              children: img
                ? [{ kind: "image", img, maxWPt: usableWPt - 12, maxHPt: areaHPt - 12, align: "center" } as ImageBlock]
                : [{ kind: "par", runs: [{ text: "" }] }],
            }],
          }],
        } as TableBlock);
        return out;
      };

      // The section heading rides the FIRST certificate page (the PDF prints
      // it wherever the first slot lands — mid-flow or on a fresh page; the
      // keep-together chain reproduces that without measuring the flow).
      body.push(par(
        [{ text: "Hardness Tester Calibration Certificate", bold: true, sizeHalfPt: Math.round(FONTS.sub * 2) }],
        { lineTwip: ptToTwip(FONTS.sub), afterTwip: ptToTwip(CERTS.sectionHeadingH - FONTS.sub), keepNext: true },
      ));
      // Slot 1 — placed in the current flow (keepNext keeps heading + slot
      // together when it does not fit; Word moves the block like the PDF).
      body.push(...certSlotBlocks(bufs[0], (certs[0].caption ?? "").trim(), 1, certAreaH));
      body.push(spacer(CERTS.gap));
      // Slots 2+ — fresh pages, TWO per page, identical shared geometry.
      let idx = 1;
      while (idx < certs.length) {
        body.push(pageBreak());
        body.push(...certSlotBlocks(bufs[idx], (certs[idx].caption ?? "").trim(), idx + 1, certAreaH));
        if (idx + 1 < certs.length) {
          body.push(spacer(CERTS.gap));
          body.push(...certSlotBlocks(bufs[idx + 1], (certs[idx + 1].caption ?? "").trim(), idx + 2, certAreaH));
        }
        idx += 2;
      }
    }
  }

  // ═══ VALIDATION + CORRECTION — before the document is packed ═══
  const validation = validateAndCorrectBlocks(body);
  if (validation.corrections.length > 0) {
    console.warn("[hardness-docx] layout corrections applied:", validation.corrections);
  }

  const doc = new Document({
    styles: {
      default: { document: { run: { font: FONT_FAMILY, size: Math.round(FONTS.body * 2) } } },
    },
    sections: [{
      properties: {
        page: {
          size: { width: DOCX.pageWTwip, height: DOCX.pageHTwip },
          margin: {
            top: ptToTwip(headerTop),       // body starts exactly at HEADER.contentTop
            right: DOCX.marginTwip,
            bottom: DOCX.bottomMarginTwip,  // content stops at PAGE.bottomMargin
            left: DOCX.marginTwip,
            header: ptToTwip(PAGE.margin),  // header band starts at the margin line
            footer: DOCX.footerTwip,        // "Page N" at the shared footer position
          },
        },
      },
      headers: { default: pageHeader },
      footers: { default: pageFooter },
      children: materialise(body),
    }],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
