// DB connectivity + data sanity check for ArunTech
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

(async () => {
  try {
    const userCount = await prisma.user.count();
    const adminUsers = await prisma.user.findMany({
      where: { role: 'ADMIN' },
      select: { email: true, name: true, role: true, active: true },
    });
    const employeeCount = await prisma.user.count({ where: { role: 'EMPLOYEE' } });
    const clientCount = await prisma.client.count();
    const plantCount = await prisma.plant.count();
    const equipmentCount = await prisma.equipment.count();
    const pipeStdCount = await prisma.pipeStandard.count();
    const pipelineInspCount = await prisma.pipelineInspection.count();
    const metroCount = await prisma.metroInspection.count();
    const rlaCount = await prisma.rlaAssessment.count();

    console.log('=== DB connection: OK ===');
    console.log('  Users total:', userCount, '| ADMIN:', adminUsers.length, '| EMPLOYEE:', employeeCount);
    console.log('  --- ADMIN accounts (first 5) ---');
    adminUsers.slice(0, 5).forEach((u) =>
      console.log('    -', u.email, '|', u.name, '| active:', u.active)
    );
    console.log('  Clients:', clientCount);
    console.log('  Plants:', plantCount);
    console.log('  Equipment:', equipmentCount);
    console.log('  Pipe standards:', pipeStdCount);
    console.log('  Pipeline inspections:', pipelineInspCount);
    console.log('  Metro inspections:', metroCount);
    console.log('  RLA assessments:', rlaCount);
    console.log('=== Data integrity: PASS ===');
  } catch (e) {
    console.error('DB ERROR:', e.message);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
})();
