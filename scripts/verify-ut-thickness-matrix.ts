// Verify the pipe-schedule thickness lookup for the mandatory test matrix,
// comparing BOTH data sources (DB PipeStandard for Pipeline UT, and the
// hardcoded VUTM_HORIZONTAL_SIZES chart for Vessel/Tank UT) so all three UT
// modules return identical values.
import { PrismaClient } from "@prisma/client";
import { readFile } from "node:fs/promises";

const prisma = new PrismaClient();

// NPS internal keys (slash-form, as stored) → the vulgar-fraction display the
// user expects to see in the dropdown.
const NPS_DISPLAY: Record<string, string> = {
  "1/2": "½″",
  "3/4": "¾″",
  "1": "1″",
  "1 1/2": "1½″",
  "2": "2″",
  "3": "3″",
  "4": "4″",
};

// (nps, scheduleCanonical) pairs to verify. scheduleCanonical matches the
// DB schedule column AND the VUTM chart keys (both use "SCH 40", "SCH 80"…;
// STD/XS/XXS differ in label between sources, so we test the numeric ones the
// user named: Sch 40, Sch 80).
const MATRIX: Array<[string, string]> = [
  ["2", "SCH 40"],
  ["3", "SCH 80"],
];

// Extra schedules available per NPS to list (so we can confirm "available
// schedules" for ½″, ¾″, 1″, 1½″, 4″).
const SCHEDULES_TO_PROBE = [
  "SCH 10", "SCH 20", "SCH 30", "SCH 40", "SCH 60", "SCH 80",
  "SCH 100", "SCH 120", "SCH 140", "SCH 160", "STD", "XS", "XXS",
  "SCH 10S", "SCH 40S", "SCH 80S", "SCH 5S", "SCH 160S",
  "SCH STD", "SCH XS", "SCH XXS",
];

async function main() {
  const dbRows = await prisma.pipeStandard.findMany({
    where: { nominalSizeInch: { in: Object.keys(NPS_DISPLAY) } },
    select: { nominalSizeInch: true, schedule: true, wallThicknessMm: true },
  });
  const dbMap = new Map<string, string>();
  for (const r of dbRows) dbMap.set(`${r.nominalSizeInch}|${r.schedule}`, String(r.wallThicknessMm));

  // Parse the hardcoded chart from vessel-ut-reference.ts (H = horizontal /
  // carbon steel — the chart Vessel/Tank UT use for the default empty MOC).
  const src = await readFile("src/lib/vessel-ut-reference.ts", "utf8");
  const vutmMap = new Map<string, string>();
  const horizBlock = src.slice(src.indexOf("VUTM_HORIZONTAL_SIZES"), src.indexOf("VUTM_VERTICAL_SIZES"));
  const entryRe = /H\(\s*"([^"]+)"\s*,\s*"[^"]*"\s*,\s*"[^"]*"\s*,\s*\{([^}]*)\}\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = entryRe.exec(horizBlock)) !== null) {
    const nps = m[1];
    const schedBody = m[2];
    const schedRe = /"([^"]+)"\s*:\s*"([^"]+)"/g;
    let s: RegExpExecArray | null;
    while ((s = schedRe.exec(schedBody)) !== null) {
      vutmMap.set(`${nps}|${s[1]}`, s[2]);
    }
  }

  console.log("=== MATRIX: 2″ Sch 40 + 3″ Sch 80 (must match across sources) ===");
  for (const [nps, sched] of MATRIX) {
    const db = dbMap.get(`${nps}|${sched}`) ?? "—";
    const vutm = vutmMap.get(`${nps}|${sched}`) ?? "—";
    const ok = db === vutm ? "OK" : "MISMATCH";
    console.log(`NPS ${NPS_DISPLAY[nps]} ${sched}: DB=${db} mm | Vessel/Tank chart=${vutm} mm  [${ok}]`);
  }

  console.log("\n=== Available schedules + thickness per NPS (DB = Pipeline UT) ===");
  for (const nps of ["1/2", "3/4", "1", "1 1/2", "4"]) {
    const avail = SCHEDULES_TO_PROBE
      .filter((s) => dbMap.has(`${nps}|${s}`))
      .map((s) => `${s}=${dbMap.get(`${nps}|${s}`)}`);
    console.log(`${NPS_DISPLAY[nps]}: ${avail.length ? avail.join(", ") : "(none in DB)"}`);
  }

  console.log("\n=== Same NPS via Vessel/Tank hardcoded chart ===");
  for (const nps of ["1/2", "3/4", "1", "1 1/2", "4"]) {
    const avail = SCHEDULES_TO_PROBE
      .filter((s) => vutmMap.has(`${nps}|${s}`))
      .map((s) => `${s}=${vutmMap.get(`${nps}|${s}`)}`);
    console.log(`${NPS_DISPLAY[nps]}: ${avail.length ? avail.join(", ") : "(none in chart)"}`);
  }

  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
