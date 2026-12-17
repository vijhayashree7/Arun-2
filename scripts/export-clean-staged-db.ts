// Removes agent-created SAMPLE data from the STAGED export copy of the DB.
// Refuses to touch anything unless DATABASE_URL points at a _staging path,
// so the live workspace database can never be modified by this script.
//
// Usage:  DATABASE_URL=file:<abs path to staged custom.db> bun scripts/export-clean-staged-db.ts
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.includes("_staging")) {
    console.error("Refusing to run: DATABASE_URL must point at the _staging copy, not the live DB.");
    process.exit(1);
  }

  // The Tank RLA sample report created during shell-drawing/UT testing.
  const gone = await db.tankRlaAssessment.deleteMany({
    where: { reportNumber: "TRLA/TEST-SHELL" },
  });
  console.log(`Deleted ${gone.count} sample TankRlaAssessment report(s) (TRLA/TEST-SHELL) from the staged copy.`);

  // Sanity: remaining real tank-rla reports are untouched.
  const remaining = await db.tankRlaAssessment.count();
  console.log(`Remaining TankRlaAssessment reports in staged DB: ${remaining}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
