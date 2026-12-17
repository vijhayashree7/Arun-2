// ─── RLA report status transitions ───
// Submit / Approve / Return / Revise. The detail view
// (rla-report-detail-view.tsx) POSTs `/api/rla/<id>/actions` — this route
// was missing (404) until the 2026-12-15 audit; the shared factory
// re-implements the UT (GOV) workflow for this module. The frozen PDF is
// the RLA first-page PDF, the same bytes the /pdf route serves for an
// Approved report.
import { createReportActionsHandler } from "@/lib/report-actions";
import { generateRlaFirstPagePdf } from "@/lib/pdf/rla-report";

const handlers = createReportActionsHandler({
  delegate: "rlaAssessment",
  entity: "RlaAssessment",
  label: "RLA",
  generatePdf: generateRlaFirstPagePdf,
  pdfFilePrefix: "rla",
});

export const POST = handlers.POST;
