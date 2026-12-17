// Verification script (read-only — no DB writes, no report deletion).
// 1. Lists every existing Tank RLA report.
// 2. Runs normalizeTankRlaFormState on each saved formState and prints the
//    migrated shape (filled tech fields, nozzles + thickness, observations,
//    conclusions) — proves legacy label/value data migrates without loss.
// 3. Generates a PDF from a chosen report and reports file size + page count.
import { createWriteStream, statSync } from "fs";
import { db } from "@/lib/db";
import {
  normalizeTankRlaFormState,
  buildTankRlaSectionPlan,
  tankRlaTechHasData,
} from "@/lib/tank-rla-form";
import { generateTankRlaReportPdf } from "@/lib/pdf/tank-rla-report";

function safeParse(s: string | null): unknown {
  if (!s) return {};
  try { return JSON.parse(s); } catch { return {}; }
}

async function main() {
  const reports = await db.tankRlaAssessment.findMany({
    orderBy: { createdAt: "asc" },
    select: { id: true, reportNumber: true, status: true, formState: true, createdAt: true },
  });
  console.log(`\n=== ${reports.length} Tank RLA report(s) ===`);
  let pick: { id: string; reportNumber: string } | null = null;
  for (const r of reports) {
    const state = normalizeTankRlaFormState(safeParse(r.formState));
    const techFilled = Object.entries(state.tech)
      .filter(([, v]) => String(v ?? "").trim() !== "")
      .map(([k]) => k);
    const nozzles = state.nozzleRows;
    const nozzlesWithThickness = nozzles.filter((n) => n.thickness.trim() !== "").length;
    const plan = buildTankRlaSectionPlan(state);
    console.log(`\n— ${r.reportNumber} [${r.status}] (formState ${r.formState?.length ?? 0} bytes)`);
    console.log(`  tech fields filled (${techFilled.length}): ${techFilled.join(", ") || "—"}`);
    console.log(`  techExtra rows: ${state.techExtra.length}`);
    console.log(`  nozzles: ${nozzles.length} (with measured thickness: ${nozzlesWithThickness})`);
    if (nozzles[0]) {
      console.log(`  nozzle[0]: no=${nozzles[0].nozzleNo}${nozzles[0].nozzleNo === "__custom__" ? `(${nozzles[0].nozzleNoCustom})` : ""} size=${nozzles[0].size} sched=${nozzles[0].schedule} thk=${nozzles[0].thickness || "(blank)"}`);
    }
    console.log(`  observations: ${state.observations.length}; conclusions: ${state.conclusions.length}`);
    if (state.conclusions[0]) {
      console.log(`  conclusion[0]: area=${state.conclusions[0].componentArea.slice(0, 40)} | obs=${state.conclusions[0].observation.slice(0, 40)} | rec=${state.conclusions[0].recommendation.slice(0, 40)}`);
    }
    console.log(`  section plan: ${plan.map((p) => `${p.num}.${p.title}`).join(" → ") || "(none — empty report)"}`);
    if (!pick) pick = { id: r.id, reportNumber: r.reportNumber };
  }

  // Generate a PDF from the first report (or the one with the most content).
  let target = pick;
  let best = -1;
  for (const r of reports) {
    const state = normalizeTankRlaFormState(safeParse(r.formState));
    const score = Object.values(state.tech).filter((v) => String(v ?? "").trim()).length
      + state.nozzleRows.length + state.conclusions.length + state.observations.length;
    if (score > best) { best = score; target = { id: r.id, reportNumber: r.reportNumber }; }
  }
  if (!target) { console.log("\nNo reports to render."); return; }
  const out = `/home/z/my-project/scripts/_verify/${target.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_")}.pdf`;
  console.log(`\n=== Generating PDF from ${target.reportNumber} → ${out} ===`);
  await new Promise<void>((resolve, reject) => {
    const ws = createWriteStream(out);
    ws.on("finish", resolve);
    ws.on("error", reject);
    generateTankRlaReportPdf(ws, target!.id).catch(reject);
  });
  const st = statSync(out);
  // Page count: count "/Type /Page" occurrences (not /Pages) via a quick grep.
  const { execSync } = await import("child_process");
  let pages = -1;
  try {
    const m = execSync(`grep -a -o '/Type[^s][^P]Page' ${out} | wc -l`).toString().trim();
    pages = Number(m);
  } catch { /* ignore */ }
  console.log(`PDF written: ${(st.size / 1024).toFixed(1)} KB, ~${pages} page(s).`);

  await db.$disconnect();
}

main().catch((e) => { console.error("VERIFY FAILED:", e); process.exit(1); });
