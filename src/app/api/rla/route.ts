// GET  /api/rla  - list RLA assessments for the reports history
//                  (filters: q, clientId, status; employees see only their own)
// POST /api/rla  - create a new RLA report (first page) from the form's create
//                  dialog. Mirrors /api/ut-gov — the detail route (read /
//                  update / delete) lives at /api/rla/[id].

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { normalizeRlaFormState, defaultRlaFormState } from "@/lib/rla-form";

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

  const items = await db.rlaAssessment.findMany({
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

  // The create dialog enforces client and location — the API keeps the
  // same contract. The report number is generated from the RLA sequence
  // when the client does not supply one (admins may still type one).
  if (!clientId || !location) {
    return NextResponse.json(
      { error: "clientId and location are required" },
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

  const dupe = await db.rlaAssessment.findUnique({
    where: { clientId_reportNumber: { clientId, reportNumber: resolvedReportNumber } },
  });
  if (dupe) {
    return NextResponse.json(
      { error: `Report number '${resolvedReportNumber}' already exists for this client` },
      { status: 409 },
    );
  }

  const formState = normalizeRlaFormState(
    "RLA_FIRST_PAGE",
    body.formState ?? defaultRlaFormState("RLA_FIRST_PAGE"),
  );
  if (!formState) return NextResponse.json({ error: "Invalid formState" }, { status: 400 });

  const created = await db.rlaAssessment.create({
    data: {
      reportNumber: resolvedReportNumber,
      reportType: "RLA_FIRST_PAGE",
      clientId,
      plantId,
      location,
      inspectionDate: body.inspectionDate ? new Date(body.inspectionDate) : new Date(),
      inspectorId: session.id,
      inspectorName,
      status: "Draft",
      revisionNumber: 1,
      formState: JSON.stringify(formState),
    },
  });

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "CREATE",
    entity: "RlaAssessment",
    entityId: created.id,
    details: `Created RLA report ${created.reportNumber}`,
  });

  const full = await db.rlaAssessment.findUnique({
    where: { id: created.id },
    include: {
      client: true,
      plant: true,
      inspector: { select: { id: true, name: true } },
      approvedBy: { select: { id: true, name: true } },
    },
  });
  return NextResponse.json(full, { status: 201 });
}
