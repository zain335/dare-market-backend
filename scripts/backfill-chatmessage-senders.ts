import 'dotenv/config';
import { prisma } from '../src/db/prisma-client';

/**
 * Backfill script to create missing Profile rows for existing ChatMessage.sender values
 * so that adding a foreign key constraint will succeed.
 *
 * Usage:
 *   npx ts-node scripts/backfill-chatmessage-senders.ts
 */
async function main() {
  console.log('[BACKFILL] Starting backfill of ChatMessage.sender → Profile.wallet');

  // 1) Find distinct senders in ChatMessage that don't have a Profile
  const missing = await prisma.$queryRaw<Array<{ sender: string }>>`
    SELECT DISTINCT m."sender"
    FROM "ChatMessage" m
    LEFT JOIN "Profile" p ON p."wallet" = m."sender"
    WHERE p."wallet" IS NULL
  `;

  if (!missing.length) {
    console.log('[BACKFILL] No missing profiles to create.');
    return;
  }

  console.log(`[BACKFILL] Found ${missing.length} missing profile(s). Creating...`);

  // 2) Insert missing profiles in one SQL statement using INSERT .. SELECT .. ON CONFLICT DO NOTHING
  // Username is required/unique; we use wallet as username fallback.
  await prisma.$executeRawUnsafe(`
    INSERT INTO "Profile" ("wallet", "username", "createdAt", "updatedAt")
    SELECT s.sender, s.sender, NOW(), NOW()
    FROM (
      SELECT DISTINCT m."sender" AS sender
      FROM "ChatMessage" m
      LEFT JOIN "Profile" p ON p."wallet" = m."sender"
      WHERE p."wallet" IS NULL
    ) s
    ON CONFLICT ("wallet") DO NOTHING
  `);

  console.log('[BACKFILL] Backfill complete.');
}

main()
  .catch((e) => {
    console.error('[BACKFILL] Error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });


