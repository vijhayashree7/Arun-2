// ─── RLA Dish End Remanent Life Calculation — shared pure model ───
// Section 4.2 of the RLA report (the pipeline-based RLA module, stored
// type "RLE"), created immediately after the Shell calculation (4.1) per
// the client request. Same architecture as rla-shell-calc.ts: used by the
// browser editor, the PDF generator and the Word generator so the numbers
// can never disagree between surfaces.
//
// HEAD GEOMETRY — the client-specified dropdown, one formula per geometry,
// never interchanged (client specification — ASME VIII Division 1):
//   ELL_2_1        UG-32(d):              t = (P × D) / (2 × S × E − 0.2 × P)
//   ELL_GENERAL    UG-32(d) + Table 1-4.1 shape factor K:
//                                         t = (K × P × D) / (2 × S × E − 0.2 × P)
//   TORI_STANDARD  UG-32(e):              t = (0.885 × P × L) / (S × E − 0.1 × P)
//                                         with L = D (standard geometry)
//   TORI_GENERAL   Mandatory App. 1-4(d): M = (3 + √(L / r)) / 4
//                                         t = (P × L × M) / (2 × S × E − 0.2 × P)
//   HEMISPHERICAL  UG-32(f):              t = (P × L) / (2 × S × E − 0.2 × P)
//                                         with L = D / 2
//   FLAT           UG-34:                 t = D × √(C × P / (S × E))
//   CONICAL        UG-32(g):              t = (P × D) / (2 × cos α × (S × E − 0.6 × P))
//
// The DISH END uses its OWN minimum required thickness from the selected
// head geometry — the shell UG-27 formula is never reused here.
//
// WORKFLOW (identical to Shell, adapted to Dish End — client request):
//   CR(LT)  = (initial thickness − current thickness) / interval (from dates)
//   CR(ST)  = (previous thickness − current thickness) / interval (from dates)
//   Selected rate = the HIGHER numerical rate, automatically — zero/negative
//   rates are flagged and never used; nothing is silently substituted.
//   RL      = (current actual thickness − dish t_required) / selected rate
//   Half RL = RL / 2
//
// UNITS: every input carries a unit selector; entered values are preserved
// exactly as typed and converted to canonical mm / MPa inside computeRlaDish
// only. NO SAMPLE VALUES: nothing computes until its inputs are present and
// valid, and inspection dates / readings are never generated.

import {
  LENGTH_TO_MM,
  PRESSURE_TO_MPA,
  RLA_DIAMETER_UNITS,
  RLA_PRESSURE_UNITS,
  RLA_STRESS_UNITS,
  addYearsIso,
  fmtRlaMonthYear,
  intervalYears,
} from "./rla-shell-calc";

// ─── head geometry catalogue ───
// SELECTABLE for new entries (client request — dropdown simplified to the
// three standard formed heads only):
export type RlaDishHeadType =
  | "ELL_2_1"
  | "ELL_GENERAL"
  | "TORI_STANDARD"
  | "TORI_GENERAL"
  | "HEMISPHERICAL"
  | "FLAT"
  | "CONICAL";

export const RLA_DISH_HEAD_TYPES: ReadonlyArray<{ value: RlaDishHeadType; label: string }> = [
  { value: "ELL_2_1", label: "2:1 Ellipsoidal Head" },
  { value: "TORI_STANDARD", label: "Standard Torispherical Head" },
  { value: "HEMISPHERICAL", label: "Hemispherical Head" },
];

// Full catalogue — drives the state normalizer, labels, clauses and
// formulas so a report saved before the dropdown was simplified still
// loads and displays its stored head geometry (never silently reset,
// never dropped). General Ellipsoidal / General Torispherical / Flat /
// Conical are no longer selectable for new entries.
const RLA_DISH_HEAD_TYPES_ALL: ReadonlyArray<{ value: RlaDishHeadType; label: string }> = [
  ...RLA_DISH_HEAD_TYPES,
  { value: "ELL_GENERAL", label: "General Ellipsoidal Head" },
  { value: "TORI_GENERAL", label: "General Torispherical Head" },
  { value: "FLAT", label: "Flat Head" },
  { value: "CONICAL", label: "Conical Head" },
];

/** ASME clause reference per head geometry (printed in the calc table). */
export const RLA_DISH_HEAD_CLAUSE: Record<RlaDishHeadType, string> = {
  ELL_2_1: "ASME VIII-1, UG-32(d)",
  ELL_GENERAL: "ASME VIII-1, UG-32(d) — shape factor K (Table 1-4.1)",
  TORI_STANDARD: "ASME VIII-1, UG-32(e)",
  TORI_GENERAL: "ASME VIII-1, Mandatory Appendix 1-4(d)",
  HEMISPHERICAL: "ASME VIII-1, UG-32(f)",
  FLAT: "ASME VIII-1, UG-34",
  CONICAL: "ASME VIII-1, UG-32(g)",
};

/** The formula text per geometry, as printed in the calculation table. */
export const RLA_DISH_HEAD_FORMULA: Record<RlaDishHeadType, string> = {
  ELL_2_1: "t = (P × D) / (2 × S × E − 0.2 × P)",
  ELL_GENERAL: "t = (K × P × D) / (2 × S × E − 0.2 × P)",
  TORI_STANDARD: "t = (0.885 × P × L) / (S × E − 0.1 × P)  ·  L = D",
  TORI_GENERAL: "M = (3 + √(L / r)) / 4  ·  t = (P × L × M) / (2 × S × E − 0.2 × P)",
  HEMISPHERICAL: "t = (P × L) / (2 × S × E − 0.2 × P)  ·  L = D / 2",
  FLAT: "t = D × √(C × P / (S × E))",
  CONICAL: "t = (P × D) / (2 × cos α × (S × E − 0.6 × P))",
};

/** Which geometry inputs the selected head type requires. */
export function rlaDishInputsFor(head: RlaDishHeadType): Array<"crownRadiusL" | "knuckleRadiusR" | "ellipsoidK" | "headDepthH" | "flatC" | "apexAngle"> {
  switch (head) {
    case "ELL_2_1":
      return ["headDepthH"]; // h — informational (D/2h check for a 2:1 head)
    case "ELL_GENERAL":
      return ["ellipsoidK", "headDepthH"]; // K entered; h shows the D/2h ratio
    case "TORI_STANDARD":
      return ["knuckleRadiusR"]; // L = D; r ≥ 6 % L geometry check
    case "TORI_GENERAL":
      return ["crownRadiusL", "knuckleRadiusR"];
    case "HEMISPHERICAL":
      return [];
    case "FLAT":
      return ["flatC"];
    case "CONICAL":
      return ["apexAngle"];
  }
}

// ─── state model ───
export interface RlaDishDesignData {
  /** Inside diameter D — raw entered value (unit in dishDiameterUnit). */
  dishDiameter: string;
  dishDiameterUnit: string;
  /** Design pressure P. */
  designPressure: string;
  designPressureUnit: string;
  /** Allowable stress S. */
  allowableStress: string;
  allowableStressUnit: string;
  /** Weld joint efficiency E (—, 0 < E ≤ 1). */
  jointEfficiency: string;
  // geometry inputs — only the ones required by the head type are shown
  /** Crown radius L (general torispherical). */
  crownRadiusL: string;
  crownRadiusLUnit: string;
  /** Knuckle radius r (torispherical). */
  knuckleRadiusR: string;
  knuckleRadiusRUnit: string;
  /** Shape factor K — general ellipsoidal (UG-32(d), Table 1-4.1). */
  ellipsoidK: string;
  /** Head depth h — informational (D / 2h ratio display), ellipsoidal. */
  headDepthH: string;
  headDepthHUnit: string;
  /** Flat-head design factor C (UG-34). */
  flatC: string;
  /** Half apex angle α in degrees (conical). */
  apexAngle: string;
}

export interface RlaDishCorrosionBlock {
  referenceDate: string;
  referenceThickness: string;
  currentDate: string;
  currentThickness: string;
}

export interface RlaDishCalcState {
  headType: RlaDishHeadType;
  design: RlaDishDesignData;
  lt: RlaDishCorrosionBlock;
  st: RlaDishCorrosionBlock;
  /** Current actual thickness (mm, canonical) — linked to the LT block. */
  actualThickness: string;
  /** Next inspection due — Month and Year only (yyyy-mm), client request. */
  nextInspectionMonth: string;
}

export const EMPTY_RLA_DISH_CALC: RlaDishCalcState = {
  headType: "ELL_2_1",
  design: {
    dishDiameter: "",
    dishDiameterUnit: "mm",
    designPressure: "",
    designPressureUnit: "MPa",
    allowableStress: "",
    allowableStressUnit: "MPa",
    jointEfficiency: "",
    crownRadiusL: "",
    crownRadiusLUnit: "mm",
    knuckleRadiusR: "",
    knuckleRadiusRUnit: "mm",
    ellipsoidK: "",
    headDepthH: "",
    headDepthHUnit: "mm",
    flatC: "",
    apexAngle: "",
  },
  lt: { referenceDate: "", referenceThickness: "", currentDate: "", currentThickness: "" },
  st: { referenceDate: "", referenceThickness: "", currentDate: "", currentThickness: "" },
  actualThickness: "",
  nextInspectionMonth: "",
};

const inList = <T extends string>(v: unknown, list: readonly T[], fallback: T): T =>
  list.includes(v as T) ? (v as T) : fallback;

const HEAD_VALUES = RLA_DISH_HEAD_TYPES_ALL.map((h) => h.value) as RlaDishHeadType[];

/** Parse a stored JSON blob → state. Missing/malformed → empty state. */
export function normalizeRlaDishCalc(raw: unknown): RlaDishCalcState {
  const str = (v: unknown, cap = 60) => (typeof v === "string" ? v.slice(0, cap) : "");
  try {
    if (typeof raw !== "string" || raw.trim() === "") return EMPTY_RLA_DISH_CALC;
    const o = JSON.parse(raw) as Record<string, unknown>;
    const blk = (b: unknown): RlaDishCorrosionBlock => {
      const r = (b ?? {}) as Record<string, unknown>;
      return {
        referenceDate: str(r.referenceDate, 10),
        referenceThickness: str(r.referenceThickness),
        currentDate: str(r.currentDate, 10),
        currentThickness: str(r.currentThickness),
      };
    };
    const d = (o.design ?? {}) as Record<string, unknown>;
    return {
      headType: inList(o.headType, HEAD_VALUES, "ELL_2_1"),
      design: {
        dishDiameter: str(d.dishDiameter),
        dishDiameterUnit: inList(d.dishDiameterUnit, RLA_DIAMETER_UNITS, "mm"),
        designPressure: str(d.designPressure),
        designPressureUnit: inList(d.designPressureUnit, RLA_PRESSURE_UNITS, "MPa"),
        allowableStress: str(d.allowableStress),
        allowableStressUnit: inList(d.allowableStressUnit, RLA_STRESS_UNITS, "MPa"),
        jointEfficiency: str(d.jointEfficiency),
        crownRadiusL: str(d.crownRadiusL),
        crownRadiusLUnit: inList(d.crownRadiusLUnit, RLA_DIAMETER_UNITS, "mm"),
        knuckleRadiusR: str(d.knuckleRadiusR),
        knuckleRadiusRUnit: inList(d.knuckleRadiusRUnit, RLA_DIAMETER_UNITS, "mm"),
        ellipsoidK: str(d.ellipsoidK),
        headDepthH: str(d.headDepthH),
        headDepthHUnit: inList(d.headDepthHUnit, RLA_DIAMETER_UNITS, "mm"),
        flatC: str(d.flatC),
        apexAngle: str(d.apexAngle),
      },
      lt: blk(o.lt),
      st: blk(o.st),
      actualThickness: str(o.actualThickness),
      nextInspectionMonth: str(o.nextInspectionMonth, 7),
    };
  } catch {
    return EMPTY_RLA_DISH_CALC;
  }
}

// ─── numeric helpers (same conventions as the shell lib) ───
const num = (v: string): number | null => {
  const t = String(v ?? "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_INSPECTION_INTERVAL_YEARS = 10;

// ─── result model ───
export interface RlaDishCorrosionResult {
  intervalYears: number | null;
  rate: number | null;
  error: string | null;
  warning: string | null;
}

export interface RlaDishCalcResult {
  headType: RlaDishHeadType;
  headLabel: string;
  headClause: string;
  headFormula: string;
  // design data — canonical calculation values (mm / MPa)
  D: number | null;
  P: number | null;
  S: number | null;
  E: number | null;
  designError: string | null;
  // geometry (canonical mm / computed factors)
  L: number | null;
  r: number | null;
  M: number | null;
  K: number | null;
  C: number | null;
  alphaDeg: number | null;
  overD2hRatio: string | null;
  tReqError: string | null;
  // minimum required thickness (dish end's OWN formula — never the shell's)
  tReq: number | null;
  // corrosion rates
  lt: RlaDishCorrosionResult;
  st: RlaDishCorrosionResult;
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

const BLK: RlaDishCorrosionResult = { intervalYears: null, rate: null, error: null, warning: null };

function computeDishBlock(block: RlaDishCorrosionBlock, label: string): RlaDishCorrosionResult {
  const out: RlaDishCorrosionResult = { ...BLK };
  const t0 = num(block.referenceThickness);
  const t1 = num(block.currentThickness);
  const interval = intervalYears(block.referenceDate, block.currentDate);
  if (interval === null || t0 === null || t1 === null) {
    out.error = `${label}: enter both inspection dates and both measured thicknesses.`;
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
 * Compute the whole 4.2 Dish End section. Pure — identical numbers in the
 * editor, the PDF and the Word document. The formula is selected by the
 * head geometry; the minimum required thickness is the DISH END's own and
 * never the shell UG-27 value. The corrosion rate (higher of the usable
 * LT/ST rates) is chosen automatically.
 */
export function computeRlaDish(state: RlaDishCalcState): RlaDishCalcResult {
  const warnings: string[] = [];
  const head = state.headType;
  const d = state.design;

  // ── unit conversion → canonical mm / MPa (entered values preserved) ──
  const conv = (v: string, unit: string, map: Record<string, number>): number | null => {
    const n = num(v);
    if (n === null) return null;
    const f = map[unit];
    return f === undefined ? null : n * f;
  };
  const D = conv(d.dishDiameter, d.dishDiameterUnit, LENGTH_TO_MM);
  const P = conv(d.designPressure, d.designPressureUnit, PRESSURE_TO_MPA);
  const S = conv(d.allowableStress, d.allowableStressUnit, PRESSURE_TO_MPA);
  const E = num(d.jointEfficiency);
  const Lraw = conv(d.crownRadiusL, d.crownRadiusLUnit, LENGTH_TO_MM);
  const rRaw = conv(d.knuckleRadiusR, d.knuckleRadiusRUnit, LENGTH_TO_MM);
  const hRaw = conv(d.headDepthH, d.headDepthHUnit, LENGTH_TO_MM);

  // ── design data validation ──
  let designError: string | null = null;
  if (D === null || P === null || S === null || E === null) {
    designError = "Design Data: enter the dish end inside diameter, design pressure, allowable stress and joint efficiency.";
  }
  // Non-null canonical values for the geometry/formula blocks below (TS
  // cannot narrow the mutable bindings through the switch).
  const Dv = D as number | null;
  const Pv = P as number | null;
  const Sv = S as number | null;
  const Ev = E as number | null;
  {
    if (Dv !== null && Dv <= 0) designError = "Design Data: the dish end inside diameter must be greater than zero.";
    else if (Pv !== null && Pv <= 0) designError = "Design Data: the design pressure must be greater than zero.";
    else if (Sv !== null && Sv <= 0) designError = "Design Data: the allowable stress must be greater than zero.";
    else if (Ev === null || Ev <= 0 || Ev > 1) designError = "Design Data: the joint efficiency must be within its applicable range (0 < E ≤ 1).";
  }

  // ── geometry per head type (only the required inputs are read) ──
  let L: number | null = null;
  let r: number | null = null;
  let M: number | null = null;
  let K: number | null = null;
  let C: number | null = null;
  let alphaDeg: number | null = null;
  let overD2hRatio: string | null = null;
  let tReqError: string | null = designError;

  if (designError === null) {
    switch (head) {
      case "ELL_2_1": {
        if (hRaw !== null && hRaw > 0) {
          const ratio = (Dv as number) / (2 * hRaw);
          overD2hRatio = ratio.toFixed(2);
          // A 2:1 head has D/2h = 2; anything else is not a 2:1 ellipse.
          if (Math.abs(ratio - 2) > 0.05) {
            warnings.push(
              `Dish end: for the entered depth h the ratio D / 2h = ${overD2hRatio}, not 2 — verify that the head really is a 2:1 ellipsoidal (or select General Ellipsoidal and enter its shape factor K).`,
            );
          }
        }
        break;
      }
      case "ELL_GENERAL": {
        K = num(d.ellipsoidK);
        if (K === null) {
          tReqError = "General ellipsoidal head: enter the shape factor K (UG-32(d), Table 1-4.1, from D / 2h) — it is not assumed.";
        } else if (K < 0.4 || K > 2.0) {
          warnings.push("Dish end: K is outside the usual 0.4 – 2.0 range of UG-32(d) Table 1-4.1 — verify the value.");
        }
        if (hRaw !== null && hRaw > 0) overD2hRatio = ((Dv as number) / (2 * hRaw)).toFixed(2);
        break;
      }
      case "TORI_STANDARD": {
        r = rRaw;
        if (r !== null && r > 0 && r < 0.06 * (Dv as number)) {
          warnings.push("Dish end: the knuckle radius r below 6 % of the crown radius is outside the UG-32(e) standard geometry.");
        }
        break;
      }
      case "TORI_GENERAL": {
        L = Lraw;
        r = rRaw;
        if (L === null) tReqError = "General torispherical head: enter the inside crown radius L (mm).";
        else if (r === null) tReqError = "General torispherical head: enter the inside knuckle radius r (mm).";
        else if (L <= 0 || r <= 0) tReqError = "General torispherical head: L and r must be greater than zero.";
        else {
          if (L / r > 16.666) {
            warnings.push("Dish end: L / r exceeds 16.67 — outside the applicable range of Mandatory Appendix 1-4(d).");
          }
          M = (3 + Math.sqrt(L / r)) / 4;
        }
        break;
      }
      case "FLAT": {
        C = num(d.flatC);
        if (C === null) {
          tReqError = "Flat head: enter the design factor C (UG-34, attachment style) — it is not assumed.";
        } else if (C <= 0) {
          tReqError = "Flat head: the design factor C must be greater than zero.";
        }
        break;
      }
      case "CONICAL": {
        alphaDeg = num(d.apexAngle);
        if (alphaDeg === null) {
          tReqError = "Conical head: enter the half apex angle α in degrees — it is not assumed.";
        } else if (alphaDeg <= 0 || alphaDeg >= 90) {
          tReqError = "Conical head: the half apex angle α must be between 0° and 90°.";
        } else if (alphaDeg >= 30) {
          warnings.push("Dish end: half apex angle α ≥ 30° — UG-32(g) requires a special design for the transition junction beyond 30°.");
        }
        break;
      }
    }
  }

  // ── minimum required thickness — the DISH END's own formula ──
  let tReq: number | null = null;
  if (tReqError === null && D !== null && P !== null && S !== null && E !== null) {
    switch (head) {
      case "ELL_2_1": {
        const denom = 2 * S * E - 0.2 * P;
        if (denom <= 0) tReqError = `2 × S × E − 0.2 × P = ${denom.toFixed(2)} MPa — the formula is not applicable. Check the design data.`;
        else tReq = (P * D) / denom;
        break;
      }
      case "ELL_GENERAL": {
        if (K === null) break;
        const denom = 2 * S * E - 0.2 * P;
        if (denom <= 0) tReqError = `2 × S × E − 0.2 × P = ${denom.toFixed(2)} MPa — the formula is not applicable. Check the design data.`;
        else tReq = (K * P * D) / denom;
        break;
      }
      case "TORI_STANDARD": {
        const denom = S * E - 0.1 * P;
        if (denom <= 0) tReqError = `S × E − 0.1 × P = ${denom.toFixed(2)} MPa — the formula is not applicable. Check the design data.`;
        else tReq = (0.885 * P * D) / denom; // L = D (standard geometry)
        break;
      }
      case "TORI_GENERAL": {
        if (L === null || r === null || M === null) break;
        const denom = 2 * S * E - 0.2 * P;
        if (denom <= 0) tReqError = `2 × S × E − 0.2 × P = ${denom.toFixed(2)} MPa — the formula is not applicable. Check the design data.`;
        else tReq = (P * L * M) / denom;
        break;
      }
      case "HEMISPHERICAL": {
        const denom = 2 * S * E - 0.2 * P;
        if (denom <= 0) tReqError = `2 × S × E − 0.2 × P = ${denom.toFixed(2)} MPa — the formula is not applicable. Check the design data.`;
        else tReq = (P * (D / 2)) / denom; // L = D / 2
        break;
      }
      case "FLAT": {
        if (C === null) break;
        const inner = (C * P) / (S * E);
        if (inner <= 0) tReqError = "C × P / (S × E) must be greater than zero — check the design data.";
        else tReq = D * Math.sqrt(inner);
        break;
      }
      case "CONICAL": {
        if (alphaDeg === null) break;
        const cosA = Math.cos((alphaDeg * Math.PI) / 180);
        const denom = 2 * cosA * (S * E - 0.6 * P);
        if (S * E - 0.6 * P <= 0) tReqError = `S × E − 0.6 × P = ${(S * E - 0.6 * P).toFixed(2)} MPa — the formula is not applicable. Check the design data.`;
        else tReq = (P * D) / denom;
        break;
      }
    }
  }

  // ── corrosion rates (same automatic workflow as Shell) ──
  const lt = computeDishBlock(state.lt, "Dish End Long-Term Corrosion Rate");
  const st = computeDishBlock(state.st, "Dish End Short-Term Corrosion Rate");
  if (lt.warning) warnings.push(lt.warning);
  if (st.warning) warnings.push(st.warning);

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

  // ── remaining life against the DISH END's own required thickness ──
  const actual = num(state.actualThickness);
  let remainingLife: number | null = null;
  let halfLife: number | null = null;
  let atOrBelowRequired = false;
  let lifeError: string | null = null;
  if (actual === null && (tReq !== null || selectedRateValue !== null)) {
    warnings.push("Remaining Life Calculation: the current actual dish thickness is linked to the latest measurement — enter it in the Long-Term block.");
  }
  if (actual !== null && actual < 0) {
    lifeError = "The actual thickness cannot be negative.";
  } else if (actual !== null && selectedRateValue !== null && tReq !== null) {
    if (actual <= tReq) {
      atOrBelowRequired = true;
      remainingLife = 0;
      halfLife = 0;
      warnings.push(
        "RETIREMENT CONDITION: the actual dish end thickness is at or below the minimum required thickness — the remaining life is 0 years. The vessel must not continue in service without a formal fitness-for-service assessment.",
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
    nextDue = `${monthOverride}-01`;
    nextDueLabel = fmtRlaMonthYear(monthOverride);
    nextDueSource = "manual";
    nextDueBasis = `Manually approved month (${nextDueLabel})`;
  } else if (remainingLife !== null && !atOrBelowRequired && remainingLife > 0) {
    const blk = selectedRate === "LT" ? state.lt : state.st;
    const base = blk.currentDate;
    intervalAppliedYears = Math.min(halfLife as number, MAX_INSPECTION_INTERVAL_YEARS);
    nextDueBasis =
      `½ Remaining Life (max ${MAX_INSPECTION_INTERVAL_YEARS} years) from the current inspection date ` +
      `(${selectedRate === "LT" ? "Long-Term" : "Short-Term"} rate — the higher corrosion rate)`;
    if (base) {
      nextDue = addYearsIso(base, intervalAppliedYears);
      if (nextDue !== null) {
        nextDueLabel = fmtRlaMonthYear(nextDue);
        nextDueSource = "auto";
      } else {
        nextDue = null;
      }
    }
  }

  return {
    headType: head,
    headLabel: RLA_DISH_HEAD_TYPES_ALL.find((h) => h.value === head)?.label ?? head,
    headClause: RLA_DISH_HEAD_CLAUSE[head],
    headFormula: RLA_DISH_HEAD_FORMULA[head],
    D, P, S, E,
    designError,
    L, r, M, K, C, alphaDeg, overD2hRatio,
    tReqError,
    tReq,
    lt, st,
    selectedRate, selectedRateValue, selectedRateError,
    actual, remainingLife, halfLife, atOrBelowRequired, lifeError,
    intervalAppliedYears, nextDue, nextDueLabel, nextDueSource, nextDueBasis,
    warnings,
  };
}
