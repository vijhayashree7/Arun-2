// ─── Remote Field Electromagnetic Testing (RFET) — form-state model ───
//
// Seventh main report module (alongside Piping / Vessel / Tank / Metro /
// VBT). Fully independent storage: the RfetInspection table holds only
// the report identity + workflow columns; ALL report content lives in the
// `formState` JSON column (plain strings/numbers inside, never executable
// content) — the same storage model VbtInspection uses.
//
// Content model follows the client's RFET reference report format:
//   1.  RESULTS AND CONCLUSIONS            (4 editable report entries)
//   2.  OBSERVATIONS                        (exactly 9 fixed rows + optional
//                                           custom rows, colour coded)
//   3.  INSPECTION SUMMARY                  (auto-calculated percentages)
//   4.  EQUIPMENT – TUBE – EXAMINATION DETAILS
//   5.  INSTRUMENT USED                     (+ instrument image)
//   6.  PURPOSE                             (fixed text; only the highlighted
//                                           equipment name + ID are editable)
//   7.  TUBE SHEET PHOTOGRAPHS              (gallery, category TUBESHEET)
//   8.  TUBE IDENTIFICATION AND NUMBERING CONVENTION (fixed option lists)
//   9.  TUBE INSPECTION                     (9.1 horizontal Legend Key — fixed;
//                                           9.2 Tube-by-Tube Result Register)
//   10. TUBE LAYOUT AND TUBE-BY-TUBE RESULTS (single image, full page)
//   11. CALIBRATION STANDARD
//   12. CALIBRATION TUBE RESULTS            (single image, half page)
//   13. REFERENCE DOCUMENTS                 (3 fixed entries)
//   14. PERSONNEL QUALIFICATION AND CERTIFICATION (first row locked)
//   15. CERTIFICATES                        (15.1 ASNT NDT RFET Level-3,
//                                           15.2 RFET Level-2,
//                                           15.3 RFET Instrument Calibration)
// Cover: VBT-style front page (logo band, client block, title, sign-off).

export const RFET_REPORT_TYPE = "RFET" as const;
export type RfetReportType = typeof RFET_REPORT_TYPE;
export const RFET_TYPES: RfetReportType[] = [RFET_REPORT_TYPE];

export const RFET_REPORT_TITLE = "REMOTE FIELD ELECTROMAGNETIC TESTING";
export const RFET_HEADER_REPORT_LABEL = "INSPECTION REPORT";

import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "./reviewed-by";

// ─── Colour coding (Observations + Inspection Summary + Legend Key) ───
// The reference legend maps: white for informational rows, blue / green /
// yellow / red for the four wall-loss bands, black for Plugged. Hex values
// follow the standard Office palette pending the reference document's exact
// swatches; they are defined in ONE place so a future adjustment is a
// four-constant change.
export interface RfetLegendColour {
  key: string;
  label: string;          // short legend label
  hex: string;            // fill colour
  textDark: boolean;      // true → dark text on the fill, false → white text
}

export const RFET_COLOUR_WHITE = "#FFFFFF";
export const RFET_COLOUR_BLUE = "#0070C0";
export const RFET_COLOUR_GREEN = "#00B050";
export const RFET_COLOUR_YELLOW = "#FFFF00";
export const RFET_COLOUR_RED = "#FF0000";
export const RFET_COLOUR_BLACK = "#000000";

// The horizontal Legend Key — fixed content, printed as one row of swatches.
// textDark follows the contrast rule from the client: BLACK text on the
// white / green / yellow fills, WHITE text on the blue / red / black fills
// (never dark text on a dark fill or white on white).
export const RFET_LEGEND_KEY: RfetLegendColour[] = [
  { key: "0-20",   label: "0–20%",             hex: RFET_COLOUR_WHITE,  textDark: true },
  { key: "21-40",  label: "21–40%",            hex: RFET_COLOUR_BLUE,   textDark: false },
  { key: "41-60",  label: "41–60%",            hex: RFET_COLOUR_GREEN,  textDark: true },
  { key: "61-80",  label: "61–80%",            hex: RFET_COLOUR_YELLOW, textDark: true },
  { key: "81-100", label: "81–100%",           hex: RFET_COLOUR_RED,    textDark: false },
  { key: "PNG",    label: "Probe Not Going (X)", hex: RFET_COLOUR_WHITE, textDark: true },
  { key: "PLUGGED", label: "Plugged",          hex: RFET_COLOUR_BLACK,  textDark: false },
];

export function rfetLegendColour(key: string): RfetLegendColour | undefined {
  return RFET_LEGEND_KEY.find((c) => c.key === key);
}

// ─── Observations — the nine fixed rows (reference page 3) ───
export interface RfetObservationStandard {
  key: string;            // stable key, never renumbered
  description: string;    // fixed description
  colourKey: string;      // legend colour key
}

export const RFET_OBSERVATION_STANDARDS: RfetObservationStandard[] = [
  { key: "TOTAL",      description: "Total No. of Tubes",          colourKey: "0-20" },
  { key: "INSPECTED",  description: "No. of Tubes Inspected",      colourKey: "0-20" },
  { key: "PLUGGED",    description: "Plugged Tubes",               colourKey: "PLUGGED" },
  { key: "WL-0-20",    description: "Wall Loss Between 0 to 20%",  colourKey: "0-20" },
  { key: "WL-21-40",   description: "Wall Loss Between 21 to 40%", colourKey: "21-40" },
  { key: "WL-41-60",   description: "Wall Loss Between 41 to 60%", colourKey: "41-60" },
  { key: "WL-61-80",   description: "Wall Loss Between 61 to 80%", colourKey: "61-80" },
  { key: "WL-81-100",  description: "Wall Loss Between 81 to 100%", colourKey: "81-100" },
  { key: "PNG",        description: "Probe Not Going (X)",         colourKey: "PNG" },
];

// Quantities live as a key → string map so the nine standard rows can never
// be added, removed or re-ordered by form edits; custom observations are a
// separate append-only list.
export interface RfetObservationCustom {
  id: string;
  description: string;
  quantity: string;       // numeric string, validated in normalization
  colourKey: string;      // defaults to white; user may pick a legend colour
}

// ─── Inspection Summary — auto-calculated (reference page 5) ───
// Percentages are always computed against the Total No. of Tubes entered in
// the Observations table. Empty/zero totals render "—" instead of dividing
// by zero. Values are never stored — they are derived at render/PDF time
// from the saved observation quantities, so summary and observations can
// never disagree.
export interface RfetSummaryRow {
  description: string;
  colourKey: string;
  quantity: string;       // display string — "-" when the field is EMPTY, "0" when zero
  percentage: string;     // "—" when no total / empty qty, else one decimal + " %"
}

// An EMPTY observation field is "no value entered" (NaN); a field holding 0
// is a REAL zero that must survive into the Inspection Summary — never
// conflated with empty.
function parseQty(raw: unknown): number {
  const s = String(raw ?? "").trim();
  if (!s) return NaN;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

export function rfetInspectionSummary(state: RfetFormState): RfetSummaryRow[] {
  const total = parseQty(state.observationQuantities.TOTAL);
  const totalValid = Number.isFinite(total) && total > 0;
  // Percentage of the entered quantity — an entered 0 renders a real
  // "0.0 %"; an EMPTY field renders "—" (never treated as zero).
  const pct = (qty: number): string => {
    if (!totalValid || !Number.isFinite(qty)) return "—";
    return `${((qty / total) * 100).toFixed(1)} %`;
  };
  const row = (description: string, colourKey: string, qty: number): RfetSummaryRow => ({
    description, colourKey,
    quantity: Number.isFinite(qty) ? String(qty) : "-",
    percentage: pct(qty),
  });
  const q = state.observationQuantities;
  return [
    row("Total No. of Tubes", "0-20", total),
    row("Inspected Tubes", "0-20", parseQty(q.INSPECTED)),
    row("Wall Loss 0 to 20%", "0-20", parseQty(q["WL-0-20"])),
    row("Wall Loss 21 to 40%", "21-40", parseQty(q["WL-21-40"])),
    row("Wall Loss 41 to 60%", "41-60", parseQty(q["WL-41-60"])),
    row("Wall Loss 61 to 80%", "61-80", parseQty(q["WL-61-80"])),
    row("Wall Loss 81 to 100%", "81-100", parseQty(q["WL-81-100"])),
    row("Probe Not Going (PNG)", "PNG", parseQty(q.PNG)),
    row("Plugged", "PLUGGED", parseQty(q.PLUGGED)),
  ];
}

// ─── Tube-by-Tube Result Register → Observations interconnection ───
// Ported from ECT (2026-12-16): the register (9.2) is the SINGLE SOURCE OF
// TRUTH for the standard Observation quantities. Every tube record is
// entered once and all nine standard quantities are COUNTED from the
// selected Result — no manual counting, ever. RFET uses the SAME result
// categories as ECT (RFET_REGISTER_RESULTS), so the counting rules are
// identical; only the types and labels are RFET-specific.
//
// Counting rules:
//   • each record is counted exactly once (one row = one Result);
//   • only rows with a SELECTED Result are completed inspections — a row
//     typed but without a Result is never counted in any category;
//   • a Result change or row deletion recomputes every affected total.
export interface RfetRegisterCounts {
  entered: number;    // rows entered in the register (any content)
  completed: number;  // rows with a selected Result (completed inspections)
  plugged: number;
  png: number;
  wl: Record<string, number>; // key: "0-20" | "21-40" | "41-60" | "61-80" | "81-100"
}

export function rfetRegisterCounts(rows: RfetRegisterRow[] | undefined): RfetRegisterCounts {
  const wl: Record<string, number> = { "0-20": 0, "21-40": 0, "41-60": 0, "61-80": 0, "81-100": 0 };
  let entered = 0;
  let completed = 0;
  let plugged = 0;
  let png = 0;
  for (const r of rows ?? []) {
    const rr = (r ?? {}) as Partial<RfetRegisterRow>;
    const hasContent = Boolean(
      String(rr.rowColumnNo ?? "").trim() ||
      String(rr.tubeNo ?? "").trim() ||
      String(rr.observation ?? "").trim(),
    );
    if (!hasContent && !rr.result) continue; // fully blank row — never counted
    entered += 1;
    if (!rr.result) continue;                // entered but NOT inspected
    completed += 1;
    switch (rr.result) {
      case "Plugged": plugged += 1; break;
      case "Probe Not Going (X)": png += 1; break;
      case "0–20%": wl["0-20"] += 1; break;
      case "21–40%": wl["21-40"] += 1; break;
      case "41–60%": wl["41-60"] += 1; break;
      case "61–80%": wl["61-80"] += 1; break;
      case "81–100%": wl["81-100"] += 1; break;
    }
  }
  return { entered, completed, plugged, png, wl };
}

export interface RfetObservationsAuto {
  quantities: Record<string, string>;  // effective nine standard quantities
  auto: boolean;                       // true → computed from the register
  counts: RfetRegisterCounts;
  /** Where "Total No. of Tubes" comes from:
   *  register — the register record count (the single source of truth);
   *  manual   — legacy report without register data (manual quantities kept). */
  totalSource: "register" | "manual";
}

/** Effective standard Observation quantities for a form state.
 *  Total No. of Tubes is ALWAYS the count of entered tube records when any
 *  exist (client request 2026-12-16) — never a separately entered manual
 *  value. "Total No. of Tubes" (counts.entered — every tube record) is
 *  deliberately distinct from "No. of Tubes Inspected" (counts.completed —
 *  records with a selected Result). When the register holds completed
 *  results, the eight detail quantities are also calculated from it; while
 *  it holds only un-inspected rows, the stored detail quantities pass
 *  through so in-progress reports keep their data. Legacy reports without
 *  any register rows keep their stored (manual) quantities unchanged. */
export function rfetEffectiveObservations(
  state: Pick<RfetFormState, "registerRows" | "observationQuantities" | "equipment">,
): RfetObservationsAuto {
  const counts = rfetRegisterCounts(state.registerRows);
  const hasRegister = counts.entered > 0;
  const storedTotal = String(state.observationQuantities?.TOTAL ?? "").trim();
  // TOTAL is derived from the register the moment the first tube record is
  // entered; without any register rows a legacy stored TOTAL is preserved.
  const total = hasRegister ? String(counts.entered) : storedTotal;

  if (counts.completed === 0) {
    // No completed inspections yet: keep stored detail quantities for the
    // in-progress report, but TOTAL (and INSPECTED = 0) are always derived
    // when tube records exist so the total tracks the register immediately.
    return {
      quantities: hasRegister
        ? { ...state.observationQuantities, TOTAL: total, INSPECTED: "0" }
        : { ...state.observationQuantities },
      auto: hasRegister,
      counts,
      totalSource: hasRegister ? "register" : "manual",
    };
  }
  // Completed inspections exist — every standard quantity is derived from
  // the register; TOTAL is the entered record count (never a manual value).
  return {
    auto: true,
    counts,
    totalSource: "register",
    quantities: {
      TOTAL: total,
      INSPECTED: String(counts.completed),
      PLUGGED: String(counts.plugged),
      "WL-0-20": String(counts.wl["0-20"]),
      "WL-21-40": String(counts.wl["21-40"]),
      "WL-41-60": String(counts.wl["41-60"]),
      "WL-61-80": String(counts.wl["61-80"]),
      "WL-81-100": String(counts.wl["81-100"]),
      PNG: String(counts.png),
    },
  };
}

// ─── Tube material options — heat-exchanger tube materials ───
// Standard industry material specs for HX / condenser tubes (nothing
// invented); Custom lets the user type any other material verbatim.
export const RFET_TUBE_MOC_OPTIONS: string[] = [
  "Carbon Steel – SA 179",
  "Carbon Steel – SA 210 Gr.A1",
  "Stainless Steel – SA 213 TP304",
  "Stainless Steel – SA 213 TP316",
  "Cu-Ni 90/10 – C70600",
  "Cu-Ni 70/30 – C71500",
  "Admiralty Brass – C44300",
  "Titanium – Gr.2",
];

// ─── Option registry ───
// Dropdowns exist ONLY where the reference or the client specifies choices
// (Tube Identification directions, Artificial Reflectors, register results).
// Fields awaiting the client's detailed option lists (instrument make/model,
// probe types, tube materials, …) are registered here with an EMPTY options
// array: the UI renders them as plain text inputs today and automatically
// becomes dropdown + Custom the moment options are filled in. No invented
// options anywhere.
export interface RfetOptionField {
  key: string;
  options: string[];
  custom: boolean;        // Custom entry allowed (saves the typed value)
}

export const RFET_OPTION_FIELDS: Record<string, RfetOptionField> = {
  inspectionViewingFace: {
    key: "inspectionViewingFace",
    options: ["North", "South", "East", "West"],
    custom: false,
  },
  tubeNumbering: {
    key: "tubeNumbering",
    options: ["Left to Right", "Right to Left", "Top to Bottom", "Bottom to Top"],
    custom: false,
  },
  rowNumbering: {
    key: "rowNumbering",
    options: ["Top to Bottom", "Bottom to Top"],
    custom: false,
  },
  columnNumbering: {
    key: "columnNumbering",
    options: ["Left to Right", "Right to Left"],
    custom: false,
  },
  artificialReflectors: {
    key: "artificialReflectors",
    options: [
      "Circumferential (360 Degree) – 20%, 40% & 60% machined flaws for each type of tubes.",
      "Circumferential (180 Degree) – 20%, 40% & 60% machined flaws for each type of tubes.",
    ],
    custom: true,
  },
  // Material of the tubes being examined — standard HX tube materials plus
  // Custom typing (the stored value is always saved verbatim).
  tubeMaterial: { key: "tubeMaterial", options: RFET_TUBE_MOC_OPTIONS, custom: true },
  // Instrument Used fields — page 4 of the reference document. Make & Model
  // and Software Details keep their legitimate technical reference values as
  // selectable options. The remaining fields carry NO predefined values:
  // example values such as "1035762" or "AVN-RFET-D-183" must never appear as
  // selectable dropdown options — the dropdown defaults to "Select" and
  // Custom typing is always possible.
  instrumentMakeModel: { key: "instrumentMakeModel", options: ["Olympus & MS5800"], custom: true },
  softwareDetails: { key: "softwareDetails", options: ["Multiview 6.1R0"], custom: true },
  instrumentSlNo: { key: "instrumentSlNo", options: [], custom: true },
  probeUsed: { key: "probeUsed", options: [], custom: true },
  probeSlNo: { key: "probeSlNo", options: [], custom: true },
  probeDiameter: { key: "probeDiameter", options: [], custom: true },
  // Length of Probe is a plain numeric input (fixed "m" unit) — no dropdown.
  lengthOfProbe: { key: "lengthOfProbe", options: [], custom: false },
  // Calibration Tube Standard — the applicable codes from THIS report's own
  // Reference Documents list (page 10 of the RFET reference), nothing new
  // invented; Custom allows any other standard to be typed.
  calibrationTubeStandard: {
    key: "calibrationTubeStandard",
    options: [
      "ASME Sec-V – 2025, Article-8, Non-Destructive Examination Code",
      "ASME Sec.VIII, Div.1, edition, 2025, Rules for Construction of Pressure Vessels",
      "Aruntech Procedure, ATL/ANDT/RFET/05",
    ],
    custom: true,
  },
  tubeMoc: { key: "tubeMoc", options: RFET_TUBE_MOC_OPTIONS, custom: true },
};

export function rfetOptionsFor(key: string): RfetOptionField {
  return RFET_OPTION_FIELDS[key] ?? { key, options: [], custom: false };
}

// Result categories for the Tube-by-Tube Result Register — exactly the
// Legend Key categories, nothing invented.
export const RFET_REGISTER_RESULTS: string[] = [
  "0–20%", "21–40%", "41–60%", "61–80%", "81–100%",
  "Probe Not Going (X)", "Plugged",
];

export function rfetRegisterColourKey(result: string): string {
  switch (result) {
    case "21–40%": return "21-40";
    case "41–60%": return "41-60";
    case "61–80%": return "61-80";
    case "81–100%": return "81-100";
    case "Probe Not Going (X)": return "PNG";
    case "Plugged": return "PLUGGED";
    default: return "0-20";
  }
}

// ─── Purpose (reference page 6) ───
// The paragraph is FIXED; only the highlighted equipment name and equipment
// identification number are editable. They are stored as separate fields and
// substituted into the template at render time — the surrounding wording is
// a single constant the user cannot touch in the form.
// NOTE: RFET_PURPOSE_TEXT ships as a provisional default pending the
// reference document's exact page-6 wording; swapping the constant updates
// every RFET report.
//
// The Purpose section holds TWO free rich-text boxes (RT1: bold / italic /
// underline / text colour / highlight / alignment incl. justify — no
// formatting is ever forced). A stored text that still contains the
// {equipmentName} / {equipmentIdNo} tokens is rendered with the live values
// substituted (the reference sentence stays live until the user edits it);
// edited text is kept verbatim.
export const MAX_RFET_RICH = 20000;

export function rfetRenderPurposeText(
  text: string,
  state: Pick<RfetFormState, "equipmentName" | "equipmentIdNo">,
): string {
  return String(text ?? "")
    .replace(/\{equipmentName\}/g, state.equipmentName.trim() || "____")
    .replace(/\{equipmentIdNo\}/g, state.equipmentIdNo.trim() || "____");
}

export const RFET_PURPOSE_TEXT =
  "The purpose of this inspection is to carry out Remote Field Electromagnetic Testing " +
  "(RFET) on the tubes of {equipmentName} ({equipmentIdNo}) to assess the " +
  "tube wall condition for wall loss, pitting and other defects, and to " +
  "record the results in accordance with the referenced procedure and " +
  "acceptance criteria.";

// ─── Table of Contents order (reference structure) ───
// Shared by the PDF generator (two-pass page collection) and the Word
// generator (measured page numbers): entries without `always: true` are
// dropped from the printed ToC when their section carries no content.
export const RFET_TOC_ORDER: Array<{ num: string; title: string; indent?: boolean; always?: boolean }> = [
  { num: "1", title: "Results and Conclusions", always: true },
  { num: "2", title: "Observations", always: true },
  { num: "3", title: "Inspection Summary", always: true },
  { num: "4", title: "Equipment – Tube – Examination Details", always: true },
  { num: "5", title: "Instrument Used", always: true },
  { num: "6", title: "Purpose", always: true },
  { num: "7", title: "Tube Sheet Photographs" },
  { num: "8", title: "Tube Identification and Numbering Convention", always: true },
  { num: "9", title: "Tube Inspection", always: true },
  { num: "9.1", title: "Legend Key", indent: true, always: true },
  { num: "9.2", title: "Tube-by-Tube Result Register", indent: true, always: true },
  { num: "10", title: "Tube Layout and Tube-by-Tube Results" },
  { num: "11", title: "Calibration Standard", always: true },
  { num: "12", title: "Calibration Tube Results" },
  { num: "13", title: "Reference Documents", always: true },
  { num: "14", title: "Personnel Qualification and Certification", always: true },
  { num: "15", title: "Certificates" },
  { num: "15.1", title: "ASNT NDT – RFET Level-3 Certificate", indent: true },
  { num: "15.2", title: "RFET Level-2 Certificates", indent: true },
  { num: "15.3", title: "RFET Instrument Calibration Certificate", indent: true },
];

// ─── Reference Documents (reference page 10) ───
// The three standards below are the DEFAULT entries every new report starts
// with, but the list itself is editable: entries can be added, reworded
// (edit), deleted and restored. Deleted entries are kept in the stored array
// with `deleted: true` so they can be recovered; only active (non-deleted,
// non-empty) entries are rendered in the form, the review preview, the PDF
// and the Word document, renumbered by their position in the active list.
export const RFET_REFERENCE_DOCUMENTS: string[] = [
  "ASME Sec.VIII, Div.1, edition, 2025, Rules for Construction of Pressure Vessels",
  "ASME Sec-V – 2025, Article-8, Non-Destructive Examination Code",
  "Aruntech Procedure, ATL/ANDT/RFET/05",
];

export interface RfetReferenceDoc {
  id: string;
  text: string;
  deleted?: boolean;
}

export function blankRfetReferenceDoc(text = ""): RfetReferenceDoc {
  return { id: newRowId(), text, deleted: false };
}

export function defaultRfetReferenceDocs(): RfetReferenceDoc[] {
  return RFET_REFERENCE_DOCUMENTS.map((d) => blankRfetReferenceDoc(d));
}

/** Active (non-deleted, non-empty) reference document texts, in order. */
export function rfetActiveReferenceDocs(state: Pick<RfetFormState, "referenceDocs">): string[] {
  return (state.referenceDocs ?? [])
    .filter((d) => !d.deleted && d.text.trim() !== "")
    .map((d) => d.text);
}

// ─── Personnel (reference page 11) ───
// Every row is an editable, plain-white entry: name, position/designation
// and qualification are blank input fields (no prefilled block, no coloured
// background anywhere). New reports start with ONE blank row.
export interface RfetPersonnelRow {
  id: string;
  name: string;
  position: string;
  qualification: string;
}

export function blankRfetPersonnelRow(): RfetPersonnelRow {
  return { id: newRowId(), name: "", position: "", qualification: "" };
}

// ─── Sign-off (cover page, 3 columns — same as VBT) ───
export interface RfetSignatory {
  name: string;
  designation: string;
  date: string;
}

// ─── Equipment – Tube – Examination Details (reference page 4) ───
export interface RfetEquipmentDetails {
  equipmentTagNo: string;
  equipmentDescription: string;
  tubeMaterial: string;
  tubeOutsideDiameter: string;   // numeric string; unit "mm" is fixed
  tubeWallThickness: string;     // numeric string; unit "mm" is fixed
  tubeLength: string;            // numeric string; unit "mm" is fixed
  totalNoOfTubes: string;        // numeric string
}

// ─── Instrument Used (reference page 4) ───
export interface RfetInstrumentDetails {
  instrumentMakeModel: string;
  softwareDetails: string;
  instrumentSlNo: string;
  probeUsed: string;
  probeSlNo: string;
  probeDiameter: string;
  lengthOfProbe: string;
}

// ─── Tube Identification and Numbering Convention (reference page 6) ───
export interface RfetTubeIdentification {
  inspectionViewingFace: string; // North | South | East | West
  tubeNumbering: string;         // Left to Right | Right to Left | Top to Bottom | Bottom to Top
  rowNumbering: string;          // Top to Bottom | Bottom to Top
  columnNumbering: string;       // Left to Right | Right to Left
}

// ─── Calibration Standard (reference page 9) ───
export interface RfetCalibrationStandard {
  calibrationTubeStandard: string;
  tubeMoc: string;
  tubeOutsideDiameter: string;   // numeric; unit "mm" fixed
  tubeWallThickness: string;     // numeric; unit "mm" fixed
  tubeLength: string;            // numeric; unit "mm" fixed
  artificialReflectors: string;  // one of the two fixed options or Custom
}

// ─── Tube-by-Tube Result Register row (reference page 8) ───
export interface RfetRegisterRow {
  id: string;
  rowColumnNo: string;
  tubeNo: string;
  result: string;        // RFET_REGISTER_RESULTS value (row colour follows)
  observation: string;
}

export interface RfetFormState {
  // Cover block (VBT-style front page).
  equipmentName: string;   // also feeds the Purpose highlight #1
  equipmentIdNo: string;   // also feeds the Purpose highlight #2
  unit: string;

  signPrepared: RfetSignatory;
  signReviewed: RfetSignatory;
  signApproved: RfetSignatory;

  // 1. Results and Conclusions — four editable report entries.
  scopeCompleted: string;
  findings: string;
  coverageLimitations: string;
  conclusion: string;

  // 6. Purpose — TWO free rich-text boxes (RT1 strings; formatting is never
  // forced). The reference sentence stays live via {equipmentName} /
  // {equipmentIdNo} tokens until the user edits the text.
  purposeText1: string;
  purposeText2: string;

  // 2. Observations — fixed nine quantities + optional custom rows.
  observationQuantities: Record<string, string>;   // standard key → numeric string
  observationCustoms: RfetObservationCustom[];

  // 4. Equipment – Tube – Examination Details.
  equipment: RfetEquipmentDetails;

  // 5. Instrument Used.
  instrument: RfetInstrumentDetails;

  // 8. Tube Identification and Numbering Convention.
  tubeIdentification: RfetTubeIdentification;

  // 9.2 Tube-by-Tube Result Register.
  registerRows: RfetRegisterRow[];

  // 11. Calibration Standard.
  calibration: RfetCalibrationStandard;

  // 13. Reference Documents — editable list seeded with the report's three
  // standard entries; deleted rows are retained for restoration.
  referenceDocs: RfetReferenceDoc[];

  // 14. Personnel — first row is the locked fixed row.
  personnel: RfetPersonnelRow[];
}

// Row ids are opaque, unique, stable strings (never indices).
let rowSeq = 0;
function newRowId(): string {
  rowSeq += 1;
  return `r${Date.now().toString(36)}${rowSeq.toString(36)}`;
}

export function newRfetRowId(): string {
  return newRowId();
}

export function defaultRfetFormState(): RfetFormState {
  return {
    equipmentName: "",
    equipmentIdNo: "",
    unit: "",
    signPrepared: { name: "", designation: "", date: "" },
    signReviewed: { name: REVIEWED_BY_NAME, designation: REVIEWED_BY_DESIGNATION, date: "" },
    signApproved: { name: "", designation: "", date: "" },
    scopeCompleted: "",
    findings: "",
    coverageLimitations: "",
    conclusion: "",
    purposeText1: RFET_PURPOSE_TEXT,   // live template — tokens render with the typed equipment values
    purposeText2: "",
    observationQuantities: Object.fromEntries(
      RFET_OBSERVATION_STANDARDS.map((s) => [s.key, ""]),
    ),
    observationCustoms: [],
    equipment: {
      equipmentTagNo: "",
      equipmentDescription: "",
      tubeMaterial: "",
      tubeOutsideDiameter: "",
      tubeWallThickness: "",
      tubeLength: "",
      totalNoOfTubes: "",
    },
    instrument: {
      // Every dropdown starts at "Select" — no option is preselected and no
      // value is hardcoded; the reference values remain available as the
      // first options and Custom typing is always possible.
      instrumentMakeModel: "",
      softwareDetails: "",
      instrumentSlNo: "",
      probeUsed: "",
      probeSlNo: "",
      probeDiameter: "",
      lengthOfProbe: "",
    },
    tubeIdentification: {
      inspectionViewingFace: "",
      tubeNumbering: "",
      rowNumbering: "",
      columnNumbering: "",
    },
    registerRows: [],
    calibration: {
      calibrationTubeStandard: "",
      tubeMoc: "",
      tubeOutsideDiameter: "",
      tubeWallThickness: "",
      tubeLength: "",
      artificialReflectors: "",
    },
    referenceDocs: defaultRfetReferenceDocs(),
    personnel: [blankRfetPersonnelRow()],
  };
}

// ─── Normalization ───
// Every stored value becomes a plain trimmed string (or a finite-length list
// of row objects with plain-string fields). Nothing executable, nothing
// oversized: single fields are capped at 4000 chars, rich text at 20000.
// Numeric fields are validated: digits with optional decimals only, negatives
// rejected — an invalid value normalizes to "" (never silently "corrected"
// to a different number).

const MAX_FIELD = 4000;
const MAX_ROWS = 500;

function str(v: unknown, cap = MAX_FIELD): string {
  if (v === null || v === undefined) return "";
  return String(v).slice(0, cap);
}

function numStr(v: unknown, cap = 100): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  return /^\d+(\.\d+)?$/.test(s) && s.length <= cap ? s : "";
}

function nonNegIntStr(v: unknown, cap = 100): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  return /^\d+$/.test(s) && s.length <= cap ? s : "";
}

function signatory(v: unknown): RfetSignatory {
  const o = (v ?? {}) as Record<string, unknown>;
  return { name: str(o.name, 200), designation: str(o.designation, 200), date: str(o.date, 100) };
}

/** Reviewed By is company-fixed (see reviewed-by.ts): empty stored values
 *  fall back to the standard reviewer; non-empty historical values pass
 *  through so approved reports keep their record. */
function reviewedSignatory(v: unknown): RfetSignatory {
  const s = signatory(v);
  return {
    ...s,
    name: s.name || REVIEWED_BY_NAME,
    designation: s.designation || REVIEWED_BY_DESIGNATION,
  };
}

const VALID_COLOUR_KEYS = new Set(RFET_LEGEND_KEY.map((c) => c.key));

export function normalizeRfetFormState(raw: unknown): RfetFormState {
  const def = defaultRfetFormState();
  const o = (raw ?? {}) as Record<string, unknown>;

  const out: RfetFormState = {
    equipmentName: str(o.equipmentName, 300),
    equipmentIdNo: str(o.equipmentIdNo, 200),
    unit: str(o.unit, 200),
    signPrepared: signatory(o.signPrepared),
    signReviewed: reviewedSignatory(o.signReviewed),
    signApproved: signatory(o.signApproved),
    scopeCompleted: str(o.scopeCompleted, MAX_FIELD),
    findings: str(o.findings, MAX_FIELD),
    coverageLimitations: str(o.coverageLimitations, MAX_FIELD),
    conclusion: str(o.conclusion, MAX_FIELD),
    purposeText1: "",
    purposeText2: "",
    observationQuantities: { ...def.observationQuantities },
    observationCustoms: [],
    equipment: { ...def.equipment },
    instrument: { ...def.instrument },
    tubeIdentification: { ...def.tubeIdentification },
    registerRows: [],
    calibration: { ...def.calibration },
    // Legacy reports (no stored list) are seeded with the three standard
    // entries — same migration pattern as purposeText1 below.
    referenceDocs: defaultRfetReferenceDocs(),
    personnel: [],
  };

  // Observations — only the nine standard keys are accepted; quantities must
  // be non-negative integers. Unknown keys are dropped.
  const q = (o.observationQuantities ?? {}) as Record<string, unknown>;
  for (const s of RFET_OBSERVATION_STANDARDS) {
    out.observationQuantities[s.key] = nonNegIntStr(q[s.key]);
  }

  // Purpose — the TWO rich-text boxes. Stored RT1 text passes through
  // verbatim (capped). A legacy report (no stored purpose fields) is seeded
  // from the reference sentence with its equipment values substituted; an
  // explicitly stored EMPTY box stays empty (the user cleared it).
  if (o.purposeText1 === undefined) {
    const nm = str(o.equipmentName, 300).trim() || "____";
    const idn = str(o.equipmentIdNo, 200).trim() || "____";
    out.purposeText1 = RFET_PURPOSE_TEXT
      .replace("{equipmentName}", nm)
      .replace("{equipmentIdNo}", idn);
  } else {
    out.purposeText1 = str(o.purposeText1, MAX_RFET_RICH);
  }
  out.purposeText2 = o.purposeText2 === undefined ? "" : str(o.purposeText2, MAX_RFET_RICH);

  // Custom observations — append-only list, capped; description required,
  // quantity numeric; colour restricted to legend keys.
  if (Array.isArray(o.observationCustoms)) {
    for (const r of o.observationCustoms.slice(0, 20)) {
      const rr = (r ?? {}) as Record<string, unknown>;
      const description = str(rr.description, 300);
      if (!description.trim()) continue;
      const colourKey = VALID_COLOUR_KEYS.has(String(rr.colourKey))
        ? String(rr.colourKey) : "0-20";
      out.observationCustoms.push({
        id: str(rr.id, 60) || newRowId(),
        description,
        quantity: nonNegIntStr(rr.quantity),
        colourKey,
      });
    }
  }

  // Equipment — measurement fields numeric-only.
  const e = (o.equipment ?? {}) as Record<string, unknown>;
  out.equipment = {
    equipmentTagNo: str(e.equipmentTagNo, 200),
    equipmentDescription: str(e.equipmentDescription, 400),
    tubeMaterial: str(e.tubeMaterial, 200),
    tubeOutsideDiameter: numStr(e.tubeOutsideDiameter),
    tubeWallThickness: numStr(e.tubeWallThickness),
    tubeLength: numStr(e.tubeLength),
    totalNoOfTubes: nonNegIntStr(e.totalNoOfTubes),
  };

  // Instrument — every field saves verbatim; an untouched dropdown stays
  // empty (the UI shows "Select"). Probe Diameter and Length of Probe are
  // numeric with optional decimals (the "mm" / "m" units are fixed at render).
  const i = (o.instrument ?? {}) as Record<string, unknown>;
  out.instrument = {
    instrumentMakeModel: str(i.instrumentMakeModel, 200),
    softwareDetails: str(i.softwareDetails, 200),
    instrumentSlNo: str(i.instrumentSlNo, 200),
    probeUsed: str(i.probeUsed, 200),
    probeSlNo: str(i.probeSlNo, 200),
    probeDiameter: numStr(i.probeDiameter),
    lengthOfProbe: numStr(i.lengthOfProbe),
  };

  // Tube identification — only whitelisted option values are accepted.
  const ti = (o.tubeIdentification ?? {}) as Record<string, unknown>;
  const pickOption = (fieldKey: string, rawVal: unknown): string => {
    const fld = rfetOptionsFor(fieldKey);
    const v = str(rawVal, 300);
    if (!v) return "";
    if (fld.options.length === 0) return v;             // awaiting options: free text
    if (fld.options.includes(v)) return v;              // exact option
    return fld.custom ? v : "";                          // Custom saves typed value
  };
  const rowNumbering = pickOption("rowNumbering", ti.rowNumbering);
  const columnNumbering = pickOption("columnNumbering", ti.columnNumbering);
  out.tubeIdentification = {
    inspectionViewingFace: pickOption("inspectionViewingFace", ti.inspectionViewingFace),
    tubeNumbering: pickOption("tubeNumbering", ti.tubeNumbering),
    // MUTUALLY EXCLUSIVE: Row Numbering and Column Numbering can never both
    // hold a value (the UI enforces it live; conflicting legacy data keeps
    // the row method and clears the column method).
    rowNumbering,
    columnNumbering: rowNumbering ? "" : columnNumbering,
  };

  // Register rows — result restricted to the register categories; free-text
  // observation capped. Rows with no content at all are dropped.
  if (Array.isArray(o.registerRows)) {
    for (const r of o.registerRows.slice(0, MAX_ROWS)) {
      const rr = (r ?? {}) as Record<string, unknown>;
      const row: RfetRegisterRow = {
        id: str(rr.id, 60) || newRowId(),
        rowColumnNo: str(rr.rowColumnNo, 100),
        // Tube Number accepts NUMBERS ONLY — any alphabetic or unwanted
        // character is stripped before the row is ever stored.
        tubeNo: str(rr.tubeNo, 100).replace(/[^0-9]/g, ""),
        result: RFET_REGISTER_RESULTS.includes(str(rr.result, 60))
          ? str(rr.result, 60) : "",
        observation: str(rr.observation, 500),
      };
      if (row.rowColumnNo.trim() || row.tubeNo.trim() || row.result || row.observation.trim()) {
        out.registerRows.push(row);
      }
    }
  }

  // Tube-by-Tube Register → Observations interconnection (ported from ECT,
  // 2026-12-16): when the register carries entered tube records, the nine
  // standard Observation quantities are RECOMPUTED from the register on
  // every save — the register is the single source of truth and manual
  // values can never overwrite the calculated totals. Total No. of Tubes is
  // always the count of entered tube records; No. of Tubes Inspected is the
  // count of records with a selected Result. Reports without register data
  // keep their stored (legacy) quantities.
  const effObs = rfetEffectiveObservations(out);
  if (effObs.auto) {
    out.observationQuantities = effObs.quantities;
    // Mirror the auto Total No. of Tubes into the Equipment section so the
    // Equipment field, the Observations row, the Inspection Summary, the PDF
    // and the Word export all show the SAME derived value (counts.entered) —
    // never a stale manual figure.
    out.equipment = { ...out.equipment, totalNoOfTubes: effObs.quantities.TOTAL };
  }

  // Calibration — reflectors restricted to the two fixed options + Custom;
  // dimension fields numeric-only.
  const c = (o.calibration ?? {}) as Record<string, unknown>;
  const reflField = rfetOptionsFor("artificialReflectors");
  const reflRaw = str(c.artificialReflectors, 600);
  out.calibration = {
    calibrationTubeStandard: pickOption("calibrationTubeStandard", c.calibrationTubeStandard),
    tubeMoc: pickOption("tubeMoc", c.tubeMoc),
    tubeOutsideDiameter: numStr(c.tubeOutsideDiameter),
    tubeWallThickness: numStr(c.tubeWallThickness),
    tubeLength: numStr(c.tubeLength),
    artificialReflectors:
      reflField.options.includes(reflRaw) || (reflField.custom && reflRaw)
        ? reflRaw : "",
  };

  // Personnel — ALL rows are plain editable entries on a white background.
  // The old locked prefill block is gone: stored `fixed` rows are dropped,
  // and every remaining row keeps only its own typed values. An empty list
  // becomes one blank editable row.
  if (Array.isArray(o.personnel)) {
    for (const p of o.personnel.slice(0, 50)) {
      const pp = (p ?? {}) as Record<string, unknown>;
      if (pp.fixed === true) continue; // drop the removed prefill block
      const name = str(pp.name, 200);
      const position = str(pp.position, 200);
      const qualification = str(pp.qualification, 400);
      if (name.trim() || position.trim() || qualification.trim()) {
        out.personnel.push({ id: str(pp.id, 60) || newRowId(), name, position, qualification });
      }
    }
  }
  if (out.personnel.length === 0) out.personnel.push(blankRfetPersonnelRow());

  // 13. Reference Documents — a stored list is accepted verbatim (ids,
  // wording, deleted flags); only legacy reports without a stored list keep
  // the seeded defaults from the `out` literal above. Deleted entries stay
  // in the array so they can be restored; empty ACTIVE entries are dropped
  // so the printed list never shows blanks.
  if (Array.isArray(o.referenceDocs)) {
    const stored: RfetReferenceDoc[] = [];
    for (const r of o.referenceDocs.slice(0, 100)) {
      const rr = (r ?? {}) as Record<string, unknown>;
      const text = str(rr.text, 400);
      const deleted = rr.deleted === true;
      if (!deleted && !text.trim()) continue;
      stored.push({ id: str(rr.id, 60) || newRowId(), text, deleted });
    }
    if (stored.length > 0) out.referenceDocs = stored;
  }

  return out;
}
