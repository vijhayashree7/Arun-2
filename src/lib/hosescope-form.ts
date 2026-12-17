// ─── Hose Scope Inspection — form-state model ───
//
// TWELFTH main report module (alongside Piping / Vessel / Tank / Metro /
// VBT / ECT / RFET / Hardness / UT (GOV) / RLA / Borescope). Fully
// independent storage: the HoseScopeInspection table holds only the report
// identity + workflow columns; ALL report content lives in the `formState`
// JSON column (plain strings/numbers inside, never executable content) —
// the same storage model HardnessInspection / BorescopeInspection use. No
// other module's code, data or layout is touched.
//
// Structure (the standard ArunTech report workflow):
//   Page 1 — cover: report header (report number + client), ArunTech logo
//            (fixed) + client logo (auto from the existing client-logo
//            mapping), front-page details (client / equipment / inspection
//            details), the front-page inspection photograph and the
//            Prepared By / Reviewed By / Approved By sign-off block.
//   Page 2 — Hose Inspection Details table: UNLIMITED user-added rows
//            ("Add Row (+)", per-row remove). Numeric-only fields carry
//            digits (and a single decimal point) only — normalization
//            strips anything else server-side. Length keeps the FIXED
//            unit "m" (meters) beside the number; Bore Dia keeps "mm".
//   Page 3 — Tube Layout: exactly ONE replaceable image.
//   Pages 4+ — Inspection Photographs: the Piping / Vessel / Tank six-image
//            2×3 gallery with automatic sequential "Figure N" captions.

import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "./reviewed-by";

export const HOSE_SCOPE_REPORT_TYPE = "HOSE_SCOPE" as const;
export type HoseScopeReportType = typeof HOSE_SCOPE_REPORT_TYPE;

// Numeric-only fields: digits and one decimal point, nothing else. The
// editor enforces this on every keystroke AND on paste; the server-side
// normalizer below is the final guard (it silently strips invalid
// characters so a stale or hand-crafted payload can never smuggle letters
// into a measurement cell).
const NUMERIC_RE = /[^0-9.]/g;

/** Strip everything that is not a digit or a decimal point (and collapse
 *  multiple decimal points to the first). */
function numericOnly(v: unknown): string {
  const s = String(v ?? "").replace(NUMERIC_RE, "");
  const firstDot = s.indexOf(".");
  if (firstDot === -1) return s;
  return s.slice(0, firstDot + 1) + s.slice(firstDot + 1).replace(/\./g, "");
}

export interface HoseScopeSignOff {
  name: string;
  designation: string;
  date: string;
}

export interface HoseScopeRow {
  // Stable opaque id — adding / removing rows never relies on indices.
  id: string;
  tubeNo: string;     // numeric only (Tube number)
  serialNo: string;   // numeric only (Serial number)
  lengthM: string;    // numeric only — FIXED unit "m" (meters) beside it
  qty: string;        // numeric only (Quantity)
  boreDiaMm: string;  // numeric only — FIXED unit "mm" beside it
  result: string;     // Accepted / Rejected / Observation — free select
  remarks: string;    // free text
}

export interface HoseScopeFormState {
  // ── Front page (cover) details ──
  equipmentDescription: string; // Equipment details
  equipmentIdNo: string;
  unitName: string;
  serviceMedium: string;        // Inspection details
  hoseType: string;
  hoseSize: string;
  manufacturer: string;
  referenceStandard: string;

  // ── Cover sign-off (same block structure as the other ArunTech reports;
  //    signature scans live in the SIGN_* photo pools) ──
  signPrepared: HoseScopeSignOff;
  signReviewed: HoseScopeSignOff;
  signApproved: HoseScopeSignOff;

  // ── Page 2 — Hose Inspection Details rows (unlimited) ──
  rows: HoseScopeRow[];

  // ── Tube Layout / gallery notes ──
  tubeLayoutNote: string;
  photoNote: string;
}

function sign(name = "", designation = "", date = ""): HoseScopeSignOff {
  return { name, designation, date };
}

function newRow(id: string): HoseScopeRow {
  return { id, tubeNo: "", serialNo: "", lengthM: "", qty: "", boreDiaMm: "", result: "Accepted", remarks: "" };
}

function rid(): string {
  return `hsc-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

export function defaultHoseScopeFormState(): HoseScopeFormState {
  return {
    equipmentDescription: "",
    equipmentIdNo: "",
    unitName: "",
    serviceMedium: "",
    hoseType: "",
    hoseSize: "",
    manufacturer: "",
    referenceStandard: "",
    signPrepared: sign(),
    signReviewed: sign(REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION),
    signApproved: sign(),
    rows: [newRow(rid())],
    tubeLayoutNote: "",
    photoNote: "",
  };
}

const RESULTS = ["Accepted", "Rejected", "Observation", "Replaced"];

function normalizeSign(v: unknown): HoseScopeSignOff {
  const s = (v ?? {}) as Record<string, unknown>;
  return {
    name: String(s.name ?? "").slice(0, 120),
    designation: String(s.designation ?? "").slice(0, 120),
    date: String(s.date ?? "").slice(0, 40),
  };
}

function normalizeRow(v: unknown): HoseScopeRow {
  const r = (v ?? {}) as Record<string, unknown>;
  const result = String(r.result ?? "").trim();
  return {
    id: String(r.id ?? "") || rid(),
    tubeNo: numericOnly(r.tubeNo).slice(0, 20),
    serialNo: numericOnly(r.serialNo).slice(0, 40),
    lengthM: numericOnly(r.lengthM).slice(0, 12),
    qty: numericOnly(r.qty).slice(0, 8),
    boreDiaMm: numericOnly(r.boreDiaMm).slice(0, 12),
    result: RESULTS.includes(result) ? result : (result ? result.slice(0, 60) : ""),
    remarks: String(r.remarks ?? "").slice(0, 200),
  };
}

/**
 * Server-side normalizer — the PUT route runs every submitted formState
 * through this before persisting. Numeric-only cells are stripped of every
 * non-numeric character (letters can never reach the saved report or the
 * PDF, even from a hand-crafted request), text fields are length-capped,
 * at least one table row always exists, and unknown properties are dropped.
 */
export function normalizeHoseScopeFormState(v: unknown): HoseScopeFormState {
  const d = defaultHoseScopeFormState();
  const s = (v ?? {}) as Record<string, unknown>;
  const rowsRaw = Array.isArray(s.rows) ? s.rows : [];
  const rows = rowsRaw.slice(0, 500).map(normalizeRow);
  return {
    equipmentDescription: String(s.equipmentDescription ?? "").slice(0, 200),
    equipmentIdNo: String(s.equipmentIdNo ?? "").slice(0, 120),
    unitName: String(s.unitName ?? "").slice(0, 120),
    serviceMedium: String(s.serviceMedium ?? "").slice(0, 200),
    hoseType: String(s.hoseType ?? "").slice(0, 120),
    hoseSize: String(s.hoseSize ?? "").slice(0, 120),
    manufacturer: String(s.manufacturer ?? "").slice(0, 160),
    referenceStandard: String(s.referenceStandard ?? "").slice(0, 200),
    signPrepared: normalizeSign(s.signPrepared),
    signReviewed: normalizeSign(s.signReviewed),
    signApproved: normalizeSign(s.signApproved),
    rows: rows.length > 0 ? rows : d.rows,
    tubeLayoutNote: String(s.tubeLayoutNote ?? "").slice(0, 400),
    photoNote: String(s.photoNote ?? "").slice(0, 400),
  };
}

export { newRow as newHoseScopeRow, rid as newHoseScopeRowId, numericOnly as hoseScopeNumericOnly, RESULTS as HOSE_SCOPE_RESULT_OPTIONS };

// Re-declared as a zero-arg-capable creator for UI convenience: the id is
// generated when omitted.
export function makeHoseScopeRow(id?: string): HoseScopeRow {
  return newRow(id || rid());
}
