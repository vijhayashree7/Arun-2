// Test harness: builds a Tank RLA report with 3 shell drawings + Shell-1..4
// (distinct Asset No / MOC / Nominal, decimal readings, Shell-1 with ~40 rows
// to force a multi-page table) and renders the PDF to download/.
import { db } from "@/lib/db";
import { generateTankRlaReportPdf } from "@/lib/pdf/tank-rla-report";
import {
  normalizeTankRlaFormState,
  defaultTankRlaFormState,
  defaultShellDrawing,
  defaultUtShell,
  defaultUtReadingRow,
  defaultNozzleRow,
  TANK_RLA_UT_LOCATIONS,
} from "@/lib/tank-rla-form";
import { createWriteStream } from "fs";

async function main() {
  const client = await db.client.findFirst();
  const inspector = await db.user.findFirst({ where: { role: "ADMIN" } });
  if (!client || !inspector) throw new Error("Need at least one client + one ADMIN user");

  const imgs = [
    "storage/tank-rla/TRLA_2026_QA-711B_drawing_2026-12-16T06-42-44-441.jpg",
    "storage/tank-rla/TRLA_2026_QA-57E3_drawing_2026-12-16T06-43-00-716.jpg",
    "storage/logos/rla-client-tuv-india.png",
  ];

  const base = defaultTankRlaFormState();
  base.frontCaption1 = "Test Storage Tank TK-001";
  base.frontCaption2 = "Remaining Life Assessment — Shell UT Thickness Measurement";
  base.mainImagePath = imgs[0];
  base.tech.assetNo = "TK-001";
  base.tech.material = "Carbon Steel";
  base.nozzleRows = [{ ...defaultNozzleRow(), nozzleNo: "N1", description: "Inlet", size: "6", schedule: "SCH40", thickness: "7.11" }];

  base.shellDrawings = imgs.map((p, i) => ({
    ...defaultShellDrawing(i + 1),
    imagePath: p,
    heading: `Tank Drawing – Shell ${i + 1}`,
    caption: `Shell isometric drawing ${i + 1} — reference layout for UT scanning locations.`,
  }));

  const mkShell = (n: number, asset: string, moc: string, nominal: string, nrows: number) => {
    const s = defaultUtShell(n);
    s.label = `Shell-${n}`;
    s.assetNo = asset;
    s.moc = moc;
    s.nominalThickness = nominal;
    const rows = [];
    for (let r = 0; r < nrows; r += 1) {
      const row = defaultUtReadingRow();
      row.rowLabel = ((r + 1) * 0.5).toFixed(2); // scanning height 0.50, 1.00, 1.50 …
      row.readings = Array.from({ length: TANK_RLA_UT_LOCATIONS }, (_, c) => {
        const baseV = Number(nominal) - 0.4;
        const v = baseV + c * 0.06 - (r % 4) * 0.05 + (r * 0.02);
        return v.toFixed(2); // decimals e.g. 7.77, 7.83, 8.10, 12.70
      });
      rows.push(row);
    }
    s.rows = rows;
    return s;
  };

  base.utShells = [
    mkShell(1, "TK-001-S1", "SA-516 Gr.70", "8.0", 40),   // multi-page table
    mkShell(2, "TK-001-S2", "SA-516 Gr.70", "10.0", 12),
    mkShell(3, "TK-001-S3", "SA-516 Gr.60", "12.0", 8),
    mkShell(4, "TK-001-S4", "SA-516 Gr.70", "6.5", 6),
  ];

  base.observations = [{ id: "o1", text: "Shell UT readings are within the acceptable corrosion allowance. Minimum thickness observed at Shell-1, Loc-3." }];
  base.conclusions = [{ id: "c1", componentArea: "Shell – Shell-1", observation: "Min thickness 7.40 mm observed at Loc-3.", recommendation: "Continue monitoring at the next scheduled turnaround." }];

  const state = normalizeTankRlaFormState(base);
  const reportNumber = "TRLA/TEST-SHELL";
  await db.tankRlaAssessment.deleteMany({ where: { reportNumber } });
  const report = await db.tankRlaAssessment.create({
    data: {
      reportNumber,
      reportType: "TANK_RLA",
      clientId: client.id,
      inspectorId: inspector.id,
      inspectorName: inspector.name,
      formState: JSON.stringify(state),
      status: "Draft",
    },
  });

  const outPath = "/home/z/my-project/download/tank-rla-shell-test.pdf";
  const ws = createWriteStream(outPath);
  await generateTankRlaReportPdf(ws, report.id);
  console.log("PDF written:", outPath, "reportId:", report.id);
  await db.$disconnect();
}

main().catch((e) => { console.error("TEST FAILED:", e); process.exit(1); });
