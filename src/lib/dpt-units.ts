// Shared unit formatting for the DPT (Dye Penetrant Testing) reports —
// Vessel, Piping and Tank.
//
// Values are STORED exactly as entered (a clean "56" stays "56" in the
// database). Units are appended only at DISPLAY time: as a suffix hint in
// the form input, and as text in the report preview and the downloaded
// PDF. A stored value that already contains non-numeric text (e.g.
// "56 mm", "1000 Lux", "Nil", "approx 5 min") is never modified, so a
// unit can never be appended twice ("56 mm mm" is impossible). Decimal
// values are preserved ("1.5" → "1.5 mm").

/** True when the trimmed value is a plain (possibly decimal) number. */
export function isBareNumber(value: string): boolean {
  return /^-?\d+(\.\d+)?$/.test(value.trim());
}

/**
 * Append `unit` to `value` for display. Empty stays empty (callers render
 * their own placeholder / "—"). Pure numbers get the unit appended;
 * anything that already carries text (its own unit, "Nil", remarks…) is
 * returned unchanged.
 */
/**
 * Display value for the "Type of Weld" column/field. When the user picked
 * "Other" and typed a custom weld type, the custom text is shown INSTEAD of
 * the literal "Other" (in the form table, the report preview and the
 * downloaded PDF). Falls back to the raw selection so nothing is hidden.
 */
export function displayWeldType(
  weldType: string | null | undefined,
  customWeldType: string | null | undefined,
): string {
  const wt = (weldType ?? "").trim();
  const custom = (customWeldType ?? "").trim();
  if (wt === "Other" && custom !== "") return custom;
  return wt;
}

export function formatWithUnit(
  value: string | null | undefined,
  unit: string,
): string {
  const v = (value ?? "").trim();
  if (v === "") return "";
  if (isBareNumber(v)) return `${v} ${unit}`;
  return v;
}
