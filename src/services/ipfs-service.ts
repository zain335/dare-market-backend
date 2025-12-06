import { retryWithBackoff } from "../utils/retry-utils";

/**
 * IPFS service utilities using gateway HTTP access (Pinata or public).
 * Backend safe: uses process.env for configuration.
 */

export interface IpfsMetadataResult {
  readonly metadata: unknown;
  readonly url: string;
}

/**
 * Build an IPFS gateway URL for a given CID.
 */
export function getIpfsUrl(cid: string): string {
  if (!cid) return "";
  const cleanCid = cid.replace("ipfs://", "");
  const dedicatedGateway = process.env.VITE_PINATA_GATEWAY_URL ?? "";
  const gatewayBase = dedicatedGateway.length > 0
    ? dedicatedGateway
    : "https://gateway.pinata.cloud";
  return `${gatewayBase}/ipfs/${cleanCid}`;
}

/**
 * Fetch JSON metadata from IPFS with retries and simple backoff.
 */
export async function getMetadataFromIpfs(
  cid: string,
  maxRetries: number = 3,
  baseDelayMs: number = 1000
): Promise<any> {
  if (cid.length === 0) {
    throw new Error("No CID provided");
  }
  const url = getIpfsUrl(cid);
  const metadata = await retryWithBackoff(async () => {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return (await res.json()) as unknown;
  }, maxRetries, baseDelayMs, (attempt, error) => {
    // eslint-disable-next-line no-console
    console.warn(
      `[IPFS] Retry ${attempt + 1}/${maxRetries + 1} for ${cid.slice(0, 8)}...: ${error.message}`
    );
  });

  return { metadata, url };
}


