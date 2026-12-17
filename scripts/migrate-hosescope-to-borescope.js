// ─── Migrate the 5 HoseScope reports into BorescopeInspection ───
// Consolidation (2026-12-16): the former "Hose Scope" module (misnamed
// "Horoscope") is folded into the Borescope module. Every HoseScopeInspection
// is copied into BorescopeInspection with its data preserved:
//   • report identity + workflow columns copied verbatim (reportType → BORES)
//   • formState mapped: signOff direct; hose front-page fields + hose rows +
//     notes preserved in `legacyHoseScope`; tube rows seeded from hose rows
//   • photos copied (same on-disk filePath): TUBE_LAYOUT→TUBE_LAYOUT (and
//     linked via tubeLayoutPhotoId), SIGN_*→SIGN_*, PHOTO→PHOTO,
//     PRIMARY→PHOTO (general gallery)
// The ORIGINAL HoseScopeInspection + HoseScopePhoto rows are KEPT as a backup
// (not deleted) — they are simply no longer reachable from the UI once the
// Hose Scope category is removed. Re-running skips reports already migrated.
//
// Run: node /home/z/my-project/scripts/migrate-hosescope-to-borescope.js
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

const BORESCOPE_TUBE_DETAIL_KEYS = ["equipmentNo", "equipmentDescription", "noOfTubes", "inspectedTubes", "tubeLength", "tubeMoc"];
const BORESCOPE_INSTRUMENT_KEYS = ["inspectionInstrument", "model", "length", "referenceStandard"];

function mapFormState(hoseRaw) {
  const h = hoseRaw || {};
  const signOff = {
    prepared: { name: "", designation: "", date: "", ...(h.signPrepared || {}) },
    reviewed: { name: "", designation: "", date: "", ...(h.signReviewed || {}) },
    approved: { name: "", designation: "", date: "", ...(h.signApproved || {}) },
  };
  // Seed tube subsections from the hose inspection rows (one tube per row),
  // so the migrated report opens with a sensible tube list rather than 52
  // blank template tubes. The full hose row detail is preserved below.
  const hoseRows = Array.isArray(h.rows) ? h.rows : [];
  const tubes = hoseRows.map((r) => ({
    id: `mig-${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`,
    row: "1",
    tube: String((r && r.tubeNo) || "").trim() || String(hoseRows.indexOf(r) + 1),
    photos: [],
  }));
  const tubeDetails = {};
  for (const k of BORESCOPE_TUBE_DETAIL_KEYS) tubeDetails[k] = "";
  // Carry the hose equipment description/id into the Borescope tube details so
  // the cover info-table shows them (the Borescope cover reads tubeDetails).
  tubeDetails.equipmentNo = String(h.equipmentIdNo || "").trim();
  tubeDetails.equipmentDescription = String(h.equipmentDescription || "").trim();
  const instrument = {};
  for (const k of BORESCOPE_INSTRUMENT_KEYS) instrument[k] = "";
  instrument.referenceStandard = String(h.referenceStandard || "").trim();
  return {
    resultConclusion: "",
    observation: "",
    tubeDetails,
    instrument,
    tubeLayoutPhotoId: "", // set below after the TUBE_LAYOUT photo is copied
    signOff,
    tubes: tubes.length > 0 ? tubes : [],
    legacyHoseScope: {
      equipmentDescription: String(h.equipmentDescription || ""),
      equipmentIdNo: String(h.equipmentIdNo || ""),
      unitName: String(h.unitName || ""),
      serviceMedium: String(h.serviceMedium || ""),
      hoseType: String(h.hoseType || ""),
      hoseSize: String(h.hoseSize || ""),
      manufacturer: String(h.manufacturer || ""),
      referenceStandard: String(h.referenceStandard || ""),
      rows: hoseRows.map((r) => ({
        id: String((r && r.id) || `hr-${Math.random().toString(36).slice(2, 10)}`),
        tubeNo: String((r && r.tubeNo) || ""),
        serialNo: String((r && r.serialNo) || ""),
        lengthM: String((r && r.lengthM) || ""),
        qty: String((r && r.qty) || ""),
        boreDiaMm: String((r && r.boreDiaMm) || ""),
        result: String((r && r.result) || ""),
        remarks: String((r && r.remarks) || ""),
      })),
      tubeLayoutNote: String(h.tubeLayoutNote || ""),
      photoNote: String(h.photoNote || ""),
    },
  };
}

function mapPhotoCategory(hoseCat) {
  // Hose: PRIMARY | TUBE_LAYOUT | PHOTO | SIGN_PREPARED | SIGN_REVIEWED | SIGN_APPROVED
  // Borescope: TUBE_LAYOUT | TUBE | PHOTO | SIGN_PREPARED | SIGN_REVIEWED | SIGN_APPROVED
  const c = String(hoseCat || "PHOTO").toUpperCase();
  if (c === "PRIMARY") return "PHOTO"; // front-page photo → general gallery
  if (["TUBE_LAYOUT", "PHOTO", "SIGN_PREPARED", "SIGN_REVIEWED", "SIGN_APPROVED"].includes(c)) return c;
  return "PHOTO";
}

async function main() {
  const hoseReports = await prisma.hoseScopeInspection.findMany({
    include: { photos: true, client: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
  console.log(`Found ${hoseReports.length} HoseScope reports to migrate.`);
  let migrated = 0, skipped = 0;
  for (const h of hoseReports) {
    const exists = await prisma.borescopeInspection.findUnique({
      where: { clientId_reportNumber: { clientId: h.clientId, reportNumber: h.reportNumber } },
      select: { id: true },
    });
    if (exists) {
      console.log(`  SKIP  ${h.reportNumber} (already migrated → ${exists.id})`);
      skipped += 1;
      continue;
    }
    let mappedFs = mapFormState(typeof h.formState === "string" ? JSON.parse(h.formState || "{}") : (h.formState || {}));
    // Create the BorescopeInspection row (copy workflow columns verbatim).
    const created = await prisma.borescopeInspection.create({
      data: {
        reportNumber: h.reportNumber,
        reportType: "BORES",
        clientId: h.clientId,
        plantId: h.plantId,
        location: h.location,
        address: h.address,
        inspectionDate: h.inspectionDate,
        status: h.status,
        submittedAt: h.submittedAt,
        revisionNumber: h.revisionNumber,
        inspectorId: h.inspectorId,
        inspectorName: h.inspectorName,
        formState: JSON.stringify(mappedFs),
        pdfPath: null, // regenerated on demand by the new Borescope generator
        approvedById: h.approvedById,
        approvedAt: h.approvedAt,
        approvedByName: h.approvedByName,
        approvalNotes: h.approvalNotes,
        returnedById: h.returnedById,
        returnedAt: h.returnedAt,
        reviewComments: h.reviewComments,
      },
    });
    // Copy photos into the new report.
    let tubeLayoutId = "";
    for (const p of h.photos) {
      const newCat = mapPhotoCategory(p.category);
      const np = await prisma.borescopePhoto.create({
        data: {
          borescopeReportId: created.id,
          fileName: p.fileName,
          filePath: p.filePath,
          fileSize: p.fileSize,
          mimeType: p.mimeType,
          caption: p.caption,
          sortOrder: p.sortOrder,
          category: newCat,
          uploadedById: p.uploadedById,
          uploadedByName: p.uploadedByName,
        },
      });
      if (newCat === "TUBE_LAYOUT" && !tubeLayoutId) tubeLayoutId = np.id;
    }
    if (tubeLayoutId) {
      mappedFs.tubeLayoutPhotoId = tubeLayoutId;
      await prisma.borescopeInspection.update({
        where: { id: created.id },
        data: { formState: JSON.stringify(mappedFs) },
      });
    }
    console.log(`  MIGRATE ${h.reportNumber} | client: ${h.client?.name} | photos: ${h.photos.length} → ${created.id}`);
    migrated += 1;
  }
  console.log(`\nDone. Migrated: ${migrated}, Skipped: ${skipped}.`);
  console.log(`Originals kept as backup in HoseScopeInspection (now hidden from the UI).`);
}

main()
  .catch((e) => { console.error("MIGRATION FAILED:", e); process.exit(1); })
  .finally(() => prisma.$disconnect());
