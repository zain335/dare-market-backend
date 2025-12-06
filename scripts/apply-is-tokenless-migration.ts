import { PrismaClient } from "@prisma/client";

/**
 * Script to apply the isTokenless migration directly
 * Run with: ts-node scripts/apply-is-tokenless-migration.ts
 */
const prisma = new PrismaClient();

async function main() {
  console.log("Applying isTokenless migration...");
  
  try {
    // Check if column exists
    const result = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name 
      FROM information_schema.columns 
      WHERE table_name = 'Dare' 
      AND column_name = 'isTokenless'
    `;

    if (result.length > 0) {
      console.log("✓ Column 'isTokenless' already exists");
      return;
    }

    // Add the column
    await prisma.$executeRaw`
      ALTER TABLE "Dare" ADD COLUMN "isTokenless" BOOLEAN NOT NULL DEFAULT false
    `;

    console.log("✓ Successfully added 'isTokenless' column to Dare table");
  } catch (error) {
    console.error("Error applying migration:", error);
    throw error;
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

