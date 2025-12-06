import { Connection, Keypair } from "@solana/web3.js";
import { NextLevelVotingService } from "./next-level-voting-service";
import { InstantBuyService } from "./instant-buy-service";
import { DareCreationService } from "./dare-creation-service";
import { DareConfiguration } from "../types/dare";
import { prisma } from "../db/prisma-client";

/**
 * Background scheduler service for next-level dare system
 * Handles automated transitions and cleanup tasks
 */
export class NextLevelScheduler {
  private votingService: NextLevelVotingService;
  private instantBuyService: InstantBuyService;
  private dareCreationService: DareCreationService;
  private isRunning = false;
  private intervalId?: NodeJS.Timeout;

  constructor(
    connection: Connection,
    config: DareConfiguration,
    wallet: Keypair
  ) {
    this.votingService = new NextLevelVotingService(connection, config, wallet);
    this.instantBuyService = new InstantBuyService(connection, config, wallet);
    this.dareCreationService = new DareCreationService(
      connection,
      config,
      wallet
    );
  }

  /**
   * Start the background scheduler
   * @param intervalMs - How often to run checks (default: 30 seconds)
   */
  start(intervalMs: number = 30000): void {
    if (this.isRunning) {
      console.warn("[SCHEDULER] Already running");
      return;
    }

    console.log(
      `[SCHEDULER] Starting next-level scheduler (interval: ${intervalMs}ms)`
    );
    this.isRunning = true;

    // Run immediately, then on interval
    this.runScheduledTasks();
    this.intervalId = setInterval(() => {
      this.runScheduledTasks();
    }, intervalMs);
  }

  /**
   * Stop the background scheduler
   */
  stop(): void {
    if (!this.isRunning) {
      return;
    }

    console.log("[SCHEDULER] Stopping next-level scheduler");
    this.isRunning = false;

    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = undefined;
    }
  }

  /**
   * Run all scheduled tasks
   */
  private async runScheduledTasks(): Promise<void> {
    if (!this.isRunning) return;

    try {
      await Promise.all([
        this.processExpiredSessions(),
        this.processExpiredInstantBuys(),
        this.createDaresFromWinners(),
      ]);
    } catch (error) {
      console.error("[SCHEDULER] Error in scheduled tasks:", error);
    }
  }

  /**
   * Check for expired sessions and transition their states
   */
  private async processExpiredSessions(): Promise<void> {
    try {
      await this.votingService.checkExpiredSessions();
    } catch (error) {
      console.error("[SCHEDULER] Error processing expired sessions:", error);
    }
  }

  /**
   * Clean up expired instant buys
   */
  private async processExpiredInstantBuys(): Promise<void> {
    try {
      await this.instantBuyService.processExpiredInstantBuys();
    } catch (error) {
      console.error(
        "[SCHEDULER] Error processing expired instant buys:",
        error
      );
    }
  }

  /**
   * Create dares from voting session winners that haven't been processed yet
   */
  private async createDaresFromWinners(): Promise<void> {
    try {
      // This would be implemented to find WINNER_SELECTED sessions
      // and create dares from them, then mark as DARE_CREATED
      await this.processWinnerSessions();
    } catch (error) {
      console.error("[SCHEDULER] Error creating dares from winners:", error);
    }
  }

  /**
   * Process voting sessions that have winners but haven't created dares yet
   */
  private async processWinnerSessions(): Promise<void> {
    try {
      // Find sessions with winners that need dare creation
      const sessionsWithWinners = await prisma.votingSession.findMany({
        where: {
          status: "WINNER_SELECTED",
          projectFunded: true,
          winnerSubmissionId: {
            not: null,
          },
        },
      });

      for (const session of sessionsWithWinners) {
        if (!session.winnerSubmissionId) continue;
        
        const winnerSubmission = await prisma.nextLevelSubmission.findUnique({
          where: { id: session.winnerSubmissionId }
        });
        if (!winnerSubmission || !winnerSubmission.ipfsCid) continue;

        try {
          // Create dare using project wallet (since it's project funded)
          const projectWallet = process.env.PROJECT_WALLET_ADDRESS;
          if (!projectWallet) {
            console.error("[SCHEDULER] PROJECT_WALLET_ADDRESS not configured");
            continue;
          }

          const dareRequest = {
            creatorPublicKey: projectWallet,
            ipfsCid: winnerSubmission.ipfsCid,
            payoutSol: Number(winnerSubmission.proposedPayout) / 1000000000,
            openDurationHours: 48,
            isStreamOnly: winnerSubmission.isStreamOnly,
          };

          const dareResponse =
            await this.dareCreationService.createDareTransaction(dareRequest);

          if (dareResponse.success) {
            // Mark session as dare created
            await prisma.votingSession.update({
              where: { id: session.id },
              data: { status: "DARE_CREATED" },
            });

            console.log(
              `[SCHEDULER] Created dare from winner session ${session.id}: ${dareResponse.mintAddress}`
            );
          } else {
            console.error(
              `[SCHEDULER] Failed to create dare from session ${session.id}: ${dareResponse.error}`
            );
          }
        } catch (error) {
          console.error(
            `[SCHEDULER] Error processing winner session ${session.id}:`,
            error
          );
        }
      }
    } catch (error) {
      console.error('[SCHEDULER] Error in processWinnerSessions:', error);
    }
  }

  /**
   * Get scheduler status
   */
  getStatus(): { isRunning: boolean; intervalId?: NodeJS.Timeout } {
    return {
      isRunning: this.isRunning,
      intervalId: this.intervalId,
    };
  }

  /**
   * Cleanup resources
   */
  async cleanup(): Promise<void> {
    this.stop();
    await Promise.all([
      this.votingService.cleanup(),
      this.instantBuyService.cleanup(),
    ]);
  }
}

// Singleton instance for use in main application
let schedulerInstance: NextLevelScheduler | null = null;

export const getSchedulerInstance = (
  connection: Connection,
  config: DareConfiguration,
  wallet: Keypair
): NextLevelScheduler => {
  if (!schedulerInstance) {
    schedulerInstance = new NextLevelScheduler(connection, config, wallet);
  }
  return schedulerInstance;
};

export const startScheduler = (
  connection: Connection,
  config: DareConfiguration,
  wallet: Keypair
): void => {
  const scheduler = getSchedulerInstance(connection, config, wallet);
  scheduler.start();
};

export const stopScheduler = (): void => {
  if (schedulerInstance) {
    schedulerInstance.stop();
  }
};
