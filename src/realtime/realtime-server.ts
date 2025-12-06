import { Connection, PublicKey } from "@solana/web3.js";
import WebSocket, { Server as WSServer } from "ws";
import { parseTradeLog, Candle } from "../utils/trade-utils";
import { saveTrade } from "../services/trade-store";
import { saveCandle } from "../services/candle-store";

const RPC_URL = process.env.SOLANA_RPC_URL || "http://127.0.0.1:8899";
const WS_RPC_URL =
  process.env.SOLANA_WS_RPC ||
  process.env.SOLANA_RPC_URL ||
  "http://127.0.0.1:8899";
const PROGRAM_ID = new PublicKey(
  process.env.PROGRAM_ID ?? "7D9ANr5X31wt7DrUuxeeXs1akCDfvNKo1WVG9bUmGCEB"
);

const wss = new WSServer({ noServer: true });

const isExplicitWsEndpoint =
  typeof WS_RPC_URL === "string" && WS_RPC_URL.startsWith("ws");
const connection = new Connection(
  RPC_URL,
  isExplicitWsEndpoint
    ? { commitment: "confirmed", wsEndpoint: WS_RPC_URL }
    : "confirmed"
);

const rpcWsEndpoint =
  (connection as any)?._rpcWsEndpoint ??
  (connection as any)?._rpcWebSocketUrl ??
  WS_RPC_URL;

console.log("[Realtime] Configuration summary");
console.log(`[Realtime] RPC_URL=${RPC_URL}`);
if (isExplicitWsEndpoint) {
  console.log(`[Realtime] Using explicit WS endpoint from env: ${WS_RPC_URL}`);
} else {
  console.log(`[Realtime] WS endpoint will be derived automatically`);
}
console.log(`[Realtime] Connection reports WS endpoint=${rpcWsEndpoint}`);

const rpcWebSocket: any = (connection as any)?._rpcWebSocket;
if (rpcWebSocket?.on) {
  rpcWebSocket.on("open", () =>
    console.log("[Realtime] RPC websocket connected")
  );
  rpcWebSocket.on("close", (code: number, reason: Buffer) => {
    const reasonStr = reason?.toString?.() ?? "";
    console.warn(
      `[Realtime] RPC websocket closed code=${code} reason=${reasonStr}`
    );
  });
  rpcWebSocket.on("error", (err: unknown) => {
    console.error("[Realtime] RPC websocket error", err);
  });
} else {
  console.warn(
    "[Realtime] RPC websocket client not available on connection object"
  );
}

interface CandleMap {
  [bucket: number]: Candle;
}
const candleStore: Map<string, CandleMap> = new Map(); // mint -> bucket -> candle
const lastSeen: Map<string, number> = new Map(); // mint -> unixTs (sec)

const MAX_BUCKETS_PER_MINT = Number(process.env.MAX_CANDLE_BUCKETS ?? 2); // keep last 2 minute-candles in RAM
const MINT_TTL_SEC = Number(process.env.MINT_TTL_SEC ?? 3600); // evict mints idle >1h

function broadcast(obj: any) {
  const msg = JSON.stringify(obj);
  console.log("[Realtime] Broadcasting message", obj?.type ?? "unknown");
  wss.clients.forEach((c) => {
    (c as WebSocket).readyState === WebSocket.OPEN &&
      (c as WebSocket).send(msg);
  });
}

// Store last trade ID per mint for WebSocket broadcasts
const lastTradeId: Map<string, string> = new Map();

function upsertCandle(
  ev: ReturnType<typeof parseTradeLog>,
  meta?: { txSig: string; slot: number }
) {
  if (!ev) return;
  const bucket = Math.floor(ev.blockTime / 60);
  const map = candleStore.get(ev.mint) ?? ({} as CandleMap);
  candleStore.set(ev.mint, map);
  lastSeen.set(ev.mint, ev.blockTime);

  const price = ev.solAmount; // lamports per trade (Market price per trade not available)
  let c = map[bucket];
  if (!c) {
    c = { o: price, h: price, l: price, c: price, v: 0n };
  }
  c.h = price > c.h ? price : c.h;
  c.l = price < c.l ? price : c.l;
  c.c = price;
  c.v += ev.solAmount;
  map[bucket] = c;
  pruneOldBuckets(ev.mint, map);

  // Broadcast candle with payload wrapper
  broadcast({
    type: "candle",
    payload: {
      bucketTs: bucket,
      o: c.o.toString(),
      h: c.h.toString(),
      l: c.l.toString(),
      c: c.c.toString(),
      v: c.v.toString(),
    },
  });

  // Broadcast trade with payload wrapper and all required fields
  broadcast({
    type: "trade",
    payload: {
      id: lastTradeId.get(ev.mint) ?? "0", // Will be updated after DB insert
      txSig: meta?.txSig ?? "unknown",
      user: "unknown", // TODO: parse from log once available
      solAmount: ev.solAmount.toString(),
      tokenAmount: ev.tokenAmount.toString(),
      feeLamports: ev.feeLamports.toString(),
      side: ev.isBuy ? "BUY" : "SELL",
      slot: meta?.slot ?? 0,
      blockTime: ev.blockTime * 1000, // Convert to milliseconds
    },
  });
}

// periodic eviction of stale mints (runs inside same process, lightweight)
// Store interval reference so it can be cleared during testing
let cleanupInterval: NodeJS.Timeout | null = null;

// Only start interval in production/development, not during tests
if (process.env.NODE_ENV !== "test") {
  cleanupInterval = setInterval(() => {
    const now = Date.now() / 1000;
    for (const [mint, ts] of lastSeen.entries()) {
      if (now - ts > MINT_TTL_SEC) {
        candleStore.delete(mint);
        lastSeen.delete(mint);
      }
    }

    // flush buckets older than 2 minutes even if no new trade arrived
    for (const [mint, map] of candleStore.entries()) {
      for (const bucketStr of Object.keys(map)) {
        const bucket = Number(bucketStr);
        if (now - bucket * 60 > 120) {
          // bucket closed >2 min ago
          const candle = map[bucket];
          if (candle) {
            void saveCandle(mint, bucket * 60, candle);
            delete map[bucket];
          }
        }
      }
    }
  }, 60_000); // every minute
}

// Export cleanup function for tests
export function stopCleanupInterval() {
  if (cleanupInterval) {
    clearInterval(cleanupInterval);
    cleanupInterval = null;
  }
}

// ----------------- util: prune old candle buckets -----------------
function pruneOldBuckets(mint: string, map: { [bucket: number]: Candle }) {
  const buckets = Object.keys(map)
    .map((n) => Number(n))
    .sort((a, b) => a - b);
  while (buckets.length > MAX_BUCKETS_PER_MINT) {
    const bucket = buckets.shift()!; // oldest
    const candle = map[bucket];
    if (candle) {
      void saveCandle(mint, bucket * 60, candle); // persist with actual start ts
      delete map[bucket];
    }
  }
}

export function startRealtimeServer(server: import("http").Server) {
  console.log("[Realtime] Binding websocket upgrade handler on /realtime");
  server.on("upgrade", (req, socket, head) => {
    if (req.url === "/realtime") {
      console.log("[Realtime] Incoming WS upgrade for /realtime");
      wss.handleUpgrade(req, socket as any, head, (ws: WebSocket) => {
        console.log("[Realtime] WS client connected");
        ws.on("close", () => console.log("[Realtime] WS client disconnected"));
        wss.emit("connection", ws, req);
      });
    } else {
      console.warn(
        `[Realtime] Rejected WS upgrade for path ${req.url ?? "unknown"}`
      );
      socket.destroy();
    }
  });

  console.log("[Realtime] Subscribing to program logs");
  connection.onLogs(
    PROGRAM_ID,
    (logs: any) => {
      console.log("[Realtime] Received program logs batch", {
        signature: logs.signature,
        slot: logs.slot,
        logCount: logs.logs?.length ?? 0,
      });
      const now = Date.now() / 1000;
      for (const l of logs.logs) {
        const ev = parseTradeLog(l, now);
        if (ev) {
          console.log("[Realtime] Trade event parsed", {
            mint: ev.mint,
            side: ev.isBuy ? "BUY" : "SELL",
            solLamports: ev.solAmount.toString(),
            tokenAmount: ev.tokenAmount.toString(),
          });

          const meta = { txSig: logs.signature, slot: logs.slot };
          upsertCandle(ev, meta);
          void saveTrade(ev, meta);
        } else {
          console.debug("[Realtime] Ignored log line", l);
        }
      }
    },
    "confirmed"
  );
}
