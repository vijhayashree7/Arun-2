// ─── VBT report status transitions ───
// Submit / Approve / Return / Revise. The detail view
// (vbt-report-detail-view.tsx) POSTs `/api/vbt/<id>/actions` — this route
// was missing (404) until the 2026-12-15 audit; the shared factory
// re-implements the UT (GOV) workflow for this module.
import { createReportActionsHandler } from "@/lib/report-actions";
import { generateVbtReportPdf } from "@/lib/pdf/vbt-report";

const handlers = createReportActionsHandler({
  delegate: "vbtInspection",
  entity: "VbtInspection",
  label: "VBT",
  generatePdf: generateVbtReportPdf,
  pdfFilePrefix: "vbt",
});

export const POST = handlers.POST;
