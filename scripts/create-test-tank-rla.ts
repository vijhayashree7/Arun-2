// Creates ONE rich new-shape Tank RLA test report, generates its PDF, then
// DELETES the test report (existing reports are never touched). Verifies the
// full new rendering paths: 4-col Conclusions (multiline), 5-col Nozzles
// (measured thickness, Custom N6A, size-dependent schedule, Custom size),
// multiple Observations, named Tank Technical Data with units.
import { createWriteStream, statSync, rmSync } from "fs";
import { db } from "@/lib/db";
import {
  defaultTankRlaFormState,
  defaultConclusionRow,
  defaultObservationEntry,
  defaultNozzleRow,
  defaultShellDrawing,
  defaultUtShell,
  defaultUtReadingRow,
  TANK_RLA_CUSTOM,
  normalizeTankRlaFormState,
  buildTankRlaSectionPlan,
  type TankRlaFormState,
} from "@/lib/tank-rla-form";
import { generateTankRlaReportPdf } from "@/lib/pdf/tank-rla-report";

function rid(p: string) { return `${p}-${Math.random().toString(36).slice(2, 8)}`; }

async function main() {
  // Reuse an existing report's client/inspector so FKs are valid.
  const donor = await db.tankRlaAssessment.findFirst({
    select: { clientId: true, plantId: true, location: true, inspectorId: true, inspectorName: true },
  });
  if (!donor) throw new Error("No existing Tank RLA report to reuse client/inspector from.");

  const state: TankRlaFormState = {
    ...defaultTankRlaFormState(),
    reportDate: "2026-12-17",
    frontCaption1: "Tank TK-VERIFY-01",
    frontCaption2: "Fixed Cone Roof Sulphuric Acid Storage Tank",
    tech: {
      ...defaultTankRlaFormState().tech,
      assetNo: "TK-VERIFY-01",
      assetDescription: "Sulphuric Acid Storage Tank",
      capacity: "5000",
      fluidHandled: "H2SO4 98%",
      material: "Carbon Steel (IS 2062)",
      corrosionAllowance: "1.6",
      jointEfficiency: "0.85",
      designPressure: "0.5",
      designPressureUnit: "bar",
      operatingPressure: "0.3",
      operatingPressureUnit: "bar",
      designTemperature: "65",
      operatingTemperature: "45",
      shellThickness: "8.0",
      roofThickness: "5.0",
      bottomPlateThickness: "6.0",
      internalDiameter: "18.0",
      nominalTankDiameter: "18.0",
      tankHeight: "14.5",
      totalTankHeight: "15.2",
      assetPosition: "Vertical",
      designCode: "API 650",
      specificGravity: "1.84",
      designSpecificGravity: "1.20",
      tankType: "Vertical Cylindrical",
      roofType: "Fixed Cone Roof",
      foundationType: "RCC Ring Wall",
      designLiquidLevel: "14.0",
      maxOperatingLiquidLevel: "13.5",
      applicableDesignStandard: "API 650, 13th Edition",
    },
    nozzleRows: [
      { ...defaultNozzleRow(), nozzleNo: "N1", description: "Inlet", size: "6", schedule: "40", thickness: "7.2" },
      { ...defaultNozzleRow(), nozzleNo: "N2", description: "Vent", size: "8", schedule: "STD", thickness: "9.1" },
      { ...defaultNozzleRow(), nozzleNo: "N3", description: "Manhole", size: "24", schedule: "40", thickness: "12.4" },
      { ...defaultNozzleRow(), nozzleNo: TANK_RLA_CUSTOM, nozzleNoCustom: "N6A", description: TANK_RLA_CUSTOM, descriptionCustom: "Sample Connection", size: TANK_RLA_CUSTOM, sizeCustom: "6.5", schedule: TANK_RLA_CUSTOM, scheduleCustom: "Sch 80 (Custom)", thickness: "7.8" },
    ],
    utShells: [{
      ...defaultUtShell(1),
      assetNo: "TK-VERIFY-01",
      moc: "Carbon Steel (IS 2062)",
      nominalThickness: "8.0",
      rows: [
        { ...defaultUtReadingRow(), rowLabel: "Course 1", readings: ["7.9", "7.8", "8.0", "7.7", "7.9", "8.0", "7.8", "7.9"], minT: "7.7", wallLossPct: "3.75" },
        { ...defaultUtReadingRow(), rowLabel: "Course 2", readings: ["8.0", "8.1", "7.9", "8.0", "8.0", "7.8", "7.9", "8.0"], minT: "7.8", wallLossPct: "2.5" },
      ],
    }],
    observations: [
      { ...defaultObservationEntry(), text: "Visual inspection of the shell external surface revealed minor surface rust on Course 1; no pitting or laminar defects observed.\nUT thickness survey confirms the shell is above the minimum required retirement thickness." },
      { ...defaultObservationEntry(), text: "Roof and bottom plate thickness readings are within acceptable limits; no significant corrosion noted at the shell-to-bottom junction." },
    ],
    conclusions: [
      { ...defaultConclusionRow(), componentArea: "Shell – Course 1", observation: "Average measured thickness 7.85 mm vs nominal 8.0 mm; corrosion rate consistent with previous inspection.", recommendation: "Continue normal service. Re-inspect at the next scheduled turnaround (recommended 5 years)." },
      { ...defaultConclusionRow(), componentArea: "Shell – Course 2", observation: "Thickness readings stable; no active corrosion.", recommendation: "No action required." },
      { ...defaultConclusionRow(), componentArea: "Roof", observation: "Cone roof thickness 5.0 mm nominal, readings within tolerance.", recommendation: "Maintain coating integrity; monitor at next inspection." },
    ],
    shellDrawings: [defaultShellDrawing(1)],
    techExtra: [],
  };

  const created = await db.tankRlaAssessment.create({
    data: {
      reportNumber: "TRLA/VERIFY-TEST",
      reportType: "TANK_RLA",
      clientId: donor.clientId,
      plantId: donor.plantId,
      location: donor.location,
      inspectionDate: new Date("2026-12-17"),
      inspectorId: donor.inspectorId,
      inspectorName: donor.inspectorName,
      status: "Draft",
      formState: JSON.stringify(state),
    },
  });
  console.log(`Created test report ${created.reportNumber} (${created.id})`);

  // Round-trip the saved state through the normalizer to confirm it survives.
  const reloaded = normalizeTankRlaFormState(JSON.parse(created.formState!));
  const plan = buildTankRlaSectionPlan(reloaded);
  console.log(`Round-trip section plan: ${plan.map((p) => `${p.num}.${p.title}`).join(" → ")}`);
  console.log(`Nozzles: ${reloaded.nozzleRows.length} | thickness set: ${reloaded.nozzleRows.filter((n) => n.thickness).length} | observations: ${reloaded.observations.length} | conclusions: ${reloaded.conclusions.length}`);

  const out = "/home/z/my-project/scripts/_verify/test-rich.pdf";
  await new Promise<void>((resolve, reject) => {
    const ws = createWriteStream(out);
    ws.on("finish", resolve);
    ws.on("error", reject);
    generateTankRlaReportPdf(ws, created.id).catch(reject);
  });
  const st = statSync(out);
  const { execSync } = await import("child_process");
  const pages = Number(execSync(`grep -a -o '/Type[^s][^P]Page' ${out} | wc -l`).toString().trim());
  console.log(`PDF written: ${(st.size / 1024).toFixed(1)} KB, ~${pages} page(s).`);

  // Clean up the test report (existing reports untouched).
  await db.tankRlaAssessment.delete({ where: { id: created.id } });
  try { rmSync(`/home/z/my-project/storage/tank-rla/${created.id}`, { recursive: true, force: true }); } catch { /* none */ }
  console.log("Deleted test report — cleanup complete.");

  await db.$disconnect();
}

main().catch((e) => { console.error("TEST FAILED:", e); process.exit(1); });
