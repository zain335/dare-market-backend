export interface TradeEvent {
  mint: string;
  solAmount: bigint; // lamports
  tokenAmount: bigint;
  feeLamports: bigint;
  blockTime: number;
  isBuy: boolean;
}

export function parseTradeLog(log: string, blockTime: number): TradeEvent | null {
  // Expected pattern: "DareTrade; ID: <mint>, user: <pk>, buy|sell, sol:<n>, tkn: <n>, fee: <n>"
  if (!log.startsWith('Program log: DareTrade;')) return null;
  try {
    const re = /DareTrade; ID:\s*([A-Za-z0-9]+).*?(buy|sell).*?sol:\s*(\d+).*?tkn:\s*(\d+).*?fee:\s*(\d+)/;
    const m = log.match(re);
    if (!m) return null;
    const [, mint, side, solStr, tknStr, feeStr] = m;
    const isBuy = side === 'buy';
    return {
      mint,
      solAmount: BigInt(solStr),
      tokenAmount: BigInt(tknStr),
      feeLamports: BigInt(feeStr),
      blockTime,
      isBuy
    };
  } catch {
    return null;
  }
}

export interface Candle {
  o: bigint; h: bigint; l: bigint; c: bigint; v: bigint;
} 