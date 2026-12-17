// ─── Metro inspection: read / update / delete ───
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { normalizeMetroFormState, withMetroHeaderValues } from "@/lib/metro-form";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const report = await db.metroInspection.findUnique({
    where: { id },
    include: {
      client: true,
      plant: true,
      inspector: { select: { id: true, name: true } },
      approvedBy: { select: { id: true, name: true } },
      photos: { orderBy: { sortOrder: "asc" } },
      revisions: { orderBy: { revisionNumber: "desc" } },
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
  const existing = await db.metroInspection.findUnique({
    where: { id },
    include: { client: { select: { name: true } } },
  });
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
            "If it has been Approved, create a new revision instead. " +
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
      const dupe = await db.metroInspection.findUnique({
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
  if (body.inspectionDate !== undefined) {
    data.inspectionDate = body.inspectionDate ? new Date(body.inspectionDate) : existing.inspectionDate;
  }
  if (body.formState !== undefined) {
    const normalized = normalizeMetroFormState(existing.reportType, body.formState);
    if (!normalized) return NextResponse.json({ error: "Invalid formState" }, { status: 400 });
    // Keep the three Report Header–synchronized fields (Client / Report
    // Number / Location) consistent with the header values in effect for
    // this request, so saved data always agrees with the preview and PDF.
    const synced = withMetroHeaderValues(existing.reportType, normalized as unknown as Record<string, unknown>, {
      reportNumber: String(data.reportNumber ?? existing.reportNumber),
      location: String(data.location ?? existing.location ?? ""),
      clientName: existing.client?.name ?? "",
    });
    data.formState = JSON.stringify(synced);
  }

  const updated = await db.metroInspection.update({ where: { id }, data: data as never });

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "UPDATE",
    entity: "MetroInspection",
    entityId: id,
    details: `Updated Metro report ${updated.reportNumber}`,
  });

  return NextResponse.json(updated);
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const existing = await db.metroInspection.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && (existing.inspectorId !== session.id || existing.status !== "Draft")) {
    return NextResponse.json({ error: "Forbidden — only Draft reports can be deleted by their inspector" }, { status: 403 });
  }
  await db.metroInspection.delete({ where: { id } });
  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "DELETE",
    entity: "MetroInspection",
    entityId: id,
    details: `Deleted Metro report ${existing.reportNumber}`,
  });
  return NextResponse.json({ ok: true });
}
