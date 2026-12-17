// ─── Tank RLA calculation engine ───
// Pure, shared (browser + PDF + Word) calculation model for the Tank –
// Remaining Life Assessment (Tank RLA) module. Built STRICTLY from the
// calculation relationships supplied by the client instruction:
//
//   · Minimum required shell thickness (API 653 form):
//       td = (4.9 × D × (H − 0.3) × G) / Sd + CA
//     with D = tank diameter (m), H = relevant shell height (m),
//     G = specific gravity, Sd = allowable stress (MPa), CA = corrosion
//     allowance (mm) → td in mm. The code-based floor
//       tmin = 2.5 mm
//     is applied as a CONFIGURABLE rule constant (TANK_RLA_TMIN_FLOOR) —
//     never an overwritable user field.
//   · Corrosion rate:  CR (LT) = (Initial Thickness − Actual Thickness) /
//     Time Between Years  → mm/year.
//   · Remaining life:  RLA = (Actual Thickness − Required Thickness) / CR
//     → years.
//   · Safe filling height per course:  H = (S × E × t) / (4.9 × D × G) + 0.3
//     → m measured from the bottom of the course; the allowable liquid
//     level FROM TANK BOTTOM = course bottom elevation + H. The overall
//     safe fill height is the minimum across courses; Pass/Fail compares
//     it against the design liquid level.
//
// ZERO / NEGATIVE corrosion rates are handled safely: a CR ≤ 0 yields
// `null` remaining life with an explanatory flag — Infinity, NaN and
// misleading values are NEVER produced. Roof corrosion rate / remaining
// life are NOT invented (the source does not provide valid previous
// same-location UT data for the roof): roof values and remarks are manual.
//
// NO sample values from any reference workbook are hardcoded — every input
// arrives through the TankRlaCalcInput structure, incomplete or
// inconsistent data produces validation messages, and nothing is silently
// assumed.
//
// UNITS: tank diameter and heights in metres (m), thicknesses in mm,
// allowable stress in MPa, specific gravity dimensionless. E = joint
// efficiency (dimensionless, default 1.0).

/** Code-based floor for the minimum required shell thickness (mm). The
 *  client instruction fixes the criterion at 2.5 mm; it is a CONFIGURABLE
 *  constant, not a user-editable field. */
export const TANK_RLA_TMIN_FLOOR = 2.5;

// ─── Shared numeric parsing / formatting helpers ───

/** Parse a possibly-empty user string into a number; null when blank or
 *  unparseable (never NaN propagates into a calculation). */
export function tnum(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Format a nullable number with a fixed precision; "" when absent. */
export function tfmt(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "";
  return n.toFixed(digits);
}

/** Percentage wall loss vs nominal thickness; null when inputs missing or
 *  nominal ≤ 0. Clamped at 0 from below (a thicker-than-nominal reading is
 *  reported as 0 % loss, not a negative percentage). */
export function wallLossPct(tNominalMm: number | null, tActualMm: number | null): number | null {
  if (tNominalMm === null || tActualMm === null || tNominalMm <= 0) return null;
  return Math.max(0, ((tNominalMm - tActualMm) / tNominalMm) * 100);
}

// ─── Shell course model ───

export interface TankRlaShellCourse {
  id: string;
  courseNo: number;
  /** Course height (m) — WHITE manual input. */
  heightM: string;
  /** Nominal thickness (mm) — WHITE manual input (or inherited from the
   *  tank technical data nominal thickness for that course). */
  nominalT: string;
  /** Corrosion allowance CA (mm) — WHITE manual input. */
  ca: string;
  /** Joint efficiency E (dimensionless) — WHITE manual input; blank = 1.0. */
  jointEff: string;
  /** Initial (previous-inspection) thickness (mm) — WHITE manual input. */
  tInitial: string;
  /** Previous inspection date (yyyy-mm-dd) — WHITE manual input. */
  prevDate: string;
  /** Current inspection date (yyyy-mm-dd) — WHITE manual input (falls back
   *  to the report's inspection date when blank). */
  currDate: string;
  /** UT readings for this course (mm each) — WHITE manual inputs. The
   *  minimum reading is the course's actual thickness. */
  utReadings: TankRlaUtReading[];
  /** Manual override of the actual thickness (mm). When set it wins over
   *  the UT minimum; when blank the UT minimum (or manual actual) is used. */
  tActualOverride: string;
}

export interface TankRlaUtReading {
  id: string;
  /** Free label, e.g. "0°", "3 o'clock", "Point A". */
  label: string;
  value: string; // mm — numeric-only enforced in the UI
}

/** Minimum of a course's valid UT readings; null when none are numeric. */
export function courseMinReading(course: TankRlaShellCourse): number | null {
  const vals = course.utReadings
    .map((r) => tnum(r.value))
    .filter((v): v is number => v !== null && v > 0);
  return vals.length ? Math.min(...vals) : null;
}

/** The course's ACTUAL thickness: the manual override wins, else the UT
 *  minimum, else null (yellow calculated field in the UI). */
export function courseActualT(course: TankRlaShellCourse): number | null {
  const ov = tnum(course.tActualOverride);
  if (ov !== null && ov > 0) return ov;
  return courseMinReading(course);
}

/** Years between two yyyy-mm-dd dates; null when either is missing/invalid
 *  or the interval is ≤ 0 (no corrosion-rate calculation is meaningful). */
export function yearsBetween(a: string, b: string): number | null {
  if (!a || !b) return null;
  const da = new Date(a);
  const db = new Date(b);
  if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return null;
  const days = (db.getTime() - da.getTime()) / 86400000;
  if (days <= 0) return null;
  return days / 365.25;
}

/** Elevation of a course's BOTTOM from the tank bottom (m) = the sum of the
 *  heights of all courses BELOW it. Derived (yellow) — never typed. */
export function courseBottomElevation(courseNo: number, courses: TankRlaShellCourse[]): number | null {
  let sum = 0;
  let seen = false;
  for (const c of courses) {
    if (c.courseNo === courseNo) { seen = true; break; }
    const h = tnum(c.heightM);
    if (h === null) return null; // an incomplete lower course blocks the sum
    sum += h;
  }
  return seen ? sum : null;
}

/** Height from tank bottom to the TOP of the given course (m) — the
 *  "relevant shell height" H for that course's required-thickness check. */
export function courseTopElevation(courseNo: number, courses: TankRlaShellCourse[]): number | null {
  let sum = 0;
  let seen = false;
  for (const c of courses) {
    const h = tnum(c.heightM);
    if (h === null) return null;
    sum += h;
    if (c.courseNo === courseNo) { seen = true; break; }
  }
  return seen ? sum : null;
}

export interface TankRlaShellDesign {
  /** Tank diameter (m) — WHITE manual input on the technical-data page;
   *  inherited here (yellow/linked) per the single-source rule. */
  diameterM: string;
  /** Specific gravity G — WHITE manual input. */
  specificGravity: string;
  /** Allowable stress Sd (MPa) — WHITE manual input. */
  allowableStress: string;
  /** Design liquid level from tank bottom (m) — WHITE manual input. */
  designLiquidLevelM: string;
  /** Corrosion allowance CA (mm) — WHITE manual input (design CA used in
   *  td; each course may override with its own CA). */
  corrosionAllowance: string;
}

/** Parse the shell design inputs; nulls for blanks. */
export function shellDesignOf(d: TankRlaShellDesign) {
  return {
    D: tnum(d.diameterM),
    G: tnum(d.specificGravity),
    Sd: tnum(d.allowableStress),
    designLevel: tnum(d.designLiquidLevelM),
    designCA: tnum(d.corrosionAllowance),
  };
}

export interface CourseCalcResult {
  courseNo: number;
  /** Course bottom / top elevations from tank bottom (m). */
  bottomElev: number | null;
  topElev: number | null;
  nominalT: number | null;
  actualT: number | null;
  tInitial: number | null;
  /** td = 4.9 × D × (H − 0.3) × G / Sd + CA (mm). */
  tRequiredFormula: number | null;
  /** max(td, 2.5 mm floor). */
  tRequired: number | null;
  /** % wall loss vs nominal. */
  lossPct: number | null;
  /** Corrosion rate (mm/year). */
  cr: number | null;
  crNote: string;
  /** Remaining life (years). */
  rla: number | null;
  rlaNote: string;
  /** Allowable liquid level from tank bottom via
   *  H_allow = (S × E × t) / (4.9 × D × G) + 0.3 (m, from course bottom). */
  courseAllowableH: number | null;
  /** The same level expressed from TANK BOTTOM (m). */
  allowableLevel: number | null;
  /** Whether this course governs the overall safe fill height. */
  governing: boolean;
}

export interface TankRlaShellResult {
  courses: CourseCalcResult[];
  /** Governing (minimum) allowable liquid level from tank bottom (m). */
  safeFillHeight: number | null;
  designLiquidLevel: number | null;
  /** "PASS" when safe fill ≥ design level, "FAIL" when below, null when
   *  the comparison cannot be made. */
  fillVerdict: "PASS" | "FAIL" | null;
  /** Shell-course design data echoed for the report tables. */
  design: {
    D: number | null; G: number | null; Sd: number | null; CA: number | null;
  };
  /** Validation messages for missing/ inconsistent inputs. */
  messages: string[];
}

/**
 * The full shell computation. Pure: no I/O, no sample defaults. Every
 * dependency flows from the inputs, so a change upstream (diameter, course
 * height, nominal thickness, UT readings, dates) recomputes everything
 * downstream on the next call.
 */
export function computeTankRlaShell(
  design: TankRlaShellDesign,
  courses: TankRlaShellCourse[],
  reportInspectionDate?: string,
): TankRlaShellResult {
  const { D, G, Sd, designLevel, designCA } = shellDesignOf(design);
  const messages: string[] = [];

  if (D === null || D <= 0) messages.push("Tank diameter (m) is required for the shell calculations.");
  if (G === null || G <= 0) messages.push("Specific gravity (G) is required for the shell calculations.");
  if (Sd === null || Sd <= 0) messages.push("Allowable stress Sd (MPa) is required for the shell calculations.");

  const results: CourseCalcResult[] = [];
  let governingIdx = -1;
  let bestLevel = Number.POSITIVE_INFINITY;

  for (const c of courses) {
    const bottomElev = courseBottomElevation(c.courseNo, courses);
    const topElev = courseTopElevation(c.courseNo, courses);
    const nominalT = tnum(c.nominalT);
    const tInitial = tnum(c.tInitial);
    const actualT = courseActualT(c);
    const ca = tnum(c.ca) ?? designCA;
    const E = tnum(c.jointEff) ?? 1.0;

    // ── Required thickness: td = 4.9 × D × (H − 0.3) × G / Sd + CA ──
    let tRequiredFormula: number | null = null;
    if (D !== null && D > 0 && G !== null && G > 0 && Sd !== null && Sd > 0 && topElev !== null) {
      const H = Math.max(0, topElev - 0.3); // H − 0.3 per the formula
      tRequiredFormula = (4.9 * D * H * G) / Sd + (ca ?? 0);
    } else if (topElev === null) {
      messages.push(`Course ${c.courseNo}: a course height is missing, so the elevation chain is incomplete.`);
    }

    // Code floor: tmin = 2.5 mm (configurable rule constant).
    const tRequired = tRequiredFormula !== null
      ? Math.max(tRequiredFormula, TANK_RLA_TMIN_FLOOR)
      : null;

    const lossPct = wallLossPct(nominalT, actualT);

    // ── Corrosion rate: CR = (tInitial − tActual) / years ──
    let cr: number | null = null;
    let crNote = "";
    const years = yearsBetween(c.prevDate, c.currDate || reportInspectionDate || "");
    if (tInitial !== null && actualT !== null && years !== null) {
      cr = (tInitial - actualT) / years;
      if (cr <= 0) {
        cr = null;
        crNote = "No measurable corrosion (current thickness ≥ initial).";
      }
    } else if (tInitial !== null && actualT !== null && years === null) {
      crNote = "Inspection dates missing or invalid — corrosion rate not calculated.";
    } else {
      crNote = "Initial and actual thickness with inspection dates are needed for the corrosion rate.";
    }

    // ── Remaining life: RLA = (tActual − tRequired) / CR ──
    let rla: number | null = null;
    let rlaNote = "";
    if (cr !== null && cr > 0 && actualT !== null && tRequired !== null) {
      rla = (actualT - tRequired) / cr;
      if (rla < 0) {
        // Below required thickness TODAY: report zero remaining life, not a
        // misleading negative number.
        rla = 0;
        rlaNote = "Thickness is at/below the required minimum — remaining life exhausted (0 years).";
      }
    } else if (crNote) {
      rlaNote = crNote;
    } else if (tRequired === null) {
      rlaNote = "Required thickness could not be calculated.";
    }

    // ── Safe filling height: H_allow = (S × E × t) / (4.9 × D × G) + 0.3 ──
    // t = the course's CURRENT actual thickness (the material that remains).
    let courseAllowableH: number | null = null;
    let allowableLevel: number | null = null;
    if (Sd !== null && Sd > 0 && D !== null && D > 0 && G !== null && G > 0 && actualT !== null && bottomElev !== null) {
      const denom = 4.9 * D * G;
      if (denom > 0) {
        courseAllowableH = (Sd * E * actualT) / denom + 0.3;
        allowableLevel = bottomElev + courseAllowableH;
        if (allowableLevel < bestLevel) {
          bestLevel = allowableLevel;
          governingIdx = c.courseNo;
        }
      }
    }

    results.push({
      courseNo: c.courseNo,
      bottomElev, topElev,
      nominalT, actualT, tInitial,
      tRequiredFormula, tRequired,
      lossPct,
      cr, crNote,
      rla, rlaNote,
      courseAllowableH, allowableLevel,
      governing: false,
    });
  }

  // Mark the governing course (the minimum allowable level).
  if (governingIdx > 0) {
    const g = results.find((r) => r.courseNo === governingIdx);
    if (g) g.governing = true;
  }

  const safeFillHeight = Number.isFinite(bestLevel) && results.some((r) => r.allowableLevel !== null)
    ? bestLevel
    : null;

  let fillVerdict: "PASS" | "FAIL" | null = null;
  if (safeFillHeight !== null && designLevel !== null) {
    fillVerdict = safeFillHeight >= designLevel ? "PASS" : "FAIL";
  } else if (designLevel === null) {
    messages.push("Design liquid level (m) is required for the safe-fill Pass/Fail verdict.");
  }

  return {
    courses: results,
    safeFillHeight,
    designLiquidLevel: designLevel,
    fillVerdict,
    design: { D, G, Sd, CA: designCA },
    messages,
  };
}

// ─── Roof model ───
// Per the client instruction: roof minimum-thickness info, UT readings,
// minimum measured thickness and % wall loss are kept; NO corrosion rate or
// remaining life is invented (no valid previous same-location UT data in
// the source). Values and remarks are entered manually.

export interface TankRlaRoofUtReading {
  id: string;
  label: string; // location / point reference
  value: string; // mm — numeric-only in the UI
}

export interface TankRlaRoofSection {
  nominalT: string;           // WHITE manual
  minRequiredT: string;       // WHITE manual (code-based; entered by the user)
  utReadings: TankRlaUtReading[];
  remarks: string;            // WHITE manual
}

export function roofMinMeasured(roof: TankRlaRoofSection): number | null {
  const vals = roof.utReadings
    .map((r) => tnum(r.value))
    .filter((v): v is number => v !== null && v > 0);
  return vals.length ? Math.min(...vals) : null;
}

// ─── Nozzle model ───
// Nozzle UT table: number, description, size, schedule, nominal thickness,
// UT readings at 12 / 3 / 6 / 9 o'clock, minimum measured thickness
// (calculated from the valid readings), % wall loss. Non-applicable entries
// ("N/A") are handled without producing incorrect calculations.

export interface TankRlaNozzle {
  id: string;
  nozzleNo: string;       // WHITE manual (text — nozzle tags are not always numeric)
  description: string;    // WHITE manual
  size: string;           // WHITE manual
  schedule: string;       // WHITE manual
  nominalT: string;       // WHITE manual (mm)
  clock: { c12: string; c3: string; c6: string; c9: string }; // WHITE manual (mm or "N/A")
}

/** Minimum measured thickness of a nozzle from its valid clock readings.
 *  "N/A" or blank readings are ignored; null when NO valid reading exists. */
export function nozzleMinT(n: TankRlaNozzle): number | null {
  const vals = [n.clock.c12, n.clock.c3, n.clock.c6, n.clock.c9]
    .map((v) => tnum(v))
    .filter((v): v is number => v !== null && v > 0);
  return vals.length ? Math.min(...vals) : null;
}

/** Whether a nozzle has any usable reading at all. */
export function nozzleHasReadings(n: TankRlaNozzle): boolean {
  return nozzleMinT(n) !== null;
}

// ─── Bottom plate / lining / shell-to-bottom region ───
// Manual assessment block (the source does not provide a formula for this
// region): minimum thickness readings and manual remarks.

export interface TankRlaBottomEntry {
  id: string;
  location: string;     // WHITE manual
  nominalT: string;     // WHITE manual (mm)
  actualT: string;      // WHITE manual (mm)
  remarks: string;      // WHITE manual
}

export function bottomLossPct(e: TankRlaBottomEntry): number | null {
  return wallLossPct(tnum(e.nominalT), tnum(e.actualT));
}
