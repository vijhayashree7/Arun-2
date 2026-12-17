// ─── Metro photo: raw file streaming (preview images) ───
// `?thumb=1` serves the small gallery thumbnail generated at upload
// (falls back to the original when no thumbnail exists — e.g. photos
// uploaded before optimization). The editor grid uses the thumbnail so a
// page of photographs loads kilobytes instead of megabytes.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { existsSync, readFileSync } from "fs";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string; photoId: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, photoId } = await ctx.params;
  const report = await db.metroInspection.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const photo = await db.metroPhoto.findUnique({ where: { id: photoId } });
  if (!photo || photo.metroInspectionId !== id) {
    return NextResponse.json({ error: "Photo not found" }, { status: 404 });
  }
  // Thumbnail requested → prefer <original>.thumb.jpg when it exists.
  const wantsThumb = new URL(req.url).searchParams.get("thumb") === "1";
  const thumbPath = `${photo.filePath}.thumb.jpg`;
  const servePath = wantsThumb && existsSync(thumbPath) ? thumbPath : photo.filePath;
  if (!photo.filePath || !existsSync(servePath)) {
    return NextResponse.json({ error: "File not found on disk" }, { status: 404 });
  }
  const buf = readFileSync(servePath);
  const safeFilename = photo.fileName.replace(/[^\w.-]/g, "_");
  const mime = servePath === thumbPath ? "image/jpeg" : photo.mimeType;
  return new NextResponse(buf, {
    headers: {
      "Content-Type": mime,
      "Content-Disposition": `inline; filename="${safeFilename}"`,
      "Content-Length": String(buf.length),
      "Cache-Control": "private, max-age=3600",
    },
  });
}
