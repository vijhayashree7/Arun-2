"use client";

import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Gauge,
  Grid2x2,
  Droplet,
  Magnet,
  Zap,
  ChevronRight,
  Cylinder,
  Database,
  Workflow,
  MoveHorizontal,
  MoveVertical,
  AudioWaveform,
  FileCheck2,
  Hourglass,
  Search,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useAppStore, type PipelineReportType, type EquipmentType } from "@/lib/store";
import type { MetroReportType } from "@/lib/metro-form";
import { UT_GOV_VESSEL, UT_GOV_PIPING, type UtGovReportType } from "@/lib/ut-gov-form";
// THE SHARED category configuration (also consumed by the sidebar) — the
// New Inspection Report page renders its Stage-1 category cards and the
// per-category card artwork straight from this single source of truth.
import { REPORT_CATEGORIES, reportCategoryByKey } from "@/lib/report-categories";

// One option card in the selector. Options are deliberately minimal —
// title + short subtitle only, no long explanatory paragraphs.
interface TypeOption {
  type: PipelineReportType;
  title: string;
  subtitle: string;
  icon: React.ElementType;
  /** Optional per-option accent (falls back to the shared pastel palette). */
  accent?: string;
  /** When true, the option is shown but not yet implemented. */
  comingSoon?: boolean;
}

// Part 13 — application-wide standardisation, updated by the client's
// navigation redesign: the selection screens use ONE clean professional
// pastel palette (light blue, muted lavender, soft mint, pale grey and
// other subtle shades). Light backgrounds, subtle borders, dark readable
// text, soft shadows on hover. Report forms/tables are NOT touched —
// this only styles the selection cards.
const PASTEL_ACCENTS = [
  "border-sky-200 bg-sky-50 hover:border-sky-300 hover:shadow-md",
  "border-violet-200 bg-violet-50 hover:border-violet-300 hover:shadow-md",
  "border-emerald-200 bg-emerald-50 hover:border-emerald-300 hover:shadow-md",
  "border-zinc-200 bg-zinc-50 hover:border-zinc-300 hover:shadow-md",
  "border-orange-200 bg-orange-50 hover:border-orange-300 hover:shadow-md",
  "border-teal-200 bg-teal-50 hover:border-teal-300 hover:shadow-md",
  "border-rose-200 bg-rose-50 hover:border-rose-300 hover:shadow-md",
  "border-indigo-200 bg-indigo-50 hover:border-indigo-300 hover:shadow-md",
  "border-amber-200 bg-amber-50 hover:border-amber-300 hover:shadow-md",
  "border-cyan-200 bg-cyan-50 hover:border-cyan-300 hover:shadow-md",
] as const;
// Stage-2 option cards cycle through the same pastel palette so every
// report type is clearly distinguishable while the screen stays cohesive.
const optionPastel = (index: number): string => PASTEL_ACCENTS[index % PASTEL_ACCENTS.length];

// Test-type options per equipment type.
const PIPING_OPTIONS: TypeOption[] = [
  {
    type: "PIPELINE_DPT",
    title: "Dye Penetrant Testing (DPT)",
    subtitle: "Dye penetrant inspection with Accept / Reject results",
    icon: Droplet,
  },
  {
    type: "PIPELINE_MPT",
    title: "Magnetic Particle Testing (MPT)",
    subtitle: "Magnetic particle inspection with Accept / Reject results",
    icon: Magnet,
  },
  {
    type: "PIPELINE_WELD_SCAN",
    title: "Weld Scan",
    subtitle: "Weld scan inspection with Accept / Reject results",
    icon: Zap,
  },
  {
    type: "PIPELINE_THICKNESS",
    title: "Thickness Measurement",
    subtitle: "UT thickness measurement at clock positions",
    icon: Gauge,
  },
];

const VESSEL_OPTIONS: TypeOption[] = [
  {
    type: "VESSEL_DPT",
    title: "Dye Penetrant Testing (DPT)",
    subtitle: "Dye penetrant inspection for vessel welds and nozzles",
    icon: Droplet,
  },
  {
    type: "VESSEL_MPT",
    title: "Magnetic Particle Testing (MPT)",
    subtitle: "Magnetic particle inspection for vessel welds and nozzles",
    icon: Magnet,
  },
  {
    type: "VESSEL_WELD_SCAN",
    title: "Weld Scan",
    subtitle: "Weld scan inspection for vessel welds and nozzles",
    icon: Zap,
  },
  {
    type: "VESSEL_UTM",
    title: "UT Thickness Measurement",
    subtitle: "UT thickness measurement for vessel shells, dish ends and nozzles",
    icon: Gauge,
  },
  // The "Combined NDT Report" and "Visual Inspection" cards were removed
  // from the Vessel selection per client request. Existing Combined NDT
  // reports stay openable through Report History (their form code is
  // untouched); no disabled or placeholder cards are shown here.
];

// Tank (Storage Tank) test-type options. Storage tanks are vertical
// cylindrical equipment; the modules mirror the Vessel module layouts
// but store their data in completely separate TANK_* columns.
const TANK_OPTIONS: TypeOption[] = [
  {
    type: "TANK_DPT",
    title: "Dye Penetrant Testing (DPT)",
    subtitle: "Dye penetrant inspection for storage tank shells and welds",
    icon: Droplet,
  },
  {
    type: "TANK_MPT",
    title: "Magnetic Particle Testing (MPT)",
    subtitle: "Magnetic particle inspection for storage tank shells and welds",
    icon: Magnet,
  },
  {
    type: "TANK_WELD_SCAN",
    title: "Weld Scan",
    subtitle: "Weld scan inspection for storage tank shell seams and welds",
    icon: Zap,
  },
  {
    type: "TANK_UTM",
    title: "UT Thickness Measurement",
    subtitle: "UT thickness measurement for tank courses and plates",
    icon: Gauge,
  },
];

// Metro test-type options — the fourth main category. The four Metro
// modules are independent official-document reports (their own forms,
// data storage, preview and PDF generation). Order matters per spec:
// MPT, DPT, UT, WPQT.
const METRO_OPTIONS: Array<Omit<TypeOption, "type"> & { type: MetroReportType; comingSoon?: false }> = [
  {
    type: "METRO_MPT",
    title: "Magnetic Particle Testing (MPT)",
    subtitle: "Magnetic particle inspection report for metro structures",
    icon: Magnet,
  },
  {
    type: "METRO_DPT",
    title: "Dye Penetrant Testing (DPT)",
    subtitle: "Dye penetrant inspection report for metro structures",
    icon: Droplet,
  },
  {
    type: "METRO_UT",
    title: "Ultrasonic Testing (UT)",
    subtitle: "Ultrasonic test report for metro welds and members",
    icon: AudioWaveform,
  },
  {
    type: "METRO_WPQT",
    title: "Welding Performance Qualification Test (WPQT)",
    subtitle: "Welder approval test certificate (BS 4871 / BS 4872)",
    icon: FileCheck2,
  },
];

// VBT (sixth main category) — Vacuum Box Testing. One module; opens its
// own independent editor (same pattern as the other independent modules).
const VBT_OPTIONS: Array<Omit<TypeOption, "type"> & { type: "VBT"; comingSoon?: false }> = [
  {
    type: "VBT",
    title: "Vacuum Box Testing (VBT)",
    subtitle: "Tank bottom plate weld inspection — VBT report per the client's reference format",
    icon: Grid2x2,
  },
];

// ECT (seventh main category) — Eddy Current Testing. One module; opens
// its own independent editor (same pattern as the other independent modules).
const ECT_OPTIONS: Array<Omit<TypeOption, "type"> & { type: "ECT"; comingSoon?: false }> = [
  {
    type: "ECT",
    title: "Eddy Current Testing (ECT)",
    subtitle: "Tube inspection — ECT report per the client's reference format",
    icon: AudioWaveform,
  },
];

// RFET (eighth module entry) — Remote Field Electromagnetic Testing.
// Front page + navigation only for now: the technical sections stay
// pending until the client provides the RFET reference document.
const RFET_OPTIONS: Array<Omit<TypeOption, "type"> & { type: "RFET"; comingSoon?: false }> = [
  {
    type: "RFET",
    title: "Remote Field Electromagnetic Testing (RFET)",
    subtitle: "Tube inspection — RFET module (technical sections pending reference)",
    icon: Zap,
  },
];

// Hardness Testing (ninth main category) — added AFTER all existing report
// options per the client instruction. One module; opens its own independent
// editor (same pattern as VBT / ECT). No other module is touched.
// RLA (Remaining Life Assessment) — independent module (own storage, form,
// preview and PDF/Word generation). One Stage-2 option opens its editor,
// whose step 1 creates the report (client / report number / location).
const RLA_OPTIONS: Array<Omit<TypeOption, "type"> & { type: "RLA"; comingSoon?: false }> = [
  {
    type: "RLA",
    title: "Remaining Life Assessment (RLA)",
    subtitle: "Equipment drawing, technical data, site observation and remaining life",
    icon: Hourglass,
  },
];

const HARDNESS_OPTIONS: Array<Omit<TypeOption, "type"> & { type: "HARDNESS"; comingSoon?: false }> = [
  {
    type: "HARDNESS",
    title: "Hardness Testing",
    subtitle: "Hardness Testing report — Item Description, Instrument, Inspection Summary, Calibration & Certificate",
    icon: Gauge,
  },
];

// UT (GOV) — tenth main category. EXACTLY TWO report options (they never
// merge — separate workflows, separate section sets): Vessel UT and
// Piping UT. Both follow the client's UT (GOV) reference reports with the
// application-standard cover page.
const UT_GOV_OPTIONS: Array<Omit<TypeOption, "type"> & { type: UtGovReportType; comingSoon?: false }> = [
  {
    type: UT_GOV_VESSEL,
    title: "Vessel UT",
    subtitle: "Vessel UT report — Technical Data, Vessel Drawing, UT Thickness Measurement Data, Parameters & Certificates",
    icon: Cylinder,
  },
  {
    type: UT_GOV_PIPING,
    title: "Piping UT",
    subtitle: "Piping UT report — Technical Data, Isometric Drawing, UT Thickness Measurement Data, Parameters & Certificates",
    icon: AudioWaveform,
  },
];

// RLA – Remaining Life Assessment — ONE main category with three inner
// report-type cards. Vessel reuses the existing RLE (Vessel RLA) flow; Tank
// reuses the existing Tank RLA (TANKRLA) flow unchanged; Piping is RESERVED
// (no Piping RLA implementation exists yet — shown as "Coming soon" so it is
// never mistaken for, or linked to, the Vessel or Tank RLA workflow). The
// Vessel/Tank cards open the EXISTING implementations and their saved reports
// keep their report type and open in the correct subcategory.
const RLE_OPTIONS: Array<
  Omit<TypeOption, "type"> & { type: "RLE" | "TANKRLA" | "RLA_PIPING"; comingSoon?: boolean }
> = [
  {
    type: "RLE",
    title: "Vessel",
    subtitle:
      "Vessel Remaining Life Assessment — equipment cover with captions, UT Thickness + Weld Scan + MPT + DPT + Hardness, Remnant Life findings",
    icon: Cylinder,
  },
  {
    type: "TANKRLA",
    title: "Tank",
    subtitle:
      "Tank Remaining Life Assessment — shell/course inspection, thickness readings, remnant life calculation and findings",
    icon: Database,
  },
  {
    type: "RLA_PIPING",
    title: "Piping",
    subtitle:
      "Piping Remaining Life Assessment — not yet implemented (reserved). Opens once the Piping RLA reference is available.",
    icon: Workflow,
    comingSoon: true,
  },
];

// Borescope Inspection — THE eleventh main category, a completely separate
// report section (never under Piping / Vessel / Tank / Metro): cover page,
// automatic table of contents, the two fixed-label tables, the tube layout
// photograph and one image subsection per tube.
const BORESCOPE_OPTIONS: Array<Omit<TypeOption, "type"> & { type: "BORES"; comingSoon?: false }> = [
  {
    type: "BORES",
    title: "Borescope Inspection Report",
    subtitle: "Borescope Inspection — cover page, automatic index, tube details, instrument, tube layout and per-tube photo sections",
    icon: Search,
  },
];

// Hose Scope Inspection — THE twelfth main category, a completely separate
// report section: standard ArunTech cover page, Add-Row details table with
// numeric-only fields and fixed units, one tube-layout image and the
// six-image photograph grid (the same layout as Piping / Vessel / Tank).
const TANK_RLA_OPTIONS: Array<Omit<TypeOption, "type"> & { type: "TANKRLA"; comingSoon?: false }> = [
  {
    type: "TANKRLA",
    title: "Tank – Remaining Life Assessment (Tank RLA)",
    subtitle: "Tank RLA — Pressure-Vessel-RLA first page, automatic index, shell/roof/nozzle calculations and the full Tank RLA reference content",
    icon: Cylinder,
  },
];

const HOSE_SCOPE_OPTIONS: Array<Omit<TypeOption, "type"> & { type: "HOSE"; comingSoon?: false }> = [
  {
    type: "HOSE",
    title: "Hose Scope Inspection Report",
    subtitle: "Hose Scope Inspection — standard cover page, hose inspection details table, tube layout and six-per-page photograph grid",
    icon: Search,
  },
];

// The report categories live in THE SHARED CONFIGURATION
// (src/lib/report-categories.ts) — the sidebar category menu and this
// page's Stage-1 category cards both render from it, so they can never
// drift apart. Category keys map to pickEquipment() — single-module
// categories open their report page directly, multi-option categories
// open their test-type selection grid.

// Modules that require a vessel orientation (Horizontal / Vertical)
// before the form opens: Vessel UT Thickness Measurement (the original),
// the Combined NDT report and the RLE module (both include the UT
// section, which reads the orientation). Horizontal vessels measure at
// the 12 / 3 / 6 / 9 o'clock positions, vertical vessels in the East /
// West / North / South directions. DPT, MPT, Weld Scan, Visual Inspection
// and every Piping module deliberately do NOT ask for an orientation.
const ORIENTATION_REQUIRED_TYPES: ReadonlySet<PipelineReportType> = new Set([
  "VESSEL_UTM",
  "VESSEL_COMBINED",
  "RLE",
]);

// Label used by the Step-3 breadcrumb for the orientation stage.
const ORIENTATION_STAGE_TEST_LABELS: Partial<Record<PipelineReportType, string>> = {
  VESSEL_UTM: "UT Thickness Measurement",
  VESSEL_COMBINED: "Combined NDT Report",
  RLE: "RLA (Remaining Life Assessment)",
};

type Stage = "equipment" | "test" | "orientation";

// Every selectable Stage-2 card across the categories: standard
// pipeline-family options, the Metro official-document modules, the
// independent modules (VBT / ECT / RFET / Hardness Testing), the
// UT (GOV) variants (Vessel UT / Piping UT) and the RLE module.
type SelectorOption =
  | TypeOption
  | (typeof METRO_OPTIONS)[number]
  | (typeof VBT_OPTIONS)[number]
  | (typeof ECT_OPTIONS)[number]
  | (typeof RFET_OPTIONS)[number]
  | (typeof HARDNESS_OPTIONS)[number]
  | (typeof RLA_OPTIONS)[number]
  | (typeof UT_GOV_OPTIONS)[number]
  | (typeof RLE_OPTIONS)[number]
  | (typeof BORESCOPE_OPTIONS)[number]
  | (typeof HOSE_SCOPE_OPTIONS)[number]
  | (typeof TANK_RLA_OPTIONS)[number];

export function PipelineReportTypeSelectorView() {
  const { setView, openNewPipelineReportWithSelection, openNewMetroReport, openNewVbtReport, openNewEctReport, openNewRfetReport, openNewHardnessReport, openNewUtGovReport, openNewBorescopeReport, openNewHoseScopeReport, openNewTankRlaReport, openRlaForm, pendingSelectorEquipment, clearPendingSelectorEquipment } = useAppStore();
  // Stage 1: Equipment Type → Stage 2: Test Type → (VESSEL_UTM only)
  // Stage 3: Vessel Orientation → form. Every other test type opens its
  // form directly after Stage 2.
  const [stage, setStage] = useState<Stage>("equipment");
  const [equipmentType, setEquipmentType] = useState<"PIPING" | "VESSEL" | "TANK" | "METRO" | "VBT" | "ECT" | "RFET" | "HARDNESS" | "UTGOV" | "RLE" | "RLA" | "BORES" | "HOSE" | "TANKRLA" | null>(null);
  // Test type picked in Stage 2. Kept so the orientation stage knows
  // which test the orientation is being selected for.
  const [selectedTestType, setSelectedTestType] = useState<PipelineReportType | null>(null);

  // Metro uses a dedicated option list of MetroReportType entries (the
  // four official-document modules) — rendered by the same Stage-2 grid.
  const isMetroStage = equipmentType === "METRO";
  const isVbtStage = equipmentType === "VBT";
  const isEctStage = equipmentType === "ECT";
  const isRfetStage = equipmentType === "RFET";
  const isHardnessStage = equipmentType === "HARDNESS";
  const isUtGovStage = equipmentType === "UTGOV";
  const isRleStage = equipmentType === "RLE";
  const isRlaStage = equipmentType === "RLA";
  const isBorescopeStage = equipmentType === "BORES";
  const isHoseScopeStage = equipmentType === "HOSE";
  const isTankRlaStage = equipmentType === "TANKRLA";
  const options: Array<SelectorOption> = isMetroStage
    ? METRO_OPTIONS
    : isVbtStage
      ? VBT_OPTIONS
      : isEctStage
        ? ECT_OPTIONS
        : isRfetStage
          ? RFET_OPTIONS
          : isHardnessStage
              ? HARDNESS_OPTIONS
              : isUtGovStage
                  ? UT_GOV_OPTIONS
      : isRleStage
        ? RLE_OPTIONS
        : isRlaStage
          ? RLA_OPTIONS
          : isBorescopeStage
            ? BORESCOPE_OPTIONS
            : isHoseScopeStage
              ? HOSE_SCOPE_OPTIONS
            : isTankRlaStage
              ? TANK_RLA_OPTIONS
        : equipmentType === "VESSEL"
          ? VESSEL_OPTIONS
          : equipmentType === "TANK"
            ? TANK_OPTIONS
            : PIPING_OPTIONS;
  const stepNumber = stage === "equipment" ? 1 : stage === "test" ? 2 : 3;

  function pickEquipment(t: "PIPING" | "VESSEL" | "TANK" | "METRO" | "VBT" | "ECT" | "RFET" | "HARDNESS" | "UTGOV" | "RLE" | "RLA" | "BORES" | "HOSE" | "TANKRLA") {
    // Single-module categories open their report page directly — no
    // intermediate "Select Test Type" screen (client request: direct
    // navigation from the category card). Multi-option categories
    // (Piping / Vessel / Tank / Metro / UT (GOV)) keep their test-type
    // selection grid, and Metro / UT (GOV) behaviour is unchanged.
    if (t === "VBT") { openNewVbtReport(); return; }
    if (t === "ECT") { openNewEctReport(); return; }
    if (t === "RFET") { openNewRfetReport(); return; }
    if (t === "HARDNESS") { openNewHardnessReport(); return; }
    if (t === "BORES") { openNewBorescopeReport(); return; }
    if (t === "HOSE") { openNewHoseScopeReport(); return; }
    if (t === "TANKRLA") { openNewTankRlaReport(); return; }
    // RLA (RLE) is now a multi-option category: Vessel / Tank / Piping inner
    // cards. The Vessel card (type "RLE") still applies the required vessel
    // orientation choice when it is picked — that happens in pickTest().
    if (t === "RLE") {
      setEquipmentType("RLE");
      setStage("test");
      return;
    }
    setEquipmentType(t);
    setStage("test");
  }

  function pickTest(opt: SelectorOption) {
    if (opt.comingSoon) return;
    // Metro report types open the independent Metro report form.
    if (
      opt.type === "METRO_MPT" ||
      opt.type === "METRO_DPT" ||
      opt.type === "METRO_UT" ||
      opt.type === "METRO_WPQT"
    ) {
      openNewMetroReport(opt.type);
      return;
    }
    // VBT opens its own independent editor (sixth main category).
    if (opt.type === "VBT") {
      openNewVbtReport();
      return;
    }
    // ECT opens its own independent editor (seventh main category).
    if (opt.type === "ECT") {
      openNewEctReport();
      return;
    }
    // RFET opens its own independent editor (eighth module entry —
    // front page only; technical sections pending the RFET reference).
    if (opt.type === "RFET") {
      openNewRfetReport();
      return;
    }
    // Hardness Testing opens its own independent editor (ninth main
    // category, added after all existing report options).
    if (opt.type === "HARDNESS") {
      openNewHardnessReport();
      return;
    }
    // RLA opens its own independent editor (the editor's step 1 creates
    // the report — client / report number / location).
    if (opt.type === "RLA") {
      openRlaForm();
      return;
    }
    // UT (GOV) opens its own independent editor with the picked variant
    // (tenth main category — Vessel UT / Piping UT, never merged).
    if (opt.type === UT_GOV_VESSEL || opt.type === UT_GOV_PIPING) {
      openNewUtGovReport(opt.type);
      return;
    }
    // Borescope opens its own independent editor (eleventh main category —
    // a completely separate report section).
    if (opt.type === "BORES") {
      openNewBorescopeReport();
      return;
    }
    // Hose Scope Inspection opens its independent report form (twelfth
    // main category — never a pipeline-family flow).
    if (opt.type === "HOSE") {
      openNewHoseScopeReport();
      return;
    }
    // Tank RLA opens its independent report form (thirteenth main category
    // — never a pipeline-family flow).
    if (opt.type === "TANKRLA") {
      openNewTankRlaReport();
      return;
    }
    // RLE follows the pipeline-family flow: because it includes the UT
    // Thickness section, RLE is in ORIENTATION_REQUIRED_TYPES and falls
    // through to the orientation stage below (no early return).
    // Vessel UT Thickness Measurement and the Combined NDT report
    // require the orientation step before the form opens — it cannot
    // be skipped. Every other test type opens its form directly.
    if (ORIENTATION_REQUIRED_TYPES.has(opt.type)) {
      setSelectedTestType(opt.type);
      setStage("orientation");
      return;
    }
    openNewPipelineReportWithSelection(opt.type, equipmentType as EquipmentType);
  }

  function pickOrientation(orientation: "HORIZONTAL" | "VERTICAL") {
    if (!selectedTestType) return;
    openNewPipelineReportWithSelection(selectedTestType, equipmentType as EquipmentType, orientation);
  }

  // Sidebar / top-navigation category menus set pendingSelectorEquipment
  // and land here — apply the same navigation as clicking that category's
  // card (direct navigation for single-module categories), then clear the
  // pending category so a plain "New Inspection Report" click starts at
  // Step 1 again.
  useEffect(() => {
    if (!pendingSelectorEquipment) return;
    pickEquipment(pendingSelectorEquipment);
    clearPendingSelectorEquipment();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSelectorEquipment]);

  return (
    <div className="space-y-6">
      <div>
        <Button variant="ghost" size="sm" onClick={() => setView("pipeline-reports")}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to list
        </Button>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">New Inspection Report</h1>
        <p className="text-sm text-muted-foreground">
          The report type cannot be changed after the report is created.
        </p>
      </div>

      {/* The redundant "Report category" dropdown was removed — the Stage-1
          category cards below (rendered from the same shared configuration
          as the sidebar) are the single way to pick a category here, with
          no duplicated selector above them and no leftover empty area. */}

      {/* Step indicator — mirrors the selected flow */}
      <div className="rounded-md border bg-muted/30 p-4">
        <div className="flex items-center gap-3 text-sm flex-wrap">
          <Badge
            variant="outline"
            className={
              stepNumber === 1
                ? "border-amber-500 text-amber-700"
                : "border-emerald-500 text-emerald-700"
            }
          >
            Step {stepNumber}
          </Badge>
          <span className="font-medium">
            {stage === "equipment"
              ? "Select Equipment Type"
              : stage === "test"
                ? "Select Test Type"
                : "Select Vessel Orientation"}
          </span>
          <span className="text-muted-foreground ml-auto">Choose one →</span>
        </div>
        <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
          <span className={equipmentType ? "font-medium text-emerald-700" : ""}>
            {stage === "equipment"
              ? "Equipment / Component Type"
              : (reportCategoryByKey(equipmentType ?? "")?.label ?? "Piping")}
          </span>
          {stage === "orientation" && selectedTestType && (
            <>
              <span>→</span>
              <span className="font-medium text-emerald-700">
                {ORIENTATION_STAGE_TEST_LABELS[selectedTestType] ?? selectedTestType}
              </span>
            </>
          )}
        </div>
      </div>

      {/* ─── STAGE 1: REPORT CATEGORY — premium industrial dashboard cards.
              Rendered from THE SHARED CONFIGURATION (REPORT_CATEGORIES —
              the exact list the sidebar category menu offers, so the two
              can never drift). EVERY card carries its OWN category
              background (each card has its own background-image container
              with cover positioning — never stretched, never a page-level
              backdrop), the dark-navy overlay + refined blue gradient keep
              the white typography readable. Routes and the pickEquipment
              behaviour are unchanged. ─── */}
      {stage === "equipment" && (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {REPORT_CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            return (
              <div
                key={cat.key}
                onClick={() => pickEquipment(cat.key)}
                className="group relative flex min-h-[210px] cursor-pointer flex-col overflow-hidden rounded-2xl border border-white/20 bg-[#0a1e3c] shadow-md shadow-slate-900/15 transition-all duration-200 hover:-translate-y-1 hover:border-white/40 hover:shadow-xl hover:shadow-slate-900/25"
              >
                {/* This card's own background-image container — this
                    CATEGORY's artwork (piping / vessel / tank / metro / …),
                    cropped identically via cover + center positioning and
                    shared by every report-type card inside the category. */}
                <div
                  aria-hidden
                  className="absolute inset-0 bg-cover bg-center"
                  style={{
                    backgroundImage: `url('${cat.image}')`,
                    filter: "brightness(0.92)",
                  }}
                />
                {/* Professional background treatment: subtle dark-navy
                    overlay + refined blue gradient overlay (the photo stays
                    visible and recognizable beneath them). */}
                <div aria-hidden className="absolute inset-0 bg-[#081c3a]/40" />
                <div
                  aria-hidden
                  className="absolute inset-0 bg-gradient-to-br from-[#0a2f66]/55 via-[#0a2450]/10 to-[#03102a]/75"
                />

                <div className="relative z-10 flex h-full flex-col p-6">
                  {/* Icon + title block (the card's visual focus) */}
                  <div className="flex items-center gap-4">
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-white/30 bg-white/10 backdrop-blur-[2px]">
                      <Icon className="h-7 w-7 text-white" strokeWidth={1.75} />
                    </div>
                    <div
                      aria-hidden
                      className="h-12 w-px shrink-0 bg-gradient-to-b from-transparent via-white/45 to-transparent"
                    />
                    <div className="min-w-0">
                      <div className="text-xl font-bold leading-tight tracking-tight text-white sm:text-2xl">
                        {cat.label}
                      </div>
                      <div className="mt-1 text-xs leading-snug text-sky-100/80 sm:text-sm">
                        {cat.subtitle}
                      </div>
                    </div>
                  </div>

                  {/* Select action — neat, bottom-right, clearly clickable */}
                  <div className="mt-auto flex items-center justify-end pt-5">
                    <button
                      type="button"
                      className="flex items-center gap-1.5 rounded-full border border-white/35 bg-white/10 px-4 py-1.5 text-xs font-medium text-white transition-colors duration-200 hover:border-white/60 hover:bg-white/20 sm:text-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        pickEquipment(cat.key);
                      }}
                    >
                      Select Report
                      <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ─── STAGE 2: TEST TYPE — every report-type card inside a category
              carries THAT CATEGORY's background image (one artwork per
              category, never per-type art), with the same dark-navy
              overlay treatment, uniform dimensions, rounded corners and
              hover behaviour as the category cards. ─── */}
      {stage === "test" && (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {options.map((opt) => {
            const Icon = opt.icon;
            // The SINGLE shared blue industrial background for every inner
            // report-type card (the client's uploaded reference image) —
            // identical across Piping / Vessel / Tank / Metro / UT (GOV) /
            // RLA so every Stage-2 card reads as one family. Stage-1 main
            // category cards keep their own per-category artwork.
            const innerBg = "/images/report-inner-bg.jpg";
            return (
              <Card
                key={opt.type}
                className={`group relative overflow-hidden rounded-2xl border border-white/20 bg-[#0a1e3c] shadow-md shadow-slate-900/15 transition-all duration-200 hover:-translate-y-1 hover:border-white/40 hover:shadow-xl hover:shadow-slate-900/25 ${
                  opt.comingSoon ? "pointer-events-none opacity-60" : "cursor-pointer"
                }`}
                onClick={() => pickTest(opt)}
              >
                {/* The shared inner-card background + the same overlay
                    treatment as Stage 1 — consistent visual family, text
                    stays readable over the blue industrial photograph. */}
                <div
                  aria-hidden
                  className="absolute inset-0 bg-cover bg-center"
                  style={{ backgroundImage: `url('${innerBg}')`, filter: "brightness(0.92)" }}
                />
                <div aria-hidden className="absolute inset-0 bg-[#081c3a]/45" />
                <div
                  aria-hidden
                  className="absolute inset-0 bg-gradient-to-br from-[#0a2f66]/55 via-[#0a2450]/10 to-[#03102a]/75"
                />
                <CardContent className="relative z-10 flex h-full min-h-[190px] flex-col p-5">
                  <div className="mb-3 flex items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/30 bg-white/10 backdrop-blur-[2px]">
                      <Icon className="h-6 w-6 text-white" strokeWidth={1.75} />
                    </div>
                    <div className="text-lg font-bold leading-tight tracking-tight text-white">
                      {opt.title}
                    </div>
                  </div>
                  <div className="text-xs leading-snug text-sky-100/80 sm:text-sm">
                    {opt.subtitle}
                  </div>
                  <div className="mt-auto flex items-center justify-end pt-4">
                    {opt.comingSoon ? (
                      <Badge variant="outline" className="border-amber-400/70 bg-white/10 text-amber-200 text-[10px]">
                        Coming soon
                      </Badge>
                    ) : (
                      <button
                        type="button"
                        className="flex items-center gap-1.5 rounded-full border border-white/35 bg-white/10 px-4 py-1.5 text-xs font-medium text-white transition-colors duration-200 hover:border-white/60 hover:bg-white/20 sm:text-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          pickTest(opt);
                        }}
                      >
                        Select Report
                        <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
                      </button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* ─── STAGE 3: VESSEL ORIENTATION (Vessel UT Thickness Measurement ONLY) ─── */}
      {stage === "orientation" && (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          {([
            {
              key: "HORIZONTAL",
              title: "Horizontal",
              description: "Measurements at the 12 / 3 / 6 / 9 o'clock positions",
              icon: MoveHorizontal,
              accent: PASTEL_ACCENTS[0],
            },
            {
              key: "VERTICAL",
              title: "Vertical",
              description: "Measurements in the East / West / North / South directions",
              icon: MoveVertical,
              accent: PASTEL_ACCENTS[2],
            },
          ] as const).map((opt) => {
            const Icon = opt.icon;
            return (
              <Card
                key={opt.key}
                className={`cursor-pointer border transition-all ${opt.accent}`}
                onClick={() => pickOrientation(opt.key)}
              >
                <CardContent className="flex h-full flex-col p-6">
                  <div className="flex items-center gap-4">
                    <div className="flex h-14 w-14 items-center justify-center rounded-md bg-white shrink-0">
                      <Icon className="h-8 w-8" />
                    </div>
                    <div>
                      <div className="font-semibold text-lg">{opt.title}</div>
                      <div className="text-xs text-muted-foreground">{opt.description}</div>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-end">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        pickOrientation(opt.key);
                      }}
                    >
                      Select <ChevronRight className="ml-1 h-3 w-3" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Back navigation between stages */}
      <div>
        {stage === "test" && (
          <Button variant="ghost" size="sm" onClick={() => setStage("equipment")}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to Equipment Type
          </Button>
        )}
        {stage === "orientation" && (
          <Button variant="ghost" size="sm" onClick={() => setStage("test")}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to Test Type
          </Button>
        )}
      </div>

      <Card className="border-zinc-200 bg-zinc-50">
        <CardContent className="p-4 text-xs text-muted-foreground">
          <strong>Common features for all report types:</strong> client / plant identification
          header, inspection photo gallery with captions, and the existing approval workflow
          (Draft → Submitted for Review → Approved / Returned for Revision → Changes Pending
          Review). The selected equipment type and test type are shown in the report list,
          detail view, generated PDF, and revision history.
        </CardContent>
      </Card>
    </div>
  );
}
