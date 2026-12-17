// ─── UT (GOV) report uploads: list + upload ───
// One endpoint for every UT (GOV) image pool, keyed by category:
//   COVER           — the photograph printed inside the reference cover table
//   DRAWING         — vessel drawing / pipeline isometric (gallery; each
//                     drawing prints on its own PDF page, aspect preserved)
//   PHOTO           — Photographs – External Inspection (gallery)
//   CERT_ASNT_L2    — ASNT NDT UT Level-2 certificates (gallery)
//   CERT_INSTRUMENT — UT instrument calibration certificates (gallery)
//   SIGN_PREPARED / SIGN_REVIEWED / SIGN_APPROVED — front-page signature
//                     scans (single each; re-upload replaces)
//   SIGN_TESTED / SIGN_VERIFIED — certification-block signature scans
//                     (single each; re-upload replaces)
// Optional replacePhotoId form field: uploads IN PLACE of that record — the
// new file takes the old record's position (sortOrder) and caption.
// Same on-disk storage model as the Hardness photo route (storage/photos/,
// sanitized filenames, magic-byte content validation).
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
  "COVER",
  "DRAWING",
  "PHOTO",
  "CERT_ASNT_L2",
  "CERT_INSTRUMENT",
  "SIGN_PREPARED",
  "SIGN_REVIEWED",
  "SIGN_APPROVED",
  "SIGN_TESTED",
  "SIGN_VERIFIED",
] as const;

function photoCategoryFrom(value: string | null): (typeof PHOTO_CATEGORIES)[number] {
  const v = (value ?? "").trim().toUpperCase();
  return (PHOTO_CATEGORIES as readonly string[]).includes(v)
    ? (v as (typeof PHOTO_CATEGORIES)[number])
    : "PHOTO";
}

function sniffMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.toString("ascii", 0, 4) === "GIF8") return "image/gif";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

async function loadReport(req: NextRequest, id: string) {
  const session = await getSession(req);
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const report = await db.utGovReport.findUnique({ where: { id } });
  if (!report) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { session, report };
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const loaded = await loadReport(req, id);
  if (loaded.error) return loaded.error;

  const requested = photoCategoryFrom(new URL(req.url).searchParams.get("category"));
  const photos = await db.utGovPhoto.findMany({
    where: { utGovReportId: id, category: requested },
    orderBy: { sortOrder: "asc" },
  });

  return NextResponse.json({ items: photos });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const loaded = await loadReport(req, id);
  if (loaded.error) return loaded.error;
  const { session, report } = loaded;

  const editableStatuses = ["Draft", "Returned for Revision", "Changes Pending Review"];
  if (!loaded.session!.dashboardRole || loaded.session!.dashboardRole !== "ADMIN") {
    if (!editableStatuses.includes(report.status)) {
      return NextResponse.json(
        { error: `Cannot upload images to a report in "${report.status}" state.` },
        { status: 403 },
      );
    }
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
    const old = await db.utGovPhoto.findUnique({ where: { id: replacePhotoId } });
    if (!old || old.utGovReportId !== id) {
      return NextResponse.json({ error: "Image to replace not found" }, { status: 404 });
    }
    replaceSortOrder = old.sortOrder;
    replaceCaption = old.caption;
    try {
      if (old.filePath && existsSync(old.filePath)) unlinkSync(old.filePath);
    } catch { /* old file already gone */ }
    await db.utGovPhoto.delete({ where: { id: replacePhotoId } });
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  const sniffed = sniffMime(buffer);
  if (!sniffed || sniffed !== file.type) {
    return NextResponse.json(
      { error: `File content does not match its declared type (${file.type}). Upload rejected.` },
      { status: 400 },
    );
  }

  mkdirSync(PHOTO_STORAGE_DIR, { recursive: true });

  const ext = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, -1) + "Z";
  const randomSuffix = Math.random().toString(36).slice(2, 8);
  const safeReportNumber = report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const fileName = `${safeReportNumber}_${category}_${timestamp}_${randomSuffix}.${ext}`;
  const filePath = join(PHOTO_STORAGE_DIR, fileName);

  writeFileSync(filePath, buffer);

  // Signature pools are single-image: a fresh upload replaces the previous.
  const singleImageCategories: string[] = [
    "SIGN_PREPARED", "SIGN_REVIEWED", "SIGN_APPROVED", "SIGN_TESTED", "SIGN_VERIFIED",
  ];
  if (singleImageCategories.includes(category)) {
    const previous = await db.utGovPhoto.findMany({
      where: { utGovReportId: id, category },
    });
    for (const p of previous) {
      try {
        if (p.filePath && existsSync(p.filePath)) unlinkSync(p.filePath);
      } catch { /* old file already gone */ }
    }
    await db.utGovPhoto.deleteMany({ where: { utGovReportId: id, category } });
  }

  let nextSortOrder: number;
  if (replaceSortOrder !== null) {
    nextSortOrder = replaceSortOrder;
  } else {
    const sameCategory = await db.utGovPhoto.findMany({
      where: { utGovReportId: id, category },
      select: { sortOrder: true },
    });
    nextSortOrder = sameCategory.length > 0
      ? Math.max(...sameCategory.map((p) => p.sortOrder)) + 1
      : 0;
  }

  const photo = await db.utGovPhoto.create({
    data: {
      utGovReportId: id,
      fileName,
      filePath,
      fileSize: buffer.length,
      mimeType: file.type,
      caption: caption ?? replaceCaption ?? null,
      sortOrder: nextSortOrder,
      category,
      uploadedById: session.id,
      uploadedByName: session.name,
    },
  });

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "UPDATE",
    entity: "UtGovReport",
    entityId: id,
    details: `Uploaded ${category} image to UT (GOV) ${report.reportNumber}`,
  });

  return NextResponse.json(photo, { status: 201 });
}
