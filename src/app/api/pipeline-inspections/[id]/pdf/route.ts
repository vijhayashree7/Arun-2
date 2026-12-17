// GET  /api/pipeline-inspections/[id]/pdf
//
// Download the PDF for a pipeline inspection report (PORTRAIT — the only
// download option in the app; the orientation parameter was removed).
// - If the report is Approved AND a persisted PDF exists on disk, serve that
//   file directly (the exact bytes that were approved — never re-generated).
//   Persisted PDFs are generated in portrait at approval time.
// - If the report is in Draft/Submitted/Returned state, generate a preview PDF
//   on-the-fly in portrait.
//
// Only the relations the report type actually renders are loaded — the
// thickness tables and the DPT/MPT observation tables are the heaviest
// and are skipped for types that never read them.
//
// The generated PDF includes:
//   Page 1: Report header details
//   Pages 2-N: Engineering drawings (one per page, if attached)
//              — image formats are embedded directly
//              — PDF drawings are rasterized page-by-page via pdftoppm
//   Next page: Measurement table
//   Following pages: Inspection description, findings, photos, sign-off

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import type { LinkedDrawing } from "@/lib/pdf/pipeline-report";
import { readFileSync, existsSync } from "fs";
import { createHash } from "crypto";

async function generatePdfBuffer(
  report: any,
  linkedDrawings: LinkedDrawing[],
): Promise<Buffer> {
  // Generation runs in an isolated child process (src/lib/pdf/gen-worker.ts):
  // decoding photographs/certificates uses native libvips memory and the
  // two-pass TOC render doubles the work — in the long-lived server those
  // allocations fragmented the heap until the kernel OOM-killed the whole
  // app on photo-heavy reports. A per-request child releases every byte
  // back to the OS when it exits, so the server never accumulates it.
  const { spawn } = await import("child_process");
  const { join } = await import("path");
  const workerPath = join(process.cwd(), "src", "lib", "pdf", "gen-worker.ts");
  const payload = JSON.stringify({
    report,
    measurements: (report.measurements ?? []) as never,
    photos: report.reportPhotos ?? [],
    linkedDrawings,
    orientation: "portrait",
  });
  return await new Promise<Buffer>((resolve, reject) => {
    const child = spawn("bun", [workerPath], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    const chunks: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.stderr.on("data", (c: Buffer) => { stderr += c.toString(); });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("PDF generation timed out."));
    }, 180_000);
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      // Forward the worker's own log lines (page/memory probes) to the
      // server log so generation failures are diagnosable after the fact.
      const workerLog = stderr
        .split("\n")
        .filter((l) => l.startsWith("[PDFGEN]") || l.startsWith("[IMGPREP"))
        .join(" | ");
      if (workerLog) console.log(`[PDFWORKER] ${workerLog.slice(-1200)}`);
      if (code === 0 && chunks.length > 0) {
        resolve(Buffer.concat(chunks));
        return;
      }
      let workerError = `PDF generation failed (exit ${code}).`;
      const lastLine = stderr.trim().split("\n").pop() ?? "";
      try {
        workerError = (JSON.parse(lastLine) as { error?: string }).error ?? workerError;
      } catch {
        // Non-JSON stderr — surface its tail directly so failures on the
        // worker side are diagnosable from the HTTP response alone.
        if (stderr.trim()) workerError = stderr.trim().slice(-400);
      }
      reject(new Error(workerError));
    });
    child.stdin.end(payload);
  });
}

// ═══════════════════════════════════════════════════════════════════
// Generated-PDF cache (non-approved reports).
// KEY: report id + a content fingerprint — report.updatedAt (bumps on any
// field edit), status, and for every photo / certificate / drawing link
// the identity + order + manual caption of the row. Any change that can
// alter the PDF changes the key; an unchanged report re-downloads
// instantly instead of re-reading every image and re-rendering twice.
// Bounded to 8 entries (oldest evicted) — buffers are a few hundred KB.
// Approved reports bypass this entirely: they serve the frozen bytes
// persisted at approval time.
// ═══════════════════════════════════════════════════════════════════
const generatedPdfCache = new Map<string, Buffer>();
const GENERATED_PDF_CACHE_MAX = 8;

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await ctx.params;

  // Lightweight first query: the report type decides which heavy relations
  // are actually rendered by the PDF generator, so we skip the rest
  // (fewer queries per download — measurements+standards and the
  // observation tables are the most expensive ones).
  const meta = await db.pipelineInspection.findUnique({
    where: { id },
    select: { reportType: true },
  });
  if (!meta) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const t = meta.reportType;
  // Thickness tables are rendered only for the thickness report; DPT/MPT
  // observation tables only for those types (plus the legacy types, kept
  // for compatibility with old rows).
  const usesMeasurements = t === "PIPELINE_THICKNESS";
  const usesDptObservations =
    t === "PIPELINE_DPT" || t === "VESSEL_DPT" || t === "PIPELINE_MPT" ||
    t === "PIPELINE_VISUAL" || t === "PIPELINE_CONDITION" || t === "RLE";
  const usesVisualObservations = t === "PIPELINE_VISUAL" || t === "PIPELINE_CONDITION";

  const include: Prisma.PipelineInspectionInclude = {
    // Contact/address fields feed the Client Details row of the
    // Tank / Vessel first-page information table.
    client: { select: { id: true, name: true, logoPath: true, contactName: true, contactPhone: true, contactEmail: true, address: true } },
    plant: { select: { id: true, name: true, location: true, address: true } },
    inspector: { select: { id: true, name: true, email: true } },
    approver: { select: { id: true, name: true, email: true } },
    reportPhotos: { orderBy: { sortOrder: "asc" } },
    // Inspection certificates (equipment + personnel)
    certificates: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    // Linked engineering drawings with their revisions — we resolve the
    // correct revision (the one referenced by the link, else the active
    // revision, else the latest) into a flat LinkedDrawing[] for the
    // PDF generator.
    drawingLinks: {
      include: {
        drawing: {
          include: {
            client: { select: { id: true, name: true } },
            plant: { select: { id: true, name: true } },
            equipment: { select: { id: true, name: true } },
            revisions: { orderBy: { createdAt: "desc" } },
          },
        },
      },
    },
  };
  if (usesMeasurements) {
    include.measurements = {
      orderBy: { sortOrder: "asc" },
      include: {
        componentType: { select: { id: true, code: true, label: true } },
        standard: {
          select: {
            id: true, standard: true, edition: true, nominalSizeInch: true,
            schedule: true, wallThicknessMm: true, isVerified: true,
          },
        },
      },
    };
  }
  if (usesDptObservations) include.dptObservations = { orderBy: { sortOrder: "asc" } };
  if (usesVisualObservations) include.visualObservations = { orderBy: { sortOrder: "asc" } };

  // Load the report with exactly the relations this type renders.
  const report = await db.pipelineInspection.findUnique({ where: { id }, include });

  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // PERMISSION: employees can only download their own reports
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json(
      { error: "Forbidden — you can only download your own reports" },
      { status: 403 },
    );
  }

  // Resolve linked drawings into a flat array. Prisma's dynamic include
  // (built at runtime per report type) does not preserve nested payload
  // types, so the resolved shapes are declared explicitly here.
  type IncludedDrawingLink = {
    drawingRevisionId: string | null;
    caption?: string | null;
    drawing: {
      id: string; title: string; drawingNumber: string; drawingType: string;
      client?: { name: string } | null;
      plant?: { name: string } | null;
      revisions: Array<{
        id: string; revisionNumber: string; isActive: boolean;
        fileName: string; filePath: string; fileExtension: string; mimeType: string;
      }>;
    };
  };
  const links = (report.drawingLinks ?? []) as unknown as IncludedDrawingLink[];
  const linkedDrawings: LinkedDrawing[] = [];
  for (const link of links) {
    const drawing = link.drawing;
    const activeRev = link.drawingRevisionId
      ? drawing.revisions.find((r) => r.id === link.drawingRevisionId)
      : drawing.revisions.find((r) => r.isActive) ?? drawing.revisions[0];

    if (activeRev) {
      linkedDrawings.push({
        id: drawing.id,
        title: drawing.title,
        drawingNumber: drawing.drawingNumber,
        drawingType: drawing.drawingType,
        revisionNumber: activeRev.revisionNumber,
        fileName: activeRev.fileName,
        filePath: activeRev.filePath,
        fileExtension: activeRev.fileExtension,
        mimeType: activeRev.mimeType,
        clientName: drawing.client?.name,
        plantName: drawing.plant?.name,
        caption: link.caption ?? null,
      });
    }
  }

  let buf: Buffer;
  let sourceLabel: string;

  if (report.status === "Approved" && report.pdfPath && existsSync(report.pdfPath)) {
    // Approved report: serve the persisted PDF from disk.
    // This is the EXACT bytes that were approved — frozen at approval time
    // (generated in portrait by the approve route).
    buf = readFileSync(report.pdfPath);
    sourceLabel = `persisted (${report.pdfPath})`;
  } else {
    // Content fingerprint: everything that can change the rendered PDF.
    const fingerprint = JSON.stringify([
      report.updatedAt,
      report.status,
      // Client record fields shown on the first page (name + logo + the
      // Client Details contact composition) — editing the client's contact
      // data must invalidate the cached front page.
      report.client,
      (report.reportPhotos ?? []).map((p: { id: string; sortOrder: number; caption: string | null; fileName: string }) =>
        [p.id, p.sortOrder, p.caption, p.fileName]),
      (report.certificates ?? []).map((c: { id: string; sortOrder: number; caption: string | null; title: string; fileName: string }) =>
        [c.id, c.sortOrder, c.caption, c.title, c.fileName]),
      links.map((l) => [l.drawing.id, l.drawingRevisionId, l.caption ?? "", l.drawing.revisions.map((r) => r.id)]),
    ]);
    const cacheKey = `${id}#${createHash("md5").update(fingerprint).digest("hex")}`;
    const cached = generatedPdfCache.get(cacheKey);
    if (cached) {
      generatedPdfCache.delete(cacheKey);
      generatedPdfCache.set(cacheKey, cached); // refresh recency
      buf = cached;
      sourceLabel = `cached (fingerprint match, ${buf.length} bytes)`;
    } else {
    // Generate a fresh portrait PDF
    try {
      buf = await generatePdfBuffer(report, linkedDrawings);
      sourceLabel =
        `generated portrait (${buf.length} bytes, ${linkedDrawings.length} drawings)`;
    } catch (err) {
      console.error("[PDF] Generation failed:", err);
      return NextResponse.json(
        {
          error:
            `PDF generation failed: ${(err as Error).message}. ` +
            `Check server logs for details.`,
        },
        { status: 500 },
      );
    }
    generatedPdfCache.set(cacheKey, buf);
    while (generatedPdfCache.size > GENERATED_PDF_CACHE_MAX) {
      const oldest = generatedPdfCache.keys().next().value as string;
      generatedPdfCache.delete(oldest);
    }
    }
  }

  await recordAudit({
    userId: session.id, userName: session.name,
    action: "EXPORT", entity: "PipelineInspection", entityId: report.id,
    details: `Downloaded PDF (portrait) for ${report.reportNumber} (${sourceLabel})`,
  });

  const safeReportNumber = report.reportNumber.replace(/[^a-zA-Z0-9-]/g, "_");
  const filename = `Inspection_Report_${safeReportNumber}.pdf`;

  // Note: Buffer is a valid BodyInit at runtime in the Node.js runtime,
  // but the DOM lib type doesn't include Buffer in BodyInit. Cast to
  // BodyInit to satisfy TypeScript without changing runtime behavior.
  return new NextResponse(buf as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(buf.length),
      "Cache-Control": "private, no-cache, no-store, must-revalidate",
    },
  });
}
