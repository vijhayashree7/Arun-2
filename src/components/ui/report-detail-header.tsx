"use client";

import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

/**
 * Shared report detail header — the ONE standardized top bar for every
 * report type (Piping / Vessel / Tank / Metro) on both portals, matching
 * the supplied design reference:
 *
 *   Row 1: [← Back to list]                    [Download PDF] [Edit] [Submit for Review]
 *   Row 2: [Vessel MPT] [Draft]                ← type badge (orange outline) + status badge
 *
 * Action buttons are passed as `children` (they vary by role and report
 * status) and should use the shared design family:
 * - primary actions (Edit / Submit for Review / Approve): `variant="default"`
 *   (dark-navy `--primary`) at the default size
 * - secondary actions (Download PDF / Revise / Return): `variant="outline"`
 * All actions render in one wrapping horizontal row aligned right.
 */

// Canonical report name: equipment category + inspection type.
export const REPORT_TYPE_NAME: Record<string, string> = {
  PIPELINE_THICKNESS: "Piping UT Thickness",
  PIPELINE_WELD_SCAN: "Piping Weld Scan",
  PIPELINE_DPT: "Piping DPT",
  PIPELINE_MPT: "Piping MPT",
  PIPELINE_VISUAL: "Piping Visual",
  PIPELINE_CONDITION: "Piping Condition",
  VESSEL_UTM: "Vessel UT Thickness",
  VESSEL_WELD_SCAN: "Vessel Weld Scan",
  VESSEL_DPT: "Vessel DPT",
  VESSEL_MPT: "Vessel MPT",
  TANK_UTM: "Tank UT Thickness",
  TANK_WELD_SCAN: "Tank Weld Scan",
  TANK_DPT: "Tank DPT",
  TANK_MPT: "Tank MPT",
  METRO_MPT: "Metro MPT",
  METRO_DPT: "Metro DPT",
  METRO_UT: "Metro UT",
  METRO_WPQT: "Metro WPQT",
  VESSEL_UT: "UT (GOV) — Vessel UT",
  PIPING_UT: "UT (GOV) — Piping UT",
  // RLA (Remaining Life Assessment) — the former RLE module renamed per
  // the client correction; the stored type string stays "RLE".
  RLE: "RLA (Remaining Life Assessment)",
  // The original RLA wizard module's stored type — same display name so
  // every Remaining Life report presents as RLA.
  RLA_FIRST_PAGE: "RLA (Remaining Life Assessment)",
  // Borescope Inspection Report — eleventh main category (independent
  // module; the stored type string stays "BORES").
  BORES: "Borescope Inspection",
};

// Canonical status badge colours (existing app palette).
export const STATUS_BADGE_CLASS: Record<string, string> = {
  Draft: "border-zinc-400 text-zinc-600",
  "Submitted for Review": "border-blue-500 text-blue-700",
  "Returned for Revision": "border-red-500 text-red-700",
  Approved: "border-emerald-500 text-emerald-700",
  "Changes Pending Review": "border-amber-500 text-amber-700",
  Superseded: "border-zinc-400 text-zinc-500",
};

export function ReportDetailHeader({
  onBack,
  reportType,
  status,
  revisionNumber,
  isDemo = false,
  reportNumber,
  children,
}: {
  onBack: () => void;
  reportType: string;
  status: string;
  revisionNumber?: number | null;
  isDemo?: boolean;
  reportNumber?: string;
  children?: ReactNode;
}) {
  const typeName = REPORT_TYPE_NAME[reportType] ?? reportType;
  // MPT reports use the light-blue theme shared with the DPT reports;
  // every other type keeps its original badge colour.
  const isMptType = ["PIPELINE_MPT", "VESSEL_MPT", "TANK_MPT"].includes(reportType);
  return (
    <div className="sticky top-0 z-40 bg-background/95 backdrop-blur pb-3 border-b space-y-3">
      {/* Row 1 — back link (left) + action buttons (right, wrapping) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to list
        </Button>
        <div className="flex flex-wrap items-center gap-2.5">{children}</div>
      </div>
      {/* Row 2 — report type badge + status badge (left-aligned) */}
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant="outline"
          className={
            isMptType
              ? "rounded-lg border-[#1e3a5f]/40 px-3 py-1 text-xs font-medium text-[#1e3a5f]"
              : "rounded-lg border-orange-500 px-3 py-1 text-xs font-medium text-orange-600"
          }
        >
          {typeName}
        </Badge>
        <Badge
          variant="outline"
          className={`rounded-lg px-3 py-1 text-xs font-medium ${STATUS_BADGE_CLASS[status] ?? "border-zinc-400 text-zinc-600"}`}
        >
          {status}
        </Badge>
        {revisionNumber != null && revisionNumber > 1 ? (
          <Badge variant="outline" className="rounded-lg px-3 py-1 text-xs font-medium">
            Rev {revisionNumber}
          </Badge>
        ) : null}
        {isDemo ? (
          <Badge variant="outline" className="rounded-lg border-zinc-400 px-3 py-1 text-xs font-medium text-zinc-500">
            DEMO
          </Badge>
        ) : null}
        {reportNumber ? (
          <span className="ml-1 font-mono text-xs text-muted-foreground">{reportNumber}</span>
        ) : null}
      </div>
    </div>
  );
}
