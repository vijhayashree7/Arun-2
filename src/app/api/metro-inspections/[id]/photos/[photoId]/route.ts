// ─── Metro photo: caption update / delete ───
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { removePhotoFiles } from "@/lib/metro-photo-storage";

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string; photoId: string }> }) {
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
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const body = await req.json().catch(() => null);
  const caption = body?.caption !== undefined ? body.caption.toString().slice(0, 300) : undefined;
  const updated = await db.metroPhoto.update({
    where: { id: photoId },
    data: { caption },
  });
  return NextResponse.json(updated);
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string; photoId: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, photoId } = await ctx.params;
  const report = await db.metroInspection.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const editableStatuses = ["Draft", "Returned for Revision", "Changes Pending Review"];
  if (!isAdmin && !editableStatuses.includes(report.status)) {
    return NextResponse.json(
      { error: `Cannot delete photos from a report in "${report.status}" state.` },
      { status: 403 },
    );
  }
  const photo = await db.metroPhoto.findUnique({ where: { id: photoId } });
  if (!photo || photo.metroInspectionId !== id) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  // Remove the original AND its gallery thumbnail (missing files ignored).
  await removePhotoFiles(photo.filePath);
  await db.metroPhoto.delete({ where: { id: photoId } });
  return NextResponse.json({ ok: true });
}
