import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { Buffer } from "buffer";
import { createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import {
  CompleteDareResponse,
  DareConfiguration,
  PROGRAM_ID,
} from "../types/dare";
import { findDareStatePDA, findUserAssociatedTokenAccount } from "../utils/dare-utils";
import { BaseDareService } from "./base-dare-service";
import { prisma } from "../db/prisma-client";
import {
  ReviewSubmissionRequest,
  ReviewSubmissionResponse,
  ReviewAction,
  SubmissionData
} from "../types/dare-submission";
import { NotificationService } from "./notification-service";
import {
  CompleteDareTokenlessRequest,
  CompleteDareTokenlessResponse
} from "../types/dare";
import { LiveStreamService } from "./live-stream-service";

export class ModeratorService extends BaseDareService {
  constructor(
    connection: Connection,
    config: DareConfiguration,
    wallet: Keypair
  ) {
    super(connection, config, wallet);
  }

  /**
   * Build a transaction that approves (or blocks) a dare during the moderation
   * phase.  The transaction is returned unsigned and base64-encoded so that the
   * moderator can inspect & sign it client-side.
   */
  async moderateDare(
    tokenMint: string,
    isApproved: boolean = true,
    moderatorKey?: PublicKey
  ): Promise<{ success: boolean; transaction?: string; error?: string }> {
    try {
      const tokenMintKey = new PublicKey(tokenMint);
      const [dareStatePDA] = await findDareStatePDA(tokenMintKey);
      const configPDA = await this.findActualConfigPDA();

      // Fetch dare & config accounts for dynamic parameters.
      const dareStateAccount = await (this.program.account as any).dare.fetch(
        dareStatePDA
      );
      const dareCreator = dareStateAccount.creator as PublicKey;

      const configAccountOnChain = await (
        this.program.account as any
      ).configuration.fetch(configPDA);
      const expectedFeeRecipient =
        configAccountOnChain.feeRecipient as PublicKey;

      const moderator = moderatorKey || this.wallet.publicKey;
      // Derive moderator config PDA
      const [moderatorConfigPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("DARE.MODERATOR"), moderator.toBytes()],
        PROGRAM_ID
      );

      const txBuilder = (this.program as any).methods
        .moderateInitial(!isApproved) // "block" flag is inverse of approval
        .accounts({
          moderator,
          config: configPDA,
          dareState: dareStatePDA,
          feeRecipient: expectedFeeRecipient,
          dareCreator,
          moderatorConfig: moderatorConfigPDA,
          tokenMint: tokenMintKey,
          systemProgram: SystemProgram.programId,
        });

      const instruction = await txBuilder.instruction();
      const transaction = new Transaction().add(instruction);
      const recent = await this.connection.getLatestBlockhash();
      transaction.recentBlockhash = recent.blockhash;
      transaction.feePayer = moderator;

      const serialized = transaction
        .serialize({ requireAllSignatures: false })
        .toString("base64");
      return { success: true, transaction: serialized };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  /**
   * Build a transaction that completes a dare, marking it as successful or failed.
   * If isSuccessful=true, fetches the winner from DareSubmission table.
   * The transaction is returned unsigned and base64-encoded so that the
   * moderator can inspect & sign it client-side.
   *
   * @param tokenMint - The dare's token mint address
   * @param isSuccessful - Whether the dare was completed successfully
   * @param moderatorKey - Optional moderator public key
   */
  async completeDare(
    tokenMint: string,
    isSuccessful: boolean,
    moderatorKey?: PublicKey
  ): Promise<CompleteDareResponse> {
    try {
      const tokenMintKey = new PublicKey(tokenMint);
      const [dareStatePDA] = await findDareStatePDA(tokenMintKey);
      const configPDA = await this.findActualConfigPDA();

      // Fetch dare & config accounts for dynamic parameters
      const dareStateAccount = await (this.program.account as any).dare.fetch(
        dareStatePDA
      );
      const dareCreator = dareStateAccount.creator as PublicKey;

      // Determine the player wallet based on success status
      let player: PublicKey | null = null;

      if (isSuccessful) {
        // For successful completion, fetch winner from DareSubmission table
        const winnerSubmission = await prisma.dareSubmission.findFirst({
          where: {
            dareMint: tokenMint,
            status: 'WINNER'
          }
        });

        if (!winnerSubmission) {
          throw new Error(
            'No winner selected for this dare. Please use the review API to select a winner first.'
          );
        }

        player = new PublicKey(winnerSubmission.submitterWallet);

        console.log('[MODERATOR] Completing dare with winner:', {
          dareMint: tokenMint,
          winnerWallet: winnerSubmission.submitterWallet,
          submissionId: winnerSubmission.id
        });
      } else {
        // For failed completion, use submitter0 (first accepted player)
        player = dareStateAccount.submitters[0] as PublicKey | null;

        if (!player) {
          throw new Error('No player found in dare state');
        }

        console.log('[MODERATOR] Marking dare as failed:', {
          dareMint: tokenMint,
          player: player.toString()
        });
      }

      const configAccountOnChain = await (
        this.program.account as any
      ).configuration.fetch(configPDA);
      const expectedFeeRecipient =
        configAccountOnChain.feeRecipient as PublicKey;

      const moderator = moderatorKey || this.wallet.publicKey;

      // Derive moderator config PDA
      const [moderatorConfigPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("DARE.MODERATOR"), moderator.toBytes()],
        PROGRAM_ID
      );

      // Derive token vault PDA
      const [tokenVaultPDA] = PublicKey.findProgramAddressSync(
        [
          Buffer.from("DARE.TOKEN_VAULT"),
          tokenMintKey.toBytes(),
          dareStatePDA.toBytes(),
        ],
        PROGRAM_ID
      );

      const txBuilder = (this.program as any).methods
        .completeDare(isSuccessful)
        .accounts({
          moderator,
          config: configPDA,
          dareState: dareStatePDA,
          dareCreator,
          player,
          feeRecipient: expectedFeeRecipient,
          moderatorConfig: moderatorConfigPDA,
          tokenMint: tokenMintKey,
          tokenProgram: configAccountOnChain.tokenProgram,
          tokenVaultPda: tokenVaultPDA,
          systemProgram: SystemProgram.programId,
        });

      const instruction = await txBuilder.instruction();

      // Get token program from config
      const tokenProgram = configAccountOnChain.tokenProgram as PublicKey;

      // Derive ATAs for creator and player
      const creatorAta = findUserAssociatedTokenAccount(
        dareCreator,
        tokenMintKey,
        tokenProgram
      );

      const playerAta = findUserAssociatedTokenAccount(
        player,
        tokenMintKey,
        tokenProgram
      );

      console.log('[MODERATOR] Creating ATAs if needed:', {
        creatorAta: creatorAta.toString(),
        playerAta: playerAta.toString(),
        tokenMint: tokenMintKey.toString(),
        tokenProgram: tokenProgram.toString()
      });

      // Create idempotent ATA instructions (no-op if already exists)
      const creatorAtaIx = createAssociatedTokenAccountIdempotentInstruction(
        moderator,      // payer
        creatorAta,     // ATA address
        dareCreator,    // owner
        tokenMintKey,   // mint
        tokenProgram    // token program
      );

      const playerAtaIx = createAssociatedTokenAccountIdempotentInstruction(
        moderator,      // payer
        playerAta,      // ATA address
        player,         // owner
        tokenMintKey,   // mint
        tokenProgram    // token program
      );

      // Build transaction with ATA instructions BEFORE completeDare
      const transaction = new Transaction();
      transaction.add(creatorAtaIx, playerAtaIx, instruction);

      const recent = await this.connection.getLatestBlockhash();
      transaction.recentBlockhash = recent.blockhash;
      transaction.feePayer = moderator;

      const serialized = transaction
        .serialize({ requireAllSignatures: false })
        .toString("base64");

      return {
        success: true,
        transaction: serialized,
        tokenMintAddress: tokenMintKey.toString(),
        dareStateAddress: dareStatePDA.toString(),
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  /**
   * Build a transaction that completes a tokenless dare, marking it as successful or failed.
   * For tokenless dares, payouts are in SOL directly (no tokens involved).
   * The transaction is returned unsigned and base64-encoded so that the
   * moderator can inspect & sign it client-side.
   *
   * @param request - Contains dareStatePublicKey, player, isSuccessful, and optional moderatorPublicKey
   */
  async completeDareTokenless(
    request: CompleteDareTokenlessRequest
  ): Promise<CompleteDareTokenlessResponse> {
    try {
      // For tokenless, the incoming identifier should be the tokenMint.
      // Derive the dareState PDA from seeds ["DARE.STATE", tokenMint].
      const tokenMintKey = new PublicKey(request.dareStatePublicKey);
      const [dareStatePDA] = await findDareStatePDA(tokenMintKey);
      const configPDA = await this.findActualConfigPDA();

      // Fetch config account to get the on-chain fee recipient
      const configAccountOnChain = await (
        this.program.account as any
      ).configuration.fetch(configPDA);
      const expectedFeeRecipient =
        configAccountOnChain.feeRecipient as PublicKey;

      // Fetch dare account to verify it's tokenless and get necessary data
      const dareStateAccount = await (this.program.account as any).dare.fetch(
        dareStatePDA
      );

      if (!dareStateAccount.isTokenless) {
        throw new Error(
          'This is not a tokenless dare. Use the regular complete endpoint.'
        );
      }

      const dareCreator = dareStateAccount.creator as PublicKey;

      // Validate that the provided player is in the dare's submitters array
      const player = new PublicKey(request.player);
      const submitters = dareStateAccount.submitters as (PublicKey | null)[];

      const isValidPlayer = submitters.some(
        (submitter) => submitter && submitter.toString() === player.toString()
      );

      if (!isValidPlayer) {
        throw new Error(
          `Provided player ${player.toString()} is not one of the accepted players in this dare. Valid players: ${submitters
            .filter((s) => s !== null)
            .map((s) => s?.toString())
            .join(", ")}`
        );
      }

      console.log('[MODERATOR-TOKENLESS] Completing dare:', {
        dareState: dareStatePDA.toString(),
        isSuccessful: request.isSuccessful,
        player: player.toString(),
        allSubmitters: submitters
          .filter((s) => s !== null)
          .map((s) => s?.toString())
      });

      const moderator = request.moderatorPublicKey
        ? new PublicKey(request.moderatorPublicKey)
        : this.wallet.publicKey;

      // Derive moderator config PDA
      const [moderatorConfigPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("DARE.MODERATOR"), moderator.toBytes()],
        PROGRAM_ID
      );

      // Build transaction using completeDareTokenless instruction
      const txBuilder = (this.program as any).methods
        .completeDareTokenless(request.isSuccessful)
        .accounts({
          moderator,
          config: configPDA,
          dareState: dareStatePDA,
          dareCreator,
          player,
          feeRecipient: expectedFeeRecipient,
          moderatorConfig: moderatorConfigPDA,
          tokenMint: tokenMintKey,
          systemProgram: SystemProgram.programId,
        });

      const instruction = await txBuilder.instruction();
      const transaction = new Transaction().add(instruction);

      const recent = await this.connection.getLatestBlockhash();
      transaction.recentBlockhash = recent.blockhash;
      transaction.feePayer = moderator;

      const serialized = transaction
        .serialize({ requireAllSignatures: false })
        .toString("base64");

      return {
        success: true,
        transaction: serialized,
        dareStateAddress: dareStatePDA.toString(),
        playerPublicKey: player.toString(),
      };
    } catch (error) {
      console.error('[MODERATOR-TOKENLESS] Error completing tokenless dare:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  /**
   * Check if a specific moderator is initialized and enabled in the contract
   */
  async getModeratorStatus(moderatorPublicKey: PublicKey): Promise<{
    success: boolean;
    isInitialized: boolean;
    isEnabled?: boolean;
    moderatorAddress?: string;
    moderatorConfigPDA?: string;
    error?: string;
  }> {
    try {
      // Derive moderator config PDA using the same seeds as the contract
      const [moderatorConfigPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("DARE.MODERATOR"), moderatorPublicKey.toBytes()],
        PROGRAM_ID
      );

      try {
        // Try to fetch the moderator state account
        const moderatorAccount = await (
          this.program.account as any
        ).moderatorState.fetch(moderatorConfigPDA);

        return {
          success: true,
          isInitialized: true,
          isEnabled: moderatorAccount.isEnabled as boolean,
          moderatorAddress: moderatorPublicKey.toString(),
          moderatorConfigPDA: moderatorConfigPDA.toString(),
        };
      } catch (accountError) {
        // If account doesn't exist, moderator is not initialized
        if (
          accountError instanceof Error &&
          (accountError.message.includes("Account does not exist") ||
            accountError.message.includes("Invalid account discriminator") ||
            accountError.message.includes("could not find account"))
        ) {
          return {
            success: true,
            isInitialized: false,
            moderatorAddress: moderatorPublicKey.toString(),
            moderatorConfigPDA: moderatorConfigPDA.toString(),
          };
        }
        throw accountError;
      }
    } catch (error) {
      return {
        success: false,
        isInitialized: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  /**
   * Generates a transaction that adds the given public key as a moderator for
   * the program.
   */
  async initializeModerator(
    moderatorPublicKey?: PublicKey
  ): Promise<{ success: boolean; transaction?: string; error?: string }> {
    try {
      const moderator = moderatorPublicKey || this.wallet.publicKey;
      const configPDA = await this.findActualConfigPDA();
      const configAccount = await (
        this.program.account as any
      ).configuration.fetch(configPDA);
      const owner = configAccount.owner as PublicKey;

      const [moderatorConfigPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("DARE.MODERATOR"), moderator.toBytes()],
        PROGRAM_ID
      );

      const txBuilder = (this.program as any).methods
        .updateModerator(true)
        .accounts({
          owner,
          moderator,
          config: configPDA,
          moderatorConfig: moderatorConfigPDA,
          systemProgram: SystemProgram.programId,
        });

      const instruction = await txBuilder.instruction();
      const transaction = new Transaction().add(instruction);
      const recent = await this.connection.getLatestBlockhash();
      transaction.recentBlockhash = recent.blockhash;
      transaction.feePayer = owner;

      const serialized = transaction
        .serialize({ requireAllSignatures: false })
        .toString("base64");
      return { success: true, transaction: serialized };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  /**
   * Build a transaction that fails an expired dare using the fail_dare_by_time instruction.
   * Anyone can call this after the dare has expired (open_timestamp + open_duration < current_time).
   * The transaction is returned unsigned and base64-encoded so that the
   * moderator can inspect & sign it client-side.
   *
   * @param tokenMint - Optional token mint address (for tokenized dares)
   * @param dareStatePublicKey - Optional dare state PDA (for tokenless dares)
   * @param moderatorKey - Optional moderator public key
   */
  async failDareByTime(
    tokenMint?: string,
    dareStatePublicKey?: string,
    moderatorKey?: PublicKey
  ): Promise<{ success: boolean; transaction?: string; dareStateAddress?: string; tokenMint?: string; error?: string }> {
    try {
      // Validate that exactly one identifier is provided
      if ((tokenMint && dareStatePublicKey) || (!tokenMint && !dareStatePublicKey)) {
        throw new Error('Must provide exactly one of: tokenMint or dareStatePublicKey');
      }

      let dareStatePDA: PublicKey;
      let tokenMintKey: PublicKey;

      if (tokenMint) {
        // Tokenized dare: derive dare state PDA from token mint
        tokenMintKey = new PublicKey(tokenMint);
        [dareStatePDA] = await findDareStatePDA(tokenMintKey);
      } else {
        // Tokenless dare: token mint IS the dare state identifier
        // Derive dare state PDA using the dareStatePublicKey as token mint
        tokenMintKey = new PublicKey(dareStatePublicKey!);
        [dareStatePDA] = await findDareStatePDA(tokenMintKey);
      }

      const configPDA = await this.findActualConfigPDA();

      // Fetch dare state account to get creator and verify dare can be failed by time
      const dareStateAccount = await (this.program.account as any).dare.fetch(
        dareStatePDA
      );
      const dareCreator = dareStateAccount.creator as PublicKey;

      // Fetch config account to get fee recipient
      const configAccountOnChain = await (
        this.program.account as any
      ).configuration.fetch(configPDA);
      const expectedFeeRecipient = configAccountOnChain.feeRecipient as PublicKey;

      const user = moderatorKey || this.wallet.publicKey;

      // Build transaction using fail_dare_by_time instruction
      const txBuilder = (this.program as any).methods
        .failDareByTime()
        .accounts({
          user,
          config: configPDA,
          dareState: dareStatePDA,
          tokenMint: tokenMintKey,
          feeRecipient: expectedFeeRecipient,
          creator: dareCreator,
          systemProgram: SystemProgram.programId,
        });

      const instruction = await txBuilder.instruction();
      const transaction = new Transaction().add(instruction);

      const recent = await this.connection.getLatestBlockhash();
      transaction.recentBlockhash = recent.blockhash;
      transaction.feePayer = user;

      const serialized = transaction
        .serialize({ requireAllSignatures: false })
        .toString("base64");

      return {
        success: true,
        transaction: serialized,
        dareStateAddress: dareStatePDA.toString(),
        tokenMint: tokenMintKey.toString(),
      };
    } catch (error) {
      console.error('[MODERATOR] Error building fail_dare_by_time transaction:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  /**
   * Review a dare submission (approve, reject, or select as winner)
   * DB-only operation - does not generate blockchain transactions
   */
  async reviewSubmission(request: ReviewSubmissionRequest): Promise<ReviewSubmissionResponse> {
    try {
      // Validate moderator wallet
      try {
        new PublicKey(request.moderatorWallet);
      } catch {
        return { success: false, error: 'Invalid moderator wallet address' };
      }

      // Fetch the submission
      const submission = await prisma.dareSubmission.findUnique({
        where: { id: request.submissionId }
      });

      if (!submission) {
        return { success: false, error: 'Submission not found' };
      }

      // Validate action
      if (!['APPROVE', 'REJECT', 'SELECT_WINNER'].includes(request.action)) {
        return { success: false, error: 'Invalid action' };
      }

      // Handle SELECT_WINNER action - DB only
      if (request.action === 'SELECT_WINNER') {
        // Mark this submission as winner
        const updatedSubmission = await prisma.dareSubmission.update({
          where: { id: request.submissionId },
          data: {
            status: 'WINNER',
            reviewedBy: request.moderatorWallet,
            reviewedAt: new Date(),
            moderatorNotes: request.notes || null
          }
        });


        // Mark all other submissions for this dare as rejected
        await prisma.dareSubmission.updateMany({
          where: {
            dareMint: submission.dareMint,
            id: { not: request.submissionId },
            status: { in: ['PENDING', 'APPROVED'] }
          },
          data: {
            status: 'REJECTED',
            reviewedBy: request.moderatorWallet,
            reviewedAt: new Date(),
            moderatorNotes: 'Another submission was selected as winner'
          }
        });

        // Send notifications
        const notificationService = new NotificationService();

        // Fetch dare creator
        const dare = await prisma.dare.findUnique({
          where: { mint: submission.dareMint },
          select: { creator: true }
        });

        // Notify winner
        notificationService.createNotification({
          wallet: submission.submitterWallet,
          type: 'WINNER_SELECTED_SUBMITTER',
          dareMint: submission.dareMint,
          remarks: `Your submission was selected as winner for dare ${submission.dareMint}.`
        }).catch(err => console.error('[MODERATOR] Failed to notify winner:', err));

        // Notify creator
        if (dare) {
          notificationService.createNotification({
            wallet: dare.creator,
            type: 'WINNER_SELECTED_CREATOR',
            dareMint: submission.dareMint,
            remarks: `A winner was selected for your dare ${submission.dareMint}.`
          }).catch(err => console.error('[MODERATOR] Failed to notify creator:', err));
        }



        const submissionData: SubmissionData = {
          id: updatedSubmission.id,
          dareMint: updatedSubmission.dareMint,
          submitterWallet: updatedSubmission.submitterWallet,
          submitterSlot: updatedSubmission.submitterSlot,
          proofUrl: updatedSubmission.proofUrl,
          proofIpfsCid: updatedSubmission.proofIpfsCid,
          description: updatedSubmission.description,
          status: updatedSubmission.status as 'PENDING' | 'APPROVED' | 'REJECTED' | 'WINNER',
          moderatorNotes: updatedSubmission.moderatorNotes,
          reviewedBy: updatedSubmission.reviewedBy,
          reviewedAt: updatedSubmission.reviewedAt,
          isVoided: updatedSubmission.isVoided,
          nextLevelConsent: updatedSubmission.nextLevelConsent,
          submittedAt: updatedSubmission.submittedAt,
          updatedAt: updatedSubmission.updatedAt
        };

        console.log('[MODERATOR] Winner selected:', {
          submissionId: request.submissionId,
          dareMint: submission.dareMint,
          winnerWallet: submission.submitterWallet
        });

        return {
          success: true,
          submission: submissionData
        };
      }

      // Handle APPROVE or REJECT actions
      const newStatus = request.action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      const isVoided = request.isVoided === true;

      const updatedSubmission = await prisma.dareSubmission.update({
        where: { id: request.submissionId },
        data: {
          status: newStatus,
          reviewedBy: request.moderatorWallet,
          reviewedAt: new Date(),
          moderatorNotes: request.notes || null,
          isVoided: isVoided
        }
      });

      // If submission is rejected, also reject the associated stream
      if (request.action === 'REJECT') {
        try {
          const activeStream = await prisma.liveStream.findFirst({
            where: {
              dareMint: submission.dareMint,
              playerWallet: submission.submitterWallet,
              active: true
            }
          });

          if (activeStream) {
            await prisma.liveStream.update({
              where: { id: activeStream.id },
              data: {
                isRejected: true,
                active: false,
                rejectedAt: new Date(),
                rejectedBy: request.moderatorWallet
              }
            });

            console.log('[MODERATOR] Stream rejected along with submission:', {
              muxId: activeStream.muxId,
              dareMint: submission.dareMint,
              playerWallet: submission.submitterWallet
            });

            // Close the Mux stream if it's still live
            if (activeStream.streamType !== 'upload') {
              const liveStreamService = new LiveStreamService();
              await liveStreamService.closeStream(activeStream.muxId);
            }
          }
        } catch (streamError) {
          // Log the error but don't fail the submission review
          console.error('[MODERATOR] Error rejecting stream:', streamError);
        }
      }

      // Send notifications
      const notificationService = new NotificationService();

      // Fetch dare creator
      const dare = await prisma.dare.findUnique({
        where: { mint: submission.dareMint },
        select: { creator: true }
      });

      // Notify submitter based on action and isVoided status
      if (request.action === 'APPROVE') {
        // Approval notification
        notificationService.createNotification({
          wallet: submission.submitterWallet,
          type: 'SUBMISSION_APPROVED_SUBMITTER',
          dareMint: submission.dareMint,
          remarks: `Your submission for dare ${submission.dareMint} was approved.`
        }).catch(err => console.error('[MODERATOR] Failed to notify submitter:', err));

        // Notify creator
        if (dare) {
          notificationService.createNotification({
            wallet: dare.creator,
            type: 'SUBMISSION_APPROVED_CREATOR',
            dareMint: submission.dareMint,
            remarks: `A submission for your dare ${submission.dareMint} was approved.`
          }).catch(err => console.error('[MODERATOR] Failed to notify creator:', err));
        }
      } else if (request.action === 'REJECT') {
        if (isVoided) {
          // Voided notification (rejected + deleted)
          const reason = request.notes || 'policy violation';
          notificationService.createNotification({
            wallet: submission.submitterWallet,
            type: 'SUBMISSION_VOIDED_SUBMITTER',
            dareMint: submission.dareMint,
            remarks: `Your submission for dare ${submission.dareMint} was removed. Slot is open again.`
          }).catch(err => console.error('[MODERATOR] Failed to notify submitter:', err));

          // Notify creator about void
          if (dare) {
            notificationService.createNotification({
              wallet: dare.creator,
              type: 'SUBMISSION_VOIDED_CREATOR',
              dareMint: submission.dareMint,
              remarks: `A submission for your dare ${submission.dareMint} was removed. Slot is open again.`
            }).catch(err => console.error('[MODERATOR] Failed to notify creator:', err));
          }
        } else {
          // Regular rejection notification
          const notesText = request.notes ? ` ${request.notes}` : '';
          notificationService.createNotification({
            wallet: submission.submitterWallet,
            type: 'SUBMISSION_REJECTED_SUBMITTER',
            dareMint: submission.dareMint,
            remarks: `Your submission for dare ${submission.dareMint} was rejected.${notesText}`
          }).catch(err => console.error('[MODERATOR] Failed to notify submitter:', err));

          // Notify creator
          if (dare) {
            notificationService.createNotification({
              wallet: dare.creator,
              type: 'SUBMISSION_REJECTED_CREATOR',
              dareMint: submission.dareMint,
              remarks: `A submission for your dare ${submission.dareMint} was rejected.`
            }).catch(err => console.error('[MODERATOR] Failed to notify creator:', err));
          }
        }
      }

      const submissionData: SubmissionData = {
        id: updatedSubmission.id,
        dareMint: updatedSubmission.dareMint,
        submitterWallet: updatedSubmission.submitterWallet,
        submitterSlot: updatedSubmission.submitterSlot,
        proofUrl: updatedSubmission.proofUrl,
        proofIpfsCid: updatedSubmission.proofIpfsCid,
        description: updatedSubmission.description,
        status: updatedSubmission.status as 'PENDING' | 'APPROVED' | 'REJECTED' | 'WINNER',
        moderatorNotes: updatedSubmission.moderatorNotes,
        reviewedBy: updatedSubmission.reviewedBy,
        reviewedAt: updatedSubmission.reviewedAt,
        isVoided: updatedSubmission.isVoided,
        nextLevelConsent: updatedSubmission.nextLevelConsent,
        submittedAt: updatedSubmission.submittedAt,
        updatedAt: updatedSubmission.updatedAt
      };

      console.log(`[MODERATOR] Submission ${request.action.toLowerCase()}d:`, {
        submissionId: request.submissionId,
        dareMint: submission.dareMint,
        status: newStatus,
        isVoided: isVoided
      });

      return {
        success: true,
        submission: submissionData
      };

    } catch (error) {
      console.error('[MODERATOR] Error reviewing submission:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to review submission'
      };
    }
  }
}
