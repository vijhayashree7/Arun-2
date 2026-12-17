// ─── UT (GOV) — form-state model ───
//
// TENTH main report category (alongside Piping / Vessel / Tank / Metro /
// VBT / ECT / RFET / Hardness). Fully independent storage: the UtGovReport
// table holds only the report identity + workflow columns; ALL report
// content lives in the `formState` JSON column (plain strings/numbers
// inside, never executable content) — the same storage model VbtInspection /
// EctInspection / HardnessInspection use. No other module's code, data or
// layout is touched.
//
// EXACTLY TWO report types share this model (they never merge — separate
// workflows, separate section sets):
//   • VESSEL_UT — Vessel UT  (10 sections, vessel technical data with
//                 repeatable nozzle details, vessel drawing)
//   • PIPING_UT — Piping UT  (10 sections, pipeline technical data with a
//                 repeatable pipe-details table, pipeline isometric drawing)
//
// Structure follows the client's UT (GOV) reference reports, beginning at
// SECTION 1 after the application-standard front page and the Table of
// Contents (the same first-page design every ArunTech report uses — the
// reference documents' external covers are NOT reproduced).
//
//   1. Results and Conclusions                      (rich text)
//   2. Observation                                  (rich text)
//   3. Technical Data                               (editable fields +
//                                                     repeatable nozzle/pipe rows)
//   4. Vessel Drawing / Pipeline Isometric Drawing  (user uploads)
//   5. … UT Thickness Measurement Data              (5.1 Observed table,
//                                                     5.2 Readings table,
//                                                     5.3 Remarks & Comments,
//                                                     5.4 Certification)
//   6. Reference Standard                           (editable entries)
//   7. Photographs – External Inspection            (user uploads)
//   8. Ultrasonic Thickness Measurement Parameters  (editable fields)
//   9. ASNT NDT UT L-2 Certificates                 (user uploads)
//   10. UT Instrument Calibration Certificate       (user uploads)

import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "./reviewed-by";

export const UT_GOV_VESSEL = "VESSEL_UT" as const;
export const UT_GOV_PIPING = "PIPING_UT" as const;
export type UtGovReportType = typeof UT_GOV_VESSEL | typeof UT_GOV_PIPING;
export const UT_GOV_TYPES: UtGovReportType[] = [UT_GOV_VESSEL, UT_GOV_PIPING];

export function isUtGovReportType(v: unknown): v is UtGovReportType {
  return v === UT_GOV_VESSEL || v === UT_GOV_PIPING;
}

// Section numbering / titles per variant — the ToC, the section headings and
// the editor step groups all read from this one table so they can never
// disagree.
export interface UtGovSectionDef {
  num: string;
  title: string;
  indent?: boolean;
}

const SHARED_TAIL: Array<Omit<UtGovSectionDef, "num">> = [
  { title: "Reference Standard" },                       // 6
  { title: "Photographs – External Inspection" },        // 7
  { title: "Ultrasonic Thickness Measurement Parameters" }, // 8
  { title: "ASNT NDT UT L-2 Certificates" },             // 9
  { title: "UT Instrument Calibration Certificate" },    // 10
];

const OBSERVED_SUB = "Observed Thickness Measurement Data";
const READINGS_SUB = "Thickness Measurement Readings";
const REMARKS_SUB = "Remarks & Comments";
const CERT_SUB = "Certification";

// Dynamic numbering: when the caller passes the form state, sections the
// user has cleared/deleted (1 Results and Conclusions, 2 Observation) are
// left OUT of the list entirely and the numbering closes up instead of
// leaving a gap — the printed report then skips heading, body AND ToC entry
// for them (deleted content stays deleted), and the UT-data section's 5.x
// sub entries follow its new number. Without state the static reference
// numbering is returned (the editor steps and older callers rely on it).
export function utGovSections(
  reportType: string,
  state?: { results?: string; observations?: string } | null,
): UtGovSectionDef[] {
  const vessel = reportType === UT_GOV_VESSEL;
  const utDataTitle = vessel
    ? "Vessel UT Thickness Measurement Data"
    : "Pipeline UT Thickness Measurement Data";
  if (!state) {
    return [
      { num: "1", title: "Results and Conclusions" },
      { num: "2", title: "Observation" },
      { num: "3", title: "Technical Data" },
      { num: "4", title: vessel ? "Vessel Drawing" : "Pipeline Isometric Drawing" },
      { num: "5", title: utDataTitle },
      { num: "5.1", title: OBSERVED_SUB, indent: true },
      { num: "5.2", title: READINGS_SUB, indent: true },
      { num: "5.3", title: REMARKS_SUB, indent: true },
      { num: "5.4", title: CERT_SUB, indent: true },
      ...SHARED_TAIL.map((s, i) => ({ ...s, num: String(6 + i) })),
    ];
  }
  const out: UtGovSectionDef[] = [];
  let n = 0;
  const next = (): string => String(++n);
  if ((state.results ?? "").trim()) out.push({ num: next(), title: "Results and Conclusions" });
  if ((state.observations ?? "").trim()) out.push({ num: next(), title: "Observation" });
  out.push({ num: next(), title: "Technical Data" });
  out.push({ num: next(), title: vessel ? "Vessel Drawing" : "Pipeline Isometric Drawing" });
  const utDataNum = next();
  out.push({ num: utDataNum, title: utDataTitle });
  out.push({ num: `${utDataNum}.1`, title: OBSERVED_SUB, indent: true });
  out.push({ num: `${utDataNum}.2`, title: READINGS_SUB, indent: true });
  out.push({ num: `${utDataNum}.3`, title: REMARKS_SUB, indent: true });
  out.push({ num: `${utDataNum}.4`, title: CERT_SUB, indent: true });
  for (const s of SHARED_TAIL) out.push({ ...s, num: next() });
  return out;
}

// Front-page report title / equipment heading (the standard application
// header: company name + equipment category + report title).
export function utGovReportTitle(reportType: string): string {
  return "Ultrasonic Testing Report";
}
export function utGovEquipmentHeading(reportType: string): string {
  return reportType === UT_GOV_VESSEL ? "Pressure Vessel" : "Process Piping";
}

// ─── Section 3 — Technical Data ───
// Shared field set + the variant-specific extras (shell / dish-end nominal
// thickness are vessel-only). Every value is a plain editable string —
// nothing is prefilled with sample data.
export interface UtGovTechnicalData {
  description: string;              // Vessel Description / Pipeline Description
  designCode: string;
  fluidService: string;
  inspectionCode: string;
  designPressure: string;
  designTemperature: string;
  operatingPressure: string;
  operatingTemperature: string;
  moc: string;
  jointEfficiency: string;
  corrosionAllowance: string;
  monthYearCommissioned: string;    // Month / Year Commissioned
  shellNominalThickness: string;    // vessel only
  dishEndNominalThickness: string;  // vessel only
}

export function utGovTechnicalRows(
  reportType: string,
  t: UtGovTechnicalData,
): Array<[label: string, value: string]> {
  const vessel = reportType === UT_GOV_VESSEL;
  const rows: Array<[string, string]> = [
    [vessel ? "Vessel Description" : "Pipeline Description", t.description],
    ["Design Code", t.designCode],
    ["Fluid Service", t.fluidService],
    ["Inspection Code", t.inspectionCode],
    ["Design Pressure", t.designPressure],
    ["Design Temperature", t.designTemperature],
    ["Operating Pressure", t.operatingPressure],
    ["Operating Temperature", t.operatingTemperature],
    ["MOC", t.moc],
    ["Joint Efficiency", t.jointEfficiency],
    ["Corrosion Allowance", t.corrosionAllowance],
    ["Month / Year Commissioned", t.monthYearCommissioned],
  ];
  if (vessel) {
    rows.push(["Shell Nominal Thickness (mm)", t.shellNominalThickness]);
    rows.push(["Dish End Nominal Thickness (mm)", t.dishEndNominalThickness]);
  }
  return rows;
}

// Repeatable nozzle details (Vessel UT) — Add Row / Remove Row per row.
export interface UtGovNozzleRow {
  id: string;
  nozzleNo: string;
  sizeInch: string;
  schedule: string;
  nominalThickness: string; // mm
  remarks: string;
}

// Repeatable pipe details (Piping UT) — Sl. No. is computed at render time.
export interface UtGovPipeRow {
  id: string;
  pipeSizeInch: string;
  pipeSchedule: string;
  nominalWallThickness: string; // mm
}

// ─── Section 5.1 — Observed Thickness Measurement Data ───
// Readings at the 12 / 3 / 6 / 9 o'clock positions. Minimum Thickness and
// % of Wall Loss are ALWAYS computed (never stored, never typable).
export interface UtGovObservedRow {
  id: string;
  spotNo: string;                 // UT Spot No.
  locationRef: string;            // Location Reference (mm)
  sapPointNo: string;             // SAP Measuring Point No.
  pointDescription: string;       // Measuring Point Description
  sizeInch: string;               // Nozzle / Pipe Size (Inch)
  schedule: string;               // Nozzle / Pipe Schedule
  nominalThk: string;             // Nominal Thickness (mm)
  r12: string;                    // reading at 12 o'clock
  r3: string;                     // reading at 3 o'clock
  r6: string;                     // reading at 6 o'clock
  r9: string;                     // reading at 9 o'clock
  remarks: string;
}

export const UT_GOV_CLOCK_KEYS = ["r12", "r3", "r6", "r9"] as const;
export type UtGovClockKey = (typeof UT_GOV_CLOCK_KEYS)[number];

// ─── Section 5.2 — Thickness Measurement Readings ───
// Y1..Y4 successive measurement rounds, each with its own date.
// Difference (Original vs Measured) is ALWAYS computed.
export interface UtGovReadingRow {
  id: string;
  spotNo: string;
  locationRef: string;
  sapPointNo: string;
  pointDescription: string;
  sizeInch: string;
  schedule: string;
  nominalThk: string;
  originalThk: string;            // Original Thickness / Design Thickness (mm)
  y1: string; y1Date: string;
  y2: string; y2Date: string;
  y3: string; y3Date: string;
  y4: string; y4Date: string;
}

export interface UtGovYColumn {
  key: "y1" | "y2" | "y3" | "y4";
  label: string;
  dateKey: "y1Date" | "y2Date" | "y3Date" | "y4Date";
}

export const UT_GOV_Y_COLUMNS: UtGovYColumn[] = [
  { key: "y1", label: "Y1", dateKey: "y1Date" },
  { key: "y2", label: "Y2", dateKey: "y2Date" },
  { key: "y3", label: "Y3", dateKey: "y3Date" },
  { key: "y4", label: "Y4", dateKey: "y4Date" },
];

// ─── Section 5.3 — Remarks & Comments (rich text, starts empty) ───
// ─── Section 5.4 — Certification ───
export interface UtGovSignatory {
  name: string;
  designation: string;
  date: string;
}
export interface UtGovCertification {
  testedBy: UtGovSignatory;    // signature scan category SIGN_TESTED
  verifiedBy: UtGovSignatory;  // signature scan category SIGN_VERIFIED
}

// ─── Section 6 — Reference Standard (editable entries) ───
// Each row is one editable bullet entry; extra rows are added with
// Add Entry (+), any row can be edited or soft-deleted, and a deleted row
// can be restored (individually, back to its original position) — nothing
// is permanently removed, and duplicates can never be created by restoring.
export interface UtGovStandardRow {
  id: string;
  text: string;
  // Only set on entries in the DELETED pool: the position the entry held in
  // the active list when it was deleted.
  deletedFrom?: number;
}

// The reference-standard entries from the client's UT (GOV) reference
// documents. Seeded ONCE for a brand-new report of each variant (the client
// asked for exactly these editable entries); afterwards the stored list is
// used verbatim — deleting an entry is never silently undone.
export const UT_GOV_VESSEL_STANDARDS: string[] = [
  "ASME Sec. VIII, Pressure Vessel Construction Code",
  "ASME Sec. V, Ed. 2023, Boiler and Pressure Vessel Code; Non-destructive Examination",
  "ASME Sec. II, Part D, Ed. 2023, Boiler and Pressure Vessel Code; Materials, Properties",
  "API 510, Pressure Vessel Inspection Code",
  "Tamilnadu Factories Rule-1950, Rule-56-B, Form 8-B",
];

export const UT_GOV_PIPING_STANDARDS: string[] = [
  "ASME B31.3, Process Piping Construction",
  "ASME Sec. V, Ed. 2023, Boiler and Pressure Vessel Code; Non-destructive Examination",
  "ASME Sec. II, Part D, Ed. 2023, Boiler and Pressure Vessel Code; Materials, Properties",
  "API 570, Piping Inspection Code, In-service Inspection, Rating, Repair and Alteration of Piping Systems",
  "Tamilnadu Factories Rule-1950, Rule-56-B, Form 8-B",
];

// ─── Section 8 — Ultrasonic Thickness Measurement Parameters ───
// The SAME parameter field set for both variants (per the client spec).
export interface UtGovParameters {
  testingStandard: string;
  acceptanceCriteria: string;
  utProcedure: string;
  equipmentMake: string;
  equipmentModel: string;
  equipmentSerialNo: string;
  equipmentCalibrationDue: string;
  lwFrequency: string;       // Longitudinal Wave (0°) — Frequency
  lwSize: string;            // Longitudinal Wave (0°) — Size
  lwSerialNo: string;        // Longitudinal Wave (0°) — Serial No.
  // Second probe line (the reference parameter cell lists two probes, one
  // per line — e.g. "5MHz / Φ6mm / S5A-004-0412" then "5MHz / Φ7mm / …").
  lw2Frequency: string;
  lw2Size: string;
  lw2SerialNo: string;
  typeOfCrystal: string;
  calibrationBlockDimension: string; // Calibration Block Dimension / MOC
  surfaceTemperature: string;
  method: string;
  couplant: string;
  surfacePreparation: string;
  surfaceFinish: string;
}

// The parameter table EXACTLY as the reference documents lay it out: 12
// rows, with the equipment and probe data combined into single cells
// ("Olympus 45 MG / 211670801 / 10 Oct 2026", one probe per line). `red`
// marks the Acceptance Criteria row (the reference prints it in red).
export interface UtGovParameterRow {
  label: string;
  value: string;
  red?: boolean;
}

export function utGovParameterRows(p: UtGovParameters): UtGovParameterRow[] {
  const equip = [
    [p.equipmentMake, p.equipmentModel].filter(Boolean).join(" ").trim(),
    p.equipmentSerialNo,
    p.equipmentCalibrationDue,
  ].filter(Boolean).join(" / ");
  const probe = (f: string, s: string, sn: string): string => {
    const size = s.trim() ? `Φ${s.trim()}mm` : "";
    return [f, size, sn].filter(Boolean).join(" / ");
  };
  const probeLines = [probe(p.lwFrequency, p.lwSize, p.lwSerialNo),
    probe(p.lw2Frequency, p.lw2Size, p.lw2SerialNo)].filter(Boolean).join("\n");
  return [
    { label: "Testing Standard", value: p.testingStandard },
    { label: "Acceptance Criteria", value: p.acceptanceCriteria, red: true },
    { label: "UT Procedure", value: p.utProcedure },
    { label: "Equip. Make / Model / Sr. No. / Cal. Due", value: equip },
    { label: "Longitudinal Wave (0°)- Frequency/ Size / S.No.", value: probeLines },
    { label: "Type of Crystal", value: p.typeOfCrystal },
    { label: "Calibration Block Dimension/ MOC", value: p.calibrationBlockDimension },
    // The reference prints the unit with the value ("32°C") — the editor
    // collects the number only.
    { label: "Surface temperature", value: p.surfaceTemperature ? `${p.surfaceTemperature}°C` : "" },
    { label: "Method", value: p.method },
    { label: "Couplant", value: p.couplant },
    { label: "Surface preparation", value: p.surfacePreparation },
    { label: "Surface finish", value: p.surfaceFinish },
  ];
}

// ─── Cover page (the UT (GOV) reference's own cover — NOT the standard
// ArunTech front page). The two reference logos (Think Gas / TÜV INDIA) are
// fixed assets printed by the PDF; the fields below are what the reference
// cover table carries.
export interface UtGovCover {
  headerLabel: string;       // centre text of the page-header band
  state: string;             // State — e.g. Tamil Nadu
  location: string;          // Location — e.g. Kanchipuram
  nameOfAsset: string;       // Name of Asset
  assetIdNo: string;         // Asset Identification No.
  dateOfInspection: string;  // Date of Inspection
}

// The reference sign-off block under the cover: role headers and the two
// company names are FIXED by the reference; signatures and dates are typed.
export interface UtGovCoverSignOff {
  inspectedName: string;
  inspectedDate: string;
  reviewedName: string;
  reviewedDate: string;
  approvedName: string;
  approvedDate: string;
}

// Fixed sign-off company row, straight from the reference documents.
export const UT_GOV_SIGNOFF_COMPANIES = {
  inspected: "TUV India Pvt Ltd",
  reviewed: "TUV India Pvt Ltd",
  approved: "Think Gas Distribution Pvt Ltd",
} as const;

// The header-band centre label the reference documents carry for each
// variant (editable — the user can retype it per job).
export function utGovDefaultHeaderLabel(reportType: string): string {
  return reportType === UT_GOV_VESSEL ? "BLOW DOWN VESSEL" : "PNG/CNG PIPELINES";
}

// ─── Dropdown option sets — ONLY values that appear in the reference
// documents, each completed by a Custom escape hatch (UT_GOV_CUSTOM) that
// opens a text input. Nothing outside the references is invented.
export const UT_GOV_CUSTOM = "__custom__";

export function utGovDesignCodeOptions(reportType: string): string[] {
  return reportType === UT_GOV_VESSEL
    ? ["ASME Sec.VIII"]
    : ["ASME B31.3"];
}
export function utGovInspectionCodeOptions(reportType: string): string[] {
  return reportType === UT_GOV_VESSEL
    ? ["API 510"]
    : ["API 570", "ASME B31G"];
}
export const UT_GOV_FLUID_SERVICE_OPTIONS = ["LNG/CNG"];
export const UT_GOV_MOC_OPTIONS = ["Carbon Steel"];
export const UT_GOV_SCHEDULE_OPTIONS = ["Sch.20", "Sch.40", "Sch.80"];
export const UT_GOV_PIPING_POINT_DESCRIPTIONS = ["Pipe", "Elbow"];
export const UT_GOV_CRYSTAL_OPTIONS = ["Twin Crystal"];
export const UT_GOV_METHOD_OPTIONS = ["Manual"];
export const UT_GOV_COUPLANT_OPTIONS = ["Grease"];
export const UT_GOV_SURFACE_FINISH_OPTIONS = ["Smooth"];

/** Resolve a dropdown value: the Custom sentinel returns the user's typed
 *  text. (Custom text lives in the SAME field — the UI swaps the input when
 *  the sentinel is selected, so no extra field can drift out of sync.) */
export function utGovResolveChoice(value: string): string {
  return value === UT_GOV_CUSTOM ? "" : (value ?? "").trim();
}

// ─── Full form state ───
export interface UtGovFormState {
  // Cover — the reference cover table + header band + sign-off
  cover: UtGovCover;
  coverPhotoId: string;    // the photograph printed inside the cover table
  coverSignOff: UtGovCoverSignOff;

  // 1 + 2 — rich text (start empty; the user writes them)
  results: string;
  observations: string;

  // 3 — Technical Data
  technical: UtGovTechnicalData;
  nozzles: UtGovNozzleRow[]; // vessel only
  pipes: UtGovPipeRow[];     // piping only

  // 5.1 / 5.2 — measurement tables (Add / Remove Row per row)
  observedRows: UtGovObservedRow[];
  readingRows: UtGovReadingRow[];

  // 5.3 / 5.4
  remarks: string;
  certification: UtGovCertification;

  // 6 — Reference Standard entries
  referenceStandards: UtGovStandardRow[];
  // Deleted reference standards — saved with the report so a mistaken
  // deletion stays recoverable even after saving and reopening. Nothing is
  // restored automatically; restoring is always an explicit user action.
  deletedReferenceStandards: UtGovStandardRow[];

  // 8 — UT parameters
  parameters: UtGovParameters;
}

// Row ids are opaque, unique, stable strings (never indices — adding or
// removing a row must not renumber the others; Sl.No. / UT Spot No. render
// from position or the typed value).
let rowSeq = 0;
export function newUtGovRowId(): string {
  rowSeq += 1;
  return `u${Date.now().toString(36)}${rowSeq.toString(36)}`;
}

// ─── Blank rows ───
export function blankNozzleRow(): UtGovNozzleRow {
  return { id: newUtGovRowId(), nozzleNo: "", sizeInch: "", schedule: "", nominalThickness: "", remarks: "" };
}
export function blankPipeRow(): UtGovPipeRow {
  return { id: newUtGovRowId(), pipeSizeInch: "", pipeSchedule: "", nominalWallThickness: "" };
}
export function blankObservedRow(): UtGovObservedRow {
  return {
    id: newUtGovRowId(),
    spotNo: "", locationRef: "", sapPointNo: "", pointDescription: "",
    sizeInch: "", schedule: "", nominalThk: "",
    r12: "", r3: "", r6: "", r9: "",
    remarks: "",
  };
}
export function blankReadingRow(): UtGovReadingRow {
  return {
    id: newUtGovRowId(),
    spotNo: "", locationRef: "", sapPointNo: "", pointDescription: "",
    sizeInch: "", schedule: "", nominalThk: "", originalThk: "",
    y1: "", y1Date: "", y2: "", y2Date: "", y3: "", y3Date: "", y4: "", y4Date: "",
  };
}
export function blankStandardRow(): UtGovStandardRow {
  return { id: newUtGovRowId(), text: "" };
}

function defaultTechnical(): UtGovTechnicalData {
  return {
    description: "", designCode: "", fluidService: "", inspectionCode: "",
    designPressure: "", designTemperature: "", operatingPressure: "",
    operatingTemperature: "", moc: "", jointEfficiency: "",
    corrosionAllowance: "", monthYearCommissioned: "",
    shellNominalThickness: "", dishEndNominalThickness: "",
  };
}

function defaultParameters(): UtGovParameters {
  return {
    testingStandard: "", acceptanceCriteria: "", utProcedure: "",
    equipmentMake: "", equipmentModel: "", equipmentSerialNo: "",
    equipmentCalibrationDue: "", lwFrequency: "", lwSize: "", lwSerialNo: "",
    lw2Frequency: "", lw2Size: "", lw2SerialNo: "",
    typeOfCrystal: "", calibrationBlockDimension: "", surfaceTemperature: "",
    method: "", couplant: "", surfacePreparation: "", surfaceFinish: "",
  };
}

function defaultCover(reportType: UtGovReportType): UtGovCover {
  return {
    headerLabel: utGovDefaultHeaderLabel(reportType),
    state: "", location: "", nameOfAsset: "", assetIdNo: "", dateOfInspection: "",
  };
}

function defaultCoverSignOff(): UtGovCoverSignOff {
  return {
    inspectedName: "", inspectedDate: "",
    reviewedName: "", reviewedDate: "",
    approvedName: "", approvedDate: "",
  };
}

export function defaultUtGovFormState(reportType: UtGovReportType): UtGovFormState {
  const standards = (reportType === UT_GOV_VESSEL
    ? UT_GOV_VESSEL_STANDARDS
    : UT_GOV_PIPING_STANDARDS
  ).map((text) => ({ id: newUtGovRowId(), text }));
  return {
    cover: defaultCover(reportType),
    coverPhotoId: "",
    coverSignOff: defaultCoverSignOff(),
    results: "",
    observations: "",
    technical: defaultTechnical(),
    nozzles: reportType === UT_GOV_VESSEL ? [blankNozzleRow()] : [],
    pipes: reportType === UT_GOV_PIPING ? [blankPipeRow()] : [],
    observedRows: [blankObservedRow()],
    readingRows: [blankReadingRow()],
    remarks: "",
    certification: {
      testedBy: { name: "", designation: "", date: "" },
      verifiedBy: { name: "", designation: "", date: "" },
    },
    referenceStandards: standards,
    deletedReferenceStandards: [],
    parameters: defaultParameters(),
  };
}

// ─── Computed columns (Section 5.1 / 5.2) ───
// Shared by the editor and the PDF so the printed values always agree.
// Empty / invalid inputs are ignored (never treated as zero).

function num(v: string): number | null {
  const parsed = parseFloat(String(v ?? "").trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function fmt2(v: number): string {
  // Round to 2 decimals, trim trailing zeros (3.10 → "3.1", 4 → "4").
  return String(Math.round(v * 100) / 100);
}

/** Minimum of the entered 12 / 3 / 6 / 9 o'clock readings — empty when no
 *  valid reading exists. */
export function utGovMinThickness(row: UtGovObservedRow): string {
  const nums = UT_GOV_CLOCK_KEYS
    .map((k) => num(row[k]))
    .filter((v): v is number => v !== null);
  if (nums.length === 0) return "";
  return fmt2(Math.min(...nums));
}

/** % of Wall Loss = (nominal − minimum observed) / nominal × 100, rounded
 *  to 2 decimals. Empty when the nominal thickness or any reading is
 *  missing. */
export function utGovWallLossPct(row: UtGovObservedRow): string {
  const nominal = num(row.nominalThk);
  const minRaw = utGovMinThickness(row);
  if (nominal === null || nominal <= 0 || minRaw === "") return "";
  const min = num(minRaw)!;
  return fmt2(((nominal - min) / nominal) * 100);
}

/** Difference (Original vs Measured) = original thickness − the most recent
 *  non-empty Y reading (Y4 is searched first — Y1..Y4 are successive rounds).
 *  Empty when either side is missing. */
export function utGovDifference(row: UtGovReadingRow): string {
  const original = num(row.originalThk);
  if (original === null) return "";
  let measured: number | null = null;
  for (const key of ["y4", "y3", "y2", "y1"] as const) {
    const v = num(row[key]);
    if (v !== null) { measured = v; break; }
  }
  if (measured === null) return "";
  return fmt2(original - measured);
}

/** The effective reference-standard list (trimmed; empty rows dropped for
 *  print). */
export function utGovStandardTexts(state: UtGovFormState): string[] {
  return state.referenceStandards
    .map((s) => String(s.text ?? "").trim())
    .filter(Boolean);
}

// ─── Normalization ───
// Every stored value becomes a plain trimmed string (or a finite-length list
// of row objects with plain-string fields). Nothing executable, nothing
// oversized — the same caps as VBT / ECT / Hardness. `variant` decides which
// repeatable table and reference-standard seed list apply; a brand-new
// report (no stored state) is seeded with that variant's standards.
const MAX_FIELD = 4000;
const MAX_RICH = 20000;
const MAX_ROWS = 200;

function str(v: unknown, cap = MAX_FIELD): string {
  if (v === null || v === undefined) return "";
  return String(v).slice(0, cap);
}

export function normalizeUtGovFormState(raw: unknown, reportType: UtGovReportType): UtGovFormState {
  const def = defaultUtGovFormState(reportType);
  const o = (raw ?? {}) as Record<string, unknown>;
  const vessel = reportType === UT_GOV_VESSEL;

  const out: UtGovFormState = {
    cover: { ...def.cover },
    coverPhotoId: str(o.coverPhotoId, 60),
    coverSignOff: { ...def.coverSignOff },
    results: str(o.results, MAX_RICH),
    observations: str(o.observations, MAX_RICH),
    technical: { ...def.technical },
    nozzles: [],
    pipes: [],
    observedRows: [],
    readingRows: [],
    remarks: str(o.remarks, MAX_RICH),
    certification: { ...def.certification },
    referenceStandards: [],
    deletedReferenceStandards: [],
    parameters: { ...def.parameters },
  };

  const t = (o.technical ?? {}) as Record<string, unknown>;
  out.technical = {
    description: str(t.description, 500),
    designCode: str(t.designCode, 300),
    fluidService: str(t.fluidService, 300),
    inspectionCode: str(t.inspectionCode, 300),
    designPressure: str(t.designPressure, 200),
    designTemperature: str(t.designTemperature, 200),
    operatingPressure: str(t.operatingPressure, 200),
    operatingTemperature: str(t.operatingTemperature, 200),
    moc: str(t.moc, 300),
    jointEfficiency: str(t.jointEfficiency, 100),
    corrosionAllowance: str(t.corrosionAllowance, 200),
    monthYearCommissioned: str(t.monthYearCommissioned, 100),
    shellNominalThickness: str(t.shellNominalThickness, 100),
    dishEndNominalThickness: str(t.dishEndNominalThickness, 100),
  };

  if (vessel && Array.isArray(o.nozzles)) {
    for (const n of o.nozzles.slice(0, MAX_ROWS)) {
      const nn = (n ?? {}) as Record<string, unknown>;
      out.nozzles.push({
        id: str(nn.id, 60) || newUtGovRowId(),
        nozzleNo: str(nn.nozzleNo, 100),
        sizeInch: str(nn.sizeInch, 100),
        schedule: str(nn.schedule, 100),
        nominalThickness: str(nn.nominalThickness, 100),
        remarks: str(nn.remarks, 500),
      });
    }
    if (out.nozzles.length === 0) out.nozzles = [blankNozzleRow()];
  }

  if (!vessel && Array.isArray(o.pipes)) {
    for (const p of o.pipes.slice(0, MAX_ROWS)) {
      const pp = (p ?? {}) as Record<string, unknown>;
      out.pipes.push({
        id: str(pp.id, 60) || newUtGovRowId(),
        pipeSizeInch: str(pp.pipeSizeInch, 100),
        pipeSchedule: str(pp.pipeSchedule, 100),
        nominalWallThickness: str(pp.nominalWallThickness, 100),
      });
    }
    if (out.pipes.length === 0) out.pipes = [blankPipeRow()];
  }

  if (Array.isArray(o.observedRows)) {
    for (const r of o.observedRows.slice(0, MAX_ROWS)) {
      const rr = (r ?? {}) as Record<string, unknown>;
      out.observedRows.push({
        id: str(rr.id, 60) || newUtGovRowId(),
        spotNo: str(rr.spotNo, 100),
        locationRef: str(rr.locationRef, 100),
        sapPointNo: str(rr.sapPointNo, 100),
        pointDescription: str(rr.pointDescription, 500),
        sizeInch: str(rr.sizeInch, 100),
        schedule: str(rr.schedule, 100),
        nominalThk: str(rr.nominalThk, 100),
        r12: str(rr.r12, 100),
        r3: str(rr.r3, 100),
        r6: str(rr.r6, 100),
        r9: str(rr.r9, 100),
        remarks: str(rr.remarks, 500),
      });
    }
    if (out.observedRows.length === 0) out.observedRows = [blankObservedRow()];
  }

  if (Array.isArray(o.readingRows)) {
    for (const r of o.readingRows.slice(0, MAX_ROWS)) {
      const rr = (r ?? {}) as Record<string, unknown>;
      out.readingRows.push({
        id: str(rr.id, 60) || newUtGovRowId(),
        spotNo: str(rr.spotNo, 100),
        locationRef: str(rr.locationRef, 100),
        sapPointNo: str(rr.sapPointNo, 100),
        pointDescription: str(rr.pointDescription, 500),
        sizeInch: str(rr.sizeInch, 100),
        schedule: str(rr.schedule, 100),
        nominalThk: str(rr.nominalThk, 100),
        originalThk: str(rr.originalThk, 100),
        y1: str(rr.y1, 100), y1Date: str(rr.y1Date, 40),
        y2: str(rr.y2, 100), y2Date: str(rr.y2Date, 40),
        y3: str(rr.y3, 100), y3Date: str(rr.y3Date, 40),
        y4: str(rr.y4, 100), y4Date: str(rr.y4Date, 40),
      });
    }
    if (out.readingRows.length === 0) out.readingRows = [blankReadingRow()];
  }

  const cert = (o.certification ?? {}) as Record<string, unknown>;
  const tb = (cert.testedBy ?? {}) as Record<string, unknown>;
  const vb = (cert.verifiedBy ?? {}) as Record<string, unknown>;
  out.certification = {
    testedBy: {
      name: str(tb.name, 200),
      designation: str(tb.designation, 200),
      date: str(tb.date, 40),
    },
    verifiedBy: {
      name: str(vb.name, 200),
      designation: str(vb.designation, 200),
      date: str(vb.date, 40),
    },
  };

  // Reference standards: stored rows win verbatim. A brand-new report (no
  // stored array at all) is seeded with the variant's reference entries.
  if (Array.isArray(o.referenceStandards)) {
    for (const s of o.referenceStandards.slice(0, MAX_ROWS)) {
      const ss = (s ?? {}) as Record<string, unknown>;
      out.referenceStandards.push({
        id: str(ss.id, 60) || newUtGovRowId(),
        text: str(ss.text, 1000),
      });
    }
    if (out.referenceStandards.length === 0) out.referenceStandards = [blankStandardRow()];
  } else {
    out.referenceStandards = def.referenceStandards;
  }
  // Deleted reference standards — the recoverable pool travels with the
  // report (each entry keeps its text and its original position).
  if (Array.isArray(o.deletedReferenceStandards)) {
    for (const d of o.deletedReferenceStandards.slice(0, 60)) {
      const dd = (d ?? {}) as Record<string, unknown>;
      const from = Number(dd.deletedFrom);
      out.deletedReferenceStandards.push({
        id: str(dd.id, 60) || newUtGovRowId(),
        text: str(dd.text, 1000),
        deletedFrom: Number.isFinite(from) && from >= 0 ? Math.floor(from) : undefined,
      });
    }
  }

  const p = (o.parameters ?? {}) as Record<string, unknown>;
  out.parameters = {
    testingStandard: str(p.testingStandard, 500),
    acceptanceCriteria: str(p.acceptanceCriteria, 500),
    utProcedure: str(p.utProcedure, 300),
    equipmentMake: str(p.equipmentMake, 300),
    equipmentModel: str(p.equipmentModel, 300),
    equipmentSerialNo: str(p.equipmentSerialNo, 200),
    equipmentCalibrationDue: str(p.equipmentCalibrationDue, 100),
    lwFrequency: str(p.lwFrequency, 100),
    lwSize: str(p.lwSize, 100),
    lwSerialNo: str(p.lwSerialNo, 200),
    lw2Frequency: str(p.lw2Frequency, 100),
    lw2Size: str(p.lw2Size, 100),
    lw2SerialNo: str(p.lw2SerialNo, 200),
    typeOfCrystal: str(p.typeOfCrystal, 200),
    calibrationBlockDimension: str(p.calibrationBlockDimension, 400),
    surfaceTemperature: str(p.surfaceTemperature, 100),
    method: str(p.method, 200),
    couplant: str(p.couplant, 200),
    surfacePreparation: str(p.surfacePreparation, 300),
    surfaceFinish: str(p.surfaceFinish, 200),
  };

  // Cover — the reference cover table fields. Saved reports written before
  // the reference cover existed have no cover block: the fields stay empty
  // (the user fills them once) except the header label, which falls back to
  // the variant's reference label.
  const cv = (o.cover ?? {}) as Record<string, unknown>;
  out.cover = {
    headerLabel: str(cv.headerLabel, 200) || utGovDefaultHeaderLabel(reportType),
    state: str(cv.state, 100),
    location: str(cv.location, 100),
    nameOfAsset: str(cv.nameOfAsset, 300),
    assetIdNo: str(cv.assetIdNo, 200),
    dateOfInspection: str(cv.dateOfInspection, 100),
  };
  out.coverPhotoId = str(o.coverPhotoId, 60);
  const so = (o.coverSignOff ?? {}) as Record<string, unknown>;
  out.coverSignOff = {
    inspectedName: str(so.inspectedName, 200),
    inspectedDate: str(so.inspectedDate, 100),
    reviewedName: str(so.reviewedName, 200),
    reviewedDate: str(so.reviewedDate, 100),
    approvedName: str(so.approvedName, 200),
    approvedDate: str(so.approvedDate, 100),
  };

  return out;
}

// Reviewed-by defaults for the front-page sign-off block (Reviewed By is
// company-fixed, same as every other module's cover).
export const UT_GOV_REVIEWED_BY = { name: REVIEWED_BY_NAME, designation: REVIEWED_BY_DESIGNATION };
