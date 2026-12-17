"use client";

import { useEffect, useState, useCallback, Fragment, useRef } from "react";
import {
  Download,
  Loader2,
  Pencil,
  ShieldAlert,
  AlertTriangle,
  Send,
  CheckCircle2,
  RotateCcw,
  GitBranch,
  FileText,
  X,
} from "lucide-react";
import { DownloadPdfButton } from "@/components/ui/download-pdf-button";
import { ReportDetailHeader } from "@/components/ui/report-detail-header";
// Shared front-page design source — the SAME module the downloaded PDF uses
// (requirement: preview and PDF must be identical, one layout implementation).
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  FRONT_LOGO_BOX_PORTRAIT,
  reportTitleFor,
  equipmentHeadingFor,
  buildFrontPageInfoRows,
  type FrontPageInfoReport,
} from "@/lib/report-frontpage";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { displayWeldType, formatWithUnit } from "@/lib/dpt-units";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { RichTextDisplay } from "@/components/rich-text";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { AuthImage } from "@/components/auth-image";
import { PdfPagePreview, getReportPdfBlob } from "@/components/views/pdf-page-preview";
import { vutmMinOfSpots, vutmRowsFromReport, vutmWallLossPct, vutmWallLossDisplay, type VutmClockRow } from "@/lib/vutm-rows";
import { resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  parseThicknessTablesConfig,
  thicknessSectionHeading,
  thicknessTableHeading,
  DEFAULT_TABLE_ID,
  type ThicknessTableConfig,
} from "@/lib/thickness-tables";
import { fmtMeasurement } from "@/lib/measurement-utils";
import { toast } from "sonner";

interface FullReport {
  id: string;
  reportNumber: string;
  reportType:
    | "PIPELINE_THICKNESS"
    | "PIPELINE_VISUAL"
    | "PIPELINE_CONDITION"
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
    | "TANK_UTM";
  // Equipment type ("PIPING" | "VESSEL" | "TANK") from the report-creation
  // flow.
  // vesselOrientation is set ONLY for VESSEL_UTM reports (the orientation
  // decides the readings-table structure); null for legacy rows.
  equipmentType?: string | null;
  vesselOrientation?: string | null;
  clientId: string;
  plantId: string;
  inspectionArea: string | null;
  pipelineDescription: string | null;
  pipelineIdentificationNumber: string | null;
  isometricDrawingNumber: string | null;
  materialOfConstruction: string | null;
  applicableStandard: string | null;
  standardEdition: string | null;
  // ─── PIPELINE CONDITION fields ───
  pipelineAgeYears?: number | null;
  serviceFluid?: string | null;
  operatingCondition?: string | null;
  overallConditionRating?: string | null;
  corrosionCondition?: string | null;
  damageAssessment?: string | null;
  previousInspectionRef?: string | null;
  currentInspectionFindings?: string | null;
  riskPriorityLevel?: string | null;
  recommendations?: string | null;
  nextInspectionRecommendation?: string | null;
  // ─── NEW REPORT SECTIONS + SIGN-OFF FIELDS ───
  fromDate?: string | null;
  toDate?: string | null;
  primaryPhotoPath?: string | null;
  siteObservationSummary?: string | null;
  results?: string | null;
  conclusion?: string | null;
  inspectorDesignation?: string | null;
  secondReviewedByName?: string | null;
  secondReviewedByDesignation?: string | null;
  secondReviewedAt?: string | null;
  approvedByDesignation?: string | null;
  approvedByName?: string | null;
  // ─── DPT / DPPT FIELDS ───
  dptDateOfExamination?: string | null;
  dptSolventCleaner?: string | null;
  dptPenetrant?: string | null;
  dptDeveloper?: string | null;
  // Piping DPT consumables — split Type / Make + Product / Description
  dptSolventMake?: string | null;
  dptSolventProduct?: string | null;
  dptPenetrantMake?: string | null;
  dptPenetrantProduct?: string | null;
  dptDeveloperMake?: string | null;
  dptDeveloperProduct?: string | null;
  dptCustomColumns?: string | null;
  // ─── MPT (MAGNETIC PARTICLE TESTING) FIELDS ───
  mptDateOfExamination?: string | null;
  mptTestingStandard?: string | null;
  mptAcceptanceCriteria?: string | null;
  mptSurfacePreparation?: string | null;
  mptSurfaceTemperature?: string | null;
  mptInstrumentSerialNo?: string | null;
  mptCalibrationDate?: string | null;
  mptMethod?: string | null;
  mptTypeOfCurrent?: string | null;
  mptAcYokeLiftingCapacity?: string | null;
  mptContrastMedium?: string | null;
  mptMethodOfPreCleaning?: string | null;
  mptMethodOfApplyingWhiteContrast?: string | null;
  mptAcYokePoleSpacing?: string | null;
  mptMagneticMedium?: string | null;
  mptMethodOfApplyingMagneticMedium?: string | null;
  mptDevelopmentTime?: string | null;
  mptInterpretationTime?: string | null;
  mptLightingEquipment?: string | null;
  mptPostCleaning?: string | null;
  mptWhiteContrast?: string | null;
  mptWetParticleIronInk?: string | null;
  mptCustomColumns?: string | null;
  // ─── WELD SCAN FIELDS (JSON row tables + scanning details) ───
  wsScanningCalibrationBlock?: string | null;
  wsScanningReferenceLevel?: string | null;
  wsScanningExtentOfExamination?: string | null;
  wsScanningSurfaceCondition?: string | null;
  wsScanningFlawSizingTechnique?: string | null;
  wsInstrumentRows?: string | null;
  wsProbeRows?: string | null;
  wsProbeTypeHidden?: boolean | null;
  wsTestResultRows?: string | null;
  // ─── DYE PENETRANT PROCEDURE FIELDS (16 typeable fields) ───
  dptTestingStandard?: string | null;
  dptAcceptanceCriteria?: string | null;
  dptSurfacePreparation?: string | null;
  dptSurfaceTemperature?: string | null;
  dptPenetrantType?: string | null;
  dptPenetrantProcess?: string | null;
  dptMethodOfPreCleaning?: string | null;
  dptDryingTimeAfterPreCleaning?: string | null;
  dptMethodOfApplyingPenetrant?: string | null;
  dptPenetratingTime?: string | null;
  dptMethodOfRemovingExcessPenetrant?: string | null;
  dptMethodOfApplyingDeveloper?: string | null;
  dptDevelopmentTime?: string | null;
  dptInterpretationTime?: string | null;
  dptLightingEquipment?: string | null;
  dptPostCleaning?: string | null;
  // ─── VESSEL DPT CONSUMABLE DETAILS ───
  vdptSolventMake?: string | null;
  vdptSolventProduct?: string | null;
  vdptSolventBatchNo?: string | null;
  vdptSolventExpiry?: string | null;
  vdptPenetrantMake?: string | null;
  vdptPenetrantProduct?: string | null;
  vdptPenetrantBatchNo?: string | null;
  vdptPenetrantExpiry?: string | null;
  vdptDeveloperMake?: string | null;
  vdptDeveloperProduct?: string | null;
  vdptDeveloperBatchNo?: string | null;
  vdptDeveloperExpiry?: string | null;
  // ─── VESSEL MPT CONSUMABLE DETAILS + TESTING DETAILS ROWS ───
  vmptWhiteContrastMake?: string | null;
  vmptWhiteContrastProduct?: string | null;
  vmptWhiteContrastLotNo?: string | null;
  vmptWhiteContrastExpiry?: string | null;
  vmptInkMake?: string | null;
  vmptInkProduct?: string | null;
  vmptInkLotNo?: string | null;
  vmptInkExpiry?: string | null;
  vmptRows?: string | null;
  // ─── VESSEL WELD SCAN FIELDS ───
  // Populated when reportType = VESSEL_WELD_SCAN. Completely separate
  // from the Piping Weld Scan ws* fields above.
  vwsDateOfExamination?: string | null;
  vwsTestingStandard?: string | null;
  vwsAcceptanceCriteria?: string | null;
  vwsUtProcedure?: string | null;
  vwsEquipmentMake?: string | null;
  vwsEquipmentModel?: string | null;
  vwsEquipmentSerialNo?: string | null;
  vwsCalibrationDueDate?: string | null;
  vwsCableLength?: string | null;
  vwsCableType?: string | null;
  vwsProbeDetails?: string | null;
  vwsCalibrationBlock?: string | null;
  vwsCalibrationBlockMoc?: string | null;
  vwsReferenceReflector?: string | null;
  vwsReferenceLevel?: string | null;
  vwsFlawSizingTechnique?: string | null;
  vwsSurfaceTemperature?: string | null;
  vwsTestingMethod?: string | null;
  vwsCouplant?: string | null;
  vwsSurfacePreparation?: string | null;
  vwsSurfaceFinish?: string | null;
  vwsExtentOfScanning?: string | null;
  vwsDetailRows?: string | null;
  // ─── VESSEL UT THICKNESS MEASUREMENT FIELDS (VESSEL_UTM) ───
  // Completely separate from the Piping Thickness Measurement
  // (PIPELINE_THICKNESS) and from the Vessel Weld Scan vws* fields.
  vutmDateOfExamination?: string | null;
  vutmTestingStandard?: string | null;
  vutmAcceptanceCriteria?: string | null;
  vutmUtProcedure?: string | null;
  vutmEquipmentMake?: string | null;
  vutmEquipmentModel?: string | null;
  vutmEquipmentSerialNo?: string | null;
  vutmCalibrationDueDate?: string | null;
  vutmCableLengthAndType?: string | null;
  vutmLwProbeRows?: string | null;
  vutmTypeOfCrystal?: string | null;
  vutmCalibrationBlock?: string | null;
  vutmSurfaceTemperature?: string | null;
  vutmMethod?: string | null;
  vutmCouplant?: string | null;
  vutmSurfacePreparation?: string | null;
  vutmSurfaceFinish?: string | null;
  // Wall Loss (%) column inclusion for the readings table + PDF
  // (null / undefined = include — default for pre-toggle reports).
  vutmWallLossInReport?: boolean | null;
  vutmShellRows?: string | null;
  vutmDishRows?: string | null;
  vutmNozzleRows?: string | null;
  // ─── TANK (STORAGE TANK) FIELDS ───
  // Populated when reportType = TANK_DPT / TANK_MPT / TANK_WELD_SCAN /
  // TANK_UTM. Completely separate from the Vessel vws*/vutm* and Piping
  // dpt*/mpt*/ws* fields — tank reports never read or write Vessel/
  // Piping columns.
  tdptDateOfExamination?: string | null;
  tdptTestingStandard?: string | null;
  tdptAcceptanceCriteria?: string | null;
  tdptSurfacePreparation?: string | null;
  tdptSurfaceTemperature?: string | null;
  tdptPenetrantType?: string | null;
  tdptPenetrantProcess?: string | null;
  tdptMethodOfPreCleaning?: string | null;
  tdptDryingTimeAfterPreCleaning?: string | null;
  tdptMethodOfApplyingPenetrant?: string | null;
  tdptPenetratingTime?: string | null;
  tdptMethodOfRemovingExcessPenetrant?: string | null;
  tdptMethodOfApplyingDeveloper?: string | null;
  tdptDevelopmentTime?: string | null;
  tdptInterpretationTime?: string | null;
  tdptLightingEquipment?: string | null;
  tdptPostCleaning?: string | null;
  tdptSolventMake?: string | null;
  tdptSolventProduct?: string | null;
  tdptSolventBatchNo?: string | null;
  tdptSolventExpiry?: string | null;
  tdptPenetrantMake?: string | null;
  tdptPenetrantProduct?: string | null;
  tdptPenetrantBatchNo?: string | null;
  tdptPenetrantExpiry?: string | null;
  tdptDeveloperMake?: string | null;
  tdptDeveloperProduct?: string | null;
  tdptDeveloperBatchNo?: string | null;
  tdptDeveloperExpiry?: string | null;
  tdptObservationRows?: string | null;
  tmptDateOfExamination?: string | null;
  tmptTestingStandard?: string | null;
  tmptAcceptanceCriteria?: string | null;
  tmptSurfacePreparation?: string | null;
  tmptSurfaceTemperature?: string | null;
  tmptInstrumentSerialNo?: string | null;
  tmptMethod?: string | null;
  tmptTypeOfCurrent?: string | null;
  tmptAcYokeLiftingCapacity?: string | null;
  tmptContrastMedium?: string | null;
  tmptMethodOfPreCleaning?: string | null;
  tmptMethodOfApplyingWhiteContrast?: string | null;
  tmptAcYokePoleSpacing?: string | null;
  tmptMagneticMedium?: string | null;
  tmptMethodOfApplyingMagneticMedium?: string | null;
  tmptDevelopmentTime?: string | null;
  tmptInterpretationTime?: string | null;
  tmptLightingEquipment?: string | null;
  tmptPostCleaning?: string | null;
  tmptWhiteContrastMake?: string | null;
  tmptWhiteContrastProduct?: string | null;
  tmptWhiteContrastLotNo?: string | null;
  tmptWhiteContrastExpiry?: string | null;
  tmptInkMake?: string | null;
  tmptInkProduct?: string | null;
  tmptInkLotNo?: string | null;
  tmptInkExpiry?: string | null;
  tmptRows?: string | null;
  twsDateOfExamination?: string | null;
  twsTestingStandard?: string | null;
  twsAcceptanceCriteria?: string | null;
  twsUtProcedure?: string | null;
  twsEquipmentMake?: string | null;
  twsEquipmentModel?: string | null;
  twsEquipmentSerialNo?: string | null;
  twsCalibrationDueDate?: string | null;
  twsCableLength?: string | null;
  twsCableType?: string | null;
  twsProbeDetails?: string | null;
  twsCalibrationBlock?: string | null;
  twsCalibrationBlockMoc?: string | null;
  twsReferenceReflector?: string | null;
  twsReferenceLevel?: string | null;
  twsFlawSizingTechnique?: string | null;
  twsSurfaceTemperature?: string | null;
  twsTestingMethod?: string | null;
  twsCouplant?: string | null;
  twsSurfacePreparation?: string | null;
  twsSurfaceFinish?: string | null;
  twsExtentOfScanning?: string | null;
  twsDetailRows?: string | null;
  tutmDateOfExamination?: string | null;
  tutmTestingStandard?: string | null;
  tutmAcceptanceCriteria?: string | null;
  tutmUtProcedure?: string | null;
  tutmEquipmentMake?: string | null;
  tutmEquipmentModel?: string | null;
  tutmEquipmentSerialNo?: string | null;
  tutmCalibrationDueDate?: string | null;
  tutmCableLengthAndType?: string | null;
  tutmLwProbeRows?: string | null;
  tutmTypeOfCrystal?: string | null;
  tutmCalibrationBlock?: string | null;
  tutmSurfaceTemperature?: string | null;
  tutmMethod?: string | null;
  tutmCouplant?: string | null;
  tutmSurfacePreparation?: string | null;
  tutmSurfaceFinish?: string | null;
  tutmPlateRows?: string | null;
  // ─── UT (ULTRASONIC TEST) FIELDS ───
  utSubContract?: string | null;
  utProject?: string | null;
  utJobLocation?: string | null;
  utJobDescription?: string | null;
  utMaterial?: string | null;
  utCouplant?: string | null;
  utReferenceDocuments?: string | null;
  utProcedureNo?: string | null;
  utAcceptanceStandard?: string | null;
  utUfdDetails?: string | null;
  utCalibrationBlock?: string | null;
  utExtentOfExamination?: string | null;
  utSurfaceCondition?: string | null;
  utReferenceLevel?: string | null;
  utFlawSizingTechnique?: string | null;
  utInspectionNote?: string | null;
  utEquipmentRows?: string | null;
  utProbeRows?: string | null;
  utTestResultRows?: string | null;
  utCustomColumns?: string | null;
  // ─── Certificates ───
  certificates?: Array<{
    id: string; category: string; title: string; caption?: string | null; fileName: string;
    fileExtension: string; fileSize: number; mimeType: string; sortOrder: number;
  }>;
  inspectionDate: string;
  status: string;
  revisionNumber: number;
  inspectorId: string;
  inspectorName: string;
  findingsSummary: string | null;
  comments: string | null;
  inspectionDescription?: string | null;
  photos: string | null;
  // JSON array of {id,label,sortOrder} describing every Thickness
  // Pipeline table configured on this report. Null/missing → single
  // default table (legacy behaviour).
  thicknessTablesConfig?: string | null;
  // JSON array of {id,name,unit} — user-defined extra columns for the
  // Thickness measurement table.
  customColumns?: string | null;
  overrideReason: string | null;
  overrideAppliedAt: string | null;
  approvedById: string | null;
  approvedAt: string | null;
  approvalNotes: string | null;
  returnedById: string | null;
  returnedAt: string | null;
  reviewComments: string | null;
  currentApprovedRevisionId: string | null;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
  client: { id: string; name: string; logoPath?: string | null };
  plant: { id: string; name: string; location: string | null; address: string | null };
  inspector: { id: string; name: string; email: string };
  approver: { id: string; name: string; email: string } | null;
  returnedBy: { id: string; name: string; email: string } | null;
  // ─── Photos + Drawings (returned by the API but were missing from the
  // interface, causing images to never render during report review) ───
  reportPhotos?: Array<{
    id: string;
    fileName: string;
    filePath: string;
    fileSize: number;
    mimeType: string;
    // "PRIMARY" = the dedicated primary inspection photo (rendered once
    // above); "INSPECTION" = regular gallery photo.
    category: string;
    caption: string | null;
    sortOrder: number;
    uploadedByName: string | null;
    createdAt: string;
  }>;
  drawingLinks?: Array<{
    id: string;
    drawingId: string;
    drawingRevisionId: string | null;
    createdAt: string;
    drawing: {
      id: string;
      title: string;
      drawingNumber: string;
      drawingType: string;
      activeRevisionId?: string | null;
      client?: { id: string; name: string } | null;
      plant?: { id: string; name: string } | null;
      revisions: Array<{
        id: string;
        revisionNumber: string;
        fileName: string;
        filePath: string;
        fileExtension: string;
        mimeType: string;
        fileSize: number;
        isActive: boolean;
      }>;
    };
  }>;
  measurements: Array<{
    id: string;
    pointNo: string;
    sortOrder: number;
    /** Multi-table partition key. Defaults to "default" for rows
     *  created before this feature was added. */
    tableGroup?: string;
    pipeSizeInch: string;
    pipeSchedule: string;
    nominalThicknessMm: number | null;
    componentTypeCode: string;
    componentType?: { code: string; label: string } | null;
    northMm: number | null; northStatus: string;
    eastMm: number | null; eastStatus: string;
    southMm: number | null; southStatus: string;
    westMm: number | null; westStatus: string;
    observedMinimumMm: number | null;
    findingsComments: string | null;
    // JSON object {colId: value} for user-defined extra columns
    customColumnValues?: string | null;
    standard?: {
      standard: string; edition: string; nominalSizeInch: string;
      schedule: string; wallThicknessMm: number; isVerified: boolean;
    } | null;
  }>;
  visualObservations?: Array<{
    id: string;
    pointNo: string;
    sortOrder: number;
    location: string | null;
    pipelineCondition: string | null;
    externalSurfaceCondition: string | null;
    coatingPaintCondition: string | null;
    corrosionObserved: string | null;
    leakageObserved: string | null;
    damageOrDeformation: string | null;
    supportsHangersCondition: string | null;
    weldJointCondition: string | null;
    insulationCondition: string | null;
    findings: string | null;
    recommendations: string | null;
    inspectorComments: string | null;
  }>;
  // DPT observations — only populated for PIPELINE_DPT reports.
  dptObservations?: Array<{
    id: string;
    serialNo: number;
    sortOrder: number;
    description: string | null;
    weldType: string | null;
    customWeldType: string | null;
    weldDimension: string | null;
    indicationType: string | null;
    indicationSize: string | null;
    result: string;
    remarks: string | null;
    observationResult: string | null;
    customColumnValues: string | null;
  }>;
  revisions: Array<{
    id: string;
    revisionNumber: number;
    revisionDate: string;
    status: string;
    revisedByName: string | null;
    changeDescription: string | null;
    reviewComments: string | null;
    approvedByName: string | null;
    approvedAt: string | null;
    revisedBy?: { id: string; name: string } | null;
    approvedBy?: { id: string; name: string } | null;
  }>;
}

const REVISION_STATUS_COLOR: Record<string, string> = {
  Draft: "border-zinc-400 text-zinc-600",
  "Submitted for Review": "border-blue-500 text-blue-700",
  "Returned for Revision": "border-red-500 text-red-700",
  Approved: "border-emerald-500 text-emerald-700",
  "Changes Pending Review": "border-amber-500 text-amber-700",
  Superseded: "border-zinc-400 text-zinc-500",
};

// (The former REPORT_TYPE_LABEL map was removed — the front-page report
// title now comes from the shared source @/lib/report-frontpage, used by
// both this preview and the downloaded PDF, so the two can never drift.)

export function PipelineReportDetailView() {
  const {
    user,
    selectedPipelineReportId,
    setView,
    openEditPipelineReport,
    refresh,
    refreshKey,
  } = useAppStore();
  const [report, setReport] = useState<FullReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  // Downloaded-PDF caching moved to the shared module cache in
  // pdf-page-preview.tsx (getReportPdfBlob) so the Review preview and the
  // Download PDF button share one fetch / one generation per content
  // signature, with automatic invalidation on any content change.
  const [revPdfBusy, setRevPdfBusy] = useState<string | null>(null);
  // Dialog state for workflow actions (submit / approve / return / revise)
  const [dialogMode, setDialogMode] = useState<null | "submit" | "approve" | "return" | "revise">(null);
  const [dialogText, setDialogText] = useState("");

  const load = useCallback(() => {
    if (!selectedPipelineReportId) return;
    setLoading(true);
    apiFetch<FullReport>(`/api/pipeline-inspections/${selectedPipelineReportId}`)
      .then((r) => setReport(r))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [selectedPipelineReportId]);

  useEffect(() => { load(); }, [load, refreshKey]);

  // Role-based permissions (derived from session user + current report state)
  const isAdmin = user?.dashboardRole === "ADMIN";
  const isOwner = !!(user && report && report.inspectorId === user.id);
  const status = report?.status;
  // Employee can edit header/measurements only on their own Draft / Returned reports
  const canEditDraft =
    !!user && !!report && (
      isAdmin ||
      (isOwner && (status === "Draft" || status === "Returned for Revision"))
    );
  // Employee can submit (only their own Draft / Returned reports)
  const canSubmit =
    !!user && !!report && !isAdmin && isOwner &&
    (status === "Draft" || status === "Returned for Revision");
  // Employee can revise their own Approved report (creates new revision)
  const canRevise =
    !!user && !!report && !isAdmin && isOwner && status === "Approved";
  // Admin can approve or return when status is Submitted for Review or Changes Pending Review
  const canApproveOrReturn =
    !!user && !!report && isAdmin &&
    (status === "Submitted for Review" || status === "Changes Pending Review");

  function openDialog(mode: "submit" | "approve" | "return" | "revise") {
    setDialogMode(mode);
    setDialogText("");
  }

  async function executeWorkflow() {
    if (!report || !dialogMode) return;
    setActing(true);
    try {
      const body = dialogText.trim()
        ? (dialogMode === "submit"
            ? { submissionNotes: dialogText }
            : dialogMode === "approve"
              ? { approvalNotes: dialogText }
              : dialogMode === "return"
                ? { reviewComments: dialogText }
                : { changeDescription: dialogText })
        : {};
      const endpoint =
        dialogMode === "submit" ? "submit" :
        dialogMode === "approve" ? "approve" :
        dialogMode === "return" ? "return" :
        "revise";
      await apiFetch(`/api/pipeline-inspections/${report.id}/${endpoint}`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      const labels: Record<string, string> = {
        submit: "Submitted for review",
        approve: "Approved",
        return: "Returned for revision",
        revise: "Revision started",
      };
      toast.success(labels[dialogMode]);
      setDialogMode(null);
      setDialogText("");
      refresh();
      load();
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Action failed");
    } finally {
      setActing(false);
    }
  }

  // Trigger the browser download of an already-fetched PDF blob.
  function savePdfBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function downloadPdf() {
    if (!report || pdfBusy) return;
    setPdfBusy(true);
    try {
      const filename = `Inspection_Report_${report.reportNumber.replace(/[^a-zA-Z0-9-]/g, "_")}.pdf`;
      // Shared cache with the Review preview (getReportPdfBlob): one fetch /
      // one server generation per content signature — downloading right
      // after reviewing (or vice versa) reuses the same bytes instead of
      // generating the PDF a second time. The signature covers report
      // updatedAt + photo/certificate identity, order and captions, so any
      // content change invalidates the cached blob automatically.
      const blob = await getReportPdfBlob(report);
      savePdfBlob(blob, filename);
      toast.success(`Downloaded ${filename}`);
    } catch (e) {
      const err = e as Error;
      toast.error(`PDF download failed: ${err.message}`);
    } finally {
      setPdfBusy(false);
    }
  }

  // Download Word — the editable .docx counterpart of the PDF above.
  // Same handler pattern as the Hardness module's Word download: authorized
  // fetch (cookie + bearer token), blob download, toast on error.
  const [wordBusy, setWordBusy] = useState(false);
  async function downloadWord() {
    if (!report || wordBusy) return;
    setWordBusy(true);
    try {
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(`/api/pipeline-inspections/${report.id}/word`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_")}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${a.download}`);
    } catch (e) {
      toast.error(`Word download failed: ${(e as Error).message}`);
    } finally {
      setWordBusy(false);
    }
  }

  // Historical revision PDFs are frozen at approval time (Approved /
  // Superseded revisions only — the API rejects other states).
  async function downloadRevisionPdf(revId: string, revNo: number) {
    if (!report || revPdfBusy) return;
    setRevPdfBusy(revId);
    try {
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(`/api/pipeline-inspections/${report.id}/revisions/${revId}/pdf`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? `Download failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Inspection_Report_${report.reportNumber.replace(/[^a-zA-Z0-9-]/g, "_")}_rev${revNo}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded revision ${revNo} PDF`);
    } catch (e) {
      toast.error(`PDF download failed: ${(e as Error).message}`);
    } finally {
      setRevPdfBusy(null);
    }
  }

  if (loading) {
    return (
      <div className="p-8 text-muted-foreground flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading report...
      </div>
    );
  }
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Failed to load</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }
  if (!report) return <p className="p-8 text-muted-foreground">No report selected.</p>;

  const allVerified = report.measurements.every(
    (m) => m.standard?.isVerified || m.standard === null,
  );

  const dialogTitle: Record<string, string> = {
    submit: "Submit Report for Review",
    approve: "Approve Report",
    return: "Return Report for Revision",
    revise: "Start New Revision",
  };
  const dialogDesc: Record<string, string> = {
    submit: "Submit this report to the administrator for approval. You won't be able to edit it until it's approved or returned.",
    approve: "Approve this report. The current state will be saved as an approved revision; previous approved revisions will be marked as Superseded but remain available.",
    return: "Return this report to the employee for correction. Mandatory review comments (at least 10 chars) will be visible to them.",
    revise: "Start a new revision of this approved report. The previously-approved version stays available; this new revision will need admin approval before becoming the current approved version.",
  };
  const dialogLabel: Record<string, string> = {
    submit: "Submission notes (optional)",
    approve: "Approval notes (optional)",
    return: "Review comments (REQUIRED, >= 10 chars)",
    revise: "What are you changing? (REQUIRED, >= 5 chars)",
  };
  const dialogActionLabel: Record<string, string> = {
    submit: "Submit for Review",
    approve: "Approve",
    return: "Return for Revision",
    revise: "Start Revision",
  };

  return (
    <div className="space-y-4">
      {/* Top bar */}
      {/* Shared report header — back link + actions row + type/status badges */}
      <ReportDetailHeader
        onBack={() => setView("pipeline-reports")}
        reportType={report.reportType}
        status={report.status}
        revisionNumber={report.revisionNumber}
        isDemo={report.isDemo}
      >
        <DownloadPdfButton onClick={() => void downloadPdf()} busy={pdfBusy} />
        {/* Download Word — the editable .docx counterpart of the PDF above;
            same outline styling and busy behaviour, PIPELINE only. */}
        <Button variant="outline" onClick={() => void downloadWord()} disabled={wordBusy}>
          {wordBusy ? <Loader2 className="animate-spin" /> : <FileText />}
          {wordBusy ? "Generating…" : "Download Word"}
        </Button>
        {canEditDraft && (
          <Button onClick={() => openEditPipelineReport(report.id)}>
            <Pencil className="mr-2 h-4 w-4" /> Edit
          </Button>
        )}
        {canSubmit && (
          <Button onClick={() => openDialog("submit")}>
            <Send className="mr-2 h-4 w-4" /> Submit for Review
          </Button>
        )}
        {canRevise && (
          <Button onClick={() => openDialog("revise")}>
            <GitBranch className="mr-2 h-4 w-4" /> Start New Revision
          </Button>
        )}
        {canApproveOrReturn && (
          <>
            <Button onClick={() => openDialog("approve")}>
              <CheckCircle2 className="mr-2 h-4 w-4" /> Approve
            </Button>
            <Button variant="outline" className="border-red-300 text-red-700" onClick={() => openDialog("return")}>
              <RotateCcw className="mr-2 h-4 w-4" /> Return for Revision
            </Button>
          </>
        )}
      </ReportDetailHeader>

      {status === "Returned for Revision" && report.reviewComments && (
        <Alert className="border-red-300 bg-red-50">
          <RotateCcw className="h-4 w-4 text-red-700" />
          <AlertTitle className="text-red-900">Admin returned this report for revision</AlertTitle>
          <AlertDescription className="text-red-900">
            <em>"{report.reviewComments}"</em>
            {report.returnedBy && (
              <div className="mt-1 text-xs">
                — {report.returnedBy.name}
                {report.returnedAt ? ` on ${new Date(report.returnedAt).toLocaleString()}` : ""}
              </div>
            )}
          </AlertDescription>
        </Alert>
      )}

      {/* Verification banner */}
      {!allVerified && (
        <Alert className="border-amber-300 bg-amber-50">
          <ShieldAlert className="h-4 w-4 text-amber-700" />
          <AlertTitle className="text-amber-900">Reference data not yet verified</AlertTitle>
          <AlertDescription className="text-amber-900">
            One or more nominal wall thickness values reference unverified ASME
            standard data. An administrator must verify them against the licensed
            ASME standard edition before this report can be used for production
            inspection decisions.
          </AlertDescription>
        </Alert>
      )}

      {/* ---------- PRINTABLE REPORT ---------- */}
      {/* The Review shows the ACTUAL downloaded PDF rendered page by page
          (pdf.js) inside A4 page frames — identical page breaks, headers,
          footers, margins, spacing, tables, images, colours and page breaks
          as the file the reviewer downloads. Scroll vertically through the
          pages one after another; click a page to enlarge it. The old
          continuous HTML mock preview was removed so the Review view and
          the downloaded PDF can never drift apart. */}
      <PdfPagePreview report={report} />

      {/* ---------- WORKFLOW DIALOG ---------- */}
      <Dialog open={dialogMode !== null} onOpenChange={(o) => { if (!o) setDialogMode(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dialogMode && dialogTitle[dialogMode]}</DialogTitle>
            <DialogDescription>{dialogMode && dialogDesc[dialogMode]}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>{dialogMode && dialogLabel[dialogMode]}</Label>
            <Textarea
              rows={4}
              value={dialogText}
              onChange={(e) => setDialogText(e.target.value)}
              placeholder={
                dialogMode === "return"
                  ? "Please describe what needs to be corrected..."
                  : dialogMode === "revise"
                    ? "Briefly describe what's being changed in this revision..."
                    : "Optional notes..."
              }
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogMode(null)}>Cancel</Button>
            <Button onClick={executeWorkflow} disabled={acting}>
              {acting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {dialogMode && dialogActionLabel[dialogMode]}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---------- REVISION HISTORY ---------- */}
      {report.revisions.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <GitBranch className="h-4 w-4" /> Revision History ({report.revisions.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="divide-y">
              {report.revisions.map((r) => (
                <div key={r.id} className={`py-3 text-xs ${r.id === report.currentApprovedRevisionId ? "bg-emerald-50/50 -mx-3 px-3 rounded" : ""}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="font-mono">Rev {r.revisionNumber}</Badge>
                    <Badge variant="outline" className={REVISION_STATUS_COLOR[r.status] ?? ""}>
                      {r.status}
                    </Badge>
                    {r.id === report.currentApprovedRevisionId && (
                      <Badge variant="outline" className="border-emerald-500 text-emerald-700">
                        Current Approved
                      </Badge>
                    )}
                    {(r.status === "Approved" || r.status === "Superseded") && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        disabled={revPdfBusy !== null}
                        onClick={() => void downloadRevisionPdf(r.id, r.revisionNumber)}
                        title={`Download the frozen PDF of revision ${r.revisionNumber}`}
                      >
                        {revPdfBusy === r.id
                          ? <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                          : <Download className="mr-1 h-3 w-3" />}
                        PDF
                      </Button>
                    )}
                    <span className="text-muted-foreground">
                      {new Date(r.revisionDate).toLocaleString()}
                    </span>
                    {r.revisedByName && (
                      <span className="text-muted-foreground">· by {r.revisedByName}</span>
                    )}
                  </div>
                  {r.changeDescription && (
                    <p className="mt-1">{r.changeDescription}</p>
                  )}
                  {r.reviewComments && (
                    <p className="mt-1 text-red-700 italic">Admin comments: "{r.reviewComments}"</p>
                  )}
                  {r.approvedByName && (
                    <p className="mt-1 text-emerald-700 text-[11px]">
                      Approved by {r.approvedByName}
                      {r.approvedAt ? ` on ${new Date(r.approvedAt).toLocaleString()}` : ""}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="bg-muted/30">
        <CardContent className="flex items-start gap-3 p-4">
          <AlertTriangle className="h-5 w-5 shrink-0 text-muted-foreground" />
          <div className="text-xs text-muted-foreground">
            <strong className="text-foreground">Workflow summary:</strong>{" "}
            Status <code className="rounded bg-muted px-1">{report.status}</code> ·{" "}
            {status === "Draft" && "Employee is editing. Can submit for review when ready."}
            {status === "Submitted for Review" && "Awaiting admin approval. Employee can't edit until admin acts."}
            {status === "Returned for Revision" && "Admin returned with comments. Employee should fix and resubmit."}
            {status === "Approved" && "Report is approved. Employee can start a new revision; admin can still edit directly."}
            {status === "Changes Pending Review" && "Employee is editing a new revision of an approved report. Will need admin approval."}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
