import { prisma } from '../db/prisma-client';
import { Candle as CandleType } from '../utils/trade-utils';
import { encodeCursor, decodeCursor, CandleCursor, validateResolution, aggregateCandles } from '../utils/cursor-pagination';

export interface CandleHistoryOptions {
  resolution?: number; // Bucket size in seconds (default 60)
  end?: number; // Unix timestamp in seconds (default = now)
  limit?: number; // Default 150, max 1000
  cursor?: string; // Opaque pagination cursor
}

export interface CandleHistoryResponse {
  items: Array<{
    bucketTs: number; // Unix seconds
    o: string;
    h: string;
    l: string;
    c: string;
    v: string;
  }>;
  cursor: string | null;
  hasMore: boolean;
}

/**
 * Persists (upserts) a candle for a given mint & bucket start.
 * @param mint token mint address
 * @param bucketTs unix timestamp of bucket start (seconds)
 * @param candle Candle OHLCV values
 */
export async function saveCandle(mint: string, bucketTs: number, candle: CandleType): Promise<void> {
  try {
    await prisma.candle.upsert({
      where: { mint_bucketTs: { mint, bucketTs: BigInt(bucketTs) } },
      update: {
        o: candle.o,
        h: candle.h,
        l: candle.l,
        c: candle.c,
        v: candle.v
      },
      create: {
        mint,
        bucketTs: BigInt(bucketTs),
        o: candle.o,
        h: candle.h,
        l: candle.l,
        c: candle.c,
        v: candle.v
      }
    });
  } catch (e: any) {
    console.warn('saveCandle failed', e?.message ?? e);
  }
}

/**
 * Retrieves paginated candle history for a given dare mint
 * @param mint Token mint address
 * @param options Pagination options (resolution, end, limit, cursor)
 * @returns Paginated candle history with cursor
 */
export async function getCandleHistory(
  mint: string,
  options: CandleHistoryOptions
): Promise<CandleHistoryResponse> {
  const resolution = options.resolution ?? 60;
  const limit = Math.min(options.limit ?? 150, 1000);

  // Validate resolution
  if (!validateResolution(resolution)) {
    throw new Error('resolution must be one of [60,300,900,3600]');
  }

  let endTs: number;
  let whereClause: any = { mint };

  // If cursor is provided, use it (ignores end)
  if (options.cursor) {
    const decodedCursor = decodeCursor<CandleCursor>(options.cursor);
    if (!decodedCursor) {
      throw new Error('Invalid cursor');
    }
    endTs = decodedCursor.bucketTs;
    whereClause = {
      ...whereClause,
      bucketTs: { lt: BigInt(endTs) }
    };
  } else {
    // Use end if provided, otherwise use current time
    endTs = options.end ?? Math.floor(Date.now() / 1000);
    whereClause = {
      ...whereClause,
      bucketTs: { lte: BigInt(endTs) }
    };
  }

  // Calculate how many 60s buckets we need to fetch
  // For resolution > 60s, we need to fetch more buckets to aggregate
  const bucketsToFetch = resolution === 60 ? limit : limit * (resolution / 60);

  // Fetch 60s candles from DB (always fetch base 60s resolution)
  const candles = await prisma.candle.findMany({
    where: whereClause,
    orderBy: { bucketTs: 'desc' },
    take: bucketsToFetch + 1, // Fetch +1 to determine hasMore
  });

  // Aggregate to target resolution if needed
  const aggregated = aggregateCandles(candles.slice(0, bucketsToFetch), resolution);

  // Determine hasMore and slice to limit
  const hasMore = candles.length > bucketsToFetch || aggregated.length > limit;
  const items = aggregated.slice(0, limit);

  // Generate cursor for next page
  let nextCursor: string | null = null;
  if (hasMore && items.length > 0) {
    const lastItem = items[items.length - 1];
    nextCursor = encodeCursor<CandleCursor>({
      bucketTs: lastItem.bucketTs,
    });
  }

  return {
    items,
    cursor: nextCursor,
    hasMore,
  };
} 