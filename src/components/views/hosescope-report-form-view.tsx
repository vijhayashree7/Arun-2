"use client";

// ─── Hose Scope Inspection report form ───
// TWELFTH main report module. Reuses the standard ArunTech report
// conventions end to end — the same Step indicator, the same logo banner
// (ArunTech logo permanently fixed on the LEFT, client logo auto-populated
// from the existing client-logo mapping on the right), the same Report
// Header card (editable report number + the standard client dropdown), the
// same Primary Inspection Photograph slot, the same sign-off block
// (Prepared By / Reviewed By / Approved By — Name, Designation, Signature,
// Date), the same sticky footer actions (Save Draft / Proceed / Open for
// Review) and the same photo storage model. No other module is touched.
//
// Steps:
//   1  Report Details & Cover Sign-Off — cover page content
//   2  Hose Inspection Details — unlimited rows via "Add Row (+)";
//      numeric-only measurement fields; FIXED unit "m" beside Length and
//      "mm" beside Bore Dia (the unit is not editable, not part of the
//      number)
//   3  Tube Layout & Photographs — exactly ONE replaceable tube-layout
//      image + the inspection photograph gallery (the PDF lays it out six
//      per page, two per row, with automatic Figure captions)
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, Camera, ImagePlus, Loader2, Pencil, Plus, Save, Trash2, X,
} from "lucide-react";
import { toast } from "sonner";
import { useAutosave, readAutosaveBackup } from "@/hooks/use-autosave";
import { AutosaveStatus } from "@/components/autosave-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { AuthImage } from "@/components/auth-image";
import { apiFetch } from "@/lib/api-client";
import { useAppStore } from "@/lib/store";
import { resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  defaultHoseScopeFormState,
  hoseScopeNumericOnly,
  makeHoseScopeRow,
  HOSE_SCOPE_RESULT_OPTIONS,
  type HoseScopeFormState,
  type HoseScopeRow,
} from "@/lib/hosescope-form";

const HOSE_SCOPE_STEPS = [
  "Report Details & Cover Sign-Off",
  "Hose Inspection Details",
  "Tube Layout & Photographs",
];

interface HoseScopeReportRecord {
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
  approvedAt?: string | null;
  client?: { id: string; name: string };
  plant?: { id: string; name: string; location: string | null } | null;
  photos?: Array<{ id: string; fileName: string; category: string; caption: string | null }>;
}

interface ClientOption {
  id: string;
  name: string;
  logoPath?: string | null;
  metro?: boolean;
  plants: Array<{ id: string; name: string; location: string | null }>;
}

interface PhotoRow {
  id: string;
  fileName: string;
  category: string;
  caption: string;
}

// ─── Numeric-only measurement input ───
// Rejects alphabetic characters and arbitrary text at every keystroke,
// strips letters from pasted text (the paste is never silently accepted),
// and renders the FIXED unit (e.g. "m" for Length, "mm" for Bore Dia) as a
// non-editable suffix box beside the number. The unit is never combined
// with the editable value — the stored value is digits only.
function HoseNumericInput({ value, onChange, unit, placeholder, className }: {
  value: string;
  onChange: (v: string) => void;
  unit?: string;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className="flex w-full items-stretch">
      <Input
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(hoseScopeNumericOnly(e.target.value))}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text");
          if (text && /[^0-9.]/.test(text)) {
            e.preventDefault();
            const el = e.currentTarget;
            const start = el.selectionStart ?? value.length;
            const next = value.slice(0, start) + hoseScopeNumericOnly(text) + value.slice(el.selectionEnd ?? start);
            onChange(hoseScopeNumericOnly(next));
          }
        }}
        placeholder={placeholder}
        className={`text-sm ${unit ? "rounded-r-none border-r-0" : ""} ${className ?? ""}`}
      />
      {unit ? (
        <span className="inline-flex min-w-[38px] items-center justify-center rounded-r-md border border-input bg-zinc-100 px-2 text-sm font-semibold text-zinc-600">
          {unit}
        </span>
      ) : null}
    </div>
  );
}

// Caption persistence — PUT immediately on blur (the photo record owns the
// caption; the PDF reads the same field).
async function persistCaption(reportId: string | null, photoId: string, caption: string) {
  if (!reportId) return;
  try {
    await apiFetch(`/api/hosescope/${reportId}/photos/${photoId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caption }),
    });
  } catch {
    // Silent — retried on the next blur (same behaviour as the Vessel /
    // Hardness caption inputs).
  }
}

// ─── Single-image slot (front-page inspection photograph / tube layout) ───
// Exactly ONE image: re-upload replaces it, Remove clears it. The preview
// keeps the original aspect ratio (object-contain) — never stretched.
function SinglePhotoSlot({ title, description, reportId, photo, localPreview, onFiles, onRemove, onCaption, onCaptionBlur, acceptCaption }: {
  title: string;
  description: string;
  reportId: string | null;
  photo: PhotoRow | null;
  localPreview: string | null;
  onFiles: (files: FileList | File[]) => void;
  onRemove: () => void;
  onCaption?: (v: string) => void;
  onCaptionBlur?: () => void;
  acceptCaption?: boolean;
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
            className="hidden"
            onChange={(e) => { if (e.target.files?.length) onFiles(e.target.files); e.target.value = ""; }}
          />
          <Button size="sm" asChild>
            <span><ImagePlus className="mr-2 h-4 w-4" />{photo || localPreview ? "Replace" : "Upload"} Image</span>
          </Button>
        </label>
      </div>
      <div
        className="flex min-h-[160px] items-center justify-center rounded-md border-2 border-dashed border-zinc-300 bg-zinc-50 p-3"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files?.length) onFiles(e.dataTransfer.files); }}
      >
        {photo && reportId ? (
          <AuthImage
            src={`/api/hosescope/${reportId}/photos/${photo.id}`}
            alt={photo.caption || photo.fileName}
            className="max-h-64 max-w-full object-contain"
          />
        ) : localPreview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={localPreview} alt="Selected image" className="max-h-64 max-w-full object-contain" />
        ) : (
          <span className="text-xs text-zinc-500">Exactly one image — drag &amp; drop or click “Upload Image”. Re-uploading replaces it.</span>
        )}
      </div>
      {photo && (photo.caption !== undefined) && acceptCaption && onCaption ? (
        <div className="space-y-1">
          <Label className="text-xs">Caption</Label>
          <Input
            value={photo.caption}
            onChange={(e) => onCaption(e.target.value)}
            onBlur={onCaptionBlur}
            placeholder="Caption (optional)"
            className="h-8 text-sm"
          />
        </div>
      ) : null}
      {(photo || localPreview) && (
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-muted-foreground truncate max-w-[60%]" title={photo?.fileName}>
            {photo?.fileName ?? "Unsaved image — stored on the first save"}
          </span>
          <Button size="sm" variant="ghost" className="h-7 text-xs text-red-600" onClick={onRemove}>
            <Trash2 className="mr-1 h-3.5 w-3.5" /> Remove
          </Button>
        </div>
      )}
    </div>
  );
}

export function HoseScopeReportFormView() {
  const { openHoseScopeReport, setView, goToMyDashboard, refresh, user } = useAppStore();
  const { editingHoseScopeReportId: editingId, setEditingHoseScopeReportId } = useAppStore();
  // Normal users get an auto-generated report number; admins may type one.
  const isAdminUser = user?.dashboardRole === "ADMIN";
  const [report, setReport] = useState<HoseScopeReportRecord | null>(null);
  const [form, setForm] = useState<HoseScopeFormState>(defaultHoseScopeFormState());
  const [photos, setPhotos] = useState<Record<string, PhotoRow[]>>({
    PRIMARY: [],
    TUBE_LAYOUT: [],
    PHOTO: [],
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

  // unsaved-image local previews (flushed to the server at first save)
  const [localPrimary, setLocalPrimary] = useState<File | null>(null);
  const [localPrimaryPreview, setLocalPrimaryPreview] = useState<string | null>(null);
  const [localLayout, setLocalLayout] = useState<File | null>(null);
  const [localLayoutPreview, setLocalLayoutPreview] = useState<string | null>(null);

  // wizard + saves
  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [clients, setClients] = useState<ClientOption[]>([]);
  const pendingUploads = useRef<Array<{ category: string; file: File }>>([]);

  const updateForm = useCallback((patch: Partial<HoseScopeFormState>) => {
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

  // Hose Scope uses the normal client master only (the same records the
  // Piping / Vessel / Tank dropdowns offer); Metro-specific clients are
  // excluded. A saved client stays visible so reopening preserves it.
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
        const r = await apiFetch<HoseScopeReportRecord>(`/api/hosescope/${editingId}`);
        setReport(r);
        setReportNumber(r.reportNumber);
        setClientId(r.clientId);
        setPlantId(r.plantId ?? "");
        setLocation(r.location ?? "");
        setInspectionDate((r.inspectionDate ?? "").slice(0, 10));
        setInspectorName(r.inspectorName ?? "");
        setApprovedAt(r.approvedAt ?? null);
        const loadedForm: HoseScopeFormState = r.formState
          ? { ...defaultHoseScopeFormState(), ...(JSON.parse(r.formState) as HoseScopeFormState) }
          : defaultHoseScopeFormState();
        setForm(loadedForm);
        setReportStatus(r.status ?? null);
        const serverSnap = JSON.stringify({ form: loadedForm, reportNumber: r.reportNumber, location: r.location ?? "", inspectionDate: (r.inspectionDate ?? "").slice(0, 10), inspectorName: r.inspectorName ?? "" });
        autosave.setBaseline(serverSnap);
        const backup = readAutosaveBackup(`aruntech:autosave:hosescope:${r.id}`);
        if (backup && backup.ts > Date.parse((r as { updatedAt?: string }).updatedAt ?? "") && backup.snapshot !== serverSnap) {
          try {
            const parsed = JSON.parse(backup.snapshot) as { form?: unknown; reportNumber?: string; location?: string; inspectionDate?: string; inspectorName?: string };
            if (parsed.reportNumber !== undefined) setReportNumber(parsed.reportNumber);
            if (parsed.location !== undefined) setLocation(parsed.location);
            if (parsed.inspectionDate !== undefined) setInspectionDate(parsed.inspectionDate.slice(0, 10));
            if (parsed.inspectorName !== undefined) setInspectorName(parsed.inspectorName);
            setForm({ ...defaultHoseScopeFormState(), ...(parsed.form as HoseScopeFormState ?? {}) });
            toast.success(`Recovered unsaved changes from ${new Date(backup.ts).toLocaleTimeString()} — saved automatically.`);
          } catch { /* corrupted backup — ignore */ }
        }
        const pools: Record<string, PhotoRow[]> = {
          PRIMARY: [], TUBE_LAYOUT: [], PHOTO: [], SIGN_PREPARED: [], SIGN_REVIEWED: [], SIGN_APPROVED: [],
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);

  // ── save: POST creates, PUT updates ──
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
        const created = await apiFetch<HoseScopeReportRecord>("/api/hosescope", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        id = created.id;
        setReportNumber(created.reportNumber);
        setEditingHoseScopeReportId(id);
        if (!quiet) toast.success("Hose Scope report created");
      } else {
        await apiFetch(`/api/hosescope/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!quiet) toast.success("Saved");
      }
      // Flush queued single-image selections from before the first save.
      if (id) {
        if (localPrimary) { await uploadOne("PRIMARY", localPrimary, id); setLocalPrimary(null); setLocalPrimaryPreview(null); }
        if (localLayout) { await uploadOne("TUBE_LAYOUT", localLayout, id); setLocalLayout(null); setLocalLayoutPreview(null); }
      }
      if (pendingUploads.current.length > 0 && id) {
        const queued = pendingUploads.current;
        pendingUploads.current = [];
        for (const u of queued) await uploadOne(u.category, u.file, id);
        if (!quiet) toast.success(`Uploaded ${queued.length} queued image${queued.length > 1 ? "s" : ""}`);
      }
      refresh();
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
    storageKey: editingId ? `aruntech:autosave:hosescope:${editingId}` : null,
    debounceMs: 1200,
  });

  // ── per-section save: persist without navigating ──
  const [savingTable, setSavingTable] = useState<string | null>(null);
  async function saveTableNow(label: string) {
    setSavingTable(label);
    try {
      const id = editingId ?? (await saveHeader());
      if (!id) return;
      await apiFetch(`/api/hosescope/${id}`, {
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
      const res = await fetch(`/api/hosescope/${reportId}/photos`, {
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
      await apiFetch(`/api/hosescope/${editingId}/photos/${photoId}`, { method: "DELETE" });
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
      if (editingId) {
        void uploadOne(category, f, editingId);
      } else {
        pendingUploads.current.push({ category, file: f });
      }
    }
    if (!editingId) {
      toast.info(`${Array.from(files).length} image(s) kept — fill Report Number, Client and Plant Location, then Save Draft to store them.`);
    }
  }

  // ── single-image slots: replacement replaces the stored record in place ──
  async function replaceSingle(category: string, file: File) {
    if (!editingId) {
      if (category === "PRIMARY") { setLocalPrimary(file); setLocalPrimaryPreview(URL.createObjectURL(file)); }
      else { setLocalLayout(file); setLocalLayoutPreview(URL.createObjectURL(file)); }
      toast.info("Image kept — fill Report Number, Client and Plant Location, then Save Draft to store it.");
      return;
    }
    const existing = (photos[category] ?? [])[0];
    await uploadOne(category, file, editingId, existing?.id);
  }

  async function removeSingle(category: string) {
    if (!editingId) {
      if (category === "PRIMARY") { setLocalPrimary(null); setLocalPrimaryPreview(null); }
      else { setLocalLayout(null); setLocalLayoutPreview(null); }
      return;
    }
    const existing = (photos[category] ?? [])[0];
    if (existing) await removePhoto(category, existing.id);
  }

  // ── table rows ──
  function addRow() {
    updateForm({ rows: [...form.rows, makeHoseScopeRow()] });
  }
  function removeRow(rowId: string) {
    const rows = form.rows.filter((r) => r.id !== rowId);
    updateForm({ rows: rows.length ? rows : [makeHoseScopeRow()] });
  }
  function updateRow(rowId: string, patch: Partial<HoseScopeRow>) {
    updateForm({ rows: form.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)) });
  }

  // ── wizard navigation ──
  async function proceedToNext() {
    const id = await saveHeader();
    if (!id) return;
    setStep((s) => Math.min(s + 1, HOSE_SCOPE_STEPS.length));
  }

  async function backToPrevious() {
    setStep((s) => Math.max(s - 1, 1));
  }

  // Open for Review — saves everything first, then opens the standard
  // preview / review surface (the same PdfPagePreview the other modules
  // use). The employee can always return via Edit.
  async function openReview() {
    const id = await saveHeader();
    if (!id) return;
    openHoseScopeReport(id);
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
      {/* ─── Page header — the standard form header (back + title) ─── */}
      <div className="flex items-center gap-3">
        <Button variant="ghost" onClick={() => { setEditingHoseScopeReportId(null); setView("pipeline-reports"); }}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to Reports
        </Button>
        <h1 className="text-lg font-bold tracking-tight">Hose Scope Inspection Report</h1>
        {report ? (
          <span className="text-xs text-muted-foreground">
            {report.reportNumber} · {report.status} · Rev {report.revisionNumber}
          </span>
        ) : null}
      </div>
      {error ? <div className="text-sm text-red-600">{error}</div> : null}

      {/* ─── Step indicator — the same markup as the other modules ─── */}
      <div className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 flex-wrap">
        {HOSE_SCOPE_STEPS.map((label, i) => {
          const n = i + 1;
          const active = step === n;
          return (
            <button
              key={label}
              type="button"
              onClick={() => setStep(n)}
              className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${active ? "border-amber-500 bg-amber-50 text-amber-800" : "border-zinc-300 bg-white text-zinc-600"}`}
            >
              <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${active ? "bg-amber-500 text-white" : "bg-zinc-300 text-white"}`}>{n}</span>
              {label}
            </button>
          );
        })}
        <span className="ml-auto text-xs text-muted-foreground">
          Step {step} of {HOSE_SCOPE_STEPS.length} — {HOSE_SCOPE_STEPS[step - 1]}
        </span>
      </div>

      {step === 1 && renderStep1()}
      {step === 2 && renderStep2()}
      {step === 3 && renderStep3()}

      {/* ─── Standard sticky footer — Save Draft / navigation / Open for
          Review, shared layout with the other report forms ─── */}
      <div className="sticky bottom-0 z-40 -mx-4 border-t bg-background/95 px-4 py-2 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          {step > 1 && (
            <Button variant="ghost" onClick={backToPrevious} disabled={saving}>
              <ArrowLeft className="mr-2 h-4 w-4" /> Previous Page
            </Button>
          )}
          <Button variant="ghost" onClick={() => void saveHeader()} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save Draft
          </Button>
          {step < HOSE_SCOPE_STEPS.length ? (
            <Button onClick={() => void proceedToNext()} disabled={saving}>
              Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          ) : (
            <Button onClick={() => void openReview()} disabled={saving}>
              <Camera className="mr-2 h-4 w-4" /> Open for Review
            </Button>
          )}
          {savingTable ? <span className="text-xs text-muted-foreground">Saving {savingTable}…</span> : null}
        </div>
      </div>
    </div>
  );

  // ═══ STEP 1 — COVER: report header, details, inspection photo, sign-off ═══
  function renderStep1() {
    const selectedClient = selectableClients.find((c) => c.id === clientId);
    return (
      <div className="space-y-4">
        {/* ─── LOGO BANNER — ArunTech logo LEFT (fixed), client logo RIGHT
            (auto from the selected client via the existing mapping) ─── */}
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
                placeholder="e.g. HS/001 — type your own report number"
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
              <Input value={inspectorName} onChange={(e) => setInspectorName(e.target.value)} placeholder="e.g. Akhil" className="text-sm" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Front-Page Details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-2 sm:col-span-2">
              <Label>Equipment Name / Description</Label>
              <Input value={form.equipmentDescription} onChange={(e) => updateForm({ equipmentDescription: e.target.value })} placeholder="e.g. HYDRAULIC HOSE ASSEMBLY LINE 2" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Equipment Identification No.</Label>
              <Input value={form.equipmentIdNo} onChange={(e) => updateForm({ equipmentIdNo: e.target.value })} placeholder="e.g. HZ-118" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Unit Name</Label>
              <Input value={form.unitName} onChange={(e) => updateForm({ unitName: e.target.value })} placeholder="e.g. VPT" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Service / Medium</Label>
              <Input value={form.serviceMedium} onChange={(e) => updateForm({ serviceMedium: e.target.value })} placeholder="e.g. Hydraulic Oil" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Hose Type</Label>
              <Input value={form.hoseType} onChange={(e) => updateForm({ hoseType: e.target.value })} placeholder="e.g. Wire Braided" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Hose Size</Label>
              <Input value={form.hoseSize} onChange={(e) => updateForm({ hoseSize: e.target.value })} placeholder="e.g. 1/2 inch" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Manufacturer</Label>
              <Input value={form.manufacturer} onChange={(e) => updateForm({ manufacturer: e.target.value })} placeholder="e.g. Parker" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Reference Standard</Label>
              <Input value={form.referenceStandard} onChange={(e) => updateForm({ referenceStandard: e.target.value })} placeholder="e.g. ISO 6803" className="text-sm" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Inspection Photograph (front page)</CardTitle>
          </CardHeader>
          <CardContent>
            <SinglePhotoSlot
              title="Primary Inspection Photograph"
              description="Exactly one photograph, shown on the report's first page. Re-uploading replaces it."
              reportId={editingId ?? null}
              photo={(photos.PRIMARY ?? [])[0] ?? null}
              localPreview={localPrimaryPreview}
              onFiles={(files) => {
                const f = Array.from(files)[0];
                if (f) void replaceSingle("PRIMARY", f);
              }}
              onRemove={() => void removeSingle("PRIMARY")}
              onCaption={(v) => setPhotos((ps) => ({ ...ps, PRIMARY: (ps.PRIMARY ?? []).map((x) => ({ ...x, caption: v })) }))}
              onCaptionBlur={() => {
                const p = (photos.PRIMARY ?? [])[0];
                if (p) void persistCaption(editingId ?? null, p.id, p.caption);
              }}
              acceptCaption
            />
          </CardContent>
        </Card>

        {/* ─── SIGN-OFF — the same block as the other ArunTech reports ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sign-Off (cover page)</CardTitle>
          </CardHeader>
          <CardContent>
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
                        <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden"
                          onChange={(e) => { if (e.target.files?.length) queueOrUpload(s.cat, e.target.files); e.target.value = ""; }} />
                        <Button size="sm" variant="outline" asChild>
                          <span><Pencil className="mr-1.5 h-3.5 w-3.5" />{sigPhoto ? "Replace" : "Upload"} Signature</span>
                        </Button>
                      </label>
                    </div>
                    {sigPhoto && editingId && (
                      <div className="flex items-center gap-2">
                        <div className="relative h-10 w-32 rounded border bg-zinc-50">
                          <AuthImage
                            src={`/api/hosescope/${editingId}/photos/${sigPhoto.id}`}
                            alt="Signature"
                            className="h-full w-full object-contain"
                          />
                          <button
                            onClick={() => void removePhoto(s.cat, sigPhoto.id)}
                            className="absolute -top-1.5 -right-1.5 rounded-full bg-red-600 p-0.5 text-white hover:bg-red-700"
                            title="Remove signature"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <Label className="text-xs">Name</Label>
                      <Input
                        value={sig.name}
                        onChange={(e) => updateForm({ [s.key]: { ...sig, name: e.target.value } } as Partial<HoseScopeFormState>)}
                        placeholder="e.g. Akhil"
                        className="text-sm"
                      />
                      <Label className="text-xs">Designation</Label>
                      <Input
                        value={sig.designation}
                        onChange={(e) => updateForm({ [s.key]: { ...sig, designation: e.target.value } } as Partial<HoseScopeFormState>)}
                        placeholder="e.g. NDT Technician"
                        className="text-sm"
                      />
                      <Label className="text-xs">Date</Label>
                      {s.key === "signApproved" ? (
                        <div className="flex h-9 w-full items-center rounded-md border bg-zinc-50 px-3 text-sm text-zinc-600">
                          {approvedAt
                            ? new Date(approvedAt).toLocaleDateString("en-GB")
                            : <span className="text-zinc-400">Auto-filled on admin approval</span>}
                        </div>
                      ) : (
                        <Input
                          type="date"
                          value={sig.date ? sig.date.slice(0, 10) : ""}
                          onChange={(e) => updateForm({ [s.key]: { ...sig, date: e.target.value } } as Partial<HoseScopeFormState>)}
                          className="text-sm"
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ═══ STEP 2 — HOSE INSPECTION DETAILS: Add Row (+) table ═══
  function renderStep2() {
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">Hose Inspection Details</CardTitle>
              {/* Add Row (+) sits ABOVE the table — add as many rows as
                  required; each added row carries its own Remove option. */}
              <Button size="sm" onClick={addRow} disabled={saving}>
                <Plus className="mr-1.5 h-4 w-4" /> Add Row (+)
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-[11px] text-muted-foreground">
              Measurement cells accept numbers only (digits and a decimal point) — letters cannot be typed or pasted.
              Length carries the fixed unit <strong>m</strong> (meters) and Bore Dia the fixed unit <strong>mm</strong>;
              enter the numeric value only.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] border-separate border-spacing-0 text-sm">
                <thead>
                  <tr className="bg-[#f1f4f9]">
                    {[["Sl.No", "w-14"], ["Tube No", "w-24"], ["Serial No", "w-32"], ["Length (m)", "w-36"], ["Qty", "w-20"], ["Bore Dia (mm)", "w-36"], ["Result", "w-32"], ["Remarks", ""], ["", "w-14"]].map(([label, w], i) => (
                      <th key={i} className={`border border-zinc-300 px-2 py-2 text-center text-xs font-semibold text-zinc-700 ${w}`}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {form.rows.map((row, idx) => (
                    <tr key={row.id}>
                      <td className="border border-zinc-300 px-2 py-1 text-center text-xs text-zinc-600">{idx + 1}</td>
                      <td className="border border-zinc-300 px-1 py-1">
                        <HoseNumericInput value={row.tubeNo} onChange={(v) => updateRow(row.id, { tubeNo: v })} placeholder="e.g. 12" />
                      </td>
                      <td className="border border-zinc-300 px-1 py-1">
                        <HoseNumericInput value={row.serialNo} onChange={(v) => updateRow(row.id, { serialNo: v })} placeholder="e.g. 40215" />
                      </td>
                      <td className="border border-zinc-300 px-1 py-1">
                        {/* FIXED unit — the "m" suffix is not editable and
                            never stored as part of the number. */}
                        <HoseNumericInput value={row.lengthM} onChange={(v) => updateRow(row.id, { lengthM: v })} unit="m" placeholder="e.g. 12.5" />
                      </td>
                      <td className="border border-zinc-300 px-1 py-1">
                        <HoseNumericInput value={row.qty} onChange={(v) => updateRow(row.id, { qty: v })} placeholder="e.g. 2" />
                      </td>
                      <td className="border border-zinc-300 px-1 py-1">
                        <HoseNumericInput value={row.boreDiaMm} onChange={(v) => updateRow(row.id, { boreDiaMm: v })} unit="mm" placeholder="e.g. 12.7" />
                      </td>
                      <td className="border border-zinc-300 px-1 py-1">
                        <Select value={row.result} onValueChange={(v) => updateRow(row.id, { result: v })}>
                          <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Result" /></SelectTrigger>
                          <SelectContent>
                            {HOSE_SCOPE_RESULT_OPTIONS.map((r) => (
                              <SelectItem key={r} value={r}>{r}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>
                      <td className="border border-zinc-300 px-1 py-1">
                        <Input value={row.remarks} onChange={(e) => updateRow(row.id, { remarks: e.target.value })} placeholder="—" className="text-sm" />
                      </td>
                      <td className="border border-zinc-300 px-1 py-1 text-center">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-1.5 text-red-600"
                          title={`Remove row ${idx + 1}`}
                          onClick={() => removeRow(row.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={addRow} disabled={saving}>
                <Plus className="mr-1.5 h-3.5 w-3.5" /> Add another row
              </Button>
              <span className="text-xs text-muted-foreground">{form.rows.length} row{form.rows.length === 1 ? "" : "s"} — all rows and their values are saved with the report and printed in the PDF.</span>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ═══ STEP 3 — TUBE LAYOUT (one image) + INSPECTION PHOTOGRAPHS ═══
  function renderStep3() {
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Tube Layout</CardTitle>
          </CardHeader>
          <CardContent>
            <SinglePhotoSlot
              title="Tube Layout Image"
              description="Exactly one image (drawing / layout). It prints on its own PDF page, fitted inside the margins with the original aspect ratio. Re-uploading replaces it."
              reportId={editingId ?? null}
              photo={(photos.TUBE_LAYOUT ?? [])[0] ?? null}
              localPreview={localLayoutPreview}
              onFiles={(files) => {
                const f = Array.from(files)[0];
                if (f) void replaceSingle("TUBE_LAYOUT", f);
              }}
              onRemove={() => void removeSingle("TUBE_LAYOUT")}
            />
            <div className="mt-3 space-y-1.5">
              <Label className="text-xs">Tube Layout Note (optional — printed beneath the image)</Label>
              <Input
                value={form.tubeLayoutNote}
                onChange={(e) => updateForm({ tubeLayoutNote: e.target.value })}
                placeholder="e.g. Layout as marked during inspection — 48 tubes, 4 plugged"
                className="text-sm"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">Inspection Photographs</CardTitle>
              <label className="cursor-pointer">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  multiple
                  className="hidden"
                  onChange={(e) => { if (e.target.files) queueOrUpload("PHOTO", e.target.files); e.target.value = ""; }}
                />
                <Button size="sm" asChild>
                  <span><Camera className="mr-2 h-4 w-4" /> Add Photographs (+)</span>
                </Button>
              </label>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-[11px] text-muted-foreground">
              The PDF lays these out six per page, two per row, with automatic sequential “Figure” captions in upload order.
            </p>
            <div
              className="border-2 border-dashed border-zinc-300 rounded-md p-6 text-center cursor-pointer hover:border-amber-400 transition-colors"
              onDragOver={(e) => { e.preventDefault(); }}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files) queueOrUpload("PHOTO", e.dataTransfer.files);
              }}
              onClick={() => {
                const input = document.createElement("input");
                input.type = "file";
                input.accept = "image/jpeg,image/png,image/webp,image/gif";
                input.multiple = true;
                input.onchange = (e) => {
                  const target = e.target as HTMLInputElement;
                  if (target.files) queueOrUpload("PHOTO", target.files);
                };
                input.click();
              }}
            >
              <Camera className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
              <p className="text-sm text-muted-foreground">
                Drag and drop photographs here, or click to select files from your computer
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                JPEG, PNG, WebP, GIF — max 10 MB each — as many as required
              </p>
            </div>

            {(photos.PHOTO ?? []).length > 0 && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {photos.PHOTO.map((photo, idx) => (
                  <div key={photo.id} className="border rounded-md overflow-hidden">
                    <div className="relative aspect-video bg-zinc-100">
                      <AuthImage
                        src={editingId ? `/api/hosescope/${editingId}/photos/${photo.id}` : ""}
                        alt={photo.caption || photo.fileName}
                        className="w-full h-full object-cover"
                      />
                      <button
                        onClick={() => void removePhoto("PHOTO", photo.id)}
                        className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 hover:bg-red-700 z-10"
                        title="Remove photograph"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="p-2 space-y-1">
                      <p className="text-[11px] font-semibold text-zinc-700">Figure {idx + 1}</p>
                      <Input
                        type="text"
                        className="text-xs h-7"
                        value={photo.caption}
                        onChange={(e) => setPhotos((ps) => ({
                          ...ps,
                          PHOTO: ps.PHOTO.map((p) => (p.id === photo.id ? { ...p, caption: e.target.value } : p)),
                        }))}
                        placeholder="Caption (optional)"
                        onBlur={() => void persistCaption(editingId ?? null, photo.id, photo.caption)}
                      />
                      <span className="text-[10px] text-muted-foreground block truncate" title={photo.fileName}>{photo.fileName}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }
}
