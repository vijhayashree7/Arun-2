// Registry of report-detail fields that support smart suggestions
// (autocomplete) from previously saved report data. The suggestion API
// (GET /api/report-suggestions?field=<key>&q=<query>) reads ONLY real
// stored report values — nothing is hardcoded.
//
// Each field lists its data sources. Two kinds of source:
//   - { table, column }           → a real table column
//   - { table, column: "formState", jsonPath } → a value inside the JSON
//     formState blob of that module's saved reports
//
// Suggestions are scoped PER FIELD: a Testing Standard previously typed in
// the UT parameter block is offered for other Testing Standard inputs, but
// never inside Equipment Details. Values are de-duplicated case-
// insensitively (the most frequent original casing wins) by the API.

export interface SuggestionSource {
  table: string;
  column: string;
  jsonPath?: string;
}

export interface SuggestionField {
  label: string;
  sources: SuggestionSource[];
}

export const SUGGESTION_FIELDS: Record<string, SuggestionField> = {
  testingStandard: {
    label: "Testing Standard",
    sources: [
      { table: "PipelineInspection", column: "examinationStandard" },
      { table: "PipelineInspection", column: "dptTestingStandard" }, // pipeline + vessel DPT
      { table: "PipelineInspection", column: "mptTestingStandard" }, // pipeline + vessel MPT
      { table: "PipelineInspection", column: "vutmTestingStandard" },
      { table: "PipelineInspection", column: "vwsTestingStandard" },
      { table: "PipelineInspection", column: "tdptTestingStandard" },
      { table: "PipelineInspection", column: "tmptTestingStandard" },
      { table: "PipelineInspection", column: "twsTestingStandard" },
      { table: "PipelineInspection", column: "tutmTestingStandard" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.codeTestingStandard" },
    ],
  },
  referenceStandard: {
    label: "Reference / Applicable Standard",
    sources: [
      { table: "PipelineInspection", column: "applicableStandard" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.acceptanceStandard" },
    ],
  },
  standardEdition: {
    label: "Standard Edition",
    sources: [{ table: "PipelineInspection", column: "standardEdition" }],
  },
  procedure: {
    label: "UT / Testing Procedure",
    sources: [
      { table: "PipelineInspection", column: "vutmUtProcedure" },
      { table: "PipelineInspection", column: "tutmUtProcedure" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.utProcedureNo" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.testProcedure" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.weldingProcedureSpecification" },
    ],
  },
  method: {
    label: "Testing Method",
    sources: [
      { table: "PipelineInspection", column: "vutmMethod" },
      { table: "PipelineInspection", column: "vwsTestingMethod" },
    ],
  },
  acceptanceCriteria: {
    label: "Acceptance Criteria",
    sources: [
      { table: "PipelineInspection", column: "dptAcceptanceCriteria" },
      { table: "PipelineInspection", column: "mptAcceptanceCriteria" },
      { table: "PipelineInspection", column: "vutmAcceptanceCriteria" },
      { table: "PipelineInspection", column: "vwsAcceptanceCriteria" },
      { table: "PipelineInspection", column: "tdptAcceptanceCriteria" },
      { table: "PipelineInspection", column: "tmptAcceptanceCriteria" },
      { table: "PipelineInspection", column: "twsAcceptanceCriteria" },
      { table: "PipelineInspection", column: "tutmAcceptanceCriteria" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.acceptanceStandard" },
    ],
  },
  equipmentSerialNo: {
    label: "Equipment Serial No.",
    sources: [
      { table: "PipelineInspection", column: "vutmEquipmentSerialNo" },
      { table: "PipelineInspection", column: "vwsEquipmentSerialNo" },
      { table: "PipelineInspection", column: "twsEquipmentSerialNo" },
      { table: "PipelineInspection", column: "tutmEquipmentSerialNo" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.instrumentSerialNumber" },
    ],
  },
  unitName: {
    label: "Unit Name",
    sources: [
      { table: "PipelineInspection", column: "inspectionArea" },
      { table: "EctInspection", column: "formState", jsonPath: "$.unit" },
      { table: "RfetInspection", column: "formState", jsonPath: "$.unit" },
      { table: "VbtInspection", column: "formState", jsonPath: "$.unit" },
    ],
  },
  equipmentDescription: {
    label: "Equipment / Description",
    sources: [
      { table: "PipelineInspection", column: "pipelineDescription" },
      { table: "EctInspection", column: "formState", jsonPath: "$.equipmentName" },
      { table: "RfetInspection", column: "formState", jsonPath: "$.equipmentName" },
      { table: "VbtInspection", column: "formState", jsonPath: "$.tankName" },
      { table: "RlaAssessment", column: "formState", jsonPath: "$.equipmentName" },
      { table: "UtGovReport", column: "formState", jsonPath: "$.cover.nameOfAsset" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.itemDescription" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.jobDescription" },
    ],
  },
  identificationNo: {
    label: "Identification No.",
    sources: [
      { table: "PipelineInspection", column: "pipelineIdentificationNumber" },
      { table: "EctInspection", column: "formState", jsonPath: "$.equipmentIdNo" },
      { table: "RfetInspection", column: "formState", jsonPath: "$.equipmentIdNo" },
      { table: "VbtInspection", column: "formState", jsonPath: "$.tankNo" },
      { table: "UtGovReport", column: "formState", jsonPath: "$.cover.assetIdNo" },
    ],
  },
  location: {
    label: "Location",
    sources: [
      { table: "MetroInspection", column: "location" },
      { table: "EctInspection", column: "location" },
      { table: "RfetInspection", column: "location" },
      { table: "HardnessInspection", column: "location" },
      { table: "VbtInspection", column: "location" },
      { table: "RlaAssessment", column: "location" },
      { table: "UtGovReport", column: "location" },
      { table: "UtGovReport", column: "formState", jsonPath: "$.cover.location" },
      { table: "UtGovReport", column: "formState", jsonPath: "$.cover.state" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.issueLocation" },
    ],
  },
  inspectorName: {
    label: "Inspector Name",
    sources: [
      { table: "PipelineInspection", column: "inspectorName" },
      { table: "MetroInspection", column: "inspectorName" },
      { table: "EctInspection", column: "inspectorName" },
      { table: "RfetInspection", column: "inspectorName" },
      { table: "HardnessInspection", column: "inspectorName" },
      { table: "VbtInspection", column: "inspectorName" },
      { table: "UtGovReport", column: "inspectorName" },
      { table: "RlaAssessment", column: "inspectorName" },
    ],
  },
  couplant: {
    label: "Couplant",
    sources: [
      { table: "PipelineInspection", column: "vutmCouplant" },
      { table: "PipelineInspection", column: "vwsCouplant" },
      { table: "PipelineInspection", column: "twsCouplant" },
      { table: "PipelineInspection", column: "tutmCouplant" },
    ],
  },
  cableType: {
    label: "Cable Type",
    sources: [
      { table: "PipelineInspection", column: "vwsCableType" },
      { table: "PipelineInspection", column: "twsCableType" },
    ],
  },
  calibrationBlockMoc: {
    label: "Calibration Block Material / MOC",
    sources: [
      { table: "PipelineInspection", column: "vwsCalibrationBlockMoc" },
      { table: "PipelineInspection", column: "twsCalibrationBlockMoc" },
    ],
  },
  whiteContrast: {
    label: "White Contrast",
    sources: [
      { table: "PipelineInspection", column: "mptWhiteContrast" },
      { table: "PipelineInspection", column: "vmptWhiteContrastProduct" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.whiteContrastMake" },
    ],
  },
  ink: {
    label: "MPI Ink / Suspension",
    sources: [
      { table: "PipelineInspection", column: "mptInkProduct" },
      { table: "PipelineInspection", column: "vmptInkProduct" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.inkMake" },
    ],
  },
  penetrant: {
    label: "Penetrant",
    sources: [
      { table: "PipelineInspection", column: "dptPenetrantProduct" },
      { table: "PipelineInspection", column: "vdptPenetrantProduct" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.penetrantMake" },
    ],
  },
  developer: {
    label: "Developer",
    sources: [
      { table: "PipelineInspection", column: "dptDeveloperProduct" },
      { table: "PipelineInspection", column: "vdptDeveloperProduct" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.developerMake" },
    ],
  },
  solventCleaner: {
    label: "Solvent / Cleaner",
    sources: [
      { table: "PipelineInspection", column: "dptSolventProduct" },
      { table: "PipelineInspection", column: "vdptSolventProduct" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.cleanerMake" },
    ],
  },
  material: {
    label: "Material",
    sources: [
      { table: "PipelineInspection", column: "materialOfConstruction" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.material" },
    ],
  },
  projectOrContract: {
    label: "Sub Contractor / Project",
    sources: [
      { table: "MetroInspection", column: "formState", jsonPath: "$.subContract" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.subContractor" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.project" },
      { table: "MetroInspection", column: "formState", jsonPath: "$.projectTitle" },
    ],
  },
};

export function isSuggestionField(key: string): key is keyof typeof SUGGESTION_FIELDS {
  return Object.prototype.hasOwnProperty.call(SUGGESTION_FIELDS, key);
}

/**
 * Pipeline-form header/parameter field keys (the PipelineInspection column
 * names) mapped to their suggestion registry key. Drives which plain text
 * inputs get the autocomplete treatment; keys not listed here keep their
 * plain input.
 */
export const PIPELINE_FIELD_SUGGESTION_KEYS: Record<string, string> = {
  examinationStandard: "testingStandard",
  dptTestingStandard: "testingStandard",
  mptTestingStandard: "testingStandard",
  vutmTestingStandard: "testingStandard",
  vwsTestingStandard: "testingStandard",
  tdptTestingStandard: "testingStandard",
  tmptTestingStandard: "testingStandard",
  twsTestingStandard: "testingStandard",
  tutmTestingStandard: "testingStandard",
  applicableStandard: "referenceStandard",
  standardEdition: "standardEdition",
  vutmUtProcedure: "procedure",
  tutmUtProcedure: "procedure",
  vutmMethod: "method",
  vwsTestingMethod: "method",
  dptAcceptanceCriteria: "acceptanceCriteria",
  mptAcceptanceCriteria: "acceptanceCriteria",
  vutmAcceptanceCriteria: "acceptanceCriteria",
  vwsAcceptanceCriteria: "acceptanceCriteria",
  tdptAcceptanceCriteria: "acceptanceCriteria",
  tmptAcceptanceCriteria: "acceptanceCriteria",
  twsAcceptanceCriteria: "acceptanceCriteria",
  tutmAcceptanceCriteria: "acceptanceCriteria",
  vutmEquipmentSerialNo: "equipmentSerialNo",
  vwsEquipmentSerialNo: "equipmentSerialNo",
  twsEquipmentSerialNo: "equipmentSerialNo",
  tutmEquipmentSerialNo: "equipmentSerialNo",
  inspectionArea: "unitName",
  pipelineDescription: "equipmentDescription",
  pipelineIdentificationNumber: "identificationNo",
  vutmCouplant: "couplant",
  vwsCouplant: "couplant",
  twsCouplant: "couplant",
  tutmCouplant: "couplant",
  vwsCableType: "cableType",
  twsCableType: "cableType",
  vwsCalibrationBlockMoc: "calibrationBlockMoc",
  twsCalibrationBlockMoc: "calibrationBlockMoc",
  mptWhiteContrast: "whiteContrast",
  vmptWhiteContrastProduct: "whiteContrast",
  mptInkProduct: "ink",
  vmptInkProduct: "ink",
  materialOfConstruction: "material",
};
