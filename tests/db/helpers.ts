import { prisma } from '../../src/db/prisma-client';
import { app } from '../../src/index';
import supertest from 'supertest';

export const request = supertest(app);

/**
 * Remove all rows from tables that the indexer/tests touch. Adjust when new
 * tables are added.
 */
export async function resetDb() {
  await prisma.$transaction([
    prisma.trade.deleteMany(),
    prisma.dare.deleteMany(),
    prisma.config.deleteMany(),
  ]);
}

/**
 * Polls `fn` until it returns a truthy value or timeout is reached.
 */
export async function waitFor<T>(
  fn: () => Promise<T | null>,
  {
    timeoutMs = 10_000,
    intervalMs = 250,
  }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const res = await fn();
    if (res) return res;
    if (Date.now() > deadline) throw new Error('waitFor timeout');
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
