// ─── PIPELINE (Piping) report WORD (.docx) download route ───
// The editable counterpart of the PDF route: same session / ownership
// checks and the same audit record, but the .docx is ALWAYS generated live
// from the saved report row (an approved report's Word file stays editable
// — nothing is frozen). Only the Pipeline / Piping module is touched.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { generatePipelineReportWord } from "@/lib/word/pipeline-report";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const report = await db.pipelineInspection.findUnique({
    where: { id },
    select: { id: true, reportNumber: true, inspectorId: true },
  });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let docx: Buffer;
  try {
    docx = await generatePipelineReportWord(id);
  } catch (err) {
    console.error("[PIPELINE WORD] Generation failed:", err);
    return NextResponse.json(
      { error: `Word generation failed: ${(err as Error).message}` },
      { status: 500 },
    );
  }
  if (!docx || docx.length === 0) {
    return NextResponse.json({ error: "Word generation produced no output" }, { status: 500 });
  }

  await recordAudit({
    userId: session.id, userName: session.name,
    action: "EXPORT", entity: "PipelineInspection", entityId: report.id,
    details: `Downloaded Word document for ${report.reportNumber} (${docx.length} bytes)`,
  });

  const safeName = report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_");
  return new NextResponse(new Uint8Array(docx), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${safeName}.docx"`,
      "Content-Length": String(docx.length),
      "Cache-Control": "private, no-cache, no-store, must-revalidate",
    },
  });
}
