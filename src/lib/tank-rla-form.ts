// ─── Tank RLA — form-state model (REBUILT to the client's detailed spec) ───
//
// THIRTEENTH main report module: "Tank – Remaining Life Assessment (Tank RLA)".
// Completely separate from Vessel RLA, Pipeline RLA and the other Tank
// inspection reports — own storage (TankRlaAssessment), own form, own PDF.
//
// This model follows the Vessel RLA conventions:
//   • Cover = Vessel RLA first-page design (fixed TQ Cert + TÜV INDIA logos,
//     centered company name + report title, two caption lines, main asset
//     photograph, footer). No asset-details table on the cover — asset
//     details live in the Tank Technical Data body section, exactly as
//     Vessel RLA keeps them in Equipment Technical Data.
//   • Four-step wizard (Cover → Technical & Nozzle Data → Drawings & UT →
//     Observation, Conclusions & Sign-off).
//   • Body sections in standard RLA document order: Technical Data → Nozzle
//     Data → Shell Drawings → UT Thickness Measurement (Shell) → Observation
//     & Summary → Conclusions & Recommendations → Sign-off.
//
// Section shapes (per the client's explicit spec — NOT generic label/value):
//   • Conclusions & Recommendations — 4-column table: Sl. No. (auto),
//     Component / Area, Inspection Observation (multiline), Recommendation
//     (multiline). Unlimited rows, add / edit / delete.
//   • Observation and Summary — multiple editable entries (add / edit /
//     delete, multiline), kept as a SEPARATE section from Conclusions.
//   • Tank Technical Data — a fixed set of NAMED, typed fields with
//     per-field validation (numeric-only where required) and units shown
//     SEPARATELY (never stored inside the numeric value).
//   • Tank Nozzle Data — 5-column table: Nozzle No. (N1–N4 / Custom),
//     Description (dropdown / Custom), Size (NPS dropdown rendered with ″
//     or Custom numeric), Schedule (size-dependent, from the verified
//     ASME B36.10M reference dataset, or Custom), Thickness (measured UT,
//     mm — kept SEPARATE from the nominal schedule thickness).
//
// The formState column is a JSON string (no Prisma migration). The normalizer
// maps legacy saved fields (label/value techRows + conclusionRows, single
// observationText, old 4-field nozzles) into the new shape so existing
// reports reopen cleanly — no DB record or uploaded file is ever deleted.

import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "./reviewed-by";
import {
  vutmHNpsOptions,
  vutmHSchedulesFor,
  vutmHWtFor,
  vutmHSize,
  vutmScheduleKey,
} from "./vessel-ut-reference";

export const TANK_RLA_REPORT_TYPE = "TANK_RLA" as const;
export type TankRlaReportType = typeof TANK_RLA_REPORT_TYPE;

export const TANK_RLA_REPORT_TITLE = "Tank – Remaining Life Assessment Report";

// ── Upload kinds (kept identical so the upload route is unchanged) ──
export const TANK_RLA_UPLOAD_KINDS = [
  "main",
  "sig-prepared",
  "sig-reviewed",
  "sig-approved",
  "drawing",
  "photo",
  "certificate",
] as const;
export type TankRlaUploadKind = (typeof TANK_RLA_UPLOAD_KINDS)[number];

// Sentinel stored in a dropdown field when the user picks "Custom".
export const TANK_RLA_CUSTOM = "__custom__" as const;

// ── Row primitives ──

function rid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

export interface TankRlaSignatory {
  name: string;
  designation: string;
  date: string;
  signaturePath: string | null;
}

/** Generic label/value row — retained for legacy "extra" technical-data rows
    that do not map to a named Tank Technical Data field. */
export interface TankRlaLabelValueRow {
  id: string;
  label: string;
  value: string;
}

export interface TankRlaDrawing {
  id: string;
  heading: string;
  caption: string;
  imagePath: string | null;
  enabled: boolean;
}

export interface TankRlaPhoto {
  id: string;
  path: string;
  caption: string;
  enabled: boolean;
}

// ── Conclusions & Recommendations — 4-column row ──
// Sl. No. is computed at render time (1, 2, 3 …) — never stored, so reordering
// or deleting a row never leaves a gap in the numbering.
export interface TankRlaConclusionRow {
  id: string;
  /** Component / Area — single line. */
  componentArea: string;
  /** Inspection Observation — multiline. */
  observation: string;
  /** Recommendation — multiline. */
  recommendation: string;
}

// ── Observation and Summary — multiple entries ──
export interface TankRlaObservationEntry {
  id: string;
  /** Multiline observation / summary text. */
  text: string;
}

// ── Tank Technical Data — named, typed fields ──
// Every numeric field stores the RAW numeric string only (digits + one
// decimal point). Units are chosen/displayed separately and are NOT part of
// the stored numeric value. Dropdown fields that allow Custom store either the
// chosen option or TANK_RLA_CUSTOM (with the free text in the matching
// *Custom field).
export interface TankRlaTechnicalData {
  assetNo: string;
  assetDescription: string;
  /** Capacity — numeric, KL shown separately. */
  capacity: string;
  fluidHandled: string;
  /** Material — dropdown option or TANK_RLA_CUSTOM. */
  material: string;
  materialCustom: string;
  /** Corrosion Allowance — numeric, mm. */
  corrosionAllowance: string;
  /** Joint Efficiency — numeric (e.g. 0.85, 1.00). */
  jointEfficiency: string;
  /** Design Pressure — numeric, unit chosen separately. */
  designPressure: string;
  designPressureUnit: string;
  /** Operating Pressure — numeric, unit chosen separately. */
  operatingPressure: string;
  operatingPressureUnit: string;
  /** Design Temperature — numeric, °C (fixed unit). */
  designTemperature: string;
  /** Operating Temperature — numeric, °C (fixed unit). */
  operatingTemperature: string;
  /** Shell Thickness — numeric, mm. */
  shellThickness: string;
  /** Roof Thickness — numeric, mm. */
  roofThickness: string;
  /** Bottom Plate Thickness — numeric, mm. */
  bottomPlateThickness: string;
  /** Internal Diameter — numeric, m (actual inside diameter). */
  internalDiameter: string;
  /** Nominal Tank Diameter — numeric, m (nominal design diameter; distinct
      from the measured Internal Diameter when the two differ). */
  nominalTankDiameter: string;
  /** Tank Height — numeric, m. */
  tankHeight: string;
  /** Asset Position — Vertical / Horizontal / Custom. */
  assetPosition: string;
  assetPositionCustom: string;
  /** Design Code — dropdown option or TANK_RLA_CUSTOM. */
  designCode: string;
  designCodeCustom: string;
  /** Specific Gravity — numeric. */
  specificGravity: string;

  // ── Additional essential tank design-data fields (no duplicates) ──
  /** Tank Type (geometry) — Vertical / Horizontal Cylindrical / Custom. */
  tankType: string;
  tankTypeCustom: string;
  /** Roof Type — Cone / Dome / Umbrella / Floating / Open Top / Custom. */
  roofType: string;
  roofTypeCustom: string;
  /** Foundation Type — Civil / RCC Ring Wall / RCC Pad / Pile / Custom. */
  foundationType: string;
  foundationTypeCustom: string;
  /** Design Liquid Level — numeric, m. */
  designLiquidLevel: string;
  /** Maximum Operating Liquid Level — numeric, m. */
  maxOperatingLiquidLevel: string;
  /** Total Tank Height — numeric, m (distinct from Tank Height when the
      client distinguishes design vs total; otherwise left blank). */
  totalTankHeight: string;
  /** Applicable Design Standard and Edition — free text (e.g. API 650, 13th Ed.). */
  applicableDesignStandard: string;
  /** Design Specific Gravity — numeric (the SG the tank was designed for). */
  designSpecificGravity: string;
}

// ── Tank Nozzle Data — 5-column row ──
export interface TankRlaNozzleRow {
  id: string;
  /** Nozzle No. — N1 / N2 / N3 / N4 / TANK_RLA_CUSTOM. */
  nozzleNo: string;
  /** Free identifier when nozzleNo === TANK_RLA_CUSTOM (N5, N6, N6A, N6B, N7, N14 …). */
  nozzleNoCustom: string;
  /** Description — dropdown option or TANK_RLA_CUSTOM. */
  description: string;
  descriptionCustom: string;
  /** Size — standard NPS label (from the verified dataset) or TANK_RLA_CUSTOM. */
  size: string;
  /** Numeric size string when size === TANK_RLA_CUSTOM (displays ″ automatically). */
  sizeCustom: string;
  /** Schedule — short label (STD / 40 / 80 …) valid for the selected size,
      or TANK_RLA_CUSTOM. Size-dependent via the verified ASME B36.10M data. */
  schedule: string;
  /** Free schedule/spec when schedule === TANK_RLA_CUSTOM. */
  scheduleCustom: string;
  /** Measured UT thickness — numeric, mm. KEPT SEPARATE from the nominal
      schedule thickness; never auto-populated when a schedule is chosen. */
  thickness: string;
}

// ── Option catalogues ──

export const TANK_RLA_NOZZLE_NUMBERS: readonly string[] = ["N1", "N2", "N3", "N4", TANK_RLA_CUSTOM];

export const TANK_RLA_NOZZLE_DESCRIPTIONS: readonly string[] = [
  "Inlet",
  "Outlet",
  "Drain",
  "Vent",
  "Overflow",
  "Manhole",
  "Recirculation",
  "Spare",
  "Level Transmitter",
  "Pump Connection",
  TANK_RLA_CUSTOM,
];

export const TANK_RLA_MATERIAL_OPTIONS: readonly string[] = [
  "Carbon Steel (IS 2062)",
  "Carbon Steel (SA 516 Gr 70)",
  "Carbon Steel (SA 285 Gr C)",
  "Stainless Steel (SS 304)",
  "Stainless Steel (SS 304L)",
  "Stainless Steel (SS 316)",
  "Stainless Steel (SS 316L)",
  TANK_RLA_CUSTOM,
];

export const TANK_RLA_ASSET_POSITION_OPTIONS: readonly string[] = [
  "Vertical",
  "Horizontal",
  TANK_RLA_CUSTOM,
];

export const TANK_RLA_DESIGN_CODE_OPTIONS: readonly string[] = [
  "API 650",
  "API 653",
  "API 620",
  "IS 803",
  "BS 2654",
  TANK_RLA_CUSTOM,
];

export const TANK_RLA_TANK_TYPE_OPTIONS: readonly string[] = [
  "Vertical Cylindrical",
  "Horizontal Cylindrical",
  TANK_RLA_CUSTOM,
];

export const TANK_RLA_ROOF_TYPE_OPTIONS: readonly string[] = [
  "Fixed Cone Roof",
  "Fixed Dome Roof",
  "Umbrella Roof",
  "External Floating Roof",
  "Internal Floating Roof",
  "Open Top",
  TANK_RLA_CUSTOM,
];

export const TANK_RLA_FOUNDATION_TYPE_OPTIONS: readonly string[] = [
  "Civil (Earth)",
  "RCC Ring Wall",
  "RCC Pad",
  "Pile",
  TANK_RLA_CUSTOM,
];

export const TANK_RLA_PRESSURE_UNITS: readonly string[] = ["bar", "kg/cm²", "MPa"];

// ── Nozzle size / schedule helpers (delegated to the verified dataset) ──
// Tanks use carbon-steel piping → the horizontal (ASME B36.10M) chart. Only
// chart-valued NPS+schedule combinations are offered, so no thickness is ever
// invented and no invalid combination is selectable.

/** Standard NPS labels offered in the Size dropdown (from the verified chart). */
export function tankRlaNozzleSizeOptions(): string[] {
  return vutmHNpsOptions();
}

/** Schedules AVAILABLE for a standard NPS (only chart-valued combos). */
export function tankRlaNozzleSchedulesFor(nps: string): string[] {
  return vutmHSchedulesFor(nps);
}

/** Nominal schedule wall thickness (mm) for a standard NPS + schedule, or null.
    Used as a READ-ONLY hint — never written into the measured thickness. */
export function tankRlaNozzleNominalThickness(nps: string, schedule: string): string | null {
  return vutmHWtFor(nps, schedule);
}

/** True when the stored schedule is valid for the stored standard NPS. */
export function tankRlaNozzleScheduleIsValid(nps: string, schedule: string): boolean {
  if (!nps || nps === TANK_RLA_CUSTOM || !schedule || schedule === TANK_RLA_CUSTOM) return true;
  const size = vutmHSize(nps);
  if (!size) return false;
  return size.schedules[vutmScheduleKey(schedule)] !== undefined;
}

// ── UT Thickness Measurement – Shell ──
// One shell section (Shell-1, Shell-2, …) carries an independent measurement
// table: eight scanning-location columns (Loc-1 … Loc-8) plus a Minimum
// Thickness and % Wall Loss summary. Rows are addable/removable.
export const TANK_RLA_UT_LOCATIONS = 8;

export interface TankRlaUtReadingRow {
  id: string;
  rowLabel: string;
  /** Exactly TANK_RLA_UT_LOCATIONS values (Loc-1 … Loc-8). */
  readings: string[];
  /** Minimum thickness summary (editable — never auto-invented). */
  minT: string;
  /** % wall loss summary (editable — never auto-invented). */
  wallLossPct: string;
}

export interface TankRlaUtShell {
  id: string;
  /** "Shell-1", "Shell-2", … */
  label: string;
  assetNo: string;
  /** Material of Construction. */
  moc: string;
  nominalThickness: string;
  rows: TankRlaUtReadingRow[];
  /** Per-location (Loc-1 … Loc-8) Minimum Thickness summary (mm), editable.
   *  Empty ⇒ auto-calculated from the column's readings at render time. */
  locationMinT: string[];
  /** Per-location (Loc-1 … Loc-8) % Wall Loss summary, editable.
   *  Empty ⇒ auto-calculated from nominal + the column's minimum reading. */
  locationWallLoss: string[];
  /** Per-location flags: true when the operator typed the value manually
   *  (never overwritten by auto-calc without explicit reset). */
  locationMinTManual: boolean[];
  locationWallLossManual: boolean[];
}

/** Build a length-TANK_RLA_UT_LOCATIONS array filled with a default. */
export function utLocationArray<T>(fill: T): T[] {
  return Array.from({ length: TANK_RLA_UT_LOCATIONS }, () => fill);
}

/** Auto-computed Minimum Thickness for one location column: the smallest
 *  numeric reading in that column. Non-numeric / blank readings are skipped
 *  (never treated as zero). Returns "" when the column has no readings. */
export function computeLocationMinT(shell: TankRlaUtShell, locIdx: number): string {
  let min = Number.NaN;
  for (const row of shell.rows) {
    const v = Number(String(row.readings[locIdx] ?? "").trim());
    if (Number.isFinite(v)) min = Number.isNaN(min) ? v : Math.min(min, v);
  }
  return Number.isNaN(min) ? "" : roundTo(min, 2);
}

/** Auto-computed % Wall Loss for one location column:
 *  (nominal − minReading) / nominal × 100. Returns "" when nominal is not a
 *  positive number or the column has no numeric readings. */
export function computeLocationWallLoss(shell: TankRlaUtShell, locIdx: number): string {
  const nominal = Number(String(shell.nominalThickness ?? "").trim());
  if (!(nominal > 0)) return "";
  const minStr = computeLocationMinT(shell, locIdx);
  const min = Number(minStr);
  if (!Number.isFinite(min)) return "";
  const loss = ((nominal - min) / nominal) * 100;
  return roundTo(Math.max(0, loss), 2);
}

/** Resolve the value to display for a location's Min t: the manually-entered
 *  value when present, otherwise the auto-computed one. */
export function resolveLocationMinT(shell: TankRlaUtShell, locIdx: number): string {
  const manual = String(shell.locationMinT?.[locIdx] ?? "").trim();
  return manual !== "" ? manual : computeLocationMinT(shell, locIdx);
}

/** Resolve the value to display for a location's % Wall Loss. */
export function resolveLocationWallLoss(shell: TankRlaUtShell, locIdx: number): string {
  const manual = String(shell.locationWallLoss?.[locIdx] ?? "").trim();
  return manual !== "" ? manual : computeLocationWallLoss(shell, locIdx);
}

/** Whether a location's Min t is auto-calculated (not manually entered). */
export function isLocationMinAuto(shell: TankRlaUtShell, locIdx: number): boolean {
  return String(shell.locationMinT?.[locIdx] ?? "").trim() === "";
}
export function isLocationWallLossAuto(shell: TankRlaUtShell, locIdx: number): boolean {
  return String(shell.locationWallLoss?.[locIdx] ?? "").trim() === "";
}

/** Round a number to `dp` decimals and return a trimmed string (no trailing
 *  zeros, no exponential). */
export function roundTo(n: number, dp: number): string {
  const f = Math.pow(10, dp);
  const r = Math.round(n * f) / f;
  return String(r);
}

// ── Form state ──

export interface TankRlaFormState {
  // ── Cover (Vessel RLA first-page design) ──
  reportDate: string;
  /** Caption line 1 — Equipment Name (printed above the main image). */
  frontCaption1: string;
  /** Caption line 2 — equipment description / title. */
  frontCaption2: string;
  mainImagePath: string | null;

  // ── Sign-off — Prepared / Reviewed / Approved (sig upload + date) ──
  signPrepared: TankRlaSignatory;
  signReviewed: TankRlaSignatory;
  signApproved: TankRlaSignatory;

  // ── Tank Technical Data (named, typed fields) ──
  tech: TankRlaTechnicalData;
  /** Legacy / extra label-value rows that did not map to a named field. */
  techExtra: TankRlaLabelValueRow[];

  // ── Tank Nozzle Data ──
  nozzleRows: TankRlaNozzleRow[];

  // ── Tank Drawing – Shell (unlimited; one drawing per PDF page) ──
  shellDrawings: TankRlaDrawing[];

  // ── UT Thickness Measurement – Shell (unlimited shell sections) ──
  utShells: TankRlaUtShell[];

  // ── Observation and Summary (multiple entries) ──
  observations: TankRlaObservationEntry[];

  // ── Conclusions & Recommendations (4-column rows) ──
  conclusions: TankRlaConclusionRow[];

  // ── Photographs (carried through from legacy data; not a primary section) ──
  photos: TankRlaPhoto[];
}

// ── Default helpers (new reports start EMPTY — no sample values) ──

function emptySignatory(): TankRlaSignatory {
  return { name: "", designation: "", date: "", signaturePath: null };
}

export function defaultLabelValueRow(): TankRlaLabelValueRow {
  return { id: rid("lv"), label: "", value: "" };
}

export function defaultConclusionRow(): TankRlaConclusionRow {
  return { id: rid("cn"), componentArea: "", observation: "", recommendation: "" };
}

export function defaultObservationEntry(): TankRlaObservationEntry {
  return { id: rid("ob"), text: "" };
}

export function defaultTankRlaTechnicalData(): TankRlaTechnicalData {
  return {
    assetNo: "",
    assetDescription: "",
    capacity: "",
    fluidHandled: "",
    material: "",
    materialCustom: "",
    corrosionAllowance: "",
    jointEfficiency: "",
    designPressure: "",
    designPressureUnit: "bar",
    operatingPressure: "",
    operatingPressureUnit: "bar",
    designTemperature: "",
    operatingTemperature: "",
    shellThickness: "",
    roofThickness: "",
    bottomPlateThickness: "",
    internalDiameter: "",
    nominalTankDiameter: "",
    tankHeight: "",
    assetPosition: "",
    assetPositionCustom: "",
    designCode: "",
    designCodeCustom: "",
    specificGravity: "",
    tankType: "",
    tankTypeCustom: "",
    roofType: "",
    roofTypeCustom: "",
    foundationType: "",
    foundationTypeCustom: "",
    designLiquidLevel: "",
    maxOperatingLiquidLevel: "",
    totalTankHeight: "",
    applicableDesignStandard: "",
    designSpecificGravity: "",
  };
}

export function defaultNozzleRow(): TankRlaNozzleRow {
  return {
    id: rid("nz"),
    nozzleNo: "",
    nozzleNoCustom: "",
    description: "",
    descriptionCustom: "",
    size: "",
    sizeCustom: "",
    schedule: "",
    scheduleCustom: "",
    thickness: "",
  };
}

export function defaultShellDrawing(n: number): TankRlaDrawing {
  return {
    id: rid("sd"),
    heading: `Tank Drawing – Shell ${n}`,
    caption: "",
    imagePath: null,
    enabled: true,
  };
}

export function defaultUtReadingRow(): TankRlaUtReadingRow {
  return {
    id: rid("ur"),
    rowLabel: "",
    readings: Array.from({ length: TANK_RLA_UT_LOCATIONS }, () => ""),
    minT: "",
    wallLossPct: "",
  };
}

export function defaultUtShell(n: number): TankRlaUtShell {
  return {
    id: rid("us"),
    label: `Shell-${n}`,
    assetNo: "",
    moc: "",
    nominalThickness: "",
    rows: [defaultUtReadingRow()],
    locationMinT: utLocationArray(""),
    locationWallLoss: utLocationArray(""),
    locationMinTManual: utLocationArray(false),
    locationWallLossManual: utLocationArray(false),
  };
}

export function defaultTankRlaFormState(): TankRlaFormState {
  return {
    reportDate: new Date().toISOString().slice(0, 10),
    frontCaption1: "",
    frontCaption2: "",
    mainImagePath: null,
    signPrepared: emptySignatory(),
    signReviewed: {
      name: REVIEWED_BY_NAME,
      designation: REVIEWED_BY_DESIGNATION,
      date: "",
      signaturePath: null,
    },
    signApproved: emptySignatory(),
    tech: defaultTankRlaTechnicalData(),
    techExtra: [],
    nozzleRows: [],
    shellDrawings: [],
    utShells: [],
    observations: [],
    conclusions: [],
    photos: [],
  };
}

// ── Four-step wizard (matches the Vessel RLA workflow shape) ──

export function tankRlaWizardPages(): Array<{ num: number; label: string }> {
  return [
    { num: 1, label: "Cover / First Page" },
    { num: 2, label: "Technical Data & Nozzle Data" },
    { num: 3, label: "Shell Drawings & UT Measurement" },
    { num: 4, label: "Observation, Conclusions & Sign-off" },
  ];
}

// ── Section plan — drives the auto TOC + body render order (Vessel RLA flow) ──

export interface TankRlaSectionPlanEntry {
  num: string;
  title: string;
  level: 0 | 1 | 2;
  key: string;
}

/** True when the Tank Technical Data has at least one filled named field. */
export function tankRlaTechHasData(t: TankRlaTechnicalData): boolean {
  return Object.values(t).some((v) => String(v ?? "").trim() !== "");
}

export function buildTankRlaSectionPlan(state: TankRlaFormState): TankRlaSectionPlanEntry[] {
  const plan: TankRlaSectionPlanEntry[] = [];
  let n = 1;
  const push = (key: string, title: string, level: 0 | 1 | 2 = 0): void => {
    plan.push({ num: String(n++), title, level, key });
  };
  if (tankRlaTechHasData(state.tech) || state.techExtra.some((r) => r.label.trim() || r.value.trim()))
    push("tech", "Tank Technical Data");
  if (state.nozzleRows.length) push("nozzle", "Tank Nozzle Data");
  if (state.shellDrawings.some((d) => d.enabled && d.imagePath)) push("drawing", "Tank Drawing – Shell");
  if (state.utShells.length) push("ut", "UT Thickness Measurement – Shell");
  if (state.observations.some((o) => o.text.trim())) push("obs", "Observation and Summary");
  if (state.conclusions.length) push("conc", "Conclusions and Recommendations");
  return plan;
}

// ── Normalizer — maps legacy saved data into the new shape ──

/** Accept only stored Tank-RLA image paths (absolute or workspace-relative). */
function safeImagePath(v: unknown): string | null {
  const s = String(v ?? "");
  if (s.length < 512 && (s.includes("/storage/tank-rla/") || s.startsWith("storage/tank-rla/"))) return s;
  return null;
}

function normSign(v: unknown): TankRlaSignatory {
  const o = (v ?? {}) as Record<string, unknown>;
  return {
    name: String(o.name ?? "").slice(0, 120),
    designation: String(o.designation ?? "").slice(0, 120),
    date: String(o.date ?? "").slice(0, 40),
    signaturePath: safeImagePath(o.signaturePath),
  };
}

function normLabelValueRows(v: unknown): TankRlaLabelValueRow[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 60).map((r) => {
    const o = (r ?? {}) as Record<string, unknown>;
    return {
      id: String(o.id ?? "") || rid("lv"),
      label: String(o.label ?? "").slice(0, 160),
      value: String(o.value ?? "").slice(0, 400),
    };
  });
}

function normConclusionRows(v: unknown): TankRlaConclusionRow[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 80).map((r) => {
    const o = (r ?? {}) as Record<string, unknown>;
    // Legacy conclusionRows were { label, value } — map label→componentArea,
    // value→recommendation so no entered text is lost.
    return {
      id: String(o.id ?? "") || rid("cn"),
      componentArea: String(o.componentArea ?? o.label ?? o.heading ?? "").slice(0, 200),
      observation: String(o.observation ?? "").slice(0, 4000),
      recommendation: String(o.recommendation ?? o.value ?? "").slice(0, 4000),
    };
  });
}

function normObservations(v: unknown): TankRlaObservationEntry[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 80).map((r) => {
    const o = (r ?? {}) as Record<string, unknown>;
    return {
      id: String(o.id ?? "") || rid("ob"),
      text: String(o.text ?? "").slice(0, 8000),
    };
  });
}

// Map a legacy label/value technical-data row onto a named field of the new
// TankRlaTechnicalData. Returns the field key assigned, or null when the label
// does not match any named field (the row is then kept in techExtra).
function mapLegacyTechLabel(label: string): keyof TankRlaTechnicalData | null {
  const l = label.trim().toLowerCase();
  if (!l) return null;
  const has = (needle: string): boolean => l.includes(needle);
  if (has("asset description") || l === "description") return "assetDescription";
  if (has("asset no") || l === "asset" || has("tag")) return "assetNo";
  if (has("capacity")) return "capacity";
  if (has("fluid")) return "fluidHandled";
  if (has("material") || has("moc")) return "material";
  if (has("corrosion allowance") || l === "ca") return "corrosionAllowance";
  if (has("joint efficiency") || l === "efficiency") return "jointEfficiency";
  if (has("design pressure")) return "designPressure";
  if (has("operating pressure") || has("working pressure")) return "operatingPressure";
  if (has("design temp")) return "designTemperature";
  if (has("operating temp") || has("working temp")) return "operatingTemperature";
  if (has("shell thickness") || l === "shell t") return "shellThickness";
  if (has("roof thickness") || l === "roof t") return "roofThickness";
  if (has("bottom")) return "bottomPlateThickness";
  if (has("nominal tank diameter") || has("nominal diameter")) return "nominalTankDiameter";
  if (has("internal diameter") || has("inside diameter") || l === "diameter") return "internalDiameter";
  if (has("tank height") || (has("height") && !has("liquid"))) return "tankHeight";
  if (has("total tank height") || has("total height")) return "totalTankHeight";
  if (has("asset position") || l === "position") return "assetPosition";
  if (has("design code") || l === "code") return "designCode";
  if (has("design specific gravity")) return "designSpecificGravity";
  if (has("specific gravity") || has("gravity")) return "specificGravity";
  if (has("tank type")) return "tankType";
  if (has("roof type")) return "roofType";
  if (has("foundation")) return "foundationType";
  if (has("design liquid level")) return "designLiquidLevel";
  if (has("maximum operating liquid") || has("max operating liquid") || has("max liquid level"))
    return "maxOperatingLiquidLevel";
  if (has("applicable design standard") || has("design standard") || has("standard")) return "applicableDesignStandard";
  return null;
}

function normTechnicalData(input: unknown, legacyTechRows: TankRlaLabelValueRow[]): {
  tech: TankRlaTechnicalData;
  extra: TankRlaLabelValueRow[];
} {
  const base = defaultTankRlaTechnicalData();
  const o = (input ?? {}) as Record<string, unknown>;

  // Copy every named field that the saved JSON already carries (new-shape reports).
  for (const key of Object.keys(base) as Array<keyof TankRlaTechnicalData>) {
    const raw = o[key];
    if (raw !== undefined && raw !== null) {
      const s = String(raw).slice(0, 200);
      // Keep option-list fields within their catalogue when possible; otherwise
      // preserve the stored value verbatim (a future catalogue change must not
      // silently wipe saved data).
      (base as Record<keyof TankRlaTechnicalData, string>)[key] = s;
    }
  }

  // Pressure-unit fields default sensibly when blank.
  if (!base.designPressureUnit) base.designPressureUnit = "bar";
  if (!base.operatingPressureUnit) base.operatingPressureUnit = "bar";

  // Migrate legacy label/value rows: assign matching labels to named fields
  // (only when the named field is still blank — never overwrite), and keep
  // unmatched rows in techExtra so nothing is lost.
  const extra: TankRlaLabelValueRow[] = [];
  for (const row of legacyTechRows) {
    if (!row.label.trim() && !row.value.trim()) continue;
    const key = mapLegacyTechLabel(row.label);
    if (key && !(base as Record<keyof TankRlaTechnicalData, string>)[key]) {
      // For dropdown fields that received a free-text value, store as Custom.
      const isCustomField = key.endsWith("Custom");
      if (isCustomField) {
        (base as Record<keyof TankRlaTechnicalData, string>)[key] = row.value.slice(0, 200);
      } else if (
        key === "material" || key === "assetPosition" || key === "designCode" ||
        key === "tankType" || key === "roofType" || key === "foundationType"
      ) {
        // Dropdown field with a non-catalogue value → Custom + carry the text.
        (base as Record<keyof TankRlaTechnicalData, string>)[key] = TANK_RLA_CUSTOM;
        (base as Record<keyof TankRlaTechnicalData, string>)[`${key}Custom` as keyof TankRlaTechnicalData] = row.value.slice(0, 200);
      } else {
        (base as Record<keyof TankRlaTechnicalData, string>)[key] = row.value.slice(0, 200);
      }
    } else {
      extra.push({ id: row.id || rid("lv"), label: row.label.slice(0, 160), value: row.value.slice(0, 400) });
    }
  }
  return { tech: base, extra };
}

// Normalize a legacy nozzle SIZE so it matches the standard NPS dropdown.
// Legacy reports stored sizes with a trailing inch mark ("6\"", "1 1/4\"") —
// strip it so the value matches the chart's bare NPS label ("6", "1 1/4").
function normNozzleSize(s: string): string {
  const raw = String(s ?? "").trim();
  if (!raw) return "";
  if (raw === TANK_RLA_CUSTOM) return raw;
  return raw.replace(/["\u2033\u02dd\uff02\s]+$/u, "");
}

// Normalize a legacy nozzle SCHEDULE to the short label the dropdown uses.
// Legacy reports stored "Sch 40" / "SCH 40" / "Sch STD" — collapse to "40" /
// "STD" so the value matches the size-dependent schedule options. "XXS" and
// already-short labels pass through unchanged.
function normNozzleSchedule(s: string): string {
  const raw = String(s ?? "").trim();
  if (!raw || raw === TANK_RLA_CUSTOM) return raw;
  const m = raw.match(/^sch\.?\s*(.+)$/i);
  if (m) return m[1].trim().toUpperCase();
  return raw.toUpperCase();
}

function normNozzleRows(v: unknown): TankRlaNozzleRow[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 80).map((r) => {
    const o = (r ?? {}) as Record<string, unknown>;
    // Legacy nozzles carried { nozzleNo, description, size, schedule } (no
    // thickness, no custom fields). Size/schedule are normalized to the new
    // short-label form so they reopen with valid dropdown selections; the
    // thickness column stays blank until the user enters a measured value.
    return {
      id: String(o.id ?? "") || rid("nz"),
      nozzleNo: String(o.nozzleNo ?? o.number ?? "").slice(0, 40),
      nozzleNoCustom: String(o.nozzleNoCustom ?? "").slice(0, 40),
      description: String(o.description ?? "").slice(0, 160),
      descriptionCustom: String(o.descriptionCustom ?? "").slice(0, 160),
      size: normNozzleSize(String(o.size ?? "")),
      sizeCustom: String(o.sizeCustom ?? "").slice(0, 40),
      schedule: normNozzleSchedule(String(o.schedule ?? "")),
      scheduleCustom: String(o.scheduleCustom ?? "").slice(0, 80),
      thickness: String(o.thickness ?? "").slice(0, 40),
    };
  });
}

function normDrawings(v: unknown): TankRlaDrawing[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 40).map((r, i) => {
    const o = (r ?? {}) as Record<string, unknown>;
    return {
      id: String(o.id ?? "") || rid("sd"),
      heading: String(o.heading ?? "").slice(0, 160) || `Tank Drawing – Shell ${i + 1}`,
      caption: String(o.caption ?? "").slice(0, 400),
      imagePath: safeImagePath(o.imagePath),
      enabled: o.enabled !== false,
    };
  });
}

function normUtReadingRow(v: unknown): TankRlaUtReadingRow {
  const o = (v ?? {}) as Record<string, unknown>;
  let readings: string[];
  if (Array.isArray(o.readings)) {
    readings = o.readings.slice(0, TANK_RLA_UT_LOCATIONS).map((x) => String(x ?? "").slice(0, 40));
  } else {
    readings = Array.from({ length: TANK_RLA_UT_LOCATIONS }, (_, i) =>
      String((o as Record<string, unknown>)[`loc${i + 1}`] ?? "").slice(0, 40),
    );
  }
  while (readings.length < TANK_RLA_UT_LOCATIONS) readings.push("");
  return {
    id: String(o.id ?? "") || rid("ur"),
    rowLabel: String(o.rowLabel ?? o.label ?? "").slice(0, 80),
    readings,
    minT: String(o.minT ?? "").slice(0, 40),
    wallLossPct: String(o.wallLossPct ?? "").slice(0, 40),
  };
}

function normUtShells(v: unknown): TankRlaUtShell[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 40).map((r, i) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const rows = Array.isArray(o.rows) ? o.rows.slice(0, 60).map(normUtReadingRow) : [defaultUtReadingRow()];
    const locMin = Array.isArray(o.locationMinT) ? o.locationMinT.slice(0, TANK_RLA_UT_LOCATIONS) : [];
    const locLoss = Array.isArray(o.locationWallLoss) ? o.locationWallLoss.slice(0, TANK_RLA_UT_LOCATIONS) : [];
    const minManual = Array.isArray(o.locationMinTManual) ? o.locationMinTManual.slice(0, TANK_RLA_UT_LOCATIONS) : [];
    const lossManual = Array.isArray(o.locationWallLossManual) ? o.locationWallLossManual.slice(0, TANK_RLA_UT_LOCATIONS) : [];
    const padStr = (arr: unknown[]) => utLocationArray("").map((_, idx) => String(arr[idx] ?? ""));
    const padBool = (arr: unknown[]) => utLocationArray(false).map((_, idx) => arr[idx] === true);
    return {
      id: String(o.id ?? "") || rid("us"),
      label: String(o.label ?? "").slice(0, 80) || `Shell-${i + 1}`,
      assetNo: String(o.assetNo ?? "").slice(0, 80),
      moc: String(o.moc ?? "").slice(0, 80),
      nominalThickness: String(o.nominalThickness ?? "").slice(0, 40),
      rows: rows.length ? rows : [defaultUtReadingRow()],
      locationMinT: padStr(locMin),
      locationWallLoss: padStr(locLoss),
      locationMinTManual: padBool(minManual),
      locationWallLossManual: padBool(lossManual),
    };
  });
}

function normPhotos(v: unknown): TankRlaPhoto[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 40).map((r) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const p = safeImagePath(o.path);
    if (!p) return null;
    return {
      id: String(o.id ?? "") || rid("ph"),
      path: p,
      caption: String(o.caption ?? "").slice(0, 400),
      enabled: o.enabled !== false,
    };
  }).filter((x): x is TankRlaPhoto => x !== null);
}

export function normalizeTankRlaFormState(input: unknown): TankRlaFormState {
  const s = (input ?? {}) as Record<string, unknown>;

  // Legacy cover asset fields → Tank Technical Data named fields (best-effort,
  // only when the target field is still blank).
  const legacyTechRows: TankRlaLabelValueRow[] = [];
  const legacyAsset: Array<[string, unknown]> = [
    ["Asset Name / Tag", s.assetName],
    ["Asset No.", s.assetIdNo],
    ["Plant / Division", s.plantDivision],
    ["Serial No.", s.serialNo],
    ["Location", s.tankLocation],
    ["Capacity", s.tankCapacity],
    ["Tank Type", s.tankType],
  ];
  for (const [label, val] of legacyAsset) {
    const v = String(val ?? "").trim();
    if (v) legacyTechRows.push({ id: rid("lv"), label, value: v.slice(0, 400) });
  }
  // Existing label/value techRows (legacy) are appended after the cover migration.
  const combinedTechRows = [...legacyTechRows, ...normLabelValueRows(s.techRows)];

  const { tech, extra } = normTechnicalData(s.tech, combinedTechRows);

  // Legacy single observationText / conclusionsText / certificationText →
  // Observation entries (one entry per non-blank source).
  const observations: TankRlaObservationEntry[] = [];
  if (Array.isArray(s.observations)) {
    normObservations(s.observations).forEach((o) => observations.push(o));
  } else {
    for (const src of [s.observationText, s.conclusionsText, s.certificationText]) {
      const t = String(src ?? "").trim();
      if (t) observations.push({ id: rid("ob"), text: t.slice(0, 8000) });
    }
  }

  // Legacy conclusionsText, if present and no conclusion rows, seeds one row.
  const conclusions = normConclusionRows(s.conclusions);
  if (!conclusions.length) {
    const t = String(s.conclusionText ?? s.conclusionsText ?? "").trim();
    if (t) conclusions.push({ id: rid("cn"), componentArea: "Conclusion", observation: "", recommendation: t.slice(0, 4000) });
  }

  return {
    reportDate: String(s.reportDate ?? new Date().toISOString().slice(0, 10)).slice(0, 40),
    frontCaption1: String(s.frontCaption1 ?? "").slice(0, 400),
    frontCaption2: String(s.frontCaption2 ?? "").slice(0, 400),
    mainImagePath: safeImagePath(s.mainImagePath),
    signPrepared: normSign(s.signPrepared),
    signReviewed: normSign(s.signReviewed),
    signApproved: normSign(s.signApproved),
    tech,
    techExtra: extra,
    nozzleRows: normNozzleRows(s.nozzles ?? s.nozzleRows),
    shellDrawings: normDrawings(s.shellDrawings ?? s.drawings),
    utShells: normUtShells(s.utShells),
    observations,
    conclusions,
    photos: normPhotos(s.photos),
  };
}

// Re-export the report title helper used by the PDF metadata + Word export.
export function tankRlaReportTitle(): string {
  return TANK_RLA_REPORT_TITLE;
}
