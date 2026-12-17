// ─── Borescope report PDF download/stream route ───
// Same contract as the VBT / ECT / Hardness / UT (GOV) PDF routes: an
// Approved report serves the exact persisted bytes frozen at approval time;
// everything else is generated on the fly. The response downloads as an
// attachment.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { generateBorescopeReportPdf } from "@/lib/pdf/borescope-report";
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
  const report = await db.borescopeInspection.findUnique({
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
    try {
      pdf = readFileSync(report.pdfPath);
      sourceLabel = `persisted (${report.pdfPath})`;
    } catch (err) {
      console.error("[BORESCOPE PDF] Persisted read failed, regenerating:", err);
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
        generateBorescopeReportPdf(writable, id).catch(reject);
      });
      pdf = writable.toBuffer();
      sourceLabel = `generated (${pdf.length} bytes)`;
    } catch (err) {
      console.error("[BORESCOPE PDF] Generation failed:", err);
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
    action: "EXPORT", entity: "BorescopeInspection", entityId: report.id,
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
