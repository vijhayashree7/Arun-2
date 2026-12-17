// GET  /api/pipeline-inspections - list with filters/pagination
// POST /api/pipeline-inspections - create new pipeline inspection report
//
// Role-based filtering:
//   - ADMIN sees ALL reports
//   - EMPLOYEE (or legacy INSPECTOR/APPROVER) sees ONLY their own reports
//
// Query params:
//   q          - search across reportNumber, pipelineDescription, pipelineIdentificationNumber, isometricDrawingNumber
//   clientId   - filter by client
//   plantId    - filter by plant
//   status     - filter by status (Draft, Submitted for Review, Returned for Revision, Approved, Changes Pending Review)
//   mine       - "true" forces filtering to current user's reports even for admins
//   page       - default 1
//   pageSize   - default 10

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";

// No. of Joints in the MPT / Tank-DPT detail rows is numeric-only: any row
// value that is not a plain number is rejected to null so text can never be
// saved through the API (the form's numeric input is the first guard).
function sanitizeRowsJoints(raw: string): string {
  try {
    const rows = JSON.parse(raw) as Array<Record<string, unknown>>;
    if (!Array.isArray(rows)) return raw;
    return JSON.stringify(rows.map((r) => {
      if (r && typeof r === "object" && "noOfJoints" in r) {
        const s = String(r.noOfJoints ?? "").trim();
        if (/^[0-9]+(\.[0-9]+)?$/.test(s)) return { ...r, noOfJoints: s };
        // Legacy free-text: keep a leading number ("5mm" → "5"), drop words.
        const m = /^([0-9]+(\.[0-9]+)?)/.exec(s);
        return { ...r, noOfJoints: m ? m[1] : null };
      }
      return r;
    }));
  } catch {
    return raw;
  }
}
import { normalizeVutmRows } from "@/lib/vutm-rows";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "@/lib/reviewed-by";

export async function GET(req: NextRequest) {
  const session = await getSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const clientId = url.searchParams.get("clientId") ?? undefined;
  const plantId = url.searchParams.get("plantId") ?? undefined;
  const status = url.searchParams.get("status") ?? undefined;
  const reportType = url.searchParams.get("reportType") ?? undefined;
  const equipmentType = url.searchParams.get("equipmentType") ?? undefined;
  const mine = url.searchParams.get("mine") === "true";
  const page = Math.max(1, parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get("pageSize") ?? "10", 10) || 10));

  const where: Record<string, unknown> = {};

  // ROLE-BASED FILTERING: employees see only their own reports.
  // Admins see all reports unless they explicitly pass ?mine=true.
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin || mine) {
    where.inspectorId = session.id;
  }

  // Compound filters (q search, reportType, equipmentType) are collected in
  // an AND array so they COMBINE with each other and with the role/client/
  // plant/status clauses above instead of overwriting a top-level OR.
  const andClauses: Record<string, unknown>[] = [];

  if (q) {
    andClauses.push({
      OR: [
        { reportNumber: { contains: q } },
        { pipelineDescription: { contains: q } },
        { pipelineIdentificationNumber: { contains: q } },
        { isometricDrawingNumber: { contains: q } },
        { inspectionArea: { contains: q } },
      ],
    });
  }
  if (reportType) {
    andClauses.push({ reportType });
  }
  // Equipment-type is a derived grouping (the model has no equipmentType
  // column): map it to the reportType prefixes that belong to each family.
  if (equipmentType) {
    const prefixes: Record<string, string[]> = {
      PIPING: ["PIPELINE_"],
      VESSEL: ["VESSEL_"],
      TANK: ["TANK_"],
      RLE: ["RLE"],
    };
    const prefs = prefixes[equipmentType];
    if (prefs) {
      andClauses.push({ OR: prefs.map((p) => ({ reportType: { startsWith: p } })) });
    }
  }
  if (andClauses.length) where.AND = andClauses;

  if (clientId) where.clientId = clientId;
  if (plantId) where.plantId = plantId;
  if (status) where.status = status;

  const [items, total] = await Promise.all([
    db.pipelineInspection.findMany({
      where,
      // DATE-WISE SORTING (newest inspection first): inspectionDate is the
      // actual saved report/inspection date (DateTime @default(now()), never
      // null so missing-date rows never break the order). updatedAt then
      // createdAt break ties when two reports share the same inspection date
      // — the most recently touched one rises above the other. This order
      // applies to every report type (Piping / Vessel / Tank / DPT / MPT /
      // Weld Scan / RLA) and to the dashboard Companies section alike.
      orderBy: [{ inspectionDate: "desc" }, { updatedAt: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        client: { select: { id: true, name: true } },
        plant: { select: { id: true, name: true, location: true } },
        inspector: { select: { id: true, name: true } },
        approver: { select: { id: true, name: true } },
        returnedBy: { select: { id: true, name: true } },
        _count: {
          select: {
            measurements: true,
            revisions: true,
            visualObservations: true,
            dptObservations: true,
          },
        },
      },
    }),
    db.pipelineInspection.count({ where }),
  ]);

  return NextResponse.json({
    items, total, page, pageSize,
    totalPages: Math.ceil(total / pageSize),
  });
}

export async function POST(req: NextRequest) {
  const session = await getSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Both ADMIN and EMPLOYEE can create reports — admins can file reports
  // just like employees can. The session.inspectorId is set to the current
  // user so the ownership check works correctly downstream.
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const required = ["clientId", "plantId"];
  for (const k of required) {
    if (!body[k] || typeof body[k] !== "string") {
      return NextResponse.json({ error: `Field '${k}' is required` }, { status: 400 });
    }
  }

  // Manual report number only — the automatic numbering feature was
  // removed (2026-12-16). The user types the exact report number to use;
  // existing stored report numbers are never overwritten or renumbered.
  const reportNumber =
    typeof body.reportNumber === "string" ? body.reportNumber.trim() : "";
  if (!reportNumber) {
    return NextResponse.json(
      { error: "Report number is required — please enter a report number" },
      { status: 400 },
    );
  }
  const resolvedReportNumber = reportNumber;

  // Verify plant belongs to client
  const plant = await db.plant.findUnique({
    where: { id: body.plantId },
    include: { client: true },
  });
  if (!plant) return NextResponse.json({ error: "Plant not found" }, { status: 400 });
  if (plant.clientId !== body.clientId) {
    return NextResponse.json(
      { error: "Plant does not belong to the selected client" },
      { status: 400 },
    );
  }

  // Duplicate reportNumber within client
  const existing = await db.pipelineInspection.findUnique({
    where: { clientId_reportNumber: { clientId: body.clientId, reportNumber: resolvedReportNumber } },
  });
  if (existing) {
    return NextResponse.json(
      { error: `Report number '${resolvedReportNumber}' already exists for this client` },
      { status: 409 },
    );
  }

  // The create validates the entire payload against the Prisma schema. A
  // mismatch (e.g. a form field the generated client doesn't know because
  // the client wasn't regenerated after a schema change) is a client-input
  // problem: return 400 with the real validator message instead of a raw
  // 500, so the UI can surface a useful error. Unexpected errors rethrow.
  let created;
  try {
    created = await db.pipelineInspection.create({
    data: {
      reportNumber: resolvedReportNumber,
      // Accept reportType from the form. Default to PIPELINE_THICKNESS for
      // backward compat (so existing API callers that don't send it still
      // create thickness reports as before). Accept the four active piping
      // types (PIPELINE_THICKNESS, PIPELINE_DPT, PIPELINE_MPT,
      // PIPELINE_WELD_SCAN), the vessel types (VESSEL_DPT, VESSEL_MPT),
      // and the two legacy types (PIPELINE_VISUAL, PIPELINE_CONDITION) so
      // existing reports of those types can still be created if needed.
      // NOTE: PIPELINE_UT (UT / Ultrasonic Test Report) was intentionally
      // removed and is NOT accepted — do not re-add it.
      reportType: [
        "PIPELINE_THICKNESS",
        "PIPELINE_DPT",
        "PIPELINE_MPT",
        "PIPELINE_WELD_SCAN",
        "VESSEL_DPT",
        "VESSEL_MPT",
        "VESSEL_WELD_SCAN",
        "VESSEL_UTM",
        "VESSEL_COMBINED",
        "TANK_DPT",
        "TANK_MPT",
        "TANK_WELD_SCAN",
        "TANK_UTM",
        "PIPELINE_VISUAL",
        "PIPELINE_CONDITION",
        "RLE",
      ].includes(body.reportType)
        ? body.reportType
        : "PIPELINE_THICKNESS",
      // ─── EQUIPMENT TYPE + VESSEL ORIENTATION ───
      // equipmentType: PIPING | VESSEL | TANK | RLE (from the selector
      // flow). vesselOrientation: HORIZONTAL | VERTICAL — accepted ONLY
      // for the modules that carry a UT thickness section (VESSEL_UTM /
      // VESSEL_COMBINED / RLE). Every other report type stores null
      // (legacy rows keep their stored value).
      equipmentType:
        body.equipmentType === "PIPING" ||
        body.equipmentType === "VESSEL" ||
        body.equipmentType === "TANK" ||
        body.equipmentType === "RLE"
          ? body.equipmentType
          : null,
      vesselOrientation:
        (body.reportType === "VESSEL_UTM" || body.reportType === "VESSEL_COMBINED" || body.reportType === "RLE") &&
        (body.vesselOrientation === "HORIZONTAL" || body.vesselOrientation === "VERTICAL")
          ? body.vesselOrientation
          : null,
      clientId: body.clientId,
      plantId: body.plantId,
      inspectionArea: body.inspectionArea?.trim() || null,
      pipelineDescription: body.pipelineDescription?.trim() || null,
      pipelineIdentificationNumber: body.pipelineIdentificationNumber?.trim() || null,
      isometricDrawingNumber: body.isometricDrawingNumber?.trim() || null,
      materialOfConstruction: body.materialOfConstruction?.trim() || null,
      applicableStandard: body.applicableStandard || null,
      // The Examination Standard field was removed from the application:
      // new reports never write it (the DB column stays only for legacy
      // rows, which keep their stored value but display nothing).
      examinationStandard: null,
      // Guard: the literal select label "Custom" must never reach the
      // database or the PDF — a custom edition is always the typed text.
      standardEdition:
        !body.standardEdition || body.standardEdition.trim().toLowerCase() === "custom"
          ? null
          : body.standardEdition.trim() || null,
      inspectionDate: body.inspectionDate ? new Date(body.inspectionDate) : new Date(),
      fromDate: body.fromDate ? new Date(body.fromDate) : (body.inspectionDate ? new Date(body.inspectionDate) : new Date()),
      toDate: body.toDate ? new Date(body.toDate) : (body.inspectionDate ? new Date(body.inspectionDate) : new Date()),
      primaryPhotoPath: body.primaryPhotoPath ?? null,
      status: "Draft",
      inspectorId: session.id,
      findingsSummary: body.findingsSummary ?? null,
      comments: body.comments ?? null,
      inspectionDescription: body.inspectionDescription ?? null,
      customColumns: body.customColumns ?? "[]",
      photos: body.photos ?? null,
      // ─── MULTI-THICKNESS-TABLE CONFIG ───
      // The form always sends this on create (serialized list of
      // {id,label,sortOrder}). Without persisting it here, any extra
      // Thickness tables the user configured while creating the report
      // were silently dropped — the rows survived in their tableGroup,
      // but the table list itself was lost, so those tables (and their
      // rows) never appeared in the form or the Review page again.
      thicknessTablesConfig:
        typeof body.thicknessTablesConfig === "string"
          ? body.thicknessTablesConfig
          : null,
      // ─── PIPELINE CONDITION fields (only set when reportType = PIPELINE_CONDITION;
      // ignored for thickness/visual reports) ───
      pipelineAgeYears: typeof body.pipelineAgeYears === "number" ? body.pipelineAgeYears : null,
      serviceFluid: body.serviceFluid?.trim() || null,
      operatingCondition: body.operatingCondition?.trim() || null,
      overallConditionRating: body.overallConditionRating?.trim() || null,
      corrosionCondition: body.corrosionCondition?.trim() || null,
      damageAssessment: body.damageAssessment?.trim() || null,
      previousInspectionRef: body.previousInspectionRef?.trim() || null,
      currentInspectionFindings: body.currentInspectionFindings?.trim() || null,
      riskPriorityLevel: body.riskPriorityLevel?.trim() || null,
      recommendations: body.recommendations?.trim() || null,
      nextInspectionRecommendation: body.nextInspectionRecommendation?.trim() || null,
      // ─── NEW REPORT SECTIONS (all report types) ───
      siteObservationSummary: body.siteObservationSummary?.trim() || null,
      results: body.results?.trim() || null,
      conclusion: body.conclusion?.trim() || null,
      // ─── SIGN-OFF FIELDS ───
      inspectorName: body.inspectorName?.trim() || session.name,
      approvedByName: body.approvedByName?.trim() || null,
      inspectorDesignation: body.inspectorDesignation?.trim() || null,
      // Reviewed By name / designation are USER-TYPEABLE free text (client
      // correction) — honor the body values; the company default is the
      // client-side fallback for empty fields.
      secondReviewedByName: body.secondReviewedByName?.trim() || REVIEWED_BY_NAME,
      secondReviewedByDesignation: body.secondReviewedByDesignation?.trim() || REVIEWED_BY_DESIGNATION,
      approvedByDesignation: body.approvedByDesignation?.trim() || null,
      // ─── DPT / DPPT FIELDS ───
      dptDateOfExamination: body.dptDateOfExamination ? new Date(body.dptDateOfExamination) : null,
      // Piping DPT consumables — split Type / Make + Product / Description
      dptSolventMake: body.dptSolventMake?.trim() || null,
      dptSolventProduct: body.dptSolventProduct?.trim() || null,
      dptPenetrantMake: body.dptPenetrantMake?.trim() || null,
      dptPenetrantProduct: body.dptPenetrantProduct?.trim() || null,
      dptDeveloperMake: body.dptDeveloperMake?.trim() || null,
      dptDeveloperProduct: body.dptDeveloperProduct?.trim() || null,
      // Legacy combined strings stay in sync with the split consumable entry.
      dptSolventCleaner: body.dptSolventCleaner?.trim() || [body.dptSolventMake, body.dptSolventProduct].filter(Boolean).map(v => String(v).trim()).filter(Boolean).join(" / ") || null,
      dptPenetrant: body.dptPenetrant?.trim() || [body.dptPenetrantMake, body.dptPenetrantProduct].filter(Boolean).map(v => String(v).trim()).filter(Boolean).join(" / ") || null,
      dptDeveloper: body.dptDeveloper?.trim() || [body.dptDeveloperMake, body.dptDeveloperProduct].filter(Boolean).map(v => String(v).trim()).filter(Boolean).join(" / ") || null,
      dptCustomColumns: body.dptCustomColumns ?? "[]",
      // ─── DYE PENETRANT PROCEDURE FIELDS (16 typeable fields) ───
      dptTestingStandard: body.dptTestingStandard?.trim() || null,
      dptAcceptanceCriteria: body.dptAcceptanceCriteria?.trim() || null,
      dptSurfacePreparation: body.dptSurfacePreparation?.trim() || null,
      dptSurfaceTemperature: body.dptSurfaceTemperature?.trim() || null,
      dptPenetrantType: body.dptPenetrantType?.trim() || null,
      dptPenetrantProcess: body.dptPenetrantProcess?.trim() || null,
      dptMethodOfPreCleaning: body.dptMethodOfPreCleaning?.trim() || null,
      dptDryingTimeAfterPreCleaning: body.dptDryingTimeAfterPreCleaning?.trim() || null,
      dptMethodOfApplyingPenetrant: body.dptMethodOfApplyingPenetrant?.trim() || null,
      dptPenetratingTime: body.dptPenetratingTime?.trim() || null,
      dptMethodOfRemovingExcessPenetrant: body.dptMethodOfRemovingExcessPenetrant?.trim() || null,
      dptMethodOfApplyingDeveloper: body.dptMethodOfApplyingDeveloper?.trim() || null,
      dptDevelopmentTime: body.dptDevelopmentTime?.trim() || null,
      dptInterpretationTime: body.dptInterpretationTime?.trim() || null,
      dptLightingEquipment: body.dptLightingEquipment?.trim() || null,
      dptPostCleaning: body.dptPostCleaning?.trim() || null,
      // ─── MPT (MAGNETIC PARTICLE TESTING) FIELDS ───
      mptDateOfExamination: body.mptDateOfExamination ? new Date(body.mptDateOfExamination) : null,
      mptTestingStandard: body.mptTestingStandard?.trim() || null,
      mptAcceptanceCriteria: body.mptAcceptanceCriteria?.trim() || null,
      mptSurfacePreparation: body.mptSurfacePreparation?.trim() || null,
      mptSurfaceTemperature: body.mptSurfaceTemperature?.trim() || null,
      mptInstrumentSerialNo: body.mptInstrumentSerialNo?.trim() || null,
      mptTypeOfInstrument: body.mptTypeOfInstrument?.trim() || null,
      mptTypeOfMagnetization: body.mptTypeOfMagnetization?.trim() || null,
      mptCalibrationDate: body.mptCalibrationDate ? new Date(body.mptCalibrationDate) : null,
      mptMethod: body.mptMethod?.trim() || null,
      mptTypeOfCurrent: body.mptTypeOfCurrent?.trim() || null,
      mptAcYokeLiftingCapacity: body.mptAcYokeLiftingCapacity?.trim() || null,
      mptContrastMedium: body.mptContrastMedium?.trim() || null,
      mptMethodOfPreCleaning: body.mptMethodOfPreCleaning?.trim() || null,
      mptMethodOfApplyingWhiteContrast: body.mptMethodOfApplyingWhiteContrast?.trim() || null,
      mptAcYokePoleSpacing: body.mptAcYokePoleSpacing?.trim() || null,
      mptMagneticMedium: body.mptMagneticMedium?.trim() || null,
      mptMethodOfApplyingMagneticMedium: body.mptMethodOfApplyingMagneticMedium?.trim() || null,
      mptDevelopmentTime: body.mptDevelopmentTime?.trim() || null,
      mptInterpretationTime: body.mptInterpretationTime?.trim() || null,
      mptLightingEquipment: body.mptLightingEquipment?.trim() || null,
      mptPostCleaning: body.mptPostCleaning?.trim() || null,
      mptWhiteContrast: body.mptWhiteContrast?.trim() || null,
      mptWetParticleIronInk: body.mptWetParticleIronInk?.trim() || null,
      mptWhiteContrastMake: body.mptWhiteContrastMake?.trim() || null,
      mptWhiteContrastProduct: body.mptWhiteContrastProduct?.trim() || null,
      mptInkMake: body.mptInkMake?.trim() || null,
      mptInkProduct: body.mptInkProduct?.trim() || null,
      mptCustomColumns: body.mptCustomColumns ?? "[]",
      // ─── UT (ULTRASONIC TEST) FIELDS ───
      utSubContract: body.utSubContract?.trim() || null,
      utProject: body.utProject?.trim() || null,
      utJobLocation: body.utJobLocation?.trim() || null,
      utJobDescription: body.utJobDescription?.trim() || null,
      utMaterial: body.utMaterial?.trim() || null,
      utCouplant: body.utCouplant?.trim() || null,
      utReferenceDocuments: body.utReferenceDocuments?.trim() || null,
      utProcedureNo: body.utProcedureNo?.trim() || null,
      utAcceptanceStandard: body.utAcceptanceStandard?.trim() || null,
      utUfdDetails: body.utUfdDetails ?? null,
      utCalibrationBlock: body.utCalibrationBlock?.trim() || null,
      utExtentOfExamination: body.utExtentOfExamination?.trim() || null,
      utSurfaceCondition: body.utSurfaceCondition?.trim() || null,
      utReferenceLevel: body.utReferenceLevel?.trim() || null,
      utFlawSizingTechnique: body.utFlawSizingTechnique?.trim() || null,
      utInspectionNote: body.utInspectionNote ?? null,
      utEquipmentRows: body.utEquipmentRows ?? "[]",
      utProbeRows: body.utProbeRows ?? "[]",
      utTestResultRows: body.utTestResultRows ?? "[]",
      utCustomColumns: body.utCustomColumns ?? "[]",
      // ─── WELD SCAN FIELDS ───
      wsScanningCalibrationBlock: body.wsScanningCalibrationBlock?.trim() || null,
      wsScanningReferenceLevel: body.wsScanningReferenceLevel?.trim() || null,
      wsScanningExtentOfExamination: body.wsScanningExtentOfExamination?.trim() || null,
      wsScanningSurfaceCondition: body.wsScanningSurfaceCondition?.trim() || null,
      wsScanningFlawSizingTechnique: body.wsScanningFlawSizingTechnique?.trim() || null,
      wsInstrumentRows: body.wsInstrumentRows ?? "[]",
      wsProbeRows: body.wsProbeRows ?? "[]",
      wsTestResultRows: body.wsTestResultRows ?? "[]",
      wsScanningCalibrationBlockSpec: body.wsScanningCalibrationBlockSpec?.trim() || null,
      wsProbeTypeHidden: body.wsProbeTypeHidden === true,
      // ─── VESSEL DPT CONSUMABLE DETAILS (Make / Product / Batch / Expiry) ───
      vdptSolventMake: body.vdptSolventMake?.trim() || null,
      vdptSolventProduct: body.vdptSolventProduct?.trim() || null,
      vdptSolventBatchNo: body.vdptSolventBatchNo?.trim() || null,
      vdptSolventExpiry: body.vdptSolventExpiry?.trim() || null,
      vdptPenetrantMake: body.vdptPenetrantMake?.trim() || null,
      vdptPenetrantProduct: body.vdptPenetrantProduct?.trim() || null,
      vdptPenetrantBatchNo: body.vdptPenetrantBatchNo?.trim() || null,
      vdptPenetrantExpiry: body.vdptPenetrantExpiry?.trim() || null,
      vdptDeveloperMake: body.vdptDeveloperMake?.trim() || null,
      vdptDeveloperProduct: body.vdptDeveloperProduct?.trim() || null,
      vdptDeveloperBatchNo: body.vdptDeveloperBatchNo?.trim() || null,
      vdptDeveloperExpiry: body.vdptDeveloperExpiry?.trim() || null,
      // ─── VESSEL MPT CONSUMABLE DETAILS + TESTING DETAILS ROWS ───
      vmptWhiteContrastMake: body.vmptWhiteContrastMake?.trim() || null,
      vmptWhiteContrastProduct: body.vmptWhiteContrastProduct?.trim() || null,
      vmptWhiteContrastLotNo: body.vmptWhiteContrastLotNo?.trim() || null,
      vmptWhiteContrastExpiry: body.vmptWhiteContrastExpiry?.trim() || null,
      vmptInkMake: body.vmptInkMake?.trim() || null,
      vmptInkProduct: body.vmptInkProduct?.trim() || null,
      vmptInkLotNo: body.vmptInkLotNo?.trim() || null,
      vmptInkExpiry: body.vmptInkExpiry?.trim() || null,
      vmptTypeOfInstrument: body.vmptTypeOfInstrument?.trim() || null,
      vmptTypeOfMagnetization: body.vmptTypeOfMagnetization?.trim() || null,
      vmptRows: typeof body.vmptRows === "string" ? sanitizeRowsJoints(body.vmptRows) : null,
      // ─── VESSEL WELD SCAN FIELDS (reportType = VESSEL_WELD_SCAN) ───
      // Completely separate from the Piping Weld Scan ws* fields above —
      // the piping Weld Scan keeps its original storage and layout.
      vwsDateOfExamination: body.vwsDateOfExamination ? new Date(body.vwsDateOfExamination) : null,
      vwsTestingStandard: body.vwsTestingStandard?.trim() || null,
      vwsAcceptanceCriteria: body.vwsAcceptanceCriteria?.trim() || null,
      vwsUtProcedure: body.vwsUtProcedure?.trim() || null,
      vwsEquipmentMake: body.vwsEquipmentMake?.trim() || null,
      vwsEquipmentModel: body.vwsEquipmentModel?.trim() || null,
      vwsEquipmentSerialNo: body.vwsEquipmentSerialNo?.trim() || null,
      vwsCalibrationDueDate: body.vwsCalibrationDueDate ? new Date(body.vwsCalibrationDueDate) : null,
      vwsCableLength: body.vwsCableLength?.trim() || null,
      vwsCableType: body.vwsCableType?.trim() || null,
      vwsProbeDetails: typeof body.vwsProbeDetails === "string" ? body.vwsProbeDetails : null,
      vwsCalibrationBlock: body.vwsCalibrationBlock?.trim() || null,
      vwsCalibrationBlockMoc: body.vwsCalibrationBlockMoc?.trim() || null,
      vwsCalibrationBlockSpec: body.vwsCalibrationBlockSpec?.trim() || null,
      vwsReferenceReflector: body.vwsReferenceReflector?.trim() || null,
      vwsReferenceLevel: body.vwsReferenceLevel?.trim() || null,
      vwsFlawSizingTechnique: body.vwsFlawSizingTechnique?.trim() || null,
      vwsSurfaceTemperature: body.vwsSurfaceTemperature?.trim() || null,
      vwsTestingMethod: body.vwsTestingMethod?.trim() || null,
      vwsCouplant: body.vwsCouplant?.trim() || null,
      vwsSurfacePreparation: body.vwsSurfacePreparation?.trim() || null,
      vwsSurfaceFinish: body.vwsSurfaceFinish?.trim() || null,
      vwsExtentOfScanning: body.vwsExtentOfScanning?.trim() || null,
      vwsDetailRows: typeof body.vwsDetailRows === "string" ? body.vwsDetailRows : null,
      // ─── VESSEL UT THICKNESS MEASUREMENT FIELDS (reportType = VESSEL_UTM) ───
      // Completely separate from the Piping Thickness Measurement
      // (PIPELINE_THICKNESS / ThicknessMeasurement table) and from the
      // Vessel Weld Scan vws* fields above. Minimum Measured Thickness is
      // recomputed server-side from the spot readings, never trusted from
      // the payload.
      vutmDateOfExamination: body.vutmDateOfExamination ? new Date(body.vutmDateOfExamination) : null,
      vutmTestingStandard: body.vutmTestingStandard?.trim() || null,
      vutmAcceptanceCriteria: body.vutmAcceptanceCriteria?.trim() || null,
      vutmUtProcedure: body.vutmUtProcedure?.trim() || null,
      vutmEquipmentMake: body.vutmEquipmentMake?.trim() || null,
      vutmEquipmentModel: body.vutmEquipmentModel?.trim() || null,
      vutmEquipmentSerialNo: body.vutmEquipmentSerialNo?.trim() || null,
      vutmCalibrationDueDate: body.vutmCalibrationDueDate ? new Date(body.vutmCalibrationDueDate) : null,
      vutmCableLengthAndType: body.vutmCableLengthAndType?.trim() || null,
      rleCableType: body.rleCableType?.trim() || null,
      rleCableLength: body.rleCableLength?.trim() || null,
      vutmLwProbeRows: typeof body.vutmLwProbeRows === "string" ? body.vutmLwProbeRows : null,
      vutmTypeOfCrystal: body.vutmTypeOfCrystal?.trim() || null,
      vutmCalibrationBlock: body.vutmCalibrationBlock?.trim() || null,
      vutmSurfaceTemperature: body.vutmSurfaceTemperature?.trim() || null,
      vutmMethod: body.vutmMethod?.trim() || null,
      vutmCouplant: body.vutmCouplant?.trim() || null,
      vutmSurfacePreparation: body.vutmSurfacePreparation?.trim() || null,
      vutmSurfaceFinish: body.vutmSurfaceFinish?.trim() || null,
      // Wall Loss (%) column inclusion for the report / PDF — boolean,
      // defaults to included (true) when not sent.
      vutmWallLossInReport:
        typeof body.vutmWallLossInReport === "boolean" ? body.vutmWallLossInReport : true,
      tutmWallLossInReport:
        typeof body.tutmWallLossInReport === "boolean" ? body.tutmWallLossInReport : true,
      // Readings rows are normalized to the report's orientation shape:
      // HORIZONTAL → clock rows, VERTICAL → direction rows. The legacy
      // dish/nozzle columns use the same orientation.
      vutmShellRows: normalizeVutmRows(
        body.vutmShellRows,
        body.vesselOrientation === "VERTICAL" ? "VERTICAL" : "HORIZONTAL",
      ),
      vutmDishRows: normalizeVutmRows(
        body.vutmDishRows,
        body.vesselOrientation === "VERTICAL" ? "VERTICAL" : "HORIZONTAL",
      ),
      vutmNozzleRows: normalizeVutmRows(
        body.vutmNozzleRows,
        body.vesselOrientation === "VERTICAL" ? "VERTICAL" : "HORIZONTAL",
      ),
      // ─── RLE (Remaining Life Evaluation) HARDNESS SECTION ───
      // One JSON blob (instrument + summary info + joint reading groups)
      // shaped like the Hardness module's form-state subset. Only the RLE
      // module writes it; every other report type stores null.
      rleHardnessData: typeof body.rleHardnessData === "string" ? body.rleHardnessData : null,
      // ─── TANK (STORAGE TANK) FIELDS (reportType = TANK_*) ───
      // Completely separate from the Vessel (vdpt*/vmpt*/vws*/vutm*) and
      // Piping field groups above — storage-tank reports never read or
      // write Vessel/Piping columns. The Tank UT course/plate readings
      // reuse the generic clock-row normalizer (HORIZONTAL shape).
      // ─── TANK DPT (reportType = TANK_DPT) ───
      tdptDateOfExamination: body.tdptDateOfExamination ? new Date(body.tdptDateOfExamination) : null,
      tdptTestingStandard: body.tdptTestingStandard?.trim() || null,
      tdptAcceptanceCriteria: body.tdptAcceptanceCriteria?.trim() || null,
      tdptSurfacePreparation: body.tdptSurfacePreparation?.trim() || null,
      tdptSurfaceTemperature: body.tdptSurfaceTemperature?.trim() || null,
      tdptPenetrantType: body.tdptPenetrantType?.trim() || null,
      tdptPenetrantProcess: body.tdptPenetrantProcess?.trim() || null,
      tdptMethodOfPreCleaning: body.tdptMethodOfPreCleaning?.trim() || null,
      tdptDryingTimeAfterPreCleaning: body.tdptDryingTimeAfterPreCleaning?.trim() || null,
      tdptMethodOfApplyingPenetrant: body.tdptMethodOfApplyingPenetrant?.trim() || null,
      tdptPenetratingTime: body.tdptPenetratingTime?.trim() || null,
      tdptMethodOfRemovingExcessPenetrant: body.tdptMethodOfRemovingExcessPenetrant?.trim() || null,
      tdptMethodOfApplyingDeveloper: body.tdptMethodOfApplyingDeveloper?.trim() || null,
      tdptDevelopmentTime: body.tdptDevelopmentTime?.trim() || null,
      tdptInterpretationTime: body.tdptInterpretationTime?.trim() || null,
      tdptLightingEquipment: body.tdptLightingEquipment?.trim() || null,
      tdptPostCleaning: body.tdptPostCleaning?.trim() || null,
      tdptSolventMake: body.tdptSolventMake?.trim() || null,
      tdptSolventProduct: body.tdptSolventProduct?.trim() || null,
      tdptSolventBatchNo: body.tdptSolventBatchNo?.trim() || null,
      tdptSolventExpiry: body.tdptSolventExpiry?.trim() || null,
      tdptPenetrantMake: body.tdptPenetrantMake?.trim() || null,
      tdptPenetrantProduct: body.tdptPenetrantProduct?.trim() || null,
      tdptPenetrantBatchNo: body.tdptPenetrantBatchNo?.trim() || null,
      tdptPenetrantExpiry: body.tdptPenetrantExpiry?.trim() || null,
      tdptDeveloperMake: body.tdptDeveloperMake?.trim() || null,
      tdptDeveloperProduct: body.tdptDeveloperProduct?.trim() || null,
      tdptDeveloperBatchNo: body.tdptDeveloperBatchNo?.trim() || null,
      tdptDeveloperExpiry: body.tdptDeveloperExpiry?.trim() || null,
      tdptObservationRows: typeof body.tdptObservationRows === "string" ? sanitizeRowsJoints(body.tdptObservationRows) : null,
      // ─── TANK MPT (reportType = TANK_MPT) ───
      tmptDateOfExamination: body.tmptDateOfExamination ? new Date(body.tmptDateOfExamination) : null,
      tmptTestingStandard: body.tmptTestingStandard?.trim() || null,
      tmptAcceptanceCriteria: body.tmptAcceptanceCriteria?.trim() || null,
      tmptSurfacePreparation: body.tmptSurfacePreparation?.trim() || null,
      tmptSurfaceTemperature: body.tmptSurfaceTemperature?.trim() || null,
      tmptInstrumentSerialNo: body.tmptInstrumentSerialNo?.trim() || null,
      tmptCalibrationDate: body.tmptCalibrationDate ? new Date(body.tmptCalibrationDate) : null,
      tmptTypeOfInstrument: body.tmptTypeOfInstrument?.trim() || null,
      tmptTypeOfMagnetization: body.tmptTypeOfMagnetization?.trim() || null,
      tmptMethod: body.tmptMethod?.trim() || null,
      tmptTypeOfCurrent: body.tmptTypeOfCurrent?.trim() || null,
      tmptAcYokeLiftingCapacity: body.tmptAcYokeLiftingCapacity?.trim() || null,
      tmptContrastMedium: body.tmptContrastMedium?.trim() || null,
      tmptMethodOfPreCleaning: body.tmptMethodOfPreCleaning?.trim() || null,
      tmptMethodOfApplyingWhiteContrast: body.tmptMethodOfApplyingWhiteContrast?.trim() || null,
      tmptAcYokePoleSpacing: body.tmptAcYokePoleSpacing?.trim() || null,
      tmptMagneticMedium: body.tmptMagneticMedium?.trim() || null,
      tmptMethodOfApplyingMagneticMedium: body.tmptMethodOfApplyingMagneticMedium?.trim() || null,
      tmptDevelopmentTime: body.tmptDevelopmentTime?.trim() || null,
      tmptInterpretationTime: body.tmptInterpretationTime?.trim() || null,
      tmptLightingEquipment: body.tmptLightingEquipment?.trim() || null,
      tmptPostCleaning: body.tmptPostCleaning?.trim() || null,
      tmptWhiteContrastMake: body.tmptWhiteContrastMake?.trim() || null,
      tmptWhiteContrastProduct: body.tmptWhiteContrastProduct?.trim() || null,
      tmptWhiteContrastLotNo: body.tmptWhiteContrastLotNo?.trim() || null,
      tmptWhiteContrastExpiry: body.tmptWhiteContrastExpiry?.trim() || null,
      tmptInkMake: body.tmptInkMake?.trim() || null,
      tmptInkProduct: body.tmptInkProduct?.trim() || null,
      tmptInkLotNo: body.tmptInkLotNo?.trim() || null,
      tmptInkExpiry: body.tmptInkExpiry?.trim() || null,
      tmptRows: typeof body.tmptRows === "string" ? sanitizeRowsJoints(body.tmptRows) : null,
      // ─── TANK WELD SCAN (reportType = TANK_WELD_SCAN) ───
      twsDateOfExamination: body.twsDateOfExamination ? new Date(body.twsDateOfExamination) : null,
      twsTestingStandard: body.twsTestingStandard?.trim() || null,
      twsAcceptanceCriteria: body.twsAcceptanceCriteria?.trim() || null,
      twsUtProcedure: body.twsUtProcedure?.trim() || null,
      twsEquipmentMake: body.twsEquipmentMake?.trim() || null,
      twsEquipmentModel: body.twsEquipmentModel?.trim() || null,
      twsEquipmentSerialNo: body.twsEquipmentSerialNo?.trim() || null,
      twsCalibrationDueDate: body.twsCalibrationDueDate ? new Date(body.twsCalibrationDueDate) : null,
      twsCableLength: body.twsCableLength?.trim() || null,
      twsCableType: body.twsCableType?.trim() || null,
      twsProbeDetails: typeof body.twsProbeDetails === "string" ? body.twsProbeDetails : null,
      twsCalibrationBlock: body.twsCalibrationBlock?.trim() || null,
      twsCalibrationBlockMoc: body.twsCalibrationBlockMoc?.trim() || null,
      twsReferenceReflector: body.twsReferenceReflector?.trim() || null,
      twsReferenceLevel: body.twsReferenceLevel?.trim() || null,
      twsFlawSizingTechnique: body.twsFlawSizingTechnique?.trim() || null,
      twsSurfaceTemperature: body.twsSurfaceTemperature?.trim() || null,
      twsTestingMethod: body.twsTestingMethod?.trim() || null,
      twsCouplant: body.twsCouplant?.trim() || null,
      twsSurfacePreparation: body.twsSurfacePreparation?.trim() || null,
      twsSurfaceFinish: body.twsSurfaceFinish?.trim() || null,
      twsExtentOfScanning: body.twsExtentOfScanning?.trim() || null,
      twsDetailRows: typeof body.twsDetailRows === "string" ? body.twsDetailRows : null,
      // ─── TANK UT THICKNESS MEASUREMENT (reportType = TANK_UTM) ───
      tutmDateOfExamination: body.tutmDateOfExamination ? new Date(body.tutmDateOfExamination) : null,
      tutmTestingStandard: body.tutmTestingStandard?.trim() || null,
      tutmAcceptanceCriteria: body.tutmAcceptanceCriteria?.trim() || null,
      tutmUtProcedure: body.tutmUtProcedure?.trim() || null,
      tutmEquipmentMake: body.tutmEquipmentMake?.trim() || null,
      tutmEquipmentModel: body.tutmEquipmentModel?.trim() || null,
      tutmEquipmentSerialNo: body.tutmEquipmentSerialNo?.trim() || null,
      tutmCalibrationDueDate: body.tutmCalibrationDueDate ? new Date(body.tutmCalibrationDueDate) : null,
      tutmCableLengthAndType: body.tutmCableLengthAndType?.trim() || null,
      tutmLwProbeRows: typeof body.tutmLwProbeRows === "string" ? body.tutmLwProbeRows : null,
      tutmTypeOfCrystal: body.tutmTypeOfCrystal?.trim() || null,
      tutmCalibrationBlock: body.tutmCalibrationBlock?.trim() || null,
      tutmSurfaceTemperature: body.tutmSurfaceTemperature?.trim() || null,
      tutmMethod: body.tutmMethod?.trim() || null,
      tutmCouplant: body.tutmCouplant?.trim() || null,
      tutmSurfacePreparation: body.tutmSurfacePreparation?.trim() || null,
      tutmSurfaceFinish: body.tutmSurfaceFinish?.trim() || null,
      // Course/plate readings are clock-position rows (same generic
      // normalizer as the vessel clock rows — HORIZONTAL shape).
      tutmPlateRows: normalizeVutmRows(body.tutmPlateRows, "HORIZONTAL"),
      isDemo: false,
    },
    include: {
      client: { select: { id: true, name: true } },
      plant: { select: { id: true, name: true, location: true } },
    },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientValidationError) {
      console.error("[pipeline-inspections POST] payload validation failed:", err.message);
      return NextResponse.json(
        { error: `Invalid report data: ${err.message.split("\n").find((l) => l.trim()) ?? "payload does not match the report schema"}` },
        { status: 400 },
      );
    }
    throw err;
  }

  await recordAudit({
    userId: session.id, userName: session.name,
    action: "CREATE", entity: "PipelineInspection", entityId: created.id,
    details: `Created pipeline report ${created.reportNumber} (Draft)`,
  });

  return NextResponse.json(created, { status: 201 });
}
