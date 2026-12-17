// ─── UT (GOV): list + create ───
// TENTH main report category. Two INDEPENDENT report types share this API
// (they never merge): VESSEL_UT (Vessel UT) and PIPING_UT (Piping UT).
// Lives in its own table (UtGovReport), fully independent from
// PipelineInspection, MetroInspection, VbtInspection, EctInspection,
// RfetInspection and HardnessInspection — none of those are touched.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import {
  UT_GOV_TYPES,
  isUtGovReportType,
  defaultUtGovFormState,
  normalizeUtGovFormState,
  type UtGovReportType,
} from "@/lib/ut-gov-form";

export async function GET(req: NextRequest) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const clientId = searchParams.get("clientId") ?? "";
  const status = searchParams.get("status") ?? "";
  const reportType = searchParams.get("reportType") ?? "";
  const q = (searchParams.get("q") ?? "").trim();

  const where: Record<string, unknown> = {};
  if (isUtGovReportType(reportType)) where.reportType = reportType;
  if (clientId) where.clientId = clientId;
  if (status) where.status = status;
  if (q) where.reportNumber = { contains: q };

  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin) where.inspectorId = session.id;

  const items = await db.utGovReport.findMany({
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
  const plantId = (body.plantId ?? "").toString().trim() || null;
  const location = (body.location ?? "").toString().trim();
  const inspectorName = (body.inspectorName ?? session.name).toString().trim();
  const reportType = (body.reportType ?? "").toString().trim();

  if (!clientId || !location) {
    return NextResponse.json(
      { error: "clientId and location are required" },
      { status: 400 },
    );
  }
  if (!isUtGovReportType(reportType)) {
    return NextResponse.json(
      { error: "reportType must be VESSEL_UT or PIPING_UT" },
      { status: 400 },
    );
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

  const client = await db.client.findUnique({ where: { id: clientId } });
  if (!client) return NextResponse.json({ error: "Client not found" }, { status: 400 });

  const dupe = await db.utGovReport.findUnique({
    where: { clientId_reportNumber: { clientId, reportNumber: resolvedReportNumber } },
  });
  if (dupe) {
    return NextResponse.json(
      { error: `Report number '${resolvedReportNumber}' already exists for this client` },
      { status: 409 },
    );
  }

  const variant = reportType as UtGovReportType;
  const created = await db.utGovReport.create({
    data: {
      reportNumber: resolvedReportNumber,
      reportType: variant,
      clientId,
      plantId,
      location,
      inspectionDate: body.inspectionDate ? new Date(body.inspectionDate) : new Date(),
      inspectorId: session.id,
      inspectorName,
      status: "Draft",
      revisionNumber: 1,
      // Persist the form data the editor already collected on step 1 at
      // CREATION time (technical data, rows …) — storing defaults here would
      // wipe everything the user typed before the first save. A brand-new
      // report is seeded with its variant's reference-standard entries.
      formState: JSON.stringify(normalizeUtGovFormState(body.formState ?? defaultUtGovFormState(variant), variant)),
    },
  });

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "CREATE",
    entity: "UtGovReport",
    entityId: created.id,
    details: `Created UT (GOV) ${variant} report ${created.reportNumber}`,
  });

  return NextResponse.json(created, { status: 201 });
}
