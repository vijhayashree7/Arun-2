// GET /api/report-suggestions?field=<registry key>&q=<typed text>
//
// Smart-suggestion source for the report-details autocomplete. Returns the
// distinct previously-saved values of the requested field across the report
// types that store it — actual saved report data, never dummy values.
//
// De-duplication is case-insensitive and whitespace-trimmed ("asme sec v"
// and "ASME Sec V" are one suggestion; the most frequent original casing is
// shown). Results are ordered by how often a value was used, then
// alphabetically, limited to 8. `q` filters case-insensitively as a
// substring; an empty q returns the field's most common values.

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { SUGGESTION_FIELDS, isSuggestionField } from "@/lib/domain/report-suggestion-fields";

const LIMIT = 8;

export async function GET(req: NextRequest) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const params = req.nextUrl.searchParams;
  const fieldKey = params.get("field") ?? "";
  const q = (params.get("q") ?? "").trim().toLowerCase();
  if (!isSuggestionField(fieldKey)) {
    return NextResponse.json({ error: `Unknown suggestion field '${fieldKey}'` }, { status: 400 });
  }

  const counts = new Map<string, { display: string; count: number }>();
  const add = (raw: unknown) => {
    if (typeof raw !== "string") return;
    const v = raw.trim();
    if (!v) return;
    const key = v.toLowerCase();
    const hit = counts.get(key);
    if (hit) hit.count += 1;
    else counts.set(key, { display: v, count: 1 });
  };

  for (const src of SUGGESTION_FIELDS[fieldKey].sources) {
    try {
      let sql: string;
      if (src.jsonPath) {
        const je = `json_extract("${src.table}"."${src.column}", '${src.jsonPath}')`;
        sql = `SELECT ${je} AS v FROM "${src.table}" WHERE ${je} IS NOT NULL LIMIT 2000`;
      } else {
        sql = `SELECT "${src.column}" AS v FROM "${src.table}" WHERE "${src.column}" IS NOT NULL LIMIT 2000`;
      }
      const rows = (await db.$queryRawUnsafe(sql)) as Array<{ v: unknown }>;
      for (const r of rows ?? []) add(r.v);
    } catch {
      // A missing table/column or an unavailable JSON function on one
      // source must never break the whole suggestion lookup — skip it.
    }
  }

  let suggestions = Array.from(counts.values())
    .filter((s) => !q || s.display.toLowerCase().includes(q))
    .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display))
    .slice(0, LIMIT)
    .map((s) => s.display);

  if (suggestions.length === 0 && q) {
    suggestions = Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display))
      .slice(0, LIMIT)
      .map((s) => s.display);
  }

  return NextResponse.json({ field: fieldKey, label: SUGGESTION_FIELDS[fieldKey].label, suggestions });
}
