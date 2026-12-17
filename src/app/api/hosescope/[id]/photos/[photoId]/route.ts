// ─── HOSE SCOPE photo: delete + caption update + raw streaming ───
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { readFileSync, existsSync, unlinkSync } from "fs";

async function loadPhoto(req: NextRequest, id: string, photoId: string) {
  const session = await getSession(req);
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const report = await db.hoseScopeInspection.findUnique({ where: { id } });
  if (!report) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  const photo = await db.hoseScopePhoto.findUnique({ where: { id: photoId } });
  if (!photo || photo.hoseScopeInspectionId !== id) {
    return { error: NextResponse.json({ error: "Photo not found" }, { status: 404 }) };
  }
  return { session, report, photo };
}

// DELETE /api/hosescope/[id]/photos/[photoId]
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string; photoId: string }> }) {
  const { id, photoId } = await ctx.params;
  const loaded = await loadPhoto(req, id, photoId);
  if (loaded.error) return loaded.error;
  const { photo } = loaded;

  try {
    if (photo.filePath && existsSync(photo.filePath)) unlinkSync(photo.filePath);
  } catch { /* file already gone */ }

  await db.hoseScopePhoto.delete({ where: { id: photoId } });
  return NextResponse.json({ ok: true });
}

// PUT /api/hosescope/[id]/photos/[photoId] — update the caption.
export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string; photoId: string }> }) {
  const { id, photoId } = await ctx.params;
  const loaded = await loadPhoto(req, id, photoId);
  if (loaded.error) return loaded.error;
  const { photo } = loaded;

  const body = await req.json().catch(() => ({}));
  const data: Record<string, unknown> = {};
  if (body.caption !== undefined) data.caption = body.caption ?? null;

  const updated = await db.hoseScopePhoto.update({ where: { id: photoId }, data });
  return NextResponse.json(updated);
}

// GET streams the image bytes inline (only owner or admin may fetch —
// permission enforced inside loadPhoto, so one user's uploads are never
// readable by unauthorized users).
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string; photoId: string }> }) {
  const { id, photoId } = await ctx.params;
  const loaded = await loadPhoto(req, id, photoId);
  if (loaded.error) return loaded.error;
  const { photo } = loaded;

  if (!photo.filePath || !existsSync(photo.filePath)) {
    return NextResponse.json({ error: "File not found on disk" }, { status: 404 });
  }
  const buf = readFileSync(photo.filePath);
  const safeFilename = photo.fileName.replace(/[^\w.-]/g, "_");
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": photo.mimeType,
      "Content-Disposition": `inline; filename="${safeFilename}"`,
      "Content-Length": String(buf.length),
      "Cache-Control": "private, max-age=3600",
    },
  });
}
