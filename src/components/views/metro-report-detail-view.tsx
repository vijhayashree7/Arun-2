"use client";

// ─── Metro report preview / review screen ───
// The SAME Final Review experience as Piping / Vessel / Tank: the preview
// renders the ACTUAL exported PDF (the same bytes "Download PDF" serves)
// page by page with pdf.js inside A4 frames via the shared
// pdf-page-preview component — identical page breaks, headers, footers,
// margins, tables, photograph captions and sign-off as the downloaded
// file. Approval workflow actions (Submit / Approve / Return / Revise /
// PDF download) are unchanged.
import { useCallback, useEffect, useState } from "react";
import { FileCheck2, Loader2, Pencil, Send, Undo2 } from "lucide-react";
import { DownloadPdfButton } from "@/components/ui/download-pdf-button";
import { PdfPagePreview, getReportPdfBlob } from "@/components/views/pdf-page-preview";
import { ReportDetailHeader } from "@/components/ui/report-detail-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { type MetroReportType } from "@/lib/metro-form";
import { toast } from "sonner";
import type { MetroPhotoItem } from "@/components/views/metro-report-form-ui";

interface MetroReportRecord {
  id: string;
  reportNumber: string;
  reportType: string;
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  location?: string | null;
  updatedAt?: string;
  formState: string | null;
  reviewComments?: string | null;
  approvedByName?: string | null;
  pdfPath?: string | null;
  client?: { id: string; name: string };
  plant?: { id: string; name: string; location?: string | null };
  photos?: MetroPhotoItem[];
  revisions?: Array<{
    id: string;
    revisionNumber: number;
    status: string;
    revisedByName?: string | null;
    revisionDate: string;
    changeDescription?: string | null;
    reviewComments?: string | null;
  }>;
}

export function MetroReportDetailView() {
  const { selectedMetroReportId, setView, openEditMetroReport, goToMyDashboard, refresh, user } = useAppStore();
  const [report, setReport] = useState<MetroReportRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [returnComments, setReturnComments] = useState("");
  const [showReturnBox, setShowReturnBox] = useState(false);

  const load = useCallback(async () => {
    if (!selectedMetroReportId) return;
    setLoading(true);
    setError("");
    try {
      const r = await apiFetch<MetroReportRecord>(`/api/metro-inspections/${selectedMetroReportId}`);
      setReport(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load report");
    } finally {
      setLoading(false);
    }
  }, [selectedMetroReportId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function doAction(action: string, extra?: Record<string, unknown>) {
    if (!report) return;
    setActionBusy(true);
    setError("");
    try {
      await apiFetch(`/api/metro-inspections/${report.id}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      refresh();
      goToMyDashboard();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setActionBusy(false);
      setShowReturnBox(false);
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center p-16 text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading…</div>;
  }
  if (error && !report) {
    return <div className="p-8 text-sm text-red-600">{error}</div>;
  }
  if (!report) return null;

  const isAdmin = user?.dashboardRole === "ADMIN";
  const reportType = report.reportType as MetroReportType;
  const canEdit = isAdmin || (["Draft", "Returned for Revision"].includes(report.status) && report.inspectorName !== undefined);
  const canSubmit = ["Draft", "Returned for Revision"].includes(report.status) && (isAdmin || report.inspectorName !== undefined);
  const canApprove = isAdmin && ["Submitted for Review", "Changes Pending Review"].includes(report.status);
  const canRevise = ["Approved"].includes(report.status) && (isAdmin || report.inspectorName !== undefined);

  // The review preview and the Download PDF button share ONE fetch of the
  // report's own PDF endpoint (pdf-page-preview.tsx getReportPdfBlob), so
  // the pages shown in the review are exactly the downloaded file's pages.
  // reportPhotos feeds the content signature — any photo add / delete /
  // reorder / caption edit invalidates the cached PDF automatically.
  const previewReport = {
    id: report.id,
    reportNumber: report.reportNumber,
    updatedAt: report.updatedAt,
    pdfUrl: `/api/metro-inspections/${report.id}/pdf`,
    reportPhotos: (report.photos ?? []).map((p) => ({ id: p.id, sortOrder: p.sortOrder, caption: p.caption })),
  };

  async function downloadPdf() {
    if (!report || pdfBusy) return;
    setPdfBusy(true);
    try {
      // The shared accessor sends the Authorization Bearer fallback even
      // when the browser blocks cookies on the preview origin (a raw <a>
      // link used to 401 in that case) and re-uses the review's cached
      // generation instead of generating the PDF a second time.
      const blob = await getReportPdfBlob(previewReport);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_")}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${a.download}`);
    } catch (e) {
      toast.error(`PDF download failed: ${(e as Error).message}`);
    } finally {
      setPdfBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Shared report header — back link + actions row + type/status badges */}
      <ReportDetailHeader
        onBack={() => setView("pipeline-reports")}
        reportType={reportType}
        status={report.status}
        revisionNumber={report.revisionNumber}
        reportNumber={report.reportNumber}
      >
        <DownloadPdfButton onClick={() => void downloadPdf()} busy={pdfBusy} />
        {canEdit && ["Draft", "Returned for Revision", "Changes Pending Review"].includes(report.status) ? (
          <Button onClick={() => openEditMetroReport(report.id)}>
            <Pencil className="mr-2 h-4 w-4" /> Edit
          </Button>
        ) : null}
        {canSubmit ? (
          <Button disabled={actionBusy} onClick={() => void doAction("submit")}>
            {actionBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
            Submit for Review
          </Button>
        ) : null}
        {canApprove ? (
          <Button disabled={actionBusy} onClick={() => void doAction("approve")}>
            <FileCheck2 className="mr-2 h-4 w-4" /> Approve
          </Button>
        ) : null}
        {canApprove ? (
          <Button variant="outline" className="border-red-300 text-red-600" onClick={() => setShowReturnBox((s) => !s)}>
            <Undo2 className="mr-2 h-4 w-4" /> Return
          </Button>
        ) : null}
        {canRevise ? (
          <Button variant="outline" disabled={actionBusy} onClick={() => void doAction("revise")}>
            <Pencil className="mr-2 h-4 w-4" /> Revise
          </Button>
        ) : null}
      </ReportDetailHeader>

      {error ? <div className="text-sm text-red-600">{error}</div> : null}
      {report.status === "Returned for Revision" && report.reviewComments ? (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <strong>Returned for revision:</strong> {report.reviewComments}
        </div>
      ) : null}
      {showReturnBox ? (
        <Card>
          <CardContent className="space-y-2 p-4">
            <Textarea
              rows={3}
              value={returnComments}
              placeholder="Review comments (mandatory, at least 10 characters)"
              onChange={(e) => setReturnComments(e.target.value)}
            />
            <Button
              size="sm"
              className="h-8 text-xs"
              disabled={actionBusy || returnComments.trim().length < 10}
              onClick={() => void doAction("return", { reviewComments: returnComments.trim() })}
            >
              Confirm return for revision
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {/* The preview renders the ACTUAL exported PDF page (pdf.js) inside an
          A4 frame — identical header band, tables, photographs with their
          Figure captions, sign-off and page numbers as the downloaded file. */}
      <PdfPagePreview report={previewReport} />

      {/* Revision history */}
      {(report.revisions ?? []).length ? (
        <Card>
          <CardContent className="p-5">
            <h3 className="mb-2 text-sm font-bold text-zinc-700">Revision History</h3>
            <div className="space-y-1 text-xs">
              {(report.revisions ?? []).map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-2 rounded border px-2 py-1.5">
                  <span className="font-semibold">Rev {r.revisionNumber}</span>
                  <Badge variant="outline" className="text-[10px]">{r.status}</Badge>
                  <span className="text-zinc-500">{new Date(r.revisionDate).toLocaleString()}</span>
                  {r.revisedByName ? <span className="text-zinc-500">by {r.revisedByName}</span> : null}
                  {r.changeDescription ? <span className="text-zinc-600">{r.changeDescription}</span> : null}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
