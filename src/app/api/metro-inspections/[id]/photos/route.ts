// ─── Metro report photos: list + upload ───
// Same persistent on-disk storage model as pipeline photos
// (storage/photos/). Gallery photos: category INSPECTION (unlimited).
// The WPQT certificate photo: category CERTIFICATE — uploading a new one
// replaces the previous single certificate photo (exactly one, ever).
//
// Performance: every uploaded image is processed ONCE on the server with
// sharp — the original is downscaled to at most 2600px on the longest
// edge (still print-grade for an A4 report; never aggressive) and a small
// thumbnail (400px) is generated alongside for the editor gallery. The
// client already downscales before upload, so large payloads rarely
// reach this route; the server-side pass is the safety net for images
// that arrive raw (clipboard paste, API callers). All disk I/O is async —
// nothing blocks the Node event loop.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { mkdirSync } from "fs";
import { writeFile } from "fs/promises";
import { join } from "path";
import sharp from "sharp";
import { removePhotoFiles, thumbPathFor } from "@/lib/metro-photo-storage";

const PHOTO_STORAGE_DIR = join(process.cwd(), "storage", "photos");
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

/** Report-grade size limits: the stored original never exceeds 2600px on
 *  its longest edge; the gallery thumbnail is 400px wide. */
const ORIGINAL_MAX_EDGE = 2600;
const THUMB_WIDTH = 400;

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const report = await db.metroInspection.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const category = new URL(req.url).searchParams.get("category") ?? "INSPECTION";
  const photos = await db.metroPhoto.findMany({
    where: { metroInspectionId: id, category },
    orderBy: { sortOrder: "asc" },
  });
  return NextResponse.json({ items: photos });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const report = await db.metroInspection.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const editableStatuses = ["Draft", "Returned for Revision", "Changes Pending Review"];
  if (!isAdmin && !editableStatuses.includes(report.status)) {
    return NextResponse.json(
      { error: `Cannot upload photos to a report in "${report.status}" state.` },
      { status: 403 },
    );
  }

  const form = await req.formData();
  const file = form.get("file");
  const caption = (form.get("caption") ?? "").toString();
  const category = (form.get("category") ?? "INSPECTION").toString() === "CERTIFICATE"
    ? "CERTIFICATE" : "INSPECTION";
  // Explicit per-file position from the batch uploader (parallel uploads
  // keep the selection / drop / paste order this way). Ignored unless it
  // is a sane non-negative integer.
  const rawSortOrder = (form.get("sortOrder") ?? "").toString();
  const explicitSortOrder = /^\d+$/.test(rawSortOrder) ? parseInt(rawSortOrder, 10) : null;

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }
  if (!ALLOWED_MIME_TYPES.includes(file.type)) {
    return NextResponse.json(
      { error: `Unsupported file type: ${file.type}. Allowed: JPEG, PNG, WebP, GIF.` },
      { status: 400 },
    );
  }
  if (file.size > MAX_FILE_SIZE) {
    return NextResponse.json(
      { error: `File too large: ${file.size} bytes. Maximum: ${MAX_FILE_SIZE} bytes (10 MB).` },
      { status: 400 },
    );
  }

  // WPQT certificate box holds exactly ONE photo — replacing it removes
  // the previous certificate image from disk and from the database.
  if (category === "CERTIFICATE") {
    const existingCert = await db.metroPhoto.findFirst({
      where: { metroInspectionId: id, category: "CERTIFICATE" },
    });
    if (existingCert) {
      await removePhotoFiles(existingCert.filePath);
      await db.metroPhoto.delete({ where: { id: existingCert.id } });
    }
  }

  mkdirSync(PHOTO_STORAGE_DIR, { recursive: true });

  const ext = file.name.split(".").pop() || "jpg";
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, -1) + "Z";
  const randomSuffix = Math.random().toString(36).slice(2, 8);
  const fileName = `metro_${report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_")}_${timestamp}_${randomSuffix}.${ext}`;
  const filePath = join(PHOTO_STORAGE_DIR, fileName);

  // ONE sharp pass: downscale the original to report grade (JPEG/WebP/
  // PNG → JPEG re-encode at quality 86; GIF animations pass through
  // untouched) and derive the gallery thumbnail from the same pipeline.
  // Any processing failure stores the original bytes — an upload never
  // fails because of optimization.
  const inputBuffer = Buffer.from(await file.arrayBuffer());
  let storedBuffer: Buffer = inputBuffer;
  let storedMime = file.type;
  try {
    const meta = await sharp(inputBuffer, { animated: false }).metadata();
    const needsResize = Math.max(meta.width ?? 0, meta.height ?? 0) > ORIGINAL_MAX_EDGE;
    if (file.type !== "image/gif" && (needsResize || file.type !== "image/jpeg")) {
      storedBuffer = await sharp(inputBuffer)
        .rotate() // bake EXIF orientation into the pixels
        .resize(needsResize ? { width: ORIGINAL_MAX_EDGE, height: ORIGINAL_MAX_EDGE, fit: "inside", withoutEnlargement: true } : undefined)
        .jpeg({ quality: 86, mozjpeg: true })
        .toBuffer();
      storedMime = "image/jpeg";
    }
    await writeFile(filePath, storedBuffer);
    const thumbBuffer = await sharp(storedBuffer)
      .resize({ width: THUMB_WIDTH, withoutEnlargement: true })
      .jpeg({ quality: 72, mozjpeg: true })
      .toBuffer();
    await writeFile(thumbPathFor(filePath), thumbBuffer);
  } catch {
    // sharp unavailable / undecodable input → keep the original as-is
    try { await writeFile(filePath, inputBuffer); } catch { /* disk error surfaces below */ }
  }

  // Position: the explicit batch order when provided, otherwise append.
  const nextSortOrder = explicitSortOrder ?? await (async () => {
    const existingPhotos = await db.metroPhoto.findMany({
      where: { metroInspectionId: id },
      select: { sortOrder: true },
      orderBy: { sortOrder: "desc" },
      take: 1,
    });
    return (existingPhotos[0]?.sortOrder ?? -1) + 1;
  })();

  const photo = await db.metroPhoto.create({
    data: {
      metroInspectionId: id,
      fileName: file.name,
      filePath,
      fileSize: storedBuffer.length,
      mimeType: storedMime,
      caption: caption?.trim() || null,
      sortOrder: nextSortOrder,
      category,
      uploadedById: session.id,
      uploadedByName: session.name,
    },
  });

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "UPLOAD_PHOTO",
    entity: "MetroInspection",
    entityId: id,
    details: `Uploaded ${category === "CERTIFICATE" ? "certificate" : "inspection"} photo to Metro report ${report.reportNumber}`,
  });

  return NextResponse.json(photo, { status: 201 });
}
