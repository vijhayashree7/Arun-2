// ─── RFET report status transitions ───
// Submit / Approve / Return / Revise. The detail view
// (rfet-report-detail-view.tsx) POSTs `/api/rfet/<id>/actions` — this route
// was missing (404) until the 2026-12-15 audit; the shared factory
// re-implements the UT (GOV) workflow for this module.
import { createReportActionsHandler } from "@/lib/report-actions";
import { generateRfetReportPdf } from "@/lib/pdf/rfet-report";

const handlers = createReportActionsHandler({
  delegate: "rfetInspection",
  entity: "RfetInspection",
  label: "RFET",
  generatePdf: generateRfetReportPdf,
  pdfFilePrefix: "rfet",
});

export const POST = handlers.POST;
