/**
 * Cursor-based pagination utilities for history endpoints
 */

export interface TradeCursor {
  id: string; // BigInt as string
  blockTime: number; // Unix timestamp in ms
}

export interface CandleCursor {
  bucketTs: number; // Unix timestamp in seconds
}

/**
 * Encodes a cursor object to base64 string
 */
export function encodeCursor<T extends TradeCursor | CandleCursor>(cursor: T): string {
  const json = JSON.stringify(cursor);
  return Buffer.from(json, 'utf-8').toString('base64');
}

/**
 * Decodes a base64 cursor string back to object
 * Returns null if cursor is invalid
 */
export function decodeCursor<T extends TradeCursor | CandleCursor>(cursor: string): T | null {
  try {
    const json = Buffer.from(cursor, 'base64').toString('utf-8');
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

/**
 * Validates that a resolution is supported
 */
export function validateResolution(resolution: number): boolean {
  const SUPPORTED_RESOLUTIONS = [60, 300, 900, 3600];
  return SUPPORTED_RESOLUTIONS.includes(resolution);
}

/**
 * Aggregates 60-second candles into larger resolution candles
 * @param candles Array of 60s candles sorted by bucketTs ascending
 * @param targetResolution Target resolution in seconds (300, 900, 3600)
 * @returns Aggregated candles
 */
export function aggregateCandles(
  candles: Array<{ bucketTs: bigint; o: bigint; h: bigint; l: bigint; c: bigint; v: bigint }>,
  targetResolution: number
): Array<{ bucketTs: number; o: string; h: string; l: string; c: string; v: string }> {
  if (targetResolution === 60) {
    // No aggregation needed
    return candles.map(c => ({
      bucketTs: Number(c.bucketTs),
      o: c.o.toString(),
      h: c.h.toString(),
      l: c.l.toString(),
      c: c.c.toString(),
      v: c.v.toString(),
    }));
  }

  const aggregated = new Map<number, { o: bigint; h: bigint; l: bigint; c: bigint; v: bigint; firstTs: number }>();

  for (const candle of candles) {
    const candleTs = Number(candle.bucketTs);
    // Calculate which target bucket this candle belongs to
    const targetBucket = Math.floor(candleTs / targetResolution) * targetResolution;

    const existing = aggregated.get(targetBucket);
    if (!existing) {
      aggregated.set(targetBucket, {
        o: candle.o, // First candle's open
        h: candle.h,
        l: candle.l,
        c: candle.c, // Last candle's close (will be updated)
        v: candle.v,
        firstTs: candleTs,
      });
    } else {
      // Update: keep first open, max high, min low, last close, sum volume
      existing.h = candle.h > existing.h ? candle.h : existing.h;
      existing.l = candle.l < existing.l ? candle.l : existing.l;
      existing.c = candle.c; // Always update to latest close
      existing.v += candle.v;
    }
  }

  // Convert to array and format
  return Array.from(aggregated.entries())
    .map(([bucketTs, data]) => ({
      bucketTs,
      o: data.o.toString(),
      h: data.h.toString(),
      l: data.l.toString(),
      c: data.c.toString(),
      v: data.v.toString(),
    }))
    .sort((a, b) => b.bucketTs - a.bucketTs); // Sort descending (newest first)
}
