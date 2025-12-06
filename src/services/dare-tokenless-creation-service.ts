import { BN } from "@coral-xyz/anchor";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  Transaction,
} from "@solana/web3.js";

import {
  CreateDareTokenlessRequest,
  CreateDareTokenlessResponse,
  DareConfiguration,
} from "../types/dare";
import {
  calculateTokenlessTotalCost,
  convertHoursToSeconds,
  convertIpfsCidToBytes,
  convertSolToLamports,
} from "../utils/dare-utils";

import { BaseDareService } from "./base-dare-service";

export class DareTokenlessCreationService extends BaseDareService {
  constructor(
    connection: Connection,
    config: DareConfiguration,
    wallet: Keypair
  ) {
    super(connection, config, wallet);
  }

  async createDareTokenlessTransaction(
    request: CreateDareTokenlessRequest
  ): Promise<CreateDareTokenlessResponse> {
    try {
      // Validate and convert creator public key
      let creator: PublicKey;
      try {
        creator = new PublicKey(request.creatorPublicKey);
      } catch {
        throw new Error("Invalid creator public key format");
      }

      const payoutLamports = convertSolToLamports(request.payoutSol);
      const durationSeconds = convertHoursToSeconds(request.openDurationHours);

      // Find the actual config PDA that exists
      const configPDA = await this.findActualConfigPDA();

      // Fetch config account to get the on-chain fee recipient and tokenless settings
      const configAccountOnChain = await (
        this.program.account as any
      ).configuration.fetch(configPDA);

      const expectedFeeRecipient =
        configAccountOnChain.feeRecipient as PublicKey;

      // Update config with tokenless settings from on-chain data
      const configWithTokenless: DareConfiguration = {
        ...this.config,
        tokenlessFeeBps: configAccountOnChain.tokenlessFeeBps
          ? BigInt(configAccountOnChain.tokenlessFeeBps.toString())
          : undefined,
        waiveCreationFeeForTokenless:
          configAccountOnChain.waiveCreationFeeForTokenless ?? false,
      };

      // Calculate estimated fees for the UI
      const estimatedFees = calculateTokenlessTotalCost(
        configWithTokenless,
        request.payoutSol
      );

      // Convert provided CID into fixed-length byte array expected by program
      const cidBuffer = convertIpfsCidToBytes(request.ipfsCid);
      const dareCidArray = Array.from(cidBuffer);

      // For tokenless dares, the IDL still requires a signer `token_mint`.
      // We generate an ephemeral keypair server-side and partially sign the tx.
      const tokenMint = Keypair.generate();

      // Build the transaction using Anchor method for createDareTokenless
      const txBuilder = (this.program.methods as any)
        .createDareTokenless(
          dareCidArray,
          new BN(payoutLamports),
          new BN(durationSeconds),
          request.isStreamOnly || false
        )
        .accounts({
          user: creator,
          config: configPDA,
          feeRecipient: expectedFeeRecipient,
          tokenMint: tokenMint.publicKey,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .signers([tokenMint]);

      const instruction = await txBuilder.instruction();

      // Retrieve derived PDAs that Anchor computed for us
      const preparedTx = await txBuilder.prepare();
      const dareStateAddress =
        preparedTx.pubkeys.dareState?.toString() || "unknown";

      // Compose the transaction
      const transaction = new Transaction();
      transaction.add(instruction);

      const recentBlockhash = await this.connection.getLatestBlockhash();
      transaction.recentBlockhash = recentBlockhash.blockhash;
      transaction.feePayer = creator;

      // Partially sign with ephemeral `tokenMint` so the client only adds the user signature
      transaction.partialSign(tokenMint);

      const serializedTransaction = transaction
        .serialize({ requireAllSignatures: false })
        .toString("base64");

      return {
        success: true,
        transaction: serializedTransaction,
        dareStateAddress,
        mintAddress: tokenMint.publicKey.toString(),
        estimatedFees,
      };
    } catch (error) {
      console.error(
        "[TOKENLESS-CREATION] Error creating tokenless dare:",
        error
      );
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
}
