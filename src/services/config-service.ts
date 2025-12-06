import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import { AnchorProvider, Program, Wallet, BN } from "@coral-xyz/anchor";
import { PROGRAM_ID, CONFIG_PDA_SEED } from "../types/dare";

export interface BuildInitTransactionRequest {
  ownerPublicKey: string;
}

export interface BuildInitTransactionResponse {
  success: boolean;
  transaction?: string;
  configPDA?: string;
  message?: string;
  error?: string;
}

export interface GetConfigurationResponse {
  success: boolean;
  initialized: boolean;
  configPDA?: string;
  config?: {
    // Basic Status
    initialized: boolean;
    isEnabled: boolean;
    owner: string;

    // Financial Settings
    darePayoutMin: string;
    darePayoutMinSOL: number;
    darePayoutMax: string;
    darePayoutMaxSOL: number;
    creationFee: string;
    creationFeeSOL: number;
    failFee: string;
    failFeeSOL: number;

    // Fee Recipients
    feeRecipient: string;
    executor: string;

    // Token Program
    tokenProgram: string;

    // AMM/Reserve Settings
    v0: string;
    v0SOL: number;
    v1: string;
    v1Tokens: number;
    tokenPlayerPayout: string;
    tokenPlayerPayoutTokens: number;
    tokenCreatorPayout: string;
    tokenCreatorPayoutTokens: number;
    totalTokenReserved: string;
    totalTokenReservedTokens: number;

    // Migration Settings
    migrationThreshold: string;
    migrationThresholdSOL: number;
    migrationFee: string;
    migrationFeeSOL: number;

    // Trading Fees
    tradeFeeBps: string;
    tradeFeePercent: number;

    // Tokenless Dare Settings
    tokenlessDaresEnabled: boolean;
    tokenlessFeeBps: string;
    tokenlessFeePercent: number;
    waiveCreationFeeForTokenless: boolean;

    // Metadata & IPNS
    metadataAuthority: string | null;
    ipnsRoot: string | null;

    // Failure Settings
    failGracePeriod: string;
    failGracePeriodDays: number;
  };
  error?: string;
}

/**
 * Service for building program configuration initialization transactions.
 * Returns unsigned transactions for the owner to sign and submit via frontend wallet.
 */
export class ConfigService {
  private connection: Connection;
  private program: Program;

  constructor(connection: Connection) {
    this.connection = connection;

    // Load IDL for program initialization
    const idlData = require("../idl/dare_tokens.json");

    // Create a dummy wallet for read-only operations (no actual signing)
    const dummyProvider = new AnchorProvider(
      connection,
      {} as Wallet, // No wallet needed for building unsigned transactions
      AnchorProvider.defaultOptions()
    );

    this.program = new Program(idlData, dummyProvider);
  }

  /**
   * Derives the configuration PDA address
   */
  private findConfigPDA(): [PublicKey, number] {
    return PublicKey.findProgramAddressSync([CONFIG_PDA_SEED], PROGRAM_ID);
  }

  /**
   * Builds an unsigned initialization transaction for the program configuration.
   * The owner must sign and submit this transaction via their wallet.
   *
   * Configuration parameters are hardcoded based on standard deployment values:
   * - isEnabled: true
   * - darePayoutMin: 0.1 SOL
   * - darePayoutMax: 100 SOL
   * - creationFee: 0.05 SOL
   * - feeRecipient: owner.publicKey
   * - tokenProgram: Token-2022 (TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb)
   * - v0: 1 SOL (virtual reserve)
   * - v1: 1,000,000 tokens with 9 decimals (virtual reserve)
   * - metadataAuthority: null
   * - executor: owner.publicKey
   * - ipnsRoot: 65-byte array of zeros (placeholder)
   */
  async buildInitTransaction(
    request: BuildInitTransactionRequest
  ): Promise<BuildInitTransactionResponse> {
    try {
      // Validate owner public key
      let owner: PublicKey;
      try {
        owner = new PublicKey(request.ownerPublicKey);
      } catch {
        throw new Error("Invalid owner public key format");
      }

      // Derive configuration PDA
      const [configPDA] = this.findConfigPDA();

      console.log("[ConfigService] Building init transaction:", {
        owner: owner.toBase58(),
        configPDA: configPDA.toBase58(),
        programId: PROGRAM_ID.toBase58(),
      });

      // Check if config already exists
      const existingAccount = await this.connection.getAccountInfo(configPDA);
      if (existingAccount) {
        return {
          success: false,
          error: "Configuration already exists. Cannot re-initialize.",
        };
      }

      // Hardcoded configuration parameters
      const isEnabled = true;
      const darePayoutMin = new BN(0.1 * LAMPORTS_PER_SOL); // 0.1 SOL
      const darePayoutMax = new BN(100 * LAMPORTS_PER_SOL); // 100 SOL
      const creationFee = new BN(0.05 * LAMPORTS_PER_SOL); // 0.05 SOL
      const feeRecipient = owner;

      // Use Token-2022 program ID
      const TOKEN_2022_PROGRAM_ID = new PublicKey(
        "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      );
      const tokenProgram = TOKEN_2022_PROGRAM_ID;

      const v0 = new BN(1 * LAMPORTS_PER_SOL); // 1 SOL virtual reserve
      const v1 = new BN(1_000_000 * 1e9); // 1M tokens virtual reserve
      const metadataAuthority = null;
      const executor = owner;

      // 65-byte IPNS root (placeholder)
      const ipnsRoot = new Array(65).fill(0);

      console.log("[ConfigService] Configuration parameters:", {
        isEnabled,
        darePayoutMin: darePayoutMin.toString(),
        darePayoutMax: darePayoutMax.toString(),
        creationFee: creationFee.toString(),
        feeRecipient: feeRecipient.toBase58(),
        tokenProgram: tokenProgram.toBase58(),
        v0: v0.toString(),
        v1: v1.toString(),
        executor: executor.toBase58(),
      });

      // Build init instruction
      const txBuilder = (this.program as any).methods
        .init(
          isEnabled,
          darePayoutMin,
          darePayoutMax,
          creationFee,
          feeRecipient,
          tokenProgram,
          v0,
          v1,
          metadataAuthority,
          executor,
          ipnsRoot
        )
        .accounts({
          config: configPDA,
          owner: owner,
          systemProgram: SystemProgram.programId,
        });

      const initIx = await txBuilder.instruction();

      // Compose unsigned transaction
      const tx = new Transaction();
      tx.add(initIx);

      const recent = await this.connection.getLatestBlockhash();
      tx.recentBlockhash = recent.blockhash;
      tx.feePayer = owner;

      const serialized = tx
        .serialize({ requireAllSignatures: false })
        .toString("base64");

      console.log("[ConfigService] Init transaction built successfully:", {
        configPDA: configPDA.toBase58(),
        txSize: serialized.length,
      });

      return {
        success: true,
        transaction: serialized,
        configPDA: configPDA.toBase58(),
        message:
          "Init transaction created successfully. Sign and send using your wallet.",
      };
    } catch (error) {
      console.error("[ConfigService] Failed to build init transaction:", error);
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to build init transaction",
      };
    }
  }

  /**
   * Fetches and returns the current program configuration.
   * Returns initialization status and full configuration data if initialized.
   */
  async getConfiguration(): Promise<GetConfigurationResponse> {
    try {
      // Derive configuration PDA
      const [configPDA] = this.findConfigPDA();

      console.log("[ConfigService] Fetching configuration:", {
        configPDA: configPDA.toBase58(),
        programId: PROGRAM_ID.toBase58(),
      });

      // Check if config exists
      const accountInfo = await this.connection.getAccountInfo(configPDA);

      if (!accountInfo) {
        console.log("[ConfigService] Configuration not initialized");
        return {
          success: true,
          initialized: false,
          configPDA: configPDA.toBase58(),
        };
      }

      console.log("[ConfigService] Configuration account exists, fetching data");

      // Fetch configuration data
      const config = await (this.program.account as any).configuration.fetch(
        configPDA
      );

      // Parse IPNS root
      let ipnsRoot: string | null = null;
      if (config.ipnsRoot) {
        const ipnsBytes = Array.isArray(config.ipnsRoot)
          ? config.ipnsRoot
          : Array.from(config.ipnsRoot);
        const nonZeroBytes = ipnsBytes.filter((b: number) => b !== 0 && b !== null);
        if (nonZeroBytes.length > 0) {
          ipnsRoot = Buffer.from(ipnsBytes).toString("hex");
        }
      }

      // Build response with formatted data
      const response: GetConfigurationResponse = {
        success: true,
        initialized: true,
        configPDA: configPDA.toBase58(),
        config: {
          // Basic Status
          initialized: config.initialized,
          isEnabled: config.isEnabled,
          owner: config.owner.toBase58(),

          // Financial Settings
          darePayoutMin: config.darePayoutMin.toString(),
          darePayoutMinSOL: Number(config.darePayoutMin) / LAMPORTS_PER_SOL,
          darePayoutMax: config.darePayoutMax.toString(),
          darePayoutMaxSOL: Number(config.darePayoutMax) / LAMPORTS_PER_SOL,
          creationFee: config.creationFee.toString(),
          creationFeeSOL: Number(config.creationFee) / LAMPORTS_PER_SOL,
          failFee: config.failFee.toString(),
          failFeeSOL: Number(config.failFee) / LAMPORTS_PER_SOL,

          // Fee Recipients
          feeRecipient: config.feeRecipient.toBase58(),
          executor: config.executor.toBase58(),

          // Token Program
          tokenProgram: config.tokenProgram.toBase58(),

          // AMM/Reserve Settings
          v0: config.v0.toString(),
          v0SOL: Number(config.v0) / LAMPORTS_PER_SOL,
          v1: config.v1.toString(),
          v1Tokens: Number(config.v1) / 1e9,
          tokenPlayerPayout: config.tokenPlayerPayout.toString(),
          tokenPlayerPayoutTokens: Number(config.tokenPlayerPayout) / 1e9,
          tokenCreatorPayout: config.tokenCreatorPayout.toString(),
          tokenCreatorPayoutTokens: Number(config.tokenCreatorPayout) / 1e9,
          totalTokenReserved: (
            Number(config.tokenPlayerPayout) + Number(config.tokenCreatorPayout)
          ).toString(),
          totalTokenReservedTokens:
            (Number(config.tokenPlayerPayout) + Number(config.tokenCreatorPayout)) / 1e9,

          // Migration Settings
          migrationThreshold: config.migrationThreshold.toString(),
          migrationThresholdSOL: Number(config.migrationThreshold) / LAMPORTS_PER_SOL,
          migrationFee: config.migrationFee.toString(),
          migrationFeeSOL: Number(config.migrationFee) / LAMPORTS_PER_SOL,

          // Trading Fees
          tradeFeeBps: config.tradeFeeBps.toString(),
          tradeFeePercent: Number(config.tradeFeeBps) / 100,

          // Tokenless Dare Settings
          tokenlessDaresEnabled: config.tokenlessDaresEnabled !== undefined
            ? config.tokenlessDaresEnabled
            : false,
          tokenlessFeeBps: config.tokenlessFeeBps?.toString() || "0",
          tokenlessFeePercent: config.tokenlessFeeBps
            ? Number(config.tokenlessFeeBps) / 100
            : 0,
          waiveCreationFeeForTokenless: config.waiveCreationFeeForTokenless || false,

          // Metadata & IPNS
          metadataAuthority: config.metadataAuthority
            ? config.metadataAuthority.toBase58()
            : null,
          ipnsRoot,

          // Failure Settings
          failGracePeriod: config.failGracePeriod.toString(),
          failGracePeriodDays: Number(config.failGracePeriod) / (24 * 60 * 60),
        },
      };

      console.log("[ConfigService] Configuration fetched successfully");
      return response;
    } catch (error) {
      console.error("[ConfigService] Failed to fetch configuration:", error);
      return {
        success: false,
        initialized: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to fetch configuration",
      };
    }
  }
}
