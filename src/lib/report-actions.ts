// ─── Shared report status-transition factory ───
// ECT / RFET / Hardness / VBT share the exact same workflow as UT (GOV):
//   submit (owner) → approve (admin, PDF frozen to disk) →
//   return (admin, mandatory comments) → revise (owner re-opens).
// Each module previously had NO /actions route while its detail view
// called `/api/<module>/<id>/actions` — Submit / Approve / Return 404'd
// (audit 2026-12-15). This factory re-implements the UT (GOV) logic once;
// the four module routes are thin adapters over it.
import { NextRequest, NextResponse } from "next/server";
import { Writable } from "stream";
import { writeFileSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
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

interface ActionsConfig {
  /** Prisma delegate name on the db client, e.g. "ectInspection". */
  delegate: string;
  /** Audit-log entity name, e.g. "EctInspection". */
  entity: string;
  /** Human module label used in audit details, e.g. "ECT". */
  label: string;
  /** Module PDF builder: (writable, reportId) — same signature everywhere. */
  generatePdf: (writable: Writable, reportId: string) => Promise<void>;
  /** Frozen-PDF filename prefix, e.g. "ect". */
  pdfFilePrefix: string;
  /** Optional extra detail in audit lines (e.g. the UT-GOV reportType). */
  kindOf?: (report: { reportType?: string | null }) => string;
}

export function createReportActionsHandler(config: ActionsConfig) {
  const model = (db as unknown as Record<string, {
    findUnique: (args: { where: { id: string } }) => Promise<Record<string, unknown> | null>;
    update: (args: { where: { id: string }; data: Record<string, unknown> }) => Promise<Record<string, unknown>>;
  }>)[config.delegate];
  if (!model) throw new Error(`Unknown Prisma delegate "${config.delegate}"`);

  async function generateAndPersistPdf(report: { id: string; reportNumber: string }): Promise<{ path: string; size: number }> {
    mkdirSync(PDF_STORAGE_DIR, { recursive: true });
    const writable = new BufferWritable();
    await new Promise<void>((resolve, reject) => {
      writable.on("finish", () => resolve());
      writable.on("error", reject);
      void config.generatePdf(writable, report.id);
    });
    const buffer = writable.toBuffer();
    const safeName = report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_");
    const filePath = join(PDF_STORAGE_DIR, `${config.pdfFilePrefix}_${safeName}_${Date.now()}.pdf`);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, buffer);
    return { path: filePath, size: buffer.length };
  }

  async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    // Read the body ONCE — a NextRequest body stream cannot be consumed twice.
    const body = await req.json().catch(() => ({}));
    const action = (body?.action ?? "").toString().trim();
    if (!["submit", "approve", "return", "revise"].includes(action)) {
      return NextResponse.json({ error: "action must be one of submit | approve | return | revise" }, { status: 400 });
    }

    const session = await getSession(req);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await ctx.params;
    const existing = await model.findUnique({ where: { id } });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const isAdmin = session.dashboardRole === "ADMIN";
    const kind = config.kindOf ? config.kindOf(existing as { reportType?: string | null }) : "";
    const kindText = kind ? ` ${kind}` : "";

    if (action === "submit") {
      if (!isAdmin && existing.inspectorId !== session.id) {
        return NextResponse.json({ error: "Forbidden — you can only submit your own reports" }, { status: 403 });
      }
      if (!["Draft", "Returned for Revision"].includes(existing.status as string)) {
        return NextResponse.json({ error: `Cannot submit a report in "${existing.status}" state` }, { status: 400 });
      }
      const updated = await model.update({
        where: { id },
        data: { status: "Submitted for Review", submittedAt: new Date() },
      });
      await recordAudit({
        userId: session.id, userName: session.name, action: "SUBMIT",
        entity: config.entity, entityId: id,
        details: `Submitted ${config.label}${kindText} report ${existing.reportNumber} for review`,
      });
      return NextResponse.json(updated);
    }

    if (action === "approve") {
      if (!isAdmin) {
        return NextResponse.json({ error: "Forbidden — only admins can approve reports" }, { status: 403 });
      }
      if (!["Submitted for Review", "Changes Pending Review"].includes(existing.status as string)) {
        return NextResponse.json({ error: `Cannot approve a report in "${existing.status}" state` }, { status: 400 });
      }
      // Stamp the approval FIRST (status + approvedAt, system time) so the
      // frozen PDF — built by re-reading the record — carries the automatic
      // Approved By date on the sign-off block.
      const updated = await model.update({
        where: { id },
        data: {
          status: "Approved",
          approvedById: session.id,
          approvedAt: new Date(),
          approvedByName: session.name,
        },
      });
      const persisted = await generateAndPersistPdf(updated as { id: string; reportNumber: string });
      await model.update({ where: { id }, data: { pdfPath: persisted.path } });
      await recordAudit({
        userId: session.id, userName: session.name, action: "APPROVE",
        entity: config.entity, entityId: id,
        details: `Approved ${config.label}${kindText} report ${existing.reportNumber} (PDF frozen: ${persisted.size} bytes)`,
      });
      return NextResponse.json(updated);
    }

    if (action === "return") {
      if (!isAdmin) {
        return NextResponse.json({ error: "Forbidden — only admins can return reports" }, { status: 403 });
      }
      if (!["Submitted for Review", "Changes Pending Review"].includes(existing.status as string)) {
        return NextResponse.json({ error: `Cannot return a report in "${existing.status}" state` }, { status: 400 });
      }
      const comments = (body?.reviewComments ?? "").toString().trim();
      if (comments.length < 10) {
        return NextResponse.json({ error: "Review comments are mandatory (at least 10 characters)" }, { status: 400 });
      }
      const updated = await model.update({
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
        entity: config.entity, entityId: id,
        details: `Returned ${config.label}${kindText} report ${existing.reportNumber} for revision`,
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
    const updated = await model.update({
      where: { id },
      data: {
        status: "Changes Pending Review",
        revisionNumber: (existing.revisionNumber as number) + 1,
      },
    });
    await recordAudit({
      userId: session.id, userName: session.name, action: "REVISE",
      entity: config.entity, entityId: id,
      details: `Reopened approved ${config.label}${kindText} report ${existing.reportNumber} for revision`,
    });
    return NextResponse.json(updated);
  }

  return { POST };
}
