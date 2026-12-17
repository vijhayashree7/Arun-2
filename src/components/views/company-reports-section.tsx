"use client";

// Companies section — shared by the Employee and Admin dashboards.
//
// Groups the logged-in user's reports (every report family that lives in the
// PipelineInspection table: Piping / Vessel / Tank UT, DPT, MPT, Weld Scan,
// RLA, …) under the CLIENT / COMPANY selected on each report. Grouping is
// automatic and keyed on the client database ID (Client.name is @unique, so
// casing / spacing differences can never produce duplicate company cards).
//
// Data comes live from GET /api/pipeline-inspections, which already enforces
// the role-based access model: employees see only their own reports, admins
// see every report. No report is duplicated, deleted or overwritten — this
// view only reads.
//
// Within each company, reports are ordered by inspection date, newest first
// (same date-wise sort as Report History). The whole list can be filtered by
// report type and free-text-searched by report number or company name.

import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  Search,
  Loader2,
  Calendar,
  Eye,
  Pencil,
  ChevronDown,
  FolderOpen,
} from "lucide-react";
import { DownloadPdfButton } from "@/components/ui/download-pdf-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { toast } from "sonner";

interface ReportItem {
  id: string;
  reportNumber: string;
  reportType: string;
  inspectionDate: string;
  fromDate: string | null;
  toDate: string | null;
  createdAt: string;
  updatedAt: string;
  status: string;
  revisionNumber: number;
  inspectionArea: string | null;
  pipelineDescription: string | null;
  pipelineIdentificationNumber: string | null;
  isometricDrawingNumber: string | null;
  inspectorId: string;
  client: { id: string; name: string };
  plant: { id: string; name: string; location: string | null };
}

// Same status + report-type styling as Report History so the two surfaces
// stay visually consistent.
const STATUS_COLOR: Record<string, string> = {
  Draft: "border-zinc-400 text-zinc-600",
  "Submitted for Review": "border-blue-500 text-blue-700",
  "Returned for Revision": "border-red-500 text-red-700",
  Approved: "border-emerald-500 text-emerald-700",
  "Changes Pending Review": "border-amber-500 text-amber-700",
  Submitted: "border-blue-500 text-blue-700",
  Rejected: "border-red-500 text-red-700",
  Superseded: "border-zinc-400 text-zinc-500",
};

const REPORT_TYPE_LABEL: Record<string, { label: string; color: string }> = {
  PIPELINE_THICKNESS: { label: "Pipeline Thickness", color: "border-emerald-500 text-emerald-700" },
  PIPELINE_DPT: { label: "Piping DPT", color: "border-purple-500 text-purple-700" },
  PIPELINE_MPT: { label: "Piping MPT", color: "border-orange-500 text-orange-700" },
  PIPELINE_WELD_SCAN: { label: "Piping Weld Scan", color: "border-cyan-500 text-cyan-700" },
  PIPELINE_VISUAL: { label: "Piping Visual", color: "border-blue-500 text-blue-700" },
  PIPELINE_CONDITION: { label: "Piping Condition", color: "border-amber-500 text-amber-700" },
  VESSEL_UTM: { label: "Vessel UT Thickness", color: "border-emerald-500 text-emerald-700" },
  VESSEL_DPT: { label: "Vessel DPT", color: "border-purple-500 text-purple-700" },
  VESSEL_MPT: { label: "Vessel MPT", color: "border-orange-500 text-orange-700" },
  VESSEL_WELD_SCAN: { label: "Vessel Weld Scan", color: "border-cyan-500 text-cyan-700" },
  TANK_UTM: { label: "Tank UT Thickness", color: "border-teal-500 text-teal-700" },
  TANK_DPT: { label: "Tank DPT", color: "border-fuchsia-500 text-fuchsia-700" },
  TANK_MPT: { label: "Tank MPT", color: "border-amber-500 text-amber-700" },
  TANK_WELD_SCAN: { label: "Tank Weld Scan", color: "border-sky-500 text-sky-700" },
  RLE: { label: "RLA (Remaining Life)", color: "border-indigo-500 text-indigo-700" },
};

// Report types offered in the type filter — built from the labels above so
// the filter never offers a type the section cannot display.
const TYPE_OPTIONS = Object.entries(REPORT_TYPE_LABEL).map(([value, { label }]) => ({
  value,
  label,
}));

// Parse a date string safely — returns null for missing / invalid values so
// the sort never throws on bad data. Used for the inspection-date ordering.
function parseDate(s: string | null | undefined): number {
  if (!s) return 0;
  const t = Date.parse(s);
  return Number.isNaN(t) ? 0 : t;
}

interface CompanyGroup {
  client: { id: string; name: string };
  reports: ReportItem[];
}

export function CompanyReportsSection() {
  const { user, openPipelineReport, openEditPipelineReport, refreshKey } = useAppStore();

  const [reports, setReports] = useState<ReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [pdfBusyId, setPdfBusyId] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    // Fetch up to 200 of the user's reports (employees see only their own via
    // the API's role filter; admins see all). The API already sorts by
    // inspection date desc — we re-sort client-side too so the order is
    // correct even if the API's default ever changes.
    const params = new URLSearchParams({ pageSize: "200" });
    void apiFetch<{ items: ReportItem[] }>(`/api/pipeline-inspections?${params.toString()}`)
      .then((r) => {
        if (!mounted) return;
        setReports(r.items ?? []);
        // Auto-expand the first company so the user immediately sees reports
        // without having to click — but only the first, to keep the page short.
        if ((r.items ?? []).length > 0) {
          const firstClient = [...(r.items ?? [])].sort(
            (a, b) => parseDate(b.inspectionDate) - parseDate(a.inspectionDate),
          )[0]?.client.id;
          if (firstClient) setExpanded({ [firstClient]: true });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!mounted) return;
        setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [refreshKey]);

  const isAdmin = user?.dashboardRole === "ADMIN";
  function canEdit(r: ReportItem) {
    if (!user) return false;
    if (isAdmin) return true;
    const isOwner = r.inspectorId === user.id;
    return isOwner && (r.status === "Draft" || r.status === "Returned for Revision");
  }

  async function downloadPdf(r: ReportItem) {
    if (pdfBusyId) return;
    setPdfBusyId(r.id);
    try {
      const token =
        typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(`/api/pipeline-inspections/${r.id}/pdf`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? `Download failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Inspection_Report_${r.reportNumber.replace(/[^a-zA-Z0-9-]/g, "_")}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded PDF for ${r.reportNumber}`);
    } catch (e) {
      const err = e as Error;
      toast.error(`PDF download failed: ${err.message}`);
    } finally {
      setPdfBusyId(null);
    }
  }

  // Apply the report-type + free-text filters, then group by client. The
  // search matches report number OR company name (case-insensitive) so users
  // can find a report by either, exactly as requested.
  const groups: CompanyGroup[] = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = reports.filter((r) => {
      if (typeFilter && r.reportType !== typeFilter) return false;
      if (needle) {
        const hay =
          `${r.reportNumber} ${r.client.name} ${r.pipelineDescription ?? ""} ${r.inspectionArea ?? ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    const byClient = new Map<string, CompanyGroup>();
    for (const r of filtered) {
      // Group key is the client database ID — Client.name is @unique, so two
      // clients with the same name in different casing/spaces cannot exist.
      // This guarantees one card per company with no duplicates.
      const key = r.client.id;
      const g = byClient.get(key);
      if (g) g.reports.push(r);
      else byClient.set(key, { client: r.client, reports: [r] });
    }
    return [...byClient.values()]
      .map((g) => ({
        ...g,
        // Newest inspection date first within each company; updatedAt breaks
        // ties when two reports share the same inspection date.
        reports: [...g.reports].sort(
          (a, b) =>
            parseDate(b.inspectionDate) - parseDate(a.inspectionDate) ||
            parseDate(b.updatedAt) - parseDate(a.updatedAt),
        ),
      }))
      .sort((a, b) => a.client.name.localeCompare(b.client.name, undefined, { sensitivity: "base" }));
  }, [reports, q, typeFilter]);

  const totalShown = groups.reduce((n, g) => n + g.reports.length, 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Building2 className="h-4 w-4 text-amber-600" /> Companies
        </CardTitle>
        <CardDescription>
          Reports grouped by client / company — newest inspection first within each company.
          Click a company to expand its reports.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Search + report-type filter — consistent with Report History's controls. */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label className="text-xs">Search</Label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                placeholder="Report no. or company name..."
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
          </div>
          <div>
            <Label className="text-xs">Report Type</Label>
            <Select value={typeFilter || "ALL"} onValueChange={(v) => setTypeFilter(v === "ALL" ? "" : v)}>
              <SelectTrigger>
                <SelectValue placeholder="All types" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All types</SelectItem>
                {TYPE_OPTIONS.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {loading && (
          <div className="flex items-center gap-2 p-6 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading companies...
          </div>
        )}

        {!loading && groups.length === 0 && (
          <p className="p-6 text-center text-sm text-muted-foreground">
            {reports.length === 0
              ? "No reports yet. Reports you create appear here grouped by company."
              : "No reports match your search / filter."}
          </p>
        )}

        {!loading && groups.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              {totalShown} report{totalShown === 1 ? "" : "s"} across {groups.length}{" "}
              compan{groups.length === 1 ? "y" : "ies"}.
            </p>
            {groups.map((g) => {
              const isOpen = !!expanded[g.client.id];
              return (
                <Collapsible
                  key={g.client.id}
                  open={isOpen}
                  onOpenChange={(o) => setExpanded((e) => ({ ...e, [g.client.id]: o }))}
                >
                  <div className="rounded-md border">
                    <CollapsibleTrigger asChild>
                      <button
                        className="flex w-full items-center justify-between gap-2 p-3 text-left hover:bg-muted/40 transition-colors"
                        aria-expanded={isOpen}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <span className="truncate font-medium">{g.client.name}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {g.reports.length} report{g.reports.length === 1 ? "" : "s"}
                          </Badge>
                        </div>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${
                            isOpen ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <div className="border-t">
                        {g.reports.map((r) => {
                          const ti = REPORT_TYPE_LABEL[r.reportType];
                          const inspDate = r.fromDate ?? r.inspectionDate;
                          return (
                            <button
                              key={r.id}
                              onClick={() => openPipelineReport(r.id)}
                              className="flex w-full flex-col gap-1 p-3 text-left hover:bg-muted/30 transition-colors border-b last:border-b-0"
                            >
                              <div className="flex items-start justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-mono text-sm font-semibold">
                                    {r.reportNumber}
                                  </span>
                                  {ti && (
                                    <Badge variant="outline" className={`text-[10px] ${ti.color}`}>
                                      {ti.label}
                                    </Badge>
                                  )}
                                  <Badge variant="outline" className={`text-[10px] ${STATUS_COLOR[r.status] ?? ""}`}>
                                    {r.status}
                                  </Badge>
                                  {r.revisionNumber > 1 && (
                                    <Badge variant="outline" className="text-[10px]">
                                      Rev {r.revisionNumber}
                                    </Badge>
                                  )}
                                </div>
                                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2 text-xs"
                                    title="View report"
                                    onClick={() => openPipelineReport(r.id)}
                                  >
                                    <Eye className="mr-1 h-3 w-3" /> View
                                  </Button>
                                  {canEdit(r) && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 px-2 text-xs"
                                      title="Continue editing"
                                      onClick={() => openEditPipelineReport(r.id)}
                                    >
                                      <Pencil className="mr-1 h-3 w-3" /> Edit
                                    </Button>
                                  )}
                                  <DownloadPdfButton
                                    onClick={() => void downloadPdf(r)}
                                    busy={pdfBusyId === r.id}
                                    disabled={pdfBusyId !== null}
                                    size="sm"
                                  />
                                </div>
                              </div>
                              <div className="text-xs text-muted-foreground truncate">
                                {(r.inspectionArea || r.pipelineDescription || "—")}
                                {r.plant?.name ? ` · ${r.plant.name}` : ""}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                                <span className="inline-flex items-center gap-1">
                                  <Calendar className="h-3 w-3" />
                                  Inspection: {new Date(inspDate).toLocaleDateString()}
                                </span>
                                <span>Created: {new Date(r.createdAt).toLocaleDateString()}</span>
                                <span>Updated: {new Date(r.updatedAt).toLocaleDateString()}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </CollapsibleContent>
                  </div>
                </Collapsible>
              );
            })}
          </div>
        )}

        {!loading && reports.length > 0 && (
          <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <FolderOpen className="h-3 w-3" /> Click any company to expand or collapse its reports.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
