// ─── Hose Scope report status transitions ───
// Submit / Approve / Return / Revise. The detail view
// (hosescope-report-detail-view.tsx) POSTs `/api/hosescope/<id>/actions` —
// the shared factory re-implements the standard approval workflow for this
// module (same as Hardness / UT (GOV)).
import { createReportActionsHandler } from "@/lib/report-actions";
import { generateHoseScopeReportPdf } from "@/lib/pdf/hosescope-report";

const handlers = createReportActionsHandler({
  delegate: "hoseScopeInspection",
  entity: "HoseScopeInspection",
  label: "Hose Scope",
  generatePdf: generateHoseScopeReportPdf,
  pdfFilePrefix: "hosescope",
});

export const POST = handlers.POST;
