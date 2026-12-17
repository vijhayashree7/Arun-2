// Global app state for the Inspection Report Automation UI.
// Tracks current session, navigation target, and refresh counters
// so list views can re-fetch after mutations.
//
// NOTE: Equipment Master was intentionally REMOVED from this application.
// Its views, routes, and navigation were deleted and must NOT be re-added.
// The report workflow is: Create New Report → Select Equipment Type
// (Piping/Vessel) → Select Test Type → Fill Report → Submit for Review →
// Approve → Report History.

import { create } from "zustand";

import type { MetroReportType } from "@/lib/metro-form";
import type { UtGovReportType } from "@/lib/ut-gov-form";

export type ViewKey =
  // Role-specific dashboards (only these two are shown per spec)
  | "admin-dashboard"
  | "employee-dashboard"
  // Admin views
  | "clients"
  | "audit-logs"
  // Inspection reports (Report History) — Piping + Vessel
  | "pipeline-reports"
  | "pipeline-report-type-selector"
  | "pipeline-report-form"
  | "pipeline-report-detail"
  // Metro reports (fourth main category) — independent storage
  | "metro-report-form"
  | "metro-report-detail"
  // VBT reports (sixth main category: Vacuum Box Testing) — independent
  // storage, own form + preview surfaces
  | "vbt-report-form"
  | "vbt-report-detail"
  // ECT reports (seventh main category: Eddy Current Testing) —
  // independent storage, own form + preview surfaces
  | "ect-report-form"
  | "ect-report-detail"
  // RFET reports (eighth module entry: Remote Field Electromagnetic
  // Testing — front page + navigation only; technical sections pending)
  | "rfet-report-form"
  | "rfet-report-detail"
  // Hardness Testing reports (ninth main category) — independent storage,
  // own form + preview surfaces; added AFTER all existing report options.
  | "hardness-report-form"
  | "hardness-report-detail"
  // UT (GOV) reports (tenth main category) — TWO independent report types
  // (VESSEL_UT / PIPING_UT) sharing one storage table + editor; the variant
  // is picked in the selector before the form opens.
  | "ut-gov-report-form"
  | "ut-gov-report-detail"
  // RLA reports (Remaining Life Assessment) — independent storage, own form
  // + preview surfaces; the corrected hierarchical section structure.
  | "rla-report-form"
  | "rla-report-detail"
  // Borescope Inspection reports (eleventh main category) — independent
  // storage, own form + preview surfaces; cover, automatic index, fixed
  // label tables and per-tube image sections.
  | "borescope-report-form"
  | "borescope-report-detail"
  // Hose Scope Inspection reports (twelfth main category) — independent
  // storage, own form + preview surfaces; standard cover page, Add-Row
  // details table, single tube-layout image and the six-image photo grid.
  | "hosescope-report-form"
  | "hosescope-report-detail"
  // Tank RLA reports (thirteenth main category) — a COMPLETELY SEPARATE
  // report type: not combined with Vessel RLA / Pipeline RLA / Tank reports.
  | "tank-rla-report-form"
  | "tank-rla-report-detail"
  // NOTE: the "pipe-standards" admin view was removed from the Admin Site.
  // The PipeStandard table, reference data and /api/pipe-standards endpoints
  // remain — the piping report workflow depends on them for nominal wall
  // thickness values.
  // Admin: employee management
  | "employees"
  // Engineering drawings module
  | "drawings"
  // Alias for backwards compat with code that uses "dashboard"
  | "dashboard";

interface AppUser {
  id: string;
  email: string;
  name: string;
  role: "ADMIN" | "EMPLOYEE" | "INSPECTOR" | "APPROVER";
  dashboardRole: "ADMIN" | "EMPLOYEE";
  /** False only for Google-registered accounts that haven't set a password
      yet — the sidebar then offers "Set Password". Optional because older
      cached sessions may not carry the flag (those accounts all have
      passwords, so hiding the affordance is correct). */
  passwordSet?: boolean;
}

// Pipeline report type — set when the user picks a type in the selector
// screen before opening the form. When null (default), the form opens
// without a type, which only makes sense when editing an existing report
// (the type is read from the API response in that case).
//
// Active report types (shown in the selector):
//   • PIPELINE_THICKNESS  → Pipeline Thickness Measurement Report (Piping)
//   • PIPELINE_DPT        → DPT / DPPT Dye Penetrant Testing Report (Piping)
//   • PIPELINE_MPT        → Magnetic Particle Testing Report (Piping)
//   • PIPELINE_WELD_SCAN  → Weld Scan Report (Piping)
//   • VESSEL_DPT          → Vessel Dye Penetrant Testing Report (Vessel)
//   • VESSEL_MPT          → Vessel Magnetic Particle Testing Report (Vessel)
//   • VESSEL_WELD_SCAN    → Vessel Weld Scan Report (Vessel; own parameter
//                           sections and Vessel-specific testing-details
//                           table — completely separate from the Piping
//                           Weld Scan, which stays untouched)
//   • VESSEL_UTM          → Vessel UT Thickness Measurement Report (Vessel;
//                           requires a Horizontal / Vertical orientation —
//                           the ONLY module that asks for one. Horizontal
//                           vessels measure at clock positions (12 / 3 / 6
//                           / 9 o'clock), vertical vessels in directions
//                           (East / West / North / South); every position
//                           starts with ONE reading and grows dynamically.
//                           Completely separate from the Piping Thickness
//                           Measurement (PIPELINE_THICKNESS), which stays
//                           untouched)
//   • VESSEL_VISUAL       → RESERVED for "Visual Inspection" on Vessel —
//                           shown as a "Coming soon" card in the selector
//                           only. NOT implemented; the API refuses to
//                           create reports of this type. Do not build UI
//                           for it until it is explicitly requested.
//
// NOTE: no PIPELINE_UT / UT Report type exists — the UT report was
// intentionally removed and must NOT be re-added. Likewise, Equipment
// Master was removed — do not re-add it.
//
// Legacy report types (kept type-compatible for existing DB rows):
//   • PIPELINE_VISUAL     → Pipeline Visual Inspection Report (legacy)
//   • PIPELINE_CONDITION  → Pipeline Condition Assessment Report (legacy)
export type PipelineReportType =
  | "PIPELINE_THICKNESS"
  | "PIPELINE_DPT"
  | "PIPELINE_MPT"
  | "PIPELINE_WELD_SCAN"
  | "VESSEL_DPT"
  | "VESSEL_MPT"
  | "VESSEL_WELD_SCAN"
  | "VESSEL_UTM"
  | "TANK_DPT"
  | "TANK_MPT"
  | "TANK_WELD_SCAN"
  | "TANK_UTM"
  | "VESSEL_VISUAL"
  | "PIPELINE_VISUAL"
  | "PIPELINE_CONDITION"
  // Combined NDT report (Vessel): ONE report composing the existing
  // Vessel sections in a fixed order — UT (table + UTMS), Weld Scan
  // (table + Weld Scan MS), MPT (table + MPT MS), DPT/PPT (table +
  // DPT Photograph). The sections themselves are the untouched Vessel
  // implementations; the combined type only arranges them.
  | "VESSEL_COMBINED"
  // RLE (Remaining Life Evaluation) — an INDEPENDENT report module (its
  // own equipment category in the selector). ONE report composing the
  // existing Vessel sections — UT Thickness (parameters + readings),
  // Ultrasonic Weld Scanning, MPT, DPT — plus a fifth Hardness Testing
  // section, in that exact order. Sections 1-4 reuse the untouched
  // Vessel implementations and their storage columns; the Hardness
  // section reuses the Hardness Testing module's tables and stores its
  // data in the rleHardnessData JSON column. The RLA module is NOT
  // involved — RLE is a separate, new module.
  | "RLE";

// Equipment type chosen in the report-creation flow (Step 1 of the
// selector). Persisted on the report so the list / review / PDF know
// whether the inspection was performed on piping, a vessel, a tank — or
// inside the RLE module (its own independent category).
export type EquipmentType = "PIPING" | "VESSEL" | "TANK" | "RLE";

// Vessel orientation — required ONLY for VESSEL_UTM (Vessel UT Thickness
// Measurement) reports, picked in the selector before the form opens.
// Horizontal vessels measure at clock positions, vertical vessels in
// East/West/North/South directions. No other module asks for an
// orientation (DPT / MPT / Weld Scan / Visual / all Piping).
export type VesselOrientation = "HORIZONTAL" | "VERTICAL";

interface AppState {
  view: ViewKey;
  selectedPipelineReportId: string | null;
  editingPipelineReportId: string | null;
  // When opening the form for a NEW report, this holds the report type
  // the user picked in the selector screen. Cleared after the form
  // consumes it (so reopening the form later doesn't reuse a stale type).
  pendingPipelineReportType: PipelineReportType | null;
  // Equipment type picked in the selector ("PIPING" or "VESSEL"). Stored
  // on the created report; null when editing an existing report.
  pendingEquipmentType: EquipmentType | null;
  // Vessel orientation picked in the selector — set ONLY for VESSEL_UTM
  // reports ("HORIZONTAL" or "VERTICAL"); null for every other type.
  pendingVesselOrientation: VesselOrientation | null;
  // Metro reports
  pendingMetroReportType: MetroReportType | null;
  selectedMetroReportId: string | null;
  // VBT reports (Vacuum Box Testing — sixth main category)
  selectedVbtReportId: string | null;
  editingVbtReportId: string | null;
  // ECT reports (Eddy Current Testing — seventh main category)
  selectedEctReportId: string | null;
  editingEctReportId: string | null;
  // RFET reports (Remote Field Electromagnetic Testing — eighth entry)
  selectedRfetReportId: string | null;
  editingRfetReportId: string | null;
  // Hardness Testing reports (ninth main category)
  selectedHardnessReportId: string | null;
  selectedRlaReportId: string | null;
  editingHardnessReportId: string | null;
  // UT (GOV) reports (tenth main category) — the variant picked in the
  // selector before a NEW form opens (VESSEL_UT / PIPING_UT).
  pendingUtGovReportType: UtGovReportType | null;
  selectedUtGovReportId: string | null;
  editingUtGovReportId: string | null;
  // Borescope Inspection reports (eleventh main category)
  selectedBorescopeReportId: string | null;
  editingBorescopeReportId: string | null;
  // Hose Scope Inspection reports (twelfth main category)
  selectedHoseScopeReportId: string | null;
  editingHoseScopeReportId: string | null;
  // Tank RLA reports (thirteenth main category) — completely separate type.
  selectedTankRlaReportId: string | null;
  editingTankRlaReportId: string | null;
  refreshKey: number;
  user: AppUser | null;
  /**
   * Category pre-selection for the New Inspection Report selector, set by
   * the sidebar / top navigation category menus. The selector consumes it
   * once on mount (navigating straight to that category) and clears it,
   * so a plain "New Inspection Report" click still starts at Step 1.
   */
  pendingSelectorEquipment: "PIPING" | "VESSEL" | "TANK" | "METRO" | "VBT" | "ECT" | "RFET" | "HARDNESS" | "UTGOV" | "RLE" | "BORES" | "HOSE" | "TANKRLA" | null;
  /** Open the report type selector pre-selected to the given category. */
  openNewInspectionCategory: (category: "PIPING" | "VESSEL" | "TANK" | "METRO" | "VBT" | "ECT" | "RFET" | "HARDNESS" | "UTGOV" | "RLE" | "BORES" | "HOSE" | "TANKRLA") => void;
  /** Clear the pending selector category (after the selector consumed it). */
  clearPendingSelectorEquipment: () => void;
  setView: (v: ViewKey) => void;
  /** Navigate to the role-appropriate dashboard. */
  goToMyDashboard: () => void;
  openPipelineReport: (id: string) => void;
  /** Show the report type selector (then the user picks a type → openNewPipelineReportWithType). */
  openNewPipelineReport: () => void;
  /** Open the form for a new report of the given type. */
  openNewPipelineReportWithType: (type: PipelineReportType) => void;
  /**
   * Open the form for a new report with the full selector selection:
   * report type + equipment type (Piping/Vessel) +, for VESSEL_UTM only,
   * the vessel orientation (Horizontal/Vertical).
   */
  openNewPipelineReportWithSelection: (
    type: PipelineReportType,
    equipmentType: EquipmentType | null,
    vesselOrientation?: VesselOrientation | null,
  ) => void;
  openNewMetroReport: (type: MetroReportType) => void;
  openMetroReport: (id: string) => void;
  openEditMetroReport: (id: string) => void;
  /** Open the VBT form for a brand-new report. */
  openNewVbtReport: () => void;
  /** Open the VBT preview / review surface for a saved report. */
  openVbtReport: (id: string) => void;
  /** Open the VBT editor for an existing report. */
  openEditVbtReport: (id: string) => void;
  /** Point the VBT editor at a report id (set right after the first save
      creates the report row — mirrors setEditingPipelineReportId). */
  setEditingVbtReportId: (id: string | null) => void;
  /** Open the ECT form for a brand-new report. */
  openNewEctReport: () => void;
  /** Open the ECT preview / review surface for a saved report. */
  openEctReport: (id: string) => void;
  /** Open the ECT editor for an existing report. */
  openEditEctReport: (id: string) => void;
  /** Point the ECT editor at a report id (after the first save). */
  setEditingEctReportId: (id: string | null) => void;
  /** Open the RFET form for a brand-new report (front page only). */
  openNewRfetReport: () => void;
  /** Open the RFET preview / review surface for a saved report. */
  openRfetReport: (id: string) => void;
  /** Open the RFET editor for an existing report. */
  openEditRfetReport: (id: string) => void;
  /** Point the RFET editor at a report id (after the first save). */
  setEditingRfetReportId: (id: string | null) => void;
  /** Open the Hardness Testing form for a brand-new report. */
  openNewHardnessReport: () => void;
  /** Open the Hardness Testing preview / review surface for a saved report. */
  openHardnessReport: (id: string) => void;
  /** RLA (Remaining Life Assessment) — new report, detail preview, editor. */
  openRlaForm: () => void;
  openRlaReport: (id: string) => void;
  openEditRlaReport: (id: string) => void;
  /** Open the Hardness Testing editor for an existing report. */
  openEditHardnessReport: (id: string) => void;
  /** Point the Hardness Testing editor at a report id (after the first save). */
  setEditingHardnessReportId: (id: string | null) => void;
  /** Open the UT (GOV) form for a brand-new report of the given variant. */
  openNewUtGovReport: (type: UtGovReportType) => void;
  /** Open the UT (GOV) preview / review surface for a saved report. */
  openUtGovReport: (id: string) => void;
  /** Open the UT (GOV) editor for an existing report. */
  openEditUtGovReport: (id: string) => void;
  /** Point the UT (GOV) editor at a report id (after the first save). */
  setEditingUtGovReportId: (id: string | null) => void;
  /** Open the Borescope form for a brand-new report. */
  openNewBorescopeReport: () => void;
  /** Open the Borescope preview / review surface for a saved report. */
  openBorescopeReport: (id: string) => void;
  /** Open the Borescope editor for an existing report. */
  openEditBorescopeReport: (id: string) => void;
  /** Point the Borescope editor at a report id (after the first save). */
  setEditingBorescopeReportId: (id: string | null) => void;
  /** Open the Hose Scope form for a brand-new report. */
  openNewHoseScopeReport: () => void;
  /** Open the Hose Scope preview / review surface for a saved report. */
  openHoseScopeReport: (id: string) => void;
  /** Open the Hose Scope editor for an existing report. */
  openEditHoseScopeReport: (id: string) => void;
  /** Point the Hose Scope editor at a report id (after the first save). */
  setEditingHoseScopeReportId: (id: string | null) => void;
  /** Open the Tank RLA form for a brand-new report. */
  openNewTankRlaReport: () => void;
  /** Open the Tank RLA preview / review surface for a saved report. */
  openTankRlaReport: (id: string) => void;
  /** Open the Tank RLA editor for an existing report. */
  openEditTankRlaReport: (id: string) => void;
  /** Point the Tank RLA editor at a report id (after the first save). */
  setEditingTankRlaReportId: (id: string | null) => void;
  openEditPipelineReport: (id: string) => void;
  setEditingPipelineReportId: (id: string) => void;
  setUser: (u: AppUser | null) => void;
  refresh: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  view: "dashboard",
  selectedPipelineReportId: null,
  editingPipelineReportId: null,
  pendingPipelineReportType: null,
  pendingEquipmentType: null,
  pendingVesselOrientation: null,
  pendingMetroReportType: null,
  selectedMetroReportId: null,
  selectedVbtReportId: null,
  editingVbtReportId: null,
  selectedEctReportId: null,
  editingEctReportId: null,
  selectedRfetReportId: null,
  editingRfetReportId: null,
  selectedHardnessReportId: null,
  selectedRlaReportId: null,
  editingHardnessReportId: null,
  pendingUtGovReportType: null,
  selectedUtGovReportId: null,
  editingUtGovReportId: null,
  selectedBorescopeReportId: null,
  editingBorescopeReportId: null,
  selectedHoseScopeReportId: null,
  editingHoseScopeReportId: null,
  selectedTankRlaReportId: null,
  editingTankRlaReportId: null,
  refreshKey: 0,
  pendingSelectorEquipment: null,
  openNewInspectionCategory: (category) =>
    set({ view: "pipeline-report-type-selector", pendingSelectorEquipment: category }),
  clearPendingSelectorEquipment: () => set({ pendingSelectorEquipment: null }),
  user: null,
  setView: (v) => set({ view: v }),
  goToMyDashboard: () => {
    const u = get().user;
    if (!u) {
      set({ view: "dashboard" });
      return;
    }
    set({ view: u.dashboardRole === "ADMIN" ? "admin-dashboard" : "employee-dashboard" });
  },
  openPipelineReport: (id) => set({ view: "pipeline-report-detail", selectedPipelineReportId: id }),
  // Default: show the report type selector screen (Step 1: Equipment Type).
  openNewPipelineReport: () =>
    set({
      view: "pipeline-report-type-selector",
      editingPipelineReportId: null,
      pendingPipelineReportType: null,
      pendingEquipmentType: null,
      pendingVesselOrientation: null,
    }),
  // After the user picks a type, set it and switch to the form view.
  // (No equipment type — used by legacy callers.)
  openNewPipelineReportWithType: (type) =>
    set({
      view: "pipeline-report-form",
      editingPipelineReportId: null,
      pendingPipelineReportType: type,
      pendingEquipmentType: null,
      pendingVesselOrientation: null,
    }),
  // Full selection from the staged selector:
  //   type + equipment type (Piping/Vessel) +, for VESSEL_UTM only, the
  //   vessel orientation (Horizontal/Vertical).
  openNewPipelineReportWithSelection: (type, equipmentType, vesselOrientation = null) =>
    set({
      view: "pipeline-report-form",
      editingPipelineReportId: null,
      pendingPipelineReportType: type,
      pendingEquipmentType: equipmentType,
      pendingVesselOrientation: vesselOrientation,
    }),
  openNewMetroReport: (type) =>
    set({
      view: "metro-report-form",
      pendingMetroReportType: type,
      selectedMetroReportId: null,
    }),
  openMetroReport: (id) =>
    set({ view: "metro-report-detail", selectedMetroReportId: id, pendingMetroReportType: null }),
  openEditMetroReport: (id) =>
    set({ view: "metro-report-form", selectedMetroReportId: id, pendingMetroReportType: null }),
  // VBT (Vacuum Box Testing) — sixth main category, own form + preview.
  // editingVbtReportId = null means a brand-new report.
  openNewVbtReport: () =>
    set({ view: "vbt-report-form", selectedVbtReportId: null, editingVbtReportId: null }),
  openVbtReport: (id) =>
    set({ view: "vbt-report-detail", selectedVbtReportId: id, editingVbtReportId: null }),
  openEditVbtReport: (id) =>
    set({ view: "vbt-report-form", selectedVbtReportId: id, editingVbtReportId: id }),
  setEditingVbtReportId: (id) =>
    set({ editingVbtReportId: id }),
  // ECT (Eddy Current Testing) — seventh main category, own form + preview.
  // editingEctReportId = null means a brand-new report.
  openNewEctReport: () =>
    set({ view: "ect-report-form", selectedEctReportId: null, editingEctReportId: null }),
  openEctReport: (id) =>
    set({ view: "ect-report-detail", selectedEctReportId: id, editingEctReportId: null }),
  openEditEctReport: (id) =>
    set({ view: "ect-report-form", selectedEctReportId: id, editingEctReportId: id }),
  setEditingEctReportId: (id) =>
    set({ editingEctReportId: id }),
  // RFET (Remote Field Electromagnetic Testing) — eighth module entry,
  // front page only for now; same workflow shape, independent storage.
  openNewRfetReport: () =>
    set({ view: "rfet-report-form", selectedRfetReportId: null, editingRfetReportId: null }),
  openRfetReport: (id) =>
    set({ view: "rfet-report-detail", selectedRfetReportId: id, editingRfetReportId: null }),
  openEditRfetReport: (id) =>
    set({ view: "rfet-report-form", selectedRfetReportId: id, editingRfetReportId: id }),
  setEditingRfetReportId: (id) =>
    set({ editingRfetReportId: id }),
  // Hardness Testing — ninth main category, own form + preview.
  // editingHardnessReportId = null means a brand-new report.
  openNewHardnessReport: () =>
    set({ view: "hardness-report-form", selectedHardnessReportId: null,
  selectedRlaReportId: null, editingHardnessReportId: null }),
  openHardnessReport: (id) =>
    set({ view: "hardness-report-detail", selectedHardnessReportId: id, editingHardnessReportId: null }),
  openEditHardnessReport: (id) =>
    set({ view: "hardness-report-form", selectedHardnessReportId: id, editingHardnessReportId: id }),
  // RLA (Remaining Life Assessment) — the editor's step 1 creates new
  // reports (client / report number / location), so "new" just opens it
  // with no selection.
  openRlaForm: () => set({ view: "rla-report-form", selectedRlaReportId: null }),
  openRlaReport: (id) => set({ view: "rla-report-detail", selectedRlaReportId: id }),
  openEditRlaReport: (id) => set({ view: "rla-report-form", selectedRlaReportId: id }),
  setEditingHardnessReportId: (id) =>
    set({ editingHardnessReportId: id }),
  // UT (GOV) — tenth main category: TWO independent variants (Vessel UT /
  // Piping UT) picked in the selector, sharing one storage table + editor.
  openNewUtGovReport: (type) =>
    set({ view: "ut-gov-report-form", pendingUtGovReportType: type, selectedUtGovReportId: null, editingUtGovReportId: null }),
  openUtGovReport: (id) =>
    set({ view: "ut-gov-report-detail", selectedUtGovReportId: id, editingUtGovReportId: null, pendingUtGovReportType: null }),
  openEditUtGovReport: (id) =>
    set({ view: "ut-gov-report-form", selectedUtGovReportId: id, editingUtGovReportId: id, pendingUtGovReportType: null }),
  setEditingUtGovReportId: (id) =>
    set({ editingUtGovReportId: id }),
  // Borescope Inspection — eleventh main category, own form + preview.
  // editingBorescopeReportId = null means a brand-new report.
  openNewBorescopeReport: () =>
    set({ view: "borescope-report-form", selectedBorescopeReportId: null, editingBorescopeReportId: null }),
  openBorescopeReport: (id) =>
    set({ view: "borescope-report-detail", selectedBorescopeReportId: id, editingBorescopeReportId: null }),
  openEditBorescopeReport: (id) =>
    set({ view: "borescope-report-form", selectedBorescopeReportId: id, editingBorescopeReportId: id }),
  setEditingBorescopeReportId: (id) =>
    set({ editingBorescopeReportId: id }),
  // Hose Scope Inspection — twelfth main category, own form + preview.
  // editingHoseScopeReportId = null means a brand-new report.
  openNewHoseScopeReport: () =>
    set({ view: "hosescope-report-form", selectedHoseScopeReportId: null, editingHoseScopeReportId: null }),
  openHoseScopeReport: (id) =>
    set({ view: "hosescope-report-detail", selectedHoseScopeReportId: id, editingHoseScopeReportId: null }),
  openEditHoseScopeReport: (id) =>
    set({ view: "hosescope-report-form", selectedHoseScopeReportId: id, editingHoseScopeReportId: id }),
  setEditingHoseScopeReportId: (id) =>
    set({ editingHoseScopeReportId: id }),
  // Tank RLA — thirteenth main category, own form + preview (completely
  // separate report type; the RLA module is not touched).
  openNewTankRlaReport: () =>
    set({ view: "tank-rla-report-form", selectedTankRlaReportId: null, editingTankRlaReportId: null }),
  openTankRlaReport: (id) =>
    set({ view: "tank-rla-report-detail", selectedTankRlaReportId: id, editingTankRlaReportId: null }),
  openEditTankRlaReport: (id) =>
    set({ view: "tank-rla-report-form", selectedTankRlaReportId: id, editingTankRlaReportId: id }),
  setEditingTankRlaReportId: (id) =>
    set({ editingTankRlaReportId: id }),
  openEditPipelineReport: (id) =>
    set({
      view: "pipeline-report-form",
      editingPipelineReportId: id,
      pendingPipelineReportType: null,
      pendingEquipmentType: null,
      pendingVesselOrientation: null,
    }),
  setEditingPipelineReportId: (id) => set({ editingPipelineReportId: id }),
  setUser: (u) =>
    set((s) => ({
      user: u,
      // On login, route to the appropriate dashboard
      view: u
        ? u.dashboardRole === "ADMIN"
          ? "admin-dashboard"
          : "employee-dashboard"
        : s.view,
    })),
  refresh: () => set((s) => ({ refreshKey: s.refreshKey + 1 })),
}));
