// GET /api/clients/[id]/plants - list the plants (locations) of one client.
// Used by the report forms' Client → Plant (location) selection: picking a
// client reloads its plants so the user can select the inspection location.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const client = await db.client.findUnique({ where: { id } });
  if (!client) {
    return NextResponse.json({ error: "Client not found" }, { status: 404 });
  }
  const plants = await db.plant.findMany({
    where: { clientId: id },
    orderBy: { name: "asc" },
    select: { id: true, name: true, location: true },
  });
  return NextResponse.json({ items: plants });
}
