"use client";

// ─── Borescope Inspection Report — report editor ───
// ELEVENTH main category. A fully independent module: its own form, saved
// reports, review preview and PDF/Word generation — nothing shared with the
// Piping / Vessel / Tank / Metro / Hardness / RLA / UT (GOV) workflows.
// Navigation follows the same orange circular step indicator as every other
// module, THREE grouped steps:
//   1  Report Details & Cover Sign-Off   (cover-page fields + the Prepared /
//                                        Reviewed / Approved sign-off table)
//   2  Results, Observation & Tube Tables (sections 1-4: two rich-text areas
//                                        + the two FIXED-label tables)
//   3  Tube Layout & Tube Sections       (sections 5-6: the layout photo +
//                                        the per-tube subsections editor)
// Nothing is prefilled with sample data: every value field starts EMPTY —
// the ONLY seeded content is the 52-tube / 9-row template STRUCTURE (rows
// and tube positions from the reference document), which the employee can
// add to or remove from.
import { ClickableSteps } from "@/components/step-indicator";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Save,
  Loader2,
  Plus,
  Trash2,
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
import { RichTextArea } from "@/components/rich-text";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import {
  defaultBorescopeFormState,
  normalizeBorescopeFormState,
  newBorescopeRowId,
  borescopeTubeTitle,
  BORESCOPE_TUBE_DETAIL_FIELDS,
  BORESCOPE_INSTRUMENT_FIELDS,
  type BorescopeFormState,
  type BorescopeTubeEntry,
} from "@/lib/borescope-form";

interface BorescopePhotoMeta {
  id: string;
  fileName: string;
  category: string;
  caption?: string | null;
}

interface BorescopeReportRecord {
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
  photos?: Array<{ id: string; fileName: string; category: string }>;
}

interface ClientOption {
  id: string;
  name: string;
  logoPath?: string | null;
  metro?: boolean;
  plants: Array<{ id: string; name: string; location: string | null }>;
}

// ─── Navigation — maximum FOUR steps, grouped like the other modules ───
const BORESCOPE_STEPS = [
  "Report Details & Cover Sign-Off",
  "Results, Observation & Tube Tables",
  "Tube Layout & Tube Sections",
];

// ─── Per-tube image pool — upload zone + preview grid for ONE tube ───
// The fixed caption ("Figure N") is generated automatically at export time;
// the employee never types captions here.
function TubePhotoPool({ tube, tubeNo, photos, reportId, onFiles, onRemove, onReplace }: {
  tube: BorescopeTubeEntry;
  tubeNo: number;
  photos: BorescopePhotoMeta[];
  reportId: string | null;
  onFiles: (tube: BorescopeTubeEntry, files: FileList | File[]) => void;
  onRemove: (tube: BorescopeTubeEntry, photoId: string) => void;
  onReplace: (tube: BorescopeTubeEntry, photoId: string, file: File) => void;
}) {
  return (
    <div className="space-y-2">
      <div
        className="border-2 border-dashed border-zinc-300 rounded-md p-3 text-center cursor-pointer hover:border-amber-400 transition-colors"
        onDragOver={(e) => { e.preventDefault(); }}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files) onFiles(tube, e.dataTransfer.files);
        }}
        onClick={() => {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = "image/jpeg,image/png,image/webp,image/gif";
          input.multiple = true;
          input.onchange = (e) => {
            const target = e.target as HTMLInputElement;
            if (target.files) onFiles(tube, target.files);
          };
          input.click();
        }}
      >
        <Camera className="mx-auto h-5 w-5 text-muted-foreground mb-1" />
        <p className="text-xs text-muted-foreground">
          Drag and drop photographs here, or click to select files — JPEG, PNG, WebP, GIF (max 10 MB each)
        </p>
      </div>
      {photos.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {photos.map((photo) => (
            <div key={photo.id} className="border rounded-md overflow-hidden">
              <div className="relative aspect-video bg-zinc-100">
                <AuthImage
                  src={reportId ? `/api/borescope/${reportId}/photos/${photo.id}` : ""}
                  alt={photo.fileName}
                  className="w-full h-full object-cover"
                />
                <button
                  onClick={() => onRemove(tube, photo.id)}
                  className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 hover:bg-red-700 z-10"
                  title="Remove photograph"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              <div className="p-1.5 space-y-1">
                <p className="text-[10px] text-muted-foreground truncate" title={photo.fileName}>
                  {photo.fileName}
                </p>
                <label className="block cursor-pointer">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onReplace(tube, photo.id, f);
                      e.currentTarget.value = "";
                    }}
                  />
                  <span className="inline-flex h-6 w-full cursor-pointer items-center justify-center rounded border bg-background text-[10px] font-medium hover:bg-muted">
                    Replace
                  </span>
                </label>
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="text-[10px] text-muted-foreground">
        Tube subsection {tubeNo} prints with automatic “Figure N” captions — one photograph per report page, large and centred.
      </p>
    </div>
  );
}

export function BorescopeReportFormView() {
  const {
    selectedBorescopeReportId, openBorescopeReport, setView, goToMyDashboard, refresh, user,
  } = useAppStore();
  // Normal users get an auto-generated report number; admins may type one.
  const isAdminUser = user?.dashboardRole === "ADMIN";
  // editingBorescopeReportId = null means a brand-new report; it is set right
  // after the first save so later saves become updates.
  const { editingBorescopeReportId: editingId, setEditingBorescopeReportId } = useAppStore();

  const [report, setReport] = useState<BorescopeReportRecord | null>(null);
  const [form, setForm] = useState<BorescopeFormState>(defaultBorescopeFormState());
  // photoId → metadata (loaded with the report, extended on upload)
  const [photoMeta, setPhotoMeta] = useState<Record<string, BorescopePhotoMeta>>({});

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
  const pendingUploads = useRef<Array<{ category: string; file: File; tubeId?: string }>>([]);

  const updateForm = useCallback((patch: Partial<BorescopeFormState>) => {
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
    if (!editingId) return;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const r = await apiFetch<BorescopeReportRecord>(`/api/borescope/${editingId}`);
        setReport(r);
        setReportNumber(r.reportNumber);
        setClientId(r.clientId);
        setPlantId(r.plantId ?? "");
        setLocation(r.location ?? "");
        setInspectionDate((r.inspectionDate ?? "").slice(0, 10));
        setInspectorName(r.inspectorName ?? "");
        setApprovedAt(r.approvedAt ?? null);
        const loadedForm = normalizeBorescopeFormState(r.formState ? JSON.parse(r.formState) : {});
        setForm(loadedForm);
        setReportStatus(r.status ?? null);
        const serverSnap = JSON.stringify({ form: loadedForm, reportNumber: r.reportNumber, location: r.location ?? "", inspectionDate: (r.inspectionDate ?? "").slice(0, 10), inspectorName: r.inspectorName ?? "" });
        autosave.setBaseline(serverSnap);
        const backup = readAutosaveBackup(`aruntech:autosave:borescope:${r.id}`);
        if (backup && backup.ts > Date.parse((r as { updatedAt?: string }).updatedAt ?? "") && backup.snapshot !== serverSnap) {
          try {
            const parsed = JSON.parse(backup.snapshot) as { form?: unknown; reportNumber?: string; location?: string; inspectionDate?: string; inspectorName?: string };
            if (parsed.reportNumber !== undefined) setReportNumber(parsed.reportNumber);
            if (parsed.location !== undefined) setLocation(parsed.location);
            if (parsed.inspectionDate !== undefined) setInspectionDate(parsed.inspectionDate.slice(0, 10));
            if (parsed.inspectorName !== undefined) setInspectorName(parsed.inspectorName);
            setForm(normalizeBorescopeFormState((parsed.form ?? {}) as Parameters<typeof normalizeBorescopeFormState>[0]));
            toast.success(`Recovered unsaved changes from ${new Date(backup.ts).toLocaleTimeString()} — saved automatically.`);
          } catch { /* corrupted backup — ignore */ }
        }
        const meta: Record<string, BorescopePhotoMeta> = {};
        for (const p of r.photos ?? []) {
          meta[p.id] = { id: p.id, fileName: p.fileName, category: p.category, caption: p.caption };
        }
        setPhotoMeta(meta);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load report");
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);

  // ── save the header: POST creates, PUT updates ──
  // opts.silent: the autosave path — no toasts, just a success id/boolean.
  async function saveHeader(opts?: { silent?: boolean }): Promise<string | null> {
    const quiet = opts?.silent === true;
    if (!reportNumber.trim()) { if (!quiet) toast.error("Report number is required — please enter a report number"); return null; }
    if (!clientId) { if (!quiet) toast.error("Client is required"); return null; }
    if (!plantId) { if (!quiet) toast.error("Plant Location is required"); return null; }
    setSaving(true);
    try {
      let id = editingId;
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
        const created = await apiFetch<BorescopeReportRecord>("/api/borescope", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        id = created.id;
        // Show the (possibly auto-generated) report number in the field.
        setReportNumber(created.reportNumber);
        setEditingBorescopeReportId(id);
        if (!quiet) toast.success("Borescope Inspection report created");
      } else {
        await apiFetch(`/api/borescope/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!quiet) toast.success("Saved");
      }
      if (pendingUploads.current.length > 0 && id) {
        const queued = pendingUploads.current;
        pendingUploads.current = [];
        for (const u of queued) await uploadOne(u.category, u.file, id, undefined, u.tubeId);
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
      Boolean(editingId) &&
      (!reportStatus || AUTOSAVE_EDITABLE.includes(reportStatus)) &&
      Boolean(reportNumber.trim()) && Boolean(clientId) && Boolean(plantId),
    snapshot: autosaveSnapshot,
    save: () => saveHeader({ silent: true }).then((savedId) => Boolean(savedId)),
    storageKey: editingId ? `aruntech:autosave:borescope:${editingId}` : null,
    debounceMs: 1200,
  });

  // ── per-step save: persist the current form without navigating ──
  const [savingTable, setSavingTable] = useState<string | null>(null);
  async function saveTableNow(label: string) {
    setSavingTable(label);
    try {
      const id = editingId ?? (await saveHeader());
      if (!id) return;
      await apiFetch(`/api/borescope/${id}`, {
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

  async function uploadOne(
    category: string,
    file: File,
    reportId: string,
    replacePhotoId?: string,
    tubeEntryId?: string,
  ): Promise<void> {
    const problem = validateUploadFile(file);
    if (problem) { toast.error(problem); return; }
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("caption", "");
      fd.append("category", category);
      if (tubeEntryId) fd.append("tubeId", tubeEntryId);
      if (replacePhotoId) fd.append("replacePhotoId", replacePhotoId);
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(`/api/borescope/${reportId}/photos`, {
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
      setPhotoMeta((m) => ({
        ...m,
        [photo.id]: { id: photo.id, fileName: photo.fileName, category, caption: photo.caption ?? null },
      }));
      if (category === "TUBE" && tubeEntryId && !replacePhotoId) {
        // A new tube photograph is appended to its tube entry's photo list;
        // an in-place REPLACE keeps the same id, so no list change is needed.
        setForm((f) => ({
          ...f,
          tubes: f.tubes.map((t) => (t.id === tubeEntryId ? { ...t, photos: [...t.photos, photo.id] } : t)),
        }));
      }
      toast.success(replacePhotoId ? `Replaced with "${file.name}"` : `Uploaded "${file.name}"`);
    } catch (e) {
      toast.error(`${replacePhotoId ? "Replace" : "Upload"} failed for "${file.name}": ${(e as Error).message}`);
    }
  }

  async function removePhoto(category: string, photoId: string, tubeEntryId?: string) {
    try {
      await apiFetch(`/api/borescope/${editingId}/photos/${photoId}`, { method: "DELETE" });
      setPhotoMeta((m) => {
        const next = { ...m };
        delete next[photoId];
        return next;
      });
      if (category === "TUBE" && tubeEntryId) {
        setForm((f) => ({
          ...f,
          tubes: f.tubes.map((t) => (t.id === tubeEntryId ? { ...t, photos: t.photos.filter((p) => p !== photoId) } : t)),
        }));
      }
      if (category === "TUBE_LAYOUT") {
        setForm((f) => ({ ...f, tubeLayoutPhotoId: "" }));
      }
      toast.success("Removed");
    } catch (e) {
      toast.error((e as Error).message ?? "Delete failed");
    }
  }

  // ── caption update (PUT /api/borescope/[id]/photos/[photoId]) ──
  async function setPhotoCaption(photoId: string, caption: string) {
    setPhotoMeta((m) => ({ ...m, [photoId]: { ...m[photoId], caption } }));
    if (!editingId) return;
    try {
      await apiFetch(`/api/borescope/${editingId}/photos/${photoId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caption }),
      });
    } catch (e) {
      toast.error((e as Error).message ?? "Caption update failed");
    }
  }

  // ── general Inspection Photographs gallery (category PHOTO) ──
  const galleryPhotos = Object.values(photoMeta)
    .filter((p) => p.category === "PHOTO")
    .sort((a, b) => (a.fileName || "").localeCompare(b.fileName || ""));
  function onGalleryFiles(files: FileList | File[]) {
    queueOrUpload("PHOTO", files);
  }
  function removeGalleryPhoto(photoId: string) {
    void removePhoto("PHOTO", photoId);
  }
  function replaceGalleryPhoto(photoId: string, file: File) {
    if (editingId) void uploadOne("PHOTO", file, editingId, photoId);
  }

  // Queue uploads for a not-yet-saved report, then store them at first save.
  function queueOrUpload(category: string, files: FileList | File[], tubeEntryId?: string) {
    for (const f of Array.from(files)) {
      const problem = validateUploadFile(f);
      if (problem) { toast.error(problem); continue; }
      if (editingId) {
        void uploadOne(category, f, editingId, undefined, tubeEntryId);
      } else {
        pendingUploads.current.push({ category, file: f, tubeId: tubeEntryId });
      }
    }
    if (!editingId) {
      toast.info(`${Array.from(files).length} image(s) kept — fill Client and Plant Location, then Save to store them.`);
    }
  }

  // ── tube entry operations (immutable patches, stable ids) ──
  function patchTube(id: string, patch: Partial<Pick<BorescopeTubeEntry, "row" | "tube">>) {
    setForm((f) => ({
      ...f,
      tubes: f.tubes.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }));
  }
  function addTube() {
    setForm((f) => {
      const last = f.tubes[f.tubes.length - 1];
      let row = 1;
      let tube = 1;
      if (last) {
        row = Math.max(1, Math.floor(Number(last.row) || 1));
        const rowTubeNos = f.tubes
          .filter((t) => (Math.floor(Number(t.row) || 1)) === row)
          .map((t) => Math.floor(Number(t.tube) || 1));
        tube = (rowTubeNos.length > 0 ? Math.max(...rowTubeNos) : 0) + 1;
      }
      return { ...f, tubes: [...f.tubes, { id: newBorescopeRowId(), row: String(row), tube: String(tube), photos: [] }] };
    });
  }
  function removeTube(id: string) {
    setForm((f) => {
      if (f.tubes.length <= 1) return f;
      return { ...f, tubes: f.tubes.filter((t) => t.id !== id) };
    });
  }

  // ── tube layout upload — a single image slot ──
  const layoutPhotoId = form.tubeLayoutPhotoId
    ? (photoMeta[form.tubeLayoutPhotoId] ?? null)
    : (Object.values(photoMeta).find((p) => p.category === "TUBE_LAYOUT") ?? null);

  function onLayoutFiles(files: FileList | File[]) {
    const list = Array.from(files);
    if (list.length === 0) return;
    const file = list[0];
    if (editingId) {
      // The TUBE_LAYOUT slot holds a single photograph — the upload endpoint
      // replaces the previous one, so a plain upload is the whole replace.
      void uploadOne("TUBE_LAYOUT", file, editingId);
      setForm((f) => ({ ...f, tubeLayoutPhotoId: "" }));
    } else {
      pendingUploads.current = pendingUploads.current.filter((u) => u.category !== "TUBE_LAYOUT");
      pendingUploads.current.push({ category: "TUBE_LAYOUT", file });
      toast.info("Tube layout image kept — Save the report to store it.");
    }
  }

  // ── wizard navigation ──
  async function proceedToNext() {
    const id = await saveHeader();
    if (!id) return;
    setStep((s) => Math.min(s + 1, BORESCOPE_STEPS.length));
  }

  async function backToPrevious() {
    setStep((s) => Math.max(s - 1, 1));
  }

  function openReview() {
    if (report) openBorescopeReport(report.id);
    else if (editingId) openBorescopeReport(editingId);
  }

  // ═══ STEP 1 — REPORT DETAILS + COVER SIGN-OFF ═══
  function renderStep1() {
    const so = form.signOff;
    const patchSign = (col: "prepared" | "reviewed" | "approved", patch: Partial<BorescopeFormState["signOff"]["prepared"]>) => {
      updateForm({ signOff: { ...so, [col]: { ...so[col], ...patch } } });
    };
    return (
      <div className="space-y-4">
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
                placeholder="e.g. BSC/001 — type your own report number"
              />
            </div>
            <div className="space-y-2">
              <Label>Report Type</Label>
              <Input value="Borescope Inspection Report" disabled className="text-sm" />
            </div>
            {/*
              Client and Plant Location are selected ONCE when the report is
              created. While EDITING an existing report they are shown
              read-only — the user is never asked to pick them again.
            */}
            {editingId ? (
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

        {/* ─── COVER SIGN-OFF — Prepared By / Reviewed By / Approved By with
              Name / Designation / Date fields; signature scans are uploaded
              in step 3's Front-Page Sign-Off Scans block. ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Cover Sign-Off — Prepared By / Reviewed By / Approved By</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border text-sm">
                <thead>
                  <tr>
                    <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Field</th>
                    <th className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Prepared By</th>
                    <th className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Reviewed By</th>
                    <th className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Approved By</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border bg-[#f8fafc] px-2 py-2 text-center text-xs font-semibold">Name</td>
                    {(["prepared", "reviewed", "approved"] as const).map((col) => (
                      <td key={col} className="border px-1 py-1">
                        <Input
                          value={so[col].name}
                          onChange={(e) => patchSign(col, { name: e.target.value })}
                          placeholder="Name"
                          className="h-8 text-sm"
                        />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border bg-[#f8fafc] px-2 py-2 text-center text-xs font-semibold">Designation</td>
                    {(["prepared", "reviewed", "approved"] as const).map((col) => (
                      <td key={col} className="border px-1 py-1">
                        <Input
                          value={so[col].designation}
                          onChange={(e) => patchSign(col, { designation: e.target.value })}
                          placeholder="Designation"
                          className="h-8 text-sm"
                        />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border bg-[#f8fafc] px-2 py-2 text-center text-xs font-semibold">Date</td>
                    {(["prepared", "reviewed", "approved"] as const).map((col) => (
                      <td key={col} className="border px-1 py-1">
                        <Input
                          type="date"
                          value={so[col].date}
                          onChange={(e) => patchSign(col, { date: e.target.value })}
                          className="h-8 text-sm"
                        />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border bg-[#f8fafc] px-2 py-2 text-center text-xs font-semibold">Signature</td>
                    {(["prepared", "reviewed", "approved"] as const).map((col) => {
                      const cat = col === "prepared" ? "SIGN_PREPARED" : col === "reviewed" ? "SIGN_REVIEWED" : "SIGN_APPROVED";
                      const scan = Object.values(photoMeta).find((p) => p.category === cat);
                      return (
                        <td key={col} className="border px-1 py-1 text-center">
                          {scan ? (
                            <div className="relative mx-auto h-12 w-28 rounded border bg-white">
                              <AuthImage
                                src={editingId ? `/api/borescope/${editingId}/photos/${scan.id}` : ""}
                                alt={`${col} signature`}
                                className="h-full w-full object-contain"
                              />
                              <button
                                onClick={() => void removePhoto(cat, scan.id)}
                                className="absolute top-0.5 right-0.5 bg-red-600 text-white rounded-full p-0.5 hover:bg-red-700 z-10"
                                title="Remove signature scan"
                              >
                                <X className="h-2.5 w-2.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[10px] text-muted-foreground">Scan uploaded in step 3</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              The cover page prints these columns with the Name, Designation, Signature and Date rows; blank Reviewed By falls back to the company-standard reviewer.
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving || step === 1}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button variant="ghost" onClick={() => void saveTableNow("Report Details")} disabled={saving || !!savingTable}>
            {savingTable === "Report Details" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // ═══ STEP 2 — SECTIONS 1-4 ═══
  function renderStep2() {
    return (
      <div className="space-y-4">
        {/* ─── 1. RESULT AND CONCLUSION ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Result and Conclusion</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <RichTextArea
              value={form.resultConclusion}
              onChange={(v) => updateForm({ resultConclusion: v })}
              placeholder="Enter the result and conclusion"
              rows={7}
              showAlignButtons
            />
            <p className="text-xs text-muted-foreground">
              Write your own result and conclusion — nothing is prefilled. Bold, italic, underline, highlight, text colour and alignment are supported. The text is preserved in the review preview, the PDF and the saved report.
            </p>
          </CardContent>
        </Card>

        {/* ─── 2. OBSERVATION ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">2. Observation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <RichTextArea
              value={form.observation}
              onChange={(v) => updateForm({ observation: v })}
              placeholder="Enter observations (multiple lines and paragraphs are supported)"
              rows={6}
              showAlignButtons
            />
          </CardContent>
        </Card>

        {/* ─── 3. TUBE DETAILS — FIXED labels + editable values ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3. Tube Details</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border text-sm">
                <tbody>
                  {BORESCOPE_TUBE_DETAIL_FIELDS.map((f) => (
                    <tr key={f.key}>
                      {/* FIXED field label — read-only, never editable */}
                      <td className="w-56 select-none border bg-[#f1f4f9] px-3 py-2 text-sm font-semibold">{f.label}</td>
                      <td className="border px-1 py-1">
                        <Input
                          value={form.tubeDetails[f.key]}
                          onChange={(e) => updateForm({ tubeDetails: { ...form.tubeDetails, [f.key]: e.target.value } })}
                          className="h-8 text-sm"
                          placeholder={`Enter ${f.label.toLowerCase()}`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              The field labels are fixed (they cannot be renamed, deleted or modified) — only the value cells accept input.
            </p>
          </CardContent>
        </Card>

        {/* ─── 4. INSPECTION INSTRUMENT USED — FIXED labels + editable values ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">4. Inspection Instrument Used</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border text-sm">
                <tbody>
                  {BORESCOPE_INSTRUMENT_FIELDS.map((f) => (
                    <tr key={f.key}>
                      <td className="w-56 select-none border bg-[#f1f4f9] px-3 py-2 text-sm font-semibold">{f.label}</td>
                      <td className="border px-1 py-1">
                        <Input
                          value={form.instrument[f.key]}
                          onChange={(e) => updateForm({ instrument: { ...form.instrument, [f.key]: e.target.value } })}
                          className="h-8 text-sm"
                          placeholder={`Enter ${f.label.toLowerCase()}`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              The field labels are fixed — only the value cells accept input.
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button variant="ghost" onClick={() => void saveTableNow("Results & Tube Tables")} disabled={saving || !!savingTable}>
            {savingTable === "Results & Tube Tables" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // ═══ STEP 3 — SECTION 5 (TUBE LAYOUT) + SECTION 6 (TUBE SECTIONS) ═══
  function renderStep3() {
    return (
      <div className="space-y-4">
        {/* ─── 5. PHOTOGRAPHS – TUBE LAYOUT ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">5. Photographs – Tube Layout</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div
              className="border-2 border-dashed border-zinc-300 rounded-md p-6 text-center cursor-pointer hover:border-amber-400 transition-colors"
              onDragOver={(e) => { e.preventDefault(); }}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files) onLayoutFiles(e.dataTransfer.files);
              }}
              onClick={() => {
                const input = document.createElement("input");
                input.type = "file";
                input.accept = "image/jpeg,image/png,image/webp,image/gif";
                input.onchange = (e) => {
                  const target = e.target as HTMLInputElement;
                  if (target.files) onLayoutFiles(target.files);
                };
                input.click();
              }}
            >
              <Camera className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
              <p className="text-sm text-muted-foreground">
                Drag and drop the tube layout photograph here, or click to select a file from your computer
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                ONE image — JPEG, PNG, WebP, GIF — max 10 MB — printed aspect-preserved on its own section page
              </p>
            </div>
            {layoutPhotoId && (
              <div className="max-w-xs border rounded-md overflow-hidden">
                <div className="relative aspect-video bg-zinc-100">
                  <AuthImage
                    src={editingId ? `/api/borescope/${editingId}/photos/${layoutPhotoId.id}` : ""}
                    alt="Tube layout"
                    className="w-full h-full object-cover"
                  />
                  <button
                    onClick={() => void removePhoto("TUBE_LAYOUT", layoutPhotoId.id)}
                    className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 hover:bg-red-700 z-10"
                    title="Remove tube layout photograph"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
                <p className="p-1.5 text-[10px] text-muted-foreground truncate" title={layoutPhotoId.fileName}>
                  {layoutPhotoId.fileName}
                </p>
              </div>
            )}
            <p className="text-xs text-muted-foreground">Uploading again replaces the tube layout photograph.</p>
          </CardContent>
        </Card>

        {/* ─── 6. BORESCOPE REPORT — per-tube subsections ─── */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <CardTitle className="text-base">6. Borescope Report — Tube Sections ({form.tubes.length})</CardTitle>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Subsection numbers and the “Row N – Xth Tube” headings are generated automatically. Row and tube positions are editable; add or remove tube entries as required.
                </p>
              </div>
              <Button size="sm" onClick={addTube}>
                <Plus className="mr-1 h-4 w-4" /> Add Tube (+)
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {form.tubes.map((tube, idx) => {
              const tubePhotos = tube.photos
                .map((pid) => photoMeta[pid])
                .filter((p): p is BorescopePhotoMeta => Boolean(p));
              return (
                <div key={tube.id} className="rounded-md border p-3 space-y-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="outline" className="border-teal-500 text-teal-700 text-xs">
                      6.{idx + 1}
                    </Badge>
                    <span className="text-sm font-semibold">{borescopeTubeTitle(tube)}</span>
                    <div className="ml-auto flex items-center gap-2">
                      <label className="flex items-center gap-1 text-xs text-muted-foreground">
                        Row
                        <Input
                          value={tube.row}
                          onChange={(e) => patchTube(tube.id, { row: e.target.value.replace(/[^0-9]/g, "") })}
                          className="h-7 w-16 text-sm"
                          inputMode="numeric"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-xs text-muted-foreground">
                        Tube
                        <Input
                          value={tube.tube}
                          onChange={(e) => patchTube(tube.id, { tube: e.target.value.replace(/[^0-9]/g, "") })}
                          className="h-7 w-16 text-sm"
                          inputMode="numeric"
                        />
                      </label>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 border-red-300 text-red-600"
                        onClick={() => removeTube(tube.id)}
                        disabled={form.tubes.length <= 1}
                        title={form.tubes.length <= 1 ? "The report keeps at least one tube section" : "Remove this tube section"}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                  <TubePhotoPool
                    tube={tube}
                    tubeNo={idx + 1}
                    photos={tubePhotos}
                    reportId={editingId}
                    onFiles={(t, files) => queueOrUpload("TUBE", files, t.id)}
                    onRemove={(t, photoId) => void removePhoto("TUBE", photoId, t.id)}
                    onReplace={(t, photoId, file) => { if (editingId) void uploadOne("TUBE", file, editingId, photoId, t.id); }}
                  />
                </div>
              );
            })}
          </CardContent>
        </Card>

        {/* ─── 7. INSPECTION PHOTOGRAPHS — general gallery (six per page) ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">7. Inspection Photographs ({galleryPhotos.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              General inspection photographs — laid out six per page (two per row, three rows) in the PDF/Word export,
              with automatic “Figure N” captions. Upload JPEG, PNG, WebP or GIF (max 10 MB each). Captions are optional.
            </p>
            <div
              className="border-2 border-dashed border-zinc-300 rounded-md p-3 text-center cursor-pointer hover:border-amber-400 transition-colors"
              onDragOver={(e) => { e.preventDefault(); }}
              onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files) onGalleryFiles(e.dataTransfer.files); }}
              onClick={() => {
                const input = document.createElement("input");
                input.type = "file";
                input.accept = "image/jpeg,image/png,image/webp,image/gif";
                input.multiple = true;
                input.onchange = (e) => { const t = e.target as HTMLInputElement; if (t.files) onGalleryFiles(t.files); };
                input.click();
              }}
            >
              <Camera className="mx-auto h-5 w-5 text-muted-foreground mb-1" />
              <p className="text-xs text-muted-foreground">Drag and drop photographs here, or click to select files</p>
            </div>
            {galleryPhotos.length > 0 && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {galleryPhotos.map((photo) => (
                  <div key={photo.id} className="border rounded-md overflow-hidden">
                    <div className="relative aspect-video bg-zinc-100">
                      <AuthImage
                        src={editingId ? `/api/borescope/${editingId}/photos/${photo.id}` : ""}
                        alt={photo.fileName}
                        className="w-full h-full object-cover"
                      />
                      <button
                        onClick={() => removeGalleryPhoto(photo.id)}
                        className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 hover:bg-red-700 z-10"
                        title="Remove photograph"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="p-1.5 space-y-1">
                      <p className="text-[10px] text-muted-foreground truncate" title={photo.fileName}>{photo.fileName}</p>
                      <input
                        type="text"
                        className="h-6 w-full rounded border bg-background px-1 text-[10px]"
                        placeholder="Caption (optional)"
                        value={photo.caption ?? ""}
                        onChange={(e) => setPhotoCaption(photo.id, e.target.value)}
                        title="Optional caption printed beside this photograph"
                      />
                      <label className="block cursor-pointer">
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          onChange={(e) => { const f = e.target.files?.[0]; if (f) replaceGalleryPhoto(photo.id, f); e.currentTarget.value = ""; }}
                        />
                        <span className="inline-flex h-6 w-full cursor-pointer items-center justify-center rounded border bg-background text-[10px] font-medium hover:bg-muted">Replace</span>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* ─── 8. ORIGINAL HOSE SCOPE DATA (migrated reports only) ─── */}
        {form.legacyHoseScope ? (
          <Card>
            <CardHeader><CardTitle className="text-base">Original Hose Scope Data (migrated)</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs text-amber-700">
                This report was consolidated from the former Hose Scope module. Its original front-page fields and
                Hose Inspection Details rows are preserved read-only below (and in the PDF/Word export as a legacy
                appendix) — no data has been lost.
              </p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {([
                  ["Equipment Description", form.legacyHoseScope.equipmentDescription],
                  ["Equipment ID No.", form.legacyHoseScope.equipmentIdNo],
                  ["Unit Name", form.legacyHoseScope.unitName],
                  ["Service Medium", form.legacyHoseScope.serviceMedium],
                  ["Hose Type", form.legacyHoseScope.hoseType],
                  ["Hose Size", form.legacyHoseScope.hoseSize],
                  ["Manufacturer", form.legacyHoseScope.manufacturer],
                  ["Reference Standard", form.legacyHoseScope.referenceStandard],
                ] as Array<[string, string]>).map(([l, v]) => (
                  <div key={l} className="space-y-1">
                    <Label className="text-xs font-semibold text-zinc-700">{l}</Label>
                    <div className="rounded-md border bg-zinc-50 px-2 py-1 text-sm text-zinc-800">{(v ?? "").trim() || "—"}</div>
                  </div>
                ))}
              </div>
              {form.legacyHoseScope.rows.length > 0 ? (
                <div>
                  <Label className="text-xs font-semibold text-zinc-700">Hose Inspection Details</Label>
                  <div className="mt-1 overflow-x-auto rounded-md border">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-[#f1f4f9]">
                          {["Tube No.", "Serial No.", "Length (m)", "Qty", "Bore Dia (mm)", "Result", "Remarks"].map((h) => (
                            <th key={h} className="border-b px-2 py-1 text-left font-semibold">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {form.legacyHoseScope.rows.map((r) => (
                          <tr key={r.id} className="bg-white">
                            <td className="border-b px-2 py-1">{r.tubeNo || "—"}</td>
                            <td className="border-b px-2 py-1">{r.serialNo || "—"}</td>
                            <td className="border-b px-2 py-1">{r.lengthM || "—"}</td>
                            <td className="border-b px-2 py-1">{r.qty || "—"}</td>
                            <td className="border-b px-2 py-1">{r.boreDiaMm || "—"}</td>
                            <td className="border-b px-2 py-1">{r.result || "—"}</td>
                            <td className="border-b px-2 py-1">{r.remarks || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
              {(form.legacyHoseScope.tubeLayoutNote ?? "").trim() || (form.legacyHoseScope.photoNote ?? "").trim() ? (
                <div className="space-y-2">
                  {(form.legacyHoseScope.tubeLayoutNote ?? "").trim() ? (
                    <div className="space-y-1">
                      <Label className="text-xs font-semibold text-zinc-700">Tube Layout Note</Label>
                      <p className="text-sm text-zinc-800">{form.legacyHoseScope.tubeLayoutNote}</p>
                    </div>
                  ) : null}
                  {(form.legacyHoseScope.photoNote ?? "").trim() ? (
                    <div className="space-y-1">
                      <Label className="text-xs font-semibold text-zinc-700">Photo Note</Label>
                      <p className="text-sm text-zinc-800">{form.legacyHoseScope.photoNote}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>
        ) : null}

        {/* ─── Front-page signature scans (cover sign-off) ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Front-Page Sign-Off Scans</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-3 text-xs text-muted-foreground">
              Optional signature scans for the cover sign-off (Prepared By / Reviewed By / Approved By) — re-uploading replaces the scan.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {([
                ["Prepared By", "SIGN_PREPARED"],
                ["Reviewed By", "SIGN_REVIEWED"],
                ["Approved By", "SIGN_APPROVED"],
              ] as Array<[string, string]>).map(([label, cat]) => {
                const scan = Object.values(photoMeta).find((p) => p.category === cat);
                return (
                  <div key={cat} className="border rounded-md p-3 space-y-2">
                    <Label className="text-xs font-semibold">{label}</Label>
                    {scan ? (
                      <div className="relative h-16 rounded border bg-white overflow-hidden">
                        <AuthImage
                          src={editingId ? `/api/borescope/${editingId}/photos/${scan.id}` : ""}
                          alt={label}
                          className="w-full h-full object-contain"
                        />
                        <button
                          onClick={() => void removePhoto(cat, scan.id)}
                          className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 hover:bg-red-700 z-10"
                          title="Remove signature"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ) : (
                      <div className="h-16 rounded border border-dashed border-zinc-300 flex items-center justify-center text-[11px] text-muted-foreground">
                        No signature uploaded
                      </div>
                    )}
                    <label className="block cursor-pointer">
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) queueOrUpload(cat, [f]);
                          e.currentTarget.value = "";
                        }}
                      />
                      <span className="inline-flex h-7 w-full cursor-pointer items-center justify-center rounded border bg-background text-xs font-medium hover:bg-muted">
                        {scan ? "Replace" : "Upload signature"}
                      </span>
                    </label>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button variant="ghost" onClick={() => void saveTableNow("Tube Layout & Tube Sections")} disabled={saving || !!savingTable}>
            {savingTable === "Tube Layout & Tube Sections" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => { void saveTableNow("Tube Layout & Tube Sections").then(() => openReview()); }} disabled={saving || !!savingTable}>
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
            {selectedBorescopeReportId ? "Edit Borescope Inspection Report" : "New Borescope Inspection Report"}
          </h1>
          <Badge variant="outline" className="border-amber-500 text-amber-700 text-xs">
            Borescope Inspection Report
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Cover page, automatic table of contents, the two fixed-label tables, the tube layout photograph and one image section per tube — in the reference document's order.
        </p>
      </div>

      {/* ─── Step indicator — the SAME circular presentation as the other modules ─── */}
      <div className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 flex-wrap">
        <ClickableSteps
          steps={BORESCOPE_STEPS.map((label, i) => ({ num: i + 1, label }))}
          step={step}
          onSelect={setStep}
        />
        <span className="ml-auto text-xs text-muted-foreground">
          Step {step} of {BORESCOPE_STEPS.length} — {BORESCOPE_STEPS[step - 1]}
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
    </div>
  );
}
