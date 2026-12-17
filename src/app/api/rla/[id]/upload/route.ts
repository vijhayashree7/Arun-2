// ─── RLA image uploads: main first-page image, per-signatory signatures,
// drawing pages and inspection photographs ───
//
// POST /api/rla/[id]/upload  (multipart: file, kind)
//   kind = "main" | "sig-inspected" | "sig-reviewed" | "sig-approved"
//        | "drawing" | "photo"
//   "main" / "sig-*" save the file under storage/rla/ and record its
//   absolute path in the report's formState JSON. Uploading again REPLACES
//   the previous file (old file deleted) — the replace behaviour the client
//   asked for. DELETE clears the reference and deletes the stored file.
//
//   "drawing" / "photo" are pass-through file stores: the route saves the
//   file and returns its path; the entry metadata (caption, order, enabled)
//   is owned by the editor and persisted through the normal formState PUT.
//
// GET /api/rla/[id]/upload?kind=main[&path=...]
//   Streams the stored image bytes back for the editor <img> preview
//   (storage/ is not served statically; every other module does the same
//   through its own raw routes).
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "@/lib/reviewed-by";
import { writeFileSync, mkdirSync, unlinkSync, existsSync, readFileSync, realpathSync } from "fs";
import { join, dirname } from "path";
import {
  RLA_UPLOAD_KINDS,
  normalizeRlaFormState,
  signatoryKeyForKind,
  type RlaUploadKind,
} from "@/lib/rla-form";
import { WORKSPACE_ROOT } from "@/lib/workspace-root";

const RLA_STORAGE_DIR = `${WORKSPACE_ROOT}/storage/rla`;
const MAX_MAIN_BYTES = 20 * 1024 * 1024; // 20 MB — large equipment photos
const MAX_SIG_BYTES = 5 * 1024 * 1024;   // 5 MB — signature scans
const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

function kindFrom(value: string | null): RlaUploadKind | null {
  return RLA_UPLOAD_KINDS.includes(value as never) ? (value as RlaUploadKind) : null;
}

/** Symlink-aware containment check: the path's directory must resolve
    (following symlinks) into the real storage/rla directory. Reports saved
    by an earlier checkout store ABSOLUTE legacy paths (e.g.
    /home/z/my-project/storage/rla/…) that reach the same files through the
    workspace compatibility symlinks — those must keep working, while
    traversal attempts (…/../etc/…) still resolve outside and stay blocked. */
function insideRlaStorage(p: string): boolean {
  if (!p || !p.includes("/")) return false;
  try {
    const realDir = realpathSync(RLA_STORAGE_DIR);
    const real = realpathSync(dirname(p));
    return real === realDir || real.startsWith(realDir + "/");
  } catch {
    return false;
  }
}

/** Update one image path inside formState and persist it. */
async function applyImagePath(
  reportId: string,
  reportType: string,
  currentFormState: string | null,
  kind: RlaUploadKind,
  path: string | null,
) {
  const parsed = normalizeRlaFormState(reportType as never, safeParse(currentFormState)) ??
    normalizeRlaFormState(reportType as never, {})!;
  if (kind === "main") {
    parsed.mainImagePath = path;
  } else {
    const key = signatoryKeyForKind(kind)! as "inspectedBy" | "reviewedBy" | "approvedBy";
    parsed[key] = { ...parsed[key], signaturePath: path };
  }
  // Reviewed By name / designation are USER-TYPEABLE free text (client
  // correction): a signature upload changes only the image — the typed
  // name/designation pass through unchanged.
  const updated = await db.rlaAssessment.update({
    where: { id: reportId },
    data: { formState: JSON.stringify(parsed) },
  });
  return { state: parsed, updated };
}

function safeParse(json: string | null | undefined): unknown {
  if (!json) return {};
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

function currentPathFor(state: ReturnType<typeof normalizeRlaFormState>, kind: RlaUploadKind): string | null {
  if (!state) return null;
  if (kind === "main") return state.mainImagePath;
  const key = signatoryKeyForKind(kind)! as "inspectedBy" | "reviewedBy" | "approvedBy";
  return state[key].signaturePath;
}

/** Resolve which stored file belongs to (report, kind). */
function storedFileFor(state: ReturnType<typeof normalizeRlaFormState>, kind: RlaUploadKind): { path: string; ext: string } | null {
  const p = currentPathFor(state, kind);
  if (!p || !insideRlaStorage(p) || !existsSync(p)) return null;
  const ext = p.split(".").pop() ?? "";
  return { path: p, ext };
}

async function loadReport(req: NextRequest, id: string) {
  const session = await getSession(req);
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) } as const;
  const report = await db.rlaAssessment.findUnique({ where: { id } });
  if (!report) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) } as const;
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) } as const;
  }
  const editableStatuses = ["Draft", "Returned for Revision", "Changes Pending Review"];
  if (!isAdmin && !editableStatuses.includes(report.status)) {
    return { error: NextResponse.json(
      { error: `Cannot modify images on a report in "${report.status}" state.` },
      { status: 403 },
    ) } as const;
  }
  return { session, report } as const;
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const kind = kindFrom(new URL(req.url).searchParams.get("kind"));
  if (!kind) return NextResponse.json({ error: "kind must be main | sig-inspected | sig-reviewed | sig-approved | drawing | photo" }, { status: 400 });
  // Image reads are allowed in ANY workflow state — the review/preview
  // surfaces need them even when the report is Submitted/Approved.
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const report = await db.rlaAssessment.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const state = normalizeRlaFormState(report.reportType as never, safeParse(report.formState));
  // Drawing / photo previews stream ANY stored file under storage/rla by
  // explicit path — the entries' metadata lives in formState, so the editor
  // passes the path it wants to show (validated against the storage dir).
  if (kind === "drawing" || kind === "photo") {
    const p = new URL(req.url).searchParams.get("path") ?? "";
    if (!insideRlaStorage(p) || !existsSync(p)) {
      return NextResponse.json({ error: "No stored drawing file at this path" }, { status: 404 });
    }
    const ext = p.split(".").pop() ?? "";
    const bytes = readFileSync(p);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": MIME_BY_EXT[ext] ?? "application/octet-stream",
        "Cache-Control": "private, no-cache, no-store, must-revalidate",
      },
    });
  }
  const stored = storedFileFor(state, kind);
  if (!stored) return NextResponse.json({ error: "No image stored for this kind" }, { status: 404 });
  const bytes = readFileSync(stored.path);
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": MIME_BY_EXT[stored.ext] ?? "application/octet-stream",
      "Cache-Control": "private, no-cache, no-store, must-revalidate",
    },
  });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const loaded = await loadReport(req, id);
  if ("error" in loaded) return loaded.error;
  const { session, report } = loaded;

  const form = await req.formData();
  const file = form.get("file");
  const kind = kindFrom((form.get("kind") ?? "").toString());
  if (!kind) {
    return NextResponse.json({ error: "kind must be main | sig-inspected | sig-reviewed | sig-approved" }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }
  if (!ALLOWED_MIME.includes(file.type)) {
    return NextResponse.json({ error: "Only JPEG, PNG, WebP or GIF images are allowed" }, { status: 400 });
  }
  const max = kind === "main" || kind === "drawing" || kind === "photo" ? MAX_MAIN_BYTES : MAX_SIG_BYTES;
  if (file.size > max) {
    return NextResponse.json(
      { error: `File too large (max ${Math.round(max / (1024 * 1024))} MB)` },
      { status: 400 },
    );
  }

  // ── Drawing / photo upload — store the file and hand back its path ──
  // The entry metadata (caption / order / enabled) is owned by the editor
  // and persisted through the normal formState PUT, so the route
  // deliberately does NOT touch formState here. replacePath (optional) is
  // the previous file of a REPLACED entry — deleted after the new file is
  // safely on disk.
  if (kind === "drawing" || kind === "photo") {
    const replacePath = (form.get("replacePath") ?? "").toString();
    mkdirSync(RLA_STORAGE_DIR, { recursive: true });
    const ext = EXT_BY_MIME[file.type] ?? "jpg";
    const filePath = join(RLA_STORAGE_DIR, `${report.id}_${kind}_${Date.now()}.${ext}`);
    writeFileSync(filePath, Buffer.from(await file.arrayBuffer()));
    if (
      insideRlaStorage(replacePath) &&
      replacePath !== filePath &&
      existsSync(replacePath)
    ) {
      try { unlinkSync(replacePath); } catch { /* a stale file is harmless */ }
    }
    await recordAudit({
      userId: session.id,
      userName: session.name,
      action: "UPDATE",
      entity: "RlaAssessment",
      entityId: report.id,
      details: `Uploaded ${kind} image (${Math.round(file.size / 1024)} KB) for RLA report ${report.reportNumber}`,
    });
    return NextResponse.json({ ok: true, kind, path: filePath });
  }

  const state = normalizeRlaFormState(report.reportType as never, safeParse(report.formState));
  const previous = storedFileFor(state, kind);

  mkdirSync(RLA_STORAGE_DIR, { recursive: true });
  const ext = EXT_BY_MIME[file.type] ?? "jpg";
  const base = kind === "main" ? "main" : kind.replace("sig-", "sig_");
  const filePath = join(RLA_STORAGE_DIR, `${report.id}_${base}_${Date.now()}.${ext}`);
  const bytes = Buffer.from(await file.arrayBuffer());
  writeFileSync(filePath, bytes);

  const { updated } = await applyImagePath(report.id, report.reportType, report.formState, kind, filePath);

  // Replace semantics: delete the previous file AFTER the new path is
  // persisted, so a failure never leaves the record pointing at nothing.
  if (previous && previous.path !== filePath) {
    try { unlinkSync(previous.path); } catch { /* keep going — a stale file is harmless */ }
  }

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "UPDATE",
    entity: "RlaAssessment",
    entityId: report.id,
    details: `Uploaded ${kind} image (${Math.round(file.size / 1024)} KB) for RLA report ${report.reportNumber}`,
  });

  // formState as the persisted JSON string — same shape the PUT route's
  // record carries, so clients parse it identically.
  return NextResponse.json({ ok: true, kind, path: filePath, formState: updated.formState });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const loaded = await loadReport(req, id);
  if ("error" in loaded) return loaded.error;
  const { session, report } = loaded;

  const kind = kindFrom(new URL(req.url).searchParams.get("kind"));
  if (!kind) {
    return NextResponse.json({ error: "kind must be main | sig-inspected | sig-reviewed | sig-approved | drawing | photo" }, { status: 400 });
  }

  // Drawing / photo removal only unlinks the stored file — the entry itself
  // (and any renumbering) is persisted by the editor's formState PUT.
  if (kind === "drawing" || kind === "photo") {
    const p = new URL(req.url).searchParams.get("path") ?? "";
    if (!insideRlaStorage(p)) {
      return NextResponse.json({ error: "Invalid image path" }, { status: 400 });
    }
    if (existsSync(p)) {
      try { unlinkSync(p); } catch { /* already gone */ }
    }
    await recordAudit({
      userId: session.id,
      userName: session.name,
      action: "UPDATE",
      entity: "RlaAssessment",
      entityId: report.id,
      details: `Removed a ${kind} image from RLA report ${report.reportNumber}`,
    });
    return NextResponse.json({ ok: true, kind });
  }

  const state = normalizeRlaFormState(report.reportType as never, safeParse(report.formState));
  const previous = storedFileFor(state, kind);
  const { updated } = await applyImagePath(report.id, report.reportType, report.formState, kind, null);
  if (previous) {
    try { unlinkSync(previous.path); } catch { /* already gone */ }
  }

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "UPDATE",
    entity: "RlaAssessment",
    entityId: report.id,
    details: `Removed ${kind} image from RLA report ${report.reportNumber}`,
  });

  return NextResponse.json({ ok: true, kind, formState: updated.formState });
}
