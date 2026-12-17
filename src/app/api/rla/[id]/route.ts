// ─── RLA assessment: read / update / delete ───
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { normalizeRlaFormState } from "@/lib/rla-form";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "@/lib/reviewed-by";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const report = await db.rlaAssessment.findUnique({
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
  const existing = await db.rlaAssessment.findUnique({ where: { id } });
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
      const dupe = await db.rlaAssessment.findUnique({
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
    const normalized = normalizeRlaFormState("RLA_FIRST_PAGE", body.formState);
    if (!normalized) return NextResponse.json({ error: "Invalid formState" }, { status: 400 });
    // Reviewed By name / designation are USER-TYPEABLE free text (client
    // correction): the normalized (typed) values persist as-is; the form
    // normalizers fall back to the company default (reviewed-by.ts) when
    // the fields are left empty.
    data.formState = JSON.stringify(normalized);
  }

  const updated = await db.rlaAssessment.update({ where: { id }, data: data as never });

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "UPDATE",
    entity: "RlaAssessment",
    entityId: id,
    details: `Updated RLA report ${updated.reportNumber}`,
  });

  return NextResponse.json(updated);
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const existing = await db.rlaAssessment.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && (existing.inspectorId !== session.id || existing.status !== "Draft")) {
    return NextResponse.json({ error: "Forbidden — only Draft reports can be deleted by their inspector" }, { status: 403 });
  }
  await db.rlaAssessment.delete({ where: { id } });
  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "DELETE",
    entity: "RlaAssessment",
    entityId: id,
    details: `Deleted RLA report ${existing.reportNumber}`,
  });
  return NextResponse.json({ ok: true });
}
