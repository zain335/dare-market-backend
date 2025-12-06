import { prisma } from '../db/prisma-client';
import { TradeSide } from '@prisma/client';
import { parseTradeLog } from '../utils/trade-utils';
import { encodeCursor, decodeCursor, TradeCursor } from '../utils/cursor-pagination';

export type TradeEvent = NonNullable<ReturnType<typeof parseTradeLog>>;

export interface TradeHistoryOptions {
  before?: number; // Unix ms timestamp
  after?: number; // Unix ms timestamp
  limit?: number; // Default 300, max 1000
  cursor?: string; // Opaque pagination cursor
}

export interface TradeHistoryResponse {
  items: Array<{
    id: string;
    txSig: string;
    user: string;
    solAmount: string;
    tokenAmount: string;
    feeLamports: string;
    side: 'BUY' | 'SELL';
    slot: number;
    blockTime: number; // Unix ms
  }>;
  cursor: string | null;
  hasMore: boolean;
}

/**
 * Persists a TradeEvent into the `Trade` table. Best-effort: any error is logged
 * and swallowed to avoid impacting the realtime pathway.
 */
export async function saveTrade(ev: TradeEvent, meta: { txSig: string; slot: number }) {
  try {
    // Ignore zero-size trades (e.g., fee-only or placeholder logs)
    if (ev.tokenAmount === 0n || ev.solAmount === 0n) return;

    // In test environment, skip retry logic to prevent hanging async operations
    if (process.env.NODE_ENV === 'test') {
      const dare = await prisma.dare.findUnique({ where: { mint: ev.mint } });
      if (!dare) {
        // Don't warn in test environment to avoid "cannot log after tests are done"
        return;
      }
    } else {
      // Wait for dare to be indexed (max 5 retries) - only in non-test environment
      for (let i = 0; i < 5; i++) {
        const dare = await prisma.dare.findUnique({ where: { mint: ev.mint } });
        if (dare) break;
        if (i === 4) {
          console.warn('Trade skipped - dare not found after retries:', ev.mint);
          return;
        }
        await new Promise(r => setTimeout(r, 1000)); // Wait 1s between checks
      }
    }

    // prevent duplicate insert from duplicate logs within same tx
    const existing = await prisma.trade.findFirst({ where: { txSig: meta.txSig, dareMint: ev.mint, side: ev.isBuy ? TradeSide.buy : TradeSide.sell } });
    if (existing) return;

    await prisma.trade.create({
      data: {
        dareMint: ev.mint,
        txSig: meta.txSig,
        user: 'unknown', // TODO parse from log once available
        solAmount: ev.solAmount,
        tokenAmount: ev.tokenAmount,
        feeLamports: ev.feeLamports,
        side: ev.isBuy ? TradeSide.buy : TradeSide.sell,
        slot: BigInt(meta.slot ?? 0),
        blockTime: new Date(ev.blockTime * 1000)
      }
    });
  } catch (e: any) {
    // Foreign-key errors can occur if Dare row hasn't been indexed yet.
    console.warn('saveTrade failed:', e?.message ?? e);
  }
}

/**
 * Retrieves paginated trade history for a given dare mint
 * @param dareMint Token mint address
 * @param options Pagination options (before, after, limit, cursor)
 * @returns Paginated trade history with cursor
 */
export async function getTradeHistory(
  dareMint: string,
  options: TradeHistoryOptions
): Promise<TradeHistoryResponse> {
  const limit = Math.min(options.limit ?? 300, 1000);

  let whereClause: any = { dareMint };
  let orderBy: any = { blockTime: 'desc' as const };

  // If cursor is provided, use it (ignores before/after)
  if (options.cursor) {
    const decodedCursor = decodeCursor<TradeCursor>(options.cursor);
    if (!decodedCursor) {
      throw new Error('Invalid cursor');
    }

    // Fetch trades older than cursor (before)
    whereClause = {
      ...whereClause,
      OR: [
        { blockTime: { lt: new Date(decodedCursor.blockTime) } },
        {
          AND: [
            { blockTime: new Date(decodedCursor.blockTime) },
            { id: { lt: BigInt(decodedCursor.id) } }
          ]
        }
      ]
    };
  } else {
    // Use before/after if provided
    if (options.before) {
      whereClause = {
        ...whereClause,
        blockTime: { lt: new Date(options.before) }
      };
    }
    if (options.after) {
      whereClause = {
        ...whereClause,
        blockTime: { ...whereClause.blockTime, gt: new Date(options.after) }
      };
    }
  }

  // Fetch limit + 1 to determine if there are more results
  const trades = await prisma.trade.findMany({
    where: whereClause,
    orderBy,
    take: limit + 1,
  });

  const hasMore = trades.length > limit;
  const items = trades.slice(0, limit);

  // Generate cursor for next page
  let nextCursor: string | null = null;
  if (hasMore && items.length > 0) {
    const lastItem = items[items.length - 1];
    nextCursor = encodeCursor<TradeCursor>({
      id: lastItem.id.toString(),
      blockTime: lastItem.blockTime.getTime(),
    });
  }

  return {
    items: items.map(trade => ({
      id: trade.id.toString(),
      txSig: trade.txSig,
      user: trade.user,
      solAmount: trade.solAmount.toString(),
      tokenAmount: trade.tokenAmount.toString(),
      feeLamports: trade.feeLamports.toString(),
      side: trade.side === TradeSide.buy ? 'BUY' : 'SELL',
      slot: Number(trade.slot),
      blockTime: trade.blockTime.getTime(), // Convert to Unix ms
    })),
    cursor: nextCursor,
    hasMore,
  };
} 