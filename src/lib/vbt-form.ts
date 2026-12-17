// ─── VBT (Vacuum Box Testing) shared form model ───
// One shape per report, stored as JSON in VbtInspection.formState (string).
// Pure module: shared by the browser form, the API normalizer and the
// PDF / Word renderers (same pattern as metro-form.ts).
//
// Reconstruction note: the original file was lost in a sandbox data loss
// (never committed). Rebuilt from every usage site — the form view, API
// routes, and both renderers — and the option values below are taken from
// REAL values stored in saved VBT reports (no invented entries). Every
// dropdown also carries a Custom escape (VbtSelect adds it), so any legacy
// value outside these lists still loads and prints verbatim.

// ─── Option sets (dropdowns; the Custom escape is added by VbtSelect) ───

export const VBT_LOCATION_OPTIONS = ["Sketch Plates", "Annular Plates", "Corner Joint"];
export const VBT_JOINT_OPTIONS = ["Butt Joint", "Lap Joint", "Corner Joint"];
export const VBT_WELD_OPTIONS = ["Butt Weld", "Fillet Weld"];
export const VBT_VACUUM_BOX_TYPE_OPTIONS = ["Flat Type", "Corner Type - Fabricated"];
export const VBT_TEST_MEDIUM_OPTIONS = ["Detergent Liquid"];
export const VBT_ACCEPTANCE_OPTIONS = ["No Bubbles accepted"];
export const VBT_TYPE_OF_CONSTRUCTION_OPTIONS = ["Above Ground - Vertical Type"];

// ─── Row shapes ───

/** One Test Locations row (grouped printing in the PDF — see vbt-report.ts). */
export interface VbtJointWeldRow {
  id: string;
  location: string;
  joint: string;
  weld: string;
}

/** One Reference Standards row. */
export interface VbtStandardRow {
  id: string;
  code: string;
  description: string;
}

/** One Inspection Activities row. */
export interface VbtActivityRow {
  id: string;
  label: string;
}

/** Prepared / Reviewed / Approved sign-off block. */
export interface VbtSignBlock {
  name: string;
  designation: string;
  date: string;
}

/**
 * Tank Technical Details — free-form keyed strings rendered from the view's
 * local techLabels list (item, tankNo, tankDescription, tankDiameter,
 * tankHeight, capacity, material, bottomPlateThickness, noOfAnnularPlates,
 * noOfSketchPlates, noOfWeldsForFlatTest, totalLengthOfWeldsFlat,
 * totalLengthOfWeldsCorner, typeOfConstruction).
 */
export type VbtTechnical = Record<string, string>;

// ─── Form-state shape ───

export interface VbtFormState {
  // Header-ish fields (mirrored read-only from the Report Header where noted)
  tankName: string;
  tankNo: string;
  unit: string;
  // Test parameters
  testPressure: string;
  testMedium: string;
  typeOfVacuumBoxUsed: string;
  testSurfaceTemperature: string;
  durationOfTest: string;
  pressureGaugeSerialNo: string;
  pressureGaugeCalDue: string;
  vacuumBoxFlatSerial: string;
  vacuumBoxFlatCalDue: string;
  vacuumBoxCornerSerial: string;
  vacuumBoxCornerCalDue: string;
  acceptanceCriteria: string;
  // Narrative blocks
  results: string;
  observations: string;
  technical: VbtTechnical;
  // Tables
  jointWeldRows: VbtJointWeldRow[];
  standards: VbtStandardRow[];
  activities: VbtActivityRow[];
  // Touched flags (set when the user edits a seeded list — used by the
  // renderers to decide how to print reference tables)
  standardsTouched: boolean;
  activitiesTouched: boolean;
  // Sign-off
  signPrepared: VbtSignBlock;
  signReviewed: VbtSignBlock;
  signApproved: VbtSignBlock;
}

// ─── Defaults ───

function uid(): string {
  return `vbt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Unique id for a new VBT table row (standards / activities / locations). */
export function newVbtRowId(): string {
  return uid();
}

/**
 * Canonical keys of the Tank Technical Details record, in form order.
 * Single source of truth shared by the defaults and the normalizer, so
 * `form.technical[key]` is ALWAYS a string — a missing key used to crash
 * step 2 (VbtUnitInput called `.trim()` on undefined).
 */
export const VBT_TECH_KEYS = [
  "item",
  "tankNo",
  "tankDescription",
  "tankDiameter",
  "tankHeight",
  "capacity",
  "material",
  "bottomPlateThickness",
  "noOfAnnularPlates",
  "noOfSketchPlates",
  "noOfWeldsForFlatTest",
  "totalLengthOfWeldsFlat",
  "totalLengthOfWeldsCorner",
  "typeOfConstruction",
] as const;

/** Technical details record with every canonical key materialized as a string. */
export function defaultVbtTechnical(): VbtTechnical {
  const t: Record<string, string> = {};
  for (const k of VBT_TECH_KEYS) t[k] = "";
  return t;
}

function emptySignBlock(): VbtSignBlock {
  return { name: "", designation: "", date: "" };
}

function emptyJointWeldRow(): VbtJointWeldRow {
  return { id: uid(), location: "", joint: "", weld: "" };
}

export function defaultVbtFormState(): VbtFormState {
  return {
    tankName: "",
    tankNo: "",
    unit: "",
    testPressure: "",
    testMedium: "",
    typeOfVacuumBoxUsed: "",
    testSurfaceTemperature: "",
    durationOfTest: "",
    pressureGaugeSerialNo: "",
    pressureGaugeCalDue: "",
    vacuumBoxFlatSerial: "",
    vacuumBoxFlatCalDue: "",
    vacuumBoxCornerSerial: "",
    vacuumBoxCornerCalDue: "",
    acceptanceCriteria: "",
    results: "",
    observations: "",
    technical: defaultVbtTechnical(),
    jointWeldRows: [],
    standards: [],
    activities: [],
    standardsTouched: false,
    activitiesTouched: false,
    signPrepared: emptySignBlock(),
    signReviewed: emptySignBlock(),
    signApproved: emptySignBlock(),
  };
}

// ─── Normalization (server-side safety + legacy-value tolerance) ───

function asTrimmedString(v: unknown, max = 5000): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v.slice(0, max);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}

function normalizeSignBlock(v: unknown): VbtSignBlock {
  const base = emptySignBlock();
  if (!v || typeof v !== "object" || Array.isArray(v)) return base;
  const rec = v as Record<string, unknown>;
  return {
    name: asTrimmedString(rec.name, 200),
    designation: asTrimmedString(rec.designation, 200),
    date: asTrimmedString(rec.date, 40),
  };
}

/**
 * Validate / normalize an incoming formState (parsed JSON object, string or
 * null) into a complete VbtFormState. Unknown keys are dropped by
 * construction; malformed rows are sanitized instead of rejected, so every
 * legacy report keeps loading and rendering exactly as saved.
 */
export function normalizeVbtFormState(raw: unknown): VbtFormState {
  const base = defaultVbtFormState() as unknown as Record<string, unknown>;
  let rec: Record<string, unknown> | null = null;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    rec = raw as Record<string, unknown>;
  } else if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) rec = parsed as Record<string, unknown>;
    } catch { /* fall through with defaults */ }
  }
  if (!rec) return base as unknown as VbtFormState;

  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(rec)) {
    if (!(k in out)) continue;
    switch (k) {
      case "jointWeldRows": {
        if (Array.isArray(v)) {
          out[k] = v
            .filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x))
            .map((x) => ({
              id: asTrimmedString(x.id, 60) || uid(),
              location: asTrimmedString(x.location, 200),
              joint: asTrimmedString(x.joint, 200),
              weld: asTrimmedString(x.weld, 200),
            }))
            .slice(0, 500);
        }
        break;
      }
      case "standards": {
        if (Array.isArray(v)) {
          out[k] = v
            .filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x))
            .map((x) => ({
              id: asTrimmedString(x.id, 60) || uid(),
              code: asTrimmedString(x.code, 200),
              description: asTrimmedString(x.description, 500),
            }))
            .slice(0, 100);
        }
        break;
      }
      case "activities": {
        if (Array.isArray(v)) {
          out[k] = v
            .filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x))
            .map((x) => ({
              id: asTrimmedString(x.id, 60) || uid(),
              label: asTrimmedString(x.label, 500),
            }))
            .slice(0, 100);
        }
        break;
      }
      case "standardsTouched":
      case "activitiesTouched": {
        if (typeof v === "boolean") out[k] = v;
        else if (v === "true") out[k] = true;
        else if (v === "false") out[k] = false;
        break;
      }
      case "technical": {
        if (v && typeof v === "object" && !Array.isArray(v)) {
          const merged: Record<string, string> = { ...(out[k] as Record<string, string>) };
          for (const [tk, tv] of Object.entries(v as Record<string, unknown>)) {
            merged[tk] = asTrimmedString(tv, 500);
          }
          // Materialize every canonical key so the view never reads an
          // undefined technical value (step-2 crash class).
          for (const tk of VBT_TECH_KEYS) {
            if (merged[tk] === undefined) merged[tk] = "";
          }
          out[k] = merged;
        } else {
          // Missing / malformed technical block → still fully materialized.
          out[k] = defaultVbtTechnical();
        }
        break;
      }
      case "signPrepared":
      case "signReviewed":
      case "signApproved": {
        out[k] = normalizeSignBlock(v);
        break;
      }
      default: {
        // Plain string fields (numbers / booleans coerce to their string form
        // so legacy payloads with numeric thickness values keep rendering).
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || v === null) {
          out[k] = asTrimmedString(v);
        }
        break;
      }
    }
  }
  return out as unknown as VbtFormState;
}
