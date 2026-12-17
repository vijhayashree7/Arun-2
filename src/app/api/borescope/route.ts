// GET  /api/borescope  - list Borescope Inspection reports for the reports
//                        history (filters: q, clientId, status; employees
//                        see only their own)
// POST /api/borescope  - create a new Borescope report from the form's first
//                        save
// Mirrors /api/hardness and /api/ut-gov — the detail route lives at
// /api/borescope/[id]. Only the Borescope module is touched.

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { normalizeBorescopeFormState, defaultBorescopeFormState, BORESCOPE_REPORT_TYPE } from "@/lib/borescope-form";

export async function GET(req: NextRequest) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const clientId = searchParams.get("clientId") ?? "";
  const status = searchParams.get("status") ?? "";
  const q = (searchParams.get("q") ?? "").trim();

  const where: Record<string, unknown> = {};
  if (clientId) where.clientId = clientId;
  if (status) where.status = status;
  if (q) where.reportNumber = { contains: q };

  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin) where.inspectorId = session.id;

  const items = await db.borescopeInspection.findMany({
    where,
    include: {
      client: { select: { id: true, name: true } },
      plant: { select: { id: true, name: true, location: true } },
      inspector: { select: { id: true, name: true } },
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

  if (!clientId) {
    return NextResponse.json(
      { error: "clientId is required" },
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

  const dupe = await db.borescopeInspection.findUnique({
    where: { clientId_reportNumber: { clientId, reportNumber: resolvedReportNumber } },
  });
  if (dupe) {
    return NextResponse.json(
      { error: `Report number '${resolvedReportNumber}' already exists for this client` },
      { status: 409 },
    );
  }

  const created = await db.borescopeInspection.create({
    data: {
      reportNumber: resolvedReportNumber,
      reportType: BORESCOPE_REPORT_TYPE,
      clientId,
      plantId,
      location,
      inspectionDate: body.inspectionDate ? new Date(body.inspectionDate) : new Date(),
      inspectorId: session.id,
      inspectorName,
      status: "Draft",
      revisionNumber: 1,
      // Persist the form data the editor already collected at CREATION time —
      // storing defaults here would wipe everything the user typed (same
      // policy as /api/hardness and /api/ut-gov).
      formState: JSON.stringify(
        normalizeBorescopeFormState(body.formState ?? defaultBorescopeFormState()),
      ),
    },
  });

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "CREATE",
    entity: "BorescopeInspection",
    entityId: created.id,
    details: `Created Borescope Inspection report ${created.reportNumber}`,
  });

  const full = await db.borescopeInspection.findUnique({
    where: { id: created.id },
    include: {
      client: true,
      plant: true,
      inspector: { select: { id: true, name: true } },
      approvedBy: { select: { id: true, name: true } },
      photos: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    },
  });
  return NextResponse.json(full, { status: 201 });
}
