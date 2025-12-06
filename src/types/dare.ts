import { PublicKey } from "@solana/web3.js";

export interface CreateDareRequest {
  creatorPublicKey: string; // User's wallet address
  ipfsCid: string; // IPFS CID of dare content
  payoutSol: number; // Payout in SOL
  openDurationHours: number; // Duration in hours
  isStreamOnly: boolean; // Whether the dare is only stream type
}

export interface CreateDareResponse {
  success: boolean;
  transaction?: string; // Base64 serialized transaction
  mintAddress?: string; // New token mint address
  dareStateAddress?: string; // Dare state PDA address
  mintKeypair?: string; // JSON stringified mint keypair (FOR TESTING ONLY)
  estimatedFees?: {
    creationFee: number; // In SOL
    payout: number; // In SOL
    rentFees: number; // In SOL
    total: number; // In SOL
  };
  error?: string;
}

export interface CreateDareTokenlessRequest {
  creatorPublicKey: string; // User's wallet address
  ipfsCid: string; // IPFS CID of dare content
  payoutSol: number; // Payout in SOL
  openDurationHours: number; // Duration in hours
  isStreamOnly: boolean; // Whether the dare is only stream type
}

export interface CreateDareTokenlessResponse {
  success: boolean;
  transaction?: string; // Base64 serialized transaction
  dareStateAddress?: string; // Dare state PDA address
  mintAddress?: string;
  estimatedFees?: {
    tokenlessFee: number; // Tokenless fee in SOL (if not waived)
    payout: number; // Payout in SOL
    total: number; // Total SOL cost
  };
  error?: string;
}

export interface InitializeResponse {
  success: boolean;
  transactionSignature?: string; // Transaction signature of init
  configAddress?: string; // Config PDA address
  error?: string;
}

export interface DareConfiguration {
  feeRecipient: PublicKey;
  tokenProgram: PublicKey;
  darePayoutMin: bigint;
  darePayoutMax: bigint;
  tokenlessFeeBps?: bigint;
  waiveCreationFeeForTokenless?: boolean;
}

export interface BuyTokenRequest {
  tokenMint: string; // Token mint address to buy from
  buyAmount: string; // Amount of tokens to buy (u64 as string)
  payCap: string; // Maximum SOL willing to spend (u64 as string)
  userPublicKey: string; // Buyer's wallet address
}

export interface BuyTokenResponse {
  success: boolean;
  transaction?: string; // Base64 serialized transaction
  tokenMintAddress?: string; // Token mint address
  dareStateAddress?: string; // Dare state PDA address
  userAtaAddress?: string; // User's associated token account
  estimatedCosts?: {
    tokensRequested: string; // Tokens to buy (u64 as string)
    solRequired: number; // SOL needed for purchase
    tradingFee: number; // Trading fee in SOL
    total: number; // Total SOL cost
  };
  error?: string;
}

export interface AcceptDareRequest {
  playerPublicKey: string; // Player accepting the dare
  tokenMint: string; // Token mint address of the dare
  isMultiAccept?: boolean; // Whether this is a multi-accept (2nd/3rd player)
}

export interface AcceptDareResponse {
  success: boolean;
  transaction?: string; // Base64 serialized transaction
  tokenMintAddress?: string; // Token mint address
  dareStateAddress?: string; // Dare state PDA address
  dareStatus?: string; // Updated dare status
  tradeStatus?: string; // Updated trade status
  error?: string;
}

export interface AcceptDareTokenlessRequest {
  playerPublicKey: string; // Player accepting the dare
  dareStatePublicKey: string; // Dare state PDA address (no token mint for tokenless)
}

export interface AcceptDareTokenlessResponse {
  success: boolean;
  transaction?: string; // Base64 serialized transaction
  dareStateAddress?: string; // Dare state PDA address
  dareStatus?: string; // Updated dare status
  error?: string;
}

export interface GetDareStateRequest {
  tokenMint: string; // Token mint address to query
}

export interface GetDareStateResponse {
  success: boolean;
  dareState?: {
    creator: string;
    payoutAmount: string;
    dareStatus: string;
    tradeStatus: string;
    tokenProgram: string;
    createdAt: string;
    isBlocked: boolean;
    tokenMint: string;
    submitters: (string | null)[];
    openTimestamp: string;
    openDuration: string;
    hasExpired: boolean;
    availableSlots: number;
    isTokenless?: boolean;
    submissions?: {
      id: string;
      dareMint: string;
      submitterWallet: string;
      submitterSlot: number;
      proofUrl?: string;
      proofIpfsCid?: string;
      description?: string;
      status: string;
      moderatorNotes?: string;
      reviewedBy?: string;
      reviewedAt?: string;
      submittedAt: string;
      updatedAt: string;
    }[];
    dbDare?: {
      ipfsCid: string | null;
      hasActiveStream: boolean;
      streamData?: {
        muxId: string;
        playbackId: string;
        streamKey: string;
        isActive: boolean;
        mux: {
          id: string;
          playbackId: string;
        };
        livepeer: {
          streamKey: string;
        };
      } | null;
    } | null;
  };
  error?: string;
}

export interface SellTokenRequest {
  tokenMint: string; // Token mint address to sell to
  sellAmount: string; // Amount of tokens to sell (u64 as string)
  minOut: string; // Minimum SOL expected out (u64 as string) to protect slippage
  userPublicKey: string; // Seller's wallet address
}

export interface SellTokenResponse {
  success: boolean;
  transaction?: string;
  tokenMintAddress?: string;
  dareStateAddress?: string;
  userAtaAddress?: string;
  estimatedReturn?: {
    tokensToSell: string;
    solBaseOut: number;
    tradingFee: number;
    solOutAfterFee: number;
  };
  error?: string;
}

export interface WithdrawDareRequest {
  tokenMint: string; // Token mint address of the dare
  ownerPublicKey: string; // Owner (creator) wallet address
}

export interface WithdrawDareResponse {
  success: boolean;
  transaction?: string; // Base64 serialized transaction
  tokenMintAddress?: string; // Token mint address
  dareStateAddress?: string; // Dare state PDA address
  ownerAtaAddress?: string; // Owner's associated token account
  error?: string;
}

export interface CompleteDareRequest {
  tokenMint: string; // Token mint address of the dare
  isSuccessful: boolean; // Whether the dare was completed successfully
  moderatorPublicKey?: string; // Moderator wallet address (optional)
}

export interface CompleteDareResponse {
  success: boolean;
  transaction?: string; // Base64 serialized transaction
  tokenMintAddress?: string; // Token mint address
  dareStateAddress?: string; // Dare state PDA address
  error?: string;
}

export interface CompleteDareTokenlessRequest {
  dareStatePublicKey: string; // Dare state PDA address
  player: string; // Player wallet address (must be one of the accepted players)
  isSuccessful: boolean; // Whether the dare was completed successfully
  moderatorPublicKey?: string; // Moderator wallet address (optional)
}

export interface CompleteDareTokenlessResponse {
  success: boolean;
  transaction?: string; // Base64 serialized transaction
  dareStateAddress?: string; // Dare state PDA address
  playerPublicKey?: string; // Player/submitter wallet address used in the transaction
  error?: string;
}

// Constants used in the program
export const PROGRAM_ID = new PublicKey(
  process.env.PROGRAM_ID ?? "3xo1YVjriXq4PXRZwZFboVD6VTGDqRG21Tuyjf7S9FM9"
);
export const CONFIG_PDA_SEED = Buffer.from("DARE.CONFIG");
export const DARE_STATE_SEED = Buffer.from("DARE.STATE");
export const DARE_TOKEN_VAULT_SEED = Buffer.from("DARE.TOKEN_VAULT");

// Validation constants
export const MIN_DURATION_SECONDS = 3600; // 1 hour
export const MAX_DURATION_SECONDS = 172800; // 48 hours
export const IPFS_CID_LENGTH = 65;

// Dare status enums for easier reference
export enum DareStatus {
  UNVERIFIED = "unverified",
  CENSORED = "censored",
  OPEN = "open",
  ACCEPTED = "accepted",
  COMPLETED = "completed",
  FAILED = "failed",
  WITHDRAWN = "withdrawn",
}

export enum DareTradeStatus {
  CLOSED = "closed",
  OPEN = "open",
  MIGRATION_REQUIRED = "migrationRequired",
  MIGRATED = "migrated",
  BANNED = "banned",
  WITHDRAWN = "withdrawn",
}
