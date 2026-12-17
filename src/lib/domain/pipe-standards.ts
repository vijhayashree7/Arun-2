// Master pipe reference for the Piping UT section — the client's
// "STEEL PIPES - PIPE SCHEDULE CHART" (uploaded photo), transcribed
// cell-by-cell from high-resolution crops and verified column by column.
// THE CHART IS THE SINGLE SOURCE OF TRUTH:
//   - every wall thickness below is taken EXACTLY as printed, including
//     where it deviates from published ASME tables;
//   - where the chart prints "-" (no value) there is NO reference row, so
//     that size/schedule combination is simply not offered (a saved UT row
//     that still references it shows the UNSUPPORTED badge);
//   - NPS sizes keep the chart's fractional format ("1/2", "1 1/4", …) —
//     never converted to decimals for display;
//   - schedule columns are exactly the chart's 13: 10, 20, 30, STD, 40,
//     60, XS, 80, 100, 120, 140, 160, XXS.
// The old B36.19M stainless demo set is retired — it is not part of the
// chart. Column order everywhere follows the chart.

export interface PipeStandardSeed {
  standard: string;       // "ASME B36.10M"
  edition: string;
  nominalSizeInch: string;
  nominalSizeMm: number;  // outside diameter in mm (chart O.D. mm column)
  dn: string;             // chart N.D. column ("DN50" style, "–" if not given)
  schedule: string;
  wallThicknessMm: number;
  oD_mm?: number;
}

/** The 13 schedule columns of the reference chart, in chart order. */
export const PIPE_CHART_SCHEDULES = [
  "SCH 10", "SCH 20", "SCH 30", "STD", "SCH 40", "SCH 60", "XS",
  "SCH 80", "SCH 100", "SCH 120", "SCH 140", "SCH 160", "XXS",
] as const;

/** "SCH 40" → "Schedule 40"; STD / XS / XXS kept as printed. */
export function pipeScheduleLabel(schedule: string): string {
  const m = /^SCH (\d+)$/.exec(schedule);
  return m ? `Schedule ${m[1]}` : schedule;
}

/** Numeric NPS for ordering only ("2" → 2, "1/2" → 0.5, "1 1/4" → 1.25). */
export function pipeSizeValue(sizeInch: string): number | null {
  const t = sizeInch.trim();
  if (!t) return null;
  let sum = 0;
  let ok = false;
  for (const part of t.split(/\s+/)) {
    if (part.includes("/")) {
      const [a, b] = part.split("/").map(Number);
      if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
      sum += a / b;
      ok = true;
    } else {
      const n = Number(part);
      if (!Number.isFinite(n)) return null;
      sum += n;
      ok = true;
    }
  }
  return ok ? sum : null;
}

// ── Display formatting (shared by every UT module) ──
// The client's formatting rule: pipe sizes display in the chart's
// FRACTIONAL format with the actual double-prime inch symbol ″ (U+2033) —
// never the ASCII quotation mark ("), never decimal conversion; fractions
// such as "1/2", "3/4" and "1 1/2" are preserved EXACTLY.

/** The inch symbol displayed after every pipe size (U+2033). */
export const PIPE_INCH_MARK = "\u2033"; // ″

/**
 * Vulgar (single-character) fraction glyphs for the chart's fractional
 * sizes — the client's display rule: pipe sizes show REAL fraction
 * characters, never slash notation ("1/2" renders as "½"). Keys cover the
 * single-digit eighths plus the thirds/sixths; anything unmapped keeps its
 * original slash text. Display-only — stored values are never rewritten.
 */
const PIPE_VULGAR_FRACTIONS: Record<string, string> = {
  "1/8": "\u215B", // ⅛
  "1/4": "\u00BC", // ¼
  "3/8": "\u215C", // ⅜
  "1/2": "\u00BD", // ½
  "5/8": "\u215D", // ⅝
  "3/4": "\u00BE", // ¾
  "7/8": "\u215E", // ⅞
  "1/3": "\u2153", // ⅓
  "2/3": "\u2154", // ⅔
  "1/6": "\u2159", // ⅙
  "5/6": "\u215A", // ⅚
};

/**
 * Display label for a stored NPS string with REAL fraction glyphs and the
 * ″ inch mark: "1/2" → "½″", "1 1/4" → "1¼″", "2 1/2" → "2½″". The
 * integer part and the vulgar fraction join WITHOUT a space (the chart's
 * "1 1/4" reads as one value). Stored values are NEVER rewritten — this is
 * display-only. Legacy values that already carry a trailing inch mark
 * (ASCII " or a look-alike) are normalised to the canonical ″ form;
 * anything that is not a parseable pipe size (e.g. "24 in.") passes
 * through unchanged.
 */
export function pipeSizeLabel(sizeInch: string): string {
  const raw = String(sizeInch ?? "").trim();
  if (!raw) return "";
  const clean = raw.replace(/["\u2033\u02dd\uff02\s]+$/u, "");
  if (!clean || pipeSizeValue(clean) === null) return raw;
  // Swap every fractional token for its vulgar glyph ("1 1/4" → "1¼");
  // unmapped fractions keep their slash text so nothing is lost.
  const vulgar = clean
    .split(/\s+/)
    .map((part) => PIPE_VULGAR_FRACTIONS[part] ?? part)
    .join("");
  return `${vulgar}${PIPE_INCH_MARK}`;
}

/**
 * Outside diameter (mm) for an NPS from the chart, or null when the size
 * is not a chart row. Lets the "Dia mm (inch)" surfaces populate the OD
 * automatically from the same single source as the wall thicknesses.
 */
export function pipeODmm(sizeInch: string): number | null {
  const raw = String(sizeInch ?? "").trim().replace(/["\u2033\u02dd\uff02\s]+$/u, "");
  const row = CHART_ROWS.find(([nps]) => nps === raw);
  return row ? row[2] : null;
}

/**
 * Display text for a "Dia mm (inch)" cell: the chart's outside diameter
 * plus the fraction-formatted NPS — "88.9 mm (3″)". When the size has no
 * chart row (legacy value), only the size label is shown.
 */
export function pipeDiaDisplay(sizeInch: string): string {
  const label = pipeSizeLabel(sizeInch);
  if (!label) return "";
  const od = pipeODmm(sizeInch);
  return od !== null ? `${od} mm (${label})` : label;
}

// ── the chart, one row per NPS, walls in PIPE_CHART_SCHEDULES order ──
// [NPS, N.D., O.D. mm, [10, 20, 30, STD, 40, 60, XS, 80, 100, 120, 140, 160, XXS]]
// null = the chart prints "-" for that cell.
const CHART_ROWS: ReadonlyArray<readonly [
  string, string, number,
  ReadonlyArray<number | null>, // 13 values, chart column order
]> = [
  ["1/8",   "–",      10.3,  [1.24, null, 1.45, 1.73, 1.73, null, 2.41, 2.41, null, null, null, null, null]],
  ["1/4",   "DN6",    13.7,  [1.65, null, 1.85, 2.24, 2.24, null, 3.02, 3.02, null, null, null, null, null]],
  ["3/8",   "DN10",   17.1,  [1.65, null, 1.85, 2.31, 2.31, null, 3.2,  3.2,  null, null, null, null, null]],
  ["1/2",   "DN15",   21.34, [2.11, null, 2.41, 2.77, 2.77, null, 3.73, 3.73, null, null, null, 4.77, 7.47]],
  ["3/4",   "DN20",   26.67, [2.11, null, 2.41, 2.87, 2.87, null, 3.91, 3.91, null, null, null, 5.56, 7.82]],
  ["1",     "DN25",   33.4,  [2.77, null, 2.90, 3.38, 3.38, null, 4.55, 4.55, null, null, null, 6.35, 9.09]],
  ["1 1/4", "DN32",   42.16, [2.77, null, 2.97, 3.56, 3.56, null, 4.85, 4.85, null, null, null, 6.35, 9.70]],
  ["1 1/2", "DN40",   48.26, [2.77, null, 3.18, 3.68, 3.68, null, 5.08, 5.08, null, null, null, 7.14, 10.16]],
  ["2",     "DN50",   60.32, [2.77, null, 3.18, 3.91, 3.91, null, 5.54, 5.54, null, null, null, 8.74, 11.07]],
  ["2 1/2", "DN65",   73.02, [3.05, null, 4.78, 5.16, 5.16, null, 7.01, 7.01, null, null, null, 9.52, 14.02]],
  ["3",     "DN80",   88.9,  [3.05, null, 4.78, 5.49, 5.49, null, 7.62, 7.62, null, null, null, 11.12, 15.24]],
  ["3 1/2", "DN90",   101.6, [3.05, null, 4.78, 5.74, 5.74, null, 8.08, 8.08, null, null, null, null, 16.15]],
  ["4",     "DN100",  114.3, [3.05, null, 4.78, 6.02, 6.02, null, 8.56, 8.56, null, 11.12, null, 13.49, 17.12]],
  ["5",     "DN125",  141.3, [3.40, null, null, 6.55, 6.55, null, 9.52, 9.52, null, 12.7,  null, 15.87, 19.05]],
  ["6",     "DN150",  168.3, [3.40, null, null, 7.11, 7.11, null, 10.97, 10.97, null, 14.27, null, 18.26, 21.95]],
  ["8",     "DN200",  219.1, [3.76, 6.35, 7.04, 8.18, 8.18, 10.31, 12.7, 12.7, 15.08, 18.26, 20.63, 23.01, 22.22]],
  ["10",    "DN250",  273,   [4.19, 6.35, 7.80, 9.27, 9.27, 12.7, 12.7, 15.08, 18.26, 21.44, 25.4, 28.57, 25.4]],
  ["12",    "DN300",  323.9, [4.57, 6.35, 8.38, 9.52, 10.31, 14.27, 12.7, 17.47, 21.44, 25.4, 28.57, 33.32, 25.4]],
  ["14",    "DN350",  355.6, [6.35, 7.92, 9.53, 9.52, 11.12, 15.09, 12.7, 19.05, 23.82, 27.79, 31.75, 35.71, null]],
  ["16",    "DN400",  406.4, [6.35, 7.92, 9.53, 9.52, 12.7, 16.66, 12.7, 21.44, 26.19, 30.96, 36.52, 40.49, null]],
  ["18",    "DN450",  457.2, [6.35, 7.92, 11.13, 9.52, 14.27, 19.05, 12.7, 23.82, 29.36, 34.92, 39.67, 45.24, null]],
  ["20",    "DN500",  508,   [6.35, 9.53, 12.70, 9.52, 15.08, 20.62, 12.7, 26.19, 32.54, 38.1, 44.45, 50.01, null]],
  ["22",    "DN550",  558.8, [6.35, 9.53, 12.70, 9.52, 15.87, 22.22, 12.7, 28.57, 34.92, 41.27, 47.62, 53.97, null]],
  ["24",    "DN600",  609.6, [6.35, 9.53, 12.70, 9.52, 17.47, 24.61, 12.7, 30.96, 38.89, 46.02, 52.37, 59.54, null]],
  ["26",    "DN650",  660.4, [7.92, 12.70, null, 9.52, null, null, 12.7, null, null, null, null, null, null]],
  ["28",    "DN700",  711.2, [7.92, 12.70, 15.88, 9.52, null, null, 12.7, null, null, null, null, null, null]],
  ["30",    "DN750",  762,   [7.92, 12.70, 15.88, 9.52, null, null, 12.7, null, null, null, null, null, null]],
  ["32",    "DN800",  812.8, [7.92, 12.70, 15.88, 9.52, 17.47, null, 12.7, null, null, null, null, null, null]],
  ["34",    "DN850",  863.6, [7.92, 12.70, 15.88, 9.52, 17.47, null, 12.7, null, null, null, null, null, null]],
  ["36",    "DN900",  914.4, [7.92, 12.70, 15.88, 9.52, 19.05, null, 12.7, null, null, null, null, null, null]],
  ["40",    "DN1000", 1016,  [null, null, null, 9.53, null, null, 12.7, null, null, null, null, null, null]],
];

/** Expand the chart rows into PipeStandard seed objects (one per printed cell). */
export const PIPE_CHART_SEED: PipeStandardSeed[] = [];
for (const [sizeInch, dn, odMm, walls] of CHART_ROWS) {
  PIPE_CHART_SCHEDULES.forEach((schedule, i) => {
    const w = walls[i];
    if (w === null || w === undefined) return; // the chart prints "-" here
    PIPE_CHART_SEED.push({
      standard: "ASME B36.10M",
      edition: "2018",
      nominalSizeInch: sizeInch,
      nominalSizeMm: odMm,
      dn,
      schedule,
      wallThicknessMm: w,
      oD_mm: odMm,
    });
  });
}

// Backwards-compatible aliases (scripts/seed-pipeline.ts,
// scripts/sync-pipe-standards.ts). The chart replaces the old demo seeds.
export const ASME_B36_10M_SEED = PIPE_CHART_SEED;
export const ASME_B36_19M_SEED: PipeStandardSeed[] = [];

// Default component types as required by the spec.
export const COMPONENT_TYPES_SEED = [
  { code: "PIPE",    label: "Pipe",    sortOrder: 0 },
  { code: "ELBOW",   label: "Elbow",   sortOrder: 1 },
  { code: "TEE",     label: "Tee",     sortOrder: 2 },
  { code: "REDUCER", label: "Reducer", sortOrder: 3 },
  { code: "FLANGE",  label: "Flange",  sortOrder: 4 },
  { code: "OTHER",   label: "Other",   sortOrder: 99 },
];

// Coromandel International Limited — publicly listed plant locations.
// Source: company public website / annual report. These are CITY-LEVEL
// location records only — no internal plant-unit names, equipment IDs,
// dimensions, inspection records, or operational status are invented.
// Treat as initial DEMO DATA that an admin can edit.
export const COROMANDEL_LOCATIONS = [
  "Visakhapatnam",
  "Kakinada",
  "Ennore",
  "Ranipet",
  "Thyagavalli",
  "Ankleshwar",
  "Dahej",
  "Sarigam",
  "Nandesari",
  "Jammu",
  "Udaipur",
  "Kota",
  "Nimrani",
  "Hospet/Munirabad",
  "Raebareli",
  "Pali",
];

// Default example pipeline-configuration values per the user's spec.
export const COROMANDEL_DEFAULT_PIPELINE = {
  location: "Chennai",
  plantName: "Ennore Fertilizer Unit",
  pipelineDescription: "2-inch water pipeline, top pipe rack, west side",
  moc: "Carbon Steel",
  applicableStandard: "ASME B36.10M",
  standardEdition: "2018",
};
