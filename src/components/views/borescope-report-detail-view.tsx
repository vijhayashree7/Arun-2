"use client";

// ─── Borescope report preview / review screen ───
// Renders the saved Borescope report through the shared pdf.js page preview
// (identical to the downloaded PDF) with the standard approval-workflow
// actions (Submit / Approve / Return / Revise / PDF download). Mirrors the
// Hardness / UT (GOV) detail views; the other modules are not touched.
import { useCallback, useEffect, useState } from "react";
import { FileCheck2, FileText, Loader2, Pencil, Send, Undo2 } from "lucide-react";
import { DownloadPdfButton } from "@/components/ui/download-pdf-button";
import { ReportDetailHeader } from "@/components/ui/report-detail-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { PdfPagePreview, getReportPdfBlob } from "@/components/views/pdf-page-preview";
import { toast } from "sonner";

interface BorescopeReportRecord {
  id: string;
  reportNumber: string;
  reportType: string;
  updatedAt?: string;
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  location?: string | null;
  formState: string | null;
  reviewComments?: string | null;
  approvedByName?: string | null;
  pdfPath?: string | null;
  client?: { id: string; name: string };
}

export function BorescopeReportDetailView() {
  const { selectedBorescopeReportId, setView, openEditBorescopeReport, goToMyDashboard, refresh, user } = useAppStore();
  const [report, setReport] = useState<BorescopeReportRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [wordBusy, setWordBusy] = useState(false);
  const [returnComments, setReturnComments] = useState("");
  const [showReturnBox, setShowReturnBox] = useState(false);

  const load = useCallback(async () => {
    if (!selectedBorescopeReportId) return;
    setLoading(true);
    setError("");
    try {
      const r = await apiFetch<BorescopeReportRecord>(`/api/borescope/${selectedBorescopeReportId}`);
      setReport(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load report");
    } finally {
      setLoading(false);
    }
  }, [selectedBorescopeReportId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function doAction(action: string, extra?: Record<string, unknown>) {
    if (!report) return;
    setActionBusy(true);
    setError("");
    try {
      await apiFetch(`/api/borescope/${report.id}/actions`, {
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
  const canSubmit = ["Draft", "Returned for Revision"].includes(report.status);
  const canApprove = isAdmin && ["Submitted for Review", "Changes Pending Review"].includes(report.status);
  const canRevise = ["Approved"].includes(report.status);

  const previewReport = {
    id: report.id,
    reportNumber: report.reportNumber,
    updatedAt: report.updatedAt,
    pdfUrl: `/api/borescope/${report.id}/pdf`,
    sigExtra: `${report.status}|${report.revisionNumber}`,
  };

  async function downloadPdf() {
    if (!report || pdfBusy) return;
    setPdfBusy(true);
    try {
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

  async function downloadWord() {
    if (!report || wordBusy) return;
    setWordBusy(true);
    try {
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(`/api/borescope/${report.id}/word`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_")}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${a.download}`);
    } catch (e) {
      toast.error(`Word download failed: ${(e as Error).message}`);
    } finally {
      setWordBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <ReportDetailHeader
        onBack={() => setView("pipeline-reports")}
        reportType={report.reportType}
        status={report.status}
        revisionNumber={report.revisionNumber}
        reportNumber={report.reportNumber}
      >
        <DownloadPdfButton onClick={() => void downloadPdf()} busy={pdfBusy} />
        {/* Download Word — the editable .docx counterpart of the PDF above;
            same outline styling and busy behaviour, BORESCOPE only. */}
        <Button variant="outline" onClick={() => void downloadWord()} disabled={wordBusy}>
          {wordBusy ? <Loader2 className="animate-spin" /> : <FileText />}
          {wordBusy ? "Generating…" : "Download Word"}
        </Button>
        {isAdmin || ["Draft", "Returned for Revision", "Changes Pending Review"].includes(report.status) ? (
          <Button onClick={() => openEditBorescopeReport(report.id)}>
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
          A4 frame — identical header band, cover, tables and page numbers as
          the downloaded file. */}
      <PdfPagePreview report={previewReport} />
    </div>
  );
}
