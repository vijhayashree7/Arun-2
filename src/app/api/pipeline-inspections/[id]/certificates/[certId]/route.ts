// PATCH /api/pipeline-inspections/[id]/certificates/[certId] — edit the
// manually-entered certificate caption. Mirrors the photos caption PUT:
// same permission gate, caption-only (sort order changes are not needed for
// certificates today).
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string; certId: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, certId } = await ctx.params;
  const report = await db.pipelineInspection.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: "Report not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const editableStatuses = ["Draft", "Returned for Revision", "Changes Pending Review"];
  if (!isAdmin && !editableStatuses.includes(report.status)) {
    return NextResponse.json({ error: `Cannot edit certificates on a report in "${report.status}" state.` }, { status: 403 });
  }

  const cert = await db.inspectionCertificate.findUnique({ where: { id: certId } });
  if (!cert || cert.pipelineInspectionId !== id) {
    return NextResponse.json({ error: "Certificate not found" }, { status: 404 });
  }

  const body = await req.json().catch(() => ({}));
  const caption = typeof body.caption === "string" ? body.caption.trim() || null : cert.caption;

  const updated = await db.inspectionCertificate.update({
    where: { id: certId },
    data: { caption },
  });

  await recordAudit({
    userId: session.id, userName: session.name,
    action: "UPDATE", entity: "InspectionCertificate", entityId: certId,
    details: `Updated caption of ${cert.category} certificate on ${report.reportNumber}`,
  });

  return NextResponse.json(updated);
}

// DELETE /api/pipeline-inspections/[id]/certificates/[certId] - delete a certificate

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { unlinkSync, existsSync } from "fs";

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string; certId: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, certId } = await ctx.params;
  const report = await db.pipelineInspection.findUnique({ where: { id } });
  if (!report) return NextResponse.json({ error: "Report not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const cert = await db.inspectionCertificate.findUnique({ where: { id: certId } });
  if (!cert || cert.pipelineInspectionId !== id) {
    return NextResponse.json({ error: "Certificate not found" }, { status: 404 });
  }

  if (cert.filePath && existsSync(cert.filePath)) {
    try { unlinkSync(cert.filePath); } catch {}
  }

  await db.inspectionCertificate.delete({ where: { id: certId } });

  await recordAudit({
    userId: session.id, userName: session.name,
    action: "DELETE", entity: "InspectionCertificate", entityId: certId,
    details: `Deleted ${cert.category} certificate "${cert.title}" from ${report.reportNumber}`,
  });

  return NextResponse.json({ ok: true });
}
