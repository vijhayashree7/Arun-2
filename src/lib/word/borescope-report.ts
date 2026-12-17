// ─── Borescope Inspection Report — WORD (.docx) generator ───
// The editable counterpart of generateBorescopeReportPdf
// (src/lib/pdf/borescope-report.ts), built on the SHARED docx toolkit
// (word/docx-kit.ts). The same shared layout source (borescope-layout.ts)
// drives every page, table, grid and spacing measurement, so the Word
// export is the same document as the PDF:
//   • every page: the standard header band [ArunTech logo | company name +
//     BORESCOPE INSPECTION REPORT | client logo] and the "Page N" footer.
//   • page 1: cover — the information table and the Prepared By / Reviewed
//     By / Approved By sign-off (Name / Designation / Signature scan / Date).
//   • page 2+: TABLE OF CONTENTS — every main section and tube subsection
//     with dot-leader rows and page numbers measured from a rendered pass
//     (soffice + pdftotext, the same technique as the UT (GOV) Word export).
//   • sections 1-6: rich-text narratives, the two FIXED-label tables, the
//     tube layout photograph, and the per-tube subsections with the family's
//     6-per-page 2×3 image grid and automatic "Figure N" captions.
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
  WidthType,
} from "docx";
import { spawnSync } from "child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { db } from "@/lib/db";
import {
  loadEmbeddableImage,
  imageSize,
  findServiceLogo,
  parseRt1,
  sanitizeRt1Segs,
  type PdfRtSeg,
} from "@/lib/pdf/pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  fmtReportDateDMY,
} from "@/lib/report-frontpage";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "@/lib/reviewed-by";
// The SHARED docx toolkit — IR block model, validation/correction pass and
// the docx materialiser live in word/docx-kit.ts (used by every report's
// Word generator).
import {
  type Block,
  type ParBlock,
  type ImageBlock,
  type CellSpec,
  type RowSpec,
  type RunSpec,
  type Align,
  type DocImage,
  imageFormat,
  safeParse,
  FONT_FAMILY,
  NO_BORDER,
  noBorders,
  materialise,
  par,
  pageBreak,
  spacer,
  keepWhole,
  textParCell,
  wrapLinesPt,
  validateAndCorrectBlocks,
} from "./docx-kit";
// The SHARED layout definition — the same numbers the PDF generator uses.
import {
  PAGE,
  HEADER,
  FONTS,
  TABLE,
  COVER,
  PHOTO_GRID,
  TOC,
  photoGridGeometry,
  DOCX,
  ptToTwip,
  ptToPx,
  fitBox as layoutFitBox,
} from "@/lib/borescope-layout";
import {
  normalizeBorescopeFormState,
  borescopeTubeTitle,
  BORESCOPE_TUBE_DETAIL_FIELDS,
  BORESCOPE_INSTRUMENT_FIELDS,
  type BorescopeFormState,
} from "@/lib/borescope-form";

const BORESCOPE_REPORT_TITLE = "BORESCOPE INSPECTION REPORT";
const CONTENT_W_TW = DOCX.contentWTwip;

// ── ToC page-number measurement: render the pass-one docx with soffice and
// locate each section heading's page via pdftotext landmarks. Falls back to
// blank numbers when the renderer is unavailable. (The same technique the
// UT (GOV) Word export uses.)
function measureTocPages(docx: Buffer, landmarks: string[]): Map<string, number> {
  const out = new Map<string, number>();
  let dir: string | null = null;
  try {
    dir = mkdtempSync(join(tmpdir(), "borescope-word-toc-"));
    const docxPath = join(dir, "measure.docx");
    const pdfPath = join(dir, "measure.pdf");
    writeFileSync(docxPath, docx);
    const r = spawnSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", dir, docxPath], { timeout: 90_000 });
    if (r.status !== 0 || !existsSync(pdfPath)) return out;
    const text = spawnSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (text.status !== 0) return out;
    const pages = (text.stdout as string).split("\f");
    const tocIdx = pages.findIndex((p) => p.includes("TABLE OF CONTENTS"));
    if (tocIdx < 0) return out;
    // scan only the pages AFTER the ToC — every heading also appears as a
    // ToC row, which would otherwise match its own entry.
    for (const lm of landmarks) {
      for (let i = tocIdx + 1; i < pages.length; i++) {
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
export async function generateBorescopeReportWord(reportId: string): Promise<Buffer> {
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
    const fit = layoutFitBox(img.w, img.h, logoBoxWPx, logoBoxHPx);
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
              children: [new TextRun({ text: BORESCOPE_REPORT_TITLE, font: FONT_FAMILY, size: Math.round(REPORT_TITLE_FONT_PT * 2), bold: true })],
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
  // Built twice: pass 1 with blank ToC page numbers (measured via soffice),
  // pass 2 with the measured numbers. The body layout is identical in both
  // passes, so the measured numbers stay exact.
  const buildBody = async (pageMap: Map<string, number>): Promise<{ body: Block[]; landmarks: string[] }> => {
    const body: Block[] = [];
    const landmarks: string[] = [];

    const sectionHeading = (num: string, title: string): void => {
      body.push(par(
        [{ text: `${num}. ${title}`, bold: true, sizeHalfPt: Math.round(FONTS.sub * 2) }],
        { lineTwip: ptToTwip(FONTS.sub), afterTwip: ptToTwip(9), keepNext: true },
      ));
      landmarks.push(`${num}. ${title}`);
    };
    const tubeHeading = (num: string, title: string): void => {
      body.push(par(
        [{ text: `${num}  ${title}`, bold: true, sizeHalfPt: Math.round(FONTS.body * 2) }],
        { lineTwip: ptToTwip(FONTS.body), afterTwip: ptToTwip(6), keepNext: true },
      ));
      landmarks.push(`${num}  ${title}`);
    };
    const italicNote = (text: string): void => {
      body.push(par(
        [{ text, italics: true, sizeHalfPt: Math.round(FONTS.body * 2), color: "2B2B2B" }],
        { lineTwip: ptToTwip(FONTS.body * 1.28), afterTwip: ptToTwip(12) },
      ));
    };

    // ── Rich text — the PDF's drawRichText twin (RT1 segments preserved,
    //    justified like the PDF, list markers with the hanging indent) ──
    const pushRichText = (value: string): void => {
      const plain = (value ?? "").trim();
      if (!plain) return;
      const segs: PdfRtSeg[] | null = parseRt1(value);
      const rich = segs && segs.length > 0 ? sanitizeRt1Segs(segs) : null;
      if (rich) {
        let paraRuns: RunSpec[] = [];
        let currentAlign: Align = "both";
        let listCounter = 0;
        const flush = () => {
          if (paraRuns.length === 0) return;
          body.push(par(paraRuns, { align: currentAlign, lineTwip: ptToTwip(FONTS.body * 1.28), afterTwip: 0 }));
          paraRuns = [];
        };
        for (const seg of rich) {
          if (seg.lb === "ol") {
            flush();
            listCounter += 1;
            paraRuns = [{ text: `${listCounter}. ` }];
            currentAlign = "both";
          } else if (seg.lb === "ul") {
            flush();
            paraRuns = [{ text: "• " }];
            currentAlign = "both";
          }
          const a: Align | undefined = seg.j === true ? "both"
            : seg.j === false ? "left"
            : seg.j === "center" ? "center"
            : seg.j === "right" ? "right"
            : undefined;
          if (a !== undefined) currentAlign = a;
          paraRuns.push({
            text: seg.t ?? "",
            bold: seg.b, italics: seg.i, underline: seg.u,
            color: seg.c ? seg.c.replace("#", "").toUpperCase() : undefined,
            highlight: seg.h,
            sizeHalfPt: seg.s && seg.s > 0 ? Math.max(14, Math.round(FONTS.body * 2 * seg.s)) : Math.round(FONTS.body * 2),
          });
        }
        flush();
        body.push(spacer(10));
      } else {
        for (const paraText of plain.split(/\n+/)) {
          const lines = wrapLinesPt(paraText, usableWPt, FONTS.body);
          for (const ln of lines) {
            body.push(par([{ text: ln }], { align: "both", lineTwip: ptToTwip(FONTS.body * 1.28), afterTwip: 0 }));
          }
        }
        body.push(spacer(10));
      }
    };

    // ── Fixed-label two-column table — the same table builder the PDF
    //    draws (label cells light-blue and bold, values regular) ──
    const twoColTable = (rows: Array<[string, string]>, labelWpt: number): void => {
      const labelW = ptToTwip(labelWpt);
      const valueW = CONTENT_W_TW - labelW;
      const rowsSpec: RowSpec[] = rows.map(([l, v]) => {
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
      body.push({ kind: "table", colWidths: [labelW, valueW], rows: keepWhole(rowsSpec), borders: "grid" });
      body.push(spacer(14));
    };

    // ═══ COVER — information table + sign-off ═══
    {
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
      const labelWpt = COVER.labelW;
      const labelW = ptToTwip(labelWpt);
      const valueW = CONTENT_W_TW - labelW;
      const rowsSpec: RowSpec[] = infoRows.map(([l, v]) => {
        const lines = Math.max(
          wrapLinesPt(l, labelWpt - 2 * TABLE.cellPad, FONTS.table, true).length,
          wrapLinesPt(v, usableWPt - labelWpt - 2 * TABLE.cellPad, FONTS.table).length,
        );
        const h = Math.max(COVER.rowH, lines * FONTS.cellLineH + 2 * TABLE.cellPad);
        return {
          exactHeightTwip: ptToTwip(h),
          cells: [
            textParCell(l, { wTwip: labelW, fill: "F1F4F9", bold: true }),
            textParCell(v, { wTwip: valueW }),
          ],
        };
      });
      body.push({ kind: "table", colWidths: [labelW, valueW], rows: keepWhole(rowsSpec), borders: "grid" });

      // Sign-off — the reference's three signatories with the Name /
      // Designation / Signature scan / Date rows.
      body.push(spacer(16));
      const so = state.signOff;
      const colWpt = usableWPt / 3;
      const colW = ptToTwip(colWpt);
      const signScan = async (category: string): Promise<DocImage | null> => {
        const rec = photosIn(category)[0];
        if (!rec) return null;
        try { return await loadDocImage(rec.filePath); } catch { return null; }
      };
      const signRows = [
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
      const scans: Array<DocImage | null> = [];
      for (const r of signRows) scans.push(await signScan(r.signCategory));
      const signCell = (kids: (ParBlock | ImageBlock)[]): CellSpec => ({ wTwip: colW, children: kids });
      const textCell = (text: string, bold = false): CellSpec => ({
        wTwip: colW,
        children: [par([{ text, bold, sizeHalfPt: Math.round(FONTS.table * 2) }], {
          lineTwip: ptToTwip(FONTS.table * 1.2),
          afterTwip: 0,
        })],
      });
      const rowsOut: RowSpec[] = [];
      rowsOut.push({ exactHeightTwip: ptToTwip(COVER.signColHeaderH), cells: signRows.map((r) => ({ ...textCell(r.label, true), fill: "F1F4F9", align: "center" as Align })) });
      rowsOut.push({ exactHeightTwip: ptToTwip(COVER.signRowH), cells: signRows.map((r) => textCell(r.name, true)) });
      rowsOut.push({ exactHeightTwip: ptToTwip(COVER.signRowH), cells: signRows.map((r) => textCell(r.designation || "—")) });
      rowsOut.push({
        exactHeightTwip: ptToTwip(COVER.signatureRowH),
        cantSplit: true,
        cells: signRows.map((r, i) => {
          const img = scans[i];
          if (!img) return textCell("");
          return {
            wTwip: colW,
            children: [{
              kind: "image",
              img,
              maxWPt: colWpt - 10,
              maxHPt: COVER.signatureRowH - 8,
              align: "center",
            } as ImageBlock],
          };
        }),
      });
      rowsOut.push({ exactHeightTwip: ptToTwip(COVER.signRowH), cells: signRows.map((r) => ({ ...textCell(r.date.trim() || "—"), align: "center" as Align })) });
      body.push({ kind: "table", colWidths: [colW, colW, colW], rows: keepWhole(rowsOut), borders: "grid" });
      body.push(pageBreak());
    }

    // ═══ TABLE OF CONTENTS — generated automatically ═══
    // Sections are numbered dynamically: a rich-text section the user has
    // cleared/deleted (Result and Conclusion, Observation) is skipped
    // entirely — heading, body AND ToC entry — and the numbering closes up
    // (deleted content stays deleted, no numbering gaps).
    const showResult = state.resultConclusion.trim().length > 0;
    const showObservation = state.observation.trim().length > 0;
    let secNo = 0;
    const nResult = showResult ? ++secNo : null;
    const nObservation = showObservation ? ++secNo : null;
    const nTubeDetails = ++secNo;
    const nInstrument = ++secNo;
    const nLayout = ++secNo;
    const nReport = ++secNo;
    // §7 general Inspection Photographs gallery (only when photos exist) and
    // §8 original Hose Scope data (only on migrated reports) — conditional so
    // the numbering and ToC stay correct for every report.
    const galleryRecs = photosIn("PHOTO");
    const nGallery = galleryRecs.length > 0 ? ++secNo : null;
    const nLegacy = state.legacyHoseScope ? ++secNo : null;
    const entries: Array<{ num: string; title: string; level: 1 | 2 }> = [
      ...(nResult !== null ? [{ num: String(nResult), title: "Result and Conclusion", level: 1 as const }] : []),
      ...(nObservation !== null ? [{ num: String(nObservation), title: "Observation", level: 1 as const }] : []),
      { num: String(nTubeDetails), title: "Tube Details", level: 1 },
      { num: String(nInstrument), title: "Inspection Instrument Used", level: 1 },
      { num: String(nLayout), title: "Photographs – Tube Layout", level: 1 },
      { num: String(nReport), title: "Borescope Report", level: 1 },
      ...state.tubes.map((t, i) => ({ num: `${nReport}.${i + 1}`, title: borescopeTubeTitle(t), level: 2 as const })),
      ...(nGallery !== null ? [{ num: String(nGallery), title: "Inspection Photographs", level: 1 as const }] : []),
      ...(nLegacy !== null ? [{ num: String(nLegacy), title: "Original Hose Scope Data (migrated)", level: 1 as const }] : []),
    ];
    {
      body.push(par(
        [{ text: "TABLE OF CONTENTS", bold: true, sizeHalfPt: Math.round(FONTS.main * 2) }],
        { lineTwip: ptToTwip(FONTS.main), afterTwip: ptToTwip(14) },
      ));
      for (const e of entries) {
        const label = e.level === 1 ? `${e.num}. ${e.title}` : `${e.num}  ${e.title}`;
        const pageStr = String(pageMap.get(label) ?? "");
        body.push(par(
          [
            { text: label, bold: e.level === 1, sizeHalfPt: Math.round((e.level === 1 ? TOC.mainPt : TOC.subPt) * 2) },
            { text: `\t${pageStr}`, bold: e.level === 1, sizeHalfPt: Math.round((e.level === 1 ? TOC.mainPt : TOC.subPt) * 2) },
          ],
          {
            lineTwip: ptToTwip((e.level === 1 ? TOC.mainPt : TOC.subPt) * TOC.lineFactor),
            afterTwip: ptToTwip(4),
            indentLeftTwip: e.level === 2 ? ptToTwip(18) : undefined,
            tabStop: { positionTwip: CONTENT_W_TW - ptToTwip(6), leader: "dot" },
          } as Partial<ParBlock>,
        ));
      }
      // The index never shares its page with report content — section 1
      // always starts on a fresh page after the Table of Contents.
      body.push(pageBreak());
    }

    // ═══ 1. RESULT AND CONCLUSION ═══
    if (nResult !== null) {
      sectionHeading(String(nResult), "Result and Conclusion");
      pushRichText(state.resultConclusion);
    }

    // ═══ 2. OBSERVATION ═══
    if (nObservation !== null) {
      sectionHeading(String(nObservation), "Observation");
      pushRichText(state.observation);
    }

    // ═══ 3. TUBE DETAILS — FIXED labels + editable values ═══
    sectionHeading(String(nTubeDetails), "Tube Details");
    twoColTable(
      BORESCOPE_TUBE_DETAIL_FIELDS.map((f) => [f.label, state.tubeDetails[f.key] ?? ""]),
      200,
    );

    // ═══ 4. INSPECTION INSTRUMENT USED — FIXED labels + editable values ═══
    sectionHeading(String(nInstrument), "Inspection Instrument Used");
    twoColTable(
      BORESCOPE_INSTRUMENT_FIELDS.map((f) => [f.label, state.instrument[f.key] ?? ""]),
      200,
    );

    // ═══ 5. PHOTOGRAPHS – TUBE LAYOUT ═══
    sectionHeading(String(nLayout), "Photographs – Tube Layout");
    {
      const layoutRec = report.photos.find(
        (p) => p.category === "TUBE_LAYOUT" && (state.tubeLayoutPhotoId ? p.id === state.tubeLayoutPhotoId : true),
      ) ?? photosIn("TUBE_LAYOUT")[0];
      const img = layoutRec ? await loadDocImage(layoutRec.filePath).catch(() => null) : null;
      if (!img) {
        italicNote("No tube layout photograph uploaded yet.");
      } else {
        // Aspect-preserving fit inside the page content width (never
        // stretched or distorted); capped to leave the page clean.
        const maxWPt = usableWPt - 8;
        const maxHPt = Math.min(430, contentBottom - headerTop - 60);
        body.push({
          kind: "image",
          img,
          maxWPt,
          maxHPt,
          align: "center",
          afterTwip: ptToTwip(12),
        } as ImageBlock);
      }
    }

    // ═══ 6. BORESCOPE REPORT — one tube photograph per page (large) ═══
    sectionHeading(String(nReport), "Borescope Report");
    let figNo = 0; // continuous automatic figure numbering across §6 + §7
    {
      const largeMaxWPt = usableWPt - 8;
      const largeMaxHPt = Math.min(620, contentBottom - headerTop - 60);
      let firstPhoto = true;
      for (let t = 0; t < state.tubes.length; t++) {
        const tube = state.tubes[t];
        const num = `${nReport}.${t + 1}`;
        const title = borescopeTubeTitle(tube);
        const recs = tube.photos
          .map((id) => report.photos.find((p) => p.id === id))
          .filter((p): p is NonNullable<typeof p> => Boolean(p));
        if (recs.length === 0) {
          tubeHeading(num, title);
          italicNote("No photographs uploaded yet.");
          continue;
        }
        for (let pi = 0; pi < recs.length; pi++) {
          const rec = recs[pi];
          // One photograph per page — every photo after the first starts a
          // fresh page; the first may share the page the section opened on.
          if (!firstPhoto) body.push(pageBreak());
          firstPhoto = false;
          tubeHeading(num, title);
          figNo += 1;
          body.push(par(
            [{ text: `Figure ${figNo}`, bold: true, sizeHalfPt: Math.round(FONTS.body * 2) }],
            { align: "left", afterTwip: ptToTwip(4) },
          ));
          const img = await loadDocImage(rec.filePath).catch(() => null);
          if (img) {
            body.push({ kind: "image", img, maxWPt: largeMaxWPt, maxHPt: largeMaxHPt, align: "center" } as ImageBlock);
          } else {
            italicNote("(image unavailable)");
          }
        }
      }
    }

    // ═══ 7. INSPECTION PHOTOGRAPHS — general gallery (six per page, 2×3, smaller) ═══
    if (nGallery !== null) {
      sectionHeading(String(nGallery), "Inspection Photographs");
      // Smaller reference cell size (not the legacy full-page grid): a fixed
      // row height well below the page-distributed maximum so the photographs
      // read at the reference size, two per row, three rows per page.
      const GAL_GAP_X = 14;
      const GAL_GAP_Y = 16;
      const GAL_CAPTION_PT = 14;
      const GAL_ROW_PT = 168;
      const galCellWpt = Math.floor((usableWPt - GAL_GAP_X) / 2);
      const galCellW = ptToTwip(galCellWpt);
      const galGapW = ptToTwip(GAL_GAP_X);
      const galBoxH = GAL_ROW_PT - GAL_CAPTION_PT - 6;
      const galPhotoCell = (img: DocImage | null, figure: number): CellSpec => ({
        wTwip: galCellW,
        borderHex: PHOTO_GRID.borderColor.replace("#", "").toUpperCase(),
        children: [
          par(
            [{ text: `Figure ${figure}`, bold: true, sizeHalfPt: Math.round(FONTS.body * 2), color: PHOTO_GRID.captionColor.replace("#", "").toUpperCase() }],
            { align: "center", lineTwip: ptToTwip(FONTS.body * 1.2), afterTwip: ptToTwip(2) },
          ),
          img
            ? ({ kind: "image", img, maxWPt: galCellWpt - 16, maxHPt: galBoxH - 12, align: "center" } as ImageBlock)
            : par([{ text: "" }], { afterTwip: 0 }),
        ],
      });
      const galImgs: Array<DocImage | null> = [];
      for (const rec of galleryRecs) {
        galImgs.push(await loadDocImage(rec.filePath).catch(() => null));
      }
      for (let i = 0; i < galImgs.length; i += 2) {
        const cells: CellSpec[] = [galPhotoCell(galImgs[i], ++figNo)];
        if (i + 1 < galImgs.length) cells.push(galPhotoCell(galImgs[i + 1], ++figNo));
        else cells.push({ wTwip: galCellW, children: [par([{ text: "" }], { afterTwip: 0 })] });
        body.push({ kind: "table", colWidths: [galCellW, galGapW, galCellW], rows: [{ cells }], borders: "none" });
        body.push(spacer(GAL_GAP_Y));
        const rowInPage = Math.floor(i / 2);
        if (i + 2 < galImgs.length && rowInPage % 3 === 2) {
          body.push(pageBreak());
        }
      }
      body.push(spacer(8));
    }

    // ═══ 8. ORIGINAL HOSE SCOPE DATA (migrated reports only) ═══
    if (nLegacy !== null && state.legacyHoseScope) {
      const lh = state.legacyHoseScope;
      sectionHeading(String(nLegacy), "Original Hose Scope Data (migrated)");
      const dashL = (v: string | null | undefined) => (v ?? "").trim() ? String(v).trim() : "—";
      const frontRows: Array<[string, string]> = [
        ["Equipment Description", dashL(lh.equipmentDescription)],
        ["Equipment ID No.", dashL(lh.equipmentIdNo)],
        ["Unit Name", dashL(lh.unitName)],
        ["Service Medium", dashL(lh.serviceMedium)],
        ["Hose Type", dashL(lh.hoseType)],
        ["Hose Size", dashL(lh.hoseSize)],
        ["Manufacturer", dashL(lh.manufacturer)],
        ["Reference Standard", dashL(lh.referenceStandard)],
      ];
      twoColTable(frontRows, COVER.labelW);
      if (lh.rows.length > 0) {
        body.push(par(
          [{ text: "Hose Inspection Details", bold: true, sizeHalfPt: Math.round(FONTS.body * 2) }],
          { afterTwip: ptToTwip(6) },
        ));
        const cols: Array<{ label: string; key: string; wpt: number }> = [
          { label: "Tube No.", key: "tubeNo", wpt: 60 },
          { label: "Serial No.", key: "serialNo", wpt: 80 },
          { label: "Length (m)", key: "lengthM", wpt: 70 },
          { label: "Qty", key: "qty", wpt: 45 },
          { label: "Bore Dia (mm)", key: "boreDiaMm", wpt: 80 },
          { label: "Result", key: "result", wpt: 90 },
          { label: "Remarks", key: "remarks", wpt: usableWPt - 60 - 80 - 70 - 45 - 80 - 90 },
        ];
        const colWidths = cols.map((c) => ptToTwip(c.wpt));
        const headerRow: RowSpec = {
          exactHeightTwip: ptToTwip(TABLE.minRowH),
          cells: cols.map((c) => textParCell(c.label, { wTwip: ptToTwip(c.wpt), fill: "F1F4F9", bold: true })),
        };
        const dataRows: RowSpec[] = lh.rows.map((r) => {
          const vals = cols.map((c) => String((r as Record<string, unknown>)[c.key] ?? "").trim() || "—");
          const lines = Math.max(...cols.map((c, ci) => wrapLinesPt(vals[ci], c.wpt - 2 * TABLE.cellPad, FONTS.table).length));
          const h = Math.max(TABLE.minRowH, lines * FONTS.cellLineH + 2 * TABLE.cellPad);
          return {
            exactHeightTwip: ptToTwip(h),
            cells: cols.map((c, ci) => textParCell(vals[ci], { wTwip: ptToTwip(c.wpt) })),
          };
        });
        body.push({ kind: "table", colWidths, rows: keepWhole([headerRow, ...dataRows]), borders: "grid" });
        body.push(spacer(14));
      }
      if ((lh.tubeLayoutNote ?? "").trim()) {
        body.push(par([{ text: "Tube Layout Note:", bold: true, sizeHalfPt: Math.round(FONTS.body * 2) }], { afterTwip: ptToTwip(4) }));
        pushRichText(lh.tubeLayoutNote);
      }
      if ((lh.photoNote ?? "").trim()) {
        body.push(par([{ text: "Photo Note:", bold: true, sizeHalfPt: Math.round(FONTS.body * 2) }], { afterTwip: ptToTwip(4) }));
        pushRichText(lh.photoNote);
      }
    }

    return { body, landmarks };
  };

  // ── Pass 1 — build with blank page numbers, measure, rebuild ──
  const pass1 = await buildBody(new Map());
  const validation1 = validateAndCorrectBlocks(pass1.body);
  const buildDocx = (body: Block[]): Promise<Buffer> => {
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
              footer: ptToTwip(20),           // "Page N" at the shared footer position
            },
          },
        },
        headers: { default: pageHeader },
        footers: { default: pageFooter },
        children: materialise(body),
      }],
    });
    return Packer.toBuffer(doc).then((b) => Buffer.from(b));
  };

  const docx1 = await buildDocx(pass1.body);
  const pageMap = measureTocPages(docx1, pass1.landmarks);

  // ── Pass 2 — the final document with the measured ToC page numbers ──
  const pass2 = await buildBody(pageMap);
  const validation2 = validateAndCorrectBlocks(pass2.body);
  if (validation2.corrections.length > 0) {
    console.warn("[BORESCOPE WORD] layout corrections:", validation2.corrections);
  }
  return buildDocx(pass2.body);
}
