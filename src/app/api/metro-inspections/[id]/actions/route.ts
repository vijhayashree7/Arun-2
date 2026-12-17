// ─── Metro inspection status transitions ───
// Mirrors the pipeline workflow: submit (owner), approve (admin),
// return (admin), revise (owner of an Approved report), revisions list.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { generateMetroReportPdf } from "@/lib/pdf/metro-report";
import { Writable } from "stream";
import { writeFileSync, mkdirSync } from "fs";
import { join } from "path";

const PDF_STORAGE_DIR = join(process.cwd(), "storage", "pdfs");

class BufferWritable extends Writable {
  chunks: Buffer[] = [];
  _write(chunk: Buffer, _enc: BufferEncoding, cb: (err?: Error | null) => void) {
    this.chunks.push(chunk);
    cb();
  }
  toBuffer(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

async function generateAndPersistPdf(report: {
  id: string;
  reportNumber: string;
  reportType: string;
}): Promise<{ path: string; size: number }> {
  mkdirSync(PDF_STORAGE_DIR, { recursive: true });
  const writable = new BufferWritable();
  await new Promise<void>((resolve, reject) => {
    writable.on("finish", () => resolve());
    writable.on("error", reject);
    void generateMetroReportPdf(writable, report.id);
  });
  const buffer = writable.toBuffer();
  const safeName = report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const filePath = join(PDF_STORAGE_DIR, `metro_${report.reportType}_${safeName}_${Date.now()}.pdf`);
  writeFileSync(filePath, buffer);
  return { path: filePath, size: buffer.length };
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const body = await req.json().catch(() => ({}));
  const action = (body?.action ?? "").toString().trim();
  if (!["submit", "approve", "return", "revise"].includes(action)) {
    return NextResponse.json({ error: "action must be one of submit | approve | return | revise" }, { status: 400 });
  }
  // Pass the already-parsed body — a NextRequest body stream cannot be
  // consumed twice; re-reading inside transition() used to yield {} and
  // silently dropped reviewComments (return-for-revision was impossible).
  return transition(req, ctx, action, body);
}

async function transition(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
  action: string,
  body: Record<string, unknown>,
) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const existing = await db.metroInspection.findUnique({
    where: { id },
    include: { photos: true },
  });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";

  if (action === "submit") {
    if (!isAdmin && existing.inspectorId !== session.id) {
      return NextResponse.json({ error: "Forbidden — you can only submit your own reports" }, { status: 403 });
    }
    if (!["Draft", "Returned for Revision"].includes(existing.status)) {
      return NextResponse.json(
        { error: `Cannot submit a report in "${existing.status}" state.` },
        { status: 400 },
      );
    }
    const updated = await db.metroInspection.update({
      where: { id },
      data: { status: "Submitted for Review" },
    });
    await db.metroReportRevision.create({
      data: {
        metroInspectionId: id,
        revisionNumber: existing.revisionNumber,
        status: "Submitted for Review",
        revisedById: session.id,
        revisedByName: session.name,
        changeDescription: "Submitted for review",
        snapshotData: JSON.stringify({ formState: existing.formState, inspectorName: existing.inspectorName }),
      },
    });
    await recordAudit({
      userId: session.id, userName: session.name,
      action: "SUBMIT", entity: "MetroInspection", entityId: id,
      details: `Submitted Metro report ${existing.reportNumber} for admin review`,
    });
    return NextResponse.json(updated);
  }

  if (action === "approve") {
    if (!isAdmin) {
      return NextResponse.json({ error: "Forbidden — administrator role required to approve reports" }, { status: 403 });
    }
    if (!["Submitted for Review", "Changes Pending Review"].includes(existing.status)) {
      return NextResponse.json(
        { error: `Cannot approve a report in "${existing.status}" state.` },
        { status: 400 },
      );
    }
    const pdf = await generateAndPersistPdf(existing);
    const updated = await db.metroInspection.update({
      where: { id },
      data: {
        status: "Approved",
        approvedById: session.id,
        approvedAt: new Date(),
        approvedByName: session.name,
        approvalNotes: (body.approvalNotes ?? "").toString().trim() || null,
        pdfPath: pdf.path,
        currentApprovedRevisionId: existing.currentApprovedRevisionId,
      },
    });
    await db.metroReportRevision.updateMany({
      where: { metroInspectionId: id, revisionNumber: existing.revisionNumber, status: { not: "Superseded" } },
      data: { status: "Approved", approvedById: session.id, approvedAt: new Date(), approvedByName: session.name },
    });
    await recordAudit({
      userId: session.id, userName: session.name,
      action: "APPROVE", entity: "MetroInspection", entityId: id,
      details: `Approved Metro report ${existing.reportNumber} (PDF ${Math.round(pdf.size / 1024)} KB)`,
    });
    return NextResponse.json(updated);
  }

  if (action === "return") {
    if (!isAdmin) {
      return NextResponse.json({ error: "Forbidden — administrator role required to return reports" }, { status: 403 });
    }
    if (!["Submitted for Review", "Changes Pending Review"].includes(existing.status)) {
      return NextResponse.json(
        { error: `Cannot return a report in "${existing.status}" state.` },
        { status: 400 },
      );
    }
    const reviewComments = (body.reviewComments ?? "").toString().trim();
    if (reviewComments.length < 10) {
      return NextResponse.json(
        { error: "Review comments are mandatory when returning a report for revision. Please provide at least 10 characters of feedback." },
        { status: 400 },
      );
    }
    const updated = await db.metroInspection.update({
      where: { id },
      data: {
        status: "Returned for Revision",
        returnedById: session.id,
        returnedAt: new Date(),
        reviewComments,
      },
    });
    await recordAudit({
      userId: session.id, userName: session.name,
      action: "RETURN", entity: "MetroInspection", entityId: id,
      details: `Returned Metro report ${existing.reportNumber} for revision: ${reviewComments.slice(0, 140)}`,
    });
    return NextResponse.json(updated);
  }

  // revise — owner re-opens an Approved report for changes
  if (!isAdmin && existing.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden — you can only revise your own reports" }, { status: 403 });
  }
  if (existing.status !== "Approved") {
    return NextResponse.json(
      { error: `Cannot revise a report in "${existing.status}" state. Only Approved reports can be revised.` },
      { status: 400 },
    );
  }
  const nextRevision = existing.revisionNumber + 1;
  const updated = await db.metroInspection.update({
    where: { id },
    data: {
      status: "Changes Pending Review",
      revisionNumber: nextRevision,
      currentApprovedRevisionId: existing.currentApprovedRevisionId,
    },
  });
  await db.metroReportRevision.create({
    data: {
      metroInspectionId: id,
      revisionNumber: nextRevision,
      status: "Changes Pending Review",
      revisedById: session.id,
      revisedByName: session.name,
      changeDescription: (body.changeDescription ?? "").toString().trim() || "Revision pending review",
      snapshotData: JSON.stringify({ formState: existing.formState, inspectorName: existing.inspectorName }),
    },
  });
  await recordAudit({
    userId: session.id, userName: session.name,
    action: "REVISE", entity: "MetroInspection", entityId: id,
    details: `Started revision ${nextRevision} of Metro report ${existing.reportNumber}`,
  });
  return NextResponse.json(updated);
}

export const GET = revisionsList;

async function revisionsList(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const report = await db.metroInspection.findUnique({ where: { id }, select: { inspectorId: true } });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const revisions = await db.metroReportRevision.findMany({
    where: { metroInspectionId: id },
    orderBy: { revisionNumber: "desc" },
  });
  return NextResponse.json({ items: revisions });
}

export const runtime = "nodejs";
