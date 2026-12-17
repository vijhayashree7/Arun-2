// ─── HOSE SCOPE report photos: list + upload ───
// One endpoint for every HOSE SCOPE image pool, keyed by category:
//   PRIMARY      — front-page inspection photograph (single; re-upload
//                  replaces — the standard front-page photo slot)
//   TUBE_LAYOUT  — tube layout image (EXACTLY ONE; re-upload replaces)
//   PHOTO        — inspection photograph gallery (unlimited; the PDF lays
//                  them out six per page, two per row)
//   SIGN_PREPARED / SIGN_REVIEWED / SIGN_APPROVED — cover signature scans
//                  (single each; re-upload replaces)
// Optional replacePhotoId form field: uploads IN PLACE of that record —
// the new file takes the old record's position (sortOrder) and caption,
// so replacing one photograph never renumbers the others.
// Same on-disk storage model as the Hardness / VBT photo routes
// (storage/photos/, sanitized filenames, magic-byte content validation).
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { writeFileSync, mkdirSync, existsSync, unlinkSync } from "fs";
import { join } from "path";
import { WORKSPACE_ROOT } from "@/lib/workspace-root";

const PHOTO_STORAGE_DIR = `${WORKSPACE_ROOT}/storage/photos`;
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const PHOTO_CATEGORIES = [
  "PRIMARY",
  "TUBE_LAYOUT",
  "PHOTO",
  "SIGN_PREPARED",
  "SIGN_REVIEWED",
  "SIGN_APPROVED",
] as const;

function photoCategoryFrom(value: string | null): (typeof PHOTO_CATEGORIES)[number] {
  const v = (value ?? "").trim().toUpperCase();
  return (PHOTO_CATEGORIES as readonly string[]).includes(v)
    ? (v as (typeof PHOTO_CATEGORIES)[number])
    : "PHOTO";
}

// Magic-byte sniffing: the first bytes must match the declared MIME type,
// otherwise the upload is rejected.
function sniffMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.toString("ascii", 0, 4) === "GIF8") return "image/gif";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buf.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  return null;
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;

  const report = await db.hoseScopeInspection.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Optional ?category= filter (default: the PHOTO gallery pool).
  const requested = photoCategoryFrom(new URL(req.url).searchParams.get("category"));
  const photos = await db.hoseScopePhoto.findMany({
    where: { hoseScopeInspectionId: id, category: requested },
    orderBy: { sortOrder: "asc" },
  });

  return NextResponse.json({ items: photos });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;

  const report = await db.hoseScopeInspection.findUnique({ where: { id } });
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

  const formData = await req.formData();
  const file = formData.get("file") as File | null;
  const caption = formData.get("caption") as string | null;
  const category = photoCategoryFrom(
    typeof formData.get("category") === "string" ? String(formData.get("category")) : null,
  );
  const replacePhotoId =
    typeof formData.get("replacePhotoId") === "string"
      ? String(formData.get("replacePhotoId")).trim()
      : "";

  if (!file) {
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

  // ── Optional in-place replacement ──
  let replaceSortOrder: number | null = null;
  let replaceCaption: string | null = null;
  if (replacePhotoId) {
    const old = await db.hoseScopePhoto.findUnique({ where: { id: replacePhotoId } });
    if (!old || old.hoseScopeInspectionId !== id) {
      return NextResponse.json({ error: "Photo to replace not found" }, { status: 404 });
    }
    replaceSortOrder = old.sortOrder;
    replaceCaption = old.caption;
    try {
      if (old.filePath && existsSync(old.filePath)) unlinkSync(old.filePath);
    } catch { /* old file already gone */ }
    await db.hoseScopePhoto.delete({ where: { id: replacePhotoId } });
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  // Content sniffing — declared type and actual bytes must agree.
  const sniffed = sniffMime(buffer);
  if (!sniffed || sniffed !== file.type) {
    return NextResponse.json(
      { error: `File content does not match its declared type (${file.type}). Upload rejected.` },
      { status: 400 },
    );
  }

  mkdirSync(PHOTO_STORAGE_DIR, { recursive: true });

  // Unique, filesystem-safe filename: report numbers contain slashes.
  const ext = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, -1) + "Z";
  const randomSuffix = Math.random().toString(36).slice(2, 8);
  const safeReportNumber = report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const fileName = `${safeReportNumber}_${category}_${timestamp}_${randomSuffix}.${ext}`;
  const filePath = join(PHOTO_STORAGE_DIR, fileName);

  writeFileSync(filePath, buffer);

  // Single-image pools replace their previous image (PRIMARY, TUBE_LAYOUT
  // and the three signature scans each hold exactly one image).
  const singleImageCategories: string[] = [
    "PRIMARY", "TUBE_LAYOUT", "SIGN_PREPARED", "SIGN_REVIEWED", "SIGN_APPROVED",
  ];
  if (singleImageCategories.includes(category)) {
    const previous = await db.hoseScopePhoto.findMany({
      where: { hoseScopeInspectionId: id, category },
    });
    for (const p of previous) {
      try {
        if (p.filePath && existsSync(p.filePath)) unlinkSync(p.filePath);
      } catch { /* old file already gone */ }
    }
    await db.hoseScopePhoto.deleteMany({ where: { hoseScopeInspectionId: id, category } });
  }

  // sortOrder: in-place replacements keep the replaced record's position;
  // fresh uploads append within the category pool.
  let nextSortOrder: number;
  if (replaceSortOrder !== null) {
    nextSortOrder = replaceSortOrder;
  } else {
    const sameCategory = await db.hoseScopePhoto.findMany({
      where: { hoseScopeInspectionId: id, category },
      select: { sortOrder: true },
    });
    nextSortOrder = sameCategory.length > 0
      ? Math.max(...sameCategory.map((p) => p.sortOrder)) + 1
      : 0;
  }

  const photo = await db.hoseScopePhoto.create({
    data: {
      hoseScopeInspectionId: id,
      fileName: file.name,
      filePath,
      fileSize: file.size,
      mimeType: file.type,
      caption: (caption?.trim() || replaceCaption || null),
      sortOrder: nextSortOrder,
      uploadedById: session.id,
      uploadedByName: session.name,
      category,
    },
  });

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "UPLOAD",
    entity: "HoseScopePhoto",
    entityId: photo.id,
    details: replacePhotoId
      ? `Replaced ${category} image in Hose Scope report ${report.reportNumber}`
      : `Uploaded ${category} image to Hose Scope report ${report.reportNumber}`,
  });

  return NextResponse.json(photo, { status: 201 });
}
