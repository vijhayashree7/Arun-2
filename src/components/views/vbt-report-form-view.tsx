"use client";

// ─── Vacuum Box Testing (VBT) — report editor ───
// Sixth main module (alongside Piping / Vessel / Tank / Metro / VBT).
// Independent view + API; the other modules are not touched. Content model
// follows the client's reference report "Tank Vacuum Box Test Report – May
// 2025": a 3-step wizard with the same navigation pattern as the other
// families (Save & Next between steps, report created at the first save,
// everything editable afterwards).
//   Step 1 — Report Details (client / plant / report no / tank block /
//            sign-off with signature scans)
//   Step 2 — Inspection Content (Test Results, Observations, Test
//            Parameters, Tank Technical Details, Reference Standards,
//            List of Inspection Activities)
//   Step 3 — Attachments (Tank Bottom Plate Drawing, VBT Photographs,
//            Calibration Certificates) → Review Report
import { ClickableSteps } from "@/components/step-indicator";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarIcon,
  Save,
  Loader2,
  Plus,
  Trash2,
  X,
  Upload,
  FileText,
  PenTool,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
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
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RichTextArea } from "@/components/rich-text";
import { AuthImage } from "@/components/auth-image";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  defaultVbtFormState,
  normalizeVbtFormState,
  newVbtRowId,
  VBT_LOCATION_OPTIONS,
  VBT_JOINT_OPTIONS,
  VBT_WELD_OPTIONS,
  VBT_VACUUM_BOX_TYPE_OPTIONS,
  VBT_TEST_MEDIUM_OPTIONS,
  VBT_ACCEPTANCE_OPTIONS,
  VBT_TYPE_OF_CONSTRUCTION_OPTIONS,
  type VbtFormState,
  type VbtJointWeldRow,
} from "@/lib/vbt-form";

interface VbtPhotoRow {
  id: string;
  fileName: string;
  category: string;
  caption: string;
}

interface VbtReportRecord {
  id: string;
  reportNumber: string;
  clientId: string;
  plantId: string | null;
  location: string | null;
  inspectionDate: string;
  status: string;
  revisionNumber: number;
  inspectorName: string;
  formState: string | null;
  // Stamped by the admin approve action — the Approved By sign-off date
  // is populated from it automatically (never typed by the user).
  approvedAt?: string | null;
  approvedByName?: string | null;
  client?: { id: string; name: string };
  plant?: { id: string; name: string; location: string | null } | null;
  photos?: VbtPhotoRow[];
}

// Same client shape the Piping / Vessel / Tank forms use: each client
// embeds its plants (name + location) — the source of the "Plant Location"
// dropdown. Fetched with ?scope=standard, which excludes Metro-only clients
// so VBT shares the exact client master of Piping / Vessel / Tank.
interface ClientOption {
  id: string;
  name: string;
  logoPath?: string | null;
  plants: Array<{ id: string; name: string; location: string | null }>;
}

// ── Select with a Custom entry: picking "Custom…" reveals a text input.
// The stored value is the typed text itself — never the word "Custom".
// ─── Calendar date picker (reuses the Metro FieldDate behaviour) ─────
// Every VBT calibration-due field opens a real calendar popover; values
// are stored as yyyy-MM-dd (the format the PDF builder already formats),
// legacy free-text values are parsed for the calendar and shown verbatim
// when they cannot be parsed, so existing data is preserved.
const VBT_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun",
  "jul", "aug", "sep", "oct", "nov", "dec"];

function parseVbtDate(value: string): Date | undefined {
  const v = (value ?? "").trim();
  if (!v) return undefined;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v); // yyyy-MM-dd
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = /^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})$/.exec(v); // dd.mm.yyyy
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  m = /^(\d{1,2})[.\/-]([A-Za-z]{3,})[.\/-](\d{4})$/.exec(v); // 26-May-2026
  if (m) {
    const mo = VBT_MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mo >= 0) return new Date(+m[3], mo, +m[1]);
  }
  const d = new Date(v);
  return isNaN(d.getTime()) ? undefined : d;
}

function toVbtIsoDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function isBareNumber(value: string): boolean {
  return /^\s*-?\d+(\.\d+)?\s*$/.test(value);
}

// Numeric-only typing: keep digits and a single decimal point (Vessel /
// Piping behaviour), so alphabetic characters and stray units can never
// be typed into measurement fields.
function sanitizeVbtNumeric(value: string): string {
  const firstDot = value.indexOf(".");
  const whole = value.slice(0, firstDot < 0 ? value.length : firstDot + 1).replace(/[^0-9]/g, "");
  const rest = firstDot < 0 ? "" : value.slice(firstDot + 1).replace(/[^0-9]/g, "");
  return whole + (firstDot < 0 ? "" : "." + rest);
}

function VbtDateField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const parsed = parseVbtDate(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className={`h-9 w-full justify-start text-left text-sm font-normal ${value ? "" : "text-zinc-400"}`}
        >
          <CalendarIcon className="mr-2 h-3.5 w-3.5 shrink-0 text-zinc-500" />
          {value ? (parsed ? toVbtIsoDate(parsed).split("-").reverse().join("/") : value) : "Pick a date"}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={parsed}
          defaultMonth={parsed}
          captionLayout="dropdown"
          onSelect={(d) => { onChange(d ? toVbtIsoDate(d) : ""); setOpen(false); }}
        />
        {value ? (
          <div className="flex justify-end border-t px-1 py-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-xs text-red-600"
              onClick={() => { onChange(""); setOpen(false); }}
            >
              Clear
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

// Fixed-unit numeric input (Vessel / Piping UnitSuffixInput behaviour):
// the user types just the number — the unit renders as a non-editable
// suffix inside the field whenever the value is empty or a bare number,
// so a unit can never be typed, deleted or doubled.
function VbtUnitInput({
  value,
  onChange,
  unit,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  unit: string;
  placeholder?: string;
}) {
  // Defensive: a legacy draft may still carry a missing technical key —
  // never let a non-string value crash the whole step (the .trim() here
  // once unmounted the entire form; see defaultVbtTechnical in vbt-form.ts).
  const safeValue = value ?? "";
  const showUnit = safeValue.trim() === "" || isBareNumber(safeValue);
  return (
    <div className="relative">
      <Input
        type="text"
        inputMode="decimal"
        className={`text-sm ${showUnit ? (unit.length > 3 ? "pr-12" : "pr-9") : ""}`}
        value={safeValue}
        onChange={(e) => onChange(sanitizeVbtNumeric(e.target.value))}
        placeholder={placeholder}
      />
      {showUnit && (
        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-medium text-muted-foreground">
          {unit}
        </span>
      )}
    </div>
  );
}

// Per-table save bar (Part 6): a Save button consistently placed ABOVE
// each table so users can persist that table without completing the
// whole report. Saves go to the existing report record.
function VbtTableSaveBar({ label, busy, onSave }: { label: string; busy: boolean; onSave: () => void }) {
  return (
    <div className="flex items-center justify-end gap-2 border-b pb-2">
      <span className="text-xs text-muted-foreground">{busy ? `Saving ${label}…` : `Save the ${label} table`}</span>
      <Button type="button" size="sm" variant="outline" className="h-7" disabled={busy} onClick={onSave}>
        {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}
        Save
      </Button>
    </div>
  );
}

function VbtSelect({ value, onChange, options, placeholder, customLabel = "Custom / Other" }: {
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
  placeholder: string;
  customLabel?: string;
}) {
  // Defensive: treat a non-string value (legacy draft) as empty instead of
  // crashing on .trim() — mirrors the VbtUnitInput guard.
  const safeValue = value ?? "";
  const known = options.includes(safeValue);
  // Custom mode: the stored value is not one of the predefined options,
  // OR the user just picked "Custom / Other" (even on an empty field —
  // the text input must appear immediately, Part 8). Choosing a
  // predefined option leaves custom mode and stores that option.
  const [customMode, setCustomMode] = useState(false);
  const isCustom = customMode || (safeValue.trim() !== "" && !known);
  return (
    <div className="space-y-1.5">
      <select
        className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        value={isCustom ? "__custom__" : safeValue}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "__custom__") {
            setCustomMode(true);
            onChange(safeValue);
          } else {
            setCustomMode(false);
            onChange(v);
          }
        }}
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
        <option value="__custom__">{customLabel}</option>
      </select>
      {isCustom && (
        <Input
          value={safeValue}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Type the exact value"
          className="h-8 text-sm"
        />
      )}
    </div>
  );
}

// ─── Primary Inspection Photograph uploader — the same UI as the Vessel
// UT form's primary-photo block: drag-and-drop drop zone (click to select),
// uploading/error states, then a preview card with Replace Photo / Remove
// Photo and the caption field. Posts to the VBT photos endpoint with the
// PRIMARY category (single slot — the API replaces the previous photo).
function VbtPrimaryPhotoUploader({
  reportId,
  photo,
  onUpload,
  onRemove,
  onCaption,
  onCaptionBlur,
  queuedNote,
}: {
  reportId: string | null;
  photo: VbtPhotoRow | null;
  onUpload: (file: File) => Promise<boolean>;
  onRemove: () => Promise<void>;
  onCaption: (caption: string) => void;
  onCaptionBlur: () => void;
  queuedNote: boolean;
}) {
  const ACCEPTED_TYPES = "image/png,image/jpeg,image/webp,image/gif";
  const ACCEPTED_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif"];
  const [dragOver, setDragOver] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<"idle" | "uploading" | "error">("idle");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState(0);

  async function handleFile(file: File) {
    if (!file.type.startsWith("image/")) {
      setUploadError(`"${file.name}" is not an image file. Allowed: PNG, JPG, JPEG, WebP, GIF.`);
      setUploadStatus("error");
      return;
    }
    if (!ACCEPTED_EXTS.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      setUploadError(`"${file.name}" has an unsupported extension. Allowed: ${ACCEPTED_EXTS.join(", ")}.`);
      setUploadStatus("error");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setUploadError(`"${file.name}" is larger than 10 MB.`);
      setUploadStatus("error");
      return;
    }
    setUploadStatus("uploading");
    setUploadError(null);
    const ok = await onUpload(file);
    if (ok) {
      setUploadStatus("idle");
      setPreviewKey((k) => k + 1);
    } else {
      setUploadError("The upload failed — click the drop zone to try again.");
      setUploadStatus("error");
    }
  }

  if (photo) {
    // ─── Photo uploaded: preview card + Replace / Remove (UT STATE C) ───
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-start gap-4">
          <div
            className="border rounded-md overflow-hidden bg-zinc-50"
            style={{ maxWidth: "360px", minWidth: "240px" }}
          >
            <AuthImage
              key={previewKey}
              src={`/api/vbt/${reportId}/photos/${photo.id}`}
              alt="Primary inspection photo"
              className="w-full h-auto max-h-[260px] object-contain"
            />
          </div>
          <div className="flex flex-col gap-3 flex-1 min-w-0">
            <div className="flex items-start gap-2 text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="text-xs">
                <p className="font-semibold">Photo uploaded successfully</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <label className="cursor-pointer">
                <input
                  type="file"
                  accept={ACCEPTED_TYPES}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void handleFile(f);
                  }}
                  disabled={uploadStatus === "uploading"}
                />
                <Button size="sm" variant="outline" asChild disabled={uploadStatus === "uploading"}>
                  <span>
                    {uploadStatus === "uploading" ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Uploading…
                      </>
                    ) : (
                      <>
                        <RefreshCw className="mr-2 h-4 w-4" /> Replace Photo
                      </>
                    )}
                  </span>
                </Button>
              </label>
              <Button
                size="sm"
                variant="outline"
                className="text-red-600 hover:text-red-700"
                onClick={() => void onRemove()}
                disabled={uploadStatus === "uploading"}
              >
                <Trash2 className="mr-2 h-4 w-4" /> Remove Photo
              </Button>
            </div>
            <Input
              type="text"
              className="h-8 text-sm"
              value={photo.caption}
              onChange={(e) => onCaption(e.target.value)}
              onBlur={onCaptionBlur}
              placeholder="Caption printed above the photograph (optional)"
            />
            {uploadStatus === "error" && uploadError && (
              <div className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="font-semibold">Upload failed</p>
                  <p className="mt-0.5">{uploadError}</p>
                </div>
                <button
                  onClick={() => { setUploadStatus("idle"); setUploadError(null); }}
                  className="text-red-500 hover:text-red-700 shrink-0"
                  title="Dismiss"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ─── No photo yet: drag-and-drop zone (UT STATE B) ───
  return (
    <div className="space-y-3">
      <label className="cursor-pointer block">
        <input
          type="file"
          accept={ACCEPTED_TYPES}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void handleFile(f);
          }}
          disabled={uploadStatus === "uploading"}
        />
        <div
          className={`border-2 border-dashed rounded-md p-8 text-center transition-colors ${
            dragOver
              ? "border-amber-500 bg-amber-50"
              : uploadStatus === "error"
                ? "border-red-300 bg-red-50"
                : "border-zinc-300 hover:border-amber-400 hover:bg-zinc-50"
          } ${uploadStatus === "uploading" ? "opacity-60 pointer-events-none" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) void handleFile(f);
          }}
        >
          {uploadStatus === "uploading" ? (
            <>
              <Loader2 className="mx-auto h-10 w-10 text-amber-600 mb-3 animate-spin" />
              <p className="text-sm font-medium text-zinc-700">Uploading photo…</p>
              <p className="text-xs text-muted-foreground mt-1">Please wait a moment</p>
            </>
          ) : uploadStatus === "error" ? (
            <>
              <AlertCircle className="mx-auto h-10 w-10 text-red-500 mb-3" />
              <p className="text-sm font-medium text-red-700">Upload failed</p>
              <p className="text-xs text-red-600 mt-1 max-w-sm mx-auto">{uploadError}</p>
              <p className="text-xs text-muted-foreground mt-3">Click here to try again</p>
            </>
          ) : (
            <>
              <Upload className="mx-auto h-10 w-10 text-muted-foreground mb-3" />
              <p className="text-sm font-medium text-zinc-700">
                Drag and drop the primary photo here
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                or <span className="text-amber-700 underline">click to select a file</span>
              </p>
              <div className="mt-4 flex items-center justify-center gap-2 text-[10px] text-muted-foreground">
                <Badge variant="outline" className="text-[10px] font-normal">PNG</Badge>
                <Badge variant="outline" className="text-[10px] font-normal">JPG</Badge>
                <Badge variant="outline" className="text-[10px] font-normal">JPEG</Badge>
                <Badge variant="outline" className="text-[10px] font-normal">WebP</Badge>
                <Badge variant="outline" className="text-[10px] font-normal">GIF</Badge>
                <span className="text-muted-foreground">·</span>
                <span>Max 10 MB</span>
              </div>
              {queuedNote && (
                <p className="mt-3 text-xs text-amber-700">
                  The photo will be uploaded automatically when the report is saved.
                </p>
              )}
            </>
          )}
        </div>
      </label>
      {uploadStatus === "error" && uploadError && (
        <div className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold">Could not upload the photo</p>
            <p className="mt-0.5">{uploadError}</p>
            <p className="mt-1 text-muted-foreground">
              Fix the issue above and click the drop zone to try again.
            </p>
          </div>
          <button
            onClick={() => { setUploadStatus("idle"); setUploadError(null); }}
            className="text-red-500 hover:text-red-700 shrink-0"
            title="Dismiss"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}

export function VbtReportFormView() {
  const {
    editingVbtReportId,
    setEditingVbtReportId,
    setView,
    openVbtReport,
    user,
  } = useAppStore();
  // Normal users get an auto-generated report number; admins may type one.
  const isAdminUser = user?.dashboardRole === "ADMIN";

  // ── header state ──
  const [reportNumber, setReportNumber] = useState("");
  const [clientId, setClientId] = useState("");
  const [plantId, setPlantId] = useState("");
  const [location, setLocation] = useState("");
  const [inspectionDate, setInspectionDate] = useState(new Date().toISOString().slice(0, 10));
  const [inspectorName, setInspectorName] = useState(user?.name ?? "");

  // ── content state (formState JSON) ──
  const [form, setForm] = useState<VbtFormState>(() => defaultVbtFormState());
  const [photos, setPhotos] = useState<Record<string, VbtPhotoRow[]>>({
    PRIMARY: [], INSPECTION: [],
    CERTIFICATE: [], CERT_CALIBRATION: [], CERT_INSPECTION: [], CERT_EQUIPMENT: [],
    DRAWING: [],
    SIGN_PREPARED: [], SIGN_REVIEWED: [], SIGN_APPROVED: [],
  });

  // ── wizard + saves ──
  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [clients, setClients] = useState<ClientOption[]>([]);
  // Pending files chosen before the report exists are remembered and
  // uploaded automatically right after the header is first saved.
  const pendingUploads = useRef<Array<{ category: string; file: File }>>([]);

  const updateForm = useCallback((patch: Partial<VbtFormState>) => {
    setForm((f) => ({ ...f, ...patch }));
  }, []);

  // ── initial load: clients (with nested plants) ──
  // Piping / Vessel / Tank keep their existing client list — the
  // "standard" scope excludes Metro-only clients, so VBT's dropdown is
  // the same client master with the same location mapping.
  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch<{ items: ClientOption[] }>("/api/clients?scope=standard");
        setClients(res.items ?? []);
        // New reports default to Coromandel + its Ennore plant — the
        // same default the Vessel UT form applies.
        if (!editingVbtReportId) {
          const coromandel = (res.items ?? []).find((c) => c.name.includes("COROMANDEL"));
          if (coromandel) {
            const ennore = coromandel.plants.find((p) => p.name.includes("Ennore"));
            setPlantId(ennore?.id ?? coromandel.plants[0]?.id ?? "");
            setLocation(ennore?.location ?? coromandel.plants[0]?.location ?? "");
            setClientId(coromandel.id);
          }
        }
      } catch { /* dropdown stays empty */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Plant locations come from the selected client's own plant list —
  // exactly the Piping / Vessel / Tank behaviour.
  const plantsForClient = clients.find((c) => c.id === clientId)?.plants ?? [];

  // Client selection: switching the client resets the plant to the new
  // client's first plant and populates the location from it (same as the
  // Vessel UT form's onClientChange).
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
    if (!editingVbtReportId) return;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const r = await apiFetch<VbtReportRecord>(`/api/vbt/${editingVbtReportId}`);
        setReportNumber(r.reportNumber);
        setClientId(r.clientId);
        setPlantId(r.plantId ?? "");
        setLocation(r.location ?? "");
        setInspectionDate((r.inspectionDate ?? "").slice(0, 10));
        setInspectorName(r.inspectorName ?? "");
        setApprovedAt(r.approvedAt ?? null);
        const loadedForm = normalizeVbtFormState(r.formState ? JSON.parse(r.formState) : {});
        setForm(loadedForm);
        setReportStatus(r.status ?? null);
        const serverSnap = JSON.stringify({ form: loadedForm, reportNumber: r.reportNumber, location: r.location ?? "", inspectionDate: (r.inspectionDate ?? "").slice(0, 10), inspectorName: r.inspectorName ?? "" });
        autosave.setBaseline(serverSnap);
        const backup = readAutosaveBackup(`aruntech:autosave:vbt:${r.id}`);
        if (backup && backup.ts > Date.parse((r as { updatedAt?: string }).updatedAt ?? "") && backup.snapshot !== serverSnap) {
          try {
            const parsed = JSON.parse(backup.snapshot) as { form?: unknown; reportNumber?: string; location?: string; inspectionDate?: string; inspectorName?: string };
            if (parsed.reportNumber !== undefined) setReportNumber(parsed.reportNumber);
            if (parsed.location !== undefined) setLocation(parsed.location);
            if (parsed.inspectionDate !== undefined) setInspectionDate(parsed.inspectionDate.slice(0, 10));
            if (parsed.inspectorName !== undefined) setInspectorName(parsed.inspectorName);
            setForm(normalizeVbtFormState((parsed.form ?? {}) as Parameters<typeof normalizeVbtFormState>[0]));
            toast.success(`Recovered unsaved changes from ${new Date(backup.ts).toLocaleTimeString()} — saved automatically.`);
          } catch { /* corrupted backup — ignore */ }
        }
        const pools: Record<string, VbtPhotoRow[]> = {
          PRIMARY: [], INSPECTION: [],
          CERTIFICATE: [], CERT_CALIBRATION: [], CERT_INSPECTION: [], CERT_EQUIPMENT: [],
          DRAWING: [],
          SIGN_PREPARED: [], SIGN_REVIEWED: [], SIGN_APPROVED: [],
        };
        for (const p of r.photos ?? []) {
          if (p.category in pools) {
            pools[p.category].push({ id: p.id, fileName: p.fileName, category: p.category, caption: p.caption ?? "" });
          }
        }
        setPhotos(pools);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load report");
      } finally {
        setLoading(false);
      }
    })();
  }, [editingVbtReportId]);

  // ── save the header: POST creates the report on first save, PUT updates ──
  // opts.silent: the autosave path — no toasts, just a success id/boolean.
  async function saveHeader(opts?: { silent?: boolean }): Promise<string | null> {
    const quiet = opts?.silent === true;
    // Report number auto-generates when left blank — no client-side requirement.
    if (!reportNumber.trim()) { if (!quiet) toast.error("Report number is required — please enter a report number"); return null; }
    if (!clientId) { if (!quiet) toast.error("Client is required"); return null; }
    if (!plantId) { if (!quiet) toast.error("Plant Location is required"); return null; }
    setSaving(true);
    try {
      let id = editingVbtReportId;
      if (!id) {
        const created = await apiFetch<VbtReportRecord>("/api/vbt", {
          method: "POST",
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
        id = created.id;
        // Show the (possibly auto-generated) report number in the read-only field.
        setReportNumber(created.reportNumber);
        setEditingVbtReportId(id);
        if (!quiet) toast.success("VBT report created");
      } else {
        await apiFetch(`/api/vbt/${id}`, {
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
        if (!quiet) toast.success("Saved");
      }
      // Flush uploads that were picked before the report existed.
      if (pendingUploads.current.length > 0 && id) {
        const queued = pendingUploads.current;
        pendingUploads.current = [];
        for (const u of queued) await uploadOne(u.category, u.file, id);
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
      Boolean(editingVbtReportId) &&
      (!reportStatus || AUTOSAVE_EDITABLE.includes(reportStatus)) &&
      Boolean(reportNumber.trim()) && Boolean(clientId) && Boolean(plantId),
    snapshot: autosaveSnapshot,
    save: () => saveHeader({ silent: true }).then((savedId) => Boolean(savedId)),
    storageKey: editingVbtReportId ? `aruntech:autosave:vbt:${editingVbtReportId}` : null,
    debounceMs: 1200,
  });

  // ── per-table save (Part 6): persist the current form to the existing
  // report record without navigating — same PUT as Save Draft ──
  const [savingTable, setSavingTable] = useState<string | null>(null);
  // Approval date stamped by the admin approve action (Part 2 of the
  // sign-off rules): the Approved By box shows it read-only — it is never
  // typed or picked by the user.
  const [approvedAt, setApprovedAt] = useState<string | null>(null);
  async function saveTableNow(label: string) {
    setSavingTable(label);
    try {
      const id = editingVbtReportId ?? (await saveHeader());
      if (!id) return;
      await apiFetch(`/api/vbt/${id}`, {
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

  // ── photo helpers ──
  // Client-side validation mirrors the API rules: images in every pool
  // (10 MB), and PDF files additionally allowed for DRAWING uploads
  // (50 MB) — the same rule set as the Vessel UT engineering drawings.
  function validateUploadFile(category: string, file: File): string | null {
    const isPdf = file.type === "application/pdf";
    if (category === "DRAWING" && isPdf) {
      if (file.size > 50 * 1024 * 1024) return `"${file.name}" is too large (max 50 MB for PDF drawings).`;
      return null;
    }
    if (!file.type.startsWith("image/")) {
      return category === "DRAWING"
        ? `"${file.name}" is not a supported drawing format. Use PNG, JPG, JPEG, WebP, GIF, or PDF.`
        : `"${file.name}" is not an image file. Allowed: PNG, JPG, JPEG, WebP, GIF.`;
    }
    if (file.size > 10 * 1024 * 1024) return `"${file.name}" is too large (max 10 MB).`;
    return null;
  }

  async function uploadOne(category: string, file: File, reportId: string, replacePhotoId?: string): Promise<void> {
    const problem = validateUploadFile(category, file);
    if (problem) { toast.error(problem); return; }
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("caption", "");
      fd.append("category", category);
      // replacePhotoId uploads IN PLACE of that record — the API gives the
      // new file the old record's position (sortOrder) and caption.
      if (replacePhotoId) fd.append("replacePhotoId", replacePhotoId);
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(`/api/vbt/${reportId}/photos`, {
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

  async function handleFiles(category: string, files: FileList | File[] | null) {
    if (!files || files.length === 0) return;
    if (!editingVbtReportId) {
      // Picked before the report exists — queue for after the first save.
      for (const f of Array.from(files)) pendingUploads.current.push({ category, file: f });
      toast.info("Files will be uploaded when the report is saved.");
      return;
    }
    for (const f of Array.from(files)) await uploadOne(category, f, editingVbtReportId);
  }

  async function removePhoto(category: string, photoId: string) {
    try {
      await apiFetch(`/api/vbt/${editingVbtReportId}/photos/${photoId}`, { method: "DELETE" });
      setPhotos((ps) => ({ ...ps, [category]: (ps[category] ?? []).filter((p) => p.id !== photoId) }));
      toast.success("Removed");
    } catch (e) {
      toast.error((e as Error).message ?? "Delete failed");
    }
  }

  // Primary photo: one slot — the API replaces the previous image, and
  // the local pool is set to the single new record. Returns success so the
  // UT-style drop zone can show its error state.
  async function uploadPrimary(file: File, reportId: string): Promise<boolean> {
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("caption", "");
      fd.append("category", "PRIMARY");
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(`/api/vbt/${reportId}/photos`, {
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
      setPhotos((ps) => ({
        ...ps,
        PRIMARY: [{ id: photo.id, fileName: photo.fileName, category: "PRIMARY", caption: photo.caption ?? "" }],
      }));
      toast.success(`Uploaded "${file.name}"`);
      return true;
    } catch (e) {
      toast.error(`Failed to upload "${file.name}": ${(e as Error).message}`);
      return false;
    }
  }

  async function handlePrimaryFile(file: File): Promise<boolean> {
    if (!editingVbtReportId) {
      pendingUploads.current.push({ category: "PRIMARY", file });
      toast.info("Files will be uploaded when the report is saved.");
      return true;
    }
    return uploadPrimary(file, editingVbtReportId);
  }

  async function saveCaption(category: string, photoId: string, caption: string) {
    if (!editingVbtReportId || !photoId) return;
    try {
      await apiFetch(`/api/vbt/${editingVbtReportId}/photos/${photoId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caption }),
      });
    } catch { /* caption stays local on API failure */ }
  }

  // ── wizard navigation ──
  async function proceedToNext() {
    if (step === 1) {
      const id = await saveHeader();
      if (!id) return;
      setStep(2);
    } else if (step === 2) {
      const id = await saveHeader();
      if (!id) return;
      setStep(3);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center p-16 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading VBT report…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── application-wide autosave status (client request) ── */}
      <div className="fixed right-4 top-16 z-50">
        <AutosaveStatus status={autosave.status} lastSavedAt={autosave.lastSavedAt} onRetry={autosave.retry} />
      </div>
      <div className="sticky top-0 z-40 bg-background/95 backdrop-blur pb-2 border-b">
        <Button variant="ghost" size="sm" onClick={() => setView("pipeline-reports")}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to list
        </Button>
        <div className="mt-2 flex items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">
            {editingVbtReportId ? `Edit Report ${reportNumber || "VBT"}` : "New Vacuum Box Testing Report"}
          </h1>
          <Badge variant="outline" className="border-emerald-500 text-emerald-700">
            Vacuum Box Testing
          </Badge>
        </div>
      </div>

      {/* ─── Step indicator — the exact Vessel UT markup:
              Report Details → Inspection Findings → Findings & Photos ─── */}
      <div className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 flex-wrap">
        {/* Clickable step indicator (client request): jump directly to any
            step — entered data stays in state. */}
        <ClickableSteps
          steps={[
            { num: 1, label: "Report Details" },
            { num: 2, label: "Inspection Findings" },
            { num: 3, label: "Findings & Photos" },
          ]}
          step={step}
          onSelect={setStep}
        />
        <span className="ml-auto text-xs text-muted-foreground">
          Step {step} of 3 — {step === 1 ? "Report Details" : step === 2 ? "Inspection Findings" : "Findings & Photos"}
        </span>
      </div>

      {step === 1 && renderStep1()}
      {step === 2 && renderStep2()}
      {step === 3 && renderStep3()}
    </div>
  );

  // ═══ STEP 1 — REPORT DETAILS ═══
  function renderStep1() {
    const selectedClient = clients.find((c) => c.id === clientId);
    return (
      <div className="space-y-4">
        {/* ─── LOGO BANNER — the same arrangement as the Vessel UT form:
                ArunTech logo fixed on the LEFT, the selected client's logo
                on the RIGHT (static name map → uploaded logoPath →
                placeholder, never another company's logo). ─── */}
        <div className="flex items-center justify-between">
          <div
            className="flex items-center justify-center border border-zinc-300 overflow-hidden bg-white"
            style={{ width: "140px", height: "70px" }}
          >
            <AuthImage
              src="/api/settings/service-logo"
              alt="Aruntech Logo"
              className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain"
            />
          </div>
          <div
            className="flex items-center justify-center border border-zinc-300 overflow-hidden bg-white"
            style={{ width: "140px", height: "70px" }}
          >
            {(() => {
              if (!selectedClient) {
                return (
                  <span className="text-[10px] text-zinc-500 text-center">
                    Select a client<br />to preview logo
                  </span>
                );
              }
              const mappedLogoFile = resolveClientLogo(selectedClient.name);
              if (mappedLogoFile) {
                return (
                  <AuthImage
                    src={`/api/client-logo/${mappedLogoFile}`}
                    alt={`${selectedClient.name} Logo`}
                    className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain"
                  />
                );
              } else if (selectedClient.logoPath) {
                return (
                  <AuthImage
                    src={`/api/clients/${selectedClient.id}/logo`}
                    alt={`${selectedClient.name} Logo`}
                    className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain"
                  />
                );
              } else {
                return (
                  <span className="text-[10px] text-zinc-500 text-center">
                    {selectedClient.name.slice(0, 24)}<br />Client Logo
                  </span>
                );
              }
            })()}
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
                placeholder="e.g. VBT/001 — type your own report number"
              />
            </div>
            <div className="space-y-2">
              <Label>Client *</Label>
              <Select value={clientId} onValueChange={onClientChange}>
                <SelectTrigger><SelectValue placeholder="Select client" /></SelectTrigger>
                <SelectContent>
                  {clients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Plant Location *</Label>
              <Select
                value={plantId}
                onValueChange={onPlantChange}
                disabled={!clientId}
              >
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
            <div className="space-y-2">
              <Label>Inspection Date</Label>
              <Input type="date" value={inspectionDate} onChange={(e) => setInspectionDate(e.target.value)} className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Inspector Name</Label>
              <Input value={inspectorName} onChange={(e) => setInspectorName(e.target.value)} placeholder="e.g. Akhil" className="text-sm" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Equipment / Tank Details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-2 sm:col-span-2">
              <Label>Equipment / Tank Description</Label>
              <SuggestInput field="equipmentDescription" value={form.tankName} onChange={(v) => updateForm({ tankName: v })} placeholder="e.g. PHOSPHORIC ACID STORAGE TANK" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Equipment Identification No.</Label>
              <SuggestInput field="identificationNo" value={form.tankNo} onChange={(v) => updateForm({ tankNo: v })} placeholder="e.g. FB-1921 A" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Unit Name</Label>
              <SuggestInput field="unitName" value={form.unit} onChange={(v) => updateForm({ unit: v })} placeholder="e.g. VPT" className="text-sm" />
            </div>
          </CardContent>
        </Card>

        {/* ─── PRIMARY INSPECTION PHOTOGRAPH — the same Step-1 slot and
                upload UI as the Vessel UT form (drag-and-drop, Replace /
                Remove). One photo, printed on the front page. ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Primary Inspection Photograph</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <VbtPrimaryPhotoUploader
              reportId={editingVbtReportId ?? null}
              photo={(photos.PRIMARY ?? [])[0] ?? null}
              onUpload={handlePrimaryFile}
              onRemove={async () => {
                const p = (photos.PRIMARY ?? [])[0];
                if (p) await removePhoto("PRIMARY", p.id);
              }}
              onCaption={(v) => {
                setPhotos((ps) => ({
                  ...ps,
                  PRIMARY: (ps.PRIMARY ?? []).map((x) => ({ ...x, caption: v })),
                }));
              }}
              onCaptionBlur={() => {
                const p = (photos.PRIMARY ?? [])[0];
                if (p) void saveCaption("PRIMARY", p.id, p.caption);
              }}
              queuedNote={!editingVbtReportId}
            />
          </CardContent>
        </Card>

        {/* ─── TANK BOTTOM PLATE DRAWING — Step 1, like the engineering
                drawings of the Vessel UT form: PNG / JPG / JPEG / WEBP /
                PDF, any number, each drawing printed on its own page
                (a PDF drawing is rasterized one output page per source
                page). Replace / Remove per drawing. ─── */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">Tank Bottom Plate Drawing</CardTitle>
              {/* Add Drawing — the Vessel UT header button: appends any
                  number of drawings (no fixed limit). */}
              <label className="cursor-pointer">
                <input type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf" multiple className="hidden"
                  onChange={(e) => { void handleFiles("DRAWING", e.target.files); e.target.value = ""; }} />
                <Button size="sm" asChild>
                  <span><Plus className="mr-1 h-4 w-4" /> Add Drawing</span>
                </Button>
              </label>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">PNG · JPG · JPEG · WEBP · PDF — up to 50 MB each (PDF). One PDF page per drawing.</p>
            {(photos.DRAWING ?? []).length > 0 ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {(photos.DRAWING ?? []).map((p, idx) => {
                  const isPdfFile = (p.fileName ?? "").toLowerCase().endsWith(".pdf");
                  return (
                    <div key={p.id} className="space-y-1.5">
                      <div className="relative overflow-hidden rounded border bg-zinc-50">
                        {isPdfFile ? (
                          // PDF drawings cannot preview inside an <img> —
                          // show the same PDF tile the Vessel UT form uses.
                          <div className="aspect-square w-full flex flex-col items-center justify-center text-muted-foreground">
                            <FileText className="h-10 w-10" />
                            <span className="text-xs mt-1">PDF Document</span>
                          </div>
                        ) : (
                          <AuthImage
                            src={`/api/vbt/${editingVbtReportId}/photos/${p.id}`}
                            alt={p.caption || `Drawing ${idx + 1}`}
                            className="aspect-square w-full object-contain"
                          />
                        )}
                        {/* Replace — swaps this one drawing in place
                            (position and caption kept). */}
                        <label
                          className="absolute top-2 left-2 cursor-pointer rounded-full bg-white/90 p-1 text-zinc-700 shadow-sm hover:bg-white"
                          title="Replace drawing"
                        >
                          <input type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf" className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = "";
                              if (f && editingVbtReportId) void uploadOne("DRAWING", f, editingVbtReportId, p.id);
                            }} />
                          <RefreshCw className="h-3 w-3" />
                        </label>
                        <button
                          onClick={() => void removePhoto("DRAWING", p.id)}
                          className="absolute top-2 right-2 rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                          title="Remove drawing"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                      <Input
                        type="text"
                        className="h-7 text-xs"
                        value={p.caption}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPhotos((ps) => ({
                            ...ps,
                            DRAWING: (ps.DRAWING ?? []).map((x) => x.id === p.id ? { ...x, caption: v } : x),
                          }));
                        }}
                        onBlur={() => void saveCaption("DRAWING", p.id, p.caption)}
                        placeholder={`Drawing ${idx + 1} — caption`}
                      />
                      <div className="text-[10px] text-muted-foreground truncate">{p.fileName}</div>
                    </div>
                  );
                })}
                <label className="cursor-pointer">
                  <input type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf" multiple className="hidden"
                    onChange={(e) => { void handleFiles("DRAWING", e.target.files); e.target.value = ""; }} />
                  <div className="border-2 border-dashed border-zinc-300 rounded-md aspect-square flex flex-col items-center justify-center text-muted-foreground hover:border-amber-400 hover:text-amber-700 transition-colors">
                    <Plus className="h-6 w-6" />
                    <span className="text-xs mt-1">Add more</span>
                  </div>
                </label>
              </div>
            ) : (
              <label className="cursor-pointer block">
                <input type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf" multiple className="hidden"
                  onChange={(e) => { void handleFiles("DRAWING", e.target.files); e.target.value = ""; }} />
                <div className="border-2 border-dashed border-zinc-300 rounded-md p-8 text-center transition-colors hover:border-amber-400 hover:bg-zinc-50">
                  <Upload className="mx-auto h-10 w-10 text-muted-foreground mb-3" />
                  <p className="text-sm font-medium text-zinc-700">
                    Drag and drop the drawings here, or add multiple drawings
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    or <span className="text-amber-700 underline">click to select files</span>
                  </p>
                </div>
              </label>
            )}
          </CardContent>
        </Card>

        {/* Step 1 navigation (after header + photo + drawings) — the Vessel
            UT bar: Save Draft + Proceed to Next */}
        <div className="flex flex-wrap items-center gap-2 sticky bottom-0 z-40 bg-background/95 backdrop-blur border-t pt-2 mt-2">
          <Button variant="ghost" onClick={() => void saveHeader()} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save Draft
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
          {error && <span className="text-sm text-red-600">{error}</span>}
        </div>
      </div>
    );
  }

  // ═══ STEP 2 — INSPECTION CONTENT ═══
  function renderStep2() {
    // Part 4 — permanently fixed units for the measurement fields.
    const VBT_TECH_UNIT = {
      tankDiameter: "m",
      tankHeight: "m",
      capacity: "m³",
      bottomPlateThickness: "mm",
      totalLengthOfWeldsFlat: "m",
      totalLengthOfWeldsCorner: "m",
    } as const;
    const techLabels: Array<[string, keyof VbtFormState["technical"]]> = [
      ["Item", "item"],
      ["Tank No", "tankNo"],
      ["Tank Description", "tankDescription"],
      ["Tank Diameter", "tankDiameter"],
      ["Tank Height", "tankHeight"],
      ["Capacity", "capacity"],
      ["Material", "material"],
      ["Bottom Plate Thickness", "bottomPlateThickness"],
      ["No. of Annular Plates", "noOfAnnularPlates"],
      ["No. of Sketch Plates", "noOfSketchPlates"],
      ["No. of Welds for Flat Test", "noOfWeldsForFlatTest"],
      ["Total Length of Welds-Flat", "totalLengthOfWeldsFlat"],
      ["Total Length of Welds-Corner", "totalLengthOfWeldsCorner"],
    ];
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Test Parameters</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <VbtTableSaveBar label="Test Parameters" busy={savingTable === "Test Parameters"} onSave={() => saveTableNow("Test Parameters")} />
            {/* Test Locations — joint/weld rows (grouped in the PDF exactly
                like the reference: contiguous rows sharing a location print
                as one grouped row). */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-semibold">Test Locations — Type of Joint / Type of Weld</Label>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => updateForm({
                    jointWeldRows: [...form.jointWeldRows, { id: newVbtRowId(), location: "", joint: "", weld: "" } as VbtJointWeldRow],
                  })}
                >
                  <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Row
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-sm">
                  <thead>
                    <tr className="bg-muted/40">
                      <th className="border px-2 py-1.5 text-left font-semibold">Test Location</th>
                      <th className="border px-2 py-1.5 text-left font-semibold">Type of Joint</th>
                      <th className="border px-2 py-1.5 text-left font-semibold">Type of Weld</th>
                      <th className="border px-2 py-1.5 w-10"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.jointWeldRows.map((row) => (
                      <tr key={row.id}>
                        <td className="border px-2 py-1">
                          <VbtSelect
                            value={row.location}
                            options={VBT_LOCATION_OPTIONS}
                            placeholder="Select location"
                            onChange={(v) => updateForm({
                              jointWeldRows: form.jointWeldRows.map((r) => r.id === row.id ? { ...r, location: v } : r),
                            })}
                          />
                        </td>
                        <td className="border px-2 py-1">
                          <VbtSelect
                            value={row.joint}
                            options={VBT_JOINT_OPTIONS}
                            placeholder="Select joint"
                            onChange={(v) => updateForm({
                              jointWeldRows: form.jointWeldRows.map((r) => r.id === row.id ? { ...r, joint: v } : r),
                            })}
                          />
                        </td>
                        <td className="border px-2 py-1">
                          <VbtSelect
                            value={row.weld}
                            options={VBT_WELD_OPTIONS}
                            placeholder="Select weld"
                            onChange={(v) => updateForm({
                              jointWeldRows: form.jointWeldRows.map((r) => r.id === row.id ? { ...r, weld: v } : r),
                            })}
                          />
                        </td>
                        <td className="border px-2 py-1 text-center">
                          <button
                            onClick={() => updateForm({ jointWeldRows: form.jointWeldRows.filter((r) => r.id !== row.id) })}
                            className="rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                            title="Remove row"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {form.jointWeldRows.length === 0 && (
                      <tr><td colSpan={4} className="border px-2 py-3 text-center text-xs text-muted-foreground">No test-location rows yet — add one row per joint/weld combination.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Fixed parameter rows — same labels and order as the
                reference's Test Parameters table. */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Type of Vacuum Box Used</Label>
                <VbtSelect value={form.typeOfVacuumBoxUsed} options={VBT_VACUUM_BOX_TYPE_OPTIONS} placeholder="e.g. Flat Type" onChange={(v) => updateForm({ typeOfVacuumBoxUsed: v })} />
              </div>
              <div className="space-y-1.5">
                <Label>Test Pressure</Label>
                <Input value={form.testPressure} onChange={(e) => updateForm({ testPressure: e.target.value })} placeholder='e.g. 15" Mercury Column' className="text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label>Test Medium</Label>
                <VbtSelect value={form.testMedium} options={VBT_TEST_MEDIUM_OPTIONS} placeholder="e.g. Detergent Liquid" onChange={(v) => updateForm({ testMedium: v })} />
              </div>
              <div className="space-y-1.5">
                <Label>Test Surface Temperature (ºC)</Label>
                <VbtUnitInput unit="ºC" value={form.testSurfaceTemperature} onChange={(v) => updateForm({ testSurfaceTemperature: v })} placeholder="e.g. 21" />
              </div>
              <div className="space-y-1.5">
                <Label>Duration of Test (Minutes)</Label>
                <VbtUnitInput unit="Minutes" value={form.durationOfTest} onChange={(v) => updateForm({ durationOfTest: v })} placeholder="e.g. 30" />
              </div>
              <div className="space-y-1.5">
                <Label>Vacuum Box - Flat — Sl.No.</Label>
                <Input value={form.vacuumBoxFlatSerial} onChange={(e) => updateForm({ vacuumBoxFlatSerial: e.target.value })} placeholder="Serial number" className="text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label>Vacuum Box – Flat, Calibration Due</Label>
                <VbtDateField value={form.vacuumBoxFlatCalDue} onChange={(v) => updateForm({ vacuumBoxFlatCalDue: v })} />
              </div>
              <div className="space-y-1.5">
                <Label>Vacuum Box - Corner — Sl.No.</Label>
                <Input value={form.vacuumBoxCornerSerial} onChange={(e) => updateForm({ vacuumBoxCornerSerial: e.target.value })} placeholder="Serial number" className="text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label>Vacuum Box – Corner, Calibration Due</Label>
                <VbtDateField value={form.vacuumBoxCornerCalDue} onChange={(v) => updateForm({ vacuumBoxCornerCalDue: v })} />
              </div>
              <div className="space-y-1.5">
                <Label>Pressure Gauge Serial No.</Label>
                <Input value={form.pressureGaugeSerialNo} onChange={(e) => updateForm({ pressureGaugeSerialNo: e.target.value })} placeholder="e.g. 700215" className="text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label>Pressure Gauge Calibration Due.</Label>
                <VbtDateField value={form.pressureGaugeCalDue} onChange={(v) => updateForm({ pressureGaugeCalDue: v })} />
              </div>
              <div className="space-y-1.5">
                <Label>Acceptance Criteria</Label>
                <VbtSelect value={form.acceptanceCriteria} options={VBT_ACCEPTANCE_OPTIONS} placeholder="e.g. No Bubbles accepted" onChange={(v) => updateForm({ acceptanceCriteria: v })} />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ─── 2. Results and Conclusions — editable rich text; prints right
                after the Test Parameters table, as in the reference flow. ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">2. Results and Conclusions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <VbtTableSaveBar label="Results and Conclusions" busy={savingTable === "Results and Conclusions"} onSave={() => saveTableNow("Results and Conclusions")} />
            <RichTextArea
              rows={5}
              value={form.results}
              onChange={(v) => updateForm({ results: v })}
              defaultJustify
              placeholder="Describe the vacuum box test outcome — full coverage, leak observations, acceptance per the applicable code…"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">3. Observations</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <VbtTableSaveBar label="Observations" busy={savingTable === "Observations"} onSave={() => saveTableNow("Observations")} />
            <RichTextArea
              rows={4}
              value={form.observations}
              onChange={(v) => updateForm({ observations: v })}
              defaultJustify
              placeholder="Observations made during the vacuum box test…"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">4. Tank Technical Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <VbtTableSaveBar label="Tank Technical Details" busy={savingTable === "Tank Technical Details"} onSave={() => saveTableNow("Tank Technical Details")} />
          </CardContent>
          <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {techLabels.map(([label, key]) => {
              // Fixed units (Part 4) — permanently displayed, numeric-only
              // typing; every other field keeps its plain input.
              const unit = VBT_TECH_UNIT[key as keyof typeof VBT_TECH_UNIT];
              return (
                <div key={key} className="space-y-1.5">
                  <Label>{label}</Label>
                  {unit ? (
                    <VbtUnitInput
                      unit={unit}
                      value={form.technical[key]}
                      onChange={(v) => updateForm({ technical: { ...form.technical, [key]: v } })}
                    />
                  ) : (
                    <Input
                      value={form.technical[key]}
                      onChange={(e) => updateForm({ technical: { ...form.technical, [key]: e.target.value } })}
                      placeholder=""
                      className="text-sm"
                    />
                  )}
                </div>
              );
            })}
            <div className="space-y-1.5">
              <Label>Type of Construction</Label>
              {/* Exactly two choices: "Above Ground Vertical Type" (the only
                  predefined option) and "Custom" — picking Custom opens a
                  text input immediately; the typed value is stored as-is and
                  prints verbatim in the review screen and PDF. */}
              <VbtSelect
                value={form.technical.typeOfConstruction}
                options={VBT_TYPE_OF_CONSTRUCTION_OPTIONS}
                customLabel="Custom"
                placeholder="e.g. Above Ground Vertical Type"
                onChange={(v) => updateForm({ technical: { ...form.technical, typeOfConstruction: v } })}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">5. Reference Standards</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <VbtTableSaveBar label="Reference Standards" busy={savingTable === "Reference Standards"} onSave={() => saveTableNow("Reference Standards")} />
            <p className="text-xs text-muted-foreground">The following documents shall be referred to in conjunction with this procedure:</p>
            {form.standards.map((s) => (
              <div key={s.id} className="flex items-start gap-2">
                <Input
                  value={s.code}
                  onChange={(e) => updateForm({ standardsTouched: true, standards: form.standards.map((x) => x.id === s.id ? { ...x, code: e.target.value } : x) })}
                  placeholder="Standard (e.g. ASME V)"
                  className="h-8 w-40 text-sm"
                />
                <Input
                  value={s.description}
                  onChange={(e) => updateForm({ standardsTouched: true, standards: form.standards.map((x) => x.id === s.id ? { ...x, description: e.target.value } : x) })}
                  placeholder="Description"
                  className="h-8 flex-1 text-sm"
                />
                <button
                  onClick={() => updateForm({ standardsTouched: true, standards: form.standards.filter((x) => x.id !== s.id) })}
                  className="mt-0.5 rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                  title="Remove standard"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
            <Button size="sm" variant="outline" onClick={() => updateForm({ standardsTouched: true, standards: [...form.standards, { id: newVbtRowId(), code: "", description: "" }] })}>
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Standard
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">6. List of Inspection Activities</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <VbtTableSaveBar label="Inspection Activities" busy={savingTable === "Inspection Activities"} onSave={() => saveTableNow("Inspection Activities")} />
            <p className="text-xs text-muted-foreground">The Inspection details are given below</p>
            {form.activities.map((a) => (
              <div key={a.id} className="flex items-center gap-2">
                <span className="text-sm">•</span>
                <Input
                  value={a.label}
                  onChange={(e) => updateForm({ activitiesTouched: true, activities: form.activities.map((x) => x.id === a.id ? { ...x, label: e.target.value } : x) })}
                  placeholder="Activity"
                  className="h-8 flex-1 text-sm"
                />
                <button
                  onClick={() => updateForm({ activitiesTouched: true, activities: form.activities.filter((x) => x.id !== a.id) })}
                  className="rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                  title="Remove activity"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
            <Button size="sm" variant="outline" onClick={() => updateForm({ activitiesTouched: true, activities: [...form.activities, { id: newVbtRowId(), label: "" }] })}>
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Activity
            </Button>
          </CardContent>
        </Card>

        {/* Step 2 navigation — the Vessel UT bar */}
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => setStep(1)}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Previous
          </Button>
          <Button variant="ghost" onClick={() => void saveHeader()} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save Draft
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // ═══ STEP 3 — FINDINGS & PHOTOS ═══
  function renderStep3() {
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">7. Vacuum Box Test Photographs</CardTitle>
              {/* Add Photograph — the Vessel UT header button: appends any
                  number of photographs to the pool (no fixed limit). */}
              <label className="cursor-pointer">
                <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple className="hidden"
                  onChange={(e) => { void handleFiles("INSPECTION", e.target.files); e.target.value = ""; }} />
                <Button size="sm" asChild>
                  <span><Upload className="mr-2 h-4 w-4" /> Add Photograph</span>
                </Button>
              </label>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">JPEG, PNG, WebP, GIF — max 10 MB each. Any number of photographs; printed in a 2×3 grid (continuation pages added automatically), aspect ratio preserved.</p>
            {(photos.INSPECTION ?? []).length > 0 ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {(photos.INSPECTION ?? []).map((p) => (
                  <div key={p.id} className="rounded-md border">
                    <div className="relative aspect-video bg-zinc-100">
                      <AuthImage
                        src={`/api/vbt/${editingVbtReportId}/photos/${p.id}`}
                        alt={p.caption || p.fileName}
                        className="h-full w-full object-cover"
                      />
                      {/* Replace — swaps this one photograph in place
                          (position and caption kept, others untouched). */}
                      <label
                        className="absolute top-1 left-1 cursor-pointer rounded-full bg-white/90 p-1 text-zinc-700 shadow-sm hover:bg-white"
                        title="Replace photo"
                      >
                        <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f && editingVbtReportId) void uploadOne("INSPECTION", f, editingVbtReportId, p.id);
                          }} />
                        <RefreshCw className="h-3 w-3" />
                      </label>
                      <button
                        onClick={() => void removePhoto("INSPECTION", p.id)}
                        className="absolute top-1 right-1 rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                        title="Remove photo"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="p-2">
                      <Input
                        type="text"
                        className="h-7 text-xs"
                        value={p.caption}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPhotos((ps) => ({
                            ...ps,
                            INSPECTION: (ps.INSPECTION ?? []).map((x) => x.id === p.id ? { ...x, caption: v } : x),
                          }));
                        }}
                        onBlur={() => void saveCaption("INSPECTION", p.id, p.caption)}
                        placeholder="Caption (optional — not printed)"
                      />
                      <div className="mt-1 text-[10px] text-muted-foreground truncate">{p.fileName}</div>
                    </div>
                  </div>
                ))}
                <label className="cursor-pointer">
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple className="hidden"
                    onChange={(e) => { void handleFiles("INSPECTION", e.target.files); e.target.value = ""; }} />
                  <div className="border-2 border-dashed border-zinc-300 rounded-md aspect-video flex flex-col items-center justify-center text-muted-foreground hover:border-amber-400 hover:text-amber-700 transition-colors">
                    <Plus className="h-6 w-6" />
                    <span className="text-xs mt-1">Add more</span>
                  </div>
                </label>
              </div>
            ) : (
              <label className="cursor-pointer block">
                <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple className="hidden"
                  onChange={(e) => { void handleFiles("INSPECTION", e.target.files); e.target.value = ""; }} />
                <div className="border-2 border-dashed border-zinc-300 rounded-md p-8 text-center transition-colors hover:border-amber-400 hover:bg-zinc-50">
                  <Upload className="mx-auto h-10 w-10 text-muted-foreground mb-3" />
                  <p className="text-sm font-medium text-zinc-700">Drag and drop the photographs here</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    or <span className="text-amber-700 underline">click to select files</span>
                  </p>
                </div>
              </label>
            )}
          </CardContent>
        </Card>

        {/* ─── CERTIFICATES — separate sections, Vessel arrangement ───
                Each certificate type has its own card, its own heading and
                its own independent upload area; types are never mixed.
                Each section allows multiple certificates (Add more /
                Replace / Remove per certificate). Legacy reports that
                uploaded to the single CERTIFICATE pool still show those
                scans under Calibration Certificates. The PDF prints the
                same three sections under "10. Certification" (two
                certificates per page, Vessel slot layout). */}
        {([
          { title: "8. Calibration Certificates", uploadCat: "CERT_CALIBRATION", items: [...(photos.CERT_CALIBRATION ?? []), ...(photos.CERTIFICATE ?? [])] },
          { title: "9. Inspection Certificates", uploadCat: "CERT_INSPECTION", items: photos.CERT_INSPECTION ?? [] },
          { title: "10. Equipment / Instrument Certificates", uploadCat: "CERT_EQUIPMENT", items: photos.CERT_EQUIPMENT ?? [] },
        ]).map((card) => (
          <Card key={card.uploadCat}>
            <CardHeader>
              <CardTitle className="text-base">{card.title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {card.items.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {card.items.map((p) => (
                    <div key={p.id} className="rounded-md border">
                      {/* Compact centred preview — the scan scales down to
                          fit, so a landscape or portrait certificate never
                          leaves huge blank bands around it. */}
                      <div className="relative flex h-56 w-full items-center justify-center bg-zinc-100 p-2">
                        <AuthImage
                          src={`/api/vbt/${editingVbtReportId}/photos/${p.id}`}
                          alt={p.fileName}
                          className="max-h-full max-w-full object-contain"
                        />
                        <div className="absolute top-1 right-1 flex flex-col gap-1">
                          <label className="cursor-pointer">
                            <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f && editingVbtReportId) void uploadOne(p.category, f, editingVbtReportId, p.id);
                                e.target.value = "";
                              }} />
                            <span
                              className="flex rounded-full bg-zinc-700 p-1 text-white hover:bg-zinc-800"
                              title="Replace certificate"
                            >
                              <RefreshCw className="h-3 w-3" />
                            </span>
                          </label>
                          <button
                            onClick={() => void removePhoto(p.category, p.id)}
                            className="rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                            title="Remove certificate"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                      <div className="p-2 space-y-1">
                        <Input
                          type="text"
                          className="h-7 text-xs"
                          value={p.caption}
                          onChange={(e) => {
                            const v = e.target.value;
                            setPhotos((ps) => ({
                              ...ps,
                              [p.category]: (ps[p.category] ?? []).map((x) => x.id === p.id ? { ...x, caption: v } : x),
                            }));
                          }}
                          onBlur={() => void saveCaption(p.category, p.id, p.caption)}
                          placeholder="Caption (optional — printed with the certificate heading)"
                        />
                        <div className="text-[10px] text-muted-foreground truncate">{p.fileName}</div>
                      </div>
                    </div>
                  ))}
                  <label className="cursor-pointer">
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple className="hidden"
                      onChange={(e) => { void handleFiles(card.uploadCat, e.target.files); e.target.value = ""; }} />
                    <div className="border-2 border-dashed border-zinc-300 rounded-md aspect-video flex flex-col items-center justify-center text-muted-foreground hover:border-amber-400 hover:text-amber-700 transition-colors">
                      <Plus className="h-6 w-6" />
                      <span className="text-xs mt-1">Add more</span>
                    </div>
                  </label>
                </div>
              ) : (
                <label className="cursor-pointer block">
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple className="hidden"
                    onChange={(e) => { void handleFiles(card.uploadCat, e.target.files); e.target.value = ""; }} />
                  <div className="border-2 border-dashed border-zinc-300 rounded-md p-8 text-center transition-colors hover:border-amber-400 hover:bg-zinc-50">
                    <Upload className="mx-auto h-10 w-10 text-muted-foreground mb-3" />
                    <p className="text-sm font-medium text-zinc-700">Drag and drop the certificate scans here</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      or <span className="text-amber-700 underline">click to select files</span>
                    </p>
                  </div>
                </label>
              )}
            </CardContent>
          </Card>
        ))}

        {/* ─── SIGN-OFF — collected in Step 3 like the Vessel UT form;
                Prepared By / Reviewed By / Approved By print in the
                standard three-box sign-off block on the front page, with
                each signatory's uploaded signature scan (if any) inside
                their box. ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sign-Off (front page)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {([
                { key: "signPrepared" as const, label: "Prepared By", cat: "SIGN_PREPARED" },
                { key: "signReviewed" as const, label: "Reviewed By", cat: "SIGN_REVIEWED" },
                { key: "signApproved" as const, label: "Approved By", cat: "SIGN_APPROVED" },
              ]).map((s) => {
                const sig = form[s.key];
                const sigPhoto = (photos[s.cat] ?? [])[0];
                return (
                  <div key={s.key} className="space-y-2 rounded-md border p-3">
                    <div className="flex items-center justify-between">
                      <Label className="text-sm font-semibold">{s.label}</Label>
                      <label className="cursor-pointer">
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          onChange={(e) => { void handleFiles(s.cat, e.target.files); e.target.value = ""; }}
                        />
                        <Button size="sm" variant="outline" asChild>
                          <span><PenTool className="mr-1.5 h-3.5 w-3.5" />{sigPhoto ? "Replace" : "Upload"} Signature</span>
                        </Button>
                      </label>
                    </div>
                    {sigPhoto && (
                      <div className="flex items-center gap-2">
                        <div className="relative h-10 w-32 rounded border bg-zinc-50">
                          <AuthImage
                            src={`/api/vbt/${editingVbtReportId}/photos/${sigPhoto.id}`}
                            alt="Signature"
                            className="h-full w-full object-contain"
                          />
                        </div>
                        <button
                          onClick={() => void removePhoto(s.cat, sigPhoto.id)}
                          className="rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                          title="Remove signature"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <Label className="text-xs">Name</Label>
                      <Input
                        value={sig.name}
                        onChange={(e) => updateForm({ [s.key]: { ...sig, name: e.target.value } } as Partial<VbtFormState>)}
                        placeholder="e.g. Akhil"
                        className="text-sm"
                      />
                      <Label className="text-xs">Designation</Label>
                      <Input
                        value={sig.designation}
                        onChange={(e) => updateForm({ [s.key]: { ...sig, designation: e.target.value } } as Partial<VbtFormState>)}
                        placeholder="e.g. NDT Technician"
                        className="text-sm"
                      />
                      <Label className="text-xs">Date</Label>
                      {s.key === "signApproved" ? (
                        // Approved By — this date is stamped automatically
                        // when an admin approves the report; no manual
                        // input or calendar picker is offered here.
                        <div className="flex h-9 w-full items-center rounded-md border bg-zinc-50 px-3 text-sm text-zinc-600">
                          {approvedAt
                            ? new Date(approvedAt).toLocaleDateString("en-GB")
                            : <span className="text-zinc-400">Auto-filled on admin approval</span>}
                        </div>
                      ) : (
                        // Prepared By / Reviewed By — calendar picker only:
                        // manual date typing is not allowed (the same
                        // FieldDate behaviour as the calibration-due fields).
                        <VbtDateField
                          value={sig.date}
                          onChange={(v) => updateForm({ [s.key]: { ...sig, date: v } } as Partial<VbtFormState>)}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Step 3 navigation — the Vessel UT bar */}
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => setStep(2)}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Previous
          </Button>
          <Button variant="ghost" onClick={() => void saveHeader()} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save Draft
          </Button>
          <Button
            onClick={() => {
              void saveHeader().then(() => {
                if (editingVbtReportId) openVbtReport(editingVbtReportId);
              });
            }}
            disabled={saving || !editingVbtReportId}
          >
            Review Report <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }
}
