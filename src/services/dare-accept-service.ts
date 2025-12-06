import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  DareConfiguration,
  AcceptDareRequest,
  AcceptDareResponse,
  GetDareStateRequest,
  GetDareStateResponse,
} from "../types/dare";
import {
  validateAcceptDareRequest,
  findDareStatePDA,
} from "../utils/dare-utils";

import { BaseDareService } from "./base-dare-service";

export class DareAcceptService extends BaseDareService {
  constructor(
    connection: Connection,
    config: DareConfiguration,
    wallet: Keypair
  ) {
    super(connection, config, wallet);
  }

  /**
   * Public helper that just exposes the base implementation so that external
   * callers (e.g. REST routes) can query dare state without having to create a
   * dedicated query-only service.
   */
  async getDareState(
    request: GetDareStateRequest
  ): Promise<GetDareStateResponse> {
    return super.getDareState(request);
  }

  async acceptDare(request: AcceptDareRequest): Promise<AcceptDareResponse> {
    try {
      // Basic argument validation
      validateAcceptDareRequest(request.tokenMint, request.playerPublicKey);

      const player = new PublicKey(request.playerPublicKey);
      const tokenMint = new PublicKey(request.tokenMint);

      // Retrieve on-chain dare state for further validation & context
      const dareStateResp = await this.getDareState({
        tokenMint: request.tokenMint,
      });
      if (!dareStateResp.success || !dareStateResp.dareState) {
        throw new Error(dareStateResp.error || "Failed to fetch dare state");
      }
      const dareState = dareStateResp.dareState;

      // Ensure the feature is currently enabled in the program config
      const configPDA = await this.findActualConfigPDA();
      const configAccount = await (
        this.program.account as any
      ).configuration.fetch(configPDA);
      if (!configAccount.isEnabled) {
        throw new Error("Dare system is currently disabled");
      }

      // Validate player is not the dare creator
      if (dareState.creator === request.playerPublicKey) {
        throw new Error("Dare creator cannot accept their own dare");
      }

      // Validation rules differ for first accept versus multi-accept.
      if (request.isMultiAccept) {
        if (dareState.dareStatus !== "accepted") {
          throw new Error(
            `Dare must be "accepted" for multi-accept, current: ${dareState.dareStatus}`
          );
        }
        if (
          dareState.submitters
            .filter((s) => s !== null)
            .includes(request.playerPublicKey)
        ) {
          throw new Error("Player has already accepted this dare");
        }
        if (dareState.availableSlots === 0) {
          throw new Error("All player slots are filled");
        }
      } else {
        if (dareState.dareStatus !== "open") {
          throw new Error(
            `Dare must be "open" for first accept, current: ${dareState.dareStatus}`
          );
        }
        if (dareState.hasExpired) {
          throw new Error("Dare has expired and cannot be accepted");
        }
      }

      // Derive PDAs
      const [dareStatePDA] = await findDareStatePDA(tokenMint);
      const creator = new PublicKey(dareState.creator);

      // Choose the correct instruction
      const methodName = request.isMultiAccept
        ? "acceptDareMulti"
        : "acceptDare";
      // Build instruction
      const txBuilder = (this.program as any).methods[methodName]().accounts({
        player,
        config: configPDA,
        dareState: dareStatePDA,
        dareCreator: creator,
        tokenMint,
        systemProgram: SystemProgram.programId,
      });

      const instruction = await txBuilder.instruction();

      // Package into top-level transaction
      const transaction = new Transaction().add(instruction);
      const recent = await this.connection.getLatestBlockhash();
      transaction.recentBlockhash = recent.blockhash;
      // Backend pays transaction fee for gasless user experience
      transaction.feePayer = this.wallet.publicKey;

      const serialized = transaction
        .serialize({ requireAllSignatures: false })
        .toString("base64");

      return {
        success: true,
        transaction: serialized,
        tokenMintAddress: tokenMint.toString(),
        dareStateAddress: dareStatePDA.toString(),
        dareStatus: "accepted",
        tradeStatus: "open",
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
}
