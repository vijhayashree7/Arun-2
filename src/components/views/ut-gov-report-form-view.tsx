"use client";

// ─── UT (GOV) — report editor ───
// TENTH main category. TWO INDEPENDENT report types share this editor
// (they never merge): VESSEL_UT (Vessel UT) and PIPING_UT (Piping UT) —
// the variant decides the Technical Data extras (shell / dish-end nominal
// thickness + repeatable nozzle details vs the repeatable pipe-details
// table), the section-4 heading and the measurement-table column labels.
// Navigation follows the same orange circular step indicator as every
// other module, FOUR grouped steps (Report Details, Results & Observation →
// Technical Data & Drawing → UT Thickness Measurement Data → Standards,
// Photos, Parameters & Certificates) and the Previous Page / Save /
// Save & Next button row.
// Nothing is prefilled with sample data: every field starts blank, all
// photographs / drawings / certificates are user uploads, and the ONLY
// seeded content is the variant's reference-standard entries (explicitly
// requested editable entries from the client's UT (GOV) reference lists).
import { ClickableSteps } from "@/components/step-indicator";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Save,
  Loader2,
  Plus,
  Trash2,
  Upload,
  RefreshCw,
  FileCheck2,
  Camera,
  X,
  PenLine,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import { useAutosave, readAutosaveBackup } from "@/hooks/use-autosave";
import { AutosaveStatus } from "@/components/autosave-status";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SuggestInput } from "@/components/ui/suggest-input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AuthImage } from "@/components/auth-image";
import { PIPE_CHART_SEED, pipeSizeLabel, pipeSizeValue } from "@/lib/domain/pipe-standards";
// Pipe-size options — the SAME reference data as Pipeline UT
// (src/lib/domain/pipe-standards.ts, the client's pipe-schedule chart):
// fractional NPS sizes in chart order. Nothing is invented or duplicated
// here — the chart is the single source of truth.
const UT_GOV_PIPE_SIZE_OPTIONS: string[] = Array.from(
  new Set(PIPE_CHART_SEED.map((r) => r.nominalSizeInch)),
).sort((a, b) => (pipeSizeValue(a) ?? 0) - (pipeSizeValue(b) ?? 0));

import { RichTextArea } from "@/components/rich-text";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  defaultUtGovFormState,
  normalizeUtGovFormState,
  newUtGovRowId,
  blankNozzleRow,
  blankPipeRow,
  blankObservedRow,
  blankReadingRow,
  blankStandardRow,
  utGovMinThickness,
  utGovWallLossPct,
  utGovDifference,
  UT_GOV_VESSEL,
  UT_GOV_PIPING,
  UT_GOV_CLOCK_KEYS,
  UT_GOV_Y_COLUMNS,
  UT_GOV_CUSTOM,
  UT_GOV_SIGNOFF_COMPANIES,
  UT_GOV_FLUID_SERVICE_OPTIONS,
  UT_GOV_MOC_OPTIONS,
  UT_GOV_SCHEDULE_OPTIONS,
  UT_GOV_PIPING_POINT_DESCRIPTIONS,
  UT_GOV_CRYSTAL_OPTIONS,
  UT_GOV_METHOD_OPTIONS,
  UT_GOV_COUPLANT_OPTIONS,
  UT_GOV_SURFACE_FINISH_OPTIONS,
  utGovDesignCodeOptions,
  utGovInspectionCodeOptions,
  isUtGovReportType,
  type UtGovFormState,
  type UtGovReportType,
  type UtGovNozzleRow,
  type UtGovPipeRow,
  type UtGovObservedRow,
  type UtGovReadingRow,
  type UtGovStandardRow,
} from "@/lib/ut-gov-form";

interface UtGovPhotoRow {
  id: string;
  fileName: string;
  category: string;
  caption: string;
  fileSize?: number;
}

interface UtGovReportRecord {
  id: string;
  reportNumber: string;
  reportType: string;
  clientId: string;
  plantId: string | null;
  location: string | null;
  inspectionDate: string;
  status: string;
  revisionNumber: number;
  inspectorName: string;
  formState: string | null;
  approvedAt?: string | null;
  approvedByName?: string | null;
  client?: { id: string; name: string };
  plant?: { id: string; name: string; location: string | null } | null;
  photos?: UtGovPhotoRow[];
}

interface ClientOption {
  id: string;
  name: string;
  logoPath?: string | null;
  metro?: boolean;
  plants: Array<{ id: string; name: string; location: string | null }>;
}

// ─── Navigation — maximum FOUR steps, grouped like the other modules ───
const UT_GOV_STEPS = [
  "Report Details, Results & Observation",
  "Technical Data & Drawing",
  "UT Thickness Measurement Data",
  "Standards, Photos, Parameters & Certificates",
];

const UT_GOV_VARIANT_LABEL: Record<string, string> = {
  VESSEL_UT: "Vessel UT",
  PIPING_UT: "Piping UT",
};

// ─── Image pool section — the same component the other modules use ───
// Drag-and-drop zone, upload button, preview grid, per-image caption
// (persisted on blur), Replace and Remove per image — same accepted file
// types and the 10 MB limit.
function UtGovImagePoolSection({ title, description, itemNoun, photos, reportId, onFiles, onRemove, onReplace, onCaption, figureWord }: {
  title: string;
  description: string;
  itemNoun: string;
  photos: UtGovPhotoRow[];
  reportId: string | null;
  onFiles: (files: FileList | File[]) => void;
  onRemove: (photoId: string) => void;
  onReplace: (photoId: string, file: File) => void;
  onCaption: (photoId: string, caption: string) => void;
  figureWord: string;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <Label className="text-sm font-semibold">{title}</Label>
          <p className="text-[11px] text-muted-foreground">{description}</p>
        </div>
        <label className="cursor-pointer">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) onFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Button size="sm" asChild>
            <span>
              <Camera className="mr-2 h-4 w-4" /> Add {itemNoun} (+)
            </span>
          </Button>
        </label>
      </div>

      <div
        className="border-2 border-dashed border-zinc-300 rounded-md p-6 text-center cursor-pointer hover:border-amber-400 transition-colors"
        onDragOver={(e) => { e.preventDefault(); }}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files) onFiles(e.dataTransfer.files);
        }}
        onClick={() => {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = "image/jpeg,image/png,image/webp,image/gif";
          input.multiple = true;
          input.onchange = (e) => {
            const target = e.target as HTMLInputElement;
            if (target.files) onFiles(target.files);
          };
          input.click();
        }}
      >
        <Camera className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
        <p className="text-sm text-muted-foreground">
          Drag and drop {itemNoun.toLowerCase()} here, or click to select files from your computer
        </p>
        <p className="text-xs text-muted-foreground mt-1">
          JPEG, PNG, WebP, GIF — max 10 MB each — as many as required
        </p>
      </div>

      {photos.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {photos.map((photo, idx) => (
            <div key={photo.id} className="border rounded-md overflow-hidden">
              <div className="relative aspect-video bg-zinc-100">
                <AuthImage
                  src={reportId ? `/api/ut-gov/${reportId}/photos/${photo.id}` : ""}
                  alt={photo.caption || photo.fileName}
                  className="w-full h-full object-cover"
                />
                <button
                  onClick={() => onRemove(photo.id)}
                  className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 hover:bg-red-700 z-10"
                  title={`Remove ${itemNoun.toLowerCase()}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              <div className="p-2 space-y-1">
                <p className="text-[11px] font-semibold text-zinc-700">
                  {figureWord} {idx + 1}
                </p>
                <Input
                  type="text"
                  className="text-xs h-7"
                  value={photo.caption}
                  onChange={(e) => onCaption(photo.id, e.target.value)}
                  placeholder="Caption (optional)"
                  onBlur={() => void persistCaption(reportId, photo.id, photo.caption)}
                />
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-muted-foreground truncate max-w-[55%]" title={photo.fileName}>
                    {photo.fileName}
                  </span>
                  <label className="cursor-pointer">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) onReplace(photo.id, f);
                        e.currentTarget.value = "";
                      }}
                    />
                    <span className="inline-flex h-6 cursor-pointer items-center rounded border bg-background px-2 text-[10px] font-medium hover:bg-muted">
                      Replace
                    </span>
                  </label>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

async function persistCaption(reportId: string | null, photoId: string, caption: string) {
  if (!reportId) return;
  try {
    await apiFetch(`/api/ut-gov/${reportId}/photos/${photoId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caption }),
    });
  } catch {
    // Silent — retried on the next blur (same behaviour as the other modules).
  }
}

// ─── Signature slot — one scan per signatory (re-upload replaces) ───
function UtGovSignatureSlot({ title, photo, reportId, onFile, onRemove }: {
  title: string;
  photo: UtGovPhotoRow | null;
  reportId: string | null;
  onFile: (file: File) => void;
  onRemove: () => void;
}) {
  return (
    <div className="border rounded-md p-3 space-y-2">
      <Label className="text-xs font-semibold">{title}</Label>
      {photo ? (
        <div className="relative h-16 rounded border bg-white overflow-hidden">
          <AuthImage
            src={reportId ? `/api/ut-gov/${reportId}/photos/${photo.id}` : ""}
            alt={title}
            className="w-full h-full object-contain"
          />
          <button
            onClick={onRemove}
            className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 hover:bg-red-700 z-10"
            title="Remove signature"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ) : (
        <div className="h-16 rounded border border-dashed border-zinc-300 flex items-center justify-center text-[11px] text-muted-foreground">
          <PenLine className="mr-1 h-3 w-3" /> No signature uploaded
        </div>
      )}
      <label className="block cursor-pointer">
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onFile(f);
            e.currentTarget.value = "";
          }}
        />
        <span className="inline-flex h-7 w-full cursor-pointer items-center justify-center rounded border bg-background text-xs font-medium hover:bg-muted">
          <Upload className="mr-1 h-3 w-3" /> {photo ? "Replace" : "Upload signature"}
        </span>
      </label>
    </div>
  );
}

// ─── Reference-format field helpers ───
// ChoiceInput: a dropdown whose options come STRICTLY from the UT (GOV)
// reference documents, plus a Custom entry that opens a text input. Numeric
// measurements use NumericInput (digits + decimal point only) with the unit
// FIXED as a suffix the user cannot delete — the unit never travels inside
// the stored value (the PDF prints it exactly where the reference prints it).
function UtGovChoiceInput({
  value, options, onChange, placeholder, allowEmpty = true,
}: {
  value: string;
  options: readonly string[];
  onChange: (v: string) => void;
  placeholder?: string;
  allowEmpty?: boolean;
}) {
  // Custom mode is local: picking "Custom" swaps the dropdown for a text
  // input that holds the value itself — no sentinel ever reaches storage.
  const [customMode, setCustomMode] = useState(value !== "" && !options.includes(value));
  const selected = customMode
    ? UT_GOV_CUSTOM
    : value === "" ? (allowEmpty ? "__none__" : options[0]) : value;
  return (
    <div className="flex items-center gap-1">
      <Select
        value={selected}
        onValueChange={(v) => {
          if (v === "__none__") { setCustomMode(false); onChange(""); }
          else if (v === UT_GOV_CUSTOM) { setCustomMode(true); onChange(""); }
          else { setCustomMode(false); onChange(v); }
        }}
      >
        <SelectTrigger className="h-8 w-[130px] shrink-0 text-sm"><SelectValue placeholder={placeholder ?? "Select"} /></SelectTrigger>
        <SelectContent>
          {allowEmpty && <SelectItem value="__none__">—</SelectItem>}
          {options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
          <SelectItem value={UT_GOV_CUSTOM}>Custom</SelectItem>
        </SelectContent>
      </Select>
      {customMode && (
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Type your own value"
          className="h-8 min-w-0 flex-1 text-sm"
        />
      )}
    </div>
  );
}

function UtGovNumericInput({
  value, onChange, unit, placeholder, className,
}: {
  value: string;
  onChange: (v: string) => void;
  unit?: string;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className="flex w-full items-center gap-1.5">
      {/* The numeric value lives in the input; the unit (when any) is a
          separate fixed label beside it — never part of the editable value. */}
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9.\-]/g, ""))}
        inputMode="decimal"
        placeholder={placeholder}
        className={`h-8 min-w-0 flex-1 text-sm ${className ?? ""}`}
      />
      {unit ? <span className="shrink-0 text-xs font-semibold text-muted-foreground">{unit}</span> : null}
    </div>
  );
}

export function UtGovReportFormView() {
  const {
    selectedUtGovReportId, openUtGovReport, setView, goToMyDashboard, refresh, user,
    pendingUtGovReportType,
  } = useAppStore();
  // Normal users get an auto-generated report number; admins may type one.
  const isAdminUser = user?.dashboardRole === "ADMIN";
  // editingUtGovReportId = null means a brand-new report; it is set right
  // after the first save so later saves become updates.
  const { editingUtGovReportId: editingUtGovId, setEditingUtGovReportId } = useAppStore();

  // The variant: the type picked in the selector (new report) or the stored
  // reportType (existing report). It decides which technical fields, which
  // repeatable table and which section-4 heading render.
  const [variant, setVariant] = useState<UtGovReportType>(
    isUtGovReportType(pendingUtGovReportType) ? pendingUtGovReportType : UT_GOV_VESSEL,
  );

  const [report, setReport] = useState<UtGovReportRecord | null>(null);
  const [showRestoreStandards, setShowRestoreStandards] = useState(false);
  const [form, setForm] = useState<UtGovFormState>(defaultUtGovFormState(
    isUtGovReportType(pendingUtGovReportType) ? pendingUtGovReportType : UT_GOV_VESSEL,
  ));
  const [photos, setPhotos] = useState<Record<string, UtGovPhotoRow[]>>({
    COVER: [],
    DRAWING: [],
    PHOTO: [],
    CERT_ASNT_L2: [],
    CERT_INSTRUMENT: [],
    SIGN_PREPARED: [],
    SIGN_REVIEWED: [],
    SIGN_APPROVED: [],
    SIGN_TESTED: [],
    SIGN_VERIFIED: [],
  });

  // header fields
  const [reportNumber, setReportNumber] = useState("");
  const [clientId, setClientId] = useState("");
  const [plantId, setPlantId] = useState("");
  const [location, setLocation] = useState("");
  const [inspectionDate, setInspectionDate] = useState("");
  const [inspectorName, setInspectorName] = useState("");
  const [approvedAt, setApprovedAt] = useState<string | null>(null);

  // ── wizard + saves ──
  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [clients, setClients] = useState<ClientOption[]>([]);
  const pendingUploads = useRef<Array<{ category: string; file: File }>>([]);

  const updateForm = useCallback((patch: Partial<UtGovFormState>) => {
    setForm((f) => ({ ...f, ...patch }));
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch<{ items: ClientOption[] }>("/api/clients");
        setClients(res.items ?? []);
      } catch { /* dropdown stays empty */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectableClients = useMemo(() => {
    const standard = clients.filter((c) => !c.metro);
    const saved = clientId ? clients.find((c) => c.id === clientId) : undefined;
    if (saved && saved.metro && !standard.some((c) => c.id === saved.id)) {
      return [saved, ...standard];
    }
    return standard;
  }, [clients, clientId]);

  const plantsForClient = useMemo(
    () => clients.find((c) => c.id === clientId)?.plants ?? [],
    [clients, clientId],
  );

  function onClientChange(nextClientId: string) {
    const c = clients.find((cl) => cl.id === nextClientId);
    setClientId(nextClientId);
    const firstPlant = c?.plants[0];
    setPlantId(firstPlant?.id ?? "");
    setLocation(firstPlant?.location ?? "");
  }

  function onPlantChange(nextPlantId: string) {
    setPlantId(nextPlantId);
    const p = plantsForClient.find((pl) => pl.id === nextPlantId);
    setLocation(p?.location ?? "");
  }

  // ── load an existing report ──
  useEffect(() => {
    if (!editingUtGovId) return;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const r = await apiFetch<UtGovReportRecord>(`/api/ut-gov/${editingUtGovId}`);
        setReport(r);
        if (isUtGovReportType(r.reportType)) setVariant(r.reportType);
        setReportNumber(r.reportNumber);
        setClientId(r.clientId);
        setPlantId(r.plantId ?? "");
        setLocation(r.location ?? "");
        setInspectionDate((r.inspectionDate ?? "").slice(0, 10));
        setInspectorName(r.inspectorName ?? "");
        setApprovedAt(r.approvedAt ?? null);
        const storedType: UtGovReportType = isUtGovReportType(r.reportType) ? r.reportType : UT_GOV_VESSEL;
        const loadedForm = normalizeUtGovFormState(r.formState ? JSON.parse(r.formState) : {}, storedType);
        setForm(loadedForm);
        setReportStatus(r.status ?? null);
        const serverSnap = JSON.stringify({ form: loadedForm, reportNumber: r.reportNumber, location: r.location ?? "", inspectionDate: (r.inspectionDate ?? "").slice(0, 10), inspectorName: r.inspectorName ?? "" });
        autosave.setBaseline(serverSnap);
        const backup = readAutosaveBackup(`aruntech:autosave:ut-gov:${r.id}`);
        if (backup && backup.ts > Date.parse((r as { updatedAt?: string }).updatedAt ?? "") && backup.snapshot !== serverSnap) {
          try {
            const parsed = JSON.parse(backup.snapshot) as { form?: unknown; reportNumber?: string; location?: string; inspectionDate?: string; inspectorName?: string };
            if (parsed.reportNumber !== undefined) setReportNumber(parsed.reportNumber);
            if (parsed.location !== undefined) setLocation(parsed.location);
            if (parsed.inspectionDate !== undefined) setInspectionDate(parsed.inspectionDate.slice(0, 10));
            if (parsed.inspectorName !== undefined) setInspectorName(parsed.inspectorName);
            setForm(normalizeUtGovFormState((parsed.form ?? {}) as Parameters<typeof normalizeUtGovFormState>[0], storedType));
            toast.success(`Recovered unsaved changes from ${new Date(backup.ts).toLocaleTimeString()} — saved automatically.`);
          } catch { /* corrupted backup — ignore */ }
        }
        const pools: Record<string, UtGovPhotoRow[]> = {
          COVER: [], DRAWING: [], PHOTO: [], CERT_ASNT_L2: [], CERT_INSTRUMENT: [],
          SIGN_PREPARED: [], SIGN_REVIEWED: [], SIGN_APPROVED: [],
          SIGN_TESTED: [], SIGN_VERIFIED: [],
        };
        for (const p of r.photos ?? []) {
          if (p.category in pools) {
            pools[p.category].push({ id: p.id, fileName: p.fileName, category: p.category, caption: p.caption ?? "", fileSize: p.fileSize });
          }
        }
        setPhotos(pools);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load report");
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingUtGovId]);

  // ── save the header: POST creates, PUT updates ──
  // opts.silent: the autosave path — no toasts, just a success id/boolean.
  async function saveHeader(opts?: { silent?: boolean }): Promise<string | null> {
    const quiet = opts?.silent === true;
    // Report number auto-generates when left blank — no client-side requirement.
    if (!reportNumber.trim()) { if (!quiet) toast.error("Report number is required — please enter a report number"); return null; }
    if (!clientId) { if (!quiet) toast.error("Client is required"); return null; }
    if (!plantId) { if (!quiet) toast.error("Plant Location is required"); return null; }
    setSaving(true);
    try {
      let id = editingUtGovId;
      const payload = {
        reportNumber: reportNumber.trim(),
        reportType: variant,
        clientId,
        plantId: plantId || null,
        location: location.trim(),
        inspectionDate,
        inspectorName: inspectorName.trim() || user?.name || "",
        formState: form,
      };
      if (!id) {
        const created = await apiFetch<UtGovReportRecord>("/api/ut-gov", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        id = created.id;
        // Show the (possibly auto-generated) report number in the read-only field.
        setReportNumber(created.reportNumber);
        setEditingUtGovReportId(id);
        if (!quiet) toast.success(`UT (GOV) ${UT_GOV_VARIANT_LABEL[variant]} report created`);
      } else {
        await apiFetch(`/api/ut-gov/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!quiet) toast.success("Saved");
      }
      if (pendingUploads.current.length > 0 && id) {
        const queued = pendingUploads.current;
        pendingUploads.current = [];
        for (const u of queued) await uploadOne(u.category, u.file, id);
        if (!quiet) toast.success(`Uploaded ${queued.length} queued image${queued.length > 1 ? "s" : ""}`);
      }
      return id;
    } catch (e) {
      if (!quiet) toast.error((e as Error).message ?? "Save failed");
      return null;
    } finally {
      setSaving(false);
    }
  }

  // ── application-wide autosave (client request): debounced silent saves
  // with a localStorage crash backup and an unobtrusive status pill. ──
  const [reportStatus, setReportStatus] = useState<string | null>(null);
  const AUTOSAVE_EDITABLE = ["Draft", "Returned for Revision", "Changes Pending Review"];
  const autosaveSnapshot = useMemo(
    () => JSON.stringify({ form, reportNumber, location, inspectionDate, inspectorName }),
    [form, reportNumber, location, inspectionDate, inspectorName],
  );
  const autosave = useAutosave({
    enabled:
      Boolean(editingUtGovId) &&
      (!reportStatus || AUTOSAVE_EDITABLE.includes(reportStatus)) &&
      Boolean(reportNumber.trim()) && Boolean(clientId) && Boolean(plantId),
    snapshot: autosaveSnapshot,
    save: () => saveHeader({ silent: true }).then((savedId) => Boolean(savedId)),
    storageKey: editingUtGovId ? `aruntech:autosave:ut-gov:${editingUtGovId}` : null,
    debounceMs: 1200,
  });

  // ── per-table save: persist the current form without navigating ──
  const [savingTable, setSavingTable] = useState<string | null>(null);
  async function saveTableNow(label: string) {
    setSavingTable(label);
    try {
      const id = editingUtGovId ?? (await saveHeader());
      if (!id) return;
      await apiFetch(`/api/ut-gov/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportNumber: reportNumber.trim(),
          clientId,
          plantId: plantId || null,
          location: location.trim(),
          inspectionDate,
          inspectorName: inspectorName.trim() || user?.name || "",
          formState: form,
        }),
      });
      toast.success(`Saved — ${label}`);
    } catch (e) {
      toast.error((e as Error).message ?? "Save failed");
    } finally {
      setSavingTable(null);
    }
  }

  // ── image helpers (client-side validation mirrors the API rules) ──
  function validateUploadFile(file: File): string | null {
    if (!file.type.startsWith("image/")) {
      return `"${file.name}" is not an image file. Allowed: PNG, JPG, JPEG, WebP, GIF.`;
    }
    if (file.size > 10 * 1024 * 1024) return `"${file.name}" is too large (max 10 MB).`;
    return null;
  }

  async function uploadOne(category: string, file: File, reportId: string, replacePhotoId?: string): Promise<void> {
    const problem = validateUploadFile(file);
    if (problem) { toast.error(problem); return; }
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("caption", "");
      fd.append("category", category);
      if (replacePhotoId) fd.append("replacePhotoId", replacePhotoId);
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(`/api/ut-gov/${reportId}/photos`, {
        method: "POST",
        body: fd,
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? "Upload failed");
      }
      const photo = await res.json();
      setPhotos((ps) => {
        const pool = ps[category] ?? [];
        return {
          ...ps,
          [category]: replacePhotoId
            ? pool.map((p) => p.id === replacePhotoId
                ? { id: photo.id, fileName: photo.fileName, category, caption: photo.caption ?? "" }
                : p)
            : [...pool, { id: photo.id, fileName: photo.fileName, category, caption: photo.caption ?? "" }],
        };
      });
      toast.success(replacePhotoId ? `Replaced with "${file.name}"` : `Uploaded "${file.name}"`);
    } catch (e) {
      toast.error(`${replacePhotoId ? "Replace" : "Upload"} failed for "${file.name}": ${(e as Error).message}`);
    }
  }

  async function removePhoto(category: string, photoId: string) {
    try {
      await apiFetch(`/api/ut-gov/${editingUtGovId}/photos/${photoId}`, { method: "DELETE" });
      setPhotos((ps) => ({ ...ps, [category]: (ps[category] ?? []).filter((p) => p.id !== photoId) }));
      toast.success("Removed");
    } catch (e) {
      toast.error((e as Error).message ?? "Delete failed");
    }
  }

  // Queue uploads for a not-yet-saved report, then store them at first save.
  function queueOrUpload(category: string, files: FileList | File[]) {
    for (const f of Array.from(files)) {
      const problem = validateUploadFile(f);
      if (problem) { toast.error(problem); continue; }
      if (editingUtGovId) {
        void uploadOne(category, f, editingUtGovId);
      } else {
        pendingUploads.current.push({ category, file: f });
      }
    }
    if (!editingUtGovId) {
      toast.info(`${Array.from(files).length} image(s) kept — fill Report Number, Client and Plant Location, then Save to store them.`);
    }
  }

  // ── wizard navigation ──
  async function proceedToNext() {
    const id = await saveHeader();
    if (!id) return;
    setStep((s) => Math.min(s + 1, UT_GOV_STEPS.length));
  }

  async function backToPrevious() {
    setStep((s) => Math.max(s - 1, 1));
  }

  function openReview() {
    if (report) openUtGovReport(report.id);
    else if (editingUtGovId) openUtGovReport(editingUtGovId);
  }

  // ── 3. Technical Data ──
  function patchTechnical(patch: Partial<UtGovFormState["technical"]>) {
    setForm((f) => ({ ...f, technical: { ...f.technical, ...patch } }));
  }

  // ── 8. Parameters ──
  function patchParameters(patch: Partial<UtGovFormState["parameters"]>) {
    setForm((f) => ({ ...f, parameters: { ...f.parameters, ...patch } }));
  }

  function addNozzleRow() {
    setForm((f) => ({ ...f, nozzles: [...f.nozzles, blankNozzleRow()] }));
  }
  function patchNozzleRow(id: string, patch: Partial<UtGovNozzleRow>) {
    setForm((f) => ({
      ...f,
      nozzles: f.nozzles.map((n) => (n.id === id ? { ...n, ...patch } : n)),
    }));
  }
  function removeNozzleRow(id: string) {
    setForm((f) => {
      if (f.nozzles.length <= 1) return f;
      return { ...f, nozzles: f.nozzles.filter((n) => n.id !== id) };
    });
  }

  function addPipeRow() {
    setForm((f) => ({ ...f, pipes: [...f.pipes, blankPipeRow()] }));
  }
  function patchPipeRow(id: string, patch: Partial<UtGovPipeRow>) {
    setForm((f) => ({
      ...f,
      pipes: f.pipes.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }
  function removePipeRow(id: string) {
    setForm((f) => {
      if (f.pipes.length <= 1) return f;
      return { ...f, pipes: f.pipes.filter((p) => p.id !== id) };
    });
  }

  // ── 5.1 / 5.2 measurement rows ──
  function addObservedRow() {
    setForm((f) => ({ ...f, observedRows: [...f.observedRows, blankObservedRow()] }));
  }
  function patchObservedRow(id: string, patch: Partial<UtGovObservedRow>) {
    setForm((f) => ({
      ...f,
      observedRows: f.observedRows.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
  }
  function removeObservedRow(id: string) {
    setForm((f) => {
      if (f.observedRows.length <= 1) return f;
      return { ...f, observedRows: f.observedRows.filter((r) => r.id !== id) };
    });
  }

  function addReadingRow() {
    setForm((f) => ({ ...f, readingRows: [...f.readingRows, blankReadingRow()] }));
  }
  function patchReadingRow(id: string, patch: Partial<UtGovReadingRow>) {
    setForm((f) => ({
      ...f,
      readingRows: f.readingRows.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
  }
  function removeReadingRow(id: string) {
    setForm((f) => {
      if (f.readingRows.length <= 1) return f;
      return { ...f, readingRows: f.readingRows.filter((r) => r.id !== id) };
    });
  }

  // ── 6. Reference Standard entries — add / edit / delete (soft) / restore ──
  // Deleting never destroys the entry: it moves to a persisted deleted pool
  // (saved with the report) so a mistaken deletion is recoverable. Restoring
  // puts the entry back at its original position; the id/text guards below
  // make duplicate restores impossible.
  function addStandardRow() {
    setForm((f) => ({ ...f, referenceStandards: [...f.referenceStandards, blankStandardRow()] }));
  }
  function patchStandardRow(id: string, patch: Partial<UtGovStandardRow>) {
    setForm((f) => ({
      ...f,
      referenceStandards: f.referenceStandards.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  }
  function deleteStandardRow(id: string) {
    setForm((f) => {
      if (f.referenceStandards.length <= 1) return f;
      const idx = f.referenceStandards.findIndex((s) => s.id === id);
      const entry = f.referenceStandards[idx];
      if (!entry) return f;
      return {
        ...f,
        referenceStandards: f.referenceStandards.filter((s) => s.id !== id),
        deletedReferenceStandards: [...f.deletedReferenceStandards, { ...entry, deletedFrom: idx }],
      };
    });
  }
  function restoreStandardRow(poolId: string) {
    setForm((f) => {
      const poolEntry = f.deletedReferenceStandards.find((d) => d.id === poolId);
      if (!poolEntry) return f;
      const { deletedFrom, ...rest } = poolEntry;
      // duplicate guard — already present by id or by identical text
      const dup = f.referenceStandards.some((s) => s.id === poolEntry.id)
        || f.referenceStandards.some((s) => s.text === poolEntry.text);
      if (dup) {
        return { ...f, deletedReferenceStandards: f.deletedReferenceStandards.filter((d) => d.id !== poolId) };
      }
      const rows = [...f.referenceStandards];
      const at = typeof deletedFrom === "number" && deletedFrom >= 0 && deletedFrom <= rows.length
        ? deletedFrom
        : rows.length;
      rows.splice(at, 0, { ...rest, deletedFrom: undefined });
      return {
        ...f,
        referenceStandards: rows,
        deletedReferenceStandards: f.deletedReferenceStandards.filter((d) => d.id !== poolId),
      };
    });
  }

  // ═══ STEP 1 — REPORT DETAILS + SECTIONS 1 + 2 ═══
  function renderStep1() {
    return (
      <div className="space-y-4">
        {/* ─── REFERENCE LOGO BANNER — the two logos from the UT (GOV)
              reference documents (Think Gas / TÜV INDIA), fixed. NO ArunTech
              logo and no client-uploaded logo appear anywhere in UT (GOV). ─── */}
        <div className="flex items-stretch justify-between border border-zinc-300 bg-white">
          <div className="flex w-[30%] items-center justify-center p-2">
            <img src="/ut-gov/thinkgas-logo.png" alt="Think Gas" className="max-h-[46px] max-w-[92%] w-auto object-contain" />
          </div>
          <div className="flex flex-1 items-center justify-center border-x border-zinc-300 px-2">
            <span className="text-center text-sm font-bold tracking-wide">{form.cover.headerLabel || (variant === UT_GOV_VESSEL ? "BLOW DOWN VESSEL" : "PNG/CNG PIPELINES")}</span>
          </div>
          <div className="flex w-[30%] items-center justify-center p-2">
            <img src="/ut-gov/tuvindia-logo.png" alt="TÜV INDIA" className="max-h-[46px] max-w-[92%] w-auto object-contain" />
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report Header</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-2">
              <Label>Report Number *</Label>
              <Input
                value={reportNumber}
                onChange={(e) => setReportNumber(e.target.value.toUpperCase())}
                placeholder="e.g. UTG/001 — type your own report number"
              />
            </div>
            <div className="space-y-2">
              <Label>Report Type</Label>
              <Input value={UT_GOV_VARIANT_LABEL[variant] ?? variant} disabled className="text-sm" />
            </div>
            {/*
              Client and Plant Location are selected ONCE when the report is
              created (the application already holds them from that point on).
              While EDITING an existing report they are shown read-only — the
              user is never asked to pick the same client/location again.
            */}
            {editingUtGovId ? (
              <>
                <div className="space-y-2">
                  <Label>Client</Label>
                  <Input value={clients.find((c) => c.id === clientId)?.name ?? "—"} disabled className="text-sm" />
                </div>
                <div className="space-y-2">
                  <Label>Plant Location</Label>
                  <Input
                    value={(() => {
                      const p = plantsForClient.find((pl) => pl.id === plantId);
                      return p ? `${p.name}${p.location ? ` · ${p.location}` : ""}` : "—";
                    })()}
                    disabled
                    className="text-sm"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="space-y-2">
                  <Label>Client *</Label>
                  <Select value={clientId} onValueChange={onClientChange}>
                    <SelectTrigger><SelectValue placeholder="Select Client" /></SelectTrigger>
                    <SelectContent>
                      {selectableClients.map((c) => (
                        <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Plant Location *</Label>
                  <Select value={plantId} onValueChange={onPlantChange} disabled={!clientId}>
                    <SelectTrigger><SelectValue placeholder="Select plant" /></SelectTrigger>
                    <SelectContent>
                      {plantsForClient.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name} {p.location ? `· ${p.location}` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
            <div className="space-y-2">
              <Label>Inspection Date</Label>
              <Input type="date" value={inspectionDate} onChange={(e) => setInspectionDate(e.target.value)} className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Inspector Name</Label>
              <SuggestInput field="inspectorName" value={inspectorName} onChange={(v) => setInspectorName(v)} placeholder="Defaults to your account name" className="text-sm" />
            </div>
          </CardContent>
        </Card>

        {/* ─── REFERENCE COVER — the UT (GOV) reference's own cover table.
              The logos and company rows are FIXED; these fields are what the
              reference cover carries. ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Cover — Ultrasonic Thickness Measurement Report</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <Label>Header Band Text (centre)</Label>
                <Input
                  value={form.cover.headerLabel}
                  onChange={(e) => updateForm({ cover: { ...form.cover, headerLabel: e.target.value.toUpperCase() } })}
                  placeholder={variant === UT_GOV_VESSEL ? "BLOW DOWN VESSEL" : "PNG/CNG PIPELINES"}
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label>State</Label>
                <SuggestInput
                  field="location"
                  value={form.cover.state}
                  onChange={(v) => updateForm({ cover: { ...form.cover, state: v } })}
                  placeholder="e.g. Tamil Nadu"
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Location</Label>
                <SuggestInput
                  field="location"
                  value={form.cover.location}
                  onChange={(v) => updateForm({ cover: { ...form.cover, location: v } })}
                  placeholder="e.g. Kanchipuram"
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Name of Asset</Label>
                <SuggestInput
                  field="equipmentDescription"
                  value={form.cover.nameOfAsset}
                  onChange={(v) => updateForm({ cover: { ...form.cover, nameOfAsset: v } })}
                  placeholder="Type the asset name"
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Asset Identification No.</Label>
                <SuggestInput
                  field="identificationNo"
                  value={form.cover.assetIdNo}
                  onChange={(v) => updateForm({ cover: { ...form.cover, assetIdNo: v } })}
                  placeholder="Type the asset identification number"
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Date of Inspection</Label>
                <Input
                  type="date"
                  value={form.cover.dateOfInspection}
                  onChange={(e) => updateForm({ cover: { ...form.cover, dateOfInspection: e.target.value } })}
                  className="h-8 text-sm"
                />
              </div>
            </div>

            {/* Cover photograph — printed inside the bordered cover table. */}
            <UtGovImagePoolSection
              title="Cover Photograph"
              description="Upload ONE photograph for the cover table (as in the reference report). Replacing keeps the slot; the image keeps its aspect ratio."
              itemNoun="Cover Photo"
              photos={photos.COVER ?? []}
              reportId={editingUtGovId}
              onFiles={(files) => {
                // The cover slot holds a single photograph — extra uploads
                // replace the previous one.
                const list = Array.from(files as FileList);
                if (list.length > 0) {
                  const existing = (photos.COVER ?? [])[0];
                  if (existing) void removePhoto("COVER", existing.id);
                  queueOrUpload("COVER", [list[0]] as unknown as FileList);
                }
              }}
              onRemove={(photoId) => void removePhoto("COVER", photoId)}
              onReplace={(photoId, file) => { if (editingUtGovId) void uploadOne("COVER", file, editingUtGovId, photoId); }}
              onCaption={() => undefined}
              figureWord="Cover"
            />

            {/* Sign-off — role rows and the two company names are FIXED by
                the reference; names and dates are typed. */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border text-sm">
                <thead>
                  <tr>
                    <th className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Inspected by</th>
                    <th className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Reviewed by</th>
                    <th className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Approved by</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border px-1 py-1"><Input value={form.coverSignOff.inspectedName} onChange={(e) => updateForm({ coverSignOff: { ...form.coverSignOff, inspectedName: e.target.value } })} placeholder="Name" className="h-8 text-sm" /></td>
                    <td className="border px-1 py-1"><Input value={form.coverSignOff.reviewedName} onChange={(e) => updateForm({ coverSignOff: { ...form.coverSignOff, reviewedName: e.target.value } })} placeholder="Name" className="h-8 text-sm" /></td>
                    <td className="border px-1 py-1"><Input value={form.coverSignOff.approvedName} onChange={(e) => updateForm({ coverSignOff: { ...form.coverSignOff, approvedName: e.target.value } })} placeholder="Name" className="h-8 text-sm" /></td>
                  </tr>
                  <tr>
                    <td className="border bg-[#f8fafc] px-2 py-2 text-center text-xs font-semibold">{UT_GOV_SIGNOFF_COMPANIES.inspected}</td>
                    <td className="border bg-[#f8fafc] px-2 py-2 text-center text-xs font-semibold">{UT_GOV_SIGNOFF_COMPANIES.reviewed}</td>
                    <td className="border bg-[#f8fafc] px-2 py-2 text-center text-xs font-semibold">{UT_GOV_SIGNOFF_COMPANIES.approved}</td>
                  </tr>
                  <tr>
                    <td className="border px-1 py-1"><Input type="date" value={form.coverSignOff.inspectedDate} onChange={(e) => updateForm({ coverSignOff: { ...form.coverSignOff, inspectedDate: e.target.value } })} className="h-8 text-sm" /></td>
                    <td className="border px-1 py-1"><Input type="date" value={form.coverSignOff.reviewedDate} onChange={(e) => updateForm({ coverSignOff: { ...form.coverSignOff, reviewedDate: e.target.value } })} className="h-8 text-sm" /></td>
                    <td className="border px-1 py-1"><Input type="date" value={form.coverSignOff.approvedDate} onChange={(e) => updateForm({ coverSignOff: { ...form.coverSignOff, approvedDate: e.target.value } })} className="h-8 text-sm" /></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              The sign-off company row is fixed by the reference documents (TUV India Pvt Ltd / TUV India Pvt Ltd / Think Gas Distribution Pvt Ltd) and cannot be changed.
            </p>
          </CardContent>
        </Card>

        {/* ─── 1. RESULTS AND CONCLUSIONS ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Results and Conclusions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <RichTextArea
              value={form.results}
              onChange={(v) => updateForm({ results: v })}
              placeholder="Enter results and conclusions"
              rows={6}
              showAlignButtons
            />
            <p className="text-xs text-muted-foreground">
              Write your own results text — nothing is prefilled. Bold, italic, underline, highlight, text colour and alignment are supported.
            </p>
          </CardContent>
        </Card>

        {/* ─── 2. OBSERVATION ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">2. Observation</CardTitle>
          </CardHeader>
          <CardContent>
            <RichTextArea
              value={form.observations}
              onChange={(v) => updateForm({ observations: v })}
              placeholder="Enter observations"
              rows={5}
              showAlignButtons
            />
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving || step === 1}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button variant="ghost" onClick={() => void saveTableNow("Results & Observation")} disabled={saving || !!savingTable}>
            {savingTable === "Results & Observation" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // ═══ STEP 2 — SECTION 3 (TECHNICAL DATA) + SECTION 4 (DRAWING) ═══
  function renderStep2() {
    return (
      <div className="space-y-4">
        {/* ─── 3. TECHNICAL DATA ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3. Technical Data</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <Label>{variant === UT_GOV_VESSEL ? "Vessel Description" : "Pipeline Description"}</Label>
                <Input
                  value={form.technical.description}
                  onChange={(e) => patchTechnical({ description: e.target.value })}
                  placeholder="Type the description"
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Design Code</Label>
                <UtGovChoiceInput
                  value={form.technical.designCode}
                  options={utGovDesignCodeOptions(variant)}
                  onChange={(v) => patchTechnical({ designCode: v })}
                  placeholder="Select design code"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Fluid Service</Label>
                <UtGovChoiceInput
                  value={form.technical.fluidService}
                  options={UT_GOV_FLUID_SERVICE_OPTIONS}
                  onChange={(v) => patchTechnical({ fluidService: v })}
                  placeholder="Select fluid service"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Inspection Code</Label>
                <UtGovChoiceInput
                  value={form.technical.inspectionCode}
                  options={utGovInspectionCodeOptions(variant)}
                  onChange={(v) => patchTechnical({ inspectionCode: v })}
                  placeholder="Select inspection code"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Design Pressure</Label>
                <UtGovNumericInput
                  value={form.technical.designPressure}
                  onChange={(v) => patchTechnical({ designPressure: v })}
                  unit="bar"
                  placeholder="e.g. 5"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Design Temp.</Label>
                <Input
                  value={form.technical.designTemperature}
                  onChange={(e) => patchTechnical({ designTemperature: e.target.value })}
                  placeholder="Type the design temperature"
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Operating Pressure</Label>
                <UtGovNumericInput
                  value={form.technical.operatingPressure}
                  onChange={(v) => patchTechnical({ operatingPressure: v })}
                  unit="bar"
                  placeholder="e.g. 3"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Operating Temperature</Label>
                <Input
                  value={form.technical.operatingTemperature}
                  onChange={(e) => patchTechnical({ operatingTemperature: e.target.value })}
                  placeholder="Type the operating temperature"
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label>MOC</Label>
                <UtGovChoiceInput
                  value={form.technical.moc}
                  options={UT_GOV_MOC_OPTIONS}
                  onChange={(v) => patchTechnical({ moc: v })}
                  placeholder="Select MOC"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Joint Efficiency</Label>
                <UtGovNumericInput
                  value={form.technical.jointEfficiency}
                  onChange={(v) => patchTechnical({ jointEfficiency: v })}
                  placeholder="e.g. 1"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Corosion Allowance</Label>
                <UtGovNumericInput
                  value={form.technical.corrosionAllowance}
                  onChange={(v) => patchTechnical({ corrosionAllowance: v })}
                  unit="mm"
                  placeholder="e.g. 1"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Month / Year Commisioned</Label>
                <Input
                  value={form.technical.monthYearCommissioned}
                  onChange={(e) => patchTechnical({ monthYearCommissioned: e.target.value })}
                  placeholder="e.g. 03/2019"
                  className="h-8 text-sm"
                />
              </div>
              {variant === UT_GOV_VESSEL && (
                <>
                  <div className="space-y-1.5">
                    <Label>Shell Nominal Thickness</Label>
                    <UtGovNumericInput
                      value={form.technical.shellNominalThickness}
                      onChange={(v) => patchTechnical({ shellNominalThickness: v })}
                      unit="mm"
                      placeholder="e.g. 10"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Dishend Nominal Thickness</Label>
                    <UtGovNumericInput
                      value={form.technical.dishEndNominalThickness}
                      onChange={(v) => patchTechnical({ dishEndNominalThickness: v })}
                      unit="mm"
                      placeholder="e.g. 10"
                    />
                  </div>
                </>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Fixed units follow the reference documents exactly (pressure bar, thickness mm) — the unit cannot be typed over or deleted. Measurement fields accept numbers only. Labels keep the reference spelling (&quot;Corosion Allowance&quot;, &quot;Commisioned&quot;).
            </p>

            {/* ─── repeatable details table — nozzles (vessel) / pipes (piping) ─── */}
            {variant === UT_GOV_VESSEL ? (
              <div className="space-y-2">
                <div>
                  <Button variant="outline" size="sm" className="h-8" onClick={addNozzleRow}>
                    <Plus className="mr-1 h-3.5 w-3.5" /> Add Row (+)
                  </Button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] border text-sm">
                    <thead>
                      <tr>
                        <th className="w-32 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nozzle No.</th>
                        <th className="w-32 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nozzle Size (Inch)</th>
                        <th className="w-36 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nozzle Schedule</th>
                        <th className="w-44 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nozzle Nominal Thickness (mm)</th>
                        <th className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Remarks</th>
                        <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Remove</th>
                      </tr>
                    </thead>
                    <tbody>
                      {form.nozzles.map((row) => (
                        <tr key={row.id}>
                          <td className="border px-1 py-1">
                            <Input value={row.nozzleNo} onChange={(e) => patchNozzleRow(row.id, { nozzleNo: e.target.value })} className="h-8 text-sm" />
                          </td>
                          <td className="border px-1 py-1">
                                                        {/* Nozzle Size — the SAME reference data as Pipeline UT
                                (pipe-standards.ts): fractional NPS with the ″ mark; the stored
                                value stays raw; legacy values stay selectable. */}
                            <Select value={row.sizeInch || undefined} onValueChange={(v) => patchNozzleRow(row.id, { sizeInch: v })}>
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="Select size" />
                              </SelectTrigger>
                              <SelectContent className="max-h-72">
                                {((row.sizeInch && !UT_GOV_PIPE_SIZE_OPTIONS.includes(row.sizeInch))
                                  ? [row.sizeInch, ...UT_GOV_PIPE_SIZE_OPTIONS]
                                  : UT_GOV_PIPE_SIZE_OPTIONS
                                ).map((sz) => (
                                  <SelectItem key={sz} value={sz}>
                                    {pipeSizeLabel(sz)}{row.sizeInch === sz && !UT_GOV_PIPE_SIZE_OPTIONS.includes(sz) ? " (not in chart)" : ""}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </td>
                          <td className="border px-1 py-1">
                            <UtGovChoiceInput value={row.schedule} options={UT_GOV_SCHEDULE_OPTIONS} onChange={(v) => patchNozzleRow(row.id, { schedule: v })} placeholder="Schedule" allowEmpty={false} />
                          </td>
                          <td className="border px-1 py-1">
                            <UtGovNumericInput value={row.nominalThickness} onChange={(v) => patchNozzleRow(row.id, { nominalThickness: v })} placeholder="e.g. 7.62" />
                          </td>
                          <td className="border px-1 py-1">
                            <Input value={row.remarks} onChange={(e) => patchNozzleRow(row.id, { remarks: e.target.value })} className="h-8 text-sm" />
                          </td>
                          <td className="border px-1 py-1 text-center">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs text-red-600"
                              disabled={form.nozzles.length <= 1}
                              onClick={() => removeNozzleRow(row.id)}
                              title="Remove Row (−)"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-muted-foreground">
                  Add / remove nozzle rows freely — every field is editable and nothing is prefilled.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <div>
                  <Button variant="outline" size="sm" className="h-8" onClick={addPipeRow}>
                    <Plus className="mr-1 h-3.5 w-3.5" /> Add Row (+)
                  </Button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] border text-sm">
                    <thead>
                      <tr>
                        <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Sl. No.</th>
                        <th className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Pipe Size (Inch)</th>
                        <th className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Pipe Schedule</th>
                        <th className="w-56 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nominal Wall Thickness (mm)</th>
                        <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Remove</th>
                      </tr>
                    </thead>
                    <tbody>
                      {form.pipes.map((row, i) => (
                        <tr key={row.id}>
                          <td className="border px-2 py-1 text-center text-sm">{i + 1}</td>
                          <td className="border px-1 py-1">
                            {/* Pipe Size — the SAME reference data as
                                Pipeline UT (src/lib/domain/pipe-standards.ts):
                                the chart's fractional NPS sizes in chart
                                order, displayed with the ″ inch mark; the
                                stored value stays the raw fractional string.
                                A stored legacy size outside the chart stays
                                selectable so nothing is silently rewritten. */}
                            <Select value={row.pipeSizeInch || undefined} onValueChange={(v) => patchPipeRow(row.id, { pipeSizeInch: v })}>
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="Select size" />
                              </SelectTrigger>
                              <SelectContent className="max-h-72">
                                {((row.pipeSizeInch && !UT_GOV_PIPE_SIZE_OPTIONS.includes(row.pipeSizeInch))
                                  ? [row.pipeSizeInch, ...UT_GOV_PIPE_SIZE_OPTIONS]
                                  : UT_GOV_PIPE_SIZE_OPTIONS
                                ).map((sz) => (
                                  <SelectItem key={sz} value={sz}>
                                    {pipeSizeLabel(sz)}{row.pipeSizeInch === sz && !UT_GOV_PIPE_SIZE_OPTIONS.includes(sz) ? " (not in chart)" : ""}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </td>
                          <td className="border px-1 py-1">
                            <UtGovChoiceInput value={row.pipeSchedule} options={UT_GOV_SCHEDULE_OPTIONS} onChange={(v) => patchPipeRow(row.id, { pipeSchedule: v })} placeholder="Schedule" allowEmpty={false} />
                          </td>
                          <td className="border px-1 py-1">
                            <UtGovNumericInput value={row.nominalWallThickness} onChange={(v) => patchPipeRow(row.id, { nominalWallThickness: v })} placeholder="e.g. 6.35" />
                          </td>
                          <td className="border px-1 py-1 text-center">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs text-red-600"
                              disabled={form.pipes.length <= 1}
                              onClick={() => removePipeRow(row.id)}
                              title="Remove Row (−)"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-muted-foreground">
                  Sl. No. is numbered automatically. Add / remove pipe rows freely — nothing is prefilled.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ─── 4. VESSEL DRAWING / PIPELINE ISOMETRIC DRAWING ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              4. {variant === UT_GOV_VESSEL ? "Vessel Drawing" : "Pipeline Isometric Drawing"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <UtGovImagePoolSection
              title={variant === UT_GOV_VESSEL ? "Upload Vessel Drawings" : "Upload Pipeline Isometric Drawings"}
              description="Upload the drawing(s) from your computer — each drawing prints on its own PDF page with the original aspect ratio and image quality preserved."
              itemNoun="Drawing"
              photos={photos.DRAWING ?? []}
              reportId={editingUtGovId}
              onFiles={(files) => queueOrUpload("DRAWING", files)}
              onRemove={(photoId) => void removePhoto("DRAWING", photoId)}
              onReplace={(photoId, file) => { if (editingUtGovId) void uploadOne("DRAWING", file, editingUtGovId, photoId); }}
              onCaption={(photoId, caption) => setPhotos((ps) => ({
                ...ps,
                DRAWING: (ps.DRAWING ?? []).map((p) => (p.id === photoId ? { ...p, caption } : p)),
              }))}
              figureWord="Drawing"
            />
            <p className="mt-3 text-xs text-muted-foreground">
              Replacing one drawing keeps its position; removing one renumbers the rest automatically (Drawing 1, Drawing 2, …).
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button variant="ghost" onClick={() => void saveTableNow("Technical Data & Drawing")} disabled={saving || !!savingTable}>
            {savingTable === "Technical Data & Drawing" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // ═══ STEP 3 — SECTION 5: MEASUREMENT DATA ═══
  function renderStep3() {
    const sizeLabel = variant === UT_GOV_VESSEL ? "Nozzle Size (Inch)" : "Pipe Size (Inch)";
    const schedLabel = variant === UT_GOV_VESSEL ? "Nozzle Schedule" : "Pipe Schedule";
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              5. {variant === UT_GOV_VESSEL ? "Vessel UT" : "Pipeline UT"} Thickness Measurement Data
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* ─── 5.1 Observed Thickness Measurement Data ─── */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold">5.1 Observed Thickness Measurement Data</h4>
                <Button variant="outline" size="sm" className="h-8" onClick={addObservedRow}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add Row (+)
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1240px] border text-sm">
                  <thead>
                    <tr>
                      <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">UT Spot No.</th>
                      <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Location Reference</th>
                      <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">SAP Measuring Point No.</th>
                      <th className="w-40 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Measuring Point Description</th>
                      <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">{sizeLabel}</th>
                      <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">{schedLabel}</th>
                      <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nominal Thickness</th>
                      <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Reading 12 O&apos;clock</th>
                      <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Reading 3 O&apos;clock</th>
                      <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Reading 6 O&apos;clock</th>
                      <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Reading 9 O&apos;clock</th>
                      <th className="w-24 border bg-[#eef2f7] px-2 py-2 text-center text-xs font-semibold">Minimum Thickness (mm)</th>
                      <th className="w-24 border bg-[#eef2f7] px-2 py-2 text-center text-xs font-semibold">% of Wall Loss</th>
                      <th className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Remarks</th>
                      <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Remove</th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.observedRows.map((row) => (
                      <tr key={row.id}>
                        <td className="border px-1 py-1"><Input value={row.spotNo} onChange={(e) => patchObservedRow(row.id, { spotNo: e.target.value })} className="h-8 text-sm" /></td>
                        <td className="border px-1 py-1"><Input value={row.locationRef} onChange={(e) => patchObservedRow(row.id, { locationRef: e.target.value })} inputMode="decimal" className="h-8 text-sm" /></td>
                        <td className="border px-1 py-1"><Input value={row.sapPointNo} onChange={(e) => patchObservedRow(row.id, { sapPointNo: e.target.value })} className="h-8 text-sm" /></td>
                        <td className="border px-1 py-1">
                          {variant === UT_GOV_PIPING ? (
                            <UtGovChoiceInput value={row.pointDescription} options={UT_GOV_PIPING_POINT_DESCRIPTIONS} onChange={(v) => patchObservedRow(row.id, { pointDescription: v })} placeholder="Description" />
                          ) : (
                            <Input value={row.pointDescription} onChange={(e) => patchObservedRow(row.id, { pointDescription: e.target.value })} className="h-8 text-sm" />
                          )}
                        </td>
                        <td className="border px-1 py-1">
                                                      {/* Size — the SAME reference data as Pipeline UT
                                (pipe-standards.ts): fractional NPS with the ″ mark. */}
                            <Select value={row.sizeInch || undefined} onValueChange={(v) => patchObservedRow(row.id, { sizeInch: v })}>
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="Select size" />
                              </SelectTrigger>
                              <SelectContent className="max-h-72">
                                {((row.sizeInch && !UT_GOV_PIPE_SIZE_OPTIONS.includes(row.sizeInch))
                                  ? [row.sizeInch, ...UT_GOV_PIPE_SIZE_OPTIONS]
                                  : UT_GOV_PIPE_SIZE_OPTIONS
                                ).map((sz) => (
                                  <SelectItem key={sz} value={sz}>
                                    {pipeSizeLabel(sz)}{row.sizeInch === sz && !UT_GOV_PIPE_SIZE_OPTIONS.includes(sz) ? " (not in chart)" : ""}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                        </td>
                        <td className="border px-1 py-1">
                          <UtGovChoiceInput value={row.schedule} options={UT_GOV_SCHEDULE_OPTIONS} onChange={(v) => patchObservedRow(row.id, { schedule: v })} placeholder="Schedule" />
                        </td>
                        <td className="border px-1 py-1">
                          <UtGovNumericInput value={row.nominalThk} onChange={(v) => patchObservedRow(row.id, { nominalThk: v })} placeholder="Nom." />
                        </td>
                        {UT_GOV_CLOCK_KEYS.map((k) => (
                          <td key={k} className="border px-1 py-1">
                            <UtGovNumericInput value={row[k]} onChange={(v) => patchObservedRow(row.id, { [k]: v } as Partial<UtGovObservedRow>)} placeholder="mm" />
                          </td>
                        ))}
                        {/* Computed — never typable, always matches the PDF. */}
                        <td className="border bg-[#f8fafc] px-2 py-1 text-center text-sm font-semibold">{utGovMinThickness(row) || "—"}</td>
                        <td className="border bg-[#f8fafc] px-2 py-1 text-center text-sm font-semibold">{utGovWallLossPct(row) || "—"}</td>
                        <td className="border px-1 py-1"><Input value={row.remarks} onChange={(e) => patchObservedRow(row.id, { remarks: e.target.value })} className="h-8 text-sm" /></td>
                        <td className="border px-1 py-1 text-center">
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-red-600" disabled={form.observedRows.length <= 1} onClick={() => removeObservedRow(row.id)} title="Remove Row (−)">
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">
                Minimum Thickness and % of Wall Loss are calculated automatically from the entered readings and nominal thickness (empty fields ignored) and cannot be edited.
              </p>
            </div>

            {/* ─── 5.2 Thickness Measurement Readings ─── */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold">5.2 Thickness Measurement Readings</h4>
                <Button variant="outline" size="sm" className="h-8" onClick={addReadingRow}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add Row (+)
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1240px] border text-sm">
                  <thead>
                    <tr>
                      <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">UT Spot No.</th>
                      <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Location Reference</th>
                      <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">SAP Measuring Point No.</th>
                      <th className="w-40 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Measuring Point Description</th>
                      <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">{sizeLabel}</th>
                      <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">{schedLabel}</th>
                      <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nominal Thickness</th>
                      <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Original Thickness / Design Thickness (mm)</th>
                      {UT_GOV_Y_COLUMNS.map((c) => (
                        <th key={c.key} className="w-32 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">
                          <div>{c.label} Reading (mm)</div>
                          <div className="text-[10px] font-normal">+ Date</div>
                        </th>
                      ))}
                      <th className="w-28 border bg-[#eef2f7] px-2 py-2 text-center text-xs font-semibold">Difference (Original vs Measured)</th>
                      <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Remove</th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.readingRows.map((row) => (
                      <tr key={row.id}>
                        <td className="border px-1 py-1"><Input value={row.spotNo} onChange={(e) => patchReadingRow(row.id, { spotNo: e.target.value })} className="h-8 text-sm" /></td>
                        <td className="border px-1 py-1"><Input value={row.locationRef} onChange={(e) => patchReadingRow(row.id, { locationRef: e.target.value })} inputMode="decimal" className="h-8 text-sm" /></td>
                        <td className="border px-1 py-1"><Input value={row.sapPointNo} onChange={(e) => patchReadingRow(row.id, { sapPointNo: e.target.value })} className="h-8 text-sm" /></td>
                        <td className="border px-1 py-1">
                          {variant === UT_GOV_PIPING ? (
                            <UtGovChoiceInput value={row.pointDescription} options={UT_GOV_PIPING_POINT_DESCRIPTIONS} onChange={(v) => patchReadingRow(row.id, { pointDescription: v })} placeholder="Description" />
                          ) : (
                            <Input value={row.pointDescription} onChange={(e) => patchReadingRow(row.id, { pointDescription: e.target.value })} className="h-8 text-sm" />
                          )}
                        </td>
                        <td className="border px-1 py-1">
                                                    {/* Size — the SAME reference data as Pipeline UT
                              (pipe-standards.ts): fractional NPS with the ″ mark. */}
                          <Select value={row.sizeInch || undefined} onValueChange={(v) => patchReadingRow(row.id, { sizeInch: v })}>
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="Select size" />
                              </SelectTrigger>
                              <SelectContent className="max-h-72">
                                {((row.sizeInch && !UT_GOV_PIPE_SIZE_OPTIONS.includes(row.sizeInch))
                                  ? [row.sizeInch, ...UT_GOV_PIPE_SIZE_OPTIONS]
                                  : UT_GOV_PIPE_SIZE_OPTIONS
                                ).map((sz) => (
                                  <SelectItem key={sz} value={sz}>
                                    {pipeSizeLabel(sz)}{row.sizeInch === sz && !UT_GOV_PIPE_SIZE_OPTIONS.includes(sz) ? " (not in chart)" : ""}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                        </td>
                        <td className="border px-1 py-1">
                          <UtGovChoiceInput value={row.schedule} options={UT_GOV_SCHEDULE_OPTIONS} onChange={(v) => patchReadingRow(row.id, { schedule: v })} placeholder="Schedule" />
                        </td>
                        <td className="border px-1 py-1">
                          <UtGovNumericInput value={row.nominalThk} onChange={(v) => patchReadingRow(row.id, { nominalThk: v })} placeholder="Nom." />
                        </td>
                        <td className="border px-1 py-1">
                          <UtGovNumericInput value={row.originalThk} onChange={(v) => patchReadingRow(row.id, { originalThk: v })} placeholder="Orig." />
                        </td>
                        {UT_GOV_Y_COLUMNS.map((c) => (
                          <td key={c.key} className="border px-1 py-1">
                            <div className="space-y-1">
                              <UtGovNumericInput
                                value={row[c.key]}
                                onChange={(v) => patchReadingRow(row.id, { [c.key]: v } as Partial<UtGovReadingRow>)}
                                placeholder="Reading"
                              />
                              <Input
                                type="date"
                                value={row[c.dateKey] ?? ""}
                                onChange={(e) => patchReadingRow(row.id, { [c.dateKey]: e.target.value } as Partial<UtGovReadingRow>)}
                                className="h-7 text-xs"
                              />
                            </div>
                          </td>
                        ))}
                        <td className="border bg-[#f8fafc] px-2 py-1 text-center text-sm font-semibold">{utGovDifference(row) || "—"}</td>
                        <td className="border px-1 py-1 text-center">
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-red-600" disabled={form.readingRows.length <= 1} onClick={() => removeReadingRow(row.id)} title="Remove Row (−)">
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">
                Difference (Original vs Measured) is calculated automatically as the original thickness minus the most recent Y reading and cannot be edited.
              </p>
            </div>

            {/* ─── 5.3 Remarks & Comments ─── */}
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">5.3 Remarks &amp; Comments</h4>
              <RichTextArea
                value={form.remarks}
                onChange={(v) => updateForm({ remarks: v })}
                placeholder="Enter remarks and comments"
                rows={4}
                showAlignButtons
              />
            </div>

            {/* ─── 5.4 Certification ─── */}
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">5.4 Certification</h4>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {([
                  ["Tested By", "testedBy", "SIGN_TESTED"],
                  ["Verified By", "verifiedBy", "SIGN_VERIFIED"],
                ] as Array<[string, "testedBy" | "verifiedBy", string]>).map(([label, key, cat]) => (
                  <div key={key} className="space-y-2">
                    <UtGovSignatureSlot
                      title={`${label} — Signature`}
                      photo={(photos[cat] ?? [])[0] ?? null}
                      reportId={editingUtGovId}
                      onFile={(file) => queueOrUpload(cat, [file])}
                      onRemove={() => {
                        const existing = (photos[cat] ?? [])[0];
                        if (existing) void removePhoto(cat, existing.id);
                      }}
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px]">Name</Label>
                        <Input
                          value={form.certification[key].name}
                          onChange={(e) => updateForm({ certification: { ...form.certification, [key]: { ...form.certification[key], name: e.target.value } } })}
                          className="h-8 text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px]">Designation</Label>
                        <Input
                          value={form.certification[key].designation}
                          onChange={(e) => updateForm({ certification: { ...form.certification, [key]: { ...form.certification[key], designation: e.target.value } } })}
                          className="h-8 text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px]">Date</Label>
                        <Input
                          type="date"
                          value={form.certification[key].date}
                          onChange={(e) => updateForm({ certification: { ...form.certification, [key]: { ...form.certification[key], date: e.target.value } } })}
                          className="h-8 text-sm"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button variant="ghost" onClick={() => void saveTableNow("UT Thickness Measurement Data")} disabled={saving || !!savingTable}>
            {savingTable === "UT Thickness Measurement Data" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // ═══ STEP 4 — SECTIONS 6–10 ═══
  function renderStep4() {
    return (
      <div className="space-y-4">
        {/* ─── 6. REFERENCE STANDARD — editable entries ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">6. Reference Standard</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              {form.referenceStandards.map((row, i) => (
                <div key={row.id} className="flex items-center gap-2">
                  <span className="w-6 text-sm font-semibold text-right">{i + 1}.</span>
                  <Input
                    value={row.text}
                    onChange={(e) => patchStandardRow(row.id, { text: e.target.value })}
                    placeholder="Type the reference standard"
                    className="h-8 text-sm"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs text-red-600 shrink-0"
                    disabled={form.referenceStandards.length <= 1}
                    onClick={() => deleteStandardRow(row.id)}
                    title="Delete Row (−) — recoverable via Restore Deleted Standards"
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" className="h-8" onClick={addStandardRow}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Entry (+)
              </Button>
              {form.deletedReferenceStandards.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 border-amber-400 text-amber-700 hover:bg-amber-50"
                  onClick={() => setShowRestoreStandards((v) => !v)}
                >
                  <Undo2 className="mr-1 h-3.5 w-3.5" /> Restore Deleted Standards ({form.deletedReferenceStandards.length})
                </Button>
              )}
            </div>
            {showRestoreStandards && form.deletedReferenceStandards.length > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50/60 p-3">
                <p className="mb-2 text-xs font-semibold text-amber-800">Deleted standards — restore individually (text and original position are preserved):</p>
                <ol className="space-y-2">
                  {form.deletedReferenceStandards.map((d) => (
                    <li key={d.id} className="flex items-start gap-2">
                      <span className="mt-1.5 text-xs text-amber-800">•</span>
                      <p className="min-w-0 flex-1 truncate text-sm text-zinc-800">{d.text || "(untitled standard)"}</p>
                      <Button variant="outline" size="sm" className="h-7 shrink-0 text-xs" onClick={() => restoreStandardRow(d.id)}>
                        <Undo2 className="mr-1 h-3 w-3" /> Restore
                      </Button>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Entries start from the {variant === UT_GOV_VESSEL ? "Vessel UT" : "Piping UT"} reference-standard list — every entry is editable, additional entries can be added, and deleting an entry is always recoverable (Restore Deleted Standards), even after saving and reopening.
            </p>
          </CardContent>
        </Card>

        {/* ─── 7. PHOTOGRAPHS – EXTERNAL INSPECTION ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">7. Photographs – External Inspection</CardTitle>
          </CardHeader>
          <CardContent>
            <UtGovImagePoolSection
              title="Upload External-Inspection Photographs"
              description="Upload the photographs from your computer — the PDF prints six per page with automatic figure numbers."
              itemNoun="Photograph"
              photos={photos.PHOTO ?? []}
              reportId={editingUtGovId}
              onFiles={(files) => queueOrUpload("PHOTO", files)}
              onRemove={(photoId) => void removePhoto("PHOTO", photoId)}
              onReplace={(photoId, file) => { if (editingUtGovId) void uploadOne("PHOTO", file, editingUtGovId, photoId); }}
              onCaption={(photoId, caption) => setPhotos((ps) => ({
                ...ps,
                PHOTO: (ps.PHOTO ?? []).map((p) => (p.id === photoId ? { ...p, caption } : p)),
              }))}
              figureWord="Figure"
            />
          </CardContent>
        </Card>

        {/* ─── 8. ULTRASONIC THICKNESS MEASUREMENT PARAMETERS ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">8. Ultrasonic Thickness Measurement Parameters</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border text-sm">
                <tbody>
                  {/* The parameter rows EXACTLY as the reference documents lay
                      them out — 12 rows, with the equipment and probe data
                      combined into single cells (one probe per line). */}
                  <tr>
                    <td className="w-72 border bg-[#f1f4f9] px-3 py-2 font-semibold">Testing Standard</td>
                    <td className="border px-2 py-1.5">
                      <Input value={form.parameters.testingStandard} onChange={(e) => patchParameters({ testingStandard: e.target.value })} className="h-8 text-sm" placeholder="ASME Section-V, 2023, Article 23, SE-797" />
                    </td>
                  </tr>
                  <tr>
                    <td className="w-72 border bg-[#f1f4f9] px-3 py-2 font-semibold">Acceptance Criteria</td>
                    <td className="border px-2 py-1.5 text-sm font-semibold" style={{ color: "#EE0000" }}>
                      Based on Client requirements
                    </td>
                  </tr>
                  <tr>
                    <td className="w-72 border bg-[#f1f4f9] px-3 py-2 font-semibold">UT Procedure</td>
                    <td className="border px-2 py-1.5">
                      <Input value={form.parameters.utProcedure} onChange={(e) => patchParameters({ utProcedure: e.target.value })} className="h-8 text-sm" placeholder="e.g. ATL/NDT/PROC/UTG/05" />
                    </td>
                  </tr>
                  <tr>
                    <td className="w-72 border bg-[#f1f4f9] px-3 py-2 font-semibold">Equip. Make / Model / Sr. No. / Cal. Due</td>
                    <td className="border px-2 py-1.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <Input value={form.parameters.equipmentMake} onChange={(e) => patchParameters({ equipmentMake: e.target.value })} className="h-8 w-36 text-sm" placeholder="Make" />
                        <span className="text-xs text-muted-foreground">/</span>
                        <Input value={form.parameters.equipmentModel} onChange={(e) => patchParameters({ equipmentModel: e.target.value })} className="h-8 w-28 text-sm" placeholder="Model" />
                        <span className="text-xs text-muted-foreground">/</span>
                        <Input value={form.parameters.equipmentSerialNo} onChange={(e) => patchParameters({ equipmentSerialNo: e.target.value })} className="h-8 w-36 text-sm" placeholder="Sr. No." />
                        <span className="text-xs text-muted-foreground">/</span>
                        <Input value={form.parameters.equipmentCalibrationDue} onChange={(e) => patchParameters({ equipmentCalibrationDue: e.target.value })} className="h-8 w-32 text-sm" placeholder="Cal. due" />
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td className="w-72 border bg-[#f1f4f9] px-3 py-2 font-semibold">Longitudinal Wave (0°)- Frequency/ Size / S.No.</td>
                    <td className="border px-2 py-1.5">
                      <div className="space-y-1">
                        {[0, 1].map((probe) => {
                          const fKey = probe === 0 ? "lwFrequency" : "lw2Frequency";
                          const sKey = probe === 0 ? "lwSize" : "lw2Size";
                          const nKey = probe === 0 ? "lwSerialNo" : "lw2SerialNo";
                          return (
                            <div key={probe} className="flex flex-wrap items-center gap-1">
                              <Input
                                value={form.parameters[fKey]}
                                onChange={(e) => patchParameters({ [fKey]: e.target.value } as Partial<UtGovFormState["parameters"]>)}
                                className="h-8 w-28 text-sm"
                                placeholder={probe === 0 ? "Frequency (e.g. 5MHz)" : "Frequency"}
                              />
                              <span className="text-xs text-muted-foreground">/ Φ</span>
                              <Input
                                value={form.parameters[sKey]}
                                onChange={(e) => patchParameters({ [sKey]: e.target.value } as Partial<UtGovFormState["parameters"]>)}
                                className="h-8 w-20 text-sm"
                                placeholder="Size mm"
                              />
                              <span className="text-xs text-muted-foreground">mm /</span>
                              <Input
                                value={form.parameters[nKey]}
                                onChange={(e) => patchParameters({ [nKey]: e.target.value } as Partial<UtGovFormState["parameters"]>)}
                                className="h-8 w-40 text-sm"
                                placeholder="S.No."
                              />
                              {probe === 1 && <span className="text-[10px] text-muted-foreground">(2nd probe — optional)</span>}
                            </div>
                          );
                        })}
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td className="w-72 border bg-[#f1f4f9] px-3 py-2 font-semibold">Type of Crystal</td>
                    <td className="border px-2 py-1.5">
                      <UtGovChoiceInput value={form.parameters.typeOfCrystal} options={UT_GOV_CRYSTAL_OPTIONS} onChange={(v) => patchParameters({ typeOfCrystal: v })} placeholder="Select crystal" />
                    </td>
                  </tr>
                  <tr>
                    <td className="w-72 border bg-[#f1f4f9] px-3 py-2 font-semibold">Calibration Block Dimension/ MOC</td>
                    <td className="border px-2 py-1.5">
                      <Input value={form.parameters.calibrationBlockDimension} onChange={(e) => patchParameters({ calibrationBlockDimension: e.target.value })} className="h-8 text-sm" placeholder="e.g. Step Wedge Block (5 to 25mm) / CS" />
                    </td>
                  </tr>
                  <tr>
                    <td className="w-72 border bg-[#f1f4f9] px-3 py-2 font-semibold">Surface temperature</td>
                    <td className="border px-2 py-1.5">
                      <UtGovNumericInput value={form.parameters.surfaceTemperature} onChange={(v) => patchParameters({ surfaceTemperature: v })} unit="°C" placeholder="e.g. 32" />
                    </td>
                  </tr>
                  <tr>
                    <td className="w-72 border bg-[#f1f4f9] px-3 py-2 font-semibold">Method</td>
                    <td className="border px-2 py-1.5">
                      <UtGovChoiceInput value={form.parameters.method} options={UT_GOV_METHOD_OPTIONS} onChange={(v) => patchParameters({ method: v })} placeholder="Select method" />
                    </td>
                  </tr>
                  <tr>
                    <td className="w-72 border bg-[#f1f4f9] px-3 py-2 font-semibold">Couplant</td>
                    <td className="border px-2 py-1.5">
                      <UtGovChoiceInput value={form.parameters.couplant} options={UT_GOV_COUPLANT_OPTIONS} onChange={(v) => patchParameters({ couplant: v })} placeholder="Select couplant" />
                    </td>
                  </tr>
                  <tr>
                    <td className="w-72 border bg-[#f1f4f9] px-3 py-2 font-semibold">Surface preparation</td>
                    <td className="border px-2 py-1.5">
                      <Input value={form.parameters.surfacePreparation} onChange={(e) => patchParameters({ surfacePreparation: e.target.value })} className="h-8 text-sm" placeholder="e.g. By Smooth Cleaning by Cotton Cloth" />
                    </td>
                  </tr>
                  <tr>
                    <td className="w-72 border bg-[#f1f4f9] px-3 py-2 font-semibold">Surface finish</td>
                    <td className="border px-2 py-1.5">
                      <UtGovChoiceInput value={form.parameters.surfaceFinish} options={UT_GOV_SURFACE_FINISH_OPTIONS} onChange={(v) => patchParameters({ surfaceFinish: v })} placeholder="Select finish" />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Rows and their order follow the reference documents exactly. The Acceptance Criteria row is fixed red text. Dropdown options come only from the reference values; Custom opens a free-text field.
            </p>
          </CardContent>
        </Card>

        {/* ─── 9. ASNT NDT UT L-2 CERTIFICATES ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">9. ASNT NDT UT L-2 Certificates</CardTitle>
          </CardHeader>
          <CardContent>
            <UtGovImagePoolSection
              title="Upload ASNT NDT UT Level-2 Certificates"
              description="Multiple certificates are numbered automatically (Certificate 1, Certificate 2, …) — two per PDF page."
              itemNoun="Certificate"
              photos={photos.CERT_ASNT_L2 ?? []}
              reportId={editingUtGovId}
              onFiles={(files) => queueOrUpload("CERT_ASNT_L2", files)}
              onRemove={(photoId) => void removePhoto("CERT_ASNT_L2", photoId)}
              onReplace={(photoId, file) => { if (editingUtGovId) void uploadOne("CERT_ASNT_L2", file, editingUtGovId, photoId); }}
              onCaption={(photoId, caption) => setPhotos((ps) => ({
                ...ps,
                CERT_ASNT_L2: (ps.CERT_ASNT_L2 ?? []).map((p) => (p.id === photoId ? { ...p, caption } : p)),
              }))}
              figureWord="Certificate"
            />
          </CardContent>
        </Card>

        {/* ─── 10. UT INSTRUMENT CALIBRATION CERTIFICATE ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">10. UT Instrument Calibration Certificate</CardTitle>
          </CardHeader>
          <CardContent>
            <UtGovImagePoolSection
              title="Upload UT Instrument Calibration Certificates"
              description="Multiple certificates are numbered automatically — two per PDF page, same presentation as the other certificate sections."
              itemNoun="Certificate"
              photos={photos.CERT_INSTRUMENT ?? []}
              reportId={editingUtGovId}
              onFiles={(files) => queueOrUpload("CERT_INSTRUMENT", files)}
              onRemove={(photoId) => void removePhoto("CERT_INSTRUMENT", photoId)}
              onReplace={(photoId, file) => { if (editingUtGovId) void uploadOne("CERT_INSTRUMENT", file, editingUtGovId, photoId); }}
              onCaption={(photoId, caption) => setPhotos((ps) => ({
                ...ps,
                CERT_INSTRUMENT: (ps.CERT_INSTRUMENT ?? []).map((p) => (p.id === photoId ? { ...p, caption } : p)),
              }))}
              figureWord="Certificate"
            />
          </CardContent>
        </Card>

        {/* ─── Front-page signature scans (standard cover sign-off) ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Front-Page Sign-Off Scans</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-3 text-xs text-muted-foreground">
              Optional signature scans for the standard front-page Sign-Off block (Prepared By / Reviewed By / Approved By) — re-uploading replaces the scan.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {([
                ["Prepared By", "SIGN_PREPARED"],
                ["Reviewed By", "SIGN_REVIEWED"],
                ["Approved By", "SIGN_APPROVED"],
              ] as Array<[string, string]>).map(([label, cat]) => (
                <UtGovSignatureSlot
                  key={cat}
                  title={label}
                  photo={(photos[cat] ?? [])[0] ?? null}
                  reportId={editingUtGovId}
                  onFile={(file) => queueOrUpload(cat, [file])}
                  onRemove={() => {
                    const existing = (photos[cat] ?? [])[0];
                    if (existing) void removePhoto(cat, existing.id);
                  }}
                />
              ))}
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button variant="ghost" onClick={() => void saveTableNow("Standards, Photos & Certificates")} disabled={saving || !!savingTable}>
            {savingTable === "Standards, Photos & Certificates" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => { void saveTableNow("Standards, Photos & Certificates").then(() => openReview()); }} disabled={saving || !!savingTable}>
            <FileCheck2 className="mr-2 h-4 w-4" /> Open Preview &amp; Review
          </Button>
          {report && (
            <Button variant="outline" onClick={openReview}>
              <RefreshCw className="mr-2 h-4 w-4" /> Review Report
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (loading) {
    return <div className="flex items-center justify-center p-16 text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading…</div>;
  }

  return (
    <div className="space-y-4">
      {/* ── application-wide autosave status (client request) ── */}
      <div className="fixed right-4 top-16 z-50">
        <AutosaveStatus status={autosave.status} lastSavedAt={autosave.lastSavedAt} onRetry={autosave.retry} />
      </div>
      <div>
        <Button variant="ghost" size="sm" onClick={() => { goToMyDashboard(); setView("pipeline-reports"); }}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back
        </Button>
        <div className="mt-2 flex items-center gap-3 flex-wrap">
          <h1 className="text-2xl font-bold tracking-tight">
            {selectedUtGovReportId ? "Edit UT (GOV) Report" : "New UT (GOV) Report"}
          </h1>
          <Badge variant="outline" className="border-teal-500 text-teal-700 text-xs">
            UT (GOV) — {UT_GOV_VARIANT_LABEL[variant] ?? variant}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Strict reference format — the reference cover, header band and the two reference logos; sections follow the {variant === UT_GOV_VESSEL ? "Vessel UT" : "Piping UT"} reference in order.
        </p>
      </div>

      {/* ─── Step indicator — the SAME circular presentation as the other modules ─── */}
      <div className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 flex-wrap">
        {/* Clickable step indicator (client request): jump directly to any
            step — entered data stays in state. */}
        <ClickableSteps
          steps={UT_GOV_STEPS.map((label, i) => ({ num: i + 1, label }))}
          step={step}
          onSelect={setStep}
        />
        <span className="ml-auto text-xs text-muted-foreground">
          Step {step} of {UT_GOV_STEPS.length} — {UT_GOV_STEPS[step - 1]}
        </span>
      </div>

      {approvedAt && (
        <p className="text-xs text-emerald-700">
          Approved{approvedAt ? ` on ${new Date(approvedAt).toLocaleString()}` : ""} — editing creates a new revision (Changes Pending Review).
        </p>
      )}

      {error && step !== 1 && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {step === 1 && renderStep1()}
      {step === 2 && renderStep2()}
      {step === 3 && renderStep3()}
      {step === 4 && renderStep4()}
    </div>
  );
}
