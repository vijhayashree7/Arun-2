// ─── Tank RLA image uploads: main first-page image, per-signatory
// signatures, drawing pages, inspection photographs and NDT certificates ───
//
// POST /api/tank-rla/[id]/upload  (multipart: file, kind)
//   kind = "main" | "sig-prepared" | "sig-reviewed" | "sig-approved"
//        | "drawing" | "photo" | "certificate"
//   "main" / "sig-*" save the file under storage/tank-rla/ and record its
//   absolute path in the report's formState JSON. Uploading again REPLACES
//   the previous file (old file deleted) — the replace behaviour the RLA
//   module uses. DELETE clears the reference and deletes the stored file.
//
//   "drawing" / "photo" / "certificate" are pass-through file stores: the
//   route saves the file and returns its path; the entry metadata (caption,
//   order, enabled) is owned by the editor and persisted through the normal
//   formState PUT.
//
// GET /api/tank-rla/[id]/upload?kind=main[&path=...]
//   Streams the stored image bytes back for the editor <img> preview and
//   the PDF/Word generators (storage/ is not served statically).
// Tank RLA is completely separate: nothing under storage/rla/ or the RLA
// routes is touched.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { writeFileSync, mkdirSync, unlinkSync, existsSync, readFileSync, realpathSync } from "fs";
import { join, dirname } from "path";
import {
  TANK_RLA_UPLOAD_KINDS,
  normalizeTankRlaFormState,
  type TankRlaUploadKind,
} from "@/lib/tank-rla-form";
import { WORKSPACE_ROOT } from "@/lib/workspace-root";

const TANK_RLA_STORAGE_DIR = `${WORKSPACE_ROOT}/storage/tank-rla`;
const MAX_MAIN_BYTES = 20 * 1024 * 1024; // 20 MB — large asset photographs
const MAX_OTHER_BYTES = 10 * 1024 * 1024; // 10 MB — signatures / drawings / photos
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

function kindFrom(value: string | null): TankRlaUploadKind | null {
  return TANK_RLA_UPLOAD_KINDS.includes(value as never) ? (value as TankRlaUploadKind) : null;
}

/** Symlink-aware containment check (same technique as the RLA route). */
function insideTankRlaStorage(p: string): boolean {
  if (!p || !p.includes("/")) return false;
  try {
    const realDir = realpathSync(TANK_RLA_STORAGE_DIR);
    const real = realpathSync(dirname(p));
    return real === realDir || real.startsWith(realDir + "/");
  } catch {
    return false;
  }
}

function safeParse(json: string | null | undefined): unknown {
  if (!json) return {};
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

function signatoryKeyForKind(kind: TankRlaUploadKind): "signPrepared" | "signReviewed" | "signApproved" | null {
  if (kind === "sig-prepared") return "signPrepared";
  if (kind === "sig-reviewed") return "signReviewed";
  if (kind === "sig-approved") return "signApproved";
  return null;
}

/** Resolve which stored file belongs to (report, kind). */
function storedFileFor(
  state: ReturnType<typeof normalizeTankRlaFormState>,
  kind: TankRlaUploadKind,
): { path: string; ext: string } | null {
  let p: string | null = null;
  if (kind === "main") p = state.mainImagePath;
  else if (kind === "sig-prepared") p = state.signPrepared.signaturePath;
  else if (kind === "sig-reviewed") p = state.signReviewed.signaturePath;
  else if (kind === "sig-approved") p = state.signApproved.signaturePath;
  if (!p || !insideTankRlaStorage(p) || !existsSync(p)) return null;
  const ext = p.split(".").pop() ?? "";
  return { path: p, ext };
}

/** Update one image path inside formState and persist it (main / sig-*). */
async function applyImagePath(
  reportId: string,
  currentFormState: string | null,
  kind: TankRlaUploadKind,
  path: string | null,
) {
  const parsed = normalizeTankRlaFormState(safeParse(currentFormState));
  if (kind === "main") {
    parsed.mainImagePath = path;
  } else {
    const key = signatoryKeyForKind(kind)!;
    parsed[key] = { ...parsed[key], signaturePath: path };
  }
  const updated = await db.tankRlaAssessment.update({
    where: { id: reportId },
    data: { formState: JSON.stringify(parsed) },
  });
  return { state: parsed, updated };
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const report = await db.tankRlaAssessment.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const formData = await req.formData();
  const file = formData.get("file") as File | null;
  const kind = kindFrom(
    typeof formData.get("kind") === "string" ? String(formData.get("kind")) : null,
  );

  if (!file) return NextResponse.json({ error: "No file provided" }, { status: 400 });
  if (!kind) {
    return NextResponse.json(
      { error: `Invalid kind. Allowed: ${TANK_RLA_UPLOAD_KINDS.join(", ")}` },
      { status: 400 },
    );
  }
  if (!ALLOWED_MIME.includes(file.type)) {
    return NextResponse.json(
      { error: `Unsupported file type: ${file.type}. Allowed: JPEG, PNG, WebP, GIF.` },
      { status: 400 },
    );
  }
  const maxBytes = kind === "main" ? MAX_MAIN_BYTES : MAX_OTHER_BYTES;
  if (file.size > maxBytes) {
    return NextResponse.json(
      { error: `File too large (max ${Math.round(maxBytes / (1024 * 1024))} MB).` },
      { status: 400 },
    );
  }

  // Content sniffing — declared type and actual bytes must agree.
  const buffer = Buffer.from(await file.arrayBuffer());
  let sniffed: string | null = null;
  if (buffer.length >= 12) {
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) sniffed = "image/jpeg";
    else if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) sniffed = "image/png";
    else if (buffer.toString("ascii", 0, 4) === "GIF8") sniffed = "image/gif";
    else if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") sniffed = "image/webp";
  }
  if (!sniffed || sniffed !== file.type) {
    return NextResponse.json(
      { error: `File content does not match its declared type (${file.type}). Upload rejected.` },
      { status: 400 },
    );
  }

  const state = normalizeTankRlaFormState(safeParse(report.formState));

  // Replace behaviour for main / sig-*: the previous file is deleted.
  if (kind === "main" || kind.startsWith("sig-")) {
    const existingFile = storedFileFor(state, kind);
    if (existingFile) {
      try { unlinkSync(existingFile.path); } catch { /* already gone */ }
    }
  }

  mkdirSync(TANK_RLA_STORAGE_DIR, { recursive: true });
  const ext = EXT_BY_MIME[file.type] ?? "jpg";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, -1);
  const safeReportNumber = report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const fileName = `${safeReportNumber}_${kind}_${stamp}.${ext}`;
  const filePath = join(TANK_RLA_STORAGE_DIR, fileName);
  writeFileSync(filePath, buffer);

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "UPLOAD",
    entity: "TankRlaAssessment",
    entityId: id,
    details: `Uploaded ${kind} image to Tank RLA report ${report.reportNumber}`,
  });

  if (kind === "main" || kind.startsWith("sig-")) {
    const { updated } = await applyImagePath(id, report.formState, kind, filePath);
    return NextResponse.json({
      ok: true,
      path: filePath,
      formState: JSON.parse(updated.formState ?? "{}"),
    });
  }

  // drawing / photo / certificate: pass-through store — the editor owns the
  // metadata and persists it with the next formState PUT.
  return NextResponse.json({ ok: true, path: filePath });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const report = await db.tankRlaAssessment.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const kind = kindFrom(searchParams.get("kind"));
  if (!kind) return NextResponse.json({ error: "kind is required" }, { status: 400 });

  let path: string | null = null;
  const state = normalizeTankRlaFormState(safeParse(report.formState));
  if (kind === "main" || kind.startsWith("sig-")) {
    const stored = storedFileFor(state, kind);
    path = stored?.path ?? null;
  } else {
    // drawing / photo / certificate: the exact path is supplied
    const requested = searchParams.get("path") ?? "";
    path = insideTankRlaStorage(requested) && existsSync(requested) ? requested : null;
  }
  if (!path) return NextResponse.json({ error: "File not found" }, { status: 404 });

  const ext = path.split(".").pop() ?? "jpg";
  const mime = MIME_BY_EXT[ext] ?? "application/octet-stream";
  const buf = readFileSync(path);
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": mime,
      "Content-Length": String(buf.length),
      "Cache-Control": "private, max-age=3600",
    },
  });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const report = await db.tankRlaAssessment.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const kind = kindFrom(searchParams.get("kind"));
  if (!kind) return NextResponse.json({ error: "kind is required" }, { status: 400 });

  if (kind === "main" || kind.startsWith("sig-")) {
    const state = normalizeTankRlaFormState(safeParse(report.formState));
    const stored = storedFileFor(state, kind);
    if (stored) {
      try { unlinkSync(stored.path); } catch { /* already gone */ }
    }
    await applyImagePath(id, report.formState, kind, null);
  }
  return NextResponse.json({ ok: true });
}
