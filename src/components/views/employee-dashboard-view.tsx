"use client";

import { useEffect, useState } from "react";
import {
  FileText,
  Edit,
  RotateCcw,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ChevronRight,
  Loader2,
  Plus,
  Eye,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { CompanyReportsSection } from "@/components/views/company-reports-section";

interface SummaryItem {
  module: "PIPELINE" | "METRO" | "VBT" | "ECT" | "RFET" | "HARDNESS" | "UTGOV";
  id: string;
  reportNumber: string;
  reportType: string;
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  submittedAt: string | null;
  updatedAt: string;
  createdAt: string;
  client: { id: string; name: string };
  plant: { id: string; name: string; location: string | null } | null;
  location: string | null;
  pipelineDescription: string | null;
  reviewComments: string | null;
  returnedAt: string | null;
  returnedBy: { id: string; name: string } | null;
  approvedAt: string | null;
  approver: { id: string; name: string } | null;
  inspector: { id: string; name: string };
  isDemo?: boolean;
}

interface EmployeeSummary {
  counts: {
    myTotalReports: number;
    myDrafts: number;
    mySubmitted: number;
    myReturned: number;
    myApproved: number;
    myChangesPending: number;
  };
  // Unified row from /api/employee-summary — one shape for every report
  // family (UT Pipeline / Vessel / Tank incl. Weld Scan + DPT + MPT, Metro,
  // VBT, ECT, RFET) with the module discriminator + submission time.
  draftList: SummaryItem[];
  returnedList: SummaryItem[];
  approvedList: SummaryItem[];
  /** ALL the employee's reports, newest first (any status). */
  recentList: SummaryItem[];

}

const REPORT_TYPE_BADGE: Record<string, { label: string; color: string }> = {
  PIPELINE_THICKNESS: { label: "Thickness", color: "border-emerald-500 text-emerald-700" },
  PIPELINE_VISUAL:    { label: "Visual",    color: "border-blue-500 text-blue-700" },
  PIPELINE_CONDITION: { label: "Condition", color: "border-amber-500 text-amber-700" },
  PIPELINE_DPT:       { label: "DPT/DPPT", color: "border-purple-500 text-purple-700" },
  PIPELINE_MPT:       { label: "MPT",      color: "border-orange-500 text-orange-700" },
  PIPELINE_WELD_SCAN: { label: "Weld Scan", color: "border-cyan-500 text-cyan-700" },
  VESSEL_DPT:         { label: "Vessel DPT", color: "border-purple-500 text-purple-700" },
  VESSEL_MPT:         { label: "Vessel MPT", color: "border-orange-500 text-orange-700" },
  VESSEL_WELD_SCAN:   { label: "Vessel Weld Scan", color: "border-cyan-500 text-cyan-700" },
  VESSEL_UTM:         { label: "Vessel UT Thickness", color: "border-emerald-500 text-emerald-700" },
  TANK_DPT:           { label: "Tank DPT", color: "border-fuchsia-500 text-fuchsia-700" },
  TANK_MPT:           { label: "Tank MPT", color: "border-amber-500 text-amber-700" },
  TANK_WELD_SCAN:     { label: "Tank Weld Scan", color: "border-sky-500 text-sky-700" },
  TANK_UTM:           { label: "Tank UT Thickness", color: "border-teal-500 text-teal-700" },
  METRO_MPT:          { label: "Metro MPT", color: "border-orange-500 text-orange-700" },
  METRO_DPT:          { label: "Metro DPT", color: "border-purple-500 text-purple-700" },
  METRO_UT:           { label: "Metro UT", color: "border-emerald-500 text-emerald-700" },
  METRO_WPQT:         { label: "Metro WPQT", color: "border-cyan-500 text-cyan-700" },
  VBT:                { label: "VBT", color: "border-lime-600 text-lime-700" },
  ECT:                { label: "ECT", color: "border-indigo-500 text-indigo-700" },
  RFET:               { label: "RFET", color: "border-violet-500 text-violet-700" },
  HARDNESS:           { label: "Hardness Testing", color: "border-slate-500 text-slate-700" },
  VESSEL_UT:          { label: "UT (GOV) — Vessel UT", color: "border-cyan-600 text-cyan-700" },
  PIPING_UT:          { label: "UT (GOV) — Piping UT", color: "border-cyan-600 text-cyan-700" },
};

const STATUS_BADGE: Record<string, string> = {
  Draft: "border-zinc-400 text-zinc-600",
  "Submitted for Review": "border-blue-500 text-blue-700",
  "Returned for Revision": "border-red-500 text-red-700",
  Approved: "border-emerald-500 text-emerald-700",
  "Changes Pending Review": "border-amber-500 text-amber-700",
};

export function EmployeeDashboardView() {
  const {
    openPipelineReport, openMetroReport, openVbtReport,
    openEctReport, openRfetReport, openHardnessReport, openUtGovReport, openNewPipelineReport, refreshKey,
  } = useAppStore();
  // Open the right editor for the row's module — the dashboard covers every
  // report family, not just the pipeline one.
  const openByModule = (r: SummaryItem) => {
    if (r.module === "METRO") openMetroReport(r.id);
    else if (r.module === "VBT") openVbtReport(r.id);
    else if (r.module === "ECT") openEctReport(r.id);
    else if (r.module === "RFET") openRfetReport(r.id);
    else if (r.module === "HARDNESS") openHardnessReport(r.id);
    else if (r.module === "UTGOV") openUtGovReport(r.id);
    else openPipelineReport(r.id);
  };
  const [summary, setSummary] = useState<EmployeeSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    void apiFetch<EmployeeSummary>("/api/employee-summary")
      .then((s) => {
        if (!mounted) return;
        // Defensive defaults (client request): a summary missing a list
        // (older server build, partial response) renders as an empty list
        // instead of crashing on `.length`. Never used to hide errors —
        // request failures still surface through the error banner below.
        setSummary({
          ...s,
          counts: s.counts,
          draftList: s.draftList ?? [],
          returnedList: s.returnedList ?? [],
          approvedList: s.approvedList ?? [],
          recentList: s.recentList ?? [],
        });
      })
      .catch((e) => mounted && setError(e.message))
      .finally(() => mounted && setLoading(false));
    return () => { mounted = false; };
  }, [refreshKey]);

  if (loading) {
    return (
      <div className="p-8 text-muted-foreground flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading your dashboard...
      </div>
    );
  }
  if (error) return <div className="p-8 text-red-600">Failed to load: {error}</div>;
  if (!summary) return null;

  const cards = [
    { label: "My Reports", value: summary.counts.myTotalReports, icon: FileText, color: "text-zinc-700" },
    { label: "Drafts", value: summary.counts.myDrafts, icon: Edit, color: "text-blue-700" },
    { label: "Submitted", value: summary.counts.mySubmitted, icon: Clock, color: "text-blue-700" },
    { label: "Returned", value: summary.counts.myReturned, icon: RotateCcw, color: "text-red-700" },
    { label: "Approved", value: summary.counts.myApproved, icon: CheckCircle2, color: "text-emerald-700" },
    { label: "Changes Pending", value: summary.counts.myChangesPending, icon: AlertTriangle, color: "text-amber-700" },
  ];

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <img
            src="/aruntech-logo.png"
            alt="ArunTech logo"
            width={170}
            height={222}
            className="h-11 w-auto object-contain"
          />
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Employee Dashboard</h1>
            <p className="text-sm text-muted-foreground">
              Create inspection reports, submit them for admin approval, and manage your drafts.
            </p>
          </div>
        </div>
        <Button onClick={() => openNewPipelineReport()}>
          <Plus className="mr-2 h-4 w-4" /> New Report
        </Button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <Card key={c.label}>
              <CardContent className="flex flex-col items-start gap-1 p-4">
                <Icon className={`h-5 w-5 ${c.color}`} />
                <div className="text-2xl font-bold tabular-nums">{c.value}</div>
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground leading-tight">
                  {c.label}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Companies — reports grouped by client/company, newest first. */}
      <CompanyReportsSection />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Returned reports — needs attention */}
        <Card className="border-red-200">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <RotateCcw className="h-4 w-4 text-red-700" /> Returned for Revision
            </CardTitle>
            <CardDescription>
              Admin has returned these reports. Address the comments and resubmit.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {summary.returnedList.length === 0 && (
              <p className="text-sm text-muted-foreground py-3 text-center">
                No returned reports. You're all caught up.
              </p>
            )}
            {summary.returnedList.map((r) => {
              const ti = REPORT_TYPE_BADGE[r.reportType] ?? REPORT_TYPE_BADGE.PIPELINE_THICKNESS;
              return (
              <button
                key={r.id}
                onClick={() => openByModule(r)}
                className="w-full text-left rounded-md border border-red-200 bg-red-50/50 p-3 hover:bg-red-50 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold">{r.reportNumber}</span>
                      <Badge variant="outline" className="border-red-500 text-red-700">
                        Returned
                      </Badge>
                      <Badge variant="outline" className={`text-[10px] ${ti.color}`}>{ti.label}</Badge>
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground truncate">
                      {r.client.name} · {r.plant?.name ?? r.location ?? "—"}
                    </div>
                    {r.reviewComments && (
                      <div className="mt-1 text-xs text-red-800 italic line-clamp-2">
                        "{r.reviewComments}"
                      </div>
                    )}
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      Returned by {r.returnedBy?.name ?? "—"}
                      {r.returnedAt ? ` on ${new Date(r.returnedAt).toLocaleDateString()}` : ""}
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </div>
              </button>
              );
            })}
          </CardContent>
        </Card>

        {/* Draft reports — continue editing */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Edit className="h-4 w-4 text-blue-700" /> Continue Editing
            </CardTitle>
            <CardDescription>
              Your draft reports. Pick up where you left off.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {summary.draftList.length === 0 && (
              <p className="text-sm text-muted-foreground py-3 text-center">
                No drafts. Click "New Report" to start one.
              </p>
            )}
            {summary.draftList.map((r) => {
              const ti = REPORT_TYPE_BADGE[r.reportType] ?? REPORT_TYPE_BADGE.PIPELINE_THICKNESS;
              return (
              <button
                key={r.id}
                onClick={() => openByModule(r)}
                className="w-full text-left rounded-md border p-3 hover:bg-muted/50 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold">{r.reportNumber}</span>
                      <Badge variant="outline" className="border-zinc-400 text-zinc-600">Draft</Badge>
                      <Badge variant="outline" className={`text-[10px] ${ti.color}`}>{ti.label}</Badge>
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground truncate">
                      {r.client.name} · {r.plant?.name ?? r.location ?? "—"}
                    </div>
                    <div className="text-xs truncate">{r.pipelineDescription ?? "—"}</div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  {"updated " + new Date(r.updatedAt).toLocaleDateString()}
                </div>
              </button>
              );
            })}
          </CardContent>
        </Card>
      </div>

      {/* Approved reports */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CheckCircle2 className="h-4 w-4 text-emerald-700" /> My Approved Reports
          </CardTitle>
          <CardDescription>
            Reports admin has approved. You can view, download the PDF, or revise
            (creates a new revision that needs admin approval).
          </CardDescription>
        </CardHeader>
        <CardContent>
          {summary.approvedList.length === 0 && (
            <p className="text-sm text-muted-foreground py-3 text-center">
              No approved reports yet. Submit a report and wait for admin approval.
            </p>
          )}
          <div className="space-y-2">
            {summary.approvedList.map((r) => {
              const ti = REPORT_TYPE_BADGE[r.reportType] ?? REPORT_TYPE_BADGE.PIPELINE_THICKNESS;
              return (
              <button
                key={r.id}
                onClick={() => openByModule(r)}
                className="w-full text-left rounded-md border p-3 hover:bg-muted/50 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold">{r.reportNumber}</span>
                      <Badge variant="outline" className="border-emerald-500 text-emerald-700">
                        Approved
                      </Badge>
                      <Badge variant="outline" className={`text-[10px] ${ti.color}`}>{ti.label}</Badge>
                      {r.revisionNumber > 1 && (
                        <Badge variant="outline" className="text-[10px]">Rev {r.revisionNumber}</Badge>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">{r.client.name}</div>
                  </div>
                  <div className="text-right text-xs text-muted-foreground">
                    <div>Approved: {r.approvedAt ? new Date(r.approvedAt).toLocaleDateString() : "—"}</div>
                    <div>By: {r.approver?.name ?? "—"}</div>
                  </div>
                </div>
              </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Recent reports — every report of the employee across all modules,
          newest first, with its live status (and the submission time when it
          has been sent for review). Stays synchronized with Report History. */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Clock className="h-4 w-4 text-blue-700" /> My Recent Reports
          </CardTitle>
          <CardDescription>
            Your latest reports across all modules — newest first, with the
            current review status.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {summary.recentList.length === 0 && (
            <p className="text-sm text-muted-foreground py-3 text-center">
              No reports yet. Click "New Report" to start one.
            </p>
          )}
          <div className="space-y-2">
            {summary.recentList.map((r) => {
              const ti = REPORT_TYPE_BADGE[r.reportType] ?? REPORT_TYPE_BADGE.PIPELINE_THICKNESS;
              return (
              <button
                key={r.id}
                onClick={() => openByModule(r)}
                className="w-full text-left rounded-md border p-3 hover:bg-muted/50 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-sm font-semibold">{r.reportNumber}</span>
                      <Badge variant="outline" className={STATUS_BADGE[r.status] ?? ""}>
                        {r.status}
                      </Badge>
                      <Badge variant="outline" className={`text-[10px] ${ti.color}`}>{ti.label}</Badge>
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground truncate">
                      {r.client.name} · {r.plant?.name ?? r.location ?? "—"}
                    </div>
                    {r.reviewComments && r.status === "Returned for Revision" && (
                      <div className="mt-1 text-xs text-red-800 italic line-clamp-2">
                        "{r.reviewComments}"
                      </div>
                    )}
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </div>
                <div className="mt-1 flex items-center gap-3 text-[11px] text-muted-foreground flex-wrap">
                  {r.submittedAt ? (
                    <span className="text-blue-700">
                      Submitted {new Date(r.submittedAt).toLocaleString()}
                    </span>
                  ) : null}
                  {r.status === "Approved" && r.approvedAt ? (
                    <span className="text-emerald-700">
                      Approved {new Date(r.approvedAt).toLocaleString()}
                    </span>
                  ) : null}
                  <span>Updated {new Date(r.updatedAt).toLocaleString()}</span>
                </div>
              </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card className="border-amber-300 bg-amber-50">
        <CardContent className="flex items-start gap-3 p-4">
          <Badge variant="outline" className="border-amber-500 text-amber-800 bg-white">DEMO</Badge>
          <p className="text-xs text-amber-900">
            Use the sidebar to access Report History. As an employee, you can
            create new reports, edit your own drafts and returned reports, and
            revise approved reports (creating a new revision that needs admin
            approval). You can't approve your own reports or see other
            employees' reports.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

const _ = Eye; // keep import warning-free
export { _ };
