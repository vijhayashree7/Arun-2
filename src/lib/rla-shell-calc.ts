// ─── RLA Shell Remanent Life Calculation — shared pure model ───
// Section 4.1 of the RLA report (the pipeline-based RLA module, stored
// type "RLE"). Used by the browser editor, the PDF generator and the Word
// generator so the numbers can never disagree between surfaces — the same
// pattern as the RLA wizard's rla-calculations.ts.
//
// FORMULAS (client specification — ASME VIII Division 1, UG-27(c)(1)):
//   R          = D / 2
//   t_required = (P × R) / (S × E − 0.6 × P)
//   CR(LT)     = (initial thickness − current thickness) / time interval
//   CR(ST)     = (previous thickness − current thickness) / time interval
//   RL         = (actual thickness − required thickness) / CR_selected
//   Half RL    = RL / 2
//   Inspection interval = ½ Remaining Life, capped at 10 years (API 510
//   practice for vessels operating within design limits).
//
// RATE SELECTION (automatic — client request): both corrosion rates are
// computed and the HIGHER numerical rate is used for the Remaining Life
// Assessment. Zero/negative rates are flagged, never silently substituted;
// when neither rate is usable the remaining life is withheld with the
// reason shown. The legacy manual rateSelection field is still parsed for
// backward compatibility but is no longer read by the calculation.
//
// UNITS (client request): every Design Data measurement carries a unit
// selector. The entered value is preserved exactly as typed; conversion to
// the canonical calculation units (mm, MPa) happens inside computeRlaShell
// only — dependent tables always show canonical values.
//
// NO SAMPLE VALUES: every field starts empty and every result computes
// only when its required inputs are present and valid. The corrosion
// allowance (CA) stays a separate displayed input — it is NEVER added to
// the retirement thickness used for existing-vessel RLA.
//
// All numeric inputs are kept as raw strings (exactly what the user
// typed); parsing happens only inside computeRlaShell.

// ─── unit catalogues (client-requested option lists) ───
export const RLA_DIAMETER_UNITS = ["mm", "cm", "m", "in"] as const;
export const RLA_THICKNESS_UNITS = ["mm", "cm", "in"] as const;
export const RLA_PRESSURE_UNITS = ["bar", "kg/cm²", "MPa", "psi"] as const;
export const RLA_STRESS_UNITS = ["MPa", "psi", "bar", "kg/cm²"] as const;
export const RLA_TEMPERATURE_UNITS = ["°C", "°F"] as const;

/** Length → mm. */
export const LENGTH_TO_MM: Record<string, number> = { mm: 1, cm: 10, m: 1000, in: 25.4 };
/** Pressure / stress → MPa. */
export const PRESSURE_TO_MPA: Record<string, number> = { MPa: 1, bar: 0.1, "kg/cm²": 0.0980665, psi: 0.00689476 };

export type RlaRateSelection = "" | "LT" | "ST";

export interface RlaShellDesignData {
  /** Shell diameter D — raw entered value (unit in shellDiameterUnit). */
  shellDiameter: string;
  shellDiameterUnit: string;
  /** Shell thickness t — raw entered value (unit in shellThicknessUnit). */
  shellThickness: string;
  shellThicknessUnit: string;
  /** Design pressure P — raw entered value (unit in designPressureUnit). */
  designPressure: string;
  designPressureUnit: string;
  /** Allowable stress S — raw entered value (unit in allowableStressUnit). */
  allowableStress: string;
  allowableStressUnit: string;
  /** Joint efficiency E (—), applicable range 0 < E ≤ 1 (unitless). */
  jointEfficiency: string;
  /** Corrosion allowance CA — raw entered value (unit in corrosionAllowanceUnit). */
  corrosionAllowance: string;
  corrosionAllowanceUnit: string;
  /** Design temperature — informational input (not used in the formulas). */
  designTemperature: string;
  designTemperatureUnit: string;
}

export interface RlaCorrosionBlock {
  /** Initial (LT) / previous (ST) inspection date — yyyy-mm-dd. */
  referenceDate: string;
  /** Initial (LT) / previous (ST) measured thickness (mm, canonical). */
  referenceThickness: string;
  /** Current inspection date — yyyy-mm-dd. */
  currentDate: string;
  /** Current measured thickness (mm, canonical) — linked to the LT block. */
  currentThickness: string;
}

export interface RlaShellCalcState {
  design: RlaShellDesignData;
  lt: RlaCorrosionBlock;
  st: RlaCorrosionBlock;
  /** LEGACY (no longer used): the rate is selected automatically — kept so
      previously saved blobs keep round-tripping unchanged. */
  rateSelection: RlaRateSelection;
  /** Current actual thickness (mm, canonical) — linked to the LT block. */
  actualThickness: string;
  /** DEPRECATED manual date override (yyyy-mm-dd) — migrated to the month
      selector on load; kept so old blobs still normalize cleanly. */
  nextInspectionOverride: string;
  /** Next inspection due — Month and Year only (yyyy-mm), client request. */
  nextInspectionMonth: string;
}

export const EMPTY_RLA_SHELL_CALC: RlaShellCalcState = {
  design: {
    shellDiameter: "",
    shellDiameterUnit: "mm",
    shellThickness: "",
    shellThicknessUnit: "mm",
    designPressure: "",
    designPressureUnit: "MPa",
    allowableStress: "",
    allowableStressUnit: "MPa",
    jointEfficiency: "",
    corrosionAllowance: "",
    corrosionAllowanceUnit: "mm",
    designTemperature: "",
    designTemperatureUnit: "°C",
  },
  lt: { referenceDate: "", referenceThickness: "", currentDate: "", currentThickness: "" },
  st: { referenceDate: "", referenceThickness: "", currentDate: "", currentThickness: "" },
  rateSelection: "",
  actualThickness: "",
  nextInspectionOverride: "",
  nextInspectionMonth: "",
};

const inList = <T extends string>(v: unknown, list: readonly T[], fallback: T): T =>
  list.includes(v as T) ? (v as T) : fallback;

/** Parse a stored JSON blob → state. Missing/malformed → empty state.
    Legacy blobs (no units, date override, manual rate) migrate cleanly:
    units default to the canonical ones and a full-date override becomes a
    Month+Year override (day dropped — the day was never required). */
export function normalizeRlaShellCalc(raw: unknown): RlaShellCalcState {
  const str = (v: unknown, cap = 60) => (typeof v === "string" ? v.slice(0, cap) : "");
  try {
    if (typeof raw !== "string" || raw.trim() === "") return EMPTY_RLA_SHELL_CALC;
    const o = JSON.parse(raw) as Record<string, unknown>;
    const blk = (b: unknown): RlaCorrosionBlock => {
      const r = (b ?? {}) as Record<string, unknown>;
      return {
        referenceDate: str(r.referenceDate, 10),
        referenceThickness: str(r.referenceThickness),
        currentDate: str(r.currentDate, 10),
        currentThickness: str(r.currentThickness),
      };
    };
    const d = (o.design ?? {}) as Record<string, unknown>;
    const rate = o.rateSelection === "LT" || o.rateSelection === "ST" ? o.rateSelection : "";
    const override = str(o.nextInspectionOverride, 10);
    const month = str(o.nextInspectionMonth, 7);
    return {
      design: {
        shellDiameter: str(d.shellDiameter),
        shellDiameterUnit: inList(d.shellDiameterUnit, RLA_DIAMETER_UNITS, "mm"),
        shellThickness: str(d.shellThickness),
        shellThicknessUnit: inList(d.shellThicknessUnit, RLA_THICKNESS_UNITS, "mm"),
        designPressure: str(d.designPressure),
        designPressureUnit: inList(d.designPressureUnit, RLA_PRESSURE_UNITS, "MPa"),
        allowableStress: str(d.allowableStress),
        allowableStressUnit: inList(d.allowableStressUnit, RLA_STRESS_UNITS, "MPa"),
        jointEfficiency: str(d.jointEfficiency),
        corrosionAllowance: str(d.corrosionAllowance),
        corrosionAllowanceUnit: inList(d.corrosionAllowanceUnit, RLA_THICKNESS_UNITS, "mm"),
        designTemperature: str(d.designTemperature),
        designTemperatureUnit: inList(d.designTemperatureUnit, RLA_TEMPERATURE_UNITS, "°C"),
      },
      lt: blk(o.lt),
      st: blk(o.st),
      rateSelection: rate as RlaRateSelection,
      actualThickness: str(o.actualThickness),
      // migration: a legacy full-date override becomes Month + Year
      nextInspectionOverride: override,
      nextInspectionMonth: month || (/^\d{4}-\d{2}/.test(override) ? override.slice(0, 7) : ""),
    };
  } catch {
    return EMPTY_RLA_SHELL_CALC;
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
/** A year is 365.25 days (leap-cycle average) for every time interval. */
const YEAR_DAYS = 365.25;

function parseIsoDate(v: string): Date | null {
  const t = String(v ?? "").trim();
  if (!ISO_DATE_RE.test(t)) return null;
  const d = new Date(`${t}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Full-precision interval in years between two ISO dates (> 0 valid). */
export function intervalYears(fromIso: string, toIso: string): number | null {
  const a = parseIsoDate(fromIso);
  const b = parseIsoDate(toIso);
  if (!a || !b) return null;
  const days = (b.getTime() - a.getTime()) / DAY_MS;
  if (days <= 0) return null;
  return days / YEAR_DAYS;
}

/** Add `years` to an ISO date on the 365.25-day cycle → ISO date. */
export function addYearsIso(fromIso: string, years: number): string | null {
  const a = parseIsoDate(fromIso);
  if (!a) return null;
  const due = new Date(a.getTime() + years * YEAR_DAYS * DAY_MS);
  return due.toISOString().slice(0, 10);
}

/** "2026-12" | "2026-12-15" → "December 2026" (client-requested display). */
export function fmtRlaMonthYear(ymOrIso: string | null | undefined): string {
  const m = String(ymOrIso ?? "").trim().match(/^(\d{4})-(\d{2})/);
  if (!m) return "—";
  const months = ["January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"];
  return `${months[Number(m[2]) - 1]} ${m[1]}`;
}

// ─── result model ───
export interface RlaCorrosionResult {
  intervalYears: number | null;
  rate: number | null;
  /** Non-null → the block cannot produce a usable rate (missing fields,
      non-positive interval, zero/negative rate …). */
  error: string | null;
  /** Non-null → computed but flagged (zero/negative rate). */
  warning: string | null;
}

export interface RlaShellCalcResult {
  // design data — canonical calculation values (mm / MPa)
  D: number | null;
  t: number | null;
  P: number | null;
  S: number | null;
  E: number | null;
  CA: number | null;
  designError: string | null;
  // minimum required thickness
  R: number | null;
  tReq: number | null;
  tReqError: string | null;
  // corrosion rates
  lt: RlaCorrosionResult;
  st: RlaCorrosionResult;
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
  /** Month-Year display ("November 2034") for the next-due row. */
  nextDueLabel: string | null;
  nextDueSource: "auto" | "manual" | "none";
  nextDueBasis: string | null;
  // everything the UI/PDF should print
  warnings: string[];
}

const BLK: RlaCorrosionResult = { intervalYears: null, rate: null, error: null, warning: null };

function computeBlock(block: RlaCorrosionBlock, label: string): RlaCorrosionResult {
  const out: RlaCorrosionResult = { ...BLK };
  const t0 = num(block.referenceThickness);
  const t1 = num(block.currentThickness);
  const d0 = parseIsoDate(block.referenceDate);
  const d1 = parseIsoDate(block.currentDate);
  if (d0 === null || d1 === null || t0 === null || t1 === null) {
    // Incomplete block: it simply does not produce a rate (no invented data).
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
    // Computed but unusable — the vessel shows no measurable loss.
    out.warning =
      `${label}: the corrosion rate is zero or negative — no measurable thickness loss. ` +
      `A remaining-life result cannot be produced from this rate.`;
    out.rate = rate;
    return out;
  }
  out.rate = rate;
  return out;
}

const MAX_INSPECTION_INTERVAL_YEARS = 10;

/**
 * Compute the whole 4.1 Shell section. Pure — identical numbers in the
 * editor, the PDF and the Word document. Design Data inputs are converted
 * from their selected units to the canonical mm/MPa before every formula;
 * the corrosion rate (higher of the usable LT/ST rates) is chosen
 * automatically and never from a manual selection.
 */
export function computeRlaShell(state: RlaShellCalcState): RlaShellCalcResult {
  const warnings: string[] = [];
  const d = state.design;

  // ── unit conversion → canonical mm / MPa (entered values preserved) ──
  const conv = (v: string, unit: string, map: Record<string, number>): number | null => {
    const n = num(v);
    const f = map[unit];
    if (n === null || f === undefined) return n === null ? null : null;
    return n * f;
  };
  const D = conv(d.shellDiameter, d.shellDiameterUnit, LENGTH_TO_MM);
  const t = conv(d.shellThickness, d.shellThicknessUnit, LENGTH_TO_MM);
  const P = conv(d.designPressure, d.designPressureUnit, PRESSURE_TO_MPA);
  const S = conv(d.allowableStress, d.allowableStressUnit, PRESSURE_TO_MPA);
  const E = num(d.jointEfficiency);
  const CA = conv(d.corrosionAllowance, d.corrosionAllowanceUnit, LENGTH_TO_MM);
  // Design temperature is informational — parsed but never used in a formula.
  const Tdesign = num(d.designTemperature);

  // ── design data validation (canonical values; CA optional ≥ 0) ──
  let designError: string | null = null;
  if (D === null || t === null || P === null || S === null || E === null) {
    designError = "Design Data: enter the shell diameter, thickness, design pressure, allowable stress and joint efficiency.";
  } else {
    if (D <= 0) designError = "Design Data: the shell diameter must be greater than zero.";
    else if (t <= 0) designError = "Design Data: the shell thickness must be greater than zero.";
    else if (P < 0) designError = "Design Data: the design pressure cannot be negative.";
    else if (P === 0) designError = "Design Data: the design pressure must be greater than zero.";
    else if (S <= 0) designError = "Design Data: the allowable stress must be greater than zero.";
    else if (E <= 0 || E > 1) designError = "Design Data: the joint efficiency must be within its applicable range (0 < E ≤ 1).";
    if (designError === null && CA !== null && CA < 0) {
      designError = "Design Data: the corrosion allowance cannot be negative.";
    }
    if (designError === null && Tdesign === null && String(d.designTemperature ?? "").trim() !== "") {
      designError = "Design Data: the design temperature must be a number.";
    }
  }

  // ── minimum required thickness ──
  let R: number | null = null;
  let tReq: number | null = null;
  let tReqError: string | null = designError;
  if (designError === null && D !== null && P !== null && S !== null && E !== null) {
    R = D / 2;
    const denom = S * E - 0.6 * P;
    if (denom <= 0) {
      tReqError = `S × E − 0.6 × P = ${denom.toFixed(2)} MPa — the formula is not applicable (division by zero or negative). Check the design data.`;
    } else {
      tReq = (P * R) / denom;
    }
  }

  // ── corrosion rates ──
  const lt = computeBlock(state.lt, "Long-Term Corrosion Rate");
  const st = computeBlock(state.st, "Short-Term Corrosion Rate");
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
    // highest numerical rate (ties resolve to LT for a stable display)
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

  // ── remaining life ──
  const actual = num(state.actualThickness);
  let remainingLife: number | null = null;
  let halfLife: number | null = null;
  let atOrBelowRequired = false;
  let lifeError: string | null = null;
  if (actual === null && (tReq !== null || selectedRateValue !== null)) {
    warnings.push("Remaining Life Calculation: the current actual shell thickness is linked to the latest measurement — enter it in the Long-Term block.");
  }
  if (actual !== null && actual < 0) {
    lifeError = "The actual thickness cannot be negative.";
  } else if (actual !== null && selectedRateValue !== null && tReq !== null) {
    if (actual <= tReq) {
      atOrBelowRequired = true;
      remainingLife = 0;
      halfLife = 0;
      warnings.push(
        "RETIREMENT CONDITION: the actual shell thickness is at or below the minimum required thickness — the remaining life is 0 years. The vessel must not continue in service without a formal fitness-for-service assessment.",
      );
    } else {
      remainingLife = (actual - tReq) / selectedRateValue;
      halfLife = remainingLife / 2;
    }
  } else if (actual !== null && tReq !== null && selectedRateValue === null) {
    lifeError = selectedRateError;
  }

  // ── inspection recommendation ──
  let intervalAppliedYears: number | null = null;
  let nextDue: string | null = null;
  let nextDueLabel: string | null = null;
  let nextDueSource: "auto" | "manual" | "none" = "none";
  let nextDueBasis: string | null = null;
  const monthOverride = state.nextInspectionMonth?.trim() ?? "";
  if (MONTH_RE.test(monthOverride)) {
    // Month + Year precision (client request — the day is not required).
    nextDue = `${monthOverride}-01`;
    nextDueLabel = fmtRlaMonthYear(monthOverride);
    nextDueSource = "manual";
    nextDueBasis = `Manually approved month (${nextDueLabel})`;
  } else if (remainingLife !== null && !atOrBelowRequired && remainingLife > 0) {
    const blk = selectedRate === "LT" ? state.lt : state.st;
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
    D, t, P, S, E, CA,
    designError,
    R, tReq, tReqError,
    lt, st,
    selectedRate, selectedRateValue, selectedRateError,
    actual, remainingLife, halfLife, atOrBelowRequired, lifeError,
    intervalAppliedYears, nextDue, nextDueLabel, nextDueSource, nextDueBasis,
    warnings,
  };
}

// ─── display formatting (consistent on every surface) ───
export const fmtRla = (v: number | null | undefined, dp = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(dp);
export const fmtRlaMm = (v: number | null | undefined, dp = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(dp)} mm`;
export const fmtRlaMpa = (v: number | null | undefined, dp = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(dp)} MPa`;
export const fmtRlaYears = (v: number | null | undefined, dp = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(dp)} years`;
// Corrosion rates display to a maximum of two decimal places (client
// request) — full precision stays internal.
export const fmtRlaRate = (v: number | null | undefined): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(2)} mm/year`;
export const fmtRlaEff = (v: number | null | undefined): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(2);
