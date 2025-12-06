import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  DareConfiguration,
  AcceptDareTokenlessRequest,
  AcceptDareTokenlessResponse,
} from "../types/dare";

import { BaseDareService } from "./base-dare-service";
import { findDareStatePDA } from "../utils/dare-utils";

export class DareTokenlessAcceptService extends BaseDareService {
  constructor(
    connection: Connection,
    config: DareConfiguration,
    wallet: Keypair
  ) {
    super(connection, config, wallet);
  }

  async acceptDareTokenless(
    request: AcceptDareTokenlessRequest
  ): Promise<AcceptDareTokenlessResponse> {
    try {
      // Validate and convert public keys
      let player: PublicKey;
      let tokenMint: PublicKey;
      let dareStatePDA: PublicKey;

      try {
        player = new PublicKey(request.playerPublicKey);
      } catch {
        throw new Error("Invalid player public key format");
      }

      // For tokenless, the external identifier provided by clients is the dare state's tokenMint.
      try {
        tokenMint = new PublicKey(request.dareStatePublicKey);
      } catch {
        throw new Error("Invalid token mint public key format");
      }

      // Fetch on-chain dare state using shared helper to avoid DB dependency
      const dareStateResp = await this.getDareState({
        tokenMint: tokenMint.toString(),
      });
      if (!dareStateResp.success || !dareStateResp.dareState) {
        throw new Error(dareStateResp.error || "Failed to fetch dare state");
      }

      const dareState = dareStateResp.dareState;

      // Validate it's a tokenless dare
      if (dareState.isTokenless !== true) {
        throw new Error(
          "This is not a tokenless dare. Use the regular accept endpoint."
        );
      }

      // Validate dare status (can be either "open" for 1st player or "accepted" for 2nd/3rd)
      if (
        dareState.dareStatus !== "open" &&
        dareState.dareStatus !== "accepted"
      ) {
        throw new Error(
          `Dare must be "open" or "accepted" to accept, current status: ${dareState.dareStatus}`
        );
      }

      // Check if dare has expired
      if (dareState.hasExpired) {
        throw new Error("Dare has expired and cannot be accepted");
      }

      // Validate player is not the dare creator
      if (dareState.creator === request.playerPublicKey) {
        throw new Error("Dare creator cannot accept their own dare");
      }

      // Check if player already accepted
      if (dareState.submitters.includes(player.toString())) {
        throw new Error("Player has already accepted this dare");
      }

      // Validate available slots
      if (dareState.availableSlots <= 0) {
        throw new Error("All player slots are filled (maximum 3 players)");
      }

      [dareStatePDA] = await findDareStatePDA(tokenMint);

      // Fetch config for validation
      const configPDA = await this.findActualConfigPDA();
      const configAccount = await (
        this.program.account as any
      ).configuration.fetch(configPDA);
      if (!configAccount.isEnabled) {
        throw new Error("Dare system is currently disabled");
      }

      const creator = new PublicKey(dareState.creator);

      // Choose instruction based on dare status
      let txBuilder;
      let instructionName: string;

      if (dareState.dareStatus === "open") {
        // First player - use acceptDareTokenless
        txBuilder = (this.program as any).methods
          .acceptDareTokenless()
          .accounts({
            player,
            config: configPDA,
            dareState: dareStatePDA,
            dareCreator: creator,
            tokenMint,
            systemProgram: SystemProgram.programId,
          });
        instructionName = "acceptDareTokenless";
      } else {
        // 2nd or 3rd player - use acceptDareTokenlessMulti
        txBuilder = (this.program as any).methods
          .acceptDareTokenlessMulti()
          .accounts({
            player,
            config: configPDA,
            dareState: dareStatePDA,
            dareCreator: creator,
            tokenMint,
            systemProgram: SystemProgram.programId,
          });
        instructionName = "acceptDareTokenlessMulti";
      }

      const instruction = await txBuilder.instruction();

      // Package into transaction
      const transaction = new Transaction().add(instruction);
      const recent = await this.connection.getLatestBlockhash();
      transaction.recentBlockhash = recent.blockhash;
      // Backend pays transaction fee for gasless user experience
      transaction.feePayer = this.wallet.publicKey;

      const serialized = transaction
        .serialize({ requireAllSignatures: false })
        .toString("base64");

      console.log(
        `[TOKENLESS-ACCEPT] Transaction built using ${instructionName}:`,
        {
          dareState: dareStatePDA.toString(),
          tokenMint: tokenMint.toString(),
          player: player.toString(),
          currentStatus: dareState.dareStatus,
          availableSlots: dareState.availableSlots,
        }
      );

      return {
        success: true,
        transaction: serialized,
        dareStateAddress: dareStatePDA.toString(),
        dareStatus: "accepted", // Will be "accepted" after any player accepts
      };
    } catch (error) {
      console.error(
        "[TOKENLESS-ACCEPT] Error accepting tokenless dare:",
        error
      );
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  /**
   * Helper to format dare status from Anchor enum
   */
  private formatDareStatus(status: any): string {
    if (typeof status === "object" && status !== null) {
      const keys = Object.keys(status);
      if (keys.length === 1) {
        return keys[0];
      }
    }
    return String(status).toLowerCase();
  }
}
