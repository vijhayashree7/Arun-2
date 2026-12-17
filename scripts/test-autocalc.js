// Unit test: ECT + RFET effective observations auto-calc (Total No. of Tubes)
// Tests the core logic without touching the database.
const { ectEffectiveObservations, ectRegisterCounts } = require("@/lib/ect-form");
const { rfetEffectiveObservations, rfetRegisterCounts } = require("@/lib/rfet-form");

const reg = [
  { id: "r1", rowColumnNo: "1", tubeNo: "101", result: "0–20%", observation: "" },
  { id: "r2", rowColumnNo: "2", tubeNo: "102", result: "Plugged", observation: "" },
  { id: "r3", rowColumnNo: "3", tubeNo: "103", result: "", observation: "no result yet" },
  { id: "r4", rowColumnNo: "4", tubeNo: "104", result: "21–40%", observation: "" },
  { id: "r5", rowColumnNo: "", tubeNo: "", result: "", observation: "" }, // blank — dropped
];
// Expected: entered=4, completed=3, plugged=1, wl["0-20"]=1, wl["21-40"]=1
// TOTAL must = 4 (entered), INSPECTED = 3 (completed) — distinct values.

function run(name, effFn, countsFn) {
  const counts = countsFn(reg);
  const eff = effFn({ registerRows: reg, observationQuantities: { TOTAL: "", INSPECTED: "" }, equipment: { totalNoOfTubes: "" } });
  console.log(`=== ${name} ===`);
  console.log("  counts:", JSON.stringify(counts));
  console.log("  eff.auto:", eff.auto, "| totalSource:", eff.totalSource);
  console.log("  TOTAL:", JSON.stringify(eff.quantities.TOTAL), "(expect '4')");
  console.log("  INSPECTED:", JSON.stringify(eff.quantities.INSPECTED), "(expect '3')");
  console.log("  PLUGGED:", JSON.stringify(eff.quantities.PLUGGED), "(expect '1')");
  console.log("  WL-0-20:", JSON.stringify(eff.quantities["WL-0-20"]), "(expect '1')");
  console.log("  WL-21-40:", JSON.stringify(eff.quantities["WL-21-40"]), "(expect '1')");

  const ok =
    eff.quantities.TOTAL === "4" &&
    eff.quantities.INSPECTED === "3" &&
    eff.quantities.PLUGGED === "1" &&
    eff.quantities["WL-0-20"] === "1" &&
    eff.quantities["WL-21-40"] === "1" &&
    eff.quantities.TOTAL !== eff.quantities.INSPECTED; // distinct
  console.log("  RESULT:", ok ? "PASS ✓" : "FAIL ✗");
  return ok;
}

// Also test the "manual equipment override is IGNORED" case:
// even if equipment.totalNoOfTubes is set to 999, TOTAL must be 4 (register count).
function runOverride(name, effFn) {
  const eff = effFn({ registerRows: reg, observationQuantities: { TOTAL: "" }, equipment: { totalNoOfTubes: "999" } });
  const ok = eff.quantities.TOTAL === "4";
  console.log(`=== ${name}: manual equipment override ignored ===`);
  console.log("  equipment.totalNoOfTubes was '999' -> TOTAL:", JSON.stringify(eff.quantities.TOTAL), "(expect '4')");
  console.log("  RESULT:", ok ? "PASS ✓" : "FAIL ✗");
  return ok;
}

// Legacy case: no register rows -> stored TOTAL preserved.
function runLegacy(name, effFn) {
  const eff = effFn({ registerRows: [], observationQuantities: { TOTAL: "42" }, equipment: { totalNoOfTubes: "42" } });
  const ok = eff.quantities.TOTAL === "42" && eff.auto === false;
  console.log(`=== ${name}: legacy (no register) preserves stored TOTAL ===`);
  console.log("  TOTAL:", JSON.stringify(eff.quantities.TOTAL), "(expect '42')", "| auto:", eff.auto, "(expect false)");
  console.log("  RESULT:", ok ? "PASS ✓" : "FAIL ✗");
  return ok;
}

const a = run("ECT", ectEffectiveObservations, ectRegisterCounts);
const b = run("RFET", rfetEffectiveObservations, rfetRegisterCounts);
const c = runOverride("ECT", ectEffectiveObservations);
const d = runOverride("RFET", rfetEffectiveObservations);
const e = runLegacy("ECT", ectEffectiveObservations);
const f = runLegacy("RFET", rfetEffectiveObservations);
console.log("");
console.log("ALL TESTS:", [a, b, c, d, e, f].every(Boolean) ? "PASS ✓" : "FAIL ✗");
process.exit([a, b, c, d, e, f].every(Boolean) ? 0 : 1);
