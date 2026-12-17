// ─── Metro inspections: list + create ───
// Metro reports live in their own table (MetroInspection), independent
// from PipelineInspection. Filtering / pagination mirror the pipeline
// list route so the report history can merge both sources.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { METRO_TYPES, defaultMetroFormState } from "@/lib/metro-form";

export async function GET(req: NextRequest) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const clientId = searchParams.get("clientId") ?? "";
  const plantId = searchParams.get("plantId") ?? "";
  const status = searchParams.get("status") ?? "";
  const reportType = searchParams.get("reportType") ?? "";
  const q = (searchParams.get("q") ?? "").trim();

  const where: Record<string, unknown> = {};
  if (clientId) where.clientId = clientId;
  if (plantId) where.plantId = plantId;
  if (status) where.status = status;
  if (reportType) where.reportType = reportType;
  if (q) where.reportNumber = { contains: q };

  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin) where.inspectorId = session.id;

  const items = await db.metroInspection.findMany({
    where: where as never,
    include: {
      client: { select: { id: true, name: true } },
      plant: { select: { id: true, name: true, location: true } },
      inspector: { select: { id: true, name: true } },
      approvedBy: { select: { id: true, name: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: 500,
  });

  return NextResponse.json({ items });
}

export async function POST(req: NextRequest) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const reportNumber = (body.reportNumber ?? "").toString().trim();
  const clientId = (body.clientId ?? "").toString().trim();
  const reportType = (body.reportType ?? "").toString().trim();
  const inspectorName = (body.inspectorName ?? session.name).toString().trim();
  // Free-text location (any plant / yard / fabrication yard / project site /
  // other description). Legacy callers may still send plantId.
  const location = (body.location ?? "").toString().trim();
  const legacyPlantId = (body.plantId ?? "").toString().trim();

  if (!clientId || (!location && !legacyPlantId)) {
    return NextResponse.json(
      { error: "clientId and location are required" },
      { status: 400 },
    );
  }
  if (!METRO_TYPES.includes(reportType as never)) {
    return NextResponse.json({ error: `Invalid Metro report type '${reportType}'` }, { status: 400 });
  }

  // Manual report number only — the automatic numbering feature was
  // removed (2026-12-16). The user types the exact report number to use;
  // existing stored report numbers are never overwritten or renumbered.
  if (!reportNumber) {
    return NextResponse.json(
      { error: "Report number is required — please enter a report number" },
      { status: 400 },
    );
  }
  const resolvedReportNumber = reportNumber;

  // The optional plant link is kept only for legacy callers that still pass
  // plantId. New reports carry the location as typed text only.
  let plantId: string | null = null;
  let legacyPlantName = "";
  if (legacyPlantId) {
    const plant = await db.plant.findUnique({ where: { id: legacyPlantId } });
    if (!plant || plant.clientId !== clientId) {
      return NextResponse.json({ error: "Plant does not belong to the selected client" }, { status: 400 });
    }
    plantId = plant.id;
    legacyPlantName = plant.name;
  }
  const locationValue = location || legacyPlantName;

  const dupe = await db.metroInspection.findUnique({
    where: { clientId_reportNumber: { clientId, reportNumber: resolvedReportNumber } },
  });
  if (dupe) {
    return NextResponse.json(
      { error: `Report number '${resolvedReportNumber}' already exists for this client` },
      { status: 409 },
    );
  }

  const created = await db.metroInspection.create({
    data: {
      reportNumber: resolvedReportNumber,
      reportType,
      clientId,
      location: locationValue,
      plantId,
      inspectionDate: body.inspectionDate ? new Date(body.inspectionDate) : new Date(),
      inspectorId: session.id,
      inspectorName,
      status: "Draft",
      revisionNumber: 1,
      formState: JSON.stringify(defaultMetroFormState(reportType as never)),
    },
  });

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "CREATE",
    entity: "MetroInspection",
    entityId: created.id,
    details: `Created Metro report ${created.reportNumber} (${reportType})`,
  });

  return NextResponse.json(created, { status: 201 });
}
