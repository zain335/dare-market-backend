#!/usr/bin/env ts-node
/**
 * Pinata → Pinata migration using native fetch (TypeScript)
 * Usage:
 *   OLD_PINATA_JWT="..." NEW_PINATA_JWT="..." ts-node migrate-pinata.ts [--concurrency=5] [--dry-run] [--filter=substring]
 *
 * Requires Node 18+ (global fetch). If you compile with tsc, set lib to include "DOM" for fetch types.
 */

import "dotenv/config";

type PinataPinRow = {
  id?: string;
  ipfs_pin_hash: string;
  date_pinned?: string;
  metadata?: {
    name?: string;
    keyvalues?: Record<string, string>;
  };
};

type PinataPinListResponse = {
  count?: number;
  rows?: PinataPinRow[];
};

const OLD_JWT = process.env.OLD_PINATA_JWT;
const NEW_JWT = process.env.NEW_PINATA_JWT;

if (!OLD_JWT || !NEW_JWT) {
  console.error(
    "ERROR: Please set OLD_PINATA_JWT and NEW_PINATA_JWT environment variables."
  );
  process.exit(1);
}

// ---- arg parsing ----
const args = process.argv.slice(2);
const getArg = (
  name: string,
  def: string | boolean | null = null
): string | boolean | null => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  if (hit) return hit.split("=")[1];
  return args.includes(`--${name}`) ? true : def;
};

const CONCURRENCY = Math.max(
  1,
  parseInt(String(getArg("concurrency", "5")), 10)
);
const DRY_RUN = Boolean(getArg("dry-run", false));
const FILTER = String(getArg("filter", "") || "").toLowerCase();

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

class HttpError extends Error {
  status?: number;
  body?: string;
  constructor(message: string, status?: number, body?: string) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function withRetries<T>(
  fn: () => Promise<T>,
  tries = 5,
  baseDelay = 500
): Promise<T> {
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err) {
      const status = (err as HttpError)?.status;
      const retryable =
        status === 429 ||
        (typeof status === "number" && status >= 500 && status < 600) ||
        status === undefined;
      if (!retryable || i === tries - 1) throw err;
      const delay = baseDelay * Math.pow(2, i);
      console.warn(`Retrying after ${delay}ms (attempt ${i + 2}/${tries})...`);
      await sleep(delay);
    }
  }
  // should be unreachable
  throw new Error("withRetries exhausted unexpectedly");
}

/** Fetch all pinned items from OLD account */
async function fetchAllPins(): Promise<PinataPinRow[]> {
  const pageLimit = 1000;
  let pageOffset = 0;
  const rows: PinataPinRow[] = [];

  console.log("Fetching pinned items from OLD account...");
  while (true) {
    const url = `https://api.pinata.cloud/data/pinList?status=pinned&pageLimit=${pageLimit}&pageOffset=${pageOffset}`;
    const res = await withRetries(() =>
      fetch(url, { headers: { Authorization: `Bearer ${OLD_JWT}` } })
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new HttpError("Fetch pinList failed", res.status, body);
    }
    const data = (await res.json()) as PinataPinListResponse;
    const batch = data.rows ?? [];
    rows.push(...batch);
    console.log(`  fetched ${batch.length} (total ${rows.length})`);
    if (batch.length < pageLimit) break;
    pageOffset += pageLimit;
  }
  return rows;
}

/** Pin a CID to the NEW account */
async function pinToNewAccount(cid: string): Promise<void> {
  const res = await withRetries(() =>
    fetch("https://api.pinata.cloud/pinning/pinByHash", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${NEW_JWT}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ hashToPin: cid }),
    })
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new HttpError("pinByHash failed", res.status, body);
  }
}

/** Simple concurrency pool */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<(R | { error: unknown })[]> {
  const results: (R | { error: unknown })[] = new Array(items.length);
  let index = 0;

  const workers = Array.from({ length: limit }, async () => {
    while (true) {
      const current = index++;
      if (current >= items.length) break;
      try {
        results[current] = await fn(items[current], current);
      } catch (e) {
        results[current] = { error: e };
      }
    }
  });

  await Promise.all(workers);
  return results;
}

(async function main() {
  try {
    const pins = await fetchAllPins();
    if (pins.length === 0) {
      console.log("No pinned items found on the OLD account.");
      process.exit(0);
    }

    // Unique list + optional filter
    const seen = new Set<string>();
    const items = [] as { cid: string; name: string }[];

    for (const row of pins) {
      const cid = row.ipfs_pin_hash;
      const name = String(row.metadata?.name ?? "");
      const hitsFilter =
        !FILTER ||
        name.toLowerCase().includes(FILTER) ||
        cid.toLowerCase().includes(FILTER);

      if (!hitsFilter) continue;
      if (!seen.has(cid)) {
        seen.add(cid);
        items.push({ cid, name });
      }
    }

    console.log(
      `\nFound ${items.length} unique CIDs to migrate${
        FILTER ? ` (filter: "${FILTER}")` : ""
      }.`
    );

    if (DRY_RUN) {
      console.log("\nDry run — first 20 CIDs:");
      items
        // .slice(0, 20)
        .forEach((it, i) =>
          console.log(`${i + 1}. ${it.cid}${it.name ? ` (${it.name})` : ""}`)
        );
      process.exit(0);
    }

    let success = 0;
    let failed = 0;
    const start = Date.now();

    await mapWithConcurrency(items, CONCURRENCY, async ({ cid, name }, i) => {
      try {
        await pinToNewAccount(cid);
        success++;
        if ((i + 1) % 25 === 0 || success <= 5) {
          console.log(
            `[${i + 1}/${items.length}] ✅ ${cid}${name ? ` (${name})` : ""}`
          );
        }
      } catch (err) {
        failed++;
        const e = err as HttpError;
        console.error(
          `[${i + 1}/${items.length}] ❌ ${cid}${name ? ` (${name})` : ""} -> ${
            e.status ?? ""
          } ${e.body ?? e.message}`
        );
      }
    });

    const secs = ((Date.now() - start) / 1000).toFixed(1);
    console.log(
      `\nDone in ${secs}s. Success: ${success}, Failed: ${failed}, Total: ${items.length}`
    );
    if (failed > 0)
      console.log("Tip: reduce --concurrency and rerun to avoid 429s.");
  } catch (e) {
    const err = e as HttpError;
    console.error(
      `Fatal: ${err.status ? `HTTP ${err.status}` : ""} ${
        err.body ?? err.message
      }`
    );
    process.exit(1);
  }
})();
