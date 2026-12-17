// ─── RLA calculation engine ───
// Pure, shared (browser + PDF) calculation model for the Remaining Life
// Assessment module. Built STRICTLY from the two client-supplied references:
//
//   · "RLA Calculation Software.pdf" — ASME VIII Div. 1 minimum required
//     thickness formulas per geometry (UG-27(c)(1) cylindrical shell,
//     UG-32(d) ellipsoidal, UG-32(e) standard torispherical, Mandatory
//     Appendix 1-4(d) general torispherical with the M shape factor,
//     UG-32(f) hemispherical, UG-34 flat, UG-32(g) conical) and the API 510
//     remaining-life rule RL = (tactual − trequired) / CR with trequired
//     EXCLUDING the corrosion allowance (PDF §5 table).
//   · "RLA Calculation.xlsx" — the workbook flow: design data → component
//     required thickness → API 510 long-term / short-term corrosion rates →
//     remaining life → summary + next inspection dates. The nozzle required
//     thickness follows the workbook's "Common" sheet UG-45 chain
//     (tb = min(tb3, max(tb1, tb2)), floored by the UG-16(b) 1.5 mm minimum),
//     which supersedes the two #REF!-broken duplicates on the "Nozzle New"
//     sheet (audited: those cells carry #REF! and are dead copies of the
//     working Common!C42/C50 cells).
//
// NO sample values from the reference workbook are hardcoded — every input
// arrives through RlaCalcInput, incomplete or inconsistent data produces
// validation messages, and nothing is silently assumed.
//
// UNITS: dimensions in mm. Design pressure P and allowable stress S each
// carry their own unit selector and are normalised to MPa internally
// (1 kg/cm² = 0.0980665 MPa, 1 psi = 0.00689476 MPa), so the formulas always
// run in a consistent unit system — the workbook's "Shell and Dishend New"
// sheet mixed MPa and kg/cm² without converting; that inconsistency is
// deliberately not carried over.

// ─── Head geometry (the client-specified dropdown, in the client order) ───

export type RlaHeadType =
  | "ELL_2_1"
  | "ELL_GENERAL"
  | "TORI_STANDARD"
  | "TORI_GENERAL"
  | "HEMISPHERICAL"
  | "FLAT"
  | "CONICAL";

export const RLA_HEAD_TYPES: ReadonlyArray<{ value: RlaHeadType; label: string }> = [
  { value: "ELL_2_1", label: "2:1 Ellipsoidal Head" },
  { value: "ELL_GENERAL", label: "General Ellipsoidal Head" },
  { value: "TORI_STANDARD", label: "Standard Torispherical Head" },
  { value: "TORI_GENERAL", label: "General Torispherical Head" },
  { value: "HEMISPHERICAL", label: "Hemispherical Head" },
  { value: "FLAT", label: "Flat Head" },
  { value: "CONICAL", label: "Conical Head" },
];

export const RLA_HEAD_LABEL: Record<RlaHeadType, string> = Object.fromEntries(
  RLA_HEAD_TYPES.map((h) => [h.value, h.label]),
) as Record<RlaHeadType, string>;

/** ASME clause reference per head geometry (PDF §7 table). */
export const RLA_HEAD_CLAUSE: Record<RlaHeadType, string> = {
  ELL_2_1: "ASME VIII-1, UG-32(d)",
  ELL_GENERAL: "ASME VIII-1, UG-32(d) — shape factor K",
  TORI_STANDARD: "ASME VIII-1, UG-32(e)",
  TORI_GENERAL: "ASME VIII-1, Mandatory Appendix 1-4(d)",
  HEMISPHERICAL: "ASME VIII-1, UG-32(f)",
  FLAT: "ASME VIII-1, UG-34",
  CONICAL: "ASME VIII-1, UG-32(g)",
};

export type RlaPressureUnit = "MPa" | "KGF_CM2" | "PSI" | "BAR";
export const RLA_PRESSURE_UNITS: ReadonlyArray<{ value: RlaPressureUnit; label: string }> = [
  { value: "MPa", label: "MPa" },
  { value: "KGF_CM2", label: "kg/cm²" },
  { value: "PSI", label: "psi" },
  { value: "BAR", label: "bar" },
];

/** Normalise any supported pressure unit to MPa (exact physical constants). */
export function pressureToMpa(v: number, unit: RlaPressureUnit): number {
  if (unit === "KGF_CM2") return v * 0.0980665;
  if (unit === "PSI") return v * 0.00689476;
  if (unit === "BAR") return v * 0.1;
  return v;
}

// ─── Length units (client request: diameters mm/cm/m/in, thicknesses
//     mm/cm/in). The entered value is preserved; conversion to the
//     canonical mm happens only inside computeRla. ───
export type RlaLengthUnit = "mm" | "cm" | "m" | "in";
export const RLA_DIAMETER_UNITS: ReadonlyArray<{ value: RlaLengthUnit; label: string }> = [
  { value: "mm", label: "mm" },
  { value: "cm", label: "cm" },
  { value: "m", label: "m" },
  { value: "in", label: "inches" },
];
export const RLA_THICKNESS_UNITS: ReadonlyArray<{ value: RlaLengthUnit; label: string }> = [
  { value: "mm", label: "mm" },
  { value: "cm", label: "cm" },
  { value: "in", label: "inches" },
];
/** Normalise any supported length unit to mm (legacy blobs default to mm). */
export function lengthToMm(v: number, unit?: string): number {
  if (unit === "cm") return v * 10;
  if (unit === "m") return v * 1000;
  if (unit === "in") return v * 25.4;
  return v;
}

export type RlaVesselOrientation = "HORIZONTAL" | "VERTICAL";

// ─── Input model ──────────────────────────────────────────────────────

/** Thickness readings for one component (workbook CR & RL sheets).
    All strings: empty means "not entered" so incomplete data can be
    reported instead of silently treated as zero. */
export interface RlaThicknessReadings {
  /** tinitial — nominal / first recorded thickness (mm). */
  tInitial: string;
  /** tprevious — previous inspection thickness (mm, short-term rate). */
  tPrevious: string;
  /** tactual — latest measured thickness (mm). */
  tActual: string;
  /** Interval in years between tinitial and tactual (long-term rate). */
  intervalLt: string;
  /** Interval in years between tprevious and tactual (short-term rate). */
  intervalSt: string;
  /** Date of the initial (tinitial) measurement — ISO yyyy-mm-dd. When a
      valid initial + current date pair is present, the LT interval is
      derived from the dates (client request: rates use the inspection
      dates) and the typed interval is ignored. */
  dateInitial?: string;
  /** Date of the previous (tprevious) measurement — ISO yyyy-mm-dd. */
  datePrevious?: string;
  /** Date of the current (tactual) measurement — ISO yyyy-mm-dd. */
  dateCurrent?: string;
}

/**
 * Intervals derived from the inspection dates (client request: the
 * corrosion rates are calculated from the respective inspection dates).
 * LT = initial → current; ST = previous → current. Returns null for a
 * pair that is missing, unparseable or non-positive — the caller then
 * falls back to the manually typed interval (legacy rows / no dates),
 * so nothing is silently invented.
 */
export function derivedRlaIntervals(r: RlaThicknessReadings): { lt: number | null; st: number | null } {
  const yearsBetween = (a: string, b: string): number | null => {
    if (!a || !b) return null;
    const da = new Date(`${a}T00:00:00Z`);
    const db = new Date(`${b}T00:00:00Z`);
    if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return null;
    const days = (db.getTime() - da.getTime()) / 86_400_000;
    if (!Number.isFinite(days) || days <= 0) return null;
    return days / 365.25;
  };
  return {
    lt: yearsBetween(r.dateInitial ?? "", r.dateCurrent ?? ""),
    st: yearsBetween(r.datePrevious ?? "", r.dateCurrent ?? ""),
  };
}

export interface RlaNozzleInput {
  id: string;
  /** e.g. "N1 (Inlet)" — free label printed in the report. */
  label: string;
  /** Pipe outside diameter (mm). */
  odMm: string;
  /** Nominal / design thickness of the nozzle neck (mm). */
  designThickness: string;
  /** UG-45 table minimum thickness + CA (mm) — workbook "tb3". */
  tb3: string;
  /** Shell minimum required thickness for external pressure (mm) —
      workbook "tb2" (0 when external pressure is not established). */
  tb2: string;
  /** Thickness readings for the corrosion-rate / remaining-life part. */
  readings: RlaThicknessReadings;
}

export interface RlaCalcInput {
  vesselOrientation: RlaVesselOrientation;
  headType: RlaHeadType;
  // ── Shared design data (workbook "Common" sheet) ──
  designPressure: string;
  pressureUnit: RlaPressureUnit;
  allowableStress: string;
  stressUnit: RlaPressureUnit;
  jointEfficiency: string;
  corrosionAllowance: string;
  /** Unit selectors (client request) — entered values stay as typed; the
      engine converts to canonical mm / MPa before every formula. */
  corrosionAllowanceUnit?: RlaLengthUnit;
  /** Material of construction, printed in the report (e.g. "SA 240, SS316L"). */
  shellMoc: string;
  headMoc: string;
  nozzleMoc: string;
  // ── Shell (UG-27(c)(1)) ──
  shellDiameterMm: string;
  shellDiameterUnit?: RlaLengthUnit;
  shellDesignThicknessMm: string;
  shellDesignThicknessUnit?: RlaLengthUnit;
  readingsShell: RlaThicknessReadings;
  // ── Dish end (head-type specific) ──
  dishDiameterMm: string;
  dishDiameterUnit?: RlaLengthUnit;
  /** Crown radius L — general torispherical only (standard uses L = D). */
  dishCrownRadiusMm: string;
  /** Knuckle radius r — torispherical only. */
  dishKnuckleRadiusMm: string;
  /** Shape factor K — general ellipsoidal only (UG-32(d), Table 1-4.1). */
  dishEllipsoidK: string;
  /** Flat-head design factor C — UG-34. */
  dishFlatC: string;
  /** Half apex angle in degrees — conical head only. */
  dishApexAngleDeg: string;
  dishDesignThicknessMm: string;
  dishDesignThicknessUnit?: RlaLengthUnit;
  readingsDish: RlaThicknessReadings;
  // ── Nozzles ──
  nozzles: RlaNozzleInput[];
  /** Next inspection due — approved Month and Year only (yyyy-mm); the day
      is not required (client request). Empty → computed automatically. */
  nextInspectionMonth?: string;
}

export function emptyRlaReadings(): RlaThicknessReadings {
  return { tInitial: "", tPrevious: "", tActual: "", intervalLt: "", intervalSt: "", dateInitial: "", datePrevious: "", dateCurrent: "" };
}

// ─── Numeric parsing helpers ──────────────────────────────────────────

export interface ParsedNumber {
  ok: boolean;
  value: number;
}

/** Parse a possibly-empty string field into a positive (> 0) number. */
function numPositive(s: string): ParsedNumber {
  const v = Number(String(s).trim());
  if (!Number.isFinite(v) || v <= 0) return { ok: false, value: NaN };
  return { ok: true, value: v };
}

/** Parse into a number ≥ 0 (0 allowed — e.g. workbook tb2). */
function numZeroPlus(s: string): ParsedNumber {
  const v = Number(String(s).trim());
  if (!Number.isFinite(v) || v < 0) return { ok: false, value: NaN };
  return { ok: true, value: v };
}

// ─── Result model ─────────────────────────────────────────────────────

/** One auditable calculation row: the symbolic formula, the substitution
    with real inputs, and the result — so an inspector can verify every
    number in the printed report. */
export interface RlaCalcStep {
  label: string;
  formula: string;
  substitution: string;
  value: number | null;
  unit: string;
  reference: string;
}

export interface RlaComponentResult {
  name: string;
  /** Minimum required thickness EXCLUDING CA (API 510 RLA basis). */
  tRequired: number | null;
  tRequiredWithCa: number | null;
  /** Long-term / short-term / governing corrosion rate (mm/yr). */
  rateLt: number | null;
  rateSt: number | null;
  rate: number | null;
  tInitial: number | null;
  tPrevious: number | null;
  tActual: number | null;
  remainingLife: number | null;
  halfLife: number | null;
  steps: RlaCalcStep[];
}

export interface RlaNozzleResult extends RlaComponentResult {
  id: string;
  label: string;
  odMm: number | null;
  corrodedDi: number | null;
  /** UG-45 chain values (workbook Common sheet). */
  tb1: number | null;
  tb2: number | null;
  tb3: number | null;
  tb: number | null;
  ta: number | null;
  tnPressure: number | null;
}

export interface RlaSummary {
  /** Governing component (smallest half life) driving the interval. */
  governing: string;
  governingHalfLife: number | null;
  /** API 510 6.5.1 — internal/on-stream interval: lesser of ½ RL and 10 y. */
  internalIntervalYears: number | null;
  /** API 510 6.4.1 — external visual interval: lesser of 5 y and the
      internal/on-stream interval. */
  externalIntervalYears: number | null;
}

export interface RlaCalcResult {
  /** true when every enabled component computed completely. */
  ok: boolean;
  /** Blocking problems — an inspector must resolve these; nothing is assumed. */
  errors: string[];
  /** Non-blocking code-limit observations (geometry limits etc.). */
  warnings: string[];
  headLabel: string;
  headClause: string;
  /** Torispherical shape factor when applicable. */
  mFactor: number | null;
  shell: RlaComponentResult | null;
  dish: RlaComponentResult | null;
  nozzles: RlaNozzleResult[];
  summary: RlaSummary | null;
  /** Next inspection due dates derived from the report's inspection date. */
  summaryExtra?: {
    nextInternalDue: string;
    nextExternalDue: string;
  };
}

// ─── Formatting helpers shared by the editor and the PDF ──────────────

export function fmt(v: number | null | undefined, dp = 3): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return v.toFixed(dp);
}

function fnum(s: string, dp = 3): string {
  const p = Number(String(s).trim());
  return Number.isFinite(p) ? p.toFixed(dp) : "—";
}

function fmtDatePlusYears(iso: string, years: number | null): string {
  if (!iso || years === null || !Number.isFinite(years)) return "—";
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return "—";
  d.setUTCMonth(d.getUTCMonth() + Math.round(years * 12));
  const months = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];
  return `${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// ─── The engine ───────────────────────────────────────────────────────

const UG16_MIN_MM = 1.5; // UG-16(b) minimum pressure-part thickness (mm)

/**
 * Run the whole RLA calculation for the entered inputs. Always returns a
 * structured result; incomplete/inconsistent data lands in `errors` (and
 * the affected results stay null) — nothing is silently assumed.
 */
export function computeRla(inp: RlaCalcInput, inspectionDateIso: string): RlaCalcResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // ── Shared design data ──
  const p = numPositive(inp.designPressure);
  const s = numPositive(inp.allowableStress);
  const e = numPositive(inp.jointEfficiency);
  const ca = numZeroPlus(inp.corrosionAllowance);
  if (!p.ok) errors.push("Design pressure P must be entered as a number greater than zero.");
  if (!s.ok) errors.push("Allowable stress S must be entered as a number greater than zero.");
  if (!e.ok) errors.push("Weld joint efficiency E must be entered as a number greater than zero.");
  if (!ca.ok) errors.push("Corrosion allowance CA must be 0 or a positive number.");
  const P = pressureToMpa(p.value, inp.pressureUnit);
  const S = pressureToMpa(s.value, inp.stressUnit);
  const E = e.value;
  // Unit conversion → canonical mm (entered values preserved; client request).
  const CA = lengthToMm(ca.value, inp.corrosionAllowanceUnit);
  if (p.ok && s.ok && e.ok) {
    if (S * E - 0.6 * P <= 0) errors.push("Shell formula invalid: S × E − 0.6 × P must be greater than zero.");
    if (S * E - 0.2 * P <= 0) errors.push("Head formula invalid: 2 × S × E − 0.2 × P must be greater than zero.");
    if (S * E - 0.1 * P <= 0) warnings.push("Standard torispherical formula invalid for these inputs: S × E − 0.1 × P must be greater than zero.");
  }

  const headLabel = RLA_HEAD_LABEL[inp.headType];
  const headClause = RLA_HEAD_CLAUSE[inp.headType];
  const result: RlaCalcResult = {
    ok: false,
    errors,
    warnings,
    headLabel,
    headClause,
    mFactor: null,
    shell: null,
    dish: null,
    nozzles: [],
    summary: null,
  };

  const shellDenomOk = p.ok && s.ok && e.ok && S * E - 0.6 * P > 0;
  const headDenomOk = p.ok && s.ok && e.ok && S * E - 0.2 * P > 0;
  const toriStdDenomOk = p.ok && s.ok && e.ok && S * E - 0.1 * P > 0;

  // ── SHELL — UG-27(c)(1): t = P·R / (S·E − 0.6·P) ──
  // Unit conversion → canonical mm (client request): the entered value and
  // its unit are preserved in the state; only the calculation converts.
  const shellDn = numPositive(inp.shellDiameterMm);
  const shellD = shellDn.ok
    ? { ok: true, value: lengthToMm(shellDn.value, inp.shellDiameterUnit) }
    : shellDn;
  if (!shellD.ok) errors.push("Shell inside diameter D must be entered as a number greater than zero (mm).");
  const shell: RlaComponentResult = {
    name: "Shell",
    tRequired: null, tRequiredWithCa: null, rateLt: null, rateSt: null, rate: null,
    tInitial: null, tPrevious: null, tActual: null, remainingLife: null, halfLife: null,
    steps: [],
  };
  const shellSteps = shell.steps;
  shellSteps.push({
    label: "Inside radius",
    formula: "R = D / 2",
    substitution: shellD.ok ? `R = ${fnum(String(shellD.value), 1)} mm / 2` : "R = D / 2",
    value: shellD.ok ? shellD.value / 2 : null,
    unit: "mm",
    reference: "—",
  });
  if (shellD.ok && shellDenomOk) {
    const R = shellD.value / 2;
    const t = (P * R) / (S * E - 0.6 * P);
    shell.tRequired = t;
    shell.tRequiredWithCa = t + CA;
    shellSteps.push({
      label: "Minimum required thickness (pressure only)",
      formula: "t = P × R / (S × E − 0.6 × P)",
      substitution: `t = ${P.toFixed(4)} × ${R.toFixed(2)} / (${S.toFixed(2)} × ${E} − 0.6 × ${P.toFixed(4)})`,
      value: t,
      unit: "mm",
      reference: "ASME VIII-1, UG-27(c)(1)",
    });
    shellSteps.push({
      label: "Minimum required thickness + corrosion allowance",
      formula: "t + CA",
      substitution: `t + ${CA.toFixed(2)}`,
      value: shell.tRequiredWithCa,
      unit: "mm",
      reference: "New design basis — not used for API 510 RLA",
    });
  }

  // ── DISH END — formula by head geometry ──
  const dishDn = numPositive(inp.dishDiameterMm);
  const dishD = dishDn.ok
    ? { ok: true, value: lengthToMm(dishDn.value, inp.dishDiameterUnit) }
    : dishDn;
  if (!dishD.ok) errors.push("Dish end inside diameter D must be entered as a number greater than zero (mm).");
  const dish: RlaComponentResult = {
    name: "Dish end",
    tRequired: null, tRequiredWithCa: null, rateLt: null, rateSt: null, rate: null,
    tInitial: null, tPrevious: null, tActual: null, remainingLife: null, halfLife: null,
    steps: [],
  };
  const dishSteps = dish.steps;
  const dishDenomOk = inp.headType === "TORI_STANDARD" ? toriStdDenomOk : headDenomOk;
  if (dishD.ok && dishDenomOk) {
    const D = dishD.value;
    switch (inp.headType) {
      case "ELL_2_1": {
        const t = (P * D) / (2 * S * E - 0.2 * P);
        dish.tRequired = t;
        dishSteps.push({
          label: "Minimum required thickness (pressure only)",
          formula: "t = P × D / (2 × S × E − 0.2 × P)",
          substitution: `t = ${P.toFixed(4)} × ${D.toFixed(1)} / (2 × ${S.toFixed(2)} × ${E} − 0.2 × ${P.toFixed(4)})`,
          value: t,
          unit: "mm",
          reference: "ASME VIII-1, UG-32(d)",
        });
        break;
      }
      case "ELL_GENERAL": {
        const k = numPositive(inp.dishEllipsoidK);
        if (!k.ok) {
          errors.push("General ellipsoidal head: shape factor K (UG-32(d), Table 1-4.1, from D/2h) must be entered — it is not assumed.");
        } else {
          if (k.value < 0.4 || k.value > 2.0) {
            warnings.push("General ellipsoidal: K is outside the usual 0.4 – 2.0 range of UG-32(d) Table 1-4.1 — verify the value.");
          }
          const t = (k.value * P * D) / (2 * S * E - 0.2 * P);
          dish.tRequired = t;
          dishSteps.push({
            label: "Shape factor K",
            formula: "K — per UG-32(d) Table 1-4.1 from D / 2h",
            substitution: `K = ${k.value}`,
            value: k.value,
            unit: "—",
            reference: "ASME VIII-1, UG-32(d), Table 1-4.1",
          });
          dishSteps.push({
            label: "Minimum required thickness (pressure only)",
            formula: "t = K × P × D / (2 × S × E − 0.2 × P)",
            substitution: `t = ${k.value} × ${P.toFixed(4)} × ${D.toFixed(1)} / (2 × ${S.toFixed(2)} × ${E} − 0.2 × ${P.toFixed(4)})`,
            value: t,
            unit: "mm",
            reference: "ASME VIII-1, UG-32(d)",
          });
        }
        break;
      }
      case "TORI_STANDARD": {
        // Standard torispherical: crown radius L equals the inside diameter
        // and the knuckle radius is at least 6 % of L (UG-32(e) geometry).
        const L = D;
        const r = numZeroPlus(inp.dishKnuckleRadiusMm);
        if (r.ok && r.value > 0 && r.value < 0.06 * L) {
          warnings.push("Standard torispherical: knuckle radius r below 6 % of the crown radius is outside the UG-32(e) standard geometry.");
        }
        const t = (0.885 * P * L) / (S * E - 0.1 * P);
        dish.tRequired = t;
        dishSteps.push({
          label: "Crown radius (standard geometry)",
          formula: "L = D (crown radius equals the inside diameter)",
          substitution: `L = ${D.toFixed(1)}`,
          value: L,
          unit: "mm",
          reference: "ASME VIII-1, UG-32(e)",
        });
        dishSteps.push({
          label: "Minimum required thickness (pressure only)",
          formula: "t = 0.885 × P × L / (S × E − 0.1 × P)",
          substitution: `t = 0.885 × ${P.toFixed(4)} × ${L.toFixed(1)} / (${S.toFixed(2)} × ${E} − 0.1 × ${P.toFixed(4)})`,
          value: t,
          unit: "mm",
          reference: "ASME VIII-1, UG-32(e)",
        });
        break;
      }
      case "TORI_GENERAL": {
        const L = numPositive(inp.dishCrownRadiusMm);
        const r = numPositive(inp.dishKnuckleRadiusMm);
        if (!L.ok) errors.push("General torispherical head: inside crown radius L must be entered (mm).");
        if (!r.ok) errors.push("General torispherical head: inside knuckle radius r must be entered (mm).");
        if (L.ok && r.ok) {
          if (L.value / r.value > 16.666) {
            warnings.push("General torispherical: L / r exceeds 16.67 — outside the applicable range of Mandatory Appendix 1-4(d).");
          }
          const M = 0.25 * (3 + Math.sqrt(L.value / r.value));
          result.mFactor = M;
          const t = (P * L.value * M) / (2 * S * E - 0.2 * P);
          dish.tRequired = t;
          dishSteps.push({
            label: "Torispherical shape factor",
            formula: "M = (3 + SQRT(L / r)) / 4",
            substitution: `M = (3 + SQRT(${L.value.toFixed(1)} / ${r.value.toFixed(1)})) / 4`,
            value: M,
            unit: "—",
            reference: "ASME VIII-1, Mandatory Appendix 1-4(d)",
          });
          dishSteps.push({
            label: "Minimum required thickness (pressure only)",
            formula: "t = P × L × M / (2 × S × E − 0.2 × P)",
            substitution: `t = ${P.toFixed(4)} × ${L.value.toFixed(1)} × ${M.toFixed(4)} / (2 × ${S.toFixed(2)} × ${E} − 0.2 × ${P.toFixed(4)})`,
            value: t,
            unit: "mm",
            reference: "ASME VIII-1, Mandatory Appendix 1-4(d)",
          });
        }
        break;
      }
      case "HEMISPHERICAL": {
        // Crown radius L = D / 2 for a hemispherical head (PDF §4 sample:
        // D = 2000 → t = P × (D/2) / (2 S E − 0.2 P)).
        const L = D / 2;
        const t = (P * L) / (2 * S * E - 0.2 * P);
        dish.tRequired = t;
        dishSteps.push({
          label: "Crown radius (hemisphere)",
          formula: "L = D / 2",
          substitution: `L = ${D.toFixed(1)} / 2`,
          value: L,
          unit: "mm",
          reference: "ASME VIII-1, UG-32(f)",
        });
        dishSteps.push({
          label: "Minimum required thickness (pressure only)",
          formula: "t = P × L / (2 × S × E − 0.2 × P)",
          substitution: `t = ${P.toFixed(4)} × ${L.toFixed(1)} / (2 × ${S.toFixed(2)} × ${E} − 0.2 × ${P.toFixed(4)})`,
          value: t,
          unit: "mm",
          reference: "ASME VIII-1, UG-32(f)",
        });
        break;
      }
      case "FLAT": {
        const c = numPositive(inp.dishFlatC);
        if (!c.ok) {
          errors.push("Flat head: design factor C (UG-34, Table 1-34 / Fig. UG-34 attachment style) must be entered — it is not assumed.");
        } else {
          if (c.value < 0.05 || c.value > 1.0) {
            warnings.push("Flat head: C is outside the usual UG-34 range — verify the attachment style factor.");
          }
          const t = D * Math.sqrt((c.value * P) / (S * E));
          dish.tRequired = t;
          dishSteps.push({
            label: "Design factor C",
            formula: "C — per UG-34 (attachment style, Table 1-34)",
            substitution: `C = ${c.value}`,
            value: c.value,
            unit: "—",
            reference: "ASME VIII-1, UG-34",
          });
          dishSteps.push({
            label: "Minimum required thickness (pressure only)",
            formula: "t = d × SQRT(C × P / (S × E))",
            substitution: `t = ${D.toFixed(1)} × SQRT(${c.value} × ${P.toFixed(4)} / (${S.toFixed(2)} × ${E}))`,
            value: t,
            unit: "mm",
            reference: "ASME VIII-1, UG-34",
          });
        }
        break;
      }
      case "CONICAL": {
        const a = numPositive(inp.dishApexAngleDeg);
        if (!a.ok) {
          errors.push("Conical head: half apex angle α (degrees) must be entered — it is not assumed.");
        } else {
          if (a.value >= 30) {
            warnings.push("Conical head: half apex angle α ≥ 30° — UG-32(g) requires a special design for the transition junction beyond 30°.");
          }
          const cosA = Math.cos((a.value * Math.PI) / 180);
          const t = (P * D) / (2 * cosA * (S * E - 0.6 * P));
          dish.tRequired = t;
          dishSteps.push({
            label: "Cosine of the half apex angle",
            formula: "cos α",
            substitution: `cos(${a.value.toFixed(1)}°) = ${cosA.toFixed(4)}`,
            value: cosA,
            unit: "—",
            reference: "ASME VIII-1, UG-32(g)",
          });
          dishSteps.push({
            label: "Minimum required thickness (pressure only)",
            formula: "t = P × D / (2 × cos α × (S × E − 0.6 × P))",
            substitution: `t = ${P.toFixed(4)} × ${D.toFixed(1)} / (2 × ${cosA.toFixed(4)} × (${S.toFixed(2)} × ${E} − 0.6 × ${P.toFixed(4)}))`,
            value: t,
            unit: "mm",
            reference: "ASME VIII-1, UG-32(g)",
          });
        }
        break;
      }
    }
    if (dish.tRequired !== null) {
      dish.tRequiredWithCa = dish.tRequired + CA;
      dishSteps.push({
        label: "Minimum required thickness + corrosion allowance",
        formula: "t + CA",
        substitution: `t + ${CA.toFixed(2)}`,
        value: dish.tRequiredWithCa,
        unit: "mm",
        reference: "New design basis — not used for API 510 RLA",
      });
    }
  }

  if (shell.tRequired !== null) {
    shell.tRequiredWithCa = shell.tRequired + CA;
  }

  // ── NOZZLES — UG-45 chain per the workbook "Common" sheet ──
  // tb1 = shell required thickness (internal pressure, excl. CA)
  // tb2 = shell required thickness (external pressure) — entered, 0 when N/E
  // tb3 = Table UG-45 value + CA — entered
  // tb  = min(tb3, max(tb1, tb2))            [workbook C49]
  // ta  = 1.5 mm minimum (UG-16(b))          [workbook C45]
  // treq= max(tb, ta)                        [UG-16(b) floor]
  // tn  = P × Di / (2 × S × E + P) + CA      [workbook C42 — reference calc]
  const shellTreq = shell.tRequired;
  for (const [idx, n] of inp.nozzles.entries()) {
    const label = `Nozzle ${n.label?.trim() || `#${idx + 1}`}`;
    const nz: RlaNozzleResult = {
      id: n.id,
      label: n.label?.trim() || `Nozzle ${idx + 1}`,
      name: label,
      odMm: null,
      corrodedDi: null,
      tb1: null, tb2: null, tb3: null, tb: null, ta: null, tnPressure: null,
      tRequired: null, tRequiredWithCa: null, rateLt: null, rateSt: null, rate: null,
      tInitial: null, tPrevious: null, tActual: null, remainingLife: null, halfLife: null,
      steps: [],
    };
    const od = numPositive(n.odMm);
    if (!od.ok) errors.push(`${label}: pipe outside diameter must be entered as a number greater than zero (mm).`);
    const tb3 = numZeroPlus(n.tb3);
    if (!tb3.ok) errors.push(`${label}: Table UG-45 thickness + CA (tb3) must be 0 or a positive number (mm).`);
    const tb2 = numZeroPlus(n.tb2);
    if (!tb2.ok) errors.push(`${label}: external-pressure required thickness (tb2) must be 0 or a positive number (mm).`);
    if (od.ok) nz.odMm = od.value;
    if (od.ok && tb3.ok && tb2.ok && shellTreq !== null) {
      nz.tb1 = shellTreq;
      nz.tb2 = tb2.value;
      nz.tb3 = tb3.value;
      const tb = Math.min(tb3.value, Math.max(shellTreq, tb2.value));
      nz.tb = tb;
      const ta = UG16_MIN_MM;
      nz.ta = ta;
      nz.tRequired = Math.max(tb, ta);
      nz.tRequiredWithCa = nz.tRequired + CA;
      nz.steps.push(
        {
          label: "Shell required thickness (internal pressure)",
          formula: "tb1 — from the shell calculation",
          substitution: `tb1 = ${shellTreq.toFixed(3)}`,
          value: shellTreq,
          unit: "mm",
          reference: "ASME VIII-1, UG-27(c)(1)",
        },
        {
          label: "UG-45 thickness determination",
          formula: "tb = min(tb3, max(tb1, tb2))",
          substitution: `tb = min(${tb3.value.toFixed(2)}, max(${shellTreq.toFixed(3)}, ${tb2.value.toFixed(2)}))`,
          value: tb,
          unit: "mm",
          reference: "ASME VIII-1, UG-45(b)",
        },
        {
          label: "UG-16(b) minimum thickness floor",
          formula: "ta = 1.5 mm",
          substitution: `ta = ${UG16_MIN_MM.toFixed(2)}`,
          value: ta,
          unit: "mm",
          reference: "ASME VIII-1, UG-16(b)",
        },
        {
          label: "Minimum required thickness (pressure only)",
          formula: "treq = max(tb, ta)",
          substitution: `treq = max(${tb.toFixed(3)}, ${ta.toFixed(2)})`,
          value: nz.tRequired,
          unit: "mm",
          reference: "ASME VIII-1, UG-45 + UG-16(b)",
        },
      );
    }
    result.nozzles.push(nz);
  }

  // ── Corrosion rates + remaining life (API 510) for every component ──
  const rateFor = (
    comp: RlaComponentResult,
    readings: RlaThicknessReadings,
    label: string,
  ): void => {
    const ti = numPositive(readings.tInitial);
    const tp = numPositive(readings.tPrevious);
    const ta_ = numPositive(readings.tActual);
    // Intervals from the inspection dates (client request: the rates are
    // calculated using their respective inspection dates). A valid positive
    // derived interval wins; an invalid pair (equal/reversed dates) warns
    // and falls back to the manually typed interval — nothing is silently
    // substituted.
    const derived = derivedRlaIntervals(readings);
    let il: ParsedNumber;
    if (derived.lt !== null) {
      il = { ok: true, value: derived.lt };
    } else if ((readings.dateInitial ?? "").trim() && (readings.dateCurrent ?? "").trim()) {
      warnings.push(`${label}: the long-term inspection dates (initial → current) do not give a positive interval — the manually typed interval is used instead.`);
      il = numPositive(readings.intervalLt);
    } else {
      il = numPositive(readings.intervalLt);
    }
    let is_: ParsedNumber;
    if (derived.st !== null) {
      is_ = { ok: true, value: derived.st };
    } else if ((readings.datePrevious ?? "").trim() && (readings.dateCurrent ?? "").trim()) {
      warnings.push(`${label}: the short-term inspection dates (previous → current) do not give a positive interval — the manually typed interval is used instead.`);
      is_ = numPositive(readings.intervalSt);
    } else {
      is_ = numPositive(readings.intervalSt);
    }
    if (!ta_.ok) {
      errors.push(`${label}: actual thickness tactual must be entered as a number greater than zero (mm).`);
      return;
    }
    comp.tActual = ta_.value;
    if (ti.ok && il.ok) {
      const rate = (ti.value - ta_.value) / il.value;
      comp.tInitial = ti.value;
      comp.rateLt = rate;
      comp.steps.push({
        label: "Long-term corrosion rate",
        formula: "CR(LT) = (tinitial − tactual) / interval",
        substitution: `CR(LT) = (${ti.value.toFixed(2)} − ${ta_.value.toFixed(2)}) / ${il.value.toFixed(4)}`,
        value: rate,
        unit: "mm/yr",
        reference: "API 510, 11th ed., 7.1.1.1",
      });
      if (rate <= 0) warnings.push(`${label}: the long-term corrosion rate is ${rate.toFixed(4)} mm/yr (tinitial ≤ tactual) — remaining life cannot be established from it.`);
    } else {
      errors.push(`${label}: long-term rate needs tinitial and the interval in years (API 510 7.1.1.1).`);
    }
    if (tp.ok && is_.ok) {
      const rate = (tp.value - ta_.value) / is_.value;
      comp.tPrevious = tp.value;
      comp.rateSt = rate;
      comp.steps.push({
        label: "Short-term corrosion rate",
        formula: "CR(ST) = (tprevious − tactual) / interval",
        substitution: `CR(ST) = (${tp.value.toFixed(2)} − ${ta_.value.toFixed(2)}) / ${is_.value.toFixed(4)}`,
        value: rate,
        unit: "mm/yr",
        reference: "API 510, 11th ed., 7.1.1.1",
      });
      if (rate <= 0) warnings.push(`${label}: the short-term corrosion rate is ${rate.toFixed(4)} mm/yr (tprevious ≤ tactual) — it cannot establish a remaining life and is excluded from the selection.`);
    }
    // Governing rate (client request): compare both computed rates and use
    // the NUMERICALLY HIGHER one automatically — e.g. LT = −0.027 vs
    // ST = 0.022 selects 0.022. Zero / negative rates never enter the
    // selection (they cannot establish a remaining life) and a warning
    // records why, so nothing is silently substituted.
    const rates = [comp.rateLt, comp.rateSt].filter(
      (v): v is number => v !== null && Number.isFinite(v) && v > 0,
    );
    if (rates.length > 0) {
      comp.rate = Math.max(...rates);
      const excluded: string[] = [];
      if (comp.rateLt !== null && (!Number.isFinite(comp.rateLt) || comp.rateLt <= 0)) {
        excluded.push(`CR(LT) ${comp.rateLt.toFixed(4)} is ≤ 0 and is excluded`);
      }
      if (comp.rateSt !== null && (!Number.isFinite(comp.rateSt) || comp.rateSt <= 0)) {
        excluded.push(`CR(ST) ${comp.rateSt.toFixed(4)} is ≤ 0 and is excluded`);
      }
      const usedNames = [
        comp.rateLt !== null && comp.rateLt > 0 ? "LT" : null,
        comp.rateSt !== null && comp.rateSt > 0 ? "ST" : null,
      ].filter(Boolean) as string[];
      comp.steps.push({
        label: "Governing corrosion rate (auto-selected)",
        formula: "CR = max of the valid positive rates — the numerically higher value governs; no manual selection",
        substitution: rates.length === 2
          ? `CR = max(${comp.rateLt!.toFixed(4)}, ${comp.rateSt!.toFixed(4)}) = ${comp.rate.toFixed(4)} mm/yr (${usedNames.join(" / ")})`
          : `CR = ${comp.rate.toFixed(4)} mm/yr (${usedNames.join("")} — ${excluded.join("; ") || "only one valid positive rate available"})`,
        value: comp.rate,
        unit: "mm/yr",
        reference: "API 510, 11th ed., 7.1 (corrosion rate determination)",
      });
    } else if (comp.rateLt !== null || comp.rateSt !== null) {
      errors.push(`${label}: no valid positive corrosion rate — every computed rate is zero or negative, so the remaining life cannot be established (nothing is assumed).`);
    }
    if (comp.rate !== null && comp.tRequired !== null) {
      if (comp.tActual !== null && comp.tActual <= comp.tRequired) {
        errors.push(
          `${label}: actual thickness ${comp.tActual?.toFixed(2)} mm is at or below the required thickness ${comp.tRequired.toFixed(3)} mm — the component is not eligible for continued service without an engineering (API 579) assessment.`,
        );
        comp.remainingLife = 0;
        comp.halfLife = 0;
      } else {
        const rl = (comp.tActual - comp.tRequired) / comp.rate;
        comp.remainingLife = rl;
        comp.halfLife = rl / 2;
        comp.steps.push({
          label: "Full remaining life",
          formula: "RL = (tactual − trequired) / CR",
          substitution: `RL = (${comp.tActual.toFixed(2)} − ${comp.tRequired.toFixed(3)}) / ${comp.rate.toFixed(4)}`,
          value: rl,
          unit: "years",
          reference: "API 510, 11th ed., 7.2.1 (trequired excludes CA)",
        });
        comp.steps.push({
          label: "Half remaining life",
          formula: "½ RL = RL / 2",
          substitution: `½ RL = ${rl.toFixed(2)} / 2`,
          value: rl / 2,
          unit: "years",
          reference: "API 510, 11th ed., 6.5.1.1",
        });
      }
    }
  };

  if (shell.tRequired !== null) rateFor(shell, inp.readingsShell, "Shell");
  if (dish.tRequired !== null) rateFor(dish, inp.readingsDish, "Dish end");
  for (const [idx, n] of inp.nozzles.entries()) {
    const nz = result.nozzles[idx];
    rateFor(nz, n.readings, `Nozzle ${n.label?.trim() || `#${idx + 1}`}`);
  }

  // Corroded inside diameter Di = OD − 2 × tactual, and the UG-45(b) nozzle
  // neck reference thickness that uses it (workbook Common!C42). Computed
  // after the readings so Di is always based on the entered tactual.
  for (const [idx, n] of inp.nozzles.entries()) {
    const nz = result.nozzles[idx];
    if (nz.odMm !== null && nz.tActual !== null && nz.tActual > 0) {
      nz.corrodedDi = nz.odMm - 2 * nz.tActual;
      if (headDenomOk) {
        const tn = (P * nz.corrodedDi) / (2 * (S * E) + P) + CA;
        nz.tnPressure = tn;
        nz.steps.push({
          label: "Nozzle neck thickness for internal pressure (reference)",
          formula: "tn = P × Di / (2 × S × E + P) + CA",
          substitution: `tn = ${P.toFixed(4)} × ${nz.corrodedDi.toFixed(2)} / (2 × ${S.toFixed(2)} × ${E} + ${P.toFixed(4)}) + ${CA.toFixed(2)}`,
          value: tn,
          unit: "mm",
          reference: "ASME VIII-1, UG-45(b)",
        });
      }
    }
  }

  result.shell = shell.tRequired !== null ? shell : null;
  result.dish = dish.tRequired !== null ? dish : null;

  // ── Summary + next inspection dates (API 510 6.5.1 / 6.4.1) ──
  const withLife: Array<{ name: string; half: number }> = [];
  for (const c of [shell, dish, ...result.nozzles]) {
    if (c.halfLife !== null && c.halfLife > 0 && Number.isFinite(c.halfLife)) {
      withLife.push({ name: c.name, half: c.halfLife });
    }
  }
  if (withLife.length > 0) {
    const governing = withLife.reduce((a, b) => (b.half < a.half ? b : a));
    const internal = Math.min(governing.half, 10);
    const external = Math.min(5, internal);
    result.summary = {
      governing: governing.name,
      governingHalfLife: governing.half,
      internalIntervalYears: internal,
      externalIntervalYears: external,
    };
    result.summaryExtra = {
      nextInternalDue: fmtDatePlusYears(inspectionDateIso, internal),
      nextExternalDue: fmtDatePlusYears(inspectionDateIso, external),
    };
  }

  result.ok = errors.length === 0;
  return result;
}
