// ─── RLA Nozzle Remanent Life Calculation — shared pure model ───
// Third Remnant Life Calculation section of the RLA (RLE) report, created
// immediately after the Dish End calculation (client request). Same
// architecture as rla-shell-calc.ts / rla-dish-calc.ts: used by the browser
// editor, the PDF generator and the Word generator so the numbers can never
// disagree between surfaces.
//
// MULTIPLE NOZZLES: a vessel has several nozzles (N1, N2, …) — each entry
// carries its OWN design data and its OWN corrosion/remaining-life blocks.
// Nothing is shared between entries except the vessel (shell) design data
// that feeds the UG-45 shell-based comparison term (tb1/tb2).
//
// CALCULATION SEQUENCE (client reference — TUV-style nozzle sheet, verified
// against the controlled UG-45 structure; mtm-inc "Understanding ASME UG-45",
// the PVEng/DesignCalcs sample reports and a worked UG-45 example all
// implement the identical combination):
//
//   1. tn   = P × D / (2 × (S × E + P))
//      Minimum required nozzle thickness from the reference formula
//      (nozzle neck pressure-design thickness, pipe form with Y = 1 —
//      ASME B31.3 §304.1.2 basis; the denominator is NEVER altered).
//      Units are converted to canonical mm / MPa before computing.
//   2. UG-16(b) minimum = 2.4 mm (3/32 in.) — UG-16(b)(4) code minimum for
//      pressure parts of ferrous-material vessels, exclusive of corrosion
//      allowance. (The general UG-16(b) floor is 1.5 mm / 1/16 in.; the
//      3/32 in. requirement applies to shells, heads and nozzles of
//      carbon/low-alloy steel vessels — the stricter of the two governs and
//      is the value the reference sheets apply. NOT assumed universal: it is
//      displayed with its code citation on every surface.)
//   3. ta  = max(tn, UG-16(b) minimum) + CA
//      UG-45(a) pressure-based component, corrosion allowance added once.
//   4. tb1 = max(t_shell_internal, UG-16(b) minimum) + CA
//      Minimum required thickness of the SHELL under internal pressure
//      (UG-27(c)(1) from the Shell section's own design data — the shell
//      value is never recomputed with nozzle inputs), floored at the
//      UG-16(b)(4) minimum, plus corrosion allowance.
//   5. tb2 = entered shell minimum required thickness under external
//      pressure (UG-28) + CA — OPTIONAL: when the vessel has no external
//      pressure design the term is "N/A" and drops out of the comparison
//      (per the controlled rule, tb2 applies only where external pressure
//      governs). Never invented.
//   6. tb3 = Table UG-45 thickness + CA
//      Table UG-45 gives the minimum wall thickness for standard wall pipe.
//      The base value is derived from the SAME piping reference data the
//      rest of the app uses (the verified ASME B36.10M pipe chart): base =
//      0.875 × STD nominal wall of the nozzle size (the 87.5% mill-tolerance
//      minimum). This reproduces the controlled anchors exactly:
//        NPS 4  → 0.875 × 6.02  = 5.27 mm  (0.2074 in — DesignCalcs sample)
//        NPS 8  → 0.875 × 8.18  = 7.16 mm  (worked UG-45 example)
//        NPS 1½ → 0.875 × 3.68  = 3.22 mm  (0.1269 in — COMPRESS sample)
//      A per-nozzle manual override lets the engineer enter the exact
//      Table UG-45 value from the controlled code copy when a code edition
//      differs; the basis used is printed on every surface. The 0.875 × STD
//      basis is conservative (never thinner than the tabulated standard-wall
//      minimum for the nozzle sizes in its band range).
//   7. tb  = min[tb3, max(tb1, tb2)]  (tb2 N/A → min[tb3, tb1])
//      UG-45(b): the nozzle matches the governing shell thickness, capped
//      by the Table UG-45 value when the shell is governed by external
//      pressure. When the shell design data is missing, tb degrades to tb3
//      with an explicit warning (never a silent substitution).
//   8. tUG-45 = max(ta, tb)  — FINAL minimum required nozzle thickness.
//      This final value ALREADY INCLUDES the corrosion allowance (steps 3–6
//      each add CA once) — it is used AS IS as the retirement thickness.
//      The corrosion allowance is NEVER added a second time downstream.
//
// WORKFLOW (identical to Shell / Dish End — client request):
//   CR(LT)  = (initial thickness − current thickness) / interval (dates)
//   CR(ST)  = (previous thickness − current thickness) / interval (dates)
//   Selected rate = the HIGHER numerical rate, automatically — zero/negative
//   rates are flagged and never used; nothing is silently substituted.
//   RL      = (current actual thickness − tUG-45) / selected rate
//   Half RL = RL / 2
//   Next inspection = ½ Remaining Life (max 10 years) from the current
//   inspection date, or a manually approved Month+Year override.
//
// UNITS: every input carries a unit selector; entered values are preserved
// exactly as typed and converted to canonical mm / MPa inside computeRlaNozzle
// only. NO SAMPLE VALUES: nothing computes until its inputs are present and
// valid, and inspection dates / readings are never generated.

import {
  LENGTH_TO_MM,
  PRESSURE_TO_MPA,
  RLA_DIAMETER_UNITS,
  RLA_PRESSURE_UNITS,
  RLA_STRESS_UNITS,
  RLA_THICKNESS_UNITS,
  addYearsIso,
  fmtRla,
  fmtRlaEff,
  fmtRlaMm,
  fmtRlaMpa,
  fmtRlaMonthYear,
  fmtRlaRate,
  fmtRlaYears,
} from "./rla-shell-calc";
import type { RlaShellCalcResult } from "./rla-shell-calc";

export { fmtRla, fmtRlaEff, fmtRlaMm, fmtRlaMpa, fmtRlaMonthYear, fmtRlaRate, fmtRlaYears };

// ─── code constants (displayed with their citations on every surface) ───
/** UG-16(b)(4) — 3/32 in. expressed in mm, exclusive of corrosion allowance. */
export const UG16_B4_MIN_MM = 2.4;
/** UG-16(b) general minimum — 1/16 in. in mm (kept for the citation note). */
export const UG16_B_MIN_MM = 1.5;
/** Table UG-45 basis — standard wall pipe minimum = 87.5% of STD nominal wall
    (the mill tolerance the table builds in). Verified against the controlled
    anchors listed in the file header. */
export const TABLE_UG45_STD_FRACTION = 0.875;
export const TABLE_UG45_CITATION =
  "Table UG-45 minimum wall thickness for standard wall pipe (0.875 × STD nominal wall of the nozzle size, per the piping reference data)";
export const UG16_B4_CITATION = "UG-16(b)(4) minimum — 2.4 mm (3/32 in.), exclusive of corrosion allowance";
export const NOZZLE_FORMULA_CITATION =
  "t = P × D / (2 × (S × E + P)) — nozzle neck pressure-design thickness (pipe form, Y = 1), subject to its applicability requirements";

// ─── unit catalogues (re-exported for the editor table) ───
export const NOZZLE_DIAMETER_UNITS = RLA_DIAMETER_UNITS;
export const NOZZLE_THICKNESS_UNITS = RLA_THICKNESS_UNITS;
export const NOZZLE_PRESSURE_UNITS = RLA_PRESSURE_UNITS;
export const NOZZLE_STRESS_UNITS = RLA_STRESS_UNITS;

// ─── one nozzle entry ───
export interface RlaNozzleDesignData {
  /** Nozzle identification — "N1", "N2", … (free text, editor-assisted). */
  tag: string;
  /** Nozzle type / location — "Inlet", "Outlet", "Safety Valve", … */
  location: string;
  /** Nominal pipe size in inches ("3", "1 1/4", …) — linked to the piping
      reference data (PipeStandard.nominalSizeInch). */
  nps: string;
  /** Schedule from the piping reference data ("STD", "SCH 80", …). */
  schedule: string;
  /** Outside diameter — auto-filled from the reference, editable. */
  odMm: string;
  odUnit: string;
  /** Nominal (schedule) wall thickness — auto-filled, editable. */
  nominalThicknessMm: string;
  nominalUnit: string;
  /** Actual measured thickness — design state input. */
  actualThicknessMm: string;
  actualUnit: string;
  /** Inside diameter D — calculation input. */
  insideDiameterMm: string;
  dUnit: string;
  /** Inside radius R = D / 2 — auto, display + info. */
  insideRadiusMm: string;
  rUnit: string;
  /** Maximum corroded inside diameter Di — informational. */
  corrodedInsideDiaMm: string;
  diUnit: string;
  /** Design pressure P. */
  designPressure: string;
  designPressureUnit: string;
  /** Allowable stress S at design temperature. */
  allowableStress: string;
  allowableStressUnit: string;
  /** Weld joint efficiency E (—, 0 < E ≤ 1). */
  jointEfficiency: string;
  /** Corrosion allowance CA — added ONCE in steps 3–6, never downstream. */
  corrosionAllowance: string;
  corrosionAllowanceUnit: string;
  /** Minimum required shell thickness under EXTERNAL pressure (UG-28) —
      canonical mm, OPTIONAL (empty = no external pressure design → tb2 is
      "N/A" and drops out of the UG-45 comparison). */
  externalShellThicknessMm: string;
  /** Manual Table UG-45 base value override — canonical mm. Empty = use the
      0.875 × STD basis from the piping reference data. */
  ug45TableOverrideMm: string;
  /** Standard wall (STD) nominal wall thickness for this NPS — mm, from the
      piping reference data. Stored per entry so the PDF/Word generators
      never need a database lookup; the editor refreshes it on every
      NPS/schedule selection. */
  stdWallMm: string;
}

export interface RlaNozzleCorrosionBlock {
  /** Initial (LT) / previous (ST) inspection date — yyyy-mm-dd. */
  referenceDate: string;
  /** Initial (LT) / previous (ST) measured thickness (mm, canonical). */
  referenceThickness: string;
  /** Current inspection date — yyyy-mm-dd. */
  currentDate: string;
  /** Current measured thickness (mm, canonical). */
  currentThickness: string;
}

export interface RlaNozzleEntry {
  id: string;
  design: RlaNozzleDesignData;
  lt: RlaNozzleCorrosionBlock;
  st: RlaNozzleCorrosionBlock;
  /** Current actual nozzle thickness (mm, canonical) — follows the LT block. */
  actualThickness: string;
  /** Next inspection due — Month and Year only (yyyy-mm), client request. */
  nextInspectionMonth: string;
}

export interface RlaNozzleCalcState {
  nozzles: RlaNozzleEntry[];
}

export const EMPTY_NOZZLE_DESIGN: RlaNozzleDesignData = {
  tag: "",
  location: "",
  nps: "",
  schedule: "",
  odMm: "",
  odUnit: "mm",
  nominalThicknessMm: "",
  nominalUnit: "mm",
  actualThicknessMm: "",
  actualUnit: "mm",
  insideDiameterMm: "",
  dUnit: "mm",
  insideRadiusMm: "",
  rUnit: "mm",
  corrodedInsideDiaMm: "",
  diUnit: "mm",
  designPressure: "",
  designPressureUnit: "MPa",
  allowableStress: "",
  allowableStressUnit: "MPa",
  jointEfficiency: "",
  corrosionAllowance: "",
  corrosionAllowanceUnit: "mm",
  externalShellThicknessMm: "",
  ug45TableOverrideMm: "",
  stdWallMm: "",
};

export const EMPTY_NOZZLE_ENTRY: RlaNozzleEntry = {
  id: "",
  design: EMPTY_NOZZLE_DESIGN,
  lt: { referenceDate: "", referenceThickness: "", currentDate: "", currentThickness: "" },
  st: { referenceDate: "", referenceThickness: "", currentDate: "", currentThickness: "" },
  actualThickness: "",
  nextInspectionMonth: "",
};

export const EMPTY_RLA_NOZZLE_CALC: RlaNozzleCalcState = { nozzles: [] };

const inList = <T extends string>(v: unknown, list: readonly T[], fallback: T): T =>
  list.includes(v as T) ? (v as T) : fallback;

/** Parse a stored JSON blob → state. Missing/malformed → empty state. */
export function normalizeRlaNozzleCalc(raw: unknown): RlaNozzleCalcState {
  const str = (v: unknown, cap = 60) => (typeof v === "string" ? v.slice(0, cap) : "");
  try {
    if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
      return EMPTY_RLA_NOZZLE_CALC;
    }
    const o = (typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, unknown>;
    const blk = (b: unknown): RlaNozzleCorrosionBlock => {
      const r = (b ?? {}) as Record<string, unknown>;
      return {
        referenceDate: str(r.referenceDate, 10),
        referenceThickness: str(r.referenceThickness),
        currentDate: str(r.currentDate, 10),
        currentThickness: str(r.currentThickness),
      };
    };
    const list = Array.isArray(o.nozzles) ? o.nozzles : [];
    const nozzles: RlaNozzleEntry[] = list.slice(0, 40).map((item, i) => {
      const e = (item ?? {}) as Record<string, unknown>;
      const d = (e.design ?? {}) as Record<string, unknown>;
      return {
        id: str(e.id, 64) || `n${i + 1}`,
        design: {
          tag: str(d.tag, 40),
          location: str(d.location, 80),
          nps: str(d.nps, 20),
          schedule: str(d.schedule, 20),
          odMm: str(d.odMm),
          odUnit: inList(d.odUnit, RLA_DIAMETER_UNITS, "mm"),
          nominalThicknessMm: str(d.nominalThicknessMm),
          nominalUnit: inList(d.nominalUnit, RLA_THICKNESS_UNITS, "mm"),
          actualThicknessMm: str(d.actualThicknessMm),
          actualUnit: inList(d.actualUnit, RLA_THICKNESS_UNITS, "mm"),
          insideDiameterMm: str(d.insideDiameterMm),
          dUnit: inList(d.dUnit, RLA_DIAMETER_UNITS, "mm"),
          insideRadiusMm: str(d.insideRadiusMm),
          rUnit: inList(d.rUnit, RLA_DIAMETER_UNITS, "mm"),
          corrodedInsideDiaMm: str(d.corrodedInsideDiaMm),
          diUnit: inList(d.diUnit, RLA_DIAMETER_UNITS, "mm"),
          designPressure: str(d.designPressure),
          designPressureUnit: inList(d.designPressureUnit, RLA_PRESSURE_UNITS, "MPa"),
          allowableStress: str(d.allowableStress),
          allowableStressUnit: inList(d.allowableStressUnit, RLA_STRESS_UNITS, "MPa"),
          jointEfficiency: str(d.jointEfficiency),
          corrosionAllowance: str(d.corrosionAllowance),
          corrosionAllowanceUnit: inList(d.corrosionAllowanceUnit, RLA_THICKNESS_UNITS, "mm"),
          externalShellThicknessMm: str(d.externalShellThicknessMm),
          ug45TableOverrideMm: str(d.ug45TableOverrideMm),
          stdWallMm: str(d.stdWallMm),
        },
        lt: blk(e.lt),
        st: blk(e.st),
        actualThickness: str(e.actualThickness),
        nextInspectionMonth: str(e.nextInspectionMonth, 7),
      };
    });
    return { nozzles };
  } catch {
    return EMPTY_RLA_NOZZLE_CALC;
  }
}

// ─── numeric helpers ───
const num = (v: string): number | null => {
  const t = String(v ?? "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_MS = 86_400_000;
const YEAR_DAYS = 365.25;
const MAX_INSPECTION_INTERVAL_YEARS = 10;

function parseIsoDate(v: string): Date | null {
  const t = String(v ?? "").trim();
  if (!ISO_DATE_RE.test(t)) return null;
  const d = new Date(`${t}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ─── result model ───
export interface RlaNozzleCorrosionResult {
  intervalYears: number | null;
  rate: number | null;
  error: string | null;
  warning: string | null;
}

export interface RlaNozzleResult {
  // design data — canonical calculation values (mm / MPa)
  od: number | null;
  tNominal: number | null;
  tActual: number | null;
  D: number | null;
  R: number | null;
  Di: number | null;
  P: number | null;
  S: number | null;
  E: number | null;
  CA: number | null;
  stdWall: number | null;
  designError: string | null;
  // UG-45 sequence — steps 1–8
  tn: number | null;          // 1. pressure design thickness (reference formula)
  tnError: string | null;
  ug16b4: number;             // 2. UG-16(b)(4) minimum (2.4 mm, constant)
  ta: number | null;          // 3. max(tn, UG-16(b)) + CA
  tb1: number | null;         // 4. shell internal (floored) + CA
  tb1Available: boolean;      // false → shell design data missing
  tb2: number | null;         // 5. shell external (entered) + CA
  tb2Applicable: boolean;     // false → no external pressure design (N/A)
  tb3: number | null;         // 6. Table UG-45 base + CA
  tb3Base: number | null;     //    the base value before CA
  tb3Basis: "auto" | "override" | "unavailable";
  tb: number | null;          // 7. min[tb3, max(tb1, tb2)]
  tbError: string | null;
  tUg45: number | null;       // 8. FINAL minimum required nozzle thickness
  // corrosion rates
  lt: RlaNozzleCorrosionResult;
  st: RlaNozzleCorrosionResult;
  selectedRate: "LT" | "ST" | null;
  selectedRateValue: number | null;
  selectedRateError: string | null;
  // remaining life
  actual: number | null;
  remainingLife: number | null;
  halfLife: number | null;
  atOrBelowRequired: boolean;
  lifeError: string | null;
  // inspection recommendation
  intervalAppliedYears: number | null;
  nextDue: string | null;
  nextDueLabel: string | null;
  nextDueSource: "auto" | "manual" | "none";
  nextDueBasis: string | null;
  warnings: string[];
}

const BLK: RlaNozzleCorrosionResult = { intervalYears: null, rate: null, error: null, warning: null };

function computeBlock(block: RlaNozzleCorrosionBlock, label: string): RlaNozzleCorrosionResult {
  const out: RlaNozzleCorrosionResult = { ...BLK };
  const t0 = num(block.referenceThickness);
  const t1 = num(block.currentThickness);
  const d0 = parseIsoDate(block.referenceDate);
  const d1 = parseIsoDate(block.currentDate);
  if (d0 === null || d1 === null || t0 === null || t1 === null) {
    out.error = `${label}: enter both inspection dates and both measured thicknesses.`;
    return out;
  }
  const interval = (d1.getTime() - d0.getTime()) / DAY_MS / YEAR_DAYS;
  if (interval <= 0) {
    out.error = `${label}: the current inspection date must be after the reference date.`;
    return out;
  }
  out.intervalYears = interval;
  if (t0 < 0 || t1 < 0) {
    out.error = `${label}: thickness values cannot be negative.`;
    return out;
  }
  const rate = (t0 - t1) / interval;
  if (rate <= 0) {
    out.warning =
      `${label}: the corrosion rate is zero or negative — no measurable thickness loss. ` +
      `A remaining-life result cannot be produced from this rate.`;
    out.rate = rate;
    return out;
  }
  out.rate = rate;
  return out;
}

/**
 * Compute one nozzle's whole section. Pure — identical numbers in the
 * editor, the PDF and the Word document. Design Data inputs are converted
 * from their selected units to the canonical mm/MPa before every formula;
 * the corrosion rate (higher of the usable LT/ST rates) is chosen
 * automatically and never from a manual selection.
 *
 * `shell` is the Shell section's own computed result (computeRlaShell) —
 * tb1 always comes from the shell's design data, never recomputed with
 * nozzle inputs.
 */
export function computeRlaNozzle(entry: RlaNozzleEntry, shell: RlaShellCalcResult | null): RlaNozzleResult {
  const warnings: string[] = [];
  const d = entry.design;

  // ── unit conversion → canonical mm / MPa (entered values preserved) ──
  const conv = (v: string, unit: string, map: Record<string, number>): number | null => {
    const n = num(v);
    const f = map[unit];
    if (n === null || f === undefined) return null;
    return n * f;
  };
  const od = conv(d.odMm, d.odUnit, LENGTH_TO_MM);
  const tNominal = conv(d.nominalThicknessMm, d.nominalUnit, LENGTH_TO_MM);
  const tActual = conv(d.actualThicknessMm, d.actualUnit, LENGTH_TO_MM);
  const D = conv(d.insideDiameterMm, d.dUnit, LENGTH_TO_MM);
  const R = conv(d.insideRadiusMm, d.rUnit, LENGTH_TO_MM);
  const Di = conv(d.corrodedInsideDiaMm, d.diUnit, LENGTH_TO_MM);
  const P = conv(d.designPressure, d.designPressureUnit, PRESSURE_TO_MPA);
  const S = conv(d.allowableStress, d.allowableStressUnit, PRESSURE_TO_MPA);
  const E = num(d.jointEfficiency);
  const CA = conv(d.corrosionAllowance, d.corrosionAllowanceUnit, LENGTH_TO_MM);
  const stdWall = conv(d.stdWallMm, "mm", LENGTH_TO_MM);
  const tb2Entered = num(d.externalShellThicknessMm); // canonical mm input
  const ug45Override = num(d.ug45TableOverrideMm);    // canonical mm input

  // ── design data validation ──
  let designError: string | null = null;
  if (D === null || P === null || S === null || E === null) {
    designError =
      "Design Data: enter the nozzle inside diameter (D), design pressure (P), allowable stress (S) and joint efficiency (E).";
  } else {
    if (D <= 0) designError = "Design Data: the nozzle inside diameter must be greater than zero.";
    else if (P < 0) designError = "Design Data: the design pressure cannot be negative.";
    else if (P === 0) designError = "Design Data: the design pressure must be greater than zero.";
    else if (S <= 0) designError = "Design Data: the allowable stress must be greater than zero.";
    else if (E <= 0 || E > 1) designError = "Design Data: the joint efficiency must be within its applicable range (0 < E ≤ 1).";
    if (designError === null && CA !== null && CA < 0) {
      designError = "Design Data: the corrosion allowance cannot be negative.";
    }
  }

  // ── step 1 — tn = P × D / (2 × (S × E + P))  (reference formula) ──
  let tn: number | null = null;
  let tnError: string | null = designError;
  if (designError === null && D !== null && P !== null && S !== null && E !== null) {
    const denom = 2 * (S * E + P);
    tn = (P * D) / denom;
  }

  // ── step 2 — UG-16(b)(4) minimum (constant; displayed with citation) ──
  const ug16b4 = UG16_B4_MIN_MM;

  // ── step 3 — ta = max(tn, UG-16(b)(4)) + CA ──
  let ta: number | null = null;
  if (tn !== null) {
    const ca = CA ?? 0;
    ta = Math.max(tn, ug16b4) + ca;
  }

  // ── step 4 — tb1 = max(t_shell_internal, UG-16(b)(4)) + CA ──
  // The shell's own UG-27(c)(1) result (from the Shell section) — never
  // recomputed with nozzle inputs. Missing shell data → tb1 unavailable
  // (flagged, never substituted).
  let tb1: number | null = null;
  let tb1Available = false;
  if (shell !== null && shell.tReq !== null) {
    const ca = CA ?? 0;
    tb1 = Math.max(shell.tReq, ug16b4) + ca;
    tb1Available = true;
  }

  // ── step 5 — tb2 (external pressure, optional) ──
  let tb2: number | null = null;
  let tb2Applicable = false;
  if (tb2Entered !== null) {
    if (tb2Entered < 0) {
      warnings.push("tb2: the external-pressure shell thickness cannot be negative — the value was ignored.");
    } else {
      const ca = CA ?? 0;
      tb2 = Math.max(tb2Entered, ug16b4) + ca;
      tb2Applicable = true;
    }
  }

  // ── step 6 — tb3 = Table UG-45 base + CA ──
  let tb3: number | null = null;
  let tb3Base: number | null = null;
  let tb3Basis: "auto" | "override" | "unavailable" = "unavailable";
  {
    const ca = CA ?? 0;
    if (ug45Override !== null) {
      if (ug45Override < 0) {
        warnings.push("Table UG-45 override: the entered value cannot be negative — the automatic basis is used instead.");
        // fall through to the automatic basis
      } else {
        tb3Base = ug45Override;
        tb3Basis = "override";
      }
    }
    if (tb3Basis !== "override" && stdWall !== null && stdWall > 0) {
      // 0.875 × STD nominal wall — the standard wall pipe minimum the table
      // tabulates (verified against the controlled anchors in the header).
      tb3Base = Math.round(TABLE_UG45_STD_FRACTION * stdWall * 100) / 100;
      tb3Basis = "auto";
    }
    if (tb3Base !== null) tb3 = tb3Base + ca;
  }
  if (tb3Basis === "unavailable") {
    warnings.push(
      "tb3: the Table UG-45 base value is not available — select a nozzle NPS linked to the piping reference data or enter the table value manually.",
    );
  }

  // ── step 7 — tb = min[tb3, max(tb1, tb2)] ──
  let tb: number | null = null;
  let tbError: string | null = null;
  if (tb3 === null) {
    tbError = "UG-45(b): tb cannot be determined without the Table UG-45 value (tb3).";
  } else if (!tb1Available && !tb2Applicable) {
    // No shell-based term at all: the table value alone governs the
    // shell-matching component — flagged, never silent.
    tb = tb3;
    tbError =
      "tb1: the Shell section design data is missing — the shell-based UG-45(b) term could not be evaluated. " +
      "tb falls back to the Table UG-45 value alone; complete the Shell Design Data for the full comparison.";
  } else if (!tb2Applicable) {
    // No external pressure design → tb2 drops out (N/A).
    tb = Math.min(tb3, tb1 as number);
  } else {
    tb = Math.min(tb3, Math.max(tb1 ?? 0, tb2 as number));
  }

  // ── step 8 — tUG-45 = max(ta, tb) — FINAL minimum required thickness ──
  // Strict: both components must be evaluated — the final value is never
  // produced from a partial comparison (no silent substitution).
  let tUg45: number | null = null;
  if (ta !== null && tb !== null) {
    tUg45 = Math.max(ta, tb);
  }

  // ── corrosion rates ──
  const lt = computeBlock(entry.lt, "Long-Term Corrosion Rate");
  const st = computeBlock(entry.st, "Short-Term Corrosion Rate");
  if (lt.warning) warnings.push(lt.warning);
  if (st.warning) warnings.push(st.warning);

  // ── automatic rate selection: the higher numerical usable rate wins ──
  const usable: Array<{ which: "LT" | "ST"; value: number }> = [];
  if (lt.error === null && lt.rate !== null && lt.rate > 0) usable.push({ which: "LT", value: lt.rate });
  if (st.error === null && st.rate !== null && st.rate > 0) usable.push({ which: "ST", value: st.rate });
  let selectedRate: "LT" | "ST" | null = null;
  let selectedRateValue: number | null = null;
  let selectedRateError: string | null = null;
  if (usable.length === 0) {
    const reasons: string[] = [];
    for (const [label, blk] of [["Long-Term", lt], ["Short-Term", st]] as const) {
      if (blk.error) reasons.push(`${label}: ${blk.error}`);
      else if (blk.rate !== null && blk.rate <= 0) reasons.push(`${label}: the corrosion rate is zero or negative — no measurable thickness loss.`);
    }
    if (reasons.length > 0) selectedRateError = `The corrosion rate cannot be determined automatically. ${reasons.join(" ")}`;
  } else {
    const best = usable.reduce((a, b) => (b.value > a.value ? b : a));
    selectedRate = best.which;
    selectedRateValue = best.value;
    if (usable.length === 2) {
      const other = usable.find((u) => u.which !== best.which)!;
      if (other.value === best.value) {
        warnings.push("Both corrosion rates are equal — the Long-Term rate is applied.");
      }
    }
  }

  // ── remaining life (tUG-45 is the retirement thickness — CA already in) ──
  const actual = num(entry.actualThickness);
  let remainingLife: number | null = null;
  let halfLife: number | null = null;
  let atOrBelowRequired = false;
  let lifeError: string | null = null;
  if (actual !== null && actual < 0) {
    lifeError = "The actual thickness cannot be negative.";
  } else if (actual !== null && selectedRateValue !== null && tUg45 !== null) {
    if (actual <= tUg45) {
      atOrBelowRequired = true;
      remainingLife = 0;
      halfLife = 0;
      warnings.push(
        "RETIREMENT CONDITION: the actual nozzle thickness is at or below the final minimum required thickness (UG-45) — the remaining life is 0 years. The nozzle must not continue in service without a formal fitness-for-service assessment.",
      );
    } else {
      remainingLife = (actual - tUg45) / selectedRateValue;
      halfLife = remainingLife / 2;
    }
  } else if (actual !== null && tUg45 !== null && selectedRateValue === null) {
    lifeError = selectedRateError;
  }

  // ── inspection recommendation ──
  let intervalAppliedYears: number | null = null;
  let nextDue: string | null = null;
  let nextDueLabel: string | null = null;
  let nextDueSource: "auto" | "manual" | "none" = "none";
  let nextDueBasis: string | null = null;
  const monthOverride = entry.nextInspectionMonth?.trim() ?? "";
  if (MONTH_RE.test(monthOverride)) {
    nextDue = `${monthOverride}-01`;
    nextDueLabel = fmtRlaMonthYear(monthOverride);
    nextDueSource = "manual";
    nextDueBasis = `Manually approved month (${nextDueLabel})`;
  } else if (remainingLife !== null && !atOrBelowRequired && remainingLife > 0) {
    const blk = selectedRate === "LT" ? entry.lt : entry.st;
    const base = parseIsoDate(blk.currentDate);
    intervalAppliedYears = Math.min(halfLife as number, MAX_INSPECTION_INTERVAL_YEARS);
    nextDueBasis =
      `½ Remaining Life (max ${MAX_INSPECTION_INTERVAL_YEARS} years) from the current inspection date ` +
      `(${selectedRate === "LT" ? "Long-Term" : "Short-Term"} rate — the higher corrosion rate)`;
    if (base !== null) {
      nextDue = addYearsIso(blk.currentDate, intervalAppliedYears);
      if (nextDue !== null) {
        nextDueLabel = fmtRlaMonthYear(nextDue);
        nextDueSource = "auto";
      } else {
        nextDue = null;
      }
    }
  }

  return {
    od, tNominal, tActual, D, R, Di, P, S, E, CA, stdWall,
    designError,
    tn, tnError,
    ug16b4,
    ta,
    tb1, tb1Available,
    tb2, tb2Applicable,
    tb3, tb3Base, tb3Basis,
    tb, tbError,
    tUg45,
    lt, st,
    selectedRate, selectedRateValue, selectedRateError,
    actual, remainingLife, halfLife, atOrBelowRequired, lifeError,
    intervalAppliedYears, nextDue, nextDueLabel, nextDueSource, nextDueBasis,
    warnings,
  };
}
