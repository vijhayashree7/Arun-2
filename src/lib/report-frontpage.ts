// ─── Shared front-page design source for Piping / Vessel / Tank reports ───
//
// This module is the SINGLE layout source for the first page of every
// pipeline-family report. It is imported by BOTH rendering surfaces:
//
//   • the downloaded PDF  → src/lib/pdf/pipeline-report.ts
//   • the on-screen preview (Employee detail view + Admin review screen,
//     which share the same component)
//     → src/components/views/pipeline-report-detail-view.tsx
//
// Keeping the report titles, company branding, logo box dimensions and the
// front-page information-table rows here guarantees the preview and the
// downloaded PDF render the identical first page from one implementation —
// there are no separate formatting rules to drift apart.

// ── Company branding ──
// The blue is SAMPLED from the blue "ARUNTECH" lettering in the actual
// logo asset (storage/logos/service-company.png): weighted average of the
// strongly-saturated blue pixels = #1F91BA. Do not substitute an arbitrary blue.
export const REPORT_COMPANY_NAME = "ARUN TECH INDUSTRIAL SERVICES PVT LTD";
export const REPORT_COMPANY_BLUE = "#1F91BA";

// Exact heading sizes (pt) — the preview maps 1 pt = 1.333 px via CSS pt units.
export const REPORT_COMPANY_FONT_PT = 14; // company heading
export const REPORT_TITLE_FONT_PT = 13;   // report title

// ── Front-page logo display boxes (pt) ──
// Fixed, consistent boxes on the first page: ArunTech logo always LEFT,
// selected client logo always RIGHT. Logos are fitted with proportional
// scaling (object-fit: contain) and centered — never cropped, stretched
// or distorted. The preview uses the same dimensions expressed in pt.
export const FRONT_LOGO_BOX_PORTRAIT = { w: 100, h: 75 };
export const FRONT_LOGO_BOX_LANDSCAPE = { w: 130, h: 75 };

// ── Report titles: Title Case, prefixed by equipment category ──
// The title changes dynamically with the selected equipment category and
// inspection type. Used verbatim on the first page of the PDF and preview.
// Vessel / Tank titles deliberately do NOT repeat the equipment name: the
// header's second line already identifies the equipment ("Pressure Vessel" /
// "Storage Tank"), so the third line carries only the inspection method
// (e.g. "Dye Penetrant Testing Report" — never "Tank Dye Penetrant Testing
// Report"). Piping titles follow the same convention: "Process Piping" is
// already on the second line, so the third line is the inspection title only
// (e.g. "Dye Penetrant Testing Report" — never "Piping Dye Penetrant
// Testing Report").
export const REPORT_TYPE_TITLE: Record<string, string> = {
  PIPELINE_THICKNESS: "Ultrasonic Testing Report",
  PIPELINE_VISUAL:    "Visual Inspection Report",
  PIPELINE_CONDITION: "Condition Assessment Report",
  PIPELINE_DPT:       "Dye Penetrant Testing Report",
  PIPELINE_MPT:       "Magnetic Particle Testing Report",
  PIPELINE_WELD_SCAN: "Weld Scan Report",
  VESSEL_DPT:         "Dye Penetrant Testing Report",
  VESSEL_MPT:         "Magnetic Particle Testing Report",
  VESSEL_WELD_SCAN:   "Weld Scan Report",
  VESSEL_UTM:         "UT Thickness Measurement Report",
  // Combined NDT report — one report carrying the four Vessel sections
  // (UT + Weld Scan + MPT + DPT) in the fixed client-specified order.
  VESSEL_COMBINED:    "Combined NDT Inspection Report",
  TANK_DPT:           "Dye Penetrant Testing Report",
  TANK_MPT:           "Magnetic Particle Testing Report",
  TANK_WELD_SCAN:     "Weld Scan Report",
  TANK_UTM:           "UT Thickness Measurement Report",
  // UT (GOV) — tenth main category: Vessel UT / Piping UT share the same
  // standard application report title; the equipment heading differs.
  VESSEL_UT:          "Ultrasonic Testing Report",
  PIPING_UT:          "Ultrasonic Testing Report",
  // RLA (Remaining Life Assessment) — the former RLE module renamed per
  // the client correction. Its own report title; the equipment heading
  // names the module.
  RLE:                "Remaining Life Assessment Report",
  // Borescope Inspection Report — eleventh main category; the reference
  // document's exact title wording.
  BORES:              "BORESCOPE INSPECTION REPORT",
};

/**
 * Equipment-category heading shown in the report header between the
 * company name and the report title:
 *   Piping reports  → "Process Piping"
 *   Vessel reports  → "Pressure Vessel"  (was "Process Vessel")
 *   Tank reports    → "Storage Tank"     (was "Process Tank")
 * Metro reports are NOT covered by this map (they keep their own header).
 */
export const REPORT_TYPE_EQUIPMENT_HEADING: Record<string, string> = {
  PIPELINE_THICKNESS: "Process Piping",
  PIPELINE_VISUAL: "Process Piping",
  PIPELINE_CONDITION: "Process Piping",
  PIPELINE_DPT: "Process Piping",
  PIPELINE_MPT: "Process Piping",
  PIPELINE_WELD_SCAN: "Process Piping",
  VESSEL_DPT: "Pressure Vessel",
  VESSEL_MPT: "Pressure Vessel",
  VESSEL_WELD_SCAN: "Pressure Vessel",
  VESSEL_UTM: "Pressure Vessel",
  VESSEL_COMBINED: "Pressure Vessel",
  // UT (GOV) variants follow the same equipment-category wording.
  VESSEL_UT: "Pressure Vessel",
  PIPING_UT: "Process Piping",
  // RLA — its own module heading (the report composes the Vessel NDT
  // sections + Hardness, but is not itself a vessel-family report).
  RLE: "Remaining Life Assessment",
  // Borescope — its own module heading.
  BORES: "Borescope Inspection",
  TANK_DPT: "Storage Tank",
  TANK_MPT: "Storage Tank",
  TANK_WELD_SCAN: "Storage Tank",
  TANK_UTM: "Storage Tank",
};

export function equipmentHeadingFor(reportType: string): string | null {
  return REPORT_TYPE_EQUIPMENT_HEADING[reportType] ?? null;
}

export function reportTitleFor(reportType: string): string {
  return REPORT_TYPE_TITLE[reportType ?? ""] ?? REPORT_TYPE_TITLE.PIPELINE_THICKNESS;
}

// ── Date display: DD/MM/YYYY ──
// Slice-only formatting (ISO strings are never re-parsed through locales),
// identical on both surfaces. Date objects (Prisma) go through toISOString,
// matching the long-standing PDF behaviour.
export function fmtReportDateDMY(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const iso = value instanceof Date
    ? value.toISOString()
    : /^\d{4}-\d{2}-\d{2}/.test(String(value))
      ? String(value)
      : new Date(String(value)).toISOString();
  if (!iso || iso === "Invalid Date") return String(value);
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

// ── Front-page information table: THE shared row list ──
// One builder, two consumers — the row ORDER and LABELS can never differ
// between the downloaded PDF and the preview.
//
// Requirement: Report Number appears FIRST and Date appears immediately
// after it; the existing client / location / plant / equipment / MOC /
// applicable standard / inspector details follow in their established
// order. (Status / revision stay in the database and workflow — they are
// no longer shown as a separate header line anywhere.)
// "Applicable Standard" front-page cell: the user-selected standard, then
// the edition — e.g. "ASME B31.3, 344.4.1 (2018 edition)". Custom entries
// typed in the form are printed verbatim. No examination standard is
// appended: that field was removed from the application entirely.
function formatApplicableStandard(report: FrontPageInfoReport): string {
  const std = report.applicableStandard ?? "";
  if (!std) return "—";
  const edition = report.standardEdition ?? "";
  let out = std;
  if (edition) out += ` (${edition} edition)`;
  return out;
}

export interface FrontPageInfoReport {
  reportType?: string | null;
  reportNumber: string;
  inspectionDate: string | Date;
  fromDate?: string | Date | null;
  toDate?: string | Date | null;
  vesselOrientation?: string | null;
  client: { name: string };
  /** Client contact/address details composed by the caller from the
   *  client record (contact name, phone, e-mail, address). */
  clientDetails?: string | null;
  plant: { name: string | null; location?: string | null };
  inspectionArea?: string | null;
  pipelineDescription?: string | null;
  pipelineIdentificationNumber?: string | null;
  materialOfConstruction?: string | null;
  applicableStandard?: string | null;
  standardEdition?: string | null;
  inspectorName?: string | null;
}

/** True for the Tank / Vessel report families and the RLE module — the
 *  first-page information table for these reports follows the two-column
 *  redesign: strict order, a Client Details row, NO Inspector row (the
 *  inspector stays in the sign-off block) and rows without a value are
 *  skipped entirely (no empty or unused table values). Piping keeps its
 *  established row list. */
function isTankOrVesselReport(rt: string): boolean {
  return rt.startsWith("TANK_") || rt.startsWith("VESSEL_") || rt === "RLE";
}

export function buildFrontPageInfoRows(
  report: FrontPageInfoReport,
  /** When true, valueless fields stay in the list (rendered as "—" by the
   *  layout) so the first-page table shows EVERY report field even when the
   *  form left them empty. Used by the no-photograph first-page layout; the
   *  default keeps the established drop-empty behaviour. */
  opts?: { includeEmptyRows?: boolean },
): Array<[string, string | null | undefined]> {
  const rt = String(report.reportType ?? "PIPELINE_THICKNESS");

  // Rows without a value are dropped for Tank / Vessel reports — a label
  // must always have its corresponding value beside it. The no-photo
  // layout opts out so no report information is omitted.
  const dropEmpty = isTankOrVesselReport(rt) && !opts?.includeEmptyRows;
  const rows: Array<[string, string | null | undefined]> = [];
  const push = (label: string, value: string | null | undefined) => {
    if (dropEmpty && (value === null || value === undefined || String(value).trim() === "")) return;
    rows.push([label, value]);
  };

  push("Report No.", report.reportNumber);
  push("Date", fmtReportDateDMY(report.inspectionDate));
  push("Client", report.client.name);
  // Client Details (contact name / phone / e-mail / address) is part of the
  // Tank / Vessel two-column redesign — Piping keeps its established rows.
  // Aggregate row: only shown when the client record carries contact
  // details, in both the photo and the no-photo layouts.
  if (isTankOrVesselReport(rt) && String(report.clientDetails ?? "").trim() !== "") {
    rows.push(["Client Details", report.clientDetails]);
  }
  push("Location", report.plant.location);
  push("Plant Name", report.plant.name);
  push("Unit Name", report.inspectionArea);

  if (
    rt === "VESSEL_DPT" || rt === "VESSEL_MPT" ||
    rt === "VESSEL_UTM" || rt === "VESSEL_WELD_SCAN" ||
    rt === "VESSEL_COMBINED" || rt === "VESSEL_UT" ||
    rt === "RLE"
  ) {
    // All Vessel reports use equipment wording in the front-page table.
    // Only VESSEL_UTM carries a Vessel Orientation plus the form's
    // From Date / To Date rows (shown in DD/MM/YYYY format). The
    // Combined NDT report and the RLE module include the UT section,
    // so they carry the same orientation + date rows as VESSEL_UTM.
    push("Equipment / Vessel Description", report.pipelineDescription);
    push("Equipment Identification No.", report.pipelineIdentificationNumber);
    if (rt === "VESSEL_UTM" || rt === "VESSEL_COMBINED" || rt === "RLE") {
      push("Vessel Orientation",
        report.vesselOrientation === "VERTICAL" ? "Vertical Vessel" : "Horizontal Vessel");
      push("From Date", fmtReportDateDMY(report.fromDate ?? report.inspectionDate));
      push("To Date", fmtReportDateDMY(report.toDate ?? report.fromDate ?? report.inspectionDate));
    }
  } else if (
    rt === "TANK_DPT" || rt === "TANK_MPT" ||
    rt === "TANK_WELD_SCAN" || rt === "TANK_UTM"
  ) {
    push("Equipment / Tank Description", report.pipelineDescription);
    push("Equipment Identification No.", report.pipelineIdentificationNumber);
  } else {
    rows.push(
      ["Pipeline Description", report.pipelineDescription],
      ["Pipeline Identification No.", report.pipelineIdentificationNumber],
    );
  }

  if (dropEmpty) {
    // Tank / Vessel: NO Inspector row on the first page — the inspector's
    // name and designation remain in the sign-off block ("Inspected By")
    // and in any certificates that reference them.
    push("Material of Construction (MOC)", report.materialOfConstruction);
    push("Applicable Standard", formatApplicableStandard(report));
  } else {
    rows.push(
      ["Material of Construction (MOC)", report.materialOfConstruction],
      ["Applicable Standard", formatApplicableStandard(report)],
      ["Inspector", report.inspectorName],
    );
  }

  return rows;
}
