import { prisma } from '../db/prisma-client';
const db: any = prisma;

// Lazy import to avoid circular dep if hub imports this file
let broadcaster: ((ev: DonkeyEvent) => void) | null = null;
export function setDonkeyBroadcaster(fn: (ev: DonkeyEvent) => void) {
  broadcaster = fn;
}

export interface DonkeyEvent {
  mint: string;
  pct: number;       // integer 0-100
  blockTime: number; // unix seconds
}

const THRESH_PCT = Number(process.env.DONKEY_PCT ?? '100');

// Calculates completion percentage based on v0 & v1 buckets
export function curvePct(v0: bigint, v1: bigint): number {
  const total = v0 + v1;
  if (total === 0n) return 0;
  // definition: v1 tokens already traded vs total supply initially in both buckets
  return Number(v1 * 100n / total);
}

/**
 * Evaluates a dare for Double-Donkey threshold and persists / broadcasts once
 */
export async function checkDonkey(
  mint: string,
  v0: bigint,
  v1: bigint,
  blockTime: number,  // unix seconds
  migrated: boolean,
  txSig?: string
): Promise<void> {
  if (migrated) return;                 // ignore migrated dares
  const pct = curvePct(v0, v1);
  if (pct < THRESH_PCT) return;         // not yet donkey material

  // Existing snapshot?
  const snap = await db.donkeySnapshot.findUnique({ where: { mint } });
  if (!snap) {
    await prisma.$transaction([
      db.donkeySnapshot.create({ data: { mint, pct, firstSeen: new Date(blockTime * 1000) } }),
      db.donkeyEvent.create({ data: { mint, pct, blockTime: new Date(blockTime * 1000), txSig } })
    ]);
    broadcaster?.({ mint, pct, blockTime });
    return;
  }

  if (pct > snap.pct) {
    await prisma.$transaction([
      db.donkeySnapshot.update({ where: { mint }, data: { pct } }),
      db.donkeyEvent.create({ data: { mint, pct, blockTime: new Date(blockTime * 1000), txSig } })
    ]);
    broadcaster?.({ mint, pct, blockTime });
  }
}
