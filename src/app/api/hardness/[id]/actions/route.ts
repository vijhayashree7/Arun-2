// ─── Hardness report status transitions ───
// Submit / Approve / Return / Revise. The detail view
// (hardness-report-detail-view.tsx) POSTs `/api/hardness/<id>/actions` —
// this route was missing (404) until the 2026-12-15 audit; the shared
// factory re-implements the UT (GOV) workflow for this module.
import { createReportActionsHandler } from "@/lib/report-actions";
import { generateHardnessReportPdf } from "@/lib/pdf/hardness-report";

const handlers = createReportActionsHandler({
  delegate: "hardnessInspection",
  entity: "HardnessInspection",
  label: "Hardness Testing",
  generatePdf: generateHardnessReportPdf,
  pdfFilePrefix: "hardness",
});

export const POST = handlers.POST;
