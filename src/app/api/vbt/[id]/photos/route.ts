// ─── VBT report photos: list + upload ───
// One endpoint for every VBT image pool, keyed by category:
//   PRIMARY         — front-page inspection photograph (single; re-upload
//                     replaces — the standard front-page photo slot)
//   INSPECTION      — vacuum box test photographs (gallery, unlimited)
//   CERTIFICATE     — calibration certificates (gallery, unlimited)
//   DRAWING         — tank bottom plate drawings (appends; any number;
//                     PNG/JPG/JPEG/WEBP like the other pools plus PDF
//                     files up to 50 MB — a PDF drawing is rasterized
//                     one output page per source page, exactly like the
//                     Vessel UT engineering drawings)
//   SIGN_PREPARED / SIGN_REVIEWED / SIGN_APPROVED — cover signature scans
//                     (single each; re-upload replaces)
// Optional replacePhotoId form field: uploads IN PLACE of that record —
// the new file takes the old record's position (sortOrder) and caption,
// so replacing one photograph/drawing never renumbers the others.
// Same on-disk storage model as the Piping / Metro photo routes
// (storage/photos/, sanitized filenames — report numbers legitimately
// contain slashes).
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { writeFileSync, mkdirSync, existsSync, unlinkSync } from "fs";
import { join } from "path";
import { WORKSPACE_ROOT } from "@/lib/workspace-root";

const PHOTO_STORAGE_DIR = `${WORKSPACE_ROOT}/storage/photos`;
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_DRAWING_PDF_SIZE = 50 * 1024 * 1024; // 50 MB — same cap as the Vessel UT drawings
const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const PHOTO_CATEGORIES = [
  "PRIMARY",
  "INSPECTION",
  // Separate certificate sections (Vessel arrangement): each certificate
  // type has its own upload area and prints under its own heading.
  // "CERTIFICATE" is the legacy single-pool category — still accepted and
  // rendered with the calibration certificates.
  "CERTIFICATE",
  "CERT_CALIBRATION",
  "CERT_INSPECTION",
  "CERT_EQUIPMENT",
  "DRAWING",
  "SIGN_PREPARED",
  "SIGN_REVIEWED",
  "SIGN_APPROVED",
] as const;

function photoCategoryFrom(value: string | null): (typeof PHOTO_CATEGORIES)[number] {
  const v = (value ?? "").trim().toUpperCase();
  return (PHOTO_CATEGORIES as readonly string[]).includes(v)
    ? (v as (typeof PHOTO_CATEGORIES)[number])
    : "INSPECTION";
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;

  const report = await db.vbtInspection.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Optional ?category= filter (default: the INSPECTION gallery pool).
  const requested = photoCategoryFrom(new URL(req.url).searchParams.get("category"));
  const photos = await db.vbtPhoto.findMany({
    where: { vbtInspectionId: id, category: requested },
    orderBy: { sortOrder: "asc" },
  });

  return NextResponse.json({ items: photos });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;

  const report = await db.vbtInspection.findUnique({ where: { id } });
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
  // PDF files are accepted for DRAWING uploads only (the Vessel UT
  // engineering-drawing rule); every other pool stays images-only.
  const isDrawingPdf =
    category === "DRAWING" && file.type === "application/pdf";
  if (!isDrawingPdf && !ALLOWED_MIME_TYPES.includes(file.type)) {
    return NextResponse.json(
      { error: `Unsupported file type: ${file.type}. Allowed: JPEG, PNG, WebP, GIF` +
        (category === "DRAWING" ? ", PDF (drawings)." : ".") },
      { status: 400 },
    );
  }
  const maxBytes = isDrawingPdf ? MAX_DRAWING_PDF_SIZE : MAX_FILE_SIZE;
  if (file.size > maxBytes) {
    return NextResponse.json(
      { error: `File too large: ${file.size} bytes. Maximum: ${maxBytes} bytes (${maxBytes / (1024 * 1024)} MB).` },
      { status: 400 },
    );
  }

  // ── Optional in-place replacement ──
  // The new file inherits the replaced record's position (sortOrder) and,
  // when no explicit caption was sent, its caption too. The replaced file
  // and record are removed first so the pool never holds both versions.
  let replaceSortOrder: number | null = null;
  let replaceCaption: string | null = null;
  if (replacePhotoId) {
    const old = await db.vbtPhoto.findUnique({ where: { id: replacePhotoId } });
    if (!old || old.vbtInspectionId !== id) {
      return NextResponse.json({ error: "Photo to replace not found" }, { status: 404 });
    }
    replaceSortOrder = old.sortOrder;
    replaceCaption = old.caption;
    try {
      if (old.filePath && existsSync(old.filePath)) unlinkSync(old.filePath);
    } catch { /* old file already gone */ }
    await db.vbtPhoto.delete({ where: { id: replacePhotoId } });
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  mkdirSync(PHOTO_STORAGE_DIR, { recursive: true });

  // Unique, filesystem-safe filename: report numbers contain slashes.
  const ext = file.name.split(".").pop() || "jpg";
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, -1) + "Z";
  const randomSuffix = Math.random().toString(36).slice(2, 8);
  const safeReportNumber = report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const fileName = `${safeReportNumber}_${category}_${timestamp}_${randomSuffix}.${ext}`;
  const filePath = join(PHOTO_STORAGE_DIR, fileName);

  writeFileSync(filePath, buffer);

  // Single-image pools (PRIMARY + SIGN_*) replace their previous image.
  // DRAWING is NOT in this list: the approved VBT workflow allows any
  // number of drawings — every upload appends a drawing record (Part 8.2).
  const singleImageCategories: string[] = [
    "PRIMARY", "SIGN_PREPARED", "SIGN_REVIEWED", "SIGN_APPROVED",
  ];
  if (singleImageCategories.includes(category)) {
    const previous = await db.vbtPhoto.findMany({
      where: { vbtInspectionId: id, category },
    });
    for (const p of previous) {
      try {
        if (p.filePath && existsSync(p.filePath)) unlinkSync(p.filePath);
      } catch { /* old file already gone */ }
    }
    await db.vbtPhoto.deleteMany({ where: { vbtInspectionId: id, category } });
  }

  // sortOrder: in-place replacements keep the replaced record's position;
  // fresh uploads append within the category pool.
  let nextSortOrder: number;
  if (replaceSortOrder !== null) {
    nextSortOrder = replaceSortOrder;
  } else {
    const sameCategory = await db.vbtPhoto.findMany({
      where: { vbtInspectionId: id, category },
      select: { sortOrder: true },
    });
    nextSortOrder = sameCategory.length > 0
      ? Math.max(...sameCategory.map((p) => p.sortOrder)) + 1
      : 0;
  }

  const photo = await db.vbtPhoto.create({
    data: {
      vbtInspectionId: id,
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
    entity: "VbtPhoto",
    entityId: photo.id,
    details: replacePhotoId
      ? `Replaced ${category} image in VBT report ${report.reportNumber}`
      : `Uploaded ${category} image to VBT report ${report.reportNumber}`,
  });

  return NextResponse.json(photo, { status: 201 });
}
