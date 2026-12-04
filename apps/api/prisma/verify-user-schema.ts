import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
try {
  // Prisma selects every scalar field, even when the table has no rows.
  await prisma.user.findFirst();
  console.log('Verified all Prisma User columns on the configured database.');
} catch (error) {
  const code = error instanceof Prisma.PrismaClientKnownRequestError ? ` (${error.code})` : '';
  console.error(`Could not verify the Prisma User columns${code}. Check the database connection and migration history.`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
