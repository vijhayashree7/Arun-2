// ─── Tank RLA report status transitions ───
// Submit / Approve / Return / Revise. The detail view POSTs
// `/api/tank-rla/<id>/actions` — the shared factory re-implements the
// standard approval workflow for this module (same as RLA / Hose Scope).
import { createReportActionsHandler } from "@/lib/report-actions";
import { generateTankRlaReportPdf } from "@/lib/pdf/tank-rla-report";

const handlers = createReportActionsHandler({
  delegate: "tankRlaAssessment",
  entity: "TankRlaAssessment",
  label: "Tank RLA",
  generatePdf: generateTankRlaReportPdf,
  pdfFilePrefix: "tank-rla",
});

export const POST = handlers.POST;
