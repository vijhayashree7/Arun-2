// ─── Tank RLA report detail / save / delete ───
// GET    /api/tank-rla/<id>  — detail (client, plant, inspector)
// PUT    /api/tank-rla/<id>  — save (the form PUTs here)
// DELETE /api/tank-rla/<id>  — delete (own Draft, or admin)
// Mirrors the RLA routes; formState is normalized server-side. Tank RLA is
// completely separate — no Vessel RLA / Pipeline RLA route or data changes.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { normalizeTankRlaFormState } from "@/lib/tank-rla-form";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const report = await db.tankRlaAssessment.findUnique({
    where: { id },
    include: {
      client: true,
      plant: true,
      inspector: { select: { id: true, name: true } },
      approvedBy: { select: { id: true, name: true } },
    },
  });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return NextResponse.json(report);
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const existing = await db.tankRlaAssessment.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin) {
    if (existing.inspectorId !== session.id) {
      return NextResponse.json({ error: "Forbidden — you can only edit your own reports" }, { status: 403 });
    }
    const editableStatuses = ["Draft", "Returned for Revision"];
    if (!editableStatuses.includes(existing.status)) {
      return NextResponse.json(
        {
          error:
            "This report is in an approval workflow state and can't be edited directly. " +
            "If it has been Submitted for Review, wait for the admin to approve or return it.",
        },
        { status: 403 },
      );
    }
  }

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const data: Record<string, unknown> = {};
  if (body.reportNumber !== undefined) {
    const newReportNumber = body.reportNumber.toString().trim();
    if (!newReportNumber) return NextResponse.json({ error: "reportNumber cannot be empty" }, { status: 400 });
    if (newReportNumber !== existing.reportNumber) {
      const dupe = await db.tankRlaAssessment.findUnique({
        where: { clientId_reportNumber: { clientId: existing.clientId, reportNumber: newReportNumber } },
      });
      if (dupe && dupe.id !== id) {
        return NextResponse.json(
          { error: `Report number '${newReportNumber}' already exists for this client` },
          { status: 409 },
        );
      }
    }
    data.reportNumber = newReportNumber;
  }
  if (body.inspectorName !== undefined) data.inspectorName = body.inspectorName.toString().trim();
  if (body.location !== undefined) data.location = body.location.toString().trim();
  if (body.plantId !== undefined) data.plantId = body.plantId?.toString().trim() || null;
  if (body.inspectionDate !== undefined) {
    data.inspectionDate = body.inspectionDate ? new Date(body.inspectionDate) : existing.inspectionDate;
  }
  if (body.formState !== undefined) {
    data.formState = JSON.stringify(normalizeTankRlaFormState(body.formState));
  }

  const updated = await db.tankRlaAssessment.update({ where: { id }, data: data as never });

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "UPDATE",
    entity: "TankRlaAssessment",
    entityId: id,
    details: `Updated Tank RLA report ${updated.reportNumber}`,
  });

  return NextResponse.json(updated);
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const existing = await db.tankRlaAssessment.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && (existing.inspectorId !== session.id || existing.status !== "Draft")) {
    return NextResponse.json({ error: "Forbidden — only Draft reports can be deleted by their inspector" }, { status: 403 });
  }
  await db.tankRlaAssessment.delete({ where: { id } });

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "DELETE",
    entity: "TankRlaAssessment",
    entityId: id,
    details: `Deleted Tank RLA report ${existing.reportNumber}`,
  });

  return NextResponse.json({ ok: true });
}
