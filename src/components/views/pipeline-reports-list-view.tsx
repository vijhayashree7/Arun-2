"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import {
  History,
  Plus,
  Search,
  Loader2,
  FileText,
  Calendar,
  User as UserIcon,
  ShieldCheck,
  AlertTriangle,
  ChevronRight,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { toast } from "sonner";

interface PipelineReportListItem {
  id: string;
  reportNumber: string;
  reportType: "PIPELINE_THICKNESS" | "PIPELINE_VISUAL" | "PIPELINE_CONDITION" | "PIPELINE_DPT" | "PIPELINE_MPT" | "PIPELINE_WELD_SCAN" | "VESSEL_DPT" | "VESSEL_MPT" | "VESSEL_WELD_SCAN" | "VESSEL_UTM" | "VESSEL_COMBINED" | "TANK_DPT" | "TANK_MPT" | "TANK_WELD_SCAN" | "TANK_UTM" | "RLE";
  inspectionDate: string;
  status: "Draft" | "Submitted" | "Approved" | "Rejected" | "Superseded";
  revisionNumber: number;
  pipelineDescription: string | null;
  pipelineIdentificationNumber: string | null;
  isometricDrawingNumber: string | null;
  materialOfConstruction: string | null;
  isDemo: boolean;
  client: { id: string; name: string };
  plant: { id: string; name: string; location: string | null };
  inspector: { id: string; name: string };
  approver: { id: string; name: string } | null;
  updatedAt?: string;
  createdAt?: string;
  submittedAt?: string | null;
  _count: { measurements: number; revisions: number; visualObservations: number };
}

// Metro reports (fourth main category) — fetched from their own API
// and merged into the same history table, labelled "Metro …".
interface MetroReportListItem {
  id: string;
  reportNumber: string;
  reportType: "METRO_MPT" | "METRO_DPT" | "METRO_UT" | "METRO_WPQT";
  inspectionDate: string;
  status: string;
  revisionNumber: number;
  client: { id: string; name: string };
  location?: string | null;
  plant?: { id: string; name: string; location?: string | null } | null;
  inspector: { id: string; name: string };
  approvedBy?: { id: string; name: string } | null;
  updatedAt?: string;
  createdAt?: string;
  submittedAt?: string | null;
}

interface ClientItem {
  id: string;
  name: string;
  plants: Array<{ id: string; name: string; location: string | null }>;
}

interface VbtReportListItem {
  id: string;
  reportNumber: string;
  reportType: "VBT";
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  location?: string | null;
  client: { id: string; name: string };
  inspector: { id: string; name: string };
  updatedAt?: string;
  createdAt?: string;
  submittedAt?: string | null;
}

// ECT / RFET reports (seventh + eighth module entries) — same list shape
// as VBT, independent APIs.
interface EctReportListItem {
  id: string;
  reportNumber: string;
  reportType: "ECT";
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  location?: string | null;
  client: { id: string; name: string };
  inspector: { id: string; name: string };
  updatedAt?: string;
  createdAt?: string;
  submittedAt?: string | null;
}

interface RfetReportListItem {
  id: string;
  reportNumber: string;
  reportType: "RFET";
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  location?: string | null;
  client: { id: string; name: string };
  inspector: { id: string; name: string };
  updatedAt?: string;
  createdAt?: string;
  submittedAt?: string | null;
}

// Hardness Testing reports (ninth main category) — same list shape as
// VBT / ECT / RFET, independent API.
interface HardnessReportListItem {
  id: string;
  reportNumber: string;
  reportType: "HARDNESS";
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  location?: string | null;
  client: { id: string; name: string };
  inspector: { id: string; name: string };
  updatedAt?: string;
  createdAt?: string;
  submittedAt?: string | null;
}

// Hose Scope Inspection reports (twelfth main category) — same list
// shape as the other independent modules, independent API.
interface HoseScopeReportListItem {
  id: string;
  reportNumber: string;
  reportType: "HOSE_SCOPE";
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  location?: string | null;
  client: { id: string; name: string };
  inspector: { id: string; name: string };
  updatedAt?: string;
  createdAt?: string;
  submittedAt?: string | null;
}

// Tank RLA reports (thirteenth main category) — same list shape as the
// other independent modules, independent API.
interface TankRlaReportListItem {
  id: string;
  reportNumber: string;
  reportType: "TANK_RLA";
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  location?: string | null;
  client: { id: string; name: string };
  inspector: { id: string; name: string };
  updatedAt?: string;
  createdAt?: string;
  submittedAt?: string | null;
}

// UT (GOV) reports (tenth main category) — same list shape, independent
// API; reportType is VESSEL_UT or PIPING_UT.
interface UtGovReportListItem {
  id: string;
  reportNumber: string;
  reportType: "VESSEL_UT" | "PIPING_UT";
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  location?: string | null;
  client: { id: string; name: string };
  inspector: { id: string; name: string };
  updatedAt?: string;
  createdAt?: string;
  submittedAt?: string | null;
}

const STATUS_COLOR: Record<string, string> = {
  Draft: "border-zinc-400 text-zinc-600",
  "Submitted for Review": "border-blue-500 text-blue-700",
  "Returned for Revision": "border-red-500 text-red-700",
  Approved: "border-emerald-500 text-emerald-700",
  "Changes Pending Review": "border-amber-500 text-amber-700",
  // Legacy statuses (shouldn't appear after migration but kept for safety)
  Submitted: "border-blue-500 text-blue-700",
  Rejected: "border-red-500 text-red-700",
  Superseded: "border-zinc-400 text-zinc-500",
};

const REPORT_TYPE_LABEL: Record<string, { label: string; color: string }> = {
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
  VESSEL_COMBINED:    { label: "Combined NDT", color: "border-amber-500 text-amber-700" },
  RLE:                { label: "RLA", color: "border-indigo-500 text-indigo-700" },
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
  BORES:              { label: "Borescope", color: "border-amber-600 text-amber-700" },
  HOSE_SCOPE:         { label: "Hose Scope", color: "border-rose-600 text-rose-700" },
  TANK_RLA:           { label: "Tank RLA", color: "border-fuchsia-600 text-fuchsia-700" },
};

// RLA reports (Remaining Life Assessment) — independent storage, the same
// history surface as every other module.
interface RlaReportListItem {
  id: string;
  reportNumber: string;
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  location?: string | null;
  client: { id: string; name: string };
  inspector: { id: string; name: string };
  updatedAt?: string;
  createdAt?: string;
}

// Borescope Inspection reports (eleventh main category) — independent
// storage, the same history surface as every other module.
interface BorescopeReportListItem {
  id: string;
  reportNumber: string;
  reportType: string;
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  location?: string | null;
  client: { id: string; name: string };
  inspector: { id: string; name: string };
  updatedAt?: string;
  createdAt?: string;
  submittedAt?: string | null;
}

export function PipelineReportsListView() {
  const { user, openPipelineReport, openNewPipelineReport, openMetroReport, openVbtReport, openEctReport, openRfetReport, openHardnessReport, openUtGovReport, openRlaReport, openBorescopeReport, openHoseScopeReport, openTankRlaReport, refreshKey } = useAppStore();
  // Any authenticated user (admin or employee) can create reports — they
  // become the inspector of record.
  const canCreate = !!user;

  const [items, setItems] = useState<PipelineReportListItem[]>([]);
  const [metroItems, setMetroItems] = useState<MetroReportListItem[]>([]);
  const [vbtItems, setVbtItems] = useState<VbtReportListItem[]>([]);
  const [ectItems, setEctItems] = useState<EctReportListItem[]>([]);
  const [rfetItems, setRfetItems] = useState<RfetReportListItem[]>([]);
  const [hardnessItems, setHardnessItems] = useState<HardnessReportListItem[]>([]);
  const [utGovItems, setUtGovItems] = useState<UtGovReportListItem[]>([]);
  const [rlaItems, setRlaItems] = useState<RlaReportListItem[]>([]);
  const [borescopeItems, setBorescopeItems] = useState<BorescopeReportListItem[]>([]);
  const [hoseScopeItems, setHoseScopeItems] = useState<HoseScopeReportListItem[]>([]);
  const [tankRlaItems, setTankRlaItems] = useState<TankRlaReportListItem[]>([]);
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [clientId, setClientId] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  useEffect(() => {
    apiFetch<{ items: ClientItem[] }>("/api/clients")
      .then((r) => setClients(r.items))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let mounted = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    const commonFilters = new URLSearchParams();
    if (q) commonFilters.set("q", q);
    if (clientId) commonFilters.set("clientId", clientId);
    if (statusFilter) commonFilters.set("status", statusFilter);
    // The pipeline API caps pageSize at 100 — fetch EVERY page so no
    // previously generated report is omitted from the history.
    const fetchAllPipeline = async (): Promise<PipelineReportListItem[]> => {
      const out: PipelineReportListItem[] = [];
      for (let page = 1; page <= 50; page++) {
        const params = new URLSearchParams({ q, pageSize: "100", page: String(page) });
        if (clientId) params.set("clientId", clientId);
        if (statusFilter) params.set("status", statusFilter);
        const r = await apiFetch<{ items: PipelineReportListItem[] }>(`/api/pipeline-inspections?${params.toString()}`);
        out.push(...r.items);
        if (r.items.length < 100) break;
      }
      return out;
    };
    void fetchAllPipeline()
      .then((r) => {
        if (!mounted) return;
        setItems(r);
      })
      .catch(() => {});
    void apiFetch<{ items: MetroReportListItem[] }>(`/api/metro-inspections?${commonFilters.toString()}`)
      .then((r) => {
        if (!mounted) return;
        setMetroItems(r.items);
      })
      .catch(() => {});
    void apiFetch<{ items: VbtReportListItem[] }>(`/api/vbt?${commonFilters.toString()}`)
      .then((r) => {
        if (!mounted) return;
        setVbtItems(r.items);
      })
      .catch(() => {});
    void apiFetch<{ items: EctReportListItem[] }>(`/api/ect?${commonFilters.toString()}`)
      .then((r) => {
        if (!mounted) return;
        setEctItems(r.items);
      })
      .catch(() => {});
    void apiFetch<{ items: RfetReportListItem[] }>(`/api/rfet?${commonFilters.toString()}`)
      .then((r) => {
        if (!mounted) return;
        setRfetItems(r.items);
      })
      .catch(() => {});
    void apiFetch<{ items: HardnessReportListItem[] }>(`/api/hardness?${commonFilters.toString()}`)
      .then((r) => {
        if (!mounted) return;
        setHardnessItems(r.items);
      })
      .catch(() => {});
    void apiFetch<{ items: RlaReportListItem[] }>(`/api/rla?${commonFilters.toString()}`)
      .then((r) => {
        if (!mounted) return;
        setRlaItems(r.items);
      })
      .catch(() => {});
    void apiFetch<{ items: UtGovReportListItem[] }>(`/api/ut-gov?${commonFilters.toString()}`)
      .then((r) => {
        if (!mounted) return;
        setUtGovItems(r.items);
      })
      .catch(() => {})
      .finally(() => {
        if (!mounted) return;
        setLoading(false);
      });
    void apiFetch<{ items: BorescopeReportListItem[] }>(`/api/borescope?${commonFilters.toString()}`)
      .then((r) => {
        if (!mounted) return;
        setBorescopeItems(r.items);
      })
      .catch(() => {});
    // Hose Scope was consolidated into Borescope (2026-12-16): its reports
    // are migrated into /api/borescope, so the separate hosescope list is no
    // longer fetched or shown (originals kept as DB backup only).
    void apiFetch<{ items: TankRlaReportListItem[] }>(`/api/tank-rla?${commonFilters.toString()}`)
      .then((r) => {
        if (!mounted) return;
        setTankRlaItems(r.items);
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, [q, clientId, statusFilter, refreshKey]);

  // Sort keys for the merged table — DATE-WISE ORDERING (newest inspection
  // first), per the Report History requirement:
  //   1. inspectionDate  — the actual saved report/inspection date (primary)
  //   2. updatedAt       — breaks ties when two reports share the same
  //                        inspection date (the most recently touched one
  //                        rises above the other); createdAt is the final
  //                        fallback for brand-new rows never edited.
  // Previously this sorted by updatedAt first, so any edit bumped a report
  // above newer-dated ones — that is the order the client asked to fix.
  // Missing / unparseable dates fall back to 0 so they never break the sort.
  const inspTsOf = (r: { inspectionDate: string }) =>
    Date.parse(r.inspectionDate) || 0;
  const updTsOf = (r: { updatedAt?: string; createdAt?: string }) =>
    Date.parse(r.updatedAt ?? "") || Date.parse(r.createdAt ?? "") || 0;

const metroItemsRow = (r: MetroReportListItem) => {
                    const typeInfo = REPORT_TYPE_LABEL[r.reportType] ?? REPORT_TYPE_LABEL.METRO_MPT;
                    return (
                      <TableRow
                        key={r.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => openMetroReport(r.id)}
                      >
                        <TableCell className="font-mono text-xs">{r.reportNumber}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-[10px] ${typeInfo.color}`}>
                            {typeInfo.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">{r.client.name}</TableCell>
                        <TableCell className="text-xs">
                          <div>{r.location || r.plant?.name || "—"}</div>
                          {r.plant ? <div className="text-muted-foreground">{r.plant.location ?? "—"}</div> : null}
                        </TableCell>
                        <TableCell className="text-xs max-w-[260px]"><span className="text-muted-foreground">Metro module</span></TableCell>
                        <TableCell className="text-xs">—</TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <Calendar className="h-3 w-3 text-muted-foreground" />
                            {new Date(r.inspectionDate).toLocaleDateString()}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <UserIcon className="h-3 w-3 text-muted-foreground" />
                            {r.inspector.name}
                          </div>
                        </TableCell>
                        <TableCell className="text-center tabular-nums">—</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={STATUS_COLOR[r.status] ?? ""}>
                            {r.status}
                          </Badge>
                          {r.submittedAt ? (
                            <div className="mt-0.5 text-[10px] text-blue-700">
                              Submitted {new Date(r.submittedAt).toLocaleString()}
                            </div>
                          ) : null}
                          {r.status === "Approved" && (
                            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-emerald-700">
                              <ShieldCheck className="h-2.5 w-2.5" /> rev {r.revisionNumber}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    );};

const vbtItemsRow = (r: VbtReportListItem) => {
                    const typeInfo = REPORT_TYPE_LABEL[r.reportType] ?? REPORT_TYPE_LABEL.VBT;
                    return (
                      <TableRow
                        key={r.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => openVbtReport(r.id)}
                      >
                        <TableCell className="font-mono text-xs">{r.reportNumber}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-[10px] ${typeInfo.color}`}>
                            {typeInfo.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">{r.client.name}</TableCell>
                        <TableCell className="text-xs">
                          <div>{r.location || "—"}</div>
                        </TableCell>
                        <TableCell className="text-xs max-w-[260px]"><span className="text-muted-foreground">VBT module</span></TableCell>
                        <TableCell className="text-xs">—</TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <Calendar className="h-3 w-3 text-muted-foreground" />
                            {new Date(r.inspectionDate).toLocaleDateString()}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <UserIcon className="h-3 w-3 text-muted-foreground" />
                            {r.inspectorName}
                          </div>
                        </TableCell>
                        <TableCell className="text-center tabular-nums">—</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={STATUS_COLOR[r.status] ?? ""}>
                            {r.status}
                          </Badge>
                          {r.submittedAt ? (
                            <div className="mt-0.5 text-[10px] text-blue-700">
                              Submitted {new Date(r.submittedAt).toLocaleString()}
                            </div>
                          ) : null}
                          {r.status === "Approved" && (
                            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-emerald-700">
                              <ShieldCheck className="h-2.5 w-2.5" /> rev {r.revisionNumber}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    );};

const ectItemsRow = (r: EctReportListItem) => {
                    const typeInfo = REPORT_TYPE_LABEL[r.reportType] ?? REPORT_TYPE_LABEL.ECT;
                    return (
                      <TableRow
                        key={r.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => openEctReport(r.id)}
                      >
                        <TableCell className="font-mono text-xs">{r.reportNumber}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-[10px] ${typeInfo.color}`}>
                            {typeInfo.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">{r.client.name}</TableCell>
                        <TableCell className="text-xs">
                          <div>{r.location || "—"}</div>
                        </TableCell>
                        <TableCell className="text-xs max-w-[260px]"><span className="text-muted-foreground">ECT module</span></TableCell>
                        <TableCell className="text-xs">—</TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <Calendar className="h-3 w-3 text-muted-foreground" />
                            {new Date(r.inspectionDate).toLocaleDateString()}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <UserIcon className="h-3 w-3 text-muted-foreground" />
                            {r.inspectorName}
                          </div>
                        </TableCell>
                        <TableCell className="text-center tabular-nums">—</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={STATUS_COLOR[r.status] ?? ""}>
                            {r.status}
                          </Badge>
                          {r.submittedAt ? (
                            <div className="mt-0.5 text-[10px] text-blue-700">
                              Submitted {new Date(r.submittedAt).toLocaleString()}
                            </div>
                          ) : null}
                          {r.status === "Approved" && (
                            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-emerald-700">
                              <ShieldCheck className="h-2.5 w-2.5" /> rev {r.revisionNumber}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    );};

const rlaItemsRow = (r: RlaReportListItem) => {
  return (
    <TableRow
      key={r.id}
      className="cursor-pointer hover:bg-muted/50"
      onClick={() => openRlaReport(r.id)}
    >
      <TableCell className="font-mono text-xs">{r.reportNumber}</TableCell>
      <TableCell>
        <Badge variant="outline" className="text-[10px] border-rose-400 text-rose-700">
          RLA
        </Badge>
      </TableCell>
      <TableCell className="text-xs">{r.client.name}</TableCell>
      <TableCell className="text-xs">
        <div>{r.location || "—"}</div>
      </TableCell>
      <TableCell className="text-xs max-w-[260px]"><span className="text-muted-foreground">Remaining Life Assessment module</span></TableCell>
      <TableCell className="text-xs">—</TableCell>
      <TableCell className="text-xs">
        <div className="flex items-center gap-1">
          <Calendar className="h-3 w-3 text-muted-foreground" />
          {new Date(r.inspectionDate).toLocaleDateString()}
        </div>
      </TableCell>
      <TableCell className="text-xs">
        <div className="flex items-center gap-1">
          <UserIcon className="h-3 w-3 text-muted-foreground" />
          {r.inspectorName}
        </div>
      </TableCell>
      <TableCell className="text-center tabular-nums">—</TableCell>
      <TableCell>
        <Badge variant="outline" className={STATUS_COLOR[r.status] ?? ""}>
          {r.status}
        </Badge>
        {r.status === "Approved" && (
          <div className="mt-0.5 flex items-center gap-1 text-[10px] text-emerald-700">
            <ShieldCheck className="h-2.5 w-2.5" /> rev {r.revisionNumber}
          </div>
        )}
      </TableCell>
      <TableCell>
        <ChevronRight className="h-4 w-4 text-muted-foreground" />
      </TableCell>
    </TableRow>
  );
};

const hardnessItemsRow = (r: HardnessReportListItem) => {
                    const typeInfo = REPORT_TYPE_LABEL[r.reportType] ?? REPORT_TYPE_LABEL.HARDNESS;
                    return (
                      <TableRow
                        key={r.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => openHardnessReport(r.id)}
                      >
                        <TableCell className="font-mono text-xs">{r.reportNumber}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-[10px] ${typeInfo.color}`}>
                            {typeInfo.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">{r.client.name}</TableCell>
                        <TableCell className="text-xs">
                          <div>{r.location || "—"}</div>
                        </TableCell>
                        <TableCell className="text-xs max-w-[260px]"><span className="text-muted-foreground">Hardness Testing module</span></TableCell>
                        <TableCell className="text-xs">—</TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <Calendar className="h-3 w-3 text-muted-foreground" />
                            {new Date(r.inspectionDate).toLocaleDateString()}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <UserIcon className="h-3 w-3 text-muted-foreground" />
                            {r.inspectorName}
                          </div>
                        </TableCell>
                        <TableCell className="text-center tabular-nums">—</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={STATUS_COLOR[r.status] ?? ""}>
                            {r.status}
                          </Badge>
                          {r.submittedAt ? (
                            <div className="mt-0.5 text-[10px] text-blue-700">
                              Submitted {new Date(r.submittedAt).toLocaleString()}
                            </div>
                          ) : null}
                          {r.status === "Approved" && (
                            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-emerald-700">
                              <ShieldCheck className="h-2.5 w-2.5" /> rev {r.revisionNumber}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    );};

// UT (GOV) reports (tenth main category) — same row shape as the other
// independent modules; labelled with the exact variant (Vessel UT / Piping UT).
const utGovItemsRow = (r: UtGovReportListItem) => {
                    const typeInfo = REPORT_TYPE_LABEL[r.reportType] ?? REPORT_TYPE_LABEL.VESSEL_UT;
                    return (
                      <TableRow
                        key={r.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => openUtGovReport(r.id)}
                      >
                        <TableCell className="font-mono text-xs">{r.reportNumber}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-[10px] ${typeInfo.color}`}>
                            {typeInfo.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">{r.client.name}</TableCell>
                        <TableCell className="text-xs">
                          <div>{r.location || "—"}</div>
                        </TableCell>
                        <TableCell className="text-xs max-w-[260px]"><span className="text-muted-foreground">UT (GOV) module</span></TableCell>
                        <TableCell className="text-xs">—</TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <Calendar className="h-3 w-3 text-muted-foreground" />
                            {new Date(r.inspectionDate).toLocaleDateString()}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <UserIcon className="h-3 w-3 text-muted-foreground" />
                            {r.inspectorName}
                          </div>
                        </TableCell>
                        <TableCell className="text-center tabular-nums">—</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={STATUS_COLOR[r.status] ?? ""}>
                            {r.status}
                          </Badge>
                          {r.submittedAt ? (
                            <div className="mt-0.5 text-[10px] text-blue-700">
                              Submitted {new Date(r.submittedAt).toLocaleString()}
                            </div>
                          ) : null}
                          {r.status === "Approved" && (
                            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-emerald-700">
                              <ShieldCheck className="h-2.5 w-2.5" /> rev {r.revisionNumber}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    );};

// Borescope Inspection reports (eleventh main category) — same row shape as
// the other independent modules.
const borescopeItemsRow = (r: BorescopeReportListItem) => {
                    const typeInfo = REPORT_TYPE_LABEL[r.reportType] ?? REPORT_TYPE_LABEL.BORES;
                    return (
                      <TableRow
                        key={r.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => openBorescopeReport(r.id)}
                      >
                        <TableCell className="font-mono text-xs">{r.reportNumber}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-[10px] ${typeInfo.color}`}>
                            {typeInfo.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">{r.client.name}</TableCell>
                        <TableCell className="text-xs">
                          <div>{r.location || "—"}</div>
                        </TableCell>
                        <TableCell className="text-xs max-w-[260px]"><span className="text-muted-foreground">Borescope module</span></TableCell>
                        <TableCell className="text-xs">—</TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <Calendar className="h-3 w-3 text-muted-foreground" />
                            {new Date(r.inspectionDate).toLocaleDateString()}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <UserIcon className="h-3 w-3 text-muted-foreground" />
                            {r.inspectorName}
                          </div>
                        </TableCell>
                        <TableCell className="text-center tabular-nums">—</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={STATUS_COLOR[r.status] ?? ""}>
                            {r.status}
                          </Badge>
                          {r.submittedAt ? (
                            <div className="mt-0.5 text-[10px] text-blue-700">
                              Submitted {new Date(r.submittedAt).toLocaleString()}
                            </div>
                          ) : null}
                          {r.status === "Approved" && (
                            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-emerald-700">
                              <ShieldCheck className="h-2.5 w-2.5" /> rev {r.revisionNumber}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    );};

const rfetItemsRow = (r: RfetReportListItem) => {
                    const typeInfo = REPORT_TYPE_LABEL[r.reportType] ?? REPORT_TYPE_LABEL.RFET;
                    return (
                      <TableRow
                        key={r.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => openRfetReport(r.id)}
                      >
                        <TableCell className="font-mono text-xs">{r.reportNumber}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-[10px] ${typeInfo.color}`}>
                            {typeInfo.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">{r.client.name}</TableCell>
                        <TableCell className="text-xs">
                          <div>{r.location || "—"}</div>
                        </TableCell>
                        <TableCell className="text-xs max-w-[260px]"><span className="text-muted-foreground">RFET module</span></TableCell>
                        <TableCell className="text-xs">—</TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <Calendar className="h-3 w-3 text-muted-foreground" />
                            {new Date(r.inspectionDate).toLocaleDateString()}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <UserIcon className="h-3 w-3 text-muted-foreground" />
                            {r.inspectorName}
                          </div>
                        </TableCell>
                        <TableCell className="text-center tabular-nums">—</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={STATUS_COLOR[r.status] ?? ""}>
                            {r.status}
                          </Badge>
                          {r.submittedAt ? (
                            <div className="mt-0.5 text-[10px] text-blue-700">
                              Submitted {new Date(r.submittedAt).toLocaleString()}
                            </div>
                          ) : null}
                          {r.status === "Approved" && (
                            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-emerald-700">
                              <ShieldCheck className="h-2.5 w-2.5" /> rev {r.revisionNumber}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    );};

const itemsRow = (r: PipelineReportListItem) => {
                    const typeInfo = REPORT_TYPE_LABEL[r.reportType] ?? REPORT_TYPE_LABEL.PIPELINE_THICKNESS;
                    // Points counter: thickness uses measurements, visual uses visualObservations,
                    // condition has no rows (shows "—")
                    const pointsCount =
                      r.reportType === "PIPELINE_THICKNESS" ? r._count.measurements :
                      r.reportType === "PIPELINE_VISUAL" ? r._count.visualObservations :
                      null;
                    return (
                    <TableRow
                      key={r.id}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => openPipelineReport(r.id)}
                    >
                      <TableCell className="font-mono text-xs">
                        {r.reportNumber}
                        {r.isDemo && (
                          <Badge variant="outline" className="ml-1 text-[10px]">DEMO</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`text-[10px] ${typeInfo.color}`}>
                          {typeInfo.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">{r.client.name}</TableCell>
                      <TableCell className="text-xs">
                        <div>{r.plant.name}</div>
                        <div className="text-muted-foreground">{r.plant.location ?? "—"}</div>
                      </TableCell>
                      <TableCell className="text-xs max-w-[260px]">
                        <div className="truncate">{r.pipelineDescription ?? "—"}</div>
                        <div className="text-muted-foreground font-mono">
                          {r.pipelineIdentificationNumber ?? ""}
                          {r.isometricDrawingNumber ? ` · ${r.isometricDrawingNumber}` : ""}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">{r.materialOfConstruction ?? "—"}</TableCell>
                      <TableCell className="text-xs">
                        <div className="flex items-center gap-1">
                          <Calendar className="h-3 w-3 text-muted-foreground" />
                          {new Date(r.inspectionDate).toLocaleDateString()}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">
                        <div className="flex items-center gap-1">
                          <UserIcon className="h-3 w-3 text-muted-foreground" />
                          {r.inspector.name}
                        </div>
                      </TableCell>
                      <TableCell className="text-center tabular-nums">
                        {pointsCount === null ? "—" : pointsCount}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={STATUS_COLOR[r.status] ?? ""}>
                          {r.status}
                        </Badge>
                        {r.submittedAt ? (
                          <div className="mt-0.5 text-[10px] text-blue-700">
                            Submitted {new Date(r.submittedAt).toLocaleString()}
                          </div>
                        ) : null}
                        {r.status === "Approved" && r.approver && (
                          <div className="mt-0.5 flex items-center gap-1 text-[10px] text-emerald-700">
                            <ShieldCheck className="h-2.5 w-2.5" /> rev {r.revisionNumber}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </TableCell>
                    </TableRow>
                  );};

const hoseScopeItemsRow = (r: HoseScopeReportListItem) => {
                    const typeInfo = REPORT_TYPE_LABEL[r.reportType] ?? REPORT_TYPE_LABEL.HOSE_SCOPE;
                    return (
                      <TableRow
                        key={r.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => openHoseScopeReport(r.id)}
                      >
                        <TableCell className="font-mono text-xs">{r.reportNumber}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-[10px] ${typeInfo.color}`}>
                            {typeInfo.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">{r.client.name}</TableCell>
                        <TableCell className="text-xs">
                          <div>{r.location || "—"}</div>
                        </TableCell>
                        <TableCell className="text-xs max-w-[260px]"><span className="text-muted-foreground">Hose Scope module</span></TableCell>
                        <TableCell className="text-xs">—</TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <Calendar className="h-3 w-3 text-muted-foreground" />
                            {new Date(r.inspectionDate).toLocaleDateString()}
                          </div>
                        </TableCell>
                        <TableCell>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    );};

const tankRlaItemsRow = (r: TankRlaReportListItem) => {
                    const typeInfo = REPORT_TYPE_LABEL[r.reportType] ?? REPORT_TYPE_LABEL.TANK_RLA;
                    return (
                      <TableRow
                        key={r.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => openTankRlaReport(r.id)}
                      >
                        <TableCell className="font-mono text-xs">{r.reportNumber}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-[10px] ${typeInfo.color}`}>
                            {typeInfo.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">{r.client.name}</TableCell>
                        <TableCell className="text-xs">
                          <div>{r.location || "—"}</div>
                        </TableCell>
                        <TableCell className="text-xs max-w-[260px]"><span className="text-muted-foreground">Tank RLA module</span></TableCell>
                        <TableCell className="text-xs">—</TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <Calendar className="h-3 w-3 text-muted-foreground" />
                            {new Date(r.inspectionDate).toLocaleDateString()}
                          </div>
                        </TableCell>
                        <TableCell>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    );};

  // All module lists merge into ONE table, sorted DATE-WISE: newest
  // inspection date first, with updatedAt breaking ties (then the stable
  // key so equal-timestamp rows never reorder between renders). Every
  // record renders exactly once: nothing hidden, nothing duplicated.
  const mergedRows: Array<{ key: string; inspTs: number; updTs: number; el: ReactNode }> = [];
  for (const r of metroItems) mergedRows.push({ key: r.id, inspTs: inspTsOf(r), updTs: updTsOf(r), el: metroItemsRow(r) });
  for (const r of vbtItems) mergedRows.push({ key: r.id, inspTs: inspTsOf(r), updTs: updTsOf(r), el: vbtItemsRow(r) });
  for (const r of ectItems) mergedRows.push({ key: r.id, inspTs: inspTsOf(r), updTs: updTsOf(r), el: ectItemsRow(r) });
  for (const r of rfetItems) mergedRows.push({ key: r.id, inspTs: inspTsOf(r), updTs: updTsOf(r), el: rfetItemsRow(r) });
  for (const r of hardnessItems) mergedRows.push({ key: r.id, inspTs: inspTsOf(r), updTs: updTsOf(r), el: hardnessItemsRow(r) });
  for (const r of utGovItems) mergedRows.push({ key: r.id, inspTs: inspTsOf(r), updTs: updTsOf(r), el: utGovItemsRow(r) });
  for (const r of borescopeItems) mergedRows.push({ key: r.id, inspTs: inspTsOf(r), updTs: updTsOf(r), el: borescopeItemsRow(r) });
  // Hose Scope consolidated into Borescope — its rows are no longer listed here.
  for (const r of tankRlaItems) mergedRows.push({ key: r.id, inspTs: inspTsOf(r), updTs: updTsOf(r), el: tankRlaItemsRow(r) });
  for (const r of rlaItems) mergedRows.push({ key: r.id, inspTs: inspTsOf(r), updTs: updTsOf(r), el: rlaItemsRow(r) });
  for (const r of items) mergedRows.push({ key: r.id, inspTs: inspTsOf(r), updTs: updTsOf(r), el: itemsRow(r) });
  mergedRows.sort(
    (a, b) => (b.inspTs - a.inspTs) || (b.updTs - a.updTs) || a.key.localeCompare(b.key),
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <History className="h-6 w-6 text-amber-600" /> Report History
          </h1>
          <p className="text-sm text-muted-foreground">
            Previously created piping and vessel inspection reports — drafts,
            reports submitted for review, returned reports, and approved reports.
            Click <strong>New Inspection Report</strong> to pick the equipment
            type and test type, then start a new inspection.
          </p>
        </div>
        {canCreate && (
          <Button onClick={() => openNewPipelineReport()}>
            <Plus className="mr-2 h-4 w-4" /> New Inspection Report
          </Button>
        )}
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div>
              <Label className="text-xs">Search</Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-9"
                  placeholder="Report #, pipeline, isometric..."
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">Client</Label>
              <Select value={clientId || "ALL"} onValueChange={(v) => setClientId(v === "ALL" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="All clients" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All clients</SelectItem>
                  {clients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Status</Label>
              <Select value={statusFilter || "ALL"} onValueChange={(v) => setStatusFilter(v === "ALL" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="All statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All statuses</SelectItem>
                  <SelectItem value="Draft">Draft</SelectItem>
                  <SelectItem value="Submitted for Review">Submitted for Review</SelectItem>
                  <SelectItem value="Returned for Revision">Returned for Revision</SelectItem>
                  <SelectItem value="Approved">Approved</SelectItem>
                  <SelectItem value="Changes Pending Review">Changes Pending Review</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {loading && (
            <div className="flex items-center gap-2 p-8 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading reports...
            </div>
          )}
          {!loading && items.length === 0 && metroItems.length === 0 && vbtItems.length === 0 && ectItems.length === 0 && rfetItems.length === 0 && (
            <div className="p-8 text-center text-muted-foreground text-sm">
              No reports found. Click <strong>New Inspection Report</strong> to create one.
            </div>
          )}
          {!loading && items.length > 0 && (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Report #</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Client</TableHead>
                    <TableHead>Plant / Location</TableHead>
                    <TableHead>Pipeline</TableHead>
                    <TableHead>MOC</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Inspector</TableHead>
                    <TableHead className="text-center">Points</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {mergedRows.map((row) => (
                    <Fragment key={row.key}>{row.el}</Fragment>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-amber-300 bg-amber-50">
        <CardContent className="flex items-start gap-3 p-3">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
          <p className="text-xs text-amber-900">
            <strong>Reference standards:</strong> All nominal wall thickness values
            are sourced from publicly published ASME B36.10M / B36.19M reference
            tables and are marked <code className="rounded bg-amber-100 px-1">UNVERIFIED</code> until
            an authorized administrator confirms them against the licensed / official
            ASME standard edition. The third column (Nominal Thickness) is a
            dimensional reference value — it is <em>distinct from</em> the
            measured remaining wall thickness and is not, by itself, an
            inspection pass / fail criterion.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
