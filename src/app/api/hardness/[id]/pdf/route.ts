// ─── Hardness report PDF download/stream route ───
//
// GET /api/hardness/[id]/pdf
//
// - Approved report with a persisted PDF on disk → serve those exact bytes
//   (frozen at approval time, never re-generated) — fast and consistent.
// - Any other state → generate the PDF on the fly from the saved report data.
// - Generation errors are caught and returned as HTTP 500 JSON so the
//   request never hangs.
// - The response downloads as an attachment (same behaviour as the Metro
//   and Piping / Vessel / Tank PDF routes). The Report Preview renders the
//   same endpoint, so the preview and the download are always identical.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { generateHardnessReportPdf } from "@/lib/pdf/hardness-report";
import { Writable } from "stream";
import { existsSync, readFileSync } from "fs";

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

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const report = await db.hardnessInspection.findUnique({
    where: { id },
    include: { client: { select: { name: true } } },
  });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let pdf: Buffer;
  let sourceLabel = "generated";
  if (report.status === "Approved" && report.pdfPath && existsSync(report.pdfPath)) {
    // Approved report: serve the persisted PDF — the exact bytes that were
    // approved, without re-generating on every download.
    try {
      pdf = readFileSync(report.pdfPath);
      sourceLabel = `persisted (${report.pdfPath})`;
    } catch (err) {
      console.error("[HARDNESS PDF] Persisted read failed, regenerating:", err);
      pdf = Buffer.alloc(0);
    }
  } else {
    pdf = Buffer.alloc(0);
  }

  if (!pdf || pdf.length === 0) {
    const writable = new BufferWritable();
    try {
      await new Promise<void>((resolve, reject) => {
        writable.on("finish", () => resolve());
        writable.on("error", reject);
        generateHardnessReportPdf(writable, id).catch(reject);
      });
      pdf = writable.toBuffer();
      sourceLabel = `generated (${pdf.length} bytes)`;
    } catch (err) {
      // Generation failures must return an error, never hang the request.
      console.error("[HARDNESS PDF] Generation failed:", err);
      return NextResponse.json(
        {
          error:
            `PDF generation failed: ${(err as Error).message}. ` +
            `Check server logs for details.`,
        },
        { status: 500 },
      );
    }
  }
  if (pdf.length === 0) {
    return NextResponse.json({ error: "PDF generation produced no output" }, { status: 500 });
  }

  await recordAudit({
    userId: session.id, userName: session.name,
    action: "EXPORT", entity: "HardnessInspection", entityId: report.id,
    details: `Downloaded PDF for ${report.reportNumber} (${sourceLabel})`,
  });

  const safeName = report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_");
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safeName}.pdf"`,
      "Content-Length": String(pdf.length),
      "Cache-Control": "private, no-cache, no-store, must-revalidate",
    },
  });
}
