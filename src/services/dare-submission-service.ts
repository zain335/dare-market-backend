import { PublicKey } from "@solana/web3.js";
import { prisma } from "../db/prisma-client";
import {
  SubmitDareRequest,
  SubmitDareResponse,
  GetSubmissionsRequest,
  GetSubmissionsResponse,
  SubmissionData,
  SubmissionStatus,
} from "../types/dare-submission";
import { DareStatus } from "../types/dare";
import { LiveStreamService } from "./live-stream-service";

export class DareSubmissionService {
  private liveStreamService: LiveStreamService;

  constructor() {
    this.liveStreamService = new LiveStreamService();
  }

  /**
   * Submit a dare completion by a player
   */
  async submitDareCompletion(
    request: SubmitDareRequest
  ): Promise<SubmitDareResponse> {
    try {
      // Validate request
      this.validateSubmitRequest(request);

      // Validate wallet format
      try {
        new PublicKey(request.submitterWallet);
      } catch {
        return { success: false, error: "Invalid submitter wallet address" };
      }

      // Validate token mint format
      try {
        new PublicKey(request.dareMint);
      } catch {
        return { success: false, error: "Invalid dare mint address" };
      }

      // Check if dare exists and is in accepted status
      const dare = await prisma.dare.findUnique({
        where: { mint: request.dareMint },
      });

      if (!dare) {
        return { success: false, error: "Dare not found" };
      }

      if (dare.status !== "accepted") {
        return {
          success: false,
          error: `Dare must be in "accepted" status to submit. Current status: ${dare.status}`,
        };
      }

      // Check if submitter is one of the accepted players
      const submitters = [dare.submitter0, dare.submitter1, dare.submitter2];
      const submitterSlot = submitters.indexOf(request.submitterWallet);

      if (submitterSlot === -1) {
        return {
          success: false,
          error: "Wallet is not an accepted player for this dare",
        };
      }

      // Check for duplicate submission
      const existingSubmission = await prisma.dareSubmission.findUnique({
        where: {
          dareMint_submitterWallet: {
            dareMint: request.dareMint,
            submitterWallet: request.submitterWallet,
          },
        },
      });

      if (existingSubmission) {
        return {
          success: false,
          error: "You have already submitted a completion for this dare",
        };
      }

      // Create the submission
      const submission = await prisma.dareSubmission.create({
        data: {
          dareMint: request.dareMint,
          submitterWallet: request.submitterWallet,
          submitterSlot,
          proofUrl: request.proofUrl || null,
          proofIpfsCid: request.proofIpfsCid || null,
          description: request.description || null,
          status: "PENDING",
          nextLevelConsent: request.nextLevelConsent ?? false,
        },
      });

      // Close the active Mux stream for this specific player (by their slot)
      // This is done after successful submission to ensure the submission is recorded
      // even if stream closure fails. Other players' streams remain active.
      try {
        console.log(
          `[DareSubmissionService] Closing stream for dare: ${request.dareMint}, player wallet: ${request.submitterWallet}`
        );
        const streamClosureResult =
          await this.liveStreamService.closeStreamByWallet(
            request.dareMint,
            request.submitterWallet
          );

        if (streamClosureResult.success) {
          console.log(
            `[DareSubmissionService] Successfully closed stream for dare: ${request.dareMint}, wallet: ${request.submitterWallet}`
          );
        } else {
          console.warn(
            `[DareSubmissionService] Failed to close stream for dare ${request.dareMint}, wallet ${request.submitterWallet}:`,
            streamClosureResult.error
          );
          // Don't fail the submission if stream closure fails
        }
      } catch (streamError) {
        console.error(
          `[DareSubmissionService] Error closing stream for dare ${request.dareMint}, wallet ${request.submitterWallet}:`,
          streamError
        );
        // Don't fail the submission if stream closure fails
      }

      return {
        success: true,
        submissionId: submission.id,
        submitterSlot,
        status: submission.status,
      };
    } catch (error) {
      console.error("[DareSubmissionService] Error submitting dare:", error);
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to submit dare completion",
      };
    }
  }

  /**
   * Get submissions for a dare, optionally filtered by status
   */
  async getSubmissions(
    request: GetSubmissionsRequest
  ): Promise<GetSubmissionsResponse> {
    try {
      // Validate dare mint format
      try {
        new PublicKey(request.dareMint);
      } catch {
        return { success: false, error: "Invalid dare mint address" };
      }

      // Build where clause
      const where: any = {
        dareMint: request.dareMint,
      };

      if (request.status) {
        where.status = request.status;
      }

      // Fetch submissions
      const submissions = await prisma.dareSubmission.findMany({
        where,
        orderBy: {
          submittedAt: "desc",
        },
      });

      const submissionData: SubmissionData[] = submissions.map((sub) => ({
        id: sub.id,
        dareMint: sub.dareMint,
        submitterWallet: sub.submitterWallet,
        submitterSlot: sub.submitterSlot,
        proofUrl: sub.proofUrl,
        proofIpfsCid: sub.proofIpfsCid,
        description: sub.description,
        status: sub.status as "PENDING" | "APPROVED" | "REJECTED" | "WINNER",
        moderatorNotes: sub.moderatorNotes,
        reviewedBy: sub.reviewedBy,
        reviewedAt: sub.reviewedAt,
        nextLevelConsent: sub.nextLevelConsent,
        submittedAt: sub.submittedAt,
        updatedAt: sub.updatedAt,
      }));

      return {
        success: true,
        submissions: submissionData,
      };
    } catch (error) {
      console.error(
        "[DareSubmissionService] Error fetching submissions:",
        error
      );
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to fetch submissions",
      };
    }
  }

  /**
   * Get a specific player's submission for a dare
   */
  async getPlayerSubmission(
    dareMint: string,
    wallet: string
  ): Promise<SubmissionData | null> {
    try {
      const submission = await prisma.dareSubmission.findUnique({
        where: {
          dareMint_submitterWallet: {
            dareMint,
            submitterWallet: wallet,
          },
        },
      });

      if (!submission) {
        return null;
      }

      return {
        id: submission.id,
        dareMint: submission.dareMint,
        submitterWallet: submission.submitterWallet,
        submitterSlot: submission.submitterSlot,
        proofUrl: submission.proofUrl,
        proofIpfsCid: submission.proofIpfsCid,
        description: submission.description,
        status: submission.status as
          | "PENDING"
          | "APPROVED"
          | "REJECTED"
          | "WINNER",
        moderatorNotes: submission.moderatorNotes,
        reviewedBy: submission.reviewedBy,
        reviewedAt: submission.reviewedAt,
        nextLevelConsent: submission.nextLevelConsent,
        submittedAt: submission.submittedAt,
        updatedAt: submission.updatedAt,
      };
    } catch (error) {
      console.error(
        "[DareSubmissionService] Error fetching player submission:",
        error
      );
      return null;
    }
  }

  /**
   * Validate submit request
   */
  private validateSubmitRequest(request: SubmitDareRequest): void {
    if (!request.dareMint) {
      throw new Error("Dare mint is required");
    }

    if (!request.submitterWallet) {
      throw new Error("Submitter wallet is required");
    }
  }
}
