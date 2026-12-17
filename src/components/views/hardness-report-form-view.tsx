"use client";

// ─── Hardness Testing — report editor ───
// NINTH main module (alongside Piping / Vessel / Tank / Metro / VBT /
// ECT / RFET). Independent view + API; the other modules are not touched.
// Navigation follows the Vessel report: the same orange circular step
// indicator, FOUR grouped steps (Report Details · Item & Instrument →
// Method Images & Inspection Summary → Purpose, Calibration & Personnel →
// Calibration Certificate) and the Previous Page / Save / Save & Next
// button row. The nine reference sections stay in order, still with no
// front page and no table of contents.
//   Step 1 — Report Details · 1. Item Description Details (unlimited rows,
//            Add Row (+) ABOVE the table) · 2. Instrument Used
//            (Make & Model is a plain typed input)
//   Step 2 — 3. Hardness Testing Method Images (USER uploads only — the
//            Vessel photograph component) · 4. Inspection Summary
//            (Add Joint / Add Reading, per-joint automatic averages)
//   Step 3 — 5. Purpose (empty rich-text area with the full toolbar)
//            · 6. Calibration Standard · 7. Reference Documents
//            · 8. Personnel (blank rows, add/remove, auto Sl.No.)
//   Step 4 — 9. Hardness Tester Calibration Certificate (multiple uploads,
//            Vessel presentation) → Review Report
// The Inspection Summary Average row is ALWAYS computed from the joint's
// valid readings and can never be typed over. Nothing is prefilled: item
// rows, readings and personnel start blank; method photographs and
// certificates are always user uploads.
import { ClickableSteps } from "@/components/step-indicator";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Save,
  Loader2,
  Plus,
  Trash2,
  Undo2,
  Upload,
  RefreshCw,
  FileCheck2,
  Camera,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAutosave, readAutosaveBackup } from "@/hooks/use-autosave";
import { AutosaveStatus } from "@/components/autosave-status";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { AuthImage } from "@/components/auth-image";
import { RichTextArea } from "@/components/rich-text";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  defaultHardnessFormState,
  normalizeHardnessFormState,
  newHardnessRowId,
  blankItemRow,
  blankReadingRow,
  hardnessColumnAverage,
  HARDNESS_CUSTOM_SENTINEL,
  HARDNESS_INSTRUMENT_TYPE_OPTIONS,
  HARDNESS_UNIT_OPTIONS,
  HARDNESS_SL_NO_EXAMPLE,
  HARDNESS_REFERENCE_DOCUMENTS,
  HARDNESS_MEASUREMENT_COLUMNS,
  HARDNESS_RESULT_OPTIONS,
  type HardnessFormState,
  type HardnessMeasurementKey,
  type HardnessResultGroup,
  type HardnessPersonnelRow,
  type HardnessItemDetails,
  type HardnessReferenceDocument,
} from "@/lib/hardness-form";

interface HardnessPhotoRow {
  id: string;
  fileName: string;
  category: string;
  caption: string;
  fileSize?: number;
}

interface HardnessReportRecord {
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
  approvedAt?: string | null;
  approvedByName?: string | null;
  client?: { id: string; name: string };
  plant?: { id: string; name: string; location: string | null } | null;
  photos?: HardnessPhotoRow[];
}

// Same client shape the other forms use: each client embeds its plants —
// the source of the "Plant Location" dropdown (the same client master as
// Piping / Vessel / Tank / VBT / ECT).
interface ClientOption {
  id: string;
  name: string;
  logoPath?: string | null;
  // Metro-category scope flag from the client master: true → Metro-module
  // client, excluded from the Hardness Testing selection list.
  metro?: boolean;
  plants: Array<{ id: string; name: string; location: string | null }>;
}

// ─── Navigation — maximum FOUR steps, grouped like Vessel ───
const HARDNESS_STEPS = [
  "Report Details, Item & Instrument",
  "Method Images & Inspection Summary",
  "Purpose, Calibration & Personnel",
  "Calibration Certificate",
];

// ─── Select whose Custom option opens a text input ───
// Used only for the fields the reference document specifies as selectable
// (Type of Instrument, hardness unit). Instrument Make & Model is a plain
// typed input and never touches this component.
function HardnessCustomSelect({ value, customValue, options, onValue, onCustomValue, placeholder }: {
  value: string;
  customValue: string;
  options: readonly string[];
  onValue: (v: string) => void;
  onCustomValue: (v: string) => void;
  placeholder: string;
}) {
  const isCustom = value === HARDNESS_CUSTOM_SENTINEL;
  return (
    <div className="space-y-1.5">
      <Select
        value={isCustom ? HARDNESS_CUSTOM_SENTINEL : value}
        onValueChange={(v) => onValue(v)}
      >
        <SelectTrigger><SelectValue placeholder={placeholder} /></SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o} value={o}>{o}</SelectItem>
          ))}
          <SelectItem value={HARDNESS_CUSTOM_SENTINEL}>Custom</SelectItem>
        </SelectContent>
      </Select>
      {isCustom && (
        <Input
          value={customValue}
          onChange={(e) => onCustomValue(e.target.value)}
          placeholder="Type the exact value"
          className="h-8 text-sm"
        />
      )}
    </div>
  );
}

// ─── Image pool section — EXACTLY the Vessel photograph component ───
// Drag-and-drop zone, upload button, preview grid, per-image caption
// (persisted on blur), Replace and Remove per image — the same accepted
// file types and the 10 MB limit. Used for BOTH the Hardness Testing Method
// Images (category METHOD) and the Calibration Certificates (category
// CERTIFICATE); `labelFn` supplies the automatic figure / certificate
// number shown above each image (matching the PDF).
function HardnessImagePoolSection({ title, description, itemNoun, photos, reportId, onFiles, onRemove, onReplace, onCaption, figureWord }: {
  title: string;
  description: string;
  itemNoun: string;
  photos: HardnessPhotoRow[];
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

      {/* Drag-and-drop zone — same behaviour and copy as the Vessel pool */}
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

      {/* Previews — same grid, caption editing, Replace + Remove as Vessel */}
      {photos.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {photos.map((photo, idx) => (
            <div key={photo.id} className="border rounded-md overflow-hidden">
              <div className="relative aspect-video bg-zinc-100">
                <AuthImage
                  src={reportId ? `/api/hardness/${reportId}/photos/${photo.id}` : ""}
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
                {/* Automatic number + caption — the PDF shows the same
                    "Figure N / Certificate N" heading above the image and
                    the caption beneath it, never the filename. */}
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

// Caption persistence — PATCHed immediately on blur (the photo record owns
// the caption; the PDF reads the same field).
async function persistCaption(reportId: string | null, photoId: string, caption: string) {
  if (!reportId) return;
  try {
    await apiFetch(`/api/hardness/${reportId}/photos/${photoId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caption }),
    });
  } catch {
    // Silent — the caption stays editable locally and is retried on the
    // next blur (same behaviour as the Vessel caption inputs).
  }
}

export function HardnessReportFormView() {
  const { selectedHardnessReportId, openHardnessReport, setView, goToMyDashboard, refresh, user } = useAppStore();
  // Normal users get an auto-generated report number; admins may type one.
  const isAdminUser = user?.dashboardRole === "ADMIN";
  // editingHardnessReportId = null means a brand-new report; it is set right
  // after the first save so later saves become updates.
  const { editingHardnessReportId: editingHardnessId, setEditingHardnessReportId } = useAppStore();
  const [report, setReport] = useState<HardnessReportRecord | null>(null);
  const [form, setForm] = useState<HardnessFormState>(defaultHardnessFormState());
  const [photos, setPhotos] = useState<Record<string, HardnessPhotoRow[]>>({
    METHOD: [],
    CERTIFICATE: [],
    SIGN_PREPARED: [],
    SIGN_REVIEWED: [],
    SIGN_APPROVED: [],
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
  const [showRestoreStandards, setShowRestoreStandards] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [clients, setClients] = useState<ClientOption[]>([]);
  const pendingUploads = useRef<Array<{ category: string; file: File }>>([]);

  const updateForm = useCallback((patch: Partial<HardnessFormState>) => {
    setForm((f) => ({ ...f, ...patch }));
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch<{ items: ClientOption[] }>("/api/clients");
        setClients(res.items ?? []);
        // NO automatic client selection: a new report starts with the
        // "Select Client" placeholder — the user picks the client and only
        // that client's plants load (same behaviour as the other modules).
      } catch { /* dropdown stays empty */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hardness Testing uses the normal client master only (the same records
  // the Piping / Vessel / Tank dropdowns offer): Metro-specific clients are
  // excluded from the selection list. A client already saved on an existing
  // report stays visible so reopening preserves the stored selection, and
  // the plant list always comes from that client's own master locations.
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
    // Switching clients resets the previous plant selection.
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
    if (!editingHardnessId) return;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const r = await apiFetch<HardnessReportRecord>(`/api/hardness/${editingHardnessId}`);
        setReport(r);
        setReportNumber(r.reportNumber);
        setClientId(r.clientId);
        setPlantId(r.plantId ?? "");
        setLocation(r.location ?? "");
        setInspectionDate((r.inspectionDate ?? "").slice(0, 10));
        setInspectorName(r.inspectorName ?? "");
        setApprovedAt(r.approvedAt ?? null);
        const loadedForm = normalizeHardnessFormState(r.formState ? JSON.parse(r.formState) : {});
        setForm(loadedForm);
        setReportStatus(r.status ?? null);
        const serverSnap = JSON.stringify({ form: loadedForm, reportNumber: r.reportNumber, location: r.location ?? "", inspectionDate: (r.inspectionDate ?? "").slice(0, 10), inspectorName: r.inspectorName ?? "" });
        autosave.setBaseline(serverSnap);
        const backup = readAutosaveBackup(`aruntech:autosave:hardness:${r.id}`);
        if (backup && backup.ts > Date.parse((r as { updatedAt?: string }).updatedAt ?? "") && backup.snapshot !== serverSnap) {
          try {
            const parsed = JSON.parse(backup.snapshot) as { form?: unknown; reportNumber?: string; location?: string; inspectionDate?: string; inspectorName?: string };
            if (parsed.reportNumber !== undefined) setReportNumber(parsed.reportNumber);
            if (parsed.location !== undefined) setLocation(parsed.location);
            if (parsed.inspectionDate !== undefined) setInspectionDate(parsed.inspectionDate.slice(0, 10));
            if (parsed.inspectorName !== undefined) setInspectorName(parsed.inspectorName);
            setForm(normalizeHardnessFormState((parsed.form ?? {}) as Parameters<typeof normalizeHardnessFormState>[0]));
            toast.success(`Recovered unsaved changes from ${new Date(backup.ts).toLocaleTimeString()} — saved automatically.`);
          } catch { /* corrupted backup — ignore */ }
        }
        const pools: Record<string, HardnessPhotoRow[]> = {
          METHOD: [], CERTIFICATE: [], SIGN_PREPARED: [], SIGN_REVIEWED: [], SIGN_APPROVED: [],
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
  }, [editingHardnessId]);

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
      let id = editingHardnessId;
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
        const created = await apiFetch<HardnessReportRecord>("/api/hardness", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        id = created.id;
        // Show the (possibly auto-generated) report number in the read-only field.
        setReportNumber(created.reportNumber);
        setEditingHardnessReportId(id);
        if (!quiet) toast.success("Hardness Testing report created");
      } else {
        await apiFetch(`/api/hardness/${id}`, {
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
      Boolean(editingHardnessId) &&
      (!reportStatus || AUTOSAVE_EDITABLE.includes(reportStatus)) &&
      Boolean(reportNumber.trim()) && Boolean(clientId) && Boolean(plantId),
    snapshot: autosaveSnapshot,
    save: () => saveHeader({ silent: true }).then((savedId) => Boolean(savedId)),
    storageKey: editingHardnessId ? `aruntech:autosave:hardness:${editingHardnessId}` : null,
    debounceMs: 1200,
  });

  // ── per-table save: persist the current form without navigating ──
  const [savingTable, setSavingTable] = useState<string | null>(null);
  async function saveTableNow(label: string) {
    setSavingTable(label);
    try {
      const id = editingHardnessId ?? (await saveHeader());
      if (!id) return;
      await apiFetch(`/api/hardness/${id}`, {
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
      const res = await fetch(`/api/hardness/${reportId}/photos`, {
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
      await apiFetch(`/api/hardness/${editingHardnessId}/photos/${photoId}`, { method: "DELETE" });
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
      if (editingHardnessId) {
        void uploadOne(category, f, editingHardnessId);
      } else {
        pendingUploads.current.push({ category, file: f });
      }
    }
    if (!editingHardnessId) {
      toast.info(`${Array.from(files).length} image(s) kept — fill Report Number, Client and Plant Location, then Save to store them.`);
    }
  }

  // ── wizard navigation ──
  async function proceedToNext() {
    const id = await saveHeader();
    if (!id) return;
    setStep((s) => Math.min(s + 1, HARDNESS_STEPS.length));
  }

  async function backToPrevious() {
    setStep((s) => Math.max(s - 1, 1));
  }

  function openReview() {
    if (report) openHardnessReport(report.id);
    else if (editingHardnessId) openHardnessReport(editingHardnessId);
  }

  // ── Section 1 item rows ──
  function addItemRow() {
    setForm((f) => ({ ...f, items: [...f.items, blankItemRow()] }));
  }
  function patchItemRow(idx: number, patch: Partial<HardnessItemDetails>) {
    setForm((f) => ({
      ...f,
      items: f.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)),
    }));
  }
  function removeItemRow(idx: number) {
    setForm((f) => {
      if (f.items.length <= 1) return f;
      return { ...f, items: f.items.filter((_, i) => i !== idx) };
    });
  }

  // ── Section 4 result groups ──
  function addResultGroup() {
    setForm((f) => {
      const next = [...f.resultGroups, {
        id: newHardnessRowId(),
        slNo: String(f.resultGroups.length + 1),
        description: "",
        jointNo: "",
        readings: [blankReadingRow()],
      } as HardnessResultGroup];
      return { ...f, resultGroups: next };
    });
  }

  function patchResultGroup(id: string, patch: Partial<HardnessResultGroup>) {
    setForm((f) => ({
      ...f,
      resultGroups: f.resultGroups.map((g) => (g.id === id ? { ...g, ...patch } : g)),
    }));
  }

  function removeResultGroup(id: string) {
    setForm((f) => {
      if (f.resultGroups.length <= 1) return f; // one joint block always stays
      return { ...f, resultGroups: f.resultGroups.filter((g) => g.id !== id) };
    });
  }

  // ── reading rows inside ONE joint group ──
  function addReadingRow(groupId: string) {
    setForm((f) => ({
      ...f,
      resultGroups: f.resultGroups.map((g) =>
        g.id === groupId ? { ...g, readings: [...g.readings, blankReadingRow()] } : g),
    }));
  }

  function removeReadingRow(groupId: string, rowId: string) {
    setForm((f) => ({
      ...f,
      resultGroups: f.resultGroups.map((g) => {
        if (g.id !== groupId) return g;
        if (g.readings.length <= 1) return g; // one reading row always stays
        return { ...g, readings: g.readings.filter((r) => r.id !== rowId) };
      }),
    }));
  }

  function setReading(groupId: string, rowId: string, key: HardnessMeasurementKey, raw: string) {
    setForm((f) => ({
      ...f,
      resultGroups: f.resultGroups.map((g) => {
        if (g.id !== groupId) return g;
        return {
          ...g,
          readings: g.readings.map((r) =>
            r.id === rowId ? { ...r, values: { ...r.values, [key]: raw } } : r),
        };
      }),
    }));
  }

  // ONE Result per joint group — the selection applies to the WHOLE joint
  // (every Weld / HAZ / Parent Metal reading inside it shares it). There is
  // deliberately NO per-reading-row Result dropdown.
  function setGroupResult(groupId: string, result: string) {
    setForm((f) => ({
      ...f,
      resultGroups: f.resultGroups.map((g) => (g.id === groupId ? { ...g, result } : g)),
    }));
  }

  // ── Section 7 reference standards — dynamic add / delete / restore ──
  // Deleting never destroys the entry: it moves to a persisted deleted pool
  // (saved with the report) so the user can restore it later. Restoring puts
  // it back at its original position, and duplicates are never created —
  // restoring twice (or restoring a standard that is already in the list)
  // is blocked by the id / text checks below.
  function addReferenceDoc() {
    setForm((f) => ({ ...f, referenceDocs: [...f.referenceDocs, { id: newHardnessRowId(), title: "", description: "" }] }));
  }
  function deleteReferenceDoc(idx: number) {
    setForm((f) => {
      const entry = f.referenceDocs[idx];
      if (!entry) return f;
      const poolEntry: HardnessReferenceDocument = { ...entry, deletedFrom: idx };
      return {
        ...f,
        referenceDocs: f.referenceDocs.filter((_, i) => i !== idx),
        deletedReferenceDocs: [...f.deletedReferenceDocs, poolEntry],
      };
    });
  }
  function restoreReferenceDoc(poolId: string) {
    setForm((f) => {
      const poolEntry = f.deletedReferenceDocs.find((d) => d.id === poolId);
      if (!poolEntry) return f;
      const { deletedFrom, ...rest } = poolEntry;
      // Duplicate guard 1 — already present by id (restore is one-shot per
      // entry because it leaves the pool, but guard against stale state).
      if (f.referenceDocs.some((d) => d.id === poolEntry.id)) {
        return { ...f, deletedReferenceDocs: f.deletedReferenceDocs.filter((d) => d.id !== poolId) };
      }
      // Duplicate guard 2 — same text already active under a different id.
      if (f.referenceDocs.some((d) => d.title === poolEntry.title && d.description === poolEntry.description)) {
        return { ...f, deletedReferenceDocs: f.deletedReferenceDocs.filter((d) => d.id !== poolId) };
      }
      const docs = [...f.referenceDocs];
      const at = typeof deletedFrom === "number" && deletedFrom >= 0 && deletedFrom <= docs.length
        ? deletedFrom
        : docs.length;
      docs.splice(at, 0, { ...rest, deletedFrom: undefined });
      return {
        ...f,
        referenceDocs: docs,
        deletedReferenceDocs: f.deletedReferenceDocs.filter((d) => d.id !== poolId),
      };
    });
  }
  function patchReferenceDoc(idx: number, patch: Partial<HardnessReferenceDocument>) {
    setForm((f) => ({
      ...f,
      referenceDocs: f.referenceDocs.map((d, i) => (i === idx ? { ...d, ...patch } : d)),
    }));
  }
  void 0; // removeReferenceDoc replaced by deleteReferenceDoc (soft delete)

  // ── Section 8 personnel ──
  function addPersonnelRow() {
    setForm((f) => ({
      ...f,
      personnel: [...f.personnel, { id: newHardnessRowId(), name: "", position: "", qualification: "" } as HardnessPersonnelRow],
    }));
  }

  function patchPersonnelRow(id: string, patch: Partial<HardnessPersonnelRow>) {
    setForm((f) => ({
      ...f,
      personnel: f.personnel.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }

  function removePersonnelRow(id: string) {
    setForm((f) => {
      if (f.personnel.length <= 1) return f;
      return { ...f, personnel: f.personnel.filter((p) => p.id !== id) };
    });
  }

  // ═══ STEP 1 — REPORT DETAILS + SECTIONS 1 + 2 ═══
  function renderStep1() {
    const selectedClient = clients.find((c) => c.id === clientId);
    return (
      <div className="space-y-4">
        {/* ─── LOGO BANNER — ArunTech logo LEFT, client logo RIGHT ─── */}
        <div className="flex items-center justify-between">
          <div className="flex items-center justify-center border border-zinc-300 overflow-hidden bg-white" style={{ width: "140px", height: "70px" }}>
            <AuthImage
              src="/api/settings/service-logo"
              alt="Aruntech Logo"
              className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain"
            />
          </div>
          <div className="flex items-center justify-center border border-zinc-300 overflow-hidden bg-white" style={{ width: "140px", height: "70px" }}>
            {(() => {
              if (!selectedClient) {
                return <span className="text-[10px] text-zinc-500 text-center">Select a client<br />to preview logo</span>;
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
              }
              return (
                <span className="text-[10px] text-zinc-500 text-center">
                  {selectedClient.name.slice(0, 24)}<br />Client Logo
                </span>
              );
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
                placeholder="e.g. HRD/001 — type your own report number"
              />
            </div>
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
            <div className="space-y-2">
              <Label>Inspection Date</Label>
              <Input type="date" value={inspectionDate} onChange={(e) => setInspectionDate(e.target.value)} className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Inspector Name</Label>
              <Input value={inspectorName} onChange={(e) => setInspectorName(e.target.value)} placeholder="Defaults to your account name" className="text-sm" />
            </div>
          </CardContent>
        </Card>

        {/* ─── 1. ITEM DESCRIPTION DETAILS — unlimited rows ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Item Description Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* Add Row (+) sits ABOVE the table, as specified. */}
            <div>
              <Button variant="outline" size="sm" className="h-8" onClick={addItemRow}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Row (+)
              </Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border text-sm">
                <thead>
                  <tr>
                    <th className="w-56 border bg-[#f1f4f9] px-3 py-2 text-left font-semibold">Item Tag. No.</th>
                    <th className="w-72 border bg-[#f1f4f9] px-3 py-2 text-left font-semibold">Item Description</th>
                    <th className="border bg-[#f1f4f9] px-3 py-2 text-left font-semibold">Item MOC</th>
                    <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center font-semibold">Remove</th>
                  </tr>
                </thead>
                <tbody>
                  {form.items.map((row, idx) => (
                    <tr key={idx}>
                      <td className="border px-2 py-1.5">
                        <Input value={row.itemTagNo} onChange={(e) => patchItemRow(idx, { itemTagNo: e.target.value })} placeholder="Type the tag number" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={row.itemDescription} onChange={(e) => patchItemRow(idx, { itemDescription: e.target.value })} placeholder="Type the description" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={row.itemMoc} onChange={(e) => patchItemRow(idx, { itemMoc: e.target.value })} placeholder="Type the MOC" className="h-8 text-sm" />
                      </td>
                      <td className="border px-1 py-1 text-center">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-red-600"
                          disabled={form.items.length <= 1}
                          onClick={() => removeItemRow(idx)}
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
              Add as many rows as required with Add Row (+) above the table — every row is editable and nothing is prefilled.
            </p>
          </CardContent>
        </Card>

        {/* ─── 2. INSTRUMENT USED ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">2. Instrument Used</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] border text-sm">
                <tbody>
                  <tr>
                    <td className="w-64 border bg-[#f1f4f9] px-3 py-2 font-semibold">Instrument Make &amp; Model</td>
                    <td className="border px-2 py-1.5">
                      {/* Plain typed input — no dropdown, no Custom choice. */}
                      <Input
                        value={form.instrument.makeModel}
                        onChange={(e) => updateForm({ instrument: { ...form.instrument, makeModel: e.target.value } })}
                        placeholder="Type the instrument make and model directly"
                        className="h-8 text-sm"
                      />
                    </td>
                  </tr>
                  <tr>
                    <td className="border bg-[#f1f4f9] px-3 py-2 font-semibold">Instrument Sl. No.</td>
                    <td className="border px-2 py-1.5">
                      <Input
                        value={form.instrument.slNo}
                        onChange={(e) => updateForm({ instrument: { ...form.instrument, slNo: e.target.value } })}
                        placeholder={`Reference example: ${HARDNESS_SL_NO_EXAMPLE} — enter the actual serial number`}
                        className="h-8 text-sm"
                      />
                    </td>
                  </tr>
                  <tr>
                    <td className="border bg-[#f1f4f9] px-3 py-2 font-semibold">Type of Instrument</td>
                    <td className="border px-2 py-1.5">
                      <HardnessCustomSelect
                        value={form.instrument.type}
                        customValue={form.instrument.typeCustom}
                        options={HARDNESS_INSTRUMENT_TYPE_OPTIONS}
                        onValue={(v) => updateForm({ instrument: { ...form.instrument, type: v } })}
                        onCustomValue={(v) => updateForm({ instrument: { ...form.instrument, typeCustom: v } })}
                        placeholder="Select instrument type"
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              Make &amp; Model is typed directly. Type of Instrument keeps the reference options; Custom opens a text field for any other type.
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving || step === 1}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button variant="ghost" onClick={() => void saveTableNow("Item & Instrument")} disabled={saving || !!savingTable}>
            {savingTable === "Item & Instrument" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // ═══ STEP 2 — SECTIONS 3 + 4 ═══
  function renderStep2() {
    const unitStr = form.summary.unit === HARDNESS_CUSTOM_SENTINEL ? form.summary.unitCustom.trim() : form.summary.unit;
    return (
      <div className="space-y-4">
        {/* ─── 3. HARDNESS TESTING METHOD IMAGES — USER uploads only ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3. Hardness Testing Method Images</CardTitle>
          </CardHeader>
          <CardContent>
            <HardnessImagePoolSection
              title="Upload Method Photographs"
              description="Upload the hardness testing method photographs from your computer — the PDF prints six per page with automatic figure numbers."
              itemNoun="Photograph"
              photos={photos.METHOD ?? []}
              reportId={editingHardnessId}
              onFiles={(files) => queueOrUpload("METHOD", files)}
              onRemove={(photoId) => void removePhoto("METHOD", photoId)}
              onReplace={(photoId, file) => { if (editingHardnessId) void uploadOne("METHOD", file, editingHardnessId, photoId); }}
              onCaption={(photoId, caption) => setPhotos((ps) => ({
                ...ps,
                METHOD: (ps.METHOD ?? []).map((p) => (p.id === photoId ? { ...p, caption } : p)),
              }))}
              figureWord="Figure"
            />
            <p className="mt-3 text-xs text-muted-foreground">
              Nothing is inserted automatically — only images you upload appear here and in the PDF. Each photograph keeps its own figure number (Figure 1, Figure 2, …) with an optional caption above it; replacing or removing one renumbers the rest automatically.
            </p>
          </CardContent>
        </Card>

        {/* ─── 4. INSPECTION SUMMARY ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">4. Inspection Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* 4a — summary information */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border text-sm">
                <tbody>
                  <tr>
                    <td className="w-56 border bg-[#f1f4f9] px-3 py-2 font-semibold">MOC</td>
                    <td className="border px-2 py-1.5">
                      <Input value={form.summary.moc} onChange={(e) => updateForm({ summary: { ...form.summary, moc: e.target.value } })} placeholder="Type the MOC" className="h-8 text-sm" />
                    </td>
                  </tr>
                  <tr>
                    <td className="border bg-[#f1f4f9] px-3 py-2 font-semibold">Acceptance Criteria</td>
                    <td className="border px-2 py-1.5">
                      <Input value={form.summary.acceptanceCriteria} onChange={(e) => updateForm({ summary: { ...form.summary, acceptanceCriteria: e.target.value } })} placeholder="Type the acceptance criteria" className="h-8 text-sm" />
                    </td>
                  </tr>
                  <tr>
                    <td className="border bg-[#f1f4f9] px-3 py-2 font-semibold">Value / Unit</td>
                    <td className="border px-2 py-1.5">
                      <div className="flex items-center gap-2">
                        <Input
                          value={form.summary.acceptanceValue}
                          onChange={(e) => updateForm({ summary: { ...form.summary, acceptanceValue: e.target.value } })}
                          placeholder="Acceptance value"
                          className="h-8 w-40 text-sm"
                        />
                        <div className="w-52 shrink-0">
                          <HardnessCustomSelect
                            value={form.summary.unit}
                            customValue={form.summary.unitCustom}
                            options={HARDNESS_UNIT_OPTIONS}
                            onValue={(v) => updateForm({ summary: { ...form.summary, unit: v } })}
                            onCustomValue={(v) => updateForm({ summary: { ...form.summary, unitCustom: v } })}
                            placeholder="Select unit"
                          />
                        </div>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* 4b/4c — one independent readings table per joint. Every joint
                holds its own reading rows (unlimited — Add Reading (+)
                alongside the Parent Metal-1 column) and ONE joint-level
                Accept / Reject Result that spans all of them, plus the
                computed Average row. */}
            {form.resultGroups.map((group, gi) => (
              <div key={group.id} className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold">
                    Joint Group {gi + 1}{group.jointNo.trim() ? ` — Joint ${group.jointNo.trim()}` : ""}
                  </h4>
                  <div className="flex items-center gap-1">
                    {form.resultGroups.length > 1 && (
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-red-600" onClick={() => removeResultGroup(group.id)}>
                        <Trash2 className="mr-1 h-3 w-3" /> Remove Joint (−)
                      </Button>
                    )}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[980px] border text-sm">
                    <thead>
                      <tr>
                        <th className="w-14 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Sl.No.</th>
                        <th className="w-40 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Description</th>
                        <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Joint No.</th>
                        {HARDNESS_MEASUREMENT_COLUMNS.map((c, ci) => (
                          <th key={c.key} className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">
                            <span className="inline-flex items-center gap-1">
                              {c.label}{unitStr ? ` (${unitStr})` : ""}
                              {/* Add Reading (+) sits alongside the Parent
                                  Metal-1 reading area, as specified. */}
                              {ci === 0 && (
                                <button
                                  type="button"
                                  title="Add Reading (+)"
                                  onClick={() => addReadingRow(group.id)}
                                  className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-zinc-400 text-[10px] leading-none text-zinc-600 hover:bg-amber-50 hover:border-amber-500 hover:text-amber-700"
                                >
                                  +
                                </button>
                              )}
                            </span>
                          </th>
                        ))}
                        <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.readings.map((row, ri) => (
                        <tr key={row.id}>
                          {ri === 0 ? (
                            <>
                              <td className="border px-1 py-1 text-center align-middle" rowSpan={group.readings.length}>
                                <Input value={group.slNo} onChange={(e) => patchResultGroup(group.id, { slNo: e.target.value })} placeholder="1" className="h-8 text-center text-sm" />
                              </td>
                              <td className="border px-1 py-1 align-middle" rowSpan={group.readings.length}>
                                <Input value={group.description} onChange={(e) => patchResultGroup(group.id, { description: e.target.value })} placeholder="Type the description" className="h-8 text-sm" />
                              </td>
                              <td className="border px-1 py-1 text-center align-middle" rowSpan={group.readings.length}>
                                <Input value={group.jointNo} onChange={(e) => patchResultGroup(group.id, { jointNo: e.target.value })} placeholder="Joint No." className="h-8 text-center text-sm" />
                              </td>
                            </>
                          ) : null}
                          {HARDNESS_MEASUREMENT_COLUMNS.map((c) => (
                            <td key={c.key} className="border px-1 py-1">
                              <div className="flex items-center gap-1">
                                <Input
                                  value={row.values[c.key] ?? ""}
                                  onChange={(e) => setReading(group.id, row.id, c.key, e.target.value)}
                                  inputMode="decimal"
                                  className="h-8 text-sm"
                                />
                                {/* Remove Reading (−) — additional rows only,
                                    inside the Parent Metal-1 column. */}
                                {c.key === "pm1" && group.readings.length > 1 && (
                                  <button
                                    type="button"
                                    title="Remove Reading (−)"
                                    onClick={() => removeReadingRow(group.id, row.id)}
                                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-zinc-300 text-xs text-red-600 hover:bg-red-50"
                                  >
                                    −
                                  </button>
                                )}
                              </div>
                            </td>
                          ))}
                          {/* ONE joint-level Result cell, spanning every
                              reading row AND the Average row of this joint —
                              no separating line between the Result and the
                              Average section (the reference layout). */}
                          {ri === 0 ? (
                            <td className="border px-1 py-1 text-center align-middle" rowSpan={group.readings.length + 1}>
                              <Select value={group.result ?? ""} onValueChange={(v) => setGroupResult(group.id, v)}>
                                <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                                <SelectContent>
                                  {HARDNESS_RESULT_OPTIONS.map((o) => (
                                    <SelectItem key={o} value={o}>{o}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </td>
                          ) : null}
                        </tr>
                      ))}
                      <tr>
                        <td className="border bg-[#f8fafc] px-2 py-1 text-sm font-bold" colSpan={3}>Average</td>
                        {HARDNESS_MEASUREMENT_COLUMNS.map((c) => (
                          <td key={c.key} className="border bg-[#f8fafc] px-2 py-1 text-center text-sm font-bold">
                            {hardnessColumnAverage(group, c.key) || "—"}
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" className="h-8" onClick={addResultGroup}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Joint (+)
              </Button>
              <span className="text-xs text-muted-foreground">
                Each joint keeps its own independent readings — Average is calculated automatically from the entered readings (empty fields are ignored) and cannot be edited.
              </span>
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button variant="ghost" onClick={() => void saveTableNow("Inspection Summary")} disabled={saving || !!savingTable}>
            {savingTable === "Inspection Summary" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // ═══ STEP 3 — SECTIONS 5 + 6 + 7 + 8 ═══
  function renderStep3() {
    return (
      <div className="space-y-4">
        {/* ─── 5. PURPOSE — starts EMPTY, the user writes it ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">5. Purpose</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <RichTextArea
              value={form.purpose}
              onChange={(v) => updateForm({ purpose: v })}
              placeholder="Enter Purpose"
              rows={6}
              showAlignButtons
            />
            <p className="text-xs text-muted-foreground">
              Write your own purpose text — nothing is prefilled. Bold, italic, underline, highlight, text colour, left / centre / right alignment and justification are supported.
            </p>
          </CardContent>
        </Card>

        {/* ─── 6. CALIBRATION STANDARD ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">6. Calibration Standard</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] border text-sm">
                <thead>
                  <tr>
                    <th className="w-64 border bg-[#f1f4f9] px-3 py-2 text-left font-semibold">Reference-standard parameter</th>
                    <th className="border bg-[#f1f4f9] px-3 py-2 text-left font-semibold">Verified record</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border bg-[#f1f4f9] px-3 py-2 font-medium">Calibration Standard</td>
                    <td className="border px-2 py-1.5">
                      <Input value={form.calibration.calibrationStandard} onChange={(e) => updateForm({ calibration: { ...form.calibration, calibrationStandard: e.target.value } })} className="h-8 text-sm" />
                    </td>
                  </tr>
                  <tr>
                    <td className="border bg-[#f1f4f9] px-3 py-2 font-medium">Calibration</td>
                    <td className="border px-2 py-1.5">
                      <Input value={form.calibration.calibration} onChange={(e) => updateForm({ calibration: { ...form.calibration, calibration: e.target.value } })} className="h-8 text-sm" />
                    </td>
                  </tr>
                  <tr>
                    <td className="border bg-[#f1f4f9] px-3 py-2 font-medium">Acceptance Criteria</td>
                    <td className="border px-2 py-1.5">
                      <Input value={form.calibration.acceptanceCriteria} onChange={(e) => updateForm({ calibration: { ...form.calibration, acceptanceCriteria: e.target.value } })} className="h-8 text-sm" />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        {/* ─── 7. REFERENCE STANDARDS — dynamic add / delete / restore ───
            One common + Add Standard button at the top; every entry has its
            own − delete button (removing ONLY that entry). Deleting is soft:
            the entry moves to a deleted pool that is SAVED WITH THE REPORT —
            nothing is destroyed — and each deleted standard can be restored
            individually (original text, description and position back) via
            the Restore Deleted Standards button. Nothing is restored
            automatically, and restoring can never create duplicates. */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">7. Reference Standards</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" className="h-8" onClick={addReferenceDoc}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Standard (+)
              </Button>
              {form.deletedReferenceDocs.length > 0 && (
                <Button variant="outline" size="sm" className="h-8 border-amber-400 text-amber-700 hover:bg-amber-50" onClick={() => setShowRestoreStandards((v) => !v)}>
                  <Undo2 className="mr-1 h-3.5 w-3.5" /> Restore Deleted Standards ({form.deletedReferenceDocs.length})
                </Button>
              )}
            </div>
            {showRestoreStandards && form.deletedReferenceDocs.length > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50/60 p-3">
                <p className="mb-2 text-xs font-semibold text-amber-800">Deleted standards — restore individually (text, description and original position are preserved):</p>
                <ol className="space-y-2">
                  {form.deletedReferenceDocs.map((d) => (
                    <li key={d.id} className="flex items-start gap-2">
                      <span className="mt-1.5 text-xs text-amber-800">•</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-zinc-800">{d.title || "(untitled standard)"}</p>
                        {d.description && <p className="truncate text-xs text-zinc-500">{d.description}</p>}
                      </div>
                      <Button variant="outline" size="sm" className="h-7 shrink-0 text-xs" onClick={() => restoreReferenceDoc(d.id)}>
                        <Undo2 className="mr-1 h-3 w-3" /> Restore
                      </Button>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <ol className="space-y-3">
              {form.referenceDocs.map((refDoc, idx) => (
                <li key={refDoc.id} className="rounded-md border p-3 space-y-2">
                  <div className="flex items-start gap-2">
                    <span className="mt-2 text-sm font-semibold">{idx + 1}.</span>
                    <Input
                      value={refDoc.title}
                      onChange={(e) => patchReferenceDoc(idx, { title: e.target.value })}
                      placeholder="Standard title (e.g. ASTM A956 / A956M)"
                      className="h-8 flex-1 text-sm font-semibold"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs text-red-600"
                      onClick={() => deleteReferenceDoc(idx)}
                      title="Delete Standard (−) — recoverable via Restore Deleted Standards"
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                  <textarea
                    value={refDoc.description}
                    onChange={(e) => patchReferenceDoc(idx, { description: e.target.value })}
                    placeholder="Optional description of the standard"
                    rows={2}
                    className="ml-6 flex w-[calc(100%-2.5rem)] rounded-md border border-input bg-transparent px-2 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                </li>
              ))}
            </ol>
            {form.referenceDocs.length === 0 && (
              <p className="text-xs text-muted-foreground">No reference standards yet — add one with Add Standard (+) above.</p>
            )}
            <p className="text-xs text-muted-foreground">
              Add as many standards as required with Add Standard (+); each − button deletes only its own entry (nothing is destroyed — deleted standards stay recoverable, even after saving and reopening, via Restore Deleted Standards). All changes are saved with the report and reflected in the PDF and Word exports.
            </p>
          </CardContent>
        </Card>

        {/* ─── 8. PERSONNEL QUALIFICATION AND CERTIFICATION ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">8. Personnel Qualification and Certification</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] border text-sm">
                <thead>
                  <tr>
                    <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Sl. No.</th>
                    <th className="w-48 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Name</th>
                    <th className="w-56 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Position</th>
                    <th className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Qualification</th>
                    <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Remove</th>
                  </tr>
                </thead>
                <tbody>
                  {form.personnel.map((p, i) => (
                    <tr key={p.id}>
                      <td className="border px-2 py-1 text-center text-sm">{i + 1}</td>
                      <td className="border px-1 py-1">
                        <Input value={p.name} onChange={(e) => patchPersonnelRow(p.id, { name: e.target.value })} placeholder="Type the name" className="h-8 text-sm" />
                      </td>
                      <td className="border px-1 py-1">
                        <Input value={p.position} onChange={(e) => patchPersonnelRow(p.id, { position: e.target.value })} placeholder="Type the position" className="h-8 text-sm" />
                      </td>
                      <td className="border px-1 py-1">
                        <textarea
                          value={p.qualification}
                          onChange={(e) => patchPersonnelRow(p.id, { qualification: e.target.value })}
                          placeholder="Type the qualification"
                          rows={2}
                          className="flex w-full rounded-md border border-input bg-transparent px-2 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                        />
                      </td>
                      <td className="border px-1 py-1 text-center">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-red-600"
                          disabled={form.personnel.length <= 1}
                          onClick={() => removePersonnelRow(p.id)}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Button variant="outline" size="sm" className="h-8" onClick={addPersonnelRow}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Add Row (+)
            </Button>
            <p className="text-xs text-muted-foreground">
              Sl. No. is numbered automatically and continues correctly across PDF pages. Every field starts blank — type each person&apos;s details yourself.
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button variant="ghost" onClick={() => void saveTableNow("Purpose, Calibration & Personnel")} disabled={saving || !!savingTable}>
            {savingTable === "Purpose, Calibration & Personnel" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // ═══ STEP 4 — SECTION 9: CALIBRATION CERTIFICATE ═══
  function renderStep4() {
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">9. Hardness Tester Calibration Certificate</CardTitle>
          </CardHeader>
          <CardContent>
            {/* The Vessel certificate component: multiple uploads, automatic
                numbering, optional caption per certificate, Replace + Remove,
                immediate preview — the PDF prints two certificates per page
                in the same fixed slots. */}
            <HardnessImagePoolSection
              title="Upload Calibration Certificates"
              description="Upload the hardness tester calibration certificate(s) from your computer — multiple certificates are numbered automatically (Certificate 1, Certificate 2, …)."
              itemNoun="Certificate"
              photos={photos.CERTIFICATE ?? []}
              reportId={editingHardnessId}
              onFiles={(files) => queueOrUpload("CERTIFICATE", files)}
              onRemove={(photoId) => void removePhoto("CERTIFICATE", photoId)}
              onReplace={(photoId, file) => { if (editingHardnessId) void uploadOne("CERTIFICATE", file, editingHardnessId, photoId); }}
              onCaption={(photoId, caption) => setPhotos((ps) => ({
                ...ps,
                CERTIFICATE: (ps.CERTIFICATE ?? []).map((p) => (p.id === photoId ? { ...p, caption } : p)),
              }))}
              figureWord="Certificate"
            />
            <p className="mt-3 text-xs text-muted-foreground">
              Certificates are preserved when saving, editing, reopening and reviewing the report — the same presentation style used by the Vessel reports (heading and caption above each certificate, two per PDF page).
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button variant="ghost" onClick={() => void saveTableNow("Calibration Certificate")} disabled={saving || !!savingTable}>
            {savingTable === "Calibration Certificate" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => { void saveTableNow("Calibration Certificate").then(() => openReview()); }} disabled={saving || !!savingTable}>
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
        <h1 className="mt-2 text-2xl font-bold tracking-tight">
          {selectedHardnessReportId ? "Edit Hardness Testing Report" : "New Hardness Testing Report"}
        </h1>
        <p className="text-sm text-muted-foreground">
          Begins directly with Item Description Details — no front page, no index. Sections follow the reference document in order.
        </p>
      </div>

      {/* ─── Step indicator — the SAME circular presentation as Vessel ───
          Orange (amber) active circle, green completed circle with a check,
          connecting arrow, same typography and spacing. Four grouped steps. */}
      <div className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 flex-wrap">
        {/* Clickable step indicator (client request): jump directly to any
            step — entered data stays in state. */}
        <ClickableSteps
          steps={HARDNESS_STEPS.map((label, i) => ({ num: i + 1, label }))}
          step={step}
          onSelect={setStep}
        />
        <span className="ml-auto text-xs text-muted-foreground">
          Step {step} of {HARDNESS_STEPS.length} — {HARDNESS_STEPS[step - 1]}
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
