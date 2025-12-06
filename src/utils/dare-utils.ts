import {
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  Connection,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  PROGRAM_ID,
  CONFIG_PDA_SEED,
  DARE_STATE_SEED,
  DARE_TOKEN_VAULT_SEED,
  MIN_DURATION_SECONDS,
  MAX_DURATION_SECONDS,
  IPFS_CID_LENGTH,
  DareConfiguration,
} from "../types/dare";

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export async function validateDareCreation(
  ipfsCid: string,
  payoutLamports: bigint,
  durationSeconds: number,
  config: DareConfiguration
): Promise<void> {
  // Validate IPFS CID
  const cidBuffer = Buffer.from(ipfsCid);
  if (cidBuffer.length !== IPFS_CID_LENGTH) {
    throw new ValidationError(
      `IPFS CID must be exactly ${IPFS_CID_LENGTH} bytes`
    );
  }

  // Validate payout
  if (payoutLamports < config.darePayoutMin) {
    throw new ValidationError(
      `Payout must be at least ${config.darePayoutMin} lamports`
    );
  }
  if (payoutLamports > config.darePayoutMax) {
    throw new ValidationError(
      `Payout must not exceed ${config.darePayoutMax} lamports`
    );
  }

  // Validate duration
  if (durationSeconds < MIN_DURATION_SECONDS) {
    throw new ValidationError(
      `Duration must be at least ${MIN_DURATION_SECONDS} seconds`
    );
  }
  if (durationSeconds > MAX_DURATION_SECONDS) {
    throw new ValidationError(
      `Duration must not exceed ${MAX_DURATION_SECONDS} seconds`
    );
  }
}

export async function findConfigPDA(): Promise<[PublicKey, number]> {
  return PublicKey.findProgramAddressSync([CONFIG_PDA_SEED], PROGRAM_ID);
}

export async function findDareStatePDA(
  tokenMint: PublicKey
): Promise<[PublicKey, number]> {
  return PublicKey.findProgramAddressSync(
    [DARE_STATE_SEED, tokenMint.toBytes()],
    PROGRAM_ID
  );
}

export async function findTokenVaultPDA(
  tokenMint: PublicKey,
  dareState: PublicKey
): Promise<[PublicKey, number]> {
  return PublicKey.findProgramAddressSync(
    [DARE_TOKEN_VAULT_SEED, tokenMint.toBytes(), dareState.toBytes()],
    PROGRAM_ID
  );
}

export function findUserAssociatedTokenAccount(
  userPublicKey: PublicKey,
  tokenMint: PublicKey,
  tokenProgram: PublicKey
): PublicKey {
  return getAssociatedTokenAddressSync(
    tokenMint,
    userPublicKey,
    false,
    tokenProgram
  );
}

export function validateBuyRequest(
  buyAmount: string,
  payCap: string,
  tokenMint: string,
  userPublicKey: string
): void {
  // Validate buy amount
  const buyAmountBN = BigInt(buyAmount);
  if (buyAmountBN <= 0n) {
    throw new ValidationError("Buy amount must be greater than 0");
  }

  // Validate pay cap
  const payCapBN = BigInt(payCap);
  if (payCapBN <= 0n) {
    throw new ValidationError("Pay cap must be greater than 0");
  }

  // Validate token mint format
  try {
    new PublicKey(tokenMint);
  } catch {
    throw new ValidationError("Invalid token mint address format");
  }

  // Validate user public key format
  try {
    new PublicKey(userPublicKey);
  } catch {
    throw new ValidationError("Invalid user public key format");
  }
}

export function calculateTradingFee(
  solAmount: number,
  tradeFeeBps: number
): number {
  // Convert basis points to percentage (10000 bps = 100%)
  return (solAmount * tradeFeeBps) / 10000;
}

export function convertLamportsToSol(lamports: bigint): number {
  return Number(lamports) / 1e9;
}

export async function calculateEstimatedFees(
  connection: Connection,
  config: DareConfiguration,
  payoutSol: number
): Promise<{
  creationFee: number;
  payout: number;
  rentFees: number;
  total: number;
}> {
  // Get current rent exemption for token mint and vault
  const mintRent = await connection.getMinimumBalanceForRentExemption(82); // Token mint size
  const vaultRent = await connection.getMinimumBalanceForRentExemption(165); // Token account size

  const creationFee = 0.05; // 0.05 SOL
  const rentFees = (mintRent + vaultRent) / 1e9; // Convert lamports to SOL

  return {
    creationFee,
    payout: payoutSol,
    rentFees,
    total: creationFee + payoutSol + rentFees,
  };
}

// Convert a variable-length CID string to the fixed 65-byte array expected by
// the on-chain program. If the CID is shorter than 65 bytes we zero-pad the
// remaining bytes; if it is longer we throw.
export function convertIpfsCidToBytes(ipfsCid: string): Buffer {
  const buf = Buffer.from(ipfsCid);
  if (buf.length > IPFS_CID_LENGTH) {
    throw new ValidationError(
      `IPFS CID cannot exceed ${IPFS_CID_LENGTH} bytes`
    );
  }
  const out = Buffer.alloc(IPFS_CID_LENGTH, 0);
  buf.copy(out);
  return out;
}

export function convertHoursToSeconds(hours: number): number {
  return Math.floor(hours * 3600);
}

export function convertSolToLamports(sol: number): bigint {
  return BigInt(Math.floor(sol * 1e9));
}

export function validateAcceptDareRequest(
  tokenMint: string,
  playerPublicKey: string
): void {
  // Validate token mint format
  try {
    new PublicKey(tokenMint);
  } catch {
    throw new ValidationError("Invalid token mint address format");
  }

  // Validate player public key format
  try {
    new PublicKey(playerPublicKey);
  } catch {
    throw new ValidationError("Invalid player public key format");
  }
}

export function checkDareExpiration(
  openTimestamp: bigint,
  openDuration: bigint,
  currentTime?: bigint
): boolean {
  // Use provided time or current time
  const now = currentTime || BigInt(Math.floor(Date.now() / 1000));

  // Calculate expiration time
  const expirationTime = openTimestamp + openDuration;

  // Check if current time is past expiration
  const isExpired = now > expirationTime;

  // Debug log for verification
  console.log("[checkDareExpiration]", {
    now: now.toString(),
    openTimestamp: openTimestamp.toString(),
    openDuration: openDuration.toString(),
    expirationTime: expirationTime.toString(),
    isExpired,
    comparison: `${now.toString()} > ${expirationTime.toString()}`,
  });

  return isExpired;
}

export function isPlayerAlreadySubmitted(
  submitters: (PublicKey | null)[],
  playerKey: PublicKey
): boolean {
  return submitters.some(
    (submitter) => submitter && submitter.equals(playerKey)
  );
}

export function formatDareStatusFromAnchor(status: any): string {
  if (typeof status === "object" && status !== null) {
    const keys = Object.keys(status);
    if (keys.length === 1) {
      return keys[0];
    }
  }
  return String(status).toLowerCase();
}

export function formatTradeStatusFromAnchor(status: any): string {
  if (typeof status === "object" && status !== null) {
    const keys = Object.keys(status);
    if (keys.length === 1) {
      return keys[0];
    }
  }
  return String(status).toLowerCase();
}

export function formatSubmittersArray(submitters: any[]): (string | null)[] {
  return submitters.map((submitter) =>
    submitter ? submitter.toString() : null
  );
}

export function validateSellRequest(
  sellAmount: string,
  minOut: string,
  tokenMint: string,
  userPublicKey: string
): void {
  // Validate sell amount
  const sellAmountBN = BigInt(sellAmount);
  if (sellAmountBN <= 0n) {
    throw new ValidationError("Sell amount must be greater than 0");
  }

  // Validate minOut (can be zero but not negative)
  const minOutBN = BigInt(minOut);
  if (minOutBN < 0n) {
    throw new ValidationError("minOut cannot be negative");
  }

  // Validate token mint format
  try {
    new PublicKey(tokenMint);
  } catch {
    throw new ValidationError("Invalid token mint address format");
  }

  // Validate user public key format
  try {
    new PublicKey(userPublicKey);
  } catch {
    throw new ValidationError("Invalid user public key format");
  }
}

/**
 * Calculate tokenless dare fee based on payout and basis points
 * @param payoutLamports - Dare payout in lamports
 * @param tokenlessFeeBps - Fee in basis points (10000 bps = 100%)
 * @returns Fee amount in lamports
 */
export function calculateTokenlessFee(
  payoutLamports: bigint,
  tokenlessFeeBps: bigint
): bigint {
  // Calculate fee: (payout * bps) / 10000
  return (payoutLamports * tokenlessFeeBps) / 10000n;
}

/**
 * Calculate estimated costs for tokenless dare creation
 * @param config - Dare configuration with tokenless fee settings
 * @param payoutSol - Payout amount in SOL
 * @returns Object with fee breakdown in SOL
 */
export function calculateTokenlessTotalCost(
  config: DareConfiguration,
  payoutSol: number
): {
  tokenlessFee: number;
  payout: number;
  total: number;
} {
  const payoutLamports = convertSolToLamports(payoutSol);

  // Calculate tokenless fee if configured and not waived
  let tokenlessFee = 0;
  if (config.tokenlessFeeBps && !config.waiveCreationFeeForTokenless) {
    const feeLamports = calculateTokenlessFee(
      payoutLamports,
      config.tokenlessFeeBps
    );
    tokenlessFee = convertLamportsToSol(feeLamports);
  }

  return {
    tokenlessFee,
    payout: payoutSol,
    total: tokenlessFee + payoutSol,
  };
}
