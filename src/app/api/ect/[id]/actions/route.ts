// ─── ECT report status transitions ───
// Submit / Approve / Return / Revise. The detail view
// (ect-report-detail-view.tsx) POSTs `/api/ect/<id>/actions` — this route
// was missing (404) until the 2026-12-15 audit; the shared factory
// re-implements the UT (GOV) workflow for this module.
import { createReportActionsHandler } from "@/lib/report-actions";
import { generateEctReportPdf } from "@/lib/pdf/ect-report";

const handlers = createReportActionsHandler({
  delegate: "ectInspection",
  entity: "EctInspection",
  label: "ECT",
  generatePdf: generateEctReportPdf,
  pdfFilePrefix: "ect",
});

export const POST = handlers.POST;
