// Scrub a COPY of db/custom.db for export: preserve ALL project data (clients,
// plants, employees' names/emails/roles, reports, measurements, uploads refs)
// but reset every User.passwordHash to a known dev bcrypt hash and clear
// googleId, so no production credentials leave the workspace.
//
// Usage:  DATABASE_URL=file:<abs path to staging custom.db> bun scripts/scrub-db-for-export.ts
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/password";

const DEV_PASSWORD = "ArunTech@123";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url || !url.includes("_staging")) {
    throw new Error("Refusing to run: DATABASE_URL must point at the _staging copy, not the live DB.");
  }
  const devHash = await hashPassword(DEV_PASSWORD);
  const users = await db.user.findMany({ select: { id: true, email: true, name: true, role: true, passwordHash: true, googleId: true } });
  console.log(`Scrubbing ${users.length} user(s) in ${url}`);

  // Reset passwordHash + passwordSet; clear googleId (no Google identities exported).
  let cleared = 0;
  for (const u of users) {
    await db.user.update({
      where: { id: u.id },
      data: { passwordHash: devHash, passwordSet: true, googleId: null },
    });
    cleared += 1;
  }
  console.log(`Reset ${cleared} password hash(es) to dev bcrypt; cleared googleId on all.`);
  // Sample of preserved accounts (emails/roles — NOT passwords).
  const sample = await db.user.findMany({ select: { email: true, name: true, role: true }, take: 5 });
  console.log("Preserved accounts (email | name | role):");
  sample.forEach((u) => console.log(`  ${u.email} | ${u.name} | ${u.role}`));

  // Confirm project data counts (must be unchanged vs live).
  const counts = {
    clients: await db.client.count(),
    plants: await db.plant.count(),
    users: await db.user.count(),
    pipeline: await db.pipelineInspection.count(),
    metro: await db.metroInspection.count(),
    rla: await db.rlaAssessment.count(),
    tankRla: await db.tankRlaAssessment.count(),
    vbt: await db.vbtInspection.count(),
    ect: await db.ectInspection.count(),
    rfet: await db.rfetInspection.count(),
    hardness: await db.hardnessInspection.count(),
    utGov: await db.utGovReport.count(),
    borescope: await db.borescopeInspection.count(),
    hoseScope: await db.hoseScopeInspection.count(),
  };
  console.log("Project data counts (preserved):", JSON.stringify(counts, null, 0));
  await db.$disconnect();
}

main().catch((e) => { console.error("SCRUB FAILED:", e); process.exit(1); });
