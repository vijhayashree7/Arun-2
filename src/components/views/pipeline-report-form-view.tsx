"use client";

import { ClickableSteps } from "@/components/step-indicator";
import { useEffect, useRef, useState, useCallback, useMemo, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Save,
  Loader2,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  AlertCircle,
  Download,
  Camera,
  Type,
  Columns3,
  X,
  Minus,
  PenTool,
  FileText,
  Image as ImageIcon,
  Droplet,
  Upload,
  CheckCircle2,
  RefreshCw,
  Magnet,
  Zap,
  Gauge,
  Hourglass,
  Eye,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatWithUnit, isBareNumber } from "@/lib/dpt-units";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RichTextArea } from "@/components/rich-text";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAppStore, type PipelineReportType, type EquipmentType, type VesselOrientation } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { AuthImage } from "@/components/auth-image";
import { resolveClientLogo } from "@/lib/client-logo-mapping";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "@/lib/reviewed-by";
import {
  parseThicknessTablesConfig,
  serializeThicknessTablesConfig,
  generateThicknessTableId,
  defaultThicknessTableLabel,
  thicknessTableHeading,
  DEFAULT_TABLE_ID,
  type ThicknessTableConfig,
} from "@/lib/thickness-tables";
import { UT_FREQUENCIES } from "@/lib/metro-form";
import {
  EMPTY_RLA_SHELL_CALC,
  normalizeRlaShellCalc,
  computeRlaShell,
  fmtRlaRate,
  fmtRlaMonthYear,
  RLA_DIAMETER_UNITS,
  RLA_THICKNESS_UNITS,
  RLA_PRESSURE_UNITS,
  RLA_STRESS_UNITS,
  RLA_TEMPERATURE_UNITS,
  type RlaShellCalcState,
} from "@/lib/rla-shell-calc";
import {
  EMPTY_RLA_DISH_CALC,
  normalizeRlaDishCalc,
  computeRlaDish,
  RLA_DISH_HEAD_TYPES,
  RLA_DISH_HEAD_CLAUSE,
  RLA_DISH_HEAD_FORMULA,
  rlaDishInputsFor,
  type RlaDishHeadType,
  type RlaDishCalcState,
} from "@/lib/rla-dish-calc";
import { RlaNozzleEditor } from "@/components/views/rla-nozzle-editor";
import { fmtReportDateDMY } from "@/lib/report-frontpage";
import {
  // RLE Hardness section — reuses the Hardness Testing module's own
  // form-model helpers, options and auto-calculations verbatim (the
  // hardness module itself is NOT modified).
  HARDNESS_MEASUREMENT_COLUMNS,
  HARDNESS_INSTRUMENT_TYPE_OPTIONS,
  HARDNESS_UNIT_OPTIONS,
  HARDNESS_RESULT_OPTIONS,
  HARDNESS_CUSTOM_SENTINEL,
  HARDNESS_SL_NO_EXAMPLE,
  type HardnessMeasurementKey,
  type HardnessResultGroup,
  blankResultGroup,
  blankReadingRow,
  hardnessColumnAverage,
  hardnessInstrumentType,
  hardnessUnit,
  newHardnessRowId,
} from "@/lib/hardness-form";
import {
  vutmMinOfSpots,
  vutmWallLossPct,
  vutmWallLossDisplay,
  vutmRowsFromReport,
  emptyVutmRow,
  VUTM_COMPONENT_TYPES,
  VUTM_DIRECTIONS,
  VUTM_NOZZLE_ID_SUGGESTIONS,
  VUTM_MOC_SUGGESTIONS,
  VUTM_METHOD_SUGGESTIONS,
  VUTM_COUPLANT_SUGGESTIONS,
  VUTM_CRYSTAL_SUGGESTIONS,
  utmFormatMm,
  utmIsNozzleType,
  utmIsValidCsSchedule,
  VUTM_CS_SCHEDULE_OPTIONS,
  type VutmRow,
  type VutmClockRow,
  type VutmDirectionRow,
  type VutmClockKey,
  type VesselOrientation as VutmOrientation,
} from "@/lib/vutm-rows";
// Size / Schedule / WT reference configuration — VESSEL_UTM ONLY (the two
// orientations carry separate chart data; the Piping UT configuration in
// src/lib/domain/pipe-standards.ts is NOT used or modified here).
import {
  vutmHNpsOptions,
  vutmVSizeOptions,
  vutmChartFor,
  vutmSchedulesForChart,
  vutmScheduleKey,
  vutmScheduleMatches,
  vutmScheduleShort,
  vutmFractionDisplay,
  vutmWtForChart,
  type VutmChart,
} from "@/lib/vessel-ut-reference";
// Piping UT reference — the client's Steel Pipes – Pipe Schedule Chart
// (chart column order, fractional NPS ordering, schedule display labels,
// outside-diameter display for the "Dia mm (inch)" column).
import {
  PIPE_CHART_SCHEDULES,
  pipeDiaDisplay,
  pipeScheduleLabel,
  pipeSizeLabel,
  pipeSizeValue,
} from "@/lib/domain/pipe-standards";

/**
 * Sentinel value for the "— Clear selection —" option in the UT chart-sheet
 * dropdowns (Radix SelectItem forbids an empty-string value). Handlers map
 * it back to "" so a wrong pick can be removed and re-entered.
 */
const SELECT_CLEAR = "__clear__";
// Smart suggestions / autocomplete (previously saved report values).
import {
  SuggestInput,
  type SuggestInputProps,
} from "@/components/ui/suggest-input";
import { PIPELINE_FIELD_SUGGESTION_KEYS } from "@/lib/domain/report-suggestion-fields";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";

// ---------- REPORT TYPE METADATA ----------

const REPORT_TYPE_INFO: Record<PipelineReportType, {
  title: string;            // PDF title
  shortLabel: string;       // sidebar / list badge
  formHeading: string;      // shown at top of form
  formDescription: string;
  step2Label: string;       // middle step name
  accent: string;           // badge color class
  /** When true, the form shows a "Coming soon" notice instead of an
   * inspection table. The user can still fill in the header, save, and
   * submit, but the type-specific inspection data entry is disabled. */
  comingSoon?: boolean;
}> = {
  PIPELINE_THICKNESS: {
    title: "PIPELINE THICKNESS MEASUREMENT REPORT",
    shortLabel: "Thickness",
    formHeading: "New Pipeline Thickness Report",
    formDescription: "UT thickness measurement at clock positions (12/3/6/9 o'clock).",
    step2Label: "Measurements",
    accent: "border-emerald-500 text-emerald-700",
  },
  PIPELINE_VISUAL: {
    title: "PIPELINE VISUAL INSPECTION REPORT",
    shortLabel: "Visual",
    formHeading: "New Pipeline Visual Inspection Report",
    formDescription: "External surface, coating, corrosion, leakage observations at multiple points.",
    step2Label: "Observations",
    accent: "border-blue-500 text-blue-700",
  },
  PIPELINE_CONDITION: {
    title: "PIPELINE CONDITION ASSESSMENT REPORT",
    shortLabel: "Condition",
    formHeading: "New Pipeline Condition Assessment Report",
    formDescription: "Overall condition rating, risk priority, recommendations, next inspection.",
    step2Label: "Assessment",
    accent: "border-amber-500 text-amber-700",
  },
  PIPELINE_DPT: {
    title: "DYE PENETRANT TESTING REPORT",
    shortLabel: "DPT/DPPT",
    formHeading: "New DPT / DPPT Dye Penetrant Testing Report",
    formDescription: "Dye penetrant testing with complete Dye Penetrant Procedure, Consumable Details, observation table, and Accept/Reject results.",
    step2Label: "DPT Observations",
    accent: "border-[#9ca3af] text-zinc-800",
  },
  PIPELINE_MPT: {
    title: "MAGNETIC PARTICLE TESTING REPORT",
    shortLabel: "MPT",
    formHeading: "New MPT – Magnetic Particle Testing Report",
    formDescription: "Magnetic particle inspection with MPT parameters, consumable details, observation table, and Accept/Reject results.",
    step2Label: "MPT Observations",
    accent: "border-blue-500 text-blue-700",
  },
  PIPELINE_WELD_SCAN: {
    title: "WELD SCAN REPORT",
    shortLabel: "Weld Scan",
    formHeading: "New Weld Scan Report",
    formDescription: "Weld scan inspection with observation table and Accept/Reject results.",
    step2Label: "Weld Scan Observations",
    accent: "border-cyan-500 text-cyan-700",
  },
  VESSEL_DPT: {
    title: "VESSEL DYE PENETRANT TESTING REPORT",
    shortLabel: "Vessel DPT",
    formHeading: "New Vessel DPT Report",
    formDescription: "Vessel dye penetrant testing with DPT parameters, consumable details, testing details table, and photographs.",
    step2Label: "DPT Details",
    accent: "border-[#9ca3af] text-zinc-800",
  },
  VESSEL_MPT: {
    title: "VESSEL MAGNETIC PARTICLE TESTING REPORT",
    shortLabel: "Vessel MPT",
    formHeading: "New Vessel MPT Report",
    formDescription: "Vessel magnetic particle testing with MPT parameters, consumable details, testing details table, and photographs.",
    step2Label: "MPT Details",
    accent: "border-blue-500 text-blue-700",
  },
  VESSEL_WELD_SCAN: {
    title: "VESSEL WELD SCAN REPORT",
    shortLabel: "Vessel Weld Scan",
    formHeading: "New Vessel Weld Scan Report",
    formDescription: "Vessel weld scan with Weld Scan Testing Parameters, Weld Scan Testing Details table, and photographs.",
    step2Label: "Weld Scan Details",
    accent: "border-cyan-500 text-cyan-700",
  },
  VESSEL_UTM: {
    title: "VESSEL UT THICKNESS MEASUREMENT REPORT",
    shortLabel: "Vessel UT Thickness",
    formHeading: "New Vessel UT Thickness Measurement Report",
    formDescription: "Vessel UT thickness measurement with UT Thickness Measurement Parameters, orientation-based readings tables (shells, dish ends, nozzles), and photographs.",
    step2Label: "UT Thickness Readings",
    accent: "border-emerald-500 text-emerald-700",
  },
  VESSEL_COMBINED: {
    title: "COMBINED NDT INSPECTION REPORT",
    shortLabel: "Combined NDT",
    formHeading: "New Combined NDT Report",
    formDescription: "One report combining the existing Vessel sections in a fixed order: UT (table + UTMS), Weld Scan (table + Weld Scan MS), MPT (table + MPT MS), DPT (table + DPT Photograph).",
    step2Label: "Inspection Findings",
    accent: "border-amber-500 text-amber-700",
  },
  RLE: {
    title: "REMAINING LIFE EVALUATION REPORT",
    shortLabel: "RLA",
    formHeading: "New RLA (Remaining Life Assessment) Report",
    formDescription: "Remaining Life Assessment — one report with the five testing sections in order: UT Thickness Measurement, Ultrasonic Weld Scanning, MPT, DPT, Hardness Testing.",
    step2Label: "Inspection Details",
    accent: "border-indigo-500 text-indigo-700",
  },
  TANK_DPT: {
    title: "STORAGE TANK DYE PENETRANT TESTING REPORT",
    shortLabel: "Tank DPT",
    formHeading: "New Tank DPT Report",
    formDescription: "Storage tank dye penetrant testing with DPT parameters, consumable details, testing details table, and photographs.",
    step2Label: "DPT Details",
    accent: "border-fuchsia-500 text-fuchsia-700",
  },
  TANK_MPT: {
    title: "STORAGE TANK MAGNETIC PARTICLE TESTING REPORT",
    shortLabel: "Tank MPT",
    formHeading: "New Tank MPT Report",
    formDescription: "Storage tank magnetic particle testing with MPT parameters, consumable details, testing details table, and photographs.",
    step2Label: "MPT Details",
    accent: "border-blue-500 text-blue-700",
  },
  TANK_WELD_SCAN: {
    title: "STORAGE TANK WELD SCAN REPORT",
    shortLabel: "Tank Weld Scan",
    formHeading: "New Tank Weld Scan Report",
    formDescription: "Storage tank weld scan with Weld Scan Testing Parameters, Weld Scan Testing Details table, and photographs.",
    step2Label: "Weld Scan Details",
    accent: "border-sky-500 text-sky-700",
  },
  TANK_UTM: {
    title: "STORAGE TANK UT THICKNESS MEASUREMENT REPORT",
    shortLabel: "Tank UT Thickness",
    formHeading: "New Tank UT Thickness Measurement Report",
    formDescription: "Storage tank UT thickness measurement with UT Thickness Measurement Parameters, course/plate clock-position readings, and photographs.",
    step2Label: "UT Thickness Readings",
    accent: "border-teal-500 text-teal-700",
  },
  // VESSEL_VISUAL is reserved (shown as a "Coming soon" card in the
  // selector only). Reports of this type cannot be created — the API
  // refuses the type — so this entry is never reached in practice; it
  // only keeps the Record<PipelineReportType, …> type complete.
  VESSEL_VISUAL: {
    title: "VESSEL VISUAL INSPECTION REPORT",
    shortLabel: "Vessel Visual",
    formHeading: "New Vessel Visual Inspection Report",
    formDescription: "Coming soon for vessels.",
    step2Label: "Visual Inspection",
    accent: "border-zinc-400 text-zinc-600",
    comingSoon: true,
  },
};

// ---------- TYPES ----------

interface ClientItem {
  id: string;
  name: string;
  // The clients API returns all scalar fields by default, including
  // logoPath. Used by the logo banner in Step 1 as the secondary
  // resolution tier (after the static client-name map).
  logoPath?: string | null;
  plants: Array<{ id: string; name: string; location: string | null }>;
}

interface ComponentTypeItem {
  id: string;
  code: string;
  label: string;
}

interface PipeStandardItem {
  id: string;
  standard: string;
  edition: string;
  nominalSizeInch: string;
  schedule: string;
  wallThicknessMm: number;
  isVerified: boolean;
}

interface MeasurementRow {
  id?: string;
  pointNo: string;
  sortOrder: number;
  /** Table-group partition key. Defaults to "default" (primary table). */
  tableGroup: string;
  pipeSizeInch: string;
  pipeSchedule: string;
  nominalThicknessMm: number | null;
  standardId: string | null;
  componentTypeCode: string;
  componentTypeId: string | null;
  northMm: string;
  northStatus: "Measured" | "NotMeasured" | "NotApplicable";
  eastMm: string;
  eastStatus: "Measured" | "NotMeasured" | "NotApplicable";
  southMm: string;
  southStatus: "Measured" | "NotMeasured" | "NotApplicable";
  westMm: string;
  westStatus: "Measured" | "NotMeasured" | "NotApplicable";
  observedMinimumMm: number | null;
  findingsComments: string;
  customColumnValues: string; // JSON: {colId: value}
  _isNew?: boolean;
}

interface ReportHeader {
  reportNumber: string;
  // reportType is fixed at creation time. For new reports it's set from
  // `pendingPipelineReportType` in the store. For existing reports it's
  // loaded from the API. It's included in the header object so saveHeader
  // sends it on POST (the API uses it on create; ignored on PUT).
  reportType: PipelineReportType;
  // Equipment type ("PIPING" | "VESSEL") selected in the report-creation
  // flow. Persisted on the report. vesselOrientation is set ONLY for
  // VESSEL_UTM reports ("HORIZONTAL" | "VERTICAL" — picked in the
  // selector) and decides the readings-table structure; "" for all
  // other report types and legacy rows.
  equipmentType: string;
  vesselOrientation: string;
  // RLA first page — reference-diagram image layout ("PORTRAIT" |
  // "LANDSCAPE"). Empty for every other report type / legacy rows.
  rleFrontImageLayout: string;
  clientId: string;
  plantId: string;
  inspectionArea: string;
  pipelineDescription: string;
  pipelineIdentificationNumber: string;
  isometricDrawingNumber: string;
  materialOfConstruction: string;
  applicableStandard: string;
  standardEdition: string;
  inspectionDate: string; // preserved for backward compat
  fromDate: string;
  toDate: string;
  primaryPhotoPath: string;
  findingsSummary: string;
  comments: string;
  inspectionDescription: string;
  customColumns: string; // JSON array of {id, name, unit}
  // ─── NEW REPORT SECTIONS (all report types) ───
  siteObservationSummary: string;
  results: string;
  conclusion: string;
  // ─── SIGN-OFF FIELDS ───
  inspectorName: string;          // editable — Inspected By name
  inspectorDesignation: string;
  inspectedByDate: string;        // editable — Inspected By date (yyyy-mm-dd)
  secondReviewedByName: string;
  secondReviewedByDesignation: string;
  secondReviewedAt: string;       // editable — Reviewed By date (yyyy-mm-dd)
  approvedByName: string;         // editable — Approved By name
  approvedByDesignation: string;
  // ─── DPT / DPPT FIELDS ───
  dptDateOfExamination: string;
  dptSolventCleaner: string;
  dptPenetrant: string;
  dptDeveloper: string;
  // Piping DPT consumables — split Type / Make + Product / Description
  // (the legacy combined strings above stay in sync on save).
  dptSolventMake: string;
  dptSolventProduct: string;
  dptPenetrantMake: string;
  dptPenetrantProduct: string;
  dptDeveloperMake: string;
  dptDeveloperProduct: string;
  dptCustomColumns: string;
  // ─── DYE PENETRANT PROCEDURE FIELDS ───
  // Two-column "DYE PENETRANT PROCEDURE" section. All editable/typeable.
  dptTestingStandard: string;
  dptAcceptanceCriteria: string;
  dptSurfacePreparation: string;
  dptSurfaceTemperature: string;
  dptPenetrantType: string;
  dptPenetrantProcess: string;
  dptMethodOfPreCleaning: string;
  dptDryingTimeAfterPreCleaning: string;
  dptMethodOfApplyingPenetrant: string;
  dptPenetratingTime: string;
  dptMethodOfRemovingExcessPenetrant: string;
  dptMethodOfApplyingDeveloper: string;
  dptDevelopmentTime: string;
  dptInterpretationTime: string;
  dptLightingEquipment: string;
  dptPostCleaning: string;
  // ─── MPT (MAGNETIC PARTICLE TESTING) FIELDS ───
  mptDateOfExamination: string;
  mptTestingStandard: string;
  mptAcceptanceCriteria: string;
  mptSurfacePreparation: string;
  mptSurfaceTemperature: string;
  mptInstrumentSerialNo: string;
  mptTypeOfInstrument: string;
  mptTypeOfMagnetization: string;
  mptCalibrationDate: string;
  mptMethod: string;
  mptTypeOfCurrent: string;
  mptAcYokeLiftingCapacity: string;
  mptContrastMedium: string;
  mptMethodOfPreCleaning: string;
  mptMethodOfApplyingWhiteContrast: string;
  mptAcYokePoleSpacing: string;
  mptMagneticMedium: string;
  mptMethodOfApplyingMagneticMedium: string;
  mptDevelopmentTime: string;
  mptInterpretationTime: string;
  mptLightingEquipment: string;
  mptPostCleaning: string;
  // MPT Consumable Details
  mptWhiteContrast: string;
  mptWetParticleIronInk: string;
  mptWhiteContrastMake: string;
  mptWhiteContrastProduct: string;
  mptInkMake: string;
  mptInkProduct: string;
  mptCustomColumns: string;
  // ─── UT (ULTRASONIC TEST) FIELDS ───
  utSubContract: string;
  utProject: string;
  utJobLocation: string;
  utJobDescription: string;
  utMaterial: string;
  utCouplant: string;
  utReferenceDocuments: string;
  utProcedureNo: string;
  utAcceptanceStandard: string;
  utUfdDetails: string;
  utCalibrationBlock: string;
  utExtentOfExamination: string;
  utSurfaceCondition: string;
  utReferenceLevel: string;
  utFlawSizingTechnique: string;
  utInspectionNote: string;
  utEquipmentRows: string;
  utProbeRows: string;
  utTestResultRows: string;
  utCustomColumns: string;
  // ─── WELD SCAN SPECIFIC FIELDS ───
  wsScanningCalibrationBlock: string;
  wsScanningCalibrationBlockSpec: string;  // admin-configured exact spec / step values
  wsProbeTypeHidden: boolean;              // Test Results Probe Type column hidden (display-only)
  wsScanningReferenceLevel: string;
  wsScanningExtentOfExamination: string;
  wsScanningSurfaceCondition: string;
  wsScanningFlawSizingTechnique: string;
  wsInstrumentRows: string;
  wsProbeRows: string;
  wsTestResultRows: string;
  // ─── VESSEL DPT CONSUMABLE DETAILS ───
  // Separate Make / Product / Batch Number / Expiry Date entry for each
  // consumable (Solvent, Penetrant, Developer). Populated when
  // reportType = VESSEL_DPT.
  vdptSolventMake: string;
  vdptSolventProduct: string;
  vdptSolventBatchNo: string;
  vdptSolventExpiry: string;
  vdptPenetrantMake: string;
  vdptPenetrantProduct: string;
  vdptPenetrantBatchNo: string;
  vdptPenetrantExpiry: string;
  vdptDeveloperMake: string;
  vdptDeveloperProduct: string;
  vdptDeveloperBatchNo: string;
  vdptDeveloperExpiry: string;
  // ─── VESSEL MPT CONSUMABLE DETAILS ───
  // Separate Make / Product / Lot Number / Expiry Date entry for each
  // consumable (White Contrast, Wet Particle Iron Ink). Populated when
  // reportType = VESSEL_MPT. The MPT parameters reuse the mpt* fields
  // above; the testing-details rows live in the local vmptRows state and
  // are persisted as the vmptRows JSON column.
  vmptWhiteContrastMake: string;
  vmptWhiteContrastProduct: string;
  vmptWhiteContrastLotNo: string;
  vmptWhiteContrastExpiry: string;
  vmptInkMake: string;
  vmptInkProduct: string;
  vmptInkLotNo: string;
  vmptInkExpiry: string;
  vmptTypeOfInstrument: string;
  vmptTypeOfMagnetization: string;
  vmptRows: string;
  // ─── VESSEL WELD SCAN FIELDS ───
  // Populated when reportType = VESSEL_WELD_SCAN. Completely separate
  // from the Piping Weld Scan (PIPELINE_WELD_SCAN / ws* fields above —
  // those stay untouched). Dates are strings in "YYYY-MM-DD" form in the
  // header (converted to DateTime by the API, like the MPT/DPT dates).
  // General Information
  vwsDateOfExamination: string;
  vwsTestingStandard: string;
  vwsAcceptanceCriteria: string;
  vwsUtProcedure: string;
  // Equipment Details
  vwsEquipmentMake: string;
  vwsEquipmentModel: string;
  vwsEquipmentSerialNo: string;
  vwsCalibrationDueDate: string;
  // Cable Details
  vwsCableLength: string;
  vwsCableType: string;
  // Probe Details — fixed 4-probe grid JSON (Longitudinal Wave 0°,
  // Shear Wave 45° / 60° / 70°). The user types the actual inspection
  // values (frequency / size / serial no.) for each probe.
  vwsProbeDetails: string;
  // Calibration Details
  vwsCalibrationBlock: string;
  vwsCalibrationBlockSpec: string;  // admin-configured exact spec / step values
  vwsCalibrationBlockMoc: string;
  vwsReferenceReflector: string;
  vwsReferenceLevel: string;
  // Other Testing Parameters
  vwsFlawSizingTechnique: string;
  vwsSurfaceTemperature: string;
  vwsTestingMethod: string;
  vwsCouplant: string;
  vwsSurfacePreparation: string;
  vwsSurfaceFinish: string;
  vwsExtentOfScanning: string;
  // Testing Details rows JSON (Vessel column set) — written from the
  // local vwsRows state on save.
  vwsDetailRows: string;
  // ─── VESSEL UT THICKNESS MEASUREMENT FIELDS ───
  // Populated when reportType = VESSEL_UTM. Completely separate from the
  // Piping Thickness Measurement (PIPELINE_THICKNESS — which keeps its
  // own ThicknessMeasurement rows) and from the Vessel Weld Scan vws*
  // fields above. Dates are strings in "YYYY-MM-DD" form in the header
  // (converted to DateTime by the API, like the other report types).
  vutmDateOfExamination: string;
  vutmTestingStandard: string;
  vutmAcceptanceCriteria: string;
  vutmUtProcedure: string;
  vutmEquipmentMake: string;
  vutmEquipmentModel: string;
  vutmEquipmentSerialNo: string;
  vutmCalibrationDueDate: string;
  vutmCableLengthAndType: string;
  // RLA (RLE) split cable fields — shown as two rows (Cable Type → Cable
  // Length with a fixed meters unit) in the RLA UT Thickness Measurement
  // Parameters table. Other report types keep the combined row.
  rleCableType: string;
  rleCableLength: string;
  // Longitudinal Wave (0°) probe rows JSON — repeatable rows of
  // { frequency, probeSize, serialNo }.
  vutmLwProbeRows: string;
  vutmTypeOfCrystal: string;
  vutmCalibrationBlock: string;
  vutmSurfaceTemperature: string;
  vutmMethod: string;
  vutmCouplant: string;
  vutmSurfacePreparation: string;
  vutmSurfaceFinish: string;
  // Wall Loss (%) column inclusion for the on-screen report + PDF
  // (checkbox on the Wall Loss column heading, VESSEL_UTM only).
  vutmWallLossInReport: boolean;
  tutmWallLossInReport: boolean;
  // Readings rows JSON (shell / dish / nozzle) — written from the local
  // vutmShellRows / vutmDishRows / vutmNozzleRows state on save.
  vutmShellRows: string;
  vutmDishRows: string;
  vutmNozzleRows: string;
  // ─── TANK (STORAGE TANK) FIELDS ───
  // Populated when reportType = TANK_DPT / TANK_MPT / TANK_WELD_SCAN /
  // TANK_UTM (the Tank equipment category — Storage Tank). Completely
  // separate from the Vessel vws*/vutm* and Piping dpt*/mpt*/ws* fields
  // above — storage-tank reports never read or write Vessel/Piping
  // fields. Dates are strings in "YYYY-MM-DD" form in the header
  // (converted to DateTime by the API, like the other report types).
  // TANK DPT (TANK_DPT)
  tdptDateOfExamination: string;
  tdptTestingStandard: string;
  tdptAcceptanceCriteria: string;
  tdptSurfacePreparation: string;
  tdptSurfaceTemperature: string;
  tdptPenetrantType: string;
  tdptPenetrantProcess: string;
  tdptMethodOfPreCleaning: string;
  tdptDryingTimeAfterPreCleaning: string;
  tdptMethodOfApplyingPenetrant: string;
  tdptPenetratingTime: string;
  tdptMethodOfRemovingExcessPenetrant: string;
  tdptMethodOfApplyingDeveloper: string;
  tdptDevelopmentTime: string;
  tdptInterpretationTime: string;
  tdptLightingEquipment: string;
  tdptPostCleaning: string;
  tdptSolventMake: string;
  tdptSolventProduct: string;
  tdptSolventBatchNo: string;
  tdptSolventExpiry: string;
  tdptPenetrantMake: string;
  tdptPenetrantProduct: string;
  tdptPenetrantBatchNo: string;
  tdptPenetrantExpiry: string;
  tdptDeveloperMake: string;
  tdptDeveloperProduct: string;
  tdptDeveloperBatchNo: string;
  tdptDeveloperExpiry: string;
  // Testing-details rows JSON — written from the local tdptRows state
  // on save.
  tdptObservationRows: string;
  // TANK MPT (TANK_MPT)
  tmptDateOfExamination: string;
  tmptTestingStandard: string;
  tmptAcceptanceCriteria: string;
  tmptSurfacePreparation: string;
  tmptSurfaceTemperature: string;
  tmptInstrumentSerialNo: string;
  tmptCalibrationDate: string;
  tmptMethod: string;
  tmptTypeOfCurrent: string;
  tmptAcYokeLiftingCapacity: string;
  tmptContrastMedium: string;
  tmptMethodOfPreCleaning: string;
  tmptMethodOfApplyingWhiteContrast: string;
  tmptAcYokePoleSpacing: string;
  tmptMagneticMedium: string;
  tmptMethodOfApplyingMagneticMedium: string;
  tmptDevelopmentTime: string;
  tmptInterpretationTime: string;
  tmptLightingEquipment: string;
  tmptPostCleaning: string;
  tmptWhiteContrastMake: string;
  tmptWhiteContrastProduct: string;
  tmptWhiteContrastLotNo: string;
  tmptWhiteContrastExpiry: string;
  tmptInkMake: string;
  tmptInkProduct: string;
  tmptInkLotNo: string;
  tmptInkExpiry: string;
  tmptTypeOfInstrument: string;
  tmptTypeOfMagnetization: string;
  // Testing-details rows JSON — written from the local tmptRows state
  // on save.
  tmptRows: string;
  // TANK WELD SCAN (TANK_WELD_SCAN)
  twsDateOfExamination: string;
  twsTestingStandard: string;
  twsAcceptanceCriteria: string;
  twsUtProcedure: string;
  twsEquipmentMake: string;
  twsEquipmentModel: string;
  twsEquipmentSerialNo: string;
  twsCalibrationDueDate: string;
  twsCableLength: string;
  twsCableType: string;
  // Probe Details — fixed 4-probe grid JSON (Longitudinal Wave 0°,
  // Shear Wave 45° / 60° / 70°). The user types the actual inspection
  // values for each probe.
  twsProbeDetails: string;
  twsCalibrationBlock: string;
  twsCalibrationBlockMoc: string;
  twsReferenceReflector: string;
  twsReferenceLevel: string;
  twsFlawSizingTechnique: string;
  twsSurfaceTemperature: string;
  twsTestingMethod: string;
  twsCouplant: string;
  twsSurfacePreparation: string;
  twsSurfaceFinish: string;
  twsExtentOfScanning: string;
  // Testing-details rows JSON — written from the local twsRows state
  // on save.
  twsDetailRows: string;
  // TANK UT THICKNESS MEASUREMENT (TANK_UTM)
  tutmDateOfExamination: string;
  tutmTestingStandard: string;
  tutmAcceptanceCriteria: string;
  tutmUtProcedure: string;
  tutmEquipmentMake: string;
  tutmEquipmentModel: string;
  tutmEquipmentSerialNo: string;
  tutmCalibrationDueDate: string;
  tutmCableLengthAndType: string;
  // Longitudinal Wave (0°) probe rows JSON — repeatable rows of
  // { frequency, probeSize, serialNo }.
  tutmLwProbeRows: string;
  tutmTypeOfCrystal: string;
  tutmCalibrationBlock: string;
  tutmSurfaceTemperature: string;
  tutmMethod: string;
  tutmCouplant: string;
  tutmSurfacePreparation: string;
  tutmSurfaceFinish: string;
  // Course/plate readings rows JSON (clock positions) — written from
  // the local tutmRows state on save.
  tutmPlateRows: string;
  // Condition fields default empty
  pipelineAgeYears: string;
  serviceFluid: string;
  operatingCondition: string;
  overallConditionRating: string;
  corrosionCondition: string;
  damageAssessment: string;
  previousInspectionRef: string;
  currentInspectionFindings: string;
  riskPriorityLevel: string;
  recommendations: string;
  nextInspectionRecommendation: string;
}

// ─── VESSEL WELD SCAN PROBE GRID ───
// One probe entry of the fixed 4-probe grid on the Weld Scan Testing
// Parameters section. The probe type / angle labels are structural
// (from the reference report layout) — frequency, probe size and
// serial number are typed by the user.
interface VwsProbeEntry {
  probeType: string;
  probeAngle: string;
  frequency: string;
  probeSize: string;
  serialNo: string;
}
// Structural 4-probe grid: Longitudinal Wave (0°) + three Shear Wave
// probes (45° / 60° / 70°). No inspection values are prefilled.
const VWS_PROBE_GRID_DEFAULTS: VwsProbeEntry[] = [
  { probeType: "Longitudinal Wave", probeAngle: "0°", frequency: "", probeSize: "", serialNo: "" },
  { probeType: "Shear Wave", probeAngle: "45°", frequency: "", probeSize: "", serialNo: "" },
  { probeType: "Shear Wave", probeAngle: "60°", frequency: "", probeSize: "", serialNo: "" },
  { probeType: "Shear Wave", probeAngle: "70°", frequency: "", probeSize: "", serialNo: "" },
];
function parseVwsProbes(json: string | null | undefined): VwsProbeEntry[] {
  try {
    const parsed = JSON.parse(json ?? "[]");
    if (Array.isArray(parsed) && parsed.length === VWS_PROBE_GRID_DEFAULTS.length) {
      return parsed.map((r: Record<string, unknown>, i: number) => ({
        probeType: String(r.probeType ?? VWS_PROBE_GRID_DEFAULTS[i].probeType),
        probeAngle: String(r.probeAngle ?? VWS_PROBE_GRID_DEFAULTS[i].probeAngle),
        frequency: String(r.frequency ?? ""),
        probeSize: String(r.probeSize ?? ""),
        serialNo: String(r.serialNo ?? ""),
      }));
    }
  } catch {}
  // Fall back to the structural defaults (labels only, values empty).
  return VWS_PROBE_GRID_DEFAULTS.map((p) => ({ ...p }));
}

// ─── PIPING WELD SCAN PROBE GRID ───
// The Test Probe Details table on PIPELINE_WELD_SCAN is a fixed
// structural grid: three Shear Wave probes (45° / 60° / 70°) and one
// Longitudinal Wave probe (0°). Probe type and angle are NOT editable —
// only the inspection values (frequency, size, probe no., range,
// reference / scanning dB) are typed by the user. Legacy reports that
// stored arbitrary rows are normalized to this grid: when exactly four
// rows are present the user-entered values are kept per index; the
// structural type / angle labels are always forced from the grid.
interface WsProbeEntry {
  probeType: string;
  probeAngle: string;
  frequency: string;
  size: string;
  probeNo: string;
  range: string;
  referenceDb: string;
  scanningDb: string;
  // Set when the user picked "Custom / Other" and is typing a free-text size.
  _sizeCustom?: boolean;
}
const WS_PROBE_GRID_DEFAULTS: WsProbeEntry[] = [
  { probeType: "Shear Wave", probeAngle: "45°", frequency: "", size: "", probeNo: "", range: "", referenceDb: "", scanningDb: "" },
  { probeType: "Shear Wave", probeAngle: "60°", frequency: "", size: "", probeNo: "", range: "", referenceDb: "", scanningDb: "" },
  { probeType: "Shear Wave", probeAngle: "70°", frequency: "", size: "", probeNo: "", range: "", referenceDb: "", scanningDb: "" },
  { probeType: "Longitudinal Wave", probeAngle: "0°", frequency: "", size: "", probeNo: "", range: "", referenceDb: "", scanningDb: "" },
];
function parseWsProbeRows(json: string | null | undefined): WsProbeEntry[] {
  try {
    const parsed = JSON.parse(json ?? "[]");
    if (Array.isArray(parsed) && parsed.length === WS_PROBE_GRID_DEFAULTS.length) {
      return parsed.map((r: Record<string, unknown>, i: number) => ({
        probeType: WS_PROBE_GRID_DEFAULTS[i].probeType,
        probeAngle: WS_PROBE_GRID_DEFAULTS[i].probeAngle,
        frequency: String(r.frequency ?? ""),
        size: String(r.size ?? ""),
        probeNo: String(r.probeNo ?? ""),
        range: String(r.range ?? ""),
        referenceDb: String(r.referenceDb ?? ""),
        scanningDb: String(r.scanningDb ?? ""),
        _sizeCustom: r._sizeCustom === true,
      }));
    }
  } catch {}
  // Fall back to the structural grid (labels only, values empty).
  return WS_PROBE_GRID_DEFAULTS.map((p) => ({ ...p }));
}

// ─── APPLICABLE STANDARD (Report Header) ───
// The Report Header "Applicable Standard" dropdown is driven by the report
// category (Piping / Vessel / Tank) and the inspection method (UT / DPT /
// MPT): each combination maps to its governing procedure code plus the
// matching ASME Section V examination article. The dimension standards
// (ASME B36.10M / B36.19M) are no longer offered here — they belong to the
// UT thickness dimension reference tables, not to the NDT procedure code.
// DptSelectControl appends a "Custom" item: picking it reveals a text
// input whose value is stored verbatim and printed in the report and PDF.
type ApplicableStandardInfo = { procedure: string; secV: string };
const APPLICABLE_STANDARDS: Record<string, ApplicableStandardInfo> = {
  "PIPELINE-UT":  { procedure: "ASME B31.3, 344.6.1",                 secV: "ASME Sec-V, Art. 4" },
  "PIPELINE-DPT": { procedure: "ASME B31.3, 344.4.1",                 secV: "ASME Sec-V, Art. 6" },
  "PIPELINE-MPT": { procedure: "ASME B31.3, 344.3.1",                 secV: "ASME Sec-V, Art. 7" },
  "VESSEL-UT":    { procedure: "ASME Sec. VIII Div. 1, App. 12, 12.1", secV: "ASME Sec-V, Art. 4" },
  "VESSEL-DPT":   { procedure: "ASME Sec. VIII Div. 1, App. 8",       secV: "ASME Sec-V, Art. 6" },
  "VESSEL-MPT":   { procedure: "ASME Sec. VIII Div. 1, App. 6",       secV: "ASME Sec-V, Art. 7" },
  "TANK-UT":      { procedure: "API 650, 8.3.1 and 8.3.2 & Annex U",  secV: "ASME Sec-V, Art. 4" },
  "TANK-DPT":     { procedure: "API 650, 8.4.1",                      secV: "ASME Sec-V, Art. 6" },
  "TANK-MPT":     { procedure: "API 650, 8.2.1",                      secV: "ASME Sec-V, Art. 7" },
};
// Report type → "CATEGORY-EXAMINATION" key for APPLICABLE_STANDARDS.
// UT covers Weld UT Scanning and UT thickness / UTM reports.
function applicableStandardKey(reportType: string): string {
  const category = reportType.startsWith("VESSEL_") ? "VESSEL" : reportType.startsWith("TANK_") ? "TANK" : "PIPELINE";
  // The Combined NDT report and the RLE module compose the Vessel sections
  // UT-first, so they key off the same governing procedure as the Vessel UT
  // module (the field stays fully user-editable in Step 1).
  if (reportType === "VESSEL_COMBINED" || reportType === "RLE") return "VESSEL-UT";
  const exam = /WELD_SCAN|THICKNESS|UTM$/.test(reportType) ? "UT" : reportType.endsWith("_DPT") ? "DPT" : reportType.endsWith("_MPT") ? "MPT" : "";
  return exam ? `${category}-${exam}` : "";
}
// Governing procedure code for a report type ("" when not applicable).
function applicableStandardFor(reportType: string): string {
  return APPLICABLE_STANDARDS[applicableStandardKey(reportType)]?.procedure ?? "";
}
// Matching ASME Section V examination article for a report type.
function secvArticleFor(reportType: string): string {
  return APPLICABLE_STANDARDS[applicableStandardKey(reportType)]?.secV ?? "";
}
// Dimension standards — still used by the UT thickness lookup tables
// (lookupNominal / lookupStandardId), never offered as Applicable
// Standard options.
const DIMENSION_STANDARDS = ["ASME B36.10M", "ASME B36.19M"];

const EMPTY_HEADER: ReportHeader = {
  reportNumber: "",
  reportType: "PIPELINE_THICKNESS", // overwritten from store on first render
  equipmentType: "",
  vesselOrientation: "",
  rleFrontImageLayout: "",
  clientId: "",
  plantId: "",
  inspectionArea: "",
  pipelineDescription: "",
  pipelineIdentificationNumber: "",
  isometricDrawingNumber: "",
  materialOfConstruction: "Carbon Steel",
  applicableStandard: applicableStandardFor("PIPELINE_THICKNESS"),
  standardEdition: "2018",
  inspectionDate: new Date().toISOString().slice(0, 10),
  fromDate: new Date().toISOString().slice(0, 10),
  toDate: new Date().toISOString().slice(0, 10),
  primaryPhotoPath: "",
  findingsSummary: "",
  comments: "",
  inspectionDescription: "",
  customColumns: "[]",
  // New report sections (all types)
  siteObservationSummary: "",
  results: "",
  conclusion: "",
  // Sign-off fields
  inspectorName: "",
  inspectorDesignation: "",
  inspectedByDate: "",
  secondReviewedByName: REVIEWED_BY_NAME,
  secondReviewedByDesignation: REVIEWED_BY_DESIGNATION,
  secondReviewedAt: "",
  approvedByName: "",
  approvedByDesignation: "",
  // DPT fields default empty
  dptDateOfExamination: new Date().toISOString().slice(0, 10),
  dptSolventCleaner: "",
  dptPenetrant: "",
  dptDeveloper: "",
  dptSolventMake: "",
  dptSolventProduct: "",
  dptPenetrantMake: "",
  dptPenetrantProduct: "",
  dptDeveloperMake: "",
  dptDeveloperProduct: "",
  dptCustomColumns: "[]",
  // Dye Penetrant Procedure fields default empty
  dptTestingStandard: "",
  dptAcceptanceCriteria: "",
  dptSurfacePreparation: "",
  dptSurfaceTemperature: "",
  dptPenetrantType: "",
  dptPenetrantProcess: "",
  dptMethodOfPreCleaning: "",
  dptDryingTimeAfterPreCleaning: "",
  dptMethodOfApplyingPenetrant: "",
  dptPenetratingTime: "",
  dptMethodOfRemovingExcessPenetrant: "",
  dptMethodOfApplyingDeveloper: "",
  dptDevelopmentTime: "",
  dptInterpretationTime: "",
  dptLightingEquipment: "",
  dptPostCleaning: "",
  // MPT fields default empty
  mptDateOfExamination: new Date().toISOString().slice(0, 10),
  mptTestingStandard: "",
  mptAcceptanceCriteria: "",
  mptSurfacePreparation: "",
  mptSurfaceTemperature: "",
  mptInstrumentSerialNo: "",
  mptTypeOfInstrument: "",
  mptTypeOfMagnetization: "",
  mptCalibrationDate: new Date().toISOString().slice(0, 10),
  mptMethod: "",
  mptTypeOfCurrent: "",
  mptAcYokeLiftingCapacity: "",
  mptContrastMedium: "",
  mptMethodOfPreCleaning: "",
  mptMethodOfApplyingWhiteContrast: "",
  mptAcYokePoleSpacing: "",
  mptMagneticMedium: "",
  mptMethodOfApplyingMagneticMedium: "",
  mptDevelopmentTime: "",
  mptInterpretationTime: "",
  mptLightingEquipment: "",
  mptPostCleaning: "",
  mptWhiteContrast: "",
  mptWetParticleIronInk: "",
  mptWhiteContrastMake: "",
  mptWhiteContrastProduct: "",
  mptInkMake: "",
  mptInkProduct: "",
  mptCustomColumns: "[]",
  // UT fields default empty
  utSubContract: "",
  utProject: "",
  utJobLocation: "",
  utJobDescription: "",
  utMaterial: "",
  utCouplant: "",
  utReferenceDocuments: "",
  utProcedureNo: "",
  utAcceptanceStandard: "",
  utUfdDetails: "",
  utCalibrationBlock: "",
  utExtentOfExamination: "",
  utSurfaceCondition: "",
  utReferenceLevel: "",
  utFlawSizingTechnique: "",
  utInspectionNote: "",
  utEquipmentRows: "[]",
  utProbeRows: "[]",
  utTestResultRows: "[]",
  utCustomColumns: "[]",
  // Weld Scan fields default empty
  wsScanningCalibrationBlock: "",
  wsScanningCalibrationBlockSpec: "",
  wsProbeTypeHidden: false,
  wsScanningReferenceLevel: "",
  wsScanningExtentOfExamination: "",
  wsScanningSurfaceCondition: "",
  wsScanningFlawSizingTechnique: "",
  wsInstrumentRows: "[]",
  wsProbeRows: JSON.stringify(WS_PROBE_GRID_DEFAULTS),
  wsTestResultRows: "[]",
  // Vessel DPT consumable details default empty
  vdptSolventMake: "",
  vdptSolventProduct: "",
  vdptSolventBatchNo: "",
  vdptSolventExpiry: "",
  vdptPenetrantMake: "",
  vdptPenetrantProduct: "",
  vdptPenetrantBatchNo: "",
  vdptPenetrantExpiry: "",
  vdptDeveloperMake: "",
  vdptDeveloperProduct: "",
  vdptDeveloperBatchNo: "",
  vdptDeveloperExpiry: "",
  // Vessel MPT consumable details default empty
  vmptWhiteContrastMake: "",
  vmptWhiteContrastProduct: "",
  vmptWhiteContrastLotNo: "",
  vmptWhiteContrastExpiry: "",
  vmptInkMake: "",
  vmptInkProduct: "",
  vmptInkLotNo: "",
  vmptInkExpiry: "",
  vmptTypeOfInstrument: "",
  vmptTypeOfMagnetization: "",
  vmptRows: "[]",
  // Vessel Weld Scan fields default empty. The fixed 4-probe grid
  // carries only the structural probe labels (Longitudinal Wave 0° and
  // Shear Wave 45° / 60° / 70°) — every value the user sees is typed in
  // by the user; no sample values are stored.
  vwsDateOfExamination: "",
  vwsTestingStandard: "",
  vwsAcceptanceCriteria: "",
  vwsUtProcedure: "",
  vwsEquipmentMake: "",
  vwsEquipmentModel: "",
  vwsEquipmentSerialNo: "",
  vwsCalibrationDueDate: "",
  vwsCableLength: "",
  vwsCableType: "",
  vwsProbeDetails: JSON.stringify(VWS_PROBE_GRID_DEFAULTS),
  vwsCalibrationBlock: "",
  vwsCalibrationBlockSpec: "",
  vwsCalibrationBlockMoc: "",
  vwsReferenceReflector: "",
  vwsReferenceLevel: "",
  vwsFlawSizingTechnique: "",
  vwsSurfaceTemperature: "",
  vwsTestingMethod: "",
  vwsCouplant: "",
  vwsSurfacePreparation: "",
  vwsSurfaceFinish: "",
  vwsExtentOfScanning: "",
  vwsDetailRows: "[]",
  // Vessel UT Thickness Measurement fields default empty. The Longitudinal
  // Wave (0°) probe rows start with ONE empty row (repeatable) — every
  // value the user sees is typed in by the user; no sample values are
  // stored.
  vutmDateOfExamination: "",
  vutmTestingStandard: "",
  vutmAcceptanceCriteria: "",
  vutmUtProcedure: "",
  vutmEquipmentMake: "",
  vutmEquipmentModel: "",
  vutmEquipmentSerialNo: "",
  vutmCalibrationDueDate: "",
  vutmCableLengthAndType: "",
  rleCableType: "",
  rleCableLength: "",
  vutmLwProbeRows: JSON.stringify([{ frequency: "", probeSize: "", serialNo: "" }]),
  vutmTypeOfCrystal: "",
  vutmCalibrationBlock: "",
  vutmSurfaceTemperature: "",
  vutmMethod: "",
  vutmCouplant: "",
  vutmSurfacePreparation: "",
  vutmSurfaceFinish: "",
  vutmWallLossInReport: true,
  tutmWallLossInReport: true,
  vutmShellRows: "[]",
  vutmDishRows: "[]",
  vutmNozzleRows: "[]",
  // Tank (Storage Tank) fields default empty
  tdptDateOfExamination: new Date().toISOString().slice(0, 10),
  tdptTestingStandard: "",
  tdptAcceptanceCriteria: "",
  tdptSurfacePreparation: "",
  tdptSurfaceTemperature: "",
  tdptPenetrantType: "",
  tdptPenetrantProcess: "",
  tdptMethodOfPreCleaning: "",
  tdptDryingTimeAfterPreCleaning: "",
  tdptMethodOfApplyingPenetrant: "",
  tdptPenetratingTime: "",
  tdptMethodOfRemovingExcessPenetrant: "",
  tdptMethodOfApplyingDeveloper: "",
  tdptDevelopmentTime: "",
  tdptInterpretationTime: "",
  tdptLightingEquipment: "",
  tdptPostCleaning: "",
  tdptSolventMake: "",
  tdptSolventProduct: "",
  tdptSolventBatchNo: "",
  tdptSolventExpiry: "",
  tdptPenetrantMake: "",
  tdptPenetrantProduct: "",
  tdptPenetrantBatchNo: "",
  tdptPenetrantExpiry: "",
  tdptDeveloperMake: "",
  tdptDeveloperProduct: "",
  tdptDeveloperBatchNo: "",
  tdptDeveloperExpiry: "",
  tdptObservationRows: "[]",
  tmptDateOfExamination: new Date().toISOString().slice(0, 10),
  tmptTestingStandard: "",
  tmptAcceptanceCriteria: "",
  tmptSurfacePreparation: "",
  tmptSurfaceTemperature: "",
  tmptInstrumentSerialNo: "",
  tmptCalibrationDate: new Date().toISOString().slice(0, 10),
  tmptMethod: "",
  tmptTypeOfCurrent: "",
  tmptAcYokeLiftingCapacity: "",
  tmptContrastMedium: "",
  tmptMethodOfPreCleaning: "",
  tmptMethodOfApplyingWhiteContrast: "",
  tmptAcYokePoleSpacing: "",
  tmptMagneticMedium: "",
  tmptMethodOfApplyingMagneticMedium: "",
  tmptDevelopmentTime: "",
  tmptInterpretationTime: "",
  tmptLightingEquipment: "",
  tmptPostCleaning: "",
  tmptWhiteContrastMake: "",
  tmptWhiteContrastProduct: "",
  tmptWhiteContrastLotNo: "",
  tmptWhiteContrastExpiry: "",
  tmptInkMake: "",
  tmptInkProduct: "",
  tmptInkLotNo: "",
  tmptInkExpiry: "",
  tmptTypeOfInstrument: "",
  tmptTypeOfMagnetization: "",
  tmptRows: "[]",
  twsDateOfExamination: "",
  twsTestingStandard: "",
  twsAcceptanceCriteria: "",
  twsUtProcedure: "",
  twsEquipmentMake: "",
  twsEquipmentModel: "",
  twsEquipmentSerialNo: "",
  twsCalibrationDueDate: "",
  twsCableLength: "",
  twsCableType: "",
  twsProbeDetails: "[]",
  twsCalibrationBlock: "",
  twsCalibrationBlockMoc: "",
  twsReferenceReflector: "",
  twsReferenceLevel: "",
  twsFlawSizingTechnique: "",
  twsSurfaceTemperature: "",
  twsTestingMethod: "",
  twsCouplant: "",
  twsSurfacePreparation: "",
  twsSurfaceFinish: "",
  twsExtentOfScanning: "",
  twsDetailRows: "[]",
  tutmDateOfExamination: "",
  tutmTestingStandard: "",
  tutmAcceptanceCriteria: "",
  tutmUtProcedure: "",
  tutmEquipmentMake: "",
  tutmEquipmentModel: "",
  tutmEquipmentSerialNo: "",
  tutmCalibrationDueDate: "",
  tutmCableLengthAndType: "",
  tutmLwProbeRows: "[]",
  tutmTypeOfCrystal: "",
  tutmCalibrationBlock: "",
  tutmSurfaceTemperature: "",
  tutmMethod: "",
  tutmCouplant: "",
  tutmSurfacePreparation: "",
  tutmSurfaceFinish: "",
  tutmPlateRows: "[]",
  // Condition fields default empty
  pipelineAgeYears: "",
  serviceFluid: "",
  operatingCondition: "",
  overallConditionRating: "",
  corrosionCondition: "",
  damageAssessment: "",
  previousInspectionRef: "",
  currentInspectionFindings: "",
  riskPriorityLevel: "",
  recommendations: "",
  nextInspectionRecommendation: "",
};

// Custom column definition (user-added beyond the 11 system columns)
interface CustomColumn {
  id: string;      // stable unique identifier
  name: string;   // display name
  unit: string;   // e.g. "mm", "—" 
}

// Photo item for Step 3
interface PhotoItem {
  id?: string;
  fileName: string;
  filePath?: string;
  caption: string;
  previewUrl?: string;  // object URL for browser preview
  fileSize?: number;
  mimeType?: string;
  _isNew?: boolean;
}

// Drawing attachment (PNG/JPG/JPEG/WEBP/PDF) — attached at Step 1,
// embedded as full-page images in the final PDF before the measurement
// table. Each image becomes one PDF page; each PDF drawing is
// rasterized page-by-page (one output page per source page).
interface DrawingAttachment {
  id?: string;             // drawingId once persisted
  linkId?: string;         // DrawingInspectionLink id
  title: string;           // drawing title
  drawingNumber: string;   // drawing number
  drawingType: string;
  fileName: string;
  fileExtension: string;
  mimeType: string;
  fileSize?: number;
  // Editable caption shown under the drawing in the PDF. Empty string =
  // the automatic default "Drawing <sequence>" applies.
  caption?: string;
  // For image attachments, a previewable URL on the same origin
  previewUrl?: string;
  // Upload state: "uploading" | "uploaded" | "error"
  uploadStatus: "uploading" | "uploaded" | "error";
  errorMessage?: string;
}

// ─── VISUAL INSPECTION OBSERVATION ROW ───
// One row per inspection point. Used only when reportType = PIPELINE_VISUAL.
interface VisualObservationRow {
  id?: string;
  pointNo: string;
  sortOrder: number;
  location: string;
  pipelineCondition: string;
  externalSurfaceCondition: string;
  coatingPaintCondition: string;
  corrosionObserved: string;
  leakageObserved: string;
  damageOrDeformation: string;
  supportsHangersCondition: string;
  weldJointCondition: string;
  insulationCondition: string;
  findings: string;
  recommendations: string;
  inspectorComments: string;
  _isNew?: boolean;
}

const EMPTY_VISUAL_OBSERVATION: Omit<VisualObservationRow, "pointNo" | "sortOrder"> = {
  location: "",
  pipelineCondition: "",
  externalSurfaceCondition: "",
  coatingPaintCondition: "",
  corrosionObserved: "",
  leakageObserved: "",
  damageOrDeformation: "",
  supportsHangersCondition: "",
  weldJointCondition: "",
  insulationCondition: "",
  findings: "",
  recommendations: "",
  inspectorComments: "",
};

// Dropdown options for visual inspection fields
const YES_NO_NA = ["Yes", "No", "Suspected", "N/A"];

// ─── DPT OBSERVATION ROW ───
interface DptObservationRow {
  id?: string;
  serialNo: number;
  sortOrder: number;
  description: string;
  weldType: string;
  /** Free-text weld type shown/edited when weldType === "Other". */
  customWeldType: string;
  weldDimension: string;
  /** No. of Joints — numeric-only (DPT + MPT results tables). */
  noOfJoints: string;
  indicationType: string;
  indicationSize: string;
  result: "Accept" | "Reject";
  /** Result dropdown for the redesigned tables: "Accepted" | "Rejected" | "" (not selected). */
  resultStatus: string;
  /** Free-text custom result shown when resultStatus === "Custom" (RLE only). */
  resultCustom: string;
  remarks: string;
  observationResult: string;
  customColumnValues: string;
  _isNew?: boolean;
}
// ─── Result dropdown (Accepted / Rejected) ───
// Shared by every Observation + Result table pair. Exactly two options; the
// selected value renders in green/red text on a light green/red highlight in
// the editor, the saved report and the exported PDF.
const RESULT_STATUS_OPTIONS = ["Accepted", "Rejected"] as const;
type ResultStatus = (typeof RESULT_STATUS_OPTIONS)[number];
const RESULT_STATUS_CLASS: Record<ResultStatus, string> = {
  Accepted: "text-emerald-700 bg-emerald-50 border-emerald-200",
  Rejected: "text-red-700 bg-red-50 border-red-200",
};
function isResultStatus(v: unknown): v is ResultStatus {
  return v === "Accepted" || v === "Rejected";
}
function ResultSelectCell({
  value,
  onChange,
  ariaLabel,
}: {
  value: string;
  onChange: (v: ResultStatus) => void;
  ariaLabel?: string;
}) {
  return (
    <Select value={isResultStatus(value) ? value : ""} onValueChange={(v) => onChange(v as ResultStatus)}>
      <SelectTrigger
        aria-label={ariaLabel}
        className={`h-8 w-full min-w-[104px] text-xs font-medium ${isResultStatus(value) ? RESULT_STATUS_CLASS[value] : ""}`}
      >
        <SelectValue placeholder="Select" />
      </SelectTrigger>
      <SelectContent>
        {RESULT_STATUS_OPTIONS.map((o) => (
          <SelectItem key={o} value={o} className={`text-xs font-medium ${RESULT_STATUS_CLASS[o]}`}>
            {o}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ─── RLE RESULT CELL (Accept / Reject / Custom — neutral) ───
// Used ONLY by the RLA (RLE) report's testing-details tables: the same
// Accept / Reject options plus a Custom option that reveals a free-text
// field for the user's own result wording. Neutral appearance — no red /
// green highlighting. Every other report keeps the shared ResultSelectCell
// (with its colour coding) unchanged.
const RLE_RESULT_OPTIONS = ["Accepted", "Rejected", "Custom"] as const;
type RleResultValue = (typeof RLE_RESULT_OPTIONS)[number];
function isRleResultValue(v: unknown): v is RleResultValue {
  return (RLE_RESULT_OPTIONS as readonly string[]).includes(String(v));
}
function RleResultCell({
  value,
  customValue,
  onChange,
  onCustomChange,
  ariaLabel,
}: {
  value: string;
  customValue: string;
  onChange: (v: RleResultValue) => void;
  onCustomChange: (v: string) => void;
  ariaLabel?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <Select
        value={isRleResultValue(value) ? value : ""}
        onValueChange={(v) => onChange(v as RleResultValue)}
      >
        <SelectTrigger
          aria-label={ariaLabel}
          className="h-8 w-full min-w-[104px] text-xs font-medium"
        >
          <SelectValue placeholder="Select" />
        </SelectTrigger>
        <SelectContent>
          {RLE_RESULT_OPTIONS.map((o) => (
            <SelectItem key={o} value={o} className="text-xs font-medium">
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {value === "Custom" && (
        <Input
          className="h-8 text-xs"
          value={customValue}
          onChange={(e) => onCustomChange(e.target.value)}
          placeholder="Enter custom result"
          aria-label={ariaLabel ? `${ariaLabel} custom text` : "Custom result text"}
        />
      )}
    </div>
  );
}
const WELD_TYPE_OPTIONS = ["Butt Weld", "Fillet Weld"];
// Options for the DPT results tables (PIPELINE_DPT / VESSEL_DPT /
// TANK_DPT). "Other" reveals a free-text input (row.customWeldType) whose
// value is displayed in the table, the report preview and the downloaded
// PDF instead of the literal "Other". WELD_TYPE_OPTIONS above stays for the
// non-DPT (MPT) tables, which are out of scope for this change.
const DPT_WELD_TYPE_OPTIONS = ["Butt Weld", "Fillet Weld", "Other"];
// Weld-type options for the VESSEL DPT "Dye Penetrant Testing Details"
// table (includes "Other" per the vessel report layout).
const VESSEL_WELD_TYPE_OPTIONS = ["Fillet Weld", "Butt Weld", "Other"];

// ─── DPT PARAMETER FIELD OPTIONS (DPT redesign) ───
// Selectable options for the Dye Penetrant Testing parameter fields.
// Every field is rendered as a typeable input with a native datalist of
// these options — the user can pick a listed option OR type a custom
// value. Values are stored in the same string columns as before, so
// legacy saved values always load and remain editable.
const DPT_SURFACE_PREPARATION_OPTIONS = ["Grinding", "Buffing", "Wire Brushing"];
const DPT_METHOD_OF_PRE_CLEANING_OPTIONS = ["Solvent Cleaning", "Degreasing", "Wire Brushing"];
const DPT_POST_CLEANING_OPTIONS = ["Solvent Wiping", "Water Washing"];
const DPT_PENETRANT_TYPE_OPTIONS = ["Visible Dye Penetrant", "Fluorescent Penetrant", "Solvent Removal"];
const DPT_APPLYING_PENETRANT_OPTIONS = ["Spray", "Brush"];
const DPT_REMOVING_EXCESS_PENETRANT_OPTIONS = ["Solvent Wiping"];
const DPT_APPLYING_DEVELOPER_OPTIONS = ["Spray"];
const DPT_LIGHTING_EQUIPMENT_OPTIONS = ["500 Lux", "1000 Lux"];
// Type of Indication options for the DPT results table (custom entry allowed).
const DPT_INDICATION_TYPE_OPTIONS = ["Linear Indication", "Rounded Indication", "No Indication"];
// Weld-type options for the TANK DPT results table (tank rows had no
// weld-type column before the redesign).
const TANK_WELD_TYPE_OPTIONS = ["Butt Weld", "Fillet Weld", "Other"];

// Widget configuration per DPT parameter field (DPT redesign v2). Keyed by
// the Piping/Vessel field name — Tank fields (tdpt*) are normalised by
// replacing the leading "tdpt" with "dpt". The Penetrant Process field
// was removed from the DPT parameters entirely (its saved values stay in
// the database but the field is no longer collected or printed).
//   • kind "select"  → strict dropdown: the user can only pick one of the
//     listed options or "Custom" (which reveals a separate text input).
//     Free typing inside the dropdown is impossible and Backspace /
//     Delete cannot erase the selection. The stored value is the option
//     text itself (or the typed custom text — never the word "Custom").
//   • kind "numeric" → typeable numeric input (inputMode="decimal");
//     the placeholder shows the expected unit (°C / minutes). No fixed
//     dropdown is forced.
// `unit` drives the automatic unit display: numeric inputs show it as a
// suffix hint while typing (users enter just the number) and the value is
// rendered with the unit in the report preview and PDF via
// formatWithUnit(). For "select" fields the unit applies to the Custom
// entry input / custom display value (e.g. Lighting Equipment "1200" →
// "1200 Lux"); preset options already containing the unit are never
// double-appended.
const DPT_PARAM_WIDGETS: Record<string, { kind: "select" | "numeric"; options?: string[]; placeholder: string; unit?: string }> = {
  dptSurfacePreparation: { kind: "select", options: DPT_SURFACE_PREPARATION_OPTIONS, placeholder: "Select surface preparation" },
  dptSurfaceTemperature: { kind: "numeric", placeholder: "e.g. 32", unit: "°C" },
  dptMethodOfPreCleaning: { kind: "select", options: DPT_METHOD_OF_PRE_CLEANING_OPTIONS, placeholder: "Select pre-cleaning method" },
  dptDryingTimeAfterPreCleaning: { kind: "numeric", placeholder: "e.g. 5", unit: "minutes" },
  dptPostCleaning: { kind: "select", options: DPT_POST_CLEANING_OPTIONS, placeholder: "Select post cleaning" },
  dptPenetrantType: { kind: "select", options: DPT_PENETRANT_TYPE_OPTIONS, placeholder: "Select penetrant type" },
  dptMethodOfApplyingPenetrant: { kind: "select", options: DPT_APPLYING_PENETRANT_OPTIONS, placeholder: "Select application method" },
  dptMethodOfRemovingExcessPenetrant: { kind: "select", options: DPT_REMOVING_EXCESS_PENETRANT_OPTIONS, placeholder: "Select removal method" },
  dptMethodOfApplyingDeveloper: { kind: "select", options: DPT_APPLYING_DEVELOPER_OPTIONS, placeholder: "Select developer application" },
  dptPenetratingTime: { kind: "numeric", placeholder: "e.g. 10", unit: "minutes" },
  dptDevelopmentTime: { kind: "numeric", placeholder: "e.g. 10", unit: "minutes" },
  dptInterpretationTime: { kind: "numeric", placeholder: "e.g. 5", unit: "minutes" },
  dptLightingEquipment: { kind: "select", options: DPT_LIGHTING_EQUIPMENT_OPTIONS, placeholder: "Select lighting equipment", unit: "Lux" },
};

// Numeric-only sanitization for genuinely numeric fields (Tank / Vessel
// reports): strips every character except digits and ONE decimal separator
// (decimal values are supported — "12.75" stays "12.75"). When `allowNil`
// is set, the exact word "Nil" / "NIL" is also accepted — it is an existing
// valid domain value for indication-size fields meaning "no indication".
// Legacy saved text is never rewritten by this helper — it only gates NEW
// typing (the display of loaded values is untouched).
function sanitizeNumericInput(value: string, allowNil = false): string {
  const trimmed = value.trim();
  if (allowNil && /^(nil|—|-)$/i.test(trimmed)) return trimmed;
  const firstDot = value.indexOf(".");
  const whole = value.slice(0, firstDot < 0 ? value.length : firstDot + 1).replace(/[^0-9]/g, "");
  const rest = firstDot < 0 ? "" : value.slice(firstDot + 1).replace(/[^0-9]/g, "");
  return whole + (firstDot < 0 ? "" : "." + rest);
}

// Numeric DPT input with an automatic unit suffix (DPT redesign v3). The
// user types just the number; the unit (mm / minutes / °C / …) is shown
// as a non-editable suffix inside the field while the value is empty or a
// bare number. Values that already carry text (their own unit, "Nil", …)
// hide the suffix, so a unit can never be doubled.
// Tank / Vessel sections pass `numericOnly` to enforce numeric-only typing
// (decimals allowed; `allowNil` for indication-size fields); Piping keeps
// its existing free-text behaviour.
function UnitSuffixInput({
  value,
  onChange,
  placeholder,
  unit,
  inputClassName = "h-8 text-sm",
  numericOnly = false,
  allowNil = false,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  unit?: string;
  inputClassName?: string;
  numericOnly?: boolean;
  allowNil?: boolean;
}) {
  const showUnit = !!unit && (value.trim() === "" || isBareNumber(value));
  const padClass = showUnit ? (unit && unit.length > 3 ? "pr-14" : "pr-10") : "";
  return (
    <div className="relative">
      <Input
        type="text"
        inputMode="decimal"
        className={`${inputClassName} ${padClass}`}
        value={value}
        onChange={(e) => onChange(numericOnly ? sanitizeNumericInput(e.target.value, allowNil) : e.target.value)}
        placeholder={placeholder}
      />
      {showUnit && (
        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-medium text-muted-foreground">
          {unit}
        </span>
      )}
    </div>
  );
}

// Plain numeric-only text input for Tank / Vessel parameter and reading
// fields that are genuinely numeric (measurements, temperatures, times,
// UT thickness readings): only digits and a single decimal separator can
// be typed; alphabetic characters and other invalid text are rejected.
// Existing saved values (legacy text, "Nil") still load and display —
// only new typing is restricted.
function NumericTextInput({
  value,
  onChange,
  placeholder,
  inputClassName = "h-8 text-sm",
  allowNil = false,
  ariaLabel,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  inputClassName?: string;
  allowNil?: boolean;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  return (
    <Input
      type="text"
      inputMode="decimal"
      className={inputClassName}
      value={value}
      onChange={(e) => onChange(sanitizeNumericInput(e.target.value, allowNil))}
      placeholder={placeholder}
      aria-label={ariaLabel}
      disabled={disabled}
    />
  );
}

// One strict DPT dropdown (DPT redesign v2): a real <Select> the user can
// only pick from — free typing inside the dropdown is impossible and
// Backspace / Delete cannot erase the selection (the trigger is a button,
// not a text input). A "Custom" item is always available; picking it
// shows a separate text input for the actual custom value. The stored
// value is the selected option text itself (or the typed custom text —
// never the word "Custom"). A saved value that is not one of the preset
// options (e.g. legacy data) opens in Custom mode with the stored text.
/**
 * Plain header/parameter text input that automatically gains the smart
 * suggestions (autocomplete) when the field key has a registered suggestion
 * source (PIPELINE_FIELD_SUGGESTION_KEYS). Keys without a registry entry
 * keep rendering a plain input — behaviour and layout are unchanged.
 */
function HeaderSuggestInput({
  fieldKey,
  value,
  onChange,
  placeholder,
  className,
  disabled,
  onBlur,
  type,
  id,
}: {
  fieldKey: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  onBlur?: () => void;
  type?: string;
  id?: string;
}) {
  const suggestField = PIPELINE_FIELD_SUGGESTION_KEYS[fieldKey];
  if (!suggestField) {
    return (
      <Input
        id={id}
        className={className}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        onBlur={onBlur}
        type={type}
      />
    );
  }
  const props: SuggestInputProps = {
    field: suggestField,
    value,
    onChange,
    placeholder,
    className,
    disabled,
    onBlur,
    id,
  };
  return <SuggestInput {...props} />;
}

function DptSelectControl({
  value,
  onChange,
  options,
  placeholder,
  compact = false,
  customUnit,
  /** Label of the extra free-text option — "Custom / Other" for the
   *  Applicable Standard dropdowns, "Custom" everywhere else. */
  customLabel = "Custom",
  /** Restrict the Custom entry input to digits and a single decimal
   *  point (e.g. a custom Probe Angle in degrees). */
  numericOnly = false,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  placeholder: string;
  /** Compact styling for use inside table cells. */
  compact?: boolean;
  /** Unit shown as a suffix on the Custom entry input (e.g. "Lux"). */
  customUnit?: string;
  /** Label of the extra free-text option appended to the dropdown. */
  customLabel?: string;
  numericOnly?: boolean;
}) {
  const opts = [...options, customLabel];
  const matchesPreset = options.some((o) => o === value);
  const isCustom = value !== "" && !matchesPreset;
  // Local state tracks whether the Custom entry input is shown. The effect
  // re-syncs it when the value changes EXTERNALLY (e.g. loading a saved
  // report — a stored value that is not a preset option opens in Custom
  // mode with the stored text). Changes made through this control are
  // tracked in a ref and skipped by the effect, so picking Custom (which
  // clears the value) or clearing the text while typing never hides the
  // custom input.
  const [showCustom, setShowCustom] = useState(isCustom);
  const lastLocalValue = useRef<string | null>(null);
  useEffect(() => {
    if (lastLocalValue.current !== null && lastLocalValue.current === value) return;
    lastLocalValue.current = null;
    setShowCustom(value !== "" && !options.some((o) => o === value));
  }, [value, options]);
  // Update the stored value from inside this control and remember that
  // the change is local.
  const setLocalValue = (v: string) => {
    lastLocalValue.current = v;
    onChange(v);
  };

  const dropdownKey = showCustom ? customLabel : matchesPreset ? value : "";
  const controlClass = compact ? "h-8 text-xs" : "h-8 text-sm";
  const showCustomUnit = !!customUnit && (value.trim() === "" || isBareNumber(value));
  return (
    <div className={compact ? "flex flex-col gap-1" : "flex flex-col gap-1.5"}>
      <Select
        value={dropdownKey || undefined}
        onValueChange={(key) => {
          if (key === customLabel) {
            // Switch to Custom mode. If the current value is a preset
            // option, start from an empty custom entry; if a custom value
            // was already typed, keep it for editing.
            setShowCustom(true);
            if (matchesPreset) setLocalValue("");
          } else {
            // A predefined option was picked — hide the custom input and
            // store the option text itself.
            setShowCustom(false);
            setLocalValue(key);
          }
        }}
      >
        <SelectTrigger className={controlClass}>
          <SelectValue placeholder={placeholder || "Select"} />
        </SelectTrigger>
        <SelectContent>
          {opts.map((o) => (
            <SelectItem key={o} value={o}>{o}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {showCustom && (
        <div className="relative">
          <Input
            className={`${controlClass} ${showCustomUnit ? "pr-10" : ""}`}
            value={value}
            onChange={(e) => setLocalValue(numericOnly ? sanitizeNumericInput(e.target.value) : e.target.value)}
            placeholder="Enter custom value"
          />
          {showCustomUnit && (
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-medium text-muted-foreground">
              {customUnit}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// One Dye Penetrant Testing parameter control (DPT redesign). Renders a
// strict dropdown with a Custom entry, a numeric input, or a plain
// typeable text input depending on the widget configuration for the
// field. Shared by the Piping / Vessel / Tank DPT parameter sections.
function DptParamControl({
  fieldKey,
  value,
  onChange,
  fallbackPlaceholder,
  numericOnly = false,
}: {
  fieldKey: string;
  value: string;
  onChange: (v: string) => void;
  fallbackPlaceholder: string;
  /** Tank / Vessel sections: enforce numeric-only typing on numeric fields. */
  numericOnly?: boolean;
}) {
  const widget = DPT_PARAM_WIDGETS[fieldKey.replace(/^tdpt/, "dpt")];
  if (widget?.kind === "numeric") {
    return (
      <UnitSuffixInput
        value={value}
        onChange={onChange}
        placeholder={widget.placeholder}
        unit={widget.unit}
        numericOnly={numericOnly}
      />
    );
  }
  if (widget?.kind === "select") {
    return (
      <DptSelectControl
        value={value}
        onChange={onChange}
        options={widget.options!}
        placeholder={widget.placeholder}
        customUnit={widget.unit}
      />
    );
  }
  return (
    <HeaderSuggestInput
      className="h-8 text-sm"
      fieldKey={fieldKey}
      value={value}
      onChange={onChange}
      placeholder={fallbackPlaceholder}
    />
  );
}

// ─── SHARED MPT PARAMETER ROWS (Piping / Vessel / Tank) ───
// Single source for all three MPT report types, so labels, dropdown options,
// units and conditional logic cannot drift apart. Piping and Vessel share the
// piping field set (prefix "mpt"); Tank uses its own set (prefix "tmpt").
// Every dropdown carries a "Custom / Other" entry whose typed value is
// stored verbatim; numeric inputs carry their unit suffix (°C / mm / minutes).
const MPT_INSTRUMENT_OPTIONS = ["Electromagnetic Yoke", "Permanent Magnet Yoke", "Magnetic Prod"];
const MPT_MAGNETIZATION_OPTIONS = ["AC", "DC", "HWDC", "Permanent Magnet"];
// RLA (RLE) reports offer the same magnetization options minus HWDC
// (client request — HWDC is removed for the RLA module only; the other
// MPT report types keep the full list, and a stored HWDC value still
// loads and displays as custom text).
const RLE_MPT_MAGNETIZATION_OPTIONS = ["AC", "DC", "Permanent Magnet"];
const MPT_YOKE_CAPACITY_OPTIONS = ["AC Yoke – 4.5 kg", "DC Yoke – 18.1 kg"];
const MPT_SURFACE_PREP_OPTIONS = ["Grinding", "Wire Brushing", "Buffing"];
const MPT_PRECLEAN_OPTIONS = ["Solvent Cleaning", "Solvent Wipe", "Degreasing"];
const MPT_POSTCLEAN_OPTIONS = ["Solvent Wipe", "Water Wash", "Dry Wipe"];
const MPT_METHOD_OPTIONS = ["Dry Method", "Wet Method", "Wet Fluorescent Method"];
const MPT_CURRENT_OPTIONS = ["AC", "DC", "HWDC", "Not Applicable"];
const MPT_CONTRAST_OPTIONS = ["White Contrast", "Black Background"];
const MPT_APPLY_CONTRAST_OPTIONS = ["Spray", "Brush"];
const MPT_MEDIUM_OPTIONS = ["Wet Magnetic Particle Suspension", "Dry Magnetic Powder", "Fluorescent Magnetic Particles"];
const MPT_APPLY_MEDIUM_OPTIONS = ["Spray", "Flow Application"];
const MPT_LIGHTING_OPTIONS = ["500 lux", "1000 lux"];

function MptParamRows({
  prefix,
  header,
  updateHeader,
  magnetizationOptions,
}: {
  prefix: "mpt" | "tmpt";
  header: ReportHeader;
  updateHeader: (key: keyof ReportHeader, value: never) => void;
  /** Override for the Type of Magnetization options (RLA omits HWDC);
   *  undefined keeps the shared MPT_MAGNETIZATION_OPTIONS list. */
  magnetizationOptions?: string[];
}) {
  const f = (name: string) => `${prefix}${name}` as keyof ReportHeader;
  const val = (name: string) => (header[f(name)] as string) ?? "";
  const set = (name: string) => (v: string) => updateHeader(f(name), v as never);
  const sel = (name: string, options: string[], placeholder: string) => (
    <DptSelectControl
      value={val(name)}
      onChange={set(name)}
      options={options}
      placeholder={placeholder}
      customLabel="Custom / Other"
    />
  );
  const num = (name: string, unit: string, placeholder: string) => (
    <UnitSuffixInput value={val(name)} onChange={set(name)} placeholder={placeholder} unit={unit} numericOnly />
  );
  // Yoke lifting capacity is only relevant for the electromagnetic yoke —
  // picking Permanent Magnet Yoke or Magnetic Prod removes the row (an
  // empty selection keeps it visible, as on a fresh form).
  const instrument = val("TypeOfInstrument");
  const showYoke = instrument === "" || instrument === "Electromagnetic Yoke";
  // Permanent magnets need no external current: suggest "Not Applicable"
  // (only overwrites an empty or preset value — never typed custom text).
  const setInstrument = (v: string) => {
    set("TypeOfInstrument")(v);
    if (v === "Permanent Magnet Yoke") {
      const cur = val("TypeOfCurrent");
      if (cur === "" || MPT_CURRENT_OPTIONS.includes(cur)) set("TypeOfCurrent")("Not Applicable");
    }
  };
  const row = (key: string, label: string, control: ReactNode) => (
    <tr key={key} className="border-b border-zinc-200">
      <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
        {label}
      </td>
      <td className="px-2 py-1.5">{control}</td>
    </tr>
  );
  return (
    <>
      {row(`${prefix}SurfacePreparation`, "Surface Preparation",
        sel("SurfacePreparation", MPT_SURFACE_PREP_OPTIONS, "Select surface preparation"))}
      {row(`${prefix}SurfaceTemperature`, "Surface Temperature",
        num("SurfaceTemperature", "°C", "Enter temperature"))}
      {row(`${prefix}MethodOfPreCleaning`, "Method of Pre-cleaning",
        sel("MethodOfPreCleaning", MPT_PRECLEAN_OPTIONS, "Select pre-cleaning"))}
      {row(`${prefix}PostCleaning`, "Post Cleaning",
        sel("PostCleaning", MPT_POSTCLEAN_OPTIONS, "Select post cleaning"))}
      {row(`${prefix}TypeOfInstrument`, "Type of Instrument",
        <DptSelectControl
          value={instrument}
          onChange={setInstrument}
          options={MPT_INSTRUMENT_OPTIONS}
          placeholder="Select instrument"
          customLabel="Custom / Other"
        />)}
      {row(`${prefix}InstrumentSerialNo`, "Instrument Serial No.",
        <Input
          className="h-8 text-sm"
          value={val("InstrumentSerialNo")}
          onChange={(e) => set("InstrumentSerialNo")(e.target.value)}
          placeholder="e.g. AC Yoke / 201501012123"
        />)}
      {row(`${prefix}TypeOfMagnetization`, "Type of Magnetization",
        sel("TypeOfMagnetization", magnetizationOptions ?? MPT_MAGNETIZATION_OPTIONS, "Select magnetization"))}
      {showYoke && row(`${prefix}AcYokeLiftingCapacity`, "Yoke Lifting Capacity",
        sel("AcYokeLiftingCapacity", MPT_YOKE_CAPACITY_OPTIONS, "Select yoke lifting capacity"))}
      {row(`${prefix}AcYokePoleSpacing`, "Pole Spacing",
        num("AcYokePoleSpacing", "mm", "Enter pole spacing"))}
      {row(`${prefix}Method`, "MPT Method",
        sel("Method", MPT_METHOD_OPTIONS, "Select MPT method"))}
      {row(`${prefix}TypeOfCurrent`, "Type of Current",
        sel("TypeOfCurrent", MPT_CURRENT_OPTIONS, "Select current"))}
      {row(`${prefix}ContrastMedium`, "Contrast Medium",
        sel("ContrastMedium", MPT_CONTRAST_OPTIONS, "Select contrast medium"))}
      {row(`${prefix}MethodOfApplyingWhiteContrast`, "Method of Applying White Contrast",
        sel("MethodOfApplyingWhiteContrast", MPT_APPLY_CONTRAST_OPTIONS, "Select application"))}
      {row(`${prefix}MagneticMedium`, "Magnetic Medium",
        sel("MagneticMedium", MPT_MEDIUM_OPTIONS, "Select magnetic medium"))}
      {row(`${prefix}MethodOfApplyingMagneticMedium`, "Method of Applying Magnetic Medium",
        sel("MethodOfApplyingMagneticMedium", MPT_APPLY_MEDIUM_OPTIONS, "Select application"))}
      {row(`${prefix}DevelopmentTime`, "Development Time",
        num("DevelopmentTime", "minutes", "Enter development time"))}
      {row(`${prefix}InterpretationTime`, "Interpretation Time",
        num("InterpretationTime", "minutes", "Enter interpretation time"))}
      {row(`${prefix}LightingEquipment`, "Lighting Equipment",
        sel("LightingEquipment", MPT_LIGHTING_OPTIONS, "Select lighting equipment"))}
    </>
  );
}

// ─── VESSEL MPT TESTING-DETAILS ROW ───
// One row of the "Magnetic Particle Testing Details" table on VESSEL_MPT
// reports. Rows are stored as a JSON array on the report itself (the
// vmptRows column) rather than in the shared DptObservation table — the
// vessel MPT table has its own column set (Part Details | ID | Weld
// Dimension | Size of Indication Approx. (mm) | Observation & Result).
// Values are all typeable/free text — nothing is hardcoded.
interface VmptDetailRow {
  partDetails: string;
  idNo: string;
  weldDimension: string;
  /** No. of Joints — numeric-only (kept alongside the MPT weld fields). */
  noOfJoints: string;
  indicationSize: string;
  observationResult: string;
  /** Result dropdown: "Accepted" | "Rejected" | "" (not selected). */
  result: string;
  /** Free-text custom result shown when result === "Custom" (RLE only). */
  resultCustom: string;
}
const EMPTY_VMPT_ROW: VmptDetailRow = {
  partDetails: "",
  idNo: "",
  weldDimension: "",
  noOfJoints: "",
  indicationSize: "",
  observationResult: "",
  result: "",
  resultCustom: "",
};
function parseVmptRows(json: string | null | undefined): VmptDetailRow[] {
  try {
    const parsed = JSON.parse(json ?? "[]");
    if (Array.isArray(parsed)) {
      return parsed.map((r: Record<string, unknown>) => ({
        partDetails: String(r.partDetails ?? ""),
        idNo: String(r.idNo ?? ""),
        weldDimension: String(r.weldDimension ?? ""),
        // Numeric-only on load: strip anything a legacy row stored beyond
        // the leading number ("5mm" → "5", "Five joints" → "").
        noOfJoints: sanitizeNumericInput(String(r.noOfJoints ?? "").replace(/^\s*[^0-9]*/, "").match(/^\d+(\.\d+)?/)?.[0] ?? ""),
        indicationSize: String(r.indicationSize ?? ""),
        observationResult: String(r.observationResult ?? ""),
        result: ["Accepted", "Rejected", "Custom"].includes(String(r.result)) ? String(r.result) : "",
        resultCustom: String(r.resultCustom ?? ""),
      }));
    }
  } catch {}
  return [];
}

// ─── VESSEL WELD SCAN ───
// ─── Calibration Block (DAC Block) dropdown options ───
// Shared by PIPELINE_WELD_SCAN (Scanning Details) and VESSEL_WELD_SCAN
// (Calibration Details). Correct terminology: "Step Wedge" (NOT "Step
// Wireless"); the 1–10 mm option is identified as a 10-step block; the
// 2–25 mm range is the documented step-wedge range. Manufacturers differ,
// so an administrator may record the block's exact specification via the
// admin-only "exact specification" field — the selection itself stays one
// of these five canonical options.
const CALIBRATION_BLOCK_OPTIONS = [
  "V1 Block (IIW Type 1)",
  "V2 Block (IIW Type 2 / A4)",
  "DAC Block – 19 mm",
  "VW Step Block – 1 mm to 10 mm (10-step)",
  "Step Wedge – 2 mm to 25 mm",
] as const;

// Legacy reports may hold a free-text value that is not one of the five
// options — keep it selectable so saving doesn't silently change it.
function calibrationBlockOptionsWithLegacy(current: string | null | undefined): string[] {
  const opts = CALIBRATION_BLOCK_OPTIONS as unknown as string[];
  const cur = (current ?? "").trim();
  if (!cur || opts.includes(cur)) return [...opts];
  return [...opts, cur];
}

// Types + helpers for the VESSEL_WELD_SCAN report (Vessel → Weld Scan).
// Completely separate from the Piping Weld Scan — the piping report
// keeps its own ws* fields and form layout untouched.
// (The VwsProbeEntry interface, VWS_PROBE_GRID_DEFAULTS probe grid and
// parseVwsProbes helper are declared above, next to EMPTY_HEADER.)

// One row of the "Weld Scan Testing Details" table on VESSEL_WELD_SCAN
// reports. Vessel column set: Component | Plate / Weld ID | Weld
// Dimension | Probe Angle | Probe Frequency | Observation & Result.
// Sl. No is auto-generated from the row index. Every cell is editable —
// suggestions exist for Component / Plate-Weld ID / Probe Frequency and
// a dropdown for Probe Angle, but custom values are always allowed.
interface VwsDetailRow {
  component: string;
  plateWeldId: string;
  weldDimension: string;
  probeAngle: string;
  probeFrequency: string;
  observationResult: string;
  /** Result dropdown: "Accepted" | "Rejected" | "" (not selected). */
  result: string;
  /** Free-text custom result shown when result === "Custom" (RLE only). */
  resultCustom: string;
}
const EMPTY_VWS_ROW: VwsDetailRow = {
  component: "",
  plateWeldId: "",
  weldDimension: "",
  probeAngle: "",
  probeFrequency: "",
  observationResult: "",
  result: "",
  resultCustom: "",
};
function parseVwsRows(json: string | null | undefined): VwsDetailRow[] {
  try {
    const parsed = JSON.parse(json ?? "[]");
    if (Array.isArray(parsed)) {
      return parsed.map((r: Record<string, unknown>) => ({
        component: String(r.component ?? ""),
        plateWeldId: String(r.plateWeldId ?? ""),
        weldDimension: String(r.weldDimension ?? ""),
        probeAngle: String(r.probeAngle ?? ""),
        probeFrequency: String(r.probeFrequency ?? ""),
        observationResult: String(r.observationResult ?? ""),
        result: ["Accepted", "Rejected", "Custom"].includes(String(r.result)) ? String(r.result) : "",
        resultCustom: String(r.resultCustom ?? ""),
      }));
    }
  } catch {}
  return [];
}
// Suggestion lists (not restrictions — the user can type any value).
const VWS_COMPONENT_SUGGESTIONS = ["Shell-1", "Shell-2", "Head", "Nozzle", "Cone"];

/**
 * Split a legacy combined "Cable Length and Type" value (e.g. "2.0 meters,
 * Coaxial" or "5 m Coaxial") into { length, type } for the RLA (RLE) split
 * cable rows. The first number in the string becomes the length; the rest
 * (with unit words / separators stripped) becomes the type. Returns empty
 * parts for empty or unparseable input so existing values stay visible.
 */
function splitLegacyCable(value: string): { length: string; type: string } {
  const raw = value.trim();
  if (!raw) return { length: "", type: "" };
  const numMatch = raw.match(/\d+(?:\.\d+)?/);
  if (!numMatch) return { length: "", type: raw };
  const length = numMatch[0];
  const at = numMatch.index ?? 0;
  let type = (raw.slice(0, at) + raw.slice(at + numMatch[0].length))
    .replace(/[,;]+/g, " ")
    .replace(/\b(m|meter|meters|metre|metres)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return { length, type };
}
const VWS_PLATE_WELD_ID_SUGGESTIONS = [
  "T-Joint Butt Weld",
  "CS-1 Butt Weld",
  "Circumferential Weld",
  "Longitudinal Weld",
  "Nozzle Weld",
];
const VWS_PROBE_ANGLE_OPTIONS = ["0°", "45°", "60°", "70°"];
const VWS_OBSERVATION_QUICK_OPTIONS = [
  "No Significant Indication Observed",
  "Accept",
  "Reject",
];

// ─── TANK (STORAGE TANK) ROW TYPES ───
// Storage-tank testing-details / readings rows are stored as JSON
// columns on the report itself (same persistence pattern as the vessel
// rows, but on completely separate tdpt*/tmpt*/tws*/tutm* columns —
// tank reports never read or write Vessel/Piping columns).

// One row of the Tank DPT / Tank MPT testing-details tables. Same
// column set for both modules: Part Details | ID | Weld Dimension |
// Size of Indication Approx. (mm) | Observation & Result. Serial
// numbers are auto-generated from the row index. Every cell is
// editable free text — nothing is hardcoded.
interface TankDetailRow {
  partDetails: string;
  idNo: string;
  weldType: string;
  /** Free-text weld type shown/edited when weldType === "Other". */
  customWeldType: string;
  weldDimension: string;
  /** No. of Joints — numeric-only (DPT + MPT results tables). */
  noOfJoints: string;
  indicationType: string;
  indicationSize: string;
  observationResult: string;
  /** Result dropdown: "Accepted" | "Rejected" | "" (not selected). */
  result: string;
}
const EMPTY_TANK_DETAIL_ROW: TankDetailRow = {
  partDetails: "",
  idNo: "",
  weldType: "",
  customWeldType: "",
  weldDimension: "",
  noOfJoints: "",
  indicationType: "",
  indicationSize: "",
  observationResult: "",
  result: "",
};
function parseTankDetailRows(json: string | null | undefined): TankDetailRow[] {
  try {
    const parsed = JSON.parse(json ?? "[]");
    if (Array.isArray(parsed)) {
      return parsed.map((r: Record<string, unknown>) => ({
        partDetails: String(r.partDetails ?? ""),
        idNo: String(r.idNo ?? ""),
        weldType: String(r.weldType ?? ""),
        customWeldType: String(r.customWeldType ?? ""),
        weldDimension: String(r.weldDimension ?? ""),
        // Numeric-only on load (legacy text rows display clean).
        noOfJoints: sanitizeNumericInput(String(r.noOfJoints ?? "").replace(/^\s*[^0-9]*/, "").match(/^\d+(\.\d+)?/)?.[0] ?? ""),
        indicationType: String(r.indicationType ?? ""),
        indicationSize: String(r.indicationSize ?? ""),
        observationResult: String(r.observationResult ?? ""),
        result: r.result === "Accepted" || r.result === "Rejected" ? String(r.result) : "",
      }));
    }
  } catch {}
  return [];
}

// One row of the "Weld Scan Testing Details" table on TANK_WELD_SCAN
// reports. Tank column set: Course / Plate | Weld Seam ID | Weld
// Dimension | Probe Angle | Probe Frequency | Observation & Result.
// Sl. No is auto-generated from the row index. Every cell is editable —
// suggestions exist for Course / Plate and Weld Seam ID and a dropdown
// for Probe Angle, but custom values are always allowed.
interface TankWeldScanDetailRow {
  component: string;
  plateWeldId: string;
  weldDimension: string;
  probeAngle: string;
  probeFrequency: string;
  observationResult: string;
  /** Result dropdown: "Accepted" | "Rejected" | "" (not selected). */
  result: string;
}
const EMPTY_TANK_WELD_SCAN_ROW: TankWeldScanDetailRow = {
  component: "",
  plateWeldId: "",
  weldDimension: "",
  probeAngle: "",
  probeFrequency: "",
  observationResult: "",
  result: "",
};
function parseTankWeldScanRows(json: string | null | undefined): TankWeldScanDetailRow[] {
  try {
    const parsed = JSON.parse(json ?? "[]");
    if (Array.isArray(parsed)) {
      return parsed.map((r: Record<string, unknown>) => ({
        component: String(r.component ?? ""),
        plateWeldId: String(r.plateWeldId ?? ""),
        weldDimension: String(r.weldDimension ?? ""),
        probeAngle: String(r.probeAngle ?? ""),
        probeFrequency: String(r.probeFrequency ?? ""),
        observationResult: String(r.observationResult ?? ""),
        result: r.result === "Accepted" || r.result === "Rejected" ? String(r.result) : "",
      }));
    }
  } catch {}
  return [];
}
// Tank-appropriate suggestion lists (not restrictions — the user can
// type any value).
const TWS_COMPONENT_SUGGESTIONS = [
  "Course-1", "Course-2", "Course-3", "Course-4",
  "Roof Plate", "Bottom Plate", "Annular Plate", "Nozzle",
];
const TWS_WELD_SEAM_ID_SUGGESTIONS = [
  "Vertical Seam CS-1",
  "Horizontal Seam CS-1/2",
  "Roof-to-Shell Weld",
  "Bottom-to-Shell Weld",
  "Annular Plate Weld",
  "Nozzle Weld",
];
const TWS_PROBE_ANGLE_OPTIONS = ["0°", "45°", "60°", "70°"];
const TWS_OBSERVATION_QUICK_OPTIONS = [
  "No Significant Indication Observed",
  "Accept",
  "Reject",
];

// One row of the Tank UT course/plate readings table (clock positions,
// same unified row shape as the vessel clock rows but stored on the
// tank's own tutmPlateRows column). Every clock position (12 / 3 / 6 /
// 9 o'clock) starts with ONE reading input the user can extend
// dynamically (Add Reading) or trim. Minimum Measured Thickness is
// ALWAYS derived from all readings of the row via vutmMinOfSpots at
// render time — it is read-only everywhere and recomputed on every
// keystroke.
interface TankUtmRow {
  moc: string;
  componentType: string;
  componentId: string;
  size: string;
  schedule: string;
  nominalThickness: string;
  c12: string[];
  c3: string[];
  c6: string[];
  c9: string[];
  /** UI-only flag: the Component ID picker is in "Custom" (manual text)
   *  mode. Never persisted — a stored non-predefined ID re-derives it on
   *  load (same pattern as the Vessel UT rows). */
  componentIdCustom?: boolean;
}
const EMPTY_TANK_UTM_ROW: TankUtmRow = {
  moc: "",
  componentType: "",
  componentId: "",
  size: "",
  schedule: "",
  nominalThickness: "",
  c12: [""],
  c3: [""],
  c6: [""],
  c9: [""],
};
function parseTankUtmRows(json: string | null | undefined): TankUtmRow[] {
  try {
    const parsed = JSON.parse(json ?? "[]");
    if (Array.isArray(parsed)) {
      return parsed.map((r: Record<string, unknown>) => {
        const spots = (key: string): string[] => {
          const v = r[key];
          return Array.isArray(v) && v.length > 0
            ? (v as unknown[]).map((x) => String(x ?? ""))
            : [""];
        };
        const componentId = String(r.componentId ?? "");
        return {
          moc: String(r.moc ?? ""),
          componentType: String(r.componentType ?? ""),
          componentId,
          size: String(r.size ?? ""),
          schedule: String(r.schedule ?? ""),
          nominalThickness: String(r.nominalThickness ?? ""),
          c12: spots("c12"),
          c3: spots("c3"),
          c6: spots("c6"),
          c9: spots("c9"),
          // UI-only: a stored non-predefined ID (legacy plate label or a
          // custom text) reopens in Custom mode with its saved text.
          componentIdCustom:
            componentId !== "" && !VUTM_NOZZLE_ID_SUGGESTIONS.includes(componentId),
        };
      });
    }
  } catch {}
  return [];
}
// Tank course / plate suggestions (not restrictions — the user can
// type any value).
const TUTM_COMPONENT_TYPES = [
  "Course-1", "Course-2", "Course-3", "Course-4", "Course-5", "Course-6",
  "Roof Plate", "Bottom Plate", "Annular Plate", "Shell Plate", "Nozzle",
];
const TUTM_PLATE_ID_SUGGESTIONS = [
  "Plate-1", "Plate-2", "Plate-3", "Location A", "Location B", "T-1",
];

// ─── VESSEL UT THICKNESS MEASUREMENT (VESSEL_UTM) ───
// Types + helpers for the VESSEL_UTM report (Vessel → UT Thickness
// Measurement). Completely separate from the Piping Thickness Measurement
// (PIPELINE_THICKNESS — which keeps its own ThicknessMeasurement rows
// and form layout untouched).
//
// Readings use ONE unified clock-position row shape (see @/lib/vutm-rows):
// every component row (Shell / Shell-N / Dish End / Top Dish / Bottom
// Dish / Nozzle / custom) is measured at the 12 / 3 / 6 / 9 o'clock
// positions, each position starting with ONE reading input that the user
// can extend dynamically (Add Reading) or trim (remove). Minimum
// Measured Thickness is ALWAYS derived from all readings of the row via
// vutmMinOfSpots (imported from @/lib/vutm-rows) — it is read-only
// everywhere in the UI and recomputed on every keystroke. Legacy
// orientation-based rows (horizontal / vertical / dish / nozzle shapes)
// are converted transparently on load, so existing reports keep their
// readings.

interface VutmLwProbeEntry {
  frequency: string;
  probeSize: string;
  serialNo: string;
}

function parseVutmLwProbes(json: string | null | undefined): VutmLwProbeEntry[] {
  try {
    const parsed = JSON.parse(json ?? "[]");
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((r: Record<string, unknown>) => ({
        frequency: String(r.frequency ?? ""),
        probeSize: String(r.probeSize ?? ""),
        serialNo: String(r.serialNo ?? ""),
      }));
    }
  } catch {}
  // Fall back to a single empty row (the section is repeatable).
  return [{ frequency: "", probeSize: "", serialNo: "" }];
}
const CORROSION_LEVELS = ["None", "Light", "Moderate", "Severe", "N/A"];
const CONDITION_RATINGS = ["Good", "Fair", "Poor", "Critical", "N/A"];
const RISK_LEVELS = ["Low", "Medium", "High", "Critical"];

// Display labels for the Vessel UT clock-position readings columns.
const VUTM_CLOCK_LABELS: Record<VutmClockKey, string> = {
  c12: "12 O'clock",
  c3: "3 O'clock",
  c6: "6 O'clock",
  c9: "9 O'clock",
};

// System columns that cannot be deleted
const SYSTEM_COLUMN_KEYS = [
  "diaInch", "schedule", "nominal", "component", "pointNo",
  "north", "east", "south", "west", "obsMin", "findings",
] as const;

const MOC_OPTIONS = [
  "Carbon Steel",
  "Carbon Steel (LTCS)",
  "Stainless Steel SS304",
  "Stainless Steel SS304L",
  "Stainless Steel SS316",
  "Stainless Steel SS316L",
  "Duplex SS",
  "Alloy Steel",
  "Galvanised Steel",
  "Other",
];

// Vessel UT (VESSEL_UTM) MOC picker — exactly these three options. The
// "Custom" choice enables a manual material-name input; Carbon Steel /
// Stainless Steel select the chart that drives the Schedule dropdown.
// Legacy grade strings already stored on rows/headers (e.g.
// "Stainless Steel SS316L") are treated as Custom values — never
// silently rewritten, so existing records keep displaying as saved.
const VUTM_MOC_OPTIONS = ["Carbon Steel", "Stainless Steel", "Custom"];

const EDITIONS = ["2018", "2021", "2024"];

const STATUS_OPTIONS: Array<{ value: "Measured" | "NotMeasured" | "NotApplicable"; label: string }> = [
  { value: "Measured", label: "Measured" },
  { value: "NotMeasured", label: "Not measured" },
  { value: "NotApplicable", label: "Not applicable" },
];

export function PipelineReportFormView() {
  const {
    user,
    editingPipelineReportId,
    setEditingPipelineReportId,
    setView,
    openPipelineReport,
    refresh,
    pendingPipelineReportType,
    pendingEquipmentType,
    pendingVesselOrientation,
  } = useAppStore();
  const isEdit = !!editingPipelineReportId;
  // Admin-only controls (exact calibration-block specification). The
  // block-scoped `isAdmin` in the edit-guard below shadows this inside its
  // own block; both compute the same thing.
  const isAdminUser = user?.dashboardRole === "ADMIN";

  const [header, setHeader] = useState<ReportHeader>(() => ({
    ...EMPTY_HEADER,
    // For new reports: use the type (and equipment type) the user picked
    // in the selector screen. For existing reports: overwritten by the API
    // response in the edit-load effect.
    reportType: pendingPipelineReportType ?? "PIPELINE_THICKNESS",
    applicableStandard: applicableStandardFor(pendingPipelineReportType ?? "PIPELINE_THICKNESS"),
    equipmentType: pendingEquipmentType ?? "",
    // VESSEL_UTM only ("HORIZONTAL" | "VERTICAL" from the selector);
    // null/"" for every other report type.
    vesselOrientation: pendingVesselOrientation ?? "",
  }));
  const [rows, setRows] = useState<MeasurementRow[]>([]);
  // ─── Multi-table Thickness support ───
  // List of thickness tables configured on this report. Always contains at
  // least one entry (the "default" primary table). Loaded from
  // report.thicknessTablesConfig on edit; defaults to a single primary
  // table on new reports.
  const [thicknessTables, setThicknessTables] = useState<ThicknessTableConfig[]>([
    { id: DEFAULT_TABLE_ID, label: defaultThicknessTableLabel(1), sortOrder: 0 },
  ]);
  const [visualObservations, setVisualObservations] = useState<VisualObservationRow[]>([]);

  // DPT observations for Step 2 (PIPELINE_DPT and VESSEL_DPT reports)
  const [dptObservations, setDptObservations] = useState<DptObservationRow[]>([]);
  // Vessel MPT testing-details rows (VESSEL_MPT reports). Stored locally
  // and persisted as the vmptRows JSON column whenever the header is saved.
  const [vmptRows, setVmptRows] = useState<VmptDetailRow[]>([]);
  // Vessel Weld Scan testing-details rows (VESSEL_WELD_SCAN reports).
  // Stored locally and persisted as the vwsDetailRows JSON column whenever
  // the header is saved. The Piping Weld Scan (PIPELINE_WELD_SCAN) does
  // NOT use this state — it keeps its own wsTestResultRows storage.
  const [vwsRows, setVwsRows] = useState<VwsDetailRow[]>([]);
  // Vessel UT Thickness Measurement readings rows (VESSEL_UTM reports).
  // Stored locally as ONE unified clock-position row list and persisted
  // as the vutmShellRows JSON column whenever the header is saved (the
  // legacy vutmDishRows / vutmNozzleRows columns are cleared on save —
  // their data is migrated into the unified rows on load). The Minimum
  // Measured Thickness is derived at render time from the readings —
  // never stored in local state.
  const [vutmShellRows, setVutmShellRows] = useState<VutmRow[]>([]);
  // Tank (Storage Tank) testing-details / readings rows — local state is
  // the source of truth; persisted as the tdptObservationRows / tmptRows
  // / twsDetailRows / tutmPlateRows JSON columns whenever the header is
  // saved. Tank UT Minimum Measured Thickness is derived at render time.
  const [tdptRows, setTdptRows] = useState<TankDetailRow[]>([]);
  const [tmptRows, setTmptRows] = useState<TankDetailRow[]>([]);
  const [twsRows, setTwsRows] = useState<TankWeldScanDetailRow[]>([]);
  const [tutmRows, setTutmRows] = useState<TankUtmRow[]>([]);
  // ─── RLE (Remaining Life Evaluation) — Hardness Testing section ───
  // The fifth RLE section reuses the Hardness Testing module's form model
  // VERBATIM (instrument parameters, summary info and joint reading groups
  // with the auto-computed Average). Persisted as ONE JSON blob in the
  // rleHardnessData column whenever the header is saved. The Hardness
  // module itself is untouched.
  const [rleHardness, setRleHardness] = useState<{ instrument: { makeModel: string; slNo: string; type: string; typeCustom: string }; summary: { moc: string; acceptanceCriteria: string; acceptanceValue: string; unit: string; unitCustom: string }; resultGroups: HardnessResultGroup[] }>(() => ({
    instrument: { makeModel: "", slNo: "", type: "", typeCustom: "" },
    summary: { moc: "", acceptanceCriteria: "", acceptanceValue: "", unit: "", unitCustom: "" },
    resultGroups: [blankResultGroup()],
  }));
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [componentTypes, setComponentTypes] = useState<ComponentTypeItem[]>([]);
  const [standards, setStandards] = useState<PipeStandardItem[]>([]);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reportStatus, setReportStatus] = useState<string>("Draft");

  // ─── Step navigation state ───
  // 3 steps: Report Details → Inspection Findings → Findings & Photos
  // (Engineering Drawings are part of Step 1 for report types that use them)
  // RLA — the editor carries up to 4 steps for the Remaining Life
  // Assessment report (step 3 = Remanent Life Calculation; the sign-off
  // becomes step 4). Every other type keeps the original 3-step flow.
  const IS_RLA = header.reportType === "RLE";
  const totalSteps = IS_RLA ? 4 : 3;
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  // Custom columns parsed from header.customColumns JSON (thickness reports)
  const [customColumns, setCustomColumns] = useState<CustomColumn[]>([]);
  // DPT custom columns parsed from header.dptCustomColumns JSON (DPT reports)
  const [dptCustomColumns, setDptCustomColumns] = useState<CustomColumn[]>([]);
  // MPT custom columns parsed from header.mptCustomColumns JSON (MPT reports)
  const [mptCustomColumns, setMptCustomColumns] = useState<CustomColumn[]>([]);
  // Row selection for bulk delete
  const [selectedRowIdxs, setSelectedRowIdxs] = useState<Set<number>>(new Set());
  // Photos for Step 3
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  // ─── Combined NDT report — per-method image pools (Step 3) ───
  // The Combined NDT report has FOUR image sections (UTMS / Weld Scan MS /
  // MPT MS / DPT Photograph) instead of the single shared Photographs
  // pool. Photos are tagged with a per-method category on upload
  // (UT / WELD_SCAN / MPT / DPT) and each section edits only its own pool.
  // The upload UI and behaviour are the SAME Photographs implementation.
  // The RLE module uses the SAME per-method pools (its five sections reuse
  // UT / WELD_SCAN / MPT / DPT plus its own HARDNESS pool) — but uploads
  // happen INLINE inside each Step-2 section for RLE, not in Step 3.
  const [methodPhotos, setMethodPhotos] = useState<Record<string, PhotoItem[]>>({
    UT: [], WELD_SCAN: [], MPT: [], DPT: [], HARDNESS: [],
    // RLE Site Observation (the section before UT Thickness): its own
    // External / Internal Inspection photograph pools, uploaded inline.
    SITE_EXT: [], SITE_INT: [],
  });
  // RLE Site Observation — the Internal Inspection Description free text
  // (persisted as the rleSiteObservation JSON blob, same pattern as
  // rleHardnessData). The External Inspection table and the Internal
  // Inspection subsection are intentionally EMPTY — no predefined content.
  const [rleSiteObs, setRleSiteObs] = useState<{
    internalDescription: string;
    // Inspection Details findings (3.1 Result and Conclusion · 3.2
    // Observation and Summary) and the two first-page caption lines — all
    // RT1 rich text, stored in the same rleSiteObservation JSON blob.
    resultConclusion: string;
    observationSummary: string;
    frontCaption1: string;
    frontCaption2: string;
    // 3.4 Reference Standard · 3.5 Scope of Inspection — free text stored
    // in the same blob; the PDF/Word print them under their own numbered
    // headings inside "3. Remnant Life Calculation".
    referenceStandard: string;
    scopeOfInspection: string;
  }>({ internalDescription: "", resultConclusion: "", observationSummary: "", frontCaption1: "", frontCaption2: "", referenceStandard: "", scopeOfInspection: "" });
  // RLA section 4.1 — Shell Remanent Life Calculation: Design Data inputs,
  // Long/Short-Term corrosion inspection history, the explicitly selected
  // corrosion rate and the inspection recommendation. Starts EMPTY — no
  // sample values (src/lib/rla-shell-calc.ts).
  const [rlaShellCalc, setRlaShellCalc] = useState<RlaShellCalcState>(EMPTY_RLA_SHELL_CALC);
  // Live computation for section 4.1 — the same pure function the PDF and
  // the Word document use, so the editor, the preview and the exports can
  // never disagree. Recalculates on every input change (units included).
  const shellCalc = useMemo(() => computeRlaShell(rlaShellCalc), [rlaShellCalc]);
  // ── RLA 4.1 Shell — automatic field linking (client request) ──
  // 1) Design "Shell Thickness" → Long-Term "Initial Thickness": the value
  //    is never entered twice — changing the design thickness updates the
  //    Initial Thickness automatically.
  // 2) Long-Term "Current measured thickness" → Short-Term "Current
  //    measured thickness" AND the Shell Remaining Life actual thickness:
  //    both stay linked to the latest entered measurement. Each block keeps
  //    its own dates, so LT and ST use their correct time intervals.
  const updShellDesign = (k: keyof RlaShellCalcState["design"], v: string) =>
    setRlaShellCalc((s) => ({
      ...s,
      design: { ...s.design, [k]: v },
      ...(k === "shellThickness" ? { lt: { ...s.lt, referenceThickness: v } } : {}),
    }));
  const updShellBlock = (k: "lt" | "st", f: keyof RlaShellCalcState["lt"], v: string) =>
    setRlaShellCalc((s) => {
      const next: RlaShellCalcState = { ...s, [k]: { ...s[k], [f]: v } };
      if (k === "lt" && f === "currentThickness") {
        next.st = { ...s.st, currentThickness: v };
        next.actualThickness = v;
      }
      return next;
    });
  // ── continuous automatic saving (client request) ──
  // Every Shell-section change persists after a short debounce — Save Draft
  // is no longer the only way to save. "Saved" is shown only after the
  // database confirmed the PUT; a failure keeps every entered value and
  // offers an unobtrusive Retry. The dirty-check against the last-saved
  // snapshot prevents unnecessary writes.
  const [shellSaveStatus, setShellSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const shellSavedJsonRef = useRef<string>(JSON.stringify(EMPTY_RLA_SHELL_CALC));
  const shellLoadedRef = useRef(false);
  const [shellRetryTick, setShellRetryTick] = useState(0);
  useEffect(() => {
    // Never save before the report's own blob has loaded — otherwise the
    // empty initial state could overwrite the stored values.
    if (!shellLoadedRef.current || !isEdit || !editingPipelineReportId) return;
    const json = JSON.stringify(rlaShellCalc);
    if (json === shellSavedJsonRef.current) return;
    const timer = setTimeout(async () => {
      setShellSaveStatus("saving");
      try {
        const res = await fetch(`/api/pipeline-inspections/${editingPipelineReportId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rlaShellCalc: json }),
        });
        if (!res.ok) throw new Error(`shell autosave failed (${res.status})`);
        shellSavedJsonRef.current = json;
        setShellSaveStatus("saved");
      } catch {
        // Entered data stays in state — the user can retry or use Save Draft.
        setShellSaveStatus("error");
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [rlaShellCalc, shellRetryTick, isEdit, editingPipelineReportId]);
  const retryShellSave = () => setShellRetryTick((t) => t + 1);

  // ── RLA section 4.2 — Dish End Remanent Life Calculation ──
  // Head type + geometry inputs, Design Data, Long/Short-Term corrosion
  // inspection history and the inspection recommendation. Starts EMPTY — no
  // sample values (src/lib/rla-dish-calc.ts). The dish end uses its OWN
  // minimum-required-thickness formula per head geometry — never the shell
  // UG-27 value.
  const [rlaDishCalc, setRlaDishCalc] = useState<RlaDishCalcState>(EMPTY_RLA_DISH_CALC);
  // Live computation for section 4.2 — the same pure function the PDF and
  // the Word document use (recalculates on every input change, units included).
  const dishCalc = useMemo(() => computeRlaDish(rlaDishCalc), [rlaDishCalc]);
  const updDishDesign = (k: keyof RlaDishCalcState["design"], v: string) =>
    setRlaDishCalc((s) => ({ ...s, design: { ...s.design, [k]: v } }));
  const updDishBlock = (k: "lt" | "st", f: keyof RlaDishCalcState["lt"], v: string) =>
    setRlaDishCalc((s) => {
      const next: RlaDishCalcState = { ...s, [k]: { ...s[k], [f]: v } };
      // Same automatic workflow as Shell (client request): the LT current
      // measurement is the source — the ST block mirrors it automatically,
      // and the Remaining Life actual thickness follows the latest reading.
      if (k === "lt" && f === "currentThickness") {
        next.st = { ...s.st, currentThickness: v };
        next.actualThickness = v;
      }
      return next;
    });
  // Continuous automatic saving — identical behaviour to the Shell section.
  const [dishSaveStatus, setDishSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const dishSavedJsonRef = useRef<string>(JSON.stringify(EMPTY_RLA_DISH_CALC));
  const dishLoadedRef = useRef(false);
  const [dishRetryTick, setDishRetryTick] = useState(0);
  useEffect(() => {
    if (!dishLoadedRef.current || !isEdit || !editingPipelineReportId) return;
    const json = JSON.stringify(rlaDishCalc);
    if (json === dishSavedJsonRef.current) return;
    const timer = setTimeout(async () => {
      setDishSaveStatus("saving");
      try {
        const res = await fetch(`/api/pipeline-inspections/${editingPipelineReportId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rlaDishCalc: json }),
        });
        if (!res.ok) throw new Error(`dish autosave failed (${res.status})`);
        dishSavedJsonRef.current = json;
        setDishSaveStatus("saved");
      } catch {
        // Entered data stays in state — the user can retry or use Save Draft.
        setDishSaveStatus("error");
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [rlaDishCalc, dishRetryTick, isEdit, editingPipelineReportId]);
  const retryDishSave = () => setDishRetryTick((t) => t + 1);
  // Drawing attachments for Step 1 (embedded as full pages in PDF)
  const [drawings, setDrawings] = useState<DrawingAttachment[]>([]);
  // Validation errors per step — not currently displayed in the UI, but
  // the validation functions return booleans that control step navigation.
  // (Kept as a local-only pattern; no state needed since errors aren't shown.)

  // ---------- INITIAL LOADS ----------
  useEffect(() => {
    // Piping / Vessel / Tank keep their existing client list — the
    // "standard" scope excludes Metro-only clients so this dropdown is
    // unchanged now that Metro has its own client master list.
    apiFetch<{ items: ClientItem[] }>("/api/clients?scope=standard")
      .then((r) => {
        setClients(r.items);
        // Default to Coromandel + Ennore when creating new report
        if (!isEdit) {
          const coromandel = r.items.find((c) => c.name.includes("COROMANDEL"));
          if (coromandel) {
            const ennore = coromandel.plants.find((p) => p.name.includes("Ennore"));
            setHeader((h) => ({
              ...h,
              clientId: coromandel.id,
              plantId: ennore?.id ?? "",
              pipelineDescription: "2-inch water pipeline, top pipe rack, west side",
              materialOfConstruction: "Carbon Steel",
              applicableStandard: applicableStandardFor(h.reportType),
              standardEdition: "2018",
            }));
          }
        }
      })
      .catch(() => toast.error("Failed to load clients"));
    apiFetch<{ items: ComponentTypeItem[] }>("/api/component-types")
      .then((r) => setComponentTypes(r.items))
      .catch(() => toast.error("Failed to load component types"));
    apiFetch<{ items: PipeStandardItem[] }>("/api/pipe-standards")
      .then((r) => setStandards(r.items))
      .catch(() => toast.error("Failed to load pipe standards"));
  }, [isEdit]);

  // ---------- EDIT LOAD ----------
  useEffect(() => {
    if (!editingPipelineReportId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    apiFetch<any>(`/api/pipeline-inspections/${editingPipelineReportId}`)
      .then((r) => {
        setHeader({
          reportNumber: r.reportNumber,
          // reportType is fixed at creation time. Read it from the API
          // response (defaults to PIPELINE_THICKNESS for legacy rows).
          reportType: (r.reportType as PipelineReportType) ?? "PIPELINE_THICKNESS",
          // Equipment type + vessel orientation (from the selector flow;
          // vesselOrientation is only set for VESSEL_UTM reports and null
          // for legacy rows created before it existed).
          equipmentType: r.equipmentType ?? "",
          vesselOrientation: r.vesselOrientation ?? "",
          rleFrontImageLayout: r.rleFrontImageLayout ?? "",
          clientId: r.clientId,
          plantId: r.plantId,
          inspectionArea: r.inspectionArea ?? "",
          pipelineDescription: r.pipelineDescription ?? "",
          pipelineIdentificationNumber: r.pipelineIdentificationNumber ?? "",
          isometricDrawingNumber: r.isometricDrawingNumber ?? "",
          materialOfConstruction: r.materialOfConstruction ?? "Carbon Steel",
          applicableStandard: r.applicableStandard ?? applicableStandardFor(r.reportType ?? ""),
          standardEdition: r.standardEdition ?? "2018",
          inspectionDate: r.inspectionDate.slice(0, 10),
          fromDate: r.fromDate ? r.fromDate.slice(0, 10) : r.inspectionDate.slice(0, 10),
          toDate: r.toDate ? r.toDate.slice(0, 10) : r.inspectionDate.slice(0, 10),
          primaryPhotoPath: r.primaryPhotoPath ?? "",
          findingsSummary: r.findingsSummary ?? "",
          comments: r.comments ?? "",
          inspectionDescription: r.inspectionDescription ?? "",
          customColumns: r.customColumns ?? "[]",
          // New report sections (all types)
          siteObservationSummary: r.siteObservationSummary ?? "",
          results: r.results ?? "",
          conclusion: r.conclusion ?? "",
          // Sign-off fields — Reviewed By falls back to the company-fixed
          // standard when a stored report has no reviewer recorded.
          inspectorName: r.inspectorName ?? "",
          inspectorDesignation: r.inspectorDesignation ?? "",
          inspectedByDate: r.inspectedByDate ? String(r.inspectedByDate).slice(0, 10) : "",
          secondReviewedByName: r.secondReviewedByName || REVIEWED_BY_NAME,
          secondReviewedByDesignation: r.secondReviewedByDesignation || REVIEWED_BY_DESIGNATION,
          secondReviewedAt: r.secondReviewedAt ? String(r.secondReviewedAt).slice(0, 10) : "",
          approvedByName: r.approvedByName ?? "",
          approvedByDesignation: r.approvedByDesignation ?? "",
          // DPT fields
          dptDateOfExamination: r.dptDateOfExamination ? r.dptDateOfExamination.slice(0, 10) : new Date().toISOString().slice(0, 10),
          dptSolventCleaner: r.dptSolventCleaner ?? "",
          dptPenetrant: r.dptPenetrant ?? "",
          dptDeveloper: r.dptDeveloper ?? "",
          // Split consumable entry (DPT redesign). Legacy reports saved a
          // single combined string per consumable — show it in the
          // Product / Description cell so no saved data disappears.
          dptSolventMake: r.dptSolventMake ?? "",
          dptSolventProduct: r.dptSolventProduct ?? r.dptSolventCleaner ?? "",
          dptPenetrantMake: r.dptPenetrantMake ?? "",
          dptPenetrantProduct: r.dptPenetrantProduct ?? r.dptPenetrant ?? "",
          dptDeveloperMake: r.dptDeveloperMake ?? "",
          dptDeveloperProduct: r.dptDeveloperProduct ?? r.dptDeveloper ?? "",
          dptCustomColumns: r.dptCustomColumns ?? "[]",
          // Dye Penetrant Procedure fields
          dptTestingStandard: r.dptTestingStandard ?? "",
          dptAcceptanceCriteria: r.dptAcceptanceCriteria ?? "",
          dptSurfacePreparation: r.dptSurfacePreparation ?? "",
          dptSurfaceTemperature: r.dptSurfaceTemperature ?? "",
          dptPenetrantType: r.dptPenetrantType ?? "",
          dptPenetrantProcess: r.dptPenetrantProcess ?? "",
          dptMethodOfPreCleaning: r.dptMethodOfPreCleaning ?? "",
          dptDryingTimeAfterPreCleaning: r.dptDryingTimeAfterPreCleaning ?? "",
          dptMethodOfApplyingPenetrant: r.dptMethodOfApplyingPenetrant ?? "",
          dptPenetratingTime: r.dptPenetratingTime ?? "",
          dptMethodOfRemovingExcessPenetrant: r.dptMethodOfRemovingExcessPenetrant ?? "",
          dptMethodOfApplyingDeveloper: r.dptMethodOfApplyingDeveloper ?? "",
          dptDevelopmentTime: r.dptDevelopmentTime ?? "",
          dptInterpretationTime: r.dptInterpretationTime ?? "",
          dptLightingEquipment: r.dptLightingEquipment ?? "",
          dptPostCleaning: r.dptPostCleaning ?? "",
          // Vessel DPT consumable details (Make / Product / Batch / Expiry)
          vdptSolventMake: r.vdptSolventMake ?? "",
          vdptSolventProduct: r.vdptSolventProduct ?? "",
          vdptSolventBatchNo: r.vdptSolventBatchNo ?? "",
          vdptSolventExpiry: r.vdptSolventExpiry ?? "",
          vdptPenetrantMake: r.vdptPenetrantMake ?? "",
          vdptPenetrantProduct: r.vdptPenetrantProduct ?? "",
          vdptPenetrantBatchNo: r.vdptPenetrantBatchNo ?? "",
          vdptPenetrantExpiry: r.vdptPenetrantExpiry ?? "",
          vdptDeveloperMake: r.vdptDeveloperMake ?? "",
          vdptDeveloperProduct: r.vdptDeveloperProduct ?? "",
          vdptDeveloperBatchNo: r.vdptDeveloperBatchNo ?? "",
          vdptDeveloperExpiry: r.vdptDeveloperExpiry ?? "",
          // Vessel MPT consumable details + testing-details rows
          vmptWhiteContrastMake: r.vmptWhiteContrastMake ?? "",
          vmptWhiteContrastProduct: r.vmptWhiteContrastProduct ?? "",
          vmptWhiteContrastLotNo: r.vmptWhiteContrastLotNo ?? "",
          vmptWhiteContrastExpiry: r.vmptWhiteContrastExpiry ?? "",
          vmptInkMake: r.vmptInkMake ?? "",
          vmptInkProduct: r.vmptInkProduct ?? "",
          vmptInkLotNo: r.vmptInkLotNo ?? "",
          vmptInkExpiry: r.vmptInkExpiry ?? "",
  vmptTypeOfInstrument: r.vmptTypeOfInstrument ?? "",
  vmptTypeOfMagnetization: r.vmptTypeOfMagnetization ?? "",
          vmptRows: r.vmptRows ?? "[]",
          // MPT fields
          mptDateOfExamination: r.mptDateOfExamination ? r.mptDateOfExamination.slice(0, 10) : new Date().toISOString().slice(0, 10),
          mptTestingStandard: r.mptTestingStandard ?? "",
          mptAcceptanceCriteria: r.mptAcceptanceCriteria ?? "",
          mptSurfacePreparation: r.mptSurfacePreparation ?? "",
          mptSurfaceTemperature: r.mptSurfaceTemperature ?? "",
          mptInstrumentSerialNo: r.mptInstrumentSerialNo ?? "",
  mptTypeOfInstrument: r.mptTypeOfInstrument ?? "",
  mptTypeOfMagnetization: r.mptTypeOfMagnetization ?? "",
          mptCalibrationDate: r.mptCalibrationDate ? r.mptCalibrationDate.slice(0, 10) : new Date().toISOString().slice(0, 10),
          mptMethod: r.mptMethod ?? "",
          mptTypeOfCurrent: r.mptTypeOfCurrent ?? "",
          mptAcYokeLiftingCapacity: r.mptAcYokeLiftingCapacity ?? "",
          mptContrastMedium: r.mptContrastMedium ?? "",
          mptMethodOfPreCleaning: r.mptMethodOfPreCleaning ?? "",
          mptMethodOfApplyingWhiteContrast: r.mptMethodOfApplyingWhiteContrast ?? "",
          mptAcYokePoleSpacing: r.mptAcYokePoleSpacing ?? "",
          mptMagneticMedium: r.mptMagneticMedium ?? "",
          mptMethodOfApplyingMagneticMedium: r.mptMethodOfApplyingMagneticMedium ?? "",
          mptDevelopmentTime: r.mptDevelopmentTime ?? "",
          mptInterpretationTime: r.mptInterpretationTime ?? "",
          mptLightingEquipment: r.mptLightingEquipment ?? "",
          mptPostCleaning: r.mptPostCleaning ?? "",
          mptWhiteContrast: r.mptWhiteContrast ?? "",
          mptWetParticleIronInk: r.mptWetParticleIronInk ?? "",
  mptWhiteContrastMake: r.mptWhiteContrastMake ?? "",
  mptWhiteContrastProduct: r.mptWhiteContrastProduct ?? "",
  mptInkMake: r.mptInkMake ?? "",
  mptInkProduct: r.mptInkProduct ?? "",
          mptCustomColumns: r.mptCustomColumns ?? "[]",
          // UT fields
          utSubContract: r.utSubContract ?? "",
          utProject: r.utProject ?? "",
          utJobLocation: r.utJobLocation ?? "",
          utJobDescription: r.utJobDescription ?? "",
          utMaterial: r.utMaterial ?? "",
          utCouplant: r.utCouplant ?? "",
          utReferenceDocuments: r.utReferenceDocuments ?? "",
          utProcedureNo: r.utProcedureNo ?? "",
          utAcceptanceStandard: r.utAcceptanceStandard ?? "",
          utUfdDetails: r.utUfdDetails ?? "",
          utCalibrationBlock: r.utCalibrationBlock ?? "",
          utExtentOfExamination: r.utExtentOfExamination ?? "",
          utSurfaceCondition: r.utSurfaceCondition ?? "",
          utReferenceLevel: r.utReferenceLevel ?? "",
          utFlawSizingTechnique: r.utFlawSizingTechnique ?? "",
          utInspectionNote: r.utInspectionNote ?? "",
          utEquipmentRows: r.utEquipmentRows ?? "[]",
          utProbeRows: r.utProbeRows ?? "[]",
          utTestResultRows: r.utTestResultRows ?? "[]",
          utCustomColumns: r.utCustomColumns ?? "[]",
          // Weld Scan fields (Piping — PIPELINE_WELD_SCAN; untouched)
          wsScanningCalibrationBlock: r.wsScanningCalibrationBlock ?? "",
          wsScanningCalibrationBlockSpec: r.wsScanningCalibrationBlockSpec ?? "",
          wsProbeTypeHidden: r.wsProbeTypeHidden === true,
          wsScanningReferenceLevel: r.wsScanningReferenceLevel ?? "",
          wsScanningExtentOfExamination: r.wsScanningExtentOfExamination ?? "",
          wsScanningSurfaceCondition: r.wsScanningSurfaceCondition ?? "",
          wsScanningFlawSizingTechnique: r.wsScanningFlawSizingTechnique ?? "",
          wsInstrumentRows: r.wsInstrumentRows ?? "[]",
          wsProbeRows: JSON.stringify(parseWsProbeRows(r.wsProbeRows)),
          wsTestResultRows: r.wsTestResultRows ?? "[]",
          // Vessel Weld Scan fields (VESSEL_WELD_SCAN)
          vwsDateOfExamination: r.vwsDateOfExamination ? r.vwsDateOfExamination.slice(0, 10) : "",
          vwsTestingStandard: r.vwsTestingStandard ?? "",
          vwsAcceptanceCriteria: r.vwsAcceptanceCriteria ?? "",
          vwsUtProcedure: r.vwsUtProcedure ?? "",
          vwsEquipmentMake: r.vwsEquipmentMake ?? "",
          vwsEquipmentModel: r.vwsEquipmentModel ?? "",
          vwsEquipmentSerialNo: r.vwsEquipmentSerialNo ?? "",
          vwsCalibrationDueDate: r.vwsCalibrationDueDate ? r.vwsCalibrationDueDate.slice(0, 10) : "",
          vwsCableLength: r.vwsCableLength ?? "",
          vwsCableType: r.vwsCableType ?? "",
          vwsProbeDetails: r.vwsProbeDetails ?? JSON.stringify(VWS_PROBE_GRID_DEFAULTS),
          vwsCalibrationBlock: r.vwsCalibrationBlock ?? "",
          vwsCalibrationBlockSpec: r.vwsCalibrationBlockSpec ?? "",
          vwsCalibrationBlockMoc: r.vwsCalibrationBlockMoc ?? "",
          vwsReferenceReflector: r.vwsReferenceReflector ?? "",
          vwsReferenceLevel: r.vwsReferenceLevel ?? "",
          vwsFlawSizingTechnique: r.vwsFlawSizingTechnique ?? "",
          vwsSurfaceTemperature: r.vwsSurfaceTemperature ?? "",
          vwsTestingMethod: r.vwsTestingMethod ?? "",
          vwsCouplant: r.vwsCouplant ?? "",
          vwsSurfacePreparation: r.vwsSurfacePreparation ?? "",
          vwsSurfaceFinish: r.vwsSurfaceFinish ?? "",
          vwsExtentOfScanning: r.vwsExtentOfScanning ?? "",
          vwsDetailRows: r.vwsDetailRows ?? "[]",
          // Vessel UT Thickness Measurement fields (VESSEL_UTM)
          vutmDateOfExamination: r.vutmDateOfExamination ? r.vutmDateOfExamination.slice(0, 10) : "",
          vutmTestingStandard: r.vutmTestingStandard ?? "",
          vutmAcceptanceCriteria: r.vutmAcceptanceCriteria ?? "",
          vutmUtProcedure: r.vutmUtProcedure ?? "",
          vutmEquipmentMake: r.vutmEquipmentMake ?? "",
          vutmEquipmentModel: r.vutmEquipmentModel ?? "",
          vutmEquipmentSerialNo: r.vutmEquipmentSerialNo ?? "",
          vutmCalibrationDueDate: r.vutmCalibrationDueDate ? r.vutmCalibrationDueDate.slice(0, 10) : "",
          vutmCableLengthAndType: r.vutmCableLengthAndType ?? "",
          // RLA (RLE) cable fields. Reports saved before the split carry
          // only the combined "Cable Length and Type" value (e.g. "2.0
          // meters, Coaxial") — migrate it once on load: the first number
          // becomes Cable Length, the remaining text becomes Cable Type.
          rleCableType: r.rleCableType ?? (r.reportType === "RLE" ? splitLegacyCable(r.vutmCableLengthAndType ?? "").type : ""),
          rleCableLength: r.rleCableLength ?? (r.reportType === "RLE" ? splitLegacyCable(r.vutmCableLengthAndType ?? "").length : ""),
          vutmLwProbeRows: r.vutmLwProbeRows ?? JSON.stringify([{ frequency: "", probeSize: "", serialNo: "" }]),
          vutmTypeOfCrystal: r.vutmTypeOfCrystal ?? "",
          vutmCalibrationBlock: r.vutmCalibrationBlock ?? "",
          vutmSurfaceTemperature: r.vutmSurfaceTemperature ?? "",
          vutmMethod: r.vutmMethod ?? "",
          vutmCouplant: r.vutmCouplant ?? "",
          vutmSurfacePreparation: r.vutmSurfacePreparation ?? "",
          vutmSurfaceFinish: r.vutmSurfaceFinish ?? "",
          vutmWallLossInReport: r.vutmWallLossInReport ?? true,
          tutmWallLossInReport: r.tutmWallLossInReport ?? true,
          vutmShellRows: r.vutmShellRows ?? "[]",
          vutmDishRows: r.vutmDishRows ?? "[]",
          vutmNozzleRows: r.vutmNozzleRows ?? "[]",
          // Tank (Storage Tank) fields (TANK_*)
          tdptDateOfExamination: r.tdptDateOfExamination ? r.tdptDateOfExamination.slice(0, 10) : new Date().toISOString().slice(0, 10),
          tdptTestingStandard: r.tdptTestingStandard ?? "",
          tdptAcceptanceCriteria: r.tdptAcceptanceCriteria ?? "",
          tdptSurfacePreparation: r.tdptSurfacePreparation ?? "",
          tdptSurfaceTemperature: r.tdptSurfaceTemperature ?? "",
          tdptPenetrantType: r.tdptPenetrantType ?? "",
          tdptPenetrantProcess: r.tdptPenetrantProcess ?? "",
          tdptMethodOfPreCleaning: r.tdptMethodOfPreCleaning ?? "",
          tdptDryingTimeAfterPreCleaning: r.tdptDryingTimeAfterPreCleaning ?? "",
          tdptMethodOfApplyingPenetrant: r.tdptMethodOfApplyingPenetrant ?? "",
          tdptPenetratingTime: r.tdptPenetratingTime ?? "",
          tdptMethodOfRemovingExcessPenetrant: r.tdptMethodOfRemovingExcessPenetrant ?? "",
          tdptMethodOfApplyingDeveloper: r.tdptMethodOfApplyingDeveloper ?? "",
          tdptDevelopmentTime: r.tdptDevelopmentTime ?? "",
          tdptInterpretationTime: r.tdptInterpretationTime ?? "",
          tdptLightingEquipment: r.tdptLightingEquipment ?? "",
          tdptPostCleaning: r.tdptPostCleaning ?? "",
          tdptSolventMake: r.tdptSolventMake ?? "",
          tdptSolventProduct: r.tdptSolventProduct ?? "",
          tdptSolventBatchNo: r.tdptSolventBatchNo ?? "",
          tdptSolventExpiry: r.tdptSolventExpiry ?? "",
          tdptPenetrantMake: r.tdptPenetrantMake ?? "",
          tdptPenetrantProduct: r.tdptPenetrantProduct ?? "",
          tdptPenetrantBatchNo: r.tdptPenetrantBatchNo ?? "",
          tdptPenetrantExpiry: r.tdptPenetrantExpiry ?? "",
          tdptDeveloperMake: r.tdptDeveloperMake ?? "",
          tdptDeveloperProduct: r.tdptDeveloperProduct ?? "",
          tdptDeveloperBatchNo: r.tdptDeveloperBatchNo ?? "",
          tdptDeveloperExpiry: r.tdptDeveloperExpiry ?? "",
          tdptObservationRows: r.tdptObservationRows ?? "[]",
          tmptDateOfExamination: r.tmptDateOfExamination ? r.tmptDateOfExamination.slice(0, 10) : new Date().toISOString().slice(0, 10),
          tmptTestingStandard: r.tmptTestingStandard ?? "",
          tmptAcceptanceCriteria: r.tmptAcceptanceCriteria ?? "",
          tmptSurfacePreparation: r.tmptSurfacePreparation ?? "",
          tmptSurfaceTemperature: r.tmptSurfaceTemperature ?? "",
          tmptInstrumentSerialNo: r.tmptInstrumentSerialNo ?? "",
          tmptCalibrationDate: r.tmptCalibrationDate ? r.tmptCalibrationDate.slice(0, 10) : new Date().toISOString().slice(0, 10),
          tmptMethod: r.tmptMethod ?? "",
          tmptTypeOfCurrent: r.tmptTypeOfCurrent ?? "",
          tmptAcYokeLiftingCapacity: r.tmptAcYokeLiftingCapacity ?? "",
          tmptContrastMedium: r.tmptContrastMedium ?? "",
          tmptMethodOfPreCleaning: r.tmptMethodOfPreCleaning ?? "",
          tmptMethodOfApplyingWhiteContrast: r.tmptMethodOfApplyingWhiteContrast ?? "",
          tmptAcYokePoleSpacing: r.tmptAcYokePoleSpacing ?? "",
          tmptMagneticMedium: r.tmptMagneticMedium ?? "",
          tmptMethodOfApplyingMagneticMedium: r.tmptMethodOfApplyingMagneticMedium ?? "",
          tmptDevelopmentTime: r.tmptDevelopmentTime ?? "",
          tmptInterpretationTime: r.tmptInterpretationTime ?? "",
          tmptLightingEquipment: r.tmptLightingEquipment ?? "",
          tmptPostCleaning: r.tmptPostCleaning ?? "",
          tmptWhiteContrastMake: r.tmptWhiteContrastMake ?? "",
          tmptWhiteContrastProduct: r.tmptWhiteContrastProduct ?? "",
          tmptWhiteContrastLotNo: r.tmptWhiteContrastLotNo ?? "",
          tmptWhiteContrastExpiry: r.tmptWhiteContrastExpiry ?? "",
          tmptInkMake: r.tmptInkMake ?? "",
          tmptInkProduct: r.tmptInkProduct ?? "",
          tmptInkLotNo: r.tmptInkLotNo ?? "",
          tmptInkExpiry: r.tmptInkExpiry ?? "",
  tmptTypeOfInstrument: r.tmptTypeOfInstrument ?? "",
  tmptTypeOfMagnetization: r.tmptTypeOfMagnetization ?? "",
          tmptRows: r.tmptRows ?? "[]",
          twsDateOfExamination: r.twsDateOfExamination ? r.twsDateOfExamination.slice(0, 10) : "",
          twsTestingStandard: r.twsTestingStandard ?? "",
          twsAcceptanceCriteria: r.twsAcceptanceCriteria ?? "",
          twsUtProcedure: r.twsUtProcedure ?? "",
          twsEquipmentMake: r.twsEquipmentMake ?? "",
          twsEquipmentModel: r.twsEquipmentModel ?? "",
          twsEquipmentSerialNo: r.twsEquipmentSerialNo ?? "",
          twsCalibrationDueDate: r.twsCalibrationDueDate ? r.twsCalibrationDueDate.slice(0, 10) : "",
          twsCableLength: r.twsCableLength ?? "",
          twsCableType: r.twsCableType ?? "",
          twsProbeDetails: r.twsProbeDetails ?? JSON.stringify(VWS_PROBE_GRID_DEFAULTS),
          twsCalibrationBlock: r.twsCalibrationBlock ?? "",
          twsCalibrationBlockMoc: r.twsCalibrationBlockMoc ?? "",
          twsReferenceReflector: r.twsReferenceReflector ?? "",
          twsReferenceLevel: r.twsReferenceLevel ?? "",
          twsFlawSizingTechnique: r.twsFlawSizingTechnique ?? "",
          twsSurfaceTemperature: r.twsSurfaceTemperature ?? "",
          twsTestingMethod: r.twsTestingMethod ?? "",
          twsCouplant: r.twsCouplant ?? "",
          twsSurfacePreparation: r.twsSurfacePreparation ?? "",
          twsSurfaceFinish: r.twsSurfaceFinish ?? "",
          twsExtentOfScanning: r.twsExtentOfScanning ?? "",
          twsDetailRows: r.twsDetailRows ?? "[]",
          tutmDateOfExamination: r.tutmDateOfExamination ? r.tutmDateOfExamination.slice(0, 10) : "",
          tutmTestingStandard: r.tutmTestingStandard ?? "",
          tutmAcceptanceCriteria: r.tutmAcceptanceCriteria ?? "",
          tutmUtProcedure: r.tutmUtProcedure ?? "",
          tutmEquipmentMake: r.tutmEquipmentMake ?? "",
          tutmEquipmentModel: r.tutmEquipmentModel ?? "",
          tutmEquipmentSerialNo: r.tutmEquipmentSerialNo ?? "",
          tutmCalibrationDueDate: r.tutmCalibrationDueDate ? r.tutmCalibrationDueDate.slice(0, 10) : "",
          tutmCableLengthAndType: r.tutmCableLengthAndType ?? "",
          tutmLwProbeRows: r.tutmLwProbeRows ?? JSON.stringify([{ frequency: "", probeSize: "", serialNo: "" }]),
          tutmTypeOfCrystal: r.tutmTypeOfCrystal ?? "",
          tutmCalibrationBlock: r.tutmCalibrationBlock ?? "",
          tutmSurfaceTemperature: r.tutmSurfaceTemperature ?? "",
          tutmMethod: r.tutmMethod ?? "",
          tutmCouplant: r.tutmCouplant ?? "",
          tutmSurfacePreparation: r.tutmSurfacePreparation ?? "",
          tutmSurfaceFinish: r.tutmSurfaceFinish ?? "",
          tutmPlateRows: r.tutmPlateRows ?? "[]",
          // Condition fields (only populated for PIPELINE_CONDITION reports)
          pipelineAgeYears: r.pipelineAgeYears != null ? String(r.pipelineAgeYears) : "",
          serviceFluid: r.serviceFluid ?? "",
          operatingCondition: r.operatingCondition ?? "",
          overallConditionRating: r.overallConditionRating ?? "",
          corrosionCondition: r.corrosionCondition ?? "",
          damageAssessment: r.damageAssessment ?? "",
          previousInspectionRef: r.previousInspectionRef ?? "",
          currentInspectionFindings: r.currentInspectionFindings ?? "",
          riskPriorityLevel: r.riskPriorityLevel ?? "",
          recommendations: r.recommendations ?? "",
          nextInspectionRecommendation: r.nextInspectionRecommendation ?? "",
        });
        setReportStatus(r.status);
        // Load drawing attachments from the linked drawings on the report
        if (r.drawingLinks && Array.isArray(r.drawingLinks)) {
          setDrawings(r.drawingLinks.map((l: any) => {
            const drawing = l.drawing ?? {};
            const rev = drawing.revisions?.[0] ?? {};
            const isImage = [".png", ".jpg", ".jpeg", ".webp"].includes((rev.fileExtension || "").toLowerCase());
            return {
              id: drawing.id,
              linkId: l.id,
              title: drawing.title ?? rev.fileName ?? "Drawing",
              drawingNumber: drawing.drawingNumber ?? "",
              drawingType: drawing.drawingType ?? "Other",
              fileName: rev.fileName ?? "",
              fileExtension: rev.fileExtension ?? "",
              mimeType: rev.mimeType ?? "",
              fileSize: rev.fileSize,
              // Saved caption ("" = the automatic "Drawing N" default applies)
              caption: l.caption ?? "",
              // For image attachments, build a same-origin preview URL via
              // the drawings preview endpoint. PDFs are not previewable
              // inline; the UI shows a file icon instead.
              previewUrl: isImage && drawing.id
                ? `/api/drawings/${drawing.id}/preview`
                : undefined,
              uploadStatus: "uploaded" as const,
            };
          }));
        } else {
          setDrawings([]);
        }
        // Parse custom columns from the report's JSON field (thickness reports)
        try {
          const cc = JSON.parse(r.customColumns ?? "[]");
          if (Array.isArray(cc)) setCustomColumns(cc);
        } catch { setCustomColumns([]); }
        // Parse thickness-tables config (multi-table Thickness Pipeline).
        // Falls back to a single default table when missing/invalid.
        setThicknessTables(parseThicknessTablesConfig(r.thicknessTablesConfig));
        // Parse DPT custom columns (DPT reports)
        try {
          const dcc = JSON.parse(r.dptCustomColumns ?? "[]");
          if (Array.isArray(dcc)) setDptCustomColumns(dcc);
        } catch { setDptCustomColumns([]); }
        // Parse MPT custom columns (MPT reports)
        try {
          const mcc = JSON.parse(r.mptCustomColumns ?? "[]");
          if (Array.isArray(mcc)) setMptCustomColumns(mcc);
        } catch { setMptCustomColumns([]); }
        // Load photos for this report — exclude PRIMARY-category photos
        // (those are shown in the Primary Inspection Photo section, not here)
        if (r.reportPhotos) {
          setPhotos(r.reportPhotos
            .filter((p: any) => p.category !== "PRIMARY")
            .map((p: any) => ({
              id: p.id,
              fileName: p.fileName,
              filePath: p.filePath,
              caption: p.caption ?? "",
              fileSize: p.fileSize,
              mimeType: p.mimeType,
            })));
          // Combined NDT report: partition the same rows into the four
          // per-method pools (UT / WELD_SCAN / MPT / DPT). Unclassified
          // legacy photos land in the last section so nothing disappears.
          if (r.reportType === "VESSEL_COMBINED") {
            const pools: Record<string, PhotoItem[]> = { UT: [], WELD_SCAN: [], MPT: [], DPT: [] };
            for (const p of r.reportPhotos as any[]) {
              if (p.category === "PRIMARY") continue;
              const item: PhotoItem = {
                id: p.id,
                fileName: p.fileName,
                filePath: p.filePath,
                caption: p.caption ?? "",
                fileSize: p.fileSize,
                mimeType: p.mimeType,
              };
              (p.category && p.category in pools ? pools[p.category] : pools.DPT).push(item);
            }
            setMethodPhotos(pools);
          }
          // RLE: partition into the FIVE per-method pools (the four Vessel
          // categories plus the Hardness Testing section's own HARDNESS
          // pool). Unclassified legacy photos land in the DPT pool so
          // nothing disappears.
          if (r.reportType === "RLE") {
            const pools: Record<string, PhotoItem[]> = { UT: [], WELD_SCAN: [], MPT: [], DPT: [], HARDNESS: [], SITE_EXT: [], SITE_INT: [] };
            for (const p of r.reportPhotos as any[]) {
              if (p.category === "PRIMARY") continue;
              const item: PhotoItem = {
                id: p.id,
                fileName: p.fileName,
                filePath: p.filePath,
                caption: p.caption ?? "",
                fileSize: p.fileSize,
                mimeType: p.mimeType,
              };
              (p.category && p.category in pools ? pools[p.category] : pools.DPT).push(item);
            }
            setMethodPhotos(pools);
          }
        } else {
          // Also try loading via the photos API
          apiFetch<{ items: any[] }>(`/api/pipeline-inspections/${editingPipelineReportId}/photos`)
            .then((pr) => {
              setPhotos(pr.items.map((p) => ({
                id: p.id,
                fileName: p.fileName,
                filePath: p.filePath,
                caption: p.caption ?? "",
                fileSize: p.fileSize,
                mimeType: p.mimeType,
              })));
            })
            .catch(() => {});
        }
        setRows(
          r.measurements.map((m: any) => ({
            id: m.id,
            pointNo: m.pointNo,
            sortOrder: m.sortOrder,
            tableGroup: m.tableGroup ?? "default",
            pipeSizeInch: m.pipeSizeInch,
            pipeSchedule: m.pipeSchedule,
            nominalThicknessMm: m.nominalThicknessMm,
            standardId: m.standardId,
            componentTypeCode: m.componentTypeCode,
            componentTypeId: m.componentTypeId,
            northMm: m.northMm?.toString() ?? "",
            northStatus: m.northStatus,
            eastMm: m.eastMm?.toString() ?? "",
            eastStatus: m.eastStatus,
            southMm: m.southMm?.toString() ?? "",
            southStatus: m.southStatus,
            westMm: m.westMm?.toString() ?? "",
            westStatus: m.westStatus,
            observedMinimumMm: m.observedMinimumMm,
            findingsComments: m.findingsComments ?? "",
            customColumnValues: m.customColumnValues ?? "{}",
          })),
        );
        // Load visual inspection observations (only present for PIPELINE_VISUAL reports)
        if (Array.isArray(r.visualObservations)) {
          setVisualObservations(r.visualObservations.map((o: any) => ({
            id: o.id,
            pointNo: o.pointNo,
            sortOrder: o.sortOrder,
            location: o.location ?? "",
            pipelineCondition: o.pipelineCondition ?? "",
            externalSurfaceCondition: o.externalSurfaceCondition ?? "",
            coatingPaintCondition: o.coatingPaintCondition ?? "",
            corrosionObserved: o.corrosionObserved ?? "",
            leakageObserved: o.leakageObserved ?? "",
            damageOrDeformation: o.damageOrDeformation ?? "",
            supportsHangersCondition: o.supportsHangersCondition ?? "",
            weldJointCondition: o.weldJointCondition ?? "",
            insulationCondition: o.insulationCondition ?? "",
            findings: o.findings ?? "",
            recommendations: o.recommendations ?? "",
            inspectorComments: o.inspectorComments ?? "",
          })));
        } else {
          setVisualObservations([]);
        }
        // Load DPT observations (only present for PIPELINE_DPT reports)
        if (Array.isArray(r.dptObservations)) {
          setDptObservations(r.dptObservations.map((o: any) => ({
            id: o.id,
            serialNo: o.serialNo,
            sortOrder: o.sortOrder,
            description: o.description ?? "",
            weldType: o.weldType ?? "",
            customWeldType: o.customWeldType ?? "",
            weldDimension: o.weldDimension ?? "",
            // Legacy rows may carry text ("5mm", "Five joints") from before
            // the field became numeric-only — sanitize on load so the form
            // never shows words in a joints field. Saved reports keep their
            // other values untouched.
            noOfJoints: sanitizeNumericInput(String(o.noOfJoints ?? "")),
            indicationType: o.indicationType ?? "",
            indicationSize: o.indicationSize ?? "",
            result: o.result === "Reject" ? "Reject" : "Accept",
            remarks: o.remarks ?? "",
            // Legacy rows have no redesigned Observation & Result value —
            // fall back to the legacy remarks so nothing disappears.
            observationResult: o.observationResult ?? o.remarks ?? "",
            resultStatus: isResultStatus(o.resultStatus) ? o.resultStatus : "",
            resultCustom: o.resultCustom ?? "",
            customColumnValues: o.customColumnValues ?? "{}",
          })));
        } else {
          setDptObservations([]);
        }
        // Load Vessel MPT testing-details rows from the vmptRows JSON column
        setVmptRows(parseVmptRows(r.vmptRows));
        // Load Vessel Weld Scan testing-details rows from the vwsDetailRows
        // JSON column (VESSEL_WELD_SCAN reports only).
        setVwsRows(parseVwsRows(r.vwsDetailRows));
        // Load Vessel UT Thickness Measurement readings rows (VESSEL_UTM
        // reports). Rows are converted to the report's orientation shape:
        // HORIZONTAL → clock-position rows (12 / 3 / 6 / 9), VERTICAL →
        // direction rows (East / West / North / South). All legacy row
        // shapes (fixed Spot 1–4 rows, dish rows, nozzle rows) convert
        // transparently, so a report always reopens with exactly the
        // readings it was saved with.
        setVutmShellRows(
          vutmRowsFromReport(
            r.vutmShellRows,
            r.vutmDishRows,
            r.vutmNozzleRows,
            (r.vesselOrientation as VutmOrientation | null) ?? null,
          ),
        );
        // RLE: load the Hardness Testing section from its JSON blob. A
        // missing / malformed blob falls back to the blank shape (one
        // empty joint group) — the section never breaks the form load.
        {
          let parsed: {
            instrument: { makeModel: string; slNo: string; type: string; typeCustom: string };
            summary: { moc: string; acceptanceCriteria: string; acceptanceValue: string; unit: string; unitCustom: string };
            resultGroups: HardnessResultGroup[];
          } | null = null;
          try {
            if (typeof r.rleHardnessData === "string" && r.rleHardnessData.trim() !== "") {
              const raw = JSON.parse(r.rleHardnessData) as Partial<{
                instrument: { makeModel: string; slNo: string; type: string; typeCustom: string };
                summary: { moc: string; acceptanceCriteria: string; acceptanceValue: string; unit: string; unitCustom: string };
                resultGroups: HardnessResultGroup[];
              }>;
              if (raw && (raw.instrument || raw.summary || Array.isArray(raw.resultGroups))) {
                parsed = {
                  instrument: {
                    makeModel: raw.instrument?.makeModel ?? "",
                    slNo: raw.instrument?.slNo ?? "",
                    type: raw.instrument?.type ?? "",
                    typeCustom: raw.instrument?.typeCustom ?? "",
                  },
                  summary: {
                    moc: raw.summary?.moc ?? "",
                    acceptanceCriteria: raw.summary?.acceptanceCriteria ?? "",
                    acceptanceValue: raw.summary?.acceptanceValue ?? "",
                    unit: raw.summary?.unit ?? "",
                    unitCustom: raw.summary?.unitCustom ?? "",
                  },
                  resultGroups: Array.isArray(raw.resultGroups) && raw.resultGroups.length > 0
                    ? raw.resultGroups.map((g) => ({
                        id: g.id ?? newHardnessRowId(),
                        slNo: g.slNo ?? "",
                        description: g.description ?? "",
                        jointNo: g.jointNo ?? "",
                        result: g.result ?? "",
                        readings: Array.isArray(g.readings) && g.readings.length > 0
                          ? g.readings.map((rw) => ({
                              id: rw.id ?? newHardnessRowId(),
                              values: {
                                pm1: rw.values?.pm1 ?? "",
                                haz1: rw.values?.haz1 ?? "",
                                weld: rw.values?.weld ?? "",
                                haz2: rw.values?.haz2 ?? "",
                                pm2: rw.values?.pm2 ?? "",
                              },
                              result: rw.result ?? "",
                            }))
                          : [blankReadingRow()],
                      }))
                    : [blankResultGroup()],
                };
              }
            }
          } catch {
            parsed = null; // malformed JSON → blank section, never a crash
          }
          if (parsed) setRleHardness(parsed);
        }
        // RLE: load the Site Observation section's Internal Inspection
        // Description from its JSON blob (same pattern as rleHardnessData).
        // Missing / malformed blob → the textarea stays empty.
        if (typeof r.rleSiteObservation === "string" && r.rleSiteObservation.trim() !== "") {
          try {
            const raw = JSON.parse(r.rleSiteObservation) as {
              internalDescription?: string;
              resultConclusion?: string;
              observationSummary?: string;
              frontCaption1?: string;
              frontCaption2?: string;
              referenceStandard?: string;
              scopeOfInspection?: string;
            };
            setRleSiteObs({
              internalDescription: String(raw.internalDescription ?? ""),
              resultConclusion: String(raw.resultConclusion ?? ""),
              observationSummary: String(raw.observationSummary ?? ""),
              frontCaption1: String(raw.frontCaption1 ?? ""),
              frontCaption2: String(raw.frontCaption2 ?? ""),
              referenceStandard: String(raw.referenceStandard ?? ""),
              scopeOfInspection: String(raw.scopeOfInspection ?? ""),
            });
          } catch { /* malformed JSON → blank fields, never a crash */ }
        }
        // RLA section 4.1 — Shell calculation state (same blob pattern).
        const shellState = normalizeRlaShellCalc(r.rlaShellCalc);
        setRlaShellCalc(shellState);
        // Autosave baseline: whatever the server returned is "already
        // saved" — opening the report must never rewrite the stored blob,
        // and the empty initial state must never be saved before this
        // load completes.
        shellSavedJsonRef.current = JSON.stringify(shellState);
        shellLoadedRef.current = true;
        // RLA section 4.2 — Dish End calculation state (same blob pattern;
        // the autosave baseline prevents the empty state overwriting data).
        const dishState = normalizeRlaDishCalc(r.rlaDishCalc);
        setRlaDishCalc(dishState);
        dishSavedJsonRef.current = JSON.stringify(dishState);
        dishLoadedRef.current = true;
        // Tank (Storage Tank) testing-details / readings rows — parsed
        // from the tank JSON columns (TANK_* reports only).
        setTdptRows(parseTankDetailRows(r.tdptObservationRows));
        setTmptRows(parseTankDetailRows(r.tmptRows));
        setTwsRows(parseTankWeldScanRows(r.twsDetailRows));
        setTutmRows(parseTankUtmRows(r.tutmPlateRows));
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [editingPipelineReportId]);

  // ---------- DERIVED DATA ----------
  const plantsForClient = clients.find((c) => c.id === header.clientId)?.plants ?? [];

  // Sizes and schedules available from the standards reference table.
  // Used to populate the dropdowns for the first two fixed columns.
  // Sizes keep the chart's fractional NPS format and follow the chart's
  // size order (fraction-aware, e.g. 3/4 before 1).
  const sizes = Array.from(new Set(standards.map((s) => s.nominalSizeInch)))
    .sort((a, b) => (pipeSizeValue(a) ?? 0) - (pipeSizeValue(b) ?? 0));
  const schedulesForSize = Array.from(
    new Set(
      standards
        .filter((s) => s.nominalSizeInch === (header.applicableStandard ? "" : ""))
        .map((s) => s.schedule),
    ),
  ).sort();

  // Schedules for a row's size — always in the reference chart's column
  // order (10, 20, 30, STD, 40, 60, XS, 80, 100, 120, 140, 160, XXS),
  // restricted to the combinations the chart actually lists.
  function schedulesForRow(sizeInch: string): string[] {
    const available = new Set(
      standards
        .filter((s) => s.nominalSizeInch === sizeInch)
        .map((s) => s.schedule),
    );
    const ordered: string[] = PIPE_CHART_SCHEDULES.filter((s) => available.has(s));
    // any stored schedule outside the chart keeps its place at the end
    for (const s of available) if (!PIPE_CHART_SCHEDULES.includes(s as (typeof PIPE_CHART_SCHEDULES)[number])) ordered.push(s);
    return ordered;
  }

  // ---------- HEADER FIELD UPDATES ----------
  function updateHeader<K extends keyof ReportHeader>(k: K, v: ReportHeader[K]) {
    setHeader((h) => ({ ...h, [k]: v }));
  }

  function onClientChange(clientId: string) {
    const c = clients.find((cl) => cl.id === clientId);
    setHeader((h) => ({
      ...h,
      clientId,
      plantId: c?.plants[0]?.id ?? "",
    }));
  }

  // ---------- ROW OPERATIONS ----------

  /**
   * Append a new measurement row.
   *
   * @param tableGroupId  Which thickness table the row belongs to.
   *                      Defaults to "default" (the always-present primary
   *                      table). The id must match an entry in
   *                      `thicknessTables` state.
   *
   * Multi-table behaviour:
   *   - `pointNo` is computed per-table-group (P-1, P-2, …) so each table
   *     has its own numbering.
   *   - `sortOrder` is the row's index WITHIN its tableGroup, not the
   *     global row index. This keeps ordering local to each table.
   */
  function addRow(tableGroupId: string = DEFAULT_TABLE_ID) {
    setRows((r) => {
      const groupRows = r.filter((row) => row.tableGroup === tableGroupId);
      const nextNo = groupRows.length + 1;
      return [
        ...r,
        {
          pointNo: `P-${nextNo}`,
          sortOrder: groupRows.length,
          tableGroup: tableGroupId,
          pipeSizeInch: "2",
          pipeSchedule: "SCH 40",
          nominalThicknessMm: lookupNominal("2", "SCH 40"),
          standardId: lookupStandardId("2", "SCH 40"),
          componentTypeCode: "PIPE",
          componentTypeId: componentTypes.find((c) => c.code === "PIPE")?.id ?? null,
          northMm: "", northStatus: "NotMeasured",
          eastMm: "", eastStatus: "NotMeasured",
          southMm: "", southStatus: "NotMeasured",
          westMm: "", westStatus: "NotMeasured",
          observedMinimumMm: null,
          findingsComments: "",
          customColumnValues: "{}",
          _isNew: true,
        },
      ];
    });
  }

  function lookupNominal(sizeInch: string, schedule: string): number | null {
    const match = standards.find(
      (s) =>
        s.nominalSizeInch === sizeInch &&
        s.schedule === schedule &&
        (header.applicableStandard && DIMENSION_STANDARDS.includes(header.applicableStandard) ? s.standard === header.applicableStandard : true) &&
        (header.standardEdition ? s.edition === header.standardEdition : true),
    ) ?? standards.find((s) => s.nominalSizeInch === sizeInch && s.schedule === schedule);
    return match?.wallThicknessMm ?? null;
  }

  function lookupStandardId(sizeInch: string, schedule: string): string | null {
    const match = standards.find(
      (s) =>
        s.nominalSizeInch === sizeInch &&
        s.schedule === schedule &&
        (header.applicableStandard && DIMENSION_STANDARDS.includes(header.applicableStandard) ? s.standard === header.applicableStandard : true) &&
        (header.standardEdition ? s.edition === header.standardEdition : true),
    ) ?? standards.find((s) => s.nominalSizeInch === sizeInch && s.schedule === schedule);
    return match?.id ?? null;
  }

  function updateRow(idx: number, patch: Partial<MeasurementRow>) {
    setRows((rs) => {
      const next = [...rs];
      const cur = { ...next[idx], ...patch };

      // If pipeSizeInch or pipeSchedule changed, recompute nominal thickness
      if (patch.pipeSizeInch !== undefined || patch.pipeSchedule !== undefined) {
        cur.nominalThicknessMm = lookupNominal(cur.pipeSizeInch, cur.pipeSchedule);
        cur.standardId = lookupStandardId(cur.pipeSizeInch, cur.pipeSchedule);
      }

      // Recompute observed minimum (excluding NotMeasured, NotApplicable, and missing)
      const meas: number[] = [];
      if (cur.northStatus === "Measured" && cur.northMm) {
        const v = parseFloat(cur.northMm); if (!Number.isNaN(v)) meas.push(v);
      }
      if (cur.eastStatus === "Measured" && cur.eastMm) {
        const v = parseFloat(cur.eastMm); if (!Number.isNaN(v)) meas.push(v);
      }
      if (cur.southStatus === "Measured" && cur.southMm) {
        const v = parseFloat(cur.southMm); if (!Number.isNaN(v)) meas.push(v);
      }
      if (cur.westStatus === "Measured" && cur.westMm) {
        const v = parseFloat(cur.westMm); if (!Number.isNaN(v)) meas.push(v);
      }
      cur.observedMinimumMm = meas.length > 0 ? Math.min(...meas) : null;

      next[idx] = cur;
      return next;
    });
  }

  /**
   * Remove a row from local state and re-number sortOrder for the
   * remaining rows IN THE SAME TABLE GROUP. Rows in other groups are
   * untouched (their sortOrder is independent).
   */
  function deleteRow(idx: number) {
    setRows((rs) => {
      if (idx < 0 || idx >= rs.length) return rs;
      const removed = rs[idx];
      const group = removed.tableGroup;
      // Filter out the deleted row, then re-number sortOrder for rows
      // in the same group, leaving other groups' sortOrder unchanged.
      const filtered = rs.filter((_, i) => i !== idx);
      let groupIdx = 0;
      return filtered.map((r) =>
        r.tableGroup === group ? { ...r, sortOrder: groupIdx++ } : r,
      );
    });
  }

  /**
   * Swap two adjacent rows WITHIN THE SAME TABLE GROUP. The `idx`
   * argument is the global row index (position in the flat `rows`
   * array). If the row at `idx + dir` is in a different group, the
   * move is a no-op (cannot move rows across tables).
   */
  function moveRow(idx: number, dir: -1 | 1) {
    setRows((rs) => {
      const target = idx + dir;
      if (target < 0 || target >= rs.length) return rs;
      if (rs[idx].tableGroup !== rs[target].tableGroup) return rs;
      const next = [...rs];
      const tmp = next[idx];
      next[idx] = next[target];
      next[target] = tmp;
      // Re-number sortOrder within the affected group only.
      const group = next[idx].tableGroup;
      let groupIdx = 0;
      return next.map((r) =>
        r.tableGroup === group ? { ...r, sortOrder: groupIdx++ } : r,
      );
    });
  }

  // ---------- SAVE ----------
  async function saveHeader(saveOverrides?: Record<string, unknown>) {
    setError(null);
    // The report number is typed manually (automatic numbering removed
    // 2026-12-16) — the per-client unique constraint + duplicate check
    // guard against collisions. Existing numbers are never overwritten.
    if (!header.reportNumber.trim()) {
      setError("Report number is required — please enter a report number");
      return;
    }
    if (!header.clientId || !header.plantId) {
      setError("Client and Plant are required");
      return;
    }
    // Save-time numeric validation (Tank / Vessel reports): the numeric
    // inputs only accept digits and decimals while typing, so this check
    // can only flag LEGACY saved text (e.g. "32 °C" stored with its unit
    // from an older version). It warns but does not block the save —
    // existing report data and workflows are preserved, and values keep
    // displaying correctly (formatWithUnit leaves non-numeric text as-is).
    if (IS_VESSEL_REPORT || IS_TANK_REPORT) {
      const isNum = (v: string) => v.trim() === "" || isBareNumber(v);
      const bad: string[] = [];
      const check = (label: string, v: string | undefined, allowNil = false) => {
        const s = String(v ?? "").trim();
        if (s === "" || isNum(s)) return;
        if (allowNil && /^nil$/i.test(s)) return;
        bad.push(`${label} ("${s}")`);
      };
      if (header.reportType === "VESSEL_DPT" || header.reportType === "PIPELINE_DPT" || header.reportType === "VESSEL_COMBINED" || header.reportType === "RLE") {
        check("Surface Temperature", header.dptSurfaceTemperature);
        check("Drying Time After Pre-cleaning", header.dptDryingTimeAfterPreCleaning);
        check("Penetrating Time", header.dptPenetratingTime);
        check("Development Time", header.dptDevelopmentTime);
        check("Interpretation Time", header.dptInterpretationTime);
        dptObservations.forEach((r, i) => check(`Photograph/observation row ${i + 1} — Size of Indication`, r.indicationSize, true));
      }
      if (header.reportType === "TANK_DPT") {
        check("Surface Temperature", header.tdptSurfaceTemperature);
        check("Drying Time After Pre-cleaning", header.tdptDryingTimeAfterPreCleaning);
        check("Penetrating Time", header.tdptPenetratingTime);
        check("Development Time", header.tdptDevelopmentTime);
        check("Interpretation Time", header.tdptInterpretationTime);
        tdptRows.forEach((r, i) => check(`Observation row ${i + 1} — Size of Indication`, r.indicationSize, true));
      }
      if (header.reportType === "VESSEL_MPT" || header.reportType === "VESSEL_COMBINED" || header.reportType === "RLE") {
        check("Surface Temperature", header.mptSurfaceTemperature);
        check("AC Yoke Pole Spacing", header.mptAcYokePoleSpacing);
        check("Development Time", header.mptDevelopmentTime);
        check("Interpretation Time", header.mptInterpretationTime);
        vmptRows.forEach((r, i) => check(`Testing-details row ${i + 1} — Size of Indication`, r.indicationSize, true));
      }
      if (header.reportType === "TANK_MPT") {
        check("Surface Temperature", header.tmptSurfaceTemperature);
        check("AC Yoke Pole Spacing", header.tmptAcYokePoleSpacing);
        check("Development Time", header.tmptDevelopmentTime);
        check("Interpretation Time", header.tmptInterpretationTime);
        tmptRows.forEach((r, i) => check(`Testing-details row ${i + 1} — Size of Indication`, r.indicationSize, true));
      }
      if (header.reportType === "VESSEL_WELD_SCAN" || header.reportType === "VESSEL_COMBINED" || header.reportType === "RLE") check("Surface Temperature", header.vwsSurfaceTemperature);
      if (header.reportType === "TANK_WELD_SCAN") check("Surface Temperature", header.twsSurfaceTemperature);
      if (bad.length > 0) {
        toast.warning(`Numeric fields contain text (kept as entered): ${bad.join(", ")}`);
      }
    }
    setSaving(true);
    try {
      // Build the payload. For PIPELINE_CONDITION reports, parse the
      // pipelineAgeYears text input into a number (or null if empty /
      // non-numeric). The PUT/POST endpoints expect a number for this
      // field; the rest of the condition fields are strings.
      const payload: Record<string, unknown> = { ...header, ...(saveOverrides ?? {}) };
      if (header.reportType === "VESSEL_COMBINED") {
        // Combined NDT report — the UNION of the four Vessel payloads: the
        // report row carries all four methods' columns at once. Every JSON
        // rows column and consumable sync matches the standalone Vessel
        // branches below exactly.
        payload.dptCustomColumns = header.dptCustomColumns;
        payload.dptSolventCleaner = [header.dptSolventMake, header.dptSolventProduct].filter(Boolean).join(" / ") || header.dptSolventCleaner || "";
        payload.dptPenetrant = [header.dptPenetrantMake, header.dptPenetrantProduct].filter(Boolean).join(" / ") || header.dptPenetrant || "";
        payload.dptDeveloper = [header.dptDeveloperMake, header.dptDeveloperProduct].filter(Boolean).join(" / ") || header.dptDeveloper || "";
        payload.vmptRows = JSON.stringify(vmptRows);
        payload.vwsDetailRows = JSON.stringify(vwsRows);
        payload.vutmShellRows = JSON.stringify(vutmShellRows);
        payload.vutmDishRows = "[]";
        payload.vutmNozzleRows = "[]";
      } else if (header.reportType === "RLE") {
        // RLE (Remaining Life Evaluation) — the SAME union of the four
        // Vessel payloads (its sections 1-4 reuse the Vessel implementations
        // and their storage columns verbatim) plus the Hardness Testing
        // section's JSON blob (rleHardnessData).
        payload.dptCustomColumns = header.dptCustomColumns;
        payload.dptSolventCleaner = [header.dptSolventMake, header.dptSolventProduct].filter(Boolean).join(" / ") || header.dptSolventCleaner || "";
        payload.dptPenetrant = [header.dptPenetrantMake, header.dptPenetrantProduct].filter(Boolean).join(" / ") || header.dptPenetrant || "";
        payload.dptDeveloper = [header.dptDeveloperMake, header.dptDeveloperProduct].filter(Boolean).join(" / ") || header.dptDeveloper || "";
        payload.vmptRows = JSON.stringify(vmptRows);
        payload.vwsDetailRows = JSON.stringify(vwsRows);
        payload.vutmShellRows = JSON.stringify(vutmShellRows);
        payload.vutmDishRows = "[]";
        payload.vutmNozzleRows = "[]";
        payload.rleHardnessData = JSON.stringify(rleHardness);
        // RLE Site Observation: persist the Internal Inspection Description
        // with the same save pass as the other RLE section payloads.
        payload.rleSiteObservation = JSON.stringify(rleSiteObs);
        // RLA section 4.1 — Shell: persist the Design Data, the corrosion
        // inspection history, the selected rate and the recommendation
        // (calculated results are recomputed from these on every render).
        payload.rlaShellCalc = JSON.stringify(rlaShellCalc);
        // RLA section 4.2 — Dish End: persist the head type, geometry,
        // Design Data, corrosion history and recommendation (calculated
        // results are recomputed from these on every render).
        payload.rlaDishCalc = JSON.stringify(rlaDishCalc);
      } else if (header.reportType === "PIPELINE_CONDITION") {
        const ageNum = parseFloat(header.pipelineAgeYears);
        payload.pipelineAgeYears = !Number.isNaN(ageNum) && ageNum >= 0 ? ageNum : null;
      } else if (
        header.reportType === "PIPELINE_DPT" ||
        header.reportType === "VESSEL_DPT"
      ) {
        // DPT custom columns are saved as JSON string. VESSEL_DPT shares
        // the same dye-penetrant procedure fields + observation storage
        // as the piping DPT report, plus its own consumable detail fields
        // (vdpt*) which pass through verbatim from the header spread.
        payload.dptCustomColumns = header.dptCustomColumns;
        // Piping consumables (DPT redesign): keep the legacy combined
        // strings in sync with the split Type / Make + Product /
        // Description entries ("Make / Product"). If both split cells are
        // empty the legacy value is preserved untouched.
        payload.dptSolventCleaner = [header.dptSolventMake, header.dptSolventProduct].filter(Boolean).join(" / ") || header.dptSolventCleaner || "";
        payload.dptPenetrant = [header.dptPenetrantMake, header.dptPenetrantProduct].filter(Boolean).join(" / ") || header.dptPenetrant || "";
        payload.dptDeveloper = [header.dptDeveloperMake, header.dptDeveloperProduct].filter(Boolean).join(" / ") || header.dptDeveloper || "";
        // Dye Penetrant Procedure fields are passed through verbatim —
        // they're all editable/typeable text fields.
      } else if (header.reportType === "VESSEL_MPT") {
        // Vessel MPT: the testing-details rows are stored as the vmptRows
        // JSON column (the local vmptRows state is the source of truth).
        // The consumable fields (vmpt*) and the MPT parameters (mpt*)
        // pass through verbatim from the header spread.
        payload.vmptRows = JSON.stringify(vmptRows);
      } else if (header.reportType === "VESSEL_WELD_SCAN") {
        // Vessel Weld Scan: the testing-details rows are stored as the
        // vwsDetailRows JSON column (the local vwsRows state is the source
        // of truth). The Weld Scan Testing Parameters (vws* fields incl.
        // the fixed 4-probe vwsProbeDetails grid) pass through verbatim
        // from the header spread.
        payload.vwsDetailRows = JSON.stringify(vwsRows);
      } else if (header.reportType === "VESSEL_UTM") {
        // Vessel UT Thickness Measurement: the unified clock-position
        // readings rows are stored as the vutmShellRows JSON column (the
        // local row state is the source of truth). The legacy
        // vutmDishRows / vutmNozzleRows columns are cleared — their data
        // was migrated into the unified rows when the report was loaded.
        // The UT Thickness Measurement Parameters (vutm* fields incl. the
        // repeatable vutmLwProbeRows grid) pass through verbatim from the
        // header spread. The API recomputes Minimum Measured Thickness
        // from the readings server-side.
        payload.vutmShellRows = JSON.stringify(vutmShellRows);
        payload.vutmDishRows = "[]";
        payload.vutmNozzleRows = "[]";
      } else if (header.reportType === "TANK_DPT") {
        // Tank DPT: the testing-details rows are stored as the
        // tdptObservationRows JSON column (the local tdptRows state is
        // the source of truth). The DPT parameters and consumable fields
        // (tdpt*) pass through verbatim from the header spread.
        payload.tdptObservationRows = JSON.stringify(tdptRows);
      } else if (header.reportType === "TANK_MPT") {
        // Tank MPT: the testing-details rows are stored as the tmptRows
        // JSON column (the local tmptRows state is the source of truth).
        // The consumable fields (tmpt*) and the MPT parameters (tmpt*)
        // pass through verbatim from the header spread.
        payload.tmptRows = JSON.stringify(tmptRows);
      } else if (header.reportType === "TANK_WELD_SCAN") {
        // Tank Weld Scan: the testing-details rows are stored as the
        // twsDetailRows JSON column (the local twsRows state is the
        // source of truth). The Weld Scan Testing Parameters (tws*
        // fields incl. the fixed 4-probe twsProbeDetails grid) pass
        // through verbatim from the header spread.
        payload.twsDetailRows = JSON.stringify(twsRows);
      } else if (header.reportType === "TANK_UTM") {
        // Tank UT Thickness Measurement: the course/plate clock-position
        // readings rows are stored as the tutmPlateRows JSON column (the
        // local tutmRows state is the source of truth). The UT Thickness
        // Measurement Parameters (tutm* fields incl. the repeatable
        // tutmLwProbeRows grid) pass through verbatim from the header
        // spread. The API recomputes Minimum Measured Thickness from the
        // readings server-side. The componentIdCustom flag is UI-only and
        // is stripped here — stored rows carry data fields only.
        payload.tutmPlateRows = JSON.stringify(tutmRows.map(({ componentIdCustom: _c, ...row }) => row));
      } else {
        payload.pipelineAgeYears = null;
      }

      // Always persist the thickness-tables config so newly added tables
      // survive across sessions. For non-thickness report types this is
      // a no-op (the field is only read by the thickness UI).
      payload.thicknessTablesConfig = serializeThicknessTablesConfig(thicknessTables);

      if (isEdit && editingPipelineReportId) {
        await apiFetch(`/api/pipeline-inspections/${editingPipelineReportId}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        toast.success("Header saved");
      } else {
        const created = await apiFetch<{ id: string; reportNumber: string }>(
          "/api/pipeline-inspections",
          { method: "POST", body: JSON.stringify(payload) },
        );
        toast.success(`Created ${created.reportNumber}`);
        refresh();
        // Show the entered number in the field.
        updateHeader("reportNumber", created.reportNumber);
        // Set the editing ID WITHOUT navigating away — keeps the user
        // on the form so they can continue with Step 2.
        setEditingPipelineReportId(created.id);
      }
    } catch (e) {
      const err = e as { message?: string };
      setError(err.message ?? "Save failed");
      toast.error(err.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function saveRow(idx: number) {
    const row = rows[idx];
    if (!row) return;
    if (!editingPipelineReportId) {
      toast.error("Save the report header first");
      return;
    }
    if (!row.pipeSizeInch || !row.pipeSchedule) {
      toast.error("Pipe size and schedule are required");
      return;
    }
    if (row.nominalThicknessMm === null) {
      toast.error(
        `Unsupported combination: ${pipeSizeLabel(row.pipeSizeInch)} ${row.pipeSchedule} not found in standards table. Add it via the Pipe Standards view (admin).`,
      );
      return;
    }
    setSaving(true);
    try {
      if (row._isNew || !row.id) {
        const created = await apiFetch<{ id: string }>(
          `/api/pipeline-inspections/${editingPipelineReportId}/measurements`,
          { method: "POST", body: JSON.stringify(row) },
        );
        setRows((rs) => rs.map((r, i) => i === idx ? { ...r, id: created.id, _isNew: false } : r));
        toast.success(`Saved ${row.pointNo}`);
      } else {
        await apiFetch(
          `/api/pipeline-inspections/${editingPipelineReportId}/measurements/${row.id}`,
          { method: "PUT", body: JSON.stringify(row) },
        );
        toast.success(`Updated ${row.pointNo}`);
      }
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function deleteRowApi(idx: number) {
    const row = rows[idx];
    if (!row) return;
    if (!row.id || row._isNew) {
      deleteRow(idx);
      return;
    }
    if (!editingPipelineReportId) return;
    try {
      await apiFetch(
        `/api/pipeline-inspections/${editingPipelineReportId}/measurements/${row.id}`,
        { method: "DELETE" },
      );
      deleteRow(idx);
      toast.success(`Deleted ${row.pointNo}`);
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Delete failed");
    }
  }

  // ─── MULTI-THICKNESS-TABLE OPERATIONS ───
  // These functions let the user add, save, label-edit, and delete whole
  // Thickness Pipeline tables (each table = a group of MeasurementRow
  // objects sharing the same `tableGroup` id).
  //
  //   addThicknessTable()     — create a new empty table card
  //   renameThicknessTable()  — update a table's label (display heading)
  //   saveThicknessTable()    — persist every row in a table + the config
  //   deleteThicknessTable()  — confirm + remove all rows + config entry
  //
  // The "default" table (id === DEFAULT_TABLE_ID) cannot be deleted
  // through deleteThicknessTable — it is the always-present primary table.

  function addThicknessTable() {
    const next: ThicknessTableConfig = {
      id: generateThicknessTableId(),
      label: defaultThicknessTableLabel(thicknessTables.length + 1),
      sortOrder: thicknessTables.length,
    };
    setThicknessTables((ts) => [...ts, next]);
    toast.success(`Added ${next.label}`);
  }

  function renameThicknessTable(tableId: string, newLabel: string) {
    const trimmed = newLabel.trim();
    if (!trimmed) return;
    setThicknessTables((ts) =>
      ts.map((t) => (t.id === tableId ? { ...t, label: trimmed } : t)),
    );
  }

  /**
   * Persist the thickness-tables config (the list of {id,label,sortOrder})
   * to the report header. This does NOT touch any rows — rows are saved
   * individually via saveRow or in batch via saveThicknessTable.
   *
   * Returns true on success so callers can chain UX feedback.
   */
  async function persistThicknessTablesConfig(): Promise<boolean> {
    if (!editingPipelineReportId) {
      toast.error("Save the report header first");
      return false;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/pipeline-inspections/${editingPipelineReportId}`, {
        method: "PUT",
        body: JSON.stringify({
          thicknessTablesConfig: serializeThicknessTablesConfig(thicknessTables),
        }),
      });
      return true;
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Failed to save table config");
      return false;
    } finally {
      setSaving(false);
    }
  }

  /**
   * Save every row in a given thickness table. Rows that are still
   * unsaved (no id / _isNew) are POSTed; existing rows are PUT. Rows
   * already saved but unchanged are still re-PUT (idempotent — server
   * recomputes derived fields).
   *
   * Also persists the table-config so labels survive.
   */
  async function saveThicknessTable(tableId: string) {
    if (!editingPipelineReportId) {
      toast.error("Save the report header first");
      return;
    }
    const tableRows = rows
      .map((r, i) => ({ row: r, idx: i }))
      .filter((x) => x.row.tableGroup === tableId);

    if (tableRows.length === 0) {
      // No rows yet — just persist the config so the table exists.
      const ok = await persistThicknessTablesConfig();
      if (ok) toast.success("Table saved (no rows yet)");
      return;
    }

    // Validate every row first — refuse to save if any row has an
    // unsupported pipe size / schedule combination.
    const invalidRow = tableRows.find((x) => x.row.nominalThicknessMm === null);
    if (invalidRow) {
      toast.error(
        `Cannot save table: row ${invalidRow.row.pointNo} has an unsupported ` +
        `pipe size / schedule combination (${pipeSizeLabel(invalidRow.row.pipeSizeInch)} ${invalidRow.row.pipeSchedule}).`,
      );
      return;
    }

    setSaving(true);
    let okCount = 0;
    let failCount = 0;
    try {
      for (const { row, idx } of tableRows) {
        try {
          if (row._isNew || !row.id) {
            const created = await apiFetch<{ id: string }>(
              `/api/pipeline-inspections/${editingPipelineReportId}/measurements`,
              { method: "POST", body: JSON.stringify(row) },
            );
            setRows((rs) => rs.map((r, i) =>
              i === idx ? { ...r, id: created.id, _isNew: false } : r,
            ));
          } else {
            await apiFetch(
              `/api/pipeline-inspections/${editingPipelineReportId}/measurements/${row.id}`,
              { method: "PUT", body: JSON.stringify(row) },
            );
          }
          okCount++;
        } catch {
          failCount++;
        }
      }
      // Persist the table config as well so labels survive.
      await apiFetch(`/api/pipeline-inspections/${editingPipelineReportId}`, {
        method: "PUT",
        body: JSON.stringify({
          thicknessTablesConfig: serializeThicknessTablesConfig(thicknessTables),
        }),
      });
      if (failCount === 0) {
        toast.success(`Saved ${okCount} row(s) in this table`);
      } else {
        toast.error(`Saved ${okCount}, failed ${failCount}. See console.`);
      }
    } finally {
      setSaving(false);
    }
  }

  /**
   * Delete an entire thickness table:
   *   1. Confirm with the user (destructive — also removes all rows).
   *   2. Call the dedicated DELETE endpoint that wipes every row whose
   *      `tableGroup === tableId`.
   *   3. Remove the table from local `rows` state.
   *   4. Remove the table from `thicknessTables` state.
   *   5. Persist the updated config.
   *
   * The primary table (id === DEFAULT_TABLE_ID) cannot be deleted.
   */
  async function deleteThicknessTable(tableId: string) {
    if (tableId === DEFAULT_TABLE_ID) {
      toast.error("The primary Thickness Pipeline Table cannot be deleted.");
      return;
    }
    const table = thicknessTables.find((t) => t.id === tableId);
    if (!table) return;
    const rowCount = rows.filter((r) => r.tableGroup === tableId).length;
    const msg =
      `Delete "${table.label}"?\n\n` +
      `This will permanently remove ${rowCount} measurement row(s) ` +
      `from this table. This action cannot be undone.`;
    if (!window.confirm(msg)) return;

    if (!editingPipelineReportId) {
      // Not persisted yet — just drop local state.
      setRows((rs) => rs.filter((r) => r.tableGroup !== tableId));
      setThicknessTables((ts) => ts.filter((t) => t.id !== tableId));
      toast.success(`Deleted ${table.label}`);
      return;
    }

    setSaving(true);
    try {
      // 1. Delete all rows in this table group via the dedicated endpoint.
      await apiFetch(
        `/api/pipeline-inspections/${editingPipelineReportId}/thickness-tables/${tableId}`,
        { method: "DELETE" },
      );
      // 2. Remove from local state.
      setRows((rs) => rs.filter((r) => r.tableGroup !== tableId));
      const remaining = thicknessTables.filter((t) => t.id !== tableId);
      // Re-number sortOrder for the remaining tables.
      const renumbered = remaining.map((t, i) => ({ ...t, sortOrder: i }));
      setThicknessTables(renumbered);
      // 3. Persist the updated config.
      await apiFetch(`/api/pipeline-inspections/${editingPipelineReportId}`, {
        method: "PUT",
        body: JSON.stringify({
          thicknessTablesConfig: serializeThicknessTablesConfig(renumbered),
        }),
      });
      toast.success(`Deleted ${table.label}`);
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Failed to delete table");
    } finally {
      setSaving(false);
    }
  }

  function previewPdf() {
    if (!editingPipelineReportId) {
      toast.error("Save the report first");
      return;
    }
    openPipelineReport(editingPipelineReportId);
  }

  // ─── STEP NAVIGATION ───
  function validateStep1(): boolean {
    const errs: Record<string, string> = {};
    if (!header.clientId) errs.clientId = "Client is required";
    if (!header.plantId) errs.plantId = "Plant is required";
    return Object.keys(errs).length === 0;
  }

  function validateStep2(): boolean {
    // Step 2 doesn't require rows/fields to be filled in to proceed —
    // the user can add them later. But we warn if there are no rows
    // for thickness or visual reports.
    if (header.reportType === "PIPELINE_THICKNESS") {
      if (rows.length === 0) {
        toast.warning("No measurement rows yet. You can proceed, but you'll need to add at least one before submitting.");
      }
    } else if (header.reportType === "PIPELINE_VISUAL") {
      if (visualObservations.length === 0) {
        toast.warning("No visual observations yet. You can proceed, but you'll need to add at least one before submitting.");
      }
    } else if (
      header.reportType === "PIPELINE_DPT" ||
      header.reportType === "VESSEL_DPT"
    ) {
      if (dptObservations.length === 0) {
        toast.warning("No DPT observations yet. You can proceed, but you'll need to add at least one before submitting.");
      }
    } else if (header.reportType === "VESSEL_MPT") {
      if (vmptRows.length === 0) {
        toast.warning("No Magnetic Particle Testing Details rows yet. You can proceed, but you'll need to add at least one before submitting.");
      }
    } else if (header.reportType === "VESSEL_WELD_SCAN") {
      if (vwsRows.length === 0) {
        toast.warning("No Weld Scan Testing Details rows yet. You can proceed, but you'll need to add at least one before submitting.");
      }
    } else if (header.reportType === "VESSEL_UTM") {
      if (vutmShellRows.length === 0) {
        toast.warning("No UT thickness measurement rows yet. You can proceed, but you'll need to add at least one component reading before submitting.");
      }
    } else if (header.reportType === "VESSEL_COMBINED") {
      // Combined NDT report — the four Vessel sections in order. Each one
      // gets the same "nothing entered yet" warning its standalone Vessel
      // report would show.
      if (vutmShellRows.length === 0) {
        toast.warning("UT section: no UT thickness measurement rows yet. You can proceed, but you'll need to add at least one component reading before submitting.");
      }
      if (vwsRows.length === 0) {
        toast.warning("Weld Scan section: no Weld Scan Testing Details rows yet. You can proceed, but you'll need to add at least one before submitting.");
      }
      if (vmptRows.length === 0) {
        toast.warning("MPT section: no Magnetic Particle Testing Details rows yet. You can proceed, but you'll need to add at least one before submitting.");
      }
      if (dptObservations.length === 0) {
        toast.warning("DPT section: no DPT observations yet. You can proceed, but you'll need to add at least one before submitting.");
      }
    } else if (header.reportType === "TANK_DPT") {
      if (tdptRows.length === 0) {
        toast.warning("No Dye Penetrant Testing Details rows yet. You can proceed, but you'll need to add at least one before submitting.");
      }
    } else if (header.reportType === "TANK_MPT") {
      if (tmptRows.length === 0) {
        toast.warning("No Magnetic Particle Testing Details rows yet. You can proceed, but you'll need to add at least one before submitting.");
      }
    } else if (header.reportType === "TANK_WELD_SCAN") {
      if (twsRows.length === 0) {
        toast.warning("No Weld Scan Testing Details rows yet. You can proceed, but you'll need to add at least one before submitting.");
      }
    } else if (header.reportType === "TANK_UTM") {
      if (tutmRows.length === 0) {
        toast.warning("No UT thickness measurement rows yet. You can proceed, but you'll need to add at least one course/plate reading before submitting.");
      }
    }
    // PIPELINE_CONDITION and PIPELINE_MPT (piping) have no row requirement.
    return true;
  }

  // Report types that include Engineering Drawings as part of Step 1.
  // DPT/MPT/Weld Scan do NOT have drawings.
  const INCLUDES_DRAWINGS: boolean =
    header.reportType === "PIPELINE_THICKNESS" ||
    header.reportType === "PIPELINE_VISUAL" ||
    header.reportType === "PIPELINE_CONDITION" ||
    // Vessel UT and Tank UT carry Engineering Drawings like Piping UT
    // Thickness (same upload UI, one PDF page per drawing).
    header.reportType === "VESSEL_UTM" ||
    header.reportType === "TANK_UTM";

  // Vessel report types — Step 1 uses vessel wording ("Equipment / Vessel
  // Description", "Equipment Identification No.") for these reports. The
  // Combined NDT report composes the four Vessel sections, so it uses the
  // same vessel wording.
  const IS_VESSEL_REPORT: boolean =
    header.reportType === "VESSEL_DPT" ||
    header.reportType === "VESSEL_MPT" ||
    header.reportType === "VESSEL_WELD_SCAN" ||
    header.reportType === "VESSEL_UTM" ||
    header.reportType === "VESSEL_COMBINED";

  // Tank report types — Step 1 uses tank wording ("Equipment / Tank
  // Description", "Equipment Identification No.") for these reports.
  const IS_TANK_REPORT: boolean =
    header.reportType === "TANK_DPT" ||
    header.reportType === "TANK_MPT" ||
    header.reportType === "TANK_WELD_SCAN" ||
    header.reportType === "TANK_UTM";

  // Vessel UT Thickness Measurement (VESSEL_UTM) — the header MOC picker
  // offers exactly three options; "Custom" enables a manual material-name
  // input. UI-only state remembering Custom mode while the typed material
  // name is stored in materialOfConstruction (never persisted separately).
  // The Combined NDT report carries the UT section, so it gets the same
  // MOC picker (the UT readings table keys its chart off the MOC).
  const IS_VESSEL_UTM: boolean =
    header.reportType === "VESSEL_UTM" ||
    header.reportType === "VESSEL_COMBINED" ||
    header.reportType === "RLE";
  // RLE — hardness unit display string (the Custom sentinel resolves to
  // the typed value; same rule as the Hardness Testing module).
  const rleUnitStr = rleHardness.summary.unit === HARDNESS_CUSTOM_SENTINEL
    ? rleHardness.summary.unitCustom.trim()
    : rleHardness.summary.unit;
  const [headerMocCustom, setHeaderMocCustom] = useState(false);

  async function proceedToNext() {
    if (step === 1) {
      if (!validateStep1()) {
        toast.error("Please fill in all required fields before proceeding.");
        return;
      }
      // ALWAYS save the header — for new reports, this creates the
      // report and sets editingPipelineReportId. For existing reports,
      // it updates the header.
      await saveHeader();
      // For Weld Scan and MPT, their own Step 2 content.
      // No report type skips Step 2 anymore.
      setStep(2);
    } else if (step === 2) {
      validateStep2();
      // For PIPELINE_THICKNESS reports, persist the custom columns JSON
      // onto the header before saving. For PIPELINE_DPT, persist the DPT
      // custom columns. For PIPELINE_MPT, persist the MPT custom columns.
      if (header.reportType === "PIPELINE_THICKNESS") {
        setHeader((h) => ({ ...h, customColumns: JSON.stringify(customColumns) }));
      } else if (
        header.reportType === "PIPELINE_DPT" ||
        header.reportType === "VESSEL_DPT"
      ) {
        setHeader((h) => ({ ...h, dptCustomColumns: JSON.stringify(dptCustomColumns) }));
      } else if (header.reportType === "PIPELINE_MPT") {
        setHeader((h) => ({ ...h, mptCustomColumns: JSON.stringify(mptCustomColumns) }));
      }
      await saveHeader();
      setStep(3);
    } else if (step === 3 && IS_RLA) {
      // RLA step 3 (Remanent Life Calculation) → step 4 (Findings & Photos).
      await saveHeader();
      setStep(4);
    }
    // step === 3 (other types) / step === 4 (RLA) is the final step
    // (Findings & Photos) — no "next" beyond it.
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function goPrevious() {
    if (step > 1) {
      // Save current state before going back
      if (header.reportType === "PIPELINE_THICKNESS") {
        setHeader((h) => ({ ...h, customColumns: JSON.stringify(customColumns) }));
      } else if (
        header.reportType === "PIPELINE_DPT" ||
        header.reportType === "VESSEL_DPT"
      ) {
        setHeader((h) => ({ ...h, dptCustomColumns: JSON.stringify(dptCustomColumns) }));
      } else if (header.reportType === "PIPELINE_MPT") {
        setHeader((h) => ({ ...h, mptCustomColumns: JSON.stringify(mptCustomColumns) }));
      }
      // All report types now go through Step 2, so the normal flow applies.
      // RLA walks 4 → 3 → 2 → 1 (step 3 is its Remanent Life Calculation).
      setStep((step - 1) as 1 | 2 | 3 | 4);
      if (typeof window !== "undefined") {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    }
  }

  // ─── CUSTOM COLUMN MANAGEMENT ───
  function addCustomColumn() {
    const name = window.prompt("Enter column name (e.g. 'Extra Position', 'Temperature'):");
    if (!name || !name.trim()) return;
    const trimmed = name.trim();
    // Prevent duplicates
    if (customColumns.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) {
      toast.error(`A column named "${trimmed}" already exists.`);
      return;
    }
    const unit = window.prompt("Enter unit (e.g. 'mm', '°C', or leave blank):", "mm") || "";
    const newCol: CustomColumn = {
      id: `col_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      unit: unit.trim(),
    };
    setCustomColumns((cc) => [...cc, newCol]);
    toast.success(`Added column "${trimmed}"`);
  }

  function deleteCustomColumn(colId: string) {
    const col = customColumns.find((c) => c.id === colId);
    if (!col) return;
    if (!window.confirm(`Delete column "${col.name}"? Values in this column will be lost from all rows.`)) return;
    setCustomColumns((cc) => cc.filter((c) => c.id !== colId));
    toast.success(`Deleted column "${col.name}"`);
  }

  function getCustomColumnValue(row: MeasurementRow, colId: string): string {
    if (!row.customColumnValues) return "";
    try {
      const vals = JSON.parse(row.customColumnValues);
      return vals[colId] ?? "";
    } catch { return ""; }
  }

  function setCustomColumnValue(idx: number, colId: string, value: string) {
    setRows((rs) => {
      const next = [...rs];
      const row = { ...next[idx] };
      let vals: Record<string, string> = {};
      try { vals = JSON.parse(row.customColumnValues || "{}"); } catch {}
      vals[colId] = value;
      row.customColumnValues = JSON.stringify(vals);
      next[idx] = row;
      return next;
    });
  }

  // ─── DPT CUSTOM COLUMN MANAGEMENT ───
  // Same as the thickness custom column functions, but operates on the
  // dptCustomColumns array and the per-row DPT customColumnValues JSON.
  function addDptCustomColumn() {
    const name = window.prompt("Enter column name (e.g. 'Weld Length', 'Heat No'):");
    if (!name || !name.trim()) return;
    const trimmed = name.trim();
    if (dptCustomColumns.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) {
      toast.error(`A column named "${trimmed}" already exists.`);
      return;
    }
    const unit = window.prompt("Enter unit (e.g. 'mm', '°C', or leave blank):", "") || "";
    const newCol: CustomColumn = {
      id: `dptcol_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      unit: unit.trim(),
    };
    setDptCustomColumns((cc) => [...cc, newCol]);
    toast.success(`Added column "${trimmed}"`);
  }

  function deleteDptCustomColumn(colId: string) {
    const col = dptCustomColumns.find((c) => c.id === colId);
    if (!col) return;
    if (!window.confirm(`Delete column "${col.name}"? Values in this column will be lost from all DPT rows.`)) return;
    setDptCustomColumns((cc) => cc.filter((c) => c.id !== colId));
    toast.success(`Deleted column "${col.name}"`);
  }

  function getDptCustomColumnValue(row: DptObservationRow, colId: string): string {
    if (!row.customColumnValues) return "";
    try {
      const vals = JSON.parse(row.customColumnValues);
      return vals[colId] ?? "";
    } catch { return ""; }
  }

  function setDptCustomColumnValue(idx: number, colId: string, value: string) {
    setDptObservations((rs) => {
      const next = [...rs];
      const row = { ...next[idx] };
      let vals: Record<string, string> = {};
      try { vals = JSON.parse(row.customColumnValues || "{}"); } catch {}
      vals[colId] = value;
      row.customColumnValues = JSON.stringify(vals);
      next[idx] = row;
      return next;
    });
  }

  // ─── MPT CUSTOM COLUMN MANAGEMENT ───
  // Same pattern as DPT custom columns, but uses mptCustomColumns state
  // and stores values in the same customColumnValues JSON on each row.
  function addMptCustomColumn() {
    const name = window.prompt("Enter column name (e.g. 'Weld Length', 'Heat No'):");
    if (!name || !name.trim()) return;
    const trimmed = name.trim();
    if (mptCustomColumns.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) {
      toast.error(`A column named "${trimmed}" already exists.`);
      return;
    }
    const unit = window.prompt("Enter unit (e.g. 'mm', '°C', or leave blank):", "") || "";
    const newCol: CustomColumn = {
      id: `mptcol_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      unit: unit.trim(),
    };
    setMptCustomColumns((cc) => [...cc, newCol]);
    toast.success(`Added column "${trimmed}"`);
  }

  function deleteMptCustomColumn(colId: string) {
    const col = mptCustomColumns.find((c) => c.id === colId);
    if (!col) return;
    if (!window.confirm(`Delete column "${col.name}"? Values in this column will be lost from all MPT rows.`)) return;
    setMptCustomColumns((cc) => cc.filter((c) => c.id !== colId));
    toast.success(`Deleted column "${col.name}"`);
  }

  function getMptCustomColumnValue(row: DptObservationRow, colId: string): string {
    if (!row.customColumnValues) return "";
    try {
      const vals = JSON.parse(row.customColumnValues);
      return vals[colId] ?? "";
    } catch { return ""; }
  }

  function setMptCustomColumnValue(idx: number, colId: string, value: string) {
    setDptObservations((rs) => {
      const next = [...rs];
      const row = { ...next[idx] };
      let vals: Record<string, string> = {};
      try { vals = JSON.parse(row.customColumnValues || "{}"); } catch {}
      vals[colId] = value;
      row.customColumnValues = JSON.stringify(vals);
      next[idx] = row;
      return next;
    });
  }

  // ─── ROW SELECTION ───
  function toggleRowSelection(idx: number) {
    setSelectedRowIdxs((s) => {
      const next = new Set(s);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  }

  function toggleSelectAllRows() {
    if (selectedRowIdxs.size === rows.length) {
      setSelectedRowIdxs(new Set());
    } else {
      setSelectedRowIdxs(new Set(rows.map((_, i) => i)));
    }
  }

  /**
   * Toggle selection of every row in a single thickness table.
   * If every row in this table is already selected, deselect them;
   * otherwise select all rows in this table (without affecting rows
   * selected in other tables).
   */
  function toggleSelectAllInTable(tableId: string) {
    const tableIdxs = rows
      .map((r, i) => ({ r, i }))
      .filter((x) => x.r.tableGroup === tableId)
      .map((x) => x.i);
    if (tableIdxs.length === 0) return;
    const allSelected = tableIdxs.every((i) => selectedRowIdxs.has(i));
    setSelectedRowIdxs((s) => {
      const next = new Set(s);
      if (allSelected) {
        for (const i of tableIdxs) next.delete(i);
      } else {
        for (const i of tableIdxs) next.add(i);
      }
      return next;
    });
  }

  function deleteSelectedRows() {
    if (selectedRowIdxs.size === 0) {
      toast.error("No rows selected.");
      return;
    }
    if (!window.confirm(`Delete ${selectedRowIdxs.size} selected row(s)? This cannot be undone.`)) return;
    // Delete each selected row via the API (if it has an ID) or locally
    const toDelete = Array.from(selectedRowIdxs).sort((a, b) => b - a); // reverse order so indices stay valid
    for (const idx of toDelete) {
      deleteRowApi(idx);
    }
    setSelectedRowIdxs(new Set());
  }

  // ─── PHOTO UPLOAD ───
  async function handlePhotoUpload(files: FileList | File[]) {
    if (!editingPipelineReportId) {
      toast.error("Save the report header first before uploading photos.");
      return;
    }
    const fileArray = Array.from(files);
    for (const file of fileArray) {
      if (!file.type.startsWith("image/")) {
        toast.error(`"${file.name}" is not an image file.`);
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        toast.error(`"${file.name}" is too large (max 10 MB).`);
        continue;
      }
      try {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("caption", "");
        // IMPORTANT: include the Authorization header from localStorage.
        // The apiFetch helper does this automatically, but raw fetch() does
        // not. On the preview URL (cross-origin), the session cookie may
        // not be sent by the browser — so without this header, the API
        // returns 401 and the upload fails with "Failed to upload".
        const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
        const res = await fetch(`/api/pipeline-inspections/${editingPipelineReportId}/photos`, {
          method: "POST",
          body: fd,
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.error ?? "Upload failed");
        }
        const photo = await res.json();
        setPhotos((ps) => [...ps, {
          id: photo.id,
          fileName: photo.fileName,
          filePath: photo.filePath,
          caption: photo.caption ?? "",
          fileSize: photo.fileSize,
          mimeType: photo.mimeType,
        }]);
        toast.success(`Uploaded "${file.name}"`);
      } catch (e) {
        const err = e as Error;
        toast.error(`Failed to upload "${file.name}": ${err.message}`);
      }
    }
  }

  async function removePhoto(photoId: string | undefined, idx: number) {
    if (!photoId) {
      // New photo not yet uploaded — just remove from local state
      setPhotos((ps) => ps.filter((_, i) => i !== idx));
      return;
    }
    try {
      await apiFetch(`/api/pipeline-inspections/${editingPipelineReportId}/photos/${photoId}`, {
        method: "DELETE",
      });
      setPhotos((ps) => ps.filter((_, i) => i !== idx));
      toast.success("Photo removed");
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Delete failed");
    }
  }

  function updatePhotoCaption(idx: number, caption: string) {
    setPhotos((ps) => ps.map((p, i) => i === idx ? { ...p, caption } : p));
  }

  async function savePhotoCaption(photoId: string, caption: string) {
    if (!editingPipelineReportId || !photoId) return;
    try {
      await apiFetch(`/api/pipeline-inspections/${editingPipelineReportId}/photos/${photoId}`, {
        method: "PUT",
        body: JSON.stringify({ caption }),
      });
    } catch (e) {
      // Silent fail — caption is saved locally even if API fails
    }
  }

  // ─── Combined NDT report — per-method image sections ───
  // Same upload / remove / caption behaviour as the shared Photographs
  // section above, keyed by method category (UT / WELD_SCAN / MPT / DPT)
  // so each section manages only its own pool. The raw upload endpoint is
  // the SAME /photos route — it accepts an optional category field.
  async function handleMethodPhotoUpload(category: string, files: FileList | File[], initialCaption = "") {
    if (!editingPipelineReportId) {
      toast.error("Save the report header first before uploading photos.");
      return;
    }
    const fileArray = Array.from(files);
    for (const file of fileArray) {
      if (!file.type.startsWith("image/")) {
        toast.error(`"${file.name}" is not an image file.`);
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        toast.error(`"${file.name}" is too large (max 10 MB).`);
        continue;
      }
      try {
        const fd = new FormData();
        fd.append("file", file);
        // Replace carries the replaced photo's caption over to the new file;
        // plain uploads start with an empty editable caption.
        fd.append("caption", initialCaption);
        fd.append("category", category);
        // Same Authorization handling as handlePhotoUpload above — the
        // preview URL (cross-origin) may not send the session cookie.
        const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
        const res = await fetch(`/api/pipeline-inspections/${editingPipelineReportId}/photos`, {
          method: "POST",
          body: fd,
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.error ?? "Upload failed");
        }
        const photo = await res.json();
        setMethodPhotos((mp) => ({
          ...mp,
          [category]: [...(mp[category] ?? []), {
            id: photo.id,
            fileName: photo.fileName,
            filePath: photo.filePath,
            caption: photo.caption ?? "",
            fileSize: photo.fileSize,
            mimeType: photo.mimeType,
          }],
        }));
        toast.success(`Uploaded "${file.name}"`);
      } catch (e) {
        const err = e as Error;
        toast.error(`Failed to upload "${file.name}": ${err.message}`);
      }
    }
  }

  async function removeMethodPhoto(category: string, photoId: string | undefined, idx: number) {
    if (!photoId) {
      setMethodPhotos((mp) => ({
        ...mp,
        [category]: (mp[category] ?? []).filter((_, i) => i !== idx),
      }));
      return;
    }
    try {
      await apiFetch(`/api/pipeline-inspections/${editingPipelineReportId}/photos/${photoId}`, {
        method: "DELETE",
      });
      setMethodPhotos((mp) => ({
        ...mp,
        [category]: (mp[category] ?? []).filter((_, i) => i !== idx),
      }));
      toast.success("Photo removed");
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Delete failed");
    }
  }

  // Replace an existing photo in place: upload the new file (carrying the
  // old photo's caption over) FIRST, then remove the replaced one — if the
  // upload fails the original photo stays untouched.
  async function replaceMethodPhoto(category: string, photoId: string | undefined, idx: number, files: FileList | File[]) {
    const oldCaption = (methodPhotos[category] ?? [])[idx]?.caption ?? "";
    await handleMethodPhotoUpload(category, files, oldCaption);
    await removeMethodPhoto(category, photoId, idx);
  }

  function updateMethodPhotoCaption(category: string, idx: number, caption: string) {
    setMethodPhotos((mp) => ({
      ...mp,
      [category]: (mp[category] ?? []).map((p, i) => i === idx ? { ...p, caption } : p),
    }));
  }

  // ─── RLE — Hardness Testing section handlers ───
  // Same shape and behaviour as the Hardness Testing module's own handlers
  // (add/remove joint groups, add/remove reading rows, auto Average) — the
  // values live in the rleHardness state and persist as rleHardnessData.
  function patchRleHardness(patch: Partial<{
    instrument: { makeModel: string; slNo: string; type: string; typeCustom: string };
    summary: { moc: string; acceptanceCriteria: string; acceptanceValue: string; unit: string; unitCustom: string };
    resultGroups: HardnessResultGroup[];
  }>) {
    setRleHardness((h) => ({ ...h, ...patch }));
  }

  function addRleResultGroup() {
    setRleHardness((h) => ({ ...h, resultGroups: [...h.resultGroups, blankResultGroup()] }));
  }

  function removeRleResultGroup(groupId: string) {
    setRleHardness((h) => (
      h.resultGroups.length <= 1
        ? h // one joint group always stays
        : { ...h, resultGroups: h.resultGroups.filter((g) => g.id !== groupId) }
    ));
  }

  function patchRleResultGroup(groupId: string, patch: Partial<HardnessResultGroup>) {
    setRleHardness((h) => ({
      ...h,
      resultGroups: h.resultGroups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
    }));
  }

  function addRleReadingRow(groupId: string) {
    setRleHardness((h) => ({
      ...h,
      resultGroups: h.resultGroups.map((g) => (
        g.id === groupId ? { ...g, readings: [...g.readings, blankReadingRow()] } : g
      )),
    }));
  }

  function removeRleReadingRow(groupId: string, rowId: string) {
    setRleHardness((h) => ({
      ...h,
      resultGroups: h.resultGroups.map((g) => (
        g.id === groupId && g.readings.length > 1
          ? { ...g, readings: g.readings.filter((r) => r.id !== rowId) }
          : g
      )),
    }));
  }

  function setRleReading(groupId: string, rowId: string, key: HardnessMeasurementKey, value: string) {
    setRleHardness((h) => ({
      ...h,
      resultGroups: h.resultGroups.map((g) => (
        g.id === groupId
          ? { ...g, readings: g.readings.map((r) => (r.id === rowId ? { ...r, values: { ...r.values, [key]: value } } : r)) }
          : g
      )),
    }));
  }

  function setRleGroupResult(groupId: string, result: string) {
    patchRleResultGroup(groupId, { result });
  }

  // ─── DRAWING ATTACHMENT UPLOAD ───
  // Accepts PNG / JPG / JPEG / WEBP / PDF. Multiple files may be selected
  // at once. Each file is uploaded to /api/pipeline-inspections/[id]/drawings
  // (multipart), which creates an EngineeringDrawing + DrawingRevision +
  // DrawingInspectionLink in one atomic operation. The attachment is then
  // embedded as a full-page image in the final PDF.
  async function handleDrawingUpload(files: FileList | File[]) {
    if (!editingPipelineReportId) {
      toast.error("Save the report header first before attaching drawings.");
      return;
    }
    const allowed = [".png", ".jpg", ".jpeg", ".webp", ".pdf"];
    const fileArray = Array.from(files);
    for (const file of fileArray) {
      const ext = "." + (file.name.split(".").pop() ?? "").toLowerCase();
      if (!allowed.includes(ext)) {
        toast.error(`"${file.name}" is not a supported drawing format. Use PNG, JPG, JPEG, WEBP, or PDF.`);
        continue;
      }
      if (file.size > 50 * 1024 * 1024) {
        toast.error(`"${file.name}" is too large (max 50 MB).`);
        continue;
      }
      // Insert a placeholder row immediately so the user sees the upload
      // progress, then replace it once the server responds.
      const isImage = ext !== ".pdf";
      setDrawings((ds) => [
        ...ds,
        {
          title: file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Drawing",
          drawingNumber: "",
          drawingType: "Other",
          fileName: file.name,
          fileExtension: ext,
          mimeType: file.type,
          fileSize: file.size,
          previewUrl: isImage ? URL.createObjectURL(file) : undefined,
          uploadStatus: "uploading",
        },
      ]);
      try {
        const fd = new FormData();
        fd.append("file", file);
        const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
        const res = await fetch(
          `/api/pipeline-inspections/${editingPipelineReportId}/drawings`,
          {
            method: "POST",
            body: fd,
            credentials: "include",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          },
        );
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.error ?? `Upload failed (HTTP ${res.status})`);
        }
        const created = await res.json();
        // Replace the placeholder row with the persisted drawing record
        setDrawings((ds) => ds.map((d) => d.uploadStatus === "uploading" && d.fileName === file.name
          ? {
              ...d,
              id: created.id,
              linkId: created.linkId,
              drawingNumber: created.drawingNumber,
              title: created.title,
              uploadStatus: "uploaded" as const,
              errorMessage: undefined,
            }
          : d));
        toast.success(`Attached "${file.name}"`);
      } catch (e) {
        const err = e as Error;
        setDrawings((ds) => ds.map((d) => d.uploadStatus === "uploading" && d.fileName === file.name
          ? { ...d, uploadStatus: "error" as const, errorMessage: err.message }
          : d));
        toast.error(`Failed to attach "${file.name}": ${err.message}`);
      }
    }
  }

  async function removeDrawing(idx: number) {
    const drawing = drawings[idx];
    if (!drawing) return;
    if (!drawing.id) {
      // Placeholder row (upload failed or never started) — just drop it
      setDrawings((ds) => ds.filter((_, i) => i !== idx));
      return;
    }
    if (!editingPipelineReportId) return;
    try {
      await apiFetch(
        `/api/pipeline-inspections/${editingPipelineReportId}/drawings`,
        {
          method: "DELETE",
          body: JSON.stringify({ drawingId: drawing.id }),
        },
      );
      setDrawings((ds) => ds.filter((_, i) => i !== idx));
      toast.success(`Removed "${drawing.fileName}"`);
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Remove failed");
    }
  }

  /**
   * Update the editable caption of one drawing (shown directly below the
   * drawing in the exported PDF). An empty caption falls back to the
   * automatic "Drawing <sequence>" default. Once the drawing link is
   * persisted, the caption PATCHes to the server immediately (on change)
   * so it survives save / reopen / export without needing a draft save.
   */
  function updateDrawingCaption(idx: number, caption: string) {
    const drawing = drawings[idx];
    if (!drawing) return;
    setDrawings((ds) => ds.map((d, i) => (i === idx ? { ...d, caption } : d)));
    if (drawing.linkId && editingPipelineReportId) {
      apiFetch(
        `/api/pipeline-inspections/${editingPipelineReportId}/drawings`,
        {
          method: "PATCH",
          body: JSON.stringify({ linkId: drawing.linkId, caption }),
        },
      ).catch((e: { message?: string }) => {
        toast.error(e.message ?? "Caption save failed");
      });
    }
  }

  // ─── VISUAL OBSERVATION ROW OPERATIONS (PIPELINE_VISUAL only) ───
  function addVisualObservation() {
    setVisualObservations((arr) => [
      ...arr,
      {
        ...EMPTY_VISUAL_OBSERVATION,
        pointNo: `V-${arr.length + 1}`,
        sortOrder: arr.length,
        _isNew: true,
      },
    ]);
  }

  function updateVisualObservation(idx: number, patch: Partial<VisualObservationRow>) {
    setVisualObservations((arr) => {
      const next = [...arr];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  function deleteVisualObservationLocal(idx: number) {
    setVisualObservations((arr) =>
      arr.filter((_, i) => i !== idx).map((o, i) => ({ ...o, sortOrder: i })),
    );
  }

  async function saveVisualObservation(idx: number) {
    const obs = visualObservations[idx];
    if (!obs) return;
    if (!editingPipelineReportId) {
      toast.error("Save the report header first");
      return;
    }
    setSaving(true);
    try {
      if (obs._isNew || !obs.id) {
        const created = await apiFetch<{ id: string }>(
          `/api/pipeline-inspections/${editingPipelineReportId}/visual-observations`,
          { method: "POST", body: JSON.stringify(obs) },
        );
        setVisualObservations((arr) =>
          arr.map((o, i) => (i === idx ? { ...o, id: created.id, _isNew: false } : o)),
        );
        toast.success(`Saved ${obs.pointNo}`);
      } else {
        await apiFetch(
          `/api/pipeline-inspections/${editingPipelineReportId}/visual-observations/${obs.id}`,
          { method: "PUT", body: JSON.stringify(obs) },
        );
        toast.success(`Updated ${obs.pointNo}`);
      }
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function deleteVisualObservationApi(idx: number) {
    const obs = visualObservations[idx];
    if (!obs) return;
    if (!obs.id || obs._isNew) {
      deleteVisualObservationLocal(idx);
      return;
    }
    if (!editingPipelineReportId) return;
    try {
      await apiFetch(
        `/api/pipeline-inspections/${editingPipelineReportId}/visual-observations/${obs.id}`,
        { method: "DELETE" },
      );
      deleteVisualObservationLocal(idx);
      toast.success(`Deleted ${obs.pointNo}`);
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Delete failed");
    }
  }

  // ─── DPT OBSERVATION ROW OPERATIONS (PIPELINE_DPT + VESSEL_DPT) ───
  function addDptObservation() {
    setDptObservations((arr) => {
      const nextSerial = arr.length > 0 ? Math.max(...arr.map(o => o.serialNo)) + 1 : 1;
      return [
        ...arr,
        {
          serialNo: nextSerial,
          sortOrder: arr.length,
          description: "",
          weldType: "",
          customWeldType: "",
          weldDimension: "",
          noOfJoints: "",
          resultCustom: "",
          indicationType: "",
          indicationSize: "",
          result: "Accept",
          remarks: "",
          observationResult: "",
          resultStatus: "",
          customColumnValues: "{}",
          _isNew: true,
        },
      ];
    });
  }

  function updateDptObservation(idx: number, patch: Partial<DptObservationRow>) {
    setDptObservations((arr) => {
      const next = [...arr];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  function deleteDptObservationLocal(idx: number) {
    setDptObservations((arr) =>
      arr.filter((_, i) => i !== idx).map((o, i) => ({ ...o, serialNo: i + 1, sortOrder: i })),
    );
  }

  async function saveDptObservation(idx: number) {
    const obs = dptObservations[idx];
    if (!obs) return;
    if (!editingPipelineReportId) { toast.error("Save the report header first"); return; }
    setSaving(true);
    try {
      if (obs._isNew || !obs.id) {
        const created = await apiFetch<{ id: string; serialNo: number }>(
          `/api/pipeline-inspections/${editingPipelineReportId}/dpt-observations`,
          { method: "POST", body: JSON.stringify(obs) },
        );
        setDptObservations((arr) => arr.map((o, i) => i === idx ? { ...o, id: created.id, serialNo: created.serialNo, _isNew: false } : o));
        toast.success(`Saved DPT row #${created.serialNo}`);
      } else {
        await apiFetch(
          `/api/pipeline-inspections/${editingPipelineReportId}/dpt-observations/${obs.id}`,
          { method: "PUT", body: JSON.stringify(obs) },
        );
        toast.success(`Updated DPT row #${obs.serialNo}`);
      }
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function deleteDptObservationApi(idx: number) {
    const obs = dptObservations[idx];
    if (!obs) return;
    if (!obs.id || obs._isNew) { deleteDptObservationLocal(idx); return; }
    if (!editingPipelineReportId) return;
    try {
      await apiFetch(
        `/api/pipeline-inspections/${editingPipelineReportId}/dpt-observations/${obs.id}`,
        { method: "DELETE" },
      );
      deleteDptObservationLocal(idx);
      toast.success(`Deleted DPT row #${obs.serialNo}`);
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Delete failed");
    }
  }

  // ─── VESSEL MPT TESTING-DETAILS ROW OPERATIONS (VESSEL_MPT) ───
  // Rows live in local state and are persisted as the vmptRows JSON
  // column whenever the header is saved (no per-row API calls).
  function addVmptRow() {
    setVmptRows((arr) => [...arr, { ...EMPTY_VMPT_ROW }]);
  }

  function updateVmptRow(idx: number, patch: Partial<VmptDetailRow>) {
    setVmptRows((arr) => {
      const next = [...arr];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  function removeVmptRow(idx: number) {
    setVmptRows((arr) => arr.filter((_, i) => i !== idx));
  }

  // ─── VESSEL WELD SCAN TESTING-DETAILS ROW OPERATIONS (VESSEL_WELD_SCAN) ───
  // Rows live in local state and are persisted as the vwsDetailRows JSON
  // column whenever the header is saved (no per-row API calls). Serial
  // numbers are auto-generated from the row index at render time.
  function addVwsRow() {
    setVwsRows((arr) => [...arr, { ...EMPTY_VWS_ROW }]);
  }

  function updateVwsRow(idx: number, patch: Partial<VwsDetailRow>) {
    setVwsRows((arr) => {
      const next = [...arr];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  function removeVwsRow(idx: number) {
    setVwsRows((arr) => arr.filter((_, i) => i !== idx));
  }

  // Update one entry of the fixed 4-probe grid (Vessel Weld Scan Testing
  // Parameters → Probe Details). The grid itself is structural — only the
  // frequency / probe size / serial number values change.
  function updateVwsProbe(idx: number, patch: Partial<VwsProbeEntry>) {
    const probes = parseVwsProbes(header.vwsProbeDetails);
    probes[idx] = { ...probes[idx], ...patch };
    updateHeader("vwsProbeDetails", JSON.stringify(probes));
  }

  // Update one entry of the fixed 4-probe grid (Piping Weld Scan → Test
  // Probe Details). Probe type / angle are structural — only the
  // frequency / size / probe no. / range / dB values change.
  function updateWsProbe(idx: number, patch: Partial<WsProbeEntry>) {
    const probes = parseWsProbeRows(header.wsProbeRows);
    probes[idx] = { ...probes[idx], ...patch };
    updateHeader("wsProbeRows", JSON.stringify(probes));
  }

  // ─── VESSEL UT THICKNESS MEASUREMENT ROW OPERATIONS (VESSEL_UTM) ───
  // Rows live in local state and are persisted as the vutmShellRows JSON
  // column whenever the header is saved (no per-row API calls). Minimum
  // Measured Thickness is derived at render time from the readings —
  // never stored in local state. The row shape follows the orientation
  // selected for the report (the ONLY module with an orientation):
  //   • HORIZONTAL → clock rows: every clock position (12 / 3 / 6 / 9
  //     o'clock) starts with ONE reading slot;
  //   • VERTICAL   → direction rows: one row per component + direction
  //     (East / West / North / South), each starting with ONE reading.
  // The user can add more readings (+ Add Reading) or remove them again,
  // without limit; the last remaining slot always stays.

  function addVutmShellRow() {
    setVutmShellRows(
      (arr) => [...arr, emptyVutmRow(header.vesselOrientation as VutmOrientation | null)],
    );
  }

  function updateVutmShellRow(
    idx: number,
    patch: Partial<VutmClockRow> | Partial<VutmDirectionRow>,
  ) {
    setVutmShellRows((arr) => {
      const next = [...arr];
      next[idx] = { ...next[idx], ...patch } as VutmRow;
      return next;
    });
  }

  /**
   * Effective chart ("H" | "V") for a component row: the row's MOC wins
   * when it is Carbon Steel / Stainless Steel, otherwise the report
   * header's MOC decides, otherwise the orientation's chart (legacy
   * behaviour for Custom MOC and existing reports).
   */
  function vutmEffectiveChart(rowMoc: string): VutmChart {
    const hdrMoc = header.materialOfConstruction;
    const eff =
      rowMoc === "Carbon Steel" || rowMoc === "Stainless Steel"
        ? rowMoc
        : hdrMoc === "Carbon Steel" || hdrMoc === "Stainless Steel"
          ? hdrMoc
          : "";
    return vutmChartFor(eff, header.vesselOrientation);
  }

  /**
   * Schedule DROPDOWN options for one component row — bare schedule names
   * only (no "SCH " prefix, no WT / weight text inside the selection list,
   * per client spec). Carbon Steel offers the highlighted ANSI B36.10 set
   * (10S 20 30 STD 40 60 XS 80 100 120 140 160 XXS — bare "10" is not in
   * the highlighted set) and Stainless Steel the B36.19M set (5S / 10S /
   * 40S / 80S / 160S / XXS); both filtered to schedules that actually
   * have a chart value for the selected size. A stored schedule whose
   * bare label is not in the chart's list (e.g. a manually entered legacy
   * value) is appended so reopening the report still displays it.
   */
  function vutmScheduleDropdownOptions(
    chart: VutmChart,
    size: string,
    storedSchedule: string,
  ): string[] {
    const opts = [...vutmSchedulesForChart(chart, size)];
    const cur = storedSchedule ? vutmScheduleShort(storedSchedule) : "";
    if (cur && !opts.includes(cur)) opts.push(cur);
    return opts;
  }

  /**
   * Set the MOC on a component row from the three-option picker.
   * Selecting Carbon Steel / Stainless Steel discards any previously typed
   * custom material name; selecting Custom keeps a previously entered
   * custom value (legacy grade strings on existing rows are treated as
   * Custom values). When the effective chart changes, a schedule that is
   * not valid for the new chart is cleared — invalid combinations are
   * never selectable.
   */
  function updateVutmShellMocChoice(idx: number, choice: string) {
    setVutmShellRows((arr) => {
      const cur = arr[idx];
      if (!cur) return arr;
      let moc: string;
      let mocCustom: boolean;
      if (choice === "Custom") {
        const wasStandard = cur.moc === "Carbon Steel" || cur.moc === "Stainless Steel";
        moc = wasStandard ? "" : cur.moc;
        mocCustom = true;
        // Custom MOC: the schedule becomes free text and the Nominal
        // Thickness stays manually owned — NEITHER is cleared or
        // overwritten by the switch (typed entries are preserved).
        const next = [...arr];
        next[idx] = { ...cur, moc, mocCustom } as VutmRow;
        return next;
      }
      moc = choice;
      mocCustom = false;
      const chartAfter = vutmEffectiveChart(moc);
      // Carbon Steel: validity = the exact client-specified B36.10 set —
      // a schedule outside it is cleared so the user selects again.
      // Stainless Steel: unchanged chart-based validity. Custom keeps
      // its typed schedule.
      const schedule =
        moc === "Carbon Steel"
          ? utmIsValidCsSchedule(cur.schedule)
            ? cur.schedule
            : ""
          : vutmEffectiveChart(cur.moc) === chartAfter ||
            vutmSchedulesForChart(chartAfter, cur.size).some((s) =>
              vutmScheduleMatches(s, cur.schedule),
            )
            ? cur.schedule
            : "";
      // Standard MOC: the Nominal Thickness is DERIVED — re-populate from
      // the new chart when size + schedule still resolve, otherwise clear
      // it (never retain an outdated thickness from the previous chart).
      const wt = vutmAutoNominal(moc, chartAfter, cur.size, schedule);
      const next = [...arr];
      next[idx] = {
        ...cur,
        moc,
        mocCustom,
        schedule,
        nominalThickness: wt !== null ? wt : "",
      } as VutmRow;
      return next;
    });
  }

  /**
   * Set the size (Pipe Size) on a component row. For STANDARD MOC the
   * Schedule options come from the MOC-driven chart (see vutmEffectiveChart):
   * a schedule that is not valid for the new size is cleared and the Nominal
   * Thickness re-populates from the chart (or clears when nothing resolves —
   * never retains an outdated thickness). CUSTOM MOC owns its schedule text
   * and thickness — neither is touched by a size change.
   */
  function updateVutmShellSize(idx: number, size: string) {
    setVutmShellRows((arr) => {
      const cur = arr[idx];
      if (!cur) return arr;
      const isStd = cur.moc === "Carbon Steel" || cur.moc === "Stainless Steel";
      if (!isStd) {
        const next = [...arr];
        next[idx] = { ...cur, size };
        return next;
      }
      const valid = vutmSchedulesForChart(vutmEffectiveChart(cur.moc), size);
      const schedule = valid.some((s) => vutmScheduleMatches(s, cur.schedule))
        ? cur.schedule
        : "";
      const wt = vutmAutoNominal(cur.moc, vutmEffectiveChart(cur.moc), size, schedule);
      const next = [...arr];
      next[idx] = { ...cur, size, schedule, nominalThickness: wt !== null ? wt : "" };
      return next;
    });
  }

  /**
   * Auto nominal thickness (chart WT in mm) for a row when the standard
   * lookup applies: STANDARD MOC (Carbon Steel → B36.10M chart, Stainless
   * Steel → B36.19M chart) + a size + schedule combination that exists in
   * the chart. Chart values are wall thicknesses — never pipe weight.
   * Returns null when the row stays manual (Custom MOC, custom schedule,
   * or missing selections) — in that case the Nominal Thickness field is
   * editable.
   */
  function vutmAutoNominal(rowMoc: string, chart: VutmChart, size: string, schedule: string): string | null {
    if (!size || !schedule) return null;
    // Custom MOC (a non-standard, non-empty material name) keeps the Nominal
    // Thickness manually owned. An EMPTY MOC (the default for a new row, not
    // yet chosen) defaults to the effective chart — typically Carbon Steel /
    // horizontal — so selecting NPS + Schedule auto-populates the thickness
    // IMMEDIATELY, with no need to first pick a Material of Construction.
    const isCustom =
      rowMoc !== "" && rowMoc !== "Carbon Steel" && rowMoc !== "Stainless Steel";
    if (isCustom) return null;
    return vutmWtForChart(chart, size, schedule);
  }

  /**
   * Set the schedule on a component row (standard-MOC dropdown). The
   * Nominal Thickness AUTO-POPULATES from the MOC-driven chart; a schedule
   * without a chart value clears the thickness (the UI then shows the
   * validation message and a manual-entry field). Custom MOC uses a plain
   * text input (updateVutmShellRow) and is never touched here.
   */
  function updateVutmShellSchedule(idx: number, schedule: string) {
    setVutmShellRows((arr) => {
      const cur = arr[idx];
      if (!cur) return arr;
      const wt = vutmAutoNominal(cur.moc, vutmEffectiveChart(cur.moc), cur.size, schedule);
      const next = [...arr];
      next[idx] = { ...cur, schedule, nominalThickness: wt !== null ? wt : "" };
      return next;
    });
  }

  /** Update one reading of a clock-position group on a HORIZONTAL row. */
  function updateVutmShellClockSpot(
    idx: number,
    clock: VutmClockKey,
    spotIdx: number,
    value: string,
  ) {
    setVutmShellRows((arr) => {
      const cur = arr[idx] as VutmClockRow;
      if (!cur) return arr;
      const spots = [...cur[clock]];
      spots[spotIdx] = value;
      const nextRow = { ...cur, [clock]: spots };
      const next = [...arr];
      next[idx] = nextRow;
      return next;
    });
  }

  /** Update the direction of a VERTICAL row. */
  function updateVutmDirection(idx: number, direction: string) {
    setVutmShellRows((arr) => {
      const cur = arr[idx] as VutmDirectionRow;
      if (!cur) return arr;
      const next = [...arr];
      next[idx] = { ...cur, direction };
      return next;
    });
  }

  /** Update one reading of a VERTICAL direction row. */
  function updateVutmDirReading(idx: number, readingIdx: number, value: string) {
    setVutmShellRows((arr) => {
      const cur = arr[idx] as VutmDirectionRow;
      if (!cur) return arr;
      const readings = [...cur.readings];
      readings[readingIdx] = value;
      const next = [...arr];
      next[idx] = { ...cur, readings };
      return next;
    });
  }

  /** Append one more reading slot to a clock position (no limit). */
  function addVutmReading(idx: number, clock: VutmClockKey) {
    setVutmShellRows((arr) => {
      const cur = arr[idx] as VutmClockRow;
      if (!cur) return arr;
      const nextRow = { ...cur, [clock]: [...cur[clock], ""] };
      const next = [...arr];
      next[idx] = nextRow;
      return next;
    });
  }

  /** Append one more reading slot to a VERTICAL direction row (no limit). */
  function addVutmDirReading(idx: number) {
    setVutmShellRows((arr) => {
      const cur = arr[idx] as VutmDirectionRow;
      if (!cur) return arr;
      const next = [...arr];
      next[idx] = { ...cur, readings: [...cur.readings, ""] };
      return next;
    });
  }

  /**
   * Remove one reading slot from a clock position. The LAST remaining
   * slot cannot be removed — every position always keeps one input.
   */
  function removeVutmReading(idx: number, clock: VutmClockKey, spotIdx: number) {
    setVutmShellRows((arr) => {
      const cur = arr[idx] as VutmClockRow;
      if (!cur) return arr;
      if (cur[clock].length <= 1) return arr;
      const spots = cur[clock].filter((_, i) => i !== spotIdx);
      const nextRow = { ...cur, [clock]: spots };
      const next = [...arr];
      next[idx] = nextRow;
      return next;
    });
  }

  /**
   * Remove one reading slot from a VERTICAL direction row. The LAST
   * remaining slot cannot be removed.
   */
  function removeVutmDirReading(idx: number, readingIdx: number) {
    setVutmShellRows((arr) => {
      const cur = arr[idx] as VutmDirectionRow;
      if (!cur) return arr;
      if (cur.readings.length <= 1) return arr;
      const readings = cur.readings.filter((_, i) => i !== readingIdx);
      const next = [...arr];
      next[idx] = { ...cur, readings };
      return next;
    });
  }

  function removeVutmShellRow(idx: number) {
    setVutmShellRows((arr) => arr.filter((_, i) => i !== idx));
  }

  // Per-row saved indicator — shows a brief "Saved ✓" next to the row's
  // Save button after a successful per-row persist.
  const [vutmRowSaved, setVutmRowSaved] = useState<Record<number, boolean>>({});

  /**
   * Save ONE component row from the UT Thickness Measurement table
   * without requiring the whole form save: PUTs the readings rows (the
   * vessel section stores all rows as the vutmShellRows JSON column, so
   * the current in-form rows are persisted — nothing the user typed in
   * any row is lost or reverted) together with the current Wall Loss
   * report-inclusion setting. Requires the report header to exist
   * (Step 1 saved at least once), mirroring the pipeline saveRow.
   */
  async function saveVutmRow(idx: number) {
    if (!editingPipelineReportId) {
      toast.error("Save the report header first");
      return;
    }
    if (!vutmShellRows[idx]) return;
    setSaving(true);
    try {
      await apiFetch(`/api/pipeline-inspections/${editingPipelineReportId}`, {
        method: "PUT",
        body: JSON.stringify({
          vutmShellRows: JSON.stringify(vutmShellRows),
          vutmDishRows: "[]",
          vutmNozzleRows: "[]",
          vutmWallLossInReport: header.vutmWallLossInReport,
          tutmWallLossInReport: header.tutmWallLossInReport,
        }),
      });
      setVutmRowSaved((m) => ({ ...m, [idx]: true }));
      window.setTimeout(() => {
        setVutmRowSaved((m) => {
          const next = { ...m };
          delete next[idx];
          return next;
        });
      }, 2500);
      const row = vutmShellRows[idx];
      toast.success(
        `Saved ${row.componentType || row.componentId || `component row ${idx + 1}`}`,
      );
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  }

  // Per-row saved indicators for the Weld Scan and MPT testing-details
  // tables (same per-row persist pattern as saveVutmRow above).
  const [vwsRowSaved, setVwsRowSaved] = useState<Record<number, boolean>>({});
  const [vmptRowSaved, setVmptRowSaved] = useState<Record<number, boolean>>({});

  /**
   * Save ONE Weld Scan testing-details row: PUTs the full vwsDetailRows
   * JSON (all current in-form rows — nothing typed in any row is lost or
   * reverted). Requires the report header to exist (Step 1 saved at least
   * once), mirroring saveVutmRow.
   */
  async function saveVwsRow(idx: number) {
    if (!editingPipelineReportId) {
      toast.error("Save the report header first");
      return;
    }
    if (!vwsRows[idx]) return;
    setSaving(true);
    try {
      await apiFetch(`/api/pipeline-inspections/${editingPipelineReportId}`, {
        method: "PUT",
        body: JSON.stringify({ vwsDetailRows: JSON.stringify(vwsRows) }),
      });
      setVwsRowSaved((m) => ({ ...m, [idx]: true }));
      window.setTimeout(() => {
        setVwsRowSaved((m) => {
          const next = { ...m };
          delete next[idx];
          return next;
        });
      }, 2500);
      toast.success(`Saved weld scan row ${idx + 1}`);
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  }

  /**
   * Save ONE MPT testing-details row (same pattern — PUTs the full
   * vmptRows JSON column so every in-form row is persisted).
   */
  async function saveVmptRow(idx: number) {
    if (!editingPipelineReportId) {
      toast.error("Save the report header first");
      return;
    }
    if (!vmptRows[idx]) return;
    setSaving(true);
    try {
      await apiFetch(`/api/pipeline-inspections/${editingPipelineReportId}`, {
        method: "PUT",
        body: JSON.stringify({ vmptRows: JSON.stringify(vmptRows) }),
      });
      setVmptRowSaved((m) => ({ ...m, [idx]: true }));
      window.setTimeout(() => {
        setVmptRowSaved((m) => {
          const next = { ...m };
          delete next[idx];
          return next;
        });
      }, 2500);
      toast.success(`Saved MPT row ${idx + 1}`);
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  }

  // Per-group saved indicator for the Hardness joint-group tables.
  const [rleGroupSaved, setRleGroupSaved] = useState<Record<string, boolean>>({});

  /**
   * Save ONE hardness joint group: PUTs the full rleHardnessData blob
   * (instrument + summary + every group's current readings — nothing the
   * user typed in any group is lost or reverted). Requires the report
   * header to exist, mirroring saveVwsRow / saveVmptRow.
   */
  async function saveRleHardnessGroup(groupId: string) {
    if (!editingPipelineReportId) {
      toast.error("Save the report header first");
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/pipeline-inspections/${editingPipelineReportId}`, {
        method: "PUT",
        body: JSON.stringify({ rleHardnessData: JSON.stringify(rleHardness) }),
      });
      setRleGroupSaved((m) => ({ ...m, [groupId]: true }));
      window.setTimeout(() => {
        setRleGroupSaved((m) => {
          const next = { ...m };
          delete next[groupId];
          return next;
        });
      }, 2500);
      toast.success("Saved hardness joint group");
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  }

  // Longitudinal Wave (0°) probe rows — repeatable rows stored as the
  // vutmLwProbeRows JSON header field (same pattern as the Vessel Weld
  // Scan fixed 4-probe grid).
  function updateVutmLwProbe(idx: number, patch: Partial<VutmLwProbeEntry>) {
    const probes = parseVutmLwProbes(header.vutmLwProbeRows);
    probes[idx] = { ...probes[idx], ...patch };
    updateHeader("vutmLwProbeRows", JSON.stringify(probes));
  }

  function addVutmLwProbe() {
    const probes = parseVutmLwProbes(header.vutmLwProbeRows);
    probes.push({ frequency: "", probeSize: "", serialNo: "" });
    updateHeader("vutmLwProbeRows", JSON.stringify(probes));
  }

  function removeVutmLwProbe(idx: number) {
    const probes = parseVutmLwProbes(header.vutmLwProbeRows);
    if (probes.length <= 1) {
      // Keep at least one row — the grid is repeatable but never empty.
      updateHeader("vutmLwProbeRows", JSON.stringify([{ frequency: "", probeSize: "", serialNo: "" }]));
      return;
    }
    probes.splice(idx, 1);
    updateHeader("vutmLwProbeRows", JSON.stringify(probes));
  }

  // ─── TANK (STORAGE TANK) ROW OPERATIONS (TANK_*) ───
  // Testing-details rows live in local state and persist as the tank
  // JSON columns on save (no per-row API calls). Serial numbers are
  // auto-generated from the row index at render time. Tank UT
  // clock-position readings follow the same dynamic "Add Reading"
  // mechanics as the vessel clock rows; Minimum Measured Thickness is
  // derived at render time — never stored in local state.

  function addTdptRow() {
    setTdptRows((arr) => [...arr, { ...EMPTY_TANK_DETAIL_ROW }]);
  }

  function updateTdptRow(idx: number, patch: Partial<TankDetailRow>) {
    setTdptRows((arr) => {
      const next = [...arr];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  function removeTdptRow(idx: number) {
    setTdptRows((arr) => arr.filter((_, i) => i !== idx));
  }

  function addTmptRow() {
    setTmptRows((arr) => [...arr, { ...EMPTY_TANK_DETAIL_ROW }]);
  }

  function updateTmptRow(idx: number, patch: Partial<TankDetailRow>) {
    setTmptRows((arr) => {
      const next = [...arr];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  function removeTmptRow(idx: number) {
    setTmptRows((arr) => arr.filter((_, i) => i !== idx));
  }

  function addTwsRow() {
    setTwsRows((arr) => [...arr, { ...EMPTY_TANK_WELD_SCAN_ROW }]);
  }

  function updateTwsRow(idx: number, patch: Partial<TankWeldScanDetailRow>) {
    setTwsRows((arr) => {
      const next = [...arr];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  function removeTwsRow(idx: number) {
    setTwsRows((arr) => arr.filter((_, i) => i !== idx));
  }

  // Update one entry of the fixed 4-probe grid (Tank Weld Scan Testing
  // Parameters → Probe Details). The grid itself is structural — only
  // the frequency / probe size / serial number values change.
  function updateTwsProbe(idx: number, patch: Partial<VwsProbeEntry>) {
    const probes = parseVwsProbes(header.twsProbeDetails);
    probes[idx] = { ...probes[idx], ...patch };
    updateHeader("twsProbeDetails", JSON.stringify(probes));
  }

  function addTutmRow() {
    setTutmRows((arr) => [...arr, { ...EMPTY_TANK_UTM_ROW, c12: [""], c3: [""], c6: [""], c9: [""] }]);
  }

  function updateTutmRow(idx: number, patch: Partial<TankUtmRow>) {
    setTutmRows((arr) => {
      const next = [...arr];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  /**
   * Set the MOC on a tank component row. Switching to Carbon Steel
   * restricts Schedule to the exact client-specified B36.10 set — a
   * stored label outside it is cleared so the user selects again.
   * Other MOC values keep the existing free-text schedule behavior.
   * The Nominal Thickness is DERIVED for standard MOCs: it re-populates
   * from the effective chart when the (possibly re-resolved) size +
   * schedule still has a chart value, otherwise it clears so the manual
   * field takes over — never retains an outdated thickness.
   */
  function updateTutmMoc(idx: number, moc: string) {
    setTutmRows((arr) => {
      const cur = arr[idx];
      if (!cur) return arr;
      const schedule =
        /^carbon steel$/i.test(moc.trim()) &&
        cur.schedule !== "" &&
        !utmIsValidCsSchedule(cur.schedule)
          ? ""
          : cur.schedule;
      const chart = vutmEffectiveChart(moc);
      // Standard MOC (chart known): the Nominal Thickness is DERIVED —
      // re-populate when size + schedule still resolve, otherwise clear.
      // Custom/unknown MOC (no chart): the typed value is preserved.
      let nominal = cur.nominalThickness;
      if (chart) {
        const wt = cur.size && schedule
          ? vutmWtForChart(chart, cur.size, schedule)
          : null;
        nominal = wt !== null ? wt : "";
      }
      const next = [...arr];
      next[idx] = { ...cur, moc, schedule, nominalThickness: nominal };
      return next;
    });
  }

  /**
   * Set the Pipe Size on a tank component row (chart-driven, same rules
   * as the Vessel UT rows): for a standard MOC a schedule that has no
   * chart value for the new size is cleared and the Nominal Thickness
   * AUTO-POPULATES from the effective chart (or clears when nothing
   * resolves — never retains an outdated thickness). Rows with a
   * Custom/unknown MOC (no effective chart) keep their typed values —
   * only the size changes. Clearing the size clears schedule + nominal.
   */
  function updateTutmSize(idx: number, size: string) {
    setTutmRows((arr) => {
      const cur = arr[idx];
      if (!cur) return arr;
      const chart = vutmEffectiveChart(cur.moc);
      if (!chart) {
        // No effective chart (Custom / unknown MOC): manual ownership —
        // schedule and nominal stay exactly as typed.
        const next = [...arr];
        next[idx] = { ...cur, size };
        return next;
      }
      const valid = vutmSchedulesForChart(chart, size);
      const schedule = size && valid.some((s) => vutmScheduleMatches(s, cur.schedule))
        ? cur.schedule
        : "";
      const wt = size && schedule ? vutmWtForChart(chart, size, schedule) : null;
      const next = [...arr];
      next[idx] = { ...cur, size, schedule, nominalThickness: wt !== null ? wt : "" };
      return next;
    });
  }

  /**
   * Set the Schedule on a tank component row (standard-MOC dropdown): the
   * Nominal Thickness AUTO-POPULATES from the effective chart; a schedule
   * without a chart value clears the thickness (the manual-entry field
   * takes over). Clearing the schedule clears the derived thickness.
   */
  function updateTutmSchedule(idx: number, schedule: string) {
    setTutmRows((arr) => {
      const cur = arr[idx];
      if (!cur) return arr;
      const chart = vutmEffectiveChart(cur.moc);
      const wt = chart && cur.size && schedule
        ? vutmWtForChart(chart, cur.size, schedule)
        : null;
      const next = [...arr];
      next[idx] = { ...cur, schedule, nominalThickness: wt !== null ? wt : "" };
      return next;
    });
  }

  /** Update one reading of a clock-position group on a tank row. */
  function updateTutmClockSpot(
    idx: number,
    clock: VutmClockKey,
    spotIdx: number,
    value: string,
  ) {
    setTutmRows((arr) => {
      const cur = arr[idx];
      if (!cur) return arr;
      const spots = [...cur[clock]];
      spots[spotIdx] = value;
      const nextRow = { ...cur, [clock]: spots };
      const next = [...arr];
      next[idx] = nextRow;
      return next;
    });
  }

  /** Append one more reading slot to a clock position (no limit). */
  function addTutmReading(idx: number, clock: VutmClockKey) {
    setTutmRows((arr) => {
      const cur = arr[idx];
      if (!cur) return arr;
      const nextRow = { ...cur, [clock]: [...cur[clock], ""] };
      const next = [...arr];
      next[idx] = nextRow;
      return next;
    });
  }

  /**
   * Remove one reading slot from a clock position. The LAST remaining
   * slot cannot be removed — every position always keeps one input.
   */
  function removeTutmReading(idx: number, clock: VutmClockKey, spotIdx: number) {
    setTutmRows((arr) => {
      const cur = arr[idx];
      if (!cur) return arr;
      if (cur[clock].length <= 1) return arr;
      const spots = cur[clock].filter((_, i) => i !== spotIdx);
      const nextRow = { ...cur, [clock]: spots };
      const next = [...arr];
      next[idx] = nextRow;
      return next;
    });
  }

  function removeTutmRow(idx: number) {
    setTutmRows((arr) => arr.filter((_, i) => i !== idx));
  }

  // Longitudinal Wave (0°) probe rows — repeatable rows stored as the
  // tutmLwProbeRows JSON header field (same pattern as the Vessel UT
  // probe grid, on the tank's own column).
  function updateTutmLwProbe(idx: number, patch: Partial<VutmLwProbeEntry>) {
    const probes = parseVutmLwProbes(header.tutmLwProbeRows);
    probes[idx] = { ...probes[idx], ...patch };
    updateHeader("tutmLwProbeRows", JSON.stringify(probes));
  }

  function addTutmLwProbe() {
    const probes = parseVutmLwProbes(header.tutmLwProbeRows);
    probes.push({ frequency: "", probeSize: "", serialNo: "" });
    updateHeader("tutmLwProbeRows", JSON.stringify(probes));
  }

  function removeTutmLwProbe(idx: number) {
    const probes = parseVutmLwProbes(header.tutmLwProbeRows);
    if (probes.length <= 1) {
      // Keep at least one row — the grid is repeatable but never empty.
      updateHeader("tutmLwProbeRows", JSON.stringify([{ frequency: "", probeSize: "", serialNo: "" }]));
      return;
    }
    probes.splice(idx, 1);
    updateHeader("tutmLwProbeRows", JSON.stringify(probes));
  }

  // ─── SAVE DRAFT (saves header + custom columns without navigating) ───
  async function saveDraft() {
    if (header.reportType === "PIPELINE_THICKNESS") {
      setHeader((h) => ({ ...h, customColumns: JSON.stringify(customColumns) }));
    } else if (
      header.reportType === "PIPELINE_DPT" ||
      header.reportType === "VESSEL_DPT"
    ) {
      setHeader((h) => ({ ...h, dptCustomColumns: JSON.stringify(dptCustomColumns) }));
    } else if (header.reportType === "PIPELINE_MPT") {
      setHeader((h) => ({ ...h, mptCustomColumns: JSON.stringify(mptCustomColumns) }));
    }
    if (isEdit) {
      await saveHeader();
    } else {
      // For new reports, save header (creates the report)
      await saveHeader();
    }
    toast.success("Draft saved");
  }

  // ---------- RENDER ----------
  if (loading) {
    return (
      <div className="p-8 text-muted-foreground flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading report...
      </div>
    );
  }

  // Block editing if the report is in a state that doesn't allow edits.
  // Employees can only edit Draft / Returned for Revision / Changes Pending Review
  // (the latter happens after they click "Start New Revision" on an Approved report).
  // Admins can edit anything.
  if (isEdit && reportStatus) {
    const isAdmin = user?.dashboardRole === "ADMIN";
    const editableStatuses = ["Draft", "Returned for Revision", "Changes Pending Review"];
    if (!isAdmin && !editableStatuses.includes(reportStatus)) {
      return (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Report is in "{reportStatus}" state</AlertTitle>
          <AlertDescription>
            This report is currently in the approval workflow and can't be edited directly.
            {reportStatus === "Submitted for Review" && " Wait for the admin to approve or return it."}
            {reportStatus === "Approved" && " Use the \"Start New Revision\" button on the detail page to create a new revision that needs admin approval."}
          </AlertDescription>
        </Alert>
      );
    }
  }

  // Type-specific labels
  const typeInfo = REPORT_TYPE_INFO[header.reportType];

  return (
    <div className="space-y-4">
      <div className="sticky top-0 z-40 bg-background/95 backdrop-blur pb-2 border-b">
        <Button variant="ghost" size="sm" onClick={() => setView("pipeline-reports")}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to list
        </Button>
        <div className="mt-2 flex items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">
            {isEdit ? `Edit Report ${header.reportNumber}` : typeInfo.formHeading}
          </h1>
          <Badge variant="outline" className={typeInfo.accent}>
            {typeInfo.shortLabel}
          </Badge>
        </div>
      </div>

      {/* ─── Step indicator ───
          3 steps: Report Details → Inspection Findings → Findings & Photos
          (Engineering Drawings are part of Step 1 for report types that use
          them). The RLA report walks 4 steps — Remanent Life Calculation is
          its step 3.
      */}
      <div className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 flex-wrap">
        {/* Clickable step indicator (client request): jump directly to any
            step — entered data stays in state; the RLA report keeps its
            extra Remanent Life Calculation step. */}
        <ClickableSteps
          steps={IS_RLA
            ? [
                { num: 1, label: "Report Details" },
                { num: 2, label: "Inspection Findings" },
                { num: 3, label: "Remnant Life Calculation" },
                { num: 4, label: "Findings & Photos" },
              ]
            : [
                { num: 1, label: "Report Details" },
                { num: 2, label: "Inspection Findings" },
                { num: 3, label: "Findings & Photos" },
              ]}
          step={step}
          onSelect={(n) => setStep(n as 1 | 2 | 3 | 4)}
        />
        <span className="ml-auto text-xs text-muted-foreground">
          Step {step} of {totalSteps} — {step === 1 ? "Report Details" : step === 2 ? "Inspection Findings" : step === 3 && IS_RLA ? "Remnant Life Calculation" : "Findings & Photos"}
        </span>
      </div>


      {/* ─── RLA FIXED LOGO BANNER ───
          Shown on EVERY wizard page of an RLA (RLE) form — from the initial
          render (blank report header) through filling, saved drafts and
          reopened reports. The two boxes carry the FIXED assets from
          src/lib/rla-logos.ts (TQ Cert – A TATA Enterprise LEFT, TÜV INDIA
          RIGHT), served by /api/rla/logos/... — the same files the PDF and
          Word generators print. NOT the client-logo upload/mapping
          endpoints, and NOT derived from the selected client or plant:
          changing either can never alter these logos, and neither the
          ArunTech service logo nor any dynamic client-logo mapping can
          override them. */}
      {IS_RLA && (
        <div className="mb-4 flex items-center justify-between">
          <div
            className="flex items-center justify-center border border-zinc-300 overflow-hidden bg-white"
            style={{ width: "140px", height: "70px" }}
          >
            <AuthImage
              src="/api/rla/logos/rla-company-tq-cert.png"
              alt="TQ Cert – A TATA Enterprise"
              className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain"
            />
          </div>
          <div
            className="flex items-center justify-center border border-zinc-300 overflow-hidden bg-white"
            style={{ width: "140px", height: "70px" }}
          >
            <AuthImage
              src="/api/rla/logos/rla-client-tuv-india.png"
              alt="TÜV INDIA"
              className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain"
            />
          </div>
        </div>
      )}

      {/* ═══ STEP 1: HEADER ═══ */}
      {step === 1 && (
      <>
      {/*
          Non-RLA banner (inside step 1): Aruntech logo fixed on the LEFT,
          selected client's logo on the RIGHT. For RLA the fixed banner
          above replaces it on every step.
      */}
      {!IS_RLA && (
      <div className="mb-4 flex items-center justify-between">
        <div
          className="flex items-center justify-center border border-zinc-300 overflow-hidden bg-white"
          style={{ width: "140px", height: "70px" }}
        >
          <AuthImage
            src="/api/settings/service-logo"
            alt="Aruntech Logo"
            className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain"
          />
        </div>
        <div
          className="flex items-center justify-center border border-zinc-300 overflow-hidden bg-white"
          style={{ width: "140px", height: "70px" }}
        >
          {(() => {
            const selectedClient = clients.find((c) => c.id === header.clientId);
            if (!selectedClient) {
              return (
                <span className="text-[10px] text-zinc-500 text-center">
                  Select a client<br />to preview logo
                </span>
              );
            }
            // 1) Static map (currently empty — clean slate).
            // 2) Per-client DB-uploaded logoPath.
            // 3) Placeholder — never another company's logo.
            const mappedLogoFile = resolveClientLogo(selectedClient.name);
            if (mappedLogoFile) {
              return (
                <AuthImage
                  src={`/api/client-logo/${mappedLogoFile}`}
                  alt={`${selectedClient.name} Logo`}
                  className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain"
                />
              );
            } else if (selectedClient.logoPath) {
              return (
                <AuthImage
                  src={`/api/clients/${selectedClient.id}/logo`}
                  alt={`${selectedClient.name} Logo`}
                  className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain"
                />
              );
            } else {
              return (
                <span className="text-[10px] text-zinc-500 text-center">
                  {selectedClient.name.slice(0, 24)}<br />Client Logo
                </span>
              );
            }
          })()}
        </div>
      </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Report Header</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-2">
            <Label>Report Number *</Label>
            <Input
              value={header.reportNumber}
              onChange={(e) => updateHeader("reportNumber", e.target.value.toUpperCase())}
              placeholder="e.g. PIP/001 — type your own report number"
            />
          </div>
          <div className="space-y-2">
            <Label>Client *</Label>
            <Select value={header.clientId} onValueChange={onClientChange}>
              <SelectTrigger><SelectValue placeholder="Select client" /></SelectTrigger>
              <SelectContent>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Plant Location *</Label>
            <Select
              value={header.plantId}
              onValueChange={(v) => updateHeader("plantId", v)}
              disabled={!header.clientId}
            >
              <SelectTrigger><SelectValue placeholder="Select plant" /></SelectTrigger>
              <SelectContent>
                {plantsForClient.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name} {p.location ? `· ${p.location}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Unit Name</Label>
            <SuggestInput
              field="unitName"
              value={header.inspectionArea}
              onChange={(v) => updateHeader("inspectionArea", v)}
              placeholder="e.g. Top Pipe Rack, West Side"
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label>{IS_VESSEL_REPORT ? "Equipment / Vessel Description" : IS_TANK_REPORT ? "Equipment / Tank Description" : "Pipeline Description"}</Label>
            <SuggestInput
              field="equipmentDescription"
              value={header.pipelineDescription}
              onChange={(v) => updateHeader("pipelineDescription", v)}
              placeholder={
                IS_VESSEL_REPORT
                  ? "e.g. V-311 Final Separator, nozzle welds"
                  : IS_TANK_REPORT
                    ? "e.g. Storage Tank T-101, shell course welds"
                    : "e.g. 2-inch water pipeline, top pipe rack, west side"
              }
            />
          </div>
          <div className="space-y-2">
            <Label>{IS_VESSEL_REPORT || IS_TANK_REPORT ? "Equipment Identification No." : "Pipeline Identification No."}</Label>
            <SuggestInput
              field="identificationNo"
              value={header.pipelineIdentificationNumber}
              onChange={(v) => updateHeader("pipelineIdentificationNumber", v)}
              placeholder={IS_VESSEL_REPORT ? "Equipment / tag number" : IS_TANK_REPORT ? "Equipment / tank tag number" : "PID line number"}
            />
          </div>
          {/* Isometric Drawing No. field removed per client request — the
              header state still carries isometricDrawingNumber so existing
              saved report data is preserved, but it is no longer collected
              or displayed anywhere in the form, preview or PDF. */}
          <div className="space-y-2">
            <Label>Material of Construction (MOC)</Label>
            {IS_VESSEL_UTM ? (
              <>
                {/* VESSEL_UTM: exactly three options. "Custom" enables a
                    manual material-name input; Carbon Steel / Stainless
                    Steel are dropdown-only (no manual typing) and select
                    the chart that drives the Schedule dropdowns. Legacy
                    stored grades show as Custom with their saved text. */}
                <Select
                  value={
                    headerMocCustom
                      ? "Custom"
                      : header.materialOfConstruction === "Carbon Steel" ||
                          header.materialOfConstruction === "Stainless Steel"
                        ? header.materialOfConstruction
                        : header.materialOfConstruction
                          ? "Custom"
                          : ""
                  }
                  onValueChange={(v) => {
                    if (v === "Custom") {
                      // Keep a previously entered custom material name;
                      // clear a standard selection so typing starts fresh.
                      if (
                        header.materialOfConstruction === "Carbon Steel" ||
                        header.materialOfConstruction === "Stainless Steel"
                      ) {
                        updateHeader("materialOfConstruction", "");
                      }
                      setHeaderMocCustom(true);
                    } else {
                      setHeaderMocCustom(false);
                      updateHeader("materialOfConstruction", v);
                    }
                  }}
                >
                  <SelectTrigger><SelectValue placeholder="Select MOC" /></SelectTrigger>
                  <SelectContent>
                    {VUTM_MOC_OPTIONS.map((m) => (
                      <SelectItem key={m} value={m}>{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {((headerMocCustom ||
                  (header.materialOfConstruction &&
                    header.materialOfConstruction !== "Carbon Steel" &&
                    header.materialOfConstruction !== "Stainless Steel"))) && (
                  <Input
                    value={header.materialOfConstruction}
                    onChange={(e) => {
                      setHeaderMocCustom(true);
                      updateHeader("materialOfConstruction", e.target.value);
                    }}
                    placeholder="Enter material name (e.g. SA516 Gr70)"
                  />
                )}
              </>
            ) : (
              <Select
                value={header.materialOfConstruction}
                onValueChange={(v) => updateHeader("materialOfConstruction", v)}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MOC_OPTIONS.map((m) => (
                    <SelectItem key={m} value={m}>{m}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="space-y-2">
            <Label>Applicable Standard</Label>
            {/* Asset-specific Applicable Standard dropdown (Piping / Vessel /
                Tank × UT / DPT / MPT): exactly the two predefined standards
                of the applicable reference row (governing procedure code +
                ASME Sec-V article) plus "Custom / Other", which reveals a
                text input stored verbatim and printed in the report and PDF.
                No Examination Standard field exists anywhere — the Sec-V
                article is reachable only as the second option here. The
                Standard Edition dropdown beside it stays fully independent. */}
            <DptSelectControl
              value={header.applicableStandard}
              onChange={(v) => updateHeader("applicableStandard", v)}
              options={applicableStandardFor(header.reportType)
                ? [applicableStandardFor(header.reportType), secvArticleFor(header.reportType)].filter(Boolean)
                : []}
              placeholder="Select standard"
              customLabel="Custom / Other"
            />
          </div>
          <div className="space-y-2">
            <Label>Standard Edition</Label>
            {/* Select with a Custom option: picking Custom reveals a separate
                text input for the edition. The stored value is the typed
                edition itself — never the word "Custom" — and it flows
                straight into the report preview and downloaded PDF. A saved
                value that is not a preset edition opens in Custom mode. */}
            <DptSelectControl
              value={header.standardEdition}
              onChange={(v) => updateHeader("standardEdition", v)}
              options={EDITIONS}
              placeholder="Select edition"
            />
          </div>
          <div className="space-y-2">
            <Label>From Date</Label>
            <Input
              type="date"
              value={header.fromDate}
              onChange={(e) => updateHeader("fromDate", e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label>To Date</Label>
            <Input
              type="date"
              value={header.toDate}
              onChange={(e) => {
                updateHeader("toDate", e.target.value);
                if (header.fromDate && e.target.value < header.fromDate) {
                  toast.error("To Date cannot be earlier than From Date");
                }
              }}
            />
          </div>
        </CardContent>
      </Card>

      {/* DPT procedure / consumable details have been moved to Step 3
          (Inspection Findings) — they belong with the inspection data,
          not with the report header. */}

      {/* ─── Primary Inspection Photo ───
          Uses the PrimaryPhotoUploader component which ALWAYS shows the
          upload area (drag-and-drop + click). There is no large warning
          box blocking the upload section.
          
          If the report header hasn't been saved yet when the user picks
          a file, the upload handler auto-saves the header in the
          background and then uploads the photo automatically — so the
          user can fill in the header fields and upload the photo in one
          smooth action.
          
          After a successful upload, the component transitions to the
          preview state showing the image + Replace / Remove buttons.
      */}
      {header.reportType === "RLE" && (
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Type className="h-4 w-4" />
            First-Page Title Boxes & Reference Diagram
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Box 1 — Equipment Name</Label>
            <RichTextArea value={rleSiteObs.frontCaption1} rows={2}
              placeholder="Equipment Name — bold, italic, colour, gold highlighting and alignment all supported"
              onChange={(v) => setRleSiteObs((st) => ({ ...st, frontCaption1: v }))} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Box 2 — Equipment Description / Title</Label>
            <RichTextArea value={rleSiteObs.frontCaption2} rows={2}
              placeholder="Equipment description / title — formatted independently of Box 1"
              onChange={(v) => setRleSiteObs((st) => ({ ...st, frontCaption2: v }))} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Reference diagram image layout</Label>
            <div className="flex items-center gap-2">
              {(["LANDSCAPE", "PORTRAIT"] as const).map((opt) => (
                <button key={opt} type="button"
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium ${(header.rleFrontImageLayout || "LANDSCAPE") === opt ? "border-amber-600 bg-amber-50 text-amber-800" : "border-zinc-300 bg-white text-zinc-600"}`}
                  onClick={() => setHeader((h) => ({ ...h, rleFrontImageLayout: opt }))}>
                  {opt === "LANDSCAPE" ? "Landscape (wide)" : "Portrait (tall)"}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Both title boxes keep the exact width of the diagram container, stay centred with
              centre-aligned text and grow in height with the entered text. The diagram is fitted
              inside the fixed standard container for the selected orientation — never stretched or cropped.
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            The RLA first page prints the header, these two bordered title boxes directly above the
            reference diagram, the diagram, the Reviewed By / Approved By sign-off and the footer.
          </p>
        </CardContent>
      </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Camera className="h-4 w-4" />
            Primary Inspection Photo
          </CardTitle>
        </CardHeader>
        <CardContent>
          <PrimaryPhotoUploader
            reportId={editingPipelineReportId}
            primaryPhotoPath={header.primaryPhotoPath}
            onPhotoChange={(path) => setHeader((h) => ({ ...h, primaryPhotoPath: path }))}
            onSaveHeader={saveHeader}
            savingHeader={saving}
            headerValid={
              !!header.reportNumber.trim() && !!header.clientId && !!header.plantId
            }
          />
        </CardContent>
      </Card>

      </>
      )} {/* end step 1 — header + primary photo */}

      {/* ═══ ENGINEERING DRAWINGS (part of Step 1 for report types that use them) ═══
          Shown on Step 1 for Piping Thickness / Visual / Condition and
          Vessel UT / Tank UT reports.
          DPT / MPT / Weld Scan do NOT have engineering drawings.
          Each uploaded drawing becomes one or more full pages in the final PDF
          (images = 1 page each, PDFs are rasterized page-by-page), appearing
          between the report header and the measurement table.
      */}
      {step === 1 && INCLUDES_DRAWINGS && (
      <>
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <PenTool className="h-4 w-4" />
                {/* UT thickness reports head the section "UT Drawings";
                    Visual / Condition keep "Engineering Drawings". */}
                {header.reportType === "PIPELINE_THICKNESS" ||
                  header.reportType === "VESSEL_UTM" ||
                  header.reportType === "TANK_UTM"
                  ? "UT Drawings"
                  : "Engineering Drawings"}
              </CardTitle>
            </div>
            <div className="flex gap-2">
              <label className="cursor-pointer">
                <input
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) handleDrawingUpload(e.target.files);
                    e.target.value = "";
                  }}
                />
                <Button size="sm" asChild disabled={!editingPipelineReportId}>
                  <span>
                    <Plus className="mr-1 h-4 w-4" /> Add Drawing
                  </span>
                </Button>
              </label>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {!editingPipelineReportId && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
              Save the report header first (Step 1) to enable drawing uploads.
            </p>
          )}
          {editingPipelineReportId && drawings.length === 0 && (
            <div
              className="border-2 border-dashed border-zinc-300 rounded-md p-6 text-center cursor-pointer hover:border-amber-400 transition-colors"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files) handleDrawingUpload(e.dataTransfer.files);
              }}
              onClick={() => {
                const input = document.createElement("input");
                input.type = "file";
                input.accept = ".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf";
                input.multiple = true;
                input.onchange = (e) => {
                  const t = e.target as HTMLInputElement;
                  if (t.files) handleDrawingUpload(t.files);
                };
                input.click();
              }}
            >
              <PenTool className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
              <p className="text-sm text-muted-foreground">
                Drag and drop drawing files here, or click to select
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                PNG · JPG · JPEG · WEBP · PDF — up to 50 MB each
              </p>
            </div>
          )}
          {drawings.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {drawings.map((drawing, idx) => {
                const ext = (drawing.fileExtension || "").toLowerCase();
                const isImage = [".png", ".jpg", ".jpeg", ".webp"].includes(ext);
                const isPdf = ext === ".pdf";
                return (
                  <div
                    key={idx}
                    className={`border rounded-md overflow-hidden relative ${
                      drawing.uploadStatus === "error"
                        ? "border-red-300 bg-red-50"
                        : drawing.uploadStatus === "uploading"
                          ? "border-amber-300 bg-amber-50"
                          : "border-zinc-200"
                    }`}
                  >
                    <div className="relative aspect-square bg-zinc-100 flex items-center justify-center">
                      {isImage && drawing.previewUrl ? (
                        <img
                          src={drawing.previewUrl}
                          alt={drawing.title}
                          className="w-full h-full object-contain"
                          onError={(e) => {
                            (e.target as HTMLImageElement).style.display = "none";
                          }}
                        />
                      ) : isPdf ? (
                        <div className="flex flex-col items-center text-muted-foreground">
                          <FileText className="h-12 w-12" />
                          <span className="text-xs mt-1">PDF Document</span>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center text-muted-foreground">
                          <ImageIcon className="h-12 w-12" />
                          <span className="text-xs mt-1">{ext.toUpperCase().replace(".", "")}</span>
                        </div>
                      )}
                      {drawing.uploadStatus === "uploading" && (
                        <div className="absolute inset-0 bg-white/70 flex items-center justify-center">
                          <Loader2 className="h-6 w-6 animate-spin text-amber-600" />
                        </div>
                      )}
                      <button
                        onClick={(e) => { e.stopPropagation(); removeDrawing(idx); }}
                        className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 hover:bg-red-700 z-10"
                        title="Remove drawing"
                        disabled={drawing.uploadStatus === "uploading"}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="p-2">
                      {/* The drawing number is ALWAYS displayed — the caption
                          never replaces it (exactly what the PDF prints):
                            no caption  → "Drawing 1"
                            caption     → "Drawing 1 – Pipeline Layout" */}
                      <div
                        className="text-xs font-semibold truncate"
                        title={`Drawing ${idx + 1}${(drawing.caption ?? "").trim() ? ` – ${(drawing.caption ?? "").trim()}` : ""}`}
                      >
                        {`Drawing ${idx + 1}${(drawing.caption ?? "").trim() ? ` – ${(drawing.caption ?? "").trim()}` : ""}`}
                      </div>
                      {/* Editable caption — shown alongside the automatic
                          drawing number in the exported PDF (persisted
                          immediately). */}
                      <Input
                        className="mt-1 h-7 text-xs"
                        value={drawing.caption ?? ""}
                        onChange={(e) => updateDrawingCaption(idx, e.target.value)}
                        placeholder="Caption (e.g. Pipeline Layout)"
                        aria-label={`Caption for drawing ${idx + 1}`}
                        disabled={drawing.uploadStatus === "uploading"}
                      />
                      <div className="mt-1 text-[10px] text-muted-foreground truncate">
                        {drawing.fileName}
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[10px]">
                        <span className="uppercase text-muted-foreground">{ext.replace(".", "")}</span>
                        {drawing.fileSize ? (
                          <span className="text-muted-foreground">{Math.round(drawing.fileSize / 1024)} KB</span>
                        ) : null}
                      </div>
                      {drawing.uploadStatus === "error" && (
                        <div className="mt-1 text-[10px] text-red-700" title={drawing.errorMessage}>
                          Upload failed
                        </div>
                      )}
                      {drawing.uploadStatus === "uploaded" && drawing.drawingNumber && (
                        <div className="mt-1 text-[10px] text-emerald-700 truncate">
                          {drawing.drawingNumber}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              {/* Add more tile */}
              <label className="cursor-pointer">
                <input
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) handleDrawingUpload(e.target.files);
                    e.target.value = "";
                  }}
                />
                <div className="border-2 border-dashed border-zinc-300 rounded-md aspect-square flex flex-col items-center justify-center text-muted-foreground hover:border-amber-400 hover:text-amber-700 transition-colors">
                  <Plus className="h-6 w-6" />
                  <span className="text-xs mt-1">Add more</span>
                </div>
              </label>
            </div>
          )}
        </CardContent>
      </Card>


      </>
      )} {/* end engineering drawings (part of step 1) */}

      {/* Step 1 navigation (after header + photo + drawings) */}
      {step === 1 && (
      <div className="flex flex-wrap items-center gap-2 sticky bottom-0 z-40 bg-background/95 backdrop-blur border-t pt-2 mt-2">
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        <Button onClick={proceedToNext} disabled={saving}>
          Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>
      )}

      {/* ═══ STEP 2: INSPECTION FINDINGS — type-specific ═══
          • PIPELINE_THICKNESS → measurement table (11 columns + custom)
          • PIPELINE_VISUAL    → visual inspection observations (rows)
          • PIPELINE_CONDITION → condition assessment form (single-instance fields)
      */}
      {step === 2 && header.reportType === "PIPELINE_THICKNESS" && (
      <>
      {/* ════════════════════════════════════════════════════════════════
          MULTI-THICKNESS-TABLE RENDERER
          ───────────────────────────────────────────────────────────────
          One Card per entry in `thicknessTables`. The first entry is
          always the "default" primary table (id="default"); additional
          entries are tables the user added via "+ Add Another Thickness
          Table".

          Each table card has:
            • An editable label (the table heading)
            • "Add Row" (adds to THIS table only)
            • "Save Table" (saves every row in this table + config)
            • "Delete Table" (disabled for the primary table;
              confirmation required otherwise)
            • The standard 11-column measurement table, filtered to rows
              whose `tableGroup === table.id`

          Custom columns and bulk row-deletion are global (per-report),
          not per-table — they appear in a separate toolbar above all the
          table cards.
      ════════════════════════════════════════════════════════════════ */}

      {/* Global toolbar for cross-table actions */}
      <Card className="mb-4">
        <CardContent className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div className="flex gap-2">
            <Button onClick={deleteSelectedRows} size="sm" variant="outline" className="text-red-600"
              disabled={selectedRowIdxs.size === 0}>
              <Trash2 className="mr-1 h-4 w-4" /> Delete Selected ({selectedRowIdxs.size})
            </Button>
            <Button onClick={addCustomColumn} size="sm" variant="outline">
              <Columns3 className="mr-1 h-4 w-4" /> Add Column
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Render one Card per thickness table */}
      {thicknessTables.map((table, tableIdx) => {
        // Filter rows belonging to THIS table, preserving the global
        // row index so state operations (updateRow/saveRow/etc.) still
        // target the correct row.
        const rowsInThisTable = rows
          .map((r, i) => ({ row: r, idx: i }))
          .filter((x) => x.row.tableGroup === table.id);
        const isPrimary = table.id === DEFAULT_TABLE_ID;

        return (
        <Card key={table.id} className="mb-6">
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <div className="flex-1">
              {/* Automatic numbering preview — shows the user how this
                  table will be numbered in the review page and PDF.
                  The number (7.N) is derived from the table's position
                  in the ordered list, so it updates automatically when
                  tables are added, deleted, or reordered. */}
              <div className="mb-1 text-xs font-medium text-emerald-700">
                Section 7.{tableIdx + 1} — appears in report as:
                <span className="ml-1 font-bold">
                  {thicknessTableHeading(tableIdx + 1, table.label || `(empty label)`)}
                </span>
              </div>
              {/* Editable table label — the heading the user sees on
                  this card and in the review/PDF. */}
              <Input
                className="h-9 text-base font-semibold"
                value={table.label}
                onChange={(e) => renameThicknessTable(table.id, e.target.value)}
                placeholder={`Thickness Pipeline Table ${tableIdx + 1}`}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => addRow(table.id)} size="sm">
                <Plus className="mr-1 h-4 w-4" /> Add Row
              </Button>
              <Button
                onClick={() => saveThicknessTable(table.id)}
                size="sm"
                variant="outline"
                disabled={saving}
              >
                {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}
                Save Table
              </Button>
              {!isPrimary && (
                <Button
                  onClick={() => deleteThicknessTable(table.id)}
                  size="sm"
                  variant="outline"
                  className="text-red-600"
                  disabled={saving}
                >
                  <Trash2 className="mr-1 h-4 w-4" /> Delete Table
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-zinc-800">
                <tr>
                  {/* Test Point — FIRST column (renamed from "Point No",
                      per the client's correction; same stored pointNo data) */}
                  <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 70 }}>Test Point</th>
                  <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 40 }}>
                    <input
                      type="checkbox"
                      checked={rowsInThisTable.length > 0 && rowsInThisTable.every((x) => selectedRowIdxs.has(x.idx))}
                      onChange={() => toggleSelectAllInTable(table.id)}
                      className="cursor-pointer"
                    />
                  </th>
                  <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 50 }}>Dia mm<br />(inch)</th>
                  <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 60 }}>Pipe<br />Sch.</th>
                  <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 55 }}>Nom.<br />THK.</th>
                  <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 70 }}>Comp.<br />Type</th>
                  {/* One common heading over the four clock-position readings */}
                  <th colSpan={4} className="border border-[#9ca3af] px-2 py-2 text-center align-middle">Readings (mm)</th>
                  <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 75 }}>
                    Observed<br />Min. THK.
                  </th>
                  {/* Wall Loss (%) — same calculation and display style as
                      the Vessel / Tank tables: ((nominal − min) / nominal)
                      × 100 via the shared vutm helpers, derived live from
                      the saved nominal thickness and readings. */}
                  <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 70 }}>Wall<br />Loss (%)</th>
                  <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 200 }}>Findings / Comments</th>
                  {customColumns.map((cc) => (
                    <th key={cc.id} rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 80 }}>
                      <div className="flex items-center gap-1">
                        <span>{cc.name}</span>
                        {cc.unit && <span className="text-[9px] opacity-70">({cc.unit})</span>}
                        <button onClick={() => deleteCustomColumn(cc.id)} className="ml-1 text-red-300 hover:text-red-100" title={`Delete "${cc.name}" column`}>
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    </th>
                  ))}
                  <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 80 }}>Actions</th>
                </tr>
                <tr>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 70 }}>
                    <div className="flex flex-col items-center">
                      <span>12 O'clock</span>
                      <span>North</span>
                    </div>
                  </th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 70 }}>
                    <div className="flex flex-col items-center">
                      <span>3 O'clock</span>
                      <span>East</span>
                    </div>
                  </th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 70 }}>
                    <div className="flex flex-col items-center">
                      <span>6 O'clock</span>
                      <span>South</span>
                    </div>
                  </th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 70 }}>
                    <div className="flex flex-col items-center">
                      <span>9 O'clock</span>
                      <span>West</span>
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rowsInThisTable.length === 0 && (
                  <tr>
                    <td colSpan={12 + customColumns.length} className="text-center py-6 text-muted-foreground border border-zinc-300">
                      No rows yet.
                    </td>
                  </tr>
                )}
                {rowsInThisTable.map(({ row, idx }) => {
                  const nominalMissing = row.nominalThicknessMm === null;
                  // Disable move-up if this is the first row in this table
                  // (rows in other tables don't count).
                  const localPos = rowsInThisTable.findIndex((x) => x.idx === idx);
                  const canMoveUp = localPos > 0;
                  const canMoveDown = localPos < rowsInThisTable.length - 1 && localPos >= 0;
                  return (
                    <tr key={idx} className="hover:bg-muted/30">
                      {/* Test Point — FIRST column (renamed from Point No;
                          same stored pointNo value, no duplicate column) */}
                      <td className="border border-zinc-300 p-1 text-center">
                        <Input
                          className="h-8 text-xs text-center"
                          value={row.pointNo}
                          onChange={(e) => updateRow(idx, { pointNo: e.target.value })}
                        />
                      </td>
                      {/* Row selection checkbox */}
                      <td className="border border-zinc-300 p-1 text-center">
                        <input
                          type="checkbox"
                          checked={selectedRowIdxs.has(idx)}
                          onChange={() => toggleRowSelection(idx)}
                          className="cursor-pointer"
                        />
                      </td>
                      {/* Col 1: Dia mm (inch) — dropdown; the item labels
                          carry the chart's outside diameter (auto-derived
                          from the same chart as the wall thicknesses) plus
                          the fraction-formatted NPS. "Clear selection"
                          removes a wrong pick (schedule + nominal clear
                          with it). */}
                      <td className="border border-zinc-300 p-1 text-center">
                        <Select
                          value={row.pipeSizeInch}
                          onValueChange={(v) =>
                            updateRow(idx, v === SELECT_CLEAR
                              ? { pipeSizeInch: "", pipeSchedule: "" }
                              : { pipeSizeInch: v })
                          }
                        >
                          <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select size" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value={SELECT_CLEAR} className="text-muted-foreground">
                              — Clear selection —
                            </SelectItem>
                            {sizes.map((s) => (
                              <SelectItem key={s} value={s}>{pipeDiaDisplay(s)}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>
                      {/* Col 2: Pipe Schedule — dropdown, filtered to the
                          chart columns available for the selected size;
                          "Clear selection" removes a wrong pick (the
                          auto-derived nominal thickness clears with it). */}
                      <td className="border border-zinc-300 p-1 text-center">
                        <Select
                          value={row.pipeSchedule}
                          onValueChange={(v) => updateRow(idx, { pipeSchedule: v === SELECT_CLEAR ? "" : v })}
                        >
                          <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select schedule" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value={SELECT_CLEAR} className="text-muted-foreground">
                              — Clear selection —
                            </SelectItem>
                            {schedulesForRow(row.pipeSizeInch).map((s) => (
                              <SelectItem key={s} value={s}>{pipeScheduleLabel(s)}</SelectItem>
                            ))}
                            {/* A row saved with a schedule the chart does
                                not list keeps it visible (read-only) — the
                                thickness column shows UNSUPPORTED. */}
                            {!schedulesForRow(row.pipeSizeInch).includes(row.pipeSchedule) && (
                              <SelectItem disabled value={row.pipeSchedule}>
                                {row.pipeSchedule} (not in chart)
                              </SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                      </td>
                      {/* Col 3: Nominal Thickness — auto-computed */}
                      <td className="border border-zinc-300 p-1 text-center tabular-nums">
                        {nominalMissing ? (
                          <Badge variant="outline" className="border-red-500 text-red-700 text-[10px]">
                            UNSUPPORTED
                          </Badge>
                        ) : (
                          <span>{row.nominalThicknessMm?.toFixed(2)}</span>
                        )}
                      </td>
                      {/* Col 4: Component Type */}
                      <td className="border border-zinc-300 p-1 text-center">
                        <Select
                          value={row.componentTypeCode}
                          onValueChange={(v) => {
                            const ct = componentTypes.find((c) => c.code === v);
                            updateRow(idx, {
                              componentTypeCode: v,
                              componentTypeId: ct?.id ?? null,
                            });
                          }}
                        >
                          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {componentTypes.map((c) => (
                              <SelectItem key={c.id} value={c.code}>{c.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>
                      {/* (Point No moved to the FIRST column as "Test Point" —
                          no duplicate Pipe Number column.) */}
                      {/* Col 6-9: clock-position measurements */}
                      {(["north", "east", "south", "west"] as const).map((dir) => {
                        const mmKey = `${dir}Mm` as keyof MeasurementRow;
                        const stKey = `${dir}Status` as keyof MeasurementRow;
                        return (
                          <td key={dir} className="border border-zinc-300 p-1">
                            <div className="flex flex-col gap-1">
                              <NumericTextInput
                                inputClassName={`h-8 text-xs text-center ${row[stKey] === "Measured" ? "" : "bg-zinc-100"}`}
                                value={row[mmKey] as string}
                                onChange={(v) => updateRow(idx, { [mmKey]: v } as Partial<MeasurementRow>)}
                                disabled={row[stKey] !== "Measured"}
                                ariaLabel="Thickness reading in millimeters"
                              />
                              <Select
                                value={row[stKey] as string}
                                onValueChange={(v) => updateRow(idx, { [stKey]: v } as Partial<MeasurementRow>)}
                              >
                                <SelectTrigger className="h-6 text-[10px] py-0">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {STATUS_OPTIONS.map((s) => (
                                    <SelectItem key={s.value} value={s.value} className="text-xs">
                                      {s.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                          </td>
                        );
                      })}
                      {/* Col 10: Observed Minimum */}
                      <td className="border border-zinc-300 p-1 text-center tabular-nums font-semibold bg-[#f1f4f9]">
                        {row.observedMinimumMm !== null ? row.observedMinimumMm.toFixed(2) : "—"}
                      </td>
                      {/* Col 11: Wall Loss (%) — the Vessel / Tank calculation
                          reused: ((nominal − observed min) / nominal) × 100,
                          one decimal at most via vutmWallLossDisplay; derived
                          live from the saved values on every change. */}
                      <td className="border border-zinc-300 p-1 text-center bg-zinc-50 tabular-nums font-semibold">
                        {vutmWallLossDisplay(vutmWallLossPct(
                          row.nominalThicknessMm === null ? null : String(row.nominalThicknessMm),
                          row.observedMinimumMm === null ? null : String(row.observedMinimumMm),
                        ))}
                      </td>
                      {/* Col 11: Findings / Comments */}
                      <td className="border border-zinc-300 p-1">
                        <Textarea
                          rows={1}
                          className="text-xs min-h-[32px] py-1"
                          value={row.findingsComments}
                          onChange={(e) => updateRow(idx, { findingsComments: e.target.value })}
                          placeholder="Observations at this point"
                        />
                      </td>
                      {/* Custom columns */}
                      {customColumns.map((cc) => (
                        <td key={cc.id} className="border border-zinc-300 p-1 text-center">
                          <Input
                            type="text"
                            className="h-8 text-xs text-center"
                            value={getCustomColumnValue(row, cc.id)}
                            onChange={(e) => setCustomColumnValue(idx, cc.id, e.target.value)}
                            placeholder={cc.unit || "—"}
                          />
                        </td>
                      ))}
                      <td className="border border-zinc-300 p-1">
                        <div className="flex flex-col gap-1">
                          <div className="flex gap-0.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 w-6 p-0"
                              onClick={() => moveRow(idx, -1)}
                              disabled={!canMoveUp}
                              title="Move up"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 w-6 p-0"
                              onClick={() => moveRow(idx, 1)}
                              disabled={!canMoveDown}
                              title="Move down"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </Button>
                          </div>
                          <div className="flex gap-0.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 px-2 text-[10px]"
                              onClick={() => saveRow(idx)}
                              disabled={saving}
                              title="Save row"
                            >
                              <Save className="h-3 w-3" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                              onClick={() => deleteRowApi(idx)}
                              title="Delete row"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
        );
      })}

      {/* "+ Add Another Thickness Table" button — always visible after
          the last table card. Adds a new empty table that the user can
          fill in independently. */}
      <div className="mb-6 flex justify-center">
        <Button onClick={addThicknessTable} variant="outline" size="sm" disabled={saving}>
          <Plus className="mr-2 h-4 w-4" /> Add Another Thickness Table
        </Button>
      </div>


      {/* Step 2 navigation (shared across all three report types) */}
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={goPrevious}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Previous
        </Button>
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        <Button onClick={proceedToNext} disabled={saving}>
          Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
      </>
      )} {/* end step 2 — thickness */}

      {/* ═══ STEP 2 (VISUAL): VISUAL OBSERVATIONS TABLE ═══ */}
      {step === 2 && header.reportType === "PIPELINE_VISUAL" && (
      <>
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">Visual Inspection Observations</CardTitle>
            </div>
            <Button onClick={addVisualObservation} size="sm">
              <Plus className="mr-1 h-4 w-4" /> Add Observation
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-zinc-800">
                <tr>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 50 }}>Pt No</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 110 }}>Location</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 90 }}>Pipeline Condition</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 90 }}>External Surface</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 90 }}>Coating / Paint</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 90 }}>Corrosion</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 80 }}>Leakage</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 100 }}>Damage / Deformation</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 90 }}>Supports / Hangers</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 90 }}>Weld Joint</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 90 }}>Insulation</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 160 }}>Findings</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 160 }}>Recommendations</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 160 }}>Inspector Comments</th>
                  <th className="border border-blue-900 px-2 py-2 text-center align-middle" style={{ minWidth: 80 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visualObservations.length === 0 && (
                  <tr>
                    <td colSpan={15} className="text-center py-6 text-muted-foreground border border-zinc-300">
                      No rows yet.
                    </td>
                  </tr>
                )}
                {visualObservations.map((obs, idx) => (
                  <tr key={idx} className="hover:bg-muted/30">
                    <td className="border border-zinc-300 p-1">
                      <Input
                        className="h-8 text-xs text-center"
                        value={obs.pointNo}
                        onChange={(e) => updateVisualObservation(idx, { pointNo: e.target.value })}
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        className="h-8 text-xs"
                        value={obs.location}
                        onChange={(e) => updateVisualObservation(idx, { location: e.target.value })}
                        placeholder="e.g. Top rack, Bay 3"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select
                        value={obs.pipelineCondition || "N/A"}
                        onValueChange={(v) => updateVisualObservation(idx, { pipelineCondition: v === "N/A" ? "" : v })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {CONDITION_RATINGS.map((c) => (
                            <SelectItem key={c} value={c}>{c}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select
                        value={obs.externalSurfaceCondition || "N/A"}
                        onValueChange={(v) => updateVisualObservation(idx, { externalSurfaceCondition: v === "N/A" ? "" : v })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {CONDITION_RATINGS.map((c) => (
                            <SelectItem key={c} value={c}>{c}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select
                        value={obs.coatingPaintCondition || "N/A"}
                        onValueChange={(v) => updateVisualObservation(idx, { coatingPaintCondition: v === "N/A" ? "" : v })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {CONDITION_RATINGS.map((c) => (
                            <SelectItem key={c} value={c}>{c}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select
                        value={obs.corrosionObserved || "N/A"}
                        onValueChange={(v) => updateVisualObservation(idx, { corrosionObserved: v === "N/A" ? "" : v })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {CORROSION_LEVELS.map((c) => (
                            <SelectItem key={c} value={c}>{c}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select
                        value={obs.leakageObserved || "N/A"}
                        onValueChange={(v) => updateVisualObservation(idx, { leakageObserved: v === "N/A" ? "" : v })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {YES_NO_NA.map((c) => (
                            <SelectItem key={c} value={c}>{c}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        className="h-8 text-xs"
                        value={obs.damageOrDeformation}
                        onChange={(e) => updateVisualObservation(idx, { damageOrDeformation: e.target.value })}
                        placeholder="e.g. None / Dent at 2m"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select
                        value={obs.supportsHangersCondition || "N/A"}
                        onValueChange={(v) => updateVisualObservation(idx, { supportsHangersCondition: v === "N/A" ? "" : v })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {CONDITION_RATINGS.map((c) => (
                            <SelectItem key={c} value={c}>{c}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select
                        value={obs.weldJointCondition || "N/A"}
                        onValueChange={(v) => updateVisualObservation(idx, { weldJointCondition: v === "N/A" ? "" : v })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {CONDITION_RATINGS.map((c) => (
                            <SelectItem key={c} value={c}>{c}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select
                        value={obs.insulationCondition || "N/A"}
                        onValueChange={(v) => updateVisualObservation(idx, { insulationCondition: v === "N/A" ? "" : v })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {CONDITION_RATINGS.map((c) => (
                            <SelectItem key={c} value={c}>{c}</SelectItem>
                          ))}
                          <SelectItem value="Not Applicable">Not Applicable (no insulation)</SelectItem>
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Textarea
                        rows={1}
                        className="text-xs min-h-[32px] py-1"
                        value={obs.findings}
                        onChange={(e) => updateVisualObservation(idx, { findings: e.target.value })}
                        placeholder="Observations at this point"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Textarea
                        rows={1}
                        className="text-xs min-h-[32px] py-1"
                        value={obs.recommendations}
                        onChange={(e) => updateVisualObservation(idx, { recommendations: e.target.value })}
                        placeholder="Recommended actions"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Textarea
                        rows={1}
                        className="text-xs min-h-[32px] py-1"
                        value={obs.inspectorComments}
                        onChange={(e) => updateVisualObservation(idx, { inspectorComments: e.target.value })}
                        placeholder="Inspector notes"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <div className="flex flex-col gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[10px]"
                          onClick={() => saveVisualObservation(idx)}
                          disabled={saving}
                          title="Save observation"
                        >
                          <Save className="h-3 w-3" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                          onClick={() => deleteVisualObservationApi(idx)}
                          title="Delete observation"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>


      {/* Step 2 navigation */}
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={goPrevious}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Previous
        </Button>
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        <Button onClick={proceedToNext} disabled={saving}>
          Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
      </>
      )} {/* end step 2 — visual */}

      {/* ═══ STEP 2 (CONDITION): CONDITION ASSESSMENT FORM ═══ */}
      {step === 2 && header.reportType === "PIPELINE_CONDITION" && (
      <>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Pipeline Condition Assessment</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-2">
            <Label>Pipeline Age (years, if available)</Label>
            <NumericTextInput
              value={header.pipelineAgeYears}
              onChange={(v) => updateHeader("pipelineAgeYears", v)}
              placeholder="e.g. 12"
              ariaLabel="Pipeline age in years"
            />
          </div>
          <div className="space-y-2">
            <Label>Service / Fluid</Label>
            <Input
              value={header.serviceFluid}
              onChange={(e) => updateHeader("serviceFluid", e.target.value)}
              placeholder="e.g. Cooling Water, Natural Gas, Steam"
            />
          </div>
          <div className="space-y-2">
            <Label>Operating Condition</Label>
            <Select
              value={header.operatingCondition || "—"}
              onValueChange={(v) => updateHeader("operatingCondition", v === "—" ? "" : v)}
            >
              <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="—">—</SelectItem>
                <SelectItem value="Normal">Normal</SelectItem>
                <SelectItem value="Elevated Temperature">Elevated Temperature</SelectItem>
                <SelectItem value="High Pressure">High Pressure</SelectItem>
                <SelectItem value="Cyclic">Cyclic</SelectItem>
                <SelectItem value="Intermittent">Intermittent</SelectItem>
                <SelectItem value="Decommissioned">Decommissioned</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Overall Condition Rating</Label>
            <Select
              value={header.overallConditionRating || "N/A"}
              onValueChange={(v) => updateHeader("overallConditionRating", v === "N/A" ? "" : v)}
            >
              <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="N/A">N/A</SelectItem>
                <SelectItem value="Excellent">Excellent</SelectItem>
                <SelectItem value="Good">Good</SelectItem>
                <SelectItem value="Fair">Fair</SelectItem>
                <SelectItem value="Poor">Poor</SelectItem>
                <SelectItem value="Critical">Critical</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Risk / Priority Level</Label>
            <Select
              value={header.riskPriorityLevel || "—"}
              onValueChange={(v) => updateHeader("riskPriorityLevel", v === "—" ? "" : v)}
            >
              <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="—">—</SelectItem>
                <SelectItem value="Low">Low</SelectItem>
                <SelectItem value="Medium">Medium</SelectItem>
                <SelectItem value="High">High</SelectItem>
                <SelectItem value="Critical">Critical</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Previous Inspection Reference</Label>
            <Input
              value={header.previousInspectionRef}
              onChange={(e) => updateHeader("previousInspectionRef", e.target.value)}
              placeholder="e.g. UT-COR-ENN-001 (2024)"
            />
          </div>
          <div className="space-y-2 sm:col-span-2 lg:col-span-3">
            <Label>Corrosion Condition</Label>
            <RichTextArea
              rows={2}
              value={header.corrosionCondition}
              onChange={(v) => updateHeader("corrosionCondition", v)}
              placeholder="Describe observed corrosion type, extent, location..."
            />
          </div>
          <div className="space-y-2 sm:col-span-2 lg:col-span-3">
            <Label>Damage Assessment</Label>
            <RichTextArea
              rows={2}
              value={header.damageAssessment}
              onChange={(v) => updateHeader("damageAssessment", v)}
              placeholder="Describe observed damage (mechanical, weld, support, etc.)..."
            />
          </div>
          <div className="space-y-2 sm:col-span-2 lg:col-span-3">
            <Label>Current Inspection Findings</Label>
            <RichTextArea
              rows={4}
              value={header.currentInspectionFindings}
              onChange={(v) => updateHeader("currentInspectionFindings", v)}
              placeholder="Detailed findings from the current inspection..."
            />
          </div>
          <div className="space-y-2 sm:col-span-2 lg:col-span-3">
            <Label>Recommendations</Label>
            <RichTextArea
              rows={4}
              value={header.recommendations}
              onChange={(v) => updateHeader("recommendations", v)}
              placeholder="Recommended actions, repairs, replacement, monitoring..."
            />
          </div>
          <div className="space-y-2 sm:col-span-2 lg:col-span-3">
            <Label>Next Inspection Recommendation</Label>
            <RichTextArea
              rows={2}
              value={header.nextInspectionRecommendation}
              onChange={(v) => updateHeader("nextInspectionRecommendation", v)}
              placeholder="e.g. Re-inspect in 12 months with UT thickness survey"
            />
          </div>
        </CardContent>
      </Card>


      {/* Step 2 navigation */}
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={goPrevious}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Previous
        </Button>
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        <Button onClick={proceedToNext} disabled={saving}>
          Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
      </>
      )} {/* end step 2 — condition */}

      {/* ═══ STEP 2 (DPT): DPT PROCEDURE + OBSERVATION TABLE ═══ */}
      {step === 2 && header.reportType === "PIPELINE_DPT" && (
      <>
      {/* ═══ 3. DYE PENETRANT PROCEDURE ═══
          Two-column table: left = field name, right = editable value.
          All fields are typeable/editable unless explicitly noted.
          The Date of Examination is an editable date field.
      */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Droplet className="h-4 w-4 text-zinc-800" />
            3. Dye Penetrant Procedure
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <tbody>
                {/* Each row: field name (left) + editable value (right) */}
                {/* Date of Examination — editable date field */}
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-4 py-2.5 font-medium text-zinc-700 w-1/3">
                    Date of Examination
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      type="date"
                      className="h-9 text-sm"
                      value={header.dptDateOfExamination}
                      onChange={(e) => updateHeader("dptDateOfExamination", e.target.value)}
                    />
                  </td>
                </tr>
                {/* Typeable text fields */}
                {([
                  ["Testing Standard", "dptTestingStandard", "e.g. ASME Section V Article 6 / ASTM E165"],
                  ["Acceptance Criteria", "dptAcceptanceCriteria", "e.g. ASME Section VIII Div 1 Appendix 8"],
                  ["Surface Preparation", "dptSurfacePreparation", "e.g. Cleaned with solvent, wire brushed"],
                  ["Surface Temperature", "dptSurfaceTemperature", "e.g. 28 °C"],
                  ["Penetrant Type", "dptPenetrantType", "e.g. Colour contrast / Fluorescent"],
                  ["Method of Pre-cleaning", "dptMethodOfPreCleaning", "e.g. Solvent wiping"],
                  ["Drying Time After Pre-cleaning", "dptDryingTimeAfterPreCleaning", "e.g. 5 minutes"],
                  ["Method of Applying Penetrant", "dptMethodOfApplyingPenetrant", "e.g. Spray / Brush"],
                  ["Penetrating Time", "dptPenetratingTime", "e.g. 10 minutes"],
                  ["Method of Removing Excess Penetrant", "dptMethodOfRemovingExcessPenetrant", "e.g. Solvent wipe"],
                  ["Method of Applying Developer", "dptMethodOfApplyingDeveloper", "e.g. Spray"],
                  ["Development Time", "dptDevelopmentTime", "e.g. 7 minutes"],
                  ["Interpretation Time", "dptInterpretationTime", "e.g. 10 minutes"],
                  ["Lighting Equipment", "dptLightingEquipment", "e.g. LED torch ≥ 1000 lux"],
                  ["Post Cleaning", "dptPostCleaning", "e.g. Solvent wipe / Water wash"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-4 py-2.5 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-3 py-2">
                      <DptParamControl
                        fieldKey={fieldKey}
                        value={header[fieldKey]}
                        onChange={(v) => updateHeader(fieldKey, v)}
                        fallbackPlaceholder={placeholder}
                        numericOnly
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ═══ Consumable Details ═══
          Three fields: Solvent, Penetrant, Developer.
          Each is a dropdown with preset options PLUS an "Other / Custom"
          option that reveals a free-text input for entering a custom
          product / make / material.
      */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Droplet className="h-4 w-4 text-zinc-800" />
            Consumable Details
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <thead>
                <tr className="bg-[#f1f4f9] text-zinc-800">
                  <th className="border border-zinc-200 px-3 py-2.5 text-center w-1/5">Consumable</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center">Type / Make</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center">Product / Description</th>
                </tr>
              </thead>
              <tbody>
                {([
                  ["Solvent", "dptSolvent"],
                  ["Penetrant", "dptPenetrant"],
                  ["Developer", "dptDeveloper"],
                ] as const).map(([label, prefix]) => (
                  <tr key={prefix} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-4 py-2.5 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        className="h-9 text-sm"
                        value={header[`${prefix}Make` as keyof ReportHeader] as string}
                        onChange={(e) => updateHeader(`${prefix}Make` as keyof ReportHeader, e.target.value as never)}
                        placeholder="e.g. Magnaflux"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        className="h-9 text-sm"
                        value={header[`${prefix}Product` as keyof ReportHeader] as string}
                        onChange={(e) => updateHeader(`${prefix}Product` as keyof ReportHeader, e.target.value as never)}
                        placeholder="e.g. SKC-01 cleaner"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ═══ DPT Inspection Results Table ═══
          Redesigned column set: Sl. No. | Part Details | Type of Weld |
          Weld Dimension | Type of Indication | Size of Indication (mm) |
          Observation & Result | Actions. Rows support add / delete with
          automatic serial numbers (1, 2, 3…). Rows are renumbered
          whenever rows are added or deleted. Legacy rows saved before
          this redesign keep their stored values — the Observation &
          Result cell falls back to the legacy remarks text, and any
          custom columns from earlier revisions stay stored on the rows
          (not deleted) but are no longer shown as table columns.
      */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">DPT Inspection Results</CardTitle>
            </div>
            <Button onClick={addDptObservation} size="sm">
              <Plus className="mr-1 h-4 w-4" /> Add Row
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-zinc-800">
                <tr>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 44 }}>Sl. No.</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 170 }}>Part Details</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 110 }}>Type of Weld</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 110 }}>Weld Dimension (mm)</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 90 }}>No. of Joints</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 130 }}>Type of Indication</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 100 }}>Size of Indication (mm)</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 200 }}>Observation</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 110 }}>Result</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 80 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {dptObservations.length === 0 && (
                  <tr>
                    <td colSpan={10} className="text-center py-6 text-muted-foreground border border-zinc-300">
                      No rows yet.
                    </td>
                  </tr>
                )}
                {dptObservations.length > 0 && dptCustomColumns.length > 0 && (
                  <tr>
                    <td colSpan={10} className="text-center py-2 text-[11px] text-muted-foreground border border-zinc-300">
                      {dptCustomColumns.length} custom column{dptCustomColumns.length === 1 ? "" : "s"} from earlier revisions are stored with each row and no longer displayed.
                    </td>
                  </tr>
                )}
                {dptObservations.map((row, idx) => (
                  <tr key={idx} className="hover:bg-muted/30">
                    <td className="border border-zinc-300 p-1 text-center tabular-nums">{row.serialNo}</td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        className="h-8 text-xs"
                        value={row.description}
                        onChange={(e) => updateDptObservation(idx, { description: e.target.value })}
                        placeholder="e.g. Nozzle N6 weld"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select
                        value={row.weldType || ""}
                        onValueChange={(v) => updateDptObservation(idx, { weldType: v, ...(v !== "Other" ? { customWeldType: "" } : {}) })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select" /></SelectTrigger>
                        <SelectContent>
                          {DPT_WELD_TYPE_OPTIONS.map((w) => (
                            <SelectItem key={w} value={w}>{w}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {row.weldType === "Other" && (
                        <Input
                          className="mt-1 h-7 text-xs"
                          value={row.customWeldType}
                          onChange={(e) => updateDptObservation(idx, { customWeldType: e.target.value })}
                          placeholder="Specify weld type"
                        />
                      )}
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <UnitSuffixInput
                        unit="mm"
                        numericOnly
                        inputClassName="h-8 text-xs text-center"
                        value={row.weldDimension}
                        onChange={(v) => updateDptObservation(idx, { weldDimension: v })}
                        placeholder="e.g. 150"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <NumericTextInput
                        inputClassName="h-8 text-xs text-center"
                        value={row.noOfJoints}
                        onChange={(v) => updateDptObservation(idx, { noOfJoints: v })}
                        ariaLabel="No. of Joints"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <DptSelectControl
                        compact
                        value={row.indicationType}
                        onChange={(v) => updateDptObservation(idx, { indicationType: v })}
                        options={DPT_INDICATION_TYPE_OPTIONS}
                        placeholder="Select indication type"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <UnitSuffixInput
                        unit="mm"
                        numericOnly
                        allowNil
                        inputClassName="h-8 text-xs text-center"
                        value={row.indicationSize}
                        onChange={(v) => updateDptObservation(idx, { indicationSize: v })}
                        placeholder="e.g. Nil"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Textarea
                        rows={1}
                        className="text-xs min-h-[32px] py-1"
                        value={row.observationResult}
                        onChange={(e) => updateDptObservation(idx, { observationResult: e.target.value })}
                        placeholder="e.g. No relevant indication"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1 align-middle">
                      <ResultSelectCell
                        value={row.resultStatus}
                        onChange={(v) => updateDptObservation(idx, { resultStatus: v })}
                        ariaLabel={`Result row ${idx + 1}`}
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <div className="flex flex-col gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[10px]"
                          onClick={() => saveDptObservation(idx)}
                          disabled={saving}
                          title="Save row"
                        >
                          <Save className="h-3 w-3" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                          onClick={() => deleteDptObservationApi(idx)}
                          title="Delete row"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </td>                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>


      {/* Step 2 navigation */}
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={goPrevious}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Previous
        </Button>
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        <Button onClick={proceedToNext} disabled={saving}>
          Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
      </>
      )} {/* end step 2 — DPT */}

      {/* ═══ STEP 2 (VESSEL UT THICKNESS MEASUREMENT) ═══
          Shown only for VESSEL_UTM reports. The orientation (Horizontal /
          Vertical — the ONLY module that asks for one) decides the
          readings-table structure. Renders, in this order:
            A. UT Thickness Measurement Parameters (grouped two-column
               table + the repeatable Longitudinal Wave 0° probe grid) —
               identical for both orientations.
            B. UT Thickness Measurement Readings:
               • HORIZONTAL → every component is measured at the 12 / 3 /
                 6 / 9 o'clock positions; each position starts with ONE
                 reading input.
               • VERTICAL   → one row per component + direction (East /
                 West / North / South); each direction starts with ONE
                 reading input.
               "+ Add Reading" appends more slots (no limit) and extra
               readings can be removed again. Minimum Measured Thickness
               is read-only and auto-calculated from ALL readings of the
               row on every change.
          Completely separate from the Piping Thickness Measurement
          (PIPELINE_THICKNESS) Step 2, which stays untouched. */}
      {/* ═══ STEP 2 (RLE): INSPECTION DETAILS + SITE OBSERVATION ═══ */}
      {/* "1 Result and Conclusion" and "2 Observation and Summary" open the
          report; the inspection sections follow inside "3. Remnant Life
          Calculation" (3.6 Site Observation → API Visual Inspection with
          External Inspection, External Inspection Photographs, Internal
          Inspection — the description text, renamed per the client's
          correction — and Internal Inspection Photographs; the old bare
          "Internal Inspection" duplicate was REMOVED). The UT and later
          sections are UNTOUCHED. */}
      {step === 2 && header.reportType === "RLE" && (
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-indigo-700" />
            Inspection Details
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-sm font-semibold">1 Result and Conclusion</Label>
            <RichTextArea value={rleSiteObs.resultConclusion} rows={4}
              placeholder="Result and Conclusion — bold, italic, colour, gold highlighting and alignment all supported"
              onChange={(v) => setRleSiteObs((st) => ({ ...st, resultConclusion: v }))} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-sm font-semibold">2 Observation and Summary</Label>
            <RichTextArea value={rleSiteObs.observationSummary} rows={4}
              placeholder="Observation and Summary — formatted independently of 1"
              onChange={(v) => setRleSiteObs((st) => ({ ...st, observationSummary: v }))} />
          </div>
          <p className="text-xs text-muted-foreground">
            These are the only two Inspection Details sections — they print in the report exactly
            as 1 Result and Conclusion and 2 Observation and Summary (the old descriptive
            sections and the placeholder Remnant Life Summary heading were removed).
          </p>
        </CardContent>
      </Card>
      )}
      {step === 2 && header.reportType === "RLE" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Eye className="h-4 w-4 text-emerald-700" />
              Site Observation
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* 3.6.1 API VISUAL INSPECTION — groups the four existing
                subheadings below. "Internal Inspection Description" is
                renamed "Internal Inspection" and the old bare "Internal
                Inspection" duplicate block was REMOVED (client
                corrections). */}
            <div className="rounded-md border border-zinc-200 p-3 space-y-5">
              <Label className="text-sm font-semibold text-zinc-700">3.6.1 API Visual Inspection</Label>
            {/* 3.6.1.1 External Inspection — intentionally EMPTY table: no
                columns, labels or sample values (kept blank, ready for
                future updates). */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">External Inspection</Label>
              <div
                className="w-full rounded-sm border border-zinc-300 bg-white"
                style={{ minHeight: "96px" }}
                aria-label="External Inspection table (empty)"
              />
            </div>

            {/* 3.6.1.2 External Inspection Photographs — upload directly HERE
                (never a separate step): multiple files, immediate display,
                Replace / Remove options, editable captions and automatic
                figure numbering in the PDF. */}
            <MethodPhotoSection
              title="External Inspection Photographs"
              description="Upload the External Inspection photographs — multiple files, shown immediately, editable captions"
              photos={methodPhotos.SITE_EXT ?? []}
              onFiles={(files) => void handleMethodPhotoUpload("SITE_EXT", files)}
            showFigureNumbers
              onRemove={(photoId, idx) => void removeMethodPhoto("SITE_EXT", photoId, idx)}
              onReplace={(photoId, idx, files) => void replaceMethodPhoto("SITE_EXT", photoId, idx, files)}
              onCaption={(idx, caption) => updateMethodPhotoCaption("SITE_EXT", idx, caption)}
              onBlurCaption={savePhotoCaption}
              reportId={editingPipelineReportId}
            />

            {/* 3.6.1.3 INTERNAL INSPECTION (renamed from "Internal Inspection
                Description") — kept EMPTY: no predefined or sample text,
                ready for details later. */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Internal Inspection</Label>
              <Textarea
                className="min-h-[110px] text-sm"
                value={rleSiteObs.internalDescription}
                onChange={(e) => setRleSiteObs((st) => ({ ...st, internalDescription: e.target.value }))}
              />
            </div>

            {/* 3.6.1.4 Internal Inspection Photographs — upload directly HERE,
                same behaviour as the External Inspection photographs. */}
            <MethodPhotoSection
              title="Internal Inspection Photographs"
              description="Upload the Internal Inspection photographs — multiple files, shown immediately, editable captions"
              photos={methodPhotos.SITE_INT ?? []}
              onFiles={(files) => void handleMethodPhotoUpload("SITE_INT", files)}
            showFigureNumbers
              onRemove={(photoId, idx) => void removeMethodPhoto("SITE_INT", photoId, idx)}
              onReplace={(photoId, idx, files) => void replaceMethodPhoto("SITE_INT", photoId, idx, files)}
              onCaption={(idx, caption) => updateMethodPhotoCaption("SITE_INT", idx, caption)}
              onBlurCaption={savePhotoCaption}
              reportId={editingPipelineReportId}
            />
            </div>
          </CardContent>
        </Card>
      )}
      {step === 2 && (header.reportType === "VESSEL_UTM" || header.reportType === "VESSEL_COMBINED" || header.reportType === "RLE") && (
      <>
        {/* Orientation badge — selected in the selector (VESSEL_UTM only). */}
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="border-emerald-500 text-emerald-700">
            {header.vesselOrientation === "VERTICAL" ? "Vertical Vessel" : "Horizontal Vessel"}
          </Badge>
          <span className="text-xs text-muted-foreground">
            {header.vesselOrientation === "VERTICAL"
              ? "Vertical vessel — readings are taken in the East / West / North / South directions."
              : "Horizontal vessel — readings are taken at the 12 / 3 / 6 / 9 o'clock positions."}
          </span>
        </div>

        {/* ═══ A. UT THICKNESS MEASUREMENT PARAMETERS ═══ */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Gauge className="h-4 w-4 text-emerald-700" />
              UT Thickness Measurement Parameters
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0 space-y-0">
            <div className="overflow-x-auto">
              <table className="report-table-font w-full text-sm border-collapse">
                <tbody>
                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700 w-1/3">
                      Date of Examination
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        type="date"
                        className="h-8 text-sm"
                        value={header.vutmDateOfExamination}
                        onChange={(e) => updateHeader("vutmDateOfExamination", e.target.value)}
                      />
                    </td>
                  </tr>
                  {([
                    ["Testing Standard", "vutmTestingStandard", "e.g. ASME Section VIII Div. 1 / API 510"],
                    ["Acceptance Criteria", "vutmAcceptanceCriteria", "e.g. ASME Section VIII Div. 1, Appx. 12"],
                    ["UT Procedure", "vutmUtProcedure", "e.g. Procedure / document number"],
                  ] as const).map(([label, fieldKey, placeholder]) => (
                    <tr key={fieldKey} className="border-b border-zinc-200">
                      <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                        {label}
                      </td>
                      <td className="px-2 py-1.5">
                        <HeaderSuggestInput
                          className="h-8 text-sm"
                          fieldKey={fieldKey}
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          placeholder={placeholder}
                        />
                      </td>
                    </tr>
                  ))}

                  {([
                    ["Equipment Make", "vutmEquipmentMake"],
                    ["Equipment Model", "vutmEquipmentModel"],
                    ["Equipment Serial Number", "vutmEquipmentSerialNo"],
                  ] as const).map(([label, fieldKey]) => (
                    <tr key={fieldKey} className="border-b border-zinc-200">
                      <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                        {label}
                      </td>
                      <td className="px-2 py-1.5">
                        {/* Make / Model: the Piping Weld Scan instrument
                            dropdowns (shared WS_MACHINE_MAKES / WS_MACHINE_
                            MODELS lists) with an Other / Custom free-text
                            entry; Serial Number stays free text. */}
                        {fieldKey === "vutmEquipmentMake" || fieldKey === "vutmEquipmentModel" ? (
                          <ConsumableSelector
                            value={header[fieldKey]}
                            onChange={(v) => updateHeader(fieldKey, v)}
                            options={fieldKey === "vutmEquipmentMake" ? WS_MACHINE_MAKES : WS_MACHINE_MODELS}
                            placeholder="Select"
                            customPrompt={fieldKey === "vutmEquipmentMake" ? "Enter machine make" : "Enter model"}
                          />
                        ) : (
                          <HeaderSuggestInput
                            className="h-8 text-sm"
                            fieldKey={fieldKey}
                            value={header[fieldKey]}
                            onChange={(v) => updateHeader(fieldKey, v)}
                            placeholder="Instrument serial number"
                          />
                        )}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Calibration Due Date
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        type="date"
                        className="h-8 text-sm"
                        value={header.vutmCalibrationDueDate}
                        onChange={(e) => updateHeader("vutmCalibrationDueDate", e.target.value)}
                      />
                    </td>
                  </tr>

                  {header.reportType === "RLE" ? (
                    <>
                      {/* RLA (RLE): the combined "Cable Length and Type" row is
                          split into two rows in the client-requested order —
                          Cable Type (free text) first, then Cable Length
                          (numeric with the meters unit fixed beside it). */}
                      <tr className="border-b border-zinc-200">
                        <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                          Cable Type
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            className="h-8 text-sm"
                            value={header.rleCableType}
                            onChange={(e) => updateHeader("rleCableType", e.target.value)}
                            placeholder="e.g. Coaxial"
                          />
                        </td>
                      </tr>
                      <tr className="border-b border-zinc-200">
                        <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                          Cable Length
                        </td>
                        <td className="px-2 py-1.5">
                          <UnitSuffixInput
                            unit="m"
                            numericOnly
                            inputClassName="h-8 text-sm"
                            value={header.rleCableLength}
                            onChange={(v) => updateHeader("rleCableLength", v)}
                            placeholder="e.g. 2.0"
                          />
                        </td>
                      </tr>
                    </>
                  ) : (
                    <tr className="border-b border-zinc-200">
                      <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                        Cable Length and Type
                      </td>
                      <td className="px-2 py-1.5">
                        <Input
                          className="h-8 text-sm"
                          value={header.vutmCableLengthAndType}
                          onChange={(e) => updateHeader("vutmCableLengthAndType", e.target.value)}
                          placeholder="e.g. 2.0 meters, Coaxial"
                        />
                      </td>
                    </tr>
                  )}
                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Type of Crystal
                    </td>
                    <td className="px-2 py-1.5">
                      <ConsumableSelector
                        value={header.vutmTypeOfCrystal}
                        onChange={(v) => updateHeader("vutmTypeOfCrystal", v)}
                        options={VUTM_CRYSTAL_SUGGESTIONS}
                        placeholder="Select"
                        customPrompt="Enter crystal type"
                      />
                    </td>
                  </tr>

                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Calibration Block Dimension / MOC
                    </td>
                    <td className="px-2 py-1.5">
                      {/* The same five canonical calibration blocks the
                          Piping Weld Scan "Calibration Block (DAC Block)"
                          field selects from; a stored legacy free-text
                          value stays selectable so old records never
                          change on save. */}
                      <Select
                        value={header.vutmCalibrationBlock}
                        onValueChange={(v) => updateHeader("vutmCalibrationBlock", v)}
                      >
                        <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Select" /></SelectTrigger>
                        <SelectContent>
                          {calibrationBlockOptionsWithLegacy(header.vutmCalibrationBlock).map((m) => (
                            <SelectItem key={m} value={m}>{m}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                  </tr>

                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Surface Temperature
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-2">
                        <NumericTextInput
                          inputClassName="h-8 text-sm w-32"
                          value={header.vutmSurfaceTemperature}
                          onChange={(v) => updateHeader("vutmSurfaceTemperature", v)}
                          placeholder="e.g. 32"
                          ariaLabel="Surface temperature in degrees Celsius"
                        />
                        <span className="text-sm text-zinc-500">°C</span>
                      </div>
                    </td>
                  </tr>
                  {([
                    ["Method", "vutmMethod", VUTM_METHOD_SUGGESTIONS, "Enter method"],
                    ["Couplant", "vutmCouplant", VUTM_COUPLANT_SUGGESTIONS, "Enter couplant"],
                  ] as const).map(([label, fieldKey, suggestions, customPrompt]) => (
                    <tr key={fieldKey} className="border-b border-zinc-200">
                      <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                        {label}
                      </td>
                      <td className="px-2 py-1.5">
                        <ConsumableSelector
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          options={suggestions}
                          placeholder="Select"
                          customPrompt={customPrompt}
                        />
                      </td>
                    </tr>
                  ))}
                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Surface Preparation
                    </td>
                    <td className="px-2 py-1.5">
                      {/* Same options as the Piping DPT / MPT Surface
                          Preparation fields, with Other / Custom free text
                          retained. */}
                      <ConsumableSelector
                        value={header.vutmSurfacePreparation}
                        onChange={(v) => updateHeader("vutmSurfacePreparation", v)}
                        options={DPT_SURFACE_PREPARATION_OPTIONS}
                        placeholder="Select"
                        customPrompt="Enter surface preparation"
                      />
                    </td>
                  </tr>
                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Surface Finish
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-8 text-sm"
                        value={header.vutmSurfaceFinish}
                        onChange={(e) => updateHeader("vutmSurfaceFinish", e.target.value)}
                        placeholder="e.g. Smooth / machined / as welded"
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* ─── Probe Details: repeatable Longitudinal Wave (0°) grid —
                REMOVED for RLE (the client asked for this table to be
                removed from the report, so the input grid is hidden too;
                the stored data stays untouched) ─── */}
            {header.reportType !== "RLE" && (
            <div className="border-t border-zinc-200 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-zinc-700">
                    Probe Details — Longitudinal Wave (0°)
                  </div>
                </div>
                <Button onClick={addVutmLwProbe} size="sm" variant="outline">
                  <Plus className="mr-1 h-4 w-4" /> Add Probe Row
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="report-table-font w-full text-xs border-collapse">
                  <thead className="bg-[#f1f4f9] text-zinc-800">
                    <tr>
                      <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 190 }}>Probe</th>
                      <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 90 }}>Probe Angle</th>
                      <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 130 }}>Frequency</th>
                      <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 130 }}>Size</th>
                      <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 150 }}>S.No.</th>
                      <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 60 }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parseVutmLwProbes(header.vutmLwProbeRows).map((probe, idx) => (
                      <tr key={idx} className="hover:bg-muted/30">
                        <td className="border border-zinc-300 px-2 py-1.5 font-medium text-zinc-700">
                          Longitudinal Wave Probe
                        </td>
                        <td className="border border-zinc-300 px-2 py-1.5 text-center text-zinc-700">
                          0°
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* Frequency options shared with the metrology UT
                              probe table; a stored free-text value stays
                              selectable so old rows never change on save. */}
                          <Select
                            value={probe.frequency}
                            onValueChange={(v) => updateVutmLwProbe(idx, { frequency: v })}
                          >
                            <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select" /></SelectTrigger>
                            <SelectContent>
                              {(UT_FREQUENCIES.includes(probe.frequency) || probe.frequency === ""
                                ? UT_FREQUENCIES
                                : [...UT_FREQUENCIES, probe.frequency]).map((m) => (
                                <SelectItem key={m} value={m}>{m}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <UnitSuffixInput
                            unit="mm Ø"
                            numericOnly
                            inputClassName="h-8 text-xs"
                            value={probe.probeSize}
                            onChange={(v) => updateVutmLwProbe(idx, { probeSize: v })}
                            placeholder="e.g. 10"
                          />
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <Input
                            className="h-8 text-xs"
                            value={probe.serialNo}
                            onChange={(e) => updateVutmLwProbe(idx, { serialNo: e.target.value })}
                            placeholder="Probe serial number"
                          />
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <div className="flex justify-center">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                              onClick={() => removeVutmLwProbe(idx)}
                              title="Remove probe row"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            )}
          </CardContent>
        </Card>

        {/* ═══ B. UT THICKNESS MEASUREMENT READINGS ═══ */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  UT Thickness Measurement Readings
                  <Badge variant="outline" className="border-emerald-400 text-emerald-700 text-[10px]">
                    {header.vesselOrientation === "VERTICAL" ? "Vertical Vessel" : "Horizontal Vessel"}
                  </Badge>
                </CardTitle>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0 space-y-6">
            {/* ─── B.1 COMPONENT MEASUREMENTS ─── */}
            <div className="p-4 pb-0">
              <div className="flex items-center justify-between mb-2">
                <div className="text-sm font-semibold text-zinc-700">
                  Component Measurements{header.vesselOrientation === "VERTICAL" ? " (Directions)" : ""}
                </div>
                <Button onClick={addVutmShellRow} size="sm">
                  <Plus className="mr-1 h-4 w-4" /> Add Component Row
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="report-table-font w-full text-xs border-collapse">
                  <thead className="bg-[#f1f4f9] text-zinc-800">
                    <tr>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 110 }}>MOC</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 100 }}>Comp.<br />Type</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 120 }}>Comp. ID</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 120 }}>Pipe<br />Size</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 90 }}>Sch.</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 90 }}>Nom. THK.</th>
                      <th colSpan={4} className="border border-[#9ca3af] px-2 py-2 text-center">
                        {header.vesselOrientation === "VERTICAL" ? "Direction Readings (mm)" : "Readings (mm)"}
                      </th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 80 }}>Min. THK.</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 100 }}>
                        <div>Wall Loss</div>
                        <label className="mt-1 flex items-center justify-center gap-1 text-[9px] font-normal leading-tight cursor-pointer">
                          <Checkbox
                            checked={header.vutmWallLossInReport}
                            onCheckedChange={(v) => updateHeader("vutmWallLossInReport", v === true)}
                            className="h-3 w-3"
                            aria-label="Include Wall Loss in the Final Report"
                          />
                          Include in Final Report
                        </label>
                      </th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 60 }}>Actions</th>
                    </tr>
                    <tr>
                      {/* Reading columns: compass directions on a vertical
                          vessel, clock positions on a horizontal one — same
                          underlying c12/c3/c6/c9 fields (north=12, east=3,
                          south=6, west=9). */}
                      <th className="border border-[#9ca3af] px-2 py-1.5 text-center font-normal" style={{ minWidth: 160 }}>
                        {header.vesselOrientation === "VERTICAL"
                          ? "North"
                          : <div className="flex flex-col items-center leading-tight"><span>12</span><span>O&apos;clock</span></div>}
                      </th>
                      <th className="border border-[#9ca3af] px-2 py-1.5 text-center font-normal" style={{ minWidth: 160 }}>
                        {header.vesselOrientation === "VERTICAL"
                          ? "East"
                          : <div className="flex flex-col items-center leading-tight"><span>3</span><span>O&apos;clock</span></div>}
                      </th>
                      <th className="border border-[#9ca3af] px-2 py-1.5 text-center font-normal" style={{ minWidth: 160 }}>
                        {header.vesselOrientation === "VERTICAL"
                          ? "South"
                          : <div className="flex flex-col items-center leading-tight"><span>6</span><span>O&apos;clock</span></div>}
                      </th>
                      <th className="border border-[#9ca3af] px-2 py-1.5 text-center font-normal" style={{ minWidth: 160 }}>
                        {header.vesselOrientation === "VERTICAL"
                          ? "West"
                          : <div className="flex flex-col items-center leading-tight"><span>9</span><span>O&apos;clock</span></div>}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {vutmShellRows.length === 0 && (
                      <tr>
                        <td colSpan={header.vutmWallLossInReport ? 12 : 11} className="text-center py-6 text-muted-foreground border border-zinc-300">
                          No rows yet.
                        </td>
                      </tr>
                    )}
                    {vutmShellRows.map((row, idx) => {
                      const chart = vutmEffectiveChart(row.moc);
                      const curSchedShort = row.schedule ? vutmScheduleShort(row.schedule) : "";
                      const isStdMoc =
                        row.moc === "Carbon Steel" || row.moc === "Stainless Steel";
                      const mocChoice = row.mocCustom
                        ? "Custom"
                        : isStdMoc || !row.moc
                          ? row.moc || ""
                          : "Custom";
                      // Component ID picker choice: a stored non-predefined
                      // ID re-derives "Custom" on load (flag is UI-only).
                      const compIdChoice = row.componentIdCustom
                        ? "Custom"
                        : VUTM_NOZZLE_ID_SUGGESTIONS.includes(row.componentId) ||
                            !row.componentId
                          ? row.componentId || ""
                          : "Custom";
                      // Component Type picker choice: "Other" (or any stored
                      // type outside the predefined list) re-derives the
                      // manual-entry mode on load (flag is UI-only).
                      const typeChoice = row.componentTypeCustom
                        ? "Custom"
                        : VUTM_COMPONENT_TYPES.includes(row.componentType) ||
                            !row.componentType
                          ? row.componentType || ""
                          : "Custom";
                      // Minimum Thickness / Wall Loss (%) — derived from
                      // the Nominal Thickness (auto-populated for standard
                      // selections) and the lowest valid reading across
                      // ALL clock positions; recomputed on every add /
                      // edit / delete.
                      const clockRow = row as VutmClockRow;
                      const minVal = vutmMinOfSpots(clockRow.c12, clockRow.c3, clockRow.c6, clockRow.c9);
                      const wallLoss = vutmWallLossPct(row.nominalThickness, minVal);
                      // Nominal Thickness renders READ-ONLY when the
                      // MOC-driven chart resolves size + schedule; manual
                      // entry only for Custom MOC / unmatched schedules.
                      const autoNominal = vutmAutoNominal(row.moc, chart, row.size, row.schedule);
                      return (
                      <tr key={idx} className="hover:bg-muted/30 align-top">
                        <td className="border border-zinc-300 p-1">
                          {/* MOC — exactly three options. Custom enables a
                              manual material-name input; Carbon Steel /
                              Stainless Steel are dropdown-only. Legacy
                              stored grades show as Custom with their
                              saved text (never silently rewritten). */}
                          <Select
                            value={mocChoice}
                            onValueChange={(v) => updateVutmShellMocChoice(idx, v)}
                          >
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue placeholder="Select MOC" />
                            </SelectTrigger>
                            <SelectContent>
                              {VUTM_MOC_OPTIONS.map((m) => (
                                <SelectItem key={m} value={m}>{m}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {mocChoice === "Custom" && (
                            <Input
                              className="mt-1 h-8 text-xs"
                              value={row.moc}
                              onChange={(e) =>
                                updateVutmShellRow(idx, { moc: e.target.value, mocCustom: true })
                              }
                              placeholder="Enter material name"
                            />
                          )}
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* Component Type — predefined dropdown; selecting
                              Other REPLACES the dropdown with ONE text input
                              (no duplicate field). The small back button
                              returns to the predefined list. Legacy stored
                              types reopen in the manual mode with their
                              saved text. */}
                          {typeChoice === "Custom" ? (
                            <div className="flex items-center gap-1">
                              <Input
                                className="h-8 flex-1 text-xs"
                                value={row.componentType}
                                onChange={(e) =>
                                  updateVutmShellRow(idx, {
                                    componentType: e.target.value,
                                    componentTypeCustom: true,
                                  })
                                }
                                placeholder="Enter component type"
                                aria-label="Custom component type"
                              />
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 w-6 p-0 shrink-0 text-muted-foreground hover:text-foreground"
                                onClick={() =>
                                  updateVutmShellRow(idx, { componentType: "", componentTypeCustom: false })
                                }
                                title="Back to the predefined component types"
                              >
                                <X className="h-3 w-3" />
                              </Button>
                            </div>
                          ) : (
                            <Select
                              value={row.componentType || undefined}
                              onValueChange={(v) => {
                                // Revalidation: a predefined N1–N4 Component
                                // ID is only valid on Nozzle rows — switching
                                // to a different type clears it for
                                // reselection.
                                const clearId =
                                  v !== "Nozzle" &&
                                  VUTM_NOZZLE_ID_SUGGESTIONS.includes(row.componentId) &&
                                  !row.componentIdCustom;
                                if (v === "Other") {
                                  updateVutmShellRow(idx, {
                                    componentType: "",
                                    componentTypeCustom: true,
                                    ...(clearId ? { componentId: "", componentIdCustom: false } : {}),
                                  });
                                } else {
                                  updateVutmShellRow(idx, {
                                    componentType: v,
                                    componentTypeCustom: false,
                                    ...(clearId ? { componentId: "", componentIdCustom: false } : {}),
                                  });
                                }
                              }}
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="Select type" />
                              </SelectTrigger>
                              <SelectContent>
                                {VUTM_COMPONENT_TYPES.map((s) => (
                                  <SelectItem key={s} value={s}>{s}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* Component ID — N1…N4 selection-only; selecting
                              Custom REPLACES the dropdown with ONE text input
                              (no duplicate field). The small back button
                              returns to the predefined picker. Legacy stored
                              IDs reopen as Custom with their saved text. */}
                          {compIdChoice === "Custom" ? (
                            <div className="flex items-center gap-1">
                              <Input
                                className="h-8 flex-1 text-xs"
                                value={row.componentId}
                                onChange={(e) =>
                                  updateVutmShellRow(idx, {
                                    componentId: e.target.value,
                                    componentIdCustom: true,
                                  })
                                }
                                placeholder="Enter component ID"
                                aria-label="Custom component ID"
                              />
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 w-6 p-0 shrink-0 text-muted-foreground hover:text-foreground"
                                onClick={() =>
                                  updateVutmShellRow(idx, { componentId: "", componentIdCustom: false })
                                }
                                title="Back to the predefined list (N1–N4)"
                              >
                                <X className="h-3 w-3" />
                              </Button>
                            </div>
                          ) : (
                            <Select
                              value={compIdChoice || undefined}
                              onValueChange={(v) => {
                                if (v === "Custom") {
                                  const wasPredef =
                                    VUTM_NOZZLE_ID_SUGGESTIONS.includes(row.componentId);
                                  updateVutmShellRow(idx, {
                                    componentId: wasPredef ? "" : row.componentId,
                                    componentIdCustom: true,
                                  });
                                } else {
                                  updateVutmShellRow(idx, { componentId: v, componentIdCustom: false });
                                }
                              }}
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="Select ID" />
                              </SelectTrigger>
                              <SelectContent>
                                {/* Nozzle rows offer N1–N4; any other type
                                    offers Custom only. A stored N1–N4 on a
                                    non-Nozzle row (saved before this rule)
                                    stays visible until the type changes. */}
                                {(utmIsNozzleType(row.componentType) && !row.componentTypeCustom
                                  ? VUTM_NOZZLE_ID_SUGGESTIONS
                                  : VUTM_NOZZLE_ID_SUGGESTIONS.includes(row.componentId) &&
                                      !row.componentIdCustom
                                    ? [row.componentId]
                                    : []
                                ).map((s) => (
                                  <SelectItem key={s} value={s}>{s}</SelectItem>
                                ))}
                                <SelectItem value="Custom">Custom</SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* NPS / Pipe Size — the EFFECTIVE chart's sizes
                              (MOC-driven): the carbon-steel chart's NPS list
                              (1/4 … 48 — 1/8 and 3/8 are NOT offered) or the
                              stainless vertical chart's inch designations
                              (1/8 … 24), so every offered size actually has
                              chart schedules. DN and OD are associated with
                              each size. A stored legacy size outside the
                              chart stays selectable. "Clear selection"
                              removes a wrong pick (schedule + nominal clear
                              with it). */}
                          {(() => {
                            const chartSizes = chart === "V"
                              ? vutmVSizeOptions().map((o) => o.value)
                              : vutmHNpsOptions();
                            const legacy = row.size && !chartSizes.includes(row.size);
                            return (
                              <Select
                                value={row.size}
                                onValueChange={(v) => updateVutmShellSize(idx, v === SELECT_CLEAR ? "" : v)}
                              >
                                <SelectTrigger className="h-8 text-xs">
                                  <SelectValue placeholder="Select NPS" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value={SELECT_CLEAR} className="text-muted-foreground">
                                    — Clear selection —
                                  </SelectItem>
                                  {(legacy ? [row.size, ...chartSizes] : chartSizes).map((nps) => (
                                    <SelectItem key={nps} value={nps}>
                                      {/* Display only the nominal pipe size —
                                          DN / OD stay in the chart data for
                                          calculations but are not shown. */}
                                      {vutmFractionDisplay(nps)}
                                      {legacy && nps === row.size ? " (not in chart)" : ""}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            );
                          })()}
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* Schedule — Custom MOC replaces the dropdown with a
                              manual text input (no predefined options). Here
                              the dropdown lists ONLY bare schedule names for
                              the selected NPS (no WT / weight text), with 10S
                              removed from the Stainless-Steel set; WT still
                              auto-populates Nominal Thickness. */}
                          {mocChoice === "Custom" ? (
                            <Input
                              className="h-8 text-xs"
                              value={row.schedule}
                              onChange={(e) => updateVutmShellRow(idx, { schedule: e.target.value })}
                              placeholder="Enter schedule"
                            />
                          ) : (
                            /* Carbon Steel AND Stainless Steel: the schedule
                               list is the effective chart's columns FILTERED
                               to the selected size — a size + schedule
                               combination without a chart value is not
                               offered, so a thickness can never be pulled
                               from a neighbouring row/column. A stored legacy
                               label outside the set stays selectable. Values
                               store the canonical "SCH xx" form the chart
                               data is keyed by; "Clear selection" removes a
                               wrong pick (the derived nominal clears too). */
                            <Select
                              disabled={!row.size}
                              value={curSchedShort}
                              onValueChange={(v) => updateVutmShellSchedule(idx, v === SELECT_CLEAR ? "" : vutmScheduleKey(v))}
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder={row.size ? "Schedule" : "Pick NPS first"} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={SELECT_CLEAR} className="text-muted-foreground">
                                  — Clear selection —
                                </SelectItem>
                                {vutmScheduleDropdownOptions(chart, row.size, row.schedule).map((s) => (
                                  <SelectItem key={s} value={s}>{s}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* Nominal Thickness — auto-populated (READ-ONLY)
                              from the pipe schedule chart for standard
                              selections; manual entry for Custom MOC. A
                              standard size + schedule WITHOUT a chart value
                              shows a validation message instead of a wrong
                              value. */}
                          {autoNominal !== null ? (
                            /* mm unit on the value — hidden when the value
                               already carries its own mm (legacy text). */
                            <div className="flex items-center gap-1">
                              <Input
                                readOnly
                                value={autoNominal}
                                title="Auto-populated from the pipe schedule chart"
                                className="h-8 flex-1 text-xs bg-zinc-100 text-zinc-600"
                                aria-label="Nominal thickness (auto-populated)"
                              />
                              {!/mm/i.test(autoNominal) && (
                                <span className="shrink-0 text-[10px] text-muted-foreground">mm</span>
                              )}
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center gap-1">
                                <NumericTextInput
                                  inputClassName="h-8 flex-1 text-xs"
                                  value={row.nominalThickness}
                                  onChange={(v) => updateVutmShellRow(idx, { nominalThickness: v })}
                                  placeholder="e.g. 12"
                                  ariaLabel="Nominal thickness in millimeters"
                                />
                                {!/mm/i.test(row.nominalThickness) && (
                                  <span className="shrink-0 text-[10px] text-muted-foreground">mm</span>
                                )}
                              </div>
                              {mocChoice !== "Custom" && row.size && row.schedule && (
                                <p className="mt-1 text-[10px] leading-tight text-red-600">
                                  No chart value for this Pipe Size + Schedule — enter the thickness manually.
                                </p>
                              )}
                            </>
                          )}
                        </td>
                        {(["c12", "c3", "c6", "c9"] as const).map((clock) => (
                          <td key={clock} className="border border-zinc-300 p-1 align-top">
                            {/* Readings stacked VERTICALLY, one per line, with
                                a subtle dashed separator between consecutive
                                readings so individual values are easy to
                                distinguish; Add Reading sits below the stack.
                                Per-reading delete; the last remaining slot
                                cannot be removed. */}
                            <div className="flex flex-col divide-y divide-dashed divide-zinc-300">
                              {row[clock].map((reading, ri) => (
                                <div key={ri} className="flex items-center gap-0.5 py-0.5">
                                  <span className="shrink-0 text-[10px] text-muted-foreground">
                                    R{ri + 1}
                                  </span>
                                  <NumericTextInput
                                    inputClassName="h-8 flex-1 text-xs px-1 text-center"
                                    value={reading}
                                    onChange={(v) => updateVutmShellClockSpot(idx, clock, ri, v)}
                                    placeholder="—"
                                    ariaLabel={`${VUTM_CLOCK_LABELS[clock]} — reading ${ri + 1}`}
                                  />
                                  {row[clock].length > 1 && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-6 w-6 p-0 text-red-600 hover:text-red-700 shrink-0"
                                      onClick={() => removeVutmReading(idx, clock, ri)}
                                      title="Remove this reading"
                                      aria-label={`Remove reading ${ri + 1}`}
                                    >
                                      <Minus className="h-3.5 w-3.5" />
                                    </Button>
                                  )}
                                </div>
                              ))}
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              className="mt-0.5 h-6 w-full px-1 text-[10px]"
                              onClick={() => addVutmReading(idx, clock)}
                              title={`Add another reading at ${VUTM_CLOCK_LABELS[clock]}`}
                              aria-label="Add reading"
                            >
                              <Plus className="mr-0.5 h-3 w-3" /> Add Reading
                            </Button>
                          </td>
                        ))}
                        <td className="border border-zinc-300 p-1 text-center bg-zinc-50 tabular-nums font-semibold">
                          {minVal || "—"}
                        </td>
                        <td className="border border-zinc-300 p-1 text-center bg-zinc-50 tabular-nums font-semibold">
                          {vutmWallLossDisplay(wallLoss)}
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* Per-row Save — persists this component's data
                              without requiring a whole-form save; a brief
                              "Saved ✓" confirms success. */}
                          <div className="flex flex-col items-center gap-1">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-6 px-1.5 text-[10px]"
                              onClick={() => saveVutmRow(idx)}
                              disabled={saving}
                              title="Save this component row"
                            >
                              {vutmRowSaved[idx] ? (
                                <>
                                  <CheckCircle2 className="mr-0.5 h-3 w-3 text-emerald-600" />
                                  Saved
                                </>
                              ) : (
                                "Save"
                              )}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                              onClick={() => removeVutmShellRow(idx)}
                              title="Remove row"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

          </CardContent>
        </Card>


        {/* Step 2 navigation */}
        {/* Combined NDT report: the DPT block (last section) renders the single nav bar */}
        {(header.reportType !== "VESSEL_COMBINED" && header.reportType !== "RLE") && (
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={goPrevious}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Previous
          </Button>
          <Button variant="ghost" onClick={saveDraft} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save Draft
          </Button>
          <Button onClick={proceedToNext} disabled={saving}>
            Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
        )}

        {/* RLE — the photographs of this section upload HERE, inside the
            section itself (never a separate step). Same upload UI, preview,
            caption and remove behaviour as the per-method image pools. */}
        {header.reportType === "RLE" && (
          <MethodPhotoSection
            title="UT Thickness Measurement Photographs"
            description="Upload the photographs for the UT Thickness Measurement section — six per page in the PDF"
            photos={methodPhotos.UT ?? []}
            onFiles={(files) => void handleMethodPhotoUpload("UT", files)}
            showFigureNumbers
            onRemove={(photoId, idx) => void removeMethodPhoto("UT", photoId, idx)}
            onCaption={(idx, caption) => updateMethodPhotoCaption("UT", idx, caption)}
            onBlurCaption={savePhotoCaption}
            reportId={editingPipelineReportId}
          />
        )}
        </>
      )} {/* end step 2 — VESSEL UT THICKNESS MEASUREMENT */}

      {/* ═══ STEP 2 (VESSEL WELD SCAN): WELD SCAN REPORT ═══ */}
      {step === 2 && (header.reportType === "VESSEL_WELD_SCAN" || header.reportType === "VESSEL_COMBINED" || header.reportType === "RLE") && (
      <>
      {/* ═══ A. WELD SCAN TESTING PARAMETERS ═══
          Clean two-column table layout grouped into General Information /
          Equipment Details / Cable Details / Calibration Details / Other
          Testing Parameters, plus the fixed 4-probe grid. Every value is
          typed by the user — nothing is prefilled from any sample. */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Zap className="h-4 w-4 text-cyan-700" />
            Weld Scan Testing Parameters
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 space-y-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <tbody>
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700 w-1/3">
                    Date of Examination
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      type="date"
                      className="h-8 text-sm"
                      value={header.vwsDateOfExamination}
                      onChange={(e) => updateHeader("vwsDateOfExamination", e.target.value)}
                    />
                  </td>
                </tr>
                {([
                  ["Testing Standard", "vwsTestingStandard", "e.g. ASME Section V 2023, Article 4"],
                  ["Acceptance Criteria", "vwsAcceptanceCriteria", "e.g. ASME Section VIII Div. 1, Appx. 12"],
                  ["UT Procedure", "vwsUtProcedure", "e.g. Procedure / document number"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      <HeaderSuggestInput
                        className="h-8 text-sm"
                        fieldKey={fieldKey}
                        value={header[fieldKey]}
                        onChange={(v) => updateHeader(fieldKey, v)}
                        placeholder={placeholder}
                      />
                    </td>
                  </tr>
                ))}

                {([
                  ["Equipment Make", "vwsEquipmentMake", "e.g. Olympus / Krautkramer / Sonatest"],
                  ["Equipment Model", "vwsEquipmentModel", "e.g. EPOCH 650 / Arjun 30"],
                  ["Equipment Serial Number", "vwsEquipmentSerialNo", "Instrument serial number"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      {/* Machine Make / Model: restricted dropdowns (identical to
                         the Piping Weld Scan instrument table) with an Other /
                         Custom free-text entry; Serial Number stays free text. */}
                      {fieldKey === "vwsEquipmentMake" || fieldKey === "vwsEquipmentModel" ? (
                        <ConsumableSelector
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          options={fieldKey === "vwsEquipmentMake"
                            ? WS_MACHINE_MAKES
                            : WS_MACHINE_MODELS}
                          placeholder="Select"
                          customPrompt={fieldKey === "vwsEquipmentMake" ? "Enter machine make" : "Enter model"}
                        />
                      ) : (
                        <HeaderSuggestInput
                          className="h-8 text-sm"
                          fieldKey={fieldKey}
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          placeholder={placeholder}
                        />
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                    Calibration Due Date
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      type="date"
                      className="h-8 text-sm"
                      value={header.vwsCalibrationDueDate}
                      onChange={(e) => updateHeader("vwsCalibrationDueDate", e.target.value)}
                    />
                  </td>
                </tr>

                {([
                  ["Cable Length", "vwsCableLength", "e.g. 2.0"],
                  ["Cable Type", "vwsCableType", "e.g. Coaxial"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      {fieldKey === "vwsCableLength" ? (
                        <UnitSuffixInput
                          unit="m"
                          numericOnly
                          inputClassName="h-8 text-sm"
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          placeholder={placeholder}
                        />
                      ) : (
                        <HeaderSuggestInput
                          className="h-8 text-sm"
                          fieldKey={fieldKey}
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          placeholder={placeholder}
                        />
                      )}
                    </td>
                  </tr>
                ))}

                {/* Calibration Block — dropdown (5 canonical options shared
                    with the piping weld scan); legacy free-text values stay
                    selectable so an old record is never silently changed. */}
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700 w-1/3">
                    Calibration Block
                  </td>
                  <td className="px-2 py-1.5">
                    <Select
                      value={header.vwsCalibrationBlock}
                      onValueChange={(v) => updateHeader("vwsCalibrationBlock", v)}
                    >
                      <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Select" /></SelectTrigger>
                      <SelectContent>
                        {calibrationBlockOptionsWithLegacy(header.vwsCalibrationBlock).map((m) => (
                          <SelectItem key={m} value={m}>{m}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </td>
                </tr>
                {isAdminUser && header.vwsCalibrationBlock && (
                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700 w-1/3 align-top">
                      Exact specification (admin)
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-8 text-sm"
                        value={header.vwsCalibrationBlockSpec}
                        onChange={(e) => updateHeader("vwsCalibrationBlockSpec", e.target.value)}
                        placeholder="Exact step values / specification of the selected block, e.g. Steps 2, 4, 6, 8, 10, 12, 16, 20, 25 mm"
                      />
                    </td>
                  </tr>
                )}
                {([
                  ["Calibration Block Material / MOC", "vwsCalibrationBlockMoc", "Material of the calibration block"],
                  ["Reference Reflector", "vwsReferenceReflector", "e.g. Side drilled hole / flat bottom hole"],
                  ["Reference Level", "vwsReferenceLevel", "e.g. 100% DAC / 50% DAC"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      <HeaderSuggestInput
                        className="h-8 text-sm"
                        fieldKey={fieldKey}
                        value={header[fieldKey]}
                        onChange={(v) => updateHeader(fieldKey, v)}
                        placeholder={placeholder}
                      />
                    </td>
                  </tr>
                ))}

                {([
                  ["Flaw Sizing Technique", "vwsFlawSizingTechnique", "e.g. DAC / dB drop / AWS"],
                  ["Surface Temperature", "vwsSurfaceTemperature", "Enter temperature", "temp"],
                  ["Method", "vwsTestingMethod", "e.g. Contact pulse echo"],
                  ["Couplant", "vwsCouplant", "e.g. Gel / oil / glycerine"],
                  ["Surface Preparation", "vwsSurfacePreparation", "Select surface preparation", "prep"],
                  ["Surface Finish", "vwsSurfaceFinish", "e.g. Smooth / machined / as welded"],
                  ["Extent of Scanning", "vwsExtentOfScanning", "e.g. 100% of weld length, 150 mm beam spread"],
                ] as const).map(([label, fieldKey, placeholder, kind]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      {kind === "temp" ? (
                        /* Numeric only, with a fixed non-editable °C unit —
                           the user types just the number (same behaviour as
                           the DPT Surface Temperature field). */
                        <UnitSuffixInput
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          unit="°C"
                          numericOnly
                          placeholder="Enter °C"
                        />
                      ) : kind === "prep" ? (
                        /* Same predefined options as the DPT Surface
                           Preparation dropdown (Grinding / Buffing / Wire
                           Brushing) + Custom free text. */
                        <DptSelectControl
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          options={DPT_SURFACE_PREPARATION_OPTIONS}
                          placeholder="Select surface preparation"
                          customLabel="Custom"
                        />
                      ) : kind === "numeric" ? (
                        <NumericTextInput
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                        />
                      ) : (
                        <HeaderSuggestInput
                          className="h-8 text-sm"
                          fieldKey={fieldKey}
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          placeholder={placeholder}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

          </div>
          {/* ─── Probe Details: fixed 4-probe grid ─── */}
          {header.reportType !== "RLE" && (
          <div className="border-t border-zinc-200 p-4 space-y-3">
            <div>
              <div className="text-sm font-semibold text-zinc-700">Probe Details</div>
            </div>
            <div className="overflow-x-auto">
              <table className="report-table-font w-full text-xs border-collapse">
                <thead className="bg-[#f1f4f9] text-zinc-800">
                  <tr>
                    <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 170 }}>Probe</th>
                    <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 90 }}>Probe Angle</th>
                    <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 130 }}>Frequency</th>
                    <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 130 }}>Probe Size</th>
                    <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 150 }}>Serial Number</th>
                  </tr>
                </thead>
                <tbody>
                  {parseVwsProbes(header.vwsProbeDetails).map((probe, idx) => (
                    <tr key={idx} className="hover:bg-muted/30">
                      <td className="border border-zinc-300 px-2 py-1.5 font-medium text-zinc-700">
                        {probe.probeType === "Longitudinal Wave" ? "Longitudinal Wave Probe" : "Shear Wave Probe"}
                      </td>
                      <td className="border border-zinc-300 px-2 py-1.5 text-center text-zinc-700">
                        {probe.probeAngle}
                      </td>
                      <td className="border border-zinc-300 p-1">
                        <UnitSuffixInput
                          unit="MHz"
                          numericOnly
                          inputClassName="h-8 text-xs"
                          value={probe.frequency}
                          onChange={(v) => updateVwsProbe(idx, { frequency: v })}
                          placeholder="e.g. 4"
                        />
                      </td>
                      <td className="border border-zinc-300 p-1">
                        <Input
                          className="h-8 text-xs"
                          value={probe.probeSize}
                          onChange={(e) => updateVwsProbe(idx, { probeSize: e.target.value })}
                          placeholder="e.g. 10 mm × 10 mm"
                        />
                      </td>
                      <td className="border border-zinc-300 p-1">
                        <Input
                          className="h-8 text-xs"
                          value={probe.serialNo}
                          onChange={(e) => updateVwsProbe(idx, { serialNo: e.target.value })}
                          placeholder="Probe serial number"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          )}
        </CardContent>
      </Card>

      {/* ═══ B. WELD SCAN TESTING DETAILS ═══
          Dynamic table — Vessel column set: Sl. No | Component |
          Plate / Weld ID | Weld Dimension | Probe Angle | Probe Frequency |
          Observation & Result. Rows can be added / removed, every cell is
          editable, serial numbers are auto-generated. Component and
          Plate / Weld ID offer suggestions but accept any custom value. */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">Weld Scan Testing Details</CardTitle>
            </div>
            <Button onClick={addVwsRow} size="sm">
              <Plus className="mr-1 h-4 w-4" /> Add Row
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-zinc-800">
                <tr>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 40 }}>Sl. No</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 140 }}>Component</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 170 }}>Plate / Weld ID</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 140 }}>Weld Dimension</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 110 }}>Probe Angle</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 130 }}>Probe Frequency</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 220 }}>Observation</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 110 }}>Result</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 70 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {vwsRows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="text-center py-6 text-muted-foreground border border-zinc-300">
                      No rows yet.
                    </td>
                  </tr>
                )}
                {vwsRows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-muted/30">
                    <td className="border border-zinc-300 p-1 text-center tabular-nums">{idx + 1}</td>
                    <td className="border border-zinc-300 p-1">
                      {header.reportType === "RLE" ? (
                        /* RLA (RLE): the Component dropdown uses the
                           standard Select alignment shared with the other
                           report tables (with an Other / Custom free-text
                           entry — custom values stay supported). */
                        <ConsumableSelector
                          value={row.component}
                          onChange={(v) => updateVwsRow(idx, { component: v })}
                          options={VWS_COMPONENT_SUGGESTIONS}
                          placeholder="Select"
                          customPrompt="Enter component"
                        />
                      ) : (
                        /* VESSEL_WELD_SCAN: locked dropdown — picking a
                           predefined Component fixes the value (no free-text
                           editing). "Other / Custom" reveals a separate text
                           input; switching back to a predefined option hides
                           it and applies the selected value. Legacy saved
                           values outside the list reopen as Custom. */
                        <ConsumableSelector
                          value={row.component}
                          onChange={(v) => updateVwsRow(idx, { component: v })}
                          options={VWS_COMPONENT_SUGGESTIONS}
                          placeholder="Select"
                          customPrompt="Enter component"
                        />
                      )}
                    </td>
                    <td className="border border-zinc-300 p-1">
                      {/* Weld ID — locked dropdown + separate Custom input
                          (same behaviour as the Component cell above). */}
                      <ConsumableSelector
                        value={row.plateWeldId}
                        onChange={(v) => updateVwsRow(idx, { plateWeldId: v })}
                        options={VWS_PLATE_WELD_ID_SUGGESTIONS}
                        placeholder="Select"
                        customPrompt="Enter weld ID (e.g. Circumferential Weld)"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      {/* Weld Dimension — the unit is FIXED to mm: not
                          editable, not selectable. Numeric entry only. */}
                      <UnitSuffixInput
                        unit="mm"
                        numericOnly
                        inputClassName="h-8 text-xs"
                        value={row.weldDimension}
                        onChange={(v) => updateVwsRow(idx, { weldDimension: v })}
                        placeholder="e.g. 600"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      {/* Probe Angle — the preset angles plus Custom;
                          selecting Custom shows a numeric-only input (the
                          stored value is the typed number, never the word
                          "Custom"). */}
                      <DptSelectControl
                        compact
                        value={row.probeAngle}
                        onChange={(v) => updateVwsRow(idx, { probeAngle: v })}
                        options={VWS_PROBE_ANGLE_OPTIONS}
                        placeholder="Select"
                        customUnit="°"
                        numericOnly
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <UnitSuffixInput
                        unit="MHz"
                        numericOnly
                        inputClassName="h-8 text-xs"
                        value={row.probeFrequency}
                        onChange={(v) => updateVwsRow(idx, { probeFrequency: v })}
                        placeholder="e.g. 4"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Textarea
                        rows={1}
                        className="text-xs min-h-[32px] py-1"
                        value={row.observationResult}
                        onChange={(e) => updateVwsRow(idx, { observationResult: e.target.value })}
                        placeholder={header.reportType === "RLE" ? "Enter observation" : "No Significant Indication Observed / Accept / Reject or custom text"}
                      />
                      {header.reportType !== "RLE" && (
                        /* RLA (RLE): the predefined Observation quick options
                           are removed — the field is plain free text. Other
                           report types keep their quick options. */
                        <div className="flex flex-wrap gap-1 mt-1">
                          {VWS_OBSERVATION_QUICK_OPTIONS.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              className={`px-1.5 py-0.5 text-[10px] rounded border transition-colors ${
                                row.observationResult === opt
                                  ? "bg-[#f1f4f9] text-zinc-800 border-[#9ca3af]"
                                  : "bg-white text-zinc-600 border-zinc-300 hover:bg-cyan-50"
                              }`}
                              onClick={() => updateVwsRow(idx, { observationResult: opt })}
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="border border-zinc-300 p-1 align-middle">
                      {header.reportType === "RLE" ? (
                        <RleResultCell
                          value={row.result}
                          customValue={row.resultCustom}
                          onChange={(v) => updateVwsRow(idx, { result: v })}
                          onCustomChange={(v) => updateVwsRow(idx, { resultCustom: v })}
                          ariaLabel={`Result row ${idx + 1}`}
                        />
                      ) : (
                        <ResultSelectCell
                          value={row.result}
                          onChange={(v) => updateVwsRow(idx, { result: v })}
                          ariaLabel={`Result row ${idx + 1}`}
                        />
                      )}
                    </td>
                    <td className="border border-zinc-300 p-1">
                      {/* Per-row Save — persists the weld scan rows without
                          requiring a whole-form save; a brief "Saved ✓"
                          confirms success. Same placement/style as the UT
                          component-row Save. */}
                      <div className="flex flex-col items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-1.5 text-[10px]"
                          onClick={() => saveVwsRow(idx)}
                          disabled={saving}
                          title="Save this weld scan row"
                        >
                          {vwsRowSaved[idx] ? (
                            <>
                              <CheckCircle2 className="mr-0.5 h-3 w-3 text-emerald-600" />
                              Saved
                            </>
                          ) : (
                            "Save"
                          )}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                          onClick={() => removeVwsRow(idx)}
                          title="Remove row"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>


      {/* Step 2 navigation */}
      {/* Combined NDT report: the DPT block (last section) renders the single nav bar */}
      {(header.reportType !== "VESSEL_COMBINED" && header.reportType !== "RLE") && (
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={goPrevious}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Previous
        </Button>
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        <Button onClick={proceedToNext} disabled={saving}>
          Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
      )}

        {/* RLE — the photographs of this section upload HERE, inside the
            section itself (never a separate step). Same upload UI, preview,
            caption and remove behaviour as the per-method image pools. */}
        {header.reportType === "RLE" && (
          <MethodPhotoSection
            title="UT Weld Scan Photographs"
            description="Upload the photographs for the Ultrasonic Weld Scanning section — six per page in the PDF"
            photos={methodPhotos.WELD_SCAN ?? []}
            onFiles={(files) => void handleMethodPhotoUpload("WELD_SCAN", files)}
            showFigureNumbers
            onRemove={(photoId, idx) => void removeMethodPhoto("WELD_SCAN", photoId, idx)}
            onCaption={(idx, caption) => updateMethodPhotoCaption("WELD_SCAN", idx, caption)}
            onBlurCaption={savePhotoCaption}
            reportId={editingPipelineReportId}
          />
        )}
      </>
      )} {/* end step 2 — VESSEL WELD SCAN */}

      {/* ═══ STEP 2 (VESSEL MPT): MAGNETIC PARTICLE TESTING REPORT ═══ */}
      {step === 2 && (header.reportType === "VESSEL_MPT" || header.reportType === "VESSEL_COMBINED" || header.reportType === "RLE") && (
      <>
      {/* ═══ A. MAGNETIC PARTICLE TESTING PARAMETERS ═══ */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Magnet className="h-4 w-4 text-[#1e3a5f]" />
            Magnetic Particle Testing Parameters
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <tbody>
                {/* Date of Examination — editable date field */}
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700 w-1/3">
                    Date of Examination
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      type="date"
                      className="h-8 text-sm"
                      value={header.mptDateOfExamination}
                      onChange={(e) => updateHeader("mptDateOfExamination", e.target.value)}
                    />
                  </td>
                </tr>
                {([
                  ["Testing Standard", "mptTestingStandard", "e.g. ASME Section V 2023, Article 7"],
                  ["Acceptance Criteria", "mptAcceptanceCriteria", "e.g. ASME Section VIII Div. 1, Appx. 6"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      <HeaderSuggestInput
                        className="h-8 text-sm"
                        fieldKey={fieldKey}
                        value={header[fieldKey]}
                        onChange={(v) => updateHeader(fieldKey, v)}
                        placeholder={placeholder}
                      />
                    </td>
                  </tr>
                ))}
                {/* Instrument / Calibration Date — calendar picker */}
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                    Instrument / Calibration Date
                  </td>
                  <td className="px-2 py-1.5">
                    <Input type="date" className="h-8 text-sm"
                      value={header.mptCalibrationDate}
                      onChange={(e) => updateHeader("mptCalibrationDate" as keyof ReportHeader, e.target.value as never)}
                    />
                  </td>
                </tr>

                {/* Shared parameter rows — Surface & Preparation / Equipment
                    Details / Testing Method / Testing Timing (one source for
                    all three MPT report types). The RLA module's Type of
                    Magnetization omits HWDC (client request); Vessel MPT and
                    Combined keep the full list. */}
                <MptParamRows
                  prefix="mpt"
                  header={header}
                  updateHeader={updateHeader}
                  magnetizationOptions={header.reportType === "RLE" ? RLE_MPT_MAGNETIZATION_OPTIONS : undefined}
                />
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ═══ B. CONSUMABLE DETAILS ═══
          Make / Product / Description entry for each of the two consumables
          (White Contrast, Wet Magnetic Particle Ink / Suspension). Lot Number
          and Expiry Date were removed from the form and the PDF (the DB keeps
          the legacy columns for old records). */}
      {header.reportType !== "RLE" && (
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Magnet className="h-4 w-4 text-[#1e3a5f]" />
            Consumable Details
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <thead>
                <tr className="bg-[#f1f4f9] text-[#1f2937]">
                  <th className="border border-[#9ca3af] px-2 py-2 text-center w-1/5">Consumable</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Make</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Product / Description</th>
                </tr>
              </thead>
              <tbody>
                {([
                  ["White Contrast", "vmptWhiteContrast"],
                  ["Wet Magnetic Particle Ink / Suspension", "vmptInk"],
                ] as const).map(([label, prefix]) => (
                  <tr key={prefix} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-8 text-sm"
                        value={header[`${prefix}Make` as keyof ReportHeader] as string}
                        onChange={(e) => updateHeader(`${prefix}Make` as keyof ReportHeader, e.target.value as never)}
                        placeholder="e.g. Magnaflux"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-8 text-sm"
                        value={header[`${prefix}Product` as keyof ReportHeader] as string}
                        onChange={(e) => updateHeader(`${prefix}Product` as keyof ReportHeader, e.target.value as never)}
                        placeholder="Product / description"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      )}

      {/* ═══ C. MAGNETIC PARTICLE TESTING DETAILS ═══
          Editable table: Part Details | ID | Weld Dimension | Size of
          Indication Approx. (mm) | Observation & Result. Rows can be
          added / removed and every cell is editable. Serial numbers are
          auto-generated. Nothing is hardcoded — all values are typed by
          the user. */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">Magnetic Particle Testing Details</CardTitle>
            </div>
            <Button onClick={addVmptRow} size="sm">
              <Plus className="mr-1 h-4 w-4" /> Add Row
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-[#1f2937]">
                <tr>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 40 }}>Sl. No</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 160 }}>Part Details</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 90 }}>ID</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 110 }}>Weld Dimension (mm)</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 90 }}>No. of Joints</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 110 }}>Size of Indication Approx. (mm)</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 200 }}>Observation</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 110 }}>Result</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 70 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {vmptRows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="text-center py-6 text-muted-foreground border border-zinc-300">
                      No rows yet.
                    </td>
                  </tr>
                )}
                {vmptRows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-muted/30">
                    <td className="border border-zinc-300 p-1 text-center tabular-nums">{idx + 1}</td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        className="h-8 text-xs"
                        value={row.partDetails}
                        onChange={(e) => updateVmptRow(idx, { partDetails: e.target.value })}
                        placeholder="e.g. Shell weld / nozzle weld"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        className="h-8 text-xs"
                        value={row.idNo}
                        onChange={(e) => updateVmptRow(idx, { idNo: e.target.value })}
                        placeholder="ID"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <UnitSuffixInput
                        unit="mm"
                        numericOnly
                        inputClassName="h-8 text-xs text-center"
                        value={row.weldDimension}
                        onChange={(v) => updateVmptRow(idx, { weldDimension: v })}
                        placeholder="e.g. 10"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <NumericTextInput
                        inputClassName="h-8 text-xs text-center"
                        value={row.noOfJoints}
                        onChange={(v) => updateVmptRow(idx, { noOfJoints: v })}
                        placeholder="e.g. 12"
                        ariaLabel="No. of Joints"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <NumericTextInput
                        inputClassName="h-8 text-xs text-center"
                        value={row.indicationSize}
                        onChange={(v) => updateVmptRow(idx, { indicationSize: v })}
                        placeholder="e.g. Nil or number"
                        allowNil
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Textarea
                        rows={1}
                        className="text-xs min-h-[32px] py-1"
                        value={row.observationResult}
                        onChange={(e) => updateVmptRow(idx, { observationResult: e.target.value })}
                        placeholder="e.g. No relevant indication"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1 align-middle">
                      {header.reportType === "RLE" ? (
                        <RleResultCell
                          value={row.result}
                          customValue={row.resultCustom}
                          onChange={(v) => updateVmptRow(idx, { result: v })}
                          onCustomChange={(v) => updateVmptRow(idx, { resultCustom: v })}
                          ariaLabel={`Result row ${idx + 1}`}
                        />
                      ) : (
                        <ResultSelectCell
                          value={row.result}
                          onChange={(v) => updateVmptRow(idx, { result: v })}
                          ariaLabel={`Result row ${idx + 1}`}
                        />
                      )}
                    </td>
                    <td className="border border-zinc-300 p-1">
                      {/* Per-row Save — persists the MPT rows without
                          requiring a whole-form save; same placement/style
                          as the UT component-row Save. */}
                      <div className="flex flex-col items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-1.5 text-[10px]"
                          onClick={() => saveVmptRow(idx)}
                          disabled={saving}
                          title="Save this MPT row"
                        >
                          {vmptRowSaved[idx] ? (
                            <>
                              <CheckCircle2 className="mr-0.5 h-3 w-3 text-emerald-600" />
                              Saved
                            </>
                          ) : (
                            "Save"
                          )}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                          onClick={() => removeVmptRow(idx)}
                          title="Remove row"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>


      {/* Step 2 navigation */}
      {/* Combined NDT report: the DPT block (last section) renders the single nav bar */}
      {(header.reportType !== "VESSEL_COMBINED" && header.reportType !== "RLE") && (
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={goPrevious}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Previous
        </Button>
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        <Button onClick={proceedToNext} disabled={saving}>
          Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
      )}

        {/* RLE — the photographs of this section upload HERE, inside the
            section itself (never a separate step). Same upload UI, preview,
            caption and remove behaviour as the per-method image pools. */}
        {header.reportType === "RLE" && (
          <MethodPhotoSection
            title="MPT Photographs"
            description="Upload the photographs for the Magnetic Particle Testing section — six per page in the PDF"
            photos={methodPhotos.MPT ?? []}
            onFiles={(files) => void handleMethodPhotoUpload("MPT", files)}
            showFigureNumbers
            onRemove={(photoId, idx) => void removeMethodPhoto("MPT", photoId, idx)}
            onCaption={(idx, caption) => updateMethodPhotoCaption("MPT", idx, caption)}
            onBlurCaption={savePhotoCaption}
            reportId={editingPipelineReportId}
          />
        )}
      </>
      )} {/* end step 2 — VESSEL MPT */}

      {/* ═══ STEP 2 (VESSEL DPT): DYE PENETRANT TESTING PARAMETERS,
          CONSUMABLE DETAILS, AND TESTING DETAILS TABLE ═══
          Structure mirrors the sample vessel DPT report:
            A. Dye Penetrant Testing Parameters (17 editable fields)
            B. Consumable Details (Solvent / Penetrant / Developer, each
               with Make / Product / Batch Number / Expiry Date)
            C. Dye Penetrant Testing Details (editable table:
               Part Details | Type of Weld | Size of Indication Approx. (mm) |
               Observation & Result)
          Photographs are captured in Step 3 (shared with all report types)
          and rendered in the PDF under "Inspection Photographs". */}
      {step === 2 && (header.reportType === "VESSEL_DPT" || header.reportType === "VESSEL_COMBINED" || header.reportType === "RLE") && (
      <>
      {/* ═══ A. DYE PENETRANT TESTING PARAMETERS ═══ */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Droplet className="h-4 w-4 text-zinc-800" />
            Dye Penetrant Testing Parameters
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <tbody>
                {/* Date of Examination — editable date field */}
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-4 py-2.5 font-medium text-zinc-700 w-1/3">
                    Date of Examination
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      type="date"
                      className="h-9 text-sm"
                      value={header.dptDateOfExamination}
                      onChange={(e) => updateHeader("dptDateOfExamination", e.target.value)}
                    />
                  </td>
                </tr>
                {/* Flat rows — ONE continuous table with the SAME row order
                    and structure as the Piping DPT form (the section-based
                    layout was removed per the DPT form redesign). Each
                    family keeps its own field keys, placeholders and
                    typing rules — no field, option or saved value changes. */}
                {([
                  ["Testing Standard", "dptTestingStandard", "e.g. ASME Section V 2023, Article 6"],
                  ["Acceptance Criteria", "dptAcceptanceCriteria", "e.g. ASME Section VIII Div. 1, Appx. 8, Clause 8.4"],
                  ["Surface Preparation", "dptSurfacePreparation", "e.g. Grinding and wire brush"],
                  ["Surface Temperature", "dptSurfaceTemperature", "e.g. 32 °C"],
                  ["Penetrant Type", "dptPenetrantType", "e.g. Colour contrast (visible), solvent removable"],
                  ["Method of Pre-cleaning", "dptMethodOfPreCleaning", "e.g. Solvent cleaning"],
                  ["Drying Time After Pre-cleaning", "dptDryingTimeAfterPreCleaning", "e.g. 5 minutes"],
                  ["Method of Applying Penetrant", "dptMethodOfApplyingPenetrant", "e.g. Spray"],
                  ["Penetrating Time", "dptPenetratingTime", "e.g. 10 minutes"],
                  ["Method of Removing Excess Penetrant", "dptMethodOfRemovingExcessPenetrant", "e.g. Solvent wipe"],
                  ["Method of Applying Developer", "dptMethodOfApplyingDeveloper", "e.g. Spray"],
                  ["Development Time", "dptDevelopmentTime", "e.g. 10 minutes"],
                  ["Interpretation Time", "dptInterpretationTime", "e.g. 10 minutes"],
                  ["Lighting Equipment", "dptLightingEquipment", "e.g. LED torch ≥ 1000 lux"],
                  ["Post Cleaning", "dptPostCleaning", "e.g. Solvent wipe / Water wash"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-4 py-2.5 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-3 py-2">
                      <DptParamControl
                        fieldKey={fieldKey}
                        value={header[fieldKey]}
                        onChange={(v) => updateHeader(fieldKey, v)}
                        fallbackPlaceholder={placeholder}
                      numericOnly
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ═══ B. CONSUMABLE DETAILS ═══
          Separate Type / Make + Product / Description entry for each of
          the three consumables (Batch Number / Expiry Date columns were
          removed per the DPT redesign — legacy saved values are kept in
          the database but are no longer collected or displayed). All
          values are typeable — nothing is hardcoded. */}
      {header.reportType !== "RLE" && (
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Droplet className="h-4 w-4 text-zinc-800" />
            Consumable Details
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <thead>
                <tr className="bg-[#f1f4f9] text-zinc-800">
                  <th className="border border-zinc-200 px-3 py-2.5 text-center w-1/5">Consumable</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center">Type / Make</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center">Product / Description</th>
                </tr>
              </thead>
              <tbody>
                {([
                  ["Solvent", "vdptSolvent"],
                  ["Penetrant", "vdptPenetrant"],
                  ["Developer", "vdptDeveloper"],
                ] as const).map(([label, prefix]) => (
                  <tr key={prefix} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-4 py-2.5 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        className="h-9 text-sm"
                        value={header[`${prefix}Make` as keyof ReportHeader] as string}
                        onChange={(e) => updateHeader(`${prefix}Make` as keyof ReportHeader, e.target.value as never)}
                        placeholder="e.g. Magnaflux"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        className="h-9 text-sm"
                        value={header[`${prefix}Product` as keyof ReportHeader] as string}
                        onChange={(e) => updateHeader(`${prefix}Product` as keyof ReportHeader, e.target.value as never)}
                        placeholder="e.g. SKC-01 cleaner"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      )}

      {/* ═══ C. DYE PENETRANT TESTING DETAILS ═══
          Redesigned column set: Sl. No. | Part Details | Type of Weld |
          Weld Dimension | Type of Indication | Size of Indication (mm) |
          Observation & Result | Actions. Editable table — rows can be
          added / removed and every cell is editable. Serial numbers are
          auto-generated. Rows come from the shared DptObservation storage
          (description → Part Details, weldType → Type of Weld,
          weldDimension → Weld Dimension, indicationType → Type of
          Indication, indicationSize → Size of Indication,
          observationResult → Observation & Result with legacy remarks
          fallback).
      */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">Dye Penetrant Testing Details</CardTitle>
            </div>
            <Button onClick={addDptObservation} size="sm">
              <Plus className="mr-1 h-4 w-4" /> Add Row
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-zinc-800">
                <tr>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 44 }}>Sl. No.</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 170 }}>Part Details</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 110 }}>Type of Weld</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 110 }}>Weld Dimension (mm)</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 90 }}>No. of Joints</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 130 }}>Type of Indication</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 100 }}>Size of Indication (mm)</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 200 }}>Observation</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 110 }}>Result</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 80 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {dptObservations.length === 0 && (
                  <tr>
                    <td colSpan={10} className="text-center py-6 text-muted-foreground border border-zinc-300">
                      No rows yet.
                    </td>
                  </tr>
                )}
                {dptObservations.map((row, idx) => (
                  <tr key={idx} className="hover:bg-muted/30">
                    <td className="border border-zinc-300 p-1 text-center tabular-nums">{row.serialNo}</td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        className="h-8 text-xs"
                        value={row.description}
                        onChange={(e) => updateDptObservation(idx, { description: e.target.value })}
                        placeholder="e.g. Nozzle N6 weld"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select
                        value={row.weldType || ""}
                        onValueChange={(v) => updateDptObservation(idx, { weldType: v, ...(v !== "Other" ? { customWeldType: "" } : {}) })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select" /></SelectTrigger>
                        <SelectContent>
                          {VESSEL_WELD_TYPE_OPTIONS.map((w) => (
                            <SelectItem key={w} value={w}>{w}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {row.weldType === "Other" && (
                        <Input
                          className="mt-1 h-7 text-xs"
                          value={row.customWeldType}
                          onChange={(e) => updateDptObservation(idx, { customWeldType: e.target.value })}
                          placeholder="Specify weld type"
                        />
                      )}
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <UnitSuffixInput
                        unit="mm"
                        numericOnly
                        inputClassName="h-8 text-xs text-center"
                        value={row.weldDimension}
                        onChange={(v) => updateDptObservation(idx, { weldDimension: v })}
                        placeholder="e.g. 150"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <NumericTextInput
                        inputClassName="h-8 text-xs text-center"
                        value={row.noOfJoints}
                        onChange={(v) => updateDptObservation(idx, { noOfJoints: v })}
                        ariaLabel="No. of Joints"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <DptSelectControl
                        compact
                        value={row.indicationType}
                        onChange={(v) => updateDptObservation(idx, { indicationType: v })}
                        options={DPT_INDICATION_TYPE_OPTIONS}
                        placeholder="Select indication type"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <UnitSuffixInput
                        unit="mm"
                        inputClassName="h-8 text-xs text-center"
                        value={row.indicationSize}
                        onChange={(v) => updateDptObservation(idx, { indicationSize: v })}
                        placeholder="e.g. Nil or number"
                        numericOnly
                        allowNil
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Textarea
                        rows={1}
                        className="text-xs min-h-[32px] py-1"
                        value={row.observationResult}
                        onChange={(e) => updateDptObservation(idx, { observationResult: e.target.value })}
                        placeholder="e.g. No relevant indication"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1 align-middle">
                      {header.reportType === "RLE" ? (
                        <RleResultCell
                          value={row.resultStatus}
                          customValue={row.resultCustom}
                          onChange={(v) => updateDptObservation(idx, { resultStatus: v })}
                          onCustomChange={(v) => updateDptObservation(idx, { resultCustom: v })}
                          ariaLabel={`Result row ${idx + 1}`}
                        />
                      ) : (
                      <ResultSelectCell
                        value={row.resultStatus}
                        onChange={(v) => updateDptObservation(idx, { resultStatus: v })}
                        ariaLabel={`Result row ${idx + 1}`}
                      />
                      )}
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <div className="flex flex-col gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[10px]"
                          onClick={() => saveDptObservation(idx)}
                          disabled={saving}
                          title="Save row"
                        >
                          <Save className="h-3 w-3" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                          onClick={() => deleteDptObservationApi(idx)}
                          title="Delete row"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </td>                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>


        {/* RLE — DPT photographs upload HERE, inside the DPT section
            (never a separate step). Same upload UI as the per-method pools. */}
        {header.reportType === "RLE" && (
          <MethodPhotoSection
            title="DPT Photographs"
            description="Upload the photographs for the Dye Penetrant Testing section — six per page in the PDF"
            photos={methodPhotos.DPT ?? []}
            onFiles={(files) => void handleMethodPhotoUpload("DPT", files)}
            showFigureNumbers
            onRemove={(photoId, idx) => void removeMethodPhoto("DPT", photoId, idx)}
            onCaption={(idx, caption) => updateMethodPhotoCaption("DPT", idx, caption)}
            onBlurCaption={savePhotoCaption}
            reportId={editingPipelineReportId}
          />
        )}

        {/* ═══ RLE — SECTION 5: HARDNESS TESTING ═══
            The fifth RLE section. The parameter and details tables reuse
            the Hardness Testing module's own tables VERBATIM (same
            headings, columns, dropdowns, add/remove-row behaviour and the
            auto-computed Average) — the Hardness module itself is
            untouched. Photographs upload inline with the same per-method
            pool UI. */}
        {header.reportType === "RLE" && (
        <>
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Gauge className="h-4 w-4 text-indigo-700" />
            Hardness Testing
          </CardTitle>
          <CardDescription>
            Reuses the Hardness Testing module's parameter and details tables — the Average row is calculated automatically (empty fields are ignored) and each joint carries one Accept / Reject result.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {/* 5a — Hardness Testing Parameters (the Instrument Used table) */}
          <div className="space-y-2">
            <Label className="text-sm font-semibold">Hardness Testing Parameters</Label>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] border text-sm">
                <tbody>
                  <tr>
                    <td className="w-64 border bg-[#f1f4f9] px-3 py-2 font-semibold">Instrument Make &amp; Model</td>
                    <td className="border px-2 py-1.5">
                      {/* Plain typed input — no dropdown, no Custom choice. */}
                      <Input
                        value={rleHardness.instrument.makeModel}
                        onChange={(e) => patchRleHardness({ instrument: { ...rleHardness.instrument, makeModel: e.target.value } })}
                        placeholder="Type the instrument make and model directly"
                        className="h-8 text-sm"
                      />
                    </td>
                  </tr>
                  <tr>
                    <td className="border bg-[#f1f4f9] px-3 py-2 font-semibold">Instrument Sl. No.</td>
                    <td className="border px-2 py-1.5">
                      <Input
                        value={rleHardness.instrument.slNo}
                        onChange={(e) => patchRleHardness({ instrument: { ...rleHardness.instrument, slNo: e.target.value } })}
                        placeholder={`Reference example: ${HARDNESS_SL_NO_EXAMPLE} — enter the actual serial number`}
                        className="h-8 text-sm"
                      />
                    </td>
                  </tr>
                  <tr>
                    <td className="border bg-[#f1f4f9] px-3 py-2 font-semibold">Type of Instrument</td>
                    <td className="border px-2 py-1.5">
                      <RleHardnessCustomSelect
                        value={rleHardness.instrument.type}
                        customValue={rleHardness.instrument.typeCustom}
                        options={HARDNESS_INSTRUMENT_TYPE_OPTIONS}
                        onValue={(v) => patchRleHardness({ instrument: { ...rleHardness.instrument, type: v } })}
                        onCustomValue={(v) => patchRleHardness({ instrument: { ...rleHardness.instrument, typeCustom: v } })}
                        placeholder="Select instrument type"
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              Make &amp; Model is typed directly. Type of Instrument keeps the reference options; Custom opens a text field for any other type.
            </p>
          </div>

          {/* 5b — Hardness Testing Details (summary info + joint readings) */}
          <div className="space-y-2">
            <Label className="text-sm font-semibold">Hardness Testing Details</Label>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border text-sm">
                <tbody>
                  <tr>
                    <td className="w-56 border bg-[#f1f4f9] px-3 py-2 font-semibold">MOC</td>
                    <td className="border px-2 py-1.5">
                      <Input value={rleHardness.summary.moc} onChange={(e) => patchRleHardness({ summary: { ...rleHardness.summary, moc: e.target.value } })} placeholder="Type the MOC" className="h-8 text-sm" />
                    </td>
                  </tr>
                  <tr>
                    <td className="border bg-[#f1f4f9] px-3 py-2 font-semibold">Acceptance Criteria</td>
                    <td className="border px-2 py-1.5">
                      <Input value={rleHardness.summary.acceptanceCriteria} onChange={(e) => patchRleHardness({ summary: { ...rleHardness.summary, acceptanceCriteria: e.target.value } })} placeholder="Type the acceptance criteria" className="h-8 text-sm" />
                    </td>
                  </tr>
                  <tr>
                    <td className="border bg-[#f1f4f9] px-3 py-2 font-semibold">Value / Unit</td>
                    <td className="border px-2 py-1.5">
                      <div className="flex items-center gap-2">
                        <Input
                          value={rleHardness.summary.acceptanceValue}
                          onChange={(e) => patchRleHardness({ summary: { ...rleHardness.summary, acceptanceValue: e.target.value } })}
                          placeholder="Acceptance value"
                          className="h-8 w-40 text-sm"
                        />
                        <div className="w-52 shrink-0">
                          <RleHardnessCustomSelect
                            value={rleHardness.summary.unit}
                            customValue={rleHardness.summary.unitCustom}
                            options={HARDNESS_UNIT_OPTIONS}
                            onValue={(v) => patchRleHardness({ summary: { ...rleHardness.summary, unit: v } })}
                            onCustomValue={(v) => patchRleHardness({ summary: { ...rleHardness.summary, unitCustom: v } })}
                            placeholder="Select unit"
                          />
                        </div>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* One independent readings table per joint — EXACTLY the
                Hardness Testing module's table structure: identification
                cells + ONE joint-level Result spanning all reading rows and
                the Average row, Add Reading (+) alongside Parent Metal-1. */}
            {rleHardness.resultGroups.map((group, gi) => (
              <div key={group.id} className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold">
                    Joint Group {gi + 1}{group.jointNo.trim() ? ` — Joint ${group.jointNo.trim()}` : ""}
                  </h4>
                  <div className="flex items-center gap-1">
                    {/* Per-group Save — persists the hardness readings (the
                        full rleHardnessData blob) without requiring a
                        whole-form save; same pattern as the other row-level
                        Save buttons. */}
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => saveRleHardnessGroup(group.id)}
                      disabled={saving}
                      title="Save this joint group's readings"
                    >
                      {rleGroupSaved[group.id] ? (
                        <>
                          <CheckCircle2 className="mr-1 h-3 w-3 text-emerald-600" />
                          Saved
                        </>
                      ) : (
                        "Save"
                      )}
                    </Button>
                    {rleHardness.resultGroups.length > 1 && (
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-red-600" onClick={() => removeRleResultGroup(group.id)}>
                        <Trash2 className="mr-1 h-3 w-3" /> Remove Joint (−)
                      </Button>
                    )}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[980px] border text-sm">
                    <thead>
                      <tr>
                        <th className="w-14 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Sl.No.</th>
                        <th className="w-40 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Description</th>
                        <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Joint No.</th>
                        {HARDNESS_MEASUREMENT_COLUMNS.map((c, ci) => (
                          <th key={c.key} className="border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">
                            <span className="inline-flex items-center gap-1">
                              {c.label}{rleUnitStr ? ` (${rleUnitStr})` : ""}
                              {ci === 0 && (
                                <button
                                  type="button"
                                  title="Add Reading (+)"
                                  onClick={() => addRleReadingRow(group.id)}
                                  className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-zinc-400 text-[10px] leading-none text-zinc-600 hover:bg-amber-50 hover:border-amber-500 hover:text-amber-700"
                                >
                                  +
                                </button>
                              )}
                            </span>
                          </th>
                        ))}
                        <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.readings.map((row, ri) => (
                        <tr key={row.id}>
                          {ri === 0 ? (
                            <>
                              <td className="border px-1 py-1 text-center align-middle" rowSpan={group.readings.length}>
                                <Input value={group.slNo} onChange={(e) => patchRleResultGroup(group.id, { slNo: e.target.value })} placeholder="1" className="h-8 text-center text-sm" />
                              </td>
                              <td className="border px-1 py-1 align-middle" rowSpan={group.readings.length}>
                                <Input value={group.description} onChange={(e) => patchRleResultGroup(group.id, { description: e.target.value })} placeholder="Type the description" className="h-8 text-sm" />
                              </td>
                              <td className="border px-1 py-1 text-center align-middle" rowSpan={group.readings.length}>
                                <Input value={group.jointNo} onChange={(e) => patchRleResultGroup(group.id, { jointNo: e.target.value })} placeholder="Joint No." className="h-8 text-center text-sm" />
                              </td>
                            </>
                          ) : null}
                          {HARDNESS_MEASUREMENT_COLUMNS.map((c) => (
                            <td key={c.key} className="border px-1 py-1">
                              <div className="flex items-center gap-1">
                                <Input
                                  value={row.values[c.key] ?? ""}
                                  onChange={(e) => setRleReading(group.id, row.id, c.key, e.target.value)}
                                  inputMode="decimal"
                                  className="h-8 text-sm"
                                />
                                {c.key === "pm1" && group.readings.length > 1 && (
                                  <button
                                    type="button"
                                    title="Remove Reading (−)"
                                    onClick={() => removeRleReadingRow(group.id, row.id)}
                                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-zinc-300 text-xs text-red-600 hover:bg-red-50"
                                  >
                                    −
                                  </button>
                                )}
                              </div>
                            </td>
                          ))}
                          {ri === 0 ? (
                            <td className="border px-1 py-1 text-center align-middle" rowSpan={group.readings.length + 1}>
                              <Select value={group.result ?? ""} onValueChange={(v) => setRleGroupResult(group.id, v)}>
                                <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                                <SelectContent>
                                  {HARDNESS_RESULT_OPTIONS.map((o) => (
                                    <SelectItem key={o} value={o}>{o}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </td>
                          ) : null}
                        </tr>
                      ))}
                      <tr>
                        <td className="border bg-[#f8fafc] px-2 py-1 text-sm font-bold" colSpan={3}>Average</td>
                        {HARDNESS_MEASUREMENT_COLUMNS.map((c) => (
                          <td key={c.key} className="border bg-[#f8fafc] px-2 py-1 text-center text-sm font-bold">
                            {hardnessColumnAverage(group, c.key) || "—"}
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" className="h-8" onClick={addRleResultGroup}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Joint (+)
              </Button>
              <span className="text-xs text-muted-foreground">
                Each joint keeps its own independent readings — Average is calculated automatically from the entered readings (empty fields are ignored) and cannot be edited.
              </span>
            </div>
          </div>

          {/* 5c — Hardness Testing Photographs (inline, HARDNESS pool) */}
          <MethodPhotoSection
            title="Hardness Testing Photographs"
            description="Upload the photographs for the Hardness Testing section — six per page in the PDF"
            photos={methodPhotos.HARDNESS ?? []}
            onFiles={(files) => void handleMethodPhotoUpload("HARDNESS", files)}
            showFigureNumbers
            onRemove={(photoId, idx) => void removeMethodPhoto("HARDNESS", photoId, idx)}
            onCaption={(idx, caption) => updateMethodPhotoCaption("HARDNESS", idx, caption)}
            onBlurCaption={savePhotoCaption}
            reportId={editingPipelineReportId}
          />
        </CardContent>
      </Card>
        </>
        )}

      {/* Step 2 navigation */}
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={goPrevious}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Previous
        </Button>
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        <Button onClick={proceedToNext} disabled={saving}>
          Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
      </>
      )} {/* end step 2 — VESSEL DPT */}

      {/* ═══ STEP 2 (TANK DPT): STORAGE TANK DYE PENETRANT TESTING ═══ */}
      {step === 2 && header.reportType === "TANK_DPT" && (
      <>
      {/* ═══ A. DYE PENETRANT TESTING PARAMETERS ═══ */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Droplet className="h-4 w-4 text-fuchsia-700" />
            Dye Penetrant Testing Parameters
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <tbody>
                {/* Date of Examination — editable date field */}
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-4 py-2.5 font-medium text-zinc-700 w-1/3">
                    Date of Examination
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      type="date"
                      className="h-9 text-sm"
                      value={header.tdptDateOfExamination}
                      onChange={(e) => updateHeader("tdptDateOfExamination", e.target.value)}
                    />
                  </td>
                </tr>
                {/* Flat rows — ONE continuous table with the SAME row order
                    and structure as the Piping DPT form (the section-based
                    layout was removed per the DPT form redesign). Each
                    family keeps its own field keys, placeholders and
                    typing rules — no field, option or saved value changes. */}
                {([
                  ["Testing Standard", "tdptTestingStandard", "e.g. ASME Section V 2023, Article 6"],
                  ["Acceptance Criteria", "tdptAcceptanceCriteria", "e.g. ASME Section VIII Div. 1, Appx. 8, Clause 8.4"],
                  ["Surface Preparation", "tdptSurfacePreparation", "e.g. Grinding and wire brush"],
                  ["Surface Temperature", "tdptSurfaceTemperature", "e.g. 32 °C"],
                  ["Penetrant Type", "tdptPenetrantType", "e.g. Colour contrast (visible), solvent removable"],
                  ["Method of Pre-cleaning", "tdptMethodOfPreCleaning", "e.g. Solvent cleaning"],
                  ["Drying Time After Pre-cleaning", "tdptDryingTimeAfterPreCleaning", "e.g. 5 minutes"],
                  ["Method of Applying Penetrant", "tdptMethodOfApplyingPenetrant", "e.g. Spray"],
                  ["Penetrating Time", "tdptPenetratingTime", "e.g. 10 minutes"],
                  ["Method of Removing Excess Penetrant", "tdptMethodOfRemovingExcessPenetrant", "e.g. Solvent wipe"],
                  ["Method of Applying Developer", "tdptMethodOfApplyingDeveloper", "e.g. Spray"],
                  ["Development Time", "tdptDevelopmentTime", "e.g. 10 minutes"],
                  ["Interpretation Time", "tdptInterpretationTime", "e.g. 10 minutes"],
                  ["Lighting Equipment", "tdptLightingEquipment", "e.g. LED torch ≥ 1000 lux"],
                  ["Post Cleaning", "tdptPostCleaning", "e.g. Solvent wipe / Water wash"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-4 py-2.5 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-3 py-2">
                      <DptParamControl
                        fieldKey={fieldKey}
                        value={header[fieldKey]}
                        onChange={(v) => updateHeader(fieldKey, v)}
                        fallbackPlaceholder={placeholder}
                      numericOnly
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ═══ B. CONSUMABLE DETAILS ═══
          Separate Type / Make + Product / Description entry for each of
          the three consumables (Batch Number / Expiry Date columns were
          removed per the DPT redesign — legacy saved values are kept in
          the database but are no longer collected or displayed). All
          values are typeable — nothing is hardcoded. */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Droplet className="h-4 w-4 text-fuchsia-700" />
            Consumable Details
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <thead>
                <tr className="bg-[#f1f4f9] text-zinc-800">
                  <th className="border border-zinc-200 px-3 py-2.5 text-center w-1/5">Consumable</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center">Type / Make</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center">Product / Description</th>
                </tr>
              </thead>
              <tbody>
                {([
                  ["Solvent", "tdptSolvent"],
                  ["Penetrant", "tdptPenetrant"],
                  ["Developer", "tdptDeveloper"],
                ] as const).map(([label, prefix]) => (
                  <tr key={prefix} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-4 py-2.5 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        className="h-9 text-sm"
                        value={header[`${prefix}Make` as keyof ReportHeader] as string}
                        onChange={(e) => updateHeader(`${prefix}Make` as keyof ReportHeader, e.target.value as never)}
                        placeholder="e.g. Magnaflux"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        className="h-9 text-sm"
                        value={header[`${prefix}Product` as keyof ReportHeader] as string}
                        onChange={(e) => updateHeader(`${prefix}Product` as keyof ReportHeader, e.target.value as never)}
                        placeholder="e.g. SKC-01 cleaner"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ═══ C. DYE PENETRANT TESTING DETAILS ═══
          Redesigned column set: Sl. No. | Part Details | Type of Weld |
          Weld Dimension | Type of Indication | Size of Indication (mm) |
          Observation & Result | Actions. Rows are stored as the
          tdptObservationRows JSON column on the report itself. Rows can
          be added / removed and every cell is editable. Serial numbers
          are auto-generated. Legacy rows keep their stored idNo value in
          the JSON (it is no longer a displayed column but is preserved
          on save).
      */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">Dye Penetrant Testing Details</CardTitle>
            </div>
            <Button onClick={addTdptRow} size="sm">
              <Plus className="mr-1 h-4 w-4" /> Add Row
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-zinc-800">
                <tr>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 44 }}>Sl. No.</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 170 }}>Part Details</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 110 }}>Type of Weld</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 110 }}>Weld Dimension (mm)</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 90 }}>No. of Joints</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 130 }}>Type of Indication</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 100 }}>Size of Indication (mm)</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 200 }}>Observation</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 110 }}>Result</th>
                  <th className="border border-zinc-200 px-3 py-2.5 text-center" style={{ minWidth: 80 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {tdptRows.length === 0 && (
                  <tr>
                    <td colSpan={10} className="text-center py-6 text-muted-foreground border border-zinc-300">
                      No rows yet.
                    </td>
                  </tr>
                )}
                {tdptRows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-muted/30">
                    <td className="border border-zinc-300 p-1 text-center tabular-nums">{idx + 1}</td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        className="h-8 text-xs"
                        value={row.partDetails}
                        onChange={(e) => updateTdptRow(idx, { partDetails: e.target.value })}
                        placeholder="e.g. Course-1 vertical seam weld"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select
                        value={row.weldType || ""}
                        onValueChange={(v) => updateTdptRow(idx, { weldType: v, ...(v !== "Other" ? { customWeldType: "" } : {}) })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select" /></SelectTrigger>
                        <SelectContent>
                          {TANK_WELD_TYPE_OPTIONS.map((w) => (
                            <SelectItem key={w} value={w}>{w}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {row.weldType === "Other" && (
                        <Input
                          className="mt-1 h-7 text-xs"
                          value={row.customWeldType}
                          onChange={(e) => updateTdptRow(idx, { customWeldType: e.target.value })}
                          placeholder="Specify weld type"
                        />
                      )}
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <UnitSuffixInput
                        unit="mm"
                        numericOnly
                        inputClassName="h-8 text-xs text-center"
                        value={row.weldDimension}
                        onChange={(v) => updateTdptRow(idx, { weldDimension: v })}
                        placeholder="e.g. 150"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <NumericTextInput
                        inputClassName="h-8 text-xs text-center"
                        value={row.noOfJoints}
                        onChange={(v) => updateTdptRow(idx, { noOfJoints: v })}
                        ariaLabel="No. of Joints"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <DptSelectControl
                        compact
                        value={row.indicationType}
                        onChange={(v) => updateTdptRow(idx, { indicationType: v })}
                        options={DPT_INDICATION_TYPE_OPTIONS}
                        placeholder="Select indication type"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <UnitSuffixInput
                        unit="mm"
                        inputClassName="h-8 text-xs text-center"
                        value={row.indicationSize}
                        onChange={(v) => updateTdptRow(idx, { indicationSize: v })}
                        placeholder="e.g. Nil or number"
                        numericOnly
                        allowNil
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Textarea
                        rows={1}
                        className="text-xs min-h-[32px] py-1"
                        value={row.observationResult}
                        onChange={(e) => updateTdptRow(idx, { observationResult: e.target.value })}
                        placeholder="e.g. No relevant indication"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1 align-middle">
                      <ResultSelectCell
                        value={row.result}
                        onChange={(v) => updateTdptRow(idx, { result: v })}
                        ariaLabel={`Result row ${idx + 1}`}
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <div className="flex justify-center">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                          onClick={() => removeTdptRow(idx)}
                          title="Remove row"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </td>                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>


      {/* Step 2 navigation */}
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={goPrevious}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Previous
        </Button>
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        <Button onClick={proceedToNext} disabled={saving}>
          Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
      </>
      )} {/* end step 2 — TANK DPT */}
      {/* ═══ STEP 2 (TANK MPT): STORAGE TANK MAGNETIC PARTICLE TESTING ═══ */}
      {step === 2 && header.reportType === "TANK_MPT" && (
      <>
      {/* ═══ A. MAGNETIC PARTICLE TESTING PARAMETERS ═══ */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Magnet className="h-4 w-4 text-[#1e3a5f]" />
            Magnetic Particle Testing Parameters
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <tbody>
                {/* Date of Examination — editable date field */}
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700 w-1/3">
                    Date of Examination
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      type="date"
                      className="h-8 text-sm"
                      value={header.tmptDateOfExamination}
                      onChange={(e) => updateHeader("tmptDateOfExamination", e.target.value)}
                    />
                  </td>
                </tr>
                {([
                  ["Testing Standard", "tmptTestingStandard", "e.g. ASME Section V 2023, Article 7"],
                  ["Acceptance Criteria", "tmptAcceptanceCriteria", "e.g. ASME Section VIII Div. 1, Appx. 6"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      <HeaderSuggestInput
                        className="h-8 text-sm"
                        fieldKey={fieldKey}
                        value={header[fieldKey]}
                        onChange={(v) => updateHeader(fieldKey, v)}
                        placeholder={placeholder}
                      />
                    </td>
                  </tr>
                ))}
                {/* Instrument / Calibration Date — calendar picker */}
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                    Instrument / Calibration Date
                  </td>
                  <td className="px-2 py-1.5">
                    <Input type="date" className="h-8 text-sm"
                      value={header.tmptCalibrationDate}
                      onChange={(e) => updateHeader("tmptCalibrationDate" as keyof ReportHeader, e.target.value as never)}
                    />
                  </td>
                </tr>

                {/* Shared parameter rows — Surface & Preparation / Equipment
                    Details / Testing Method / Testing Timing (one source for
                    all three MPT report types). */}
                <MptParamRows prefix="tmpt" header={header} updateHeader={updateHeader} />
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ═══ B. CONSUMABLE DETAILS ═══
          Make / Product / Description entry for each of the two consumables
          (White Contrast, Wet Magnetic Particle Ink / Suspension). Lot Number
          and Expiry Date were removed from the form and the PDF (the DB keeps
          the legacy columns for old records). */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Magnet className="h-4 w-4 text-[#1e3a5f]" />
            Consumable Details
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <thead>
                <tr className="bg-[#f1f4f9] text-[#1f2937]">
                  <th className="border border-[#9ca3af] px-2 py-2 text-center w-1/5">Consumable</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Make</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Product / Description</th>
                </tr>
              </thead>
              <tbody>
                {([
                  ["White Contrast", "tmptWhiteContrast"],
                  ["Wet Magnetic Particle Ink / Suspension", "tmptInk"],
                ] as const).map(([label, prefix]) => (
                  <tr key={prefix} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-8 text-sm"
                        value={header[`${prefix}Make` as keyof ReportHeader] as string}
                        onChange={(e) => updateHeader(`${prefix}Make` as keyof ReportHeader, e.target.value as never)}
                        placeholder="e.g. Magnaflux"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-8 text-sm"
                        value={header[`${prefix}Product` as keyof ReportHeader] as string}
                        onChange={(e) => updateHeader(`${prefix}Product` as keyof ReportHeader, e.target.value as never)}
                        placeholder="Product / description"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ═══ C. MAGNETIC PARTICLE TESTING DETAILS ═══
          Editable table: Part Details | ID | Weld Dimension | Size of
          Indication Approx. (mm) | Observation & Result. Rows are stored
          as the tmptRows JSON column on the report itself. Rows can be
          added / removed and every cell is editable. Serial numbers are
          auto-generated. Nothing is hardcoded — all values are typed by
          the user. */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">Magnetic Particle Testing Details</CardTitle>
            </div>
            <Button onClick={addTmptRow} size="sm">
              <Plus className="mr-1 h-4 w-4" /> Add Row
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-[#1f2937]">
                <tr>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 40 }}>Sl. No</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 160 }}>Part Details</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 90 }}>ID</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 110 }}>Weld Dimension (mm)</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 90 }}>No. of Joints</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 110 }}>Size of Indication Approx. (mm)</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 200 }}>Observation</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 110 }}>Result</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 70 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {tmptRows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="text-center py-6 text-muted-foreground border border-zinc-300">
                      No rows yet.
                    </td>
                  </tr>
                )}
                {tmptRows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-muted/30">
                    <td className="border border-zinc-300 p-1 text-center tabular-nums">{idx + 1}</td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        className="h-8 text-xs"
                        value={row.partDetails}
                        onChange={(e) => updateTmptRow(idx, { partDetails: e.target.value })}
                        placeholder="e.g. Course-1 vertical seam weld"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        className="h-8 text-xs"
                        value={row.idNo}
                        onChange={(e) => updateTmptRow(idx, { idNo: e.target.value })}
                        placeholder="ID"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <UnitSuffixInput
                        unit="mm"
                        numericOnly
                        inputClassName="h-8 text-xs text-center"
                        value={row.weldDimension}
                        onChange={(v) => updateTmptRow(idx, { weldDimension: v })}
                        placeholder="e.g. 10"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <NumericTextInput
                        inputClassName="h-8 text-xs text-center"
                        value={row.noOfJoints}
                        onChange={(v) => updateTmptRow(idx, { noOfJoints: v })}
                        placeholder="e.g. 12"
                        ariaLabel="No. of Joints"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <NumericTextInput
                        inputClassName="h-8 text-xs text-center"
                        value={row.indicationSize}
                        onChange={(v) => updateTmptRow(idx, { indicationSize: v })}
                        placeholder="e.g. Nil or number"
                        allowNil
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Textarea
                        rows={1}
                        className="text-xs min-h-[32px] py-1"
                        value={row.observationResult}
                        onChange={(e) => updateTmptRow(idx, { observationResult: e.target.value })}
                        placeholder="e.g. No relevant indication"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1 align-middle">
                      <ResultSelectCell
                        value={row.result}
                        onChange={(v) => updateTmptRow(idx, { result: v })}
                        ariaLabel={`Result row ${idx + 1}`}
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <div className="flex justify-center">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                          onClick={() => removeTmptRow(idx)}
                          title="Remove row"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>


      {/* Step 2 navigation */}
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={goPrevious}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Previous
        </Button>
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        <Button onClick={proceedToNext} disabled={saving}>
          Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
      </>
      )} {/* end step 2 — TANK MPT */}
      {/* ═══ STEP 2 (TANK WELD SCAN): STORAGE TANK WELD SCAN ═══ */}
      {step === 2 && header.reportType === "TANK_WELD_SCAN" && (
      <>
      {/* ═══ A. WELD SCAN TESTING PARAMETERS ═══
          Clean two-column table layout grouped into General Information /
          Equipment Details / Cable Details / Calibration Details / Other
          Testing Parameters, plus the fixed 4-probe grid. Every value is
          typed by the user — nothing is prefilled from any sample. */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Zap className="h-4 w-4 text-sky-700" />
            Weld Scan Testing Parameters
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 space-y-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <tbody>
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700 w-1/3">
                    Date of Examination
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      type="date"
                      className="h-8 text-sm"
                      value={header.twsDateOfExamination}
                      onChange={(e) => updateHeader("twsDateOfExamination", e.target.value)}
                    />
                  </td>
                </tr>
                {([
                  ["Testing Standard", "twsTestingStandard", "e.g. ASME Section V 2023, Article 4"],
                  ["Acceptance Criteria", "twsAcceptanceCriteria", "e.g. ASME Section VIII Div. 1, Appx. 12"],
                  ["UT Procedure", "twsUtProcedure", "e.g. Procedure / document number"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      <HeaderSuggestInput
                        className="h-8 text-sm"
                        fieldKey={fieldKey}
                        value={header[fieldKey]}
                        onChange={(v) => updateHeader(fieldKey, v)}
                        placeholder={placeholder}
                      />
                    </td>
                  </tr>
                ))}

                {([
                  ["Equipment Make", "twsEquipmentMake", "e.g. Olympus / Krautkramer / Sonatest"],
                  ["Equipment Model", "twsEquipmentModel", "e.g. EPOCH 650 / Arjun 30"],
                  ["Equipment Serial Number", "twsEquipmentSerialNo", "Instrument serial number"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      {/* Machine Make / Model: restricted dropdowns (identical to
                         the Piping Weld Scan instrument table) with an Other /
                         Custom free-text entry; Serial Number stays free text. */}
                      {fieldKey === "twsEquipmentMake" || fieldKey === "twsEquipmentModel" ? (
                        <ConsumableSelector
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          options={fieldKey === "twsEquipmentMake"
                            ? WS_MACHINE_MAKES
                            : WS_MACHINE_MODELS}
                          placeholder="Select"
                          customPrompt={fieldKey === "twsEquipmentMake" ? "Enter machine make" : "Enter model"}
                        />
                      ) : (
                        <HeaderSuggestInput
                          className="h-8 text-sm"
                          fieldKey={fieldKey}
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          placeholder={placeholder}
                        />
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                    Calibration Due Date
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      type="date"
                      className="h-8 text-sm"
                      value={header.twsCalibrationDueDate}
                      onChange={(e) => updateHeader("twsCalibrationDueDate", e.target.value)}
                    />
                  </td>
                </tr>

                {([
                  ["Cable Length", "twsCableLength", "e.g. 2.0"],
                  ["Cable Type", "twsCableType", "e.g. Coaxial"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      {fieldKey === "twsCableLength" ? (
                        <UnitSuffixInput
                          unit="m"
                          numericOnly
                          inputClassName="h-8 text-sm"
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          placeholder={placeholder}
                        />
                      ) : (
                        <HeaderSuggestInput
                          className="h-8 text-sm"
                          fieldKey={fieldKey}
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          placeholder={placeholder}
                        />
                      )}
                    </td>
                  </tr>
                ))}

                {([
                  ["Calibration Block", "twsCalibrationBlock", "e.g. V1 / V2 / ASME basic calibration block"],
                  ["Calibration Block Material / MOC", "twsCalibrationBlockMoc", "Material of the calibration block"],
                  ["Reference Reflector", "twsReferenceReflector", "e.g. Side drilled hole / flat bottom hole"],
                  ["Reference Level", "twsReferenceLevel", "e.g. 100% DAC / 50% DAC"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      <HeaderSuggestInput
                        className="h-8 text-sm"
                        fieldKey={fieldKey}
                        value={header[fieldKey]}
                        onChange={(v) => updateHeader(fieldKey, v)}
                        placeholder={placeholder}
                      />
                    </td>
                  </tr>
                ))}

                {([
                  ["Flaw Sizing Technique", "twsFlawSizingTechnique", "e.g. DAC / dB drop / AWS"],
                  ["Surface Temperature", "twsSurfaceTemperature", "Enter temperature", "temp"],
                  ["Method", "twsTestingMethod", "e.g. Contact pulse echo"],
                  ["Couplant", "twsCouplant", "e.g. Gel / oil / glycerine"],
                  ["Surface Preparation", "twsSurfacePreparation", "Select surface preparation", "prep"],
                  ["Surface Finish", "twsSurfaceFinish", "e.g. Smooth / machined / as welded"],
                  ["Extent of Scanning", "twsExtentOfScanning", "e.g. 100% of weld length, 150 mm beam spread"],
                ] as const).map(([label, fieldKey, placeholder, kind]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      {kind === "temp" ? (
                        /* Numeric only, with a fixed non-editable °C unit —
                           the user types just the number (same behaviour as
                           the DPT Surface Temperature field). */
                        <UnitSuffixInput
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          unit="°C"
                          numericOnly
                          placeholder="Enter °C"
                        />
                      ) : kind === "prep" ? (
                        /* Same predefined options as the DPT Surface
                           Preparation dropdown (Grinding / Buffing / Wire
                           Brushing) + Custom free text. */
                        <DptSelectControl
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          options={DPT_SURFACE_PREPARATION_OPTIONS}
                          placeholder="Select surface preparation"
                          customLabel="Custom"
                        />
                      ) : kind === "numeric" ? (
                        <NumericTextInput
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                        />
                      ) : (
                        <HeaderSuggestInput
                          className="h-8 text-sm"
                          fieldKey={fieldKey}
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          placeholder={placeholder}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* ─── Probe Details: fixed 4-probe grid ─── */}
          <div className="border-t border-zinc-200 p-4 space-y-3">
            <div>
              <div className="text-sm font-semibold text-zinc-700">Probe Details</div>
            </div>
            <div className="overflow-x-auto">
              <table className="report-table-font w-full text-xs border-collapse">
                <thead className="bg-[#f1f4f9] text-zinc-800">
                  <tr>
                    <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 170 }}>Probe</th>
                    <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 90 }}>Probe Angle</th>
                    <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 130 }}>Frequency</th>
                    <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 130 }}>Probe Size</th>
                    <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 150 }}>Serial Number</th>
                  </tr>
                </thead>
                <tbody>
                  {parseVwsProbes(header.twsProbeDetails).map((probe, idx) => (
                    <tr key={idx} className="hover:bg-muted/30">
                      <td className="border border-zinc-300 px-2 py-1.5 font-medium text-zinc-700">
                        {probe.probeType === "Longitudinal Wave" ? "Longitudinal Wave Probe" : "Shear Wave Probe"}
                      </td>
                      <td className="border border-zinc-300 px-2 py-1.5 text-center text-zinc-700">
                        {probe.probeAngle}
                      </td>
                      <td className="border border-zinc-300 p-1">
                        <UnitSuffixInput
                          unit="MHz"
                          numericOnly
                          inputClassName="h-8 text-xs"
                          value={probe.frequency}
                          onChange={(v) => updateTwsProbe(idx, { frequency: v })}
                          placeholder="e.g. 4"
                        />
                      </td>
                      <td className="border border-zinc-300 p-1">
                        <Input
                          className="h-8 text-xs"
                          value={probe.probeSize}
                          onChange={(e) => updateTwsProbe(idx, { probeSize: e.target.value })}
                          placeholder="e.g. 10 mm × 10 mm"
                        />
                      </td>
                      <td className="border border-zinc-300 p-1">
                        <Input
                          className="h-8 text-xs"
                          value={probe.serialNo}
                          onChange={(e) => updateTwsProbe(idx, { serialNo: e.target.value })}
                          placeholder="Probe serial number"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ═══ B. WELD SCAN TESTING DETAILS ═══
          Dynamic table — Tank column set: Sl. No | Course / Plate |
          Weld Seam ID | Weld Dimension | Probe Angle | Probe Frequency |
          Observation & Result. Rows are stored as the twsDetailRows JSON
          column on the report itself. Rows can be added / removed, every
          cell is editable, serial numbers are auto-generated. Course /
          Plate and Weld Seam ID offer suggestions but accept any custom
          value. */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">Weld Scan Testing Details</CardTitle>
            </div>
            <Button onClick={addTwsRow} size="sm">
              <Plus className="mr-1 h-4 w-4" /> Add Row
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-zinc-800">
                <tr>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 40 }}>Sl. No</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 140 }}>Course / Plate</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 170 }}>Weld Seam ID</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 140 }}>Weld Dimension</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 110 }}>Probe Angle</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 130 }}>Probe Frequency</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 220 }}>Observation</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 110 }}>Result</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 70 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {twsRows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="text-center py-6 text-muted-foreground border border-zinc-300">
                      No rows yet.
                    </td>
                  </tr>
                )}
                {twsRows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-muted/30">
                    <td className="border border-zinc-300 p-1 text-center tabular-nums">{idx + 1}</td>
                    <td className="border border-zinc-300 p-1">
                      {/* TANK_WELD_SCAN Component — locked dropdown: a
                          predefined choice is fixed and cannot be typed
                          over. "Other / Custom" reveals a separate text
                          input; switching back applies the selected value.
                          Legacy values outside the list reopen as Custom. */}
                      <ConsumableSelector
                        value={row.component}
                        onChange={(v) => updateTwsRow(idx, { component: v })}
                        options={TWS_COMPONENT_SUGGESTIONS}
                        placeholder="Select"
                        customPrompt="Enter component"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      {/* Weld Seam ID — locked dropdown + separate Custom
                          input (same behaviour as the Component cell). */}
                      <ConsumableSelector
                        value={row.plateWeldId}
                        onChange={(v) => updateTwsRow(idx, { plateWeldId: v })}
                        options={TWS_WELD_SEAM_ID_SUGGESTIONS}
                        placeholder="Select"
                        customPrompt="Enter weld seam ID"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        className="h-8 text-xs"
                        value={row.weldDimension}
                        onChange={(e) => updateTwsRow(idx, { weldDimension: e.target.value })}
                        placeholder="e.g. L600 mm × T24 mm"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select
                        value={row.probeAngle || undefined}
                        onValueChange={(v) => updateTwsRow(idx, { probeAngle: v })}
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="Select" />
                        </SelectTrigger>
                        <SelectContent>
                          {TWS_PROBE_ANGLE_OPTIONS.map((a) => (
                            <SelectItem key={a} value={a}>{a}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <UnitSuffixInput
                        unit="MHz"
                        numericOnly
                        inputClassName="h-8 text-xs"
                        value={row.probeFrequency}
                        onChange={(v) => updateTwsRow(idx, { probeFrequency: v })}
                        placeholder="e.g. 4"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Textarea
                        rows={1}
                        className="text-xs min-h-[32px] py-1"
                        value={row.observationResult}
                        onChange={(e) => updateTwsRow(idx, { observationResult: e.target.value })}
                        placeholder="No Significant Indication Observed / Accept / Reject or custom text"
                      />
                      <div className="flex flex-wrap gap-1 mt-1">
                        {TWS_OBSERVATION_QUICK_OPTIONS.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            className={`px-1.5 py-0.5 text-[10px] rounded border transition-colors ${
                              row.observationResult === opt
                                ? "bg-[#f1f4f9] text-zinc-800 border-[#9ca3af]"
                                : "bg-white text-zinc-600 border-zinc-300 hover:bg-sky-50"
                            }`}
                            onClick={() => updateTwsRow(idx, { observationResult: opt })}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="border border-zinc-300 p-1 align-middle">
                      <ResultSelectCell
                        value={row.result}
                        onChange={(v) => updateTwsRow(idx, { result: v })}
                        ariaLabel={`Result row ${idx + 1}`}
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <div className="flex justify-center">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                          onClick={() => removeTwsRow(idx)}
                          title="Remove row"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>


      {/* Step 2 navigation */}
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={goPrevious}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Previous
        </Button>
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        <Button onClick={proceedToNext} disabled={saving}>
          Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
      </>
      )} {/* end step 2 — TANK WELD SCAN */}
      {/* ═══ STEP 2 (TANK UT THICKNESS MEASUREMENT) ═══
          Shown only for TANK_UTM reports. Storage tanks are vertical
          cylindrical equipment — every course / plate component is
          measured at the 12 / 3 / 6 / 9 o'clock positions; each position
          starts with ONE reading input and "+ Add Reading" appends more
          slots (no limit) that can be removed again. Minimum Measured
          Thickness is read-only and auto-calculated from ALL readings of
          the row on every change.
          Completely separate from the Vessel UT Thickness Measurement
          Step 2 and from the Piping Thickness Measurement Step 2 — both
          stay untouched. */}
      {step === 2 && header.reportType === "TANK_UTM" && (
      <>
        {/* ═══ A. UT THICKNESS MEASUREMENT PARAMETERS ═══ */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Gauge className="h-4 w-4 text-teal-700" />
              UT Thickness Measurement Parameters
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0 space-y-0">
            <div className="overflow-x-auto">
              <table className="report-table-font w-full text-sm border-collapse">
                <tbody>
                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700 w-1/3">
                      Date of Examination
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        type="date"
                        className="h-8 text-sm"
                        value={header.tutmDateOfExamination}
                        onChange={(e) => updateHeader("tutmDateOfExamination", e.target.value)}
                      />
                    </td>
                  </tr>
                  {([
                    ["Testing Standard", "tutmTestingStandard", "e.g. API 653 / ASME Section V 2023, Article 4"],
                    ["Acceptance Criteria", "tutmAcceptanceCriteria", "e.g. API 653 minimum thickness tables"],
                    ["UT Procedure", "tutmUtProcedure", "e.g. Procedure / document number"],
                  ] as const).map(([label, fieldKey, placeholder]) => (
                    <tr key={fieldKey} className="border-b border-zinc-200">
                      <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                        {label}
                      </td>
                      <td className="px-2 py-1.5">
                        <HeaderSuggestInput
                          className="h-8 text-sm"
                          fieldKey={fieldKey}
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          placeholder={placeholder}
                        />
                      </td>
                    </tr>
                  ))}

                  {([
                    ["Equipment Make", "tutmEquipmentMake"],
                    ["Equipment Model", "tutmEquipmentModel"],
                    ["Equipment Serial Number", "tutmEquipmentSerialNo"],
                  ] as const).map(([label, fieldKey]) => (
                    <tr key={fieldKey} className="border-b border-zinc-200">
                      <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                        {label}
                      </td>
                      <td className="px-2 py-1.5">
                        {/* Make / Model: the Piping Weld Scan instrument
                            dropdowns (shared WS_MACHINE_MAKES / WS_MACHINE_
                            MODELS lists) with an Other / Custom free-text
                            entry; Serial Number stays free text. */}
                        {fieldKey === "tutmEquipmentMake" || fieldKey === "tutmEquipmentModel" ? (
                          <ConsumableSelector
                            value={header[fieldKey]}
                            onChange={(v) => updateHeader(fieldKey, v)}
                            options={fieldKey === "tutmEquipmentMake" ? WS_MACHINE_MAKES : WS_MACHINE_MODELS}
                            placeholder="Select"
                            customPrompt={fieldKey === "tutmEquipmentMake" ? "Enter machine make" : "Enter model"}
                          />
                        ) : (
                          <HeaderSuggestInput
                            className="h-8 text-sm"
                            fieldKey={fieldKey}
                            value={header[fieldKey]}
                            onChange={(v) => updateHeader(fieldKey, v)}
                            placeholder="Instrument serial number"
                          />
                        )}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Calibration Due Date
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        type="date"
                        className="h-8 text-sm"
                        value={header.tutmCalibrationDueDate}
                        onChange={(e) => updateHeader("tutmCalibrationDueDate", e.target.value)}
                      />
                    </td>
                  </tr>

                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Cable Length and Type
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-8 text-sm"
                        value={header.tutmCableLengthAndType}
                        onChange={(e) => updateHeader("tutmCableLengthAndType", e.target.value)}
                        placeholder="e.g. 2.0 meters, Coaxial"
                      />
                    </td>
                  </tr>
                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Type of Crystal
                    </td>
                    <td className="px-2 py-1.5">
                      <ConsumableSelector
                        value={header.tutmTypeOfCrystal}
                        onChange={(v) => updateHeader("tutmTypeOfCrystal", v)}
                        options={VUTM_CRYSTAL_SUGGESTIONS}
                        placeholder="Select"
                        customPrompt="Enter crystal type"
                      />
                    </td>
                  </tr>

                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Calibration Block Dimension / MOC
                    </td>
                    <td className="px-2 py-1.5">
                      {/* The same five canonical calibration blocks the
                          Piping Weld Scan "Calibration Block (DAC Block)"
                          field selects from; a stored legacy free-text
                          value stays selectable so old records never
                          change on save. */}
                      <Select
                        value={header.tutmCalibrationBlock}
                        onValueChange={(v) => updateHeader("tutmCalibrationBlock", v)}
                      >
                        <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Select" /></SelectTrigger>
                        <SelectContent>
                          {calibrationBlockOptionsWithLegacy(header.tutmCalibrationBlock).map((m) => (
                            <SelectItem key={m} value={m}>{m}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                  </tr>

                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Surface Temperature
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-2">
                        <NumericTextInput
                          inputClassName="h-8 text-sm w-32"
                          value={header.tutmSurfaceTemperature}
                          onChange={(v) => updateHeader("tutmSurfaceTemperature", v)}
                          placeholder="e.g. 32"
                          ariaLabel="Surface temperature in degrees Celsius"
                        />
                        <span className="text-sm text-zinc-500">°C</span>
                      </div>
                    </td>
                  </tr>
                  {([
                    ["Method", "tutmMethod", VUTM_METHOD_SUGGESTIONS, "Enter method"],
                    ["Couplant", "tutmCouplant", VUTM_COUPLANT_SUGGESTIONS, "Enter couplant"],
                  ] as const).map(([label, fieldKey, suggestions, customPrompt]) => (
                    <tr key={fieldKey} className="border-b border-zinc-200">
                      <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                        {label}
                      </td>
                      <td className="px-2 py-1.5">
                        <ConsumableSelector
                          value={header[fieldKey]}
                          onChange={(v) => updateHeader(fieldKey, v)}
                          options={suggestions}
                          placeholder="Select"
                          customPrompt={customPrompt}
                        />
                      </td>
                    </tr>
                  ))}
                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Surface Preparation
                    </td>
                    <td className="px-2 py-1.5">
                      {/* Same options as the Piping DPT / MPT Surface
                          Preparation fields, with Other / Custom free text
                          retained. */}
                      <ConsumableSelector
                        value={header.tutmSurfacePreparation}
                        onChange={(v) => updateHeader("tutmSurfacePreparation", v)}
                        options={DPT_SURFACE_PREPARATION_OPTIONS}
                        placeholder="Select"
                        customPrompt="Enter surface preparation"
                      />
                    </td>
                  </tr>
                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      Surface Finish
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-8 text-sm"
                        value={header.tutmSurfaceFinish}
                        onChange={(e) => updateHeader("tutmSurfaceFinish", e.target.value)}
                        placeholder="e.g. Smooth / machined / as welded"
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* ─── Probe Details: repeatable Longitudinal Wave (0°) grid ─── */}
            <div className="border-t border-zinc-200 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-zinc-700">
                    Probe Details — Longitudinal Wave (0°)
                  </div>
                </div>
                <Button onClick={addTutmLwProbe} size="sm" variant="outline">
                  <Plus className="mr-1 h-4 w-4" /> Add Probe Row
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="report-table-font w-full text-xs border-collapse">
                  <thead className="bg-[#f1f4f9] text-zinc-800">
                    <tr>
                      <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 190 }}>Probe</th>
                      <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 90 }}>Probe Angle</th>
                      <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 130 }}>Frequency</th>
                      <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 130 }}>Size</th>
                      <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 150 }}>S.No.</th>
                      <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 60 }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parseVutmLwProbes(header.tutmLwProbeRows).map((probe, idx) => (
                      <tr key={idx} className="hover:bg-muted/30">
                        <td className="border border-zinc-300 px-2 py-1.5 font-medium text-zinc-700">
                          Longitudinal Wave Probe
                        </td>
                        <td className="border border-zinc-300 px-2 py-1.5 text-center text-zinc-700">
                          0°
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* Frequency options shared with the metrology UT
                              probe table; a stored free-text value stays
                              selectable so old rows never change on save. */}
                          <Select
                            value={probe.frequency}
                            onValueChange={(v) => updateTutmLwProbe(idx, { frequency: v })}
                          >
                            <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select" /></SelectTrigger>
                            <SelectContent>
                              {(UT_FREQUENCIES.includes(probe.frequency) || probe.frequency === ""
                                ? UT_FREQUENCIES
                                : [...UT_FREQUENCIES, probe.frequency]).map((m) => (
                                <SelectItem key={m} value={m}>{m}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <UnitSuffixInput
                            unit="mm Ø"
                            numericOnly
                            inputClassName="h-8 text-xs"
                            value={probe.probeSize}
                            onChange={(v) => updateTutmLwProbe(idx, { probeSize: v })}
                            placeholder="e.g. 10"
                          />
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <Input
                            className="h-8 text-xs"
                            value={probe.serialNo}
                            onChange={(e) => updateTutmLwProbe(idx, { serialNo: e.target.value })}
                            placeholder="Probe serial number"
                          />
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <div className="flex justify-center">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                              onClick={() => removeTutmLwProbe(idx)}
                              title="Remove probe row"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ═══ B. UT THICKNESS MEASUREMENT READINGS ═══ */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  UT Thickness Measurement Readings
                </CardTitle>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0 space-y-6">
            {/* ─── B.1 COURSE / PLATE MEASUREMENTS ─── */}
            <div className="p-4 pb-0">
              <div className="flex items-center justify-between mb-2">
                <div className="text-sm font-semibold text-zinc-700">
                  Component Measurements
                </div>
                <Button onClick={addTutmRow} size="sm">
                  <Plus className="mr-1 h-4 w-4" /> Add Component Row
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="report-table-font w-full text-xs border-collapse">
                  <thead className="bg-[#f1f4f9] text-zinc-800">
                    <tr>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 110 }}>MOC</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 100 }}>Comp.<br />Type</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 120 }}>Comp. ID</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 120 }}>Pipe<br />Size</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 90 }}>Sch.</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 90 }}>Nom. THK.</th>
                      <th colSpan={4} className="border border-[#9ca3af] px-2 py-2 text-center">Readings (mm)</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 80 }}>Min. THK.</th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 100 }}>
                        <div>Wall Loss</div>
                        <label className="mt-1 flex items-center justify-center gap-1 text-[9px] font-normal leading-tight cursor-pointer">
                          <Checkbox
                            checked={header.tutmWallLossInReport}
                            onCheckedChange={(v) => updateHeader("tutmWallLossInReport", v === true)}
                            className="h-3 w-3"
                            aria-label="Include Wall Loss in the Final Report"
                          />
                          Include in Final Report
                        </label>
                      </th>
                      <th rowSpan={2} className="border border-[#9ca3af] px-2 py-2 text-center align-middle" style={{ minWidth: 60 }}>Actions</th>
                    </tr>
                    <tr>
                      <th className="border border-[#9ca3af] px-2 py-1.5 text-center font-normal" style={{ minWidth: 160 }}>
                        <div className="flex flex-col items-center leading-tight"><span>12</span><span>O&apos;clock</span></div>
                      </th>
                      <th className="border border-[#9ca3af] px-2 py-1.5 text-center font-normal" style={{ minWidth: 160 }}>
                        <div className="flex flex-col items-center leading-tight"><span>3</span><span>O&apos;clock</span></div>
                      </th>
                      <th className="border border-[#9ca3af] px-2 py-1.5 text-center font-normal" style={{ minWidth: 160 }}>
                        <div className="flex flex-col items-center leading-tight"><span>6</span><span>O&apos;clock</span></div>
                      </th>
                      <th className="border border-[#9ca3af] px-2 py-1.5 text-center font-normal" style={{ minWidth: 160 }}>
                        <div className="flex flex-col items-center leading-tight"><span>9</span><span>O&apos;clock</span></div>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {tutmRows.length === 0 && (
                      <tr>
                        <td colSpan={header.tutmWallLossInReport ? 12 : 11} className="text-center py-6 text-muted-foreground border border-zinc-300">
                          No rows yet.
                        </td>
                      </tr>
                    )}
                    {tutmRows.map((row, idx) => {
                      const isNozzleRow = utmIsNozzleType(row.componentType);
                      // Component ID picker choice: "Custom" mode (manual
                      // text input) is a UI flag — selecting the Custom
                      // option flips the flag, and a stored non-predefined
                      // ID (legacy plate label) re-derives it on load.
                      const compIdChoice = row.componentIdCustom
                        ? "Custom"
                        : VUTM_NOZZLE_ID_SUGGESTIONS.includes(row.componentId) ||
                            !row.componentId
                          ? row.componentId || ""
                          : "Custom";
                      const curSchedShort = row.schedule ? vutmScheduleShort(row.schedule) : "";
                      return (
                      <tr key={idx} className="hover:bg-muted/30 align-top">
                        <td className="border border-zinc-300 p-1">
                          {/* MOC — locked dropdown: a predefined material is
                              fixed and cannot be typed over. "Other / Custom"
                              reveals a separate text input; switching back to
                              a predefined option applies the selected value
                              (updateTutmMoc keeps its schedule-revalidation
                              logic). Legacy stored grades outside the list
                              reopen as Custom with their saved text. */}
                          <ConsumableSelector
                            value={row.moc}
                            onChange={(v) => updateTutmMoc(idx, v)}
                            options={VUTM_MOC_SUGGESTIONS}
                            placeholder="Select"
                            customPrompt="Enter material (e.g. SA516 Gr70)"
                          />
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* Component Type — locked dropdown + separate
                              Custom input. Switching to a non-Nozzle type
                              still clears a predefined N1–N4 Component ID
                              for reselection. */}
                          <ConsumableSelector
                            value={row.componentType}
                            onChange={(type) => {
                              updateTutmRow(idx, {
                                componentType: type,
                                ...(!utmIsNozzleType(type) &&
                                VUTM_NOZZLE_ID_SUGGESTIONS.includes(row.componentId)
                                  ? { componentId: "" }
                                  : {}),
                              });
                            }}
                            options={TUTM_COMPONENT_TYPES}
                            placeholder="Select"
                            customPrompt="Enter component type (e.g. Course-1 / Roof Plate)"
                          />
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* Component ID — Nozzle rows offer N1–N4; any
                              other type offers Custom only. Selecting
                              Custom REPLACES the dropdown with ONE text
                              input (no duplicate field) — the word
                              "Custom" itself is never saved. The small
                              back button returns to the predefined picker.
                              Legacy stored IDs reopen as Custom with their
                              saved text. */}
                          {compIdChoice === "Custom" ? (
                            <div className="flex items-center gap-1">
                              <Input
                                className="h-8 flex-1 text-xs"
                                value={row.componentId}
                                onChange={(e) =>
                                  updateTutmRow(idx, {
                                    componentId: e.target.value,
                                    componentIdCustom: true,
                                  })
                                }
                                placeholder="Enter component ID"
                                aria-label="Custom component ID"
                              />
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 w-6 p-0 shrink-0 text-muted-foreground hover:text-foreground"
                                onClick={() => updateTutmRow(idx, { componentId: "", componentIdCustom: false })}
                                title="Back to the predefined list (N1–N4)"
                              >
                                <X className="h-3 w-3" />
                              </Button>
                            </div>
                          ) : (
                            <Select
                              value={compIdChoice || undefined}
                              onValueChange={(v) => {
                                if (v === "Custom") {
                                  const wasPredef =
                                    VUTM_NOZZLE_ID_SUGGESTIONS.includes(row.componentId);
                                  updateTutmRow(idx, {
                                    componentId: wasPredef ? "" : row.componentId,
                                    componentIdCustom: true,
                                  });
                                } else {
                                  updateTutmRow(idx, { componentId: v, componentIdCustom: false });
                                }
                              }}
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="Select ID" />
                              </SelectTrigger>
                              <SelectContent>
                                {/* Nozzle rows offer N1–N4; any other type
                                    offers Custom only. A stored N1–N4 on a
                                    non-Nozzle row (saved before this rule)
                                    stays visible until the type changes. */}
                                {(isNozzleRow
                                  ? VUTM_NOZZLE_ID_SUGGESTIONS
                                  : VUTM_NOZZLE_ID_SUGGESTIONS.includes(row.componentId)
                                    ? [row.componentId]
                                    : []
                                ).map((s) => (
                                  <SelectItem key={s} value={s}>{s}</SelectItem>
                                ))}
                                <SelectItem value="Custom">Custom</SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* Pipe Size — the same reference-driven dropdown
                              behaviour as the Vessel UT rows: the effective
                              chart's fractional NPS sizes (″ labels, values
                              stored raw); a stored legacy size outside the
                              chart stays selectable; a Custom/unknown MOC
                              with no effective chart keeps the free-text
                              input. An explicit "Clear selection" option
                              lets a wrong pick be removed (clearing the size
                              clears schedule + nominal thickness). */}
                          {(() => {
                            const chart = vutmEffectiveChart(row.moc);
                            const chartSizes = chart === "V"
                              ? vutmVSizeOptions().map((o) => o.value)
                              : vutmHNpsOptions();
                            if (!chart) {
                              return (
                                <Input
                                  className="h-8 text-xs"
                                  value={row.size}
                                  onChange={(e) => updateTutmRow(idx, { size: e.target.value })}
                                  placeholder="e.g. 24 in."
                                  aria-label="Pipe size"
                                />
                              );
                            }
                            const legacy = row.size && !chartSizes.includes(row.size);
                            return (
                              <Select
                                value={row.size}
                                onValueChange={(v) => updateTutmSize(idx, v === SELECT_CLEAR ? "" : v)}
                              >
                                <SelectTrigger className="h-8 text-xs">
                                  <SelectValue placeholder="Select size" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value={SELECT_CLEAR} className="text-muted-foreground">
                                    — Clear selection —
                                  </SelectItem>
                                  {(legacy ? [row.size, ...chartSizes] : chartSizes).map((sz) => (
                                    <SelectItem key={sz} value={sz}>
                                      {pipeSizeLabel(sz)}{legacy && sz === row.size ? " (not in chart)" : ""}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            );
                          })()}
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* Carbon Steel MOC restricts Schedule to the
                              chart-backed columns for the SELECTED SIZE
                              (invalid size + schedule combinations are not
                              offered, so a thickness can never be pulled
                              from a neighbouring row/column); a stored
                              legacy label outside the set stays selectable.
                              Other MOC values keep the free-text input.
                              A "Clear selection" option removes a wrong
                              pick (the derived nominal thickness clears
                              with it). Values store the canonical
                              "SCH xx" form the chart data is keyed by. */}
                          {(row.moc.trim() === "" || /^carbon steel$/i.test(row.moc.trim())) ? (
                            <Select
                              disabled={!row.size}
                              value={curSchedShort}
                              onValueChange={(v) => updateTutmSchedule(idx, v === SELECT_CLEAR ? "" : vutmScheduleKey(v))}
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder={row.size ? "Schedule" : "Pick size first"} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={SELECT_CLEAR} className="text-muted-foreground">
                                  — Clear selection —
                                </SelectItem>
                                {vutmScheduleDropdownOptions(vutmEffectiveChart(row.moc) || "H", row.size, row.schedule).map((s) => (
                                  <SelectItem key={s} value={s}>{s}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Input
                              className="h-8 text-xs"
                              value={row.schedule}
                              onChange={(e) => updateTutmRow(idx, { schedule: e.target.value })}
                              placeholder="e.g. SCH 40"
                              aria-label="Schedule"
                            />
                          )}
                        </td>
                        <td className="border border-zinc-300 p-1">
                          {/* Nominal Thickness — AUTO-POPULATED (read-only)
                              from the effective pipe schedule chart when the
                              size + schedule resolve (same behaviour as the
                              Vessel UT rows); manual entry otherwise. A
                              standard size + schedule WITHOUT a chart value
                              shows a hint instead of a wrong value. The
                              source inputs (size / schedule) stay correctable
                              — correcting them re-derives this field. */}
                          {(() => {
                            const chart = vutmEffectiveChart(row.moc);
                            // Empty MOC (the default for a new row) defaults to
                            // the effective Carbon Steel / horizontal chart, so
                            // NPS + Schedule auto-populate the Nominal Thickness
                            // without first picking a Material of Construction.
                            const isStdMoc =
                              row.moc.trim() === "" ||
                              /^carbon steel$/i.test(row.moc.trim()) ||
                              row.moc === "Stainless Steel";
                            const autoNominal =
                              chart && isStdMoc && row.size && row.schedule
                                ? vutmWtForChart(chart, row.size, row.schedule)
                                : null;
                            if (autoNominal !== null) {
                              return (
                                <div className="flex items-center gap-1">
                                  <Input
                                    readOnly
                                    value={autoNominal}
                                    title="Auto-populated from the pipe schedule chart"
                                    className="h-8 flex-1 text-xs bg-zinc-100 text-zinc-600"
                                    aria-label="Nominal thickness (auto-populated)"
                                  />
                                  {!/mm/i.test(autoNominal) && (
                                    <span className="shrink-0 text-[10px] text-muted-foreground">mm</span>
                                  )}
                                </div>
                              );
                            }
                            return (
                              <>
                                <div className="flex items-center gap-1">
                                  <NumericTextInput
                                    inputClassName="h-8 flex-1 text-xs"
                                    value={row.nominalThickness}
                                    onChange={(v) => updateTutmRow(idx, { nominalThickness: v })}
                                    placeholder="e.g. 12"
                                    ariaLabel="Nominal thickness in millimeters"
                                  />
                                  {!/mm/i.test(row.nominalThickness) && (
                                    <span className="shrink-0 text-[10px] text-muted-foreground">mm</span>
                                  )}
                                </div>
                                {chart && isStdMoc && row.size && row.schedule && (
                                  <p className="mt-1 text-[10px] leading-tight text-red-600">
                                    No chart value for this Pipe Size + Schedule — enter the thickness manually.
                                  </p>
                                )}
                              </>
                            );
                          })()}
                        </td>
                        {(["c12", "c3", "c6", "c9"] as const).map((clock) => (
                          <td key={clock} className="border border-zinc-300 p-1 align-top">
                            {/* Readings stacked vertically with a subtle
                                dashed separator between consecutive readings
                                so individual values are easy to distinguish. */}
                            <div className="flex flex-col divide-y divide-dashed divide-zinc-300">
                              {row[clock].map((reading, ri) => (
                                <div key={ri} className="flex items-center gap-1 py-0.5">
                                  <span className="w-8 shrink-0 text-[10px] leading-8 text-muted-foreground">
                                    R{ri + 1}
                                  </span>
                                  <NumericTextInput
                                    inputClassName="h-8 flex-1 text-xs px-1 text-center"
                                    value={reading}
                                    onChange={(v) => updateTutmClockSpot(idx, clock, ri, v)}
                                    placeholder="—"
                                    ariaLabel={`${VUTM_CLOCK_LABELS[clock]} — reading ${ri + 1}`}
                                  />
                                  {row[clock].length > 1 && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-6 w-6 p-0 text-red-600 hover:text-red-700 shrink-0"
                                      onClick={() => removeTutmReading(idx, clock, ri)}
                                      title="Remove this reading"
                                    >
                                      <X className="h-3 w-3" />
                                    </Button>
                                  )}
                                </div>
                              ))}
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              className="mt-0.5 h-6 w-full px-1 text-[10px]"
                              onClick={() => addTutmReading(idx, clock)}
                              title={`Add another reading at ${VUTM_CLOCK_LABELS[clock]}`}
                            >
                              <Plus className="mr-0.5 h-3 w-3" /> Add Reading
                            </Button>
                          </td>
                        ))}
                        <td className="border border-zinc-300 p-1 text-center bg-zinc-50 tabular-nums font-semibold">
                          {vutmMinOfSpots(row.c12, row.c3, row.c6, row.c9) || "—"}
                        </td>
                        <td className="border border-zinc-300 p-1 text-center bg-zinc-50 tabular-nums font-semibold">
                          {vutmWallLossDisplay(vutmWallLossPct(row.nominalThickness, vutmMinOfSpots(row.c12, row.c3, row.c6, row.c9)))}
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <div className="flex justify-center">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                              onClick={() => removeTutmRow(idx)}
                              title="Remove row"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

          </CardContent>
        </Card>


        {/* Step 2 navigation */}
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={goPrevious}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Previous
          </Button>
          <Button variant="ghost" onClick={saveDraft} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save Draft
          </Button>
          <Button onClick={proceedToNext} disabled={saving}>
            Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
        </>
      )} {/* end step 2 — TANK UT THICKNESS MEASUREMENT */}

      {/* ═══ STEP 2 (MPT): MAGNETIC PARTICLE TESTING PROCEDURE ═══ */}
      {step === 2 && header.reportType === "PIPELINE_MPT" && (
      <>
      {/* 5. MAGNETIC PARTICLE TESTING — Parameters */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Magnet className="h-4 w-4 text-[#1e3a5f]" />
            5.1 Magnetic Particle Testing Parameters
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <tbody>
                {/* Date of Examination — calendar picker */}
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700 w-1/3">
                    Date of Examination
                  </td>
                  <td className="px-2 py-1.5">
                    <Input type="date" className="h-8 text-sm"
                      value={header.mptDateOfExamination}
                      onChange={(e) => updateHeader("mptDateOfExamination", e.target.value)}
                    />
                  </td>
                </tr>
                {/* Typeable text fields */}
                {([
                  ["Testing Standard", "mptTestingStandard", "e.g. ASME Section V Article 7"],
                  ["Acceptance Criteria", "mptAcceptanceCriteria", "e.g. ASME Section VIII Div 1 Appendix 6"],
                ] as const).map(([label, fieldKey, placeholder]) => (
                  <tr key={fieldKey} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      <Input className="h-8 text-sm"
                        value={header[fieldKey]}
                        onChange={(e) => updateHeader(fieldKey, e.target.value)}
                        placeholder={placeholder}
                      />
                    </td>
                  </tr>
                ))}
                {/* Instrument / Calibration Date — calendar picker */}
                <tr className="border-b border-zinc-200">
                  <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                    Instrument / Calibration Date
                  </td>
                  <td className="px-2 py-1.5">
                    <Input type="date" className="h-8 text-sm"
                      value={header.mptCalibrationDate}
                      onChange={(e) => updateHeader("mptCalibrationDate", e.target.value)}
                    />
                  </td>
                </tr>
                {/* Shared parameter rows — Surface & Preparation / Equipment
                    Details / Testing Method / Testing Timing (one source for
                    all three MPT report types). */}
                <MptParamRows prefix="mpt" header={header} updateHeader={updateHeader} />
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Consumable Details */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Magnet className="h-4 w-4 text-[#1e3a5f]" />
            Consumable Details
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <thead>
                <tr className="bg-[#f1f4f9] text-[#1f2937]">
                  <th className="border border-[#9ca3af] px-2 py-2 text-center w-1/5">Consumable</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Make</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Product / Description</th>
                </tr>
              </thead>
              <tbody>
                {([
                  ["White Contrast", "mptWhiteContrast"],
                  ["Wet Magnetic Particle Ink / Suspension", "mptInk"],
                ] as const).map(([label, prefix]) => (
                  <tr key={prefix} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700">
                      {label}
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-8 text-sm"
                        value={header[`${prefix}Make` as keyof ReportHeader] as string}
                        onChange={(e) => updateHeader(`${prefix}Make` as keyof ReportHeader, e.target.value as never)}
                        placeholder="e.g. Magnaflux"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-8 text-sm"
                        value={header[`${prefix}Product` as keyof ReportHeader] as string}
                        onChange={(e) => updateHeader(`${prefix}Product` as keyof ReportHeader, e.target.value as never)}
                        placeholder="Product / description"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* MPT Observation Table — reuses the DPT observation infrastructure */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">MPT Inspection Results</CardTitle>
            </div>
            <div className="flex gap-2">
              <Button onClick={addDptObservation} size="sm">
                <Plus className="mr-1 h-4 w-4" /> Add Row
              </Button>
              <Button onClick={addMptCustomColumn} size="sm" variant="outline">
                <Columns3 className="mr-1 h-4 w-4" /> Add Column
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-[#1f2937]">
                <tr>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 40 }}>Sl. No</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 200 }}>Description</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 100 }}>Weld Type</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 90 }}>No. of Joints</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 80 }}>Indication<br />Size (mm)</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 80 }}>Result</th>
                  {mptCustomColumns.map((cc) => (
                    <th key={cc.id} className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 90 }}>
                      <div className="flex items-center justify-center gap-1">
                        <span>{cc.name}</span>
                        {cc.unit && <span className="text-[9px] opacity-70">({cc.unit})</span>}
                        <button onClick={() => deleteMptCustomColumn(cc.id)} className="ml-1 text-orange-300 hover:text-orange-100" title={`Delete "${cc.name}"`}>
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    </th>
                  ))}
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 200 }}>Remarks</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 80 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {dptObservations.length === 0 && (
                  <tr>
                    <td colSpan={8 + mptCustomColumns.length} className="text-center py-6 text-muted-foreground border border-zinc-300">
                      No rows yet.
                    </td>
                  </tr>
                )}
                {dptObservations.map((obs, idx) => (
                  <tr key={idx} className="hover:bg-muted/30">
                    <td className="border border-zinc-300 p-1 text-center tabular-nums">{obs.serialNo}</td>
                    <td className="border border-zinc-300 p-1">
                      <Input className="h-8 text-xs" value={obs.description}
                        onChange={(e) => updateDptObservation(idx, { description: e.target.value })}
                        placeholder="Description of inspected area"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select value={obs.weldType || ""}
                        onValueChange={(v) => updateDptObservation(idx, { weldType: v })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select" /></SelectTrigger>
                        <SelectContent>
                          {WELD_TYPE_OPTIONS.map((w) => (
                            <SelectItem key={w} value={w}>{w}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <NumericTextInput
                        inputClassName="h-8 text-xs text-center"
                        value={obs.noOfJoints}
                        onChange={(v) => updateDptObservation(idx, { noOfJoints: v })}
                        placeholder="e.g. 12"
                        ariaLabel="No. of Joints"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      {/* Fixed mm unit: the suffix is part of the field —
                          never editable, never stored in the value, never
                          doubled; the input accepts digits only. */}
                      <UnitSuffixInput
                        unit="mm"
                        numericOnly
                        inputClassName="h-8 text-xs text-center"
                        value={obs.indicationSize}
                        onChange={(v) => updateDptObservation(idx, { indicationSize: v })}
                        placeholder="e.g. 5"
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Select value={obs.result}
                        onValueChange={(v) => updateDptObservation(idx, { result: v as "Accept" | "Reject" })}
                      >
                        <SelectTrigger className={`h-8 text-xs font-bold ${obs.result === "Reject" ? "text-red-700" : "text-emerald-700"}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Accept" className="text-emerald-700">Accept</SelectItem>
                          <SelectItem value="Reject" className="text-red-700">Reject</SelectItem>
                        </SelectContent>
                      </Select>
                    </td>
                    {mptCustomColumns.map((cc) => (
                      <td key={cc.id} className="border border-zinc-300 p-1 text-center">
                        <Input type="text" className="h-8 text-xs text-center"
                          value={getMptCustomColumnValue(obs, cc.id)}
                          onChange={(e) => setMptCustomColumnValue(idx, cc.id, e.target.value)}
                          placeholder={cc.unit || "—"}
                        />
                      </td>
                    ))}
                    <td className="border border-zinc-300 p-1">
                      <Textarea rows={1} className="text-xs min-h-[32px] py-1"
                        value={obs.remarks}
                        onChange={(e) => updateDptObservation(idx, { remarks: e.target.value })}
                        placeholder="Observations, details..."
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <div className="flex flex-col gap-1">
                        <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]"
                          onClick={() => saveDptObservation(idx)} disabled={saving} title="Save row"
                        >
                          <Save className="h-3 w-3" />
                        </Button>
                        <Button size="sm" variant="ghost"
                          className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                          onClick={() => deleteDptObservationApi(idx)} title="Delete row"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Step 2 navigation */}
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={goPrevious}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Previous
        </Button>
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        <Button onClick={proceedToNext} disabled={saving}>
          Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
      </>
      )}

      {/* ═══ STEP 2 (WELD SCAN): FULL WELD SCAN REPORT ═══ */}
      {step === 2 && header.reportType === "PIPELINE_WELD_SCAN" && (
      <>
      {/* 1. INSTRUMENT DETAILS */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">Instrument Details</CardTitle>
            <Button onClick={() => {
              const rows = JSON.parse(header.wsInstrumentRows || "[]");
              rows.push({ equipmentType: "", machineMake: "", model: "", mcSrNo: "", calibrationDueDate: "" });
              setHeader((h) => ({ ...h, wsInstrumentRows: JSON.stringify(rows) }));
            }} size="sm"><Plus className="mr-1 h-4 w-4" /> Add Row</Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-zinc-800">
                <tr>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Instrument Type</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Machine Make</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Model</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">M/c Sr. No.</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Calibration Due Date</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  try {
                    const rows = JSON.parse(header.wsInstrumentRows || "[]");
                    if (rows.length === 0) return <tr><td colSpan={6} className="text-center py-4 text-muted-foreground border border-zinc-300">No instrument rows yet.</td></tr>;
                    return rows.map((row: any, idx: number) => (
                      <tr key={idx} className="hover:bg-muted/30">
                        <td className="border border-zinc-300 p-1">
                          <Input className="h-8 text-xs" value={row.equipmentType ?? ""}
                            onChange={(e) => { const n = [...rows]; n[idx] = { ...row, equipmentType: e.target.value }; setHeader((h) => ({ ...h, wsInstrumentRows: JSON.stringify(n) })); }}
                            placeholder="e.g. A Scan Pulse Echo" />
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <ConsumableSelector
                            value={row.machineMake ?? ""}
                            onChange={(v) => { const n = [...rows]; n[idx] = { ...row, machineMake: v }; setHeader((h) => ({ ...h, wsInstrumentRows: JSON.stringify(n) })); }}
                            options={WS_MACHINE_MAKES}
                            placeholder="Select"
                            customPrompt="Enter machine make"
                          />
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <ConsumableSelector
                            value={row.model ?? ""}
                            onChange={(v) => { const n = [...rows]; n[idx] = { ...row, model: v }; setHeader((h) => ({ ...h, wsInstrumentRows: JSON.stringify(n) })); }}
                            options={WS_MACHINE_MODELS}
                            placeholder="Select"
                            customPrompt="Enter model"
                          />
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <Input className="h-8 text-xs" value={row.mcSrNo ?? ""}
                            onChange={(e) => { const n = [...rows]; n[idx] = { ...row, mcSrNo: e.target.value }; setHeader((h) => ({ ...h, wsInstrumentRows: JSON.stringify(n) })); }}
                            placeholder="Serial No." />
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <Input type="date" className="h-8 text-xs" value={row.calibrationDueDate ?? ""}
                            onChange={(e) => { const n = [...rows]; n[idx] = { ...row, calibrationDueDate: e.target.value }; setHeader((h) => ({ ...h, wsInstrumentRows: JSON.stringify(n) })); }} />
                        </td>
                        <td className="border border-zinc-300 p-1 text-center">
                          <div className="flex flex-col gap-1">
                            <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => saveHeader()} disabled={saving} title="Save row">
                              <Save className="h-3 w-3" />
                            </Button>
                            <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600"
                            onClick={() => { const n = rows.filter((_: any, i: number) => i !== idx); setHeader((h) => ({ ...h, wsInstrumentRows: JSON.stringify(n) })); }}>
                            <Trash2 className="h-3 w-3" /></Button>
                          </div>
                        </td>
                      </tr>
                    ));
                  } catch { return null; }
                })()}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* 2. TEST PROBE DETAILS — fixed 4-probe grid (Shear Wave 45° / 60° /
          70° and Longitudinal Wave 0°). Probe type and angle are structural
          labels shown as fixed text (no dropdowns, not editable); only the
          inspection values in each row are typed by the user. */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Test Probe Details</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-zinc-800">
                <tr>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Probe Type</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Probe Angle</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Frequency</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Size</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Probe No.</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Range</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Reference dB</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Scanning dB</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const rows = parseWsProbeRows(header.wsProbeRows);
                  // Dynamic size options based on the (structural) probe type
                  const shearWaveSizes = ["8 × 9 mm", "10 × 10 mm", "14 × 14 mm", "15 × 15 mm", "20 × 20 mm", "20 × 22 mm", "20 × 25 mm", "Custom / Other"];
                  const longWaveSizes = ["5 mm", "6 mm", "7.5 mm", "10 mm", "12 mm", "13 mm", "15 mm", "20 mm", "22 mm", "24 mm", "25 mm", "Custom / Other"];
                  return rows.map((row, idx) => {
                    const sizeOptions = row.probeType === "Shear Wave" ? shearWaveSizes : longWaveSizes;
                    return (
                      <tr key={idx} className="hover:bg-muted/30">
                        <td className="border border-zinc-300 px-2 py-1.5 text-center font-medium text-zinc-700">{row.probeType}</td>
                        <td className="border border-zinc-300 px-2 py-1.5 text-center text-zinc-700">{row.probeAngle}</td>
                        <td className="border border-zinc-300 p-1">
                          <Select value={row.frequency} onValueChange={(v) => updateWsProbe(idx, { frequency: v })}>
                            <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select" /></SelectTrigger>
                            <SelectContent>
                              {["1 MHz", "2 MHz", "2.5 MHz", "4 MHz", "5 MHz", "7.5 MHz", "10 MHz"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <div className="flex flex-col gap-1">
                            <Select value={row.size} onValueChange={(v) => updateWsProbe(idx, { size: v === "Custom / Other" ? "" : v, _sizeCustom: v === "Custom / Other" })}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select" /></SelectTrigger>
                              <SelectContent>
                                {sizeOptions.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                              </SelectContent>
                            </Select>
                            {row._sizeCustom && (
                              <Input className="h-7 text-xs" value={row.size}
                                onChange={(e) => updateWsProbe(idx, { size: e.target.value })}
                                placeholder="Enter custom size" />
                            )}
                          </div>
                        </td>
                        {(["probeNo", "range", "referenceDb", "scanningDb"] as const).map((field) => (
                          <td key={field} className="border border-zinc-300 p-1">
                            <Input className="h-8 text-xs" value={row[field]}
                              onChange={(e) => updateWsProbe(idx, { [field]: e.target.value })} />
                          </td>
                        ))}
                        <td className="border border-zinc-300 p-1 text-center">
                          <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => saveHeader()} disabled={saving} title="Save row">
                            <Save className="h-3 w-3" />
                          </Button>
                        </td>
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* 3. SCANNING DETAILS */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">Scanning Details</CardTitle>
          {/* Common Save button — persists ALL Scanning Details fields together
              (PUT /api/pipeline-inspections/[id]); no per-field saves needed. */}
          <Button size="sm" variant="outline" onClick={() => saveHeader()} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-sm border-collapse">
              <tbody>
                {([
                  // Field arrangement per reference: row 1 Calibration Block |
                  // Reference Level, row 2 Extent of Examination | Flaw Sizing
                  // Technique, row 3 Surface Condition.
                  // Calibration Block is a dropdown (5 canonical options);
                  // legacy free-text values stay selectable via
                  // calibrationBlockOptionsWithLegacy so an old record is
                  // never silently changed on save.
                  ["Calibration Block (DAC Block)", "wsScanningCalibrationBlock", "select" as const, calibrationBlockOptionsWithLegacy(header.wsScanningCalibrationBlock) as string[], "Reference Level", "wsScanningReferenceLevel", "text" as const, [] as string[]],
                  ["Extent of Examination", "wsScanningExtentOfExamination", "text" as const, [] as string[], "Flaw Sizing Technique", "wsScanningFlawSizingTechnique", "select" as const, ["6 dB Drop", "12 dB Drop", "18 dB Drop"] as string[]],
                  ["Surface Condition", "wsScanningSurfaceCondition", "select" as const, ["Clean & Smooth Surface", "Rough Surface", "Painted Surface"] as string[], "", "", "text" as const, [] as string[]],
                ]).map(([label1, field1, type1, opts1, label2, field2, type2, opts2], rowIdx) => (
                  <tr key={rowIdx} className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700 w-1/5">{label1}</td>
                    <td className="px-2 py-1.5 border-r border-zinc-200 w-1/4">
                      {type1 === "select" ? (
                        <Select value={header[field1 as keyof ReportHeader] as string} onValueChange={(v) => updateHeader(field1 as keyof ReportHeader, v)}>
                          <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Select" /></SelectTrigger>
                          <SelectContent>
                            {(opts1 as string[]).map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      ) : label1 ? (
                        <Input className="h-8 text-sm" value={header[field1 as keyof ReportHeader] as string}
                          onChange={(e) => updateHeader(field1 as keyof ReportHeader, e.target.value)} />
                      ) : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700 w-1/5">{label2}</td>
                    <td className="px-2 py-1.5 w-1/4">
                      {type2 === "select" ? (
                        <Select value={header[field2 as keyof ReportHeader] as string} onValueChange={(v) => updateHeader(field2 as keyof ReportHeader, v)}>
                          <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Select" /></SelectTrigger>
                          <SelectContent>
                            {(opts2 as string[]).map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      ) : label2 ? (
                        <Input className="h-8 text-sm" value={header[field2 as keyof ReportHeader] as string}
                          onChange={(e) => updateHeader(field2 as keyof ReportHeader, e.target.value)} />
                      ) : <span className="text-muted-foreground">—</span>}
                    </td>
                  </tr>
                ))}
                {isAdminUser && header.wsScanningCalibrationBlock && (
                  <tr className="border-b border-zinc-200">
                    <td className="bg-[#f1f4f9] border-r border-zinc-200 px-3 py-2 font-medium text-zinc-700 w-1/5 align-top">
                      Exact specification (admin)
                    </td>
                    <td colSpan={3} className="px-2 py-1.5">
                      <Input
                        className="h-8 text-sm"
                        value={header.wsScanningCalibrationBlockSpec}
                        onChange={(e) => updateHeader("wsScanningCalibrationBlockSpec", e.target.value)}
                        placeholder="Exact step values / specification of the selected block, e.g. Steps 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 mm"
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* 4. TEST RESULTS */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">Test Results</CardTitle>
            <div className="flex items-center gap-2">
              {header.wsProbeTypeHidden && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={saving}
                  title="Bring back the Probe Type column (previously entered values are preserved)"
                  onClick={() => { updateHeader("wsProbeTypeHidden", false); saveHeader({ wsProbeTypeHidden: false }); }}
                ><Eye className="mr-1 h-4 w-4" /> Restore Probe Type</Button>
              )}
              <Button onClick={() => {
                const rows = JSON.parse(header.wsTestResultRows || "[]");
                rows.push({ description: "", identificationNo: "", weldType: "", probeType: "", probe: "", bp: "", sd: "", depth: "", echoHeight: "", length: "", observation: "", result: "" });
                setHeader((h) => ({ ...h, wsTestResultRows: JSON.stringify(rows) }));
              }} size="sm"><Plus className="mr-1 h-4 w-4" /> Add Row</Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="report-table-font w-full text-xs">
              <thead className="bg-[#f1f4f9] text-zinc-800">
                <tr>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 30 }}>Sl. No</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 120 }}>Description</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 80 }}>Identification No.</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 70 }}>Weld Type</th>
                  {/* Probe Type heading — removed along with its column when
                      the user clicks the x (display-only; the saved values
                      come back when the column is restored) */}
                  {!header.wsProbeTypeHidden && (
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 95 }}>
                    <div className="flex items-center justify-center gap-1">
                      <span>Probe Type</span>
                      <button
                        type="button"
                        title="Remove the Probe Type column from the table, the PDF and the preview (values are kept and can be restored)"
                        aria-label="Remove Probe Type column"
                        disabled={saving}
                        className="rounded p-0.5 text-white/80 hover:bg-white/20 hover:text-white"
                        onClick={() => { updateHeader("wsProbeTypeHidden", true); saveHeader({ wsProbeTypeHidden: true }); }}
                      >×<span className="sr-only">Remove Probe Type column</span></button>
                    </div>
                  </th>
                  )}
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 60 }}>Probe</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 60 }}>Beam Path (BP) (mm)</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 70 }}>Skip Distance (SD) (mm)</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 60 }}>Depth (mm)</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 70 }}>Echo Height (%)</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 60 }}>Length (mm)</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 80 }}>Observation</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 60 }}>Result</th>
                  <th className="border border-[#9ca3af] px-2 py-2 text-center" style={{ minWidth: 50 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  try {
                    const rows = JSON.parse(header.wsTestResultRows || "[]");
                    if (rows.length === 0) return <tr><td colSpan={14} className="text-center py-4 text-muted-foreground border border-zinc-300">No test result rows yet.</td></tr>;
                    return rows.map((row: any, idx: number) => (
                      <tr key={idx} className="hover:bg-muted/30">
                        <td className="border border-zinc-300 p-1 text-center">{idx + 1}</td>
                        <td className="border border-zinc-300 p-1">
                          <Textarea rows={1} className="text-xs min-h-[32px] py-1" value={row.description ?? ""}
                            onChange={(e) => { const n = [...rows]; n[idx] = { ...row, description: e.target.value }; setHeader((h) => ({ ...h, wsTestResultRows: JSON.stringify(n) })); }} />
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <Input className="h-8 text-xs" value={row.identificationNo ?? ""}
                            onChange={(e) => { const n = [...rows]; n[idx] = { ...row, identificationNo: e.target.value }; setHeader((h) => ({ ...h, wsTestResultRows: JSON.stringify(n) })); }} />
                        </td>
                        <td className="border border-zinc-300 p-1">
                          <Select value={row.weldType ?? ""} onValueChange={(v) => { const n = [...rows]; n[idx] = { ...row, weldType: v }; setHeader((h) => ({ ...h, wsTestResultRows: JSON.stringify(n) })); }}>
                            <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select" /></SelectTrigger>
                            <SelectContent>
                              {["Butt Weld", "Fillet Weld"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </td>
                        {/* Probe Type cell — removed when the user hides the
                            column; the value stays in wsTestResultRows and
                            reappears on restore */}
                        {!header.wsProbeTypeHidden && (
                        <td className="border border-zinc-300 p-1">
                          <Select value={row.probeType ?? ""} onValueChange={(v) => { const n = [...rows]; n[idx] = { ...row, probeType: v }; setHeader((h) => ({ ...h, wsTestResultRows: JSON.stringify(n) })); }}>
                            <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select" /></SelectTrigger>
                            <SelectContent>
                              {["Shear Wave", "Longitudinal Wave"].map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </td>
                        )}
                        {(["probe", "bp", "sd", "depth", "echoHeight", "length", "observation", "result"] as const).map((field) => (
                          <td key={field} className="border border-zinc-300 p-1">
                            <Input className="h-8 text-xs" value={row[field] ?? ""}
                              onChange={(e) => { const n = [...rows]; n[idx] = { ...row, [field]: e.target.value }; setHeader((h) => ({ ...h, wsTestResultRows: JSON.stringify(n) })); }} />
                          </td>
                        ))}
                        <td className="border border-zinc-300 p-1 text-center">
                          <div className="flex flex-col gap-1">
                            <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => saveHeader()} disabled={saving} title="Save row">
                              <Save className="h-3 w-3" />
                            </Button>
                            <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600"
                            onClick={() => { const n = rows.filter((_: any, i: number) => i !== idx); setHeader((h) => ({ ...h, wsTestResultRows: JSON.stringify(n) })); }}>
                            <Trash2 className="h-3 w-3" /></Button>
                          </div>
                        </td>
                      </tr>
                    ));
                  } catch { return null; }
                })()}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Step 2 navigation */}
      <div className="flex items-center gap-2 sticky bottom-0 z-40 bg-background/95 backdrop-blur border-t pt-2 mt-2">
        <Button variant="ghost" onClick={goPrevious}><ArrowLeft className="mr-2 h-4 w-4" /> Previous</Button>
        <Button variant="ghost" onClick={saveDraft} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Save Draft</Button>
        <Button onClick={proceedToNext} disabled={saving}>Proceed to Next <ArrowRight className="ml-2 h-4 w-4" /></Button>
      </div>
      </>
      )}

      {/* ═══ STEP 3 (RLA): REMANENT LIFE CALCULATION — 4.1 SHELL ═══
          The first calculation section of the RLA report. Editable Design
          Data table (Parameter | Symbol | Value | Unit), the minimum
          required shell thickness (ASME VIII Div. 1, UG-27(c)(1)), the
          Long/Short-Term corrosion-rate blocks with automatic year
          intervals, the explicit corrosion-rate selection, the remaining
          life and half remaining life, and the inspection recommendation.
          NO sample values — results appear only when the inputs are
          complete and valid. The corrosion allowance stays a separate
          input and is NEVER added to the retirement thickness. */}
      {step === 3 && IS_RLA && (
      <>
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Hourglass className="h-4 w-4 text-indigo-700" />
              4. Remanent Life Calculation
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="rounded-md border bg-zinc-50 px-3 py-2">
              <p className="text-sm font-semibold">4.1 Shell – Remanent Life Calculation</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Minimum required thickness per ASME Section VIII, Division 1, UG-27(c)(1), subject to its
                applicability requirements. The corrosion allowance (CA) is displayed separately and is not
                added to the retirement thickness.
              </p>
            </div>

            {/* ─── A. DESIGN DATA — editable Parameter | Symbol | Value | Unit ─── */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Design Data – Shell</Label>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr>
                      {["Parameter", "Symbol", "Value", "Unit"].map((h, i) => (
                        <th key={h} className={`border border-zinc-300 bg-zinc-100 px-2 py-1.5 text-left text-xs font-semibold ${i >= 2 ? "w-[18%]" : ""}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {([
                      ["Shell Diameter", "D", "shellDiameter", "shellDiameterUnit", RLA_DIAMETER_UNITS, "0.01"],
                      ["Shell Thickness", "t", "shellThickness", "shellThicknessUnit", RLA_THICKNESS_UNITS, "0.01"],
                      ["Design Pressure", "P", "designPressure", "designPressureUnit", RLA_PRESSURE_UNITS, "0.01"],
                      ["Allowable Stress", "S", "allowableStress", "allowableStressUnit", RLA_STRESS_UNITS, "0.01"],
                      ["Joint Efficiency", "E", "jointEfficiency", null, null, "0.01"],
                      ["Corrosion Allowance", "CA", "corrosionAllowance", "corrosionAllowanceUnit", RLA_THICKNESS_UNITS, "0.01"],
                      ["Design Temperature", "T", "designTemperature", "designTemperatureUnit", RLA_TEMPERATURE_UNITS, "0.1"],
                    ] as const).map(([param, sym, key, unitKey, units, stepAttr]) => (
                      <tr key={key}>
                        <td className="border border-zinc-300 px-2 py-1 font-medium">{param}</td>
                        <td className="border border-zinc-300 px-2 py-1 font-mono">{sym}</td>
                        <td className="border border-zinc-300 px-1 py-1">
                          {/* Pale highlight = "type here" — editor only; the
                              PDF/Word exports never render these classes. */}
                          <Input className="h-8 border-amber-300 bg-[#FCF7E3] text-xs" type="number" step={stepAttr} min="0"
                            value={rlaShellCalc.design[key]}
                            onChange={(e) => updShellDesign(key, e.target.value)} />
                        </td>
                        <td className="border border-zinc-300 px-1 py-1 text-center">
                          {unitKey ? (
                            /* Unit selector — the entered value is preserved;
                               computeRlaShell converts to mm / MPa internally. */
                            <select className="h-8 w-full rounded-md border border-amber-300 bg-[#FCF7E3] px-1 text-xs"
                              value={rlaShellCalc.design[unitKey]}
                              onChange={(e) => updShellDesign(unitKey, e.target.value)}>
                              {units.map((u) => <option key={u} value={u}>{u}</option>)}
                            </select>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {shellCalc.designError && (
                <p className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{shellCalc.designError}</p>
              )}
            </div>

            {/* ─── B. MINIMUM REQUIRED THICKNESS – SHELL ─── */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Minimum Required Thickness – Shell</Label>
              <div className="rounded-md border bg-zinc-50 px-3 py-2 text-xs text-muted-foreground">
                <p><span className="font-semibold text-foreground">Formula:</span> t<sub>required</sub> = (P × R) / (S × E − 0.6 × P) &nbsp;·&nbsp; R = D / 2</p>
                <p className="mt-1"><span className="font-semibold text-foreground">Reference:</span> ASME Section VIII, Division 1, UG-27(c)(1), subject to its applicability requirements.</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <tbody>
                    {([
                      ["Design pressure (P)", shellCalc.P, "MPa"],
                      ["Inside radius (R = D / 2)", shellCalc.R, "mm"],
                      ["Allowable stress (S)", shellCalc.S, "MPa"],
                      ["Joint efficiency (E)", shellCalc.E, "—"],
                    ] as const).map(([label, v, unit]) => (
                      <tr key={label}>
                        <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-medium w-[45%]">{label}</td>
                        <td className="border border-zinc-300 px-2 py-1.5">{v === null ? "—" : v.toFixed(2)}</td>
                        <td className="border border-zinc-300 px-2 py-1.5 text-center text-xs w-[15%]">{unit}</td>
                      </tr>
                    ))}
                    <tr>
                      <td className="border border-zinc-300 bg-amber-50 px-2 py-1.5 font-semibold">Calculated minimum required shell thickness (t<sub>required</sub>)</td>
                      <td className="border border-zinc-300 px-2 py-1.5 font-semibold">{shellCalc.tReq === null ? "—" : shellCalc.tReq.toFixed(2)}</td>
                      <td className="border border-zinc-300 px-2 py-1.5 text-center text-xs">mm</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {shellCalc.tReqError && !shellCalc.designError && (
                <p className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{shellCalc.tReqError}</p>
              )}
            </div>

            {/* ─── C. CORROSION RATE DETERMINATION – SHELL ─── */}
            <div className="space-y-4">
              <Label className="text-sm font-semibold">Corrosion Rate Determination – Shell</Label>
              <p className="text-xs text-muted-foreground">
                CR = (reference thickness − current thickness) / time interval, in mm/year. The time interval is
                computed automatically from the two inspection dates. Enter the actual inspection history — dates
                and readings are never generated.
              </p>
              {([["A", "lt", "A. Long-Term Corrosion Rate (LT)", "Initial"], ["B", "st", "B. Short-Term Corrosion Rate (ST)", "Previous"]] as const).map(([tag, key, title, refLabel]) => {
                const blk = key === "lt" ? shellCalc.lt : shellCalc.st;
                return (
                  <div key={key} className="rounded-md border p-3 space-y-2">
                    <p className="text-sm font-semibold">{title}</p>
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                      <div className="space-y-1">
                        <Label className="text-xs">{refLabel} inspection date</Label>
                        <Input className="h-8 border-amber-300 bg-[#FCF7E3] text-xs" type="date"
                          value={rlaShellCalc[key].referenceDate}
                          onChange={(e) => updShellBlock(key, "referenceDate", e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">{refLabel} measured thickness (mm)</Label>
                        {/* LT Initial Thickness is auto-linked to the Design
                            Data shell thickness (client request) — never
                            double-entered. ST Previous thickness stays manual. */}
                        <Input className={`h-8 text-xs ${key === "lt" ? "border-sky-300 bg-[#EAF3FB]" : "border-amber-300 bg-[#FCF7E3]"}`}
                          type="number" step="0.01" min="0"
                          value={rlaShellCalc[key].referenceThickness}
                          onChange={(e) => updShellBlock(key, "referenceThickness", e.target.value)}
                          readOnly={key === "lt"}
                          title={key === "lt" ? "Automatically linked to the Shell Thickness in the Design Data table" : undefined} />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Current inspection date</Label>
                        <Input className="h-8 border-amber-300 bg-[#FCF7E3] text-xs" type="date"
                          value={rlaShellCalc[key].currentDate}
                          onChange={(e) => updShellBlock(key, "currentDate", e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Current measured thickness (mm)</Label>
                        {/* The LT current measurement is the source; the ST
                            block mirrors it automatically (client request). */}
                        <Input className={`h-8 text-xs ${key === "st" ? "border-sky-300 bg-[#EAF3FB]" : "border-amber-300 bg-[#FCF7E3]"}`}
                          type="number" step="0.01" min="0"
                          value={rlaShellCalc[key].currentThickness}
                          onChange={(e) => updShellBlock(key, "currentThickness", e.target.value)}
                          readOnly={key === "st"}
                          title={key === "st" ? "Automatically linked to the Long-Term current measured thickness" : undefined} />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-sm">
                      <div className="rounded-md border bg-zinc-50 px-3 py-1.5">
                        Time interval: <span className="font-semibold">{blk.intervalYears === null ? "—" : `${blk.intervalYears.toFixed(2)} years`}</span>
                      </div>
                      <div className="rounded-md border bg-zinc-50 px-3 py-1.5">
                        Corrosion rate: <span className="font-semibold">{fmtRlaRate(blk.rate)}</span>
                      </div>
                    </div>
                    {blk.error && <p className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{blk.error}</p>}
                    {blk.warning && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">{blk.warning}</p>}
                    <p className="text-[11px] text-muted-foreground">
                      CR({tag === "A" ? "LT" : "ST"}) = ({refLabel.toLowerCase()} thickness − current thickness) / time interval
                    </p>
                  </div>
                );
              })}
            </div>

            {/* ─── D. REMAINING LIFE CALCULATION – SHELL ─── */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Remaining Life Calculation – Shell</Label>
              <p className="text-xs text-muted-foreground">
                Remaining Life (years) = (Actual Thickness − Required Thickness) / Corrosion Rate · Half Remaining
                Life = Remaining Life / 2. Both corrosion rates are computed and the HIGHER numerical rate is
                selected automatically (client request) — zero or negative rates are flagged and never used.
              </p>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                <div className="space-y-1">
                  <Label className="text-xs">Current actual thickness (mm)</Label>
                  {/* Auto-linked to the latest current measured thickness
                      (client request) — populated together with the Short-Term
                      block, no duplicate entry. */}
                  <Input className="h-8 border-sky-300 bg-[#EAF3FB] text-xs" type="number" step="0.01" min="0"
                    value={rlaShellCalc.actualThickness}
                    onChange={(e) => setRlaShellCalc((s) => ({ ...s, actualThickness: e.target.value }))}
                    readOnly
                    title="Automatically linked to the latest current measured thickness" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Minimum required shell thickness</Label>
                  <div className="rounded-md border bg-zinc-50 px-3 py-1.5 text-sm">
                    {shellCalc.tReq === null ? "—" : `${shellCalc.tReq.toFixed(2)} mm`}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Corrosion rate selection</Label>
                  <div className="rounded-md border bg-zinc-50 px-3 py-1.5 text-sm">
                    Automatic — the higher corrosion rate is used
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <tbody>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-medium w-[45%]">Corrosion rate used</td>
                      <td className="border border-zinc-300 px-2 py-1.5 font-semibold">
                        {shellCalc.selectedRate === null
                          ? "—"
                          : `${shellCalc.selectedRate === "LT" ? "Long-Term (LT)" : "Short-Term (ST)"}: ${fmtRlaRate(shellCalc.selectedRateValue)}`}
                      </td>
                      <td className="border border-zinc-300 px-2 py-1.5 text-center text-xs w-[15%]">mm/year</td>
                    </tr>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-semibold">Calculated remaining life</td>
                      <td className="border border-zinc-300 px-2 py-1.5 font-semibold">{shellCalc.remainingLife === null ? "—" : shellCalc.remainingLife.toFixed(2)}</td>
                      <td className="border border-zinc-300 px-2 py-1.5 text-center text-xs">years</td>
                    </tr>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-semibold">Half remaining life</td>
                      <td className="border border-zinc-300 px-2 py-1.5 font-semibold">{shellCalc.halfLife === null ? "—" : shellCalc.halfLife.toFixed(2)}</td>
                      <td className="border border-zinc-300 px-2 py-1.5 text-center text-xs">years</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {shellCalc.selectedRateError && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">{shellCalc.selectedRateError}</p>
              )}
              {shellCalc.lifeError && (
                <p className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{shellCalc.lifeError}</p>
              )}
            </div>

            {/* ─── E. INSPECTION RECOMMENDATION ─── */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Inspection Recommendation – Shell</Label>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <tbody>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-medium w-[45%]">Remaining life</td>
                      <td className="border border-zinc-300 px-2 py-1.5">{shellCalc.remainingLife === null ? "—" : `${shellCalc.remainingLife.toFixed(2)} years`}</td>
                    </tr>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-medium">Half remaining life</td>
                      <td className="border border-zinc-300 px-2 py-1.5">{shellCalc.halfLife === null ? "—" : `${shellCalc.halfLife.toFixed(2)} years`}</td>
                    </tr>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-medium">Inspection interval applied</td>
                      <td className="border border-zinc-300 px-2 py-1.5">
                        {shellCalc.intervalAppliedYears === null ? "—" : `${shellCalc.intervalAppliedYears.toFixed(2)} years`}
                        {shellCalc.nextDueBasis && <span className="block text-[11px] text-muted-foreground">{shellCalc.nextDueBasis}</span>}
                      </td>
                    </tr>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-semibold">Next inspection due date</td>
                      <td className="border border-zinc-300 px-2 py-1.5 font-semibold">
                        {shellCalc.nextDueLabel ?? (shellCalc.nextDue ? fmtReportDateDMY(shellCalc.nextDue) : "—")}
                        <span className="block text-[11px] font-normal text-muted-foreground">
                          {shellCalc.nextDueSource === "manual"
                            ? "Manually approved month"
                            : shellCalc.nextDueSource === "auto"
                              ? "Computed — approve a different month below if needed"
                              : "Computed automatically once the remaining life and the current inspection date are available"}
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="grid grid-cols-1 gap-2 md:max-w-md">
                <Label className="text-xs">Next inspection due — approved Month and Year</Label>
                {/* Fast Month + Year selectors (client request): direct
                    selection, no scrolling calendar, day not required. */}
                <div className="flex gap-2">
                  <select className="h-8 w-full rounded-md border border-amber-300 bg-[#FCF7E3] px-2 text-xs"
                    value={rlaShellCalc.nextInspectionMonth.slice(5, 7)}
                    onChange={(e) => setRlaShellCalc((s) => ({
                      ...s,
                      nextInspectionMonth: e.target.value
                        ? `${s.nextInspectionMonth.slice(0, 4) || String(new Date().getFullYear())}-${e.target.value}`
                        : "",
                    }))}>
                    <option value="">Month…</option>
                    {["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map((m, i) => (
                      <option key={m} value={String(i + 1).padStart(2, "0")}>{m}</option>
                    ))}
                  </select>
                  <select className="h-8 w-full rounded-md border border-amber-300 bg-[#FCF7E3] px-2 text-xs"
                    value={rlaShellCalc.nextInspectionMonth.slice(0, 4)}
                    onChange={(e) => setRlaShellCalc((s) => ({
                      ...s,
                      nextInspectionMonth: e.target.value
                        ? `${e.target.value}-${s.nextInspectionMonth.slice(5, 7) || "01"}`
                        : "",
                    }))}>
                    <option value="">Year…</option>
                    {Array.from({ length: 31 }, (_, i) => String(new Date().getFullYear() + i)).map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>
                {rlaShellCalc.nextInspectionMonth && (
                  <Button variant="ghost" size="sm" className="h-7 w-fit px-2 text-xs"
                    onClick={() => setRlaShellCalc((s) => ({ ...s, nextInspectionMonth: "" }))}>
                    Clear approved month (use computed date)
                  </Button>
                )}
                {/* Continuous automatic save status (client request):
                    "Saved" is shown only after the database confirmed the
                    write; a failure keeps every entry and offers a retry. */}
                <p className="text-[11px] text-muted-foreground" role="status" aria-live="polite">
                  {shellSaveStatus === "saving"
                    ? "Saving…"
                    : shellSaveStatus === "saved"
                      ? "Saved — all Shell entries persist automatically"
                      : shellSaveStatus === "error"
                        ? <>Save failed — your entries are kept. <button type="button" className="font-medium underline" onClick={retryShellSave}>Retry now</button></>
                        : null}
                </p>
              </div>
              {shellCalc.warnings.length > 0 && (
                <div className="space-y-1">
                  {shellCalc.warnings.map((w, i) => (
                    <p key={i} className={`rounded-md border px-3 py-2 text-xs font-medium ${w.startsWith("RETIREMENT") ? "border-red-300 bg-red-50 text-red-700" : "border-amber-300 bg-amber-50 text-amber-800"}`}>{w}</p>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* ─── 4.2 DISH END REMANENT LIFE CALCULATION ───
            A separate calculation implementation immediately after Shell:
            the minimum required thickness comes from the SELECTED HEAD
            GEOMETRY's own formula — the shell UG-27 value is never reused.
            Only the geometry inputs required by the selected head type are
            shown. Same automatic workflow, autosave and field linking as
            Shell (client request). */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">4.2 Dish End – Remanent Life Calculation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* ─── A. HEAD GEOMETRY + DESIGN DATA — Parameter | Symbol | Value | Unit ─── */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Head Geometry and Design Data – Dish End</Label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs">Head type</Label>
                  <select className="h-8 w-full rounded-md border border-amber-300 bg-[#FCF7E3] px-2 text-xs"
                    value={rlaDishCalc.headType}
                    onChange={(e) => setRlaDishCalc((s) => ({ ...s, headType: e.target.value as RlaDishCalcState["headType"] }))}>
                    {/* Dropdown simplified (client request): only the three
                        standard formed heads are selectable. A report saved
                        before the simplification may still carry a retired
                        geometry — it is shown read-only so the stored head
                        stays visible and is never silently reset. */}
                    {RLA_DISH_HEAD_TYPES.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}
                    {!RLA_DISH_HEAD_TYPES.some((h) => h.value === (rlaDishCalc.headType as RlaDishHeadType)) && (
                      <option disabled value={rlaDishCalc.headType}>
                        {dishCalc.headLabel} (retired)
                      </option>
                    )}
                  </select>
                  <p className="text-[10px] text-zinc-500">
                    Applicable formula: {dishCalc.headFormula} — {dishCalc.headClause}. The formula follows the selected geometry and is never interchanged.
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr>
                      {["Parameter", "Symbol", "Value", "Unit"].map((h, i) => (
                        <th key={h} className={`border border-zinc-300 bg-zinc-100 px-2 py-1.5 text-left text-xs font-semibold ${i >= 2 ? "w-[18%]" : ""}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {([
                      ["Inside Diameter", "D", "dishDiameter", "dishDiameterUnit", RLA_DIAMETER_UNITS, "0.01"],
                      ["Design Pressure", "P", "designPressure", "designPressureUnit", RLA_PRESSURE_UNITS, "0.01"],
                      ["Allowable Stress", "S", "allowableStress", "allowableStressUnit", RLA_STRESS_UNITS, "0.01"],
                      ["Joint Efficiency", "E", "jointEfficiency", null, null, "0.01"],
                      // Geometry inputs — only the ones required by the
                      // selected head type are rendered (client request).
                      ...(rlaDishInputsFor(rlaDishCalc.headType).includes("crownRadiusL")
                        ? [["Crown Radius", "L", "crownRadiusL", "crownRadiusLUnit", RLA_DIAMETER_UNITS, "0.01"] as const]
                        : []),
                      ...(rlaDishInputsFor(rlaDishCalc.headType).includes("knuckleRadiusR")
                        ? [["Knuckle Radius", "r", "knuckleRadiusR", "knuckleRadiusRUnit", RLA_DIAMETER_UNITS, "0.01"] as const]
                        : []),
                      ...(rlaDishInputsFor(rlaDishCalc.headType).includes("ellipsoidK")
                        ? [["Shape Factor (Table 1-4.1)", "K", "ellipsoidK", null, null, "0.001"] as const]
                        : []),
                      ...(rlaDishInputsFor(rlaDishCalc.headType).includes("headDepthH")
                        ? [["Head Depth", "h", "headDepthH", "headDepthHUnit", RLA_DIAMETER_UNITS, "0.01"] as const]
                        : []),
                      ...(rlaDishInputsFor(rlaDishCalc.headType).includes("flatC")
                        ? [["Flat-Head Factor (UG-34)", "C", "flatC", null, null, "0.001"] as const]
                        : []),
                      ...(rlaDishInputsFor(rlaDishCalc.headType).includes("apexAngle")
                        ? [["Half Apex Angle", "α", "apexAngle", null, null, "0.1"] as const]
                        : []),
                    ] as ReadonlyArray<readonly [string, string, keyof RlaDishCalcState["design"], keyof RlaDishCalcState["design"] | null, ReadonlyArray<string> | null, string]>).map(([param, sym, key, unitKey, units, stepAttr]) => (
                      <tr key={key}>
                        <td className="border border-zinc-300 px-2 py-1 font-medium">{param}</td>
                        <td className="border border-zinc-300 px-2 py-1 font-mono">{sym}</td>
                        <td className="border border-zinc-300 px-1 py-1">
                          {/* Pale highlight = "type here" — editor only; the
                              PDF/Word exports never render these classes. */}
                          <Input className="h-8 border-amber-300 bg-[#FCF7E3] text-xs" type="number" step={stepAttr} min="0"
                            value={rlaDishCalc.design[key]}
                            onChange={(e) => updDishDesign(key, e.target.value)} />
                        </td>
                        <td className="border border-zinc-300 px-1 py-1 text-center">
                          {unitKey && units ? (
                            /* Unit selector — the entered value is preserved;
                               computeRlaDish converts to mm / MPa internally. */
                            <select className="h-8 w-full rounded-md border border-amber-300 bg-[#FCF7E3] px-1 text-xs"
                              value={rlaDishCalc.design[unitKey] as string}
                              onChange={(e) => updDishDesign(unitKey as keyof RlaDishCalcState["design"], e.target.value)}>
                              {units.map((u) => <option key={u} value={u}>{u}</option>)}
                            </select>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {dishCalc.overD2hRatio && (
                <p className="text-[11px] text-muted-foreground">
                  Entered head depth gives D / 2h = {dishCalc.overD2hRatio} — verify the shape factor K against UG-32(d), Table 1-4.1 for this ratio.
                </p>
              )}
              {dishCalc.designError && (
                <p className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{dishCalc.designError}</p>
              )}
            </div>

            {/* ─── B. MINIMUM REQUIRED THICKNESS – DISH END (own formula) ─── */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Minimum Required Thickness – Dish End</Label>
              <div className="rounded-md border bg-zinc-50 px-3 py-2 text-xs text-muted-foreground">
                <p><span className="font-semibold text-foreground">Formula:</span> {dishCalc.headFormula}</p>
                <p className="mt-1"><span className="font-semibold text-foreground">Reference:</span> {dishCalc.headClause}, subject to its applicability requirements.</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <tbody>
                    {([
                      ["Design pressure (P)", dishCalc.P, "MPa"],
                      ["Inside diameter (D)", dishCalc.D, "mm"],
                      ["Allowable stress (S)", dishCalc.S, "MPa"],
                      ["Joint efficiency (E)", dishCalc.E, "—"],
                      ...(dishCalc.M !== null ? [["Torispherical shape factor (M)", dishCalc.M, "—"] as const] : []),
                      ...(dishCalc.K !== null ? [["Shape factor (K)", dishCalc.K, "—"] as const] : []),
                      ...(dishCalc.C !== null ? [["Flat-head factor (C)", dishCalc.C, "—"] as const] : []),
                      ...(dishCalc.alphaDeg !== null ? [["Half apex angle (α)", dishCalc.alphaDeg, "°"] as const] : []),
                    ] as ReadonlyArray<readonly [string, number | null, string]>).map(([label, v, unit]) => (
                      <tr key={label}>
                        <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-medium w-[45%]">{label}</td>
                        <td className="border border-zinc-300 px-2 py-1.5">{v === null ? "—" : v.toFixed(2)}</td>
                        <td className="border border-zinc-300 px-2 py-1.5 text-center text-xs w-[15%]">{unit}</td>
                      </tr>
                    ))}
                    <tr>
                      <td className="border border-zinc-300 bg-amber-50 px-2 py-1.5 font-semibold">Calculated minimum required dish end thickness (t<sub>required</sub>)</td>
                      <td className="border border-zinc-300 px-2 py-1.5 font-semibold">{dishCalc.tReq === null ? "—" : dishCalc.tReq.toFixed(2)}</td>
                      <td className="border border-zinc-300 px-2 py-1.5 text-center text-xs">mm</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {dishCalc.tReqError && !dishCalc.designError && (
                <p className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{dishCalc.tReqError}</p>
              )}
            </div>

            {/* ─── C. CORROSION RATE DETERMINATION – DISH END ─── */}
            <div className="space-y-4">
              <Label className="text-sm font-semibold">Corrosion Rate Determination – Dish End</Label>
              <p className="text-xs text-muted-foreground">
                CR = (reference thickness − current thickness) / time interval, in mm/year. The time interval is
                computed automatically from the two inspection dates. Enter the actual inspection history — dates
                and readings are never generated.
              </p>
              {([["A", "lt", "A. Long-Term Corrosion Rate (LT)", "Initial"], ["B", "st", "B. Short-Term Corrosion Rate (ST)", "Previous"]] as const).map(([tag, key, title, refLabel]) => {
                const blk = key === "lt" ? dishCalc.lt : dishCalc.st;
                return (
                  <div key={key} className="rounded-md border p-3 space-y-2">
                    <p className="text-sm font-semibold">{title}</p>
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                      <div className="space-y-1">
                        <Label className="text-xs">{refLabel} inspection date</Label>
                        <Input className="h-8 border-amber-300 bg-[#FCF7E3] text-xs" type="date"
                          value={rlaDishCalc[key].referenceDate}
                          onChange={(e) => updDishBlock(key, "referenceDate", e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">{refLabel} measured thickness (mm)</Label>
                        {/* Dish End Initial/Previous thickness is entered
                            manually (the dish design thickness is not auto-
                            linked); the Current thickness mirrors the LT
                            block exactly like Shell. */}
                        <Input className={`h-8 text-xs ${key === "st" && false ? "border-sky-300 bg-[#EAF3FB]" : "border-amber-300 bg-[#FCF7E3]"}`}
                          type="number" step="0.01" min="0"
                          value={rlaDishCalc[key].referenceThickness}
                          onChange={(e) => updDishBlock(key, "referenceThickness", e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Current inspection date</Label>
                        <Input className="h-8 border-amber-300 bg-[#FCF7E3] text-xs" type="date"
                          value={rlaDishCalc[key].currentDate}
                          onChange={(e) => updDishBlock(key, "currentDate", e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Current measured thickness (mm)</Label>
                        {/* The LT current measurement is the source; the ST
                            block mirrors it automatically (same workflow as
                            Shell — client request). */}
                        <Input className={`h-8 text-xs ${key === "st" ? "border-sky-300 bg-[#EAF3FB]" : "border-amber-300 bg-[#FCF7E3]"}`}
                          type="number" step="0.01" min="0"
                          value={rlaDishCalc[key].currentThickness}
                          onChange={(e) => updDishBlock(key, "currentThickness", e.target.value)}
                          readOnly={key === "st"}
                          title={key === "st" ? "Automatically linked to the Long-Term current measured thickness" : undefined} />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-sm">
                      <div className="rounded-md border bg-zinc-50 px-3 py-1.5">
                        Time interval: <span className="font-semibold">{blk.intervalYears === null ? "—" : `${blk.intervalYears.toFixed(2)} years`}</span>
                      </div>
                      <div className="rounded-md border bg-zinc-50 px-3 py-1.5">
                        Corrosion rate: <span className="font-semibold">{fmtRlaRate(blk.rate)}</span>
                      </div>
                    </div>
                    {blk.error && <p className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{blk.error}</p>}
                    {blk.warning && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">{blk.warning}</p>}
                    <p className="text-[11px] text-muted-foreground">
                      CR({tag === "A" ? "LT" : "ST"}) = ({refLabel.toLowerCase()} thickness − current thickness) / time interval
                    </p>
                  </div>
                );
              })}
            </div>

            {/* ─── D. REMAINING LIFE CALCULATION – DISH END ─── */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Remaining Life Calculation – Dish End</Label>
              <p className="text-xs text-muted-foreground">
                Remaining Life (years) = (Actual Thickness − Required Thickness) / Corrosion Rate · Half Remaining
                Life = Remaining Life / 2. Both corrosion rates are computed and the HIGHER numerical rate is
                selected automatically — zero or negative rates are flagged and never used.
              </p>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                <div className="space-y-1">
                  <Label className="text-xs">Current actual thickness (mm)</Label>
                  {/* Auto-linked to the latest current measured thickness —
                      populated together with the Short-Term block. */}
                  <Input className="h-8 border-sky-300 bg-[#EAF3FB] text-xs" type="number" step="0.01" min="0"
                    value={rlaDishCalc.actualThickness}
                    onChange={(e) => setRlaDishCalc((s) => ({ ...s, actualThickness: e.target.value }))}
                    readOnly
                    title="Automatically linked to the latest current measured thickness" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Minimum required dish end thickness</Label>
                  <div className="rounded-md border bg-zinc-50 px-3 py-1.5 text-sm">
                    {dishCalc.tReq === null ? "—" : `${dishCalc.tReq.toFixed(2)} mm`}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Corrosion rate selection</Label>
                  <div className="rounded-md border bg-zinc-50 px-3 py-1.5 text-sm">
                    Automatic — the higher corrosion rate is used
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <tbody>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-medium w-[45%]">Selected head type</td>
                      <td className="border border-zinc-300 px-2 py-1.5 font-semibold">{dishCalc.headLabel}</td>
                      <td className="border border-zinc-300 px-2 py-1.5 text-center text-xs w-[15%]">—</td>
                    </tr>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-medium">Applicable formula</td>
                      <td className="border border-zinc-300 px-2 py-1.5">{dishCalc.headFormula}</td>
                      <td className="border border-zinc-300 px-2 py-1.5 text-center text-xs">{dishCalc.headClause.split("—")[0]?.trim() ?? ""}</td>
                    </tr>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-medium">Corrosion rate used</td>
                      <td className="border border-zinc-300 px-2 py-1.5 font-semibold">
                        {dishCalc.selectedRate === null
                          ? "—"
                          : `${dishCalc.selectedRate === "LT" ? "Long-Term (LT)" : "Short-Term (ST)"}: ${fmtRlaRate(dishCalc.selectedRateValue)}`}
                      </td>
                      <td className="border border-zinc-300 px-2 py-1.5 text-center text-xs">mm/year</td>
                    </tr>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-semibold">Calculated remaining life</td>
                      <td className="border border-zinc-300 px-2 py-1.5 font-semibold">{dishCalc.remainingLife === null ? "—" : dishCalc.remainingLife.toFixed(2)}</td>
                      <td className="border border-zinc-300 px-2 py-1.5 text-center text-xs">years</td>
                    </tr>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-semibold">Half remaining life</td>
                      <td className="border border-zinc-300 px-2 py-1.5 font-semibold">{dishCalc.halfLife === null ? "—" : dishCalc.halfLife.toFixed(2)}</td>
                      <td className="border border-zinc-300 px-2 py-1.5 text-center text-xs">years</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {dishCalc.selectedRateError && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">{dishCalc.selectedRateError}</p>
              )}
              {dishCalc.lifeError && (
                <p className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{dishCalc.lifeError}</p>
              )}
            </div>

            {/* ─── E. INSPECTION RECOMMENDATION – DISH END ─── */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Inspection Recommendation – Dish End</Label>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <tbody>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-medium w-[45%]">Remaining life</td>
                      <td className="border border-zinc-300 px-2 py-1.5">{dishCalc.remainingLife === null ? "—" : `${dishCalc.remainingLife.toFixed(2)} years`}</td>
                    </tr>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-medium">Half remaining life</td>
                      <td className="border border-zinc-300 px-2 py-1.5">{dishCalc.halfLife === null ? "—" : `${dishCalc.halfLife.toFixed(2)} years`}</td>
                    </tr>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-medium">Inspection interval applied</td>
                      <td className="border border-zinc-300 px-2 py-1.5">
                        {dishCalc.intervalAppliedYears === null ? "—" : `${dishCalc.intervalAppliedYears.toFixed(2)} years`}
                        {dishCalc.nextDueBasis && <span className="block text-[11px] text-muted-foreground">{dishCalc.nextDueBasis}</span>}
                      </td>
                    </tr>
                    <tr>
                      <td className="border border-zinc-300 bg-zinc-50 px-2 py-1.5 font-semibold">Next inspection due date</td>
                      <td className="border border-zinc-300 px-2 py-1.5 font-semibold">
                        {dishCalc.nextDueLabel ?? (dishCalc.nextDue ? fmtReportDateDMY(dishCalc.nextDue) : "—")}
                        <span className="block text-[11px] font-normal text-muted-foreground">
                          {dishCalc.nextDueSource === "manual"
                            ? "Manually approved month"
                            : dishCalc.nextDueSource === "auto"
                              ? "Computed — approve a different month below if needed"
                              : "Computed automatically once the remaining life and the current inspection date are available"}
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="grid grid-cols-1 gap-2 md:max-w-md">
                <Label className="text-xs">Next inspection due — approved Month and Year</Label>
                {/* Fast Month + Year selectors (client request): direct
                    selection, no scrolling calendar, day not required. */}
                <div className="flex gap-2">
                  <select className="h-8 w-full rounded-md border border-amber-300 bg-[#FCF7E3] px-2 text-xs"
                    value={rlaDishCalc.nextInspectionMonth.slice(5, 7)}
                    onChange={(e) => setRlaDishCalc((s) => ({
                      ...s,
                      nextInspectionMonth: e.target.value
                        ? `${s.nextInspectionMonth.slice(0, 4) || String(new Date().getFullYear())}-${e.target.value}`
                        : "",
                    }))}>
                    <option value="">Month…</option>
                    {["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map((m, i) => (
                      <option key={m} value={String(i + 1).padStart(2, "0")}>{m}</option>
                    ))}
                  </select>
                  <select className="h-8 w-full rounded-md border border-amber-300 bg-[#FCF7E3] px-2 text-xs"
                    value={rlaDishCalc.nextInspectionMonth.slice(0, 4)}
                    onChange={(e) => setRlaDishCalc((s) => ({
                      ...s,
                      nextInspectionMonth: e.target.value
                        ? `${e.target.value}-${s.nextInspectionMonth.slice(5, 7) || "01"}`
                        : "",
                    }))}>
                    <option value="">Year…</option>
                    {Array.from({ length: 31 }, (_, i) => String(new Date().getFullYear() + i)).map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>
                {rlaDishCalc.nextInspectionMonth && (
                  <Button variant="ghost" size="sm" className="h-7 w-fit px-2 text-xs"
                    onClick={() => setRlaDishCalc((s) => ({ ...s, nextInspectionMonth: "" }))}>
                    Clear approved month (use computed date)
                  </Button>
                )}
                <p className="text-[11px] text-muted-foreground" role="status" aria-live="polite">
                  {dishSaveStatus === "saving"
                    ? "Saving…"
                    : dishSaveStatus === "saved"
                      ? "Saved — all Dish End entries persist automatically"
                      : dishSaveStatus === "error"
                        ? <>Save failed — your entries are kept. <button type="button" className="font-medium underline" onClick={retryDishSave}>Retry now</button></>
                        : null}
                </p>
              </div>
              {dishCalc.warnings.length > 0 && (
                <div className="space-y-1">
                  {dishCalc.warnings.map((w, i) => (
                    <p key={i} className={`rounded-md border px-3 py-2 text-xs font-medium ${w.startsWith("RETIREMENT") ? "border-red-300 bg-red-50 text-red-700" : "border-amber-300 bg-amber-50 text-amber-800"}`}>{w}</p>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Step 3 (RLA) navigation */}
        {/* ─── 3.4 REFERENCE STANDARD · 3.5 SCOPE OF INSPECTION ───
            Free-text sections stored in the rleSiteObservation blob and
            printed in the PDF/Word under their own numbered headings
            inside "3. Remnant Life Calculation" (after 3.3 Equipment
            Technical Data, before 3.6 Site Observation). */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3.4 Reference Standard · 3.5 Scope of Inspection</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              <Label>Reference Standard (3.4)</Label>
              <Textarea
                value={rleSiteObs.referenceStandard}
                onChange={(e) => setRleSiteObs((s) => ({ ...s, referenceStandard: e.target.value }))}
                rows={3}
                placeholder={"One standard or code per line, e.g.\nASME Section VIII, Division 1 — Pressure vessel code\nAPI 510 — Pressure Vessel Inspection Code"}
                className="text-sm"
              />
            </div>
            <div className="space-y-2">
              <Label>Scope of Inspection (3.5)</Label>
              <Textarea
                value={rleSiteObs.scopeOfInspection}
                onChange={(e) => setRleSiteObs((s) => ({ ...s, scopeOfInspection: e.target.value }))}
                rows={3}
                placeholder="Describe the scope of this inspection — equipment coverage, examination methods and extent."
                className="text-sm"
              />
            </div>
          </CardContent>
        </Card>

        {/* ─── 4.3 NOZZLE REMANENT LIFE CALCULATION ───
            Third Remanent Life Calculation section, immediately after Dish
            End (client-required order). Self-contained editor: loads and
            autosaves its own rlaNozzleCalc blob, multiple nozzles each with
            independent design data + UG-16(b)/UG-45 assessment + remaining
            life. tb1 always comes from the SHELL section's computed result —
            the shell UG-27 value is reused only as the attached-shell
            comparison term required by UG-45(b), never as the nozzle's own
            required thickness. */}
        <RlaNozzleEditor
          reportId={editingPipelineReportId ?? ""}
          shellResult={shellCalc}
          isEdit={isEdit}
        />

        <div className="flex items-center gap-2 sticky bottom-0 z-40 bg-background/95 backdrop-blur border-t pt-2 mt-2">
          <Button variant="ghost" onClick={goPrevious}><ArrowLeft className="mr-2 h-4 w-4" /> Previous</Button>
          <Button variant="ghost" onClick={saveDraft} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Save Draft</Button>
          <Button onClick={proceedToNext} disabled={saving}>Proceed to Next <ArrowRight className="ml-2 h-4 w-4" /></Button>
        </div>
      </>
      )}

      {/* ═══ STEP 3: FINDINGS & PHOTOS ═══ */}
      {((!IS_RLA && step === 3) || (IS_RLA && step === 4)) && (
      <>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {header.reportType === "RLE" ? "Sign-Off Details" : "Inspection Findings and Evidence"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* A–D. Descriptive sections — REMOVED from the RLA (RLE) report
                per the client correction: Inspection Description, Summary Of
                Site Observations, Results and Conclusion do not exist for
                the RLA report (its findings print as 3.1 Result and
                Conclusion and 3.2 Observation and Summary, edited in
                step 2). Every other report family keeps them. */}
            {header.reportType !== "RLE" && (<>
            {/* A. Inspection Description */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Inspection Description</Label>
              <RichTextArea
                rows={6}
                value={header.inspectionDescription}
                onChange={(v) => updateHeader("inspectionDescription", v)}
                defaultJustify
                placeholder="Describe the inspection performed, visible condition of the component, observations and abnormalities, inspection limitations, and additional technical notes..."
              />
            </div>

            {/* B. Summary of Site Observations */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Summary Of Site Observations</Label>
              <RichTextArea
                rows={4}
                value={header.siteObservationSummary}
                onChange={(v) => updateHeader("siteObservationSummary", v)}
                defaultJustify
                placeholder="Concise summary of all observations made during the site inspection..."
              />
            </div>

            {/* C. Results */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Results</Label>
              <RichTextArea
                rows={3}
                value={header.results}
                onChange={(v) => updateHeader("results", v)}
                defaultJustify
                placeholder="Summary of the inspection or measurement results..."
              />
            </div>

            {/* D. Conclusion */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Conclusion</Label>
              <RichTextArea
                rows={2}
                value={header.conclusion}
                onChange={(v) => updateHeader("conclusion", v)}
                defaultJustify
                placeholder="Final overall conclusion of the inspection..."
                className="text-sm"
              />
            </div>
            </>)}

            {/* H. Sign-off fields — ALL fields are editable text inputs */}
            <div className="rounded-md border border-zinc-200 p-3 space-y-3 bg-muted/20">
              <Label className="text-sm font-semibold block">Sign-Off Details</Label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-2">
                  <Label className="text-xs">Inspected By — Name</Label>
                  <Input
                    value={header.inspectorName}
                    onChange={(e) => updateHeader("inspectorName", e.target.value)}
                    placeholder="e.g. Rahul Sharma"
                    className="text-sm"
                  />
                  <Label className="text-xs">Inspected By — Designation</Label>
                  <Input
                    value={header.inspectorDesignation}
                    onChange={(e) => updateHeader("inspectorDesignation", e.target.value)}
                    placeholder="e.g. NDT Technician"
                    className="text-sm"
                  />
                  {/* Sign-off date — editable calendar picker (native date
                      input, the same pattern the examination dates use). */}
                  <Label className="text-xs">Inspected By — Date</Label>
                  <Input
                    type="date"
                    value={header.inspectedByDate}
                    onChange={(e) => updateHeader("inspectedByDate", e.target.value)}
                    className="text-sm"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Reviewed By — Name</Label>
                  <Input
                    value={header.secondReviewedByName}
                    onChange={(e) => updateHeader("secondReviewedByName", e.target.value)}
                    placeholder="e.g. Rahul Sharma"
                    className="text-sm"
                  />
                  <Label className="text-xs">Reviewed By — Designation</Label>
                  <Input
                    value={header.secondReviewedByDesignation}
                    onChange={(e) => updateHeader("secondReviewedByDesignation", e.target.value)}
                    placeholder="e.g. Senior Inspector"
                    className="text-sm"
                  />
                  {/* Sign-off date — editable calendar picker. Approved By
                      deliberately has NO picker: its date stays automatic
                      from the approval action. */}
                  <Label className="text-xs">Reviewed By — Date</Label>
                  <Input
                    type="date"
                    value={header.secondReviewedAt}
                    onChange={(e) => updateHeader("secondReviewedAt", e.target.value)}
                    className="text-sm"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Approved By — Name</Label>
                  <Input
                    value={header.approvedByName}
                    onChange={(e) => updateHeader("approvedByName", e.target.value)}
                    placeholder="e.g. Priya Admin"
                    className="text-sm"
                  />
                  <Label className="text-xs">Approved By — Designation</Label>
                  <Input
                    value={header.approvedByDesignation}
                    onChange={(e) => updateHeader("approvedByDesignation", e.target.value)}
                    placeholder="e.g. QA Manager"
                    className="text-sm"
                  />
                </div>
              </div>
            </div>

            {/* I. Photo Upload — the Combined NDT report renders FOUR
                per-method image sections (UTMS / Weld Scan MS / MPT MS /
                DPT Photograph) in the client-specified section order, each
                with the SAME upload UI as the shared Photographs pool.
                The RLE module does NOT render photo sections here — its
                FIVE sections carry their photographs INLINE inside each
                Step-2 section (never a separate step). Every other report
                type keeps the original single section below, untouched. */}
            {header.reportType === "VESSEL_COMBINED" ? (
              <div className="space-y-5">
                {COMBINED_METHOD_SECTIONS.map((m) => (
                  <MethodPhotoSection
                    key={m.category}
                    title={m.label}
                    description={m.description}
                    photos={methodPhotos[m.category] ?? []}
                    onFiles={(files) => void handleMethodPhotoUpload(m.category, files)}
                    onRemove={(photoId, idx) => void removeMethodPhoto(m.category, photoId, idx)}
                    onCaption={(idx, caption) => updateMethodPhotoCaption(m.category, idx, caption)}
                    onBlurCaption={savePhotoCaption}
                    reportId={editingPipelineReportId}
                  />
                ))}
              </div>
            ) : header.reportType === "RLE" ? (
              <div className="rounded-md border bg-zinc-50 p-3 text-xs text-muted-foreground">
                The five RLE sections (UT Thickness / Weld Scan / MPT / DPT / Hardness) each carry
                their own photograph uploads directly inside the section in Step 2 — nothing to
                upload here.
              </div>
            ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-semibold">Photographs</Label>
                <div className="flex gap-2">
                  <label className="cursor-pointer">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) handlePhotoUpload(e.target.files);
                        e.target.value = "";
                      }}
                    />
                    <Button size="sm" asChild>
                      <span>
                        <Camera className="mr-2 h-4 w-4" /> Upload Photos
                      </span>
                    </Button>
                  </label>
                </div>
              </div>

              {/* Drag-and-drop zone */}
              {(
                <div
                  className="border-2 border-dashed border-zinc-300 rounded-md p-6 text-center cursor-pointer hover:border-amber-400 transition-colors"
                  onDragOver={(e) => { e.preventDefault(); }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer.files) handlePhotoUpload(e.dataTransfer.files);
                  }}
                  onClick={() => {
                    const input = document.createElement("input");
                    input.type = "file";
                    input.accept = "image/jpeg,image/png,image/webp,image/gif";
                    input.multiple = true;
                    input.onchange = (e) => {
                      const target = e.target as HTMLInputElement;
                      if (target.files) handlePhotoUpload(target.files);
                    };
                    input.click();
                  }}
                >
                  <Camera className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
                  <p className="text-sm text-muted-foreground">
                    Drag and drop photos here, or click to select files
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    JPEG, PNG, WebP, GIF — max 10 MB each
                  </p>
                </div>
              )}

              {/* Photo previews */}
              {photos.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {photos.map((photo, idx) => (
                    <div key={idx} className="border rounded-md overflow-hidden">
                      <div className="relative aspect-video bg-zinc-100">
                        {photo.filePath ? (
                          <AuthImage
                            src={`/api/pipeline-inspections/${editingPipelineReportId}/photos/${photo.id}/raw`}
                            alt={photo.caption || photo.fileName}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="flex items-center justify-center h-full text-muted-foreground text-xs">
                            {photo.fileName}
                          </div>
                        )}
                        <button
                          onClick={() => removePhoto(photo.id, idx)}
                          className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 hover:bg-red-700"
                          title="Remove photo"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                      <div className="p-2">
                        <Input
                          type="text"
                          className="text-xs h-7"
                          value={photo.caption}
                          onChange={(e) => updatePhotoCaption(idx, e.target.value)}
                          onBlur={() => photo.id && savePhotoCaption(photo.id, photo.caption)}
                          placeholder="Caption (e.g. Corrosion observed)"
                        />
                        <div className="mt-1 text-[10px] text-muted-foreground truncate">
                          {photo.fileName}{photo.fileSize ? ` · ${Math.round(photo.fileSize / 1024)} KB` : ""}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            )}
          </CardContent>
        </Card>

        {/* ─── Instrument Calibration ─── */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base">Instrument Calibration</CardTitle>
              </div>
              <label className="cursor-pointer">
                <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" multiple className="hidden"
                  onChange={async (e) => {
                    if (!e.target.files || !editingPipelineReportId) return;
                    const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
                    for (const file of Array.from(e.target.files)) {
                      try {
                        const fd = new FormData(); fd.append("file", file); fd.append("category", "EQUIPMENT");
                        fd.append("title", file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim());
                        const res = await fetch(`/api/pipeline-inspections/${editingPipelineReportId}/certificates`, {
                          method: "POST", body: fd, credentials: "include",
                          headers: token ? { Authorization: `Bearer ${token}` } : {},
                        });
                        if (!res.ok) throw new Error("Upload failed");
                        toast.success(`Uploaded "${file.name}"`);
                      } catch { toast.error(`Failed to upload "${file.name}"`); }
                    }
                    e.target.value = ""; refresh();
                  }}
                />
                <Button size="sm" asChild disabled={!editingPipelineReportId}><span><Plus className="mr-1 h-4 w-4" /> Add Certificate</span></Button>
              </label>
            </div>
          </CardHeader>
          <CardContent><CertificateList reportId={editingPipelineReportId} category="EQUIPMENT" /></CardContent>
        </Card>

        {/* ─── Inspector Certificates ───
            Two subsections:
              1. NDT Level 3 Certificate (Optional)
              2. NDT Level 2 Certificate
            NDT Level 3 appears first and is optional.
            Both use the PERSONNEL category for storage.
        */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Inspector Certificates</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* NDT Level 3 Certificate (Optional) */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <div>
                  <h4 className="text-sm font-semibold">NDT Level 3 Certificate</h4>
                </div>
                <label className="cursor-pointer">
                  <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" multiple className="hidden"
                    onChange={async (e) => {
                      if (!e.target.files || !editingPipelineReportId) return;
                      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
                      for (const file of Array.from(e.target.files)) {
                        try {
                          const fd = new FormData(); fd.append("file", file); fd.append("category", "PERSONNEL");
                          fd.append("title", "NDT Level 3 — " + file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim());
                          const res = await fetch(`/api/pipeline-inspections/${editingPipelineReportId}/certificates`, {
                            method: "POST", body: fd, credentials: "include",
                            headers: token ? { Authorization: `Bearer ${token}` } : {},
                          });
                          if (!res.ok) throw new Error("Upload failed");
                          toast.success(`Uploaded "${file.name}"`);
                        } catch { toast.error(`Failed to upload "${file.name}"`); }
                      }
                      e.target.value = ""; refresh();
                    }}
                  />
                  <Button size="sm" asChild variant="outline" disabled={!editingPipelineReportId}><span><Plus className="mr-1 h-4 w-4" /> Add NDT Level 3</span></Button>
                </label>
              </div>
              <CertificateList reportId={editingPipelineReportId} category="PERSONNEL" titleFilter="NDT Level 3" />
            </div>
            {/* NDT Level 2 Certificate */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <div>
                  <h4 className="text-sm font-semibold">NDT Level 2 Certificate</h4>
                </div>
                <label className="cursor-pointer">
                  <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" multiple className="hidden"
                    onChange={async (e) => {
                      if (!e.target.files || !editingPipelineReportId) return;
                      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
                      for (const file of Array.from(e.target.files)) {
                        try {
                          const fd = new FormData(); fd.append("file", file); fd.append("category", "PERSONNEL");
                          fd.append("title", "NDT Level 2 — " + file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim());
                          const res = await fetch(`/api/pipeline-inspections/${editingPipelineReportId}/certificates`, {
                            method: "POST", body: fd, credentials: "include",
                            headers: token ? { Authorization: `Bearer ${token}` } : {},
                          });
                          if (!res.ok) throw new Error("Upload failed");
                          toast.success(`Uploaded "${file.name}"`);
                        } catch { toast.error(`Failed to upload "${file.name}"`); }
                      }
                      e.target.value = ""; refresh();
                    }}
                  />
                  <Button size="sm" asChild disabled={!editingPipelineReportId}><span><Plus className="mr-1 h-4 w-4" /> Add NDT Level 2</span></Button>
                </label>
              </div>
              <CertificateList reportId={editingPipelineReportId} category="PERSONNEL" titleFilter="NDT Level 2" excludeTitleFilter="NDT Level 3" />
            </div>
          </CardContent>
        </Card>

        {/* Step 2 navigation */}
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={goPrevious}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Previous
          </Button>
          <Button variant="ghost" onClick={saveDraft} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save Draft
          </Button>
          <Button
            onClick={() => {
              saveDraft().then(() => {
                if (editingPipelineReportId) openPipelineReport(editingPipelineReportId);
              });
            }}
            disabled={saving || !editingPipelineReportId}
          >
            Review Report <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </>
      )}
    </div>
  );
}

// ─── ConsumableSelector component ───
// A dropdown with preset product options PLUS an "Other / Custom" option.
// When the user picks "Other / Custom", a free-text input is revealed
// so they can enter any product / make / material not in the preset list.
//
// Behaviour:
//   • If the current value matches one of the preset options, the dropdown
//     shows that option selected and the custom input is hidden.
//   • If the current value is non-empty AND doesn't match any preset, the
//     dropdown shows "Other / Custom" selected and the custom input is
//     shown with the current value as its contents.
//   • If the current value is empty, the dropdown shows the placeholder
//     and the custom input is hidden.
//
// The parent component receives the final value via onChange — either a
// preset option value or whatever the user typed into the custom input.

interface ConsumableOption {
  value: string;
  label: string;
}

// Restricted Weld Scan instrument option lists (reference layout):
//   Machine Make — Olympus / Modsonic (+ Other / Custom free text)
//   Model       — the four predefined models (+ Other / Custom free text)
export const WS_MACHINE_MAKES = [
  { value: "Olympus", label: "Olympus" },
  { value: "Modsonic", label: "Modsonic" },
];
export const WS_MACHINE_MODELS = [
  // The four models written on the handwritten reference sheet (EPOCH 600 →
  // 130491802, EPOCH 650 → 160233008, Arjun 30 → AJ0229-0118, Einstein II
  // DGS → E3012-0611). "Other / Custom" reveals a free-text input; legacy
  // saved values that no longer match a preset open in Custom mode with
  // their stored text, so nothing is lost.
  { value: "EPOCH 600", label: "EPOCH 600" },
  { value: "EPOCH 650", label: "EPOCH 650" },
  { value: "Arjun 30", label: "Arjun 30" },
  { value: "Einstein II DGS", label: "Einstein II DGS" },
];

export function ConsumableSelector({
  value,
  onChange,
  options,
  placeholder,
  customPrompt,
}: {
  value: string;
  onChange: (v: string) => void;
  options: ReadonlyArray<string | ConsumableOption>;
  placeholder: string;
  customPrompt: string;
}) {
  // Options may be plain strings (suggestion lists) or {value,label}
  // objects (machine make/model lists) — normalize to one shape.
  const opts: ConsumableOption[] = options.map((o) =>
    typeof o === "string" ? { value: o, label: o } : o,
  );
  // Determine whether the current value is a preset option or a custom value.
  const matchesPreset = opts.some((o) => o.value === value);
  const isCustom = value !== "" && !matchesPreset;
  // The dropdown's current selected key:
  //   - "" when no value is set
  //   - the preset value when it matches
  //   - "__custom__" when the value is a non-preset custom entry
  const dropdownKey = matchesPreset ? value : isCustom ? "__custom__" : "";

  const [showCustom, setShowCustom] = useState(isCustom);

  // Keep the local showCustom state in sync if the value changes externally
  // (e.g. when loading an existing report).
  useEffect(() => {
    setShowCustom(value !== "" && !opts.some((o) => o.value === value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, options]);

  return (
    <div className="flex flex-col gap-1.5">
      <Select
        value={dropdownKey}
        onValueChange={(key) => {
          if (key === "__custom__") {
            setShowCustom(true);
            // Don't clear the existing custom value — keep it so the user
            // can edit it. If there's no current value, leave it empty
            // and let them type.
          } else if (key === "__clear__") {
            setShowCustom(false);
            onChange("");
          } else {
            setShowCustom(false);
            onChange(key);
          }
        }}
      >
        <SelectTrigger className="h-8 text-sm">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {/* Clear / none option */}
          <SelectItem value="__clear__" className="text-muted-foreground italic">
            — None —
          </SelectItem>
          {/* Preset options */}
          {opts.map((o) => (
            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
          ))}
          {/* Other / Custom option */}
          <SelectItem value="__custom__" className="font-medium text-zinc-800">
            Other / Custom
          </SelectItem>
        </SelectContent>
      </Select>
      {showCustom && (
        <Input
          className="h-8 text-sm"
          value={matchesPreset ? "" : value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={customPrompt}
          autoFocus
        />
      )}
    </div>
  );
}

// ─── PrimaryPhotoUploader component ───
// A self-contained uploader for the Primary Inspection Photo.
//
// Design principles:
//   • The upload area (drag-and-drop + click) is ALWAYS visible. There is
//     no large warning box blocking the upload section.
//   • If the Report Header hasn't been saved yet (no reportId), the
//     upload handler auto-saves the header in the background before
//     uploading — so the user can fill in the header fields and upload
//     the photo in one smooth action, without having to click a separate
//     "Save Header" button first.
//   • If the header is missing required fields (report number, client,
//     plant) when the user tries to upload, a SMALL inline validation
//     message appears below the drop zone telling them which fields are
//     missing. The upload area itself stays visible and usable.
//   • After a successful upload, the component transitions to the preview
//     state showing the image + Replace / Remove buttons.
//
// Visual states:
//   STATE B — "Upload Photo" (always shown when no photo is uploaded yet)
//     Drag-and-drop zone with file-type / size hints, upload status
//     (idle / uploading / error), and retry on error.
//   STATE C — "Photo Preview" (shown after a successful upload)
//     Image preview + Replace / Remove buttons + success banner.
//
// Props:
//   reportId        — the editingPipelineReportId (null when no report saved yet)
//   primaryPhotoPath — current value of header.primaryPhotoPath
//   onPhotoChange   — parent callback to update header.primaryPhotoPath
//   onSaveHeader    — parent callback to save the report header (saveHeader()).
//                     Called automatically by the upload handler when the
//                     header hasn't been saved yet.
//   savingHeader    — whether the parent is currently saving the header
//   headerValid     — whether the header has the required fields filled in
//                     (report number, client, plant). Used to show a small
//                     validation message when the user tries to upload
//                     without filling in the required fields.
//
// All API calls use the dedicated /api/pipeline-inspections/[id]/primary-photo
// endpoint (POST for uploading, GET for serving, DELETE for clearing).

interface PrimaryPhotoUploaderProps {
  reportId: string | null;
  primaryPhotoPath: string;
  onPhotoChange: (path: string) => void;
  onSaveHeader: () => Promise<void>;
  savingHeader: boolean;
  headerValid: boolean;
}

type UploadStatus = "idle" | "uploading" | "error";

function PrimaryPhotoUploader({
  reportId,
  primaryPhotoPath,
  onPhotoChange,
  onSaveHeader,
  savingHeader,
  headerValid,
}: PrimaryPhotoUploaderProps) {
  const [uploadStatus, setUploadStatus] = useState<UploadStatus>("idle");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  // Bump this key to force the AuthImage to re-fetch after a replace
  // (otherwise the blob URL might be cached).
  const [previewKey, setPreviewKey] = useState(0);
  // When the user picks a file BEFORE the report header is saved, we store
  // the file here and save the header in the background. Once the parent
  // updates reportId (via onSaveHeader → setEditingPipelineReportId), a
  // useEffect below detects the new reportId and automatically retries
  // the upload with the pending file — so the user gets a seamless
  // "pick file → header saved → photo uploaded" flow in one action.
  const [pendingFile, setPendingFile] = useState<File | null>(null);

  // Allowed file types — keep in sync with the API endpoint.
  const ACCEPTED_TYPES = "image/png,image/jpeg,image/webp,image/gif";
  const ACCEPTED_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif"];
  const MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

  // ─── Core upload function ───
  // Posts the file to the /primary-photo endpoint (POST). Returns true on
  // success, false on failure. Does NOT handle the "no reportId" case —
  // that's handled by uploadFile() below which decides whether to save
  // the header first.
  async function doUpload(file: File, activeReportId: string): Promise<boolean> {
    setUploadStatus("uploading");
    setUploadError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(
        `/api/pipeline-inspections/${activeReportId}/primary-photo`,
        {
          method: "POST",
          body: fd,
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? `Upload failed (HTTP ${res.status})`);
      }
      const result = await res.json();
      onPhotoChange(result.filePath);
      setPreviewKey((k) => k + 1);
      setUploadStatus("idle");
      setUploadError(null);
      setPendingFile(null);
      toast.success("Primary photo uploaded");
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Upload failed";
      setUploadError(msg);
      setUploadStatus("error");
      toast.error(`Failed to upload primary photo: ${msg}`);
      return false;
    }
  }

  // ─── Upload handler (entry point) ───
  // Shared by both the initial upload (STATE B) and the replace flow (STATE C).
  //
  // If the report header hasn't been saved yet (no reportId), this handler
  // auto-saves the header first (via onSaveHeader) and stores the file as
  // "pending". A useEffect below watches for reportId to become non-null
  // and then automatically calls doUpload with the pending file — so the
  // user doesn't have to re-select the file.
  //
  // If the header is missing required fields, a small validation message
  // is shown below the drop zone and the upload is aborted.
  async function uploadFile(file: File) {
    // Client-side validation FIRST (before any API calls)
    if (!file.type.startsWith("image/")) {
      setUploadError(`"${file.name}" is not an image file. Allowed: PNG, JPG, JPEG, WebP, GIF.`);
      setUploadStatus("error");
      return;
    }
    if (!ACCEPTED_EXTS.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      setUploadError(`"${file.name}" has an unsupported extension. Allowed: ${ACCEPTED_EXTS.join(", ")}.`);
      setUploadStatus("error");
      return;
    }
    if (file.size > MAX_SIZE_BYTES) {
      setUploadError(`File is too large (${(file.size / 1024 / 1024).toFixed(2)} MB). Maximum: 10 MB.`);
      setUploadStatus("error");
      return;
    }

    // If we already have a reportId, upload immediately.
    if (reportId) {
      await doUpload(file, reportId);
      return;
    }

    // No reportId yet — the header hasn't been saved.
    // If the header is missing required fields, show a small validation
    // message and abort. The upload area stays visible and usable.
    if (!headerValid) {
      setUploadError(
        "Please fill in the required header fields above (Report Number, Client, Plant Location) before uploading the photo.",
      );
      setUploadStatus("error");
      return;
    }

    // Header is valid but hasn't been saved yet. Save it in the background,
    // then store the file as "pending" — the useEffect below will detect
    // when reportId becomes non-null and automatically retry the upload.
    setPendingFile(file);
    setUploadStatus("uploading");
    setUploadError(null);
    try {
      await onSaveHeader();
      // After onSaveHeader resolves, the parent has set editingPipelineReportId.
      // The useEffect below will fire on the next render and call doUpload
      // with the pending file. We don't need to do anything else here.
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save report header";
      setUploadError(`Could not save the report header: ${msg}`);
      setUploadStatus("error");
      setPendingFile(null);
    }
  }

  // ─── Auto-retry effect ───
  // When reportId transitions from null to non-null AND there's a pending
  // file, automatically upload it. This gives the user a seamless
  // "pick file → header saved → photo uploaded" flow.
  useEffect(() => {
    if (reportId && pendingFile) {
      doUpload(pendingFile, reportId);
    }
    // We intentionally don't include doUpload in the deps — it's a stable
    // closure that captures the current props/state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId, pendingFile]);

  // ─── Remove handler ───
  async function removePhoto() {
    if (!reportId) return;
    try {
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(
        `/api/pipeline-inspections/${reportId}/primary-photo`,
        {
          method: "DELETE",
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? `Remove failed (HTTP ${res.status})`);
      }
      onPhotoChange("");
      setPreviewKey((k) => k + 1);
      setUploadStatus("idle");
      setUploadError(null);
      toast.success("Primary photo removed");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Remove failed";
      toast.error(`Failed to remove primary photo: ${msg}`);
    }
  }

  // ─── Drag-and-drop handlers ───
  function onDragOver(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(true);
  }
  function onDragLeave(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
  }
  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      uploadFile(files[0]);
    }
  }

  // ─── File input change handler ───
  function onFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    if (e.target.files && e.target.files.length > 0) {
      uploadFile(e.target.files[0]);
    }
    // Reset the input value so the same file can be selected again
    e.target.value = "";
  }

  // ─── STATE C: Photo already uploaded — show preview + Replace/Remove ───
  if (reportId && primaryPhotoPath) {
    return (
      <div className="space-y-3">
        {/* Preview + actions */}
        <div className="flex flex-col sm:flex-row items-start gap-4">
          {/* Image preview */}
          <div
            className="border rounded-md overflow-hidden bg-zinc-50"
            style={{ maxWidth: "360px", minWidth: "240px" }}
          >
            <AuthImage
              key={previewKey}
              src={`/api/pipeline-inspections/${reportId}/primary-photo`}
              alt="Primary inspection photo"
              className="w-full h-auto max-h-[260px] object-contain"
            />
          </div>
          {/* Metadata + actions */}
          <div className="flex flex-col gap-3 flex-1 min-w-0">
            <div className="flex items-start gap-2 text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="text-xs">
                <p className="font-semibold">Photo uploaded successfully</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {/* Replace Photo — triggers file picker */}
              <label className="cursor-pointer">
                <input
                  type="file"
                  accept={ACCEPTED_TYPES}
                  className="hidden"
                  onChange={onFileInputChange}
                  disabled={uploadStatus === "uploading"}
                />
                <Button
                  size="sm"
                  variant="outline"
                  asChild
                  disabled={uploadStatus === "uploading"}
                >
                  <span>
                    {uploadStatus === "uploading" ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Uploading…
                      </>
                    ) : (
                      <>
                        <RefreshCw className="mr-2 h-4 w-4" /> Replace Photo
                      </>
                    )}
                  </span>
                </Button>
              </label>
              {/* Remove Photo */}
              <Button
                size="sm"
                variant="outline"
                className="text-red-600 hover:text-red-700"
                onClick={removePhoto}
                disabled={uploadStatus === "uploading"}
              >
                <Trash2 className="mr-2 h-4 w-4" /> Remove Photo
              </Button>
            </div>
            {/* Inline error display after a failed replace */}
            {uploadStatus === "error" && uploadError && (
              <div className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="font-semibold">Upload failed</p>
                  <p className="mt-0.5">{uploadError}</p>
                </div>
                <button
                  onClick={() => { setUploadStatus("idle"); setUploadError(null); }}
                  className="text-red-500 hover:text-red-700 shrink-0"
                  title="Dismiss"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ─── STATE B: Upload area (ALWAYS shown when no photo is uploaded) ───
  // This is the default state. The upload area is always visible — there is
  // no large yellow warning box blocking it. If the user tries to upload
  // before saving the header, the upload handler auto-saves the header in
  // the background (or shows a small validation message if required fields
  // are missing).
  return (
    <div className="space-y-3">
      {/* Drag-and-drop zone (also clickable) */}
      <label className="cursor-pointer block">
        <input
          type="file"
          accept={ACCEPTED_TYPES}
          className="hidden"
          onChange={onFileInputChange}
          disabled={uploadStatus === "uploading" || savingHeader}
        />
        <div
          className={`border-2 border-dashed rounded-md p-8 text-center transition-colors ${
            dragOver
              ? "border-amber-500 bg-amber-50"
              : uploadStatus === "error"
                ? "border-red-300 bg-red-50"
                : "border-zinc-300 hover:border-amber-400 hover:bg-zinc-50"
          } ${(uploadStatus === "uploading" || savingHeader) ? "opacity-60 pointer-events-none" : ""}`}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          {uploadStatus === "uploading" ? (
            <>
              <Loader2 className="mx-auto h-10 w-10 text-amber-600 mb-3 animate-spin" />
              <p className="text-sm font-medium text-zinc-700">
                {pendingFile && savingHeader
                  ? "Saving report header, then uploading photo…"
                  : "Uploading photo…"}
              </p>
              <p className="text-xs text-muted-foreground mt-1">Please wait a moment</p>
            </>
          ) : uploadStatus === "error" ? (
            <>
              <AlertCircle className="mx-auto h-10 w-10 text-red-500 mb-3" />
              <p className="text-sm font-medium text-red-700">Upload failed</p>
              <p className="text-xs text-red-600 mt-1 max-w-sm mx-auto">{uploadError}</p>
              <p className="text-xs text-muted-foreground mt-3">Click here to try again</p>
            </>
          ) : (
            <>
              <Upload className="mx-auto h-10 w-10 text-muted-foreground mb-3" />
              <p className="text-sm font-medium text-zinc-700">
                Drag and drop the primary photo here
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                or <span className="text-amber-700 underline">click to select a file</span>
              </p>
              <div className="mt-4 flex items-center justify-center gap-2 text-[10px] text-muted-foreground">
                <Badge variant="outline" className="text-[10px] font-normal">PNG</Badge>
                <Badge variant="outline" className="text-[10px] font-normal">JPG</Badge>
                <Badge variant="outline" className="text-[10px] font-normal">JPEG</Badge>
                <Badge variant="outline" className="text-[10px] font-normal">WebP</Badge>
                <Badge variant="outline" className="text-[10px] font-normal">GIF</Badge>
                <span className="text-muted-foreground">·</span>
                <span>Max 10 MB</span>
              </div>
            </>
          )}
        </div>
      </label>
      {/* Small validation / error message below the drop zone.
          This is the ONLY place where validation feedback appears — the
          upload area itself is never replaced by a warning box. */}
      {uploadStatus === "error" && uploadError && (
        <div className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold">Could not upload the photo</p>
            <p className="mt-0.5">{uploadError}</p>
            <p className="mt-1 text-muted-foreground">
              Fix the issue above and click the drop zone to try again.
            </p>
          </div>
          <button
            onClick={() => { setUploadStatus("idle"); setUploadError(null); }}
            className="text-red-500 hover:text-red-700 shrink-0"
            title="Dismiss"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Combined NDT report — the four per-method image sections (Step 3) ───
// Exact order the client specified: UT (UTMS) → Weld Scan (Weld Scan MS) →
// MPT (MPT MS) → DPT/PPT (DPT Photograph). Each maps to its photo category.
const COMBINED_METHOD_SECTIONS = [
  { category: "UT", label: "UTMS", description: "Marking sketch / scan images for the UT section" },
  { category: "WELD_SCAN", label: "Weld Scan MS", description: "Marking sketch / scan images for the Weld Scan section" },
  { category: "MPT", label: "MPT MS", description: "Marking sketch images for the MPT section" },
  { category: "DPT", label: "DPT Photograph", description: "Photographs for the DPT section" },
] as const;

// ─── RLE — Hardness Testing custom select ───
// Same behaviour as the Hardness Testing module's HardnessCustomSelect
// (the module keeps its own copy untouched): the reference options plus a
// Custom entry that opens a text field for any other value.
function RleHardnessCustomSelect({ value, customValue, options, onValue, onCustomValue, placeholder }: {
  value: string;
  customValue: string;
  options: readonly string[];
  onValue: (v: string) => void;
  onCustomValue: (v: string) => void;
  placeholder: string;
}) {
  const isCustom = value === HARDNESS_CUSTOM_SENTINEL;
  return (
    <div className="space-y-1.5">
      <Select
        value={isCustom ? HARDNESS_CUSTOM_SENTINEL : value}
        onValueChange={(v) => onValue(v)}
      >
        <SelectTrigger><SelectValue placeholder={placeholder} /></SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o} value={o}>{o}</SelectItem>
          ))}
          <SelectItem value={HARDNESS_CUSTOM_SENTINEL}>Custom</SelectItem>
        </SelectContent>
      </Select>
      {isCustom && (
        <Input
          value={customValue}
          onChange={(e) => onCustomValue(e.target.value)}
          placeholder="Type the exact value"
          className="h-8 text-sm"
        />
      )}
    </div>
  );
}

// One per-method image section — EXACTLY the same upload UI as the shared
// "Photographs" section (drag-and-drop zone, preview grid, editable caption
// per photo, remove button, same accepted file types and 10 MB limit);
// only the heading and the photo pool differ.
function MethodPhotoSection({ title, description, photos, onFiles, onRemove, onCaption, onBlurCaption, reportId, onReplace, showFigureNumbers }: {
  title: string;
  description: string;
  photos: PhotoItem[];
  onFiles: (files: FileList | File[]) => void;
  onRemove: (photoId: string | undefined, idx: number) => void;
  onCaption: (idx: number, caption: string) => void;
  onBlurCaption: (photoId: string, caption: string) => void;
  reportId: string | null;
  // Optional per-photo Replace: picks a new file and swaps it in place
  // (caption carried over). Provided by the RLE Site Observation sections.
  onReplace?: (photoId: string | undefined, idx: number, files: FileList | File[]) => void;
  // Optional "Figure N" label above each caption input — mirrors the
  // automatic figure numbering the PDF prints inside each photo box
  // (RLA / RLE report sections).
  showFigureNumbers?: boolean;
}) {
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex items-center justify-between">
        <div>
          <Label className="text-sm font-semibold">{title}</Label>
          <p className="text-[11px] text-muted-foreground">{description}</p>
        </div>
        <label className="cursor-pointer">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) onFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Button size="sm" asChild>
            <span>
              <Camera className="mr-2 h-4 w-4" /> Upload Photos
            </span>
          </Button>
        </label>
      </div>

      {/* Drag-and-drop zone — same behaviour and copy as the shared pool */}
      <div
        className="border-2 border-dashed border-zinc-300 rounded-md p-6 text-center cursor-pointer hover:border-amber-400 transition-colors"
        onDragOver={(e) => { e.preventDefault(); }}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files) onFiles(e.dataTransfer.files);
        }}
        onClick={() => {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = "image/jpeg,image/png,image/webp,image/gif";
          input.multiple = true;
          input.onchange = (e) => {
            const target = e.target as HTMLInputElement;
            if (target.files) onFiles(target.files);
          };
          input.click();
        }}
      >
        <Camera className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
        <p className="text-sm text-muted-foreground">
          Drag and drop photos here, or click to select files
        </p>
        <p className="text-xs text-muted-foreground mt-1">
          JPEG, PNG, WebP, GIF — max 10 MB each
        </p>
      </div>

      {/* Photo previews — same grid, caption editing and remove button */}
      {photos.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {photos.map((photo, idx) => (
            <div key={idx} className="border rounded-md overflow-hidden">
              <div className="relative aspect-video bg-zinc-100">
                {photo.filePath ? (
                  <AuthImage
                    src={photo.id && reportId
                      ? `/api/pipeline-inspections/${reportId}/photos/${photo.id}/raw`
                      : photo.previewUrl ?? ""}
                    alt={photo.caption || photo.fileName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex items-center justify-center h-full text-muted-foreground text-xs">
                    {photo.fileName}
                  </div>
                )}
                {onReplace && (
                  <label
                    className="cursor-pointer absolute top-1 left-1 bg-amber-500 text-white rounded-full p-1 hover:bg-amber-600"
                    title="Replace photo"
                  >
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.length && onReplace) onReplace(photo.id, idx, e.target.files);
                        e.target.value = "";
                      }}
                    />
                    <RefreshCw className="h-3 w-3" />
                  </label>
                )}
                <button
                  onClick={() => onRemove(photo.id, idx)}
                  className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 hover:bg-red-700"
                  title="Remove photo"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              <div className="p-2">
                {showFigureNumbers && (
                  <div className="text-[10px] font-semibold text-zinc-500 mb-1">
                    Figure {idx + 1}
                  </div>
                )}
                <Input
                  type="text"
                  className="text-xs h-7"
                  value={photo.caption}
                  onChange={(e) => onCaption(idx, e.target.value)}
                  onBlur={() => photo.id && onBlurCaption(photo.id, photo.caption)}
                  placeholder="Caption (e.g. Corrosion observed)"
                />
                <div className="mt-1 text-[10px] text-muted-foreground truncate">
                  {photo.fileName}{photo.fileSize ? ` · ${Math.round(photo.fileSize / 1024)} KB` : ""}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── CertificateList component (used in Step 3 of the form) ───
// Fetches and displays certificates for a given report + category.
// Supports image previews (via AuthImage) and PDF file icons.
// Allows deletion.

function CertificateList({ reportId, category, titleFilter, excludeTitleFilter }: { reportId: string | null; category: string; titleFilter?: string; excludeTitleFilter?: string }) {
  const [items, setItems] = useState<Array<{
    id: string; title: string; caption: string | null; fileName: string; fileExtension: string; fileSize: number;
  }>>([]);
  const [loading, setLoading] = useState(false);
  const { refreshKey } = useAppStore();

  // Edit the caption locally, persist it on blur via the certificates
  // PATCH endpoint (same flow as the photo caption inputs).
  function updateCertCaption(id: string, caption: string) {
    setItems((arr) => arr.map((c) => (c.id === id ? { ...c, caption } : c)));
  }
  async function saveCertCaption(id: string, caption: string) {
    if (!reportId) return;
    try {
      await apiFetch(`/api/pipeline-inspections/${reportId}/certificates/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ caption }),
      });
    } catch {
      // Silent fail — caption stays editable locally; retried on next blur
    }
  }

  useEffect(() => {
    if (!reportId) return;
    setLoading(true);
    apiFetch<{ items: any[] }>(`/api/pipeline-inspections/${reportId}/certificates`)
      .then((r) => {
        let filtered = r.items.filter((c) => c.category === category);
        if (titleFilter) {
          filtered = filtered.filter((c) => (c.title || "").includes(titleFilter));
        }
        if (excludeTitleFilter) {
          filtered = filtered.filter((c) => !(c.title || "").includes(excludeTitleFilter));
        }
        setItems(filtered);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [reportId, category, titleFilter, excludeTitleFilter, refreshKey]);

  if (!reportId) return <p className="text-xs text-muted-foreground">Save the report first.</p>;
  if (loading) return <p className="text-xs text-muted-foreground">Loading…</p>;
  if (items.length === 0) return <p className="text-xs text-muted-foreground">No certificates uploaded.</p>;

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {items.map((cert) => {
        const ext = (cert.fileExtension || "").toLowerCase();
        const isImage = [".png", ".jpg", ".jpeg"].includes(ext);
        const rawUrl = `/api/pipeline-inspections/${reportId}/certificates/${cert.id}/raw`;
        return (
          <div key={cert.id} className="border border-zinc-300 rounded overflow-hidden relative">
            <div className="bg-zinc-50 flex items-center justify-center" style={{ minHeight: "80px" }}>
              {isImage ? (
                <AuthImage src={rawUrl} alt={cert.title} className="w-full h-auto max-h-[100px] object-contain" />
              ) : (
                <div className="flex flex-col items-center text-muted-foreground p-2">
                  <FileText className="h-8 w-8" />
                  <span className="text-xs mt-1">PDF</span>
                </div>
              )}
            </div>
            <div className="p-2">
              {/* Manual caption — shown above the certificate in the report
                  preview and the downloaded PDF. Left blank, it stays blank
                  (the filename is never used as a caption). */}
              <Input
                type="text"
                className="text-xs h-7"
                value={cert.caption ?? ""}
                onChange={(e) => updateCertCaption(cert.id, e.target.value)}
                onBlur={() => cert.id && saveCertCaption(cert.id, cert.caption ?? "")}
                placeholder="Caption (e.g. Calibration certificate)"
              />
              <div className="flex items-center justify-between mt-1">
                <span className="text-[10px] text-muted-foreground truncate" title={cert.fileName}>{cert.fileName}</span>
                <span className="text-[8px] uppercase text-muted-foreground ml-1">{ext.replace(".", "")}</span>
                <span className="text-[8px] text-muted-foreground">{Math.round(cert.fileSize / 1024)}KB</span>
              </div>
            </div>
            <button
              onClick={async () => {
                try {
                  await apiFetch(`/api/pipeline-inspections/${reportId}/certificates/${cert.id}`, { method: "DELETE" });
                  setItems((arr) => arr.filter((c) => c.id !== cert.id));
                  toast.success("Certificate removed");
                } catch { toast.error("Remove failed"); }
              }}
              className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 hover:bg-red-700 z-10"
              title="Remove certificate"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
