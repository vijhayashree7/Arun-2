/**
 * Shared report branding tokens — single source for BOTH the PDF generator
 * (src/lib/pdf/pipeline-report.ts) and the on-screen preview
 * (pipeline-report-detail-view.tsx), so the downloaded PDF and the preview
 * first page always match exactly.
 *
 * REPORT_HEADING_BLUE — professional report blue used for the front-page
 * heading. NOTE: the company website could not be reached for its exact
 * brand hex (bot-verified gate) and the company logo contains no blue —
 * swap this one constant if the official brand blue is confirmed later.
 */
export const REPORT_HEADING_BLUE = "#1F4E79";

/** Company name drawn above the report heading on every first page. */
export const REPORT_COMPANY_NAME = "ARUN TECH INDUSTRIAL SERVICES PVT LTD";

/**
 * Front-page report headings — Title Case (readable), used identically by
 * the PDF generator and the preview. Covers every Piping / Vessel / Tank
 * report type (Metro reports render their own headers, untouched).
 */
export const REPORT_TYPE_TITLE: Record<string, string> = {
  PIPELINE_THICKNESS: "Pipeline Thickness Measurement Report",
  PIPELINE_VISUAL: "Pipeline Visual Inspection Report",
  PIPELINE_CONDITION: "Pipeline Condition Assessment Report",
  PIPELINE_DPT: "Dye Penetrant Testing Report",
  PIPELINE_MPT: "Magnetic Particle Testing Report",
  PIPELINE_WELD_SCAN: "Weld Scan Report",
  VESSEL_UTM: "Vessel UT Thickness Measurement Report",
  VESSEL_WELD_SCAN: "Vessel Weld Scan Report",
  VESSEL_DPT: "Vessel Dye Penetrant Testing Report",
  VESSEL_MPT: "Vessel Magnetic Particle Testing Report",
  TANK_UTM: "Storage Tank UT Thickness Measurement Report",
  TANK_WELD_SCAN: "Storage Tank Weld Scan Report",
  TANK_DPT: "Storage Tank Dye Penetrant Testing Report",
  TANK_MPT: "Storage Tank Magnetic Particle Testing Report",
};
