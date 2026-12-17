// ─── Hardness Testing — form-state model ───
//
// NINTH main report module (alongside Piping / Vessel / Tank / Metro /
// VBT / ECT / RFET). Fully independent storage: the HardnessInspection table
// holds only the report identity + workflow columns; ALL report content
// lives in the `formState` JSON column (plain strings/numbers inside, never
// executable content) — the same storage model VbtInspection / EctInspection
// use. No other module's code, data or layout is touched.
//
// Structure follows the client's Hardness Report reference document,
// BEGINNING AT SECTION 1 (Item Description Details) — per client
// instruction the Hardness report has NO front page and NO table of
// contents, in the PDF and in the editor. The nine sections:
//   1. ITEM DESCRIPTION DETAILS              (unlimited editable rows)
//   2. INSTRUMENT USED                       (typed make/model + reference
//                                             type options + serial)
//   3. HARDNESS TESTING METHOD IMAGES        (USER-UPLOADED photographs
//                                             only — never fixed assets)
//   4. INSPECTION SUMMARY                    (summary info + per-joint
//                                             reading groups with automatic
//                                             averages)
//   5. PURPOSE                               (rich text — starts EMPTY)
//   6. CALIBRATION STANDARD                  (parameter / verified record)
//   7. REFERENCE DOCUMENTS                   (fixed, read-only)
//   8. PERSONNEL QUALIFICATION & CERTIFICATION (blank editable rows +
//                                             add/remove, auto Sl.No.)
//   9. HARDNESS TESTER CALIBRATION CERTIFICATE (user uploads — Vessel-style
//                                             presentation)

import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "./reviewed-by";

export const HARDNESS_REPORT_TYPE = "HARDNESS" as const;
export type HardnessReportType = typeof HARDNESS_REPORT_TYPE;
export const HARDNESS_TYPES: HardnessReportType[] = [HARDNESS_REPORT_TYPE];

// Section 2 — the ONLY predefined instrument types are the reference's
// exact options. "Custom" is rendered by the form's HardnessSelect,
// which opens a text input; the typed value is stored in instrument.typeCustom
// and printed verbatim. No other instrument types are invented here.
// (Instrument Make & Model is NOT a dropdown — it is a plain typed input.)
export const HARDNESS_INSTRUMENT_TYPE_OPTIONS = [
  "Leeb Rebound Method",
  "UCI – Ultrasonic Contact Impedance",
  "Shore - A (Durometer)",
  "Shore - D (Durometer)",
  "Brinell Hardness Tester",
  "Rockwell Hardness Tester",
  "Vickers Hardness Tester",
  "Barcol Hardness Tester",
] as const;

// Sentinel stored in `type` / `unit` when the user picks the Custom option —
// the actual value lives in the sibling *Custom field, so Custom is never
// converted into a fixed text value.
export const HARDNESS_CUSTOM_SENTINEL = "__custom__";

// Section 4.B — hardness unit options, exactly as listed in the reference.
export const HARDNESS_UNIT_OPTIONS = [
  "BHN", "HRC", "HRA", "HRB", "HV", "HK", "Shore-A", "Shore-D", "HL", "HBa",
] as const;

// Section 2 — the reference document's example instrument serial number.
// Shown ONLY as the input placeholder; never a stored or forced value.
export const HARDNESS_SL_NO_EXAMPLE = "1035762";

// ─── Section 7 — Reference Standards (DYNAMIC list) ───
// The list starts with the reference wording below (new reports seed it),
// but every entry is editable and removable: the editor offers "Add Standard"
// (+) and a per-entry remove (−), and the PDF / Word export print whatever
// the user saved. HARDNESS_REFERENCE_DOCUMENTS is only the SEED — nothing
// is permanently fixed any more.
export interface HardnessReferenceDocument {
  // Stable opaque id — adding / deleting / restoring must never rely on
  // indices, and restore-deduplication keys on it.
  id: string;
  title: string;
  description: string;
  // Only set on entries in the deleted pool: the position the entry held in
  // the active list when it was deleted, so restoring puts it back in place.
  deletedFrom?: number;
}

// The seed carries no ids — every seeded entry gets a fresh id when a list
// is built (defaultHardnessFormState / normalize) so two reports never share
// ids and restore-deduplication stays per-report.
export const HARDNESS_REFERENCE_DOCUMENTS: Array<Omit<HardnessReferenceDocument, "id">> = [
  {
    title: "ASTM A956 / A956M",
    description:
      "Covers Leeb hardness testing of steel, cast steel, and cast iron, along with instrument verification and reference test block calibration.",
  },
  {
    title: "ISO 16859 (Parts 1–3)",
    description:
      "Defines the test method (Part 1), device verification and calibration (Part 2), and calibration of reference test blocks (Part 3) across scales like HLD, HLS, HLE, HLDL, HLD+15, HLC, and HLG.",
  },
  {
    title: "Hardness Conversion Standards",
    description:
      "ASTM E140 and ISO 18265 govern converting hardness readings between scales (such as HL to HRC, HB, or HV).",
  },
  {
    title: "ASTM E18, ISO 6508, IS 1586 (Part 1)",
    description: "Rockwell Hardness (HRC, HRB, etc.).",
  },
  {
    title: "Brinell Hardness (HB / HBW)",
    description: "ISO 6506, ASTM E10.",
  },
  {
    title: "Vickers Hardness (HV)",
    description: "IS 1501, ISO 6507, ASTM E92.",
  },
  {
    title: "Knoop Microhardness (HK)",
    description: "ISO 4545, ASTM E384.",
  },
  {
    title: "Aruntech Procedure, ATL/NDT/PROC/HARD/06",
    description: "",
  },
];

// ─── Section 1 — Item Description Details (unlimited rows) ───
export interface HardnessItemDetails {
  itemTagNo: string;
  itemDescription: string;
  itemMoc: string;
}

// ─── Section 2 — Instrument Used ───
export interface HardnessInstrument {
  makeModel: string;       // typed directly — never a dropdown or Custom choice
  slNo: string;            // actual serial number (example value is only a placeholder)
  type: string;            // predefined option value or HARDNESS_CUSTOM_SENTINEL
  typeCustom: string;      // typed value when type === HARDNESS_CUSTOM_SENTINEL
}

// ─── Section 4 — Inspection Summary ───
export interface HardnessSummaryInfo {
  moc: string;               // MOC of the tested item
  acceptanceCriteria: string; // acceptance criteria wording / limit
  acceptanceValue: string;   // numeric acceptance value
  unit: string;              // predefined unit or HARDNESS_CUSTOM_SENTINEL
  unitCustom: string;        // typed unit when unit === HARDNESS_CUSTOM_SENTINEL
}

// The five measurement columns of the results table, in reference order.
export const HARDNESS_MEASUREMENT_COLUMNS = [
  { key: "pm1", label: "Parent Metal-1" },
  { key: "haz1", label: "HAZ-1" },
  { key: "weld", label: "Weld" },
  { key: "haz2", label: "HAZ-2" },
  { key: "pm2", label: "Parent Metal-2" },
] as const;

export type HardnessMeasurementKey = (typeof HARDNESS_MEASUREMENT_COLUMNS)[number]["key"];

// One READING row of a joint group: the five editable measurement values.
// (The Accept / Reject selection moved UP to the joint group — one Result
// per joint, shared by all its Weld / HAZ / Parent Metal readings. The
// per-row field stays in the type only so older saved data keeps loading;
// it is no longer shown or printed.)
export interface HardnessReadingRow {
  id: string;
  values: Record<HardnessMeasurementKey, string>;
  result: string; // legacy per-reading value — superseded by group.result
}

// One joint block: identification + its own independent reading rows +
// ONE joint-level Result that applies to the entire joint. The Average row
// is NEVER stored — it is computed from the joint's valid readings
// (see hardnessColumnAverage) so it can never drift from the inputs.
export interface HardnessResultGroup {
  id: string;
  slNo: string;
  description: string;
  jointNo: string;
  result: string; // "Accept" | "Reject" | "" — applies to the WHOLE joint
  readings: HardnessReadingRow[];
}

export const HARDNESS_RESULT_OPTIONS = ["Accept", "Reject"] as const;

// ─── Section 6 — Calibration Standard ───
export interface HardnessCalibrationStandard {
  calibrationStandard: string; // verified record
  calibration: string;         // verified record
  acceptanceCriteria: string;  // verified record
}

// ─── Section 8 — Personnel ───
export interface HardnessPersonnelRow {
  id: string;
  name: string;
  position: string;
  qualification: string;
}

export interface HardnessFormState {
  // 1. Item Description Details — unlimited rows
  items: HardnessItemDetails[];

  // 2. Instrument Used
  instrument: HardnessInstrument;

  // 4. Inspection Summary
  summary: HardnessSummaryInfo;
  resultGroups: HardnessResultGroup[];

  // 5. Purpose (rich text — starts empty, the user writes it)
  purpose: string;

  // 6. Calibration Standard
  calibration: HardnessCalibrationStandard;

  // 7. Reference Standards — dynamic list (add / remove / edit every entry;
  //    the exported constant above is only the seed for new reports)
  referenceDocs: HardnessReferenceDocument[];
  // Deleted reference standards — kept with the report so the user can
  // restore them later (nothing is destroyed on delete; nothing is restored
  // automatically). Persisted in formState across save / reopen.
  deletedReferenceDocs: HardnessReferenceDocument[];

  // 8. Personnel — blank editable rows
  personnel: HardnessPersonnelRow[];
}

// Row ids are opaque, unique, stable strings (never indices — adding or
// removing a row must not renumber the others; Sl.No. is computed at render
// time as position + 1).
let rowSeq = 0;
function newRowId(): string {
  rowSeq += 1;
  return `r${Date.now().toString(36)}${rowSeq.toString(36)}`;
}

export function newHardnessRowId(): string {
  return newRowId();
}

function emptyReadingValues(): Record<HardnessMeasurementKey, string> {
  return { pm1: "", haz1: "", weld: "", haz2: "", pm2: "" };
}

export function blankItemRow(): HardnessItemDetails {
  return { itemTagNo: "", itemDescription: "", itemMoc: "" };
}

export function blankReadingRow(): HardnessReadingRow {
  return { id: newHardnessRowId(), values: emptyReadingValues(), result: "" };
}

export function blankPersonnelRow(): HardnessPersonnelRow {
  return { id: newHardnessRowId(), name: "", position: "", qualification: "" };
}

// Exported so the RLE module's Hardness Testing section (which reuses the
// Hardness form model verbatim) can create identical joint groups without
// duplicating the shape. The Hardness module's own behaviour is unchanged.
export function blankResultGroup(): HardnessResultGroup {
  return {
    id: newHardnessRowId(),
    slNo: "",
    description: "",
    jointNo: "",
    result: "",
    readings: [blankReadingRow()], // one blank reading row — never prefilled
  };
}

export function defaultHardnessFormState(): HardnessFormState {
  return {
    items: [blankItemRow()],
    instrument: { makeModel: "", slNo: "", type: "", typeCustom: "" },
    summary: { moc: "", acceptanceCriteria: "", acceptanceValue: "", unit: "", unitCustom: "" },
    resultGroups: [blankResultGroup()],
    purpose: "",
    calibration: { calibrationStandard: "", calibration: "", acceptanceCriteria: "" },
    referenceDocs: HARDNESS_REFERENCE_DOCUMENTS.map((d) => ({
      ...d, id: newHardnessRowId(),
    })),
    deletedReferenceDocs: [],
    personnel: [blankPersonnelRow()],
  };
}

// ─── Automatic average (Section 4.D) ───
// Numeric average of the entered readings, formatted like the reference
// (up to 2 decimals, trailing zeros trimmed). Empty/invalid readings are
// ignored (never counted as zero); with no valid readings the average is
// empty. Used by BOTH the editor and the PDF so the values always agree.
export function hardnessAverage(readings: readonly string[]): string {
  const nums: number[] = [];
  for (const raw of readings) {
    const v = parseFloat(String(raw ?? "").trim());
    if (Number.isFinite(v)) nums.push(v);
  }
  if (nums.length === 0) return "";
  const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
  const rounded = Math.round(avg * 100) / 100;
  return String(rounded);
}

/** Average of one measurement column across ALL valid readings of a joint. */
export function hardnessColumnAverage(group: HardnessResultGroup, key: HardnessMeasurementKey): string {
  return hardnessAverage(group.readings.map((r) => r.values[key]));
}

/** The effective instrument type: the predefined option, or the typed
 *  Custom value. Never collapses Custom into a fixed option value. */
export function hardnessInstrumentType(state: HardnessFormState): string {
  return state.instrument.type === HARDNESS_CUSTOM_SENTINEL
    ? state.instrument.typeCustom.trim()
    : state.instrument.type;
}

/** The effective hardness unit for the summary block. */
export function hardnessUnit(state: HardnessFormState): string {
  return state.summary.unit === HARDNESS_CUSTOM_SENTINEL
    ? state.summary.unitCustom.trim()
    : state.summary.unit;
}

// ─── Normalization ───
// Every stored value becomes a plain trimmed string (or a finite-length list
// of row objects with plain-string fields). Nothing executable, nothing
// oversized — the same caps as VBT / ECT. Legacy shapes (a single `item`
// object, the fixed three-reading triples, the prefilled personnel example)
// are converted transparently so old reports keep every entered value.

const MAX_FIELD = 4000;
const MAX_RICH = 20000;
const MAX_ROWS = 200;   // effectively unlimited for field use — abuse guard only
const MAX_GROUPS = 60;
const MAX_READINGS_PER_GROUP = 200;

function str(v: unknown, cap = MAX_FIELD): string {
  if (v === null || v === undefined) return "";
  return String(v).slice(0, cap);
}

function itemRowFrom(v: unknown): HardnessItemDetails {
  const o = (v ?? {}) as Record<string, unknown>;
  return {
    itemTagNo: str(o.itemTagNo, 300),
    itemDescription: str(o.itemDescription, 500),
    itemMoc: str(o.itemMoc, 300),
  };
}

function readingRowFrom(v: unknown): HardnessReadingRow | null {
  if (v === null || v === undefined || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const vals = (o.values ?? o) as Record<string, unknown>;
  const values = emptyReadingValues();
  for (const col of HARDNESS_MEASUREMENT_COLUMNS) {
    values[col.key] = str(vals[col.key], 100);
  }
  const row: HardnessReadingRow = {
    id: str(o.id, 60) || newHardnessRowId(),
    values,
    result: str(o.result, 20),
  };
  return row;
}

// Legacy shape: readings stored as Record<key, [string, string, string]>.
function readingsBlockToRows(v: unknown): HardnessReadingRow[] {
  const o = (v ?? {}) as Record<string, unknown>;
  const cols = HARDNESS_MEASUREMENT_COLUMNS.map((c) => {
    const arr = Array.isArray(o[c.key]) ? (o[c.key] as unknown[]) : [];
    return { key: c.key, arr: arr.map((x) => str(x, 100)) };
  });
  const len = Math.max(0, ...cols.map((c) => c.arr.length));
  const rows: HardnessReadingRow[] = [];
  for (let i = 0; i < len; i++) {
    const row = blankReadingRow();
    for (const c of cols) row.values[c.key] = c.arr[i] ?? "";
    rows.push(row);
  }
  return rows;
}

// The reference Purpose paragraph that used to be seeded as the field
// default. It is no longer forced anywhere — and when an OLD saved report
// still carries it VERBATIM (the user never typed their own wording), the
// stored copy is cleared so the field starts empty for them too. Any other
// stored text passes through untouched.
const LEGACY_PURPOSE_TEXT =
  "The main purpose of hardness testing on a metal surface is to measure how " +
  "well the metal resists permanent denting, scratching, or wear which explain " +
  "whether the Parent Metal and Weld part is strong enough and fit for its job.";

export function normalizeHardnessFormState(raw: unknown): HardnessFormState {
  const def = defaultHardnessFormState();
  const o = (raw ?? {}) as Record<string, unknown>;

  const rawPurpose = str(o.purpose, MAX_RICH);
  const out: HardnessFormState = {
    items: [],
    instrument: { ...def.instrument },
    summary: { ...def.summary },
    resultGroups: [],
    purpose: rawPurpose === LEGACY_PURPOSE_TEXT ? "" : rawPurpose,
    calibration: { ...def.calibration },
    referenceDocs: HARDNESS_REFERENCE_DOCUMENTS.map((d) => ({
      ...d, id: newHardnessRowId(),
    })),
    deletedReferenceDocs: [],
    personnel: [],
  };

  // 1. Item rows — the new unlimited list. Legacy reports stored a single
  //    `item` object; it becomes the first row (values preserved).
  if (Array.isArray(o.items)) {
    for (const it of o.items.slice(0, MAX_ROWS)) {
      out.items.push(itemRowFrom(it));
    }
  }
  if (out.items.length === 0) {
    const legacy = (o.item ?? null) as Record<string, unknown> | null;
    const legacyRow = legacy ? itemRowFrom(legacy) : null;
    if (legacyRow && (legacyRow.itemTagNo.trim() || legacyRow.itemDescription.trim() || legacyRow.itemMoc.trim())) {
      out.items.push(legacyRow);
    } else {
      out.items.push(blankItemRow());
    }
  }

  const instrument = (o.instrument ?? {}) as Record<string, unknown>;
  out.instrument = {
    makeModel: str(instrument.makeModel, 300),
    slNo: str(instrument.slNo, 200),
    type: str(instrument.type, 200),
    typeCustom: str(instrument.typeCustom, 300),
  };

  const summary = (o.summary ?? {}) as Record<string, unknown>;
  out.summary = {
    moc: str(summary.moc, 300),
    acceptanceCriteria: str(summary.acceptanceCriteria, 500),
    acceptanceValue: str(summary.acceptanceValue, 100),
    unit: str(summary.unit, 100),
    unitCustom: str(summary.unitCustom, 100),
  };

  // 4. Result groups — each joint keeps its own reading rows and ONE
  //    joint-level Result. Legacy groups (fixed triples + one group-level
  //    result) convert to per-reading rows; the legacy group result travels
  //    onto the FIRST reading row. Older per-reading Results migrate UP to
  //    the joint: the stored group result wins, otherwise the first
  //    non-empty reading result becomes the whole joint's shared result
  //    (saved reports keep their data; the per-row dropdown is gone).
  if (Array.isArray(o.resultGroups)) {
    for (const g of o.resultGroups.slice(0, MAX_GROUPS)) {
      const gg = (g ?? {}) as Record<string, unknown>;
      const legacyResult = str(gg.result, 20);
      let rows: HardnessReadingRow[] = [];
      if (Array.isArray(gg.readings)) {
        for (const r of gg.readings.slice(0, MAX_READINGS_PER_GROUP)) {
          const row = readingRowFrom(r);
          if (row) rows.push(row);
        }
      } else {
        rows = readingsBlockToRows(gg.readings);
      }
      if (rows.length === 0) rows = [blankReadingRow()];
      if (legacyResult && !rows[0].result) rows[0].result = legacyResult;
      const groupResult =
        legacyResult ||
        rows.map((r) => (r.result ?? "").trim()).find(Boolean) ||
        "";
      out.resultGroups.push({
        id: str(gg.id, 60) || newHardnessRowId(),
        slNo: str(gg.slNo, 100),
        description: str(gg.description, 300),
        jointNo: str(gg.jointNo, 200),
        result: groupResult,
        readings: rows,
      });
    }
  }
  if (out.resultGroups.length === 0) {
    out.resultGroups = [blankResultGroup()];
  }

  const calibration = (o.calibration ?? {}) as Record<string, unknown>;
  out.calibration = {
    calibrationStandard: str(calibration.calibrationStandard, 400),
    calibration: str(calibration.calibration, 400),
    acceptanceCriteria: str(calibration.acceptanceCriteria, 400),
  };

  // 7. Reference Standards — a saved dynamic list REPLACES the seed whole
  //    (entries the user removed stay removed; nothing is appended — the
  //    seed is only the starting point for reports that never stored the
  //    field). Every entry is plain {title, description} strings.
  if (Array.isArray(o.referenceDocs)) {
    out.referenceDocs = o.referenceDocs.slice(0, 30).map((d) => {
      const dd = (d ?? {}) as Record<string, unknown>;
      return {
        id: str(dd.id, 60) || newHardnessRowId(), // pre-id reports get ids now
        title: str(dd.title, 300),
        description: str(dd.description, 1000),
      };
    });
  }
  // Deleted reference standards — restored only when the user asks; the pool
  // travels with the report so deletion survives save / reopen. Each entry
  // keeps its title, description and the position it was deleted from.
  if (Array.isArray(o.deletedReferenceDocs)) {
    for (const d of o.deletedReferenceDocs.slice(0, 60)) {
      const dd = (d ?? {}) as Record<string, unknown>;
      const from = Number(dd.deletedFrom);
      out.deletedReferenceDocs.push({
        id: str(dd.id, 60) || newHardnessRowId(),
        title: str(dd.title, 300),
        description: str(dd.description, 1000),
        deletedFrom: Number.isFinite(from) && from >= 0 ? Math.floor(from) : undefined,
      });
    }
  }

  // 8. Personnel — every row is blank and editable; nothing is prefilled and
  //    nothing is dropped (what the user sees is what prints). At least one
  //    blank row always exists.
  if (Array.isArray(o.personnel)) {
    for (const p of o.personnel.slice(0, MAX_ROWS)) {
      const pp = (p ?? {}) as Record<string, unknown>;
      out.personnel.push({
        id: str(pp.id, 60) || newHardnessRowId(),
        name: str(pp.name, 200),
        position: str(pp.position, 200),
        qualification: str(pp.qualification, 1000),
      });
    }
  }
  if (out.personnel.length === 0) {
    out.personnel = [blankPersonnelRow()];
  }

  return out;
}

// Reviewed-by defaults are available for future use (the Hardness report has
// no front-page sign-off block per the client's no-cover instruction) —
// imported so the constant stays aligned with the other modules.
export const HARDNESS_REVIEWED_BY = { name: REVIEWED_BY_NAME, designation: REVIEWED_BY_DESIGNATION };
