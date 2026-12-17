"use client";

// ─── Tank RLA report form (REBUILT to the client's detailed spec) ───
//
// Four-step wizard mirroring the Vessel RLA workflow:
//   Step 1 — Cover / First Page       (Vessel RLA first-page design: fixed
//                                       TQ Cert + TÜV INDIA logos, two caption
//                                       lines, main asset photograph, sign-off)
//   Step 2 — Technical Data & Nozzle Data
//   Step 3 — Shell Drawings & UT Thickness Measurement (Shell)
//   Step 4 — Observation, Conclusions & Sign-off
//
// Section shapes (client spec — NOT generic label/value):
//   · Conclusions & Recommendations — 4-col table: Sl. No. (auto), Component /
//     Area, Inspection Observation (multiline), Recommendation (multiline).
//     Unlimited add / edit / delete; row height auto-grows with content.
//   · Observation and Summary — multiple editable entries (add / edit / delete,
//     multiline). Separate section from Conclusions.
//   · Tank Technical Data — NAMED typed fields; numeric fields accept digits +
//     one decimal only, units shown SEPARATELY (KL, mm, m, °C, bar…).
//   · Tank Nozzle Data — 5-col table: Nozzle No. (N1–N4 / Custom), Description
//     (dropdown / Custom), Size (NPS rendered with ″ / Custom numeric), Schedule
//     (size-dependent from the verified ASME B36.10M dataset / Custom), Thickness
//     (measured UT, mm — separate from the nominal schedule thickness).
//
// YELLOW / WHITE discipline (the client's requirement):
//   · pale amber  = MANUAL inputs the user types (nothing pre-filled).
//   · sky blue    = INHERITED values (read-only here, edited at source).
// No sample values are seeded — new reports start EMPTY.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Loader2, Minus, Plus, RefreshCcw, Save, Trash2, ImagePlus } from "lucide-react";
import { toast } from "sonner";
import { useAutosave, readAutosaveBackup } from "@/hooks/use-autosave";
import { AutosaveStatus } from "@/components/autosave-status";
import { ClickableSteps } from "@/components/step-indicator";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { AuthImage } from "@/components/auth-image";
import { apiFetch } from "@/lib/api-client";
import { useAppStore } from "@/lib/store";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "@/lib/reviewed-by";
import { vutmFractionDisplay } from "@/lib/vessel-ut-reference";
import {
  TANK_RLA_CUSTOM,
  TANK_RLA_NOZZLE_NUMBERS,
  TANK_RLA_NOZZLE_DESCRIPTIONS,
  TANK_RLA_MATERIAL_OPTIONS,
  TANK_RLA_ASSET_POSITION_OPTIONS,
  TANK_RLA_DESIGN_CODE_OPTIONS,
  TANK_RLA_TANK_TYPE_OPTIONS,
  TANK_RLA_ROOF_TYPE_OPTIONS,
  TANK_RLA_FOUNDATION_TYPE_OPTIONS,
  TANK_RLA_PRESSURE_UNITS,
  TANK_RLA_UT_LOCATIONS,
  TANK_RLA_REPORT_TITLE,
  resolveLocationMinT,
  resolveLocationWallLoss,
  isLocationMinAuto,
  isLocationWallLossAuto,
  defaultTankRlaFormState,
  buildTankRlaSectionPlan,
  tankRlaWizardPages,
  defaultConclusionRow,
  defaultObservationEntry,
  defaultLabelValueRow,
  defaultNozzleRow,
  defaultShellDrawing,
  defaultUtReadingRow,
  defaultUtShell,
  tankRlaNozzleSizeOptions,
  tankRlaNozzleSchedulesFor,
  tankRlaNozzleNominalThickness,
  tankRlaNozzleScheduleIsValid,
  type TankRlaFormState,
  type TankRlaSignatory,
  type TankRlaLabelValueRow,
  type TankRlaTechnicalData,
  type TankRlaConclusionRow,
  type TankRlaObservationEntry,
  type TankRlaNozzleRow,
  type TankRlaDrawing,
  type TankRlaUtShell,
  type TankRlaUtReadingRow,
} from "@/lib/tank-rla-form";

interface TankRlaReportRecord {
  id: string;
  reportNumber: string;
  reportType: string;
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  clientId: string;
  plantId?: string | null;
  location?: string | null;
  formState: string | null;
  client?: { id: string; name: string };
  plant?: { id: string; name: string; location: string | null } | null;
  updatedAt?: string;
}

interface ClientOption {
  id: string;
  name: string;
  logoPath?: string | null;
  metro?: boolean;
  plants: Array<{ id: string; name: string; location: string | null }>;
}

// ── Numeric-only input (digits + one decimal point). tone "pale" = manual. ──
function NumField({ value, onChange, placeholder, suffix, disabled, className, muted }: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  suffix?: string;
  disabled?: boolean;
  className?: string;
  muted?: boolean;
}) {
  return (
    <div className={`flex w-full items-stretch ${className ?? ""}`}>
      <Input
        inputMode="decimal"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text");
          if (text && /[^0-9.]/.test(text)) {
            e.preventDefault();
            onChange(text.replace(/[^0-9.]/g, ""));
          }
        }}
        placeholder={placeholder}
        className={`h-8 border-amber-300 bg-[#FCF7E3] text-xs ${muted ? "text-zinc-400 italic" : "text-zinc-900"}`}
      />
      {suffix ? (
        <span className="inline-flex min-w-[30px] items-center justify-center rounded-r-md border border-input border-l-0 bg-zinc-100 px-1.5 text-[10px] font-semibold text-zinc-600">{suffix}</span>
      ) : null}
    </div>
  );
}

function ManualText({ label, value, onChange, placeholder, rows }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; rows?: number;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-semibold text-zinc-700">{label}</Label>
      {rows ? (
        <Textarea rows={rows} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="border-amber-300 bg-[#FCF7E3] text-sm" />
      ) : (
        <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="border-amber-300 bg-[#FCF7E3] text-sm" />
      )}
    </div>
  );
}

// ── Auto-growing textarea — row height follows content (never clips). ──
function AutoTextarea({ value, onChange, placeholder, className, minHeight = 44 }: {
  value: string; onChange: (v: string) => void; placeholder?: string; className?: string; minHeight?: number;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const resize = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(minHeight, el.scrollHeight)}px`;
  }, [minHeight]);
  useEffect(() => { resize(); }, [value, resize]);
  return (
    <Textarea
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onInput={resize}
      placeholder={placeholder}
      className={className}
      rows={2}
    />
  );
}

// ── A labelled field cell used inside the Tank Technical Data grid. ──
function TechCell({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return (
    <div className={`space-y-1 ${full ? "md:col-span-2" : ""}`}>
      <Label className="text-xs font-semibold text-zinc-700">{label}</Label>
      {children}
    </div>
  );
}

// ── Dropdown + optional Custom text input (revealed when Custom is chosen). ──
function SelectWithCustom({ value, customValue, options, onValueChange, onCustomChange, placeholder, className }: {
  value: string; customValue: string; options: readonly string[];
  onValueChange: (v: string) => void; onCustomChange: (v: string) => void;
  placeholder?: string; className?: string;
}) {
  const isCustom = value === TANK_RLA_CUSTOM;
  return (
    <div className="space-y-1">
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger className={`h-8 text-xs border-amber-300 bg-[#FCF7E3] ${className ?? ""}`}>
          <SelectValue placeholder={placeholder ?? "Select"} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => <SelectItem key={o} value={o}>{o === TANK_RLA_CUSTOM ? "Custom" : o}</SelectItem>)}
        </SelectContent>
      </Select>
      {isCustom ? (
        <Input
          value={customValue}
          onChange={(e) => onCustomChange(e.target.value)}
          placeholder="Enter custom value"
          className="h-8 text-xs border-amber-300 bg-[#FCF7E3]"
        />
      ) : null}
    </div>
  );
}

const SIGNATORY_KEYS = ["signPrepared", "signReviewed", "signApproved"] as const;
const SIGNATORY_LABELS: Record<(typeof SIGNATORY_KEYS)[number], string> = {
  signPrepared: "Prepared By",
  signReviewed: "Reviewed By",
  signApproved: "Approved By",
};

export function TankRlaReportFormView() {
  const { openTankRlaReport, setView, goToMyDashboard, refresh, user, editingTankRlaReportId, setEditingTankRlaReportId } = useAppStore();

  const [report, setReport] = useState<TankRlaReportRecord | null>(null);
  const [form, setForm] = useState<TankRlaFormState>(defaultTankRlaFormState());
  const [reportNumber, setReportNumber] = useState("");
  const [clientId, setClientId] = useState("");
  const [plantId, setPlantId] = useState("");
  const [location, setLocation] = useState("");
  const [inspectionDate, setInspectionDate] = useState("");
  const [inspectorName, setInspectorName] = useState("");
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState(1);
  const [imgBust, setImgBust] = useState(0);
  const [uploading, setUploading] = useState<string | null>(null);

  const reportRef = useRef<TankRlaReportRecord | null>(null);
  reportRef.current = report;
  const mainFileRef = useRef<HTMLInputElement>(null);

  const steps = useMemo(() => tankRlaWizardPages(), []);
  const patch = useCallback((p: Partial<TankRlaFormState>) => setForm((f) => ({ ...f, ...p })), []);

  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch<{ items: ClientOption[] }>("/api/clients");
        setClients(res.items ?? []);
      } catch { /* dropdown stays empty */ }
    })();
  }, []);

  // load existing report
  useEffect(() => {
    if (!editingTankRlaReportId) return;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const r = await apiFetch<TankRlaReportRecord>(`/api/tank-rla/${editingTankRlaReportId}`);
        setReport(r);
        setReportNumber(r.reportNumber);
        setClientId(r.clientId);
        setPlantId(r.plantId ?? "");
        setLocation(r.location ?? "");
        setInspectionDate((r.inspectionDate ?? "").slice(0, 10));
        setInspectorName(r.inspectorName ?? "");
        const loadedForm: TankRlaFormState = r.formState
          ? { ...defaultTankRlaFormState(), ...(JSON.parse(r.formState) as Partial<TankRlaFormState>) }
          : defaultTankRlaFormState();
        setForm(loadedForm);
        setReportStatus(r.status ?? null);
        const serverSnap = JSON.stringify(loadedForm);
        autosave.setBaseline(serverSnap);
        const backup = readAutosaveBackup(`aruntech:autosave:tank-rla:${r.id}`);
        if (backup && backup.ts > Date.parse(r.updatedAt ?? "") && backup.snapshot !== serverSnap) {
          try {
            const parsed = JSON.parse(backup.snapshot) as Partial<TankRlaFormState>;
            setForm({ ...defaultTankRlaFormState(), ...parsed });
            toast.success(`Recovered unsaved changes from ${new Date(backup.ts).toLocaleTimeString()} — saved automatically.`);
          } catch { /* corrupted backup — ignore */ }
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load report");
      } finally {
        setLoading(false);
      }
    })();
  }, [editingTankRlaReportId]);

  const selectedClient = clients.find((c) => c.id === clientId);
  const plantsForClient = selectedClient?.plants ?? [];

  function onClientChange(next: string) {
    setClientId(next);
    const c = clients.find((cl) => cl.id === next);
    const firstPlant = c?.plants[0];
    setPlantId(firstPlant?.id ?? "");
    setLocation(firstPlant?.location ?? "");
  }

  // ── save (create on first save, update afterwards) ──
  async function saveAll(thenAdvance = false, thenReview = false, opts?: { silent?: boolean }): Promise<string | null> {
    const quiet = opts?.silent === true;
    if (!reportNumber.trim()) { if (!quiet) toast.error("Report number is required — please enter a report number"); return null; }
    if (!clientId) { if (!quiet) toast.error("Client is required"); return null; }
    setSaving(true);
    try {
      let id = editingTankRlaReportId;
      const payload = {
        reportNumber: reportNumber.trim(),
        clientId,
        plantId: plantId || null,
        location: location.trim(),
        inspectionDate,
        inspectorName: inspectorName.trim() || user?.name || "",
        formState: form,
      };
      if (!id) {
        const created = await apiFetch<TankRlaReportRecord>("/api/tank-rla", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        id = created.id;
        setReportNumber(created.reportNumber);
        setEditingTankRlaReportId(id);
        setReport(created);
        setReportStatus(created.status);
        if (!quiet) toast.success("Tank RLA report created");
      } else {
        const updated = await apiFetch<TankRlaReportRecord>(`/api/tank-rla/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        setReport(updated);
        if (!quiet) toast.success("Saved");
      }
      refresh();
      if (thenReview && id) openTankRlaReport(id);
      else if (thenAdvance) setStep((s) => Math.min(s + 1, steps.length));
      return id;
    } catch (e) {
      if (!quiet) toast.error((e as Error).message ?? "Save failed");
      return null;
    } finally {
      setSaving(false);
    }
  }

  const [reportStatus, setReportStatus] = useState<string | null>(null);
  const AUTOSAVE_EDITABLE = ["Draft", "Returned for Revision", "Changes Pending Review"];
  const autosaveSnapshot = useMemo(() => JSON.stringify(form), [form]);
  const autosave = useAutosave({
    enabled:
      (Boolean(report?.id) && (!reportStatus || AUTOSAVE_EDITABLE.includes(reportStatus))) ||
      (!report && Boolean(clientId) && Boolean(reportNumber.trim())),
    snapshot: autosaveSnapshot,
    save: () => saveAll(false, false, { silent: true }).then((savedId) => Boolean(savedId)),
    storageKey: report?.id ? `aruntech:autosave:tank-rla:${report.id}` : null,
    debounceMs: 1200,
  });

  // ── image upload (single endpoint, kind-based) ──
  async function uploadImage(kind: string, file: File): Promise<string | null> {
    const rep = reportRef.current;
    const id = rep?.id ?? editingTankRlaReportId;
    if (!id) {
      toast.info("Image kept for the next save — fill Client first, then Save Draft.");
      return null;
    }
    setUploading(kind);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", kind);
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(`/api/tank-rla/${id}/upload`, {
        method: "POST",
        body: fd,
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? "Upload failed");
      }
      const data = await res.json();
      setImgBust((b) => b + 1);
      toast.success(`Uploaded "${file.name}"`);
      return data.path as string;
    } catch (e) {
      toast.error(`Upload failed for "${file.name}": ${(e as Error).message}`);
      return null;
    } finally {
      setUploading(null);
    }
  }

  async function uploadSignature(key: (typeof SIGNATORY_KEYS)[number], file: File) {
    const kind = key === "signPrepared" ? "sig-prepared" : key === "signReviewed" ? "sig-reviewed" : "sig-approved";
    const path = await uploadImage(kind, file);
    if (path) patch({ [key]: { ...form[key], signaturePath: path } } as Partial<TankRlaFormState>);
  }

  async function uploadMainPhoto(file: File) {
    const path = await uploadImage("main", file);
    if (path) patch({ mainImagePath: path });
  }

  async function removeMainPhoto() {
    const id = reportRef.current?.id ?? editingTankRlaReportId;
    if (!id) return;
    try {
      await apiFetch(`/api/tank-rla/${id}/upload?kind=main`, { method: "DELETE" });
      patch({ mainImagePath: null });
      setImgBust((b) => b + 1);
      toast.success("Removed");
    } catch (e) {
      toast.error((e as Error).message ?? "Delete failed");
    }
  }

  async function uploadShellDrawing(drawingId: string, file: File) {
    const path = await uploadImage("drawing", file);
    if (path) {
      patch({
        shellDrawings: form.shellDrawings.map((d) => (d.id === drawingId ? { ...d, imagePath: path } : d)),
      });
    }
  }

  // ── Tank Technical Data — set one named field. ──
  const setTech = useCallback(
    <K extends keyof TankRlaTechnicalData>(key: K, value: TankRlaTechnicalData[K]) =>
      setForm((f) => ({ ...f, tech: { ...f.tech, [key]: value } })),
    [],
  );

  // Extra (legacy) label/value rows.
  const techExtraHelpers = {
    add: () => patch({ techExtra: [...form.techExtra, defaultLabelValueRow()] }),
    remove: (id: string) => patch({ techExtra: form.techExtra.filter((r) => r.id !== id) }),
    set: (id: string, field: "label" | "value", v: string) =>
      patch({ techExtra: form.techExtra.map((r) => (r.id === id ? { ...r, [field]: v } : r)) }),
  };

  // ── Conclusions & Recommendations — 4-column rows. ──
  const conclusionHelpers = {
    add: () => patch({ conclusions: [...form.conclusions, defaultConclusionRow()] }),
    remove: (id: string) => patch({ conclusions: form.conclusions.filter((r) => r.id !== id) }),
    set: (id: string, field: keyof TankRlaConclusionRow, v: string) =>
      patch({ conclusions: form.conclusions.map((r) => (r.id === id ? { ...r, [field]: v } : r)) as TankRlaConclusionRow[] }),
  };

  // ── Observation and Summary — multiple entries. ──
  const observationHelpers = {
    add: () => patch({ observations: [...form.observations, defaultObservationEntry()] }),
    remove: (id: string) => patch({ observations: form.observations.filter((o) => o.id !== id) }),
    set: (id: string, text: string) =>
      patch({ observations: form.observations.map((o) => (o.id === id ? { ...o, text } : o)) }),
  };

  const nozzleHelpers = {
    add: () => patch({ nozzleRows: [...form.nozzleRows, defaultNozzleRow()] }),
    remove: (id: string) => patch({ nozzleRows: form.nozzleRows.filter((r) => r.id !== id) }),
    set: (id: string, field: keyof TankRlaNozzleRow, v: string) =>
      patch({ nozzleRows: form.nozzleRows.map((r) => (r.id === id ? { ...r, [field]: v } : r)) }),
  };

  const drawingHelpers = {
    add: () => patch({ shellDrawings: [...form.shellDrawings, defaultShellDrawing(form.shellDrawings.length + 1)] }),
    remove: (id: string) => patch({ shellDrawings: form.shellDrawings.filter((d) => d.id !== id) }),
    set: (id: string, p: Partial<TankRlaDrawing>) =>
      patch({ shellDrawings: form.shellDrawings.map((d) => (d.id === id ? { ...d, ...p } : d)) }),
  };

  const utHelpers = {
    addShell: () => patch({ utShells: [...form.utShells, defaultUtShell(form.utShells.length + 1)] }),
    removeShell: (id: string) => patch({ utShells: form.utShells.filter((s) => s.id !== id) }),
    setShell: (id: string, p: Partial<TankRlaUtShell>) =>
      patch({ utShells: form.utShells.map((s) => (s.id === id ? { ...s, ...p } : s)) }),
    addRow: (shellId: string) =>
      patch({ utShells: form.utShells.map((s) => (s.id === shellId ? { ...s, rows: [...s.rows, defaultUtReadingRow()] } : s)) }),
    removeRow: (shellId: string, rowId: string) =>
      patch({ utShells: form.utShells.map((s) => (s.id === shellId ? { ...s, rows: s.rows.filter((r) => r.id !== rowId) } : s)) }),
    setRow: (shellId: string, rowId: string, p: Partial<TankRlaUtReadingRow>) =>
      patch({ utShells: form.utShells.map((s) => (s.id === shellId ? { ...s, rows: s.rows.map((r) => (r.id === rowId ? { ...r, ...p } : r)) } : s)) }),
    setReading: (shellId: string, rowId: string, idx: number, v: string) =>
      patch({
        utShells: form.utShells.map((s) => (s.id === shellId ? {
          ...s,
          rows: s.rows.map((r) => (r.id === rowId ? { ...r, readings: r.readings.map((val, i) => (i === idx ? v : val)) } : r)),
        } : s)),
      }),
    // Per-location summary setters. A non-empty value is treated as manual
    // (never overwritten by auto-calc); clearing the cell reverts to auto.
    setLocationMinT: (shellId: string, idx: number, v: string) =>
      patch({
        utShells: form.utShells.map((s) => (s.id === shellId ? {
          ...s,
          locationMinT: s.locationMinT.map((cur, i) => (i === idx ? v : cur)),
          locationMinTManual: s.locationMinTManual.map((cur, i) => (i === idx ? v.trim() !== "" : cur)),
        } : s)),
      }),
    setLocationWallLoss: (shellId: string, idx: number, v: string) =>
      patch({
        utShells: form.utShells.map((s) => (s.id === shellId ? {
          ...s,
          locationWallLoss: s.locationWallLoss.map((cur, i) => (i === idx ? v : cur)),
          locationWallLossManual: s.locationWallLossManual.map((cur, i) => (i === idx ? v.trim() !== "" : cur)),
        } : s)),
      }),
  };

  // ── reusable sign-off card (Prepared / Reviewed / Approved) ──
  function renderSignOffCard(title: string) {
    const sigKind = (k: (typeof SIGNATORY_KEYS)[number]) =>
      k === "signPrepared" ? "sig-prepared" : k === "signReviewed" ? "sig-reviewed" : "sig-approved";
    return (
      <Card>
        <CardHeader><CardTitle className="text-base">{title}</CardTitle></CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {SIGNATORY_KEYS.map((sk) => {
              const sig: TankRlaSignatory = form[sk];
              return (
                <div key={sk} className="space-y-2 rounded-md border p-3">
                  <div className="flex items-center justify-between">
                    <Label className="text-sm font-semibold">{SIGNATORY_LABELS[sk]}</Label>
                    <label className="cursor-pointer">
                      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden"
                        onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadSignature(sk, f); e.target.value = ""; }} />
                      <Button size="sm" variant="outline" asChild disabled={uploading === sigKind(sk)}>
                        <span>{uploading === sigKind(sk) ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}{sig.signaturePath ? "Replace" : "Upload"} Signature</span>
                      </Button>
                    </label>
                  </div>
                  {sig.signaturePath && report ? (
                    <div className="h-10 w-32 rounded border bg-zinc-50">
                      <AuthImage src={`/api/tank-rla/${report.id}/upload?kind=${sigKind(sk)}&v=${imgBust}`} alt="Signature" className="h-full w-full object-contain" />
                    </div>
                  ) : null}
                  <div className="space-y-1.5">
                    <Label className="text-xs">Name</Label>
                    <Input value={sig.name} onChange={(e) => patch({ [sk]: { ...sig, name: e.target.value } } as Partial<TankRlaFormState>)} className="text-sm" />
                    <Label className="text-xs">Designation</Label>
                    <Input value={sig.designation} onChange={(e) => patch({ [sk]: { ...sig, designation: e.target.value } } as Partial<TankRlaFormState>)} className="text-sm" />
                    <Label className="text-xs">Date</Label>
                    <Input type="date" value={sig.date} onChange={(e) => patch({ [sk]: { ...sig, date: e.target.value } } as Partial<TankRlaFormState>)} className="border-amber-300 bg-[#FCF7E3] text-sm" />
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    );
  }

  // ═══ STEP 1 — COVER (Vessel RLA first-page design) ═══
  function renderCover() {
    return (
      <div className="space-y-4">
        {/* Fixed logos header — TQ Cert (left) + TÜV INDIA (right), same as Vessel RLA */}
        <div className="flex items-center justify-between gap-4 rounded-md border bg-white p-3">
          <AuthImage src="/api/rla/logos/rla-company-tq-cert.png" alt="TQ Cert – A TATA Enterprise" className="h-14 w-auto max-w-[220px] object-contain" />
          <AuthImage src="/api/rla/logos/rla-client-tuv-india.png" alt="TÜV INDIA" className="h-14 w-auto max-w-[220px] object-contain" />
        </div>

        {/* Report title preview (the PDF prints this centered) */}
        <div className="rounded-md border bg-zinc-50 px-4 py-3 text-center">
          <p className="text-sm font-bold tracking-tight" style={{ color: "#1F91BA" }}>ARUN TECH INDUSTRIAL SERVICES PVT LTD</p>
          <p className="text-xs font-semibold text-zinc-800">{TANK_RLA_REPORT_TITLE}</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">First-Page Captions (printed above the equipment image)</CardTitle>
            <CardDescription>The first page prints the header, these two caption lines, the equipment image and the footer — no asset-details table and no sign-off boxes (matching Vessel RLA).</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <ManualText label="Caption line 1 — Equipment Name" value={form.frontCaption1} onChange={(v) => patch({ frontCaption1: v })} placeholder="e.g. Tank TK-101" />
            <ManualText label="Caption line 2 — equipment description / title" value={form.frontCaption2} onChange={(v) => patch({ frontCaption2: v })} placeholder="e.g. Fixed Cone Roof Storage Tank" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">Main Image (first page)</CardTitle>
            <div className="flex items-center gap-2">
              <input ref={mainFileRef} type="file" accept="image/*" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadMainPhoto(f); e.target.value = ""; }} />
              <Button size="sm" variant="outline" disabled={uploading === "main"} onClick={() => mainFileRef.current?.click()}>
                {uploading === "main" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  : form.mainImagePath ? <RefreshCcw className="mr-2 h-4 w-4" /> : <ImagePlus className="mr-2 h-4 w-4" />}
                {form.mainImagePath ? "Replace Image" : "Upload Image"}
              </Button>
              {form.mainImagePath && (
                <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700" disabled={uploading === "main"} onClick={() => void removeMainPhoto()}>
                  <Trash2 className="mr-2 h-4 w-4" /> Remove
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-3" style={{ minHeight: 300 }}>
              {form.mainImagePath && report ? (
                <AuthImage src={`/api/tank-rla/${report.id}/upload?kind=main&v=${imgBust}`} alt="Tank main image" className="max-h-[520px] max-w-full object-contain" />
              ) : (
                <div className="py-16 text-center text-sm text-muted-foreground">
                  No image uploaded yet. Click <strong>Upload Image</strong> to choose one — it is shown here immediately and placed on the first page of the PDF.
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {renderSignOffCard("Sign-Off")}
      </div>
    );
  }

  // ═══ STEP 2 — TANK TECHNICAL DATA & NOZZLE DATA ═══
  function renderTechAndNozzle() {
    const t = form.tech;
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Tank Technical Data</CardTitle>
            <CardDescription>Named tank design-data fields. Numeric fields accept digits + one decimal only; units (KL, mm, m, °C, bar…) are shown separately and never stored inside the value.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* Identification */}
            <div>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-zinc-500">Identification</p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <TechCell label="Asset No."><Input value={t.assetNo} onChange={(e) => setTech("assetNo", e.target.value)} placeholder="e.g. TK-101" className="h-8 text-xs border-amber-300 bg-[#FCF7E3]" /></TechCell>
                <TechCell label="Asset Description"><Input value={t.assetDescription} onChange={(e) => setTech("assetDescription", e.target.value)} placeholder="e.g. Sulphuric Acid Storage Tank" className="h-8 text-xs border-amber-300 bg-[#FCF7E3]" /></TechCell>
                <TechCell label="Fluid Handled"><Input value={t.fluidHandled} onChange={(e) => setTech("fluidHandled", e.target.value)} placeholder="e.g. Sulphuric Acid 98%" className="h-8 text-xs border-amber-300 bg-[#FCF7E3]" /></TechCell>
                <TechCell label="Material">
                  <SelectWithCustom value={t.material} customValue={t.materialCustom} options={TANK_RLA_MATERIAL_OPTIONS}
                    onValueChange={(v) => setTech("material", v)} onCustomChange={(v) => setTech("materialCustom", v)} placeholder="Select material" />
                </TechCell>
              </div>
            </div>

            {/* Capacity & Dimensions */}
            <div>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-zinc-500">Capacity &amp; Dimensions</p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <TechCell label="Capacity"><NumField value={t.capacity} onChange={(v) => setTech("capacity", v)} placeholder="e.g. 5000" suffix="KL" /></TechCell>
                <TechCell label="Internal Diameter"><NumField value={t.internalDiameter} onChange={(v) => setTech("internalDiameter", v)} placeholder="e.g. 18.0" suffix="m" /></TechCell>
                <TechCell label="Nominal Tank Diameter"><NumField value={t.nominalTankDiameter} onChange={(v) => setTech("nominalTankDiameter", v)} placeholder="e.g. 18.0" suffix="m" /></TechCell>
                <TechCell label="Tank Height"><NumField value={t.tankHeight} onChange={(v) => setTech("tankHeight", v)} placeholder="e.g. 14.5" suffix="m" /></TechCell>
                <TechCell label="Total Tank Height"><NumField value={t.totalTankHeight} onChange={(v) => setTech("totalTankHeight", v)} placeholder="e.g. 15.2" suffix="m" /></TechCell>
              </div>
            </div>

            {/* Thicknesses */}
            <div>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-zinc-500">Thickness</p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <TechCell label="Shell Thickness"><NumField value={t.shellThickness} onChange={(v) => setTech("shellThickness", v)} placeholder="e.g. 8.0" suffix="mm" /></TechCell>
                <TechCell label="Roof Thickness"><NumField value={t.roofThickness} onChange={(v) => setTech("roofThickness", v)} placeholder="e.g. 5.0" suffix="mm" /></TechCell>
                <TechCell label="Bottom Plate Thickness"><NumField value={t.bottomPlateThickness} onChange={(v) => setTech("bottomPlateThickness", v)} placeholder="e.g. 6.0" suffix="mm" /></TechCell>
              </div>
            </div>

            {/* Pressures & Temperatures */}
            <div>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-zinc-500">Pressures &amp; Temperatures</p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <TechCell label="Design Pressure">
                  <div className="flex items-stretch gap-1.5">
                    <NumField value={t.designPressure} onChange={(v) => setTech("designPressure", v)} placeholder="e.g. 0.5" className="flex-1" />
                    <Select value={t.designPressureUnit} onValueChange={(v) => setTech("designPressureUnit", v)}>
                      <SelectTrigger className="h-8 w-[88px] text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>{TANK_RLA_PRESSURE_UNITS.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </TechCell>
                <TechCell label="Operating Pressure">
                  <div className="flex items-stretch gap-1.5">
                    <NumField value={t.operatingPressure} onChange={(v) => setTech("operatingPressure", v)} placeholder="e.g. 0.3" className="flex-1" />
                    <Select value={t.operatingPressureUnit} onValueChange={(v) => setTech("operatingPressureUnit", v)}>
                      <SelectTrigger className="h-8 w-[88px] text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>{TANK_RLA_PRESSURE_UNITS.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </TechCell>
                <TechCell label="Design Temperature"><NumField value={t.designTemperature} onChange={(v) => setTech("designTemperature", v)} placeholder="e.g. 65" suffix="°C" /></TechCell>
                <TechCell label="Operating Temperature"><NumField value={t.operatingTemperature} onChange={(v) => setTech("operatingTemperature", v)} placeholder="e.g. 45" suffix="°C" /></TechCell>
              </div>
            </div>

            {/* Design parameters */}
            <div>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-zinc-500">Design Parameters</p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <TechCell label="Corrosion Allowance"><NumField value={t.corrosionAllowance} onChange={(v) => setTech("corrosionAllowance", v)} placeholder="e.g. 1.6" suffix="mm" /></TechCell>
                <TechCell label="Joint Efficiency"><NumField value={t.jointEfficiency} onChange={(v) => setTech("jointEfficiency", v)} placeholder="e.g. 0.85" /></TechCell>
                <TechCell label="Specific Gravity"><NumField value={t.specificGravity} onChange={(v) => setTech("specificGravity", v)} placeholder="e.g. 1.84" /></TechCell>
                <TechCell label="Design Specific Gravity"><NumField value={t.designSpecificGravity} onChange={(v) => setTech("designSpecificGravity", v)} placeholder="e.g. 1.20" /></TechCell>
                <TechCell label="Design Liquid Level"><NumField value={t.designLiquidLevel} onChange={(v) => setTech("designLiquidLevel", v)} placeholder="e.g. 14.0" suffix="m" /></TechCell>
                <TechCell label="Maximum Operating Liquid Level"><NumField value={t.maxOperatingLiquidLevel} onChange={(v) => setTech("maxOperatingLiquidLevel", v)} placeholder="e.g. 13.5" suffix="m" /></TechCell>
              </div>
            </div>

            {/* Construction */}
            <div>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-zinc-500">Construction</p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <TechCell label="Asset Position">
                  <SelectWithCustom value={t.assetPosition} customValue={t.assetPositionCustom} options={TANK_RLA_ASSET_POSITION_OPTIONS}
                    onValueChange={(v) => setTech("assetPosition", v)} onCustomChange={(v) => setTech("assetPositionCustom", v)} placeholder="Vertical / Horizontal" />
                </TechCell>
                <TechCell label="Tank Type">
                  <SelectWithCustom value={t.tankType} customValue={t.tankTypeCustom} options={TANK_RLA_TANK_TYPE_OPTIONS}
                    onValueChange={(v) => setTech("tankType", v)} onCustomChange={(v) => setTech("tankTypeCustom", v)} placeholder="Vertical / Horizontal Cylindrical" />
                </TechCell>
                <TechCell label="Roof Type">
                  <SelectWithCustom value={t.roofType} customValue={t.roofTypeCustom} options={TANK_RLA_ROOF_TYPE_OPTIONS}
                    onValueChange={(v) => setTech("roofType", v)} onCustomChange={(v) => setTech("roofTypeCustom", v)} placeholder="Cone / Dome / Floating…" />
                </TechCell>
                <TechCell label="Foundation Type">
                  <SelectWithCustom value={t.foundationType} customValue={t.foundationTypeCustom} options={TANK_RLA_FOUNDATION_TYPE_OPTIONS}
                    onValueChange={(v) => setTech("foundationType", v)} onCustomChange={(v) => setTech("foundationTypeCustom", v)} placeholder="Civil / RCC / Pile" />
                </TechCell>
                <TechCell label="Design Code">
                  <SelectWithCustom value={t.designCode} customValue={t.designCodeCustom} options={TANK_RLA_DESIGN_CODE_OPTIONS}
                    onValueChange={(v) => setTech("designCode", v)} onCustomChange={(v) => setTech("designCodeCustom", v)} placeholder="API 650 / API 653…" />
                </TechCell>
                <TechCell label="Applicable Design Standard &amp; Edition"><Input value={t.applicableDesignStandard} onChange={(e) => setTech("applicableDesignStandard", e.target.value)} placeholder="e.g. API 650, 13th Edition" className="h-8 text-xs border-amber-300 bg-[#FCF7E3]" /></TechCell>
              </div>
            </div>

            {/* Extra (legacy / unmapped) rows */}
            {form.techExtra.length > 0 ? (
              <div>
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-zinc-500">Additional Data Rows</p>
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full min-w-[520px] border-collapse text-xs">
                    <thead>
                      <tr className="bg-zinc-100 text-left">
                        <th className="border border-zinc-300 px-3 py-2 w-[42%] text-[11px] font-bold uppercase tracking-wide text-zinc-600">Label</th>
                        <th className="border border-zinc-300 px-3 py-2 text-[11px] font-bold uppercase tracking-wide text-zinc-600">Value</th>
                        <th className="border border-zinc-300 px-2 py-2 w-12"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {form.techExtra.map((r, idx) => (
                        <tr key={r.id} className={idx % 2 === 1 ? "bg-zinc-50" : "bg-white"}>
                          <td className="border border-zinc-300 px-2 py-1.5"><Input value={r.label} onChange={(e) => techExtraHelpers.set(r.id, "label", e.target.value)} placeholder="Label" className="h-7 text-xs font-medium" /></td>
                          <td className="border border-zinc-300 px-2 py-1.5"><Input value={r.value} onChange={(e) => techExtraHelpers.set(r.id, "value", e.target.value)} placeholder="Value" className="h-7 text-xs border-amber-300 bg-[#FCF7E3]" /></td>
                          <td className="border border-zinc-300 px-2 py-1.5 text-center"><Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" onClick={() => techExtraHelpers.remove(r.id)} title="Remove row"><Minus className="h-3.5 w-3.5" /></Button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
            <Button size="sm" variant="outline" onClick={techExtraHelpers.add}><Plus className="mr-1.5 h-3.5 w-3.5" /> Add Additional Data Row</Button>
          </CardContent>
        </Card>

        {/* Tank Nozzle Data — 5-column table */}
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Tank Nozzle Data</CardTitle>
              <CardDescription>One row per nozzle. Size drives the valid Schedule options (verified ASME B36.10M dataset). Thickness is the measured UT value — kept separate from the nominal schedule thickness.</CardDescription>
            </div>
            <Button size="sm" variant="outline" onClick={nozzleHelpers.add}><Plus className="mr-1.5 h-3.5 w-3.5" /> Add Nozzle</Button>
          </CardHeader>
          <CardContent>
            {form.nozzleRows.length === 0 ? (
              <p className="rounded-md border border-dashed border-zinc-300 px-3 py-4 text-center text-xs text-muted-foreground">No nozzles yet — click <strong>Add Nozzle</strong>.</p>
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full min-w-[860px] border-collapse text-xs">
                  <thead>
                    <tr className="bg-zinc-100 text-left">
                      <th className="border border-zinc-300 px-3 py-2 w-32 text-[11px] font-bold uppercase tracking-wide text-zinc-600">Nozzle No.</th>
                      <th className="border border-zinc-300 px-3 py-2 text-[11px] font-bold uppercase tracking-wide text-zinc-600">Nozzle Description</th>
                      <th className="border border-zinc-300 px-3 py-2 w-32 text-[11px] font-bold uppercase tracking-wide text-zinc-600">Nozzle Size (″)</th>
                      <th className="border border-zinc-300 px-3 py-2 w-32 text-[11px] font-bold uppercase tracking-wide text-zinc-600">Nozzle Schedule</th>
                      <th className="border border-zinc-300 px-3 py-2 w-32 text-[11px] font-bold uppercase tracking-wide text-zinc-600">Nozzle Thickness (mm)</th>
                      <th className="border border-zinc-300 px-2 py-2 w-12"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.nozzleRows.map((r, idx) => {
                      const sizeOpts = tankRlaNozzleSizeOptions();
                      const isCustomSize = r.size === TANK_RLA_CUSTOM;
                      const stdNps = !isCustomSize && r.size ? r.size : "";
                      const schedOpts = stdNps ? tankRlaNozzleSchedulesFor(stdNps) : sizeOpts.flatMap((n) => tankRlaNozzleSchedulesFor(n));
                      const uniqueSchedOpts = Array.from(new Set(schedOpts));
                      const isCustomSched = r.schedule === TANK_RLA_CUSTOM;
                      const schedInvalid = stdNps && r.schedule && !isCustomSched
                        ? !tankRlaNozzleScheduleIsValid(stdNps, r.schedule)
                        : false;
                      const nominal = stdNps && r.schedule && !isCustomSched && !schedInvalid
                        ? tankRlaNozzleNominalThickness(stdNps, r.schedule)
                        : null;
                      const sizeDisplay = isCustomSize
                        ? (r.sizeCustom ? `${r.sizeCustom}″` : "")
                        : (stdNps ? vutmFractionDisplay(stdNps) : "");
                      return (
                        <tr key={r.id} className={idx % 2 === 1 ? "bg-zinc-50" : "bg-white"}>
                          {/* Nozzle No. */}
                          <td className="border border-zinc-300 px-2 py-1.5 align-top">
                            <Select value={r.nozzleNo} onValueChange={(v) => nozzleHelpers.set(r.id, "nozzleNo", v)}>
                              <SelectTrigger className="h-7 text-xs border-amber-300 bg-[#FCF7E3]"><SelectValue placeholder="N1" /></SelectTrigger>
                              <SelectContent>{TANK_RLA_NOZZLE_NUMBERS.map((n) => <SelectItem key={n} value={n}>{n === TANK_RLA_CUSTOM ? "Custom" : n}</SelectItem>)}</SelectContent>
                            </Select>
                            {r.nozzleNo === TANK_RLA_CUSTOM ? (
                              <Input value={r.nozzleNoCustom} onChange={(e) => nozzleHelpers.set(r.id, "nozzleNoCustom", e.target.value)} placeholder="e.g. N6A" className="mt-1 h-7 text-xs border-amber-300 bg-[#FCF7E3]" />
                            ) : null}
                          </td>
                          {/* Description */}
                          <td className="border border-zinc-300 px-2 py-1.5 align-top">
                            <Select value={r.description} onValueChange={(v) => nozzleHelpers.set(r.id, "description", v)}>
                              <SelectTrigger className="h-7 text-xs border-amber-300 bg-[#FCF7E3]"><SelectValue placeholder="Description" /></SelectTrigger>
                              <SelectContent>{TANK_RLA_NOZZLE_DESCRIPTIONS.map((d) => <SelectItem key={d} value={d}>{d === TANK_RLA_CUSTOM ? "Custom" : d}</SelectItem>)}</SelectContent>
                            </Select>
                            {r.description === TANK_RLA_CUSTOM ? (
                              <Input value={r.descriptionCustom} onChange={(e) => nozzleHelpers.set(r.id, "descriptionCustom", e.target.value)} placeholder="Custom description" className="mt-1 h-7 text-xs border-amber-300 bg-[#FCF7E3]" />
                            ) : null}
                          </td>
                          {/* Size */}
                          <td className="border border-zinc-300 px-2 py-1.5 align-top">
                            <Select value={r.size} onValueChange={(v) => nozzleHelpers.set(r.id, "size", v)}>
                              <SelectTrigger className="h-7 text-xs border-amber-300 bg-[#FCF7E3]"><SelectValue placeholder="Size" /></SelectTrigger>
                              <SelectContent>
                                {sizeOpts.map((s) => <SelectItem key={s} value={s}>{vutmFractionDisplay(s)}</SelectItem>)}
                                <SelectItem value={TANK_RLA_CUSTOM}>Custom</SelectItem>
                              </SelectContent>
                            </Select>
                            {isCustomSize ? (
                              <div className="mt-1">
                                <NumField value={r.sizeCustom} onChange={(v) => nozzleHelpers.set(r.id, "sizeCustom", v)} placeholder="e.g. 6" suffix="″" />
                              </div>
                            ) : sizeDisplay ? (
                              <p className="mt-1 text-[10px] text-zinc-500">{sizeDisplay}</p>
                            ) : null}
                          </td>
                          {/* Schedule */}
                          <td className="border border-zinc-300 px-2 py-1.5 align-top">
                            <Select value={r.schedule} onValueChange={(v) => nozzleHelpers.set(r.id, "schedule", v)} disabled={!r.size}>
                              <SelectTrigger className="h-7 text-xs border-amber-300 bg-[#FCF7E3]"><SelectValue placeholder="Schedule" /></SelectTrigger>
                              <SelectContent>
                                {(stdNps ? tankRlaNozzleSchedulesFor(stdNps) : uniqueSchedOpts).map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                                <SelectItem value={TANK_RLA_CUSTOM}>Custom</SelectItem>
                              </SelectContent>
                            </Select>
                            {isCustomSched ? (
                              <Input value={r.scheduleCustom} onChange={(e) => nozzleHelpers.set(r.id, "scheduleCustom", e.target.value)} placeholder="Custom schedule / spec" className="mt-1 h-7 text-xs border-amber-300 bg-[#FCF7E3]" />
                            ) : null}
                            {schedInvalid ? (
                              <p className="mt-1 text-[10px] font-medium text-red-600">“{r.schedule}” is not available for {sizeDisplay || "this size"} — pick another or use Custom.</p>
                            ) : null}
                            {nominal ? (
                              <p className="mt-1 text-[10px] text-zinc-500">Nominal (chart): {nominal} mm</p>
                            ) : null}
                          </td>
                          {/* Thickness */}
                          <td className="border border-zinc-300 px-2 py-1.5 align-top">
                            <NumField value={r.thickness} onChange={(v) => nozzleHelpers.set(r.id, "thickness", v)} placeholder="measured" suffix="mm" />
                          </td>
                          <td className="border border-zinc-300 px-2 py-1.5 text-center align-top">
                            <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" onClick={() => nozzleHelpers.remove(r.id)} title="Remove nozzle"><Minus className="h-3.5 w-3.5" /></Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  // ═══ STEP 3 — SHELL DRAWINGS & UT THICKNESS MEASUREMENT (SHELL) ═══
  function renderDrawingsAndUt() {
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Tank Drawing – Shell</CardTitle>
              <CardDescription>Unlimited drawing uploads — one drawing per PDF page, each with its own caption. Preview, replace and delete.</CardDescription>
            </div>
            <Button size="sm" variant="outline" onClick={drawingHelpers.add}><Plus className="mr-1.5 h-3.5 w-3.5" /> Add Drawing</Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {form.shellDrawings.length === 0 ? (
              <p className="rounded-md border border-dashed border-zinc-300 px-3 py-4 text-center text-xs text-muted-foreground">No drawings yet — click <strong>Add Drawing</strong>.</p>
            ) : form.shellDrawings.map((d, i) => (
              <div key={d.id} className="rounded-md border p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <Input value={d.heading} onChange={(e) => drawingHelpers.set(d.id, { heading: e.target.value })} placeholder={`Drawing ${i + 1} heading`} className="h-8 text-sm font-medium" />
                  <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50" onClick={() => drawingHelpers.remove(d.id)} title="Remove drawing"><Trash2 className="h-3.5 w-3.5" /></Button>
                </div>
                <Input value={d.caption} onChange={(e) => drawingHelpers.set(d.id, { caption: e.target.value })} placeholder="Caption (printed under the drawing)" className="h-8 text-xs" />
                <div className="flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-2" style={{ minHeight: 160 }}>
                  {d.imagePath && report ? (
                    <AuthImage src={`/api/tank-rla/${report.id}/upload?kind=drawing&path=${encodeURIComponent(d.imagePath)}&v=${imgBust}`} alt={d.heading} className="max-h-[300px] max-w-full object-contain" />
                  ) : (
                    <div className="flex flex-col items-center gap-2 py-6 text-center text-xs text-muted-foreground">
                      <span>No drawing uploaded yet.</span>
                      <label className="cursor-pointer">
                        <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadShellDrawing(d.id, f); e.target.value = ""; }} />
                        <Button size="sm" variant="outline" asChild disabled={uploading === "drawing"}>
                          <span><ImagePlus className="mr-1.5 h-3.5 w-3.5" /> Upload Drawing</span>
                        </Button>
                      </label>
                    </div>
                  )}
                </div>
                {d.imagePath && report ? (
                  <div className="flex items-center gap-2">
                    <label className="cursor-pointer">
                      <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadShellDrawing(d.id, f); e.target.value = ""; }} />
                      <Button size="sm" variant="outline" asChild disabled={uploading === "drawing"}>
                        <span><RefreshCcw className="mr-1.5 h-3.5 w-3.5" /> Replace</span>
                      </Button>
                    </label>
                    <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50" onClick={() => drawingHelpers.set(d.id, { imagePath: null })} title="Remove image"><Trash2 className="mr-1.5 h-3.5 w-3.5" /> Remove Image</Button>
                  </div>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">UT Thickness Measurement – Shell</CardTitle>
              <CardDescription>Unlimited shell sections (Shell-1, Shell-2, …). Each carries Asset No., MOC, nominal thickness and a measurement table with eight scanning locations (Loc-1 … Loc-8) plus Minimum Thickness and % Wall Loss summary columns.</CardDescription>
            </div>
            <Button size="sm" variant="outline" onClick={utHelpers.addShell}><Plus className="mr-1.5 h-3.5 w-3.5" /> Add Shell</Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {form.utShells.length === 0 ? (
              <p className="rounded-md border border-dashed border-zinc-300 px-3 py-4 text-center text-xs text-muted-foreground">No shell sections yet — click <strong>Add Shell</strong>.</p>
            ) : form.utShells.map((s, si) => (
              <div key={s.id} className="rounded-md border p-3 space-y-3">
                <div className="flex items-center gap-2">
                  <Input value={s.label} onChange={(e) => utHelpers.setShell(s.id, { label: e.target.value })} placeholder={`Shell-${si + 1}`} className="h-8 w-36 text-sm font-bold" />
                  <span className="text-[10px] text-muted-foreground">Asset No., MOC, Shell &amp; Nominal Thickness are edited inside the table header below — the same layout as the final PDF.</span>
                  <Button size="sm" variant="ghost" className="ml-auto text-red-600 hover:bg-red-50" onClick={() => utHelpers.removeShell(s.id)} title="Remove shell"><Trash2 className="h-3.5 w-3.5" /> Remove Shell</Button>
                </div>
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full border-collapse text-[11px]">
                    <tbody>
                      {/* 1. Asset No. */}
                      <tr>
                        <th className="border border-zinc-300 bg-zinc-100 px-2 py-1 text-left text-[10px] font-bold uppercase tracking-wide text-zinc-600 w-[110px]">Asset No.</th>
                        <td colSpan={9} className="border border-zinc-300 px-1 py-1">
                          <Input value={s.assetNo} onChange={(e) => utHelpers.setShell(s.id, { assetNo: e.target.value })} placeholder="Asset No." className="h-7 text-[11px] border-amber-300 bg-[#FCF7E3]" />
                        </td>
                      </tr>
                      {/* 2. MOC (Material of Construction) */}
                      <tr>
                        <th className="border border-zinc-300 bg-zinc-100 px-2 py-1 text-left text-[10px] font-bold uppercase tracking-wide text-zinc-600">MOC</th>
                        <td colSpan={9} className="border border-zinc-300 px-1 py-1">
                          <Input value={s.moc} onChange={(e) => utHelpers.setShell(s.id, { moc: e.target.value })} placeholder="Material of Construction" className="h-7 text-[11px] border-amber-300 bg-[#FCF7E3]" />
                        </td>
                      </tr>
                      {/* 3. Shell identification */}
                      <tr>
                        <th className="border border-zinc-300 bg-zinc-100 px-2 py-1 text-left text-[10px] font-bold uppercase tracking-wide text-zinc-600">Shell</th>
                        <td colSpan={9} className="border border-zinc-300 px-1 py-1">
                          <Input value={s.label} onChange={(e) => utHelpers.setShell(s.id, { label: e.target.value })} placeholder={`Shell-${si + 1}`} className="h-7 text-[11px] border-amber-300 bg-[#FCF7E3]" />
                        </td>
                      </tr>
                      {/* 4. UT Thickness by Vertical Direction band */}
                      <tr>
                        <td colSpan={10} className="border border-zinc-300 bg-[#dfe7f1] px-2 py-1.5 text-center text-[11px] font-bold text-zinc-700">UT Thickness by Vertical Direction</td>
                      </tr>
                      {/* 5-6. Grouped header: Scanning Location/Height (rowspan) + UT Thickness Readings (colspan 8) + Loc-1..8 */}
                      <tr>
                        <th rowSpan={2} className="border border-zinc-300 bg-zinc-100 px-2 py-1.5 text-center align-middle text-[10px] font-bold uppercase tracking-wide text-zinc-600">Scanning Location / Height</th>
                        <th colSpan={8} className="border border-zinc-300 bg-zinc-100 px-1 py-1.5 text-center text-[10px] font-bold uppercase tracking-wide text-zinc-600">UT Thickness Readings (mm)</th>
                        <th rowSpan={2} className="border border-zinc-300 bg-zinc-100 w-10"></th>
                      </tr>
                      <tr>
                        {Array.from({ length: TANK_RLA_UT_LOCATIONS }, (_, i) => (
                          <th key={i} className="border border-zinc-300 bg-zinc-100 px-1 py-1.5 text-center text-[10px] font-bold uppercase tracking-wide text-zinc-600">Loc-{i + 1}</th>
                        ))}
                      </tr>
                      {/* 7. Nominal Thickness (single shell value) */}
                      <tr>
                        <th className="border border-zinc-300 bg-[#f5f7fa] px-2 py-1 text-left text-[10px] font-bold text-zinc-700">Nominal Thickness (mm)</th>
                        <td colSpan={9} className="border border-zinc-300 bg-[#f5f7fa] px-1 py-1">
                          <NumField value={s.nominalThickness} onChange={(v) => utHelpers.setShell(s.id, { nominalThickness: v })} placeholder="e.g. 8.0" suffix="mm" className="w-44" />
                        </td>
                      </tr>
                      {/* 8. Minimum Thickness (per location — auto from readings unless overridden) */}
                      <tr>
                        <th className="border border-zinc-300 bg-[#f5f7fa] px-2 py-1 text-left text-[10px] font-bold text-zinc-700">Minimum Thickness (mm)</th>
                        {Array.from({ length: TANK_RLA_UT_LOCATIONS }, (_, i) => (
                          <td key={i} className="border border-zinc-300 bg-[#f5f7fa] px-0.5 py-1">
                            <NumField value={resolveLocationMinT(s, i)} onChange={(v) => utHelpers.setLocationMinT(s.id, i, v)} placeholder="—" muted={isLocationMinAuto(s, i)} />
                          </td>
                        ))}
                        <td className="border border-zinc-300 bg-[#f5f7fa] w-10"></td>
                      </tr>
                      {/* 9. % of Wall Loss (per location) */}
                      <tr>
                        <th className="border border-zinc-300 bg-[#f5f7fa] px-2 py-1 text-left text-[10px] font-bold text-zinc-700">% of Wall Loss</th>
                        {Array.from({ length: TANK_RLA_UT_LOCATIONS }, (_, i) => (
                          <td key={i} className="border border-zinc-300 bg-[#f5f7fa] px-0.5 py-1">
                            <NumField value={resolveLocationWallLoss(s, i)} onChange={(v) => utHelpers.setLocationWallLoss(s.id, i, v)} placeholder="—" muted={isLocationWallLossAuto(s, i)} />
                          </td>
                        ))}
                        <td className="border border-zinc-300 bg-[#f5f7fa] w-10"></td>
                      </tr>
                      {/* Data rows — scanning height (numeric) + 8 UT readings + remove */}
                      {s.rows.map((r, ri) => (
                        <tr key={r.id} className={ri % 2 === 1 ? "bg-zinc-50" : "bg-white"}>
                          <td className="border border-zinc-300 px-0.5 py-1">
                            <NumField value={r.rowLabel} onChange={(v) => utHelpers.setRow(s.id, r.id, { rowLabel: v })} placeholder={`Height ${ri + 1}`} />
                          </td>
                          {r.readings.map((val, ci) => (
                            <td key={ci} className="border border-zinc-300 px-0.5 py-1">
                              <NumField value={val} onChange={(v) => utHelpers.setReading(s.id, r.id, ci, v)} placeholder="—" />
                            </td>
                          ))}
                          <td className="border border-zinc-300 px-1 py-1 text-center align-middle w-10">
                            <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" onClick={() => utHelpers.removeRow(s.id, r.id)} title="Remove row"><Minus className="h-3.5 w-3.5" /></Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button size="sm" variant="outline" onClick={() => utHelpers.addRow(s.id)}><Plus className="mr-1.5 h-3.5 w-3.5" /> Add Row</Button>
                  <span className="text-[10px] text-muted-foreground">Grey values are auto-calculated from the column readings (Min = smallest reading; Wall Loss = (Nominal − Min) ÷ Nominal × 100). Type to override (manual); clear the cell to revert to auto. Missing readings are ignored, never treated as zero.</span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    );
  }

  // ═══ STEP 4 — OBSERVATION, CONCLUSIONS & SIGN-OFF ═══
  function renderObservationConclusions() {
    return (
      <div className="space-y-4">
        {/* Observation and Summary — multiple entries */}
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Observation and Summary</CardTitle>
              <CardDescription>Multiple observation / summary entries. Add, edit and delete each entry; multiline text auto-grows. Kept separate from Conclusions &amp; Recommendations.</CardDescription>
            </div>
            <Button size="sm" variant="outline" onClick={observationHelpers.add}><Plus className="mr-1.5 h-3.5 w-3.5" /> Add Observation</Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {form.observations.length === 0 ? (
              <p className="rounded-md border border-dashed border-zinc-300 px-3 py-4 text-center text-xs text-muted-foreground">No observations yet — click <strong>Add Observation</strong>.</p>
            ) : form.observations.map((o, idx) => (
              <div key={o.id} className="rounded-md border p-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-semibold text-zinc-700">Observation {idx + 1}</Label>
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" onClick={() => observationHelpers.remove(o.id)} title="Remove observation"><Minus className="h-3.5 w-3.5" /></Button>
                </div>
                <AutoTextarea value={o.text} onChange={(v) => observationHelpers.set(o.id, v)} placeholder="Observation / summary of the tank inspection…" className="border-amber-300 bg-[#FCF7E3] text-sm" minHeight={64} />
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Conclusions & Recommendations — 4-column table */}
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Conclusions &amp; Recommendations</CardTitle>
              <CardDescription>One row per conclusion. Sl. No. is automatic; Observation and Recommendation support multiline text and grow with content. Table headers repeat across PDF pages.</CardDescription>
            </div>
            <Button size="sm" variant="outline" onClick={conclusionHelpers.add}><Plus className="mr-1.5 h-3.5 w-3.5" /> Add Row</Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {form.conclusions.length === 0 ? (
              <p className="rounded-md border border-dashed border-zinc-300 px-3 py-4 text-center text-xs text-muted-foreground">No conclusions yet — click <strong>Add Row</strong>.</p>
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full min-w-[720px] border-collapse text-xs">
                  <thead>
                    <tr className="bg-zinc-100 text-left">
                      <th className="border border-zinc-300 px-2 py-2 w-12 text-center text-[11px] font-bold uppercase tracking-wide text-zinc-600">Sl. No.</th>
                      <th className="border border-zinc-300 px-2 py-2 w-[24%] text-[11px] font-bold uppercase tracking-wide text-zinc-600">Component / Area</th>
                      <th className="border border-zinc-300 px-2 py-2 w-[36%] text-[11px] font-bold uppercase tracking-wide text-zinc-600">Inspection Observation</th>
                      <th className="border border-zinc-300 px-2 py-2 w-[36%] text-[11px] font-bold uppercase tracking-wide text-zinc-600">Recommendation</th>
                      <th className="border border-zinc-300 px-1 py-2 w-12"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.conclusions.map((r, idx) => (
                      <tr key={r.id} className={idx % 2 === 1 ? "bg-zinc-50" : "bg-white"}>
                        <td className="border border-zinc-300 px-2 py-1.5 text-center align-top text-xs font-semibold text-zinc-700">{idx + 1}</td>
                        <td className="border border-zinc-300 px-2 py-1.5 align-top">
                          <Input value={r.componentArea} onChange={(e) => conclusionHelpers.set(r.id, "componentArea", e.target.value)} placeholder="e.g. Shell – Shell-2" className="h-8 text-xs font-medium border-amber-300 bg-[#FCF7E3]" />
                        </td>
                        <td className="border border-zinc-300 px-2 py-1.5 align-top">
                          <AutoTextarea value={r.observation} onChange={(v) => conclusionHelpers.set(r.id, "observation", v)} placeholder="Inspection observation…" className="border-amber-300 bg-[#FCF7E3] text-xs" minHeight={44} />
                        </td>
                        <td className="border border-zinc-300 px-2 py-1.5 align-top">
                          <AutoTextarea value={r.recommendation} onChange={(v) => conclusionHelpers.set(r.id, "recommendation", v)} placeholder="Recommendation…" className="border-amber-300 bg-[#FCF7E3] text-xs" minHeight={44} />
                        </td>
                        <td className="border border-zinc-300 px-1 py-1.5 text-center align-top">
                          <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" onClick={() => conclusionHelpers.remove(r.id)} title="Remove row"><Minus className="h-3.5 w-3.5" /></Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {renderSignOffCard("Sign-Off")}
      </div>
    );
  }

  // ── create panel (new report — no id yet) ──
  function renderCreatePanel() {
    return (
      <Card>
        <CardHeader><CardTitle>New Tank RLA Report</CardTitle>
          <CardDescription>Enter the report header to begin. The four-step wizard opens after the first save.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Report Number *</Label>
            <Input value={reportNumber} onChange={(e) => setReportNumber(e.target.value)} placeholder="e.g. TRLA/2029" className="border-amber-300 bg-[#FCF7E3]" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Inspection Date</Label>
            <Input type="date" value={inspectionDate} onChange={(e) => setInspectionDate(e.target.value)} className="border-amber-300 bg-[#FCF7E3]" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Client *</Label>
            <Select value={clientId} onValueChange={onClientChange}>
              <SelectTrigger className="border-amber-300 bg-[#FCF7E3]"><SelectValue placeholder="Select client" /></SelectTrigger>
              <SelectContent>{clients.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Plant</Label>
            <Select value={plantId} onValueChange={setPlantId}>
              <SelectTrigger className="border-amber-300 bg-[#FCF7E3]"><SelectValue placeholder="Select plant" /></SelectTrigger>
              <SelectContent>{plantsForClient.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <Label className="text-xs font-semibold">Location</Label>
            <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Site / location" className="border-amber-300 bg-[#FCF7E3]" />
          </div>
          <div className="md:col-span-2">
            <Button onClick={() => void saveAll(true)} disabled={saving || !reportNumber.trim() || !clientId}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Create &amp; Open Editor
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-zinc-400" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={() => (report ? openTankRlaReport(report.id) : goToMyDashboard())}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back
        </Button>
        <h1 className="text-lg font-bold">Tank RLA — Remaining Life Assessment</h1>
        <div className="flex items-center gap-2">
          <AutosaveStatus status={autosave.status} lastSavedAt={autosave.lastSavedAt} onRetry={autosave.retry} />
          <Button variant="outline" size="sm" onClick={() => setView("pipeline-reports")}>Report History</Button>
        </div>
      </div>
      {error ? <div className="text-sm text-red-600">{error}</div> : null}

      {!report && !editingTankRlaReportId ? (
        renderCreatePanel()
      ) : (
        <>
          <div className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 flex-wrap">
            <ClickableSteps
              steps={steps}
              step={step}
              onSelect={(n) => { setStep(n); void saveAll(false, false, { silent: true }); }}
            />
            <span className="ml-auto text-xs text-muted-foreground">
              Step {step} of {steps.length} — {steps[step - 1]?.label}
            </span>
          </div>

          {report ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border bg-white px-3 py-2 text-xs text-muted-foreground">
              <span className="font-medium text-zinc-800">{report.reportNumber}</span>
              <span>· {report.status}</span>
              <span>· Rev {report.revisionNumber}</span>
              {report.client ? <span>· {report.client.name}</span> : null}
            </div>
          ) : null}

          {step === 1 && renderCover()}
          {step === 2 && renderTechAndNozzle()}
          {step === 3 && renderDrawingsAndUt()}
          {step === 4 && renderObservationConclusions()}

          <div className="sticky bottom-0 z-40 -mx-4 border-t bg-background/95 px-4 py-2 backdrop-blur">
            <div className="flex flex-wrap items-center gap-2">
              {step > 1 && (
                <Button variant="ghost" onClick={() => setStep((s) => Math.max(1, s - 1))} disabled={saving}>
                  <ArrowLeft className="mr-2 h-4 w-4" /> Previous Page
                </Button>
              )}
              <Button variant="ghost" onClick={() => void saveAll()} disabled={saving}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Save Draft
              </Button>
              {step < steps.length ? (
                <Button onClick={() => void saveAll(true)} disabled={saving}>
                  Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              ) : (
                <Button onClick={() => void saveAll(false, true)} disabled={saving}>
                  <ArrowRight className="mr-2 h-4 w-4" /> Open for Review
                </Button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
