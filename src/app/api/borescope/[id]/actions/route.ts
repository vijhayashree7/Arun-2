// ─── Borescope report status transitions ───
// Same workflow as the other report families: submit (owner), approve
// (admin, PDF frozen to disk), return (admin with mandatory comments),
// revise (owner re-opens an Approved report). Only the Borescope module is
// touched.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { generateBorescopeReportPdf } from "@/lib/pdf/borescope-report";
import { Writable } from "stream";
import { writeFileSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import { WORKSPACE_ROOT } from "@/lib/workspace-root";

const PDF_STORAGE_DIR = `${WORKSPACE_ROOT}/storage/pdfs`;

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
    void generateBorescopeReportPdf(writable, report.id);
  });
  const buffer = writable.toBuffer();
  const safeName = report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const filePath = join(PDF_STORAGE_DIR, `borescope_${safeName}_${Date.now()}.pdf`);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, buffer);
  return { path: filePath, size: buffer.length };
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  // Read the body ONCE — a NextRequest body stream cannot be consumed twice.
  const body = await req.json().catch(() => ({}));
  const action = (body?.action ?? "").toString().trim();
  if (!["submit", "approve", "return", "revise"].includes(action)) {
    return NextResponse.json({ error: "action must be one of submit | approve | return | revise" }, { status: 400 });
  }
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
  const existing = await db.borescopeInspection.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";

  if (action === "submit") {
    if (!isAdmin && existing.inspectorId !== session.id) {
      return NextResponse.json({ error: "Forbidden — you can only submit your own reports" }, { status: 403 });
    }
    if (!["Draft", "Returned for Revision"].includes(existing.status)) {
      return NextResponse.json({ error: `Cannot submit a report in "${existing.status}" state` }, { status: 400 });
    }
    const updated = await db.borescopeInspection.update({
      where: { id },
      data: { status: "Submitted for Review", submittedAt: new Date() },
    });
    await recordAudit({
      userId: session.id, userName: session.name, action: "SUBMIT",
      entity: "BorescopeInspection", entityId: id,
      details: `Submitted Borescope Inspection report ${existing.reportNumber} for review`,
    });
    return NextResponse.json(updated);
  }

  if (action === "approve") {
    if (!isAdmin) {
      return NextResponse.json({ error: "Forbidden — only admins can approve reports" }, { status: 403 });
    }
    if (!["Submitted for Review", "Changes Pending Review"].includes(existing.status)) {
      return NextResponse.json({ error: `Cannot approve a report in "${existing.status}" state` }, { status: 400 });
    }
    // Stamp the approval FIRST (status + approvedAt, system time) so the
    // frozen PDF — built by re-reading the record — carries the automatic
    // Approved By name on the cover sign-off block.
    const updated = await db.borescopeInspection.update({
      where: { id },
      data: {
        status: "Approved",
        approvedById: session.id,
        approvedAt: new Date(),
        approvedByName: session.name,
      },
    });
    const persisted = await generateAndPersistPdf(updated);
    await db.borescopeInspection.update({
      where: { id },
      data: { pdfPath: persisted.path },
    });
    await recordAudit({
      userId: session.id, userName: session.name, action: "APPROVE",
      entity: "BorescopeInspection", entityId: id,
      details: `Approved Borescope Inspection report ${existing.reportNumber} (PDF frozen: ${persisted.size} bytes)`,
    });
    return NextResponse.json(updated);
  }

  if (action === "return") {
    if (!isAdmin) {
      return NextResponse.json({ error: "Forbidden — only admins can return reports" }, { status: 403 });
    }
    if (!["Submitted for Review", "Changes Pending Review"].includes(existing.status)) {
      return NextResponse.json({ error: `Cannot return a report in "${existing.status}" state` }, { status: 400 });
    }
    const comments = (body?.reviewComments ?? "").toString().trim();
    if (comments.length < 10) {
      return NextResponse.json({ error: "Review comments are mandatory (at least 10 characters)" }, { status: 400 });
    }
    const updated = await db.borescopeInspection.update({
      where: { id },
      data: {
        status: "Returned for Revision",
        returnedById: session.id,
        returnedAt: new Date(),
        reviewComments: comments,
      },
    });
    await recordAudit({
      userId: session.id, userName: session.name, action: "RETURN",
      entity: "BorescopeInspection", entityId: id,
      details: `Returned Borescope Inspection report ${existing.reportNumber} for revision`,
    });
    return NextResponse.json(updated);
  }

  // action === "revise"
  if (!isAdmin && existing.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden — you can only revise your own reports" }, { status: 403 });
  }
  if (existing.status !== "Approved") {
    return NextResponse.json({ error: "Only Approved reports can be revised" }, { status: 400 });
  }
  const updated = await db.borescopeInspection.update({
    where: { id },
    data: {
      status: "Changes Pending Review",
      revisionNumber: existing.revisionNumber + 1,
    },
  });
  await recordAudit({
    userId: session.id, userName: session.name, action: "REVISE",
    entity: "BorescopeInspection", entityId: id,
    details: `Reopened approved Borescope Inspection report ${existing.reportNumber} for revision`,
  });
  return NextResponse.json(updated);
}
