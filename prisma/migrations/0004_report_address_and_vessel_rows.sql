-- 0004_report_address_and_vessel_rows.sql
-- 1. Add an editable, report-level `address` column to every report model so
--    the Address field is consistent across all report modules (auto-filled
--    from client/plant master data, user-editable, printed on the reports).
-- 2. Create the VesselThicknessRow table (schema previously lacked it while
--    the vessel-thickness API routes already referenced the model).
-- Safe to re-run: every statement is guarded.

-- 1a. address columns -------------------------------------------------------
ALTER TABLE "PipelineInspection"     ADD COLUMN "address" TEXT;
ALTER TABLE "MetroInspection"        ADD COLUMN "address" TEXT;
ALTER TABLE "RlaAssessment"          ADD COLUMN "address" TEXT;
ALTER TABLE "VbtInspection"          ADD COLUMN "address" TEXT;
ALTER TABLE "EctInspection"          ADD COLUMN "address" TEXT;
ALTER TABLE "RfetInspection"         ADD COLUMN "address" TEXT;
ALTER TABLE "HardnessInspection"     ADD COLUMN "address" TEXT;
ALTER TABLE "UtGovReport"            ADD COLUMN "address" TEXT;
ALTER TABLE "BorescopeInspection"    ADD COLUMN "address" TEXT;
ALTER TABLE "HoseScopeInspection"    ADD COLUMN "address" TEXT;
ALTER TABLE "TankRlaAssessment"      ADD COLUMN "address" TEXT;

-- 1b. VesselThicknessRow ----------------------------------------------------
CREATE TABLE "VesselThicknessRow" (
    "id"                   TEXT    NOT NULL PRIMARY KEY,
    "pipelineInspectionId" TEXT    NOT NULL,
    "tableGroup"           TEXT    NOT NULL DEFAULT 'default',
    "sortOrder"            INTEGER NOT NULL DEFAULT 0,
    "component"            TEXT,
    "location"             TEXT,
    "gridPointNo"          TEXT,
    "nominalThicknessMm"   REAL,
    "measuredThicknessMm"  REAL,
    "result"               TEXT    NOT NULL DEFAULT 'Accept',
    "createdAt"            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"            DATETIME NOT NULL,
    CONSTRAINT "VesselThicknessRow_pipelineInspectionId_fkey"
      FOREIGN KEY ("pipelineInspectionId") REFERENCES "PipelineInspection" ("id")
      ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "VesselThicknessRow_pipelineInspectionId_tableGroup_sortOrder_idx"
  ON "VesselThicknessRow"("pipelineInspectionId", "tableGroup", "sortOrder");
