// Metro DPT / MPT examination-results column model — the single source of
// truth shared by the form editor (× icons), the detail preview and the PDF
// generator (src/lib/pdf/metro-report.ts). Column `key`s are the row-field
// names used in formState.rows, so one hidden-columns list drives all three
// renderings and removed columns never delete the underlying row data.

export interface MetroResultCol {
  /** Row field key in formState.rows (also the PDF column key). */
  key: string;
  /** Column heading as shown in the form editor / preview. */
  label: string;
  /** True → the form editor shows an × icon on this column heading. */
  removable?: boolean;
}

/** Metro DPT examination-results columns (order = table column order). */
export const METRO_DPT_RESULT_COLS: MetroResultCol[] = [
  { key: "walerLevel", label: "Waler Level", removable: true },
  { key: "strutId", label: "Strut ID", removable: true },
  { key: "qty", label: "Qty", removable: true },
  { key: "description", label: "Description" },
  { key: "type", label: "Type" },
  { key: "moc", label: "MOC" },
  { key: "result", label: "Result" },
  { key: "remarks", label: "Remarks" },
];

/** Metro MPT examination-results columns (order = table column order). */
export const METRO_MPT_RESULT_COLS: MetroResultCol[] = [
  { key: "strutId", label: "Strut ID", removable: true },
  { key: "partNo", label: "Part No.", removable: true },
  { key: "description", label: "Description" },
  { key: "type", label: "Type" },
  { key: "moc", label: "MOC" },
  { key: "joint", label: "Joint" },
  { key: "meter", label: "Meter" },
  { key: "result", label: "Result" },
  { key: "remarks", label: "Remarks" },
];

/** Keys that the × icon may hide (DPT: Waler Level/Strut ID/Qty, MPT: Strut ID/Part No.). */
export const METRO_REMOVABLE_RESULT_KEYS = new Set(
  [...METRO_DPT_RESULT_COLS, ...METRO_MPT_RESULT_COLS]
    .filter((c) => c.removable)
    .map((c) => c.key),
);

/** Read the hidden-column key list from a report formState object. */
export function readHiddenResultCols(state: Record<string, unknown> | null | undefined): string[] {
  const raw = state?.hiddenResultColumns;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((k): k is string => typeof k === "string" && METRO_REMOVABLE_RESULT_KEYS.has(k))
    .filter((k, i, a) => a.indexOf(k) === i);
}

/** Columns of `cols` that are not hidden — form / preview / PDF all filter through this. */
export function visibleResultCols(cols: MetroResultCol[], hidden: string[]): MetroResultCol[] {
  return cols.filter((c) => !hidden.includes(c.key));
}
