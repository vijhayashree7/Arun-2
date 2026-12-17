// GET /api/rla/logos/[file] - serve one of the TWO FIXED RLA report logos
//
// Only the two dedicated asset files from rla-logos.ts are served here —
// nothing dynamic (client logo uploads, client-name mappings, the shared
// ArunTech service logo) can be requested through or replace them. The
// on-screen RLA form header uses these URLs, mirroring the fixed cover
// header the PDF and Word generators draw from the same files.

import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import {
  RLA_COMPANY_LOGO_FILE,
  RLA_CLIENT_LOGO_FILE,
} from "@/lib/rla-logos";
import { WORKSPACE_ROOT } from "@/lib/workspace-root";

// Whitelist: the exact two permanent RLA assets — no traversal, no mapping.
const ALLOWED: Record<string, string> = {
  [RLA_COMPANY_LOGO_FILE]: "TQ Cert logo",
  [RLA_CLIENT_LOGO_FILE]: "TUV India logo",
};

export async function GET(req: NextRequest, ctx: { params: Promise<{ file: string }> }) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { file } = await ctx.params;
  if (!ALLOWED[file]) {
    return NextResponse.json({ error: "Unknown RLA logo asset" }, { status: 404 });
  }
  const p = join(WORKSPACE_ROOT, "storage", "logos", file);
  if (!existsSync(p)) {
    return NextResponse.json({ error: "RLA logo asset missing" }, { status: 404 });
  }
  const buf = readFileSync(p);
  const ext = file.split(".").pop()?.toLowerCase() || "png";
  const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : `image/${ext}`;
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": mime,
      "Content-Disposition": `inline; filename="${file}"`,
      "Content-Length": String(buf.length),
      // Permanent fixed asset — safe to cache aggressively client-side.
      "Cache-Control": "private, max-age=86400",
    },
  });
}
