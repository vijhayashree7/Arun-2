"use client";

// Autocomplete for previously saved report values (per-field registry).
import { SuggestInput } from "@/components/ui/suggest-input";

// ─── Metro form shared controls ───
// Small labelled inputs/selects/textareas used by the four Metro report
// forms, plus the persistent photo manager (unlimited gallery) and the
// WPQT dedicated single-photo box. Photos upload straight to the Metro
// photos API (files persisted under storage/photos/ — never browser
// memory), the same architecture the pipeline modules use.
import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, RefreshCw, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiFetch } from "@/lib/api-client";

export interface MetroPhotoItem {
  id: string;
  fileName: string;
  filePath: string;
  caption: string | null;
  category: string;
  sortOrder: number;
}

/**
 * Numeric-only input sanitizer — used by fields that must reject letters
 * and symbols while typing (thickness, pressure, temperature…). Keeps
 * digits and at most one decimal point; strips everything else.
 */
export function sanitizeNumericInput(raw: string): string {
  let s = (raw ?? "").replace(/[^0-9.]/g, "");
  const firstDot = s.indexOf(".");
  if (firstDot !== -1) {
    s = s.slice(0, firstDot + 1) + s.slice(firstDot + 1).replace(/\./g, "");
  }
  return s;
}

/** Labelled date picker (ISO yyyy-mm-dd value, matching the stored dates). */
export function FieldDate({
  label,
  value,
  onChange,
  className,
}: {
  label: string;
  value: string;
  onChange?: (v: string) => void;
  className?: string;
}) {
  return (
    <div className={`space-y-1 ${className ?? ""}`}>
      <Label className="text-xs font-semibold text-zinc-700">{label}</Label>
      <Input
        type="date"
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        className="h-8 text-sm"
      />
    </div>
  );
}

export function FieldInput({
  label,
  value,
  onChange,
  placeholder,
  className,
  type = "text",
  readOnly = false,
  numericOnly = false,
  unit,
  suggest,
  disabled,
}: {
  label: string;
  value: string;
  onChange?: (v: string) => void;
  placeholder?: string;
  className?: string;
  type?: string;
  // Fixed / auto-filled field (e.g. the synchronized Report Header values in
  // General Report Information) — displayed like a field but not editable.
  readOnly?: boolean;
  /** Numeric-only typing — non-numeric characters are stripped on change. */
  numericOnly?: boolean;
  /** Fixed unit rendered as a non-editable suffix (part of the field format). */
  unit?: string;
  /** Suggestion registry key — when set, previously saved values for this
      field are offered in a dropdown while typing (see SuggestInput). */
  suggest?: string;
  disabled?: boolean;
}) {
  return (
    <div className={`space-y-1 ${className ?? ""}`}>
      <Label className="text-xs font-semibold text-zinc-700">{label}</Label>
      <div className="flex items-center gap-1.5">
        <SuggestInput
          field={suggest}
          value={value}
          onChange={(v) => onChange?.(numericOnly ? sanitizeNumericInput(v) : v)}
          placeholder={placeholder}
          readOnly={readOnly}
          disabled={disabled}
          className={`h-8 flex-1 text-sm ${readOnly || disabled ? "cursor-not-allowed bg-zinc-50 text-zinc-600" : ""}`}
        />
        {unit ? (
          <span className="shrink-0 text-[11px] font-semibold text-zinc-500" title="Fixed unit — part of the field format">
            {unit}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Read-only text field that WRAPS instead of clipping — used for the
 * synchronized Client / Report No. values in Report Information. A native
 * <input> hard-clips long company names ("Cem India Projects Limi"); this
 * renders the same field styling as a wrapping block so the complete
 * name is always visible, with the input's exact height and alignment
 * when the text fits on one line.
 */
export function FieldReadOnlyText({
  label,
  value,
  className,
  placeholder,
}: {
  label: string;
  value: string;
  className?: string;
  placeholder?: string;
}) {
  const text = String(value ?? "");
  return (
    <div className={`space-y-1 ${className ?? ""}`}>
      <Label className="text-xs font-semibold text-zinc-700">{label}</Label>
      <div
        className={`flex min-h-8 w-full items-center rounded-md border bg-zinc-50 px-3 py-1.5 text-sm text-zinc-600 cursor-not-allowed break-words whitespace-pre-wrap ${text ? "" : "text-zinc-400"}`}
        title={text}
      >
        {text || placeholder || ""}
      </div>
    </div>
  );
}

export function FieldSelect({
  label,
  value,
  options,
  onChange,
  allowOther,
  otherValue,
  onOtherChange,
  otherLabel = "Please specify",
  className,
  placeholder = "Select…",
}: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (v: string) => void;
  allowOther?: boolean;
  otherValue?: string;
  onOtherChange?: (v: string) => void;
  otherLabel?: string;
  className?: string;
  placeholder?: string;
}) {
  const isOther = allowOther && !options.includes(value) && value !== "";
  return (
    <div className={`space-y-1 ${className ?? ""}`}>
      <Label className="text-xs font-semibold text-zinc-700">{label}</Label>
      <Select
        value={value}
        onValueChange={(v) => {
          if (v === "__other__") onChange("Other");
          else onChange(v);
        }}
      >
        <SelectTrigger className="h-8 text-sm">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
          {allowOther ? <SelectItem value="__other__">Other…</SelectItem> : null}
        </SelectContent>
      </Select>
      {allowOther && (isOther || value === "Other") ? (
        <Input
          value={otherValue ?? ""}
          placeholder={otherLabel}
          onChange={(e) => onOtherChange?.(e.target.value)}
          className="h-8 text-sm"
        />
      ) : null}
    </div>
  );
}

export function FieldTextarea({
  label,
  value,
  onChange,
  placeholder,
  rows = 2,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  rows?: number;
  className?: string;
}) {
  return (
    <div className={`space-y-1 ${className ?? ""}`}>
      <Label className="text-xs font-semibold text-zinc-700">{label}</Label>
      <Textarea
        rows={rows}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="text-sm"
      />
    </div>
  );
}

/** Shared upload hook — surfaces the server's real error message, keeps
 * the failed attempt around for a Retry button, and ignores accidental
 * repeated clicks while an upload is in flight. */

// ─── Upload performance constants ───
// Inspection photos must stay professional-grade: they are downscaled to
// at most 2600px on the longest edge (well above print resolution for an
// A4 report) and re-encoded as quality-0.86 JPEG — never aggressively
// compressed. GIFs (animation) and anything already small pass through
// untouched.
const UPLOAD_MAX_EDGE = 2600;
const UPLOAD_JPEG_QUALITY = 0.86;
const UPLOAD_SKIP_SMALLER_THAN = 1_200_000; // bytes — already fast to upload
const UPLOAD_CONCURRENCY = 3; // parallel requests, selection order kept via explicit sortOrder

/** Downscale / re-encode a photo IN THE BROWSER before upload. A 12 MP
 *  phone photo (~4 MB) becomes a ~500 KB report-grade JPEG — the upload
 *  leg shrinks by ~8× with no visible quality loss at report size.
 *  Decoding failures fall back to the original file. */
async function prepareImageFile(file: File): Promise<File> {
  if (file.type === "image/gif" || file.size <= UPLOAD_SKIP_SMALLER_THAN) return file;
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const maxEdge = Math.max(bitmap.width, bitmap.height);
      if (maxEdge <= UPLOAD_MAX_EDGE && file.size <= UPLOAD_SKIP_SMALLER_THAN * 1.5) return file;
      const scale = maxEdge > UPLOAD_MAX_EDGE ? UPLOAD_MAX_EDGE / maxEdge : 1;
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      ctx.drawImage(bitmap, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/jpeg", UPLOAD_JPEG_QUALITY),
      );
      if (!blob || blob.size >= file.size) return file; // never make it bigger
      return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
    } finally {
      bitmap.close();
    }
  } catch {
    return file; // undecodable → upload as-is; the server still accepts it
  }
}

function usePhotoUpload(reportId: string, category: "INSPECTION" | "CERTIFICATE", onDone: () => void) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [canRetry, setCanRetry] = useState(false);
  const lastAttempt = useRef<{ file: File; caption?: string } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  /** One POST. Internal — no busy guard (the batch worker manages its
   *  own); `sortOrder` is sent explicitly so parallel uploads keep the
   *  selection / drop / paste order. */
  async function postPhoto(file: File, caption?: string, sortOrder?: number): Promise<void> {
    const prepared = await prepareImageFile(file);
    const form = new FormData();
    form.append("file", prepared);
    if (caption) form.append("caption", caption);
    form.append("category", category);
    if (typeof sortOrder === "number" && Number.isFinite(sortOrder)) {
      form.append("sortOrder", String(sortOrder));
    }
    await apiFetch(`/api/metro-inspections/${reportId}/photos`, {
      method: "POST",
      body: form,
    });
  }

  async function upload(file: File, caption?: string) {
    if (busy) return; // duplicate-click guard — one upload at a time
    setBusy(true);
    setError("");
    setCanRetry(false);
    lastAttempt.current = { file, caption };
    try {
      await postPhoto(file, caption);
      lastAttempt.current = null;
      onDone();
    } catch (e) {
      // apiFetch throws a FetchError-shaped object (not an Error instance)
      // carrying the server's real message — show that instead of a
      // generic "Upload failed".
      const raw = e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message).trim() : "";
      setError(raw || "Upload failed — please try again");
      setCanRetry(true);
    } finally {
      setBusy(false);
    }
  }

  function retry() {
    const attempt = lastAttempt.current;
    if (attempt && !busy) void upload(attempt.file, attempt.caption);
  }

  /** Upload several photographs with bounded parallelism (3 at a time)
   *  while preserving the selection / drop / paste order through the
   *  explicit per-file sortOrder. Each completed photo refreshes the
   *  gallery immediately (its thumbnail appears while the rest are still
   *  uploading), the form itself is never blocked, and a mid-batch
   *  failure keeps everything already uploaded and offers Retry. */
  async function uploadMany(files: File[], caption?: string, baseSortOrder?: number) {
    if (busy || !files.length) return;
    setBusy(true);
    setError("");
    setCanRetry(false);
    setProgress({ done: 0, total: files.length });
    const base = typeof baseSortOrder === "number" ? baseSortOrder : undefined;
    let uploaded = 0;
    let failed: { file: File; caption?: string } | null = null;
    let queueError = "";
    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const i = next++;
        const cap = i === 0 ? caption : undefined;
        try {
          await postPhoto(files[i], cap, base !== undefined ? base + i : undefined);
          uploaded += 1;
          setProgress({ done: uploaded, total: files.length });
          onDone(); // progressive refresh — the finished photo shows at once
        } catch (e) {
          const raw = e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message).trim() : "";
          queueError = raw;
          if (!failed) failed = { file: files[i], caption: cap };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, files.length) }, worker));
    lastAttempt.current = failed;
    if (failed) {
      setError(
        uploaded > 0
          ? `${uploaded} of ${files.length} uploaded — ${files.length - uploaded} failed${queueError ? `: ${queueError}` : ""}`
          : queueError || "Upload failed — please try again",
      );
      setCanRetry(true);
    }
    setProgress(null);
    if (uploaded > 0) onDone();
    setBusy(false);
  }

  return { inputRef, busy, error, canRetry, retry, upload, uploadMany, setError, progress };
}

/** Error row shared by the three photo components — message + Retry. */
function UploadErrorRow({ error, canRetry, busy, onRetry }: {
  error: string;
  canRetry: boolean;
  busy: boolean;
  onRetry: () => void;
}) {
  if (!error) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-red-600">
      <span>{error}</span>
      {canRetry ? (
        <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={busy} onClick={onRetry}>
          {busy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
          Retry upload
        </Button>
      ) : null}
    </div>
  );
}

export function PhotoInputButton({
  reportId,
  category,
  caption,
  label,
  onUploaded,
}: {
  reportId: string;
  category: "INSPECTION" | "CERTIFICATE";
  caption?: string;
  label: string;
  onUploaded: () => void;
}) {
  const { inputRef, busy, error, canRetry, retry, upload } = usePhotoUpload(reportId, category, onUploaded);
  return (
    <div className="space-y-1">
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f, caption);
          e.target.value = "";
        }}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-8 text-xs"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        {busy ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="mr-2 h-3.5 w-3.5" />}
        {label}
      </Button>
      <UploadErrorRow error={error} canRetry={canRetry} busy={busy} onRetry={retry} />
    </div>
  );
}

export function CertPhotoBox({
  reportId,
  photo,
  onRefresh,
}: {
  reportId: string;
  photo: MetroPhotoItem | null;
  onRefresh: () => void;
}) {
  const { inputRef, busy, error, canRetry, retry, upload } = usePhotoUpload(reportId, "CERTIFICATE", onRefresh);
  const [removing, setRemoving] = useState(false);
  return (
    <div className="space-y-2">
      <Label className="text-xs font-semibold text-zinc-700">Photograph</Label>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
          e.target.value = "";
        }}
      />
      <div className="flex h-44 w-full items-center justify-center rounded border-2 border-dashed border-zinc-300 bg-zinc-50 p-2">
        {photo ? (
           
          <img
            src={`/api/metro-inspections/${reportId}/photos/${photo.id}/raw`}
            alt="Welder photograph"
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <span className="text-xs text-zinc-400">Single photograph box — one image only</span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? <Loader2 className="mr-2 h-3 w-3 animate-spin" /> : <Upload className="mr-2 h-3 w-3" />}
          {photo ? "Replace photo" : "Upload photo"}
        </Button>
        {photo ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 text-xs text-red-600"
            disabled={removing}
            onClick={async () => {
              setRemoving(true);
              try {
                await apiFetch(`/api/metro-inspections/${reportId}/photos/${photo.id}`, {
                  method: "DELETE",
                });
                onRefresh();
              } finally {
                setRemoving(false);
              }
            }}
          >
            {removing ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Trash2 className="mr-1 h-3 w-3" />}
            Remove
          </Button>
        ) : null}
      </div>
      <UploadErrorRow error={error} canRetry={canRetry} busy={busy} onRetry={retry} />
    </div>
  );
}

export function PhotoGalleryManager({
  reportId,
  photos,
  onRefresh,
  disabled,
}: {
  reportId: string;
  photos: MetroPhotoItem[];
  onRefresh: () => void;
  disabled?: boolean;
}) {
  const [newCaption, setNewCaption] = useState("");
  const { inputRef, busy, error, canRetry, retry, uploadMany, setError, progress } = usePhotoUpload(reportId, "INSPECTION", () => {
    setNewCaption("");
    onRefresh();
  });

  // Caption drafts keyed by photo id — typing updates that photograph's
  // draft instantly and leaving the field PATCHes it to the API (per-photo;
  // editing one caption never affects another photograph).
  const [captions, setCaptions] = useState<Record<string, string>>({});
  useEffect(() => {
    setCaptions((prev) => {
      const next: Record<string, string> = { ...prev };
      for (const p of photos) if (!(p.id in next)) next[p.id] = p.caption ?? "";
      return next;
    });
  }, [photos]);
  const captionOf = (p: MetroPhotoItem) => captions[p.id] ?? p.caption ?? "";
  const setDraft = (id: string, v: string) => setCaptions((c) => ({ ...c, [id]: v }));

  async function saveCaption(photoId: string, caption: string) {
    await apiFetch(`/api/metro-inspections/${reportId}/photos/${photoId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caption }),
    });
    onRefresh();
  }

  /** Replace one photograph in place: upload the new file (keeping the
   *  photograph's caption) and delete the previous photo. */
  async function replacePhoto(photo: MetroPhotoItem, file: File) {
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("category", "INSPECTION");
      const cap = captionOf(photo);
      if (cap) form.append("caption", cap);
      await apiFetch(`/api/metro-inspections/${reportId}/photos`, { method: "POST", body: form });
      await apiFetch(`/api/metro-inspections/${reportId}/photos/${photo.id}`, { method: "DELETE" });
      onRefresh();
    } catch (e) {
      const raw = e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message).trim() : "";
      setError(raw || "Replace failed — please try again");
    }
  }

  /** Images from a multi-select, a drop or a clipboard paste — order
   *  preserved by the explicit per-file sortOrder (base = the current
   *  photo count). */
  function uploadFiles(files: File[], caption?: string) {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (images.length) void uploadMany(images, caption, photos.length);
  }

  // Clipboard paste support: while the gallery manager is mounted (and the
  // report is editable) pasting an image anywhere uploads it — the same
  // convenience the other report modules offer via drag & drop.
  useEffect(() => {
    if (disabled) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.some((f) => f.type.startsWith("image/"))) {
        e.preventDefault();
        uploadFiles(files, newCaption);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled, newCaption, reportId]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label className="text-xs font-semibold text-zinc-700">Caption for next photo (applies to the first of a batch)</Label>
          <Input
            value={newCaption}
            placeholder="e.g. Overall view of the weld area"
            onChange={(e) => setNewCaption(e.target.value)}
            className="h-8 w-64 text-sm"
          />
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length) uploadFiles(files, newCaption);
            e.target.value = "";
          }}
        />
        <Button
          type="button"
          size="sm"
          className="h-8 text-xs"
          disabled={busy || disabled}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="mr-2 h-3.5 w-3.5" />}
          Add photographs
        </Button>
        <span className="text-xs text-muted-foreground">
          {photos.length} photo{photos.length === 1 ? "" : "s"} — no limit
        </span>
        {progress ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-700">
            <Loader2 className="h-3 w-3 animate-spin" />
            Uploading {progress.done} of {progress.total}…
          </span>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-8 text-xs"
          onClick={onRefresh}
          title="Refresh photo list"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </Button>
      </div>
      {/* Drop zone — multi-file drag & drop, upload order preserved */}
      <div
        className="rounded-md border-2 border-dashed border-zinc-300 p-3 text-center text-xs text-muted-foreground"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!disabled && !busy) uploadFiles(Array.from(e.dataTransfer.files ?? []), newCaption);
        }}
      >
        Drag &amp; drop photographs here, paste from the clipboard (Ctrl+V), or click “Add photographs” — multiple files upload in selection order.
      </div>
      <UploadErrorRow error={error} canRetry={canRetry} busy={busy} onRetry={retry} />
      {photos.length === 0 ? (
        <div className="rounded-md border border-dashed border-zinc-300 p-4 text-center text-xs text-muted-foreground">
          No photographs uploaded yet.
        </div>
      ) : (
        /* The SAME photograph gallery layout as the Piping / Vessel / Tank
           modules (MethodPhotoSection): uniform bordered thumbnail cards,
           Replace / Remove overlays on the image, a "Figure N" label above
           each caption input and the filename beneath — thumbnails show
           immediately after upload, and captions persist per photograph. */
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {photos.map((p, idx) => (
            <div key={p.id} className="overflow-hidden rounded-md border bg-white">
              <div className="relative aspect-video bg-zinc-100">
                <img
                  src={`/api/metro-inspections/${reportId}/photos/${p.id}/raw?thumb=1`}
                  alt={captionOf(p) || p.fileName}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
                {!disabled ? (
                  <label
                    className="absolute left-1 top-1 cursor-pointer rounded-full bg-amber-500 p-1 text-white hover:bg-amber-600"
                    title="Replace photo"
                  >
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void replacePhoto(p, f);
                        e.target.value = "";
                      }}
                    />
                    <RefreshCw className="h-3 w-3" />
                  </label>
                ) : null}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={async () => {
                    await apiFetch(`/api/metro-inspections/${reportId}/photos/${p.id}`, { method: "DELETE" });
                    onRefresh();
                  }}
                  className="absolute right-1 top-1 rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                  title="Remove photo"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
              <div className="space-y-1 p-2">
                <div className="text-[10px] font-semibold text-zinc-500">Figure {idx + 1}</div>
                <Input
                  value={captionOf(p)}
                  placeholder="Caption (e.g. Overall view of the weld area)"
                  className="h-7 text-xs"
                  onChange={(e) => setDraft(p.id, e.target.value)}
                  onBlur={(e) => {
                    const v = e.target.value;
                    if (v !== (p.caption ?? "")) void saveCaption(p.id, v);
                  }}
                />
                <div className="truncate text-[10px] text-muted-foreground">{p.fileName}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
