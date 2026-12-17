// ─── Report categories: THE single shared configuration ───
// Consumed by BOTH the sidebar "New Inspection Report" category menu
// (src/components/layout/sidebar.tsx) and the New Inspection Report
// selector page (pipeline-report-type-selector-view.tsx), so the two
// locations can never drift apart: every category in the sidebar is
// offered on the selector page with the same label, order and artwork.
//
// Ordering is the established application order (Piping → … → Tank RLA).
// `image` files live in public/images/report-categories/<key>.jpg — all
// thirteen share one visual system (deep navy industrial scene, cyan
// highlights, subject on the right, darker space on the left) so every
// card reads as one family. Report TYPE lists per category intentionally
// stay in the selector view (they carry the store's report-type codes).
import type { LucideIcon } from "lucide-react";
import {
  Workflow,
  Cylinder,
  Database,
  TrainFront,
  Grid2x2,
  AudioWaveform,
  Zap,
  Gauge,
  Waves,
  Hourglass,
  Search,
} from "lucide-react";

export type ReportCategoryKey =
  | "PIPING" | "VESSEL" | "TANK" | "METRO" | "VBT" | "ECT" | "RFET"
  | "HARDNESS" | "UTGOV" | "RLE" | "BORES" | "HOSE" | "TANKRLA";

export interface ReportCategory {
  key: ReportCategoryKey;
  /** Sidebar entry + card title. */
  label: string;
  /** Card sub-line — the report types inside the category. */
  subtitle: string;
  /** Icon component (lucide) shown on the category card. */
  icon: LucideIcon;
  /** Card background artwork (one per CATEGORY — every report-type card
      inside the category reuses the same image, never per-type art). */
  image: string;
}

const cat = (
  key: ReportCategoryKey,
  label: string,
  subtitle: string,
  icon: LucideIcon,
): ReportCategory => ({ key, label, subtitle, icon, image: `/images/report-categories/${key.toLowerCase()}.jpg` });

export const REPORT_CATEGORIES: readonly ReportCategory[] = [
  cat("PIPING", "Piping", "DPT · MPT · Weld Scan · UT Thickness", Workflow),
  cat("VESSEL", "Vessel", "DPT · MPT · Weld Scan · UT Thickness", Cylinder),
  cat("TANK", "Tank", "DPT · MPT · Weld Scan · UT Thickness", Database),
  cat("METRO", "Metro", "MPT · DPT · UT · WPQT", TrainFront),
  cat("VBT", "VBT", "Vacuum Box Testing", Grid2x2),
  cat("ECT", "ECT", "Eddy Current Testing", AudioWaveform),
  cat("RFET", "RFET", "Remote Field Electromagnetic Testing", Zap),
  cat("HARDNESS", "Hardness Testing", "Hardness Testing report", Gauge),
  cat("UTGOV", "UT (GOV)", "Vessel UT · Piping UT", Waves),
  cat("RLE", "RLA – Remaining Life Assessment", "Vessel · Tank · Piping", Hourglass),
  cat("BORES", "Borescope", "Borescope Inspection Report", Search),
];

/** Category lookup by key (null for unknown keys). */
export function reportCategoryByKey(key: string): ReportCategory | null {
  return REPORT_CATEGORIES.find((c) => c.key === key) ?? null;
}
