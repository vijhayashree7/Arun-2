"use client";

// ─── Metro report form view ───
// One view, four independent forms (MPT / DPT / UT / WPQT) reproducing
// the four official Metro reference documents. New reports start with a
// Step-1 header (client / plant / report number) and then open the
// type-specific form. Photos persist through the Metro photos API.
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useAutosave, readAutosaveBackup } from "@/hooks/use-autosave";
import { AutosaveStatus } from "@/components/autosave-status";
import { ArrowLeft, ArrowRight, Loader2, Plus, RotateCcw, Save, Trash2, X } from "lucide-react";
import {
  METRO_DPT_RESULT_COLS,
  METRO_MPT_RESULT_COLS,
  readHiddenResultCols,
  visibleResultCols as filterVisibleCols,
} from "@/lib/metro-result-columns";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { ConsumableSelector, WS_MACHINE_MAKES, WS_MACHINE_MODELS } from "./pipeline-report-form-view";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import {
  METRO_TYPE_LABELS,
  type MetroReportType,
  type MetroFormState,
  defaultMetroFormState,
  emptyMptRow,
  emptyDptRow,
  emptyUtProbe,
  emptyUtRow,
  MPT_YOKE_TYPES,
  MPT_MAGNETIC_MEDIUMS,
  MPT_CONTRAST_MEDIUMS,
  MPT_CURRENT_TYPES,
  MPT_SURFACE_CONDITIONS,
  MPT_DEMAGNETIZE,
  MPT_SURFACE_TEMPERATURES,
  MPT_POLE_SPACINGS,
  MPT_RESULTS,
  WELD_TYPES,
  MOC_OPTIONS,
  readUtCustomColumns,
  withMetroHeaderValues,
  normalizeMinutesInput,
  DPT_MATERIALS,
  DPT_SURFACE_CONDITION_KEYS,
  DPT_STAGE_KEYS,
  YES_NO_NA,
  UT_PROBE_TYPES,
  UT_PROBE_ANGLES,
  UT_FREQUENCIES,
  UT_PROBE_SIZES,
  UT_COUPLANTS,
  UT_FLAW_SIZING,
  WPQT_WELD_PROCESSES,
  WPQT_ROD_OR_PLATE,
  WPQT_JOINT_TYPES,
  WPQT_POSITIONS,
  METRO_COMPANY_NAME,
  METRO_COMPANY_ADDRESS,
  METRO_REPORT_TITLES,
  wpqtCertificateStatement,
} from "@/lib/metro-form";
import {
  FieldDate,
  FieldInput,
  FieldSelect,
  FieldReadOnlyText,
  sanitizeNumericInput,
  FieldTextarea,
  PhotoGalleryManager,
  CertPhotoBox,
  type MetroPhotoItem,
} from "@/components/views/metro-report-form-ui";

interface MetroReportRecord {
  id: string;
  reportNumber: string;
  reportType: string;
  clientId: string;
  location?: string | null;
  plantId: string | null;
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  formState: string | null;
  reviewComments?: string | null;
  client?: { id: string; name: string };
  plant?: { id: string; name: string; location?: string | null };
}

interface ClientItem { id: string; name: string }

type StateRec = Record<string, unknown>;

export function MetroReportFormView() {
  const { pendingMetroReportType, selectedMetroReportId, setView, goToMyDashboard, refresh } = useAppStore();
  const [report, setReport] = useState<MetroReportRecord | null>(null);
  const [state, setState] = useState<StateRec>({});
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [photos, setPhotos] = useState<MetroPhotoItem[]>([]);
  const [certPhoto, setCertPhoto] = useState<MetroPhotoItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // ─── Step-1 (new report) header fields ───
  const [newType] = useState<MetroReportType | null>(pendingMetroReportType);
  const [reportNumber, setReportNumber] = useState("");
  const [clientId, setClientId] = useState("");
  // Free-text location — replaces the former Plant / Yard dropdown so
  // employees can type any plant, yard, fabrication yard, project site
  // or other location description without predefined options.
  const [location, setLocation] = useState("");
  const [inspectorName, setInspectorName] = useState("");
  const [inspectionDate, setInspectionDate] = useState(new Date().toISOString().slice(0, 10));

  const isEditMode = Boolean(selectedMetroReportId);

  const loadClients = useCallback(async () => {
    // Metro client master list — the official Metro-category clients only
    // (see the `metro` flag on the Client master data). The shared
    // Piping / Vessel / Tank list is a different scope and stays unchanged.
    const res = await apiFetch<{ items: ClientItem[] }>("/api/clients?scope=metro");
    setClients(res.items ?? []);
  }, []);

  const loadPhotos = useCallback(async (reportId: string) => {
    // Both lists load in parallel — the gallery and the certificate box
    // populate together instead of waiting on two serial round-trips.
    const [res, cert] = await Promise.all([
      apiFetch<{ items: MetroPhotoItem[] }>(`/api/metro-inspections/${reportId}/photos?category=INSPECTION`),
      apiFetch<{ items: MetroPhotoItem[] }>(`/api/metro-inspections/${reportId}/photos?category=CERTIFICATE`),
    ]);
    setPhotos(res.items ?? []);
    setCertPhoto((cert.items ?? [])[0] ?? null);
  }, []);

  useEffect(() => {
    void loadClients().catch(() => {});
  }, [loadClients]);

  useEffect(() => {
    if (!selectedMetroReportId) return;
    setLoading(true);
    apiFetch<MetroReportRecord>(`/api/metro-inspections/${selectedMetroReportId}`)
      .then((r) => {
        setReport(r);
        let loadedState: StateRec = {};
        try {
          loadedState = JSON.parse(r.formState ?? "{}") as StateRec;
        } catch {
          loadedState = defaultMetroFormState(r.reportType as MetroReportType) as unknown as StateRec;
        }
        setState(loadedState);
        setReportNumber(r.reportNumber);
        setClientId(r.clientId);
        // Historical report opened for edit: its client predates the Metro
        // master list and must stay selectable (and display by name) even
        // though it is not part of the current 22-client Metro list.
        if (r.client && r.clientId) {
          setClients((prev) =>
            prev.some((c) => c.id === r.client!.id) ? prev : [...prev, { id: r.client!.id, name: r.client!.name }],
          );
        }
        setLocation(r.location ?? r.plant?.name ?? "");
        setInspectorName(r.inspectorName);
        setInspectionDate((r.inspectionDate ?? "").slice(0, 10));
        const serverSnap = JSON.stringify({ reportNumber: r.reportNumber, location: r.location ?? r.plant?.name ?? "", inspectorName: r.inspectorName, inspectionDate: (r.inspectionDate ?? "").slice(0, 10), state: loadedState });
        autosave.setBaseline(serverSnap);
        const backup = readAutosaveBackup(`aruntech:autosave:metro:${r.id}`);
        if (backup && backup.ts > Date.parse((r as { updatedAt?: string }).updatedAt ?? "") && backup.snapshot !== serverSnap) {
          try {
            const parsed = JSON.parse(backup.snapshot) as { reportNumber?: string; location?: string; inspectorName?: string; inspectionDate?: string; state?: StateRec };
            if (parsed.reportNumber !== undefined) setReportNumber(parsed.reportNumber);
            if (parsed.location !== undefined) setLocation(parsed.location);
            if (parsed.inspectorName !== undefined) setInspectorName(parsed.inspectorName);
            if (parsed.inspectionDate !== undefined) setInspectionDate(parsed.inspectionDate);
            if (parsed.state) setState(parsed.state);
            toast.success(`Recovered unsaved changes from ${new Date(backup.ts).toLocaleTimeString()} — saved automatically.`);
          } catch { /* corrupted backup — ignore */ }
        }
        void loadPhotos(r.id).catch(() => {});
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load report"))
      .finally(() => setLoading(false));
  }, [selectedMetroReportId, loadPhotos]);

  // ── application-wide autosave (client request): edit mode only — the
  // report already exists here, so autosave only ever PUTs. ──
  const AUTOSAVE_EDITABLE = ["Draft", "Returned for Revision", "Changes Pending Review"];
  const autosaveSnapshot = useMemo(
    () => JSON.stringify({ reportNumber, location, inspectorName, inspectionDate, state }),
    [reportNumber, location, inspectorName, inspectionDate, state],
  );
  const autosave = useAutosave({
    enabled: Boolean(report) && AUTOSAVE_EDITABLE.includes(report?.status ?? ""),
    snapshot: autosaveSnapshot,
    save: () => saveDraft("dashboard", { silent: true }).then((savedId) => Boolean(savedId)),
    storageKey: report ? `aruntech:autosave:metro:${report.id}` : null,
    debounceMs: 1200,
  });

  const set = useCallback((key: string, value: unknown) => {
    setState((s) => ({ ...s, [key]: value }));
  }, []);

  const setNested = useCallback((obj: string, key: string, value: unknown) => {
    setState((s) => ({
      ...s,
      [obj]: { ...((s[obj] as StateRec) ?? {}), [key]: value },
    }));
  }, []);

  // The Report Header (Client / Report Number / Location) is the single
  // source of truth for these three values. Mirror them live into the
  // corresponding per-type information fields (rendered read-only in the
  // form below) so they stay synchronized while typing and are persisted
  // with the report on save. Runs on load too, so reopened reports and
  // revisions pick up the header values.
  useEffect(() => {
    if (!report) return;
    const synced = withMetroHeaderValues(report.reportType, state, {
      reportNumber,
      location,
      clientName: report.client?.name ?? "",
    });
    for (const [k, v] of Object.entries(synced)) {
      if (String((state as StateRec)[k] ?? "") !== String(v ?? "")) set(k, v);
    }
  }, [report, reportNumber, location, set]);

  async function createReport() {
    setError("");
    if (!reportNumber.trim()) {
      setError("Report number is required — please enter a report number.");
      return;
    }
    if (!clientId || !location.trim() || !newType) {
      setError("Client and location are required.");
      return;
    }
    setSaving(true);
    try {
      const created = await apiFetch<MetroReportRecord>("/api/metro-inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportNumber: reportNumber.trim(),
          clientId,
          location: location.trim(),
          reportType: newType,
          inspectorName: inspectorName.trim(),
          inspectionDate,
        }),
      });
      useAppStore.getState().openEditMetroReport(created.id);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create report");
    } finally {
      setSaving(false);
    }
  }

  // Saves the draft, then (like the Piping/Vessel/Tank "Review Report"
  // button) opens the review/preview screen — the existing submission and
  // approval process continues from there.
  async function saveDraft(after: "dashboard" | "review" = "dashboard", opts?: { silent?: boolean }): Promise<string | null> {
    if (!report) return null;
    const quiet = opts?.silent === true;
    if (!quiet) setError("");
    setSaving(true);
    try {
      await apiFetch(`/api/metro-inspections/${report.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportNumber: reportNumber.trim(),
          location: location.trim(),
          inspectorName: inspectorName.trim(),
          inspectionDate,
          formState: state,
        }),
      });
      if (!quiet) {
        refresh();
        if (after === "review") useAppStore.getState().openMetroReport(report.id);
        else goToMyDashboard();
      }
      return report.id;
    } catch (e) {
      if (!quiet) setError(e instanceof Error ? e.message : "Failed to save report");
      return null;
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center p-16 text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading…</div>;
  }

  // ─── NEW REPORT: Step 1 header ───
  if (!isEditMode) {
    return (
      <div className="space-y-6">
        <div className="sticky top-0 z-40 bg-background/95 backdrop-blur pb-2 border-b">
          <Button variant="ghost" size="sm" onClick={() => setView("pipeline-reports")}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to list
          </Button>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">
            New {newType ? METRO_TYPE_LABELS[newType] : "Metro"} Report
          </h1>
          <p className="text-sm text-muted-foreground">The report type cannot be changed after the report is created.</p>
        </div>
        <Card>
          <CardHeader><CardTitle className="text-base">Step 1 — Report Details</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <FieldInput label="Report Number" value={reportNumber} onChange={setReportNumber} placeholder="e.g. MET/001 — type your own report number" />
            <div className="space-y-1">
              <Label className="text-xs font-semibold text-zinc-700">Client</Label>
              <Select value={clientId} onValueChange={setClientId}>
                <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Select client" /></SelectTrigger>
                <SelectContent>
                  {clients.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <FieldInput
              label="Location"
              value={location}
              onChange={setLocation}
              suggest="location"
              placeholder="Type any plant, yard, fabrication yard, project site or other location"
            />
            <FieldDate label="Inspection Date" value={inspectionDate} onChange={setInspectionDate} />
            <FieldInput label="Inspector Name" value={inspectorName} onChange={setInspectorName} suggest="inspectorName" placeholder="Inspector name as printed on the report" />
          </CardContent>
        </Card>
        {error ? <div className="text-sm text-red-600">{error}</div> : null}
        <div className="flex items-center gap-2">
          <Button onClick={createReport} disabled={saving || !newType}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Create Report & Open Form
          </Button>
        </div>
      </div>
    );
  }

  if (!report) {
    return <div className="p-8 text-sm text-muted-foreground">Report not found.</div>;
  }

  const reportType = report.reportType as MetroReportType;
  const clientName = report.client?.name ?? "";

  return (
    <div className="space-y-6" style={{ fontFamily: "Calibri, Carlito, 'Segoe UI', sans-serif", fontSize: "10pt" }}>
      {/* ── application-wide autosave status (client request) ── */}
      <div className="fixed right-4 top-16 z-50">
        <AutosaveStatus status={autosave.status} lastSavedAt={autosave.lastSavedAt} onRetry={autosave.retry} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="sm" onClick={() => useAppStore.getState().openMetroReport(report.id)}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to preview
        </Button>
        <h1 className="text-xl font-bold tracking-tight">{METRO_TYPE_LABELS[reportType]} — {report.reportNumber}</h1>
        <Badge variant="outline" className="border-amber-500 text-amber-700">{report.status}</Badge>
        <span className="text-xs text-muted-foreground">Revision {report.revisionNumber}</span>
      </div>
      {report.status === "Returned for Revision" && report.reviewComments ? (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <strong>Returned for revision:</strong> {report.reviewComments}
        </div>
      ) : null}

      {/* Company header banner — IDENTICAL across all four Metro reports;
          only the report title changes. Mirrors the PDF headerBlock() so the
          editor, live preview (which renders the PDF) and PDF export all show
          the same ArunTech logo + company name + address + report title. */}
      <div className="overflow-hidden rounded-md border border-zinc-500">
        <div className="grid" style={{ gridTemplateColumns: "92px 1fr", gridTemplateRows: "auto auto" }}>
          <div className="row-span-2 flex items-center justify-center border-r border-zinc-500 bg-white p-1.5">
            <img src="/aruntech-logo.png" alt="ArunTech logo" className="max-h-16 w-auto object-contain" />
          </div>
          <div className="bg-white px-3 py-1.5 text-center text-[11pt] font-bold text-zinc-900">{METRO_COMPANY_NAME}</div>
          <div className="bg-white px-3 py-1 text-center text-[10pt] text-zinc-700">{METRO_COMPANY_ADDRESS}</div>
        </div>
        <div className="border-t border-zinc-500 bg-[#f1f4f9] px-3 py-1.5 text-center text-[10.5pt] font-bold text-zinc-900">
          {METRO_REPORT_TITLES[reportType]}
        </div>
      </div>

      {/* Header fields (editable) */}
      <Card>
        <CardHeader><CardTitle className="text-base">Report Header</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <FieldInput label="Report Number" value={reportNumber} onChange={setReportNumber} placeholder="e.g. MET/001 — type your own report number" />
          <FieldInput
            label="Location"
            value={location}
            onChange={setLocation}
            placeholder="Type any plant, yard, fabrication yard, project site or other location"
          />
          <FieldDate label="Inspection Date" value={inspectionDate} onChange={setInspectionDate} />
          <FieldInput label="Inspector Name" value={inspectorName} onChange={setInspectorName} />
          <div className="space-y-1">
            <Label className="text-xs font-semibold text-zinc-700">Client</Label>
            <div className="rounded-md border bg-zinc-50 px-3 py-1.5 text-sm text-zinc-700">{clientName}</div>
          </div>
        </CardContent>
      </Card>

      {error ? <div className="text-sm text-red-600">{error}</div> : null}

      {reportType === "METRO_MPT" && <MptForm state={state} set={set} />}
      {reportType === "METRO_DPT" && <DptForm state={state} set={set} setNested={setNested} />}
      {reportType === "METRO_UT" && <UtForm state={state} set={set} setNested={setNested} />}
      {reportType === "METRO_WPQT" && (
        <WpqtForm
          state={state}
          set={set}
          reportId={report.id}
          certPhoto={certPhoto}
          onRefreshPhotos={() => void loadPhotos(report.id)}
          clientName={clientName}
        />
      )}

      {/* Photographs */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Inspection Photographs</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-md border p-4">
            <PhotoGalleryManager
              reportId={report.id}
              photos={photos}
              onRefresh={() => void loadPhotos(report.id)}
            />
          </div>
        </CardContent>
      </Card>

      {/* Save / submit */}
      <div className="flex items-center gap-2 sticky bottom-0 z-40 bg-background/95 backdrop-blur border-t pt-2 mt-2">
        <Button variant="ghost" onClick={() => useAppStore.getState().openMetroReport(report.id)}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Cancel
        </Button>
        <Button onClick={() => void saveDraft("review")} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Review Report <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

// ─── Shared row-table helpers ─────────────────────────────────────────

function RowActions({ onDelete }: { onDelete: () => void }) {
  return (
    <Button type="button" size="sm" variant="ghost" className="h-7 px-1.5 text-red-500" onClick={onDelete} title="Remove row">
      <Trash2 className="h-3.5 w-3.5" />
    </Button>
  );
}

function CellInput({ value, onChange, placeholder, numericOnly = false, unit }: { value: string; onChange: (v: string) => void; placeholder?: string; numericOnly?: boolean; unit?: string }) {
  // Fixed unit suffix (m / mm / …) drawn inside the cell input — the same
  // pattern as FieldInput's unit: display only, never editable, and hidden
  // when the value already carries its own text (e.g. a legacy "10 m") so
  // a unit can never double. The user types just the number.
  const bare = /^\d+(\.\d+)?$/.test(value.trim());
  const showUnit = !!unit && (value.trim() === "" || bare);
  return (
    <div className="relative">
      <Input
        value={value}
        placeholder={placeholder}
        inputMode={numericOnly ? "decimal" : undefined}
        onChange={(e) => onChange(numericOnly ? sanitizeNumericInput(e.target.value) : e.target.value)}
        className={`h-7 text-xs ${showUnit ? "pr-8" : ""}`}
      />
      {showUnit && unit ? (
        <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] font-medium text-muted-foreground">
          {unit}
        </span>
      ) : null}
    </div>
  );
}

function CellSelect({ value, options, onChange, allowEmpty = false }: { value: string; options: readonly string[]; onChange: (v: string) => void; allowEmpty?: boolean }) {
  // Radix forbids an empty SelectItem value, so the optional "Clear" entry
  // uses a sentinel that maps back to the empty string — fields stay
  // blank/unselected until the user actually chooses a value.
  const EMPTY = "__clear__";
  return (
    <Select value={value} onValueChange={(v) => onChange(v === EMPTY ? "" : v)}>
      <SelectTrigger className="h-7 text-xs"><SelectValue placeholder="Select" /></SelectTrigger>
      <SelectContent>
        {allowEmpty && <SelectItem value={EMPTY}>Clear</SelectItem>}
        {options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/** Joint Type cell: fixed options plus a "Custom" entry that reveals a
 *  separate text input. The TYPED value — not the word "Custom" — is
 *  stored and printed in the report; untouched rows stay blank. */
function JointTypeCell({ value, options, onChange }: { value: string; options: readonly string[]; onChange: (v: string) => void }) {
  const CUSTOM = "Custom";
  const presets = options.filter((o) => o !== CUSTOM);
  const isPreset = presets.includes(value);
  return (
    <div className="space-y-1">
      <CellSelect
        value={value === "" ? "" : isPreset ? value : CUSTOM}
        options={options}
        onChange={(v) => onChange(v)}
      />
      {value !== "" && !isPreset && (
        <CellInput value={value === CUSTOM ? "" : value} onChange={onChange} placeholder="Enter custom joint type" />
      )}
    </div>
  );
}

// ─── MPT form ─────────────────────────────────────────────────────────

function MptForm({ state, set }: { state: StateRec; set: (k: string, v: unknown) => void }) {
  const rows = (state.rows as StateRec[]) ?? [];
  const signOff = (state.signOff as StateRec) ?? {};
  const updateRow = (id: string, key: string, v: unknown) => {
    set("rows", rows.map((r) => (r.id === id ? { ...r, [key]: v } : r)));
  };
  // Removable result columns: × on a heading hides that column in the
  // form, the preview and the PDF without touching the saved row data
  // (keys live in formState.hiddenResultColumns — see metro-result-columns).
  const hiddenResultCols = readHiddenResultCols(state);
  const resultCols = filterVisibleCols(METRO_MPT_RESULT_COLS, hiddenResultCols);
  const hideResultColumn = (key: string) =>
    set("hiddenResultColumns", hiddenResultCols.includes(key)
      ? hiddenResultCols.filter((k) => k !== key)
      : [...hiddenResultCols, key]);
  const resultCell = (key: string, r: StateRec) => {
    switch (key) {
      case "strutId": return <CellInput value={String(r.strutId ?? "")} onChange={(v) => updateRow(String(r.id), "strutId", v)} />;
      case "partNo": return <CellInput value={String(r.partNo ?? "")} onChange={(v) => updateRow(String(r.id), "partNo", v)} />;
      case "description": return <CellInput value={String(r.description ?? "")} onChange={(v) => updateRow(String(r.id), "description", v)} />;
      case "type": return <CellSelect value={String(r.type ?? "")} options={WELD_TYPES} onChange={(v) => updateRow(String(r.id), "type", v)} />;
      case "moc": return <CellSelect value={String(r.moc ?? "")} options={MOC_OPTIONS} onChange={(v) => updateRow(String(r.id), "moc", v)} />;
      case "joint": return <CellInput numericOnly value={String(r.joint ?? "")} onChange={(v) => updateRow(String(r.id), "joint", v)} placeholder="No. of joints" />;
      case "meter": return <CellInput numericOnly unit="m" value={String(r.meter ?? "")} onChange={(v) => updateRow(String(r.id), "meter", v)} placeholder="No. of meters" />;
      case "result": return <CellSelect value={String(r.result ?? "Accepted")} options={MPT_RESULTS} onChange={(v) => updateRow(String(r.id), "result", v)} />;
      case "remarks": return <CellInput value={String(r.remarks ?? "")} onChange={(v) => updateRow(String(r.id), "remarks", v)} />;
      default: return null;
    }
  };
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle className="text-base">Report Information</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FieldReadOnlyText label="Client (line 1 — company & project)" value={String(state.clientLine1 ?? "")} />
          <FieldInput label="Client (line 2 — yard / location)" value={String(state.clientLine2 ?? "")} onChange={(v) => set("clientLine2", v)} placeholder="e.g. Kanchipuram Fabrication Yard" />
          <FieldSelect label="Yoke Type" value={String(state.yokeType ?? "")} options={MPT_YOKE_TYPES} onChange={(v) => set("yokeType", v)} allowOther otherValue={String(state.yokeTypeOther ?? "")} onOtherChange={(v) => set("yokeTypeOther", v)} />
          <FieldInput label="Type of Instrument" value={String(state.typeOfInstrument ?? "")} onChange={(v) => set("typeOfInstrument", v)} />
          <FieldSelect label="Magnetic Medium" value={String(state.magneticMedium ?? "")} options={MPT_MAGNETIC_MEDIUMS} onChange={(v) => set("magneticMedium", v)} allowOther otherValue={String(state.magneticMediumOther ?? "")} onOtherChange={(v) => set("magneticMediumOther", v)} />
          <FieldInput label="Report No." value={String(state.reportNo ?? "")} readOnly />
          <FieldInput label="Instrument Serial Number" value={String(state.instrumentSlNo ?? "")} onChange={(v) => set("instrumentSlNo", v)} />
          <FieldSelect label="Contrast Medium" value={String(state.contrastMedium ?? "")} options={MPT_CONTRAST_MEDIUMS} onChange={(v) => set("contrastMedium", v)} allowOther otherValue={String(state.contrastMediumOther ?? "")} onOtherChange={(v) => set("contrastMediumOther", v)} />
          <FieldDate label="Inspection Date" value={String(state.inspectionDate ?? "")} onChange={(v) => set("inspectionDate", v)} />
          <FieldInput label="Developer Make / Batch Number" value={String(state.developerMakeBatch ?? "")} onChange={(v) => set("developerMakeBatch", v)} />
          <FieldSelect label="Pole Spacing" value={String(state.poleSpacing ?? "")} options={MPT_POLE_SPACINGS} onChange={(v) => set("poleSpacing", v)} allowOther otherValue={String(state.poleSpacingOther ?? "")} onOtherChange={(v) => set("poleSpacingOther", v)} />
          <FieldInput label="Page Number" value={String(state.pageNo ?? "")} onChange={(v) => set("pageNo", v)} />
          <FieldSelect label="Type of Current" value={String(state.typeOfCurrent ?? "")} options={MPT_CURRENT_TYPES} onChange={(v) => set("typeOfCurrent", v)} allowOther otherValue={String(state.typeOfCurrentOther ?? "")} onOtherChange={(v) => set("typeOfCurrentOther", v)} />
          <FieldSelect label="Surface Condition" value={String(state.surfaceCondition ?? "")} options={MPT_SURFACE_CONDITIONS} onChange={(v) => set("surfaceCondition", v)} allowOther otherValue={String(state.surfaceConditionOther ?? "")} onOtherChange={(v) => set("surfaceConditionOther", v)} />
          <FieldInput label="Item Description" value={String(state.itemDescription ?? "")} onChange={(v) => set("itemDescription", v)} />
          <FieldSelect label="Demagnetize" value={String(state.demagnetize ?? "")} options={MPT_DEMAGNETIZE} onChange={(v) => set("demagnetize", v)} />
          <FieldSelect label="Surface Temperature" value={String(state.surfaceTemperature ?? "")} options={MPT_SURFACE_TEMPERATURES} onChange={(v) => set("surfaceTemperature", v)} allowOther otherValue={String(state.surfaceTemperatureOther ?? "")} onOtherChange={(v) => set("surfaceTemperatureOther", v)} />
          <FieldInput label="Test Procedure" value={String(state.testProcedure ?? "")} onChange={(v) => set("testProcedure", v)} placeholder="e.g. ASME Sec.V / AWS D1.1" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">MPT Examination Results</CardTitle>
          <div className="flex items-center gap-2">
            {hiddenResultCols.length > 0 && (
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => set("hiddenResultColumns", [])}>
                <RotateCcw className="mr-1 h-3.5 w-3.5" /> Restore Columns
              </Button>
            )}
            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => set("rows", [...rows, emptyMptRow() as unknown as StateRec])}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Add Row
            </Button>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-xs">
            <thead>
              <tr className="bg-zinc-100">
                <th className="border px-2 py-1.5 text-left font-semibold">Sl. No.</th>
                {resultCols.map((c) => (
                  <th key={c.key} className="border px-2 py-1.5 text-left font-semibold">
                    <span className="inline-flex items-center gap-1">
                      {c.label}
                      {c.removable && (
                        <button
                          type="button"
                          aria-label={`Remove ${c.label} column`}
                          title={`Remove ${c.label} column (data is kept — use Restore Columns to bring it back)`}
                          className="rounded p-0.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                          onClick={() => hideResultColumn(c.key)}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  </th>
                ))}
                <th className="border px-2 py-1.5" aria-label="Row actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={String(r.id)} className="bg-white">
                  <td className="border px-2 py-1 text-center">{i + 1}</td>
                  {resultCols.map((c) => (
                    <td key={c.key} className="border p-1">{resultCell(c.key, r)}</td>
                  ))}
                  <td className="border p-1 text-center"><RowActions onDelete={() => set("rows", rows.filter((x) => x.id !== r.id))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Conclusion & Signatures</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <FieldTextarea label="Conclusion / Remarks" value={String(state.conclusion ?? "")} onChange={(v) => set("conclusion", v)} rows={2} />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-3 rounded-md border p-3">
              <div className="text-xs font-semibold text-zinc-700">Inspected by Arun Tech</div>
              <FieldInput label="Name" value={String(signOff.inspectedName ?? "")} onChange={(v) => set("signOff", { ...signOff, inspectedName: v })} />
              <FieldDate label="Date" value={String(signOff.inspectedDate ?? "")} onChange={(v) => set("signOff", { ...signOff, inspectedDate: v })} />
            </div>
            <div className="space-y-3 rounded-md border p-3">
              <FieldInput label="Reviewed By (auto from Client)" value={String(signOff.approvedByHeading ?? "")} onChange={(v) => set("signOff", { ...signOff, approvedByHeading: v })} />
              <FieldInput label="Name" value={String(signOff.approvedName ?? "")} onChange={(v) => set("signOff", { ...signOff, approvedName: v })} />
              <FieldDate label="Date" value={String(signOff.approvedDate ?? "")} onChange={(v) => set("signOff", { ...signOff, approvedDate: v })} />
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ─── DPT form ─────────────────────────────────────────────────────────

function DptForm({
  state, set, setNested,
}: {
  state: StateRec;
  set: (k: string, v: unknown) => void;
  setNested: (obj: string, key: string, v: unknown) => void;
}) {
  const rows = (state.rows as StateRec[]) ?? [];
  const sc = (state.surfaceCondition as StateRec) ?? {};
  const st = (state.stage as StateRec) ?? {};
  // Removable result columns (same mechanism as the MPT form): hiding a
  // column only affects rendering — the row data stays in formState.rows.
  const hiddenResultCols = readHiddenResultCols(state);
  const resultCols = filterVisibleCols(METRO_DPT_RESULT_COLS, hiddenResultCols);
  const hideResultColumn = (key: string) =>
    set("hiddenResultColumns", hiddenResultCols.includes(key)
      ? hiddenResultCols.filter((k) => k !== key)
      : [...hiddenResultCols, key]);
  const resultCell = (key: string, r: StateRec) => {
    switch (key) {
      case "walerLevel": return <CellInput value={String(r.walerLevel ?? "")} onChange={(v) => updateRow(String(r.id), "walerLevel", v)} />;
      case "strutId": return <CellInput value={String(r.strutId ?? "")} onChange={(v) => updateRow(String(r.id), "strutId", v)} />;
      case "qty": return <CellInput numericOnly value={String(r.qty ?? "")} onChange={(v) => updateRow(String(r.id), "qty", v)} />;
      case "description": return <CellInput value={String(r.description ?? "")} onChange={(v) => updateRow(String(r.id), "description", v)} />;
      case "type": return <CellSelect value={String(r.type ?? "")} options={WELD_TYPES} onChange={(v) => updateRow(String(r.id), "type", v)} />;
      case "moc": return <CellSelect value={String(r.moc ?? "")} options={MOC_OPTIONS} onChange={(v) => updateRow(String(r.id), "moc", v)} />;
      // Joint count sits immediately beside MOC — digits only, never a unit.
      case "numberOfJoints": return <CellInput numericOnly value={String(r.numberOfJoints ?? "")} onChange={(v) => updateRow(String(r.id), "numberOfJoints", v)} placeholder="No. of joints" />;
      // Meter length — numeric input with the fixed "m" unit rendered as a
      // read-only adornment (the same pattern as the MPT Meter column).
      case "meter": return <CellInput numericOnly unit="m" value={String(r.meter ?? "")} onChange={(v) => updateRow(String(r.id), "meter", v)} placeholder="No. of meters" />;
      case "result": return <CellSelect value={String(r.result ?? "Accepted")} options={MPT_RESULTS} onChange={(v) => updateRow(String(r.id), "result", v)} />;
      case "remarks": return <CellInput value={String(r.remarks ?? "")} onChange={(v) => updateRow(String(r.id), "remarks", v)} />;
      default: return null;
    }
  };
  const updateRow = (id: string, key: string, v: unknown) => {
    set("rows", rows.map((r) => (r.id === id ? { ...r, [key]: v } : r)));
  };
  const scOrder = DPT_SURFACE_CONDITION_KEYS;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle className="text-base">Report Information</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {/* Wrapping read-only display — a native input hard-clips long
              company names; the block shows the complete client name. */}
          <FieldReadOnlyText label="Client" value={String(state.clientLine1 ?? "")} />
          <FieldInput label="Sub Contract" value={String(state.subContract ?? "")} onChange={(v) => set("subContract", v)} />
          <FieldInput label="Report No." value={String(state.reportNo ?? "")} readOnly />
          <FieldDate label="Date" value={String(state.date ?? "")} onChange={(v) => set("date", v)} />
          <FieldInput label="Cleaner Make" value={String(state.cleanerMake ?? "")} onChange={(v) => set("cleanerMake", v)} />
          <FieldInput label="Penetrant Make" value={String(state.penetrantMake ?? "")} onChange={(v) => set("penetrantMake", v)} />
          <FieldInput label="Developer Make" value={String(state.developerMake ?? "")} onChange={(v) => set("developerMake", v)} />
          {/* Penetrant / developing times: USER-ENTERED numbers only — no
              hardcoded "10 MIN" prefill. Legacy saved values ("10 MIN")
              are normalized to the plain number on load; the fixed "min"
              unit renders as a non-editable suffix and the report shows
              "<value> min". */}
          <FieldInput label="Penetrant Time" numericOnly unit="min" value={normalizeMinutesInput(String(state.penetrantTime ?? ""))} onChange={(v) => set("penetrantTime", v)} placeholder="Enter minutes" />
          <FieldInput label="Developing Time" numericOnly unit="min" value={normalizeMinutesInput(String(state.developingTime ?? ""))} onChange={(v) => set("developingTime", v)} placeholder="Enter minutes" />
          <FieldInput label="Location" value={String(state.location ?? "")} readOnly />
          <FieldDate label="Date of Inspection" value={String(state.dateOfInspection ?? "")} onChange={(v) => set("dateOfInspection", v)} />
          <FieldInput label="Inspection Request Number" value={String(state.inspectionRequestNo ?? "")} onChange={(v) => set("inspectionRequestNo", v)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Material Selection</CardTitle></CardHeader>
        <CardContent>
          <FieldSelect
            label="Material"
            value={String(state.material ?? "")}
            options={DPT_MATERIALS}
            onChange={(v) => set("material", v)}
            allowOther
            otherValue={String(state.materialOther ?? "")}
            onOtherChange={(v) => set("materialOther", v)}
            otherLabel="Enter material name"
            className="max-w-xs"
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Surface Condition</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
          {scOrder.map((k) => (
            <FieldSelect
              key={k}
              label={k}
              value={String(sc[k] ?? "N/A")}
              options={YES_NO_NA}
              onChange={(v) => setNested("surfaceCondition", k, v)}
            />
          ))}
          <FieldInput label="Acceptance Standard" value={String(state.acceptanceStandard ?? "")} onChange={(v) => set("acceptanceStandard", v)} />
          <FieldInput label="Surface Temperature" numericOnly value={String(state.surfaceTemperature ?? "")} onChange={(v) => set("surfaceTemperature", v)} placeholder="e.g. 32" />
          <FieldInput label="Weld Type / Configuration" value={String(state.weldTypeConfiguration ?? "")} onChange={(v) => set("weldTypeConfiguration", v)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Stage of Examination</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          {DPT_STAGE_KEYS.map((k) => (
            <div key={k} className="space-y-1">
              <FieldSelect
                label={k}
                value={String(st[k] ?? "N/A")}
                options={YES_NO_NA}
                onChange={(v) => setNested("stage", k, v)}
              />
              {k === "Other" ? (
                <Input value={String(state.stageOther ?? "")} placeholder="Specify" className="h-8 text-sm" onChange={(e) => set("stageOther", e.target.value)} />
              ) : null}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Examination Results</CardTitle>
          <div className="flex items-center gap-2">
            {hiddenResultCols.length > 0 && (
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => set("hiddenResultColumns", [])}>
                <RotateCcw className="mr-1 h-3.5 w-3.5" /> Restore Columns
              </Button>
            )}
            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => set("rows", [...rows, emptyDptRow() as unknown as StateRec])}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Add Row
            </Button>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-xs">
            <thead>
              <tr className="bg-zinc-100">
                <th className="border px-2 py-1.5 text-left font-semibold">Sl. No.</th>
                {resultCols.map((c) => (
                  <th key={c.key} className="border px-2 py-1.5 text-left font-semibold">
                    <span className="inline-flex items-center gap-1">
                      {c.label}
                      {c.removable && (
                        <button
                          type="button"
                          aria-label={`Remove ${c.label} column`}
                          title={`Remove ${c.label} column (data is kept — use Restore Columns to bring it back)`}
                          className="rounded p-0.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                          onClick={() => hideResultColumn(c.key)}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  </th>
                ))}
                <th className="border px-2 py-1.5" aria-label="Row actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={String(r.id)} className="bg-white">
                  <td className="border px-2 py-1 text-center">{i + 1}</td>
                  {resultCols.map((c) => (
                    <td key={c.key} className="border p-1">{resultCell(c.key, r)}</td>
                  ))}
                  <td className="border p-1 text-center"><RowActions onDelete={() => set("rows", rows.filter((x) => x.id !== r.id))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Conclusion</CardTitle></CardHeader>
        <CardContent>
          <FieldTextarea label="Conclusion / Remarks" value={String(state.conclusion ?? "")} onChange={(v) => set("conclusion", v)} rows={2} placeholder="e.g. Can use for 3 years – ACCEPTED" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Approvals</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-3 rounded-md border p-3">
            <FieldInput label="Inspected & Reviewed by (heading)" value={String(state.inspectedByHeading ?? "")} onChange={(v) => set("inspectedByHeading", v)} />
            <FieldInput label="Name" value={String(state.inspectedName ?? "")} onChange={(v) => set("inspectedName", v)} />
          </div>
          <div className="space-y-3 rounded-md border p-3">
            <FieldInput label="Reviewed By (auto from Client)" value={String(state.approvedByHeading ?? "")} onChange={(v) => set("approvedByHeading", v)} />
            <FieldInput label="Name" value={String(state.approvedName ?? "")} onChange={(v) => set("approvedName", v)} />
            <FieldDate label="Date" value={String(state.approvalDate ?? "")} onChange={(v) => set("approvalDate", v)} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ─── UT form ──────────────────────────────────────────────────────────

function UtForm({
  state, set, setNested,
}: {
  state: StateRec;
  set: (k: string, v: unknown) => void;
  setNested: (obj: string, key: string, v: unknown) => void;
}) {
  const probes = (state.probes as StateRec[]) ?? [];
  const rows = (state.rows as StateRec[]) ?? [];
  const ufd = (state.ufd as StateRec) ?? {};
  const scanning = (state.scanning as StateRec) ?? {};
  const updateProbe = (id: string, key: string, v: unknown) => {
    set("probes", probes.map((r) => (r.id === id ? { ...r, [key]: v } : r)));
  };
  const updateRow = (id: string, key: string, v: unknown) => {
    set("rows", rows.map((r) => (r.id === id ? { ...r, [key]: v } : r)));
  };
  // Custom "Add Column" columns (UT results table only). Values live in
  // each row's `custom` map keyed by column id; removing a column strips
  // its values. The fixed UT columns and their data are untouched.
  const [showColForm, setShowColForm] = useState(false);
  const [colName, setColName] = useState("");
  const customCols = readUtCustomColumns(state);
  const addColumn = () => {
    const label = colName.trim();
    if (!label) return;
    set("customColumns", [
      ...customCols,
      { id: `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, label },
    ]);
    setColName("");
    setShowColForm(false);
  };
  const removeColumn = (id: string) => {
    set("customColumns", customCols.filter((c) => c.id !== id));
    set("rows", rows.map((r) => {
      const cu = { ...((r.custom as Record<string, string>) ?? {}) };
      if (!(id in cu)) return r;
      delete cu[id];
      return { ...r, custom: cu };
    }));
  };
  const updateCustom = (rowId: string, colId: string, v: string) => {
    set("rows", rows.map((r) => (r.id === rowId
      ? { ...r, custom: { ...((r.custom as Record<string, string>) ?? {}), [colId]: v } }
      : r)));
  };
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle className="text-base">General Report Information</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FieldReadOnlyText label="Client" value={String(state.client ?? "")} />
          <FieldInput label="Sub Contractor" value={String(state.subContract ?? "")} onChange={(v) => set("subContract", v)} />
          <FieldInput label="Project" value={String(state.project ?? "")} onChange={(v) => set("project", v)} />
          <FieldInput label="Test Report Number" value={String(state.testReportNo ?? "")} readOnly />
          <FieldDate label="Test Date" value={String(state.testDate ?? "")} onChange={(v) => set("testDate", v)} />
          <FieldInput label="Job Location" value={String(state.jobLocation ?? "")} readOnly />
          <FieldInput label="Material" value={String(state.material ?? "")} onChange={(v) => set("material", v)} />
          <FieldInput label="Job Description" value={String(state.jobDescription ?? "")} onChange={(v) => set("jobDescription", v)} />
          <FieldSelect label="Couplant" value={String(state.couplant ?? "")} options={UT_COUPLANTS} onChange={(v) => set("couplant", v)} allowOther otherValue={String(state.couplantOther ?? "")} onOtherChange={(v) => set("couplantOther", v)} />
        </CardContent>
      </Card>

      {/* Reference Documents — a section heading, not a typable table row.
          The actual document details (procedure number, acceptance
          standard) are the input fields below the heading. */}
      <Card>
        <CardHeader><CardTitle className="text-base">Reference Documents</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FieldInput label="UT Procedure Number" value={String(state.utProcedureNo ?? "")} onChange={(v) => set("utProcedureNo", v)} />
          <FieldInput label="Acceptance Standard" value={String(state.acceptanceStandard ?? "")} onChange={(v) => set("acceptanceStandard", v)} placeholder="Enter the required acceptance standard" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">UFD Details</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-5">
          <FieldInput label="Equipment Type" value={String(ufd.equipmentType ?? "")} onChange={(v) => setNested("ufd", "equipmentType", v)} />
          {/* Machine Make / Model: the same restricted dropdowns as the
             Weld Scan instrument tables (Olympus / Modsonic + the four
             predefined models), with Other / Custom free text when the
             instrument is not on the list. Existing saved values that are
             not on the list keep rendering as the current custom value. */}
          <ConsumableSelector
            value={String(ufd.machineMake ?? "")}
            onChange={(v) => setNested("ufd", "machineMake", v)}
            options={WS_MACHINE_MAKES}
            placeholder="Select"
            customPrompt="Enter machine make"
          />
          <ConsumableSelector
            value={String(ufd.model ?? "")}
            onChange={(v) => setNested("ufd", "model", v)}
            options={WS_MACHINE_MODELS}
            placeholder="Select"
            customPrompt="Enter model"
          />
          <FieldInput label="M/c Sr. No." value={String(ufd.machineSrNo ?? "")} onChange={(v) => setNested("ufd", "machineSrNo", v)} />
          <FieldDate label="Calibration Due Date" value={String(ufd.calibrationDueDate ?? "")} onChange={(v) => setNested("ufd", "calibrationDueDate", v)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Test Probe Details</CardTitle>
          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => set("probes", [...probes, emptyUtProbe() as unknown as StateRec])}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Add Probe Row
          </Button>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-xs">
            <thead>
              <tr className="bg-zinc-100">
                {["Probe Type", "Probe Angle", "Frequency", "Size", "Probe Number", "Range", "Reference dB", "Scanning dB", ""].map((h) => (
                  <th key={h} className="border px-2 py-1.5 text-left font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {probes.map((p) => (
                <tr key={String(p.id)} className="bg-white">
                  <td className="border p-1"><CellSelect allowEmpty value={String(p.probeType ?? "")} options={UT_PROBE_TYPES} onChange={(v) => updateProbe(String(p.id), "probeType", v)} /></td>
                  <td className="border p-1"><CellSelect allowEmpty value={String(p.probeAngle ?? "")} options={UT_PROBE_ANGLES} onChange={(v) => updateProbe(String(p.id), "probeAngle", v)} /></td>
                  <td className="border p-1"><CellSelect allowEmpty value={String(p.frequency ?? "")} options={UT_FREQUENCIES} onChange={(v) => updateProbe(String(p.id), "frequency", v)} /></td>
                  <td className="border p-1"><CellSelect allowEmpty value={String(p.size ?? "")} options={UT_PROBE_SIZES} onChange={(v) => updateProbe(String(p.id), "size", v)} /></td>
                  <td className="border p-1"><CellInput value={String(p.probeNo ?? "")} onChange={(v) => updateProbe(String(p.id), "probeNo", v)} /></td>
                  <td className="border p-1"><CellInput value={String(p.range ?? "")} onChange={(v) => updateProbe(String(p.id), "range", v)} /></td>
                  <td className="border p-1"><CellInput numericOnly value={String(p.referenceDb ?? "")} onChange={(v) => updateProbe(String(p.id), "referenceDb", v)} /></td>
                  <td className="border p-1"><CellInput numericOnly value={String(p.scanningDb ?? "")} onChange={(v) => updateProbe(String(p.id), "scanningDb", v)} /></td>
                  <td className="border p-1 text-center"><RowActions onDelete={() => set("probes", probes.filter((x) => x.id !== p.id))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Scanning Details</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FieldInput label="Calibration Block (DAC Block)" value={String(scanning.calibrationBlock ?? "")} onChange={(v) => setNested("scanning", "calibrationBlock", v)} />
          <FieldInput label="Extent of Examination" value={String(scanning.extentOfExamination ?? "")} onChange={(v) => setNested("scanning", "extentOfExamination", v)} />
          <FieldInput label="Reference Level" value={String(scanning.referenceLevel ?? "")} onChange={(v) => setNested("scanning", "referenceLevel", v)} />
          <FieldInput label="Surface Condition" value={String(scanning.surfaceCondition ?? "")} onChange={(v) => setNested("scanning", "surfaceCondition", v)} />
          <FieldSelect
            label="Flaw Sizing Technique"
            value={String(scanning.flawSizingTechnique ?? "")}
            options={UT_FLAW_SIZING}
            onChange={(v) => setNested("scanning", "flawSizingTechnique", v)}
            allowOther
            otherValue={String(scanning.flawSizingOther ?? "")}
            onOtherChange={(v) => setNested("scanning", "flawSizingOther", v)}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Test Results</CardTitle>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => { setShowColForm(true); setColName(""); }}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Add Column
            </Button>
            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => set("rows", [...rows, emptyUtRow() as unknown as StateRec])}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Add Row
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {showColForm && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-zinc-700">New column heading:</span>
              <Input
                value={colName}
                autoFocus
                onChange={(e) => setColName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") addColumn(); if (e.key === "Escape") setShowColForm(false); }}
                placeholder="e.g. Hardness (HV) — appears after the existing columns"
                className="h-8 max-w-xs text-xs"
              />
              <Button size="sm" className="h-8 text-xs" onClick={addColumn}>Add</Button>
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setShowColForm(false)}>Cancel</Button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-xs">
              <thead>
                <tr className="bg-zinc-100">
                  {["Sl. No.", "Description", "Number of Joints", "Thickness (mm)", "Weld Type", "MOC", "Total Meter (m)", "Results"].map((h) => (
                    <th key={h} className="border px-2 py-1.5 text-left font-semibold">{h}</th>
                  ))}
                  {customCols.map((c) => (
                    <th key={c.id} className="border px-2 py-1.5 text-left font-semibold">
                      <span className="inline-flex items-center gap-1">
                        {c.label}
                        <button
                          type="button"
                          aria-label={`Remove ${c.label} column`}
                          title={`Remove ${c.label} column and its values`}
                          className="rounded p-0.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                          onClick={() => removeColumn(c.id)}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    </th>
                  ))}
                  <th className="border px-2 py-1.5" aria-label="Row actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={String(r.id)} className="bg-white">
                    <td className="border px-2 py-1 text-center">{i + 1}</td>
                    <td className="border p-1"><CellInput value={String(r.description ?? "")} onChange={(v) => updateRow(String(r.id), "description", v)} /></td>
                    <td className="border p-1"><CellInput numericOnly value={String(r.numberOfJoints ?? "")} onChange={(v) => updateRow(String(r.id), "numberOfJoints", v)} /></td>
                    <td className="border p-1"><CellInput value={String(r.thickness ?? "")} onChange={(v) => updateRow(String(r.id), "thickness", v)} placeholder="e.g. 40, 20 (mm)" /></td>
                    <td className="border p-1"><CellSelect value={String(r.weldType ?? "")} options={WELD_TYPES} onChange={(v) => updateRow(String(r.id), "weldType", v)} /></td>
                    <td className="border p-1"><CellSelect value={String(r.moc ?? "")} options={MOC_OPTIONS} onChange={(v) => updateRow(String(r.id), "moc", v)} /></td>
                    <td className="border p-1"><CellInput numericOnly unit="m" value={String(r.totalMeter ?? "")} onChange={(v) => updateRow(String(r.id), "totalMeter", v)} placeholder="e.g. 8" /></td>
                    <td className="border p-1"><CellSelect value={String(r.result ?? "Accepted")} options={MPT_RESULTS} onChange={(v) => updateRow(String(r.id), "result", v)} /></td>
                    {customCols.map((c) => (
                      <td key={c.id} className="border p-1">
                        <CellInput
                          value={String((r.custom as Record<string, string> | undefined)?.[c.id] ?? "")}
                          onChange={(v) => updateCustom(String(r.id), c.id, v)}
                        />
                      </td>
                    ))}
                    <td className="border p-1 text-center"><RowActions onDelete={() => set("rows", rows.filter((x) => x.id !== r.id))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <FieldTextarea label="Note / Conclusion" value={String(state.note ?? "")} onChange={(v) => set("note", v)} rows={2} />
          {/* Sign-off — the SAME two-column layout as Metro DPT / MPT:
              "Inspected by Arun Tech" | "Reviewed by <client>". The PDF
              draws exactly these two columns with Name / Signature / Date
              rows; the signature cells are signed by hand on the print. */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-3 rounded-md border p-3">
              <div className="text-xs font-semibold text-zinc-700">Inspected by Arun Tech</div>
              <FieldInput label="Name" value={String(state.inspectedName ?? "")} onChange={(v) => set("inspectedName", v)} />
              <FieldDate label="Date" value={String(state.inspectedDate ?? "")} onChange={(v) => set("inspectedDate", v)} />
            </div>
            <div className="space-y-3 rounded-md border p-3">
              <FieldInput label="Reviewed By (auto from Client)" value={String(state.approvedByHeading ?? "")} onChange={(v) => set("approvedByHeading", v)} />
              <FieldInput label="Name" value={String(state.approvedName ?? "")} onChange={(v) => set("approvedName", v)} />
              <FieldDate label="Date" value={String(state.approvedDate ?? "")} onChange={(v) => set("approvedDate", v)} />
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ─── WPQT form ────────────────────────────────────────────────────────

function WpqtForm({
  state, set, reportId, certPhoto, onRefreshPhotos, clientName,
}: {
  state: StateRec;
  set: (k: string, v: unknown) => void;
  reportId: string;
  certPhoto: MetroPhotoItem | null;
  onRefreshPhotos: () => void;
  clientName: string;
}) {
  const weldDetails = (state.weldDetails as StateRec[]) ?? [];
  const updateDetail = (id: string, key: string, v: unknown) => {
    set("weldDetails", weldDetails.map((r) => (r.id === id ? { ...r, [key]: v } : r)));
  };
  const processOptions = useMemo(() => WPQT_WELD_PROCESSES, []);
  // Joint Type: the fixed options plus a "Custom" entry (separate text
  // input — see JointTypeCell).
  const jointOptions = useMemo(() => [...WPQT_JOINT_TYPES, "Custom"], []);
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle className="text-base">Report Information</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FieldInput label="Sub-Contractor Reference" value={String(state.subContractorRef ?? "")} onChange={(v) => set("subContractorRef", v)} />
          <FieldInput label="Report Number" value={String(state.reportNo ?? "")} readOnly />
          <FieldReadOnlyText label="Company" value={String(state.company ?? "")} />
          <FieldDate label="Date" value={String(state.date ?? "")} onChange={(v) => set("date", v)} />
          <FieldInput label="Project Title" value={String(state.projectTitle ?? "")} onChange={(v) => set("projectTitle", v)} />
          <FieldInput label="Location" value={String(state.location ?? "")} readOnly />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Welder Approval Test Certificate as per BS 4871 and BS 4872 Part 1</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="space-y-3 lg:col-span-2">
              <FieldInput label="Welding Procedure Specification" value={String(state.weldingProcedureSpecification ?? "")} onChange={(v) => set("weldingProcedureSpecification", v)} />
              <FieldInput label="Reference Number" value={String(state.referenceNo ?? "")} onChange={(v) => set("referenceNo", v)} />
              <FieldInput label="Welder's Name" value={String(state.welderName ?? "")} onChange={(v) => set("welderName", v)} />
              <FieldInput label="Identification" value={String(state.identification ?? "")} onChange={(v) => set("identification", v)} />
              {/* Date and Place of Test: two independent inputs in the form;
                  the report renders them together in the certificate's
                  single "Date and Place of Test" row. */}
              <FieldDate label="Date of Test" value={String(state.testDate ?? "")} onChange={(v) => set("testDate", v)} />
              <FieldInput label="Place of Test" value={String(state.testPlace ?? "")} onChange={(v) => set("testPlace", v)} />
              <FieldInput label="Employer" value={String(state.employer ?? "")} onChange={(v) => set("employer", v)} />
              <FieldInput label="Code / Testing Standard" value={String(state.codeTestingStandard ?? "")} onChange={(v) => set("codeTestingStandard", v)} />
            </div>
            <div className="rounded-md border-2 border-dashed border-zinc-300 bg-zinc-50 p-3">
              <CertPhotoBox reportId={reportId} photo={certPhoto} onRefresh={onRefreshPhotos} />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Weld Test Details</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[700px] border-collapse text-xs">
            <thead>
              <tr className="bg-zinc-100">
                {["Description", "Weld Test Details", "Range of Application"].map((h) => (
                  <th key={h} className="border px-2 py-1.5 text-left font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weldDetails.map((r) => (
                <tr key={String(r.id)} className="bg-white">
                  <td className="border px-2 py-1 text-left">{String(r.description ?? "")}</td>
                  <td className="border p-1">
                    {String(r.description ?? "").includes("Welding Process") ? (
                      <CellSelect value={String(r.details ?? "")} options={processOptions} onChange={(v) => updateDetail(String(r.id), "details", v)} />
                    ) : String(r.description ?? "").includes("Rod or Plate") ? (
                      <CellSelect value={String(r.details ?? "")} options={WPQT_ROD_OR_PLATE} onChange={(v) => updateDetail(String(r.id), "details", v)} />
                    ) : String(r.description ?? "").includes("Joint Type") ? (
                      <JointTypeCell
                        value={String(r.details ?? "")}
                        options={jointOptions}
                        onChange={(v) => updateDetail(String(r.id), "details", v)}
                      />
                    ) : String(r.description ?? "").includes("Welding position") ? (
                      <CellSelect value={String(r.details ?? "")} options={WPQT_POSITIONS} onChange={(v) => updateDetail(String(r.id), "details", v)} />
                    ) : (
                      <CellInput value={String(r.details ?? "")} onChange={(v) => updateDetail(String(r.id), "details", v)} />
                    )}
                  </td>
                  <td className="border p-1">
                    {String(r.description ?? "").includes("Welding Process") ? (
                      <CellSelect value={String(r.range ?? "")} options={processOptions} onChange={(v) => updateDetail(String(r.id), "range", v)} />
                    ) : String(r.description ?? "").includes("Rod or Plate") ? (
                      <CellSelect value={String(r.range ?? "")} options={WPQT_ROD_OR_PLATE} onChange={(v) => updateDetail(String(r.id), "range", v)} />
                    ) : (
                      <CellInput value={String(r.range ?? "")} onChange={(v) => updateDetail(String(r.id), "range", v)} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">NDT Test and Report Details</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Two separate inputs in the form; the report renders the type
              and the report number together in the NDT row. */}
          <FieldInput label="Type of NDT Test" value={String(state.ndtTestType ?? "")} onChange={(v) => set("ndtTestType", v)} />
          <FieldInput label="NDT Report Number" value={String(state.ndtReportNo ?? "")} onChange={(v) => set("ndtReportNo", v)} />
          <FieldSelect label="Test Result" value={String(state.ndtTestResult ?? "")} options={MPT_RESULTS} onChange={(v) => set("ndtTestResult", v)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Issue and Validity</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <FieldDate label="Date of Issue" value={String(state.dateOfIssue ?? "")} onChange={(v) => set("dateOfIssue", v)} />
          <FieldInput label="Location" value={String(state.issueLocation ?? "")} onChange={(v) => set("issueLocation", v)} />
          <FieldInput label="Validity" value={String(state.validity ?? "")} onChange={(v) => set("validity", v)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Certificate Statement</CardTitle></CardHeader>
        <CardContent>
          {/* Fixed declaration (client request 2026-12-16): the statement is
              derived from the selected client name (wpqtCertificateStatement)
              and is READ-ONLY — the employee cannot modify or delete it.
              Changing the client (in the Report Header) updates it instantly
              here, in the live preview and in the PDF export. An empty client
              shows a clear indication instead of an incorrect name. */}
          <div className="space-y-1">
            <Label className="text-xs font-semibold text-zinc-700">Declaration (auto-filled from Client — read-only)</Label>
            <div
              className="rounded-md border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm leading-relaxed text-zinc-800"
              title="This declaration is fixed and automatically populated from the selected client. It cannot be edited."
            >
              {wpqtCertificateStatement(clientName)}
            </div>
            {clientName ? null : (
              <p className="text-xs text-amber-700">
                Select a client in the Report Header above to populate the client name in the certificate statement.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Approval</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Sign-off — the SAME two-column layout as Metro DPT / MPT:
              "Inspected by Arun Tech" | "Accepted by <client>". The
              existing Accepted-By name / date stay in the right column;
              the signature cells are signed by hand on the print. */}
          <div className="space-y-3 rounded-md border p-3">
            <div className="text-xs font-semibold text-zinc-700">Inspected by Arun Tech</div>
            <FieldInput label="Name" value={String(state.inspectedName ?? "")} onChange={(v) => set("inspectedName", v)} />
            <FieldDate label="Date" value={String(state.inspectedDate ?? "")} onChange={(v) => set("inspectedDate", v)} />
          </div>
          <div className="space-y-3 rounded-md border p-3">
            <FieldInput label="Accepted By (auto from Client)" value={String(state.acceptedByHeading ?? "")} onChange={(v) => set("acceptedByHeading", v)} />
            <FieldInput label="Name" value={String(state.acceptedName ?? "")} onChange={(v) => set("acceptedName", v)} />
            <FieldDate label="Date" value={String(state.acceptedDate ?? "")} onChange={(v) => set("acceptedDate", v)} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
